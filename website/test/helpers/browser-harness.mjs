import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ChromeVisualBrowser } from '../../../archify/bin/visual-check.mjs';

const DEFAULT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export async function startStaticSiteServer({
  root,
  mount = '/archify',
  escapeStatus = 404,
} = {}) {
  const resolvedRoot = path.resolve(root);
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (mount && !url.pathname.startsWith(`${mount}/`)) return response.writeHead(404).end();
    let relative = url.pathname.slice(mount.length).replace(/^\/+/, '') || 'index.html';
    // Resolve actual static HTML routes, never an SPA fallback.
    if (!path.extname(relative) && fs.existsSync(path.join(resolvedRoot, `${relative}.html`))) relative += '.html';
    const file = path.resolve(resolvedRoot, relative);
    if (!file.startsWith(`${resolvedRoot}${path.sep}`)) return response.writeHead(escapeStatus).end();
    try {
      response.setHeader('Content-Type', DEFAULT_TYPES[path.extname(file)] || 'application/octet-stream');
      response.end(fs.readFileSync(file));
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    port,
    close: () => {
      if (!server.listening) return Promise.resolve();
      server.closeAllConnections?.();
      return new Promise(resolve => server.close(resolve));
    },
  };
}

export async function createBrowserHelpers(browser, { reducedMotion = true } = {}) {
  const session = await browser.sessionPromise;
  const evaluate = async expression => {
    const result = await browser.cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, session);
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const settled = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const loadedAction = async action => {
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    loaded.catch(() => {});
    await action();
    await loaded;
    await evaluate('document.fonts.ready');
  };
  const navigate = url => loadedAction(() => browser.cdp.send('Page.navigate', { url }, session));
  const capturePng = () => browser.cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }, session);
  const assertSectionVisible = async () => {
    const position = await evaluate(`(async () => {
      // Reduced motion normally makes fragment jumps instant. Keep the longer
      // stability window if the page actually uses smooth scrolling.
      const smooth = getComputedStyle(document.documentElement).scrollBehavior === 'smooth';
      const started = performance.now(); let last = scrollY, stable = 0;
      while (performance.now() - started < 2500) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        stable = Math.abs(scrollY - last) < .5 ? stable + 1 : 0; last = scrollY;
        if (smooth ? stable >= 5 && performance.now() - started > 200 : stable >= 2) break;
      }
      const anchor = document.getElementById(location.hash.slice(1));
      const boundary = anchor?.parentElement.tagName === 'P' ? anchor.parentElement : anchor;
      const heading = boundary?.nextElementSibling;
      const box = heading?.getBoundingClientRect();
      return { tag: heading?.tagName, top: box?.top, bottom: box?.bottom, navBottom: document.querySelector('.site-nav').getBoundingClientRect().bottom, height: innerHeight };
    })()`);
    assert.equal(position.tag, 'H2');
    assert.ok(position.top >= position.navBottom - 1 && position.bottom <= position.height, 'fragment target heading is visible below the fixed navigation');
    return position;
  };
  if (reducedMotion) {
    await browser.cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    }, session);
  }
  return { session, evaluate, settled, loadedAction, navigate, capturePng, assertSectionVisible };
}

export async function runWithBrowserPool(chrome, items, concurrency, fn, { reducedMotion = true } = {}) {
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array(items.length);
  let cursor = 0;
  const browsers = [];
  try {
    await Promise.all(Array.from({ length: workerCount }, async () => {
      const browser = new ChromeVisualBrowser(chrome);
      browsers.push(browser);
      const helpers = await createBrowserHelpers(browser, { reducedMotion });
      while (true) {
        const index = cursor++;
        if (index >= items.length) break;
        results[index] = await fn(items[index], { browser, ...helpers, index });
      }
    }));
    return results;
  } finally {
    await Promise.allSettled(browsers.map(browser => browser.close()));
  }
}
