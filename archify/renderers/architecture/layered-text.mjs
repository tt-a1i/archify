import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';
import { cardTextWidth, nodeLabelLayout, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { balancedLines, stationLines } from '../shared/wrapped-lines.mjs';
import { componentTextFit } from './architecture-composition.mjs';

function caption(text, limit) {
  const quarter = Math.ceil(cardTextWidth(text, 11) / 4);
  if (quarter > 160) return stationLines(text, 22);
  const width = Math.max(limit, quarter);
  for (let step = 0; step < 4; step++) {
    const parts = balancedLines(text, width + step * 14, 11);
    if (parts.length <= 4) return parts;
  }
  return stationLines(text, 22);
}

export function labelStation(edge, gap) {
  if (!edge.label) return;
  const parts = caption(edge.label, gap ? Math.max(90, gap - 53) : 160);
  const height = 16 * parts.length + 6;
  const text = Math.ceil(Math.max(...parts.map(line => minimumNodeTextWidth(line, 11) * 1.04)));
  const width = Math.max(text + 14, 2 * height, parts.length > 1 && !gap ? 112 : 0) + changeEdgeLabelExtraWidth(edge);
  return { parts, width, height };
}

const fonts = {
  ...componentTextFit, labelPreferred: 13.5, labelMinimum: 13.5, sublabelPreferred: 11, tagPreferred: 10,
};

export const baseTierWidth = 172;

export function cardHeight(c) {
  return c.tag ? 80 : c.sublabel ? 66 : 56;
}

// Measure at display size, including the actual badge and corner insets.
// Use the column budget as a ceiling, never as a target.
export function tierWidth(components, cap = 248) {
  let width = baseTierWidth;
  for (const c of components) {
    const probe = { ...c, width: 248, height: cardHeight(c) };
    const { rows } = nodeLabelLayout(probe, fonts, { alignRows: true });
    for (const row of Object.values(rows)) {
      width = Math.max(width, probe.width - row.limit + row.preferredWidth + 6);
    }
  }
  return Math.min(cap, 248, Math.ceil(width / 2) * 2);
}

const IDENTIFIER_TOKEN_RE = /[-\w]+(?:[./:][\w-]+)*/g;

function splitsIdentifierToken(text, parts) {
  if (!parts || parts.length < 2) return false;
  const breaks = [];
  let offset = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    offset += parts[i].length;
    breaks.push(offset);
  }
  for (const match of text.matchAll(IDENTIFIER_TOKEN_RE)) {
    const start = match.index, end = start + match[0].length;
    if (breaks.some(pos => pos > start && pos < end)) return true;
  }
  return false;
}

// Offer one narrower uniform-width candidate when a few long sublabels inflate
// every card, keeping titles and tags intact while allowing clean 2-line wraps.
export function compactTierWidth(components, natural = tierWidth(components), cap = 248) {
  let protectedWidth = baseTierWidth;
  for (const c of components) {
    const probe = { ...c, width: 248, height: cardHeight(c) };
    const { rows } = nodeLabelLayout(probe, fonts, { alignRows: true });
    for (const key of ['title', 'tag']) {
      const row = rows[key];
      if (row) protectedWidth = Math.max(protectedWidth, probe.width - row.limit + row.preferredWidth + 6);
    }
  }
  const candidate = Math.min(cap, Math.max(192, Math.ceil(protectedWidth / 2) * 2));
  if (natural - candidate < 16) return null;
  const naturalBoxes = tierCards(components, natural);
  const compactBoxes = tierCards(components, candidate);
  if (!naturalBoxes || !compactBoxes) return null;
  for (const c of components) {
    const nRows = naturalBoxes.get(c.id).channelRows.rows;
    const cRows = compactBoxes.get(c.id).channelRows.rows;
    for (const key of ['title', 'tag']) {
      if (!cRows[key]) continue;
      if ((cRows[key].parts?.length ?? 1) > (nRows[key].parts?.length ?? 1)) return null;
      if (cRows[key].length && !nRows[key].length) return null;
    }
    if (cRows.sublabel) {
      if ((cRows.sublabel.parts?.length ?? 1) > 2) return null;
      if (cRows.sublabel.length && !nRows.sublabel.length) return null;
      if (splitsIdentifierToken(cRows.sublabel.text, cRows.sublabel.parts)) return null;
    }
  }
  return candidate;
}

// A space inside a list item can be part of a name. Prefer a complete
// item on either side of a two-line break, preserving the separator.
function subtitleLines(text, limit, font, parts) {
  if (parts.length !== 2) return parts;
  let best = Infinity;
  for (const match of text.matchAll(/\s[·•|]\s+|、\s*|,\s+/gu)) {
    const cut = match.index + match[0].length;
    const lines = [text.slice(0, cut), text.slice(cut)];
    const width = Math.max(...lines.map(line => cardTextWidth(line, font)));
    if (width <= limit && width < best && lines[1]) {
      best = width;
      parts = lines;
    }
  }
  return parts;
}

// Keep each row's edit anchor at the centre of its wrapped lines. Grow
// the card before assigning ports, so captions and frames see its final size.
export function stackCardRows(card, title = fonts.labelPreferred) {
  const layout = nodeLabelLayout(card, fonts, { alignRows: true });
  let y = 8;
  for (const [key, row] of Object.entries(layout.rows)) {
    const font = key === 'title' ? title : key === 'tag' ? fonts.tagPreferred : fonts.sublabelPreferred;
    const limit = row.limit - 4;
    const lines = balancedLines(row.text, limit, font);
    const parts = key === 'sublabel' ? subtitleLines(row.text, limit, font, lines) : lines;
    const leading = Math.ceil(font * 1.45);
    const width = Math.max(...parts.map(line => cardTextWidth(line, font)));
    y += Math.max(leading, key === 'title' ? 20 : 15);
    row.y = y + (parts.length - 1) * leading / 2;
    Object.assign(row, { font, leading, preferredWidth: width, advance: width,
      length: width > row.limit ? row.limit : null, parts: parts.length > 1 ? parts : undefined });
    y += (parts.length - 1) * leading;
  }
  card.height = Math.max(card.height, y + 12);
  for (const row of Object.values(layout.rows)) row.y += (card.height - y - 12) / 2;
  layout.sigil.y = card.height / 2 - layout.sigil.badgeSize / 3;
  card.channelRows = layout;
  return (layout.rows.title.parts?.length ?? 1) <= 3;
}

export function tierCards(components, width) {
  const boxes = new Map();
  for (const c of components) {
    const card = { ...c, width, height: cardHeight(c) };
    if (!stackCardRows(card)) return;
    boxes.set(c.id, card);
  }
  return boxes;
}
