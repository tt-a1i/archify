import {
  anchor, hasAuthoredLabelPlacement, normalizeRoutePoints,
  normalizeRoutePointsTransient, portHasCornerClearance, routeBudgetMetrics, routeHonorsEndpointSides,
} from '../shared/geometry.mjs';
import {
  AUTOMATIC_PORT_CORNER_GUTTER, BYPASS_CLEARANCE, READABLE_FRAME_GAP, SIDE_ORDER, clearsBypass, closeParallelRuns, facingPortCorridor,
  hasAuthoredRouteGeometry, outwardStub, parallelFrameRunLength, portLaneLimits, relationshipsShareEndpoint,
  routeLength, routeStrokeWidth, withCoordinate,
} from './routing-geometry.mjs';

const shortJogPx = 28;
const pathLengthTolerancePx = 0.0001;
function jogs(points) {
  const result = [];
  for (let offset = 0; offset + 3 < points.length; offset++) {
    const a = points[offset], b = points[offset + 1], c = points[offset + 2], d = points[offset + 3];
    const axis = a[0] === b[0] ? 1 : 0;
    if (b[axis] === c[axis] && c[1 - axis] === d[1 - axis]
        && (b[axis] - a[axis]) * (d[axis] - c[axis]) > 0
        && Math.abs(c[1 - axis] - b[1 - axis]) < shortJogPx) result.push({ offset, axis });
  }
  return result;
}

export function createFinishedRouteRepairs({
  components, interiorSegmentPx, microSegmentPx, pathCache, selectedSides, incidentEndpoints,
  portSpacing, inferredSides, connectionGeometry, cachePath, candidateSidePairs, routeIsClear,
  routeClearsComponents, routeOverlapsResolved, roundedPathClearsComponents, crossingPoints,
  routedEntries, endpointSlotsClear, routedForGeometryWithoutGrid, pathFor, roundedRoute,
}) {
  // Work on the finished plan. Changing a port during the greedy pass can
  // steal a later route's corridor or change an authored route's fallback.
  function simplifyFinishedRoutes(viewBox, borders, accept, detachedLabels, shouldConsider = () => true, { repeat = false } = {}) {
    const entries = routedEntries();
    // A long vertical bypass that continues beyond the side wall needs
    // room for its caption. Keep the ordinary gap for internal lanes.
    const frameRuns = (points, widenExits = false) => borders.flatMap(({ start, end, side }) => {
      const runs = [];
      const gap = widenExits && (side === 'left' || side === 'right') ? 2 * READABLE_FRAME_GAP : 8;
      for (const run of closeParallelRuns(points, [start, end], gap)) {
        const { index, overlap, separation } = run;
        if (gap > 8 && overlap >= 2 * gap
            && Math.abs(points[index][1] - points[index + 1][1]) > overlap + READABLE_FRAME_GAP) {
          runs.push({ ...run, side });
        }
        // A narrow run still qualifies for the original two-sided repair.
        if (overlap >= 8 && Math.abs(separation) < 8) runs.push({ ...run, gap: 8 });
      }
      return runs;
    });
    const compositionBudget = 48;
    const maxCompositionsPerRoute = 8;
    let compositions = compositionBudget;
    const passes = repeat ? 2 : 1;
    for (let pass = 0; pass < passes && compositions; pass += 1) {
      let changed = false;
      for (const entry of entries) {
        const { conn, points } = entry;
        if (!compositions) break;
        if (pass > 0 && points.length <= 2) continue;
        if (!shouldConsider(entry) || conn.from === conn.to || hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)
            || [conn.fromSide, conn.toSide].some(side => side && side !== 'auto')) continue;
      const runs = frameRuns(points, Boolean(conn.label));
      const detached = points.length === 2 ? detachedLabels?.get(conn) : null;
      if (detachedLabels ? !detached : points.length <= 2 && !runs.length) continue;
      const wiggles = jogs(points);
      const oldSides = selectedSides.get(conn);
      const from = components.get(conn.from);
      const to = components.get(conn.to);
      const candidates = [];
      const add = (points, sides = oldSides) => candidates.push({ points: normalizeRoutePoints(points), sides });
      const facing = facingPortCorridor(from, to);
      const others = entries.filter(other => other !== entry);
      if (facing) {
        const { fromSide, toSide, axis, low, high } = facing;
        if (low <= high) {
          const start = anchor(from, fromSide);
          const end = anchor(to, toSide);
          const mid = (low + high) / 2;
          const lanes = [mid, start[axis], end[axis], points[0][axis], points.at(-1)[axis],
            (low + mid) / 2, (mid + high) / 2, low, high];
          // Include the edges of occupied slots and card shadows. A clear
          // lane can sit between a spread port and the edge of the overlap.
          const cuts = [];
          for (const other of others) {
            const sides = selectedSides.get(other.conn);
            for (const [id, side, point] of [[other.conn.from, sides.fromSide, other.points[0]],
              [other.conn.to, sides.toSide, other.points.at(-1)]]) {
              if ((id === conn.from && side === fromSide) || (id === conn.to && side === toSide)) {
                const spacing = portSpacing(conn, other.conn);
                cuts.push(point[axis] - spacing, point[axis] + spacing);
              }
            }
          }
          const min = Math.min(start[1 - axis], end[1 - axis]);
          const max = Math.max(start[1 - axis], end[1 - axis]);
          for (const box of components.values()) {
            if (box === from || box === to) continue;
            const [start, size, edge, span] = axis
              ? [box.x, box.width, box.y, box.height] : [box.y, box.height, box.x, box.width];
            if (start <= max + 2 && start + size >= min - 2) cuts.push(edge - 3, edge + span + 3);
          }
          lanes.push(...cuts.filter(lane => lane > low && lane < high)
            .sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b).slice(0, 12));
          if (detached) {
            const center = axis ? detached.y + detached.height / 2 : detached.x + detached.width / 2;
            lanes.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
          }
          for (const lane of new Set(lanes.map(value => Math.max(low, Math.min(high, value))))) {
            add([withCoordinate(start, axis, lane), withCoordinate(end, axis, lane)], { fromSide, toSide });
          }
        }
      }
      for (const { offset, axis } of wiggles) {
        const [a, , , d] = points.slice(offset, offset + 4);
        for (const lane of [a[1 - axis], d[1 - axis]]) {
          add([...points.slice(0, offset), withCoordinate(a, 1 - axis, lane),
            withCoordinate(d, 1 - axis, lane), ...points.slice(offset + 4)]);
        }
      }
      for (const { index, across, separation, gap, side } of runs) {
        const border = points[index][across] - separation;
        const lanes = side ? [side === 'left' ? border - gap : border + gap]
          : [border - READABLE_FRAME_GAP, border + READABLE_FRAME_GAP, border - gap, border + gap];
        for (const lane of lanes) {
          add(points.map((point, i) => i === index || i === index + 1 ? withCoordinate(point, across, lane) : point));
        }
      }
      if (points.length >= 4) {
        // The earlier elbow sweep uses provisional label reservations. Retry
        // the natural elbows against the final masks and occupied ports.
        for (const axis of [0, 1]) {
          const fromSide = axis ? (to.cy < from.cy ? 'top' : 'bottom') : (to.cx < from.cx ? 'left' : 'right');
          const toSide = axis ? (to.cx < from.cx ? 'right' : 'left') : (to.cy < from.cy ? 'bottom' : 'top');
          const start = anchor(from, fromSide);
          const end = anchor(to, toSide);
          const ports = (point, box, side, across, previous, oldSide) => [...new Set([
            point[across], ...(side === oldSide ? [previous[across]] : []), ...portLaneLimits(box, across),
          ])].map(lane => withCoordinate(point, across, lane));
          for (const first of ports(start, from, fromSide, 1 - axis, points[0], oldSides.fromSide)) {
            for (const last of ports(end, to, toSide, axis, points.at(-1), oldSides.toSide)) {
              add([first, withCoordinate(first, axis, last[axis]), last], { fromSide, toSide });
            }
          }
        }
      }
      if (!candidates.length) continue;
      const oldBudget = routeBudgetMetrics({ routedRelations: [entry] });
      const oldLength = routeLength(points);
      const approach = path => routeLength(path.slice(-2));
      const minApproach = Math.min(approach(points), runs.length ? microSegmentPx : Math.max(16, 9 * routeStrokeWidth(conn)));
      let crossings;
      const seen = new Set();
      let attempts = maxCompositionsPerRoute;
      for (const { points: next, sides } of candidates) {
        if (!attempts || !compositions) break;
        const { fromSide, toSide } = sides;
        const key = JSON.stringify(next);
        if (seen.has(key)) continue;
        seen.add(key);
        if (next.length < 2 || next.length > points.length || frameRuns(next).length
            || approach(next) < minApproach || (!runs.length && routeLength(next) > oldLength + pathLengthTolerancePx)
            || jogs(next).length > wiggles.length
            || !next.every(([x, y]) => x >= 0 && y >= 0 && x <= viewBox[0] && y <= viewBox[1])
            || !portHasCornerClearance(from, fromSide, next[0]) || !portHasCornerClearance(to, toSide, next.at(-1))
            || !endpointSlotsClear([{ conn, points: next }], others,
              other => other === conn ? sides : selectedSides.get(other), { points, sides: oldSides })
            || !routeIsClear(conn, { points: next }, { from, to, ...sides }, others, [])) continue;
        const nextBudget = routeBudgetMetrics({ routedRelations: [{ points: next }] });
        crossings ??= others.map(other => crossingPoints(points, other));
        if (nextBudget.routesOverSuggestedStretch > oldBudget.routesOverSuggestedStretch
            || others.some((other, index) => crossingPoints(next, other, crossings[index] + 1) > crossings[index]
              || [...closeParallelRuns(next, other.points, 3)].some(run => run.overlap >= 8))) continue;
        attempts -= 1;
        compositions -= 1;
        const routed = { points: next, d: roundedRoute(next) };
        if (!accept(conn, routed, sides, runs.length > 0, Boolean(detached))) continue;
        cachePath(conn, routed, sides);
        entry.points = next;
        changed = true;
        break;
      }
      }
      if (!changed) break;
    }
  }

  // Compare finished geometry with the complete scene. Each accepted change
  // removes a counted signal or a jog, without adding bends or crossing
  // previously uncrossed pairs. A pair can exchange space before either
  // route is installed.
  function repairFinishedRoutes(viewBox, borders, accept, { tryIncidentRepairs = true, checkBypasses = false } = {}) {
    const entries = routedEntries();
    const movable = entry => entry.conn.from !== entry.conn.to
      && !hasAuthoredRouteGeometry(entry.conn) && !hasAuthoredLabelPlacement(entry.conn)
      && (tryIncidentRepairs || [entry.conn.fromSide, entry.conn.toSide].every(side => !side || side === 'auto'));
    const crossing = (a, b, limit = 1) => crossingPoints(a.points, b, limit);
    const budget = entry => routeBudgetMetrics({ routedRelations: [entry] });
    const budgets = new Map(entries.map(entry => [entry.conn, budget(entry)]));
    const crossingPeers = entry => entries.filter(peer => peer !== entry && crossing(entry, peer));
    const grazes = ({ conn, points }) => checkBypasses && !clearsBypass(components, conn, points);
    const flagged = entries.filter(entry => {
      if (!movable(entry)) return false;
      const { routesOverSuggestedBends, routesOverSuggestedStretch } = budgets.get(entry.conn);
      return routesOverSuggestedBends || routesOverSuggestedStretch || crossingPeers(entry).length || grazes(entry);
    });
    if (!flagged.length) return;

    const terminal = points => routeLength(points.slice(-2));
    const axisOf = side => Number(side === 'left' || side === 'right');
    const minimumApproachFor = ({ conn, points }) => Math.min(terminal(points), Math.max(16, 9 * routeStrokeWidth(conn)));
    const inScene = ([x, y]) => x >= 0 && y >= 0 && x <= viewBox[0] && y <= viewBox[1];
    const sideOf = conn => selectedSides.get(conn);
    const endpoints = ({ conn, points, sides = sideOf(conn) }) => [
      { id: conn.from, side: sides.fromSide, point: points[0], index: 0 },
      { id: conn.to, side: sides.toSide, point: points.at(-1), index: points.length - 1 },
    ];
    const sharedFaces = (next, peer) => endpoints(next).flatMap(a => endpoints(peer)
      .filter(b => a.id === b.id && a.side === b.side).map(b => [a, b]));
    const repairProbeBudget = 12_000;
    const repairCompositionBudget = 40;
    const incidentProbeBudget = 4_000;
    const incidentCompositionBudget = 16;
    let probes = repairProbeBudget;
    let compositions = repairCompositionBudget;
    function alternatives(entry, peers, limit, joint, slideIncident = false) {
      const { conn, points: before } = entry;
      const oldSides = selectedSides.get(conn);
      const { routesOverSuggestedBends: bends, routesOverSuggestedStretch: stretch } = budgets.get(conn);
      const crossed = new Set(peers.filter(peer => crossing(entry, peer)));
      const minimumApproach = minimumApproachFor(entry);
      const oldLength = routeLength(before);
      const maxPoints = slideIncident ? Math.min(4, before.length) : before.length;
      const oldJogs = jogs(before).length;
      const grazing = grazes(entry);
      const fromBox = components.get(conn.from);
      const toBox = components.get(conn.to);
      const inferred = inferredSides(conn);
      // Keep an obstacle bypass on its inferred faces when those faces
      // cannot connect by a cheap bridge. A shortcut through different
      // faces would discard the route the obstacle search was meant to find.
      const keepEndpointSides = before.length >= 6
        && oldSides.fromSide === inferred.fromSide && oldSides.toSide === inferred.toSide
        && !routeClearsComponents(conn,
          routedForGeometryWithoutGrid(conn, [], connectionGeometry(conn, oldSides)).points, 2, []);
      const routePointsKey = pts => {
        let key = '';
        for (let i = 0, len = pts.length; i < len; i += 1) {
          key += `${pts[i][0]},${pts[i][1]};`;
        }
        return key;
      };
      const seen = new Set([routePointsKey(before)]);
      const candidates = [];
      function consider(raw, sides, from, to) {
        if (!limit || !probes) return;
        limit -= 1;
        probes -= 1;
        const { points, idempotent } = normalizeRoutePointsTransient(raw);
        const pointCount = points.length;
        if (pointCount < 2 || pointCount > maxPoints) return;
        const pLast = points[pointCount - 1];
        const pPrev = points[pointCount - 2];
        if (Math.abs(pLast[0] - pPrev[0]) + Math.abs(pLast[1] - pPrev[1]) < minimumApproach) return;
        for (let i = 0; i < pointCount; i += 1) {
          const pt = points[i];
          if (pt[0] < 0 || pt[1] < 0 || pt[0] > viewBox[0] || pt[1] > viewBox[1]) return;
          if (i > 0) {
            const prev = points[i - 1];
            if (pt[0] !== prev[0] && pt[1] !== prev[1]) return;
          }
        }
        if (!joint && !grazing && !crossed.size && !stretch && !(keepEndpointSides && oldJogs) && pointCount > 4) return;
        // Budget, jog and frame checks depend only on the normalized
        // coordinates. A duplicate fails them identically. Record the
        // first occurrence before testing its particular endpoint sides.
        const key = routePointsKey(points);
        if (seen.has(key)) return;
        seen.add(key);
        if (!routeHonorsEndpointSides(points, sides.fromSide, sides.toSide)) return;
        const metrics = budget(idempotent ? { points, normalized: true } : { points });
        const bendGain = bends - metrics.routesOverSuggestedBends;
        const stretchGain = stretch - metrics.routesOverSuggestedStretch;
        const jogGain = oldJogs - jogs(points).length;
        if (bendGain < 0 || stretchGain < 0 || jogGain < 0 || (borders.length && parallelFrameRunLength(points, borders))) return;
        const next = { conn, points, sides };
        let blockingPeer;
        const sidesOf = other => other === conn ? sides : sideOf(other);
        if (slideIncident) {
          for (const peer of peers) {
            const crosses = crossing(next, peer);
            const incident = relationshipsShareEndpoint(conn, peer.conn) && sharedFaces(next, peer).length;
            if (!incident) {
              if (crosses && !crossed.has(peer)) return;
              continue;
            }
            if (!crosses && endpointSlotsClear([next], [peer], sidesOf)) continue;
            if (blockingPeer || !movable(peer)) return;
            blockingPeer = peer;
          }
          if (!blockingPeer) return;
        }
        const others = blockingPeer ? peers.filter(peer => peer !== blockingPeer) : peers;
        if (!portHasCornerClearance(from, sides.fromSide, points[0])
          || !portHasCornerClearance(to, sides.toSide, points.at(-1))
          || !endpointSlotsClear([next], others, sidesOf, slideIncident ? undefined : { points: before, sides: oldSides })
          || !routeIsClear(conn, next, { from, to, ...sides }, others, [])) return;
        let removed = crossed.size;
        for (const peer of others) {
          if (!crossing(next, peer)) continue;
          if (!crossed.has(peer)) return;
          removed -= 1;
        }
        const length = routeLength(points);
        const gain = bendGain + stretchGain + removed + Number(grazing && !grazes(next));
        const shorterJog = keepEndpointSides && jogGain > 0 && length <= oldLength + pathLengthTolerancePx;
        if (slideIncident && gain <= 0) return;
        if (!gain && ((!joint && !shorterJog) || length > oldLength + interiorSegmentPx)) return;
        candidates.push({ ...next, metrics, gain, length, blockingPeer });
      }
      function ports(box, side, axis, preferred, oldPort) {
        const [low, high] = portLaneLimits(box, axis);
        const values = [preferred[axis], oldPort[axis], low, high, (low + high) / 2];
        for (const { conn: other, field, sideField } of incidentEndpoints.get(box.id) || []) {
          if (other === conn || selectedSides.get(other)[sideField] !== side) continue;
          const value = pathCache.get(other).points.at(field === 'from' ? 0 : -1)[axis];
          const gap = portSpacing(conn, other);
          values.push(value - gap, value + gap);
        }
        return [...new Set(values.filter(value => value >= low && value <= high))].slice(0, 8);
      }
      for (let index = 1; index + 1 < before.length; index += 1) {
        const first = before[index - 1];
        const last = before[index];
        const axis = Number(first[1] === last[1]);
        const lane = first[axis];
        // Sliding a whole leg keeps the neighbouring legs perpendicular.
        const offsets = [-READABLE_FRAME_GAP, -4, 4, READABLE_FRAME_GAP];
        if (grazing) offsets.push(-BYPASS_CLEARANCE, BYPASS_CLEARANCE);
        const cuts = [before[index - 2]?.[axis], before[index + 1][axis], ...offsets.map(offset => lane + offset)];
        for (const cut of cuts) {
          if (cut === undefined) continue;
          consider(before.map((point, i) => i === index - 1 || i === index ? withCoordinate(point, axis, cut) : point),
            oldSides, fromBox, toBox);
        }
      }
      if (keepEndpointSides && before.length === 6 && !joint && (stretch || crossed.size)) {
        const axis = axisOf(oldSides.fromSide);
        const bypass = before[2][axis];
        // Keep the clear bypass corridor and move the contacts toward it.
        // The original turn stations still leave room to clear the blocker.
        if (axis === axisOf(oldSides.toSide) && bypass === before[3][axis]) {
          const nearBypass = (box, port) => {
            const [low, high] = portLaneLimits(box, axis);
            const clamp = lane => Math.min(high, Math.max(low, lane));
            const near = clamp(bypass);
            const readable = clamp(bypass + Math.sign(port[axis] - bypass) * shortJogPx);
            return [...new Set([port[axis], near, readable, (port[axis] + readable) / 2])];
          };
          for (const source of nearBypass(fromBox, before[0])) {
            for (const target of nearBypass(toBox, before.at(-1))) {
              consider([withCoordinate(before[0], axis, source), withCoordinate(before[1], axis, source),
                before[2], before[3], withCoordinate(before[4], axis, target), withCoordinate(before[5], axis, target)],
              oldSides, fromBox, toBox);
            }
          }
        }
      }
      for (const sides of candidateSidePairs(conn)) {
        if (!limit || !probes) break;
        if (keepEndpointSides && (sides.fromSide !== oldSides.fromSide || sides.toSide !== oldSides.toSide)) continue;
        const { from, to, start, end, fromSide, toSide } = connectionGeometry(conn, sides);
        const sourceAxis = axisOf(fromSide);
        const targetAxis = axisOf(toSide);
        const along = 1 - sourceAxis;
        const starts = ports(from, fromSide, sourceAxis, start, before[0]);
        const ends = ports(to, toSide, targetAxis, end, before.at(-1));
        if (sourceAxis === targetAxis) {
          const [low, high] = portLaneLimits(to, targetAxis);
          for (const lane of starts) if (lane >= low && lane <= high) {
            consider([withCoordinate(start, sourceAxis, lane), withCoordinate(end, targetAxis, lane)], sides, from, to);
          }
        }
        const launch = outwardStub(start, fromSide, interiorSegmentPx);
        const land = outwardStub(end, toSide, Math.max(interiorSegmentPx, minimumApproach));
        const channels = [...new Set([(start[along] + end[along]) / 2, launch[along], land[along],
          ...before.map(point => point[along])])];
        // Start with the geometry chosen by the ordinary router, then look
        // beyond its first bridge without reopening the full obstacle grid.
        consider(routedForGeometryWithoutGrid(conn, peers, { from, to, start, end, ...sides }).points, sides, from, to);
        for (const source of starts) for (const target of ends) {
          const first = withCoordinate(start, sourceAxis, source);
          const last = withCoordinate(end, targetAxis, target);
          if (sourceAxis !== targetAxis) {
            consider([first, withCoordinate(first, along, last[along]), last], sides, from, to);
            if (maxPoints >= 5 && (crossed.size || stretch || joint)) {
              const firstStub = outwardStub(first, fromSide, interiorSegmentPx);
              const lastStub = outwardStub(last, toSide, Math.max(interiorSegmentPx, minimumApproach));
              for (const distance of [0, interiorSegmentPx]) {
                const firstTurn = outwardStub(firstStub, fromSide, distance);
                const lastTurn = outwardStub(lastStub, toSide, distance);
                consider([first, firstTurn, withCoordinate(firstTurn, sourceAxis, lastTurn[sourceAxis]), lastTurn, last], sides, from, to);
              }
            }
          } else {
            for (const channel of channels) {
              consider([first, withCoordinate(first, along, channel), withCoordinate(last, along, channel), last], sides, from, to);
            }
          }
        }
      }
      return candidates.sort((a, b) => b.gain - a.gain || a.points.length - b.points.length || a.length - b.length);
    }

    let repaired = false;
    function install(candidates) {
      if (!compositions) return false;
      compositions -= 1;
      const changes = candidates.map(({ conn, points, sides }) => ({ conn, sides, routed: { points, d: roundedRoute(points) } }));
      if (!accept(changes)) return false;
      for (const [index, { conn, sides, routed }] of changes.entries()) {
        cachePath(conn, routed, sides);
        entries.find(entry => entry.conn === conn).points = routed.points;
        budgets.set(conn, candidates[index].metrics);
      }
      repaired = true;
      return true;
    }

    function* shiftedIncidentPeers(next, peer) {
      const laneCoordinateTolerancePx = 0.0001;
      const { conn, points } = peer;
      const sides = sideOf(conn);
      const from = components.get(conn.from);
      const to = components.get(conn.to);
      const gap = portSpacing(next.conn, conn);
      const straight = points.length === 2;
      for (const [port, contact] of sharedFaces(next, peer)) {
        const axis = axisOf(contact.side);
        let [low, high] = portLaneLimits(components.get(contact.id), axis);
        if (straight) {
          const [otherLow, otherHigh] = portLaneLimits(contact.index === 0 ? to : from, axis);
          low = Math.max(low, otherLow);
          high = Math.min(high, otherHigh);
        }
        const lane = contact.point[axis];
        const wanted = port.point[axis];
        const adjacent = contact.index === 0 ? 1 : contact.index - 1;
        for (const slot of new Set([wanted - gap, wanted + gap, low, high])) {
          if (slot < low || slot > high || Math.abs(slot - lane) < laneCoordinateTolerancePx) continue;
          const shifted = normalizeRoutePoints(points.map((point, index) =>
            index === contact.index || index === adjacent ? withCoordinate(point, axis, slot) : point));
          if (!shifted.every(inScene) || terminal(shifted) < minimumApproachFor(peer)
              || parallelFrameRunLength(shifted, borders)) continue;
          const metrics = budget({ points: shifted });
          const previous = budgets.get(conn);
          if (metrics.routesOverSuggestedBends > previous.routesOverSuggestedBends
              || metrics.routesOverSuggestedStretch > previous.routesOverSuggestedStretch) continue;
          yield { conn, points: shifted, sides, metrics, from, to };
        }
      }
    }

    function improvesPair(entry, peer, next, shifted, others) {
      let before = crossing(entry, peer, Infinity);
      let after = crossing(next, shifted, Infinity);
      if (after > before) return false;
      for (const [old, candidate] of [[entry, next], [peer, shifted]]) {
        for (const other of others) {
          const oldCount = crossing(old, other, Infinity);
          const newCount = crossing(candidate, other, Infinity);
          if (newCount > oldCount) return false;
          before += oldCount;
          after += newCount;
        }
      }
      const debt = ({ routesOverSuggestedBends, routesOverSuggestedStretch }) =>
        routesOverSuggestedBends + routesOverSuggestedStretch;
      return after < before || (!after && debt(next.metrics) + debt(shifted.metrics)
        < debt(budgets.get(entry.conn)) + debt(budgets.get(peer.conn)));
    }

    const maxSingleRouteProbes = 1_550;
    const maxSingleRouteCompositions = 5;
    for (const entry of flagged) {
      if (!compositions || !probes) break;
      const peers = entries.filter(peer => peer !== entry);
      const { routesOverSuggestedBends, routesOverSuggestedStretch } = budgets.get(entry.conn);
      if (!routesOverSuggestedBends && !routesOverSuggestedStretch && !grazes(entry)
          && !peers.some(peer => crossing(entry, peer))) continue;
      const candidates = alternatives(entry, peers, maxSingleRouteProbes, false).slice(0, maxSingleRouteCompositions);
      for (const candidate of candidates) {
        if (install([candidate])) break;
      }
    }
    const maxCrossingPairs = 6;
    const maxPairedRouteProbes = 950;
    const pairedRouteShortlistSize = 12;
    let pairProbes = maxCrossingPairs;
    crossingPairs: for (const entry of flagged) {
      for (const peer of crossingPeers(entry)) {
        if (!pairProbes || !compositions || !probes) break crossingPairs;
        if (!movable(peer) || flagged.indexOf(peer) < flagged.indexOf(entry)) continue;
        pairProbes -= 1;
        const others = entries.filter(other => other !== entry && other !== peer);
        const first = alternatives(entry, others, maxPairedRouteProbes, true).slice(0, pairedRouteShortlistSize);
        const second = alternatives(peer, others, maxPairedRouteProbes, true).slice(0, pairedRouteShortlistSize);
        pairs: for (const a of first) for (const b of second) {
          const sidesOf = conn => conn === a.conn ? a.sides : conn === b.conn ? b.sides : selectedSides.get(conn);
          if (crossing(a, b) || routeOverlapsResolved(a.conn, a.points, [b])
            || routeOverlapsResolved(b.conn, b.points, [a]) || !endpointSlotsClear([a, b], others, sidesOf)) continue;
          if (install([a, b])) break pairs;
        }
      }
    }

    if (!tryIncidentRepairs) return repaired;
    const maxIncidentRouteProbes = 1_000;
    probes = incidentProbeBudget;
    compositions = incidentCompositionBudget;
    for (const entry of flagged) {
      if (!compositions || !probes) break;
      const { routesOverSuggestedBends, routesOverSuggestedStretch } = budgets.get(entry.conn);
      if (!routesOverSuggestedBends && !routesOverSuggestedStretch && !crossingPeers(entry).length) continue;
      const peers = entries.filter(peer => peer !== entry);
      if (!peers.some(peer => movable(peer) && relationshipsShareEndpoint(entry.conn, peer.conn))) continue;
      candidates: for (const next of alternatives(entry, peers, maxIncidentRouteProbes, true, true)) {
        const peer = next.blockingPeer;
        const others = peers.filter(other => other !== peer);
        const sidesOf = conn => conn === next.conn ? next.sides : sideOf(conn);
        if (!roundedPathClearsComponents(next)) continue;
        for (const shifted of shiftedIncidentPeers(next, peer)) {
          if (!compositions) break candidates;
          if (!endpointSlotsClear([next, shifted], others, sidesOf)
              || !routeIsClear(next.conn, next, { ...next.sides, from: components.get(next.conn.from),
                to: components.get(next.conn.to) }, [shifted], [])
              || !routeIsClear(shifted.conn, shifted, { ...shifted.sides, from: shifted.from, to: shifted.to }, [...others, next], [])
              || !roundedPathClearsComponents(shifted)
              || !improvesPair(entry, peer, next, shifted, others)) continue;
          if (install([next, shifted])) break candidates;
        }
      }
    }
    return repaired;
  }

  // Keep the current plan unless a bounded search can expose a masked
  // approach or find room for a blocked label within the route budgets.
  function repairMaskedApproach(conn, [width, height], accept, blockedLabel = false) {
    if (hasAuthoredRouteGeometry(conn) || hasAuthoredLabelPlacement(conn)
        || [conn.fromSide, conn.toSide].some(side => side && side !== 'auto')) return false;
    const current = pathFor(conn);
    if (current.points.length !== 4 && !(blockedLabel && current.points.length >= 2)) return false;
    const sides = selectedSides.get(conn);
    const from = components.get(conn.from);
    const to = components.get(conn.to);
    const others = routedEntries().filter(entry => entry.conn !== conn);
    const crossingCounts = others.map(other => crossingPoints(current.points, other));
    const budget = routeBudgetMetrics({ routedRelations: [current] });
    const currentLength = routeLength(current.points);
    const candidates = [];
    const verticalFace = side => side === 'top' || side === 'bottom';
    const add = (points, fromSide, toSide) => {
      candidates.push({ points, sides: { fromSide, toSide }, length: routeLength(points) });
    };

    const first = current.points[0];
    const last = current.points.at(-1);
    if (sides.fromSide !== sides.toSide && verticalFace(sides.fromSide) === verticalFace(sides.toSide)) {
      const axis = verticalFace(sides.fromSide) ? 0 : 1;
      for (const lane of new Set([last[axis], first[axis]])) {
        add([withCoordinate(first, axis, lane), withCoordinate(last, axis, lane)], sides.fromSide, sides.toSide);
      }
    }
    // An outside lane can expose a label that cannot fit inside the facing
    // corridor. Test the near lane at the same bend count as the dogleg.
    for (const side of SIDE_ORDER) {
      const axis = verticalFace(side) ? 0 : 1;
      const start = anchor(from, side);
      const end = anchor(to, side);
      const outward = side === 'top' || side === 'left' ? -1 : 1;
      const lane = (outward < 0 ? Math.min : Math.max)(start[1 - axis], end[1 - axis])
        + outward * AUTOMATIC_PORT_CORNER_GUTTER;
      for (const fromLane of [start[axis], ...portLaneLimits(from, axis)]) {
        for (const toLane of [end[axis], ...portLaneLimits(to, axis)]) {
          const source = withCoordinate(start, axis, fromLane);
          const target = withCoordinate(end, axis, toLane);
          add([source, withCoordinate(source, 1 - axis, lane), withCoordinate(target, 1 - axis, lane), target], side, side);
        }
      }
    }
    const compositionBudget = 8;
    let remainingCompositions = compositionBudget;
    for (const { points, sides, length } of candidates.sort((a, b) => a.length - b.length)) {
      const { fromSide, toSide } = sides;
      const nextBudget = routeBudgetMetrics({ routedRelations: [{ points }] });
      const next = { conn, points };
      if (points.some(([x, y]) => x < 0 || y < 0 || x > width || y > height)
          || nextBudget.routesOverSuggestedBends > budget.routesOverSuggestedBends
          || nextBudget.routesOverSuggestedStretch > budget.routesOverSuggestedStretch
          || !portHasCornerClearance(from, fromSide, points[0])
          || !portHasCornerClearance(to, toSide, points.at(-1))
          || !endpointSlotsClear([next], others, other => selectedSides.get(other))
          || !routeIsClear(conn, next, { from, to, ...sides }, others, [])
          || others.some((other, index) => crossingPoints(points, other) > crossingCounts[index])) continue;
      if (!remainingCompositions) break;
      remainingCompositions -= 1;
      const routed = { points, d: roundedRoute(points) };
      if (!accept(routed, sides, length < currentLength)) continue;
      cachePath(conn, routed, sides);
      return true;
    }
    return false;
  }

  return { simplifyFinishedRoutes, repairFinishedRoutes, repairMaskedApproach };
}
