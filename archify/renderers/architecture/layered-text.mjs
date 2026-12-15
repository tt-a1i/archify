import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';
import { identifierTokens } from '../shared/identifier-lines.mjs';
import { fitCardText, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { stackCardRows, stationLines, wrappedLines } from '../shared/wrapped-lines.mjs';
import { componentTextRows } from './architecture-composition.mjs';

// Minimize ragged lines without losing separators or splitting a grapheme.
// Prefer a word boundary over a break inside an identifier. Bound the
// search on prose and leave long text to the ordinary wrapping path.
function balancedLines(text, width, font) {
  const measure = part => fitCardText(part, width, font, font);
  if (!measure(text).length) return [text];
  if (text.length > 480) return wrappedLines(text, width, font);
  const parts = [...identifierTokens(text, token => !measure(token).length)];
  const costs = [0], previous = [0];
  for (let end = 1; end <= parts.length; end++) {
    let line = '';
    costs[end] = Infinity;
    for (let i = end - 1; i >= 0; i--) {
      line = parts[i] + line;
      const fit = measure(line);
      if (fit.length && i < end - 1) break;
      const orphan = /^[\s。，、；：,.;:)）\]】*\/]/u.test(line) || /[(（【\[]$/u.test(line);
      const splitWord = i && /[A-Za-z0-9]$/.test(parts[i - 1]) && /^[A-Za-z0-9]/.test(line);
      const cost = costs[i] + 3 + (orphan ? 6 : splitWord ? 1 : 0) + (1 - fit.preferredWidth / width) ** 2;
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

function caption(text, limit) {
  const quarter = Math.ceil(fitCardText(text, Infinity, 11, 11).preferredWidth / 4);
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
  const width = Math.max(text + 14, 2 * height, parts.length > 1 ? 112 : 0) + changeEdgeLabelExtraWidth(edge);
  return { parts, width, height };
}

export function tierCards(components, width, height = 76) {
  const boxes = new Map();
  for (const c of components) {
    const card = { ...c, width, height: c.tag ? 88 : c.sublabel ? height : 60 };
    const text = componentTextRows(card);
    card.height = Math.max(card.height, stackCardRows(text, card.height, 13.5, 11, balancedLines));
    if (text.rows.title.parts?.length > 3) return;
    card.channelRows = text;
    boxes.set(c.id, card);
  }
  return boxes;
}
