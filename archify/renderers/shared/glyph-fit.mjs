import { rendererContext } from './renderer-context.mjs';
import { textUnits } from './utils.mjs';

// Width estimates are for layout only. Diagnostic units, schema limits and
// the independent final browser checks never consult this map.
export function layoutUnits(value) {
  const widths = rendererContext()?.glyphWidths;
  if (!widths || !value) return textUnits(value);
  if (widths.has(value)) return widths.get(value);
  let total = 0;
  for (const ch of value) total += widths.get(ch) ?? textUnits(ch);
  return total;
}

// Executed on a blank Chromium page. Only the installed font rules and
// font stack are copied. Authored strings enter the DOM as text, never HTML.
async function advances(fonts, family, values) {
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
  for (const size of [10, 12]) {
    for (const weight of [400, 700]) {
      text.style.fontSize = size + 'px';
      text.style.fontWeight = weight;
      await document.fonts.load(weight + ' ' + size + 'px "JetBrains Mono"', values.join(''));
      await document.fonts.ready;
      values.forEach((value, index) => {
        text.textContent = value;
        widths[index] = Math.max(widths[index], text.getComputedTextLength() / (size * 0.6));
      });
    }
  }
  return widths;
}

export async function measureGlyphs({ diagram, template }, env) {
  const { overBudgetText } = await import('./text-budgets.mjs');
  const strings = new Set();
  for (const { subject } of overBudgetText(diagram)) {
    const value = subject.path.slice(1).split('/').reduce((obj, key) => obj?.[key], diagram);
    if (!value || value.length > 512) continue;
    strings.add(value);
    for (const ch of value) strings.add(ch);
  }
  if (!strings.size) return;
  const fonts = template.match(/<style id="archify-fonts">([\s\S]*?)<\/style>/)?.[1];
  const family = template.match(/svg\s*\{\s*font-family:\s*([^;]+);/)?.[1];
  if (!fonts || !family) return;
  const { findChrome, ChromeVisualBrowser } = await import('../../bin/visual-check-browser.mjs');
  const chrome = findChrome({ env });
  if (!chrome) return;
  const browser = new ChromeVisualBrowser(chrome, { env });
  try {
    const values = [...strings];
    const args = [fonts, family, values].map(value => JSON.stringify(value)).join(',');
    const { result } = await browser.cdp.send('Runtime.evaluate', {
      expression: '(' + advances.toString() + ')(' + args + ')', awaitPromise: true, returnByValue: true,
    }, await browser.sessionPromise);
    const widths = result?.value;
    if (widths?.length !== values.length || !widths.every(n => Number.isFinite(n) && n >= 0)) return;
    return new Map(values.map((v, i) => [v, widths[i]]));
  } finally {
    await browser.close();
  }
}
