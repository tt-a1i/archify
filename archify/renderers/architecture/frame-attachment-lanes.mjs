import { betterScore } from './architecture-composition.mjs';
import { AUTOMATIC_PORT_CORNER_GUTTER, READABLE_PORT_GAP, horizontalLabelClearance } from './routing-geometry.mjs';
import { move } from './structured-subtree-candidates.mjs';

// Several siblings receive from one endpoint and all report back to
// another. Bring the two endpoints to the same edge of their own frame,
// then nest the returns around a single stack between them. Each sibling
// can receive on the right and return on the left without crossing a peer.
export function stackedFrameReturns({ boxes, titles }, connections) {
  if (titles.boundaries.length !== 2 || boxes.size > 16) return;
  const [group, main] = titles.boundaries.slice().sort((a, b) => a.wraps.length - b.wraps.length);
  if (group.wraps.length < 2 || group.wraps.length > 4 || group.wraps.some(id => main.wraps.includes(id))) return;
  const incoming = id => connections.filter(edge => edge.to === id);
  const outgoing = id => connections.filter(edge => edge.from === id);
  const sender = incoming(group.wraps[0])[0]?.from;
  const receiver = outgoing(group.wraps[0])[0]?.to;
  if (!main.wraps.includes(sender) || !main.wraps.includes(receiver) || sender === receiver) return;
  if (!group.wraps.every(id => incoming(id).length === 1 && incoming(id)[0].from === sender
    && outgoing(id).length === 1 && outgoing(id)[0].to === receiver)) return;

  const neighbors = id => [...incoming(id).map(edge => edge.from), ...outgoing(id).map(edge => edge.to)];
  const outside = [...boxes.keys()].filter(id => !group.wraps.includes(id) && !main.wraps.includes(id));
  const entries = new Set(outside.flatMap(neighbors));
  if (!entries.size || entries.has(sender) || [...entries].some(id => !main.wraps.includes(id))) return;
  // Walk up from the two endpoints. Keep the cards that interact with
  // outsiders on the exposed flank and the private continuation opposite.
  const left = new Set([receiver, ...entries, ...neighbors(receiver).filter(id => main.wraps.includes(id) && id !== sender)]);
  const column = (start, exposed) => {
    const seen = new Set([start]);
    for (const id of seen) {
      for (const peer of neighbors(id)) {
        if (main.wraps.includes(peer) && left.has(peer) === exposed) seen.add(peer);
      }
    }
    return [...seen];
  };
  const columns = [column(receiver, true), column(sender, false)];
  if (columns[0].length + columns[1].length !== main.wraps.length) return;
  const width = ids => Math.max(...ids.map(id => boxes.get(id).width));
  const [first, second] = columns.map(width);
  const clearance = (a, b) => Math.max(0, ...connections.filter(edge =>
    (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)).map(horizontalLabelClearance));
  const row = new Map(columns.flatMap(ids => ids.map((id, i) => [id, i])));
  const height = Array.from({ length: Math.max(...columns.map(ids => ids.length)) }, (_, i) =>
    Math.max(...columns.map(ids => boxes.get(ids[i])?.height ?? 0)));
  const top = height.map((_, i) => height.slice(i + 1).reduce((y, h) => y + h + 68, 0));
  const moved = new Map(boxes);
  function place(id, cx, i) {
    const card = boxes.get(id);
    moved.set(id, move(card, cx - card.width / 2, top[i] + (height[i] - card.height) / 2));
  }
  let edge = 0;
  for (const id of outside) {
    const peers = neighbors(id);
    if (!peers.length) return;
    const i = Math.max(...peers.map(peer => row.get(peer)));
    // Indent short branches so the longer approach can pass behind them.
    const inset = peers.length === 1 ? 48 : 0;
    place(id, inset + boxes.get(id).width / 2, i);
    edge = Math.max(edge, inset + boxes.get(id).width + Math.max(72, ...peers.map(peer => clearance(id, peer))));
  }
  const gap = Math.max(72, ...columns[0].map((id, i) => clearance(id, columns[1][i])));
  const centers = [edge + first / 2, edge + first + gap + second / 2];
  columns.forEach((ids, side) => ids.forEach((id, i) => place(id, centers[side], i)));
  let y = top[0] + height[0] + 100;
  for (const id of group.wraps) {
    const card = boxes.get(id);
    moved.set(id, move(card, (centers[0] + centers[1] - card.width) / 2, y));
    y += card.height + 48;
  }
  return { moved };
}

function* rowOrders(cards) {
  if (cards.length <= 1) yield cards;
  else for (const card of cards) {
    for (const rest of rowOrders(cards.filter(other => other !== card))) yield [card, ...rest];
  }
}

// Each outside card covers an interval of slots along the frame. On either
// side, disjoint intervals (or a shared endpoint) admit parallel approaches.
// At most one outer return can pass behind the row instead of through it.
function rankLanes(order, links, endpoint, sides, original, returns) {
  const index = new Map(order.map((card, i) => [card.id, i]));
  let best;
  for (const bypass of [undefined, ...returns]) {
    if (bypass && ![0, order.length - 1].includes(index.get(endpoint(bypass)))) continue;
    const intervals = links.map((edges, i) => {
      const slots = edges.filter(edge => edge !== bypass).map(edge => index.get(endpoint(edge)));
      return { i, low: Math.min(...slots), high: Math.max(...slots) };
    }).sort((a, b) => a.low - b.low || a.high - b.high);
    const reach = intervals.reduce((sum, { low, high, i }) => sum + (high - low) * links[i].length, 0);
    for (const side of sides) {
      const end = [-1, -1];
      const fits = intervals.every(({ low, high, i }) => {
        if (low < end[side[i]]) return false;
        end[side[i]] = high;
        return true;
      });
      if (!fits) continue;
      // Keep the earliest declared entry points in place when costs tie.
      const changed = side.map((value, i) => Number(value !== original[i]));
      const imbalance = Math.abs(side.length - 2 * side.filter(Boolean).length);
      const score = [Number(Boolean(bypass)), reach, imbalance, changed.filter(Boolean).length, ...changed];
      if (!best || betterScore(score, best.score)) best = { order, intervals, side, bypass, score };
    }
  }
  return best;
}

export function frameAttachmentLanes({ boxes, titles }, connections) {
  const [frame, second] = titles.boundaries;
  if (!frame || second || boxes.size > 10) return;
  const inner = frame.wraps.map(id => boxes.get(id));
  const outer = [...boxes.values()].filter(card => !inner.includes(card));
  if (inner.length < 3 || inner.length > 6 || outer.length < 3 || outer.length > 6
      || !inner.every(card => card && card.cy === inner[0].cy)) return;
  const levels = [...new Set(outer.map(card => card.cy))].sort((a, b) => a - b);
  if (levels.length !== 2 || levels[0] >= frame.y || levels[1] <= frame.y + frame.height) return;
  const inside = id => frame.wraps.includes(id);
  if (connections.some(({ from, to }) => from === to || (!inside(from) && !inside(to)))) return;
  const internal = connections.filter(({ from, to }) => inside(from) && inside(to));
  const links = outer.map(card => connections.filter(({ from, to }) => from === card.id || to === card.id));
  if (links.some(edges => !edges.length)) return;
  const mixed = outer.map((card, i) => links[i].some(edge => edge.from === card.id)
    && links[i].some(edge => edge.to === card.id));
  if (mixed.filter(Boolean).length < 2) return;
  const original = outer.map(card => levels.indexOf(card.cy));
  const sides = [];
  // Keep both rows occupied. Only peers that both send and receive
  // may switch sides, so sources and terminals stay put.
  for (let mask = 1; mask < 2 ** outer.length - 1; mask++) {
    const side = outer.map((_, i) => (mask >> i) & 1);
    if (side.every((s, i) => mixed[i] || s === original[i])) sides.push(side);
  }
  const endpoint = edge => inside(edge.from) ? edge.from : edge.to;
  const returns = links.flatMap(edges => new Set(edges.map(endpoint)).size < 3 ? []
    : edges.filter(edge => edges.every(other => other === edge || endpoint(other) !== endpoint(edge))));
  let best;
  // Only the winning assignment is routed. Keep internal neighbors
  // adjacent, so their own link never has to cut through these intervals.
  for (const order of rowOrders(inner)) {
    const ids = order.map(card => card.id);
    if (internal.some(({ from, to }) => Math.abs(ids.indexOf(from) - ids.indexOf(to)) !== 1)) continue;
    const plan = rankLanes(order, links, endpoint, sides, original, returns);
    if (plan && (!best || betterScore(plan.score, best.score))) best = plan;
  }
  if (!best) return;
  const { order, intervals, side, bypass } = best;
  const row = inner.slice().sort((a, b) => a.x - b.x);
  // A narrow peer centered over two neighbors must reach beyond the gap
  // by both port insets on each side, plus space for any return arrows.
  const room = intervals.filter(({ low, high }) => high === low + 1).map(({ i }) => {
    const extra = links[i].filter(edge => edge !== bypass).length - 2;
    return outer[i].width - 4 * AUTOMATIC_PORT_CORNER_GUTTER - extra * READABLE_PORT_GAP;
  });
  const gap = Math.max(40, Math.min(...room, ...row.slice(1).map((card, i) => card.x - row[i].x - row[i].width)));
  const moved = new Map(boxes);
  let x = row[0].x;
  for (const [i, card] of order.entries()) {
    if (i) {
      const pair = [card.id, order[i - 1].id];
      x += Math.max(gap, ...internal.filter(edge => pair.includes(edge.from) && pair.includes(edge.to))
        .map(horizontalLabelClearance));
    }
    moved.set(card.id, move(card, x, card.y));
    x += card.width;
  }
  const center = i => moved.get(order[i].id).cx;
  for (const { low, high, i } of intervals) {
    const card = outer[i];
    moved.set(card.id, move(card, (center(low) + center(high) - card.width) / 2, levels[side[i]] - card.height / 2));
  }
  if (!bypass) return { moved };
  const rail = side[links.findIndex(edges => edges.includes(bypass))] ? 'bottom' : 'top';
  return { moved, routingOptions: { sideFor: edge => edge === bypass ? rail : undefined } };
}
