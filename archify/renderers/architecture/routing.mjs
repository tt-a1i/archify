// Internal architecture router shared by rendering and geometry inspection.
// Create a new router when measured boxes or connections change: port spreading
// is computed once and route results are cached for this scene.

import {
  segmentIntersectsRect,
  polylineSegments,
  anchor,
  automaticPortSpread,
  alignAutomaticFacingPorts,
  portHasCornerClearance,
  automaticPortRhythmBridge,
  defaultFromSide,
  defaultToSide,
  chosenSide,
  properSegmentIntersection,
  routeHonorsEndpointSides,
  normalizeRoutePoints,
  rectsOverlap,
  roundedPath,
  collectBorderRuns,
  collectRouteRhythmIssues,
  frameBorderSegments,
  hasAuthoredLabelPlacement,
  labelPoint,
} from '../shared/geometry.mjs';
import { shortestOrthogonalGridRoute } from '../shared/route-quality.mjs';
import { reservedLabelRect } from '../shared/automatic-labels.mjs';
import { drawnPathViolatesClearance, visibleCrossings } from '../shared/route-crossings.mjs';
import { cachedCrossingPath, cachedPolylinesBounds } from '../shared/route-shape-cache.mjs';
import { CONNECTOR_CORNER_CLAMP, CONNECTOR_CORNER_RADIUS } from '../shared/connector-style.mjs';

import {
  AUTOMATIC_PORT_CORNER_GUTTER,
  BYPASS_CLEARANCE,
  LABEL_CLEARANCE,
  READABLE_PORT_GAP,
  SIDE_ORDER,
  connectionLabelBoxAt,
  hasAuthoredRouteGeometry,
  labelFollowsRoute,
  outwardStub,
  parallelFrameRunLength,
  pinnedLabelLaneObstacles,
  portLaneLimits,
  relationshipsShareEndpoint,
  routeLength,
  routeStrokeWidth,
  withCoordinate,
} from './routing-geometry.mjs';
import { createFinishedRouteRepairs } from './routing-finished.mjs';
import { improveReadability } from './routing-readability.mjs';

export { hasAuthoredLabelPlacement };
export {
  closeParallelRuns,
  closeReciprocalLanes,
  connectionLabelBoxAt,
  facingPortCorridor,
  horizontalLabelClearance,
  MIN_PARALLEL_DEPARTURE,
  parallelFrameRunLength,
  parallelRunMeasures,
  pinnedLabelClearance,
  pinnedLabelLaneObstacles,
  READABLE_FRAME_GAP,
  READABLE_PORT_GAP,
  routeLabelDistance,
  routeStrokeWidth,
} from './routing-geometry.mjs';

// Use the same architecture route preferences for rendering and placement checks.
export function createArchitectureRouter(components, connections, {
  frames = [], fixedCanvas = false, automaticPlacement = false, acceptSimplification,
  acceptsBypass,
  readablePorts = false, spreadLanes = false, frameClearance = 0, separateRuns = false, sideFor = null,
  portOrderFor = null, compactFanOutChannels = false, moveLoopsFromSpine = false,
  preferredCandidates, reservedSides, fast = false,
} = {}) {
  return createRouter(components, connections, {
    acceptsBypass,
    componentGapPx: acceptsBypass ? BYPASS_CLEARANCE : 0,
    cornerRadius: CONNECTOR_CORNER_RADIUS,
    cornerClamp: CONNECTOR_CORNER_CLAMP,
    distinctAutomaticPorts: true,
    countSharedEndpointCrossings: true,
    preferReadableRoutes: !fast,
    repairAutomaticPorts: automaticPlacement,
    readablePorts,
    spreadLanes,
    frameClearance,
    separateRuns,
    compactFanOutChannels,
    moveLoopsFromSpine,
    sideFor,
    preferredCandidates,
    reservedSides,
    portOrderFor,
    acceptSimplification,
    // Intrinsic canvases can use one outward stub without shrinking their text.
    readabilityBottomMargin: fixedCanvas ? 0 : 24,
    frames,
    labelRectFor: (conn, points, { routes, labels }) => {
      if (!conn.label) return null;
      const label = { relation: conn, label: conn.label, ...connectionLabelBoxAt(conn, labelPoint(conn, points)) };
      // Fast planning reserves the initial mask and places it once all routes exist.
      if (fast) return label;
      return reservedLabelRect({
        label, points, labels,
        routes: routes.map((route, index) => ({ relationIndex: index, points: route })),
        components: [...components.values()],
      });
    },
  });
}

/**
 * Router bound to one set of measured component boxes.
 *
 * @param {Map<string, {x,y,width,height,cx,cy}>} components measured boxes by id
 * @param {Array<object>} connections the connection list to spread ports across
 * @param {object} [options]
 * @param {Array<{x,y,width,height,radius?}>} [options.frames] structural frames
 *   (boundaries) whose borders an automatic route may cross but never follow
 * @param {number} [options.interiorSegmentPx] showcase floor for interior segments
 * @param {number} [options.microSegmentPx] floor for any segment
 * @param {(conn: object, points: number[][], context: {routes: number[][][], labels: object[]}) => object|null} [options.labelRectFor]
 *   default label rect of a routed relationship given the routes and label
 *   rects resolved so far; later automatic routes keep clear of it so a dense
 *   fan-out does not leave the label nowhere to go
 * @param {(conn: object, endpoint: 'source'|'target') => string|undefined} [options.sideFor]
 *   endpoint side of a relationship whose author did not pin one, for a type
 *   that reads its layout on a different axis than architecture's row fan-out;
 *   an endpoint this hook leaves undefined keeps the shared inference
 * @param {Map<object, {fromSide: string, toSide: string}>} [options.reservedSides]
 *   temporary automatic grid ports to keep together through the side sweep
 * @param {(conn: object, endpoint: 'source'|'target', side: string) => number|undefined} [options.portOrderFor]
 *   coordinate used to sort an inferred port instead of its peer's center
 * @param {number} [options.maxPortSpacing] widest spacing the automatic port
 *   spread may use on a shared side; a type whose endpoint glyphs are taller
 *   than the default raises this so two symbols never draw over each other
 * @param {number} [options.minimumPortSpacing] reserve this much room between
 *   glyphs on the selected side, including when a route changes sides
 * @param {(context: {conn: object, from: object, to: object, start: number[], end: number[], fromSide: string, toSide: string}) => number[][][]} [options.preferredCandidates]
 *   candidate families tried before the shared ones, so a type-owned corridor
 *   (a bundled trunk, a dedicated lane) wins over the generic midpoint
 * @param {boolean} [options.crossingFreeGridFirst = false] before the obstacle
 *   grid search that may cross earlier routes, try one that treats every
 *   unrelated resolved route as a wall. A type whose showcase gate rejects any
 *   proper crossing (erd) opts in so a later relationship takes a clear detour
 *   instead of the shorter crossing the gate would refuse.
 * @param {number} [options.componentGapPx = 0] when positive, the obstacle
 *   grid first keeps a route this far from every component it merely passes
 *   (its own endpoints stay at the 2-unit clearance) and falls back to the
 *   tight search only when no spaced route is accepted, so a detour does not
 *   run along a neighbouring box edge 3 units away from its border.
 * @param {(conn: object, points: number[][]) => boolean} [options.acceptsBypass]
 *   extra obstacle check for a complete alternative routing pass
 * @param {number} [options.minimumTerminalSegmentPx = 0] shortest first and
 *   last segment any automatic route may have, applied even with
 *   compositionFloors off: a type that rounds its corners when drawing needs
 *   the end segment to outlast the corner radius plus the micro-segment floor.
 * @param {boolean} [options.compositionFloors = true] hold every automatic
 *   route to the rhythm floors the showcase gate enforces, so the planner never
 *   accepts a route the gate will reject. A type that draws a route differently
 *   from its logical points (the erd renderer removes the bundled trunk stretch
 *   from each branch and draws the bus as one path) turns this off: the floors
 *   describe a route drawn exactly as planned, and that type answers for the
 *   drawn result at its own gate instead.
 * @param {number} [options.readabilityBottomMargin = 0] extra vertical room for
 *   the bounded readability sweep on an intrinsic-height canvas. Width and
 *   authored geometry stay fixed; fixed canvases leave this at zero.
 * @param {boolean} [options.repairAutomaticPorts = false] allow automatic
 *   architecture layouts to reuse approach segments or exchange endpoint slots
 *   without altering authored controls or using a new routing corridor.
 * @param {boolean} [options.countSharedEndpointCrossings = false] include
 *   all route pairs in architecture crossing counts and acceptance checks.
 */
export function createRouter(components, connections = [], {
  frames = [],
  interiorSegmentPx = 16,
  microSegmentPx = 8,
  labelRectFor = null,
  distinctAutomaticPorts = false,
  countSharedEndpointCrossings = false,
  preferReadableRoutes = false,
  sideFor = null,
  reservedSides = null,
  portOrderFor = null,
  maxPortSpacing = null,
  minimumPortSpacing = 0,
  preferredCandidates = null,
  compositionFloors = true,
  crossingFreeGridFirst = false,
  componentGapPx = 0,
  acceptsBypass,
  minimumTerminalSegmentPx = 0,
  readabilityBottomMargin = 0,
  repairAutomaticPorts = false,
  readablePorts = false,
  spreadLanes = false,
  frameClearance = 0,
  separateRuns = false,
  compactFanOutChannels = false,
  moveLoopsFromSpine = false,
  acceptSimplification = null,
  cornerRadius = 8,
  cornerClamp = 0.5,
} = {}) {
  // Every planned and serialized route uses the renderer's drawn corner shape.
  const roundedRoute = points => roundedPath(points, cornerRadius, cornerClamp);
  const frameBorders = frames.flatMap((frame) => frameBorderSegments(frame));
  // Labels of already-routed relationships, reserved while planning the rest.
  const state = {
    reservedLabels: [],
    honourReservedLabels: true,
    allowGridSearch: true,
  };

  function routeClearsReservedLabels(conn, points, labels = state.reservedLabels) {
    if (!state.honourReservedLabels) return true;
    for (const entry of labels) {
      if (entry.conn === conn) continue;
      for (let index = 0; index < points.length - 1; index += 1) {
        if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, entry.rect, LABEL_CLEARANCE)) {
          return false;
        }
      }
    }
    return true;
  }

  // The grid search adds its own 2px component clearance; pre-expand so a
  // reserved label keeps the same 4px clearance the placement pass demands.
  function reservedLabelObstacles(gridClearance) {
    if (!state.honourReservedLabels) return [];
    const grow = LABEL_CLEARANCE - gridClearance;
    return state.reservedLabels.map(({ rect }) => ({
      x: rect.x - grow,
      y: rect.y - grow,
      width: rect.width + grow * 2,
      height: rect.height + grow * 2,
    }));
  }

  // Automatic routes are held to the same composition floors the showcase
  // gate enforces afterwards. Accepting a route here that the gate rejects
  // only hands the author a hand-routing repair the planner could have made.
  function routeMeetsCompositionFloors(points) {
    if (minimumTerminalSegmentPx > 0 && points.length > 2) {
      const span = (a, b) => Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
      if (span(points[0], points[1]) < minimumTerminalSegmentPx
        || span(points.at(-2), points.at(-1)) < minimumTerminalSegmentPx) return false;
    }
    if (compositionFloors
        && collectRouteRhythmIssues({ routedRelations: [{ points }], interiorSegmentPx, microSegmentPx }).length) {
      return false;
    }
    const borders = !frames.length || collectBorderRuns({ routedRelations: [{ points }], frames }).length === 0;
    return borders && (!frameClearance || parallelFrameRunLength(points, frameBorders, frameClearance) === 0);
  }
  const planningMetrics = {
    routeCount: 0,
    explicitRouteCount: 0,
    automaticRouteCount: 0,
    gridSearchCount: 0,
    gridRoutedCount: 0,
    gridCandidateNodeCount: 0,
    gridUsableNodeCount: 0,
    gridEdgeCount: 0,
    gridVisitedNodeCount: 0,
    avoidedSegmentCount: 0,
    conflictFallbackCount: 0,
    maximumGridSearchCount: 64,
    gridBudgetExhaustedCount: 0,
    crossoverRoutedCount: 0,
    readabilityCandidateCount: 0,
    readabilityImprovedCount: 0,
    residualCandidateCount: 0,
    residualLabelRejectionCount: 0,
    labelRelocationCandidateCount: 0,
    labelRelocationImprovedCount: 0,
    reciprocalCandidateCount: 0,
    reciprocalImprovedCount: 0,
    gridAttempts: [],
  };

  // ---- Connection routing ------------------------------------------------------
  const gridObstacleLimit = 80;
  const gridNodeLimit = 4_096;
  const gridBendPenaltyPx = 48;
  const gridComponentGaps = componentGapPx > 0 ? [componentGapPx, 0] : [0];
  // The spaced search is a readability preference, so its route must also be
  // clean as drawn: full rhythm floors (even for a type that turns them off)
  // and terminal segments long enough for a rounded corner and an end marker.
  function spacedRouteIsClean(points, gap) {
    if (gap === 0) return true;
    const terminal = (a, b) => Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
    return terminal(points[0], points[1]) >= 16 && terminal(points.at(-2), points.at(-1)) >= 16
      && collectRouteRhythmIssues({ routedRelations: [{ points }], interiorSegmentPx, microSegmentPx }).length === 0;
  }
  function gridComponentObstacles(conn, gap) {
    return [...components.values()].map((component) => (gap === 0 || component.id === conn.from || component.id === conn.to
      ? component
      : { ...component, x: component.x - gap, y: component.y - gap, width: component.width + gap * 2, height: component.height + gap * 2 }));
  }

  // Only clip a search that would otherwise be refused. Detours can leave
  // the corridor, so acceptance still checks every card and reserved mask.
  function* gridCorridors(conn, gap, start, end) {
    const all = [...gridComponentObstacles(conn, gap), ...reservedLabelObstacles(2)];
    if (all.length <= gridObstacleLimit) {
      yield all;
      return;
    }
    let previous;

    for (const margin of [180, 360]) {
      const left = Math.min(start[0], end[0]) - margin;
      const right = Math.max(start[0], end[0]) + margin;
      const top = Math.min(start[1], end[1]) - margin;
      const bottom = Math.max(start[1], end[1]) + margin;
      const nearby = rect => rect.x <= right && rect.x + rect.width >= left
        && rect.y <= bottom && rect.y + rect.height >= top;
      // Preserve the original grid coordinates of a small connected scene
      // when only remote, unconnected cards put it over budget.
      const connected = incidentEndpoints.size < gridObstacleLimit
        && all.filter(rect => rect.id == null || incidentEndpoints.has(rect.id) || nearby(rect));
      const local = connected && connected.length <= gridObstacleLimit ? connected : all.filter(nearby);
      if (!previous || local.length !== previous.length || local.some((rect, i) => rect !== previous[i])) yield local;
      previous = local;
    }
  }

  function* gridSearches(conn, start, end, resolvedRoutes) {
    for (const strict of crossingFreeGridFirst ? [true, false] : [false]) {
      const peers = strict ? unrelatedResolvedRoutes(conn, resolvedRoutes) : resolvedRoutes
        .filter(({ conn: other }) => distinctAutomaticPorts && relationshipsShareEndpoint(conn, other)
          && !hasAuthoredRouteGeometry(other) && !other.labelAt && !conn.labelAt);
      const avoidedSegments = peers.flatMap(entry => polylineSegments(entry.points));
      if (strict && !avoidedSegments.length) continue;
      for (const gap of gridComponentGaps) {
        for (const obstacles of gridCorridors(conn, gap, start, end)) {
          yield { strict, avoidedSegments, gap, obstacles };
        }
      }
    }
  }

  const fastFallback = new Set();
  const labelBlockedFallback = new Set();
  function gridBlocked(conn) {
    return fastFallback.has(conn) || (state.honourReservedLabels && labelBlockedFallback.has(conn));
  }
  function exhaustGrid(conn, reason) {
    fastFallback.add(conn);
    planningMetrics.gridBudgetExhaustedCount += 1;
    planningMetrics.conflictFallbackCount += 1;
    planningMetrics.gridAttempts.push({
      relationship: conn.id || `${conn.from}->${conn.to}`, status: 'fast-fallback', reason, accepted: false,
    });
  }

  function routeClearsComponents(conn, points, clearance = 2, labels = state.reservedLabels, obstacles = components.values()) {
    if (acceptsBypass && !acceptsBypass(conn, points)) return false;
    for (const component of obstacles) {
      if (component.id === conn.from || component.id === conn.to) continue;
      for (let index = 0; index < points.length - 1; index += 1) {
        if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, component, clearance)) {
          return false;
        }
      }
    }
    return routeClearsReservedLabels(conn, points, labels);
  }

  function routeClearsEndpointComponents(points, from, to) {
    const lastSegment = points.length - 2;
    const sameComponent = repairAutomaticPorts && from === to;
    for (let index = 0; index <= lastSegment; index += 1) {
      const segment = { start: points[index], end: points[index + 1] };
      if (index > 0 && !(sameComponent && index === lastSegment) && segmentIntersectsRect(segment, from)) return false;
      if (index < lastSegment && !(sameComponent && index === 0) && segmentIntersectsRect(segment, to)) return false;
    }
    return true;
  }

  const segmentCoordinateTolerancePx = 0.0001;

  function collinearOverlapLength(leftStart, leftEnd, rightStart, rightEnd) {
    if (Math.abs(leftStart[0] - leftEnd[0]) <= segmentCoordinateTolerancePx
        && Math.abs(rightStart[0] - rightEnd[0]) <= segmentCoordinateTolerancePx
        && Math.abs(leftStart[0] - rightStart[0]) <= segmentCoordinateTolerancePx) {
      return Math.max(0,
        Math.min(Math.max(leftStart[1], leftEnd[1]), Math.max(rightStart[1], rightEnd[1]))
          - Math.max(Math.min(leftStart[1], leftEnd[1]), Math.min(rightStart[1], rightEnd[1])));
    }
    if (Math.abs(leftStart[1] - leftEnd[1]) <= segmentCoordinateTolerancePx
        && Math.abs(rightStart[1] - rightEnd[1]) <= segmentCoordinateTolerancePx
        && Math.abs(leftStart[1] - rightStart[1]) <= segmentCoordinateTolerancePx) {
      return Math.max(0,
        Math.min(Math.max(leftStart[0], leftEnd[0]), Math.max(rightStart[0], rightEnd[0]))
          - Math.max(Math.min(leftStart[0], leftEnd[0]), Math.min(rightStart[0], rightEnd[0])));
    }
    return 0;
  }

  function orthogonalTouchOnResolvedInterior(start, end, resolvedStart, resolvedEnd) {
    const candidateHorizontal = Math.abs(start[1] - end[1]) <= segmentCoordinateTolerancePx;
    const candidateVertical = Math.abs(start[0] - end[0]) <= segmentCoordinateTolerancePx;
    const resolvedHorizontal = Math.abs(resolvedStart[1] - resolvedEnd[1]) <= segmentCoordinateTolerancePx;
    const resolvedVertical = Math.abs(resolvedStart[0] - resolvedEnd[0]) <= segmentCoordinateTolerancePx;
    if (candidateHorizontal && resolvedVertical) {
      const x = resolvedStart[0];
      const y = start[1];
      return x >= Math.min(start[0], end[0]) - segmentCoordinateTolerancePx
        && x <= Math.max(start[0], end[0]) + segmentCoordinateTolerancePx
        && y > Math.min(resolvedStart[1], resolvedEnd[1]) + segmentCoordinateTolerancePx
        && y < Math.max(resolvedStart[1], resolvedEnd[1]) - segmentCoordinateTolerancePx;
    }
    if (candidateVertical && resolvedHorizontal) {
      const x = start[0];
      const y = resolvedStart[1];
      return y >= Math.min(start[1], end[1]) - segmentCoordinateTolerancePx
        && y <= Math.max(start[1], end[1]) + segmentCoordinateTolerancePx
        && x > Math.min(resolvedStart[0], resolvedEnd[0]) + segmentCoordinateTolerancePx
        && x < Math.max(resolvedStart[0], resolvedEnd[0]) - segmentCoordinateTolerancePx;
    }
    return false;
  }

  function unrelatedResolvedRoutes(conn, resolvedRoutes) {
    return resolvedRoutes.filter((entry) => !relationshipsShareEndpoint(conn, entry.conn));
  }

  function routeConflictsWithResolved(conn, points, resolvedRoutes) {
    for (let i = 0, len = resolvedRoutes.length; i < len; i += 1) {
      const entry = resolvedRoutes[i];
      if (relationshipsShareEndpoint(conn, entry.conn)) continue;
      if (!polylinesBoundsOverlap(points, entry.points, segmentCoordinateTolerancePx)) continue;
      if (countSharedEndpointCrossings && crossingPoints(points, entry, 1)) return true;
      for (let left = 0; left < points.length - 1; left += 1) {
        for (let right = 0; right < entry.points.length - 1; right += 1) {
          if (!countSharedEndpointCrossings && properSegmentIntersection(
            points[left],
            points[left + 1],
            entry.points[right],
            entry.points[right + 1],
          )) return true;
          if (orthogonalTouchOnResolvedInterior(
            points[left],
            points[left + 1],
            entry.points[right],
            entry.points[right + 1],
          )) return true;
          if (collinearOverlapLength(
            points[left],
            points[left + 1],
            entry.points[right],
            entry.points[right + 1],
          ) >= 8) return true;
        }
      }
    }
    return false;
  }

  function routeOverlapsResolved(conn, points, resolvedRoutes) {
    // A common destination does not make two independently labelled routes a
    // bus. Keep their corridors distinct too; explicit routes bypass planning.
    for (const entry of resolvedRoutes) {
      if (relationshipsShareEndpoint(conn, entry.conn)
          && (!distinctAutomaticPorts || hasAuthoredRouteGeometry(entry.conn) || entry.conn.labelAt || conn.labelAt)) continue;
      if (!polylinesBoundsOverlap(points, entry.points, segmentCoordinateTolerancePx)) continue;
      for (let left = 0; left < points.length - 1; left += 1) {
        for (let right = 0; right < entry.points.length - 1; right += 1) {
          if (collinearOverlapLength(
            points[left],
            points[left + 1],
            entry.points[right],
            entry.points[right + 1],
          ) >= 8) return true;
        }
      }
    }
    return false;
  }

  function collinearBacktrack(a, b, c) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const ex = c[0] - b[0], ey = c[1] - b[1];
    const cross = dx * ey - dy * ex;
    const dot = dx * ex + dy * ey;
    const backtrackTolerance = 0.0001;
    return Math.abs(cross) <= backtrackTolerance && dot < -backtrackTolerance;
  }

  const verticalSides = new Set(['top', 'bottom']);
  const horizontalSides = new Set(['left', 'right']);
  function sideAwareBridgeCandidates(start, end, fromSide, toSide) {
    const startStub = outwardStub(start, fromSide);
    const endStub = outwardStub(end, toSide);
    const rawCandidates = [];
    const minimumBridge = 16;

    // Port spreading can leave parallel-side anchors only a few pixels apart.
    // Route through a bounded outside channel so we keep both endpoint normals
    // without introducing a tiny, noisy connector between the two stubs.
    if (verticalSides.has(fromSide) && verticalSides.has(toSide)
        && Math.abs(start[0] - end[0]) < minimumBridge) {
      for (const channelX of [
        Math.max(start[0], end[0]) + minimumBridge,
        Math.min(start[0], end[0]) - minimumBridge,
      ]) {
        rawCandidates.push([
          startStub,
          [channelX, startStub[1]],
          [channelX, endStub[1]],
          endStub,
        ]);
      }
    }
    if (horizontalSides.has(fromSide) && horizontalSides.has(toSide)
        && Math.abs(start[1] - end[1]) < minimumBridge) {
      for (const channelY of [
        Math.max(start[1], end[1]) + minimumBridge,
        Math.min(start[1], end[1]) - minimumBridge,
      ]) {
        rawCandidates.push([
          startStub,
          [startStub[0], channelY],
          [endStub[0], channelY],
          endStub,
        ]);
      }
    }

    rawCandidates.push(
      [startStub, [endStub[0], startStub[1]], endStub],
      [startStub, [startStub[0], endStub[1]], endStub],
    );
    const bridges = [];
    for (const candidate of rawCandidates) {
      const points = normalizeRoutePoints([start, ...candidate, end]);
      if (points.length < 2 || collinearBacktrack(points[0], points[1], points[2] || points[1])
          || collinearBacktrack(points.at(-3) || points.at(-2), points.at(-2), points.at(-1))
          || !routeHonorsEndpointSides(points, fromSide, toSide)) continue;
      bridges.push(points.slice(1, -1));
    }
    return bridges.sort((a, b) => a.length - b.length);
  }


  function alignFacingPorts(conn, from, to, start, end, fromSide, toSide, ports) {
    return alignAutomaticFacingPorts(conn, from, to, start, end, fromSide, toSide, ports, {
      accept: points => routeClearsEndpointComponents(points, from, to) && routeClearsComponents(conn, points),
    });
  }

  // A reciprocal pair is repaired jointly after planning, so crossings that
  // involve it are not final yet; keep the established first choice there.
  const reciprocalCache = new Map();
  function reciprocal(conn) {
    if (!reciprocalCache.has(conn)) {
      reciprocalCache.set(conn, connections.some(other => other.from === conn.to && other.to === conn.from));
    }
    return reciprocalCache.get(conn);
  }
  function crossesSibling(conn, points, resolvedRoutes) {
    if (reciprocal(conn)) return false;
    for (const entry of resolvedRoutes) {
      // routeConflictsWithResolved has already checked every unrelated
      // pair when this router counts drawn crossings.
      if (countSharedEndpointCrossings && !relationshipsShareEndpoint(conn, entry.conn)) continue;
      if (!reciprocal(entry.conn) && crossingCount(conn, points, [entry])) return true;
    }
    return false;
  }

  function routeVia(conn, from, to, start, end, fromSide, toSide, resolvedRoutes = [], endpointStubPx = 24) {
    if (conn.via) return conn.via;
    switch (conn.route || 'auto') {
      case 'straight':
        return [];
      case 'orthogonal-h': {
        const midX = (start[0] + end[0]) / 2;
        return [[midX, start[1]], [midX, end[1]]];
      }
      case 'orthogonal-v': {
        const midY = (start[1] + end[1]) / 2;
        return [[start[0], midY], [end[0], midY]];
      }
      case 'auto':
      default: {
        // A caller may own the corridor for relationships that would otherwise
        // share one channel. Preferred candidates are tried before the shared
        // families, so a declared trunk or lane wins over the generic midpoint;
        // a candidate that violates the endpoint contract or an obstacle is
        // skipped and the historical order below still applies.
        if (preferredCandidates) {
          for (const candidate of preferredCandidates({ conn, from, to, start, end, fromSide, toSide }) || []) {
            const points = [start, ...candidate, end];
            if (routeHonorsEndpointSides(points, fromSide, toSide)
                && routeClearsEndpointComponents(points, from, to)
                && routeClearsComponents(conn, points)
                && routeMeetsCompositionFloors(points)
                && !routeConflictsWithResolved(conn, points, resolvedRoutes)) return candidate;
          }
        }

        // Direct line unless the anchors are clearly orthogonal-friendly.
        const deltaX = Math.abs(start[0] - end[0]);
        const deltaY = Math.abs(start[1] - end[1]);
        if (deltaX < 4 || deltaY < 4) {
          const direct = [start, end];
          if (routeHonorsEndpointSides(direct, fromSide, toSide)
              && routeClearsEndpointComponents(direct, from, to)
              && routeClearsComponents(conn, direct)
              && routeMeetsCompositionFloors(direct)
              && !routeConflictsWithResolved(conn, direct, resolvedRoutes)) return [];
        }

        const rhythmBridge = automaticPortRhythmBridge(start, end, fromSide, toSide, {
          accept: (points) => (
            routeClearsEndpointComponents(points, from, to)
            && routeClearsComponents(conn, points)
            && routeMeetsCompositionFloors(points)
            && !routeConflictsWithResolved(conn, points, resolvedRoutes)
            && (!compactFanOutChannels || (!routeOverlapsResolved(conn, points, resolvedRoutes)
              && !crossesSibling(conn, points, resolvedRoutes)))
          ),
        });
        if (rhythmBridge) return rhythmBridge.slice(1, -1);

        // Automatic port spreading can leave otherwise aligned endpoints only a
        // few pixels apart. A midpoint route would split that tiny difference
        // into two unreadable endpoint stubs, so take a bounded outside channel
        // when both anchors sit on parallel component sides.
        const minimumStub = 8;
        const fromVerticalSide = start[1] === from.y || start[1] === from.y + from.height;
        const toVerticalSide = end[1] === to.y || end[1] === to.y + to.height;
        if (fromVerticalSide && toVerticalSide && deltaX < minimumStub * 2) {
          const outsideChannels = [
            Math.max(start[0], end[0]) + minimumStub * 2,
            Math.min(start[0], end[0]) - minimumStub * 2,
          ];
          for (const channelX of outsideChannels) {
            const candidate = [[channelX, start[1]], [channelX, end[1]]];
            const points = [start, ...candidate, end];
            if (routeHonorsEndpointSides(points, fromSide, toSide)
                && routeClearsComponents(conn, points)
                && routeMeetsCompositionFloors(points)
                && !routeConflictsWithResolved(conn, points, resolvedRoutes)) return candidate;
          }
        }

        const fromHorizontalSide = start[0] === from.x || start[0] === from.x + from.width;
        const toHorizontalSide = end[0] === to.x || end[0] === to.x + to.width;
        if (fromHorizontalSide && toHorizontalSide && deltaY < minimumStub * 2) {
          const outsideChannels = [
            Math.max(start[1], end[1]) + minimumStub * 2,
            Math.min(start[1], end[1]) - minimumStub * 2,
          ];
          for (const channelY of outsideChannels) {
            const candidate = [[start[0], channelY], [end[0], channelY]];
            const points = [start, ...candidate, end];
            if (routeHonorsEndpointSides(points, fromSide, toSide)
                && routeClearsComponents(conn, points)
                && routeMeetsCompositionFloors(points)
                && !routeConflictsWithResolved(conn, points, resolvedRoutes)) return candidate;
          }
        }

        const midX = (start[0] + end[0]) / 2;
        const horizontalFirst = [[midX, start[1]], [midX, end[1]]];
        const midY = (start[1] + end[1]) / 2;
        const verticalFirst = [[start[0], midY], [end[0], midY]];
        const candidates = [horizontalFirst, verticalFirst];
        const sideSafe = candidates.filter((candidate) => (
          routeHonorsEndpointSides([start, ...candidate, end], fromSide, toSide)
        ));
        const sideAware = sideAwareBridgeCandidates(start, end, fromSide, toSide);
        const nearParallelPorts = (
          ((fromSide === 'top' || fromSide === 'bottom')
            && (toSide === 'top' || toSide === 'bottom')
            && deltaX < minimumStub * 2)
          || ((fromSide === 'left' || fromSide === 'right')
            && (toSide === 'left' || toSide === 'right')
            && deltaY < minimumStub * 2)
        );
        const ordered = [
          ...(nearParallelPorts ? sideAware : sideSafe),
          ...(nearParallelPorts ? sideSafe : sideAware),
        ];
        const isInferredRowFanOut = compactFanOutChannels
          && matchesRowFanOut(conn, fromSide, toSide);
        const clearsComponentsRelocatingSiblings = (points) => {
          if (routeClearsComponents(conn, points)) return () => {};
          if (!isInferredRowFanOut || !labelRectFor || !state.honourReservedLabels) return null;
          const siblingLabels = state.reservedLabels.filter(entry =>
            entry.conn.from === conn.from && !hasAuthoredLabelPlacement(entry.conn));
          if (!siblingLabels.length) return null;
          const fixedLabels = state.reservedLabels.filter(entry => !siblingLabels.includes(entry));
          if (!routeClearsComponents(conn, points, 2, fixedLabels)) return null;
          const allRoutes = [...resolvedRoutes.map(entry => entry.points), points];
          const nextLabels = [...fixedLabels];
          for (const sibling of siblingLabels) {
            const siblingRoute = resolvedRoutes.find(entry => entry.conn === sibling.conn);
            const rect = siblingRoute && labelRectFor(sibling.conn, siblingRoute.points, {
              routes: allRoutes,
              labels: nextLabels.map(entry => entry.rect),
            });
            if (!rect) return null;
            nextLabels.push({ conn: sibling.conn, rect });
          }
          return () => { state.reservedLabels = nextLabels; };
        };
        let firstFeasible = null;
        let commitFirstFeasible = null;
        for (const candidate of ordered) {
          const points = [start, ...candidate, end];
          if (!routeClearsEndpointComponents(points, from, to)
              || (!isInferredRowFanOut && !routeClearsComponents(conn, points))
              || !routeMeetsCompositionFloors(points)
              || routeConflictsWithResolved(conn, points, resolvedRoutes)
              || (distinctAutomaticPorts && (routeOverlapsResolved(conn, points, resolvedRoutes)
                || crossesSibling(conn, points, resolvedRoutes)))) continue;
          const commitSiblings = isInferredRowFanOut ? clearsComponentsRelocatingSiblings(points) : () => {};
          if (!commitSiblings) continue;
          if (!conn.label || !labelRectFor) {
            commitSiblings();
            return candidate;
          }
          const previousLabels = state.reservedLabels;
          commitSiblings();
          const ownFits = Boolean(labelRectFor(conn, points, {
            routes: resolvedRoutes.map((entry) => entry.points),
            labels: state.reservedLabels.map((entry) => entry.rect),
          }));
          if (ownFits) return candidate;
          state.reservedLabels = previousLabels;
          if (!firstFeasible) {
            firstFeasible = candidate;
            commitFirstFeasible = commitSiblings;
          }
        }
        if (firstFeasible) {
          commitFirstFeasible();
          return firstFeasible;
        }
        // Siblings fanning out from one side all want the same midpoint
        // channel. Step outward through the corridor to a free parallel
        // channel before searching.
        if (distinctAutomaticPorts) {
          // Every interior channel has the same departure and arrival
          // direction on its axis. Avoid building an entire family that
          // cannot satisfy the endpoint sides. Keep the exact check below.
          const findChannel = (endMargin, relocateSiblings = false) => {
            for (let axis = 0; axis < 2; axis++) {
              const forward = start[axis] < end[axis];
              const positive = axis ? 'bottom' : 'right';
              const negative = axis ? 'top' : 'left';
              const min = Math.min(start[axis], end[axis]);
              const max = Math.max(start[axis], end[axis]);
              const low = min + endMargin;
              const high = max - endMargin;
              if (low - min >= 1 && max - high >= 1 && SIDE_ORDER.includes(fromSide) && SIDE_ORDER.includes(toSide)
                  && (fromSide !== (forward ? positive : negative) || toSide !== (forward ? negative : positive))) continue;
              const mid = axis ? midY : midX;
              for (let offset = 16; mid - offset >= low || mid + offset <= high; offset += 16) {
                for (const value of [mid + offset, mid - offset]) {
                  if (value < low || value > high) continue;
                  const first = withCoordinate(start, axis, value);
                  const last = withCoordinate(end, axis, value);
                  const points = [start, first, last, end];
                  if (!routeHonorsEndpointSides(points, fromSide, toSide)
                      || !routeClearsEndpointComponents(points, from, to)
                      || !routeClearsComponents(conn, points, 2, relocateSiblings ? [] : state.reservedLabels)
                      || !routeMeetsCompositionFloors(points)
                      || routeConflictsWithResolved(conn, points, resolvedRoutes)
                      || routeOverlapsResolved(conn, points, resolvedRoutes)
                      || crossesSibling(conn, points, resolvedRoutes)) continue;
                  if (relocateSiblings) {
                    const commit = clearsComponentsRelocatingSiblings(points);
                    if (!commit) continue;
                    commit();
                  }
                  return [first, last];
                }
              }
            }
          };
          const ordinary = findChannel(24);
          if (ordinary) return ordinary;
          const compactMargin = Math.max(interiorSegmentPx, microSegmentPx, minimumTerminalSegmentPx);
          if (isInferredRowFanOut && compactMargin < 24) {
            const compact = findChannel(compactMargin) || findChannel(compactMargin, true);
            if (compact) return compact;
          }
        }

        // Two-bend doglegs are deliberately cheap, but a real architecture can
        // place adjacent components on both of those corridors. Search a
        // bounded obstacle grid before falling back to a route that the Clean
        // Flow gate already knows violates the inferred endpoint directions.
        // This keeps ordinary multi-bend avoidance renderer-owned instead of
        // forcing the author to hand-place via points.
        // Alternative endpoint pairs are cheap probes, not another grid-search
        // budget. A legal short bridge often beats the first grid detour.
        const fallback = sideSafe[0] || sideAware[0] || horizontalFirst;
        if (!state.allowGridSearch || gridBlocked(conn)) return fallback;
        if (planningMetrics.gridSearchCount >= planningMetrics.maximumGridSearchCount) {
          exhaustGrid(conn, 'search-budget-exceeded');
          return fallback;
        }
        // First-draft architecture graphs are not always planar at their
        // authored node positions. The renderer gives automatic crossings a
        // visible halo, so the grid owns opaque-node avoidance and rejects
        // ambiguous shared corridors without forcing the model to hand-route
        // a sprawling perimeter detour. Cheap candidates above still prefer a
        // genuinely crossing-free path whenever one is available.
        for (const { strict, avoidedSegments, gap, obstacles } of gridSearches(conn, start, end, resolvedRoutes)) {
          if (planningMetrics.gridSearchCount >= planningMetrics.maximumGridSearchCount) {
            exhaustGrid(conn, 'search-budget-exceeded');
            return fallback;
          }
          const gridMetrics = {};
          planningMetrics.gridSearchCount += 1;
          planningMetrics.avoidedSegmentCount += avoidedSegments.length;
          const searched = shortestOrthogonalGridRoute({
            start,
            end,
            points: [start, end],
            obstacles,
            fromSide,
            toSide,
            clearance: 2,
            maximumObstacleCount: gridObstacleLimit,
            endpointStubPx,
            maximumGridNodes: gridNodeLimit,
            avoidedSegments,
            allowAvoidedCrossings: !strict,
            minimumAvoidedOverlapPx: 8,
            routeSeparationPx: 8,
            minimumSegmentPx: interiorSegmentPx,
            borderSegments: frameBorders,
            bendPenaltyPx: gridBendPenaltyPx,
            metrics: gridMetrics,
          });
          planningMetrics.gridCandidateNodeCount += gridMetrics.candidateNodeCount || 0;
          planningMetrics.gridUsableNodeCount += gridMetrics.usableNodeCount || 0;
          planningMetrics.gridEdgeCount += gridMetrics.graphEdgeCount || 0;
          planningMetrics.gridVisitedNodeCount += gridMetrics.visitedNodeCount || 0;
          const clearsEndpoints = searched
            ? routeClearsEndpointComponents(searched.points, from, to) : false;
          const clearsComponents = searched
            ? routeClearsComponents(conn, searched.points) : false;
          const clearsRelationships = searched
            ? !routeConflictsWithResolved(conn, searched.points, resolvedRoutes) : false;
          const clearsSharedCorridors = searched
            ? !routeOverlapsResolved(conn, searched.points, resolvedRoutes) : false;
          const meetsFloors = searched
            ? routeMeetsCompositionFloors(searched.points) && spacedRouteIsClean(searched.points, gap) : false;
          const accepted = Boolean(
            searched && clearsEndpoints && clearsComponents && (!strict || clearsRelationships) && clearsSharedCorridors && meetsFloors,
          );
          planningMetrics.gridAttempts.push({
            relationship: conn.id || `${conn.from}->${conn.to}`,
            fromSide,
            toSide,
            inputAvoidedSegmentCount: avoidedSegments.length,
            ...gridMetrics,
            accepted,
            ...(!accepted && searched ? {
              rejectedBy: [
                ...(!clearsEndpoints ? ['endpoint-components'] : []),
                ...(!clearsComponents ? ['components'] : []),
                ...(strict && !clearsRelationships ? ['relationships'] : []),
                ...(!clearsSharedCorridors ? ['shared-corridor'] : []),
                ...(!meetsFloors ? ['composition-floors'] : []),
              ],
              candidatePoints: searched.points,
            } : {}),
          });
          if (accepted) {
            planningMetrics.gridRoutedCount += 1;
            if (!clearsRelationships) planningMetrics.crossoverRoutedCount += 1;
            return searched.points.slice(1, -1);
          }
          if (gridMetrics.status === 'obstacle-budget-exceeded' || gridMetrics.status === 'node-budget-exceeded') {
            // If reserved label rectangles contributed to the over-budget obstacle set,
            // defer permanent exhaustion so the label-free retry pass can still search
            // within budget. Any component-only subset over budget guarantees the full
            // unclipped component set is also over budget.
            if (state.honourReservedLabels && obstacles.some(rect => rect.id == null)) {
              labelBlockedFallback.add(conn);
              return fallback;
            }
            exhaustGrid(conn, gridMetrics.status);
            return fallback;
          }
        }

        // Both bounded doglegs are blocked. Keep the best endpoint-safe route
        // when one exists so the universal Clean Flow gate reports the actual
        // obstacle; otherwise preserve the historical deterministic fallback
        // and let the endpoint-direction gate explain the side mismatch.
        planningMetrics.conflictFallbackCount += 1;
        return fallback;
      }
    }
  }

  // A node's neighbours laid out as one row below (or above) it read as a
  // fan-out: reach them all through the same vertical side. Center-based
  // inference alone sends the outer ones sideways around their siblings.
  const neighbourRects = new Map();
  for (const conn of connections) {
    const from = components.get(conn.from);
    const to = components.get(conn.to);
    if (!from || !to || from === to) continue;
    for (const [node, other] of [[from, to], [to, from]]) {
      neighbourRects.set(node.id, [...(neighbourRects.get(node.id) || []), other]);
    }
  }
  function rowFanOutSides(from, to) {
    if (!preferReadableRoutes) return null;
    const verticalSides = (node, other) => {
      const below = other.y >= node.y + node.height;
      if (!below && other.y + other.height > node.y) return null;
      if (['top', 'bottom'].includes(defaultFromSide(node, other))) return null;
      const rowSibling = (neighbourRects.get(node.id) || []).some((sibling) => sibling !== other
        && Math.abs(sibling.cy - other.cy) < 1
        && defaultFromSide(node, sibling) === (below ? 'bottom' : 'top'));
      // Only when a node of that row blocks a sideways route to one of the
      // neighbours on this side; otherwise side exits stay clear and keep the
      // vertical side free. Decide per side so a row never mixes both styles.
      const blocked = (targetBox) => {
        const [gapStart, gapEnd] = targetBox.cx < node.cx
          ? [targetBox.x + targetBox.width, node.x] : [node.x + node.width, targetBox.x];
        return [...components.values()].some((rect) => rect !== node && rect !== targetBox
          && rect.y < targetBox.y + targetBox.height && rect.y + rect.height > targetBox.y
          && rect.x < gapEnd && rect.x + rect.width > gapStart);
      };
      const sameSide = (neighbourRects.get(node.id) || []).filter((sibling) => Math.abs(sibling.cy - other.cy) < 1
        && defaultFromSide(node, sibling) === defaultFromSide(node, other));
      return rowSibling && sameSide.some(blocked) ? (below ? 'bottom' : 'top') : null;
    };
    const opposite = { top: 'bottom', bottom: 'top' };
    const fromSide = verticalSides(from, to);
    if (fromSide) return { fromSide, toSide: opposite[fromSide] };
    const toSide = verticalSides(to, from);
    return toSide ? { fromSide: opposite[toSide], toSide } : null;
  }

  const pathCache = new Map();
  const selectedSides = new Map();
  const markerSpacing = (left, right) => 3.5 * (routeStrokeWidth(left) + routeStrokeWidth(right));
  const portSlotTolerancePx = 0.0001;
  const portSpacing = (left, right) => minimumPortSpacing || Math.max(readablePorts ? READABLE_PORT_GAP : 14, markerSpacing(left, right) + 3.5);
  const reserveAutomaticPorts = distinctAutomaticPorts || minimumPortSpacing > 0;
  const incidentEndpoints = new Map();
  for (const conn of connections) {
    if (!components.has(conn.from) || !components.has(conn.to)) continue;
    for (const [field, sideField] of [['from', 'fromSide'], ['to', 'toSide']]) {
      const entries = incidentEndpoints.get(conn[field]) || [];
      entries.push({ conn, field, sideField });
      incidentEndpoints.set(conn[field], entries);
    }
  }

  function freeLoopSide(conn) {
    if (!preferReadableRoutes || !repairAutomaticPorts || conn.from !== conn.to
        || conn.fromSide || conn.toSide || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)) return;
    const box = components.get(conn.from);
    const occupied = new Set();
    for (const { conn: other, field, sideField } of incidentEndpoints.get(box.id) || []) {
      if (other.from === other.to) continue;
      const from = components.get(other.from);
      const to = components.get(other.to);
      occupied.add(chosenSide(other[sideField], field === 'from' ? defaultFromSide(from, to) : defaultToSide(from, to)));
    }
    if (!occupied.has('top')) return;
    return ['right', 'left', 'bottom'].find(side => {
      if (occupied.has(side)) return false;
      const axis = Number(side !== 'bottom');
      const [low, high] = portLaneLimits(box, axis);
      if (high - low < 24) return false;
      const [x, y] = outwardStub(anchor(box, side), side, 24);
      const loopBar = axis ? { x, y: low, width: 0, height: high - low }
        : { x: low, y, width: high - low, height: 0 };
      return [...components.values()].every(other => other === box || !rectsOverlap(loopBar, other, 8));
    });
  }

  function matchesRowFanOut(conn, fromSide, toSide) {
    const sides = rowFanOutSides(components.get(conn.from), components.get(conn.to));
    return sides?.fromSide === fromSide && sides?.toSide === toSide;
  }

  function fanOutSide(conn, endpoint) {
    const fanOut = rowFanOutSides(components.get(conn.from), components.get(conn.to));
    return endpoint === 'source' ? fanOut?.fromSide : fanOut?.toSide;
  }
  // A caller may own the endpoint side of a relationship; whatever it leaves
  // unresolved keeps architecture's row fan-out inference.
  function inferredSide(conn, endpoint) {
    const reservation = reservedSides?.get(conn);
    if (reservation) return endpoint === 'source' ? reservation.fromSide : reservation.toSide;
    return sideFor?.(conn, endpoint) || (moveLoopsFromSpine && freeLoopSide(conn)) || fanOutSide(conn, endpoint);
  }
  const automaticPorts = automaticPortSpread(connections, components, {
    sideFor: inferredSide,
    orderFor: portOrderFor,
    ...(maxPortSpacing === null ? {} : { maxSpacing: maxPortSpacing }),
    // Preserve the established initial placement for ordinary markers; only
    // widen groups whose arrowheads cannot fit the legacy 14px slots.
    ...(distinctAutomaticPorts ? { spacingFor: (left, right) =>
      readablePorts || compactFanOutChannels || markerSpacing(left, right) > 14 ? portSpacing(left, right) : 14 } : {}),
  });
  const inferredByConnection = new Map();
  function inferredConnectionSides(conn) {
    // A custom side resolver can depend on the caller's current plan.
    if (!sideFor && inferredByConnection.has(conn)) return inferredByConnection.get(conn);
    const from = components.get(conn.from);
    const to = components.get(conn.to);
    const sides = {
      fromSide: chosenSide(conn.fromSide, inferredSide(conn, 'source') || defaultFromSide(from, to)),
      toSide: chosenSide(conn.toSide, inferredSide(conn, 'target') || defaultToSide(from, to)),
    };
    if (!sideFor) inferredByConnection.set(conn, sides);
    return sides;
  }

  function connectionSides(conn) {
    if (!routesPlanned && !routesPlanning) planRoutes();
    return selectedSides.get(conn) || inferredConnectionSides(conn);
  }

  // The same side inference without the planning pass. A caller that must group
  // relationships before any route exists (the erd renderer assigns a shared
  // trunk per fan-in) reads its sides here: connectionSides() plans routes, and
  // planning asks the grouping what the trunks are.
  function inferredSides(conn) {
    return { ...inferredConnectionSides(conn) };
  }

  function connectionEndpointSide(conn, endpoint) {
    const field = endpoint === 'source' ? 'fromSide' : 'toSide';
    if (conn[field] && conn[field] !== 'auto') return conn[field];
    return connectionSides(conn)[field];
  }

  function occupiedPortLanes(conn, rect, side, includePinned = false) {
    const axis = side === 'left' || side === 'right' ? 1 : 0;
    const occupied = [];
    for (const { conn: other, field, sideField } of incidentEndpoints.get(rect.id) || []) {
      if (other === conn || (!includePinned && !minimumPortSpacing && (hasAuthoredRouteGeometry(other) || other.labelAt))) continue;
      const routed = pathCache.get(other);
      const sides = selectedSides.get(other) || inferredConnectionSides(other);
      if (sides[sideField] !== side) continue;
      const point = routed
        ? (field === 'from' ? routed.points[0] : routed.points.at(-1))
        : automaticPorts.get(other)?.[field] || anchor(rect, side);
      occupied.push({ value: point[axis], spacing: portSpacing(conn, other) });
    }
    return occupied;
  }

  function contiguousLoopPorts(rect, side, occupied, minimumSpan = 24) {
    const axis = Number(side === 'left' || side === 'right');
    const [low, high] = portLaneLimits(rect, axis);
    const preferred = anchor(rect, side);
    const intervals = [];
    let start = low;
    for (const { value, spacing } of occupied.sort((a, b) => (a.value - a.spacing) - (b.value - b.spacing))) {
      const end = Math.min(high, value - spacing);
      if (end - start >= minimumSpan - portSlotTolerancePx) intervals.push([start, end]);
      start = Math.max(start, value + spacing);
    }
    if (high - start >= minimumSpan - portSlotTolerancePx) intervals.push([start, high]);
    const distance = ([a, b]) => Math.max(a - preferred[axis], preferred[axis] - b, 0);
    const interval = intervals.sort((a, b) => distance(a) - distance(b))[0];
    if (!interval) return;
    const [a, b] = interval;
    const span = Math.min(b - a, 80);
    const first = Math.max(a, Math.min(b - span, preferred[axis] - span / 2));
    return [first, first + span].map(lane => {
      const point = [...preferred];
      point[axis] = lane;
      return { point, spread: true };
    });
  }

  // Reserve slots on the final side as well as on the initially spread side.
  function automaticEndpoint(conn, endpoint, rect, side, inferredSide, loopSource, findAlternates = false) {
    const initial = side === inferredSide ? automaticPorts.get(conn)?.[endpoint] : null;
    const preferred = initial || anchor(rect, side);
    if (hasAuthoredRouteGeometry(conn) || conn.labelAt) return { point: preferred, spread: Boolean(initial) };
    const axis = side === 'left' || side === 'right' ? 1 : 0;
    const occupied = occupiedPortLanes(conn, rect, side);
    if (loopSource) occupied.unshift({ value: loopSource[axis], spacing: 24 });
    if (!occupied.length && !findAlternates) return { point: preferred, spread: Boolean(initial) };
    // On an alternate side, equally close slots should approach the other
    // node rather than pass its neighbours just because a coordinate is lower.
    // Keep the established spread order on the inferred side unchanged.
    const counterpart = components.get(endpoint === 'from' ? conn.to : conn.from);
    const toward = side === inferredSide ? preferred[axis] : (axis === 1 ? counterpart.cy : counterpart.cx);
    const origin = axis ? rect.y : rect.x;
    const size = axis ? rect.height : rect.width;
    const inset = Math.min(AUTOMATIC_PORT_CORNER_GUTTER, size / 2);
    const bounds = findAlternates ? [origin + inset, origin + size - inset] : [];
    const candidates = [preferred[axis], ...occupied.flatMap(({ value, spacing }) => [value - spacing, value + spacing]), ...bounds]
      .sort((a, b) => Math.abs(a - preferred[axis]) - Math.abs(b - preferred[axis])
        || Math.abs(a - toward) - Math.abs(b - toward) || a - b);
    const alternates = [];
    for (const value of candidates) {
      const point = [...preferred];
      point[axis] = value;
      if (portHasCornerClearance(rect, side, point)
          && occupied.every((other) => Math.abs(value - other.value) >= other.spacing - portSlotTolerancePx)) {
        if (!findAlternates) return { point, spread: true };
        alternates.push(point);
      }
    }
    if (findAlternates) return { point: preferred, spread: true, alternates };
    return { point: preferred, spread: true, crowded: true };
  }

  function connectionGeometry(conn, sides = inferredConnectionSides(conn), endpoints) {
    if (sides.geometry) return sides.geometry;
    const from = components.get(conn.from);
    const to = components.get(conn.to);
    const inferred = inferredConnectionSides(conn);
    const { fromSide, toSide } = sides;
    const legacyPorts = fromSide === inferred.fromSide && toSide === inferred.toSide ? automaticPorts.get(conn) : null;
    let source = reserveAutomaticPorts
      ? endpoints?.from.get(fromSide) ?? automaticEndpoint(conn, 'from', from, fromSide, inferred.fromSide)
      : { point: legacyPorts?.from || anchor(from, fromSide), spread: Boolean(legacyPorts?.from) };
    const loopSource = repairAutomaticPorts && from === to && fromSide === toSide ? source.point : null;
    let target = reserveAutomaticPorts
      ? endpoints?.to.get(toSide) ?? automaticEndpoint(conn, 'to', to, toSide, inferred.toSide, loopSource)
      : { point: legacyPorts?.to || anchor(to, toSide), spread: Boolean(legacyPorts?.to) };
    if (endpoints) {
      endpoints.from.set(fromSide, source);
      endpoints.to.set(toSide, target);
    }
    if (loopSource && target.crowded) {
      const { alternates } = automaticEndpoint(conn, 'from', from, fromSide, inferred.fromSide, null, true);
      for (const point of alternates) {
        const options = automaticEndpoint(conn, 'to', to, toSide, inferred.toSide, point, true);
        if (!options.alternates.length) continue;
        source = { point, spread: true };
        target = { point: options.alternates[0], spread: true };
        break;
      }
    }
    if (loopSource && !hasAuthoredRouteGeometry(conn) && !conn.labelAt) {
      const axis = Number(fromSide === 'left' || fromSide === 'right');
      const occupied = occupiedPortLanes(conn, from, fromSide, true);
      const low = Math.min(source.point[axis], target.point[axis]);
      const high = Math.max(source.point[axis], target.point[axis]);
      if (target.crowded || occupied.some(({ value }) => value > low && value < high)) {
        const contiguous = contiguousLoopPorts(from, fromSide, occupied);
        if (contiguous) [source, target] = contiguous;
      }
    }
    const ports = { from: source.spread, to: target.spread };
    const preserveFanOutOrder = compactFanOutChannels && source.spread
      && matchesRowFanOut(conn, fromSide, toSide);
    const { start, end } = preserveFanOutOrder
      ? { start: source.point, end: target.point }
      : alignFacingPorts(
        conn,
        from,
        to,
        source.point,
        target.point,
        fromSide,
        toSide,
        ports,
      );
    return { from, to, start, end, fromSide, toSide, crowded: source.crowded || target.crowded };
  }

  function routedForGeometry(conn, resolvedRoutes, geometry, endpointStubPx) {
    const { from, to, start, end, fromSide, toSide } = geometry;
    const authoredPoints = [
      start,
      ...routeVia(conn, from, to, start, end, fromSide, toSide, resolvedRoutes, endpointStubPx),
      end,
    ];
    // Explicit waypoints are author-owned geometry. Keep even a collinear
    // waypoint: it can intentionally split a route at a semantic touch point,
    // and preserving it is part of the backwards-compatible authoring contract.
    // Automatic routes remain normalized so the renderer does not emit noisy
    // duplicate turns or zero-length segments.
    const points = hasAuthoredRouteGeometry(conn)
      ? authoredPoints
      : normalizeRoutePoints(authoredPoints);
    return { points };
  }

  function cachePath(conn, routed, sides) {
    // Trial routes are measured from their points. Serialize only the
    // ones that become part of a plan, preserving the public key order.
    if (routed.d === undefined) routed = { d: roundedRoute(routed.points), ...routed };
    pathCache.set(conn, routed);
    selectedSides.set(conn, { fromSide: sides.fromSide, toSide: sides.toSide });
    return routed;
  }

  function candidateSidePairs(conn) {
    const inferred = inferredConnectionSides(conn);
    if (reservedSides?.has(conn)) return [{ ...inferred, deviationCount: 0, distance: 0, geometry: null }];
    const authoredFrom = conn.fromSide && conn.fromSide !== 'auto' ? conn.fromSide : null;
    const authoredTo = conn.toSide && conn.toSide !== 'auto' ? conn.toSide : null;
    const fromOptions = authoredFrom
      ? [authoredFrom]
      : [inferred.fromSide, ...SIDE_ORDER.filter((side) => side !== inferred.fromSide)];
    const toOptions = authoredTo
      ? [authoredTo]
      : [inferred.toSide, ...SIDE_ORDER.filter((side) => side !== inferred.toSide)];
    // A side sweep commits its winner only after comparing all pairs.
    // Compact fan-out can relocate provisional labels mid-sweep, and
    // custom hooks can consult caller state. Recompute those trials.
    const endpoints = reserveAutomaticPorts && conn.from !== conn.to && !sideFor
      ? { from: new Map(), to: new Map() } : null;
    const reusable = !compactFanOutChannels && !sideFor && !preferredCandidates;
    const pairs = [];
    for (const fromSide of fromOptions) for (const toSide of toOptions) {
      const deviationCount = Number(fromSide !== inferred.fromSide) + Number(toSide !== inferred.toSide);
      const pair = { fromSide, toSide, deviationCount, distance: 0, geometry: null };
      if (deviationCount) {
        const geometry = connectionGeometry(conn, pair, endpoints);
        const { start, end } = geometry;
        pair.distance = Math.abs(end[0] - start[0]) + Math.abs(end[1] - start[1]);
        if (reusable) pair.geometry = geometry;
      }
      pairs.push(pair);
    }
    return pairs.sort((a, b) => a.deviationCount - b.deviationCount || a.distance - b.distance);
  }

  function routeIsClear(conn, routed, geometry, resolvedRoutes, labels = state.reservedLabels, obstacles = components.values()) {
    return !geometry.crowded && routed.points.length >= 2
      && routeHonorsEndpointSides(routed.points, geometry.fromSide, geometry.toSide)
      && routeClearsEndpointComponents(routed.points, geometry.from, geometry.to)
      && routeClearsComponents(conn, routed.points, 2, labels, obstacles)
      && routeMeetsCompositionFloors(routed.points)
      && !routeOverlapsResolved(conn, routed.points, resolvedRoutes);
  }

  function crossingPath(points) {
    return cachedCrossingPath(points, cornerRadius, cornerClamp);
  }

  function roundedPathClearsComponents({ conn, points }) {
    const path = crossingPath(points);
    const clearance = Math.max(2, routeStrokeWidth(conn) / 2);
    for (const box of components.values()) {
      if (box.id !== conn.from && box.id !== conn.to && drawnPathViolatesClearance(path, box, clearance)) return false;
    }
    return true;
  }

  function polylinesBoundsOverlap(a, b, tolerance = 1e-6) {
    const aBounds = cachedPolylinesBounds(a), bBounds = cachedPolylinesBounds(b);
    if (!aBounds || !bBounds) return true;
    // Keep the exact 1e-6 EPSILON margin used by overlaps() in route-crossings.mjs
    // so tangent or nearly-touching rounded paths are never skipped.
    return aBounds.minX <= bBounds.maxX + tolerance && bBounds.minX <= aBounds.maxX + tolerance
      && aBounds.minY <= bBounds.maxY + tolerance && bBounds.minY <= aBounds.maxY + tolerance;
  }

  function crossingPoints(points, other, limit = Infinity) {
    if (points.length < 2 || other.points.length < 2) return 0;
    if (!polylinesBoundsOverlap(points, other.points)) return 0;
    if (countSharedEndpointCrossings) {
      return visibleCrossings(crossingPath(points), crossingPath(other.points), limit).length;
    }
    let count = 0;
    for (let index = 1; index < points.length; index += 1) {
      for (let otherIndex = 1; otherIndex < other.points.length; otherIndex += 1) {
        if (properSegmentIntersection(points[index - 1], points[index], other.points[otherIndex - 1], other.points[otherIndex])
          && ++count >= limit) return count;
      }
    }
    return count;
  }

  function crossingCount(conn, points, resolvedRoutes) {
    return resolvedRoutes.reduce((count, other) => {
      if (!countSharedEndpointCrossings && relationshipsShareEndpoint(conn, other.conn)
          && (!distinctAutomaticPorts || hasAuthoredRouteGeometry(other.conn) || other.conn.labelAt || conn.labelAt)) return count;
      return count + crossingPoints(points, other, 1);
    }, 0);
  }

  function readabilityCost(conn, routed, resolvedRoutes, bestCost = Infinity) {
    const points = routed.points;
    // Keep the established cost for approaching a shared endpoint with a
    // pinned label. Pricing the X here can leave two arrows on the same
    // track. The crossing report and acceptance guards still see it.
    const costPeers = countSharedEndpointCrossings && resolvedRoutes.some(entry => entry.conn.labelAt)
      ? resolvedRoutes.filter(entry => !((conn.labelAt || entry.conn.labelAt) && relationshipsShareEndpoint(conn, entry.conn)))
      : resolvedRoutes;
    // A crossover is a reading cost even with a halo. Keep it finite: avoiding
    // one crossing must not justify an arbitrarily long perimeter excursion.
    const bendCostPx = 48;
    const crossingCostPx = 160;
    const base = routeLength(points) + Math.max(0, points.length - 2) * bendCostPx;
    // Crossing penalties are nonnegative and callers only accept strict gains.
    if (base >= bestCost) return base;
    return base + crossingCount(conn, points, costPeers) * crossingCostPx;
  }

  function computePath(conn, resolvedRoutes) {
    if (hasAuthoredRouteGeometry(conn)) {
      const sides = inferredConnectionSides(conn);
      return cachePath(conn, routedForGeometry(
        conn,
        resolvedRoutes,
        connectionGeometry(conn, sides),
      ), sides);
    }

    let firstFallback = null;
    const clearRoute = (endpointStubPx) => {
      // The inferred pair is the unique zero-deviation choice. On an
      // ordinary pass it cannot relocate labels, so defer sorting the
      // remaining pairs until this first choice actually fails.
      const tryFirst = !compactFanOutChannels && !sideFor && !preferredCandidates;
      let pairs = tryFirst ? [inferredConnectionSides(conn)] : candidateSidePairs(conn);
      for (let index = 0; index < pairs.length; index++) {
        const sides = pairs[index];
        const geometry = connectionGeometry(conn, sides);
        // This pair cannot pass the port-spacing check. Keep the original
        // fallback, but save the shared grid budget for viable ports.
        if (!(repairAutomaticPorts && firstFallback && geometry.crowded)) {
          const routed = routedForGeometry(conn, resolvedRoutes, geometry, endpointStubPx);
          if (!firstFallback) firstFallback = { routed, sides };
          if (routeIsClear(conn, routed, geometry, resolvedRoutes)) return { routed, sides };
        }
        if (tryFirst && index === 0) pairs = candidateSidePairs(conn);
      }
      return null;
    };
    // Reserved labels are a preference, not an obstacle. A route that has no
    // corridor around them, or that would have to detour far around them,
    // takes the plain route instead and the label placement pass moves the
    // label; only a modest extra length is worth keeping a label in place.
    state.honourReservedLabels = true;
    let chosen = clearRoute();
    if (state.reservedLabels.length) {
      state.honourReservedLabels = false;
      if (!chosen) chosen = clearRoute();
      else {
        const direct = Math.abs(chosen.routed.points.at(-1)[0] - chosen.routed.points[0][0])
          + Math.abs(chosen.routed.points.at(-1)[1] - chosen.routed.points[0][1]);
        const labelDetourRatio = 1.25;
        const labelDetourAllowancePx = 64;
        if (routeLength(chosen.routed.points) > direct * labelDetourRatio + labelDetourAllowancePx) {
          const plain = clearRoute();
          if (plain && routeLength(plain.routed.points) * labelDetourRatio + labelDetourAllowancePx
              < routeLength(chosen.routed.points)) {
            chosen = plain;
          }
        }
      }
      state.honourReservedLabels = true;
    }
    // A default grid stub can land on an occupied track and strand the
    // endpoint even when a shorter or longer departure reaches the corridor.
    // Retry only after every ordinary alternative has failed.
    if (!chosen && repairAutomaticPorts) {
      state.honourReservedLabels = false;
      for (const stub of [16, 32]) {
        if (fastFallback.has(conn) || planningMetrics.gridSearchCount >= planningMetrics.maximumGridSearchCount) break;
        chosen = clearRoute(stub);
        if (chosen) break;
      }
      state.honourReservedLabels = true;
    }
    if (chosen) return cachePath(conn, chosen.routed, chosen.sides);
    return cachePath(conn, firstFallback.routed, firstFallback.sides);
  }

  let routesPlanned = false;
  let routesPlanning = false;
  function planRoutes() {
    if (routesPlanned || routesPlanning) return;
    routesPlanning = true;
    const indexed = connections
      .map((conn, index) => ({ conn, index }))
      .filter(({ conn }) => components.has(conn.from) && components.has(conn.to));
    const explicit = indexed.filter(({ conn }) => hasAuthoredRouteGeometry(conn));
    const automatic = indexed.filter(({ conn }) => !hasAuthoredRouteGeometry(conn))
      .sort((left, right) => {
        const leftFrom = components.get(left.conn.from);
        const leftTo = components.get(left.conn.to);
        const rightFrom = components.get(right.conn.from);
        const rightTo = components.get(right.conn.to);
        const leftDistance = Math.abs(leftTo.cx - leftFrom.cx) + Math.abs(leftTo.cy - leftFrom.cy);
        const rightDistance = Math.abs(rightTo.cx - rightFrom.cx) + Math.abs(rightTo.cy - rightFrom.cy);
        return leftDistance - rightDistance || left.index - right.index;
      });
    const resolvedRoutes = [];
    state.reservedLabels = [];
    for (const { conn } of [...explicit, ...automatic]) {
      const routed = computePath(conn, resolvedRoutes);
      resolvedRoutes.push({ conn, points: routed.points });
      const rect = labelRectFor?.(conn, routed.points, {
        routes: resolvedRoutes.map((entry) => entry.points),
        labels: state.reservedLabels.map((entry) => entry.rect),
      });
      if (rect) state.reservedLabels.push({ conn, rect });
    }
    if (preferReadableRoutes) {
      improveReadability(resolvedRoutes, {
        components, connections, frames, frameBorders, automaticPorts, incidentEndpoints,
        pathCache, selectedSides, planningMetrics, state,
        options: {
          interiorSegmentPx, microSegmentPx, labelRectFor, countSharedEndpointCrossings, preferredCandidates,
          readabilityBottomMargin, repairAutomaticPorts, spreadLanes, separateRuns, acceptSimplification,
        },
        operations: {
          routeClearsReservedLabels, routeMeetsCompositionFloors, portSpacing, inferredConnectionSides,
          connectionGeometry, routedForGeometry, cachePath, candidateSidePairs, routeIsClear, crossingPoints,
          crossingCount, readabilityCost, endpointSlotsClear, roundedRoute,
        },
      });
    }
    planningMetrics.routeCount = resolvedRoutes.length;
    planningMetrics.explicitRouteCount = explicit.length;
    planningMetrics.automaticRouteCount = automatic.length;
    routesPlanning = false;
    routesPlanned = true;
  }

  function pathFor(conn) {
    planRoutes();
    if (pathCache.has(conn)) return pathCache.get(conn);
    return computePath(conn, []);
  }

  function routedEntries() {
    planRoutes();
    return [...pathCache].map(([conn, routed]) => ({ conn, ...routed }));
  }

  function crossingPairs() {
    const entries = routedEntries();
    return entries.flatMap(({ conn, points }, index) => entries.slice(index + 1)
      .filter(other => crossingCount(conn, points, [other]))
      .map(other => [conn, other.conn]));
  }

  function loopSpineConflicts() {
    const entries = routedEntries();
    const byConnection = new Map(entries.map(entry => [entry.conn, entry]));
    return entries.flatMap(loop => {
      if (!freeLoopSide(loop.conn)) return [];
      const id = loop.conn.from;
      const sides = selectedSides.get(loop.conn);
      return (incidentEndpoints.get(id) || []).flatMap(({ conn, field, sideField }) => {
        if (conn.from === conn.to || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)) return [];
        const endpoint = field === 'from' ? 'source' : 'target';
        if (inferredConnectionSides(conn)[sideField] !== 'top') return [];
        const route = byConnection.get(conn);
        if (crossingPoints(loop.points, route, 1)
            || ((sides.fromSide === 'top' || sides.toSide === 'top')
              && selectedSides.get(conn)[sideField] !== 'top' && route.points.length > 2)) {
          return [{ conn, endpoint, loop: loop.conn }];
        }
        return [];
      });
    });
  }

  function endpointSlotsClear(candidateRoutes, others, sidesOf, previous) {
    const checkEndpoint = (candidateConn, componentId, side, point, field, isEnd) => {
      if (previous) {
        const prior = isEnd ? previous.points[previous.points.length - 1] : previous.points[0];
        if (prior && previous.sides[field] === side && point[0] === prior[0] && point[1] === prior[1]) return true;
      }
      const coordinate = side === 'left' || side === 'right' ? 1 : 0;
      const coordVal = point[coordinate];
      for (let pass = 0; pass < 2; pass += 1) {
        const list = pass === 0 ? others : candidateRoutes;
        for (let i = 0, len = list.length; i < len; i += 1) {
          const other = list[i];
          const otherConn = other.conn;
          if (otherConn === candidateConn) continue;
          const matchFrom = otherConn.from === componentId;
          const matchTo = otherConn.to === componentId;
          if (!matchFrom && !matchTo) continue;
          const otherSides = sidesOf(otherConn);
          const minGap = portSpacing(candidateConn, otherConn) - portSlotTolerancePx;
          if (matchFrom && side === otherSides.fromSide
              && Math.abs(coordVal - other.points[0][coordinate]) < minGap) return false;
          if (matchTo && side === otherSides.toSide
              && Math.abs(coordVal - other.points[other.points.length - 1][coordinate]) < minGap) return false;
        }
      }
      return true;
    };
    for (let i = 0, len = candidateRoutes.length; i < len; i += 1) {
      const candidate = candidateRoutes[i];
      const conn = candidate.conn;
      const sides = sidesOf(conn);
      const pts = candidate.points;
      if (!checkEndpoint(conn, conn.from, sides.fromSide, pts[0], 'fromSide', false)) return false;
      if (!checkEndpoint(conn, conn.to, sides.toSide, pts[pts.length - 1], 'toSide', true)) return false;
    }
    return true;
  }

  function routedForGeometryWithoutGrid(conn, peers, geometry) {
    state.allowGridSearch = false;
    try {
      return routedForGeometry(conn, peers, geometry);
    } finally {
      state.allowGridSearch = true;
    }
  }

  function planIsClear([right, bottom], { checkProvisionalLabels = true, checkRoundedComponents = false } = {}) {
    const entries = routedEntries();
    const labels = checkProvisionalLabels ? state.reservedLabels : [];
    const boundsTolerancePx = 0.0001;
    const fits = ([x, y]) => x >= 0 && y >= 0 && x <= right + boundsTolerancePx && y <= bottom + boundsTolerancePx;
    return entries.every(entry => {
      const { conn, points } = entry;
      const geometry = { ...selectedSides.get(conn), from: components.get(conn.from), to: components.get(conn.to) };
      const others = entries.filter(other => other !== entry);
      if (!points.every(fits) || !routeIsClear(conn, entry, geometry, others, labels)) return false;
      if (checkRoundedComponents && !roundedPathClearsComponents(entry)) return false;
      if (!checkProvisionalLabels || !conn.label) return true;
      const rect = state.reservedLabels.find(label => label.conn === conn)?.rect;
      return rect && fits([rect.x, rect.y]) && fits([rect.x + rect.width, rect.y + rect.height])
        && labelFollowsRoute(rect, points, others)
        && !state.reservedLabels.some(label => label.conn !== conn && rectsOverlap(label.rect, rect))
        && ![...components.values()].some(box => rectsOverlap(box, rect, -2));
    });
  }

  function* pinnedLabelRouteCandidates(conn, pins, viewBox, routeFor = pathFor) {
    const { points: before } = routeFor(conn);
    const sides = connectionSides(conn);
    const { fromSide, toSide } = sides;
    const from = components.get(conn.from);
    const to = components.get(conn.to);
    const others = routedEntries().filter(other => other.conn !== conn)
      .map(other => ({ ...other, ...routeFor(other.conn) }));
    for (const { index, axis, low, high, clearance } of pinnedLabelLaneObstacles(conn, before, pins)) {
      for (const lane of [low - clearance - 1, high + clearance + 1]) {
        const points = normalizeRoutePoints(before.map((point, i) => i === index || i === index + 1
          ? withCoordinate(point, axis, lane) : point));
        const next = { conn, points };
        if (!points.every(([x, y]) => x >= 0 && y >= 0 && x <= viewBox[0] && y <= viewBox[1])
            || !portHasCornerClearance(from, fromSide, points[0])
            || !portHasCornerClearance(to, toSide, points.at(-1))
            || !endpointSlotsClear([next], others, other => connectionSides(other), { points: before, sides })
            || !routeIsClear(conn, next, { from, to, ...sides }, others, [])
            || !roundedPathClearsComponents(next)) continue;
        yield { points, d: roundedRoute(points) };
      }
    }
  }

  function routingMetrics() {
    planRoutes();
    return { ...planningMetrics };
  }

  const { simplifyFinishedRoutes, repairFinishedRoutes, repairMaskedApproach } = createFinishedRouteRepairs({
    components, interiorSegmentPx, microSegmentPx, pathCache, selectedSides, incidentEndpoints,
    portSpacing, inferredSides, connectionGeometry, cachePath, candidateSidePairs, routeIsClear,
    routeClearsComponents, routeOverlapsResolved, roundedPathClearsComponents, crossingPoints,
    routedEntries, endpointSlotsClear, routedForGeometryWithoutGrid, pathFor, roundedRoute,
  });

  return { ports: automaticPorts, pathFor, connectionSides, inferredSides, connectionEndpointSide, routingMetrics,
    crossingPairs, loopSpineConflicts, planIsClear, pinnedLabelRouteCandidates, repairMaskedApproach, simplifyFinishedRoutes, repairFinishedRoutes };
}
