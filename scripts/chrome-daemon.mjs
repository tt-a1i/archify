import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  browserEnvironment, chromeVisualBrowserArgs, stopChromeProcess,
} from '../archify/bin/visual-check-browser.mjs';
import { CHROME_STARTUP_TIMEOUT_MS } from '../archify/bin/visual-check-constants.mjs';
import { createOwnedTempDirectory } from '../archify/renderers/shared/owned-temp-directory.mjs';

// Test-only Blink settings for headless hosts with no physical mouse.
export const pointerSettings = '--blink-settings=availableHoverTypes=2,primaryHoverType=2,availablePointerTypes=4,primaryPointerType=4';

export function daemonEnabled() {
  return typeof WebSocket === 'function' && process.env.ARCHIFY_CHROME_NO_DAEMON !== '1';
}

function waitForEndpoint(child, signal) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => fail('startup timed out'), CHROME_STARTUP_TIMEOUT_MS);
    const abort = () => fail('startup interrupted');
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      child.stderr.off('data', read);
      child.off('exit', exited);
    }
    function fail(reason) {
      finish();
      reject(new Error(`Chrome daemon ${reason}\n${stderr.trim()}`));
    }
    function exited(code, signal) {
      fail(`exited before startup (${signal ?? code})`);
    }
    function read(chunk) {
      stderr = (stderr + chunk).slice(-8000);
      const match = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+)\s/.exec(stderr);
      if (match) {
        finish();
        resolve(match[1]);
      }
    }
    signal?.addEventListener('abort', abort, { once: true });
    child.once('error', error => fail(error.message));
    child.once('exit', exited);
    child.stderr.once('error', error => fail(error.message));
    child.stderr.setEncoding('utf8').on('data', read);
  });
}

export async function startChromeDaemon(chrome, { desktop = false, signal } = {}) {
  signal?.throwIfAborted();
  const profile = createOwnedTempDirectory('archify-chrome-daemon-');
  let child;
  let stopping;
  async function stop() {
    if (child?.pid && !await stopChromeProcess(child, null, 2000)) {
      throw new Error(`Chrome daemon did not exit. Retained profile ${profile.path}`);
    }
    child?.stderr.destroy();
    await profile.cleanup();
  }
  try {
    const args = chromeVisualBrowserArgs(profile.path);
    args[args.indexOf('--remote-debugging-pipe')] = '--remote-debugging-port=0';
    if (desktop) args.unshift(pointerSettings);
    child = spawn(chrome, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: browserEnvironment(process.env, process.platform),
    });
    const url = await waitForEndpoint(child, signal);
    return { url, pid: child.pid, profileRoot: profile.path, stop: () => stopping ??= stop() };
  } catch (error) {
    await stop();
    throw error;
  }
}

// Keep the parent event loop live to drain Chrome stderr and handle signals
// while node --test runs its per-file children.
export async function runBrowserTests(args, { chrome, cwd, desktop = false, env = {} }) {
  const childEnv = { ...process.env, ...env };
  delete childEnv.ARCHIFY_CHROME_WS_URL;
  delete childEnv.ARCHIFY_CHROME_DESKTOP_WS_URL;
  if (chrome) childEnv.ARCHIFY_CHROME = chrome;
  const controller = new AbortController();
  let standard;
  let pointer;
  let tests;
  function interrupt(signal) {
    controller.abort();
    tests?.kill(signal);
  }
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    if (chrome && daemonEnabled()) {
      standard = await startChromeDaemon(chrome, { signal: controller.signal });
      childEnv.ARCHIFY_CHROME_WS_URL = standard.url;
      if (desktop) {
        pointer = await startChromeDaemon(chrome, { desktop, signal: controller.signal });
        childEnv.ARCHIFY_CHROME_DESKTOP_WS_URL = pointer.url;
      }
    }
    controller.signal.throwIfAborted();
    tests = spawn(process.execPath, args, { cwd, env: childEnv, stdio: 'inherit' });
    const [status, signal] = await once(tests, 'close');
    if (signal) console.error(`browser test runner terminated by ${signal}`);
    return signal || controller.signal.aborted ? 1 : (status ?? 1);
  } finally {
    try {
      await Promise.all([standard?.stop(), pointer?.stop()]);
    } finally {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', interrupt);
    }
  }
}
