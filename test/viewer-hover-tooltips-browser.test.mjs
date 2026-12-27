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
    const relTargets = [...svg.querySelectorAll('[data-relationship-hit-key]')];
    const relTitles = [...svg.querySelectorAll('[data-relationship-hit-key] > title')];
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
      relTargetCount: relTargets.length,
      liveRelTitleCount: relTitles.length,
      diagramTitleText: diagramTitle ? diagramTitle.textContent : null,
      rootTitle: svg.querySelector(':scope > title')?.textContent || null,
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
  assert.ok(initial.relTargetCount > 0, 'fixture should install relationship hit targets');
  assert.equal(initial.liveRelTitleCount, 0, 'relationship hit-target <title> elements must also be suppressed by default');
  assert.ok(initial.diagramTitleText, 'diagram-level <title id="archify-diagram-title"> must remain intact');
  assert.equal(initial.rootTitle, null, 'no ancestor title may supply a fallback popup over a node');
  const ax = await send('Accessibility.getFullAXTree');
  assert.ok(ax.nodes.some(node => node.role.value === 'image' && node.name?.value.includes(initial.diagramTitleText)),
    'the diagram must retain its accessible name with tooltips off');
  assert.equal(initial.ariaLabelCount, initial.nodeCount, 'all nodes must keep their aria-label semantics');

  // Verify canonical SVG export restores <title> elements and strips internal suppression attributes while tooltips are OFF.
  const exported = await evalJson(`(async () => {
    let blob;
    const origCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (value) => {
      blob = value;
      return origCreate(value);
    };
    try {
      await Archify.exportMenu.run('svg');
    } finally {
      URL.createObjectURL = origCreate;
    }
    const capturedSvg = await blob.text();
    const parsed = new DOMParser().parseFromString(capturedSvg, 'image/svg+xml');
    return {
      hasSuppressedAttr: capturedSvg.includes('data-archify-suppressed-title'),
      exportedNodeTitles: parsed.querySelectorAll('[data-node-id] > title').length,
      exportedDiagramTitle: parsed.querySelector('svg > title#archify-diagram-title')?.textContent || null,
    };
  })()`);

  assert.equal(exported.hasSuppressedAttr, false, 'exported SVG must not contain internal data-archify-suppressed-title');
  assert.equal(exported.exportedNodeTitles, initial.nodeCount, 'exported SVG must restore every node <title>');
  assert.equal(exported.exportedDiagramTitle, initial.diagramTitleText, 'exported SVG must preserve diagram-level title');

  // Click button to toggle ON.
  const toggledOn = await evalJson(`(() => {
    const btn = document.getElementById('btn-tooltips');
    btn.click();
    const svg = document.querySelector('.diagram-container > svg');
    return {
      pressed: btn.getAttribute('aria-pressed'),
      ariaLabel: btn.getAttribute('aria-label'),
      attr: document.documentElement.getAttribute('data-hover-tooltips'),
      enabled: Archify.hoverTooltips.enabled(),
      liveNodeTitleCount: svg.querySelectorAll('[data-node-id] > title').length,
      liveRelTitleCount: svg.querySelectorAll('[data-relationship-hit-key] > title').length,
      suppressedAttrCount: svg.querySelectorAll('[data-archify-suppressed-title]').length,
      stored: localStorage.getItem('archify-hover-tooltips'),
      rootTitle: svg.querySelector(':scope > title#archify-diagram-title')?.textContent || null,
    };
  })()`);

  assert.equal(toggledOn.pressed, 'true');
  assert.equal(toggledOn.rootTitle, initial.diagramTitleText);
  assert.equal(toggledOn.ariaLabel, initial.ariaLabel, 'accessible name must stay stable when toggling aria-pressed');
  assert.equal(toggledOn.attr, 'on');
  assert.equal(toggledOn.enabled, true);
  assert.equal(toggledOn.liveNodeTitleCount, initial.nodeCount, 'toggling on must restore all node <title> elements');
  assert.equal(toggledOn.liveRelTitleCount, initial.relTargetCount, 'toggling on must restore all relationship hit-target <title> elements');
  assert.equal(toggledOn.suppressedAttrCount, 0);
  assert.equal(toggledOn.stored, 'on');

  // Reload without query params: persisted ON state must survive reload.
  await navigate();
  const afterReloadOn = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    pressed: document.getElementById('btn-tooltips').getAttribute('aria-pressed'),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
    liveRelTitleCount: document.querySelectorAll('.diagram-container > svg [data-relationship-hit-key] > title').length,
  })`);
  assert.equal(afterReloadOn.enabled, true);
  assert.equal(afterReloadOn.pressed, 'true');
  assert.equal(afterReloadOn.liveNodeTitleCount, initial.nodeCount);
  assert.equal(afterReloadOn.liveRelTitleCount, initial.relTargetCount);

  // URL ?tooltips=off overrides persisted ON state.
  await navigate('?tooltips=off');
  const urlOff = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
    liveRelTitleCount: document.querySelectorAll('.diagram-container > svg [data-relationship-hit-key] > title').length,
  })`);
  assert.equal(urlOff.enabled, false);
  assert.equal(urlOff.liveNodeTitleCount, 0);
  assert.equal(urlOff.liveRelTitleCount, 0);

  // Click to turn OFF and verify reload stays OFF, then ?tooltips=on overrides persisted OFF.
  await navigate();
  await evalJson(`document.getElementById('btn-tooltips').click()`);
  await navigate();
  const afterReloadOff = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    stored: localStorage.getItem('archify-hover-tooltips'),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
    liveRelTitleCount: document.querySelectorAll('.diagram-container > svg [data-relationship-hit-key] > title').length,
  })`);
  assert.equal(afterReloadOff.enabled, false);
  assert.equal(afterReloadOff.stored, 'off');
  assert.equal(afterReloadOff.liveNodeTitleCount, 0);
  assert.equal(afterReloadOff.liveRelTitleCount, 0);

  await navigate('?tooltips=on');
  const urlOn = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
    liveRelTitleCount: document.querySelectorAll('.diagram-container > svg [data-relationship-hit-key] > title').length,
  })`);
  assert.equal(urlOn.enabled, true);
  assert.equal(urlOn.liveNodeTitleCount, initial.nodeCount);
  assert.equal(urlOn.liveRelTitleCount, initial.relTargetCount);

  // Chrome-free ?embed=1 mode keeps native <title> details enabled by default (since toolbar is hidden),
  // while still honoring explicit ?tooltips=off.
  await navigate('?embed=1');
  const embedDefault = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
  })`);
  assert.equal(embedDefault.enabled, true, 'chrome-free embed should keep native <title> tooltips enabled by default');
  assert.equal(embedDefault.liveNodeTitleCount, initial.nodeCount);

  await navigate('?embed=1&tooltips=off');
  const embedExplicitOff = await evalJson(`({
    enabled: Archify.hoverTooltips.enabled(),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
  })`);
  assert.equal(embedExplicitOff.enabled, false, 'explicit ?tooltips=off should still suppress tooltips in embed mode');
  assert.equal(embedExplicitOff.liveNodeTitleCount, 0);

  // Direct Edit synchronization: renaming while tooltips are OFF must update both exported SVG and restored live title;
  // renaming while ON then toggling OFF must also keep the updated title in exported SVG; Reset must restore the original title.
  await navigate('?tooltips=off');
  const directEditSync = await evalJson(`(async () => {
    const svg = document.querySelector('.diagram-container > svg');
    const firstNode = svg.querySelector('[data-node-id]');
    const nodeId = firstNode.getAttribute('data-node-id');
    const originalTitle = Archify.hoverTooltips.titleText(firstNode);
    const diagramTitle = document.getElementById('archify-diagram-title').textContent;

    async function exportNodeTitle() {
      let blob;
      const origCreate = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (value) => {
        blob = value;
        return origCreate(value);
      };
      try {
        await Archify.exportMenu.run('svg');
      } finally {
        URL.createObjectURL = origCreate;
      }
      const capturedSvg = await blob.text();
      const parsed = new DOMParser().parseFromString(capturedSvg, 'image/svg+xml');
      return parsed.querySelector('[data-node-id="' + nodeId + '"] > title')?.textContent || null;
    }

    Archify.directEdit.enter();
    const appliedOff = Archify.directEdit.applyPatch({
      schemaVersion: 1,
      diagramTitle,
      nodes: { [nodeId]: { dx: 0, dy: 0, label: 'Renamed While Off' } },
      edges: {},
    });
    const exportedAfterEditOff = await exportNodeTitle();

    Archify.hoverTooltips.set(true, { persist: false });
    const liveAfterEnable = firstNode.querySelector(':scope > title')?.textContent || null;

    const appliedOn = Archify.directEdit.applyPatch({
      schemaVersion: 1,
      diagramTitle,
      nodes: { [nodeId]: { dx: 0, dy: 0, label: 'Renamed While On' } },
      edges: {},
    });
    Archify.hoverTooltips.set(false, { persist: false });
    const exportedAfterEditOnThenOff = await exportNodeTitle();

    Archify.directEdit.reset();
    Archify.hoverTooltips.set(true, { persist: false });
    const liveAfterReset = firstNode.querySelector(':scope > title')?.textContent || null;

    return {
      originalTitle,
      appliedOff,
      exportedAfterEditOff,
      liveAfterEnable,
      appliedOn,
      exportedAfterEditOnThenOff,
      liveAfterReset,
    };
  })()`);

  assert.equal(directEditSync.appliedOff, true);
  assert.ok(directEditSync.exportedAfterEditOff.includes('Renamed While Off'), 'export while tooltips off must reflect Direct Edit rename');
  assert.ok(directEditSync.liveAfterEnable.includes('Renamed While Off'), 'enabling tooltips must restore the Direct Edit renamed title');
  assert.equal(directEditSync.appliedOn, true);
  assert.ok(directEditSync.exportedAfterEditOnThenOff.includes('Renamed While On'), 'export after editing with tooltips on then toggling off must keep renamed title');
  assert.equal(directEditSync.liveAfterReset, directEditSync.originalTitle, 'Direct Edit reset must restore original title');

  const restoredWithoutRootTitle = await evalJson(`(() => {
    Archify.hoverTooltips.set(false, { persist: false });
    document.getElementById('archify-diagram-title').remove();
    Archify.hoverTooltips.set(true, { persist: false });
    return document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length;
  })()`);
  assert.equal(restoredWithoutRootTitle, initial.nodeCount, 'a detached diagram title must not block node title restoration');
});
