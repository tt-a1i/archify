import { betterScore } from './architecture-composition.mjs';
import { AUTOMATIC_PORT_CORNER_GUTTER, READABLE_PORT_GAP, horizontalLabelClearance } from './routing-geometry.mjs';
import { move } from './structured-subtree-candidates.mjs';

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
