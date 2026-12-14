import { hasAuthoredLabelPlacement, roundedPathSegments, routeBudgetMetrics } from '../shared/geometry.mjs';
import { prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import { hasAuthoredRouteGeometry, relationshipsShareEndpoint, routeLength } from './routing-geometry.mjs';

export function depthOrderedPorts(boxes) {
  const ranks = Object.fromEntries(['cx', 'cy'].map(axis => {
    const coordinates = [...new Set([...boxes.values()].map(box => box[axis]))].sort((a, b) => a - b);
    return [axis, new Map(coordinates.map((value, rank) => [value, rank]))];
  }));
  return (relationship, endpoint, side) => {
    const box = boxes.get(endpoint === 'source' ? relationship.from : relationship.to);
    const peer = boxes.get(endpoint === 'source' ? relationship.to : relationship.from);
    const [along, depth] = (side === 'left' || side === 'right') ? ['cy', 'cx'] : ['cx', 'cy'];
    const position = ranks[along].get(peer[along]);
    const separation = Math.abs(ranks[depth].get(peer[depth]) - ranks[depth].get(box[depth]));
    // The closer peer needs the port toward that row or column when two peers
    // align. Leave the primary order intact for peers that do not align.
    return position * (2 * boxes.size) - Math.sign(peer[along] - box[along]) * separation;
  };
}

export function inspectGridRoutes(plan, relationships) {
  const paths = [];
  const pairs = [];
  let length = 0, bends = 0, crossings = 0;
  for (const relation of relationships) {
    const { points } = plan.pathFor(relation);
    if (points.length < 2) return null;
    length += routeLength(points);
    bends += points.length - 2;
    const ink = prepareCrossingPath(roundedPathSegments(points, 8));
    for (const other of paths) {
      const count = visibleCrossings(ink, other.ink).length;
      crossings += count;
      if (count && !relationshipsShareEndpoint(relation, other.relation)) pairs.push([relation, other.relation]);
    }
    paths.push({ relation, points, ink });
  }
  const { maxBends, maxStretch } = routeBudgetMetrics({ routedRelations: paths });
  return { length, bends, crossings, pairs, maxBends, maxStretch };
}

// Several branches on the same side of a hub may all cross a second
// trunk. Moving any one of them leaves the others in its way.
function* sharedDetours(pairs, boxes, canMove) {
  for (const end of ['from', 'to']) {
    for (const first of pairs[0]) {
      const hub = first[end];
      const group = new Set(pairs.map(pair => pair.find(edge => edge[end] === hub)));
      if (group.size < 2 || group.has(undefined)) continue;
      const edges = [...group];
      if (!edges.every(canMove)) continue;
      const peers = edges.map(edge => boxes.get(edge[end === 'from' ? 'to' : 'from']));
      const box = boxes.get(hub);
      const sides = peers.every(peer => peer.col === box.col) ? ['left', 'right']
        : peers.every(peer => peer.row === box.row) ? ['top', 'bottom'] : [];
      for (const side of sides) yield new Map(edges.map(edge => [edge, { fromSide: side, toSide: side }]));
    }
  }
}

// When two links between the same columns run in reverse row order, a
// one-at-a-time sweep can leave each one blocking the other's exit. Give
// both a way around the outer column, keeping their endpoints distinct.
function* reservations(pairs, boxes, canMove, retry) {
  if (retry && pairs.length > 1) yield* sharedDetours(pairs, boxes, canMove);
  if (pairs.length > 4) return;
  for (const pair of pairs) {
    if (!pair.every(canMove)) continue;
    const [[a, b], [c, d]] = pair.map(edge => [boxes.get(edge.from), boxes.get(edge.to)]);
    if (a.col !== c.col || b.col !== d.col || a.col === b.col || (a.row - c.row) * (b.row - d.row) >= 0) continue;
    const toSide = b.col < a.col ? 'left' : 'right';
    const fromSide = a.row < c.row ? 'top' : 'bottom';
    yield new Map([
      [pair[0], { fromSide, toSide }],
      [pair[1], { fromSide: fromSide === 'top' ? 'bottom' : 'top', toSide }],
    ]);
  }
  const degree = new Map();
  for (const pair of pairs) for (const edge of pair) {
    if (canMove(edge)) degree.set(edge, (degree.get(edge) ?? 0) + 1);
  }
  for (const [edge] of [...degree].sort((a, b) => b[1] - a[1])) {
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    const sides = Math.abs(from.cx - to.cx) < Math.abs(from.cy - to.cy) ? ['left', 'right'] : ['top', 'bottom'];
    for (const side of sides) yield new Map([[edge, { fromSide: side, toSide: side }]]);
    // With diagonal links, one three-turn path around either corner of
    // the occupied rectangle can free the central gap for the other.
    if (from.row !== to.row && from.col !== to.col) {
      const startsAbove = from.cy < to.cy;
      const startsLeft = from.cx < to.cx;
      yield new Map([[edge, { fromSide: startsAbove ? 'top' : 'bottom', toSide: startsLeft ? 'right' : 'left' }]]);
      yield new Map([[edge, { fromSide: startsLeft ? 'left' : 'right', toSide: startsAbove ? 'bottom' : 'top' }]]);
    }
  }
}

function improves(candidate, best) {
  if (candidate.crossings !== best.crossings) return candidate.crossings < best.crossings;
  if (candidate.bends !== best.bends) return candidate.bends < best.bends;
  return candidate.length < best.length;
}

export const canSearchGrid = (count, links) => count <= 28 && links.length <= 36;

export function canReplanGridRoutes(relationships, boxes) {
  return relationships.length >= 2 && canSearchGrid(boxes.size, relationships)
    && relationships.every(edge => edge.from !== edge.to && [edge.fromSide, edge.toSide].every(side => !side || side === 'auto')
      && !hasAuthoredRouteGeometry(edge) && !hasAuthoredLabelPlacement(edge))
    && [...boxes.values()].every(box => !box.pos && Number.isInteger(box.row) && Number.isFinite(box.col));
}

// A different port changes the spread on both faces, glyphs and automatic
// labels. Retry a small number of complete plans, never splice a path into
// a previous plan or move a box to fit a route.
export function resolveGridCrossings(plan, { relationships, boxes, replan, accepts, retry, canMove = () => true }) {
  if (!canReplanGridRoutes(relationships, boxes)) return plan;
  const before = inspectGridRoutes(plan, relationships);
  if (!before?.pairs.length) return plan;
  // Allow the cost of going around a single box even on a two-link grid.
  const corner = Math.max(...before.pairs.flat().flatMap(edge => [boxes.get(edge.from), boxes.get(edge.to)])
    .map(box => box.width + box.height));
  function search(build, secondPass) {
    let best = before, chosen = plan, attempts = 0;
    for (const ports of reservations(before.pairs, boxes, canMove, secondPass)) {
      if (++attempts > 8) break;
      const candidate = build(ports);
      const after = inspectGridRoutes(candidate, relationships);
      if (!after || after.pairs.length || after.crossings >= before.crossings
          || after.bends > before.bends + 2 || after.length > before.length * 1.2 + corner
          || after.maxBends > Math.max(4, before.maxBends) || after.maxStretch > Math.max(1.6, before.maxStretch)
          || !improves(after, best) || !accepts(candidate, secondPass)) continue;
      chosen = candidate;
      best = after;
      if (!after.crossings && after.bends <= before.bends) break;
    }
    return chosen;
  }
  const selected = search(replan, false);
  return retry && selected === plan ? search(retry, true) : selected;
}
