import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import ts from '../vendor/typescript.cjs';
import { extract as extractTs } from '../extract/ts/index.mjs';
import { buildModuleGraph } from '../graphs/module.mjs';
import { evaluate } from '../evaluate/index.mjs';
import { createTranslator } from '../overlay/i18n.mjs';
import { buildOverlay } from '../overlay/inject.mjs';
import { schemaErrors } from '../extract/shared/schema.mjs';
import { evaluateGraph, extractFacts } from '../lib/analysis.mjs';
import { DiagnosticError } from '../extract/shared/diagnostics.mjs';
import { runPythonFixture as python } from './helpers.mjs';
import { runCheck } from '../bin/check.mjs';
import { buildAtlas } from '../overlay/atlas.mjs';
import { buildTask, renderTaskMarkdown } from '../lib/task.mjs';

const config = JSON.parse(fs.readFileSync(new URL('../config/defaults.json', import.meta.url)));

function analyze(t, files, language = 'py', options = {}, pythonConfig) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bauify-semantics-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content);
  }
  const { facts } = extractFacts(root, { language, config: pythonConfig ? { ...config, python: pythonConfig } : config });
  const graph = buildModuleGraph(facts, options);
  const findings = evaluate(graph, {}, facts);
  for (const [name, doc] of [['raw-facts', facts], ['module-graph', graph], ['findings', findings]]) assert.deepEqual(schemaErrors(name, doc), []);
  return { root, facts, graph, findings, cycles: findings.diagnostics.filter((f) => f.code === 'coupling/import-cycle') };
}

test('Python imports choose a regular package before its sibling module within one search root', (t) => {
  const { facts } = analyze(t, {
    'pkg/__init__.py': '',
    'pkg/consumer.py': [
      'from pkg.provider import value',
      'from .provider import value',
      'from .ordinary import value',
      'import earlier',
    ].join('\n'),
    'pkg/provider/__init__.py': 'value = 1',
    'pkg/provider.py': 'value = 2',
    'pkg/ordinary.py': 'value = 3',
    'pkg/ordinary/child.py': '',
    'earlier.py': '',
    'src/earlier/__init__.py': '',
  });
  const imports = facts.imports.filter((edge) => edge.from === 'pkg/consumer.py' && !edge.implicit);
  assert.deepEqual(imports.map((edge) => edge.to), [
    'pkg/provider/__init__.py', 'pkg/provider/__init__.py', 'pkg/ordinary.py', 'earlier.py',
  ]);
});

test('Python dotted imports cannot cross a parent module or a different regular package', (t) => {
  const { root, facts } = analyze(t, {
    'app.py': 'import plain.child\nimport regular.child\nimport nested.mod.child\nimport later.child\n',
    'plain.py': '', 'plain/child.py': '',
    'regular/__init__.py': '', 'src/regular/child.py': '',
    'nested/__init__.py': '', 'nested/mod.py': '', 'nested/mod/child.py': '',
    'later/child.py': '', 'src/later/__init__.py': '', 'src/later/child.py': '',
  });
  // This executes only empty, test-authored modules, using the adapter's declared roots.
  const actual = python(root, `import sys, os, importlib, json
sys.path = [os.getcwd(), os.path.join(os.getcwd(), 'src')]
result = []
for name in ['plain.child', 'regular.child', 'nested.mod.child', 'later.child']:
    try:
        result.append(os.path.relpath(importlib.import_module(name).__file__).replace(os.sep, '/'))
    except ModuleNotFoundError:
        result.append(None)
print(json.dumps(result))`);
  assert.equal(actual.status, 0, actual.stderr);
  const expected = [null, null, null, 'src/later/child.py'];
  assert.deepEqual(JSON.parse(actual.stdout), expected);
  const declared = facts.imports.filter(edge => edge.from === 'app.py' && !edge.implicit);
  assert.deepEqual(declared.map(edge => edge.to ?? null), expected);
  assert.deepEqual(declared.map(edge => edge.resolved), [false, false, false, true]);
  assert.equal(facts.unresolved.unknown, 3);
  assert.equal(facts.unresolved.external, 0);
});

test('Python absolute namespace imports search every portion until a regular package wins', (t) => {
  const { root, facts } = analyze(t, {
    'app.py': 'from ns import left, right\nimport ns.right\nfrom ns.deep import child\nfrom ns import absent\n',
    'ns/left.py': '', 'src/ns/right.py': '',
    'ns/deep/child.py': '', 'src/ns/deep/__init__.py': '', 'src/ns/deep/child.py': '',
    'ns/relative.py': 'from . import left\n',
  });
  const actual = python(root, `import sys, os, json
sys.path = [os.getcwd(), os.path.join(os.getcwd(), 'src')]
from ns import left, right
from ns.deep import child
print(json.dumps([os.path.relpath(m.__file__).replace(os.sep, '/') for m in [left, right, child]]))`);
  assert.equal(actual.status, 0, actual.stderr);
  assert.deepEqual(JSON.parse(actual.stdout), ['ns/left.py', 'src/ns/right.py', 'src/ns/deep/child.py']);
  const declared = facts.imports.filter(edge => edge.from === 'app.py' && !edge.implicit);
  assert.deepEqual(declared.map(edge => [edge.specifier, edge.to]), [
    ['ns.left', 'ns/left.py'], ['ns.right', 'src/ns/right.py'],
    ['ns.right', 'src/ns/right.py'], ['ns.deep.child', 'src/ns/deep/child.py'],
    ['ns.absent', undefined],
  ]);
  assert.equal(facts.unresolved.unknown, 1);
  assert.equal(facts.imports.find(edge => edge.from === 'ns/relative.py').to, 'ns/left.py');
});

test('Python relative namespace imports use every package portion in search order', (t) => {
  const { root, facts } = analyze(t, {
    'ns/read_root.py': 'from . import right as selected\n',
    'src/ns/read_src.py': 'from . import left as selected\n',
    'ns/inner/read_parent.py': 'from .. import right as selected\n',
    'ns/read_deep.py': 'from .deep import child as selected\n',
    'src/ns/read_order.py': 'from . import dep as selected\n',
    'ns/left.py': '', 'src/ns/right.py': '',
    'ns/deep/child.py': '', 'src/ns/deep/__init__.py': '', 'src/ns/deep/child.py': '',
    'ns/dep.py': '', 'src/ns/dep/__init__.py': '',
  });
  const selected = [
    ['ns.read_root', 'ns/read_root.py', '.right', 'src/ns/right.py'],
    ['ns.read_src', 'src/ns/read_src.py', '.left', 'ns/left.py'],
    ['ns.inner.read_parent', 'ns/inner/read_parent.py', '..right', 'src/ns/right.py'],
    ['ns.read_deep', 'ns/read_deep.py', '.deep.child', 'src/ns/deep/child.py'],
    ['ns.read_order', 'src/ns/read_order.py', '.dep', 'ns/dep.py'],
  ];
  const actual = python(root, `import sys, os, importlib, json
sys.path = [os.getcwd(), os.path.join(os.getcwd(), 'src')]
names = ${JSON.stringify(selected.map(row => row[0]))}
print(json.dumps([os.path.relpath(importlib.import_module(name).selected.__file__).replace(os.sep, '/') for name in names]))`);
  assert.equal(actual.status, 0, actual.stderr);
  assert.deepEqual(JSON.parse(actual.stdout), selected.map(row => row[3]));
  for (const [, from, specifier, to] of selected) {
    const edge = facts.imports.find(item => item.from === from && !item.implicit);
    assert.equal(edge.to, to, from);
    assert.equal(edge.specifier, specifier, from);
  }
});

test('Python relative namespace lookup preserves regular and analyzed-root package boundaries', (t) => {
  const { facts } = analyze(t, {
    'pkg/__init__.py': '', 'pkg/read.py': 'from . import sibling\n',
    'src/pkg/sibling.py': '',
    'src/__init__.py': '', 'src/ns/read.py': 'from . import sibling\n',
    'src/ns/sibling.py': '', 'ns/sibling.py': '',
  });
  const ordinary = facts.imports.find(edge => edge.from === 'pkg/read.py' && !edge.implicit);
  assert.equal(ordinary.to, 'pkg/__init__.py');
  assert.deepEqual(ordinary.names, ['sibling'], 'an initializer edge does not establish that the attribute exists');
  assert.equal(facts.imports.find(edge => edge.from === 'src/ns/read.py' && !edge.implicit).to, 'src/ns/sibling.py');
  const rootPackage = analyze(t, {
    '__init__.py': '', 'ns/read.py': 'from . import sibling\n',
    'ns/sibling.py': '', 'src/ns/sibling.py': '',
  }).facts;
  assert.equal(rootPackage.imports.find(edge => edge.from === 'ns/read.py' && !edge.implicit).to, 'ns/sibling.py');
});

test('Python keeps imports and function measurements inside long arithmetic expressions', (t) => {
  const terms = Array(1400).fill('value').join(' + ');
  const { facts } = analyze(t, {
    'formula.py': [
      'def total(value, flag):',
      `    return (__import__("left").value if flag else value) + ${terms} + __import__("right").value`,
    ].join('\n'),
    'left.py': 'value = 1',
    'right.py': 'value = 2',
    'caller.py': 'from formula import total',
  });
  const inside = facts.imports.filter((edge) => edge.from === 'formula.py');
  assert.deepEqual(inside.map((edge) => [edge.to, edge.lazy, Boolean(edge.conditional)]), [
    ['left.py', true, true], ['right.py', true, false],
  ]);
  assert.equal(facts.functions.find((fn) => fn.qualname === 'total').complexity, 2);
  assert.ok(facts.imports.some((edge) => edge.from === 'caller.py' && edge.to === 'formula.py'));
});

test('Python scripts resolve sibling imports from their own directory', (t) => {
  const { root, facts, findings } = analyze(t, {
    'scripts/b.py': 'def f():\n    return 1\n',
    'scripts/a.py': 'from b import f\nf()\n',
    'scripts/c.py': 'import a\nfrom helpers import io\nimport helpers.absent\n',
    'scripts/helpers/__init__.py': '', 'scripts/helpers/io.py': '',
  });
  // Running a script puts its own directory first on sys.path.
  const actual = python(root, `import sys, os, json
sys.path.insert(0, os.path.join(os.getcwd(), 'scripts'))
import a, b
from helpers import io
print(json.dumps([os.path.relpath(m.__file__).replace(os.sep, '/') for m in [a, b, io]]))`);
  assert.equal(actual.status, 0, actual.stderr);
  assert.deepEqual(JSON.parse(actual.stdout), ['scripts/a.py', 'scripts/b.py', 'scripts/helpers/io.py']);
  const edges = facts.imports.filter((edge) => !edge.implicit).map((edge) => [edge.from, edge.specifier, edge.to ?? null]);
  assert.deepEqual(edges, [
    ['scripts/a.py', 'b', 'scripts/b.py'],
    ['scripts/c.py', 'a', 'scripts/a.py'],
    ['scripts/c.py', 'helpers.io', 'scripts/helpers/io.py'],
    ['scripts/c.py', 'helpers.absent', null],
  ]);
  assert.deepEqual(facts.unresolved, { external: 0, outside: 0, unknown: 1, opaque: 0 });
  assert.equal(facts.calls.find((call) => call.file === 'scripts/a.py')?.target?.file, 'scripts/b.py');
  assert.deepEqual(lowResolution(findings), []);
});

test('Python relative imports leave the directories above their own as scripts', (t) => {
  const { facts } = analyze(t, {
    'tools/redis.py': '', 'tools/run.py': 'import redis\n', 'tools/job/a.py': 'from .b import x\n', 'tools/job/b.py': 'x = 1\n',
  });
  assert.equal(facts.imports.find((item) => item.from === 'tools/run.py').to, 'tools/redis.py');
  // The same holds in the other search root's portion of the package.
  const split = analyze(t, {
    'a/b/start.py': 'from .y import v\n', 'src/a/b/y.py': 'v = 1\n', 'src/a/redis.py': '', 'src/a/run.py': 'import redis\n',
  }).facts;
  assert.equal(split.imports.find((item) => item.from === 'src/a/run.py').to, 'src/a/redis.py');
});

test('Python keeps a package a package when include leaves out its initializer', (t) => {
  const { root } = analyze(t, { 'pkg/__init__.py': '', 'pkg/worker.py': 'import redis\n', 'pkg/redis.py': '' });
  const { facts } = extractFacts(root, { language: 'py', config: { ...config, include: ['pkg/worker.py', 'pkg/redis.py'] } });
  assert.deepEqual(facts.imports.map((edge) => [edge.from, edge.resolved]), [['pkg/worker.py', false]]);
});

test('Python namespace lookup stops at a src/ package when include leaves out its initializer', (t) => {
  const files = {
    'src/ns/start.py': 'from .sub import work\n', 'src/ns/sub.py': 'work = 1\n',
    'ns/sub.py': 'work = 2\n', 'ns/run.py': 'import helper\n', 'ns/helper.py': '',
  };
  // A relative and an absolute import reach the same package; either initializer above start.py confines it.
  for (const [initializer, module, extra] of [
    ['src/ns/__init__.py', 'ns.start', { 'main.py': 'import ns.sub\n' }],
    ['src/__init__.py', 'src.ns.start', {}],
  ]) {
    const { root } = analyze(t, { ...files, ...extra, [initializer]: '' });
    const actual = python(root, `import sys, os, importlib
sys.path = [os.getcwd(), os.path.join(os.getcwd(), 'src')]
print(importlib.import_module('${module}').work)`);
    assert.equal(actual.stdout.trim(), '1', actual.stderr);
    const include = Object.keys({ ...files, ...extra });
    const { facts } = extractFacts(root, { language: 'py', config: { ...config, include } });
    assert.deepEqual(facts.imports.map((edge) => [edge.from, edge.to]), [
      ...Object.keys(extra).map((from) => [from, 'src/ns/sub.py']),
      ['ns/run.py', 'ns/helper.py'], ['src/ns/start.py', 'src/ns/sub.py'],
    ], initializer);
  }
});

test('Python namespace portions exist when an omitted initializer is all they hold', (t) => {
  const files = {
    'src/ns/pkg/__init__.py': '', 'ns/pkg/sub.py': '', 'ns/pkg/helper.py': '',
    'ns/pkg/run.py': 'import helper\n', 'main.py': 'import ns.pkg.sub\nimport solo\n',
    'src/solo/__init__.py': '',
  };
  const { root } = analyze(t, files);
  // src/ns/pkg is a regular package, so it wins over ns/pkg and has no sub.
  const actual = python(root, `import sys, os
sys.path[:0] = [os.getcwd(), os.path.join(os.getcwd(), 'src')]
import ns.pkg.sub`);
  assert.match(actual.stderr, /No module named 'ns\.pkg\.sub'/);
  const include = Object.keys(files).filter((file) => !file.startsWith('src/'));
  const { facts } = extractFacts(root, { language: 'py', config: { ...config, include } });
  assert.deepEqual(facts.imports.map((edge) => [edge.from, edge.to ?? null]), [['main.py', null], ['main.py', null], ['ns/pkg/run.py', 'ns/pkg/helper.py']]);
  // A package left out entirely is still in the tree, not a third-party name.
  assert.deepEqual([facts.unresolved.external, facts.unresolved.unknown], [0, 2]);
});

test('Python sibling lookup finds a package whose initializer include leaves out', (t) => {
  const files = {
    'scripts/helpers/__init__.py': '', 'scripts/helpers/io.py': '', 'scripts/helpers/net.py': '',
    'scripts/c.py': 'from helpers import io\nimport helpers.net\n',
    // An omitted sub/ package still shadows sub.py, under a package and under a namespace.
    'pkg/__init__.py': '', 'pkg/sub/__init__.py': '', 'pkg/sub.py': '',
    'ns/sub/__init__.py': '', 'ns/sub.py': '', 'main.py': 'from pkg import sub\nfrom ns import sub\n',
  };
  const { root } = analyze(t, files);
  const omitted = ['scripts/helpers/__init__.py', 'pkg/sub/__init__.py', 'ns/sub/__init__.py'];
  const include = Object.keys(files).filter((file) => !omitted.includes(file));
  const { facts } = extractFacts(root, { language: 'py', config: { ...config, include } });
  assert.deepEqual(facts.imports.filter((edge) => !edge.implicit).map((edge) => [edge.from, edge.to]), [
    ['main.py', 'pkg/__init__.py'], ['main.py', undefined],
    ['scripts/c.py', 'scripts/helpers/io.py'], ['scripts/c.py', 'scripts/helpers/net.py'],
  ]);
  assert.equal(facts.unresolved.external, 0);
});

test('Python relative imports count a root or src/ initializer that include leaves out', (t) => {
  for (const [initializer, files, expected] of [
    ['__init__.py', { 'ns/a.py': 'from .y import v\n', 'src/ns/y.py': 'v = 1\n' }, null],
    ['__init__.py', { 'src/top.py': 'v = 1\n', 'src/ns/a.py': 'from ..top import v\n' }, 'src/top.py'],
    ['src/__init__.py', { 'src/top.py': 'v = 1\n', 'src/ns/a.py': 'from ..top import v\n' }, 'src/top.py'],
  ]) {
    const { root } = analyze(t, { ...files, [initializer]: '' });
    const { facts } = extractFacts(root, { language: 'py', config: { ...config, include: Object.keys(files) } });
    assert.deepEqual(facts.imports.map((edge) => edge.to ?? null), [expected], initializer);
    assert.equal(facts.unresolved.outside, 0, initializer);
  }
});

test('Python sibling lookup keeps root, package, standard library and own-name imports as they were', (t) => {
  for (const [label, files, expected] of [
    ['the root wins over a sibling', { 'b.py': '', 'scripts/b.py': '', 'scripts/a.py': 'import b\n' }, 'b.py'],
    ['src/ wins over a sibling', { 'src/b.py': '', 'scripts/b.py': '', 'scripts/a.py': 'import b\n' }, 'src/b.py'],
    ['a regular package has no implicit relative import', { 'tools/pkg/__init__.py': '', 'tools/pkg/b.py': '', 'tools/pkg/a.py': 'import b\n' }, null],
    ['a standard library name stays external', { 'scripts/logging.py': '', 'scripts/a.py': 'import logging\n' }, null],
    ['a file does not import itself', { 'adapters/redis.py': 'import redis\n' }, null],
    ['a directory above the importer is not searched', { 'tools/b.py': '', 'tools/jobs/a.py': 'import b\n' }, null],
    ['a regular package further up also disables the lookup', { 'pkg/__init__.py': '', 'pkg/sub/b.py': '', 'pkg/sub/a.py': 'import b\n' }, null],
    ['an analyzed root that is a package disables the lookup', { '__init__.py': '', 'tools/b.py': '', 'tools/a.py': 'import b\n' }, null],
    // An installed module or regular package beats a directory without __init__.py, so it proves nothing.
    ['a directory without __init__.py beside the script stays external', { 'scripts/docker/build.py': '', 'scripts/gen.py': 'import docker\n' }, null],
    ['nor does it take `from name import file`', { 'scripts/yaml/loader.py': '', 'scripts/run.py': 'from yaml import loader\n' }, null],
  ]) {
    const { facts } = analyze(t, files);
    const edge = facts.imports.find((item) => item.kind === 'static' && !item.implicit);
    assert.equal(edge.to ?? null, expected, label);
    assert.equal(facts.unresolved.external, expected ? 0 : 1, label);
  }
});

test('Python directories the tree imports as packages get no sibling lookup', (t) => {
  for (const [label, files, importer] of [
    ['a root import of a module in it', { 'adapters/redis.py': 'from adapters.cache import C\n', 'adapters/cache.py': 'import redis\nC = 1\n' }, 'adapters/cache.py'],
    ['a root import of the directory', { 'main.py': 'from adapters import cache\n', 'adapters/redis.py': '', 'adapters/cache.py': 'import redis\n' }, 'adapters/cache.py'],
    ['a src/ import', { 'main.py': 'import adapters.cache\n', 'src/adapters/redis.py': '', 'src/adapters/cache.py': 'import redis\n' }, 'src/adapters/cache.py'],
    ['a relative import inside it', { 'adapters/redis.py': 'from .cache import C\n', 'adapters/cache.py': 'import redis\nC = 1\n' }, 'adapters/cache.py'],
    ['an import of a directory below it', { 'main.py': 'import svc.adapters.cache\n', 'svc/adapters/cache.py': '', 'svc/redis.py': '', 'svc/tool.py': 'import redis\n' }, 'svc/tool.py'],
    ['a two-dot relative import', { 'adapters/sub/mod.py': 'from .. import base\n', 'adapters/base.py': '', 'adapters/redis.py': '', 'adapters/cache.py': 'import redis\n' }, 'adapters/cache.py'],
    ['a two-dot relative import of a name no file provides', { 'adapters/sub/mod.py': 'from .. import VERSION\n', 'adapters/redis.py': '', 'adapters/cache.py': 'import redis\n' }, 'adapters/cache.py'],
    ['a relative import of a module below it', { 'ns/start.py': 'from .sub import worker\n', 'ns/sub/worker.py': 'import redis\n', 'ns/sub/redis.py': '' }, 'ns/sub/worker.py'],
    ['a relative import of the directory below it', { 'ns/start.py': 'from . import sub\n', 'ns/sub/worker.py': 'import redis\n', 'ns/sub/redis.py': '' }, 'ns/sub/worker.py'],
    ['a relative import of a module in its src/ portion', { 'ns/a.py': 'from .y import v\n', 'src/ns/y.py': 'import redis\nv = 1\n', 'src/ns/redis.py': '' }, 'src/ns/y.py'],
    ['a relative import by name from its src/ portion', { 'ns/a.py': 'from . import y\n', 'src/ns/y.py': 'import redis\n', 'src/ns/redis.py': '' }, 'src/ns/y.py'],
    ['an import of the directory by name', { 'main.py': 'from libs import adapters\n', 'libs/adapters/redis.py': '', 'libs/adapters/cache.py': 'import redis\n' }, 'libs/adapters/cache.py'],
  ]) {
    const { facts, cycles } = analyze(t, files);
    assert.equal(facts.imports.find((item) => item.from === importer && item.specifier === 'redis')?.resolved, false, label);
    assert.deepEqual(cycles, [], label);
  }
  // Call targets use the same lookup, both for `module.name()` and for an imported name.
  const { facts } = analyze(t, {
    'main.py': 'import adapters.cache\n', 'adapters/redis.py': 'def connect():\n    return 1\n',
    'adapters/cache.py': 'import redis\nfrom redis import connect\nredis.connect()\nconnect()\n',
  });
  const calls = facts.calls.filter((call) => call.file === 'adapters/cache.py');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => call.target?.file ?? null), [null, null]);
});

const lowResolution = (findings) => findings.diagnostics.filter((f) => f.code === 'coupling/low-resolution');

test('Python warns instead of passing clean when imports name tree files the search paths miss', async (t) => {
  const { root, facts, graph, findings } = analyze(t, {
    'services/api/app/__init__.py': '', 'services/api/app/core.py': 'value = 1', 'services/api/app/store.py': '',
    'services/api/jobs/run.py': 'from app.core import value\nimport app.store\n',
  });
  const [finding] = lowResolution(findings);
  assert.equal(finding?.severity, 'warning');
  assert.deepEqual(finding.evidence.imports, [
    { file: 'services/api/jobs/run.py', line: 1, specifier: 'app.core' },
    { file: 'services/api/jobs/run.py', line: 2, specifier: 'app.store' },
  ]);
  assert.deepEqual([finding.evidence.resolved, finding.evidence.unresolved, finding.evidence.share], [0, 2, 1]);
  // The files the names point to are evidence too.
  assert.deepEqual(finding.evidence.providers, ['services/api/app/core.py', 'services/api/app/store.py']);
  assert.deepEqual(finding.evidenceDigest?.files, [...finding.evidence.providers, 'services/api/jobs/run.py']);

  const listed = buildAtlas({ graph, facts, findings: findings.diagnostics }).findings.find((f) => f.id === finding.id);
  assert.equal(listed.title, 'Unresolved internal imports · 2');

  const check = await runCheck([root, '--language', 'py']);
  assert.equal(check.exitCode, 1);
  assert.deepEqual(check.receipt.gate.failing.map((f) => [f.code, f.where]), [['coupling/low-resolution', 'services/api/jobs/run.py:1']]);

  const task = buildTask({ findings, facts, ids: [finding.id] });
  assert.equal(task.title, 'Find where the unresolved internal imports point');
  assert.deepEqual(task.locations.map((l) => [l.file, l.startLine, l.note]), [
    ['services/api/jobs/run.py', 1, 'imports app.core (unresolved)'],
    ['services/api/jobs/run.py', 2, 'imports app.store (unresolved)'],
  ]);
  assert.match(renderTaskMarkdown(task), /Internal dependencies are missing from the analysis/);
});

test('Python low-resolution warning counts a submodule named only by `from pkg import sub`', (t) => {
  const { findings } = analyze(t, {
    'libs/shared/left.py': '', 'libs/shared/right.py': '',
    'jobs/run.py': 'from shared import left\nfrom shared import right\n',
  });
  assert.equal(lowResolution(findings)[0]?.evidence.unresolved, 2);
  // Two modules, although the imports that name them overlap.
  const overlapping = analyze(t, {
    'libs/shared/left.py': '', 'libs/shared/right.py': '',
    'jobs/run.py': 'from shared import left, right\nfrom shared import left\n',
  }).findings;
  assert.equal(lowResolution(overlapping)[0]?.evidence.unresolved, 2);
});

test('Python low-resolution share leaves out resolved imports of files outside the module graph', (t) => {
  const { findings } = analyze(t, {
    'libs/left.py': '', 'libs/right.py': '', 'tests/a.py': '', 'tests/b.py': '', 'tests/c.py': '',
    'main.py': 'import left\nimport right\nimport tests.a\nimport tests.b\nimport tests.c\n',
  });
  const [finding] = lowResolution(findings);
  assert.deepEqual([finding?.evidence.resolved, finding?.evidence.unresolved], [0, 2]);
});

test('Python low-resolution warning leaves out a test member however it is imported', (t) => {
  const files = { 'libs/shared/__init__.py': '', 'libs/shared/left.py': '', 'libs/shared/test_left.py': '' };
  for (const second of ['from shared import test_left', 'import shared.test_left']) {
    const { findings } = analyze(t, { ...files, 'main.py': `from shared import left\n${second}\n` });
    assert.deepEqual(lowResolution(findings), [], second);
  }
  // A name that is not a file still asks for the package.
  const { findings } = analyze(t, { ...files, 'libs/other.py': '', 'main.py': 'from shared import test_left, VERSION\nimport other\n' });
  assert.deepEqual(lowResolution(findings)[0]?.evidence.providers, ['libs/other.py', 'libs/shared/__init__.py']);
});

test('Python low-resolution evidence changes when a new file makes another import suspect', (t) => {
  const files = { 'libs/helpers.py': '', 'libs/extra.py': '', 'jobs/run.py': 'import helpers\nimport extra\nimport util\n' };
  const [before] = lowResolution(analyze(t, files).findings);
  const [after] = lowResolution(analyze(t, { ...files, 'libs/util.py': '' }).findings);
  assert.deepEqual([before.evidence.unresolved, after.evidence.unresolved, after.id === before.id], [2, 3, true]);
  assert.notEqual(after.evidenceDigest.sha256, before.evidenceDigest.sha256);
});

test('Python low-resolution warning treats a directory as a package when include leaves out its initializer', (t) => {
  const { root } = analyze(t, {
    'app/__init__.py': '', 'app/redis.py': '', 'app/kafka.py': '', 'run.py': 'import redis\nimport kafka\n',
  });
  const { facts, config: used } = extractFacts(root, { language: 'py', config: { ...config, include: ['app/redis.py', 'app/kafka.py', 'run.py'] } });
  assert.deepEqual(lowResolution(evaluate(buildModuleGraph(facts, used), {}, facts)), []);
});

test('Python low-resolution warning ignores third-party, standard-library and package-internal names', (t) => {
  for (const [label, files] of [
    ['nothing in the tree has the name', { 'app.py': 'import requests\nimport numpy\n' }],
    ['standard library names', { 'tools/logging.py': '', 'tools/json.py': '', 'app.py': 'import logging\nimport json\n' }],
    ['a wrapper inside a package', {
      'app/__init__.py': '', 'app/adapters/__init__.py': '', 'app/adapters/redis.py': '', 'app/adapters/kafka.py': '',
      'one.py': 'import redis\n', 'two.py': 'import kafka\n',
    }],
    ['a wrapper below a package, in a directory without __init__.py', {
      'app/__init__.py': '', 'app/adapters/redis.py': '', 'app/adapters/kafka.py': '', 'run.py': 'import redis\nimport kafka\n',
    }],
    ['one file named two ways', { 'deep/libs/helpers.py': '', 'jobs/run.py': 'import helpers\nimport libs.helpers\n' }],
    ['one name that two files provide to each other', { 'a/helpers.py': 'import helpers\n', 'b/helpers.py': 'import helpers\n' }],
    ['files that share the name they import', { 'adapters/redis.py': 'import redis\n', 'adapters/kafka.py': 'import kafka\n' }],
    ['a single coincidence', { 'libs/helpers.py': '', 'jobs/run.py': 'import helpers\n' }],
    ['one name that collides, imported twice', { 'ci/plugins/yaml.py': '', 'a.py': 'import yaml\n', 'b.py': 'from yaml import safe_load\n' }],
    ['one package member imported twice', {
      'libs/shared/__init__.py': '', 'libs/shared/left.py': '', 'a.py': 'from shared import left\n', 'b.py': 'from shared import left\n',
    }],
    ['one statement naming two files', { 'libs/shared/left.py': '', 'libs/shared/right.py': '', 'jobs/run.py': 'from shared import left, right\n' }],
    ['names that only test files provide', { 'tests/fixtures/flask.py': '', 'tests/fixtures/redis.py': '', 'a.py': 'import flask\n', 'b.py': 'import redis\n' }],
    ['mostly resolved', {
      'a.py': '', 'b.py': '', 'c.py': '', 'libs/helpers.py': '', 'libs/extra.py': '',
      'jobs/run.py': 'import a\nimport b\nimport c\nimport helpers\nimport extra\n',
    }],
    ['importers outside the module graph', { 'libs/helpers.py': '', 'libs/extra.py': '', 'tests/test_run.py': 'import helpers\nimport extra\n' }],
  ]) assert.deepEqual(lowResolution(analyze(t, files).findings), [], label);
  const ts = analyze(t, { 'a.ts': '' }, 'ts').findings;
  assert.ok(!ts.rules.includes('coupling/low-resolution'), 'the rule is not run, so not reported clean, outside Python');
});

test('Python low-resolution warning fires at exactly half, not counting package initializers', (t) => {
  const { facts, findings } = analyze(t, {
    'a.py': '', 'pkg/__init__.py': '', 'pkg/mod.py': '', 'libs/helpers.py': '', 'libs/extra.py': '',
    'jobs/run.py': 'import a\nimport pkg.mod\nimport helpers\nimport extra\n',
  });
  assert.ok(facts.imports.some((edge) => edge.implicit), 'the fixture needs an initializer edge');
  const [finding] = lowResolution(findings);
  assert.deepEqual([finding?.evidence.resolved, finding?.evidence.unresolved, finding?.evidence.share], [2, 2, 0.5]);
});

test('Python TYPE_CHECKING aliases stay as structural edges, never runtime-cycle errors', (t) => {
  for (const [header, guard] of [
    ['from typing import TYPE_CHECKING', 'TYPE_CHECKING'],
    ['from typing import TYPE_CHECKING as TC', 'TC'],
    ['import typing as ty', 'ty.TYPE_CHECKING'],
  ]) {
    const { root, facts, cycles, graph } = analyze(t, {
      'a.py': `${header}\nif ${guard}:\n    from b import B\nclass A: pass\n`,
      'b.py': 'from a import A\nclass B: pass\n',
    });
    assert.equal(facts.imports.find((e) => e.to === 'b.py').typeOnly, true);
    assert.equal(cycles.length, 0);
    assert.equal(graph.edges.length, 2, 'type dependency remains available for structural analysis');
    for (const order of ['import a; import b', 'import b; import a']) assert.equal(python(root, order).status, 0);
  }
});

test('Python reassignment of TYPE_CHECKING cannot hide a runtime dependency', (t) => {
  const { facts } = analyze(t, { 'a.py': 'from typing import TYPE_CHECKING\nTYPE_CHECKING = True\nif TYPE_CHECKING:\n    import b\n', 'b.py': '' });
  const edge = facts.imports.find((e) => e.to === 'b.py');
  assert.equal(edge.typeOnly, undefined);
  assert.equal(edge.conditional, true);
});

test('Python TYPE_CHECKING else branch is runtime, unknown guards are conditional', (t) => {
  const { facts } = analyze(t, { 'a.py': 'from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n    import b\nelse:\n    import c\nif 1 == 2:\n    import d\n', 'b.py': '', 'c.py': '', 'd.py': '' });
  assert.equal(facts.imports.find((e) => e.to === 'b.py').typeOnly, true);
  assert.equal(facts.imports.find((e) => e.to === 'c.py').typeOnly, undefined);
  assert.equal(facts.imports.find((e) => e.to === 'd.py').conditional, true);
});

test('Python match evaluates its subject before conditionally loading case guards and bodies', (t) => {
  if (python(os.tmpdir(), 'import sys; print(sys.version_info >= (3, 10))').stdout.trim() !== 'True') return t.skip('requires Python 3.10+');
  const { facts, cycles } = analyze(t, {
    'a.py': 'match __import__("subject"):\n    case 1 if __import__("guard"):\n        import b\n',
    'subject.py': '', 'guard.py': '', 'b.py': 'import a\n',
  });
  const loads = facts.imports.filter(edge => edge.from === 'a.py');
  assert.deepEqual(loads.map(edge => [edge.to, Boolean(edge.conditional)]), [
    ['subject.py', false], ['guard.py', true], ['b.py', true],
  ]);
  assert.deepEqual(cycles.map(cycle => [cycle.severity, cycle.evidence.kind]), [['warning', 'deferred']]);
});

test('Python 3.15 lazy imports are deferred edges, so cycles through them are not eager', (t) => {
  const { facts, cycles } = analyze(t, {
    'a.py': 'lazy import b\n', 'b.py': 'lazy from c import value\n', 'c.py': 'import a\nvalue = 1\n',
  }, 'py', {}, { targetVersion: '3.15' });
  assert.equal(facts.parse_errors, undefined);
  assert.deepEqual(facts.imports.map(edge => [edge.from, edge.to, edge.lazy]), [
    ['a.py', 'b.py', true], ['b.py', 'c.py', true], ['c.py', 'a.py', undefined],
  ]);
  assert.deepEqual(cycles.map(cycle => [cycle.severity, cycle.evidence.kind, cycle.evidence.lazyImports]), [['warning', 'deferred', 2]]);
});

test('Python 3.15 lazy imports read during module execution keep their cycle eager', (t) => {
  const { facts, cycles } = analyze(t, {
    'a.py': 'lazy import b\nvalue = b.value\n', 'b.py': 'import a\nvalue = 1\n',
  }, 'py', {}, { targetVersion: '3.15' });
  assert.deepEqual(facts.imports.map(edge => [edge.from, edge.to, edge.lazy]), [['a.py', 'b.py', undefined], ['b.py', 'a.py', undefined]]);
  assert.deepEqual(cycles.map(cycle => [cycle.severity, cycle.evidence.kind]), [['error', 'eager']]);
});

test('Python 3.15 lazy names stay deferred unless module execution reads them', (t) => {
  const { facts } = analyze(t, {
    'a.py': [
      'from typing import TYPE_CHECKING', 'lazy import b', 'lazy from c import Item as Thing', 'lazy import d', 'lazy import e',
      'def use():\n    return b.run()', 'value: Thing = 1', 'if TYPE_CHECKING:\n    alias = d', 'import other\nother.e = 2',
      'lazy import f', 'f.x', 'lazy import g', '[g for _ in range(1)]', 'class Box:\n    h = 1', 'lazy import h',
      'lazy import i', 'class Holder:\n    held = i', 'if True:\n    lazy import j\n    j.x',
      'lazy import k', 'lazy import l', '@k.wrap\ndef wrapped(x=l.v):\n    pass', '',
    ].join('\n'),
    'b.py': '', 'c.py': 'Item = 1\n', 'd.py': '', 'e.py': '', 'f.py': '', 'g.py': '', 'h.py': '', 'i.py': '', 'j.py': '', 'k.py': '', 'l.py': '', 'other.py': '',
  }, 'py', {}, { targetVersion: '3.15' });
  assert.equal(facts.parse_errors, undefined);
  const lazy = Object.fromEntries(facts.imports.filter(edge => edge.to && edge.to !== 'other.py').map(edge => [edge.to, Boolean(edge.lazy)]));
  assert.deepEqual(lazy, {
    'b.py': true, 'c.py': true, 'd.py': true, 'e.py': true, 'h.py': true,
    'f.py': false, 'g.py': false, 'i.py': false, 'j.py': false, 'k.py': false, 'l.py': false,
  });
});

test('Python dynamic and opaque imports inherit function scope; default expressions do not', (t) => {
  const { root, facts, cycles } = analyze(t, {
    'a.py': 'import importlib\ndef load(name):\n    importlib.import_module(name)\n    return importlib.import_module("b")\nclass A: pass\n',
    'b.py': 'from a import A\n',
  });
  assert.ok(facts.imports.filter((e) => e.kind === 'dynamic').every((e) => e.lazy));
  assert.equal(cycles[0].evidence.risk.loading, 'not-proven');
  assert.equal(python(root, 'import a; import b').status, 0);
  const defaults = analyze(t, { 'a.py': 'import importlib\ndef f(x=importlib.import_module("b")):\n    return importlib.import_module("c")\n', 'b.py': '', 'c.py': '' });
  assert.equal(defaults.facts.imports.find((e) => e.to === 'b.py').lazy, undefined);
  assert.equal(defaults.facts.imports.find((e) => e.to === 'c.py').lazy, true);
});

test('A deferred import may fail during initialization: do not assert import safety', (t) => {
  const { root, cycles } = analyze(t, {
    'a.py': 'def load():\n    from b import B\nload()\nclass A: pass\n',
    'b.py': 'from a import A\nclass B: pass\n',
  });
  const actual = python(root, 'import a');
  assert.notEqual(actual.status, 0);
  assert.match(actual.stderr, /ImportError/);
  assert.equal(cycles[0].evidence.risk.loading, 'not-proven');
  assert.doesNotMatch(cycles[0].message, /nothing runs|no import.time risk|safe at import/i);
});

test('Python submodule imports include package initialization, exposing the real file cycle', (t) => {
  const { root, facts, cycles } = analyze(t, {
    'a.py': 'from pkg import sub\nclass A: pass\n',
    'pkg/__init__.py': 'from a import A\n', 'pkg/sub.py': 'B = 1\n',
  });
  assert.ok(facts.imports.some((e) => e.from === 'a.py' && e.to === 'pkg/__init__.py' && e.implicit && e.line === 1));
  assert.ok(cycles.some((f) => f.severity === 'error' && f.subject.files.includes('pkg/__init__.py')));
  assert.match(python(root, 'import a').stderr, /ImportError/);
});

test('Python nested package initializers are included once, without false ancestor re-entry', (t) => {
  const { facts } = analyze(t, { 'a.py': 'import pkg.deep.sub\n', 'pkg/__init__.py': 'from .deep import sub\n', 'pkg/deep/__init__.py': '', 'pkg/deep/sub.py': 'from . import other\n', 'pkg/deep/other.py': '' });
  assert.deepEqual(facts.imports.filter((e) => e.from === 'a.py').map((e) => e.to), ['pkg/__init__.py', 'pkg/deep/__init__.py', 'pkg/deep/sub.py']);
  assert.ok(!facts.imports.some((e) => e.implicit && e.from === 'pkg/deep/sub.py'));
});

test('Python simple eager failure is a candidate, not a claim that static line order is proof', (t) => {
  const { root, cycles } = analyze(t, { 'a.py': 'from b import B\nclass A: pass\n', 'b.py': 'from a import A\nclass B: pass\n' });
  assert.match(python(root, 'import a').stderr, /ImportError/);
  assert.equal(cycles[0].severity, 'error');
  assert.equal(cycles[0].evidence.risk.loading, 'potential-partial-init');
  assert.ok(cycles[0].evidence.partialInitCandidate);
  assert.ok(cycles[0].confidence < 1);
});

test('TypeScript type-only cycles are erased in JavaScript and excluded from runtime findings', (t) => {
  const files = { 'a.ts': 'import type {B} from "./b.js";\nexport interface A { b?: B }\n', 'b.ts': 'import type {A} from "./a.js";\nexport interface B { a?: A }\n' };
  const { facts, cycles } = analyze(t, files, 'ts');
  assert.ok(facts.imports.every((e) => e.typeOnly));
  assert.equal(cycles.length, 0);
  for (const text of Object.values(files)) assert.doesNotMatch(ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText, /from ["']/);
});

test('TypeScript inline type specifiers respect verbatimModuleSyntax side effects', (t) => {
  const files = { 'a.ts': 'import { type B } from "./b.js";\n', 'b.ts': 'export interface B {}\n' };
  const erased = analyze(t, files, 'ts');
  assert.equal(erased.facts.imports[0].typeOnly, true);
  const preserved = analyze(t, { ...files, 'tsconfig.json': JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }) }, 'ts');
  assert.equal(preserved.facts.imports[0].typeOnly, undefined);
  assert.match(ts.transpileModule(files['a.ts'], { compilerOptions: { module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText, /import \{\} from/);
});

test('JavaScript function-scope import() and require are deferred; top-level require remains eager', (t) => {
  const { root, facts, cycles } = analyze(t, { 'a.mjs': 'export async function load() { return import("./b.mjs"); }\nexport const A = 1;\n', 'b.mjs': 'import {A} from "./a.mjs";\nexport const B = A;\n' }, 'ts');
  assert.equal(facts.imports.find((e) => e.kind === 'dynamic').lazy, true);
  assert.equal(cycles[0].evidence.risk.loading, 'not-proven');
  const actual = spawnSync(process.execPath, ['--input-type=module', '-e', 'import("./a.mjs").then(m=>m.load()).then(m=>console.log(m.B))'], { cwd: root, encoding: 'utf8', timeout: 10000 });
  assert.equal(actual.status, 0, actual.stderr);
  assert.equal(actual.stdout.trim(), '1');
  const commonjs = analyze(t, { 'a.cjs': 'require("./b.cjs");\nfunction f() { return require("./b.cjs"); }\n', 'b.cjs': '' }, 'ts');
  assert.deepEqual(commonjs.facts.imports.map((e) => Boolean(e.lazy)), [false, true]);
});

test('CommonJS guarded requires are conditional while the expressions selecting a branch stay eager', (t) => {
  const entry = [
    'if (require("./eager.cjs")) require("./guarded.cjs"); else require(name);',
    'require("./eager.cjs") ? require("./guarded.cjs") : require("./guarded.cjs");',
    'require("./eager.cjs") && require("./guarded.cjs");',
    'flag ||= require("./guarded.cjs");',
    'for (require("./eager.cjs"); require("./eager.cjs"); require("./guarded.cjs")) require("./guarded.cjs");',
    'for (entry[require("./guarded.cjs")] of require("./eager.cjs")) require("./guarded.cjs");',
    'while (require("./eager.cjs")) require("./guarded.cjs");',
    'do { require("./eager.cjs"); } while (false);',
    'for (;;) { require("./eager.cjs"); break; }',
    'switch (require("./eager.cjs")) { case require("./eager.cjs"): break; case require("./guarded.cjs"): default: require("./guarded.cjs"); }',
    'switch (flag) { default: require("./eager.cjs"); }',
    'try { require("./eager.cjs"); } catch { require("./guarded.cjs"); } finally { require("./eager.cjs"); }',
  ].join('\n');
  const { facts, cycles } = analyze(t, {
    'a.cjs': entry, 'guarded.cjs': 'require("./a.cjs");', 'eager.cjs': '',
  }, 'ts');
  const loads = facts.imports.filter(edge => edge.from === 'a.cjs');
  assert.equal(loads.length, entry.match(/require\(/g).length);
  for (const edge of loads) {
    assert.equal(Boolean(edge.conditional), edge.specifier !== './eager.cjs', `line ${edge.line}: ${edge.specifier}`);
  }
  assert.deepEqual(cycles.map(cycle => [cycle.severity, cycle.evidence.kind]), [['warning', 'deferred']]);
});

test('CommonJS optional-chain arguments and computed keys retain their syntactic guard', t => {
  for (const expression of [
    'sink?.(require("./b.cjs"));',
    'sink?.use(require("./b.cjs"));',
    '({use:sink}).use?.(require("./b.cjs"));',
    'sink?.[require("./b.cjs")];',
    'sink?.use[require("./b.cjs")];',
    '(sink?.use)?.(require("./b.cjs"));',
  ]) {
    const { facts, cycles } = analyze(t, { 'a.cjs': expression, 'b.cjs': 'require("./a.cjs");' }, 'ts');
    assert.equal(facts.imports.find(e => e.from === 'a.cjs').conditional, true, expression);
    assert.deepEqual(cycles.map(c => [c.severity, c.evidence.kind]), [['warning', 'deferred']], expression);
  }
  const { facts } = analyze(t, {
    'a.cjs': 'function load() { return sink?.(require("./b.cjs")); }\nif (flag) (sink?.use)(require("./b.cjs"));\nsink?.(require(name));',
    'b.cjs': '',
  }, 'ts');
  const loads = facts.imports.filter(e => e.from === 'a.cjs');
  assert.equal(loads[0].lazy, true); assert.equal(loads[0].conditional, true);
  assert.equal(loads[1].lazy, undefined); assert.equal(loads[1].conditional, true, 'an enclosing if still guards a grouped call');
  assert.equal(loads[2].conditional, true); assert.equal(facts.unresolved.opaque, 1);
});

test('CommonJS optional-chain bases and grouped chain breaks remain eager', t => {
  for (const expression of [
    'require("./b.cjs");',
    'require("./b.cjs")?.use;',
    'require("./b.cjs")?.[key];',
    '(sink?.use)(require("./b.cjs"));',
    '(sink?.use)[require("./b.cjs")];',
  ]) {
    const { facts, cycles } = analyze(t, { 'a.cjs': expression, 'b.cjs': 'require("./a.cjs");' }, 'ts');
    const edge = facts.imports.find(e => e.from === 'a.cjs');
    assert.equal(edge.conditional, undefined, expression); assert.equal(edge.lazy, undefined, expression);
    assert.deepEqual(cycles.map(c => [c.severity, c.evidence.kind]), [['error', 'eager']], expression);
  }
  const { facts } = analyze(t, { 'a.mjs': 'sink?.(import("./b.mjs"));', 'b.mjs': '' }, 'ts');
  assert.equal(facts.imports[0].conditional, undefined, 'dynamic import keeps its existing separate deferred contract');
});

test('TypeScript uses tsconfig path aliases and ignores Python files in explicitly selected TS trees', (t) => {
  const { facts } = analyze(t, { 'a.ts': 'import {b} from "@lib/b";\n', 'lib/b.ts': 'export const b = 1;\n', 'other.py': 'print("not TypeScript")\n', 'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@lib/*': ['lib/*'] } } }) }, 'ts');
  assert.equal(facts.imports[0].to, 'lib/b.ts');
  assert.ok(facts.files.every((f) => !f.path.endsWith('.py')));
});

test('JavaScript package conditions match Node for imports, exports, require and dynamic import', (t) => {
  const { root, facts } = analyze(t, {
    'package.json': JSON.stringify({ name: 'condition-fixture', type: 'module',
      imports: { '#branch': { import: './esm.js', require: './cjs.cjs' } },
      exports: { '.': { import: './esm.js', require: './cjs.cjs' } } }),
    'esm.js': 'export const branch = "esm";\n',
    'cjs.cjs': 'exports.branch = "cjs";\n',
    'entry.mjs': [
      'import { branch } from "#branch";',
      'import { branch as self } from "condition-fixture";',
      'export { branch } from "#branch";',
      'import { createRequire } from "node:module";',
      'const require = createRequire(import.meta.url);',
      'const required = require("#branch").branch;',
      'import("#branch").then(m => console.log(JSON.stringify([branch, self, required, m.branch])));',
    ].join('\n'),
    'entry.cjs': [
      'const branch = require("#branch").branch;',
      'const self = require("condition-fixture").branch;',
      'import("#branch").then(m => console.log(JSON.stringify([branch, self, m.branch])));',
    ].join('\n'),
  }, 'ts');
  const targets = from => facts.imports.filter(e => e.from === from && e.specifier !== 'node:module').map(e => [e.kind, e.to]);
  assert.deepEqual(targets('entry.mjs'), [['static', 'esm.js'], ['static', 'esm.js'], ['export', 'esm.js'], ['require', 'cjs.cjs'], ['dynamic', 'esm.js']]);
  assert.deepEqual(targets('entry.cjs'), [['require', 'cjs.cjs'], ['require', 'cjs.cjs'], ['dynamic', 'esm.js']]);
  for (const [file, expected] of [['entry.mjs', ['esm', 'esm', 'cjs', 'esm']], ['entry.cjs', ['cjs', 'cjs', 'esm']]]) {
    const actual = spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8', timeout: 10000 });
    assert.equal(actual.status, 0, actual.stderr);
    assert.deepEqual(JSON.parse(actual.stdout), expected);
  }
});

test('TypeScript package conditions follow emitted syntax, package scope and resolution-mode attributes', (t) => {
  const { facts } = analyze(t, {
    'package.json': JSON.stringify({ type: 'module', imports: { '#branch': { import: './esm.mjs', require: './cjs.cjs' } } }),
    'esm.mjs': 'export const branch = 1;\n',
    'cjs.cjs': 'exports.branch = 2;\n',
    'entry.ts': 'import { branch } from "#branch";\n',
    'entry.mts': 'export { branch } from "#branch";\n',
    'entry.cts': 'import { branch } from "#branch";\nexport { branch } from "#branch";\nimport req = require("#branch");\nimport("#branch");\n',
    'nested/package.json': '{"type":"commonjs"}',
    'nested/entry.ts': 'import { branch } from "#branch";\n',
    'types.mts': 'import type { branch } from "#branch" with { "resolution-mode": "require" };\n',
    'types.cts': 'import type { branch } from "#branch" with { "resolution-mode": "import" };\n',
  }, 'ts');
  const targets = from => facts.imports.filter(e => e.from === from).map(e => e.to);
  assert.deepEqual(targets('entry.ts'), ['esm.mjs']);
  assert.deepEqual(targets('entry.mts'), ['esm.mjs']);
  assert.deepEqual(targets('entry.cts'), ['cjs.cjs', 'cjs.cjs', 'cjs.cjs', 'esm.mjs']);
  assert.deepEqual(targets('types.mts'), ['cjs.cjs']);
  assert.deepEqual(targets('types.cts'), ['esm.mjs']);
  assert.equal(facts.imports.find(e => e.from === 'types.mts').typeOnly, true);
  assert.deepEqual(targets('nested/entry.ts'), [undefined], 'a nearer package without imports hides the outer imports map');
});

test('Unavailable and blocked package conditions stay unresolved instead of choosing a different branch', (t) => {
  const { facts } = analyze(t, {
    'package.json': JSON.stringify({ type: 'module', imports: {
      '#only-import': { import: './esm.mjs' },
      '#only-require': { require: './fallback.cjs' },
      '#blocked': null,
    } }),
    'esm.mjs': 'export const branch = 1;\n',
    'fallback.cjs': 'exports.branch = 2;\n',
    'entry.mjs': 'import "#only-import";\nimport "#only-require";\nimport "#blocked";\n',
    'entry.cjs': 'require("#only-import");\nrequire("#only-require");\nrequire("#blocked");\n',
  }, 'ts');
  assert.deepEqual(facts.imports.map(e => [e.from, e.resolved, e.to]), [
    ['entry.cjs', false, undefined], ['entry.cjs', true, 'fallback.cjs'], ['entry.cjs', false, undefined],
    ['entry.mjs', true, 'esm.mjs'], ['entry.mjs', false, undefined], ['entry.mjs', false, undefined],
  ]);
});

test('Module IDs are unique and deterministic for path, case, root-file and Unicode collisions', (t) => {
  const { facts, graph } = analyze(t, { 'a-b/x.py': 'import core\n', 'a/b/x.py': 'import core\n', 'core.py': '', 'core/sub.py': '', '中文/x.py': '', '日本語/x.py': '' });
  assert.equal(new Set(graph.modules.map((m) => m.id)).size, graph.modules.length);
  assert.equal(new Set(graph.edges.map((e) => e.from)).size, 2);
  const reordered = buildModuleGraph({ ...facts, files: [...facts.files].reverse() });
  assert.deepEqual(reordered.modules.map((m) => [m.label, m.id]), graph.modules.map((m) => [m.label, m.id]));
  for (const id of Object.values(graph.fileModules)) assert.ok(graph.modules.some((m) => m.id === id));
  const caseGraph = buildModuleGraph({ ...facts, imports: [], files: ['Case/x.py', 'case/x.py'].map((p) => ({ path: p, role: 'source', loc: 0 })) });
  assert.equal(new Set(caseGraph.modules.map((m) => m.id)).size, 2);
});

test('Overlay uses exact ownership for root files and explicitly grouped modules', (t) => {
  const { facts, graph } = analyze(t, { 'a.py': '', 'b.py': '', 'src/c.py': '' }, 'py', { modules: { groups: { custom: ['src/**'] } } });
  const ir = { components: ['a.py', 'b.py', 'src/c.py'].map((file, i) => ({ id: `c${i}`, label: file, sources: [{ path: file }] })) };
  const result = buildOverlay({ ir, graph, facts, html: '<body><div class="toolbar"></div><svg><g data-node-id="c0"></g></svg></body>' });
  const payload = JSON.parse(result.html.match(/id="bauify-analysis">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(payload.components.map((c) => c.fileList.map((f) => f.path)), [['a.py'], ['b.py'], ['src/c.py']]);
  const script = result.html.match(/id="bauify-script">([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(script), 'the embedded viewer script must remain valid JavaScript');
});

test('Semantic validation rejects duplicate IDs, dangling edges and inconsistent ownership', (t) => {
  const { graph, facts } = analyze(t, { 'a.py': 'import b\n', 'b.py': '' });
  const duplicate = structuredClone(graph); duplicate.modules[1].id = duplicate.modules[0].id;
  assert.ok(schemaErrors('module-graph', duplicate).some((e) => e.message.includes('unique')));
  const missing = structuredClone(graph); missing.edges[0].to = 'missing';
  assert.ok(schemaErrors('module-graph', missing).some((e) => e.message.includes('existing module')));
  const wrongOwner = structuredClone(graph); wrongOwner.fileModules['a.py'] = 'b';
  assert.ok(schemaErrors('module-graph', wrongOwner).some((e) => e.message.includes('ownership')));
  const badFacts = structuredClone(facts); badFacts.imports[0].to = 'missing.py';
  assert.ok(schemaErrors('raw-facts', badFacts).some((e) => e.message.includes('recorded file')));
});

test('evaluate rejects raw facts from a different revision and invalid file records', (t) => {
  const { graph, facts } = analyze(t, { 'a.py': 'import b\n', 'b.py': '' });
  const code = (fn) => { try { fn(); } catch (error) { assert.ok(error instanceof DiagnosticError); return error.diagnostics[0].code; } assert.fail('expected a diagnostic'); };
  const other = structuredClone(facts); other.repository.revision = 'a'.repeat(40);
  assert.equal(code(() => evaluateGraph(graph, {}, other)), 'input/facts-incompatible');
  const invalid = structuredClone(facts); invalid.files[0] = null;
  assert.equal(code(() => evaluateGraph(graph, {}, invalid)), 'input/facts-incompatible');
});

test('single-file runtime cycles retain eager and deferred risk semantics', (t) => {
  const eager = analyze(t, { 'a/x.py': 'from a.x import X as Y\nX = 1\n' });
  assert.equal(eager.cycles.length, 1);
  assert.deepEqual(eager.cycles[0].subject.files, ['a/x.py']);
  assert.deepEqual(eager.cycles[0].evidence.path, ['a/x.py']);
  assert.equal(eager.cycles[0].severity, 'error');
  assert.equal(eager.cycles[0].evidence.risk.loading, 'potential-partial-init');
  const lazy = analyze(t, { 'a/x.py': 'def load():\n    import a.x\n' });
  assert.equal(lazy.cycles.length, 1);
  assert.equal(lazy.cycles[0].evidence.risk.loading, 'not-proven');
  const typed = analyze(t, { 'a/x.py': 'from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n    import a.x\n' });
  assert.equal(typed.cycles.length, 0);
});

test('TypeScript extraction ignores ancestor configs but honors a root config', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'bauify-parent-config-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'project');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'entry.ts'), "import { type T } from './dep';\nimport '@alias/dep';\n");
  fs.writeFileSync(path.join(root, 'dep.ts'), 'export type T = string;\n');
  const baseline = extractTs(root, config).imports;
  const options = { compilerOptions: { verbatimModuleSyntax: true, baseUrl: './project', paths: { '@alias/*': ['*'] } } };
  fs.writeFileSync(path.join(parent, 'tsconfig.json'), JSON.stringify(options));
  assert.deepEqual(extractTs(root, config).imports, baseline);
  fs.writeFileSync(path.join(parent, 'tsconfig.json'), '{ invalid');
  assert.deepEqual(extractTs(root, config).imports, baseline);
  options.compilerOptions.baseUrl = '.';
  fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify(options));
  const imports = extractTs(root, config).imports;
  assert.equal(imports[0].typeOnly, undefined);
  assert.equal(imports[1].to, 'dep.ts');
});

test('raw facts reject unresolved implicit package initialization edges', (t) => {
  const { facts } = analyze(t, { 'a.py': 'import pkg.sub\n', 'pkg/__init__.py': '', 'pkg/sub.py': '' });
  const invalid = structuredClone(facts);
  const edge = invalid.imports.find((e) => e.implicit);
  assert.ok(edge);
  edge.resolved = false;
  delete edge.to;
  assert.notDeepEqual(schemaErrors('raw-facts', invalid), []);
});

test('review regressions: loop targets and statement-scoped initializer deduplication', (t) => {
  const { facts } = analyze(t, {
    'entry.py': 'import pkg.a, pkg.b\nimport pkg.a; import pkg.b; import importlib\nfor items[importlib.import_module(name).key] in values:\n    pass\n',
    'pkg/__init__.py': '', 'pkg/a.py': '', 'pkg/b.py': '',
  });
  assert.equal(facts.imports.filter((e) => e.implicit && e.line === 1).length, 1);
  assert.equal(facts.imports.filter((e) => e.implicit && e.line === 2).length, 2);
  const opaque = facts.imports.find((e) => e.specifier === '<computed>');
  assert.equal(opaque.conditional, true);
  assert.equal(facts.unresolved.opaque, 1);
});

test('review regressions: explicit zero eager counts and legacy graph classification', (t) => {
  const { graph } = analyze(t, { 'a.py': 'def f():\n    import b\n', 'b.py': 'import a\n' });
  assert.ok(graph.edges.some((e) => e.kinds.eager === 0));
  assert.equal(evaluate(graph).diagnostics.find((d) => d.code === 'coupling/cycle').evidence.kind, 'mixed');
  for (const e of graph.edges) e.kinds = { static: e.weight };
  assert.deepEqual(schemaErrors('module-graph', graph), []);
  assert.equal(evaluate(graph).diagnostics.find((d) => d.code === 'coupling/cycle').evidence.kind, 'eager');
});

test('review regressions: import evidence and ownership errors are order independent', (t) => {
  const { facts, graph } = analyze(t, { 'a.py': 'import b\n', 'b.py': 'import a\n' });
  facts.imports = Array.from({ length: 20 }, (_, n) => ({ ...facts.imports[0], names: ['Z', String(n)] })).concat(facts.imports[1]);
  const first = evaluate(graph, {}, facts);
  facts.imports.reverse();
  assert.deepEqual(evaluate(graph, {}, facts), first);
  graph.fileModules = { 'z.py': 'missing-z', 'a.py': 'missing-a' };
  const errors = schemaErrors('module-graph', graph);
  graph.fileModules = Object.fromEntries(Object.entries(graph.fileModules).reverse());
  assert.deepEqual(schemaErrors('module-graph', graph), errors);
});

test('review regressions: overlay renders candidate references without safety claims', (t) => {
  const { facts, graph } = analyze(t, { 'a.py': 'import b\nclass A: pass\n', 'b.py': 'from a import A\n' });
  const ir = { components: [{ id: 'a', label: 'a', sources: [{ path: 'a.py' }] }] };
  const result = buildOverlay({ ir, graph, facts, html: '<body><div class="toolbar"></div><svg><g data-node-id="a"></g></svg></body>' });
  const script = result.html.match(/id="bauify-script">([\s\S]*?)<\/script>/)[1];
  const cardStart = script.indexOf('  function findingCard');
  const cardEnd = script.indexOf('\n  }', cardStart) + 4;
  const functions = script.slice(script.indexOf('  function ref('), cardEnd);
  const render = new Function('tr', 'function esc(v){return String(v)}; function short(v){return v};' + functions + '; return findingCard;')(createTranslator());
  const finding = evaluate(graph, {}, facts).diagnostics.find((d) => d.code === 'coupling/import-cycle');
  finding.evidence.imports.push({ file: 'a.py', line: 1, to: 'b.py', conditional: true });
  const card = render(finding);
  assert.match(card, /Potential partial initialization/);
  assert.match(card, /Execution timing is not proven/);
  assert.doesNotMatch(card, /keeps the cycle out|Raises ImportError/);
  assert.doesNotThrow(() => new Function(script));
});

test('evaluate rejects changed dependency aggregates with identical metadata', (t) => {
  const { graph, facts } = analyze(t, { 'a.py': 'import b\n', 'b.py': 'import a\n' });
  assert.doesNotThrow(() => evaluateGraph(graph, {}, facts));
  const changes = [
    (g) => {
      const removed = g.edges.pop();
      g.modules.find((module) => module.id === removed.from).fanOut--;
      g.modules.find((module) => module.id === removed.to).fanIn--;
    },
    (g) => { g.edges[0].weight++; },
    (g) => { g.edges[0].kinds.eager = 0; },
  ];
  for (const change of changes) {
    const altered = structuredClone(graph); change(altered);
    assert.throws(() => evaluateGraph(altered, {}, facts), (error) => error instanceof DiagnosticError && error.diagnostics[0].code === 'input/facts-incompatible');
  }
});

test('evaluate reconciles persisted module lines and excluded file counts with raw facts', t => {
  const { graph, facts } = analyze(t, {
    'app/main.py': 'import engine.core\n',
    'app/setup.py': 'ready = True\n',
    'engine/core.py': 'def run():\n    pass\n',
    'tests/test_app.py': 'import app.main\n',
    'empty.py': '',
  });
  assert.equal(graph.excluded.files, 1);
  const index = graph.modules.findIndex(module => module.path === 'app');
  assert.equal(graph.modules[index].loc, 2);
  assert.equal(graph.modules.find(module => module.entry.includes('empty.py')).loc, 0);
  const valid = evaluateGraph(graph, {}, facts);
  for (const [issuePath, change] of [
    ['/excluded/files', altered => { altered.excluded.files++; }],
    [`/modules/${index}/loc`, altered => { altered.modules[index].loc += 100_000; }],
  ]) {
    const altered = structuredClone(graph);
    change(altered);
    assert.throws(() => evaluateGraph(altered, {}, facts), error => {
      const [issue] = error.diagnostics;
      assert.equal(issue.code, 'input/facts-incompatible');
      assert.deepEqual(issue.evidence.errors.map(entry => entry.path), [issuePath]);
      return true;
    });
  }
  const reordered = structuredClone(graph);
  reordered.modules.reverse();
  assert.deepEqual(evaluateGraph(reordered, {}, facts).diagnostics, valid.diagnostics);

  const legacy = structuredClone(graph);
  delete legacy.fileModules;
  legacy.modules[index].loc += 100_000;
  legacy.excluded.files++;
  assert.doesNotThrow(() => evaluateGraph(legacy, {}, facts));
});

test('Python generic function bounds retain deferred imports on 3.12+', (t) => {
  const { facts } = analyze(t, { 'a.py': 'def f[T: __import__(name)]():\n    pass\n' });
  const edge = facts.imports.find((e) => e.specifier === '<computed>');
  assert.ok(edge);
  assert.equal(edge.lazy, true);
  assert.equal(facts.unresolved.opaque, 1);
});

test('overlay draws a recorded singleton self-import instead of missing-path text', (t) => {
  const { graph, facts, cycles } = analyze(t, { 'a.py': 'import a\n' });
  const ir = { components: [{ id: 'a', label: 'a', sources: [{ path: 'a.py' }] }] };
  const result = buildOverlay({ ir, graph, facts, html: '<body><div class="toolbar"></div><svg><g data-node-id="a"></g></svg></body>' });
  const script = result.html.match(/id="bauify-script">([\s\S]*?)<\/script>/)[1];
  const start = script.indexOf('  function cycleDiagram(');
  const end = script.indexOf('\n  }', start) + 4;
  const draw = new Function('tr', 'function svgOpen(){return "<svg>"};function short(v){return v};function nodeRect(){return "<rect/>"};function arrow(){throw Error("self-loop must use curved path")};' + script.slice(start, end) + ';return cycleDiagram;')(createTranslator());
  const output = draw({ fileList: [{ path: 'a.py' }], modules: [] }, cycles);
  assert.match(output, /<path/);
  assert.match(output, /<rect/);
  assert.doesNotMatch(output, /Cycle path not recorded/);
  assert.doesNotThrow(() => new Function(script));
});

test('eager module cycles choose a supporting eager path despite shorter lazy cycles', (t) => {
  const { findings } = analyze(t, { 'a.py': 'import b\n', 'b.py': 'import c\ndef f():\n    import a\n', 'c.py': 'import a\n' });
  const cycle = findings.diagnostics.find((f) => f.code === 'coupling/cycle');
  assert.equal(cycle.evidence.kind, 'eager');
  assert.equal(cycle.evidence.path.length, 3);
  cycle.evidence.path.forEach((from, i, nodes) => {
    const edge = cycle.evidence.edges.find((e) => e.from === from && e.to === nodes[(i + 1) % nodes.length]);
    assert.equal(edge.deferred, false);
  });
});

test('finally imports inherit enclosing flags instead of adding a conditional guard', (t) => {
  const { facts } = analyze(t, { 'a.py': 'try:\n    pass\nfinally:\n    import b\nif flag:\n    try:\n        pass\n    finally:\n        import b\ndef f():\n    try:\n        pass\n    finally:\n        import b\n', 'b.py': '' });
  const imports = facts.imports.filter((e) => e.to === 'b.py');
  assert.equal(imports.length, 3);
  assert.equal(imports[0].conditional, undefined);
  assert.equal(imports[1].conditional, true);
  assert.equal(imports[2].lazy, true);
  assert.equal(imports[2].conditional, undefined);
});

test('Python 3.12 class bounds and aliases are lazy while class bases and bodies are eager', (t) => {
  const { facts } = analyze(t, { 'a.py': 'class C[T: __import__(bound)](__import__(base).Base):\n    value = __import__(body)\ntype Alias[T: __import__(constraint)] = __import__(alias)\n' });
  assert.equal(facts.unresolved.opaque, 5);
  assert.equal(facts.imports.filter((e) => e.lazy).length, 3);
  assert.equal(facts.imports.filter((e) => !e.lazy).length, 2);
});

test('module kind evidence rejects empty and eager-only counts while preserving legacy forms', (t) => {
  const { graph } = analyze(t, { 'a.py': 'import b\n', 'b.py': '' });
  for (const kinds of [{}, { eager: 0 }, { eager: 1 }]) {
    graph.edges[0].kinds = kinds;
    assert.notDeepEqual(schemaErrors('module-graph', graph), []);
  }
  for (const kinds of [{ static: 1 }, { eager: 0, lazy: 1 }, { eager: 1, static: 1 }]) {
    graph.edges[0].kinds = kinds;
    assert.deepEqual(schemaErrors('module-graph', graph), []);
  }
});

test('Python expression guards preserve eager prefixes and deferred bodies', (t) => {
  const expressions = [
    '__import__("b") if flag else None',
    'flag and __import__("b")',
    'flag or __import__("b")',
    '(__import__("b") for x in [])',
    '[__import__("b") for x in []]',
    '{__import__("b") for x in []}',
    '{x: __import__("b") for x in []}',
  ];
  for (const expression of expressions) {
    const { facts, cycles } = analyze(t, { 'a.py': `value = ${expression}\n`, 'b.py': 'import a\n' });
    assert.equal(facts.imports.find(e => e.to === 'b.py').conditional, true, expression);
    assert.equal(cycles[0].severity, 'warning', expression);
  }
  for (const expression of ['__import__("b") and flag', 'value if __import__("b") else None', '(x for x in __import__("b"))', '[x for x in __import__("b")]']) {
    const { facts, cycles } = analyze(t, { 'a.py': `value = ${expression}\n`, 'b.py': 'import a\n' });
    const edge = facts.imports.find(e => e.to === 'b.py');
    assert.equal(edge.conditional, undefined, expression);
    assert.equal(edge.lazy, undefined, expression);
    assert.equal(cycles[0].severity, 'error', expression);
  }
  const { facts } = analyze(t, {
    'a.py': 'value = (__import__("elt") for x in __import__("outer") if __import__("guard") for y in __import__("inner"))\ndef f():\n    return [x for x in __import__("nested")]\n',
  });
  for (const name of ['elt', 'guard', 'inner']) {
    const edge = facts.imports.find(e => e.specifier === name);
    assert.equal(edge.lazy, true);
    assert.equal(edge.conditional, true);
  }
  assert.equal(facts.imports.find(e => e.specifier === 'outer').lazy, undefined);
  assert.equal(facts.imports.find(e => e.specifier === 'nested').lazy, true);
});

test('declaration imports remain structural without runtime cycles', (t) => {
  for (const extension of ['mts', 'cts']) {
    const suffix = extension === 'mts' ? 'mjs' : 'cjs';
    const { facts, cycles, graph } = analyze(t, {
      [`a.d.${extension}`]: `import { B } from './b.${suffix}'; export interface A { b: B }`,
      [`b.d.${extension}`]: `export { A } from './a.${suffix}'; export interface B { value: string }`,
    }, 'ts');
    assert.equal(facts.imports.length, 2);
    assert.ok(facts.imports.every(e => e.typeOnly));
    assert.equal(graph.edges.length, 2);
    assert.equal(cycles.length, 0);
  }
});

test('raw facts reject undercounted and overcounted unresolved imports', (t) => {
  const { facts } = analyze(t, { 'a.py': 'import missing\n' });
  assert.deepEqual(schemaErrors('raw-facts', facts), []);
  for (const total of [0, 2]) {
    const changed = structuredClone(facts);
    changed.unresolved = { external: total, outside: 0, unknown: 0, opaque: 0 };
    assert.ok(schemaErrors('raw-facts', changed).some(e => e.path === '/unresolved'));
  }
});
