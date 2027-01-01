import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ChromeVisualBrowser, findChrome, PipeCdp } from '../archify/bin/visual-check-browser.mjs';
import { daemonEnabled, runBrowserTests, startChromeDaemon } from '../scripts/chrome-daemon.mjs';

const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

function setEnv(t, name, value) {
  const previous = process.env[name];
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
  process.env[name] = value;
}

test('custom launches, offline font checks and visual-check fault injection never use a daemon', async t => {
  // A bogus endpoint makes accidental reuse fail even without Chrome installed.
  setEnv(t, 'ARCHIFY_CHROME', process.execPath);
  setEnv(t, 'ARCHIFY_CHROME_DAEMON', 'invalid');
  setEnv(t, 'ARCHIFY_CHROME_NO_DAEMON', '0');
  let injected = false;
  const spawnImpl = (command, args, options) => {
    injected = true;
    assert.ok(args.includes('--remote-debugging-pipe'));
    return spawn(command, ['-e', 'process.exit(1)'], options);
  };
  for (const options of [{ spawnImpl }, { env: process.env }, { userDataDir: 'custom' }, { isolatedProcess: true }]) {
    const browser = new ChromeVisualBrowser(process.execPath, options);
    try {
      assert.ok(browser.cdp instanceof PipeCdp);
      await assert.rejects(browser.sessionPromise);
    } finally {
      await browser.close();
    }
  }
  assert.ok(injected);
});

test('auto-discovered macOS desktop Chrome preserves Codex sandbox guard with or without daemon', async () => {
  const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  await assert.rejects(
    startChromeDaemon(macChrome, { platform: 'darwin', env: { CODEX_SANDBOX: 'seatbelt' } }),
    /macOS Codex sandbox/,
  );
  if (process.platform === 'darwin') {
    const previousChrome = process.env.ARCHIFY_CHROME;
    const previousSandbox = process.env.CODEX_SANDBOX;
    const previousNoDaemon = process.env.ARCHIFY_CHROME_NO_DAEMON;
    delete process.env.ARCHIFY_CHROME;
    process.env.CODEX_SANDBOX = 'seatbelt';
    try {
      for (const noDaemon of ['0', '1']) {
        process.env.ARCHIFY_CHROME_NO_DAEMON = noDaemon;
        await assert.rejects(
          runBrowserTests(['--version'], { chrome: macChrome, cwd: process.cwd(), explicitChrome: false }),
          /macOS Codex sandbox/,
        );
      }
    } finally {
      if (previousChrome === undefined) delete process.env.ARCHIFY_CHROME;
      else process.env.ARCHIFY_CHROME = previousChrome;
      if (previousSandbox === undefined) delete process.env.CODEX_SANDBOX;
      else process.env.CODEX_SANDBOX = previousSandbox;
      if (previousNoDaemon === undefined) delete process.env.ARCHIFY_CHROME_NO_DAEMON;
      else process.env.ARCHIFY_CHROME_NO_DAEMON = previousNoDaemon;
    }
  }
});

test('daemon Chrome launches with fontconfig hinting pinned off', {
  skip: process.platform === 'win32' ? 'fake Chrome is a POSIX script' : false,
}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-daemon-fontconfig-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const base = path.join(dir, 'host-fonts.conf');
  fs.writeFileSync(base, '<fontconfig/>\n');
  const record = path.join(dir, 'record.json');
  const fakeChrome = path.join(dir, 'fake-chrome');
  fs.writeFileSync(fakeChrome, `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(process.env.ARCHIFY_TEST_RECORD, JSON.stringify({
  fontconfigFile: process.env.FONTCONFIG_FILE,
  content: fs.readFileSync(process.env.FONTCONFIG_FILE, 'utf8'),
}));
process.exit(1);
`);
  fs.chmodSync(fakeChrome, 0o755);
  await assert.rejects(startChromeDaemon(fakeChrome, {
    platform: 'linux',
    env: { ...process.env, FONTCONFIG_FILE: base, ARCHIFY_TEST_RECORD: record },
  }));
  const launched = JSON.parse(fs.readFileSync(record, 'utf8'));
  assert.notEqual(launched.fontconfigFile, base);
  assert.ok(launched.content.includes(`<include ignore_missing="yes">${base}</include>`));
  assert.ok(launched.content.indexOf('hintnone') > launched.content.indexOf('</include>'));
});

test('shared Chrome isolates same-origin state and emulation and releases contexts, process and profile', {
  skip: chrome && daemonEnabled() ? false : 'Set ARCHIFY_CHROME and enable the Chrome daemon for coverage.',
}, async t => {
  const daemon = await startChromeDaemon(chrome);
  t.after(() => daemon.stop());
  // Unauthenticated or wrong-token callers must be rejected immediately.
  const rogue = net.createConnection(daemon.socketPath);
  rogue.write(`${JSON.stringify({ auth: '0'.repeat(64) })}\0`);
  const [rogueData] = await Promise.all([
    new Promise((resolve) => {
      let buf = '';
      rogue.on('data', (chunk) => { buf += chunk; });
      rogue.once('close', () => resolve(buf));
      rogue.on('error', () => {});
    }),
  ]);
  assert.equal(rogueData, '');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(daemon.socketPath).mode & 0o777, 0o600);
  }
  setEnv(t, 'ARCHIFY_CHROME_DAEMON', daemon.endpoint);
  const server = http.createServer((req, res) => res.end('<!doctype html><title>shared origin</title>'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/`;
  const first = new ChromeVisualBrowser(chrome);
  const second = new ChromeVisualBrowser(chrome);
  t.after(() => Promise.all([first.close(), second.close()]));

  async function navigate(browser) {
    const session = await browser.sessionPromise;
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    await Promise.all([loaded, browser.cdp.send('Page.navigate', { url }, session)]);
  }
  async function evaluate(browser, expression) {
    const result = await browser.cdp.send('Runtime.evaluate', { expression, returnByValue: true }, await browser.sessionPromise);
    assert.equal(result.exceptionDetails, undefined);
    return result.result.value;
  }
  async function configure(browser, width, theme) {
    await navigate(browser);
    const session = await browser.sessionPromise;
    await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height: 720, deviceScaleFactor: 1, mobile: false,
    }, session);
    await browser.cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: theme }],
    }, session);
    await evaluate(browser, `localStorage.theme = "${theme}"; document.cookie = "theme=${theme}"`);
  }

  await Promise.all([configure(first, 640, 'light'), configure(second, 1280, 'dark')]);
  const contexts = async () => (await second.cdp.send('Target.getBrowserContexts')).browserContextIds.sort();
  assert.notEqual(first.browserContextId, second.browserContextId);
  assert.deepEqual(await contexts(), [first.browserContextId, second.browserContextId].sort());
  const state = '[localStorage.theme, document.cookie, innerWidth, matchMedia("(prefers-color-scheme: dark)").matches]';
  assert.deepEqual(await evaluate(first, state), ['light', 'theme=light', 640, false]);
  assert.deepEqual(await evaluate(second, state), ['dark', 'theme=dark', 1280, true]);
  await first.resetPage();
  await navigate(first);
  assert.deepEqual(await evaluate(first, '[localStorage.theme, document.cookie]'), ['light', 'theme=light']);
  // Enabling download notifications in one context must survive another browser attaching.
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dl-'));
  t.after(() => fs.rmSync(downloadDir, { recursive: true, force: true }));
  await first.cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allowAndName', downloadPath: downloadDir, eventsEnabled: true,
  });
  const third = new ChromeVisualBrowser(chrome);
  t.after(() => third.close());
  await third.sessionPromise;
  const started = first.cdp.waitFor('Browser.downloadWillBegin', undefined, 5000);
  await evaluate(first, '(() => { const a = document.createElement("a"); a.href = "data:text/plain,ok"; a.download = "probe.txt"; a.click(); return true; })()');
  const dl = await started;
  assert.ok(dl.guid);
  await third.close();
  await assert.rejects(first.cdp.send('Browser.close'), /shared Chrome/);
  await Promise.all([first.close(), first.close()]);
  assert.deepEqual(await contexts(), [second.browserContextId]);
  assert.deepEqual(await evaluate(second, state), ['dark', 'theme=dark', 1280, true]);
  await second.close();
  process.kill(daemon.pid, 0);
  assert.ok(fs.existsSync(daemon.profileRoot));
  await daemon.stop();
  assert.throws(() => process.kill(daemon.pid, 0), { code: 'ESRCH' });
  assert.equal(fs.existsSync(daemon.profileRoot), false);
});
