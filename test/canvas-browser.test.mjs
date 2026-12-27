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

        // 6. Navigation dock sits clear below the SVG stage (zero overlap)
        const nav = document.querySelector('.diagram-container .diagram-nav');
        const svgRect = svg.getBoundingClientRect();
        const navRect = nav.getBoundingClientRect();
        const dockClearBelowSvg = navRect.top >= svgRect.bottom + 8;

        return {
          diagramType: svg.getAttribute('data-diagram-type'),
          focused,
          routeHops: routeRes ? routeRes.hops : null,
          sketchArtCount,
          pathPreserved: origPathD === afterPathD,
          excalidrawDisabled,
          directEditMode,
          lockedVisible,
          dockClearBelowSvg,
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
    assert.equal(val.dockClearBelowSvg, true);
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

test('audit browser regressions: transparent backdrop cannot mask edge crossing, soft halo/transparent ring do not false-positive, multi-tspan & gradient text contrast and opaque decorative cover are enforced', { skip: !chromePath && 'Chrome not installed' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-canvas-audit-p1-'));
  try {
    // P1 #4a: transparent rect between edge and text must NOT hide edge-through-text
    const transpBackdropSpec = writeSpec(dir, 'transp-backdrop.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a'><rect x='80' y='200' width='120' height='60' rx='10' fill='var(--mask)' stroke='var(--frontend-stroke)'/><text x='140' y='235' text-anchor='middle' font-size='14' class='t-primary'>Client</text></g>
  <g data-node-id='b'><rect x='600' y='200' width='120' height='60' rx='10' fill='var(--mask)' stroke='var(--backend-stroke)'/><text x='660' y='235' text-anchor='middle' font-size='14' class='t-primary'>Server</text></g>
  <path data-edge-from='a' data-edge-to='b' d='M 200 230 L 600 230' fill='none' stroke='var(--arrow)' stroke-width='2'/>
  <rect x='320' y='215' width='160' height='30' fill='transparent'/>
  <text x='400' y='234' text-anchor='middle' font-size='14' class='t-primary'>Fake Masked</text>
</svg>`);
    const transpBackdropRes = runFinalize(transpBackdropSpec, path.join(dir, 'transp-backdrop.html'), 'showcase');
    assert.notEqual(transpBackdropRes.status, 0);
    assert.ok(JSON.parse(transpBackdropRes.stdout).diagnostics.some((d) => d.code === 'canvas/text-obscured'));

    // P1 #4b: transparent stroke ring and soft translucent glow after text must PASS (no false positive)
    const softHaloSpec = writeSpec(dir, 'soft-halo.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a'>
    <circle cx='400' cy='250' r='70' fill='var(--mask)' stroke='var(--backend-stroke)' stroke-width='2'/>
    <text x='400' y='255' text-anchor='middle' font-size='15' class='t-primary'>Soft Glow OK</text>
    <circle cx='400' cy='250' r='76' fill='transparent' stroke='var(--frontend-stroke)' stroke-width='1.5'/>
    <circle cx='400' cy='250' r='82' fill='rgba(56,189,248,0.08)'/>
  </g>
</svg>`);
    const softHaloRes = runFinalize(softHaloSpec, path.join(dir, 'soft-halo.html'), 'showcase');
    assert.equal(softHaloRes.status, 0, softHaloRes.stderr || softHaloRes.stdout);

    // P1 #5a: multi-tspan low-contrast second tspan must be caught
    const tspanSpec = writeSpec(dir, 'tspan-contrast.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a' data-node-label='Mixed Contrast'>
    <rect x='220' y='200' width='360' height='80' rx='12' fill='#ffffff' stroke='#334155'/>
    <text x='400' y='246' text-anchor='middle'><tspan font-size='12' fill='#000000'>OK </tspan><tspan font-size='18' fill='#fefefe'>INVISIBLE</tspan></text>
  </g>
</svg>`);
    const tspanRes = runFinalize(tspanSpec, path.join(dir, 'tspan-contrast.html'), 'showcase');
    assert.notEqual(tspanRes.status, 0);
    assert.ok(JSON.parse(tspanRes.stdout).diagnostics.some((d) => d.code === 'canvas/low-contrast'));

    // P1 #5b: gradient-filled invisible text must be caught
    const gradTextSpec = writeSpec(dir, 'grad-text.json', `<svg viewBox='0 0 800 500'>
  <defs>
    <linearGradient id='ghost' x1='0%' y1='0%' x2='100%' y2='0%'>
      <stop offset='0%' stop-color='#ffffff'/>
      <stop offset='100%' stop-color='#f8fafc'/>
    </linearGradient>
  </defs>
  <g data-node-id='a'>
    <rect x='240' y='200' width='320' height='80' rx='12' fill='#ffffff' stroke='#334155'/>
    <text x='400' y='246' text-anchor='middle' font-size='16' fill='url(#ghost)'>Ghost Text</text>
  </g>
</svg>`);
    const gradTextRes = runFinalize(gradTextSpec, path.join(dir, 'grad-text.html'), 'showcase');
    assert.notEqual(gradTextRes.status, 0);
    assert.ok(JSON.parse(gradTextRes.stdout).diagnostics.some((d) => d.code === 'canvas/low-contrast'));

    // P1 #6: opaque <g data-decoration="true"><rect/></g> painted AFTER text must be caught
    const decCoverSpec = writeSpec(dir, 'dec-cover.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a'>
    <rect x='250' y='200' width='300' height='80' rx='12' fill='var(--mask)' stroke='var(--panel-border)'/>
    <text x='400' y='246' text-anchor='middle' font-size='16' class='t-primary'>Hidden Text</text>
  </g>
  <g data-decoration='true'>
    <rect x='260' y='210' width='280' height='60' fill='#ffffff'/>
  </g>
</svg>`);
    const decCoverRes = runFinalize(decCoverSpec, path.join(dir, 'dec-cover.html'), 'showcase');
    assert.notEqual(decCoverRes.status, 0);
    assert.ok(JSON.parse(decCoverRes.stdout).diagnostics.some((d) => d.code === 'canvas/text-obscured'));

    // Bounded spatial grid: extreme scale(100000) finishes quickly without OOM/hang and still catches overlap + clipping
    const hugeScaleSpec = writeSpec(dir, 'huge-scale.json', `<svg viewBox='0 0 800 500'>
  <g data-node-id='a' data-node-label='Giant'>
    <g transform='scale(100000)'><text x='0' y='0.005' font-size='14' class='t-primary'>Giant</text></g>
  </g>
  <g data-node-id='b' data-node-label='Normal'>
    <text x='400' y='240' text-anchor='middle' font-size='16' class='t-primary'>Normal</text>
  </g>
</svg>`);
    const hugeScaleRes = runFinalize(hugeScaleSpec, path.join(dir, 'huge-scale.html'), 'showcase');
    assert.notEqual(hugeScaleRes.status, 0);
    const hugeScaleOut = JSON.parse(hugeScaleRes.stdout);
    assert.equal(hugeScaleOut.gates['browser-check'], 'fail');
    assert.ok(hugeScaleOut.diagnostics.some((d) => d.code === 'canvas/text-clipped'));
    assert.ok(hugeScaleOut.diagnostics.some((d) => d.code === 'canvas/text-overlap'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
