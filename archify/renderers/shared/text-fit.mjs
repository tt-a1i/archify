// Node text fitting, shared by every renderer.
//
// Each field (`label`, `sublabel`, `tag`) renders as one <text> element.
// Most fields fit on a single line. Left unmeasured, an over-long
// value silently spills across its neighbours while validation still reports
// a clean receipt — the failure mode this module exists to close.
//
// Two halves, always used together:
//   - fittedNodeFontSize shrinks the text toward a legible minimum at render
//     time, so ordinary overruns simply get smaller instead of overlapping.
//   - minimumNodeTextWidth reports the width the text still needs once it has
//     shrunk as far as it may, so validation can reject what shrinking cannot
//     save.
//
// The geometry constants below are shared; the per-field `preferred` and
// `minimum` font sizes are not, because renderers set node text at different
// sizes.

import { layoutUnits } from './glyph-fit.mjs';
import { resolveNodeDrilldowns } from './svg-semantics.mjs';
import { textUnits, SIGIL_BADGE_SIZE } from './utils.mjs';

// widthFactor: px of advance width per text unit, per px of font size.
// horizontalPadding: total px reserved inside the box so text never touches
// the border.
export const nodeTextFit = {
  widthFactor: 0.6,
  horizontalPadding: 8,
};

// Largest font size at or below `preferred` that fits `text` inside `width`,
// floored at `minimum` — below that the text is no longer legible and the
// caller should be reporting a problem instead.
export function fittedNodeFontSize(text, width, preferred, minimum) {
  const units = Math.max(1, layoutUnits(text));
  const available = Math.max(1, width - nodeTextFit.horizontalPadding);
  const fitted = Math.min(preferred, available / (units * nodeTextFit.widthFactor));
  return Math.max(minimum, Math.floor(fitted * 10) / 10);
}

// Width `text` occupies at its legible minimum. Compare against
// `width - nodeTextFit.horizontalPadding` to decide whether shrink-to-fit can
// rescue it.
export function minimumNodeTextWidth(text, minimum) {
  return layoutUnits(text) * minimum * nodeTextFit.widthFactor;
}

// Available text width inside a box of `width`.
export function availableNodeTextWidth(width) {
  return width - nodeTextFit.horizontalPadding;
}

const ZERO_WIDTH_OR_MARK_RE = /[\u200B-\u200F\u2060\uFE00-\uFE0F\uFEFF]|\p{Mark}/u;
const NARROW_ASCII_RE = /[ \t:.,;!'|()[\]{}\-/·]/u;

// Lower bound on rendered proportional/CJK text advance so Showcase header
// clipping checks never reject localized strings that fit in Chromium.
export function minimumRenderedTextWidth(text, fontSize, { tabularDigits = false } = {}) {
  let em = 0;
  for (const ch of String(text ?? '')) {
    if (ZERO_WIDTH_OR_MARK_RE.test(ch)) continue;
    if (NARROW_ASCII_RE.test(ch)) em += 0.24;
    else if (textUnits(ch) === 2) em += 0.94;
    else if (ch >= '0' && ch <= '9') em += tabularDigits ? 0.52 : 0.48;
    else if (ch >= 'A' && ch <= 'Z') em += 0.54;
    else em += 0.44;
  }
  return em * fontSize;
}

// Realistic upper bound for proportional + 1em CJK headers (without textUnits'
// 1.2em CJK inflation), used to size an axis repair that clears on retry.
export function conservativeHeaderTextWidth(text, fontSize, { bold = false } = {}) {
  let em = 0;
  const weight = bold ? 1.04 : 1;
  for (const ch of String(text ?? '')) {
    if (ZERO_WIDTH_OR_MARK_RE.test(ch)) continue;
    em += textUnits(ch) === 2 ? 1.02 : 0.6 * weight;
  }
  return em * fontSize;
}

export const CARD_TEXT_INSET = 8 + SIGIL_BADGE_SIZE + 6;
const CARD_ROWS = [
  null,
  { offsets: [4], height: 22, minimum: 14 },
  { offsets: [-4.5, 12], height: 38, minimum: 22 },
  { offsets: [-12, 4.5, 18], height: 54, minimum: 32 },
];

// Story can introduce a subtitle after the original card was rendered.
// Keep its reflow and the original renderer on the same baselines.
export function cardLineLayout(height, sublabel, tag) {
  // On short, fixed legacy boxes the two secondary fields share a baseline.
  const compact = height < CARD_ROWS[3].minimum && Boolean(sublabel && tag);
  const lines = compact ? 2 : 1 + Number(Boolean(sublabel)) + Number(Boolean(tag));
  const metrics = CARD_ROWS[lines];
  const scale = Math.min(1, height / metrics.height);
  const baselines = metrics.offsets.map(offset => height / 2 + Math.round(offset * scale * 10) / 10);
  return { compact, lines, scale, baselines, fits: height >= metrics.minimum };
}

// Anchor the title and badge together through detail and editing changes.
export function nodeLabelLayout(node, fonts, {
  icon = node.icon, drilldowns = resolveNodeDrilldowns(node), maxTileScale = 1,
  fullWidthContext = false, wrapTitle = false, wrapContext = false,
} = {}) {
  const { width, height, label, sublabel, tag, step, brand } = node;
  const { compact, lines, scale, baselines, fits } = cardLineLayout(height, sublabel, tag);
  const center = height / 2;
  // Repository references live in the evidence panel. Only a mark
  // actually drawn on the card needs space beside the title.
  const topInset = brand ? 26 : 0;
  const drilldownOffset = brand && height < 42 ? 20 : 0;
  // A tall card keeps a smaller tile on the title row. Secondary rows
  // start at the title's left edge: a subtitle that slides under the tile
  // reads as a hanging indent. They use the space below the tile only when
  // the aligned line would have to be compressed. Follow the title as the
  // reader hides secondary lines. A third row brings the title closer to
  // the top edge.
  const stacked = fullWidthContext && sublabel && height >= (tag ? 56 : 52) && !step && !brand && !drilldowns.length;
  const tileScale = Math.min(maxTileScale, stacked ? 0.75 : 1, height / 46, Math.max(0.25, (width - 16) / 76));
  const badgeSize = Math.round(SIGIL_BADGE_SIZE * tileScale);
  const padding = Math.max(3, Math.round(8 * tileScale));
  const x = icon === 'none' && !step ? Math.min(12, width / 6)
    : Math.max(padding + badgeSize + 3, Math.round(CARD_TEXT_INSET * tileScale));
  const sigil = { icon, badgeSize, x: padding + badgeSize / 6, y: center - badgeSize / 3 };

  let secondary = x;
  function row(text, preferred, minimum, index, isTag = false) {
    const y = baselines[index];
    const origin = index ? secondary : x;
    const cap = Math.max(minimum, preferred * scale);
    const top = y - cap * 1.1;
    // A detail-level change can re-centre the title or the title + context.
    const bottom = Math.max(y, index === 0 ? center + 4 : center + 12) + cap * 0.35;
    const right = Math.max(
      Math.min(padding, 6),
      index === 0 || top < 24 ? topInset : 0,
      drilldowns.length && bottom > height - 19 ? 20 + drilldownOffset : 0,
    );
    const available = Math.max(1, width - right - origin);
    const paired = compact && index === 1;
    const limit = paired ? Math.max(1, (available - 4) / 2) : available;
    const left = paired && isTag ? origin + limit + 4 : origin;
    return { x: left, y, ...fitCardText(text, limit, cap, minimum) };
  }
  const rows = { title: row(label, fonts.labelPreferred, fonts.labelMinimum, 0) };
  if (stacked) {
    const aligned = row(sublabel, fonts.sublabelPreferred, fonts.sublabelMinimum, 1);
    const wrapsAligned = aligned.length !== null && wrapContext && !tag && !node.change && height >= 72
      && twoLineText(aligned, fonts.sublabelPreferred, 8, 10, /[，。、；：]\s*|\s+/gu);
    if (aligned.length !== null && !wrapsAligned) {
      secondary = padding;
      sigil.y = baselines[0] - 4 - badgeSize / 3;
      sigil.titleAnchor = tag ? 'stack' : '';
    }
  }
  if (sublabel) rows.sublabel = row(sublabel, fonts.sublabelPreferred, fonts.sublabelMinimum, 1);
  if (wrapTitle && stacked && !tag && !node.change && height >= 58 && rows.title.font < 9.5) {
    const wrapped = twoLineText(rows.title, fonts.labelPreferred, 10.5, 11.5, /\s+/gu);
    if (wrapped) {
      rows.title = wrapped;
      rows.sublabel.y = center + 19;
    }
  } else if (wrapContext && stacked && !tag && !node.change && height >= 72
      && rows.sublabel.preferredWidth > rows.sublabel.limit) {
    // Leave the two context lines symmetric about the normal edit baseline.
    // The title and badge move together and still share their detail anchor.
    const wrapped = twoLineText(rows.sublabel, fonts.sublabelPreferred, 8, 10, /[，。、；：]\s*|\s+/gu);
    if (wrapped) {
      rows.sublabel = wrapped;
      rows.title.y -= 10;
      if (sigil.titleAnchor !== undefined) sigil.y -= 10;
    }
  }
  if (tag) rows.tag = row(tag, fonts.tagPreferred, fonts.tagMinimum, lines - 1, true);
  if (step) {
    const ordinal = icon === 'none';
    const size = ordinal ? fonts.labelMinimum : fonts.step;
    rows.step = { x: padding + (ordinal ? 4 : 0), y: ordinal ? center + 3 : 14,
      ...fitCardText(step, badgeSize, size, size) };
  }
  // Sizing can count on the space below the tile: a narrower card falls back to it.
  const secondaryInset = stacked ? secondary - padding : 0;
  return { rows, sigil, lines, fits, drilldowns, drilldownOffset, topInset, secondaryInset };
}

// Use two whole words or phrases only if both fit without compression.
// Keep the space in the first span so search, editing and export see
// exactly the authored string. Bound the search even for very long labels.
export function twoLineText(row, preferred, minimum, cap, breaks) {
  if (row.preferredWidth * minimum > 2 * row.limit * preferred) return;
  let best;
  for (const gap of row.text.matchAll(breaks)) {
    const at = gap.index + gap[0].length;
    const parts = [row.text.slice(0, at), row.text.slice(at)];
    if (/^\p{P}/u.test(parts[1]) || parts.some(part => textUnits(part.trim()) <= 2)) continue;
    const [a, b] = parts.map(part => fitCardText(part, row.limit, cap, minimum));
    const longer = a.preferredWidth >= b.preferredWidth ? a : b;
    if (longer.length || (best && longer.preferredWidth >= best.preferredWidth)) continue;
    best = { ...row, ...longer, text: row.text, parts };
  }
  return best;
}

// Use the wider of the monospaced and proportional advances. A fixed box
// can be too narrow even at the font floor. In that case only, constrain
// glyph advances with SVG textLength so the authored text remains intact.
export function fitCardText(text, limit, preferred, minimum) {
  let mono = 0, proportional = 0;
  for (const ch of text) {
    if (ZERO_WIDTH_OR_MARK_RE.test(ch)) continue;
    const wide = textUnits(ch) === 2;
    mono += wide ? 1 : 0.61;
    proportional += wide || /[MWmw@%]/.test(ch) ? 1 : /[A-Z]/.test(ch) ? 0.75
      : /[ilj' .,:!|]/.test(ch) ? 0.32 : 0.61;
  }
  const units = Math.max(1, mono, proportional);
  const font = Math.max(minimum, Math.floor(Math.min(preferred, limit / units) * 10) / 10);
  const advance = Math.min(limit, units * font);
  return { text, font, limit, advance, preferredWidth: units * preferred, length: units * font > limit ? limit : null };
}
