import { asArray, rectsOverlap, collectAmbiguousCorridors, collectBorderRuns, collectRouteRhythmIssues, anchor, alignAutomaticFacingPorts, segmentIntersectsRect, segmentRectClearanceWithin, routeHonorsEndpointSides, normalizeRoutePoints, polylineSegments as segmentsOf, polylinePath, labelPoint as legacyLabelPoint } from '../shared/geometry.mjs';
import { placeAutomaticLabels } from '../shared/automatic-labels.mjs';
import { wrapBlockedFlowLabels, callOutBlockedFlow } from './label-capacity.mjs';

import { repairLabelRoutes } from './joint-label-routing.mjs';
import { layout, MAX_OWN_ROUTE_DISTANCE, flowStrokeWidth, hasLabelGutters, captionInset, rowTops, shortVertical, stageGap, stageX, stageWidth } from './dataflow-layout.mjs';

export function createDataflowLabels({
  dataflow, nodes, viewBox, automaticShowcase, automaticTracks, centered, measureLabel, probe, outside, stageFrame, verifyNodeRowEdit, pathFor, flowSides,
  automaticPorts, routable, intersectionCount, readingCost, intrudesNode, exchanges, verticalPairs,
  sharesCorridor, crossingFlows, supportsAutomaticCrossover, resolvedCrossoverFlows,
  crosses, related, unrelated, foldsBack, compactCorridors, pathCache,
}) {
    function stageMidpoint(from, to) {
      const mid = (from.stage + to.stage) / 2;
      return Number.isInteger(mid) ? stageX(mid) : stageGap(Math.floor(mid)).center;
    }

    // Leave a caption slot on the near side of every parallel shaft.
    // If the normal position above a route is blocked, try below it.
    const captionGap = 12;
    const cardBottom = outside?.internal
      ? Math.max(...[...nodes.values()].map(node => node.y + node.height)) : Infinity;
    function captionSpace(flow, rect, ownerGap = layout.labelInset) {
      const { labelInset } = layout;
      if (rect.y < layout.stageY + layout.stageH + 4
        || [...nodes.values()].some(node => rectsOverlap(rect, node, labelInset))) return -Infinity;
      let available = captionGap;
      for (const other of routable) {
        if (other === flow) continue;
        for (const s of segmentsOf(pathFor(other).points)) {
          const neighbour = other.label && s.start[1] === s.end[1]
            && Math.min(s.start[0], s.end[0]) < rect.x + rect.width && Math.max(s.start[0], s.end[0]) > rect.x;
          const reserve = neighbour ? layout.labelH + 5 : 0;
          const gap = segmentRectClearanceWithin(s, rect, Math.max(ownerGap, reserve + captionGap));
          if (gap < ownerGap) return -Infinity;
          if (neighbour) available = Math.min(available, gap - reserve);
        }
      }
      return available;
    }

    function gutterLabel(flow, points) {
      const from = nodes.get(flow.from), to = nodes.get(flow.to);
      if (from.stage === to.stage) return;
      const { width, height } = measureLabel(flow);
      const pad = captionInset(flow, outside) + width / 2;
      const adjacent = Math.abs(from.stage - to.stage) === 1;
      const { left, right } = stageGap(Math.min(from.stage, to.stage));
      const { reach: outer, wrap } = flowSides(flow);
      const center = outer ? stageX(from.stage + 1) : stageMidpoint(from, to);
      // A bypass spans several frames. Its central horizontal section
      // belongs to the whole route, not to the first gap it passes.
      const segments = segmentsOf(points);
      let middle = segments[Math.floor((segments.length - 1) / 2)];
      // A long approach to the far face ends with a short return.
      // Anchor its caption on the through lane, clear of that riser.
      if (outer && points.length === 4) middle = segments[0];
      if (!adjacent && (wrap || (centered && middle.start[0] === middle.end[0]))) {
        const run = s => Math.abs(s.end[0] - s.start[0]);
        middle = segments.reduce((a, b) => run(a) > run(b) ? a : b);
      }
      let best;
      for (const segment of segments) {
        const { start, end } = segment;
        if (start[1] !== end[1] || (!adjacent && segment !== middle)) continue;
        const lo = Math.max(adjacent ? left : 0, Math.min(start[0], end[0])) + pad;
        const hi = Math.min(adjacent ? right : viewBox[0], Math.max(start[0], end[0])) - pad;
        if (lo > hi) continue;
        // A crossing riser can block the midpoint on both sides of the
        // shaft. Try the remaining ends of the slot before giving it up.
        for (const x of new Set([Math.max(lo, Math.min(center, hi)), lo, hi])) {
          for (const y of [start[1] - height - 5, start[1] + 5]) {
            // Before growing a column for the lowest branch of a
            // bypass, try the remaining space above its shaft.
            if (y + height > cardBottom) continue;
            const room = captionSpace(flow, { x: x - width / 2, y, width, height });
            if (room === captionGap) return [x, y + 11];
            if (room > (best?.room ?? -Infinity)) best = { room, point: [x, y + 11] };
          }
          if (best || !adjacent) break;
        }
      }
      return best?.point;
    }

    const tightGrid = automaticTracks && hasLabelGutters() && !probe
      && (centered || new Set(dataflow.nodes.map(node => node.row)).size === rowTops.length);
    const sideCaption = outside?.internal && hasLabelGutters();

    // The legacy two-point anchor is relative to the source's y coordinate.
    // On an automatic vertical flow that places the label inside the source.
    // Start in the inter-node corridor; explicit offsets retain their old anchor.
    function labelPoint(flow, points) {
      if (probe?.flow === flow && probe.labelSegment !== undefined) {
        return legacyLabelPoint({ ...flow, labelSegment: probe.labelSegment }, points);
      }
      const sideProbe = probe?.flow === flow && (probe.side === 'left' || probe.side === 'right');
      if (!probe && outside?.flow === flow && nodes.get(flow.from).stage !== nodes.get(flow.to).stage
        && points.length === 4) {
        const y = Math.abs(points[0][0] - points[1][0]) > Math.abs(points[2][0] - points[3][0])
          ? points[0][1] : points[3][1];
        return [stageMidpoint(nodes.get(flow.from), nodes.get(flow.to)), y - measureLabel(flow).height + 6];
      }
      const outerRail = !probe && outside?.flow === flow && nodes.get(flow.from).stage === nodes.get(flow.to).stage
        && points.length === 4 && points[1][0] === points[2][0];
      if (sideProbe || outerRail) {
        const { width, height } = measureLabel(flow);
        const inward = (sideProbe ? probe.side : outside.side) === 'left' ? 1 : -1;
        const beside = outerRail && sideCaption;
        const gap = outerRail && hasLabelGutters()
          ? (outside.internal ? layout.labelInset : 16)
          : Math.max(6, flowStrokeWidth(flow) / 2 + 4);
        let y = (points[0][1] + points.at(-1)[1]) / 2;
        if (outerRail && !beside) {
          // The middle of a long rail is often beside a sibling. Use
          // the first open row gap so the plate stays inside the frame.
          const near = nodes.get(outside.pairedEnd === 'from' ? flow.to : flow.from);
          const far = nodes.get(outside.pairedEnd === 'from' ? flow.from : flow.to);
          y = near.cy + (far.cy - near.cy) / (2 * Math.abs(near.row - far.row));
        }
        const x = outerRail ? points[1][0] : probe.rail;
        return [x + (beside ? -inward : inward) * (width / 2 + gap), y - height / 2 + 11];
      }
      if (automaticShowcase && (!flow.classification || hasLabelGutters()) && points.length === 2 && points[0][0] === points[1][0]
        && !['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined)) {
        const { width, height } = measureLabel(flow);
        const offset = hasLabelGutters() ? 11 - height / 2 - 3 * Math.sign(points[1][1] - points[0][1]) : -10;
        const anchor = [points[0][0], (points[0][1] + points[1][1]) / 2 + offset];
        // Two vertical shafts can be closer together than either label
        // is wide. Keep each caption on the outside of its own shaft.
        const reverse = verticalPairs?.get(flow);
        if (reverse) {
          const other = pathFor(reverse).points;
          const side = Math.sign(points[0][0] - other[0][0]);
          if (side && other.length === 2 && other[0][0] === other[1][0]) {
            return [points[0][0] + side * (width / 2 + 6), (points[0][1] + points[1][1] - height) / 2 + 11];
          }
        }
        const rect = { x: anchor[0] - width / 2, y: anchor[1] - 11, width, height };
        // Expose a short shaft in a tight stack. When a bypass has its
        // own margin, keep the short caption closer to its own arrow.
        const { stage } = nodes.get(flow.from);
        const beside = sideCaption && nodes.get(outside.flow.from).stage === stage;
        if ((tightGrid || beside) && shortVertical(flow, points, height)) {
          const first = beside && outside.side === 'right' ? -1 : 1;
          for (const side of [first, -first]) {
            const room = stageWidth(stage) / 2 + side * (stageX(stage) - anchor[0]);
            const gap = Math.min(beside ? layout.labelInset : layout.trackGap, (room - width) / 2);
            if (gap < layout.labelInset) continue;
            const lx = anchor[0] + side * (gap + width / 2);
            if (captionSpace(flow, { ...rect, x: lx - width / 2 }, gap) === captionGap) return [lx, anchor[1]];
          }
        }
        // Sibling flows share a fixed source-side corridor. Keep the old search
        // anchor if a sibling occupies the midpoint; interior routes from other
        // nodes can still move during the later label/corridor repair.
        if (routable.every(other => other === flow || other.from !== flow.from || segmentsOf(pathFor(other).points)
          .every(segment => segmentRectClearanceWithin(segment, rect, 4) + 0.0001 >= 4))) return anchor;
      }
      // The ordinary anchor sits above the line. Put the lower caption
      // below its own shaft before considering a detour around a label.
      const peer = exchanges?.get(flow);
      if (peer && points.length === 2 && points[0][1] === points[1][1]) {
        const opposite = pathFor(peer).points;
        if (opposite.length === 2 && opposite[0][1] < points[0][1]) {
          return [(points[0][0] + points[1][0]) / 2, points[0][1] + 16];
        }
      }
      return (!probe && hasLabelGutters() && gutterLabel(flow, points)) || legacyLabelPoint(flow, points);
    }

    function extraLabelLineMasksRoute(rect, points) {
      if (rect.height <= layout.labelH) return false;
      const singleLine = { ...rect, height: layout.labelH };
      return segmentsOf(points).some(segment => segmentIntersectsRect(segment, rect)
        && !segmentIntersectsRect(segment, singleLine));
    }

    const resolvedLabelPoints = new Map();
    const twoLineOcclusions = new Set();
    const initialLabelRects = asArray(dataflow.flows).flatMap((flow, relationIndex) => {
      if (!flow.label || !nodes.has(flow.from) || !nodes.has(flow.to)) return [];
      if (probe && (flow !== probe.flow || probe.side === 'top') && !probe.release?.includes(flow)) {
        const rect = probe.caption?.relation === flow ? probe.caption : probe.baseline.routes.get(flow)?.rect;
        if (rect) return [{ ...rect, ly: rect.ly - 1 }];
      }
      const [lx, ly] = labelPoint(flow, pathFor(flow).points);
      const size = measureLabel(flow);
      // The shared placer uses a 10px baseline inset; Dataflow masks use 11px.
      // Adapt the baseline so it tests exactly the rectangle we later render.
      const rect = { relation: flow, relationIndex, label: flow.label, ...size,
        x: lx - size.width / 2, y: ly - 11, lx, ly: ly - 1 };
      // Only repair the additional footprint of an unpinned second line. A
      // single-line plate may intentionally interrupt its own route, especially
      // on a vertical segment; that established placement remains authoritative.
      if (flow.classification && !['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined)) {
        if (extraLabelLineMasksRoute(rect, pathFor(flow).points)) {
          twoLineOcclusions.add(flow);
        }
      }
      return [rect];
    });
    // Routing depends on node geometry and canvas width, so its actual footprint
    // can determine height without another copy of routeVia's preset rules.
    function heightForLabels(labels) {
      const geometryBottom = Math.max(0,
        ...[...nodes.values()].map(node => node.y + node.height),
        ...routable.flatMap(flow => pathFor(flow).points.map(point => point[1])));
      const contentBottom = Math.max(geometryBottom, ...labels.map(rect => rect.y + rect.height));
      return Math.max(360, Math.ceil(contentBottom + 24 + layout.stageBottomPad));
    }
    function fitAutomaticWidthToLabels(labels) {
      if (dataflow.meta?.viewBox) return;
      const labelRight = Math.max(0, ...labels.map(rect => rect.x + rect.width));
      viewBox[0] = Math.max(viewBox[0], Math.ceil(labelRight + 24));
    }
    // Give the shared placer room for complete initial plates before its search;
    // width growth here does not recompute the measured nodes or cached routes.
    fitAutomaticWidthToLabels(initialLabelRects);
    if (automaticShowcase) viewBox[1] = heightForLabels(initialLabelRects)
      + Math.max(0, ...initialLabelRects.map(rect => rect.height - layout.labelH));

    const compositionFrames = asArray(dataflow.stages).map(stageFrame);
    const resolvedLabelRects = (automaticShowcase ? placeAutomaticLabels({
      labels: initialLabelRects,
      routes: asArray(dataflow.flows).flatMap((flow, relationIndex) => (
        nodes.has(flow.from) && nodes.has(flow.to)
          ? [{ relationIndex, points: pathFor(flow).points }] : []
      )),
      components: [...nodes.values()],
      titles: compositionFrames.map(frame => ({ ...frame, height: layout.stageH })),
      viewBox,
      placementBottom: viewBox[1] - layout.stageBottomPad,
      maxOwnRouteDistance: MAX_OWN_ROUTE_DISTANCE,
      preferClearOwnerSide: true,
      canMove: rect => !probe || rect.relation === probe.flow || probe.release?.includes(rect.relation),
    }) : initialLabelRects).map(rect => {
      const ownPoints = pathFor(rect.relation).points;
      const nearby = ownPoints.slice(1).some((end, index) => (
        segmentRectClearanceWithin({ start: ownPoints[index], end }, rect,
          MAX_OWN_ROUTE_DISTANCE) <= MAX_OWN_ROUTE_DISTANCE
      ));
      const original = initialLabelRects.find(label => label.relation === rect.relation);
      const kept = nearby ? rect : original;
      const resolved = { ...kept, ly: kept.ly + 1 };
      if (automaticShowcase) resolvedLabelPoints.set(rect.relation, [resolved.lx, resolved.ly]);
      return resolved;
    });

    // The ordinary shared placer allows a plate to interrupt its own connector.
    // For the second-line defect above, keep the complete plate beside the route
    // instead. This local search freezes all other labels and authored geometry,
    // and uses the same node/title/label/other-route checks as ordinary placement.
    for (const [index, rect] of resolvedLabelRects.entries()) {
      if (!twoLineOcclusions.has(rect.relation)) continue;
      const ownPoints = pathFor(rect.relation).points;
      if (!ownPoints.slice(1).some((end, segmentIndex) => segmentIntersectsRect({ start: ownPoints[segmentIndex], end }, rect))) continue;
      const original = initialLabelRects.find(label => label.relation === rect.relation);
      const extraHeight = original.height - layout.labelH;
      const preferred = { ...original, y: original.y - extraHeight, ly: original.ly - extraHeight };
      const ownRouteBands = ownPoints.slice(1).map((end, segmentIndex) => {
        const start = ownPoints[segmentIndex];
        return {
          x: Math.min(start[0], end[0]) - 2, y: Math.min(start[1], end[1]) - 2,
          width: Math.abs(end[0] - start[0]) + 4, height: Math.abs(end[1] - start[1]) + 4,
        };
      });
      const labels = resolvedLabelRects.map((other, otherIndex) => otherIndex === index ? preferred : {
        ...other, ly: other.ly - 1,
        relation: { ...other.relation, labelAt: [other.lx, other.ly] },
      });
      const routes = asArray(dataflow.flows).flatMap((flow, relationIndex) => (
        nodes.has(flow.from) && nodes.has(flow.to) ? [{ relationIndex, points: pathFor(flow).points }] : []
      ));
      const titles = compositionFrames.map(frame => ({ ...frame, height: layout.stageH }));
      const replacement = placeAutomaticLabels({
        labels, routes,
        components: [...nodes.values(), ...ownRouteBands],
        titles,
        viewBox,
        placementBottom: viewBox[1] - layout.stageBottomPad,
        keepFallbackNearRoute: true,
        maxOwnRouteDistance: MAX_OWN_ROUTE_DISTANCE,
        preferClearOwnerSide: true,
      })[index];
      // An exhausted shared search returns its supplied preferred rect. That is
      // not proof of a safe replacement: preserve the previously accepted label
      // if the complete footprint cannot fit near its connector without collisions.
      const clear = replacement.x >= 0 && replacement.y >= 0
        && replacement.x + replacement.width <= viewBox[0]
        && replacement.y + replacement.height <= viewBox[1] - layout.stageBottomPad
        && ![...nodes.values(), ...titles].some(obstacle => rectsOverlap(replacement, obstacle, 2))
        && !resolvedLabelRects.some((other, otherIndex) => otherIndex !== index && rectsOverlap(replacement, other, 2))
        && routes.every(route => route.points.slice(1).every((end, segmentIndex) => (
          segmentRectClearanceWithin({ start: route.points[segmentIndex], end }, replacement, 4) >= 4
        )))
        && ownPoints.slice(1).some((end, segmentIndex) => (
          segmentRectClearanceWithin({ start: ownPoints[segmentIndex], end }, replacement,
            MAX_OWN_ROUTE_DISTANCE) <= MAX_OWN_ROUTE_DISTANCE
        ));
      if (!clear) continue;
      const resolved = { ...replacement, ly: replacement.ly + 1 };
      resolvedLabelRects[index] = resolved;
      resolvedLabelPoints.set(rect.relation, [resolved.lx, resolved.ly]);
    }

    // Labels may occupy the only useful part of an inter-stage corridor after
    // ordinary routing has finished. Try shifting one interior segment past the
    // actual plate, then re-place only the labels that this move obstructs. Valid
    // labels keep their positions. Endpoint geometry and authored controls remain
    // authoritative, and every accepted route clears all final foreign labels.
    if (automaticShowcase && !probe) {
      const titles = compositionFrames.map(frame => ({ ...frame, height: layout.stageH }));
      // Keep an outside rail farther from the two captions than their
      // own shafts (6px), even when both pass the collision check.
      const labelGap = outside?.pairedEnd ? 8 : 4;
      // Bound the complete candidate checks, including rejected geometry, across
      // the diagram. Each accepted move clears one route's label collisions.
      let attempts = 0;
      const nearOwnRoute = (rect, points) => segmentsOf(points)
        .some(segment => segmentRectClearanceWithin(segment, rect, MAX_OWN_ROUTE_DISTANCE) <= MAX_OWN_ROUTE_DISTANCE);
      const masksLabel = (points, rect) => segmentsOf(points)
        .some(segment => segmentRectClearanceWithin(segment, rect, labelGap) + 0.0001 < labelGap);
      const overlapsNode = rect => [...nodes.values()].some(node => rectsOverlap(rect, node, -2));
      // A label left inside a node does not mask the route occupying its usable
      // slot. Probe a nearby node-clear slot with the other labels fixed. These
      // are search targets only: accept a corridor move after placing every label
      // against the real routes, including resolving the original node overlap.
      let slotProbes = 0;
      const blockedLabelSlots = resolvedLabelRects.flatMap((rect, index) => {
        if (slotProbes >= 16 || ['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => rect.relation[key] !== undefined)
          || !overlapsNode(rect)) return [];
        slotProbes++;
        const labels = resolvedLabelRects.map((other, otherIndex) => ({ ...other, ly: other.ly - 1,
          relation: otherIndex === index ? other.relation : { ...other.relation, labelAt: [other.lx, other.ly] } }));
        const probe = placeAutomaticLabels({ labels,
          routes: [{ relationIndex: rect.relationIndex, points: pathFor(rect.relation).points }],
          components: [...nodes.values()], titles, viewBox,
          placementBottom: viewBox[1] - layout.stageBottomPad, maxOwnRouteDistance: MAX_OWN_ROUTE_DISTANCE })[index];
        return probe !== labels[index] ? [probe] : [];
      });
      for (const flow of routable) {
        if (attempts >= 16) break;
        if (!supportsAutomaticCrossover(flow)
          || ['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined)) continue;
        const current = normalizeRoutePoints(pathFor(flow).points);
        const pendingSlots = blockedLabelSlots.filter(slot => overlapsNode(
          resolvedLabelRects.find(rect => rect.relation === slot.relation)));
        const blocked = [...resolvedLabelRects, ...pendingSlots]
          .filter(rect => rect.relation !== flow && masksLabel(current, rect));
        if (!blocked.length) continue;
        const candidates = new Map();
        for (const rect of blocked) {
          for (let index = 1; index < current.length - 2; index++) {
            const [start, end] = [current[index], current[index + 1]];
            if (segmentRectClearanceWithin({ start, end }, rect, labelGap) + 0.0001 >= labelGap) continue;
            const axis = start[0] === end[0] ? 0 : start[1] === end[1] ? 1 : -1;
            if (axis === -1) continue;
            const [low, size] = axis === 0 ? [rect.x, rect.width] : [rect.y, rect.height];
            const coordinates = [low - labelGap, low + size + labelGap];
            // Two sibling turns pushed against the same label can merge
            // into one long shaft. Leave a second lane on the final retry.
            if (exchanges && axis === 0 && current.length === 4 && routable.some(other =>
              other !== flow && related(flow, other) && pathFor(other).points.length === 4)) {
              coordinates.unshift(coordinates[0] - 6, coordinates[1] + 6);
            }
            for (const coordinate of coordinates) {
              const points = current.map(point => [...point]);
              points[index][axis] = points[index + 1][axis] = coordinate;
              // Do not reverse either neighbouring segment into a doubled-back
              // path. A zero-length neighbour can be removed by normalization.
              if ([index - 1, index + 1].some(k => [0, 1].reduce((dot, axis) => dot
                + (current[k + 1][axis] - current[k][axis]) * (points[k + 1][axis] - points[k][axis]), 0) < 0)) continue;
              const normalized = normalizeRoutePoints(points);
              candidates.set(JSON.stringify(normalized), normalized);
            }
          }
        }
        const { fromSide, toSide } = flowSides(flow);
        const oldCrossings = new Map(unrelated(flow).map(other => [other, intersectionCount(current, pathFor(other).points)]));
        const oldCost = readingCost(flow, current);
        const ranked = [...candidates.values()].map(points => ({ points, cost: readingCost(flow, points) }))
          .sort((a, b) => a.cost - b.cost);
        for (const { points, cost } of ranked) {
          if (attempts >= 16) break;
          attempts++;
          // At most two bend-costs of extra distance; never add bends, crossings,
          // self-overlaps, shared corridors or a new route through a node.
          if (points.length > current.length || cost > oldCost + 96 || foldsBack(points)
            || !routeHonorsEndpointSides(points, fromSide, toSide)
            || points.some(([x, y]) => x < 0 || y < 0 || x > viewBox[0] || y > viewBox[1] - layout.stageBottomPad)
            // Moving a track for extra label space must not graze a
            // sibling. A blocked node slot still needs the repair pass.
            || intrudesNode(flow, points, !pendingSlots.length) || sharesCorridor(flow, points)
            || collectRouteRhythmIssues({ routedRelations: [{ points }] }).length
            || collectBorderRuns({ routedRelations: [{ points }], frames: compositionFrames }).length
            || [...oldCrossings].some(([other, count]) => {
              const nextCount = intersectionCount(points, pathFor(other).points);
              return nextCount > count || nextCount > 0 && !supportsAutomaticCrossover(other);
            })) continue;
          const labels = resolvedLabelRects.map(rect => ({ ...rect, ly: rect.ly - 1 }));
          const routes = asArray(dataflow.flows).flatMap((other, relationIndex) => (
            nodes.has(other.from) && nodes.has(other.to)
              ? [{ relationIndex, points: other === flow ? points : pathFor(other).points }] : []
          ));
          const placed = placeAutomaticLabels({ labels, routes, components: [...nodes.values()], titles,
            viewBox, placementBottom: viewBox[1] - layout.stageBottomPad, maxOwnRouteDistance: MAX_OWN_ROUTE_DISTANCE });
          if (placed.some(rect => rect.relation !== flow && masksLabel(points, rect))) continue;
          if (blocked.some(slot => pendingSlots.includes(slot) && overlapsNode(
            placed.find(rect => rect.relation === slot.relation)))) continue;
          if (placed.some((rect, index) => {
            const oldPoints = pathFor(rect.relation).points;
            const ownPoints = rect.relation === flow ? points : oldPoints;
            return ((rect.relation === flow || rect !== labels[index]) && !nearOwnRoute(rect, ownPoints))
              || (extraLabelLineMasksRoute(rect, ownPoints) && !extraLabelLineMasksRoute(labels[index], oldPoints));
          })) continue;
          pathCache.set(flow, { points, d: polylinePath(points) });
          for (const [index, rect] of placed.entries()) {
            const resolved = { ...rect, ly: rect.ly + 1 };
            resolvedLabelRects[index] = resolved;
            resolvedLabelPoints.set(rect.relation, [resolved.lx, resolved.ly]);
          }
          break;
        }
      }
      // Once labels and routes are settled, align only the free endpoint of a
      // short port bridge. Keep other routes and labels fixed so a local straight
      // line cannot trigger a longer detour or hide a neighbouring label.
      let alignmentProbes = 0;
      for (const flow of routable) {
        if (alignmentProbes >= 16) break;
        if (!supportsAutomaticCrossover(flow)
          || ['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined)) continue;
        const current = normalizeRoutePoints(pathFor(flow).points);
        if (current.length <= 2) continue;
        const index = resolvedLabelRects.findIndex(rect => rect.relation === flow);
        if (index < 0) continue;
        const from = nodes.get(flow.from), to = nodes.get(flow.to);
        const { fromSide, toSide } = flowSides(flow);
        let placedLabel;
        const aligned = alignAutomaticFacingPorts(flow, from, to, current[0], current.at(-1), fromSide, toSide, automaticPorts.get(flow), {
          accept: points => {
            if (alignmentProbes >= 16 || intrudesNode(flow, points)
              || unrelated(flow).some(other => intersectionCount(points, pathFor(other).points)
                > intersectionCount(current, pathFor(other).points))
              || resolvedLabelRects.some(rect => rect.relation !== flow && masksLabel(points, rect))) return false;
            for (const [node, side, point, original] of [
              [from, fromSide, points[0], current[0]], [to, toSide, points[1], current.at(-1)],
            ]) {
              if (Math.hypot(point[0] - original[0], point[1] - original[1]) < 0.0001) continue;
              for (const other of routable) for (const field of ['from', 'to']) {
                if (other === flow || other[field] !== node.id || flowSides(other)[field === 'from' ? 'fromSide' : 'toSide'] !== side) continue;
                const occupied = field === 'from' ? pathFor(other).points[0] : pathFor(other).points.at(-1);
                if (Math.hypot(point[0] - occupied[0], point[1] - occupied[1]) < 18 - 0.0001) return false;
              }
            }
            if (routable.some(other => other !== flow && collectAmbiguousCorridors({
              routedRelations: [{ relation: flow, points }, { relation: other, points: pathFor(other).points }],
              includeSharedEndpoints: () => true,
            }).length)) return false;
            alignmentProbes++;
            const [lx, ly] = labelPoint(flow, points), rect = resolvedLabelRects[index];
            const labels = resolvedLabelRects.map((other, i) => i === index
              ? { ...other, x: lx - other.width / 2, y: ly - 11, lx, ly: ly - 1 }
              : { ...other, ly: other.ly - 1, relation: { ...other.relation, labelAt: [other.lx, other.ly] } });
            const routes = routable.map(other => ({ relationIndex: asArray(dataflow.flows).indexOf(other), points: other === flow ? points : pathFor(other).points }));
            const candidate = placeAutomaticLabels({ labels, routes, components: [...nodes.values()], titles,
              viewBox, placementBottom: viewBox[1] - layout.stageBottomPad, maxOwnRouteDistance: MAX_OWN_ROUTE_DISTANCE })[index];
            if (candidate.x < 0 || candidate.y < 0 || candidate.x + candidate.width > viewBox[0]
              || candidate.y + candidate.height > viewBox[1] - layout.stageBottomPad
              || [...nodes.values(), ...titles].some(obstacle => rectsOverlap(candidate, obstacle, 2))
              || resolvedLabelRects.some((other, i) => i !== index && rectsOverlap(candidate, other, 2))
              || routes.some(route => route.relationIndex !== rect.relationIndex && masksLabel(route.points, candidate))
              || !nearOwnRoute(candidate, points)
              || (extraLabelLineMasksRoute(candidate, points) && !extraLabelLineMasksRoute(rect, current))) return false;
            placedLabel = { ...candidate, ly: candidate.ly + 1 };
            return true;
          },
        });
        if (!placedLabel) continue;
        const points = [aligned.start, aligned.end];
        pathCache.set(flow, { points, d: polylinePath(points) });
        resolvedLabelRects[index] = placedLabel;
        resolvedLabelPoints.set(flow, [placedLabel.lx, placedLabel.ly]);
      }

      // Only an unpinned preset may move. Every vertical segment in the gap
      // occupies space, including authored rails and waypoints.
      const movableChannels = routable.flatMap(flow => {
        if (flow.route !== 'vertical-channel' || flow.via || flow.channelX !== undefined || flow.channelY !== undefined
          || ['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined)) return [];
        const from = nodes.get(flow.from), to = nodes.get(flow.to);
        const leftStage = Math.min(from.stage, to.stage);
        const points = pathFor(flow).points;
        if (Math.abs(from.stage - to.stage) !== 1 || points.length !== 4 || points[1][0] !== points[2][0]) return [];
        const leftFrame = compositionFrames[leftStage], rightFrame = compositionFrames[leftStage + 1];
        if (!leftFrame || !rightFrame) return [];
        const leftBorder = leftFrame.x + leftFrame.width;
        const rightBorder = rightFrame.x;
        if (points[1][0] < leftBorder || points[1][0] > rightBorder) return [];
        return [{ flow, leftStage, leftBorder, rightBorder }];
      }).sort((a, b) => a.leftStage - b.leftStage
        || pathFor(a.flow).points[0][1] - pathFor(b.flow).points[0][1]
        || pathFor(a.flow).points.at(-1)[1] - pathFor(b.flow).points.at(-1)[1]
        || a.flow.from.localeCompare(b.flow.from) || a.flow.to.localeCompare(b.flow.to)
        || (a.flow.id ?? '').localeCompare(b.flow.id ?? '')
        || (a.flow.label ?? '').localeCompare(b.flow.label ?? '')
        || (a.flow.classification ?? '').localeCompare(b.flow.classification ?? ''));
      for (const { flow, leftBorder, rightBorder } of movableChannels) {
        const rail = pathFor(flow).points.slice(1, 3);
        const [[railX, y1], [, y2]] = rail;
        const halfStroke = flowStrokeWidth(flow) / 2;
        const occupiedRails = routable.filter(other => other !== flow).flatMap(other => (
          segmentsOf(pathFor(other).points).filter(({ start, end }) => (
            start[0] === end[0] && start[1] !== end[1] && start[0] >= leftBorder && start[0] <= rightBorder
          )).map(({ start, end }) => ({
            relation: other,
            points: [start, end],
            clearance: halfStroke + flowStrokeWidth(other) / 2 + 2,
            overlap: Math.min(Math.max(y1, y2), Math.max(start[1], end[1]))
              - Math.max(Math.min(y1, y2), Math.min(start[1], end[1])),
          }))
        )).filter(other => other.overlap > 0);
        const overlaps = occupiedRails.some(other => (
          (other.overlap >= 8 && Math.abs(railX - other.points[0][0]) < other.clearance)
          || collectAmbiguousCorridors({ routedRelations: [{ relation: flow, points: rail }, other] }).length
        ));
        if (!overlaps) continue;
        const labelIndex = resolvedLabelRects.findIndex(rect => rect.relation === flow);
        const borderClearance = halfStroke + 4;
        const railBounds = [leftBorder + borderClearance, rightBorder - borderClearance];
        const candidates = compactCorridors(flow, compositionFrames, { railBounds, occupiedRails })
          .sort((a, b) => Math.abs(b[1][0] - railX) - Math.abs(a[1][0] - railX));
        for (const points of candidates) {
          if (points.length !== 4 || points[1][0] !== points[2][0]
            || routable.some(other => other !== flow && intersectionCount(points, pathFor(other).points))
            || resolvedLabelRects.some(rect => rect.relation !== flow && masksLabel(points, rect))) continue;
          if (labelIndex >= 0) {
            const [lx, ly] = labelPoint(flow, points);
            const rect = resolvedLabelRects[labelIndex];
            const placementBottom = viewBox[1] - layout.stageBottomPad;
            const labelFits = candidate => candidate.x >= 0 && candidate.y >= 0
              && candidate.x + candidate.width <= viewBox[0] && candidate.y + candidate.height <= placementBottom
              && ![...nodes.values(), ...titles].some(obstacle => rectsOverlap(candidate, obstacle, 2))
              && !resolvedLabelRects.some((other, index) => index !== labelIndex && rectsOverlap(candidate, other, 2))
              && !routable.some(other => other !== flow && masksLabel(pathFor(other).points, candidate))
              && nearOwnRoute(candidate, points) && !extraLabelLineMasksRoute(candidate, points);
            let candidate = { ...rect, x: lx - rect.width / 2, y: ly - 11, lx, ly };
            if (!labelFits(candidate)) {
              // Moving the rail may leave the default label on its neighbour.
              // Keep a clear existing plate or search near the moved route.
              if (labelFits(rect)) candidate = rect;
              else {
                const [placed] = placeAutomaticLabels({ labels: [{ ...candidate, ly: ly - 1 }],
                  routes: [{ relationIndex: rect.relationIndex, points }], components: [...nodes.values()], titles,
                  viewBox, placementBottom, maxOwnRouteDistance: MAX_OWN_ROUTE_DISTANCE,
                  requiresPlacement: placed => !labelFits(placed), allowsPlacement: labelFits });
                candidate = { ...placed, ly: placed.ly + 1 };
                if (!labelFits(candidate)) continue;
              }
            }
            resolvedLabelRects[labelIndex] = candidate;
            resolvedLabelPoints.set(flow, [candidate.lx, candidate.ly]);
          }
          pathCache.set(flow, { points, d: polylinePath(points) });
          break;
        }
      }
    }

    // Only after routes settle, try two complete rows for an unresolved wide
    // label. Keep the plate immediately beside its own arrow, with every other
    // route and label fixed; an empty island above a node is not a useful slot.
    if (automaticShowcase && !probe) {
      const wrapped = wrapBlockedFlowLabels({ labels: resolvedLabelRects,
        routes: routable.map(flow => ({ relationIndex: asArray(dataflow.flows).indexOf(flow), points: pathFor(flow).points })),
        components: [...nodes.values()], titles: compositionFrames.map(frame => ({ ...frame, height: layout.stageH })),
        viewBox, placementBottom: viewBox[1] - layout.stageBottomPad });
      for (const [index, rect] of wrapped.entries()) {
        if (rect === resolvedLabelRects[index]) continue;
        resolvedLabelRects[index] = rect;
        resolvedLabelPoints.set(rect.relation, [rect.lx, rect.ly]);
      }
    }

    // A shared placement search may retain an unpinned original plate when none
    // of its candidates fit the compact width. Include every final rendered plate
    // without moving nodes, routes or labels; an authored canvas remains fixed.
    fitAutomaticWidthToLabels(resolvedLabelRects);
    // A bounded label move may also extend below the initial route footprint.
    if (automaticShowcase) {
      viewBox[1] = heightForLabels(resolvedLabelRects);
      for (const frame of compositionFrames) frame.height = viewBox[1] - layout.stageY - layout.stageBottomPad;
    }

    // Resolve a remaining label and its occupied corridors as one proposal.
    // Earlier valid placements and authored geometry remain authoritative.
    if (automaticShowcase && !probe) {
      const proposal = repairLabelRoutes({ labels: resolvedLabelRects,
        routes: routable.map(flow => ({ relation: flow, relationIndex: dataflow.flows.indexOf(flow), points: pathFor(flow).points })),
        nodes: [...nodes.values()], titles: compositionFrames.map(frame => ({ ...frame, height: layout.stageH })),
        frames: compositionFrames, viewBox, placementBottom: viewBox[1] - layout.stageBottomPad,
        sideFor: flowSides });
      if (proposal.labels !== resolvedLabelRects) {
        for (const route of proposal.routes) pathCache.set(route.relation, { points: route.points, d: polylinePath(route.points) });
        for (const [index, rect] of proposal.labels.entries()) {
          resolvedLabelRects[index] = rect;
          resolvedLabelPoints.set(rect.relation, [rect.lx, rect.ly]);
        }
        viewBox[1] = heightForLabels(resolvedLabelRects);
        for (const frame of compositionFrames) frame.height = viewBox[1] - layout.stageY - layout.stageBottomPad;
      }
    }

    if (automaticShowcase && !probe) {
      const callout = callOutBlockedFlow(resolvedLabelRects,
        routable.map(relation => ({ relation, points: pathFor(relation).points })),
        [...nodes.values(), ...compositionFrames.map(frame => ({ ...frame, height: layout.stageH }))],
        viewBox, viewBox[1] - layout.stageBottomPad);
      if (callout) {
        resolvedLabelRects[resolvedLabelRects.findIndex(r => r.relation === callout.relation)] = callout;
        resolvedLabelPoints.set(callout.relation, [callout.lx, callout.ly]);
      }
    }

    if (automaticShowcase) {
      for (const [index, left] of routable.entries()) for (const right of routable.slice(index + 1)) {
        if (!related(left, right) && supportsAutomaticCrossover(left) && supportsAutomaticCrossover(right) && crosses(left, right)) {
          resolvedCrossoverFlows.add(left); resolvedCrossoverFlows.add(right);
        }
      }
    }
  return { labelPoint, extraLabelLineMasksRoute, resolvedLabelPoints, resolvedLabelRects, compositionFrames };
}
