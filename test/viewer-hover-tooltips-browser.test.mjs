import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skill = path.join(root, 'archify');
const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

test('Viewer suppresses native SVG <title> hover tooltips by default, toggles cleanly, persists state, and preserves export and accessibility semantics', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run real-browser hover tooltip checks.',
}, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-hover-tooltips-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(skill, 'examples', 'web-app.architecture.json');
  const artifact = path.join(directory, 'diagram.html');
  execFileSync(process.execPath, [path.join(skill, 'bin/archify.mjs'), 'render', 'architecture', input, artifact]);

  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);

  async function navigate(query = '') {
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    await send('Page.navigate', { url: `${pathToFileURL(artifact).href}${query}` });
    await loaded;
  }

  async function evalJson(expression) {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(res.exceptionDetails, undefined, res.exceptionDetails?.exception?.description);
    return res.result.value;
  }

  await navigate();
  const initial = await evalJson(`(() => {
    const svg = document.querySelector('.diagram-container > svg');
    const btn = document.getElementById('btn-tooltips');
    const diagramTitle = document.getElementById('archify-diagram-title');
    const nodeTitles = [...svg.querySelectorAll('[data-node-id] > title')];
    const nodes = [...svg.querySelectorAll('[data-node-id]')];
    const ariaLabels = nodes.map(n => n.getAttribute('aria-label')).filter(Boolean);
    return {
      hidden: btn.hidden,
      pressed: btn.getAttribute('aria-pressed'),
      ariaLabel: btn.getAttribute('aria-label'),
      attr: document.documentElement.getAttribute('data-hover-tooltips'),
      enabled: Archify.hoverTooltips.enabled(),
      managedCount: Archify.hoverTooltips.count(),
      liveNodeTitleCount: nodeTitles.length,
      diagramTitleText: diagramTitle ? diagramTitle.textContent : null,
      nodeCount: nodes.length,
      ariaLabelCount: ariaLabels.length,
    };
  })()`);

  assert.equal(initial.hidden, false, 'toggle button should be visible when diagram has node <title> elements');
  assert.equal(initial.pressed, 'false', 'tooltips should default to off');
  assert.equal(initial.attr, 'off');
  assert.equal(initial.enabled, false);
  assert.ok(initial.managedCount > 0, 'should manage at least one element-level <title>');
  assert.equal(initial.liveNodeTitleCount, 0, 'element-level <title> elements should be suppressed in live DOM by default');
  assert.ok(initial.diagramTitleText, 'diagram-level <title id="archify-diagram-title"> must remain intact');
  assert.equal(initial.ariaLabelCount, initial.nodeCount, 'all nodes must keep their aria-label semantics');

  // Verify canonical SVG export restores <title> elements and strips internal suppression attributes while tooltips are OFF.
  const exported = await evalJson(`(async () => {
    let capturedSvg = '';
    const origCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      blob.text().then(t => { capturedSvg = t; });
      return origCreate(blob);
    };
    try {
      await Archify.exportMenu.run('svg');
      await new Promise(r => setTimeout(r, 50));
    } finally {
      URL.createObjectURL = origCreate;
    }
    const parsed = new DOMParser().parseFromString(capturedSvg, 'image/svg+xml');
    return {
      hasSuppressedAttr: capturedSvg.includes('data-archify-suppressed-title'),
      exportedNodeTitles: parsed.querySelectorAll('[data-node-id] > title').length,
      exportedDiagramTitle: parsed.getElementById('archify-diagram-title')?.textContent || null,
    };
  })()`);

  assert.equal(exported.hasSuppressedAttr, false, 'exported SVG must not contain internal data-archify-suppressed-title');
  assert.equal(exported.exportedNodeTitles, initial.managedCount, 'exported SVG must restore every node <title>');
  assert.equal(exported.exportedDiagramTitle, initial.diagramTitleText, 'exported SVG must preserve diagram-level title');

  // Click button to toggle ON.
  const toggledOn = await evalJson(`(() => {
    const btn = document.getElementById('btn-tooltips');
    btn.click();
    const svg = document.querySelector('.diagram-container > svg');
    return {
      pressed: btn.getAttribute('aria-pressed'),
      attr: document.documentElement.getAttribute('data-hover-tooltips'),
      enabled: Archify.hoverTooltips.enabled(),
      liveNodeTitleCount: svg.querySelectorAll('[data-node-id] > title').length,
      suppressedAttrCount: svg.querySelectorAll('[data-archify-suppressed-title]').length,
      stored: localStorage.getItem('archify-hover-tooltips'),
    };
  })()`);

  assert.equal(toggledOn.pressed, 'true');
  assert.equal(toggledOn.attr, 'on');
  assert.equal(toggledOn.enabled, true);
  assert.equal(toggledOn.liveNodeTitleCount, initial.managedCount, 'toggling on must restore all node <title> elements');
  assert.equal(toggledOn.suppressedAttrCount, 0);
  assert.equal(toggledOn.stored, 'on');

  // Reload without query params: persisted ON state must survive reload.
  await navigate();
  const afterReloadOn = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    pressed: document.getElementById('btn-tooltips').getAttribute('aria-pressed'),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
  })`);
  assert.equal(afterReloadOn.enabled, true);
  assert.equal(afterReloadOn.pressed, 'true');
  assert.equal(afterReloadOn.liveNodeTitleCount, initial.managedCount);

  // URL ?tooltips=off overrides persisted ON state.
  await navigate('?tooltips=off');
  const urlOff = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
  })`);
  assert.equal(urlOff.enabled, false);
  assert.equal(urlOff.liveNodeTitleCount, 0);

  // Click to turn OFF and verify reload stays OFF, then ?tooltips=on overrides persisted OFF.
  await navigate();
  await evalJson(`document.getElementById('btn-tooltips').click()`);
  await navigate();
  const afterReloadOff = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    stored: localStorage.getItem('archify-hover-tooltips'),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
  })`);
  assert.equal(afterReloadOff.enabled, false);
  assert.equal(afterReloadOff.stored, 'off');
  assert.equal(afterReloadOff.liveNodeTitleCount, 0);

  await navigate('?tooltips=on');
  const urlOn = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
  })`);
  assert.equal(urlOn.enabled, true);
  assert.equal(urlOn.liveNodeTitleCount, initial.managedCount);
});
