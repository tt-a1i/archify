import { betterScore } from './architecture-composition.mjs';
import { AUTOMATIC_PORT_CORNER_GUTTER, READABLE_PORT_GAP, READABLE_FRAME_GAP, connectionLabelBoxAt, horizontalLabelClearance } from './routing-geometry.mjs';
import { move } from './structured-subtree-candidates.mjs';

// Two independent frames share a service. Putting that service beyond
// either frame sends the other frame's connections through unrelated
// components. Put it between the groups and face their leaves outwards.
export function sharedHubPlacement({ boxes, titles }, connections, { compact = false } = {}) {
  const frames = titles.boundaries;
  if (frames.length !== 2 || boxes.size > 18 || connections.length !== boxes.size - 1
      || frames.some(frame => frame.wraps.length > 4)) return;
  const members = new Set(frames.flatMap(frame => frame.wraps));
  if (members.size !== frames[0].wraps.length + frames[1].wraps.length || [...members].some(id => !boxes.has(id))) return;
  const links = new Map([...boxes.keys()].map(id => [id, []]));
  for (const { from, to } of connections) {
    if (!links.has(from) || !links.has(to) || from === to) return;
    links.get(from).push(to);
    links.get(to).push(from);
  }
  const hubs = [...links.keys()].filter(id => !members.has(id) && frames.every(frame =>
    frame.wraps.filter(peer => links.get(id).includes(peer)).length >= 2));
  if (hubs.length !== 1) return;
  const hub = hubs[0];
  const arms = links.get(hub);
  const outside = arms.filter(id => !members.has(id));
  const leaves = id => links.get(id).filter(peer => peer !== hub);
  // Only move a complete two-level tree. A bare star already has a
  // shorter placement, and a cross-link may need a different order.
  if (outside.length > 2 || arms.length === connections.length || new Set(arms).size !== arms.length
      || arms.some(id => leaves(id).length > 2 || leaves(id).some(peer => links.get(peer).length !== 1))
      || arms.length + arms.flatMap(leaves).length !== connections.length) return;

  const width = id => boxes.get(id).width;
  const height = id => boxes.get(id).height;
  const external = id => leaves(id).filter(peer => !members.has(peer));
  const attached = frame => frame.wraps.filter(id => arms.includes(id));
  const outerCount = frame => attached(frame).flatMap(external).length;
  const paired = outside.length === 2;
  const frameGap = compact ? 60 : 72;
  const leafGap = compact ? 40 : 48;
  const gap = compact ? 24 : 36;
  // When both frames fill four slots, keep the full side lanes for
  // captions between the upper and lower elbow on each side.
  const sideGap = compact && frames.some(frame => attached(frame).length < 4) ? 48 : 72;
  const span = ids => ids.reduce((sum, id, i) => sum + width(id) + (i ? gap : 0), 0);
  function horizontalPitch(a, b) {
    const edge = connections.find(({ from, to }) => (from === a && to === b) || (from === b && to === a));
    return (width(a) + width(b)) / 2 + Math.max(56, horizontalLabelClearance(edge));
  }
  const moved = new Map();
  function place(id, x, y) {
    moved.set(id, move(boxes.get(id), x - width(id) / 2, y - height(id) / 2));
  }
  place(hub, 0, 0);
  const wideFan = paired && frames.some(frame => attached(frame).length > 3);
  const flanks = new Map();
  const ordered = [...frames].sort((a, b) => outerCount(a) - outerCount(b));
  for (const [index, frame] of ordered.entries()) {
    // Put the two largest branches on opposite ends. Align the middle
    // member (or gap between members) with the shared service.
    const row = attached(frame).sort((a, b) => leaves(b).length - leaves(a).length);
    if (row.length > 2) row.push(...row.splice(1, 1));
    // A wide row needs the top or bottom ports for its middle members.
    // Approach the service from the sides for the two outermost members.
    if (wideFan && row.length >= 3) {
      flanks.set(row[0], 'left');
      flanks.set(row.at(-1), 'right');
    }
    const centers = [0];
    for (let j = 1; j < row.length; j++) {
      const a = row[j - 1], b = row[j];
      centers.push(centers.at(-1) + gap + Math.max(width(a) + width(b), span(external(a)) + span(external(b))) / 2);
    }
    const mid = (centers[Math.floor((row.length - 1) / 2)] + centers[Math.floor(row.length / 2)]) / 2;
    const sign = index ? 1 : -1;
    const half = Math.max(...frame.wraps.map(height)) / 2 + (frame.pad ?? 30);
    const y = sign * (height(hub) / 2 + half + frameGap);
    for (const [j, id] of row.entries()) {
      const x = centers[j] - mid;
      place(id, x, y);
      const inner = leaves(id).filter(peer => members.has(peer));
      if (inner.length) {
        const [peer] = inner;
        if (inner.length > 1 || !frame.wraps.includes(peer) || (j && j !== row.length - 1)) return;
        place(peer, x + (j ? 1 : -1) * horizontalPitch(id, peer), y);
      }
      const extras = external(id);
      let left = x - span(extras) / 2;
      for (const peer of extras) {
        place(peer, left + width(peer) / 2, y + sign * (half + height(peer) / 2 + leafGap));
        left += width(peer) + gap;
      }
    }
  }
  // Two independent branches can read straight through the service.
  // Put the input first when only one is upstream of the shared node.
  const incoming = id => connections.some(edge => edge.from === id && edge.to === hub);
  if (paired && incoming(outside[1]) && !incoming(outside[0])) outside.reverse();
  for (const [i, id] of outside.entries()) {
    const sign = paired && i === 0 ? -1 : 1;
    const ends = external(id);
    if (paired && !wideFan && ends.length <= 1) {
      const x = sign * horizontalPitch(hub, id);
      place(id, x, 0);
      for (const peer of ends) place(peer, x + sign * horizontalPitch(id, peer), 0);
      continue;
    }
    // Leave the approach to the service open for wider fans.
    const extent = Math.max(...[...moved.values()].map(box => sign * box.cx + box.width / 2));
    const x = sign * (extent + sideGap + Math.max(width(id), ...ends.map(width)) / 2);
    place(id, x, 0);
    ends.forEach((peer, index) => place(peer, x, (index ? 1 : -1) * ((height(id) + height(peer)) / 2 + 72)));
  }
  if (moved.size !== boxes.size) return;
  if (!flanks.size) return { moved, paired };
  const sideFor = (edge, end) => {
    if (end === 'source' && edge.from === hub) return flanks.get(edge.to);
    if (end === 'target' && edge.to === hub) return flanks.get(edge.from);
  };
  return { moved, paired, routingOptions: { sideFor } };
}

// Siblings all receive from one endpoint and report to another. A
// reply to the sender is a separate edge from the report. Identify the
// roles from adjacency, including when both frames have the same size.
export function* frameReturnPlacements({ boxes, titles }, connections) {
  const frames = titles.boundaries;
  if (frames.length !== 2 || boxes.size > 16 || frames[0].wraps.some(id => frames[1].wraps.includes(id))) return;
  const incoming = id => connections.filter(edge => edge.to === id);
  const outgoing = id => connections.filter(edge => edge.from === id);
  const neighbors = id => [...incoming(id).map(edge => edge.from), ...outgoing(id).map(edge => edge.to)];
  const clearance = (a, b) => Math.max(0, ...connections.filter(edge =>
    (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)).map(horizontalLabelClearance));
  for (const group of frames) {
    const main = frames.find(frame => frame !== group);
    if (group.wraps.length < 2 || group.wraps.length > 4) continue;
    const sender = incoming(group.wraps[0])[0]?.from;
    const receiver = outgoing(group.wraps[0]).find(edge => edge.to !== sender)?.to;
    if (!main.wraps.includes(sender) || !boxes.has(receiver) || group.wraps.includes(receiver)) continue;
    if (!group.wraps.every(id => {
      const requests = incoming(id);
      const reports = outgoing(id);
      return requests.length === 1 && requests[0].from === sender
        && reports.filter(edge => edge.to === receiver).length === 1
        && reports.length <= 2 && reports.every(edge => edge.to === sender || edge.to === receiver);
    })) continue;
    const outside = [...boxes.keys()].filter(id => !group.wraps.includes(id) && !main.wraps.includes(id));
    const replies = group.wraps.filter(id => outgoing(id).length === 2).length;
    const fan = { boxes, group, main, sender, receiver, outside, neighbors, clearance, replies };
    if (replies) {
      const shared = sharedReturnPlacement(fan, connections);
      if (shared) yield shared;
      // Reports may reach the core through a single outside collector.
      const relay = outside.includes(receiver) ? receiver : null;
      if (!relay || (outgoing(relay).length === 1 && incoming(relay).length === group.wraps.length)) {
        const entry = relay ? outgoing(relay)[0].to : receiver;
        const beside = adjacentFrameReturns(fan, entry, relay, connections);
        if (beside) yield beside;
      }
    }
    if (main.wraps.includes(receiver)) {
      const stacked = stackedFrameReturns(fan);
      if (stacked) yield stacked;
    }
    return;
  }
}

// Stack the entry, sender and collector between the outside dependency
// and the two peers. Stagger the peers so the upper one's report can
// pass the lower card and reach the collector underneath both frames.
function sharedReturnPlacement({ boxes, main, group, sender, receiver, outside, neighbors }, connections) {
  if (group.wraps.length !== 2 || !main.wraps.includes(receiver) || main.wraps.length !== 3) return;
  const shared = outside.find(id => neighbors(id).includes(sender) && neighbors(id).includes(receiver));
  if (!shared || outside.length > 2 || neighbors(shared).some(id => id !== sender && id !== receiver)) return;
  const entry = main.wraps.find(id => id !== sender && id !== receiver);
  const source = outside.find(id => id !== shared);
  if (!neighbors(entry).includes(sender)) return;
  if (source && (!neighbors(source).length || neighbors(source).some(id => id !== entry))) return;

  const width = id => boxes.get(id)?.width ?? 0;
  const height = id => boxes.get(id)?.height ?? 0;
  const [first, last] = [...group.wraps].sort((a, b) => width(b) - width(a));
  const pad = main.pad ?? 30;
  const labelWidth = (a, b) => Math.max(0, ...connections.filter(edge => edge.label && (
    (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)
  )).map(edge => connectionLabelBoxAt(edge, [0, 0]).width));
  // Allow captions on both sides of the vertical request/reply pair.
  const entryWidth = boxes.get(entry).size ? width(entry) : Math.max(width(entry),
    Math.ceil(2 * (labelWidth(entry, sender) + AUTOMATIC_PORT_CORNER_GUTTER - pad)));
  const core = Math.max(width(sender), width(receiver), entryWidth);
  const reach = (id, peer) => width(id) / 2 + Math.max(72, labelWidth(id, peer) + 20);
  const x = core / 2 + pad + Math.max(reach(source, entry), reach(shared, receiver));
  const fanPad = group.pad ?? 30;
  const caption = Math.max(labelWidth(sender, first), labelWidth(receiver, last));
  const gap = pad + fanPad + Math.max(72, caption + AUTOMATIC_PORT_CORNER_GUTTER);
  const fanX = x + gap + (core + width(last)) / 2;
  const offset = width(last) / 2 + AUTOMATIC_PORT_CORNER_GUTTER;
  const rowGap = 2 * AUTOMATIC_PORT_CORNER_GUTTER + READABLE_PORT_GAP;
  const upper = Math.max(height(sender), height(first));
  const lower = Math.max(height(receiver), height(last));
  const top = (Math.max(height(source), height(entry)) + upper) / 2 + rowGap;
  const bottom = top + (upper + lower) / 2 + rowGap + READABLE_FRAME_GAP;
  const moved = new Map(boxes);
  function place(id, cx, cy) {
    const box = moved.get(id);
    moved.set(id, move(box, cx - box.width / 2, cy - box.height / 2));
  }
  if (source) place(source, 0, 0);
  moved.set(entry, { ...boxes.get(entry), width: entryWidth });
  place(entry, x, 0);
  place(sender, x, top);
  place(first, fanX + offset, top);
  place(receiver, x, bottom);
  place(last, fanX, bottom);
  place(shared, 0, bottom);
  // Reserve facing ports for horizontal transfers. Between rows,
  // requests and replies share the middle, and the remaining report
  // passes beyond the two frame borders.
  const reservedSides = new Map();
  function reserve(a, b, fromSide, toSide) {
    for (const edge of connections) {
      if (edge.from === a && edge.to === b) reservedSides.set(edge, { fromSide, toSide });
      if (edge.from === b && edge.to === a) reservedSides.set(edge, { fromSide: toSide, toSide: fromSide });
    }
  }
  if (source) reserve(source, entry, 'right', 'left');
  reserve(entry, sender, 'bottom', 'top');
  reserve(shared, receiver, 'right', 'left');
  reserve(sender, shared, 'left', 'top');
  reserve(sender, first, 'right', 'left');
  reserve(receiver, last, 'right', 'left');
  reserve(sender, last, 'bottom', 'top');
  reserve(first, receiver, 'bottom', 'bottom');
  const preferredCandidates = ({ conn, to, start, end }) => {
    if (conn.from !== first || conn.to !== receiver) return;
    const y = to.cy + lower / 2 + Math.max(pad, fanPad) + READABLE_FRAME_GAP;
    return [[[start[0], y], [end[0], y]]];
  };
  return { moved, routingOptions: { reservedSides, preferredCandidates } };
}

// Put reciprocal edges between facing cards. A second row of the core
// carries their reports back above the fan, leaving the lower title rail
// free. Place external cards on the side of their own core endpoint.
function adjacentFrameReturns({ boxes, main, group, sender, outside, neighbors, clearance }, entry, relay, connections) {
  if (!main.wraps.includes(entry) || entry === sender || main.wraps.length > 3) return;
  const bridge = main.wraps.find(id => id !== entry && id !== sender);
  if (bridge && !(neighbors(bridge).includes(sender) && neighbors(bridge).includes(entry))) return;
  const peers = outside.filter(id => id !== relay);
  const top = peers.filter(id => neighbors(id).every(peer => peer === entry));
  const bottom = peers.filter(id => !top.includes(id));
  if (top.length > 1 || bottom.length > 1 || peers.some(id =>
    !neighbors(id).length || neighbors(id).some(peer => !main.wraps.includes(peer)))) return;
  const width = id => boxes.get(id)?.width ?? 0;
  const height = id => boxes.get(id)?.height ?? 0;
  const corePad = main.pad ?? 30;
  const fanPad = group.pad ?? 30;
  const outerWidth = Math.max(0, ...peers.map(width));
  const coreWidth = Math.max(width(entry), width(bridge || sender));
  const outerGap = peers.length ? corePad + Math.max(72,
    ...peers.flatMap(id => neighbors(id).map(peer => clearance(id, peer)))) : 0;
  const coreX = outerWidth + outerGap + coreWidth / 2;
  const hubX = bridge ? coreX + coreWidth / 2 + Math.max(72, clearance(bridge, sender)) + width(sender) / 2 : coreX;
  const fanWidth = Math.max(...group.wraps.map(width));
  const inset = Math.max(fanPad, corePad + (bridge ? 0 : (coreWidth - width(sender)) / 2));
  const labelWidth = Math.max(0, ...connections.filter(edge => edge.label && (
    (edge.from === sender && group.wraps.includes(edge.to)) || (edge.to === sender && group.wraps.includes(edge.from))
  )).map(edge => connectionLabelBoxAt(edge, [0, 0]).width));
  const fanX = hubX + width(sender) / 2 + Math.max(72, labelWidth + 2 * (inset + 4)) + fanWidth / 2;
  const topHeight = Math.max(height(entry), height(relay), height(top[0]));
  const rowGap = 2 * READABLE_FRAME_GAP;
  const stack = group.wraps.reduce((h, id) => h + height(id) + rowGap, -rowGap);
  // Only a relay occupies the rail directly above the second frame.
  const topGap = fanPad + (relay ? corePad : READABLE_FRAME_GAP);
  const lowerY = topHeight + topGap + Math.max(stack, height(bridge), height(sender), height(bottom[0])) / 2;
  const moved = new Map(boxes);
  function place(id, cx, cy, minHeight = 0) {
    if (!id) return;
    const card = boxes.get(id);
    const h = card.size ? card.height : Math.max(card.height, minHeight);
    moved.set(id, move({ ...card, height: h }, cx - card.width / 2, cy - h / 2));
  }
  place(top[0], outerWidth / 2, topHeight / 2);
  place(entry, coreX, topHeight / 2);
  place(relay, fanX, topHeight / 2);
  place(bottom[0], outerWidth / 2, lowerY);
  place(bridge, coreX, lowerY);
  place(sender, hubX, lowerY, stack);
  let y = lowerY - stack / 2;
  for (const id of group.wraps) {
    place(id, fanX, y + height(id) / 2);
    y += height(id) + rowGap;
  }
  // Keep reports returning to the core on the outside of the stack.
  // Its left face already carries each request and reply.
  const sideFor = (edge, end) => {
    if (end === 'source' && edge.to === entry && group.wraps.includes(edge.from)) return 'right';
  };
  return { moved, routingOptions: { sideFor } };
}

// Nest returns around a single stack between the two core endpoints.
// Each sibling receives on the right and reports to the left.
function stackedFrameReturns({ boxes, group, main, sender, receiver, outside, neighbors, clearance, replies }) {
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
  const row = new Map(columns.flatMap(ids => ids.map((id, i) => [id, i])));
  const height = Array.from({ length: Math.max(...columns.map(ids => ids.length)) }, (_, i) =>
    Math.max(...columns.map(ids => boxes.get(ids[i])?.height ?? 0)));
  const rowGap = replies ? 48 : 68;
  const top = height.map((_, i) => height.slice(i + 1).reduce((y, h) => y + h + rowGap, 0));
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
  // Balance the stack by its number of attachments on each side. A
  // reciprocal fan needs more room beside the opposite report labels.
  const reports = group.wraps.length;
  const requests = reports + replies;
  const center = (centers[0] * reports + centers[1] * requests) / (reports + requests);
  let y = top[0] + height[0] + 100;
  for (const id of group.wraps) {
    const card = boxes.get(id);
    moved.set(id, move(card, center - card.width / 2, y));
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
