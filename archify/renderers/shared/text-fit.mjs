// Shared text measurement for node cards and their overflow diagnostics.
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
  const units = Math.max(1, textUnits(text));
  const available = Math.max(1, width - nodeTextFit.horizontalPadding);
  const fitted = Math.min(preferred, available / (units * nodeTextFit.widthFactor));
  return Math.max(minimum, Math.floor(fitted * 10) / 10);
}

// Width `text` occupies at its legible minimum. Compare against
// `width - nodeTextFit.horizontalPadding` to decide whether shrink-to-fit can
// rescue it.
export function minimumNodeTextWidth(text, minimum) {
  return textUnits(text) * minimum * nodeTextFit.widthFactor;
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

// A title-anchored tile leaves the full next line available on tall cards.
// Choose one column for all secondary rows, including the fine-detail tag.
export function nodeLabelLayout(node, fonts, {
  alignRows = false, wrapTitle = false, icon = node.icon, maxTileScale = null, drilldowns = resolveNodeDrilldowns(node),
  spaciousTile = false,
} = {}) {
  const { width, height, label, sublabel, tag, step, brand } = node;
  const { compact, lines, scale, baselines, fits } = cardLineLayout(height, sublabel, tag);
  const center = height / 2;
  const topInset = brand ? 26 : 0;
  const drilldownOffset = brand && height < 42 ? 20 : 0;
  const spaciousSize = typeof spaciousTile === 'number' ? spaciousTile : 36;
  const minSpaciousHeight = typeof spaciousTile === 'number' ? 60 : 68;
  const minSpaciousWidth = typeof spaciousTile === 'number' ? 144 : 176;
  const useSpaciousTile = Boolean(spaciousTile) && icon !== 'none' && !step
    && height >= minSpaciousHeight && width >= minSpaciousWidth;
  const canStack = !useSpaciousTile && !alignRows && (sublabel || tag) && height >= (sublabel && tag ? 56 : 52)
    && icon !== 'none' && !step;
  const spaciousScale = spaciousSize / SIGIL_BADGE_SIZE;
  const tileScale = useSpaciousTile
    ? Math.min(maxTileScale ?? spaciousScale, spaciousScale)
    : Math.min(maxTileScale ?? 1, canStack ? 0.75 : 1, height / 46, Math.max(0.25, (width - 16) / 76));
  const badgeSize = Math.round(SIGIL_BADGE_SIZE * tileScale);
  const padding = useSpaciousTile ? (typeof spaciousTile === 'number' ? 10 : 12) : Math.max(3, Math.round(8 * tileScale));
  const tileGap = typeof spaciousTile === 'number' ? 8 : 12;
  const x = icon === 'none' && !step ? Math.min(12, width / 6)
    : useSpaciousTile ? padding + badgeSize + tileGap
      : Math.max(padding + badgeSize + 3, Math.round(CARD_TEXT_INSET * tileScale));
  const sigil = { icon, badgeSize, x: padding + badgeSize / 6, y: center - badgeSize / 3 };

  function row(text, preferred, minimum, index, isTag = false, origin = x) {
    const y = useSpaciousTile && lines === 2
      ? center + (index === 0 ? -4.5 : 12.5)
      : baselines[index];
    const cap = Math.max(minimum, preferred * scale);
    const top = y - cap * 1.1;
    // A detail-level change can re-centre the title or the title + context.
    const bottom = Math.max(y, index === 0 ? center + 4 : center + 12) + cap * 0.35;
    const right = Math.max(
      useSpaciousTile ? padding : Math.min(padding, 6),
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
  function details(origin) {
    if (sublabel) rows.sublabel = row(sublabel, fonts.sublabelPreferred, fonts.sublabelMinimum, 1, false, origin);
    if (tag) rows.tag = row(tag, fonts.tagPreferred, fonts.tagMinimum, lines - 1, true, origin);
  }
  details(x);
  if (canStack && (rows.title.length || [rows.sublabel, rows.tag].some(r => r && r.preferredWidth > r.limit))) {
    details(padding);
    sigil.titleAnchor = true;
    sigil.y = rows.title.y - 4 - badgeSize / 3;
  }
  if (wrapTitle && canStack && sublabel && !tag && !node.change && !brand && !drilldowns.length
      && height >= 58 && rows.title.font < 9.5) {
    const wrapped = twoLineText(rows.title, fonts.labelPreferred, 10.5, 11.5, /\s+/gu);
    if (wrapped) {
      rows.title = wrapped;
      rows.sublabel.y = center + 19;
    }
  }
  if (step) {
    const ordinal = icon === 'none';
    const size = ordinal ? fonts.labelMinimum : fonts.step;
    rows.step = { x: padding + (ordinal ? 4 : 0), y: ordinal ? center + 3 : 14,
      ...fitCardText(step, badgeSize, size, size) };
  }
  // A narrower card may reclaim the inset only if the rows still align
  // with the title here. Stacked rows already use the full width.
  const secondaryInset = canStack && !sigil.titleAnchor ? x - padding : 0;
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
    best = { ...row, ...longer, text: row.text, parts, leading: 17 };
  }
  return best;
}

// Use the wider of the bundled monospaced and proportional advances.
export function cardTextWidth(text, font) {
  let mono = 0, proportional = 0;
  for (const ch of text) {
    if (ZERO_WIDTH_OR_MARK_RE.test(ch)) continue;
    const wide = textUnits(ch) === 2;
    mono += wide ? 1 : 0.61;
    proportional += wide || /[MWmw@%]/.test(ch) ? 1 : /[A-Z]/.test(ch) ? 0.75
      : /[ilj' .,:!|]/.test(ch) ? 0.32 : 0.61;
  }
  return Math.max(1, mono, proportional) * font;
}

// A fixed box can be too narrow even at the font floor. Only then
// constrain glyph advances with SVG textLength to preserve the text.
export function fitCardText(text, limit, preferred, minimum) {
  const units = cardTextWidth(text, 1);
  const font = Math.max(minimum, Math.floor(Math.min(preferred, limit / units) * 10) / 10);
  const advance = Math.min(limit, units * font);
  return { text, font, limit, advance, preferredWidth: units * preferred, length: units * font > limit ? limit : null };
}
