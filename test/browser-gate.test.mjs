import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { browserTestFiles } from '../scripts/browser-test-inventory.mjs';
import { createSharedVisualBrowser, forEachBrowserCase } from './helpers/isolated-visual-browser.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const repoRoot = path.dirname(skillRoot);
const runner = path.join(repoRoot, 'scripts/run-browser-tests.mjs');
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
const supportsConcurrency = nodeMajor > 18 || (nodeMajor === 18 && nodeMinor >= 19);
const supportsNamePattern = nodeMajor > 18 || (nodeMajor === 18 && nodeMinor >= 11);

test('all real Chrome suites are registered, including those without a browser suffix', () => {
  const missing = [];
  function scan(directory) {
    for (const entry of fs.readdirSync(path.join(repoRoot, 'test', directory), { withFileTypes: true })) {
      const file = directory ? directory + '/' + entry.name : entry.name;
      const absolute = path.join(repoRoot, 'test', file);
      if (entry.isDirectory()) {
        scan(file);
        continue;
      }
      if (!file.endsWith('.test.mjs') || file === 'browser-gate.test.mjs') continue;
      // The site integration runs in the website browser shards checked below.
      if (file === 'site-language-continuity.test.mjs') continue;
      const source = fs.readFileSync(absolute, 'utf8');
      const usesChrome = /\bfindChrome\(\s*\)|\bdesktopBrowser\(|\bnew ChromeVisualBrowser\(\s*\w/.test(source)
        || /(?:skip:\s*!|Boolean\()process\.env\.ARCHIFY_CHROME\b|Object\.hasOwn\(process\.env, ['"]ARCHIFY_CHROME['"]\)/.test(source)
        || /from ['"][^'"]*helpers\/[^'"]*browser\.mjs['"]/.test(source);
      if (usesChrome && !browserTestFiles.includes(file)) missing.push(file);
    }
  }
  scan('');
  assert.deepEqual(missing, [], 'Register these suites in scripts/browser-test-inventory.mjs');
});

test('ordinary Node browser suites never probe for an implicit system Chrome', (t) => {
  // Static guard across the entire maintained browser inventory: every bare
  // findChrome() call must sit behind an explicit ARCHIFY_CHROME gate.
  const unguarded = [];
  for (const file of [...browserTestFiles, 'helpers/explainer-browser.mjs', 'helpers/i18n-browser.mjs']) {
    const source = fs.readFileSync(path.join(repoRoot, 'test', file), 'utf8');
    const lines = source.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!/\bfindChrome\(\s*\)/.test(line)) continue;
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;
      const context = lines.slice(Math.max(0, i - 30), i + 1).join('\n');
      if (!/ARCHIFY_CHROME/.test(context) && !/ARCHIFY_CHROME/.test(source.slice(0, 1200))) {
        unguarded.push(`${file}:${i + 1}: ${trimmed}`);
      }
    }
  }
  assert.deepEqual(unguarded, [], `Unguarded findChrome() calls bypass ARCHIFY_CHROME:\n${unguarded.join('\n')}`);

  // Runtime loader probe on representative formerly-unguarded suites verifies
  // zero implicit system Chrome probing without re-executing the entire inventory.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-browser-probe-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const loader = path.join(directory, 'chrome-probe-loader.mjs');
  const receipt = path.join(directory, 'probes');
  fs.writeFileSync(loader, `
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (!url.endsWith('/archify/bin/visual-check-browser.mjs')) return result;
  const source = result.source.toString()
    .replace('export function findChrome(', 'function uninstrumentedFindChrome(')
    + '\\nimport { appendFileSync as recordChromeProbe } from "node:fs";\\n'
    + 'export function findChrome(...args) {\\n'
    + '  const caller = new Error().stack.split("\\\\n")[2] || "";\\n'
    + '  if (!args.length && !Object.hasOwn(process.env, "ARCHIFY_CHROME") && caller.includes("/test/")) {\\n'
    + '    recordChromeProbe(process.env.ARCHIFY_CHROME_PROBE_RECEIPT, new Error("implicit Chrome probe").stack + "\\\\n");\\n'
    + '    return null;\\n'
    + '  }\\n'
    + '  return uninstrumentedFindChrome(...args);\\n'
    + '}\\n';
  return { ...result, source };
}
`);
  const { NODE_TEST_CONTEXT, ...baseEnv } = process.env;
  const env = { ...baseEnv, ARCHIFY_CHROME_PROBE_RECEIPT: receipt };
  delete env.ARCHIFY_CHROME;
  const probeFiles = ['test/tree-timeline-showcase-layout.test.mjs', 'test/export-svg-delivery.test.mjs'];
  const result = spawnSync(process.execPath, [
    '--experimental-loader', loader, '--test', '--test-concurrency=2', ...probeFiles,
  ], { cwd: repoRoot, encoding: 'utf8', env });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /# tests \d+/, 'the nested runner must execute the suites');
  assert.equal(fs.existsSync(receipt), false,
    fs.existsSync(receipt) ? fs.readFileSync(receipt, 'utf8') : '');
});

test('browser cases keep separate workspaces and drain active checks after a failure', async () => {
  const directories = new Set();
  const finished = [];
  await assert.rejects(forEachBrowserCase([1, 2, 3], async (item, directory) => {
    directories.add(directory);
    const output = path.join(directory, 'same-name.html');
    fs.writeFileSync(output, String(item), { flag: 'wx' });
    if (item === 1) throw new Error('fixture failed');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fs.readFileSync(output, 'utf8'), String(item));
    finished.push(item);
  }), /fixture failed/);
  assert.deepEqual(finished.sort(), [2, 3]);
  assert.equal(directories.size, 3);
  for (const directory of directories) assert.equal(fs.existsSync(directory), false);
});

test('shared visual browser stays lazy without ARCHIFY_CHROME and closes without launching', async () => {
  const previous = process.env.ARCHIFY_CHROME;
  delete process.env.ARCHIFY_CHROME;
  try {
    let launches = 0;
    const pool = createSharedVisualBrowser(null, { createBrowser: () => { launches++; throw new Error('unexpected launch'); } });
    assert.equal(launches, 0);
    await pool.close();
    await pool.close();
    assert.equal(launches, 0);
    const accessSync = fs.accessSync;
    fs.accessSync = () => { throw new Error('unexpected Chrome probe'); };
    try {
      await createSharedVisualBrowser(null).close();
    } finally {
      fs.accessSync = accessSync;
    }
  } finally {
    if (previous === undefined) delete process.env.ARCHIFY_CHROME;
    else process.env.ARCHIFY_CHROME = previous;
  }
});

test('shared visual browser isolates context storage and disposes each context exactly once', async () => {
  const contexts = new Map();
  const targets = new Map();
  const subscribers = new Set();
  const disposed = [];
  let nextContext = 0;
  let nextTarget = 0;
  let nextSession = 0;
  let browserLaunches = 0;
  let browserCloses = 0;
  const cdp = {
    subscribe(callback) { subscribers.add(callback); return () => subscribers.delete(callback); },
    async send(method, params = {}, sessionId) {
      if (method === 'Target.createBrowserContext') {
        const browserContextId = `context-${++nextContext}`;
        contexts.set(browserContextId, new Map());
        return { browserContextId };
      }
      if (method === 'Target.createTarget') {
        const targetId = `target-${++nextTarget}`;
        targets.set(targetId, { browserContextId: params.browserContextId });
        return { targetId };
      }
      if (method === 'Target.attachToTarget') return { sessionId: `session-${++nextSession}` };
      if (method === 'Page.enable' || method === 'Runtime.enable') return {};
      if (method === 'Target.closeTarget') { targets.delete(params.targetId); return {}; }
      if (method === 'Target.activateTarget' || method === 'Page.bringToFront') return {};
      if (method === 'Target.disposeBrowserContext') {
        disposed.push(params.browserContextId);
        for (const [targetId, target] of targets) {
          if (target.browserContextId === params.browserContextId) targets.delete(targetId);
        }
        contexts.delete(params.browserContextId);
        return {};
      }
      if (method === 'Runtime.evaluate') {
        const storage = contexts.get(targets.get(`target-${sessionId.replace('session-', '')}`).browserContextId);
        const set = params.expression.match(/^localStorage\.setItem\('([^']+)', '([^']*)'\)$/);
        if (set) { storage.set(set[1], set[2]); return { result: { value: undefined } }; }
        const get = params.expression.match(/^localStorage\.getItem\('([^']+)'\)$/);
        if (get) return { result: { value: storage.get(get[1]) ?? null } };
      }
      throw new Error(`Unexpected CDP call: ${method}`);
    },
  };
  const pool = createSharedVisualBrowser(null, {
    createBrowser: () => {
      browserLaunches++;
      return { cdp, sessionPromise: Promise.resolve('browser-session'), close: async () => { browserCloses++; } };
    },
  });
  const first = await pool.acquire();
  const second = await pool.acquire();
  assert.equal(browserLaunches, 1);
  assert.notEqual(first.browserContextId, second.browserContextId);
  assert.notEqual(first.targetId, second.targetId);
  const evaluate = async (lease, expression) => cdp.send('Runtime.evaluate', { expression }, await lease.sessionPromise);
  await evaluate(first, "localStorage.setItem('pool', 'first')");
  assert.equal((await evaluate(second, "localStorage.getItem('pool')")).result.value, null);
  assert.equal((await evaluate(first, "localStorage.getItem('pool')")).result.value, 'first');
  const originalTarget = first.targetId;
  await first.resetPage();
  assert.notEqual(first.targetId, originalTarget);
  assert.equal(targets.has(originalTarget), false);
  assert.equal((await evaluate(first, "localStorage.getItem('pool')")).result.value, 'first');
  assert.equal((await evaluate(second, "localStorage.getItem('pool')")).result.value, null);
  const firstClose = first.close();
  assert.equal(first.close(), firstClose);
  await firstClose;
  assert.equal(disposed.filter(id => id === first.browserContextId).length, 1);
  await second.close();
  const poolClose = pool.close();
  assert.equal(pool.close(), poolClose);
  await poolClose;
  assert.equal(browserCloses, 1);
  assert.equal(contexts.size, 0);
  assert.equal(targets.size, 0);
  await assert.rejects(pool.acquire(), /closed/);
});

test('shared visual browser never retries a failed Chrome launch', async () => {
  let launches = 0;
  const pool = createSharedVisualBrowser(null, {
    createBrowser: () => { launches++; throw new Error('launch failed'); },
  });
  await assert.rejects(pool.acquire(), /launch failed/);
  await assert.rejects(pool.acquire(), /launch failed/);
  await assert.rejects(pool.close(), /launch failed/);
  assert.equal(launches, 1);
});

test('shared visual browser reports target crashes instead of retrying or hiding them', async () => {
  const subscribers = new Set();
  let browserCloses = 0;
  const cdp = {
    subscribe(callback) { subscribers.add(callback); return () => subscribers.delete(callback); },
    async send(method) {
      if (method === 'Target.createBrowserContext') return { browserContextId: 'context' };
      if (method === 'Target.createTarget') return { targetId: 'target' };
      if (method === 'Target.attachToTarget') return { sessionId: 'session' };
      if (method === 'Target.disposeBrowserContext') return {};
      return {};
    },
  };
  const pool = createSharedVisualBrowser(null, {
    createBrowser: () => ({ cdp, sessionPromise: Promise.resolve('browser-session'), close: async () => { browserCloses++; } }),
  });
  const lease = await pool.acquire();
  for (const subscriber of subscribers) subscriber({ method: 'Inspector.targetCrashed' });
  await assert.rejects(pool.acquire(), /Chrome target crashed/);
  await assert.rejects(pool.close(), /Chrome target crashed/);
  assert.equal(browserCloses, 1);
  await lease.close();
  assert.equal(subscribers.size, 0);
});

test('browser gate rejects an unavailable explicit browser instead of skipping', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-browser-gate-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const chrome of ['', path.join(directory, 'missing-chrome')]) {
    const result = spawnSync(process.execPath, [runner], {
      encoding: 'utf8', env: { ...process.env, ARCHIFY_CHROME: chrome },
    });
    assert.equal(result.status, 1, result.stdout || result.stderr);
    assert.match(result.stderr, /require an executable Chrome\/Chromium/);
    assert.doesNotMatch(result.stdout, /# SKIP/);
  }
});

// Observe the public runner's child invocation without starting real browsers
// in the ordinary Node matrix. The explicit browser gate supplies real coverage.
function interceptedRun(t, outcome, args = [], { daemon = false } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-browser-gate-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const userCache = path.join(directory, 'user-cache');
  fs.mkdirSync(userCache);
  fs.writeFileSync(path.join(userCache, 'preserved'), 'existing cache');
  const preload = path.join(directory, 'capture-runner.cjs');
  fs.writeFileSync(preload, `
const childProcess = require('node:child_process');
childProcess.spawn = (command, args, options) => {
  const child = new (require('node:events').EventEmitter)();
  if (args.includes('--remote-debugging-pipe')) {
    const { PassThrough } = require('node:stream');
    const writePipe = new PassThrough();
    const readPipe = new PassThrough();
    child.stderr = new PassThrough();
    child.stdio = [null, null, child.stderr, writePipe, readPipe];
    child.pid = 42;
    child.exitCode = child.signalCode = null;
    child.kill = signal => child.emit('exit', null, signal);
    let buf = '';
    writePipe.setEncoding('utf8');
    writePipe.on('data', chunk => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\\0')) >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!raw) continue;
        const msg = JSON.parse(raw);
        if (msg.method === 'Target.getTargets') {
          readPipe.write(JSON.stringify({ id: msg.id, result: { targetInfos: [] } }) + '\\0');
        }
      }
    });
    return child;
  }
  const updateCache = options.env.ARCHIFY_UPDATE_CACHE_DIRECTORY;
  require('node:fs').writeFileSync(require('node:path').join(updateCache, 'fixture-update'), 'test receipt');
  console.log(JSON.stringify({ command, args, cwd: options.cwd, chrome: options.env.ARCHIFY_CHROME, updateCache,
    standard: options.env.ARCHIFY_CHROME_DAEMON, desktop: options.env.ARCHIFY_CHROME_DESKTOP_DAEMON }));
  const outcome = ${JSON.stringify(outcome)};
  setImmediate(() => child.emit('close', outcome.status, outcome.signal));
  return child;
};
require('node:module').syncBuiltinESMExports();
`);
  const result = spawnSync(process.execPath, ['--require', preload, runner, ...args], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, ARCHIFY_CHROME: process.execPath, ARCHIFY_CHROME_NO_DAEMON: daemon ? '0' : '1',
      ARCHIFY_CHROME_DAEMON: 'stale', ARCHIFY_CHROME_DESKTOP_DAEMON: 'stale', ARCHIFY_UPDATE_CACHE_DIRECTORY: userCache },
  });
  assert.equal(fs.readFileSync(path.join(userCache, 'preserved'), 'utf8'), 'existing cache');
  assert.deepEqual(fs.readdirSync(userCache), ['preserved']);
  if (result.stdout.startsWith('{')) {
    const call = JSON.parse(result.stdout);
    if (!daemon) {
      assert.equal(call.standard, undefined);
      assert.equal(call.desktop, undefined);
    }
    assert.notEqual(call.updateCache, userCache, 'the browser gate must isolate update state');
    assert.equal(fs.existsSync(call.updateCache), false, 'temporary cache must be cleaned on success, failure and child termination');
  }
  return result;
}

test('browser gate shares one authenticated daemon endpoint per requested pointer mode', t => {
  for (const desktop of [false, true]) {
    const file = desktop ? 'test/focus-browser.test.mjs' : 'test/i18n-browser.test.mjs';
    const result = interceptedRun(t, { status: 0 }, [file], { daemon: true });
    assert.equal(result.status, 0, result.stderr);
    const call = JSON.parse(result.stdout);
    const cpuCount = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
    const expectedConcurrency = Math.min(4, Math.max(2, cpuCount - 1));
    if (supportsConcurrency) assert.ok(call.args.includes(`--test-concurrency=${expectedConcurrency}`));
    const std = JSON.parse(call.standard);
    assert.equal(typeof std.socket, 'string');
    assert.match(std.token, /^[a-f0-9]{64}$/);
    if (desktop) {
      const desk = JSON.parse(call.desktop);
      assert.equal(typeof desk.socket, 'string');
      assert.notEqual(desk.socket, std.socket);
      assert.match(desk.token, /^[a-f0-9]{64}$/);
      assert.notEqual(desk.token, std.token);
    } else {
      assert.equal(call.desktop, undefined);
    }
  }
});

test('browser gate includes every browser suite without repeating ordinary Node suites', (t) => {
  const result = interceptedRun(t, { status: 0, signal: null });
  assert.equal(result.status, 0, result.stderr);
  const call = JSON.parse(result.stdout);
  assert.equal(call.command, process.execPath);
  assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(repoRoot));
  assert.equal(call.chrome, process.execPath);
  assert.ok(call.args.includes('--test'));
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major > 18 || (major === 18 && minor >= 19)) {
    assert.ok(call.args.includes('--test-concurrency=2'));
  }
  const files = call.args.filter((arg) => !arg.startsWith('--'));
  assert.equal(new Set(files).size, files.length);
  for (const file of files) assert.ok(fs.existsSync(path.join(repoRoot, file)), file);
  const required = [
    ...fs.readdirSync(path.join(skillRoot, '..', 'test')).filter((file) => file.endsWith('-browser.test.mjs')),
    'sequence-header-clearance.test.mjs', 'semantic-radar.test.mjs', 'viewer-chrome-layout.test.mjs',
  ];
  for (const file of required) assert.ok(files.includes(path.join('test', file)), `${file} must run in the browser gate`);
  for (const file of ['i18n.test.mjs', 'repository-evidence.test.mjs']) {
    assert.ok(!files.includes(path.join('test', file)), `${file} belongs to the ordinary Node gate`);
  }
});

test('browser gate focuses maintained browser suites and supports explicit concurrency', (t) => {
  const files = ['test/i18n-browser.test.mjs', 'test/desktop-reader-browser.test.mjs'];
  const result = interceptedRun(t, { status: 0 }, [files[0], path.join(repoRoot, files[1]),
    ...(supportsConcurrency ? ['--concurrency=1'] : [])]);
  assert.equal(result.status, 0, result.stderr);
  const call = JSON.parse(result.stdout);
  assert.deepEqual(call.args, ['--test', ...(supportsConcurrency ? ['--test-concurrency=1'] : []), ...files.map(file => path.normalize(file))]);
  assert.match(result.stderr, supportsConcurrency ? /2 files, concurrency 1/ : /2 files, concurrency Node default/);
});

test('browser gate forwards a validated test name pattern', (t) => {
  const result = interceptedRun(t, { status: 0 }, ['test/i18n-browser.test.mjs', '--test-name-pattern=locale.*日本語']);
  if (!supportsNamePattern) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /requires Node 18\.11 or newer/);
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).args, [
    '--test', ...(supportsConcurrency ? ['--test-concurrency=2'] : []),
    '--test-name-pattern=locale.*日本語', path.join('test', 'i18n-browser.test.mjs'),
  ]);
});

test('browser gate rejects files outside its inventory and invalid options before launch', (t) => {
  for (const args of [['test/geometry.test.mjs'], ['--concurrency=0'], ['--unknown'],
    ['--test-name-pattern='], ['--test-name-pattern=[']]) {
    const result = interceptedRun(t, { status: 0 }, args);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
  }
});

test('browser inventory can be listed without Chrome or child execution', (t) => {
  const result = spawnSync(process.execPath, [runner, '--list'], {
    encoding: 'utf8', env: { ...process.env, ARCHIFY_CHROME: '' },
  });
  assert.equal(result.status, 0, result.stderr);
  const invocation = JSON.parse(interceptedRun(t, { status: 0 }).stdout);
  assert.deepEqual(result.stdout.trim().split('\n'), invocation.args.filter(arg => !arg.startsWith('--')));
  assert.equal(result.stderr, '');
});

test('selected browser execution still requires Chrome', () => {
  const result = spawnSync(process.execPath, [runner, 'test/i18n-browser.test.mjs'], {
    encoding: 'utf8', env: { ...process.env, ARCHIFY_CHROME: '' },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /require an executable Chrome\/Chromium/);
});

for (const outcome of [{ status: 7, signal: null }, { status: null, signal: 'SIGTERM' }, { status: 0, signal: 'SIGTERM' }]) {
  test(`browser gate propagates child failure (${outcome.signal || outcome.status})`, (t) => {
    const result = interceptedRun(t, outcome);
    assert.equal(result.status, outcome.signal ? 1 : (outcome.status ?? 1));
    if (outcome.signal) assert.match(result.stderr, /terminated by SIGTERM/);
  });
}

test('CI and release share the browser, WebM and website gates', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.scripts['test:browser'], 'node scripts/run-browser-tests.mjs');
  assert.equal(manifest.scripts['test:webm'], 'node test/webm-artifact.smoke.mjs');
  const jobs = parse(fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')).jobs;
  const release = parse(fs.readFileSync(path.join(repoRoot, '.github/workflows/release.yml'), 'utf8')).jobs;
  assert.equal(release[release.release.needs].uses, './.github/workflows/ci.yml');
  const gate = jobs['browser-regression'].steps.find(step => step.name === 'Run shared browser regression gate');
  assert.equal(gate.run, 'pnpm run test:browser --shard=${{ matrix.shard }}/${{ strategy.job-total }}');
  assert.equal(gate['working-directory'], undefined);
  assert.equal(gate.env.CI_BROWSER_PROFILE, '${{ needs.scope.outputs.browserProfile }}');
  assert.equal(gate.env.CI_BROWSER_TESTS, '${{ needs.scope.outputs.browserTests }}');
  const media = jobs['webm-decode'].steps.find(step => step.env?.CI_WEBM_PROFILE);
  assert.equal(media?.env.CI_WEBM_PROFILE, '${{ needs.scope.outputs.webmProfile }}');
  assert.equal(media.run, 'node test/webm-artifact.smoke.mjs "$CI_WEBM_PROFILE"');
  const website = jobs['website-verify'];
  for (const job of [jobs['browser-regression'], jobs['webm-decode'], website]) {
    const setup = job.steps.find(step => step.uses === './.github/actions/setup-chrome');
    const checks = job.steps.filter(step => step.env?.ARCHIFY_CHROME);
    assert.ok(checks.length);
    for (const step of checks) {
      assert.ok(job.steps.indexOf(setup) < job.steps.indexOf(step));
      assert.equal(step.env.ARCHIFY_CHROME, '${{ steps.' + setup.id + '.outputs.chrome-path }}');
    }
  }
});

test('Chrome uses a working system version from 120 onward and otherwise provisions stable Chrome', t => {
  const action = parse(fs.readFileSync(path.join(repoRoot, '.github/actions/setup-chrome/action.yml'), 'utf8'));
  const [probe, fallback] = action.runs.steps;
  assert.equal(fallback.if, "steps.system.outputs.path == ''");
  assert.match(fallback.uses, /^browser-actions\/setup-chrome@[0-9a-f]{40}$/);
  assert.deepEqual(fallback.with, { 'chrome-version': 'stable', 'install-dependencies': true });
  assert.equal(action.outputs['chrome-path'].value, '${{ steps.system.outputs.path || steps.fallback.outputs.chrome-path }}');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-chrome-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const chrome = path.join(directory, 'google-chrome');
  const output = path.join(directory, 'output');
  for (const [version, usable] of [['119.9', false], ['120.0', true], ['150.8', true], ['invalid', false],
    ['broken', false], ['130.0', false]]) {
    fs.writeFileSync(chrome, `#!/bin/sh
      if [ "$1" = --version ]; then
        echo 'Google Chrome ${version}'
        exit ${version === 'broken' ? 1 : 0}
      fi
      exit ${version === '130.0' ? 1 : 0}
    `, { mode: 0o755 });
    fs.writeFileSync(output, '');
    const result = spawnSync('bash', ['-eo', 'pipefail', '-c', `timeout() { [[ "$1" = -k && "$2" = 5 && "$3" = 15 ]] || { echo "unexpected timeout args: $*" >&2; return 2; }; shift 3; "$@"; }
${probe.run}`], {
      encoding: 'utf8', env: { ...process.env, PATH: directory + path.delimiter + process.env.PATH, GITHUB_OUTPUT: output },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(output, 'utf8').trim(), usable ? `path=${chrome}` : '', version);
  }
});

test('WebM checks the sandbox and installs FFmpeg only when absent', () => {
  const jobs = parse(fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')).jobs;
  const steps = jobs['webm-decode'].steps;
  const sandbox = steps.find(step => step.env?.CHROME_PATH);
  assert.match(sandbox.run, /apparmor_restrict_unprivileged_userns/);
  assert.match(sandbox.run, /apparmor_parser -r/);
  assert.match(sandbox.run, /--dump-dom about:blank/);
  assert.doesNotMatch(sandbox.run, /--no-sandbox/);
  const decode = steps.find(step => step.run?.includes('webm-artifact.smoke.mjs'));
  assert.equal(decode.env.ARCHIFY_CHROME, sandbox.env.CHROME_PATH);
  assert.equal(decode.env.ARCHIFY_CHROME_NO_SANDBOX, undefined);
  const install = steps.find(step => step.name === 'Install the WebM decoder');
  for (const installed of [true, false]) {
    const run = spawnSync('bash', ['-e', '-c', `
      command() { [[ "$*" = "-v ffmpeg" ]] && return ${installed ? 0 : 1}; }
      sudo() { echo "$*"; }
      ${install.run}`], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    if (installed) assert.equal(run.stdout, '');
    else assert.match(run.stdout, /apt-get update\napt-get install .* ffmpeg/);
  }
});

test('browser shards are deterministic, nonempty, disjoint and cover the full maintained inventory', (t) => {
  const full = JSON.parse(interceptedRun(t, { status: 0 }).stdout).args.filter(arg => !arg.startsWith('--'));
  const shards = [1, 2, 3, 4, 5, 6].map(index => {
    const result = interceptedRun(t, { status: 0 }, [`--shard=${index}/6`]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, new RegExp(`shard ${index}/6`));
    const files = JSON.parse(result.stdout).args.filter(arg => !arg.startsWith('--'));
    const listed = spawnSync(process.execPath, [runner, `--shard=${index}/6`, '--list'], {
      encoding: 'utf8', env: { ...process.env, ARCHIFY_CHROME: '' },
    });
    assert.equal(listed.status, 0, listed.stderr);
    assert.equal(listed.stderr, '');
    assert.deepEqual(listed.stdout.trim().split('\n'), files);
    assert.ok(files.length > 0);
    return files;
  });
  const sizes = shards.map(files => files.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
  assert.equal(new Set(shards.flat()).size, full.length);
  assert.equal(shards.flat().length, full.length);
  assert.deepEqual(shards.flat().sort(), [...full].sort());
  const owner = file => shards.findIndex(files => files.some(entry => path.basename(entry) === file));
  const heavy = ['explainer-browser', 'i18n-browser', 'visual-check', 'code-analysis-review-browser',
    'packaged-examples-browser', 'desktop-reader-browser'];
  assert.deepEqual(heavy.map(name => owner(`${name}.test.mjs`)).sort(), [0, 1, 2, 3, 4, 5]);
  const split = ['explainer-browser', 'explainer-embeds-browser', 'i18n-browser', 'i18n-locales-browser'];
  const owners = split.map(name => owner(`${name}.test.mjs`));
  assert.ok(owners.every(index => index >= 0));
  assert.equal(new Set(owners).size, split.length);
  assert.notEqual(owner('viewer-chrome-layout.test.mjs'), owner('reader-layout-browser.test.mjs'));
});

test('CI browser profiles preserve the exact Atlas and media test inventories across shards', () => {
  const list = (env = {}, args = []) => spawnSync(process.execPath, [runner, '--list', ...args], {
    encoding: 'utf8', env: { ...process.env, ARCHIFY_CHROME: '', ...env },
  });
  const listedFiles = result => result.stdout.trim().split('\n').map(file => path.basename(file));
  const full = listedFiles(list());
  const cases = [
    [{ CI_BROWSER_PROFILE: 'atlas' }, 4, full.filter(file => file.startsWith('code-analysis-'))],
    [{ CI_STORY_BROWSER_OWNER: 'webm' }, 6, full.filter(file => file !== 'story-browser.test.mjs')],
  ];
  assert.ok(full.includes('story-browser.test.mjs'));
  for (const [env, count, expected] of cases) {
    const shards = Array.from({ length: count }, (_, i) => {
      const result = list(env, [`--shard=${i + 1}/${count}`]);
      assert.equal(result.status, 0, result.stderr);
      const files = listedFiles(result);
      assert.ok(files.every(Boolean));
      return files;
    });
    assert.deepEqual(shards.flat().sort(), expected.sort());
    const separate = names => {
      const owners = names.map(name => shards.findIndex(files => files.includes(`${name}.test.mjs`)));
      assert.ok(owners.every(index => index >= 0), names.join(', '));
      assert.equal(new Set(owners).size, names.length, names.join(', '));
    };
    separate(['code-analysis-review-browser', 'code-analysis-task-browser', 'code-analysis-workbench-browser',
      'code-analysis-browser']);
    if (env.CI_STORY_BROWSER_OWNER === 'webm') {
      separate(['desktop-reader-browser', 'packaged-examples-browser', 'visual-check', 'export-browser']);
      separate(['visual-check', 'motion-governor-browser', 'viewer-camera-browser', 'export-browser']);
      separate(['explainer-browser', 'explainer-embeds-browser', 'i18n-browser', 'i18n-locales-browser']);
      separate(['export-browser', 'export-cleanup-browser', 'export-filename-browser', 'export-selection-browser']);
      separate(['joint-layout-browser', 'export-selection-browser', 'export-browser', 'visual-check']);
    }
  }
  for (const env of [{ CI_BROWSER_PROFILE: 'atals' }, { CI_STORY_BROWSER_OWNER: 'unknown' }]) {
    assert.notEqual(list(env).status, 0);
  }
  const ci = parse(fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')).jobs;
  const browser = job => job.steps.find(step => step.name === 'Run shared browser regression gate');
  assert.equal(browser(ci['browser-regression']).env.CI_BROWSER_PROFILE, '${{ needs.scope.outputs.browserProfile }}');
  assert.equal(browser(ci['browser-regression']).env.CI_BROWSER_TESTS, '${{ needs.scope.outputs.browserTests }}');
  assert.equal(ci.scope.outputs.browserTests, '${{ steps.classify.outputs.browserTests }}');
  assert.equal(browser(ci['browser-regression']).env.CI_STORY_BROWSER_OWNER,
    "${{ needs.scope.outputs.webm == 'true' && needs.scope.outputs.webmProfile != 'viewer' && 'webm' || 'browser' }}");
});

test('changed browser profile runs only maintained suites and rejects invalid selections before launch', () => {
  const files = ['test/i18n-browser.test.mjs', 'test/export-browser.test.mjs',
    'test/desktop-reader-browser.test.mjs', 'test/viewer-chrome-layout.test.mjs'];
  const run = (selection, args = []) => spawnSync(process.execPath, [runner, ...args], {
    encoding: 'utf8', env: {
      ...process.env, ARCHIFY_CHROME: '', CI_BROWSER_PROFILE: 'changed',
      CI_BROWSER_TESTS: selection, CI_STORY_BROWSER_OWNER: 'webm',
    },
  });
  const listed = run(JSON.stringify(files), ['--list', '--shard=1/1']);
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(listed.stdout.trim().split('\n').sort(), files.map(file => path.normalize(file)).sort());
  assert.match(run(JSON.stringify(files), ['--shard=1/1']).stderr, /require an executable Chrome\/Chromium/);
  const larger = [...files, 'test/story-choreography-browser.test.mjs', 'test/reader-layout-browser.test.mjs',
    'test/motion-governor-browser.test.mjs'];
  for (const count of [2, 3, 4]) {
    const acrossShards = Array.from({ length: count }, (_, i) => {
      const result = run(JSON.stringify(larger), ['--list', `--shard=${i + 1}/${count}`]);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim().split('\n');
    });
    assert.ok(acrossShards.every(shard => shard.length > 0));
    assert.deepEqual(acrossShards.flat().sort(), larger.map(file => path.normalize(file)).sort());
  }
  const heavy = ['visual-check', 'desktop-reader-browser', 'reader-layout-browser', 'packaged-examples-browser']
    .map(name => `test/${name}.test.mjs`);
  const focused = [...heavy, 'test/workflow-edge-label-contrast-browser.test.mjs', 'test/motion-governor-browser.test.mjs'];
  for (let index = 1; index <= 4; index++) {
    const shard = run(JSON.stringify(focused), ['--list', `--shard=${index}/4`]);
    assert.equal(shard.status, 0, shard.stderr);
    const paths = shard.stdout.trim().split('\n');
    assert.equal(heavy.filter(file => paths.includes(path.normalize(file))).length, 1);
  }
  for (const selection of ['', '[]', 'false', 'garbage', '["test/story-browser.test.mjs"]',
    '["test/missing-browser.test.mjs"]', '["test/geometry.test.mjs"]', JSON.stringify([files[0], files[0]])]) {
    const result = run(selection, ['--list', '--shard=1/1']);
    assert.equal(result.status, 1, selection);
    assert.equal(result.stdout, '', selection);
  }
});

test('browser shards reject invalid, duplicate, empty or partially selected coverage before launch', (t) => {
  for (const args of [
    ['--shard'], ['--shard=0/2'], ['--shard=1/0'], ['--shard=3/2'],
    ['--shard=01/2'], ['--shard=1/2.0'], ['--shard=1/999'],
    ['--shard=1/9007199254740992'], ['--shard=1/2', '--shard=2/2'],
    ['--shard=1/2', 'test/i18n-browser.test.mjs'],
    ['--shard=1/2', '--test-name-pattern=locale'],
  ]) {
    const result = interceptedRun(t, { status: 0 }, args);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '', 'invalid sharding must never start child tests');
  }
});

test('sharded browser gates retain Chrome requirements and propagate child failures', (t) => {
  const unavailable = spawnSync(process.execPath, [runner, '--shard=1/2'], {
    encoding: 'utf8', env: { ...process.env, ARCHIFY_CHROME: '' },
  });
  assert.equal(unavailable.status, 1);
  assert.match(unavailable.stderr, /require an executable Chrome\/Chromium/);
  for (const outcome of [{ status: 7 }, { status: null }, { status: 0, signal: 'SIGTERM' }]) {
    const result = interceptedRun(t, outcome, ['--shard=2/2']);
    assert.equal(result.status, outcome.signal ? 1 : (outcome.status ?? 1));
  }
});

test('CI media gates fail closed and run only for their affected responsibility', () => {
  const jobs = parse(fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')).jobs;
  assert.equal(jobs['browser-regression'].strategy['fail-fast'], false);
  assert.equal(jobs.scope.outputs.browserShards, '${{ steps.classify.outputs.browserShards }}');
  assert.equal(jobs['browser-regression'].strategy.matrix.shard, '${{ fromJSON(needs.scope.outputs.browserShards) }}');
  for (const [name, flag] of [['browser-regression', 'browser'], ['webm-decode', 'webm']]) {
    const job = jobs[name];
    assert.equal(job.needs, 'scope');
    assert.equal(job.if, `needs.scope.result == 'success' && needs.scope.outputs.${flag} == 'true'`);
    assert.ok(job.steps.every(step => step.if === undefined), `${name} runs every step when requested`);
  }
  const aggregate = jobs['webm-artifact'];
  assert.deepEqual(aggregate.needs, ['scope', 'browser-regression', 'webm-decode']);
  assert.equal(aggregate.if, 'always() && !cancelled()');
  const step = aggregate.steps[0];
  assert.equal(step.env.SCOPE_RESULT, '${{ needs.scope.result }}');
  assert.equal(step.env.CI_SCOPE, '${{ needs.scope.outputs.scope }}');
  assert.equal(step.env.CI_BROWSER, '${{ needs.scope.outputs.browser }}');
  assert.equal(step.env.CI_BROWSER_PROFILE, '${{ needs.scope.outputs.browserProfile }}');
  assert.equal(step.env.CI_WEBM, '${{ needs.scope.outputs.webm }}');
  assert.equal(step.env.CI_WEBM_PROFILE, '${{ needs.scope.outputs.webmProfile }}');
  assert.equal(step.env.CI_CODE_ANALYSIS, '${{ needs.scope.outputs.codeAnalysis }}');
  assert.equal(step.env.BROWSER_RESULT, '${{ needs.browser-regression.result }}');
  assert.equal(step.env.WEBM_RESULT, '${{ needs.webm-decode.result }}');
  const runAggregate = overrides => spawnSync('bash', ['-e', '-u', '-o', 'pipefail', '-c', step.run], {
    encoding: 'utf8', env: {
      ...process.env, SCOPE_RESULT: 'success', CI_SCOPE: 'full', CI_BROWSER: 'true',
      CI_BROWSER_PROFILE: 'full', CI_WEBM: 'true', CI_WEBM_PROFILE: 'full', CI_CODE_ANALYSIS: 'false',
      BROWSER_RESULT: 'success', WEBM_RESULT: 'success', ...overrides,
    },
  });
  for (const [scope, profile, browser, webm, media = 'full'] of [
    ['docs', 'full', false, false], ['full', 'full', true, true], ['full', 'full', true, false],
    ['core', 'full', true, true, 'viewer'], ['core', 'full', true, true, 'story'],
    ['core', 'full', false, true, 'story'],
    ['core', 'full', false, false], ['core', 'full', false, true],
    ['core', 'full', true, false], ['core', 'full', true, true],
    ['core', 'atlas', true, false], ['core', 'changed', true, false], ['core', 'changed', true, true],
  ]) {
    const plan = {
      CI_SCOPE: scope, CI_BROWSER_PROFILE: profile, CI_BROWSER: String(browser), CI_WEBM: String(webm), CI_WEBM_PROFILE: media,
      BROWSER_RESULT: browser ? 'success' : 'skipped', WEBM_RESULT: webm ? 'success' : 'skipped',
    };
    assert.equal(runAggregate(plan).status, 0, JSON.stringify(plan));
    for (const key of ['SCOPE_RESULT', 'BROWSER_RESULT', 'WEBM_RESULT']) {
      for (const result of ['success', 'failure', 'skipped', 'cancelled', '']) {
        const expected = result === (plan[key] ?? 'success') ? 0 : 1;
        assert.equal(runAggregate({ ...plan, [key]: result }).status, expected,
          `${JSON.stringify(plan)} with ${key}=${result}`);
      }
    }
  }
  const analysisPlan = { CI_CODE_ANALYSIS: 'true', CI_SCOPE: 'core', CI_BROWSER_PROFILE: 'atlas', CI_BROWSER: 'true',
    CI_WEBM: 'false', CI_WEBM_PROFILE: 'full', BROWSER_RESULT: 'success', WEBM_RESULT: 'skipped' };
  assert.equal(runAggregate(analysisPlan).status, 0);
  for (const [key, value] of [['CI_SCOPE', 'full'], ['CI_BROWSER_PROFILE', 'full'], ['CI_BROWSER', 'false'],
    ['CI_WEBM', 'true'], ['WEBM_RESULT', 'success'], ['BROWSER_RESULT', 'skipped']]) {
    assert.equal(runAggregate({ ...analysisPlan, [key]: value }).status, 1, `${key}=${value}`);
  }
  for (const plan of [
    { CI_SCOPE: '' }, { CI_SCOPE: 'unknown' }, { CI_SCOPE: 'docs' },
    { CI_BROWSER: '' }, { CI_WEBM: '' }, { CI_BROWSER_PROFILE: '' },
    { CI_BROWSER: 'false', BROWSER_RESULT: 'skipped' }, { CI_WEBM_PROFILE: '' },
    { CI_WEBM_PROFILE: 'viewer' }, { CI_SCOPE: 'core', CI_WEBM_PROFILE: 'unknown' },
    { CI_SCOPE: 'core', CI_WEBM: 'false', WEBM_RESULT: 'skipped', CI_WEBM_PROFILE: 'story' },
    { CI_BROWSER_PROFILE: 'changed' }, { CI_BROWSER_PROFILE: 'atlas' },
    { CI_SCOPE: 'core', CI_BROWSER_PROFILE: 'unknown' },
    { CI_SCOPE: 'core', CI_BROWSER: 'false', BROWSER_RESULT: 'skipped', CI_BROWSER_PROFILE: 'changed' },
    { CI_SCOPE: 'core', CI_BROWSER_PROFILE: 'atlas' },
    { CI_SCOPE: 'core', CI_WEBM: '0', WEBM_RESULT: 'skipped' },
  ]) {
    assert.equal(runAggregate(plan).status, 1, JSON.stringify(plan));
  }
});


test('website browser shards cover every real Chrome suite exactly once without probing Chrome to list', () => {
  const cwd = path.join(repoRoot, 'website');
  const manifest = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  assert.equal(manifest.scripts['test:browser'], 'node scripts/run-browser-tests.mjs');
  const list = (...args) => spawnSync(process.execPath, ['scripts/run-browser-tests.mjs', '--list', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, ARCHIFY_SITE_INTEGRATION: '1', ARCHIFY_CHROME: '' },
  });
  const files = (...args) => {
    const result = list(...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split(/\r?\n/);
  };
  const expected = fs.readdirSync(path.join(cwd, 'test'))
    .filter(file => file.endsWith('.test.mjs') && fs.readFileSync(path.join(cwd, 'test', file), 'utf8').includes('real Chrome'))
    .map(file => `test/${file}`);
  expected.push('../test/site-language-continuity.test.mjs');
  assert.ok(expected.includes('test/community-browser.test.mjs'));
  assert.deepEqual(files().sort(), expected.sort());
  const shards = [1, 2].map(index => files(`--shard=${index}/2`));
  const sizes = shards.map(shard => shard.length);
  assert.ok(sizes.every(size => size > 0));
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
  assert.deepEqual(shards.flat().sort(), expected);
  assert.notEqual(shards.findIndex(shard => shard.includes('test/agent-diagrams-browser.test.mjs')),
    shards.findIndex(shard => shard.includes('../test/site-language-continuity.test.mjs')));
  for (const invalid of [['--shard=0/2'], ['--shard=3/2'], [`--shard=1/${expected.length + 1}`], ['--shard=01/2'],
    ['--shard=1/2', '--shard=2/2'], ['--shard=1/2', 'test/gallery-browser.test.mjs'], ['--unknown']]) {
    const result = list(...invalid);
    assert.equal(result.status, 1, invalid.join(' '));
    assert.equal(result.stdout, '');
  }
});

test('website CI runs both browser shards and preserves one evidence artifact per target', () => {
  const jobs = parse(fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8')).jobs;
  const verify = jobs['website-verify'];
  assert.equal(verify.strategy['fail-fast'], false);
  assert.deepEqual(verify.strategy.matrix.shard, [1, 2]);
  const checks = verify.steps.find(step => step.run?.includes('pnpm run check'));
  assert.equal(checks.if, "matrix.shard == 'checks'");
  assert.doesNotMatch(checks.run, /test:browser|ARCHIFY_SITE_INTEGRATION=1/);
  assert.notEqual(checks.env?.ARCHIFY_SITE_INTEGRATION, '1');
  for (const step of [
    verify.steps.find(step => step.uses === './.github/actions/setup-chrome'),
    verify.steps.find(step => step.id === 'zh-font-cache'),
    verify.steps.find(step => step.run?.includes('fonts-noto-cjk')),
  ]) {
    assert.ok(step, 'website browser shards require Chrome and Chinese fonts');
    assert.equal(step.if, "matrix.shard != 'checks'", step.name ?? step.id);
  }
  const gate = verify.steps.find(step => step.env?.ARCHIFY_SITE_ROOT?.endsWith('/website/dist'));
  assert.equal(gate.if, "matrix.target == 'pages' && matrix.shard != 'checks'");
  assert.equal(gate.run, 'pnpm run test:browser --shard=${{ matrix.shard }}/2');
  assert.equal(gate['working-directory'], 'website');
  assert.equal(gate.env.ARCHIFY_SITE_INTEGRATION, '1');
  const results = verify.steps.find(step => step.with?.name?.startsWith('website-results-'));
  assert.equal(results.if, 'always()');
  assert.equal(results.with.name, 'website-results-${{ matrix.target }}-${{ matrix.shard }}');
  const collect = jobs.website.steps.find(step => step.with?.pattern);
  assert.equal(collect.with.pattern, 'website-results-${{ matrix.target }}-*');
  assert.equal(collect.with['merge-multiple'], true);
  const evidence = jobs.website.steps.find(step => step.with?.name?.startsWith('website-homepage-evidence'));
  assert.equal(evidence.if, 'always()');
  assert.equal(evidence.with.name, "website-homepage-evidence${{ matrix.target == 'cloudflare' && '-cloudflare' || '' }}");
  assert.equal(evidence.with.path, 'website/.browser-evidence');
  assert.equal(collect.with.path, evidence.with.path);
});
