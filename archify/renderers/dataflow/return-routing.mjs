import { connectorPathSegments } from '../shared/connector-style.mjs';
import { collectAmbiguousCorridors, polylinePath } from '../shared/geometry.mjs';
import { prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import { layoutFailure } from './dataflow-layout.mjs';
import { detachedFlowLabels } from './dataflow-tracks.mjs';
import { hasPinnedFlowGeometry } from './joint-label-routing.mjs';

// A transfer and its reply can share a shaft without a proper crossing.
export function sharedCorridors({ routes }) {
  return collectAmbiguousCorridors({
    routedRelations: [...routes].map(([relation, { points }]) => ({ relation, points })),
    includeSharedEndpoints: () => true,
  });
}

export function sharedCorridorCount(plan) {
  return sharedCorridors(plan).length;
}

// The grid may take a vertical transfer around the same side as the
// intervening card's inlet. Use the other face of both endpoints if
// that removes the crossing. Rows can be fixed, ports must be free.
export function blockedReturn({ routes, boxes, crossedFlows }) {
  for (const [flow, peers] of crossedFlows) {
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    if (routes.get(flow).bends !== 4 || hasPinnedFlowGeometry(flow)) continue;
    // A skipped column can have a whole chain of vertical transfers.
    // Keep its four turns, but take the two outward ports and travel
    // below the occupied rows instead of cutting through that chain.
    if (Math.abs(a.stage - b.stage) >= 2 && peers.length >= 2) {
      const sides = a.stage < b.stage ? { fromSide: 'left', toSide: 'right' } : { fromSide: 'right', toSide: 'left' };
      const top = a.row <= b.row ? a : b;
      const over = [...routes].find(([other, route]) => (other.to === top.id || other.from === top.id)
        && !hasPinnedFlowGeometry(other) && boxes.get(other.from).row === boxes.get(other.to).row
        && (!route.bends || (route.sides.fromSide === 'top' && route.sides.toSide === 'top')))?.[0];
      return { flow, sides, over };
    }
    if (a.stage !== b.stage) continue;
    for (const peer of peers) {
      const from = boxes.get(peer.from), to = boxes.get(peer.to);
      const [middle, other] = from.stage === a.stage ? [from, to] : [to, from];
      if (middle.stage !== a.stage || other.stage === a.stage
        || (middle.row - a.row) * (middle.row - b.row) >= 0) continue;
      return { flow, side: other.stage < a.stage ? 'right' : 'left' };
    }
  }
}

// The two grid paths around a card in the same stage sometimes both choose
// the near side. Reflect the outer path, keeping its four turns and ports.
export function splitVerticalReturns(pairs, {
  nodes, pathFor, pathCache, length, intrudesNode, sharesCorridor, crossingFlows, supportsAutomaticCrossover,
}) {
  for (const [first, second] of pairs) {
    const node = nodes.get(first.from);
    if (node.stage !== nodes.get(first.to).stage) continue;
    for (const flow of [first, second]) {
      const points = pathFor(flow).points;
      const peer = pathFor(flow === first ? second : first).points;
      if (points.length !== 6 || peer.length !== 6) continue;
      const [start, a, b, c, d, end] = points;
      const side = start[0] - peer.at(-1)[0];
      if (a[0] !== start[0] || d[0] !== end[0] || b[0] !== c[0]
        || peer[2][0] !== b[0] || peer[3][0] !== b[0]
        || side * (end[0] - peer[0][0]) <= 0 || side * (b[0] - node.cx) >= 0) continue;
      const x = 2 * node.cx - b[0];
      const next = [start, a, [x, b[1]], [x, c[1]], d, end];
      if (length(next) > length(points) || intrudesNode(flow, next) || sharesCorridor(flow, next)
        || !crossingFlows(flow, next).every(supportsAutomaticCrossover)) continue;
      pathCache.set(flow, { points: next, d: polylinePath(next) });
    }
  }
}

// An opposing pair may share the vertical part of two elbows. Slide one
// turn at a time in port order. Reversing the direction reverses that order.
function* elbowMoves([out, back], routes) {
  const a = routes.get(out).points, b = routes.get(back).points;
  if (a.length !== 4 || b.length !== 4 || a[1][0] !== b[1][0]
    || (a[0][1] - b[3][1]) * (a[3][1] - b[0][1]) <= 0) return;
  const side = Math.sign((a[0][1] - b[3][1]) * (a[0][1] - a[3][1]) * (a[3][0] - a[0][0]));
  for (const flow of [out, back]) {
    const { points: [start, bend, , end], sides } = routes.get(flow);
    const x = bend[0] + (flow === out ? side : -side) * 8;
    if (x < Math.min(start[0], end[0]) + 16 || x > Math.max(start[0], end[0]) - 16) continue;
    yield { flow, sides, points: [start, [x, start[1]], [x, end[1]], end],
      release: [flow === out ? back : out], counterflow: true };
  }
}

function turnContacts(a, b) {
  let count = 0;
  for (let i = 1; i < a.length - 1; i++) {
    for (let j = 1; j < b.length - 1; j++) {
      if (Math.hypot(a[i][0] - b[j][0], a[i][1] - b[j][1]) < 4) count++;
    }
  }
  return count;
}

// Rounded corners can touch even when the square elbows don't intersect.
// Check changed pairs, including neighbours with more than two turns.
export function clearsTurns(before, after, minimumSaved = 0, pinned = hasPinnedFlowGeometry) {
  const paths = [...before.routes].map(([flow, { points }]) => {
    const next = after.routes.get(flow).points;
    const moved = points.length !== next.length || points.some(([x, y], i) => next[i][0] !== x || next[i][1] !== y);
    const a = prepareCrossingPath(connectorPathSegments(points));
    return { flow, moved, points, next, a, b: moved ? prepareCrossingPath(connectorPathSegments(next)) : a };
  });
  let delta = 0;
  for (const [i, first] of paths.entries()) {
    if (first.moved && pinned(first.flow)) return false;
    for (let j = 0; j < i; j++) {
      const other = paths[j];
      if (!first.moved && !other.moved) continue;
      if (turnContacts(first.next, other.next) > turnContacts(first.points, other.points)) return false;
      const prev = visibleCrossings(first.a, other.a).length, next = visibleCrossings(first.b, other.b).length;
      if (next > prev && next > (after.crossedPairs.get(j * paths.length + i) ?? 0)) return false;
      delta += next - prev;
    }
  }
  return delta <= -minimumSaved;
}

export function separateCounterflows({ svg, baseline, portPlan, exchanges, buildWithBypass, attempt, fits }) {
  function consider(build) {
    try {
      const { svg: result, baseline: candidate, portPlan: plan } = build();
      if (!result || candidate.counterflows.length >= baseline.counterflows.length
        || candidate.crossings > baseline.crossings || candidate.mergedTurns > baseline.mergedTurns
        || candidate.touchingTurns > baseline.touchingTurns || !fits(candidate, baseline)
        || sharedCorridorCount(candidate) >= sharedCorridorCount(baseline) || !clearsTurns(baseline, candidate)) return false;
      // Opposite arrows are easy to misread even when the caption is only
      // a few pixels away. Check all the way down to the 4px clearance.
      const missed = detachedFlowLabels(candidate.routes, 4);
      if (missed.size) {
        const placement = candidate.finishLabels(missed);
        const remaining = placement ? detachedFlowLabels(candidate.routes, 4) : missed;
        const previous = detachedFlowLabels(baseline.routes, 4);
        for (const flow of remaining) if (!previous.has(flow)) return false;
        if (placement) Object.assign(result, placement);
      }
      svg = result;
      baseline = candidate;
      portPlan = plan;
      return true;
    } catch (error) {
      if (!layoutFailure(error)) throw error;
      return false;
    }
  }

  // Reuse the normal row, validation and endpoint checks. Only try a
  // second port arrangement if the finished scene contains counterflow.
  const pairs = portPlan.exchanges ?? exchanges;
  if (portPlan.mode !== 'separate' || pairs.size
    || baseline.counterflows.some(pair => pair.every(flow => baseline.routes.get(flow).points.length === 6))) {
    consider(() => buildWithBypass({ ...portPlan, mode: 'separate', returns: baseline.counterflows, exchanges: pairs }));
  }
  for (const pair of baseline.counterflows.slice(0, 4)) {
    for (const proposal of elbowMoves(pair, baseline.routes)) {
      const accepted = consider(() => {
        const candidate = {};
        const result = attempt(portPlan, { ...proposal, baseline }, candidate);
        return { svg: result, baseline: candidate, portPlan };
      });
      if (accepted) break;
    }
  }
  return { svg, baseline, portPlan };
}
