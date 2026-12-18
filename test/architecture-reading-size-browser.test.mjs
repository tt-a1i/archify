import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findChrome } from '../archify/bin/visual-check.mjs';
import { createSharedVisualBrowser } from './helpers/isolated-visual-browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const chromePath = Object.hasOwn(process.env, 'ARCHIFY_CHROME') ? findChrome() : null;
const pool = createSharedVisualBrowser(chromePath);
test.after(() => pool.close());

test('short architecture cards keep all text inside their authored borders', async (t) => {
  if (!Object.hasOwn(process.env, 'ARCHIFY_CHROME')) return t.skip('Set ARCHIFY_CHROME for real browser checks');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-short-cards-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.html');
  const components = [
    { id: 'short', type: 'backend', label: 'Checkout API', sublabel: 'API', tag: 'R', pos: [30, 70], size: [84, 24], change: 'modified' },
    { id: 'brand', type: 'backend', label: 'AI', sublabel: 'UI', tag: 'L', brand: 'openai', pos: [185, 64], size: [68, 36] },
    { id: 'detail', type: 'backend', label: '网关', sublabel: '队列', tag: '批次', href: 'gateway.html', pos: [30, 130], size: [105, 36] },
  ];
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'Small cards', output: 'output.html', viewBox: [320, 240] },
    components,
    connections: [{ from: 'short', to: 'brand', fromSide: 'right', toSide: 'left', via: [[145, 82]], label: 'sync', labelAt: [150, 68] }],
  }));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'render', 'architecture', input, output, '--quality', 'showcase']);
  const browser = await pool.acquire();
  t.after(() => browser.close());
  await browser.inspect({ artifactPath: output, width: 1440, height: 900, theme: 'light' });
  const observed = await browser.cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const svg = document.querySelector('.diagram-container > svg');
    const ctx = document.createElement('canvas').getContext('2d');
    const edge = svg.querySelector('path[data-edge-from="short"][data-edge-to="brand"]');
    const label = svg.querySelector('g[data-edge-from="short"][data-edge-to="brand"] text');
    return { points: edge.dataset.compositionPoints, marker: edge.getAttribute('marker-end'), pin: [Number(label.getAttribute('x')), Number(label.getAttribute('y'))],
      cards: [...svg.querySelectorAll('g[data-node-id]')].map(card => {
        const { x, y, width, height } = card.querySelector(':scope > rect.c-mask').getBBox();
        const rows = [...card.querySelectorAll(':scope > text')].map(text => {
          const css = getComputedStyle(text);
          ctx.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily;
          ctx.textAlign = css.textAnchor;
          const ink = ctx.measureText(text.textContent);
          const scale = text.getComputedTextLength() / ink.width;
          const cx = Number(text.getAttribute('x')), cy = Number(text.getAttribute('y'));
          return { text: text.textContent, anchor: css.textAnchor, l: cx - scale * ink.actualBoundingBoxLeft, r: cx + scale * ink.actualBoundingBoxRight,
            t: cy - ink.actualBoundingBoxAscent, b: cy + ink.actualBoundingBoxDescent };
        });
        const marks = [...card.querySelectorAll('.sigil-badge, .brand-mark-badge, [data-change-badge] rect.c-mask, .archify-drilldown-mark')].map(el => {
          const rect = el.getBBox();
          const m = card.getCTM().inverse().multiply(el.getCTM());
          const { x, y } = new DOMPoint(rect.x, rect.y).matrixTransform(m);
          return [x, y, rect.width * m.a, rect.height * m.d];
        });
        return { bounds: [x, y, width, height], rows, marks };
      }) };
  })()` }, await browser.sessionPromise);
  assert.equal(observed.exceptionDetails, undefined);
  const { cards, points, marker, pin } = observed.result.value;
  assert.deepEqual(cards.map(card => card.bounds), components.map(component => [...component.pos, ...component.size]));
  assert.deepEqual(cards.map(card => card.rows.map(row => row.text)), components.map(component => [component.label, component.sublabel, component.tag]));
  assert.deepEqual(points.split(';'), ['114,82', '145,82', '185,82']);
  assert.ok(marker);
  assert.deepEqual(pin, [150, 68]);
  assert.deepEqual(cards.map(card => card.marks.length), [2, 2, 2], 'each icon tile has a companion change, brand or drilldown mark');
  for (const { bounds: [x, y, width, height], rows, marks } of cards) rows.forEach((row, index) => {
    assert.equal(row.anchor, 'start');
    assert.ok(row.l >= x && row.r <= x + width && row.t >= y && row.b <= y + height, JSON.stringify(row));
    assert.ok(rows.slice(index + 1).every(other => row.r <= other.l || row.l >= other.r || row.b <= other.t || row.t >= other.b), JSON.stringify(rows));
    for (const [left, top, width, height] of marks) {
      assert.ok(row.r <= left || row.l >= left + width || row.b <= top || row.t >= top + height, `mark covers ${row.text}`);
    }
  });
});

test('compact automatic architecture keeps its notes on the first desktop screen', async t => {
  if (!Object.hasOwn(process.env, 'ARCHIFY_CHROME')) return t.skip('Set ARCHIFY_CHROME for real browser checks');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-architecture-notes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'input.json'), artifactPath = path.join(dir, 'output.html');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Local service', quality_profile: 'showcase', output: 'output.html' },
    components: ['app', 'service', 'store'].map(id => ({ id, type: 'backend', label: id, sublabel: 'Local component' })),
    connections: [{ from: 'app', to: 'service', label: 'Read' }, { from: 'service', to: 'store', label: 'Fetch' }],
    cards: [
      { dot: 'cyan', title: 'Lookup', items: ['Read the cached state first.', 'Refresh after each update.'] },
      { dot: 'amber', title: 'Failure', items: ['Keep the last good result.', 'Report the failed request.'] },
    ],
  }));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'render', 'architecture', input, artifactPath]);
  const browser = await pool.acquire();
  t.after(() => browser.close());
  const height = 820;
  const metrics = await browser.inspect({ artifactPath, width: 1280, height, theme: 'light' });
  const bounds = await browser.cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const stage = document.querySelector('.diagram-container').getBoundingClientRect();
    return [...document.querySelectorAll('.cards .card')].map(card => {
      const { top, bottom } = card.getBoundingClientRect();
      return stage.bottom <= top && bottom > top && bottom <= innerHeight;
    });
  })()` }, await browser.sessionPromise);
  assert.deepEqual(bounds.result.value, [true, true]);
  assert.ok(metrics.minimumProjectedNodeTextPx >= 6);
});

test('automatic architectures preserve primary reading size when fitting the full page would shrink text', async (t) => {
  if (!Object.hasOwn(process.env, 'ARCHIFY_CHROME')) return t.skip('Set ARCHIFY_CHROME for real browser checks');
  assert.ok(chromePath);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-primary-reading-size-'));
  const spec = JSON.parse(fs.readFileSync(path.join(root, 'examples/web-app.architecture.json'), 'utf8'));
  spec.meta.title = 'Service map';
  delete spec.meta.subtitle;
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.html');
  fs.writeFileSync(input, JSON.stringify(spec));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'render', 'architecture', input, output]);
  const browser = await pool.acquire();
  try {
    const session = await browser.sessionPromise;
    const send = (method, params = {}) => browser.cdp.send(method, params, session);
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined);
      return result.result?.value;
    };
    let geometry;
    let compactRailCases = 0;
    for (const [width, height] of [[1440, 900], [1600, 900], [2048, 1320]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
      await send('Page.navigate', { url: pathToFileURL(output).href });
      await loaded;
      for (const theme of ['light', 'dark']) {
        const observed = await evaluate(`(async () => {
          await document.fonts.ready;
          if (document.documentElement.dataset.theme !== '${theme}') document.getElementById('btn-theme').click();
          await Archify.layoutStability.whenStable();
          const toolbar = document.querySelector('.toolbar').getBoundingClientRect();
          const guide = document.querySelector('.diagram-container').getBoundingClientRect();
          const svg = document.querySelector('.diagram-container > svg');
          const stage = svg.getBoundingClientRect();
          const nav = document.querySelector('.diagram-nav').getBoundingClientRect();
          const overlapWidth = Math.max(0, Math.min(stage.right, nav.right) - Math.max(stage.left, nav.left));
          const overlapHeight = Math.max(0, Math.min(stage.bottom, nav.bottom) - Math.max(stage.top, nav.top));
          return { rail: document.documentElement.dataset.navStageRail, summaryRail: document.documentElement.dataset.readerRail || null,
            toolbarBottom: toolbar.bottom, guideTop: guide.top, guideWidth: guide.width,
            navWidth: nav.width, navHeight: nav.height,
            navStageOverlap: overlapWidth * overlapHeight,
            navStageGap: Math.max(nav.top - stage.bottom, stage.top - nav.bottom, nav.left - stage.right, stage.left - nav.right),
            primaryFont: Math.min(...Array.from(svg.querySelectorAll('text[data-node-label]')).map(text => parseFloat(text.getAttribute('font-size')) * svg.getBoundingClientRect().width / svg.viewBox.baseVal.width)),
            scrollWidth: document.documentElement.scrollWidth,
            geometry: [svg.getAttribute('viewBox'), ...Array.from(svg.querySelectorAll('[data-node-id]')).map(node =>
              [node.getAttribute('transform'), ...Array.from(node.querySelectorAll('text')).map(text => text.getAttribute('font-size'))])] };
        })()`);
        const label = `${width}x${height}/${theme}`;
        // Compact viewports still exercise the real stage rail. On a taller
        // screen the independently capped SVG can leave enough normal canvas
        // space for in-canvas navigation; either placement must clear the stage.
        if (width <= 1600) assert.equal(observed.rail, 'true', label + ': compact fixture must exercise the stage rail');
        else assert.ok(observed.rail === undefined || observed.rail === 'true', label + ': unexpected navigation placement');
        if (observed.rail === 'true') compactRailCases += 1;
        assert.ok(observed.navWidth > 0 && observed.navHeight > 0, label + ': navigation must be visible');
        assert.equal(observed.navStageOverlap, 0, label + ': navigation overlaps graph stage ' + JSON.stringify(observed));
        assert.ok(observed.navStageGap >= 9.99, label + ': navigation lacks its 10px stage clearance ' + JSON.stringify(observed));
        assert.ok(observed.guideWidth > 0, label + ': diagram must be visible');
        assert.ok(observed.guideTop >= observed.toolbarBottom + 4, label + ': toolbar overlaps diagram ' + JSON.stringify(observed));
        assert.ok(observed.scrollWidth <= width, label + ': horizontal overflow');
        // A docked or bottom summary rail may trade comfort down to its 12px
        // floor; without one (collapsed or unavailable) the 13.5px comfort holds.
        const primaryFloor = observed.summaryRail === 'true' || observed.summaryRail === 'bottom' ? 12 : 13.5;
        assert.ok(observed.primaryFont >= primaryFloor, label + ': full-page fitting made primary text too small: ' + observed.primaryFont + ' (rail ' + observed.summaryRail + ')');
        if (geometry) assert.deepEqual(observed.geometry, geometry, label + ': authored node geometry/font changed');
        else geometry = observed.geometry;
      }
    }
    assert.ok(compactRailCases >= 4, 'both themes at 1440 and 1600 must exercise real compact-stage clearance');
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a narrow tall architecture fits the first screen without enlarging the other titles', async (t) => {
  if (!Object.hasOwn(process.env, 'ARCHIFY_CHROME')) return t.skip('Set ARCHIFY_CHROME for real browser checks');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-reading-size-stress-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.html');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Tall architecture', output: 'output.html', quality_profile: 'showcase' },
    components: [
      { id: 'client', type: 'frontend', label: 'Authentication worker', pos: [40, 40], size: [140, 60] },
      { id: 'api', type: 'backend', label: 'API', pos: [40, 340], size: [120, 60] },
      { id: 'db', type: 'database', label: 'Store', pos: [40, 640], size: [120, 60] },
    ],
    connections: [{ from: 'client', to: 'api' }, { from: 'api', to: 'db' }],
  }));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'render', 'architecture', input, output]);
  const browser = await pool.acquire();
  try {
    const metrics = await browser.inspect({ artifactPath: output, width: 1440, height: 900, theme: 'light' });
    const session = await browser.sessionPromise;
    const result = await browser.cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const svg = document.querySelector('.diagram-container > svg');
      const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
      return {
        diagramBottom: document.querySelector('.diagram-container').getBoundingClientRect().bottom,
        shellWidth: document.querySelector('.container').getBoundingClientRect().width,
        svgWidth: svg.getBoundingClientRect().width,
        titleLines: Math.round(document.querySelector('.header h1').getBoundingClientRect().height / parseFloat(getComputedStyle(document.querySelector('.header h1')).lineHeight)),
        sizes: [...svg.querySelectorAll('text[data-node-label]')].map(text => ({
          source: Number(text.getAttribute('font-size')), projected: Number(text.getAttribute('font-size')) * scale })),
      };
    })()` }, session);
    assert.equal(result.exceptionDetails, undefined);
    const { sizes, diagramBottom, shellWidth, svgWidth, titleLines } = result.result.value;
    // A narrow diagram is centred in a full-width reader shell, so the title,
    // toolbar, and diagram controls keep their desktop layout.
    assert.ok(shellWidth >= 960 && svgWidth < shellWidth - 200, JSON.stringify({ shellWidth, svgWidth }));
    assert.equal(titleLines, 1, 'the diagram title must not wrap in a narrow reader');
    assert.ok(sizes[0].source < sizes[1].source, 'fixture must contain a fitted long title');
    // With notes below the fold the whole graph takes the first screen: text
    // may shrink toward the declared 7.5px floor, and hierarchy still holds.
    assert.ok(sizes[0].projected < sizes[1].projected, JSON.stringify(sizes));
    assert.ok(sizes[0].projected >= 7.5 - 0.01 && sizes[1].projected <= 14.2, JSON.stringify(sizes));
    assert.ok(metrics.scrollWidth <= 1440);
    assert.ok(diagramBottom <= 900, `the tall graph must fit the first screen (diagram bottom ${diagramBottom})`);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a first-screen fit never pushes relationship labels below the 6px floor', async (t) => {
  if (!Object.hasOwn(process.env, 'ARCHIFY_CHROME')) return t.skip('Set ARCHIFY_CHROME for real browser checks');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-edge-floor-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.html');
  // Give the three nodes enough vertical space to exercise readable scrolling
  // and keep the relationship labels legible in the resulting tall diagram.
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Tall request path', output: 'output.html', quality_profile: 'showcase' },
    components: [
      { id: 'client', type: 'frontend', label: 'Client', pos: [40, 40], size: [140, 60] },
      { id: 'api', type: 'backend', label: 'API', pos: [40, 580], size: [140, 60] },
      { id: 'db', type: 'database', label: 'Store', pos: [40, 1120], size: [140, 60] },
    ],
    connections: [{ from: 'client', to: 'api', label: 'request' }, { from: 'api', to: 'db', label: 'persist' }],
  }));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'render', 'architecture', input, output]);
  const browser = await pool.acquire();
  try {
    await browser.inspect({ artifactPath: output, width: 1440, height: 900, theme: 'light' });
    const session = await browser.sessionPromise;
    const result = await browser.cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const svg = document.querySelector('.diagram-container > svg');
      const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
      return {
        edges: [...svg.querySelectorAll('g[data-detail="context"][data-edge-from] text')].map(text => Number(text.getAttribute('font-size')) * scale),
        overflow: document.documentElement.getAttribute('data-reader-overflow'),
      };
    })()` }, session);
    assert.equal(result.exceptionDetails, undefined);
    const { edges, overflow } = result.result.value;
    assert.ok(edges.length === 2, JSON.stringify(edges));
    assert.ok(edges.every(size => size >= 6), JSON.stringify(edges));
    // This graph is taller than the floor allows, so it scrolls as authored.
    assert.equal(overflow, 'authored');

    // Moving the notes beside the diagram docks the rail. The shell keeps its
    // desktop floor, but the SVG gets only the diagram's share: its primary
    // labels return to the docked comfort size instead of doubling.
    const docked = await browser.cdp.send('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `(async () => {
      document.getElementById('rail-placement').click();
      await Archify.layoutStability.whenStable();
      const svg = document.querySelector('.diagram-container > svg');
      const svgRect = svg.getBoundingClientRect();
      const railRect = document.querySelector('.reader-rail').getBoundingClientRect();
      const scale = svgRect.width / svg.viewBox.baseVal.width;
      const result = {
        rail: document.documentElement.getAttribute('data-reader-rail'),
        shellWidth: document.querySelector('.container').getBoundingClientRect().width,
        primary: Math.max(...[...svg.querySelectorAll('text[data-node-label]')].map(text => Number(text.getAttribute('font-size')) * scale)),
        svgRight: svgRect.right, railLeft: railRect.left,
      };
      localStorage.removeItem('archify-rail-placement');
      return result;
    })()` }, session);
    assert.equal(docked.exceptionDetails, undefined);
    const rail = docked.result.value;
    assert.equal(rail.rail, 'true', JSON.stringify(rail));
    assert.ok(rail.shellWidth >= 960, JSON.stringify(rail));
    assert.ok(rail.primary >= 13.5 && rail.primary <= 14.2, JSON.stringify(rail));
    assert.ok(rail.svgRight <= rail.railLeft, JSON.stringify(rail));
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('wide automatic cards cap reader font scaling to card height and boundary masks stay inside checked clearance', async (t) => {
  if (!Object.hasOwn(process.env, 'ARCHIFY_CHROME')) return t.skip('Set ARCHIFY_CHROME for real browser checks');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-wide-reading-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Case 1: Wide automatic diagram with pinned positions and inferred card sizes
  // (title + sublabel + tag must stay inside the card border without overlapping).
  const cardInput = path.join(dir, 'wide-cards.json');
  const cardOutput = path.join(dir, 'wide-cards.html');
  fs.writeFileSync(cardInput, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Wide card check', output: 'wide-cards.html' },
    components: [
      { id: 'gw', type: 'backend', label: 'Gateway', sublabel: 'Sync jobs', tag: 'Primary', pos: [50, 80] },
      { id: 'rec', type: 'database', label: 'Records', pos: [2600, 80] },
    ],
    connections: [{ from: 'gw', to: 'rec', label: 'write' }],
  }));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'render', 'architecture', cardInput, cardOutput]);

  const browser = await pool.acquire();
  t.after(() => browser.close());
  await browser.inspect({ artifactPath: cardOutput, width: 1440, height: 900, theme: 'light' });
  const observed = await browser.cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
    const card = document.querySelector('.diagram-container > svg g[data-node-id="gw"]');
    const box = card.querySelector(':scope > rect.c-mask').getBBox();
    const rows = [...card.querySelectorAll(':scope > text')].map(el => {
      const b = el.getBBox();
      return { text: el.textContent, top: b.y, bottom: b.y + b.height, font: Number(el.getAttribute('font-size')) };
    }).sort((a, b) => a.top - b.top);
    return { top: box.y, bottom: box.y + box.height, rows };
  })()` }, await browser.sessionPromise);
  assert.equal(observed.exceptionDetails, undefined);
  const { top, bottom, rows } = observed.result.value;
  assert.equal(rows.length, 3, JSON.stringify(rows));
  for (let i = 0; i < rows.length; i++) {
    assert.ok(rows[i].top >= top && rows[i].bottom <= bottom, `row ${rows[i].text} escaped card [${top}, ${bottom}]: ${JSON.stringify(rows[i])}`);
    if (i > 0) {
      assert.ok(rows[i].top >= rows[i - 1].bottom - 0.5, `rows overlapped: ${JSON.stringify(rows)}`);
    }
  }

  // Case 2: Wide automatic Showcase diagram with a boundary title directly below a straight connector
  // (the painted mask must stay strictly below the connector stroke).
  const maskInput = path.join(dir, 'wide-mask.json');
  const maskOutput = path.join(dir, 'wide-mask.html');
  fs.writeFileSync(maskInput, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Wide mask check', output: 'wide-mask.html', quality_profile: 'showcase' },
    components: [
      { id: 'left', type: 'frontend', label: 'Left', pos: [50, 128] },
      { id: 'worker', type: 'backend', label: 'Worker', pos: [350, 200] },
      { id: 'right', type: 'external', label: 'Right', pos: [4100, 128] },
    ],
    boundaries: [{ kind: 'region', label: 'Worker cluster', wraps: ['worker'] }],
    connections: [{ from: 'left', to: 'right' }],
  }));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'render', 'architecture', maskInput, maskOutput, '--quality', 'showcase']);
  const maskHtml = fs.readFileSync(maskOutput, 'utf8');
  const maskRect = maskHtml.match(/<rect data-graph-role="structural-frame-label-mask"[^>]* y="([^"]+)"[^>]* height="([^"]+)"/);
  const pathPoints = maskHtml.match(/data-edge-from="left"[^>]*data-composition-points="([^"]+)"/);
  assert.ok(maskRect && pathPoints, 'expected rendered boundary label mask and connector');
  const maskTop = Number(maskRect[1]);
  const connectorY = Number(pathPoints[1].split(';')[0].split(',')[1]);
  assert.ok(maskTop > connectorY + 1, `boundary mask top (${maskTop}) must stay clear below connector y=${connectorY}`);

  // Case 3: Wide Showcase delivery with nonzero y positions must enlarge card-local
  // titles past the 6px desktop readability floor instead of clamping against card.y.
  const deliverInput = path.join(dir, 'wide-deliver.json');
  const deliverOutput = path.join(dir, 'wide-deliver.html');
  fs.writeFileSync(deliverInput, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Wide delivery check', output: 'wide-deliver.html', quality_profile: 'showcase' },
    components: [
      { id: 'gw', type: 'backend', label: 'Gateway', pos: [50, 80] },
      { id: 'rec', type: 'database', label: 'Records', pos: [3150, 80] },
    ],
    connections: [{ from: 'gw', to: 'rec' }],
  }));
  execFileSync(process.execPath, [path.join(root, 'bin/archify.mjs'), 'deliver', 'architecture', deliverInput, deliverOutput, '--quality', 'showcase']);
  const deliverHtml = fs.readFileSync(deliverOutput, 'utf8');
  const titleFont = Number(deliverHtml.match(/data-node-id="gw"[\s\S]*?data-node-label=""[^>]*font-size="([^"]+)"/)?.[1]);
  assert.ok(titleFont > 14, `Gateway title font (${titleFont}) must enlarge in card-local coordinates on a 3150px wide canvas`);
});
