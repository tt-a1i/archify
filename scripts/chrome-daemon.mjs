import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  assertDesktopBrowserLaunchAllowed,
  browserEnvironment,
  chromeVisualBrowserArgs,
  stopChromeProcess,
} from '../archify/bin/visual-check-browser.mjs';
import { CHROME_STARTUP_TIMEOUT_MS } from '../archify/bin/visual-check-constants.mjs';
import { createOwnedTempDirectory } from '../archify/renderers/shared/owned-temp-directory.mjs';

// Test-only Blink settings for headless hosts with no physical mouse.
export const pointerSettings = '--blink-settings=availableHoverTypes=2,primaryHoverType=2,availablePointerTypes=4,primaryPointerType=4';

export function daemonEnabled() {
  return process.env.ARCHIFY_CHROME_NO_DAEMON !== '1';
}

function tokenMatches(candidate, expectedBuffer) {
  if (typeof candidate !== 'string') return false;
  const candidateBuffer = Buffer.from(candidate, 'utf8');
  return candidateBuffer.length === expectedBuffer.length && timingSafeEqual(candidateBuffer, expectedBuffer);
}

function startPipeMultiplexer(child, socketPath, token, { signal } = {}) {
  const tokenBuffer = Buffer.from(token, 'utf8');
  const writePipe = child.stdio[3];
  const readPipe = child.stdio[4];
  const inFlight = new Map();
  const sessions = new Map();
  const frames = new Map();
  const downloads = new Map();
  const clients = new Set();
  let nextId = 1;
  let pipeBuffer = '';
  let stderr = '';
  let startupResolve;
  let startupReject;
  let started = false;

  const ready = new Promise((resolve, reject) => {
    startupResolve = resolve;
    startupReject = reject;
  });

  function sendToChrome(message) {
    if (writePipe.destroyed || !writePipe.writable) return false;
    writePipe.write(`${JSON.stringify(message)}\0`);
    return true;
  }

  function failAll(reason) {
    const error = new Error(reason);
    if (!started) {
      started = true;
      startupReject(error);
    }
    for (const client of clients) {
      if (!client.socket.destroyed) client.socket.destroy();
    }
    clients.clear();
    inFlight.clear();
    sessions.clear();
    frames.clear();
    downloads.clear();
  }

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-8000); });
  child.stderr.on('error', () => {});
  child.once('error', (error) => failAll(`Chrome daemon failed to start: ${error.message}`));
  child.once('exit', (code, exitSignal) => {
    failAll(`Chrome daemon exited (${exitSignal ?? code})\n${stderr.trim()}`.trim());
  });
  writePipe.on('error', (error) => failAll(`Chrome daemon write pipe failed: ${error.message}`));
  readPipe.on('error', (error) => failAll(`Chrome daemon read pipe failed: ${error.message}`));

  const timer = setTimeout(() => {
    failAll(`Chrome daemon startup timed out\n${stderr.trim()}`.trim());
  }, CHROME_STARTUP_TIMEOUT_MS);
  const onAbort = () => failAll('Chrome daemon startup interrupted');
  signal?.addEventListener('abort', onAbort, { once: true });

  const probeId = nextId++;
  readPipe.setEncoding('utf8');
  readPipe.on('data', (chunk) => {
    pipeBuffer += chunk;
    let boundary;
    while ((boundary = pipeBuffer.indexOf('\0')) >= 0) {
      const raw = pipeBuffer.slice(0, boundary);
      pipeBuffer = pipeBuffer.slice(boundary + 1);
      if (!raw) continue;
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        continue;
      }
      if (message.id === probeId) {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (!started) {
          started = true;
          if (message.error) startupReject(new Error(`Chrome daemon probe failed: ${message.error.message}`));
          else startupResolve();
        }
        continue;
      }
      if (message.id !== undefined) {
        const entry = inFlight.get(message.id);
        if (!entry) continue;
        inFlight.delete(message.id);
        const { client, clientId, method, contextId } = entry;
        if (method === 'Target.createBrowserContext' && message.result?.browserContextId) {
          client.contexts.add(message.result.browserContextId);
        } else if (method === 'Target.disposeBrowserContext' && !message.error && contextId) {
          client.contexts.delete(contextId);
        } else if (method === 'Target.createTarget' && message.result?.targetId) {
          frames.set(message.result.targetId, client);
          client.frames.add(message.result.targetId);
        } else if (method === 'Page.navigate' && message.result?.frameId) {
          frames.set(message.result.frameId, client);
          client.frames.add(message.result.frameId);
        } else if (method === 'Target.attachToTarget' && message.result?.sessionId) {
          sessions.set(message.result.sessionId, client);
          client.sessions.add(message.result.sessionId);
        }
        if (!client.socket.destroyed && client.socket.writable) {
          client.socket.write(`${JSON.stringify({ ...message, id: clientId })}\0`);
        }
        continue;
      }
      if (message.sessionId) {
        const owner = sessions.get(message.sessionId);
        if (owner && !owner.socket.destroyed && owner.socket.writable) {
          owner.socket.write(`${JSON.stringify(message)}\0`);
        }
        if (message.method === 'Target.detachedFromTarget' && message.params?.sessionId) {
          const detachedOwner = sessions.get(message.params.sessionId);
          sessions.delete(message.params.sessionId);
          detachedOwner?.sessions.delete(message.params.sessionId);
        }
        continue;
      }
      if (message.method === 'Browser.downloadWillBegin') {
        const owner = frames.get(message.params?.frameId);
        if (owner) {
          if (owner.downloadEvents) {
            if (message.params?.guid) {
              downloads.set(message.params.guid, owner);
              owner.downloads.add(message.params.guid);
            }
            if (!owner.socket.destroyed && owner.socket.writable) {
              owner.socket.write(`${JSON.stringify(message)}\0`);
            }
          }
        } else {
          for (const candidate of clients) {
            if (candidate.downloadEvents && !candidate.socket.destroyed && candidate.socket.writable) {
              candidate.socket.write(`${JSON.stringify(message)}\0`);
            }
          }
        }
      } else if (message.method === 'Browser.downloadProgress') {
        const guid = message.params?.guid;
        const owner = guid ? downloads.get(guid) : null;
        if (owner) {
          if (owner.downloadEvents && !owner.socket.destroyed && owner.socket.writable) {
            owner.socket.write(`${JSON.stringify(message)}\0`);
          }
          if (message.params?.state === 'completed' || message.params?.state === 'canceled') {
            downloads.delete(guid);
            owner.downloads.delete(guid);
          }
        } else {
          for (const candidate of clients) {
            if (candidate.downloadEvents && !candidate.socket.destroyed && candidate.socket.writable) {
              candidate.socket.write(`${JSON.stringify(message)}\0`);
            }
          }
        }
      }
    }
  });

  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    const client = {
      socket, authenticated: false, buffer: '', downloadEvents: false,
      sessions: new Set(), contexts: new Set(), frames: new Set(), downloads: new Set(),
    };
    clients.add(client);
    socket.on('data', (chunk) => {
      client.buffer += chunk;
      if (!client.authenticated && client.buffer.length > 512) {
        socket.destroy();
        return;
      }
      let boundary;
      while ((boundary = client.buffer.indexOf('\0')) >= 0) {
        const raw = client.buffer.slice(0, boundary);
        client.buffer = client.buffer.slice(boundary + 1);
        if (!raw) continue;
        let message;
        try {
          message = JSON.parse(raw);
        } catch {
          socket.destroy();
          return;
        }
        if (!client.authenticated) {
          if (!tokenMatches(message?.auth, tokenBuffer)) {
            socket.destroy();
            return;
          }
          client.authenticated = true;
          socket.write('{"auth":"ok"}\0');
          continue;
        }
        if (message.method === 'Browser.close') {
          socket.write(`${JSON.stringify({ id: message.id, error: { message: 'Cannot close a shared Chrome process' } })}\0`);
          continue;
        }
        if (message.method === 'Browser.setDownloadBehavior') {
          if (message.params?.eventsEnabled) client.downloadEvents = true;
          else if (message.params?.eventsEnabled === false) client.downloadEvents = false;
          // Chromium applies eventsEnabled connection-wide and defaults omitted
          // flags to false; keep it enabled while any client is subscribed.
          if ([...clients].some((candidate) => candidate.downloadEvents)) {
            message = { ...message, params: { ...message.params, eventsEnabled: true } };
          }
        }
        const globalId = nextId++;
        inFlight.set(globalId, {
          client,
          clientId: message.id,
          method: message.method,
          contextId: message.params?.browserContextId,
        });
        if (!sendToChrome({ ...message, id: globalId })) {
          inFlight.delete(globalId);
          socket.destroy();
          return;
        }
      }
    });
    const cleanupClient = () => {
      clients.delete(client);
      for (const sessionId of client.sessions) sessions.delete(sessionId);
      client.sessions.clear();
      for (const frameId of client.frames) frames.delete(frameId);
      client.frames.clear();
      for (const guid of client.downloads) downloads.delete(guid);
      client.downloads.clear();
      // Best-effort cleanup if a test process crashed before closing its context.
      for (const browserContextId of client.contexts) {
        sendToChrome({ id: nextId++, method: 'Target.disposeBrowserContext', params: { browserContextId } });
      }
      client.contexts.clear();
    };
    socket.once('close', cleanupClient);
    socket.on('error', () => {
      if (!socket.destroyed) socket.destroy();
    });
  });

  sendToChrome({ id: probeId, method: 'Target.getTargets', params: {} });

  const listened = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      server.off('error', reject);
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(socketPath, 0o600);
        } catch (error) {
          reject(error);
          return;
        }
      }
      resolve();
    });
  });

  return {
    ready: Promise.all([ready, listened]),
    close: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      for (const client of clients) {
        if (!client.socket.destroyed) client.socket.destroy();
      }
      clients.clear();
      return new Promise((resolve) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(() => resolve());
      });
    },
  };
}

export async function startChromeDaemon(chrome, { desktop = false, signal, env = process.env, platform = process.platform } = {}) {
  signal?.throwIfAborted();
  assertDesktopBrowserLaunchAllowed(chrome, { platform, env });
  const profile = createOwnedTempDirectory('archify-cdp-');
  const token = randomBytes(32).toString('hex');
  const socketPath = platform === 'win32'
    ? `\\\\.\\pipe\\archify-cdp-${randomBytes(16).toString('hex')}`
    : path.join(profile.path, 'cdp.sock');
  let child;
  let mux;
  let stopping;
  async function stop() {
    await mux?.close();
    if (child?.pid && !await stopChromeProcess(child, null, 2000)) {
      throw new Error(`Chrome daemon did not exit. Retained profile ${profile.path}`);
    }
    for (const stream of child?.stdio || []) {
      if (stream && !stream.destroyed) stream.destroy();
    }
    await profile.cleanup();
  }
  try {
    const args = chromeVisualBrowserArgs(profile.path, { env });
    if (desktop) args.unshift(pointerSettings);
    child = spawn(chrome, args, {
      stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
      env: browserEnvironment(env, platform, profile.path),
    });
    mux = startPipeMultiplexer(child, socketPath, token, { signal });
    await mux.ready;
    const endpoint = JSON.stringify({ socket: socketPath, token });
    return { endpoint, socketPath, token, pid: child.pid, profileRoot: profile.path, stop: () => stopping ??= stop() };
  } catch (error) {
    await stop();
    throw error;
  }
}

// Keep the parent event loop live to drain Chrome stderr and handle signals
// while node --test runs its per-file children.
export async function runBrowserTests(args, { chrome, cwd, desktop = false, env = {} }) {
  const childEnv = { ...process.env, ...env };
  delete childEnv.ARCHIFY_CHROME_DAEMON;
  delete childEnv.ARCHIFY_CHROME_DESKTOP_DAEMON;
  // Validate the macOS launch guard against the original environment before
  // forwarding a discovered executable to child test workers.
  if (chrome) {
    assertDesktopBrowserLaunchAllowed(chrome, { env: childEnv });
    childEnv.ARCHIFY_CHROME = chrome;
  }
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
      standard = await startChromeDaemon(chrome, { signal: controller.signal, env: childEnv });
      childEnv.ARCHIFY_CHROME_DAEMON = standard.endpoint;
      if (desktop) {
        pointer = await startChromeDaemon(chrome, { desktop, signal: controller.signal, env: childEnv });
        childEnv.ARCHIFY_CHROME_DESKTOP_DAEMON = pointer.endpoint;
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
