import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(root, 'archify/bin/archify.mjs');
const radialExample = path.join(root, 'archify/examples/radial.canvas.json');
const chromePath = process.env.ARCHIFY_CHROME ? findChrome() : null;

function runFinalize(specPath, outHtml, quality = 'showcase') {
  return spawnSync(
    process.execPath,
    [cliPath, 'finalize', 'canvas', specPath, outHtml, '--quality', quality, '--browser-check', '--no-update-notice', '--json'],
    { cwd: path.dirname(outHtml), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
}

function writeSpec(dir, name, svg, { quality = 'showcase' } = {}) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify({
    schema_version: 1,
    diagram_type: 'canvas',
    meta: {
      title: 'Canvas Browser Test',
      locale: 'en',
      output: `${path.basename(name, '.json')}.html`,
      visual_preset: 'classic',
      quality_profile: quality,
    },
    svg,
  }, null, 2));
  return file;
}

test('Open Canvas browser-check passes clean radial.canvas.json and exercises Viewer interactions, Direct Edit lock, Sketch preservation, and Excalidraw disable', { skip: !chromePath && 'Chrome not installed' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-canvas-browser-ok-'));
  let browser;
  try {
    const outHtml = path.join(dir, 'radial.html');
    const res = runFinalize(radialExample, outHtml, 'showcase');
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const receipt = JSON.parse(res.stdout);
    assert.equal(receipt.ok, true);
    assert.deepEqual(receipt.gates, {
      validate: 'pass',
      deliver: 'pass',
      check: 'pass',
      'browser-check': 'pass',
    });

    browser = new ChromeVisualBrowser(chromePath);
    const sessionId = await browser.sessionPromise;
    await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    const loaded = browser.cdp.waitFor('Page.loadEventFired', sessionId);
    await browser.cdp.send('Page.navigate', { url: pathToFileURL(outHtml).href }, sessionId);
    await loaded;

    const result = await browser.cdp.send('Runtime.evaluate', {
      expression: `(async function () {
        if (window.Archify && Archify.layoutStability && Archify.layoutStability.whenStable) {
          await Archify.layoutStability.whenStable();
        }
        const svg = document.querySelector('.diagram-container > svg');
        const core = svg.querySelector('g[data-node-id="core"]');
        const edge = svg.querySelector('g[data-node-id="edge"]');
        const audit = svg.querySelector('g[data-node-id="audit"]');

        // 1. Focus interaction works without insertBefore errors
        core.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const focused = svg.hasAttribute('data-focus-active') && core.getAttribute('aria-pressed') === 'true';

        // 2. Route Probe finds edge -> gateway -> core -> audit
        const routeRes = window.Archify && Archify.routeProbe
          ? (Archify.routeProbe.probe ? Archify.routeProbe.probe('edge', 'audit') : null)
          : null;
        core.dispatchEvent(new MouseEvent('click', { bubbles: true })); // clear focus

        // 3. Sketch preset skips geometry rewrite (keeps original <circle> and cubic path untouched)
        const origPathD = svg.querySelector('path[data-edge-id="edge-to-gateway"]').getAttribute('d');
        document.documentElement.setAttribute('data-preset', 'sketch');
        Archify.sketchSurface.sync();
        const sketchArtCount = svg.querySelectorAll('[data-sketch-art]').length;
        const afterPathD = svg.querySelector('path[data-edge-id="edge-to-gateway"]').getAttribute('d');
        document.documentElement.setAttribute('data-preset', 'classic');
        Archify.sketchSurface.sync();

        // 4. Excalidraw menu item is disabled for canvas
        const excalidrawBtn = document.querySelector('#export-menu button[data-format="excalidraw"]');
        const excalidrawDisabled = Boolean(excalidrawBtn && excalidrawBtn.disabled);

        // 5. Direct Edit enters layout-locked mode
        const editBtn = document.getElementById('btn-direct-edit');
        if (editBtn) editBtn.click();
        const directEditMode = document.documentElement.dataset.directEdit;
        const lockedVisible = !document.getElementById('edit-locked').hidden;
        if (editBtn) editBtn.click();

        return {
          diagramType: svg.getAttribute('data-diagram-type'),
          focused,
          routeHops: routeRes ? routeRes.hops : null,
          sketchArtCount,
          pathPreserved: origPathD === afterPathD,
          excalidrawDisabled,
          directEditMode,
          lockedVisible,
        };
      })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);

    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    const val = result.result.value;
    assert.equal(val.diagramType, 'canvas');
    assert.equal(val.focused, true);
    assert.equal(val.sketchArtCount, 0);
    assert.equal(val.pathPreserved, true);
    assert.equal(val.excalidrawDisabled, true);
    assert.equal(val.directEditMode, 'labels');
    assert.equal(val.lockedVisible, true);
  } finally {
    if (browser) await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Open Canvas browser-check blocks finalize on shape overflow, text overlap, edge-through-text, tiny CTM font, and Dark Standard contrast while allowing external labels', { skip: !chromePath && 'Chrome not installed' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-canvas-browser-gates-'));
  try {
    // 1. Circle data-label-boundary overflow -> canvas/label-outside-shape with svgLine
    const spillSpec = writeSpec(dir, 'spill.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='cache'>
    <circle cx='400' cy='250' r='36' fill='var(--mask)' stroke='var(--backend-stroke)' stroke-width='2' data-label-boundary=''/>
    <text x='400' y='255' text-anchor='middle' font-size='15' class='t-primary'>Distributed Cache Cluster</text>
  </g>
</svg>`);
    const spillRes = runFinalize(spillSpec, path.join(dir, 'spill.html'), 'showcase');
    assert.notEqual(spillRes.status, 0);
    const spillReceipt = JSON.parse(spillRes.stdout);
    assert.equal(spillReceipt.failedStage, 'browser-check');
    const spillDiag = spillReceipt.diagnostics.find((d) => d.code === 'canvas/label-outside-shape');
    assert.ok(spillDiag, JSON.stringify(spillReceipt.diagnostics));
    assert.equal(spillDiag.evidence.svgLine, 4);

    // 2. External radial label (NO data-label-boundary) -> PASS
    const extSpec = writeSpec(dir, 'external.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='orb'>
    <circle cx='400' cy='250' r='26' fill='var(--mask)' stroke='var(--frontend-stroke)' stroke-width='2'/>
    <text x='400' y='208' text-anchor='middle' font-size='14' class='t-primary'>External Orbit Label</text>
  </g>
</svg>`);
    const extRes = runFinalize(extSpec, path.join(dir, 'external.html'), 'showcase');
    assert.equal(extRes.status, 0, extRes.stderr || extRes.stdout);

    // 3. Overlapping text lines -> canvas/text-overlap
    const overlapSpec = writeSpec(dir, 'overlap.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a' data-node-label='Alpha'>
    <rect x='200' y='180' width='220' height='80' rx='10' fill='var(--mask)' stroke='var(--backend-stroke)'/>
    <text x='310' y='220' text-anchor='middle' font-size='16' class='t-primary'>Alpha Service</text>
    <text x='310' y='224' text-anchor='middle' font-size='16' class='t-primary'>Beta Collision</text>
  </g>
</svg>`);
    const overlapRes = runFinalize(overlapSpec, path.join(dir, 'overlap.html'), 'showcase');
    assert.notEqual(overlapRes.status, 0);
    const overlapReceipt = JSON.parse(overlapRes.stdout);
    assert.ok(overlapReceipt.diagnostics.some((d) => d.code === 'canvas/text-overlap'), JSON.stringify(overlapReceipt.diagnostics));

    // 4. Exposed edge crossing through text -> canvas/text-obscured
    const cutSpec = writeSpec(dir, 'cut.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a'>
    <rect x='80' y='200' width='120' height='60' rx='10' fill='var(--mask)' stroke='var(--frontend-stroke)'/>
    <text x='140' y='235' text-anchor='middle' font-size='14' class='t-primary'>Client</text>
  </g>
  <g data-node-id='b'>
    <rect x='600' y='200' width='120' height='60' rx='10' fill='var(--mask)' stroke='var(--backend-stroke)'/>
    <text x='660' y='235' text-anchor='middle' font-size='14' class='t-primary'>Server</text>
  </g>
  <path data-edge-from='a' data-edge-to='b' d='M 200 230 L 600 230' fill='none' stroke='var(--arrow)' stroke-width='2'/>
  <text x='400' y='234' text-anchor='middle' font-size='14' class='t-primary'>Uncovered Edge Label</text>
</svg>`);
    const cutRes = runFinalize(cutSpec, path.join(dir, 'cut.html'), 'showcase');
    assert.notEqual(cutRes.status, 0);
    const cutReceipt = JSON.parse(cutRes.stdout);
    assert.ok(cutReceipt.diagnostics.some((d) => d.code === 'canvas/text-obscured'), JSON.stringify(cutReceipt.diagnostics));

    // 5. Tiny projected font (via scale transform) -> canvas/text-too-small
    const tinySpec = writeSpec(dir, 'tiny.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a' data-node-label='Tiny'>
    <g transform='translate(400 250) scale(0.35)'>
      <text x='0' y='0' text-anchor='middle' font-size='14' class='t-primary'>Tiny Scaled Text</text>
    </g>
  </g>
</svg>`);
    const tinyRes = runFinalize(tinySpec, path.join(dir, 'tiny.html'), 'showcase');
    assert.notEqual(tinyRes.status, 0);
    const tinyReceipt = JSON.parse(tinyRes.stdout);
    assert.ok(tinyReceipt.diagnostics.some((d) => d.code === 'canvas/text-too-small'), JSON.stringify(tinyReceipt.diagnostics));

    // 6. Dark Standard contrast failure MUST block finalize (closes Dark Standard loophole!)
    const darkSpec = writeSpec(dir, 'dark-std.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='darkfail'>
    <rect x='250' y='200' width='300' height='80' rx='12' fill='var(--mask)' stroke='var(--panel-border)'/>
    <text x='400' y='245' text-anchor='middle' font-size='15' fill='#182238'>Invisible In Dark Theme</text>
  </g>
</svg>`, { quality: 'standard' });
    const darkRes = runFinalize(darkSpec, path.join(dir, 'dark-std.html'), 'standard');
    assert.notEqual(darkRes.status, 0);
    const darkReceipt = JSON.parse(darkRes.stdout);
    const darkDiag = darkReceipt.diagnostics.find((d) => d.code === 'canvas/low-contrast');
    assert.ok(darkDiag, JSON.stringify(darkReceipt.diagnostics));
    assert.ok(darkDiag.subject.viewports.some((v) => v.theme === 'dark'), JSON.stringify(darkDiag));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
