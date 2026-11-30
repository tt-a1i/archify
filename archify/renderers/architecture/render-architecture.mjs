import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { esc, renderDefinitions, renderSemanticSigil, textUnits } from '../shared/utils.mjs';
import { NODE_CARD_ATTR, nodeCardStyle } from '../shared/node-card-style.mjs';
import { animateAttr, focusEdgeAttrs, focusNodeAttrs, focusNodeTitle, loadDiagramWithBrandMarks, renderDiagramHtml, renderDrilldownMark, resolveNodeDrilldowns, wrapSingleChildAnchor, writeDiagram, svgAccessibleText, svgRootAttrs } from '../shared/cli.mjs';
import { componentBox, boundaryBox, connectionPath } from '../shared/layout-report.mjs';
import { duplicateDeclarationDiagnostics, recordDiagnostic, rendererFailure, throwDiagnosticProblems, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addCardBackedLabelRepair, addCardBackedSublabelRepair,
  addEndpointReferenceRepairs, addEndpointSideRepair, addReferenceBundles, addVerifiedSceneRepair,
  applyRepairChanges, canProbeSceneRepairs, endpointReferenceSearch, oneEditAway, referenceProbe,
  repeatedReferenceDiagnostics } from '../shared/reference-repair.mjs';
import { svgPathIsOrthogonal } from '../shared/svg-path-analysis.mjs';
import { legendFootprint, measureLegend, relationshipLegendObstacles, resolveLegend, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { availableNodeTextWidth, fittedNodeFontSize, minimumNodeTextWidth, nodeTextFit } from '../shared/text-fit.mjs';
import { brandLabelFitWidth, brandMetadataFor, brandTopRailProblem, renderBrandMark } from '../shared/brand-marks.mjs';
import { declaredWideReadabilityBudget, minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeEdgeLabelExtraWidth, changeFrameAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeMarkerTone, changeNodeAttrs, changeFrameBadgeWidth, centredTextBox, changeReviewFor, reviewLegendEntries, frameChangeBadgePos, isChangeMarked, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import { gridLayout, resolveComponentPos, validateGridPlacement } from './grid.mjs';
import { automaticComponentPositions, boundaryInsets, directedColumns } from './automatic-placement.mjs';
import { sharedFrameTargetPlacements } from './frame-attachment-placement.mjs';
import { denseTerminalCandidates, junctionBends, junctionCandidates } from './junction-placement.mjs';
import { frameLanePlacements } from './frame-lane-placement.mjs';
import { facingLabelSpacingCandidate, labelBesideStraightShaft, sideCardPortPreferences } from './label-spacing-placement.mjs';
import { placeCrossedLeaf, placeCrossedSinks, facingFramePlacements } from './crossed-leaf-placement.mjs';
import { blockedLinkCount, centeredFanOutCandidates, chainReflowCandidates, compactTerminalPlacement, compositionImbalance, crossingPlacementCandidates, directLinkCandidates, foldedChain, frameAttachmentCandidates, frameEnclosureCandidates, groupMoveCanPreserveRoutes, groupMovePreservesRoutes, measuredCrossingPairs, nearAlignmentCandidates, pendantSubtreeCandidates, routeSpanMeasures, sharedNeighborCandidates, sharedSinkColumnCandidates, strongestLayerOrder, terminalBranchCandidates } from './automatic-placement-candidates.mjs';
import { authoredFacePlacementCandidates, cardsHaveClearance, directedColumnCandidates, dualHubBipartiteCandidates, spineShortcutCandidates } from './automatic-placement-candidates.mjs';
import { coordinatedFrameSwapCandidates, overBudgetPerpendicularRoutes, perpendicularSideFoldCandidates } from './automatic-placement-candidates.mjs';
import {
  closeReciprocalLanes, createArchitectureRouter, connectionLabelBoxAt, hasAuthoredLabelPlacement, parallelFrameRunLength,
  pinnedLabelClearance, pinnedLabelLaneObstacles, routeLabelDistance, routeStrokeWidth,
  MIN_PARALLEL_DEPARTURE, parallelRunMeasures, READABLE_FRAME_GAP, READABLE_PORT_GAP,
} from './routing.mjs';
import { placeAutomaticLabels } from '../shared/automatic-labels.mjs';
import { arrowheadTriangle, fixedArrowheadScales, labelArrowheadMaskPairs, maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { drawnPathRectClearance, drawnPathViolatesClearance, hasNewPinnedLabelCompetitor, prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import { cleanRouteDetourProblems } from '../shared/route-quality.mjs';
import {
  asArray,
  isFinitePoint,
  rectsOverlap,
  segmentIntersectsRect,
  cleanEndpointSideProblems,
  cleanFlowProblems,
  cleanCrossingProblems,
  cleanAmbiguousCorridorProblems,
  collectArrowheadCollisions,
  routeBudgetMetrics,
  frameBorderSegments,
  normalizeRoutePoints,
  roundedPathSegments,
  polylineSegments,
  collectLabelRouteClearance,
  segmentRectClearanceWithin,
  cleanBorderRunProblems,
  cleanRouteRhythmProblems,
  cleanLabelRouteClearanceProblems,
  cleanLabelCanvasContainmentProblems,
  measureLabelObstacleFix,
  componentSeparationOptions,
  formatRect,
  polylinePath,
  routePointsValue,
  authoredStraightRouteAttrs,
  labelPoint,
  componentFill,
  componentText,
  arrowClassMap,
  edgeLabelAccent,
} from '../shared/geometry.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

const componentTextFit = {
  titleCornerClearance: 40,
  drilldownInset: 19,
  sublabelScalable: 10.5,
  sublabelPreferred: 9,
  sublabelMinimum: 6,
  tagPreferred: 7,
  tagMinimum: 6,
};

function rectContains(outer, inner) {
  const epsilon = 1e-9;
  return outer.x <= inner.x + epsilon
    && outer.y <= inner.y + epsilon
    && outer.x + outer.width + epsilon >= inner.x + inner.width
    && outer.y + outer.height + epsilon >= inner.y + inner.height;
}
const scalableComponentText = /^[ -~·←↑→↓、。！？：；「」，“”\p{Unified_Ideograph}\u3041-\u3096\u30A1-\u30FA\uAC00-\uD7A3]+$/u;
const capacityFields = new Map([
  ['architecture/component-label-overflow', 'label'],
  ['architecture/component-sublabel-overflow', 'sublabel'],
  ['architecture/component-tag-overflow', 'tag'],
  ['architecture/component-text-height', 'size'],
]);
const readerMinimumTextPx = 7.5;
const minimumConnectionDistance = 24;

const layout = {
  defaultW: 120,
  defaultH: 60,
  margin: 40,
  boundaryLabelClearance: 4,
  boundaryLabelFontPreferred: 9,
  boundaryLabelFontMinimum: 6,
  boundaryLabelMaskHeight: 16,
  boundaryLabelRailGap: 2,
  boundaryLabelFrameInset: 4,
  legendH: 28,
};

function compileArchitecture(arch, { discoverFixes = true } = {}) {
  const grid = gridLayout(arch);

  const LEGEND_CATALOG = [
    'frontend',
    'backend',
    'database',
    'cloud',
    'security',
    'messagebus',
    'external',
  ].map((kind) => ({ kind, label: i18nText(arch.meta.locale, `legend.architecture.${kind}`) }));

  function automaticComponentSize(c) {
    const hasDrilldown = resolveNodeDrilldowns(c).length > 0;
    const titleFont = scalableComponentText.test(c.label) ? 12 : 11;
    const sublabelFont = scalableComponentText.test(c.sublabel ?? '')
      ? componentTextFit.sublabelScalable : componentTextFit.sublabelPreferred;
    const titleInset = Math.max(componentTextFit.titleCornerClearance,
      layout.defaultW - brandLabelFitWidth(c, layout.defaultW));
    const width = Math.ceil(Math.max(
      layout.defaultW,
      minimumNodeTextWidth(c.label, titleFont) + titleInset + nodeTextFit.horizontalPadding,
      minimumNodeTextWidth(c.sublabel, sublabelFont) + nodeTextFit.horizontalPadding,
      minimumNodeTextWidth(c.tag, componentTextFit.tagPreferred)
        + (hasDrilldown ? 2 * componentTextFit.drilldownInset : nodeTextFit.horizontalPadding),
    ));
    // Leave space for neighboring cards and routes. Text that cannot fit at the
    // legible minimum within this width still gets the usual overflow diagnostics.
    return [Math.min(width, 256), c.sublabel && (c.tag || hasDrilldown) ? 72 : layout.defaultH];
  }

  const auto = arch.layout?.mode === 'auto';
  const qualityProfile = process.env.ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile;
  const whollyInferred = auto && !arch.meta?.viewBox && arch.components.every(component => !component.pos);
  const automaticLabelOwnershipMargin = 4;
  const requiresNestedBoundaryMembership = arch.meta?.engineering_profile === 'deployment-ownership';
  const fitInferredBoundaryNesting = auto && requiresNestedBoundaryMembership && !arch.meta?.viewBox
    && arch.components.every(c => !c.pos);
  const sizedComponents = asArray(arch.components).map(c => [
    c, c.size ?? (auto ? automaticComponentSize(c) : [layout.defaultW, layout.defaultH]),
  ]);
  const placementInput = auto ? { ...arch, components: sizedComponents.map(([c, size]) => ({ ...c, size })) } : null;
  const automaticPositions = placementInput ? automaticComponentPositions(placementInput) : null;

  // ---- Measure components from resolved coordinates ----------------------------
  function measureComponent(c, [w, h], positions = automaticPositions) {
    const [x, y] = positions ? positions.get(c.id) : resolveComponentPos(c, grid);
    return { ...c, x, y, width: w, height: h, cx: x + w / 2, cy: y + h / 2 };
  }

  const components = new Map(sizedComponents.map(([c, size]) => [c.id, measureComponent(c, size)]));
  const enforcesBoundaryTitleComposition = Boolean(arch.meta?.quality_profile);
  // Change-marked reviews also keep routes off boundary titles (and their change
  // badge) even without a quality profile; unmarked diagrams keep legacy titles.
  const changeMarkedDiagram = [...asArray(arch.components), ...asArray(arch.connections), ...asArray(arch.boundaries)]
    .some(isChangeMarked);
  const componentSteps = new Map();
  for (const [index, conn] of asArray(arch.connections).entries()) {
    if (!componentSteps.has(conn.from)) componentSteps.set(conn.from, index);
    if (!componentSteps.has(conn.to)) componentSteps.set(conn.to, index + 1);
  }
  for (const [index, c] of asArray(arch.components).entries()) {
    if (!componentSteps.has(c.id)) componentSteps.set(c.id, index);
  }

  // ---- Boundaries computed from the `wraps` id list ---------------------------
  function boundaryRect(boundary, boxes) {
    const members = asArray(boundary.wraps).map((id) => boxes.get(id)).filter(Boolean);
    if (!members.length || members.some(({ x, y, width, height }) => !isFinitePoint(x, y, width, height))) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const member of members) {
      minX = Math.min(minX, member.x);
      minY = Math.min(minY, member.y);
      maxX = Math.max(maxX, member.x + member.width);
      maxY = Math.max(maxY, member.y + member.height);
    }
    const { side: pad, top: topPad, bottom } = boundaryInsets(boundary.pad, enforcesBoundaryTitleComposition);
    return {
      ...boundary,
      x: minX - pad,
      y: minY - topPad,
      width: maxX - minX + pad * 2,
      height: maxY - minY + topPad + bottom,
      memberTop: minY,
    };
  }

  function containNestedBoundaryFrames(boundaries) {
    if (!fitInferredBoundaryNesting) return boundaries;
    const entries = boundaries.map(boundary => ({ boundary, members: new Set(boundary.wraps) }));
    const innerFirst = [...entries].sort((a, b) => a.members.size - b.members.size);
    for (const child of innerFirst) {
      for (const parent of entries) {
        if (child.members.size >= parent.members.size || rectContains(parent.boundary, child.boundary)) continue;
        if (![...child.members].every(id => parent.members.has(id))) continue;
        // The child may request more padding than its parent. Leave a visible
        // gap between the frames without moving any inferred component.
        const gap = 8;
        const outer = parent.boundary;
        const inner = child.boundary;
        const x = Math.min(outer.x, inner.x - gap);
        const y = Math.min(outer.y, inner.y - gap);
        const right = Math.max(outer.x + outer.width, inner.x + inner.width + gap);
        const bottom = Math.max(outer.y + outer.height, inner.y + inner.height + gap);
        parent.boundary = { ...outer, x, y, width: right - x, height: bottom - y };
      }
    }
    return entries.map(entry => entry.boundary);
  }

  function boundaryLabelWidth(label, fontSize) {
    return Math.max(30, textUnits(label) * fontSize * 0.6 + 10);
  }

  const changeReview = changeReviewFor({
    nodes: asArray(arch.components),
    edges: asArray(arch.connections),
    frames: asArray(arch.boundaries),
  });

  const architectureLegendEntries = [
    ...reviewLegendEntries(changeReview, resolveLegend(
      arch.meta?.legend,
      LEGEND_CATALOG,
      new Set([...components.values()].map((component) => component.type)),
    ), arch.meta?.legend, LEGEND_CATALOG.map((entry) => entry.kind)),
    ...changeLegendEntries(changeReview, arch.meta?.legend, arch.meta.locale),
  ];

  function connectionLabelBox(conn) {
    return labelBoxes.get(conn);
  }

  function autoViewBoxFor(boxes, candidateBoundaries, extraRects) {
    let maxX = 0;
    let maxY = 0;
    for (const rects of [boxes.values(), candidateBoundaries, extraRects]) {
      for (const rect of rects) {
        if (!isFinitePoint(rect.x, rect.y, rect.width, rect.height)) continue;
        maxX = Math.max(maxX, rect.x + rect.width);
        maxY = Math.max(maxY, rect.y + rect.height);
      }
    }
    let width = Math.ceil(maxX + layout.margin);
    let footprint = legendFootprint(architectureLegendEntries, {
      width: Math.max(1, width - layout.margin * 2),
    });
    if (footprint.minWidth > width - layout.margin * 2) {
      width = Math.ceil(footprint.minWidth + layout.margin * 2);
      footprint = legendFootprint(architectureLegendEntries, {
        width: width - layout.margin * 2,
      });
    }
    return [
      width,
      Math.ceil(maxY + layout.margin + layout.legendH + footprint.extraHeight),
    ];
  }

  function resolvedViewBoxWidth(boxes, candidateBoundaries, connectionGeometry) {
    if (Array.isArray(arch.meta?.viewBox) && Number.isFinite(arch.meta.viewBox[0])) {
      return arch.meta.viewBox[0];
    }
    return autoViewBoxFor(boxes, candidateBoundaries, connectionGeometry)[0];
  }

  function expandBoundaryForReadableTitle(boundary, minimumFontSize) {
    if (!enforcesBoundaryTitleComposition) return boundary;
    const requiredWidth = boundaryLabelWidth(boundary.label, minimumFontSize)
      + layout.boundaryLabelFrameInset * 2;
    const extra = Math.max(0, requiredWidth - boundary.width);
    if (!extra) return boundary;
    return {
      ...boundary,
      x: boundary.x - extra / 2,
      width: boundary.width + extra,
    };
  }

  function measureBoundaryTitle(boundary, minimumFontSize) {
    const availableWidth = Math.max(0, boundary.width - layout.boundaryLabelFrameInset * 2);
    const units = textUnits(boundary.label);
    const fitted = units > 0
      ? (availableWidth - 10) / (units * 0.6)
      : layout.boundaryLabelFontPreferred;
    const preferredFontSize = Math.max(layout.boundaryLabelFontPreferred, minimumFontSize);
    const fontSize = Math.max(
      minimumFontSize,
      Math.min(preferredFontSize, fitted),
    );
    const desiredWidth = boundaryLabelWidth(boundary.label, fontSize);
    const height = Math.max(layout.boundaryLabelMaskHeight, Math.ceil(fontSize + 7));
    return {
      x: boundary.x + layout.boundaryLabelFrameInset,
      y: boundary.memberTop
        - layout.boundaryLabelClearance
        - height,
      width: Math.min(availableWidth, desiredWidth),
      height,
      fontSize,
      minimumFontSize,
      baselineOffset: fontSize + 4,
      availableWidth,
      minimumWidth: boundaryLabelWidth(boundary.label, minimumFontSize),
    };
  }

  function horizontalOverlap(left, right) {
    return left.x < right.x + right.width && left.x + left.width > right.x;
  }

  // A route through a title disappears under its mask and reads as struck-through
  // text. Keep the left rail position when it is clear; otherwise slide the title
  // along its rail to the nearest clear position inside the frame.
  function slideTitleOffRoutes(boundary, title, placedTitles, {
    titleRouteSegments, boxes, connectionLabels, allowBottomRail = whollyInferred || changeMarkedDiagram,
  }) {
    if (!enforcesBoundaryTitleComposition && !changeMarkedDiagram) return;
    const footprint = title.width + changeFrameBadgeWidth(boundary);
    const clear = (x, y = title.y) => {
      const rect = { ...title, x, y, width: footprint };
      return !titleRouteSegments.some((segment) => segmentIntersectsRect(segment, rect, 2))
        && ![...placedTitles, ...boxes.values(), ...connectionLabels].some((other) => rectsOverlap(rect, other));
    };
    if (clear(title.x)) return;
    const left = boundary.x + layout.boundaryLabelFrameInset;
    const right = boundary.x + boundary.width - layout.boundaryLabelFrameInset - footprint;
    const band = titleRouteSegments.filter(({ start, end }) => (
      Math.max(start[1], end[1]) >= title.y - 2 && Math.min(start[1], end[1]) <= title.y + title.height + 2
    ));
    const labelBlockers = connectionLabels.filter((label) => (
      label.y < title.y + title.height && label.y + label.height > title.y
    ));
    const x = [right, ...band.flatMap(({ start, end }) => [
      Math.max(start[0], end[0]) + 8, Math.min(start[0], end[0]) - 8 - footprint,
    ]), ...labelBlockers.flatMap((label) => [
      label.x + label.width + 8, label.x - 8 - footprint,
    ])].filter((value) => value >= left && value <= right)
      .sort((a, b) => a - b)
      .find(value => clear(value));
    if (x !== undefined) {
      title.x = x;
      return;
    }
    if (!allowBottomRail) return;
    // Wide titles sometimes cannot fit on either side of a route on the top
    // rail. Try the unused bottom inset before changing the frame's footprint.
    const bottomRail = boundary.y + boundary.height - title.height - layout.boundaryLabelFrameInset;
    const bottomX = [left, (left + right) / 2, right].find(value => clear(value, bottomRail));
    if (bottomX !== undefined) {
      title.x = bottomX;
      title.y = bottomRail;
    }
  }

  function layoutBoundaryTitles(rawBoundaries, minimumFontSize, scene) {
    const placedTitles = [];
    const measured = new Map();
    const ordered = rawBoundaries
      .map((boundary, index) => ({ boundary, index }))
      .sort((left, right) => {
        const areaDelta = left.boundary.width * left.boundary.height
          - right.boundary.width * right.boundary.height;
        return areaDelta || left.index - right.index;
      });

    for (const entry of ordered) {
      const { index } = entry;
      const boundary = expandBoundaryForReadableTitle(entry.boundary, minimumFontSize);
      const title = measureBoundaryTitle(boundary, minimumFontSize);
      let guard = 0;
      while (guard < rawBoundaries.length + scene.boxes.size + 1) {
        guard += 1;
        const blockers = [
          ...placedTitles,
          ...scene.boxes.values(),
        ].filter((candidate) => horizontalOverlap(title, candidate) && rectsOverlap(title, candidate));
        if (!blockers.length) break;
        title.y = blockers.reduce(
          (min, blocker) => Math.min(min, blocker.y - layout.boundaryLabelRailGap - title.height),
          Infinity,
        );
      }
      slideTitleOffRoutes(boundary, title, placedTitles, scene);
      placedTitles.push(title);
      measured.set(index, { boundary, title });
    }

    const measuredFrames = rawBoundaries.map((_boundary, index) => {
      const { boundary, title } = measured.get(index);
      const bottom = boundary.y + boundary.height;
      // Profile-less schema-v1 inputs keep their legacy boundary geometry. A
      // quality profile opts into the stricter title-composition contract and
      // may expand the frame to contain an adapted title rail.
      const y = enforcesBoundaryTitleComposition
        ? Math.min(boundary.y, title.y - layout.boundaryLabelFrameInset)
        : boundary.y;
      return {
        ...boundary,
        y,
        height: bottom - y,
        title,
      };
    });
    return containNestedBoundaryFrames(measuredFrames);
  }

  // ---- Routing state ----------------------------------------------------------
  // Initialized before the boundary-title work below: connection label rects are
  // part of the derived canvas, so the title convergence must measure the same
  // width the diagram actually renders into (a title sized for a narrower canvas
  // would fall below the desktop-readability floor once labels grow it). Routing
  // reads components, connections and the member-derived boundary frames (so an
  // automatic route never borrows a frame border as its corridor), never the
  // title-expanded frames or the viewBox.
  const boundsFor = boxes => containNestedBoundaryFrames(asArray(arch.boundaries)
    .map((boundary, authoredIndex) => boundaryRect({ ...boundary, authoredIndex }, boxes)).filter(Boolean));
  const forRouting = boundaries => boundaries.map(boundary => ({
    ...boundary,
    radius: boundary.kind === 'security-group' ? 8 : 12,
  }));
  let rawBoundaries = boundsFor(components);
  const routingFrames = forRouting(rawBoundaries);
  const connections = asArray(arch.connections);
  const inferredStructure = whollyInferred && connections.every(conn => hasAutomaticRouteGeometry(conn)
    && ['fromSide', 'toSide'].every(key => !conn[key] || conn[key] === 'auto')
    && !hasAuthoredLabelPlacement(conn));
  const inferredBoxes = inferredStructure ? new Map(components) : null;
  const columnGroups = inferredBoxes && !rawBoundaries.length ? directedColumns(inferredBoxes, connections) : [];
  const sharedSinks = columnGroups.flatMap(group => group.sharedSinks);
  function preservesDirectedColumns(boxes) {
    return sharedSinks.every(({ id, parents }) => [...parents].some(parent => boxes.get(parent).cx <= boxes.get(id).cx));
  }
  const makeRouter = (boxes, boundaries = rawBoundaries, routingOptions = {}) => {
    let acceptedProblems;
    return createArchitectureRouter(boxes, connections, {
      automaticPlacement: Boolean(automaticPositions),
      ...routingOptions,
      fixedCanvas: Boolean(arch.meta?.viewBox),
      frames: forRouting(boundaries),
      acceptSimplification: (before, after) => {
        acceptedProblems ??= labelProblems(resolveConnectionComposition(boxes, before, boundaries));
        const candidateProblems = labelProblems(resolveConnectionComposition(boxes, after, boundaries));
        if (!preservesLabels(acceptedProblems, candidateProblems)) return false;
        acceptedProblems = candidateProblems;
        return true;
      },
    });
  };
  const routable = new Map([...components].filter(([, box]) => isFinitePoint(box.x, box.y, box.width, box.height)));
  let router = makeRouter(routable);
  // The ordinary placement passes share this allowance. Larger scenes
  // already spend more on each routing call.
  const placementRouteLimit = components.size >= 24 || connections.length >= 28 ? 4 : 12;
  let remainingPlacementRoutes = placementRouteLimit;
  let routedFrameLaneCandidates = 0;
  let routedStructuredCandidates = 0;
  let routedAuthoredSideCandidates = 0;
  let routedPinnedLabelCandidates = 0;
  function routePlacement(boxes, bounds, options) {
    if (!remainingPlacementRoutes) return null;
    remainingPlacementRoutes -= 1;
    return makeRouter(boxes, bounds, options);
  }
  if (automaticPositions && !arch.meta?.viewBox) {
    const leaf = placeCrossedLeaf(routable, connections, routingFrames, router, routePlacement);
    const sinks = placeCrossedSinks(routable, connections, routingFrames, router, routePlacement,
      (boxes, before, after) => preservesDirectedColumns(boxes) && preservesLabels(
        labelProblems(resolveConnectionComposition(routable, before)),
        labelProblems(resolveConnectionComposition(boxes, after)),
      ));
    const placement = leaf || sinks;
    if (placement) {
      for (const box of leaf ? [leaf.box] : sinks.boxes) components.set(box.id, box);
      router = placement.router;
    } else if (routingFrames.length === 2) {
      const right = Math.max(...routingFrames.map(frame => frame.x + frame.width),
        ...[...routable.values()].map(box => box.x + box.width));
      for (const moved of facingFramePlacements(routable, connections, routingFrames, right)) {
        const bounds = boundsFor(moved);
        if (bounds.some(frame => [...moved.values()].some(box => !frame.wraps.includes(box.id) && rectsOverlap(frame, box)))) continue;
        const candidate = routePlacement(moved, bounds);
        if (!candidate) break;
        const previous = resolveConnectionComposition(routable, router.pathFor);
        const next = resolveConnectionComposition(moved, candidate.pathFor, bounds);
        const before = routeBudgetMetrics({ routedRelations: previous.routes });
        const after = routeBudgetMetrics({ routedRelations: next.routes });
        if (candidate.crossingPairs().length < router.crossingPairs().length
            && after.routesOverSuggestedBends <= before.routesOverSuggestedBends
            && after.routesOverSuggestedStretch <= before.routesOverSuggestedStretch
            && next.viewBox.every((extent, axis) => extent <= previous.viewBox[axis])
            && candidate.planIsClear(previous.viewBox, { checkProvisionalLabels: false })
            && preservesLabels(labelProblems(previous), labelProblems(next))) {
          for (const [id, box] of moved) components.set(id, box);
          rawBoundaries = bounds;
          router = candidate;
          break;
        }
      }
    }
  }
  const routedEndpointIds = new Set(routable.keys());
  const canRoute = conn => routedEndpointIds.has(conn.from) && routedEndpointIds.has(conn.to);
  const pathFor = conn => canRoute(conn) ? router.pathFor(conn) : { points: [] };
  function hasAutomaticRouteGeometry(connection) {
    return !Array.isArray(connection?.via)
      && (!connection?.route || connection.route === 'auto')
      && connection?.channelX === undefined
      && connection?.channelY === undefined;
  }
  function resolveBoundaryTitles(scene, connectionGeometry, rawBoundaries) {
    const { boxes } = scene;
    if (!enforcesBoundaryTitleComposition || rawBoundaries.length === 0) {
      return {
        boundaries: layoutBoundaryTitles(rawBoundaries, layout.boundaryLabelFontMinimum, scene),
        readabilityProblem: null,
      };
    }

    const maximumIterations = 32;
    let candidateBoundaries = rawBoundaries;
    for (let iteration = 0; iteration < maximumIterations; iteration += 1) {
      const budgetViewBoxWidth = resolvedViewBoxWidth(boxes, candidateBoundaries, connectionGeometry);
      const minimumFontSize = Math.max(
        layout.boundaryLabelFontMinimum,
        minimumReadableSourceTextPx(budgetViewBoxWidth) + 1e-6,
      );
      const nextBoundaries = layoutBoundaryTitles(rawBoundaries, minimumFontSize, scene);
      const finalViewBoxWidth = resolvedViewBoxWidth(boxes, nextBoundaries, connectionGeometry);
      const finalMinimumFontSize = Math.max(
        layout.boundaryLabelFontMinimum,
        minimumReadableSourceTextPx(finalViewBoxWidth),
      );
      if (minimumFontSize >= finalMinimumFontSize) {
        return { boundaries: nextBoundaries, readabilityProblem: null };
      }
      candidateBoundaries = nextBoundaries;
    }

    const finalViewBoxWidth = resolvedViewBoxWidth(boxes, candidateBoundaries, connectionGeometry);
    return {
      boundaries: candidateBoundaries,
      readabilityProblem: `[composition/desktop-readability] Boundary title layout did not converge after ${maximumIterations} iterations for the final ${finalViewBoxWidth}px viewBox — shorten boundary labels, provide a wider authored viewBox, or move wrapped components closer to the left edge.`,
    };
  }

  function routeMarkerScale(points, stroke) {
    // Keep the standard markers and their short approaches unchanged.
    const maxScale = 2.4;
    if (stroke <= maxScale || points.length < 2) return stroke;
    const tip = points.at(-1);
    const previous = distinctNeighbor(points, 'end');
    const lastLeg = Math.hypot(tip[0] - previous[0], tip[1] - previous[1]);
    // Preserve the marker's aspect ratio. Reserve 60% of the drawn approach
    // for the shaft and limit the full triangle to 24 × 16.8 SVG units.
    if (!lastLeg || lastLeg - 8 >= 25 * maxScale) return maxScale;
    const last = roundedPathSegments(points, 8).findLast(({ start, end }) =>
      start[0] !== end[0] || start[1] !== end[1]);
    return Math.min(maxScale, Math.hypot(last.end[0] - last.start[0], last.end[1] - last.start[1]) / 25);
  }

  function endpointLabelZones({ relation, points }) {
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

  let fixedConnectionMarkerScales;
  function routeArrowheads(routes, useRenderedScale = false) {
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
        relationIndex, marker: arrowheadTriangle(points.at(-1), distinctNeighbor(points, 'end'), scale),
      };
    });
  }

  function labelShaftSlots(points, label, transverseAxis) {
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

  function labelFitsShaft(rect, slot) {
    const [edge, size] = slot.axis === 0 ? [rect.x, rect.width] : [rect.y, rect.height];
    const reach = rect.height * 2;
    return edge >= slot.low && edge + size <= slot.high
      && segmentRectClearanceWithin(slot, rect, reach) <= reach;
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
    const routes = connections.flatMap((relation, relationIndex) => {
      if (!boxes.has(relation.from) || !boxes.has(relation.to)) return [];
      const routed = routeFor(relation);
      if (routed.points.length < 2) return [];
      return [{ relation, relationIndex, ...routed }];
    });
    const labels = routes.flatMap(({ relation, relationIndex, points, labelAt }) => relation.label ? [{
      relation, relationIndex, label: relation.label,
      ...connectionLabelBoxAt(relation, labelAt || labelPoint(relation, points)),
    }] : []);
    let { titles, viewBox } = fixedScene ?? {};
    if (titles == null || viewBox == null) {
      // Include route extents too. Fitting cards and labels alone can clip an
      // explicit via route even when every browser overflow check passes.
      const geometry = [...labels, ...routes.flatMap(({ points }) => points.map(([x, y]) => ({ x, y, width: 0, height: 0 })))];
      titles ??= resolveBoundaryTitles({
        boxes,
        connectionLabels: labels,
        titleRouteSegments: routes.flatMap(({ points }) => polylineSegments(points)),
      }, geometry, measuredBoundaries);
      viewBox ??= arch.meta?.viewBox || autoViewBoxFor(boxes, titles.boundaries, geometry);
    }
    const boundaries = titles.boundaries;
    const protectedEndpoints = new Map(whollyInferred ? routes
      .filter(({ relation }) => relation.label && hasAutomaticRouteGeometry(relation))
      .map(route => [route.relationIndex, endpointLabelZones(route)]) : []);
    const arrowheads = auto && !arch.meta?.viewBox ? routeArrowheads(routes) : [];
    const showcase = arch.meta?.quality_profile === 'showcase';
    const hitEndpoint = !showcase && labels.some(label => protectedEndpoints.get(label.relationIndex)
      ?.some(zone => rectsOverlap(label, zone)) || arrowheads.some(({ marker }) => maskCoversArrowhead(label, marker)));
    const placed = showcase || hitEndpoint ? placeAutomaticLabels({
      keepFallbackNearRoute: true,
      allowsPlacement: facingGapLabelPlacement(routes, labels, boxes),
      labels,
      routes,
      protectedEndpoints,
      arrowheads,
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

  function roundedRoutePaths(routes) {
    return new Map(routes.map(({ relationIndex, points }) =>
      [relationIndex, prepareCrossingPath(roundedPathSegments(points, 8))]));
  }

  function labelProblems({ routes, labels, titles, viewBox, boxes, protectedEndpoints, arrowheads }, ownershipMargin = 0,
    drawn, pinnedOwnershipTieTolerance) {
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
        ? gap + 0.0001 < requiredGap : gap <= requiredGap + tieTolerance;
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

  function preservesLabels(before, after) {
    return [...after].every(([pair, severity]) => severity <= (before.get(pair) ?? 0) + 0.0001);
  }

  function frameEnclosures(boxes, boundaries) {
    return boundaries.flatMap(frame => [...boxes.values()].filter(box => !frame.wraps.includes(box.id) && rectContains(frame, box))
      .map(box => ({ frame, box })));
  }

  function spacingDebt({ routes, boxes, titles }) {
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

  function corridorMeasures({ routes, titles }) {
    const borders = forRouting(titles.boundaries).flatMap(frameBorderSegments);
    return { ...parallelRunMeasures(routes),
      border: routes.reduce((total, { points }) => total + parallelFrameRunLength(points, borders, READABLE_FRAME_GAP), 0) };
  }

  function placementOrigin(boxes, boundaries = []) {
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

  function refitBoxesToMargin(boxes, boundaries, {
    margin = [layout.margin, layout.margin], axes = [0, 1], minimumShift = -Infinity,
  } = {}) {
    const [dx, dy] = placementOrigin(boxes, boundaries).map((start, axis) => {
      const shift = start - margin[axis];
      return axes.includes(axis) && shift >= minimumShift ? shift : 0;
    });
    return dx || dy ? new Map([...boxes].map(([id, box]) => [id, {
      ...box, x: box.x - dx, y: box.y - dy, cx: box.cx - dx, cy: box.cy - dy,
    }])) : boxes;
  }

  const sceneBudget = routes => routeBudgetMetrics({ routedRelations: routes });

  function measureCandidateScene(scene, crossings = measuredCrossingPairs(scene.routes)) {
    return { crossings, budget: sceneBudget(scene.routes),
      spans: routeSpanMeasures(scene.routes, scene.boxes, scene.viewBox),
      ...junctionBends(scene), area: scene.viewBox[0] * scene.viewBox[1],
      imbalance: compositionImbalance(scene) };
  }

  function validatesCandidateScene(scene, candidate, allowDiagnostic = () => false) {
    return sceneValidationDiagnostics(scene, candidate).every(allowDiagnostic);
  }

  function sceneValidationDiagnostics(scene, candidate) {
    try {
      withIsolatedDiagnosticRecording(() => validateArchitecture(scene, candidate, { offerOverlapRepairs: false }));
      return [];
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      return error.archifyDiagnostics;
    }
  }

  function chooseAutomaticPlacement() {
    if (!auto || arch.meta?.viewBox || components.size > 40 || connections.length > 64 || rawBoundaries.length > 24
        || [...components.values()].some(box => box.pos)
        || connections.some(conn => !canRoute(conn) || !hasAutomaticRouteGeometry(conn)
          || ['fromSide', 'toSide'].some(key => conn[key] && conn[key] !== 'auto')
          || hasAuthoredLabelPlacement(conn))) return null;
    const initial = resolveConnectionComposition(components, pathFor, rawBoundaries);
    const enclosures = arch.meta?.quality_profile === 'showcase'
      ? frameEnclosures(components, initial.titles.boundaries) : [];
    const small = components.size <= 24 && connections.length <= 36;
    const crossings = !arch.meta?.viewBox || enclosures.length ? measuredCrossingPairs(initial.routes) : [];
    const canShorten = small && !arch.meta?.viewBox && !enclosures.length;
    const compactTerminals = placementRouteLimit === 4 && !rawBoundaries.length && !meetsDesktopTextFloor(initial)
      ? compactTerminalPlacement(components, connections) : null;
    if (!enclosures.length && !crossings.length && !canShorten && !compactTerminals) return initial;
    const labels = labelProblems(initial);
    function measure(scene, pairs) {
      const { budget, spans, area, avoidable, imbalance, crossings } = measureCandidateScene(scene, pairs);
      return { bends: budget.routesOverSuggestedBends, stretch: budget.routesOverSuggestedStretch,
        ...spans, area, avoidable, imbalance, crossings };
    }
    const baseline = measure(initial, crossings);
    let best = { ...baseline, enclosures, scene: initial, router };
    function consider(moved, enclosureLimit = 0, kind = '', routingOptions) {
      if (!remainingPlacementRoutes || !preservesDirectedColumns(moved)) return;
      const bounds = boundsFor(moved);
      const candidate = routePlacement(moved, bounds, routingOptions);
      const composed = resolveConnectionComposition(moved, candidate.pathFor, bounds);
      // Compare the finished labels on rearranged branches and their new corridors.
      const scene = kind === 'fan-out' || kind === 'terminal' ? finishAutomaticLabels(composed) : composed;
      const next = measure(scene);
      const nextCrossings = next.crossings;
      if (next.bends > baseline.bends || next.stretch > baseline.stretch) return;
      const order = nextCrossings.length - best.crossings.length || next.bends - best.bends
        || next.length - best.length || next.area - best.area
        || next.avoidable - best.avoidable || next.imbalance.score - best.imbalance.score;
      const nextEnclosures = enclosureLimit ? frameEnclosures(moved, scene.titles.boundaries) : [];
      if (enclosureLimit) {
        if (nextCrossings.length > crossings.length || nextEnclosures.length >= enclosureLimit
            || (nextEnclosures.length - best.enclosures.length || order) >= 0) return;
      } else if (kind === 'group') {
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || next.longest > best.longest + 0.0001 || next.area > best.area || next.length >= best.length - 0.0001
            || !groupMovePreservesRoutes(best.spans, next.spans)) return;
      } else if (kind === 'span' || kind === 'fan-out') {
        // Both normalizations matter: shrinking a mostly empty canvas must
        // still leave the longest route shorter relative to the whole view.
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || next.length >= best.length - 0.0001 || next.area > best.area || next.longest > best.longest + 0.0001
            || next.spans.reduce((sum, span) => sum + span.centerRatio, 0)
              > best.spans.reduce((sum, span) => sum + span.centerRatio, 0) + 0.0001) return;
      } else if (kind === 'terminal') {
        if (nextCrossings.length > best.crossings.length || next.length >= best.length
            || scene.viewBox.some((size, axis) => size > initial.viewBox[axis]) || !meetsDesktopTextFloor(scene)) return;
      } else if (kind === 'spacing') {
        const old = spacingDebt(best.scene);
        const debt = spacingDebt(scene);
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || next.length > best.length * 1.025 || next.area > best.area || next.longest > best.longest + 0.025
            || debt.portDebt > old.portDebt || debt.borderDebt > old.borderDebt + 0.0001
            || (debt.portDebt === old.portDebt && debt.borderDebt >= old.borderDebt - 0.0001)) return;
      } else if (kind === 'corridor') {
        const old = corridorMeasures(best.scene);
        const debt = corridorMeasures(scene);
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || next.length > best.length * 1.025 || next.area > best.area
            || debt.length > old.length + 0.0001 || debt.border > old.border + 0.0001 || debt.debt > old.debt + 0.0001
            || (debt.debt >= old.debt - 0.0001 && debt.border >= old.border - 0.0001)) return;
      } else if (kind === 'fold') {
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || scene.viewBox[1] >= best.scene.viewBox[1] * 0.75 || next.area > best.area * 1.25) return;
      } else if (order >= 0 || nextCrossings.length >= crossings.length || next.length > baseline.length + 0.0001
          || scene.viewBox.some((size, axis) => size > initial.viewBox[axis])) return;
      if ((kind === 'fan-out' && frameEnclosures(moved, scene.titles.boundaries).length)
          || !candidate.planIsClear(scene.viewBox, { checkProvisionalLabels: false })
          || !preservesLabels(labels, labelProblems(scene))) return;
      if (!validatesCandidateScene(scene, candidate, d => nextEnclosures.length
          && d.code === 'layout/boundary-encloses-non-member')) return;
      best = { ...next, enclosures: nextEnclosures, scene, router: candidate, routingOptions };
    }
    if (compactTerminals) {
      consider(refitBoxesToMargin(compactTerminals, [], { margin: placementOrigin(components) }), 0, 'terminal');
    }
    if (!small) {
      // Route only the strongest projected order on larger scenes. The same
      // composition and validation checks decide whether it is kept.
      if (!enclosures.length && best.crossings.length) {
        const moved = strongestLayerOrder(components, connections, rawBoundaries);
        if (moved) consider(moved);
      }
    } else if (enclosures.length) {
      while (remainingPlacementRoutes > 0 && best.enclosures.length) {
        const start = best;
        // Rank moves on frame geometry before spending any routing work.
        const proposals = [...frameEnclosureCandidates(start.scene.boxes, start.enclosures)]
          .map(moved => ({ moved, count: frameEnclosures(moved, boundsFor(moved)).length }))
          .sort((a, b) => a.count - b.count);
        for (const { moved } of proposals.slice(0, Math.min(remainingPlacementRoutes, 4))) {
          consider(moved, start.enclosures.length);
        }
        if (start === best) break;
      }
      if (best.enclosures.length) return initial;
    } else if (best.crossings.length) {
      function tryCrossingMoves(candidates) {
        for (const moved of candidates) {
          if (remainingPlacementRoutes <= 0) break;
          consider(moved);
        }
      }
      tryCrossingMoves(crossingPlacementCandidates(components, connections, rawBoundaries, crossings));
      if (remainingPlacementRoutes && best.crossings.length) {
        tryCrossingMoves(frameAttachmentCandidates(best.scene.boxes, connections, best.scene.titles.boundaries, best.crossings));
      }
    }
    if (canShorten) {
      for (const moved of centeredFanOutCandidates(best.scene)) {
        if (!remainingPlacementRoutes) break;
        consider(moved, 0, 'fan-out');
      }
      // Reserve an alternative when the accepted scene has competing lanes.
      const corridor = corridorMeasures(best.scene);
      const reserve = best.crossings.length ? 0 : (corridor.length || corridor.border ? 2 : 1);
      for (let pass = 0; pass < 3 && remainingPlacementRoutes > reserve; pass += 1) {
        const start = best;
        const moves = terminalBranchCandidates(start.scene, start.spans);
        let attempts = 0;
        const tried = new Map();
        for (const { moved, attach } of moves) {
          if (remainingPlacementRoutes <= reserve || attempts >= 6) break;
          if ((tried.get(attach) ?? 0) >= 3) continue;
          tried.set(attach, (tried.get(attach) ?? 0) + 1);
          attempts += 1;
          consider(moved, 0, 'span');
        }
        if (start === best) break;
      }
    }
    if (canShorten) {
      const debt = spacingDebt(best.scene);
      if (debt.portDebt) {
        consider(best.scene.boxes, 0, 'spacing', { spreadLanes: true });
        if (remainingPlacementRoutes > 1) {
          consider(best.scene.boxes, 0, 'spacing', { readablePorts: true, spreadLanes: true });
        }
      }
      if (debt.borderDebt) {
        consider(best.scene.boxes, 0, 'spacing', { frameClearance: 8 });
        if (debt.portDebt) consider(best.scene.boxes, 0, 'spacing', { frameClearance: 8, readablePorts: true });
      }
      const folded = foldedChain(best.scene);
      if (folded) consider(folded, 0, 'fold');
      const corridor = corridorMeasures(best.scene);
      if (corridor.length || corridor.border) {
        consider(best.scene.boxes, 0, 'corridor', { ...best.routingOptions, separateRuns: true });
      }
    }
    if (canShorten && remainingPlacementRoutes) {
      // Judge grouped moves against the finished ordinary placement. Spending
      // this budget earlier can prevent a later branch or spacing repair.
      const origin = placementOrigin(best.scene.boxes);
      for (const { moved } of sharedNeighborCandidates(best.scene, best.spans).slice(0, 4)) {
        if (!remainingPlacementRoutes) break;
        if (!groupMoveCanPreserveRoutes(moved, best.scene.routes, best.spans)) continue;
        // Moving the only cards on an outer band can strand leading space.
        // Keep the existing outer inset by translating the inferred scene.
        const compact = refitBoxesToMargin(moved, [], { margin: origin, minimumShift: 0 });
        consider(compact, 0, 'group', best.routingOptions);
      }
    }
    if (best.router !== router) {
      router = best.router;
      for (const [id, box] of best.scene.boxes) components.set(id, box);
    }
    return { ...best.scene, routingOptions: best.routingOptions };
  }

  function frameOutline(frame) {
    const edges = frameBorderSegments(frame);
    const segments = edges.flatMap((edge, index) => {
      const next = edges[(index + 1) % edges.length];
      const control = edge.side === 'top' || edge.side === 'bottom'
        ? [next.start[0], edge.end[1]] : [edge.end[0], next.start[1]];
      return [edge, { start: edge.end, end: next.start, control }];
    });
    return prepareCrossingPath(segments);
  }

  function finishAutomaticLabels(scene, repairFixedCanvas = false, { canMove, sideOnly = false, requiresSlot, enforceSlot = false } = {}) {
    if ((!auto && !canMove) || !scene.labels.length) return scene;
    // A standard diagram with authored layout and canvas keeps its default
    // label, so a collision still reaches the placement diagnostic.
    if (sideOnly && !auto && arch.meta?.viewBox && qualityProfile === 'standard') return scene;
    const clearanceBorders = whollyInferred ? forRouting(scene.titles.boundaries).flatMap(frameBorderSegments) : [];
    const arrowheads = scene.arrowheads.length ? scene.arrowheads : routeArrowheads(scene.routes);
    const frameOutlines = repairFixedCanvas ? forRouting(scene.titles.boundaries).map(frameOutline) : [];
    const strokes = scene.routes.map(({ points, relation, relationIndex }) => {
      const path = prepareCrossingPath(roundedPathSegments(points, 8));
      return { path, relationIndex, corners: { ...path, segments: path.segments.filter(segment => segment.control) },
        halfWidth: routeStrokeWidth(relation) / 2 };
    });
    const strokesByIndex = repairFixedCanvas && new Map(strokes.map(stroke => [stroke.relationIndex, stroke]));
    const allowsGapPlacement = facingGapLabelPlacement(scene.routes, scene.labels, scene.boxes);
    const labels = placeAutomaticLabels({
      ...scene,
      canMove,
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
      preferShaftAttachment: sideOnly,
      keepFallbackNearRoute: true,
      // A wholly inferred scene can exhaust its provisional label slots.
      // Check its final masks against cards and corridors as well as ports.
      onlyProtectedEndpoints: !sideOnly && !whollyInferred,
      // A label can interrupt its own straight shaft where space is tight.
      // Keep its bends, and every part of every competing route, visible.
      coversRouteStroke: label => strokes.some(({ path, corners, halfWidth, relationIndex }) =>
        drawnPathRectClearance(!sideOnly && relationIndex === label.relationIndex ? corners : path, label, halfWidth) < halfWidth),
      components: [...scene.boxes.values()],
      titles: scene.titles.boundaries.map(frame => frame.title),
      placementBottom: architectureLegendEntries.length
        ? scene.viewBox[1] - 48 - legendFootprint(architectureLegendEntries, { width: scene.viewBox[0] - layout.margin * 2 }).extraHeight
        : scene.viewBox[1],
    });
    return repairFixedCanvas || labels.some((label, index) => label !== scene.labels[index]) ? { ...scene, arrowheads, labels } : scene;
  }

  function fixedCanvasComposition(initial) {
    if (!automaticPositions || !arch.meta?.viewBox) return finishAutomaticLabels(initial);
    const compare = (left, right) => {
      for (const [index, value] of left.entries()) {
        if (Math.abs(value - right[index]) > 0.0001) return value - right[index];
      }
      return 0;
    };
    const errorsFor = (scene, candidate) =>
      sceneValidationDiagnostics(scene, candidate).filter(diagnostic => diagnostic.severity === 'error').length;
    let passing;
    let fewestErrors;
    let labelRescues = 2;
    const hasInferredCards = arch.components.some(component => !component.pos);
    const deferredLabelRescues = [];
    function assess(scene, candidate, retryEnclosed = false) {
      let errors = errorsFor(scene, candidate);
      const rescueLabels = errors && labelRescues && scene.labels.length
        && !errorsFor({ ...scene, labels: [] }, candidate);
      if (rescueLabels && !retryEnclosed && hasInferredCards && frameEnclosures(scene.boxes, scene.titles.boundaries).length) {
        // Prefer repairing an enclosure when placement can move. In profiles
        // that allow it, a structurally valid candidate can still use label recovery.
        deferredLabelRescues.push({ scene, candidate });
      } else if (!errors || rescueLabels) {
        const { routesOverSuggestedBends: bends, routesOverSuggestedStretch: stretch } =
          routeBudgetMetrics({ routedRelations: scene.routes });
        const leadingScore = [measuredCrossingPairs(scene.routes).length, bends, stretch];
        if (!passing || compare(leadingScore, passing.leadingScore) <= 0) {
          if (errors) labelRescues -= 1;
          const finished = finishAutomaticLabels(scene);
          errors = finished === scene ? errors : errorsFor(finished, candidate);
          scene = finished;
          if (!errors) {
            const labels = labelProblems({ ...scene, arrowheads: routeArrowheads(scene.routes) }, automaticLabelOwnershipMargin);
            const { length } = routeSpanMeasures(scene.routes, scene.boxes, scene.viewBox);
            const score = [...leadingScore, labels.size, [...labels.values()].reduce((sum, value) => sum + value, 0),
              length, scene.viewBox[0] * scene.viewBox[1]];
            if (!passing || compare(score, passing.score) < 0) {
              passing = { scene, candidate, score, leadingScore };
            }
          }
        }
      }
      const result = { scene, candidate, errors };
      if (!fewestErrors || errors < fewestErrors.errors) fewestErrors = result;
      return result;
    }

    const first = assess(initial, router);
    if (!hasInferredCards) return passing?.scene ?? first.scene;
    const positionKey = boxes => JSON.stringify([...boxes.values()].map(({ x, y }) => [x, y]));
    const seen = new Set([positionKey(components)]);
    function consider(boxes) {
      const key = positionKey(boxes);
      if (seen.has(key)) return null;
      seen.add(key);
      const bounds = boundsFor(boxes);
      const candidate = routePlacement(boxes, bounds);
      return candidate && assess(resolveConnectionComposition(boxes, candidate.pathFor, bounds), candidate);
    }

    // Compare the original card-bounded placement with the initial placement.
    // Inset and packing alternatives are only needed to recover an invalid canvas.
    for (const fixedCanvasRecovery of ['card-bounds', 'insets', 'packing']) {
      if (!remainingPlacementRoutes || (passing && fixedCanvasRecovery !== 'card-bounds')) break;
      const positions = automaticComponentPositions(placementInput, undefined, { fixedCanvasRecovery });
      consider(new Map(sizedComponents.map(([component, size]) =>
        [component.id, measureComponent(component, size, positions)])));
    }
    // The first placement may have an enclosure we can repair even when a
    // different invalid placement has fewer errors. Keep that starting point.
    let repair = first;
    while (!passing && remainingPlacementRoutes && components.size <= 40 && rawBoundaries.length <= 24) {
      const start = repair;
      const enclosures = frameEnclosures(start.scene.boxes, start.scene.titles.boundaries);
      const proposals = [...frameEnclosureCandidates(start.scene.boxes, enclosures)]
        .filter(moved => [...moved.values()].every(box => !box.pos || (box.x === box.pos[0] && box.y === box.pos[1])))
        .map(moved => ({ moved, count: frameEnclosures(moved, boundsFor(moved)).length }))
        .sort((a, b) => a.count - b.count);
      for (const { moved } of proposals.slice(0, Math.min(4, remainingPlacementRoutes))) {
        const attempt = consider(moved);
        if (passing) break;
        if (attempt && attempt.errors < repair.errors) repair = attempt;
      }
      if (start === repair) break;
    }
    for (const { scene, candidate } of deferredLabelRescues) {
      if (passing || !labelRescues) break;
      assess(scene, candidate, true);
    }

    const best = passing ?? fewestErrors;
    router = best.candidate;
    for (const [id, box] of best.scene.boxes) components.set(id, box);
    return best.scene;
  }

  function repairFixedCanvasLabels(scene) {
    if (!auto || !arch.meta?.viewBox || connections.some(relation => relation.labelAt)) return scene;
    let repaired = finishAutomaticLabels(scene, true);
    const boxes = [...scene.boxes.values()];
    const ownMarker = (composition, label) => composition.arrowheads.find(marker => marker.relationIndex === label.relationIndex)?.marker;
    for (const [index] of repaired.labels.entries()) {
      const before = repaired;
      const label = before.labels[index];
      const blocked = qualityProfile === 'showcase' && boxes.some(box => rectsOverlap(label, box, -2));
      if (!blocked && !maskCoversArrowhead(label, ownMarker(before, label))) continue;
      const baseline = labelProblems(before, automaticLabelOwnershipMargin);
      // A short facing dogleg can leave no legal plate position. Try another
      // route with a full shaft slot and keep the usual collision checks.
      router.repairMaskedApproach(label.relation, before.viewBox, (next, sides, shorter) => {
        const routes = before.routes.map(route => route.relation === label.relation ? { ...route, ...next } : route);
        const arrowheads = routeArrowheads(routes);
        const slots = blocked ? labelShaftSlots(next.points, label) : null;
        if (slots && !slots.length) return false;
        const requiresSlot = slots ? rect => slots.some(slot => labelFitsShaft(rect, slot)) : undefined;
        const labels = blocked ? before.labels.map((rect, i) => i === index
          ? { ...rect, ...connectionLabelBoxAt(label.relation, labelPoint(label.relation, next.points)) } : rect) : before.labels;
        const candidate = finishAutomaticLabels({ ...before, labels, routes, arrowheads }, true, blocked ? {
          canMove: rect => rect.relation === label.relation, sideOnly: true, requiresSlot,
        } : undefined);
        const placed = candidate.labels[index];
        const path = prepareCrossingPath(roundedPathSegments(next.points, 8));
        const halfWidth = routeStrokeWidth(label.relation) / 2;
        if (placed === label || (requiresSlot && !requiresSlot(placed)) || maskCoversArrowhead(placed, ownMarker(candidate, placed))
            || candidate.labels.some(rect => (rect !== placed || blocked || !shorter)
              && drawnPathRectClearance(path, rect, halfWidth) < halfWidth)
            || !preservesLabels(baseline, labelProblems(candidate, automaticLabelOwnershipMargin))) return false;
        const proposedRouter = {
          pathFor: relation => relation === label.relation ? next : router.pathFor(relation),
          connectionEndpointSide: (relation, end) => relation === label.relation
            ? sides[end === 'source' ? 'fromSide' : 'toSide'] : router.connectionEndpointSide(relation, end),
        };
        if (!validatesCandidateScene(candidate, proposedRouter)) return false;
        repaired = candidate;
        return true;
      }, blocked);
    }
    return repaired;
  }

  const automaticComposition = chooseAutomaticPlacement();
  function simplifyFinishedComposition(initial, sceneRouter = router, { tryIncidentRepairs = false } = {}) {
    const straight = new Set(initial.routes.filter(({ points }) => points.length === 2).map(({ relation }) => relation));
    const boxes = [...initial.boxes.values()];
    const blockedStraightLabels = new Set(initial.labels.filter(label =>
      straight.has(label.relation) && boxes.some(box => rectsOverlap(label, box, -2))).map(label => label.relation));
    let current = !tryIncidentRepairs && blockedStraightLabels.size ? finishAutomaticLabels(initial, true, {
      canMove: label => blockedStraightLabels.has(label.relation), sideOnly: true,
    }) : initial;
    // Route trials must pass scene validation and cannot move boxes or frame bounds.
    if (qualityProfile === 'showcase' && frameEnclosures(current.boxes, current.titles.boundaries).length) return current;
    let beforeProblems;
    const borders = forRouting(initial.titles.boundaries).flatMap(frameBorderSegments);
    let outlines;
    const labelGap = (route, label) => segmentRectClearanceWithin({ start: route.points[0], end: route.points[1] }, label, Infinity);
    const detached = new Map();
    function acceptRoutes(changes, clearsFrame = false, reattach = false) {
      const updates = new Map(changes.map(change => [change.conn, change]));
      const routes = current.routes.map(route => updates.has(route.relation)
        ? { ...route, ...updates.get(route.relation).routed } : route);
      const changedRoutes = routes.filter(route => updates.has(route.relation));
      const strokes = changedRoutes.map(({ points, relation }) => ({
        path: prepareCrossingPath(roundedPathSegments(points, 8)), halfWidth: routeStrokeWidth(relation) / 2,
      }));
      const coversStroke = rect => strokes.some(({ path, halfWidth }) => drawnPathRectClearance(path, rect, halfWidth) < halfWidth);
      const arrowheads = routeArrowheads(routes);
      let titles = current.titles;
      const blocked = titles.boundaries.filter(({ title }) => coversStroke(title));
      if (blocked.length) {
        if (!clearsFrame || !auto) return false;
        const titleRouteSegments = routes.flatMap(({ points }) => polylineSegments(points));
        const boundaries = [...titles.boundaries];
        for (const frame of blocked) {
          const title = { ...frame.title };
          slideTitleOffRoutes(frame, title, boundaries.filter(other => other !== frame).map(other => other.title), {
            boxes: current.boxes, connectionLabels: current.labels, titleRouteSegments, allowBottomRail: true,
          });
          if (coversStroke(title) || arrowheads.some(({ marker }) => maskCoversArrowhead(title, marker))) return false;
          boundaries[boundaries.indexOf(frame)] = { ...frame, title };
        }
        titles = { ...titles, boundaries };
      }
      const protectedEndpoints = new Map(current.protectedEndpoints);
      for (const route of changedRoutes) {
        if (protectedEndpoints.has(route.relationIndex)) protectedEndpoints.set(route.relationIndex, endpointLabelZones(route));
      }
      const labels = current.labels.map(label => updates.has(label.relation)
        ? { ...label, ...connectionLabelBoxAt(label.relation, labelPoint(label.relation, updates.get(label.relation).routed.points)) }
        : label);
      const proposed = { ...current, routes, labels, titles, arrowheads, protectedEndpoints };
      const candidate = changes.some(({ conn }) => conn.label) ? finishAutomaticLabels(proposed, true, {
        canMove: label => updates.has(label.relation), sideOnly: changedRoutes.some(route => route.points.length === 2),
      }) : proposed;
      if (candidate.labels.some(coversStroke)) return false;
      if (reattach && !changedRoutes.every(route => {
        const label = candidate.labels.find(label => label.relation === route.relation);
        const previous = current.routes.find(previous => previous.relation === route.relation);
        return labelGap(route, label) < labelGap(previous, detached.get(route.relation)) - 0.0001;
      })) return false;
      for (const ownLabel of candidate.labels.filter(label => updates.has(label.relation))) {
        outlines ??= forRouting(initial.titles.boundaries).map(frameOutline);
        if (outlines.some(outline => drawnPathViolatesClearance(outline, ownLabel, 2))
            || arrowheads.some(({ marker }) => maskCoversArrowhead(ownLabel, marker))) return false;
      }
      beforeProblems ??= labelProblems({ ...current, arrowheads: routeArrowheads(current.routes) },
        automaticLabelOwnershipMargin, roundedRoutePaths(current.routes));
      const afterProblems = labelProblems(candidate, automaticLabelOwnershipMargin, roundedRoutePaths(candidate.routes));
      if (!preservesLabels(beforeProblems, afterProblems)) return false;
      const proposedRouter = {
        pathFor: other => updates.get(other)?.routed ?? sceneRouter.pathFor(other),
        connectionEndpointSide: (other, end) => updates.get(other)?.sides[end === 'source' ? 'fromSide' : 'toSide']
          ?? sceneRouter.connectionEndpointSide(other, end),
      };
      if (!validatesCandidateScene(candidate, proposedRouter)) return false;
      beforeProblems = afterProblems;
      current = candidate;
      return true;
    }
    if (!tryIncidentRepairs) {
      sceneRouter.simplifyFinishedRoutes(initial.viewBox, borders, (conn, routed, sides, clearsFrame) =>
        acceptRoutes([{ conn, routed, sides }], clearsFrame));
      const labelsByRelation = new Map(current.labels.map(label => [label.relation, label]));
      for (const route of current.routes) {
        if (route.points.length !== 2) continue;
        const label = labelsByRelation.get(route.relation);
        if (label && labelGap(route, label) > label.height * 2) detached.set(route.relation, label);
      }
      if (detached.size) sceneRouter.simplifyFinishedRoutes(initial.viewBox, borders, (conn, routed, sides) =>
        acceptRoutes([{ conn, routed, sides }], false, true), detached);
    }
    const routeBounds = [...current.viewBox];
    if (arch.meta?.viewBox) {
      // A fixed canvas may have empty space reserved by the author. Do not
      // open a new bottom corridor beyond the routed scene on that canvas.
      let bottom = 0;
      for (const { y, height } of current.boxes.values()) bottom = Math.max(bottom, y + height);
      for (const { y, height } of current.titles.boundaries) bottom = Math.max(bottom, y + height);
      for (const { points } of current.routes) {
        for (const [, y] of points) bottom = Math.max(bottom, y);
      }
      routeBounds[1] = Math.min(routeBounds[1], bottom);
    }
    sceneRouter.repairFinishedRoutes(routeBounds, borders, acceptRoutes, { tryIncidentRepairs });
    return current;
  }

  function candidateLabelCheck(scene, measure = drawnLabelProblems) {
    let baseline;
    return next => preservesLabels(baseline ??= measure(scene), measure(next));
  }

  function evaluateCandidateScene(boxes, {
    bounds = boundsFor(boxes), routingOptions, useAllowance = false, repairFixedCanvas = true, labelOptions,
    checkDesktopFloor = false, checkEnclosures = false, checkRoundedComponents = false, tryIncidentRepairs = false,
    countAllCrossings = false, checkLabels,
  }) {
    const candidate = (useAllowance ? routePlacement : makeRouter)(boxes, bounds, routingOptions);
    const composed = resolveConnectionComposition(boxes, candidate.pathFor, bounds);
    const placed = finishAutomaticLabels(composed, repairFixedCanvas, labelOptions?.(composed));
    const next = { ...simplifyFinishedComposition(placed, candidate, { tryIncidentRepairs }), routingOptions };
    const crossings = measuredCrossingPairs(next.routes, { countAll: countAllCrossings });
    return { candidate, next, ...measureCandidateScene(next, crossings), isValid: () =>
      preservesDirectedColumns(boxes)
      && (!checkDesktopFloor || meetsDesktopTextFloor(next))
      && candidate.planIsClear(next.viewBox, { checkProvisionalLabels: false, checkRoundedComponents })
      && (!checkEnclosures || !frameEnclosures(boxes, next.titles.boundaries).length)
      && checkLabels(next) && validatesCandidateScene(next, candidate) };
  }

  function addsCrossings(before, after) {
    return after.some(([a, b, count = 1]) =>
      !before.some(([x, y, previousCount = 1]) => a === x && b === y && count <= previousCount));
  }

  function alignNearlyFacingCards(initial) {
    if (!automaticComposition || !whollyInferred || !remainingPlacementRoutes || components.size > 24) return initial;
    let current = initial;
    let attempts = 6;
    while (attempts && remainingPlacementRoutes) {
      const before = current;
      const previous = measureCandidateScene(before);
      const checkLabels = candidateLabelCheck(before);
      for (const { relation, boxes } of nearAlignmentCandidates(before)) {
        if (!attempts || !remainingPlacementRoutes) break;
        attempts -= 1;
        const { next: after, candidate, crossings, budget, spans, isValid } = evaluateCandidateScene(boxes, {
          routingOptions: initial.routingOptions, useAllowance: true, checkEnclosures: true, checkLabels,
        });
        if (after.routes.find(route => route.relation === relation).points.length !== 2
            || after.routes.some((route, index) => route.points.length > before.routes[index].points.length)
            || after.viewBox.some((size, axis) => size > before.viewBox[axis])
            || addsCrossings(previous.crossings, crossings)
            || spans.length > previous.spans.length + 0.0001
            || budget.routesOverSuggestedStretch > previous.budget.routesOverSuggestedStretch
            || !isValid()) continue;
        current = after;
        router = candidate;
        for (const [id, box] of boxes) components.set(id, box);
        break;
      }
      if (current === before) break;
    }
    return current;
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

  function improveFrameLanes(initial) {
    const frames = initial.titles.boundaries;
    if (!automaticComposition || !frames.length || frames.length > 4
        || components.size > 12 || connections.length > 18) return initial;
    const { budget: baseline, crossings: pairs, spans: before, area: initialArea } = measureCandidateScene(initial);
    if (!pairs.length && !baseline.routesOverSuggestedBends) return initial;
    const affected = new Set(pairs.flat().flatMap(({ from, to }) => [from, to]));
    for (const route of initial.routes) {
      if (sceneBudget([route]).routesOverSuggestedBends) {
        const { relation } = route;
        affected.add(relation.from);
        affected.add(relation.to);
      }
    }
    // A detour can be caused by the position of an adjacent external card.
    const framed = new Set(frames.flatMap(frame => frame.wraps));
    for (const { from, to } of connections) {
      if (framed.has(from) && !framed.has(to) && affected.has(from)) affected.add(to);
      if (framed.has(to) && !framed.has(from) && affected.has(to)) affected.add(from);
    }
    const incoming = new Map();
    const outgoing = new Map();
    for (const { from, to } of connections) {
      incoming.set(to, (incoming.get(to) ?? 0) + 1);
      outgoing.set(from, (outgoing.get(from) ?? 0) + 1);
    }
    const isChainStep = id => incoming.get(id) === 1 && outgoing.get(id) === 1;
    const straightChainLinks = initial.routes.flatMap(({ relation: { from, to } }, index) =>
      !before.spans[index].bends && (isChainStep(from) || isChainStep(to)) ? [index] : []);
    let best = initial;
    let bestRouter;
    let score = [pairs.length, baseline.routesOverSuggestedBends, before.length];
    const checkLabels = candidateLabelCheck(initial, labelProblems);
    // Keep a separate routing allowance for small framed scenes.
    for (const boxes of frameLanePlacements(initial, connections, affected, boundsFor).slice(0, 4)) {
      routedFrameLaneCandidates += 1;
      const { next, candidate, area, budget: nextBudget, crossings: nextPairs, spans, isValid } =
        evaluateCandidateScene(boxes, { repairFixedCanvas: false, checkEnclosures: true, checkLabels });
      const { length, spans: nextSpans } = spans;
      if (area > initialArea || next.viewBox.some((size, axis) => size > initial.viewBox[axis] * 1.025)
          || straightChainLinks.some(index => nextSpans[index].bends
            || nextSpans[index].length > before.spans[index].length + 0.0001)) continue;
      const crossings = nextPairs.length;
      const order = crossings - score[0] || nextBudget.routesOverSuggestedBends - score[1] || length - score[2];
      if (order >= 0 || crossings > pairs.length || length > before.length
          || nextBudget.routesOverSuggestedBends > baseline.routesOverSuggestedBends
          || nextBudget.routesOverSuggestedStretch > baseline.routesOverSuggestedStretch || !isValid()) continue;
      best = next;
      bestRouter = candidate;
      score = [crossings, nextBudget.routesOverSuggestedBends, length];
    }
    if (bestRouter) {
      router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
    }
    return best;
  }

  const placedComposition = automaticComposition ? finishAutomaticLabels(automaticComposition)
    : repairFixedCanvasLabels(fixedCanvasComposition(resolveConnectionComposition(components, pathFor, rawBoundaries)));

  function minimumArchitectureSourceTextPx({ boxes, labels, titles }) {
    let minimumFont = Infinity;
    for (const box of boxes.values()) {
      const { rows } = componentTextRows(box, resolveNodeDrilldowns(box));
      minimumFont = Math.min(minimumFont, rows.title.font, rows.sublabel?.font ?? Infinity);
    }
    for (const label of labels) minimumFont = Math.min(minimumFont, connectionLabelTextFit(label.relation, label.width).fontSize);
    for (const { title } of titles.boundaries) minimumFont = Math.min(minimumFont, title.fontSize);
    return minimumFont;
  }

  function meetsDesktopTextFloor(scene, requestedMinimumTextPx = readerMinimumTextPx) {
    const [width, height] = scene.viewBox;
    const minimumFont = minimumArchitectureSourceTextPx(scene);
    const declared = declaredWideReadabilityBudget({
      viewBoxWidth: width, viewBoxHeight: height, minimumSourceTextPx: minimumFont, requestedMinimumTextPx,
    });
    return declared?.hardFloorMet ?? (minimumFont >= minimumReadableSourceTextPx(width));
  }

  function tryFacingLabelSpacing(current, { moved, relations }, bounds, routingOptions) {
    const { next, candidate, crossings, budget, isValid } = evaluateCandidateScene(moved, {
      bounds, routingOptions, useAllowance: true, checkDesktopFloor: Boolean(routingOptions?.sideFor),
      checkLabels: candidateLabelCheck(current),
      labelOptions(composed) {
        const routes = new Map(composed.routes.map(route => [route.relation, route]));
        return {
          requiresSlot: label => !relations.has(label.relation)
            || labelBesideStraightShaft(routes.get(label.relation), label),
          enforceSlot: Boolean(routingOptions?.sideFor),
        };
      },
    });
    const labels = new Map(next.labels.map(label => [label.relation, label]));
    const oldLabels = new Map(current.labels.map(label => [label.relation, label]));
    if (next.routes.some((route, index) => {
      const before = current.routes[index];
      const { relation } = route;
      return route.points.length > before.points.length
        || ((relations.has(relation) || labelBesideStraightShaft(before, oldLabels.get(relation)))
          && !labelBesideStraightShaft(route, labels.get(relation)));
    })) return;
    if (addsCrossings(measuredCrossingPairs(current.routes), crossings)
        || budget.routesOverSuggestedStretch > sceneBudget(current.routes).routesOverSuggestedStretch
        || (routingOptions?.sideFor && spacingDebt(next).portDebt > spacingDebt(current).portDebt + 0.0001)
        || !isValid()) return;
    return { candidate, next };
  }

  function reserveFacingLabelSpace(initial) {
    if (!whollyInferred || !remainingPlacementRoutes || !initial.labels.length
        || connections.some(conn => !canRoute(conn) || !hasAutomaticRouteGeometry(conn)
          || ['fromSide', 'toSide'].some(key => conn[key] !== undefined) || hasAuthoredLabelPlacement(conn))) return initial;
    let current = initial;
    function applySpacing(spacing, options) {
      if (!spacing) return false;
      const { moved } = spacing;
      const bounds = boundsFor(moved);
      if (frameEnclosures(moved, bounds).length) return false;
      const accepted = tryFacingLabelSpacing(current, spacing, bounds, options);
      if (!accepted) return false;
      const { candidate, next } = accepted;
      router = candidate;
      for (const [id, box] of moved) components.set(id, box);
      current = next;
      return true;
    }
    const horizontal = facingLabelSpacingCandidate(current, true);
    const widened = applySpacing(horizontal, initial.routingOptions);
    const extended = remainingPlacementRoutes && applySpacing(facingLabelSpacingCandidate(current, false), initial.routingOptions);
    // Keep the ordinary proposals first. A side-card retry can use a spare
    // routing attempt without taking it away from a vertical label slot.
    if (horizontal && !widened && remainingPlacementRoutes) {
      const spacing = extended ? facingLabelSpacingCandidate(current, true) : horizontal;
      const sideFor = spacing && sideCardPortPreferences(current, spacing.relations);
      if (sideFor) applySpacing(spacing, { ...initial.routingOptions, sideFor });
    }
    return current;
  }

  function compactJunctions(initial) {
    // Compare with the finished ordinary layout so a rejected placement
    // cannot spend the routing attempts used by other repairs.
    if (!automaticComposition || components.size > 16 || connections.length > 24
        || connections.some(connection => connection.fromSide !== undefined || connection.toSide !== undefined)) return initial;
    const proposals = junctionCandidates(initial, 16);
    if (!proposals.length) return initial;
    const baseline = measureCandidateScene(initial);
    const oldCorridors = corridorMeasures(initial);
    let best = initial;
    let bestRouter;
    let bestLength = baseline.spans.length;
    const labels = new Map(initial.labels.map(label => [label.relation, label]));
    const labelSlots = new Set(initial.routes.filter(route => labelBesideStraightShaft(route, labels.get(route.relation)))
      .map(route => route.relation));
    const checkLabels = candidateLabelCheck(initial);
    for (const { boxes: moved, junction, sideFor } of proposals) {
      const originalBounds = boundsFor(moved);
      // Keep the left inset unless it has at least another margin of unused space.
      const boxes = refitBoxesToMargin(moved, originalBounds, { axes: [0], minimumShift: layout.margin });
      const bounds = boxes === moved ? originalBounds : boundsFor(boxes);
      if (frameEnclosures(boxes, bounds).length) continue;
      const { candidate, next, crossings, budget, spans, bends, avoidable, area, isValid } = evaluateCandidateScene(boxes, {
        bounds, routingOptions: { separateRuns: true, sideFor }, checkDesktopFloor: true, checkLabels,
      });
      const corridors = corridorMeasures(next);
      const newLabels = new Map(next.labels.map(label => [label.relation, label]));
      if (spans.length > baseline.spans.length - 32 || spans.length >= bestLength || area > baseline.area
          || bends > baseline.bends || avoidable > baseline.avoidable
          || exceedsRouteBudget(baseline.budget, budget) || crossings.length > baseline.crossings.length
          || corridors.length > oldCorridors.length + 0.0001 || corridors.border > oldCorridors.border + 0.0001
          || next.routes.some((route, i) => {
            const { relation } = route;
            return (relation.from !== junction && relation.to !== junction
                && initial.routes[i].points.length === 2 && route.points.length > 2)
              || (labelSlots.has(relation) && !labelBesideStraightShaft(route, newLabels.get(relation)));
          })
          || !isValid()) continue;
      best = next;
      bestRouter = candidate;
      bestLength = spans.length;
    }
    if (bestRouter) {
      router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
    }
    return best;
  }

  function exceedsRouteBudget(before, after) {
    return after.routesOverSuggestedBends > before.routesOverSuggestedBends
      || after.routesOverSuggestedStretch > before.routesOverSuggestedStretch;
  }

  function betterScore(next, previous) {
    const index = next.findIndex((value, i) => value !== previous[i]);
    return index !== -1 && next[index] < previous[index];
  }

  function reflowSmallDiagrams(initial, { direct = false } = {}) {
    if (!automaticComposition || initial.titles.boundaries.length || components.size > 12 || connections.length > 24
        || connections.some(connection => connection.fromSide !== undefined || connection.toSide !== undefined)) return initial;
    const proposals = [];
    if (direct) {
      for (const proposal of directLinkCandidates(initial)) {
        proposals.push(proposal);
        if (proposals.length === 24) break;
      }
    } else {
      proposals.push(...sharedSinkColumnCandidates(initial), ...chainReflowCandidates(initial));
    }
    if (!proposals.length) return initial;
    const oldBlocked = direct ? blockedLinkCount(initial) : 0;
    const baseline = measureCandidateScene(initial);
    const checkLabels = candidateLabelCheck(initial);
    let best = initial;
    let bestRouter;
    let score;
    function shortFacingRoute(points, length) {
      const [x, y] = points[0];
      const [u, v] = points.at(-1);
      const [nextX, nextY] = points[1];
      const toward = (nextX - x) * (u - x) + (nextY - y) * (v - y) > 0;
      return toward && length <= Math.abs(x - u) + Math.abs(y - v) + 64;
    }
    for (const { boxes: moved, sideFor, fan, axis, links } of proposals) {
      const boxes = direct ? refitBoxesToMargin(moved) : moved;
      const { candidate, next, crossings, budget, spans, bends, avoidable, imbalance, isValid } =
        evaluateCandidateScene(boxes, { routingOptions: { separateRuns: true, sideFor }, checkDesktopFloor: true, checkLabels });
      if (crossings.length > baseline.crossings.length || avoidable > baseline.avoidable
          || exceedsRouteBudget(baseline.budget, budget)) continue;
      const blocked = direct ? blockedLinkCount(next) : 0;
      if (fan) {
        if (spans.length >= baseline.spans.length - 32 || next.routes.some((route, i) =>
          fan.has(route.relation) && !shortFacingRoute(route.points, spans.spans[i].length))) continue;
      } else if (direct) {
        if (bends > baseline.bends || spans.length >= baseline.spans.length
            || blocked > oldBlocked
            || next.routes.some((route, index) => links.includes(route.relation) && spans.spans[index].bends)) continue;
      } else if (bends > baseline.bends || next.viewBox[axis] >= initial.viewBox[axis] * 0.8
          || next.viewBox[1 - axis] > (axis ? 1100 : 680)) continue;
      const nextScore = [crossings.length, direct ? blocked : fan ? spans.length : next.viewBox[axis],
        bends, spans.length, imbalance.score];
      if ((score && !betterScore(nextScore, score)) || !isValid()) continue;
      best = next;
      bestRouter = candidate;
      score = nextScore;
    }
    if (bestRouter) {
      router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
    }
    return best;
  }

  function reduceDenseCrossings(initial, beforeDirect, initialRouter = router) {
    let current = { next: initial, candidate: initialRouter };
    if (!automaticComposition || !whollyInferred || initial.titles.boundaries.length > 2
        || components.size < 5 || components.size > 16 || connections.length < 6 || connections.length > 24
        || connections.some(conn => conn.fromSide !== undefined || conn.toSide !== undefined)) return current;
    const pairs = measuredCrossingPairs(initial.routes);
    if (!pairs.length) return current;
    const baseline = measureCandidateScene(initial, pairs);
    const checkLabels = candidateLabelCheck(initial);
    const oldBlocked = beforeDirect && blockedLinkCount(initial);
    const straightened = beforeDirect && new Set(initial.routes.filter((route, i) =>
      baseline.spans.spans[i].bends === 0 && beforeDirect.routes[i].points.length > 2).map(route => route.relation));
    const scoreFor = ({ crossings, avoidable, bends, spans }) => [crossings.length, avoidable, bends, spans.length];
    current = { ...current, ...baseline };
    for (let step = 0; step < 3 && current.crossings.length; step++) {
      let best;
      let score = scoreFor(current);
      const maxWidth = Math.max(initial.viewBox[0], current.next.viewBox[0]);
      const proposals = denseTerminalCandidates(current.next, current.crossings, {
        limit: 16, refine: current.avoidable ? current.terminal : undefined,
      });
      for (const { boxes: moved, terminal, compactedSink } of proposals) {
        if (compactedSink && score[0] === 0) break;
        if (!preservesDirectedColumns(moved)) continue;
        const proposal = evaluateCandidateScene(refitBoxesToMargin(moved, boundsFor(moved)), {
          routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkEnclosures: true, checkLabels,
        });
        const { next, crossings, budget, spans, avoidable, area, imbalance, isValid } = proposal;
        const nextScore = scoreFor(proposal);
        const widthLimit = maxWidth + (!crossings.length && area <= baseline.area * 1.08 ? 48 : 0);
        if ((step === 0 && crossings.length >= pairs.length)
            || (compactedSink && crossings.length >= current.crossings.length) || next.viewBox[0] > widthLimit
            || avoidable > baseline.avoidable || exceedsRouteBudget(baseline.budget, budget)
            || imbalance.sunkenRoots > current.imbalance.sunkenRoots || !betterScore(nextScore, score)
            || (straightened && (blockedLinkCount(next) > oldBlocked
              || next.routes.some((route, i) => straightened.has(route.relation) && spans.spans[i].bends)))
            || !isValid()) continue;
        best = { ...proposal, terminal };
        score = nextScore;
      }
      if (!best) break;
      current = best;
    }
    return current;
  }

  function refineStructuredPlacement(finished) {
    const { next: initial } = finished;
    if (!inferredStructure || !automaticComposition || components.size > 16 || connections.length > 24) return finished;
    const baseline = measureCandidateScene(initial);
    if (!baseline.crossings.length) return finished;
    const checkLabels = candidateLabelCheck(initial);
    // Nested lanes may need the renderer's ordinary straight-shaft label
    // placement. The corners, arrowheads and other lanes still stay clear.
    const checkNestedLabels = candidateLabelCheck(initial, scene => drawnLabelProblems(scene, { allowOwnShaftMask: true }));
    const orderedLinks = columnGroups.flatMap(({ links }) => links);
    const scoreFor = ({ crossings, imbalance, area, bends, spans }, boxes) => [
      crossings.length,
      orderedLinks.filter(({ from, to }) => boxes.get(from).x + boxes.get(from).width > boxes.get(to).x).length,
      imbalance.score, area, bends, spans.length,
    ];
    let best = finished;
    let score = scoreFor(baseline, initial.boxes);
    const proposals = [
      ...[...sharedFrameTargetPlacements(initial, baseline.crossings)].map(boxes => ({ boxes })),
      ...spineShortcutCandidates(initial, baseline.crossings),
      ...columnGroups.flatMap(group => [...directedColumnCandidates(initial.boxes, inferredBoxes, group)]),
      ...(columnGroups.length ? [] : [...dualHubBipartiteCandidates(initial)]),
    ];
    for (const { boxes: moved, sideFor, portOrderFor } of proposals) {
      if (routedStructuredCandidates >= 8) break;
      if (!preservesDirectedColumns(moved) || !cardsHaveClearance(moved)) continue;
      const boxes = moved === initial.boxes ? moved : refitBoxesToMargin(moved, boundsFor(moved));
      routedStructuredCandidates += 1;
      const proposal = evaluateCandidateScene(boxes, {
        routingOptions: { separateRuns: true, sideFor, portOrderFor },
        checkDesktopFloor: true, checkEnclosures: true, checkLabels: portOrderFor ? checkNestedLabels : checkLabels,
      });
      const nextScore = scoreFor(proposal, proposal.next.boxes);
      if (exceedsRouteBudget(baseline.budget, proposal.budget)
          || !betterScore(nextScore, score) || !proposal.isValid()) continue;
      best = proposal;
      score = nextScore;
    }
    return best;
  }

  function balanceFanOutPlacement(initial, ordinary) {
    if (!automaticComposition || !whollyInferred || initial.titles.boundaries.length || components.size > 16
        || connections.some(conn => conn.fromSide !== undefined || conn.toSide !== undefined)) return ordinary;
    const pairs = measuredCrossingPairs(initial.routes);
    const initialImbalance = compositionImbalance(initial);
    if (!initialImbalance.score && pairs.length < 2) return ordinary;
    const positions = automaticComponentPositions(placementInput, undefined, { balanceFanOut: true });
    const boxes = new Map(sizedComponents.map(([component, size]) =>
      [component.id, measureComponent(component, size, positions)]));
    if ([...boxes].every(([id, box]) => box.x === initial.boxes.get(id).x && box.y === initial.boxes.get(id).y)) {
      return ordinary;
    }
    const checkLabels = candidateLabelCheck(ordinary.next);
    const proposal = evaluateCandidateScene(boxes, {
      routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkLabels,
    });
    if (!proposal.isValid()) return ordinary;
    const reduced = proposal.crossings.length ? reduceDenseCrossings(proposal.next, undefined, proposal.candidate) : proposal;
    const balanced = reduced.next === proposal.next ? proposal : reduced;
    const { imbalance, budget, avoidable } = balanced;
    const improvesBalance = (initialImbalance.sunkenRoots > 0 && !imbalance.sunkenRoots)
      || (initialImbalance.leadingVoid > 0 && !imbalance.leadingVoid);
    const widthLimit = improvesBalance ? Math.max(initial.viewBox[0], 1060) : initial.viewBox[0];
    const ordinaryMetrics = ordinary.crossings ? ordinary : measureCandidateScene(ordinary.next);
    const scoreFor = ({ crossings, imbalance, avoidable, bends, spans }) =>
      [crossings.length, imbalance.sunkenRoots, Math.round(imbalance.leadingVoid * 1000), avoidable, bends, spans.length];
    if (balanced.next.viewBox[0] > widthLimit || avoidable > ordinaryMetrics.avoidable
        || exceedsRouteBudget(ordinaryMetrics.budget, budget)
        || !betterScore(scoreFor(balanced), scoreFor(ordinaryMetrics))) return ordinary;
    return balanced;
  }

  function harmonizeColumnWidths(finished) {
    const { next: initial } = finished;
    if (!automaticComposition || !whollyInferred || components.size < 2 || components.size > 24
        || connections.some(conn => conn.fromSide !== undefined || conn.toSide !== undefined)) return finished;
    const authoredSizedIds = new Set(asArray(arch.components).filter(c => c.size).map(c => c.id));
    const comfortableWidthFor = box => {
      if (authoredSizedIds.has(box.id)) return box.width;
      const sublabelFont = scalableComponentText.test(box.sublabel ?? '')
        ? componentTextFit.sublabelScalable : componentTextFit.sublabelPreferred;
      return Math.min(256, Math.ceil(Math.max(
        128, box.width, minimumNodeTextWidth(box.sublabel, sublabelFont) + 18,
      ) / 8) * 8);
    };
    const sorted = [...initial.boxes.values()].sort((a, b) => a.cx - b.cx || a.y - b.y);
    const columns = [];
    for (const box of sorted) {
      const column = columns.at(-1);
      if (column && Math.abs(box.cx - column.cx) <= 6) {
        column.ids.push(box.id);
        column.cx = column.ids.reduce((sum, id) => sum + initial.boxes.get(id).cx, 0) / column.ids.length;
      } else {
        columns.push({ cx: box.cx, ids: [box.id] });
      }
    }
    const eligibleColumns = columns.filter(column => column.ids.length >= 2
      || column.ids.some(id => comfortableWidthFor(initial.boxes.get(id)) > initial.boxes.get(id).width));
    if (!eligibleColumns.length) return finished;

    const frames = initial.titles.boundaries;
    const widenColumn = (baseBoxes, ids, targetColWidth) => {
      const colSet = new Set(ids);
      const group = ids.map(id => baseBoxes.get(id));
      const others = [...baseBoxes.values()].filter(box => !colSet.has(box.id));
      const maxColWidth = targetColWidth ?? Math.max(...group.map(comfortableWidthFor));
      const updates = [];
      const peerNudges = new Map();
      for (const box of group) {
        if (authoredSizedIds.has(box.id) || box.width >= maxColWidth) continue;
        const desired = Math.min(maxColWidth, comfortableWidthFor(box) + 64);
        let limit = Math.min(desired, 2 * (box.cx - layout.margin));
        for (const other of others) {
          if (other.y + other.height + 12 <= box.y || box.y + box.height + 12 <= other.y) continue;
          const currentOther = peerNudges.get(other.id) ?? other;
          let available = 2 * (Math.abs(currentOther.cx - box.cx) - currentOther.width / 2 - 28);
          if (ids.length >= 2 && available < desired && desired - available <= 40) {
            const dir = currentOther.cx < box.cx ? -1 : 1;
            const shift = Math.ceil((desired - available) / 2);
            const nx = currentOther.x + dir * shift;
            const nudged = { ...currentOther, x: nx, cx: nx + currentOther.width / 2 };
            if (nx >= layout.margin
                && ![...baseBoxes.values()].some(peer => peer.id !== other.id && !colSet.has(peer.id) && rectsOverlap(peer, nudged, 28))
                && !frames.some(frame => !frame.wraps.includes(other.id) && rectsOverlap(frame, nudged, 12))) {
              peerNudges.set(other.id, nudged);
              available = desired;
            }
          }
          limit = Math.min(limit, available);
        }
        for (const frame of frames) {
          if (frame.wraps.includes(box.id)) continue;
          if (frame.y + frame.height + 12 <= box.y || box.y + box.height + 12 <= frame.y) continue;
          if (box.cx <= frame.x) limit = Math.min(limit, 2 * (frame.x - box.cx - 12));
          else if (box.cx >= frame.x + frame.width) limit = Math.min(limit, 2 * (box.cx - frame.x - frame.width - 12));
        }
        const width = Math.floor(limit / 8) * 8;
        if (width > box.width) updates.push({ ...box, x: box.cx - width / 2, width });
      }
      return updates.length ? [...updates, ...peerNudges.values()] : [];
    };

    const tryMoved = (currentFinished, moved) => {
      const cur = currentFinished.next;
      const base = currentFinished.crossings ? currentFinished : measureCandidateScene(cur);
      const oldCorridors = corridorMeasures(cur);
      const oldDebt = spacingDebt(cur);
      const oldLabels = new Map(cur.labels.map(label => [label.relation, label]));
      const labelSlots = new Set(cur.routes.filter(route => labelBesideStraightShaft(route, oldLabels.get(route.relation)))
        .map(route => route.relation));
      const bounds = boundsFor(moved);
      if (frameEnclosures(moved, bounds).length) return null;
      const proposal = evaluateCandidateScene(moved, {
        bounds, routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkEnclosures: true,
        checkLabels: candidateLabelCheck(cur),
      });
      const { next, crossings, budget, bends, avoidable, isValid } = proposal;
      const corridors = corridorMeasures(next);
      const newLabels = new Map(next.labels.map(label => [label.relation, label]));
      if (crossings.length > base.crossings.length || addsCrossings(base.crossings, crossings)
          || bends > base.bends || avoidable > base.avoidable
          || exceedsRouteBudget(base.budget, budget)
          || spacingDebt(next).portDebt > oldDebt.portDebt + 0.0001
          || corridors.border > oldCorridors.border + 0.0001
          || next.routes.some((route, index) => (cur.routes[index].points.length === 2 && route.points.length > 2)
            || (labelSlots.has(route.relation) && !labelBesideStraightShaft(route, newLabels.get(route.relation))))
          || !isValid()) return null;
      return proposal;
    };

    const draft = new Map(initial.boxes);
    let changedCount = 0;
    for (const { ids } of eligibleColumns) {
      const updates = widenColumn(draft, ids);
      if (!updates.length) continue;
      changedCount += 1;
      for (const box of updates) draft.set(box.id, box);
    }
    if (!changedCount) return finished;
    if (changedCount > 1) {
      const combined = tryMoved(finished, draft);
      if (combined) return combined;
    }
    let current = finished;
    for (const { ids } of eligibleColumns) {
      const tiers = [...new Set(ids.flatMap(id => {
        const box = current.next.boxes.get(id);
        return [comfortableWidthFor(box), box.width];
      }))].sort((a, b) => b - a);
      for (const tier of tiers) {
        const updates = widenColumn(current.next.boxes, ids, tier);
        if (!updates.length) continue;
        const moved = new Map(current.next.boxes);
        for (const box of updates) moved.set(box.id, box);
        const accepted = tryMoved(current, moved);
        if (accepted) {
          current = accepted;
          break;
        }
      }
    }
    return current;
  }

  function compactLateralSubtrees(initial) {
    if (!automaticComposition || !whollyInferred || components.size > 16 || connections.length > 24
        || connections.some(conn => conn.fromSide !== undefined || conn.toSide !== undefined)) return initial;
    let current = initial;
    for (let step = 0; step < 2; step += 1) {
      const proposals = [];
      for (const proposal of pendantSubtreeCandidates(current)) {
        proposals.push(proposal);
        if (proposals.length === 8) break;
      }
      if (!proposals.length) break;
      const baseline = measureCandidateScene(current);
      const oldCorridors = corridorMeasures(current);
      const oldLabels = new Map(current.labels.map(label => [label.relation, label]));
      const labelSlots = new Set(current.routes.filter(route => labelBesideStraightShaft(route, oldLabels.get(route.relation)))
        .map(route => route.relation));
      const checkLabels = candidateLabelCheck(current);
      let best = current;
      let bestRouter;
      let bestScore = [baseline.crossings.length, baseline.bends, baseline.spans.length];
      for (const { boxes: moved } of proposals) {
        const boxes = refitBoxesToMargin(moved, boundsFor(moved));
        const bounds = boundsFor(boxes);
        if (frameEnclosures(boxes, bounds).length) continue;
        const { candidate, next, crossings, budget, spans, bends, avoidable, area, isValid } = evaluateCandidateScene(boxes, {
          bounds, routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkEnclosures: true, checkLabels,
        });
        const corridors = corridorMeasures(next);
        const newLabels = new Map(next.labels.map(label => [label.relation, label]));
        const score = [crossings.length, bends, spans.length];
        const maxArea = baseline.area * (bends < baseline.bends ? 1.04 : 1.0001);
        if (crossings.length > baseline.crossings.length || addsCrossings(baseline.crossings, crossings)
            || bends > baseline.bends || avoidable > baseline.avoidable
            || spans.length > baseline.spans.length - 32 || area > maxArea
            || spans.spans.some((span, i) => span.length > baseline.spans.spans[i].length + 64)
            || exceedsRouteBudget(baseline.budget, budget)
            || corridors.border > oldCorridors.border + 0.0001
            || next.routes.some((route, i) => (current.routes[i].points.length === 2 && route.points.length > 2)
              || (labelSlots.has(route.relation) && !labelBesideStraightShaft(route, newLabels.get(route.relation))))
            || !betterScore(score, bestScore) || !isValid()) continue;
        best = next;
        bestRouter = candidate;
        bestScore = score;
      }
      if (!bestRouter) break;
      router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
      current = best;
    }
    return current;
  }

  const compactedComposition = compactLateralSubtrees(compactJunctions(reserveFacingLabelSpace(improveFrameLanes(
    alignNearlyFacingCards(simplifyFinishedComposition(placedComposition)),
  ))));
  const structuredReflow = reflowSmallDiagrams(compactedComposition);
  const directReflow = reflowSmallDiagrams(structuredReflow, { direct: true });
  // Keep a coordinated column or fold intact. A direct shortcut only protects
  // the links it straightened and the number of remaining blocked links.
  const settledComposition = structuredReflow === compactedComposition
    ? balanceFanOutPlacement(directReflow,
      reduceDenseCrossings(directReflow, directReflow !== structuredReflow ? structuredReflow : undefined))
    : { next: directReflow, candidate: router };

  function preservesEdgeBudgets(before, after) {
    const budgets = new Map(before.routes.map(route => [route.relation, sceneBudget([route])]));
    return after.routes.every(route => budgets.has(route.relation)
      && !exceedsRouteBudget(budgets.get(route.relation), sceneBudget([route])));
  }

  function finishedLabelCheck(scene) {
    return candidateLabelCheck(scene, next => drawnLabelProblems(next, { checkDrawnOwnership: true, checkTitleStrokes: true }));
  }

  function retryCompactFanOut(finished) {
    const { next: initial } = finished;
    if (!automaticComposition || !whollyInferred) return finished;
    const oldBudget = sceneBudget(initial.routes);
    if (!oldBudget.routesOverSuggestedBends) return finished;
    const proposal = evaluateCandidateScene(initial.boxes, {
      routingOptions: { ...initial.routingOptions, separateRuns: true, compactFanOutChannels: true },
      checkDesktopFloor: true, checkEnclosures: true, checkRoundedComponents: true, tryIncidentRepairs: true,
      checkLabels: finishedLabelCheck(initial),
    });
    if (exceedsRouteBudget(oldBudget, proposal.budget)
        || (proposal.budget.routesOverSuggestedBends === oldBudget.routesOverSuggestedBends
          && proposal.bends >= junctionBends(initial).bends)
        || addsCrossings(measuredCrossingPairs(initial.routes), proposal.crossings)
        || !preservesEdgeBudgets(initial, proposal.next) || !proposal.isValid()) return finished;
    return proposal;
  }

  function freeLoopSpine(finished) {
    const { next: initial, candidate } = finished;
    if (!automaticPositions || !connections.some(conn => conn.from === conn.to)) return finished;
    const conflicts = candidate.loopSpineConflicts();
    if (!conflicts.length) return finished;
    const proposal = evaluateCandidateScene(initial.boxes, {
      routingOptions: { ...initial.routingOptions, moveLoopsFromSpine: true },
      checkDesktopFloor: true, checkEnclosures: true, checkRoundedComponents: true, checkLabels: finishedLabelCheck(initial),
    });
    const clearsSpine = conflicts.some(({ conn, endpoint, loop }) => {
      const { fromSide, toSide } = proposal.candidate.connectionSides(loop);
      return fromSide === toSide && fromSide !== 'top'
        && proposal.candidate.connectionEndpointSide(conn, endpoint) === 'top';
    });
    if (proposal.candidate.loopSpineConflicts().length >= conflicts.length
        || !clearsSpine
        || addsCrossings(measuredCrossingPairs(initial.routes), proposal.crossings)
        || !preservesEdgeBudgets(initial, proposal.next) || !proposal.isValid()) return finished;
    return proposal;
  }

  function* crossingSidePreferences(crossings, candidate, allowExplicitAuto = true) {
    for (const conn of new Set(crossings.flat())) {
      if (!hasAutomaticRouteGeometry(conn)) continue;
      for (const [endpoint, field] of [['source', 'fromSide'], ['target', 'toSide']]) {
        if (conn[field] && (!allowExplicitAuto || conn[field] !== 'auto')) continue;
        const current = candidate.connectionEndpointSide(conn, endpoint);
        for (const side of ['right', 'bottom', 'left', 'top']) {
          if (side !== current) yield (other, end) => other === conn && end === endpoint ? side : undefined;
        }
      }
    }
  }

  function refineAuthoredSidePlacement(initial, initialRouter) {
    let best = { next: initial, candidate: initialRouter };
    if (!whollyInferred || components.size > 16 || connections.length > 24 || rawBoundaries.length > 6
        || !connections.every(conn => canRoute(conn) && hasAutomaticRouteGeometry(conn)
          && !hasAuthoredLabelPlacement(conn))
        || !connections.some(conn => ['fromSide', 'toSide'].some(key => conn[key] && conn[key] !== 'auto'))) return best;
    const crossings = measuredCrossingPairs(initial.routes);
    const perpendicularDebt = overBudgetPerpendicularRoutes(initial.routes);
    if (!crossings.length && !perpendicularDebt.length) return best;
    const baseline = measureCandidateScene(initial, crossings);
    const checkLabels = finishedLabelCheck(initial);
    const score = scene => [scene.crossings.length, scene.budget.routesOverSuggestedBends, scene.spans.length];
    best = { ...best, ...baseline };
    const acceptable = proposal => !exceedsRouteBudget(baseline.budget, proposal.budget)
      && preservesEdgeBudgets(initial, proposal.next) && proposal.isValid();
    const frames = initial.titles.boundaries;
    const routePlacementCandidate = boxes => {
      routedAuthoredSideCandidates += 1;
      return evaluateCandidateScene(boxes, {
        routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkEnclosures: true, checkRoundedComponents: true, checkLabels,
      });
    };
    if (crossings.length) {
      const affected = new Set(crossings.flat().flatMap(({ from, to }) => [from, to]));
      const moves = [];
      for (const proposals of [crossingPlacementCandidates(initial.boxes, connections, frames, crossings),
        frameAttachmentCandidates(initial.boxes, connections, frames, crossings)]) {
        for (const moved of proposals) {
          if (moves.length === 6) break;
          moves.push(moved);
        }
      }
      moves.push(...frameLanePlacements(initial, connections, affected, boundsFor).slice(0, 4));
      for (const moved of moves) {
        const proposal = routePlacementCandidate(refitBoxesToMargin(moved, boundsFor(moved)));
        if (betterScore(score(proposal), score(best)) && acceptable(proposal)) best = proposal;
      }
    }
    const sideBaseline = best;
    let attempts = 12;
    for (const sideFor of crossingSidePreferences(sideBaseline.crossings, sideBaseline.candidate)) {
      if (!attempts-- || !best.crossings.length) break;
      routedAuthoredSideCandidates += 1;
      const proposal = evaluateCandidateScene(sideBaseline.next.boxes, {
        routingOptions: { separateRuns: true, sideFor }, checkDesktopFloor: true, checkEnclosures: true, checkRoundedComponents: true, checkLabels,
      });
      if (proposal.crossings.length < best.crossings.length && acceptable(proposal)) best = proposal;
    }
    const foldScore = scene => [scene.crossings.length, scene.budget.routesOverSuggestedBends, scene.bends, scene.spans.length];
    let foldAttempts = 6;
    for (const moved of perpendicularSideFoldCandidates(initial, perpendicularDebt)) {
      if (!foldAttempts--) break;
      const proposal = routePlacementCandidate(refitBoxesToMargin(moved, boundsFor(moved)));
      if (betterScore(foldScore(proposal), foldScore(best))
          && !addsCrossings(crossings, proposal.crossings) && acceptable(proposal)) best = proposal;
    }
    const swapBaseline = best;
    let swapAttempts = 6;
    for (const moved of coordinatedFrameSwapCandidates(swapBaseline.next.boxes, connections,
      swapBaseline.next.titles.boundaries, swapBaseline.crossings)) {
      if (!swapAttempts-- || !best.crossings.length) break;
      const proposal = routePlacementCandidate(moved);
      if (proposal.crossings.length < best.crossings.length && !addsCrossings(swapBaseline.crossings, proposal.crossings)
          && preservesEdgeBudgets(swapBaseline.next, proposal.next) && acceptable(proposal)) best = proposal;
    }
    return best;
  }

  function pinnedLabelsPreserved(before, after, { preserveOwnership = false } = {}) {
    const nextLabels = new Map(after.labels.map(label => [label.relation, label]));
    const paths = scene => new Map(scene.routes.map(({ relation, points }) =>
      [relation, prepareCrossingPath(roundedPathSegments(points, 8))]));
    const oldPaths = paths(before);
    const newPaths = paths(after);
    return before.labels.every(label => {
      if (label.relation.labelAt === undefined) return true;
      const next = nextLabels.get(label.relation);
      if (!next || JSON.stringify([next.lx, next.ly]) !== JSON.stringify([label.lx, label.ly])) return false;
      const own = drawnPathRectClearance(oldPaths.get(label.relation), label);
      if (own <= 20 || preserveOwnership) {
        const nextOwn = drawnPathRectClearance(newPaths.get(label.relation), next);
        if (own <= 20 && nextOwn > own + 0.0001) return false;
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
        if (gap < own && drawnPathRectClearance(newPaths.get(relation), next, gap + 0.0001) + 0.0001 < gap) return false;
      }
      return true;
    });
  }

  function reducePinnedLabelCrossings(initial, initialRouter) {
    let best = { next: initial, candidate: initialRouter };
    if (!auto || components.size > 16 || connections.length > 24
        || !connections.some(conn => conn.labelAt !== undefined)) return best;
    const crossings = measuredCrossingPairs(initial.routes);
    if (!crossings.length) return best;
    const diagnosticCode = ({ code, message }) =>
      message.startsWith('[composition/desktop-readability]') ? 'composition/desktop-readability' : code;
    const errors = new Set(sceneValidationDiagnostics(initial, initialRouter)
      .filter(diagnostic => diagnostic.severity === 'error').map(diagnosticCode));
    if ([...errors].some(code => code !== 'composition/desktop-readability')) return best;
    const baselineBudget = sceneBudget(initial.routes);
    const checkLabels = finishedLabelCheck(initial);
    const bounds = boundsFor(initial.boxes);
    const authored = initial.routes.filter(({ relation }) => !hasAutomaticRouteGeometry(relation));
    let bestCrossings = crossings;
    let attempts = 12;
    for (const sideFor of crossingSidePreferences(crossings, initialRouter, false)) {
      if (!attempts-- || !bestCrossings.length) break;
      const routingOptions = { ...initial.routingOptions, sideFor };
      const candidate = makeRouter(initial.boxes, bounds, routingOptions);
      const composed = resolveConnectionComposition(initial.boxes, candidate.pathFor, bounds, initial);
      const next = finishAutomaticLabels(composed, true, { canMove: label => label.relation.labelAt === undefined });
      const nextCrossings = measuredCrossingPairs(next.routes);
      if (nextCrossings.length >= bestCrossings.length || addsCrossings(bestCrossings, nextCrossings)
          || exceedsRouteBudget(baselineBudget, sceneBudget(next.routes)) || !preservesEdgeBudgets(initial, next)
          || authored.some(route => JSON.stringify(candidate.pathFor(route.relation).points) !== JSON.stringify(route.points))
          || !candidate.planIsClear(next.viewBox, { checkProvisionalLabels: false, checkRoundedComponents: true })
          || !checkLabels(next) || !pinnedLabelsPreserved(initial, next)
          || !validatesCandidateScene(next, candidate, diagnostic =>
            diagnostic.severity !== 'error' || errors.has(diagnosticCode(diagnostic)))) continue;
      best = { next, candidate };
      bestCrossings = nextCrossings;
    }
    return best;
  }

  const structuredPlacement = freeLoopSpine(refineStructuredPlacement(harmonizeColumnWidths(settledComposition)));
  const authoredSides = refineAuthoredSidePlacement(structuredPlacement.next, structuredPlacement.candidate);
  const { next: placedRoutes, candidate: compositionRouter } = reducePinnedLabelCrossings(authoredSides.next, authoredSides.candidate);
  // Preserve the routing contract of manually placed diagrams.
  // Run incident repairs after placement so they cannot change how boxes are ranked.
  const finishedRoutes = auto
    ? simplifyFinishedComposition(placedRoutes, compositionRouter, { tryIncidentRepairs: true })
    : placedRoutes;
  const finished = { next: finishedRoutes, candidate: compositionRouter };
  function refineAuthoredFaceOrder(finished) {
    if (!whollyInferred || components.size > 16 || connections.length > 24
        || connections.some(conn => !canRoute(conn) || !hasAutomaticRouteGeometry(conn)
          || hasAuthoredLabelPlacement(conn))
        || !connections.some(({ fromSide, toSide }) =>
          [fromSide, toSide].every(side => side && side !== 'auto'))) return finished;
    let best = finished;
    let attempts = 12;
    while (attempts > 0) {
      const initial = best.next;
      const measured = best === finished
        ? measureCandidateScene(initial, measuredCrossingPairs(initial.routes, { countAll: true })) : best;
      if (!measured.budget.routesOverSuggestedBends) break;
      const checkLabels = finishedLabelCheck(initial);
      const placements = authoredFacePlacementCandidates(initial);
      while (attempts > 0) {
        const { value: boxes, done } = placements.next();
        if (done) break;
        attempts -= 1;
        routedAuthoredSideCandidates += 1;
        const proposal = evaluateCandidateScene(boxes, {
          routingOptions: { ...initial.routingOptions, separateRuns: true }, checkDesktopFloor: true,
          checkEnclosures: true, checkRoundedComponents: true, tryIncidentRepairs: true, countAllCrossings: true, checkLabels,
        });
        if (proposal.budget.routesOverSuggestedBends >= measured.budget.routesOverSuggestedBends
            || proposal.budget.routesOverSuggestedStretch > measured.budget.routesOverSuggestedStretch
            || proposal.budget.shortInteriorSegmentCount > measured.budget.shortInteriorSegmentCount
            || proposal.budget.microSegmentCount > measured.budget.microSegmentCount
            || addsCrossings(measured.crossings, proposal.crossings)
            || proposal.next.viewBox.some((size, axis) => size > initial.viewBox[axis])
            || proposal.spans.length > measured.spans.length + 0.0001
            || proposal.spans.longest > measured.spans.longest + 0.0001
            || !preservesEdgeBudgets(initial, proposal.next) || !proposal.isValid()) continue;
        if (best.next !== initial && !betterScore(
          [proposal.budget.routesOverSuggestedBends, proposal.spans.length],
          [best.budget.routesOverSuggestedBends, best.spans.length])) continue;
        best = proposal;
      }
      if (best.next === initial) break;
    }
    return best;
  }
  function routesObscuringPinnedLabels(scene, pins) {
    return scene.routes.flatMap(({ relation, points }) => {
      if (!hasAutomaticRouteGeometry(relation)) return [];
      const path = prepareCrossingPath(roundedPathSegments(points, 8));
      const clearance = pinnedLabelClearance(relation);
      const blocked = pins.filter(pin => pin.relation !== relation
        && drawnPathViolatesClearance(path, pin, clearance));
      return blocked.length ? [{ relation, points, blocked }] : [];
    });
  }

  function* pinnedLabelTranslations(blockedRoutes) {
    const offsets = [[0, 0], [0, 0]];
    for (const { relation, points, blocked } of blockedRoutes) {
      for (const { index, axis, low, high, clearance } of pinnedLabelLaneObstacles(relation, points, blocked)) {
        const lane = points[index][axis];
        offsets[axis][0] = Math.min(offsets[axis][0], Math.floor(low - clearance - lane));
        offsets[axis][1] = Math.max(offsets[axis][1], Math.ceil(high + clearance - lane));
      }
    }
    // Try the smallest move first. A small perpendicular shift can keep the
    // displaced frame or a second lane clear of a fixed mask.
    const moves = offsets.flatMap(([negative, positive], axis) =>
      [negative, positive].filter(delta => delta !== 0 && Math.abs(delta) <= 64).flatMap(delta =>
        [0, -8, 8].map(cross => axis === 0 ? [delta, cross] : [cross, delta])));
    yield* moves.sort(([ax, ay], [bx, by]) => Math.hypot(ax, ay) - Math.hypot(bx, by));
  }

  function clearPinnedLabelRoutes(finished) {
    const { next: initial, candidate: initialRouter } = finished;
    if (!whollyInferred || components.size > 16 || connections.length > 24
        || connections.some(conn => conn.labelAt === undefined
          && ['labelDx', 'labelDy', 'labelSegment'].some(key => conn[key] !== undefined))) return finished;
    const pins = initial.labels.filter(label => label.relation.labelAt !== undefined);
    if (!pins.length) return finished;
    const blockedRoutes = routesObscuringPinnedLabels(initial, pins);
    if (!blockedRoutes.length) return finished;

    const crossings = measuredCrossingPairs(initial.routes, { countAll: true });
    const preservesComposition = next => !addsCrossings(crossings, measuredCrossingPairs(next.routes, { countAll: true }))
      && preservesEdgeBudgets(initial, next) && pinnedLabelsPreserved(initial, next);
    const bounds = boundsFor(initial.boxes);
    const pinIndices = new Set(pins.map(pin => String(pin.relationIndex)));
    const measureLabelProblems = (scene, pinnedOwnershipTieTolerance) => drawnLabelProblems(scene, {
      checkDrawnOwnership: true, checkTitleStrokes: true, pinnedOwnershipTieTolerance,
    });
    let initialProblems;
    const checkLabels = (scene, detachedPins) => {
      initialProblems ??= measureLabelProblems(initial, 0);
      const problems = measureLabelProblems(scene, 0.0001);
      for (const key of problems.keys()) {
        const [kind, index] = key.split('/');
        if ((kind !== 'ownership' && kind !== 'drawn-ownership') || !pinIndices.has(index)) continue;
        // Reject new ownership problems per pin and competing route, including ties.
        if (!initialProblems.has(key)) return false;
        if (detachedPins?.has(index)) problems.delete(key);
      }
      return preservesLabels(initialProblems, problems);
    };
    let best = finished;
    let remaining = new Set(blockedRoutes.map(({ relation }) => relation));
    let attempts = 8;
    for (const { relation, blocked } of blockedRoutes) {
      const previous = best.candidate;
      for (const path of previous.pinnedLabelRouteCandidates(relation, blocked, initial.viewBox, previous.pathFor)) {
        if (!attempts) break;
        attempts -= 1;
        const candidate = { ...previous, pathFor: conn => conn === relation ? path : previous.pathFor(conn) };
        const composed = resolveConnectionComposition(initial.boxes, candidate.pathFor, bounds, initial);
        const next = finishAutomaticLabels(composed, true);
        const stillBlocked = routesObscuringPinnedLabels(next, pins);
        if (stillBlocked.length >= remaining.size
            || stillBlocked.some(route => route.relation === relation || !remaining.has(route.relation))
            || !preservesComposition(next) || !checkLabels(next)) continue;
        if (!stillBlocked.length) {
          if (validatesCandidateScene(next, candidate)) return { next, candidate };
          continue;
        }
        best = { next, candidate };
        remaining = new Set(stillBlocked.map(route => route.relation));
        break;
      }
      if (attempts <= 0) break;
    }

    if (best !== finished && !validatesCandidateScene(best.next, best.candidate)) best = finished;
    if (rawBoundaries.some(boundary => boundary?.rect || boundary?.pos || boundary?.size)
        || initial.routes.some(({ relation }) => !hasAutomaticRouteGeometry(relation))) return best;
    // A compact plan can have several pinned masks across its routing lanes.
    // Translate the inferred arrangement while keeping nearby relationships
    // attached to their labels and preserving the rest of the label checks.
    const detachedPins = new Set(pins.filter(pin => {
      const { points } = initialRouter.pathFor(pin.relation);
      return drawnPathRectClearance(prepareCrossingPath(roundedPathSegments(points, 8)), pin, 20) > 20;
    }).map(pin => String(pin.relationIndex)));
    for (const [dx, dy] of pinnedLabelTranslations(blockedRoutes)) {
      if (routedPinnedLabelCandidates >= 8) break;
      const boxes = new Map([...initial.boxes].map(([id, box]) => [id, {
        ...box, x: box.x + dx, y: box.y + dy, cx: box.cx + dx, cy: box.cy + dy,
      }]));
      if ([...boxes.values()].some(box => box.x < 0 || box.y < 0)) continue;
      const translatedBounds = boundsFor(boxes);
      routedPinnedLabelCandidates += 1;
      const candidate = makeRouter(boxes, translatedBounds, initial.routingOptions);
      const composed = resolveConnectionComposition(boxes, candidate.pathFor, translatedBounds);
      const next = finishAutomaticLabels(composed, true);
      if (meetsDesktopTextFloor(next) && !frameEnclosures(boxes, next.titles.boundaries).length
          && candidate.planIsClear(next.viewBox, { checkProvisionalLabels: false, checkRoundedComponents: true })
          && !routesObscuringPinnedLabels(next, pins).length && preservesComposition(next)
          && checkLabels(next, detachedPins) && validatesCandidateScene(next, candidate)) return { next, candidate };
    }
    return best;
  }

  const refinedFaces = refineAuthoredFaceOrder(finished);
  const refinedRoutes = auto ? retryCompactFanOut(refinedFaces) : refinedFaces;
  const { next: composition, candidate: finishedRouter } = clearPinnedLabelRoutes(refinedRoutes);
  router = finishedRouter;
  for (const [id, box] of composition.boxes) components.set(id, box);
  const {
    titles: { boundaries }, labels: connectionLabels, viewBox,
  } = composition;
  const labelBoxes = new Map(connectionLabels.map(rect => [rect.relation, rect]));

  function componentContext(component) {
    const scopes = boundaries
      .filter((boundary) => asArray(boundary.wraps).includes(component.id))
      .sort((a, b) => (b.width * b.height) - (a.width * a.height))
      .map((boundary) => boundary.label);
    return scopes.length ? scopes.join(' › ') : i18nText(arch.meta.locale, 'node.context.architecture');
  }

  // ---- Validation: mechanical correctness, never layout taste -----------------
  function componentDiagnosticBox(component) {
    return {
      ...componentBox(component),
      x: component.x,
      y: component.y,
      ...(Array.isArray(component.pos) ? { pos: [...component.pos] } : {}),
    };
  }

  function validateArchitecture(originalScene = composition, candidate = router, {
    offerOverlapRepairs = discoverFixes, repairReferences, repairOverlaps,
  } = {}) {
    const { boxes: components, labels: connectionLabels, titles: resolvedBoundaryTitles, viewBox, routes } = originalScene;
    const { boundaries } = resolvedBoundaryTitles;
    const { connectionEndpointSide } = candidate;
    const pathFor = conn => canRoute(conn) ? candidate.pathFor(conn) : { points: [] };
    const compositionFrames = boundaries.map((boundary, index) => ({
      ...boundary,
      id: boundary.id || index,
      kind: boundary.kind || 'boundary',
      radius: boundary.kind === 'security-group' ? 8 : 12,
    }));
    const problems = [];
    const diagnostics = [];
    const quality = process.env.ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile;
    if (resolvedBoundaryTitles.readabilityProblem) {
      problems.push(resolvedBoundaryTitles.readabilityProblem);
    }
    if (components.size !== asArray(arch.components).length) {
      const duplicates = duplicateDeclarationDiagnostics('architecture', 'components', arch.components, () => 'Component ids must be unique.');
      diagnostics.push(...duplicates);
      problems.push(...duplicates.map(({ message }) => message));
    }
    if (grid) {
      validateGridPlacement(arch, grid, problems);
    }

    const componentIndexById = new Map(sizedComponents.map(([c], index) => [c.id, index]));
    for (const c of components.values()) {
      const compIndex = componentIndexById.get(c.id);
      if (!isFinitePoint(c.x, c.y, c.width, c.height)) {
        const needsFreePos = !grid && !automaticPositions && (!Array.isArray(c.pos) || c.pos.length !== 2);
        const message = needsFreePos
          ? `Component "${c.id}" must include pos [x, y] when layout.mode is omitted (free placement).`
          : `Component "${c.id}" has non-finite pos/size — pos and size must be [number, number].`;
        let path = `/components/${compIndex}`;
        let fix = grid
          ? `Set row and col or a finite [x, y] pos array on component "${c.id}".`
          : `Add a finite [x, y] pos array on component "${c.id}".`;
        if (!needsFreePos) {
          if (c.pos !== undefined && (!Array.isArray(c.pos) || !isFinitePoint(c.x, c.y))) {
            path += '/pos';
            fix = `Set the pos of component "${c.id}" to a finite [x, y] array.`;
          } else if (c.size !== undefined && !isFinitePoint(c.width, c.height)) {
            path += '/size';
            fix = `Set the size of component "${c.id}" to a finite [width, height] array with positive values.`;
          }
        }
        diagnostics.push({
          code: 'architecture/non-finite-component-geometry', severity: 'error', message,
          subject: { diagramType: 'architecture', nodeId: c.id, path },
          evidence: { pos: c.pos ?? null, size: [c.width, c.height] },
          supportedFixes: [fix],
        });
        problems.push(message);
        continue;
      }
      if (c.width <= 0 || c.height <= 0) {
        const message = `Component "${c.id}" has invalid size ${c.width}x${c.height} — width and height must be greater than 0.`;
        diagnostics.push({
          code: 'architecture/invalid-component-size', severity: 'error', message,
          subject: { diagramType: 'architecture', nodeId: c.id, path: `/components/${compIndex}/size` },
          evidence: { width: c.width, height: c.height },
          supportedFixes: [`set component "${c.id}" width and height to values greater than 0`],
        });
        problems.push(message);
        continue;
      }
      if (c.x < 0 || c.y < 0 || c.x + c.width > viewBox[0] || c.y + c.height > viewBox[1]) {
        const message = `Component "${c.id}" falls outside the viewBox ${viewBox[0]}x${viewBox[1]} — adjust pos/size or set a larger meta.viewBox.`;
        const overflow = {
          left: Math.max(0, -c.x),
          top: Math.max(0, -c.y),
          right: Math.max(0, c.x + c.width - viewBox[0]),
          bottom: Math.max(0, c.y + c.height - viewBox[1]),
        };
        const widerThanCanvas = overflow.left > 0 && overflow.right > 0;
        const tallerThanCanvas = overflow.top > 0 && overflow.bottom > 0;
        const supportedFixes = [];
        // Move by exactly the overflow: it lands the edge flush (x + (-x) is exact
        // in IEEE 754), while a rounded-up move pushes the opposite edge past a
        // tight canvas and a rounded-down one leaves the overflow in place. When
        // the component is larger than the canvas, the move must shrink it too.
        if (overflow.left > 0) {
          const shrink = Math.max(0, c.width - viewBox[0]);
          supportedFixes.push(shrink > 0
            ? `move component "${c.id}" right by ${overflow.left}px and shrink its width by at least ${shrink}px`
            : `move component "${c.id}" right by ${overflow.left}px`);
        }
        if (overflow.top > 0) {
          const shrink = Math.max(0, c.height - viewBox[1]);
          supportedFixes.push(shrink > 0
            ? `move component "${c.id}" down by ${overflow.top}px and shrink its height by at least ${shrink}px`
            : `move component "${c.id}" down by ${overflow.top}px`);
        }
        if ((overflow.right > 0 && !widerThanCanvas) || (overflow.bottom > 0 && !tallerThanCanvas)) {
          const coveredWidth = overflow.right > 0 && !widerThanCanvas ? Math.ceil(c.x + c.width) : viewBox[0];
          const coveredHeight = overflow.bottom > 0 && !tallerThanCanvas ? Math.ceil(c.y + c.height) : viewBox[1];
          supportedFixes.push(`set meta.viewBox to at least [${Math.max(viewBox[0], coveredWidth)}, ${Math.max(viewBox[1], coveredHeight)}]`);
        }
        diagnostics.push({
          code: 'layout/component-out-of-bounds', severity: 'error', message,
          subject: { diagramType: 'architecture', nodeId: c.id },
          evidence: { bounds: componentDiagnosticBox(c), viewBox: [...viewBox], overflow },
          supportedFixes,
        });
        problems.push(message);
      }
      const inferredSize = auto && !c.size;
      const estLabelW = inferredSize ? minimumNodeTextWidth(c.label, 8) : textUnits(c.label) * 6.6;
      const labelAvailableW = inferredSize ? availableNodeTextWidth(brandLabelFitWidth(c, c.width)) : c.width + 8;
      if (estLabelW > labelAvailableW) {
        const minimumExplicitWidth = Math.ceil(Math.max(
          textUnits(c.label) * 6.6 - 8,
          minimumNodeTextWidth(c.label, 8) + (c.width - brandLabelFitWidth(c, c.width)) + nodeTextFit.horizontalPadding,
        ));
        const message = inferredSize
          ? `Label "${c.label}" needs ~${Math.ceil(estLabelW)}px at the 8px legible minimum, but component "${c.id}" provides ${labelAvailableW}px — shorten the label or provide a wider size.`
          : `Label "${c.label}" (~${Math.round(estLabelW)}px) is wider than component "${c.id}" (${c.width}px) — shorten the label or widen size.`;
        diagnostics.push({
          code: 'architecture/component-label-overflow', severity: 'error', message,
          subject: { diagramType: 'architecture', nodeId: c.id },
          evidence: inferredSize
            ? { text: c.label, minimumFontPx: 8, requiredWidthPx: Math.ceil(estLabelW), availableWidthPx: labelAvailableW }
            : { text: c.label, estimatedWidthPx: Math.round(estLabelW), availableWidthPx: c.width },
          supportedFixes: [
            `shorten component "${c.id}" label "${c.label}" while preserving its meaning`,
            inferredSize
              ? `or set component "${c.id}" size to [${minimumExplicitWidth}, ${c.height}]`
              : `or widen component "${c.id}" to at least ${Math.ceil(estLabelW - 8)}px`,
          ],
        });
        problems.push(message);
      }
      const brandRailProblem = brandTopRailProblem(c, c.width, 8, 'Component');
      if (brandRailProblem) problems.push(brandRailProblem);
      if (quality === 'showcase' && !componentTextRows(c, resolveNodeDrilldowns(c)).fits) {
        const minimumHeight = Math.max(Math.ceil(c.height + 1), 60);
        const message = `Component "${c.id}" cannot fit its text legibly in its ${c.width} × ${c.height}px card — increase its height to ${minimumHeight}px and leave room around its routes.`;
        problems.push(message);
        diagnostics.push({
          code: 'architecture/component-text-height', severity: 'error', message,
          subject: { diagramType: 'architecture', nodeId: c.id },
          evidence: { bounds: componentDiagnosticBox(c), recommendedHeightPx: minimumHeight },
          supportedFixes: [`set component "${c.id}" size to [${c.width}, ${minimumHeight}]`],
        });
      }
      // sublabel and tag render as single unwrapped <text> elements; shrink-to-fit
      // handles the ordinary case, this rejects what it cannot rescue.
      const availableTextW = availableNodeTextWidth(c.width);
      for (const [field, value, minimum] of [
        ['Sublabel', c.sublabel, componentTextFit.sublabelMinimum],
        ['Tag', c.tag, componentTextFit.tagMinimum],
      ]) {
        if (!value) continue;
        const minimumW = minimumNodeTextWidth(value, minimum);
        if (minimumW > availableTextW) {
          const fieldKey = field.toLowerCase();
          const message = `${field} "${value}" needs ~${Math.ceil(minimumW)}px at the ${minimum}px legible minimum, but component "${c.id}" provides ${availableTextW}px — shorten the ${fieldKey} or widen size.`;
          diagnostics.push({
            code: `architecture/component-${fieldKey}-overflow`, severity: 'error', message,
            subject: { diagramType: 'architecture', nodeId: c.id },
            evidence: { text: value, minimumFontPx: minimum, requiredWidthPx: Math.ceil(minimumW), availableWidthPx: availableTextW },
            supportedFixes: [
              `shorten component "${c.id}" ${fieldKey} "${value}" while preserving its meaning`,
              `or widen component "${c.id}" so the ${fieldKey} keeps at least ${Math.ceil(minimumW)}px of text width at the ${minimum}px legible minimum`,
            ],
          });
          problems.push(message);
        }
      }
    }

    // Component overlap — the highest-traffic hand-placement failure mode.
    const list = [...components.values()];
    const diagnosticBoxes = list.map(componentDiagnosticBox);
    const formattedBoxes = list.map(formatRect);
    const finiteComponentGeometry = list.every(({ x, y, width, height }) => isFinitePoint(x, y, width, height));
    const routableConnections = connections.filter(canRoute);
    const checkReadability = quality === 'showcase';
    const requestedMinimumTextPx = arch.meta?.viewBox ? null : readerMinimumTextPx;
    const reflowAutoPositions = auto && list.some(box => !box.pos);
    const legendMustFit = arch.meta?.legend !== undefined
      || (offerOverlapRepairs && finiteComponentGeometry && architectureLegendEntries.length > 0
        && legendFits(originalScene, pathFor));
    const needsScene = routableConnections.length || asArray(arch.boundaries).length
      || legendMustFit || checkReadability || reflowAutoPositions;
    const probeScene = list.length <= 24 && connections.length <= 48;
    const probeBoxSeparation = offerOverlapRepairs && finiteComponentGeometry && list.length <= 64
      && (probeScene || (!auto && !grid && !needsScene));
    const pairKey = (from, to) => JSON.stringify(from < to ? [from, to] : [to, from]);
    const connectedPairKeys = new Set();
    const viaEndpointIds = new Set();
    for (const { from, to, via } of connections) {
      connectedPairKeys.add(pairKey(from, to));
      if (via?.length) {
        viaEndpointIds.add(from);
        viaEndpointIds.add(to);
      }
    }
    // Inferred and grid-owned positions lack an authored pos. Fixed waypoints
    // also pin their endpoints because moving either can invalidate the route.
    const movable = box => box.pos && !viaEndpointIds.has(box.id);
    const touches = (conn, box) => conn.from === box.id || conn.to === box.id;
    const problemKey = ({ code, subject, message }) => JSON.stringify([code, subject, message]);
    let baselineProblems, baselineArrowheadMasks;
    const improvesValidation = candidateProblems => {
      // Compare with overlap repairs disabled so suggestions cannot change the messages.
      if (!baselineProblems) {
        const originalProblems = sceneValidationDiagnostics(originalScene, candidate);
        baselineProblems = { count: originalProblems.length, keys: new Set(originalProblems.map(problemKey)) };
      }
      return candidateProblems.length < baselineProblems.count
        && candidateProblems.every(problem => baselineProblems.keys.has(problemKey(problem)));
    };
    let remainingBoxSeparationPairs = 16;
    let remainingOverlapRouteProbes = 8;
    const maxReportedOverlapPairs = 256;
    const proposedMove = repairOverlaps && new Map();
    let totalOverlaps = 0;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (rectsOverlap(list[i], list[j], 8)) {
          totalOverlaps += 1;
          if (totalOverlaps > maxReportedOverlapPairs) continue;
          const a = list[i], b = list[j];
          const probePair = probeBoxSeparation && remainingBoxSeparationPairs > 0
            && (!needsScene || remainingOverlapRouteProbes > 0);
          const connected = probePair && connectedPairKeys.has(pairKey(a.id, b.id));
          const gap = connected ? minimumConnectionDistance : 8;
          const otherSide = (stationary, moving) => [
            { pos: [Math.floor(stationary.x - moving.width - gap), Math.round(moving.y)], relation: `left of "${stationary.id}"` },
            { pos: [Math.round(moving.x), Math.floor(stationary.y - moving.height - gap)], relation: 'above' },
          ];
          const fits = (moving, { pos: [x, y] }) => {
            const moved = { ...moving, x, y };
            return isFinitePoint(x, y) && x >= 0 && y >= 0
              && (!arch.meta?.viewBox || (x + moving.width <= viewBox[0] && y + moving.height <= viewBox[1]))
              && list.every(other => other === moving || !rectsOverlap(moved, other, 8));
          };
          const moves = (box, choices) => movable(box)
            ? choices.filter(choice => fits(box, choice)).map(choice => ({ ...choice, box }))
            : [];
          const probeMoves = probePair && (movable(b) || (probeScene && movable(a)));
          if (probeMoves) remainingBoxSeparationPairs -= 1;
          let placements = probeMoves ? moves(b, componentSeparationOptions(a, b, gap)) : [];
          if (probeMoves && probeScene) {
            const placementFits = ({ pos: [x, y], box }) => {
              if (!needsScene) return true;
              if (remainingOverlapRouteProbes === 0) return false;
              remainingOverlapRouteProbes -= 1;
              const moved = { ...box, pos: [x, y], x, y, cx: x + box.width / 2, cy: y + box.height / 2 };
              const boxes = new Map(components).set(box.id, moved);
              if (reflowAutoPositions) {
                const input = {
                  ...placementInput,
                  components: placementInput.components.map(component => component.id === box.id
                    ? { ...component, pos: moved.pos } : component),
                };
                const positions = automaticComponentPositions(input);
                for (const component of boxes.values()) {
                  if (!component.pos) {
                    boxes.set(component.id, measureComponent(component, [component.width, component.height], positions));
                  }
                }
              }
              if ([...boxes.values()].some(({ x, y, width, height }) => !isFinitePoint(x, y, width, height))) return false;
              const measuredBoundaries = boundsFor(boxes);
              const proposal = makeRouter(boxes, measuredBoundaries);
              const initial = resolveConnectionComposition(boxes, proposal.pathFor, measuredBoundaries);
              const scene = quality === 'showcase'
                ? simplifyFinishedComposition(finishAutomaticLabels(initial), proposal)
                : initial;
              if (checkReadability && !meetsDesktopTextFloor(scene, requestedMinimumTextPx)) return false;
              const candidateCanvas = { x: 0, y: 0, width: scene.viewBox[0], height: scene.viewBox[1] };
              const candidateBoundaries = scene.titles.boundaries;
              if (candidateBoundaries.some(boundary => !rectContains(candidateCanvas, boundary))
                  || (quality === 'showcase' && frameEnclosures(boxes, candidateBoundaries).length)) return false;
              const candidateComponents = [...boxes.values()];
              const routesClear = routableConnections.every(conn => {
                const { points, d } = proposal.pathFor(conn);
                if (points.length < 2 || !svgPathIsOrthogonal(d, {
                  authoredStraight: Boolean(authoredStraightRouteAttrs(conn, points)),
                })) return false;
                const segments = polylineSegments(points);
                if (candidateComponents.some(comp => !touches(conn, comp)
                  && segments.some(segment => segmentIntersectsRect(segment, comp, 2)))) {
                  return false;
                }
                if (!touches(conn, a) && !touches(conn, b)) return true;
                const [sx, sy] = points[0], [tx, ty] = points.at(-1);
                return Math.hypot(sx - tx, sy - ty) >= minimumConnectionDistance;
              });
              if (!routesClear) return false;
              const routeChecks = {
                relations: routableConnections,
                endpointIds: new Set(boxes.keys()),
                pathFor: proposal.pathFor,
                diagramType: 'architecture',
                relationCollection: 'connections',
                profile: arch.meta?.quality_profile,
              };
              const invalidRoutes = withIsolatedDiagnosticRecording(() => (
                cleanEndpointSideProblems({
                  ...routeChecks,
                  fromSideFor: conn => proposal.connectionEndpointSide(conn, 'source'),
                  toSideFor: conn => proposal.connectionEndpointSide(conn, 'target'),
                }).length || cleanRouteRhythmProblems(routeChecks).length
              ));
              if (invalidRoutes) return false;
              const labelsClear = scene.labels.every(labelBox => {
                const conn = labelBox.relation;
                return rectContains(candidateCanvas, labelBox)
                  && candidateComponents.every(comp => !rectsOverlap(labelBox, comp, -2))
                  && scene.titles.boundaries.every(({ title }) => !rectsOverlap(labelBox, title))
                  && (quality !== 'showcase' || scene.routes.every(({ relation, points }) =>
                    relation === conn || routeLabelDistance(points, labelBox, 4) >= 4));
              });
              if (!labelsClear || scene.labels.some((label, index) =>
                scene.labels.slice(index + 1).some(other => rectsOverlap(label, other, -2)))) return false;
              if (scene.labels.length) {
                baselineArrowheadMasks ??= new Set(labelArrowheadMaskPairs(connectionLabels, routeArrowheads(routes, true)));
                for (const pair of labelArrowheadMaskPairs(scene.labels, routeArrowheads(scene.routes, true))) {
                  if (!baselineArrowheadMasks.has(pair)) return false;
                }
              }
              if (connectionLabels.some(({ relation }) => relation.labelAt !== undefined)
                  && !pinnedLabelsPreserved({ labels: connectionLabels, routes }, scene, { preserveOwnership: true })) return false;
              if (rectsOverlap(scene.boxes.get(a.id), scene.boxes.get(b.id), 8)) return false;
              if (!improvesValidation(sceneValidationDiagnostics(scene, proposal))) return false;
              return !legendMustFit || legendFits(scene, conn => canRoute(conn) ? proposal.pathFor(conn) : { points: [] });
            };
            placements = placements.filter(placementFits);
            if (!placements.length) placements = moves(b, otherSide(a, b)).filter(placementFits);
            if (!placements.length) placements = moves(a, componentSeparationOptions(b, a, gap)).filter(placementFits);
            if (!placements.length) placements = moves(a, otherSide(b, a)).filter(placementFits);
          }
          const supportedFixes = placements.map(({ pos: [x, y], relation, box }) =>
            `move component "${box.id}" pos to [${x}, ${y}] (${relation})`);
          const detail = supportedFixes.length
            ? `\n  Suggested fix: ${supportedFixes.map(fix => fix.replace(/^move component /, 'move ')).join(' or ')}. Revalidate routes and boundaries.`
            : ' Review the component positions and any pinned routes before moving either component.';
          const message = `Components "${a.id}" and "${b.id}" are less than 8px apart. "${a.id}" ${formattedBoxes[i]}; "${b.id}" ${formattedBoxes[j]}.${detail}`;
          const diagnostic = {
            code: 'layout/component-overlap', severity: 'error', message,
            subject: { diagramType: 'architecture', nodeId: a.id },
            evidence: { otherId: b.id, minimumGapPx: 8, boxes: [diagnosticBoxes[i], diagnosticBoxes[j]] },
            supportedFixes,
          };
          diagnostics.push(diagnostic);
          if (proposedMove && placements.length) proposedMove.set(diagnostic, placements);
          problems.push(message);
        }
      }
    }
    if (totalOverlaps > maxReportedOverlapPairs) {
      const omittedOverlapPairs = totalOverlaps - maxReportedOverlapPairs;
      const message = `${omittedOverlapPairs} additional component overlap pairs omitted. Separate the affected components and validate again.`;
      diagnostics.push({
        code: 'layout/component-overlap-summary', severity: 'error', message,
        subject: { diagramType: 'architecture' }, evidence: { totalOverlaps, omittedOverlapPairs }, supportedFixes: [],
      });
      problems.push(message);
    }

    // Boundaries: every wrapped id must exist; the computed box must stay in view.
    for (const [boundaryIndex, boundary] of asArray(arch.boundaries).entries()) {
      for (const [wrapIndex, id] of asArray(boundary.wraps).entries()) {
        if (components.has(id)) continue;
        const message = `Boundary "${boundary.label}" wraps unknown component "${id}".`;
        problems.push(message);
        diagnostics.push({
          code: 'architecture/unknown-boundary-member', severity: 'error', message,
          subject: { diagramType: 'architecture', boundary: boundary.label ?? null, path: `/boundaries/${boundaryIndex}/wraps/${wrapIndex}` },
          evidence: { unknownComponentId: id, candidates: [] },
          supportedFixes: ['Check the source for the intended member of this boundary.'],
        });
      }
    }
    const viewBoxRect = { x: 0, y: 0, width: viewBox[0], height: viewBox[1] };
    for (const boundary of boundaries) {
      if (!enforcesBoundaryTitleComposition) continue;
      if (boundary.title.minimumWidth > boundary.title.availableWidth) {
        problems.push(
          `Boundary label "${boundary.label}" needs ~${Math.ceil(boundary.title.minimumWidth)}px to fit at the `
          + `${Number(boundary.title.minimumFontSize.toFixed(2))}px desktop-readable source minimum, but its frame provides ${Math.floor(boundary.title.availableWidth)}px — `
          + 'shorten the boundary label, increase pad, or widen the wrapped component layout.',
        );
      }
      if (!rectContains(boundary, boundary.title)) {
        problems.push(
          `Boundary label "${boundary.label}" extends outside its final frame — shorten the label or increase boundary pad.`,
        );
      }
      if (!rectContains(viewBoxRect, boundary.title)) {
        problems.push(
          `Boundary label "${boundary.label}" extends outside the viewBox — move wrapped components away from the canvas edge, shorten the label, or increase the viewBox.`,
        );
      }
      for (const component of components.values()) {
        if (!rectsOverlap(boundary.title, component)) continue;
        problems.push(
          `Boundary label "${boundary.label}" overlaps component "${component.id}" — move the component, increase boundary title space, or shorten the label.`,
        );
      }
    }
    for (let leftIndex = 0; leftIndex < boundaries.length; leftIndex += 1) {
      const left = boundaries[leftIndex];
      const leftMembers = new Set(asArray(left.wraps));
      for (let rightIndex = leftIndex + 1; rightIndex < boundaries.length; rightIndex += 1) {
        const right = boundaries[rightIndex];
        if (enforcesBoundaryTitleComposition && rectsOverlap(left.title, right.title)) {
          problems.push(
            `Boundary labels "${left.label}" and "${right.label}" overlap — shorten a label or increase boundary title space.`,
          );
        }
        // Ordinary architecture boundaries are sets, not an implied ownership
        // tree: orthogonal scopes such as runtime and compliance may share some
        // components while each contains others. The opt-in deployment profile
        // does promise hierarchical region/private-scope membership, so only it
        // receives the stricter membership-to-frame containment contract.
        if (!requiresNestedBoundaryMembership) continue;
        const rightMembers = new Set(asArray(right.wraps));
        const shared = [...leftMembers].filter((id) => rightMembers.has(id));
        const leftNested = [...leftMembers].every((id) => rightMembers.has(id));
        const rightNested = [...rightMembers].every((id) => leftMembers.has(id));
        if (shared.length && !leftNested && !rightNested) {
          const leftOnly = [...leftMembers].filter((id) => !rightMembers.has(id));
          const rightOnly = [...rightMembers].filter((id) => !leftMembers.has(id));
          problems.push(
            `Boundary "${left.label}" crosses boundary "${right.label}" because their memberships partially overlap `
            + `(shared: ${shared.map((id) => `"${id}"`).join(', ')}; `
            + `only in "${left.label}": ${leftOnly.map((id) => `"${id}"`).join(', ')}; `
            + `only in "${right.label}": ${rightOnly.map((id) => `"${id}"`).join(', ')}) — `
            + 'keep one boundary fully nested by removing outside members, or split the boundary.',
          );
          continue;
        }

        if (!rectsOverlap(left, right)) continue;
        const leftContainsRight = rectContains(left, right);
        const rightContainsLeft = rectContains(right, left);
        if (!leftContainsRight && !rightContainsLeft) {
          problems.push(
            `Boundary "${left.label}" and boundary "${right.label}" final frames partially overlap — `
            + 'adjust wraps, pad, or component positions so the frames are disjoint or one fully contains the other.',
          );
          continue;
        }

        if (!shared.length) {
          problems.push(
            `Boundary "${left.label}" and boundary "${right.label}" final frames overlap even though their memberships are disjoint — `
            + 'adjust pad or component positions so the frames are disjoint, or make wraps express the intended nesting.',
          );
          continue;
        }

        const containmentMatchesMembership = (leftNested && rightContainsLeft)
          || (rightNested && leftContainsRight);
        if (!containmentMatchesMembership) {
          problems.push(
            `Boundary "${left.label}" and boundary "${right.label}" final frame containment contradicts their wraps membership — `
            + 'reduce the inner boundary pad, move its components, or correct wraps so geometry and nesting agree.',
          );
        }
      }
    }
    for (const b of boundaries) {
      if (b.x < 0 || b.y < 0 || b.x + b.width > viewBox[0] || b.y + b.height > viewBox[1]) {
        const overflow = {
          left: Math.max(0, -b.x),
          top: Math.max(0, -b.y),
          right: Math.max(0, b.x + b.width - viewBox[0]),
          bottom: Math.max(0, b.y + b.height - viewBox[1]),
        };
        const sides = Object.entries(overflow).filter(([, pixels]) => pixels > 0)
          .map(([side, pixels]) => `${side} by ${Math.ceil(pixels)}px`).join(', ');
        const supportedFixes = [];
        if (overflow.left || overflow.top) {
          supportedFixes.push(`move the wrapped components right by at least ${Math.ceil(overflow.left)}px and down by at least ${Math.ceil(overflow.top)}px, then revalidate connected routes and the opposite canvas sides; enlarging meta.viewBox cannot fix left/top overflow`);
        }
        if (overflow.right || overflow.bottom) {
          supportedFixes.push(`increase meta.viewBox to at least [${Math.ceil(Math.max(viewBox[0], b.x + b.width))}, ${Math.ceil(Math.max(viewBox[1], b.y + b.height))}] for right/bottom overflow, or move the wrapped components inward; revalidate desktop readability`);
        }
        const message = `Boundary "${b.label}" extends outside the viewBox (${sides}) — preserve wraps membership and repair the measured canvas side.`;
        diagnostics.push({
          code: 'layout/boundary-out-of-bounds',
          severity: 'error',
          message,
          subject: {
            diagramType: 'architecture', boundary: { kind: b.kind, label: b.label, wraps: b.wraps },
            ...(Number.isInteger(b.authoredIndex) ? { path: `/boundaries/${b.authoredIndex}` } : {}),
          },
          evidence: {
            bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
            viewBox: [...viewBox],
            overflow,
            members: asArray(b.wraps).map((id) => components.get(id)).filter(Boolean).map(componentBox),
          },
          supportedFixes,
        });
        problems.push(message);
      }
    }

    // A boundary frame is drawn as the padded box around its members, so a
    // component that is not in `wraps` but sits wholly inside that box reads as
    // a member. Report it instead of letting the picture claim false ownership.
    // A box the frame border visibly cuts through does not claim membership,
    // and earlier valid inputs depend on that, so only full enclosure fails.
    // This new composition gate applies to showcase; standard keeps its existing
    // acceptance contract while authors can opt into the stricter check.
    if (quality === 'showcase') {
      for (const { frame: b, box: component } of frameEnclosures(components, boundaries)) {
        const message = `Component "${component.id}" is not wrapped by boundary "${b.label}" but sits inside its frame — `
          + 'move it outside the frame, place the wrapped members in one compact axis-aligned cluster (no empty bay for a non-member), or add it to wraps only when it truly belongs there.';
        problems.push(message);
        diagnostics.push({
          code: 'layout/boundary-encloses-non-member',
          severity: 'error',
          message,
          subject: {
            diagramType: 'architecture', boundary: { kind: b.kind, label: b.label, wraps: b.wraps }, component: component.id,
            ...(Number.isInteger(b.authoredIndex) ? { path: `/boundaries/${b.authoredIndex}` } : {}),
          },
          evidence: {
            bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
            component: componentBox(component),
          },
          supportedFixes: [
            `move "${component.id}" outside the boundary frame`,
            'reposition the wrapped members into one compact axis-aligned cluster (no empty bay) that leaves non-members outside',
          ],
        });
      }
    }

    const connectionList = asArray(arch.connections);
    for (const [connIndex, conn] of connectionList.entries()) {
      for (const [field, endpoint] of [['from', 'source'], ['to', 'target']]) {
        if (components.has(conn[field])) continue;
        const message = `Connection "${conn.label || conn[field]}" references unknown ${endpoint} "${conn[field]}".`;
        diagnostics.push({
          code: 'architecture/unknown-endpoint', severity: 'error', message,
          subject: {
            diagramType: 'architecture',
            connection: conn.id ?? null,
            path: `/connections/${connIndex}/${field}`,
            from: conn.from,
            to: conn.to,
          },
          evidence: { endpoint, unknownNodeId: conn[field] },
        });
        problems.push(message);
      }
      if (canRoute(conn)) {
        const routed = pathFor(conn);
        const outsidePoints = routed.points.filter(([x, y]) => x < 0 || y < 0 || x > viewBox[0] || y > viewBox[1]);
        if (arch.meta?.quality_profile === 'showcase' && outsidePoints.length) {
          const message = `Connection "${conn.id || `${conn.from}->${conn.to}`}" extends outside the viewBox — move the measured outside route points inward or enlarge an authored viewBox for right/bottom overflow.`;
          diagnostics.push({
            code: 'layout/route-out-of-bounds', severity: 'error', message,
            subject: { diagramType: 'architecture', collection: 'connections', index: asArray(arch.connections).indexOf(conn), ...(conn.id ? { id: conn.id } : {}), from: conn.from, to: conn.to },
            evidence: { viewBox: [...viewBox], outsidePoints, points: routed.points },
            supportedFixes: ['move negative route coordinates inside the canvas; for right/bottom overflow, enlarge meta.viewBox or reroute inward; preserve endpoints, direction and labels, then revalidate'],
          });
          problems.push(message);
        }
        const [start, end] = [routed.points[0], routed.points[routed.points.length - 1]];
        const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
        if (distance < minimumConnectionDistance && conn.from === conn.to) {
          // "Move the components apart" cannot be executed for a self-loop; the
          // ports sit on one component and the sides decide how far apart.
          const message = `Self-loop "${conn.id || conn.label || conn.from}" on component "${conn.from}" has its two ports only ${Math.round(distance)}px apart (minimum 24px) — remove fromSide/toSide so the renderer can choose the loop's sides, or set fromSide and toSide to different sides.`;
          diagnostics.push({
            code: 'layout/self-loop-ports', severity: 'error', message,
            subject: { diagramType: 'architecture', collection: 'connections', index: asArray(arch.connections).indexOf(conn), ...(conn.id ? { id: conn.id } : {}), from: conn.from, to: conn.to },
            evidence: { distancePx: Math.round(distance), minimumPx: minimumConnectionDistance, fromSide: connectionEndpointSide(conn, 'source'), toSide: connectionEndpointSide(conn, 'target'), points: routed.points },
            supportedFixes: ['remove fromSide/toSide from the self-loop', 'set fromSide and toSide to different sides of the component'],
          });
          problems.push(message);
        } else if (distance < minimumConnectionDistance) {
          problems.push(`Connection "${conn.label || `${conn.from}->${conn.to}`}" is too short (${Math.round(distance)}px; minimum 24px) — place its components farther apart.`);
        }
      }
    }

    problems.push(...cleanEndpointSideProblems({
      relations: arch.connections,
      endpointIds: routedEndpointIds,
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      fromSideFor: (conn) => connectionEndpointSide(conn, 'source'),
      toSideFor: (conn) => connectionEndpointSide(conn, 'target'),
      routeHint: 'keep automatic routing so the renderer can use a side-aware bridge, or set truthful fromSide/toSide with perpendicular via segments',
    }));
    problems.push(...cleanFlowProblems({
      relations: arch.connections,
      obstacles: components.values(),
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      obstacleKind: 'component',
      routeHint: 'adjust fromSide/toSide, set route/via, or move the component'
    }));
    problems.push(...cleanCrossingProblems({
      relations: arch.connections,
      endpointIds: routedEndpointIds,
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      profile: arch.meta?.quality_profile,
      includeSharedEndpoints: () => true,
      visiblePathFor: ({ points }) => prepareCrossingPath(roundedPathSegments(points, 8)),
      visibleCrossingFor: (left, right) => visibleCrossings(left, right, 1)[0],
      // Automatic architecture routes render with an opaque crossover halo.
      // That makes a proper X visually unambiguous while explicit authored
      // crossings remain a blocking composition error.
      crossingResolved: (left, right) => (
        hasAutomaticRouteGeometry(left) && hasAutomaticRouteGeometry(right)
      ),
      routeHint: 'adjust route/via or fromSide/toSide so the connections use separate corridors'
    }));
    problems.push(...cleanAmbiguousCorridorProblems({
      relations: arch.connections,
      endpointIds: routedEndpointIds,
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      profile: arch.meta?.quality_profile,
      includeSharedEndpoints: (left, right) => hasAutomaticRouteGeometry(left) && !left.labelAt
        && hasAutomaticRouteGeometry(right) && !right.labelAt,
      routeHint: 'adjust route/via or fromSide/toSide so distinct connections do not visually merge'
    }));
    if ((process.env.ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile) === 'showcase') {
      const collisions = collectArrowheadCollisions({
        routedRelations: asArray(arch.connections)
          .filter((conn) => components.has(conn.from) && components.has(conn.to) && hasAutomaticRouteGeometry(conn) && !conn.labelAt)
          .map((relation) => ({ relation, points: pathFor(relation).points })),
      });
      for (const hit of collisions) {
        const left = hit.left.relation;
        const right = hit.right.relation;
        const message = `[composition/arrowhead-collision] automatic connections "${left.id || left.from}" and "${right.id || right.from}" into "${left.to}" have arrowheads ${hit.distance}px apart (minimum ${hit.minimum}px) — enlarge or reposition the destination, or choose separate toSide ports.`;
        problems.push(message);
        diagnostics.push({
          code: 'composition/arrowhead-collision', severity: 'error', message,
          subject: { diagramType: 'architecture', collection: 'connections', id: left.id, from: left.from, to: left.to },
          evidence: { otherId: right.id, distancePx: hit.distance, minimumPx: hit.minimum, endpoints: [hit.left.tip, hit.right.tip] },
          supportedFixes: ['enlarge or reposition the destination', 'choose separate toSide ports'],
        });
      }
    }
    problems.push(...cleanBorderRunProblems({
      relations: arch.connections,
      endpointIds: routedEndpointIds,
      frames: compositionFrames,
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      profile: arch.meta?.quality_profile,
      routeHint: 'adjust route/via or fromSide/toSide so the connection crosses the boundary perpendicularly instead of following its border'
    }));
    problems.push(...cleanRouteRhythmProblems({
      relations: arch.connections,
      endpointIds: routedEndpointIds,
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      profile: arch.meta?.quality_profile,
      routeHint: 'move route/via points into a wider corridor or move the component so every turn has room to read'
    }));
    problems.push(...cleanRouteDetourProblems({
      relations: arch.connections,
      obstacles: components.values(),
      contentRects: [...components.values(), ...boundaries],
      endpointIds: routedEndpointIds,
      pathFor,
      fromSideFor: (conn) => connectionEndpointSide(conn, 'source'),
      toSideFor: (conn) => connectionEndpointSide(conn, 'target'),
      diagramType: 'architecture',
      relationCollection: 'connections',
      profile: arch.meta?.quality_profile,
    }));
    // Connection labels must not land on top of components.
    const labelRects = connectionLabels;
    const labelAtChangesScene = connections.length > 1 || auto;
    let remainingLabelRouteProbes = 8;
    let renderedArrowheads;
    for (const rect of labelRects) {
      const blockedComponents = [...components.values()].filter(c => rectsOverlap(rect, c, -2));
      const labelPinned = hasAuthoredLabelPlacement(rect.relation);
      const points = pathFor(rect.relation).points;
      const shortHorizontalGap = points.length === 2 && Math.abs(points[0][1] - points[1][1]) < 0.0001
        ? Math.abs(points[1][0] - points[0][0]) : null;
      const requiredGap = Math.ceil(rect.width + 16);
      if (arch.meta?.quality_profile === 'showcase' && !labelPinned && blockedComponents.length
          && shortHorizontalGap != null && shortHorizontalGap < requiredGap) {
        const message = `Label "${rect.label}" has only ${Math.round(shortHorizontalGap)}px between "${rect.relation.from}" and "${rect.relation.to}"; it needs at least ${requiredGap}px to stay beside its route — increase that clear gap or place the connected nodes on another readable row, preserving the label.`;
        problems.push(message);
        diagnostics.push({
          code: 'composition/label-gap', severity: 'error', message,
          subject: { diagramType: 'architecture', collection: 'connections', index: rect.relationIndex, id: rect.relation.id, from: rect.relation.from, to: rect.relation.to },
          evidence: { clearGapPx: shortHorizontalGap, minimumGapPx: requiredGap, labelWidthPx: rect.width, obstacles: blockedComponents.map(c => c.id) },
          supportedFixes: [`increase the clear gap between the connected nodes to at least ${requiredGap}px`, 'reposition the connected nodes together while preserving the full relationship label'],
        });
      } else if (blockedComponents.length) {
        const relation = rect.relation;
        const index = rect.relationIndex;
        const candidates = [];
        const probeLabel = index >= 0 && offerOverlapRepairs && finiteComponentGeometry && canRoute(relation) && points.length >= 2
          && points.every(([x, y]) => isFinitePoint(x, y));
        if (probeLabel && labelPinned) {
          candidates.push(labelPoint({}, points));
          // A wide label can miss the slots on the longest run even when a
          // shorter run has enough room beside it.
          const runs = polylineSegments(points).map(({ start, end }) => ({
            start, end, length: Math.hypot(end[0] - start[0], end[1] - start[1]),
          })).sort((left, right) => right.length - left.length);
          for (const { start: [x1, y1], end: [x2, y2] } of runs.slice(0, 4)) {
            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;
            if (Math.abs(y2 - y1) > Math.abs(x2 - x1)) {
              const offset = Math.ceil(rect.width / 2) + 8;
              candidates.push([Math.round(midX + offset), Math.round(midY + 4)],
                [Math.round(midX - offset), Math.round(midY + 4)]);
            } else {
              candidates.push([Math.round(midX), Math.round(midY - 8)], [Math.round(midX), Math.round(midY + 18)]);
            }
          }
        }
        const ownPath = probeLabel && prepareCrossingPath(roundedPathSegments(points, 8));
        const minimumOwnClearance = Math.max(2, routeStrokeWidth(relation) / 2);
        const labelCandidateFits = candidate => {
          if (!probeLabel || (labelAtChangesScene && (!probeScene || remainingLabelRouteProbes === 0))) return false;
          const ownDistance = drawnPathRectClearance(ownPath, candidate, 20);
          const clearsObstacles = ownDistance >= minimumOwnClearance && ownDistance <= 20
            && rectContains(viewBoxRect, candidate)
            && [...components.values()].every(c => !rectsOverlap(candidate, c, -2))
            && boundaries.every(boundary => !rectsOverlap(candidate, boundary.title)
              && frameBorderSegments(boundary).every(segment => !segmentIntersectsRect(segment, candidate)))
            && labelRects.every(other => other === rect || !rectsOverlap(candidate, other))
            && connections.every(other => {
              if (other === relation || !canRoute(other)) return true;
              const otherPoints = pathFor(other).points;
              if (otherPoints.length < 2 || !otherPoints.every(([x, y]) => isFinitePoint(x, y))) return false;
              const distance = routeLabelDistance(otherPoints, candidate, Math.max(4, ownDistance));
              return distance >= 4 && distance > ownDistance;
            });
          if (!clearsObstacles) return false;
          renderedArrowheads ??= routeArrowheads(routes, true);
          if (renderedArrowheads.some(({ marker }) => maskCoversArrowhead(candidate, marker))) return false;

          if (!labelAtChangesScene) {
            return !legendMustFit || legendFits(originalScene, pathFor, labelRects.map(label =>
              label === rect ? { ...candidate, relation } : label));
          }

          remainingLabelRouteProbes -= 1;
          // A pin can change placement, routing, and the final canvas. Compile
          // from the edited input so all phases see the same pin as the CLI.
          const labelAt = [candidate.lx, candidate.ly];
          const editedConnections = connections.map((conn, i) => i === index ? { ...conn, labelAt } : conn);
          const candidateProblems = withIsolatedDiagnosticRecording(() => {
            const proposal = compileArchitecture({ ...arch, connections: editedConnections }, { discoverFixes: false });
            return proposal.labelRepairDiagnostics(index, legendMustFit);
          });
          return candidateProblems !== null && improvesValidation(candidateProblems);
        };
        const atRoute = candidates.map(point => connectionLabelBoxAt(relation, point)).find(labelCandidateFits);
        const labelAtFix = ([x, y]) => `set /connections/${index}/labelAt to [${x}, ${y}]`;
        for (const c of blockedComponents) {
          const obstacleFix = probeLabel
            ? measureLabelObstacleFix(rect, rect.lx, rect.ly, c, 'component', viewBox, components.values(), {
              placementFits: (x, y) => labelCandidateFits(connectionLabelBoxAt(relation, [x, y])),
              exactOnly: labelAtChangesScene,
            }) : null;
          const placements = obstacleFix?.placements ?? [];
          const supportedFixes = [...new Set((atRoute ? [[atRoute.lx, atRoute.ly], ...placements] : placements).map(labelAtFix))];
          const guidance = atRoute
            ? `To keep the label beside its connection, ${supportedFixes[0]}.`
            : 'Adjust labelDx/labelDy/labelSegment or set labelAt.';
          const measuredHint = obstacleFix ? `\n${obstacleFix.message}` : '';
          const message = `Label "${rect.label}" overlaps component "${c.id}". ${guidance}${measuredHint}`;
          diagnostics.push({
            code: 'architecture/connection-label-overlap',
            severity: 'error',
            message,
            subject: {
              diagramType: 'architecture', collection: 'connections', index, id: relation.id, from: relation.from, to: relation.to,
              path: Array.isArray(relation.labelAt) ? `/connections/${index}/labelAt` : `/connections/${index}`,
            },
            evidence: { labelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, obstacle: componentDiagnosticBox(c) },
            supportedFixes,
          });
          problems.push(message);
        }
      }
      if (enforcesBoundaryTitleComposition) {
        for (const boundary of boundaries) {
          if (!rectsOverlap(boundary.title, rect)) continue;
          const message = `Boundary label "${boundary.label}" overlaps connection label "${rect.label}" — move the boundary title rail by adjusting wrapped component positions, or move the connection label with labelAt/labelDx/labelDy/labelSegment.`;
          problems.push(message);
          diagnostics.push({
            code: 'architecture/boundary-connection-label-overlap',
            message,
            subject: { diagramType: 'architecture', collection: 'connections', index: rect.relationIndex },
            evidence: { boundaryLabel: boundary.label },
          });
        }
      }
    }
    problems.push(...cleanLabelRouteClearanceProblems({
      relations: arch.connections,
      labels: labelRects,
      endpointIds: routedEndpointIds,
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      profile: arch.meta?.quality_profile,
    }));
    // See collectLabelCanvasOverflow in shared/geometry.mjs. An auto canvas now
    // covers these rects, so this reports authored viewBoxes and the origin side,
    // which growth cannot reach.
    problems.push(...cleanLabelCanvasContainmentProblems({
      labels: labelRects,
      viewBox,
      diagramType: 'architecture',
      relationCollection: 'connections',
      profile: arch.meta?.quality_profile,
    }));

    if (problems.length) {
      repairReferences?.(diagnostics);
      // Shared checks may add messages without adding to the local details.
      if (proposedMove?.size === problems.length && diagnostics.length === problems.length) {
        repairOverlaps(diagnostics, proposedMove);
      }
      throwDiagnosticProblems('Architecture layout validation failed', problems, {
        subject: { diagramType: 'architecture' },
        diagnostics,
      });
    }
  }

  function buildLayoutReport() {
    const labels = connectionLabels.map((rect) => ({
      text: rect.label,
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: 14,
      labelAt: [Math.round(rect.lx), Math.round(rect.ly)],
    }));
    return {
      ok: true,
      diagram_type: 'architecture',
      layout: grid ?? { mode: automaticPositions ? 'auto' : 'free' },
      ...(automaticPositions ? {
        routedPlacementCandidates: placementRouteLimit - remainingPlacementRoutes + routedFrameLaneCandidates
          + routedStructuredCandidates + routedAuthoredSideCandidates + routedPinnedLabelCandidates,
      } : {}),
      viewBox,
      components: [...components.values()].map(componentBox),
      boundaries: boundaries.map(boundaryBox),
      connections: asArray(arch.connections)
        .filter((conn) => components.has(conn.from) && components.has(conn.to))
        .map((conn) => {
          const routed = pathFor(conn);
          const box = connectionLabelBox(conn);
          return connectionPath(conn, routed, box ? [box.lx, box.ly] : null);
        }),
      labels,
    };
  }

  // ---- Rendering ---------------------------------------------------------------
  function renderBoundaryFrame(b, index) {
    const cls = b.kind === 'security-group' ? 'c-security-group' : 'c-region';
    const rx = b.kind === 'security-group' ? 8 : 12;
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="${esc(b.kind || 'boundary')}" data-composition-frame-id="${index}" data-composition-frame-label="${esc(b.label)}"${changeFrameAttrs(changeReview, b)} x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${rx}" class="${cls}" stroke-width="1"/>`;
  }

  function renderBoundaryLabel(b, index) {
    const labelCls = b.kind === 'security-group' ? 't-security' : 't-cloud';
    const rx = b.kind === 'security-group' ? 8 : 12;
    const badge = renderChangeBadge(b, frameChangeBadgePos(b.title, {
      maxRight: b.x + b.width - layout.boundaryLabelFrameInset,
      fallback: nodeChangeBadgePos(b, { rx }),
    }));
    return `        <g data-graph-role="structural-frame-label" data-composition-frame-id="${index}" data-composition-frame-kind="${esc(b.kind || 'boundary')}" data-composition-frame-label="${esc(b.label)}"${changeFrameAttrs(changeReview, b)}>
          <rect data-graph-role="structural-frame-label-mask" x="${b.title.x}" y="${b.title.y}" width="${b.title.width}" height="${b.title.height}" rx="3" class="c-mask"/>
          <text data-boundary-label="" x="${b.title.x + 4}" y="${b.title.y + b.title.baselineOffset}" class="${labelCls}" font-size="${b.title.fontSize}" font-weight="600">${esc(b.label)}</text>${badge ? `\n          ${badge}` : ''}
        </g>`;
  }

  function connectionMarker(conn, index, definitions) {
    const [, fallback] = arrowClassMap[conn.variant || 'default'] || arrowClassMap.default;
    const marker = changeMarkerFor(conn, fallback, changeReview);
    const stroke = routeStrokeWidth(conn);
    const scale = routeMarkerScale(pathFor(conn).points, stroke);
    if (scale === stroke) return marker;
    const id = `arrowhead-bounded-${index}`;
    const tone = changeMarkerTone(marker);
    definitions.push(`
          <marker id="${id}" markerUnits="userSpaceOnUse" viewBox="0 0 10 7" markerWidth="${10 * scale}" markerHeight="${7 * scale}" refX="9" refY="3.5" orient="auto">
            <polygon points="0 0, 10 3.5, 0 7" class="m-${tone}" />
          </marker>`);
    return id;
  }

  function renderConnectionPath(conn, index, marker) {
    const [cls] = arrowClassMap[conn.variant || 'default'] || arrowClassMap.default;
    const routed = pathFor(conn);
    const strokeWidth = routeStrokeWidth(conn);
    const automaticRoute = hasAutomaticRouteGeometry(conn);
    const underlay = automaticRoute
      ? `          <path data-graph-role="automatic-crossover-underlay" d="${routed.d}" fill="none" stroke="var(--mask)" stroke-width="${strokeWidth + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>\n`
      : '';
    const crossover = automaticRoute
      ? ` data-composition-crossover="halo"${conn.labelAt ? '' : ' data-composition-independent="true"'}` : '';
    const edge = `        <path ${focusEdgeAttrs(conn.from, conn.to, conn.label, index, conn.id)}${changeEdgeAttrs(changeReview, conn)} data-composition-points="${routePointsValue(routed.points)}"${crossover}${authoredStraightRouteAttrs(conn, routed.points)} d="${routed.d}" class="${cls}"${animateAttr(arch.meta, 'edge', index)} stroke-width="${strokeWidth}" marker-end="url(#${marker})"/>`;
    if (!automaticRoute) return edge;
    // The wrapper is presentation-only: viewer state remains on the one semantic
    // edge, while CSS can keep its preceding mask underlay at the same opacity.
    return `        <g data-graph-role="automatic-crossover" style="--step:${index}">\n${underlay}${edge.replace(/^        /, '          ')}\n        </g>`;
  }

  function connectionLabelTextFit(conn, width) {
    const label = conn.label;
    const mono = /^[!-~·]+(?: [!-~·]+)*$/u.test(label);
    const availableWidth = width - 4 - changeEdgeLabelExtraWidth(conn);
    const preferredSize = 10;
    // Fit the bundled monospace glyphs to the existing mask. Keep CJK glyphs at
    // their natural proportions and leave other fallback text at its old size.
    let fontSize = mono ? preferredSize : 8;
    if (!mono && /^[ -~·←↑→↓、。！？：「」，“”\p{Unified_Ideograph}\u3041-\u3096\u30A1-\u30FA\uAC00-\uD7A3]+$/u.test(label)) {
      // East Asian fallback glyphs typically use a full em. Leave extra room
      // for platform font differences and round the fitted size down.
      const widthInEms = [...label].reduce((sum, glyph) => sum + (glyph.codePointAt(0) <= 0xff ? 0.6 : 1.1), 0);
      fontSize = Math.max(8, Math.min(preferredSize, Math.floor(10 * availableWidth / widthInEms) / 10));
    }
    const fit = mono && minimumNodeTextWidth(label, preferredSize) > availableWidth
      ? ` textLength="${availableWidth}" lengthAdjust="spacingAndGlyphs"`
      : '';
    return { fontSize, fit };
  }

  function renderConnectionLabel(conn, index) {
    const box = connectionLabelBox(conn);
    if (!box) return '';
    const label = conn.label;
    const { fontSize, fit } = connectionLabelTextFit(conn, box.width);
    const weight = fontSize > 8 ? ' font-weight="500"' : '';
    return `        <g data-detail="context" ${focusEdgeAttrs(conn.from, conn.to, conn.label, index, conn.id)}${changeEdgeAttrs(changeReview, conn)}>
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="3" class="c-mask"/>
          <text x="${box.lx}" y="${box.ly}" class="${edgeLabelAccent(conn.variant)}" font-size="${fontSize}"${weight}${fit} text-anchor="middle">${renderChangeEdgePrefix(conn)}${esc(label)}</text>
        </g>`;
  }

  function componentBrandY(height) {
    return Math.min(6, Math.max(0, (height - 16) / 2));
  }

  // The normal card keeps its authored geometry and familiar baseline spacing.
  function componentTextRows(c, drilldowns) {
    const hasSub = Boolean(c.sublabel);
    const bottom = c.y + c.height;
    const labelY = hasSub ? c.y + c.height / 2 - 2 : c.y + c.height / 2 + 4;
    const sublabelY = c.y + c.height / 2 + 14;
    // Keep the larger sublabel's descenders above the tag or drilldown mark.
    const sublabelLimit = bottom - (c.tag || drilldowns.length ? 18 : 6);
    const sublabelPreferred = hasSub && sublabelY + 3.5 <= sublabelLimit && scalableComponentText.test(c.sublabel)
      ? componentTextFit.sublabelScalable
      : componentTextFit.sublabelPreferred;
    const labelWidth = brandLabelFitWidth(c, c.width);
    const originalFontSize = fittedNodeFontSize(c.label, labelWidth, 11, 8);
    const titleRoom = labelY - c.y >= 22 && (!c.tag || bottom - 8 - labelY >= 14)
      && (!drilldowns.length || labelY + 4 <= bottom - 17);
    // A title close to the top row needs clearance from the corner icons.
    const titleWidth = labelY - c.y < 38 ? Math.min(labelWidth, c.width - componentTextFit.titleCornerClearance) : labelWidth;
    const labelFontSize = titleRoom && scalableComponentText.test(c.label)
      ? Math.max(originalFontSize, fittedNodeFontSize(c.label, titleWidth, 14, 8))
      : originalFontSize;
    const rows = [{ key: 'title', text: c.label, y: labelY - c.y, font: labelFontSize, minimum: 8 }];
    if (hasSub) rows.push({ key: 'sublabel', text: c.sublabel, y: sublabelY - c.y,
      font: fittedNodeFontSize(c.sublabel, c.width, sublabelPreferred, componentTextFit.sublabelMinimum),
      minimum: componentTextFit.sublabelMinimum });
    if (c.tag) rows.push({ key: 'tag', text: c.tag, y: c.height - 8,
      font: fittedNodeFontSize(c.tag, c.width, componentTextFit.tagPreferred, componentTextFit.tagMinimum),
      minimum: componentTextFit.tagMinimum });
    const normal = Object.fromEntries(rows.map(row => [row.key, { ...row, x: c.width / 2 }]));
    const needsFit = rows.some((row, index) => {
      const top = row.y - row.font * 0.8;
      const bottom = row.y + row.font * 0.15;
      return top < 1 || bottom > c.height - 1
        || (index > 0 && top < rows[index - 1].y + rows[index - 1].font * 0.15);
    });
    if (!needsFit) return { rows: normal, fits: true };

    // Fit a compact stack first, then put both secondary values on one row.
    // Reserve each corner mark only on lines that pass through it.
    const brandY = componentBrandY(c.height);
    for (const fonts of [rows.map(row => row.font), rows.map(row => row.minimum)]) {
      const entries = rows.map((row, index) => {
        const font = fonts[index];
        return { ...row, font, width: minimumNodeTextWidth(row.text, font) };
      });
      const stacks = [entries.map(row => [row])];
      if (entries.length === 3) stacks.push([[entries[0]], entries.slice(1)]);
      for (const lines of stacks) {
        const lineFonts = lines.map(line => Math.max(...line.map(row => row.font)));
        const height = lineFonts.reduce((sum, font) => sum + font * 1.25, lines.length - 1);
        if (height > c.height - 4) continue;
        let y = (c.height - height) / 2;
        const fitted = {};
        for (const [index, line] of lines.entries()) {
          const font = lineFonts[index];
          const lineBottom = y + font * 1.25;
          const intersects = (top, bottom) => y < bottom && lineBottom > top;
          const left = c.icon !== 'none' && intersects(4, 19) ? 20 : 4;
          const rightInset = Math.max(4,
            labelWidth < c.width && intersects(brandY - 2, brandY + 18) ? 24 : 0,
            drilldowns.length && intersects(c.height - componentTextFit.drilldownInset, c.height - 3) ? componentTextFit.drilldownInset : 0);
          const right = c.width - rightInset;
          const width = line.reduce((sum, row) => sum + row.width, (line.length - 1) * 6);
          if (width > right - left) break;
          let x = Math.max(left, Math.min(right - width, (c.width - width) / 2));
          for (const row of line) {
            fitted[row.key] = { ...row, x: x + row.width / 2, y: y + font };
            x += row.width + 6;
          }
          y = lineBottom + 1;
        }
        if (Object.keys(fitted).length < rows.length) continue;
        return { rows: fitted, compact: true, fits: true };
      }
    }
    return { rows: normal, fits: false };
  }

  function componentCapacitySize(index, heightOverflow) {
    const authored = arch.components[index];
    const component = composition.boxes.get(authored.id);
    const [width, height] = authored.size;
    const nextWidth = Math.ceil(Math.max(
      width,
      textUnits(component.label) * 6.6 - 8,
      minimumNodeTextWidth(component.label, 8) + (width - brandLabelFitWidth(component, width)) + nodeTextFit.horizontalPadding,
      minimumNodeTextWidth(component.sublabel, componentTextFit.sublabelMinimum) + nodeTextFit.horizontalPadding,
      minimumNodeTextWidth(component.tag, componentTextFit.tagMinimum) + nodeTextFit.horizontalPadding,
    ));
    if (!heightOverflow) return [nextWidth, height];
    const drilldowns = resolveNodeDrilldowns(component);
    // Use the fitted row layout at the proposed width. The ordinary baselines
    // fit vertically at 60px, including when all three text rows are present.
    for (let nextHeight = Math.ceil(height); nextHeight <= Math.max(60, Math.ceil(height)); nextHeight++) {
      if (componentTextRows({ ...component, width: nextWidth, height: nextHeight }, drilldowns).fits) {
        return [nextWidth, nextHeight];
      }
    }
    return null;
  }

  function renderComponent(c) {
    const fill = componentFill[c.type] || 'c-external';
    const accent = componentText[c.type] || 't-muted';
    const drilldowns = resolveNodeDrilldowns(c);
    const { rows, compact } = componentTextRows(c, drilldowns);
    const hasSub = Boolean(rows.sublabel);
    const sub = hasSub
      ? `\n        <text data-detail="context" x="${c.x + rows.sublabel.x}" y="${c.y + rows.sublabel.y}" class="t-muted" font-size="${rows.sublabel.font}" text-anchor="middle">${esc(c.sublabel)}</text>`
      : '';
    const tag = rows.tag
      ? `\n        <text data-detail="fine" x="${c.x + rows.tag.x}" y="${c.y + rows.tag.y}" class="${accent}" font-size="${rows.tag.font}" text-anchor="middle">${esc(c.tag)}</text>`
      : '';
    const brandYInset = componentBrandY(c.height);
    const brand = renderBrandMark(c, { x: c.x + c.width - 22, y: c.y + brandYInset });
    // drilldowns / href 简写一并解析：单目标会包 <a> + 角标，多目标只写 Passport 属性
    const passport = { kind: c.type, sublabel: c.sublabel, tag: c.tag, context: componentContext(c), drilldowns, href: c.href, ...brandMetadataFor(c) };
    const mark = drilldowns.length ? `\n          ${renderDrilldownMark(c)}` : '';
    // Compact rows can reach the top edge. Leave room for the badge outside
    // the card, including the taller labeled version used in PR exports.
    let badgeY = c.y;
    if (compact && c.y >= 20) badgeY -= 9;
    else if (compact && c.y + c.height + 20 <= viewBox[1]) badgeY += c.height + 9;
    const textBoxes = [
      centredTextBox(c.x + rows.title.x, c.y + rows.title.y, rows.title.font, c.label),
      hasSub && centredTextBox(c.x + rows.sublabel.x, c.y + rows.sublabel.y, rows.sublabel.font, c.sublabel),
      rows.tag && centredTextBox(c.x + rows.tag.x, c.y + rows.tag.y, rows.tag.font, c.tag),
    ];
    const badgePosition = nodeChangeBadgePos({ ...c, y: badgeY }, { rx: 8, rightInset: brand ? 26 : 0, avoid: badgeY === c.y ? textBoxes : null });
    const changeBadge = renderChangeBadge(c, badgePosition);
    const badge = changeBadge ? `\n          ${changeBadge}` : '';
    return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(c.id, c.label, passport, arch.meta.locale)}${changeNodeAttrs(changeReview, c)}>
          ${focusNodeTitle(c.label, passport)}
          <rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="8" class="c-mask"/>
          <rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="8" class="${fill}"${animateAttr(arch.meta, 'node', componentSteps.get(c.id))} stroke-width="1.5"/>
          ${renderSemanticSigil(c.type, { icon: c.icon, x: c.x + 6, y: c.y + 6 })}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub && !compact ? ' data-detail-anchor=""' : ''} x="${c.x + rows.title.x}" y="${c.y + rows.title.y}" class="t-primary" font-size="${rows.title.font}" font-weight="600" text-anchor="middle">${esc(c.label)}</text>${sub}${tag}${mark}${badge}
        </g>`, drilldowns);
  }

  function architectureLegendLayout({ boxes, titles: { boundaries }, viewBox }, obstacles) {
    let contentBottom = 0;
    for (const component of boxes.values()) {
      contentBottom = Math.max(contentBottom, component.y + component.height);
    }
    for (const boundary of boundaries) {
      contentBottom = Math.max(contentBottom, boundary.y + boundary.height);
    }
    return {
      x: layout.margin,
      fixedViewBox: arch.meta?.viewBox,
      qualityProfile: arch.meta?.quality_profile,
      baselineY: viewBox[1] - 16,
      width: viewBox[0] - layout.margin * 2,
      minTitleY: contentBottom + 8,
      obstacles,
      unfit: arch.meta?.legend === undefined ? 'hide' : 'error',
      diagramType: 'architecture',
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

  function hasValidFixedLegendLayout() {
    if (!legendFits(composition, pathFor)
        || (qualityProfile === 'showcase' && !meetsDesktopTextFloor(composition, null))) return false;
    validateArchitecture(composition, router, { offerOverlapRepairs: false });
    return true;
  }

  function labelRepairDiagnostics(index, legendMustFit) {
    const relation = connections[index];
    const label = labelBoxes.get(relation);
    const canvas = { x: 0, y: 0, width: viewBox[0], height: viewBox[1] };
    if (!label || !rectContains(canvas, label)) return null;
    const ownPoints = pathFor(relation).points;
    if (ownPoints.length < 2 || !ownPoints.every(([x, y]) => isFinitePoint(x, y))) return null;
    const ownFinalPath = prepareCrossingPath(roundedPathSegments(ownPoints, 8));
    const ownDistance = drawnPathRectClearance(ownFinalPath, label, 20);
    if (!(ownDistance >= Math.max(2, routeStrokeWidth(relation) / 2) && ownDistance <= 20)) return null;
    if (!connections.every((other, i) => i === index || !canRoute(other)
        || routeLabelDistance(pathFor(other).points, label, Math.max(4, ownDistance)) > ownDistance)) return null;
    if (routeArrowheads(composition.routes, true).some(({ marker }) => maskCoversArrowhead(label, marker))) return null;
    // Check the final route clearance in text mode too, where validation
    // messages from shared rules do not carry structured subjects.
    if (collectLabelRouteClearance({ labels: [label], routedRelations: composition.routes, threshold: 4 }).length) return null;
    if (legendMustFit && !legendFits(composition, pathFor)) return null;

    const problems = sceneValidationDiagnostics(composition, router);
    const labelDiagnosticCodes = [
      'architecture/connection-label-overlap',
      'composition/label-route-clearance',
      'composition/label-gap',
      'composition/label-canvas-containment',
    ];
    if (problems.some(({ code, subject }) => subject.collection === 'connections' && subject.index === index
        && labelDiagnosticCodes.includes(code))) return null;
    return problems;
  }

  function renderLegend(onFixedLegendFailure) {
    const obstacles = relationshipLegendObstacles(arch.connections, {
      pointsFor: (connection) => pathFor(connection).points,
      labelRectFor: connectionLabelBox,
    });
    // A taller fixed canvas can move inferred boxes and reroute their links.
    const reflowAutoPositions = auto && arch.components.some(component => !component.pos);
    const verifyFixedHeight = discoverFixes && arch.meta?.viewBox && reflowAutoPositions ? (height) => {
      if (arch.components.length > 24 || connections.length > 48) return false;
      try {
        return withIsolatedDiagnosticRecording(() => {
          const proposal = compileArchitecture(
            { ...arch, meta: { ...arch.meta, viewBox: [viewBox[0], height] } }, { discoverFixes: false },
          );
          return proposal.hasValidFixedLegendLayout();
        });
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
        return false;
      }
    } : undefined;
    return renderResolvedLegend({
      entries: architectureLegendEntries,
      locale: arch.meta.locale,
      layout: {
        ...architectureLegendLayout(composition, obstacles),
        fixedMinimumTextPx: arch.meta?.viewBox && !reflowAutoPositions ? minimumArchitectureSourceTextPx(composition) : undefined,
        verifyFixedHeight,
        onFixedLegendFailure,
      },
      renderSwatch: (entry) => renderChangeLegendSwatch(entry)
        || `<rect x="${entry.x}" y="${entry.baseline - 9}" width="16" height="10" rx="2.5" class="${componentFill[entry.kind] || 'c-external'}" stroke-width="1"/>`,
    });
  }

  function renderSvg(onFixedLegendFailure) {
    const markerDefinitions = [changeMarkerDefinitions(changeReview)];
    const paths = connections.map((conn, index) =>
      renderConnectionPath(conn, index, connectionMarker(conn, index, markerDefinitions)));
    // An automatic architecture canvas is compiler-measured geometry. Let the
    // Reader spend the real desktop height budget on it, including when an
    // outer route makes the canvas taller than the ordinary wide-diagram
    // threshold. Authored viewBoxes keep their geometry and existing Reader width policy;
    // their declared height may use readable document scrolling without reflow.
    const readerFit = arch.meta?.viewBox
      ? ' data-diagram-type="architecture" data-reader-fit="authored-height"'
      : ' data-reader-fit="intrinsic-height"';
    // A complete repository architecture is allowed to use normal page scroll;
    // keep its common-desktop text at a comfortable reading size instead of
    // shrinking a semantically rich graph to the universal emergency floor.
    const readerMinimumText = arch.meta?.viewBox ? '' : ` data-reader-min-text="${readerMinimumTextPx}"`;
    const readerPrimaryText = arch.meta?.viewBox ? '' : ' data-reader-primary-text="14"';
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(arch.meta)} ${NODE_CARD_ATTR}${readerFit}${readerMinimumText}${readerPrimaryText}>
${svgAccessibleText(arch.meta, 'architecture')}
${renderDefinitions(markerDefinitions.join(''))}
${nodeCardStyle()}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Boundaries (behind everything) -->
${boundaries.map(renderBoundaryFrame).join('\n\n')}

        <!-- Connection paths (before components for correct z-order) -->
${paths.join('\n')}

        <!-- Components -->
${[...components.values()].map(renderComponent).join('\n\n')}

        <!-- Connection labels -->
${asArray(arch.connections).map(renderConnectionLabel).join('\n')}

        <!-- Boundary labels (foreground masks keep routes out of titles) -->
${boundaries.map(renderBoundaryLabel).join('\n\n')}

        <!-- Legend -->
${renderLegend(onFixedLegendFailure)}
      </svg>`;
  }

  function verifyLabelAnchorRelease(original) {
    validateArchitecture(composition, router, { offerOverlapRepairs: false });
    // Existing labels may sit on their own straight shaft. Check that case against the original below.
    if (drawnLabelProblems(composition, { checkDrawnOwnership: true, allowOwnShaftMask: true }).size) return false;
    const labels = new Map(composition.labels.map(label => [label.relationIndex, label]));
    const previousPaths = roundedRoutePaths(original.routes);
    const nextPaths = roundedRoutePaths(composition.routes);
    return legendFits(composition, pathFor) && !frameEnclosures(components, boundaries).length
      && original.labels.every(label => {
        const next = labels.get(label.relationIndex);
        if (!next) return false;
        const distance = drawnPathRectClearance(nextPaths.get(label.relationIndex), next);
        const oldDistance = drawnPathRectClearance(previousPaths.get(label.relationIndex), label);
        const halfStroke = paintedRouteStrokeWidth(label.relation, routeStrokeWidth(label.relation)) / 2;
        if (distance < Math.min(halfStroke, oldDistance)) return false;
        if (label.relation.labelAt === undefined) return true;
        if (next.relation !== label.relation) return distance <= 20;
        return next.lx === label.lx && next.ly === label.ly && (oldDistance > 20 || distance <= 20);
      });
  }

  function frameRepairSceneFits(original) {
    if (!legendFits(composition, pathFor) || !meetsDesktopTextFloor(composition, arch.meta?.viewBox ? null : readerMinimumTextPx)) {
      return false;
    }
    const previousPaths = roundedRoutePaths(original.routes);
    const paths = roundedRoutePaths(composition.routes);
    const labels = new Map(composition.labels.map(label => [label.relationIndex, label]));
    return original.labels.every(before => {
      const label = labels.get(before.relationIndex);
      if (!label) return false;
      const pinned = hasAuthoredLabelPlacement(label.relation);
      const wasPinned = hasAuthoredLabelPlacement(before.relation);
      const fixedAnchor = label.relation.labelAt !== undefined && before.relation.labelAt !== undefined;
      if (fixedAnchor && (label.lx !== before.lx || label.ly !== before.ly)) return false;
      if (!pinned && !wasPinned) return true;
      const clearance = drawnPathRectClearance(paths.get(label.relationIndex), label);
      const halfStroke = paintedRouteStrokeWidth(label.relation, routeStrokeWidth(label.relation)) / 2;
      if (!wasPinned || !pinned) return clearance >= halfStroke && clearance <= 20;
      const oldDistance = drawnPathRectClearance(previousPaths.get(before.relationIndex), before);
      if (clearance < Math.min(halfStroke, oldDistance)) return false;
      return clearance <= (oldDistance <= 20 ? 20 : oldDistance + 0.5);
    });
  }

  return {
    validateArchitecture, labelRepairDiagnostics, hasValidFixedLegendLayout, buildLayoutReport, renderSvg, renderLegend,
    componentCapacitySize,
    endpointRoute(index) {
      const connection = connections[index];
      return {
        points: pathFor(connection).points,
        fromSide: router.connectionEndpointSide(connection, 'source'),
        toSide: router.connectionEndpointSide(connection, 'target'),
      };
    },
    hasVisibleLegend: () => architectureLegendEntries.length > 0 && legendFits(composition, pathFor),
    referenceLabelGeometry: () => ({
      paths: roundedRoutePaths(composition.routes),
      labels: new Map(connectionLabels.map(label => [label.relationIndex, label])),
      arrowheadMasks: new Set(labelArrowheadMaskPairs(connectionLabels, routeArrowheads(composition.routes, true))),
      halfStroke(index) {
        const connection = connections[index];
        return paintedRouteStrokeWidth(connection, routeStrokeWidth(connection)) / 2;
      },
      coversOwnBend(index, rect, halfStroke) {
        const route = composition.routes.find(entry => entry.relationIndex === index);
        if (!route) return false;
        const points = normalizeRoutePoints(route.points);
        const corners = prepareCrossingPath(roundedPathSegments(points, 8).filter(segment => segment.control));
        if (corners.segments.length && drawnPathRectClearance(corners, rect, halfStroke) < halfStroke) return true;
        return points.slice(1, -1).some(([x, y], turnIndex) => {
          const prev = points[turnIndex];
          const next = points[turnIndex + 2];
          return Math.min(Math.hypot(x - prev[0], y - prev[1]), Math.hypot(next[0] - x, next[1] - y)) < 2
            && Math.hypot(Math.max(rect.x - x, 0, x - rect.x - rect.width),
              Math.max(rect.y - y, 0, y - rect.y - rect.height)) < halfStroke;
        });
      },
    }),
    composition, verifyLabelAnchorRelease, frameRepairSceneFits,
    repairDiagnostics: () => sceneValidationDiagnostics(composition, router),
    enclosures: () => frameEnclosures(composition.boxes, composition.titles.boundaries),
    predictedEnclosures: boxes => frameEnclosures(boxes, boundsFor(boxes)).length,
    finishedLabels: () => finishAutomaticLabels(composition, true, {
      sideOnly: true, canMove: label => !hasAuthoredLabelPlacement(label.relation),
    }).labels,
  };
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = process.argv.includes('--layout-json');
  const cliArgs = process.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: arch, template, outPath, sourceEvidence } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'architecture',
    defaultExample: 'web-app.architecture.json',
    argv: cliArgs,
  });

  const LABEL_CONFLICTS = new Set([
    'architecture/connection-label-overlap', 'architecture/boundary-connection-label-overlap',
    'composition/label-gap', 'composition/label-route-clearance', 'composition/label-canvas-containment',
    'composition/label-arrowhead-mask', 'composition/label-route-ownership',
  ]);

  function addVerifiedLabelAnchorRelease(error, original) {
    const diagnostics = error.archifyDiagnostics;
    if (!diagnostics?.length || !diagnostics.every(({ code }) => LABEL_CONFLICTS.has(code))) return;
    const conflicting = new Set();
    for (const { subject } of diagnostics) {
      // A route that passes under someone else's label is not a label conflict
      // for the relationship whose shaft is obscured.
      if (subject.collection !== 'connections') continue;
      const connection = arch.connections[subject.index];
      if (connection?.labelAt !== undefined
        && ['labelDx', 'labelDy', 'labelSegment'].every(field => connection[field] === undefined)) {
        conflicting.add(subject.index);
      }
    }
    if (!conflicting.size || conflicting.size > 6) return;
    const connections = arch.connections.map((connection, i) => {
      if (!conflicting.has(i)) return connection;
      const { labelAt, ...released } = connection;
      return released;
    });
    const diagram = { ...arch, connections };
    const verified = withIsolatedDiagnosticRecording(() => {
      try {
        const candidate = compileArchitecture(diagram, { discoverFixes: false });
        if (!candidate.verifyLabelAnchorRelease(original)) return false;
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          template, diagramType: 'architecture', meta: diagram.meta, cards: diagram.cards,
          sourceEvidence, diagram, svg: candidate.renderSvg(),
        }));
        return checked.ok && checked.composition.metrics.desktopReadabilityIssues === 0
          && checked.composition.metrics.viewportHeightIssues === 0
          && !checked.composition.issues.some(({ code, labelRelationship }) =>
            code === 'composition/label-arrowhead-mask'
            || (code === 'composition/label-route-ownership' && conflicting.has(labelRelationship?.collectionIndex)));
      } catch (candidateError) {
        if (!candidateError.archifyDiagnostics?.length) throw candidateError;
        return false;
      }
    });
    if (!verified) return;
    const primary = diagnostics.find(({ subject }) => conflicting.has(subject.index));
    const changes = [...conflicting].sort((a, b) => a - b)
      .map(index => ({ op: 'remove', path: `/connections/${index}/labelAt` }));
    primary.evidence.verifiedRepair = {
      kind: 'optional-release-conflicting-label-anchors',
      scope: 'complete-architecture-compile',
      changes,
    };
    primary.subject.path = `/connections/${primary.subject.index}/labelAt`;
    const previous = `If the label position is optional, remove labelAt from connections[${primary.subject.index}] and validate again.`;
    primary.supportedFixes = primary.supportedFixes.filter(fix => fix !== previous);
    primary.supportedFixes.unshift(
      `if those connection label anchors are flexible, apply evidence.verifiedRepair together (remove ${changes.map(({ path }) => path).join(', ')}) to allow automatic label placement while preserving nodes, route settings, sides, and remaining anchors`,
    );
  }

  function frameRepairChanges(original, proposal) {
    const sides = asArray(proposal.connections).flatMap((connection, index) => {
      const before = original.connections[index];
      if (before.from !== before.to) return [];
      return ['fromSide', 'toSide'].filter(field => before[field] !== undefined && connection[field] === undefined)
        .map(field => ({ op: 'remove', path: `/connections/${index}/${field}` }));
    });
    const positions = proposal.components.flatMap(({ pos }, index) =>
      pos.some((coordinate, axis) => coordinate !== original.components[index].pos[axis])
        ? [{ op: 'replace', path: `/components/${index}/pos`, value: pos }]
        : []);
    const anchors = asArray(proposal.connections).flatMap(({ labelAt }, index) => {
      const before = original.connections[index].labelAt;
      if (JSON.stringify(labelAt) === JSON.stringify(before)) return [];
      const path = `/connections/${index}/labelAt`;
      if (labelAt === undefined) return [{ op: 'remove', path }];
      return [{ op: before === undefined ? 'add' : 'replace', path, value: labelAt }];
    });
    return [...sides, ...positions, ...anchors];
  }

  function applyFrameRepairChanges(original, changes) {
    // Spreading the components retains any resolved brand marks.
    const diagram = {
      ...original,
      components: original.components.map(component => ({ ...component })),
      ...(original.connections && { connections: original.connections.map(connection => ({ ...connection })) }),
    };
    applyRepairChanges(diagram, changes);
    return diagram;
  }

  function* frameRepairPlacements(boxes, enclosures, alignMembers) {
    const frames = new Set(enclosures.map(({ frame }) => frame));
    if (alignMembers) {
      for (const frame of frames) {
        const members = [...new Set(frame.wraps)];
        for (const id of members) {
          const box = boxes.get(id);
          for (const peer of members) {
            if (peer === id) continue;
            for (const axis of ['x', 'y']) {
              const coordinate = boxes.get(peer)[axis];
              if (coordinate === box[axis]) continue;
              const aligned = { ...box, [axis]: coordinate };
              if ([...boxes.values()].every(other => other === box || !rectsOverlap(aligned, other, 12))) {
                yield new Map(boxes).set(id, aligned);
              }
            }
          }
        }
      }
    }

    yield* frameEnclosureCandidates(boxes, enclosures);
    for (const frame of frames) {
      const outsiders = enclosures.filter(enclosure => enclosure.frame === frame).map(({ box }) => box);
      for (const { axis, perpendicular, extent, perpendicularExtent } of [
        { axis: 'x', perpendicular: 'y', extent: 'width', perpendicularExtent: 'height' },
        { axis: 'y', perpendicular: 'x', extent: 'height', perpendicularExtent: 'width' },
      ]) {
        const groups = [outsiders, ...outsiders.map(seed => [...boxes.values()].filter(box =>
          !frame.wraps.includes(box.id)
          && Math.abs(box[perpendicular] - seed[perpendicular]) < Math.min(box[perpendicularExtent], seed[perpendicularExtent]) / 2))];
        for (const group of groups) {
          const start = Math.min(...group.map(box => box[axis]));
          const end = Math.max(...group.map(box => box[axis] + box[extent]));
          const deltas = [frame[axis] + frame[extent] + 24 - start, frame[axis] - 24 - end];
          for (const delta of deltas) {
            const translated = group.map(box => ({ ...box, [axis]: box[axis] + delta }));
            if (translated.some(box => box[axis] < 0 || [...boxes.values()].some(other =>
              !group.includes(other) && rectsOverlap(box, other, 12)))) continue;
            const moved = new Map(boxes);
            for (const box of translated) moved.set(box.id, box);
            yield moved;
          }
        }
      }
    }
  }

  function labelConflictIndices(diagnostics) {
    return new Set(diagnostics.filter(({ code }) => LABEL_CONFLICTS.has(code)).map(diagnostic =>
      diagnostic.labelRelationship?.collectionIndex ?? diagnostic.subject?.index));
  }

  function* frameRepairGutters(diagram, boxes, indices) {
    for (const index of indices) {
      const relation = diagram.connections?.[index];
      if (!relation?.label || hasAuthoredLabelPlacement(relation)) continue;
      const from = boxes.get(relation.from);
      const to = boxes.get(relation.to);
      if (!from || !to || from === to) continue;
      const [left, right] = from.x <= to.x ? [from, to] : [to, from];
      const gap = right.x - left.x - left.width;
      const extra = Math.ceil(connectionLabelBoxAt(relation, [0, 0]).width + 28 - gap);
      if (gap < 0 || extra <= 0) continue;
      for (const { moves, dx } of [
        { moves: component => component.id === left.id, dx: -extra },
        { moves: component => component.pos[0] >= right.x, dx: extra },
        { moves: component => component.id === right.id, dx: extra },
      ]) {
        const components = diagram.components.map(component => moves(component)
          ? { ...component, pos: [component.pos[0] + dx, component.pos[1]] }
          : component);
        if (components.every(({ pos }) => pos[0] >= 0)) yield { ...diagram, components };
      }
    }
  }

  function frameRepairLabelPlacement(candidate, diagnostics, {
    allAutomatic = false, releaseAnchors = true, freezeAffected = false,
  } = {}) {
    const affected = labelConflictIndices(diagnostics);
    const labels = new Map(candidate.compiled.finishedLabels().map(label => [label.relationIndex, label]));
    const before = new Map(candidate.compiled.composition.labels.map(label => [label.relationIndex, label]));
    const connections = asArray(candidate.diagram.connections).map((connection, index) => {
      if (affected.has(index) && releaseAnchors && connection.labelAt !== undefined
          && ['labelDx', 'labelDy', 'labelSegment'].every(field => connection[field] === undefined)) {
        const { labelAt, ...released } = connection;
        return released;
      }
      if (!(allAutomatic || affected.has(index)) || hasAuthoredLabelPlacement(connection)) return connection;
      const label = labels.get(index);
      const previous = before.get(index);
      return label && previous && (freezeAffected || label.lx !== previous.lx || label.ly !== previous.ly)
        ? { ...connection, labelAt: [label.lx, label.ly] } : connection;
    });
    return connections.some((connection, index) => connection !== candidate.diagram.connections[index])
      ? { ...candidate.diagram, connections } : null;
  }

  function canProbeFrameRepair(diagram) {
    return (process.env.ARCHIFY_QUALITY_PROFILE || diagram.meta?.quality_profile) === 'showcase'
      && diagram.boundaries?.length && diagram.components.length <= 40 && asArray(diagram.connections).length <= 64
      && diagram.components.every(component => Array.isArray(component.pos));
  }

  function probeFrameRepair(error, baseline) {
    if (!canProbeFrameRepair(arch)) return;
    const diagnostics = error.archifyDiagnostics ?? [];
    const target = diagnostics.find(({ code }) => code === 'layout/boundary-encloses-non-member');
    if (!target) return;
    const loops = diagnostics.filter(({ code }) => code === 'layout/self-loop-ports');
    const loop = loops[0];
    const loopIndex = loop?.subject.index;
    const relationships = asArray(arch.connections);
    const loopRelationship = relationships[loopIndex];
    const shortSegments = diagnostics.filter(({ code, subject }) => code === 'composition/short-interior-segment'
      && subject.collection === 'connections' && subject.index === loopIndex);
    if (loops.length > 1 || (loop && (!loopRelationship || loopRelationship.from !== loopRelationship.to
      || shortSegments.length !== 1))) return;
    if (!diagnostics.every(diagnostic => diagnostic.code === target.code || LABEL_CONFLICTS.has(diagnostic.code)
      || diagnostic === loop || (loop && diagnostic === shortSegments[0]))) return;

    let remainingBuilds = 24;
    const tried = new Set();
    const onlyLabelConflicts = (candidate) => candidate?.diagnostics.length
      && candidate.diagnostics.every(({ code }) => LABEL_CONFLICTS.has(code));

    function evaluate(proposal) {
      if (!remainingBuilds) return null;
      const changes = frameRepairChanges(arch, proposal);
      const key = JSON.stringify(changes);
      if (!changes.length || tried.has(key)) return null;
      tried.add(key);
      remainingBuilds -= 1;

      // Every candidate is the exact patch applied to a fresh copy of the original.
      const diagram = applyFrameRepairChanges(arch, changes);
      return withIsolatedDiagnosticRecording(() => {
        try {
          const compiled = compileArchitecture(diagram, { discoverFixes: false });
          const result = { diagram, compiled, changes, diagnostics: compiled.repairDiagnostics() };
          if (result.diagnostics.length || !compiled.frameRepairSceneFits(baseline.composition)) return result;
          const checked = checkRenderOutputHtml(renderDiagramHtml({
            template, diagramType: 'architecture', meta: diagram.meta, cards: diagram.cards,
            sourceEvidence, diagram, svg: compiled.renderSvg(),
          }));
          const { metrics, issues } = checked.composition;
          result.diagnostics = issues;
          result.verified = checked.ok && metrics.desktopReadabilityIssues === 0
            && metrics.viewportHeightIssues === 0 && issues.length === 0;
          return result;
        } catch (candidateError) {
          if (!candidateError.archifyDiagnostics?.length) throw candidateError;
          return null;
        }
      }, { capture: true });
    }

    function accept(candidate) {
      if (!candidate?.verified) return false;
      const { changes } = candidate;
      target.evidence.verifiedRepair = {
        kind: 'optional-boundary-component-placement',
        scope: 'complete-architecture-compile',
        changes,
      };
      const instructions = changes.length <= 8
        ? `apply these edits together: ${changes.map(({ op, path, value }) =>
          op === 'remove' ? `remove ${path}` : `set ${path} to ${JSON.stringify(value)}`).join(', ')}`
        : 'run `validate architecture <input> --quality showcase --json` and apply the edits in evidence.verifiedRepair together';
      target.supportedFixes.push(`If the listed positions, label anchors, and loop sides are flexible, ${instructions}`);
      return true;
    }

    let start = { diagram: arch, compiled: baseline };
    if (loop) {
      const connections = relationships.map((connection, index) => {
        if (index !== loopIndex) return connection;
        const { fromSide, toSide, ...unpinLoop } = connection;
        return unpinLoop;
      });
      start = evaluate({ ...arch, connections });
      if (!start) return;
    }

    for (let depth = 1; depth <= 3 && remainingBuilds; depth += 1) {
      const { diagram, compiled } = start;
      const { boxes } = compiled.composition;
      const enclosures = compiled.enclosures();
      const placements = [...frameRepairPlacements(boxes, enclosures, Boolean(loop))]
        .map(moved => ({ moved, predicted: compiled.predictedEnclosures(moved) }))
        .sort((a, b) => a.predicted - b.predicted);
      let best;
      for (const { moved } of placements) {
        if (!remainingBuilds) break;
        const components = diagram.components.map(component => {
          const { x, y } = moved.get(component.id);
          return { ...component, pos: [x, y] };
        });
        const candidate = evaluate({ ...diagram, components });
        if (accept(candidate)) return;
        if (!candidate) continue;

        const enclosed = candidate.compiled.enclosures().length;
        if (!enclosed && onlyLabelConflicts(candidate)) {
          const indices = new Set([...labelConflictIndices(candidate.diagnostics), ...labelConflictIndices(diagnostics)]);
          if (depth < 3) {
            for (const gutter of frameRepairGutters(candidate.diagram, moved, indices)) {
              const opened = evaluate(gutter);
              if (accept(opened)) return;
              if (loop && onlyLabelConflicts(opened)) {
                const anchored = frameRepairLabelPlacement(opened, opened.diagnostics, { releaseAnchors: false, freezeAffected: true });
                if (anchored && accept(evaluate(anchored))) return;
              }
            }
          }
          for (const allAutomatic of [false, true]) {
            const anchored = frameRepairLabelPlacement(candidate, candidate.diagnostics, { allAutomatic });
            if (anchored && accept(evaluate(anchored))) return;
          }
        }
        if (enclosed && enclosed < enclosures.length && (!best || enclosed < best.enclosed
          || (enclosed === best.enclosed && candidate.diagnostics.length < best.diagnostics.length))) {
          best = { ...candidate, enclosed };
        }
      }
      if (!best) break;
      start = best;
    }
  }

  const compiled = compileArchitecture(arch);
  const { buildLayoutReport, renderSvg } = compiled;
  function compileRepairCandidate(candidate, options) {
    const proposal = compileArchitecture(candidate, options);
    proposal.validateArchitecture();
    return proposal;
  }

  function preservesFrameClearance(proposal) {
    // An authored scene may already cut through an unrelated card. A repair
    // cannot introduce such a cut or a new implied frame membership.
    const before = compiled.composition;
    const after = proposal.composition;
    return after.titles.boundaries.every((frame, index) => {
      const oldFrame = before.titles.boundaries[index];
      return [...after.boxes.values()].every(box => {
        if (frame.wraps.includes(box.id) || !rectsOverlap(frame, box)) return true;
        const oldBox = before.boxes.get(box.id);
        return oldFrame && rectsOverlap(oldFrame, oldBox)
          && (!rectContains(frame, box) || rectContains(oldFrame, oldBox));
      });
    });
  }

  function authoredPositionChange(id, value) {
    const index = arch.components.findIndex(component => component.id === id);
    if (!Array.isArray(arch.components[index]?.pos)
      || asArray(arch.connections).some(edge => (edge.from === id || edge.to === id) && Object.hasOwn(edge, 'via'))) return null;
    return { op: 'replace', path: `/components/${index}/pos`, value };
  }

  function verifyGeometryRepair(changes, options) {
    const probe = referenceProbe(arch, 'connections', compileRepairCandidate, {
      ...options, preserveOwnBends: true, verifyCompiled: preservesFrameClearance,
    });
    return probe(changes, applyRepairChanges);
  }

  function addJointOverlapRepair(errors, proposedMove, options) {
    if (errors.length < 1 || errors.length > 4
      || !errors.every(diagnostic => diagnostic.code === 'layout/component-overlap' && proposedMove.has(diagnostic))) return;
    const subjectIndices = errors.map(({ subject }) => arch.components.findIndex(component => component.id === subject.nodeId));
    if (subjectIndices.some(index => index < 0)) return;
    const perError = errors.map(diagnostic =>
      proposedMove.get(diagnostic).map(({ box, pos }) => authoredPositionChange(box.id, pos)).filter(Boolean));
    if (perError.some(choices => !choices.length)) return;

    const assignments = [];
    const seenKeys = new Set();
    const buildAssignments = (errorIndex, current) => {
      if (errorIndex === perError.length) {
        const edits = [...current.values()];
        const key = JSON.stringify(edits);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          assignments.push(edits);
        }
        return;
      }
      for (const change of perError[errorIndex]) {
        const existing = current.get(change.path);
        if (existing && (existing.value[0] !== change.value[0] || existing.value[1] !== change.value[1])) continue;
        const next = new Map(current);
        next.set(change.path, change);
        buildAssignments(errorIndex + 1, next);
      }
    };
    buildAssignments(0, new Map());
    assignments.sort((a, b) => a.length - b.length);
    const probe = referenceProbe(arch, 'connections', compileRepairCandidate, {
      ...options, preserveOwnBends: true, verifyCompiled: preservesFrameClearance,
    });
    for (const edits of assignments.slice(0, 2)) {
      if (!probe(edits, applyRepairChanges)) continue;
      errors.forEach((diagnostic, index) => {
        const subjectIndex = subjectIndices[index];
        diagnostic.subject.path = `/components/${subjectIndex}${Array.isArray(arch.components[subjectIndex]?.pos) ? '/pos' : ''}`;
      });
      addVerifiedSceneRepair(arch, errors, {
        kind: 'optional-component-position', changes: edits, condition: 'If the component positions are flexible, ',
      });
      return;
    }
  }

  function addDirectLabelGapRepair(errors, options) {
    if (errors.length !== 1 || errors[0].code !== 'composition/label-gap'
      || (arch.layout?.mode && arch.layout.mode !== 'free')) return;
    const [diagnostic] = errors;
    const { index } = diagnostic.subject;
    const { from, to } = arch.connections[index];
    const { points } = compiled.endpointRoute(index);
    if (points.length !== 2) return;
    const [start, end] = points;
    const dx = end[0] - start[0], dy = end[1] - start[1];
    const axis = Math.abs(dy) < 0.0001 && Math.abs(dx) >= 0.0001 ? 0
      : Math.abs(dx) < 0.0001 && Math.abs(dy) >= 0.0001 ? 1 : -1;
    if (axis < 0) return;
    const id = end[axis] > start[axis] ? to : from;
    const pos = arch.components.find(component => component.id === id)?.pos;
    if (!Array.isArray(pos)) return;
    const { minimumGapPx, clearGapPx } = diagnostic.evidence;
    const value = [...pos];
    value[axis] += Math.ceil(minimumGapPx - clearGapPx);
    const change = authoredPositionChange(id, value);
    if (!change || !verifyGeometryRepair([change], options)) return;
    diagnostic.subject.path = `/connections/${index}/label`;
    addVerifiedSceneRepair(arch, errors, {
      kind: 'optional-component-position', changes: [change], condition: 'If the component positions are flexible, ',
    });
  }

  function addFixedLegendHeightRepair(diagnostic, { height, offersHeight }, options) {
    const [width, oldHeight] = arch.meta.viewBox;
    if (!offersHeight || !Number.isFinite(height) || height <= oldHeight) return;
    const changes = [{ op: 'replace', path: '/meta/viewBox', value: [width, height] }];
    if (!verifyGeometryRepair(changes, { ...options, hasVisibleLegend: true })) return;
    addVerifiedSceneRepair(arch, [diagnostic], {
      kind: 'optional-viewbox-size', changes, condition: 'If the canvas can grow, ',
    });
  }

  function addComponentSizeRepair(diagnostics, options) {
    const errors = diagnostics.filter(({ severity }) => severity === 'error');
    if (!errors.length || !errors.every(({ code }) => capacityFields.has(code))) return;
    const byId = new Map();
    for (const diagnostic of errors) {
      const { nodeId } = diagnostic.subject;
      if (!nodeId) return;
      if (!byId.has(nodeId)) byId.set(nodeId, []);
      byId.get(nodeId).push(diagnostic);
    }
    const indices = new Map();
    for (const [index, component] of arch.components.entries()) {
      if (!byId.has(component.id)) continue;
      if (indices.has(component.id)) return;
      indices.set(component.id, index);
    }
    if (indices.size !== byId.size) return;

    for (const { code, subject } of errors) {
      subject.path = `/components/${indices.get(subject.nodeId)}/${capacityFields.get(code)}`;
    }

    const probe = referenceProbe(arch, 'connections', compileRepairCandidate, {
      ...options, preserveOwnBends: true, verifyCompiled: preservesFrameClearance, maxProbes: 8,
    });
    const verifyReference = changes => probe(changes, applyRepairChanges);
    if ([...indices.values()].every(index => Array.isArray(arch.components[index].size))) {
      const changes = [...indices].map(([id, index]) => ({
        op: 'replace', path: `/components/${index}/size`,
        value: compiled.componentCapacitySize(index, byId.get(id).some(({ code }) => capacityFields.get(code) === 'size')),
      }));
      if (changes.every(({ value }) => value) && verifyReference(changes)) {
        addVerifiedSceneRepair(arch, errors, {
          kind: 'optional-component-size', changes, condition: 'If the authored component sizes are flexible, ',
        });
        return;
      }
    }

    const field = capacityFields.get(errors[0].code);
    if ((field !== 'label' && field !== 'sublabel') || !errors.every(({ code }) => capacityFields.get(code) === field)) return;
    if (field === 'label') {
      // The full candidate compile checks whether the ID fits the card.
      addCardBackedLabelRepair(arch, 'components', errors, { role: 'component', fits: () => true, verifyReference });
    } else {
      addCardBackedSublabelRepair(arch, 'components', errors, { role: 'component', verifyReference });
    }
  }

  function addComponentBoundsRepair(diagnostics, options) {
    const errors = diagnostics.filter(({ severity }) => severity === 'error');
    if (!errors.length || !errors.every(({ code, subject }) => code === 'layout/component-out-of-bounds'
      || (code === 'layout/boundary-out-of-bounds' && subject.path))) return;
    const overflowsOrigin = errors.some(({ evidence: { overflow } }) => overflow.left > 0 || overflow.top > 0);
    const overflowsFarEdge = errors.some(({ evidence: { overflow } }) => overflow.right > 0 || overflow.bottom > 0);
    if (overflowsOrigin === overflowsFarEdge || (overflowsOrigin && errors.some(({ code }) => code === 'layout/boundary-out-of-bounds'))) return;

    const indices = errors.map(({ code, subject }) => code === 'layout/component-out-of-bounds'
      ? arch.components.findIndex(component => component.id === subject.nodeId) : null);
    if (indices.includes(-1)) return;
    let changes;
    if (overflowsFarEdge) {
      if (!Array.isArray(arch.meta?.viewBox)) return;
      const [width, height] = arch.meta.viewBox;
      const bounds = errors.map(({ evidence }) => evidence.bounds);
      changes = [{ op: 'replace', path: '/meta/viewBox', value: [
        Math.max(width, ...bounds.map(box => Math.ceil(box.x + box.width))),
        Math.max(height, ...bounds.map(box => Math.ceil(box.y + box.height))),
      ] }];
    } else {
      if (arch.layout?.mode && arch.layout.mode !== 'free') return;
      const connections = asArray(arch.connections);
      changes = [];
      for (const index of [...new Set(indices)].sort((a, b) => a - b)) {
        const { id, pos } = arch.components[index];
        if (!Array.isArray(pos) || connections.some(edge => (edge.from === id || edge.to === id) && edge.via?.length)) return;
        changes.push({ op: 'replace', path: `/components/${index}/pos`, value: pos.map(value => Math.max(0, value)) });
      }
    }

    if (!verifyGeometryRepair(changes, options)) return;
    for (const [index, diagnostic] of errors.entries()) {
      if (indices[index] !== null) {
        diagnostic.subject.path = `/components/${indices[index]}${overflowsOrigin ? '/pos' : ''}`;
      }
    }
    addVerifiedSceneRepair(arch, diagnostics, {
      kind: overflowsFarEdge ? 'optional-viewbox-size' : 'optional-component-position', changes,
      condition: overflowsFarEdge ? 'If the canvas can grow, ' : 'If the component positions are flexible, ',
      affected: errors,
    });
  }

  function addReferenceRepairs(diagnostics) {
    if (!diagnostics.some(({ code }) => code === 'architecture/unknown-endpoint' || code === 'architecture/unknown-boundary-member')) return;
    const search = endpointReferenceSearch(arch, 'components');
    const { ids, repairSearchSkipped } = search;
    const verifyReference = referenceProbe(arch, 'connections', compileRepairCandidate, {
      template, sourceEvidence, qualityProfile: process.env.ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile,
      hasVisibleLegend: !repairSearchSkipped && ids.length > 0 && compiled.hasVisibleLegend(),
      baselineLabelGeometry: compiled.referenceLabelGeometry,
    });
    const reference = ({ code, evidence }) => ({
      id: code === 'architecture/unknown-endpoint' ? evidence.unknownNodeId
        : code === 'architecture/unknown-boundary-member' ? evidence.unknownComponentId : undefined,
      verifiedEvidence: code === 'architecture/unknown-endpoint' ? id => ({ verifiedNodeId: id }) : undefined,
    });
    const skipVerify = repeatedReferenceDiagnostics(diagnostics, reference);
    addEndpointReferenceRepairs(diagnostics, {
      diagramType: 'architecture', ...search, verifyReference, allowSelfEdges: true, skipVerify,
      rank(eligible, { index, otherId }) {
        if (!eligible.length) return eligible;
        const neighbors = new Set();
        for (const [edgeIndex, edge] of arch.connections.entries()) {
          if (edgeIndex === index) continue;
          if (edge.from === otherId) neighbors.add(edge.to);
          if (edge.to === otherId) neighbors.add(edge.from);
        }
        const { boxes } = compiled.composition;
        const anchor = boxes.get(otherId);
        const distance = id => {
          if (!anchor) return 0;
          const box = boxes.get(id);
          const dx = Math.max(0, anchor.x - box.x - box.width, box.x - anchor.x - anchor.width);
          const dy = Math.max(0, anchor.y - box.y - box.height, box.y - anchor.y - anchor.height);
          return Math.hypot(dx, dy);
        };
        return eligible.filter(id => id !== otherId).sort((a, b) =>
          Number(neighbors.has(b)) - Number(neighbors.has(a)) || distance(a) - distance(b) || a.localeCompare(b));
      },
    });
    for (const diagnostic of diagnostics) {
      if (diagnostic.code !== 'architecture/unknown-boundary-member') continue;
      const { subject: { boundary, path }, evidence } = diagnostic;
      diagnostic.supportedFixes ??= ['Check the source for the intended component before replacing this boundary member.'];
      if (repairSearchSkipped) {
        evidence.repairSearchSkipped = repairSearchSkipped;
        continue;
      }
      const [, , boundaryIndex, , wrapIndex] = path.split('/');
      const { wraps } = arch.boundaries[boundaryIndex];
      const candidates = ids.filter(id => !wraps.includes(id) && oneEditAway(evidence.unknownComponentId, id));
      evidence.candidates = candidates;
      if (candidates.length > 1) {
        diagnostic.supportedFixes = [`Check the source to distinguish the declared ids ${candidates.map(id => JSON.stringify(id)).join(', ')}.`];
        continue;
      }
      const [id] = candidates;
      if (candidates.length === 1 && !skipVerify.has(diagnostic) && verifyReference(id, (candidate, value) => {
        candidate.boundaries[boundaryIndex].wraps[wrapIndex] = value;
      })) {
        evidence.verifiedComponentId = id;
        diagnostic.supportedFixes = [`if ${JSON.stringify(id)} belongs in boundary ${JSON.stringify(boundary)} in the source, set ${path} to ${JSON.stringify(id)}`];
      }
    }
    addReferenceBundles(arch, 'components', diagnostics, {
      role: 'component', verifiedField: 'verifiedComponentId', verifyReference, reference,
      valid: (candidate, changes) => changes.every(({ path }) => {
        const [, collection, index] = path.split('/');
        if (collection !== 'boundaries') return true;
        const { wraps } = candidate.boundaries[index];
        return new Set(wraps).size === wraps.length;
      }),
    });
  }

  function validateWithRepairs() {
    const connections = asArray(arch.connections);
    const components = asArray(arch.components);
    const legacyDiscovery = components.length <= 40 && connections.length <= 64
      && (canProbeFrameRepair(arch) || connections.some(conn => Object.hasOwn(conn, 'labelAt')));
    const sceneDiscovery = canProbeSceneRepairs(arch, { template });
    const overlapDiscovery = sceneDiscovery && (connections.some(conn =>
      Object.hasOwn(conn, 'fromSide') || Object.hasOwn(conn, 'toSide')) || Array.isArray(arch.meta?.viewBox)
      || components.some(c => Array.isArray(c.size) || Array.isArray(c.pos)));
    const repairOptions = () => ({
      template, sourceEvidence, qualityProfile: process.env.ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile,
      hasVisibleLegend: compiled.hasVisibleLegend(), baselineLabelGeometry: compiled.referenceLabelGeometry,
    });
    const repairLegend = sceneDiscovery ? (diagnostic, measured) =>
      addFixedLegendHeightRepair(diagnostic, measured, repairOptions()) : undefined;
    const validate = () => {
      compiled.validateArchitecture(undefined, undefined, {
        repairReferences: addReferenceRepairs,
        repairOverlaps: overlapDiscovery ? (errors, moves) => addJointOverlapRepair(errors, moves, repairOptions()) : undefined,
      });
      if (!layoutJsonMode) return renderSvg(repairLegend);
      if (Array.isArray(arch.meta?.viewBox) && arch.meta.legend !== undefined) compiled.renderLegend(repairLegend);
    };
    if (!legacyDiscovery && !sceneDiscovery) return validate();
    try {
      return withIsolatedDiagnosticRecording(validate, { capture: true });
    } catch (error) {
      if (legacyDiscovery) {
        probeFrameRepair(error, compiled);
        addVerifiedLabelAnchorRelease(error, compiled.composition);
      }
      if (sceneDiscovery && error.archifyDiagnostics?.length) {
        const options = repairOptions();
        addEndpointSideRepair(arch, 'connections', error.archifyDiagnostics, compileRepairCandidate, options);
        addComponentSizeRepair(error.archifyDiagnostics, options);
        addComponentBoundsRepair(error.archifyDiagnostics, options);
        const errors = error.archifyDiagnostics.filter(({ severity }) => severity === 'error');
        addDirectLabelGapRepair(errors, options);
      }
      for (const diagnostic of error.archifyDiagnostics ?? []) recordDiagnostic(diagnostic);
      throw error;
    }
  }

  if (layoutJsonMode) {
    try {
      validateWithRepairs();
    } catch (error) {
      // A rejected layout is still useful repair evidence. Input/implementation
      // failures must retain their existing failure boundary, not partial geometry.
      if (!error.archifyDiagnostics?.length) throw error;
      console.log(JSON.stringify({
        ...buildLayoutReport(),
        ...rendererFailure(error),
        contract: 'archify-architecture-layout-v1',
      }, null, 2));
      process.exitCode = 1;
    }
    if (!process.exitCode) console.log(JSON.stringify(buildLayoutReport(), null, 2));
  } else {
    const svg = validateWithRepairs();
    writeDiagram({
      outPath,
      template,
      diagramType: 'architecture',
      meta: arch.meta,
      svg,
      cards: arch.cards,
      sourceEvidence,
      diagram: arch,
      layoutReport: buildLayoutReport,
    });
  }
}
