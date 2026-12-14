import { sideChannels, channelRoute } from '../shared/side-channels.mjs';
import { stackCardRows, wrappedLines } from '../shared/wrapped-lines.mjs';
import { connectorPath } from '../shared/connector-style.mjs';
import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { componentTextRows } from './architecture-composition.mjs';
import { readingFonts } from './architecture-reading.mjs';

// A wide natural layout can require larger source fonts than the cards
// actually have room for. Measure before emitting the desktop reader SVG.
export function needsTextChannels(scene) {
  const fonts = readingFonts(scene.viewBox, {});
  for (const card of scene.boxes.values()) {
    const rows = 1 + Number(Boolean(card.sublabel)) + Number(Boolean(card.tag));
    if (fonts.title * 1.45 + (rows - 1) * fonts.detail * 1.45 + 8 > card.height
        || minimumNodeTextWidth(card.sublabel, 6) > card.width - 8) return true;
  }
  return false;
}

export function textChannels(components, connections, compose) {
  const cards = components.map(c => ({ ...c, width: 340, height: 76 }));
  const boxes = new Map(cards.map(c => [c.id, c]));
  const { extents, channels } = sideChannels(cards, connections, edge => {
    const parts = edge.label ? wrappedLines(edge.label, 196, 11) : [];
    const width = Math.ceil(Math.max(0, ...parts.map(line => minimumNodeTextWidth(line, 11) * 1.05)));
    return { parts, width: width + 16 + changeEdgeLabelExtraWidth(edge), height: parts.length * 16 + 6 };
  });
  let top = 36;
  for (const box of cards) {
    const rows = componentTextRows(box);
    box.height = Math.max(box.height, stackCardRows(rows, box.height, 14, 11));
    box.channelRows = rows;
    box.x = extents[0] + 24;
    box.y = top;
    box.cx = box.x + box.width / 2;
    box.cy = top + box.height / 2;
    top += box.height + 36;
  }
  const paths = new Map();
  for (const [edge, track] of channels) {
    const { points, label, fromSide } = channelRoute(track, boxes.get(edge.from), boxes.get(edge.to));
    paths.set(edge, { points, d: connectorPath(points), station: label, side: fromSide });
  }
  const router = { pathFor: edge => paths.get(edge), connectionEndpointSide: edge => paths.get(edge).side };
  const next = compose(boxes, router.pathFor);
  const fonts = readingFonts(next.viewBox, {});
  if (fonts.title <= 14 && fonts.detail <= 11) return { next: { ...next, channelFont: 11 }, candidate: router };
}
