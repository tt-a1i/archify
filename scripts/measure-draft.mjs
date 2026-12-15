// Run with TASKS.json REPOS ORACLE.json [path/to/archify.mjs] [task-id ...].
// The oracle is used only by the scorer. Neither CLI invocation receives it.
import { markdownEvidence, scoreDraft } from './draft-recall.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [tasks, repos, oracle, cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url)), ...ids] = process.argv.slice(2);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const locations = read(oracle);
const terms = read(process.env.ARCHIFY_TERMS_FILE || new URL('./draft-terms.json', import.meta.url));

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
    const ms = Math.round(performance.now() - start);
    const stdout = data.toString();
    if (stdout.startsWith('{')) return { ms, bytes: data.length, output: JSON.parse(stdout) };
    const file = /^Evidence: (.+)$/m.exec(stdout)?.[1];
    const session = /^Session: (.+)$/m.exec(stdout)?.[1];
    if (!file || !session) throw new Error('Missing draft location');
    const md = fs.readFileSync(file, 'utf8');
    const unresolved = stdout.includes(' --expand @unresolved') ? [{ expand: '@unresolved' }] : [];
    const remaining = Number(/^(\d+) ranges remain/m.exec(stdout)?.[1] ?? 0);
    return { ms, bytes: data.length, markdownBytes: Buffer.byteLength(md),
      output: { evidence: markdownEvidence(md), session, unresolved, remaining: { length: remaining } } };
  }
  try {
    const args = [task.type, '--repo-root', root, '--brief', task.brief];
    if (!Object.hasOwn(terms, task.id)) throw new Error('Missing cached terms for ' + task.id);
    const base = run(args);
    const anchored = run([...args, '--terms', terms[task.id]]);
    function expand({ output }) {
      const queries = [...new Set((output.unresolved ?? []).map(row => row.expand).filter(Boolean))];
      return queries.length ? run(['--session', output.session, '--expand', ...queries]) : null;
    }
    const baseExtra = expand(base), extra = expand(anchored);
    const files = new Map();
    const score = (...runs) => scoreDraft(locations[task.id], runs.map(r => r.output), file => {
      if (!files.has(file)) files.set(file, git('show', 'HEAD:' + file));
      return files.get(file);
    });
    console.log(JSON.stringify({ id: task.id, type: task.type, noTerms: score(base), noTermsExpanded: baseExtra ? score(base, baseExtra) : score(base),
      baselineExpandBytes: baseExtra?.bytes ?? 0, terms: score(anchored),
      expanded: extra ? score(anchored, extra) : score(anchored), bytes: [base.bytes, anchored.bytes, extra?.bytes ?? 0],
      markdownBytes: [base.markdownBytes, anchored.markdownBytes, extra?.markdownBytes ?? anchored.markdownBytes],
      ms: [base.ms, anchored.ms, extra?.ms ?? 0], remaining: extra?.output.remaining?.length ?? 0 }));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}
