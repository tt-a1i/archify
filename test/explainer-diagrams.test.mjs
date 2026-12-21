import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { parse } from 'parse5';
import { compileExplainerDiagram, inlineDiagramDiagnostic, prepareExplainerDiagrams, validateExplainerDiagramTarget } from '../archify/explainer/diagrams.mjs';
import { parseExplainer } from '../archify/explainer/parse.mjs';
import { renderExplainer } from '../archify/explainer/render.mjs';
import { unpackPageBundle } from '../archify/explainer/page-bundle.mjs';
import { withAsyncDiagnosticSuppression, withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const documentOf = blocks => ({ panels: [{ id: 'mechanism', blocks }] });
const blockOf = (type, spec, extra = {}) => ({ id: type, type: 'diagram', diagramType: type, spec, ...extra });
function trackNativeDirectories(t) {
  const mkdir = fs.mkdtempSync;
  const directories = [], activeAtStart = [];
  t.mock.method(fs, 'mkdtempSync', (...args) => {
    const directory = mkdir(...args);
    if (path.basename(directory).startsWith('archify-explainer-diagram-')) {
      directories.push(directory);
      activeAtStart.push(directories.filter(dir => fs.existsSync(dir)).length);
    }
    return directory;
  });
  return {
    assertCleaned(expected) {
      assert.deepEqual(activeAtStart, expected);
      for (const directory of directories) assert.equal(fs.existsSync(directory), false, directory);
      directories.length = 0;
      activeAtStart.length = 0;
    },
  };
}
function nodeXs(svg) {
  const positions = new Map(), owners = [], xml = new SaxesParser();
  xml.on('opentag', tag => {
    const owner = tag.attributes['data-node-id'] || owners.at(-1);
    owners.push(owner);
    if (owner && tag.name === 'rect' && !positions.has(owner)) positions.set(owner, Number(tag.attributes.x));
  });
  xml.on('closetag', () => owners.pop());
  xml.write(svg).close();
  return positions;
}
const rows = {
  sequence: ['actor client | Client | frontend', 'actor api | API | backend', 'actor redis | Redis | database',
    'client | api | Request', 'api | redis | Read', 'redis | api | Miss | return'],
  architecture: ['client | Client | external', 'api | API | backend', 'redis | Redis | database', 'client > api | Request', 'api > redis | Read'],
  workflow: ['client | Client | external', 'api | API | backend', 'done | Done | backend', 'client > api | Request', 'api > done | Done'],
  tree: ['root | 平台', 'api | API | root', 'redis | Redis | root'],
  timeline: ['lane release | 发布', 'deploy | 2026-10-01T10:00:00+08:00 | 发布 | release | change', 'alert | 2026-10-01T10:05:00+08:00 | 告警 | release | alert'],
  erd: ['entity user | 用户', 'entity order | 订单', 'user.id | bigint | pk', 'order.id | bigint | pk', 'order.user_id | bigint | fk | user.id', 'order > user | many:one | 下单者'],
};
const architectureRetryRows = [...Array.from({ length: 5 }, (_, i) => `n${i} | Node ${i}`),
  'n2 > n3', 'n3 > n4', 'n4 > n1', 'n0 > n2', 'n0 > n1', 'n0 > n4', 'n3 > n0', 'n3 > n1'];

test('explainer diagrams: earlier render failures take precedence over deferred preflight failures', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-diagram-preflight-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'broken.json'), '{');
  const spec = compileExplainerDiagram('tree', ['root | Root', 'child | Child | missing']);
  const first = blockOf('tree', spec, { id: 'first' });
  const nativeDirectories = trackNativeDirectories(t);
  for (const second of [
    { ...first },
    { id: 'second', type: 'diagram', diagramType: 'tree', source: 'broken.json' },
    blockOf('tree', { ...spec, nodes: null }, { id: 'second' }),
  ]) {
    const diagnostics = [];
    await assert.rejects(withIsolatedDiagnosticRecording(
      () => prepareExplainerDiagrams(documentOf([first, second]), { baseDir: directory }),
      { capture: true, diagnostics },
    ), error => {
      assert.ok(error.archifyDiagnostics.length);
      assert.ok(error.archifyDiagnostics.every(entry => entry.code === 'explainer/diagram-render'));
      assert.equal(error.archifyDiagnostics[0].subject.diagram, 'first');
      assert.deepEqual(diagnostics, error.archifyDiagnostics);
      return true;
    });
    nativeDirectories.assertCleaned([1]);
  }
});

test('explainer diagrams: duplicates fail after a successful render, including legacy flat blocks', async t => {
  const first = blockOf('sequence', compileExplainerDiagram('sequence', rows.sequence));
  const nativeDirectories = trackNativeDirectories(t);
  for (const [document, duplicatePath] of [
    [documentOf([first, { ...first }]), '/panels/0/blocks/1'],
    [{ blocks: [first, { ...first }] }, '/blocks/1'],
    [{ ...documentOf([first]), blocks: [{ ...first }] }, '/blocks/0'],
  ]) {
    const diagnostics = [];
    await assert.rejects(withIsolatedDiagnosticRecording(
      () => withAsyncDiagnosticSuppression(() => prepareExplainerDiagrams(document)),
      { capture: true, diagnostics },
    ), error => {
      assert.equal(error.archifyDiagnostics[0].code, 'explainer/diagram-id');
      assert.equal(error.archifyDiagnostics[0].subject.path, duplicatePath);
      assert.deepEqual(diagnostics, [], 'replaying the duplicate must respect async suppression');
      return true;
    });
    nativeDirectories.assertCleaned([1]);
  }
});

test('explainer diagrams: a selected deferred schema failure keeps native and authored diagnostics', async () => {
  const spec = compileExplainerDiagram('sequence', rows.sequence);
  const blocks = [
    blockOf('sequence', spec),
    blockOf('sequence', { ...spec, participants: null }, { id: 'invalid' }),
  ];
  const diagnostics = [];
  await assert.rejects(withIsolatedDiagnosticRecording(
    () => prepareExplainerDiagrams(documentOf(blocks)),
    { capture: true, diagnostics },
  ), error => {
    assert.deepEqual(diagnostics.map(entry => entry.code), ['schema/type', 'explainer/diagram-schema']);
    assert.deepEqual(diagnostics.slice(1), error.archifyDiagnostics);
    return true;
  });
});

test('explainer diagrams: a failed pair drains both jobs and never preflights the next block', async t => {
  const nativeDirectories = trackNativeDirectories(t);
  const failure = id => blockOf('tree', compileExplainerDiagram('tree', ['root | Root', 'child | Child | missing']), { id });
  const first = failure('first'), second = failure('second');
  let thirdStarted = false;
  const third = { id: 'third', type: 'diagram', diagramType: 'tree',
    get spec() { thirdStarted = true; return first.spec; } };
  const diagnostics = [];
  await assert.rejects(withIsolatedDiagnosticRecording(
    () => prepareExplainerDiagrams(documentOf([first, second, third])),
    { capture: true, diagnostics },
  ), error => {
    assert.ok(error.archifyDiagnostics.length);
    assert.ok(error.archifyDiagnostics.every(entry => entry.code === 'explainer/diagram-render' && entry.subject.diagram === 'first'));
    assert.deepEqual(diagnostics, error.archifyDiagnostics, 'only the first native failure is published');
    return true;
  });
  nativeDirectories.assertCleaned([1, 2]);
  assert.equal(thirdStarted, false);

  const valid = blockOf('tree', compileExplainerDiagram('tree', rows.tree), { id: 'valid' });
  await assert.rejects(prepareExplainerDiagrams(documentOf([valid, second, third])), error =>
    error.archifyDiagnostics?.[0].code === 'explainer/diagram-render' && error.archifyDiagnostics[0].subject.diagram === 'second');
  nativeDirectories.assertCleaned([1, 2]);
  assert.equal(thirdStarted, false);

  await assert.rejects(prepareExplainerDiagrams(documentOf([{ ...first, id: '' }, third])),
    error => error.archifyDiagnostics?.[0].code === 'explainer/diagram-id');
  nativeDirectories.assertCleaned([]);
  assert.equal(thirdStarted, false, 'a failed first preflight prevents even the second preflight');
});

test('explainer diagrams: sibling cleanup failures surface alongside primary render errors and over-budget specs preflight once', async t => {
  const failFirst = blockOf('tree', compileExplainerDiagram('tree', ['root | Root', 'child | Child | missing']), { id: 'first' });
  const validSecond = blockOf('tree', compileExplainerDiagram('tree', rows.tree), { id: 'second' });
  const rmSync = fs.rmSync;
  const created = [];
  const mkdir = fs.mkdtempSync;
  t.mock.method(fs, 'mkdtempSync', (...args) => {
    const dir = mkdir(...args);
    if (path.basename(dir).startsWith('archify-explainer-diagram-')) created.push(dir);
    return dir;
  });
  let retainedDir;
  t.mock.method(fs, 'rmSync', (target, ...rest) => {
    if (created[1] && target === created[1]) {
      retainedDir = target;
      const err = new Error('simulated locked temp directory');
      err.code = 'ENOTSUP';
      throw err;
    }
    return rmSync(target, ...rest);
  });
  try {
    await assert.rejects(prepareExplainerDiagrams(documentOf([failFirst, validSecond])), error => {
      assert.equal(error.archifyDiagnostics?.[0].code, 'explainer/diagram-render');
      assert.equal(error.archifyDiagnostics?.[0].subject.diagram, 'first');
      assert.equal(error.archifyDiagnostics?.[1]?.code, 'ARCHIFY_TEMP_CLEANUP');
      assert.equal(error.archifyDiagnostics?.[1]?.evidence.retainedPath, retainedDir);
      assert.deepEqual(error.retainedPaths, [retainedDir]);
      assert.match(error.message, /retained path/);
      return true;
    });
  } finally {
    t.mock.restoreAll();
    if (retainedDir && fs.existsSync(retainedDir)) rmSync(retainedDir, { recursive: true, force: true });
  }

  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-overbudget-'));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const largeSpec = {
    ...compileExplainerDiagram('tree', rows.tree),
    cards: [{ dot: 'slate', title: 'Notes', items: ['x'.repeat(2 * 1024 * 1024 + 4096)] }],
  };
  const largeFile = path.join(baseDir, 'large.tree.json');
  fs.writeFileSync(largeFile, JSON.stringify(largeSpec));
  const openSync = fs.openSync;
  let externalReads = 0;
  t.mock.method(fs, 'openSync', (file, ...rest) => {
    if (String(file).endsWith('large.tree.json')) externalReads += 1;
    return openSync(file, ...rest);
  });
  const prepared = await prepareExplainerDiagrams(documentOf([
    validSecond,
    { id: 'large-external', type: 'diagram', diagramType: 'tree', source: 'large.tree.json' },
  ]), { baseDir });
  assert.equal(externalReads, 1, 'an over-budget second diagram must carry its preflight into the next iteration');
  assert.deepEqual(Object.keys(prepared.diagrams), ['second', 'large-external']);
});

test('explainer diagrams: native specs beyond the pair budget are prepared alone', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-diagram-budget-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const spec = compileExplainerDiagram('sequence', rows.sequence);
  const paddedSource = JSON.stringify(spec).padEnd(2 * 1024 * 1024);
  fs.writeFileSync(path.join(directory, 'large.json'), paddedSource);
  const blocks = [
    blockOf('sequence', spec, { id: 'before' }),
    { id: 'large', type: 'diagram', diagramType: 'sequence', source: 'large.json' },
    blockOf('sequence', spec, { id: 'after' }),
  ];
  const nativeDirectories = trackNativeDirectories(t);
  const { diagrams, dependencies } = await prepareExplainerDiagrams(documentOf(blocks), { baseDir: directory });
  nativeDirectories.assertCleaned([1, 1, 1]);
  assert.deepEqual(Object.keys(diagrams), ['before', 'large', 'after']);
  assert.deepEqual(dependencies.map(entry => entry.id), Object.keys(diagrams));
  assert.equal(diagrams.large.specification.sha256, hash(paddedSource));
});

test('explainer diagrams: compact shapes produce real native showcase HTML and semantic routes', async () => {
  const specs = Object.fromEntries(Object.entries(rows).map(([type, lines]) => [type, compileExplainerDiagram(type, lines, { id: type })]));
  const document = documentOf(Object.entries(specs).map(([type, spec]) => blockOf(type, spec)));
  const frozen = JSON.stringify(document);
  const { diagrams, dependencies } = await prepareExplainerDiagrams(document);
  assert.equal(JSON.stringify(document), frozen, 'native render must not mutate author input');
  assert.equal(dependencies.length, 6);
  for (const [type, entry] of Object.entries(diagrams)) {
    assert.equal(entry.checks.check.ok, true, `${type} native artifact checker`);
    assert.equal(entry.checks.validate.ok, true);
    assert.equal(entry.checks.render.ok, true);
    assert.equal(entry.sha256, hash(entry.html));
    assert.equal(entry.bytes, Buffer.byteLength(entry.html));
    assert.equal(entry.checks.check.artifact.sha256, entry.sha256, 'native receipt binds original canonical bytes');
    assert.equal(fs.existsSync(path.dirname(entry.checks.check.file)), false, 'renderer-owned temporary directory is cleaned');
    assert.ok(entry.semantic.nodes.length >= 2);
    assert.match(entry.html, /--frontend-fill/);
    assert.match(entry.html, /data-theme="light"/);
    assert.match(entry.svg, /data-quality-profile="showcase"/);
    assert.match(entry.html, /Archify/);
    assert.ok(entry.html.includes(entry.svg), "the preview SVG is the canonical native SVG");
    assert.equal(Buffer.from(entry.specification.contentBase64, 'base64').toString(), JSON.stringify(specs[type]));
  }
  assert.deepEqual(diagrams.sequence.semantic.edges.map(edge => [edge.from, edge.to]), [['client', 'api'], ['api', 'redis'], ['redis', 'api']]);
  assert.equal(validateExplainerDiagramTarget(diagrams, { diagram: 'architecture', route: ['client', 'redis'] }), true);
  assert.equal(validateExplainerDiagramTarget(diagrams, { diagram: 'sequence', edges: ['api-to-redis-1'] }), true);
  for (const target of [{ diagram: 'missing' }, { diagram: 'architecture', node: 'imaginary' },
    { diagram: 'architecture', route: ['redis', 'client'] }, { diagram: 'sequence', edges: ['invented'] }]) {
    assert.throws(() => validateExplainerDiagramTarget(diagrams, target, { line: 42 }), error => {
      assert.equal(error.archifyDiagnostics[0].subject.line, 42); return true;
    });
  }
  assert.deepEqual(diagrams.erd.semantic.edges.map(edge => [edge.from, edge.to]), [['order', 'user']], 'FK declarations never invent relations');
});

test('explainer diagrams: all other native modes preserve their JSON source bytes', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-diagram-fixtures-'));
  try {
    const fixtures = { dataflow: 'product-analytics.dataflow.json', lifecycle: 'deployment-release.lifecycle.json',
      class: 'payments.class.json', waterfall: 'checkout-request.waterfall.json' };
    const blocks = [];
    for (const [type, file] of Object.entries(fixtures)) {
      fs.copyFileSync(path.join(root, 'archify/examples', file), path.join(directory, file));
      blocks.push({ id: type, type: 'diagram', diagramType: type, source: file });
    }
    const { diagrams, dependencies } = await prepareExplainerDiagrams(documentOf(blocks), { baseDir: directory });
    for (const [type, entry] of Object.entries(diagrams)) {
      const bytes = fs.readFileSync(path.join(directory, fixtures[type]));
      const dependency = dependencies.find(item => item.id === type);
      assert.equal(entry.checks.check.ok, true, type);
      assert.equal(dependency.kind, 'diagram-spec');
      assert.equal(dependency.path, path.join(directory, fixtures[type]));
      assert.equal(dependency.sha256, hash(bytes));
      assert.deepEqual(Buffer.from(dependency.contentBase64, 'base64'), bytes);
      assert.deepEqual(entry.spec, JSON.parse(bytes));
      fs.writeFileSync(path.join(directory, fixtures[type]), '{}');
      assert.equal(entry.spec.diagram_type, type, 'prepared result owns frozen data');
    }
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('explainer diagrams: inline native locale inherits its parent while explicit and source locales stay authoritative', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-diagram-locales-'));
  try {
    const shorthand = compileExplainerDiagram('sequence', rows.sequence, { id: 'request' });
    const english = { ...shorthand, meta: { ...shorthand.meta, locale: 'en' } };
    const sourceBytes = Buffer.from(JSON.stringify(shorthand));
    fs.writeFileSync(path.join(directory, 'standalone.sequence.json'), sourceBytes);
    const document = { ...documentOf([
      blockOf('sequence', shorthand, { id: 'inherited' }),
      blockOf('sequence', english, { id: 'english' }),
      { id: 'standalone', type: 'diagram', diagramType: 'sequence', source: 'standalone.sequence.json' },
    ]), meta: { locale: 'zh-CN' } };
    const originalDocument = JSON.stringify(document);
    const { diagrams, dependencies } = await prepareExplainerDiagrams(document, { baseDir: directory });
    assert.match(diagrams.inherited.html, /lang="zh-CN"/);
    assert.match(diagrams.inherited.html, />图例<\/text>/);
    for (const id of ['english', 'standalone']) {
      assert.match(diagrams[id].html, /lang="en"/);
      assert.match(diagrams[id].html, />Legend<\/text>/);
    }
    assert.equal(JSON.stringify(document), originalDocument, 'locale inheritance never rewrites authored specs');
    assert.equal(diagrams.inherited.spec.meta.locale, undefined);
    assert.deepEqual(Buffer.from(diagrams.inherited.specification.contentBase64, 'base64'), sourceBytes);
    assert.deepEqual(Buffer.from(dependencies.find(dependency => dependency.id === 'standalone').contentBase64, 'base64'), sourceBytes);
    const baseline = await prepareExplainerDiagrams(documentOf([blockOf('sequence', english, { id: 'english' })]));
    assert.equal(diagrams.english.html, baseline.diagrams.english.html, 'parent locale cannot alter explicit child rendered bytes');
    for (const entry of Object.values(diagrams)) {
      assert.equal(entry.checks.check.ok, true);
      assert.equal(entry.sha256, hash(entry.html));
      assert.equal(entry.checks.check.artifact.sha256, entry.sha256);
    }
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('explainer diagrams: structural changes decorate only explicit preview targets and keep canonical hash intact', async () => {
  const spec = compileExplainerDiagram('sequence', rows.sequence, { id: 'request' });
  const { diagrams } = await prepareExplainerDiagrams(documentOf([blockOf('sequence', spec,
    { changes: [{ target: 'api', change: 'modified' }, { target: 'api-to-redis-1', change: 'added' }] })]));
  const entry = diagrams.sequence;
  assert.match(entry.svg, /data-node-id="api"[^>]*data-explainer-change="modified"/);
  assert.match(entry.svg, /data-edge-id="api-to-redis-1"[^>]*data-explainer-change="added"/);
  const xml = new SaxesParser();
  xml.on('error', error => { throw error; });
  assert.doesNotThrow(() => xml.write(entry.svg).close(), 'preview annotations preserve valid native SVG markup');
  assert.doesNotMatch(entry.html, /data-explainer-change/);
  assert.equal(hash(entry.html), entry.sha256);
  await assert.rejects(prepareExplainerDiagrams(documentOf([blockOf('sequence', spec,
    { changes: [{ target: 'nonexistent', change: 'removed' }] })])), error => error.archifyDiagnostics[0].code === 'explainer/diagram-change-target');
});

test('explainer diagrams: structural changes reach edges identified only by their semantic key', async () => {
  const compiled = compileExplainerDiagram('architecture', rows.architecture, { id: 'topology' });
  const spec = { ...compiled, connections: compiled.connections.map(({ id, ...connection }) => connection) };
  const baseline = await prepareExplainerDiagrams(documentOf([blockOf('architecture', spec)]));
  const edge = baseline.diagrams.architecture.semantic.edges.find(entry => entry.from === 'api' && entry.to === 'redis');
  assert.ok(edge.key !== undefined && !/data-edge-id=/.test(baseline.diagrams.architecture.svg), 'fixture edges carry a key but no authored id');
  const { diagrams } = await prepareExplainerDiagrams(documentOf([blockOf('architecture', spec,
    { changes: [{ target: edge.id, change: 'removed' }] })]));
  const marked = [...diagrams.architecture.svg.matchAll(/<[a-zA-Z][^>]*data-explainer-change="removed"[^>]*>/g)].map(match => match[0]);
  assert.ok(marked.length >= 1, 'the keyed edge receives the preview mark');
  assert.ok(marked.every(tag => tag.includes(`data-edge-key="${edge.key}"`) && tag.includes('data-edge-from="api"')), 'only the targeted edge is marked');
  assert.equal(hash(diagrams.architecture.html), diagrams.architecture.sha256);
});

test('explainer diagrams: structural changes name their targets as the preview shows them', async () => {
  const spec = compileExplainerDiagram('sequence', rows.sequence, { id: 'request' });
  const document = { schema_version: 1, diagram_type: 'explainer', meta: { id: 'changed-request', title: 'Changed request', locale: 'en' },
    answer: { summary: 'The API now reads Redis.' }, sources: [], panels: [{ id: 'request', title: 'What changed?',
      blocks: [blockOf('sequence', spec, { id: 'request', changes: [{ target: 'api', change: 'modified' }, { target: 'api-to-redis-1', change: 'added' }] })] }] };
  const html = renderExplainer(document, { preparedDiagrams: await prepareExplainerDiagrams(document) });
  const changes = html.match(/<dl class="changes">[\s\S]*?<\/dl>/)[0];
  assert.match(changes, /<dd data-change-target="api"><span class="chip modified">[^<]+<\/span> API<\/dd>/);
  assert.match(changes, /<dd data-change-target="api-to-redis-1"><span class="chip added">[^<]+<\/span> API → Redis · Read<\/dd>/);
  assert.doesNotMatch(changes, /<code>/, 'readers see names, not authoring IDs');
});

test('explainer diagrams: a change target whose name another node or edge shares keeps its ID beside the name', async () => {
  const sequence = compileExplainerDiagram('sequence', [...rows.sequence, 'api | redis | Read'], { id: 'repeat' });
  const repeated = (await prepareExplainerDiagrams(documentOf([blockOf('sequence', sequence)]))).diagrams.sequence.semantic.edges
    .filter(edge => edge.from === 'api' && edge.to === 'redis').map(edge => edge.id);
  assert.equal(repeated.length, 2, 'the fixture repeats one message');
  const architecture = compileExplainerDiagram('architecture', ['web | Web app | frontend', 'eu | Cache | database', 'us | Cache | database', 'web > eu | Reads', 'web > us | Reads'], { id: 'caches' });
  const document = { schema_version: 1, diagram_type: 'explainer', meta: { id: 'repeated-names', title: 'Repeated names', locale: 'en' },
    answer: { summary: 'One read and one cache changed.' }, sources: [], panels: [{ id: 'request', title: 'What changed?', blocks: [
      blockOf('sequence', sequence, { id: 'repeat', changes: [{ target: repeated[1], change: 'modified' }, { target: 'client-to-api-1', change: 'added' }] }),
      blockOf('architecture', architecture, { id: 'caches', changes: [{ target: 'us', change: 'removed' }, { target: 'web', change: 'modified' }] })] }] };
  const html = renderExplainer(document, { preparedDiagrams: await prepareExplainerDiagrams(document) });
  const [messages, nodes] = html.match(/<dl class="changes">[\s\S]*?<\/dl>/g);
  assert.match(messages, new RegExp(`<dd data-change-target="${repeated[1]}"><span class="chip modified">[^<]+</span> API → Redis · Read <code>${repeated[1]}</code></dd>`));
  assert.match(messages, /<dd data-change-target="client-to-api-1"><span class="chip added">[^<]+<\/span> Client → API · Request<\/dd>/, 'a unique message keeps its name alone');
  assert.match(nodes, /<dd data-change-target="us"><span class="chip removed">[^<]+<\/span> Cache <code>us<\/code><\/dd>/);
  assert.match(nodes, /<dd data-change-target="web"><span class="chip modified">[^<]+<\/span> Web app<\/dd>/, 'a unique node keeps its name alone');
});

test('explainer diagrams: rejected native causes retain author line, component and repair example', async () => {
  assert.throws(() => compileExplainerDiagram('sequence', [
    { text: 'Client | API | Request', line: 18 }, { text: 'API | Client | Reply | strange', line: 23 },
  ], { id: 'request', line: 17 }), error => {
    const diagnostic = error.archifyDiagnostics[0];
    assert.equal(diagnostic.subject.line, 23);
    assert.equal(diagnostic.subject.component, 'diagram');
    assert.equal(diagnostic.evidence.native.code, 'schema/enum');
    assert.ok(diagnostic.evidence.example); return true;
  });
  const spec = compileExplainerDiagram('architecture', ['api | API | backend', 'api > missing | Request']);
  await assert.rejects(prepareExplainerDiagrams(documentOf([blockOf('architecture', spec)]), {
    sourceMap: { '/panels/0/blocks/0': { line: 31 } }, sourcePath: '/draft.md',
  }), error => {
    const diagnostic = error.archifyDiagnostics[0];
    assert.equal(diagnostic.subject.line, 31);
    assert.equal(diagnostic.subject.component, 'diagram');
    assert.equal(diagnostic.subject.input, '/draft.md');
    assert.ok(diagnostic.evidence.native); assert.ok(diagnostic.evidence.reason); assert.ok(diagnostic.evidence.example); return true;
  });
  assert.throws(() => compileExplainerDiagram('class', ['a | A']), error => error.archifyDiagnostics[0].code === 'explainer/diagram-shorthand-unsupported');
  const table = compileExplainerDiagram('sequence', [['Client', 'API', 'Request']]);
  assert.equal(table.messages[0].label, 'Request');
  const literal = compileExplainerDiagram('sequence', [{ cells: ['Client', 'API', 'Request | Trace'], line: 81 }]);
  assert.equal(literal.messages[0].label, 'Request | Trace', 'already parsed escaped pipes remain literal label data');
  assert.throws(() => compileExplainerDiagram('erd', ['entity users | Users', 'users.id | bigint | pk', 'users > users | ambiguous']),
    error => error.archifyDiagnostics[0].code === 'explainer/diagram-cardinality');
});

test('explainer diagrams: source containment rejects traversal, symlinks, mismatch, and malformed JSON', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-diagram-boundary-'));
  try {
    const outside = path.join(directory, 'outside.json'), baseDir = path.join(directory, 'input'); fs.mkdirSync(baseDir);
    fs.writeFileSync(outside, JSON.stringify(compileExplainerDiagram('tree', ['root | Root'])));
    fs.symlinkSync(outside, path.join(baseDir, 'linked.json'));
    fs.mkdirSync(path.join(baseDir, 'sub')); fs.symlinkSync(baseDir, path.join(baseDir, 'sub', 'loop'));
    const sourcePath = path.join(baseDir, 'draft.md'), pointer = '/panels/0/blocks/0/source';
    const read = (source, flat = false) => {
      const blocks = [{ id: 'tree', type: 'diagram', diagramType: 'tree', source }];
      return prepareExplainerDiagrams(flat ? { blocks } : documentOf(blocks), {
        baseDir, sourcePath, sourceMap: { [flat ? '/blocks/0/source' : pointer]: { line: 17, column: 9 } },
      });
    };
    const pointsToReference = diagnostic => {
      assert.equal(diagnostic.subject.input, sourcePath);
      assert.equal(diagnostic.subject.path, pointer);
      assert.equal(diagnostic.subject.line, 17);
      assert.equal(diagnostic.subject.column, 9);
    };
    for (const source of ['../outside.json', outside, 'linked.json', 'sub/loop/linked.json', 'outside.txt']) {
      await assert.rejects(read(source), error => {
        assert.match(error.archifyDiagnostics[0].code, /^explainer\/diagram-source-/);
        pointsToReference(error.archifyDiagnostics[0]); return true;
      });
    }
    fs.writeFileSync(path.join(baseDir, 'invalid.json'), '{ "secret":');
    await assert.rejects(read('invalid.json'), error => {
      assert.equal(error.archifyDiagnostics[0].code, 'explainer/diagram-json');
      pointsToReference(error.archifyDiagnostics[0]);
      assert.doesNotMatch(JSON.stringify(error.archifyDiagnostics), /secret/); return true;
    });
    fs.writeFileSync(path.join(baseDir, 'mismatch.json'), JSON.stringify({ diagram_type: 'sequence' }));
    await assert.rejects(read('mismatch.json'), error => {
      assert.equal(error.archifyDiagnostics[0].code, 'explainer/diagram-type-mismatch');
      pointsToReference(error.archifyDiagnostics[0]); return true;
    });
    fs.writeFileSync(path.join(baseDir, 'native.json'), '{"schema_version":1,"diagram_type":"tree","meta":{"title":"Tree"}}');
    await assert.rejects(read('native.json', true), error => {
      const diagnostic = error.archifyDiagnostics.find(item => item.evidence.native.code === 'schema/required');
      assert.equal(diagnostic.subject.input, path.join(baseDir, 'native.json'));
      assert.equal(diagnostic.subject.path, '/');
      assert.equal(diagnostic.subject.line, undefined);
      assert.equal(diagnostic.subject.column, undefined);
      assert.equal(Object.hasOwn(diagnostic.subject, 'panelId'), false);
      assert.deepEqual(diagnostic.evidence.origin, { input: sourcePath, path: '/blocks/0/source', line: 17 });
      return true;
    });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('clipped native shapes offer one canvas repair in the owning Explainer source', async t => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-canvas-repairs-'));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const options = { baseDir, sourcePath: path.join(baseDir, 'explainer.json'), quality: 'showcase' };
  const cases = [
    ['class', 'class/type-outside-canvas', 'optional-viewbox-size', 'types', 'pos', [1270, 480], {
      types: ['a', 'b'].map((id, index) => ({ id, label: id, kind: 'class', pos: [1020, 80 + 140 * index], width: 249 })),
      relationships: [],
    }],
    ['erd', 'erd/entity-outside-canvas', 'optional-viewbox-size', 'entities', 'pos', [1261, 480], {
      entities: ['a', 'b'].map((id, index) => ({ id, label: id, pos: [1020, 80 + 140 * index], width: 240 })),
      relationships: [],
    }],
    ['sequence', 'sequence/timeline-height', 'optional-viewbox-height', 'activations', 'to', [1080, 577], {
      participants: [{ id: 'api', label: 'API', type: 'backend' }, { id: 'db', label: 'Store', type: 'database' }],
      messages: [{ from: 'api', to: 'db', label: 'Query', y: 178 }],
      activations: [{ participant: 'db', from: 178, to: 512 }, { participant: 'api', from: 200, to: 450 }],
    }],
  ];
  for (const [type, code, kind, collection, field, size, specFields] of cases) {
    const spec = { schema_version: 1, diagram_type: type, ...specFields, meta: {
      title: 'Canvas study', output: 'diagram.html', viewBox: [type === 'sequence' ? 1080 : 960, 480],
      legend: { mode: 'hidden' },
    } };
    for (const external of [false, true]) {
      const input = path.join(baseDir, `${type}.json`);
      if (external) fs.writeFileSync(input, JSON.stringify(spec));
      const block = external
        ? { id: type, type: 'diagram', diagramType: type, source: path.basename(input) }
        : blockOf(type, spec);
      const document = documentOf([block]);
      const prefix = external ? '' : '/panels/0/blocks/0/spec';
      let changes;
      await assert.rejects(prepareExplainerDiagrams(document, options), error => {
        const diagnostics = error.archifyDiagnostics;
        assert.deepEqual(diagnostics.map(({ evidence }) => evidence.native.code), [code, code]);
        const [primary, sibling] = diagnostics;
        assert.equal(primary.subject.path, `${prefix}/${collection}/0/${field}`);
        assert.equal(sibling.subject.path, `${prefix}/${collection}/1/${field}`);
        assert.equal(primary.subject.input, external ? input : options.sourcePath);
        assert.equal(primary.evidence.verifiedRepair?.kind, kind);
        changes = primary.evidence.verifiedRepair.changes;
        assert.deepEqual(changes, [{ op: 'replace', path: prefix + '/meta/viewBox', value: size }]);
        assert.ok(primary.supportedFixes[0].includes(prefix + '/meta/viewBox'));
        assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
        assert.equal(sibling.evidence.verifiedRepair, undefined);
        assert.ok(diagnostics.every(({ evidence: { native } }) =>
          native.evidence.verifiedRepair === undefined && native.evidence.verifiedRepairAt === undefined));
        return true;
      });
      if (external) fs.writeFileSync(input, JSON.stringify(applyNativeChanges(spec, changes)));
      const retried = await prepareExplainerDiagrams(external ? document : applyNativeChanges(document, changes), options);
      assert.equal(retried.diagrams[type].checks.check.ok, true);
      assert.deepEqual(retried.diagrams[type].spec[collection], spec[collection]);
    }
  }
});

function applyNativeChanges(document, changes) {
  const edited = structuredClone(document);
  for (const { op, path: pointer, value } of changes) {
    const keys = pointer.slice(1).split('/').map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'));
    const key = keys.pop(), owner = keys.reduce((item, part) => item[part], edited);
    assert.equal(Object.hasOwn(owner, key), op !== 'add', pointer);
    if (op === 'remove') delete owner[key];
    else owner[key] = value;
  }
  return edited;
}

test('native canvas repairs for Dataflow, Workflow and Tree target the owning Explainer source', async t => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-canvas-ownership-'));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const options = { baseDir, sourcePath: path.join(baseDir, 'explainer.json'), quality: 'showcase' };
  const workflow = JSON.parse(fs.readFileSync(path.join(root, 'archify/examples/agent-tool-call.workflow.json'), 'utf8'));
  workflow.meta.viewBox = [800, 500];
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Record flow', output: 'flow.html', viewBox: [540, 400] },
    stages: ['Source', 'Transform', 'Store'].map(label => ({ label })),
    nodes: ['source', 'transform', 'store'].map((id, stage) => ({ id, label: id, type: 'backend', stage, row: 1 })),
    flows: [{ from: 'source', to: 'transform', label: 'Load' }, { from: 'transform', to: 'store', label: 'Save' }],
  };
  Object.assign(dataflow.nodes[1], { width: 64, label: 'Transformation' });
  const tree = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Tree', output: 'tree.html', viewBox: [910, 240] },
    layout: { direction: 'right' },
    nodes: Array.from({ length: 12 }, (_, index) => ({
      id: `step-${index}`, label: `Step ${index + 1}`, ...(index && { parent: `step-${index - 1}` }),
    })),
  };
  for (const [spec, code, kind, expected] of [
    [dataflow, 'dataflow/stage-canvas-width', 'optional-node-and-canvas-width', [
      { op: 'replace', path: '/nodes/1/width', value: 81 },
      { op: 'replace', path: '/meta/viewBox', value: [638, 400] },
    ]],
    [workflow, 'workflow/viewbox-capacity', 'optional-viewbox-size', [
      { op: 'replace', path: '/meta/viewBox', value: [1096, 684] },
    ]],
    [tree, 'tree/canvas-overflow', 'optional-viewbox-removal', [{ op: 'remove', path: '/meta/viewBox' }]],
  ]) {
    const type = spec.diagram_type;
    const input = path.join(baseDir, `${type}.json`);
    for (const external of [false, true]) {
      if (external) fs.writeFileSync(input, JSON.stringify(spec));
      const block = external
        ? { id: type, type: 'diagram', diagramType: type, source: path.basename(input) }
        : blockOf(type, spec);
      const document = documentOf([block]);
      const prefix = external ? '' : '/panels/0/blocks/0/spec';
      const owner = external ? input : options.sourcePath;
      let changes;
      await assert.rejects(prepareExplainerDiagrams(document, options), error => {
        const diagnostics = error.archifyDiagnostics;
        const primaries = diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
        assert.equal(primaries.length, 1, JSON.stringify(diagnostics));
        const [primary] = primaries;
        assert.equal(primary.evidence.native.code, code);
        assert.equal(primary.subject.input, owner);
        assert.equal(primary.subject.path, prefix + '/meta/viewBox');
        assert.equal(primary.evidence.verifiedRepair.kind, kind);
        changes = primary.evidence.verifiedRepair.changes;
        assert.deepEqual(changes, expected.map(edit => ({ ...edit, path: prefix + edit.path })));
        for (const diagnostic of diagnostics) {
          const { evidence: { native, verifiedRepairAt }, subject } = diagnostic;
          assert.equal(subject.input, owner);
          assert.equal(native.evidence.verifiedRepair, undefined);
          assert.equal(native.evidence.verifiedRepairAt, undefined);
          assert.equal(native.evidence.verifiedRepairIndex, undefined);
          if (diagnostic !== primary) {
            assert.equal(verifiedRepairAt, primary.subject.path);
            assert.ok(diagnostic.supportedFixes[0].includes(primary.subject.path));
          }
        }
        for (const edit of changes) assert.ok(primary.supportedFixes[0].includes(edit.path), primary.supportedFixes[0]);
        return true;
      });
      if (external) fs.writeFileSync(input, JSON.stringify(applyNativeChanges(spec, changes)));
      const retried = await prepareExplainerDiagrams(external ? document : applyNativeChanges(document, changes), options);
      assert.equal(retried.diagrams[type].checks.check.ok, true);
    }
  }
});

test('inline presentation repairs rebase add, remove and replace operations without editing quoted text', async () => {
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Record flow', output: 'flow.html' },
    stages: ['Source', 'Transform', 'Store'].map(label => ({ label })),
    nodes: ['source', 'transform', 'store'].map((id, stage) => ({ id, label: id, type: 'backend', stage, row: 1 })),
    flows: [{ from: 'source', to: 'transform', label: 'Load' }, { from: 'transform', to: 'store', label: 'Save' }],
  };
  dataflow.nodes[1].tag = 'data retention settings and ownership information';
  const literalTitle = 'API"/cards/0"';
  const detail = 'Retain "request" and /cards/0 with the original reconciliation and audit details.';
  const sequence = {
    schema_version: 1, diagram_type: 'sequence', meta: { title: 'Record requests', output: 'requests.html', column_fit: 'fixed' },
    participants: [
      { id: 'api', label: literalTitle, type: 'backend', sublabel: detail },
      { id: 'db', label: 'Store', type: 'database', sublabel: 'retain the complete record context for downstream auditing and replay' },
    ],
    messages: [{ id: 'request', from: 'api', to: 'db', label: 'Query', y: 190 }],
    cards: [{ dot: 'slate', title: 'Retention', items: ['Keep the original card.'] }],
  };
  const late = {
    ...sequence, meta: { title: 'Late messages', output: 'messages.html', viewBox: [960, 480] },
    participants: sequence.participants.map(({ sublabel, ...participant }) => participant),
    messages: [{ ...sequence.messages[0], y: 435 },
      { id: 'reply', from: 'db', to: 'api', label: 'Reply', y: 470, variant: 'return' }],
  };
  const prefix = '/panels/0/blocks/0/spec';
  const cases = [
    [dataflow, 'optional-node-width', [['add', '/nodes/1/width']]],
    [sequence, 'optional-card-backed-sublabel', [
      ['remove', '/participants/0/sublabel'], ['remove', '/participants/1/sublabel'], ['add', '/cards/1'], ['add', '/cards/2'],
    ]],
    [late, 'optional-viewbox-height', [['replace', '/meta/viewBox']]],
  ];
  for (const [spec, kind, operations] of cases) {
    const type = spec.diagram_type;
    const document = { ...documentOf([blockOf(type, spec)]), meta: { locale: 'en' } };
    const before = structuredClone(document);
    let repair;
    await assert.rejects(prepareExplainerDiagrams(document, { quality: 'showcase' }), error => {
      const diagnostics = error.archifyDiagnostics;
      const [primary, ...extra] = diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
      assert.ok(primary, JSON.stringify(diagnostics));
      assert.deepEqual(extra, []);
      assert.ok(diagnostics.every(({ evidence }) => !evidence.native.evidence.verifiedRepair));
      repair = primary.evidence.verifiedRepair;
      assert.equal(repair.kind, kind);
      assert.deepEqual(repair.changes.map(({ op, path }) => [op, path]), operations.map(([op, path]) => [op, prefix + path]));
      for (const { path } of repair.changes) assert.ok(primary.supportedFixes[0].includes(path), path);
      if (spec === sequence) {
        const sibling = diagnostics.find(({ evidence }) => evidence.verifiedRepairAt === primary.subject.path);
        assert.ok(sibling?.supportedFixes[0].includes(primary.subject.path));
        assert.ok(primary.supportedFixes[0].includes(JSON.stringify(literalTitle)));
        assert.ok(primary.supportedFixes[0].includes(JSON.stringify(detail)));
      }
      if (spec === late) {
        const sibling = diagnostics.find(({ evidence }) => Number.isInteger(evidence.verifiedRepairIndex));
        assert.ok(sibling);
        assert.equal(diagnostics[sibling.evidence.verifiedRepairIndex], primary);
      }
      return true;
    });
    const edited = applyNativeChanges(document, repair.changes);
    const prepared = await prepareExplainerDiagrams(edited, { quality: 'showcase' });
    const child = prepared.diagrams[type];
    assert.deepEqual(child.checks.check.composition.issues, []);
    const editedSpec = edited.panels[0].blocks[0].spec;
    assert.deepEqual(child.spec, editedSpec);
    assert.equal(editedSpec.meta.locale, undefined);
    assert.equal(editedSpec.meta.quality_profile, undefined);
    assert.match(child.svg, /data-quality-profile="showcase"/);
    if (spec === sequence) {
      assert.deepEqual(editedSpec.cards.slice(0, 1), spec.cards);
      assert.deepEqual(editedSpec.cards[1], { dot: 'slate', title: literalTitle, items: [detail] });
    }
    assert.deepEqual(document, before);
  }
});

test('inline and external Explainer repairs target one editable document and pass on retry', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-verified-repairs-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const read = relative => JSON.parse(fs.readFileSync(new URL(relative, import.meta.url), 'utf8'));
  const sequence = read('./fixtures/sequence-first-draft/scan-to-pay.sequence.json');
  const stageNode = (id, stage, row) => ({ id, label: id, type: stage ? 'database' : 'backend', stage, row });
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Stage rows', output: 'stage.html' },
    stages: [{ label: 'Sources' }, { label: 'Processing' }],
    nodes: [stageNode('source', 0), stageNode('events', 0, 2), stageNode('audit', 0, 2),
      stageNode('store', 1, 0), stageNode('archive', 1, 2), stageNode('history', 1, 2)],
    flows: [{ from: 'source', to: 'store', label: 'Records' }],
  };
  const sourcePath = path.join(directory, 'page.json');
  for (const [kind, spec, inputForm] of [
    ['optional-boundary-component-placement', read('./fixtures/architecture-first-draft/queue-luna.architecture.json'), 'panel'],
    ['optional-stage-row-placement', dataflow, 'panel'],
    ['optional-vertical-schedule', sequence, 'flat'],
    ['optional-vertical-schedule', sequence, 'external'],
  ]) {
    const external = inputForm === 'external', type = spec.diagram_type;
    const childPath = path.join(directory, 'child.json');
    const block = external ? { id: type, type: 'diagram', diagramType: type, source: 'child.json' } : blockOf(type, spec);
    const document = inputForm === 'flat' ? { blocks: [block] } : documentOf([block]);
    const blockPointer = inputForm === 'flat' ? '/blocks/0' : '/panels/0/blocks/0';
    const prefix = external ? '' : `${blockPointer}/spec`;
    const origin = { input: sourcePath, path: `${blockPointer}/source`, line: 21 };
    const options = { baseDir: directory, sourcePath, sourceMap: { [blockPointer]: { line: 21, column: 5 } } };
    const before = JSON.stringify(document), originalChild = JSON.stringify(spec);
    if (external) fs.writeFileSync(childPath, originalChild);
    let repair;
    await assert.rejects(prepareExplainerDiagrams(document, options), error => {
      const diagnostic = error.archifyDiagnostics.find(item => item.evidence.verifiedRepair?.kind === kind);
      assert.ok(diagnostic, JSON.stringify(error.archifyDiagnostics));
      const { subject, evidence, supportedFixes } = diagnostic;
      const nativePath = evidence.native.subject?.path || '/';
      assert.equal(subject.path, external ? nativePath : prefix + (nativePath === '/' ? '' : nativePath));
      assert.equal(subject.input, external ? childPath : sourcePath);
      assert.equal(subject.line, external ? undefined : 21);
      assert.equal(subject.column, external ? undefined : 5);
      if (external) assert.deepEqual(evidence.origin, origin);
      repair = evidence.verifiedRepair;
      const nativeRepair = evidence.native.evidence.verifiedRepair;
      assert.notEqual(repair, nativeRepair);
      assert.ok(repair.changes.length > 1);
      assert.deepEqual(repair, { ...nativeRepair, changes: nativeRepair.changes.map(change => ({ ...change, path: prefix + change.path })) });
      if (external) assert.deepEqual(supportedFixes, evidence.native.supportedFixes);
      for (const change of repair.changes) assert.ok(supportedFixes.some(fix => fix.includes(change.path)), change.path);
      if (type === 'architecture') {
        const pathless = error.archifyDiagnostics.find(item => !item.evidence.native.subject?.path);
        assert.ok(pathless, 'boundary fixture also emits a pathless native diagnostic');
        assert.equal(pathless.subject.path, prefix);
      }
      return true;
    });
    assert.equal(JSON.stringify(document), before);
    let edited = document;
    if (external) {
      assert.equal(fs.readFileSync(childPath, 'utf8'), originalChild);
      fs.writeFileSync(childPath, JSON.stringify(applyNativeChanges(spec, repair.changes)));
    } else edited = applyNativeChanges(document, repair.changes);
    const prepared = await prepareExplainerDiagrams(edited, options);
    assert.equal(prepared.diagrams[type].checks.check.ok, true);
    const child = external ? fs.readFileSync(childPath, 'utf8') : JSON.stringify(inputForm === 'flat' ? edited.blocks[0].spec : edited.panels[0].blocks[0].spec);
    assert.equal(Buffer.from(prepared.diagrams[type].specification.contentBase64, 'base64').toString(), child);
  }
});

test('inline edit operands preserve escaped keys, quoted text, and URLs and exclude inherited fields', () => {
  const prefix = '/panels/1/blocks/2/spec';
  const original = { meta: { translations: { 'a~/b': 'Old' } } };
  const rendered = { meta: { output: 'diagram.html', quality_profile: 'showcase', locale: 'en',
    translations: { ...original.meta.translations, 'viewer.lens.title': 'Compare groups' } } };
  const entry = { supportedFixes: [
    'set /nodes/0/label to "https://example.com/nodes/0 and set /nodes/1/label to a/b"',
    'if "api/v1, set /nodes/1/label" is recorded, set /nodes/0/label to "a/b" and remove /nodes/1/sublabel',
    'Read https://example.com/nodes/0 and keep "/nodes/0" and api/v1 in the label.',
  ], evidence: { verifiedRepair: { kind: 'example', scope: 'native', changes: [
    { op: 'replace', path: '/', value: { label: 'https://example.com/nodes/0' } },
    { op: 'replace', path: '/meta/translations/a~0~1b', value: 'a/b' },
  ] } } };
  const before = JSON.stringify(entry);
  const diagnostic = inlineDiagramDiagnostic(entry, '/panels/1/blocks/2', original, rendered);
  assert.equal(diagnostic.pointer, prefix);
  assert.deepEqual(diagnostic.verifiedRepair.changes, [
    { op: 'replace', path: prefix, value: { label: 'https://example.com/nodes/0' } },
    { op: 'replace', path: `${prefix}/meta/translations/a~0~1b`, value: 'a/b' },
  ]);
  assert.deepEqual(diagnostic.supportedFixes, [
    `set ${prefix}/nodes/0/label to "https://example.com/nodes/0 and set /nodes/1/label to a/b"`,
    `if "api/v1, set /nodes/1/label" is recorded, set ${prefix}/nodes/0/label to "a/b" and remove ${prefix}/nodes/1/sublabel`,
    entry.supportedFixes[2],
  ]);
  assert.equal(JSON.stringify(entry), before);
  for (const path of ['/meta/output', '/meta/quality_profile', '/meta/locale', '/meta/translations/viewer.lens.title']) {
    const synthetic = structuredClone(entry);
    synthetic.evidence.verifiedRepair.changes.push({ op: 'remove', path });
    synthetic.supportedFixes = [`remove ${path}`, `set /nodes/0/label to "a/b" and remove ${path}`];
    const projected = inlineDiagramDiagnostic(synthetic, '/panels/1/blocks/2', original, rendered);
    assert.equal(projected.verifiedRepair, undefined, path);
    assert.deepEqual(projected.supportedFixes, [], path);
  }
});

test('a compound Class endpoint suggestion can be applied to the Explainer and retried', async () => {
  const spec = {
    schema_version: 1, diagram_type: 'class', meta: { title: 'Invoice types' },
    types: [
      { id: 'invoice', kind: 'class', label: 'Invoice', pos: [80, 130] },
      { id: 'store', kind: 'class', label: 'Store', pos: [420, 130] },
    ],
    relationships: [{ from: 'invoic', to: 'stor', kind: 'dependency' }],
  };
  const document = documentOf([blockOf('class', spec)]);
  let edits;
  await assert.rejects(prepareExplainerDiagrams(document), error => {
    const issue = error.archifyDiagnostics.find(entry => entry.evidence.native?.code === 'class/unknown-endpoint');
    assert.ok(issue, JSON.stringify(error.archifyDiagnostics));
    const fix = issue.supportedFixes.find(instruction => instruction.includes(' and set '));
    assert.ok(fix, JSON.stringify(issue));
    edits = fix.split(' and ').map(clause => {
      const [, path, value] = clause.match(/^set (\/panels\/0\/blocks\/0\/spec\/relationships\/0\/(?:from|to)) to (".*")$/u);
      return { op: 'replace', path, value: JSON.parse(value) };
    });
    return true;
  });
  const repaired = await prepareExplainerDiagrams(applyNativeChanges(document, edits));
  assert.deepEqual(repaired.diagrams.class.spec.relationships, [{ from: 'invoice', to: 'store', kind: 'dependency' }]);
  assert.equal(repaired.diagrams.class.checks.check.ok, true);
});

test('long inline repairs direct authors to the Explainer receipt for the complete edit list', () => {
  const changes = Array.from({ length: 9 }, (_, index) => ({ op: 'replace', path: `/messages/${index}/y`, value: 100 + index * 30 }));
  for (const fix of [
    'if message and region y coordinates are flexible, run validate sequence <input> --json and apply all changes in evidence.verifiedRepair together',
    'If the listed positions, label anchors, and loop sides are flexible, run `validate architecture <input> --quality showcase --json` and apply the edits in evidence.verifiedRepair together',
    'if node columns and row offsets are flexible, apply the complete optional-node-placement changes in evidence.verifiedRepair together',
  ]) {
    const issue = inlineDiagramDiagnostic({ supportedFixes: [fix], evidence: { verifiedRepair: { changes } } }, '/blocks/0', {});
    assert.deepEqual(issue.verifiedRepair.changes, changes.map(change => ({ ...change, path: '/blocks/0/spec' + change.path })));
    assert.match(issue.supportedFixes[0], /evidence\.verifiedRepair from this Explainer diagnostic receipt.*rerun Explainer validation or delivery/u);
    assert.doesNotMatch(issue.supportedFixes[0], /validate (?:sequence|architecture)|optional-node-placement/u);
  }
  const sizes = changes.map(({ op }, index) => ({ op, path: `/components/${index}/size`, value: [250, 76] }));
  const size = inlineDiagramDiagnostic({
    supportedFixes: ['If the authored component sizes are flexible, apply all changes in evidence.verifiedRepair together.'],
    evidence: { verifiedRepair: { kind: 'optional-component-size', changes: sizes } },
  }, '/blocks/0', {});
  assert.equal(size.verifiedRepair.changes[8].path, '/blocks/0/spec/components/8/size');
  assert.match(size.supportedFixes[0], /this Explainer diagnostic receipt.*rerun Explainer validation or delivery/u);
});

test('a long sequence schedule repair can be applied from the flat Explainer receipt', async () => {
  const spec = JSON.parse(fs.readFileSync(new URL('./fixtures/sequence-first-draft/scan-to-pay.sequence.json', import.meta.url), 'utf8'));
  const gap = 26;
  const firstCrowdedY = spec.messages[5].y;
  spec.messages.slice(6).forEach((message, index) => { message.y = firstCrowdedY + gap * (index + 1); });
  const lastY = spec.messages.at(-1).y;
  spec.messages.push(...Array.from({ length: 5 }, (_, index) =>
    ({ id: `tail-${index}`, from: 'svc', to: 'pos', y: lastY + gap * (index + 1), label: 'Reply' })));
  spec.segments[1].to = spec.messages.at(-1).y + 12;
  const document = { blocks: [blockOf('sequence', spec)] };
  let repair;
  await assert.rejects(prepareExplainerDiagrams(document), error => {
    const issue = error.archifyDiagnostics.find(entry => entry.evidence.verifiedRepair?.kind === 'optional-vertical-schedule');
    assert.ok(issue, JSON.stringify(error.archifyDiagnostics));
    repair = issue.evidence.verifiedRepair;
    assert.ok(repair.changes.length > 8);
    assert.match(issue.supportedFixes[0], /evidence\.verifiedRepair from this Explainer diagnostic receipt.*rerun Explainer validation or delivery/u);
    assert.equal(Object.hasOwn(issue.subject, 'panelId'), false);
    return true;
  });
  const retried = await prepareExplainerDiagrams(applyNativeChanges(document, repair.changes));
  assert.equal(retried.diagrams.sequence.checks.check.ok, true);
});

test('inline Explainer rebases joint reference repairs and lossless label repairs', async () => {
  for (const [type, kind, long, target, typo] of [
    ['sequence', 'optional-reference-bundle', false, 'web', 'weeb'],
    ['sequence', 'optional-reference-bundle', true, 'api', 'aip'],
    ['sequence', 'optional-card-backed-label', false],
    ['sequence', 'optional-card-backed-label', true],
    ['lifecycle', 'optional-card-backed-label', false],
  ]) {
    const fixture = type === 'lifecycle' ? 'deployment-release.lifecycle' : 'cache-miss-request.sequence';
    const spec = JSON.parse(fs.readFileSync(new URL(`../archify/examples/${fixture}.json`, import.meta.url), 'utf8'));
    if (target) {
      for (const message of spec.messages) {
        for (const field of ['from', 'to']) if (message[field] === target) message[field] = typo;
      }
      for (const activation of spec.activations) if (activation.participant === target) activation.participant = typo;
    } else {
      if (type === 'lifecycle') delete spec.cards;
      for (const node of (spec.participants ?? spec.states).slice(0, long ? 5 : 1)) {
        node.label = `Details for "${node.id}", including literal set /cards/0 to "example". `.repeat(7);
      }
    }
    const document = documentOf([blockOf(type, spec)]);
    const prefix = '/panels/0/blocks/0/spec';
    let repair;
    await assert.rejects(prepareExplainerDiagrams(document), error => {
      const issue = error.archifyDiagnostics.find(entry => entry.evidence.verifiedRepair?.kind === kind);
      assert.ok(issue, JSON.stringify(error.archifyDiagnostics));
      repair = issue.evidence.verifiedRepair;
      const siblings = error.archifyDiagnostics.filter(entry => entry.evidence.verifiedRepairAt !== undefined);
      for (const sibling of siblings) {
        assert.equal(sibling.evidence.verifiedRepairAt, issue.subject.path);
        assert.match(sibling.supportedFixes[0], new RegExp(`apply the verifiedRepair bundle on ${issue.subject.path} together`));
      }
      assert.equal(repair.changes.length > 8, long);
      assert.ok(repair.changes.every(({ path }) => path.startsWith(prefix + '/')));
      const [fix] = issue.supportedFixes;
      if (kind === 'optional-card-backed-label') {
        assert.equal(error.archifyDiagnostics.filter(entry => entry.evidence.verifiedRepair).length, 1);
        assert.match(fix, /only in an Explore viewer detail card \(omitted from the static page and print\/image exports\)/u);
        for (const { evidence: { native } } of [issue, ...siblings]) {
          assert.deepEqual(native.supportedFixes, []);
          assert.equal(native.evidence.verifiedRepair, undefined);
          assert.equal(native.evidence.verifiedRepairAt, undefined);
        }
      } else {
        const native = issue.evidence.native.evidence.verifiedRepair;
        assert.deepEqual(repair.changes, native.changes.map(change => ({ ...change, path: prefix + change.path })));
      }
      if (long) {
        assert.match(fix, /evidence\.verifiedRepair from this Explainer diagnostic receipt.*rerun Explainer validation or delivery/u);
        assert.doesNotMatch(fix, /set \/(?:messages|participants)/u);
      } else {
        for (const { path } of repair.changes) assert.ok(fix.includes(path), path);
        if (!target) assert.match(fix, /literal set \/cards\/0 to/u);
      }
      return true;
    });
    const edited = applyNativeChanges(document, repair.changes);
    const retried = await prepareExplainerDiagrams(edited);
    assert.equal(retried.diagrams[type].checks.check.ok, true);
  }
});

test('inline Explainer owns the verified automatic position clamp', async () => {
  const document = documentOf([blockOf('class', {
    schema_version: 1, diagram_type: 'class', meta: { title: 'Automatic canvas' },
    types: [{ id: 'service', label: 'Service', kind: 'class', pos: [-64, 32] }],
    relationships: [],
  })]);
  const path = '/panels/0/blocks/0/spec/types/0/pos';
  let changes;
  await assert.rejects(prepareExplainerDiagrams(document, { quality: 'showcase' }), error => {
    const [issue] = error.archifyDiagnostics;
    assert.equal(issue.evidence.native.code, 'class/type-outside-canvas');
    assert.equal(issue.subject.path, path);
    assert.equal(issue.evidence.verifiedRepair?.kind, 'optional-position-clamp');
    changes = issue.evidence.verifiedRepair.changes;
    assert.deepEqual(changes, [{ op: 'replace', path, value: [2, 32] }]);
    assert.match(issue.supportedFixes[0], /^If the negative positions are flexible, /);
    assert.ok(issue.supportedFixes[0].includes(`set ${path} to [2,32]`));
    assert.equal(issue.evidence.native.evidence.verifiedRepair, undefined);
    assert.deepEqual(issue.evidence.native.supportedFixes, []);
    return true;
  });
  const retried = await prepareExplainerDiagrams(applyNativeChanges(document, changes), { quality: 'showcase' });
  assert.equal(retried.diagrams.class.checks.check.ok, true);
});

test('inline Explainer rebases endpoint removals, replacements, sizes, and their sibling links', async () => {
  const meta = { title: 'Inline verified repair', output: 'scene.html' };
  const architecture = {
    schema_version: 1, diagram_type: 'architecture', meta,
    components: [
      { id: 'a', label: 'A', type: 'backend', pos: [70, 70], size: [120, 64] },
      { id: 'b', label: 'B', type: 'backend', pos: [350, 70], size: [120, 64] },
    ],
    connections: [{ from: 'a', to: 'b', route: 'straight', label: 'payload', fromSide: 'left', toSide: 'right' }],
  };
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta,
    stages: [{ label: 'Input' }, { label: 'Output' }],
    nodes: ['a', 'b'].map((id, stage) => ({ id, label: id, type: 'backend', stage, row: 0 })),
    flows: [{ from: 'a', to: 'b', route: 'bottom-channel', label: 'payload', fromSide: 'right', toSide: 'left' }],
  };
  const size = {
    ...architecture,
    components: [{
      ...architecture.components[0], size: [80, 76],
      label: 'Customer approval service', sublabel: 'S'.repeat(47), tag: 'T'.repeat(67),
    }],
    connections: [],
  };
  const prefix = '/panels/0/blocks/0/spec';
  for (const [spec, kind, op, paths] of [
    [architecture, 'optional-endpoint-sides', 'remove', ['/connections/0/fromSide', '/connections/0/toSide']],
    [dataflow, 'optional-endpoint-sides', 'replace', ['/flows/0/fromSide', '/flows/0/toSide']],
    [size, 'optional-component-size', 'replace', ['/components/0/size']],
  ]) {
    const type = spec.diagram_type;
    const document = documentOf([blockOf(type, spec)]);
    let repair;
    await assert.rejects(prepareExplainerDiagrams(document), error => {
      const diagnostics = error.archifyDiagnostics;
      const primaries = diagnostics.filter(entry => entry.evidence.verifiedRepair?.kind === kind);
      assert.equal(primaries.length, 1, JSON.stringify(diagnostics));
      const [primary] = primaries;
      repair = primary.evidence.verifiedRepair;
      assert.deepEqual(repair.changes.map(change => change.path), paths.map(path => prefix + path));
      assert.ok(repair.changes.every(change => change.op === op));
      assert.equal(primary.evidence.native.evidence.verifiedRepair, undefined);
      for (const { path } of repair.changes) assert.ok(primary.supportedFixes[0].includes(path), path);
      const siblings = diagnostics.filter(entry => entry.evidence.verifiedRepairAt !== undefined);
      assert.equal(siblings.length, kind === 'optional-component-size' ? 2 : 1);
      for (const sibling of siblings) {
        assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
        assert.equal(sibling.evidence.native.evidence.verifiedRepairAt, undefined);
        assert.ok(sibling.supportedFixes[0].endsWith(`on ${primary.subject.path} together.`));
      }
      return true;
    });
    const retried = await prepareExplainerDiagrams(applyNativeChanges(document, repair.changes));
    assert.equal(retried.diagrams[type].checks.check.ok, true);
  }
});

test('diagram preparation reports invalid authored metadata before applying render overrides', async () => {
  const spec = { schema_version: 1, diagram_type: 'tree', meta: { title: 'Hierarchy', output: 7 }, nodes: [{ id: 'root', label: 'Root' }] };
  await assert.rejects(prepareExplainerDiagrams(documentOf([blockOf('tree', spec)])), error => {
    const issue = error.archifyDiagnostics.find(entry => entry.code === 'explainer/diagram-schema');
    assert.equal(issue?.subject.path, '/panels/0/blocks/0/spec/meta/output');
    assert.deepEqual(issue?.supportedFixes, ['use "string" at /panels/0/blocks/0/spec/meta/output']);
    return true;
  });
});

test('explainer diagrams: short phased workflows form one row with phase labels; long ones wrap into lanes', () => {
  const phased = ['lane confirm | Confirm', 'lane locate | Locate',
    'alert | Alert | external | confirm', 'window | Window | backend | confirm', 'sample | Sample | backend | locate', 'fix | Fix | backend | locate',
    'alert > window', 'window > sample | tail', 'sample > fix'];
  const spec = compileExplainerDiagram('workflow', phased, { id: 'phases' });
  assert.equal(spec.lanes.length, 1);
  assert.deepEqual(spec.nodes.map(node => [node.id, node.col]), [['alert', 0], ['window', 1], ['sample', 2], ['fix', 3]]);
  assert.deepEqual(spec.phases, [{ id: 'confirm', label: 'Confirm', fromCol: 0, toCol: 1 }, { id: 'locate', label: 'Locate', fromCol: 2, toCol: 3 }]);
  assert.ok(spec.nodes.every(node => node.width === undefined));
  const long = compileExplainerDiagram('workflow', [...phased, 'a | A | backend | locate', 'b | B | backend | locate', 'c | C | backend | locate', 'fix > a', 'a > b', 'b > c'], { id: 'long' });
  assert.deepEqual(long.lanes, [{ id: 'confirm', label: 'Confirm' }, { id: 'locate', label: 'Locate' }]);
  assert.deepEqual(long.nodes.map(node => [node.id, node.lane, node.col]), [['alert', 'confirm', 0], ['window', 'confirm', 1], ['sample', 'locate', 1], ['fix', 'locate', 2], ['a', 'locate', 3], ['b', 'locate', 4], ['c', 'locate', 5]], 'the second row starts under the end of the first');
  const wider = compileExplainerDiagram('workflow', [...phased, 'a | A | backend | locate', 'b | B | backend | locate', 'c | C | backend | locate', 'd | D | backend | locate', 'fix > a', 'a > b', 'b > c', 'c > d'], { id: 'wider' });
  assert.deepEqual(wider.nodes.filter(node => node.lane === 'locate').map(node => node.col), [0, 1, 2, 3, 4, 5], 'rows restart when a staircase would exceed six columns');
  assert.throws(() => compileExplainerDiagram('workflow', ['lane confirm | Confirm', 'alert | Alert | external | missing'], { id: 'phases' }),
    error => (error.archifyDiagnostics || error.diagnostics || []).some(item => /undeclared lane/.test(item.message)));
});

test('explainer diagrams: sequence phase rows become native segments over the following messages', () => {
  const spec = compileExplainerDiagram('sequence', ['actor b | Browser | frontend', 'actor s | Server | backend', 'phase | TCP', 'b | s | SYN', 's | b | SYN-ACK | return', 'phase | TLS', 'b | s | ClientHello'], { id: 'phased' });
  assert.deepEqual(spec.segments.map(segment => segment.label), ['TCP', 'TLS']);
  assert.ok(spec.segments[0].from < spec.messages[0].y && spec.segments[0].to > spec.messages[1].y && spec.segments[0].to < spec.segments[1].from);
  assert.ok(spec.segments[1].from < spec.messages[2].y && spec.segments[1].to > spec.messages[2].y);
  assert.throws(() => compileExplainerDiagram('sequence', ['b | s | SYN', 'phase | Empty'], { id: 'empty' }), error => (error.archifyDiagnostics || error.diagnostics || []).some(item => /phase needs/.test(item.message)));
});

test('explainer diagrams: a linear workflow too wide for one row wraps into rows; questions get the decision mark', () => {
  const long = (i) => `step${i} | Step ${i} with a deliberately long label for width | backend`;
  const rows = [1, 2, 3, 4, 5, 6, 7].map(long).concat([1, 2, 3, 4, 5, 6].map(i => `step${i} > step${i + 1}`));
  const spec = compileExplainerDiagram('workflow', rows, { id: 'wrapped' });
  assert.ok(spec.lanes.length > 1, 'the chain wraps into several rows');
  assert.ok(spec.nodes.every(node => node.col <= 5));
  assert.deepEqual(spec.nodes.map(node => node.id), ['step1', 'step2', 'step3', 'step4', 'step5', 'step6', 'step7'], 'reading order is kept');
  const short = compileExplainerDiagram('workflow', ['ask | Needs scaling? | backend', 'keep | Keep it | backend', 'ask > keep | no'], { id: 'short' });
  assert.equal(short.lanes.length, 1);
  assert.equal(short.nodes[0].icon, 'decision');
  assert.equal(short.nodes[1].icon, undefined);
});

test('explainer diagrams: a single upstream architecture node is centred against the column it feeds', () => {
  const spec = compileExplainerDiagram('architecture', ['api | API | frontend', 'a | A', 'b | B', 'c | C', 'api > a', 'api > b', 'api > c'], { id: 'fan' });
  const row = id => spec.components.find(node => node.id === id).row;
  assert.deepEqual([row('a'), row('b'), row('c')], [0, 1, 2]);
  assert.equal(row('api'), 1);
});

test('explainer diagrams: a phase that recurs later in the flow keeps phase rows instead of reordering the flow', () => {
  const spec = compileExplainerDiagram('workflow', ['lane run | Orchestrate', 'lane work | Work', 'start | Start | backend | run', 'do | Do | backend | work', 'end | Record | backend | run', 'start > do', 'do > end'], { id: 'recur' });
  assert.equal(spec.lanes.length, 2, 'the recurring phase stays a lane');
  assert.equal(spec.phases, undefined);
});

test('explainer diagrams: converging retry branches keep the complete graph and pass native validation', async () => {
  const declarations = ['enter | Enter', 'check | Check?', 'verify | Verify?', 'record | Record', 'done | Done', 'revise | Revise'];
  const relations = [
    'enter > check', 'check > verify | yes', 'verify > record | yes', 'record > done',
    'check > revise | no', 'verify > revise | no', 'record > revise | error', 'revise > enter | retry | dashed',
  ];
  const authored = [...declarations, ...relations];
  const spec = compileExplainerDiagram('workflow', authored, { id: 'retry', title: 'Review and retry' });
  const frozen = JSON.stringify(spec);
  const { diagrams } = await prepareExplainerDiagrams(documentOf([blockOf('workflow', spec, { id: 'retry' })]));
  assert.equal(diagrams.retry.checks.check.ok, true);
  assert.equal(JSON.stringify(spec), frozen, 'native layout cannot rewrite the input');
  assert.deepEqual(authored, [...declarations, ...relations]);
  assert.deepEqual(diagrams.retry.semantic.nodes.map(node => node.id).sort(), ['enter', 'check', 'verify', 'record', 'done', 'revise'].sort());
  assert.deepEqual(diagrams.retry.semantic.edges.map(({ from, to, label }) => [from, to, label]).sort(), [
    ['enter', 'check', ''], ['check', 'verify', 'yes'], ['verify', 'record', 'yes'], ['record', 'done', ''],
    ['check', 'revise', 'no'], ['verify', 'revise', 'no'], ['record', 'revise', 'error'], ['revise', 'enter', 'retry'],
  ].sort());
  assert.equal(diagrams.retry.spec.edges.find(edge => edge.from === 'revise').variant, 'dashed');
});

test('cyclic workflow preview follows the selected lanes while preserving authored evidence', async () => {
  const spec = compileExplainerDiagram('workflow', ['lane a | First phase', 'lane b | Second phase',
    'n0 | Enter | backend | a', 'n1 | Check | backend | a', 'n2 | Record | backend | b', 'n3 | Retry | backend | b',
    'n0 > n1', 'n1 > n2', 'n2 > n3', 'n3 > n0'], { id: 'ring' });
  const authored = JSON.stringify(spec);
  assert.equal(spec.lanes.length, 2);
  const document = { schema_version: 1, diagram_type: 'explainer', meta: { id: 'phased-ring', title: 'Review loop', locale: 'en' },
    answer: { summary: 'Two phases form a review loop.' }, sources: [], panels: [{ id: 'loop', title: 'How does it repeat?', blocks: [blockOf('workflow', spec, { id: 'ring' })] }] };
  const preparedDiagrams = await prepareExplainerDiagrams(document);
  const entry = preparedDiagrams.diagrams.ring;
  assert.equal(entry.checks.check.ok, true);
  const laneCount = (entry.svg.match(/data-composition-frame-kind="lane"/g) || []).length;
  assert.ok(laneCount > 0);
  assert.equal(JSON.stringify(entry.spec), authored);
  assert.equal(Buffer.from(entry.specification.contentBase64, 'base64').toString(), authored);
  const html = renderExplainer(document, { preparedDiagrams });
  const walk = node => [node, ...(node.childNodes || []).flatMap(walk)];
  const nodes = walk(parse(html));
  const preview = nodes.find(node => node.attrs?.some(attr => attr.name === 'class' && attr.value.split(' ').includes('diagram-preview')));
  const classes = preview.attrs.find(attr => attr.name === 'class').value.split(' ');
  assert.equal(classes.includes('single-lane'), laneCount === 1, 'preview must use the rendered lane arrangement');
  if (laneCount === 1) assert.ok(classes.includes('bare-lanes'), 'a lone frame is redundant in the preview');
  const bundle = nodes.find(node => node.attrs?.some(attr => attr.name === 'id' && attr.value === 'archify-explainer-prepared'));
  const restored = unpackPageBundle(JSON.parse(bundle.childNodes[0].value));
  assert.equal(renderExplainer(restored.document, restored), html, 'serialized delivery keeps the selected preview layout');
});

test('explainer diagrams: cyclic placement retains disconnected nodes, parallel returns and downstream exits', async () => {
  const flow = ['enter | Enter', 'check | Check?', 'exit | Exit', 'other | Independent',
    'enter > check | request', 'check > enter | retry | dashed', 'check > exit | accepted'];
  const rows = [...flow, 'check > enter | rejected | security', 'other > other | repeat'];
  for (const type of ['workflow', 'architecture']) {
    const spec = compileExplainerDiagram(type, rows, { id: 'cycles' });
    const nodes = spec.nodes || spec.components, edges = spec.edges || spec.connections;
    assert.equal(nodes.length, 4);
    assert.equal(edges.length, 5);
    assert.equal(edges.filter(edge => edge.from === 'check' && edge.to === 'enter').length, 2);
    assert.ok(edges.some(edge => edge.from === 'other' && edge.to === 'other'));
    const unfolded = compileExplainerDiagram(type, flow, { id: 'flow' });
    const { diagrams } = await prepareExplainerDiagrams(documentOf([blockOf(type, unfolded)]));
    const forward = nodeXs(diagrams[type].svg);
    assert.ok(forward.get('exit') > forward.get('check'),
      'an exit after a cycle must remain downstream, rather than falling into column zero');
    assert.deepEqual(compileExplainerDiagram(type, rows, { id: 'cycles' }), spec, 'repeat rendering is deterministic');
  }
});

test('explainer diagrams: cyclic architecture preserves renderable inputs at the native column limit', async () => {
  const nodes = Array.from({ length: 13 }, (_, index) => `n${index} | Node ${index}`);
  const chain = Array.from({ length: 12 }, (_, index) => `n${index} > n${index + 1}`);
  const spec = compileExplainerDiagram('architecture', [...nodes, ...chain, 'n12 > n0'], { id: 'cycle', quality: 'standard' });
  assert.ok(spec.layout.cols <= 12, 'unfolding a cycle cannot exceed the existing native grid budget');
  assert.equal(spec.components.length, 13);
  assert.equal(spec.connections.length, 13);
  assert.ok(spec.connections.some(edge => edge.from === 'n12' && edge.to === 'n0'));
  const { diagrams } = await prepareExplainerDiagrams(documentOf([blockOf('architecture', spec)]), { quality: 'standard' });
  assert.equal(diagrams.architecture.checks.check.ok, true);
  assert.throws(() => compileExplainerDiagram('architecture', [...nodes, ...chain]),
    error => error.archifyDiagnostics.some(item => item.code === 'explainer/diagram-shorthand-limit'),
    'an already unsupported wide acyclic chain keeps its existing diagnostic');
});

test('cyclic architecture preserves readability under both native quality profiles', async () => {
  for(const [count,suffix] of [[9,''],[10,''],[6,' with a deliberately long architecture label']]){
    const rows=[...Array.from({length:count},(_,i)=>`n${i} | Node ${i}${suffix}`),...Array.from({length:count},(_,i)=>`n${i} > n${(i+1)%count}`)];
    const spec=compileExplainerDiagram('architecture',rows,{id:'ring',quality:'showcase'});
    assert.equal(spec.components.length,count);
    assert.equal(spec.connections.length,count);
    const {diagrams}=await prepareExplainerDiagrams(documentOf([blockOf('architecture',spec)]),{quality:'showcase'});
    assert.equal(diagrams.architecture.checks.check.ok,true);
    if(count===9)assert.ok(new Set(nodeXs(diagrams.architecture.svg).values()).size>1,'readable cyclic expansion remains available');
    const standard=compileExplainerDiagram('architecture',rows,{id:'ring',quality:'standard'});
    const checked=await prepareExplainerDiagrams(documentOf([blockOf('architecture',standard)]),{quality:'standard'});
    assert.equal(checked.diagrams.architecture.checks.check.ok,true);
  }
});

test('cyclic architecture keeps deliverable routes and labels clear of other nodes', async () => {
  const examples = [
    { count: 5, edges: 8, rows: architectureRetryRows },
    { count: 6, edges: 9, rows: [...Array.from({ length: 6 }, (_, i) => `n${5 - i} | Node ${5 - i}`),
      'n0 > n1 | step', 'n1 > n2', 'n2 > n3 | step', 'n3 > n4', 'n4 > n5 | step',
      'n5 > n0', 'n5 > n1 | step', 'n3 > n1', 'n3 > n0 | step'] },
    { count: 3, edges: 6, qualities: ['showcase'], rows: ['n1 | Wide xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'n2 | n2', 'n0 | n0',
      'n1 > n0', 'n1 > n0', 'n2 > n1 | primary', 'n1 > n2 | a', 'n0 > n2', 'n1 > n2 | secondary'] },
  ];
  for (const { count, edges, rows, qualities = ['standard', 'showcase'] } of examples) for (const quality of qualities) {
    const spec = compileExplainerDiagram('architecture', rows, { id: 'routes', quality });
    const frozen = JSON.stringify(spec);
    const { diagrams } = await prepareExplainerDiagrams(documentOf([blockOf('architecture', spec)]), { quality });
    assert.equal(diagrams.architecture.checks.check.ok, true);
    assert.equal(diagrams.architecture.semantic.nodes.length, count);
    assert.equal(diagrams.architecture.semantic.edges.length, edges);
    assert.equal(JSON.stringify(spec), frozen, 'native checks preserve the compiled input');
  }
});

test('cyclic workflow preserves deliverability after folding return routes into lanes', async () => {
  const ring = Array.from({ length: 8 }, (_, i) => `n${i} > n${(i + 1) % 8}`);
  const examples = [
    { edges: 11, rows: [...Array.from({ length: 8 }, (_, i) => `n${7 - i} | N${7 - i}`), ...ring, 'n1 > n0', 'n1 > n3', 'n4 > n2'] },
    { edges: 8, rows: [...Array.from({ length: 8 }, (_, i) => `n${i} | A detailed verification step with a long label that stays readable on its own row ${i}`), ...ring] },
    { count: 6, edges: 9, qualities: ['showcase'], rows: [
      ...Array.from({ length: 6 }, (_, i) => `n${i} | N${i}`),
      ...Array.from({ length: 6 }, (_, i) => `n${i} > n${(i + 1) % 6}`), 'n0 > n4', 'n1 > n3', 'n2 > n5'] },
  ];
  for (const { rows, edges, count = 8, qualities = ['standard', 'showcase'] } of examples) for (const quality of qualities) {
    const spec = compileExplainerDiagram('workflow', rows, { id: 'routes', quality });
    const frozen = JSON.stringify(spec);
    const { diagrams } = await prepareExplainerDiagrams(documentOf([blockOf('workflow', spec)]), { quality });
    assert.equal(diagrams.workflow.checks.check.ok, true);
    assert.equal(diagrams.workflow.semantic.nodes.length, count);
    assert.equal(diagrams.workflow.semantic.edges.length, edges);
    assert.equal(JSON.stringify(spec), frozen);
  }
});

test('bounded preparation preserves authored order and HTML/SVG bytes with shorthand alternatives and changes', async t => {
  // The wider titles reserve card widths, so the return to n3 needs the
  // shorthand alternative even when the renderer can fold unpinned lanes.
  const ringRows = [...Array.from({ length: 6 }, (_, i) => `n${i} | Approval ${i}`),
    ...Array.from({ length: 6 }, (_, i) => `n${i} > n${(i + 1) % 6}`), 'n0 > n4', 'n5 > n3', 'n2 > n5'];
  const spec = compileExplainerDiagram('workflow', ringRows, { id: 'ring' });
  await assert.rejects(prepareExplainerDiagrams(documentOf([blockOf('workflow', structuredClone(spec))])),
    error => error.archifyDiagnostics?.some(entry => entry.code === 'explainer/diagram-render'));
  const edited = compileExplainerDiagram('architecture',['a | A','b | B','a > b','b > a']);
  edited.components[0].col = 99;
  await assert.rejects(prepareExplainerDiagrams(documentOf([blockOf('architecture',edited)])),
    error=>error.archifyDiagnostics?.length>0);

  const blocks = [
    blockOf('workflow', spec, { id: 'review-loop' }),
    blockOf('sequence', compileExplainerDiagram('sequence', rows.sequence), { changes: [{ target: 'api', change: 'modified' }] }),
    blockOf('tree', compileExplainerDiagram('tree', rows.tree)),
    blockOf('architecture', compileExplainerDiagram('architecture', architectureRetryRows, { id: 'routes' })),
  ];
  const page = list => ({ schema_version: 1, diagram_type: 'explainer', meta: { id: 'review', title: 'Review workflow', locale: 'en' },
    answer: { summary: 'A request moves through review.' }, sources: [],
    panels: [{ id: 'mechanism', title: 'How review works', blocks: list }] });
  const document = page(blocks);
  const nativeDirectories = trackNativeDirectories(t);
  const prepared = await prepareExplainerDiagrams(document);
  nativeDirectories.assertCleaned([1, 2, 1, 2]);
  const ids = blocks.map(block => block.id);
  assert.deepEqual(Object.keys(prepared.diagrams), ids);
  assert.deepEqual(prepared.dependencies.map(dependency => dependency.id), ids);
  assert.equal(prepared.diagrams['review-loop'].semantic.edges.length, 9);
  assert.match(prepared.diagrams.sequence.svg, /data-explainer-change="modified"/);
  assert.equal(prepared.diagrams.architecture.checks.check.ok, true);

  const serial = { diagrams: Object.create(null), dependencies: [] };
  for (const block of blocks) {
    const single = await prepareExplainerDiagrams(page([block]));
    serial.diagrams[block.id] = single.diagrams[block.id];
    serial.dependencies.push(...single.dependencies);
    assert.ok(prepared.diagrams[block.id].html === serial.diagrams[block.id].html, `${block.id} native HTML bytes`);
    assert.ok(prepared.diagrams[block.id].svg === serial.diagrams[block.id].svg, `${block.id} SVG bytes`);
  }
  nativeDirectories.assertCleaned([1, 1, 1, 1]);
  assert.deepEqual(prepared.dependencies, serial.dependencies);
  const render = preparedDiagrams => renderExplainer(document, { preparedDiagrams, pageDirectory: root });
  assert.ok(render(prepared) === render(serial), 'delivered Explainer HTML bytes');
});

test('editing a compiled spec invalidates shorthand row locations', async () => {
  for (const edited of [false, true]) {
    const spec = compileExplainerDiagram('tree', edited ? ['root | Root'] : ['root | Root', 'child | Child | rot']);
    if (edited) spec.nodes.unshift({ id: 'child', label: 'Child', parent: 'rot' });
    await assert.rejects(prepareExplainerDiagrams(documentOf([blockOf('tree', spec)])), error => {
      const issue = error.archifyDiagnostics.find(entry => entry.evidence.native?.code === 'tree/missing-parent');
      const blockPointer = '/panels/0/blocks/0';
      assert.equal(issue?.subject.path, edited ? `${blockPointer}/spec/nodes/0/parent` : blockPointer);
      if (edited) assert.ok(issue.supportedFixes.every(fix => !fix.includes('shorthand on line')));
      else assert.match(issue.supportedFixes[0], /shorthand on line 2/u);
      return true;
    });
  }
});

test('automatic workflow branch labels follow locale without changing authored lanes or topology (#1082)',()=>{
  const rows=['a | Build | backend','b | Ship | backend','c | Roll back | backend','a > b | green','a > c | red'];
  const original=compileExplainerDiagram('workflow',rows,{id:'flow',title:'Release flow'});
  const english=compileExplainerDiagram('workflow',rows,{id:'flow',title:'Release flow',locale:'en'});
  assert.equal(original.lanes[1].label,'分支 1');
  assert.equal(english.lanes[1].label,'Branch 1');
  const withOriginalLabels=structuredClone(english);
  withOriginalLabels.lanes=original.lanes;
  assert.deepEqual(withOriginalLabels,original);
  const authored=compileExplainerDiagram('workflow',['lane build | Authored lane','a | Build | backend | build','b | Ship | backend | build','a > b'],{id:'authored',title:'Authored workflow',locale:'en'});
  assert.ok(authored.lanes.some(lane=>lane.label==='Authored lane')||authored.phases?.some(phase=>phase.label==='Authored lane'));
  const wrappedRows=[...Array.from({length:8},(_,i)=>`n${i} | Step ${i} | backend`),...Array.from({length:7},(_,i)=>`n${i} > n${i+1}`)];
  const wrapped=compileExplainerDiagram('workflow',wrappedRows,{id:'wrapped',title:'Release bands'});
  assert.ok(wrapped.lanes.length>1);
  assert.deepEqual(compileExplainerDiagram('workflow',wrappedRows,{id:'wrapped',title:'Release bands',locale:'en'}),wrapped,'wrapped band titles stay authored');
});

test('compact diagrams support domain role naming via role <type> | <label> and localized group lenses', async () => {
  const arch = compileExplainerDiagram('architecture', [
    'role frontend | Draft state',
    'role backend | Frozen state',
    'draft | Draft | frontend',
    'frozen | Frozen | backend',
    'store | Store | database',
    'draft > frozen | produce',
    'frozen > store | snapshot',
  ], { id: 'immer-arch', title: 'Immer state model', locale: 'zh-CN' });
  assert.equal(arch.meta.translations['viewer.kind.frontend'], 'Draft state');
  assert.equal(arch.meta.translations['viewer.kind.backend'], 'Frozen state');
  assert.equal(arch.meta.legend.entries.frontend.label, 'Draft state');
  assert.equal(arch.meta.legend.entries.backend.label, 'Frozen state');
  assert.equal(arch.components.find(c => c.id === 'draft').icon, 'none');
  assert.equal(arch.components.find(c => c.id === 'frozen').icon, 'none');
  assert.equal(arch.components.find(c => c.id === 'store').icon, undefined, 'unrenamed kinds keep default icons');

  const wf = compileExplainerDiagram('workflow', [
    'role frontend | Draft state',
    'edit | Mutate draft | frontend',
    'guard | Valid? | frontend',
    'commit | Commit | backend',
    'edit > guard',
    'guard > commit | yes',
  ], { id: 'immer-flow', title: 'Draft validation' });
  assert.equal(wf.nodes.find(n => n.id === 'edit').icon, 'none');
  assert.equal(wf.nodes.find(n => n.id === 'guard').icon, 'decision', 'decision question mark icon overrides role suppression');
  assert.equal(wf.meta.legend.entries.frontend.label, 'Draft state');

  const seq = compileExplainerDiagram('sequence', [
    'role frontend | Caller',
    'actor caller | Caller | frontend',
    'actor engine | Engine | backend',
    'caller | engine | produce(base, fn)',
  ], { id: 'immer-seq', title: 'Producer sequence' });
  assert.equal(seq.meta.translations['viewer.kind.frontend'], 'Caller');
  assert.equal(seq.meta.legend, undefined, 'sequence specs keep legend undefined');

  const doc = {
    schema_version: 1, diagram_type: 'explainer', meta: { id: 'role-test', title: 'Role test', locale: 'en' },
    answer: { summary: 'Roles map kinds cleanly.' }, sources: [],
    panels: [{ id: 'p', title: 'Model', blocks: [blockOf('architecture', arch), blockOf('workflow', wf), blockOf('sequence', seq)] }],
  };
  const archFrozen = JSON.stringify(arch);
  const prepared = await prepareExplainerDiagrams(doc);
  assert.equal(JSON.stringify(arch), archFrozen, 'native preparation preserves authored spec bytes');
  assert.equal(prepared.diagrams.architecture.checks.check.ok, true);
  assert.equal(prepared.diagrams.workflow.checks.check.ok, true);
  assert.equal(prepared.diagrams.sequence.checks.check.ok, true);
  assert.equal(prepared.diagrams.architecture.spec.meta.translations['viewer.lens.title'], undefined, 'frozen spec retains authored translations');
  assert.match(prepared.diagrams.architecture.html, /Compare groups/);
  assert.match(prepared.diagrams.workflow.html, /Compare groups/);
  assert.match(prepared.diagrams.sequence.html, /Compare groups/);

  const customLens = structuredClone(arch);
  customLens.meta.translations['viewer.lens.title'] = 'Custom title';
  const preparedCustom = await prepareExplainerDiagrams({ ...doc, meta: { ...doc.meta, locale: 'zh-CN' }, panels: [{ id: 'p', title: 'Model', blocks: [blockOf('architecture', customLens)] }] });
  assert.match(preparedCustom.diagrams.architecture.html, /Custom title/);
  assert.match(preparedCustom.diagrams.architecture.html, /选择一个分组以高亮对应元素。/);

  const preparedZhTw = await prepareExplainerDiagrams({ ...doc, meta: { ...doc.meta, locale: 'zh-tw' }, panels: [{ id: 'p', title: 'Model', blocks: [blockOf('architecture', arch)] }] });
  assert.match(preparedZhTw.diagrams.architecture.html, /比較分組/);
  assert.match(preparedZhTw.diagrams.architecture.html, /選擇一個分組以反白對應元素。/);

  const findNode = (node, match) => {
    if (match(node)) return node;
    for (const child of node.childNodes || []) {
      const found = findNode(child, match);
      if (found) return found;
    }
    return null;
  };
  const nodeAttr = (node, name) => node?.attrs?.find(entry => entry.name === name)?.value;
  const nodeText = node => (node?.childNodes || []).map(child => child.nodeName === '#text' ? child.value : nodeText(child)).join('');

  for (const [locale, expectedTitle, expectedInstruction] of [
    ['ru', 'Сравнить группы', 'Выберите группу для подсветки.'],
    ['th', 'เปรียบเทียบกลุ่ม', 'เลือกกลุ่มเพื่อเน้นองค์ประกอบ'],
    ['ja', 'グループを比較', 'ハイライトするグループを選択してください。'],
    ['pt-BR', 'Comparar grupos', 'Escolha um grupo para destacar.'],
  ]) {
    const preparedLocale = await prepareExplainerDiagrams({ ...doc, meta: { ...doc.meta, locale }, panels: [{ id: 'p', title: 'Model', blocks: [blockOf('architecture', arch)] }] });
    const parsedDom = parse(preparedLocale.diagrams.architecture.html);
    const titleEl = findNode(parsedDom, node => nodeAttr(node, 'id') === 'semantic-lens-title');
    const instructionEl = findNode(parsedDom, node => nodeAttr(node, 'class') === 'semantic-lens-instruction');
    const i18nEl = findNode(parsedDom, node => nodeAttr(node, 'id') === 'archify-i18n-data');
    assert.equal(nodeText(titleEl), expectedTitle, `${locale}: #semantic-lens-title`);
    assert.equal(nodeText(instructionEl), expectedInstruction, `${locale}: .semantic-lens-instruction`);
    const embedded = JSON.parse(nodeText(i18nEl));
    assert.equal(embedded.messages['viewer.lens.title'], expectedTitle, `${locale}: catalog title`);
    assert.equal(embedded.messages['viewer.lens.instruction'], expectedInstruction, `${locale}: catalog instruction`);
  }

  const omittedLocaleMd = [
    '# State model {#state-model}',
    '',
    'Draft state freezes into snapshots.',
    '',
    '## How do states transition? {#state-panel}',
    '',
    '@architecture id=omitted-locale-arch',
    '| role frontend | Draft state |',
    '| draft | Draft | frontend |',
    '| store | Store | database |',
    '| draft > store | snapshot |',
  ].join('\n');
  const parsedOmitted = parseExplainer(omittedLocaleMd);
  assert.equal(parsedOmitted.document.meta.locale, undefined);
  const preparedOmitted = await prepareExplainerDiagrams(parsedOmitted.document);
  const omittedEntry = preparedOmitted.diagrams['omitted-locale-arch'];
  assert.equal(omittedEntry.spec.meta.locale, undefined, 'frozen spec retains omitted locale');
  assert.match(omittedEntry.svg, />Draft state<\/text>/, 'diagram legend displays custom role');
  const omittedI18n = JSON.parse(omittedEntry.html.match(/<script id="archify-i18n-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(omittedI18n.messages['viewer.kind.frontend'], 'Draft state', 'omitted-locale Viewer registers custom role label');
  assert.equal(omittedI18n.messages['viewer.lens.title'], '比较分组', 'omitted-locale explainer defaults Viewer lens to zh-CN');
  assert.equal(omittedI18n.messages['viewer.lens.instruction'], '选择一个分组以高亮对应元素。');

  const bracedMd = [
    '# Braced role {#braced}',
    '',
    'Answer.',
    '',
    '@meta locale=en',
    '',
    '## Model {#model}',
    '',
    '@architecture id=braced-arch',
    '| role frontend | State {id} |',
    '| a | Example | frontend |',
  ].join('\n');
  const parsedBraced = parseExplainer(bracedMd);
  assert.equal(parsedBraced.document, null);
  assert.equal(parsedBraced.diagnostics[0].code, 'explainer/diagram-role');
  assert.equal(parsedBraced.diagnostics[0].subject.line, 10);

  const literalRoleNode = compileExplainerDiagram('workflow', ['role | Assign role', 'next | Done', 'role > next'], { id: 'literal-role' });
  assert.equal(literalRoleNode.nodes[0].id, 'role');

  for (const [badRows, code] of [
    [['role bogus | Label', 'a | A'], 'explainer/diagram-role'],
    [[`role frontend | ${'x'.repeat(81)}`, 'a | A'], 'explainer/diagram-role'],
    [['role frontend | State {id}', 'a | A'], 'explainer/diagram-role'],
    [['role frontend | One', 'role frontend | Two', 'a | A'], 'explainer/diagram-role-duplicate'],
    [['role frontend | Only role'], 'explainer/diagram-rows'],
  ]) {
    assert.throws(() => compileExplainerDiagram('architecture', badRows), error => error.archifyDiagnostics?.some(item => item.code === code), code);
  }
});

test('standard explainer preserves schema diagnostics when referenced diagram sets non-string meta.locale', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-explainer-bad-locale-'));
  try {
    for (const badLocale of [false, 0]) {
      const specPath = path.join(dir, `bad-locale-${String(badLocale)}.architecture.json`);
      const spec = {
        schema_version: '3.0',
        diagram_type: 'architecture',
        meta: { title: 'Bad locale', locale: badLocale },
        nodes: [{ id: 'a', label: 'A', role: 'frontend' }],
        edges: [],
      };
      fs.writeFileSync(specPath, JSON.stringify(spec));
      const doc = {
        schema_version: '1.0',
        diagram_type: 'explainer',
        meta: { title: 'Test', locale: 'en' },
        answer: { headline: 'H', summary: 'S' },
        panels: [{
          id: 'p',
          title: 'Panel',
          blocks: [{
            type: 'diagram',
            id: 'd1',
            diagramType: 'architecture',
            source: path.basename(specPath),
            line: 10,
          }],
        }],
      };
      await assert.rejects(
        () => prepareExplainerDiagrams(doc, { baseDir: dir, quality: 'standard' }),
        error => Array.isArray(error.archifyDiagnostics) && error.archifyDiagnostics.some(d => d.code === 'explainer/diagram-schema'),
        `expected schema diagnostic for non-string meta.locale=${String(badLocale)}`,
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
