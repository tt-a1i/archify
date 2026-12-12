#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testRunnerOptions } from './test-runner-options.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testRoot = path.join(repoRoot, 'test');
const testFiles = fs.readdirSync(testRoot)
  .filter((entry) => entry.endsWith('.test.mjs'))
  .sort()
  .map((entry) => path.join('test', entry));

// Hosted Node 22 timings put the first four suites on separate shards. The
// remaining order follows measured costs; alternating rows avoid CPU clustering.
const shardFirst = [
  'architecture-dense-crossings', 'architecture-route-regressions', 'visual-check', 'cli',
  'architecture-delta', 'story', 'finalize', 'explainer-renderer',
  'repository-evidence-types', 'code-analysis-drift', 'cli-delivery-lock', 'skill-installation',
  'dataflow-automatic-layout', 'i18n', 'erd-rendering', 'render-output-checks', 'output-path',
].map(name => path.join('test', `${name}.test.mjs`));

let options;
try {
  // Node-only files benefit from independent CPU slots. Keep Chrome's lower
  // ceiling when a full run explicitly enables browser cases.
  const parallelism = os.availableParallelism?.() ?? os.cpus().length;
  const defaultConcurrency = process.env.ARCHIFY_CHROME ? 2 : Math.max(1, Math.min(8, parallelism));
  options = testRunnerOptions(process.argv.slice(2), {
    repoRoot, testFiles, allowRequireFiles: true, defaultConcurrency, allowShards: true, shardFirst, snakeShards: true,
  });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
if (options.list) {
  console.log(options.files.join('\n'));
  process.exit(0);
}
console.error(`Repository tests: ${options.files.length} files, concurrency ${options.concurrency}${options.shard ? `, shard ${options.shard.index}/${options.shard.count}` : ''}`);
if (options.files.length === 1 && options.files[0] === path.join('test', 'core-smoke.test.mjs')) {
  console.error('Scope: core CLI smoke only. For local changes use pnpm run test:changed; for the complete Node suite use pnpm run test:full.');
}

// Delivery commands check for updates; keep that state out of the user's cache.
const updateCache = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archify-test-update-')));
let result;
try {
  const env = { ...process.env, ARCHIFY_UPDATE_CACHE_DIRECTORY: updateCache };
  // The CLI subprocesses repeatedly import the same renderer modules. Share
  // compiled code within this run. V8 coverage needs fresh compilation.
  if (!env.NODE_V8_COVERAGE && !env.NODE_OPTIONS?.includes('--experimental-test-coverage')) {
    env.NODE_COMPILE_CACHE ??= path.join(updateCache, 'compile');
  }
  result = spawnSync(process.execPath, options.args, {
    cwd: repoRoot,
    stdio: 'inherit',
    env,
  });
} finally {
  fs.rmSync(updateCache, { recursive: true, force: true });
}

if (result.error) throw result.error;
if (result.signal) {
  process.stderr.write(`test runner terminated by ${result.signal}\n`);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
