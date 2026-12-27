import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { findChrome } from '../archify/bin/visual-check.mjs';
import { createSharedVisualBrowser } from './helpers/isolated-visual-browser.mjs';
import { MIN_PROJECTED_NODE_TEXT_PX } from '../archify/renderers/shared/desktop-readability.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-viewer-chrome-layout-'));
const chromePath = process.env.ARCHIFY_CHROME ? findChrome() : null;
const pool = createSharedVisualBrowser(chromePath);
test.after(() => pool.close());
const renderedArtifacts = new Map();

const CASES = {
  architecture: 'web-app.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
};

function render(mode, example) {
  const key = JSON.stringify([mode, example]);
  if (renderedArtifacts.has(key)) return renderedArtifacts.get(key);
  const output = path.join(tmp, `${mode}-${renderedArtifacts.size}.html`);
  execFileSync(process.execPath, [
    path.join(skillRoot, 'bin', 'archify.mjs'),
    'render',
    mode,
    path.join(skillRoot, 'examples', example),
    output,
  ]);
  renderedArtifacts.set(key, output);
  return output;
}

function renderWithoutLegend() {
  const source = JSON.parse(fs.readFileSync(
    path.join(skillRoot, 'examples', CASES.architecture),
    'utf8',
  ));
  source.meta = { ...source.meta, legend: { mode: 'hidden' } };
  const input = path.join(tmp, 'architecture-no-legend.json');
  const output = path.join(tmp, 'architecture-no-legend.html');
  fs.writeFileSync(input, `${JSON.stringify(source, null, 2)}\n`);
  execFileSync(process.execPath, [
    path.join(skillRoot, 'bin', 'archify.mjs'),
    'render',
    'architecture',
    input,
    output,
  ]);
  return output;
}

function canonicalSvg(html) {
  return html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';
}

async function evaluate(browser, sessionId, expression, awaitPromise = false) {
  const response = await browser.cdp.send('Runtime.evaluate', {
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

async function waitForLayout(browser, sessionId) {
  return evaluate(browser, sessionId, `(function () {
    var fontsReady = document.fonts && document.fonts.ready
      ? document.fonts.ready.catch(function () {})
      : Promise.resolve();
    return fontsReady.then(function () {
      return new Promise(function (resolve, reject) {
        var previous = '';
        var stableFrames = 0;
        var sampledFrames = 0;
        function rect(element) {
          if (!element) return 'missing';
          var value = element.getBoundingClientRect();
          return [value.left, value.top, value.right, value.bottom].map(function (entry) {
            return Math.round(entry * 100) / 100;
          }).join(',');
        }
        function sample() {
          sampledFrames += 1;
          var container = document.querySelector('.diagram-container');
          var current = [
            rect(document.querySelector('.header-row')),
            rect(document.querySelector('.toolbar')),
            rect(container),
            rect(container && container.querySelector(':scope > svg')),
            rect(document.querySelector('.diagram-nav')),
            rect(document.querySelector('[data-legend]')),
            rect(document.getElementById('semantic-lens')),
            rect(document.getElementById('overview-map')),
            container ? getComputedStyle(container).getPropertyValue('--archify-nav-reserve') : ''
          ].join('|');
          if (current === previous) stableFrames += 1;
          else {
            previous = current;
            stableFrames = 0;
          }
          /* Final-artifact tests cannot inspect private scheduler flags. Eight
             equal frames cover the public three-frame contract plus any
             reader/viewer handoff queued after a ResizeObserver callback. */
          if (stableFrames >= 8) {
            resolve({ stable: true, snapshot: current, sampledFrames: sampledFrames });
            return;
          }
          if (sampledFrames >= 240) {
            reject(new Error('Final Viewer geometry did not stabilize.'));
            return;
          }
          requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      });
    });
  })()`, true);
}

async function finalGeometry(browser, sessionId) {
  return evaluate(browser, sessionId, `(function () {
    function area(a, b) {
      if (!a || !b || !a.width || !a.height || !b.width || !b.height) return 0;
      return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
        Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    }
    var container = document.querySelector('.diagram-container');
    var legend = document.querySelector('[data-legend]');
    var nav = document.querySelector('.diagram-nav');
    var svg = container && container.querySelector(':scope > svg');
    var lens = document.getElementById('semantic-lens');
    var radar = document.getElementById('overview-map');
    var passport = document.getElementById('focus-chip');
    var chromeReceipt = window.Archify && Archify.viewerChromeLayout
      && typeof Archify.viewerChromeLayout.receipt === 'function'
      ? Archify.viewerChromeLayout.receipt()
      : null;
    var viewBox = svg && svg.viewBox && svg.viewBox.baseVal;
    var projectedScale = svg && viewBox && viewBox.width > 0
      ? Math.min(1, svg.getBoundingClientRect().width / viewBox.width)
      : 0;
    var minimumProjectedNodeTextPx = null;
    if (svg && projectedScale > 0) {
      Array.from(svg.querySelectorAll('text[data-node-label], text[data-boundary-label], text[data-detail="context"]')).forEach(function (text) {
        if (text.hasAttribute('data-detail') && !text.closest('[data-node-id]')) return;
        var sourceFontPx = parseFloat(text.getAttribute('font-size') || '');
        if (!Number.isFinite(sourceFontPx)) return;
        var projectedFontPx = sourceFontPx * projectedScale;
        if (minimumProjectedNodeTextPx == null || projectedFontPx < minimumProjectedNodeTextPx) {
          minimumProjectedNodeTextPx = projectedFontPx;
        }
      });
    }
    var legendRect = legend && getComputedStyle(legend).display !== 'none' ? legend.getBoundingClientRect() : null;
    var navRect = nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect() : null;
    var stageRect = window.Archify && Archify.viewerChromeLayout
      && typeof Archify.viewerChromeLayout.stageRect === 'function'
      ? Archify.viewerChromeLayout.stageRect()
      : null;
    var lensRect = lens && !lens.hidden && getComputedStyle(lens).display !== 'none' ? lens.getBoundingClientRect() : null;
    var radarRect = radar && !radar.hidden && getComputedStyle(radar).display !== 'none' ? radar.getBoundingClientRect() : null;
    var passportRect = passport && !passport.hidden && getComputedStyle(passport).display !== 'none' ? passport.getBoundingClientRect() : null;
    var stageDockIntersectionArea = area(stageRect, navRect);
    var semanticDockIntersectionArea = stageDockIntersectionArea > 0 && navRect && svg
      ? Array.from(svg.querySelectorAll('[data-node-id]')).reduce(function (maximum, node) {
          return Math.max(maximum, area(node.getBoundingClientRect(), navRect));
        }, 0)
      : 0;
    return {
      reserve: parseFloat(getComputedStyle(container).getPropertyValue('--archify-nav-reserve')) || 0,
      receiptReserve: chromeReceipt ? chromeReceipt.reserve : null,
      receiptEligible: chromeReceipt ? chromeReceipt.eligible : null,
      receiptStageIntersectionArea: chromeReceipt ? chromeReceipt.stageIntersectionArea : null,
      minimumProjectedNodeTextPx: minimumProjectedNodeTextPx,
      stageGap: navRect && stageRect ? navRect.top - stageRect.bottom : null,
      dockStageIntersectionArea: stageDockIntersectionArea,
      legendItemOverlaps: Array.from(svg.querySelectorAll('[data-legend-semantic-kind]'))
        .filter(item => area(item.getBoundingClientRect(), navRect) > 0).map(item => item.textContent),
      legendDockIntersectionArea: stageDockIntersectionArea > 0 ? area(legendRect, navRect) : 0,
      semanticDockIntersectionArea: semanticDockIntersectionArea,
      legendLensIntersectionArea: area(legendRect, lensRect),
      navLensIntersectionArea: area(navRect, lensRect),
      legendRadarIntersectionArea: area(legendRect, radarRect),
      navRadarIntersectionArea: area(navRect, radarRect),
      legendPassportIntersectionArea: area(legendRect, passportRect),
      navPassportIntersectionArea: area(navRect, passportRect),
      radarPassportIntersectionArea: area(radarRect, passportRect),
      legendRect: legendRect ? { left: legendRect.left, right: legendRect.right, top: legendRect.top, bottom: legendRect.bottom } : null,
      navRect: navRect ? { left: navRect.left, right: navRect.right, top: navRect.top, bottom: navRect.bottom } : null,
      passportRect: passportRect ? { left: passportRect.left, right: passportRect.right, top: passportRect.top, bottom: passportRect.bottom } : null,
      radarRect: radarRect ? { left: radarRect.left, right: radarRect.right, top: radarRect.top, bottom: radarRect.bottom } : null,
      hasLegend: Boolean(legendRect && legendRect.width && legendRect.height),
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      containerBottom: container ? container.getBoundingClientRect().bottom : null,
      containerHeight: container ? container.clientHeight : null,
      receiptGap: chromeReceipt ? chromeReceipt.gap : null,
      navBottom: navRect ? navRect.bottom : null
    };
  })()`);
}

async function edgePaintHitsUnderDock(browser, sessionId, selector) {
  return evaluate(browser, sessionId, `(function () {
    var edge = document.querySelector(${JSON.stringify(selector)});
    var nav = document.querySelector('.diagram-nav');
    if (!edge || !nav || typeof edge.getTotalLength !== 'function') return null;
    var navRect = nav.getBoundingClientRect();
    var matrix = edge.getScreenCTM();
    var length = edge.getTotalLength();
    var hits = [];
    for (var offset = 0; offset <= length; offset += 0.25) {
      var point = edge.getPointAtLength(offset).matrixTransform(matrix);
      if (point.x < navRect.left || point.x > navRect.right || point.y < navRect.top || point.y > navRect.bottom) continue;
      if (document.elementsFromPoint(point.x, point.y).includes(edge)) {
        hits.push({ x: point.x, y: point.y });
        if (hits.length >= 5) break;
      }
    }
    return hits;
  })()`);
}

async function load(browser, artifactPath, { width = 1440, height = 900, query = '' } = {}) {
  const sessionId = await browser.sessionPromise;
  await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  }, sessionId);
  const loaded = browser.cdp.waitFor('Page.loadEventFired', sessionId);
  const navigation = await browser.cdp.send('Page.navigate', {
    url: pathToFileURL(artifactPath).href + query,
  }, sessionId);
  if (navigation.errorText) throw new Error(`Chrome navigation failed: ${navigation.errorText}`);
  await loaded;
  await evaluate(browser, sessionId, `document.documentElement.setAttribute('data-motion', 'still')`);
  await waitForLayout(browser, sessionId);
  return sessionId;
}

test('the public CLI gives all typed renderers one final Viewer contract', () => {
  const directChildSvg = /<div class="diagram-container"[^>]*>\s*<svg\b/;
  assert.doesNotMatch(
    '<div class="diagram-container"><section></section><svg>',
    directChildSvg,
    'the direct-child assertion must not cross an intervening wrapper',
  );
  for (const [mode, example] of Object.entries(CASES)) {
    const output = render(mode, example);
    const html = fs.readFileSync(output, 'utf8');
    assert.match(html, /class="[^"]*\bdiagram-nav\b[^"]*"/, mode);
    assert.match(html, /data-legend/, mode);
    assert.match(html, directChildSvg, `${mode} keeps the SVG as a direct child`);
    assert.doesNotMatch(html, /class="diagram-stage"/, `${mode} does not re-nest the exported SVG`);
    assert.doesNotMatch(canonicalSvg(html), /nav-safe-rail|archify-nav-reserve|viewerChromeLayout/, mode);
    execFileSync(process.execPath, [path.join(skillRoot, 'bin', 'archify.mjs'), 'check', output]);
  }
});

test('Viewer chrome remains outside the canonical SVG export boundary', () => {
  const html = fs.readFileSync(render('architecture', CASES.architecture), 'utf8');
  const svg = canonicalSvg(html);
  assert.match(svg, /data-legend/);
  assert.doesNotMatch(svg, /diagram-nav|data-nav-stage-rail|viewerChromeLayout/);
});

test('Dock Safe Rail keeps typed renderers clear across themes, Presentation, and low-height desktops', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  const matrix = Object.keys(CASES).flatMap((mode) => [
    { mode, theme: 'light', width: 1440, height: 820, present: false },
    { mode, theme: 'dark', width: 1440, height: 900, present: true },
  ]);
  try {
    for (const entry of matrix) {
      const query = `?theme=${entry.theme}${entry.present ? '&present=1' : ''}`;
      const sessionId = await load(browser, render(entry.mode, CASES[entry.mode]), {
        width: entry.width,
        height: entry.height,
        query,
      });
      const receipt = await finalGeometry(browser, sessionId);
      const message = `${entry.mode}: ${JSON.stringify({ entry, receipt })}`;
      assert.ok(receipt.reserve > 0, message);
      assert.ok(receipt.stageGap >= 9, message);
      assert.equal(receipt.dockStageIntersectionArea, 0, message);
      assert.ok(receipt.scrollWidth <= receipt.innerWidth, message);
      assert.ok(receipt.navBottom <= receipt.containerBottom + 0.5, message);
      /* Normal artifacts intentionally keep supporting cards in document
         flow on low-height pages. Presentation removes that document scroll
         while every mode keeps the Viewer itself vertically contained. */
      if (entry.present) {
        assert.ok(receipt.scrollHeight <= receipt.innerHeight, message);
      }
      assert.ok(receipt.minimumProjectedNodeTextPx >= MIN_PROJECTED_NODE_TEXT_PX, message);
    }
  } finally {
    await browser.close();
  }
});

test('an artifact with no Legend still receives the desktop stage rail', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, renderWithoutLegend());
    const receipt = await finalGeometry(browser, sessionId);

    assert.equal(receipt.hasLegend, false, JSON.stringify(receipt));
    assert.ok(receipt.reserve > 0, JSON.stringify(receipt));
    assert.ok(receipt.stageGap >= 9, JSON.stringify(receipt));
    assert.ok(receipt.navBottom <= receipt.containerBottom + 0.5, JSON.stringify(receipt));
  } finally {
    await browser.close();
  }
});

test('Dock Safe Rail resolves a forced Legend collision across the shared diagram viewer', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    for (const [mode, example] of Object.entries(CASES)) {
      const sessionId = await load(browser, render(mode, example));
      const setup = await evaluate(browser, sessionId, `(function () {
        var nav = document.querySelector('.diagram-nav');
        var legendElement = document.querySelector('[data-legend]');
        if (!legendElement) {
          return { noLegend: true };
        }
        var initialLegend = legendElement.getBoundingClientRect();
        var containerRect = document.querySelector('.diagram-container').getBoundingClientRect();
        nav.style.right = 'auto';
        nav.style.left = Math.max(0, initialLegend.left - containerRect.left) + 'px';
        nav.style.bottom = Math.max(0, containerRect.bottom - initialLegend.bottom) + 'px';
        nav.style.width = Math.max(240, initialLegend.width) + 'px';
        window.dispatchEvent(new Event('resize'));
        return { noLegend: false };
      })()`);

      if (setup.noLegend) {
        const receipt = await finalGeometry(browser, sessionId);
        assert.ok(receipt.reserve > 0, mode);
        assert.ok(receipt.stageGap >= 9, mode);
        continue;
      }
      await waitForLayout(browser, sessionId);
      const receipt = await finalGeometry(browser, sessionId);
      assert.ok(receipt.reserve > 0, `${mode}: ${JSON.stringify(receipt)}`);
      assert.deepEqual(receipt.legendItemOverlaps, [], mode);
      assert.equal(receipt.legendDockIntersectionArea, 0, `${mode}: ${JSON.stringify(receipt)}`);
      assert.ok(receipt.stageGap >= 9, `${mode}: ${JSON.stringify(receipt)}`);
    }
  } finally {
    await browser.close();
  }
});

test('Maka remains collision-free at the reported Retina-equivalent viewport', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const output = path.join(tmp, 'maka-architecture.html');
  execFileSync(process.execPath, [
    path.join(skillRoot, 'bin', 'archify.mjs'),
    'render',
    'architecture',
    path.resolve(skillRoot, '..', 'examples', 'maka-architecture.architecture.json'),
    output,
  ]);
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, output, { width: 1484, height: 724 });
    const receipt = await evaluate(browser, sessionId, `(function () {
      var legend = document.querySelector('[data-legend]').getBoundingClientRect();
      var dock = document.querySelector('.diagram-nav').getBoundingClientRect();
      var width = Math.max(0, Math.min(legend.right, dock.right) - Math.max(legend.left, dock.left));
      var height = Math.max(0, Math.min(legend.bottom, dock.bottom) - Math.max(legend.top, dock.top));
      return {
        intersectionArea: width * height,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
      };
    })()`);

    assert.equal(receipt.intersectionArea, 0, JSON.stringify(receipt));
    assert.ok(receipt.scrollWidth <= receipt.innerWidth, JSON.stringify(receipt));
  } finally {
    await browser.close();
  }
});

test('a real 5px Legend gap keeps the stage rail and Legend clear', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture));
    await evaluate(browser, sessionId, `(function () {
      var container = document.querySelector('.diagram-container');
      var legend = document.querySelector('[data-legend]');
      var nav = document.querySelector('.diagram-nav');
      var legendRect = legend.getBoundingClientRect();
      var containerRect = container.getBoundingClientRect();
      nav.style.right = 'auto';
      nav.style.left = (legendRect.right - containerRect.left + 5) + 'px';
      nav.style.bottom = Math.max(0, containerRect.bottom - legendRect.bottom) + 'px';
      window.dispatchEvent(new Event('resize'));
    })()`);
    await waitForLayout(browser, sessionId);
    const receipt = await finalGeometry(browser, sessionId);

    assert.equal(receipt.legendDockIntersectionArea, 0, JSON.stringify(receipt));
    assert.ok(receipt.reserve > 0, JSON.stringify(receipt));
    assert.ok(receipt.stageGap >= 9, JSON.stringify(receipt));
  } finally {
    await browser.close();
  }
});

test('Presentation keeps its visible Dock clear of a colliding Legend', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture), { query: '?present=1' });
    await evaluate(browser, sessionId, `(function () {
      var container = document.querySelector('.diagram-container');
      var legend = document.querySelector('[data-legend]');
      var nav = document.querySelector('.diagram-nav');
      var legendRect = legend.getBoundingClientRect();
      var containerRect = container.getBoundingClientRect();
      nav.style.right = 'auto';
      nav.style.left = Math.max(0, legendRect.left - containerRect.left) + 'px';
      nav.style.bottom = Math.max(0, containerRect.bottom - legendRect.bottom) + 'px';
      nav.style.width = Math.max(240, legendRect.width) + 'px';
      window.dispatchEvent(new Event('resize'));
    })()`);
    await waitForLayout(browser, sessionId);
    const receipt = await finalGeometry(browser, sessionId);

    assert.equal(receipt.legendDockIntersectionArea, 0, JSON.stringify(receipt));
    assert.ok(receipt.reserve > 0, JSON.stringify(receipt));
  } finally {
    await browser.close();
  }
});

test('manual zoom and pan reschedules Legend and Dock collision measurement', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture));
    await evaluate(browser, sessionId, `(function () {
      var container = document.querySelector('.diagram-container');
      var zoomIn = document.querySelector('[data-view="in"]');
      for (var index = 0; index < 8; index += 1) zoomIn.click();
      var svg = container.querySelector(':scope > svg');
      var rect = svg.getBoundingClientRect();
      var pointer = { bubbles: true, pointerId: 7, button: 0 };
      var startX = rect.left + rect.width / 2;
      var startY = rect.top + rect.height / 2;
      container.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: startX, clientY: startY }, pointer)));
      container.dispatchEvent(new PointerEvent('pointermove', Object.assign({ clientX: startX + 210, clientY: startY - 500 }, pointer)));
      container.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: startX + 210, clientY: startY - 500 }, pointer)));
    })()`);
    await waitForLayout(browser, sessionId);
    const receipt = await finalGeometry(browser, sessionId);

    assert.equal(receipt.legendDockIntersectionArea, 0, JSON.stringify(receipt));
    assert.equal(receipt.semanticDockIntersectionArea, 0, JSON.stringify(receipt));
    assert.ok(receipt.reserve > 0, JSON.stringify(receipt));
  } finally {
    await browser.close();
  }
});

test('camera pan clips authored relationship paint at the protected stage boundary', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture));
    await evaluate(browser, sessionId, `(function () {
      var container = document.querySelector('.diagram-container');
      var zoomIn = document.querySelector('[data-view="in"]');
      for (var index = 0; index < 8; index += 1) zoomIn.click();
      var svg = container.querySelector(':scope > svg');
      var rect = svg.getBoundingClientRect();
      var pointer = { bubbles: true, pointerId: 11, button: 0 };
      var startX = rect.left + rect.width / 2;
      var startY = rect.top + rect.height / 2;
      container.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: startX, clientY: startY }, pointer)));
      container.dispatchEvent(new PointerEvent('pointermove', Object.assign({ clientX: startX, clientY: startY + 500 }, pointer)));
      container.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: startX, clientY: startY + 500 }, pointer)));
    })()`);
    await waitForLayout(browser, sessionId);
    const hits = await edgePaintHitsUnderDock(
      browser,
      sessionId,
      'path[data-edge-id="jwt-verification"][data-edge-from="auth"][data-edge-to="api"]',
    );

    assert.deepEqual(hits, [], JSON.stringify(hits));
  } finally {
    await browser.close();
  }
});

test('the initial architecture Dock leaves the formatted-result return readable', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async t => {
  const browser = await pool.acquire();
  t.after(() => browser.close());
  const spec = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'fixtures/reader-readability/synthetic-wide.architecture.json'), 'utf8'));
  spec.layout = { mode: 'auto' };
  delete spec.meta.viewBox;
  for (const card of spec.components) delete card.pos;
  for (const link of spec.connections) {
    delete link.fromSide;
    delete link.toSide;
    delete link.labelAt;
  }
  const input = path.join(tmp, 'automatic-wide.json');
  const output = path.join(tmp, 'automatic-wide.html');
  fs.writeFileSync(input, JSON.stringify(spec));
  execFileSync(process.execPath, [path.join(skillRoot, 'bin/archify.mjs'), 'render', 'architecture', input, output]);
  await browser.inspect({ artifactPath: output, width: 1440, height: 900, theme: 'light' });
  await assertDockClearsEdge(browser, 'formatted result');
});

async function assertDockClearsEdge(browser, label) {
  const geometry = await evaluate(browser, await browser.sessionPromise, `(() => {
    const dock = document.querySelector('.diagram-nav').getBoundingClientRect();
    const plate = document.querySelector('g[data-edge-label="${label}"] > rect').getBoundingClientRect();
    const edge = document.querySelector('path[data-edge-label="${label}"]');
    const length = edge.getTotalLength();
    const matrix = edge.getScreenCTM();
    const contains = rect => rect.right > dock.left && rect.left < dock.right
      && rect.bottom > dock.top && rect.top < dock.bottom;
    const hitsRoute = Array.from({ length: 33 }, (_, index) => edge.getPointAtLength(length * index / 32)
      .matrixTransform(matrix)).some(point => contains({ left: point.x - 1, right: point.x + 1,
        top: point.y - 1, bottom: point.y + 1 }));
    return { hitsRoute, hitsPlate: contains(plate), dockWidth: dock.width, scroll: scrollY };
  })()`);
  assert.equal(geometry.scroll, 0);
  assert.ok(geometry.dockWidth > 0);
  assert.equal(geometry.hitsRoute, false);
  assert.equal(geometry.hitsPlate, false);
}

function automaticWorkflow() {
  const output = path.join(tmp, 'automatic-flow.html');
  const input = path.join(tmp, 'automatic-flow.json');
  const steps = ['Detect', 'Triage', 'Contain', 'Recover', 'Verify'];
  const workflow = {
    diagram_type: 'workflow', schema_version: 2, layout: { mode: 'auto' },
    meta: { title: 'Incident response', output: 'flow.html', quality_profile: 'showcase', legend: { mode: 'hidden' } },
    lanes: steps.map(id => ({ id, label: id })),
    nodes: steps.map(id => ({ id, label: id, type: 'backend', lane: id })),
    edges: steps.slice(1).map((to, i) => ({ from: steps[i], to, label: to + ' request' })),
  };
  fs.writeFileSync(input, JSON.stringify(workflow));
  execFileSync(process.execPath, [path.join(skillRoot, 'bin/archify.mjs'), 'render', 'workflow', input, output]);
  return output;
}

test('the initial Dock leaves an automatically routed workflow handoff and caption readable', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async t => {
  const browser = await pool.acquire();
  t.after(() => browser.close());
  await load(browser, automaticWorkflow(), { width: 1024, height: 560 });
  await assertDockClearsEdge(browser, 'Recover request');
});

test('a workflow caption pinned inside the floating Dock footprint prevents the lift', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async t => {
  const browser = await pool.acquire();
  t.after(() => browser.close());
  const session = await load(browser, render('workflow', CASES.workflow), { width: 1024, height: 560 });
  // Isolate one real caption from the other obstacles. First observe the
  // actual lifted Dock with that caption hidden, then pin it at its centre.
  await evaluate(browser, session, `(() => {
    const svg = document.querySelector('.diagram-container > svg');
    svg.querySelectorAll('[data-node-id], [data-edge-from], text').forEach(el => el.style.visibility = 'hidden');
    window.dispatchEvent(new Event('resize'));
  })()`);
  await waitForLayout(browser, session);
  const floating = await evaluate(browser, session, `(() => {
    const dock = document.querySelector('.diagram-nav').getBoundingClientRect();
    const label = document.querySelector('g[data-edge-label]');
    const plate = label.querySelector('rect').getBoundingClientRect();
    const point = (x, y) => new DOMPoint(x, y).matrixTransform(label.getScreenCTM().inverse());
    const from = point(plate.left + plate.width / 2, plate.top + plate.height / 2);
    const to = point(dock.left + dock.width / 2, dock.top + dock.height / 2);
    label.setAttribute('transform', 'translate(' + (to.x - from.x) + ' ' + (to.y - from.y) + ')');
    label.style.visibility = 'visible';
    label.querySelector('text').style.visibility = 'visible';
    window.dispatchEvent(new Event('resize'));
    return dock.toJSON();
  })()`);
  assert.ok(floating.bottom <= 560 && floating.width > 0, JSON.stringify(floating));
  await waitForLayout(browser, session);
  const { plate, dock } = await evaluate(browser, session, `({
    plate: document.querySelector('g[data-edge-label] > rect').getBoundingClientRect().toJSON(),
    dock: document.querySelector('.diagram-nav').getBoundingClientRect().toJSON(),
  })`);
  const overlaps = box => box.right > plate.left && box.left < plate.right && box.bottom > plate.top && box.top < plate.bottom;
  assert.ok(overlaps(floating), JSON.stringify({ floating, plate }));
  assert.equal(overlaps(dock), false);
  assert.ok(dock.top > plate.bottom);

  // A large prefix of unrelated labels must not force a full scan on
  // every scroll frame or let the dock obscure the late caption.
  const dense = await evaluate(browser, session, `(async () => {
    const svg = document.querySelector('.diagram-container > svg');
    const prefix = document.createDocumentFragment();
    const reads = new Map();
    const count = 1024;
    for (let i = 0; i < count; i++) {
      const label = document.createElementNS(svg.namespaceURI, 'text');
      label.textContent = 'Offscreen';
      label.getBoundingClientRect = function () {
        const frame = document.timeline.currentTime;
        reads.set(frame, (reads.get(frame) || 0) + 1);
        return Element.prototype.getBoundingClientRect.call(this);
      };
      prefix.append(label);
    }
    svg.prepend(prefix);
    scrollTo(0, 2);
    await Archify.layoutStability.whenStable();
    const dock = document.querySelector('.diagram-nav').getBoundingClientRect();
    const plate = svg.querySelector('g[data-edge-label] rect').getBoundingClientRect();
    return { peak: Math.max(0, ...reads.values()), count, clear: dock.top > plate.bottom };
  })()`, true);
  assert.ok(dense.peak < dense.count, JSON.stringify(dense));
  assert.ok(dense.clear);
});

test('the desktop dock clears visible content before and after scrolling and remains reachable', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async t => {
  const browser = await pool.acquire();
  t.after(() => browser.close());
  for (const [example, width, height, selector] of [
    ['incident-response.workflow.json', 1366, 768, '[data-node-id="recover"]'],
    [CASES.workflow, 1024, 560, '[data-node-id="external"]'],
    ['payment-processors.class.json', 1024, 560, '[data-node-id="paypal_wallet"]'],
    ['subscription-billing.erd.json', 1024, 560, '[data-node-id="refund"]'],
    ['payment-platform.tree.json', 1280, 480, '[data-node-id="reconciliation"]'],
    ['drilldown-api.sequence.json', 1024, 560, 'g[data-edge-from="db"] text'],
  ]) {
    const session = await load(browser, render(example.split('.').at(-2), example), { width, height });
    const overlapsContent = `(() => {
      const content = document.querySelector('${selector}').getBoundingClientRect();
      const dock = document.querySelector('.diagram-nav').getBoundingClientRect();
      return content.left < dock.right && content.right > dock.left
        && content.top < dock.bottom && content.bottom > dock.top;
    })()`;
    assert.equal(await evaluate(browser, session, overlapsContent), false, example);
    await evaluate(browser, session, 'scrollTo(0, 2)');
    await waitForLayout(browser, session);
    assert.equal(await evaluate(browser, session, 'scrollY'), 2, example);
    assert.equal(await evaluate(browser, session, overlapsContent), false, example + ' after scrolling');
    await evaluate(browser, session, "document.querySelector('.diagram-nav').scrollIntoView({ block: 'end' })");
    await waitForLayout(browser, session);
    assert.ok(await evaluate(browser, session, `(() => {
      const button = document.querySelector('.diagram-nav [data-view="in"]');
      const box = button.getBoundingClientRect();
      return scrollY > 0 && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })()`), example);

    // Keep the same bounds but hide the paint to measure where the dock would float.
    await evaluate(browser, session, `(() => {
      const style = document.createElement('style');
      style.textContent = '.diagram-container svg :is([data-node-id], [data-edge-from], text) { visibility: hidden !important; }';
      document.head.appendChild(style);
      scrollTo(0, 0);
    })()`);
    await waitForLayout(browser, session);
    assert.equal(await evaluate(browser, session, overlapsContent), true, example);
  }
});

test('a diagonal route outside the lifted Dock leaves the controls in view', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async t => {
  const browser = await pool.acquire();
  t.after(() => browser.close());
  const input = path.join(__dirname, 'fixtures/architecture-route-regressions/dock-false-overlap-diagonal.json');
  const output = path.join(tmp, 'dock-diagonal.html');
  execFileSync(process.execPath, [path.join(skillRoot, 'bin/archify.mjs'), 'render', 'architecture', input, output]);
  const session = await load(browser, output, { width: 1024, height: 560 });
  const dock = await evaluate(browser, session, `(() => {
    const { top, bottom, width } = document.querySelector('.diagram-nav').getBoundingClientRect();
    return { top, bottom, width, scroll: scrollY };
  })()`);
  assert.equal(dock.scroll, 0);
  assert.ok(dock.width > 0 && dock.top >= 0 && dock.bottom <= 552, JSON.stringify(dock));
});

test('live camera transitions keep authored relationship paint outside the Dock on every frame', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  const artifact = render('architecture', CASES.architecture);
  const scenarios = [
    { name: 'zoom-in', setupZoomClicks: 7, action: 'in', duration: 260, clearsClip: false },
    { name: 'zoom-out', setupZoomClicks: 8, action: 'out', duration: 260, clearsClip: false },
    { name: 'reset', setupZoomClicks: 8, action: 'reset', duration: 420, clearsClip: true },
    { name: 'interrupted zoom', setupZoomClicks: 8, action: 'interrupt', duration: 420, clearsClip: false },
  ];
  try {
    for (const scenario of scenarios) {
      const sessionId = await load(browser, artifact);
      const result = await evaluate(browser, sessionId, `(function () {
        var scenario = ${JSON.stringify(scenario)};
        var container = document.querySelector('.diagram-container');
        var svg = container.querySelector(':scope > svg');
        var zoomIn = document.querySelector('[data-view="in"]');
        var zoomOut = document.querySelector('[data-view="out"]');
        for (var index = 0; index < scenario.setupZoomClicks; index += 1) zoomIn.click();

        var rect = svg.getBoundingClientRect();
        var pointer = { bubbles: true, pointerId: 17, button: 0 };
        var x = rect.left + rect.width / 2;
        var y = rect.top + rect.height / 2;
        container.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: x, clientY: y }, pointer)));
        container.dispatchEvent(new PointerEvent('pointermove', Object.assign({ clientX: x, clientY: y + 500 }, pointer)));
        container.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: x, clientY: y + 500 }, pointer)));

        document.documentElement.removeAttribute('data-motion');
        return new Promise(function (resolve) {
          requestAnimationFrame(function () {
            if (scenario.action === 'in') zoomIn.click();
            else if (scenario.action === 'out') zoomOut.click();
            else if (scenario.action === 'reset') document.querySelector('[data-view="reset"]').click();
            else {
              zoomOut.click();
              requestAnimationFrame(function () { zoomIn.click(); });
            }
            var edge = document.querySelector(
              'path[data-edge-id="jwt-verification"][data-edge-from="auth"][data-edge-to="api"]'
            );
            var hits = [];
            var started = performance.now();
            function sample(now) {
              var dock = document.querySelector('.diagram-nav').getBoundingClientRect();
              var matrix = edge.getScreenCTM();
              var length = edge.getTotalLength();
              for (var offset = 0; offset <= length; offset += 0.25) {
                var point = edge.getPointAtLength(offset).matrixTransform(matrix);
                if (
                  point.x >= dock.left && point.x <= dock.right &&
                  point.y >= dock.top && point.y <= dock.bottom &&
                  document.elementsFromPoint(point.x, point.y).includes(edge)
                ) {
                  hits.push({ ms: now - started, x: point.x, y: point.y });
                  break;
                }
              }
              if (now - started < scenario.duration) requestAnimationFrame(sample);
              else resolve({ hits: hits, clipPath: svg.style.getPropertyValue('clip-path') });
            }
            requestAnimationFrame(sample);
          });
        });
      })()`, true);

      assert.deepEqual(result.hits, [], `${scenario.name}: ${JSON.stringify(result.hits)}`);
      if (scenario.clearsClip) {
        assert.equal(result.clipPath, '', `${scenario.name} retains runtime clip-path`);
      }
    }
  } finally {
    await browser.close();
  }
});

test('zoom keeps the desktop rail stable and reports protected stage geometry', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture));
    const baseline = await finalGeometry(browser, sessionId);
    await evaluate(browser, sessionId, `(function () {
      var container = document.querySelector('.diagram-container');
      var zoomIn = document.querySelector('[data-view="in"]');
      for (var index = 0; index < 8; index += 1) zoomIn.click();
      var svg = container.querySelector(':scope > svg');
      var rect = svg.getBoundingClientRect();
      var pointer = { bubbles: true, pointerId: 13, button: 0 };
      var startX = rect.left + rect.width / 2;
      var startY = rect.top + rect.height / 2;
      container.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: startX, clientY: startY }, pointer)));
      container.dispatchEvent(new PointerEvent('pointermove', Object.assign({ clientX: startX + 210, clientY: startY - 500 }, pointer)));
      container.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: startX + 210, clientY: startY - 500 }, pointer)));
    })()`);
    await waitForLayout(browser, sessionId);
    const zoomed = await finalGeometry(browser, sessionId);

    assert.ok(Math.abs(zoomed.reserve - baseline.reserve) <= 1, JSON.stringify({ baseline, zoomed }));
    assert.equal(zoomed.dockStageIntersectionArea, 0, JSON.stringify({ baseline, zoomed }));
    assert.equal(zoomed.receiptStageIntersectionArea, 0, JSON.stringify({ baseline, zoomed }));
  } finally {
    await browser.close();
  }
});

test('Reset followed immediately by zoom and pan retains a collision-free desktop rail', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture));
    const baseline = await finalGeometry(browser, sessionId);
    await evaluate(browser, sessionId, `(function () {
      var container = document.querySelector('.diagram-container');
      document.querySelector('[data-view="reset"]').click();
      var zoomIn = document.querySelector('[data-view="in"]');
      for (var index = 0; index < 8; index += 1) zoomIn.click();
      var svg = container.querySelector(':scope > svg');
      var rect = svg.getBoundingClientRect();
      var pointer = { bubbles: true, pointerId: 11, button: 0 };
      var startX = rect.left + rect.width / 2;
      var startY = rect.top + rect.height / 2;
      container.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: startX, clientY: startY }, pointer)));
      container.dispatchEvent(new PointerEvent('pointermove', Object.assign({ clientX: startX, clientY: startY + 500 }, pointer)));
      container.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: startX, clientY: startY + 500 }, pointer)));
    })()`);
    await waitForLayout(browser, sessionId);
    const receipt = await finalGeometry(browser, sessionId);

    assert.ok(receipt.reserve > 0, JSON.stringify({ baseline, receipt }));
    assert.ok(receipt.reserve <= baseline.reserve + 1, JSON.stringify({ baseline, receipt }));
    assert.equal(receipt.semanticDockIntersectionArea, 0, JSON.stringify({ baseline, receipt }));
  } finally {
    await browser.close();
  }
});

test('zoomed camera restores its bounded desktop rail after crossing the mobile breakpoint', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture));
    const baseline = await finalGeometry(browser, sessionId);
    await evaluate(browser, sessionId, `(function () {
      var zoomIn = document.querySelector('[data-view="in"]');
      for (var index = 0; index < 8; index += 1) zoomIn.click();
    })()`);
    await waitForLayout(browser, sessionId);
    const zoomed = await finalGeometry(browser, sessionId);

    await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 720,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    }, sessionId);
    await waitForLayout(browser, sessionId);
    const mobile = await finalGeometry(browser, sessionId);
    assert.equal(mobile.reserve, 0, JSON.stringify(mobile));

    await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    }, sessionId);
    await waitForLayout(browser, sessionId);
    const restored = await finalGeometry(browser, sessionId);

    assert.ok(Math.abs(restored.reserve - baseline.reserve) <= 1, JSON.stringify({ baseline, zoomed, restored }));
    assert.equal(restored.receiptReserve, restored.reserve, JSON.stringify(restored));
    assert.equal(restored.receiptEligible, true, JSON.stringify(restored));
    // Reading-size preservation may require ordinary page scroll before zoom.
    // Crossing the breakpoint must restore that same layout, not grow it.
    assert.ok(Math.abs(restored.scrollHeight - baseline.scrollHeight) <= 1, JSON.stringify({ baseline, restored }));
    assert.ok(Math.abs(restored.containerHeight - baseline.containerHeight) <= 1, JSON.stringify({ baseline, restored }));
    assert.ok(restored.scrollWidth <= restored.innerWidth, JSON.stringify(restored));
    assert.equal(restored.dockStageIntersectionArea, 0, JSON.stringify(restored));
  } finally {
    await browser.close();
  }
});

test('localized multiline Legends remain clear across required viewports, themes, and presets', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  // Cover every supported viewport and every theme/preset pair without the
  // 32-state Cartesian product of shared collision code.
  const cases = [
    [1440, 900, 'light', 'classic'], [1440, 900, 'dark', 'signal-flow'],
    [1600, 1000, 'light', 'blueprint'], [1600, 1000, 'dark', 'editorial'],
    [1920, 1080, 'dark', 'classic'], [1920, 1080, 'light', 'signal-flow'],
    [2048, 1320, 'dark', 'blueprint'], [2048, 1320, 'light', 'editorial'],
  ].map(([width, height, theme, preset]) => ({ width, height, theme, preset }));
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture), { width: 1920, height: 1080 });
    await evaluate(browser, sessionId, `(function () {
      var text = document.querySelector('[data-legend] text');
      var x = text.getAttribute('x') || '0';
      var namespace = 'http://www.w3.org/2000/svg';
      text.textContent = '';
      var first = document.createElementNS(namespace, 'tspan');
      first.setAttribute('x', x);
      first.textContent = '应用与运行时编排服务（本地化长标签）';
      var second = document.createElementNS(namespace, 'tspan');
      second.setAttribute('x', x);
      second.setAttribute('dy', '14');
      second.textContent = '第二行语义说明';
      text.appendChild(first);
      text.appendChild(second);
    })()`);

    for (const entry of cases) {
      await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
        width: entry.width,
        height: entry.height,
        deviceScaleFactor: 1,
        mobile: false,
      }, sessionId);
      await evaluate(browser, sessionId, `(function () {
        var html = document.documentElement;
        var nav = document.querySelector('.diagram-nav');
        html.setAttribute('data-preset', ${JSON.stringify(entry.preset)});
        html.setAttribute('data-theme', ${JSON.stringify(entry.theme)});
        document.querySelector('[data-view="reset"]').click();
        nav.removeAttribute('style');
        window.dispatchEvent(new Event('resize'));
      })()`);
      await waitForLayout(browser, sessionId);
      let receipt = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await evaluate(browser, sessionId, `(function () {
          var container = document.querySelector('.diagram-container');
          var legend = document.querySelector('[data-legend]').getBoundingClientRect();
          var nav = document.querySelector('.diagram-nav');
          var containerRect = container.getBoundingClientRect();
          nav.style.right = '0';
          nav.style.left = '0';
          nav.style.bottom = Math.max(0, containerRect.bottom - legend.bottom) + 'px';
          nav.style.width = 'auto';
          window.dispatchEvent(new Event('resize'));
        })()`);
        await waitForLayout(browser, sessionId);
        receipt = await finalGeometry(browser, sessionId);
        if (receipt.reserve > 0) break;
      }
      assert.equal(receipt.legendDockIntersectionArea, 0, JSON.stringify({ ...entry, receipt }));
      assert.ok(receipt.reserve > 0, JSON.stringify({ ...entry, receipt }));
      assert.equal(receipt.dockStageIntersectionArea, 0, JSON.stringify({ ...entry, receipt }));
      assert.ok(receipt.stageGap >= 9, JSON.stringify({ ...entry, receipt }));
    }
  } finally {
    await browser.close();
  }
});

test('Semantic Lens and Radar protect the final Legend and Dock rectangles', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const sessionId = await load(browser, render('architecture', CASES.architecture), { width: 1440, height: 900 });
    await evaluate(browser, sessionId, `document.getElementById('btn-semantic-lens').click()`);
    await waitForLayout(browser, sessionId);
    let receipt = await finalGeometry(browser, sessionId);
    assert.equal(receipt.legendLensIntersectionArea, 0, JSON.stringify(receipt));
    assert.equal(receipt.navLensIntersectionArea, 0, JSON.stringify(receipt));

    await evaluate(browser, sessionId, `(function () {
      document.getElementById('btn-semantic-lens').click();
      document.getElementById('btn-overview-map').click();
    })()`);
    await waitForLayout(browser, sessionId);
    receipt = await finalGeometry(browser, sessionId);
    assert.equal(receipt.legendRadarIntersectionArea, 0, JSON.stringify(receipt));
    assert.equal(receipt.navRadarIntersectionArea, 0, JSON.stringify(receipt));
  } finally {
    await browser.close();
  }
});

test('Radar, Passport, Legend, and Dock remain mutually clear on desktop and narrow viewports', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    const artifact = render('architecture', CASES.architecture);
    for (const viewport of [
      { width: 1440, height: 900, label: 'desktop' },
      { width: 390, height: 600, label: 'narrow' },
    ]) {
      const sessionId = await load(browser, artifact, viewport);
      await evaluate(browser, sessionId, `(function () {
        var container = document.querySelector('.diagram-container');
        window.scrollTo(0, Math.max(0, container.offsetTop));
        Archify.focus.set('lb', { toggle: false });
        Archify.radar.open();
        window.dispatchEvent(new Event('resize'));
      })()`);
      await waitForLayout(browser, sessionId);
      const receipt = await finalGeometry(browser, sessionId);
      const message = viewport.label + ': ' + JSON.stringify(receipt);

      assert.equal(receipt.legendDockIntersectionArea, 0, message);
      assert.equal(receipt.legendPassportIntersectionArea, 0, message);
      assert.equal(receipt.navPassportIntersectionArea, 0, message);
      assert.equal(receipt.legendRadarIntersectionArea, 0, message);
      assert.equal(receipt.navRadarIntersectionArea, 0, message);
      assert.equal(receipt.radarPassportIntersectionArea, 0, message);
    }
  } finally {
    await browser.close();
  }
});

test('mobile, embed, and print keep zero reserve while hidden Legends retain the stage rail', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const browser = await pool.acquire();
  try {
    let sessionId = await load(browser, render('architecture', CASES.architecture), { width: 720, height: 900 });
    let receipt = await finalGeometry(browser, sessionId);
    assert.equal(receipt.reserve, 0, `mobile: ${JSON.stringify(receipt)}`);
    assert.equal(receipt.legendDockIntersectionArea, 0, `mobile: ${JSON.stringify(receipt)}`);

    sessionId = await load(browser, render('architecture', CASES.architecture), { query: '?embed=1' });
    receipt = await finalGeometry(browser, sessionId);
    assert.equal(receipt.reserve, 0, `embed: ${JSON.stringify(receipt)}`);

    sessionId = await load(browser, render('architecture', CASES.architecture));
    await evaluate(browser, sessionId, `(function () {
      document.querySelector('[data-legend]').hidden = true;
      window.dispatchEvent(new Event('resize'));
    })()`);
    await waitForLayout(browser, sessionId);
    receipt = await finalGeometry(browser, sessionId);
    assert.ok(receipt.reserve > 0, `hidden: ${JSON.stringify(receipt)}`);
    assert.ok(receipt.stageGap >= 9, `hidden: ${JSON.stringify(receipt)}`);

    await browser.cdp.send('Emulation.setEmulatedMedia', { media: 'print' }, sessionId);
    await waitForLayout(browser, sessionId);
    receipt = await finalGeometry(browser, sessionId);
    assert.equal(receipt.reserve, 0, `print: ${JSON.stringify(receipt)}`);
  } finally {
    await browser.close();
  }
});


test('Chrome Layout preserves scheduling, mode restoration and Reader handoffs', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async (t) => {
  const browser = await pool.acquire();
  t.after(() => browser.close());
  const evidence = process.env.ARCHIFY_CHROME_LAYOUT_EVIDENCE;
  if (evidence) fs.mkdirSync(evidence, { recursive: true });
  const observations = [];
  const file = render('architecture', CASES.architecture);
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  const run = (expression, awaitPromise = false) => evaluate(browser, session, expression, awaitPromise);
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.chromeLayoutErrors = [];
      addEventListener('error', e => chromeLayoutErrors.push(e.message));
      addEventListener('unhandledrejection', e => chromeLayoutErrors.push(String(e.reason)));`,
  });
  async function resize(width, height = 900) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await waitForLayout(browser, session);
  }
  async function state(label) {
    // Read DOM first, without receipt(), measure() or public stability methods.
    // This ensures those methods cannot make a missed automatic event pass.
    const raw = await run(`(() => {
      const html = document.documentElement;
      const container = document.querySelector('.diagram-container');
      const svg = container.querySelector(':scope > svg');
      return {
        reserve: parseFloat(container.style.getPropertyValue('--archify-nav-reserve')) || 0,
        rootRail: html.getAttribute('data-nav-stage-rail'), rail: container.getAttribute('data-nav-stage-rail'),
        reader: html.getAttribute('data-reader-layout'), width: innerWidth,
        viewBox: svg.getAttribute('viewBox'),
        errors: chromeLayoutErrors,
        external: performance.getEntriesByType('resource').map(e => e.name).filter(n => /^https?:/.test(n))
      };
    })()`);
    assert.deepEqual(raw.errors, [], label);
    assert.deepEqual(raw.external, [], label);
    const geometry = await finalGeometry(browser, session);
    assert.equal(raw.reserve, geometry.receiptReserve, `${label}: observation must not repair stale state`);
    assert.equal(raw.rootRail, raw.reserve ? 'true' : null, label);
    assert.equal(raw.rail, raw.rootRail, label);
    observations.push({ label, ...raw, geometry });
    return { ...raw, geometry };
  }
  function zero(value) {
    assert.equal(value.reserve, 0);
    assert.equal(value.rail, null);
    assert.equal(value.rootRail, null);
  }
  function clearStage(value) {
    assert.equal(value.geometry.dockStageIntersectionArea, 0, JSON.stringify(value));
    assert.ok(value.geometry.stageGap >= 9, JSON.stringify(value));
  }
  function variant(name, source) {
    const original = fs.readFileSync(file, 'utf8');
    const anchor = /<script>\s*var Archify\s*=\s*\{\};/;
    assert.match(original, anchor);
    const html = original.replace(anchor, (match) => `<script>${source}</script>\n${match}`);
    assert.notEqual(html, original);
    const output = path.join(tmp, `chrome-${name}.html`);
    fs.writeFileSync(output, html);
    return output;
  }
  try {
    await t.test('automatic resize crosses Chrome and Reader thresholds without reserve accumulation', async () => {
      await load(browser, file);
      const initial = await state('threshold-initial');
      for (const width of [719, 720, 721, 1023, 1024, 1025, 720, 1440]) {
        await resize(width);
        const placement = await run(`(() => {
          const row = document.querySelector('.header-row').getBoundingClientRect();
          const tools = document.querySelector('.toolbar').getBoundingClientRect();
          if (!row.width || !tools.width) return 'missing';
          if (row.top >= tools.bottom) return 'below';
          return row.right <= tools.left ? 'beside' : 'overlap';
        })()`);
        assert.equal(placement, width <= 721 ? 'below' : 'beside', `title at ${width}px`);
        const current = await state(`threshold-${width}-${observations.length}`);
        assert.equal(current.geometry.receiptEligible, width > 720);
        assert.equal(current.reader, width >= 1024 ? 'adaptive' : null);
        assert.equal(current.viewBox, initial.viewBox);
        if (width <= 720) zero(current);
        else clearStage(current);
        if (width === 1440) assert.equal(current.reserve, initial.reserve);
      }
    });

    await t.test('a CJK title uses the space up to the toolbar and stacks on narrow desktops', async () => {
      const titled = variant('cjk-title', `
        document.querySelector('.header h1').textContent = 'Agent Insight 会话日志到复盘报告的数据流';
        // Offset the toolbar from the header edge so its width alone cannot predict the overlap.
        document.querySelector('.toolbar').style.right = '1rem';`);
      const placement = () => run(`(() => {
        const header = document.querySelector('.header');
        const row = header.querySelector('.header-row');
        const bounds = row.getBoundingClientRect();
        const title = row.querySelector('h1');
        const tools = document.querySelector('.toolbar').getBoundingClientRect();
        const padding = parseFloat(getComputedStyle(header).paddingRight);
        return {
          lines: title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight),
          below: bounds.top >= tools.bottom,
          clear: bounds.right <= tools.left,
          clearance: tools.left - (header.getBoundingClientRect().right - padding),
          gap: parseFloat(getComputedStyle(row).columnGap),
          padding
        };
      })()`);
      await load(browser, titled, { width: 960 });
      const wide = await placement();
      assert.equal(wide.lines, 1, 'the full title fits beside the toolbar');
      assert.ok(!wide.below && wide.clear);
      assert.ok(wide.clearance >= wide.gap && wide.clearance < wide.gap + 1, JSON.stringify(wide));

      // At 800px the measured space would allow twelve em, but the fallback budget would not.
      await resize(800);
      const narrow = await placement();
      assert.ok(narrow.below);
      assert.equal(narrow.padding, 0);
    });

    await t.test('automatic observer callbacks handle navigation size, visibility and content changes', async () => {
      await load(browser, file);
      const initial = await state('observer-initial');
      await run(`document.querySelector('.diagram-nav').style.display = 'none'`);
      await waitForLayout(browser, session);
      zero(await state('observer-nav-hidden'));
      await run(`document.querySelector('.diagram-nav').style.display = ''`);
      await waitForLayout(browser, session);
      const restored = await state('observer-nav-restored');
      assert.equal(restored.reserve, initial.reserve);
      await run(`document.querySelector('.diagram-nav').style.height = '120px'`);
      await waitForLayout(browser, session);
      const taller = await state('observer-nav-taller');
      assert.ok(taller.reserve > initial.reserve);
      clearStage(taller);
      // A legend mutation drives the existing MutationObserver. Font/preset
      // rules remain the production rules; no public layout method is invoked.
      await run(`document.querySelector('[data-legend]').setAttribute('transform', 'translate(0,-20)')`);
      await waitForLayout(browser, session);
      clearStage(await state('observer-legend-changed'));
      await run(`document.querySelector('.diagram-nav').style.height = ''; window.dispatchEvent(new Event('resize'))`);
      await waitForLayout(browser, session);
      assert.equal((await state('observer-returned')).reserve, initial.reserve);
      await run(`document.querySelector('.diagram-nav').style.bottom = '-200px'; window.dispatchEvent(new Event('resize'))`);
      await waitForLayout(browser, session);
      zero(await state('no-reserve-needed'));
    });

    await t.test('embed and print restore a zoomed rail, while Presentation remains eligible', async () => {
      for (const mode of ['embed', 'print']) {
        if (mode === 'print') await send('Emulation.setEmulatedMedia', { media: 'print' });
        await load(browser, file, { query: mode === 'embed' ? '?embed=1' : '' });
        zero(await state(`${mode}-initial`));
        await send('Emulation.setEmulatedMedia', { media: '' });
        await load(browser, file);
        const initial = await state(`${mode}-ordinary`);
        await run('Archify.view.zoomIn()');
        await waitForLayout(browser, session);
        for (let cycle = 0; cycle < 2; cycle += 1) {
          if (mode === 'embed') await run(`document.documentElement.setAttribute('data-embed', 'true')`);
          else {
            await send('Emulation.setEmulatedMedia', { media: 'print' });
            await run(`window.dispatchEvent(new Event('beforeprint'))`);
          }
          await waitForLayout(browser, session);
          zero(await state(`${mode}-enter-${cycle}`));
          if (mode === 'embed') await run(`document.documentElement.removeAttribute('data-embed')`);
          else {
            await send('Emulation.setEmulatedMedia', { media: '' });
            await run(`window.dispatchEvent(new Event('afterprint'))`);
          }
          await waitForLayout(browser, session);
          const restored = await state(`${mode}-return-${cycle}`);
          assert.equal(restored.reserve, initial.reserve);
          clearStage(restored);
        }
      }
      for (const theme of ['dark', 'light']) {
        await send('Emulation.setEmulatedMedia', { media: '', features: [
          { name: 'prefers-reduced-motion', value: theme === 'light' ? 'reduce' : 'no-preference' },
        ] });
        await load(browser, file, { query: `?theme=${theme}&present=1` });
        const present = await state(`presentation-${theme}`);
        assert.equal(present.geometry.receiptEligible, true);
        clearStage(present);
        if (evidence) {
          const shot = await send('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(evidence, `presentation-${theme}.png`), Buffer.from(shot.data, 'base64'));
        }
        await run('Archify.presentation.exit()');
        await waitForLayout(browser, session);
        clearStage(await state(`presentation-return-${theme}`));
      }
      await send('Emulation.setEmulatedMedia', { features: [] });
    });

    await t.test('pending Reader probes coalesce and retain the rail when the camera changes', async () => {
      for (const reject of [false, true]) {
        await load(browser, file);
        const initial = await state(`probe-initial-${reject}`);
        assert.ok(initial.reserve > 0);
        const pending = await run(`(() => {
          const reader = Archify.readerLayout;
          const original = reader.whenStable;
          let release;
          const gate = new Promise((resolve, reject) => { release = ${reject} ? () => reject(new Error('test reader rejection')) : resolve; });
          reader.whenStable = () => gate;
          const first = Archify.viewerChromeLayout.reprobe();
          const second = Archify.viewerChromeLayout.reprobe();
          const measuring = Archify.viewerChromeLayout.measure();
          const reserve = document.querySelector('.diagram-container').style.getPropertyValue('--archify-nav-reserve');
          Archify.view.zoomIn();
          window.dispatchEvent(new Event('resize'));
          window.finishChromeProbe = async () => {
            reader.whenStable = original;
            release();
            const result = await first;
            delete window.finishChromeProbe;
            return result;
          };
          return { same: first === second, measuring, reserve };
        })()`);
        assert.deepEqual(pending, { same: true, measuring: null, reserve: '' });
        assert.equal(await run('finishChromeProbe()', true), true);
        await waitForLayout(browser, session);
        const restored = await state(`probe-restored-${reject}`);
        assert.equal(restored.reserve, initial.reserve);
        clearStage(restored);
        await run(`for (let i = 0; i < 20; i++) { Archify.viewerChromeLayout.schedule(); Archify.viewerChromeLayout.reprobe(); window.dispatchEvent(new Event('resize')); }`);
        await waitForLayout(browser, session);
        const repeated = await state(`probe-burst-${reject}`);
        assert.equal(repeated.reserve, initial.reserve);
        assert.deepEqual(repeated.geometry, restored.geometry);
      }
    });

    await t.test('font readiness and optional observers preserve their existing fallbacks', async () => {
      const noObservers = variant('no-observers', 'window.ResizeObserver = undefined; window.MutationObserver = undefined;');
      await load(browser, noObservers);
      const initial = await state('fallback-initial');
      await resize(720);
      zero(await state('fallback-mobile'));
      await resize(1440);
      assert.equal((await state('fallback-return')).reserve, initial.reserve);

      const delayedFonts = variant('fonts', `window.originalChromeFonts = document.fonts;
        Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: new Promise(resolve => { window.releaseChromeFonts = resolve; }) } });`);
      // Bypass load's font/stability wait to observe the deliberately pending gate.
      const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
      await send('Page.navigate', { url: pathToFileURL(delayedFonts).href });
      await loaded;
      const result = await run(`(async () => {
        let resolved = false;
        const stable = Archify.viewerChromeLayout.whenStable().then(() => { resolved = true; });
        document.querySelector('.diagram-nav').style.height = '100px';
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const beforeReady = resolved;
        releaseChromeFonts();
        await stable;
        Object.defineProperty(document, 'fonts', { configurable: true, value: originalChromeFonts });
        return { beforeReady, resolved };
      })()`, true);
      assert.deepEqual(result, { beforeReady: false, resolved: true });
      await waitForLayout(browser, session);
      clearStage(await state('font-ready'));
    });
  } finally {
    if (evidence) fs.writeFileSync(path.join(evidence, 'observations.json'), JSON.stringify(observations, null, 2) + '\n');
  }
});

test('theme switches repaint the page and diagram without dropping the desktop rail', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  const file = render('architecture', CASES.architecture);
  const browser = await pool.acquire();
  try {
    for (const initialTheme of ['dark', 'light']) {
      const theme = initialTheme === 'dark' ? 'light' : 'dark';
      const session = await load(browser, file, { query: '?theme=' + initialTheme });
      const result = await evaluate(browser, session, `(async function () {
        var root = document.documentElement;
        var panel = document.querySelector('.diagram-container');
        function sample() {
          var rect = panel.getBoundingClientRect();
          return {
            theme: root.getAttribute('data-theme'),
            colorScheme: getComputedStyle(root).colorScheme,
            body: getComputedStyle(document.body).backgroundColor,
            panel: getComputedStyle(panel).backgroundColor,
            rail: root.getAttribute('data-nav-stage-rail'),
            width: rect.width,
            height: rect.height
          };
        }
        var before = sample();
        document.getElementById('btn-theme').click();
        var frames = [sample()];
        for (var i = 0; i < 8; i++) {
          await new Promise(function (resolve) { requestAnimationFrame(resolve); });
          frames.push(sample());
        }
        return { before: before, frames: frames };
      })()`, true);
      assert.equal(result.before.theme, initialTheme);
      assert.equal(result.before.colorScheme, initialTheme, 'native controls follow the theme on load');
      assert.equal(result.before.rail, 'true', 'fixture exercises the reserved stage rail');
      assert.equal(result.frames.at(-1).theme, theme);
      assert.ok(result.frames.every((frame) => frame.colorScheme === theme),
        'native controls follow the theme from the first frame after toggling');
      assert.notEqual(result.before.body, result.frames.at(-1).body);
      assert.notEqual(result.before.panel, result.frames.at(-1).panel);
      assert.ok(result.frames.every((frame) => frame.body === result.frames.at(-1).body),
        'the page background must reach the new theme in the first paint');
      assert.ok(result.frames.every((frame) => frame.rail === result.before.rail
        && frame.width === result.before.width && frame.height === result.before.height),
        'theme switching must not remove the rail or move the diagram');
    }
  } finally {
    await browser.close();
  }
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

test('the lifted desktop toolbar leaves every lifecycle legend item exposed', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async t => {
  const browser = await pool.acquire();
  t.after(() => browser.close());
  const session = await load(browser, render('lifecycle', CASES.lifecycle), { width: 1440, height: 900 });
  // Put the last item at the viewport floor where the toolbar would float.
  await evaluate(browser, session, `(() => {
    const panel = document.querySelector('.diagram-container');
    const nav = panel.querySelector('.diagram-nav');
    const last = [...panel.querySelectorAll('[data-legend-semantic-kind]')].at(-1).getBoundingClientRect();
    panel.style.transform = 'translateY(' + (innerHeight - 40 - last.top) + 'px)';
    nav.style.right = 'auto';
    nav.style.left = (last.left - panel.getBoundingClientRect().left) + 'px';
    window.dispatchEvent(new Event('resize'));
  })()`);
  await waitForLayout(browser, session);
  const receipt = await finalGeometry(browser, session);
  assert.deepEqual(receipt.legendItemOverlaps, []);
  assert.ok(receipt.navBottom > 900, 'toolbar stays below the legend until scrolled into view');
});
