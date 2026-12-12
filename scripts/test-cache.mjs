import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestGraph } from './test-dep-graph.mjs';

// Resolve existing parents before creating anything, including when the
// override goes through a symlink or the OS temp directory is customized.
function cacheDirectory(root) {
  const base = path.resolve(process.env.ARCHIFY_TEST_CACHE_DIR || path.join(os.tmpdir(), 'archify-test-cache'));
  const namespace = createHash('sha256').update(root).digest('hex');
  const directory = path.join(base, namespace);
  let parent = directory;
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) throw new Error('Cannot resolve test cache directory');
    parent = next;
  }
  const resolved = path.resolve(fs.realpathSync(parent), path.relative(parent, directory));
  const relative = path.relative(root, resolved);
  if (!(relative.startsWith('..' + path.sep) || path.isAbsolute(relative))) {
    throw new Error('ARCHIFY_TEST_CACHE_DIR must be outside the repository');
  }
  if (fs.lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Refusing a symlinked test cache');
  }
  return resolved;
}

export function clearTestCache(root) {
  const directory = cacheDirectory(root);
  if (!fs.existsSync(directory)) return;
  for (const name of fs.readdirSync(directory)) {
    if (/^[a-f0-9]{64}\.json$/.test(name)) fs.unlinkSync(path.join(directory, name));
  }
}

function hit(directory, fingerprint, test) {
  try {
    const file = path.join(directory, fingerprint + '.json');
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return false;
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
    return entry.file === test && entry.fingerprint === fingerprint && entry.exitCode === 0 && entry.skipped === 0
      && Number.isSafeInteger(entry.pass) && entry.pass > 0
      && Number.isFinite(entry.durationMs) && entry.durationMs >= 0 && Number.isSafeInteger(entry.timestamp);
  } catch {
    return false;
  }
}

function save(directory, entry) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = path.join(directory, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temp, JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, path.join(directory, entry.fingerprint + '.json'));
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function runFile(file, root, env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', file], {
      cwd: root, env, stdio: ['inherit', 'pipe', 'inherit'],
    });
    // Keep only the runner's final TAP summary. An incomplete or unfamiliar
    // report still propagates the exit status but cannot seed a cache hit.
    let tail = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { tail = (tail + chunk).slice(-2048); });
    child.stdout.pipe(process.stdout, { end: false });
    child.on('error', error => console.error(error.message));
    child.on('close', (status, signal) => {
      if (signal) console.error(`${file} terminated by ${signal}`);
      const summary = /\n# tests ([1-9]\d*)\n# suites \d+\n# pass \1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms ([\d.]+)\n?$/.exec(tail.replaceAll('\r', ''));
      // Node reports a synthetic file-level pass when no tests registered.
      const synthetic = tail.includes(`\nok 1 - ${file}\n`);
      resolve({ exitCode: status ?? 1, pass: synthetic ? 0 : Number(summary?.[1]), durationMs: Number(summary?.[2]) });
    });
  });
}

export async function runWithTestCache(root, { files, concurrency }, env) {
  const directory = cacheDirectory(root);
  const graph = createTestGraph(root);
  const pending = [];
  for (const file of files) {
    const fingerprint = graph.fingerprint(file);
    if (!fingerprint || !hit(directory, fingerprint, file)) pending.push({ file, fingerprint });
  }
  const cached = files.length - pending.length;
  const completed = [];
  let status = 0;
  const queue = pending.values();
  async function worker() {
    for (const { file, fingerprint } of queue) {
      const result = await runFile(file, root, env);
      status ||= result.exitCode;
      if (fingerprint && result.exitCode === 0 && result.pass > 0) {
        completed.push({ file, fingerprint, ...result, skipped: 0, timestamp: Date.now() });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(pending.length, concurrency) }, worker));
  // Do not publish a result against an old key if inputs changed mid-run.
  const after = createTestGraph(root);
  for (const entry of completed) {
    if (after.fingerprint(entry.file) === entry.fingerprint) save(directory, entry);
  }
  console.error(`cached: ${cached} files skipped (hit rate ${Math.round(cached * 100 / files.length)}%), ran: ${pending.length} files`);
  return { status };
}
