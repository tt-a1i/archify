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

// Node 22 file timings, longest suites first. Keep the Go and Rust users
// together in the lighter column so only one CI machine cold-builds their
// helpers. New files automatically join the alphabetical tail.
const shardFirst = [
  'extract-self', 'external-workflow', 'output-recovery', 'pull-request',
  'duplicates', 'self-check', 'interactive', 'review',
  'extract-py', 'change-question', 'verification', 'go-calls',
  'rust-calls', 'duplicate-workflow', 'explain', 'task-command-shell',
  'extract-regressions', 'check-coverage', 'task', 'comparability',
  'java-projects', 'standalone', 'artifact-binding', 'extract-java',
  'calls-java', 'cpp-analysis', 'ts-official-projects', 'duplicate-languages',
  'go-module', 'external-serve-review', 'import-semantics', 'external-task',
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
