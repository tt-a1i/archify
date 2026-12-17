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

const ALL_PRESETS = ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook'];
const HAND_DRAWN = ['sketch', 'pastel', 'playbook', 'notebook'];

test('Hand-drawn presets render deterministically, preserve semantics/isolation/WebM strokes, tear down losslessly, and export intact', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run real-browser hand-drawn preset checks.',
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-hand-drawn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const archHtml = path.join(dir, 'web-app.html');
  const seqHtml = path.join(dir, 'sequence.html');
  const treeHtml = path.join(dir, 'tree.html');
  const classHtml = path.join(dir, 'class.html');
  const wfHtml = path.join(dir, 'waterfall.html');
  const lifeHtml = path.join(dir, 'lifecycle.html');
  execFileSync(process.execPath, [
    path.join(skill, 'bin/archify.mjs'), 'render', 'lifecycle',
    path.join(skill, 'examples/agent-run.lifecycle.json'), lifeHtml,
  ], { stdio: 'pipe' });
  execFileSync(process.execPath, [
    path.join(skill, 'bin/archify.mjs'), 'render', 'architecture',
    path.join(skill, 'examples/web-app.architecture.json'), archHtml,
  ], { stdio: 'pipe' });
  execFileSync(process.execPath, [
    path.join(skill, 'bin/archify.mjs'), 'render', 'sequence',
    path.join(skill, 'examples/cache-miss-request.sequence.json'), seqHtml,
  ], { stdio: 'pipe' });
  execFileSync(process.execPath, [
    path.join(skill, 'bin/archify.mjs'), 'render', 'tree',
    path.join(skill, 'examples/payment-platform.tree.json'), treeHtml,
  ], { stdio: 'pipe' });
  execFileSync(process.execPath, [
    path.join(skill, 'bin/archify.mjs'), 'render', 'class',
    path.join(skill, 'examples/payment-processors.class.json'), classHtml,
  ], { stdio: 'pipe' });
  execFileSync(process.execPath, [
    path.join(skill, 'bin/archify.mjs'), 'render', 'waterfall',
    path.join(skill, 'examples/checkout-request.waterfall.json'), wfHtml,
  ], { stdio: 'pipe' });

  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.ok(!res.exceptionDetails, res.exceptionDetails?.exception?.description || res.exceptionDetails?.text);
    return res.result?.value;
  };

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const loadedArch = browser.cdp.waitFor('Page.loadEventFired', session, 20000);
  await send('Page.navigate', { url: pathToFileURL(archHtml).href });
  await loadedArch;

  const archResult = await evalJs(`(async () => {
    await document.fonts.ready;
    const svg = document.querySelector('.diagram-container svg');
    const snapshotOriginalEdges = () => [...svg.querySelectorAll('path[data-edge-from]')].map((p) => ({
      d: p.getAttribute('d'),
      me: p.getAttribute('marker-end'),
    }));
    const baselineEdges = snapshotOriginalEdges();

    // 1. Grouped 4+4 Style Picker & real hint truncation check (.preset-option-copy small)
    const trigger = document.getElementById('btn-preset');
    const menu = document.getElementById('preset-menu');
    trigger.click();
    const groups = [...menu.querySelectorAll('.preset-menu-group')].length;
    const values = [...menu.querySelectorAll('[data-preset-value]')].map((el) => el.getAttribute('data-preset-value'));
    const hints = [...menu.querySelectorAll('.preset-option-copy small')];
    const clippedHints = hints
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.textContent);
    const key = (value) => new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(key('End'));
    const endPreset = document.activeElement.getAttribute('data-preset-value');
    document.activeElement.dispatchEvent(key('Home'));
    const homePreset = document.activeElement.getAttribute('data-preset-value');
    document.activeElement.dispatchEvent(key('Escape'));

    // 2. Render all 4 hand-drawn presets across light & dark + verify WebM stroke & node mask
    const setTheme = (theme) => {
      if (document.documentElement.getAttribute('data-theme') !== theme) Archify.theme.toggle();
    };
    const matrix = [];
    for (const preset of ${JSON.stringify(HAND_DRAWN)}) {
      for (const theme of ['light', 'dark']) {
        setTheme(theme);
        Archify.preset.apply(preset);
        const arts = svg.querySelectorAll('[data-sketch-art]').length;
        const label = svg.querySelector('[data-node-id] text');
        const fontFamily = label ? getComputedStyle(label).fontFamily : '';
        const bg = getComputedStyle(document.body).backgroundColor;
        const edge = svg.querySelector('path[data-edge-from]');
        const edgeStroke = edge ? getComputedStyle(edge).stroke : '';
        const nodeMask = svg.querySelector('[data-node-id] > rect.c-mask');
        const maskFill = nodeMask ? getComputedStyle(nodeMask).fill : '';
        matrix.push({ preset, theme, arts, fontFamily, bg, edgeStroke, maskFill });
      }
    }

    // 3. Focus isolation dims unrelated hand-drawn edges & hides ghost edge passes
    setTheme('light');
    Archify.preset.apply('sketch');
    const firstNode = svg.querySelector('[data-node-id]');
    firstNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const focusActive = svg.hasAttribute('data-focus-active');
    const dimmedEdges = [...svg.querySelectorAll('path[data-edge-from]')]
      .filter((p) => parseFloat(getComputedStyle(p).opacity) < 0.3).length;
    const visibleGhostPassesInFocus = [...svg.querySelectorAll('[data-sketch-edge-pass]')]
      .filter((p) => parseFloat(getComputedStyle(p).opacity) > 0.01).length;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    // 4. Deterministic overlay + lossless teardown back to classic
    const firstSketchPaths = [...svg.querySelectorAll('[data-sketch-art] path')].map((p) => p.getAttribute('d'));
    Archify.preset.apply('classic');
    const afterClassic = {
      arts: svg.querySelectorAll('[data-sketch-art]').length,
      hides: svg.querySelectorAll('.sk-hide').length,
      skEdges: svg.querySelectorAll('.sk-edge').length,
      origD: svg.querySelectorAll('[data-sk-orig-d]').length,
      edges: snapshotOriginalEdges(),
    };
    Archify.preset.apply('sketch');
    const secondSketchPaths = [...svg.querySelectorAll('[data-sketch-art] path')].map((p) => p.getAttribute('d'));

    // 5. Auto-theme & locked-light SVG exports preserve sketch art, Excalifont, and dual-theme CSS rules
    const origCreate = URL.createObjectURL.bind(URL);
    const origClick = HTMLAnchorElement.prototype.click;
    const blobs = new Map();
    const captureExport = async (format) => {
      let exportedBlob = null;
      URL.createObjectURL = function (blob) {
        const url = origCreate(blob);
        blobs.set(url, blob);
        return url;
      };
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) exportedBlob = blobs.get(this.href);
      };
      try {
        document.querySelector('#export-menu [data-format="' + format + '"]').click();
        for (let i = 0; i < 200 && !exportedBlob; i += 1) await new Promise((r) => setTimeout(r, 20));
      } finally {
        URL.createObjectURL = origCreate;
        HTMLAnchorElement.prototype.click = origClick;
      }
      return exportedBlob ? await exportedBlob.text() : '';
    };
    const lightSvgText = await captureExport('svg-light');
    const autoSvgText = await captureExport('svg');
    const hasSkOutline = svg.querySelectorAll('[data-node-id] > [data-sketch-art] > path.sk-outline').length > 0;
    const shareCardTargetsOutline = document.documentElement.innerHTML.includes('[data-sketch-art] > path.sk-outline');

    return {
      groups,
      values,
      hintCount: hints.length,
      clippedHints,
      endPreset,
      homePreset,
      matrix,
      focusActive,
      dimmedEdges,
      visibleGhostPassesInFocus,
      baselineEdges,
      afterClassic,
      deterministic: firstSketchPaths.length > 0 && JSON.stringify(firstSketchPaths) === JSON.stringify(secondSketchPaths),
      hasSkOutline,
      shareCardTargetsOutline,
      exportedLight: {
        ok: lightSvgText.length > 0,
        hasPreset: lightSvgText.includes('data-preset="sketch"'),
        hasArt: lightSvgText.includes('data-sketch-art'),
        hasExcalifont: lightSvgText.includes('Excalifont'),
        hasSkCss: lightSvgText.includes('.sk-hide'),
      },
      exportedAuto: {
        ok: autoSvgText.length > 0,
        hasDualMedia: autoSvgText.includes('prefers-color-scheme: light'),
        hasDarkChalkboard: autoSvgText.includes('#162922'),
        hasLightWhiteboard: autoSvgText.includes('#ffffff'),
        hasAdaptiveHachure: autoSvgText.includes('--sketch-hachure-extra-display'),
      },
    };
  })()`);

  assert.equal(archResult.groups, 2, 'Style Picker renders 2 preset groups');
  assert.deepEqual(archResult.values, ALL_PRESETS, 'Style Picker lists all 8 presets in order');
  assert.equal(archResult.hintCount, 8, 'Style Picker renders all 8 preset hints');
  assert.deepEqual(archResult.clippedHints, [], 'Style Picker option hints must not clip at desktop width');
  assert.equal(archResult.endPreset, 'notebook');
  assert.equal(archResult.homePreset, 'classic');
  for (const row of archResult.matrix) {
    assert.ok(row.arts > 0, `${row.preset}/${row.theme} renders hand-drawn overlay art`);
    assert.match(row.fontFamily, /Excalifont/, `${row.preset}/${row.theme} uses Excalifont`);
    assert.notEqual(row.edgeStroke, 'rgba(0, 0, 0, 0)', `${row.preset}/${row.theme} edge stroke stays opaque for WebM`);
    assert.notEqual(row.edgeStroke, 'none', `${row.preset}/${row.theme} edge stroke stays non-none for WebM`);
    assert.notEqual(row.maskFill, 'rgba(0, 0, 0, 0)', `${row.preset}/${row.theme} node mask stays opaque`);
  }
  const sketchDark = archResult.matrix.find((r) => r.preset === 'sketch' && r.theme === 'dark');
  assert.equal(sketchDark.bg, 'rgb(22, 41, 34)', 'sketch dark uses vintage chalkboard background');
  assert.equal(archResult.focusActive, true, 'clicking node activates focus mode');
  assert.ok(archResult.dimmedEdges > 0, 'focus mode dims unrelated hand-drawn edges');
  assert.equal(archResult.visibleGhostPassesInFocus, 0, 'focus mode hides decorative ghost edge passes');
  assert.equal(archResult.deterministic, true, 'sketch overlay geometry is deterministic across toggles');
  assert.equal(archResult.afterClassic.arts, 0, 'teardown removes all sketch art');
  assert.equal(archResult.afterClassic.hides, 0, 'teardown removes all .sk-hide markers');
  assert.equal(archResult.afterClassic.skEdges, 0, 'teardown removes all .sk-edge markers');
  assert.equal(archResult.afterClassic.origD, 0, 'teardown clears data-sk-orig-d');
  assert.deepEqual(archResult.afterClassic.edges, archResult.baselineEdges, 'teardown restores exact original edge geometry and markers');
  assert.equal(archResult.hasSkOutline, true, 'hand-drawn nodes tag their primary outline with .sk-outline');
  assert.equal(archResult.shareCardTargetsOutline, true, 'Share Card highlight CSS targets .sk-outline');
  assert.deepEqual(archResult.exportedLight, {
    ok: true,
    hasPreset: true,
    hasArt: true,
    hasExcalifont: true,
    hasSkCss: true,
  }, 'exported light standalone SVG keeps hand-drawn preset art and embedded Excalifont');
  assert.deepEqual(archResult.exportedAuto, {
    ok: true,
    hasDualMedia: true,
    hasDarkChalkboard: true,
    hasLightWhiteboard: true,
    hasAdaptiveHachure: true,
  }, 'exported auto-theme standalone SVG carries adaptive light/dark hand-drawn variables');

  // 6. Sequence lifelines keep their hairline dashed stroke under hand-drawn presets
  const loadedSeq = browser.cdp.waitFor('Page.loadEventFired', session, 20000);
  await send('Page.navigate', { url: pathToFileURL(seqHtml).href });
  await loadedSeq;
  const seqResult = await evalJs(`(async () => {
    await document.fonts.ready;
    Archify.preset.apply('sketch');
    const lifelines = [...document.querySelectorAll('svg path[stroke-dasharray="3,7"]')];
    return {
      count: lifelines.length,
      untouched: lifelines.every((el) => !el.classList.contains('sk-edge') && el.getAttribute('stroke-width') === '0.8'),
    };
  })()`);
  assert.ok(seqResult.count > 0, 'sequence fixture has lifelines');
  assert.equal(seqResult.untouched, true, 'sequence lifelines keep their hairline dash pattern under hand-drawn presets');

  // 7. Tree root node contrast + branch collapse leaves 0 floating sketch edge passes
  const loadedTree = browser.cdp.waitFor('Page.loadEventFired', session, 20000);
  await send('Page.navigate', { url: pathToFileURL(treeHtml).href });
  await loadedTree;
  const treeResult = await evalJs(`(async () => {
    await document.fonts.ready;
    if (document.documentElement.getAttribute('data-theme') !== 'light') Archify.theme.toggle();
    const classicJunctions = [...document.querySelectorAll('svg circle[data-junction-keys]')]
      .map((dot) => [dot.getAttribute('cx'), dot.getAttribute('cy')]);
    Archify.preset.apply('playbook');
    const rootLabel = document.querySelector('.tree-hue-root .tree-label');
    const stack = document.querySelector('[data-tree-stack]');
    const fill = rootLabel ? getComputedStyle(rootLabel).fill : '';
    const stackOpacity = stack ? getComputedStyle(stack).opacity : 'none';
    const root = rootLabel.closest('[data-node-id]');
    root.setAttribute('data-change-context', 'subdued');
    Archify.preset.apply('sketch');
    Archify.preset.apply('playbook');
    const reviewFill = getComputedStyle(root.querySelector('rect.tree-root')).fill;
    const reviewLabel = getComputedStyle(rootLabel).fill;
    root.removeAttribute('data-change-context');
    Archify.preset.apply('sketch');
    const sketchJunctions = [...document.querySelectorAll('svg circle[data-junction-keys]')]
      .map((dot) => [dot.getAttribute('cx'), dot.getAttribute('cy')]);
    const toggleBtn = document.querySelector('[data-tree-toggle]');
    if (toggleBtn) toggleBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const floatingPasses = document.querySelectorAll('svg [data-sketch-edge-pass]').length;
    return { fill, reviewFill, reviewLabel, stackOpacity, floatingPasses, classicJunctions, sketchJunctions };
  })()`);
  assert.equal(treeResult.fill, 'rgb(17, 24, 39)', 'Tree root label uses dark ink on light Playbook card');
  assert.notEqual(treeResult.reviewLabel, treeResult.reviewFill, 'Change-review root label remains visible on the preserved native fill');
  if (treeResult.stackOpacity !== 'none') {
    assert.equal(treeResult.stackOpacity, '0', 'Tree decorative stack shadow hides under hand-drawn preset');
  }
  assert.equal(treeResult.floatingPasses, 0, 'Tree branches emit no floating second-pass edges on collapse');
  assert.ok(treeResult.classicJunctions.length > 0, 'Tree fixture has junction dots');
  assert.notDeepEqual(treeResult.sketchJunctions, treeResult.classicJunctions,
    'Tree junction dots still follow their redrawn branch geometry in Sketch mode');

  // 8. Class diagram preserves marker-start inheritance bus direction & skips solid second pass on .cl-dashed
  const loadedClass = browser.cdp.waitFor('Page.loadEventFired', session, 20000);
  await send('Page.navigate', { url: pathToFileURL(classHtml).href });
  await loadedClass;
  const classResult = await evalJs(`(async () => {
    await document.fonts.ready;
    const beforeJunctions = [...document.querySelectorAll('svg circle[data-junction-keys]')]
      .map((dot) => [dot.getAttribute('cx'), dot.getAttribute('cy')]);
    const beforeMarkerStart = [...document.querySelectorAll('svg path[marker-start]')].map((p) => p.getAttribute('d'));
    Archify.preset.apply('sketch');
    const afterMarkerStart = [...document.querySelectorAll('svg path[marker-start]')].map((p) => p.getAttribute('d'));
    const afterJunctions = [...document.querySelectorAll('svg circle[data-junction-keys]')]
      .map((dot) => [dot.getAttribute('cx'), dot.getAttribute('cy')]);
    const dashedSecondPasses = [...document.querySelectorAll('svg path.cl-dashed')]
      .filter((p) => p.nextElementSibling && p.nextElementSibling.hasAttribute('data-sketch-edge-pass')).length;
    return {
      count: beforeMarkerStart.length,
      preserved: JSON.stringify(beforeMarkerStart) === JSON.stringify(afterMarkerStart),
      dashedSecondPasses,
      junctionCount: beforeJunctions.length,
      junctionsStable: JSON.stringify(beforeJunctions) === JSON.stringify(afterJunctions),
    };
  })()`);
  assert.equal(classResult.preserved, true, 'Class diagram marker-start bus geometry stays intact (not inverted)');
  assert.equal(classResult.dashedSecondPasses, 0, 'Class diagram .cl-dashed edges never receive a solid second pass');
  assert.ok(classResult.junctionCount > 0, 'Class fixture has hierarchy-bus junction dots');
  assert.equal(classResult.junctionsStable, true, 'Class hierarchy-bus junction dots stay on their unchanged paths in Sketch mode');

  // 9. Waterfall timing bars preserve parent-span / solid / incomplete semantics untouched
  const loadedWf = browser.cdp.waitFor('Page.loadEventFired', session, 20000);
  await send('Page.navigate', { url: pathToFileURL(wfHtml).href });
  await loadedWf;
  const wfResult = await evalJs(`(async () => {
    await document.fonts.ready;
    Archify.preset.apply('sketch');
    const bars = [...document.querySelectorAll('svg rect.wf-span, svg rect.wf-solid, svg rect.wf-open')];
    return {
      count: bars.length,
      hiddenBars: bars.filter((r) => r.classList.contains('sk-hide')).length,
    };
  })()`);
  assert.ok(wfResult.count > 0, 'waterfall fixture renders timing bars');
  assert.equal(wfResult.hiddenBars, 0, 'waterfall timing bars keep their authored span/solid/open paint');

  // 10. Change-review nodes & boundaries preserve data-change / data-change-context status paint
  const changeSrc = JSON.parse(fs.readFileSync(path.join(skill, 'examples/web-app.architecture.json'), 'utf8'));
  changeSrc.components[0].change = 'removed';
  changeSrc.components[1].change = 'added';
  if (changeSrc.boundaries?.[0]) changeSrc.boundaries[0].change = 'modified';
  const changeJson = path.join(dir, 'change-review.architecture.json');
  const changeHtml = path.join(dir, 'change-review.html');
  fs.writeFileSync(changeJson, JSON.stringify(changeSrc));
  execFileSync(process.execPath, [
    path.join(skill, 'bin/archify.mjs'), 'render', 'architecture', changeJson, changeHtml,
  ], { stdio: 'pipe' });
  const loadedChange = browser.cdp.waitFor('Page.loadEventFired', session, 20000);
  await send('Page.navigate', { url: pathToFileURL(changeHtml).href });
  await loadedChange;
  const changeResult = await evalJs(`(async () => {
    await document.fonts.ready;
    Archify.preset.apply('sketch');
    const changeRects = document.querySelectorAll('svg [data-change] rect:not(.c-mask), svg [data-change-context] rect:not(.c-mask), svg rect[data-change], svg rect[data-change-context]').length;
    const hiddenChangeRects = document.querySelectorAll('svg [data-change] rect.sk-hide, svg [data-change-context] rect.sk-hide, svg rect[data-change].sk-hide, svg rect[data-change-context].sk-hide').length;
    return { changeRects, hiddenChangeRects };
  })()`);
  assert.ok(changeResult.changeRects > 0, 'change-review diagram has change-annotated rectangles');
  assert.equal(changeResult.hiddenChangeRects, 0, 'change-review nodes and boundaries keep their authored status paint');

  // 11. Lifecycle state cards resolve semantic paint tone from rect.c-* class (not fallback external)
  const loadedLife = browser.cdp.waitFor('Page.loadEventFired', session, 20000);
  await send('Page.navigate', { url: pathToFileURL(lifeHtml).href });
  await loadedLife;
  const lifeResult = await evalJs(`(async () => {
    await document.fonts.ready;
    Archify.preset.apply('sketch');
    const securityCard = document.querySelector('svg g[data-node-id]:has(> rect.c-security)');
    const outline = securityCard ? securityCard.querySelector('[data-sketch-art] path.sk-outline') : null;
    return {
      found: Boolean(securityCard),
      strokeAttr: outline ? outline.getAttribute('stroke') : '',
    };
  })()`);
  assert.equal(lifeResult.found, true, 'lifecycle fixture has a failure/security state card');
  assert.equal(lifeResult.strokeAttr, 'var(--security-stroke)', 'lifecycle failure card preserves security stroke token');
});
