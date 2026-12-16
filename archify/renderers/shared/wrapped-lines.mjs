import { layoutUnits } from './glyph-fit.mjs';
import { identifierLines, identifierTokens } from './identifier-lines.mjs';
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

function balanceTokens(text, width, measure) {
  const parts = [...identifierTokens(text, token => !measure(token).length)];
  const costs = [0], previous = [0];
  for (let end = 1; end <= parts.length; end++) {
    let line = '';
    costs[end] = Infinity;
    for (let i = end - 1; i >= 0; i--) {
      line = parts[i] + line;
      const fit = measure(line);
      if (fit.length && i < end - 1) break;
      const orphan = /^[\s。，、；：·•,.;:)）\]】*\/]/u.test(line) || /[(（【\[]$/u.test(line);
      const splitWord = i && /[A-Za-z0-9]$/.test(parts[i - 1]) && /^[A-Za-z0-9]/.test(line);
      const prev = i ? parts[i - 1] : '';
      const splitIdent = i && ((/[._-]$/.test(prev) && /^[A-Za-z0-9-]/.test(line))
        || (/[A-Za-z0-9]$/.test(prev) && /^-[A-Za-z0-9]/.test(line)));
      const splitMeasure = i >= 2 && /^\s+$/.test(prev) && /^\d+$/.test(parts[i - 2]) && /^\p{Script=Han}/u.test(line);
      const splitHan = i && /\p{Script=Han}$/u.test(prev) && /^\p{Script=Han}/u.test(line);
      const orphanHan = splitHan && (
        (prev.length === 1 && (i === 1 || !/\p{Script=Han}$/u.test(parts[i - 2])))
        || /^\p{Script=Han}(?:$|[^\p{Script=Han}])/u.test(line)
      );
      const cost = costs[i] + 3 + (orphan ? 6 : 0) + (splitWord ? 1 : 0)
        + (splitIdent ? 1.5 : 0) + (splitMeasure ? 1.0 : 0)
        + (splitHan ? 1.2 : 0) + (orphanHan ? 0.8 : 0) + (1 - fit.preferredWidth / width) ** 2;
      if (cost < costs[end]) {
        costs[end] = cost;
        previous[end] = i;
      }
    }
  }
  const result = [];
  for (let i = parts.length; i > 0; i = previous[i]) result.unshift(parts.slice(previous[i], i).join(''));
  return result;
}

// Minimize ragged lines without losing separators or splitting a grapheme.
// Prefer a word boundary over a break inside an identifier, Han run, or
// number + Han unit. Bound the search on prose and fall back to wrappedLines.
export function balancedLines(text, width, font) {
  const measure = part => fitCardText(part, width, font, font);
  if (!measure(text).length) return [text];
  if (text.length > 480) return wrappedLines(text, width, font);
  return balanceTokens(text, width, measure);
}

// Lay out whole text rows at their display budget before routing. Keep
// wrapped rows centred about their original single-line edit anchor.
export function stackCardRows(layout, height, title, detail, wrap = wrappedLines) {
  let y = 8;
  for (const [key, row] of Object.entries(layout.rows)) {
    if (key === 'step') continue;
    const font = key === 'title' ? title : key === 'tag' && detail > 10 ? detail - 1 : detail;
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
  layout.sigil.y = layout.sigil.titleAnchor === undefined
    ? Math.max(height, required) / 2 - layout.sigil.badgeSize / 3
    : layout.rows.title.y - 4 - layout.sigil.badgeSize / 3;
  return required;
}

// Reserve a readable station before assigning tracks. Four lines is a
// ceiling, not a reason to truncate a condition or compress the font.
export function stationLines(text, preferredUnits = 16) {
  if (!text) return [];
  const length = layoutUnits(text);
  for (let units = Math.max(16, preferredUnits, Math.ceil(length / 4)); units < length; units++) {
    const lines = text.length <= 480
      ? balanceTokens(text, units, part => {
        const w = layoutUnits(part);
        return { preferredWidth: w, length: w > units ? 1 : 0 };
      })
      : identifierLines(text, units, 4);
    if (lines.length > 1 && lines.length <= 4) return lines;
  }
  return [text];
}
