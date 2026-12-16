import { sideChannels, pairedChannels, refineTracks, channelRoute } from '../shared/side-channels.mjs';
import { balancedLines, stackCardRows, stationLines } from '../shared/wrapped-lines.mjs';
import { connectorPath } from '../shared/connector-style.mjs';
import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { componentTextRows } from './architecture-composition.mjs';
import {
  DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX, DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX,
  DESKTOP_READABILITY_VIEWPORT, ARCHITECTURE_TEXT_FLOOR,
} from '../shared/desktop-readability.mjs';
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
function arrangeBanks(cards, cut, edges, frames = [], sweepRanks = false) {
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
  const membership = cards.map(c => frames.map(f => Number(f.wraps.includes(c.id))).join(''));
  let best = cost();
  if (sweepRanks) {
    // Sweep both banks, retaining only improvements. Equal frame signatures
    // allow siblings to move without enclosing a non-member.
    const neighbors = cards.map(() => []);
    for (const [a, b] of pairs) {
      neighbors[a].push(b);
      neighbors[b].push(a);
    }
    const local = x => x < cut ? x : x - cut;
    for (const side of [0, 1, 1, 0]) {
      const groups = new Map();
      for (const [i, position] of order.entries()) {
        if (Number(position >= cut) !== side) continue;
        const group = membership[i];
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(i);
      }
      for (const members of groups.values()) {
        const previous = order.slice();
        const slots = members.map(i => order[i]).sort((a, b) => a - b);
        const center = i => neighbors[i].length
          ? neighbors[i].reduce((sum, j) => sum + local(order[j]), 0) / neighbors[i].length : local(order[i]);
        members.sort((a, b) => center(a) - center(b));
        members.forEach((i, j) => { order[i] = slots[j]; });
        const score = cost();
        if (score < best) best = score;
        else order.splice(0, order.length, ...previous);
      }
    }
  }
  for (let sweep = 0; sweep < 3; sweep++) {
    const before = best;
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        if (membership[i] !== membership[j]) continue;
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
  return best;
}

// Label stations occupy the row, not the card. Fold the outermost ports
// around the corners in order so their short vertical stems never cross.
export function fitPorts(box, channels, framed, margin = 8) {
  let height = box.height;
  const groups = new Map();
  for (const track of channels.values()) {
    const { from, to } = track.edge;
    if (from !== box.id && to !== box.id) continue;
    const key = from === box.id ? 'start' : 'end';
    if (Math.abs(track[key]) <= box.height / 2 - margin) continue;
    const sign = key === 'end' && track.across ? -track.sign : track.sign;
    const direction = Math.sign(track[key]);
    const corner = sign * 2 + direction;
    if (!groups.has(corner)) groups.set(corner, []);
    groups.get(corner).push({ track, key, sign, direction, offset: Math.abs(track[key]) });
  }
  for (const ports of groups.values()) {
    ports.sort((a, b) => a.offset - b.offset);
    const shift = Math.max(0, box.height / 2 + (framed ? 40 : 20) - ports[0].offset);
    const pitch = Math.min(22, (box.width / 2 - 7) / ports.length);
    for (const [i, { track, key, sign, direction, offset }] of ports.entries()) {
      track[key] = direction * (offset + shift);
      track[key + 'Corner'] = {
        x: box.cx + sign * (box.width / 2 - pitch * (i + 1)), direction,
      };
      const label = (track.labelAtEnd ? 'end' : 'start') === key;
      height = Math.max(height, 2 * (offset + shift) + (label ? track.height : 0) + 12);
    }
  }
  return height;
}

function attachCorner(points, box, corner, start) {
  const { x, direction } = corner;
  const tip = [x, box.cy + direction * box.height / 2];
  points.at(start ? 0 : -1)[0] = x;
  if (start) points.unshift(tip);
  else points.push(tip);
  return direction > 0 ? 'bottom' : 'top';
}

// Slide a whole bank, preserving local order and label clearance. An
// inter-bank jog either disappears or needs room for two rounded bends.
export function bankShift(boxes, channels, shiftCost = 2) {
  const deltas = [];
  for (const { sign, edge, across, start, end } of channels.values()) {
    if (across) deltas.push(sign * (boxes.get(edge.from).cy + start - boxes.get(edge.to).cy - end));
  }
  const steps = [0, ...deltas.flatMap(d => [d, d - 16, d + 16])];
  let shift = 0, best = Infinity;
  for (const step of steps) {
    if (Math.abs(step) > 100) continue;
    const spans = deltas.map(d => Math.abs(d - step));
    if (spans.some(d => d && d < 16)) continue;
    const cost = Math.abs(step) * shiftCost + spans.reduce((sum, d) => sum + (d ? 64 + d : 0), 0);
    if (cost < best) { shift = step; best = cost; }
  }
  return shift;
}

export function textChannels(components, connections, compose, frames = [], { paired, compact, ordered, tight }) {
  // Keep primary titles to three baselines. Include the icon rail when
  // growing the card, reserving the rest of the width for both channels.
  let width = Math.min(compact ? 216 : paired ? 280 : 352, Math.max(compact ? 196 : paired ? 260 : 340, ...components.map(c =>
    Math.ceil(minimumNodeTextWidth(c.label, 14) * 1.05 / 2) + 48)));
  const depth = Math.max(0, ...components.map(c => frames.filter(f => f.wraps.includes(c.id)).length));
  const inset = depth * 36;
  const cards = groupFrames(components, frames).map(c => ({ ...c, width, height: 0 }));
  const boxes = new Map(cards.map(c => [c.id, c]));
  const degree = new Map(cards.map(c => [c.id, connections.filter(e => e.from === c.id || e.to === c.id).length]));
  const stationUnits = paired ? 16 : depth ? 22 : 28;
  const measure = edge => {
    const parts = stationLines(edge.label, stationUnits);
    const width = Math.ceil(Math.max(0, ...parts.map(line => minimumNodeTextWidth(line, 11) * 1.05)));
    const height = parts.length * 16 + 6;
    const mask = Math.max(width + 16, 2 * height, parts.length > 1 ? 112 : 0);
    // Put local captions by the less crowded end. The rails between
    // banks have their own shared reservation and choose a side together.
    return { parts, width: mask + inset + changeEdgeLabelExtraWidth(edge), height, portPitch: 15, labelPitch: height + 6,
      labelAtEnd: degree.get(edge.to) < degree.get(edge.from) };
  };
  // Do not split a frame across banks. Prefer a cut that balances the
  // banks while keeping as many links as possible within each bank.
  let cut = cards.length;
  if (paired) {
    let best = Infinity;
    // A large middle frame can prevent every prefix cut. Consider
    // moving each whole frame to the first bank as well.
    let order;
    const cuts = [];
    const starts = [cards, ...frames.map(frame => {
      const ids = new Set(frame.wraps);
      return cards.slice().sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)));
    })];
    for (const sequence of starts) {
      for (let i = Math.ceil(cards.length / 3); i <= cards.length * 2 / 3; i++) {
        const left = new Set(sequence.slice(0, i).map(c => c.id));
        if (frames.some(f => f.wraps.some(id => left.has(id)) && f.wraps.some(id => !left.has(id)))) continue;
        const cost = Math.abs(2 * i - cards.length) + connections.filter(e => left.has(e.from) !== left.has(e.to)).length;
        if (ordered) cuts.push({ sequence, i, cost });
        if (cost < best) { cut = i; best = cost; order = sequence; }
      }
    }
    if (!order) return;
    if (ordered) {
      // A balanced prefix with few links across it can still interleave
      // most local routes. Compare a bounded set of whole-frame cuts.
      let lowest = Infinity;
      for (const candidate of cuts.sort((a, b) => a.cost - b.cost).slice(0, 6)) {
        const trial = candidate.sequence.slice();
        const score = arrangeBanks(trial, candidate.i, connections, frames, true) + candidate.cost;
        if (score < lowest) { lowest = score; cut = candidate.i; order = trial; }
      }
    }
    cards.splice(0, cards.length, ...order);
    if (!ordered && !frames.length) arrangeBanks(cards, cut, connections);
  }
  const banks = [cards.slice(0, cut), cards.slice(cut)];
  const { extents, channels, gap } = paired ? pairedChannels(banks, connections, measure, ordered, compact, tight)
    : sideChannels(cards, connections, measure);
  if (compact) {
    // Spend spare reader width on cards after measuring both outside
    // rails, the inter-bank gutter and the scene margins.
    const available = DESKTOP_READABILITY_VIEWPORT.width
      - DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX - DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX;
    const budget = available * 11 / ARCHITECTURE_TEXT_FLOOR.detail - 68;
    width = Math.max(width, Math.min(280, Math.floor((budget - extents[0] - extents[1] - gap) / 2)));
    for (const card of cards) card.width = width;
  }
  // Only pay for frame rims at a boundary change. Siblings can
  // share the same frame without repeating its title clearance.
  function rowGap(a, b) {
    if (!tight) return (compact ? 24 : 36) + 2 * inset;
    const changes = frames.filter(f => f.wraps.includes(a.id) !== f.wraps.includes(b?.id));
    return 28 + changes.length * 36;
  }
  let top = 36 + inset;
  const heights = new Map();
  for (const [index, box] of cards.entries()) {
    if (index === cut) top = 52 + inset;
    const reserved = box.height;
    box.height = 76;
    const rows = componentTextRows(box);
    // Limit each title line to the standard 256px card measure.
    rows.rows.title.limit = Math.min(256, rows.rows.title.limit);
    box.height = Math.max(box.height, stackCardRows(rows, box.height, 14, 11, balancedLines));
    if (rows.rows.title.parts?.length > 3) return;
    box.channelRows = rows;
    box.x = Math.max(extents[0], inset) + 24 + (index < cut ? 0 : width + gap);
    box.cx = box.x + box.width / 2;
    const height = Math.max(reserved, fitPorts(box, channels, inset));
    heights.set(box, height);
    if (!compact) {
      box.cy = top + height / 2;
      box.y = box.cy - box.height / 2;
      top += height + rowGap(box, cards[index + 1]);
    }
  }
  if (compact) {
    // Align opposite cards into rows, leaving staggered port baselines.
    let y = 36 + inset;
    for (let i = 0; i < Math.max(...banks.map(b => b.length)); i++) {
      const pair = banks.map(b => b[i]).filter(Boolean);
      const height = Math.max(...pair.map(c => heights.get(c)));
      for (const [j, box] of pair.entries()) {
        box.cy = y + j * 20 + height / 2;
        box.y = box.cy - box.height / 2;
      }
      y += height + Math.max(...banks.filter(bank => bank[i]).map(bank => rowGap(bank[i], bank[i + 1])));
    }
    const bottoms = banks.map(bank => bank.at(-1).cy + heights.get(bank.at(-1)) / 2);
    for (const [i, bank] of banks.entries()) {
      const delta = Math.floor((Math.max(...bottoms) - bottoms[i]) / 2);
      for (const box of bank) { box.y += delta; box.cy += delta; }
    }
  }
  if (paired) {
    const shift = bankShift(boxes, channels);
    for (const box of banks[Number(shift > 0)]) {
      box.y += Math.abs(shift);
      box.cy += Math.abs(shift);
    }
  }
  if (ordered) refineTracks(channels, gap, id => boxes.get(id).cy);
  const router = channelPaths(channels, boxes, inset);
  const next = compose(boxes, router.pathFor);
  const fonts = readingFonts(next.viewBox, {});
  if (fonts.title <= 14 && fonts.detail <= 11) return { next: { ...next, channelFont: 11 }, candidate: router };
}

export function channelPaths(channels, boxes, inset, paths = new Map()) {
  for (const [edge, track] of channels) {
    const from = boxes.get(edge.from), to = boxes.get(edge.to);
    const { points, label, fromSide, toSide } = channelRoute(track, from, to);
    if (track.across && points[0][1] === points.at(-1)[1]) points.splice(1, 2);
    if (inset) {
      // Station reservation includes the frame rim. Keep the actual
      // opaque caption entirely outside it.
      label.width -= inset;
      label.lx += (track.labelAtEnd && track.across ? -track.sign : track.sign) * inset / 2;
      label.x = label.lx - label.width / 2;
    }
    const side = track.startCorner ? attachCorner(points, from, track.startCorner, true) : fromSide;
    const end = track.endCorner ? attachCorner(points, to, track.endCorner, false) : toSide;
    paths.set(edge, { points, d: connectorPath(points), station: label, side, toSide: end });
  }
  return {
    pathFor: edge => paths.get(edge),
    connectionEndpointSide: (edge, end) => end === 'target' ? paths.get(edge).toSide : paths.get(edge).side,
  };
}
