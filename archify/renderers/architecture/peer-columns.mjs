import { connectorPath } from '../shared/connector-style.mjs';
import { pairedChannels, refineTracks } from '../shared/side-channels.mjs';
import { bankShift, channelPaths, fitPorts } from './architecture-channels.mjs';
import { labelStation, tierCards } from './layered-text.mjs';

// Large fan-outs have a natural order. Put the hub between balanced
// banks of leaves, or face a bank of workers toward their shared sinks.
export function fanColumns({ nodes, links }) {
  const hub = nodes.find(n => links.every(l => l.a === n || l.b === n))
    ?? nodes.find(n => n.out.length >= 8 && n.in.length <= 1);
  if (!hub) return;
  const peers = nodes.filter(n => n !== hub && (n.in.includes(hub) || n.out.includes(hub)));
  const callers = peers.filter(n => n.source);
  const [caller] = callers;
  const entry = callers.length === 1 && !caller.frame && caller.out.length === 1
    && links.some(l => l.a === caller && !l.repeated) ? caller : undefined;
  const arms = peers.filter(n => n !== entry);
  if (arms.some(n => n.frame !== hub.frame)) return;
  const sinks = nodes.filter(n => n !== hub && !peers.includes(n));
  if (!sinks.length && links.length === peers.length) {
    const middle = Math.ceil(arms.length / 2);
    return { groups: [arms.slice(0, middle), [hub], arms.slice(middle)], entry };
  }
  if (!sinks.length || sinks.some(n => !n.sink || n.frame !== sinks[0].frame)
      || arms.some(n => n.in.length !== 1 || n.in[0] !== hub || n.out.some(p => !sinks.includes(p)))) return;
  const center = n => n.out.reduce((sum, p) => sum + sinks.indexOf(p), 0) / (n.out.length || 1);
  arms.sort((a, b) => center(a) - center(b));
  return { groups: [[hub], arms, sinks], entry, through: true };
}

// Some diagrams describe just one service group and its dependencies.
// Keep intact outer frames on opposite sides. Without outer frames, split
// peers by the inversions they introduce among the service ports.
export function peerColumns({ nodes, groups }, [a, b]) {
  const frame = a.frame;
  if (!frame || b.frame !== frame) return;
  const center = nodes.filter(n => n.frame === frame);
  const others = nodes.filter(n => n.frame !== frame);
  if (others.length < 2 || nodes.some(n => !n.in.length && !n.out.length
      || n.out.some(peer => (n.frame === frame) === (peer.frame === frame)))) return;

  const positions = new Map(others.map(n => [n, [...n.in, ...n.out].map(p => center.indexOf(p))]));
  const mean = n => positions.get(n).reduce((x, y) => x + y, 0) / positions.get(n).length;
  let sides;
  if (others.every(n => n.frame) && groups.length === 3) {
    sides = groups.filter(g => g[0].frame !== frame).map(g => [...g]).sort((u, v) => u.length - v.length);
  } else if (others.every(n => !n.frame)) {
    sides = [[], []];
    for (const n of others.sort((u, v) => positions.get(v).length - positions.get(u).length)) {
      const cost = bank => {
        let crossings = 0;
        for (const peer of bank) {
          const order = Math.sign(mean(n) - mean(peer)) || 1;
          for (const i of positions.get(n)) for (const j of positions.get(peer)) {
            if ((i - j) * order < 0) crossings++;
          }
        }
        return crossings + bank.length;
      };
      sides[Number(cost(sides[1]) < cost(sides[0]))].push(n);
    }
  } else return;
  if (sides[1].includes(nodes[0])) sides.reverse();
  for (const side of sides) side.sort((u, v) => mean(u) - mean(v));
  return [sides[0], center, sides[1]];
}

export function peerTracks(center, bank, sign, edges, rim) {
  const peers = new Set(bank.map(c => c.id));
  const measure = edge => {
    const hub = peers.has(edge.from) ? edge.to : edge.from;
    const count = edges.filter(p => p.from === hub || p.to === hub).length;
    const label = labelStation(edge, 192) ?? { width: 0, height: 6, parts: [] };
    // Reserve extra clearance for arrows arriving at a crowded hub.
    const span = center.find(c => c.id === hub).height - 12;
    const portPitch = hub === edge.to ? 16 : Math.max(10, Math.min(18, Math.floor(span / Math.max(1, count - 1))));
    return { ...label, width: label.width + rim, labelPitch: label.height + 5, portPitch };
  };
  // Separate measurement rows keep the central cards independent of the
  // label reservations on both sides.
  const rows = (sign > 0 ? [center, bank] : [bank, center]).map(group => group.map(c => ({ ...c })));
  const { channels, gap } = pairedChannels(rows, edges, measure, sign > 0 ? 'right' : 'left', { tight: true });
  return { channels, gap, sign };
}

export function compactTracks({ channels, sign, gap }, boxes, space) {
  refineTracks(channels, gap, id => boxes.get(id).cy);
  // Disjoint vertical spans can reuse a track on the service side,
  // leaving the opposite end clear for the full caption.
  const pos = t => t.sign > 0 ? t.distance : gap - t.distance;
  const tracks = [...channels.values()].sort((a, b) => (pos(a) - pos(b)) * sign);
  const reserve = Math.max(24, ...tracks.map(t => (t.width ?? 0) + 32));
  const limit = space - reserve;
  // Keep labelled elbows distinct. Even the tightest pitch must leave
  // the entire mask, approach and arrowhead reservation untouched.
  const labelled = tracks.some(t => t.edge.label);
  for (const step of labelled ? [16, 12] : [16, 12, 8]) {
    const placed = [];
    let maxX = 20;
    const assigned = tracks.map(t => {
      const start = boxes.get(t.edge.from).cy + t.start, end = boxes.get(t.edge.to).cy + t.end;
      const lo = Math.min(start, end), hi = Math.max(start, end);
      const x = Math.max(20, ...placed.filter(p => p.lo <= hi + step && p.hi >= lo - step).map(p => p.x + step));
      if (lo !== hi) placed.push({ lo, hi, x });
      if (x > maxX) maxX = x;
      return t.labelAtEnd ? x : space - x;
    });
    if (maxX <= limit) {
      tracks.forEach((t, i) => { t.distance = assigned[i]; });
      return true;
    }
  }
  return false;
}

// Center sparse columns beside the longest bank. When a column
// represents downstream dependencies, align each with its own workers.
function alignColumns(columns, heights, boxes, sinks) {
  const gap = 18;
  const spans = columns.map(col => col.reduce((sum, n) => sum + heights.get(n), gap * (col.length - 1)));
  const height = Math.max(...spans);
  for (const [index, col] of columns.entries()) {
    let y = 0, spare = height - spans[index];
    const pitch = spare / Math.max(1, col.length - 1);
    for (const [j, box] of col.entries()) {
      const half = heights.get(box) / 2;
      if (sinks && index === 2) {
        // Leave room for the remaining sinks even if their spans interleave.
        const sources = sinks[j].in;
        const center = sources.reduce((s, n) => s + boxes.get(n.id).cy, 0) / sources.length;
        const skip = Math.max(0, Math.min(spare, center - y - half));
        y += skip;
        spare -= skip;
      } else if (col.length === 1) y += spare / 2;
      else if (j) y += pitch;
      box.cy = y + half;
      box.y = box.cy - box.height / 2;
      y += heights.get(box) + gap;
    }
  }
}

export function placePeers(arch, { groups, entry, through }, width) {
  const boxes = tierCards(arch.components, width);
  if (!boxes) return;
  const columns = groups.map(group => group.map(n => boxes.get(n.id)));
  const rim = 36;
  const pairs = [0, 2].map(i => {
    const ids = new Set(columns[i].map(c => c.id));
    const edges = arch.connections.filter(e => e.from !== entry?.id && (ids.has(e.from) || ids.has(e.to)));
    const tracks = through ? peerTracks(columns[i], columns[1], 1 - i, edges, rim)
      : peerTracks(columns[1], columns[i], i - 1, edges, rim);
    return { ...tracks, outer: columns[i], direction: i - 1 };
  });
  const channels = new Map(pairs.flatMap(p => [...p.channels]));
  const heights = new Map();
  const gap = Math.min(Math.floor((1316 - width * 3) / 2), Math.max(124, ...pairs.map(pair => pair.gap)));
  for (const [i, col] of columns.entries()) {
    for (const [j, box] of col.entries()) {
      box.x = 70 + (width + gap) * i;
      box.cx = box.x + width / 2;
      heights.set(box, fitPorts(box, channels, !j || j === col.length - 1, 6));
    }
  }
  alignColumns(columns, heights, boxes, through && groups[2]);
  for (const pair of pairs) {
    const delta = pair.direction * bankShift(boxes, pair.channels, 100);
    for (const b of pair.outer) { b.y += delta; b.cy += delta; }
    if (!compactTracks(pair, boxes, gap)) return;
  }
  const caller = entry && boxes.get(entry.id);
  const edge = caller && arch.connections.find(e => e.from === caller.id);
  const label = edge && labelStation(edge, 0);
  const top = 54 + (caller ? caller.height + (label?.height ?? 0) + 74 : 0);
  const cards = columns.flat();
  const dy = top - Math.min(...cards.map(c => c.cy - heights.get(c) / 2));
  for (const b of cards) { b.y += dy; b.cy += dy; }
  const paths = new Map();
  if (entry) {
    const hub = boxes.get(edge.to);
    Object.assign(caller, { x: hub.x, cx: hub.cx, y: 54, cy: 54 + caller.height / 2 });
    const start = caller.y + caller.height;
    const y = start + 18;
    const station = label && { ...label, x: hub.cx - label.width / 2, y, lx: hub.cx, ly: y + label.height / 2 + 3 };
    const points = [[hub.cx, start], [hub.cx, hub.y]];
    paths.set(edge, { points, d: connectorPath(points), station, side: 'bottom', toSide: 'top' });
  }
  return { boxes, router: channelPaths(channels, boxes, rim, paths) };
}

// Two services that share many dependencies can face each other across
// those dependencies. Keep private satellites on the outside and leave
// the busiest shared node an open face for its own branch.
export function sharedDependencies({ nodes }, [right, left], common) {
  const adjacent = (a, b) => a.in.includes(b) || a.out.includes(b);
  const degree = n => n.in.length + n.out.length;
  const shared = [...common].sort((a, b) => degree(a) - degree(b));
  const busy = shared.at(-1);
  const peers = nodes.filter(n => n !== left && n !== right && !shared.includes(n));
  const first = peers.filter(n => adjacent(n, left));
  const last = peers.filter(n => adjacent(n, right));
  const extra = peers.filter(n => !first.includes(n) && !last.includes(n));
  const branch = extra.filter(n => adjacent(n, busy)).sort((a, b) => degree(b) - degree(a));
  const leaves = extra.filter(n => !branch.includes(n));
  if (first.some(n => last.includes(n))) return;
  return { first, last, left, right, shared, branch, leaves };
}

// When the shared dependencies feed one outside sink, putting both
// callers above them forces a lattice of crossings. Give the highlighted
// path the horizontal axis. Flank the second caller with shared services
// above and below, so it never has to reach around the outside sink.
export function sharedFrameRanks({ main }, { first, last, left, right, shared, branch, leaves }, { aligned = false } = {}) {
  const [sink] = branch;
  if (branch.length !== 1 || !sink.sink || sink.frame || !left.frame || left.frame !== right.frame
      || !shared.every(n => n.frame === left.frame && n.out.includes(sink))) return;
  const path = main.find(({ a, b }) => (a === left || a === right) && shared.includes(b));
  if (!path) return;
  const [callers, peers, other] = path.a === left ? [first, last, right] : [last, first, left];
  const [near, ...above] = shared.filter(n => n !== path.b);
  const entry = [...leaves, ...callers];
  const y = Math.max(above.length + 1, entry.length - 1, peers.length);
  const rows = Array.from({ length: y + (aligned ? 2 : 1) }, () => []);
  const add = ({ id, frame }, x, rank) => rows[rank].push({ id, frame, x });
  entry.forEach((n, i) => add(n, 0, y + 1 - entry.length + i));
  // Stagger the middle pair to leave a channel on the left for the
  // primary handler and one on the right for writes to the sink.
  // When captions need four aligned columns, move the nearest service
  // below the handler to keep its approach to the upper services clear.
  const inset = aligned ? 0 : 0.25;
  above.forEach((n, i) => add(n, 2 + inset, y - 2 - i));
  add(path.a, 1, y);
  add(path.b, 2 + inset, y);
  add(sink, 3 + 2 * inset, y);
  add(near, 1 + inset, aligned ? y + 1 : y - 1);
  add(other, 2 + inset, y - 1);
  peers.forEach((n, i) => add(n, 3 + inset, y - 1 - i));
  return rows;
}

export function sharedRanks({ first, last, left, right, shared, branch, leaves }, inset) {
  const base = Math.max(first.length + 2, shared.length - 1, Math.floor(last.length / 2));
  if (branch.length > 3 || leaves.length > 4 || last.length < inset || inset >= base) return;
  const rows = Array.from({ length: Math.max(last.length, base + 3) }, () => []);
  const add = (n, x, y) => rows[y].push({ id: n.id, x });
  first.forEach((n, k) => add(n, 0, k + base - 1 - first.length));
  add(left, 0, base - 1);
  shared.forEach((n, k) => add(n, 1, k + base + 1 - shared.length));
  add(right, 2, base - 1);
  last.slice(inset).forEach((n, k) => add(n, 3, k));
  last.slice(0, inset).forEach((n, k) => add(n, 2, k));
  branch.forEach((n, k) => add(n, k, base + 1));
  leaves.forEach((n, k) => add(n, k, base + 2));
  if (rows.some(row => new Set(row.map(n => n.x)).size !== row.length)) return;
  return rows.filter(row => row.length);
}
