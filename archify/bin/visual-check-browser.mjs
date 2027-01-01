import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createOwnedTempDirectory } from '../renderers/shared/owned-temp-directory.mjs';
import { sameEntry } from '../renderers/shared/path-semantics.mjs';
import { REMOVE_UPDATE_NOTICE_SCRIPT } from './update-notice.mjs';
import {
  CHROME_NO_SANDBOX_ENV,
  CHROME_STARTUP_TIMEOUT_MS,
} from './visual-check-constants.mjs';
import { inspectNativePrimaryLabels, visibleInDiagram } from './visual-check-metrics.mjs';

function executable(file, platform = process.platform) {
  if (!file) return null;
  try {
    fs.accessSync(file, platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
    return path.resolve(file);
  } catch {
    return null;
  }
}

function findOnPath(command, env, platform, resolveExecutable) {
  // Use the target platform's path grammar, not the host's: these candidates
  // are checked through an injected platform (see the findChrome tests), and
  // the host `path` object on Windows would join POSIX directories with
  // backslashes and split PATH on ';'.
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  const directories = String(env.PATH || '').split(pathApi.delimiter).filter(Boolean);
  const extensions = platform === 'win32'
    ? String(env.PATHEXT || '.EXE').split(';').filter((ext) => /^\.exe$/i.test(ext))
    : [''];
  const executableExtensions = platform === 'win32' && !extensions.length ? ['.EXE'] : extensions;
  for (const directory of directories) {
    for (const extension of executableExtensions) {
      const candidate = pathApi.join(directory, `${command}${extension}`);
      const resolved = resolveExecutable(candidate, platform);
      if (resolved) return resolved;
    }
  }
  return null;
}

export function findChrome({
  env = process.env,
  platform = process.platform,
  resolveExecutable = executable,
} = {}) {
  // Windows environment names are case-insensitive, including when callers
  // provide a plain object instead of the special process.env object.
  if (platform === 'win32') {
    env = Object.fromEntries(Object.entries(env).map(([name, value]) => [name.toUpperCase(), value]));
  }
  if (Object.prototype.hasOwnProperty.call(env, 'ARCHIFY_CHROME')) {
    return resolveExecutable(env.ARCHIFY_CHROME, platform);
  }

  const fixed = [];
  const commands = [];
  if (platform === 'darwin') {
    fixed.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else if (platform === 'win32') {
    const pathApi = path.win32;
    for (const root of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)) {
      fixed.push(
        pathApi.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        pathApi.join(root, 'Chromium', 'Application', 'chrome.exe'),
      );
    }
    commands.push('chrome', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser');
  } else {
    commands.push('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser');
  }

  for (const candidate of fixed) {
    const resolved = resolveExecutable(candidate, platform);
    if (resolved) return resolved;
  }
  for (const command of commands) {
    const resolved = findOnPath(command, env, platform, resolveExecutable);
    if (resolved) return resolved;
  }
  // Preserve every Chrome/Chromium candidate's priority, including portable
  // PATH installations, before falling back to Windows' bundled browser.
  if (platform === 'win32') {
    for (const root of [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA].filter(Boolean)) {
      const candidate = path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
      const resolved = resolveExecutable(candidate, platform);
      if (resolved) return resolved;
    }
    return findOnPath('msedge', env, platform, resolveExecutable);
  }
  // macOS and Linux: probe Edge behind every Chrome/Chromium candidate, the
  // same way Windows does. #920 asked for `microsoft-edge`,
  // `microsoft-edge-stable`, and the macOS application bundle.
  if (platform === 'darwin') {
    const edgeApp = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
    const resolved = resolveExecutable(edgeApp, platform);
    if (resolved) return resolved;
  }
  for (const command of ['microsoft-edge', 'microsoft-edge-stable']) {
    const resolved = findOnPath(command, env, platform, resolveExecutable);
    if (resolved) return resolved;
  }
  return null;
}

class Cdp {
  nextId = 1;
  pending = new Map();
  waiters = [];
  subscribers = new Set();

  dispatch(message) {
    if (message.id) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result || {});
      return;
    }
    for (const subscriber of this.subscribers) subscriber(message);
    for (const waiter of [...this.waiters]) {
      if (waiter.method !== message.method) continue;
      if (waiter.sessionId && waiter.sessionId !== message.sessionId) continue;
      clearTimeout(waiter.timer);
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      waiter.resolve(message.params || {});
    }
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 15000) {
    const id = this.nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const error = new Error(`${method}: timed out after ${timeoutMs}ms`);
        error.code = 'ERR_CHROME_CDP_TIMEOUT';
        error.method = method;
        reject(this.failure('protocol timeout', error));
      }, timeoutMs);
      const pending = {
        method, resolve, reject, timer, writeCompleted: false, transportError: null,
        fail: (error) => {
          if (!this.pending.delete(id)) return;
          clearTimeout(timer);
          const failure = new Error(error.message, { cause: error });
          failure.code = error.code;
          failure.method = method;
          failure.transportStage = error.transportStage;
          failure.writeCompleted = pending.writeCompleted;
          reject(failure);
        },
      };
      this.pending.set(id, pending);
      this.write(message, pending);
    });
  }

  waitFor(method, sessionId, timeoutMs = 15000) {
    let waiter;
    const promise = new Promise((resolve, reject) => {
      waiter = { method, sessionId, resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        reject(this.failure('event timeout', new Error(`${method}: event timed out after ${timeoutMs}ms`)));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
    promise.cancel = () => {
      const index = this.waiters.indexOf(waiter);
      if (index >= 0) this.waiters.splice(index, 1);
      clearTimeout(waiter.timer);
    };
    return promise;
  }

  failAll(error) {
    for (const pending of this.pending.values()) {
      // Chrome can close a pipe before Node calls back for the Browser.close
      // write. Keep that command until the write succeeds, fails, or times out.
      if (pending.method === 'Browser.close' && !pending.writeCompleted && isTransportEnd(error)) {
        pending.transportError ??= error;
      } else {
        pending.fail(error);
      }
    }
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.waiters = [];
  }
}

export class PipeCdp extends Cdp {
  constructor(child, { failureDetails = () => '' } = {}) {
    super();
    this.child = child;
    this.failureDetails = failureDetails;
    this.buffer = '';
    this.receivedBytes = 0;
    this.receivedMessages = 0;
    this.completedWrites = 0;
    this.writtenBytes = 0;
    this.writePipe = child.stdio[3];
    this.readPipe = child.stdio[4];
    this.readPipe.setEncoding('utf8');
    this.readPipe.on('data', (chunk) => this.consume(chunk));
    this.writePipe.on('error', (error) => this.failAll(this.failure('write pipe', error)));
    this.readPipe.on('error', (error) => this.failAll(this.failure('read pipe', error)));
    this.readPipe.once('end', () => this.failAll(this.failure('read pipe', new Error('stream ended'))));
    this.readPipe.once('close', () => this.failAll(this.failure('read pipe', new Error('stream closed'))));
    this.writePipe.once('close', () => this.failAll(this.failure('write pipe', new Error('stream closed'))));
    child.on('error', (error) => this.failAll(this.failure('process launch', error)));
    const onExit = (code, signal) => {
      const ending = signal ? `signal ${signal}` : `exit code ${code}`;
      this.failAll(this.failure('process exit', new Error(`Chrome closed with ${ending}`)));
    };
    child.once('exit', onExit);
    child.once('close', onExit);
  }

  failure(stage, error) {
    const code = error?.code ? ` [${error.code}]` : '';
    const details = this.failureDetails();
    const failure = new Error([
      `Chrome DevTools ${stage} failed: ${error?.message || String(error)}${code}`,
      details,
      `Chrome transport: Node ${process.version}, libuv ${process.versions.uv}, ${process.platform}; pid=${this.child.pid ?? 'unavailable'}, exitCode=${this.child.exitCode}, signalCode=${this.child.signalCode}.`,
      `Chrome read pipe: readable=${this.readPipe.readable}, ended=${this.readPipe.readableEnded}, destroyed=${this.readPipe.destroyed}, receivedBytes=${this.receivedBytes}, messages=${this.receivedMessages}, bufferedBytes=${Buffer.byteLength(this.buffer)}.`,
      `Chrome write pipe: writable=${this.writePipe.writable}, ended=${this.writePipe.writableEnded}, destroyed=${this.writePipe.destroyed}, completedWrites=${this.completedWrites}, writtenBytes=${this.writtenBytes}, bufferedBytes=${this.writePipe.writableLength}.`,
    ].filter(Boolean).join('\n'));
    if (error?.code) failure.code = error.code;
    if (error?.method) failure.method = error.method;
    failure.transportStage = stage;
    return failure;
  }

  consume(chunk) {
    this.receivedBytes += Buffer.byteLength(chunk);
    this.buffer += chunk;
    let boundary;
    while ((boundary = this.buffer.indexOf('\0')) >= 0) {
      const raw = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 1);
      if (!raw) continue;
      let message;
      try {
        message = JSON.parse(raw);
      } catch (error) {
        this.failAll(new Error(`Chrome DevTools returned invalid JSON: ${error.message}`));
        continue;
      }
      this.receivedMessages += 1;
      this.dispatch(message);
    }
  }

  write(message, pending) {
    try {
      const serialized = `${JSON.stringify(message)}\0`;
      this.writePipe.write(serialized, (error) => {
        if (error) {
          pending.fail(this.failure('write pipe', error));
          return;
        }
        pending.writeCompleted = true;
        this.completedWrites += 1;
        this.writtenBytes += Buffer.byteLength(serialized);
        if (pending.transportError) pending.fail(pending.transportError);
      });
    } catch (error) {
      pending.fail(this.failure('write pipe', error));
    }
  }
}

class DaemonCdp extends Cdp {
  constructor(rawEndpoint, timeoutMs) {
    super();
    let endpoint;
    try {
      endpoint = JSON.parse(rawEndpoint);
    } catch {
      throw new Error('Expected a JSON Chrome daemon endpoint');
    }
    if (!endpoint || typeof endpoint.socket !== 'string' || !endpoint.socket
      || typeof endpoint.token !== 'string' || !/^[a-f0-9]{64}$/.test(endpoint.token)) {
      throw new Error('Expected an authenticated local Chrome daemon endpoint');
    }
    this.buffer = '';
    this.authenticated = false;
    const socket = net.createConnection(endpoint.socket);
    this.socket = socket;
    socket.setEncoding('utf8');
    let settled = false;
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Chrome DevTools daemon connection timed out'));
        socket.destroy();
      }, timeoutMs);
      const fail = (error) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(error);
        }
        this.failAll(error);
      };
      this.onReady = () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      socket.once('connect', () => {
        socket.write(`${JSON.stringify({ auth: endpoint.token })}\0`);
      });
      socket.on('data', (chunk) => this.consume(chunk));
      socket.on('error', (error) => fail(this.failure('daemon socket', error)));
      socket.once('close', () => fail(new Error('Chrome DevTools daemon disconnected')));
    });
  }

  consume(chunk) {
    this.buffer += chunk;
    let boundary;
    while ((boundary = this.buffer.indexOf('\0')) >= 0) {
      const raw = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 1);
      if (!raw) continue;
      let message;
      try {
        message = JSON.parse(raw);
      } catch (error) {
        this.failAll(error);
        this.close();
        return;
      }
      if (!this.authenticated) {
        if (message?.auth === 'ok') {
          this.authenticated = true;
          this.onReady();
          continue;
        }
        this.failAll(new Error('Chrome DevTools daemon authentication failed'));
        this.close();
        return;
      }
      this.dispatch(message);
    }
  }

  failure(stage, error) {
    error.transportStage = stage;
    return error;
  }

  write(message, pending) {
    try {
      if (!this.authenticated || this.socket.destroyed || !this.socket.writable) {
        throw new Error('Chrome daemon socket is closed');
      }
      if (message.method === 'Browser.close') throw new Error('Cannot close a shared Chrome process');
      // Existing download callers omit the context when using a dedicated process.
      if (message.method === 'Browser.setDownloadBehavior') {
        message.params = { browserContextId: this.browserContextId, ...message.params };
      }
      this.socket.write(`${JSON.stringify(message)}\0`, (error) => {
        if (error) pending.fail(this.failure('daemon write', error));
        else pending.writeCompleted = true;
      });
    } catch (error) {
      pending.fail(error);
    }
  }

  close() {
    if (!this.socket.destroyed) this.socket.end();
  }
}

export function chromeVisualBrowserArgs(profileRoot, {
  env = process.env,
  getuid = typeof process.getuid === 'function' ? () => process.getuid() : null,
} = {}) {
  const args = [
    '--headless=new',
    '--remote-debugging-pipe',
    '--disable-gpu',
    '--hide-scrollbars',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--metrics-recording-only',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    // Prevent Chromium's blank-password LogonUser probe on fresh temporary
    // profiles from accumulating Windows Security Event 4625 failures and
    // tripping local account lockout (Event 4740) across repeated headless runs.
    '--disable-features=AutofillAiWalletPrivatePasses',
    // Keep Chromium off the Linux desktop keyring (Secret Service/KWallet): a
    // locked keyring shows an unlock prompt even for headless runs, and the
    // temporary profile stores no secrets.
    '--password-store=basic',
    '--force-device-scale-factor=1',
    `--user-data-dir=${profileRoot}`,
    'about:blank',
  ];
  const rootUser = typeof getuid === 'function' && getuid() === 0;
  const sandboxOptOut = env?.[CHROME_NO_SANDBOX_ENV] === '1';
  if (rootUser || sandboxOptOut) args.unshift('--no-sandbox');
  return args;
}

async function evaluate(cdp, sessionId, expression, awaitPromise = false) {
  const response = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
  }, sessionId);
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description
      || response.exceptionDetails.text
      || 'Runtime.evaluate failed');
  }
  return response.result?.value;
}

function fontconfigBaseConfig(env) {
  // The config fontconfig would load for this environment, so wrapping it
  // keeps the host's font directories, aliases and per-user settings.
  const candidates = env.FONTCONFIG_FILE
    ? [env.FONTCONFIG_FILE]
    : env.FONTCONFIG_PATH
      ? env.FONTCONFIG_PATH.split(path.delimiter).filter(Boolean)
        .map((directory) => path.join(directory, 'fonts.conf'))
      : ['/etc/fonts/fonts.conf'];
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (fs.existsSync(resolved)) return resolved;
  }
  return null;
}

export function browserEnvironment(env, platform, profileRoot) {
  if (platform === 'win32') {
    // Agent-launched Git Bash can inherit this app-health shim. Edge then
    // relaunches and loses the DevTools pipes (#790). Change the browser's copy
    // only, and leave unknown/combined layers (including privilege settings) alone.
    return Object.fromEntries(Object.entries(env).filter(([name, value]) =>
      !(name.toUpperCase() === '__COMPAT_LAYER'
        && /^\s*DetectorsAppHealth\s*$/i.test(String(value)))));
  }
  // Pin fontconfig hinting off for the check browser only (#2262): a host
  // hintstyle of hintmedium/hintfull widens measured glyphs enough to spill
  // a bundled example label past its mask, so the verdict depended on the
  // desktop's font settings. Chromium's --font-render-hinting switch does
  // not override fontconfig on Linux (verified in #2263), so generate a
  // config inside the owned profile that includes the host config first --
  // preserving user fonts and aliases -- then assigns hintnone after it,
  // which wins over system and per-user rules alike. macOS and Windows do
  // not read fontconfig here, and a host with no fontconfig config to wrap
  // keeps its current environment untouched.
  if (platform === 'darwin' || !profileRoot) return env;
  const baseConfig = fontconfigBaseConfig(env);
  if (!baseConfig) return env;
  const generated = path.join(profileRoot, 'archify-fontconfig.conf');
  const include = baseConfig
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  fs.writeFileSync(generated, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">${include}</include>
  <match target="font">
    <edit name="hintstyle" mode="assign"><const>hintnone</const></edit>
  </match>
</fontconfig>
`);
  return { ...env, FONTCONFIG_FILE: generated };
}

function isTransportEnd(error) {
  return ['read pipe', 'write pipe', 'process exit'].includes(error?.transportStage);
}

const CHROME_SHUTDOWN_TIMEOUT_MS = 1500;
const CHROME_KILL_TIMEOUT_MS = 5000;

export async function stopChromeProcess(child, cdp, timeoutMs, killTimeoutMs = timeoutMs) {
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  if (exited()) return true;

  let onExit;
  let ended = false;
  const exit = new Promise((resolve) => {
    onExit = () => {
      ended = true;
      resolve(true);
    };
    child.once('exit', onExit);
    child.once('close', onExit);
  });
  const waitForExit = async (attempt, waitMs = timeoutMs) => {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, waitMs, false);
    });
    try {
      return await Promise.race([exit, timeout, attempt()]);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    if (cdp && await waitForExit(() => cdp.send('Browser.close', {}, undefined, timeoutMs).then(
      () => exit,
      (error) => isTransportEnd(error) && error.writeCompleted ? exit : false,
    ), timeoutMs)) return true;

    for (const [signal, waitMs] of [['SIGTERM', timeoutMs], ['SIGKILL', killTimeoutMs]]) {
      if (ended || exited()) return true;
      if (await waitForExit(() => {
        try {
          child.kill(signal);
        } catch (error) {
          if (error?.code === 'ESRCH') return true;
          throw error;
        }
        return exit;
      }, waitMs)) return true;
    }
    return ended || exited();
  } finally {
    child.removeListener('exit', onExit);
    child.removeListener('close', onExit);
  }
}

function isMacAppExecutable(file) {
  const bundle = /\.app\/Contents\/MacOS\//i;
  if (bundle.test(file)) return true;
  try {
    return bundle.test(fs.realpathSync.native(file));
  } catch (error) {
    if (error.code === 'ENOENT') return false; // Preserve the existing missing-executable launch diagnostic.
    throw error;
  }
}

export function assertDesktopBrowserLaunchAllowed(chromePath, {
  platform = process.platform,
  env = process.env,
} = {}) {
  // Even in headless mode, a desktop Chromium app registers with macOS
  // before its first DevTools reply. A restricted Codex launch can abort
  // there and display a system crash dialog. Keep explicit runtimes usable.
  if (platform === 'darwin' && env.CODEX_SANDBOX === 'seatbelt'
    && !env.ARCHIFY_CHROME && isMacAppExecutable(chromePath)) {
    throw new Error('Archify did not launch a desktop browser in the macOS Codex sandbox. '
      + 'Retry this browser operation in an approved session outside the command sandbox.');
  }
}

export class ChromeVisualBrowser {
  #profile;
  constructor(chromePath, options = {}) {
    const {
      platform = process.platform,
      env = process.env,
      getuid = typeof process.getuid === 'function' ? () => process.getuid() : null,
      spawnImpl = spawn,
      startupTimeoutMs = CHROME_STARTUP_TIMEOUT_MS,
      shutdownTimeoutMs = CHROME_SHUTDOWN_TIMEOUT_MS,
      killTimeoutMs = options.shutdownTimeoutMs !== undefined
        ? shutdownTimeoutMs
        : CHROME_KILL_TIMEOUT_MS,
    } = options;
    assertDesktopBrowserLaunchAllowed(chromePath, { platform, env });
    const endpoint = options.desktop ? process.env.ARCHIFY_CHROME_DESKTOP_DAEMON : process.env.ARCHIFY_CHROME_DAEMON;
    const shared = endpoint && process.env.ARCHIFY_CHROME_NO_DAEMON !== '1'
      && !options.isolatedProcess && !('spawnImpl' in options) && !('env' in options) && !('userDataDir' in options)
      && (!env.ARCHIFY_CHROME || sameEntry(env.ARCHIFY_CHROME, chromePath).status === 'match');
    this.shutdownTimeoutMs = shutdownTimeoutMs;
    this.killTimeoutMs = killTimeoutMs;
    this.startupTimeoutMs = startupTimeoutMs;
    this.stderr = '';
    if (shared) {
      this.cdp = new DaemonCdp(endpoint, startupTimeoutMs);
      this.sessionPromise = this.attach();
      this.sessionPromise.catch(() => this.cdp.close());
      return;
    }
    this.#profile = createOwnedTempDirectory('archify-visual-check-profile-');
    this.profileRoot = this.#profile.path;
    try {
      this.#startChrome(chromePath, { platform, env, getuid, spawnImpl });
      this.sessionPromise = this.attach();
    } catch (error) {
      this.sessionPromise = this.close().then(() => { throw error; });
    }
    // A caller can close the browser before awaiting its initial session.
    this.sessionPromise.catch(() => {});
  }

  #startChrome(chromePath, { platform, env, getuid, spawnImpl }) {
    const args = chromeVisualBrowserArgs(this.profileRoot, { env, getuid });
    this.child = spawnImpl(chromePath, args, {
      stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
      env: browserEnvironment(env, platform, this.profileRoot),
    });
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk) => {
      this.stderr = `${this.stderr}${chunk}`.slice(-8000);
    });
    this.child.stderr.on('error', (error) => {
      this.stderr = `${this.stderr}\nChrome stderr stream failed: ${error.message}`.trim().slice(-8000);
    });
    this.cdp = new PipeCdp(this.child, {
      failureDetails: () => {
        const exit = this.child.signalCode
          ? `signal ${this.child.signalCode}`
          : this.child.exitCode == null ? 'still running' : `exit code ${this.child.exitCode}`;
        const stderr = this.stderr.trim();
        return [
          `Chrome process: ${exit}.`,
          stderr ? `Chrome stderr:\n${stderr}` : '',
          platform === 'win32' && this.cdp?.receivedBytes === 0
            ? 'Windows browser startup may have relaunched before connecting to the DevTools pipe. '
              + 'Retry from a non-elevated PowerShell opened normally, outside an elevated or compatibility-mode parent. '
              + 'Archify does not disable browser de-elevation or the sandbox to preserve pipe handles.'
            : '',
        ].filter(Boolean).join('\n');
      },
    });
  }

  async attach() {
    let target;
    if (this.cdp instanceof DaemonCdp) {
      await this.cdp.ready;
      const { browserContextId } = await this.cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
      this.cdp.browserContextId = browserContextId;
    } else {
      // The first pipe command includes process startup time on busy desktops.
      const targets = await this.cdp.send('Target.getTargets', {}, undefined, this.startupTimeoutMs);
      target = targets.targetInfos?.find((item) => item.type === 'page');
    }
    // Deny downloads before loading any artifact, including after resetPage (#1371).
    await this.cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    target ??= await this.#createTarget();
    this.targetId = target.targetId;
    return this.#attachPage(target.targetId);
  }

  async #attachPage(targetId) {
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await this.cdp.send('Page.enable', {}, sessionId);
    await this.cdp.send('Runtime.enable', {}, sessionId);
    return sessionId;
  }

  get browserContextId() {
    return this.cdp.browserContextId;
  }

  #createTarget(options) {
    const params = { url: 'about:blank', ...options };
    if (this.browserContextId) params.browserContextId = this.browserContextId;
    return this.cdp.send('Target.createTarget', params);
  }

  async resetPage() {
    await this.sessionPromise;
    const previousTarget = this.targetId;
    const created = await this.#createTarget();
    const sessionId = await this.#attachPage(created.targetId);
    this.targetId = created.targetId;
    this.sessionPromise = Promise.resolve(sessionId);
    if (previousTarget) await this.cdp.send('Target.closeTarget', { targetId: previousTarget });
    await this.cdp.send('Target.activateTarget', { targetId: this.targetId });
    await this.cdp.send('Page.bringToFront', {}, sessionId);
  }

  async secondInspector() {
    // The shared test browser already serves multiple concurrent clients.
    if (this.cdp instanceof DaemonCdp) return;
    // Wait for the primary session's download policy before adding a page.
    // Separate windows keep both layout stability checks receiving frames.
    const primary = await this.sessionPromise;
    let target;
    try {
      target = await this.#createTarget({ newWindow: true, background: true });
      if (!target?.targetId || target.targetId === this.targetId) return;
      const session = await this.#attachPage(target.targetId);
      if (!session || session === primary) throw new Error('No independent page session.');
      return options => this.inspect(options, session);
    } catch {
      // A second window is optional. The owned process closes both pages.
      // Once inspection starts, a failed probe always fails the gate.
      if (target?.targetId) await this.cdp.send('Target.closeTarget', { targetId: target.targetId }).catch(() => {});
    }
  }

  async inspect({ artifactPath, width, height, theme, screenshotPath, writeScreenshot }, session = this.sessionPromise) {
    const sessionId = await session;
    await this.cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    }, sessionId);

    const url = pathToFileURL(artifactPath);
    url.searchParams.set('theme', theme);
    const loaded = this.cdp.waitFor('Page.loadEventFired', sessionId);
    // Navigation can fail before this waiter is awaited. Attach a rejection
    // handler immediately so a later load failure never escapes as an
    // unhandled rejection; awaiting `loaded` below still reports it normally.
    loaded.catch(() => {});
    const navigation = await this.cdp.send('Page.navigate', { url: url.href }, sessionId);
    if (navigation.errorText) throw new Error(`Chrome navigation failed: ${navigation.errorText}`);
    await loaded;
    await evaluate(this.cdp, sessionId, `(function () {
      ${REMOVE_UPDATE_NOTICE_SCRIPT}
      document.documentElement.setAttribute('data-motion', 'still');
      var panel = document.querySelector('.diagram-container');
      if (panel) panel.setAttribute('data-detail-level', 'read');
      var fontsReady = document.fonts && document.fonts.ready
        ? document.fonts.ready.catch(function () {})
        : Promise.resolve();
      if (window.Archify && Archify.layoutStability && typeof Archify.layoutStability.whenStable === 'function') {
        return fontsReady.then(function () { return Archify.layoutStability.whenStable(); });
      }
      return fontsReady.then(function () {
        if (window.Archify && Archify.readerLayout && typeof Archify.readerLayout.whenStable === 'function') {
          return Archify.readerLayout.whenStable();
        }
      }).then(function () {
        if (window.Archify && Archify.viewerChromeLayout && typeof Archify.viewerChromeLayout.whenStable === 'function') {
          return Archify.viewerChromeLayout.whenStable();
        }
      }).then(function () {
        if (window.Archify && Archify.readerLayout && typeof Archify.readerLayout.whenStable === 'function') {
          return Archify.readerLayout.whenStable();
        }
      }).then(function () {
        if (window.Archify && Archify.viewerChromeLayout && typeof Archify.viewerChromeLayout.whenStable === 'function') {
          return Archify.viewerChromeLayout.whenStable();
        }
        return new Promise(function (resolve) {
          requestAnimationFrame(function () { requestAnimationFrame(resolve); });
        });
      });
    })()`, true);

    const metrics = await evaluate(this.cdp, sessionId, `(function () {
      var reader = document.querySelector('.container');
      var diagram = document.querySelector('.diagram-container');
      var svg = diagram && (
        diagram.querySelector(':scope > svg') ||
        diagram.querySelector(':scope > .diagram-stage > svg')
      );
      var qualityProfile = svg ? (svg.getAttribute('data-quality-profile') || '') : '';
      var diagramType = svg ? (svg.getAttribute('data-diagram-type')
        || ['erd', 'class', 'waterfall'].find(function (type) { return svg.hasAttribute('data-' + type + '-ui'); })
        || null) : null;
      var primaryLabelCollisions = [];
      var measuredPrimaryLabels = 0;
      var visible = (${visibleInDiagram});
      var cardHeader = diagramType === 'erd' || diagramType === 'class';
      if (qualityProfile === 'showcase' && (cardHeader || diagramType === 'waterfall')) {
        var competitors = cardHeader
          ? ['.cl-badge', '[data-semantic-sigil]', '[data-brand-mark]', '[data-change-badge]']
          : ['.wf-span', '.wf-solid', '.wf-open', '[data-change-badge]'];
        var roundPx = function (value) { return Math.round(value * 100) / 100; };
        svg.querySelectorAll('g[data-node-id]').forEach(function (node) {
          var children = Array.from(node.children);
          var label = children.find(function (child) { return child.matches('text[data-node-label]'); });
          var card = cardHeader && children.find(function (child) { return child.matches('rect.c-mask'); });
          if (!label || (cardHeader && !card) || !visible(label, diagram)) return;
          var glyph = label.getBoundingClientRect();
          if (!(glyph.width > 0 && glyph.height > 0)) return;
          measuredPrimaryLabels++;
          var collisions = [];
          if (card) {
            var bounds = card.getBoundingClientRect();
            var leftSpill = Math.max(0, bounds.left - glyph.left);
            var rightSpill = Math.max(0, glyph.right - bounds.right);
            if (leftSpill > 2 || rightSpill > 2) {
              collisions.push({ kind: 'card-spill', leftSpillPx: roundPx(leftSpill), rightSpillPx: roundPx(rightSpill) });
            }
          }
          children.forEach(function (child) {
            var selector = competitors.find(function (candidate) { return child.matches(candidate); });
            if (!selector) return;
            var bounds = child.getBoundingClientRect();
            var overlapWidth = Math.min(glyph.right, bounds.right) - Math.max(glyph.left, bounds.left);
            var overlapHeight = Math.min(glyph.bottom, bounds.bottom) - Math.max(glyph.top, bounds.top);
            if (overlapWidth > 2 && overlapHeight > 2) {
              collisions.push({ kind: 'overlap', selector: selector, overlapWidthPx: roundPx(overlapWidth), overlapHeightPx: roundPx(overlapHeight) });
            }
          });
          if (collisions.length) {
            primaryLabelCollisions.push({ nodeId: node.getAttribute('data-node-id'), label: label.textContent, collisions: collisions });
          }
        });
      }
      var nativeLabels = {};
      if (cardHeader || diagramType === 'waterfall') {
        if (qualityProfile === 'showcase') nativeLabels.primaryLabelCheckStatus = measuredPrimaryLabels > 0 ? 'checked' : 'unavailable';
      } else {
        nativeLabels = (${inspectNativePrimaryLabels})(svg, diagram, qualityProfile === 'showcase', visible);
        diagramType = nativeLabels.diagramType || diagramType;
        primaryLabelCollisions = nativeLabels.primaryLabelCollisions || [];
      }
      var stage = diagram && (diagram.querySelector(':scope > .diagram-stage') || svg);
      var legend = svg && svg.querySelector('[data-legend]');
      var navigationDock = diagram && diagram.querySelector('.diagram-nav');
      var viewBox = svg && svg.viewBox && svg.viewBox.baseVal;
      var diagramWidth = svg ? svg.getBoundingClientRect().width : 0;
      var viewBoxWidth = viewBox ? viewBox.width : 0;
      var scale = viewBoxWidth > 0 ? Math.min(1, diagramWidth / viewBoxWidth) : 0;
      var minimum = null;
      var minimumNonEdge = null;
      var minimumEdge = null;
      if (svg && scale > 0) {
        Array.from(svg.querySelectorAll('text[data-node-label], text[data-boundary-label], text[data-detail="context"], g[data-detail="context"] text')).forEach(function (text) {
          if (text.getAttribute('data-detail') === 'fine' || text.closest('[data-detail="fine"]')) return;
          var edge = text.closest('[data-edge-from][data-edge-to]');
          var node = text.closest('[data-node-id]');
          var context = text.getAttribute('data-detail') === 'context' || Boolean(text.closest('g[data-detail="context"]'));
          var detail = text.hasAttribute('data-node-label')
            ? 'primary'
            : text.hasAttribute('data-boundary-label') ? 'boundary'
              : context && edge ? 'edge' : 'context';
          if (detail === 'context' && !node) return;
          var sourceFontPx;
          if (qualityProfile === 'showcase') {
            var runs = [];
            (function collectTextRuns(el) {
              var hasDirectChars = false;
              for (var child = el.firstChild; child; child = child.nextSibling) {
                if (child.nodeType === 3 && (child.nodeValue || '').trim().length > 0) hasDirectChars = true;
                else if (child.nodeType === 1 && child.tagName && child.tagName.toLowerCase() === 'tspan') collectTextRuns(child);
              }
              if (hasDirectChars) {
                var px = parseFloat(getComputedStyle(el).fontSize);
                if (Number.isFinite(px)) runs.push(px);
              }
            })(text);
            sourceFontPx = runs.length ? Math.min.apply(null, runs) : NaN;
          } else {
            sourceFontPx = parseFloat(text.getAttribute('font-size') || '');
          }
          if (!Number.isFinite(sourceFontPx)) return;
          var projectedFontPx = sourceFontPx * scale;
          var entry = {
            text: (text.textContent || '').trim(),
            detail: detail,
            owner: edge ? {
              kind: 'edge',
              id: edge.getAttribute('data-edge-id'),
              from: edge.getAttribute('data-edge-from'),
              to: edge.getAttribute('data-edge-to')
            } : node ? { kind: 'node', id: node.getAttribute('data-node-id') }
              : detail === 'boundary' ? { kind: 'boundary', id: null } : null,
            sourceFontPx: sourceFontPx,
            projectedFontPx: projectedFontPx
          };
          if (!minimum || projectedFontPx < minimum.projectedFontPx) minimum = entry;
          if (detail === 'edge') {
            if (!minimumEdge || projectedFontPx < minimumEdge.projectedFontPx) minimumEdge = entry;
          } else if (!minimumNonEdge || projectedFontPx < minimumNonEdge.projectedFontPx) {
            minimumNonEdge = entry;
          }
        });
      }
      function intersectionArea(a, b) {
        if (!a || !b || !a.width || !a.height || !b.width || !b.height) return 0;
        var width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        var height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        return width * height;
      }
      var legendRect = legend ? legend.getBoundingClientRect() : null;
      var stageRect = window.Archify && Archify.viewerChromeLayout
        && typeof Archify.viewerChromeLayout.stageRect === 'function'
        ? Archify.viewerChromeLayout.stageRect()
        : (stage ? stage.getBoundingClientRect() : null);
      // The dock may lift to the viewport floor while the page scrolls; the
      // stage contract is about its resting position.
      var navigationDockRect = !navigationDock ? null
        : window.Archify && Archify.viewerChromeLayout && typeof Archify.viewerChromeLayout.dockRect === 'function'
          ? Archify.viewerChromeLayout.dockRect()
          : navigationDock.getBoundingClientRect();
      var stageDockIntersectionArea = intersectionArea(stageRect, navigationDockRect);
      var viewerChromeReceipt = window.Archify && Archify.viewerChromeLayout
        && typeof Archify.viewerChromeLayout.receipt === 'function'
        ? Archify.viewerChromeLayout.receipt()
        : null;
      // Read rendered boxes only; source ownership, offsets and hard pins are unknown.
      var workflowLanes = svg ? Array.from(svg.querySelectorAll('rect[data-composition-frame-kind="lane"]')).map(function (lane) {
        var rect = lane.getBoundingClientRect();
        var members = Array.from(svg.querySelectorAll('g[data-node-id]')).map(function (node) {
          var box = node.querySelector('rect');
          if (!box) return null;
          var bounds = box.getBoundingClientRect();
          if (bounds.top < rect.top - 1 || bounds.bottom > rect.bottom + 1
            || bounds.left < rect.left - 1 || bounds.right > rect.right + 1) return null;
          return { id: node.getAttribute('data-node-id'), top: bounds.top, bottom: bounds.bottom };
        }).filter(Boolean);
        var top = members.length ? members.reduce(function (minimum, node) { return Math.min(minimum, node.top); }, Infinity) : null;
        var bottom = members.length ? members.reduce(function (maximum, node) { return Math.max(maximum, node.bottom); }, -Infinity) : null;
        return {
          frameId: lane.getAttribute('data-composition-frame-id'),
          heightPx: Math.round(rect.height),
          nodeCount: members.length,
          nodeIds: members.slice(0, 12).map(function (node) { return node.id; }),
          nodeSpanPx: top === null ? null : Math.round(bottom - top),
          spaceAboveNodesPx: top === null ? null : Math.round(top - rect.top),
          spaceBelowNodesPx: bottom === null ? null : Math.round(rect.bottom - bottom)
        };
      }).sort(function (a, b) { return b.heightPx - a.heightPx; }).slice(0, 6) : [];
      // Vertical page budget: every block that stacks above or below the SVG,
      // so an overflow receipt can say which part must give up how many pixels.
      function outerHeight(element) {
        if (!element) return 0;
        var style = window.getComputedStyle(element);
        if (element.hidden || style.display === 'none') return 0;
        return element.getBoundingClientRect().height
          + (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
      }
      var bodyStyle = window.getComputedStyle(document.body);
      var diagramStyle = diagram ? window.getComputedStyle(diagram) : null;
      var svgHeight = svg ? svg.getBoundingClientRect().height : 0;
      var cardsEl = reader && reader.querySelector('.cards');
      var hasVisibleCards = Boolean(cardsEl && cardsEl.children.length && !cardsEl.hidden && window.getComputedStyle(cardsEl).display !== 'none');
      var notesBelowFold = Boolean(reader)
        && document.documentElement.getAttribute('data-reader-layout') === 'adaptive'
        && document.documentElement.getAttribute('data-onescreen') !== 'true'
        && Boolean(svg && svg.getAttribute('data-reader-fit') === 'intrinsic-height')
        && hasVisibleCards;
      var pageComposition = {
        bodyPaddingPx: Math.round((parseFloat(bodyStyle.paddingTop) || 0) + (parseFloat(bodyStyle.paddingBottom) || 0)),
        headerPx: Math.round(outerHeight(reader && reader.querySelector('.header'))),
        diagramChromePx: Math.round(outerHeight(diagram) - svgHeight),
        svgPx: Math.round(svgHeight),
        cardsPx: notesBelowFold ? 0 : Math.round(outerHeight(reader && reader.querySelector('.cards'))),
        viewBoxHeight: viewBox ? viewBox.height : 0
      };
      var svgRect = svg && svg.getBoundingClientRect();
      var diagramRect = diagram && diagram.getBoundingClientRect();
      var documentScrollUnclipped = Boolean(svgRect && diagramRect
        && svgRect.top >= diagramRect.top - 1 && svgRect.left >= diagramRect.left - 1
        && svgRect.bottom <= diagramRect.bottom + 1 && svgRect.right <= diagramRect.right + 1
        && diagram.scrollHeight <= diagram.clientHeight + 1
        && diagram.scrollWidth <= diagram.clientWidth + 1
        && [document.documentElement, document.body].every(function (element) {
          return !['hidden', 'clip'].includes(window.getComputedStyle(element).overflowY);
        }));
      return {
        pageComposition: pageComposition,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: Math.ceil(document.documentElement.scrollWidth),
        // Bottom notes and index are reading material below the fold; the
        // Reader excludes them from the one-screen fit, and so does this check.
        // The feedback footer always sits last, below the fold, for the same reason.
        scrollHeight: Math.max(window.innerHeight, Math.ceil(document.documentElement.scrollHeight - (
          notesBelowFold ? outerHeight(cardsEl) : 0) - outerHeight(document.querySelector('.page-feedback')))),
        resolvedTheme: document.documentElement.getAttribute('data-theme') || '',
        readerLayout: document.documentElement.getAttribute('data-reader-layout') || null,
        readerOverflow: document.documentElement.getAttribute('data-reader-overflow') || null,
        readerFit: svg ? svg.getAttribute('data-reader-fit') : null,
        diagramType: diagramType,
        qualityProfile: qualityProfile,
        primaryLabelCollisions: primaryLabelCollisions,
        primaryLabelCheckStatus: nativeLabels.primaryLabelCheckStatus,
        workflowGroupCaptionAdvisories: nativeLabels.workflowGroupCaptionAdvisories,
        documentScrollUnclipped: documentScrollUnclipped,
        readerWidth: reader ? reader.getBoundingClientRect().width : 0,
        diagramWidth: diagramWidth,
        viewBoxWidth: viewBoxWidth,
        workflowLanes: workflowLanes,
        minimumProjectedNodeTextPx: minimum ? minimum.projectedFontPx : null,
        minimumProjectedNonEdgeTextPx: minimumNonEdge ? minimumNonEdge.projectedFontPx : null,
        minimumProjectedEdgeTextPx: minimumEdge ? minimumEdge.projectedFontPx : null,
        minimumProjectedNodeText: minimum ? minimum.text : null,
        minimumProjectedNodeTextDetail: minimum ? minimum.detail : null,
        minimumProjectedNodeTextOwner: minimum ? minimum.owner : null,
        hasLegend: Boolean(legendRect && legendRect.width && legendRect.height),
        hasNavigationDock: Boolean(navigationDockRect && navigationDockRect.width && navigationDockRect.height),
        legendDockIntersectionArea: stageDockIntersectionArea > 0
          ? intersectionArea(legendRect, navigationDockRect)
          : 0,
        dockStageIntersectionArea: stageDockIntersectionArea,
        dockStageGap: stageRect && navigationDockRect ? navigationDockRect.top - stageRect.bottom : null,
        viewerChromeRequiredGap: viewerChromeReceipt ? viewerChromeReceipt.gap : null,
        viewerChromeReserve: viewerChromeReceipt ? viewerChromeReceipt.reserve : 0,
        viewerChromeActive: viewerChromeReceipt ? viewerChromeReceipt.active : false
      };
    })()`);
    if (!metrics || !Number.isFinite(metrics.scrollWidth) || !Number.isFinite(metrics.scrollHeight)) {
      throw new Error('Chrome returned incomplete containment metrics.');
    }

    if (screenshotPath) {
      const capture = await this.cdp.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
      }, sessionId, 20000);
      if (!capture.data) throw new Error('Chrome returned an empty screenshot.');
      const screenshot = Buffer.from(capture.data, 'base64');
      if (writeScreenshot) writeScreenshot(screenshot);
      else fs.writeFileSync(screenshotPath, screenshot, { flag: 'wx' });
    }
    return metrics;
  }

  close() {
    if (!this.closePromise) this.closePromise = this.finishClose();
    return this.closePromise;
  }

  async finishClose() {
    if (this.cdp instanceof DaemonCdp) {
      try {
        if (this.browserContextId) {
          await this.cdp.send('Target.disposeBrowserContext', { browserContextId: this.browserContextId });
        }
      } finally {
        // disposeOnDetach also covers a close racing context creation.
        this.cdp.close();
      }
      return;
    }
    if (!this.child) return this.#profile.cleanup();
    let stopped;
    let failure;
    try {
      stopped = await stopChromeProcess(this.child, this.cdp, this.shutdownTimeoutMs, this.killTimeoutMs);
    } catch (error) {
      failure = error;
    } finally {
      // `exit` only reports that Chrome's main process is gone. A helper may
      // still hold an inherited pipe open, so explicitly release every stream
      // this browser instance owns before its test cleanup hook resolves.
      this.cdp?.failAll(new Error('visual-check finished'));
      for (const stream of this.child.stdio || []) {
        if (stream && !stream.destroyed) stream.destroy();
      }
    }
    if (!stopped) {
      const error = new Error(`Chrome did not exit; retained temporary profile "${this.#profile.path}".`, { cause: failure });
      error.code = 'ARCHIFY_TEMP_CLEANUP';
      error.directory = this.#profile.path;
      throw error;
    }
    await this.#profile.cleanup();
  }
}
