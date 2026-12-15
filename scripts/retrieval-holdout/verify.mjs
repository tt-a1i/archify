// Run before scoring with: node scripts/retrieval-holdout/verify.mjs REPOS
// Verify the frozen inputs independently of the engine and recall scorer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const [repos] = process.argv.slice(2);
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const hashes = [];
const inputs = {};
for (const name of ['tasks', 'oracle', 'terms']) {
  const contents = read(name + '.json');
  hashes.push([name, createHash('sha256').update(contents).digest('hex')]);
  inputs[name] = JSON.parse(contents);
}
for (const task of inputs.tasks.cases) {
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '-C', path.resolve(repos, task.repo), ...args],
    { encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' } });
  assert.equal(git('rev-parse', 'HEAD').trim(), task.revision);
  assert.ok(task.sentence.trim() && task.brief.trim() && inputs.terms[task.id].trim());
  const digest = createHash('sha256');
  const files = new Map();
  const seen = new Set();
  for (const ref of inputs.oracle[task.id]) {
    const [, file, first, last = first] = /^(.+):(\d+)(?:-(\d+))?$/.exec(ref);
    if (!files.has(file)) files.set(file, git('show', 'HEAD:' + file).replace(/(?:\r\n?|\n)$/, '').split(/\r\n?|\n/));
    const lines = files.get(file);
    assert.ok(+first > 0 && +first <= +last && +last <= lines.length, ref);
    for (let i = +first; i <= +last; i++) {
      const key = file + ':' + i;
      assert.ok(!seen.has(key), 'Duplicate ' + key);
      seen.add(key);
      digest.update(JSON.stringify([file, i, lines[i - 1]]) + '\n');
    }
  }
  assert.ok(seen.size > 0);
  hashes.push([task.id, task.revision, files.size, seen.size, digest.digest('hex')]);
}
const actual = hashes.map(row => row.join(' ')).join('\n') + '\n';
assert.equal(actual, read('pins.sha256'));
process.stdout.write(actual);
