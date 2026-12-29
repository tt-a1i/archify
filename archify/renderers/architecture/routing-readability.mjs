import {
  normalizeRoutePoints, portHasCornerClearance, properSegmentIntersection, rectsOverlap,
  routeBudgetMetrics, segmentIntersectsRect, hasAuthoredLabelPlacement,
} from '../shared/geometry.mjs';
import {
  AUTOMATIC_PORT_CORNER_GUTTER, LABEL_CLEARANCE, MIN_PARALLEL_DEPARTURE, READABLE_FRAME_GAP, READABLE_PORT_GAP,
  addRoutePoints, closeParallelRuns, closeReciprocalLanes, connectionLabelBoxAt, facingSides, hasAuthoredRouteGeometry,
  labelFollowsRoute, parallelGap, reciprocalPair, routeLabelDistance, routeLength, withCoordinate,
} from './routing-geometry.mjs';

// Improve against the complete set of routes, not only earlier edges.
// A greedy side change during the initial pass can steal a later edge's
// corridor. This bounded sweep only changes one route at a time, keeping
// every other route and label as an obstacle/reference.
export function improveReadability(resolvedRoutes, {
  components, connections, frames, frameBorders, automaticPorts, incidentEndpoints,
  pathCache, selectedSides, planningMetrics, state,
  options: {
    interiorSegmentPx, microSegmentPx, labelRectFor, countSharedEndpointCrossings, preferredCandidates,
    readabilityBottomMargin, repairAutomaticPorts, spreadLanes, separateRuns, acceptSimplification,
    spaciousLabels = false, alignFacingCorridors = false,
  },
  operations: {
    routeClearsReservedLabels, routeMeetsCompositionFloors, portSpacing, inferredConnectionSides,
    connectionGeometry, routedForGeometry, cachePath, candidateSidePairs, routeIsClear, crossingPoints,
    crossingCount, readabilityCost, endpointSlotsClear, roundedRoute,
  },
}) {
  const scenePoints = resolvedRoutes.flatMap((entry) => entry.points);
  for (const rect of [...components.values(), ...frames, ...state.reservedLabels.map((entry) => entry.rect)]) {
    scenePoints.push([rect.x, rect.y], [rect.x + rect.width, rect.y + rect.height]);
  }
  // A loop, not Math.min(...points): large scenes exceed the argument limit.
  const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const [x, y] of scenePoints) {
    if (x < bounds.left) bounds.left = x;
    if (x > bounds.right) bounds.right = x;
    if (y < bounds.top) bounds.top = y;
    if (y > bounds.bottom) bounds.bottom = y;
  }
  const withinScene = ([x, y]) => x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
  const withinScenePoints = (points) => {
    for (let i = 0; i < points.length; i += 1) {
      const point = points[i];
      if (!(point[0] >= bounds.left && point[0] <= bounds.right
        && point[1] >= bounds.top && point[1] <= bounds.bottom)) return false;
    }
    return true;
  };
  const jointlyImproved = new Set();
  const labelClears = (rect, owner, entries, labels, inBounds = withinScene) => {
    if (!rect) return !owner.label;
    if (!inBounds([rect.x, rect.y])
        || !inBounds([rect.x + rect.width, rect.y + rect.height])
        || labels.some((other) => rectsOverlap(rect, other.rect, 2))) return false;
    return entries.every((entry) => entry.conn === owner || entry.points.slice(1).every((end, index) =>
      !segmentIntersectsRect({ start: entry.points[index], end }, rect, LABEL_CLEARANCE)));
  };
  function improveReciprocalPairs() {
    // A one-route sweep cannot repair reciprocal facing edges whose initial
    // spread groups differ. Try both direct lanes together after final side
    // geometry is known, leaving every other route and authored port in place.
    const paired = new Set();
    for (const first of resolvedRoutes) {
      const conn = first.conn;
      if (paired.has(conn) || typeOwned.has(conn) || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)
          || (conn.fromSide && conn.fromSide !== 'auto')
          || (conn.toSide && conn.toSide !== 'auto')) continue;
      const second = resolvedRoutes.find((entry) => entry !== first
        && entry.conn.from === conn.to && entry.conn.to === conn.from && !typeOwned.has(entry.conn)
        && !hasAuthoredRouteGeometry(entry.conn) && !hasAuthoredLabelPlacement(entry.conn)
        && (!entry.conn.fromSide || entry.conn.fromSide === 'auto')
        && (!entry.conn.toSide || entry.conn.toSide === 'auto'));
      if (!second) continue;
      paired.add(conn);
      paired.add(second.conn);
      const firstSides = inferredConnectionSides(conn);
      const secondSides = inferredConnectionSides(second.conn);
      const horizontal = firstSides.fromSide === 'right' && firstSides.toSide === 'left'
        && secondSides.fromSide === 'left' && secondSides.toSide === 'right';
      const horizontalReverse = firstSides.fromSide === 'left' && firstSides.toSide === 'right'
        && secondSides.fromSide === 'right' && secondSides.toSide === 'left';
      const vertical = firstSides.fromSide === 'bottom' && firstSides.toSide === 'top'
        && secondSides.fromSide === 'top' && secondSides.toSide === 'bottom';
      const verticalReverse = firstSides.fromSide === 'top' && firstSides.toSide === 'bottom'
        && secondSides.fromSide === 'bottom' && secondSides.toSide === 'top';
      if (!horizontal && !horizontalReverse && !vertical && !verticalReverse) continue;
      if (first.points.length <= 2 && second.points.length <= 2) continue;
      const axis = horizontal || horizontalReverse ? 1 : 0;
      const others = resolvedRoutes.filter((entry) => entry !== first && entry !== second);
      const firstGeometry = connectionGeometry(conn, firstSides);
      const secondGeometry = connectionGeometry(second.conn, secondSides);
      if (!alignFacingCorridors && (firstGeometry.crowded || secondGeometry.crowded)) continue;
      const [origin, size] = axis === 1 ? ['y', 'height'] : ['x', 'width'];
      const low = Math.max(firstGeometry.from[origin], firstGeometry.to[origin]) + AUTOMATIC_PORT_CORNER_GUTTER;
      const high = Math.min(firstGeometry.from[origin] + firstGeometry.from[size],
        firstGeometry.to[origin] + firstGeometry.to[size]) - AUTOMATIC_PORT_CORNER_GUTTER;
      if (alignFacingCorridors && high < low) continue;
      const minPairGap = portSpacing(conn, second.conn) - 0.0001;
      if (alignFacingCorridors && high - low < minPairGap) continue;
      const previousLabels = state.reservedLabels;
      let improved = false;
      state.reservedLabels = state.reservedLabels.filter((entry) => entry.conn !== conn && entry.conn !== second.conn);
      try {
        const clamp = (value) => Math.min(high, Math.max(low, value));
        const mid = (low + high) / 2;
        const occupiedCuts = (relation, sides) => {
          if (!alignFacingCorridors) return [];
          const cuts = [];
          for (const other of others) {
            const otherSides = selectedSides.get(other.conn);
            const spacing = portSpacing(relation, other.conn);
            for (const [id, side, point] of [
              [other.conn.from, otherSides.fromSide, other.points[0]],
              [other.conn.to, otherSides.toSide, other.points.at(-1)],
            ]) {
              if ((id === relation.from && side === sides.fromSide) || (id === relation.to && side === sides.toSide)) {
                cuts.push(point[axis] - spacing, point[axis] + spacing);
              }
            }
          }
          return cuts.filter((lane) => lane >= low && lane <= high);
        };
        const lanes = (relation, geometry, sides) => alignFacingCorridors
          ? [...new Set([geometry.start[axis], geometry.end[axis], low, high, mid, ...occupiedCuts(relation, sides)].map(clamp))]
          : [...new Set([geometry.start[axis], geometry.end[axis]])];
        const direct = (geometry, lane) => {
          const start = [...geometry.start];
          const end = [...geometry.end];
          start[axis] = lane;
          end[axis] = lane;
          return { points: [start, end], d: roundedRoute([start, end]) };
        };
        const pairSides = (relation) => (relation === conn ? firstSides
          : relation === second.conn ? secondSides : selectedSides.get(relation));
        let best = null;
        let bestCost = readabilityCost(conn, first, [...others, second])
          + readabilityCost(second.conn, second, [...others, first]);
        for (const firstLane of lanes(conn, firstGeometry, firstSides)) {
          for (const secondLane of lanes(second.conn, secondGeometry, secondSides)) {
            if (alignFacingCorridors && Math.abs(firstLane - secondLane) < minPairGap) continue;
            planningMetrics.reciprocalCandidateCount += 1;
            const firstRoute = { conn, ...direct(firstGeometry, firstLane) };
            const secondRoute = { conn: second.conn, ...direct(secondGeometry, secondLane) };
            const candidates = [firstRoute, secondRoute];
            if (!candidates.every((entry) => withinScenePoints(entry.points))) continue;
            if (!endpointSlotsClear(candidates, others, pairSides)) continue;
            if (!candidates.every((entry, index) => {
              const geometry = entry.conn === conn ? firstGeometry : secondGeometry;
              if (!portHasCornerClearance(geometry.from, geometry.fromSide, entry.points[0])
                  || !portHasCornerClearance(geometry.to, geometry.toSide, entry.points.at(-1))) return false;
              const checkGeometry = alignFacingCorridors ? { ...geometry, crowded: false } : geometry;
              return routeIsClear(entry.conn, entry, checkGeometry, [...others, candidates[1 - index]]);
            })) continue;
            const firstRect = labelRectFor?.(conn, firstRoute.points, {
              routes: [...others.map((entry) => entry.points), ...candidates.map((entry) => entry.points)],
              labels: state.reservedLabels.map((entry) => entry.rect),
            });
            if (!labelClears(firstRect, conn, [...others, secondRoute], state.reservedLabels)) continue;
            const secondRect = labelRectFor?.(second.conn, secondRoute.points, {
              routes: [...others.map((entry) => entry.points), ...candidates.map((entry) => entry.points)],
              labels: [...state.reservedLabels.map((entry) => entry.rect), ...(firstRect ? [firstRect] : [])],
            });
            if (!labelClears(secondRect, second.conn, [...others, firstRoute], [
              ...state.reservedLabels, ...(firstRect ? [{ conn, rect: firstRect }] : []),
            ])) continue;
            const cost = readabilityCost(conn, firstRoute, [...others, secondRoute])
              + readabilityCost(second.conn, secondRoute, [...others, firstRoute]);
            if (cost < bestCost) {
              best = { firstRoute, secondRoute, firstRect, secondRect };
              bestCost = cost;
            }
          }
        }
        if (!best) continue;
        cachePath(conn, best.firstRoute, firstSides);
        cachePath(second.conn, best.secondRoute, secondSides);
        first.points = best.firstRoute.points;
        second.points = best.secondRoute.points;
        planningMetrics.reciprocalImprovedCount += 1;
        jointlyImproved.add(conn);
        jointlyImproved.add(second.conn);
        improved = true;
        state.reservedLabels = [
          ...state.reservedLabels,
          ...(best.firstRect ? [{ conn, rect: best.firstRect }] : []),
          ...(best.secondRect ? [{ conn: second.conn, rect: best.secondRect }] : []),
        ];
      } finally {
        if (!improved) state.reservedLabels = previousLabels;
      }
    }
  }
  // A type-owned corridor (an erd bundled trunk or dedicated lane) is the
  // route its renderer draws around; the generic sweep must not trade it
  // for a shorter lane and leave the bus without its branch.
  const followsPreferredCorridor = (entry) => {
    if (!preferredCandidates) return false;
    const sides = selectedSides.get(entry.conn);
    if (!sides) return false;
    const interior = JSON.stringify(entry.points.slice(1, -1));
    return (preferredCandidates({
      conn: entry.conn,
      from: components.get(entry.conn.from),
      to: components.get(entry.conn.to),
      start: entry.points[0],
      end: entry.points.at(-1),
      fromSide: sides.fromSide,
      toSide: sides.toSide,
    }) || []).some((candidate) => JSON.stringify(candidate) === interior);
  };
  const typeOwned = new Set(resolvedRoutes.filter(followsPreferredCorridor).map((entry) => entry.conn));
  function straightenParallelCorridors() {
    // Plan dense reciprocal lanes together. A reservation above the
    // middle lane otherwise blocks an outer lane before it is tried.
    const groups = new Map();
    for (const entry of resolvedRoutes) {
      const key = JSON.stringify([entry.conn.from, entry.conn.to].sort());
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    // The outside masks can use up to 4px of intrinsic canvas padding
    // while keeping both endpoints of every route inside the scene.
    const labelInBounds = ([x, y]) => x >= Math.max(0, bounds.left) && x <= bounds.right
      && y >= Math.max(0, bounds.top - LABEL_CLEARANCE)
      && y <= bounds.bottom + Math.min(readabilityBottomMargin, LABEL_CLEARANCE);
    for (const group of groups.values()) {
      if (group.length < 3 || group.every(({ conn }) => conn.from === group[0].conn.from)
          || group.some(({ conn }) => typeOwned.has(conn) || hasAuthoredRouteGeometry(conn)
            || hasAuthoredLabelPlacement(conn) || [conn.fromSide, conn.toSide].some(side => side && side !== 'auto'))) continue;
      const lanes = group.map(({ conn }) => {
        const sides = inferredConnectionSides(conn);
        const ports = automaticPorts.get(conn);
        return { conn, sides, points: [ports?.from, ports?.to] };
      });
      if (lanes.some(({ sides, points: [start, end] }) => !start || !end || start[1] !== end[1]
          || !((sides.fromSide === 'right' && sides.toSide === 'left')
            || (sides.fromSide === 'left' && sides.toSide === 'right')))) continue;
      lanes.sort((a, b) => a.points[0][1] - b.points[0][1]);
      // An interior mask is only needed when the usual beside-line
      // placement cannot clear both neighboring tracks.
      const maskWithClearance = 14 + 2 * LABEL_CLEARANCE;
      if (!lanes.slice(1, -1).some(({ conn, points }, index) => conn.label && Math.max(
        points[0][1] - lanes[index].points[0][1],
        lanes[index + 2].points[0][1] - points[0][1],
      ) < maskWithClearance)) continue;
      const members = new Set(group.map(({ conn }) => conn));
      const others = resolvedRoutes.filter(({ conn }) => !members.has(conn));
      const labels = state.reservedLabels.filter(({ conn }) => !members.has(conn));
      const byConnection = new Map(lanes.map((lane) => [lane.conn, lane]));
      const sidesOf = (conn) => byConnection.get(conn)?.sides || selectedSides.get(conn);
      if (!endpointSlotsClear(lanes, others, sidesOf)) continue;
      const routes = [...others, ...lanes];
      const accepted = lanes.every((lane, index) => {
        const { conn, points, sides } = lane;
        const [start, end] = points;
        const from = components.get(conn.from);
        const to = components.get(conn.to);
        const neighbors = routes.filter((entry) => entry !== lane);
        if (!withinScenePoints(points) || !portHasCornerClearance(from, sides.fromSide, start)
            || !portHasCornerClearance(to, sides.toSide, end)
            || !routeIsClear(conn, lane, { ...sides, from, to }, neighbors, labels)
            || crossingCount(conn, points, neighbors) > 0) return false;
        if (!conn.label) return true;
        const baseline = start[1] + (index === 0 ? -10 : index === lanes.length - 1 ? 16 : 3);
        const rect = {
          relation: conn,
          label: conn.label,
          ...connectionLabelBoxAt(conn, [(start[0] + end[0]) / 2, baseline], { spacious: spaciousLabels }),
        };
        if ([...components.values()].some((component) => rectsOverlap(rect, component, 2))
            || !labelClears(rect, conn, routes, labels, labelInBounds)) return false;
        lane.labelAt = [rect.lx, rect.ly];
        labels.push({ conn, rect });
        return true;
      });
      if (!accepted) continue;
      for (const entry of group) {
        const { conn, points, sides, labelAt } = byConnection.get(entry.conn);
        entry.points = points;
        cachePath(conn, { points, d: roundedRoute(points), ...(labelAt ? { labelAt } : {}) }, sides);
        jointlyImproved.add(conn);
      }
      state.reservedLabels = labels;
      planningMetrics.readabilityImprovedCount += group.length;
    }
  }
  function relocatedLabelsFor(conn, routed, others) {
    // A provisional label may occupy an otherwise clear corridor. Move at
    // most one automatic label, on its existing route, and accept the pair
    // only when both labels fit without borrowing other labels' space.
    const displaced = state.reservedLabels.filter((label) => label.conn !== conn && routed.points.slice(1).some((end, index) =>
      segmentIntersectsRect({ start: routed.points[index], end }, label.rect, LABEL_CLEARANCE)));
    if (displaced.length !== 1) return null;
    const owner = displaced[0].conn;
    // The jointly placed lanes publish their label positions with the
    // routes. Keep that plan intact during this single-route repair.
    if (jointlyImproved.has(owner) || typeOwned.has(owner)
        || hasAuthoredRouteGeometry(owner) || hasAuthoredLabelPlacement(owner)) return null;
    const labels = state.reservedLabels.filter((label) => label.conn !== conn && label.conn !== owner);
    const routes = [...others, { conn, points: routed.points }];
    const moved = routes.find((entry) => entry.conn === owner);
    for (const entry of [moved, { conn, points: routed.points }]) {
      const rect = labelRectFor?.(entry.conn, entry.points, {
        routes: routes.map((route) => route.points),
        labels: labels.map((label) => label.rect),
      });
      if (!labelClears(rect, entry.conn, routes, labels)
          || (rect && [...components.values()].some((component) => rectsOverlap(rect, component, -2)))) return null;
      if (rect) labels.push({ conn: entry.conn, rect });
    }
    return labels;
  }
  function improveComplexRoutes(onlyCrossings = false) {
    for (const entry of resolvedRoutes) {
      const { conn } = entry;
      if (jointlyImproved.has(conn) || typeOwned.has(conn) || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)) continue;
      const others = resolvedRoutes.filter((other) => other !== entry);
      // Preserve uncomplicated routes and their established inferred sides.
      // Spend the comparison budget where the complete scene has a reading
      // cost: a crossover, more than two bends, or no room for its label.
      const crossingsBefore = crossingCount(conn, entry.points, others);
      const currentLabel = labelRectFor?.(conn, entry.points, {
        routes: others.map(other => other.points),
        labels: state.reservedLabels.filter(label => label.conn !== conn).map(label => label.rect),
      });
      const labelBlocked = Boolean(conn.label && labelRectFor && !currentLabel);
      if (!labelBlocked && crossingsBefore === 0 && (onlyCrossings || entry.points.length <= 4)) continue;
      let best = null;
      let bestCost = labelBlocked ? Infinity : readabilityCost(conn, { points: entry.points }, others);
      for (const sides of candidateSidePairs(conn)) {
        const geometry = connectionGeometry(conn, sides);
        const candidates = [routedForGeometry(conn, others, geometry)];
        const previousSides = selectedSides.get(conn);
        if (onlyCrossings && repairAutomaticPorts && sides.fromSide === previousSides.fromSide && sides.toSide !== previousSides.toSide) {
          // The existing route may already have a good channel before a
          // detour. Keep its approach and test a turn from that channel
          // into another target side without searching the grid again.
          const axis = sides.toSide === 'top' || sides.toSide === 'bottom' ? 0 : 1;
          const prefixLimit = Math.min(4, entry.points.length - 3);
          for (let index = 1; index < prefixLimit; index += 1) {
            const point = entry.points[index];
            const next = entry.points[index + 1];
            const direction = Math.sign(next[axis] - point[axis]);
            if (!direction || direction !== Math.sign(geometry.end[axis] - point[axis])) continue;
            const turn = [...point];
            turn[axis] = geometry.end[axis];
            const points = normalizeRoutePoints([...entry.points.slice(0, index + 1), turn, geometry.end]);
            candidates.push({ points, d: roundedRoute(points) });
          }
        }
        for (const routed of candidates) {
          planningMetrics.readabilityCandidateCount += 1;
          if (!withinScenePoints(routed.points) || !routeIsClear(conn, routed, geometry, others)) continue;
          if (onlyCrossings && crossingCount(conn, routed.points, others) >= crossingsBefore) continue;
          const cost = readabilityCost(conn, routed, others, bestCost);
          if (cost < bestCost) {
            const rect = labelRectFor?.(conn, routed.points, {
              routes: [...others.map((other) => other.points), routed.points],
              labels: state.reservedLabels.filter((label) => label.conn !== conn).map((label) => label.rect),
            });
            // Include the reserved label in this pass's bounds. In
            // particular, a shorter route must not widen and shrink the graph.
            if (labelRectFor && !labelClears(rect, conn, others, state.reservedLabels.filter(label => label.conn !== conn))) continue;
            if (onlyCrossings && (!endpointSlotsClear([{ conn, points: routed.points }], others,
              relation => relation === conn ? sides : selectedSides.get(relation))
                || (rect && [...components.values()].some(component => rectsOverlap(rect, component, -2))))) continue;
            best = { routed, sides, rect };
            bestCost = cost;
          }
        }
      }
      if (!best) continue;
      cachePath(conn, best.routed, best.sides);
      entry.points = best.routed.points;
      planningMetrics.readabilityImprovedCount += 1;
      state.reservedLabels = state.reservedLabels.filter((label) => label.conn !== conn);
      if (best.rect) state.reservedLabels.push({ conn, rect: best.rect });
    }
  }
  function straightenFacingRoutes() {
    // A bent route between nodes that overlap across the gap separating
    // them can run straight through facing sides inside that overlap.
    // Authored sides must already face. Keep the other paths and slots
    // fixed while testing whether the labels fit with the straight lane.
    // Repeat until a pass straightens nothing: an outer route straightened
    // late in a pass can free the lane an inner route needs, so a single
    // pass leaves inner routes bent when they were evaluated first.
    for (let pass = 0; pass < resolvedRoutes.length; pass += 1) {
      let straightened = false;
      for (const entry of resolvedRoutes) {
        const { conn } = entry;
        if (entry.points.length < 4 || jointlyImproved.has(conn) || typeOwned.has(conn)
            || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)) continue;
        const from = components.get(conn.from);
        const to = components.get(conn.to);
        const facing = facingSides(from, to);
        if (!facing) continue;
        const { axis } = facing;
        const [origin, size] = axis === 1 ? ['y', 'height'] : ['x', 'width'];
        const low = Math.max(from[origin], to[origin]) + AUTOMATIC_PORT_CORNER_GUTTER;
        const high = Math.min(from[origin] + from[size], to[origin] + to[size]) - AUTOMATIC_PORT_CORNER_GUTTER;
        if (high < low
            || (conn.fromSide && conn.fromSide !== 'auto' && conn.fromSide !== facing.fromSide)
            || (conn.toSide && conn.toSide !== 'auto' && conn.toSide !== facing.toSide)) continue;
        const sides = { fromSide: facing.fromSide, toSide: facing.toSide };
        const geometry = connectionGeometry(conn, sides);
        const start = geometry.start;
        const end = geometry.end;
        const clamp = (value) => Math.min(high, Math.max(low, value));
        const others = resolvedRoutes.filter((other) => other !== entry);
        const otherLabels = state.reservedLabels.filter((label) => label.conn !== conn);
        const crossingsBefore = crossingCount(conn, entry.points, others);
        const sidesOf = (relation) => (relation === conn ? sides : selectedSides.get(relation));
        const mid = (low + high) / 2;
        const currentSides = selectedSides.get(conn);
        const facingZ = alignFacingCorridors && entry.points.length === 4
          && currentSides?.fromSide === facing.fromSide && currentSides?.toSide === facing.toSide;
        const occupiedCuts = [];
        if (facingZ) {
          for (const other of others) {
            const otherSides = selectedSides.get(other.conn);
            const spacing = portSpacing(conn, other.conn);
            for (const [id, side, point] of [
              [other.conn.from, otherSides.fromSide, other.points[0]],
              [other.conn.to, otherSides.toSide, other.points.at(-1)],
            ]) {
              if ((id === conn.from && side === sides.fromSide) || (id === conn.to && side === sides.toSide)) {
                occupiedCuts.push(point[axis] - spacing, point[axis] + spacing);
              }
            }
          }
        }
        const candidateLanes = facingZ
          ? [
            start[axis], end[axis], (start[axis] + end[axis]) / 2, mid,
            entry.points[0][axis], entry.points.at(-1)[axis], low, high,
            ...occupiedCuts.filter((lane) => lane > low && lane < high)
              .sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b),
          ]
          : [start[axis], end[axis], (start[axis] + end[axis]) / 2, mid];
        const checkGeometry = facingZ ? { ...geometry, crowded: false } : geometry;
        for (const lane of new Set(candidateLanes.map(clamp))) {
          const points = [[...start], [...end]];
          points[0][axis] = lane;
          points[1][axis] = lane;
          const routed = { conn, points, d: roundedRoute(points) };
          if (!withinScenePoints(points)
              || !portHasCornerClearance(from, sides.fromSide, points[0])
              || !portHasCornerClearance(to, sides.toSide, points[1])
              || !endpointSlotsClear([routed], others, sidesOf)
              || !routeIsClear(conn, routed, checkGeometry, others)
              || !routeClearsReservedLabels(conn, points)
              || crossingCount(conn, points, others) > crossingsBefore) continue;
          const rect = labelRectFor?.(conn, points, {
            routes: [...others.map((other) => other.points), points],
            labels: otherLabels.map((label) => label.rect),
          });
          if (!labelClears(rect, conn, others, otherLabels)) continue;
          cachePath(conn, { points, d: routed.d }, sides);
          entry.points = points;
          planningMetrics.readabilityImprovedCount += 1;
          state.reservedLabels = [...otherLabels, ...(rect ? [{ conn, rect }] : [])];
          straightened = true;
          break;
        }
      }
      if (!straightened) break;
    }
  }
  function simplifyResidualRoutes() {
    // Try off-center ports and short orthogonal routes after the regular
    // planner has settled. Keep every other route and label in place.
    const maximumCandidatesPerRoute = 4_096;
    const maximumCandidates = 16_384;
    const nearbyComponentMarginPx = 2.001;
    const pathLengthTolerancePx = 0.0001;
    const horizontal = side => side === 'left' || side === 'right';
    const direction = side => side === 'right' || side === 'bottom' ? 1 : -1;
    // The SVG origin is fixed. A label in blank space above or left of
    // the scene can still fit in the same viewBox.
    const labelInBounds = ([x, y]) => x >= 0 && x <= bounds.right && y >= 0 && y <= bounds.bottom;
    const hasPinnedLabel = ({ conn }) => Boolean(conn.label && Array.isArray(conn.labelAt));
    // A detached pinned label can block the short path for another
    // relationship. Repair its own automatic arrow first when possible.
    const entries = [
      ...resolvedRoutes.filter(hasPinnedLabel),
      ...resolvedRoutes.filter(entry => !hasPinnedLabel(entry)),
    ];
    for (const entry of entries) {
      const { conn } = entry;
      const pinned = hasPinnedLabel(entry) ? connectionLabelBoxAt(conn, conn.labelAt) : null;
      if (entry.points.length <= 4 || jointlyImproved.has(conn) || typeOwned.has(conn) || hasAuthoredRouteGeometry(conn)
          || (hasAuthoredLabelPlacement(conn) && !pinned) || conn.from === conn.to) continue;
      const others = resolvedRoutes.filter(other => other !== entry);
      const previousCrossings = others.map(other => crossingPoints(entry.points, other));
      const crossingTotal = previousCrossings.reduce((total, count) => total + count, 0);
      if (pinned && (!crossingTotal || routeLabelDistance(entry.points, pinned, 20) <= 20)) continue;
      const length = routeLength(entry.points) + (pinned ? 3 * interiorSegmentPx : 0);
      const labels = state.reservedLabels.filter(label => label.conn !== conn);
      const routes = others.map(other => other.points);
      const fromBox = components.get(conn.from);
      const toBox = components.get(conn.to);
      // Any point on a path within this length must be reachable from
      // both endpoints. Take their outer extents and include clearance.
      const left = (fromBox.x + toBox.x - length) / 2 - nearbyComponentMarginPx;
      const right = (fromBox.x + fromBox.width + toBox.x + toBox.width + length) / 2 + nearbyComponentMarginPx;
      const top = (fromBox.y + toBox.y - length) / 2 - nearbyComponentMarginPx;
      const bottom = (fromBox.y + fromBox.height + toBox.y + toBox.height + length) / 2 + nearbyComponentMarginPx;
      const nearby = [...components.values()].filter(box =>
        box.x <= right && box.x + box.width >= left && box.y <= bottom && box.y + box.height >= top);
      const obstacles = [...nearby, ...frames, ...labels.map(({ rect }) => rect)];
      const segments = routes.flatMap(points => points.slice(1).map((end, index) => [points[index], end]));
      let remaining = Math.min(maximumCandidatesPerRoute, maximumCandidates - planningMetrics.residualCandidateCount);
      if (!remaining) break;
      const ownedLabels = labels.flatMap(({ conn: owner, rect }) => {
        const distance = routeLabelDistance(pathCache.get(owner).points, rect, 20);
        return distance <= 20 && routeLabelDistance(entry.points, rect, distance) > distance
          ? [{ rect, distance }] : [];
      });
      const slots = (rect, side, preferred) => {
        const axis = Number(horizontal(side));
        const origin = axis ? rect.y : rect.x;
        const size = axis ? rect.height : rect.width;
        const inset = Math.min(AUTOMATIC_PORT_CORNER_GUTTER, size / 2);
        const low = origin + inset;
        const high = origin + size - inset;
        const values = [preferred[axis], low, high];
        if (pinned) values.push(low + portSpacing(conn, conn), high - portSpacing(conn, conn));
        for (const { conn: other, field, sideField } of incidentEndpoints.get(rect.id) || []) {
          if (other === conn || selectedSides.get(other)[sideField] !== side) continue;
          const port = pathCache.get(other).points.at(field === 'from' ? 0 : -1);
          const gap = portSpacing(conn, other);
          values.push(port[axis] - gap, port[axis] + gap);
        }
        return [...new Set(values)].filter(value => value >= low && value <= high);
      };
      let best;
      sidePairs: for (const sides of candidateSidePairs(conn)) {
        const geometry = connectionGeometry(conn, sides);
        const { from, to, start, end, fromSide, toSide } = geometry;
        const sourceAxis = Number(horizontal(fromSide));
        const targetAxis = Number(horizontal(toSide));
        const starts = slots(from, fromSide, start);
        const ends = slots(to, toSide, end);
        if (sourceAxis === targetAxis) {
          starts.push(...ends.filter(value => portHasCornerClearance(from, fromSide, withCoordinate(start, sourceAxis, value))));
          ends.push(...starts.filter(value => portHasCornerClearance(to, toSide, withCoordinate(end, targetAxis, value))));
        }
        const axis = 1 - sourceAxis;
        const step = direction(fromSide);
        const lastStep = direction(toSide);
        const stub = Math.max(interiorSegmentPx, microSegmentPx);
        const startLimit = start[axis] + step * stub;
        const endLimit = end[axis] + lastStep * stub;
        const coordinates = [(startLimit + endLimit) / 2, startLimit, endLimit, ...entry.points.map(point => point[axis])];
        if (pinned) {
          const [origin, span] = axis ? [pinned.y, pinned.height] : [pinned.x, pinned.width];
          coordinates.push(origin - 8, origin + span + 8);
        }
        if (sourceAxis === targetAxis) {
          // A two-turn route spends its transverse span plus the two
          // approach legs. Ignore cuts outside the union of feasible
          // channels and outside the span of the endpoint ports.
          const sourceLow = Math.min(...starts);
          const sourceHigh = Math.max(...starts);
          const targetLow = Math.min(...ends);
          const targetHigh = Math.max(...ends);
          const acrossLow = Math.min(sourceLow, targetLow);
          const acrossHigh = Math.max(sourceHigh, targetHigh);
          const alongBudget = length - Math.max(0, sourceLow - targetHigh, targetLow - sourceHigh);
          const from = start[axis];
          const to = end[axis];
          const low = Math.max((from + to - alongBudget) / 2,
            step > 0 ? startLimit : -Infinity, lastStep > 0 ? endLimit : -Infinity);
          const high = Math.min((from + to + alongBudget) / 2,
            step < 0 ? startLimit : Infinity, lastStep < 0 ? endLimit : Infinity);
          const cuts = [startLimit, endLimit, low, high];
          const collectCuts = ([x1, y1], [x2, y2]) => {
            const [axisStart, axisEnd, acrossStart, acrossEnd] = axis ? [y1, y2, x1, x2] : [x1, x2, y1, y2];
            if (Math.max(acrossStart, acrossEnd) < acrossLow || Math.min(acrossStart, acrossEnd) > acrossHigh
                || Math.max(axisStart, axisEnd) < low || Math.min(axisStart, axisEnd) > high) return;
            cuts.push(axisStart, axisEnd);
          };
          for (const rect of obstacles) collectCuts([rect.x, rect.y], [rect.x + rect.width, rect.y + rect.height]);
          for (const [start, end] of segments) collectCuts(start, end);
          const ordered = [...new Set(cuts)].sort((a, b) => a - b);
          coordinates.push(...ordered.slice(1).map((cut, index) => (ordered[index] + cut) / 2)
            .filter(value => value >= low && value <= high));
        }
        const channels = [...new Set(coordinates)].filter(value =>
          step * (value - startLimit) >= 0 && lastStep * (value - endLimit) >= 0);
        const sidesOf = relation => relation === conn ? sides : selectedSides.get(relation);
        const consider = (points, drift) => {
          remaining -= 1;
          planningMetrics.residualCandidateCount += 1;
          const span = routeLength(points);
          if (span > length + pathLengthTolerancePx || !withinScenePoints(points)) return;
          const labelGap = pinned ? routeLabelDistance(points,
            { x: pinned.lx, y: pinned.ly, width: 0, height: 0 }, Infinity) : 0;
          const order = best ? points.length - best.points.length
            || labelGap - best.labelGap
            || (Math.abs(span - best.length) > pathLengthTolerancePx ? span - best.length : drift - best.drift) : -1;
          if (best?.crossings === 0 && order >= 0) return;
          if (!endpointSlotsClear([{ conn, points }], others, sidesOf)
              || !routeIsClear(conn, { points }, { ...geometry, crowded: false }, others, state.reservedLabels, nearby)) return;
          let crossings = 0;
          for (const [index, other] of others.entries()) {
            const previous = previousCrossings[index];
            const current = crossingPoints(points, other, previous + 1);
            if (current > previous) return;
            crossings += current;
          }
          if (pinned && crossings >= crossingTotal) return;
          if (best && (crossings - best.crossings || order) >= 0) return;
          const rect = pinned ?? labelRectFor?.(conn, points, { routes: [...routes, points], labels: labels.map(label => label.rect) });
          if (!labelClears(rect, conn, others, labels, labelInBounds)
              || (rect && !labelFollowsRoute(rect, points, others))
              || ownedLabels.some(({ rect, distance }) => routeLabelDistance(points, rect, distance) <= distance)) return;
          best = { points, sides, rect, length: span, drift, crossings, labelGap };
        };
        for (const fromValue of new Set(starts)) {
          for (const toValue of new Set(ends)) {
            if (!remaining) break sidePairs;
            const source = withCoordinate(start, sourceAxis, fromValue);
            const target = withCoordinate(end, targetAxis, toValue);
            const drift = Math.abs(start[sourceAxis] - fromValue) + Math.abs(end[targetAxis] - toValue);
            if (sourceAxis !== targetAxis) {
              consider([source, withCoordinate(source, axis, target[axis]), target], drift);
            } else if (fromValue === toValue) {
              consider([source, target], drift);
            } else {
              for (const channel of channels) {
                if (!remaining) break sidePairs;
                consider([source, withCoordinate(source, axis, channel), withCoordinate(target, axis, channel), target], drift);
              }
            }
          }
        }
      }
      if (!best) continue;
      const { points, sides, rect } = best;
      const routed = { points, d: roundedRoute(points), ...(rect ? { labelAt: [rect.lx, rect.ly] } : {}) };
      if (acceptSimplification && connections.some(connection => connection.label)
          && !acceptSimplification(other => pathCache.get(other), other => other === conn ? routed : pathCache.get(other))) {
        planningMetrics.residualLabelRejectionCount += 1;
        continue;
      }
      cachePath(conn, routed, sides);
      entry.points = points;
      state.reservedLabels = [...labels, ...(rect ? [{ conn, rect }] : [])];
      planningMetrics.readabilityImprovedCount += 1;
    }
  }

  function uncrossEndpointPorts() {
    const combinedLengthTolerancePx = 0.0001;
    // Two elbows can cross because of the order of ports on a shared
    // endpoint side. Exchanging the occupied slots leaves the rest of each
    // path intact and needs no new obstacle or port search.
    const groups = new Map();
    for (const entry of resolvedRoutes) {
      const { conn, points } = entry;
      if (points.length < 3 || jointlyImproved.has(conn) || typeOwned.has(conn)
          || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)
          || [conn.fromSide, conn.toSide].some(side => side && side !== 'auto')) continue;
      const { fromSide, toSide } = selectedSides.get(conn);
      for (const [id, side, incoming] of [[conn.from, fromSide, false], [conn.to, toSide, true]]) {
        const key = `${id}:${side}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ entry, side, incoming });
      }
    }
    // Read the elbow outward from the common endpoint, even for an
    // incoming route. The saved path still follows its original direction.
    const endpointPoint = ({ entry, incoming }, offset) => entry.points.at(incoming ? -1 - offset : offset);
    for (const group of groups.values()) {
      for (const [index, leftEndpoint] of group.entries()) {
        for (const rightEndpoint of group.slice(index + 1)) {
          const { entry: left, side } = leftEndpoint;
          const { entry: right } = rightEndpoint;
          if (left === right || left.points.length < 3 || right.points.length < 3
              || (countSharedEndpointCrossings && !crossingPoints(left.points, right, 1))) continue;
          const leftPort = endpointPoint(leftEndpoint, 0);
          const leftElbow = endpointPoint(leftEndpoint, 1);
          const rightPort = endpointPoint(rightEndpoint, 0);
          const rightElbow = endpointPoint(rightEndpoint, 1);
          if (!properSegmentIntersection(leftPort, leftElbow, rightElbow, endpointPoint(rightEndpoint, 2))
              && !properSegmentIntersection(rightPort, rightElbow, leftElbow, endpointPoint(leftEndpoint, 2))) continue;
          const entries = [left, right];
          const coordinate = side === 'left' || side === 'right' ? 1 : 0;
          const candidates = [leftEndpoint, rightEndpoint].map((endpoint, entryIndex) => {
            const { entry: { conn, points }, incoming } = endpoint;
            const shifted = points.map(point => [...point]);
            const portIndex = incoming ? shifted.length - 1 : 0;
            const elbowIndex = portIndex + (incoming ? -1 : 1);
            shifted[portIndex][coordinate] = shifted[elbowIndex][coordinate] = [rightPort, leftPort][entryIndex][coordinate];
            return { conn, points: normalizeRoutePoints(shifted) };
          });
          if (crossingPoints(candidates[0].points, candidates[1], 1)
              || routeLength(candidates[0].points) + routeLength(candidates[1].points)
                > routeLength(left.points) + routeLength(right.points) + combinedLengthTolerancePx) continue;
          const others = resolvedRoutes.filter(entry => !entries.includes(entry));
          const labels = state.reservedLabels.filter(label => label.conn !== left.conn && label.conn !== right.conn);
          if (!endpointSlotsClear(candidates, others, conn => selectedSides.get(conn))) continue;
          const routes = [...others, ...candidates];
          const clear = candidates.every(({ conn, points }, entryIndex) => {
            const geometry = connectionGeometry(conn, selectedSides.get(conn));
            if (!withinScenePoints(points)
                || !routeIsClear(conn, { points }, { ...geometry, start: points[0], end: points.at(-1), crowded: false },
                  routes.filter(entry => entry.conn !== conn), labels)
                || others.some(entry => crossingPoints(points, entry)
                  > crossingPoints(entries[entryIndex].points, entry))) return false;
            const rect = labelRectFor?.(conn, points, {
              routes: routes.map(entry => entry.points),
              labels: labels.map(label => label.rect),
            });
            if (!labelClears(rect, conn, routes, labels)
                || (rect && [...components.values()].some(component => rectsOverlap(rect, component, -2)))) return false;
            if (rect) labels.push({ conn, rect });
            return true;
          });
          if (!clear) continue;
          candidates.forEach(({ conn, points }, entryIndex) => {
            cachePath(conn, { points, d: roundedRoute(points) }, selectedSides.get(conn));
            entries[entryIndex].points = points;
          });
          state.reservedLabels = labels;
          planningMetrics.readabilityImprovedCount += candidates.length;
        }
      }
    }
  }

  function separateNearbyLanes() {
    const portGapTolerancePx = 0.0001;
    // Slide one leg between existing elbows or on an automatic port.
    // Keep the rest of the route and the ports on other routes stable.
    for (const entry of resolvedRoutes) {
      const { conn, points } = entry;
      if (points.length < 3 || hasAuthoredLabelPlacement(conn) || hasAuthoredRouteGeometry(conn)
          || conn.from === conn.to || typeOwned.has(conn)) continue;
      const sides = selectedSides.get(conn);
      const others = resolvedRoutes.filter(other => other !== entry);
      const geometry = connectionGeometry(conn, sides);
      const labels = state.reservedLabels.filter(label => label.conn !== conn);
      const moves = [];
      for (const [end, index, at] of [['to', points.length - 2, -1], ['from', 0, 0]]) {
        const side = sides[`${end}Side`];
        const axis = side === 'top' || side === 'bottom' ? 0 : 1;
        const longDeparture = route => Math.abs(route[0][1 - axis] - route[1][1 - axis]) >= MIN_PARALLEL_DEPARTURE;
        if (at === 0 && !longDeparture(points)) continue;
        const original = points.at(at)[axis];
        const neighbors = others.filter(other => other.conn[end] === conn[end]
          && selectedSides.get(other.conn)[`${end}Side`] === side
          && (at === -1 || longDeparture(other.points))).map(other => other.points.at(at)[axis]);
        if (!neighbors.some(value => Math.abs(value - original) < READABLE_PORT_GAP)) continue;
        moves.push(...neighbors.flatMap(value => [value - READABLE_PORT_GAP, value + READABLE_PORT_GAP])
          .filter(value => neighbors.every(other => Math.abs(other - value) >= READABLE_PORT_GAP - portGapTolerancePx))
          .sort((a, b) => Math.abs(a - original) - Math.abs(b - original) || a - b)
          .map(value => ({ index, across: axis, value })));
      }
      for (const other of others) {
        if (other.conn.from !== conn.to || other.conn.to !== conn.from) continue;
        for (const { index, across, separation } of closeReciprocalLanes(points, other.points)) {
          if (index === 0 || index === points.length - 2 || separation === 0) continue;
          moves.push({ index, across, value: points[index][across]
            + Math.sign(separation) * (READABLE_PORT_GAP - Math.abs(separation)) });
        }
      }
      for (const { index, across, value } of moves) {
        const shifted = points.map(point => [...point]);
        shifted[index][across] = shifted[index + 1][across] = value;
        const next = normalizeRoutePoints(shifted);
        const approach = path => routeLength(path.slice(-2));
        // Widening the parallel legs must leave room for the marker.
        if (approach(next) < Math.min(approach(points), 16)
            || routeLength(next) > routeLength(points) + 8 || !routeMeetsCompositionFloors(next)
            || !portHasCornerClearance(components.get(conn.from), sides.fromSide, next[0])
            || !portHasCornerClearance(components.get(conn.to), sides.toSide, next.at(-1))
            || !withinScenePoints(next)
            || !endpointSlotsClear([{ conn, points: next }], others, other => selectedSides.get(other))
            || !routeIsClear(conn, { points: next }, { ...geometry, crowded: false }, others, labels)
            || others.some(other => crossingPoints(next, other) > crossingPoints(points, other))) continue;
        const rect = labelRectFor?.(conn, next, { routes: [...others.map(other => other.points), next], labels: labels.map(label => label.rect) });
        if (!labelClears(rect, conn, others, labels)) continue;
        const routed = { points: next, d: roundedRoute(next), ...(rect ? { labelAt: [rect.lx, rect.ly] } : {}) };
        if (acceptSimplification && !acceptSimplification(other => pathCache.get(other),
          other => other === conn ? routed : pathCache.get(other))) continue;
        entry.points = next;
        cachePath(conn, routed, sides);
        state.reservedLabels = [...labels, ...(rect ? [{ conn, rect }] : [])];
        break;
      }
    }
  }

  function separateParallelRuns() {
    const probeBudget = 160;
    const compositionBudget = 12;
    const maxRunsPerRoute = 6;
    const maxCompositionsPerRoute = 4;
    const runLengthTolerancePx = 0.0001;
    const frameSegments = frameBorders.map(border => [border.start, border.end]);
    const measure = (entry, others) => {
      const runs = [];
      let parallel = 0;
      let debt = 0;
      for (const other of others) {
        const gap = parallelGap(entry.conn, other.conn);
        for (const run of closeParallelRuns(entry.points, other.points, gap)) {
          runs.push(run);
          parallel += run.overlap;
          debt += run.overlap * (1 - Math.abs(run.separation) / run.gap);
        }
      }
      const borders = [];
      let frame = 0;
      for (const segment of frameSegments) {
        for (const run of closeParallelRuns(entry.points, segment, READABLE_FRAME_GAP)) {
          if (run.overlap < 24) continue;
          borders.push(run);
          frame += run.overlap;
        }
      }
      return { runs, borders, parallel, frame, debt };
    };
    const ranked = resolvedRoutes.map(entry => ({ entry, ...measure(entry, resolvedRoutes.filter(other => other !== entry)) }))
      .sort((a, b) => b.debt + b.frame - a.debt - a.frame);
    let probes = probeBudget;
    let compositions = compositionBudget;
    for (const { entry, parallel, frame } of ranked) {
      if (!probes || (!parallel && !frame)) break;
      const { conn, points } = entry;
      if (typeOwned.has(conn) || conn.from === conn.to || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)
          || [conn.fromSide, conn.toSide].some(side => side && side !== 'auto')) continue;
      const others = resolvedRoutes.filter(other => other !== entry);
      const before = measure(entry, others);
      if (!before.parallel && !before.frame) continue;
      const oldSides = selectedSides.get(conn);
      const from = components.get(conn.from);
      const to = components.get(conn.to);
      const labels = state.reservedLabels.filter(label => label.conn !== conn);
      const previousCrossings = others.map(other => crossingPoints(points, other));
      const budget = routeBudgetMetrics({ routedRelations: [entry] });
      const length = routeLength(points);
      const approach = path => routeLength(path.slice(-2));
      const maxLength = length + Math.min(before.frame ? 40 : 24, length * 0.2);
      const moves = [];
      for (const { index, across, separation, gap } of [...before.runs, ...before.borders]
        .sort((a, b) => b.overlap - a.overlap).slice(0, maxRunsPerRoute)) {
        const peer = points[index][across] - separation;
        for (const direction of (separation < 0 ? [-1, 1] : [1, -1])) {
          const shifted = points.map(point => [...point]);
          shifted[index][across] = shifted[index + 1][across] = peer + direction * gap;
          moves.push({ points: normalizeRoutePoints(shifted), sides: oldSides });
        }
      }
      // Staggered reciprocal elbows may leave no usable room in their
      // shared corridor. Try a different face with at most one turn.
      const alternatePorts = (box, side, point, previous, pinnedSide) => {
        if (side === pinnedSide) return [previous];
        const axis = side === 'top' || side === 'bottom' ? 0 : 1;
        const low = (axis ? box.y : box.x) + 16;
        const high = (axis ? box.y + box.height : box.x + box.width) - 16;
        const near = [...point];
        near[axis] = Math.max(low, Math.min(high, previous[axis]));
        return [near, point];
      };
      for (const sides of candidateSidePairs(conn)) {
        const { start, end } = connectionGeometry(conn, sides);
        const starts = alternatePorts(from, sides.fromSide, start, points[0], oldSides.fromSide);
        const ends = alternatePorts(to, sides.toSide, end, points.at(-1), oldSides.toSide);
        for (const first of starts) for (const last of ends) {
          for (const elbow of [[first[0], last[1]], [last[0], first[1]]]) {
            moves.push({ points: normalizeRoutePoints([first, elbow, last]), sides });
          }
        }
      }
      const seen = new Map();
      const feasible = [];
      for (const { points: next, sides } of moves) {
        if (next.length < 2 || !withinScenePoints(next)
            || routeLength(next) > maxLength || next.length > Math.max(4, points.length)
            || approach(next) < Math.min(approach(points), 16)
            || !addRoutePoints(seen, next)) continue;
        const after = measure({ conn, points: next }, others);
        if (after.parallel > before.parallel + runLengthTolerancePx || after.frame > before.frame + runLengthTolerancePx
            || after.debt > before.debt + runLengthTolerancePx
            || (after.debt >= before.debt - runLengthTolerancePx
                && after.frame >= before.frame - runLengthTolerancePx)) continue;
        const nextBudget = routeBudgetMetrics({ routedRelations: [{ points: next }] });
        if (nextBudget.routesOverSuggestedStretch > budget.routesOverSuggestedStretch) continue;
        if (!probes) break;
        probes -= 1;
        if (!portHasCornerClearance(from, sides.fromSide, next[0]) || !portHasCornerClearance(to, sides.toSide, next.at(-1))
            || !endpointSlotsClear([{ conn, points: next }], others, other => other === conn ? sides : selectedSides.get(other))
            || !routeIsClear(conn, { points: next }, { ...sides, from, to }, others, [])
            || others.some((other, index) => crossingPoints(next, other, previousCrossings[index] + 1) > previousCrossings[index])) continue;
        const gain = before.debt + before.frame - after.debt - after.frame;
        const rect = labelRectFor?.(conn, next, { routes: [...others.map(other => other.points), next], labels: labels.map(label => label.rect) });
        const hint = labelClears(rect, conn, others, labels) ? rect : null;
        const routed = { points: next, d: roundedRoute(next), ...(hint ? { labelAt: [hint.lx, hint.ly] } : {}) };
        feasible.push({ routed, sides, rect: hint, gain, length: routeLength(next) });
      }
      // Provisional labels can block the best lane on paper. Check the
      // final composition, including label ownership, before committing.
      const chosen = feasible.sort((a, b) => b.gain - a.gain || a.length - b.length).slice(0, maxCompositionsPerRoute)
        .find(candidate => {
          if (!compositions) return false;
          compositions -= 1;
          return !acceptSimplification || acceptSimplification(other => pathCache.get(other),
            other => other === conn ? candidate.routed : pathCache.get(other));
        });
      if (!chosen) continue;
      entry.points = chosen.routed.points;
      cachePath(conn, chosen.routed, chosen.sides);
      state.reservedLabels = [...labels, ...(chosen.rect ? [{ conn, rect: chosen.rect }] : [])];
    }

    // Both facing shafts can use their spare corner clearance when neither
    // one can reach the target while the other stays in its original slot.
    const movable = resolvedRoutes.filter(({ conn, points }) => points.length === 2 && !typeOwned.has(conn)
      && conn.from !== conn.to && !hasAuthoredRouteGeometry(conn) && !hasAuthoredLabelPlacement(conn)
      && [conn.fromSide, conn.toSide].every(side => !side || side === 'auto'));
    const sidesOf = conn => selectedSides.get(conn);
    const limits = (entry, axis) => {
      const { fromSide, toSide } = sidesOf(entry.conn);
      const expected = axis ? ['left', 'right'] : ['top', 'bottom'];
      if (!expected.includes(fromSide) || !expected.includes(toSide) || fromSide === toSide) return null;
      const edges = [entry.conn.from, entry.conn.to].map(id => {
        const box = components.get(id);
        const [start, extent] = axis ? [box.y, box.height] : [box.x, box.width];
        const inset = Math.min(16, extent / 2);
        return [start + inset, start + extent - inset];
      });
      return [Math.max(edges[0][0], edges[1][0]), Math.min(edges[0][1], edges[1][1])];
    };
    for (const [index, first] of movable.entries()) {
      for (const second of movable.slice(index + 1)) {
        if (!probes || !compositions) return;
        if (!reciprocalPair(first.conn, second.conn)) continue;
        const gap = parallelGap(first.conn, second.conn);
        const [run] = closeParallelRuns(first.points, second.points, gap);
        if (!run || !run.separation) continue;
        const axis = run.across;
        const pair = run.separation < 0 ? [first, second] : [second, first];
        const [low, high] = pair.map(entry => limits(entry, axis));
        if (!low || !high) continue;
        const min = Math.max(low[0], high[0] - gap);
        const max = Math.min(low[1], high[1] - gap);
        if (min > max) continue;
        const [a, b] = pair.map(entry => entry.points[0][axis]);
        const clamp = lane => Math.min(max, Math.max(min, lane));
        const members = new Set(pair.map(entry => entry.conn));
        const others = resolvedRoutes.filter(entry => !members.has(entry.conn));
        const labels = state.reservedLabels.filter(label => !members.has(label.conn));
        for (const lane of new Set([clamp((a + b - gap) / 2), clamp(a), clamp(b - gap), min, max])) {
          if (!probes || !compositions) return;
          probes -= 1;
          const candidates = pair.map(({ conn, points }, offset) => ({ conn, points: points.map(point => {
            const moved = [...point];
            moved[axis] = lane + offset * gap;
            return moved;
          }) }));
          if (!endpointSlotsClear(candidates, others, sidesOf)) continue;
          if (!candidates.every((entry, i) => {
            const { conn, points } = entry;
            const peers = [...others, candidates[1 - i]];
            const previous = measure(pair[i], [...others, pair[1 - i]]);
            const next = measure(entry, peers);
            return withinScenePoints(points) && next.frame <= previous.frame + runLengthTolerancePx
              && next.parallel <= previous.parallel + runLengthTolerancePx && next.debt < previous.debt
              && routeIsClear(conn, entry, connectionGeometry(conn, sidesOf(conn)), peers, [])
              && others.every(other => crossingPoints(points, other) <= crossingPoints(pair[i].points, other));
          })) continue;
          const nextLabels = [...labels];
          const routes = [...others, ...candidates];
          const alternatives = new Map(candidates.map(({ conn, points }) => {
            const rect = labelRectFor?.(conn, points, {
              routes: routes.map(route => route.points), labels: nextLabels.map(label => label.rect),
            });
            const hint = labelClears(rect, conn, routes, nextLabels) ? rect : null;
            if (hint) nextLabels.push({ conn, rect: hint });
            return [conn, { points, d: roundedRoute(points), ...(hint ? { labelAt: [hint.lx, hint.ly] } : {}) }];
          }));
          compositions -= 1;
          if (acceptSimplification && !acceptSimplification(conn => pathCache.get(conn),
            conn => alternatives.get(conn) ?? pathCache.get(conn))) continue;
          for (const entry of pair) {
            const routed = alternatives.get(entry.conn);
            entry.points = routed.points;
            cachePath(entry.conn, routed, sidesOf(entry.conn));
          }
          state.reservedLabels = nextLabels;
          break;
        }
      }
    }
  }
  state.allowGridSearch = false;
  try {
    if (repairAutomaticPorts) straightenParallelCorridors();
    improveReciprocalPairs();
    improveComplexRoutes();
    straightenFacingRoutes();
    // Finish the established route/straightening plan first. Moving a
    // label earlier could prevent a later edge from taking its straight
    // corridor, even though the local candidate was cheaper.
    for (const entry of resolvedRoutes) {
      const { conn } = entry;
      if (jointlyImproved.has(conn) || typeOwned.has(conn) || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)) continue;
      const others = resolvedRoutes.filter((other) => other !== entry);
      if (entry.points.length <= 4 && crossingCount(conn, entry.points, others) === 0) continue;
      let best = null;
      let bestCost = readabilityCost(conn, entry, others);
      if (labelRectFor && state.reservedLabels.some((label) => label.conn !== conn)) {
        // One additional side sweep, with no grid search or cascading
        // relayout. Temporary reservations can be ignored only after a
        // replacement placement is verified against the complete scene.
        for (const sides of candidateSidePairs(conn)) {
          const geometry = connectionGeometry(conn, sides);
          let routed;
          let clear;
          state.honourReservedLabels = false;
          try {
            routed = routedForGeometry(conn, others, geometry);
            clear = routeIsClear(conn, routed, geometry, others);
          } finally {
            state.honourReservedLabels = true;
          }
          planningMetrics.labelRelocationCandidateCount += 1;
          if (!clear || !withinScenePoints(routed.points)) continue;
          const cost = readabilityCost(conn, routed, others, bestCost);
          if (cost >= bestCost || crossingCount(conn, routed.points, others) > crossingCount(conn, entry.points, others)
              || !endpointSlotsClear([{ conn, points: routed.points }], others,
                (relation) => relation === conn ? sides : selectedSides.get(relation))) continue;
          const labels = relocatedLabelsFor(conn, routed, others);
          if (!labels) continue;
          best = { routed, sides, labels };
          bestCost = cost;
        }
      }
      if (!best) continue;
      cachePath(conn, best.routed, best.sides);
      entry.points = best.routed.points;
      state.reservedLabels = best.labels;
      planningMetrics.labelRelocationImprovedCount += 1;
    }
    // A side's midpoint may be blocked even when a corner port has a
    // clear one-bend route. Probe bent automatic routes, keeping
    // all other paths/labels fixed and the existing corner inset intact.
    // Eight perpendicular side pairs, at most three slots per endpoint:
    // 72 cheap candidates per route, without another grid search.
    for (const entry of resolvedRoutes) {
      const { conn } = entry;
      if (entry.points.length < 4 || jointlyImproved.has(conn) || typeOwned.has(conn)
          || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)) continue;
      const others = resolvedRoutes.filter((other) => other !== entry);
      const labels = state.reservedLabels.filter((label) => label.conn !== conn);
      const crossingsBefore = crossingCount(conn, entry.points, others);
      let best = null;
      let bestCost = readabilityCost(conn, entry, others);
      const slots = (rect, side, preferred) => {
        const horizontal = side === 'left' || side === 'right';
        const axis = horizontal ? 1 : 0;
        const origin = horizontal ? rect.y : rect.x;
        const size = horizontal ? rect.height : rect.width;
        const inset = Math.min(AUTOMATIC_PORT_CORNER_GUTTER, size / 2);
        return [...new Set([preferred[axis], origin + inset, origin + size - inset])].map((value) => {
          const point = [...preferred];
          point[axis] = value;
          return point;
        }).filter((point) => portHasCornerClearance(rect, side, point));
      };
      for (const sides of candidateSidePairs(conn)) {
        const horizontal = (side) => side === 'left' || side === 'right';
        if (horizontal(sides.fromSide) === horizontal(sides.toSide)) continue;
        const geometry = connectionGeometry(conn, sides);
        for (const start of slots(geometry.from, sides.fromSide, geometry.start)) {
          for (const end of slots(geometry.to, sides.toSide, geometry.end)) {
            const corner = horizontal(sides.fromSide) ? [end[0], start[1]] : [start[0], end[1]];
            const points = normalizeRoutePoints([start, corner, end]);
            if (points.length !== 3 || !withinScenePoints(points)) continue;
            const routed = { points };
            if (!routeIsClear(conn, routed, { ...geometry, start, end, crowded: false }, others)
                || !endpointSlotsClear([{ conn, points }], others,
                  (relation) => relation === conn ? sides : selectedSides.get(relation))) continue;
            const cost = readabilityCost(conn, routed, others, bestCost);
            if (cost >= bestCost || crossingCount(conn, points, others) > crossingsBefore) continue;
            const rect = labelRectFor?.(conn, points, {
              routes: [...others.map((other) => other.points), points],
              labels: labels.map((label) => label.rect),
            });
            if (!labelClears(rect, conn, others, labels)
                || (rect && [...components.values()].some((component) => rectsOverlap(rect, component, -2)))) continue;
            best = { routed, sides, rect };
            bestCost = cost;
          }
        }
      }
      if (!best) continue;
      cachePath(conn, best.routed, best.sides);
      entry.points = best.routed.points;
      state.reservedLabels = [...labels, ...(best.rect ? [{ conn, rect: best.rect }] : [])];
      planningMetrics.readabilityImprovedCount += 1;
    }
    // Complete the original bounded plan first. Only a remaining crossing
    // can justify using an extra lower corridor; an already clear scene
    // must not grow merely because its labels could move into that space.
    if (readabilityBottomMargin > 0) {
      bounds.bottom += readabilityBottomMargin;
      const improvedBefore = planningMetrics.readabilityImprovedCount;
      improveComplexRoutes(true);
      // Rerouting a crossing can free a straight corridor that was
      // occupied when the earlier pass examined it.
      if (planningMetrics.readabilityImprovedCount !== improvedBefore) straightenFacingRoutes();
    }
    if (repairAutomaticPorts) {
      uncrossEndpointPorts();
      simplifyResidualRoutes();
      if (spreadLanes) separateNearbyLanes();
      if (separateRuns) separateParallelRuns();
    }
  } finally {
    state.allowGridSearch = true;
  }
}
