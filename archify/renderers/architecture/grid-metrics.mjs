// The public grid helper runs in the browser too. Measure at the rendered
// font sizes without importing the renderer's Node-only text context.
export const stationGaps = { start: 12, tip: 20, border: 8, verticalStart: 10, verticalTip: 18 };
// Wrap at the ordinary gap. Allow an indivisible path segment up to
// one extra departure inset before asking the router for a detour.
const preferredGapX = 132;
export const maxGapX = preferredGapX + stationGaps.start;
export const gridMargin = 40;

export function gridBoundaryInsets(pad) {
  return pad === undefined ? { side: 24, top: 38, bottom: 20 }
    : { side: pad, top: Math.max(pad, 24), bottom: 20 };
}

export function cardHeight(c) {
  return c.tag ? 80 : c.sublabel ? 66 : 56;
}

// A CJK character takes a full em, a monospace Latin glyph about 0.61.
// Reserve the icon column once, independently of the number of text rows.
function advance(text, font) {
  let em = 0;
  for (const ch of text ?? '') em += /[\x20-\x7e]/.test(ch) ? 0.62 : 1;
  return em * font;
}

export function gridCardSize(c) {
  const drilldown = c.href || c.drilldowns?.length;
  // Long subtitles can use the full second baseline under the icon.
  // Keep room for two lines before falling back to normal fit diagnostics.
  const inset = drilldown ? 62 : 48;
  const subtitle = advance(c.sublabel, 11);
  const width = Math.max(
    c.sublabel || c.tag ? 180 : 120,
    advance(c.label, 14) + (c.brand ? 68 : 48),
    Math.min(192, subtitle + inset), subtitle / 2 + inset,
    advance(c.tag, 10) + inset,
  );
  return [Math.min(Math.ceil(width), 256), Math.max(cardHeight(c), c.sublabel && drilldown ? 72 : 60)];
}

let words;
function captionLines(text, budget) {
  const total = advance(text, 11);
  if (total <= budget) return [text];
  words ??= new Intl.Segmenter('und', { granularity: 'word' });
  let best = Infinity, cut, offset = 0;
  // Keep separators for copying. Prefer spaces and dictionary boundaries
  // over a slash inside a path, and keep the slash with its segment.
  for (const { index, segment } of words.segment(text)) {
    const left = offset;
    offset += advance(segment, 11);
    const before = text[index - 1], after = text[index];
    if (!index || /[\s。，、；：,.;:!?）)]/u.test(after) || /[/(（]/u.test(before)) continue;
    if (/[-\w.]/.test(before) && /[-\w.]/.test(after)) continue;
    const penalty = /\s/.test(before) ? 0 : after === '/' ? budget : 20;
    const cost = Math.max(left, total - left) + penalty;
    if (cost < best) {
      best = cost;
      cut = index;
    }
  }
  return cut ? [text.slice(0, cut), text.slice(cut)] : [text];
}

export function gridStation(edge, horizontal) {
  const prefix = edge.change && edge.change !== 'unchanged' ? 12 : 0;
  const padding = 14 + prefix;
  const budget = horizontal ? preferredGapX - 2 * stationGaps.tip - padding : preferredGapX - padding;
  const parts = captionLines(edge.label, budget);
  const height = 16 * parts.length + 6;
  const width = Math.max(2 * height, ...parts.map(line => Math.ceil(advance(line, 11)) + padding));
  return { parts, width, height };
}
