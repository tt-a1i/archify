// Atlas payload: a projection of raw facts, the module graph and findings.
// The page draws whatever this returns, so a dependency, function or finding
// lost or misattributed here is drawn wrong without any other check noticing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { test } from 'node:test';
import { buildGraph, evaluateGraph, extractFacts, loadConfig } from '../lib/analysis.mjs';
import { buildAtlas, moduleLabels } from '../overlay/atlas.mjs';
import { buildOverlay } from '../overlay/inject.mjs';
import { copySource, SOURCE } from './task-fixtures.mjs';
import path from 'node:path';

function analyze(t) {
  const dir = copySource();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = loadConfig(path.join(SOURCE, 'analysis.config.json'));
  const { facts } = extractFacts(dir, { language: 'py', config });
  const graph = buildGraph(facts, config);
  const findings = evaluateGraph(graph, config, facts).diagnostics;
  return { facts, graph, findings, atlas: buildAtlas({ graph, facts, findings }) };
}

test('atlas: only function expressions named by a binding may restore', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-binding-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'bindings.ts'), 'const onSave = function /* comment */ () { return 1; };\nconst wrapped = (function () { return 4; });\nconst checked = (function () { return 5; }) satisfies () => number;\nconst asserted = (function () { return 6; }) as () => number;\nconst cast = <() => number>function () { return 7; };\nconst onCancel = function handler() { return 2; };\n{ const scoped = function () { return 3; }; }\n');
  const config = loadConfig();
  const { facts } = extractFacts(dir, { language: 'ts', config });
  const graph = buildGraph(facts, config);
  const atlas = buildAtlas({ graph, facts });
  assert.equal(atlas.functions.find(fn => fn[1] === 'onSave')?.[9], true);
  assert.equal(atlas.functions.find(fn => fn[1] === 'wrapped')?.[9], true, 'parenthesized bindings stay eligible');
  assert.equal(atlas.functions.find(fn => fn[1] === 'checked')?.[9], true, 'satisfies bindings stay eligible');
  assert.equal(atlas.functions.find(fn => fn[1] === 'asserted')?.[9], true, 'as assertions stay eligible');
  assert.equal(atlas.functions.find(fn => fn[1] === 'cast')?.[9], true, 'angle-bracket assertions stay eligible');
  assert.equal(atlas.functions.find(fn => fn[1] === 'handler')?.[9], false);
  assert.equal(atlas.functions.find(fn => fn[1] === 'scoped')?.[9], false, 'scope is not captured as part of the binding identity');
  facts.files.find(file => file.path === 'bindings.ts').sourceText = facts.files[0].sourceText.replace('return 1', 'return 9');
  const mismatch = buildAtlas({ graph, facts });
  assert.equal(mismatch.functions.find(fn => fn[1] === 'onSave')?.[9], false, 'a mismatched captured digest cannot establish a binding');
});

test('atlas: Java initializer and nested names are not stable identities', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-java-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'Demo.java'), 'class Demo { static { Runnable r = new Runnable() { public void run() {} }; } { int x = 1; } }\n');
  const config = loadConfig(); config.include = ['**/*.java'];
  const { facts } = extractFacts(dir, { language: 'java', config });
  const atlas = buildAtlas({ graph: buildGraph(facts, config), facts });
  for (const kind of ['<static initializer>', '<instance initializer>', '<locals>']) {
    const matches = atlas.functions.filter(fn => kind === '<locals>' ? fn[1].includes(kind) : fn[1].endsWith(kind));
    assert.ok(matches.length, `the real Java fixture contains ${kind}`);
    assert.ok(matches.every(fn => fn[9] === false), `${kind} is order-dependent`);
  }
});

test('atlas: function identity includes the full Python definition when present', (t) => {
  const { facts, graph, findings } = analyze(t);
  const fn = facts.functions.find(item => graph.fileModules[item.file]);
  assert.ok(fn);
  fn.sourceRange = { ...fn.sourceRange, sha256: 'metrics-only' };
  fn.definition = { kind: 'FunctionDef', sourceRange: { ...fn.sourceRange, sha256: 'definition-with-decorators' } };
  const atlas = buildAtlas({ graph, facts, findings });
  const entry = atlas.functions.find(item => atlas.files[item[0]][0] === fn.file && item[1] === (fn.qualname || fn.name));
  assert.equal(entry[8], 'definition-with-decorators');
});

test('atlas: every in-tree dependency between analyzed files is drawn once, between the right files', (t) => {
  const { facts, graph, atlas } = analyze(t);
  const paths = atlas.files.map((f) => f[0]);
  assert.deepEqual([...paths].sort(), Object.keys(graph.fileModules).sort(), 'exactly the files the module graph owns');
  const expected = new Set(facts.imports.filter((i) => i.resolved && i.from !== i.to && graph.fileModules[i.from] && graph.fileModules[i.to]).map((i) => `${i.from}>${i.to}`));
  const drawn = atlas.edges.map(([a, b]) => `${paths[a]}>${paths[b]}`);
  assert.equal(new Set(drawn).size, drawn.length, 'no duplicate curves');
  assert.deepEqual(new Set(drawn), expected);
  // Files of one module are contiguous, in module order, so each module is one arc.
  const order = atlas.files.map((f) => f[1]);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  for (const [file, module] of atlas.files) assert.equal(atlas.modules[module].id, graph.fileModules[file]);
});

test('atlas: functions keep their measurements and reported ones point at their finding', (t) => {
  const { facts, graph, findings, atlas } = analyze(t);
  const owned = facts.functions.filter((fn) => graph.fileModules[fn.file]);
  assert.equal(atlas.functions.length, owned.length, 'every measured function in an analyzed file');
  const complex = findings.filter((f) => f.code === 'complexity/function');
  assert.ok(complex.length, 'the fixture reports a complex function');
  for (const f of complex) {
    const entry = atlas.findings.find((x) => x.id === f.id);
    assert.equal(entry.kind, 'function');
    const fn = atlas.functions[entry.fn];
    assert.deepEqual([atlas.files[fn[0]][0], fn[1], fn[3], fn[4]], [f.subject.file, f.subject.function, f.evidence.complexity, f.evidence.nesting]);
    assert.equal(atlas.findings[fn[6]].id, f.id, 'the function points back at its finding');
  }
  assert.ok(atlas.functions.every((fn) => fn[6] === -1 || atlas.findings[fn[6]].kind === 'function'));
});

test('atlas: cycles, module cycles and boundary imports select the files and modules they name', (t) => {
  const { findings, atlas } = analyze(t);
  const paths = atlas.files.map((f) => f[0]);
  const byId = new Map(atlas.findings.map((f) => [f.id, f]));
  assert.equal(atlas.findings.length, findings.length, 'every finding is listed');
  for (const f of findings) {
    const entry = byId.get(f.id);
    if (f.code === 'coupling/import-cycle') {
      assert.deepEqual(entry.files.map((i) => paths[i]).sort(), [...f.subject.files].sort());
      assert.deepEqual(entry.path.map((i) => paths[i]), f.evidence.path);
    }
    if (f.code === 'coupling/cycle') assert.deepEqual(entry.modules.map((i) => atlas.modules[i].id).sort(), [...f.subject.modules].sort());
    if (f.code === 'architecture/boundary') assert.deepEqual(entry.edges.map(([a, b]) => `${paths[a]}>${paths[b]}`), f.evidence.imports.map((i) => `${i.file}>${i.to}`));
  }
  for (const code of ['coupling/import-cycle', 'coupling/cycle', 'architecture/boundary']) assert.ok(findings.some((f) => f.code === code), `fixture covers ${code}`);
});

test('atlas: a hub selects its module; accepted findings are marked; without raw facts there is no atlas', (t) => {
  const { facts, graph, findings } = analyze(t);
  const module = graph.modules[0].id;
  const hub = { id: 'COUP-hub', code: 'coupling/hub', severity: 'warning', subject: { module }, evidence: { fanIn: 5, fanOut: 5 } };
  const atlas = buildAtlas({ graph, facts, findings: [...findings, hub], review: { findings: { 'COUP-hub': { status: 'accepted' } } } });
  const entry = atlas.findings.find((f) => f.id === 'COUP-hub');
  assert.equal(atlas.modules[entry.module].id, module);
  assert.equal(entry.accepted, true);
  assert.ok(atlas.findings.filter((f) => f.id !== 'COUP-hub').every((f) => !f.accepted));
  assert.equal(buildAtlas({ graph, facts: null, findings }), null);
});

test('atlas: coverage reports what draws no curve', (t) => {
  const { facts, atlas } = analyze(t);
  const c = atlas.coverage;
  assert.equal(c.records, facts.imports.length);
  assert.equal(c.resolved, facts.imports.filter((i) => i.resolved).length);
  assert.equal(c.resolved + c.external + c.unknown + c.outside, c.records, 'every dependency record is counted once');
});

test('atlas: module labels are the shortest path tails that stay unique', () => {
  assert.deepEqual(
    moduleLabels(['src/main/java/org/a', 'src/main/java/org/a/b', '.mvn/wrapper', 'x/util', 'y/util', '']),
    ['a', 'b', 'wrapper', 'x/util', 'y/util', '.'],
  );
});

test('atlas: separate root-file modules keep their names', () => {
  const facts = {
    files: [{ path: 'atlas.js', loc: 12 }, { path: 'overlay.js', loc: 16 }],
    functions: [],
    imports: [],
  };
  const graph = {
    modules: [
      { id: 'atlas', label: 'atlas.js', path: '', fanIn: 0, fanOut: 0 },
      { id: 'overlay', label: 'overlay.js', path: '', fanIn: 0, fanOut: 0 },
    ],
    fileModules: { 'atlas.js': 'atlas', 'overlay.js': 'overlay' },
  };
  assert.deepEqual(buildAtlas({ facts, graph }).modules.map(module => module.label), ['atlas.js', 'overlay.js']);
});

test('atlas: the overlay embeds the atlas before the Classic script only when raw facts are given', (t) => {
  const { facts, graph, findings } = analyze(t);
  const html = '<html><body><div class="toolbar"></div><svg><g data-node-id="app"></g></svg></body></html>';
  const ir = { schema_version: 1, diagram_type: 'architecture', meta: { title: 't', output: 'a.html' }, components: [{ id: 'app', type: 'backend', label: 'App', pos: [0, 0], size: [100, 40] }], connections: [] };
  const withFacts = buildOverlay({ ir, graph, html, facts, findings }).html;
  const order = ['bauify-analysis', 'bauify-atlas-data', 'bauify-script', 'bauify-atlas-script'].map((id) => withFacts.indexOf(`id="${id}"`));
  assert.ok(order.every((i) => i > 0), 'all parts present');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'atlas data precedes the Classic script; the atlas script follows it');
  const without = buildOverlay({ ir, graph, html, facts: null, findings }).html;
  assert.ok(!without.includes('id="bauify-atlas-data"') && !without.includes('id="bauify-atlas-script"'), 'no atlas without raw facts');
  assert.ok(!without.includes('id="bauify-three"'), 'no Atlas 3D without raw facts');
});

test('atlas: below a diagram the overlay embeds Atlas 3D, with three.js as inert text ahead of the Atlas script', (t) => {
  const { facts, graph, findings } = analyze(t);
  const html = '<html><body><div class="toolbar"></div><svg><g data-node-id="app"></g></svg></body></html>';
  const ir = { schema_version: 1, diagram_type: 'architecture', meta: { title: 't', output: 'a.html' }, components: [{ id: 'app', type: 'backend', label: 'App', pos: [0, 0], size: [100, 40] }], connections: [] };
  const page = buildOverlay({ ir, graph, html, facts, findings }).html;
  const order = ['bauify-atlas-data', 'bauify-atlas3d-data', 'bauify-three', 'bauify-atlas-script', 'bauify-atlas3d-script'].map((id) => page.indexOf(`id="${id}"`));
  assert.ok(order.every((i) => i > 0), 'all Atlas 3D parts present');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the Atlas script sees three.js before it offers the Atlas 3D option');
  assert.match(page, /<script type="text\/plain" id="bauify-three">[\s\S]*Three\.js Authors/, 'three.js is embedded unexecuted, with its licence header');
  const detail = JSON.parse(page.match(/<script type="application\/json" id="bauify-atlas3d-data">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(Object.keys(detail.detail).sort(), findings.map((f) => f.id).sort(), 'every finding carries its own message for the side panel');
  for (const f of findings) assert.equal(detail.detail[f.id].message, f.message);
  const standalone = buildOverlay({ ir: null, graph, html: null, facts, findings }).html;
  assert.ok(standalone.includes('id="bauify-atlas-data"') && !standalone.includes('id="bauify-three"'), 'the standalone page keeps the Atlas alone');
});

test('atlas: an internal-imports finding draws its cited imports and marks its module and entry files', (t) => {
  const { facts, graph, findings } = analyze(t);
  const target = graph.modules.find((m) => facts.imports.some((i) => i.resolved && graph.fileModules[i.to] === m.id && graph.fileModules[i.from] !== m.id));
  const cited = facts.imports.filter((i) => i.resolved && graph.fileModules[i.to] === target.id && graph.fileModules[i.from] && graph.fileModules[i.from] !== target.id).slice(0, 2);
  const entryFile = Object.keys(graph.fileModules).find((p) => graph.fileModules[p] === target.id);
  const leak = { id: 'COUP-leak', code: 'coupling/internal-leak', severity: 'info', subject: { module: target.id },
    evidence: { entries: [entryFile, 'not/analyzed.py'], imports: cited.map((i) => ({ file: i.from, line: i.line, to: i.to })) } };
  const atlas = buildAtlas({ graph, facts, findings: [...findings, leak] });
  const paths = atlas.files.map((f) => f[0]);
  const entry = atlas.findings.find((f) => f.id === 'COUP-leak');
  assert.equal(entry.kind, 'edges');
  assert.equal(atlas.modules[entry.module].id, target.id);
  assert.deepEqual(entry.edges.map(([a, b]) => `${paths[a]}>${paths[b]}`), cited.map((i) => `${i.from}>${i.to}`));
  assert.deepEqual(entry.entries.map((i) => paths[i]), [entryFile], 'entry files outside the atlas are dropped');
  assert.match(entry.title, /^Internal imports · /);
});

test('atlas: same-named methods link each finding to its own declaration range', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-atlas-same-name-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const body = 'if(a) a++; '.repeat(20) + 'return a;';
  fs.writeFileSync(path.join(dir, 'service.ts'), `export class Service {\n static dispatch(a,b,c,d,e,f,g,h,i,j) { ${body} }\n dispatch(a,b,c,d,e,f,g,h,i,j) { ${body} }\n}\n`);
  const config = loadConfig();
  const { facts } = extractFacts(dir, { language: 'ts', config });
  const graph = buildGraph(facts, config);
  const findings = evaluateGraph(graph, config, facts).diagnostics.filter(f => f.code === 'complexity/function');
  const same = findings.filter(f => f.subject.function === 'Service.dispatch');
  assert.equal(same.length, 2, JSON.stringify({functions:facts.functions.map(fn=>fn.qualname), findings:findings.map(f=>f.subject)}));
  const atlas = buildAtlas({ graph, facts, findings });
  for (const finding of same) {
    const entry = atlas.findings.find(item => item.id === finding.id);
    assert.notEqual(entry.fn, undefined, `missing function link for ${finding.id}`);
    const fn = atlas.functions[entry.fn];
    assert.equal(fn[2], finding.subject.line, `declaration line for ${finding.id}`);
    assert.equal(atlas.findings[fn[6]].id, finding.id, 'function links back to its finding');
  }
  const ambiguousFacts = { ...facts, functions: facts.functions.map(fn => ({ ...fn, line: 2, endLine: 2 })) };
  const ambiguousFindings = same.map(f => ({ ...f, subject: { ...f.subject, line: 2, endLine: 2 } }));
  const ambiguous = buildAtlas({ graph, facts: ambiguousFacts, findings: ambiguousFindings });
  assert.ok(ambiguous.findings.every(entry => entry.fn === undefined), 'indistinguishable declarations stay unlinked');
  assert.ok(ambiguous.functions.every(fn => fn[6] === -1), 'ambiguous functions do not select a finding');
});
