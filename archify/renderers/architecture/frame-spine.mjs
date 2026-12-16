import { defaultFromSide, defaultToSide } from '../shared/geometry.mjs';
import { move } from './structured-subtree-candidates.mjs';
import { betterScore } from './architecture-composition.mjs';
import { horizontalLabelClearance } from './routing-geometry.mjs';
import { directRouteInterference } from './frame-row-order.mjs';

// Each row considers at most 6! assignments. Rank up to eight paths
// without running the router, then route just the best placement.
const maxColumns = 6;
const pathLimit = 8;

// Try short paths through the frames, starting and ending anywhere.
// Favor paths that carry the highlighted links and their return traffic.
function framePaths(boxes, edges, owner, frameCount) {
  const links = new Map([...boxes.keys()].map(id => [id, new Map()]));
  for (const { from, to, variant } of edges) {
    const targets = links.get(from);
    targets.set(to, targets.get(to) || variant === 'emphasis');
  }
  const candidates = [];
  function extend(chain, frames, focus, pairs) {
    const last = chain.at(-1);
    if (chain.length >= 3 && frames.size === frameCount) candidates.push({ path: chain, focus, pairs });
    if (chain.length >= maxColumns) return;
    for (const [peer, strong] of links.get(last)) {
      if (chain.includes(peer)) continue;
      const frame = owner.get(peer);
      if (frame && frame !== owner.get(last) && frames.has(frame)) continue;
      const covered = frame ? new Set(frames).add(frame) : frames;
      extend([...chain, peer], covered, focus + Number(strong), pairs + Number(links.get(peer).has(last)));
    }
  }
  for (const id of boxes.keys()) extend([id], new Set(owner.has(id) ? [owner.get(id)] : []), 0, 0);
  return candidates.sort((a, b) => b.focus - a.focus || b.pairs - a.pairs || b.path.length - a.path.length).slice(0, pathLimit);
}

function bandsAround(path, boxes, edges, owner) {
  const row = new Map(path.map(id => [id, 0]));
  const neighbors = new Map([...boxes.keys()].map(id => [id, []]));
  for (const { from, to } of edges) {
    neighbors.get(from).push({ peer: to, sign: -1 });
    neighbors.get(to).push({ peer: from, sign: 1 });
  }
  // Follow a side branch until it turns back, then keep siblings
  // together. External dependencies clear the rows used by their frame.
  while (row.size < boxes.size) {
    const band = [];
    for (const id of boxes.keys()) {
      if (row.has(id)) continue;
      const near = neighbors.get(id).filter(({ peer }) => row.has(peer));
      if (!near.length) continue;
      const signed = near.reduce((s, { peer, sign }) => s + (Math.sign(row.get(peer)) || sign), 0);
      const direction = signed < 0 ? -1 : 1;
      const distance = Math.max(1, ...near.map(({ peer, sign }) =>
        row.get(peer) * direction + (sign === direction ? 1 : 0)));
      band.push([id, direction * distance]);
    }
    if (!band.length) return;
    for (const [id, y] of band) row.set(id, y);
  }
  for (const [id, y] of row) {
    if (!y || owner.has(id)) continue;
    const frames = new Set(neighbors.get(id).map(({ peer }) => owner.get(peer)).filter(Boolean));
    if (frames.size > 1) {
      // Keep a shared entry above the stage it feeds. When the stage
      // has enough room, put its attached services on the other side.
      for (const { peer } of neighbors.get(id)) {
        const frame = owner.get(peer);
        if (!frame || row.get(peer)) continue;
        const members = frame.wraps.filter(member => row.get(member));
        if (2 * members.length <= frame.wraps.length) {
          for (const member of members) if (row.get(member) === y) row.set(member, -y);
        }
      }
    }
    if (frames.size !== 1) continue;
    const sign = Math.sign(y);
    for (const { peer } of neighbors.get(id)) {
      if (owner.has(peer) && row.get(peer) * sign >= Math.abs(row.get(id))) row.set(id, row.get(peer) + sign);
    }
  }
  return row;
}

function placeBand(available, column, row, edges, owner, intervals) {
  const ids = [...available.keys()];
  let best, score;
  const links = edges.filter(({ from, to }) => (available.has(from) || available.has(to))
    && (available.has(from) || column.has(from)) && (available.has(to) || column.has(to)));
  const used = new Set();
  function visit(index) {
    if (index < ids.length) {
      const id = ids[index];
      for (const x of available.get(id)) {
        if (used.has(x)) continue;
        used.add(x);
        column.set(id, x);
        visit(index + 1);
        used.delete(x);
        column.delete(id);
      }
      return;
    }
    let length = 0, bends = 0, blocked = 0;
    for (const { from, to } of links) {
      const x1 = column.get(from), x2 = column.get(to), y1 = row.get(from), y2 = row.get(to);
      length += Math.abs(x1 - x2);
      // Leaving a frame across a corner can send the elbow through
      // the next group. Prefer a free slot directly beyond its own frame.
      if (x1 !== x2 && y1 !== y2 && owner.has(from) !== owner.has(to)) {
        const home = intervals.get(owner.get(from) ?? owner.get(to));
        if (!home.columns.includes(owner.has(from) ? x2 : x1)) blocked++;
      }
      if (x1 !== x2 && y1 !== y2) bends += Math.abs(y1 - y2);
      else if (Math.abs(x1 - x2) + Math.abs(y1 - y2) > 1) {
        for (const [id, x] of column) {
          const y = row.get(id);
          if (x1 === x2 ? x === x1 && (y - y1) * (y - y2) < 0 : y === y1 && (x - x1) * (x - x2) < 0) blocked++;
        }
      }
    }
    const next = [blocked, bends, length];
    if (!best || betterScore(next, score)) {
      score = next;
      best = ids.map(id => column.get(id));
    }
  }
  visit(0);
  if (!best) return false;
  ids.forEach((id, i) => column.set(id, best[i]));
  return true;
}

export function centers(boxes, positions, dimension, gap) {
  const sizes = new Map();
  for (const [id, i] of positions) sizes.set(i, Math.max(sizes.get(i) || 0, boxes.get(id)[dimension]));
  let offset = 48;
  return new Map([...sizes.keys()].sort((a, b) => a - b).map(i => {
    const center = offset + sizes.get(i) / 2;
    offset += sizes.get(i) + gap;
    return [i, center];
  }));
}

function pack({ boxes, titles }, connections, path, owner, dx, dy) {
  const column = new Map(path.map((id, index) => [id, index]));
  const row = bandsAround(path, boxes, connections, owner);
  if (!row) return;
  const intervals = new Map(titles.boundaries.map(frame => {
    const columns = frame.wraps.filter(id => column.has(id)).map(id => column.get(id));
    const rows = frame.wraps.map(id => row.get(id));
    return [frame, { columns, low: Math.min(...rows), high: Math.max(...rows) }];
  }));
  const bands = [...new Set(row.values())].filter(Boolean).sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
  const all = [...column.values()];
  for (const y of bands) {
    const ids = [...row.keys()].filter(id => row.get(id) === y);
    const free = all.filter(x => ![...intervals.values()].some(f => f.columns.includes(x) && f.low <= y && f.high >= y));
    const available = new Map(ids.map(id => [id, intervals.get(owner.get(id))?.columns ?? free]));
    if (ids.length > path.length || !placeBand(available, column, row, connections, owner, intervals)) return;
  }
  const x = centers(boxes, column, 'width', dx);
  const y = centers(boxes, row, 'height', dy);
  return new Map([...boxes].map(([id, box]) =>
    [id, move(box, x.get(column.get(id)) - box.width / 2, y.get(row.get(id)) - box.height / 2)]));
}

export function frameSpinePlacement(initial, connections) {
  const { boxes, titles: { boundaries } } = initial;
  const owner = new Map();
  for (const frame of boundaries) {
    for (const id of frame.wraps) {
      if (owner.has(id) || !boxes.has(id)) return;
      owner.set(id, frame);
    }
  }
  if (connections.some(({ from, to }) => from === to)) return;
  if (!connections.some(({ from, to }) => owner.has(from) && owner.has(to) && owner.get(from) !== owner.get(to))) return;
  // Span both frame insets, then make room for longer edge captions.
  const gap = Math.min(144, Math.max(80, ...connections.map(horizontalLabelClearance)));
  const dx = Math.ceil(gap / 4) * 4;
  const dy = Math.min(100, Math.max(72, Math.ceil(gap * 0.8)));
  let moved, score;
  for (const { path, focus } of framePaths(boxes, connections, owner, boundaries.length)) {
    const next = pack(initial, connections, path, owner, dx, dy);
    if (!next) continue;
    const links = connections.map(({ from, to }) => ({ from: next.get(from), to: next.get(to) }));
    const interference = directRouteInterference([...next.values()], links);
    const bends = links.filter(({ from, to }) => from.cx !== to.cx && from.cy !== to.cy).length;
    const distance = links.reduce((n, { from, to }) => n + Math.abs(from.cx - to.cx) + Math.abs(from.cy - to.cy), 0);
    const rank = [interference, -focus, bends, distance];
    if (!score || betterScore(rank, score)) {
      score = rank;
      moved = next;
    }
  }
  if (!moved) return;
  // Reserve facing ports for aligned cards. Keep forward and reverse
  // lanes in geometric order regardless of relation or component IDs.
  const reservedSides = new Map();
  for (const edge of connections) {
    const from = moved.get(edge.from), to = moved.get(edge.to);
    if (from.cx === to.cx || from.cy === to.cy) {
      reservedSides.set(edge, { fromSide: defaultFromSide(from, to), toSide: defaultToSide(from, to) });
    }
  }
  const portOrderFor = edge => {
    if (!reservedSides.has(edge)) return;
    const from = moved.get(edge.from), to = moved.get(edge.to);
    return from.cy === to.cy ? from.cy + Math.sign(from.cx - to.cx) : from.cx + Math.sign(to.cy - from.cy);
  };
  return { moved, routingOptions: { reservedSides, portOrderFor }, avoidTransit: true };
}
