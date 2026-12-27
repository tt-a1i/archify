import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { containedBy } from '../archify/renderers/shared/path-semantics.mjs';
import { createTestGraph } from './test-dep-graph.mjs';

const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
const MAX_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2000;

function defaultCacheBase() {
  const leaf = currentUid === null ? 'archify-test-cache' : `archify-test-cache-${currentUid}`;
  return path.join(os.tmpdir(), leaf);
}

function isTrustedOwnerAndMode(stat) {
  if (currentUid === null) return true;
  return stat.uid === currentUid && (stat.mode & 0o022) === 0;
}

function isTrustedDirectory(targetPath) {
  const stat = fs.lstatSync(targetPath, { throwIfNoEntry: false });
  if (!stat) return true;
  if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
  return isTrustedOwnerAndMode(stat);
}

function ensureTrustedCacheTree(base, directory) {
  if (!isTrustedDirectory(base) || !isTrustedDirectory(directory)) {
    throw new Error('Refusing an untrusted or shared-writable test cache directory');
  }
}

// Resolve existing parents before creating anything, including when the
// override goes through a symlink or the OS temp directory is customized.
function cacheDirectory(root) {
  const base = path.resolve(process.env.ARCHIFY_TEST_CACHE_DIR || defaultCacheBase());
  const namespace = createHash('sha256').update(root).digest('hex');
  const directory = path.join(base, namespace);
  if (containedBy(root, directory).status !== 'different') {
    throw new Error('ARCHIFY_TEST_CACHE_DIR must be outside the repository');
  }
  if (fs.lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink()
    || fs.lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Refusing a symlinked test cache');
  }
  let parent = directory;
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) throw new Error('Cannot resolve test cache directory');
    parent = next;
  }
  const resolved = path.resolve(fs.realpathSync(parent), path.relative(parent, directory));
  if (containedBy(root, resolved).status !== 'different') {
    throw new Error('ARCHIFY_TEST_CACHE_DIR must be outside the repository');
  }
  return { base, directory: resolved };
}

export function clearTestCache(root) {
  const { base, directory } = cacheDirectory(root);
  if (!fs.existsSync(directory)) return;
  ensureTrustedCacheTree(base, directory);
  for (const name of fs.readdirSync(directory)) {
    if (/^[a-f0-9]{64}\.json$/.test(name)) fs.unlinkSync(path.join(directory, name));
  }
}

function hit(base, directory, fingerprint, test) {
  try {
    if (!isTrustedDirectory(base) || !isTrustedDirectory(directory)) return false;
    const file = path.join(directory, fingerprint + '.json');
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || !isTrustedOwnerAndMode(stat)) return false;
    const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
    const valid = entry.file === test && entry.fingerprint === fingerprint && entry.exitCode === 0 && entry.skipped === 0
      && Number.isSafeInteger(entry.pass) && entry.pass > 0
      && Number.isFinite(entry.durationMs) && entry.durationMs >= 0 && Number.isSafeInteger(entry.timestamp);
    if (valid && Date.now() - stat.mtimeMs > 3600_000) {
      const now = new Date();
      try { fs.utimesSync(file, now, now); } catch {}
    }
    return valid;
  } catch {
    return false;
  }
}

function save(base, directory, entry) {
  ensureTrustedCacheTree(base, directory);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  ensureTrustedCacheTree(base, directory);
  const temp = path.join(directory, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temp, JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, path.join(directory, entry.fingerprint + '.json'));
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function pruneCache(base, directory, { maxAgeMs = MAX_CACHE_AGE_MS, maxEntries = MAX_CACHE_ENTRIES, now = Date.now() } = {}) {
  if (!fs.existsSync(directory)) return 0;
  ensureTrustedCacheTree(base, directory);
  const active = [];
  let removed = 0;
  for (const entryName of fs.readdirSync(directory)) {
    if (!/^[a-f0-9]{64}\.json$/.test(entryName)) continue;
    const entryLocation = path.join(directory, entryName);
    const stat = fs.lstatSync(entryLocation, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) continue;
    if (currentUid !== null && stat.uid !== currentUid) continue;
    if (now - stat.mtimeMs > maxAgeMs) {
      fs.unlinkSync(entryLocation);
      removed += 1;
    } else {
      active.push({ entryLocation, mtimeMs: stat.mtimeMs });
    }
  }
  if (active.length > maxEntries) {
    active.sort((left, right) => right.mtimeMs - left.mtimeMs);
    for (const stale of active.slice(maxEntries)) {
      fs.unlinkSync(stale.entryLocation);
      removed += 1;
    }
  }
  return removed;
}

export function pruneTestCache(root, options) {
  const { base, directory } = cacheDirectory(root);
  return pruneCache(base, directory, options);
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
  const { base, directory } = cacheDirectory(root);
  const writeOnly = process.env.ARCHIFY_TEST_CACHE_WRITE_ONLY === '1';
  const graph = createTestGraph(root);
  const pending = [];
  for (const file of files) {
    const fingerprint = graph.fingerprint(file);
    if (writeOnly || !fingerprint || !hit(base, directory, fingerprint, file)) pending.push({ file, fingerprint });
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
    if (after.fingerprint(entry.file) === entry.fingerprint) save(base, directory, entry);
  }
  if (cached > 0 || completed.length > 0) pruneCache(base, directory);
  console.error(`cached: ${cached} files skipped (hit rate ${Math.round(cached * 100 / files.length)}%), ran: ${pending.length} files`);
  return { status };
}
