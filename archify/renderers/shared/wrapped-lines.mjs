import { layoutUnits } from './glyph-fit.mjs';
import { identifierLines } from './identifier-lines.mjs';
import { fitCardText } from './text-fit.mjs';


// Preserve the separator on the preceding line so the text content remains
// identical for copy, search and export. Prefer breaks between words.
export function wrappedLines(text, width, font) {
  const segmented = identifierLines(text, Math.floor(width / (font * 0.63)));
  if (segmented.length > 1) return segmented;
  const lines = [];
  let line = '';
  for (const token of text.match(/\s+|[\p{Letter}\p{Number}_]+|./gu) ?? []) {
    if (layoutUnits(line + token) * font * 0.63 <= width) {
      line += token;
      continue;
    }
    if (line && layoutUnits(token) * font * 0.63 <= width) {
      lines.push(line);
      line = '';
    }
    for (const glyph of token) {
      if (line && layoutUnits(line + glyph) * font * 0.63 > width) {
        lines.push(line);
        line = '';
      }
      line += glyph;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Lay out whole text rows at their display budget before routing. Keep
// wrapped rows centred about their original single-line edit anchor.
export function stackCardRows(layout, height, title, detail, wrap = wrappedLines) {
  let y = 8;
  for (const [key, row] of Object.entries(layout.rows)) {
    if (key === 'step') continue;
    const font = key === 'title' ? title : detail;
    const parts = wrap(row.text, row.limit - 4, font);
    const leading = Math.ceil(font * 1.45);
    const width = Math.max(...parts.map(line => fitCardText(line, row.limit, font, font).preferredWidth));
    y += Math.max(leading, key === 'title' ? 20 : 15);
    row.y = y + (parts.length - 1) * leading / 2;
    Object.assign(row, { font, leading, preferredWidth: width, advance: width,
      length: width > row.limit ? row.limit : null, parts: parts.length > 1 ? parts : undefined });
    y += (parts.length - 1) * leading;
  }
  const required = y + 12;
  const shift = Math.max(0, height - required) / 2;
  for (const row of Object.values(layout.rows)) row.y += shift;
  layout.sigil.y = layout.rows.title.y - 4 - layout.sigil.badgeSize / 3;
  return required;
}

// Reserve a readable station before assigning tracks. Four lines is a
// ceiling, not a reason to truncate a condition or compress the font.
export function stationLines(text, preferredUnits = 16) {
  if (!text) return [];
  const length = layoutUnits(text);
  for (let units = Math.max(16, preferredUnits, Math.ceil(length / 4)); units < length; units++) {
    const lines = identifierLines(text, units, 4);
    if (lines.length > 1) return lines;
  }
  return [text];
}
