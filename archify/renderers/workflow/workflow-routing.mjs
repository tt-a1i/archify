import { channelRoute } from '../shared/side-channels.mjs';
import { chevronArrowhead, maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { CONNECTOR_CORNER_RADIUS } from '../shared/connector-style.mjs';
import { placeAutomaticLabels } from '../shared/automatic-labels.mjs';
import { throwDiagnosticError, withDiagnosticRecordingSuppressed } from '../shared/diagnostics.mjs';
import {
  alignAutomaticFacingPorts, anchor, automaticPortSpread, chosenSide, collectAmbiguousCorridors,
  collectArrowheadCollisions, hasAuthoredLabelPlacement, isFinitePoint, joinRoutePoints, labelPoint,
  legacyDefaultFromSide as defaultFromSide, legacyDefaultToSide as defaultToSide,
  normalizeRoutePoints, polylineBendContacts, polylinePath, rectsOverlap,
  routeHonorsEndpointSides, segmentIntersectsRect, segmentRectClearance,
} from '../shared/geometry.mjs';
import { shortestOrthogonalGridRoute } from '../shared/route-quality.mjs';
import { createSpatialGrid } from '../shared/spatial-grid.mjs';
import {
  EDGE_LABEL_HEIGHT, HARD_ROUTE_RHYTHM, INLINE_LABEL_INSET, LANE_LABEL_GAP, WORKFLOW_CRAFT_EDGE_HEIGHT,
  canonicalWorkflowGroups, groupFrame,
  resolvedNodeGroup, stableValueKey, workflowEdgeName, workflowEdgeStrokeWidth, workflowLabelWidth,
} from './workflow-layout.mjs';
import { preservesWorkflowAbsoluteGeometry } from './workflow-migration-geometry.mjs';
import { nestedReturnPoints } from './workflow-return-fan.mjs';
import {
  createWorkflowPinChecks, hasAbsoluteRoutePins, presentChannelPins, routeContainsChannelPin,
  routeMatchesPresetFamily,
} from './workflow-pins.mjs';
import {
  TRACK_PITCH_PX, compareCost, corridorViaX, createWorkflowRouteCandidates, properAxisCrossing, rectToBounds, routeBounds,
} from './workflow-route-candidates.mjs';

const ROUTE_COORDINATE_SCALE = 1000;
const CANDIDATE_ORDINALS = Object.freeze({
  sidePairStride: 9,
  portStride: 144,
  internalDetourBase: 10000,
  freeSpaceBase: 20000,
  bypassBase: 30000,
});
const FREE_SPACE_SEARCH_BUDGET = Object.freeze({ maximumObstacleCount: 200, maximumGridNodes: 25600 });
const OBSTACLE_CELL = 160;

function nodeGrid(nodes) {
  const grid = createSpatialGrid(OBSTACLE_CELL);
  for (const node of nodes.values()) {
    const bounds = rectToBounds(node);
    grid.insert(bounds, { kind: 'node', node, bounds });
  }
  return grid;
}

function indexRoute(grid, edge, routed, sequence, rect) {
  const bounds = routeBounds(routed.points);
  grid.insert(bounds, { kind: 'route', edge, routed, sequence, bounds });
  if (rect) grid.insert(rectToBounds(rect), { kind: 'label', edge, rect, sequence });
}

export class WorkflowLayoutFeedback extends Error {
  constructor(request) {
    super(`Workflow layout requires ${request.kind} feedback.`);
    this.name = 'WorkflowLayoutFeedback';
    this.request = request;
  }
}

// Automatic side selection: which sides an automatic one-bend route leaves and
// enters. Uses the shared side cache and the readable candidate set, so both are
// passed in rather than captured.
function createAutomaticSideSelection({
  workflow,
  readableSideCache,
  readableAutomaticCandidateSet,
  compareCost,
  oneBendCrossLaneVia,
}) {
  function legacyAutomaticOneBendSides(edge, from, to) {
    const automaticRoute = !edge.via && (!edge.route || edge.route === 'auto');
    const automaticFrom = !edge.fromSide || edge.fromSide === 'auto';
    const automaticTo = !edge.toSide || edge.toSide === 'auto';
    if (!automaticRoute || !automaticFrom || !automaticTo || from.lane === to.lane) return null;
    if (from.cx === to.cx || from.cy === to.cy) return null;
    const verticalFrom = to.cy < from.cy ? 'top' : 'bottom';
    const horizontalTo = to.cx < from.cx ? 'right' : 'left';
    const horizontalFrom = to.cx < from.cx ? 'left' : 'right';
    const verticalTo = to.cy < from.cy ? 'bottom' : 'top';
    const candidates = [
      { fromSide: verticalFrom, toSide: horizontalTo },
      { fromSide: horizontalFrom, toSide: verticalTo },
    ];

    return candidates.find(({ fromSide, toSide }) => {
      const start = anchor(from, fromSide);
      const end = anchor(to, toSide);
      return oneBendCrossLaneVia(edge, start, end, fromSide, toSide);
    }) || null;
  }

  function readableAutomaticSides(edge, from, to) {
    const automaticRoute = !edge.via
      && edge.channelX === undefined
      && edge.channelY === undefined
      && (!edge.route || edge.route === 'auto');
    const authoredFrom = edge.fromSide && edge.fromSide !== 'auto' ? edge.fromSide : null;
    const authoredTo = edge.toSide && edge.toSide !== 'auto' ? edge.toSide : null;
    if (!automaticRoute || (authoredFrom && authoredTo)) return null;
    if (readableSideCache.has(edge)) return readableSideCache.get(edge);

    const preferred = [];
    const legacyPreferred = legacyAutomaticOneBendSides(edge, from, to);
    if (legacyPreferred) preferred.push(legacyPreferred);
    preferred.push({
      fromSide: authoredFrom || defaultFromSide(from, to),
      toSide: authoredTo || defaultToSide(from, to),
    });
    const sideOrder = ['right', 'bottom', 'left', 'top'];
    for (const fromSide of authoredFrom ? [authoredFrom] : sideOrder) {
      for (const toSide of authoredTo ? [authoredTo] : sideOrder) {
        preferred.push({ fromSide, toSide });
      }
    }

    const seen = new Set();
    const sidePairs = [];
    for (const candidate of preferred) {
      if (authoredFrom && candidate.fromSide !== authoredFrom) continue;
      if (authoredTo && candidate.toSide !== authoredTo) continue;
      const key = `${candidate.fromSide}:${candidate.toSide}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sidePairs.push(candidate);
    }

    const naturalFromSide = authoredFrom || defaultFromSide(from, to);
    const naturalToSide = authoredTo || defaultToSide(from, to);
    const planFor = (candidate, pairOrdinal) => {
      const start = anchor(from, candidate.fromSide);
      const end = anchor(to, candidate.toSide);
      return {
        start,
        end,
        planned: readableAutomaticCandidateSet(
          edge,
          from,
          to,
          start,
          end,
          candidate.fromSide,
          candidate.toSide,
          {
            ordinalOffset: pairOrdinal * 9,
            naturalFromSide,
            naturalToSide,
          },
        ),
      };
    };

    const primary = sidePairs[0];
    if (primary) {
      const { planned } = planFor(primary, 0);
      if (planned.candidates.length) {
        readableSideCache.set(edge, primary);
        return primary;
      }
    }

    const candidates = [];
    for (const [pairOrdinal, candidate] of sidePairs.entries()) {
      const { planned } = planFor(candidate, pairOrdinal);
      candidates.push(...planned.candidates.map((route) => ({ ...route, ...candidate })));
    }
    candidates.sort((left, right) => compareCost(left.cost, right.cost));
    if (candidates.length) {
      const selected = {
        fromSide: candidates[0].fromSide,
        toSide: candidates[0].toSide,
      };
      readableSideCache.set(edge, selected);
      return selected;
    }
    readableSideCache.set(edge, null);
    return null;
  }

  function automaticOneBendSides(edge, from, to) {
    return workflow.schema_version === 2
      ? readableAutomaticSides(edge, from, to)
      : legacyAutomaticOneBendSides(edge, from, to);
  }
  return { automaticOneBendSides };
}

function sameLaneAutoVia(start, end) {
  if (start[0] === end[0] || start[1] === end[1]) return [];
  const midX = (start[0] + end[0]) / 2;
  return [[midX, start[1]], [midX, end[1]]];
}

export function createWorkflowRouter(scene, { acceptsFix }) {
  const {
    discoverFixes, layoutFeedback, workflow, sourceIndexes, layout, autoHeight, nodes,
    edgeIndexByEdge, gapYBetween,
  } = scene;

  const fixedGeometry = preservesWorkflowAbsoluteGeometry(workflow);
  const obstacleGrid = nodeGrid(nodes);
  let leftmostNodeEdge = Infinity;
  let rightmostNodeEdge = 0;
  for (const node of nodes.values()) {
    leftmostNodeEdge = Math.min(leftmostNodeEdge, node.x);
    rightmostNodeEdge = Math.max(rightmostNodeEdge, node.x + node.width);
  }
  let rightmostRoutedEdge = Number.NEGATIVE_INFINITY;

  // Routed endpoints per node, so the port search reads only the routes that touch
  // the node instead of walking every routed path.
  const nodeRoutes = new Map();

  const pathCache = new Map();
  const readableSideCache = new Map();

  const candidates = createWorkflowRouteCandidates(scene, {
    obstacleGrid, pathCache, leftmostNodeEdge, rightmostNodeEdge, automaticPortClearance,
  });
  const {
    routeClearsUnrelatedNodes, firstRouteNodeCollision, candidateLabelRect, sceneLabelObstacles,
    readableCandidateIsFeasible, readablePresetRejection, isReadableAutomaticRoute,
    independentAutomaticRoute, readableCandidateCost, readableAutomaticCandidateSet,
    workflowEdgeLabelPoint, captionBox, outsideStraightLabel, verticalBypassIsFeasible, centeredArch,
  } = candidates;

  // Bind route lookups before port allocation can evaluate any candidate.
  const pinChecks = createWorkflowPinChecks(scene, {
    clearStraightAutomaticPlan, pathCache, edgeSides, pathFor, labelRectFor,
    settleLabelSlides, firstRouteNodeCollision, candidateLabelRect, independentAutomaticRoute,
  }, acceptsFix);
  const {
    validateReadablePinnedGeometry, verifiedEdgeFix, verifiedPinRemovalAlternatives,
    conflictPinsFromRemovalSets, throwExplicitPinConflict, classifyFailedAutomaticCandidatePins,
  } = pinChecks;

  const { automaticOneBendSides } = createAutomaticSideSelection({
    workflow,
    readableSideCache,
    readableAutomaticCandidateSet,
    compareCost,
    oneBendCrossLaneVia,
  });

  // Filling the centre first leaves neither side of a 52px node enough
  // room for the counterflow. Test both paths together before reserving one.
  function reciprocalStraightPlan(edge, from, to) {
    if (fixedGeometry || (from.cy !== to.cy && from.cx !== to.cx)) return;
    const peers = workflow.edges.filter(e => e !== edge && (
      (e.from === edge.to && e.to === edge.from) || (e.from === edge.from && e.to === edge.to)
    ));
    const [other] = peers;
    if (peers.length !== 1 || other.from !== edge.to || pathCache.has(other) || !independentAutomaticRoute(other)
      || [edge, other].some(e => e.labelSegment !== undefined || e.bias !== undefined)) return;
    const horizontal = from.cy === to.cy;
    const axis = horizontal ? 1 : 0;
    const direction = Math.sign(horizontal ? to.cx - from.cx : to.cy - from.cy);
    const gap = Math.max(layout.craft && !horizontal ? 28 : HARD_ROUTE_RHYTHM.interior,
      3.5 * (workflowEdgeStrokeWidth(edge) + workflowEdgeStrokeWidth(other)));
    function plan(relation, a, b, offset) {
      const fromSide = defaultFromSide(a, b);
      const toSide = defaultToSide(a, b);
      const points = [anchor(a, fromSide), anchor(b, toSide)];
      for (const [index, node, side] of [[0, a, fromSide], [1, b, toSide]]) {
        const extent = horizontal ? node.height : node.width;
        if (extent / 2 - Math.abs(offset) < 16) return;
        points[index][axis] += offset;
        if (!automaticPortClearance(relation, node, side)(points[index])) return;
      }
      outsideStraightLabel(relation, points, offset);
      if (!readableCandidateIsFeasible(relation, points, a, b, fromSide, toSide)) return;
      const cost = readableCandidateCost(relation, points, -1, fromSide, toSide);
      if (cost.properCrossingCount || cost.sharedCorridorPx || cost.unrelatedBendContactCount
        || cost.labelRouteClearanceDeficit || cost.laterArrivalBlockCount || cost.parallelTrackDeficit) return;
      return { points, fromSide, toSide };
    }
    const primary = plan(edge, from, to, -direction * gap / 2);
    if (!primary) return;
    const reverse = plan(other, to, from, direction * gap / 2);
    if (reverse) return { ...primary, other, reverse };
  }

  function clearStraightAutomaticPlan(edge) {
    if (!independentAutomaticRoute(edge) || edge.from === edge.to) return null;
    // A return must not reserve the shared facing corridor before its main
    // relationship. It can still use a clear straight route in ordinary routing.
    if (edge.role !== 'main' && workflow.edges.some(other => (
      other.role === 'main' && other.from === edge.to && other.to === edge.from
      && !pathCache.has(other)
    ))) return null;
    // A labelSegment pin participates in placed-label conflict evidence, so
    // reserving a straight path for it first can change which edge owns the
    // corridor and scramble supportedFixes.
    if (edge.labelSegment !== undefined) {
      return null;
    }
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    const start = anchor(from, defaultFromSide(from, to));
    const end = anchor(to, defaultToSide(from, to));
    const aligned = Math.abs(start[0] - end[0]) < 0.0001 || Math.abs(start[1] - end[1]) < 0.0001;
    if (!aligned || !routeClearsUnrelatedNodes(edge, [start, end])) return null;
    const paired = reciprocalStraightPlan(edge, from, to);
    if (paired) return paired;
    // Facing centres are only a cheap filter. Port selection, labels and route
    // costs can still select a bent route; reserving that route first would let
    // a long branch displace a shorter one. Preview the ordinary planner and
    // reserve only its selected straight route, without registering obstacles.
    const hadSides = readableSideCache.has(edge);
    const previousSides = readableSideCache.get(edge);
    try {
      const plan = withDiagnosticRecordingSuppressed(() => readableAutomaticRoute(
        edge, from, to, edgeSides(edge), automaticPorts.get(edge),
      ));
      return plan.points.length === 2 ? plan : null;
    } catch (error) {
      // A preview does not own layout feedback or failure diagnostics. Let the
      // ordinary routing order establish them with its complete preceding scene.
      if (error instanceof WorkflowLayoutFeedback || Array.isArray(error?.archifyDiagnostics)) return null;
      throw error;
    } finally {
      if (hadSides) readableSideCache.set(edge, previousSides);
      else readableSideCache.delete(edge);
    }
  }

  function oneBendCrossLaneVia(edge, start, end, fromSide, toSide) {
    const fromVertical = fromSide === 'top' || fromSide === 'bottom';
    const toVertical = toSide === 'top' || toSide === 'bottom';
    if (fromVertical === toVertical) return null;

    const corner = fromVertical ? [start[0], end[1]] : [end[0], start[1]];
    const points = normalizeRoutePoints([start, corner, end]);
    if (points.length !== 3 || !routeHonorsEndpointSides(points, fromSide, toSide)) return null;

    const segmentsAreReadable = points.slice(0, -1).every((point, index) => (
      Math.hypot(
        points[index + 1][0] - point[0],
        points[index + 1][1] - point[1],
      ) >= 8
    ));
    if (!segmentsAreReadable || !routeClearsUnrelatedNodes(edge, points)) return null;
    return points.slice(1, -1);
  }

  // A drop or a local skip belongs inside the exception outline. Keep
  // the outside tracks of a return fan leading back to an earlier row.
  function insetBottomTrack(edge) {
    const last = workflow.lanes.at(-1);
    return layout.insetBottomTracks && (last.variant !== 'exception' || nodes.get(edge.to).lane === last.id);
  }

  // Only lower the two bends carrying the automatic label. A different
  // horizontal run (including a lane gap) must keep its original track.
  function lowerBottomBypass(edge, from, to, { points, fromSide, toSide, cost }) {
    if (insetBottomTrack(edge) || !layoutFeedback.bottomBypassProbe || !edge.label || points.length < 4 || !independentAutomaticRoute(edge)
      || hasAuthoredLabelPlacement(edge) || edge.bias !== undefined) return null;
    const lastLane = workflow.lanes.at(-1).id;
    const lastLaneBottom = scene.laneTop(lastLane) + scene.laneHeight(lastLane);
    for (let i = 1; i < points.length - 2; i += 1) {
      const [x, y] = points[i];
      const [endX, endY] = points[i + 1];
      if (y <= lastLaneBottom || y !== endY || points[i - 1][1] >= y || points[i + 2][1] >= y) continue;
      const label = candidateLabelRect(edge, points);
      const [lx, ly] = labelPoint({ labelSegment: i }, points);
      const craftCentered = layout.craft && lx === label.lx && ly + 13 === label.ly;
      if (!craftCentered && (lx !== label.lx || ly !== label.ly)) continue;

      const clearTop = lastLaneBottom + (workflow.layout?.mode === 'auto' ? 10 : 4);
      const delta = Math.max(0, clearTop - label.y);
      if (!delta || fixedGeometry) return null;
      const shifted = points.slice();
      shifted[i] = [x, y + delta];
      shifted[i + 1] = [endX, y + delta];
      if (candidateLabelRect(edge, shifted).y < clearTop
        || !readableCandidateIsFeasible(edge, shifted, from, to, fromSide, toSide)) return null;

      // Extra length is intentional. Protect each interaction independently
      // so a gain on one metric cannot hide a regression on another.
      const before = cost ?? readableCandidateCost(edge, points, 0, fromSide, toSide);
      const after = readableCandidateCost(edge, shifted, 0, fromSide, toSide);
      if (after.properCrossingCount > before.properCrossingCount
        || after.sharedCorridorPx > before.sharedCorridorPx
        || after.unrelatedBendContactCount > before.unrelatedBendContactCount
        || after.labelRouteClearanceDeficit > before.labelRouteClearanceDeficit) return null;
      layoutFeedback.bottomBypassProbe.used = true;
      return shifted;
    }
    return null;
  }

  function readableAutomaticVia(edge, from, to, start, end, fromSide, toSide) {
    const { rawCandidates, candidates, outsideRight } = readableAutomaticCandidateSet(
      edge,
      from,
      to,
      start,
      end,
      fromSide,
      toSide,
    );

    if (candidates.length) return candidates[0].points.slice(1, -1);
    const outsideRightCandidate = rawCandidates.find(({ family }) => family === 'outside-right');
    if (outsideRightCandidate) {
      const currentPoints = outsideRightCandidate.points;
      const labelRect = candidateLabelRect(edge, currentPoints);
      let outsideRightMinX = outsideRight;
      if (labelRect) {
        // Only obstacles whose box can reach the label rect can push the corridor.
        const labelQuery = {
          minX: labelRect.x - 4, minY: labelRect.y - 4,
          maxX: labelRect.x + labelRect.width + 4, maxY: labelRect.y + labelRect.height + 4,
        };
        for (const item of obstacleGrid.query(labelQuery)) {
          if (item.kind === 'node') {
            if (!rectsOverlap(labelRect, item.node, -2)) continue;
            const rightwardLabelDeficit = item.node.x + item.node.width - 2 - labelRect.x;
            if (rightwardLabelDeficit > 0) {
              outsideRightMinX = Math.max(outsideRightMinX, outsideRight + rightwardLabelDeficit * 2);
            }
          } else if (item.kind === 'label') {
            if (!rectsOverlap(labelRect, item.rect, -2)) continue;
            const rightwardLabelDeficit = item.rect.x + item.rect.width - 2 - labelRect.x;
            if (rightwardLabelDeficit > 0) {
              outsideRightMinX = Math.max(outsideRightMinX, outsideRight + rightwardLabelDeficit * 2);
            }
          } else if (item.kind === 'route') {
            const otherPoints = item.routed.points;
            for (let index = 0; index < otherPoints.length - 1; index += 1) {
              const clearance = segmentRectClearance({
                start: otherPoints[index],
                end: otherPoints[index + 1],
              }, labelRect);
              if (clearance == null || clearance + 0.0001 >= 4) continue;
              const rightwardLabelDeficit = Math.max(otherPoints[index][0], otherPoints[index + 1][0])
                + 4 - labelRect.x;
              if (rightwardLabelDeficit > 0) {
                outsideRightMinX = Math.max(outsideRightMinX, outsideRight + rightwardLabelDeficit * 2);
              }
            }
          }
        }
        // Before expanding right, try the space below a last-lane arrival
        // whose label straddles the target's bottom edge.
        if (outsideRightMinX > outsideRight && fromSide === 'right' && toSide === 'bottom'
          && to.lane === workflow.lanes.at(-1).id
          && labelRect.y < end[1] && labelRect.y + labelRect.height > end[1]) {
          const shifted = lowerBottomBypass(edge, from, to, { points: currentPoints, fromSide, toSide });
          if (shifted) return shifted.slice(1, -1);
        }
      }
      outsideRightMinX = Math.ceil(outsideRightMinX * ROUTE_COORDINATE_SCALE) / ROUTE_COORDINATE_SCALE;
      const rightmostPlacedX = Math.max(outsideRight, rightmostNodeEdge, rightmostRoutedEdge);
      let probeGrowth = Math.max(
        32,
        labelRect?.width ?? 0,
        rightmostPlacedX + 16 - outsideRightMinX,
      );
      let lastInfeasibleX = outsideRight;
      for (let probe = 0; probe < 7; probe += 1) {
        if (outsideRightMinX > outsideRight + 0.0001) {
          const expandedPoints = normalizeRoutePoints([
            start,
            ...corridorViaX(start, end, fromSide, toSide, outsideRightMinX),
            end,
          ]);
          if (readableCandidateIsFeasible(edge, expandedPoints, from, to, fromSide, toSide)) {
            let feasibleX = outsideRightMinX;
            let feasiblePoints = expandedPoints;
            let infeasibleX = lastInfeasibleX;
            for (let refinement = 0;
              refinement < 53 && feasibleX - infeasibleX > 0.001;
              refinement += 1) {
              const midpointX = Math.ceil(((infeasibleX + feasibleX) / 2) * ROUTE_COORDINATE_SCALE) / ROUTE_COORDINATE_SCALE;
              if (midpointX >= feasibleX - 0.0001) break;
              const midpointPoints = normalizeRoutePoints([
                start,
                ...corridorViaX(start, end, fromSide, toSide, midpointX),
                end,
              ]);
              if (readableCandidateIsFeasible(
                edge,
                midpointPoints,
                from,
                to,
                fromSide,
                toSide,
              )) {
                feasibleX = midpointX;
                feasiblePoints = midpointPoints;
              } else {
                infeasibleX = midpointX;
              }
            }
            return feasiblePoints.slice(1, -1);
          }
          lastInfeasibleX = outsideRightMinX;
        }
        outsideRightMinX = Math.ceil((outsideRightMinX + probeGrowth) * ROUTE_COORDINATE_SCALE) / ROUTE_COORDINATE_SCALE;
        probeGrowth *= 2;
      }
    }
    const hasRelevantAbsolutePin = Array.isArray(edge.labelAt)
      || [...pathCache.keys()].some((otherEdge) => (
        Array.isArray(otherEdge.labelAt) || hasAbsoluteRoutePins(otherEdge)
      ));
    if (hasRelevantAbsolutePin) classifyFailedAutomaticCandidatePins(edge, rawCandidates);
    const horizontallyFacing = (
      fromSide === 'right' && toSide === 'left' && end[0] > start[0]
    ) || (
      fromSide === 'left' && toSide === 'right' && start[0] > end[0]
    );
    if (horizontallyFacing && from.col !== to.col) {
      const fromCol = Math.min(from.col, to.col);
      const toCol = Math.max(from.col, to.col);
      const requiredRankGap = from.width / 2 + 32 + to.width / 2;
      const actualRankGap = layout.colXs[toCol] - layout.colXs[fromCol];
      if (actualRankGap + 0.0001 < requiredRankGap) {
        throw new WorkflowLayoutFeedback({
          kind: 'rank-gap-minimum',
          fromCol,
          toCol,
          minimum: Math.ceil(requiredRankGap * ROUTE_COORDINATE_SCALE) / ROUTE_COORDINATE_SCALE,
          edge: edge.id ?? null,
          from: edge.from,
          to: edge.to,
          attemptedCandidateFamilies: rawCandidates.map(({ family }) => family),
          candidateCount: rawCandidates.length,
        });
      }
    }
    if (from.lane !== to.lane && layout.laneGap < 32) {
      throw new WorkflowLayoutFeedback({
        kind: 'lane-gap-minimum',
        minimum: 32,
        edge: edge.id ?? null,
        from: edge.from,
        to: edge.to,
        attemptedCandidateFamilies: rawCandidates.map(({ family }) => family),
        candidateCount: rawCandidates.length,
      });
    }
    const message = `Workflow edge "${workflowEdgeName(edge)}" has no feasible readable-v2 automatic route.`;
    throwDiagnosticError(message, [{
      code: 'workflow/solver-budget-exhausted',
      severity: 'error',
      message,
      subject: {
        diagramType: 'workflow',
        edge: edge.id ?? null,
        from: edge.from,
        to: edge.to,
      },
      evidence: {
        attemptedCandidateFamilies: rawCandidates.map(({ family }) => family),
        candidateCount: rawCandidates.length,
      },
      supportedFixes: [],
    }]);
  }

  function verifiedGroupPlacementFix(edgeName, groupId) {
    const groupIndex = workflow.groups.findIndex(({ id }) => id === groupId);
    const group = workflow.groups[groupIndex];
    const members = (candidate) => groupFrame(workflow, candidate).members.join();
    const columns = Array.from({ length: group.toCol + 1 }, (_, col) => col)
      .filter((col) => col !== group.fromCol)
      .sort((a, b) => Math.abs(a - group.fromCol) - Math.abs(b - group.fromCol));
    for (const fromCol of columns) {
      const moved = { ...group, fromCol };
      // An overlapping group can own a newly framed node and hide the absorption.
      if (members(moved) !== members(group)) continue;
      const groups = canonicalWorkflowGroups({
        ...workflow, groups: workflow.groups.map((entry) => (entry === group ? moved : entry)),
      });
      // Distinct groups can share a label.
      if (workflow.nodes.some((node) => (
        resolvedNodeGroup(workflow, node)?.id !== resolvedNodeGroup({ groups }, node)?.id
      ))) continue;
      if (acceptsFix((document) => { document.groups[groupIndex].fromCol = fromCol; })) {
        return `set fromCol on group "${groupId}" to ${fromCol} so its label clears edge "${edgeName}"`;
      }
    }
    return null;
  }

  function readablePresetVia(edge, from, to, start, end, fromSide, toSide) {
    const preset = edge.route;
    let via;
    switch (preset) {
      case 'straight':
        via = [];
        break;
      case 'drop': {
        const y = gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
        via = [[start[0], y], [end[0], y]];
        break;
      }
      case 'outside-right': {
        const x = layout.laneX + layout.laneW + 12;
        via = [[x, start[1]], [x, end[1]]];
        break;
      }
      case 'return-left': {
        const x = Math.min(from.x, to.x) - 28;
        via = [[x, start[1]], [x, end[1]]];
        break;
      }
      case 'bottom-channel': {
        const y = Math.max(from.y + from.height, to.y + to.height) + 32;
        via = [[start[0], y], [end[0], y]];
        break;
      }
      case 'up-channel': {
        const y = Math.min(from.y, to.y) - 28;
        via = [[start[0], y], [end[0], y]];
        break;
      }
      default:
        return readableAutomaticVia(edge, from, to, start, end, fromSide, toSide);
    }
    const points = joinRoutePoints(start, via, end);
    if (readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)
      && routeMatchesPresetFamily(preset, points, from, to)) {
      return points.slice(1, -1);
    }
    const rejection = readablePresetRejection(edge, points, from, to, fromSide, toSide);
    const obstacle = rejection.obstacleNode
      ? `: ${rejection.segmentIndex === undefined ? 'its label' : `segment ${rejection.segmentIndex}`} intersects node "${rejection.obstacleNode}"`
      : '';
    const message = `Workflow edge "${workflowEdgeName(edge)}" cannot satisfy route preset "${preset}": candidate violates ${rejection.invariant}${obstacle}.`;
    const edgeIndex = workflow.edges.indexOf(edge);
    const authoredEdgeIndex = sourceIndexes.edges.get(edge);
    const edgeName = workflowEdgeName(edge);
    const supportedFixes = [];
    if (discoverFixes && rejection.invariant === 'edge-label node clearance' && edge.label
      && ['labelAt', 'labelDx', 'labelDy', 'labelSegment'].every((field) => edge[field] === undefined)) {
      for (let segment = 0; segment < Math.min(points.length - 1, 3); segment += 1) {
        const fix = verifiedEdgeFix(
          edge,
          `set labelSegment on edge "${edgeName}" to ${segment}`,
          (candidate) => { candidate.labelSegment = segment; },
        );
        if (fix) {
          supportedFixes.push(fix);
          break;
        }
      }
    }
    for (const candidatePreset of ['straight', 'drop', 'outside-right', 'return-left', 'bottom-channel', 'up-channel']) {
      if (candidatePreset === preset) continue;
      if (acceptsFix((document) => {
        document.edges[edgeIndex].route = candidatePreset;
      })) {
        supportedFixes.push(`set edge "${edgeName}" route to verified preset "${candidatePreset}"`);
      }
    }
    if (acceptsFix((document) => {
      delete document.edges[edgeIndex].route;
    })) {
      supportedFixes.push(`remove route from edge "${edgeName}" so readable-v2 can use its verified automatic candidate`);
    }
    if (rejection.compositionObstacle?.kind === 'group-label') {
      const fix = verifiedGroupPlacementFix(edgeName, rejection.compositionObstacle.id);
      if (fix) supportedFixes.push(fix);
    }
    throwDiagnosticError(message, [{
      code: 'workflow/route-preset-conflict',
      severity: 'error',
      message,
      subject: {
        diagramType: 'workflow',
        edge: edge.id ?? null,
        from: edge.from,
        to: edge.to,
        route: preset,
        path: `/edges/${authoredEdgeIndex}/route`,
      },
      evidence: {
        ...rejection,
        attemptedCandidateFamily: preset,
        points,
        fromSide,
        toSide,
        requiredEndpointStubPx: HARD_ROUTE_RHYTHM.endpoint,
        requiredInteriorSegmentPx: HARD_ROUTE_RHYTHM.interior,
        requiredDirectClearancePx: HARD_ROUTE_RHYTHM.direct,
      },
      supportedFixes,
    }]);
  }

  function routeVia(
    edge,
    from,
    to,
    start,
    end,
    fromSide,
    toSide,
    { validateReadablePreset = true } = {},
  ) {
    if (edge.via) return edge.via;
    const hasCoordinatePins = edge.channelX !== undefined || edge.channelY !== undefined;
    if (workflow.schema_version === 2
      && edge.route
      && edge.route !== 'auto'
      && !hasCoordinatePins
      && validateReadablePreset) {
      return readablePresetVia(edge, from, to, start, end, fromSide, toSide);
    }
    switch (edge.route || 'auto') {
      case 'straight':
        return [];
      case 'drop': {
        const y = edge.channelY ?? gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
        return [[start[0], y], [end[0], y]];
      }
      case 'outside-right': {
        const x = edge.channelX ?? layout.laneX + layout.laneW + 12;
        return [[x, start[1]], [x, end[1]]];
      }
      case 'return-left': {
        const x = edge.channelX ?? Math.min(from.x, to.x) - 28;
        return [[x, start[1]], [x, end[1]]];
      }
      case 'bottom-channel': {
        const y = edge.channelY ?? Math.max(from.y + from.height, to.y + to.height) + 32;
        return [[start[0], y], [end[0], y]];
      }
      case 'up-channel': {
        const y = edge.channelY ?? Math.min(from.y, to.y) - 28;
        return [[start[0], y], [end[0], y]];
      }
      case 'auto':
      default: {
        if (workflow.schema_version === 2) {
          if (edge.channelX !== undefined && edge.channelY !== undefined) {
            return [[edge.channelX, start[1]], [edge.channelX, edge.channelY], [end[0], edge.channelY]];
          }
          if (edge.channelX !== undefined) return [[edge.channelX, start[1]], [edge.channelX, end[1]]];
          if (edge.channelY !== undefined) return [[start[0], edge.channelY], [end[0], edge.channelY]];
          return readableAutomaticVia(edge, from, to, start, end, fromSide, toSide);
        }
        if (from.lane === to.lane) return sameLaneAutoVia(start, end);
        const oneBendVia = oneBendCrossLaneVia(edge, start, end, fromSide, toSide);
        if (oneBendVia) return oneBendVia;
        const y = gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
        return [[start[0], y], [end[0], y]];
      }
    }
  }

  const { returnFan } = layoutFeedback;
  const returnRank = edge => returnFan ? returnFan.order.indexOf(sourceIndexes.edges.get(edge)) : -1;

  function edgeSides(edge) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    const resolved = workflow.schema_version === 2 ? readableSideCache.get(edge) : null;
    if (resolved) return resolved;
    if (returnRank(edge) >= 0) return { fromSide: 'bottom', toSide: returnFan.side };
    const oneBendSides = automaticOneBendSides(edge, from, to);
    if (oneBendSides) return oneBendSides;
    if (workflow.schema_version === 2
      && layout.channelLabelEdgeKeys?.has(stableValueKey(edge))
      && !edge.fromSide
      && !edge.toSide) {
      return { fromSide: 'top', toSide: 'top' };
    }
    return {
      fromSide: chosenSide(edge.fromSide, defaultFromSide(from, to)),
      toSide: chosenSide(edge.toSide, defaultToSide(from, to)),
    };
  }

  // Drop is a relative family, not an absolute endpoint coordinate. Include it
  // in port allocation without changing the authored edge or shared v1 policy.
  const portOriginals = new Map();
  const portRelations = workflow.edges.map(edge => {
    if (!layoutFeedback.reverseSourcePorts || workflow.schema_version !== 2
      || edge.route !== 'drop' || hasAbsoluteRoutePins(edge) || edge.labelAt) return edge;
    const relative = { ...edge, route: 'auto' };
    portOriginals.set(relative, edge);
    return relative;
  });
  function allocatedPortSides(edge) {
    if (workflow.schema_version === 2 && edge.route === 'drop' && !hasAbsoluteRoutePins(edge)) {
      const down = nodes.get(edge.to).cy >= nodes.get(edge.from).cy;
      return { fromSide: chosenSide(edge.fromSide, down ? 'bottom' : 'top'),
        toSide: chosenSide(edge.toSide, down ? 'top' : 'bottom') };
    }
    return edgeSides(edge);
  }
  const automaticPorts = new Map([...automaticPortSpread(portRelations, nodes, {
    // In a stack all sources share an x coordinate. Give the nearest stage
    // the near end of the target's top edge so longer exits can pass outside.
    orderFor(edge, endpoint, side) {
      // Reverse the two departures so the near path turns inside the far one.
      if (endpoint === 'source' && returnRank(edge) >= 0) return -nodes.get(edge.to).cx;
      if (!layoutFeedback.nestStackExits || endpoint !== 'target' || side !== 'top') return;
      const from = nodes.get(edge.from), to = nodes.get(edge.to);
      if (from.lane === to.lane || from.cx === to.cx) return;
      return Math.sign(to.cx - from.cx) * (to.cy - from.cy);
    },
    // When a return and an exit face the same column, leave the outer
    // slot for the reserved arrival before allocating the local exit.
    compareTies(left, right) {
      const inner = layoutFeedback.joinProbe?.innerArrivals;
      return Number(inner?.get(right.from) === right.to) - Number(inner?.get(left.from) === left.to);
    },
    spacingFor(left, right) {
      if (portOriginals.has(left) || portOriginals.has(right)) {
        return Math.max(HARD_ROUTE_RHYTHM.interior,
          (workflowLabelWidth(left.label, left) + workflowLabelWidth(right.label, right)) / 2 + 8);
      }
      // A continuation that turns back along its input needs a full
      // track between the incoming arrow and the departing shaft.
      if (layout.automaticSpacing && scene.edgeSteps.get(left) < workflow.mainPath?.length
          && scene.edgeSteps.get(right) < workflow.mainPath?.length) return HARD_ROUTE_RHYTHM.interior;
      if (layout.craft && (nodes.get(left.from)?.lane !== nodes.get(left.to)?.lane
          || nodes.get(right.from)?.lane !== nodes.get(right.to)?.lane)) return 28;
      return 14;
    },
    sideFor: (edge, endpoint) => allocatedPortSides(portOriginals.get(edge) || edge)[endpoint === 'source' ? 'fromSide' : 'toSide'],
  })].map(([edge, ports]) => [portOriginals.get(edge) || edge, ports]));

  if (layoutFeedback.reverseSourcePorts) {
    for (const [edge, ports] of automaticPorts) {
      if (edge.from !== layoutFeedback.reverseSourcePorts || !ports.from) continue;
      const node = nodes.get(edge.from);
      const side = allocatedPortSides(edge).fromSide;
      const axis = side === 'left' || side === 'right' ? 1 : 0;
      ports.from = [...ports.from];
      ports.from[axis] = 2 * (axis === 0 ? node.cx : node.cy) - ports.from[axis];
    }
  }

  function automaticPortObstacles(edge, node, axis, center) {
    // A dot can use one track pitch. Reserving the full arrowhead slot
    // for it can exhaust a short face and force two ports only 7px apart.
    const minimum = layout.automaticSpacing && node.id === edge.from ? TRACK_PITCH_PX : 16;
    const occupied = [];
    for (const [other, routed] of nodeRoutes.get(node.id) ?? []) {
      for (const endpoint of ['from', 'to']) {
        if (other[endpoint] !== node.id) continue;
        const point = endpoint === 'from' ? routed.points[0] : routed.points.at(-1);
        const ownWidth = workflowEdgeStrokeWidth(edge);
        const otherWidth = workflowEdgeStrokeWidth(other);
        if (Math.abs(point[1 - axis] - center[1 - axis]) < 0.0001) {
          occupied.push({ coordinate: point[axis], clearance: Math.max(minimum, 3.5 * (ownWidth + otherWidth)) });
        }
      }
    }
    return occupied;
  }

  function automaticPortClearance(edge, node, side) {
    const verticalSide = side === 'left' || side === 'right';
    const axis = verticalSide ? 1 : 0;
    const center = anchor(node, side);
    const occupied = automaticPortObstacles(edge, node, axis, center);
    return point => occupied.every(({ coordinate, clearance }) => Math.abs(coordinate - point[axis]) >= clearance - 0.0001);
  }

  function automaticPortCandidates(edge, node, side, preferred, counterpart) {
    const independent = independentAutomaticRoute(edge);
    if ((!independent && !layoutFeedback.reverseSourcePorts)
      || !isReadableAutomaticRoute(edge) || edge.labelAt) return [preferred];
    const verticalSide = side === 'left' || side === 'right';
    const axis = verticalSide ? 1 : 0;
    const center = anchor(node, side);
    const occupied = automaticPortObstacles(edge, node, axis, center);
    const blocking = (point) => occupied.filter(({ coordinate, clearance }) => !(Math.abs(coordinate - point[axis]) >= clearance - 0.0001));
    if (!blocking(preferred).length) return [preferred];
    const candidates = [];
    const extent = verticalSide ? node.height : node.width;
    const direction = (verticalSide ? counterpart.cy : counterpart.cx) >= center[axis] ? 1 : -1;
    const departure = layout.automaticSpacing && verticalSide && node.id === edge.from;
    const recovery = edge.role === 'error' && (layoutFeedback.joinProbe?.recoveryJoins || layoutFeedback.joinProbe?.sharedDrops);
    // A descending branch can leave beside an incoming arrow. Use the
    // corner allowance for a dot so the two tracks can sit a full pitch apart.
    const drop = node.lane !== counterpart.lane && node.cy < counterpart.cy;
    const cornerGutter = departure ? (recovery || drop ? HARD_ROUTE_RHYTHM.endpoint : TRACK_PITCH_PX) : 16;
    const limit = extent / 2 - cornerGutter;
    // A 12px step skips the first 16px slot beside a straight arrival.
    // Two reciprocal turns need both slots on the same half of the face.
    const pitch = layoutFeedback.parallelTracks && !verticalSide ? HARD_ROUTE_RHYTHM.interior : TRACK_PITCH_PX;
    const lastOffset = Math.floor(limit / pitch) * pitch;
    function tryOffset(offset) {
      let nextClearOffset = Infinity;
      for (const sign of [direction, -direction]) {
        const point = [...center];
        point[axis] += sign * offset;
        const obstacles = blocking(point);
        if (!obstacles.length && !candidates.some((candidate) => candidate[axis] === point[axis])) candidates.push(point);
        let blockedUntil = offset;
        for (const { coordinate, clearance } of obstacles) {
          // Rounding can reach a clear coordinate before the exact interval end.
          const rounding = 2 * Number.EPSILON * Math.abs(coordinate)
            + 2 * Number.EPSILON * Math.abs(center[axis]) + 2 * Number.EPSILON * clearance;
          blockedUntil = Math.max(blockedUntil, sign * (coordinate - center[axis]) + clearance - 0.0001 - rounding);
        }
        nextClearOffset = Math.min(nextClearOffset, blockedUntil);
      }
      return nextClearOffset;
    }
    for (let offset = 0; offset <= limit;) {
      const nextClearOffset = tryOffset(offset);
      // Space a departure away from the incoming arrow. On a wide face
      // leave the middle tracks for the handoff and its label. Fall back
      // to the ordinary slots if the wider pair is occupied.
      if (!offset && layout.automaticSpacing && node.id === edge.from && limit > TRACK_PITCH_PX) {
        tryOffset(Math.min(limit, verticalSide ? HARD_ROUTE_RHYTHM.interior : 3 * TRACK_PITCH_PX));
      }
      if (candidates.length >= 2) return candidates.slice(0, 2);
      let nextOffset = offset + Math.max(pitch, offset * Number.EPSILON);
      const positive = center[axis] + offset, negative = center[axis] - offset;
      if (center[axis] + nextOffset === positive && center[axis] - nextOffset === negative) {
        // Skip repeated coordinates, not later usable ports. Keep the track pitch.
        const minimumStep = Math.min(Math.abs(positive), Math.abs(negative)) * Number.EPSILON / 2;
        nextOffset = Math.max(nextOffset, Math.ceil((offset + minimumStep) / pitch) * pitch);
      }
      // Earlier offsets remain inside an occupied interval on both sides.
      nextOffset = Math.min(Math.max(nextOffset, Math.ceil(nextClearOffset / pitch) * pitch), lastOffset);
      if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
      offset = nextOffset;
    }
    // A late change of side can stack arrows on a short face.
    // Try one full slot either side, clear of the rounded corners.
    if (!candidates.length && layout.automaticSpacing && independent && verticalSide
      && node.id === edge.to && extent / 2 >= HARD_ROUTE_RHYTHM.interior + HARD_ROUTE_RHYTHM.endpoint) {
      const straightArrival = [...(nodeRoutes.get(node.id) ?? [])].some(([other, route]) =>
        other.to === node.id && route.points.length === 2 && nodes.get(other.from).lane === node.lane);
      if (edge.role === 'error' || straightArrival) tryOffset(HARD_ROUTE_RHYTHM.interior);
    }
    // A clear slot can lie entirely between the last pitch and the corner gutter.
    if (layoutFeedback.portProbe && !candidates.length && limit > 0 && limit % TRACK_PITCH_PX !== 0
      && independent && !hasAuthoredLabelPlacement(edge)) {
      tryOffset(limit);
      if (candidates.length) layoutFeedback.portProbe.used = true;
    }
    return candidates.length ? candidates : [preferred];
  }

  function automaticEndpointRepairs(edge, selected, from, to, naturalFromSide, naturalToSide, narrowSlots = false) {
    if (!independentAutomaticRoute(edge)
      || ['labelSegment', 'bias'].some(field => edge[field] !== undefined)
      || selected.cost.properCrossingCount !== 0
      || (!selected.cost.sharedCorridorPx && !selected.cost.unrelatedBendContactCount)
      || selected.points.length < 3) return [];
    const corridorHits = (points) => [...pathCache].flatMap(([relation, routed]) => (
      collectAmbiguousCorridors({
        routedRelations: [{ relation: edge, points }, { relation, points: routed.points }],
        includeSharedEndpoints: () => true,
        minOverlapPx: workflow.layout?.mode === 'auto' ? 0 : 8,
        allowShortWorkflowTrunks: workflow.layout?.mode !== 'auto',
      })
    ));
    const originalHits = corridorHits(selected.points);
    const originalNeighbours = new Set(originalHits.map(hit => hit.right.relation));
    const contacts = selected.cost.unrelatedBendContactCount ? [...pathCache].flatMap(([other, routed]) => (
      [edge.from, edge.to].some(id => id === other.from || id === other.to)
        ? [] : polylineBendContacts(selected.points, routed.points)
    )) : [];
    const arrowRelation = relation => ({ ...relation, width: workflowEdgeStrokeWidth(relation) });
    const ownArrow = arrowRelation(edge);
    const incoming = [...(nodeRoutes.get(edge.to) ?? [])].map(([relation, routed]) => ({
      relation: arrowRelation(relation), points: routed.points,
    }));
    const repairs = [];
    for (const endpoint of ['from', 'to']) {
      const first = endpoint === 'from';
      const endpointIndex = first ? 0 : selected.points.length - 1;
      const segmentIndex = first ? 0 : selected.points.length - 2;
      const corner = selected.points[first ? 1 : selected.points.length - 2];
      const touchingCorner = contacts.some(point => Math.hypot(point[0] - corner[0], point[1] - corner[1]) <= 0.0001);
      if (!touchingCorner && !originalHits.some(hit => hit.leftSegment === segmentIndex)) continue;
      const node = first ? from : to;
      const side = first ? selected.fromSide : selected.toSide;
      const axis = side === 'left' || side === 'right' ? 1 : 0;
      const minimum = (axis ? node.y : node.x) + 16;
      const maximum = (axis ? node.y + node.height : node.x + node.width) - 16;
      // Keep the side, its perpendicular stub, and the existing corner gutter.
      // Small slides can separate source strokes or a source from an arrow even
      // when the normal 12px port-spread step cannot fit on a 52px node side.
      const offsets = [-8, 8, -10, 10];
      if (narrowSlots) {
        const ownFootprint = (first ? 0.5 : 3.5) * workflowEdgeStrokeWidth(edge);
        let slots = [[minimum, maximum]];
        for (const [relation, routed] of nodeRoutes.get(node.id) ?? []) {
          for (const otherEndpoint of ['from', 'to']) {
            if (relation[otherEndpoint] !== node.id) continue;
            const point = otherEndpoint === 'from' ? routed.points[0] : routed.points.at(-1);
            if (Math.abs(point[1 - axis] - selected.points[endpointIndex][1 - axis]) > 0.0001) continue;
            const radius = ownFootprint + (otherEndpoint === 'from' ? 0.5 : 3.5) * workflowEdgeStrokeWidth(relation);
            const low = point[axis] - radius, high = point[axis] + radius;
            slots = slots.flatMap(([start, end]) => high <= start || low >= end
              ? [[start, end]]
              : [[start, Math.min(end, low)], [Math.max(start, high), end]].filter(([a, b]) => b > a));
          }
        }
        offsets.push(...slots.map(([start, end]) => (start + end) / 2 - selected.points[endpointIndex][axis])
          .sort((a, b) => Math.abs(a) - Math.abs(b) || a - b).slice(0, 4));
      }
      for (const offset of offsets) {
        const points = selected.points.map(point => [...point]);
        points[endpointIndex][axis] += offset;
        points[first ? 1 : points.length - 2][axis] += offset;
        if (points[endpointIndex][axis] < minimum || points[endpointIndex][axis] > maximum) continue;
        const endpointFootprint = (first ? 0.5 : 3.5) * workflowEdgeStrokeWidth(edge);
        const clearPort = [...(nodeRoutes.get(node.id) ?? [])].every(([relation, routed]) => (
          ['from', 'to'].every(otherEndpoint => {
            if (relation[otherEndpoint] !== node.id) return true;
            const point = otherEndpoint === 'from' ? routed.points[0] : routed.points.at(-1);
            if (Math.abs(point[1 - axis] - points[endpointIndex][1 - axis]) > 0.0001) return true;
            const otherFootprint = (otherEndpoint === 'from' ? 0.5 : 3.5) * workflowEdgeStrokeWidth(relation);
            return Math.abs(point[axis] - points[endpointIndex][axis]) + 0.0001 >= endpointFootprint + otherFootprint;
          })
        ));
        if (!clearPort) continue;
        if (!readableCandidateIsFeasible(edge, points, from, to, selected.fromSide, selected.toSide)) continue;
        const cost = readableCandidateCost(edge, points, selected.cost.stableCandidateOrdinal, naturalFromSide, naturalToSide);
        if (cost.properCrossingCount !== 0
          || cost.unrelatedBendContactCount > selected.cost.unrelatedBendContactCount
          || cost.sharedCorridorPx > selected.cost.sharedCorridorPx
          || (cost.sharedCorridorPx === selected.cost.sharedCorridorPx
            && cost.unrelatedBendContactCount === selected.cost.unrelatedBendContactCount)) continue;
        if (corridorHits(points).some(hit => !originalNeighbours.has(hit.right.relation))) continue;
        if (collectArrowheadCollisions({
          routedRelations: [{ relation: ownArrow, points }, ...incoming],
          allowShortWorkflowTrunks: true,
        }).some(hit => hit.left.relation === ownArrow || hit.right.relation === ownArrow)) continue;
        repairs.push({ ...selected, points, cost });
      }
    }
    return repairs;
  }

  // The fixed center/offset tracks can miss the open space beside a column.
  // Only expand a severe vertical detour: try at most 24 nearby node-side tracks,
  // preserving the existing feasibility, port and interaction checks.
  function readableInternalDetourPlans(edge, selected, from, to, naturalFromSide, naturalToSide) {
    if (!independentAutomaticRoute(edge) || from.col !== to.col) return [];
    const length = selected.points.slice(1).reduce((sum, point, index) => sum
      + Math.abs(point[0] - selected.points[index][0]) + Math.abs(point[1] - selected.points[index][1]), 0);
    const direct = Math.abs(to.cx - from.cx) + Math.abs(to.cy - from.cy);
    if (length <= direct * 2 || length - direct <= 64) return [];
    const down = to.cy > from.cy;
    const fromSide = down ? 'bottom' : 'top';
    const toSide = down ? 'top' : 'bottom';
    const starts = automaticPortCandidates(edge, from, fromSide, anchor(from, fromSide), to);
    const ends = automaticPortCandidates(edge, to, toSide, anchor(to, toSide), from);
    const midX = (from.cx + to.cx) / 2;
    const lowY = Math.min(from.cy, to.cy);
    const highY = Math.max(from.cy, to.cy);
    const span = { start: [from.cx, from.cy], end: [to.cx, to.cy] };
    const blocked = node => node !== from && node !== to && segmentIntersectsRect(span, node);
    const canSlide = edge.label && !fixedGeometry && !hasAuthoredLabelPlacement(edge) && edge.bias === undefined
      && [...nodes.values()].some(blocked);
    const feasible = canSlide ? verticalBypassIsFeasible : readableCandidateIsFeasible;
    const { endpoint, direct: wide } = HARD_ROUTE_RHYTHM;
    const tracks = [...new Set([...nodes.values()]
      .filter(node => node.y <= highY && node.y + node.height >= lowY)
      .flatMap(node => {
        const right = node.x + node.width;
        const near = [node.x - endpoint, right + endpoint];
        return canSlide && blocked(node) ? [...near, node.x - wide, right + wide] : near;
      }))]
      .filter(x => x >= layout.laneX + 4 && x <= layout.laneX + layout.laneW - 4)
      .sort((a, b) => Math.abs(a - midX) - Math.abs(b - midX) || a - b).slice(0, 24);
    // A turn just past the card's bottom inset would follow the lane
    // outline. Extend the stubs into free space on inter-lane detours.
    const stub = HARD_ROUTE_RHYTHM.interior + (layout.automaticSpacing && from.lane !== to.lane ? LANE_LABEL_GAP : 0);
    const plans = [];
    for (const start of starts) for (const end of ends) for (const x of tracks) {
      const points = joinRoutePoints(start, corridorViaX(start, end, fromSide, toSide, x, stub), end);
      if (!feasible(edge, points, from, to, fromSide, toSide)) continue;
      plans.push({
        points, fromSide, toSide, family: 'internal-detour',
        cost: readableCandidateCost(edge, points, CANDIDATE_ORDINALS.internalDetourBase + plans.length, naturalFromSide, naturalToSide),
      });
    }
    return plans;
  }

  // For an aligned pair, try two tracks around the crossing route or the
  // intervening cards. Each face has at most five legal port probes.
  function crossingBypasses(edge, selected, from, to, naturalFromSide, naturalToSide) {
    const horizontal = from.cy === to.cy;
    const { properCrossingCount, sharedCorridorPx, unrelatedBendContactCount } = selected.cost;
    if (fixedGeometry || (!horizontal && from.cx !== to.cx)
      || !independentAutomaticRoute(edge) || hasAuthoredLabelPlacement(edge) || edge.bias !== undefined
      || (selected.points.length < 6 && !properCrossingCount && !sharedCorridorPx && !unrelatedBendContactCount)) return [];
    const a = [from.cx, from.cy], b = [to.cx, to.cy];
    const blockers = [];
    for (const [other, { points }] of pathCache) {
      if (points.length !== 2 || !properAxisCrossing(a, b, points[0], points[1])) continue;
      blockers.push(nodes.get(other.from), nodes.get(other.to));
    }
    const { direct, interior } = HARD_ROUTE_RHYTHM;
    let gap = direct;
    if (!blockers.length) {
      const span = { start: a, end: b };
      for (const node of nodes.values()) {
        if (node !== from && node !== to && segmentIntersectsRect(span, node)) blockers.push(node);
      }
      if (!blockers.length) return [];
      // Clear all the cards, including both endpoint stubs, without
      // overshooting into a phase heading or the next lane.
      blockers.push(from, to);
      gap = interior;
    }
    const tracks = horizontal ? [
      ['bottom', Math.max(...blockers.map(n => n.y + n.height)) + gap],
      ['top', Math.min(...blockers.map(n => n.y)) - gap],
    ] : [
      ['right', Math.max(...blockers.map(n => n.x + n.width)) + gap],
      ['left', Math.min(...blockers.map(n => n.x)) - gap],
    ];
    const axis = horizontal ? 0 : 1;
    function slots(node, side, direction) {
      const center = anchor(node, side);
      const limit = Math.max(0, (horizontal ? node.width : node.height) / 2 - interior);
      const near = direction * Math.min(2 * TRACK_PITCH_PX, limit);
      return [...new Set([0, near, -near, -limit, limit])].map(offset => {
        const point = [...center];
        point[axis] += offset;
        return point;
      }).filter(automaticPortClearance(edge, node, side));
    }
    const direction = Math.sign(b[axis] - a[axis]);
    const feasible = horizontal ? readableCandidateIsFeasible : verticalBypassIsFeasible;
    const plans = [];
    tracks: for (const [side, track] of tracks) {
      if (track < 0) continue;
      const corner = point => horizontal ? [point[0], track] : [track, point[1]];
      const ends = slots(to, side, -direction);
      for (const start of slots(from, side, direction)) {
        for (const end of ends) {
          const points = [start, corner(start), corner(end), end];
          if (!feasible(edge, points, from, to, side, side)) continue;
          const cost = readableCandidateCost(edge, points, CANDIDATE_ORDINALS.bypassBase + plans.length,
            naturalFromSide, naturalToSide);
          if (cost.properCrossingCount || cost.sharedCorridorPx || cost.unrelatedBendContactCount) continue;
          plans.push({ points, fromSide: side, toSide: side, cost });
          if (!cost.labelRouteClearanceDeficit && !cost.parallelTrackDeficit) continue tracks;
        }
      }
    }
    return plans;
  }

  // Fixed offset tracks can miss a free corridor around several occupied rows.
  // Search only after the cheaper automatic plans still collide; explicit route
  // pins, labelAt, labelSegment and bias keep their existing paths. Four side
  // pairs and explicit grid budgets bound work.
  function readableFreeSpacePlans(edge, selected, from, to, naturalFromSide, naturalToSide) {
    if (!independentAutomaticRoute(edge) || from.lane === to.lane
      || ['labelSegment', 'bias'].some(field => edge[field] !== undefined)
      || (!selected.cost.sharedCorridorPx && !selected.cost.properCrossingCount
        && !selected.cost.unrelatedBendContactCount)) return [];
    const obstacles = [];
    const add = (x, y, width, height, padding) => obstacles.push({
      x: x - padding, y: y - padding, width: width + padding * 2, height: height + padding * 2,
    });
    for (const node of nodes.values()) add(node.x, node.y, node.width, node.height, 8);
    sceneLabelObstacles();
    for (const item of obstacleGrid.query({ minX: 0, minY: 0,
      maxX: layout.laneX + layout.laneW + 64, maxY: autoHeight + 64 })) {
      if (item.kind === 'label' || item.kind === 'scene') {
        const rect = item.rect ?? item.obstacle;
        add(rect.x, rect.y, rect.width, rect.height, 4);
      } else if (item.kind === 'route' && item.edge !== edge) {
        for (let index = 1; index < item.routed.points.length; index += 1) {
          const a = item.routed.points[index - 1], b = item.routed.points[index];
          add(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), 8);
        }
      }
    }
    const down = to.cy > from.cy;
    const pairs = [
      { fromSide: down ? 'bottom' : 'top', toSide: down ? 'top' : 'bottom' },
      { fromSide: 'left', toSide: 'left' },
      { fromSide: 'right', toSide: 'right' },
      { fromSide: selected.fromSide, toSide: selected.toSide },
    ];
    const plans = [];
    const seen = new Set();
    for (const [ordinal, { fromSide, toSide }] of pairs.entries()) {
      const key = `${fromSide}:${toSide}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const start = automaticPortCandidates(edge, from, fromSide, anchor(from, fromSide), to)[0];
      const end = automaticPortCandidates(edge, to, toSide, anchor(to, toSide), from)[0];
      const candidate = shortestOrthogonalGridRoute({
        start, end, points: selected.points, obstacles, fromSide, toSide,
        clearance: 0, endpointStubPx: 16, bendPenaltyPx: 24,
        ...FREE_SPACE_SEARCH_BUDGET,
        // Keep nearby coordinate candidates: coalescing can erase a whole gap.
        // Workflow's feasibility check still rejects short or reversing segments.
        minimumSegmentPx: 0,
        accept(points) {
          if (!readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) return false;
          const cost = readableCandidateCost(edge, points, CANDIDATE_ORDINALS.freeSpaceBase + ordinal, naturalFromSide, naturalToSide);
          return !cost.properCrossingCount && !cost.unrelatedBendContactCount
            && !cost.sharedCorridorPx && !cost.labelRouteClearanceDeficit;
        },
      });
      if (!candidate) continue;
      plans.push({ points: candidate.points, fromSide, toSide, family: 'free-space',
        cost: readableCandidateCost(edge, candidate.points, CANDIDATE_ORDINALS.freeSpaceBase + ordinal, naturalFromSide, naturalToSide) });
    }
    return plans;
  }

  function stackExitPlan(edge, from, to, index, { lower, fan, turn, next }) {
    // The lowest source has the innermost rail. Each higher source turns
    // farther left and lower, arriving to the left of the occupied top ports.
    const rank = fan.indexOf(index) + 1;
    if (!rank && index !== lower) return;
    const { interior, endpoint, direct } = HARD_ROUTE_RHYTHM;
    const [start] = automaticPortCandidates(edge, from, 'left', anchor(from, 'left'), to);
    const toSide = rank ? 'top' : 'bottom';
    const end = automaticPortCandidates(edge, to, toSide, anchor(to, toSide), from)
      .sort((a, b) => a[0] - b[0])[0];
    const x = leftmostNodeEdge - interior - rank * endpoint;
    const y = scene.laneTop(from.lane) + scene.laneHeight(from.lane) + (rank + 1) * direct;
    const points = [start, [x, start[1]], [x, y]];
    if (index === lower) {
      const far = nodes.get(turn);
      const gap = (far.x + far.width + nodes.get(next).x) / 2;
      const below = Math.max(end[1], far.y + far.height) + interior;
      points.push([gap, y], [gap, below], [end[0], below]);
    } else {
      points.push([end[0], y]);
    }
    points.push(end);
    if (!readableCandidateIsFeasible(edge, points, from, to, 'left', toSide)) return;
    return { points, fromSide: 'left', toSide };
  }

  function readableAutomaticRoute(edge, from, to, primarySides, primaryPorts) {
    // Recovery already considered bottom clearance before expanding right.
    // Keep its fallback intact, including when a label offset is present.
    const finish = selected => ({
      points: selected.family === 'outside-right-recovery' ? selected.points
        : centeredArch(edge, from, to, selected) ?? lowerBottomBypass(edge, from, to, selected) ?? selected.points,
      fromSide: selected.fromSide,
      toSide: selected.toSide,
      crowded: selected.cost?.parallelTrackDeficit > 0 || selected.cost?.laneEscapePx > 0,
    });
    const rank = returnRank(edge);
    if (rank >= 0) {
      const points = nestedReturnPoints(from, to, primaryPorts, returnFan.side, rank, nodes);
      if (readableCandidateIsFeasible(edge, points, from, to, 'bottom', returnFan.side)) {
        return { points, fromSide: 'bottom', toSide: returnFan.side };
      }
    }
    const { passage } = layoutFeedback;
    const index = passage && sourceIndexes.edges.get(edge);
    if (passage) {
      const plan = stackExitPlan(edge, from, to, index, passage);
      if (plan) return finish(plan);
    }
    const authoredFrom = edge.fromSide && edge.fromSide !== 'auto' ? edge.fromSide : null;
    const authoredTo = edge.toSide && edge.toSide !== 'auto' ? edge.toSide : null;
    const sideOrder = ['right', 'bottom', 'left', 'top'];
    const sidePairs = [primarySides];
    for (const fromSide of authoredFrom ? [authoredFrom] : sideOrder) {
      for (const toSide of authoredTo ? [authoredTo] : sideOrder) {
        sidePairs.push({ fromSide, toSide });
      }
    }

    const naturalFromSide = authoredFrom || defaultFromSide(from, to);
    const naturalToSide = authoredTo || defaultToSide(from, to);
    const seen = new Set();
    const plans = [];
    const feedback = [];
    let firstFailure = null;
    // Spreading ports for provisional sides can offset an otherwise clear
    // facing pair. Keep the aligned route in the same feasibility/cost contest.
    // Error and return roles do not imply a detour when that corridor is clear.
    const alignedStart = automaticPortCandidates(edge, from, naturalFromSide, anchor(from, naturalFromSide), to)[0];
    const alignedEnd = automaticPortCandidates(edge, to, naturalToSide, anchor(to, naturalToSide), from)[0];
    const alignedPoints = [alignedStart, alignedEnd];
    if (!edge.fromSide && !edge.toSide && !edge.labelAt
      && readableCandidateIsFeasible(edge, alignedPoints, from, to, naturalFromSide, naturalToSide)) {
      plans.push({
        family: 'aligned-facing',
        points: alignedPoints,
        fromSide: naturalFromSide,
        toSide: naturalToSide,
        cost: readableCandidateCost(edge, alignedPoints, -1, naturalFromSide, naturalToSide),
      });
    }
    for (const candidateSides of sidePairs) {
      if (authoredFrom && candidateSides.fromSide !== authoredFrom) continue;
      if (authoredTo && candidateSides.toSide !== authoredTo) continue;
      const key = `${candidateSides.fromSide}:${candidateSides.toSide}`;
      if (seen.has(key)) continue;
      const pairOrdinal = seen.size;
      seen.add(key);
      const primary = pairOrdinal === 0;
      // On a nested return, a straight arrival shares its destination with
      // the returning arrows. Align the source only if its actual slot is free.
      const followTarget = returnFan && primary && primaryPorts?.to && from.lane === to.lane
        && independentAutomaticRoute(edge) && !hasAuthoredLabelPlacement(edge);
      const ports = followTarget ? { to: primaryPorts.to } : primaryPorts;
      const preferredStart = ports?.from && primary
        ? ports.from
        : anchor(from, candidateSides.fromSide);
      const preferredEnd = primaryPorts?.to && primary
        ? primaryPorts.to
        : anchor(to, candidateSides.toSide);
      // A side pin selects a face, not its midpoint. Keep the shared slot
      // and let the free end meet it instead of detouring around a tiny offset.
      if (primary && primaryPorts && !hasAuthoredLabelPlacement(edge)
        && !fixedGeometry) {
        const { fromSide, toSide } = candidateSides;
        const aligned = alignAutomaticFacingPorts(edge, from, to, preferredStart, preferredEnd,
          fromSide, toSide, ports, {
            accept: ([a, b]) => ports.from
              ? automaticPortClearance(edge, to, toSide)(b)
              : automaticPortClearance(edge, from, fromSide)(a),
          });
        const points = [aligned.start, aligned.end];
        if ((aligned.start !== preferredStart || aligned.end !== preferredEnd)
          && readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) {
          const cost = readableCandidateCost(edge, points, -1, naturalFromSide, naturalToSide);
          // On a conflict retry, don't let a centred straight line reclaim
          // another arrival's space. Prefer the spread target when the free
          // source can follow it without losing any higher-priority clearance.
          const centered = plans.at(-1);
          if (layoutFeedback.routeFirst?.length && ports.to && !ports.from
            && centered?.family === 'aligned-facing'
            && compareCost({ ...cost, portDisplacementMilli: 0 }, centered.cost) <= 0) plans.pop();
          plans.push({ family: 'aligned-facing', points, fromSide, toSide, cost });
        }
      }
      const starts = automaticPortCandidates(edge, from, candidateSides.fromSide, preferredStart, to);
      const ends = automaticPortCandidates(edge, to, candidateSides.toSide, preferredEnd, from);
      const [start] = starts;
      const [end] = ends;
      const planned = readableAutomaticCandidateSet(
        edge,
        from,
        to,
        start,
        end,
        candidateSides.fromSide,
        candidateSides.toSide,
        {
          ordinalOffset: pairOrdinal * CANDIDATE_ORDINALS.sidePairStride,
          naturalFromSide,
          naturalToSide,
        },
      );
      plans.push(...planned.candidates.map((candidate) => ({
        ...candidate,
        ...candidateSides,
      })));
      let portOrdinal = 0;
      for (const alternativeStart of starts) {
        for (const alternativeEnd of ends) {
          if (alternativeStart === start && alternativeEnd === end) continue;
          portOrdinal += 1;
          const alternative = readableAutomaticCandidateSet(edge, from, to, alternativeStart, alternativeEnd,
            candidateSides.fromSide, candidateSides.toSide, {
              ordinalOffset: pairOrdinal * CANDIDATE_ORDINALS.sidePairStride + portOrdinal * CANDIDATE_ORDINALS.portStride,
              naturalFromSide,
              naturalToSide,
            });
          plans.push(...alternative.candidates.map((candidate) => ({ ...candidate, ...candidateSides })));
          if (!alternative.candidates.length) {
            try {
              const via = withDiagnosticRecordingSuppressed(() => readableAutomaticVia(
                edge, from, to, alternativeStart, alternativeEnd, candidateSides.fromSide, candidateSides.toSide,
              ));
              const points = joinRoutePoints(alternativeStart, via, alternativeEnd);
              plans.push({
                family: 'outside-right-recovery', points, ...candidateSides,
                cost: readableCandidateCost(edge, points, pairOrdinal * CANDIDATE_ORDINALS.sidePairStride + portOrdinal * CANDIDATE_ORDINALS.portStride + 6, naturalFromSide, naturalToSide),
              });
            } catch (error) {
              if (error instanceof WorkflowLayoutFeedback) feedback.push({ error, pairOrdinal });
              else if (!firstFailure) firstFailure = error;
            }
          }
        }
      }
      if (planned.candidates.length) continue;
      try {
        const expandedVia = withDiagnosticRecordingSuppressed(() => readableAutomaticVia(
          edge,
          from,
          to,
          start,
          end,
          candidateSides.fromSide,
          candidateSides.toSide,
        ));
        const expandedPoints = joinRoutePoints(start, expandedVia, end);
        const outsideRightOrdinal = planned.rawCandidates.findIndex(({ family }) => (
          family === 'outside-right'
        ));
        const ordinal = pairOrdinal * CANDIDATE_ORDINALS.sidePairStride + Math.max(0, outsideRightOrdinal);
        plans.push({
          family: 'outside-right-recovery',
          ordinal,
          points: expandedPoints,
          cost: readableCandidateCost(
            edge,
            expandedPoints,
            ordinal,
            naturalFromSide,
            naturalToSide,
          ),
          ...candidateSides,
        });
      } catch (error) {
        if (error instanceof WorkflowLayoutFeedback) {
          feedback.push({ error, pairOrdinal });
        } else if (!firstFailure) {
          firstFailure = error;
        }
      }
    }

    plans.sort((left, right) => compareCost(left.cost, right.cost));
    if (plans.length) {
      // Before paying for a long outside detour, try the existing bounded port
      // slides on up to four otherwise viable plans with a false bend junction.
      // Pins never enter this repair; every slide keeps route and label checks.
      const touchingPlans = plans.filter(plan => plan.cost.unrelatedBendContactCount
        && !plan.cost.properCrossingCount).slice(0, 4);
      for (const plan of touchingPlans) {
        plans.push(...automaticEndpointRepairs(edge, plan, from, to, naturalFromSide, naturalToSide));
      }
      plans.sort((left, right) => compareCost(left.cost, right.cost));
      plans.push(...readableInternalDetourPlans(edge, plans[0], from, to, naturalFromSide, naturalToSide));
      plans.sort((a, b) => compareCost(a.cost, b.cost));
      const endpointRepairs = automaticEndpointRepairs(edge, plans[0], from, to, naturalFromSide, naturalToSide);
      const repairSeeds = plans[0].cost.sharedCorridorPx > 0
        ? plans.filter((plan, index) => plans.findIndex(other => (
          other.fromSide === plan.fromSide && other.toSide === plan.toSide
          && String(other.points[0]) === String(plan.points[0])
          && String(other.points.at(-1)) === String(plan.points.at(-1))
        )) === index).slice(0, 8) : [];
      // A crowded fan-out can exhaust the fixed corridor coordinates even with
      // distinct ports. Repair only interior segments of this automatic route;
      // One pass over at most eight seeds and six offsets bounds the search.
      // The 8px step clears a short reversed entry without moving the endpoint.
      for (const selected of repairSeeds) {
        if (selected.cost.sharedCorridorPx === 0) continue;
        const alternatives = [];
        for (let segment = 1; segment < selected.points.length - 2; segment += 1) {
          const a = selected.points[segment], b = selected.points[segment + 1];
          const axis = a[0] === b[0] ? 0 : 1;
          for (const offset of [-8, 8, -16, 16, -32, 32]) {
            const points = selected.points.map(point => [...point]);
            points[segment][axis] += offset;
            points[segment + 1][axis] += offset;
            if (!readableCandidateIsFeasible(edge, points, from, to, selected.fromSide, selected.toSide)) continue;
            const cost = readableCandidateCost(edge, points, selected.cost.stableCandidateOrdinal, naturalFromSide, naturalToSide);
            if (compareCost(cost, selected.cost) < 0) alternatives.push({ ...selected, points, cost });
          }
        }
        alternatives.sort((a, b) => compareCost(a.cost, b.cost));
        if (alternatives.length) plans.push(alternatives[0]);
      }
      plans.push(...endpointRepairs);
      plans.sort((a, b) => compareCost(a.cost, b.cost));
      // A corner repair can expose a usable port slot that the original route
      // could not reach. Try at most four measured gaps per endpoint, retaining
      // stroke/arrow footprints and every route/label feasibility check.
      if (plans[0].cost.sharedCorridorPx > 0) {
        plans.push(...automaticEndpointRepairs(edge, plans[0], from, to, naturalFromSide, naturalToSide, true));
        plans.sort((a, b) => compareCost(a.cost, b.cost));
      }
      const bypasses = crossingBypasses(edge, plans[0], from, to, naturalFromSide, naturalToSide);
      if (bypasses.length) {
        plans.push(...bypasses);
        plans.sort((a, b) => compareCost(a.cost, b.cost));
      }
      plans.push(...readableFreeSpacePlans(edge, plans[0], from, to, naturalFromSide, naturalToSide));
      plans.sort((a, b) => compareCost(a.cost, b.cost));
      // A departure between the fan's sources would cut across its left rails.
      // Use the best existing wrap on the opposite side for this retry.
      if (passage?.outer.includes(index)) {
        const wrap = plans.find(plan => plan.fromSide === 'right' && plan.toSide === 'bottom');
        if (wrap) return finish(wrap);
      }
      let selected = plans[0];
      if (independentAutomaticRoute(edge) && selected.points.length > 4
        && from.lane !== to.lane && from.col === to.col
        && ['labelSegment', 'bias'].every(field => edge[field] === undefined)) {
        const low = Math.max(from.x, to.x) + 16;
        const high = Math.min(from.x + from.width, to.x + to.width) - 16;
        const down = to.cy > from.cy;
        const fromSide = down ? 'bottom' : 'top';
        const toSide = down ? 'top' : 'bottom';
        const [, startY] = anchor(from, fromSide);
        const [, endY] = anchor(to, toSide);
        const clearsSourcePort = automaticPortClearance(edge, from, fromSide);
        const clearsTargetPort = automaticPortClearance(edge, to, toSide);
        for (const x of new Set([from.cx, to.cx, low, high])) {
          if (x < low || x > high) continue;
          const points = [[x, startY], [x, endY]];
          if (!clearsSourcePort(points[0]) || !clearsTargetPort(points[1])
            || !readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) continue;
          const cost = readableCandidateCost(edge, points, selected.cost.stableCandidateOrdinal,
            naturalFromSide, naturalToSide);
          if (compareCost(cost, selected.cost) < 0) selected = { points, fromSide, toSide, cost };
        }
      }
      return finish(selected);
    }

    const feedbackPriority = {
      'rank-gap-minimum': 0,
      'lane-gap-minimum': 1,
    };
    feedback.sort((left, right) => (
      (feedbackPriority[left.error.request?.kind] ?? 99)
        - (feedbackPriority[right.error.request?.kind] ?? 99)
      || left.pairOrdinal - right.pairOrdinal
    ));
    if (feedback.length) throw feedback[0].error;
    const authoredSideFields = [
      ...(authoredFrom ? ['fromSide'] : []),
      ...(authoredTo ? ['toSide'] : []),
    ];
    if (authoredSideFields.length) {
      const alternatives = verifiedPinRemovalAlternatives(
        edge,
        authoredSideFields,
        'so readable-v2 can replan the remaining endpoint-side pins',
      );
      const sourceAnchor = primaryPorts?.from || anchor(from, primarySides.fromSide);
      const targetAnchor = primaryPorts?.to || anchor(to, primarySides.toSide);
      const attemptedEvidence = firstFailure?.archifyDiagnostics?.[0]?.evidence || {};
      throwExplicitPinConflict(edge, 'readable route feasibility with authored endpoint sides', {
        conflictingPins: conflictPinsFromRemovalSets(
          edge,
          alternatives.removalSets,
          authoredSideFields,
        ),
        actualCoordinates: {
          sourceAnchor: [...sourceAnchor],
          targetAnchor: [...targetAnchor],
        },
        fromSide: primarySides.fromSide,
        toSide: primarySides.toSide,
        ...(attemptedEvidence.attemptedCandidateFamilies
          ? { attemptedCandidateFamilies: attemptedEvidence.attemptedCandidateFamilies }
          : {}),
        ...(attemptedEvidence.candidateCount !== undefined
          ? { candidateCount: attemptedEvidence.candidateCount }
          : {}),
      }, alternatives.supportedFixes);
    }
    if (firstFailure) throw firstFailure;
    throw new Error('readable-v2 automatic route enumeration produced no result');
  }

  function isReadableControlledRoute(edge) {
    return workflow.schema_version === 2 && (
      hasAbsoluteRoutePins(edge)
      || (edge.route && edge.route !== 'auto')
    );
  }

  function readableControlledRoute(edge, from, to) {
    const authoredFrom = edge.fromSide && edge.fromSide !== 'auto' ? edge.fromSide : null;
    const authoredTo = edge.toSide && edge.toSide !== 'auto' ? edge.toSide : null;
    const naturalFromSide = authoredFrom || defaultFromSide(from, to);
    const naturalToSide = authoredTo || defaultToSide(from, to);
    const sideOrder = ['right', 'bottom', 'left', 'top'];
    const preferredPairs = [{
      fromSide: naturalFromSide,
      toSide: naturalToSide,
    }];
    for (const fromSide of authoredFrom ? [authoredFrom] : sideOrder) {
      for (const toSide of authoredTo ? [authoredTo] : sideOrder) {
        preferredPairs.push({ fromSide, toSide });
      }
    }

    const seen = new Set();
    const sidePairs = preferredPairs.filter(({ fromSide, toSide }) => {
      if (authoredFrom && fromSide !== authoredFrom) return false;
      if (authoredTo && toSide !== authoredTo) return false;
      const key = `${fromSide}:${toSide}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const absolutePins = hasAbsoluteRoutePins(edge);
    // Relative presets constrain the route family and endpoint directions, not
    // one shared center point. Reuse the already measured spread only on its
    // matching side; absolute geometry retains its original anchors.
    const ports = absolutePins ? null : automaticPorts.get(edge);
    const portSides = ports ? allocatedPortSides(edge) : null;
    const candidates = [];
    const diagnosticCandidates = [];
    const materializedCandidates = [];
    for (const [ordinal, { fromSide, toSide }] of sidePairs.entries()) {
      const start = ports?.from && fromSide === portSides.fromSide ? ports.from : anchor(from, fromSide);
      const end = ports?.to && toSide === portSides.toSide ? ports.to : anchor(to, toSide);
      const via = routeVia(
        edge,
        from,
        to,
        start,
        end,
        fromSide,
        toSide,
        { validateReadablePreset: false },
      );
      const authoredPoints = [start, ...via, end];
      const points = absolutePins
        ? authoredPoints
        : normalizeRoutePoints(authoredPoints);
      const materialized = { points, fromSide, toSide, ordinal };
      materializedCandidates.push(materialized);
      if (points.length >= 2
        && points.every((point) => (
          Array.isArray(point) && point.length === 2 && isFinitePoint(...point)
        ))
        && routeHonorsEndpointSides(points, fromSide, toSide)) {
        diagnosticCandidates.push(materialized);
      }
      if (!readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) continue;
      if (edge.route && edge.route !== 'auto' && !routeMatchesPresetFamily(
        edge.route,
        points,
        from,
        to,
      )) continue;
      if (presentChannelPins(edge).some((field) => (
        !routeContainsChannelPin(points, field, edge[field])
      ))) continue;
      candidates.push({
        points,
        fromSide,
        toSide,
        cost: readableCandidateCost(
          edge,
          points,
          ordinal,
          naturalFromSide,
          naturalToSide,
        ),
      });
    }
    candidates.sort((left, right) => compareCost(left.cost, right.cost));
    if (candidates.length) return candidates[0];

    // Absolute geometry is authoritative even when it is invalid. Preserve the
    // best endpoint-side inference so validation can diagnose the authored
    // segment or preset that actually failed instead of silently falling back to
    // default sides and changing the route's meaning.
    if (absolutePins) {
      return diagnosticCandidates[0] || materializedCandidates[0] || null;
    }

    // Preset-only routes retain their dedicated typed conflict (and verified
    // alternative search) when exhaustive side inference found no valid plan.
    const fallback = materializedCandidates[0];
    if (!fallback) return null;
    const fallbackVia = readablePresetVia(
      edge,
      from,
      to,
      fallback.points[0],
      fallback.points.at(-1),
      fallback.fromSide,
      fallback.toSide,
    );
    return {
      ...fallback,
      points: normalizeRoutePoints([
        fallback.points[0],
        ...fallbackVia,
        fallback.points.at(-1),
      ]),
    };
  }

  // Registering a routed path also publishes it and the routing-measured label
  // box to the grid.
  let obstacleSequence = 0;
  function registerRouted(edge, routed) {
    pathCache.set(edge, routed);
    // Repair suggestions need the rendered label even on a partial plan.
    // Publish only the offset-free box that routing measured.
    const index = edgeIndexByEdge.get(edge);
    const label = index === undefined ? null : labelRectFor(edge, index);
    const published = label && candidateLabelRect(edge, routed.points);
    indexRoute(obstacleGrid, edge, routed, obstacleSequence++, published);
    for (const [x] of routed.points) rightmostRoutedEdge = Math.max(rightmostRoutedEdge, x);
    for (const end of ['from', 'to']) {
      const nodeId = edge[end];
      if (nodeId === undefined || nodeId === null) continue;
      let byEdge = nodeRoutes.get(nodeId);
      if (!byEdge) { byEdge = new Map(); nodeRoutes.set(nodeId, byEdge); }
      byEdge.set(edge, routed);
    }
    if (published) {
      rightmostRoutedEdge = Math.max(rightmostRoutedEdge, published.x + published.width);
    }
    return routed;
  }

  // A through route may cross an intervening exception lane. A turn
  // beyond both endpoints, inside that lane, is an avoidable detour.
  const exceptions = workflow.lanes.filter(lane => lane.variant === 'exception');
  function detoursIntoException(edge, from, to, points) {
    if (edge.role === 'error' || points.length < 3 || layout.columnFrames) return false;
    return exceptions.some(({ id }) => {
      const top = scene.laneTop(id), bottom = top + scene.laneHeight(id);
      if (Math.max(from.cy, to.cy) >= top && Math.min(from.cy, to.cy) <= bottom) return false;
      return points.some(([x, y]) => y > top && y < bottom && x > layout.laneX && x < layout.laneX + layout.laneW);
    });
  }

  function pathFor(edge, automaticPlan = null) {
    if (pathCache.has(edge)) return pathCache.get(edge);
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (layout.channels) {
      const plan = channelRoute(layout.channels.get(edge), from, to);
      readableSideCache.set(edge, { fromSide: plan.fromSide, toSide: plan.toSide });
      return registerRouted(edge, { d: polylinePath(plan.points), points: plan.points, label: plan.label });
    }
    if (isReadableControlledRoute(edge)) {
      const planned = readableControlledRoute(edge, from, to);
      if (planned) {
        readableSideCache.set(edge, {
          fromSide: planned.fromSide,
          toSide: planned.toSide,
        });
        const routed = { d: polylinePath(planned.points), points: planned.points };
        return registerRouted(edge, routed);
      }
    }
    const ports = automaticPorts.get(edge);
    const { fromSide, toSide } = edgeSides(edge);
    if (isReadableAutomaticRoute(edge)) {
      const planned = automaticPlan || readableAutomaticRoute(
        edge,
        from,
        to,
        { fromSide, toSide },
        ports,
      );
      // Only committed routes count, never a straight reservation preview.
      if (layoutFeedback.trackProbe && (planned.crowded || detoursIntoException(edge, from, to, planned.points))) {
        layoutFeedback.trackProbe.index ??= sourceIndexes.edges.get(edge);
      }
      readableSideCache.set(edge, {
        fromSide: planned.fromSide,
        toSide: planned.toSide,
      });
      const routed = { d: polylinePath(planned.points), points: planned.points };
      return registerRouted(edge, routed);
    }
    const start = ports?.from || anchor(from, fromSide);
    const end = ports?.to || anchor(to, toSide);
    const authoredPoints = [start, ...routeVia(edge, from, to, start, end, fromSide, toSide), end];
    const points = workflow.schema_version === 2 && !hasAbsoluteRoutePins(edge)
      ? normalizeRoutePoints(authoredPoints)
      : authoredPoints;
    const routed = { d: polylinePath(points), points };
    return registerRouted(edge, routed);
  }

  // The label rectangle follows from the routed path, which is fixed once it is
  // cached; keying on that object means a re-routed edge gets a fresh rectangle.
  const LABEL_RECT_CACHE = new WeakMap();
  let settledSlides = null;

  function labelRectFor(edge, relationIndex) {
    if (!edge.label || !nodes.has(edge.from) || !nodes.has(edge.to)) return null;
    const routed = pathFor(edge);
    const settled = settledSlides?.get(edge);
    const cached = LABEL_RECT_CACHE.get(routed);
    if (cached && (!settled || (cached.lx === settled[0] && cached.ly === settled[1]))) return cached;
    const point = settled || workflowEdgeLabelPoint(edge, routed.points, false);
    const rect = { relation: edge, relationIndex, label: edge.label, ...(routed.label ?? captionBox(edge, point)) };
    LABEL_RECT_CACHE.set(routed, rect);
    return rect;
  }

  function settleLabelSlides() {
    if (layout.channels) return;
    const chosen = new Map();
    for (const edge of workflow.edges) {
      if (!edge.label || !nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      const routed = pathCache.get(edge);
      if (!routed) continue;
      chosen.set(edge, workflowEdgeLabelPoint(edge, routed.points, false));
      LABEL_RECT_CACHE.delete(routed);
    }
    for (const edge of chosen.keys()) {
      chosen.set(edge, workflowEdgeLabelPoint(edge, pathCache.get(edge).points, true, chosen));
    }
    settledSlides = chosen;
    if (!fixedGeometry) simplifyLaneChanges(chosen);
    if (chosen.size && !workflow.meta?.viewBox) clearLabelObstacles(chosen);
  }

  // Aligned stubs can travel past the turn and double back on the same
  // vertical track. Keep the ports and the settled caption on that track.
  function trimVerticalOvershoot(edge, points) {
    if (!isReadableAutomaticRoute(edge) || hasAuthoredLabelPlacement(edge) || edge.bias !== undefined) return;
    const [start, first, turn, last, end] = points;
    if (start[1] !== first[1] || end[1] !== last[1] || first[0] !== turn[0] || last[0] !== turn[0]) return;
    const top = Math.min(first[1], last[1]), bottom = Math.max(first[1], last[1]);
    if (bottom - top < HARD_ROUTE_RHYTHM.interior || (turn[1] >= top && turn[1] <= bottom)) return;
    const label = labelRectFor(edge, edgeIndexByEdge.get(edge));
    if (label && (label.lx !== first[0] || label.y < top + CONNECTOR_CORNER_RADIUS
      || label.y + label.height > bottom - CONNECTOR_CORNER_RADIUS)) return;
    const shorter = [start, first, last, end];
    pathCache.set(edge, { points: shorter, d: polylinePath(shorter) });
  }

  // Wait until every other edge has a route. Taking a shorter turn during
  // initial placement can force a later edge to go around a whole lane.
  function simplifyLaneChanges(chosen) {
    for (const [edge, { points }] of pathCache) {
      if (points.length === 5) {
        trimVerticalOvershoot(edge, points);
        continue;
      }
      if (points.length !== 6 || !independentAutomaticRoute(edge)
        || edge.labelSegment !== undefined || edge.bias !== undefined) continue;
      const [start, first, , , last, end] = points;
      // Two horizontal steps with no reversal on either axis. Keep return
      // paths and detours around obstacles out of this pass.
      if (start[0] !== first[0] || end[0] !== last[0]) continue;
      const dx = end[0] - start[0], dy = end[1] - start[1];
      if (!dx || !dy || points.some(([x, y], i) => i && (
        (x - points[i - 1][0]) * dx < 0 || (y - points[i - 1][1]) * dy < 0
      ))) continue;

      // The routing grid contains the old path and pre-slide captions. Use
      // the actual positions of the other paths and their settled captions.
      const grid = nodeGrid(nodes);
      for (const [other, routed] of pathCache) {
        if (other === edge) continue;
        const index = edgeIndexByEdge.get(other);
        indexRoute(grid, other, routed, index, labelRectFor(other, index));
      }
      const trial = createWorkflowRouteCandidates(scene, {
        obstacleGrid: grid, pathCache, leftmostNodeEdge, rightmostNodeEdge, automaticPortClearance,
      });
      const simpler = trial.singleLaneChange(edge, points, edgeSides(edge));
      if (!simpler) continue;
      pathCache.set(edge, { points: simpler, d: polylinePath(simpler) });
      if (edge.label) {
        chosen.set(edge, trial.workflowEdgeLabelPoint(edge, simpler));
        labelRectFor(edge, edgeIndexByEdge.get(edge));
      }
    }
  }

  // A label can clear every other route and still mask its own arrow or
  // straddle a lane outline. Once all paths are known, keep them fixed.
  function clearLabelObstacles(chosen) {
    const labels = [...chosen.keys()].map(edge => labelRectFor(edge, edgeIndexByEdge.get(edge)));
    const routes = Array.from(pathCache, ([edge, { points }]) => ({
      relationIndex: edgeIndexByEdge.get(edge), points,
      marker: chevronArrowhead(points.at(-1), points.at(-2), scene.markerScaleFor(edge)),
    }));
    const automatic = workflow.layout?.mode === 'auto';
    const components = [...nodes.values()];
    const frames = (automatic || layout.craft) ? scene.workflowCompositionFrames().filter(frame => frame.kind !== 'group') : [];
    const lanes = frames.filter(frame => frame.kind === 'lane');
    const gap = layout.craft ? 4 : LANE_LABEL_GAP;
    const coversFrame = rect => frames.some(frame => rectsOverlap(rect, frame, gap)
      && (rect.x < frame.x + gap || rect.y < frame.y + gap
        || rect.x + rect.width > frame.x + frame.width - gap
        || rect.y + rect.height > frame.y + frame.height - gap));
    // A pill wider than its horizontal run can mask the vertical leg
    // just as it rounds the corner. Leave centered inline pills alone.
    const masksTurn = rect => pathCache.get(rect.relation).points.some(([x, y], i, points) => {
      if (!i || i === points.length - 1 || y <= rect.y - gap || y >= rect.y + rect.height + gap) return false;
      const vertical = points[i - 1][0] === x ? points[i - 1] : points[i + 1];
      return segmentIntersectsRect({ start: points[i], end: vertical }, rect);
    });
    // A small overlap tolerated by validation can hide the entire run
    // from the source to its first bend. Repair it after routing.
    const crowded = rect => automatic
      ? masksTurn(rect) || components.some(node => rectsOverlap(rect, node, INLINE_LABEL_INSET - 0.0001))
      : layout.craft && rectsOverlap(rect, nodes.get(rect.relation.from)) && masksTurn(rect);
    if (!labels.some(label => coversFrame(label) || crowded(label)
        || routes.some(({ marker }) => maskCoversArrowhead(label, marker)))) return;
    const adjusted = placeAutomaticLabels({
      labels, routes, components, coversFrame,
      requiresPlacement: crowded, allowsPlacement: rect => !crowded(rect),
      titles: [...sceneLabelObstacles(), ...scene.workflowLegendRects()],
      viewBox: scene.viewBox, arrowheads: routes, onlyProtectedEndpoints: true,
      maxOwnRouteDistance: layout.craft ? WORKFLOW_CRAFT_EDGE_HEIGHT : EDGE_LABEL_HEIGHT,
      ownershipMargin: 2, fallbackRing: false,
      canMove: label => independentAutomaticRoute(label.relation) && !hasAuthoredLabelPlacement(label.relation),
      preferredPositions(label) {
        const { relationIndex, lx, ly, y: top, width, height } = label;
        const { points, marker } = routes.find(route => route.relationIndex === relationIndex);
        const ascent = ly - top;
        if (layout.columnFrames && automatic && points.length > 2) {
          // In column layouts the long section between lanes is vertical.
          return points.slice(1).flatMap(([x, y], i) => {
            const [startX, startY] = points[i];
            return x === startX && Math.abs(y - startY) >= height + 2 * gap
              ? [[x, (y + startY) / 2 + ascent - height / 2]] : [];
          });
        }
        if ((automatic || crowded(label)) && !layout.columnFrames && (points.length !== 2 || points[0][1] !== points[1][1])) {
          // Put a drop caption beside the shaft, centered in the nearest
          // crossed gutter. The anchor is a text baseline, not a center.
          const inline = [], beside = [], inset = [];
          const margin = gap + height / 2;
          function shaftPositions(list, x, center) {
            // A long condition may only fit across its own shaft.
            const offset = width / 2 + gap;
            const baseline = center + ascent - height / 2;
            list.push([x + offset, baseline], [x - offset, baseline], [x, baseline]);
          }
          for (let i = 1; i < points.length; i++) {
            const [x, y] = points[i - 1], [endX, endY] = points[i];
            for (let j = 1; j < lanes.length; j++) {
              const middle = (lanes[j - 1].y + lanes[j - 1].height + lanes[j].y) / 2;
              if (y === endY) {
                if (Math.abs(endX - x) >= width + 16 && Math.abs(middle - y) <= height + gap) {
                  inline.push([(x + endX) / 2, middle + ascent - height / 2]);
                }
                continue;
              }
              if (middle < Math.min(y, endY) || middle > Math.max(y, endY)) continue;
              shaftPositions(beside, x, middle);
            }
            // A short gutter cannot fit the pill and both clearances.
            // Try the first usable position inside each crossed frame,
            // including the inset dashed outline of an exception lane.
            if (x !== endX) continue;
            for (const frame of frames) {
              for (const center of [frame.y + margin, frame.y + frame.height - margin]) {
                if (center < Math.min(y, endY) + margin || center > Math.max(y, endY) - margin) continue;
                shaftPositions(inset, x, center);
              }
            }
          }
          const nearest = (a, b) => Math.abs(a[1] - ly) - Math.abs(b[1] - ly);
          return inline.concat(beside).sort(nearest).concat(inset.sort(nearest));
        }
        // On a straight run, keep the caption centered on its original
        // side if the marker and the pill's half-pixel border fit.
        if (!marker || points.length !== 2 || points[0][1] !== points[1][1]) return;
        const y = points[0][1];
        const markerGap = Math.max(8, Math.ceil(marker.bounds.height / 2 + 0.5));
        const above = [lx, y - markerGap - (height - ascent)];
        const below = [lx, y + markerGap + ascent];
        return ly < y ? [above, below] : [below, above];
      },
    });
    for (const [i, label] of adjusted.entries()) {
      if (label === labels[i]) continue;
      chosen.set(label.relation, [label.lx, label.ly]);
      LABEL_RECT_CACHE.set(pathCache.get(label.relation), label);
    }
  }

  return {
    pathFor, labelRectFor, edgeSides, registerRouted, validateReadablePinnedGeometry,
    independentAutomaticRoute, insetBottomTrack, workflowEdgeLabelPoint, pathCache, readableSideCache,
    LABEL_RECT_CACHE,
  };
}
