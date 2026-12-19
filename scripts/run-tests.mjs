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

// Six shards fill in alternating directions. Start one expensive Architecture
// suite per shard, leaving room on shard 5 for generated checks and Hermes.
const shardFirst = [
  'architecture-layers', 'architecture-layers-frames', 'architecture-delta',
  'architecture-layers-routing', 'architecture-compare-recovery', 'architecture-dense-crossings',
  'code-analysis-drift', 'architecture-route-regressions', 'cli-delivery-lock',
  'workflow-vertical-stack', 'explainer-patch', 'cli',
  'action-mirror-bundle', 'architecture-reflow', 'repository-investigation',
  'output-path', 'class-bus-routing', 'explainer-cli',
  'delivery-sidecar-path', 'finalize', 'cli-delivery',
  'explainer-diagrams', 'story-choreography', 'github-action',
  'architecture-junction-placement', 'dataflow-automatic-layout', 'dataflow-first-draft-crossing',
  'release-package-gates', 'ordinary-model-floor', 'preview',
  'explainer-chart-data', 'generate-viewer', 'skill-installation',
  'cli-validation', 'visual-check', 'architecture-frame-order',
  'repair-rounds', 'delivery-update', 'offline-self-containment',
  'story', 'workflow-automatic-width', 'degraded',
].map(name => path.join('test', `${name}.test.mjs`));

const argv = process.argv.slice(2);
const clear = argv.includes('--clear-cache');
const cache = !argv.includes('--no-cache') && (argv.includes('--cache') || process.env.ARCHIFY_TEST_CACHE === '1');
const args = argv.filter(arg => !['--cache', '--no-cache', '--clear-cache'].includes(arg));
let options;
try {
  // Node-only files benefit from independent CPU slots. Keep Chrome's lower
  // ceiling when a full run explicitly enables browser cases.
  const parallelism = os.availableParallelism?.() ?? os.cpus().length;
  const defaultConcurrency = process.env.ARCHIFY_CHROME ? 2 : Math.max(1, Math.min(8, parallelism));
  options = testRunnerOptions(args, {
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
if (clear) {
  const { clearTestCache } = await import('./test-cache.mjs');
  clearTestCache(repoRoot);
  console.error('Cleared repository test cache.');
  if (!args.length && !argv.includes('--cache')) process.exit(0);
}
const ciCacheOptIn = process.env.ARCHIFY_TEST_CACHE_CI === '1';
const useCache = cache && (!options.shard || ciCacheOptIn) && !args.some(arg => arg.startsWith('--test-name-pattern='))
  && !process.env.ARCHIFY_CHROME && (!process.env.CI || ciCacheOptIn) && !process.env.NODE_V8_COVERAGE
  && !process.env.NODE_OPTIONS && options.concurrency !== 'Node default';
if (cache && !useCache) console.error('Test cache bypassed for filtered, sharded, browser, CI or instrumented runs, or unsupported Node.');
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
  // Nested runner calls (including contract probes) must opt in independently.
  for (const key of Object.keys(env)) {
    if (key.startsWith('ARCHIFY_TEST_CACHE')) delete env[key];
  }
  if (useCache) {
    const { runWithTestCache } = await import('./test-cache.mjs');
    result = await runWithTestCache(repoRoot, options, env);
  } else {
    result = spawnSync(process.execPath, options.args, { cwd: repoRoot, stdio: 'inherit', env });
  }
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
