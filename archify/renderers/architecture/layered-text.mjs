import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';
import { fitCardText, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { balancedLines, stackCardRows, stationLines } from '../shared/wrapped-lines.mjs';
import { componentTextRows } from './architecture-composition.mjs';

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
    const baseHeight = c.tag ? Math.max(height + 12, 88) : c.sublabel ? height : 60;
    const card = { ...c, width, height: baseHeight };
    // Keep the full-size centred badge with aligned text rows whenever it fits
    // without forcing extra wrapped lines; fall back to stacked rows otherwise.
    let text = componentTextRows(card, undefined, { fullWidthContext: false });
    let required = stackCardRows(text, baseHeight, 13.5, 11, balancedLines);
    if ((text.rows.title.parts?.length ?? 1) > 2 || (text.rows.sublabel?.parts?.length ?? 1) > 3) {
      const stacked = componentTextRows(card);
      const stackedHeight = stackCardRows(stacked, baseHeight, 13.5, 11, balancedLines);
      if (stackedHeight < required) {
        text = stacked;
        required = stackedHeight;
      }
    }
    card.height = Math.max(baseHeight, required);
    if (text.rows.title.parts?.length > 3) return;
    card.channelRows = text;
    boxes.set(c.id, card);
  }
  return boxes;
}
