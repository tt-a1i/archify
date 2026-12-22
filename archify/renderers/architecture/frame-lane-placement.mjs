import { NUMERIC_CLEARANCE_PX, properSegmentIntersection, rectsOverlap, segmentIntersectsRect } from '../shared/geometry.mjs';
import { architectureOutlineRuns } from './architecture-composition.mjs';
import { horizontalLabelClearance } from './routing.mjs';
import { OUTLINE_RUN_GAP, OUTLINE_RUN_LENGTH } from './routing-geometry.mjs';
import { move } from './structured-subtree-candidates.mjs';

const gap = 40;
// Proxy costs trade route distance against card hits and crossings.
const cardHitCost = 180;
const crossingCost = 300;

function position(box, cx, cy) {
  return { ...box, cx, cy, x: cx - box.width / 2, y: cy - box.height / 2 };
}

// Widen a band separating two groups without rearranging either side.
export function frameChannelPlacement(scene, runs) {
  const { boxes, titles: { boundaries }, routes } = scene;
  const frames = new Map(boundaries.map(frame => [frame.authoredIndex, frame]));
  let best;
  for (const run of runs) {
    const { route, segmentIndex, side, frameIndex } = run;
    if (frameIndex === undefined || (side !== 'bottom' && side !== 'top')) continue;
    const { points, relation } = route;
    const start = points[segmentIndex], end = points[segmentIndex + 1];
    if (!segmentIndex || segmentIndex >= points.length - 2 || start[1] !== end[1]
        || points[segmentIndex - 1][0] !== start[0] || points[segmentIndex + 2][0] !== end[0]) continue;
    const frame = frames.get(frameIndex);
    if (!frame) continue;
    for (const other of boundaries) {
      if (other === frame || frame.wraps.some(id => other.wraps.includes(id))) continue;
      const [upper, lower] = side === 'bottom' ? [frame, other] : [other, frame];
      const low = upper.y + upper.height, high = lower.y;
      if (low >= start[1] || high <= start[1]) continue;
      if (![relation.from, relation.to].some(id => upper.wraps.includes(id))
          || ![relation.from, relation.to].some(id => lower.wraps.includes(id))) continue;
      const overlap = Math.min(Math.max(start[0], end[0]), upper.x + upper.width, lower.x + lower.width)
        - Math.max(Math.min(start[0], end[0]), upper.x, lower.x);
      if (overlap <= OUTLINE_RUN_LENGTH) continue;
      // A whole pixel beyond both limits leaves room for SVG coordinate rounding.
      const extra = Math.max(0, Math.ceil(2 * (OUTLINE_RUN_GAP + 1) - (high - low)));
      if (extra > OUTLINE_RUN_GAP
          || (best && extra >= Math.abs(best.shift))) continue;
      const channel = {
        x: Math.min(start[0], end[0]),
        y: low,
        width: Math.abs(end[0] - start[0]),
        height: high - low,
      };
      // A card outside the route's horizontal corridor cannot occupy this
      // channel. Frame conflicts after the move still reject a real overlap.
      if (extra && [...boxes.values()].some(box => rectsOverlap(box, channel))) continue;
      const targetFrame = lower;
      const members = new Set(targetFrame.wraps);
      const attached = ({ from, to }) => members.has(from) || members.has(to);
      const shift = extra;
      const center = (low + high + shift) / 2;
      if (center === start[1] || Math.abs(center - start[1]) > OUTLINE_RUN_GAP) continue;
      const [topLeg, bottomLeg] = [points[segmentIndex - 1][1], points[segmentIndex + 2][1]].sort((a, b) => a - b);
      if (topLeg > low || bottomLeg < high) continue;
      const target = (line, index) => line === route && (index === segmentIndex || index === segmentIndex + 1);
      const path = new Map();
      for (const line of routes) {
        const { from, to } = line.relation;
        const next = [];
        for (let start = 0; start < line.points.length;) {
          const y = line.points[start][1];
          let end = start;
          while (line.points[end + 1]?.[1] === y) end++;
          const source = start === 0;
          const destination = end === line.points.length - 1;
          const movesFrom = members.has(from), movesTo = members.has(to);
          const moves = source ? movesFrom : destination ? movesTo
            : (movesFrom && movesTo) || (attached(line.relation) && y >= high);
          if (shift && source && destination && movesFrom !== movesTo) break;
          const nextY = target(line, start) ? center : y + (moves ? shift : 0);
          if (start && Math.sign(nextY - next.at(-1)[1]) !== Math.sign(y - line.points[start - 1][1])) break;
          for (; start <= end; start++) next.push([line.points[start][0], nextY]);
        }
        if (next.length !== line.points.length) break;
        path.set(line.relation, next);
      }
      if (path.size !== routes.length) continue;
      best = { low, high, shift, center, route, segmentIndex, frame: targetFrame, members, attached, path };
    }
  }
  if (!best) return;
  const { low, high, shift, center, route, segmentIndex, frame, members, attached, path } = best;
  const [start, end] = route.points.slice(segmentIndex, segmentIndex + 2);
  const moved = new Map([...boxes].map(([id, box]) => [id,
    shift && members.has(id) ? move(box, box.x, box.y + shift) : box]));
  const stations = new Map(scene.labels.map(({ relation, relationIndex, label, ...rect }) => {
    const y = rect.y + rect.height / 2;
    const onChannel = relation === route.relation && Math.abs(y - start[1]) <= rect.height / 2 + OUTLINE_RUN_GAP
      && (rect.lx - start[0]) * (rect.lx - end[0]) < 0;
    const fraction = Math.min(1, Math.max(0, (y - low) / (high - low)));
    const dy = onChannel ? center - start[1] : attached(relation) ? shift * fraction : 0;
    return [relation, { ...rect, y: rect.y + dy, ly: rect.ly + dy, leading: rect.leading }];
  }));
  return { boxes: moved, path, stations, route, shift, frame };
}

export function improvesOutlineRuns(previous, next, target) {
  const keyFor = run => JSON.stringify([run.route.relationIndex, run.segmentIndex, run.side, run.componentId, run.frameIndex]);
  const remaining = new Map(previous.map(run => [keyFor(run), run]));
  for (const run of architectureOutlineRuns(next)) {
    const key = keyFor(run);
    const before = remaining.get(key);
    if (!before || run.distancePx + NUMERIC_CLEARANCE_PX < before.distancePx
        || run.overlapLengthPx > before.overlapLengthPx + NUMERIC_CLEARANCE_PX) return false;
    remaining.delete(key);
  }
  return [...remaining.values()].some(run => run.route === target);
}

// Rank inexpensive geometric proxies first. The caller routes only a few
// proposals and checks the finished scene, including labels and frame titles.
export function frameLanePlacements({ boxes, titles, viewBox }, connections, affected, boundsFor) {
  const neighbors = new Map([...boxes.keys()].map(id => [id, new Set()]));
  for (const { from, to } of connections) {
    if (from === to) continue;
    neighbors.get(from).add(to);
    neighbors.get(to).add(from);
  }
  const scope = new Map([...boxes.keys()].map(id => [
    id, titles.boundaries.map(frame => Number(frame.wraps.includes(id))).join(''),
  ]));
  const sameScope = (a, b) => scope.get(a.id) === scope.get(b.id);
  const directlyLinked = (a, b) => neighbors.get(a.id).has(b.id);
  // Preserve a downward chain inside a frame when it ends at an external
  // leaf. A single-row group does not imply a vertical reading direction.
  const sources = new Set(connections.map(edge => edge.from));
  const above = (a, b) => a.y + a.height <= b.y;
  const drops = connections.filter(({ from, to }) => !sources.has(to) && neighbors.get(to).size === 1
    && !sameScope(boxes.get(from), boxes.get(to)) && above(boxes.get(from), boxes.get(to))
    && connections.some(edge => edge.to === from && sameScope(boxes.get(edge.from), boxes.get(from))
      && above(boxes.get(edge.from), boxes.get(from))));
  function score(moved) {
    let cost = 0;
    const segments = connections.map(({ from, to }) => {
      const a = moved.get(from);
      const b = moved.get(to);
      return { a, b, start: [a.cx, a.cy], end: [b.cx, b.cy] };
    });
    for (const [index, segment] of segments.entries()) {
      const { a, b, start, end } = segment;
      cost += Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy);
      for (const box of moved.values()) {
        if (box !== a && box !== b && segmentIntersectsRect(segment, box, 8)) cost += cardHitCost;
      }
      for (let other = 0; other < index; other += 1) {
        if (properSegmentIntersection(start, end, segments[other].start, segments[other].end)) cost += crossingCost;
      }
    }
    return cost;
  }
  const signature = moved => JSON.stringify([...moved.values()].map(({ x, y }) => [x, y]));
  const seen = new Set([signature(boxes)]);
  function proposals(current) {
    const moves = [];
    function offer(...replacements) {
      const moved = new Map(current);
      for (const box of replacements) moved.set(box.id, box);
      if (drops.some(({ from, to }) => above(moved.get(to), moved.get(from)))) return;
      for (const box of replacements) {
        if (box.x < 24 || box.y < 24 || box.x + box.width > viewBox[0] - 24 || box.y + box.height > viewBox[1] - 24
            || [...moved.values()].some(other => other !== box && rectsOverlap(box, other, 24))) return;
        // Keep the reading direction of links that were aligned before the move.
        const previous = boxes.get(box.id);
        for (const id of neighbors.get(box.id)) {
          const old = boxes.get(id);
          const peer = moved.get(id);
          if (!sameScope(previous, old)) continue;
          if ((previous.cx === old.cx && (previous.cy - old.cy) * (box.cy - peer.cy) <= 0)
              || (previous.cy === old.cy && (previous.cx - old.cx) * (box.cx - peer.cx) <= 0)) return;
        }
      }
      const key = signature(moved);
      if (seen.has(key)) return;
      seen.add(key);
      if (boundsFor(moved).some(frame => [...moved.values()].some(box =>
        !frame.wraps.includes(box.id) && rectsOverlap(box, frame, 12)))) return;
      moves.push({ moved, cost: score(moved) });
    }
    const frames = boundsFor(current);
    for (const id of affected) {
      const box = current.get(id);
      const peers = [...neighbors.get(id)].map(peer => current.get(peer));
      for (const other of current.values()) {
        if (other === box || directlyLinked(box, other) || !sameScope(box, other)) continue;
        if (Math.abs(box.cx - other.cx) > 8 && Math.abs(box.cy - other.cy) > 8) continue;
        offer(position(box, other.cx, other.cy), position(other, box.cx, box.cy));
      }
      for (const peer of peers) {
        offer(position(box, box.cx, peer.cy));
        offer(position(box, peer.cx, box.cy));
      }
      for (const frame of frames) {
        if (frame.wraps.includes(id) || !peers.some(peer => frame.wraps.includes(peer.id))) continue;
        for (const peer of peers) {
          if (!frame.wraps.includes(peer.id)) continue;
          const sideGap = Math.max(gap, ...drops.filter(e => e.from === peer.id && e.to === id).map(horizontalLabelClearance));
          offer(position(box, frame.x - sideGap - box.width / 2, peer.cy));
          // Align along the existing side as well, keeping its label corridor.
          if (box.x + box.width <= frame.x || box.x >= frame.x + frame.width) offer(position(box, box.cx, peer.cy));
          if (box.y + box.height <= frame.y || box.y >= frame.y + frame.height) offer(position(box, peer.cx, box.cy));
          offer(position(box, frame.x + frame.width + sideGap + box.width / 2, peer.cy));
          offer(position(box, peer.cx, frame.y - gap - box.height / 2));
          offer(position(box, peer.cx, frame.y + frame.height + gap + box.height / 2));
        }
      }
    }
    return moves;
  }
  let beam = [{ moved: boxes }];
  const ordered = [];
  for (let round = 0; round < 4; round += 1) {
    const next = beam.flatMap(({ moved }) => proposals(moved)).sort((a, b) => a.cost - b.cost);
    beam = next.slice(0, 6);
    ordered.push(...beam);
  }
  const ranked = ordered.sort((a, b) => a.cost - b.cost).map(({ moved }) => moved);
  if (!drops.length) return ranked;
  // Several nearly identical alignments of one leaf can consume the whole
  // routing allowance. Try a different side or peer order before a third
  // minor adjustment to the same arrangement.
  const groups = [];
  const later = [];
  for (const moved of ranked) {
    const peers = groups.find(([first]) => [...moved].every(([id, box]) =>
      Math.abs(box.cx - first.get(id).cx) < gap && Math.abs(box.cy - first.get(id).cy) < gap));
    if (!peers) groups.push([moved]);
    else if (peers.length < 2) peers.push(moved);
    else later.push(moved);
  }
  return [...groups.flat(), ...later];
}
