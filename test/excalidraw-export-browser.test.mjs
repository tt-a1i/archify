import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderFixture, skillRoot, tmp } from './helpers/cli.mjs';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';
import { svgToExcalidraw } from '../archify/renderers/shared/excalidraw-export.mjs';

const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

test('offline Excalidraw downloads match the CLI under live theme, preset and focus changes', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run the Excalidraw download check.',
}, async t => {
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  async function run(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result.value;
  }
  async function click(selector) {
    const point = await run(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      button.scrollIntoView({block: 'nearest'});
      const rect = button.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
    }
  }

  const requests = [];
  t.after(browser.cdp.subscribe(({ method, params, sessionId }) => {
    if (sessionId === session && method === 'Network.requestWillBeSent' && /^https?:/.test(params.request.url)) {
      requests.push(params.request.url);
    }
  }));
  await send('Network.enable');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  // Intercept only the download boundary. Read the actual Blob on the anchor.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.downloads = [];
    window.alert = message => { throw new Error(message); };
    document.addEventListener('click', event => {
      const link = event.target.closest('a[download]');
      if (!link) return;
      event.preventDefault();
      downloads.push(fetch(link.href).then(response => response.blob()).then(async blob => ({
        name: link.download, type: blob.type, size: blob.size, body: await blob.text()
      })));
    }, true);
  ` });
  async function open(type, example) {
    const artifact = path.join(tmp, example + '.html');
    await renderFixture(type, path.join(skillRoot, 'examples', example + '.' + type + '.json'), artifact);
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    await send('Page.navigate', { url: pathToFileURL(artifact).href + '?theme=light' });
    await loaded;
    await run('Archify.layoutStability.whenStable()');
    return fs.readFileSync(artifact, 'utf8');
  }
  const selector = '#export-menu [data-format="excalidraw"]';
  async function download(html, theme, preset, filename) {
    assert.equal(await run(`Archify.preset.apply('${preset}')`), true);
    await run('Archify.layoutStability.whenStable()');
    await click('#btn-export');
    assert.equal(await run(`document.querySelector('${selector} strong').textContent`), 'Excalidraw (.excalidraw)');
    await click(selector);
    await run(`(async () => {
      const deadline = performance.now() + 5000;
      while (!downloads.length && !document.documentElement.dataset.lastExportError && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    })()`);
    assert.equal(await run('downloads.length'), 1, await run('document.documentElement.dataset.lastExportError'));
    const file = await run('downloads.pop()');
    assert.equal(file.name, filename);
    assert.equal(file.type, 'application/vnd.excalidraw+json');
    assert.deepEqual(await run(`(() => {
      const data = document.documentElement.dataset;
      return [data.lastExportFormat, Number(data.lastExportBytes), data.lastExportCanonical, Archify.exportMenu.isOpen()];
    })()`), ['excalidraw', file.size, 'true', false]);
    const scene = JSON.parse(file.body);
    assert.equal(scene.type, 'excalidraw');
    assert.equal(scene.version, 2);
    assert.equal(file.body, JSON.stringify(svgToExcalidraw(html, { theme, preset }), null, 2) + '\n');
    return scene;
  }

  const html = await open('architecture', 'web-app');
  const sketch = await download(html, 'light', 'sketch', 'sample-web-app.excalidraw');
  const label = sketch.elements.find(el => el.text === 'API Server\nFastAPI :8000');
  const card = sketch.elements.find(el => el.id === label.containerId);
  assert.equal(card.type, 'rectangle');
  assert.deepEqual(card.boundElements, [{ type: 'text', id: label.id }]);
  assert.equal(card.backgroundColor, '#d3f9d8');
  assert.equal(card.fillStyle, 'hachure');
  const edgeLabel = sketch.elements.find(el => el.text === 'verify JWT');
  const edge = sketch.elements.find(el => el.id === edgeLabel.containerId);
  assert.equal(edge.type, 'arrow');
  assert.equal(edge.strokeStyle, 'dashed');
  assert.deepEqual(edge.boundElements, [{ type: 'text', id: edgeLabel.id }]);

  await click('#btn-theme');
  await run("Archify.focus.set('api', { toggle: false, updateUrl: false })");
  const blueprint = await download(html, 'dark', 'blueprint', 'sample-web-app.excalidraw');
  assert.equal(blueprint.appState.viewBackgroundColor, '#06131f');
  const api = blueprint.elements.find(el => el.id === card.id);
  assert.equal(api.strokeColor, '#69dfbd');
  assert.equal(api.fillStyle, 'solid');

  const flow = await open('dataflow', 'product-analytics');
  const classic = await download(flow, 'light', 'classic', 'product-analytics-data-flow.excalidraw');
  assert.ok(classic.elements.some(el => el.containerId && el.text === 'clickstream\nuser events'));
  for (const [type, example, filename] of [
    ['architecture', 'checkout-ledger', 'checkout-platform-ledger-rollout.excalidraw'],
    ['tree', 'payment-platform', 'payment-platform-capabilities.excalidraw'],
    ['lifecycle', 'deployment-release', 'deployment-release-lifecycle.excalidraw'],
  ]) {
    await download(await open(type, example), 'light', 'sketch', filename);
  }
  assert.deepEqual(requests, []);
});
