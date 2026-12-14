import { connectorPath } from '../shared/connector-style.mjs';
import { connectionLabelBoxAt } from './routing.mjs';

// An unpinned service tier can face two independent groups of peers.
// Order each bank by the mean position of the services it talks to.
function stackBanks(boxes, frames, connections, hubs) {
  if (frames.length !== 3 || [...boxes.values()].some(b => b.pos || b.size)) return;
  const center = frames.find(frame => hubs.every(id => frame.wraps.includes(id)));
  const ids = frames.flatMap(frame => frame.wraps);
  if (!center || ids.length !== boxes.size || new Set(ids).size !== ids.length
      || ids.some(id => !boxes.has(id)) || frames.some(frame => frame.wraps.length < 2)) return;
  const members = new Set(center.wraps);
  const peers = new Map(ids.map(id => [id, []]));
  for (const { from, to } of connections) {
    if (members.has(from) === members.has(to)) return;
    peers.get(from).push(to);
    peers.get(to).push(from);
  }
  if ([...peers.values()].some(group => !group.length)) return;
  const [right, left] = frames.filter(f => f !== center).sort((a, b) => b.wraps.length - a.wraps.length);
  const order = id => peers.get(id).reduce((sum, p) => sum + center.wraps.indexOf(p), 0) / peers.get(id).length;
  const moved = new Map(boxes);
  let x = 80;
  for (const frame of [left, center, right]) {
    const group = frame.wraps.slice();
    if (frame !== center) group.sort((a, b) => order(a) - order(b));
    const width = Math.max(...group.map(id => boxes.get(id).width));
    // Target stubs carry 14px label plates and need more space than ports.
    const pitch = frame === center ? 11 : 21;
    const heights = group.map(id => Math.max(boxes.get(id).height, peers.get(id).length * pitch + 10));
    const gap = Math.max(26, (680 - heights.reduce((a, b) => a + b)) / (group.length - 1));
    let y = 84;
    group.forEach((id, i) => {
      const height = heights[i];
      moved.set(id, { ...boxes.get(id), x, y, width, height, cx: x + width / 2, cy: y + height / 2 });
      y += height + gap;
    });
    x += width + 330;
  }
  return moved;
}

function groupBy(edges, key) {
  const groups = new Map();
  for (const e of edges) {
    if (!groups.has(e[key])) groups.set(e[key], []);
    groups.get(e[key]).push(e);
  }
  return groups;
}

function assignPorts(sources, targets, transpose) {
  for (const [box, group] of targets) {
    group.sort((a, b) => a.hub.cy - b.hub.cy);
    // Put the outer pair around the corners if the facing side is full.
    const spill = group.length >= 4 && box.height - 12 < 16 * (group.length - 1);
    const pitch = Math.min(transpose ? 96 : 24, (box.height - 12) / Math.max(1, group.length - (spill ? 3 : 1)));
    group.forEach((edge, i) => {
      edge.ty = box.cy + (i - (group.length - 1) / 2) * pitch;
      if (spill && (i === 0 || i === group.length - 1)) {
        edge.corner = i === 0 ? -1 : 1;
        edge.ty = box.cy + edge.corner * (box.height / 2 + 18);
      }
    });
  }
  for (const [box, group] of sources) {
    group.sort((a, b) => a.sink.cy - b.sink.cy);
    const slots = group.length - 1;
    const pitch = Math.min(20, (box.height - 14) / Math.max(1, slots));
    const step = Math.min(6, (box.height - 10) / Math.max(1, slots));
    let low = box.y + 5;
    for (const [i, edge] of group.entries()) {
      const high = box.y + box.height - 5 - step * (slots - i);
      const preferred = box.cy + (i - slots / 2) * pitch;
      const straight = Math.abs(preferred - edge.ty) < 16;
      edge.sy = Math.min(high, Math.max(low, straight ? edge.ty : preferred));
      if (Math.abs(edge.sy - edge.ty) < 16) edge.ty = edge.sy;
      low = edge.sy + step;
    }
  }
}

function assignLanes(edges, sources, sign) {
  // Each source has a band of parallel traces, not one painted path.
  // Allocate from the outside target inward so siblings never cross.
  for (const down of [false, true]) {
    const lanes = edges.filter(e => e.ty !== e.sy && (e.ty > e.sy) === down)
      .sort((a, b) => down ? b.sy - a.sy : a.sy - b.sy);
    let lane = -Infinity;
    let previous;
    for (const edge of lanes) {
      const lo = Math.min(edge.sy, edge.ty);
      const hi = Math.max(edge.sy, edge.ty);
      const front = Math.max(...sources.filter(b => b.y - 6 < hi && b.y + b.height + 6 > lo)
        .map(b => sign * b.cx + b.width / 2));
      if (previous && (hi < previous.lo || lo > previous.hi)) lane = -Infinity;
      previous = { lo, hi };
      lane = Math.max(lane + 7, front + (down ? 19 : 16));
      edge.lane = sign * lane;
    }
  }
}

function bundle(edges, sign, routes, transpose, packed) {
  const sources = groupBy(edges, 'hub');
  assignPorts(sources, groupBy(edges, 'sink'), transpose);
  assignLanes(edges, [...sources.keys()], sign);
  const orient = ([x, y]) => transpose ? [y, x] : [x, y];
  for (const { hub, sink, conn, sy, ty, lane, corner } of edges) {
    const start = hub.cx + sign * hub.width / 2;
    const end = sink.cx - sign * sink.width / 2;
    const path = [[start, sy]];
    if (lane !== undefined) path.push([lane, sy], [lane, ty]);
    if (corner) {
      const x = end + sign * 20;
      path.push([x, ty], [x, sink.cy + corner * sink.height / 2]);
    } else path.push([end, ty]);
    if (conn.from !== hub.id) path.reverse();
    const points = path.map(orient);
    let labelAt;
    if (conn.label) {
      const { width, height } = connectionLabelBoxAt(conn, [0, 0]);
      const gap = (packed ? 42 : 22) + (transpose ? height : width) / 2;
      labelAt = orient([end - sign * gap, ty]);
      labelAt[1] += 3;
    }
    routes.set(conn, { points, d: connectorPath(points), labelAt });
  }
}

function sharedHubs(connections) {
  const targets = new Map();
  for (const { from, to } of connections) {
    if (!targets.has(from)) targets.set(from, new Set());
    targets.get(from).add(to);
  }
  const hubs = [...targets].filter(([, set]) => set.size >= 3);
  for (const [i, [a, left]] of hubs.entries()) {
    for (const [b, right] of hubs.slice(i + 1)) {
      if ([...left].filter(id => right.has(id)).length >= 3) return [a, b];
    }
  }
}

export function hubTrunks(initial, frames, connections, router) {
  const hubs = sharedHubs(connections);
  if (!hubs) return;
  const packed = stackBanks(initial, frames, connections, hubs);
  const boxes = packed ?? initial;
  const [first, second] = hubs.map(id => boxes.get(id));
  const transpose = first.x !== second.x && first.cx !== second.cx;
  if (transpose && first.y !== second.y && first.cy !== second.cy) return;
  const oriented = transpose ? new Map([...boxes].map(([id, b]) => [id, {
    ...b, x: b.y, y: b.x, width: b.height, height: b.width, cx: b.cy, cy: b.cx,
  }])) : boxes;
  const peer = oriented.get(first.id);
  const member = b => b.x === peer.x || b.cx === peer.cx;
  // Leave split banks to the placement search so private sinks can
  // reflow into the same column as the shared ones.
  if (!packed && !first.pos && !second.pos) {
    const sinks = connections.filter(c => hubs.includes(c.from)).map(c => oriented.get(c.to));
    if (!sinks.every(b => b.x === sinks[0].x || b.cx === sinks[0].cx)) return;
  }
  const routes = new Map();
  for (const sign of [1, -1]) {
    const edges = [];
    for (const conn of connections) {
      const from = oriented.get(conn.from);
      const to = oriented.get(conn.to);
      if (member(from) === member(to)) continue;
      const [hub, sink] = member(from) ? [from, to] : [to, from];
      if (sign * (sink.cx - hub.cx) > 0) edges.push({ hub, sink, conn });
    }
    const bank = edges[0]?.sink;
    if (edges.length >= 3 && edges.every(({ sink }) => sink.x === bank.x || sink.cx === bank.cx)) {
      bundle(edges, sign, routes, transpose, packed);
    }
  }
  if (!routes.size || (packed && routes.size !== connections.length)) return;
  return { boxes, router: {
    pathFor: conn => routes.get(conn) ?? router.pathFor(conn),
    connectionEndpointSide(conn, endpoint) {
      if (!routes.has(conn)) return router.connectionEndpointSide(conn, endpoint);
      const { points } = routes.get(conn);
      const [a, b] = endpoint === 'source' ? points : points.slice(-2).reverse();
      if (a[0] === b[0]) return a[1] < b[1] ? 'bottom' : 'top';
      return a[0] < b[0] ? 'right' : 'left';
    },
  } };
}
