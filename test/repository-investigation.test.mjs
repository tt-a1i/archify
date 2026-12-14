import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runCli } from '../archify/bin/cli/dispatch.mjs';
import { compileAnswers } from '../archify/bin/investigation/answers.mjs';
import { coverage } from '../archify/bin/investigation/inspect.mjs';

function project(t, extra = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-investigation-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const root = path.join(cwd, 'shop');
  fs.mkdirSync(root);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root });
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/example/shop.git');
  for (const [name, text] of Object.entries({
    'main.ts': "import { save } from './store';\nexport function order(id: string) {\n if (!id) throw Error('missing');\n return save(id);\n}\n",
    'store.ts': 'export function save(id: string) { return db.insert(id); }\n',
    ...extra,
  })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  git('add', '.');
  git('commit', '-qm', 'first');
  const invoke = async (...args) => {
    const result = await runCli(args, { cwd, capture: true, env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
    const output = JSON.parse(result.stdout);
    assert.equal(result.status, output.ok ? 0 : 1, result.stderr);
    return output;
  };
  const inspect = (type, question = 'order, save') => invoke('inspect', type, '--repo-root', root, '--question', question);
  const build = (s, answers) => {
    fs.writeFileSync(path.join(cwd, 'answers.json'), JSON.stringify(answers));
    return invoke('build', '--session', s.session, '--answers', 'answers.json');
  };
  return { cwd, root, git, invoke, inspect, build };
}

function answer(s) {
  const call = s.facts.find(f => f.binding === 'imported-function');
  return {
    revision: s.revision, title: 'Save an order',
    roles: [
      { id: 'api', label: 'Order API', evidence: [call.evidence[0]], ...(s.type === 'workflow' ? { lane: 'Service' } : {}) },
      { id: 'db', label: 'Order store', type: 'database', evidence: [call.evidence[1]], ...(s.type === 'workflow' ? { lane: 'Storage' } : {}) },
    ],
    facts: [{ id: 'submit', from: 'api', to: 'db', label: 'Valid order', candidate: call.id, evidence: call.evidence }],
    coverage: { Q1: ['submit'], Q2: ['submit'] },
  };
}

test('inspect binds calls and follow-up excerpts to Git objects, rejects changed sessions and HEAD', async t => {
  const { root, git, invoke, inspect, build } = project(t);
  fs.writeFileSync(path.join(root, 'store.ts'), 'dirty');
  const s = await inspect('architecture');
  assert.ok(s.facts.some(f => f.binding === 'imported-function' && f.label === 'save'));
  assert.ok(s.questions.some(q => q.behavior === 'failure' && q.facts.length));
  assert.doesNotMatch(JSON.stringify(s.evidence), /dirty/);
  const more = await invoke('inspect', '--session', s.session, '--resolve', 'main.ts:3-3');
  assert.deepEqual(more.evidence.slice(0, s.evidence.length), s.evidence);
  assert.match(more.evidence.at(-1).text, /throw Error/);
  assert.equal((await invoke('inspect', '--session', s.session, '--resolve', 'main.ts:6-7')).ok, false);
  fs.appendFileSync(more.session, ' ');
  assert.match((await build(more, answer(s))).diagnostics[0].message, /Session changed/);
  git('commit', '-qam', 'second');
  assert.match((await build(s, answer(s))).diagnostics[0].message, /HEAD/);
});

test('build enforces answered coverage, evidence and named semantic fields before writing any artifact', async t => {
  const { inspect, build } = project(t);
  const s = await inspect('workflow');
  const a = answer(s);
  const [first] = a.facts;
  const split = { ...first, id: 'also', label: 'Another step' };
  const amended = { ...a, facts: [first, split, { id: 'reply', from: 'db', to: 'api', label: 'Result', evidence: ['E2'] }],
    rejected: [{ candidate: s.facts.at(-1).id, reason: 'Different behavior', evidence: ['E1'] }] };
  assert.equal(compileAnswers(s, amended).edges.length, 3);
  assert.deepEqual(coverage('下单、失败', ['重试']).map(q => q.text), ['下单', '失败', '重试']);
  for (const [patch, pattern] of [
    [{ revision: 'old' }, /revision/], [{ coverage: { Q1: ['submit'] } }, /Q2/],
    [{ coverage: { ...a.coverage, Q2: ['missing'] } }, /delivered fact/],
    [{ facts: [{ ...first, to: 'other' }] }, /endpoint/],
    [{ facts: [{ ...first, evidence: ['unknown'] }] }, /evidence/],
    [{ facts: [{ ...first, via: [] }] }, /via/], [{ roles: [{ ...a.roles[0], col: 0 }, a.roles[1]] }, /col/],
    [{ rejected: [{ candidate: first.candidate, reason: 'skip', evidence: ['E1'] }] }, /accepted/],
    [{ rejected: [{ candidate: s.facts.at(-1).id, reason: 'skip' }] }, /evidence/],
  ]) assert.throws(() => compileAnswers(s, { ...a, ...patch }), pattern);
  assert.equal((await build(s, { ...a, facts: [] })).ok, false);
  assert.deepEqual(fs.readdirSync(path.dirname(s.session)), [path.basename(s.session)]);
});

for (const type of ['architecture', 'workflow']) {
  test('build completes ' + type + ' with pinned evidence through real Chrome', { skip: !process.env.ARCHIFY_CHROME }, async t => {
    const { inspect, build } = project(t);
    const s = await inspect(type);
    const result = await build(s, answer(s));
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.deepEqual(result.gates, { validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'pass' });
    assert.equal(result.layoutMode, 'automatic');
    const candidate = JSON.parse(fs.readFileSync(result.specification.path));
    assert.equal(candidate.meta.repository.revision, s.revision);
    if (type === 'workflow') assert.deepEqual(candidate.nodes.map(n => n.col), [0, 1]);
    else assert.equal(candidate.layout.mode, 'auto');
    assert.deepEqual(JSON.parse(fs.readFileSync(result.ledger)).answers, answer(s));
  });
}

function selection(s) {
  const ids = s.inventory.items.map(item => item.id);
  return { revision: s.revision, title: 'Shop', select: ids.map(id => ({ id })), coverage: { Q1: ids } };
}

test('selected inventory carries original parentage, member types, keys, dates and offsets into native diagrams', async t => {
  const { inspect, git } = project(t, {
    'src/items.ts': 'export class Base {id: number;}\nexport class Order extends Base { save(): boolean {return true;} }',
    'data/schema.sql': 'CREATE TABLE users (id INT PRIMARY KEY);\nCREATE TABLE orders (id INT PRIMARY KEY, user_id INT NOT NULL REFERENCES users(id));',
    'CHANGELOG.md': '## [2.0.0] - 2026-02-01\n## 1.0.0 - 2026-01-01\n',
    'data/trace.json': JSON.stringify({ unit: 'ms', evidence: 'measured', spans: [
      { id: 'a', name: 'Request', start: 0, end: 50 }, { id: 'b', parent: 'a', name: 'SQL', start: 5, duration: 20 },
    ] }),
  });
  git('tag', 'v2.0.0');
  for (const type of ['tree', 'class', 'erd', 'timeline', 'waterfall']) {
    const s = await inspect(type, 'shop');
    assert.equal(s.mode, 'select', JSON.stringify(s.diagnostics));
    const a = selection(s);
    const candidate = compileAnswers(s, a);
    assert.throws(() => compileAnswers(s, { ...a, select: [{ id: 'I1', label: 'invented' }] }), /label/);
    assert.throws(() => compileAnswers(s, { ...a, select: [{ id: 'fake' }] }), /Unknown inventory/);
    if (type === 'tree') {
      assert.equal(candidate.nodes.find(n => n.label === 'src').parent, candidate.nodes[0].id);
    } else if (type === 'class') {
      assert.equal(candidate.types[0].attributes[0].type, 'number');
      assert.equal(candidate.types[1].methods[0].returns, 'boolean');
      assert.equal(candidate.relationships[0].kind, 'inheritance');
    } else if (type === 'erd') {
      assert.equal(candidate.entities[0].attributes[0].key, 'pk');
      assert.equal(candidate.entities[1].attributes[1].references, candidate.entities[0].id + '.id');
      assert.equal(candidate.relationships[0].toOptional, false);
      assert.throws(() => compileAnswers(s, { ...a, select: [{ id: 'I2' }], coverage: { Q1: ['I2'] } }), /Include target/);
    } else if (type === 'timeline') {
      assert.equal(s.evidence[0].tag.name, 'v2.0.0');
      assert.equal(candidate.events[1].at, '2026-01-01T12:00:00Z');
      assert.match(candidate.events[1].detail, /noon UTC/);
    } else {
      assert.equal(candidate.meta.unit, 'ms');
      assert.equal(candidate.spans[1].parent, candidate.spans[0].id);
      assert.equal(candidate.spans[1].start, 5);
      assert.equal(candidate.spans[1].duration, 20);
    }
  }
});

test('build rechecks tag objects before publishing a selected timeline', async t => {
  const { inspect, git, build } = project(t);
  git('tag', 'v1');
  const s = await inspect('timeline', 'releases');
  git('tag', '-d', 'v1');
  const result = await build(s, selection(s));
  assert.match(result.diagnostics[0].message, /inventory changed/);
  assert.deepEqual(fs.readdirSync(path.dirname(s.session)), [path.basename(s.session)]);
});

test('Prisma attributes bind to model IDs and unsupported migrations fall back to witnessed items', async t => {
  const orm = project(t, { 'schema.prisma': `model User {
    id Int @id
    orders Order[]
  }
  model Order {
    id Int @id
    userId Int
    user User @relation(fields: [userId], references: [id])
  }` });
  const s = await orm.inspect('erd', 'orders');
  const graph = compileAnswers(s, selection(s));
  assert.equal(graph.entities[1].attributes[1].references, graph.entities[0].id + '.id');
  const { inspect } = project(t, { 'alter.sql': 'CREATE TABLE orders(id INT PRIMARY KEY);\nALTER TABLE orders ADD status INT;' });
  const manual = await inspect('erd', 'orders');
  assert.equal(manual.mode, 'manual');
  const source = manual.evidence.find(e => e.path === 'alter.sql');
  const items = [{ id: 'orders', label: 'orders', attributes: [{ name: 'id', key: 'pk' }, { name: 'status' }], evidence: [source.id] }];
  const answers = { revision: manual.revision, title: 'Orders', items, coverage: { Q1: ['orders'] } };
  assert.equal(compileAnswers(manual, answers).entities[0].attributes.length, 2);
  assert.throws(() => compileAnswers(manual, { ...answers, items: [{ ...items[0], evidence: [] }] }), /evidence/);
});

test('evidence-only diagrams expose pinned excerpts without claiming a build', async t => {
  const { inspect, build } = project(t);
  for (const type of ['sequence', 'dataflow', 'lifecycle']) {
    const s = await inspect(type);
    assert.equal(s.mode, 'evidence-only');
    assert.ok(s.evidence.length);
    assert.match((await build(s, {})).diagnostics[0].message, /native guide/);
  }
});

test('a different delivered item or unrelated citation cannot replace a named requirement', async t => {
  const { inspect, invoke, root } = project(t, {
    'schema.sql': 'CREATE TABLE users (id INT PRIMARY KEY);\nCREATE TABLE orders (id INT PRIMARY KEY);',
  });
  const erd = await inspect('erd', 'show orders');
  assert.throws(() => compileAnswers(erd, { ...selection(erd), select: [{ id: 'I1' }], coverage: { Q1: ['I1'] } }), /named item/);
  const s = await invoke('inspect', 'architecture', '--repo-root', root, '--question', 'order', '--cover', 'handle `missing`');
  const a = answer(s);
  const unrelated = s.evidence.find(e => e.path === 'store.ts');
  assert.throws(() => compileAnswers(s, { ...a, facts: [{ ...a.facts[0], evidence: [unrelated.id] }] }), /missing/);
  assert.equal(compileAnswers(s, a).connections.length, 1);
});

test('a branched handler keeps all outcomes in one responsibility lane and passes native validation', async t => {
  const { root, inspect, invoke, cwd } = project(t, {
    'handler.go': `package api
func processRequest(id int) {
  if id == 0 { invalid(); return }
  exists, err := lookup(id)
  if err != nil { failed(); return }
  if !exists { missing(); return }
  if err := handle(id); err != nil { failed(); return }
  success()
}`,
  });
  const session = await inspect('workflow', 'processRequest');
  const evidence = [session.evidence.find(e => e.text.includes('func processRequest') && e.text.includes('success()')).id];
  const roles = [
    { id: 'route', lane: 'HTTP' }, { id: 'parse', lane: 'API' }, { id: 'lookup', lane: 'Store' }, { id: 'handle', lane: 'Service' },
    ...['success', 'invalid', 'missing', 'failed'].map(id => ({ id, lane: 'HTTP' })),
  ].map(node => ({ ...node, label: node.id, evidence }));
  const facts = [
    { from: 'route', to: 'parse', label: 'Request' }, { from: 'parse', to: 'lookup', label: 'Nonzero ID' },
    { from: 'lookup', to: 'handle', label: 'Found' }, { from: 'handle', to: 'success', label: 'Success' },
    { from: 'parse', to: 'invalid', label: 'ID = 0' }, { from: 'lookup', to: 'missing', label: 'Absent' },
    { from: 'lookup', to: 'failed', label: 'Lookup error' }, { from: 'handle', to: 'failed', label: 'Service error' },
  ].map((edge, i) => ({ ...edge, id: 'f' + i, role: i < 4 ? 'main' : 'error', evidence }));
  const candidate = compileAnswers(session, { revision: session.revision, title: 'Handle a request', roles, facts,
    mainPath: ['route', 'parse', 'lookup', 'handle', 'success'], coverage: { Q1: facts.map(f => f.id) } });
  assert.deepEqual(candidate.edges.map(e => e.label), facts.map(f => f.label));
  assert.ok(candidate.nodes.every(node => !Object.hasOwn(node, 'yOffset')));
  fs.writeFileSync(path.join(cwd, 'workflow.json'), JSON.stringify(candidate));
  const result = await invoke('validate', 'workflow', 'workflow.json', '--repo-root', root, '--quality', 'showcase', '--json');
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
});

test('draft retrieval ranks bilingual clauses, service files and bound calls above generated hits', async t => {
  const { root } = project(t, {
    'svc.py': 'def saveEntry():\n    persist()\ndef persist(): pass\n',
    'proto/fake.py': 'def saveEntry(): pass',
    'fake.pb.go': 'package fake',
    'Dockerfile': 'FROM scratch',
    's6/run': 'exec server',
  });
  const { graphDraft } = await import('../archify/bin/investigation/graph-draft.mjs');
  const { tree, identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const session = { ...identity(root), type: 'architecture', question: '保存 saveEntry，Dockerfile，s6/run，order',
    evidence: [], terms: [], coverageGaps: [] };
  const { nodes, facts } = await graphDraft(session, tree(session));
  assert.ok(facts.some(f => !f.unverified && nodes.find(n => n.id === f.to).label === 'persist'));
  assert.ok(facts.some(f => f.label === 'calls save'));
  for (const file of ['Dockerfile', 's6/run']) assert.ok(session.evidence.some(e => e.path === file));
  assert.ok(session.evidence.every(e => !/proto|pb\.go/.test(e.path)));
});
