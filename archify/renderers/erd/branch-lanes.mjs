import { closeParallelRuns, relationshipsShareEndpoint } from '../architecture/routing-geometry.mjs';
import { properSegmentIntersection } from '../shared/geometry.mjs';
import { connectorPath } from '../shared/connector-style.mjs';

// A solid line painted over a dashed line changes the meaning of a key.
// Only branches of the same kind at a common table may share a bus.
export function hasAmbiguousRuns(plan, relationships, styleOf) {
  for (const [i, edge] of relationships.entries()) {
    for (let j = 0; j < i; j++) {
      const other = relationships[j];
      if (relationshipsShareEndpoint(edge, other) && styleOf(edge) === styleOf(other)) continue;
      for (const run of closeParallelRuns(plan.pathFor(edge).points, plan.pathFor(other).points, 1)) {
        if (run.overlap >= 8) return true;
      }
    }
  }
  return false;
}

function needsLanes(items) {
  return items.some(({ path, lane, style }, index) => items.slice(0, index).some(other => {
    if (lane === other.lane) return style !== other.style;
    return path.slice(1).some((b, i) => other.path.slice(1).some((d, j) =>
      properSegmentIntersection(path[i], b, other.path[j], d)));
  }));
}

// Viewed towards the common face, the closest peer takes the inside lane
// of a U. In a Z the order reverses. Assign lanes and existing ports
// together so neither set of turns cuts across the other branches.
function nestFace(items, move, glyph, step) {
  if (!needsLanes(items)) return;
  const { axis, sign, direction, turnBack } = items[0];
  const along = 1 - axis;
  items.sort((a, b) => (a.peer[along] - b.peer[along]) * direction * (turnBack ? 1 : -1));
  const ports = items.map(item => item.port).sort((a, b) => (b[along] - a[along]) * direction);
  if (items.some(({ peer }, i) => (peer[along] - ports[i][along]) * direction < 2 * step)) return;

  const face = ports[0][axis];
  const distance = x => (x - face) * sign;
  const room = items.map(({ peer }, i) => distance(peer[axis]) - i * step);
  const offset = turnBack
    ? Math.max(glyph, glyph + Math.max(...room), Math.max(...items.map(v => distance(v.lane))) - (items.length - 1) * step)
    : Math.min(glyph + step / 2, Math.min(...room) - glyph);
  if (offset < glyph) return;
  for (const [i, item] of items.entries()) {
    const p = item.peer.slice(), q = ports[i].slice();
    p[axis] = q[axis] = face + sign * (offset + i * step);
    move(item, [item.peer, p, q, ports[i]]);
  }
}

// A bypass around intervening tables can hide a second key on both its
// long rail and its return. Separate the two turns, keeping the nearer
// peer on the inside and the outside branch closest to the common table.
function nestBypass(items, move, step) {
  if (items.length !== 2 || items[0].style === items[1].style) return;
  const { axis, sign, outward } = items[0];
  const along = 1 - axis;
  items.sort((a, b) => (b.path[2][axis] - a.path[2][axis]) * sign);
  const ports = items.map(item => item.port).sort((a, b) => (b[along] - a[along]) * outward);
  for (const [i, item] of items.entries()) {
    const [peer, start, rail, turn, end] = item.path.map(p => p.slice());
    rail[along] = turn[along] = rail[along] + outward * (1 - i) * step;
    turn[axis] = end[axis] = turn[axis] + sign * i * step;
    end[along] = ports[i][along];
    move(item, [peer, start, rail, turn, end, ports[i]]);
  }
}

// An elbow and a dogleg leaving aligned peers can land on adjacent
// sides of one table in the wrong order. Exchange their approaches only.
function swapCorner(items, move, moved) {
  for (const [i, item] of items.entries()) {
    if (moved.has(item.edge)) continue;
    const { path, peer, departure } = item;
    for (const other of items.slice(i + 1)) {
      if (moved.has(other.edge) || path.length === other.path.length) continue;
      const [a, b, c] = other.path;
      if (!properSegmentIntersection(peer, path[1], b, c) && !properSegmentIntersection(a, b, path[1], path[2])) continue;
      for (const [from, to] of [[item, other], [other, item]]) {
        const bend = to.path[1].slice();
        bend[1 - departure] = from.peer[1 - departure];
        move(from, [from.peer, bend, ...to.path.slice(2)], to.side);
      }
      break;
    }
  }
}

export function nestBranchLanes(plan, relationships, { styleOf, glyph, step }) {
  const faces = new Map(), rails = new Map(), corners = new Map();
  function add(groups, key, item) {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const edge of relationships) {
    const { points } = plan.pathFor(edge);
    if (![3, 4, 6].includes(points.length)) continue;
    for (const end of ['target', 'source']) {
      const side = plan.connectionEndpointSide(edge, end);
      const axis = side === 'left' || side === 'right' ? 0 : 1;
      const along = 1 - axis;
      const sign = side === 'right' || side === 'bottom' ? 1 : -1;
      const path = end === 'target' ? points : [...points].reverse();
      const [peer, p, q, turn, last] = path;
      const port = path.at(-1);
      const id = end === 'target' ? edge.to : edge.from;
      const item = { edge, end, side, path, peer, port, axis, sign, style: styleOf(edge) };
      if (path.length === 6) {
        const outward = Math.sign(turn[along] - port[along]);
        if (q[along] !== turn[along] || last[along] !== port[along] || p[axis] !== q[axis] || turn[axis] !== last[axis]
            || (q[axis] - turn[axis]) * sign <= 2 * step || (q[along] - peer[along]) * outward <= 0) continue;
        add(rails, [id, side, outward, ...turn].join(':'), { ...item, outward });
        continue;
      }
      const departure = peer[0] === p[0] ? 1 : 0;
      add(corners, [id, end, departure, peer[departure]].join(':'), { ...item, departure });
      if (path.length !== 4 || p[axis] !== q[axis] || peer[along] !== p[along] || port[along] !== q[along]) continue;
      const turnBack = (p[axis] - peer[axis]) * sign > 0;
      const direction = Math.sign(peer[along] - port[along]);
      add(faces, [id, side, turnBack, direction].join(':'), { ...item, lane: p[axis], direction, turnBack });
    }
  }
  const moved = new Map();
  function move({ edge, end, side }, path, nextSide = side) {
    const points = end === 'target' ? path : path.reverse();
    moved.set(edge, { end, side: nextSide, path: { points, d: connectorPath(points) } });
  }
  const free = items => items.length >= 2 && items.every(item => !moved.has(item.edge));
  for (const items of faces.values()) if (free(items)) nestFace(items, move, glyph, step);
  for (const items of rails.values()) if (free(items)) nestBypass(items, move, step);
  for (const items of corners.values()) if (items.length >= 2) swapCorner(items, move, moved);
  if (!moved.size) return;
  const sideFor = (edge, end) => moved.get(edge)?.end === end ? moved.get(edge).side : plan.connectionEndpointSide(edge, end);
  return {
    pathFor: edge => moved.get(edge)?.path ?? plan.pathFor(edge),
    connectionEndpointSide: sideFor,
    inferredSides: edge => moved.has(edge)
      ? { fromSide: sideFor(edge, 'source'), toSide: sideFor(edge, 'target') } : plan.inferredSides(edge),
  };
}
