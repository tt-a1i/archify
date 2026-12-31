// The public grid helper runs in the browser too. Measure at the rendered
// font sizes without importing the renderer's Node-only text context.
export const stationGaps = { start: 12, tip: 20, border: 8, verticalStart: 10, verticalTip: 18 };
export const gridStationGaps = { start: 10, tip: 16, border: 6, verticalStart: 8, verticalTip: 15 };
// Wrap at the ordinary gap. Allow an indivisible path segment up to
// one extra departure inset before asking the router for a detour.
const preferredGapX = 108;
export const maxGapX = preferredGapX + 14;
export const gridMargin = 40;
export const gridTopMargin = 20;

export function gridBoundaryInsets(pad) {
  return pad === undefined ? { side: 18, top: 26, bottom: 18 }
    : { side: pad, top: Math.max(pad, 24), bottom: 18 };
}

export function cardHeight(c) {
  return c.tag ? 80 : c.sublabel ? 66 : 56;
}

const ZERO_WIDTH_OR_MARK_RE = /[\u200B-\u200F\u2060\uFE00-\uFE0F\uFEFF]|\p{Mark}/u;
const FULLWIDTH_RE = /[\u1100-\u115F\u231A-\u231B\u2329-\u232A\u23E9-\u23EC\u23F0\u23F3\u25FD-\u25FE\u2614-\u2615\u2630-\u2637\u2648-\u2653\u267F\u268A-\u268F\u2693\u26A1\u26AA-\u26AB\u26BD-\u26BE\u26C4-\u26C5\u26CE\u26D4\u26EA\u26F2-\u26F3\u26F5\u26FA\u26FD\u2705\u270A-\u270B\u2728\u274C\u274E\u2753-\u2755\u2757\u2795-\u2797\u27B0\u27BF\u2B1B-\u2B1C\u2B50\u2B55\u2E80-\uA4CF\uA960-\uA97C\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF01-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18DFF}\u{1AFF0}-\u{1AFFF}\u{1B000}-\u{1B2FF}\u{1F000}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;

// A CJK/fullwidth character takes a full em, Latin/accented/narrow glyphs
// about 0.62em, and combining marks or variation selectors add no width.
// Reserve the icon column once, independently of the number of text rows.
function advance(text, font) {
  let em = 0;
  for (const ch of text ?? '') {
    if (ZERO_WIDTH_OR_MARK_RE.test(ch)) continue;
    em += FULLWIDTH_RE.test(ch) ? 1 : 0.62;
  }
  return em * font;
}

export function gridCardSize(c, { dense = false, fourCol = false, compactRows = false } = {}) {
  const drilldown = c.href || c.drilldowns?.length;
  const rich = Boolean(c.sublabel || c.tag);
  // Rich adaptive-grid cards pair a 36px rounded-square icon tile with
  // an aligned single-line title + subtitle column (~74px horizontal chrome).
  const chrome = rich ? (dense ? (drilldown ? 80 : 66) : (drilldown ? 88 : 74)) : (drilldown ? 62 : 48);
  const subtitle = advance(c.sublabel, dense ? 11 : 11.5);
  const richFloor = dense ? 192 : (fourCol ? 216 : 220);
  const subtitleCap = dense ? 198 : (fourCol ? 226 : 244);
  const maxWidth = fourCol ? 228 : 256;
  const width = Math.max(
    rich ? richFloor : 120,
    advance(c.label, 14) + (c.brand ? chrome + 20 : chrome),
    Math.min(subtitleCap, subtitle + chrome), subtitle / 2 + chrome,
    advance(c.tag, 10) + chrome,
  );
  const baseSublabelH = compactRows ? 70 : 76;
  const height = c.tag ? (compactRows ? 80 : 86) : c.sublabel ? (drilldown ? baseSublabelH + 2 : baseSublabelH) : 60;
  return [Math.min(Math.ceil(width), maxWidth), height];
}

let words;
function captionLines(text, budget) {
  const total = advance(text, 11);
  if (total <= budget) return [text];
  words ??= new Intl.Segmenter('zh', { granularity: 'word' });
  let best = Infinity, cut, offset = 0;
  // Keep separators for copying. Prefer spaces, Chinese conjunctions, and
  // dictionary boundaries over a slash inside a path.
  for (const { index, segment } of words.segment(text)) {
    const left = offset;
    offset += advance(segment, 11);
    const before = text[index - 1], after = text[index];
    if (!index || /[\s。，、；：,.;:!?）)]/u.test(after) || /[/(（]/u.test(before)) continue;
    if (/[-\w.]/.test(before) && /[-\w.]/.test(after)) continue;
    const penalty = /\s/.test(before) ? 0
      : /[与和或并及·]/u.test(after) ? 4
        : after === '/' ? budget : 20;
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
  const padding = 18 + prefix;
  const budget = horizontal ? preferredGapX - 2 * gridStationGaps.tip - padding + 10 : preferredGapX - padding;
  const parts = captionLines(edge.label, budget);
  const height = (parts.length > 1 ? 15 * parts.length + 7 : 22);
  const width = Math.max(2 * height, ...parts.map(line => Math.ceil(advance(line, 11.5)) + padding));
  return { parts, width, height };
}
