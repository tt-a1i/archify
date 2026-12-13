import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { findChrome } from '../../archify/bin/visual-check.mjs';
import { runWithBrowserPool, startStaticSiteServer } from './helpers/browser-harness.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
const enabled = process.env.ARCHIFY_SITE_INTEGRATION === '1';
const root = path.resolve(process.env.ARCHIFY_SITE_ROOT || path.join(website, 'dist'));
const mount = process.env.ARCHIFY_SITE_BASE ?? '/archify';
const target = mount ? 'github' : 'cloudflare';
const output = path.join(website, '.browser-evidence', target);

test('real Chrome: MCO case stays readable and navigable in both languages, themes and narrow viewports', {
  skip: enabled ? false : 'Set ARCHIFY_SITE_INTEGRATION=1 and ARCHIFY_CHROME to run MCO case browser evidence.',
  timeout: 180000,
}, async () => {
  const chrome = findChrome();
  assert.ok(chrome, 'The requested agent guide gate requires usable Chrome.');
  const server = await startStaticSiteServer({ root, mount });
  fs.mkdirSync(output, { recursive: true });
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : null;
  const manifest = {
    capturedAt: new Date().toISOString(), target,
    checkoutSha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: website, encoding: 'utf8' }).trim(),
    pullRequestHead: event?.pull_request?.head?.sha || null,
    runId: process.env.GITHUB_RUN_ID || null,
    screenshots: [], navigation: [],
  };
  const saveManifest = () => fs.writeFileSync(path.join(output, 'mco-case-manifest.json'), JSON.stringify(manifest, null, 2));
  const scenarios = [1440, 390, 320].flatMap(width => ['en', 'zh'].map(lang => ({ width, lang })));
  try {
    const urlFor = (page, lang) => `http://127.0.0.1:${server.port}${mount}/${lang === 'zh' ? 'zh/' : ''}${page}${mount ? '.html' : ''}`;
    const results = await runWithBrowserPool(chrome, scenarios, 2, async (
      { width, lang },
      { browser, session, evaluate, settled, loadedAction, navigate, capturePng, assertSectionVisible },
    ) => {
      const screenshots = [];
      await browser.cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 768 }, session);
      await navigate(urlFor('cases/mco-runtime', lang));
      for (const theme of ['light', 'dark']) {
        await evaluate(`if (document.documentElement.dataset.theme !== ${JSON.stringify(theme)}) document.querySelector('[data-theme-toggle]').click()`);
        await settled();
        const reading = await evaluate(`(() => {
          const article = document.querySelector('.article-body');
          const failures = [];
          const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            if (!node.textContent.trim()) continue;
            for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
              const style = getComputedStyle(parent);
              if (style.visibility !== 'visible' || style.display === 'none' || Number(style.opacity) === 0) failures.push({ text: node.textContent.slice(0, 100), reason: 'hidden text' });
            }
            const range = document.createRange(); range.selectNodeContents(node);
            const rects = [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0);
            if (!rects.length) failures.push({ text: node.textContent.slice(0, 100), reason: 'text has no rendered bounds' });
            for (const rect of rects) {
              if (rect.left < -1 || rect.right > innerWidth + 1) failures.push({ text: node.textContent.slice(0, 100), reason: 'outside viewport horizontally' });
              for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
                const style = getComputedStyle(parent), box = parent.getBoundingClientRect();
                if (['hidden', 'clip'].includes(style.overflowX) && (rect.left < box.left - 1 || rect.right > box.right + 1)) failures.push({ text: node.textContent.slice(0, 100), reason: 'horizontal clipping' });
                if (['hidden', 'clip'].includes(style.overflowY) && (rect.top < box.top - 1 || rect.bottom > box.bottom + 1)) failures.push({ text: node.textContent.slice(0, 100), reason: 'vertical clipping' });
              }
            }
          }
          return { lang: document.documentElement.lang, theme: document.documentElement.dataset.theme, width: innerWidth, pageWidth: document.documentElement.scrollWidth, failures };
        })()`);
        // Capture bounded viewport tiles so long mobile source explanations and limits are not
        // silently cropped or squeezed into an unreadable full-page thumbnail.
        for (const region of ['opening', 'file-ownership', 'persistence-limits']) {
          const bounds = await evaluate(`(() => {
            const article = document.querySelector('.article-body');
            const start = ${JSON.stringify(region)} === 'opening' ? article.querySelector('h1') : document.getElementById(${JSON.stringify(region === 'file-ownership' ? 'case-file-writes' : 'case-persistence')});
            const end = document.getElementById(${JSON.stringify(region === 'opening' ? 'case-version-boundary' : region === 'file-ownership' ? 'case-persistence' : 'case-limits')});
            return { top: start.getBoundingClientRect().top + scrollY, bottom: (${JSON.stringify(region)} === 'persistence-limits' ? article.getBoundingClientRect().bottom : end.getBoundingClientRect().top) + scrollY, nav: document.querySelector('.site-nav').getBoundingClientRect().bottom };
          })()`);
          const inset = bounds.nav + 20;
          const step = 1000 - inset - 40;
          const tiles = Math.max(1, Math.ceil((bounds.bottom - bounds.top) / step));
          assert.ok(tiles <= 12, `${region}: unexpectedly unbounded article region`);
          for (let tile = 0; tile < tiles; tile++) {
            const receipt = await evaluate(`(async () => {
              scrollTo({ top: ${Math.max(0, bounds.top - inset + tile * step)}, behavior: 'instant' });
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              return { scrollY, viewport: { width: innerWidth, height: innerHeight }, lang: document.documentElement.lang, theme: document.documentElement.dataset.theme };
            })()`);
            const name = `mco-case-${lang}-${width}-${theme}-${region}-${tile + 1}.png`;
            const image = await capturePng();
            fs.writeFileSync(path.join(output, name), Buffer.from(image.data, 'base64'));
            screenshots.push({ file: name, width, height: 1000, lang, theme, region, tile: tile + 1, tiles, bounds, receipt, reading });
          }
        }
        assert.equal(reading.lang, lang === 'en' ? 'en' : 'zh-Hans');
        assert.equal(reading.theme, theme);
        assert.equal(reading.width, width);
        assert.ok(reading.pageWidth <= width + 1, 'no horizontal page overflow');
        assert.deepEqual(reading.failures, [], 'all article text remains visible and unclipped');
      }
      // Exercise real authored links, including section and locale continuity.
      await evaluate(`document.querySelector('.article-toc a[href$="#case-file-writes"]').click()`);
      await settled();
      assert.equal(await evaluate('location.hash'), '#case-file-writes');
      const tocPosition = await assertSectionVisible();
      await loadedAction(() => evaluate(`document.querySelector('[data-language-switch]').click()`));
      const other = lang === 'en' ? 'zh' : 'en';
      assert.equal(await evaluate('location.pathname'), new URL(urlFor('cases/mco-runtime', other)).pathname);
      assert.equal(await evaluate('document.documentElement.lang'), other === 'zh' ? 'zh-Hans' : 'en');
      assert.equal(await evaluate('location.hash'), '#case-file-writes');
      assert.equal(await evaluate('!!document.getElementById(location.hash.slice(1))'), true);
      const localePosition = await assertSectionVisible();
      await loadedAction(() => evaluate(`document.querySelector('.article-body a[href="cases/mco-runtime.architecture.html"]').click()`));
      assert.ok((await evaluate('location.pathname')).endsWith('/cases/mco-runtime.architecture.html'));
      assert.equal(await evaluate('!!document.querySelector("svg")'), true, 'existing linked artifact actually loads');
      const caseHref = `${lang === 'zh' ? 'zh/' : ''}cases/mco-runtime${mount ? '.html' : ''}`;
      await navigate(urlFor('gallery', lang));
      await loadedAction(() => evaluate(`document.querySelector('a[href="${caseHref}"]').click()`));
      assert.equal(await evaluate('location.pathname'), new URL(urlFor('cases/mco-runtime', lang)).pathname);
      await loadedAction(() => evaluate(`document.querySelector('.article-footer a').click()`));
      assert.equal(await evaluate('location.pathname'), new URL(urlFor('agent-diagrams', lang)).pathname);
      await loadedAction(() => evaluate(`document.querySelector('a[href="${caseHref}"]').click()`));
      assert.equal(await evaluate('location.pathname'), new URL(urlFor('cases/mco-runtime', lang)).pathname);
      return {
        screenshots,
        navigation: { width, lang, result: 'passed', tocPosition, localePosition, paths: ['toc', 'language with fragment', 'existing artifact loads SVG', 'gallery to case', 'case to agent guide', 'agent guide to case'] },
      };
    });
    for (const result of results) {
      manifest.screenshots.push(...result.screenshots);
      manifest.navigation.push(result.navigation);
    }
  } finally {
    saveManifest();
    await server.close();
  }
});
