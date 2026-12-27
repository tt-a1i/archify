import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const chromeConfigured = Object.prototype.hasOwnProperty.call(process.env, 'ARCHIFY_CHROME');
const chromePath = chromeConfigured ? findChrome() : null;
if (chromeConfigured && !chromePath) {
  throw new Error(`ARCHIFY_CHROME does not resolve to an executable browser: ${process.env.ARCHIFY_CHROME}`);
}

// A slash-joined enumeration is ordinary authored prose with no break
// opportunity, so it sets the card's min-content width. Four and five cards
// exercise both rail densities reported in #617.
const UNBREAKABLE = 'ingest/normalize/enrich/dedupe/partition/compact/publish/verify';

function fixture(cardCount, output) {
  const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json'), 'utf8'));
  const cards = source.cards.slice(0, 3);
  const extra = [
    { dot: 'amber', title: 'Pipelines', items: [UNBREAKABLE, 'Nightly backfill replays the same stages'] },
    { dot: 'violet', title: 'Observability', items: ['traces/metrics/logs/profiles/exemplars/alerts', 'One dashboard per service'] },
  ];
  return {
    ...source,
    meta: { ...source.meta, output },
    cards: [...cards, ...extra].slice(0, cardCount),
  };
}

test('reader cards keep an unbreakable note inside the viewport width', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cards-overflow-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const artifacts = {};
  for (const cardCount of [4, 5]) {
    const output = path.join(scratch, `cards-${cardCount}.html`);
    const input = path.join(scratch, `cards-${cardCount}.architecture.json`);
    fs.writeFileSync(input, JSON.stringify(fixture(cardCount, `cards-${cardCount}.html`)));
    execFileSync(process.execPath, [path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'), input, output]);
    artifacts[cardCount] = output;
  }

  const browser = new ChromeVisualBrowser(chromePath);
  try {
    const session = await browser.sessionPromise;
    const send = (method, params = {}) => browser.cdp.send(method, params, session);
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
      return result.result?.value;
    }
    // `Page.navigate` resolves when navigation starts, so measuring straight
    // after it can read the previous document or miss `.cards` entirely. Wait
    // for the load event, then for the reader's own settle signal.
    async function load(artifact) {
      const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
      loaded.catch(() => {});
      const navigation = await send('Page.navigate', { url: pathToFileURL(artifact).href });
      assert.equal(navigation.errorText, undefined, navigation.errorText);
      await loaded;
      await evaluate(`(async function () {
        for (var i = 0; i < 2; i += 1) {
          await Archify.readerLayout.whenStable();
          await Archify.viewerChromeLayout.whenStable();
        }
      })()`);
    }
    for (const [cardCount, artifact] of Object.entries(artifacts)) {
      for (const [width, height] of [[1440, 900], [1600, 1000], [1920, 1080]]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await load(artifact);
        const measured = await evaluate(`(function () {
          var rail = document.querySelector('.cards');
          return {
            railScroll: rail.scrollWidth,
            railClient: rail.clientWidth,
            noteRendered: document.body.textContent.indexOf(${JSON.stringify(UNBREAKABLE)}) !== -1,
            docScroll: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })()`);
        const where = `${cardCount} cards at ${width}x${height}`;
        assert.equal(measured.noteRendered, true, `the unbreakable note is missing, so ${where} proves nothing`);
        assert.ok(
          measured.railScroll <= measured.railClient,
          `cards rail overflows its container at ${where}: scrollWidth ${measured.railScroll} > clientWidth ${measured.railClient}`,
        );
        assert.ok(
          measured.docScroll <= measured.innerWidth,
          `page scrolls horizontally at ${where}: documentElement.scrollWidth ${measured.docScroll} > innerWidth ${measured.innerWidth}`,
        );
      }
    }
  } finally {
    await browser.close?.();
  }
});

test('Korean card prose keeps Hangul words together at narrow widths', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cards-korean-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json'), 'utf8'));
  const input = path.join(scratch, 'korean-cards.architecture.json');
  const artifact = path.join(scratch, 'korean-cards.html');
  fs.writeFileSync(input, JSON.stringify({
    ...source,
    meta: { ...source.meta, locale: 'ko', title: '배포 승인 워크플로', output: 'korean-cards.html' },
    cards: [
      { dot: 'rose', title: '되돌리기', items: ['카나리 단계에서 오류율이 1%를 넘으면 자동으로 롤백합니다.', '반려된 PR은 사유(코멘트)를 남기고 작성자에게 돌아갑니다.'] },
      { dot: 'cyan', title: '승인 기준', items: ['데이터베이스 마이그레이션·권한 변경이 있으면 2인 승인이 필요합니다.'] },
      { dot: 'amber', title: '파이프라인', items: [UNBREAKABLE] },
    ],
  }));
  execFileSync(process.execPath, [path.join(skillRoot, 'renderers/architecture/render-architecture.mjs'), input, artifact]);

  const browser = new ChromeVisualBrowser(chromePath);
  try {
    const session = await browser.sessionPromise;
    const send = (method, params = {}) => browser.cdp.send(method, params, session);
    async function evaluate(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
      return result.result?.value;
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 2, mobile: true });
    const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
    loaded.catch(() => {});
    const navigation = await send('Page.navigate', { url: pathToFileURL(artifact).href + '?theme=light' });
    assert.equal(navigation.errorText, undefined, navigation.errorText);
    await loaded;
    await evaluate(`(async function () {
      await document.fonts.ready;
      for (var i = 0; i < 2; i += 1) {
        await Archify.readerLayout.whenStable();
        await Archify.viewerChromeLayout.whenStable();
      }
    })()`);
    const measured = await evaluate(`(function () {
      function wordTops(root, word) {
        var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          var text = walker.currentNode, index = text.nodeValue.indexOf(word);
          if (index < 0) continue;
          var tops = [];
          for (var i = index; i < index + word.length; i += 1) {
            var range = document.createRange();
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            var rect = range.getBoundingClientRect();
            if (rect.width && rect.height) tops.push(Math.round(rect.top));
          }
          return tops;
        }
        return [];
      }
      var cards = Array.from(document.querySelectorAll('.card'));
      var korean = cards.find(function (card) { return card.textContent.indexOf('되돌리기') !== -1; });
      var rollback = wordTops(korean, '롤백합니다');
      return {
        lang: document.documentElement.lang,
        wordBreak: getComputedStyle(korean).wordBreak,
        rollbackTops: rollback,
        rollbackLines: new Set(rollback).size,
        docScroll: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        noteRendered: document.body.textContent.indexOf(${JSON.stringify(UNBREAKABLE)}) !== -1,
      };
    })()`);
    assert.equal(measured.lang, 'ko');
    assert.equal(measured.noteRendered, true, 'the unbreakable control must be present');
    assert.equal(measured.rollbackLines, 1, `the Hangul word must not split across lines: ${JSON.stringify(measured.rollbackTops)}`);
    assert.ok(measured.docScroll <= measured.innerWidth, `page overflows horizontally: ${measured.docScroll} > ${measured.innerWidth}`);
    assert.equal(measured.wordBreak, 'keep-all');
  } finally {
    await browser.close?.();
  }
});
