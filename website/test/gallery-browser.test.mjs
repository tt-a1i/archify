import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { ChromeVisualBrowser, findChrome } from '../../archify/bin/visual-check.mjs';
import { CASES } from '../src/data/gallery-presentation.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
const enabled = process.env.ARCHIFY_SITE_INTEGRATION === '1';
const root = path.resolve(process.env.ARCHIFY_SITE_ROOT || path.join(website, 'dist'));
const mount = process.env.ARCHIFY_SITE_BASE ?? '/archify';
const target = mount ? 'github' : 'cloudflare';
const output = path.join(website, '.browser-evidence', target);

test('real Chrome: gallery evidence limits and life-card entry points stay readable and usable', {
  skip: enabled ? false : 'Set ARCHIFY_SITE_INTEGRATION=1 and ARCHIFY_CHROME to run gallery browser evidence.',
  timeout: 180000,
}, async () => {
  const chrome = findChrome();
  assert.ok(chrome, 'The requested gallery gate requires usable Chrome.');
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (mount && !url.pathname.startsWith(`${mount}/`)) return response.writeHead(404).end();
    let relative = url.pathname.slice(mount.length).replace(/^\/+/, '') || 'index.html';
    // Resolve actual static HTML routes, never an SPA fallback.
    if (!path.extname(relative) && fs.existsSync(path.join(root, `${relative}.html`))) relative += '.html';
    const file = path.resolve(root, relative);
    if (!file.startsWith(`${root}${path.sep}`)) return response.writeHead(404).end();
    try {
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
      response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      response.end(fs.readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  let browser;
  fs.mkdirSync(output, { recursive: true });
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : null;
  const manifest = {
    capturedAt: new Date().toISOString(), target,
    checkoutSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: website, encoding: 'utf8' }).trim(),
    pullRequestHead: event?.pull_request?.head?.sha || null,
    runId: process.env.GITHUB_RUN_ID || null,
    screenshots: [], navigation: [], entryPoints: [],
  };
  const saveManifest = () => fs.writeFileSync(path.join(output, 'gallery-manifest.json'), JSON.stringify(manifest, null, 2));
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = new ChromeVisualBrowser(chrome);
    const session = await browser.sessionPromise;
    const evaluate = async expression => {
      const result = await browser.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
      assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const settled = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const loadedAction = async action => {
      const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
      loaded.catch(() => {});
      await action();
      await loaded;
      await evaluate('document.fonts.ready');
    };
    const urlFor = lang => `http://127.0.0.1:${server.address().port}${mount}/${lang === 'zh' ? 'zh/' : ''}gallery${mount ? '.html' : ''}`;
    const navigate = url => loadedAction(() => browser.cdp.send('Page.navigate', { url }, session));
    await browser.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, session);
    for (const width of [1440, 390, 320]) for (const lang of ['en', 'zh']) {
      await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 768 }, session);
      await navigate(urlFor(lang));
      for (const theme of ['light', 'dark']) {
        await evaluate(`(async () => {
          if (document.documentElement.dataset.theme !== ${JSON.stringify(theme)}) document.querySelector('[data-theme-toggle]').click();
          // Finish finite theme transitions before inspecting their actual appearance.
          await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})));
        })()`);
        for (const region of ['limit', 'life-0', 'life-1', 'life-2', 'life-3']) {
          const selector = region === 'limit' ? '#gallery-evidence-limit' : `.life-section:not(#pages) .life-card:nth-child(${Number(region.slice(-1)) + 1})`;
          await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`);
          await settled();
          const receipt = await evaluate(`(() => {
            const region = document.querySelector(${JSON.stringify(selector)});
            const nodes = ${JSON.stringify(region)} === 'limit' ? [region] : [...region.querySelectorAll('.life-q, .life-links a')];
            return { lang: document.documentElement.lang, theme: document.documentElement.dataset.theme, width: innerWidth, pageWidth: document.documentElement.scrollWidth,
              nodes: nodes.map(node => { const r = node.getBoundingClientRect(), style = getComputedStyle(node); return {
                text: node.innerText, href: node.getAttribute('href'), height: r.height,
                visible: style.visibility === 'visible' && Number(style.opacity) === 1 && r.width > 0 && r.height > 0,
                fits: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= document.querySelector('.site-nav').getBoundingClientRect().bottom && r.bottom <= innerHeight,
                reachable: !node.href || document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('a') === node
              }; }) };
          })()`);
          const name = `gallery-${lang}-${width}-${theme}-${region}.png`;
          const image = await browser.cdp.send('Page.captureScreenshot', { format: 'png' }, session);
          fs.writeFileSync(path.join(output, name), Buffer.from(image.data, 'base64'));
          manifest.screenshots.push({ file: name, width, lang, theme, region, receipt }); saveManifest();
          assert.equal(receipt.lang, lang === 'zh' ? 'zh-Hans' : 'en');
          assert.equal(receipt.theme, theme);
          assert.ok(receipt.pageWidth <= width + 1, `${name}: no page overflow`);
          assert.equal(receipt.nodes.length, region === 'limit' ? 1 : 3);
          for (const node of receipt.nodes) {
            assert.ok(node.visible && node.fits && node.reachable, `${name}: readable and reachable ${node.text}`);
            if (node.href) assert.ok(node.height >= 44, `${name}: touch target`);
          }
        }
      }
      for (const [index, type] of ['workflow', 'lifecycle', 'dataflow', 'sequence'].entries()) {
        const card = await evaluate(`(() => {
          const card = document.querySelectorAll('.life-section:not(#pages) .life-card')[${index}];
          return {
            primary: card.querySelector('.life-links a.primary')?.getAttribute('href') || null,
            links: [...card.querySelectorAll('.life-links a')].map(link => ({ href: link.getAttribute('href'), target: link.target })),
          };
        })()`);
        manifest.entryPoints.push({ width, lang, type, card }); saveManifest();
        assert.ok(card.primary, `${lang} ${width} ${type}: life card offers a primary artifact link`);
        assert.equal(card.links.length, 2, `${lang} ${width} ${type}: artifact and source stay reachable`);
        for (const link of card.links) {
          assert.equal(link.target, '_blank', `${lang} ${width} ${type}: artifact opens without leaving the gallery`);
          const file = path.join(root, link.href.split('?')[0]);
          assert.ok(file.startsWith(`${root}${path.sep}`) && fs.existsSync(file), `${link.href} is a built artifact`);
        }
      }
      for (const entry of CASES) {
        const cardSelector = `#proof-${entry.id}`;
        const expected = `[${entry.titleEn} — interactive diagram](https://archify.si/gallery/artifacts/${entry.output.replace(/\.html$/, '')})`;
        const citation = await evaluate(`(() => { const button = document.querySelector(${JSON.stringify(cardSelector)} + ' [data-copy-markdown]'); return { text: button.dataset.copyMarkdown, label: button.textContent, statusId: button.getAttribute('aria-describedby'), role: document.getElementById(button.getAttribute('aria-describedby')).getAttribute('role') }; })()`);
        manifest.citations ||= [];
        manifest.citations.push({ width, lang, id: entry.id, ...citation });
        assert.equal(citation.text, expected);
        assert.equal(citation.label, lang === 'zh' ? '复制 Markdown 引用' : 'Copy Markdown link');
        assert.equal(citation.role, 'status');
        assert.ok(!/[?&](utm_|gclid|fbclid)/i.test(citation.text));
        for (const [api, fallback] of [['success', 'false'], ['missing', 'true'], ['missing', 'false'], ['reject', 'true']]) {
          const receipt = await evaluate(`(async () => {
            const button = document.querySelector(${JSON.stringify(cardSelector)} + ' [data-copy-markdown]');
            const status = document.getElementById(button.getAttribute('aria-describedby'));
            const writes = [], legacy = [];
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: ${JSON.stringify(api)} === 'missing' ? undefined : { writeText: async text => { writes.push(text); if (${JSON.stringify(api)} === 'reject') throw Error('denied'); } } });
            document.execCommand = command => { legacy.push({ command, text: document.activeElement.value }); return ${JSON.stringify(fallback)} === 'true'; };
            status.textContent = '';
            const details = button.closest('.card-cite').querySelector('.card-cite-details');
            const manual = details.querySelector('code');
            details.open = true;
            const range = document.createRange(); range.selectNodeContents(manual);
            const manualReceipt = { text: manual.textContent, visible: manual.getClientRects().length > 0, selectable: range.getClientRects().length > 0 && getComputedStyle(manual).userSelect !== 'none' };
            details.open = false;
            button.scrollIntoView({ block: 'center', behavior: 'instant' }); button.focus({ preventScroll: true });
            const before = { scroll: scrollY };
            button.click();
            for (let i = 0; !status.textContent && i < 30; i++) await new Promise(resolve => setTimeout(resolve, 10));
            return { writes, legacy, status: status.textContent, statusVisible: status.getBoundingClientRect().width > 10 && getComputedStyle(status).clipPath === 'none', focus: document.activeElement === button, scrollDelta: scrollY - before.scroll, overflow: document.documentElement.scrollWidth - innerWidth, areas: document.querySelectorAll('textarea').length, manual: manualReceipt };
          })()`);
          const ok = api === 'success' || fallback === 'true';
          assert.deepEqual(receipt.writes, api === 'missing' ? [] : [expected]);
          assert.deepEqual(receipt.legacy, api === 'success' ? [] : [{ command: 'copy', text: expected }]);
          assert.equal(receipt.status, lang === 'zh' ? (ok ? '已复制到剪贴板。' : '复制失败，请手动选择文本。') : (ok ? 'Copied to clipboard.' : 'Copy failed. Select the text manually.'));
          assert.equal(receipt.statusVisible, true, `${lang}/${width}/${entry.id}: populated copy status must be visible`);
          assert.equal(receipt.focus, true); assert.equal(receipt.areas, 0); assert.equal(receipt.scrollDelta, 0);
          assert.deepEqual(receipt.manual, { text: expected, visible: true, selectable: true });
          assert.ok(receipt.overflow <= 0, `${lang}/${width}/${entry.id}: citation overflow ${receipt.overflow}px`);
          if (api === 'success' && entry.id === 'cache-miss') {
            const image = await browser.cdp.send('Page.captureScreenshot', { format: 'png' }, session);
            fs.writeFileSync(path.join(output, `gallery-citation-${lang}-${width}.png`), Buffer.from(image.data, 'base64'));
          }
        }
        saveManifest();
      }
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
