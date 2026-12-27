import { textUnits } from './utils.mjs';
import { nodeTextFit } from './text-fit.mjs';

// Executed on a blank Chromium page. Only the installed font rules and
// font stack are copied. Authored strings enter the DOM as text, never HTML.
async function advances(fonts, family, values, factor) {
  const style = document.createElement('style');
  style.textContent = fonts;
  document.head.appendChild(style);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const text = document.createElementNS(ns, 'text');
  text.style.whiteSpace = 'pre';
  text.style.fontFamily = family;
  svg.append(text);
  document.body.append(svg);
  const widths = values.map(() => 0);
  for (const size of [11, 13, 14.5]) {
    for (const weight of [400, 750]) {
      text.style.fontSize = size + 'px';
      text.style.fontWeight = weight;
      await document.fonts.load(weight + ' ' + size + 'px "JetBrains Mono"', values.join(''));
      await document.fonts.ready;
      values.forEach((value, index) => {
        text.textContent = value;
        widths[index] = Math.max(widths[index], text.getComputedTextLength() / (size * factor));
      });
    }
  }
  return widths;
}

// Bound the browser probe independently of diagram size. Only CJK
// advances can change, and only for this compilation's layout estimates.
export async function measureGlyphs(labels, template, env) {
  const glyphs = new Set();
  for (const label of labels) {
    if (!label) continue;
    for (const ch of label) {
      if (/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) glyphs.add(ch);
      if (glyphs.size > 512) return;
    }
  }
  if (!glyphs.size) return;
  const fonts = template.match(/<style id="archify-fonts">([\s\S]*?)<\/style>/)?.[1];
  const family = template.match(/svg\s*\{\s*font-family:\s*([^;]+);/)?.[1];
  if (!fonts || !family) return;
  const { findChrome, ChromeVisualBrowser } = await import('../../bin/visual-check-browser.mjs');
  const chrome = findChrome({ env });
  if (!chrome) return;
  const browser = new ChromeVisualBrowser(chrome, { env });
  try {
    const values = [...glyphs];
    const args = [fonts, family, values, nodeTextFit.widthFactor].map(value => JSON.stringify(value)).join(',');
    const { result } = await browser.cdp.send('Runtime.evaluate', {
      expression: '(' + advances.toString() + ')(' + args + ')', awaitPromise: true, returnByValue: true,
    }, await browser.sessionPromise);
    const widths = result?.value;
    if (widths?.length !== values.length || !widths.every(n => Number.isFinite(n) && n > 0)) return;
    const advancesByGlyph = new Map(values.map((ch, i) => [ch, widths[i]]));
    return value => {
      let units = textUnits(value);
      for (const ch of value) {
        if (advancesByGlyph.has(ch)) units += advancesByGlyph.get(ch) - textUnits(ch);
      }
      return units;
    };
  } finally {
    await browser.close();
  }
}
