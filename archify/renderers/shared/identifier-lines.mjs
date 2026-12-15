import { layoutUnits } from './glyph-fit.mjs';
import { esc } from './utils.mjs';

const words = new Intl.Segmenter('und', { granularity: 'word' });
const glyphs = new Intl.Segmenter('und', { granularity: 'grapheme' });

export function* identifierTokens(value, fits) {
  for (const { segment } of words.segment(value)) {
    for (const token of segment.split(/(?<=[/._-])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/u)) {
      if (fits(token)) yield token;
      else for (const glyph of glyphs.segment(token)) yield glyph.segment;
    }
  }
}

// Preserve every character, including spaces between spans. Prefer whole
// words and identifier components; use graphemes only for oversized atoms.
export function identifierLines(value, units, maxLines = 3) {
  if (!value) return [];
  if (layoutUnits(value) <= units || layoutUnits(value) > units * maxLines) return [value];
  const result = [];
  let line = '';
  function append(token) {
    if (line && layoutUnits(line + token) > units) {
      result.push(line);
      line = '';
    }
    line += token;
  }
  for (const token of identifierTokens(value, part => layoutUnits(part) <= units)) append(token);
  if (line) result.push(line);
  if (result.length > maxLines) {
    result.length = 0;
    line = '';
    for (const glyph of glyphs.segment(value)) append(glyph.segment);
    if (line) result.push(line);
  }
  return result.length <= maxLines ? result : [value];
}

export function lineSpans(lines, x, leading) {
  if (lines.length <= 1) return esc(lines[0] ?? '');
  return lines.map((line, i) => `<tspan x="${x}" dy="${i ? leading : 0}">${esc(line)}</tspan>`).join('');
}
