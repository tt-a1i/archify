import { baseTierWidth, cardHeight, labelStation, stackCardRows } from './layered-text.mjs';
import { routeLayers, stationGaps } from './layered-routing.mjs';
import { needsTextChannels, textChannels } from './architecture-channels.mjs';
import { hubTrunks } from './hub-trunks.mjs';
import { connectorPath, connectorPathSegments } from '../shared/connector-style.mjs';
import { rendererEnv } from '../shared/renderer-context.mjs';
import { gridLayout, hasGridCell, measureGrid, resolveComponentPos, usesAdaptiveGrid } from './grid.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { resolveNodeDrilldowns } from '../shared/svg-semantics.mjs';
import { brandLabelFitWidth } from '../shared/brand-marks.mjs';
import { cardTextWidth, minimumNodeTextWidth, nodeTextFit } from '../shared/text-fit.mjs';
import {
  asArray, isFinitePoint, routeBudgetMetrics,
  collectLabelRouteClearance, normalizeRoutePoints, NUMERIC_CLEARANCE_PX,
} from '../shared/geometry.mjs';
import { automaticComponentPositions, connectionPlan, directedColumns, frameComponentOrder } from './automatic-placement.mjs';
import { isChangeMarked, changeReviewFor, reviewLegendEntries, changeLegendEntries } from '../shared/change-marks.mjs';
import { legendFootprint, resolveLegend } from '../shared/legend.mjs';
import {
  hasAuthoredLabelPlacement, createArchitectureRouter, routeStrokeWidth, routeLabelDistance,
} from './routing.mjs';
import { placeCrossedLeaf, placeCrossedSinks, facingFramePlacements } from './crossed-leaf-placement.mjs';
import { withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { textUnits } from '../shared/utils.mjs';
import { prepareCrossingPath, drawnPathRectClearance } from '../shared/route-crossings.mjs';
import { maskCoversArrowhead, labelArrowheadMaskPairs } from '../shared/arrowhead.mjs';
import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import { createArchitectureOutput } from './architecture-output.mjs';
import {
  scalableComponentText, componentTextFit, hasAutomaticRouteGeometry, labelProblems, preservesLabels,
  componentTextRows, meetsDesktopTextFloor, roundedRoutePaths, frameEnclosures, readerMinimumTextPx,
  createArchitectureComposition, refitBoxesToMargin, frameConflicts, addsCrossings, addsFrameCrossings, architectureOutlineRuns,
} from './architecture-composition.mjs';
import { layout, forRouting, rectContains, createBoundaryLayout, gridBoundaryInsets } from './architecture-boundaries.mjs';
import { measuredCrossingPairs } from './automatic-placement-candidates.mjs';
import { frameChannelPlacement, improvesOutlineRuns } from './frame-lane-placement.mjs';
import { createPlacementPasses } from './architecture-placement.mjs';
import { createRouteRefinements } from './architecture-route-refinement.mjs';
import { createArchitectureValidator } from './architecture-validation.mjs';

export function compileArchitecture(arch, { discoverFixes = true, alternateAxis = false, placementStrategy, prepared, placementMemo } = {}) {
  const LEGEND_CATALOG = [
    'frontend',
    'backend',
    'database',
    'cloud',
    'security',
    'messagebus',
    'external',
  ].map((kind) => ({ kind, label: i18nText(arch.meta.locale, `legend.architecture.${kind}`) }));

  const adaptiveGrid = usesAdaptiveGrid(arch);
  function automaticComponentSize(c) {
    const hasDrilldown = resolveNodeDrilldowns(c).length > 0;
    const titleFont = adaptiveGrid ? 14 : scalableComponentText.test(c.label) ? 12 : 11;
    const sublabelFont = adaptiveGrid ? 11 : scalableComponentText.test(c.sublabel ?? '')
      ? componentTextFit.sublabelScalable : componentTextFit.sublabelPreferred;
    const titleInset = Math.max(componentTextFit.titleCornerClearance,
      layout.defaultW - brandLabelFitWidth(c, layout.defaultW));
    // Grid rows leave a full icon column and side margins at reading size.
    const padding = adaptiveGrid ? 24 : nodeTextFit.horizontalPadding;
    const width = Math.ceil(Math.max(
      adaptiveGrid && (c.sublabel || c.tag) ? baseTierWidth : layout.defaultW,
      minimumNodeTextWidth(c.label, titleFont) + titleInset + padding,
      minimumNodeTextWidth(c.sublabel, sublabelFont) + (adaptiveGrid ? titleInset : 0) + padding,
      minimumNodeTextWidth(c.tag, componentTextFit.tagPreferred)
        + (hasDrilldown ? 2 * componentTextFit.drilldownInset : nodeTextFit.horizontalPadding),
    ));
    // Leave space for neighboring cards and routes. Text that cannot fit at the
    // legible minimum within this width still gets the usual overflow diagnostics.
    const maxAutomaticComponentWidth = 256;
    const height = c.sublabel && (c.tag || hasDrilldown) ? 72 : layout.defaultH;
    return [Math.min(width, maxAutomaticComponentWidth), adaptiveGrid ? Math.max(height, cardHeight(c)) : height];
  }

  const auto = arch.layout?.mode === 'auto';
  const qualityProfile = rendererEnv().ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile;
  const whollyInferred = auto && !arch.meta?.viewBox && arch.components.every(component => !component.pos);
  const automaticLabelOwnershipMargin = 4;
  const requiresNestedBoundaryMembership = arch.meta?.engineering_profile === 'deployment-ownership';
  const sizedComponents = asArray(arch.components).map(c => {
    if (c.size) return [c, c.size];
    if (auto) return [c, automaticComponentSize(c)];
    const size = [layout.defaultW, layout.defaultH];
    if (adaptiveGrid && hasGridCell(c)) {
      const [width, height] = automaticComponentSize(c);
      if (arch.layout.cellW === undefined) size[0] = width;
      if (arch.layout.cellH === undefined) size[1] = height;
    }
    return [c, size];
  });
  const connections = asArray(arch.connections);
  const stations = adaptiveGrid && new Map(connections.filter(edge => edge.label).map(edge => [edge, labelStation(edge, baseTierWidth)]));
  const grid = adaptiveGrid ? measureGrid(arch, sizedComponents, {
    stations, stationGaps, margin: layout.margin, frameInsets: gridBoundaryInsets,
  }) : gridLayout(arch);
  const automaticRoutes = connections.every(conn => hasAutomaticRouteGeometry(conn)
    && ['fromSide', 'toSide'].every(key => !conn[key] || conn[key] === 'auto')
    && !hasAuthoredLabelPlacement(conn));
  const inferredStructure = whollyInferred && automaticRoutes;
  const reflow = placementStrategy || rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1';
  // Boundaries and loops cannot move to the open side channels. Size
  // their overfull cards before the enclosing frames and ports are built.
  if (!prepared && inferredStructure && qualityProfile === 'showcase' && reflow
      && (placementStrategy || arch.boundaries?.length || connections.some(edge => edge.from === edge.to))) {
    for (const entry of sizedComponents) {
      const [c, [width, height]] = entry;
      if (c.size || (minimumNodeTextWidth(c.label, 8) <= brandLabelFitWidth(c, width) - nodeTextFit.horizontalPadding
          && minimumNodeTextWidth(c.sublabel, 10) <= width - nodeTextFit.horizontalPadding)) continue;
      const card = { ...c, width, height };
      if (!stackCardRows(card, 14)) {
        card.width = 340;
        if (!stackCardRows(card, 14)) continue;
      }
      entry[0] = { ...c, channelRows: card.channelRows };
      entry[1] = [card.width, card.height];
    }
  }
  // Retries and repair probes reuse this input. Keep the effective profile
  // separate from the authored metadata that selects legacy boundary geometry.
  const placementInput = auto ? {
    ...arch, qualityProfile, components: sizedComponents.map(([c, size]) => ({ ...c, size })),
  } : null;
  // Keep authored order for animation, diagnostics and output.
  if (!prepared && inferredStructure && qualityProfile === 'showcase') {
    placementInput.components = frameComponentOrder(placementInput, connections);
  }
  const plan = connectionPlan(placementInput ?? arch, connections, inferredStructure);
  const planningOrder = inferredStructure ? plan.map(entry => entry.relation) : connections;
  if (placementInput) placementInput.connections = planningOrder;
  const automaticPositions = prepared ? new Map([...prepared.boxes].map(([id, b]) => [id, [b.x, b.y]]))
    : placementInput ? automaticComponentPositions(placementInput, undefined, {
      alternateAxis, compactLayers: placementStrategy === 'compact-layers',
      medianOrder: placementStrategy === 'median-ranks', balanceFanOut: placementStrategy === 'balanced-hub', orderFrames: placementStrategy === 'packed-frames',
    }) : null;

  if (placementStrategy === 'wrapped-ranks' && automaticPositions) {
    // Preserve the ranked planner's major axis. Wrap adjacent ranks into
    // serpentine rows to keep the last and first cards of each run close.
    const cards = [...placementInput.components];
    const columns = Math.max(2, Math.ceil(Math.sqrt(cards.length * 0.8)));
    const xs = cards.map(c => automaticPositions.get(c.id)[0]);
    const ys = cards.map(c => automaticPositions.get(c.id)[1]);
    const axis = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 0 : 1;
    cards.sort((a, b) => {
      const p = automaticPositions.get(a.id), q = automaticPositions.get(b.id);
      return p[axis] - q[axis] || p[1 - axis] - q[1 - axis];
    });
    const pitch = Math.max(...cards.map(c => c.size[0])) + 112;
    const step = Math.max(...cards.map(c => c.size[1])) + 116;
    cards.forEach(({ id, size }, i) => {
      const row = Math.floor(i / columns);
      const col = row % 2 ? columns - 1 - i % columns : i % columns;
      automaticPositions.set(id, [48 + col * pitch + (pitch - 112 - size[0]) / 2, 66 + row * step]);
    });
  }

  // ---- Measure components from resolved coordinates ----------------------------
  function measureComponent(c, [w, h], positions = automaticPositions) {
    const [x, y] = positions ? positions.get(c.id) : resolveComponentPos(c, grid);
    return { ...c, x, y, width: w, height: h, cx: x + w / 2, cy: y + h / 2 };
  }

  const initialComponents = prepared?.boxes ?? new Map(sizedComponents.map(([c, size]) => [c.id, measureComponent(c, size)]));
  const compactBanks = placementStrategy === 'compact-banks';
  const banks = compactBanks || placementStrategy === 'paired-banks' || placementStrategy === 'ordered-banks';
  if (placementMemo && !prepared && !banks && placementStrategy !== 'wrapped-ranks') {
    const entries = [...initialComponents.values()];
    if (entries.every(b => isFinitePoint(b.x, b.y, b.width, b.height))) {
      const key = JSON.stringify([
        Boolean(reflow),
        Boolean(placementStrategy),
        !placementStrategy || placementStrategy === 'balanced-hub',
        entries.map(b => [b.id, b.x, b.y, b.width, b.height, b.channelRows ?? null]),
      ]);
      placementMemo.key = key;
      if (placementMemo.cache.has(key)) {
        placementMemo.hit = true;
        return null;
      }
    }
  }
  const enforcesBoundaryTitleComposition = Boolean(arch.meta?.quality_profile || adaptiveGrid);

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

  const changeReview = changeReviewFor({
    nodes: asArray(arch.components),
    edges: asArray(arch.connections),
    frames: asArray(arch.boundaries),
  });

  const architectureLegendEntries = [
    ...reviewLegendEntries(changeReview, resolveLegend(
      arch.meta?.legend,
      LEGEND_CATALOG,
      new Set([...initialComponents.values()].map((component) => component.type)),
    ), arch.meta?.legend, LEGEND_CATALOG.map((entry) => entry.kind)),
    ...changeLegendEntries(changeReview, arch.meta?.legend, arch.meta.locale),
  ];

  const boundaryLayout = createBoundaryLayout({
    enforcesBoundaryTitleComposition, requiresNestedBoundaryMembership, architectureLegendEntries, arch,
    whollyInferred, changeMarkedDiagram, adaptiveGrid,
  });
  const { boundsFor } = boundaryLayout;

  // Nested frames can extend past the padding reserved for individual scopes.
  // Shift only overflowing axes before routing against the remeasured frames.
  const initialBounds = boundsFor(initialComponents);
  const components = inferredStructure && initialBounds.length > 1
    ? refitBoxesToMargin(initialComponents, initialBounds, { margin: [0, 0], maximumShift: 0 })
    : initialComponents;
  const state = { components, rawBoundaries: components === initialComponents ? initialBounds : boundsFor(components) };
  const routingFrames = forRouting(state.rawBoundaries);

  const sceneTools = createArchitectureComposition({
    changeReview, qualityProfile, connections, plan, arch, whollyInferred, auto,
    automaticLabelOwnershipMargin, architectureLegendEntries, boundaryLayout,
  });
  const {
    resolveConnectionComposition, finishAutomaticLabels, legendFits, routeArrowheads,
    drawnLabelProblems, architectureLegendLayout,
  } = sceneTools;
  const inferredBoxes = inferredStructure ? new Map(components) : null;
  const columnGroups = inferredBoxes && !state.rawBoundaries.length ? directedColumns(inferredBoxes, planningOrder) : [];
  const sharedSinks = columnGroups.flatMap(group => group.sharedSinks);
  function preservesDirectedColumns(boxes) {
    return sharedSinks.every(({ id, parents }) => [...parents].some(parent => boxes.get(parent).cx <= boxes.get(id).cx));
  }
  const makeRouter = (boxes, boundaries = state.rawBoundaries, routingOptions = {}) => {
    let acceptedProblems;
    return createArchitectureRouter(boxes, planningOrder, {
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
  // The bank planners supply their own boxes, ports and routes. A search
  // on the unrelated ranked placement cannot improve any of them.
  if (!banks) state.router = prepared?.router ?? makeRouter(routable);

  // The ordinary placement passes share this allowance. Larger scenes
  // already spend more on each routing call.
  const largeScene = components.size >= 24 || connections.length >= 28;
  const largeSceneRouteBudget = 4;
  const ordinaryRouteBudget = 12;
  const placementRouteLimit = largeScene ? largeSceneRouteBudget : ordinaryRouteBudget;
  state.remainingPlacementRoutes = placementRouteLimit;
  state.routedFrameLaneCandidates = 0;
  state.routedStructuredCandidates = 0;
  state.routedAuthoredSideCandidates = 0;
  state.routedPinnedLabelCandidates = 0;
  function routePlacement(boxes, bounds, options) {
    if (!state.remainingPlacementRoutes) return null;
    state.remainingPlacementRoutes -= 1;
    return makeRouter(boxes, bounds, options);
  }
  if (!prepared && !banks && automaticPositions && !arch.meta?.viewBox) {
    const leaf = placeCrossedLeaf(routable, planningOrder, routingFrames, state.router, routePlacement);
    const sinks = placeCrossedSinks(routable, planningOrder, routingFrames, state.router, routePlacement,
      (boxes, before, after) => preservesDirectedColumns(boxes) && preservesLabels(
        labelProblems(resolveConnectionComposition(routable, before)),
        labelProblems(resolveConnectionComposition(boxes, after)),
      ));
    const placement = leaf || sinks;
    if (placement) {
      for (const box of leaf ? [leaf.box] : sinks.boxes) components.set(box.id, box);
      state.router = placement.router;
    } else if (routingFrames.length === 2) {
      const right = Math.max(...routingFrames.map(frame => frame.x + frame.width),
        ...[...routable.values()].map(box => box.x + box.width));
      for (const moved of facingFramePlacements(routable, planningOrder, routingFrames, right)) {
        const bounds = boundsFor(moved);
        if (frameConflicts(moved, bounds)) continue;
        const candidate = routePlacement(moved, bounds);
        if (!candidate) break;
        const previous = resolveConnectionComposition(routable, state.router.pathFor);
        const next = resolveConnectionComposition(moved, candidate.pathFor, bounds);
        if (frameConflicts(moved, next.titles.boundaries)) continue;
        const before = routeBudgetMetrics({ routedRelations: previous.routes });
        const after = routeBudgetMetrics({ routedRelations: next.routes });
        if (candidate.crossingPairs().length < state.router.crossingPairs().length
            && after.routesOverSuggestedBends <= before.routesOverSuggestedBends
            && after.routesOverSuggestedStretch <= before.routesOverSuggestedStretch
            && next.viewBox.every((extent, axis) => extent <= previous.viewBox[axis])
            && candidate.planIsClear(previous.viewBox, { checkProvisionalLabels: false })
            && preservesLabels(labelProblems(previous), labelProblems(next))) {
          for (const [id, box] of moved) components.set(id, box);
          state.rawBoundaries = bounds;
          state.router = candidate;
          break;
        }
      }
    }
  }
  const routedEndpointIds = new Set(routable.keys());
  const canRoute = conn => routedEndpointIds.has(conn.from) && routedEndpointIds.has(conn.to);
  const pathFor = conn => canRoute(conn) ? state.router.pathFor(conn) : { points: [] };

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

  const measurements = { grid, sizedComponents, automaticPositions, placementInput, measureComponent };

  const routing = { canRoute, pathFor, makeRouter, routePlacement, routedEndpointIds };
  const placement = createPlacementPasses({
    auto, arch, connections: planningOrder, largeScene, preservesDirectedColumns, validatesCandidateScene,
    sceneValidationDiagnostics, automaticLabelOwnershipMargin, qualityProfile, whollyInferred,
    inferredStructure, columnGroups, inferredBoxes, state, sceneTools, boundaryLayout, measurements,
    routing,
  });
  const {
    chooseAutomaticPlacement, repairFixedCanvasLabels, fixedCanvasComposition, compactLateralSubtrees,
    compactJunctions, reserveFacingLabelSpace, improveFrameLanes, alignNearlyFacingCards,
    simplifyFinishedComposition, reflowSmallDiagrams, balanceFanOutPlacement, reduceDenseCrossings,
    refineStructuredPlacement, harmonizeColumnWidths,
  } = placement;

  const validateScene = createArchitectureValidator({
    discoverFixes, arch, auto, qualityProfile, connections, architectureLegendEntries, sceneValidationDiagnostics,
    enforcesBoundaryTitleComposition, requiresNestedBoundaryMembership, compileArchitecture,
    sceneTools, boundaryLayout, placement, measurements, routing,
  });

  function validateArchitecture(originalScene = composition, candidate = state.router, options) {
    return validateScene(originalScene, candidate, options);
  }

  // Plan ports and captions together on the authored rows. Fall back to
  // the general router when a lane cannot be assigned or validated.
  function tryGridRoutes() {
    if (!adaptiveGrid || !automaticRoutes || !connections.length || connections.length > 64
        || components.size > 40 || routable.size !== arch.components.length || arch.components.some(c => c.pos)
        || connections.some(c => c.width || c.from === c.to || !canRoute(c))) return;
    const boxes = new Map([...components].map(([id, c]) => [id, { ...c, rank: c.row }]));
    const rows = Object.values(grid.rows).map(({ start, size }) => ({ y: start, bottom: start + size }));
    const candidate = routeLayers({ boxes, rows, stations, grid: true }, connections, state.rawBoundaries);
    if (!candidate) return;
    const scene = resolveConnectionComposition(components, candidate.pathFor, state.rawBoundaries);
    if (!changeMarkedDiagram) sceneTools.finishFrameTitles(scene);
    if (!validatesCandidateScene(scene, candidate)) return;
    state.router = candidate;
    state.placementSettled = true;
    return scene;
  }

  function tryHubTrunks() {
    if (!auto || arch.meta?.viewBox || !automaticRoutes || connections.length > 64
        || !connections.every(canRoute) || components.size !== arch.components.length) return;
    const fan = hubTrunks(components, state.rawBoundaries, connections, state.router);
    if (!fan) return;
    const scene = finishAutomaticLabels(resolveConnectionComposition(fan.boxes, fan.router.pathFor));
    if (enforcesBoundaryTitleComposition && !changeMarkedDiagram) sceneTools.finishFrameTitles(scene);
    if (frameConflicts(fan.boxes, scene.titles.boundaries) || !validatesCandidateScene(scene, fan.router)) return;
    state.router = fan.router;
    state.placementSettled = true;
    return { ...scene, trunks: true };
  }
  // A single-line title that exceeds its measured rail cannot be
  // repaired by trying another edge order. Measure wrapped cards first.
  const canFold = !prepared && !placementStrategy && inferredStructure && qualityProfile === 'showcase'
    && (!arch.boundaries?.length || reflow)
    && !arch.components.some(c => c.size) && connections.length > 0 && connections.length <= 64
    && connections.every(c => canRoute(c) && c.from !== c.to);
  const oversized = canFold && !arch.boundaries?.length && reflow
    && sizedComponents.some(([c, [width]]) =>
      minimumNodeTextWidth(c.label, 8) > brandLabelFitWidth(c, width) - nodeTextFit.horizontalPadding
      || minimumNodeTextWidth(c.sublabel, 10) > width - nodeTextFit.horizontalPadding);
  function measuredChannels(paired = false, compact = false) {
    const folded = textChannels(arch.components, connections, resolveConnectionComposition, arch.boundaries, {
      paired, compact, ordered: compactBanks || placementStrategy === 'ordered-banks', tight: compactBanks,
    });
    return folded && !frameConflicts(folded.next.boxes, folded.next.titles.boundaries)
      && validatesCandidateScene(folded.next, folded.candidate) ? folded : null;
  }
  const measured = banks && connections.every(canRoute)
    ? measuredChannels(true) ?? measuredChannels(true, 'right') ?? measuredChannels(true, 'left') : oversized && measuredChannels();
  if (banks && !measured) return null;
  if (measured) {
    state.router = measured.candidate;
    state.placementSettled = true;
  }
  const wrappedRanks = placementStrategy === 'wrapped-ranks' && connections.every(canRoute);
  if (prepared || wrappedRanks) state.placementSettled = true;
  const { channelFont = 11 } = prepared ?? {};
  state.automaticComposition = prepared ? {
    ...resolveConnectionComposition(components, pathFor, state.rawBoundaries), channelFont,
  }
    : measured ? measured.next
    : wrappedRanks ? finishAutomaticLabels(resolveConnectionComposition(components, pathFor, state.rawBoundaries))
      : tryGridRoutes() ?? (placementStrategy && placementStrategy !== 'balanced-hub' ? undefined : tryHubTrunks()) ?? chooseAutomaticPlacement();

  function refinePlacement() {
    const placedComposition = state.automaticComposition ? finishAutomaticLabels(state.automaticComposition)
      : repairFixedCanvasLabels(fixedCanvasComposition(resolveConnectionComposition(components, pathFor, state.rawBoundaries)));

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
      : { next: directReflow, candidate: state.router };

    const refinements = createRouteRefinements({
      whollyInferred, connections, auto, sceneValidationDiagnostics, validatesCandidateScene, state,
      placement, sceneTools, boundaryLayout, measurements, routing,
    });
    const {
      freeLoopSpine, refineAuthoredSidePlacement, reducePinnedLabelCrossings, refineAuthoredFaceOrder,
      retryCompactFanOut, clearBypasses, clearPinnedLabelRoutes,
    } = refinements;

    const structuredPlacement = freeLoopSpine(refineStructuredPlacement(harmonizeColumnWidths(settledComposition)));
    const authoredSides = refineAuthoredSidePlacement(structuredPlacement.next, structuredPlacement.candidate);
    const { next: placedRoutes, candidate: compositionRouter } = reducePinnedLabelCrossings(authoredSides.next, authoredSides.candidate);

    // Preserve the routing contract of manually placed diagrams.
    // Run incident repairs after placement so they cannot change how boxes are ranked.
    const finishedRoutes = auto
      ? simplifyFinishedComposition(placedRoutes, compositionRouter, { tryIncidentRepairs: true })
      : placedRoutes;
    const finished = { next: finishedRoutes, candidate: compositionRouter };

    const refinedFaces = refineAuthoredFaceOrder(finished);
    const refinedRoutes = auto ? retryCompactFanOut(refinedFaces) : refinedFaces;
    const resolved = inferredStructure ? clearBypasses(refinedRoutes) : clearPinnedLabelRoutes(refinedRoutes);
    const finalPlacement = placement.recoverWideFrames(resolved.next) ?? resolved;
    return inferredStructure ? placement.attachCaptions(finalPlacement) : finalPlacement;
  }

  // Settled frame plans own their ports and labels. Always run validation.
  let finished = state.placementSettled
    ? { next: state.automaticComposition, candidate: state.router }
    : refinePlacement();
  if (canFold && !oversized && (needsTextChannels(finished.next)
      || (reflow && !validatesCandidateScene(finished.next, finished.candidate)))) {
    finished = measuredChannels() ?? finished;
  }
  const { next: planned, candidate: finishedRouter } = finished;
  // The caption is automatic even when a card or port has a fixed position.
  if (!planned.trunks && auto && !arch.meta?.viewBox && enforcesBoundaryTitleComposition && !changeMarkedDiagram) {
    sceneTools.finishFrameTitles(planned);
  }
  // Diagnostics, repair paths and serialized output use declaration order.
  const inDeclarationOrder = items => inferredStructure
    ? items.slice().sort((a, b) => a.relationIndex - b.relationIndex) : items;
  const composition = inferredStructure ? {
    ...planned,
    routes: inDeclarationOrder(planned.routes),
    labels: inDeclarationOrder(planned.labels),
    arrowheads: inDeclarationOrder(planned.arrowheads),
  } : planned;
  state.router = finishedRouter;
  for (const [id, box] of composition.boxes) components.set(id, box);
  const {
    titles: { boundaries }, labels: connectionLabels, viewBox,
  } = composition;
  // A label repair places the mask using the single-line baseline. An
  // edge with stacked text needs its middle baseline in the new mask,
  // including in reports and the editor's anchor.
  for (const rect of connectionLabels) {
    if (rect.parts) rect.ly = rect.y + rect.height / 2 + 3;
  }
  const labelBoxes = new Map(connectionLabels.map(rect => [rect.relation, rect]));

  function componentCapacitySize(index, heightOverflow) {
    const authored = arch.components[index];
    const component = composition.boxes.get(authored.id);
    const [width, height] = authored.size;
    const probeWidth = Math.max(256, width);
    const { rows } = componentTextRows({ ...component, width: probeWidth, height: heightOverflow ? 60 : height });
    const required = (row, font) => row
      ? cardTextWidth(row.text, font) + probeWidth - row.limit : 0;
    const nextWidth = Math.ceil(Math.max(width, textUnits(component.label) * 6.6 - 8,
      required(rows.title, 8), required(rows.sublabel, componentTextFit.sublabelMinimum),
      required(rows.tag, componentTextFit.tagMinimum)));
    return [nextWidth, heightOverflow ? Math.max(height, 60) : height];
  }

  function hasValidFixedLegendLayout() {
    if (!legendFits(composition, pathFor)
        || (qualityProfile === 'showcase' && !meetsDesktopTextFloor(composition, null))) return false;
    validateArchitecture(composition, state.router, { offerOverlapRepairs: false });
    return true;
  }

  function labelRepairDiagnostics(index, legendMustFit) {
    const relation = connections[index];
    const label = labelBoxes.get(relation);
    const canvas = { x: 0, y: 0, width: viewBox[0], height: viewBox[1] };
    if (!label || !rectContains(canvas, label)) return null;
    const ownPoints = pathFor(relation).points;
    if (ownPoints.length < 2 || !ownPoints.every(([x, y]) => isFinitePoint(x, y))) return null;
    const ownFinalPath = prepareCrossingPath(connectorPathSegments(ownPoints));
    const ownDistance = drawnPathRectClearance(ownFinalPath, label, 20);
    if (!(ownDistance >= Math.max(2, routeStrokeWidth(relation) / 2) && ownDistance <= 20)) return null;
    if (!connections.every((other, i) => i === index || !canRoute(other)
        || routeLabelDistance(pathFor(other).points, label, Math.max(4, ownDistance)) > ownDistance)) return null;
    if (routeArrowheads(composition.routes, true).some(({ marker }) => maskCoversArrowhead(label, marker))) return null;
    // Check the final route clearance in text mode too, where validation
    // messages from shared rules do not carry structured subjects.
    if (collectLabelRouteClearance({ labels: [label], routedRelations: composition.routes, threshold: 4 }).length) return null;
    if (legendMustFit && !legendFits(composition, pathFor)) return null;

    const problems = sceneValidationDiagnostics(composition, state.router);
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

  function verifyLabelAnchorRelease(original) {
    validateArchitecture(composition, state.router, { offerOverlapRepairs: false });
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

  function* frameChannelCandidates() {
    // Trunks share route geometry across relationships.
    if (composition.trunks) return;
    const runs = [...architectureOutlineRuns(composition)];
    if (!runs.length) return;
    const proposal = frameChannelPlacement(composition, runs);
    const next = proposal && compileFrameChannel(proposal, runs);
    if (next) yield next;
  }

  function compileFrameChannel(proposal, runs) {
    const { boxes, path, labelBoxes, route, shift, frame: movedFrame } = proposal;
    const bounds = boundsFor(boxes);
    if (frameConflicts(boxes, bounds)) return;
    const paths = new Map([...path].map(([relation, points]) =>
      [relation, { points, d: connectorPath(points), labelBox: labelBoxes.get(relation) }]));
    const router = {
      pathFor: relation => paths.get(relation),
      connectionEndpointSide: state.router.connectionEndpointSide,
    };
    const next = compileArchitecture(arch, {
      discoverFixes: false, prepared: { boxes, router, channelFont: composition.channelFont ?? null },
    });
    const after = next.composition;
    const afterRoutes = new Map(after.routes.map(entry => [entry.relation, entry]));
    const labelDistance = (paths, label) => drawnPathRectClearance(paths.get(label.relationIndex), label);
    const beforePaths = roundedRoutePaths(composition.routes), afterPaths = roundedRoutePaths(after.routes);
    const afterLabels = new Map(after.labels.map(label => [label.relation, label]));
    const beforeFrames = new Map(composition.titles.boundaries.map(frame => [frame.authoredIndex, frame]));
    const unchanged = (a, b) => Math.abs(a - b) <= NUMERIC_CLEARANCE_PX;
    const framesMatch = after.titles.boundaries.length === beforeFrames.size && after.titles.boundaries.every(frame => {
      const before = beforeFrames.get(frame.authoredIndex);
      if (!before || !unchanged(frame.x, before.x) || !unchanged(frame.width, before.width)) return false;
      if (before.wraps.every(id => movedFrame.wraps.includes(id))) {
        return unchanged(frame.y, before.y + shift) && unchanged(frame.height, before.height);
      }
      // A parent frame may extend to keep its translated child inside.
      return unchanged(frame.y, before.y) && (unchanged(frame.height, before.height)
        || (shift > 0 && movedFrame.wraps.every(id => before.wraps.includes(id))
          && frame.height > before.height && frame.height <= before.height + shift + NUMERIC_CLEARANCE_PX));
    });
    const drawnLabels = scene => drawnLabelProblems(scene, {
      allowOwnShaftMask: true, checkDrawnOwnership: true, checkTitleStrokes: true,
    });
    const crossings = scene => measuredCrossingPairs(scene.routes, { countAll: true });
    if (!framesMatch || afterRoutes.size !== composition.routes.length || afterLabels.size !== composition.labels.length
        || after.viewBox[0] !== composition.viewBox[0] || after.viewBox[1] > composition.viewBox[1] + Math.max(0, shift)
        || frameConflicts(after.boxes, after.titles.boundaries)
        || !improvesOutlineRuns(runs, after, route)
        || addsCrossings(crossings(composition), crossings(after))
        || addsFrameCrossings(composition, after, beforePaths, afterPaths)
        || composition.labels.some(label => !afterLabels.has(label.relation)
          || labelDistance(afterPaths, afterLabels.get(label.relation)) > labelDistance(beforePaths, label) + NUMERIC_CLEARANCE_PX)
        || !preservesLabels(drawnLabels(composition), drawnLabels(after))
        || !validatesCandidateScene(after, router)) return;
    return {
      ...next,
      buildLayoutReport(options) {
        const report = next.buildLayoutReport(options);
        if (report.routedPlacementCandidates !== undefined) {
          report.routedPlacementCandidates += countRoutedPlacementCandidates();
        }
        return report;
      },
    };
  }

  const countRoutedPlacementCandidates = () => placementRouteLimit - state.remainingPlacementRoutes
    + state.routedFrameLaneCandidates + state.routedStructuredCandidates
    + state.routedAuthoredSideCandidates + state.routedPinnedLabelCandidates;
  const { buildLayoutReport, renderSvg, renderLegend } = createArchitectureOutput({
    arch, auto, composition, components, connections, labelBoxes, pathFor,
    changeReview, componentSteps, architectureLegendEntries, grid, automaticPositions,
    countRoutedPlacementCandidates,
    discoverFixes,
    compileArchitecture, architectureLegendLayout,
  });

  return {
    validateArchitecture, labelRepairDiagnostics, hasValidFixedLegendLayout, buildLayoutReport, renderSvg, renderLegend,
    componentCapacitySize,
    endpointRoute(index) {
      const connection = connections[index];
      return {
        points: pathFor(connection).points,
        fromSide: state.router.connectionEndpointSide(connection, 'source'),
        toSide: state.router.connectionEndpointSide(connection, 'target'),
      };
    },
    hasVisibleLegend: () => architectureLegendEntries.length > 0 && legendFits(composition, pathFor),
    get legendRows() {
      return legendFootprint(architectureLegendEntries, architectureLegendLayout(composition)).rowCount;
    },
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
        const corners = prepareCrossingPath(connectorPathSegments(points).filter(segment => segment.control));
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
    composition, verifyLabelAnchorRelease, frameRepairSceneFits, frameChannelCandidates,
    repairDiagnostics: () => sceneValidationDiagnostics(composition, state.router),
    enclosures: () => frameEnclosures(composition.boxes, composition.titles.boundaries),
    predictedEnclosures: boxes => frameEnclosures(boxes, boundsFor(boxes)).length,
    finishedLabels: () => inDeclarationOrder(finishAutomaticLabels(planned, true, {
      sideOnly: true, canMove: label => !hasAuthoredLabelPlacement(label.relation),
    }).labels),
  };
}
