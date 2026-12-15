// Run with TASKS.json REPOS ORACLE.json [path/to/archify.mjs] [task-id ...].
// The oracle is used only by the scorer. Neither CLI invocation receives it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [tasks, repos, oracle, cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url)), ...ids] = process.argv.slice(2);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const locations = read(oracle);
const percent = (hits, total) => +(100 * hits / total).toFixed(1);

function score(refs, outputs, git) {
  const wanted = new Set(), seen = new Set();
  const files = new Map();
  for (const ref of refs) {
    const [, file, first, last = first] = /^(.+):(\d+)(?:-(\d+))?$/.exec(ref);
    if (!files.has(file)) files.set(file, git('show', 'HEAD:' + file).split(/\r\n?|\n/));
    for (let i = +first; i <= +last; i++) wanted.add(file + ':' + i);
  }
  for (const { evidence } of outputs) {
    for (const { path: file, line, end_line, text } of evidence) {
      const lines = files.get(file);
      if (!lines || !text) continue;
      const numbered = text.startsWith(line + ': ');
      for (const [index, row] of text.split(/\r\n?|\n/).entries()) {
        const match = numbered && /^(\d+): (.*)$/.exec(row);
        if (numbered && !match) continue;
        const i = match ? Number(match[1]) : line + index;
        const value = match ? match[2] : row;
        const key = file + ':' + i;
        if (wanted.has(key) && i >= line && i <= end_line && value.trim() === lines[i - 1]?.trim()) seen.add(key);
      }
    }
  }
  return { hits: seen.size, total: wanted.size, recall: percent(seen.size, wanted.size) };
}

for (const task of read(tasks).cases) {
  if (!Object.hasOwn(locations, task.id) || (ids.length && !ids.includes(task.id))) continue;
  const root = path.resolve(repos, task.repo === 'paperless' ? 'paperless-ngx' : task.repo);
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '-C', root, ...args],
    { encoding: 'utf8', maxBuffer: 32 << 20, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' } });
  if (task.revision && git('rev-parse', 'HEAD').trim() !== task.revision) throw new Error('Wrong revision for ' + task.id);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-measure-'));
  function run(args) {
    const start = performance.now();
    const data = execFileSync(process.execPath, [path.resolve(cli), 'draft', ...args], { cwd, maxBuffer: 32 << 20,
      env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1', ARCHIFY_INDEX_CACHE: path.join(cwd, 'index') } });
    return { ms: Math.round(performance.now() - start), bytes: data.length, output: JSON.parse(data) };
  }
  try {
    const args = [task.type, '--repo-root', root, '--brief', task.brief];
    const cold = run(args), warm = run(args);
    const output = warm.output;
    const queries = [...new Set((output.unresolved ?? []).map(row => row.expand).filter(Boolean))];
    const extra = queries.length ? run(['--session', output.session, '--expand', ...queries]) : null;
    const refs = locations[task.id];
    const initial = score(refs, [output], git);
    const after = extra ? score(refs, [output, extra.output], git) : initial;
    console.log(JSON.stringify({ id: task.id, ...initial, after: after.recall, bytes: warm.bytes, extraBytes: extra?.bytes ?? 0,
      coldMs: cold.ms, warmMs: warm.ms, indexMs: [cold.output.search?.indexMs, output.search?.indexMs] }));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}
