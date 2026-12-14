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
