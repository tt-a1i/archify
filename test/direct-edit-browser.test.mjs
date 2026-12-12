import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findChrome } from '../archify/bin/visual-check.mjs';
import { renderFixture, skillRoot, tmp } from './helpers/cli.mjs';
import { desktopBrowser } from './helpers/desktop-browser.mjs';

const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;
const shift = 8, control = 2, meta = 4;

test('offline direct editing keeps the camera, history, patch and exports in sync', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to exercise direct editing in Chrome.',
}, async t => {
  const file = path.join(tmp, 'direct-edit.html');
  await renderFixture('architecture', path.join(skillRoot, 'examples/web-app.architecture.json'), file);
  const browser = desktopBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  async function run(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result.value;
  }
  async function open(query = '', artifact = file) {
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    await send('Page.navigate', { url: pathToFileURL(artifact).href + '?theme=light' + query });
    await loaded;
    await run('Archify.layoutStability.whenStable()');
  }
  async function key(key, modifiers = 0) {
    const code = key.length === 1 ? 'Key' + key.toUpperCase() : key;
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, modifiers });
  }
  async function point(selector, fractionY = 0.5) {
    return run(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) throw Error('Invisible control: ' + el.outerHTML.slice(0, 120));
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height * ${fractionY} };
    })()`);
  }
  function mouse(type, where, clickCount = 1, modifiers = 0) {
    return send('Input.dispatchMouseEvent', {
      type, ...where, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount, modifiers,
    });
  }
  async function click(selector, count = 1) {
    const where = typeof selector === 'string' ? await point(selector) : selector;
    for (let i = 1; i <= count; i++) {
      await mouse('mousePressed', where, i);
      await mouse('mouseReleased', where, i);
    }
  }
  const api = 'g[data-node-id="api"]';
  const title = api + ' > text[data-node-label]';
  const subtitle = api + ' > text.t-muted';
  const sql = 'g[data-edge-id="api-sql"] text';
  const cache = 'g[data-edge-id="cache-read-through"] text';
  async function drag(dx, dy, modifiers = 0, selector = title) {
    const start = await point(selector);
    const scale = await run("document.querySelector('.diagram-container > svg').getScreenCTM().a");
    const end = { x: start.x + dx * scale, y: start.y + dy * scale };
    await mouse('mousePressed', start);
    await mouse('mouseMoved', { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, 1, modifiers);
    await mouse('mouseMoved', end, 1, modifiers);
    await mouse('mouseReleased', end, 1, modifiers);
  }
  const content = selector => run(`document.querySelector('${selector}').textContent`);
  async function change(selector, value, action = 'Enter') {
    await click(selector, 2);
    assert.equal(await run('document.activeElement.id'), 'direct-edit-input', selector);
    if (value === '') {
      assert.equal(await run('document.activeElement.value'), await content(selector));
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', commands: ['deleteBackward'] });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace' });
    } else await send('Input.insertText', { text: value });
    if (action === 'blur') await run('document.activeElement.blur()');
    else await key(action);
    assert.equal(await run("document.getElementById('direct-edit-input').hidden"), true);
  }

  await send('Network.enable');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const media = type => send('Emulation.setEmulatedMedia', {
    media: type, features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await media('screen');
  // Read the real download at the last browser boundary. Compare large files
  // inside Chrome so a failed byte comparison doesn't print the embedded fonts.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.errors = [];
    addEventListener('error', event => errors.push(event.message));
    window.alert = message => { throw new Error(message); };
    window.downloads = [];
    document.addEventListener('click', event => {
      const a = event.target.closest('a[download]');
      if (!a) return;
      event.preventDefault();
      downloads.push(fetch(a.href).then(async response => ({ name: a.download, blob: await response.blob() })));
    }, true);
    window.download = async format => {
      if (format) await Archify.exportMenu.run(format);
      if (downloads.length !== 1) throw Error('Expected one download: ' + format);
      const { name, blob } = await downloads.pop();
      if (format && document.documentElement.dataset.lastExportCanonical !== 'true') throw Error('Viewer state leaked');
      if (format === 'png') window.png = blob;
      else window.body = await blob.text();
      const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      return { name, type: blob.type, hash: Array.from(new Uint8Array(hash)) };
    };
  ` });
  const download = format => run(`download(${JSON.stringify(format)})`);
  const focused = () => run('document.activeElement.id');
  const mode = () => run(`[Archify.directEdit.active(), !document.getElementById('direct-edit-bar').hidden,
    Archify.exportMenu.isOpen()]`);
  const empty = { schemaVersion: 1, diagramTitle: 'Sample Web App', nodes: {}, edges: {} };

  await open('&embed=1');
  await key('E', shift);
  assert.deepEqual(await mode(), [false, false, false]);
  assert.equal(await run("document.getElementById('btn-direct-edit').hidden && !Archify.directEdit.enter()"), true);
  await open();
  assert.deepEqual(await mode(), [false, false, false]);
  await media('print');
  await key('E', shift);
  assert.deepEqual(await mode(), [false, false, false]);
  assert.equal(await run("document.getElementById('btn-direct-edit').getClientRects().length"), 0);
  await media('screen');
  await run('Archify.layoutStability.whenStable()');
  await key('e');
  assert.deepEqual(await mode(), [false, false, true]);
  await key('Escape');
  const originalSvg = await download('svg');
  const originalScene = await download('excalidraw');
  const originalPng = await download('png');
  await click('#btn-direct-edit');
  assert.deepEqual(await mode(), [true, true, false]);
  assert.equal(await focused(), 'edit-done');
  assert.deepEqual(await download('svg'), originalSvg, 'opening Edit is inert for serialization');
  const box = api + ' > rect.c-backend';
  const originalTitle = await point(title);
  for (const action of ['Enter', 'blur']) {
    await t.test('clear and restore the second line via ' + action, async () => {
      await change(subtitle, '', action);
      assert.equal(await content(subtitle), '');
      assert.deepEqual(await run('Archify.directEdit.patch().nodes.api'), { dx: 0, dy: 0, sublabel: '' });
      const centered = await point(title);
      assert.ok(centered.y > originalTitle.y && Math.abs(centered.y - (await point(box)).y) < 1);
      await download('svg');
      const exported = await run(`(() => {
        const doc = new DOMParser().parseFromString(body, 'image/svg+xml');
        const label = doc.querySelector('${title}');
        const scale = document.querySelector('.diagram-container > svg').getScreenCTM().d;
        return { subtitle: doc.querySelector('${subtitle}').textContent,
          shift: label.transform.baseVal.consolidate().matrix.f * scale };
      })()`);
      assert.equal(exported.subtitle, '');
      assert.ok(Math.abs(exported.shift - (centered.y - originalTitle.y)) < 0.1);
      await change(title, '');
      assert.equal(await content(title), 'API Server');
      if (action === 'Enter') {
        await click('#edit-undo');
      } else {
        await change(await point(box, 0.8), 'New subtitle');
        assert.equal(await content(subtitle), 'New subtitle');
        assert.deepEqual(await point(title), originalTitle);
        await click('#edit-undo');
        assert.deepEqual(await point(title), centered);
        await click('#edit-reset');
      }
      assert.equal(await content(subtitle), 'FastAPI :8000');
      assert.deepEqual(await point(title), originalTitle);
      assert.deepEqual(await download('svg'), originalSvg);
    });
  }
  await t.test('clear and re-edit an edge label and its pill', async () => {
    const pill = 'g[data-edge-id="api-sql"] rect';
    const visible = () => run(`document.querySelector('${pill}').checkVisibility({
      visibilityProperty: true, opacityProperty: true
    })`);
    await change(sql, '');
    assert.equal(await content(sql), '');
    assert.deepEqual(await run('Archify.directEdit.patch().edges["api-sql"]'), { label: '' });
    assert.equal(await visible(), false);
    await click('#edit-undo');
    assert.equal(await visible(), true);
    await click('#edit-redo');
    await change(pill, 'Query');
    assert.equal(await content(sql), 'Query');
    assert.equal(await visible(), true);
    await click('#edit-undo');
    await click('#edit-reset');
    assert.deepEqual(await download('svg'), originalSvg);
  });
  await run('Archify.view.zoomIn(); Archify.layoutStability.whenStable()');
  const camera = await run('Archify.view.state()');
  assert.ok(camera.scale > 1);
  const before = await point(title);
  await mouse('mousePressed', before);
  const interrupted = { x: before.x - 20, y: before.y + 30 };
  await mouse('mouseMoved', interrupted);
  await key('Escape');
  await mouse('mouseReleased', interrupted);
  assert.deepEqual(await mode(), [true, true, false]);
  assert.deepEqual(await run('Archify.directEdit.patch()'), empty, 'a cancelled drag has no history');
  assert.equal(await run("document.getElementById('edit-undo').disabled"), true);
  const geometry = await run(`(() => {
    const card = document.querySelector('${api} > rect.c-backend');
    const path = document.querySelector('path[data-edge-id="api-sql"]');
    return { x: Number(card.getAttribute('x')), y: Number(card.getAttribute('y')), d: path.getAttribute('d'),
      start: Number(path.getPointAtLength(0).x), end: Number(path.getPointAtLength(path.getTotalLength()).x) };
  })()`);
  await drag(16, -8);
  const moved = await point(title);
  const scale = await run("document.querySelector('.diagram-container > svg').getScreenCTM().a");
  assert.ok(Math.abs(moved.x - before.x - 16 * scale) < 0.1 && Math.abs(moved.y - before.y + 8 * scale) < 0.1);
  assert.deepEqual(await run('Archify.view.state()'), camera, 'drag does not pan the zoomed camera');
  assert.deepEqual(await run('[Archify.focus.active(), Archify.intentTrace.active()]'), [null, null]);
  await run("document.getElementById('edit-done').focus()");
  await key('Home');
  assert.equal(await focused(), 'edit-undo', 'the edit bar shares dock keyboard navigation');
  await key('z', control);
  assert.deepEqual(await run('Archify.directEdit.patch()'), empty, 'one undo reverts the entire drag');
  assert.equal(await focused(), 'edit-redo', 'focus stays on an enabled history control');
  await key('Z', control | shift);
  assert.equal(await focused(), 'edit-undo');
  await change(title, 'API & <v2>');
  await change(subtitle, 'discard this', 'Escape');
  assert.deepEqual(await mode(), [true, true, false], 'Escape in the field cancels only the draft');
  assert.equal(await run(`document.querySelector('${subtitle}').textContent`), 'FastAPI :8000');
  await change(subtitle, 'FastAPI :9000', 'blur');
  await key('z', meta);
  assert.equal(await run(`document.querySelector('${subtitle}').textContent`), 'FastAPI :8000');
  await key('Z', meta | shift);
  const initialWidth = await run(`document.querySelector('${cache}').getComputedTextLength()`);
  await change(cache, 'GET');
  assert.ok(await run(`document.querySelector('${cache}').getComputedTextLength()`) < initialWidth);
  await click(cache);
  await click('#edit-label');
  await send('Input.insertText', { text: 'cache lookup' });
  await key('Enter');
  await click(sql);
  await click('#edit-visibility');
  const opacity = () => run(`getComputedStyle(document.querySelector('${sql}')).opacity`);
  assert.equal(await opacity(), '0');
  await click('#edit-undo');
  assert.equal(await opacity(), '1');
  await click('#edit-redo');
  assert.equal(await opacity(), '0');
  await click('#edit-patch');
  const patch = await download();
  assert.match(patch.name, /\.json$/);
  assert.equal(patch.type, 'application/json');
  assert.deepEqual(await run('JSON.parse(body)'), {
    ...empty, nodes: { api: { dx: 16, dy: -8, label: 'API & <v2>', sublabel: 'FastAPI :9000' } },
    edges: { 'cache-read-through': { label: 'cache lookup' }, 'api-sql': { hidden: true } },
  });
  await click('#edit-patch');
  assert.deepEqual(await download(), patch);
  await download('svg');
  assert.deepEqual(await run(`(() => {
    const doc = new DOMParser().parseFromString(body, 'image/svg+xml');
    const matrix = doc.querySelector('${api}').transform.baseVal.consolidate().matrix;
    const path = doc.querySelector('path[data-edge-id="api-sql"]');
    return [matrix.e, matrix.f, doc.querySelector('${title}').textContent, doc.querySelector('${subtitle}').textContent,
      doc.querySelector('${cache}').textContent, doc.querySelector('${sql}').style.opacity, path.getPointAtLength(0).x,
      path.getPointAtLength(path.getTotalLength()).x, /direct-edit|data-edit-|relationship-hit-overlay/.test(body)];
  })()`), [16, -8, 'API & <v2>', 'FastAPI :9000', 'cache lookup', '0', geometry.start + 16, geometry.end, false]);
  await key('Escape');
  assert.deepEqual(await mode(), [false, false, false]);
  assert.equal(await focused(), 'btn-direct-edit');
  await download('excalidraw');
  assert.deepEqual(await run(`(() => {
    const elements = JSON.parse(body).elements;
    const card = elements.find(el => el.id === 'node-api');
    const arrow = elements.find(el => el.id === 'edge-api-sql');
    const text = id => elements.find(el => el.containerId === id)?.originalText;
    return [card.x, card.y, text(card.id), text('edge-cache-read-through'), arrow.x,
      arrow.x + arrow.points.at(-1)[0], arrow.boundElements, !!text(arrow.id)];
  })()`), [geometry.x + 16, geometry.y - 8, 'API & <v2>\nFastAPI :9000', 'cache lookup',
    geometry.start + 16, geometry.end, [], false]);
  assert.notDeepEqual(await download('png'), originalPng, 'raster follows the edited diagram after Done');

  await key('E', shift);
  assert.deepEqual(await mode(), [true, true, false]);
  await run("Archify.preset.apply('sketch'); Archify.layoutStability.whenStable()");
  const art = api + ' > g[data-sketch-art]';
  const originalArt = await point(art);
  await drag(10, 10, shift);
  const movedArt = await point(art);
  assert.ok(Math.abs(movedArt.x - originalArt.x - 8 * scale) < 0.1);
  assert.ok(Math.abs(movedArt.y - originalArt.y - 8 * scale) < 0.1);
  assert.deepEqual(await run('Archify.directEdit.patch().nodes.api'), { dx: 24, dy: 0, label: 'API & <v2>', sublabel: 'FastAPI :9000' });
  await run(`document.querySelector('g[data-node-id="db"]').focus()`);
  await key('ArrowRight', shift);
  assert.deepEqual(await run(`(() => {
    const path = document.querySelector('path[data-edge-id="api-sql"]');
    return [path.getPointAtLength(0).x, path.getPointAtLength(path.getTotalLength()).x];
  })()`), [geometry.start + 24, geometry.end + 8], 'sketched route follows both edited endpoints');
  await run("Archify.preset.apply('classic')");
  await click('#edit-reset');
  assert.equal(await focused(), 'edit-done', 'Reset keeps keyboard focus in the bar');
  assert.deepEqual(await run('Archify.directEdit.patch()'), empty);
  assert.equal(await run(`document.querySelector('${api}').hasAttribute('transform')`), false);
  assert.equal(await run(`document.querySelector('path[data-edge-id="api-sql"]').getAttribute('d')`), geometry.d);
  assert.deepEqual(await download('svg'), originalSvg, 'Reset restores all canonical bytes');
  assert.deepEqual(await download('excalidraw'), originalScene);
  assert.deepEqual(await download('png'), originalPng);
  await click('#edit-done');
  assert.deepEqual(await mode(), [false, false, false]);
  assert.equal(await focused(), 'btn-direct-edit');
  await click(title);
  assert.equal(await run('Archify.focus.active()'), 'api', 'ordinary click-to-focus resumes');
  assert.deepEqual(await run('errors'), []);

  await open();
  await key('E', shift);
  await drag(500, 400);
  await run(`document.querySelector('${api}').focus()`);
  const atEdge = await run('Archify.directEdit.patch().nodes.api');
  await key('ArrowRight', shift);
  await key('ArrowDown');
  assert.deepEqual(await run('Archify.directEdit.patch().nodes.api'), atEdge);
  await key('Escape');
  await download('svg');
  const card = await run(`(() => {
    const doc = new DOMParser().parseFromString(body, 'image/svg+xml');
    const rect = doc.querySelector('${api} > rect.c-backend');
    const matrix = rect.parentNode.transform.baseVal.consolidate().matrix;
    const vb = doc.documentElement.viewBox.baseVal;
    const x = rect.x.baseVal.value + matrix.e, y = rect.y.baseVal.value + matrix.f;
    const width = rect.width.baseVal.value, height = rect.height.baseVal.value;
    return { x, y, width, height, right: vb.width - x - width, bottom: vb.height - y - height };
  })()`);
  assert.ok(card.right > 0 && card.right < 10 && card.bottom > 0 && card.bottom < 10);
  await download('png');
  // The figure adds equal side and bottom padding around the diagram.
  assert.equal(await run(`(async () => {
    const image = await createImageBitmap(png);
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const scale = 4;
    const padding = (image.width - document.querySelector('.diagram-container svg').viewBox.baseVal.width * scale) / 2;
    const x = image.width - padding - ${card.right} * scale;
    const y = image.height - padding - ${card.bottom} * scale;
    const pixel = (x, y) => ctx.getImageData(x, y, 1, 1).data;
    const stroke = (x, y, dx, dy) => {
      const inside = pixel(x - dx, y - dy);
      return pixel(x, y).some((channel, i) => Math.abs(channel - inside[i]) > 40);
    };
    return stroke(x, y - 16 * scale, 3 * scale, 0) && stroke(x - 16 * scale, y, 0, 3 * scale);
  })()`), true, 'right and bottom card strokes survive rasterization');

  await run('Archify.view.zoomIn(); Archify.radar.open(); Archify.layoutStability.whenStable()');
  const radar = await run(`DOMRect.fromRect(document.querySelector('[data-radar-node-id="api"]').getBBox()).toJSON()`);
  assert.ok(Math.abs(radar.x - card.x) < 1 && Math.abs(radar.y - card.y) < 1);
  await run("Archify.radar.close(); Archify.view.reveal(['api'], { instant: true }); Archify.layoutStability.whenStable()");
  const viewport = await run('Archify.view.logicalViewport()');
  assert.ok(viewport.scale > 1 && viewport.x + viewport.width >= card.x + card.width &&
    viewport.y + viewport.height >= card.y + card.height, 'camera reveals the moved card');

  for (const [kind, fixture, id] of [
    ['sequence', 'cache-miss-request', 'api'],
    ['timeline', 'payment-incident', 'deploy'],
    ['waterfall', 'checkout-request', 'request'],
    ['tree', 'payment-platform', 'platform'],
  ]) {
    const artifact = path.join(tmp, 'direct-edit-' + kind + '.html');
    await renderFixture(kind, path.join(skillRoot, 'examples', fixture + '.' + kind + '.json'), artifact);
    await open('', artifact);
    await key('E', shift);
    const group = `g[data-node-id="${id}"]`;
    const label = group + ' > text[data-node-label]';
    const start = await point(label);
    await drag(16, 8, 0, label);
    if (kind === 'tree') {
      const moved = await point(label);
      const scale = await run("document.querySelector('.diagram-container svg').getScreenCTM().a");
      assert.ok(Math.abs(moved.x - start.x - 16 * scale) < 0.1 && Math.abs(moved.y - start.y - 8 * scale) < 0.1);
      assert.equal(await run(`(() => {
        const disc = document.querySelector('[data-tree-toggle="platform"] .tree-toggle-disc');
        const center = new DOMPoint(disc.cx.baseVal.value, disc.cy.baseVal.value).matrixTransform(disc.getCTM());
        const edge = document.querySelector('path[data-edge-from="platform"]');
        const tip = edge.getPointAtLength(0).matrixTransform(edge.getCTM());
        const node = document.querySelector('${group}');
        const anchor = new DOMPoint(disc.cx.baseVal.value, disc.cy.baseVal.value).matrixTransform(node.getCTM());
        return Math.hypot(center.x - tip.x, center.y - tip.y) < 0.1 &&
          Math.hypot(center.x - anchor.x, center.y - anchor.y) < 0.1;
      })()`), true, 'branch control stays on the moved connector');
      await click('#edit-reset');
      assert.equal(await run(`document.querySelector('[data-tree-toggle="platform"]').hasAttribute('transform')`), false);
    } else {
      await run(`document.querySelector('${group}').focus()`);
      await key('ArrowRight');
      assert.deepEqual(await point(label), start, kind + ' stays aligned with its fixed geometry');
      assert.deepEqual(await run('Archify.directEdit.patch().nodes'), {});
      await change(label, 'Gateway');
      assert.equal(await run(`document.querySelector('${label}').textContent`), 'Gateway');
    }
    if (kind === 'sequence') {
      async function search(query) {
        await run('Archify.finder.open(); new Promise(requestAnimationFrame)');
        assert.equal(await focused(), 'node-finder-input');
        await send('Input.insertText', { text: query });
        const result = await run(`document.querySelector('.node-finder-result[data-node-id="api"] strong')?.textContent ?? null`);
        await key('Escape');
        return result;
      }
      await key('Escape');
      assert.equal(await search('Gateway'), 'Gateway');
      await key('E', shift);
      await key('z', control);
      await key('Escape');
      assert.equal(await search('Gateway'), null);
      assert.equal(await search('API'), 'API');
      await key('E', shift);
      await key('Z', control | shift);
      await change(subtitle, 'Ingress');
      await key('Escape');
      assert.equal(await search('Ingress'), 'Gateway');
      assert.equal(await search('request handler'), null);
      await key('E', shift);
      await change('g[data-edge-id="open-page"] text', 'Start');
      assert.equal(await run("Archify.directEdit.patch().edges['open-page'].label"), 'Start');
      await click('#edit-reset');
      await key('Escape');
      assert.equal(await search('Gateway'), null);
    }
    assert.deepEqual(await run('errors'), []);
  }

  // Extra dock width can keep the entire toolbar below the fold when a tall
  // workflow only has a narrow gap available for the lifted controls.
  const tall = path.join(tmp, 'direct-edit-tall.html');
  await renderFixture('workflow', path.join(skillRoot, 'examples/release-delivery.workflow.json'), tall);
  await open('', tall);
  await click('#btn-direct-edit');
  assert.deepEqual(await mode(), [true, true, false], 'Edit remains reachable before scrolling');
  await run('Archify.layoutStability.whenStable()');
  await click('#edit-done');
  assert.deepEqual(await mode(), [false, false, false], 'edit bar fits the same clearance');
  assert.deepEqual(await run('errors'), []);

  // Touch scrolling can cancel a captured pointer starting on the actual
  // text, even when the parent SVG group opts out of touch gestures.
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await open();
  await key('E', shift);
  await run('Archify.layoutStability.whenStable()');
  const users = 'g[data-node-id="users"] > text[data-node-label]';
  const start = await point(users);
  const touch = (type, points) => send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [start]);
  await touch('touchMove', [{ x: start.x + 12, y: start.y + 16 }]);
  await touch('touchMove', [{ x: start.x + 24, y: start.y + 32 }]);
  await touch('touchEnd', []);
  const end = await point(users);
  assert.ok(Math.abs(end.x - start.x - 24) < 0.1 && Math.abs(end.y - start.y - 32) < 0.1);
  assert.equal(await run("document.querySelector('.diagram-container').scrollLeft"), 0);
  assert.deepEqual(await run('errors'), []);

  await open('', path.join(tmp, 'direct-edit-sequence.html'));
  await key('E', shift);
  await run('Archify.layoutStability.whenStable()');
  const participant = await point('g[data-node-id="web"] > text[data-node-label]');
  assert.equal(await run(`document.elementFromPoint(${participant.x}, ${participant.y})
    ?.closest('g[data-node-id]')?.dataset.nodeId`), 'web');
  await touch('touchStart', [participant]);
  for (const dx of [20, 40, 60]) await touch('touchMove', [{ x: participant.x - dx, y: participant.y }]);
  await touch('touchEnd', []);
  assert.ok(await run("document.querySelector('.diagram-container').scrollLeft") > 0, 'sequence participant allows native scrolling');
});
