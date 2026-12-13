#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../archify/bin/visual-check.mjs';
import { daemonEnabled, runBrowserTests } from './chrome-daemon.mjs';
import { testRunnerOptions } from './test-runner-options.mjs';

import { browserTestFiles, storyMediaBrowserTest } from './browser-test-inventory.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let options;
try {
  const profile = process.env.CI_BROWSER_PROFILE ?? 'full';
  const storyOwner = process.env.CI_STORY_BROWSER_OWNER ?? 'browser';
  if (!['full', 'atlas', 'changed'].includes(profile)) throw new Error(`Unknown browser test profile: ${profile}`);
  if (!['browser', 'webm'].includes(storyOwner)) throw new Error(`Unknown Story browser test owner: ${storyOwner}`);
  let testFiles = browserTestFiles.filter(filename =>
    (profile !== 'atlas' || filename.startsWith('code-analysis-')) &&
    (storyOwner === 'browser' || filename !== storyMediaBrowserTest));
  if (profile === 'changed') {
    const changed = JSON.parse(process.env.CI_BROWSER_TESTS ?? '[]');
    const available = new Set(testFiles.map(file => `test/${file}`));
    if (!Array.isArray(changed) || !changed.length || new Set(changed).size !== changed.length ||
        changed.some(file => !available.has(file))) {
      throw new Error('Changed browser profile requires a nonempty, unique list of owned browser test paths');
    }
    testFiles = testFiles.filter(file => changed.includes(`test/${file}`));
  }
  if (!testFiles.length) throw new Error('The browser test profile selected no tests');
  if (new Set(testFiles).size !== testFiles.length) throw new Error('Browser inventory contains duplicate files');
  const cpuCount = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const daemonConcurrency = Math.min(4, Math.max(2, cpuCount - 1));
  options = testRunnerOptions(process.argv.slice(2), {
    repoRoot, testFiles: testFiles.map(file => path.join('test', file)), allowShards: true,
    defaultConcurrency: daemonEnabled() ? daemonConcurrency : 2,
    // Filter before snake filling. Keep the two locale and two Explainer
    // suites on separate full shards, with lighter checks alongside Atlas review.
    shardFirst: [
      'explainer-browser', 'i18n-browser', 'visual-check',
      'code-analysis-review-browser', 'packaged-examples-browser', 'desktop-reader-browser',
      'i18n-locales-browser', 'code-analysis-workbench-browser', 'reader-layout-settle-browser',
      'explainer-embeds-browser', 'focus-browser', 'diagram-quality-e2e-browser',
      'viewer-chrome-layout', 'reader-layout-browser', 'code-analysis-task-browser',
      'compact-header-clearance', 'viewer-camera-browser', 'joint-layout-browser',
      'finalize-browser', 'route-probe-browser', 'intent-trace-browser',
      'motion-governor-browser', 'semantic-lens-browser', 'tree-timeline-showcase-layout',
      'export-cleanup-browser', 'sequence-width-default-browser', 'code-analysis-browser',
      'semantic-radar', 'export-browser', 'code-analysis-standalone-browser',
    ].map(name => path.join('test', `${name}.test.mjs`)),
    snakeShards: true,
  });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
if (options.list) {
  console.log(options.files.join('\n'));
  process.exit(0);
}

const chrome = findChrome();
if (!chrome) {
  console.error('Browser tests require an executable Chrome/Chromium (or Microsoft Edge). Set ARCHIFY_CHROME to its path; this gate cannot skip browser coverage.');
  process.exit(1);
}

console.error(`Browser tests: ${options.files.length} files, concurrency ${options.concurrency}${options.shard ? `, shard ${options.shard.index}/${options.shard.count}` : ''}`);
// Browser fixtures also deliver artifacts and check for updates. Give each
// invocation its own cache, just like the ordinary repository test runner.
const updateCache = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archify-browser-update-')));
try {
  const desktop = options.files.some(file =>
    fs.readFileSync(path.join(repoRoot, file), 'utf8').includes('/desktop-browser.mjs'));
  process.exitCode = await runBrowserTests(options.args, {
    chrome, cwd: repoRoot, desktop, env: { ARCHIFY_UPDATE_CACHE_DIRECTORY: updateCache },
  });
} finally {
  fs.rmSync(updateCache, { recursive: true, force: true });
}
