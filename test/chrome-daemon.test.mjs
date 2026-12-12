import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { ChromeVisualBrowser, findChrome, PipeCdp } from '../archify/bin/visual-check-browser.mjs';
import { daemonEnabled, startChromeDaemon } from '../scripts/chrome-daemon.mjs';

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
  setEnv(t, 'ARCHIFY_CHROME_WS_URL', 'invalid');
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

test('shared Chrome isolates same-origin state and emulation and releases contexts, process and profile', {
  skip: chrome && daemonEnabled() ? false : 'Set ARCHIFY_CHROME and enable native WebSocket for daemon coverage.',
}, async t => {
  const daemon = await startChromeDaemon(chrome);
  t.after(() => daemon.stop());
  setEnv(t, 'ARCHIFY_CHROME_WS_URL', daemon.url);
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
