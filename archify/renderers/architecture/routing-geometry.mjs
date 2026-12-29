import { NUMERIC_CLEARANCE_PX, polylineSegments, segmentRectClearanceWithin, segmentsContinueForward } from '../shared/geometry.mjs';
import { edgeCaptionBox as connectionLabelBoxAt } from '../shared/wrapped-lines.mjs';

export function withCoordinate(point, axis, value) {
  return axis ? [point[0], value] : [value, point[1]];
}

export function routeLabelDistance(points, rect, limit) {
  let distance = Infinity;
  for (let index = 1; index < points.length; index += 1) {
    distance = Math.min(distance, segmentRectClearanceWithin({ start: points[index - 1], end: points[index] }, rect, Math.min(limit, distance)));
  }
  return distance;
}

export function labelFollowsRoute(rect, points, others) {
  const distance = routeLabelDistance(points, rect, 20);
  return distance <= 20 && others.every(other => routeLabelDistance(other.points, rect, distance) > distance);
}

export { connectionLabelBoxAt };

export function horizontalLabelClearance(conn) {
  return conn.label ? connectionLabelBoxAt(conn, [0, 0]).width + 28 : 0;
}

export function parallelFrameRunLength(points, borders, clearance = 8) {
  let total = 0;
  for (const { overlap } of parallelSegmentRuns(points, borders, clearance)) {
    if (overlap >= 24) total += overlap;
  }
  return total;
}

export const LABEL_CLEARANCE = 4;
export const SIDE_ORDER = ['right', 'bottom', 'left', 'top'];
export const READABLE_PORT_GAP = 22;
export const MIN_PARALLEL_DEPARTURE = 48;
export const READABLE_FRAME_GAP = 12;
export const OUTLINE_RUN_GAP = 24;
export const OUTLINE_RUN_LENGTH = 12;
export const BYPASS_CLEARANCE = 16;
export const AUTOMATIC_PORT_CORNER_GUTTER = 16;

export function clearsBypass(boxes, { from, to }, points) {
  for (const box of boxes.values()) {
    if (box.id !== from && box.id !== to && routeLabelDistance(points, box, BYPASS_CLEARANCE) < BYPASS_CLEARANCE) return false;
  }
  return true;
}

export function portLaneLimits(box, axis) {
  const [start, size] = axis ? [box.y, box.height] : [box.x, box.width];
  const inset = Math.min(AUTOMATIC_PORT_CORNER_GUTTER, size / 2);
  return [start + inset, start + size - inset];
}

export function facingSides(from, to) {
  if (from.x + from.width <= to.x) return { fromSide: 'right', toSide: 'left', axis: 1 };
  if (to.x + to.width <= from.x) return { fromSide: 'left', toSide: 'right', axis: 1 };
  if (from.y + from.height <= to.y) return { fromSide: 'bottom', toSide: 'top', axis: 0 };
  if (to.y + to.height <= from.y) return { fromSide: 'top', toSide: 'bottom', axis: 0 };
  return null;
}

export function facingPortCorridor(from, to) {
  const facing = facingSides(from, to);
  if (!facing) return null;
  const { axis } = facing;
  const [fromLow, fromHigh] = portLaneLimits(from, axis);
  const [toLow, toHigh] = portLaneLimits(to, axis);
  return { ...facing, low: Math.max(fromLow, toLow), high: Math.min(fromHigh, toHigh),
    offset: (fromLow + fromHigh - toLow - toHigh) / 2 };
}

export function reciprocalPair(left, right) {
  return left.from === right.to && left.to === right.from;
}

export function routeStrokeWidth(relation) {
  return relation.width || (relation.variant === 'emphasis' ? 1.8 : 1.5);
}

export function pinnedLabelClearance(conn) {
  return 4 + routeStrokeWidth(conn) / 2;
}

export function* pinnedLabelLaneObstacles(conn, points, pins) {
  const clearance = pinnedLabelClearance(conn);
  for (const [index, start] of points.slice(0, -1).entries()) {
    const end = points[index + 1];
    const axis = start[0] === end[0] ? 0 : 1;
    if (start[axis] !== end[axis]) continue;
    for (const pin of pins) {
      if (segmentRectClearanceWithin({ start, end }, pin, clearance) >= clearance) continue;
      const [low, high] = axis === 0 ? [pin.x, pin.x + pin.width] : [pin.y, pin.y + pin.height];
      yield { index, axis, low, high, clearance };
    }
  }
}

function* parallelSegmentRuns(points, peerSegments, gap) {
  for (let index = 0; index + 1 < points.length; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const axis = start[1] === end[1] ? 0 : 1;
    const across = 1 - axis;
    if (start[across] !== end[across]) continue;
    for (const peer of peerSegments) {
      const { start: peerStart, end: peerEnd } = peer;
      const separation = start[across] - peerStart[across];
      if (peerStart[across] !== peerEnd[across] || Math.abs(separation) >= gap) continue;
      const overlap = Math.min(Math.max(start[axis], end[axis]), Math.max(peerStart[axis], peerEnd[axis]))
        - Math.max(Math.min(start[axis], end[axis]), Math.min(peerStart[axis], peerEnd[axis]));
      if (overlap > NUMERIC_CLEARANCE_PX) yield { index, across, separation, overlap, peer };
    }
  }
}

// The drawing may split a straight run across authored waypoints. Join only
// forward continuations, keeping the original segment indices for the ports.
export function* parallelOutlineRuns({ segments }, points, outlines, gap, minOverlap) {
  const reach = gap + NUMERIC_CLEARANCE_PX;
  for (let i = 0; i < segments.length; i++) {
    const first = segments[i];
    if (first.control) continue;
    let last = first;
    while (i + 1 < segments.length && !segments[i + 1].control
        && segmentsContinueForward(first.start, last.end, segments[i + 1].start, segments[i + 1].end)) {
      last = segments[++i];
    }
    const [x1, y1] = first.start, [x2, y2] = last.end;
    if (x1 !== x2 && y1 !== y2) continue;
    const nearby = outlines.query({
      minX: Math.min(x1, x2) - reach, maxX: Math.max(x1, x2) + reach,
      minY: Math.min(y1, y2) - reach, maxY: Math.max(y1, y2) + reach,
    });
    const runs = parallelSegmentRuns([first.start, last.end], nearby, reach);
    for (const { peer, across, separation, overlap } of runs) {
      if (Math.abs(separation) <= NUMERIC_CLEARANCE_PX || overlap <= minOverlap + NUMERIC_CLEARANCE_PX) continue;
      // Report the first original leg with positive overlap in the direction of travel.
      const axis = 1 - across;
      const direction = Math.sign(last.end[axis] - first.start[axis]);
      const entry = Math.min(direction * peer.start[axis], direction * peer.end[axis]);
      let segmentIndex = first.sourceSegment;
      while (segmentIndex < last.sourceSegment && direction * points[segmentIndex + 1][axis] <= entry) segmentIndex++;
      yield {
        peer, separation, overlap, segmentIndex,
        departure: first.sourceSegment === 0, arrival: last.sourceSegment === points.length - 2,
      };
    }
  }
}

// Route coordinates are finite after normalization, so equal numbers produce
// the same hash and string-key deduplication can compare values directly.
export function routePointHash(points) {
  let hash = points.length;
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    hash = (Math.imul(hash ^ (point[0] * 8191 | 0), 0x9e3779b1)
      + Math.imul((point[1] * 8191 | 0) + i, 0x85ebca6b)) | 0;
  }
  return hash;
}

export function sameRoutePoints(left, right) {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i][0] !== right[i][0] || left[i][1] !== right[i][1]) return false;
  }
  return true;
}

// Add a route to a Map-backed set of point sequences; false means duplicate.
export function addRoutePoints(seen, points) {
  const hash = routePointHash(points);
  const bucket = seen.get(hash);
  if (bucket === undefined) {
    seen.set(hash, points);
    return true;
  }
  if (Array.isArray(bucket[0]?.[0])) {
    for (let i = 0; i < bucket.length; i += 1) {
      if (sameRoutePoints(bucket[i], points)) return false;
    }
    bucket.push(points);
    return true;
  }
  if (sameRoutePoints(bucket, points)) return false;
  seen.set(hash, [bucket, points]);
  return true;
}

export function* closeParallelRuns(points, otherPoints, gap) {
  const maxSeparation = gap - NUMERIC_CLEARANCE_PX;
  for (let index = 0; index + 1 < points.length; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const axis = start[1] === end[1] ? 0 : 1;
    const across = 1 - axis;
    if (start[across] !== end[across]) continue;
    for (let peerIndex = 0; peerIndex + 1 < otherPoints.length; peerIndex += 1) {
      const peerStart = otherPoints[peerIndex];
      const peerEnd = otherPoints[peerIndex + 1];
      const separation = start[across] - peerStart[across];
      if (peerStart[across] !== peerEnd[across] || Math.abs(separation) >= maxSeparation) continue;
      const overlap = Math.min(Math.max(start[axis], end[axis]), Math.max(peerStart[axis], peerEnd[axis]))
        - Math.max(Math.min(start[axis], end[axis]), Math.min(peerStart[axis], peerEnd[axis]));
      if (overlap > NUMERIC_CLEARANCE_PX) {
        yield { index, across, separation, overlap, peer: { start: peerStart, end: peerEnd }, gap };
      }
    }
  }
}

export function parallelGap(left, right) {
  const arrowheadWidth = 3.5 * (routeStrokeWidth(left) + routeStrokeWidth(right));
  return Math.max(reciprocalPair(left, right) ? 28 : 18, arrowheadWidth + 4);
}

export function parallelRunMeasures(routes) {
  let length = 0;
  let debt = 0;
  for (const [index, { relation, points }] of routes.entries()) {
    for (let peer = index + 1; peer < routes.length; peer += 1) {
      const other = routes[peer];
      for (const run of closeParallelRuns(points, other.points, parallelGap(relation, other.relation))) {
        length += run.overlap;
        debt += run.overlap * (1 - Math.abs(run.separation) / run.gap);
      }
    }
  }
  return { length, debt };
}

export function* closeReciprocalLanes(points, otherPoints) {
  for (const run of parallelSegmentRuns(points, polylineSegments(otherPoints), READABLE_PORT_GAP)) {
    if (run.overlap >= 32) yield run;
  }
}

export function relationshipsShareEndpoint(left, right) {
  return left.from === right.from
    || left.from === right.to
    || left.to === right.from
    || left.to === right.to;
}

const OUTWARD_SIDE_VECTOR = {
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1],
};

export function outwardStub(point, side, distance = 24) {
  const [dx, dy] = OUTWARD_SIDE_VECTOR[side] || [0, 0];
  return [point[0] + dx * distance, point[1] + dy * distance];
}

export function hasAuthoredRouteGeometry(conn) {
  return Boolean(
    conn?.via
    || (conn?.route && conn.route !== 'auto')
    || conn?.channelX !== undefined
    || conn?.channelY !== undefined
  );
}

export function routeLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.abs(points[i][0] - points[i - 1][0]);
    total += Math.abs(points[i][1] - points[i - 1][1]);
  }
  return total;
}
