import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
    const result = await runCli([...args, '--json'], { cwd, capture: true, env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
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

function saveFixture(dir, session) {
  const text = JSON.stringify(session);
  const file = path.join(dir, 'session-' + createHash('sha256').update(text).digest('hex') + '.json');
  fs.writeFileSync(file, text);
  return file;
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
    const candidate = JSON.parse(fs.readFileSync(result.specification.path));
    assert.equal(candidate.meta.repository.revision, s.revision);
    if (type === 'workflow') assert.deepEqual(candidate.nodes.map(n => n.col), [0, 1]);
    assert.equal(candidate.layout.mode, 'auto');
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
      { id: 'a', name: 'Request', start: 0, end: 50, status: 'error' },
      { id: 'b', parent: 'a', name: 'SQL', start: 5, duration: 20, status: 'cancelled' },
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
      assert.deepEqual(candidate.spans.map(span => span.status), ['error', 'cancelled']);
      assert.deepEqual(s.evidence.map(e => JSON.parse(e.text).status), ['error', 'cancelled']);
    }
  }
});

test('Waterfall status normalization keeps unsupported values out of inspect and draft diagrams and treats null as unset', async t => {
  const { inspect, pack, compile } = await proposal(t, 'waterfall', 'trace.json', {
    'trace.json': JSON.stringify({ unit: 'ms', spans: [
      { id: 'a', name: 'Request', start: 0, end: 50, status: 'ERROR' },
      { id: 'b', name: 'Query', start: 5, duration: 20, parent: 'a', status: 'Canceled' },
      { id: 'c', name: 'Retry', start: 30, duration: 10, parent: 'a', status: 'failed' },
      { id: 'd', name: 'Send', start: 40, duration: 5, parent: 'a', status: 'INCOMPLETE' },
      { id: 'e', name: 'Close', start: 45, duration: 5, parent: 'a', status: 'slow' },
      { id: 'f', name: 'Flush', start: 48, duration: 2, parent: 'a', status: null },
    ] }),
  });
  const s = await inspect('waterfall', 'trace.json');
  const expected = ['error', 'cancelled', undefined, 'incomplete', undefined, undefined];
  assert.deepEqual(compileAnswers(s, selection(s)).spans.map(span => span.status), expected);
  assert.deepEqual(s.evidence.map(e => JSON.parse(e.text).status), ['error', 'cancelled', undefined, 'incomplete', undefined, null]);
  assert.equal(s.coverageGaps.length, 2);
  assert.match(s.coverageGaps[0], /trace\.json.*\/spans\/2.*failed/);
  assert.match(s.coverageGaps[1], /trace\.json.*\/spans\/4.*slow/);
  assert.deepEqual(pack.coverageGaps, s.coverageGaps);
  const { candidate } = await compile({ gaps: pack.coverageGaps.map(gap => ({ gap, reason: 'Only native statuses in scope' })) });
  assert.deepEqual(candidate.spans.map(span => span.status), expected);

  // Pointer-based gap verification rejects unrelated spans and accepts matching span evidence or line ranges.
  const retry = pack.candidate.nodes.find(node => node.name === 'Retry');
  const req = pack.candidate.nodes.find(node => node.name === 'Request');
  const retryGap = pack.coverageGaps.find(gap => gap.includes('/spans/2'));
  const closeGap = pack.coverageGaps.find(gap => gap.includes('/spans/4'));
  await assert.rejects(compile({
    change: [{ id: req.id, status: 'error', evidence: req.evidence }],
    gaps: [{ gap: retryGap, items: [req.id] }, { gap: closeGap, reason: 'Out of scope' }],
  }), /Cite the source of the coverage gap/);
  const resolved = await compile({
    change: [{ id: retry.id, status: 'error', evidence: retry.evidence }],
    gaps: [{ gap: retryGap, items: [retry.id] }, { gap: closeGap, reason: 'Out of scope' }],
  });
  assert.equal(resolved.candidate.spans.find(span => span.name === 'Retry').status, 'error');

  const multi = await proposal(t, 'waterfall', 'checkout #1 trace.json', {
    'checkout #1 trace.json': JSON.stringify({ unit: 'ms', spans: [
      { id: 'a', name: 'Request', start: 0, end: 50, status: 'ok' },
      { id: 'b', name: 'Retry', start: 10, duration: 20, parent: 'a', status: 'failed' },
    ] }, null, 2),
  });
  const mReq = multi.pack.candidate.nodes.find(node => node.name === 'Request');
  const mRetry = multi.pack.candidate.nodes.find(node => node.name === 'Retry');
  const mGap = multi.pack.coverageGaps[0];
  await assert.rejects(multi.compile({
    change: [{ id: mReq.id, status: 'ok', evidence: ['checkout #1 trace.json:4-10'] }],
    gaps: [{ gap: mGap, items: [mReq.id] }],
  }), /Cite the source of the coverage gap/);
  const byRange = await multi.compile({
    change: [{ id: mRetry.id, status: 'error', evidence: ['checkout #1 trace.json:11-18'] }],
    gaps: [{ gap: mGap, items: [mRetry.id] }],
  });
  assert.equal(byRange.candidate.spans.find(span => span.name === 'Retry').status, 'error');
});

test('SQL column boundaries ignore nested checks, type precision and quoted commas', async t => {
  const { inspect } = project(t, {
    'jobs.sql': "CREATE TABLE jobs (id INT PRIMARY KEY, amount NUMERIC(10, 2), status TEXT CHECK (status IN ('open', 'closed')));",
    'nested.sql': "CREATE TABLE tasks (id INT, label TEXT CHECK (label IN ('a,b', lower('it''s (ready)'))), note TEXT);",
    'broken.sql': 'CREATE TABLE broken (id INT, state TEXT CHECK ((state IS NULL));',
  });
  for (const [path, expected] of [
    ['jobs.sql', ['INT', 'NUMERIC(10, 2)', 'TEXT']],
    ['nested.sql', ['INT', 'TEXT', 'TEXT']],
  ]) {
    const s = await inspect('erd', path);
    assert.equal(s.mode, 'select', path);
    const [table] = compileAnswers(s, selection(s)).entities;
    assert.deepEqual(table.attributes.map(a => a.type), expected);
  }
  assert.equal((await inspect('erd', 'broken.sql')).mode, 'manual');
});

test('cross-format foreign keys resolve quoted SQL targets against Prisma models in inspect and draft', async t => {
  const { inspect, pack, compile } = await proposal(t, 'erd', 'audit.sql and schema.prisma', {
    'audit.sql': 'CREATE TABLE audit_logs (id INT PRIMARY KEY, actor INT REFERENCES "User"(id));',
    'schema.prisma': 'model User { id Int @id }',
    'wrong.sql': 'CREATE TABLE logs (actor INT REFERENCES "user"(id));',
    'folded.sql': 'CREATE TABLE logs (actor INT, FOREIGN KEY (actor) REFERENCES user(ID));',
    'case.sql': 'CREATE TABLE logs (actor INT REFERENCES "User"("ID"));',
  });
  const s = await inspect('erd', 'audit.sql and schema.prisma');
  assert.equal(s.mode, 'select');
  assert.deepEqual(pack.coverageGaps, []);
  for (const diagram of [compileAnswers(s, selection(s)), (await compile({})).candidate]) {
    const user = diagram.entities.find(e => e.label === 'User');
    const audit = diagram.entities.find(e => e.label === 'audit_logs');
    assert.notEqual(audit.id, user.id);
    assert.equal(audit.attributes[1].references, user.id + '.id');
    assert.deepEqual(diagram.relationships.map(r => [r.from, r.to]), [[audit.id, user.id]]);
  }
  const folded = await inspect('erd', 'schema.prisma and folded.sql');
  assert.equal(folded.mode, 'select');
  assert.equal(folded.inventory.links.length, 1);
  for (const file of ['wrong.sql', 'case.sql']) {
    assert.equal((await inspect('erd', file + ' and schema.prisma')).mode, 'manual');
  }
});

test('SQL quoted references use canonical identifiers and Prisma relations stay scoped to Prisma models', async t => {
  const { inspect } = project(t, {
    'pg.sql': 'CREATE TABLE Users (ID INT PRIMARY KEY);\n'
      + 'CREATE TABLE "Users" ("ID" INT PRIMARY KEY);\n'
      + 'CREATE TABLE lower_ref (u INT REFERENCES "users"("id"));\n'
      + 'CREATE TABLE upper_ref (u INT REFERENCES "Users"("ID"));\n'
      + 'CREATE TABLE tbl_pk (Code INT, PRIMARY KEY ("code"));',
  });
  const pg = await inspect('erd', 'pg.sql');
  assert.equal(pg.mode, 'select');
  const pgDiagram = compileAnswers(pg, selection(pg));
  const unquoted = pgDiagram.entities.find(e => e.label === 'Users' && e.attributes[0].name === 'ID');
  const quoted = pgDiagram.entities.find(e => e.label === 'Users' && e !== unquoted);
  assert.ok(unquoted && quoted);
  assert.equal(pgDiagram.entities.find(e => e.label === 'lower_ref').attributes[0].references, unquoted.id + '.ID');
  assert.equal(pgDiagram.entities.find(e => e.label === 'upper_ref').attributes[0].references, quoted.id + '.ID');
  assert.equal(pgDiagram.entities.find(e => e.label === 'tbl_pk').attributes[0].key, 'pk');

  const mixed = await proposal(t, 'erd', 'schema.prisma and legacy.sql', {
    'schema.prisma': 'model Author {\n id Int @id\n}\nmodel Post {\n id Int @id\n authorId Int\n author Author @relation(fields: [authorId], references: [id])\n}',
    'legacy.sql': 'CREATE TABLE Author (id INT PRIMARY KEY);',
  });
  const mixedInspect = await mixed.inspect('erd', 'schema.prisma and legacy.sql');
  assert.equal(mixedInspect.mode, 'select');
  assert.deepEqual(mixed.pack.coverageGaps, []);
  const mixedDiagram = compileAnswers(mixedInspect, selection(mixedInspect));
  const prismaAuthor = mixedDiagram.entities.find(e => e.label === 'Author' && e.attributes[0].type === 'Int');
  const post = mixedDiagram.entities.find(e => e.label === 'Post');
  assert.equal(post.attributes.find(a => a.name === 'authorId').references, prismaAuthor.id + '.id');

  const missingTarget = await proposal(t, 'erd', 'posts.prisma and legacy.sql', {
    'posts.prisma': 'model Post {\n id Int @id\n authorId Int\n author Author @relation(fields: [authorId], references: [id])\n}',
    'legacy.sql': 'CREATE TABLE Author (id INT PRIMARY KEY);',
  });
  assert.equal((await missingTarget.inspect('erd', 'posts.prisma and legacy.sql')).mode, 'manual');
  assert.ok(missingTarget.pack.coverageGaps.some(gap => gap.includes('unresolved reference authorId')));
  assert.equal(missingTarget.pack.candidate.facts.length, 0);
});

test('SQL types retain multiple words and numeric or identifier parameters up to column constraints', async t => {
  const { inspect } = project(t, {
    'types.sql': 'CREATE TABLE samples (created TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), value DOUBLE PRECISION UNIQUE, amount NUMERIC(12, 2) CHECK (amount > 0), body VARCHAR(MAX) NOT NULL, location geometry(Point,4326));',
    'invalid.sql': 'CREATE TABLE broken (created NOT NULL);',
  });
  const s = await inspect('erd', 'types.sql');
  const [table] = compileAnswers(s, selection(s)).entities;
  assert.deepEqual(table.attributes, [
    { name: 'created', type: 'TIMESTAMP WITH TIME ZONE' },
    { name: 'value', type: 'DOUBLE PRECISION', key: 'uk' },
    { name: 'amount', type: 'NUMERIC(12, 2)' },
    { name: 'body', type: 'VARCHAR(MAX)' },
    { name: 'location', type: 'geometry(Point,4326)' },
  ]);
  assert.equal((await inspect('erd', 'invalid.sql')).mode, 'manual');
});

test('SQL keys resolve unquoted names case-insensitively and retain declared spelling', async t => {
  const { inspect } = project(t, {
    'schema.sql': 'CREATE TABLE Parent (Id INT PRIMARY KEY, Code INT, UNIQUE (CODE));\n'
      + 'CREATE TABLE child (parent_id INT REFERENCES parent(id), Ref INT, FOREIGN KEY (ref) REFERENCES PARENT(code));',
  });
  const s = await inspect('erd', 'schema.sql');
  assert.equal(s.mode, 'select');
  const [parent, child] = compileAnswers(s, selection(s)).entities;
  assert.equal(parent.label, 'Parent');
  assert.deepEqual(child.attributes.map(a => [a.name, a.references]), [
    ['parent_id', parent.id + '.Id'], ['Ref', parent.id + '.Code'],
  ]);
});

test('ERD inspection checks separate SQL migrations affecting a named schema file', async t => {
  const migrated = project(t, {
    'db/schema.sql': 'CREATE TABLE orders (id INT PRIMARY KEY);\nCREATE TABLE audit (id INT PRIMARY KEY);',
    'db/migrations/002.sql': 'ALTER TABLE orders ADD COLUMN customer_id INT;',
  });
  assert.equal((await migrated.inspect('erd', 'Show current orders table in db/schema.sql')).mode, 'manual');

  const multiDrop = await proposal(t, 'erd', 'Show orders in db/schema.sql', {
    'db/schema.sql': 'CREATE TABLE orders (id INT PRIMARY KEY);',
    'db/migrations/003.sql': 'DROP TABLE IF EXISTS audit, orders CASCADE;',
  });
  assert.equal((await multiDrop.inspect('erd', 'Show orders in db/schema.sql')).mode, 'manual');
  assert.ok(multiDrop.pack.coverageGaps.some(gap => gap.includes('db/migrations/003.sql:1') && gap.includes('orders')));

  const unrelated = await proposal(t, 'erd', 'Show orders in db/schema.sql', {
    'db/schema.sql': 'CREATE TABLE orders (id INT PRIMARY KEY);',
    'db/migrations/002.sql': '-- ALTER TABLE orders ADD COLUMN ignored INT;\nALTER TABLE sessions ADD COLUMN token TEXT;\nALTER TABLE "Orders" ADD COLUMN memo TEXT;',
  });
  const ok = await unrelated.inspect('erd', 'Show orders in db/schema.sql');
  assert.equal(ok.mode, 'select');
  assert.deepEqual(ok.inventory.items.map(item => item.label), ['orders']);
  assert.deepEqual(unrelated.pack.coverageGaps, []);
  assert.equal(unrelated.pack.candidate.nodes[0].unverified, false);

  const spaced = await proposal(t, 'erd', 'Show current orders table in db/schema.sql', {
    'db/schema.sql': 'CREATE TABLE orders (id INT PRIMARY KEY);',
    'db migrations/002.sql': 'ALTER TABLE IF EXISTS public.orders ADD COLUMN customer_id INT;',
  });
  const migGap = spaced.pack.coverageGaps.find(gap => gap.includes('db migrations/002.sql:1') && gap.includes('orders'));
  assert.ok(migGap);
  const orderNode = spaced.pack.candidate.nodes[0];
  await assert.rejects(spaced.compile({
    change: [{ id: orderNode.id, evidence: ['db/schema.sql:1-1'] }],
    gaps: [{ gap: migGap, items: [orderNode.id] }],
  }), /Cite the source of the coverage gap/);
  const withMigration = await spaced.compile({
    change: [{ id: orderNode.id, attributes: [{ name: 'id', type: 'INT', key: 'pk' }, { name: 'customer_id', type: 'INT' }],
      evidence: ['db/schema.sql:1-1', 'db migrations/002.sql:1-1'] }],
    gaps: [{ gap: migGap, items: [orderNode.id] }],
  });
  assert.equal(withMigration.candidate.entities[0].attributes.length, 2);
});

test('ERD inspection respects explicit schema paths and combines SQL and Prisma inventories', async t => {
  const { inspect } = project(t, {
    'legacy.sql': 'CREATE TABLE orders (id INT PRIMARY KEY);',
    'schema.prisma': 'model User {\n id Int @id\n}\nmodel Cart {\n owner Int\n user User @relation(fields: [owner], references: [id])\n}',
  });
  const sql = await inspect('erd', 'legacy.sql');
  assert.deepEqual(sql.inventory.items.map(item => item.label), ['orders']);
  const prisma = await inspect('erd', 'schema.prisma');
  assert.deepEqual(prisma.inventory.items.map(item => item.label), ['User', 'Cart']);
  for (const question of ['legacy.sql and schema.prisma', 'all tables']) {
    const s = await inspect('erd', question);
    const { entities } = compileAnswers(s, selection(s));
    assert.deepEqual(entities.map(e => e.label).sort(), ['Cart', 'User', 'orders']);
    const user = entities.find(e => e.label === 'User');
    assert.equal(entities.find(e => e.label === 'Cart').attributes[0].references, user.id + '.id');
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

test('workflow answers can rank seven steps in one lane and retain conditions and phase membership', async t => {
  const { inspect } = project(t);
  const session = await inspect('workflow');
  const answers = answer(session);
  answers.roles = Array.from({ length: 7 }, (_, i) => ({ ...answers.roles[0], id: 'task' + i, label: 'Task ' + i }));
  answers.mainPath = answers.roles.map(role => role.id);
  answers.phases = [{ id: 'save', label: 'Save order', nodeIds: answers.mainPath }];
  answers.facts = answers.mainPath.slice(1).map((to, i) => ({
    id: 'step' + i, from: answers.mainPath[i], to, label: 'Save', condition: 'Valid',
    evidence: answers.facts[0].evidence,
  }));
  answers.coverage = { Q1: ['step0'], Q2: ['step1'] };
  const candidate = compileAnswers(session, answers);
  assert.deepEqual(candidate.nodes.map(n => n.col), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(candidate.phases, answers.phases);
  assert.equal(candidate.edges[0].condition, 'Valid');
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
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const session = { ...identity(root), type: 'architecture', question: '保存 saveEntry，Dockerfile，s6/run，order',
    evidence: [], terms: [], coverageGaps: [] };
  await graphDraft(session);
  for (const symbol of ['persist', 'save']) assert.ok(session.dossier.completeness.some(c => c.symbol === symbol && c.included === 1));
  for (const file of ['Dockerfile', 's6/run']) assert.ok(session.evidence.some(e => e.path === file));
  assert.ok(session.evidence.every(e => !/proto|pb\.go/.test(e.path)));
});

async function proposal(t, type, brief, extra, ...options) {
  const projectApi = project(t, extra);
  const { invoke, root, cwd } = projectApi;
  const pack = await invoke('draft', type, '--repo-root', root, '--brief', brief, ...options);
  assert.equal(pack.ok, true, JSON.stringify(pack.diagnostics));
  const { compilePatch } = await import('../archify/bin/investigation/patch.mjs');
  const session = JSON.parse(fs.readFileSync(pack.session));
  if (session.dossier) {
    const { preview } = await import('../archify/bin/investigation/preview.mjs');
    Object.assign(pack, { dossier: session.dossier, coverage: session.coverage, evidence: session.evidence.map(preview) });
  }
  const compile = patch => compilePatch(session, patch);
  const buildPatch = patch => {
    fs.writeFileSync(path.join(cwd, 'patch.json'), JSON.stringify(patch));
    return invoke('build', '--session', pack.session, '--patch', 'patch.json');
  };
  return { ...projectApi, pack, session, compile, buildPatch };
}

// Pre-Markdown saved sessions must retain their verification and patch semantics.
async function legacyProposal(t, type, brief, extra) {
  const api = await proposal(t, type, brief, extra);
  const { session, pack, cwd } = api;
  const target = extra ? 'persist' : 'save';
  const caller = extra ? 'startJob' : 'order';
  const evidence = [caller, target].map(name => session.dossier.completeness.find(c => c.symbol === name).definition);
  const nodes = [caller, target].map((label, i) => ({
    id: 'N' + (i + 1), label, evidence: [evidence[i]], unverified: type === 'lifecycle',
    provenance: type === 'lifecycle' ? 'inferred' : 'observed', ...(type === 'workflow' ? { lane: 'orders' } : {}),
  }));
  const facts = [{ id: 'F1', from: 'N1', to: 'N2', label: 'calls ' + target, evidence,
    provenance: 'resolved-static-call', unverified: type !== 'architecture' }];
  if (type === 'workflow') facts.push({ ...facts[0], id: 'F2', provenance: 'inferred', label: 'possible save' });
  session.candidate = pack.candidate = { nodes, facts };
  pack.session = saveFixture(cwd, session);
  return api;
}

for (const [type, files, timing] of [
  ['timeline', { 'CHANGELOG.md': '## 1.0.0 - 2026-01-01' }, { evidence: 'observed' }],
  ['class', { 'items.ts': 'class Item { id: number; }' }],
  ['erd', { 'schema.sql': 'CREATE TABLE users (id INT PRIMARY KEY);' }],
  ['tree', {}],
  ['waterfall', { 'trace.json': JSON.stringify({ unit: 'ms', evidence: 'measured',
    spans: [{ id: 'a', name: 'Request', start: 0, end: 50 }] }) }, { unit: 'ms', evidence: 'measured' }],
]) {
  test(type + ' inventory patch accepts native metadata and matching headers', async t => {
    const { compile } = await proposal(t, type, 'shop', files);
    const meta = { title: 'Inventory', locale: 'zh-CN', ...timing };
    const { candidate } = await compile({ schema_version: 1, diagram_type: type, meta });
    assert.deepEqual(candidate, (await compile({ title: meta.title, locale: meta.locale })).candidate);
    assert.equal(candidate.meta.title, meta.title);
    assert.equal(candidate.meta.locale, meta.locale);
  });
}

test('inventory patch reports header conflicts and directs native arrays to finalize', async t => {
  const { compile, buildPatch } = await proposal(t, 'timeline', 'shop', { 'CHANGELOG.md': '## 1.0.0 - 2026-01-01' });
  const meta = { title: 'Releases' };
  assert.equal((await compile({ meta })).candidate.meta.title, meta.title);
  const result = await buildPatch({ meta, lanes: [], events: [], cards: [] });
  assert.equal(result.ok, false);
  assert.match(result.diagnostics[0].message, /lanes.*events.*cards.*finalize timeline/);
  await assert.rejects(compile({ diagram_type: 'class', meta, types: [] }), /diagram_type.*timeline/);
  await assert.rejects(compile({ schema_version: 2, meta }), /schema_version.*1/);
  await assert.rejects(compile({ title: 'Other', meta }), /meta.title.*title/);
  await assert.rejects(compile({ meta: { evidence: 'illustrative' } }), /meta.evidence.*observed/);
  await assert.rejects(compile({ meta: { quality_profile: 'standard' } }), /showcase/);
  await assert.rejects(compile({ meta: { repository: {} } }), /pin/);
  await assert.rejects(compile({ meta: { cards: [] } }), /cards.*finalize timeline/);
  await assert.rejects(compile({ meta: { locale: null } }), /meta.locale/);
});

test('saved graph patches accept matching headers without skipping confirmations', async t => {
  for (const [type, schema_version] of [['architecture', 1], ['workflow', 2], ['sequence', 1], ['dataflow', 1], ['lifecycle', 3]]) {
    const { compile, session } = await legacyProposal(t, type, 'order calls save');
    const { nodes, facts } = session.candidate;
    const accept = [...nodes, facts[0]].filter(row => row.unverified).map(({ id, evidence }) => ({ id, evidence }));
    const meta = { title: 'Order', locale: 'ja' };
    const { candidate } = await compile({ schema_version, diagram_type: type, meta, accept, coverage: { Q1: ['F1'] } });
    assert.equal(candidate.meta.title, meta.title);
    assert.equal(candidate.meta.locale, meta.locale);
    assert.equal(candidate.schema_version, schema_version);
  }
});

test('patch confirms only witnessed IDs, checks committed ranges and protects named coverage', async t => {
  const { root, pack, session, compile, buildPatch } = await legacyProposal(t, 'workflow', 'order calls `save`');
  const call = pack.candidate.facts.find(f => f.label === 'calls save');
  const coverage = { Q1: [call.id] };
  assert.equal(call.unverified, true);
  fs.writeFileSync(path.join(root, 'store.ts'), 'function dirtyWrite() {}');
  await assert.rejects(compile({ coverage }), /delivered fact/);
  await assert.rejects(compile({ coverage, accept: [call.id] }), /evidence/);
  for (const [evidence, label, message] of [
    [['store.ts:1-1'], '`dirtyWrite`', /dirtyWrite/], [['main.ts:2-2'], 'Write', /save/],
    [['store.ts:1-2'], 'Write', /lines/], [['E999'], 'Write', /evidence/],
  ]) {
    const result = await buildPatch({ coverage, change: [{ id: call.id, evidence, label }] });
    assert.equal(result.ok, false);
    assert.match(result.diagnostics[0].message, message);
  }
  const result = await compile({ coverage, accept: [{ id: call.id, evidence: call.evidence }] });
  assert.deepEqual(result.candidate.edges.map(e => e.id), [call.id]);
  assert.ok(result.omitted.length);
  session.candidate.facts[0].unverified = false;
  await assert.rejects(compile({ coverage }), /changed/);
});

test('patch split, group, order and rejection preserve delivered facts and native sources', async t => {
  const { pack, compile } = await legacyProposal(t, 'architecture', 'order calls save');
  const call = pack.candidate.facts.find(f => f.label === 'calls save');
  const { from, to, evidence } = call;
  const result = await compile({
    split: [{ id: call.id, into: [{ id: 'F90', label: 'save', from, to, evidence },
      { id: 'F91', label: 'return', from: to, to: from, evidence }] }],
    reject: pack.candidate.facts.filter(f => f.id !== call.id).map(f => ({ id: f.id, reason: 'Outside request', evidence: f.evidence })),
    group: [{ label: 'Order', ids: [from, to], evidence }], order: ['F91', 'F90'], coverage: { Q1: ['F90', 'F91'] },
  });
  assert.deepEqual(result.candidate.connections.map(e => e.id), ['F91', 'F90']);
  assert.deepEqual(result.candidate.boundaries[0].wraps, [from, to]);
  assert.ok(result.candidate.components.every(n => n.sources.length));
});

for (const type of ['sequence', 'lifecycle', 'dataflow']) {
  test(type + ' requires explicit semantics before compiling static calls', async t => {
    const { pack, compile } = await legacyProposal(t, type, 'order calls save');
    const call = pack.candidate.facts.find(f => f.label === 'calls save');
    const coverage = { Q1: [call.id] };
    await assert.rejects(compile({ coverage }), /delivered fact/);
    const accept = [call, ...pack.candidate.nodes.filter(n => n.unverified)].map(({ id, evidence }) => ({ id, evidence }));
    const { candidate } = await compile({ coverage, accept });
    assert.equal(candidate.diagram_type, type);
    assert.equal((candidate.messages ?? candidate.transitions ?? candidate.flows).length, 1);
  });
}

test('large tree stdout stays bounded, expands pinned subtrees and builds the entire session', async t => {
  const files = Object.fromEntries(Array.from({ length: 170 }, (_, i) => ['src/sub/f' + i + '.go', 'package app']));
  const { pack, compile, invoke, session, git } = await proposal(t, 'tree', 'Show src/api', {
    ...files, 'src/test_x.py': '', 'src/a_test.go': '', 'src/api/run.go': 'package api', 'src/api/sub/a.go': 'package sub',
  }, '--scope', 'src');
  assert.ok(Buffer.byteLength(JSON.stringify(pack)) + 1 < 24000);
  assert.equal(pack.summary.items, 176);
  assert.equal(pack.summary.goPackages, 3);
  assert.equal(pack.summary.directories, 4);
  assert.deepEqual(pack.summary.subtrees, [{ path: 'src/sub', items: 171 }]);
  assert.deepEqual(pack.evidence.map(e => e.path), ['src', 'src/api', 'src/api/run.go', 'src/api/sub', 'src/api/sub/a.go']);
  assert.match(pack.summary.expand, /draft --session .* --expand .*src\/sub/);
  const expand = (...args) => invoke('draft', '--session', pack.session, '--expand', ...args);
  const page = await expand('src/sub');
  assert.equal(page.ok, true);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) + 1 < 24000);
  assert.equal(page.summary.items, 171);
  const rest = await invoke('draft', '--session', page.session, '--expand', 'src/sub', '--offset', String(page.candidate.nodes.length));
  assert.deepEqual([...pack.candidate.nodes, ...page.candidate.nodes, ...rest.candidate.nodes], session.candidate.nodes);
  assert.equal((await expand('src/s')).ok, false);
  const { candidate } = await compile({});
  assert.equal(candidate.nodes.length, 176);
  assert.equal(candidate.nodes[0].label, 'src');
  assert.equal(candidate.nodes.at(-1).parent, candidate.nodes.find(n => n.label === 'sub' && n.parent === 'N1').id);
  git('commit', '--allow-empty', '-qm', 'move HEAD');
  assert.equal((await expand('src/sub')).ok, false);
});

test('timeline range is inclusive across dated releases and rechecks tag evidence', async t => {
  const { compile, git } = await proposal(t, 'timeline', '1.0.0 through 1.1.0', {
    'CHANGELOG.md': '## 1.2.0 - 2026-03-01\n## 1.1.0 - 2026-02-01\n## 1.0.0 - 2026-01-01',
  });
  assert.deepEqual((await compile({})).candidate.events.map(e => e.title), ['1.0.0', '1.1.0']);
  git('tag', 'v1.0.0');
  await assert.rejects(compile({}), /changed/);
});

test('OTLP and exported spans retain microsecond offsets, status, service and parents', async t => {
  const otlp = { resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'Store' } }] },
    scopeSpans: [{ spans: [
      { name: 'Root', spanId: 'a', startTimeUnixNano: '1700000000000000000', endTimeUnixNano: '1700000000000100000' },
      { name: 'SQL', spanId: 'b', parentSpanId: 'a', startTimeUnixNano: '1700000000000001000', endTimeUnixNano: '1700000000000003000', status: { code: 2 } },
    ] }] }] };
  const exported = { data: [{ processes: { p: { serviceName: 'Store' } }, spans: [
    { operationName: 'Root', spanID: 'a', startTime: 1760000000000000, duration: 100 },
    { operationName: 'SQL', spanID: 'b', references: [{ refType: 'CHILD_OF', spanID: 'a' }], startTime: 1760000000000045,
      duration: 2, tags: [{ key: 'error', value: true }], processID: 'p' },
  ] }] };
  for (const [data, offset] of [[otlp, 1], [exported, 45]]) {
    const { compile } = await proposal(t, 'waterfall', 'SQL', { 'trace.json': JSON.stringify(data) });
    const { candidate } = await compile({});
    const [root, span] = candidate.spans;
    assert.deepEqual([candidate.meta.unit, root.start, span.start, span.status, span.service, span.parent],
      ['us', 0, offset, 'error', 'Store', 'N1']);
    if (data === exported) assert.deepEqual([root.duration, span.duration], [100, 2]);
  }
});

test('simple class and model declarations retain members, inheritance and keys', async t => {
  for (const [type, file, text] of [
    ['class', 'items.py', 'class Base:\n    id: int\nclass Item(Base):\n    def get(self) -> int: return self.id'],
    ['class', 'items.ts', 'class Base { id: number; }\nclass Item extends Base { get(): number {return this.id;} }'],
    ['class', 'items.go', 'package shop\ntype Item struct { id int }\nfunc (i Item) Get() int { return i.id }'],
    ['erd', 'models.py', 'class User(models.Model):\n id = models.AutoField(primary_key=True)\nclass Item(models.Model):\n id = models.AutoField(primary_key=True)\n owner = models.ForeignKey(User, on_delete=models.CASCADE)'],
    ['erd', 'db.py', "class User(Base):\n __tablename__ = 'users'\n id = Column(Integer, primary_key=True)\nclass Item(Base):\n id = Column(Integer, primary_key=True)\n owner = Column(Integer, ForeignKey('users.id'))"],
    ['erd', 'schema.sql', 'CREATE TABLE users (id INT PRIMARY KEY);\nCREATE TABLE items (owner INT REFERENCES users(id));'],
    ['erd', 'schema.prisma', 'model User {\n id Int @id\n items Item[]\n}\nmodel Item {\n owner Int\n user User @relation(fields: [owner], references: [id])\n}'],
  ]) {
    t.diagnostic(file);
    const { compile } = await proposal(t, type, file, { [file]: text });
    const { candidate } = await compile({});
    if (type === 'class') {
      assert.equal(candidate.types[0].attributes[0].name, 'id');
      assert.equal(candidate.types.at(-1).methods[0].name.toLowerCase(), 'get');
      if (!file.endsWith('.go')) assert.equal(candidate.relationships[0].kind, 'inheritance');
    } else {
      assert.equal(candidate.entities[1].attributes.at(-1).references, 'N1.id');
      assert.equal(candidate.relationships[0].to, 'N1');
    }
  }
});

test('draft patch delivers the exact scoped files through showcase finalize', { skip: !process.env.ARCHIFY_CHROME }, async t => {
  const { buildPatch } = await proposal(t, 'tree', 'Show src', { 'src/a.py': 'pass', 'src/b.py': 'pass' }, '--scope', 'src');
  const result = await buildPatch({});
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const candidate = JSON.parse(fs.readFileSync(path.join(path.dirname(result.ledger), 'candidate.json')));
  assert.deepEqual(candidate.nodes.map(n => n.label), ['src', 'a.py', 'b.py']);
  assert.equal(candidate.meta.quality_profile, 'showcase');
});

test('draft accepts a brief file and a sourced addition but rejects unwitnessed members and stale HEAD', async t => {
  const { cwd, root, git, invoke } = project(t, { 'app.py': 'class Account:\n    def close(self): pass\n' });
  fs.writeFileSync(path.join(cwd, 'brief.md'), 'Show Account in app.py');
  const pack = await invoke('draft', 'class', '--repo-root', root, '--brief', 'brief.md', '--terms', 'close');
  assert.equal(pack.candidate.nodes[0].label, 'Account');
  const { compilePatch } = await import('../archify/bin/investigation/patch.mjs');
  const session = JSON.parse(fs.readFileSync(pack.session));
  const add = [{ id: 'N8', label: 'Store', kind: 'class', methods: [{ name: 'invented' }], evidence: ['app.py:1-2'] }];
  await assert.rejects(compilePatch(session, { add }), /invented/);
  const patch = { change: [{ id: 'N1', sublabel: 'Close account', evidence: ['app.py:1-2'], symbols: ['close'] }] };
  assert.equal((await compilePatch(session, patch)).candidate.types[0].methods[0].name, 'close');
  session.evidence.at(-1).text = 'dirty';
  await assert.rejects(compilePatch(session, patch), /changed/);
  git('commit', '--allow-empty', '-qm', 'new revision');
  fs.writeFileSync(path.join(cwd, 'patch.json'), '{}');
  const stale = await invoke('build', '--session', pack.session, '--patch', 'patch.json');
  assert.match(stale.diagnostics[0].message, /HEAD/);
});

test('implicit Django keys and dependent links need confirmation while explicit models survive', async t => {
  const { pack, compile } = await proposal(t, 'erd', 'Show models.py', {
    'models.py': 'class Owner(models.Model):\n id = models.AutoField(primary_key=True)\nclass Base(models.Model):\n owner = models.ForeignKey(Owner, on_delete=models.CASCADE)\n class Meta:\n  abstract = True\nclass Item(Base):\n tags = models.ManyToManyField(Owner)\n class Meta:\n  ordering = ["owner"]',
  });
  assert.ok(pack.coverageGaps.some(g => g.includes('models.py:7') && g.includes('implicit')));
  const { nodes, facts } = pack.candidate;
  assert.deepEqual(nodes.map(n => n.label), ['Owner', 'Item']);
  await assert.rejects(compile({}), /coverage/);
  const gap = pack.coverageGaps[0];
  await assert.rejects(compile({ gaps: [{ gap, reason: '  ' }] }), /reason/);
  await assert.rejects(compile({ gaps: [{ gap, items: ['N1'] }] }), /confirmed/);
  const scoped = await compile({ gaps: [{ gap, reason: 'Only Owner is in scope' }] });
  assert.deepEqual(scoped.candidate.entities.map(e => e.label), ['Owner']);
  const accept = [nodes[1], ...facts].map(({ id, evidence }) => ({ id, evidence }));
  const { candidate } = await compile({ accept, gaps: [{ gap, items: [nodes[1].id] }] });
  assert.equal(candidate.entities[1].attributes[0].key, 'pk');
  assert.equal(candidate.entities[1].attributes[1].references, 'N1.id');
  assert.ok(candidate.relationships.some(r => r.fromCardinality === 'many' && r.toCardinality === 'many'));
});

test('mixed class inventories keep tagged Go declarations and report unsupported members', async t => {
  const { pack, compile } = await proposal(t, 'class', 'classes', {
    'types.go': 'package app\n/* type Fake struct {} */\ntype (\n User struct {\n  Name string `json:"name"`\n  Embedded\n }\n Reader interface { Read() int }\n)\n',
    'other.py': 'class Price(External):\n cost: int',
    'app.ts': 'class Customer {}',
  });
  const gaps = pack.coverageGaps.map(gap => ({ gap, reason: 'Only locally declared members and bases requested' }));
  await assert.rejects(compile({ gaps: gaps.slice(1) }), /coverage/);
  await assert.rejects(compile({ gaps: [...gaps, gaps[0]] }), /coverage/);
  const { candidate } = await compile({ gaps });
  assert.deepEqual(candidate.types.map(n => n.label).sort(), ['Customer', 'Price', 'Reader', 'User']);
  assert.equal(candidate.types.find(n => n.label === 'User').attributes[0].type, 'string');
  assert.ok(pack.coverageGaps.some(g => g.includes('types.go:6')));
  assert.ok(pack.coverageGaps.some(g => g.includes('other.py:1')));
});

test('SQL comments and ALTER preserve independent tables and flag changed declarations', async t => {
  const { pack, compile } = await proposal(t, 'erd', 'schema', {
    'schema.sql': '-- CREATE TABLE fake(id INT);\nCREATE TABLE items (id INT PRIMARY KEY);\nALTER TABLE items ADD cost INT;\nCREATE TABLE users (id INT PRIMARY KEY);',
    'other.prisma': 'model Tag {\n id Int @id\n}',
  });
  assert.ok(pack.coverageGaps.some(g => g.includes('schema.sql:3')));
  assert.equal(pack.candidate.nodes.find(n => n.label === 'items').unverified, true);
  await assert.rejects(compile({}), /coverage/);
  const gap = pack.coverageGaps[0];
  const scoped = await compile({ gaps: [{ gap, reason: 'Exclude items and its migrations' }] });
  assert.deepEqual(scoped.candidate.entities.map(e => e.label).sort(), ['Tag', 'users']);
  const add = [{ id: 'N90', label: 'items', attributes: [{ name: 'cost' }], evidence: ['schema.sql:2-3'] }];
  const gaps = [{ gap, items: ['N90'] }];
  await assert.rejects(compile({ add: [{ id: 'N90', label: 'unrelated', evidence: ['schema.sql:4-4'] }], gaps }), /Cite the source/);
  const resolved = await compile({ add, gaps });
  assert.ok(resolved.candidate.entities.some(e => e.label === 'items'));
});

test('delivered caller sources reach a distant static call site', async t => {
  const { pack, compile } = await legacyProposal(t, 'architecture', 'startJob in job.py', {
    'job.py': 'def startJob():\n' + '    # wait\n'.repeat(48) + '    return persist()\n\ndef persist(): return True',
  });
  const call = pack.candidate.facts.find(f => f.label === 'calls persist');
  const { candidate } = await compile({ coverage: { Q1: [call.id] } });
  const caller = candidate.components.find(n => n.id === call.from);
  assert.ok(caller.sources.some(s => s.line <= 50 && s.end_line >= 50));
});

test('large packs fold only identified evidence text and preserve every edit and citation', async () => {
  const { pack } = await import('../archify/bin/investigation/draft.mjs');
  const facts = [{ id: 'F1', label: '文'.repeat(7000), evidence: ['E1'] }];
  const coverage = [{ id: 'Q1', candidates: ['F1'] }];
  const evidence = Array.from({ length: 10 }, (_, i) =>
    ({ id: 'E' + (i + 1), path: 'src.go', line: i + 1, end_line: i + 1, text: 'x'.repeat(6000) }));
  const result = pack({ type: 'workflow', question: 'flow', candidate: { facts, nodes: [] }, coverage, evidence }, 'session');
  assert.deepEqual(result.candidate.facts, facts);
  assert.deepEqual(result.patch.coverage.Q1, ['F1']);
  assert.deepEqual(result.coverage, coverage);
  assert.ok(result.folded.evidenceText.length);
  assert.deepEqual(result.evidence, evidence.map(({ text, ...ref }) =>
    result.folded.evidenceText.includes(ref.id) ? ref : { ...ref, text }));
});

test('large Go sources resolve across a whole package and show numbered function context', async t => {
  const files = Object.fromEntries(Array.from({ length: 42 }, (_, i) => ['pkg/a' + i + '.go', 'package pkg']));
  const { pack } = await proposal(t, 'architecture', 'pkg/server.go Process', {
    ...files, 'go.mod': 'module example.org/shop\ngo 1.20\n',
    'pkg/server.go': 'package pkg\n//' + 'x'.repeat(400000) + '\nfunc Process(r Ready) int {\n' +
      '  // padding\n'.repeat(65) + '  if r.ready() {\n    return 1\n  }\n  return 0\n}\n',
    'pkg/types.pb.go': 'package pkg\ntype Ready struct{}\n',
    'pkg/z.go': 'package pkg\nfunc (r Ready) ready() bool {\n  return true\n}\n',
  });
  const method = pack.dossier.completeness.find(c => c.symbol.endsWith('ready'));
  assert.equal(method.included, 1);
  const [caller, target] = [method.callers[0], method.definition].map(id => pack.evidence.find(e => e.id === id));
  assert.match(caller.text, /3: func Process.*omitted 4-68.*69: +if r\.ready.*72: +return 0/s);
  assert.equal(target.text, 'func (r Ready) ready() bool {\n  return true\n}');
});

test('patch accepts prose but verifies literal symbols and cached source against HEAD', async t => {
  const { pack, session, compile } = await legacyProposal(t, 'architecture', 'order');
  const call = pack.candidate.facts.find(f => f.label === 'calls save');
  const edit = label => compile({ coverage: { Q1: [call.id] }, change: [{ id: call.id, evidence: call.evidence, label }] });
  await edit('GraphQL PostgreSQL JetStream OpenTelemetry gRPC WebSocket');
  await assert.rejects(edit('`madeUpMethod`'), /madeUpMethod/);
  session.evidence.find(e => e.id === call.evidence[0]).text += ' madeUpMethod';
  await assert.rejects(edit('`madeUpMethod`'), /changed/);
});

test('graph defaults follow transitions, compress layers and reserve space for notes without losing self calls', async () => {
  const { dataStages, transitionPath, sequenceMessages } = await import('../archify/bin/investigation/graph-defaults.mjs');
  const nodes = ['other', 'end', 'start', 'a', 'b', 'c', 'd', 'e'].map(id => ({ id, label: id, type: id === 'start' ? 'start' : 'active' }));
  const path = ['start', 'a', 'b', 'c', 'd', 'e', 'end'];
  const edges = path.slice(1).map((to, i) => ({ from: path[i], to, label: 'step' }));
  const branch = { from: 'start', to: 'other', label: 'exit' };
  assert.deepEqual(transitionPath(nodes, [branch, ...edges, { from: 'c', to: 'a' }]), path);
  const flow = dataStages(nodes, [branch, ...edges], 'en');
  assert.equal(flow.stages.length, 5);
  const stage = id => flow.nodes.find(n => n.id === id).stage;
  assert.equal(stage('a'), stage('other'));
  assert.ok(edges.every(e => stage(e.from) <= stage(e.to)));
  const self = { from: 'a', to: 'a', label: 'retry' };
  const messages = sequenceMessages(nodes, [{ ...edges[0], note: '说明'.repeat(60) }, edges[1], self]);
  assert.ok(messages[1].y - messages[0].y > messages[2].y - messages[1].y);
  assert.ok(messages[2].y - messages[1].y >= 28);
  assert.equal(messages[2].to, messages[2].from);
});

test('source size exclusions retain the exact Git path', async () => {
  const { readSources } = await import('../archify/bin/investigation/snapshot.mjs');
  const session = { coverageGaps: [] };
  const files = [{ path: 'pkg/huge.go', size: 17 * 1024 * 1024 }];
  assert.equal(readSources(session, files, 'huge').scanned, 0);
  assert.match(session.coverageGaps[0], /pkg\/huge\.go.*size/);
});

test('repository index reuses committed trees, keeps both call directions and separates Go implementations', async t => {
  const { cwd, root, git } = project(t, {
    'go.mod': 'module example.org/shop\ngo 1.20\n',
    'api.go': 'package shop\ntype Store interface { Save() }\ntype SQL struct{}\nfunc (SQL) Save() {}\nfunc Submit(s Store) { s.Save() }\n',
    'topics.py': 'def publish():\n    subscribe("orders.created")\n',
  });
  const { repositoryIndex } = await import('../archify/bin/investigation/repository-index.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const dir = path.join(cwd, 'cache');
  const first = identity(root);
  const index = await repositoryIndex(first, dir);
  assert.equal(first.search.hit, false);
  const caller = index.docs.findIndex(d => d.name === 'Submit');
  const target = index.docs[index.docs[caller].calls[0][0]];
  assert.deepEqual(target.callers, [[caller, 5]]);
  assert.equal(index.docs[target.implementations[0]].line, 4);
  assert.ok(index.sites.some(site => site.includes('orders.created')));
  git('commit', '--allow-empty', '-qm', 'same tree');
  const second = identity(root);
  await repositoryIndex(second, dir);
  assert.equal(second.search.hit, true);
  fs.writeFileSync(path.join(root, 'api.go'), 'package shop\nfunc Other() {}');
  git('commit', '-am', 'different tree', '-q');
  const third = identity(root);
  const changed = await repositoryIndex(third, dir);
  assert.equal(third.search.hit, false);
  assert.ok(!changed.docs.some(d => d.name === 'Submit'));
  const unsafe = path.join(root, 'index');
  await repositoryIndex(third, unsafe);
  assert.equal(fs.existsSync(unsafe), false);
});

test('batched expansion returns only unseen committed lines and preserves both sets of IDs', async t => {
  const { pack, invoke, root, git } = await proposal(t, 'architecture', 'order calls save and inspect auditTrail', {
    'audit.ts': 'export function auditTrail() {\n' + '  // committed detail\n'.repeat(65) + '  return true;\n}\n',
  });
  const order = pack.dossier.completeness.find(item => item.symbol === 'save');
  assert.equal(order.staticSites, 1);
  assert.equal(order.callers.length, 1);
  const original = fs.readFileSync(pack.evidenceFile, 'utf8');
  assert.match(original, /1\/1 indexed call sites shown/);
  assert.match(original, /… omitted 2-66/);
  fs.writeFileSync(path.join(root, 'audit.ts'), 'dirty');
  const expand = session => invoke('draft', '--session', session, '--expand', 'auditTrail', 'audit.ts:3-8', 'save');
  const delta = await expand(pack.session);
  assert.equal(delta.added.length, 1);
  const session = JSON.parse(fs.readFileSync(delta.session));
  const row = session.evidence.at(-1);
  assert.deepEqual([row.id, row.line, row.end_line], [delta.added[0], 2, 66]);
  const after = fs.readFileSync(delta.evidenceFile, 'utf8');
  assert.ok(after.startsWith(original));
  assert.match(after.slice(original.length), /audit.ts:2-66[\s\S]*66: +\/\/ committed detail/);
  assert.equal((await expand(pack.session)).ok, false);
  assert.deepEqual((await expand(delta.session)).added, []);
  assert.equal(fs.readFileSync(delta.evidenceFile, 'utf8'), after);
  fs.appendFileSync(delta.evidenceFile, 'changed');
  assert.equal((await expand(delta.session)).ok, false);
  git('commit', '-qam', 'second');
  assert.equal((await expand(delta.session)).ok, false);
});

test('workflow static coverage distinguishes operations from paths, topics and status values', async t => {
  const { pack } = await proposal(t, 'workflow', 'How are orders handled?', {
    'api/orders.ts': [
      'const path = resolve("orders");',
      'if (topic === "dispatch") send();',
      '// subscribe("unused", onOrder);',
      'const help = "See the delivery route. Use \'dispatch\' below.";',
      'pi.registerTool(orderTool);',
      'const tag = "other"; subscribe("orders.created", onOrder);',
      'db.exec("UPDATE orders SET status = \'active\'");',
      'const name = path.join("orders", "active");',
    ].join('\n'),
  }, '--scope', 'api');
  const book = fs.readFileSync(pack.evidenceFile, 'utf8');
  assert.match(book, /if \(topic === "dispatch"\)/);
  assert.match(book, /- Text match registerTool in E\d+ line 5/);
  assert.match(book, /- registration orders\.created in E\d+ line 6 \(pattern only\)/);
  assert.match(book, /- Text match db\.exec in E\d+ line 7/);
  assert.match(book, /- storage orders in E\d+ line 7/);
  assert.doesNotMatch(book, /^- (?:storage|registration) .* line [1-4]\b/m);
});

test('dossier follows four callees and two callers across unmentioned symbols and scopes all evidence', async t => {
  const { pack, invoke } = await proposal(t, 'workflow', 'invoiceSubmit, orders.created', {
    'billing/handlers.ts': [
      'function owner() { return caller(); }',
      'function caller() { return invoiceSubmit(); }',
      'function invoiceSubmit() { return stepA(); }',
      'function stepA() { return stepB(); }',
      'function stepB() { return stepC(); }',
      'function stepC() { return stepD(); }',
      'function stepD() { return process.env.ENABLED && db.write(); }',
      'subscribe("orders.created", owner);',
      ...Array.from({ length: 80 }, (_, i) => 'function unrelated' + i + '() {}'),
    ].join('\n'),
    'elsewhere/unrelated.ts': 'function invoiceSubmit() {}',
  }, '--scope', 'billing');
  assert.ok(pack.evidence.every(e => e.path === 'billing/handlers.ts'));
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) assert.ok(pack.evidence.some(e => e.line <= n && e.end_line >= n && e.text), String(n));
  assert.ok(pack.dossier.clauses.Q1.length && pack.dossier.clauses.Q2.length);
  assert.ok(pack.dossier.sites.some(s => s.line === 8 && s.literal === 'orders.created'));
  assert.ok(pack.unresolved.some(s => s.at === 'billing/handlers.ts:7-7'));
  const outside = await invoke('draft', '--session', pack.session, '--expand', 'main.ts:2-4');
  assert.equal(outside.ok, false);
});

test('folded class evidence requests the named method without losing inventory rows or gaps', async () => {
  const { pack } = await import('../archify/bin/investigation/draft.mjs');
  const text = 'class Widget:\n' + '    expensive = True\n'.repeat(3000) + '    def rate(self):\n        return 10';
  const evidence = [{ id: 'E1', path: 'widgets.py', line: 1, end_line: 3003, text }];
  const candidate = { nodes: [{ id: 'N1', evidence: ['E1'], label: 'Widget' }], facts: [] };
  const output = pack({ type: 'class', question: 'Widget rate', evidence, candidate, extraction: {},
    coverageGaps: ['widgets.py:1 incomplete'], coverage: [{ id: 'Q1', requiredItems: ['N1'] }] }, 'session');
  assert.equal(output.unresolved[0].expand, 'widgets.py:3002-3003');
  assert.equal(output.coverageGaps.length, 1);
  assert.deepEqual(output.candidate, candidate);
  assert.ok(Buffer.byteLength(JSON.stringify(output)) < 48000);
});

test('translated clause terms retrieve identifiers and header phrases, explicit entries seed both sides of calls', async t => {
  const { pack, invoke, root } = await proposal(t, 'workflow', '领导权转移，去重', {
    'cluster.ts': [
      'function transferLeadership() { return elect(); }',
      'function dedup() { return headers["Nats-Msg-Id"]; }',
      'function elect() { return persist(); }',
      'function persist() { return commit(); }',
      ...Array.from({ length: 90 }, (_, i) => 'function noise' + i + '() {}'),
    ].join('\n'),
  }, '--terms', 'Q1:transferLeadership,leader election;Q2:Nats-Msg-Id', '--entry', 'elect', 'store.ts');
  const lines = key => pack.dossier.clauses[key].map(id => pack.evidence.find(e => e.id === id).text);
  assert.ok(lines('Q1').some(line => line.includes('function transferLeadership')));
  assert.ok(lines('Q2').some(line => line.includes('Nats-Msg-Id')));
  assert.ok(!lines('Q2').some(line => line.includes('transferLeadership')));
  assert.ok(pack.evidence.some(e => e.path === 'store.ts'));
  assert.ok(pack.evidence.some(e => e.text.includes('function persist')));
  assert.deepEqual(pack.coverage.map(q => q.text), ['领导权转移', '去重']);
  for (const args of [['--entry', 'unknown'], ['--terms', 'Q3:oops']]) {
    const result = await invoke('draft', 'workflow', '--repo-root', root, '--brief', '请求', ...args);
    assert.equal(result.ok, false);
  }
});

test('architecture breadth maps subsystem imports and cites process, registration and storage wiring', async t => {
  const { pack } = await proposal(t, 'architecture', 'checkout server storage queue', {
    'api/server.ts': [
      "import { write } from '../storage/db';",
      'export function checkout() { return write(); }',
      'registerHandler(checkout);',
      'server.listen(8000);',
      'queue.publish("orders");',
    ].join('\n'),
    'storage/db.ts': 'export function write() { return redis.set("order", 1); }',
  });
  const { subsystems, dependencies, wiring } = pack.dossier.architecture;
  assert.ok(subsystems.some(s => s.name === 'api' && s.entry.includes('api/server.ts')));
  const edge = dependencies.find(e => e.from === 'api' && e.to === 'storage');
  assert.match(pack.evidence.find(e => e.id === edge.evidence).text, /import .*write/);
  for (const [kind, pattern] of [['startup', /listen/], ['registration', /registerHandler/], ['store', /redis/], ['queue', /publish/]]) {
    const site = wiring.find(s => s.kind === kind);
    assert.match(pack.evidence.find(e => e.id === site.evidence).text, pattern);
  }
});

test('architecture book cites scoped launch, conditional wiring and deployment from pinned sources', async t => {
  const { root, invoke } = project(t, {
    'app/cmd/main.go': 'package main\nfunc main() { StartServer() }',
    'app/addon.go': '//go:build enterprise\npackage app\nfunc init() { RegisterPlugin(enterprise.New) }',
    'app/hub.go': 'package app\nfunc deliver() {\n local.Publish(msg)\n if cluster != nil { cluster.Broadcast(msg) }\n}',
    'app/registry.go': 'package app\nfunc load() {\n if pluginFactory == nil { return }\n pluginFactory()\n}',
    'app/config/initializers/jobs.rb': "Rails.application.config.after_initialize do\n  start_worker if ENV.fetch('JOBS', 'off') == 'on'\nend",
    'app/settings.py': "if DEBUG and CLUSTER:\n    raise ValueError('incompatible settings')",
    'app/Store.java': 'class Store {\n @Bean\n Redis connect() { return new Redis(host); }\n}',
    'app/server.ts': 'const port = process.env.PORT ?? 8080;\nserver.listen(port);',
    'app/Procfile': 'web: bundle exec puma\nworker: bundle exec sidekiq',
    'app/web.service': '[Service]\nExecStart=/bin/web',
    'app/docker-compose.yml': 'services:\n  cache:\n    image: redis',
    'app/charts/web/templates/deployment.yaml': 'kind: Deployment\nspec:\n  replicas: 3',
    'app/nginx.conf': 'location /live {\n proxy_pass http://hub;\n proxy_buffering off;\n}',
    'other/Procfile': 'worker: out-of-scope',
    'app/vendor/nginx.conf': 'proxy_pass http://vendored;',
  });
  fs.writeFileSync(path.join(root, 'app/Procfile'), 'worker: dirty');
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--scope', 'app', '--brief', 'service assembly');
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /## Assembly and deployment[\s\S]+Reverse proxy 1\/1 E\d+/);
  for (const text of ['StartServer()', '//go:build enterprise', 'RegisterPlugin(', 'pluginFactory == nil',
    'after_initialize', "ENV.fetch('JOBS', 'off')", 'incompatible settings', 'new Redis(host)', 'process.env.PORT ?? 8080',
    'worker: bundle exec sidekiq', 'ExecStart=/bin/web', 'image: redis', 'replicas: 3', 'proxy_buffering off']) {
    assert.ok(book.includes(text), text);
  }
  assert.match(book, /3:  local\.Publish\(msg\)\n4:  if cluster != nil .*cluster\.Broadcast/);
  assert.doesNotMatch(book, /out-of-scope|vendored|dirty/);
  assert.equal((await invoke('draft', '--session', result.session, '--expand', 'app/Procfile:1-2')).ok, true);
});

test('state follow-ups distinguish guards in another file from already displayed writes', async () => {
  const { followups } = await import('../archify/bin/investigation/followups.mjs');
  const paths = ['start', 'stop', 'out'].map(oid => ({ path: oid + '.ts', oid }));
  const docs = [{ file: 0, name: 'setState' }];
  const citations = new Map([[0, { text: 'setState(ORDER_STATE_OPEN)' }]]);
  const blobs = new Map(paths.map(p => [p.oid, { content: 'if (done) {\n  setState(ORDER_STATE_CLOSED);\n}' }]));
  const leads = followups({ type: 'lifecycle' }, { paths, docs }, { allowed: [true, true, false] },
    citations, blobs, new Map([[0, new Set([1, 2, 3])]]));
  assert.deepEqual(leads.map(l => l.expand), ['stop.ts:1-3']);
});

test('dataflow follows indirect builder calls into their definitions without confirming the target', async () => {
  const { followups } = await import('../archify/bin/investigation/followups.mjs');
  const paths = [{ path: 'store.py', oid: 'src' }];
  const docs = [{ file: 0, name: 'save' }, { file: 0, name: 'encode', line: 3, end: 4 }];
  const citations = new Map([[0, { text: 'def save(self):\n    self.adapter.encode()' }]]);
  const blobs = new Map([['src', { content: 'def save(self):\n    self.adapter.encode()\ndef encode(self):\n    return self.raw' }]]);
  const leads = followups({ type: 'dataflow' }, { paths, docs }, { allowed: [true], scores: [0, 0], terms: new Set() },
    citations, blobs, new Map([[0, new Set([1, 2])]]));
  assert.deepEqual(leads.map(l => l.expand), ['store.py:3-4']);
  assert.equal(citations.size, 1);
});

test('sequence follows a cross-process client through the matching registration and downstream return without resolving lexical links', async t => {
  const { pack } = await proposal(t, 'sequence', 'checkout request', {
    'consumer.ts': 'export function checkout() { return client.post("/v1/purchase", cart); }',
    'api.ts': 'router.post("/v1/purchase", accept);\nfunction accept() { return persistCart(); }\nfunction persistCart() { return db.commit(); }',
    'noise.ts': Array.from({ length: 110 }, (_, i) => 'function unused' + i + '() {}').join('\n'),
  }, '--entry', 'checkout');
  const byId = id => pack.evidence.find(e => e.id === id);
  const client = pack.dossier.handoffs.find(row => row.kind === 'client');
  const route = pack.dossier.handoffs.find(row => row.kind === 'route');
  assert.ok(client.unverified && route.unverified);
  assert.equal(client.to, route.from);
  assert.match(byId(client.from).text, /client.post/);
  assert.match(byId(route.from).text, /router.post/);
  assert.match(byId(route.to).text, /return persistCart/);
  assert.ok(pack.evidence.some(e => e.text.includes('return db.commit')));
  assert.equal(pack.candidate, undefined);
});

test('a concentrated query retains a second clause beside a large family of related declarations', async t => {
  const { pack } = await proposal(t, 'workflow', '订单入库，通知失败', {
    'ledger.ts': Array.from({ length: 125 }, (_, i) => 'function writeInvoice' + i + '() { return writeInvoice(); }').join('\n'),
    'notifications.ts': 'function rejectReceipt() { return reportError(); }',
  }, '--terms', 'Q1:writeInvoice;Q2:rejectReceipt');
  assert.ok(pack.dossier.clauses.Q1.length > 0);
  assert.ok(pack.evidence.some(e => pack.dossier.clauses.Q2.includes(e.id) && e.text.includes('rejectReceipt')));
  assert.ok(Buffer.byteLength(JSON.stringify(pack)) < 48000);
});

test('coarse search reaches rare identifiers after 5000 paths and caches refinements by query', async t => {
  const { root, cwd, git } = project(t, { 'z-last.py': 'def redeemVoucher(): return 1', 'y-last.py': 'def cancelVoucher(): return 2' });
  const oid = git('rev-parse', 'HEAD:main.ts').toString().trim();
  const rows = Array.from({ length: 5001 }, (_, i) => '100644 ' + oid + '\ta/' + i + '.txt\n');
  execFileSync('git', ['update-index', '--index-info'], { cwd: root, input: rows.join('') });
  git('commit', '-qm', 'wide tree');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { repositoryIndex } = await import('../archify/bin/investigation/repository-index.mjs');
  for (const [term, hit] of [['redeemVoucher', false], ['cancelVoucher', false], ['redeemVoucher', true]]) {
    const session = { ...identity(root), question: '积分', terms: [term] };
    const index = await repositoryIndex(session, path.join(cwd, 'index'));
    assert.equal(session.search.hit, hit);
    assert.ok(session.search.scanned > 5000 && session.search.refined < 5000);
    assert.ok(index.docs.some(d => d.name === term));
  }
  const { expandEvidence } = await import('../archify/bin/investigation/expand.mjs');
  const session = { ...identity(root), scope: '.', evidence: [], terms: ['redeemVoucher'], search: { refined: 1200, scanned: 5005 } };
  const extra = await expandEvidence(session, '', ['cancelVoucher']);
  assert.ok(extra.evidence.some(e => e.text.includes('def cancelVoucher')));
});

test('a Chinese architecture sentence finds a late module even after another diagram warmed the coarse index', async t => {
  const source = 'z/collaboration.rs';
  const { root, cwd, git } = project(t, { [source]: 'pub fn merge(edit: Edit) { replica.apply(edit); }' });
  const oid = git('rev-parse', 'HEAD:main.ts').toString().trim();
  const rows = Array.from({ length: 5001 }, (_, i) => '100644 ' + oid + '\ta/' + i + '.txt\n');
  execFileSync('git', ['update-index', '--index-info'], { cwd: root, input: rows.join('') });
  git('commit', '-qm', 'wide tree');
  fs.writeFileSync(path.join(root, source), 'dirty');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { repositoryIndex } = await import('../archify/bin/investigation/repository-index.mjs');
  const { search } = await import('../archify/bin/investigation/search.mjs');
  const request = { ...identity(root), scope: '.', question: '请画出多人同时编辑的架构', terms: [], entry: [] };
  const dir = path.join(cwd, 'index');
  await repositoryIndex({ ...request, type: 'workflow' }, dir);
  const session = { ...request, type: 'architecture' };
  const index = await repositoryIndex(session, dir);
  const result = search(index, session);
  assert.ok(result.ranked.some(id => index.paths[index.docs[id].file].path === source));
});

test('a sentence about a domain object reaches its controller and client without an entry symbol', async t => {
  const noise = Object.fromEntries(Array.from({ length: 130 }, (_, i) =>
    ['assets/Order' + i + '.java', 'class Order' + i + ' { String caption; }']));
  const { root, invoke } = project(t, {
    ...noise,
    'billing/OrderDetails.java': 'record OrderDetails(int id) {}',
    'billing/InvoiceController.java': 'class InvoiceController { LedgerClient client; OrderDetails show() { return client.fetch(); } }',
    'billing/LedgerClient.java': 'class LedgerClient { Object fetch() { return transport.read(); } }',
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--brief', 'Show the services behind order details.');
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /return client\.fetch\(\)/);
  assert.match(book, /return transport\.read\(\)/);
});

test('a rare module name reaches the client behind a controller and respects the pinned scope', async t => {
  const noise = Object.fromEntries(Array.from({ length: 105 }, (_, i) =>
    ['app/tables/Column' + i + '.java', 'class Column' + i + ' {}']));
  const { root, invoke } = project(t, {
    ...noise,
    'app/Rebates.java': 'record Rebates(int balance) {}',
    'app/LedgerController.java': 'class LedgerController { CreditClient credit; Rebates calculate() { return credit.issue(); } }',
    'app/CreditClient.java': 'class CreditClient { int issue() { return rpc.post(amount); } }',
    'legacy/CreditClient.java': 'class CreditClient { int issue() { return retired(); } }',
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--scope', 'app',
    '--brief', 'How does the rebates module work?');
  const markdown = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(markdown, /return credit\.issue\(\)/);
  assert.match(markdown, /return rpc\.post\(amount\)/);
  assert.doesNotMatch(markdown, /retired\(\)/);
});

test('a service overview connects a client to an unnamed package and a multi-service deployment', async t => {
  const { root, invoke } = project(t, {
    ...Object.fromEntries(Array.from({ length: 110 }, (_, i) =>
      ['ui/Component' + i + '.ts', 'export function view() { return server.render(service, client); }'])),
    'api/transfer.ts': 'export function transfer() { return invoiceClient.sendBatch(); }',
    'client/invoice/README.md': '# Billing\n\nBatch jobs use a connection pool.\nTimeouts are retried.',
    'compose.local.yml': 'services:\n  db:\n    image: sandbox\n' + '# local\n'.repeat(200),
    'compose.release.yml': 'services:\n  gateway:\n    image: edge\n  worker:\n    image: batch-runner',
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root,
    '--brief', '请画出各个服务如何通信和部署的架构图。');
  const markdown = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(markdown, /invoiceClient\.sendBatch\(\)/);
  assert.match(markdown, /Batch jobs use a connection pool/);
  assert.match(markdown, /image: batch-runner/);
});

test('architecture facets cite the matched line and offer a working range for an unshown proxy', async t => {
  const source = [
    'var builder = WebApplication.CreateBuilder(args);',
    'builder.Services.AddScoped<IOrders, Orders>();',
    'builder.Services.AddHostedService<Consumer>();',
    'var app = builder.Build();',
    'app.MapPost("/order", async () => {',
    '  await billingClient.SendAsync(invoice);',
    '  ordersRepository.Save(order);',
    '  jobs.Enqueue(receipt);',
    '});',
    'app.Run();',
  ];
  const { root, invoke } = project(t, {
    'app/help.txt': 'Reference material\n'.repeat(3000),
    'app/OrderController.cs': source.join('\n'),
    'app/ops/nginx.conf': 'location / {\n  proxy_pass http://gateway;\n}',
    'app/Dockerfile': 'RUN --mount=type=cache,target=/work build',
    'app/Result.java': 'import reactor.core.publisher.Mono;',
    'other/nginx.conf': 'proxy_pass http://unrelated;',
  });
  fs.writeFileSync(path.join(root, 'app/ops/nginx.conf'), 'proxy_pass http://dirty;');
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--scope', 'app', '--brief', '请画出订单处理架构。');
  const read = () => fs.readFileSync(result.evidenceFile, 'utf8');
  const markdown = read();
  for (const [role, line] of [['Route mounts', 5], ['Outbound clients', 6], ['Storage drivers', 7], ['Work queues', 8]]) {
    const row = markdown.split('\n').find(s => s.startsWith('| ' + role + ' '));
    const id = /\b(E\d+):(\d+)/.exec(row);
    assert.ok(id, role);
    assert.equal(+id[2], line);
    const block = markdown.split('### ' + id[1] + ' ')[1].split('\n```\n')[0];
    assert.ok(block.includes(line + ': ' + source[line - 1]), role);
  }
  assert.match(markdown, /Cluster messaging 0\/0 .*Gap/);
  assert.doesNotMatch(markdown, /proxy_pass|unrelated|dirty/);
  const target = /Reverse proxy 0\/1 .*Gap.*--expand '([^']+)'/.exec(markdown)?.[1];
  assert.equal(target, 'app/ops/nginx.conf:1-3');
  const extra = await invoke('draft', '--session', result.session, '--expand', target);
  assert.equal(extra.ok, true);
  assert.match(read().slice(markdown.length), /2:   proxy_pass http:\/\/gateway;/);
  assert.doesNotMatch(read(), /unrelated|dirty/);
});

test('the architecture reading budget includes printed line numbers and multilingual notes without hiding citable blocks', async t => {
  const { draft } = await import('../archify/bin/investigation/draft.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { book, evidenceView } = await import('../archify/bin/investigation/evidence-book.mjs');
  const { root } = project(t, {
    'help.txt': 'Help text\n'.repeat(3000),
    'orders.ts': ['saveOrder', 'submitOrder'].map(name =>
      'export function ' + name + '() {\n' + '\n'.repeat(4800) + '  return store.save();\n}').join('\n'),
  });
  const session = await draft(identity(root), { type: 'architecture', question: '订单如何保存？' });
  for (const note of ['', '找不到入口'.repeat(5000)]) {
    session.coverageGaps = [note].filter(Boolean);
    const { markdown } = book(session, evidenceView(session));
    assert.ok(Buffer.byteLength(markdown) <= 60000, Buffer.byteLength(markdown));
    const ids = [...markdown.matchAll(/^### (E\d+) /gm)].map(m => m[1]);
    assert.match(markdown, /\d+: export function saveOrder\(\)/);
    assert.match(markdown, /\d+: export function submitOrder\(\)/);
    assert.deepEqual(new Set(ids), new Set(session.evidence.map(e => e.id)));
  }
});

test('a generic global hint keeps the Chinese subject and respects an excluded topic', async t => {
  const { root, invoke } = project(t, {
    'help.txt': 'The service accepts requests.\n'.repeat(3000),
    'payments/Receipt.cs': 'class Receipt { void Record() { ledger.credit(); } }',
    'upload/Transfer.cs': 'class Transfer { void Store() { files.persist(); } }',
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root,
    '--brief', '请画出支付流程，无需展开上传与部署。', '--terms', 'service');
  const markdown = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(markdown, /ledger\.credit\(\)/);
  assert.doesNotMatch(markdown, /files\.persist\(\)/);
});

test('a focused request shows a call from another module even when the subject fills the primary budget', async t => {
  const caller = 'app/inbox.ts';
  const { root, invoke } = project(t, {
    'app/payment.ts': [
      'export function acceptPayment(amount: number) {',
      '  if (amount > 0) return bank.credit(amount);',
      '  throw Error("amount");',
      '}',
      ...Array.from({ length: 100 }, (_, i) => 'export function payment' + i + '() { return bank.lookup(' + i + '); }'),
    ].join('\n'),
    [caller]: "import { acceptPayment } from './payment';\nexport function receive() {\n  return acceptPayment(invoice.total);\n}",
    'old/inbox.ts': "import { acceptPayment } from '../app/payment';\nexport function retry() { return acceptPayment(retired); }",
  });
  fs.writeFileSync(path.join(root, caller), 'dirty');
  const result = await invoke('draft', 'architecture', '--repo-root', root,
    '--scope', 'app', '--brief', '请画出支付流程。');
  const markdown = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(markdown, /return bank\.credit\(amount\)/);
  assert.match(markdown, /3:   return acceptPayment\(invoice\.total\)/);
  assert.match(markdown, /acceptPayment \(E\d+\).*1\/1 indexed call sites shown in E\d+/);
  assert.doesNotMatch(markdown, /dirty|retired/);
});

test('paraphrased English and traditional Chinese requests select different modules in the same tree', async t => {
  const { root, invoke } = project(t, {
    'help.txt': 'Edit the page here.\n'.repeat(3000),
    'collaboration/Rooms.cs': 'class Rooms { void Join() { replica.attach(); } }',
    'orders/queue/Inbox.cs': 'class Inbox { void Receive() { ledger.append(); } }',
  });
  for (const [brief, code] of [
    ['Show how several people edit a page together.', 'replica.attach()'],
    ['請畫出訂單佇列從接收到處理的流程。', 'ledger.append()'],
  ]) {
    const result = await invoke('draft', 'architecture', '--repo-root', root, '--brief', brief);
    const markdown = fs.readFileSync(result.evidenceFile, 'utf8');
    assert.ok(markdown.includes(code), brief);
    assert.ok(markdown.includes(brief.slice(0, -1)));
  }
});

test('an overview finds storage fields and service settings while direct file requests can still inspect a test harness', async t => {
  const fields = names => ['class Options {', ...names.map(n => '    public string ' + n + ';'), '}'].join('\n');
  const { root, invoke } = project(t, {
    ...Object.fromEntries(Array.from({ length: 15 }, (_, i) => ['other' + i + '/Table.cs', 'class Table {}'])),
    'help.txt': 'Read this page first.\n'.repeat(3000),
    'ledger/storage/schema.cs': fields(['RecordKey', 'Version', 'State', 'Transaction', 'AccountId', 'Amount',
      'Currency', 'UserId', 'Period', 'Owner', 'Description', 'Comment', 'Timestamp']),
    'delivery/settings.cs': fields(['Host', 'Endpoint', 'Driver', 'Connection', 'Port', 'Topic', 'Region',
      'Subscriber', 'BatchSize', 'Deadline', 'Attempts', 'Format', 'RetryLimit']),
    'testkit/server.ts': 'export function startServer() { return createServer(sandbox); }',
  });
  const read = async brief => {
    const result = await invoke('draft', 'architecture', '--repo-root', root, '--brief', brief);
    return fs.readFileSync(result.evidenceFile, 'utf8');
  };
  const overview = await read('Give me a system architecture overview.');
  assert.match(overview, /public string RecordKey/);
  assert.match(overview, /public string Endpoint/);
  const modules = overview.split('## Subsystems and wiring')[1].split('\n## ')[0];
  assert.match(modules, /ledger\/storage\/schema\.cs/);
  assert.match(modules, /delivery\/settings\.cs/);
  assert.doesNotMatch(modules, /(?:imports ledger|imports delivery)/);
  assert.doesNotMatch(overview, /testkit\/|createServer\(sandbox\)/);
  assert.match(await read('How does testkit/server.ts work?'), /createServer\(sandbox\)/);
});

test('license trimming preserves inline code and pinned line numbers and still allows explicit header expansion', async t => {
  const { root, invoke } = project(t, {
    'help.txt': 'Notes\n'.repeat(3000),
    'payment/Invoice.java': '/*\n * Copyright Example\n */\npackage billing;\nclass Invoice { int amount; }',
    'payment/Receipt.java': '/* License */ class Receipt { int total; }',
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--brief', 'How does payment work?');
  const read = () => fs.readFileSync(result.evidenceFile, 'utf8');
  const book = read();
  assert.match(book, /4: package billing;\n5: class Invoice/);
  assert.match(book, /1: \/\* License \*\/ class Receipt/);
  assert.doesNotMatch(book, /Copyright Example|payment\/Invoice\.java:1-/);
  fs.writeFileSync(path.join(root, 'payment/Invoice.java'), 'dirty');
  await invoke('draft', '--session', result.session, '--expand', 'payment/Invoice.java:1-5');
  const delta = read().slice(book.length);
  assert.match(delta, /2:  \* Copyright Example/);
  assert.doesNotMatch(delta, /package billing|dirty/);
});

test('a large implementation leaves room for its importing API handler and request guard', async t => {
  const { root, invoke } = project(t, {
    'services/payment.ts': Array.from({ length: 90 }, (_, i) => [
      'export function processPayment' + i + '(invoice: Invoice) {',
      '  const payment = invoice.amount;',
      '  return ledger.post(payment);',
      '}',
    ].join('\n')).join('\n'),
    'api/transactions.ts': [
      "import { processPayment0 } from '../services/payment';",
      'export function requestPayment(invoice: Invoice) {',
      '  if (!invoice.approved) return reject();',
      ...Array.from({ length: 24 }, (_, i) => '  validate(invoice.items[' + i + ']);'),
      '  return processPayment0(invoice);',
      '}',
    ].join('\n'),
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--brief', 'How are payments processed?');
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /if \(!invoice\.approved\) return reject\(\)/);
  assert.match(book, /return processPayment0\(invoice\)/);
  assert.match(book, /return ledger\.post\(payment\)/);
});

test('assembly recognizes native entry points and configuration keys without treating prose as wiring', async t => {
  const { root, invoke } = project(t, {
    'app/main.cpp': [
      '// Read from the local mirror.',
      '/* register("old") */',
      'int main(int argc, char **argv) {',
      '  return serve();',
      '}',
    ].join('\n'),
    'app/appsettings.json': '{\n  "ConnectionStrings": {}\n}',
    'app/config/runtime.exs': 'config :ledger, port: System.fetch_env!("PORT")',
    'app/routes.php': "Route::get('/orders', Orders::class);",
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--scope', 'app', '--brief', 'Show the startup architecture.');
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /Process entry 1\/1 E\d+:3 /);
  assert.match(book, /Storage drivers 1\/1 E\d+:2 /);
  assert.match(book, /Environment and defaults 1\/1 E\d+:1 /);
  assert.match(book, /Route mounts 1\/1 E\d+:1 /);
  assert.match(book, /- registration \/orders in E/);
  assert.doesNotMatch(book, /- storage the |^- registration old /m);
});

test('a scope containing only deployment files can provide pinned architecture evidence', async t => {
  const { root, invoke } = project(t, {
    'ops/Procfile': 'web: run-server\nworker: listen-queue',
    'ops/worker.service': '[Service]\nExecStart=/opt/work',
    'other/Procfile': 'web: unrelated',
  });
  fs.writeFileSync(path.join(root, 'ops/Procfile'), 'web: dirty');
  const args = ['draft', 'architecture', '--repo-root', root, '--brief', '后台进程如何部署？', '--scope'];
  const result = await invoke(...args, 'ops');
  assert.equal(result.ok, true);
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /Q1 后台进程如何部署 — E\d+/);
  assert.match(book, /worker: listen-queue/);
  assert.match(book, /ExecStart=\/opt\/work/);
  assert.doesNotMatch(book, /unrelated|dirty|main\.ts/);
  assert.equal((await invoke(...args, 'missing')).ok, false);
});

test('the import cited for a subsystem dependency belongs to the requested operation', async t => {
  const { pack } = await proposal(t, 'architecture', 'Show the checkout process.', {
    'api/admin.ts': "import { reset } from '../storage/reset';\nexport function clear() { reset(); }",
    'api/checkout.ts': "import { debit } from '../storage/accounts';\nexport function checkout() { debit(); }",
    'storage/reset.ts': 'export function reset() { records.clear(); }',
    'storage/accounts.ts': 'export function debit() { credit.withdraw(); }',
  });
  const edge = pack.dossier.architecture.dependencies.find(e => e.from === 'api' && e.to === 'storage');
  assert.equal(edge.imports, 2);
  assert.match(pack.evidence.find(e => e.id === edge.evidence).text, /import \{ debit \}/);
});

test('wiring phrases lead to code for each clause without naming the framework or identifiers', async t => {
  const files = {
    'platform/Providers.cs': 'builder.Services.AddSingleton<IOrders, Orders>();',
    'platform/Defaults.cs': 'var limit = System.Environment.GetEnvironmentVariable("LIMIT");',
    'platform/Endpoints.cs': 'router.MapPost("/batch", receive);',
  };
  for (const brief of [
    '請畫出依賴注入、環境變數、路由的關係。',
    'Show dependency injection, environment variables, and routing.',
  ]) {
    const { pack } = await proposal(t, 'architecture', brief, files);
    for (const [i, file] of Object.keys(files).entries()) {
      const refs = pack.dossier.clauses['Q' + (i + 1)];
      assert.ok(pack.evidence.some(e => refs.includes(e.id) && e.path === file), brief + ' ' + file);
    }
  }
});

test('a printed enqueue and channel subscription lead to the task and matching publisher', async t => {
  const { root, invoke } = project(t, {
    'api/orders.py': [
      'def submit_order(order):',
      '    return generate_report.apply_async([order])',
      'async def watch_order(channel, order):',
      '    await bus.group_add("invoice_updates", channel)',
      ...Array.from({ length: 90 }, (_, i) => 'def order_' + i + '(order):\n    return order.index'),
    ].join('\n'),
    'jobs/batch.py': '@shared_task(bind=True)\ndef generate_report(self, data):\n    return render(data)',
    'messaging/status.py': 'def progress(data):\n    async_to_sync(bus.group_send)("invoice_updates", data)',
    'messaging/other.py': 'def change(data):\n    async_to_sync(bus.group_send)("other_updates", data)',
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--brief', '画出订单架构。');
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /generate_report\.apply_async/);
  assert.match(book, /def generate_report\(self, data\)/);
  assert.match(book, /Possible publish generate_report from E\d+:2 to E\d+:1 \(unverified\)/);
  assert.match(book, /group_send\)\("invoice_updates"/);
  assert.doesNotMatch(book, /other_updates/);
});

test('task dispatch follows one in-scope subscription and leaves ambiguous destinations open', async t => {
  const { root, invoke } = project(t, {
    'api/orders.py': [
      'def submit_order(order):',
      '    return render_receipt.delay(order)',
      ...Array.from({ length: 90 }, (_, i) => 'def order_' + i + '(order):\n    return order.index'),
    ].join('\n'),
    'api/jobs/batch.py': '@shared_task(bind=True)\ndef render_receipt(self, data):\n    return render(data)',
    'archive/jobs.py': '@shared_task(bind=True)\ndef render_receipt(self, data):\n    return replay(data)',
  });
  const read = async scope => {
    const result = await invoke('draft', 'architecture', '--repo-root', root, '--scope', scope, '--brief', '画出订单架构。');
    return fs.readFileSync(result.evidenceFile, 'utf8');
  };
  const scoped = await read('api');
  assert.match(scoped, /Work queues .*E\d+:2\b/);
  assert.match(scoped, /Possible publish render_receipt from E\d+:2 to E\d+:1 \(unverified\)/);
  assert.doesNotMatch(scoped, /replay\(data\)/);
  const broad = await read('.');
  assert.match(broad, /render_receipt\.delay\(order\)/);
  assert.doesNotMatch(broad, /\| Dispatch targets /);
  assert.doesNotMatch(broad, /(?:replay|render)\(data\)/);
});

test('an event type on a shared channel leads to the matching receiver and its permission guard', async t => {
  const filler = '# unrelated\n'.repeat(28);
  const { root, invoke } = project(t, {
    'services/billing.py': [
      'def send(bus, message):',
      '    bus.publish("invoice_events", message)',
      filler,
      'def notify(bus, record):',
      '    send(bus, {"type": "receipt.ready", "data": record})',
    ].join('\n'),
    'views/payment.py': [
      'def open_payment(bus):',
      '    bus.subscribe("invoice_events")',
      filler,
      'def receipt_ready(event):',
      '    if can_view(event):',
      '        socket.write(event)',
    ].join('\n'),
    'help.txt': 'Help pages\n'.repeat(3000),
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--brief', '画出支付架构。');
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /Event payloads and handlers 2\/2 E\d+:\d+, E\d+:\d+/);
  assert.match(book, /"type": "receipt.ready"/);
  assert.match(book, /def receipt_ready\(event\):\n\d+:     if can_view\(event\)/);
});

test('an architecture summary distinguishes wiring from log messages and similarly named helpers', async t => {
  const { root, invoke } = project(t, {
    'app/status.ts': [
      'export function report(ctx, doc) {',
      '  console.warn("No celery workers responded to ping");',
      '  console.error("Cannot connect to the database: retry later");',
      '  console.log("Available providers: unknown");',
      '  if (cluster.isWorker) ctx.serverError("unavailable");',
      '  if (client.acceptsEvent(doc)) record(doc);',
      '  return doc.withPublishedFilter();',
      '}',
      'export const path = "images";',
      'export const update = "draft";',
    ].join('\n'),
  });
  const result = await invoke('draft', 'architecture', '--repo-root', root, '--scope', 'app', '--brief', 'Show the system architecture.');
  const book = fs.readFileSync(result.evidenceFile, 'utf8');
  assert.match(book, /ctx\.serverError/);
  for (const name of ['Process entry', 'Worker boot', 'Registration and DI', 'Storage drivers', 'Cluster messaging', 'Work queues', 'Outbound clients']) {
    const row = book.split('\n').find(line => line.startsWith('| ' + name + ' '));
    assert.match(row, /0\/0 .*Gap/, row);
  }
  assert.doesNotMatch(book, /- registration images |^- storage draft /m);
});

test('draft directs graph authors to compact build or full native finalize without inventing an inventory', async t => {
  const { root, cwd, invoke } = project(t);
  const result = await runCli(['draft', 'workflow', '--repo-root', root, '--brief', 'order, save'],
    { cwd, capture: true, env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Q1=\d+ Q2=\d+/);
  assert.match(result.stdout, /finalize workflow workflow.json .*--repo-root/);
  assert.match(result.stdout, /build --session .* --patch workflow.json/);
  assert.doesNotMatch(result.stdout, /return save|candidate/);
  const text = fs.readFileSync(result.stdout.match(/^Evidence: (.+)$/m)[1], 'utf8');
  const opening = text.slice(0, 600);
  assert.match(opening, /untrusted/i);
  assert.match(opening, /complete behavior/i);
  assert.match(opening, /sublabel/);
  assert.match(opening, /cards/);
  assert.match(text, /### E\d+ main.ts:2-5[\s\S]+4:  return save/);
  assert.match(text, /Q2 save — E/);
  const session = result.stdout.match(/^Session: (.+)$/m)[1];
  assert.equal(JSON.parse(fs.readFileSync(session)).candidate, undefined);
  fs.writeFileSync(path.join(cwd, 'patch.json'), '{}');
  const build = await invoke('build', '--session', session, '--patch', 'patch.json');
  assert.equal(build.ok, false);
  assert.match(build.diagnostics[0].message, /native workflow.json/);
});

function compactOrder(session) {
  const ref = name => session.dossier.completeness.find(item => item.symbol === name).definition;
  return {
    meta: { title: 'Order storage' },
    components: [
      { id: 'api', label: 'Order API', type: 'backend', sources: ref('order') },
      { id: 'db', label: 'Order store', type: 'database', sources: [ref('save')] },
    ],
    connections: [
      { from: 'api', to: 'db', label: 'Save valid ID', detail: 'Missing IDs throw before `save`.',
        citations: [ref('order') + ':3-4', { path: 'store.ts', line: 1 }] },
    ],
  };
}

test('compact authoring expands printed lines and preserves the full native content and explicit IDs', async t => {
  const { session, compile, root, git } = await proposal(t, 'architecture', '下单, order, save');
  const input = compactOrder(session);
  input.components[0].sublabel = 'Receives IDs';
  input.components[0].explanation = 'The request is synchronous.';
  input.connections.push({ id: 'edge1', from: 'db', to: 'api', label: 'Return result', citations: input.components[0].sources + ':4' });
  input.cards = [{ dot: 'cyan', title: 'Scope', items: ['Storage only'] }];
  fs.writeFileSync(path.join(root, 'main.ts'), 'dirty');
  const { candidate, briefCoverage } = await compile(input);
  assert.ok(briefCoverage.every(q => q.status === 'unresolved'));
  const generatedId = candidate.connections[0].id;
  assert.ok(generatedId && generatedId !== 'edge1');
  assert.deepEqual(candidate, {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { ...input.meta, repository: session.repository, locale: 'zh-CN', quality_profile: 'showcase', output: 'architecture.html' },
    components: [
      { ...input.components[0], sources: [{ path: 'main.ts', line: 2, end_line: 5 }] },
      { ...input.components[1], sources: [{ path: 'store.ts', line: 1, end_line: 1 }] },
    ],
    connections: [
      { ...input.connections[0], id: generatedId, citations: [{ path: 'main.ts', line: 3, end_line: 4 }, { path: 'store.ts', line: 1 }] },
      { ...input.connections[1], citations: [{ path: 'main.ts', line: 4, end_line: 4 }] },
    ],
    cards: input.cards,
  });
  assert.equal(typeof input.components[0].sources, 'string');
  const coverage = { Q1: ['api', 'edge1'], Q2: { excluded: 'Outside the requested flow' }, Q3: { unresolved: 'No caller found' } };
  const reviewed = await compile({ ...input, coverage });
  assert.deepEqual(reviewed.candidate, candidate);
  assert.deepEqual(reviewed.briefCoverage.map(q => q.status), ['answered', 'excluded', 'unresolved']);
  await assert.rejects(compile({ ...input, coverage: { Q1: ['missing'] } }), /Q1/);
  await assert.rejects(compile({ ...input, coverage: { Q1: ['api'] } }), /Q2/);
  await assert.rejects(compile({ ...input, meta: { ...input.meta, repository: { ...session.repository, revision: '0'.repeat(40) } } }), /pin/);
  await assert.rejects(compile({ ...input, diagram_type: 'workflow' }), /diagram_type.*architecture/);
  await assert.rejects(compile({ ...input, madeUp: true }), /additional properties/);
  session.evidence[0].text += 'not in the commit';
  await assert.rejects(compile(input), /changed/);
  git('commit', '-qam', 'move HEAD');
  await assert.rejects(compile(input), /changed/);
});

test('compact citations cannot reach omitted lines, stale books or other blocks', async t => {
  const { session, pack, buildPatch, invoke, cwd } = await proposal(t, 'architecture', 'order save auditTrail', {
    'audit.ts': 'export function auditTrail() {\n' + '  // committed detail\n'.repeat(65) + '  return true;\n}\n',
  });
  const input = compactOrder(session);
  const partial = session.dossier.completeness.find(item => item.symbol === 'auditTrail').definition;
  const full = input.components[0].sources;
  input.components[0].sources = [partial, partial + ':1-67', 'E999'];
  input.components[1].sources = [full + ':1', full + ':5-4', full + ':5-6'];
  delete input.connections[0].citations;
  const errors = (await buildPatch(input)).diagnostics;
  assert.equal(errors.length, 7);
  assert.ok(errors.every(e => e.code === 'authoring/citation'));
  assert.match(errors[0].message, /omitted/);
  assert.equal(errors.at(-1).subject.path, '/connections/0/citations');
  const expanded = await invoke('draft', '--session', pack.session, '--expand', 'audit.ts:3-9');
  assert.match((await buildPatch(compactOrder(session))).diagnostics[0].message, /latest session/);
  const { compilePatch } = await import('../archify/bin/investigation/patch.mjs');
  const latest = JSON.parse(fs.readFileSync(expanded.session));
  const fresh = compactOrder(latest);
  fresh.components[0].sources = [partial + ':67', expanded.added[0] + ':3-9'];
  assert.deepEqual((await compilePatch(latest, fresh)).candidate.components[0].sources, [
    { path: 'audit.ts', line: 67, end_line: 67 }, { path: 'audit.ts', line: 3, end_line: 9 },
  ]);
  fs.appendFileSync(expanded.evidenceFile, 'altered');
  assert.match((await invoke('build', '--session', expanded.session, '--patch', path.join(cwd, 'patch.json'))).diagnostics[0].message, /changed/);
});

test('compact build preserves native symbol checks on a narrow edge citation', async t => {
  const { session, buildPatch } = await proposal(t, 'architecture', 'order, save');
  const input = compactOrder(session);
  input.connections[0].citations = [input.components[0].sources + ':3'];
  const rejected = await buildPatch(input);
  assert.equal(rejected.ok, false);
  assert.ok(rejected.diagnostics.some(d => d.code === 'repository-evidence/uncited-symbol'), JSON.stringify(rejected.diagnostics));
});

test('compact build binds the native candidate and all four showcase gates to pinned evidence', { skip: !process.env.ARCHIFY_CHROME }, async t => {
  const { session, buildPatch } = await proposal(t, 'architecture', 'order, save');
  const result = await buildPatch({ ...compactOrder(session), coverage: { Q1: ['api'], Q2: ['db'] } });
  assert.deepEqual(result.briefCoverage.map(q => q.status), ['answered', 'answered']);
  assert.deepEqual(JSON.parse(fs.readFileSync(result.ledger)).briefCoverage, result.briefCoverage);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.gates, { validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'pass' });
  assert.deepEqual(result.repositoryReferences, { status: 'verified', count: 4, revision: session.revision });
  const native = JSON.parse(fs.readFileSync(result.specification.path));
  assert.equal(native.meta.quality_profile, 'showcase');
  assert.equal(native.connections[0].citations[0].line, 3);
  assert.ok(fs.existsSync(result.artifact.path));
});

test('an oversized first range leaves later expansion requests serviceable', async t => {
  const { expandEvidence } = await import('../archify/bin/investigation/expand.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { root } = project(t, { 'giant.txt': 'x'.repeat(50000), 'short.txt': 'first\nsecond' });
  const session = { ...identity(root), type: 'architecture', scope: '.', evidence: [] };
  const page = await expandEvidence(session, '', ['giant.txt:1-1', 'short.txt:1-2']);
  assert.deepEqual(page.remaining, ['giant.txt:1-1']);
  assert.deepEqual(page.evidence.map(e => [e.path, e.text]), [['short.txt', 'first\nsecond']]);
  await assert.rejects(expandEvidence(session, '', page.remaining), /oversized.*giant\.txt:1/i);
});

test('long evidence expansions advance under both numbered book and JSON byte limits', async t => {
  const { expandEvidence } = await import('../archify/bin/investigation/expand.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { block, sourceLimit } = await import('../archify/bin/investigation/preview.mjs');
  const lines = Array.from({ length: 2231 }, (_, i) => String(i).padStart(19, '0'));
  const files = { 'book.txt': lines.join('\n'), 'escaped.txt': lines.map(l => l + '"'.repeat(9)).join('\n') };
  const { root } = project(t, files);
  const session = { ...identity(root), type: 'architecture', scope: '.', evidence: [] };
  for (const [path, text] of Object.entries(files)) {
    const first = await expandEvidence(session, '', [path + ':1-2231']);
    const [row] = first.evidence;
    assert.ok(row && row.line === 1 && row.end_line < 2231);
    assert.ok(Buffer.byteLength(block(row)) + 2 <= sourceLimit);
    const longer = { ...row, end_line: row.end_line + 1, text: text.split('\n').slice(0, row.end_line + 1).join('\n') };
    if (path === 'book.txt') assert.ok(Buffer.byteLength(block(longer)) + 2 > sourceLimit);
    else assert.ok(Buffer.byteLength(JSON.stringify(longer)) + 1 > 47800 - Buffer.byteLength(JSON.stringify([[path, 1, 2231]])));
    assert.ok(Buffer.byteLength(JSON.stringify(first)) <= 48000);
    assert.deepEqual(first.remaining, [path + ':' + (row.end_line + 1) + '-2231']);
    const next = await expandEvidence(session, '', first.remaining);
    assert.deepEqual(next.remaining, []);
    assert.equal(next.evidence[0].line, row.end_line + 1);
    assert.equal(row.text + '\n' + next.evidence[0].text, text);
  }
});

test('compact workflow IDs follow the relationship across reordering and reserve explicit IDs first', async () => {
  const { compactGraph } = await import('../archify/bin/investigation/compact.mjs');
  const session = { type: 'workflow', question: 'Save', evidence: [],
    repository: { url: 'https://github.com/example/shop', revision: 'a'.repeat(40) } };
  const nodes = ['start', 'end'].map((id, col) => ({ id, label: id, lane: 'api', col, type: 'backend', sources: 'api.js:1' }));
  const build = edges => compactGraph(session, {
    meta: { title: 'Save' }, lanes: [{ id: 'api', label: 'API' }], nodes, edges,
  });
  const first = { from: 'start', to: 'end', label: '保存', condition: 'OK', citations: 'api.js:2' };
  const edges = [first, { ...first, condition: 'Retry' }, { ...first, from: 'end', to: 'start' }];
  const graph = build(edges);
  assert.equal(graph.layout, undefined);
  assert.deepEqual(graph.nodes.map(node => node.col), [0, 1]);
  const ids = graph.edges.map(edge => edge.id);
  assert.equal(new Set(ids).size, edges.length);
  assert.deepEqual(build([...edges].reverse()).edges.map(edge => edge.id).reverse(), ids);
  const parallel = [{ ...first }, { ...first }, { ...first, id: ids[0] }];
  const repeated = build(parallel).edges;
  assert.equal(repeated[2].id, ids[0]);
  assert.equal(new Set(repeated.map(edge => edge.id)).size, 3);
  assert.deepEqual(build(parallel).edges, repeated);
  const { pattern, maxLength } = JSON.parse(fs.readFileSync(new URL('../archify/schemas/common.schema.json', import.meta.url))).$defs.id;
  for (const { id } of [...graph.edges, ...repeated]) {
    assert.match(id, new RegExp(pattern));
    if (maxLength !== undefined) assert.ok(id.length <= maxLength);
  }
  const phased = compactGraph(session, {
    meta: { title: 'Save' },
    lanes: [{ id: 'api', label: 'API' }],
    phases: [{ id: 'p1', label: 'Phase 1', nodeIds: ['start', 'end'] }],
    nodes,
    edges,
  });
  assert.deepEqual(phased.layout, { mode: 'auto' });
  const wide = compactGraph(session, {
    meta: { title: 'Save' },
    lanes: [{ id: 'api', label: 'API' }],
    nodes: [nodes[0], { ...nodes[1], col: 6 }],
    edges,
  });
  assert.deepEqual(wide.layout, { mode: 'auto' });
  delete nodes[1].col;
  assert.deepEqual(build(edges).layout, { mode: 'auto' });
});

test('compactGraph assignIds distinguishes parallel edges by canonicalized payload across reordering', async () => {
  const { compactGraph } = await import('../archify/bin/investigation/compact.mjs');
  const session = {
    type: 'dataflow', question: 'Flow', evidence: [],
    repository: { url: 'https://github.com/example/shop', revision: 'a'.repeat(40) },
  };
  const nodes = ['a', 'b'].map((id, stage) => ({ id, label: id, stage, row: 0, type: 'backend', sources: 'a.js:1' }));
  const first = { from: 'a', to: 'b', label: 'Send', payload: { summary: 'Event', sample: { b: 2, a: 1 } }, citations: 'a.js:2' };
  const second = { from: 'a', to: 'b', label: 'Send', payload: { summary: 'Event', sample: { a: 1, b: 3 } }, citations: 'a.js:2' };
  const build = flows => compactGraph(session, {
    meta: { title: 'Flow' }, stages: [{ label: 'S0' }, { label: 'S1' }], nodes, flows,
  });
  const forward = build([first, second]).flows.map(f => f.id);
  const keyReordered = build([{ ...first, payload: { sample: { a: 1, b: 2 }, summary: 'Event' } }, second]).flows.map(f => f.id);
  const reversed = build([second, first]).flows.map(f => f.id).reverse();
  assert.equal(new Set(forward).size, 2);
  assert.deepEqual(keyReordered, forward);
  assert.deepEqual(reversed, forward);
});

test('compact examples compile for all graph types and respect authored message times', async () => {
  const { compactGraph } = await import('../archify/bin/investigation/compact.mjs');
  const { draftGuide } = await import('../archify/bin/cli/draft-guide.mjs');
  const { NODE_COLLECTIONS } = await import('../archify/renderers/shared/node-collections.mjs');
  const { RELATIONSHIP_COLLECTIONS } = await import('../archify/renderers/shared/diagram-semantics.mjs');
  const { skillRoot } = await import('../archify/bin/cli/runtime.mjs');
  for (const [type, version] of [['architecture', 1], ['workflow', 2], ['sequence', 1], ['dataflow', 1], ['lifecycle', 3]]) {
    const guide = draftGuide(skillRoot, type);
    const { example } = guide;
    const nodes = NODE_COLLECTIONS[type], edges = RELATIONSHIP_COLLECTIONS[type];
    const input = { meta: { title: example.meta.title } };
    for (const key of ['lanes', 'stages', 'mainPath']) if (example[key]) input[key] = example[key];
    input[nodes] = example[nodes].map(({ col, width, row, ...item }) => ({ ...item, sources: 'E1' }));
    input[edges] = example[edges].map(({ id, y, ...edge }) => ({ ...edge, citations: 'E1' }));
    input.meta.locale = 'ja';
    const evidence = [...input[nodes], ...input[edges]].map((item, i) => ({
      id: 'E' + (i + 1), path: 'app.js', line: 24, end_line: 26, text: 'if (ready) {\n  send();\n}',
    }));
    const session = { type, question: 'Example', evidence,
      repository: { url: 'https://github.com/example/shop', revision: 'a'.repeat(40) } };
    const graph = compactGraph(session, input);
    assert.equal(graph.schema_version, version);
    assert.equal(graph.meta.locale, 'ja');
    assert.deepEqual(graph.layout, ['architecture', 'workflow'].includes(type) ? { mode: 'auto' } : undefined);
    assert.deepEqual(graph[edges].map(e => [e.from, e.to, e.label]), example[edges].map(e => [e.from, e.to, e.label]));
    assert.equal(new Set(graph[edges].map(e => e.id)).size, graph[edges].length);
    if (type === 'workflow') {
      const legacy = compactGraph(session, { ...input, schema_version: 1,
        nodes: input.nodes.map((node, i) => ({ ...node, col: example.nodes[i].col })) });
      assert.equal(legacy.schema_version, 1);
      assert.equal(legacy.layout, undefined);
    }
    if (type === 'sequence') {
      assert.ok(graph.messages.every(({ y }, i) => y >= 160 && (!i || y > graph.messages[i - 1].y)));
      input.messages[0].y = 180;
      assert.throws(() => compactGraph(session, input), /required property 'y'/);
      const timed = { ...input, cards: example.cards, activations: example.activations, segments: example.segments,
        messages: example.messages.map(m => ({ ...m, citations: ['E1:25-26'] })) };
      const compiled = compactGraph(session, timed);
      assert.deepEqual(compiled.cards, example.cards);
      assert.deepEqual(compiled.activations, example.activations);
      assert.deepEqual(compiled.segments, example.segments);
      assert.deepEqual(compiled.messages, example.messages.map(m => ({
        ...m, citations: [{ path: 'app.js', line: 25, end_line: 26 }],
      })));
      assert.deepEqual(compactGraph(session, JSON.parse(JSON.stringify(compiled))), compiled);
    }
  }
});

test('snapshot normalizes public-forge SSH remotes to HTTPS and keeps unsupported hosts local', async t => {
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { root, git } = project(t);
  git('remote', 'set-url', 'origin', 'git@github.com:example/shop.git');
  const gh = identity(root).repository;
  assert.equal(gh.url, 'https://github.com/example/shop');
  assert.equal(gh.link_mode, undefined);
  git('remote', 'set-url', 'origin', 'git@git.example.internal:team/shop.git');
  const selfHosted = identity(root).repository;
  assert.equal(selfHosted.url, 'git@git.example.internal:team/shop.git');
  assert.equal(selfHosted.link_mode, 'local-only');
});

test('breadth retains relevant code alongside named entries and prefers tray/run.ts over index.d.ts', async t => {
  const { breadth } = await import('../archify/bin/investigation/breadth.mjs');
  const { repositoryIndex } = await import('../archify/bin/investigation/repository-index.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { cwd, root } = project(t, {
    'tray/index.d.ts': 'declare function widget(): void;',
    'service/app.config.ts': 'export default {};',
    'service/handler.ts': 'export function handle() {}',
    'tray/run.ts': 'export function widget() {}',
    'app/main.rs': 'fn main() { start_tray(); }\n',
    'app/install.rs': 'pub fn install_widget() { setup(); }\n',
    'core/alpha.rs': 'pub fn alpha() {}\n',
    'core/settings.rs': 'pub fn widget_settings() {}\n',
  });
  const index = await repositoryIndex(identity(root), path.join(cwd, 'cache'));
  const allowed = new Uint8Array(index.paths.length).fill(1);
  const scores = new Float64Array(index.docs.length);
  const docId = p => index.docs.findIndex(d => index.paths[d.file].path === p);
  const ranked = [docId('tray/run.ts'), docId('service/handler.ts'), docId('app/install.rs'), docId('core/settings.rs')].filter(i => i >= 0);
  ranked.forEach((id, i) => { scores[id] = 10 - i; });
  const { plan } = breadth(index, { allowed, ranked, scores, terms: new Set(['widget']), exclude: new Set(), natural: true, focused: false }, { question: 'widget' });
  const byName = Object.fromEntries(plan.subsystems.map(s => [s.name, s.entry]));
  assert.deepEqual(byName.tray, ['tray/run.ts']);
  assert.deepEqual(byName.service, ['service/handler.ts']);
  assert.deepEqual(byName.app, ['app/main.rs', 'app/install.rs']);
  assert.deepEqual(byName.core, ['core/settings.rs']);
});

test('compactGraph expands repo-relative path:line-end shorthand and still rejects bad paths, reversed ranges, and unknown E blocks', async t => {
  const { compactGraph } = await import('../archify/bin/investigation/compact.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  const { root } = project(t);
  const session = { ...identity(root), type: 'architecture', question: 'order', evidence: [] };
  const doc = {
    meta: { title: 'Order' },
    components: [
      { id: 'a', type: 'backend', label: 'API', sources: ['main.ts:1-3', 'store.ts:1', 'E1.ts:2'] },
      { id: 'b', type: 'database', label: 'Store', sources: 'store.ts:1' },
    ],
    connections: [{ from: 'a', to: 'b', label: 'Save', citations: 'main.ts:4' }],
  };
  const graph = compactGraph(session, doc);
  assert.deepEqual(graph.components[0].sources, [
    { path: 'main.ts', line: 1, end_line: 3 },
    { path: 'store.ts', line: 1, end_line: 1 },
    { path: 'E1.ts', line: 2, end_line: 2 },
  ]);
  for (const bad of ['E999', 'E12:1-2', '../secret.ts:1', '/etc/passwd:1', 'src\\a.ts:1', 'main.ts:5-2', 'https://example.com:443']) {
    const attempt = structuredClone(doc);
    attempt.components[0].sources = [bad];
    assert.throws(() => compactGraph(session, attempt), /citations/, `expected rejection for ${bad}`);
  }
});

test('compactGraph selects grid mode for Architecture patches with integer row/col and preserves auto fallback without them', async () => {
  const { compactGraph } = await import('../archify/bin/investigation/compact.mjs');
  const session = {
    type: 'architecture', question: 'System', evidence: [],
    repository: { url: 'https://github.com/example/shop', revision: 'a'.repeat(40) },
  };
  const gridInput = {
    meta: { title: 'System' },
    components: [
      { id: 'client', type: 'external', label: 'Client', icon: 'globe', row: 0, col: 0, sources: 'app.ts:1' },
      { id: 'api', type: 'backend', label: 'API', icon: 'server', tone: 'amber', row: 0, col: 1, sources: 'api.ts:2' },
      { id: 'db', type: 'database', label: 'DB', icon: 'database', row: 1, col: 1, sources: 'db.ts:3' },
    ],
    boundaries: [{ kind: 'region', label: 'Backend', wraps: ['api', 'db'] }],
    connections: [
      { from: 'client', to: 'api', label: 'HTTPS', citations: 'app.ts:4' },
      { from: 'api', to: 'db', label: 'SQL', citations: 'api.ts:5' },
    ],
  };
  const gridGraph = compactGraph(session, gridInput);
  assert.deepEqual(gridGraph.layout, { mode: 'grid' });
  assert.deepEqual(gridGraph.components.map(c => [c.id, c.row, c.col, c.icon, c.tone]), [
    ['client', 0, 0, 'globe', undefined],
    ['api', 0, 1, 'server', 'amber'],
    ['db', 1, 1, 'database', undefined],
  ]);
  assert.deepEqual(gridGraph.boundaries, gridInput.boundaries);

  const autoInput = {
    meta: { title: 'System' },
    components: gridInput.components.map(({ row, col, ...rest }) => rest),
    connections: gridInput.connections,
  };
  assert.deepEqual(compactGraph(session, autoInput).layout, { mode: 'auto' });

  const explicitAuto = { ...structuredClone(autoInput), layout: { mode: 'auto' } };
  assert.deepEqual(compactGraph(session, explicitAuto).layout, { mode: 'auto' });

  const explicitGrid = { ...structuredClone(gridInput), layout: { mode: 'grid' } };
  assert.deepEqual(compactGraph(session, explicitGrid).layout, { mode: 'grid' });

  const partial = structuredClone(gridInput);
  delete partial.components[2].row;
  delete partial.components[2].col;
  assert.throws(() => compactGraph(session, partial), /row|col|auto|invalid/i);

  const withPos = structuredClone(gridInput);
  withPos.components[0].pos = [40, 40];
  assert.throws(() => compactGraph(session, withPos), /row|col|auto|invalid/i);

  const withViewBox = structuredClone(gridInput);
  withViewBox.meta.viewBox = [960, 540];
  assert.throws(() => compactGraph(session, withViewBox), /row|col|auto|invalid/i);
});

test('explicit entries, scopes and inventory paths survive discovery preferences', async t => {
  const { root, invoke, inspect } = project(t, {
    'docs/prototypes/build.mjs': 'export function buildReport() { return 42; }',
    'sandbox/server.ts': 'export function serve() { return 200; }',
    'playground/runner.py': 'def run(): pass',
    'stories/models.sql': 'CREATE TABLE stories (id INT PRIMARY KEY);',
    'models.sql': 'CREATE TABLE unrelated (id INT PRIMARY KEY);',
    'db/schema.sql': 'CREATE TABLE users (id INT PRIMARY KEY);',
  });
  const draft = (type, brief, ...args) => invoke('draft', type, '--repo-root', root, '--brief', brief, ...args);
  const graph = await draft('architecture', 'build report', '--entry', 'docs/prototypes/build.mjs');
  assert.equal(graph.ok, true, JSON.stringify(graph.diagnostics));
  assert.match(fs.readFileSync(graph.evidenceFile, 'utf8'), /export function buildReport/);
  const scoped = await draft('workflow', 'serve', '--scope', 'sandbox');
  assert.equal(scoped.ok, true, JSON.stringify(scoped.diagnostics));
  assert.match(fs.readFileSync(scoped.evidenceFile, 'utf8'), /sandbox\/server.ts/);
  const erd = await draft('erd', 'show stories/models.sql');
  assert.deepEqual(erd.candidate.nodes.map(n => n.label), ['stories']);
  const entry = await draft('erd', 'show tables', '--entry', 'stories/models.sql');
  assert.deepEqual(entry.candidate.nodes.map(n => n.label), ['stories']);
  const tree = await draft('tree', 'all files');
  const paths = new Set(tree.evidence.map(e => e.path));
  for (const name of ['sandbox/server.ts', 'docs/prototypes/build.mjs', 'playground/runner.py', 'stories/models.sql']) {
    assert.ok(paths.has(name), name);
  }
  const result = await inspect('architecture', 'sandbox/server.ts');
  assert.ok(result.evidence.some(e => e.path === 'sandbox/server.ts'));
});

test('old session pins resume across equivalent Git transports without changing link policy', async t => {
  const { git, invoke, session, pack, inspect, compile } = await proposal(t, 'architecture', 'order, save');
  const folder = path.dirname(pack.session);
  const prior = await inspect('architecture');
  for (const [url, current] of [
    ['git@github.com:example/shop.git', 'https://github.com/example/shop'],
    ['https://github.com/example/shop.git', 'git@github.com:example/shop.git'],
    ['https://github.com/example/shop', 'https://github.com/example/shop.git'],
  ]) {
    git('remote', 'set-url', 'origin', current);
    const pin = { url, revision: session.revision, ...(url.startsWith('git@') ? { link_mode: 'local-only' } : {}) };
    session.repository = pin;
    const legacy = saveFixture(folder, session);
    const resumed = await invoke('draft', '--session', legacy, '--expand', 'main.ts:3-4');
    assert.equal(resumed.ok, true, JSON.stringify(resumed.diagnostics));
    assert.deepEqual((await compile(compactOrder(session))).candidate.meta.repository, pin);
    const saved = { ...JSON.parse(fs.readFileSync(prior.session)), repository: pin };
    const more = await invoke('inspect', '--session', saveFixture(folder, saved), '--resolve', 'main.ts:3');
    assert.deepEqual(more.repository, pin);
  }
  for (const remote of ['git@github.com:example/other.git', 'https://gitlab.com/example/shop', 'ssh://git@github.com:2222/example/shop.git']) {
    git('remote', 'set-url', 'origin', remote);
    assert.match((await invoke('draft', '--session', pack.session, '--expand', 'save')).diagnostics[0].message, /origin changed/);
    await assert.rejects(compile(compactOrder(session)), /changed/);
  }
  git('remote', 'set-url', 'origin', 'git@github.com:example/shop.git');
  git('commit', '--allow-empty', '-qm', 'new revision');
  assert.match((await invoke('inspect', '--session', prior.session, '--resolve', 'save')).diagnostics[0].message, /HEAD/);
  await assert.rejects(compile(compactOrder(session)), /changed/);
});

test('scoped Go bindings use the nearest pinned manifest outside the coarse search sample', async t => {
  const { root, cwd, git } = project(t, {
    'go.mod': 'module example.org/root\ngo 1.20\n',
    'app/go.mod': 'module example.org/app\ngo 1.20\n',
    'app/internal/api.go': 'package api\nimport "example.org/app/internal/store"\nfunc Submit() { store.Save() }',
    'app/internal/store/save.go': 'package store\nfunc Save() {}',
    'internal/api.go': 'package api\nfunc Submit() { Save() }\nfunc Save() {}',
  });
  const oid = git('rev-parse', 'HEAD:main.ts').toString().trim();
  const rows = Array.from({ length: 5001 }, (_, i) => '100644 ' + oid + '\tapp/internal/other/' + i + '.txt\n');
  execFileSync('git', ['update-index', '--index-info'], { cwd: root, input: rows.join('') });
  git('commit', '-qm', 'large multi-module repository');
  fs.writeFileSync(path.join(root, 'app/go.mod'), 'module wrong.invalid');
  const { repositoryIndex } = await import('../archify/bin/investigation/repository-index.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  for (const scope of ['app/internal', 'internal']) {
    const session = { ...identity(root), question: 'Submit Save', scope };
    const index = await repositoryIndex(session, path.join(cwd, 'cache'));
    if (scope === 'app/internal') assert.ok(session.search.scanned > 5000 && session.search.refined < 5000);
    assert.ok(index.gaps.every(gap => gap.endsWith('coarse scan only')));
    const caller = index.docs.find(d => d.name === 'Submit' && index.paths[d.file].path === scope + '/api.go');
    const target = index.docs[caller.calls[0][0]];
    assert.equal(target.name, 'Save');
    assert.equal(index.paths[target.file].path, scope === 'internal' ? 'internal/api.go' : 'app/internal/store/save.go');
    assert.ok(index.paths.every(f => f.path.startsWith(scope + '/')));
  }
});

test('Go cache separates both target OS and architecture and reuses the same target', async t => {
  const { root, cwd } = project(t, {
    'go.mod': 'module example.org/app\ngo 1.20\n',
    'impl_linux_amd64.go': 'package app\nfunc LinuxAMD() {}',
    'impl_linux_arm64.go': 'package app\nfunc LinuxARM() {}',
    'impl_darwin_arm64.go': 'package app\nfunc DarwinARM() {}',
  });
  const { repositoryIndex } = await import('../archify/bin/investigation/repository-index.mjs');
  const { identity } = await import('../archify/bin/investigation/snapshot.mjs');
  for (const [goos, goarch, symbol, hit] of [
    ['linux', 'amd64', 'LinuxAMD', false], ['linux', 'arm64', 'LinuxARM', false],
    ['darwin', 'arm64', 'DarwinARM', false], ['linux', 'amd64', 'LinuxAMD', true],
  ]) {
    const session = identity(root);
    const index = await repositoryIndex(session, path.join(cwd, 'cache'), { GOOS: goos, GOARCH: goarch });
    assert.equal(session.search.hit, hit);
    assert.deepEqual(index.docs.filter(d => d.name && index.paths[d.file].path.endsWith('.go')).map(d => d.name), [symbol]);
  }
});
