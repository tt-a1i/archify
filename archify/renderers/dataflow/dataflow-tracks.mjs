import { anchor, polylinePath, polylineSegments as segmentsOf, segmentIntersectsRect, segmentRectClearanceWithin } from '../shared/geometry.mjs';
import { captionRail, diagramAreaTop, flowStrokeWidth, layout, stageGap } from './dataflow-layout.mjs';
import { hasPinnedFlowGeometry } from './joint-label-routing.mjs';

export function bypassRail(start, end, side) {
  return side === 'top' ? Math.min(start[1], end[1]) - 24 : Math.max(start[1], end[1]) + 24;
}

export function spansSibling(from, to, nodes) {
  if (from.stage !== to.stage) return false;
  for (const node of nodes.values()) {
    if (node.stage === from.stage && (node.cy - from.cy) * (node.cy - to.cy) < 0) return true;
  }
  return false;
}

// A non-overlapping caption can still read as part of a neighbouring
// branch. Ignore tight placements and subpixel differences at a tie.
export function detachedFlowLabels(routes, minimumGap = layout.labelH / 2, maxStraightGap = Infinity) {
  const detached = new Set();
  const paths = [...routes].map(([flow, { rect, points }]) => ({ flow, rect, segments: segmentsOf(points) }));
  for (const { flow, rect, segments } of paths) {
    if (!rect) continue;
    const gap = Math.min(...segments.map(segment => segmentRectClearanceWithin(segment, rect, Infinity)));
    if (gap <= minimumGap) continue;
    if (segments.length === 1 && gap > maxStraightGap) {
      detached.add(flow);
      continue;
    }
    for (const peer of paths) {
      if (flow !== peer.flow && peer.segments
        .some(segment => segmentRectClearanceWithin(segment, rect, gap) < gap - 1)) {
        detached.add(flow);
        break;
      }
    }
  }
  return detached;
}

// An otherwise straight read/write pair can grow a four-turn detour
// just to leave room for two captions on the same side.
export function crowdedExchanges(dataflow, routes, detached) {
  const pairs = new Map();
  for (const [flow, route] of routes) {
    if (!flow.label || hasPinnedFlowGeometry(flow) || (route.bends < 4 && !detached.has(flow))) continue;
    const peer = dataflow.flows.find(other => other.from === flow.to && other.to === flow.from
      && other.label && !hasPinnedFlowGeometry(other));
    if (!peer) continue;
    const a = dataflow.nodes.find(node => node.id === flow.from);
    const b = dataflow.nodes.find(node => node.id === flow.to);
    if (a.row === b.row && Math.abs(a.stage - b.stage) === 1) pairs.set(flow, peer).set(peer, flow);
  }
  return pairs;
}

// When two clients share a store, sending one diagonal leg around the
// corner can bisect the return leg. Turn both together and leave the
// horizontal face for the same-row transfers. Try at most one free face.
export function diagonalExchange({ nodes, flows }, routes) {
  if (flows.length > 48) return;
  const boxes = new Map(nodes.map(node => [node.id, node]));
  if (flows.some(flow => !boxes.has(flow.from) || !boxes.has(flow.to))) return;
  const free = flows.filter(flow => !hasPinnedFlowGeometry(flow));
  for (const out of free) {
    const hub = boxes.get(out.from), peer = boxes.get(out.to);
    if (Math.abs(peer.row - hub.row) !== 1 || Math.abs(peer.stage - hub.stage) !== 1) continue;
    const back = free.find(flow => flow.from === peer.id && flow.to === hub.id);
    if (!back) continue;
    const straight = free.filter(flow => {
      if (flow.from !== hub.id && flow.to !== hub.id) return false;
      const other = boxes.get(flow.from === hub.id ? flow.to : flow.from);
      return other.row === hub.row && other.stage === peer.stage;
    });
    if (straight.length < 2) continue;
    // A fourth box can block both one-turn paths. Keep both directions
    // in the gap between the rows instead of sharing the same two bends.
    const parallel = nodes.some(node => node.stage === hub.stage && node.row === peer.row);
    const hubSide = peer.row > hub.row ? 'bottom' : 'top';
    const peerSide = parallel ? (hubSide === 'top' ? 'bottom' : 'top') : (peer.stage > hub.stage ? 'left' : 'right');
    const busy = (id, side) => flows.some(flow => flow !== out && flow !== back && (
      (flow.from === id && routes?.get(flow)?.sides.fromSide === side)
      || (flow.to === id && routes?.get(flow)?.sides.toSide === side)));
    if (busy(hub.id, hubSide) || (parallel && busy(peer.id, peerSide))) continue;
    const reverse = !parallel && (peer.row > hub.row) === (peer.stage > hub.stage);
    return { out, back, hubSide, peerSide, reverse, parallel };
  }
}

export function verticalExchanges({ nodes, flows }) {
  const pairs = new Map();
  if (flows.length > 48) return pairs;
  const stages = new Map(nodes.map(node => [node.id, node.stage]));
  const free = flows.filter(flow => flow.label && !hasPinnedFlowGeometry(flow)
    && flow.from !== flow.to && stages.has(flow.from) && stages.get(flow.from) === stages.get(flow.to));
  for (const flow of free) {
    const peer = free.find(other => other.from === flow.to && other.to === flow.from);
    if (peer) pairs.set(flow, peer);
  }
  return pairs;
}

// A third flow reaching past a read/write pair can displace both of
// its ports. Try taking that flow around the outside of the column,
// keeping its caption in the gap furthest from the two short arrows.
export function* verticalReturnPlans({ nodes, flows }, routes, retryPairs, outside) {
  const verticalPairs = retryPairs ?? verticalExchanges({ nodes, flows });
  if (!verticalPairs.size) return;
  const boxes = new Map(nodes.map(node => [node.id, node]));
  const occupied = new Map();
  for (const [flow, reverse] of verticalPairs) {
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    if (Math.abs(a.row - b.row) !== 1) continue;
    if (retryPairs || routes.get(flow)?.bends >= 4 || routes.get(reverse)?.bends >= 4) {
      occupied.set(a, b);
    }
  }
  if (!occupied.size) return;
  if (!outside) {
    const skipsPeer = (a, b) => a.stage === b.stage && occupied.has(a)
      && (occupied.get(a).row - a.row) * (b.row - a.row) > 1;
    for (const flow of flows) {
      if (hasPinnedFlowGeometry(flow)) continue;
      const a = boxes.get(flow.from), b = boxes.get(flow.to);
      if (!skipsPeer(a, b) && !skipsPeer(b, a)) continue;
      const pairedEnd = skipsPeer(a, b) ? 'from' : 'to';
      for (const side of ['left', 'right']) yield { verticalPairs, outside: { flow, side, pairedEnd } };
      break;
    }
  }
  if (!retryPairs) yield { verticalPairs };
}

const linked = (flows, a, b, directed = false) => flows.some(({ from, to }) =>
  (a.id === from && b.id === to) || (!directed && b.id === from && a.id === to));

function oppositeDiagonal(a, b, peers, boxes, flows, directed) {
  return peers.find(other => {
    const c = boxes.get(other.from), d = boxes.get(other.to);
    return c.stage === b.stage - Math.sign(b.stage - a.stage) && d.stage === b.stage && c.row === b.row && d.row === a.row
      && linked(flows, a, d, directed) && linked(flows, c, b, directed);
  });
}

// Two inputs share a remote sink. The second input also reaches a
// join directly, while the first reaches it through one or more relays.
// Only follow forward edges inside the interval between the two cuts.
export function relayDiagonals(over, inner, boxes, flows) {
  const source = boxes.get(over.from), sink = boxes.get(over.to);
  if (sink.stage <= source.stage + 1 || over.from === inner.from || over.to === inner.to
    || boxes.get(inner.from).stage !== source.stage || boxes.get(inner.to).stage !== sink.stage
    || flows.some(f => f.from === sink.id) || !linked(flows, boxes.get(inner.from), sink, true)) return false;
  const reached = new Set([source.id]);
  for (const id of reached) {
    for (const { from, to } of flows) {
      if (from !== id) continue;
      if (to === inner.to && from !== source.id) return true;
      const stage = boxes.get(to).stage;
      if (stage > boxes.get(id).stage && stage < sink.stage) reached.add(to);
    }
  }
  return false;
}

export function fanDiagonal(flow, peers, boxes, flows) {
  const a = boxes.get(flow.from), b = boxes.get(flow.to);
  if (b.stage !== a.stage + 1 || Math.abs(a.row - b.row) !== 1) return;
  return oppositeDiagonal(a, b, peers, boxes, flows, true);
}

export const elbow = points => points.length === 4 && points[1][0] === points[2][0];

// A positive span is a shared shaft. At zero, two unrelated paths can
// look joined at their corners without a proper crossing or shared run.
export function turnOverlap(a, b, clearance = 4) {
  if (!elbow(a) || !elbow(b) || Math.abs(a[1][0] - b[1][0]) >= clearance) return -Infinity;
  return Math.min(Math.max(a[1][1], a[2][1]), Math.max(b[1][1], b[2][1]))
    - Math.max(Math.min(a[1][1], a[2][1]), Math.min(b[1][1], b[2][1]));
}

// A crossover halo extends 2px beyond the stroke along the entire
// connector. Keep the other shaft clear even for wider strokes.
export function inletShaftClearance(flow, points, other, peer) {
  const clearance = Math.max(6, (flowStrokeWidth(flow) + flowStrokeWidth(other)) / 2 + 2);
  return turnOverlap(points, peer, clearance - 0.0001) > 0 ? clearance : 0;
}

// In a forward K2,2 either pair can become the diagonals after row
// ordering. Consider the entire square, independent of the initial order.
export function crossedFan({ boxes, crossedFlows, roundedDiagonals }, { stages, flows }) {
  // A third branch can cross one of the diagonals too. Only free an
  // edge when there is a single unambiguous pair to route around.
  const diagonals = [...roundedDiagonals];
  for (const [flow, peers] of crossedFlows) {
    if (fanDiagonal(flow, peers, boxes, flows)) diagonals.push(flow);
  }
  if (diagonals.length !== 2) return;
  const [flow, other] = diagonals;
  const a = boxes.get(flow.from), b = boxes.get(flow.to);
  if (a.stage !== 0 && b.stage === stages.length - 1) return;
  const fan = flows.filter(f => (f.from === flow.from || f.from === other.from)
    && (f.to === flow.to || f.to === other.to));
  if (fan.length === 4) return fan;
}

// At either end of the pipeline, take one diagonal around the free
// outer face and reserve the gap for the other one.
export function terminalChannel({ boxes, crossedFlows, routes }, { stages, flows }) {
  if (crossedFlows.size !== 2 || flows.some(hasPinnedFlowGeometry)) return;
  const busy = (id, side) => [...routes].some(([flow, { sides }]) =>
    (flow.from === id && sides.fromSide === side) || (flow.to === id && sides.toSide === side));
  let initial;
  for (const [flow, peers] of crossedFlows) {
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    const span = b.stage - a.stage;
    if (Math.abs(span) !== 1 || Math.abs(a.row - b.row) !== 1) continue;
    const inner = oppositeDiagonal(a, b, peers, boxes, flows, true);
    if (!inner) continue;
    if (a.row === 0 && b.row === 1 && b.stage === (span > 0 ? stages.length - 1 : 0)) {
      const toSide = span > 0 ? 'right' : 'left';
      if (!busy(a.id, 'top') && !busy(b.id, toSide)) return { flow, inner, sides: { fromSide: 'top', toSide } };
    }
    if (a.stage !== 0 || busy(a.id, 'left')) continue;
    const toSide = a.row > b.row ? 'top' : 'bottom';
    if (busy(b.id, toSide)) continue;
    // A branch continuing into the spare row can leave beside the
    // incoming arrow, saving the turn spent on the outside approach.
    const onward = flows.find(other => {
      if (other.from !== b.id || routes.get(other)?.bends !== 2) return false;
      const next = boxes.get(other.to);
      return next.stage === b.stage + 1 && next.row - b.row === b.row - a.row;
    });
    const option = { flow, inner, sides: { fromSide: 'left', toSide }, onward };
    if (onward) return option;
    if (!initial || toSide === 'top') initial = option;
  }
  return initial;
}

// When both inputs feed both outputs, swapping rows simply moves the
// crossing. Keep the straight connections and move the longer diagonal
// into the gap between the rows. A diagonal skipping a stage can instead
// pass around the aligned destination and enter the other from outside.
export function crossingChannel({ rowPlan, boxes, routes }, previous) {
  if (!rowPlan) return;
  for (const [flow, peers] of rowPlan.crossedFlows) {
    if (previous?.has(flow)) continue;
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    const span = b.stage - a.stage;
    const skip = Math.abs(span) > 1;
    if (!span || Math.abs(a.row - b.row) !== 1 || (!skip && routes.get(flow).bends < 4)) continue;
    // A return loop has its own shorter bypass. For a skip both
    // producers must actually feed both destinations.
    const opposite = oppositeDiagonal(a, b, peers, boxes, rowPlan.flows, skip);
    if (opposite && skip) return new Map(previous).set(flow, {
      fromSide: a.row < b.row ? 'top' : 'bottom', toSide: span > 0 ? 'right' : 'left',
    });
    if (opposite) return new Map(previous).set(flow, a.row < b.row
      ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' });
  }
}

// Free the horizontal faces displaced by a diagonal between busy rows.
// First restore four-turn bridges, then make room for detached captions.
export function interRowChannels(dataflow, { routes, crossedFlows }, { detached, previous, stageOnly, inletPair } = {}) {
  const nodes = new Map(dataflow.nodes.map(node => [node.id, node]));
  const horizontal = new Map();
  const reserved = new Set();
  const key = (node, other) => node.id + '\0' + (stageOnly ? other.stage : Math.sign(other.stage - node.stage));
  const gap = (a, b) => Math.min(a.stage, b.stage) + '/' + Math.min(a.row, b.row);
  for (const [flow, route] of routes) {
    const a = nodes.get(flow.from), b = nodes.get(flow.to);
    if (previous?.has(flow)) {
      reserved.add(gap(a, b));
      continue;
    }
    reserved.add(flow.from + '\0' + route.sides.fromSide);
    reserved.add(flow.to + '\0' + route.sides.toSide);
    if (inletPair || hasPinnedFlowGeometry(flow)) continue;
    if (a.row !== b.row || a.stage === b.stage) continue;
    // A long bridge shares its facing ports with adjacent diagonals.
    // Only repair sibling crossings here. Other conflicts need the row search.
    if (Math.abs(a.stage - b.stage) > 1 && (route.bends < 4
      || !crossedFlows.get(flow)?.every(peer => peer.from === flow.from || peer.to === flow.to))) continue;
    if (detached && !detached.has(flow)) continue;
    for (const id of [key(a, b), key(b, a)]) horizontal.set(id, Math.max(horizontal.get(id) ?? 0, route.bends));
  }
  const channels = new Map(previous);
  // A crowded inlet needs a channel even when both through lines
  // are straight. Reserve the gap for one of its two diagonals.
  for (const flow of inletPair ?? routes.keys()) {
    if (hasPinnedFlowGeometry(flow)) continue;
    const a = nodes.get(flow.from), b = nodes.get(flow.to);
    if (Math.abs(a.stage - b.stage) !== 1 || Math.abs(a.row - b.row) !== 1) continue;
    const sourceBends = horizontal.get(key(a, b)), targetBends = horizontal.get(key(b, a));
    if (detached) {
      if (sourceBends === undefined && targetBends === undefined) continue;
    } else if (!inletPair
      && (sourceBends === undefined || targetBends === undefined || Math.max(sourceBends, targetBends) < 4)) continue;
    const fromSide = a.row < b.row ? 'bottom' : 'top';
    const toSide = a.row < b.row ? 'top' : 'bottom';
    const slots = [gap(a, b), a.id + '\0' + fromSide, b.id + '\0' + toSide];
    if (slots.some(slot => reserved.has(slot))) continue;
    // Two branches of a fan may use opposite halves of the same free
    // face. A single gap between consecutive stages has only one rail.
    if (detached) reserved.add(slots[0]);
    else for (const slot of slots) reserved.add(slot);
    channels.set(flow, { fromSide, toSide });
  }
  return channels;
}

// Rails in adjacent gaps can meet tip to tip even when their endpoints
// belong to different boxes in the same stage. Split those corners just
// as the normal port spread splits two arrows on the same face.
export function separateChannelEnds(channels, nodes, ports, spacing) {
  const ends = new Map();
  for (const [flow, { fromSide, toSide }] of channels) {
    const a = nodes.get(flow.from), b = nodes.get(flow.to);
    for (const [field, node, other, side] of [['from', a, b, fromSide], ['to', b, a, toSide]]) {
      if (side === 'left' || side === 'right') continue;
      const key = node.stage + '/' + Math.min(a.row, b.row);
      if (!ends.has(key)) ends.set(key, []);
      ends.get(key).push({ flow, field, node, other, side });
    }
  }
  for (const group of ends.values()) {
    if (group.length < 2) continue;
    for (const { flow, field, node, other, side } of group) {
      const pair = ports.get(flow) ?? {};
      if (pair[field]) continue;
      const point = anchor(node, side);
      point[0] += Math.sign(other.cx - node.cx) * spacing / 2;
      pair[field] = point;
      ports.set(flow, pair);
    }
  }
}

// Free the horizontal ports needed by adjacent reads and writes. A blocked
// long flow can use a clear rail above or below its row, leaving short flows
// on the facing sides. Reserve these exits before spreading any ports.
export function reserveBypasses(flows, nodes, sides, flowSides) {
  const occupied = (id, side) => flows.some(flow =>
    (flow.from === id && flowSides(flow).fromSide === side)
    || (flow.to === id && flowSides(flow).toSide === side));
  for (const flow of flows) {
    if (hasPinnedFlowGeometry(flow)) continue;
    const from = nodes.get(flow.from), to = nodes.get(flow.to);
    if (!from || !to || from.cy !== to.cy || Math.abs(from.stage - to.stage) < 2) continue;
    const across = [...nodes.values()].filter(n => n.stage >= Math.min(from.stage, to.stage)
      && n.stage <= Math.max(from.stage, to.stage));
    if (!across.some(n => n !== from && n !== to && n.y <= from.cy && n.y + n.height >= from.cy)) continue;
    const options = ['top', 'bottom'].map(side => {
      const top = side === 'top';
      const start = anchor(from, side), end = anchor(to, side);
      const y = bypassRail(start, end, side);
      const points = [start, [start[0], y], [end[0], y], end];
      if (occupied(from.id, side) || occupied(to.id, side) || y < diagramAreaTop
        || across.some(n => segmentsOf(points).some((s, i) =>
          !(n === from && i === 0 || n === to && i === 2) && segmentIntersectsRect(s, n, layout.trackGap)))) return null;
      const cost = across.filter(n => top ? n.cy < from.cy : n.cy > from.cy).length;
      return { side, cost };
    }).filter(Boolean).sort((a, b) => a.cost - b.cost);
    if (!options.length) continue;
    const { side } = options[0];
    sides.set(flow, { fromSide: side, toSide: side });
    // Fan out on the near side of this rail. The branch to the next
    // stage takes the inner slot and turns beyond the long connection.
    const short = flows.find(other => other.from === flow.from && !hasPinnedFlowGeometry(other)
      && nodes.get(other.to)?.stage === from.stage + Math.sign(to.stage - from.stage)
      && nodes.get(other.to)?.row === from.row + (side === 'top' ? -1 : 1));
    const facing = side === 'top' ? 'bottom' : 'top';
    if (short && !occupied(short.to, facing)) sides.set(short, { fromSide: side, toSide: facing });
  }
}

// Two nodes exchanging several flows need one shared set of tracks. When
// only one face has other branches, its slots encode the required order.
// Mirror the whole group and turn the extra branch before the captions.
export function alignReturnTracks(flows, nodes, automaticPorts, flowSides, { horizontal, verticalPairs }) {
  const earlyTurns = new Set();
  const groups = new Map();
  for (const flow of flows) {
    const from = nodes.get(flow.from), to = nodes.get(flow.to);
    if (!from || !to) continue;
    const { fromSide, toSide } = flowSides(flow);
    for (const [node, side, field, peer] of [[from, fromSide, 'from', to], [to, toSide, 'to', from]]) {
      const vertical = side === 'top' || side === 'bottom';
      if (vertical ? !verticalPairs : !horizontal) continue;
      const key = node.id + '\0' + side;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ flow, field, node, peer, vertical });
    }
  }
  for (const items of groups.values()) {
    if (items.length < 2) continue;
    const { node, peer, vertical } = items[0];
    if (items.some(item => item.peer !== peer || hasPinnedFlowGeometry(item.flow))) continue;
    if (vertical) {
      if (items.length !== 2 || verticalPairs.get(items[0].flow) !== items[1].flow
        || node.stage !== peer.stage || Math.abs(node.row - peer.row) !== 1) continue;
    } else if (Math.abs(node.stage - peer.stage) !== 1 || node.cy !== peer.cy) continue;
    const face = vertical ? (peer.cy < node.cy ? 'bottom' : 'top') : (peer.stage < node.stage ? 'right' : 'left');
    const opposite = groups.get(peer.id + '\0' + face);
    if (!opposite || opposite.length <= items.length
      || opposite.some(item => hasPinnedFlowGeometry(item.flow))) continue;
    const axis = vertical ? 0 : 1;
    const start = vertical ? node.x : node.y;
    const end = start + (vertical ? node.width : node.height);
    const tracks = items.map(({ flow, field }) => {
      const ports = automaticPorts.get(flow);
      return ports?.[field === 'from' ? 'to' : 'from']?.[axis];
    });
    if (tracks.some(v => !Number.isFinite(v) || v < start + 16 || v > end - 16)) continue;
    items.forEach(({ flow, field }, index) => { automaticPorts.get(flow)[field][axis] = tracks[index]; });
    if (vertical) continue;
    for (const item of opposite) {
      if (item.field === 'from' && item.peer !== node && item.peer.stage === node.stage
        && Math.abs(item.peer.cy - node.cy) >= 32) earlyTurns.add(item.flow);
    }
  }
  return earlyTurns;
}

// A pair above a gap can use the same tracks as a second pair below it.
// Group by connected vertical spans, including the required corner gap.
function elbowBands(bundle, clearance) {
  const bands = [];
  let bottom = -Infinity;
  for (const entry of bundle.sort((a, b) => a.low - b.low)) {
    if (entry.low >= bottom + clearance) bands.push([]);
    bands.at(-1).push(entry);
    bottom = Math.max(bottom, entry.high);
  }
  return bands;
}

// Order overlapping elbows from left to right, independent of arrow
// direction. Rising tracks turn in top-to-bottom order, falling tracks
// in the reverse order. Reserve at least 8px inside both frame borders.
export function separateElbows(routable, nodes, pathFor, pathCache, { clearance = 0, splitBands, compact } = {}) {
  const bundles = new Map();
  for (const flow of routable) {
    if (hasPinnedFlowGeometry(flow)) continue;
    const from = nodes.get(flow.from), to = nodes.get(flow.to);
    if (Math.abs(from.stage - to.stage) !== 1) continue;
    const points = pathFor(flow).points;
    if (!elbow(points)) continue;
    const forward = from.stage < to.stage;
    const [west, east] = forward ? [from, to] : [to, from];
    const [left, right] = forward ? [points[0][1], points[3][1]] : [points[3][1], points[0][1]];
    const direction = Math.sign(left - right);
    const stage = west.stage;
    const key = stage * 2 + Number(direction > 0);
    if (!bundles.has(key)) bundles.set(key, []);
    bundles.get(key).push({ flow, points, west, east, left, right, rank: left * direction, stage,
      low: Math.min(left, right), high: Math.max(left, right) });
  }
  for (const bundle of bundles.values()) {
    if (splitBands) {
      for (const band of elbowBands(bundle, clearance)) spread(band);
    } else {
      spread(bundle.filter(a => bundle.some(b => b !== a && Math.min(a.high, b.high) > Math.max(a.low, b.low) - clearance)));
    }
  }
  function spread(busy) {
    if (busy.length < 2 || busy.length > 4) return;
    const { center: mid, left, right } = stageGap(busy[0].stage);
    const center = compact ? Math.round(mid) : mid;
    busy.sort((a, b) => a.rank - b.rank);
    // A third elbow can meet the fan at the same height from the
    // opposite column. Reserve an outside track for it so the two
    // rounded ends stay separate and cross only on straight segments.
    if (busy.length === 2) {
      const [a, b] = busy;
      const opposite = bundles.get(a.stage * 2 + Number(a.left < a.right));
      if (opposite?.length === 1) {
        const [other] = opposite;
        if (other.left === a.right && a.west === b.west && other.east === b.east
          && linked(routable, other.west, a.east)) busy.unshift(other);
        else if (other.right === b.left && a.east === b.east && other.west === a.west
          && linked(routable, b.west, other.east)) busy.push(other);
      }
    }
    const pitch = Math.min(compact ? 8 : 14, (right - left - 16) / (busy.length - 1));
    busy.forEach(({ flow, points: [start, , , end] }, i) => {
      const x = captionRail(flow, busy[0].stage) ?? center + (i - (busy.length - 1) / 2) * pitch;
      if (Math.min(Math.abs(x - start[0]), Math.abs(x - end[0])) < 16) return;
      const points = [start, [x, start[1]], [x, end[1]], end];
      pathCache.set(flow, { points, d: polylinePath(points) });
    });
  }
}
