import {
  automaticPortRhythmBridge, collectAmbiguousCorridors, collectBorderRuns,
  collectRouteRhythmIssues, frameBorderSegments, normalizeRoutePoints,
  properSegmentIntersection, rectsOverlap, routeHonorsEndpointSides,
  segmentIntersectsRect, segmentRectClearanceWithin,
} from '../shared/geometry.mjs';
import { connectorPathSegments } from '../shared/connector-style.mjs';
import { prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import { shortestOrthogonalGridRoute } from '../shared/route-quality.mjs';
import { flowLabelSize } from './label-capacity.mjs';

const related = (a, b) => [a.from, a.to].some(id => id === b.from || id === b.to);
export const hasPinnedFlowPosition = flow => Boolean(flow.via || (flow.route && flow.route !== 'auto')
  || ['channelX', 'channelY', 'labelAt', 'labelDx', 'labelDy', 'labelSegment']
    .some(key => flow[key] !== undefined));
export const hasPinnedFlowGeometry = flow => flow.fromSide !== undefined || flow.toSide !== undefined
  || hasPinnedFlowPosition(flow);

// Keep the receiver's local gutter available to obstacle and label
// repairs, stopping at the near border of the next stage.
export function forwardStageLimit(flow, boxes, frames) {
  const from = boxes.get(flow.from), to = boxes.get(flow.to);
  if (from?.stage < to?.stage && !hasPinnedFlowGeometry(flow)) return frames[to.stage + 1]?.x ?? Infinity;
  return Infinity;
}

// One complete label, its own bridge, and the few routes blocking its slot
// are a single proposal. Nothing is applied until all the geometry clears.
// Keep all endpoint coordinates and every other label fixed.
export function repairLabelRoutes({ labels, routes, nodes, titles, frames, viewBox,
  placementBottom, sideFor, maximumSearches = 32, metrics = {} }) {
  if (nodes.length + titles.length + labels.length - 1 > 80) {
    Object.assign(metrics, { searches: 0, maximumSearches, changedLabels: 0, changedRoutes: 0 });
    return { labels, routes };
  }
  const segmentCache = new WeakMap();
  const cachedSegments = points => {
    let segments = segmentCache.get(points);
    if (!segments) {
      segments = points.slice(1).map((end, index) => ({ start: points[index], end }));
      segmentCache.set(points, segments);
    }
    return segments;
  };
  const length = points => cachedSegments(points).reduce((sum, { start, end }) => sum
    + Math.abs(start[0] - end[0]) + Math.abs(start[1] - end[1]), 0);
  function distance(points, rect, limit = 36) {
    let nearest = Infinity;
    for (const segment of cachedSegments(points)) {
      nearest = Math.min(nearest, segmentRectClearanceWithin(segment, rect, limit));
      if (nearest === 0) break;
    }
    return nearest;
  }
  const masksAt = gap => gap + 0.0001 < 4;
  const masks = (points, rect) => masksAt(distance(points, rect, 4));
  const crossingCount = (a, b) => cachedSegments(a).reduce((sum, s) => sum + cachedSegments(b)
    .filter(t => properSegmentIntersection(s.start, s.end, t.start, t.end)).length, 0);
  const curves = new WeakMap();
  const drawn = points => {
    if (!curves.has(points)) curves.set(points, prepareCrossingPath(connectorPathSegments(points)));
    return curves.get(points);
  };
  function crossesAtBend({ points, relation }, other) {
    return points.length > 2 && other.points.length > 2 && !related(relation, other.relation)
      && !crossingCount(points, other.points)
      && visibleCrossings(drawn(points), drawn(other.points), 1).length > 0;
  }
  let currentLabels = labels, currentRoutes = routes;
  let searches = 0;
  const boxes = new Map(nodes.map(node => [node.id, node]));
  const rectangles = [...nodes, ...titles];
  const borderSegments = frames.flatMap(frameBorderSegments);
  const intrudes = (route, points) => nodes.some(node => cachedSegments(points).some((segment, index) => (
    !((node.id === route.relation.from && index === 0)
      || (node.id === route.relation.to && index === points.length - 2))
    && segmentIntersectsRect(segment, node, 2)
  )));
  const routeClear = (route, points, nextLabels, nextRoutes, bottom) => {
    const { fromSide, toSide } = sideFor(route.relation);
    const right = Math.min(viewBox[0], forwardStageLimit(route.relation, boxes, frames));
    return routeHonorsEndpointSides(points, fromSide, toSide)
      && points.every(([x, y]) => x >= 0 && y >= 0 && x <= right && y <= bottom)
      && !intrudes(route, points)
      && !collectRouteRhythmIssues({ routedRelations: [{ points }] }).length
      && !collectBorderRuns({ routedRelations: [{ points }], frames }).some(hit => hit.side !== 'bottom')
      && !nextLabels.some(rect => rect.relationIndex !== route.relationIndex && masks(points, rect))
      && nextLabels.filter(rect => rect.relationIndex === route.relationIndex).every(rect => distance(points, rect) <= 36)
      && nextRoutes.every(other => other.relationIndex === route.relationIndex
        || !hasPinnedFlowGeometry(other.relation) || crossingCount(points, other.points) === 0)
      && nextRoutes.every(other => other.relationIndex === route.relationIndex
        || !collectAmbiguousCorridors({ routedRelations: [{ ...route, points }, other],
          includeSharedEndpoints: () => true }).length
        || collectAmbiguousCorridors({ routedRelations: [route, currentRoutes.find(r => r.relationIndex === other.relationIndex)],
          includeSharedEndpoints: () => true }).length > 0);
  };

  // Read clips the classification row and centres the remaining mask on the same anchor.
  // Its distance can exceed the full plate's 36px search radius.
  function ownershipRefinement(own, label) {
    if (!own.relation.classification) return;
    const read = flowLabelSize({ ...own.relation, classification: '' }, label.lines, label.reflow, label.fitCaption);
    const readMask = rect => ({ ...read, x: rect.lx - read.width / 2, y: rect.y });
    const original = readMask(label);
    const fullDistance = distance(own.points, label, Infinity);
    const readDistance = distance(own.points, original, Infinity);
    if (!currentRoutes.some(route => route !== own && route.relation.from === own.relation.from
      && distance(route.points, label, fullDistance) < fullDistance
      && distance(route.points, original, readDistance) < readDistance)) return;

    return (rect, ownDistance) => {
      if (ownDistance >= fullDistance) return false;
      const clipped = readMask(rect);
      const next = distance(own.points, clipped, readDistance);
      return next < readDistance && currentRoutes.every(route => route === own
        || distance(route.points, clipped, next) > next);
    };
  }

  for (const [labelIndex, label] of currentLabels.entries()) {
    if (searches >= maximumSearches) break;
    const own = currentRoutes.find(route => route.relationIndex === label.relationIndex);
    if (!own || hasPinnedFlowGeometry(own.relation)) continue;
    const collision = currentRoutes.some(route => route !== own && masks(route.points, label))
      || nodes.some(node => rectsOverlap(label, node, -2));
    const refine = collision ? null : ownershipRefinement(own, label);
    if (!collision && !refine) continue;
    const ownOptions = new Map([[JSON.stringify(own.points), own.points]]);
    if (collision) {
      const { fromSide, toSide } = sideFor(own.relation);
      for (const endpointStubPx of [24, 16]) automaticPortRhythmBridge(own.points[0], own.points.at(-1), fromSide, toSide, {
        endpointStubPx, accept: points => { ownOptions.set(JSON.stringify(points), points); return false; },
      });
    }
    const xs = new Set([label.x]), ys = new Set([label.y]);
    for (const points of ownOptions.values()) for (const { start, end } of cachedSegments(points)) {
      for (const x of [start[0], end[0], (start[0] + end[0]) / 2]) xs.add(x - label.width / 2);
      for (const y of [start[1], end[1], (start[1] + end[1]) / 2]) {
        ys.add(y - label.height - 4); ys.add(y + 4);
      }
    }
    const fixedLabels = currentLabels.filter((_, index) => index !== labelIndex);
    const neighbours = [...rectangles, ...fixedLabels];
    for (const rect of neighbours) {
      xs.add(rect.x - label.width - 2); xs.add(rect.x + rect.width + 2);
      ys.add(rect.y - label.height - 2); ys.add(rect.y + rect.height + 2);
    }
    for (const route of currentRoutes) for (const { start, end } of cachedSegments(route.points)) {
      if (start[0] === end[0]) { xs.add(start[0] - label.width - 8); xs.add(start[0] + 8); }
      if (start[1] === end[1]) { ys.add(start[1] - label.height - 8); ys.add(start[1] + 8); }
    }
    const xPoints = [...ownOptions.values()].flatMap(points => points.map(point => point[0]));
    const yPoints = [...ownOptions.values()].flatMap(points => points.map(point => point[1]));
    const minOwnX = Math.min(...xPoints) - 36;
    const maxOwnX = Math.max(...xPoints) + 36;
    const minOwnY = Math.min(...yPoints) - 36;
    const maxOwnY = Math.max(...yPoints) + 36;
    const candidates = [];
    // The moving label's distance is checked per slot. The remaining route
    // constraints depend only on the bridge and the obstacles in this search.
    const bridgeClearance = new Map();
    for (const x of xs) {
      if (x < 0 || x + label.width > viewBox[0] || x + label.width < minOwnX || x > maxOwnX) continue;
      // All slots at this x share the same horizontal clearance.
      const obstacles = neighbours.filter(rect => rect.x < x + label.width + 2 && x < rect.x + rect.width + 2);
      for (const y of ys) {
        if (y < 0 || y + label.height > placementBottom || y + label.height < minOwnY || y > maxOwnY) continue;
        const rect = { ...label, x, y, lx: x + label.width / 2, ly: y + (label.ly - label.y) };
        if (obstacles.some(other => rectsOverlap(rect, other, 2))) continue;
        let blocked, stableDistance;
        for (const points of ownOptions.values()) {
          const ownDistance = distance(points, rect);
          if (!(ownDistance >= 4 && ownDistance <= 36)) continue;
          let bridgeClear = bridgeClearance.get(points);
          if (bridgeClear === undefined) {
            bridgeClear = routeClear(own, points, fixedLabels, currentRoutes, placementBottom);
            bridgeClearance.set(points, bridgeClear);
          }
          if (!bridgeClear) continue;
          // Each bridge tests the same plate against the same neighbours.
          // One scan finds both the blockers and the nearest stable route.
          if (!blocked) {
            blocked = [];
            stableDistance = Infinity;
            for (const route of currentRoutes) {
              if (route === own) continue;
              const gap = distance(route.points, rect);
              if (masksAt(gap)) blocked.push(route);
              else stableDistance = Math.min(stableDistance, gap);
            }
            if (blocked.length > 4 || (refine && blocked.length)
              || blocked.some(route => hasPinnedFlowGeometry(route.relation))) break;
          }
          if (refine && !refine(rect, ownDistance)) continue;
          if (refine ? ownDistance >= stableDistance : ownDistance > stableDistance + 0.0001) continue;
          candidates.push({ rect, points, blocked, ownDistance, move: Math.hypot(x - label.x, y - label.y) });
        }
      }
    }
    candidates.sort((a, b) => a.blocked.length - b.blocked.length || a.ownDistance - b.ownDistance || a.move - b.move);
    if (refine) {
      // An ownership improvement may move only this plate. Skip all route proposals.
      if (candidates.length) currentLabels = currentLabels.map((other, i) => i === labelIndex ? candidates[0].rect : other);
      continue;
    }
    const chosen = [];
    // Avoid spending every search on virtually identical neighbouring slots.
    for (const c of candidates) {
      if (chosen.some(other => Math.hypot(c.rect.x - other.rect.x, c.rect.y - other.rect.y) < 8
        && JSON.stringify(c.points) === JSON.stringify(other.points))) continue;
      chosen.push(c); if (chosen.length >= 16) break;
    }
    let accepted = null;
    for (const candidate of chosen) {
      if (searches >= maximumSearches) break;
      const nextLabels = currentLabels.map((other, index) => index === labelIndex ? candidate.rect : other);
      const nextRoutes = currentRoutes.map(route => route === own ? { ...route, points: candidate.points } : route);
      // Free the longest occupied corridor first. Each subsequent route sees
      // the accepted proposal; all unchanged routes remain obstacles.
      const blocked = [...candidate.blocked].sort((a, b) => length(b.points) - length(a.points));
      let failed = false;
      for (const old of blocked) {
        if (searches >= maximumSearches) { failed = true; break; }
        searches++;
        const { fromSide, toSide } = sideFor(old.relation);
        const obstacles = [
          ...nodes.map(node => [old.relation.from, old.relation.to].includes(node.id) ? node : {
            ...node, x: node.x - 12, y: node.y - 12, width: node.width + 24, height: node.height + 24,
          }), ...titles,
          ...nextLabels.filter(rect => rect.relationIndex !== old.relationIndex).map(rect => ({
            ...rect, x: rect.x - 2, y: rect.y - 2, width: rect.width + 4, height: rect.height + 4,
          })),
        ];
        const found = shortestOrthogonalGridRoute({ start: old.points[0], end: old.points.at(-1),
          points: [old.points[0], old.points.at(-1)], fromSide, toSide, obstacles,
          clearance: 2, maximumObstacleCount: 80, endpointStubPx: 24, maximumGridNodes: 4096,
          avoidedSegments: nextRoutes.filter(other => other.relationIndex !== old.relationIndex
            && !related(old.relation, other.relation)).flatMap(other => cachedSegments(other.points)),
          allowAvoidedCrossings: true, minimumAvoidedOverlapPx: 8, routeSeparationPx: 8,
          minimumSegmentPx: 16, bendPenaltyPx: 48, borderSegments,
          accept: points => routeClear(old, points, nextLabels, nextRoutes, placementBottom + label.height),
        });
        const points = found && normalizeRoutePoints(found.points);
        if (!points) { failed = true; break; }
        nextRoutes[nextRoutes.findIndex(route => route.relationIndex === old.relationIndex)] = { ...old, points };
      }
      if (failed) continue;
      const foreignDistance = Math.min(...nextRoutes.filter(route => route.relationIndex !== own.relationIndex)
        .map(route => distance(route.points, candidate.rect)));
      // The original label is invalid. A collision-free repair may need a longer
      // corridor; never rank that invalid geometry above a valid proposal.
      if (candidate.ownDistance > foreignDistance + 0.0001) continue;
      // Moving a track for a caption can merge two elbows. Test only
      // changed paths, after all the cheaper placement checks.
      if (nextRoutes.some((route, i) => route !== currentRoutes[i]
        && nextRoutes.some(other => other !== route && crossesAtBend(route, other)))) continue;
      accepted = { labels: nextLabels, routes: nextRoutes }; break;
    }
    if (accepted) { currentLabels = accepted.labels; currentRoutes = accepted.routes; }
  }
  Object.assign(metrics, { searches, maximumSearches, changedLabels: currentLabels.filter((rect, i) => rect !== labels[i]).length,
    changedRoutes: currentRoutes.filter((route, i) => route !== routes[i]).length });
  return { labels: currentLabels, routes: currentRoutes };
}
