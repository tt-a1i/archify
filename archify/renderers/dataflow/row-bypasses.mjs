import { anchor, collectAmbiguousCorridors, collectBorderRuns, collectRouteRhythmIssues, normalizeRoutePoints, properSegmentIntersection, routeHonorsEndpointSides } from '../shared/geometry.mjs';
import { diagramAreaTop, layout, rowTops } from './dataflow-layout.mjs';
import { detachedFlowLabels, verticalExchanges } from './dataflow-tracks.mjs';
import { hasPinnedFlowGeometry } from './joint-label-routing.mjs';
import { clearsTurns, sharedCorridorCount } from './return-routing.mjs';

const between = (row, a, b) => (row - a) * (row - b) < 0;
const outerSide = stage => stage === 0 ? 'left' : 'right';

// Diagonals meeting the same box from opposite columns can each use
// half of a row gap. Free both side faces together so that read/write
// pairs have matching horizontal ports.
function oppositeBranches(rows, flows) {
  const boxes = new Map(rows.map(node => [node.id, node]));
  const branches = new Map();
  for (const flow of flows) {
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    if (Math.abs(a.stage - b.stage) !== 1 || Math.abs(a.row - b.row) !== 1) continue;
    const sides = a.row < b.row ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
    for (const [hub, peer] of [[a, b], [b, a]]) {
      const key = hub.id + '\0' + peer.row;
      const branch = branches.get(key);
      if (branch && branch.peer.stage !== peer.stage) return new Map([[branch.flow, branch.sides], [flow, sides]]);
      branches.set(key, { flow, peer, sides });
    }
  }
}

// A stage containing both directions of a transfer can force unrelated
// flows around several cards. Keep aligned rows elsewhere and borrow only
// the column where spreading removes the most intermediate rows.
export function compactColumn(rows, dataflow, distribute) {
  const verticalPairs = verticalExchanges(dataflow);
  if (!verticalPairs.size) return;
  const index = new Map(rows.map((node, i) => [node.id, i]));
  if (dataflow.flows.some(flow => !index.has(flow.from) || !index.has(flow.to))) return;
  const stages = new Set([...verticalPairs.keys()].map(flow => rows[index.get(flow.from)].stage));
  function skipped(grid, stage) {
    let total = 0;
    for (const flow of dataflow.flows) {
      const from = grid[index.get(flow.from)], to = grid[index.get(flow.to)];
      if (from?.stage === stage && to?.stage === stage) total += Math.max(0, Math.abs(from.row - to.row) - 1);
    }
    return total;
  }
  let best, spread, saved = 0;
  for (const stage of stages) {
    const before = skipped(rows, stage);
    if (before < 2) continue;
    spread ??= distribute();
    if (!spread) return;
    const improvement = before - skipped(spread, stage);
    if (improvement > saved) {
      best = stage;
      saved = improvement;
    }
  }
  if (!saved) return;
  const compact = rows.map((node, i) => node.stage === best ? spread[i] : node);
  const source = flow => compact[index.get(flow.from)];
  const target = flow => compact[index.get(flow.to)];
  const distance = flow => Math.abs(source(flow).stage - target(flow).stage);
  const reach = flow => Math.abs(source(flow).row - target(flow).row);
  // The fast path is for mostly straight pipelines. Skip a full routing
  // trial if even the grid cannot align half of the transfers.
  const aligned = dataflow.flows.filter(flow => distance(flow) + reach(flow) === 1);
  if (aligned.length * 2 < dataflow.flows.length) return;
  // Keep both ends of shared transfers in the same order. For an
  // aligned fan, the longer branch leaves on the outside. A flow ID
  // should never decide which branch crosses the shorter one.
  function compareTies(a, b) {
    const rank = distance(a) || distance(b)
      ? distance(a) - distance(b) || source(b).stage - source(a).stage
      : source(a).row - source(b).row || reach(b) - reach(a);
    return rank || dataflow.flows.indexOf(a) - dataflow.flows.indexOf(b);
  }
  return { rows: compact, routing: { verticalPairs, compareTies } };
}

// A row order and its reflection have the same inversion count. Port
// order, labels and long bypasses can break that tie. Try at most one
// change of ports and one reflection, only on fully automatic grids.
export function* crowdedRowOptions(current, spread) {
  const plan = current.routing?.rowPlan;
  if (!plan) return;
  const { rows, flows } = plan;
  const channels = oppositeBranches(rows, flows);
  if (channels) yield { rows, channels };
  if (!spread || current.crossings < 2) return;
  const reflected = spread.map(node => ({ ...node, row: rowTops.length - 1 - node.row }));
  if (reflected.some((node, i) => node.row !== rows[i].row)) {
    yield { rows: reflected, channels: oppositeBranches(reflected, flows) };
  }
}

function portOrder(boxes) {
  const span = flow => Math.abs(boxes.get(flow.to).row - boxes.get(flow.from).row);
  const direction = flow => Math.sign(boxes.get(flow.to).stage - boxes.get(flow.from).stage);
  return (a, b) => span(b) - span(a) || direction(b) - direction(a);
}

// A transfer passing a sibling can run into an incoming connection
// on that sibling. Try the branch on the opposite side of the hub in
// its place. Move both rows as units to preserve straight runs.
function swapBranches(rows, flows, a, b, peers) {
  if (Math.abs(a.row - b.row) !== 2) return;
  const at = row => rows.find(node => node.stage === a.stage && node.row === row);
  const middle = at((a.row + b.row) / 2);
  if (!middle || !peers.some(flow => flow.from === middle.id || flow.to === middle.id)) return;
  for (const hub of [a, b]) {
    const peer = at(2 * hub.row - middle.row);
    const linked = node => flows.some(flow => (flow.from === hub.id && flow.to === node.id)
      || (flow.to === hub.id && flow.from === node.id));
    if (!peer || !linked(peer) || !linked(middle)) continue;
    const moved = rows.map(node => (node.row === peer.row || node.row === middle.row)
      ? { ...node, row: 2 * hub.row - node.row } : node);
    return { rows: moved, compareTies: portOrder(new Map(moved.map(node => [node.id, node]))) };
  }
}

// A through route can cross a vertical transfer even when the row
// itself is empty. Exchange its row with either end of that transfer
// in the two outer columns together. Keep aligned pairs together and
// let a link that now spans a sibling go around the outside.
function* edgeRows({ rows, boxes, lastStage, flows }, vertical, peers) {
  const a = boxes.get(vertical.from), b = boxes.get(vertical.to);
  if (a.stage === 0 || a.stage === lastStage) {
    yield { rows, outside: { flow: vertical, side: outerSide(a.stage) } };
  }
  for (const peer of peers) {
    for (const target of [boxes.get(peer.from), boxes.get(peer.to)]) {
      if (target.stage !== 0 && target.stage !== lastStage) continue;
      if (Math.abs(target.stage - a.stage) !== 1 || !between(target.row, a.row, b.row)) continue;
      for (const [end, other] of [[a, b], [b, a]]) {
        const moved = rows.map(node => {
          if (node.stage !== a.stage && node.stage !== target.stage) return node;
          if (node.row === end.row) return { ...node, row: target.row };
          if (node.row === target.row) return { ...node, row: end.row };
          return node;
        });
        const sibling = rows.find(node => node.stage === target.stage && node.row === other.row);
        const link = sibling && flows.find(flow => (flow.from === sibling.id && flow.to === target.id)
          || (flow.to === sibling.id && flow.from === target.id));
        yield { rows: moved, outside: link && { flow: link, side: outerSide(target.stage) } };
      }
    }
  }
}

// A branch to the adjacent stage can leave from the back of a busy
// face. If another route blocks that side, insert the destination row
// just beyond the source and shift the intervening rows as a block.
function* branchRows({ rows, boxes, flows }, flow) {
  const a = boxes.get(flow.from), b = boxes.get(flow.to);
  for (const [hub, tip] of [[a, b], [b, a]]) {
    if (rows.some(node => node.row === tip.row && node.stage === hub.stage)) continue;
    const direction = tip.stage - hub.stage;
    const outside = { flow, side: direction > 0 ? 'left' : 'right' };
    const obstructs = (node, other, limit) => node.stage === hub.stage
      && (other.stage - hub.stage) * direction < 0 && between(node.row, hub.row, limit);
    const clear = limit => !flows.some(({ from, to }) =>
      obstructs(boxes.get(from), boxes.get(to), limit) || obstructs(boxes.get(to), boxes.get(from), limit));
    if (clear(tip.row)) yield { rows, outside };
    const step = Math.sign(hub.row - tip.row);
    const last = hub.row + step;
    if (last < 0 || last >= rowTops.length || !clear(last + step)) continue;
    const moved = rows.map(node => {
      if (node.row === tip.row) return { ...node, row: last };
      if (node.row === last || between(node.row, tip.row, last)) return { ...node, row: node.row - step };
      return node;
    });
    yield { rows: moved, outside };
  }
}

// A return spanning several columns can cut through both arms of a
// fork. Put the through row between the two arms, then wrap the return
// around the outer column. Exchange whole rows to keep the pipeline
// aligned. Only the outer endpoint needs an empty slot.
function outerReturn({ rows, flows, crossedFlows }, boxes) {
  const last = Math.max(...rows.map(node => node.stage));
  for (const [flow, peers] of crossedFlows) {
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    if (Math.abs(a.stage - b.stage) < 2) continue;
    for (const [tip, end] of [[a, b], [b, a]]) {
      if (tip.stage !== 0 && tip.stage !== last) continue;
      for (const peer of peers) {
        const from = boxes.get(peer.from), to = boxes.get(peer.to);
        const [arm, hub] = from.stage === end.stage ? [from, to] : [to, from];
        if ((tip.row !== end.row && tip.row !== hub.row)
          || arm.stage !== end.stage || !between(hub.stage, tip.stage, end.stage)
          || !between(end.row, hub.row, arm.row)
          || rows.some(node => node.stage === tip.stage && node.row === arm.row)) continue;
        const moved = rows.map(node => {
          if (node === tip) return { ...node, row: arm.row };
          if (node.stage === tip.stage && tip.row === hub.row) return node;
          if (node.row === end.row) return { ...node, row: hub.row };
          if (node.row === hub.row) return { ...node, row: end.row };
          return node;
        });
        const initialChannels = new Map();
        const assigned = new Map(moved.map(node => [node.id, node]));
        for (const branch of flows) {
          const a = assigned.get(branch.from), b = assigned.get(branch.to);
          if ((a.id === hub.id ? b.stage === end.stage : b.id === hub.id && a.stage === end.stage)
            && Math.abs(a.row - b.row) === 1) {
            initialChannels.set(branch, a.row < b.row
              ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' });
          }
        }
        return { rows: moved, initialChannels, outside: { flow, side: outerSide(tip.stage) } };
      }
    }
  }
}

// Start with the least tangled of the orders already routed. A bad
// initial port choice can otherwise discard a good stage assignment.
function* alternateRows(plans) {
  const seen = new Set();
  for (const { rows, flows, crossedFlows } of plans.sort((a, b) => a.crossings - b.crossings)) {
    const boxes = new Map(rows.map(node => [node.id, node]));
    const grid = { rows, boxes, flows, lastStage: Math.max(...rows.map(node => node.stage)) };
    for (const [flow, peers] of crossedFlows) {
      const a = boxes.get(flow.from), b = boxes.get(flow.to);
      if (Math.abs(a.row - b.row) < 2 || Math.abs(a.stage - b.stage) > 1) continue;
      const options = a.stage === b.stage ? edgeRows(grid, flow, peers) : branchRows(grid, flow);
      for (const option of options) {
        const key = [option.rows.map(node => node.row).join(''),
          flows.indexOf(option.outside?.flow), option.outside?.side].join('/');
        if (seen.has(key)) continue;
        seen.add(key);
        yield option;
        if (seen.size === 2) return;
      }
    }
  }
}

export function* rowBypasses(plans) {
  const { rows, flows, crossedFlows } = plans[0];
  const boxes = new Map(rows.map(node => [node.id, node]));
  const wrap = outerReturn(plans[0], boxes);
  if (wrap) yield wrap;
  yield* alternateRows(plans);
  // Keep both existing row proposals available. Only try one branch
  // exchange if the chosen order still has an obstruction.
  for (const [flow, peers] of crossedFlows) {
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    if (a.stage !== b.stage) continue;
    const swap = swapBranches(rows, flows, a, b, peers);
    if (swap) {
      yield swap;
      break;
    }
  }
  // One last trial for intersecting branches on a common node. When
  // their peer coordinates tie, try the farther transfer first, then
  // the forward request before the reply. IDs can otherwise decide
  // which route gets trapped between two ports.
  const compareTies = portOrder(boxes);
  function canReorder(a, b) {
    const shared = [a.from, a.to].find(id => id === b.from || id === b.to);
    if (!shared || !compareTies(a, b)) return false;
    const peer = flow => boxes.get(flow.from === shared ? flow.to : flow.from);
    return peer(a).stage === peer(b).stage || peer(a).row === peer(b).row;
  }
  if ([...crossedFlows].some(([a, peers]) => peers.some(b => canReorder(a, b)))) yield { rows, compareTies };
}

function fitsGrid(before, after, outside) {
  const a = before.routing, b = after.routing;
  const pitch = rowTops[1] - rowTops[0];
  // Wrapping a long return costs the width of its endpoint and a
  // change of row. Spend at most one row per eliminated crossing, only
  // for a clean grid with no additional bends or canvas growth.
  const wrap = outside && a.crossings >= 2 && !b.crossings && b.bends <= a.bends
    && after.distance <= before.distance + a.crossings * pitch;
  if (!wrap && after.distance > before.distance * 1.08) return false;
  if (b.width <= a.width && b.height <= a.height
    && [...b.routes].every(([flow, path]) => path.length <= a.routes.get(flow).length
      + layout.colGap + (wrap && flow === outside.flow ? 2 * pitch : 0))) return true;
  // Spend a spare row only to eliminate multiple crossings outright
  // with less ink and fewer turns. Limit the longest single connector.
  const longest = plan => Math.max(...[...plan.routes.values()].map(path => path.length));
  return a.crossings >= 2 && !b.crossings && b.bends < a.bends && after.distance < before.distance
    && longest(b) <= longest(a) + pitch
    && b.width <= a.width + layout.labelH && b.height <= a.height + pitch + layout.labelH;
}

function routeLengths({ routes }) {
  let direct = 0, longest = 0, longestDetour = 0, totalDetour = 0;
  for (const { length, stretch, bends } of routes.values()) {
    if (!bends) direct++;
    const extra = length - length / stretch;
    longest = Math.max(longest, length);
    longestDetour = Math.max(longestDetour, extra);
    totalDetour += extra;
  }
  return { direct, longest, longestDetour, totalDetour };
}

// A short connector around a neighbour can have a large stretch ratio.
// Assess the extra distance in pixels. Allow up to one more row for a
// grid that reduces both crossings and bends without adding total ink.
export function clearerGrid(before, after) {
  const a = before.routing, b = after.routing;
  const pitch = rowTops[1] - rowTops[0];
  if (!a || !b || b.crossings >= a.crossings || b.bends >= a.bends || after.distance > before.distance
    || b.width > a.width + layout.labelH || b.height > a.height + pitch + layout.labelH
    || b.mergedTurns > a.mergedTurns || b.touchingTurns > a.touchingTurns
    || after.budget.maxBends > before.budget.maxBends) return false;
  const prev = routeLengths(a), next = routeLengths(b);
  return next.direct >= prev.direct && next.longest <= prev.longest + layout.colGap
    && next.longestDetour <= prev.longestDetour + pitch && next.totalDetour <= prev.totalDetour + layout.colGap
    && sharedCorridorCount(b) <= sharedCorridorCount(a)
    && detachedFlowLabels(b.routes, 0).size <= detachedFlowLabels(a.routes, 0).size
    && clearsTurns(a, b, 1);
}

export function clearsRowCrossing(before, after, outside) {
  const a = before.routing, b = after.routing;
  if (!b || b.crossings >= a.crossings || b.bends > a.bends + 2
    || b.mergedTurns > a.mergedTurns || b.touchingTurns > a.touchingTurns || b.counterflows.length > a.counterflows.length
    || after.budget.maxBends > Math.max(2, before.budget.maxBends)
    || after.budget.maxStretch > Math.max(1.35, before.budget.maxStretch) + 0.0001
    || after.budget.routesOverSuggestedBends > before.budget.routesOverSuggestedBends
    || after.budget.routesOverSuggestedStretch > before.budget.routesOverSuggestedStretch
    || [...b.crossedPairs].some(([key, count]) => count > (a.crossedPairs.get(key) ?? 0))
    || !fitsGrid(before, after, outside) || sharedCorridorCount(b) > sharedCorridorCount(a) || !clearsTurns(a, b)
    || (before.svg.includes(' data-legend=""') && !after.svg.includes(' data-legend=""'))) return false;
  if (outside) {
    const route = b.routes.get(outside.flow);
    if (!route || route.bends > 2 || route.sides.fromSide !== outside.side || route.sides.toSide !== outside.side) return false;
  }
  const prior = detachedFlowLabels(a.routes, 4);
  return [...detachedFlowLabels(b.routes, 4)].every(flow => prior.has(flow));
}

const SKIP_STAGE_MAX_STRETCH = 1.35;
const SKIP_STAGE_BOTTOM_OFFSET = 26;
const SKIP_STAGE_TOP_OFFSET = 24;

function properIntersectionCount(a, b) {
  let count = 0;
  for (let i = 0; i < a.length - 1; i += 1) {
    for (let j = 0; j < b.length - 1; j += 1) {
      if (properSegmentIntersection(a[i], a[i + 1], b[j], b[j + 1])) count += 1;
    }
  }
  return count;
}

function manhattanLength(points) {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) {
    sum += Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1]);
  }
  return sum;
}

export function skipStageCrossingStats(routable, pathFor, viewBox) {
  const normalized = routable.map(flow => normalizeRoutePoints(pathFor(flow).points));
  const pairs = new Map();
  let total = 0;
  for (let i = 0; i < routable.length; i += 1) {
    for (let j = i + 1; j < routable.length; j += 1) {
      const count = properIntersectionCount(normalized[i], normalized[j]);
      if (count) {
        pairs.set(`${i}:${j}`, count);
        total += count;
      }
    }
  }
  const corridors = collectAmbiguousCorridors({
    routedRelations: routable.map((relation, i) => ({ relation, points: normalized[i] })),
    includeSharedEndpoints: () => true,
  }).length;
  return { total, pairs, corridors, width: viewBox[0], height: viewBox[1] };
}

// When an unpinned skip-stage flow cuts straight through an intermediate
// stage's intra-stage vertical flow, existing row/fan repairs can skip it
// on pinned grids or single-crossing layouts. Offer unobstructed exterior
// bottom-channel / top-channel bypasses without moving any node.
export function findSkipStageVerticalBypasses({
  routable, nodes, pathFor, flowSides, viewBox, frames, intrudesNode, skipBypasses, canGrowHeight = false,
}) {
  const triggers = [];
  for (const flow of routable) {
    if (skipBypasses?.has(flow) || hasPinnedFlowGeometry(flow) || flow.from === flow.to) continue;
    const from = nodes.get(flow.from), to = nodes.get(flow.to);
    if (!from || !to || Math.abs(from.stage - to.stage) < 2) continue;
    const points = normalizeRoutePoints(pathFor(flow).points);
    const minStage = Math.min(from.stage, to.stage);
    const maxStage = Math.max(from.stage, to.stage);
    const crossesVertical = routable.some(peer => {
      if (peer === flow) return false;
      const pFrom = nodes.get(peer.from), pTo = nodes.get(peer.to);
      if (!pFrom || !pTo || pFrom.stage !== pTo.stage || pFrom.row === pTo.row) return false;
      if (pFrom.stage <= minStage || pFrom.stage >= maxStage) return false;
      return properIntersectionCount(points, normalizeRoutePoints(pathFor(peer).points)) > 0;
    });
    if (crossesVertical) triggers.push({ flow, from, to, points, minStage, maxStage });
  }
  if (!triggers.length) return [];

  const sideUsed = (nodeId, side, ignore) => routable.some(other => {
    if (other === ignore) return false;
    const sides = flowSides(other);
    return (other.from === nodeId && sides.fromSide === side)
      || (other.to === nodeId && sides.toSide === side);
  });
  const candidates = [];
  for (const { flow, from, to, points: oldPoints, minStage, maxStage } of triggers) {
    const spanned = [...nodes.values()].filter(n => n.stage >= minStage && n.stage <= maxStage);
    const others = routable.filter(other => other !== flow).map(other => ({
      flow: other, points: normalizeRoutePoints(pathFor(other).points),
    }));
    const oldCrossings = others.reduce((sum, other) => sum + properIntersectionCount(oldPoints, other.points), 0);
    for (const side of ['bottom', 'top']) {
      if (sideUsed(from.id, side, flow) || sideUsed(to.id, side, flow)) continue;
      const channelY = side === 'bottom'
        ? Math.max(...spanned.map(n => n.y + n.height)) + SKIP_STAGE_BOTTOM_OFFSET
        : Math.min(...spanned.map(n => n.y)) - SKIP_STAGE_TOP_OFFSET;
      if (side === 'top' && channelY < diagramAreaTop) continue;
      if (side === 'bottom' && !canGrowHeight && channelY > viewBox[1] - layout.stageBottomPad) continue;
      const start = anchor(from, side), end = anchor(to, side);
      const nextPoints = normalizeRoutePoints([start, [start[0], channelY], [end[0], channelY], end]);
      if (nextPoints.length - 2 > 2 || !routeHonorsEndpointSides(nextPoints, side, side)) continue;
      const direct = Math.abs(end[0] - start[0]) + Math.abs(end[1] - start[1]);
      const dist = manhattanLength(nextPoints);
      const stretch = direct > 0 ? dist / direct : Infinity;
      if (stretch > SKIP_STAGE_MAX_STRETCH + 0.0001) continue;
      if (intrudesNode(flow, nextPoints)) continue;
      if (collectRouteRhythmIssues({ routedRelations: [{ points: nextPoints }] }).length) continue;
      if (collectBorderRuns({ routedRelations: [{ points: nextPoints }], frames }).length) continue;

      let nextCrossings = 0;
      let regressed = false;
      for (const other of others) {
        const beforeCount = properIntersectionCount(oldPoints, other.points);
        const afterCount = properIntersectionCount(nextPoints, other.points);
        if (afterCount > beforeCount) { regressed = true; break; }
        nextCrossings += afterCount;
      }
      if (regressed || nextCrossings > 0 || nextCrossings >= oldCrossings) continue;
      candidates.push({
        flow, fromSide: side, toSide: side, channelY,
        saved: oldCrossings - nextCrossings, stretch, dist,
        sideRank: side === 'bottom' ? 0 : 1,
      });
    }
  }
  return candidates
    .sort((a, b) => b.saved - a.saved || a.stretch - b.stretch || a.dist - b.dist || a.sideRank - b.sideRank)
    .slice(0, 8);
}

export function acceptSkipStageBypass(before, after, flowIndex, afterPoints, { canGrowHeight = false } = {}) {
  if (!before || !after || after.total >= before.total) return false;
  if (after.corridors > before.corridors) return false;
  if (after.width > before.width) return false;
  if (after.height > (canGrowHeight ? before.height + 64 : before.height)) return false;
  for (const [key, count] of after.pairs) {
    if (count > (before.pairs.get(key) ?? 0)) return false;
    if (flowIndex >= 0) {
      const [i, j] = key.split(':').map(Number);
      if (i === flowIndex || j === flowIndex) return false;
    }
  }
  const normalized = normalizeRoutePoints(afterPoints);
  if (normalized.length - 2 > 2) return false;
  if (normalized.some(([, y]) => y > after.height - layout.stageBottomPad)) return false;
  const start = normalized[0], end = normalized.at(-1);
  const direct = Math.abs(end[0] - start[0]) + Math.abs(end[1] - start[1]);
  const dist = manhattanLength(normalized);
  return direct > 0 && dist / direct <= SKIP_STAGE_MAX_STRETCH + 0.0001;
}
