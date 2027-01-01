import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { findChrome } from '../../archify/bin/visual-check-browser.mjs';
import { daemonEnabled, runBrowserTests } from '../../scripts/chrome-daemon.mjs';
import { testRunnerOptions } from '../../scripts/test-runner-options.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
// Snake across the expensive screenshot and navigation suites first.
const testFiles = [
  'test/agent-diagrams-browser.test.mjs',
  '../test/site-language-continuity.test.mjs',
  'test/source-cases.test.mjs',
  'test/guide-keyboard-browser.test.mjs',
  'test/community-browser.test.mjs',
  'test/gallery-browser.test.mjs',
  'test/clipboard-browser.test.mjs',
  'test/mco-source-case-browser.test.mjs',
  'test/compare-browser.test.mjs',
  'test/mermaid-editor-browser.test.mjs',
  'test/task-cases.test.mjs',
];

const argv = process.argv.slice(2);
for (const arg of argv) {
  if (arg !== '--list' && !arg.startsWith('--shard')) {
    throw new Error('Use --list or --shard=<index>/<count> to select website browser tests');
  }
}
const { files, list } = testRunnerOptions(argv, {
  repoRoot: website, testFiles, allowShards: true, snakeShards: true,
});
if (list) {
  console.log(files.join('\n'));
  process.exit(0);
}

const integration = process.env.ARCHIFY_SITE_INTEGRATION === '1';
const chrome = integration ? findChrome() : null;
if (integration && !chrome) throw new Error('Website browser tests require Chrome. Set ARCHIFY_CHROME to its path.');

const args = ['--test', '--test-name-pattern=real Chrome'];
const daemonConcurrency = Math.min(4, Math.max(2, os.availableParallelism() - 1));
if (chrome && daemonEnabled()) args.push(`--test-concurrency=${daemonConcurrency}`);
process.exitCode = await runBrowserTests([...args, ...files], { chrome, cwd: website });
