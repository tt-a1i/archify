import { conservativeHeaderTextWidth } from '../renderers/shared/text-fit.mjs';

// Keep line and page breaks stable when a reader changes the preset. JetBrains
// Mono advances by .6em, while CJK characters generally occupy a full em.
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const measure = text => conservativeHeaderTextWidth(text, 1, { bold: true });
const closing = /^[.,;:!?%)\]。，、！？：；…）】》」』”’]/u;
const opening = /[(\[（【《「『“‘]$/u;

export function portraitLines(value, width, size, { literal = false } = {}) {
  const text = literal ? value : String(value ?? '').trim().replace(/\s+/gu, ' ');
  const lines = [];
  let line = '', units = 0, breakAt = 0, last = 0;
  for (const { segment, index } of graphemes.segment(text)) {
    const advance = measure(segment);
    if (line && (units + advance) * size > width) {
      // Keep closing punctuation with its word and preserve long identifiers.
      let cut = line.length;
      if (!literal) {
        if (breakAt && segment !== ' ' && (advance < 1 || closing.test(segment))) cut = breakAt;
        if (last && cut === line.length && (opening.test(line) || closing.test(segment))) cut = last;
      }
      lines.push(literal ? line : line.slice(0, cut).trimEnd());
      line = line.slice(cut);
      units = measure(line);
      breakAt = 0;
    }
    if (!literal && !line && segment === ' ') continue;
    last = line.length;
    line += segment;
    units += advance;
    // Keep a short unit with its value (e.g. “600 ms，”) even when a
    // following full-width comma is the first character that won't fit.
    if (segment === ' ' && /\d/.test(text[index - 1]) && /^[a-zµμ°%]{1,5}(?![a-z])/i.test(text.slice(index + 1, index + 7))) continue;
    if (segment === ' ' || (advance >= 1 && !opening.test(segment))) breakAt = line.length;
  }
  if (line || literal) lines.push(line);
  return lines;
}

export function fitPortraitText(value, width, height, preferred, leading = 1.3) {
  for (let size = preferred; size > 0; size--) {
    const lines = portraitLines(value, width, size);
    const gap = Math.ceil(size * leading);
    if (lines.length * gap <= height) return { lines, size, gap, height: lines.length * gap };
  }
  throw new Error('Text does not fit the portrait frame.');
}
