import {
  collectArrowheadCollisions, rectsOverlap, collectAmbiguousCorridors, collectBorderRuns, anchor, segmentIntersectsRect,
  segmentRectClearanceWithin, routeHonorsEndpointSides, normalizeRoutePoints, portHasCornerClearance,
  routeBudgetMetrics, polylineSegments as segmentsOf,
} from '../shared/geometry.mjs';
import { arrowheadForPath, fixedArrowheadScales, labelArrowheadMaskPairs, maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { drawnPathRectClearance, drawnPathViolatesClearance, hasNewPinnedLabelCompetitor, pinnedLabelFitsNewRoute, prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import { paintedRouteStrokeWidth, prepareRouteInk, routeInkStaysClear } from '../shared/route-proposal-clearance.mjs';
import { hasPinnedFlowGeometry } from './joint-label-routing.mjs';
import { layout, layoutFailure, MAX_OWN_ROUTE_DISTANCE, flowStrokeWidth, rowTops } from './dataflow-layout.mjs';
import { NODE_WIDTH_CODES, STAGE_WIDTH_CODE, VERTICAL_BOUNDS_CODES } from './dataflow-validation.mjs';
import { measureLegend } from '../shared/legend.mjs';
import { withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { sharedCorridorCount } from './return-routing.mjs';
import { elbow, fanDiagonal, inletShaftClearance, relayDiagonals, spansSibling, turnOverlap } from './dataflow-tracks.mjs';
import { placeDetachedLabels } from './label-ownership.mjs';
import { CONNECTOR_CORNER_RADIUS, connectorPathSegments } from '../shared/connector-style.mjs';

export function labelEditFits(index, before, after) {
  for (const pair of after.arrowheadMasks) {
    if (pair.startsWith(`${index}/`) || !before.arrowheadMasks.has(pair)) return false;
  }
  // An incident label pin can cancel automatic node growth, squeezing
  // incoming ports together even when every label clears its obstacles.
  const collisions = scene => collectArrowheadCollisions(scene)
    .map(({ left, right }) => `${left.relationIndex}/${right.relationIndex}`);
  const existing = new Set(collisions(before));
  if (collisions(after).some(pair => !existing.has(pair))) return false;

  for (const [owner, previous] of before.labels) {
    const rect = after.labels.get(owner);
    if (!rect) return false;
    // Standard rendering can accept a clearance warning. Do not introduce
    // a new tight pair even if the owner's shaft is still the closest.
    for (const [other, path] of after.paths) {
      if (other === owner) continue;
      const gap = drawnPathRectClearance(path, rect, 4);
      if (gap + 0.0001 < 4 && (owner === index
        || gap + 0.0001 < drawnPathRectClearance(before.paths.get(other), previous, 4))) return false;
    }
    const distance = drawnPathRectClearance(after.paths.get(owner), rect);
    const next = { rect, distance, paths: after.paths };
    if (owner === index) {
      // A single-line plate can interrupt its own straight shaft. Allow
      // the extra line of a classification plate to clear the entire node.
      const halfStroke = after.halfStroke(owner);
      const extraHeight = rect.height - layout.labelH;
      if (after.coversOwnBend(owner, rect, halfStroke)
        || !pinnedLabelFitsNewRoute(owner, next, extraHeight ? halfStroke : 0,
          MAX_OWN_ROUTE_DISTANCE + extraHeight)) return false;
    } else {
      const prevDistance = drawnPathRectClearance(before.paths.get(owner), previous);
      if (distance > Math.max(MAX_OWN_ROUTE_DISTANCE, prevDistance)
        || hasNewPinnedLabelCompetitor(owner,
          { rect: previous, distance: prevDistance, paths: before.paths }, next)) return false;
    }
  }
  return true;
}

function crossingElbows(a, b) {
  if (a.length !== 4 || b.length !== 4) return false;
  // A pair of through lanes can cross on the rounded ends of their
  // horizontal runs just as two adjacent risers can on vertical ones.
  const axis = elbow(a) ? 0 : 1;
  if (b[1][axis] !== b[2][axis] || Math.abs(a[1][axis] - b[1][axis]) >= 2 * CONNECTOR_CORNER_RADIUS) return false;
  const drawn = points => prepareCrossingPath(connectorPathSegments(points));
  return visibleCrossings(drawn(a), drawn(b), 1).length > 0;
}

export function createDataflowProposals({
  dataflow, nodes, viewBox, probe, capture, automaticShowcase, automaticTracks, verifyNodeRowEdit, measurePresentationEdit,
  measureSpreadLegend, discoverFixes, inspectLayout, measureNodeEditGeometry, compareRows, getValidation, template, qualityProfile, ensureAutoLegendFits,
  registerNodeEditGeometry, legendEntries, legendLayout, renderSvg, pathFor, flowSides,
  automaticPorts, pathCache, routable, intersectionCount, length, intrudesNode, readingCost,
  resolvedLabelRects, resolvedLabelPoints, resolvedCrossoverFlows, compositionFrames,
  flowLabelMask, flowMarkerId, labelPoint, nodeSteps, changeMarkers,
}) {
  registerNodeEditGeometry(nodeEditGeometry);
    const geometryMatches = (left, right) => JSON.stringify(left) === JSON.stringify(right);
    if (probe && ['left', 'right'].includes(probe.side)) {
      const index = resolvedLabelRects.findIndex(rect => rect.relation === probe.flow);
      const rect = resolvedLabelRects[index];
      if (rect) {
        const points = normalizeRoutePoints(pathFor(probe.flow).points);
        if (points.length !== 4 || points[1][0] !== points[2][0]) return null;
        const rail = points[1][0], side = probe.side === 'left' ? 1 : -1;
        const [low, high] = [points[1][1], points[2][1]].sort((a, b) => a - b);
        const stage = nodes.get(probe.flow.from).stage;
        const frame = compositionFrames[stage];
        const inStage = [...nodes.values()].filter(node => node.stage === stage).sort((a, b) => a.y - b.y);
        const centers = [(low + high) / 2, ...inStage.slice(1)
          .map((node, i) => (node.y + inStage[i].y + inStage[i].height) / 2)]
          .sort((a, b) => Math.abs(a - (low + high) / 2) - Math.abs(b - (low + high) / 2));
        const gap = Math.max(6, flowStrokeWidth(probe.flow) / 2 + 4);
        const x = side > 0 ? rail + gap : rail - gap - rect.width;
        const accepted = centers.map(center => {
          const y = center - rect.height / 2;
          return { ...rect, x, y, lx: x + rect.width / 2, ly: y + rect.ly - rect.y };
        }).find(label => label.x >= frame.x + 4 && label.x + label.width <= frame.x + frame.width - 4
          && label.y >= low + 8 && label.y + label.height <= high - 8
          && label.y >= frame.y + layout.stageH + 4 && label.y + label.height <= frame.y + frame.height - 4
          && [...nodes.values()].every(node => !rectsOverlap(node, label, 4))
          && resolvedLabelRects.every(other => other === rect || !rectsOverlap(other, label, 4))
          && routable.every(flow => segmentsOf(pathFor(flow).points)
            .every(segment => segmentRectClearanceWithin(segment, label, 4) + 0.0001 >= 4)));
        if (!accepted) return null;
        resolvedLabelRects[index] = accepted;
        resolvedLabelPoints.set(probe.flow, [accepted.lx, accepted.ly]);
      }
    }
    function compactBottomBypasses(routes) {
      // Long detours from the first routing pass can become unnecessary
      // once labels and their blocking corridors have settled.
      const options = [];
      const side = 'bottom';
      for (const [flow, route] of routes) {
        if (route.stretch <= 2 || route.bends <= 2 || hasPinnedFlowGeometry(flow)) continue;
        const from = nodes.get(flow.from), to = nodes.get(flow.to);
        if (from.stage === to.stage) continue;
        const others = [...routes].filter(([other]) => other !== flow);
        const previousCrossings = others.reduce((sum, [, other]) => sum + intersectionCount(route.points, other.points), 0);
        const rails = [...new Set([...nodes.values()].filter(node => (
          node.stage >= Math.min(from.stage, to.stage) && node.stage <= Math.max(from.stage, to.stage)
        )).map(node => node.y + node.height + 16))].sort((a, b) => a - b);
        // Test the center and two nearby slots on both bottom edges.
        for (const offset of [0, -24, 24]) {
          const start = [from.cx + offset, from.y + from.height];
          const end = [to.cx + offset, to.y + to.height];
          if (Math.abs(offset) > Math.min(from.width, to.width) / 2 - 12) continue;
          const occupied = (id, x) => others.some(([other, geometry]) => (
            (other.from === id && geometry.sides.fromSide === side && Math.abs(geometry.points[0][0] - x) < 18)
            || (other.to === id && geometry.sides.toSide === side && Math.abs(geometry.points.at(-1)[0] - x) < 18)
          ));
          if (occupied(from.id, start[0]) || occupied(to.id, end[0])) continue;
          for (const rail of rails) {
            if (rail < Math.max(start[1], end[1]) + 16 || rail > viewBox[1] - layout.stageBottomPad) continue;
            const points = [start, [start[0], rail], [end[0], rail], end];
            const distance = length(points);
            if (distance > route.length * 0.8 || intrudesNode(flow, points)
              || collectBorderRuns({ routedRelations: [{ points }], frames: compositionFrames }).length
              || others.some(([, { rect }]) => rect && segmentsOf(points)
                .some(segment => segmentRectClearanceWithin(segment, rect, 4) + 0.0001 < 4))) continue;
            const crosses = others.map(([other, geometry]) => ({ other, count: intersectionCount(points, geometry.points) }));
            if (crosses.some(({ other, count }) => count && hasPinnedFlowGeometry(other))) continue;
            const currentCrossings = crosses.reduce((sum, { count }) => sum + count, 0);
            if (currentCrossings > Math.max(previousCrossings - 1, 1)) continue;
            options.push({ flow, side, rail, points, savedLength: route.length - distance,
              savedCrossings: previousCrossings - currentCrossings });
          }
        }
      }
      return options.sort((a, b) => b.savedCrossings - a.savedCrossings || b.savedLength - a.savedLength).slice(0, 4);
    }

    // Change just one terminal after other routes settle. Keep the opposite
    // endpoint and all unrelated ports in their original slots.
    function terminalBypasses(routes, peers, terminalUses, mode) {
      const straighten = mode !== 'bypass';
      const options = [];
      let extraLength;
      function offer(flow, fromSide, toSide, points, labelSegment, release = []) {
        const route = routes.get(flow);
        if (straighten && points.length > 2) {
          extraLength ??= Math.min(layout.colGap, 0.08 * [...routes.values()].reduce((sum, r) => sum + r.length, 0));
          if (length(points) > route.length + extraLength || length(points) > 1.35 * length([points[0], points.at(-1)])) return;
        }
        if (!routeHonorsEndpointSides(points, fromSide, toSide) || intrudesNode(flow, points)
          || length(points) > 1.5 * length([points[0], points.at(-1)])
          || routable.some(peer => flow !== peer && intersectionCount(points, routes.get(peer).points)
            > (straighten ? intersectionCount(route.points, routes.get(peer).points) : 0))) return;
        const saved = readingCost(flow, route.points) - readingCost(flow, points);
        if (saved > 0) options.push({ flow, sides: { fromSide, toSide }, points, labelSegment, release, saved });
      }
      function freeSlot(flow, node, side, point) {
        if (!portHasCornerClearance(node, side, point)) return false;
        const close = port => Math.abs(point[1] - port[1]) < layout.labelH;
        for (const [other, route] of routes) {
          if (other === flow) continue;
          if (other.from === node.id && route.sides.fromSide === side && close(route.points[0])) return false;
          if (other.to === node.id && route.sides.toSide === side && close(route.points.at(-1))) return false;
        }
        return true;
      }
      for (const [flow, route] of routes) {
        if (hasPinnedFlowGeometry(flow)) continue;
        const from = nodes.get(flow.from), to = nodes.get(flow.to);
        const direction = to.stage - from.stage;
        const facing = direction > 0 ? 'right' : 'left';
        const back = direction > 0 ? 'left' : 'right';
        if (route.sides.fromSide !== facing || route.sides.toSide !== back) continue;
        if (straighten) {
          // A free top or bottom port can reach a gap between rows
          // directly. Try the horizontal run with either or both ends
          // vertical, preserving the existing slot at any busy end.
          if (mode === 'gap') {
            if (route.bends < 4 || Math.abs(direction) < 2) continue;
            const gaps = rowTops.map((y, i) => i ? (y + rowTops[i - 1] + from.height) / 2 : y - 18);
            gaps.push(Math.max(...[...nodes.values()].map(node => node.y + node.height)) + 18);
            const offset = Math.sign(direction) * (layout.stageW / 2 + 16);
            for (const y of gaps) {
              if (y > viewBox[1] - layout.stageBottomPad - 6) continue;
              const start = y < from.y ? 'top' : 'bottom', end = y < to.y ? 'top' : 'bottom';
              const a = anchor(from, start), b = anchor(to, end);
              const freeStart = Math.abs(y - a[1]) >= 18 && !terminalUses(from.id, start);
              const freeEnd = Math.abs(y - b[1]) >= 18 && !terminalUses(to.id, end);
              if (freeStart && freeEnd) offer(flow, start, end, [a, [a[0], y], [b[0], y], b], 1);
              if (freeStart) {
                const x = to.cx - offset, tip = route.points.at(-1);
                offer(flow, start, back, [a, [a[0], y], [x, y], [x, tip[1]], tip], 1);
              }
              if (freeEnd) {
                const x = from.cx + offset, tail = route.points[0];
                offer(flow, facing, end, [tail, [x, tail[1]], [x, y], [b[0], y], b], 2);
              }
            }
            continue;
          }
          // Two spread faces can force a four-turn bridge for a tiny
          // height difference. Now all occupied slots are known. Move
          // only one end, leaving a full label height to either neighbour.
          if (route.bends < 4 || !direction || from.cy !== to.cy) continue;
          const start = route.points[0], end = route.points.at(-1);
          const delta = Math.abs(start[1] - end[1]);
          if (!delta || delta >= layout.labelH) continue;
          const target = [end[0], start[1]], source = [start[0], end[1]];
          if (freeSlot(flow, to, back, target)) offer(flow, facing, back, [start, target], 0);
          else if (freeSlot(flow, from, facing, source)) offer(flow, facing, back, [source, end], 0);
          continue;
        }
        if (Math.abs(direction) !== 1) continue;
        // A detour already doubling back past the source can start on its
        // free back face and leave the final horizontal leg for the caption.
        if (route.bends >= 4 && !terminalUses(from.id, back)) {
          const start = anchor(from, back), end = route.points.at(-1);
          const x = start[0] - direction * 16;
          const points = [start, [x, start[1]], [x, end[1]], end];
          if (route.points.some(point => direction * (point[0] - start[0]) < 0)
            && length(points) < route.length) offer(flow, back, back, points, 2);
        }
        // Two links at an intervening hub can block the entire near side
        // of the target. Use the far gutter and enter through the row gap.
        const crossed = peers.get(flow);
        if (route.bends !== 2 || !crossed || crossed.length < 2) continue;
        const down = to.cy > from.cy;
        const side = down ? 'top' : 'bottom';
        if (terminalUses(to.id, side)) continue;
        const hub = [crossed[0].from, crossed[0].to].map(id => nodes.get(id)).find(node =>
          node.stage === to.stage && node.cy > Math.min(from.cy, to.cy) && node.cy < Math.max(from.cy, to.cy)
          && crossed.every(other => other.from === node.id || other.to === node.id));
        if (!hub) continue;
        const frame = compositionFrames[to.stage];
        const x = direction > 0 ? (hub.x + hub.width + frame.x + frame.width) / 2 : (hub.x + frame.x) / 2;
        const y = down ? hub.y + hub.height + 16 : hub.y - 16;
        const start = route.points[0], end = anchor(to, side);
        offer(flow, facing, side, [start, [x, start[1]], [x, y], [end[0], y], end], 0,
          crossed.filter(other => !hasPinnedFlowGeometry(other) && routes.get(other).bends === 0));
      }
      return options.sort((a, b) => b.saved - a.saved).slice(0, 2);
    }

    // Opposing elbows can share a short horizontal segment. When rounded
    // they cross even though the square grid reports no intersection.
    // Use a free outer corner only if it also clears another crossing.
    function* cornerBypasses(routes, crossed, terminalUses) {
      if (!crossed.size) return;
      const elbows = [...routes].filter(([, { points }]) => elbow(points));
      for (const [flow, route] of elbows) {
        if (!crossed.has(flow) || hasPinnedFlowGeometry(flow)) continue;
        const from = nodes.get(flow.from), to = nodes.get(flow.to);
        if (Math.abs(from.stage - to.stage) !== 1 || from.row === to.row) continue;
        if (!elbows.some(([other, { points }]) =>
          ![flow.from, flow.to].some(id => id === other.from || id === other.to)
          && !crossed.get(flow).includes(other)
          && crossingElbows(route.points, points))) continue;
        for (const [outer, tip] of [[from, to], [to, from]]) {
          const side = outer.cx < tip.cx ? 'left' : 'right', end = outer.cy < tip.cy ? 'bottom' : 'top';
          if (terminalUses(outer.id, side) || terminalUses(tip.id, end)) continue;
          const a = anchor(outer, side), b = anchor(tip, end);
          // The last curve can consume a quarter of the approach. Leave
          // nine marker widths of straight shaft after the curve.
          const approach = Math.ceil(12 * route.markerScale);
          const x = a[0] + (side === 'left' ? -1 : 1) * Math.max(18, outer === to ? approach : 0);
          const y = b[1] + (end === 'top' ? -1 : 1) * Math.max(20, tip === to ? approach : 0);
          const frame = compositionFrames[outer.stage];
          if (x < frame.x + 6 || x > frame.x + frame.width - 6) continue;
          const points = [a, [x, a[1]], [x, y], [b[0], y], b];
          const sides = outer === from ? { fromSide: side, toSide: end } : { fromSide: end, toSide: side };
          if (outer === to) points.reverse();
          if (length(points) > Math.min(route.length + 2 * layout.stageW, 1.35 * length([a, b]))
            || intrudesNode(flow, points) || !routeHonorsEndpointSides(points, sides.fromSide, sides.toSide)
            || routable.some(peer => flow !== peer && intersectionCount(points, routes.get(peer).points))) continue;
          yield { flow, points, sides, corner: true, labelSegment: outer === from ? 1 : 2 };
        }
      }
    }

    let markerScales;
    function markerScaleFor(flow) {
      markerScales ??= fixedArrowheadScales(changeMarkers);
      return markerScales.get(flowMarkerId(flow)) ?? flowStrokeWidth(flow);
    }

    function routedLabelGeometry(preparePaths) {
      const paths = new Map();
      const routedRelations = [];
      const arrowheads = [];
      for (const [index, flow] of dataflow.flows.entries()) {
        if (nodes.has(flow.from) && nodes.has(flow.to)) {
          const { points } = pathFor(flow);
          const segments = segmentsOf(points);
          // The collision collector reads relation.width as the marker scale.
          const relation = { ...flow, width: markerScaleFor(flow) };
          routedRelations.push({ relation, relationIndex: index, points });
          arrowheads.push({ relationIndex: index, marker: arrowheadForPath(segments, relation.width) });
          if (preparePaths) paths.set(index, prepareCrossingPath(segments));
        }
      }
      const labels = resolvedLabelRects.map(rect =>
        ({ relationIndex: rect.relationIndex, ...flowLabelMask(rect.relation, rect) }));
      return { paths, routedRelations, labels, arrowheadMasks: new Set(labelArrowheadMaskPairs(labels, arrowheads)) };
    }

    function referenceLabelGeometry() {
      const geometry = routedLabelGeometry(true);
      return {
        ...geometry,
        labels: new Map(geometry.labels.map(label => [label.relationIndex, label])),
        halfStroke(index) {
          const flow = dataflow.flows[index];
          return paintedRouteStrokeWidth(flow, flowStrokeWidth(flow)) / 2;
        },
        coversOwnBend(index, rect, halfStroke) {
          const points = normalizeRoutePoints(pathFor(dataflow.flows[index]).points);
          return points.slice(1, -1).some(([x, y]) =>
            Math.hypot(Math.max(rect.x - x, 0, x - rect.x - rect.width),
              Math.max(rect.y - y, 0, y - rect.y - rect.height)) < halfStroke);
        },
      };
    }

    let measuredNodeEditGeometry;
    function nodeEditGeometry() {
      if (measuredNodeEditGeometry) return measuredNodeEditGeometry;
      const pinned = resolvedLabelRects.filter(({ relation }) => Array.isArray(relation.labelAt));
      const geometry = routedLabelGeometry(pinned.length > 0);
      const pinnedLabels = new Map();
      for (const rect of pinned) {
        const { relation: flow, relationIndex: index } = rect;
        const distance = drawnPathRectClearance(geometry.paths.get(index), rect);
        pinnedLabels.set(index, { rect, distance, halfStroke: paintedRouteStrokeWidth(flow, flowStrokeWidth(flow)) / 2 });
      }
      measuredNodeEditGeometry = { ...geometry, pinnedLabels };
      return measuredNodeEditGeometry;
    }
    try {
      getValidation()(referenceLabelGeometry);
    } catch (error) {
      // Bind measurements to this failure. Row and port retries can fail
      // on a different plan, or succeed and need no failure report at all.
      if (inspectLayout && !probe && layoutFailure(error)
        && nodes.size === dataflow.nodes.length && routable.length === dataflow.flows.length) {
        error.measureRejectedLayout = () => ({
          svg: renderSvg(),
          labels: resolvedLabelRects.map(rect => ({
            index: rect.relationIndex, ...flowLabelMask(rect.relation, rect),
          })),
        });
      }
      const measureEdit = (verifyNodeRowEdit && qualityProfile === 'showcase')
        || (measurePresentationEdit && error.archifyDiagnostics?.some(({ code }) =>
          NODE_WIDTH_CODES.has(code) || code === STAGE_WIDTH_CODE || VERTICAL_BOUNDS_CODES.has(code)));
      const needsLabelGeometry = template && error.archifyDiagnostics?.some(({ code }) =>
        code === 'dataflow/unknown-endpoint' || code === 'clean-flow/endpoint-side-direction');
      if (layoutFailure(error) && (measureSpreadLegend || (discoverFixes && (measureEdit || needsLabelGeometry)))) {
        ensureAutoLegendFits();
        const legend = measureLegend(legendEntries(), { ...legendLayout(), unfit: 'hide' });
        error.visibleLegend = Boolean(legend?.entries.length);
        if (discoverFixes && measureEdit) error.measureNodeEditGeometry = nodeEditGeometry;
        if (discoverFixes && needsLabelGeometry) error.referenceLabelGeometry = referenceLabelGeometry;
      }
      throw error;
    }
    if (capture && (automaticShowcase || compareRows) && routable.length <= 48) {
      const terminalUses = (node, side) => routable.some(flow => {
        const sides = flowSides(flow);
        return (flow.from === node && sides.fromSide === side) || (flow.to === node && sides.toSide === side);
      });
      const options = [];
      let crossings = 0;
      let bends = 0;
      const routes = new Map(), crossedPairs = new Map();
      const crossedFlows = new Map();
      const counterflows = [], roundedDiagonals = [];
      let contested = false, mergedTurns = 0, touchingTurns = 0;
      const pinned = new Set(routable.filter(hasPinnedFlowGeometry));
      const labels = new Map(resolvedLabelRects.map(rect => [rect.relation, rect]));
      for (const [index, flow] of routable.entries()) {
        const points = pathFor(flow).points;
        const routeBends = Math.max(0, normalizeRoutePoints(points).length - 2);
        bends += routeBends;
        for (const [otherIndex, other] of routable.slice(index + 1).entries()) {
          const peer = pathFor(other).points;
          const count = intersectionCount(points, peer);
          // Keep rounded fan diagonals available for the ordered grid and
          // final crossover repair. Row costs and corner bypasses stay square.
          if (!count && automaticTracks && crossingElbows(points, peer)
            && ((elbow(points) && nodes.get(flow.from).stage === 0 && fanDiagonal(flow, [other], nodes, routable))
              || relayDiagonals(flow, other, nodes, routable) || relayDiagonals(other, flow, nodes, routable))) {
            roundedDiagonals.push(flow, other);
            if (inletShaftClearance(flow, points, other, peer)) capture.crowdedInlet = true;
          }
          if (!pinned.has(flow) && !pinned.has(other)) {
            const overlap = turnOverlap(points, peer);
            if (Math.abs(overlap) < 4) touchingTurns++;
            if (flow.from === other.from || flow.to === other.to) {
              if (count) contested = true;
              if (overlap >= 8) mergedTurns++;
            }
            if (flow.from === other.to && flow.to === other.from) {
              const detour = routeBends >= 4 || peer.length >= 6;
              if (detour) contested = true;
              if (collectAmbiguousCorridors({
                routedRelations: [{ relation: flow, points }, { relation: other, points: peer }],
                includeSharedEndpointCounterflow: () => true,
              }).length) counterflows.push([flow, other]);
            }
          }
          if (count) {
            crossedPairs.set(index * routable.length + index + 1 + otherIndex, count);
            if (!crossedFlows.has(flow)) crossedFlows.set(flow, []);
            if (!crossedFlows.has(other)) crossedFlows.set(other, []);
            crossedFlows.get(flow).push(other);
            crossedFlows.get(other).push(flow);
          }
          crossings += count;
        }
        const direct = length([points[0], points.at(-1)]);
        const distance = length(points);
        const strokeWidth = flowStrokeWidth(flow);
        const markerScale = markerScaleFor(flow);
        const stroke = Math.max(paintedRouteStrokeWidth(flow, strokeWidth),
          resolvedCrossoverFlows.has(flow) ? strokeWidth + 4 : 0);
        routes.set(flow, { points, sides: flowSides(flow), rect: labels.get(flow), length: distance, direct, bends: routeBends,
          stretch: direct > 0 ? distance / direct : Infinity, markerScale, stroke });
      }
      if (probe && !bypassInkIsClear(routes, labels)) return null;
      for (const [flow, { bends }] of routes) {
        if (!automaticShowcase || probe || options.length >= 4) break;
        if (hasPinnedFlowGeometry(flow)) continue;
        const from = nodes.get(flow.from), to = nodes.get(flow.to);
        const span = Math.abs(from.stage - to.stage);
        const unoccupied = side => !terminalUses(from.id, side) && !terminalUses(to.id, side);
        // At a long span the two center ports can make an otherwise
        // clear bypass too long. Keep space at the corners of both cards.
        const facing = (side, rail) => {
          const sign = Math.sign(to.cx - from.cx);
          const point = (node, direction) => [
            node.cx + direction * Math.max(0, node.width / 2 - 16),
            side === 'top' ? node.y : node.y + node.height,
          ];
          addBypass(flow, side, rail, point(from, sign), point(to, -sign));
        };
        if (span > 0 && bends >= 4 && unoccupied('top')) {
          let rail = Math.min(from.y, to.y) - Math.max(8, Math.ceil(9 * flowStrokeWidth(flow)));
          // Clear the ink of the connector and the card's 1px border.
          const clearance = layout.trackGap + Math.ceil((flowStrokeWidth(flow) + 1) / 2);
          for (const node of nodes.values()) {
            if ((node.stage - from.stage) * (node.stage - to.stage) < 0 && node.y >= rail) {
              rail = Math.min(rail, node.y - clearance);
            }
          }
          if (rail >= layout.stageY + layout.stageH + 4) facing('top', rail);
        }
        if (options.length >= 4) break;
        if (span > 1 && (crossedFlows.has(flow) || bends >= 4) && unoccupied('bottom')) {
          const firstStage = Math.min(from.stage, to.stage);
          const lastStage = Math.max(from.stage, to.stage);
          const rail = Math.max(...[...nodes.values()].filter(node => node.stage >= firstStage && node.stage <= lastStage)
            .map(node => node.y + node.height)) + 24;
          // If other routes still coincide, leave room for the row search
          // to separate them before spending a bypass on a single transfer.
          if (!addBypass(flow, 'bottom', rail) && bends >= 4 && crossedFlows.has(flow)
            && !sharedCorridorCount({ routes })) facing('bottom', rail);
        }
        if (bends >= 4 && spansSibling(from, to, nodes)) {
          for (const side of ['left', 'right']) {
            if (options.length >= 4) break;
            if (!unoccupied(side)) continue;
            const frame = compositionFrames[from.stage];
            const { labelInset, portInset } = layout;
            const x = side === 'left' ? Math.max(frame.x + labelInset, Math.min(from.x, to.x) - portInset)
              : Math.min(frame.x + frame.width - labelInset, Math.max(from.x + from.width, to.x + to.width) + portInset);
            if (compositionFrames.some(frame => Math.abs(x - frame.x) < labelInset
                || Math.abs(x - (frame.x + frame.width)) < labelInset)) continue;
            addBypass(flow, side, x);
          }
        }
      }
      function addBypass(flow, side, rail, start = anchor(nodes.get(flow.from), side), end = anchor(nodes.get(flow.to), side)) {
        const points = side === 'bottom' || side === 'top' ? [start, [start[0], rail], [end[0], rail], end]
          : [start, [rail, start[1]], [rail, end[1]], end];
        if (!routeHonorsEndpointSides(points, side, side) || intrudesNode(flow, points)
          || length(points) > routes.get(flow).length * 1.38) return;
        const index = routable.indexOf(flow);
        if (routable.some((other, i) => other !== flow && intersectionCount(points, routes.get(other).points)
          > (crossedPairs.get(Math.min(index, i) * routable.length + Math.max(index, i)) ?? 0))) return;
        options.push({ flow, side, rail, points });
        return true;
      }
      const compactOptions = automaticShowcase ? compactBottomBypasses(routes) : [];
      function finishLabels(detached, channels) {
        const next = placeDetachedLabels(detached, routes, [...nodes.values()], resolvedLabelRects, viewBox, channels);
        if (next.every((rect, index) => rect === resolvedLabelRects[index])) return;
        try {
          withIsolatedDiagnosticRecording(() => getValidation()(referenceLabelGeometry, next));
        } catch (error) {
          if (!layoutFailure(error)) throw error;
          return;
        }
        for (const [index, rect] of next.entries()) {
          if (rect === resolvedLabelRects[index]) continue;
          resolvedLabelRects[index] = rect;
          resolvedLabelPoints.set(rect.relation, [rect.lx, rect.ly]);
          routes.get(rect.relation).rect = rect;
        }
        measuredNodeEditGeometry = undefined;
        return { svg: renderSvg(), nodeEditGeometry: measureNodeEditGeometry ? nodeEditGeometry() : undefined };
      }
      const rowPlan = crossings && compareRows ? { rows: dataflow.nodes, flows: routable, crossedFlows, crossings } : null;
      if (roundedDiagonals.some(flow => !resolvedCrossoverFlows.has(flow))) {
        capture.renderRoundedCrossovers = () => {
          for (const flow of roundedDiagonals) resolvedCrossoverFlows.add(flow);
          return renderSvg();
        };
      }
      Object.assign(capture, { rowPlan, boxes: nodes, crossings, crossedPairs, crossedFlows, bends, routes, options, compactOptions, contested,
        mergedTurns, touchingTurns, counterflows, roundedDiagonals, finishLabels,
        cornerOptions: () => cornerBypasses(routes, crossedFlows, terminalUses),
        terminalOptions: mode => terminalBypasses(routes, crossedFlows, terminalUses, mode),
        width: viewBox[0], height: viewBox[1] });
    }
    const svg = renderSvg();
    const repairGeometry = measureNodeEditGeometry ? nodeEditGeometry() : undefined;
    const endpointRoute = index => {
      const flow = dataflow.flows[index];
      return { points: pathFor(flow).points, ...flowSides(flow) };
    };
    const result = { svg, referenceLabelGeometry, endpointRoute, nodeEditGeometry: repairGeometry,
      routing: capture?.routes && capture };
    if (!compareRows || !capture?.routes) return result;
    // These are the finished routes, including any accepted bypass. The
    // proposal search has already measured every pair of paths.
    const { crossings, bends, routes } = capture;
    const paths = [...routes.values()];
    return { ...result, crossings, bends, distance: paths.reduce((sum, route) => sum + route.length, 0),
      budget: routeBudgetMetrics({ routedRelations: paths }) };

    function bypassInkIsClear(routes, labels) {
      const footprint = rect => rect && [rect.lx, rect.ly, rect.width, rect.height, rect.lines];
      const segments = probe.caption || probe.counterflow || probe.corner ? connectorPathSegments : segmentsOf;
      const paths = new Map([...routes].map(([flow, { points, stroke, markerScale }]) =>
        [flow, prepareRouteInk(segments(points), stroke, markerScale)]));
      const components = [...nodes.values()];
      const movedLabels = [...labels].filter(([flow, rect]) =>
        !geometryMatches(footprint(probe.baseline.routes.get(flow).rect), footprint(rect)));
      if (movedLabels.some(([owner, rect]) => components.some(node => rectsOverlap(node, rect))
          || [...labels].some(([other, label]) => other !== owner && rectsOverlap(label, rect)))) return false;
      const bypassPath = paths.get(probe.flow).path;
      for (const [owner, rect] of labels) {
        if (owner === probe.flow) {
          const ownDistance = drawnPathRectClearance(paths.get(owner).path, rect, MAX_OWN_ROUTE_DISTANCE);
          if (ownDistance > MAX_OWN_ROUTE_DISTANCE || [...paths].some(([other, { path }]) => other !== owner
            && drawnPathRectClearance(path, rect, ownDistance) + 0.0001 < ownDistance)) return false;
        } else {
          const ownDistance = drawnPathRectClearance(paths.get(owner).path, rect);
          const before = Math.min(...segmentsOf(probe.baseline.routes.get(probe.flow).points)
            .map(segment => segmentRectClearanceWithin(segment, rect, ownDistance)));
          const limit = Math.min(ownDistance, before);
          if (drawnPathRectClearance(bypassPath, rect, limit) + 0.0001 < limit) return false;
        }
      }
      for (const [flow, { points, stroke }] of routes) {
        const previous = probe.baseline.routes.get(flow);
        const routeMoved = !geometryMatches(previous.points, points);
        const labelMoved = movedLabels.some(([owner]) => owner === flow);
        if ((routeMoved || labelMoved) && hasPinnedFlowGeometry(flow)) return false;
        const inkChanged = routeMoved || stroke > previous.stroke;
        if (inkChanged) {
          const { path, marker } = paths.get(flow);
          for (const [other, peer] of routes) {
            if (other === flow) continue;
            if (routeMoved && collectAmbiguousCorridors({
              routedRelations: [{ relation: flow, points }, { relation: other, points: peer.points }],
              includeSharedEndpoints: () => true,
            }).length) return false;
            const ink = paths.get(other);
            if (!marker || drawnPathViolatesClearance(ink.path, marker.bounds, peer.stroke / 2)
                || (ink.marker && (drawnPathViolatesClearance(path, ink.marker.bounds, stroke / 2)
                  || maskCoversArrowhead(ink.marker.bounds, marker)))) return false;
          }
        }
        // Only the corner proposal places its own caption on the outer
        // shaft. Keep all foreign labels and arrowheads clear.
        const checkWholeRoute = inkChanged || labelMoved;
        const checkedLabels = checkWholeRoute ? [...labels] : movedLabels;
        if (!checkWholeRoute && !checkedLabels.length) continue;
        const wasOnRoute = previous.rect && segmentsOf(previous.points).some(segment => segmentIntersectsRect(segment, previous.rect));
        const onRail = probe.corner && flow === probe.flow && routes.get(flow).rect?.lx === points[probe.labelSegment][0];
        if (!routeInkStaysClear({
          ink: paths.get(flow), from: flow.from, to: flow.to,
          nodes: checkWholeRoute ? components : [], frames: checkWholeRoute ? compositionFrames : [],
          viewBox, requireMarkerStub: routeMoved,
          labels: checkedLabels.map(([owner, label]) => ({
            rect: label, belongsToRoute: owner === flow, mayInterrupt: flow === probe.flow ? onRail : wasOnRoute,
          })),
        })) return false;
      }
      return true;
    }
}
