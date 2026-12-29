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

test('Viewer silently suppresses native SVG <title> hover tooltips without a toolbar button while preserving export, Direct Edit, and accessibility semantics', {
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
    const diagramTitle = document.getElementById('archify-diagram-title');
    const nodeTitles = [...svg.querySelectorAll('[data-node-id] > title')];
    const relTargets = [...svg.querySelectorAll('[data-relationship-hit-key]')];
    const relTitles = [...svg.querySelectorAll('[data-relationship-hit-key] > title')];
    const nodes = [...svg.querySelectorAll('[data-node-id]')];
    const ariaLabels = nodes.map(n => n.getAttribute('aria-label')).filter(Boolean);
    return {
      hasToolbarButton: Boolean(document.getElementById('btn-tooltips')),
      hasHoverAttr: document.documentElement.hasAttribute('data-hover-tooltips'),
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

  assert.equal(initial.hasToolbarButton, false, 'toolbar must not render a #btn-tooltips button');
  assert.equal(initial.hasHoverAttr, false, 'root element must not carry legacy data-hover-tooltips toggle state');
  assert.ok(initial.managedCount > 0, 'should suppress at least one element-level <title>');
  assert.equal(initial.liveNodeTitleCount, 0, 'element-level <title> elements must be suppressed in live DOM');
  assert.ok(initial.relTargetCount > 0, 'fixture should install relationship hit targets');
  assert.equal(initial.liveRelTitleCount, 0, 'relationship hit-target <title> elements must also be suppressed');
  assert.ok(initial.diagramTitleText, 'diagram-level <title id="archify-diagram-title"> must remain intact');
  assert.equal(initial.rootTitle, null, 'no ancestor title may supply a fallback popup over a node');
  const ax = await send('Accessibility.getFullAXTree');
  assert.ok(ax.nodes.some(node => node.role.value === 'image' && node.name?.value.includes(initial.diagramTitleText)),
    'the diagram must retain its accessible name with native hover tooltips suppressed');
  assert.equal(initial.ariaLabelCount, initial.nodeCount, 'all nodes must keep their aria-label semantics');

  // Embed mode also suppresses native <title> popups consistently.
  await navigate('?embed=1');
  const embedState = await evalJson(`({
    hasToolbarButton: Boolean(document.getElementById('btn-tooltips')),
    liveNodeTitleCount: document.querySelectorAll('.diagram-container > svg [data-node-id] > title').length,
    liveRelTitleCount: document.querySelectorAll('.diagram-container > svg [data-relationship-hit-key] > title').length,
  })`);
  assert.equal(embedState.hasToolbarButton, false);
  assert.equal(embedState.liveNodeTitleCount, 0, 'embed mode must also suppress native node <title> tooltips');
  assert.equal(embedState.liveRelTitleCount, 0, 'embed mode must also suppress native relationship <title> tooltips');

  // Verify canonical SVG export restores <title> elements and strips internal suppression attributes.
  await navigate();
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
      hasTitleHolder: capturedSvg.includes('data-archify-title-holder'),
      exportedNodeTitles: parsed.querySelectorAll('[data-node-id] > title').length,
      exportedDiagramTitle: parsed.querySelector('svg > title#archify-diagram-title')?.textContent || null,
    };
  })()`);

  assert.equal(exported.hasSuppressedAttr, false, 'exported SVG must not contain internal data-archify-suppressed-title');
  assert.equal(exported.hasTitleHolder, false, 'exported SVG must not contain internal data-archify-title-holder');
  assert.equal(exported.exportedNodeTitles, initial.nodeCount, 'exported SVG must restore every node <title>');
  assert.equal(exported.exportedDiagramTitle, initial.diagramTitleText, 'exported SVG must preserve diagram-level title');

  // Direct Edit synchronization: renaming must update the suppressed title in exported SVG,
  // and Reset must restore the original title.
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
    const applied = Archify.directEdit.applyPatch({
      schemaVersion: 1,
      diagramTitle,
      nodes: { [nodeId]: { dx: 0, dy: 0, label: 'Renamed In Direct Edit' } },
      edges: {},
    });
    const exportedAfterEdit = await exportNodeTitle();
    const liveTitleCountAfterEdit = svg.querySelectorAll('[data-node-id] > title').length;

    Archify.directEdit.reset();
    const exportedAfterReset = await exportNodeTitle();

    return {
      originalTitle,
      applied,
      exportedAfterEdit,
      liveTitleCountAfterEdit,
      exportedAfterReset,
    };
  })()`);

  assert.equal(directEditSync.applied, true);
  assert.equal(directEditSync.liveTitleCountAfterEdit, 0, 'Direct Edit must keep live <title> suppressed');
  assert.ok(directEditSync.exportedAfterEdit.includes('Renamed In Direct Edit'), 'export must reflect Direct Edit rename');
  assert.equal(directEditSync.exportedAfterReset, directEditSync.originalTitle, 'Direct Edit reset must restore original exported title');

  // A detached diagram title inside the holder must not break SVG export cleanup.
  const exportedWithoutRootTitle = await evalJson(`(async () => {
    document.getElementById('archify-diagram-title').remove();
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
      hasTitleHolder: capturedSvg.includes('data-archify-title-holder'),
      hasLiteralNull: capturedSvg.includes('>null<'),
      exportedNodeTitles: parsed.querySelectorAll('[data-node-id] > title').length,
    };
  })()`);
  assert.equal(exportedWithoutRootTitle.hasTitleHolder, false);
  assert.equal(exportedWithoutRootTitle.hasLiteralNull, false);
  assert.equal(exportedWithoutRootTitle.exportedNodeTitles, initial.nodeCount);
});
