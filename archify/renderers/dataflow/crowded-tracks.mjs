import { anchor, portHasCornerClearance } from '../shared/geometry.mjs';
import { detachedFlowLabels } from './dataflow-tracks.mjs';
import { layout, layoutFailure, rowTops } from './dataflow-layout.mjs';
import { clearsTurns, sharedCorridors } from './return-routing.mjs';

const spacing = 18;
const gutter = layout.stageW / 2 + 16;

function occupied(routes, id, side, ignore, blocks = () => true) {
  return [...routes].some(([flow, { sides, points }]) =>
    flow !== ignore && ((flow.from === id && sides.fromSide === side && blocks(points[0]))
      || (flow.to === id && sides.toSide === side && blocks(points.at(-1)))));
}

// A transfer to the last column can cut through several shorter branches.
// Reserve a clear outer port and rotate the existing departure slots in
// order. Each neighbouring elbow keeps its vertical track and arrival.
function* outerRuns({ routes, boxes, rowPlan, height }, lastStage) {
  for (const [flow, peers] of rowPlan.crossedFlows) {
    if (peers.length < 3) continue;
    const route = routes.get(flow);
    const from = boxes.get(flow.from), to = boxes.get(flow.to);
    const direction = Math.sign(to.stage - from.stage);
    const side = direction > 0 ? 'right' : 'left';
    if (Math.abs(to.stage - from.stage) < 2 || route.bends < 4
      || (to.stage !== 0 && to.stage !== lastStage) || route.sides.fromSide !== side
      || occupied(routes, to.id, side)) continue;
    const top = rowTops[0] - spacing;
    const bottom = Math.max(...[...boxes.values()].map(node => node.y + node.height)) + spacing;
    const down = bottom <= height - layout.stageBottomPad - 6 && bottom - from.cy < from.cy - top;
    const y = down ? bottom : top;
    const end = anchor(to, side), outer = end[0] + direction * spacing;
    const tail = [[outer, y], [outer, end[1]], end];
    const near = down ? 'bottom' : 'top';
    const tip = anchor(from, near);
    if (Math.abs(tip[1] - y) <= spacing && !occupied(routes, from.id, near)) {
      yield { flow, sides: { fromSide: near, toSide: side }, points: [tip, [tip[0], y], ...tail], labelSegment: 1 };
    }
    let start = route.points[0];
    const siblings = [...routes].filter(([other, r]) => other.from === flow.from
      && r.sides.fromSide === side && Math.abs(r.points[0][1] - y) < Math.abs(start[1] - y))
      .sort((a, b) => Math.abs(a[1].points[0][1] - start[1]) - Math.abs(b[1].points[0][1] - start[1]));
    if (siblings.some(([, { points }]) => points.length !== 4 || points[0][1] !== points[1][1]
      || points[1][0] !== points[2][0])) continue;
    const moves = new Map();
    for (const [other, { points }] of siblings) {
      moves.set(other, [start, [points[1][0], start[1]], ...points.slice(2)]);
      start = points[0];
    }
    const x = from.cx + direction * gutter;
    yield { flow, sides: { fromSide: side, toSide: side }, points: [start, [x, start[1]], [x, y], ...tail],
      labelSegment: 2, moves, release: [...moves.keys()] };
  }
}

// Separate a two-turn elbow from a longer detour without shifting the
// ports. Move towards the middle of the gap before trying the other side.
function* splitTracks({ routes }, overlaps) {
  for (const { left, right } of overlaps) {
    for (const { relation: flow, points } of [left, right]) {
      if (points.length !== 4 || points[1][0] !== points[2][0]) continue;
      const [a, b, , end] = points;
      const direction = Math.sign(end[0] - a[0]);
      const toward = Math.sign((a[0] + end[0]) / 2 - b[0]) || direction;
      for (const x of [b[0] + spacing * toward, b[0] - spacing * toward]) {
        if ((x - a[0]) * direction < 16 || (end[0] - x) * direction < 16) continue;
        yield { flow, sides: routes.get(flow).sides, points: [a, [x, a[1]], [x, end[1]], end], labelSegment: 1 };
      }
    }
  }
}

// A long return should arrive on the side it came from, without cutting
// across the straight arrow entering the same card.
function* orderedArrivals({ routes, boxes, rowPlan }) {
  for (const [flow, peers] of rowPlan.crossedFlows) {
    const { points, sides } = routes.get(flow);
    const to = boxes.get(flow.to);
    if (points.length !== 6 || boxes.get(flow.from).stage !== to.stage
      || points[0][0] !== points[1][0] || points[2][0] !== points[3][0] || points[4][0] !== points[5][0]) continue;
    const [a, b, c, d, e, end] = points;
    const side = Math.sign(c[0] - to.cx);
    const rail = to.cx + side * gutter;
    if (Math.abs(rail - c[0]) > spacing) continue;
    for (const other of peers) {
      const r = routes.get(other);
      if (other.to !== flow.to || r.sides.toSide !== sides.toSide || r.points.length !== 2) continue;
      const x = r.points[1][0] + side * spacing;
      if (!portHasCornerClearance(to, sides.toSide, [x, end[1]])
        || occupied(routes, to.id, sides.toSide, flow, point => Math.abs(x - point[0]) < spacing)) continue;
      yield { flow, sides, points: [a, b, [rail, c[1]], [rail, d[1]], [x, e[1]], [x, end[1]]], labelSegment: 2, release: [other] };
    }
  }
}

// Share one length budget across all changes. Recheck the actual rounded
// SVG for each accepted step, including the labels of displaced siblings.
export function clearCrowdedTracks(plan, lastStage, attempt, verified) {
  if (!plan.rowPlan || plan.crossings < 2) return;
  const paths = [...plan.routes.values()];
  const limit = paths.reduce((sum, route) => sum + route.length, 0) * 1.08;
  const stretch = Math.max(1.35, ...paths.map(route => route.stretch));
  let result;
  let overlaps = sharedCorridors(plan);
  function improve(options, probes, saved) {
    for (const option of options) {
      if (!probes--) break;
      const candidate = {};
      try {
        const next = attempt({ ...option, baseline: plan, corner: true }, candidate);
        if (!next || next.distance > limit || next.budget.maxStretch > stretch + 0.0001
          || candidate.width > plan.width || candidate.height > plan.height
          || candidate.crossings > plan.crossings - saved || candidate.bends > plan.bends
          || candidate.touchingTurns > plan.touchingTurns || candidate.mergedTurns > plan.mergedTurns
          || [...candidate.crossedPairs].some(([pair, n]) => n > (plan.crossedPairs.get(pair) ?? 0))) continue;
        const route = candidate.routes.get(option.flow);
        const removed = plan.crossings - candidate.crossings;
        if (saved >= 3 && (route.stretch > 1.5 || route.length > plan.routes.get(option.flow).length + removed * 160)) continue;
        const remaining = sharedCorridors(candidate);
        if (remaining.length > overlaps.length || (!saved && remaining.length === overlaps.length)
          || !clearsTurns(plan, candidate, saved)) continue;
        const prior = detachedFlowLabels(plan.routes, 0);
        if ([...detachedFlowLabels(candidate.routes, 0)].some(flow => !prior.has(flow)) || !verified(next)) continue;
        plan = candidate;
        overlaps = remaining;
        result = next;
        return;
      } catch (error) {
        if (!layoutFailure(error)) throw error;
      }
    }
  }
  improve(outerRuns(plan, lastStage), 2, 3);
  if (overlaps.length) improve(splitTracks(plan, overlaps), 2, 0);
  if (plan.rowPlan) improve(orderedArrivals(plan), 1, 1);
  return result;
}
