// Run with [--cold|--single-sentence|--all] TASKS.json REPOS ORACLE.json [path/to/archify.mjs] [task-id ...].
// Default pairs unassisted and cached terms with one expansion each. --all
// adds architecture sentences. --cold and --single-sentence never load terms.
// Draft owns its persistent tree/version-keyed index (ARCHIFY_INDEX_CACHE).
// The oracle is used only by the scorer. No draft invocation receives it.
import { markdownEvidence, scoreDraft, summarizeRecall } from './draft-recall.mjs';
import { mapCases } from './eval-workers.mjs';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
const argv = process.argv.slice(2);
const mode = argv[0]?.startsWith('--') ? argv.shift() : 'paired';
if (!['paired', '--cold', '--single-sentence', '--all'].includes(mode)) throw new Error('Unknown mode ' + mode);
const paired = mode === 'paired' || mode === '--all';
const [tasks, repos, oracle, cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url)), ...ids] = argv;
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const locations = read(oracle);
const terms = paired && read(process.env.ARCHIFY_TERMS_FILE || new URL('./draft-terms.json', import.meta.url));

const cases = read(tasks).cases.filter(task => Object.hasOwn(locations, task.id)
  && (!ids.length || ids.includes(task.id)) && (mode !== '--single-sentence' || task.type === 'architecture'));
if (!cases.length) throw new Error('No matching scored cases');
const rows = await mapCases(cases, async task => {
  const root = path.resolve(repos, task.repo === 'paperless' ? 'paperless-ngx' : task.repo);
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '-C', root, ...args],
    { encoding: 'utf8', maxBuffer: 32 << 20, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' } });
  if (task.revision && git('rev-parse', 'HEAD').trim() !== task.revision) throw new Error('Wrong revision for ' + task.id);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-measure-'));
  async function run(args) {
    const start = performance.now();
    const { stdout: data } = await execute(process.execPath, [path.resolve(cli), 'draft', ...args], { cwd, encoding: 'buffer', maxBuffer: 32 << 20,
      env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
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
    const brief = text => [task.type, '--repo-root', root, '--brief', text];
    function expand({ output }) {
      const queries = [...new Set((output.unresolved ?? []).map(row => row.expand).filter(Boolean))];
      return queries.length ? run(['--session', output.session, '--expand', ...queries]) : null;
    }
    const files = new Map();
    const score = (...runs) => scoreDraft(locations[task.id], runs.map(r => r.output), file => {
      if (!files.has(file)) files.set(file, git('show', 'HEAD:' + file));
      return files.get(file);
    });
    const row = { id: task.id, type: task.type, costs: {} };
    // Include sentence-only and cold-only runs. An expansion appends to
    // the same file, so count just its new bytes as extra reading.
    function record(mode, run, previous) {
      if (!run) return;
      const markdownBytes = run.markdownBytes == null ? undefined : run.markdownBytes - (previous?.markdownBytes ?? 0);
      const evidenceSha256 = createHash('sha256').update(JSON.stringify(run.output.evidence)).digest('hex');
      row.costs[mode] = { ms: run.ms, markdownBytes, evidenceSha256 };
      return run;
    }
    if (task.type === 'architecture' && (mode === '--single-sentence' || mode === '--all')) {
      if (!task.sentence?.trim()) throw new Error('Missing sentence for ' + task.id);
      row.sentence = score(record('sentence', await run(brief(task.sentence))));
      if (!paired) return row;
    }
    const base = record('noTerms', await run(brief(task.brief)));
    row.noTerms = score(base);
    if (!paired) return row;
    if (!Object.hasOwn(terms, task.id)) throw new Error('Missing cached terms for ' + task.id);
    const baseExtra = record('noTermsExpanded', await expand(base), base);
    const anchored = record('terms', await run([...brief(task.brief), '--terms', terms[task.id]]));
    const extra = record('expanded', await expand(anchored), anchored);
    return { ...row, noTermsExpanded: baseExtra ? score(base, baseExtra) : row.noTerms,
      baselineExpandBytes: baseExtra?.bytes ?? 0, terms: score(anchored),
      expanded: extra ? score(anchored, extra) : score(anchored), bytes: [base.bytes, anchored.bytes, extra?.bytes ?? 0],
      markdownBytes: [base.markdownBytes, anchored.markdownBytes, extra?.markdownBytes ?? anchored.markdownBytes],
      ms: [base.ms, anchored.ms, extra?.ms ?? 0], remaining: extra?.output.remaining?.length ?? 0 };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}, 4);
for (const row of rows) console.log(JSON.stringify(row));
if (mode === '--all') console.error(JSON.stringify(summarizeRecall(rows)));
