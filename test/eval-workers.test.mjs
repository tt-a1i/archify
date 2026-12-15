import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { freezeDev2 } from '../scripts/dev2-corpus.mjs';
import { mapCases } from '../scripts/eval-workers.mjs';

function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-eval-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('bounded workers preserve order and drain running jobs on failure', async t => {
  const previous = process.env.ARCHIFY_JOBS;
  t.after(() => {
    if (previous === undefined) delete process.env.ARCHIFY_JOBS;
    else process.env.ARCHIFY_JOBS = previous;
  });
  process.env.ARCHIFY_JOBS = '2';
  let active = 0, peak = 0;
  async function visit(value) {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, Math.abs(value)));
    active--;
    if (value < 0) throw new Error('failed');
    return value;
  }
  assert.deepEqual(await mapCases([10, 1, 2], visit), [10, 1, 2]);
  assert.equal(peak, 2);
  await assert.rejects(mapCases([10, -1], visit), /failed/);
  assert.equal(active, 0);
});

test('DEV2 preserves single submissions once and both ends of repaired patches', t => {
  const root = temporary(t);
  for (const round of ['round04', 'round05']) {
    for (const arm of ['main', 'comb']) {
      for (const attempt of arm === 'main' ? ['1'] : ['1', '2', '10']) {
        const dir = path.join(root, '2026-12-15-' + round, 'batches', round, 'runs', 'project-task', arm, 'attempts', attempt);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'input.json'), JSON.stringify({ add: [attempt] }));
        fs.writeFileSync(path.join(dir, 'ignored.json'), 'bad');
      }
    }
  }
  const rows = freezeDev2(root, path.join(root, 'split'));
  assert.equal(rows.length, 6);
  assert.equal(rows.filter(r => r.first && r.final).length, 2);
  for (const row of rows.filter(r => r.arm === 'comb' && r.final)) {
    assert.deepEqual(JSON.parse(fs.readFileSync(row.file)), { add: ['10'] });
  }
});

test('cold and sentence runs need no terms file and score only their respective briefs', t => {
  const root = temporary(t);
  const git = (...args) => execFileSync('git', ['-C', root, ...args]);
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'src'), 'short\nlong');
  git('add', 'src');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  fs.writeFileSync(path.join(root, 'tasks'), JSON.stringify({ cases: [
    { id: 'test', type: 'architecture', repo: '.', sentence: 'short', brief: 'long' },
  ] }));
  fs.writeFileSync(path.join(root, 'refs'), JSON.stringify({ test: ['src:1'] }));
  fs.writeFileSync(path.join(root, 'cli.mjs'), `
    if (process.argv.includes('--terms') || process.argv.includes('--expand')) process.exit(2);
    console.log(JSON.stringify({ evidence: [{path:'src', line:1, end_line:1, text:process.argv.at(-1)}] }));
  `);
  const run = mode => JSON.parse(execFileSync(process.execPath, [
    fileURLToPath(new URL('../scripts/measure-draft.mjs', import.meta.url)), mode, 'tasks', '.', 'refs', 'cli.mjs',
  ], { cwd: root, env: { ...process.env, ARCHIFY_TERMS_FILE: 'missing' } }));
  assert.equal(run('--cold').noTerms.hits, 0);
  assert.equal(run('--single-sentence').sentence.hits, 1);
});
