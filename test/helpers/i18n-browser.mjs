import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { findChrome, runVisualCheck } from '../../archify/bin/visual-check.mjs';
import { createSharedVisualBrowser, forEachBrowserCase } from './isolated-visual-browser.mjs';
import { EXAMPLES, example, createLocaleFixture } from './i18n-fixture.mjs';

export const chromePath = process.env.ARCHIFY_CHROME ? findChrome() : null;
export const localeFixture = createLocaleFixture();
const pool = createSharedVisualBrowser(chromePath);
test.after(() => pool.close());

async function evaluate(browser, sessionId, expression, awaitPromise = false) {
  const response = await browser.cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  }, sessionId);
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description
      || response.exceptionDetails.text
      || 'browser evaluation failed');
  }
  return response.result?.value;
}

async function loadArtifact(browser, artifactPath) {
  const sessionId = await browser.sessionPromise;
  await browser.cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  }, sessionId);
  const loaded = browser.cdp.waitFor('Page.loadEventFired', sessionId);
  const navigation = await browser.cdp.send('Page.navigate', {
    url: pathToFileURL(artifactPath).href,
  }, sessionId);
  if (navigation.errorText) throw new Error(`Chrome navigation failed: ${navigation.errorText}`);
  await loaded;
  await evaluate(browser, sessionId, `new Promise(function (resolve) {
    requestAnimationFrame(function () { requestAnimationFrame(function () { resolve(true); }); });
  })`, true);
  return sessionId;
}

export async function assertLocalizedViewer(locale, expected) {
  await forEachBrowserCase(Object.keys(EXAMPLES), async (type, directory) => {
    const document = example(type);
    document.meta.locale = locale;
    const authoredTitle = expected.title(type);
    document.meta.title = authoredTitle;
    const result = await localeFixture.run(type, document, 'render', directory);
    assert.equal(result.status, 0, `${locale}/${type}: ${result.stderr || result.stdout}`);

    const browser = await pool.acquire();
    try {
      const sessionId = await loadArtifact(browser, result.output);
      const state = await evaluate(browser, sessionId, `(function () {
        var finderButton = document.getElementById('btn-node-finder');
        var routeButton = document.getElementById('btn-route-probe');
        var exportButton = document.getElementById('btn-export');
        finderButton.click();
        var finder = {
          hidden: document.getElementById('node-finder').hidden,
          title: document.getElementById('node-finder-title').textContent.trim(),
          searchLabel: document.getElementById('node-finder-input').getAttribute('aria-label')
        };
        document.getElementById('node-finder-close').click();
        routeButton.click();
        var route = {
          hidden: document.getElementById('route-probe').hidden,
          title: document.getElementById('route-probe-title').textContent.trim(),
          label: routeButton.getAttribute('aria-label')
        };
        routeButton.click();
        exportButton.click();
        var exportMenu = document.getElementById('export-menu');
        function pseudoContent(selector) {
          var content = getComputedStyle(document.querySelector(selector), '::after').content || '';
          return content.replace(/^["']|["']$/g, '');
        }
        var presetBadges = {};
        ['signal-flow', 'blueprint', 'editorial'].forEach(function (preset) {
          document.documentElement.setAttribute('data-preset', preset);
          presetBadges[preset] = {
            header: pseudoContent('.header-row'),
            plate: pseudoContent('.diagram-container')
          };
        });
        return {
          htmlLang: document.documentElement.lang,
          svgLang: document.querySelector('.diagram-container svg').getAttribute('lang'),
          heading: (document.querySelector('h1') || {}).textContent,
          toolbarLabel: document.querySelector('.diagram-nav').getAttribute('aria-label'),
          finder: finder,
          route: route,
          exportMenuOpen: exportMenu.classList.contains('open'),
          exportLabel: exportButton.getAttribute('aria-label'),
          exportMenuLabel: exportMenu.getAttribute('aria-label'),
          exportMenuText: exportMenu.textContent,
          presetBadges: presetBadges
        };
      })()`);

      assert.equal(state.htmlLang, locale, `${locale}/${type}`);
      assert.equal(state.svgLang, locale, `${locale}/${type}`);
      // Authored copy stays verbatim while the surrounding chrome localizes.
      assert.equal(state.heading, authoredTitle, `${locale}/${type}: authored heading changed`);
      assert.equal(state.toolbarLabel, expected.toolbarLabel, `${locale}/${type}`);
      assert.deepEqual(state.finder, expected.finder, `${locale}/${type}`);
      assert.deepEqual(state.route, expected.route, `${locale}/${type}`);
      assert.equal(state.exportMenuOpen, true, `${locale}/${type}`);
      assert.equal(state.exportLabel, expected.exportLabel, `${locale}/${type}`);
      assert.equal(state.exportMenuLabel, expected.exportMenuLabel, `${locale}/${type}`);
      assert.match(state.exportMenuText, expected.exportMenuText, `${locale}/${type}`);
      assert.deepEqual(state.presetBadges, expected.presetBadges, `${locale}/${type}`);

      const shareCardFailure = await evaluate(browser, sessionId, `(async function () {
        var originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function () { return null; };
        try {
          var edge = document.querySelector('.diagram-container svg [data-edge-from][data-edge-to]');
          Archify.routeProbe.begin({ source: edge.getAttribute('data-edge-from'), focusNode: false });
          Archify.routeProbe.choose(edge.getAttribute('data-edge-to'), { updateUrl: false });
          await Archify.exportMenu.shareCard({ variant: 'route' });
          return { rejected: false, message: '' };
        } catch (error) {
          return { rejected: true, message: String(error && error.message || error) };
        } finally {
          HTMLCanvasElement.prototype.getContext = originalGetContext;
        }
      })()`, true);
      assert.deepEqual(shareCardFailure, {
        rejected: true,
        message: expected.shareCardFailure,
      }, `${locale}/${type}`);
    } finally {
      await browser.close();
    }

    // Keep every locale/type's real viewport, theme, font and capture checks.
    // The delivered fixtures in i18n-browser retain the public visual-check CLI receipt
    // contract; this matrix calls the same checker without another CLI process.
    const visual = await runVisualCheck({
      artifactPath: result.output, chromePath,
      browserFactory: () => pool.acquire(),
    });
    assert.ok([0, 1].includes(visual.exitCode), `${locale}/${type}: ${JSON.stringify(visual.receipt)}`);
    const receipt = visual.receipt;
    assert.equal(receipt.visualReview, 'pending', `${locale}/${type}`);
    assert.equal(receipt.chrome.status, 'available', `${locale}/${type}`);
    assert.equal(receipt.readability.status, 'pass', `${locale}/${type}`);
    assert.equal(receipt.viewerChrome.status, 'pass', `${locale}/${type}`);
    assert.equal(receipt.captures.status, 'pass', `${locale}/${type}`);
    assert.equal(
      receipt.containment.viewports.every((viewport) => viewport.overflowX === false),
      true,
      `${locale}/${type}: localized Viewer introduced horizontal overflow`,
    );
  });
}
