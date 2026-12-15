import { sideChannels, pairedChannels, channelRoute } from '../shared/side-channels.mjs';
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

// Keep boundary members contiguous (inner groups first), leaving a
// separate title strip wherever two neighbouring groups meet.
function groupFrames(components, frames) {
  const cards = [...components];
  for (const frame of [...frames].sort((a, b) => a.wraps.length - b.wraps.length)) {
    const ids = new Set(frame.wraps);
    const members = cards.filter(c => ids.has(c.id));
    const index = cards.indexOf(members[0]);
    for (const member of members) cards.splice(cards.indexOf(member), 1);
    cards.splice(index, 0, ...members);
  }
  return cards;
}

// Score interleaving intervals in either outer rail and inversions
// between the two banks. Keep the cut fixed, including bank sizes.
function arrangeBanks(cards, cut, edges) {
  const index = new Map(cards.map((card, i) => [card.id, i]));
  const pairs = edges.map(e => [index.get(e.from), index.get(e.to)]);
  const order = cards.map((_, i) => i);
  function cost() {
    const rails = [[], [], []];
    let total = 0;
    for (const [a, b] of pairs) {
      const x = Math.min(order[a], order[b]), y = Math.max(order[a], order[b]);
      const rail = y < cut ? 0 : x >= cut ? 1 : 2;
      for (const [u, v] of rails[rail]) {
        if (rail === 2 ? (x - u) * (y - v) < 0 : x < u && u < y && y < v || u < x && x < v && v < y) total += 100;
      }
      rails[rail].push([x, y]);
      total += rail === 2 ? Math.abs(x - (y - cut)) + 1 : y - x;
    }
    return total;
  }
  let best = cost();
  for (let sweep = 0; sweep < 3; sweep++) {
    const before = best;
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        [order[i], order[j]] = [order[j], order[i]];
        const score = cost();
        if (score < best) best = score;
        else [order[i], order[j]] = [order[j], order[i]];
      }
    }
    if (before === best) break;
  }
  const original = cards.slice();
  order.forEach((position, i) => { cards[position] = original[i]; });
}

export function textChannels(components, connections, compose, frames = [], paired = false, compact = false) {
  // Keep primary titles to three baselines. Include the icon rail when
  // growing the card, reserving the rest of the width for both channels.
  const width = Math.min(compact ? 216 : paired ? 280 : 352, Math.max(compact ? 196 : paired ? 260 : 340, ...components.map(c =>
    Math.ceil(minimumNodeTextWidth(c.label, 14) * 1.05 / 2) + 48)));
  const depth = Math.max(0, ...components.map(c => frames.filter(f => f.wraps.includes(c.id)).length));
  const inset = depth * 36;
  const cards = groupFrames(components, frames).map(c => ({ ...c, width, height: 76 }));
  const boxes = new Map(cards.map(c => [c.id, c]));
  const stationWidth = compact ? 76 : paired ? (depth ? 88 : 116) : depth ? 156 : 196;
  const measure = edge => {
    const parts = edge.label ? wrappedLines(edge.label, stationWidth, 11) : [];
    const width = Math.ceil(Math.max(0, ...parts.map(line => minimumNodeTextWidth(line, 11) * 1.05)));
    return { parts, width: width + inset + 16 + changeEdgeLabelExtraWidth(edge), height: parts.length * 16 + 6 };
  };
  // Do not split a frame across banks. Prefer a cut that balances the
  // banks while keeping as many links as possible within each bank.
  let cut = cards.length;
  if (paired) {
    let best = Infinity;
    // A large middle frame can prevent every prefix cut. Consider
    // moving each whole frame to the first bank as well.
    let order;
    const starts = [cards, ...frames.map(frame => {
      const ids = new Set(frame.wraps);
      return cards.slice().sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)));
    })];
    for (const sequence of starts) {
      for (let i = Math.ceil(cards.length / 3); i <= cards.length * 2 / 3; i++) {
        const left = new Set(sequence.slice(0, i).map(c => c.id));
        if (frames.some(f => f.wraps.some(id => left.has(id)) && f.wraps.some(id => !left.has(id)))) continue;
        const cost = Math.abs(2 * i - cards.length) + connections.filter(e => left.has(e.from) !== left.has(e.to)).length;
        if (cost < best) { cut = i; best = cost; order = sequence; }
      }
    }
    if (order) cards.splice(0, cards.length, ...order);
    if (!Number.isFinite(best)) return;
    if (!frames.length) arrangeBanks(cards, cut, connections);
  }
  const banks = [cards.slice(0, cut), cards.slice(cut)];
  const { extents, channels, gap } = paired ? pairedChannels(banks, connections, measure)
    : sideChannels(cards, connections, measure);
  let top = 36 + inset;
  for (const [index, box] of cards.entries()) {
    if (index === cut) top = 52 + inset;
    const rows = componentTextRows(box);
    // Limit each title line to the standard 256px card measure.
    rows.rows.title.limit = Math.min(256, rows.rows.title.limit);
    box.height = Math.max(box.height, stackCardRows(rows, box.height, 14, 11));
    if (rows.rows.title.parts?.length > 3) return;
    box.channelRows = rows;
    box.x = Math.max(extents[0], inset) + 24 + (index < cut ? 0 : width + gap);
    box.y = top;
    box.cx = box.x + box.width / 2;
    box.cy = top + box.height / 2;
    top += box.height + 36 + 2 * inset;
  }
  const paths = new Map();
  for (const [edge, track] of channels) {
    const { points, label, fromSide, toSide } = channelRoute(track, boxes.get(edge.from), boxes.get(edge.to));
    if (inset) {
      // Station reservation includes the frame rim. Keep the actual
      // opaque caption entirely outside it.
      label.width -= inset;
      label.lx += track.sign * inset / 2;
      label.x = label.lx - label.width / 2;
    }
    paths.set(edge, { points, d: connectorPath(points), station: label, side: fromSide, toSide });
  }
  const router = { pathFor: edge => paths.get(edge), connectionEndpointSide: (edge, end) => end === 'target' ? paths.get(edge).toSide : paths.get(edge).side };
  const next = compose(boxes, router.pathFor);
  const fonts = readingFonts(next.viewBox, {});
  if (fonts.title <= 14 && fonts.detail <= 11) return { next: { ...next, channelFont: 11 }, candidate: router };
}
