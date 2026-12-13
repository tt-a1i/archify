// graphs: hand-verified module graph for the synthetic fixture, through the
// library stages (extract → graphs) the button runs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { test } from 'node:test';
import { BAUIFY_ROOT } from './helpers.mjs';
import { extractFacts, buildGraph } from '../lib/analysis.mjs';
import { buildModuleGraph } from '../graphs/module.mjs';
import { matcher } from '../core/index.mjs';
import { schemaErrors } from '../schemas/index.mjs';

const FIXTURE = path.join(BAUIFY_ROOT, 'test', 'fixtures', 'ts-basic');

test('graphs: the synthetic fixture folds into a hand-verified two-module graph', () => {
  const { facts, config } = extractFacts(FIXTURE, { language: 'ts' });
  const graph = buildGraph(facts, config);
  assert.deepEqual(graph.excluded, { roles: ['generated', 'test'], files: 2 });
  assert.deepEqual(graph.modules.map((m) => [m.id, m.files, m.fanIn, m.fanOut, m.instability]), [
    ['src', 1, 0, 1, 1],
    ['src-lib', 2, 1, 0, 0],
  ]);
  // src/index.mjs → helper (static + export) and lazy (dynamic): three file edges, one module edge.
  assert.deepEqual(graph.edges.map((e) => [e.from, e.to, e.weight, e.kinds]), [
    ['src', 'src-lib', 3, { dynamic: 1, eager: 2, export: 1, lazy: 1, static: 1 }],
  ]);
  assert.equal(graph.edges[0].evidence.length, 3);
  assert.deepEqual(schemaErrors('module-graph', graph), []);
  graph.modules[0].fanOut = graph.edges[0].weight;
  graph.modules[1].fanIn = 0;
  assert.deepEqual(schemaErrors('module-graph', graph).map(({ path, message }) => [path, message]), [
    ['/modules/0/fanOut', 'must match graph edge counts'],
    ['/modules/1/fanIn', 'must match graph edge counts'],
  ]);
});

test('graphs: explicit groups win over depth, and a deeper package folds into its depth-level ancestor', () => {
  const { facts } = extractFacts(FIXTURE, { language: 'ts' });
  const grouped = buildModuleGraph(facts, { modules: { groups: { everything: ['src/**'] } } });
  assert.deepEqual(grouped.modules.map((m) => m.id), ['everything']);
  assert.deepEqual(grouped.edges, []);
  const depth1 = buildModuleGraph(facts, { modules: { depth: 1 } });
  assert.deepEqual(depth1.modules.map((m) => m.id), ['src']);
});

test('graphs: module IDs reserve existing suffixes and entries use import, basename, and path order', () => {
  const suffix = key => createHash('sha256').update(key).digest('hex').slice(0, 12);
  const reserved = `foo-bar-${suffix('Foo Bar')}`;
  const files = [
    'team/main.py', 'team/index.py', 'team/z.py', 'team/cli.py', 'team/a.py',
    'Foo Bar/a.py', 'foo-bar/b.py', `${reserved}/c.py`,
    'root.py', 'root/nested.py',
  ].map(path => ({ path, role: 'source', loc: 1 }));
  const imports = [
    ['root.py', 'team/z.py'], ['root.py', 'team/z.py'], ['root.py', 'team/index.py'],
    ['root.py', 'team/cli.py'], ['root.py', 'team/a.py'], ['team/main.py', 'team/index.py'],
  ].map(([from, to], index) => ({ from, to, line: index + 1, kind: 'static', resolved: true }));
  const facts = { repository: { language: 'py' }, files, imports };
  const config = { modules: { groups: { '': 'root/**' } } };
  const graph = buildModuleGraph(facts, config);
  const expected = [
    [reserved, reserved, reserved, [`${reserved}/c.py`]],
    [`${reserved}-x`, 'Foo Bar', 'Foo Bar', ['Foo Bar/a.py']],
    [`foo-bar-${suffix('foo-bar')}`, 'foo-bar', 'foo-bar', ['foo-bar/b.py']],
    [`root-${suffix('')}`, '(root)', '', ['root/nested.py']],
    [`root-${suffix('file:root.py')}`, 'root.py', '', ['root.py']],
    ['team', 'team', 'team', ['team/z.py', 'team/cli.py', 'team/index.py']],
  ].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  assert.deepEqual(graph.modules.map(({ id, label, path, entry }) => [id, label, path, entry]), expected);
  assert.equal(graph.edges[0].from, `root-${suffix('file:root.py')}`);
  assert.equal(graph.edges[0].to, 'team');
  assert.equal(graph.edges[0].weight, 5);
  assert.equal(JSON.stringify(buildModuleGraph({ ...facts, files: [...files].reverse() }, config)), JSON.stringify(graph));
});

test('graphs: Java source-root grouping preserves the graph and visits path arrays linearly', () => {
  const root = 'src/main/java/org/example';
  const repository = { language: 'java' };
  function graphFor(size) {
    const files = Array.from({ length: size }, (_, index) => ({
      path: `${root}/${index % 2 === 0 ? 'api' : 'store'}/Class${String(index).padStart(5, '0')}.java`,
      loc: 2,
    }));
    const [{ path: from }, { path: to }] = files;
    const facts = { repository, files, packageMarkers: ['pom.xml'], imports: [{ from, to, resolved: true, kind: 'static', line: 1 }], unresolved: [] };

    // Count paths presented to array iteration, including spreads of growing
    // buckets. The operation count avoids a timing threshold for CI machines.
    const iterator = Array.prototype[Symbol.iterator];
    let pathVisits = 0;
    let graph;
    try {
      Array.prototype[Symbol.iterator] = function () {
        if (this.length > 2 && typeof this[0] === 'string' && this[0].startsWith(`${root}/`)) pathVisits += this.length;
        return iterator.call(this);
      };
      graph = buildModuleGraph(facts);
    } finally {
      Array.prototype[Symbol.iterator] = iterator;
    }

    const api = 'src-main-java-org-example-api';
    const store = 'src-main-java-org-example-store';
    assert.deepEqual(graph, {
      schema_version: 1,
      repository,
      grouping: { depth: 2, packageBoundaries: true, groups: [], java: 'packages' },
      excluded: { roles: ['generated', 'test'], files: 0 },
      modules: [
        { id: api, label: `${root}/api`, path: `${root}/api`, files: size / 2, loc: size, fanIn: 0, fanOut: 1, instability: 1, entry: [from, files[2].path, files[4].path] },
        { id: store, label: `${root}/store`, path: `${root}/store`, files: size / 2, loc: size, fanIn: 1, fanOut: 0, instability: 0, entry: [to, files[3].path, files[5].path] },
      ],
      fileModules: Object.fromEntries(files.map(({ path }, index) => [path, index % 2 === 0 ? api : store])),
      edges: [{ from: api, to: store, weight: 1, kinds: { eager: 0, static: 1 }, evidence: [{ file: from, line: 1, to }] }],
      unresolved: [],
    });
    return pathVisits;
  }

  const small = graphFor(2_000);
  const large = graphFor(8_000);
  assert.ok(large <= 4 * small + 8_000, `Path visits grew from ${small} to ${large} for 4× as many sources.`);
  assert.ok(large <= 5 * 8_000, `Expected a bounded number of visits per source, got ${large}.`);
});

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Use the original path and edge rules as a small reference. Java ownership
// is supplied by each fixture so the test does not replicate its package split.
function referenceGraph(facts, input, java, javaKeys) {
  const { depth, groups, packageBoundaries } = { depth: 2, groups: {}, packageBoundaries: true, ...input };
  const roles = ['generated', 'test'];
  const active = facts.files.filter(file => !roles.includes(file.role));
  const markers = [...facts.files.map(file => file.path), ...facts.packageMarkers]
    .map(path => path.split('/'))
    .filter(parts => ['package.json', 'pyproject.toml', '__init__.py'].includes(parts.pop()) && parts.length <= depth)
    .sort((a, b) => b.length - a.length)
    .map(parts => parts.join('/')).filter(Boolean);
  const groupRules = Object.entries(groups).map(([key, globs]) => [key, matcher([globs].flat())]);
  let nestedTs = false;
  const byKey = new Map();
  const fileKeys = new Map();
  for (const file of active) {
    const parts = file.path.split('/').slice(0, -1);
    const dir = parts.join('/');
    const source = parts.lastIndexOf('src');
    let key = groupRules.find(([, match]) => match(file.path))?.[0] ?? javaKeys?.get(file.path);
    if (key === undefined && facts.repository.language === 'ts' && packageBoundaries && input.depth === undefined && source > 0) {
      nestedTs = true;
      key = parts.slice(0, source + 2).join('/');
    }
    if (key === undefined) {
      const boundary = packageBoundaries && markers.find(marker => dir === marker || dir.startsWith(`${marker}/`));
      key = dir ? boundary || parts.slice(0, depth).join('/') : `file:${file.path}`;
    }
    fileKeys.set(file.path, key);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(file);
  }

  const bases = [...byKey.keys()].map(key => {
    const label = key.startsWith('file:') ? key.slice(5).replace(/\.[^.]+$/, '') : key;
    const slug = label.replace(/[^A-Za-z0-9_]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
    return [key, key === '' ? 'root' : !slug ? 'module' : slug.startsWith('_') ? `module-${slug}` : slug];
  });
  const reservedIds = new Set(bases.map(([, base]) => base));
  const ids = new Map(bases.sort(([a], [b]) => compare(a, b)).map(([key, base]) => {
    if (bases.filter(([, other]) => base === other).length === 1) return [key, base];
    let id = `${base}-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
    while (reservedIds.has(id)) id += '-x';
    reservedIds.add(id);
    return [key, id];
  }));

  const cross = facts.imports.filter(({ from, to, resolved }) => resolved && fileKeys.has(from) && fileKeys.has(to) && fileKeys.get(from) !== fileKeys.get(to));
  const buckets = new Map();
  for (const imp of cross) {
    const fromKey = fileKeys.get(imp.from);
    const toKey = fileKeys.get(imp.to);
    if (!buckets.has(fromKey)) buckets.set(fromKey, new Map());
    const targets = buckets.get(fromKey);
    if (!targets.has(toKey)) targets.set(toKey, []);
    targets.get(toKey).push(imp);
  }
  const flags = ['lazy', 'typeOnly', 'conditional', 'implicit'];
  const lang = facts.repository.language;
  const deferred = imp => lang === 'ts' && imp.kind === 'dynamic';
  const edges = [...buckets.values()].flatMap(targets => [...targets.values()]).map(imports => {
    const [{ from, to }] = imports;
    const kinds = { eager: 0 };
    for (const imp of imports) {
      for (const kind of [imp.kind, ...flags.filter(flag => imp[flag])]) kinds[kind] = (kinds[kind] ?? 0) + 1;
      if (!['java', 'rust', 'c', 'cpp'].includes(lang) && !deferred(imp) && !flags.slice(0, 3).some(flag => imp[flag])) kinds.eager += 1;
    }
    const evidence = imports.slice(0, 5).map(imp => ({
      file: imp.from, line: imp.line, to: imp.to, ...(imp.contexts ? { contexts: imp.contexts } : {}),
      ...Object.fromEntries(flags.filter(flag => imp[flag]).map(flag => [flag, true])),
      ...(deferred(imp) ? { deferred: true } : {}),
    }));
    return { from: ids.get(fileKeys.get(from)), to: ids.get(fileKeys.get(to)), weight: imports.length, kinds: Object.fromEntries(Object.entries(kinds).sort()), evidence };
  }).sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));

  const incoming = path => cross.filter(imp => imp.to === path).length;
  const named = path => /(?:^|\/)(?:index|__init__|main|cli|app)(?:\.[^/.]+)?$/.test(path);
  const modules = [...byKey].map(([key, files]) => {
    const id = ids.get(key);
    const fanIn = edges.filter(edge => edge.to === id).length;
    const fanOut = edges.filter(edge => edge.from === id).length;
    const root = key.startsWith('file:');
    return {
      id, label: root ? key.slice(5) : key || '(root)', path: root ? '' : key,
      files: files.length, loc: files.reduce((sum, file) => sum + file.loc, 0), fanIn, fanOut,
      instability: fanIn + fanOut === 0 ? null : Math.round(1000 * fanOut / (fanIn + fanOut)) / 1000,
      entry: files.map(file => file.path)
        .sort((a, b) => incoming(b) - incoming(a) || named(b) - named(a) || compare(a, b)).slice(0, 3),
    };
  }).sort((a, b) => compare(a.id, b.id));
  const grouping = { depth, packageBoundaries, groups: Object.keys(groups).sort() };
  if (java) grouping.java = java;
  if (nestedTs) grouping.typescript = 'nested-source-roots-v2';
  return {
    schema_version: 1, repository: facts.repository, grouping,
    excluded: { roles, files: facts.files.length - active.length }, modules,
    fileModules: Object.fromEntries([...fileKeys].sort(([a], [b]) => compare(a, b)).map(([file, key]) => [file, ids.get(key)])),
    edges, unresolved: facts.unresolved,
  };
}

function graphFacts(language, paths, packageMarkers = [], imports = []) {
  return {
    repository: { language }, files: paths.map((path, index) => ({ path, loc: index + 1 })),
    packageMarkers, imports, unresolved: { external: 1 },
  };
}

function assertGraphParity(facts, options = {}, java, javaKeys) {
  assert.equal(
    JSON.stringify(buildModuleGraph(facts, { modules: options })),
    JSON.stringify(referenceGraph(facts, options, java, javaKeys)),
    JSON.stringify({ language: facts.repository.language, options, java }),
  );
}

test('graphs: Java build owners include the root and keep unowned sources at directory depth', () => {
  const javaKeys = new Map([
    ['apps/src/main/java/org/App.java', 'apps'],
    ['apps/tools/src/main/java/org/Tool.java', 'apps/tools'],
    ['apps2/src/main/java/org/Other.java', undefined],
    ['outside/src/main/java/org/Outside.java', undefined],
    ['Root.java', undefined],
  ]);
  const [from, to] = javaKeys.keys();
  const markers = ['apps/pom.xml', 'apps/tools/build.gradle.kts', 'no-sources/build.gradle'];
  const facts = graphFacts('java', [...javaKeys.keys()], markers, [{ from, to, kind: 'static', resolved: true, line: 1 }]);
  assertGraphParity(facts, {}, 'build-modules', javaKeys);
  const rootKeys = new Map(javaKeys);
  rootKeys.set('apps2/src/main/java/org/Other.java', '');
  rootKeys.set('outside/src/main/java/org/Outside.java', '');
  assertGraphParity({ ...facts, packageMarkers: ['pom.xml', ...markers] }, {}, 'build-modules', rootKeys);
  assertGraphParity(facts, { depth: 3 });
  assertGraphParity(facts, { packageBoundaries: false });
});

test('graphs: Java in a single build splits packages below each shared source prefix', () => {
  const javaKeys = new Map([
    ['src/main/java/module-info.java', 'src/main/java'],
    ['src/main/java/org/app/api/A.java', 'src/main/java/org/app/api'],
    ['src/main/java/org//app/api/internal/A2.java', 'src/main/java/org/app/api'],
    ['src/main/java/org/app/api2/B.java', 'src/main/java/org/app/api2'],
    ['src/demo/java/org/C.java', 'src/demo/java/org'],
    ['src/demo/java/org/sub/D.java', 'src/demo/java/org/sub'],
    ['outside/extra/A.java', undefined],
  ]);
  assertGraphParity(graphFacts('java', [...javaKeys.keys()], ['pom.xml']), {}, 'packages', javaKeys);

  const noSourceRoots = new Map([
    ['server/api/A.java', 'server/api'], ['server/core/extra/B.java', 'server/core'], ['server/C.java', 'server'],
  ]);
  assertGraphParity(graphFacts('java', [...noSourceRoots.keys()]), {}, 'packages', noSourceRoots);
});

test('graphs: TypeScript uses the innermost nested src unless grouping is configured', () => {
  const facts = graphFacts('ts', [
    'src/a.ts', 'src/root/extra/a.ts', 'apps/web/src/index.ts', 'apps/web/src/ui/Button.tsx',
    'apps/web/src/ui/forms/Input.tsx', 'apps/src/nested/src/index.ts', 'apps/src/nested/src/a/b.ts',
    'apps/web/src//Button.tsx', 'apps/web/src//features/Button.tsx', '/src/a.ts', 'foo/src', 'apps/src/src/c/d.ts',
  ], ['package.json', 'apps/web/package.json']);
  assertGraphParity(facts);
  assertGraphParity(facts, { depth: 3 });
  assertGraphParity(facts, { packageBoundaries: false });
  assertGraphParity(facts, { groups: { client: ['apps/web/**'], source: '/src/**' } });
  assertGraphParity(facts, { groups: { allApps: 'apps/**', source: '/src/**' } });
});

test('graphs: Python and JS use the closest package boundary within the depth budget', () => {
  for (const [language, extension] of [['py', 'py'], ['ts', 'js']]) {
    const facts = graphFacts(language, [
      'root', 'tree/branch/feature/deep/end', 'tree/branch/fixture/more/end',
      'tree/branching/more/end', 'tree/bundle/feature/deep/end', 'tree/bundled/feature/deep/end',
      'other/feature/deep/end', 'other//feature/deep/end',
    ].map(path => `${path}.${extension}`), [
      'package.json', 'tree/package.json', 'tree/branch/pyproject.toml',
      'tree/branch/feature/deep/package.json', 'other//package.json', 'other/feature/ignore.json',
    ]);
    facts.files.push({ path: 'tree/bundle/feature/__init__.py', loc: 1, role: 'test' });
    assertGraphParity(facts);
    for (const depth of [1, 2, 3, 4]) assertGraphParity(facts, { depth });
    assertGraphParity(facts, { depth: 4, packageBoundaries: false });
  }
});

test('graphs: import flag counts, evidence order, and entry selection retain serialized parity', () => {
  const [from, to, alternate, peer, excluded] = ['left/main', 'right/z', 'right/a', 'right/cli', 'test/x'];
  const variants = [
    { kind: 'dynamic', contexts: ['load'], lazy: true, typeOnly: true, conditional: true, implicit: true },
    { kind: 'dynamic' }, { implicit: true }, { conditional: true, contexts: [] }, { typeOnly: true },
    { lazy: true }, {}, { to: alternate }, { to: alternate }, { to: peer, resolved: false },
    { to: 'missing' }, { to: excluded }, { from: to, to: alternate }, { from: to, to: from },
  ];
  const imports = variants.map((extra, index) => ({ from, to, line: index + 1, resolved: true, kind: 'static', ...extra }));
  for (const language of ['ts', 'py', 'go', 'java', 'rust', 'c', 'cpp']) {
    const facts = graphFacts(language, [from, to, alternate, peer, 'right/aa', excluded], [], imports);
    facts.files.at(-1).role = 'generated';
    assertGraphParity(facts, { depth: 1 });
  }
});

test('graphs: group names containing NUL preserve distinct validated module edges', () => {
  const groups = { a: 'one.ts', 'b\0c': 'two.ts', 'a\0b': 'three.ts', c: 'four.ts' };
  const imports = [['one.ts', 'two.ts'], ['three.ts', 'four.ts'], ['one.ts', 'two.ts']]
    .map(([from, to], index) => ({ from, to, line: index + 1, resolved: true, kind: 'static' }));
  const facts = {
    ...graphFacts('ts', Object.values(groups), [], imports),
    repository: { root: '.', language: 'ts', snapshotId: '0'.repeat(64) },
    unresolved: { external: 1, unknown: 0, outside: 0 },
  };
  const graph = buildModuleGraph(facts, { modules: { groups } });
  assert.deepEqual(schemaErrors('module-graph', graph), []);
  assert.deepEqual(graph.edges.map(({ from, to, weight }) => [from, to, weight]), [
    ['a', 'b-c', 2],
    ['a-b', 'c', 1],
  ]);
  assertGraphParity(facts, { groups });
});
