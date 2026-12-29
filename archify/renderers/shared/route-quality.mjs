import { recordDiagnostic } from './diagnostics.mjs';
import {
  asArray,
  isFinitePoint,
  normalizeRoutePoints,
  properSegmentIntersection,
  segmentIntersectsRect,
} from './geometry.mjs';

const DEFAULTS = Object.freeze({
  clearance: 2,
  minimumDetourRatio: 2.5,
  minimumExcessLengthPx: 200,
  minimumEmptyExcursionPx: 96,
  maximumObstacleCount: 80,
  sharedCorridorMinimumPx: 32,
});

const OUTWARD = Object.freeze({
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1],
});
const ADJACENCY_ORDER = [1, 0, 3, 2];

function rounded(value) {
  return Math.round(value * 100) / 100;
}

class MinHeap {
  constructor() {
    this.keys = [];
    this.distances = [];
    this.distance = 0;
  }

  push(key, distance) {
    let index = this.keys.length;
    this.keys.push(key);
    this.distances.push(distance);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      const parentDistance = this.distances[parent];
      if (parentDistance <= distance) break;
      this.keys[index] = this.keys[parent];
      this.distances[index] = parentDistance;
      index = parent;
    }
    this.keys[index] = key;
    this.distances[index] = distance;
  }

  pop() {
    const lastIndex = this.keys.length - 1;
    if (lastIndex < 0) return null;
    const firstKey = this.keys[0];
    this.distance = this.distances[0];
    const lastKey = this.keys.pop();
    const lastDistance = this.distances.pop();
    if (lastIndex === 0) return firstKey;
    let index = 0;
    const len = this.keys.length;
    while (true) {
      const left = index * 2 + 1;
      if (left >= len) break;
      const right = left + 1;
      const child = right < len && this.distances[right] < this.distances[left] ? right : left;
      const childDistance = this.distances[child];
      if (childDistance >= lastDistance) break;
      this.keys[index] = this.keys[child];
      this.distances[index] = childDistance;
      index = child;
    }
    this.keys[index] = lastKey;
    this.distances[index] = lastDistance;
    return firstKey;
  }
}

function orthogonalLength(points) {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[index + 1];
    if (x1 !== x2 && y1 !== y2) return null;
    total += Math.abs(x2 - x1) + Math.abs(y2 - y1);
  }
  return total;
}

function inferredSide(points, endpoint) {
  if (points.length < 2) return null;
  const start = endpoint === 'source' ? points[0] : points.at(-2);
  const end = endpoint === 'source' ? points[1] : points.at(-1);
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  if (endpoint === 'source') {
    if (dx > 0 && dy === 0) return 'right';
    if (dx < 0 && dy === 0) return 'left';
    if (dy > 0 && dx === 0) return 'bottom';
    if (dy < 0 && dx === 0) return 'top';
  } else {
    if (dx > 0 && dy === 0) return 'left';
    if (dx < 0 && dy === 0) return 'right';
    if (dy > 0 && dx === 0) return 'top';
    if (dy < 0 && dx === 0) return 'bottom';
  }
  return null;
}

function moveOutward(point, side, distance) {
  const [dx, dy] = OUTWARD[side] || [0, 0];
  return [point[0] + dx * distance, point[1] + dy * distance];
}

function expandedRect(rect, clearance) {
  const x = rect.x - clearance;
  const y = rect.y - clearance;
  const width = rect.width + clearance * 2;
  const height = rect.height + clearance * 2;
  return {
    id: rect.id,
    x,
    y,
    width,
    height,
    minX: Math.min(x, x + width),
    maxX: Math.max(x, x + width),
    minY: Math.min(y, y + height),
    maxY: Math.max(y, y + height),
  };
}

function boundsForRects(rects) {
  const usable = [...rects].filter((rect) => (
    rect && isFinitePoint(rect.x, rect.y, rect.width, rect.height)
      && rect.width >= 0 && rect.height >= 0
  ));
  if (!usable.length) return null;
  const left = Math.min(...usable.map((rect) => rect.x));
  const top = Math.min(...usable.map((rect) => rect.y));
  const right = Math.max(...usable.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...usable.map((rect) => rect.y + rect.height));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function boundsForPoints(points) {
  if (!points.length) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function outsideExcursion(routeBounds, contentBounds) {
  if (!routeBounds || !contentBounds) return null;
  const sides = {
    left: Math.max(0, contentBounds.left - routeBounds.left),
    top: Math.max(0, contentBounds.top - routeBounds.top),
    right: Math.max(0, routeBounds.right - contentBounds.right),
    bottom: Math.max(0, routeBounds.bottom - contentBounds.bottom),
  };
  return { ...sides, maximum: Math.max(...Object.values(sides)) };
}

function pointDistanceFromRect(point, rect) {
  const dx = Math.max(rect.x - point[0], 0, point[0] - (rect.x + rect.width));
  const dy = Math.max(rect.y - point[1], 0, point[1] - (rect.y + rect.height));
  return dx + dy;
}

function emptyControlPointClearance(points, contentRects) {
  const controls = points.slice(1, -1);
  const rects = [...contentRects].filter((rect) => (
    rect && isFinitePoint(rect.x, rect.y, rect.width, rect.height)
      && rect.width >= 0 && rect.height >= 0
  ));
  if (!controls.length || !rects.length) return null;
  const distances = controls.map((point) => Math.min(
    ...rects.map((rect) => pointDistanceFromRect(point, rect)),
  ));
  const maximum = Math.max(...distances);
  return { maximum, point: controls[distances.indexOf(maximum)] };
}

function pointBlockedXY(x, y, obstacles) {
  for (let i = 0; i < obstacles.length; i += 1) {
    const rect = obstacles[i];
    if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) return true;
  }
  return false;
}

// Prune only against the candidate segment, never the route's initial bounds:
// a later detour can still encounter any obstacle in the complete inventory.
// Keep epsilon-near bounds for the existing exact predicates to decide.
function segmentBlocked(start, end, obstacles) {
  const minX = Math.min(start[0], end[0]);
  const maxX = Math.max(start[0], end[0]);
  const minY = Math.min(start[1], end[1]);
  const maxY = Math.max(start[1], end[1]);
  const probe = { start, end };
  for (let i = 0; i < obstacles.length; i += 1) {
    const rect = obstacles[i];
    if (maxX < rect.minX - 0.0001
      || minX > rect.maxX + 0.0001
      || maxY < rect.minY - 0.0001
      || minY > rect.maxY + 0.0001) continue;
    if (segmentIntersectsRect(probe, rect)) return true;
  }
  return false;
}

function segmentConflictsWithAvoided(start, end, avoidedSegments, minimumOverlapPx, allowCrossings) {
  const minX = Math.min(start[0], end[0]);
  const maxX = Math.max(start[0], end[0]);
  const minY = Math.min(start[1], end[1]);
  const maxY = Math.max(start[1], end[1]);
  for (let i = 0; i < avoidedSegments.length; i += 1) {
    const segment = avoidedSegments[i];
    // A zero overlap threshold also rejects disjoint segments (0 >= 0).
    if (minimumOverlapPx > 0 && (maxX < segment.minX - 0.0001
      || minX > segment.maxX + 0.0001
      || maxY < segment.minY - 0.0001
      || minY > segment.maxY + 0.0001)) continue;
    if ((!allowCrossings && (properSegmentIntersection(start, end, segment.start, segment.end)
      || orthogonalTouchOnAvoidedInterior(start, end, segment.start, segment.end)))
      || collinearOverlap(start, end, segment.start, segment.end) >= minimumOverlapPx) return true;
  }
  return false;
}

function orthogonalTouchOnAvoidedInterior(start, end, avoidedStart, avoidedEnd) {
  const epsilon = 0.0001;
  const candidateHorizontal = Math.abs(start[1] - end[1]) <= epsilon;
  const candidateVertical = Math.abs(start[0] - end[0]) <= epsilon;
  const avoidedHorizontal = Math.abs(avoidedStart[1] - avoidedEnd[1]) <= epsilon;
  const avoidedVertical = Math.abs(avoidedStart[0] - avoidedEnd[0]) <= epsilon;
  if (candidateHorizontal && avoidedVertical) {
    const x = avoidedStart[0];
    const y = start[1];
    return x >= Math.min(start[0], end[0]) - epsilon
      && x <= Math.max(start[0], end[0]) + epsilon
      && y > Math.min(avoidedStart[1], avoidedEnd[1]) + epsilon
      && y < Math.max(avoidedStart[1], avoidedEnd[1]) - epsilon;
  }
  if (candidateVertical && avoidedHorizontal) {
    const x = start[0];
    const y = avoidedStart[1];
    return y >= Math.min(start[1], end[1]) - epsilon
      && y <= Math.max(start[1], end[1]) + epsilon
      && x > Math.min(avoidedStart[0], avoidedEnd[0]) + epsilon
      && x < Math.max(avoidedStart[0], avoidedEnd[0]) - epsilon;
  }
  return false;
}

function pointOnAvoidedInteriorXY(px, py, avoidedSegments) {
  const epsilon = 0.0001;
  for (let i = 0; i < avoidedSegments.length; i += 1) {
    const { start, end } = avoidedSegments[i];
    const cross = (end[0] - start[0]) * (py - start[1])
      - (end[1] - start[1]) * (px - start[0]);
    if (Math.abs(cross) > epsilon) continue;
    const dot = (px - start[0]) * (px - end[0])
      + (py - start[1]) * (py - end[1]);
    if (dot < -epsilon) return true;
  }
  return false;
}

function writeGridMetrics(metrics, patch) {
  if (!metrics || typeof metrics !== 'object') return;
  Object.assign(metrics, patch);
}

export function shortestOrthogonalGridRoute({
  start,
  end,
  points,
  obstacles,
  fromSide,
  toSide,
  clearance,
  maximumObstacleCount,
  endpointStubPx = clearance + 2,
  maximumGridNodes = Infinity,
  avoidedSegments = [],
  allowAvoidedCrossings = false,
  minimumAvoidedOverlapPx = 8,
  routeSeparationPx = 8,
  minimumSegmentPx = 8,
  borderSegments = [],
  bendPenaltyPx = 0,
  accept = () => true,
  metrics,
}) {
  writeGridMetrics(metrics, {
    status: 'initializing',
    maximumGridNodes,
    obstacleCount: 0,
    avoidedSegmentCount: 0,
    coordinateCount: 0,
    candidateNodeCount: 0,
    usableNodeCount: 0,
    graphEdgeCount: 0,
    visitedNodeCount: 0,
    attemptCount: 0,
  });
  if (!OUTWARD[fromSide] || !OUTWARD[toSide]) {
    writeGridMetrics(metrics, { status: 'unsupported-endpoint-side' });
    return null;
  }
  const startStub = moveOutward(start, fromSide, endpointStubPx);
  const endStub = moveOutward(end, toSide, endpointStubPx);
  // The graph may legally leave the initial endpoint bounds to find a clear
  // corridor. Keep every bounded obstacle and occupied relationship visible
  // to that search; filtering them against the initial box lets a detour walk
  // straight through geometry that only becomes relevant after it leaves the
  // box. The explicit obstacle/node budgets below keep this deterministic.
  const expanded = [...obstacles]
    .filter((rect) => rect && isFinitePoint(rect.x, rect.y, rect.width, rect.height))
    .map((rect) => expandedRect(rect, clearance));
  const relevantAvoidedSegments = [];
  for (const segment of avoidedSegments) {
    if (!segment?.start || !segment?.end) continue;
    relevantAvoidedSegments.push({
      start: segment.start,
      end: segment.end,
      minX: Math.min(segment.start[0], segment.end[0]),
      maxX: Math.max(segment.start[0], segment.end[0]),
      minY: Math.min(segment.start[1], segment.end[1]),
      maxY: Math.max(segment.start[1], segment.end[1]),
    });
  }
  // Frame borders may be crossed perpendicularly but never borrowed as a
  // corridor: the composition gate rejects any collinear run along them.
  const relevantBorderSegments = [...borderSegments]
    .filter((segment) => segment?.start && segment?.end);
  writeGridMetrics(metrics, {
    obstacleCount: expanded.length,
    avoidedSegmentCount: relevantAvoidedSegments.length,
  });
  if (expanded.length > maximumObstacleCount) {
    writeGridMetrics(metrics, { status: 'obstacle-budget-exceeded' });
    return null;
  }

  const xs = new Set([startStub[0], endStub[0], ...points.map(([x]) => x)]);
  const ys = new Set([startStub[1], endStub[1], ...points.map(([, y]) => y)]);
  for (const rect of expanded) {
    xs.add(rect.x - 1);
    xs.add(rect.x + rect.width + 1);
    ys.add(rect.y - 1);
    ys.add(rect.y + rect.height + 1);
  }
  for (const segment of relevantAvoidedSegments) {
    const [segmentStart, segmentEnd] = [segment.start, segment.end];
    xs.add(segmentStart[0]);
    xs.add(segmentEnd[0]);
    ys.add(segmentStart[1]);
    ys.add(segmentEnd[1]);
    if (Math.abs(segmentStart[0] - segmentEnd[0]) <= 0.0001) {
      xs.add(segmentStart[0] - routeSeparationPx);
      xs.add(segmentStart[0] + routeSeparationPx);
    }
    if (Math.abs(segmentStart[1] - segmentEnd[1]) <= 0.0001) {
      ys.add(segmentStart[1] - routeSeparationPx);
      ys.add(segmentStart[1] + routeSeparationPx);
    }
  }
  function addBorderCoordinates(distance) {
    for (const segment of relevantBorderSegments) {
      if (Math.abs(segment.start[0] - segment.end[0]) <= 0.0001) {
        xs.add(segment.start[0] - distance);
        xs.add(segment.start[0] + distance);
      }
      if (Math.abs(segment.start[1] - segment.end[1]) <= 0.0001) {
        ys.add(segment.start[1] - distance);
        ys.add(segment.start[1] + distance);
      }
    }
  }
  addBorderCoordinates(routeSeparationPx);
  // Grid lines closer than a readable segment would let the search emit a
  // micro jog between two obstacle edges; keep the endpoint stubs and coalesce
  // the rest so every turn the route can take is at least one segment long.
  const matchesKeep = (value, keepA, keepB) => value === keepA || value === keepB
    || (Number.isNaN(value) && (Number.isNaN(keepA) || Number.isNaN(keepB)));
  const coalesce = (values, keepA, keepB, fillGaps) => {
    const sorted = values.sort((a, b) => a - b);
    if (!fillGaps) return sorted.filter((value, index) => (
      index === 0 || matchesKeep(value, keepA, keepB) || value - sorted[index - 1] >= minimumSegmentPx
    ));
    // A dense chain of discarded coordinates can erase a usable corridor.
    // Compare with the last retained line while reserving readable spacing
    // around the endpoint lines that must be kept.
    const retained = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const value = sorted[i];
      if (matchesKeep(value, keepA, keepB)
        || ((!retained.length || value - retained[retained.length - 1] >= minimumSegmentPx)
          && Math.abs(value - keepA) >= minimumSegmentPx
          && Math.abs(value - keepB) >= minimumSegmentPx)) {
        retained.push(value);
      }
    }
    return retained;
  };
  // Keep accepted routes stable. A failed or caller-rejected search can use
  // the denser coordinate set, within the same original node budget.
  let remainingGridNodes = maximumGridNodes;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Refresh cached bounds on retry in case an accept callback mutated points.
    if (attempt > 0) {
      for (let i = 0; i < relevantAvoidedSegments.length; i += 1) {
        const segment = relevantAvoidedSegments[i];
        segment.minX = Math.min(segment.start[0], segment.end[0]);
        segment.maxX = Math.max(segment.start[0], segment.end[0]);
        segment.minY = Math.min(segment.start[1], segment.end[1]);
        segment.maxY = Math.max(segment.start[1], segment.end[1]);
      }
    }
    // A pinned endpoint stub may land on a frame border. Nearby candidates
    // closer than the minimum segment disappear during coalescing. Recovery
    // adds a full-segment corridor without changing the attempt or node budget.
    if (attempt > 0 && routeSeparationPx < minimumSegmentPx) addBorderCoordinates(minimumSegmentPx);
    const orderedX = coalesce([...xs], startStub[0], endStub[0], attempt > 0);
    const orderedY = coalesce([...ys], startStub[1], endStub[1], attempt > 0);
    const candidateNodeCount = orderedX.length * orderedY.length;
    writeGridMetrics(metrics, {
      coordinateCount: (metrics?.coordinateCount || 0) + orderedX.length + orderedY.length,
      candidateNodeCount: (metrics?.candidateNodeCount || 0) + candidateNodeCount,
      attemptCount: attempt + 1,
    });
    if (candidateNodeCount > remainingGridNodes) {
      writeGridMetrics(metrics, { status: 'node-budget-exceeded' });
      return null;
    }
    remainingGridNodes -= candidateNodeCount;
    const yCount = orderedY.length;
    const nodeCount = candidateNodeCount;
    const usable = new Uint8Array(nodeCount);
    const nodeX = new Float64Array(nodeCount);
    const nodeY = new Float64Array(nodeCount);
    let usableNodeCount = 0;
    for (let xi = 0; xi < orderedX.length; xi += 1) {
      const x = orderedX[xi];
      for (let yi = 0; yi < yCount; yi += 1) {
        const y = orderedY[yi];
        if (!pointBlockedXY(x, y, expanded)
            && (allowAvoidedCrossings || !pointOnAvoidedInteriorXY(x, y, relevantAvoidedSegments))) {
          const nodeId = xi * yCount + yi;
          usable[nodeId] = 1;
          nodeX[nodeId] = x;
          nodeY[nodeId] = y;
          usableNodeCount += 1;
        }
      }
    }
    writeGridMetrics(metrics, { usableNodeCount: (metrics?.usableNodeCount || 0) + usableNodeCount });
    const nodeIdAt = (point) => orderedX.indexOf(point[0]) * yCount + orderedY.indexOf(point[1]);
    const sourceNode = nodeIdAt(startStub);
    const targetNode = nodeIdAt(endStub);
    if (!usable[sourceNode] || !usable[targetNode]) {
      writeGridMetrics(metrics, { status: 'endpoint-blocked' });
      return null;
    }

    // Each node has at most one outgoing edge per direction. Horizontal lines
    // are connected first, preserving the historical adjacency and heap order.
    const adjacencyEdge = new Int32Array(nodeCount * 4).fill(-1);
    const adjacencyCounts = new Uint8Array(nodeCount);
    const neighbor = new Int32Array(nodeCount * 4);
    const weight = new Float64Array(nodeCount * 4);
    let graphEdgeCount = 0;
    const connectLine = (line, direction) => {
      if (line.length < 2) return;
      const coordIndex = direction < 2 ? 1 : 0;
      const coordinate = direction < 2 ? nodeY[line[0]] : nodeX[line[0]];
      const spansCoord = (a, b) => !(coordinate < Math.min(a, b) - 0.0001
        || coordinate > Math.max(a, b) + 0.0001);
      const lineObstacles = expanded.filter(rect => coordIndex === 1
        ? spansCoord(rect.y, rect.y + rect.height)
        : spansCoord(rect.x, rect.x + rect.width));
      // A nonpositive overlap threshold still rejects disjoint segments.
      const lineAvoided = minimumAvoidedOverlapPx > 0
        ? relevantAvoidedSegments.filter(seg => spansCoord(seg.start[coordIndex], seg.end[coordIndex]))
        : relevantAvoidedSegments;
      const lineBorders = relevantBorderSegments.filter(seg => spansCoord(seg.start[coordIndex], seg.end[coordIndex]));
      const left = [0, 0];
      const right = [0, 0];
      for (let index = 0; index < line.length - 1; index += 1) {
        const leftId = line[index];
        const rightId = line[index + 1];
        left[0] = nodeX[leftId];
        left[1] = nodeY[leftId];
        right[0] = nodeX[rightId];
        right[1] = nodeY[rightId];
        if (segmentBlocked(left, right, lineObstacles)) continue;
        if (segmentConflictsWithAvoided(
          left,
          right,
          lineAvoided,
          minimumAvoidedOverlapPx,
          allowAvoidedCrossings,
        )) continue;
        if (lineBorders.some((segment) => (
          collinearOverlap(left, right, segment.start, segment.end) > 0.0001
        ))) continue;
        const distance = Math.abs(right[0] - left[0]) + Math.abs(right[1] - left[1]);
        const leftEdge = leftId * 4 + adjacencyCounts[leftId]++;
        adjacencyEdge[leftId * 4 + direction] = leftEdge;
        neighbor[leftEdge] = rightId;
        weight[leftEdge] = distance;
        const rightEdge = rightId * 4 + adjacencyCounts[rightId]++;
        adjacencyEdge[rightId * 4 + (direction ^ 1)] = rightEdge;
        neighbor[rightEdge] = leftId;
        weight[rightEdge] = distance;
        graphEdgeCount += 1;
      }
    };
    for (let yi = 0; yi < yCount; yi += 1) {
      const line = [];
      for (let xi = 0; xi < orderedX.length; xi += 1) {
        const nodeId = xi * yCount + yi;
        if (usable[nodeId]) line.push(nodeId);
      }
      connectLine(line, 0);
    }
    for (let xi = 0; xi < orderedX.length; xi += 1) {
      const line = [];
      for (let yi = 0; yi < yCount; yi += 1) {
        const nodeId = xi * yCount + yi;
        if (usable[nodeId]) line.push(nodeId);
      }
      connectLine(line, 2);
    }
    writeGridMetrics(metrics, { graphEdgeCount: (metrics?.graphEdgeCount || 0) + graphEdgeCount });

    // The search state carries the incoming direction so a turn can cost extra
    // and a reversal is never taken: the pure shortest path hugs every obstacle
    // corner with a staircase of short jogs, while a bend-penalised one takes
    // the same corridor in a few long strokes. The first stub already leaves
    // the endpoint along its side and the last one arrives along the end side.
    const opposite = [1, 0, 3, 2];
    const directionOf = (side) => side === 'right' ? 0 : side === 'left' ? 1 : side === 'bottom' ? 2 : 3;
    const sourceAxis = directionOf(fromSide);
    const targetAxis = opposite[directionOf(toSide)];
    const sourceState = sourceNode * 4 + sourceAxis;
    const distances = new Float64Array(nodeCount * 4).fill(Infinity);
    const previous = new Int32Array(nodeCount * 4).fill(-1);
    distances[sourceState] = 0;
    const queue = new MinHeap();
    queue.push(sourceState, 0);
    let visitedNodeCount = 0;
    let targetState = -1;
    let targetDistance = Infinity;
    while (queue.keys.length) {
      const current = queue.pop();
      const currentDistance = queue.distance;
      if (currentDistance !== distances[current]) continue;
      visitedNodeCount += 1;
      const currentNode = Math.floor(current / 4);
      const currentAxis = current - currentNode * 4;
      if (currentNode === targetNode) {
        // The end stub is outside the graph: never reverse back onto it.
        if (currentAxis === opposite[targetAxis]) continue;
        // Arriving on the wrong axis costs one final turn onto the end stub.
        const arrival = currentDistance + (currentAxis === targetAxis ? 0 : bendPenaltyPx);
        if (targetState === -1 || arrival < targetDistance) {
          targetState = current;
          targetDistance = arrival;
        }
        if (currentAxis === targetAxis || bendPenaltyPx === 0) break;
        continue;
      }
      if (targetState !== -1 && currentDistance >= targetDistance) break;
      const base = currentNode * 4;
      const oppAxis = opposite[currentAxis];
      for (let di = 0; di < 4; di += 1) {
        const direction = ADJACENCY_ORDER[di];
        if (direction === oppAxis) continue;
        const edge = adjacencyEdge[base + direction];
        if (edge === -1) continue;
        const candidate = currentDistance + weight[edge] + (direction === currentAxis ? 0 : bendPenaltyPx);
        const neighborNode = neighbor[edge];
        const neighborState = neighborNode * 4 + direction;
        if (candidate >= distances[neighborState]) continue;
        distances[neighborState] = candidate;
        previous[neighborState] = current;
        queue.push(neighborState, candidate);
      }
    }
    writeGridMetrics(metrics, { visitedNodeCount: (metrics?.visitedNodeCount || 0) + visitedNodeCount });
    if (targetState === -1) {
      writeGridMetrics(metrics, { status: 'no-route' });
      continue;
    }
    const reversed = [];
    for (let state = targetState; state !== -1; state = previous[state]) {
      reversed.push([nodeX[Math.floor(state / 4)], nodeY[Math.floor(state / 4)]]);
      if (state === sourceState) break;
    }
    if (reversed.length === 0 || reversed.at(-1)[0] !== startStub[0] || reversed.at(-1)[1] !== startStub[1]) {
      writeGridMetrics(metrics, { status: 'broken-predecessor-chain' });
      return null;
    }
    const shortestPoints = normalizeRoutePoints([start, ...reversed.reverse(), end]);
    if (!accept(shortestPoints)) {
      writeGridMetrics(metrics, { status: 'rejected' });
      continue;
    }
    writeGridMetrics(metrics, { status: 'routed' });
    return {
      points: shortestPoints,
      length: orthogonalLength(shortestPoints),
      obstacleCount: expanded.length,
    };
  }
  return null;
}

function collinearOverlap(leftStart, leftEnd, rightStart, rightEnd) {
  if (leftStart[0] === leftEnd[0] && rightStart[0] === rightEnd[0]
      && leftStart[0] === rightStart[0]) {
    return Math.max(0, Math.min(Math.max(leftStart[1], leftEnd[1]), Math.max(rightStart[1], rightEnd[1]))
      - Math.max(Math.min(leftStart[1], leftEnd[1]), Math.min(rightStart[1], rightEnd[1])));
  }
  if (leftStart[1] === leftEnd[1] && rightStart[1] === rightEnd[1]
      && leftStart[1] === rightStart[1]) {
    return Math.max(0, Math.min(Math.max(leftStart[0], leftEnd[0]), Math.max(rightStart[0], rightEnd[0]))
      - Math.max(Math.min(leftStart[0], leftEnd[0]), Math.min(rightStart[0], rightEnd[0])));
  }
  return 0;
}

function segmentOutsideContent(start, end, contentBounds) {
  if (!contentBounds) return false;
  const midpoint = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  return midpoint[0] < contentBounds.left || midpoint[0] > contentBounds.right
    || midpoint[1] < contentBounds.top || midpoint[1] > contentBounds.bottom;
}

function sharesOuterCorridor({ relation, relations, pathFor, points, contentBounds, minimumOverlap }) {
  for (const other of asArray(relations)) {
    if (!other || other === relation) continue;
    const related = relation.from === other.from || relation.from === other.to
      || relation.to === other.from || relation.to === other.to;
    if (!related) continue;
    const otherPoints = normalizeRoutePoints(pathFor(other)?.points || []);
    for (let left = 0; left < points.length - 1; left += 1) {
      if (!segmentOutsideContent(points[left], points[left + 1], contentBounds)) continue;
      for (let right = 0; right < otherPoints.length - 1; right += 1) {
        if (collinearOverlap(points[left], points[left + 1], otherPoints[right], otherPoints[right + 1]) >= minimumOverlap) {
          return true;
        }
      }
    }
  }
  return false;
}

function relationshipSubject(diagramType, relationCollection, relationIndex, relation) {
  return {
    diagramType,
    collection: relationCollection,
    index: relationIndex,
    ...(relation.id ? { id: relation.id } : {}),
    from: relation.from,
    to: relation.to,
  };
}

/**
 * Reject conspicuous authored detours without penalizing routes whose length is
 * explained by opaque-node avoidance or a related shared outer corridor.
 */
export function cleanRouteDetourProblems({
  relations,
  obstacles,
  contentRects = obstacles,
  endpointIds,
  pathFor,
  fromSideFor,
  toSideFor,
  diagramType,
  relationCollection,
  profile,
  thresholds = {},
}) {
  if (profile !== 'showcase') return [];
  const policy = { ...DEFAULTS, ...thresholds };
  const obstacleList = [...obstacles];
  const contentBounds = boundsForRects(contentRects);
  const problems = [];
  for (const [relationIndex, relation] of asArray(relations).entries()) {
    if (!relation || !endpointIds?.has(relation.from) || !endpointIds?.has(relation.to)) continue;
    if (!Array.isArray(relation.via) || relation.via.length === 0) continue;
    const points = normalizeRoutePoints(pathFor(relation)?.points || []);
    if (points.length < 3 || !points.every((point) => Array.isArray(point) && isFinitePoint(...point))) continue;
    const actualLength = orthogonalLength(points);
    if (!Number.isFinite(actualLength)) continue;
    const start = points[0];
    const end = points.at(-1);
    const manhattan = Math.abs(end[0] - start[0]) + Math.abs(end[1] - start[1]);
    if (actualLength < manhattan * policy.minimumDetourRatio
        || actualLength - manhattan < policy.minimumExcessLengthPx) continue;
    const routeBounds = boundsForPoints(points);
    const excursion = outsideExcursion(routeBounds, contentBounds);
    const emptyClearance = emptyControlPointClearance(points, obstacleList);
    if (Math.max(excursion?.maximum || 0, emptyClearance?.maximum || 0)
        < policy.minimumEmptyExcursionPx) continue;
    if (sharesOuterCorridor({
      relation,
      relations,
      pathFor,
      points,
      contentBounds,
      minimumOverlap: policy.sharedCorridorMinimumPx,
    })) continue;

    const fromSide = fromSideFor?.(relation) || inferredSide(points, 'source');
    const toSide = toSideFor?.(relation) || inferredSide(points, 'target');
    const shortest = shortestOrthogonalGridRoute({
      start,
      end,
      points,
      obstacles: obstacleList,
      fromSide,
      toSide,
      clearance: policy.clearance,
      maximumObstacleCount: policy.maximumObstacleCount,
    });
    if (!shortest || !Number.isFinite(shortest.length) || shortest.length <= 0) continue;
    const detourRatio = actualLength / shortest.length;
    const excessLength = actualLength - shortest.length;
    if (detourRatio < policy.minimumDetourRatio || excessLength < policy.minimumExcessLengthPx) continue;

    const relationId = relation.id ? ` id "${relation.id}"` : '';
    const message = `[composition/excessive-route-detour] ${diagramType} ${relationCollection}[${relationIndex}]${relationId} "${relation.from}" -> "${relation.to}" travels ${Math.round(actualLength)}px, ${rounded(detourRatio)}x the ${Math.round(shortest.length)}px shortest obstacle-clearing orthogonal route, and reaches ${Math.round(excursion.maximum)}px beyond the content bounds — remove the distant via corridor or move it close to the connected content.`;
    const supportedFix = 'remove the distant via points and retry automatic routing, or keep the endpoint sides and move the via corridor near the connected nodes while preserving labels and direction';
    recordDiagnostic({
      code: 'composition/excessive-route-detour',
      severity: 'error',
      message,
      subject: relationshipSubject(diagramType, relationCollection, relationIndex, relation),
      evidence: {
        points,
        actualLengthPx: rounded(actualLength),
        shortestLegalPoints: shortest.points,
        shortestLegalLengthPx: rounded(shortest.length),
        detourRatio: rounded(detourRatio),
        excessLengthPx: rounded(excessLength),
        routeBounds,
        contentBounds,
        emptyExcursionPx: excursion,
        emptyControlPointClearancePx: emptyClearance,
        obstacleCount: shortest.obstacleCount,
        thresholds: {
          minimumDetourRatio: policy.minimumDetourRatio,
          minimumExcessLengthPx: policy.minimumExcessLengthPx,
          minimumEmptyExcursionPx: policy.minimumEmptyExcursionPx,
        },
      },
      supportedFixes: [supportedFix],
    });
    problems.push(message);
  }
  return problems;
}
