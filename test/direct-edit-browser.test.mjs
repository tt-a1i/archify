import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findChrome } from '../archify/bin/visual-check.mjs';
import { renderFixture, skillRoot, tmp } from './helpers/cli.mjs';
import { desktopBrowser } from './helpers/desktop-browser.mjs';

const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;
const alt = 1, control = 2, meta = 4, shift = 8;

test('offline direct editing keeps the camera, history, patch and exports in sync', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to exercise direct editing in Chrome.',
}, async t => {
  const file = path.join(tmp, 'direct-edit.html');
  await renderFixture('architecture', path.join(skillRoot, 'examples/web-app.architecture.json'), file);
  const browser = desktopBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params = {}) => browser.cdp.send(method, params, session);
  async function run(expression, target = session) {
    const result = await browser.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, target);
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result.value;
  }
  // Auto-accept beforeunload prompts during intentional test reloads while recording them.
  let beforeUnloadCount = 0;
  browser.cdp.subscribe((message) => {
    if (message.method !== 'Page.javascriptDialogOpening' || message.sessionId !== session) return;
    if (message.params?.type === 'beforeunload') beforeUnloadCount += 1;
    browser.cdp.send('Page.handleJavaScriptDialog', { accept: true }, session).catch(() => {});
  });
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
  async function click(selector, count = 1, modifiers = 0) {
    const where = typeof selector === 'string' ? await point(selector) : selector;
    for (let i = 1; i <= count; i++) {
      await mouse('mousePressed', where, i, modifiers);
      await mouse('mouseReleased', where, i, modifiers);
    }
  }
  const api = 'g[data-node-id="api"]';
  const title = api + ' > text[data-node-label]';
  const subtitle = api + ' > text.t-muted';
  const sql = 'g[data-edge-id="api-sql"] text';
  const cache = 'g[data-edge-id="cache-read-through"] text';
  const db = 'g[data-node-id="db"] > text[data-node-label]';
  const edits = () => run('Archify.directEdit.patch()');
  const screenPoint = (x, y) => run(`(() => {
    const p = new DOMPoint(${x}, ${y}).matrixTransform(document.querySelector('.diagram-container > svg').getScreenCTM());
    return { x: p.x, y: p.y };
  })()`);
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
    addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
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

  await t.test('pathless edge parts cannot open an editor or leave a broken selection', async () => {
    await open();
    const state = await run(`(() => {
      const svg = document.querySelector('.diagram-container > svg');
      svg.insertAdjacentHTML('beforeend',
        '<g data-edge-id="orphan" data-edge-from="api" data-edge-to="db" tabindex="0"><rect width="10" height="10"/></g>' +
        '<g data-edge-id="plate" data-edge-from="api" data-edge-to="db"><text>Detached label</text></g>');
      Archify.directEdit.enter();
      const orphan = svg.querySelector('[data-edge-id="orphan"]');
      orphan.focus();
      orphan.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true }));
      orphan.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      svg.querySelector('[data-edge-id="plate"] text').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      return [errors, document.getElementById('direct-edit-input').hidden, document.getElementById('direct-edit-edge').hidden];
    })()`);
    assert.deepEqual(state, [[], true, true]);
    await click(sql);
    assert.equal(await run("document.getElementById('direct-edit-edge').hidden"), false);
    assert.deepEqual(await edits(), empty);
  });

  await t.test('missing screen matrices leave dragging inert and text editing usable', async () => {
    await open();
    const route = 'path[data-edge-id="cdn-to-lb"]';
    await run(`document.querySelector('${route}').removeAttribute('data-composition-points');
      document.querySelector('${route}').getScreenCTM = () => null;
      Archify.directEdit.enter();
      document.querySelector('.diagram-container > svg').getScreenCTM = () => null;
      document.querySelector('${title}').getScreenCTM = () => null;`);
    const start = await point(title);
    await mouse('mousePressed', start);
    await mouse('mouseMoved', { ...start, x: start.x + 20 });
    await mouse('mouseReleased', { ...start, x: start.x + 20 });
    assert.deepEqual(await edits(), empty);
    await run("delete document.querySelector('.diagram-container > svg').getScreenCTM");
    await change(title, 'New API');
    assert.equal((await edits()).nodes.api.label, 'New API');
    // A real path can still supply a label anchor without a points attribute.
    await run(`document.querySelector('${route}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    assert.equal(await focused(), 'direct-edit-input');
    await send('Input.insertText', { text: 'TLS' });
    await key('Enter');
    assert.equal((await edits()).edges['cdn-to-lb'].label, 'TLS');
    await run('Archify.directEdit.reset()');
    assert.deepEqual(await run('errors'), []);
  });

  await t.test('clearing a sublabel tolerates an empty sigil or an icon without a transform', async () => {
    await open();
    const { shifted, ...result } = await run(`(() => {
      const tile = document.querySelector('#node-users [data-sigil-anchor]');
      const icon = tile.firstElementChild;
      icon.removeAttribute('transform');
      document.querySelector('#node-auth').insertAdjacentHTML('beforeend', '<g data-sigil-anchor=""></g>');
      const edit = Archify.directEdit;
      edit.enter();
      const applied = edit.applyPatch({ ...edit.patch(), nodes: { users: { sublabel: '' }, auth: { sublabel: '' } } });
      const shifted = icon.getAttribute('transform');
      edit.undo();
      return { applied, shifted, restored: icon.getAttribute('transform'), patch: edit.patch(), errors };
    })()`);
    assert.match(shifted, /^translate\(0 -?[\d.]+\)$/);
    assert.deepEqual(result, { applied: true, restored: null, patch: empty, errors: [] });
  });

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
  const expectedShortcut = process.platform === 'darwin' ? '⌘S' : 'Ctrl+S';
  assert.deepEqual(await run(`({
    noLensButton: !document.getElementById('btn-semantic-lens'),
    noLensPanel: !document.getElementById('semantic-lens'),
    noPatchButtons: ['#edit-copy', '#edit-patch', '#edit-import', '#edit-files', '#edit-file', '#direct-edit-files']
      .every(sel => !document.querySelector(sel)),
    savePresent: Boolean(document.getElementById('edit-save')),
    saveDisabled: document.getElementById('edit-save').disabled,
    saveTitleHasShortcut: document.getElementById('edit-save').title.includes(${JSON.stringify(process.platform === 'darwin' ? '⌘S' : 'Ctrl+S')}),
    hintVisible: !document.getElementById('direct-edit-hint').hidden,
    hintText: document.getElementById('direct-edit-hint').textContent,
  })`), {
    noLensButton: true,
    noLensPanel: true,
    noPatchButtons: true,
    savePresent: true,
    saveDisabled: true,
    saveTitleHasShortcut: true,
    hintVisible: true,
    hintText: 'Drag cards to move · Double-click to edit text · Click to recolor · ' + expectedShortcut + ' to save',
  });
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
  await t.test('smart guides use screen pixels, Alt releases the snap, and Space pans over nodes', async () => {
    await run('Archify.view.zoomIn(); Archify.layoutStability.whenStable()');
    const scale = await run("document.querySelector('.diagram-container > svg').getScreenCTM().a");
    const start = await point(title);
    const near = { x: start.x + 20 * scale, y: start.y + 2 * scale };
    const preview = async modifiers => {
      await mouse('mouseMoved', near, 1, modifiers);
      await run('new Promise(requestAnimationFrame)');
      return run(`[Archify.directEdit.patch().nodes.api,
        Array.from(document.querySelectorAll('[data-edit-guide]')).some(line =>
          line.getBoundingClientRect().width > 100 && getComputedStyle(line).stroke !== 'none')]`);
    };
    await mouse('mousePressed', start);
    assert.deepEqual(await preview(0), [{ dx: 20, dy: 0 }, true]);
    await download('svg');
    assert.equal(await run('/data-edit-|direct-edit/.test(body)'), false, 'no live guides in a download');
    assert.deepEqual(await preview(alt), [{ dx: 20, dy: 2 }, false]);
    assert.deepEqual(await preview(0), [{ dx: 20, dy: 0 }, true]);
    await mouse('mouseReleased', near);
    assert.deepEqual((await edits()).nodes.api, { dx: 20, dy: 0 });
    assert.equal(await run("document.querySelector('[data-edit-guide]') === null"), true);
    await key('z', control);
    assert.deepEqual(await edits(), empty);
    const camera = await run('Archify.view.state()');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space' });
    await drag(-16, 12);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space' });
    assert.notDeepEqual(await run('Archify.view.state()'), camera);
    assert.deepEqual(await edits(), empty);
    assert.equal(await run("document.getElementById('direct-edit-input').hidden"), true);
    await run('Archify.view.reset(); Archify.directEdit.reset(); Archify.layoutStability.whenStable()');
  });
  await t.test('toggle and marquee selection share rigid group movement and atomic alignment history', async () => {
    const moved = (dx, dy) => ({ api: { dx, dy }, db: { dx, dy } });
    await click(title);
    await click(db, 1, shift);
    await click(title, 1, shift);
    await key('ArrowRight');
    assert.deepEqual((await edits()).nodes, { db: { dx: 1, dy: 0 } });
    await click(title, 1, shift);
    await key('ArrowDown', shift);
    assert.deepEqual((await edits()).nodes, { api: { dx: 0, dy: 8 }, db: { dx: 1, dy: 8 } });
    await key('z', control);
    assert.deepEqual((await edits()).nodes, { db: { dx: 1, dy: 0 } });
    await key('z', control);
    const midpoint = await point(sql);
    const scale = await run("document.querySelector('.diagram-container > svg').getScreenCTM().a");
    await drag(12, -16, alt);
    assert.deepEqual((await edits()).nodes, moved(12, -16));
    const after = await point(sql);
    assert.ok(Math.abs(after.x - midpoint.x - 12 * scale) < 0.1 && Math.abs(after.y - midpoint.y + 16 * scale) < 0.1);
    await key('z', control);
    assert.deepEqual(await edits(), empty);
    await click(await screenPoint(200, 180));
    const end = await screenPoint(1020, 376);
    await mouse('mousePressed', await screenPoint(658, 292), 1, shift);
    await mouse('mouseMoved', end, 1, shift);
    await mouse('mouseReleased', end, 1, shift);
    await key('ArrowUp');
    assert.deepEqual((await edits()).nodes, moved(0, -1));
    await click('g[data-node-id="queue"] > text[data-node-label]', 1, shift);
    await click('[data-align="center-y"]');
    const centers = await Promise.all(['api', 'db', 'queue'].map(id => point('g[data-node-id="' + id + '"] > rect.c-mask')));
    assert.ok(centers.every(p => Math.abs(p.y - centers[0].y) < 0.1));
    await key('z', control);
    assert.deepEqual((await edits()).nodes, moved(0, -1), 'one undo restores all three positions');
    await click('#edit-reset');
    const row = ['users', 'cdn', 'db'];
    for (const id of row) await click('g[data-node-id="' + id + '"] > text[data-node-label]', 1, shift);
    await click('[data-align="distribute-x"]');
    const gaps = await run(`(() => {
      const boxes = ${JSON.stringify(row)}.map(id => document.getElementById('node-' + id).getBoundingClientRect());
      return [boxes[1].left - boxes[0].right, boxes[2].left - boxes[1].right];
    })()`);
    assert.ok(Math.abs(gaps[0] - gaps[1]) < 0.1, 'unequal widths get equal free space');
    assert.deepEqual(Object.keys((await edits()).nodes), ['cdn']);
    await key('z', control);
    assert.deepEqual(await edits(), empty);
    assert.deepEqual(await download('svg'), originalSvg);
  });
  await t.test('inline fields, local paint and frame titles survive file roundtrip and all three exports', async () => {
    const frame = 'g[data-composition-frame-id="0"] > text';
    await click(title);
    assert.equal(await run("document.getElementById('edit-reset-node').disabled"), true);
    await click('#edit-text');
    await send('Input.insertText', { text: 'Gateway <v2>' });
    await key('Tab');
    assert.equal(await content(title), 'Gateway <v2>');
    assert.equal(await run('document.activeElement.value'), 'FastAPI :8000');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', commands: ['deleteBackward'] });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace' });
    await key('Tab', shift);
    assert.equal(await content(subtitle), '');
    assert.equal(await run('document.activeElement.value'), 'Gateway <v2>');
    await key('Enter');
    await click('#edit-tone');
    await click('#edit-swatches [data-tone="security"]');
    await click('#edit-reset-node');
    assert.deepEqual(await edits(), empty);
    await key('z', meta);
    await click(db, 1, shift);
    await key('ArrowRight', shift);
    await change(frame, 'Production');
    assert.equal(await run(`document.querySelector('${api}').dataset.nodeContext`), 'Production › sg-api :443/:8000');
    assert.equal(await run(`document.querySelector('[data-outline-node="api"]').style.getPropertyValue('--outline-tone')`),
      'var(--security-stroke)');
    await click(await screenPoint(848, 330));
    await click('#edit-style');
    await click('#edit-reset-edge');
    assert.deepEqual((await edits()).edges, {});
    await key('z', meta);
    await click(cache);
    await click('#edit-visibility');
    const expected = {
      ...empty,
      nodes: { api: { dx: 8, dy: 0, label: 'Gateway <v2>', sublabel: '', tone: 'security' }, db: { dx: 8, dy: 0 } },
      edges: { 'api-sql': { dashed: true }, 'cache-read-through': { hidden: true } },
      groups: { 0: { label: 'Production' } },
    };
    assert.deepEqual(await edits(), expected);
    const svg = await download('svg');
    assert.deepEqual(await run(`(() => {
      const doc = new DOMParser().parseFromString(body, 'image/svg+xml');
      const arrow = doc.querySelector('path[data-edge-id="api-sql"]');
      return [doc.querySelector('${title}').textContent, doc.querySelector('${subtitle}').textContent,
        doc.querySelector('${api} > rect.c-security') !== null, arrow.style.strokeDasharray !== 'none' && !!arrow.style.strokeDasharray,
        doc.querySelector('${frame}').textContent, doc.querySelector('rect[data-composition-frame-id="0"]').dataset.compositionFrameLabel,
        arrow.getPointAtLength(0).x, arrow.getPointAtLength(arrow.getTotalLength()).x, /data-edit-|direct-edit/.test(body)];
    })()`), ['Gateway <v2>', '', true, true, 'Production', 'Production', 808, 888, false]);
    const scene = await download('excalidraw');
    assert.deepEqual(await run(`(() => {
      const elements = JSON.parse(body).elements;
      const arrow = elements.find(el => el.id === 'edge-api-sql');
      return [elements.find(el => el.id === 'node-api').strokeColor === getComputedStyle(document.documentElement).getPropertyValue('--security-stroke').trim(),
        elements.find(el => el.containerId === 'node-api').originalText, arrow.strokeStyle, arrow.x, arrow.x + arrow.points.at(-1)[0],
        elements.some(el => el.originalText === 'Production'), elements.some(el => el.containerId === 'edge-cache-read-through')];
    })()`), [true, 'Gateway <v2>', 'dashed', 808, 888, true, false]);
    const raster = await download('png');
    assert.deepEqual(await run(`(async () => {
      const image = await createImageBitmap(png);
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
      ctx.drawImage(image, 0, 0);
      const vb = document.querySelector('.diagram-container svg').viewBox.baseVal;
      const pad = (image.width - 4 * vb.width) / 2;
      const sample = (x, y) => ctx.getImageData(pad + x * 4, image.height - pad - (vb.height - y) * 4, 1, 1).data;
      const [r,g] = sample(705, 300);
      const ink = Array.from({length:40}, (_, i) => sample(820+i, 330)[0] < 180);
      return [r > g + 70, ink.some(Boolean), ink.includes(false)];
    })()`), [true, true, true], 'security-colored stroke and separated dash segments are in the PNG');

    // Direct Save Tier 2 (File System Access API): first save prompts, remembers handle,
    // second ⌘S overwrites directly, AbortError cancels silently, and saved HTML reopens cleanly.
    assert.deepEqual(await run(`({
      dirty: Archify.directEdit.isDirty(),
      saveDisabled: document.getElementById('edit-save').disabled,
      saveDirtyAttr: document.getElementById('edit-save').dataset.dirty,
      doneSecondary: document.getElementById('edit-done').dataset.secondary,
    })`), { dirty: true, saveDisabled: false, saveDirtyAttr: 'true', doneSecondary: 'true' });
    await run(`(() => {
      window.pickerCalls = [];
      window.writtenHtml = [];
      window.abortNextPicker = true;
      window.showSaveFilePicker = async (opts) => {
        window.pickerCalls.push(opts);
        if (window.abortNextPicker) {
          window.abortNextPicker = false;
          throw new DOMException('User cancelled', 'AbortError');
        }
        return {
          name: 'direct-edit.html',
          async createWritable() {
            let buf = '';
            return {
              async write(chunk) { buf += chunk; },
              async close() { window.writtenHtml.push(buf); },
            };
          },
        };
      };
    })()`);
    await click('#edit-save');
    assert.equal(await run('Archify.directEdit.isDirty()'), true, 'cancelled picker keeps dirty state');
    assert.equal(await run('writtenHtml.length'), 0);
    await key('s', meta);
    await run(`new Promise((resolve, reject) => {
      const start = performance.now();
      (function poll() {
        if (!Archify.directEdit.isDirty() && window.writtenHtml.length === 1) return resolve();
        if (performance.now() - start > 4000) return reject(Error('Save timed out'));
        requestAnimationFrame(poll);
      })();
    })`);
    const firstSave = await run(`({
      pickerCount: pickerCalls.length,
      suggestedName: pickerCalls[1]?.suggestedName,
      dirty: Archify.directEdit.isDirty(),
      saveDisabled: document.getElementById('edit-save').disabled,
      status: document.getElementById('direct-edit-status').textContent,
      draftCount: Object.keys(localStorage).filter(k => k.startsWith('archify:direct-edit:')).length,
    })`);
    assert.equal(firstSave.pickerCount, 2);
    assert.equal(firstSave.suggestedName, 'direct-edit.html');
    assert.equal(firstSave.dirty, false);
    assert.equal(firstSave.saveDisabled, true);
    assert.match(firstSave.status, /Saved to direct-edit\.html/);
    assert.equal(firstSave.draftCount, 0, 'saving clears localStorage draft');

    // Second edit + ⌘S reuses remembered handle with zero picker prompt.
    await click(title);
    await key('ArrowDown');
    assert.equal(await run('Archify.directEdit.isDirty()'), true);
    await key('s', control);
    await run(`new Promise((resolve, reject) => {
      const start = performance.now();
      (function poll() {
        if (!Archify.directEdit.isDirty() && window.writtenHtml.length === 2) return resolve();
        if (performance.now() - start > 4000) return reject(Error('Second save timed out'));
        requestAnimationFrame(poll);
      })();
    })`);
    assert.equal(await run('pickerCalls.length'), 2, 'second save reuses file handle without prompting');
    assert.match(await run("document.getElementById('direct-edit-status').textContent"), /Updated direct-edit\.html/);

    // Verify saved HTML is pristine and reopens in Chrome with edits baked and full interactivity intact.
    const savedHtml = await run('writtenHtml[1]');
    assert.ok(savedHtml.startsWith('<!DOCTYPE html>\n'), 'saved HTML starts with doctype');
    const savedDom = await run(`(() => {
      const doc = new DOMParser().parseFromString(writtenHtml[1], 'text/html');
      const root = doc.documentElement;
      const svg = doc.querySelector('.diagram-container > svg');
      return {
        rootDirtyAttrs: ['data-direct-edit', 'data-edit-pan', 'data-present', 'data-reader-layout', 'data-ambient-motion', 'style']
          .filter(a => root.hasAttribute(a)),
        transientCount: svg.querySelectorAll('[data-edit-overlay], [data-archify-suppressed-title], [data-archify-title-holder], [data-legend-bridge-runtime], [data-ambient-flow-overlay], [data-relationship-hit-overlay]').length,
        apiTitle: svg.querySelector('g[data-node-id="api"] > title')?.textContent || null,
        barHidden: doc.getElementById('direct-edit-bar').hidden,
        saveDisabled: doc.getElementById('edit-save').disabled,
      };
    })()`);
    assert.deepEqual(savedDom.rootDirtyAttrs, [], 'saved <html> has no runtime attributes');
    assert.equal(savedDom.transientCount, 0, 'saved <svg> has zero transient overlays or suppressed titles');
    assert.match(savedDom.apiTitle || '', /^Gateway <v2>/, 'restored node <title> reflects edited label');
    assert.equal(savedDom.barHidden, true);
    assert.equal(savedDom.saveDisabled, true);
    const savedFile = path.join(tmp, 'saved-roundtrip.html');
    fs.writeFileSync(savedFile, savedHtml);
    await open('', savedFile);
    const reopened = await run(`({
      label: document.querySelector('${title}').textContent,
      subtitle: document.querySelector('${subtitle}').textContent,
      toneSecurity: Boolean(document.querySelector('${api} > rect.c-security')),
      frame: document.querySelector('${frame}').textContent,
      dashed: getComputedStyle(document.querySelector('path[data-edge-id="api-sql"]')).strokeDasharray !== 'none',
      transform: document.querySelector('${api}').getAttribute('transform'),
      suppressedTitle: Archify.hoverTooltips.titleText(document.querySelector('${api}')),
      directEditReady: !document.getElementById('btn-direct-edit').hidden,
      errors,
    })`);
    assert.equal(reopened.label, 'Gateway <v2>');
    assert.equal(reopened.subtitle, '');
    assert.equal(reopened.toneSecurity, true);
    assert.equal(reopened.frame, 'Production');
    assert.equal(reopened.dashed, true);
    assert.match(reopened.transform || '', /translate\(8,\s*1\)/);
    assert.match(reopened.suppressedTitle || '', /Gateway <v2>/);
    assert.equal(reopened.directEditReady, true);
    assert.deepEqual(reopened.errors, []);

    // Reopened saved HTML: dragging again must compose with the baked edge plate transform instead of jumping back.
    await key('E', shift);
    const savedSqlPlate = await point(sql);
    await drag(12, 8, alt, title);
    const movedSqlPlate = await point(sql);
    const reopenScale = await run("document.querySelector('.diagram-container > svg').getScreenCTM().a");
    assert.ok(movedSqlPlate.x > savedSqlPlate.x + 2 * reopenScale, 'edge plate advances cumulatively from saved position');
    assert.ok(movedSqlPlate.y > savedSqlPlate.y + 1 * reopenScale, 'edge plate keeps cumulative vertical offset');
    assert.match(
      await run(`document.querySelector('g[data-edge-id="api-sql"]').getAttribute('transform') || ''`),
      /translate\([^)]+\)\s+translate\([^)]+\)/,
      'reopened edge plate composes new transform with baked plateTransform',
    );
    // Save failure (non-AbortError) must not throw an unhandled rejection, must keep dirty state, and must notify the user.
    await run(`window.showSaveFilePicker = async () => ({
      name: 'direct-edit.html',
      async createWritable() {
        return {
          async write() { throw new Error('disk full'); },
          async close() {},
        };
      },
    }); void 0`);
    assert.equal(await run('Archify.directEdit.save()'), false);
    assert.equal(await run('Archify.directEdit.isDirty()'), true, 'failed save preserves dirty state');
    assert.match(await run("document.getElementById('direct-edit-status').textContent"), /Save failed/);
    assert.deepEqual(await run('errors'), [], 'failed save produces no unhandled rejection');

    // Concurrent edit while an async save is in flight must stay dirty and keep its draft.
    await run(`window.concurrentWritten = [];
      window.showSaveFilePicker = () => new Promise(resolve => {
        window.resolveConcurrentPicker = () => resolve({
          name: 'concurrent.html',
          async createWritable() {
            return {
              async write(content) { window.concurrentWritten.push(content); },
              async close() {},
            };
          },
        });
      });
      window.concurrentSavePromise = Archify.directEdit.save(); void 0`);
    await click(title);
    await key('ArrowRight');
    await run('(async () => { window.resolveConcurrentPicker(); await window.concurrentSavePromise; })()');
    assert.equal(await run('window.concurrentWritten.length'), 1);
    assert.equal(await run('Archify.directEdit.isDirty()'), true, 'edit made during async save remains dirty');
    assert.equal(await run("document.getElementById('edit-save').disabled"), false, 'save stays enabled for newer edit');

    // Reset after a completed save must stay dirty so the user can save the reset diagram back to disk.
    assert.equal(await run('Archify.directEdit.save()'), true);
    assert.equal(await run('Archify.directEdit.isDirty()'), false);
    assert.equal(await run('window.concurrentWritten.length'), 2);
    await click('#edit-reset');
    assert.equal(await run('Archify.directEdit.isDirty()'), true, 'reset after save marks diagram dirty vs saved file');
    assert.equal(await run("document.getElementById('edit-save').disabled"), false, 'save remains enabled after resetting a saved edit');
    assert.equal(await run('Archify.directEdit.save()'), true, 'reset state can be saved back to disk');
    assert.equal(await run('Archify.directEdit.isDirty()'), false);
    assert.equal(await run('window.concurrentWritten.length'), 3);

    // Tier 3 fallback download when showSaveFilePicker is absent + Done with unsaved edits keeps changes with toast.
    await open();
    await key('E', shift);
    assert.equal(await run(`Archify.directEdit.applyPatch(${JSON.stringify(expected)})`), true);
    await run('delete window.showSaveFilePicker; void 0');
    await click('#edit-save');
    const downloadedHtml = await download();
    assert.equal(downloadedHtml.name, 'direct-edit.html');
    assert.match(downloadedHtml.type, /^text\/html/);
    assert.match(await run('body'), /^<!DOCTYPE html>\n/);
    assert.match(await run("document.getElementById('direct-edit-status').textContent"), /Downloaded updated HTML/);
    assert.equal(await run('Archify.directEdit.isDirty()'), false);

    // Done with unsaved edits keeps edits on page and shows toast without confirm dialog.
    await click(title);
    await key('ArrowRight');
    assert.equal(await run('Archify.directEdit.isDirty()'), true);
    await click('#edit-done');
    assert.deepEqual(await mode(), [false, false, false]);
    assert.equal(await run("document.getElementById('direct-edit-status').hidden"), false);
    assert.match(await run("document.getElementById('direct-edit-status').textContent"), /Kept on this page/);
    assert.equal(await run(`document.querySelector('${title}').textContent`), 'Gateway <v2>');
    await key('E', shift);
    await click('#edit-reset');
    await open();
    await key('E', shift);
    for (const value of [{ ...empty, diagramTitle: 'Unrelated' }, { ...empty, schemaVersion: 2 },
      { ...empty, nodes: { api: { dx: 1000000 } } }, { ...empty, nodes: { api: { tone: 'other' } } },
      { ...empty, nodes: { unknown: { label: 'not here' } } }]) {
      assert.equal(await run(`Archify.directEdit.applyPatch(${JSON.stringify(value)})`), false);
    }
    assert.equal(await run("document.getElementById('edit-undo').disabled"), true);
    assert.equal(await run(`Archify.directEdit.applyPatch(${JSON.stringify(expected)})`), true);
    assert.deepEqual(await edits(), expected);
    assert.deepEqual(await download('svg'), svg);
    assert.deepEqual(await download('excalidraw'), scene);
    assert.deepEqual(await download('png'), raster);
    await key('z', control);
    assert.deepEqual(await edits(), empty, 'one undo reverts the entire applyPatch');
    await key('Z', control | shift);
    const unloadBefore = beforeUnloadCount;
    await open();
    assert.ok(beforeUnloadCount > unloadBefore, 'unsaved edits register beforeunload protection');
    assert.deepEqual(await edits(), empty, 'drafts leave the initial reading view untouched');
    assert.deepEqual(await download('svg'), originalSvg);
    await key('E', shift);
    await click('#edit-restore');
    assert.deepEqual(await edits(), expected);
    await key('z', control);
    assert.deepEqual(await edits(), empty);
    await key('Z', control | shift);
    await click('#edit-reset');
    const unloadAfterReset = beforeUnloadCount;
    await open();
    assert.equal(beforeUnloadCount, unloadAfterReset, 'Reset releases beforeunload protection');
    await key('E', shift);
    assert.equal(await run("document.getElementById('direct-edit-draft').hidden"), true);
    assert.deepEqual(await download('svg'), originalSvg);
    assert.deepEqual(await download('png'), originalPng);
    assert.deepEqual(await download('excalidraw'), originalScene);
    assert.deepEqual(await run('errors'), []);
  });
  await t.test('an unanswered recovery offer survives new work, discarding is explicit and storage is optional', async () => {
    await click(title, 2);
    await send('Input.insertText', { text: 'Last edit before reload' });
    await open();
    await key('E', shift);
    await click(db);
    await key('ArrowUp');
    await open();
    assert.deepEqual(await edits(), empty);
    await key('E', shift);
    await click('#edit-restore');
    assert.deepEqual((await edits()).nodes, {
      api: { dx: 0, dy: 0, label: 'Last edit before reload' }, db: { dx: 0, dy: -1 },
    });
    await key('z', control);
    assert.deepEqual((await edits()).nodes, { db: { dx: 0, dy: -1 } });
    await open();
    await key('E', shift);
    await click('#edit-discard');
    await open();
    await key('E', shift);
    assert.equal(await run("document.getElementById('direct-edit-draft').hidden"), true);
    await key('Escape');
    await run(`Object.defineProperty(window, 'localStorage', {get() {throw new DOMException('Blocked', 'SecurityError')}}); void 0`);
    await key('E', shift);
    await key('?', shift);
    assert.equal(await run("document.getElementById('direct-edit-help').hidden"), false);
    await key('Escape');
    assert.deepEqual(await mode(), [true, true, false]);
    await click(title);
    await key('ArrowRight');
    assert.deepEqual((await edits()).nodes.api, { dx: 1, dy: 0 });
    await click('#edit-reset');
    assert.deepEqual(await run('errors'), []);
    await open();
    await key('E', shift);
  });
  await t.test('two tabs can recover independent edits to the same artifact', async () => {
    const { targetId } = await browser.cdp.send('Target.createTarget', {
      url: 'about:blank', browserContextId: browser.browserContextId,
    });
    try {
      const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await browser.cdp.send('Page.enable', {}, sessionId);
      const loaded = browser.cdp.waitFor('Page.loadEventFired', sessionId);
      await browser.cdp.send('Page.navigate', { url: pathToFileURL(file).href }, sessionId);
      await loaded;
      assert.equal(await run('Archify.directEdit.enter()', sessionId), true);
      assert.equal(await run('Archify.directEdit.applyPatch({...Archify.directEdit.patch(), nodes: {api: {dx: 4}}})'), true);
      assert.equal(await run('Archify.directEdit.applyPatch({...Archify.directEdit.patch(), nodes: {db: {dy: -2}}})', sessionId), true);
    } finally {
      await browser.cdp.send('Target.closeTarget', { targetId });
    }
    await open();
    await key('E', shift);
    assert.deepEqual(await edits(), empty);
    await click('#edit-restore');
    const first = (await edits()).nodes;
    const both = { api: { dx: 4, dy: 0 }, db: { dx: 0, dy: -2 } };
    // Storage enumeration can offer either tab first.
    assert.deepEqual(first, first.api ? { api: both.api } : { db: both.db });
    await click('#edit-reset');
    await open();
    await key('E', shift);
    assert.deepEqual(await edits(), empty);
    assert.equal(await run("document.getElementById('direct-edit-draft').hidden"), false);
    // Reapply the first edit so Restore must merge the other tab's edit.
    assert.equal(await run(`Archify.directEdit.applyPatch({...Archify.directEdit.patch(), nodes: ${JSON.stringify(first)}})`), true);
    await click('#edit-restore');
    assert.deepEqual((await edits()).nodes, both);
    await click('#edit-reset');
    await open();
    await key('E', shift);
    assert.equal(await run("document.getElementById('direct-edit-draft').hidden"), true);
  });
  await t.test('a new edge label and a solid override stay attached through sketch repaint and reset', async () => {
    await run("Archify.preset.apply('sketch'); Archify.layoutStability.whenStable()");
    const sketch = await download('svg');
    await click(await screenPoint(420, 330));
    await key('Enter');
    assert.equal(await focused(), 'direct-edit-input');
    await send('Input.insertText', { text: 'TLS' });
    await key('Enter');
    await click('g[data-edge-id="enqueue-job"] text');
    await click('#edit-style');
    assert.deepEqual((await edits()).edges, { 'cdn-to-lb': { label: 'TLS' }, 'enqueue-job': { dashed: false } });
    await drag(25, -12, alt);
    await click('#edit-tone');
    await click('#edit-swatches [data-tone="cloud"]');
    assert.deepEqual(await run(`(() => {
      const path = document.querySelector('path[data-edge-id="enqueue-job"]');
      const pass = path.nextElementSibling;
      const ends = p => [p.getPointAtLength(0), p.getPointAtLength(p.getTotalLength())]
        .map(pt => [Math.round(pt.x), Math.round(pt.y)]);
      return [getComputedStyle(path).strokeDasharray, pass.hasAttribute('data-sketch-edge-pass'), ends(path), ends(pass)];
    })()`), ['none', true, [[760, 348], [735, 440]], [[760, 348], [735, 440]]]);
    await download('excalidraw');
    assert.deepEqual(await run(`(() => {
      const elements = JSON.parse(body).elements;
      return [elements.find(el => el.id === 'edge-enqueue-job').strokeStyle,
        elements.find(el => el.containerId === 'edge-cdn-to-lb')?.originalText];
    })()`), ['solid', 'TLS']);
    await click('#edit-reset');
    assert.deepEqual(await download('svg'), sketch);
    await run("Archify.preset.apply('classic'); Archify.layoutStability.whenStable()");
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
  assert.deepEqual(await edits(), {
    ...empty, nodes: { api: { dx: 16, dy: -8, label: 'API & <v2>', sublabel: 'FastAPI :9000' } },
    edges: { 'cache-read-through': { label: 'cache lookup' }, 'api-sql': { hidden: true } },
  });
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

  await t.test('wrapped labels keep a compact Sketch mask and restore the pill on edit and export', async () => {
    const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json')));
    const input = path.join(tmp, 'wrapped.architecture.json');
    const artifact = path.join(tmp, 'wrapped.html');
    const caption = 'Export --dry-run on success and replace run.json after checking permissions';
    doc.connections.find(edge => edge.id === 'jwt-verification').label = caption;
    doc.components.find(node => node.id === 'auth').tag = 'Production access controls';
    fs.writeFileSync(input, JSON.stringify(doc));
    await renderFixture('architecture', input, artifact);
    await open('', artifact);
    const plate = 'g[data-edge-id="jwt-verification"]';
    const measure = () => run(`(() => {
      const pill = document.querySelector('${plate} rect');
      const text = pill.nextElementSibling;
      const lines = [...text.querySelectorAll('tspan[x]')];
      return { label: text.textContent, lines: lines.length, multiline: pill.hasAttribute('data-pill-multiline'),
        stroke: getComputedStyle(pill).stroke, width: pill.getBBox().width, height: pill.getBBox().height,
        longest: Math.max(...(lines.length ? lines : [text]).map(el => el.getComputedTextLength())) };
    })()`);
    const aligned = () => run(`['api', 'auth'].map(id => {
      const g = document.querySelector('g[data-node-id="' + id + '"]');
      const tile = g.querySelector('.sigil-badge').getBoundingClientRect();
      const title = g.querySelector('text[data-node-label]');
      const card = g.querySelector('rect').getBoundingClientRect();
      const matrix = title.getScreenCTM();
      const baseline = new DOMPoint(0, Number(title.getAttribute('y'))).matrixTransform(matrix).y;
      const target = id === 'api' ? card.top + card.height / 2 : baseline - 4 * matrix.d;
      const tag = g.querySelector('text[data-detail="fine"]');
      return Math.abs(tile.top + tile.height / 2 - target) < 0.1
        && (!tag || tag.getBoundingClientRect().top >= tile.bottom);
    })`);
    assert.deepEqual(await aligned(), [true, true]);
    const classic = await measure();
    assert.equal(classic.label, caption);
    assert.equal(classic.lines, 4);
    assert.equal(classic.stroke, 'none');
    assert.equal(classic.multiline, true);
    assert.equal(await run(`(() => {
      const tag = document.querySelector('g[data-node-id="auth"] text[data-detail="fine"]');
      const lines = [...tag.querySelectorAll('tspan')];
      return !tag.hasAttribute('textLength') && lines.length === 2 && tag.textContent === 'Production access controls'
        && lines.every(line => line.getComputedTextLength() <= Number(tag.dataset.cardWidth));
    })()`), true);
    await run("Archify.preset.apply('sketch'); Archify.layoutStability.whenStable()");
    const sketch = await measure();
    assert.equal(sketch.stroke, 'none');
    assert.ok(sketch.width >= sketch.longest && sketch.width <= Math.max(classic.width, sketch.longest + 16),
      JSON.stringify(sketch));
    await key('E', shift);
    assert.equal(await run(`Archify.directEdit.applyPatch({...Archify.directEdit.patch(),
      edges: {'jwt-verification': { label: 'RPC' }}})`), true);
    await run('Archify.layoutStability.whenStable()');
    const edited = await measure();
    assert.equal(edited.label, 'RPC');
    assert.equal(edited.multiline, false);
    assert.notEqual(edited.stroke, 'none');
    assert.ok(edited.width >= edited.longest && edited.width < 48 && edited.height <= 18, JSON.stringify(edited));
    await download('svg');
    assert.deepEqual(await run(`(() => {
      const g = new DOMParser().parseFromString(body, 'image/svg+xml').querySelector('${plate}');
      const pill = g.querySelector('rect');
      return [g.querySelector('text').textContent, pill.hasAttribute('data-pill-multiline'),
        Number(pill.getAttribute('width')), Number(pill.getAttribute('height')), Number(pill.getAttribute('rx'))];
    })()`), ['RPC', false, edited.width, edited.height, edited.height / 2]);
    await click('#edit-reset');
    assert.deepEqual(await measure(), sketch);
    await run("Archify.preset.apply('classic'); Archify.layoutStability.whenStable()");
    assert.deepEqual(await measure(), classic);

    const captionOpacity = () => run(`[...document.querySelectorAll('${plate} rect, ${plate} text')]
      .map(el => getComputedStyle(el).opacity)`);
    await click(plate + ' text');
    await click('#edit-visibility');
    assert.deepEqual(await captionOpacity(), ['0', '0']);
    await click('#edit-label');
    await send('Input.insertText', { text: 'RPC' });
    await key('Enter');
    assert.equal((await measure()).label, 'RPC');
    assert.deepEqual(await captionOpacity(), ['0', '0']);
    await click('#edit-undo');
    assert.deepEqual(await measure(), classic);
    assert.deepEqual(await captionOpacity(), ['0', '0']);
    await click('#edit-reset');
    assert.deepEqual(await captionOpacity(), ['1', '1']);

    assert.equal(await run(`Archify.directEdit.applyPatch({...Archify.directEdit.patch(),
      nodes: { auth: { sublabel: '' } }})`), true);
    assert.deepEqual(await aligned(), [true, true]);
    await click('#edit-reset');
    assert.deepEqual(await aligned(), [true, true]);
  });

  await t.test('editing a tagged icon card keeps its text column, tone and reset geometry', async () => {
    const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json')));
    const input = path.join(tmp, 'tagged.architecture.json');
    const artifact = path.join(tmp, 'tagged.html');
    Object.assign(doc.components.find(c => c.id === 'api'),
      { label: 'API', sublabel: undefined, tag: 'Production', icon: 'gateway', brand: 'github' });
    fs.writeFileSync(input, JSON.stringify(doc));
    await renderFixture('architecture', input, artifact);
    await open('', artifact);
    const before = await download('svg');
    await key('E', shift);
    const colors = () => run(`(() => {
      const glyph = document.querySelector('${api} [data-semantic-sigil="gateway"]');
      return [getComputedStyle(glyph).stroke, getComputedStyle(glyph.querySelector('.sigil-badge')).fill];
    })()`);
    const initial = await colors();
    assert.equal(await run(`Archify.directEdit.applyPatch({...Archify.directEdit.patch(), nodes: {api: {
      label: 'Worker 核验读取请求', sublabel: 'Updated by the review team', tone: 'security'
    }}})`), true);
    const changed = await colors();
    assert.ok(changed.every((color, index) => color !== initial[index]));
    assert.equal(await run(`(() => {
      const g = document.querySelector('${api}');
      const tile = g.querySelector('.sigil-badge').getBoundingClientRect();
      const brand = g.querySelector('.brand-mark-badge').getBoundingClientRect();
      const rows = [...g.querySelectorAll(':scope > text')].sort((a,b) => a.getBBox().y - b.getBBox().y);
      return rows.length === 3 && rows.every((el, i) => {
        const box = el.getBoundingClientRect();
        return el.getAttribute('text-anchor') === 'start' && el.getAttribute('x') === rows[0].getAttribute('x')
          && box.left > tile.right && (box.right < brand.left || box.top > brand.bottom)
          && el.getComputedTextLength() <= Number(el.dataset.cardWidth) + 0.01
          && (!i || box.top >= rows[i-1].getBoundingClientRect().bottom);
      });
    })()`), true);
    await click('#edit-reset');
    assert.deepEqual(await colors(), initial);
    assert.deepEqual(await download('svg'), before);
  });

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
      const original = await download('svg');
      await click('g[data-node-id="create_order"] > text[data-node-label]', 2);
      await key('Tab');
      await send('Input.insertText', { text: 'New detail' });
      await key('Enter');
      assert.equal(await content('g[data-node-id="create_order"] > text.t-muted'), 'New detail');
      await key('z', control);
      assert.deepEqual(await download('svg'), original);
      await click(await screenPoint(340, 151));
      await key('Enter');
      await send('Input.insertText', { text: 'Order branch' });
      await key('Enter');
      await click('#edit-done');
      const toggle = '[data-tree-toggle="platform"] .tree-toggle-disc';
      const plate = 'g[data-edge-from="platform"][data-edge-to="orders"] text';
      const visible = () => run(`document.querySelector('${plate}').getClientRects().length > 0`);
      assert.equal(await content(plate), 'Order branch');
      assert.equal(await visible(), true);
      const full = await download('svg');
      await click(toggle);
      assert.equal(await visible(), false);
      assert.deepEqual(await download('svg'), full);
      await click(toggle);
      assert.equal(await visible(), true);
    } else {
      assert.equal(await run("document.getElementById('edit-locked').checkVisibility()"), true);
      assert.equal(await run("document.getElementById('direct-edit-hint').textContent"),
        'Double-click to edit text · Click to recolor · ' + (process.platform === 'darwin' ? '⌘S' : 'Ctrl+S') + ' to save');
      assert.equal(await run(`Archify.directEdit.applyPatch({...Archify.directEdit.patch(), nodes: {'${id}': {dx: 2}}})`), false);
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

  for (const [kind, fixture, id, edge] of [
    ['class', 'payments', 'card_gateway', 'card_implements'],
    ['erd', 'orders', 'order_item', 'order_item_order'],
    ['lifecycle', 'deployment-release', 'building', 'building-aborted'],
  ]) {
    await t.test(kind + ' shared paths follow their source and restore the authored route', async () => {
      const artifact = path.join(tmp, 'direct-edit-' + kind + '.html');
      await renderFixture(kind, path.join(skillRoot, 'examples', fixture + '.' + kind + '.json'), artifact);
      await open('', artifact);
      const original = await download('svg');
      await key('E', shift);
      const endpoints = () => run(`(() => {
        const path = document.querySelector('path[data-edge-id="${edge}"]');
        const points = [path.getPointAtLength(0), path.getPointAtLength(path.getTotalLength())].map(p => [p.x, p.y]);
        return path.hasAttribute('data-class-bus') ? points.reverse() : points;
      })()`);
      const [[x, y], target] = await endpoints();
      assert.equal(await run(`Archify.directEdit.applyPatch({...Archify.directEdit.patch(),
        nodes: {'${id}': {dx: -20, dy: 12, tone: 'security'}}})`), true);
      if (kind === 'lifecycle') {
        assert.deepEqual(await endpoints(), [[x - 10, y + 12], target], 'shared exit stays centered on its frame');
        assert.equal(await run(`document.querySelector('path[data-edge-id="${edge}"]').getAttribute('d') ===
          document.querySelector('path[data-edge-id="verifying-aborted"]').getAttribute('d')`), true);
        await click('g[data-edge-id="building-aborted"] text');
        await click('#edit-style');
        await click('#edit-visibility');
        await download('excalidraw');
        assert.deepEqual(await run(`JSON.parse(body).elements
          .filter(el => /^(edge-building|edge-verifying)-aborted$/.test(el.containerId || el.id))
          .map(el => [el.type, el.strokeStyle])`), [['arrow', 'dashed'], ['arrow', 'dashed']]);
        await key('z', control);
        await key('z', control);
      } else {
        assert.deepEqual(await endpoints(), [[x - 20, y + 12], target]);
        if (kind === 'erd') assert.equal(await run(`document.querySelector('path[data-edge-id="${edge}"]')
          .getAttribute('d').includes(' M ')`), false, 'split branch no longer relies on the old trunk');
      }
      await key('z', control);
      assert.deepEqual(await download('svg'), original);
      assert.deepEqual(await run('errors'), []);
    });
  }

  await t.test('Lifecycle junction dots disappear when a member moves and return on undo and reset', async () => {
    const fixture = path.join(skillRoot, '..', 'docs/cases/life/job-search.lifecycle.json');
    const artifact = path.join(tmp, 'direct-edit-lifecycle-junction.html');
    await renderFixture('lifecycle', fixture, artifact);
    await open('', artifact);
    await key('E', shift);

    const dots = () => run(`[...document.querySelectorAll('circle[data-lifecycle-junction]')]
      .map(dot => getComputedStyle(dot).visibility)`);
    const paths = () => run(`[...document.querySelectorAll('path[data-edge-to="rejected"][data-composition-junction]')]
      .map(edge => edge.getAttribute('d'))`);
    const target = 'g[data-node-id="rejected"] > text[data-node-label]';
    const original = await paths();
    assert.equal(original.length, 2);
    assert.deepEqual(await dots(), ['visible']);

    await drag(32, 0, 0, target);
    assert.deepEqual((await paths()).map((route, index) => route !== original[index]), [true, true]);
    assert.deepEqual(await dots(), ['hidden'], 'no orphan dot after a shared stem reroutes');

    await key('z', control);
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await dots(), ['visible']);

    await drag(32, 0, 0, target);
    assert.deepEqual(await dots(), ['hidden']);
    await click('#edit-reset');
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await dots(), ['visible']);
  });

  await t.test('moving one Lifecycle bus destination preserves the other junction', async () => {
    const fixture = path.join(tmp, 'lifecycle-shared-exits.json');
    const artifact = path.join(tmp, 'direct-edit-lifecycle-shared-exits.html');
    fs.writeFileSync(fixture, JSON.stringify({
      schema_version: 3, diagram_type: 'lifecycle',
      meta: { title: 'Shared exits', output: 'bus.html', quality_profile: 'showcase' },
      mainPath: ['a', 'b', 'c'],
      states: [['a', 'start'], ['b', 'active'], ['c', 'success'], ['x', 'failure'], ['y', 'failure']]
        .map(([id, type]) => ({ id, type, label: id })),
      transitions: [
        { from: 'a', to: 'b' }, { from: 'b', to: 'c' },
        ...['a', 'c'].flatMap(from => ['x', 'y'].map(to => ({ from, to, label: 'exit' }))),
      ],
    }));
    await renderFixture('lifecycle', fixture, artifact);
    await open('', artifact);
    await key('E', shift);

    const dots = await run(`['x', 'y'].map(target => {
      const edge = document.querySelector('path[data-edge-to="' + target + '"]');
      const x = edge.getPointAtLength(edge.getTotalLength()).x;
      return [...document.querySelectorAll('circle[data-lifecycle-junction]')]
        .findIndex(dot => Math.abs(Number(dot.getAttribute('cx')) - x) < 0.01);
    })`);
    assert.ok(dots.every(index => index >= 0));
    assert.notEqual(dots[0], dots[1]);
    const visibility = () => run(`(() => {
      const circles = document.querySelectorAll('circle[data-lifecycle-junction]');
      return ${JSON.stringify(dots)}.map(index => getComputedStyle(circles[index]).visibility);
    })()`);
    const paths = target => run(`[...document.querySelectorAll('path[data-edge-to="${target}"][data-composition-junction]')]
      .map(edge => edge.getAttribute('d'))`);
    const dragged = 'g[data-node-id="x"] > text[data-node-label]';
    const originalX = await paths('x'), originalY = await paths('y');
    assert.deepEqual(await visibility(), ['visible', 'visible']);

    await drag(32, 0, 0, dragged);
    assert.notDeepEqual(await paths('x'), originalX);
    assert.deepEqual(await paths('y'), originalY);
    assert.deepEqual(await visibility(), ['hidden', 'visible'], 'unmoved destination keeps its attached junction');

    await key('z', control);
    assert.deepEqual(await paths('x'), originalX);
    assert.deepEqual(await visibility(), ['visible', 'visible']);

    await drag(32, 0, 0, dragged);
    assert.deepEqual(await visibility(), ['hidden', 'visible']);
    await click('#edit-reset');
    assert.deepEqual(await paths('x'), originalX);
    assert.deepEqual(await visibility(), ['visible', 'visible']);
  });

  await t.test('Lifecycle bus junction requires a continuing horizontal arm and a stem', async () => {
    const fixture = path.join(tmp, 'lifecycle-six-exits.json');
    const artifact = path.join(tmp, 'direct-edit-lifecycle-six-exits.html');
    const targets = ['v', 'w', 'x', 'y', 'z', 'q'];
    fs.writeFileSync(fixture, JSON.stringify({
      schema_version: 3, diagram_type: 'lifecycle',
      meta: { title: 'Six shared exits', output: 'bus.html', quality_profile: 'showcase' },
      mainPath: ['a', 'b', 'c'],
      states: [['a', 'start'], ['b', 'active'], ['c', 'success'], ...targets.map(id => [id, 'failure'])]
        .map(([id, type]) => ({ id, type, label: id })),
      transitions: [
        { from: 'a', to: 'b' }, { from: 'b', to: 'c' },
        ...['a', 'c'].flatMap(from => targets.map(to => ({ from, to, label: 'exit' }))),
      ],
    }));
    await renderFixture('lifecycle', fixture, artifact);
    await open('', artifact);
    await key('E', shift);

    const destinations = await run(`(() => {
      const entries = ${JSON.stringify(targets)}.map(id => {
        const path = document.querySelector('path[data-edge-to="' + id + '"][data-composition-junction]');
        const x = path.getPointAtLength(path.getTotalLength()).x;
        const dot = [...document.querySelectorAll('circle[data-lifecycle-junction]')]
          .findIndex(circle => Math.abs(Number(circle.getAttribute('cx')) - x) < 0.01);
        return { id, x, dot };
      });
      return entries.sort((a, b) => a.x - b.x);
    })()`);
    const [outer, near, inner] = destinations;
    assert.equal(outer.dot, -1, 'outermost destination is an elbow');
    assert.ok(near.dot >= 0 && inner.dot >= 0);
    const visibility = () => run(`[...document.querySelectorAll('circle[data-lifecycle-junction]')]
      .map(dot => getComputedStyle(dot).visibility)`);
    const paths = () => run(`[...document.querySelectorAll('path[data-composition-junction][data-edge-to]')]
      .map(edge => ({ to: edge.dataset.edgeTo, d: edge.getAttribute('d') }))`);
    const original = await paths(), initial = await visibility();
    const dragged = 'g[data-node-id="' + outer.id + '"] > text[data-node-label]';
    assert.equal(initial[near.dot], 'visible');
    assert.equal(initial[inner.dot], 'visible');

    await drag(0, 32, 0, dragged);
    const moved = await paths();
    assert.notDeepEqual(moved.filter(edge => edge.to === outer.id), original.filter(edge => edge.to === outer.id));
    assert.deepEqual(moved.filter(edge => edge.to !== outer.id), original.filter(edge => edge.to !== outer.id));
    assert.equal((await visibility())[near.dot], 'hidden', 'a nearby elbow no longer has its left arm');
    assert.equal((await visibility())[inner.dot], 'visible', 'a separately supported junction remains');

    await key('z', control);
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await visibility(), initial);
    await drag(0, 32, 0, dragged);
    assert.equal((await visibility())[near.dot], 'hidden');
    await click('#edit-reset');
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await visibility(), initial);

    await drag(-32, 0, 0, dragged);
    assert.equal((await visibility())[near.dot], 'visible', 'sliding along the bus preserves the arm');
    await key('z', control);
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await visibility(), initial);

    const [rightNear, rightOuter] = destinations.slice(-2);
    assert.ok(rightNear.dot >= 0);
    assert.equal(rightOuter.dot, -1);
    await drag(0, 32, 0, 'g[data-node-id="' + rightOuter.id + '"] > text[data-node-label]');
    assert.equal((await visibility())[rightNear.dot], 'hidden', 'right elbow also loses its continuing arm');
    assert.equal((await visibility())[near.dot], 'visible', 'left junction still has all its arms');
    await key('z', control);
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await visibility(), initial);

    // Raising the nearer destination makes its two drops cross the old bus
    // while their elbows move upward. The crossing is not a junction.
    await drag(0, -32, 0, 'g[data-node-id="' + near.id + '"] > text[data-node-label]');
    assert.notDeepEqual(await paths(), original);
    assert.equal((await visibility())[near.dot], 'hidden', 'a through-crossing is not a connected branch');
    await key('z', control);
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await visibility(), initial);

    // Cross-check all authored dots on every source/destination in cardinal
    // and diagonal drags. Use a separate geometry oracle: sample the two
    // sides of each dot and require a non-degenerate perpendicular corner.
    const expected = () => run(`(() => {
      const routes = [...document.querySelectorAll('path[data-composition-junction][data-edge-to]')]
        .map(path => path.dataset.compositionPoints.split(';').map(pair => pair.split(',').map(Number)));
      const close = (a, b) => Math.abs(a - b) < 0.01;
      const horizontal = (a, b) => close(a[1], b[1]) && !close(a[0], b[0]);
      const vertical = (a, b) => close(a[0], b[0]) && !close(a[1], b[1]);
      return [...document.querySelectorAll('circle[data-lifecycle-junction]')].map(dot => {
        const x = Number(dot.getAttribute('cx')), y = Number(dot.getAttribute('cy'));
        const covers = sample => routes.some(points => points.slice(1).some((b, index) => {
          const a = points[index];
          return horizontal(a, b) && close(a[1], y) && sample >= Math.min(a[0], b[0]) && sample <= Math.max(a[0], b[0]);
        }));
        const turns = routes.some(points => points.slice(1, -1).some((b, index) => {
          const a = points[index], c = points[index + 2];
          return close(b[0], x) && close(b[1], y) &&
            ((horizontal(a, b) && vertical(b, c)) || (vertical(a, b) && horizontal(b, c)));
        }));
        return covers(x - 0.1) && covers(x + 0.1) && turns ? 'visible' : 'hidden';
      });
    })()`);
    for (const id of ['a', 'c', ...targets]) {
      const selector = 'g[data-node-id="' + id + '"] > text[data-node-label]';
      for (const [dx, dy] of [[-32, 0], [32, 0], [0, -32], [0, 32], [-32, -32], [32, -32], [-32, 32], [32, 32]]) {
        await drag(dx, dy, 0, selector);
        assert.notDeepEqual(await paths(), original, `${id} moved (${dx}, ${dy})`);
        assert.deepEqual(await visibility(), await expected(), `${id} (${dx}, ${dy}) junction geometry`);
        await key('z', control);
        assert.deepEqual(await paths(), original);
        assert.deepEqual(await visibility(), initial);
      }
    }

    await drag(0, -32, 0, 'g[data-node-id="' + near.id + '"] > text[data-node-label]');
    const firstEdit = await paths(), firstVisibility = await visibility();
    await drag(32, 32, 0, 'g[data-node-id="c"] > text[data-node-label]');
    const combinedEdit = await paths(), combinedVisibility = await visibility();
    assert.notDeepEqual(combinedEdit, firstEdit);
    assert.deepEqual(combinedVisibility, await expected());
    await key('z', control);
    assert.deepEqual(await paths(), firstEdit);
    assert.deepEqual(await visibility(), firstVisibility);
    await click('#edit-redo');
    assert.deepEqual(await paths(), combinedEdit);
    assert.deepEqual(await visibility(), combinedVisibility);
    await click('#edit-reset');
    assert.deepEqual(await paths(), original);
    assert.deepEqual(await visibility(), initial);
  });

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

  await key('E', shift);
  for (const [frame, value] of [['group-1', 'Recovery steps'], ['lane-5-exception', 'Recovery']]) {
    const heading = `rect[data-composition-frame-id="${frame}"] + text`;
    await run(`document.querySelector('${heading}').scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await change(heading, value);
  }
  assert.deepEqual((await edits()).groups, {
    'group-1': { label: 'Recovery steps' }, 'lane-5': { label: 'Recovery' },
  });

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
  assert.equal(await run("document.getElementById('direct-edit-node').hidden"), true, 'a swipe does not select the participant');
  await open('', path.join(tmp, 'direct-edit-sequence.html'));
  await key('E', shift);
  await touch('touchStart', [participant]);
  await touch('touchEnd', []);
  assert.equal(await run("document.getElementById('edit-text').checkVisibility()"), true, 'a tap does select it');

  // At the first width with zoom controls, the layout hint must yield room
  // for the whole dock, even when switching out of the compact file menu.
  await send('Emulation.setDeviceMetricsOverride', { width: 721, height: 660, deviceScaleFactor: 1, mobile: false });
  await run('Archify.layoutStability.whenStable()');
  assert.equal(await run(`(() => {
    const dock = document.querySelector('.diagram-nav');
    return document.getElementById('edit-locked').checkVisibility() &&
      dock.querySelector('[data-view="in"]').checkVisibility() && dock.scrollWidth <= dock.clientWidth;
  })()`), true, 'the layout hint and zoom controls fit together');
});
