import os from 'node:os';
import { findChrome } from '../../archify/bin/visual-check-browser.mjs';
import { daemonEnabled, runBrowserTests } from '../../scripts/chrome-daemon.mjs';

const integration = process.env.ARCHIFY_SITE_INTEGRATION === '1';
const chrome = integration ? findChrome() : null;
if (integration && !chrome) throw new Error('Website browser tests require Chrome. Set ARCHIFY_CHROME to its path.');

const files = process.argv.slice(2);
const args = ['--test', '--test-name-pattern=real Chrome'];
const cpuCount = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
const daemonConcurrency = Math.min(4, Math.max(2, cpuCount - 1));
if (chrome && daemonEnabled()) args.push(`--test-concurrency=${daemonConcurrency}`);
process.exitCode = await runBrowserTests([...args, ...files], { chrome, cwd: process.cwd() });
