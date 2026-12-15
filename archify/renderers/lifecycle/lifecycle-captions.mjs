import { layoutUnits } from '../shared/glyph-fit.mjs';
import { identifierLines } from '../shared/identifier-lines.mjs';
import { esc } from '../shared/utils.mjs';
import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';

export const LABEL_FONT = 10;
export const NOTE_FONT = 10;
export const LINE_STEP = 12;
const MAX_LINES = 6;
const MAX_WRAP_WIDTH = 320;
let words;

// Break at word boundaries, keeping code identifiers, paths and closing
// punctuation together. An indivisible token still costs its full width.
function wrap(text, limit) {
  if (!text) return [];
  const units = layoutUnits(text);
  if (units <= limit) return [text];
  if (units > MAX_LINES * limit) return null;
  words ??= new Intl.Segmenter('und', { granularity: 'word' });
  const breaks = [0];
  for (const { index } of words.segment(text)) {
    if (!index || /[\s.,;:!?，。；、：！？）)\]】]/u.test(text[index]) || /[（(\[【]/u.test(text[index - 1])) continue;
    if (/[\w./-]/u.test(text[index - 1]) && /[\w./-]/u.test(text[index])) continue;
    breaks.push(index);
  }
  breaks.push(text.length);
  // Fewest lines first. Among equal counts minimise raggedness, including
  // the last line, so a long condition doesn't end on a single character.
  const best = [{ count: 0, cost: 0 }];
  for (let end = 1; end < breaks.length; end++) {
    for (let start = end - 1; start >= 0; start--) {
      const line = text.slice(breaks[start], breaks[end]);
      const width = layoutUnits(line);
      if (width > limit && start !== end - 1) break;
      const count = best[start].count + 1;
      const cost = best[start].cost + (width - limit) ** 2;
      if (!best[end] || count < best[end].count || (count === best[end].count && cost < best[end].cost)) {
        best[end] = { count, cost, start, line };
      }
    }
  }
  const lines = [];
  for (let i = breaks.length - 1; i; i = best[i].start) lines.unshift(best[i].line);
  return lines;
}

export function measureCaption(edge, maxWidth = Infinity, identifiers = false, lines = 3) {
  const padding = 12 + changeEdgeLabelExtraWidth(edge);
  const available = maxWidth - padding;
  const split = identifiers ? (text, units) => identifierLines(text, units, lines) : wrap;
  const labels = split(edge.label, Math.floor(available / (LABEL_FONT * 0.6)));
  const notes = split(edge.note, Math.floor(available / (NOTE_FONT * 0.6)));
  if (!labels || !notes || labels.length + notes.length > Math.max(MAX_LINES, lines)) {
    // Give a dense caption extra horizontal room before falling back to its
    // natural width. Bound both the number of trials and the text we segment.
    const wider = available > 0 && maxWidth < MAX_WRAP_WIDTH ? Math.min(MAX_WRAP_WIDTH, Math.ceil(maxWidth * 1.25)) : Infinity;
    return measureCaption(edge, wider);
  }
  const labelWidth = Math.ceil(padding + Math.max(0, ...labels.map(line => layoutUnits(line) * LABEL_FONT * 0.6)));
  // Reserve 0.4em for spaces in proportional notes, 0.6em per other unit.
  const noteWidth = line => (layoutUnits(line) * 0.6 - (line.match(/ /g)?.length ?? 0) * 0.2) * NOTE_FONT;
  const width = Math.max(labelWidth, Math.ceil(padding + Math.max(0, ...notes.map(noteWidth))));
  const height = count => 16 + Math.max(0, count - 1) * LINE_STEP;
  return { width, height: height(labels.length + notes.length), labels, notes, read: { width: labelWidth, height: height(labels.length) } };
}

// Direct Edit replaces and restores a single text element. Keep its full
// original textContent (including whitespace at line boundaries) intact.
export function captionRuns(lines, x, prefix) {
  if (lines.length === 1) return prefix + esc(lines[0]);
  return lines.map((line, i) =>
    `<tspan x="${x}" dy="${i ? LINE_STEP : 0}">${i ? '' : prefix}${esc(line)}</tspan>`).join('');
}
