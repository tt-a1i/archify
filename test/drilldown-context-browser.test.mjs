import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const skillRoot = fileURLToPath(new URL('../archify/', import.meta.url));
const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

test('local sibling navigation preserves reader context, authored overrides and parent context', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME for real local-file navigation.',
}, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-drilldown-browser-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const run = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  };
  const loaded = async action => {
    const ready = browser.cdp.waitFor('Page.loadEventFired', session);
    await action();
    await ready;
    await run('document.fonts.ready.then(() => true)');
  };
  const child = path.join(root, 'drilldown-integrations.html');
  fs.copyFileSync(path.join(skillRoot, '..', 'examples/drilldown-integrations.html'), child);
  const parent = path.join(root, 'drilldown-platform.html');
  for (const authored of ['', '?theme=light&embed=0&present=0&tooltips=on', '#focus=gateway', '?theme=light&embed=0&present=0&tooltips=on#focus=gateway']) {
    const spec = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/drilldown-platform.architecture.json')));
    spec.components.find(node => node.href).href = `drilldown-integrations.html${authored}`;
    const input = path.join(root, 'parent.json');
    fs.writeFileSync(input, JSON.stringify(spec));
    execFileSync(process.execPath, [path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'), input, parent]);
    await loaded(() => send('Page.navigate', { url: pathToFileURL(parent).href + '?theme=dark&embed=1&present=1&tooltips=off' }));
    const exported = await run(`(async () => {
      var blob;
      var create = URL.createObjectURL;
      var click = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = value => { blob = value; return create.call(URL, value); };
      HTMLAnchorElement.prototype.click = function () {};
      try { await Archify.exportMenu.run('svg'); } finally {
        URL.createObjectURL = create;
        HTMLAnchorElement.prototype.click = click;
      }
      const text = await blob.text();
      const frame = document.createElement('iframe');
      frame.style.display = 'none';
      const ready = new Promise(resolve => frame.onload = resolve);
      frame.srcdoc = text;
      document.body.appendChild(frame);
      await ready;
      const doc = frame.contentDocument;
      const anchor = doc.querySelector('a[data-archify-drilldown]');
      const arrow = doc.querySelector('.archify-drilldown-mark-arrow');
      const result = { href: anchor.getAttribute('href'),
        runtime: anchor.hasAttribute('data-archify-authored-href'),
        stroke: frame.contentWindow.getComputedStyle(arrow).stroke };
      frame.remove();
      return result;
    })()`);
    assert.equal(exported.href, `drilldown-integrations.html${authored}`);
    assert.equal(exported.runtime, false);
    assert.notEqual(exported.stroke, 'none', 'exported sibling mark retains its visible arrow');
    const target = await run(`(() => {
      const a = document.querySelector('a[data-archify-drilldown]');
      const r = a.getBoundingClientRect();
      return { href: a.getAttribute('href'), x:r.x+r.width/2, y:r.y+r.height/2 };
    })()`);
    await loaded(async () => {
      await send('Input.dispatchMouseEvent', { type:'mousePressed', x:target.x, y:target.y, button:'left', clickCount:1 });
      await send('Input.dispatchMouseEvent', { type:'mouseReleased', x:target.x, y:target.y, button:'left', clickCount:1 });
    });
    const state = await run(`({ href:location.href, theme:document.documentElement.dataset.theme,
      embed:document.documentElement.dataset.embed || null, present:document.documentElement.dataset.present || null,
      tooltips:document.documentElement.dataset.hoverTooltips || null })`);
    assert.equal(path.basename(fileURLToPath(new URL(state.href))), 'drilldown-integrations.html');
    assert.equal(state.theme, authored.startsWith('?') ? 'light' : 'dark');
    assert.equal(state.embed, authored.startsWith('?') ? null : 'true');
    assert.equal(state.present, authored.startsWith('?') ? null : 'true');
    assert.equal(state.tooltips, authored.startsWith('?') ? 'on' : 'off');
    if (authored.includes('#')) assert.equal(new URL(state.href).hash, '#focus=gateway');
    // The parent may be embedded, so trigger its same Back handler directly.
    await loaded(() => run("document.getElementById('btn-parent-back').click()"));
    const back = new URL(await run('location.href'));
    assert.equal(path.basename(fileURLToPath(back)), 'drilldown-platform.html');
    assert.equal(back.searchParams.get('theme'), 'dark');
    assert.equal(back.searchParams.get('embed'), '1');
    assert.equal(back.searchParams.get('present'), '1');
    assert.equal(back.searchParams.get('tooltips'), 'off');
  }
});

test('overlay interactions accept a first node wrapped by a single-target drilldown link', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME for real Viewer overlay checks.',
}, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-drilldown-overlay-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__drilldownOverlayErrors = [];
    addEventListener('error', event => window.__drilldownOverlayErrors.push(event.message));
    addEventListener('unhandledrejection', event => window.__drilldownOverlayErrors.push(String(event.reason)));
  ` });
  const run = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result?.value;
  };
  const loaded = async action => {
    const ready = browser.cdp.waitFor('Page.loadEventFired', session);
    await action();
    await ready;
    await run('document.fonts.ready.then(() => true)');
  };
  const input = path.join(root, 'drilldown-first.architecture.json');
  const output = path.join(root, 'drilldown-first.html');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'First-node drilldown repro', output: 'drilldown-first.html' },
    components: [
      { id: 'portal', type: 'frontend', label: 'Customer Portal', href: 'drilldown-integrations.html', pos: [60, 140], size: [160, 64] },
      { id: 'api', type: 'backend', label: 'Gateway API', pos: [300, 140], size: [160, 64] },
      { id: 'store', type: 'database', label: 'Catalog DB', pos: [540, 140], size: [160, 64] },
    ],
    connections: [
      { id: 'portal-api', from: 'portal', to: 'api', label: 'HTTPS' },
      { id: 'api-store', from: 'api', to: 'store', label: 'SQL' },
    ],
  }));
  execFileSync(process.execPath, [path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'), input, output]);
  await loaded(() => send('Page.navigate', { url: pathToFileURL(output).href + '?theme=dark&embed=0&present=0&tooltips=off' }));
  await run('Archify.motionGovernor.resume()');
  const placement = `(overlay) => {
    const svg = document.querySelector('.diagram-container > svg');
    const anchor = svg.querySelector(':scope > a[data-archify-drilldown]');
    return {
      overlay: Boolean(overlay),
      parentIsSvg: overlay?.parentNode === svg,
      anchorParentIsSvg: anchor?.parentNode === svg,
      beforeAnchor: Boolean(overlay && anchor && (overlay.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)),
    };
  }`;
  const lens = await run(`(() => {
    Archify.semanticLens.select('backend');
    const svg = document.querySelector('.diagram-container > svg');
    return { active: Archify.semanticLens.active(), ...(${placement})(svg.querySelector(':scope > [data-semantic-lens-overlay]')) };
  })()`);
  assert.deepEqual(lens, { active: ['backend'], overlay: true, parentIsSvg: true, anchorParentIsSvg: true, beforeAnchor: true });
  await run(`Archify.semanticLens.clear({ updateUrl: false })`);

  const relationship = await run(`(() => {
    Archify.focus.inspectRelationshipById('portal-api');
    const svg = document.querySelector('.diagram-container > svg');
    return { id: Archify.focus.relationship()?.id, ...(${placement})(svg.querySelector(':scope > [data-relationship-pulse-overlay]')) };
  })()`);
  assert.deepEqual(relationship, { id: 'portal-api', overlay: true, parentIsSvg: true, anchorParentIsSvg: true, beforeAnchor: true });
  await run(`Archify.focus.clear({ updateUrl: false })`);

  const route = await run(`(() => {
    Archify.routeProbe.begin({ source: 'portal', focusNode: false });
    const chosen = Archify.routeProbe.choose('store', { updateUrl: false });
    const svg = document.querySelector('.diagram-container > svg');
    return { chosen, result: Archify.routeProbe.result(), ...(${placement})(svg.querySelector(':scope > [data-route-probe-overlay]')) };
  })()`);
  assert.equal(route.chosen, true);
  assert.deepEqual(route.result, { source: 'portal', target: 'store', nodes: ['portal', 'api', 'store'], hops: 2, journey: -1, playing: false });
  assert.deepEqual({ overlay: route.overlay, parentIsSvg: route.parentIsSvg, anchorParentIsSvg: route.anchorParentIsSvg, beforeAnchor: route.beforeAnchor },
    { overlay: true, parentIsSvg: true, anchorParentIsSvg: true, beforeAnchor: true });

  const journey = await run(`(() => {
    const selected = Archify.routeProbe.selectJourneyIndex(1);
    const svg = document.querySelector('.diagram-container > svg');
    return { selected, ...(${placement})(svg.querySelector(':scope > [data-route-journey-overlay]')) };
  })()`);
  assert.deepEqual(journey, { selected: true, overlay: true, parentIsSvg: true, anchorParentIsSvg: true, beforeAnchor: true });
  assert.deepEqual(await run('window.__drilldownOverlayErrors'), []);
});
