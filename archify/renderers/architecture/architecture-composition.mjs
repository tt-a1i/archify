import { CONNECTOR_CORNER_CLAMP, CONNECTOR_CORNER_RADIUS } from '../shared/connector-style.mjs';
import {
  arrowClassMap, segmentRectClearanceWithin, labelPoint, polylineSegments,
  rectsOverlap, collectLabelRouteClearance, frameBorderSegments, routeBudgetMetrics,
} from '../shared/geometry.mjs';
import {
  routeStrokeWidth, connectionLabelBoxAt, routeLabelDistance, hasAuthoredLabelPlacement,
  parallelFrameRunLength, closeReciprocalLanes, READABLE_PORT_GAP, MIN_PARALLEL_DEPARTURE,
  parallelRunMeasures, READABLE_FRAME_GAP,
} from './routing.mjs';
import { fixedArrowheadScales, arrowheadTriangle, chevronArrowhead, maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { changeMarkerDefinitions, changeMarkerFor, changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';
import { placeAutomaticLabels } from '../shared/automatic-labels.mjs';
import { legendFootprint, relationshipLegendObstacles, measureLegend } from '../shared/legend.mjs';
import {
  prepareCrossingPath, drawnPathRectClearance, drawnPathViolatesClearance,
  hasNewPinnedLabelCompetitor, countRoundedRectCrossings,
} from '../shared/route-crossings.mjs';
import { cachedCrossingPath, cachedRoundedPathSegments } from '../shared/route-shape-cache.mjs';
import { NODE_CARD_RADIUS } from '../shared/node-card.mjs';
import { indexSegments } from '../shared/spatial-grid.mjs';
import { measuredCrossingPairs, routeSpanMeasures, compositionImbalance } from './automatic-placement-candidates.mjs';
import { junctionBends } from './junction-placement.mjs';
import { resolveNodeDrilldowns } from '../shared/svg-semantics.mjs';
import {
  MIN_PROJECTED_NODE_TEXT_PX, declaredWideReadabilityBudget, projectedNodeTextPx,
} from '../shared/desktop-readability.mjs';
import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import { balancedLines } from '../shared/wrapped-lines.mjs';
import { cardTextWidth, minimumNodeTextWidth, nodeLabelLayout } from '../shared/text-fit.mjs';
import { layout, rectContains, forRouting } from './architecture-boundaries.mjs';
import { OUTLINE_RUN_GAP, OUTLINE_RUN_LENGTH, parallelOutlineRuns } from './routing-geometry.mjs';

export const componentTextFit = {
  titleCornerClearance: 40,
  drilldownInset: 19,
  sublabelScalable: 10.5,
  sublabelPreferred: 9,
  sublabelMinimum: 6,
  tagPreferred: 7,
  tagMinimum: 6,
};

// Keep the extra punctuation local to edge labels. Component text also
// determines automatic card widths and can change the entire layout.
const scalableCharacters = String.raw` -~·←↑→↓、。！？：；「」，“”\p{Unified_Ideograph}\u3041-\u3096\u30A1-\u30FA\uAC00-\uD7A3`;
export const scalableComponentText = new RegExp(`^[${scalableCharacters}]+$`, 'u');
const scalableConnectionText = new RegExp(
  `^[${scalableCharacters}\\p{P}\\u3000-\\u303F\\uFF01-\\uFF60\\uFFE0-\\uFFE6]+$`, 'u',
);

export const readerMinimumTextPx = 7.5;

export function hasAutomaticRouteGeometry(connection) {
  return !Array.isArray(connection?.via)
    && (!connection?.route || connection.route === 'auto')
    && connection?.channelX === undefined
    && connection?.channelY === undefined;
}

export function routeMarkerScale(points, stroke) {
  // Keep the standard markers and their short approaches unchanged.
  const maxScale = 2.4;
  if (stroke <= maxScale || points.length < 2) return stroke;
  const tip = points.at(-1);
  const previous = distinctNeighbor(points, 'end');
  const lastLeg = Math.hypot(tip[0] - previous[0], tip[1] - previous[1]);
  // Preserve the marker's aspect ratio. Reserve 60% of the drawn approach
  // for the shaft and limit the full triangle to 24 × 16.8 SVG units.
  if (!lastLeg || lastLeg - 8 >= 25 * maxScale) return maxScale;
  const last = cachedRoundedPathSegments(points, CONNECTOR_CORNER_RADIUS, CONNECTOR_CORNER_CLAMP).findLast(({ start, end }) =>
    start[0] !== end[0] || start[1] !== end[1]);
  return Math.min(maxScale, Math.hypot(last.end[0] - last.start[0], last.end[1] - last.start[1]) / 25);
}

export function endpointLabelZones({ relation, points }) {
  const stroke = routeStrokeWidth(relation);
  function zone(tip, next, along, across, overhang = 0) {
    const distance = Math.hypot(next[0] - tip[0], next[1] - tip[1]);
    if (!distance) return null;
    const [ux, uy] = next.map((value, axis) => (value - tip[axis]) / distance);
    const x = tip[0] + ux * along;
    const y = tip[1] + uy * along;
    const dx = Math.abs(uy) * across;
    const dy = Math.abs(ux) * across;
    const sx = tip[0] - ux * overhang;
    const sy = tip[1] - uy * overhang;
    return { x: Math.min(sx, x) - dx, y: Math.min(sy, y) - dy,
      width: Math.abs(x - sx) + 2 * dx, height: Math.abs(y - sy) + 2 * dy };
  }
  // Reserve the full stroke-scaled approach, even when the rendered marker
  // is smaller. Keep the routing and label clearances independent of the cap.
  const first = distinctNeighbor(points, 'start');
  return [
    zone(points[0], first, Math.min(8, Math.hypot(first[0] - points[0][0], first[1] - points[0][1])), stroke),
    zone(points.at(-1), distinctNeighbor(points, 'end'), 9 * stroke, 3.5 * stroke, stroke),
  ].filter(Boolean);
}

// SVG orients a marker from the last nonzero segment, so skip authored
// waypoints that repeat an endpoint.
function distinctNeighbor(points, end) {
  const tip = end === 'start' ? points[0] : points.at(-1);
  const ordered = end === 'start' ? points.slice(1) : points.slice(0, -1).reverse();
  return ordered.find(([x, y]) => x !== tip[0] || y !== tip[1]) || tip;
}

export function labelShaftSlots(points, label, transverseAxis) {
  return points.slice(1).flatMap((end, index) => {
    const start = points[index];
    const axis = start[1] === end[1] ? 0 : 1;
    if (start[1 - axis] !== end[1 - axis]) return [];
    if (transverseAxis !== undefined && axis !== transverseAxis) return [];
    const low = Math.min(start[axis], end[axis]);
    const high = Math.max(start[axis], end[axis]);
    const size = axis === 0 ? label.width : label.height;
    return high - low >= size + 16 ? [{ start, end, axis, low, high }] : [];
  });
}

export function labelFitsShaft(rect, slot) {
  const [edge, size] = slot.axis === 0 ? [rect.x, rect.width] : [rect.y, rect.height];
  const reach = rect.height * 2;
  return edge >= slot.low && edge + size <= slot.high
    && segmentRectClearanceWithin(slot, rect, reach) <= reach;
}

export function roundedRoutePaths(routes) {
  return new Map(routes.map(({ relationIndex, points }) =>
    [relationIndex, cachedCrossingPath(points, CONNECTOR_CORNER_RADIUS, CONNECTOR_CORNER_CLAMP)]));
}

export function* architectureOutlineRuns({ boxes, titles, routes }, paths = roundedRoutePaths(routes)) {
  if (!routes.length) return;
  const outlines = indexSegments([
    ...[...boxes.values()].flatMap(box => frameBorderSegments({ ...box, radius: NODE_CARD_RADIUS })
      .map(side => ({ ...side, owner: { componentId: box.id } }))),
    ...forRouting(titles.boundaries).flatMap(frame => frameBorderSegments(frame)
      .map(side => ({ ...side, owner: { frameLabel: frame.label, frameKind: frame.kind, frameIndex: frame.authoredIndex } }))),
  ]);
  for (const route of routes) {
    const { relation, relationIndex, points } = route;
    for (const { peer, separation, overlap, segmentIndex, departure, arrival } of
      parallelOutlineRuns(paths.get(relationIndex), points, outlines, OUTLINE_RUN_GAP, OUTLINE_RUN_LENGTH)) {
      const { owner, side } = peer;
      if (owner.componentId) {
        if ((departure && owner.componentId === relation.from) || (arrival && owner.componentId === relation.to)) continue;
        // Only the outside of each card edge is visible.
        if ((side === 'top' || side === 'left') !== (separation < 0)) continue;
      }
      yield { route, ...owner, side, segmentIndex, distancePx: Math.abs(separation), overlapLengthPx: overlap };
    }
  }
}

export function labelProblems({ routes, labels, titles, viewBox, boxes, protectedEndpoints, arrowheads }, ownershipMargin = 0,
  drawn, pinnedOwnershipTieTolerance) {
  const ownershipGapTolerance = 0.0001;
  const problems = new Map();
  // Use the same measurements as the composition gate. Compare distances
  // per label and relationship so an existing defect cannot mask a new one.
  for (const hit of collectLabelRouteClearance({ labels, routedRelations: routes, threshold: 4 })) {
    problems.set(`clearance/${hit.labelRelationIndex}/${hit.otherRelationIndex}`, 4 - hit.clearance);
  }
  const byIndex = new Map(routes.map(route => [route.relationIndex, route]));
  const canvas = { x: 0, y: 0, width: viewBox[0], height: viewBox[1] };
  for (const [index, label] of labels.entries()) {
    const { relationIndex } = label;
    if (protectedEndpoints.get(relationIndex)?.some(zone => rectsOverlap(label, zone))) {
      problems.set(`endpoint/${relationIndex}`, 1);
    }
    for (const { marker, relationIndex: otherIndex } of arrowheads) {
      if (maskCoversArrowhead(label, marker)) problems.set(`marker/${relationIndex}/${otherIndex}`, 1);
    }
    const owner = byIndex.get(relationIndex);
    const own = routeLabelDistance(owner.points, label, Infinity);
    const pinned = hasAuthoredLabelPlacement(label.relation);
    const margin = pinned ? 0 : ownershipMargin;
    const required = own + margin;
    const drawnRequired = drawn && drawnPathRectClearance(drawn.get(relationIndex), label) + margin;
    const tieTolerance = pinned ? pinnedOwnershipTieTolerance : undefined;
    const competes = (gap, requiredGap) => tieTolerance === undefined
      ? gap + ownershipGapTolerance < requiredGap : gap <= requiredGap + tieTolerance;
    for (const other of routes) {
      if (other === owner) continue;
      const gap = routeLabelDistance(other.points, label, required + (tieTolerance ?? 0));
      if (competes(gap, required)) problems.set(`ownership/${relationIndex}/${other.relationIndex}`, Math.max(0, required - gap));
      if (!drawn) continue;
      const drawnGap = drawnPathRectClearance(drawn.get(other.relationIndex), label, drawnRequired + (tieTolerance ?? 0));
      if (competes(drawnGap, drawnRequired)) {
        problems.set(`drawn-ownership/${relationIndex}/${other.relationIndex}`, Math.max(0, drawnRequired - drawnGap));
      }
    }
    for (const box of boxes.values()) {
      if (rectsOverlap(label, box, -2)) problems.set(`component/${relationIndex}/${box.id}`, 1);
    }
    for (const [frameIndex, { title }] of titles.boundaries.entries()) {
      if (rectsOverlap(label, title)) problems.set(`title/${relationIndex}/${frameIndex}`, 1);
    }
    for (const other of labels.slice(index + 1)) {
      if (rectsOverlap(label, other)) problems.set(`label/${relationIndex}/${other.relationIndex}`, 1);
    }
    if (!rectContains(canvas, label)) problems.set(`canvas/${relationIndex}`, 1);
  }
  return problems;
}

export function preservesLabels(before, after) {
  const labelSeverityTolerance = 0.0001;
  return [...after].every(([pair, severity]) => severity <= (before.get(pair) ?? 0) + labelSeverityTolerance);
}

export function frameEnclosures(boxes, boundaries) {
  return boundaries.flatMap(frame => [...boxes.values()].filter(box => !frame.wraps.includes(box.id) && rectContains(frame, box))
    .map(box => ({ frame, box })));
}

// A placement can expand a frame across a card without enclosing it.
// Nested and partially shared scopes may overlap each other by design.
export function frameConflicts(boxes, frames) {
  for (const [index, frame] of frames.entries()) {
    const members = new Set(frame.wraps);
    for (const box of boxes.values()) {
      if (!members.has(box.id) && rectsOverlap(frame, box)) return true;
    }
    for (let i = 0; i < index; i++) {
      const other = frames[i];
      if (rectsOverlap(frame, other) && !other.wraps.some(id => members.has(id))) return true;
    }
  }
  return false;
}

export function spacingDebt({ routes, boxes, titles }) {
  const ports = new Map();
  const directed = new Map();
  const borders = forRouting(titles.boundaries).flatMap(frameBorderSegments);
  let portDebt = 0;
  let borderDebt = 0;
  for (const { relation, points } of routes) {
    borderDebt += parallelFrameRunLength(points, borders);
    if (relation.from !== relation.to) {
      const key = JSON.stringify([relation.from, relation.to]);
      for (const other of directed.get(JSON.stringify([relation.to, relation.from])) || []) {
        for (const { separation } of closeReciprocalLanes(points, other)) {
          portDebt += READABLE_PORT_GAP - Math.abs(separation);
        }
      }
      if (!directed.has(key)) directed.set(key, []);
      directed.get(key).push(points);
    }
    for (const [id, tip, adjacent, arrival] of [
      [relation.from, points[0], points[1], false], [relation.to, points.at(-1), points.at(-2), true],
    ]) {
      const box = boxes.get(id);
      const axis = tip[0] === adjacent[0] ? 0 : 1;
      const face = [id, axis, tip[1 - axis] < (axis ? box.cx : box.cy)].join('/');
      const peers = ports.get(face) || [];
      const stub = Math.abs(tip[1 - axis] - adjacent[1 - axis]);
      for (const peer of peers) {
        const reciprocal = peer.relation.from === relation.to && peer.relation.to === relation.from;
        const longDepartures = !arrival && !peer.arrival && Math.min(stub, peer.stub) >= MIN_PARALLEL_DEPARTURE;
        if ((arrival && peer.arrival) || reciprocal || longDepartures) {
          portDebt += Math.max(0, READABLE_PORT_GAP - Math.abs(tip[axis] - peer.value));
        }
      }
      peers.push({ value: tip[axis], stub, arrival, relation });
      ports.set(face, peers);
    }
  }
  return { portDebt, borderDebt };
}

export function corridorMeasures({ routes, titles }) {
  const borders = forRouting(titles.boundaries).flatMap(frameBorderSegments);
  return { ...parallelRunMeasures(routes),
    border: routes.reduce((total, { points }) => total + parallelFrameRunLength(points, borders, READABLE_FRAME_GAP), 0) };
}

export function placementOrigin(boxes, boundaries = []) {
  let x = Infinity;
  let y = Infinity;
  for (const rects of [boxes.values(), boundaries]) {
    for (const rect of rects) {
      x = Math.min(x, rect.x);
      y = Math.min(y, rect.y);
    }
  }
  return [x, y];
}

export function refitBoxesToMargin(boxes, boundaries, {
  margin = [layout.margin, layout.margin], axes = [0, 1], minimumShift = -Infinity, maximumShift = Infinity,
} = {}) {
  const [dx, dy] = placementOrigin(boxes, boundaries).map((start, axis) => {
    const shift = start - margin[axis];
    return axes.includes(axis) && shift >= minimumShift && shift <= maximumShift ? shift : 0;
  });
  return dx || dy ? new Map([...boxes].map(([id, box]) => [id, {
    ...box, x: box.x - dx, y: box.y - dy, cx: box.cx - dx, cy: box.cy - dy,
  }])) : boxes;
}

export const sceneBudget = routes => routeBudgetMetrics({ routedRelations: routes });

export function measureCandidateScene(scene, crossings = measuredCrossingPairs(scene.routes)) {
  return { crossings, budget: sceneBudget(scene.routes),
    spans: routeSpanMeasures(scene.routes, scene.boxes, scene.viewBox),
    ...junctionBends(scene), area: scene.viewBox[0] * scene.viewBox[1],
    imbalance: compositionImbalance(scene) };
}

export function frameOutline(frame) {
  const edges = frameBorderSegments(frame);
  const segments = edges.flatMap((edge, index) => {
    const next = edges[(index + 1) % edges.length];
    const control = edge.side === 'top' || edge.side === 'bottom'
      ? [next.start[0], edge.end[1]] : [edge.end[0], next.start[1]];
    return [edge, { start: edge.end, end: next.start, control }];
  });
  return prepareCrossingPath(segments);
}

export function addsFrameCrossings(before, after, beforePaths, afterPaths) {
  const previousFrames = new Map(forRouting(before.titles.boundaries).map(frame => [frame.authoredIndex, frame]));
  for (const frame of forRouting(after.titles.boundaries)) {
    const previous = previousFrames.get(frame.authoredIndex);
    for (const { relationIndex } of after.routes) {
      const hits = countRoundedRectCrossings(afterPaths.get(relationIndex), frame);
      if (hits && (!previous || hits > countRoundedRectCrossings(beforePaths.get(relationIndex), previous))) return true;
    }
  }
  return false;
}

export function addsCrossings(before, after) {
  return after.some(([a, b, count = 1]) =>
    !before.some(([x, y, previousCount = 1]) => a === x && b === y && count <= previousCount));
}

export function minimumArchitectureSourceTextPx({ boxes, labels, titles }) {
  let minimumFont = Infinity;
  for (const box of boxes.values()) {
    const { rows } = componentTextRows(box, resolveNodeDrilldowns(box));
    minimumFont = Math.min(minimumFont, rows.title.font, rows.sublabel?.font ?? Infinity);
  }
  for (const label of labels) minimumFont = Math.min(minimumFont, connectionLabelTextFit(label.relation, label.width, label.parts, label.leading).fontSize);
  for (const { title } of titles.boundaries) minimumFont = Math.min(minimumFont, title.fontSize);
  return minimumFont;
}

function projectedArchitectureTextPx(scene, requestedMinimumTextPx) {
  const [width, height] = scene.viewBox;
  const minimumFont = minimumArchitectureSourceTextPx(scene);
  const declared = declaredWideReadabilityBudget({
    viewBoxWidth: width, viewBoxHeight: height, minimumSourceTextPx: minimumFont, requestedMinimumTextPx,
  });
  return declared?.projectedMinimumTextPx ?? projectedNodeTextPx(minimumFont, width);
}

export function meetsDesktopTextFloor(scene, requestedMinimumTextPx = readerMinimumTextPx, baselineScene) {
  const projected = projectedArchitectureTextPx(scene, requestedMinimumTextPx);
  if (projected >= MIN_PROJECTED_NODE_TEXT_PX) return true;
  if (!baselineScene) return false;
  return projected + 1e-9 >= projectedArchitectureTextPx(baselineScene, requestedMinimumTextPx);
}

export function exceedsRouteBudget(before, after) {
  return after.routesOverSuggestedBends > before.routesOverSuggestedBends
    || after.routesOverSuggestedStretch > before.routesOverSuggestedStretch;
}

export function betterScore(next, previous) {
  const index = next.findIndex((value, i) => value !== previous[i]);
  return index !== -1 && next[index] < previous[index];
}

export function pinnedLabelsPreserved(before, after, { preserveOwnership = false } = {}) {
  const pinnedClearanceTolerance = 0.0001;
  const nextLabels = new Map(after.labels.map(label => [label.relation, label]));
  const paths = scene => new Map(scene.routes.map(({ relation, points }) =>
    [relation, cachedCrossingPath(points, CONNECTOR_CORNER_RADIUS, CONNECTOR_CORNER_CLAMP)]));
  const oldPaths = paths(before);
  const newPaths = paths(after);
  return before.labels.every(label => {
    if (label.relation.labelAt === undefined) return true;
    const next = nextLabels.get(label.relation);
    if (!next || JSON.stringify([next.lx, next.ly]) !== JSON.stringify([label.lx, label.ly])) return false;
    const own = drawnPathRectClearance(oldPaths.get(label.relation), label);
    if (own <= 20 || preserveOwnership) {
      const nextOwn = drawnPathRectClearance(newPaths.get(label.relation), next);
      if (own <= 20 && nextOwn > own + pinnedClearanceTolerance) return false;
      if (preserveOwnership) {
        const halfStroke = paintedRouteStrokeWidth(label.relation, routeStrokeWidth(label.relation)) / 2;
        if ((own >= halfStroke && nextOwn < halfStroke) || hasNewPinnedLabelCompetitor(label.relation,
          { paths: oldPaths, rect: label, distance: own },
          { paths: newPaths, rect: next, distance: nextOwn })) return false;
      }
    }
    for (const [relation, path] of oldPaths) {
      if (relation === label.relation) continue;
      const gap = drawnPathRectClearance(path, label, own);
      if (gap < own && drawnPathRectClearance(newPaths.get(relation), next, gap + pinnedClearanceTolerance) + pinnedClearanceTolerance < gap) return false;
    }
    return true;
  });
}

export function connectionLabelTextFit(conn, width, parts, leading, { spacious = false } = {}) {
  if (parts) return { fontSize: leading ? (spacious && parts.length === 1 ? 11.5 : 11) : 8, fit: '' };
  const label = conn.label;
  const mono = /^[!-~·]+(?: [!-~·]+)*$/u.test(label);
  const availableWidth = width - (spacious ? 8 : 4) - changeEdgeLabelExtraWidth(conn);
  const preferredSize = spacious ? 11.5 : 10;
  // Fit the bundled monospace glyphs to the existing mask. Keep CJK glyphs at
  // their natural proportions and leave other fallback text at its old size.
  let fontSize = mono ? preferredSize : 8;
  if (!mono && scalableConnectionText.test(label)) {
    // East Asian fallback glyphs typically use a full em. Leave extra room
    // for platform font differences and round the fitted size down.
    const lastLatin1CodePoint = 0xff;
    const widthInEms = [...label].reduce((sum, glyph) => sum + (glyph.codePointAt(0) <= lastLatin1CodePoint ? 0.6 : 1.1), 0);
    fontSize = Math.max(spacious ? 10.5 : 8, Math.min(preferredSize, Math.floor(10 * availableWidth / widthInEms) / 10));
  }
  const fit = mono && minimumNodeTextWidth(label, preferredSize) > availableWidth
    ? ` textLength="${availableWidth}" lengthAdjust="spacingAndGlyphs"`
    : '';
  return { fontSize, fit };
}

export function componentTextRows(c, drilldowns) {
  if (c.channelRows) return c.channelRows;
  const spaciousTile = Boolean(c.spaciousCard);
  const sublabelPreferred = spaciousTile
    ? (scalableComponentText.test(c.sublabel ?? '') ? 11.5 : componentTextFit.sublabelPreferred)
    : (scalableComponentText.test(c.sublabel ?? '')
      ? componentTextFit.sublabelScalable : componentTextFit.sublabelPreferred);
  const fonts = {
    ...componentTextFit,
    labelPreferred: scalableComponentText.test(c.label) ? 14 : 11,
    labelMinimum: 8,
    sublabelPreferred,
    tagPreferred: c.height >= 56 ? 10 : componentTextFit.tagPreferred,
  };
  let layout = nodeLabelLayout(c, fonts, { drilldowns, spaciousTile });
  // Reclaim space from the decorative tile before compressing a fixed title.
  if (layout.rows.title.length && c.icon !== 'none') {
    const need = cardTextWidth(c.label, fonts.labelMinimum);
    const maxTileScale = Math.max(0.4, (c.width - layout.topInset - need - 2) / 46);
    layout = nodeLabelLayout(c, fonts, { drilldowns, maxTileScale, spaciousTile });
  }
  const { rows, sigil, lines } = layout;
  if (lines === 3 && rows.tag.font >= 10) rows.tag.y += 1;
  // On spacious cards, wrap an unusually long subtitle inside the right text
  // column while keeping the 36px icon tile vertically centered on the left.
  if (spaciousTile && !sigil.titleAnchor && c.height >= 72) {
    const details = [rows.sublabel, rows.tag].filter(Boolean);
    if (details.length) {
      const row = details.reduce((a, b) => a.preferredWidth / a.limit > b.preferredWidth / b.limit ? a : b);
      if (row.preferredWidth > row.limit && row.preferredWidth <= 2 * row.limit) {
        const font = row === rows.tag ? fonts.tagPreferred : sublabelPreferred;
        const parts = balancedLines(row.text, row.limit, font);
        if (parts.length === 2 && Math.max(...parts.map(part => cardTextWidth(part, font))) <= row.limit) {
          const leading = Math.ceil(font * 1.2);
          const shift = Math.min(leading / 2, rows.title.y - Math.min(18, c.height / 2 - 16));
          rows.title.y -= shift;
          if (row === rows.tag && rows.sublabel) rows.sublabel.y -= shift;
          if (row === rows.sublabel && rows.tag) rows.tag.y += shift;
          Object.assign(row, { parts, leading, font, advance: Math.max(...parts.map(part => cardTextWidth(part, font))), length: null });
        }
      }
    }
    return layout;
  }
  // Spend the extra baseline on the row that would otherwise shrink most.
  // Keep both lines clear of the title tile and inside the authored card.
  if (!sigil.titleAnchor || c.height < (lines === 3 ? 60 : 52)) return layout;
  const details = [rows.sublabel, rows.tag].filter(Boolean);
  const row = details.reduce((a, b) => a.preferredWidth / a.limit > b.preferredWidth / b.limit ? a : b);
  if (row.preferredWidth <= row.limit || row.preferredWidth > 2 * row.limit) return layout;
  const font = row === rows.tag ? fonts.tagPreferred : sublabelPreferred;
  const parts = balancedLines(row.text, row.limit, font);
  if (parts.length !== 2) return layout;
  const advance = Math.max(...parts.map(part => cardTextWidth(part, font)));
  if (advance > row.limit) return layout;

  const leading = Math.ceil(font * 1.2);
  // Leave at least 3px above the title badge where the height permits.
  const shift = Math.min(leading / 2, rows.title.y - Math.min(16, c.height / 2 - 16));
  rows.title.y -= shift;
  sigil.y -= shift;
  if (row === rows.tag && rows.sublabel) rows.sublabel.y -= shift;
  if (row === rows.sublabel && rows.tag) rows.tag.y += shift;
  Object.assign(row, { parts, leading, font, advance, length: null });
  return layout;
}

export function createArchitectureComposition({
  changeReview, qualityProfile, connections, plan, arch, whollyInferred, auto, adaptiveGrid = false,
  automaticLabelOwnershipMargin, architectureLegendEntries, boundaryLayout,
}) {
  const { boundsFor, resolveBoundaryTitles, autoViewBoxFor } = boundaryLayout;

  let fixedConnectionMarkerScales;

  function routeArrowheads(routes, useRenderedScale = false, markerFor = arrowheadTriangle) {
    if (useRenderedScale) fixedConnectionMarkerScales ??= fixedArrowheadScales(changeMarkerDefinitions(changeReview));
    return routes.map(({ relation, relationIndex, points }) => {
      const stroke = routeStrokeWidth(relation);
      let scale = stroke;
      if (useRenderedScale) {
        scale = routeMarkerScale(points, stroke);
        if (scale === stroke && fixedConnectionMarkerScales.size) {
          const [, fallback] = arrowClassMap[relation.variant || 'default'] || arrowClassMap.default;
          scale = fixedConnectionMarkerScales.get(changeMarkerFor(relation, fallback, changeReview)) ?? stroke;
        }
      }
      return {
        relationIndex, marker: markerFor(points.at(-1), distinctNeighbor(points, 'end'), scale),
      };
    });
  }

  function facingGapLabelPlacement(routes, labels, boxes) {
    if (qualityProfile !== 'showcase') return undefined;
    const sideSlots = new Map();
    const labelsByIndex = new Map(labels.map(label => [label.relationIndex, label]));
    for (const { relation, relationIndex, points } of routes) {
      const label = labelsByIndex.get(relationIndex);
      if (!label || !hasAutomaticRouteGeometry(relation)) continue;
      const from = boxes.get(relation.from);
      const to = boxes.get(relation.to);
      const [start, next] = points;
      const end = points.at(-1);
      const previous = points.at(-2);
      const axis = start[1] === next[1] ? 0 : 1;
      const across = 1 - axis;
      if (start[axis] === next[axis] || start[across] !== next[across] || previous[across] !== end[across]
          || (next[axis] - start[axis]) * (end[axis] - previous[axis]) <= 0) continue;
      const low = Math.min(start[axis], end[axis]);
      const high = Math.max(start[axis], end[axis]);
      if ((axis === 0 ? label.width : label.height) <= high - low) continue;
      const crossLow = axis === 0 ? Math.min(from.y, to.y) : Math.min(from.x, to.x);
      const crossHigh = axis === 0 ? Math.max(from.y + from.height, to.y + to.height)
        : Math.max(from.x + from.width, to.x + to.width);
      if (!points.every(point => point[axis] >= low && point[axis] <= high
          && point[across] >= crossLow && point[across] <= crossHigh)) continue;
      sideSlots.set(relationIndex, labelShaftSlots(points, label, across));
    }
    if (!sideSlots.size) return undefined;
    // In a short gap, only a full slot beside a transverse shaft still
    // reads as a relationship label. Keep the collision when no slot fits.
    return rect => {
      const slots = sideSlots.get(rect.relationIndex);
      return !slots || slots.some(slot => labelFitsShaft(rect, slot));
    };
  }

  // Run the same title, canvas and label placement for a route proposal and
  // for the SVG. The router's provisional label reservations only prune probes.
  function resolveConnectionComposition(boxes, routeFor, measuredBoundaries = boundsFor(boxes), fixedScene) {
    // A successful label takes a slot away from its neighbors. Keep both
    // label passes and the candidate generators in the same planning order.
    const routes = plan.flatMap(({ relation, relationIndex }) => {
      if (!boxes.has(relation.from) || !boxes.has(relation.to)) return [];
      const routed = routeFor(relation);
      if (routed.points.length < 2) return [];
      return [{ relation, relationIndex, ...routed }];
    });
    const labels = routes.flatMap(({ relation, relationIndex, points, labelAt, station, labelBox }) => relation.label ? [{
      relation, relationIndex, label: relation.label,
      // A moved label box already carries its original typography.
      ...(labelBox ?? (station ? { ...station, leading: adaptiveGrid ? 15 : 16 }
        : connectionLabelBoxAt(relation, labelAt || labelPoint(relation, points), { spacious: adaptiveGrid }))),
    }] : []);
    const arrowheads = auto && !arch.meta?.viewBox ? routeArrowheads(routes) : [];
    let { titles, viewBox } = fixedScene ?? {};
    if (titles == null || viewBox == null) {
      // Include route extents too. Fitting cards and labels alone can clip an
      // explicit via route even when every browser overflow check passes.
      const geometry = [...labels, ...routes.flatMap(({ points }) => points.map(([x, y]) => ({ x, y, width: 0, height: 0 })))];
      titles ??= resolveBoundaryTitles({
        boxes,
        connectionLabels: labels,
        fixedMarkers: !whollyInferred && qualityProfile === 'showcase' && measuredBoundaries.length
          ? routeArrowheads(routes, true).map(({ marker }) => marker).filter(Boolean)
          : [],
        arrowBounds: whollyInferred ? arrowheads.flatMap(({ marker }) => marker ? [marker.bounds] : []) : [],
        titleRouteSegments: routes.flatMap(({ points }) => polylineSegments(points)),
      }, geometry, measuredBoundaries);
      viewBox ??= arch.meta?.viewBox || autoViewBoxFor(boxes, titles.boundaries, geometry);
    }
    const boundaries = titles.boundaries;
    const protectedEndpoints = new Map(whollyInferred ? routes
      .filter(({ relation }) => relation.label && hasAutomaticRouteGeometry(relation))
      .map(route => [route.relationIndex, endpointLabelZones(route)]) : []);
    const showcase = qualityProfile === 'showcase';
    const hitEndpoint = !showcase && labels.some(label => protectedEndpoints.get(label.relationIndex)
      ?.some(zone => rectsOverlap(label, zone)) || arrowheads.some(({ marker }) => maskCoversArrowhead(label, marker)));
    const placed = showcase || hitEndpoint ? placeAutomaticLabels({
      keepFallbackNearRoute: true,
      allowsPlacement: facingGapLabelPlacement(routes, labels, boxes),
      labels,
      routes,
      protectedEndpoints,
      // The wider planning envelope would push clear grid captions off their shafts.
      arrowheads: showcase && adaptiveGrid && labels.length ? routeArrowheads(routes, true, chevronArrowhead) : arrowheads,
      ownershipMargin: auto && !whollyInferred && !arch.meta?.viewBox ? automaticLabelOwnershipMargin : 0,
      onlyProtectedEndpoints: !showcase,
      components: [...boxes.values()],
      titles: boundaries.map(boundary => boundary.title),
      viewBox,
      // Resolve labels inside the fitted canvas, above its legend.
      placementBottom: architectureLegendEntries.length
        ? viewBox[1] - 48 - legendFootprint(architectureLegendEntries, { width: viewBox[0] - layout.margin * 2 }).extraHeight
        : viewBox[1],
    }) : labels;
    return { routes, labels: placed, titles, viewBox, boxes, protectedEndpoints, arrowheads };
  }

  function finishAutomaticLabels(scene, repairFixedCanvas = false, {
    canMove, preferredPositions, sideOnly = false, requiresSlot, enforceSlot = false,
  } = {}) {
    if ((!auto && !canMove) || !scene.labels.length) return scene;
    // A standard diagram with authored layout and canvas keeps its default
    // label, so a collision still reaches the placement diagnostic.
    if (sideOnly && !auto && arch.meta?.viewBox && qualityProfile === 'standard') return scene;
    const clearanceBorders = whollyInferred ? forRouting(scene.titles.boundaries).flatMap(frameBorderSegments) : [];
    const arrowheads = scene.arrowheads.length ? scene.arrowheads : routeArrowheads(scene.routes);
    const frameOutlines = repairFixedCanvas ? forRouting(scene.titles.boundaries).map(frameOutline) : [];
    const strokes = scene.routes.map(({ points, relation, relationIndex }) => {
      const path = cachedCrossingPath(points, CONNECTOR_CORNER_RADIUS, CONNECTOR_CORNER_CLAMP);
      return { path, relationIndex, corners: { ...path, segments: path.segments.filter(segment => segment.control) },
        halfWidth: routeStrokeWidth(relation) / 2 };
    });
    const strokesByIndex = repairFixedCanvas && new Map(strokes.map(stroke => [stroke.relationIndex, stroke]));
    const strokeCovers = (label, list = strokes) => list.some(({ path, corners, halfWidth, relationIndex }) =>
      drawnPathRectClearance(!sideOnly && relationIndex === label.relationIndex ? corners : path, label, halfWidth) < halfWidth);
    const strokeCoversForBand = (band, relationIndex) => {
      const nearby = strokes.filter(({ path, corners, halfWidth, relationIndex: idx }) => {
        const drawn = !sideOnly && idx === relationIndex ? corners : path;
        return drawn.segments.length > 0 && drawnPathRectClearance(drawn, band, halfWidth + 1e-6) < halfWidth + 1e-6;
      });
      return nearby.length ? label => strokeCovers(label, nearby) : () => false;
    };
    const allowsGapPlacement = facingGapLabelPlacement(scene.routes, scene.labels, scene.boxes);
    const labels = placeAutomaticLabels({
      ...scene,
      canMove, preferredPositions,
      allowsPlacement: requiresSlot
        ? rect => requiresSlot(rect) && (!allowsGapPlacement || allowsGapPlacement(rect))
        : allowsGapPlacement,
      requiresPlacement: enforceSlot ? rect => !requiresSlot(rect) : undefined,
      arrowheads,
      clearanceBorders,
      // The quadratic outline approximates the SVG's round corners within
      // the same two-pixel frame clearance used for straight borders.
      coversFrame: frameOutlines.length ? label => frameOutlines.some(path =>
        drawnPathViolatesClearance(path, label, 2)) : undefined,
      coversOwnShaft: repairFixedCanvas ? label => {
        const { path, halfWidth } = strokesByIndex.get(label.relationIndex);
        return drawnPathRectClearance(path, label, halfWidth) < halfWidth;
      } : undefined,
      ownershipMargin: automaticLabelOwnershipMargin,
      repairOwnership: true,
      searchBand: true,
      // These predicates only read the fixed scene and the current plate.
      // Keep the full callback sequence for externally supplied slot tests.
      pureBandChecks: !requiresSlot,
      preferShaftAttachment: sideOnly,
      blockedShafts: sideOnly && repairFixedCanvas && !requiresSlot ? new Map(strokes.map(({ path, relationIndex, halfWidth }) =>
        [relationIndex, path.segments.flatMap(({ box: [x, y, right, bottom], control }) =>
          halfWidth > 0 && !control && (x === right || y === bottom)
            ? [{ x, y, width: right - x, height: bottom - y }] : [])])) : undefined,
      keepFallbackNearRoute: true,
      // A wholly inferred scene can exhaust its provisional label slots.
      // Check its final masks against cards and corridors as well as ports.
      onlyProtectedEndpoints: !sideOnly && !whollyInferred,
      // A label can interrupt its own straight shaft where space is tight.
      // Keep its bends, and every part of every competing route, visible.
      coversRouteStroke: strokeCovers,
      coversRouteStrokeForBand: strokeCoversForBand,
      components: [...scene.boxes.values()],
      titles: scene.titles.boundaries.map(frame => frame.title),
      placementBottom: architectureLegendEntries.length
        ? scene.viewBox[1] - 48 - legendFootprint(architectureLegendEntries, { width: scene.viewBox[0] - layout.margin * 2 }).extraHeight
        : scene.viewBox[1],
    });
    return repairFixedCanvas || labels.some((label, index) => label !== scene.labels[index]) ? { ...scene, arrowheads, labels } : scene;
  }

  // Provisional connection labels may have occupied the only clear slot
  // when the frames were measured. Recheck against the final painted paths.
  function finishFrameTitles({ boxes, titles, routes, arrowheads, labels }) {
    if (!titles.boundaries.length) return;
    const paths = roundedRoutePaths(routes);
    const scene = {
      boxes, connectionLabels: labels, allowBottomRail: true,
      arrowBounds: arrowheads.flatMap(({ marker }) => marker ? [marker.bounds] : []),
      titleRouteSegments: routes.flatMap(({ points }) => polylineSegments(points)),
      clearsInk: rect => routes.every(({ relation, relationIndex }) => {
        const gap = routeStrokeWidth(relation) / 2 + 2;
        return drawnPathRectClearance(paths.get(relationIndex), rect, gap) >= gap;
      }),
    };
    for (const frame of titles.boundaries) {
      const others = titles.boundaries.filter(other => other !== frame).map(other => other.title);
      boundaryLayout.slideTitleOffRoutes(frame, frame.title, others, scene);
    }
  }

  function drawnLabelProblems(scene, {
    allowOwnShaftMask = false, checkDrawnOwnership = false, checkTitleStrokes = false, pinnedOwnershipTieTolerance,
  } = {}) {
    const routePaths = roundedRoutePaths(scene.routes);
    const problems = labelProblems({ ...scene, arrowheads: routeArrowheads(scene.routes) },
      automaticLabelOwnershipMargin, checkDrawnOwnership ? routePaths : undefined, pinnedOwnershipTieTolerance);
    const outlines = forRouting(scene.titles.boundaries).map(frameOutline);
    for (const { relation, relationIndex } of scene.routes) {
      const path = routePaths.get(relationIndex);
      const corners = allowOwnShaftMask && { ...path, segments: path.segments.filter(segment => segment.control) };
      const halfWidth = routeStrokeWidth(relation) / 2;
      for (const label of scene.labels) {
        const drawn = corners && label.relationIndex === relationIndex ? corners : path;
        const clearance = drawnPathRectClearance(drawn, label, halfWidth);
        if (clearance < halfWidth) problems.set(`stroke/${label.relationIndex}/${relationIndex}`, halfWidth - clearance);
      }
      if (checkTitleStrokes) {
        for (const [index, { title }] of scene.titles.boundaries.entries()) {
          const clearance = drawnPathRectClearance(path, title, halfWidth);
          if (clearance < halfWidth) problems.set(`title-stroke/${index}/${relationIndex}`, halfWidth - clearance);
        }
      }
    }
    for (const label of scene.labels) {
      for (const [index, path] of outlines.entries()) {
        const clearance = drawnPathRectClearance(path, label, 2);
        if (clearance < 2) problems.set(`frame/${label.relationIndex}/${index}`, 2 - clearance);
      }
    }
    return problems;
  }

  function architectureLegendLayout({ boxes, titles: { boundaries }, viewBox }, obstacles) {
    let contentBottom = 0;
    let inlineTitle = false;
    for (const component of boxes.values()) {
      contentBottom = Math.max(contentBottom, component.y + component.height);
      if (component.spaciousCard) inlineTitle = true;
    }
    for (const boundary of boundaries) {
      contentBottom = Math.max(contentBottom, boundary.y + boundary.height);
    }
    return {
      x: layout.margin,
      fixedViewBox: arch.meta?.viewBox,
      qualityProfile,
      baselineY: inlineTitle ? viewBox[1] - 18 : viewBox[1] - 16,
      width: viewBox[0] - layout.margin * 2,
      minTitleY: contentBottom + 8,
      obstacles,
      unfit: arch.meta?.legend === undefined ? 'hide' : 'error',
      diagramType: 'architecture',
      ...(inlineTitle ? { inlineTitle: true, locale: arch.meta.locale } : {}),
    };
  }

  function legendFits(scene, routeFor, labels = scene.labels) {
    if (!architectureLegendEntries.length) return true;
    const byRelation = new Map(labels.map(label => [label.relation, label]));
    const obstacles = relationshipLegendObstacles(connections, {
      pointsFor: conn => routeFor(conn).points,
      labelRectFor: conn => byRelation.get(conn),
    });
    return measureLegend(architectureLegendEntries, {
      ...architectureLegendLayout(scene, obstacles), unfit: 'hide',
    }) !== null;
  }

  return {
    routeArrowheads, resolveConnectionComposition, finishAutomaticLabels, finishFrameTitles, drawnLabelProblems,
    architectureLegendLayout, legendFits,
  };
}
