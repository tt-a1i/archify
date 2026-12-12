import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';
import { runFast } from './helpers/cli.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;
const options = { skip: chrome ? false : 'Set ARCHIFY_CHROME for portrait exports.', timeout: 90000 };

async function openPage(t, file) {
  const browser = new ChromeVisualBrowser(chrome);
  t.after(() => browser.close());
  const session = await browser.sessionPromise;
  const send = (method, params) => browser.cdp.send(method, params, session, 30000);
  await send('Network.enable', {});
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'ws://*', 'wss://*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
  await send('Page.navigate', { url: pathToFileURL(file).href });
  await loaded;
  return async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
    return result.result.value;
  };
}

// Test actual transformed bounds, including the camera's nested SVG and the
// transition between a source-detail shot and the next full-width caption.
function inspectShots() {
  const svg = document.querySelector('.stage-pane.is-active > svg');
  const clip = svg.querySelector('#story-diagram-viewport rect');
  const point = (x, y) => new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
  const { x, y, width, height } = clip.getBBox();
  const start = point(x, y), end = point(x + width, y + height);
  const ink = element => getComputedStyle(element).fill.match(/[\d.]+/g).map(Number);
  function luminance(rgb) {
    return rgb.map(c => c / 255).reduce((value, c, i) => value + [0.2126, 0.7152, 0.0722][i]
      * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
  }
  const errors = [];
  if (document.querySelector('.controls').getBoundingClientRect().bottom > innerHeight) errors.push('controls below viewport');
  for (const preset of document.querySelectorAll('#stage-preset-menu [data-preset-value]')) {
    document.getElementById('stage-preset').click();
    preset.click();
    for (const theme of ['light', 'dark']) {
      if (document.documentElement.dataset.theme !== theme) document.getElementById('stage-theme').click();
      if (svg.dataset.theme !== theme || svg.dataset.preset !== preset.dataset.presetValue) errors.push('palette mismatch');
      const surface = ink(svg.querySelector(':scope > rect'));
      const background = rect => {
        const alpha = Number(getComputedStyle(rect).fillOpacity);
        return luminance(ink(rect).map((c, j) => alpha * c + (1 - alpha) * surface[j]));
      };
      function checkContrast(selector, fill, key) {
        for (const element of svg.querySelectorAll(selector)) {
          const fg = luminance(ink(element));
          if ((Math.max(fg, fill) + 0.05) / (Math.min(fg, fill) + 0.05) < 4.5) errors.push(key + ' contrast ' + element.textContent);
        }
      }
      StoryStage.state().steps.forEach((shot, i) => {
        StoryStage.seek((shot.at + shot.tEnd) / 2);
        const caption = svg.querySelector('#story-caption-' + i);
        const card = caption.querySelector('.caption-card');
        const bounds = card.getBoundingClientRect();
        const detail = svg.querySelector('#story-source-detail');
        const key = [theme, preset.dataset.presetValue, i].join('/');
        if (getComputedStyle(caption).opacity !== '1' || bounds.top <= end.y || bounds.bottom > point(0, 1920).y) errors.push(key + ' caption');
        const badge = svg.querySelector('#story-badge-' + i);
        if (getComputedStyle(badge).opacity !== '1' || badge.getBoundingClientRect().bottom >= start.y) errors.push(key + ' badge');
        if (svg.querySelector('.story-title').getBoundingClientRect().bottom >= start.y) errors.push(key + ' header');
        checkContrast('.story-title, .story-series', luminance(surface), key);
        checkContrast('#story-badge-' + i + ' text', background(badge.querySelector('rect')), key);
        checkContrast('#story-caption-' + i + ' text', background(card), key);
        if (i === 1) {
          const code = detail.getBoundingClientRect();
          if (getComputedStyle(detail).opacity !== '1' || code.top <= bounds.bottom || code.bottom > point(0, 1920).y) errors.push(key + ' code');
          if (code.left < start.x - 1 || code.right > end.x + 1) errors.push(key + ' code width');
          checkContrast('#story-source-detail text, #story-source-detail tspan', background(detail.querySelector('[id^="story-source-hl"]')), key);
        }
        const node = svg.querySelector('[data-node-id="' + (i === 1 ? 'queue' : 'worker') + '"]').getBoundingClientRect();
        if (node.left < start.x || node.right > end.x || node.top < start.y || node.bottom > end.y) errors.push(key + ' camera');
        for (const text of caption.querySelectorAll('text')) {
          const rect = text.getBoundingClientRect();
          if (rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom) errors.push(key + ' text');
        }
      });
    }
  }
  return { errors, presets: document.querySelectorAll('#stage-preset-menu [data-preset-value]').length };
}

function stageFixture() {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-portrait-'));
  const diagram = JSON.parse(fs.readFileSync(new URL('../archify/examples/web-app.architecture.json', import.meta.url)));
  fs.writeFileSync(path.join(dir, 'worker.js'), 'const id = await queue.send({ message: "下单后立即发送邮件", orderId });\nreturn id;');
  fs.writeFileSync(path.join(dir, 'story.json'), JSON.stringify({
    schema_version: 1, title: 'Inside the checkout queue — how the worker sends receipts after the customer leaves the site',
    views: [{ id: 'web', type: 'architecture', diagram }],
    steps: [
      { duration: 4, title: 'Overview', body: 'The API hands email delivery to a worker.' },
      { duration: 2.5, title: 'Queue the receipt', badge: 'Order processing', body: 'The queue confirms that the new job is durable before the checkout request returns.',
        enter: { nodes: ['worker', 'queue'], stagger: 1.1 }, focus: ['queue'],
        detail: { nodes: ['queue'], title: 'worker.js', path: 'worker.js', lines: [1, 2], highlight: [1] } },
      { duration: 4, title: 'Send the email', body: 'A worker sends the receipt.', focus: ['worker'] },
      { duration: 4, title: 'The full path', body: 'The customer can leave as soon as the queue confirms.' },
    ],
  }));
  return dir;
}

test('the default Stage and explicit 16:9 are identical and reject misspelled aspects', async () => {
  const cwd = stageFixture();
  const stage = (...options) => runFast(['story', 'stage', 'story.json', 'stage.html', '--json', ...options], { cwd });
  const original = await stage();
  assert.equal(original.status, 0, original.stdout + original.stderr);
  const explicit = await stage('--aspect', '16:9');
  assert.equal(explicit.status, 0, explicit.stdout + explicit.stderr);
  assert.equal(JSON.parse(explicit.stdout).sha256, JSON.parse(original.stdout).sha256);
  const invalid = await stage('--aspect', '9:18');
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stdout, /--aspect/);
});

test('portrait connect keeps the authored detour inside the diagram clip during animation', options, async t => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-detour-'));
  const diagram = JSON.parse(fs.readFileSync(new URL('../archify/examples/incident-response.workflow.json', import.meta.url)));
  fs.writeFileSync(path.join(dir, 'story.json'), JSON.stringify({
    schema_version: 1, title: 'Incident response',
    views: [{ id: 'incident', type: 'workflow', diagram }],
    steps: [{ duration: 4, title: 'Notify users', body: 'Publish the status update.', connect: ['declare~update'] }],
  }));
  const result = await runFast(['story', 'stage', 'story.json', 'stage.html', '--aspect', '9:16', '--json'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const evaluate = await openPage(t, path.join(dir, 'stage.html'));
  const { route, clip, offset } = await evaluate(`(() => {
    StoryStage.pause();
    StoryStage.seek(0.65);
    const svg = document.querySelector('.stage-pane.is-active > svg');
    const path = svg.querySelector('path[data-story-edge-id="declare~update"]');
    const { x, y, width, height } = svg.querySelector('#story-diagram-viewport rect').getBBox();
    const point = (x, y) => new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()).toJSON();
    return { route: path.getBoundingClientRect().toJSON(), clip: [point(x, y), point(x + width, y + height)],
      offset: parseFloat(getComputedStyle(path).strokeDashoffset) };
  })()`);
  assert.ok(offset > 0 && offset < 1, 'the connection is still drawing');
  assert.ok(route.left >= clip[0].x && route.top >= clip[0].y && route.right <= clip[1].x && route.bottom <= clip[1].y,
    JSON.stringify({ route, clip }));
});

test('portrait Stage frames shots, steps in Presenter and encodes a 1080 × 1920 canvas', options, async t => {
  const dir = stageFixture();
  const result = await runFast(['story', 'stage', 'story.json', 'stage.html', '--aspect', '9:16', '--json'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const { width, height, aspect } = JSON.parse(result.stdout);
  assert.deepEqual([width, height, aspect], [1080, 1920, '9:16']);
  const evaluate = await openPage(t, path.join(dir, 'stage.html'));
  await evaluate('StoryStage.pause(); StoryStage.seek(0); document.fonts.ready.then(() => true)');
  assert.deepEqual(await evaluate(`(${inspectShots})()`), { errors: [], presets: 8 });
  const state = await evaluate(`(() => {
    const key = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'P' }));
    const next = document.getElementById('stage-next');
    StoryStage.seek(0); key();
    const initial = StoryStage.state();
    const frame = document.querySelector('.stage-pane.is-active > svg').getBoundingClientRect();
    const fits = Math.abs(frame.width / frame.height - 9 / 16) < .001
      && frame.left >= 0 && frame.right <= innerWidth && frame.top >= 0
      && frame.bottom <= document.querySelector('.controls').getBoundingClientRect().top;
    const size = () => document.querySelector('[data-node-id="queue"]').getBoundingClientRect().width;
    const before = size();
    next.click();
    const focused = StoryStage.state();
    const zoomed = size() > before;
    const visible = ['#story-badge-1', '#story-caption-1', '#story-source-detail'].every(selector =>
      getComputedStyle(document.querySelector(selector)).opacity === '1');
    document.getElementById('stage-prev').click();
    const prev = StoryStage.state().shotIndex;
    key();
    return { presenting: initial.presenterMode, playing: initial.playing, fits, next: focused.shotIndex, zoomed, visible,
      prev, exited: !StoryStage.state().presenterMode };
  })()`);
  assert.deepEqual(state, { presenting: true, playing: false, fits: true, next: 1, zoomed: true, visible: true, prev: 0, exited: true });

  const outputs = await evaluate(`(async () => {
    const png = await createImageBitmap(await StoryStage.exportPNG({time: 6}));
    const sizes = { png: [png.width, png.height] };
    png.close();
    for (const format of ['webm', 'mp4']) {
      if (format === 'mp4' && !(await VideoEncoder.isConfigSupported({
        codec: 'avc1.64002a', width: 1080, height: 1920, framerate: 10, bitrate: 12000000,
      })).supported) continue;
      const blob = await StoryStage.exportVideo({ format, start: 6, seconds: 0.2, fps: 10 });
      const video = document.createElement('video');
      const url = URL.createObjectURL(blob);
      await new Promise((resolve, reject) => {
        video.onloadedmetadata = resolve;
        video.onerror = () => reject(Error('Cannot decode ' + format));
        video.src = url;
      });
      sizes[format] = [video.videoWidth, video.videoHeight];
      URL.revokeObjectURL(url);
    }
    return sizes;
  })()`);
  assert.deepEqual(outputs.png, [1080, 1920]);
  assert.deepEqual(outputs.webm, [1080, 1920]);
  if (outputs.mp4) assert.deepEqual(outputs.mp4, [1080, 1920]);
  else t.diagnostic('H.264 encoding is unavailable in this Chrome build.');
});

test('offline Explainer deck flips without overflow and downloads one PNG or the whole set', options, async t => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-social-'));
  const input = fileURLToPath(new URL('../docs/cases/explainer/p99-tail-latency.archify.md', import.meta.url));
  const result = await runFast(['explainer', 'cards', input, 'cards.html', '--png-dir', 'images', '--json'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const { cardCount, pngs, output } = JSON.parse(result.stdout);
  assert.equal(pngs.length, cardCount);
  assert.ok(cardCount > 3);
  for (const filename of pngs) {
    const bytes = fs.readFileSync(filename);
    assert.equal(bytes.toString('ascii', 1, 4), 'PNG');
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1080, 1440]);
  }
  const evaluate = await openPage(t, output);
  const errors = await evaluate(`(async () => {
    await ArchifySocialCards.ready;
    const errors = [];
    const select = document.getElementById('cards-preset');
    const click = id => document.getElementById('cards-' + id).click();
    const presets = [...select.options].map(option => option.value);
    if (presets.length !== 8 || !presets.includes('sketch') || !presets.includes('playbook')) errors.push('missing presets');
    for (const preset of presets) {
      select.value = preset;
      select.dispatchEvent(new Event('change'));
      for (const theme of ['light', 'dark']) {
        if (document.documentElement.dataset.theme !== theme) click('theme');
        const data = document.documentElement.dataset;
        if (data.theme !== theme || data.preset !== preset) errors.push('incorrect palette');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
        for (let i = 1; i <= ${cardCount}; i++) {
          const card = document.querySelector('.social-card:not([hidden])');
          const rect = card.getBoundingClientRect();
          const key = [preset, theme, i].join('/');
          if (Number(card.dataset.page) !== i || rect.width < 1 || Math.abs(rect.width / rect.height - .75) > .001) errors.push(key);
          for (const element of card.querySelectorAll('text, image')) {
            const box = element.getBoundingClientRect();
            if (box.left < rect.left || box.right > rect.right || box.top < rect.top || box.bottom > rect.bottom) errors.push(key + ' ' + element.textContent);
          }
          click('next');
        }
      }
    }
    click('prev');
    if (document.querySelector('.social-card:not([hidden])').dataset.page !== String(${cardCount - 1})) errors.push('previous');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    if (document.documentElement.scrollWidth > innerWidth) errors.push('page overflow');
    return errors;
  })()`);
  assert.deepEqual(errors, []);
  // Capture the actual download anchors without writing into a user's Downloads folder.
  const download = await evaluate(`(async () => {
    const blobs = new Map();
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); blobs.set(url, blob); return url; };
    const save = id => new Promise(resolve => {
      HTMLAnchorElement.prototype.click = function () { resolve({ blob: blobs.get(this.href), name: this.download }); };
      document.getElementById(id).click();
    });
    const png = await save('cards-png');
    const image = await createImageBitmap(png.blob);
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const art = document.querySelector('.social-card image').getBBox();
    const pixels = ctx.getImageData(art.x, art.y, art.width, art.height).data;
    let chartInk = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - pixels[i + 2]) > 50) chartInk++;
    }
    const zip = await save('cards-all');
    const end = new DataView(await zip.blob.slice(-22).arrayBuffer());
    return { png: [png.name, image.width, image.height], chartInk, zip: [zip.name, end.getUint32(0, true), end.getUint16(10, true)] };
  })()`);
  assert.deepEqual(download.png, ['card-01.png', 1080, 1440]);
  assert.ok(download.chartInk > 500, 'the chart must survive rasterization');
  assert.deepEqual(download.zip, ['cards.zip', 0x06054b50, cardCount]);
});
