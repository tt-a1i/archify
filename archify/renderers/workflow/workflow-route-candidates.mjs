import { edgeCaptionBox } from '../shared/wrapped-lines.mjs';
import {
  anchor, asArray, collectAmbiguousCorridors, collectBorderRuns, frameBorderSegments, hasAuthoredLabelPlacement, isFinitePoint,
  reversedEntryOverlaps, sameReversedEntrySpan,
  joinRoutePoints, labelPoint, normalizeRoutePoints, polylineBendContacts, rectsOverlap,
  routeHonorsEndpointSides, segmentIntersectsRect, segmentRectClearance,
} from '../shared/geometry.mjs';
import {
  EDGE_LABEL_ASCENT, EDGE_LABEL_HEIGHT, HARD_ROUTE_RHYTHM, INLINE_LABEL_INSET, LANE_LABEL_GAP,
  LEGACY_COLUMN_CENTERS, OUTER_TRACK_INSET, SUBLABEL_CANVAS_LIMIT,
  WORKFLOW_CRAFT_EDGE_ASCENT, WORKFLOW_CRAFT_EDGE_HEIGHT,
  hardRouteSegmentMinimum, recoveryPortSpacing, workflowEdgeCaptionBox, workflowEdgeStrokeWidth, workflowLabelWidth, workflowLaneInset,
} from './workflow-layout.mjs';
import { preservesWorkflowAbsoluteGeometry } from './workflow-migration-geometry.mjs';
import { routeMatchesPresetFamily } from './workflow-pins.mjs';

const COST_MILLI_SCALE = 1000;
export const TRACK_PITCH_PX = 12;
const MAX_STACK_WRAP_TRACKS = 5; // Bound the search per port pair on dense stacks.

function* symmetricTrackOffsets(pitch, levels) {
  yield 0;
  for (let rank = 1; rank <= levels; rank++) {
    yield -rank * pitch;
    yield rank * pitch;
  }
}

const STACK_GAP_OFFSETS = [...symmetricTrackOffsets(TRACK_PITCH_PX, 1)];
// Both ordinary gap centers already have candidates.
const EXTRA_GAP_OFFSETS = [...symmetricTrackOffsets(TRACK_PITCH_PX, 2)].slice(1);

const READABLE_CANDIDATE_COST_PRIORITY = Object.freeze([
  'properCrossingCount',
  'unrelatedBendContactCount',
  'sharedCorridorPx',
  'reversedEndpointGapPx',
  'laterArrivalBlockCount',
  'exceptionOutlineDeficit',
  'laneEscapePx',
  'automaticForwardReversePx',
  'labelRouteClearanceDeficit',
  'parallelTrackDeficit',
  'interiorPreferred28Deficit',
  'excessiveVerticalTravelPx',
  'bendCount',
  'laneBorderDeficit',
  'stretchMilli',
  'canvasGrowthPx',
  'portDisplacementMilli',
  'legacyCoordinateDisplacement',
  'stableCandidateOrdinal',
]);

export function routeBounds(points) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const point of points) {
    if (point[0] < minX) minX = point[0];
    if (point[0] > maxX) maxX = point[0];
    if (point[1] < minY) minY = point[1];
    if (point[1] > maxY) maxY = point[1];
  }
  return { minX, minY, maxX, maxY };
}

export function rectToBounds(rect) {
  return { minX: rect.x, minY: rect.y, maxX: rect.x + rect.width, maxY: rect.y + rect.height };
}

function boundsOverlap(a, b, margin) {
  return a.minX <= b.maxX + margin && b.minX <= a.maxX + margin
    && a.minY <= b.maxY + margin && b.minY <= a.maxY + margin;
}

const OUTWARD_SIDE_VECTOR = Object.freeze({
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1],
});

function outwardStub(point, side, distance = HARD_ROUTE_RHYTHM.interior) {
  const [dx, dy] = OUTWARD_SIDE_VECTOR[side] || [0, 0];
  return [point[0] + dx * distance, point[1] + dy * distance];
}

function orthogonalRoute(points) {
  return points.every((point, index) => {
    if (!Array.isArray(point) || point.length !== 2 || !isFinitePoint(...point)) return false;
    if (index === 0) return true;
    const previous = points[index - 1];
    const dx = Math.abs(point[0] - previous[0]);
    const dy = Math.abs(point[1] - previous[1]);
    return (dx <= 0.0001) !== (dy <= 0.0001);
  });
}

export function corridorViaX(start, end, fromSide, toSide, x, stub = HARD_ROUTE_RHYTHM.interior) {
  const startStub = outwardStub(start, fromSide, stub);
  const endStub = outwardStub(end, toSide, stub);
  return [startStub, [x, startStub[1]], [x, endStub[1]], endStub];
}

export function properAxisCrossing(a, b, c, d) {
  const firstHorizontal = Math.abs(a[1] - b[1]) <= 0.0001;
  const secondHorizontal = Math.abs(c[1] - d[1]) <= 0.0001;
  if (firstHorizontal === secondHorizontal) return false;
  const horizontal = firstHorizontal ? [a, b] : [c, d];
  const vertical = firstHorizontal ? [c, d] : [a, b];
  const x = vertical[0][0];
  const y = horizontal[0][1];
  return x > Math.min(horizontal[0][0], horizontal[1][0]) + 0.0001
    && x < Math.max(horizontal[0][0], horizontal[1][0]) - 0.0001
    && y > Math.min(vertical[0][1], vertical[1][1]) + 0.0001
    && y < Math.max(vertical[0][1], vertical[1][1]) - 0.0001;
}

// Two interior shafts share a column gap regardless of their directions.
// The column retry also separates horizontal runs, keeping the existing stub rule.
function parallelDeficit(points, otherPoints, columnTracks, parallelTracks) {
  const left = normalizeRoutePoints(points);
  const right = normalizeRoutePoints(otherPoints);
  let worst = 0;
  for (let a = 1; a < left.length; a += 1) {
    for (let b = 1; b < right.length; b += 1) {
      const horizontal = Math.abs(left[a][1] - left[a - 1][1]) <= 0.0001
        && Math.abs(right[b][1] - right[b - 1][1]) <= 0.0001;
      const vertical = Math.abs(left[a][0] - left[a - 1][0]) <= 0.0001
        && Math.abs(right[b][0] - right[b - 1][0]) <= 0.0001;
      if (!horizontal && !vertical) continue;
      const axis = horizontal ? 0 : 1;
      const interiorRuns = (parallelTracks || (columnTracks && vertical))
        && a > 1 && a < left.length - 1 && b > 1 && b < right.length - 1;
      if (!interiorRuns && (left[a][axis] - left[a - 1][axis]) * (right[b][axis] - right[b - 1][axis]) >= 0) continue;
      const pitch = !interiorRuns ? HARD_ROUTE_RHYTHM.endpoint : parallelTracks ? TRACK_PITCH_PX : HARD_ROUTE_RHYTHM.interior;
      const gap = Math.abs(left[a][1 - axis] - right[b][1 - axis]);
      if (gap <= 0.0001 || gap >= pitch) continue;
      const overlap = Math.min(Math.max(left[a][axis], left[a - 1][axis]), Math.max(right[b][axis], right[b - 1][axis]))
        - Math.max(Math.min(left[a][axis], left[a - 1][axis]), Math.min(right[b][axis], right[b - 1][axis]));
      worst = Math.max(worst, Math.max(0, overlap - (interiorRuns ? 0 : 24)) * (pitch - gap));
    }
  }
  return worst;
}

export function compareCost(left, right) {
  for (const dimension of READABLE_CANDIDATE_COST_PRIORITY) {
    if ((left[dimension] || 0) !== (right[dimension] || 0)) {
      return (left[dimension] || 0) - (right[dimension] || 0);
    }
  }
  return 0;
}

export function createWorkflowRouteCandidates(scene, {
  obstacleGrid, pathCache, leftmostNodeEdge, rightmostNodeEdge, automaticPortClearance,
}) {
  const {
    layoutFeedback, workflow, sourceIndexes, layout, workflowLegendEntries, minimumCanvasWidth,
    autoHeight, laneHeight, laneTop, workflowLegendRects, nodes, workflowCompositionFrames,
    workflowSceneLabelObstacles, gapYBetween,
  } = scene;
  const laneRight = layout.laneX + layout.laneW;
  const outsideRight = laneRight + (layout.automaticSpacing || layoutFeedback.parallelTracks
    ? HARD_ROUTE_RHYTHM.interior : TRACK_PITCH_PX);
  const semantic = workflow.layout?.mode === 'auto';
  const finalJoin = layoutFeedback.joinProbe?.finalJoin;
  const branchTracks = layoutFeedback.joinProbe?.branchTracks;
  const bottomBypass = layoutFeedback.joinProbe?.bottomBypass;
  let innerReturnX = 0;
  for (const id of finalJoin?.blockers ?? []) {
    const card = nodes.get(id);
    innerReturnX = Math.max(innerReturnX, card.x + card.width + HARD_ROUTE_RHYTHM.interior);
  }

  let exceptionFrames;
  function nearExceptionOutline([x, y], [u, v] = [x, y]) {
    if (!semantic || layout.columnFrames) return false;
    exceptionFrames ??= compositionFrames().filter(frame => frame.kind === 'exception-lane');
    const gap = HARD_ROUTE_RHYTHM.interior;
    return exceptionFrames.some(frame => x === u
      ? Math.max(y, v) >= frame.y && Math.min(y, v) <= frame.y + frame.height
        && Math.min(Math.abs(x - frame.x), Math.abs(x - frame.x - frame.width)) < gap
      : Math.max(x, u) >= frame.x && Math.min(x, u) <= frame.x + frame.width
        && Math.min(Math.abs(y - frame.y), Math.abs(y - frame.y - frame.height)) < gap);
  }

  // Horizontal detours can turn just outside the last card. Give the
  // vertical leg the same clearance as a dedicated right-side bypass.
  function corridorStub(point, side) {
    const stub = outwardStub(point, side);
    if (semantic && !layout.columnFrames && side === 'right') {
      const tight = !layoutFeedback.relaxLaneEscape && stub[0] > laneRight - HARD_ROUTE_RHYTHM.interior;
      if (tight || (layout.automaticSpacing && stub[0] >= laneRight)) {
        stub[0] = Math.max(stub[0], laneRight + HARD_ROUTE_RHYTHM.interior);
      }
    }
    if (!layoutFeedback.relaxExceptionOutline && (side === 'left' || side === 'right') && nearExceptionOutline(stub)) {
      stub[0] = side === 'left' ? layout.laneX - HARD_ROUTE_RHYTHM.interior : outsideRight;
    }
    return stub;
  }

  function corridorViaY(start, end, fromSide, toSide, y) {
    const startStub = corridorStub(start, fromSide);
    const endStub = corridorStub(end, toSide);
    return [startStub, [startStub[0], y], [endStub[0], y], endStub];
  }

  function routeClearsUnrelatedNodes(edge, points, clearance = 2) {
    const endpointIds = new Set([edge.from, edge.to]);
    const routeExtent = routeBounds(points);
    const queryBox = {
      minX: routeExtent.minX - clearance, minY: routeExtent.minY - clearance,
      maxX: routeExtent.maxX + clearance, maxY: routeExtent.maxY + clearance,
    };
    for (const item of obstacleGrid.query(queryBox)) {
      if (item.kind !== 'node') continue;
      const node = item.node;
      if (endpointIds.has(node.id)) continue;
      if (!boundsOverlap(routeExtent, rectToBounds(node), clearance)) continue;
      for (let index = 0; index < points.length - 1; index += 1) {
        if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, node, clearance)) {
          return false;
        }
      }
    }
    return true;
  }

  function firstRouteNodeCollision(edge, points) {
    const lastSegment = points.length - 2;
    for (const node of nodes.values()) {
      const endpointRole = node.id === edge.from
        ? 'source-endpoint'
        : node.id === edge.to ? 'target-endpoint' : 'unrelated';
      for (let segmentIndex = 0; segmentIndex <= lastSegment; segmentIndex += 1) {
        if (endpointRole === 'source-endpoint' && segmentIndex === 0) continue;
        if (endpointRole === 'target-endpoint' && segmentIndex === lastSegment) continue;
        const clearancePx = endpointRole === 'unrelated' ? 2 : 0;
        const from = points[segmentIndex];
        const to = points[segmentIndex + 1];
        if (segmentIntersectsRect({ start: from, end: to }, node, clearancePx)) {
          return {
            obstacleNode: node.id,
            obstacleRole: endpointRole,
            segmentIndex,
            from: [...from],
            to: [...to],
            clearancePx,
          };
        }
      }
    }
    return null;
  }

  function routeClearsEndpointNodes(points, from, to) {
    const lastSegment = points.length - 2;
    for (let index = 0; index <= lastSegment; index += 1) {
      const segment = { start: points[index], end: points[index + 1] };
      if (index > 0 && segmentIntersectsRect(segment, from)) return false;
      if (index < lastSegment && segmentIntersectsRect(segment, to)) return false;
    }
    return true;
  }

  function routeMeetsHardRhythm(points) {
    if (points.length === 2) {
      return Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) + 0.0001 >= hardRouteSegmentMinimum(points, 0);
    }
    for (let index = 0; index < points.length - 1; index += 1) {
      const point = points[index];
      const length = Math.abs(points[index + 1][0] - point[0]) + Math.abs(points[index + 1][1] - point[1]);
      if (!(length + 0.0001 >= hardRouteSegmentMinimum(points, index))) return false;
    }
    return true;
  }

  function routeLabelClearsNodes(rect) {
    if (!rect) return true;
    // The comparison shrinks the rect by two pixels, so only nodes inside the
    // shrunk box can fail it.
    const queryBox = {
      minX: rect.x + 2, minY: rect.y + 2,
      maxX: rect.x + rect.width - 2, maxY: rect.y + rect.height - 2,
    };
    for (const item of obstacleGrid.query(queryBox)) {
      if (item.kind !== 'node') continue;
      if (rectsOverlap(rect, item.node, -2)) return false;
    }
    return true;
  }

  // Routing measures the label without labelDx/labelDy. Those offsets move
  // only the rendered label, which final validation checks as drawn.
  function labelRoutingEdge(edge) {
    if (!independentAutomaticRoute(edge)
      || (edge.labelDx === undefined && edge.labelDy === undefined)) return edge;
    const routingEdge = { ...edge };
    delete routingEdge.labelDx;
    delete routingEdge.labelDy;
    return routingEdge;
  }

  const craft = Boolean(layout.craft);
  const edgeLabelH = craft ? WORKFLOW_CRAFT_EDGE_HEIGHT : EDGE_LABEL_HEIGHT;
  const edgeLabelAscent = craft ? WORKFLOW_CRAFT_EDGE_ASCENT : EDGE_LABEL_ASCENT;
  function captionBox(edge, point) {
    // A fixed-v1 labelAt pins the original single-line mask to this baseline.
    return workflowEdgeCaptionBox(edge, point, { wrap: workflow.schema_version !== 1 || !edge.labelAt, craft });
  }

  function candidateLabelRect(edge, points) {
    if (!edge.label) return null;
    return captionBox(edge, workflowEdgeLabelPoint(labelRoutingEdge(edge), points));
  }

  function labelRouteClearanceDeficit(edge, points, candidateLabel = candidateLabelRect(edge, points)) {
    const threshold = LANE_LABEL_GAP;
    const candidateExtent = routeBounds(points);
    if (candidateLabel) {
      const labelExtent = rectToBounds(candidateLabel);
      candidateExtent.minX = Math.min(candidateExtent.minX, labelExtent.minX);
      candidateExtent.minY = Math.min(candidateExtent.minY, labelExtent.minY);
      candidateExtent.maxX = Math.max(candidateExtent.maxX, labelExtent.maxX);
      candidateExtent.maxY = Math.max(candidateExtent.maxY, labelExtent.maxY);
    }
    const queryBox = {
      minX: candidateExtent.minX - threshold, minY: candidateExtent.minY - threshold,
      maxX: candidateExtent.maxX + threshold, maxY: candidateExtent.maxY + threshold,
    };
    // Accumulate in the order the routes were registered, which is the order the
    // previous full scan used, so the floating-point sum is identical.
    const items = obstacleGrid.query(queryBox)
      .filter((item) => item.kind === 'route' || item.kind === 'label')
      .sort((left, right) => left.sequence - right.sequence || (left.kind === right.kind ? 0 : left.kind === 'route' ? -1 : 1));
    let deficit = 0;
    for (const item of items) {
      if (item.kind === 'route') {
        if (!candidateLabel) continue;
        const otherPoints = item.routed.points;
        for (let index = 0; index < otherPoints.length - 1; index += 1) {
          const clearance = segmentRectClearance({
            start: otherPoints[index],
            end: otherPoints[index + 1],
          }, candidateLabel);
          if (clearance != null) deficit += Math.max(0, threshold - clearance);
        }
      } else if (candidateLabel || !edge.label) {
        for (let index = 0; index < points.length - 1; index += 1) {
          const clearance = segmentRectClearance({
            start: points[index],
            end: points[index + 1],
          }, item.rect);
          if (clearance != null) deficit += Math.max(0, threshold - clearance);
        }
      }
    }
    return deficit;
  }

  function placedLabelConflictEvidence(edge, candidateLabel, item, conflictType, points, segmentIndex, clearance) {
    const edgeEvidence = (relation) => ({
      edge: relation.id ?? null, from: relation.from, to: relation.to,
      path: `/edges/${sourceIndexes.edges.get(relation)}`,
    });
    const labelEvidence = (relation, rect) => ({
      label: relation.label,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    });
    return {
      conflictType,
      candidateEdge: edgeEvidence(edge),
      otherEdge: edgeEvidence(item.edge),
      ...(candidateLabel ? { candidateLabel: labelEvidence(edge, candidateLabel) } : {}),
      ...(item.kind === 'label' ? { otherLabel: labelEvidence(item.edge, item.rect) } : {}),
      ...(segmentIndex !== undefined ? {
        segment: {
          edge: conflictType === 'route-label' ? 'candidate' : 'other',
          index: segmentIndex, from: [...points[segmentIndex]], to: [...points[segmentIndex + 1]],
        },
        measuredClearancePx: clearance, requiredClearancePx: 4,
      } : {
        rectangleMarginPx: -2,
        overlapPx: {
          x: Math.min(candidateLabel.x + candidateLabel.width, item.rect.x + item.rect.width) - Math.max(candidateLabel.x, item.rect.x),
          y: Math.min(candidateLabel.y + candidateLabel.height, item.rect.y + item.rect.height) - Math.max(candidateLabel.y, item.rect.y),
        },
      }),
    };
  }

  function routeClearsPlacedLabels(edge, points, candidateLabel, evidence = null) {
    const candidateExtent = routeBounds(points);
    const queryBox = {
      minX: candidateExtent.minX - 4, minY: candidateExtent.minY - 4,
      maxX: candidateExtent.maxX + 4, maxY: candidateExtent.maxY + 4,
    };
    if (candidateLabel) {
      queryBox.minX = Math.min(queryBox.minX, candidateLabel.x - 4);
      queryBox.minY = Math.min(queryBox.minY, candidateLabel.y - 4);
      queryBox.maxX = Math.max(queryBox.maxX, candidateLabel.x + candidateLabel.width + 4);
      queryBox.maxY = Math.max(queryBox.maxY, candidateLabel.y + candidateLabel.height + 4);
    }
    for (const item of obstacleGrid.query(queryBox)) {
      // A label may sit far from the route it annotates, so both boxes are queried.
      if (item.kind === 'label') {
        if (candidateLabel && rectsOverlap(candidateLabel, item.rect, -2)) {
          if (evidence) Object.assign(evidence, placedLabelConflictEvidence(edge, candidateLabel, item, 'label-label'));
          return false;
        }
        const rect = item.rect;
        // Either axis further than the minimum clearance means no segment can reach it.
        if (Math.max(rect.x - candidateExtent.maxX, candidateExtent.minX - (rect.x + rect.width)) >= 4
          || Math.max(rect.y - candidateExtent.maxY, candidateExtent.minY - (rect.y + rect.height)) >= 4) continue;
        for (let index = 0; index < points.length - 1; index += 1) {
          const clearance = segmentRectClearance({
            start: points[index],
            end: points[index + 1],
          }, rect);
          if (clearance != null && clearance + 0.0001 < 4) {
            if (evidence) Object.assign(evidence, placedLabelConflictEvidence(edge, candidateLabel, item, 'route-label', points, index, clearance));
            return false;
          }
        }
      } else if (item.kind === 'route' && candidateLabel) {
        const otherBounds = item.bounds;
        if (Math.max(candidateLabel.x - otherBounds.maxX, otherBounds.minX - (candidateLabel.x + candidateLabel.width)) >= 4
          || Math.max(candidateLabel.y - otherBounds.maxY, otherBounds.minY - (candidateLabel.y + candidateLabel.height)) >= 4) continue;
        const otherPoints = item.routed.points;
        for (let index = 0; index < otherPoints.length - 1; index += 1) {
          const clearance = segmentRectClearance({
            start: otherPoints[index],
            end: otherPoints[index + 1],
          }, candidateLabel);
          if (clearance != null && clearance + 0.0001 < 4) {
            if (evidence) Object.assign(evidence, placedLabelConflictEvidence(edge, candidateLabel, item, 'label-route', otherPoints, index, clearance));
            return false;
          }
        }
      }
    }
    return true;
  }

  function routeClearsLegend(points, label) {
    if (!workflowLegendEntries.length) return true;
    const legendRects = workflowLegendRects();
    for (const rect of legendRects) {
      for (let index = 0; index < points.length - 1; index += 1) {
        if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, rect)) return false;
      }
      if (label && rectsOverlap(label, rect)) return false;
    }
    return true;
  }

  // Scene label obstacles are a pure function of the document and the layout.
  let cachedSceneLabelObstacles = null;
  function sceneLabelObstacles() {
    if (!cachedSceneLabelObstacles) {
      cachedSceneLabelObstacles = workflowSceneLabelObstacles();
      for (const obstacle of cachedSceneLabelObstacles) {
        obstacleGrid.insert(rectToBounds(obstacle), { kind: 'scene', obstacle });
      }
    }
    return cachedSceneLabelObstacles;
  }

  function routeClearsSceneLabelObstacles(points, label) {
    // Asking for the cached list also publishes it to the grid.
    sceneLabelObstacles();
    const extent = routeBounds(points);
    const queryBox = {
      minX: extent.minX, minY: extent.minY, maxX: extent.maxX, maxY: extent.maxY,
    };
    if (label) {
      queryBox.minX = Math.min(queryBox.minX, label.x);
      queryBox.minY = Math.min(queryBox.minY, label.y);
      queryBox.maxX = Math.max(queryBox.maxX, label.x + label.width);
      queryBox.maxY = Math.max(queryBox.maxY, label.y + label.height);
    }
    for (const item of obstacleGrid.query(queryBox)) {
      if (item.kind !== 'scene') continue;
      for (let index = 0; index < points.length - 1; index += 1) {
        if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, item.obstacle)) {
          return false;
        }
      }
      if (label && rectsOverlap(label, item.obstacle)) return false;
    }
    return true;
  }

  // Composition frames are pure as well; only a frame that reaches the candidate
  // can share a border line with it.
  let cachedCompositionFrames = null;
  function compositionFrames() {
    if (!cachedCompositionFrames) cachedCompositionFrames = workflowCompositionFrames();
    return cachedCompositionFrames;
  }

  function routeClearsFrameBorders(points) {
    const extent = routeBounds(points);
    const nearFrames = compositionFrames().filter((frame) => boundsOverlap(rectToBounds(frame), extent, 0));
    if (!nearFrames.length) return true;
    return collectBorderRuns({
      routedRelations: [{ points }],
      frames: nearFrames,
    }).length === 0;
  }

  // Exact border runs already fail validation. Between equally simple
  // detours, prefer a track visibly separated from the parallel outline.
  let laneBorders;
  function laneBorderDeficit(points) {
    if (!layout.automaticSpacing || points.length < 4) return 0;
    laneBorders ??= compositionFrames().filter(frame => frame.kind !== 'group').flatMap(frameBorderSegments);
    let deficit = 0;
    for (let i = 1; i < points.length - 2; i++) {
      const a = points[i], b = points[i + 1];
      const axis = a[0] === b[0] ? 1 : 0;
      for (const { start, end } of laneBorders) {
        if (start[axis] === end[axis] || Math.max(a[axis], b[axis]) <= Math.min(start[axis], end[axis])
            || Math.min(a[axis], b[axis]) >= Math.max(start[axis], end[axis])) continue;
        deficit = Math.max(deficit, LANE_LABEL_GAP - Math.abs(a[1 - axis] - start[1 - axis]));
      }
    }
    return deficit;
  }

  function routeFitsCanvasOrigin(points, label) {
    const inset = layoutFeedback.parallelTracks ? HARD_ROUTE_RHYTHM.endpoint : 0;
    return points.every(([x, y]) => x >= inset && y >= inset)
      && (!label || (label.x >= 0 && label.y >= 0 && label.x + label.width >= 0 && label.y + label.height >= 0));
  }

  // One ordered contract for acceptance and the first rejection. Cheap and
  // selective checks run before expensive clearance work. Direct calls need no
  // dispatch table, callbacks or context objects, and never collect evidence.
  function readableCandidateRejection(edge, points, from, to, fromSide, toSide) {
    if (points.length < 2) return 'route endpoints';
    if (!orthogonalRoute(points)) return 'orthogonal non-zero segments';
    // When two stubs align, an intermediate track can double back over
    // the same shaft. It has no visible bend and leaves a dangling line.
    if ((layout.automaticSpacing || layoutFeedback.parallelTracks) && points.some(([x, y], i) => i > 0 && i + 1 < points.length
        && ((x - points[i - 1][0]) * (points[i + 1][0] - x) < 0
          || (y - points[i - 1][1]) * (points[i + 1][1] - y) < 0))) return 'route doubles back';
    if (!routeMeetsHardRhythm(points)) return 'readable segment rhythm';
    if (!routeHonorsEndpointSides(points, fromSide, toSide)) return 'perpendicular endpoint-side direction';
    if (!routeClearsEndpointNodes(points, from, to)) return 'node clearance';
    const label = candidateLabelRect(edge, points);
    if (!edge.labelAt && !routeLabelClearsNodes(label)) return 'edge-label node clearance';
    if (!routeClearsSceneLabelObstacles(points, label)) return 'lane/phase/group label clearance';
    if (!routeClearsUnrelatedNodes(edge, points)) return 'node clearance';
    if (!routeClearsPlacedLabels(edge, points, label)) return 'placed edge-label clearance';
    if (!routeFitsCanvasOrigin(points, edge.labelAt ? null : label)) return 'canvas origin';
    if (!routeClearsFrameBorders(points)) return 'structural-frame border clearance';
    if (!routeClearsLegend(points, label)) return 'legend clearance';
    return null;
  }

  function readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide) {
    return readableCandidateRejection(edge, points, from, to, fromSide, toSide) === null;
  }

  // Inspect only a rejected preset. Keep successful routing and automatic
  // candidate enumeration on the short-circuit feasibility path above.
  function readablePresetRejection(edge, points, from, to, fromSide, toSide) {
    const invariant = readableCandidateRejection(edge, points, from, to, fromSide, toSide)
      ?? (!routeMatchesPresetFamily(edge.route, points, from, to) ? 'route preset compatibility' : undefined);
    if (invariant === 'edge-label node clearance') {
      // A label move cannot repair a preset whose stroke also crosses a node.
      // Keep the fast feasibility order, but report the obstructed route first.
      const collision = firstRouteNodeCollision(edge, points);
      if (collision) return { invariant: 'node clearance', ...collision };
    }
    if (invariant === 'placed edge-label clearance') {
      const evidence = {};
      routeClearsPlacedLabels(edge, points, candidateLabelRect(edge, points), evidence);
      return { invariant, ...evidence };
    }
    if (invariant === 'node clearance') {
      return { invariant, ...firstRouteNodeCollision(edge, points) };
    }
    if (invariant === 'readable segment rhythm') {
      const segmentIndex = points.slice(0, -1).findIndex((point, index) => {
        const minimum = hardRouteSegmentMinimum(points, index);
        return Math.hypot(points[index + 1][0] - point[0], points[index + 1][1] - point[1]) + 0.0001 < minimum;
      });
      return {
        invariant,
        segmentIndex,
        actualSegmentPx: Math.hypot(
          points[segmentIndex + 1][0] - points[segmentIndex][0],
          points[segmentIndex + 1][1] - points[segmentIndex][1],
        ),
        requiredSegmentPx: hardRouteSegmentMinimum(points, segmentIndex),
      };
    }
    if (invariant === 'edge-label node clearance') {
      const labelRect = candidateLabelRect(edge, points);
      const obstacle = [...nodes.values()].find((node) => rectsOverlap(labelRect, node, -2));
      return { invariant, labelRect, obstacleNode: obstacle?.id };
    }
    if (invariant === 'lane/phase/group label clearance') {
      const labelRect = candidateLabelRect(edge, points);
      for (const compositionObstacle of sceneLabelObstacles()) {
        const segmentIndex = points.slice(0, -1).findIndex((start, index) => (
          segmentIntersectsRect({ start, end: points[index + 1] }, compositionObstacle)
        ));
        if (segmentIndex >= 0) return { invariant, segmentIndex, compositionObstacle };
        if (labelRect && rectsOverlap(labelRect, compositionObstacle)) return { invariant, labelRect, compositionObstacle };
      }
    }
    return { invariant };
  }

  function isReadableAutomaticRoute(edge) {
    return workflow.schema_version === 2
      && !Array.isArray(edge.via)
      && edge.channelX === undefined
      && edge.channelY === undefined
      && (!edge.route || edge.route === 'auto');
  }

  function independentAutomaticRoute(edge) {
    return workflow.schema_version === 2
      && !edge.via && edge.channelX === undefined && edge.channelY === undefined
      && !edge.labelAt
      && (!edge.route || edge.route === 'auto')
      && (!edge.fromSide || edge.fromSide === 'auto')
      && (!edge.toSide || edge.toSide === 'auto');
  }

  function reversedEndpointGapCost(points, otherPoints) {
    const segments = route => route.slice(0, -1).map((start, index) => [start, route[index + 1]]);
    const endpointSegments = route => {
      const all = segments(route);
      return all.length > 1 ? [all[0], all.at(-1)] : all;
    };
    let deficit = 0;
    for (const [a, b] of endpointSegments(points)) {
      for (const [c, d] of endpointSegments(otherPoints)) {
        const vertical = Math.abs(a[0] - b[0]) <= 0.0001 && Math.abs(a[1] - b[1]) > 0.0001;
        const otherVertical = Math.abs(c[0] - d[0]) <= 0.0001 && Math.abs(c[1] - d[1]) > 0.0001;
        if (vertical !== otherVertical) continue;
        const axis = vertical ? 1 : 0;
        if (Math.abs(a[vertical ? 0 : 1] - c[vertical ? 0 : 1]) > 0.0001) continue;
        const direction = Math.sign(b[axis] - a[axis]);
        if (!direction || direction !== -Math.sign(d[axis] - c[axis])) continue;
        const gap = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]))
          - Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]));
        if (gap > 0.0001 && gap <= 8) deficit += 8 - gap;
      }
    }
    return deficit;
  }

  function routeInteractionMetrics(edge, points) {
    let properCrossingCount = 0;
    let unrelatedBendContactCount = 0;
    let sharedCorridorPx = 0;
    let parallelTrackDeficit = 0;
    let reversedEndpointGapPx = 0;
    const extent = routeBounds(points);
    const yMargin = layoutFeedback.parallelTracks ? TRACK_PITCH_PX : HARD_ROUTE_RHYTHM.endpoint;
    const nearbyRoutes = obstacleGrid.query({
      minX: extent.minX - HARD_ROUTE_RHYTHM.interior, minY: extent.minY - yMargin,
      maxX: extent.maxX + HARD_ROUTE_RHYTHM.interior, maxY: extent.maxY + yMargin,
    })
      .filter((item) => item.kind === 'route')
      .sort((left, right) => left.sequence - right.sequence);
    for (const item of nearbyRoutes) {
      const otherEdge = item.edge;
      const routed = item.routed;
      const sharedEndpoint = [edge.from, edge.to].some((id) => id === otherEdge.from || id === otherEdge.to);
      if (sharedEndpoint && workflow.schema_version !== 2) continue;
      if (!sharedEndpoint && isReadableAutomaticRoute(edge)) {
        unrelatedBendContactCount += polylineBendContacts(points, routed.points).length;
      }
      if (isReadableAutomaticRoute(edge)) {
        parallelTrackDeficit += parallelDeficit(points, routed.points,
          layout.automaticSpacing && !layout.nodeOffsets, layoutFeedback.parallelTracks);
        reversedEndpointGapPx += reversedEndpointGapCost(points, routed.points);
      }
      sharedCorridorPx += collectAmbiguousCorridors({
        routedRelations: [{ relation: edge, points }, { relation: otherEdge, points: routed.points }],
        includeSharedEndpoints: () => workflow.schema_version === 2,
        minOverlapPx: semantic ? 0 : 8,
        allowShortWorkflowTrunks: !semantic && workflow.schema_version === 2,
      }).reduce((total, hit) => total + hit.overlapLength, 0);
      // Semantic routes already count every positive overlap, including
      // short reversed entries. Preserve the authored-path threshold.
      const forwardEntries = semantic ? [] : reversedEntryOverlaps(points, routed.points);
      const reverseEntries = semantic ? [] : reversedEntryOverlaps(routed.points, points);
      for (const hit of forwardEntries) {
        if (hit.length + 0.0001 >= 8) continue;
        sharedCorridorPx += hit.length;
      }
      for (const hit of reverseEntries) {
        if (hit.length + 0.0001 >= 8) continue;
        if (forwardEntries.some((other) => sameReversedEntrySpan(hit, other))) continue;
        sharedCorridorPx += hit.length;
      }
      for (let left = 0; left < points.length - 1; left += 1) {
        for (let right = 0; right < routed.points.length - 1; right += 1) {
          if (properAxisCrossing(points[left], points[left + 1], routed.points[right], routed.points[right + 1])) {
            properCrossingCount += 1;
          }
        }
      }
    }
    return { properCrossingCount, unrelatedBendContactCount, sharedCorridorPx, reversedEndpointGapPx, parallelTrackDeficit };
  }

  function automaticForwardReversePx(edge, points) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (!from || !to || ['return', 'error'].includes(edge.role) || to.col <= from.col) return 0;
    return points.slice(0, -1).reduce((total, point, index) => (
      total + Math.max(0, point[0] - points[index + 1][0])
    ), 0);
  }

  // A branch can skip a stage and rejoin the main path above or below it.
  // Protect a straight approach even when it leaves the join to go back
  // up to the intervening card.
  function bypassedStage(edge, from, to) {
    if (from.col >= to.col || from.cy === to.cy || edge.bias !== undefined
      || fixedGeometry || !independentAutomaticRoute(edge) || hasAuthoredLabelPlacement(edge)) return;
    for (const link of workflow.edges) {
      const rising = layout.automaticSpacing && from.cy < to.cy && link.from === edge.to;
      if ((!rising && link.to !== edge.to) || pathCache.get(link)?.points.length !== 2) continue;
      const step = nodes.get(rising ? link.to : link.from);
      if (step?.col === to.col && (step.cy - to.cy) * (step.cy - from.cy) < 0) return step;
    }
  }

  function fanOuterTurn(from, to, start, end, side) {
    const x = start[0] + Math.sign(to.cx - from.cx) * HARD_ROUTE_RHYTHM.interior;
    const y = from.y + from.height + HARD_ROUTE_RHYTHM.direct;
    if (side === 'top') return [[x, start[1]], [x, y], [end[0], y]];
    const exit = outwardStub(end, side);
    return [[x, start[1]], [x, y], [exit[0], y], exit];
  }

  // Candidate scoring and port search use the same routed siblings.
  // Inspect them once for this edge, until another path is committed.
  let lastExit;
  function hasStraightExit(edge, from, to) {
    if (from.cy >= to.cy || from.col === to.col || from.lane === to.lane || fixedGeometry) return false;
    if (lastExit?.edge !== edge || lastExit.routeCount !== pathCache.size) {
      const found = edge.bias === undefined && !hasAuthoredLabelPlacement(edge)
        && workflow.edges.some(other => other.from === edge.from && nodes.get(other.to)?.cy === to.cy
          && pathCache.get(other)?.points.length === 2);
      lastExit = { edge, routeCount: pathCache.size, found };
    }
    return lastExit.found;
  }

  function arrivalApproach(source, target, { fan, stage, diagonal, flank, drop }) {
    const rightward = source.cx < target.cx;
    const horizontal = rightward ? 'right' : 'left';
    const vertical = target.cy < source.cy ? 'top' : 'bottom';
    const fromSide = diagonal && !fan ? vertical : horizontal;
    const toSide = drop ? 'bottom' : fan && !flank ? 'top' : rightward ? 'left' : 'right';
    const start = anchor(source, fromSide), end = anchor(target, toSide);
    if (drop) {
      const turn = [end[0], start[1]];
      return { fromSide, toSide, points: [start, turn, end], approach: [start, turn] };
    }
    if (fan) {
      // Leave the gap below the fork for the outer branch, including
      // the turn off the card. Its inner sibling can turn lower down.
      const gap = HARD_ROUTE_RHYTHM.interior;
      start[1] += Math.max(0, Math.min(gap, source.height / 2 - gap));
      const via = fanOuterTurn(source, target, start, end, toSide);
      return { fromSide, toSide, points: [start, ...via, end], approach: [[start[0], via[1][1]], via[2]] };
    }
    if (diagonal) {
      const turn = [start[0], end[1]];
      return { fromSide, toSide, points: [start, turn, end], approach: stage ? [turn, end] : [start, turn] };
    }
    const via = corridorViaX(start, end, fromSide, toSide, (start[0] + end[0]) / 2);
    return { fromSide, toSide, points: joinRoutePoints(start, via, end), approach: [outwardStub(end, toSide), end] };
  }

  // Protect a feasible approach to a later port. An upward rail can
  // cut off a horizontal arrival. A diagonal return can wrap under a
  // neighboring fork and force its one-bend exit around the entire row.
  const laterArrivalCache = new Map();
  function laterArrivalBlockCount(edge, points) {
    if (!independentAutomaticRoute(edge)
      || edge.labelSegment !== undefined) return 0;
    const from = nodes.get(edge.from), to = nodes.get(edge.to);
    // A short turn or its caption can consume the next arrival's
    // approach. Prefer the reserved tracks after checking crossings.
    if (to.id === finalJoin?.id && from.lane === workflow.lanes.at(-1).id
        && points.at(-1)[0] < innerReturnX - 0.0001) return 1;
    // Enter between the join's straight drop and its turn back to the
    // shared output. Entering from the left seals that turn.
    if (layoutFeedback.joinProbe?.innerArrivals?.get(from.id) === to.id
        && (points.at(-1)[1] !== to.y + to.height || points.at(-1)[0] >= to.cx)) return 1;
    if ((layout.topTracks?.includes(edge) || branchTracks?.get(from.id)?.to === to.id
        || (bottomBypass?.from === from.id && bottomBypass.to === to.id))
        && !reservedApproaches.has(points)) return 1;
    const drops = layoutFeedback.joinProbe?.sharedDrops;
    if ((drops?.has(to.id) || (from.col === to.col && drops?.get(from.id)?.local))
        && points.length > 2 && !reservedApproaches.has(points)) return 1;
    const diagonal = from.col !== to.col;
    let cached = laterArrivalCache.get(edge);
    if (!cached || cached.routeCount !== pathCache.size) {
      const stage = diagonal && from.cy > to.cy && bypassedStage(edge, from, to);
      const fan = diagonal && hasStraightExit(edge, from, to);
      // A side track dropping past another card must leave that card a
      // way back to the source row, or the two rails get squeezed together.
      const drop = !diagonal && layout.automaticSpacing && from.cy < to.cy
        && scene.laneIndex.get(to.lane) > scene.laneIndex.get(from.lane) + 1;
      if (diagonal && !stage && !fan) {
        if (edge.role !== 'return' || from.cy === to.cy || edge.bias !== undefined || fixedGeometry) return 0;
      } else if (!diagonal && !drop && to.cy >= from.cy) return 0;
      const arrivals = [];
      const eligible = workflow.edges.filter(incoming => {
        if (incoming === edge || pathCache.has(incoming) || !independentAutomaticRoute(incoming)
          || incoming.labelSegment !== undefined) return false;
        const source = nodes.get(incoming.from), target = nodes.get(incoming.to);
        if (!source || !target || source.col === target.col) return false;
        if (drop) return source.col === from.col && source.cy > from.cy && source.cy < to.cy
          && target.lane === from.lane;
        if (fan) return incoming.from === edge.from && target.cy === to.cy
          && (target.cx - to.cx) * (to.cx - from.cx) > 0 && incoming.bias === undefined
          && !hasAuthoredLabelPlacement(incoming);
        if (stage) return target === stage && source.col === from.col && stage.cy < source.cy && source.cy < from.cy
          && incoming.bias === undefined;
        if (diagonal) return source.cy === from.cy && source.col !== from.col
          && incoming.bias === undefined && !['return', 'error'].includes(incoming.role)
          && (target.cy - source.cy) * (to.cy - from.cy) < 0;
        return target.col === from.col && target.cy > to.cy && target.cy < from.cy;
      });
      // Skip crowded scenes entirely: no order-dependent first-eight choice,
      // and at most eight prospective feasibility probes for this rail/scene.
      for (const incoming of eligible.length <= 8 ? eligible : []) {
        const source = nodes.get(incoming.from), target = nodes.get(incoming.to);
        const feasible = plan => readableCandidateIsFeasible(incoming, plan.points, source, target, plan.fromSide, plan.toSide);
        let plan = arrivalApproach(source, target, { fan, stage, diagonal, drop });
        if (!feasible(plan)) {
          if (!fan) continue;
          plan = arrivalApproach(source, target, { fan, stage, diagonal, flank: true });
          if (!feasible(plan)) continue;
        }
        const interaction = routeInteractionMetrics(incoming, plan.points);
        if (interaction.properCrossingCount || interaction.unrelatedBendContactCount || interaction.sharedCorridorPx
          || labelRouteClearanceDeficit(incoming, plan.points)) continue;
        arrivals.push(plan.approach);
      }
      cached = { routeCount: pathCache.size, arrivals };
      laterArrivalCache.set(edge, cached);
    }
    return cached.arrivals.filter(([a, b]) => points.slice(1, -2).some((start, index) => (
      properAxisCrossing(start, points[index + 2], a, b)
    ))).length;
  }

  function readableCandidateCost(
    edge,
    points,
    ordinal,
    naturalFromSide,
    naturalToSide,
  ) {
    const interaction = routeInteractionMetrics(edge, points);
    const segmentLengths = points.slice(0, -1).map((point, index) => (
      Math.abs(points[index + 1][0] - point[0]) + Math.abs(points[index + 1][1] - point[1])
    ));
    const routeLength = segmentLengths.reduce((total, length) => total + length, 0);
    const directLength = Math.abs(points.at(-1)[0] - points[0][0]) + Math.abs(points.at(-1)[1] - points[0][1]);
    const interiorPreferred28Deficit = segmentLengths.slice(1, -1)
      .reduce((total, length) => total + Math.max(0, 28 - length), 0);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of points) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const canvasGrowthPx = Math.max(0, -minX)
      + Math.max(0, maxX - minimumCanvasWidth)
      + Math.max(0, -minY)
      + Math.max(0, maxY - autoHeight);
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    const naturalStart = anchor(from, naturalFromSide);
    const naturalEnd = anchor(to, naturalToSide);
    const portDisplacementPx = Math.abs(points[0][0] - naturalStart[0])
      + Math.abs(points[0][1] - naturalStart[1])
      + Math.abs(points.at(-1)[0] - naturalEnd[0])
      + Math.abs(points.at(-1)[1] - naturalEnd[1]);
    const legacyCoordinateDisplacement = Math.abs(from.cx - LEGACY_COLUMN_CENTERS[from.col])
      + Math.abs(to.cx - LEGACY_COLUMN_CENTERS[to.col]);
    // A long excursion to save one bend hurts a short same-column
    // connection. At a fork, prefer staying between the two rows.
    let excessiveVerticalTravelPx = 0;
    if (independentAutomaticRoute(edge)) {
      if (from.col === to.col && from.cy !== to.cy) {
        excessiveVerticalTravelPx = Math.max(0, routeLength - 2 * Math.abs(to.cy - from.cy));
      } else if (hasStraightExit(edge, from, to)) {
        // If both choices leave the rows, keep bend count decisive.
        const excursion = Math.max(0, from.cy - minY, maxY - to.cy);
        excessiveVerticalTravelPx = Math.min(HARD_ROUTE_RHYTHM.interior, excursion);
      }
    }
    // A shorter port stub or a saved bend must not send a drop around
    // the drawing when a clear channel exists between the two lanes.
    const main = scene.edgeSteps.get(edge) < workflow.mainPath?.length;
    const drop = semantic && !layout.columnFrames && from.cy < to.cy
      && (edge.role === 'error' || workflow.lanes[scene.laneIndex.get(to.lane)]?.variant === 'exception'
        || scene.laneIndex.get(to.lane) > scene.laneIndex.get(from.lane) + 1
        || main || layoutFeedback.joinProbe?.handoffs?.get(edge.from)?.includes(edge.to));
    // A shaft just inside the dashed outline reads as part of the frame.
    // Score it below feasibility constraints so valid tracks remain available
    // when no farther corridor clears overlaps or crossings.
    let exceptionOutlineDeficit = 0;
    if (semantic && !layout.columnFrames) {
      for (let i = 1; i < points.length - 2; i += 1) {
        if (nearExceptionOutline(points[i], points[i + 1])) exceptionOutlineDeficit += 1;
      }
    }
    // Even a compact return can invalidate all sublabels by expanding
    // the canvas past the readable width.
    const borderDeficit = laneBorderDeficit(points);
    const label = candidateLabelRect(edge, points);
    let laneEscapePx = 0, captionDeficit = 0;
    if (layoutFeedback.parallelTracks) {
      const outside = Math.max(layout.laneX - minX, maxX - laneRight);
      if (outside > 0) {
        // Prefer an interior gap, then the nearer flank of the occupied
        // columns. A shaft hugging a frame is harder to distinguish.
        const preferRight = from.cx + to.cx >= leftmostNodeEdge + rightmostNodeEdge;
        laneEscapePx = 1 + Number(preferRight !== (maxX > laneRight)) + Math.max(0, TRACK_PITCH_PX - outside);
      }
    }
    if (semantic && !layoutFeedback.relaxLaneEscape) {
      const climb = !layout.columnFrames && from.cy > to.cy
        && (main || edge.role === 'return' || to.id === finalJoin?.id);
      laneEscapePx = drop || climb ? Math.max(borderDeficit, layout.laneX - minX, maxX - laneRight)
        : Math.max(0, maxX - SUBLABEL_CANVAS_LIMIT);
      const local = layout.insetBottomTracks && from.lane === to.lane;
      if (drop || local) laneEscapePx = Math.max(laneEscapePx,
        laneTop(from.lane) - minY, maxY - laneTop(to.lane) - laneHeight(to.lane));
      // Once the route fits, prefer the inward-facing caption. A short
      // label clearance must never favor an exterior route.
      if (drop && !laneEscapePx && label) captionDeficit = Math.max(0,
        layout.laneX + LANE_LABEL_GAP - label.x, label.x + label.width + LANE_LABEL_GAP - laneRight,
        laneTop(from.lane) + LANE_LABEL_GAP - label.y,
        label.y + label.height + LANE_LABEL_GAP - laneTop(to.lane) - laneHeight(to.lane));
    }
    return {
      exceptionOutlineDeficit,
      laneEscapePx,
      automaticForwardReversePx: automaticForwardReversePx(edge, points),
      properCrossingCount: interaction.properCrossingCount,
      unrelatedBendContactCount: interaction.unrelatedBendContactCount,
      sharedCorridorPx: interaction.sharedCorridorPx,
      reversedEndpointGapPx: interaction.reversedEndpointGapPx,
      laterArrivalBlockCount: laterArrivalBlockCount(edge, points),
      labelRouteClearanceDeficit: captionDeficit + labelRouteClearanceDeficit(edge, points, label),
      parallelTrackDeficit: interaction.parallelTrackDeficit,
      interiorPreferred28Deficit,
      excessiveVerticalTravelPx,
      bendCount: Math.max(0, points.length - 2),
      laneBorderDeficit: borderDeficit,
      stretchMilli: Math.round((directLength > 0 ? routeLength / directLength : 1) * COST_MILLI_SCALE),
      canvasGrowthPx,
      portDisplacementMilli: Math.round(portDisplacementPx * COST_MILLI_SCALE),
      legacyCoordinateDisplacement,
      stableCandidateOrdinal: ordinal,
    };
  }

  function columnBypass(edge, from, to, fromSide, toSide, start, end) {
    if (from.lane === to.lane || (fromSide !== 'right' && fromSide !== 'left')
      || edge.bias !== undefined || fixedGeometry || !independentAutomaticRoute(edge)
      || hasAuthoredLabelPlacement(edge)) return;
    const family = 'column-gap-corridor';
    const gap = HARD_ROUTE_RHYTHM.interior;
    let via;
    const down = from.cy < to.cy;
    if (fromSide === 'right' && toSide === (down ? 'top' : 'bottom')
        && (!down || layout.automaticSpacing) && bypassedStage(edge, from, to)) {
      // Turn beside the straight input in the first free column gutter.
      let right = to.x + to.width;
      let next = Infinity;
      for (const node of nodes.values()) {
        if (node.col === to.col && (node.cy - to.cy) * (node.cy - from.cy) < 0) right = Math.max(right, node.x + node.width);
        if (node.col > to.col) next = Math.min(next, node.x);
      }
      const x = Math.min(right + gap, (right + next) / 2);
      const y = end[1] + (down ? -gap : gap);
      return { family, via: [[x, start[1]], [x, y], [end[0], y]] };
    }
    if ((toSide === 'top' || toSide === (to.cx < from.cx ? 'right' : 'left'))
      && fromSide === (to.cx < from.cx ? 'left' : 'right') && hasStraightExit(edge, from, to)) {
      return { family, via: fanOuterTurn(from, to, start, end, toSide) };
    }
    if (from.col !== to.col) return;
    // Rise beside the intervening step and turn below the join. Keep the
    // caption on the inside so a second drop can pass on the right.
    if (layoutFeedback.joinProbe?.sharedDrops?.get(from.id)?.local && fromSide === 'right' && toSide === 'bottom'
        && scene.laneIndex.get(from.lane) > scene.laneIndex.get(to.lane) + 1) {
      const next = workflow.lanes[scene.laneIndex.get(to.lane) + 1];
      let right = Math.max(start[0], to.x + to.width);
      for (const node of nodes.values()) {
        if (node.col === to.col && node.cy > to.cy && node.cy < from.cy) right = Math.max(right, node.x + node.width);
      }
      const x = right + gap, y = end[1] + gap + LANE_LABEL_GAP;
      const points = [start, [x, start[1]], [x, y], [end[0], y], end];
      reservedApproaches.add(points);
      if (edge.label) candidateLabels.set(points, [x - workflowLabelWidth(edge.label, edge) / 2 - LANE_LABEL_GAP,
        laneTop(next.id) + (layout.laneTitleH + gap) / 2]);
      return { family, points };
    }
    if (fromSide === 'right' && toSide === 'top' && from.cy < to.cy
      && workflow.edges.some(link => link.from === edge.to && nodes.get(link.to)?.cy < from.cy
        && pathCache.get(link)?.points[0][0] >= to.x + to.width)) {
      // Enter from above when an upward return already leaves on the right.
      const x = Math.max(start[0], to.x + to.width) + gap;
      const y = end[1] - HARD_ROUTE_RHYTHM.direct;
      via = [[x, start[1]], [x, y], [end[0], y]];
    } else if (from.col === 0 && from.cy > to.cy && edge.label && fromSide === 'left' && toSide === 'left'
      && workflow.edges.some(link => link.to === edge.from && link.from !== edge.to)) {
      // Keep the return clear of the inputs on the other side of its source.
      const x = leftmostNodeEdge - gap;
      via = [[x, start[1]], [x, end[1]]];
    } else return;
    // Beside the vertical leg the caption clears the lane title and
    // stays inside the canvas even on a left-margin return.
    const points = [start, ...via, end];
    outsideStraightLabel(edge, points, 1, 1);
    return { family, via, points };
  }

  // Try a short side track before routing around the whole drawing. A
  // drop past busy lanes can label either end of the same clear shaft.
  function addLaneBypasses(candidates, edge, from, to, fromSide, toSide, start, end, bottomY) {
    if (!layout.automaticSpacing || layout.columnFrames || from.lane === to.lane) return;
    const { interior } = HARD_ROUTE_RHYTHM;
    const baseline = EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2;
    function bypass(points, x, y, family = 'vertical-bypass') {
      if (edge.label) candidateLabels.set(points, [x, y + baseline]);
      candidates.push({ family, points });
    }
    const right = fromSide === 'right';
    const sameSide = fromSide === toSide && (right || fromSide === 'left');
    const sideX = right ? Math.max(start[0], end[0]) + interior : Math.min(start[0], end[0]) - interior;
    const inset = right ? laneRight - sideX : sideX - layout.laneX;
    const clearance = sameSide && edge.label ? LANE_LABEL_GAP + workflowLabelWidth(edge.label, edge) / 2 : 0;
    // Enter a shared exit from below or climb past a final join's
    // occupied column. Both turns use the reserved last-lane footer.
    if (bottomBypass?.from === from.id && bottomBypass.to === to.id && fromSide === 'bottom') {
      const viaRight = from.cy > to.cy && toSide === 'right';
      const last = workflow.lanes.at(-1);
      const outer = layoutFeedback.joinProbe.recoveryJoins?.get(bottomBypass.outerJoin)?.length ?? 0;
      const y = laneTop(last.id) + laneHeight(last.id) - workflowLaneInset(last) - outer * layout.returnPitch;
      const x = viaRight ? rightmostNodeEdge + interior : end[0];
      if ((viaRight || toSide === 'bottom') && x <= laneRight - interior) {
        const turn = viaRight ? [[x, end[1]]] : [];
        // Keep the shortcut's caption by its arrow, separate from the
        // recovery captions on the enclosing tracks.
        const below = outer && workflow.lanes[scene.laneIndex.get(to.lane) + 1];
        const label = below ? [x, gapYBetween(to.lane, below.id)] : [(start[0] + x) / 2, y];
        const points = [start, [start[0], y], [x, y], ...turn, end];
        reservedApproaches.add(points);
        bypass(points, ...label, 'bottom-corridor');
      }
    }
    if (from.cy >= to.cy) {
      function climb(x, offset, bothSides = true) {
        const next = workflow.lanes[scene.laneIndex.get(to.lane) + 1];
        const y = gapYBetween(to.lane, next.id);
        const points = [start, [x, start[1]], [x, end[1]], end];
        bypass(points, x + offset, y);
        if (edge.label && bothSides) bypass(points.slice(), x - offset, y);
      }
      // Climb beside the column unless a shared recovery owns its
      // approaches. Label the far side first to leave room for a drop.
      if (sameSide && from.col === to.col && inset >= OUTER_TRACK_INSET && !layoutFeedback.joinProbe?.sharedDrops?.has(from.id)) {
        climb(sideX, right ? clearance : -clearance);
      }
      // Put a retry beside the outermost card, with its caption in
      // the first gutter below the target. Keep the outside fallback.
      if (edge.role === 'return' && sameSide && right && rightmostNodeEdge + 2 * interior <= laneRight) {
        const x = rightmostNodeEdge + interior;
        climb(x, -clearance, x + 2 * clearance <= laneRight);
      }
      // A backward handoff can turn above the first row of cards while
      // staying below the lane border.
      if (from.col > to.col && fromSide === 'top' && toSide === 'top' && to.lane === workflow.lanes[0].id) {
        candidates.push({ family: 'top-corridor',
          via: corridorViaY(start, end, fromSide, toSide, to.y - interior) });
      }
      // Turn up just beyond the destination column. The outside track
      // can then carry a longer drop past this return.
      if (fromSide === 'top' && toSide === 'right' && from.col < to.col
          && from.lane === workflow.lanes.at(-1).id && end[0] + 2 * interior <= laneRight) {
        candidates.push({ family: 'vertical-bypass',
          via: corridorViaX(start, end, fromSide, toSide, end[0] + interior) });
      }
      return;
    }
    const next = workflow.lanes[scene.laneIndex.get(from.lane) + 1];
    const targetRow = scene.laneIndex.get(to.lane);
    const previous = workflow.lanes[targetRow - 1];
    function rightEdge(includeSourceRow) {
      let right = -Infinity;
      for (const node of nodes.values()) {
        if (node.cy < to.cy && (node.cy > from.cy || (includeSourceRow && node.lane === from.lane))) {
          right = Math.max(right, node.x + node.width);
        }
      }
      return right;
    }
    // Keep exits on the approach side of a fork clear of its returns.
    // The farther exit passes beside the nearer one in the first gutter.
    const longExit = next.id !== to.lane && workflow.lanes[targetRow].variant === 'exception';
    const leftDrop = longExit && from.col > to.col;
    if (leftDrop && fromSide === 'left' && toSide === 'right') {
      const x = end[0] + interior;
      bypass([start, [x, start[1]], [x, end[1]], end], x, gapYBetween(from.lane, next.id));
    }
    // A condition wider than the gap between facing ports can still
    // sit on the shaft, without an extra turn to carry its caption.
    const span = end[0] - start[0];
    if (longExit && right && toSide === 'left' && edge.label
        && span >= 2 * interior && span < workflowLabelWidth(edge.label, edge)) {
      const x = (start[0] + end[0]) / 2;
      bypass([start, [x, start[1]], [x, end[1]], end], x, gapYBetween(from.lane, next.id));
    }
    // A handoff spanning busy lanes can turn through both gaps without
    // going past the frame. Only the intervening rows constrain its shaft.
    if (from.col !== to.col && fromSide === 'bottom' && toSide === 'top' && next.id !== to.lane) {
      const first = gapYBetween(from.lane, next.id);
      const last = gapYBetween(previous.id, to.lane);
      if (leftDrop) bypass([start, [start[0], first], [end[0], first], end], (start[0] + end[0]) / 2, first);
      const x = rightEdge(false) + interior;
      if (x > start[0] && x <= laneRight - interior) {
        bypass([start, [start[0], first], [x, first], [x, last], [end[0], last], end], (start[0] + x) / 2, first);
      }
    }
    if (fromSide === 'top') {
      // A straight return may divide the inter-lane gap. Try the free
      // space above the source row before going over the lane itself.
      candidates.push({ family: 'top-corridor',
        via: corridorViaY(start, end, fromSide, toSide, from.y - interior) });
      if (toSide === 'top' && next.id !== to.lane && from.col < to.col && independentAutomaticRoute(edge)) {
        // A compact final column can overlap the return shaft above.
        // Land off center to leave one clear track for the inner return.
        const x = rightEdge(true) + 2 * interior;
        if (x > to.cx && x <= to.x + to.width - interior && automaticPortClearance(edge, to, toSide)([x, to.y])) {
          const y = from.y - interior;
          bypass([start, [start[0], y], [x, y], [x, to.y]], (start[0] + x) / 2, y, 'top-corridor');
        }
      }
    }
    if (sameSide) {
      const x = sideX;
      const offset = right ? -clearance : clearance;
      const outer = right ? outsideRight : layout.laneX - OUTER_TRACK_INSET;
      const first = gapYBetween(from.lane, next.id);
      const tracks = inset < OUTER_TRACK_INSET ? [outer] : [x, outer];
      // An intervening row can extend beyond both endpoints. Try
      // the shaft beside that row before going outside the frame.
      if (right && next.id !== to.lane) {
        const inner = rightEdge(false) + interior;
        if (inner > x && inner <= laneRight - interior) tracks.push(inner);
      }
      for (const track of tracks) {
        const points = [start, [track, start[1]], [track, end[1]], end];
        // If two captions only just fit in the first gutter, try the
        // free side of the bypass before moving to a different gutter.
        if (edge.label && workflow.edges.some(other => {
          if (other.from !== from.id || !other.label || nodes.get(other.to)?.lane !== next.id) return false;
          const straight = pathCache.get(other)?.points;
          if (straight?.length !== 2 || straight[0][0] !== straight[1][0]) return false;
          const space = Math.abs(track + offset - straight[0][0])
            - (workflowLabelWidth(edge.label, edge) + workflowLabelWidth(other.label, other)) / 2;
          return space >= 0 && space < INLINE_LABEL_INSET;
        })) {
          bypass(points.slice(), track - offset, first);
        }
        bypass(points, track + offset, first);
        if (edge.label && next.id !== to.lane) {
          const last = gapYBetween(previous.id, to.lane);
          bypass(points.slice(), track + offset, last);
          bypass(points.slice(), track - offset, last);
        }
      }
    }
    // Separate a return entering the last lane from the shorter bypass.
    if ((fromSide === 'top' || fromSide === 'right') && toSide === 'bottom'
        && to.lane === workflow.lanes.at(-1).id) {
      const x = outsideRight + interior;
      const y = bottomY + EDGE_LABEL_HEIGHT;
      const top = start[1] - interior;
      const out = fromSide === 'top' ? [[start[0], top], [x, top]] : [[x, start[1]]];
      candidates.push({ family: 'outside-right', via: [...out, [x, y], [end[0], y]] });
    }
  }

  // Rising returns must nest in source order. Leave the inner shaft
  // and lower port free even when the farther source routes first.
  function nestedBottomReturn(edge, from, to, start, end, fromSide, toSide, bottomY) {
    const pitch = HARD_ROUTE_RHYTHM.interior;
    if (!layoutFeedback.bottomBypassProbe || !layout.automaticSpacing || layout.columnFrames
        || (toSide !== 'right' && toSide !== 'bottom')
        || from.lane !== workflow.lanes.at(-1).id || from.lane === to.lane || from.cx >= to.cx
        || to.height < 3 * pitch) return;
    const returns = workflow.edges.filter(other => {
      if (other.to !== to.id) return false;
      const source = nodes.get(other.from);
      return source?.lane === from.lane && source.cx < to.cx;
    });
    const sources = returns.map(other => nodes.get(other.from).cx);
    const enclosing = bottomBypass?.outerJoin === to.id;
    if ((!enclosing && sources.length < 2) || new Set(sources).size !== sources.length) return;
    const height = Math.max(EDGE_LABEL_HEIGHT, ...returns.filter(e => e.label).map(e => captionBox(e, [0, 0]).height));
    function labeledRun(points, x, y) {
      if (edge.label) candidateLabels.set(points, [x, y + EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2]);
      layoutFeedback.bottomBypassProbe.used = true;
      return { family: 'bottom-corridor', points };
    }
    // A short side cannot take three arrows. Reserve consecutive slots
    // on the bottom face and let the nearest source turn straight up.
    const inside = layoutFeedback.joinProbe?.recoveryJoins?.has(to.id);
    if (sources.length > 2 || inside) {
      if (toSide !== 'bottom' || to.width < (sources.length + 1) * pitch) return;
      const rank = sources.filter(x => x > from.cx).length;
      // Level zero runs beside the cards. A shortcut on level one
      // moves even the nearest return to level two, in the same port order.
      const level = enclosing ? rank + 2 : rank;
      if (fromSide !== (level ? 'bottom' : 'right')) return;
      const first = level ? [from.x + from.width - TRACK_PITCH_PX, start[1]] : start;
      const spacing = inside ? recoveryPortSpacing(to, sources.length, layoutFeedback.compact) : pitch;
      const left = Math.max(to.x + spacing, to.id === finalJoin?.id ? innerReturnX : 0);
      if (left + sources.length * spacing > to.x + to.width + 0.0001) return;
      const last = [left + rank * spacing, end[1]];
      if (!automaticPortClearance(edge, from, fromSide)(first) || !automaticPortClearance(edge, to, toSide)(last)) return;
      if (!level) return { family: 'horizontal-then-vertical', points: [first, [last[0], first[1]], last] };
      const y = inside ? from.y + from.height + level * layout.returnPitch
        : bottomY + height / 2 + (rank - 1) * (height + LANE_LABEL_GAP);
      return labeledRun([first, [first[0], y], [last[0], y], last], (first[0] + last[0]) / 2, y);
    }
    const outer = from.cx === Math.min(...sources);
    // A horizontal continuation occupies the middle of the right face.
    // Turn the nearer return into the bottom, leaving the lower side
    // port for the farther track without crossing the continuation.
    const occupied = workflow.edges.some(other => other.from === to.id
      && pathCache.get(other)?.points[0][0] === to.x + to.width);
    const bottom = occupied && !outer;
    if (toSide !== (bottom ? 'bottom' : 'right')) return;
    const port = bottom ? [to.cx + to.width / 4, end[1]]
      : [end[0], to.cy + (occupied ? pitch : (outer ? -pitch : pitch) / 2)];
    if (!automaticPortClearance(edge, to, toSide)(port)) return;
    const out = corridorStub(start, fromSide);
    const column = [...nodes.values()].filter(node => node.col === to.col && node.cy >= to.cy);
    const right = Math.max(...column.map(node => node.x + node.width));
    const x = (right + 2 * pitch >= laneRight ? outsideRight : right + pitch) + (outer ? pitch : 0);
    const y = bottomY + height / 2 + (outer ? Math.max(2 * TRACK_PITCH_PX, height + LANE_LABEL_GAP) : 0);
    const turn = port[1] + 2 * pitch;
    const finish = bottom ? [[x, turn], [port[0], turn]] : [[x, port[1]]];
    const points = joinRoutePoints(start, [out, [out[0], y], [x, y], ...finish], port);
    return labeledRun(points, (out[0] + x) / 2, y);
  }

  const reservedApproaches = new WeakSet();
  // Pass just the intervening card. Use a quarter of the crowded face
  // to keep its center port free for a straight handoff.
  function branchApproach(edge, from, to, fromSide, toSide) {
    const track = branchTracks?.get(from.id);
    if (track?.to !== to.id || fromSide !== toSide || fromSide !== (track.above ? 'top' : 'bottom')) return;
    const card = nodes.get(track.above ?? track.below);
    const start = anchor(from, fromSide), end = anchor(to, toSide);
    if (track.above) start[0] += from.width / 4;
    if (from.lane !== card.lane) end[0] -= to.width / 4;
    const y = track.above ? (laneTop(card.lane) + card.y) / 2
      : gapYBetween(card.lane, workflow.lanes[scene.laneIndex.get(card.lane) + 1].id);
    if (!automaticPortClearance(edge, from, fromSide)(start) || !automaticPortClearance(edge, to, toSide)(end)) return;
    const points = [start, [start[0], y], [end[0], y], end];
    reservedApproaches.add(points);
    if (edge.label) candidateLabels.set(points,
      [(start[0] + end[0]) / 2, y + EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2]);
    return { family: 'lane-gap-corridor', points };
  }

  // The farthest drop needs the lowest port. The aligned step can
  // share the top with a straight return leaving from its center.
  function recoveryApproach(edge, from, to, fromSide, toSide) {
    const fan = layoutFeedback.joinProbe?.sharedDrops?.get(to.id);
    if (!fan) return;
    const rank = fan.sources.indexOf(from.id);
    if (rank < 0) return;
    const count = fan.sources.length - 1;
    const pitch = HARD_ROUTE_RHYTHM.interior;
    const baseline = EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2;
    let points, caption;
    if (rank < count) {
      if (toSide !== 'left' || from.cx >= to.cx) return;
      const outer = rank < count - 1;
      const start = anchor(from, fromSide);
      // The shortcut through the lower row owns the middle port.
      if (fromSide === 'bottom' && branchTracks?.get(from.id)?.below) start[0] -= from.width / 4;
      const step = Math.max(pitch, (to.height - 2 * pitch) / Math.max(1, count - 1));
      const y = to.cy + ((count - 1) / 2 - rank) * step;
      let x = start[0];
      if (fromSide === 'bottom') {
        points = [start, [x, y], [to.x, y]];
      } else if (fromSide === (outer ? 'right' : 'left')) {
        // An alternative can already be using the direct downward port.
        start[1] += pitch;
        x += outer ? pitch : -pitch;
        points = [start, [x, start[1]], [x, y], [to.x, y]];
      } else return;
      caption = [x + (to.x - x) * (rank + 1) / (count + 1), y + baseline];
    } else {
      const row = scene.laneIndex.get(from.lane), endRow = scene.laneIndex.get(to.lane);
      if (fromSide !== 'bottom' || toSide !== 'top' || endRow <= row + 1) return;
      // Turn in the gaps above and below the intervening main-path card.
      const start = [from.x + pitch + LANE_LABEL_GAP, from.y + from.height];
      const end = [to.x + pitch + LANE_LABEL_GAP, to.y];
      const x = from.x - pitch;
      const first = gapYBetween(from.lane, workflow.lanes[row + 1].id);
      const last = gapYBetween(workflow.lanes[endRow - 1].id, to.lane);
      points = [start, [start[0], first], [x, first], [x, last], [end[0], last], end];
      if (edge.label) caption = [x - workflowLabelWidth(edge.label, edge) / 2 - LANE_LABEL_GAP, last + baseline];
    }
    if (!automaticPortClearance(edge, from, fromSide)(points[0])
        || !automaticPortClearance(edge, to, toSide)(points.at(-1))) return;
    reservedApproaches.add(points);
    if (edge.label) candidateLabels.set(points, caption);
    return { family: 'column-gap-corridor', points };
  }

  // Moving only the shaft leaves both horizontal arms on the old track.
  // Move the turns with it, allowing extra clearance for a heading or label.
  function addParallelTracks(plans, edge, from, to, start, end, fromSide, toSide, topY, bottomY) {
    const { interior, endpoint } = HARD_ROUTE_RHYTHM;
    const verticalStart = fromSide === 'top' || fromSide === 'bottom';
    const verticalEnd = toSide === 'top' || toSide === 'bottom';
    const shared = verticalEnd && to.width >= 4 * interior
      && workflow.edges.some(other => other !== edge && other.to === edge.to && !pathCache.has(other));
    for (let rank = 0; rank < layoutFeedback.parallelTracks; rank++) {
      const offset = rank * interior;
      if (rank) {
        for (const y of [topY - offset, bottomY + offset]) {
          if (y >= endpoint) plans.push({ family: 'parallel-row', via: corridorViaY(start, end, fromSide, toSide, y) });
        }
      }
      if (from.lane === to.lane) continue;
      const stub = interior + offset;
      for (const x of [layout.laneX - stub, outsideRight + offset]) {
        if (x < endpoint) continue;
        // A wrap arriving from the left or right takes the near slot first,
        // leaving the centre clear for the next, enclosing turn.
        let target = end;
        if (shared) {
          const slot = [to.cx + Math.sign(x - to.cx) * interior, end[1]];
          if (automaticPortClearance(edge, to, toSide)(slot)) target = slot;
        }
        for (const distance of [stub, stub + interior, stub + 2 * interior]) {
          const via = corridorViaX(start, target, fromSide, toSide, x, distance);
          if (!verticalStart) via.shift();
          if (!verticalEnd) via.pop();
          plans.push({ family: 'parallel-column', points: joinRoutePoints(start, via, target) });
          if (!verticalStart && !verticalEnd) break;
        }
      }
    }
  }

  function readableAutomaticCandidateSet(
    edge,
    from,
    to,
    start,
    end,
    fromSide,
    toSide,
    {
      ordinalOffset = 0,
      naturalFromSide = fromSide,
      naturalToSide = toSide,
    } = {},
  ) {
    const midX = (start[0] + end[0]) / 2;
    const { endpoint, interior } = HARD_ROUTE_RHYTHM;
    const laneGapY = from.lane === to.lane
      ? laneTop(from.lane) - interior
      : gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
    const topY = Math.max(endpoint, Math.min(laneTop(from.lane), laneTop(to.lane)) - interior);
    const bottomY = Math.max(
      laneTop(from.lane) + laneHeight(from.lane),
      laneTop(to.lane) + laneHeight(to.lane),
    ) + interior;
    const outsideLeft = layout.laneX - (layoutFeedback.parallelTracks ? interior : 20);
    const rawCandidates = [
      { family: 'facing-straight', via: [] },
      { family: 'horizontal-then-vertical', via: [[end[0], start[1]]] },
      { family: 'vertical-then-horizontal', via: [[start[0], end[1]]] },
      { family: 'lane-gap-corridor', via: corridorViaY(start, end, fromSide, toSide, laneGapY) },
      { family: 'column-gap-corridor', via: corridorViaX(start, end, fromSide, toSide, midX) },
      { family: 'outside-left', via: corridorViaX(start, end, fromSide, toSide, outsideLeft) },
      { family: 'outside-right', via: corridorViaX(start, end, fromSide, toSide, outsideRight) },
      { family: 'top-corridor', via: corridorViaY(start, end, fromSide, toSide, topY) },
      nestedBottomReturn(edge, from, to, start, end, fromSide, toSide, bottomY)
        ?? { family: 'bottom-corridor', via: corridorViaY(start, end, fromSide, toSide, bottomY) },
    ];
    const parallel = layoutFeedback.parallelTracks && independentAutomaticRoute(edge)
      && !hasAuthoredLabelPlacement(edge) && edge.bias === undefined;
    if (parallel) {
      addParallelTracks(rawCandidates, edge, from, to, start, end, fromSide, toSide, topY, bottomY);
    }
    if (craft && from.col === to.col && from.lane !== to.lane && independentAutomaticRoute(edge)) {
      const span = Math.abs(scene.laneIndex.get(from.lane) - scene.laneIndex.get(to.lane));
      if (edge.role === 'return' || (edge.role !== 'error' && span <= 3)) {
        const colLeft = Math.min(from.x, to.x);
        const colRight = Math.max(from.x + from.width, to.x + to.width);
        for (const offset of [interior, 2 * interior]) {
          rawCandidates.push(
            { family: 'column-gap-corridor', via: corridorViaX(start, end, fromSide, toSide, colLeft - offset) },
            { family: 'column-gap-corridor', via: corridorViaX(start, end, fromSide, toSide, colRight + offset) },
          );
        }
      }
    }
    const entry = nodes.get(layoutFeedback.joinProbe?.returns?.get(from.id));
    if (entry && from.lane === to.lane && fromSide === 'top' && toSide === 'top') {
      rawCandidates.push({ family: 'top-corridor',
        via: corridorViaY(start, end, fromSide, toSide, entry.y - HARD_ROUTE_RHYTHM.interior) });
    }
    addLaneBypasses(rawCandidates, edge, from, to, fromSide, toSide, start, end, bottomY);
    if (layout.stackExits.length && from.lane !== to.lane) {
      // Keep the original outside-right first for the canvas expansion fallback.
      const { interior, endpoint: wrapPitch } = HARD_ROUTE_RHYTHM;
      const firstX = rightmostNodeEdge + interior;
      const trackCount = Math.min(layout.stackExits.length, MAX_STACK_WRAP_TRACKS);
      for (let rank = 0; rank < trackCount; rank++) {
        const x = firstX + rank * wrapPitch;
        if (x >= outsideRight) break;
        // Match the bottom clearance to the wrap so adjacent turns stay separate.
        const stub = layoutFeedback.nestStackExits && toSide === 'bottom' ? x - rightmostNodeEdge : interior;
        rawCandidates.push({ family: 'outside-right', via: corridorViaX(start, end, fromSide, toSide, x, stub) });
      }
      // Turn clear of the widest stage before entering the biased lane gap.
      if (fromSide === 'left' && (toSide === 'top' || toSide === 'bottom')) {
        const x = leftmostNodeEdge - interior;
        for (const offset of STACK_GAP_OFFSETS) {
          const y = laneGapY + offset;
          rawCandidates.push({ family: 'lane-gap-corridor', via: [[x, start[1]], [x, y], [end[0], y]] });
        }
      }
    }
    rawCandidates.push(
      // A full 16px stub may put a cross-lane arrival through a lane title.
      // Try the existing hard minimum too; the same feasibility and route
      // interaction checks decide whether this opens a clear outer corridor.
      ...(layoutFeedback.reverseSourcePorts ? [{ family: 'outside-left-short-stubs', via: corridorViaX(start, end, fromSide, toSide, outsideLeft, HARD_ROUTE_RHYTHM.endpoint) },
      { family: 'outside-right-short-stubs', via: corridorViaX(start, end, fromSide, toSide, outsideRight, HARD_ROUTE_RHYTHM.endpoint) }] : []),
      // Offset tracks let several routes through one gap run side by side.
      ...EXTRA_GAP_OFFSETS.flatMap((offset) => [
        { family: 'lane-gap-corridor', via: corridorViaY(start, end, fromSide, toSide, laneGapY + offset) },
        { family: 'column-gap-corridor', via: corridorViaX(start, end, fromSide, toSide, midX + offset) },
      ]),
    );
    // Only facing vertical ports can turn into the gap without a side detour.
    const facingRows = from.cy < to.cy ? fromSide === 'bottom' && toSide === 'top'
      : fromSide === 'top' && toSide === 'bottom';
    if (from.lane === to.lane && facingRows && independentAutomaticRoute(edge)) {
      const [upper, lower] = from.cy < to.cy ? [from, to] : [to, from];
      const y = (upper.y + upper.height + lower.y) / 2;
      if (![...nodes.values()].some(node => node.lane === from.lane
        && node.y < y + interior && node.y + node.height > y - interior)) {
        rawCandidates.push({ family: 'interior-row-corridor', via: corridorViaY(start, end, fromSide, toSide, y) });
      }
    }
    const bypass = columnBypass(edge, from, to, fromSide, toSide, start, end);
    if (bypass) rawCandidates.push(bypass);
    const recovery = recoveryApproach(edge, from, to, fromSide, toSide);
    if (recovery) rawCandidates.push(recovery);
    const branch = branchApproach(edge, from, to, fromSide, toSide);
    if (branch) rawCandidates.push(branch);
    const rising = layoutFeedback.joinProbe?.rising;
    const entering = (edge === layout.topTracks?.[0] && from.lane === to.lane)
      || (rising?.entry === from.id && rising.from === to.id);
    const enclosing = edge === layout.topTracks?.[1] || (rising?.from === from.id && rising.to === to.id);
    // A retry within the skipped lane must clear the whole entry row
    // and approach from the left, leaving the top port for the descent.
    const aroundEntry = enclosing && from.lane === to.lane;
    if ((entering || enclosing) && fromSide === 'top' && toSide === (aroundEntry ? 'left' : 'top')) {
      const first = Math.min(...[...nodes.values()].map(node => node.y));
      const y = aroundEntry ? first - HARD_ROUTE_RHYTHM.interior
        : (layout.laneY + first + (entering ? 1 : -1) * layout.topPitch) / 2;
      const x = aroundEntry ? layout.laneX + OUTER_TRACK_INSET : end[0];
      const points = [start, [start[0], y], [x, y], ...(aroundEntry ? [[x, end[1]]] : []), end];
      if (!rising) reservedApproaches.add(points);
      if (edge.label) candidateLabels.set(points,
        [(start[0] + x) / 2, y + EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2]);
      rawCandidates.push({ family: 'top-corridor', points });
    }
    // Diagnostics also inspect the geometry of rejected candidates.
    for (const candidate of rawCandidates) {
      candidate.points ??= joinRoutePoints(start, candidate.via, end);
      // Test a skip on its reserved track before a caption in the next
      // gutter can rule out both bottom ports.
      if (candidate.family === 'bottom-corridor' && from.lane === to.lane
          && fromSide === 'bottom' && toSide === 'bottom' && Math.abs(from.col - to.col) >= 2) {
        const arch = centeredArch(edge, from, to, { points: candidate.points, fromSide, toSide });
        if (arch) candidate.points = arch;
      }
    }
    // Keep the mask on its own run instead of taking the neighbouring track.
    const fits = points => {
      if (parallel && edge.label && points.length >= 4) {
        const width = workflowLabelWidth(edge.label, edge);
        for (let i = 1; i < points.length - 2; i++) {
          const [x, y] = points[i], [u, v] = points[i + 1];
          if (y !== v || Math.abs(u - x) < width + interior) continue;
          candidateLabels.set(points, [(x + u) / 2, y + EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2]);
          if (readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) return true;
          candidateLabels.delete(points);
        }
      }
      return readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide);
    };
    const candidates = rawCandidates.map((candidate, ordinal) => ({
      ...candidate,
      ordinal: ordinalOffset + ordinal,
    })).filter(({ points }) => fits(points)).map((candidate) => ({
      ...candidate,
      cost: readableCandidateCost(
        edge,
        candidate.points,
        candidate.ordinal,
        naturalFromSide,
        naturalToSide,
      ),
    })).sort((left, right) => compareCost(left.cost, right.cost));
    return { rawCandidates, candidates, outsideRight };
  }

  // Remember the choice with the candidate so later routes see exactly the
  // box we paint, even if another candidate uses the same endpoints.
  const candidateLabels = new WeakMap();
  const fixedGeometry = preservesWorkflowAbsoluteGeometry(workflow);

  // A detour around a card has short horizontal arms. If the usual caption
  // hits a card or another label, try beside the vertical run, then in the
  // gap just beyond the source. Always recheck the whole labeled path.
  function verticalBypassIsFeasible(edge, points, from, to, fromSide, toSide) {
    const fits = () => readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide);
    if (fits()) return true;
    if (!edge.label || (points.length !== 4 && points.length !== 6)) return false;
    const middle = points.length / 2;
    const [x, y1] = points[middle - 1], [x2, y2] = points[middle];
    if (x !== x2 || (x > from.x && x < from.x + from.width)) return false;
    const half = workflowLabelWidth(edge.label, edge, true, craft) / 2;
    const side = Math.sign(x - from.cx);
    const offset = side * (half + 8);
    const gap = y2 > y1 ? from.y + from.height + HARD_ROUTE_RHYTHM.interior : from.y - HARD_ROUTE_RHYTHM.interior;
    const baseline = edgeLabelAscent - edgeLabelH / 2;
    for (const [lx, cy] of [[x + offset, (y1 + y2) / 2], [x - offset, gap]]) {
      // Leave the source's centre port open for a later direct continuation.
      if ((lx - from.cx) * side < half + 4) continue;
      if (cy - edgeLabelH / 2 < Math.min(y1, y2) + 6 || cy + edgeLabelH / 2 > Math.max(y1, y2) - 6
        || lx - half < 8 || lx + half > layout.laneX + layout.laneW - 8) continue;
      candidateLabels.set(points, [lx, cy + baseline]);
      if (fits()) return true;
    }
    candidateLabels.delete(points);
    return false;
  }

  // Place captions beside a segment. Key them by candidate points so a
  // rejected plan cannot move a label on any subsequently chosen path.
  function outsideStraightLabel(edge, points, offset, segment = 0) {
    if (!edge.label) return;
    const [x1, y1] = points[segment], [x2, y2] = points[segment + 1];
    if (y1 === y2) {
      const gap = 6;
      const y = offset > 0 ? y1 + edgeLabelAscent + gap : y1 - (edgeLabelH - edgeLabelAscent) - gap;
      candidateLabels.set(points, [(x1 + x2) / 2, y]);
    } else {
      const x = x1 + Math.sign(offset) * (workflowLabelWidth(edge.label, edge, true, craft) / 2 + 8);
      candidateLabels.set(points, [x, (y1 + y2) / 2]);
    }
  }

  function clearAlternative(edge, points, from, to, fromSide, toSide, captionGap) {
    const rect = candidateLabelRect(edge, points);
    if (rect && [...nodes.values()].some(node => rectsOverlap(node, rect, captionGap))) return false;
    if (!readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)
        || labelRouteClearanceDeficit(edge, points)) return false;
    const interaction = routeInteractionMetrics(edge, points);
    return !interaction.properCrossingCount && !interaction.unrelatedBendContactCount
      && !interaction.sharedCorridorPx && !interaction.parallelTrackDeficit;
  }

  // Center a crowded caption on the arch between the lane border
  // and the row of cards, including a reserved track below the row.
  function centeredArch(edge, from, to, { points, fromSide, toSide }) {
    if (!layout.automaticSpacing || layout.columnFrames || !edge.label || points.length !== 4
        || from.lane !== to.lane || fromSide !== toSide || !['top', 'bottom'].includes(fromSide)
        || !independentAutomaticRoute(edge) || hasAuthoredLabelPlacement(edge) || edge.bias !== undefined) return;
    const [start, , , end] = points;
    const top = laneTop(from.lane);
    const border = fromSide === 'top' ? top : top + laneHeight(from.lane);
    const y = (border + start[1]) / 2;
    const label = candidateLabelRect(edge, points);
    if (fromSide === 'top' && (label.y < top || label.y >= top + INLINE_LABEL_INSET)) return;
    if (start[1] !== end[1] || Math.abs(y - border) < label.height / 2 + INLINE_LABEL_INSET
        || Math.abs(end[0] - start[0]) < label.width + 2 * HARD_ROUTE_RHYTHM.interior) return;
    const arch = [start, [start[0], y], [end[0], y], end];
    candidateLabels.set(arch, [(start[0] + end[0]) / 2, y + EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2]);
    if (clearAlternative(edge, arch, from, to, fromSide, toSide, INLINE_LABEL_INSET)) return arch;
  }

  // Keep both ports and try each existing horizontal track. Prefer the
  // caption on the open side of the track, away from the nearer card.
  function singleLaneChange(edge, [start, first, , , last, end], { fromSide, toSide }) {
    const from = nodes.get(edge.from), to = nodes.get(edge.to);
    const x = (start[0] + end[0]) / 2;
    if (edge.label && workflowLabelWidth(edge.label, edge, true, craft) + 8 > Math.abs(end[0] - start[0])) return null;
    for (const y of [first[1], last[1]]) {
      const points = [start, [start[0], y], [end[0], y], end];
      const above = y - edgeLabelH + edgeLabelAscent - 8;
      const below = y + edgeLabelAscent + 8;
      const positions = y < (start[1] + end[1]) / 2 ? [below, above] : [above, below];
      for (const baseline of edge.label ? positions : [null]) {
        if (edge.label) candidateLabels.set(points, [x, baseline]);
        if (clearAlternative(edge, points, from, to, fromSide, toSide, 4)) return points;
      }
    }
    return null;
  }

  function directLabelPoint(edge, points) {
    let preferred = labelPoint(edge, points);
    if (craft && !edge.labelAt && points[0][1] === points[1][1]) {
      const dir = Math.sign(points[1][0] - points[0][0]);
      const arrowShift = dir * Math.max(0, Math.ceil((9 * workflowEdgeStrokeWidth(edge) - 10) / 2));
      preferred = [
        (points[0][0] + points[1][0]) / 2 - arrowShift + (edge.labelDx || 0),
        points[0][1] + (edgeLabelAscent - edgeLabelH / 2) + (edge.labelDy || 0),
      ];
    }
    if (!edge.label || !isReadableAutomaticRoute(edge) || fixedGeometry
      || points[0][1] !== points[1][1]) return preferred;
    const width = workflowLabelWidth(edge.label, edge, true, craft);
    const room = (Math.abs(points[1][0] - points[0][0]) - width) / 2 - 8;
    if (room < TRACK_PITCH_PX) return preferred;
    const [cx, y] = preferred;
    for (const offset of symmetricTrackOffsets(TRACK_PITCH_PX, Math.min(6, Math.floor(room / TRACK_PITCH_PX)))) {
      const x = cx + offset;
      // The overlap check adds 4px. Reserve the remaining 4px of the
      // preferred 8px clearance before comparing against bent alternatives.
      const rect = {
        x: x - width / 2 - 4, y: y - edgeLabelAscent - 4,
        width: width + 8, height: edgeLabelH + 8,
      };
      if (!routeClearsPlacedLabels(edge, points, rect) || !routeLabelClearsNodes(rect)
        || !routeClearsSceneLabelObstacles(points, rect)) continue;
      candidateLabels.set(points, [x, y]);
      return [x, y];
    }
    return preferred;
  }

  function workflowEdgeLabelPoint(edge, points, slide = false, chosen = null) {
    // Offsets move the label after its automatic position is chosen. An
    // explicit zero stays on that position. labelAt remains the absolute point.
    if (!edge.labelAt && (edge.labelDx !== undefined || edge.labelDy !== undefined)) {
      const bare = { ...edge };
      delete bare.labelDx;
      delete bare.labelDy;
      const [x, y] = workflowEdgeLabelPoint(bare, points);
      return [x + (edge.labelDx || 0), y + (edge.labelDy || 0)];
    }
    if (workflow.schema_version === 1) {
      if (edge.labelAt || Number.isInteger(edge.labelSegment) || points.length !== 3) {
        return labelPoint(edge, points);
      }
      const segmentLengths = [0, 1].map((index) => Math.hypot(
        points[index + 1][0] - points[index][0],
        points[index + 1][1] - points[index][1],
      ));
      const labelSegment = segmentLengths[0] >= segmentLengths[1] ? 0 : 1;
      const point = labelPoint({ ...edge, labelSegment }, points);
      if (points[labelSegment][0] === points[labelSegment + 1][0]) point[1] += 10;
      return point;
    }
    if (candidateLabels.has(points)) return candidateLabels.get(points);
    // On a long drop, use the first gutter for the caption so a
    // handoff in the intervening row can leave above its sibling.
    if (layoutFeedback.joinProbe?.drops?.has(edge.to) && points.length === 3 && points[0][1] === points[1][1]) {
      const from = nodes.get(edge.from), to = nodes.get(edge.to);
      const next = workflow.lanes[scene.laneIndex.get(from.lane) + 1];
      if (next && next.id !== to.lane && hasStraightExit(edge, from, to)) {
        return [points[1][0], gapYBetween(from.lane, next.id) + EDGE_LABEL_ASCENT - EDGE_LABEL_HEIGHT / 2];
      }
    }
    if (!edge.labelAt && !Number.isInteger(edge.labelSegment)
      && edge.labelDx === undefined && edge.labelDy === undefined
      && points.length === 2 && points[0][0] === points[1][0]) {
      // Center implicit v2 vertical labels in the corridor. Offsets are added
      // by the caller above, after this position is chosen.
      const x = points[0][0];
      let labelSide = 0;
      if (layoutFeedback.fanInLabelClearance && !fixedGeometry) {
        // On a failed-route retry, leave the shared arrival side open. The
        // label stays beside its own straight edge, with an 8px mask gap;
        // normal node, route, label and frame checks still decide feasibility.
        const incoming = workflow.edges.filter(other => other !== edge && other.to === edge.to)
          .map(other => nodes.get(other.from)?.cx)
          .filter(value => Number.isFinite(value) && Math.abs(value - x) > 4);
        if (incoming.length && incoming.every(value => value < x)) labelSide = 1;
        else if (incoming.length && incoming.every(value => value > x)) labelSide = -1;
      }
      return [x + labelSide * (workflowLabelWidth(edge.label, edge, true, craft) / 2 + 8),
        (points[0][1] + points[1][1]) / 2 + (craft ? edgeLabelAscent - edgeLabelH / 2 + 2 : 0)];
    }
    if (!edge.labelAt && !Number.isInteger(edge.labelSegment) && points.length === 2) {
      return directLabelPoint(edge, points);
    }
    if (edge.labelAt || Number.isInteger(edge.labelSegment) || points.length <= 2) {
      return labelPoint(edge, points);
    }
    const segments = points.slice(0, -1).map((point, index) => ({
      index,
      horizontal: Math.abs(points[index + 1][1] - point[1]) <= 0.0001,
      length: Math.hypot(
        points[index + 1][0] - point[0],
        points[index + 1][1] - point[1],
      ),
    })).sort((left, right) => (
      Number(right.horizontal) - Number(left.horizontal)
      || right.length - left.length
      || left.index - right.index
    ));
    const pointOn = (labelSegment) => {
      const point = labelPoint({ ...edge, labelSegment }, points);
      if (points[labelSegment][0] === points[labelSegment + 1][0]) point[1] += craft ? 10 + (edgeLabelAscent - edgeLabelH / 2) : 10;
      else if (craft) point[1] += 10 + (edgeLabelAscent - edgeLabelH / 2);
      else if (layout.automaticSpacing && !layout.columnFrames && nodes.get(edge.from).lane === nodes.get(edge.to).lane) {
        // On a skip above the row, leave room for both the frame and
        // pill strokes while keeping the mask at least 4px off its line.
        const rect = captionBox(edge, point);
        const inset = laneTop(nodes.get(edge.from).lane) + LANE_LABEL_GAP + 2 - rect.y;
        if (inset > 0 && rect.y + rect.height + inset <= points[labelSegment][1] - 4) point[1] += inset;
      }
      return point;
    };
    // The longest horizontal run is the preferred home, but a run shorter than
    // its label pushes the label onto a node, and the planner then detours the
    // whole edge to manufacture a longer run. When the preferred run is that
    // short, use the next run that keeps the label clear of every node and
    // inside one lane, off the lane dividers, before giving up on it.
    const { width } = captionBox(edge, [0, 0]);
    const clearOfNodes = point => {
      const rect = captionBox(edge, point);
      return ![...nodes.values()].some(node => rectsOverlap(rect, node, -2));
    };
    const insideOneLane = point => {
      const rect = captionBox(edge, point);
      return rect.x >= layout.laneX + 4 && rect.x + rect.width <= layout.laneX + layout.laneW - 4
        && asArray(workflow.lanes).some((lane, index) => {
          const top = laneTop(lane.id);
          return rect.y >= top + 4 && rect.y + rect.height <= top + laneHeight(index) - 4;
        });
    };
    const preferred = pointOn(segments[0]?.index ?? 0);
    const slideOffUnrelatedNode = (point, segmentIndex) => {
      const rectAt = (lx, ly) => captionBox(edge, [lx, ly]);
      const verticalGap = (rect, node) => {
        if (rect.y >= node.y + node.height) return rect.y - (node.y + node.height);
        if (node.y >= rect.y + rect.height) return node.y - (rect.y + rect.height);
        return 0;
      };
      const overlapX = (rect, node) => Math.min(rect.x + rect.width, node.x + node.width) - Math.max(rect.x, node.x);
      const tucked = (lx, ly) => {
        const rect = rectAt(lx, ly);
        return [...nodes.values()].some((node) => node.id !== edge.from && node.id !== edge.to
          && overlapX(rect, node) > 0 && verticalGap(rect, node) <= 8);
      };
      const coversPlacedLabel = (rect) => {
        for (const other of workflow.edges) {
          if (other === edge || !other.label || !Array.isArray(other.labelAt)) continue;
          const pinned = captionBox(other, other.labelAt);
          if (rectsOverlap(rect, pinned, -2)) return true;
        }
        for (const item of obstacleGrid.query(rectToBounds(rect))) {
          if (item.kind !== 'label' || item.edge === edge) continue;
          if (rectsOverlap(rect, item.rect, -2)) return true;
        }
        if (chosen) {
          for (const [other, otherPoint] of chosen) {
            if (other === edge || !other.label || !otherPoint) continue;
            const occupied = captionBox(other, otherPoint);
            if (rectsOverlap(rect, occupied, -2)) return true;
          }
        }
        return false;
      };
      const crowdsRoute = (rect) => {
        // The grid only returns cells this box touches. A route within the
        // 4px clearance can sit entirely in the next cell, so the lookup
        // reaches that far. The measurement below still uses the real segment.
        const clearancePx = 4;
        const bounds = rectToBounds(rect);
        for (const item of obstacleGrid.query({
          minX: bounds.minX - clearancePx, minY: bounds.minY - clearancePx,
          maxX: bounds.maxX + clearancePx, maxY: bounds.maxY + clearancePx,
        })) {
          if (item.kind !== 'route' || item.edge === edge) continue;
          const routePoints = item.routed?.points ?? [];
          for (let index = 0; index < routePoints.length - 1; index += 1) {
            const clearance = segmentRectClearance({
              start: routePoints[index],
              end: routePoints[index + 1],
            }, rect);
            if (clearance != null && clearance < clearancePx) return true;
          }
        }
        return false;
      };
      const coversHeading = (rect) => sceneLabelObstacles()
        .some((obstacle) => rectsOverlap(rect, obstacle));
      if (edge.labelDx !== undefined || edge.labelDy !== undefined || !tucked(point[0], point[1])) return point;
      const [start, end] = [points[segmentIndex], points[segmentIndex + 1]];
      const low = Math.min(start[0], end[0]);
      const high = Math.max(start[0], end[0]);
      const pad = 2;
      const candidates = [];
      for (const node of nodes.values()) {
        if (node.id === edge.from || node.id === edge.to) continue;
        candidates.push(node.x - pad - width / 2, node.x + node.width + pad + width / 2);
      }
      const open = candidates.filter((x) => {
        const rect = rectAt(x, point[1]);
        return x >= low && x <= high
          && !tucked(x, point[1]) && clearOfNodes([x, point[1]])
          && !coversPlacedLabel(rect) && !crowdsRoute(rect) && !coversHeading(rect);
      });
      if (!open.length) return point;
      open.sort((left, right) => Math.abs(left - point[0]) - Math.abs(right - point[0]) || left - right);
      return [open[0], point[1]];
    };
    if (!edge.label || !segments[0]?.horizontal) return preferred;
    if (segments[0].length >= width + 8) {
      return slide ? slideOffUnrelatedNode(preferred, segments[0].index) : preferred;
    }
    if (clearOfNodes(preferred)) return preferred;
    for (const segment of segments.slice(1)) {
      if (segment.length < 28) continue;
      const point = pointOn(segment.index);
      if (clearOfNodes(point) && insideOneLane(point)) return point;
    }
    return preferred;
  }

  return {
    routeClearsUnrelatedNodes, firstRouteNodeCollision, candidateLabelRect,
    sceneLabelObstacles, readableCandidateIsFeasible, readablePresetRejection,
    isReadableAutomaticRoute, independentAutomaticRoute, readableCandidateCost,
    readableAutomaticCandidateSet, workflowEdgeLabelPoint, captionBox, outsideStraightLabel, verticalBypassIsFeasible,
    centeredArch, singleLaneChange,
  };
}
