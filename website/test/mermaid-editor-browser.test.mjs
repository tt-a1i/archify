import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../../archify/bin/visual-check.mjs';
import { createBrowserHelpers, startStaticSiteServer } from './helpers/browser-harness.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
const enabled = process.env.ARCHIFY_SITE_INTEGRATION === '1';
const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const root = path.resolve(process.env.ARCHIFY_SITE_ROOT || path.join(website, cloudflare ? 'dist-cloudflare' : 'dist'));
const mount = process.env.ARCHIFY_SITE_BASE ?? (cloudflare ? '' : '/archify');

test('real Chrome: mermaid editor renders visible, properly scaled SVGs across presets, languages, themes and viewports', {
  skip: enabled ? false : 'Set ARCHIFY_SITE_INTEGRATION=1 and ARCHIFY_CHROME to run mermaid editor browser verification.',
  timeout: 120000,
}, async () => {
  const chrome = findChrome();
  assert.ok(chrome, 'Mermaid editor browser test requires usable Chrome.');
  const server = await startStaticSiteServer({ root, mount });
  let browser;
  try {
    browser = new ChromeVisualBrowser(chrome);
    const { session, evaluate, settled, navigate } = await createBrowserHelpers(browser);
    const urlFor = lang => `http://127.0.0.1:${server.port}${mount}/${lang === 'zh' ? 'zh/' : ''}mermaid-editor${mount ? '.html' : ''}`;

    const inspectSvg = () => evaluate(`(() => {
      const svg = document.querySelector('.archify-stage svg');
      const vp = document.querySelector('.me-viewport');
      const sr = svg?.getBoundingClientRect();
      const vpr = vp?.getBoundingClientRect();
      const vb = svg?.getAttribute('viewBox')?.trim().split(/[\\s,]+/).map(Number);
      const wrap = document.querySelector('.me-stage-transform');
      const zoomText = document.querySelector('.me-zoom-controls span')?.textContent?.trim();
      return {
        hasSvg: Boolean(svg),
        widthAttr: svg?.getAttribute('width'),
        heightAttr: svg?.getAttribute('height'),
        viewBox: vb && vb.length === 4 ? vb : null,
        svgRect: sr ? { left: sr.left, right: sr.right, top: sr.top, bottom: sr.bottom, width: sr.width, height: sr.height } : null,
        vpRect: vpr ? { left: vpr.left, right: vpr.right, top: vpr.top, bottom: vpr.bottom, width: vpr.width, height: vpr.height } : null,
        transform: wrap?.style.transform || '',
        zoomText,
        pageOverflow: document.documentElement.scrollWidth - innerWidth,
        status: document.querySelector('.me-status-bar')?.textContent?.trim() || '',
        errorHidden: document.querySelector('.me-error-box')?.hidden ?? true,
        theme: document.querySelector('.archify-stage')?.getAttribute('data-theme'),
      };
    })()`);

    const assertSvgHealthy = (info, label) => {
      assert.equal(info.hasSvg, true, `${label}: SVG element exists`);
      assert.equal(info.errorHidden, true, `${label}: no error banner shown`);
      assert.ok(info.viewBox && info.viewBox[2] > 0 && info.viewBox[3] > 0, `${label}: finite positive viewBox`);
      assert.ok(Number(info.widthAttr) > 0, `${label}: explicit numeric width attribute`);
      assert.ok(Number(info.heightAttr) > 0, `${label}: explicit numeric height attribute`);
      assert.ok(info.svgRect.width > 100 && info.svgRect.height > 100, `${label}: rendered SVG is non-zero (${info.svgRect.width}x${info.svgRect.height})`);
      const expectedRatio = info.viewBox[2] / info.viewBox[3];
      const actualRatio = info.svgRect.width / info.svgRect.height;
      assert.ok(Math.abs(expectedRatio - actualRatio) < 0.05, `${label}: SVG preserves viewBox aspect ratio (${actualRatio.toFixed(3)} vs ${expectedRatio.toFixed(3)})`);
      assert.ok(
        info.svgRect.left >= info.vpRect.left - 2
          && info.svgRect.right <= info.vpRect.right + 2
          && info.svgRect.top >= info.vpRect.top - 2
          && info.svgRect.bottom <= info.vpRect.bottom + 2,
        `${label}: fitted SVG stays inside preview viewport (${JSON.stringify(info.svgRect)} within ${JSON.stringify(info.vpRect)})`,
      );
      assert.ok(info.pageOverflow <= 1, `${label}: no horizontal page overflow (${info.pageOverflow}px)`);
    };

    const scenarios = [
      { lang: 'en', width: 1360, height: 900, mobile: false, switchAll: true },
      { lang: 'zh', width: 1360, height: 900, mobile: false, switchAll: false },
      { lang: 'en', width: 390, height: 844, mobile: true, switchAll: false },
      { lang: 'zh', width: 390, height: 844, mobile: true, switchAll: false },
    ];

    for (const scenario of scenarios) {
      await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
        width: scenario.width,
        height: scenario.height,
        deviceScaleFactor: 1,
        mobile: scenario.mobile,
      }, session);
      await navigate(urlFor(scenario.lang));
      await settled();
      const scenarioLabel = `${scenario.lang} ${scenario.width}x${scenario.height}`;
      const initial = await inspectSvg();
      assertSvgHealthy(initial, `${scenarioLabel} initial`);

      if (scenario.switchAll) {
        const presetCount = await evaluate('document.querySelectorAll(".me-preset-chip").length');
        assert.equal(presetCount, 7, 'all 7 starter diagram presets are present');
        for (let i = 0; i < presetCount; i++) {
          const presetName = await evaluate(`(() => {
            const btn = document.querySelectorAll('.me-preset-chip')[${i}];
            btn.click();
            return btn.querySelector('strong')?.textContent?.trim() || String(${i});
          })()`);
          await settled();
          assertSvgHealthy(await inspectSvg(), `${scenarioLabel} preset[${i}] ${presetName}`);
        }

        // Verify light/dark toggle and zoom/fit controls remain functional.
        await evaluate(`[...document.querySelectorAll('.me-toolbar .me-pill-btn')].find(b => b.textContent.trim() === 'Dark')?.click()`);
        await settled();
        assert.equal((await inspectSvg()).theme, 'dark');
        await evaluate(`[...document.querySelectorAll('.me-toolbar .me-pill-btn')].find(b => b.textContent.trim() === 'Light')?.click()`);
        await settled();
        assert.equal((await inspectSvg()).theme, 'light');

        const beforeZoom = await inspectSvg();
        await evaluate(`document.querySelector('[aria-label="Zoom in"]').click()`);
        await settled();
        const afterZoomIn = await inspectSvg();
        assert.notEqual(afterZoomIn.zoomText, beforeZoom.zoomText, 'zoom in updates percentage');
        assert.ok(afterZoomIn.svgRect.width > beforeZoom.svgRect.width, 'zoom in enlarges rendered SVG');
        await evaluate(`[...document.querySelectorAll('.me-zoom-controls button')].at(-1).click()`);
        await settled();
        assert.equal((await inspectSvg()).zoomText, beforeZoom.zoomText, 'Fit restores fitted zoom');
      }
    }
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
});
