#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { testRunnerOptions } from './test-runner-options.mjs';

const root = fileURLToPath(new URL('../archify/modules/code-analysis/', import.meta.url));
const testFiles = fs.readdirSync(path.join(root, 'test'))
  .filter(file => file.endsWith('.test.mjs')).sort().map(file => path.join('test', file));

// Each row fills shards 1, 2, 2, 1. Keep the Go and Rust consumers on
// shard 2 so only one runner builds their helpers. Shard 1 checks generated
// parsers and vendor bundles and runs extract-self, while self-check and
// java-semantic move to shard 2 for balanced CPU time. Unlisted suites join
// the alphabetical tail.
const shardFirst = [
  'extract-self', 'external-workflow', 'go-calls', 'pull-request',
  'review', 'rust-calls', 'output-recovery', 'change-question',
  'interactive', 'duplicates', 'comparability', 'task',
  'explain', 'duplicate-languages', 'self-check', 'check-coverage',
  'task-command-shell', 'java-semantic', 'go-module', 'verification',
].map(name => path.join('test', `${name}.test.mjs`));

const parallelism = os.availableParallelism?.() ?? os.cpus().length;
const options = testRunnerOptions(process.argv.slice(2), {
  repoRoot: root, testFiles, allowShards: true, shardFirst, snakeShards: true,
  defaultConcurrency: Math.max(1, Math.min(3, parallelism)),
});
if (options.list) {
  console.log(options.files.join('\n'));
  process.exit(0);
}

// CLI integration tests run in fresh processes. Reuse V8 compilation only
// within this invocation and keep coverage runs on fresh code.
const env = { ...process.env };
const cache = !env.NODE_COMPILE_CACHE && !env.NODE_V8_COVERAGE && !env.NODE_OPTIONS?.includes('--experimental-test-coverage')
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'archify-analysis-compile-')) : null;
if (cache) env.NODE_COMPILE_CACHE = cache;
try {
  const result = spawnSync(process.execPath, options.args, { cwd: root, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.signal) console.error(`Code Analysis tests terminated by ${result.signal}`);
  process.exitCode = result.status ?? 1;
} finally {
  if (cache) fs.rmSync(cache, { recursive: true, force: true });
}
