import { alignFrameRows, stackFrames } from './compress-frames.mjs';
import { frameBandPlacements, improvesFrameBands } from './banded-frames.mjs';
import { reciprocalPair } from './routing-geometry.mjs';
import { CONNECTOR_CORNER_CLAMP, CONNECTOR_CORNER_RADIUS } from '../shared/connector-style.mjs';
import { hasAuthoredLabelPlacement, connectionLabelBoxAt, routeStrokeWidth } from './routing.mjs';
import {
  measuredCrossingPairs, compactTerminalPlacement, groupMovePreservesRoutes, strongestLayerOrder,
  frameEnclosureCandidates, crossingPlacementCandidates, frameAttachmentCandidates,
  centeredFanOutCandidates, terminalBranchCandidates, foldedChain, sharedNeighborCandidates,
  groupMoveCanPreserveRoutes, routeSpanMeasures, nearAlignmentCandidates, directLinkCandidates,
  sharedSinkColumnCandidates, chainReflowCandidates, blockedLinkCount, spineShortcutCandidates,
  directedColumnCandidates, dualHubBipartiteCandidates, cardsHaveClearance, compositionImbalance,
  pendantSubtreeCandidates,
} from './automatic-placement-candidates.mjs';
import {
  routeBudgetMetrics, rectsOverlap, labelPoint, frameBorderSegments,
  segmentRectClearanceWithin, segmentIntersectsRect, polylineSegments, asArray, isFinitePoint,
} from '../shared/geometry.mjs';
import { sharedFrameFanCandidates, spineFanOutCandidates } from './structured-subtree-candidates.mjs';
import { automaticComponentPositions } from './automatic-placement.mjs';
import { automaticGeometry } from './layered-placement.mjs';
import { maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { cachedCrossingPath } from '../shared/route-shape-cache.mjs';
import { drawnPathRectClearance, drawnPathViolatesClearance } from '../shared/route-crossings.mjs';
import { frameLanePlacements } from './frame-lane-placement.mjs';
import { frameSpinePlacement } from './frame-spine.mjs';
import { frameAttachmentLanes, frameReturnPlacements, sharedHubPlacement } from './frame-attachment-lanes.mjs';
import { labelBesideStraightShaft, facingLabelSpacingCandidate, sideCardPortPreferences } from './label-spacing-placement.mjs';
import { junctionCandidates, denseTerminalCandidates } from './junction-placement.mjs';
import { peripheralFramePlacement, sharedFrameTargetPlacements } from './frame-attachment-placement.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import {
  hasAutomaticRouteGeometry, frameEnclosures, frameConflicts, meetsDesktopTextFloor, labelProblems,
  measureCandidateScene, spacingDebt, corridorMeasures, preservesLabels, refitBoxesToMargin,
  placementOrigin, labelShaftSlots, labelFitsShaft, endpointLabelZones, frameOutline,
  roundedRoutePaths, addsCrossings, sceneBudget, exceedsRouteBudget, betterScore,
  scalableComponentText, componentTextFit,
} from './architecture-composition.mjs';
import { forRouting, layout } from './architecture-boundaries.mjs';

const spanRatioTolerance = 0.0001;
const routeLengthTolerance = 0.0001;
const borderDebtTolerance = 0.0001;
const corridorLengthTolerance = 0.0001;
const corridorDebtTolerance = 0.0001;
const portDebtTolerance = 0.0001;
const minimumLabelGap = 8;

const enclosureAttemptLimit = 4;

// A caption centered on an elbow can appear to belong to a neighboring
// route. Try the middle of a complete horizontal run and then either side
// of the midpoint, keeping the plate clear of both turns.
function horizontalCaptionPositions(slots, label) {
  const half = label.height / 2;
  const baseline = label.ly - label.y - half;
  const offset = half + 4;
  return slots.filter(slot => slot.axis === 0).flatMap(({ low, high, start }) => {
    const y = start[1] + baseline;
    return [0.5, 1 / 3, 2 / 3].flatMap(fraction => {
      const x = low + (high - low) * fraction;
      if (Math.min(x - low, high - x) < label.width / 2 + minimumLabelGap) return [];
      return [[x, y - offset], [x, y + offset]];
    });
  });
}

// Judge the same branches before and after centering the ranks. A local
// fork can be nested in several frames or have multiple links to one peer.
function framedFanOffset({ boxes, routes, titles }) {
  const fans = new Map();
  for (const { wraps } of titles.boundaries) {
    for (const { relation: { from, to } } of routes) {
      if (from === to || !wraps.includes(from) || !wraps.includes(to)) continue;
      if (!fans.has(from)) fans.set(from, new Set());
      fans.get(from).add(to);
    }
  }
  const branches = [...fans].filter(([, targets]) => targets.size > 1
    && new Set([...targets].map(id => boxes.get(id).cx)).size === 1);
  return placement => branches.reduce((sum, [hub, targets]) => {
    const centers = [...targets].map(id => placement.get(id).cy);
    return sum + Math.abs(placement.get(hub).cy - (Math.min(...centers) + Math.max(...centers)) / 2);
  }, 0);
}

export function createPlacementPasses({
  auto, arch, connections, largeScene, preservesDirectedColumns, validatesCandidateScene,
  sceneValidationDiagnostics, automaticLabelOwnershipMargin, qualityProfile, whollyInferred,
  inferredStructure, columnGroups, inferredBoxes, state, sceneTools, boundaryLayout, measurements,
  routing,
}) {
  const { components } = state;
  const { canRoute, pathFor, routePlacement, makeRouter } = routing;
  const { grid, automaticPositions, placementInput, sizedComponents, measureComponent } = measurements;
  const adaptiveGrid = Boolean(grid?.columns);
  const {
    resolveConnectionComposition, finishAutomaticLabels, routeArrowheads, drawnLabelProblems,
  } = sceneTools;
  const { boundsFor, slideTitleOffRoutes, autoViewBoxFor } = boundaryLayout;

  // Provable lower bound on the final [width, height] and area of a candidate
  // placement before routing/title expansion:
  // - resolveBoundaryTitles only widens frames symmetrically and never lowers
  //   a frame's bottom edge; extra route/label rects only raise maxX and maxY.
  // - autoViewBoxFor's width is monotonically non-decreasing in maxX.
  // - autoViewBoxFor's height adds legendFootprint.extraHeight >= 0, which can
  //   shrink if wider routes allow the legend to wrap onto fewer rows; using
  //   extraHeight = 0 guarantees minHeight <= finalViewBox[1] unconditionally.
  function minimumFinalViewBox(boxes, rawBounds) {
    const fixed = arch.meta?.viewBox;
    const minWidth = Array.isArray(fixed) && Number.isFinite(fixed[0])
      ? fixed[0]
      : autoViewBoxFor(boxes, rawBounds, [])[0];
    let minHeight;
    if (Array.isArray(fixed) && Number.isFinite(fixed[1])) {
      minHeight = fixed[1];
    } else {
      let maxY = 0;
      for (const box of boxes.values()) {
        if (isFinitePoint(box.x, box.y, box.width, box.height)) maxY = Math.max(maxY, box.y + box.height);
      }
      for (const rect of rawBounds) {
        if (isFinitePoint(rect.x, rect.y, rect.width, rect.height)) maxY = Math.max(maxY, rect.y + rect.height);
      }
      minHeight = Math.ceil(maxY + layout.margin + layout.legendH);
    }
    return { width: minWidth, height: minHeight, area: minWidth * minHeight };
  }

  // Compare a coordinated frame order with the original projected layout
  // before spending the local move allowance on one endpoint at a time.
  function orderedFramePlacement(initial, pairs) {
    if (!inferredStructure || components.size > 20 || connections.length > 28 || pairs.length < 2) return;
    // A single entry into an otherwise independent group gives its members
    // no competing external peers to order against.
    if (!initial.titles.boundaries.some(({ wraps }) => {
      const attached = new Set();
      for (const { from, to } of connections) {
        if (wraps.includes(from) !== wraps.includes(to)) attached.add(wraps.includes(from) ? from : to);
      }
      return attached.size > 1;
    })) return;
    const positions = automaticComponentPositions(placementInput, undefined, { orderFrames: true });
    const moved = new Map(sizedComponents.map(([component, size]) =>
      [component.id, measureComponent(component, size, positions)]));
    return tryFrameOrder(initial, pairs, { moved });
  }

  // A path may miss every component but still run through a group it
  // never visits. Ignore contacts within the rounded border of the frame.
  function crossesUnrelatedFrame({ routes, titles }) {
    return routes.some(({ relation: { from, to }, points }) => titles.boundaries.some(frame =>
      !frame.wraps.includes(from) && !frame.wraps.includes(to)
      && polylineSegments(points).some(segment => segmentIntersectsRect(segment, frame, -CONNECTOR_CORNER_RADIUS))));
  }

  function frameLayout(moved, maxArea) {
    const raw = boundsFor(moved);
    if (frameConflicts(moved, raw) || !cardsHaveClearance(moved)) return;
    const boxes = refitBoxesToMargin(moved, raw);
    const bounds = boundsFor(boxes);
    if (minimumFinalViewBox(boxes, bounds).area > maxArea) return;
    return { boxes, bounds };
  }

  function adoptFrameLayout({ boxes, bounds, candidate, next }) {
    state.router = candidate;
    state.rawBoundaries = bounds;
    for (const [id, box] of boxes) components.set(id, box);
    return next;
  }

  function tryFrameOrder(initial, pairs, { moved, routingOptions, avoidTransit }) {
    if ([...moved].every(([id, box]) => Math.abs(box.x - components.get(id).x) < 1
        && Math.abs(box.y - components.get(id).y) < 1)) return;
    const frame = frameLayout(moved, initial.viewBox[0] * initial.viewBox[1]);
    if (!frame) return;
    const { boxes, bounds } = frame;
    const baseline = measureCandidateScene(initial, pairs);
    const checkLabels = candidateLabelCheck(finishAutomaticLabels(initial),
      placed => drawnLabelProblems(placed, { allowOwnShaftMask: true, checkTitleStrokes: true }));
    // A rejected frame order must not displace a local repair at the end
    // of the ordinary routing allowance.
    state.routedFrameLaneCandidates += 1;
    const proposal = evaluateCandidateScene(boxes, {
      bounds, routingOptions, checkLabels, checkEnclosures: true,
      earlyReject: true, checkDesktopFloor: true, tryIncidentRepairs: true,
    });
    if (!proposal || proposal.crossings.length || proposal.bends > baseline.bends
        || (avoidTransit && crossesUnrelatedFrame(proposal.next))
        || proposal.spans.length > baseline.spans.length * 0.95 || proposal.area > baseline.area
        || exceedsRouteBudget(baseline.budget, proposal.budget) || !proposal.isValid()) return;
    return adoptFrameLayout({ ...frame, ...proposal });
  }

  // Use the same frame and card clearances as the two-frame order pass.
  // Explore a few complete routings without consuming local repair slots.
  function fitFrameBands(initial, pairs, fitWidth = false) {
    if (!state.rawBoundaries.length || components.size > 20 || connections.length > 28
      || (!fitWidth && pairs.length < 4 && initial.viewBox[1] <= 880)) return;
    const baseline = measureCandidateScene(initial, pairs);
    const checkLabels = next => !drawnLabelProblems(next, {
      allowOwnShaftMask: true, checkDrawnOwnership: true, checkTitleStrokes: true,
    }).size;
    let best, attempts = 0;
    function* plans() {
      if (fitWidth) return yield* alignFrameRows(initial, connections);
      yield* frameBandPlacements(initial, connections);
      if (qualityProfile !== 'showcase' || pairs.length < 4) return;
      let retried = false;
      for (const plan of stackFrames(initial, connections, placementInput.components)) {
        const previous = best;
        yield plan;
        // A return path may detour around an already straight request.
        // Try separating the pair only on a validated layout, and keep
        // the original candidate if moving the ports hurts another route.
        if (!retried && best !== previous && best.next.routes.some(({ relation, points }) =>
          points.length > 2 && connections.some(c => reciprocalPair(c, relation)))) {
          retried = true;
          yield { ...plan, routingOptions: { separateRuns: true } };
        }
      }
    }
    for (const plan of plans()) {
      const { moved, routingOptions, fold } = plan;
      const frame = frameLayout(moved, baseline.area * (fold || plan.sides ? 1.25 : 1));
      if (!frame) continue;
      if (++attempts > 6) break;
      state.routedFrameLaneCandidates++;
      const proposal = evaluateCandidateScene(frame.boxes, {
        bounds: frame.bounds, routingOptions, checkLabels, checkEnclosures: true, checkRoundedComponents: true,
        earlyReject: true, checkDesktopFloor: true, tryIncidentRepairs: true, countAllCrossings: true,
      });
      if (!proposal) continue;
      const count = proposal.crossings.reduce((sum, pair) => sum + pair[2], 0);
      if (fitWidth) {
        // A readable layout can spend a few extra corners, but should
        // never add crossings or sprawl onto a larger canvas.
        if (count > pairs.length || proposal.bends > baseline.bends + 4
          || proposal.spans.length > baseline.spans.length * 1.2 || proposal.area > baseline.area) continue;
      } else if (!improvesFrameBands(proposal, baseline, count, plan, initial.viewBox[1])) continue;
      const score = [count, Number(crossesUnrelatedFrame(proposal.next)), proposal.budget.maxBends,
        proposal.bends, -proposal.next.routes.filter(route => route.points.length === 2).length, proposal.spans.length];
      if (best && !betterScore(score, best.score)) continue;
      if (!checkLabels(proposal.next)) sceneTools.finishFrameTitles(proposal.next);
      if (!proposal.isValid()) continue;
      best = { ...proposal, score, ...frame };
      if (!count && !fold && !fitWidth) break;
    }
    if (!best) return;
    if (!fitWidth) state.placementSettled = true;
    return adoptFrameLayout(best);
  }

  function recoverWideFrames(scene) {
    if (qualityProfile !== 'showcase' || !inferredStructure || !state.automaticComposition
      || !state.rawBoundaries.length || meetsDesktopTextFloor(scene)) return;
    const next = fitFrameBands(scene, measuredCrossingPairs(scene.routes), true);
    if (next) return { next, candidate: state.router };
  }

  function chooseAutomaticPlacement() {
    if (!auto || arch.meta?.viewBox || components.size > 40 || connections.length > 64 || state.rawBoundaries.length > 24
        || [...components.values()].some(box => box.pos)
        || connections.some(conn => !canRoute(conn) || !hasAutomaticRouteGeometry(conn)
          || ['fromSide', 'toSide'].some(key => conn[key] && conn[key] !== 'auto')
          || hasAuthoredLabelPlacement(conn))) return null;
    const initial = resolveConnectionComposition(components, pathFor, state.rawBoundaries);
    const enclosures = qualityProfile === 'showcase'
      ? frameEnclosures(components, initial.titles.boundaries) : [];
    const spacingRouteGrowthLimit = 1.025;
    const spacingSpanRatioAllowance = 0.025;
    const terminalBranchPassLimit = 3;
    const terminalBranchAttemptLimit = 6;
    const terminalBranchAttemptsPerAttachment = 3;
    const sharedNeighborAttemptLimit = 4;
    const small = components.size <= 24 && connections.length <= 36;
    const crossings = measuredCrossingPairs(initial.routes);
    // Bound speculative work on congested multi-frame plans. Once each
    // edge averages over four crossing peers, rerouting every column for
    // cosmetic width changes is expensive. Finish the original labels
    // and let validation report any remaining conflicts.
    if (inferredStructure && state.rawBoundaries.length > 1 && connections.length > 24
        && crossings.length > 2 * connections.length && labelProblems(initial).size > 3) {
      state.placementSettled = true;
      return finishAutomaticLabels(initial);
    }
    const fitted = inferredStructure && fitFrameBands(initial, crossings);
    if (fitted) return fitted;
    if (inferredStructure && state.rawBoundaries.length === 2) {
      const lanes = sharedHubPlacement(initial, connections);
      const ordered = lanes && tryFrameOrder(initial, crossings, lanes);
      if (ordered) return ordered;
      // With branches on both sides, the middle row can exceed the area
      // budget or place a label between two parallel runs. Try a tighter
      // row before sending either branch around the entire frame.
      if (lanes?.paired) {
        const compact = sharedHubPlacement(initial, connections, { compact: true });
        const fitted = compact && tryFrameOrder(initial, crossings, compact);
        if (fitted) return fitted;
      }
    }
    if (inferredStructure && crossings.length && connections.length <= 24) {
      const placements = state.rawBoundaries.length === 1 ? [frameAttachmentLanes(initial, connections)]
        : crossings.length >= 2 ? frameReturnPlacements(initial, connections) : [];
      for (const lanes of placements) {
        const ordered = lanes && tryFrameOrder(initial, crossings, lanes);
        if (ordered) return ordered;
      }
    }
    if (state.rawBoundaries.length > 1) {
      const ordered = orderedFramePlacement(initial, crossings);
      if (ordered) return ordered;
      if (small && inferredStructure && state.rawBoundaries.length <= 3
          && (crossings.length || initial.routes.some(route => route.points.length > 3))) {
        const axis = frameSpinePlacement(initial, connections);
        const packed = axis && tryFrameOrder(initial, crossings, axis);
        if (packed) return packed;
      }
    }
    const canShorten = small && !enclosures.length;
    const compactTerminals = largeScene && !state.rawBoundaries.length && !meetsDesktopTextFloor(initial)
      ? compactTerminalPlacement(components, connections) : null;
    if (!enclosures.length && !crossings.length && !canShorten && !compactTerminals) return initial;
    const labels = labelProblems(initial);
    function measure(scene, pairs) {
      const { budget, spans, area, avoidable, imbalance, crossings } = measureCandidateScene(scene, pairs);
      return { bends: budget.routesOverSuggestedBends, stretch: budget.routesOverSuggestedStretch,
        ...spans, area, avoidable, imbalance, crossings };
    }
    const baseline = measure(initial, crossings);
    let best = { ...baseline, enclosures, scene: initial, router: state.router };
    const fitsFold = (height, area) => height < best.scene.viewBox[1] * 0.75 && area <= best.area * 1.25;
    let checkFoldLabels;
    function keepsLabels(scene, kind) {
      if (kind !== 'fold') return preservesLabels(labels, labelProblems(scene));
      // Compare settled labels on both sides. A label may cover its own straight shaft.
      checkFoldLabels ??= candidateLabelCheck(finishAutomaticLabels(best.scene),
        placed => drawnLabelProblems(placed, { allowOwnShaftMask: true }));
      return checkFoldLabels(scene);
    }
    function consider(moved, enclosureLimit = 0, kind = '', routingOptions) {
      if (!state.remainingPlacementRoutes || !preservesDirectedColumns(moved)) return;
      const bounds = boundsFor(moved);
      // Only enclosure recovery may need several moves to clear all scopes.
      if (!enclosureLimit && frameConflicts(moved, bounds)) return;
      if (kind === 'fold') {
        const { height, area } = minimumFinalViewBox(moved, bounds);
        if (!fitsFold(height, area)) return;
      }
      const candidate = routePlacement(moved, bounds, routingOptions);
      const composed = resolveConnectionComposition(moved, candidate.pathFor, bounds);
      const scene = kind === 'fan-out' || kind === 'terminal' || kind === 'fold' ? finishAutomaticLabels(composed) : composed;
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
            || next.longest > best.longest + spanRatioTolerance || next.area > best.area || next.length >= best.length - routeLengthTolerance
            || !groupMovePreservesRoutes(best.spans, next.spans)) return;
      } else if (kind === 'span' || kind === 'fan-out') {
        // Both normalizations matter: shrinking a mostly empty canvas must
        // still leave the longest route shorter relative to the whole view.
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || next.length >= best.length - routeLengthTolerance || next.area > best.area || next.longest > best.longest + spanRatioTolerance
            || next.spans.reduce((sum, span) => sum + span.centerRatio, 0)
              > best.spans.reduce((sum, span) => sum + span.centerRatio, 0) + spanRatioTolerance) return;
      } else if (kind === 'terminal') {
        if (nextCrossings.length > best.crossings.length || next.length >= best.length
            || scene.viewBox.some((size, axis) => size > initial.viewBox[axis]) || !meetsDesktopTextFloor(scene)) return;
      } else if (kind === 'spacing') {
        const old = spacingDebt(best.scene);
        const debt = spacingDebt(scene);
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || next.length > best.length * spacingRouteGrowthLimit || next.area > best.area || next.longest > best.longest + spacingSpanRatioAllowance
            || debt.portDebt > old.portDebt || debt.borderDebt > old.borderDebt + borderDebtTolerance
            || (debt.portDebt === old.portDebt && debt.borderDebt >= old.borderDebt - borderDebtTolerance)) return;
      } else if (kind === 'corridor') {
        const old = corridorMeasures(best.scene);
        const debt = corridorMeasures(scene);
        if (nextCrossings.length > best.crossings.length || next.bends > best.bends || next.stretch > best.stretch
            || next.length > best.length * spacingRouteGrowthLimit || next.area > best.area
            || debt.length > old.length + corridorLengthTolerance || debt.border > old.border + borderDebtTolerance || debt.debt > old.debt + corridorDebtTolerance
            || (debt.debt >= old.debt - corridorDebtTolerance && debt.border >= old.border - borderDebtTolerance)) return;
      } else if (kind === 'fold') {
        if (addsCrossings(best.crossings, nextCrossings) || next.bends > best.bends || next.stretch > best.stretch
            || !fitsFold(scene.viewBox[1], next.area) || !meetsDesktopTextFloor(scene)) return;
      } else if (order >= 0 || nextCrossings.length >= crossings.length || next.length > baseline.length + routeLengthTolerance
          || scene.viewBox.some((size, axis) => size > initial.viewBox[axis])) return;
      // Fitting readable titles can extend the frames beyond their routing bounds.
      if ((!nextEnclosures.length && frameConflicts(moved, scene.titles.boundaries))
          || !candidate.planIsClear(scene.viewBox, { checkProvisionalLabels: false })
          || !keepsLabels(scene, kind)) return;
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
        const moved = strongestLayerOrder(components, connections, state.rawBoundaries);
        if (moved) consider(moved);
      }
    } else if (enclosures.length) {
      while (state.remainingPlacementRoutes > 0 && best.enclosures.length) {
        const start = best;
        // Rank moves on frame geometry before spending any routing work.
        const proposals = [...frameEnclosureCandidates(start.scene.boxes, start.enclosures)]
          .map(moved => ({ moved, count: frameEnclosures(moved, boundsFor(moved)).length }))
          .sort((a, b) => a.count - b.count);
        for (const { moved } of proposals.slice(0, Math.min(state.remainingPlacementRoutes, enclosureAttemptLimit))) {
          consider(moved, start.enclosures.length);
        }
        if (start === best) break;
      }
      if (best.enclosures.length) return initial;
    } else if (best.crossings.length) {
      function tryCrossingMoves(candidates) {
        for (const moved of candidates) {
          if (state.remainingPlacementRoutes <= 0) break;
          consider(moved);
        }
      }
      tryCrossingMoves(crossingPlacementCandidates(components, connections, state.rawBoundaries, crossings));
      if (state.remainingPlacementRoutes && best.crossings.length) {
        tryCrossingMoves(frameAttachmentCandidates(best.scene.boxes, connections, best.scene.titles.boundaries, best.crossings));
      }
      // Around a single frame, local moves still have room on all sides.
      // Keep an improving layout available for the subsequent lane pass.
      if (state.rawBoundaries.length === 1 && best.router === state.router) {
        const ordered = orderedFramePlacement(initial, crossings);
        if (ordered) return ordered;
      }
    }
    if (canShorten) {
      for (const moved of centeredFanOutCandidates(best.scene)) {
        if (!state.remainingPlacementRoutes) break;
        consider(moved, 0, 'fan-out');
      }
      // Reserve an alternative when the accepted scene has competing lanes.
      const corridor = corridorMeasures(best.scene);
      const reserve = best.crossings.length ? 0 : (corridor.length || corridor.border ? 2 : 1);
      // The last branch can vacate an entire row. Restore only the original
      // upper inset before routing, so the score describes the final canvas.
      const origin = qualityProfile === 'showcase' && !state.rawBoundaries.length && automaticGeometry(arch)
        ? placementOrigin(components) : null;
      for (let pass = 0; pass < terminalBranchPassLimit && state.remainingPlacementRoutes > reserve; pass += 1) {
        const start = best;
        const moves = terminalBranchCandidates(start.scene, start.spans);
        let attempts = 0;
        const tried = new Map();
        for (const { moved, attach } of moves) {
          if (state.remainingPlacementRoutes <= reserve || attempts >= terminalBranchAttemptLimit) break;
          if ((tried.get(attach) ?? 0) >= terminalBranchAttemptsPerAttachment) continue;
          tried.set(attach, (tried.get(attach) ?? 0) + 1);
          attempts += 1;
          const boxes = origin ? refitBoxesToMargin(moved, [], { margin: origin, axes: [1], minimumShift: 0 }) : moved;
          consider(boxes, 0, 'span');
        }
        if (start === best) break;
      }
    }
    if (canShorten) {
      const debt = spacingDebt(best.scene);
      if (debt.portDebt) {
        consider(best.scene.boxes, 0, 'spacing', { spreadLanes: true });
        if (state.remainingPlacementRoutes > 1) {
          consider(best.scene.boxes, 0, 'spacing', { readablePorts: true, spreadLanes: true });
        }
      }
      if (debt.borderDebt) {
        consider(best.scene.boxes, 0, 'spacing', { frameClearance: 8 });
        if (debt.portDebt) consider(best.scene.boxes, 0, 'spacing', { frameClearance: 8, readablePorts: true });
      }
      const peripheral = peripheralFramePlacement(best.scene, layout);
      if (peripheral && cardsHaveClearance(peripheral)) {
        consider(refitBoxesToMargin(peripheral, boundsFor(peripheral)), 0, 'fold');
      }
      const unfolded = best;
      for (const moved of foldedChain(unfolded.scene)) {
        if (!state.remainingPlacementRoutes) break;
        consider(moved, 0, 'fold');
        if (best !== unfolded) break;
      }
      const corridor = corridorMeasures(best.scene);
      if (corridor.length || corridor.border) {
        consider(best.scene.boxes, 0, 'corridor', { ...best.routingOptions, separateRuns: true });
      }
    }
    if (canShorten && state.remainingPlacementRoutes) {
      // Judge grouped moves against the finished ordinary placement. Spending
      // this budget earlier can prevent a later branch or spacing repair.
      const origin = placementOrigin(best.scene.boxes);
      for (const { moved } of sharedNeighborCandidates(best.scene, best.spans).slice(0, sharedNeighborAttemptLimit)) {
        if (!state.remainingPlacementRoutes) break;
        if (!groupMoveCanPreserveRoutes(moved, best.scene.routes, best.spans)) continue;
        // Moving the only cards on an outer band can strand leading space.
        // Keep the existing outer inset by translating the inferred scene.
        const compact = refitBoxesToMargin(moved, [], { margin: origin, minimumShift: 0 });
        consider(compact, 0, 'group', best.routingOptions);
      }
    }
    if (best.router !== state.router) {
      state.router = best.router;
      for (const [id, box] of best.scene.boxes) components.set(id, box);
    }
    return { ...best.scene, routingOptions: best.routingOptions };
  }

  function fixedCanvasComposition(initial) {
    if (!automaticPositions || !arch.meta?.viewBox) return finishAutomaticLabels(initial);
    const scoreTieTolerance = 0.0001;
    const compare = (left, right) => {
      for (const [index, value] of left.entries()) {
        if (Math.abs(value - right[index]) > scoreTieTolerance) return value - right[index];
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

    const first = assess(initial, state.router);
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
      if (!state.remainingPlacementRoutes || (passing && fixedCanvasRecovery !== 'card-bounds')) break;
      const positions = automaticComponentPositions(placementInput, undefined, { fixedCanvasRecovery });
      consider(new Map(sizedComponents.map(([component, size]) =>
        [component.id, measureComponent(component, size, positions)])));
    }
    // The first placement may have an enclosure we can repair even when a
    // different invalid placement has fewer errors. Keep that starting point.
    let repair = first;
    while (!passing && state.remainingPlacementRoutes && components.size <= 40 && state.rawBoundaries.length <= 24) {
      const start = repair;
      const enclosures = frameEnclosures(start.scene.boxes, start.scene.titles.boundaries);
      const proposals = [...frameEnclosureCandidates(start.scene.boxes, enclosures)]
        .filter(moved => [...moved.values()].every(box => !box.pos || (box.x === box.pos[0] && box.y === box.pos[1])))
        .map(moved => ({ moved, count: frameEnclosures(moved, boundsFor(moved)).length }))
        .sort((a, b) => a.count - b.count);
      for (const { moved } of proposals.slice(0, Math.min(enclosureAttemptLimit, state.remainingPlacementRoutes))) {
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
    state.router = best.candidate;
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
      state.router.repairMaskedApproach(label.relation, before.viewBox, (next, sides, shorter) => {
        const routes = before.routes.map(route => route.relation === label.relation ? { ...route, ...next } : route);
        const arrowheads = routeArrowheads(routes);
        const slots = blocked ? labelShaftSlots(next.points, label) : null;
        if (slots && !slots.length) return false;
        const requiresSlot = slots ? rect => slots.some(slot => labelFitsShaft(rect, slot)) : undefined;
        const labels = blocked ? before.labels.map((rect, i) => i === index
          ? { ...rect, ...connectionLabelBoxAt(label.relation, labelPoint(label.relation, next.points), { spacious: adaptiveGrid }) } : rect) : before.labels;
        const candidate = finishAutomaticLabels({ ...before, labels, routes, arrowheads }, true, blocked ? {
          canMove: rect => rect.relation === label.relation, sideOnly: true, requiresSlot,
        } : undefined);
        const placed = candidate.labels[index];
        const path = cachedCrossingPath(next.points, CONNECTOR_CORNER_RADIUS, CONNECTOR_CORNER_CLAMP);
        const halfWidth = routeStrokeWidth(label.relation) / 2;
        if (placed === label || (requiresSlot && !requiresSlot(placed)) || maskCoversArrowhead(placed, ownMarker(candidate, placed))
            || candidate.labels.some(rect => (rect !== placed || blocked || !shorter)
              && drawnPathRectClearance(path, rect, halfWidth) < halfWidth)
            || !preservesLabels(baseline, labelProblems(candidate, automaticLabelOwnershipMargin))) return false;
        const proposedRouter = {
          pathFor: relation => relation === label.relation ? next : state.router.pathFor(relation),
          connectionEndpointSide: (relation, end) => relation === label.relation
            ? sides[end === 'source' ? 'fromSide' : 'toSide'] : state.router.connectionEndpointSide(relation, end),
        };
        if (!validatesCandidateScene(candidate, proposedRouter)) return false;
        repaired = candidate;
        return true;
      }, blocked);
    }
    return repaired;
  }

  // A finished-route trial changes at most two relationships. If a third
  // route still crosses an unrelated card, Clean Flow will reject every
  // such trial before any of them can be installed.
  function tooManyBlockedRoutes({ routes, boxes }) {
    let blocked = 0;
    for (const { relation, points } of routes) {
      const segments = polylineSegments(points);
      for (const box of boxes.values()) {
        if (box.id === relation.from || box.id === relation.to) continue;
        if (segments.some(segment => segmentIntersectsRect(segment, box, 2))) {
          if (++blocked > 2) return true;
          break;
        }
      }
    }
    return false;
  }

  function simplifyFinishedComposition(initial, sceneRouter = state.router, { tryIncidentRepairs = false } = {}) {
    const reattachmentGapTolerance = 0.0001;
    const straight = new Set(initial.routes.filter(({ points }) => points.length === 2).map(({ relation }) => relation));
    const boxes = [...initial.boxes.values()];
    const blockedStraightLabels = new Set(initial.labels.filter(label =>
      straight.has(label.relation) && boxes.some(box => rectsOverlap(label, box, -2))).map(label => label.relation));
    let current = !tryIncidentRepairs && blockedStraightLabels.size ? finishAutomaticLabels(initial, true, {
      canMove: label => blockedStraightLabels.has(label.relation), sideOnly: true,
    }) : initial;
    // Route trials must pass scene validation and cannot move boxes or frame bounds.
    if (qualityProfile === 'showcase' && frameEnclosures(current.boxes, current.titles.boundaries).length) return current;
    const borders = forRouting(initial.titles.boundaries).flatMap(frameBorderSegments);
    if (largeScene && tooManyBlockedRoutes(current)) {
      return tryIncidentRepairs && inferredStructure ? improveCaptions(current, boxes, borders) : current;
    }
    let beforeProblems;
    let outlines;
    const labelGap = (route, label) => segmentRectClearanceWithin({ start: route.points[0], end: route.points[1] }, label, Infinity);
    const detached = new Map();
    // Validation rejects every label overlapping a card. Only labels on
    // the proposed routes can move, and the cards stay fixed. The caller
    // has already charged this trial to its composition budget.
    const blockedLabels = current.labels.filter(label => boxes.some(box => rectsOverlap(label, box, -2)));
    function acceptRoutes(changes, clearsFrame = false, reattach = false) {
      const updates = new Map(changes.map(change => [change.conn, change]));
      if (blockedLabels.some(label => !updates.has(label.relation))) return false;
      const routes = current.routes.map(route => updates.has(route.relation)
        ? { ...route, ...updates.get(route.relation).routed } : route);
      const changedRoutes = routes.filter(route => updates.has(route.relation));
      const strokes = changedRoutes.map(({ points, relation }) => ({
        path: cachedCrossingPath(points, CONNECTOR_CORNER_RADIUS, CONNECTOR_CORNER_CLAMP), halfWidth: routeStrokeWidth(relation) / 2,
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
      // Label placement below can only move labels on the changed routes.
      if (current.labels.some(label => !updates.has(label.relation) && coversStroke(label))) return false;
      const protectedEndpoints = new Map(current.protectedEndpoints);
      for (const route of changedRoutes) {
        if (protectedEndpoints.has(route.relationIndex)) protectedEndpoints.set(route.relationIndex, endpointLabelZones(route));
      }
      const labels = current.labels.map(label => updates.has(label.relation)
        ? { ...label, ...connectionLabelBoxAt(label.relation, labelPoint(label.relation, updates.get(label.relation).routed.points), { spacious: adaptiveGrid }) }
        : label);
      const proposed = { ...current, routes, labels, titles, arrowheads, protectedEndpoints };
      const candidate = changes.some(({ conn }) => conn.label) ? finishAutomaticLabels(proposed, true, {
        canMove: label => updates.has(label.relation), sideOnly: changedRoutes.some(route => route.points.length === 2),
      }) : proposed;
      if (candidate.labels.some(label => updates.has(label.relation) && coversStroke(label))) return false;
      if (reattach && !changedRoutes.every(route => {
        const label = candidate.labels.find(label => label.relation === route.relation);
        const previous = current.routes.find(previous => previous.relation === route.relation);
        return labelGap(route, label) < labelGap(previous, detached.get(route.relation)) - reattachmentGapTolerance;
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
      blockedLabels.length = 0;
      beforeProblems = afterProblems;
      current = candidate;
      return true;
    }
    if (!tryIncidentRepairs) {
      sceneRouter.simplifyFinishedRoutes(initial.viewBox, borders, (conn, routed, sides, clearsFrame) =>
        acceptRoutes([{ conn, routed, sides }], clearsFrame), undefined, undefined, { repeat: !auto });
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
    const repaired = sceneRouter.repairFinishedRoutes(routeBounds, borders, acceptRoutes, {
      tryIncidentRepairs, checkBypasses: tryIncidentRepairs && inferredStructure,
    });
    if (repaired && (!auto || tryIncidentRepairs)) {
      sceneRouter.simplifyFinishedRoutes(current.viewBox, borders, (conn, routed, sides, clearsFrame) =>
        acceptRoutes([{ conn, routed, sides }], clearsFrame), undefined, entry => entry.points.length >= 4, { repeat: true });
    }
    return tryIncidentRepairs && inferredStructure ? improveCaptions(current, boxes, borders) : current;
  }

  function improveCaptions(current, boxes, borders) {
    const improved = spaceCaptions(current, boxes, borders);
    return improved !== current && candidateLabelCheck(current)(improved) ? improved : current;
  }

  // Keep a caption beside its straight shaft when looking for a roomier
  // slot. Once ports settle, include the actual frame rims in the check.
  function spaceCaptions(scene, cards, borders = [], overhangs) {
    const clear = rect => !cards.some(card => rectsOverlap(rect, card, 10))
      && !borders.some(border => segmentRectClearanceWithin(border, rect, minimumLabelGap) < minimumLabelGap);
    const canMove = label => overhangs?.has(label.relation) || !clear(label);
    if (!scene.labels.some(canMove)) return scene;
    const routes = new Map(scene.routes.map(route => [route.relation, route]));
    return finishAutomaticLabels(scene, true, {
      canMove, enforceSlot: true, sideOnly: true,
      preferredPositions: overhangs && (label => horizontalCaptionPositions(overhangs.get(label.relation) ?? [], label)),
      requiresSlot: label => {
        const route = routes.get(label.relation);
        const slots = overhangs?.get(label.relation);
        if (slots) return clear(label) && slots.some(slot => labelFitsShaft(label, slot));
        return clear(label) && (route.points.length !== 2 || labelBesideStraightShaft(route, label));
      },
    });
  }

  // Attach overhanging captions only after selecting the route plan. Shifting
  // one across a bend in a trial can displace a crossing-free placement.
  function attachCaptions(finished) {
    const { next: scene, candidate } = finished;
    if (!scene.labels.length) return finished;
    const labels = new Map(scene.labels.map(label => [label.relation, label]));
    const overhangs = new Map();
    for (const { relation, points } of scene.routes) {
      const label = labels.get(relation);
      if (!label || points.length <= 2) continue;
      const slots = labelShaftSlots(points, label);
      if (slots.length && !slots.some(slot => labelFitsShaft(label, slot))) overhangs.set(relation, slots);
    }
    const borders = forRouting(scene.titles.boundaries).flatMap(frameBorderSegments);
    const next = spaceCaptions(scene, [...scene.boxes.values()], borders, overhangs);
    return next !== scene && candidateLabelCheck(scene)(next) && validatesCandidateScene(next, candidate)
      ? { next, candidate } : finished;
  }

  function candidateLabelCheck(scene, measure = drawnLabelProblems) {
    let baseline;
    return next => preservesLabels(baseline ??= measure(scene), measure(next));
  }

  // A frame divides the gap between cards into separate caption slots.
  // Compact only if the labels crossing its rim can still fit on one side.
  function compactionLabels(scene, measure) {
    const checkLabels = candidateLabelCheck(scene, measure);
    if (!inferredStructure || !scene.titles.boundaries.length) return { checkLabels };
    const clear = (label, cards) => !cards.some(card => rectsOverlap(label, card, minimumLabelGap));
    const cards = [...scene.boxes.values()];
    const preserve = new Set(scene.labels.filter(label => clear(label, cards)
      && scene.titles.boundaries.some(({ wraps }) => wraps.includes(label.relation.from) !== wraps.includes(label.relation.to)))
      .map(label => label.relation));
    function repairLabels(next) {
      const moved = [...next.boxes.values()];
      const fits = label => !preserve.has(label.relation) || clear(label, moved);
      if (next.labels.every(fits)) return next;
      const improved = spaceCaptions(next, moved);
      return improved.labels.every(fits) ? improved : null;
    }
    return { checkLabels, repairLabels };
  }

  function evaluateCandidateScene(boxes, {
    bounds = boundsFor(boxes), routingOptions, useAllowance = false, repairFixedCanvas = true, labelOptions,
    checkDesktopFloor = false, desktopFloorBaseline, checkEnclosures = false, checkRoundedComponents = false, tryIncidentRepairs = false,
    countAllCrossings = false, checkLabels, repairLabels, canFinish, earlyReject = false,
  }) {
    if (earlyReject && !useAllowance && !preservesDirectedColumns(boxes)) return null;
    const candidate = (useAllowance ? routePlacement : makeRouter)(boxes, bounds, routingOptions);
    const composed = resolveConnectionComposition(boxes, candidate.pathFor, bounds);
    // finishAutomaticLabels and simplifyFinishedComposition never modify
    // viewBox, component boxes, boundary frame rects, or label/title font sizes.
    // Rejecting here avoids the expensive label-solver and finished-route
    // repair passes for candidates that already fail exact scene invariants.
    if (earlyReject && (
      !preservesDirectedColumns(boxes)
      || (largeScene && tooManyBlockedRoutes(composed))
      || (checkEnclosures && frameEnclosures(boxes, composed.titles.boundaries).length > 0)
      || (checkDesktopFloor && !meetsDesktopTextFloor(composed, undefined, desktopFloorBaseline))
      || (canFinish && !canFinish(composed))
    )) return null;
    let placed = finishAutomaticLabels(composed, repairFixedCanvas, labelOptions?.(composed));
    // Keep the reserved ports while trying the opposite side of a crowded shaft.
    if (routingOptions?.reservedSides && !checkLabels(placed)) {
      placed = finishAutomaticLabels(placed, repairFixedCanvas, { sideOnly: true });
    }
    // Shaft checks, validation and adoption must all see the same captions.
    const finished = { ...simplifyFinishedComposition(placed, candidate, { tryIncidentRepairs }), routingOptions };
    const next = repairLabels ? repairLabels(finished) : finished;
    if (!next) return null;
    const crossings = measuredCrossingPairs(next.routes, { countAll: countAllCrossings });
    return { candidate, next, ...measureCandidateScene(next, crossings), isValid: () =>
      preservesDirectedColumns(boxes)
      && (!whollyInferred || !frameConflicts(boxes, next.titles.boundaries))
      && (!checkDesktopFloor || meetsDesktopTextFloor(next, undefined, desktopFloorBaseline))
      && candidate.planIsClear(next.viewBox, { checkProvisionalLabels: false, checkRoundedComponents })
      && (!checkEnclosures || !frameEnclosures(boxes, next.titles.boundaries).length)
      && checkLabels(next) && validatesCandidateScene(next, candidate) };
  }

  function alignNearlyFacingCards(initial) {
    if (!state.automaticComposition || !whollyInferred || !state.remainingPlacementRoutes || components.size > 24) return initial;
    let current = initial;
    let attempts = 6;
    while (attempts && state.remainingPlacementRoutes) {
      const before = current;
      const previous = measureCandidateScene(before);
      const checkLabels = candidateLabelCheck(before);
      for (const { relation, boxes } of nearAlignmentCandidates(before)) {
        if (!attempts || !state.remainingPlacementRoutes) break;
        attempts -= 1;
        const evaluated = evaluateCandidateScene(boxes, {
          routingOptions: initial.routingOptions, useAllowance: true, checkEnclosures: true, checkLabels,
          earlyReject: true,
          canFinish: composed => !composed.viewBox.some((size, axis) => size > before.viewBox[axis]),
        });
        if (!evaluated) continue;
        const { next: after, candidate, crossings, budget, spans, isValid } = evaluated;
        if (after.routes.find(route => route.relation === relation).points.length !== 2
            || after.routes.some((route, index) => route.points.length > before.routes[index].points.length)
            || after.viewBox.some((size, axis) => size > before.viewBox[axis])
            || addsCrossings(previous.crossings, crossings)
            || spans.length > previous.spans.length + routeLengthTolerance
            || budget.routesOverSuggestedStretch > previous.budget.routesOverSuggestedStretch
            || !isValid()) continue;
        current = after;
        state.router = candidate;
        for (const [id, box] of boxes) components.set(id, box);
        break;
      }
      if (current === before) break;
    }
    return current;
  }

  function improveFrameLanes(initial) {
    const frameLaneExtentGrowthLimit = 1.025;
    const frameLaneAttemptLimit = 4;
    const frames = initial.titles.boundaries;
    if (!state.automaticComposition || !frames.length || frames.length > 4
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
    const captions = compactionLabels(initial, labelProblems);
    // Keep a separate routing allowance for small framed scenes.
    // Moving the last card out of the first row can leave that entire
    // row empty. Reclaim the space before routing and checking the move.
    const margin = placementOrigin(initial.boxes, frames);
    for (const moved of frameLanePlacements(initial, connections, affected, boundsFor).slice(0, frameLaneAttemptLimit)) {
      const boxes = inferredStructure
        ? refitBoxesToMargin(moved, boundsFor(moved), { margin, minimumShift: layout.margin }) : moved;
      state.routedFrameLaneCandidates += 1;
      const evaluated = evaluateCandidateScene(boxes, {
        repairFixedCanvas: false, checkEnclosures: true, ...captions, earlyReject: true,
        canFinish: composed => composed.viewBox[0] * composed.viewBox[1] <= initialArea
          && !composed.viewBox.some((size, axis) => size > initial.viewBox[axis] * frameLaneExtentGrowthLimit),
      });
      if (!evaluated) continue;
      const { next, candidate, area, budget: nextBudget, crossings: nextPairs, spans, isValid } = evaluated;
      const { length, spans: nextSpans } = spans;
      if (area > initialArea || next.viewBox.some((size, axis) => size > initial.viewBox[axis] * frameLaneExtentGrowthLimit)
          || straightChainLinks.some(index => nextSpans[index].bends
            || nextSpans[index].length > before.spans[index].length + routeLengthTolerance)) continue;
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
      state.router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
    }
    return best;
  }

  function tryFacingLabelSpacing(current, { moved, relations }, bounds, routingOptions) {
    // Even ordinary gap expansion can shrink fitted text below the desktop floor.
    const { next, candidate, crossings, budget, isValid } = evaluateCandidateScene(moved, {
      bounds, routingOptions, useAllowance: true, checkDesktopFloor: true, desktopFloorBaseline: current,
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
        || (routingOptions?.sideFor && spacingDebt(next).portDebt > spacingDebt(current).portDebt + portDebtTolerance)
        || !isValid()) return;
    return { candidate, next };
  }

  function reserveFacingLabelSpace(initial) {
    if (!whollyInferred || !state.remainingPlacementRoutes || !initial.labels.length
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
      state.router = candidate;
      for (const [id, box] of moved) components.set(id, box);
      current = next;
      return true;
    }
    const horizontal = facingLabelSpacingCandidate(current, true);
    const widened = applySpacing(horizontal, initial.routingOptions);
    const extended = state.remainingPlacementRoutes && applySpacing(facingLabelSpacingCandidate(current, false), initial.routingOptions);
    // Keep the ordinary proposals first. A side-card retry can use a spare
    // routing attempt without taking it away from a vertical label slot.
    if (horizontal && !widened && state.remainingPlacementRoutes) {
      const spacing = extended ? facingLabelSpacingCandidate(current, true) : horizontal;
      const sideFor = spacing && sideCardPortPreferences(current, spacing.relations);
      if (sideFor) applySpacing(spacing, { ...initial.routingOptions, sideFor });
    }
    return current;
  }

  function compactJunctions(initial) {
    // Compare with the finished ordinary layout so a rejected placement
    // cannot spend the routing attempts used by other repairs.
    if (!state.automaticComposition || components.size > 16 || connections.length > 24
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
    const captions = compactionLabels(initial);
    for (const { boxes: moved, junction, sideFor } of proposals) {
      const originalBounds = boundsFor(moved);
      // Keep the left inset unless it has at least another margin of unused space.
      const boxes = refitBoxesToMargin(moved, originalBounds, { axes: [0], minimumShift: layout.margin });
      const bounds = boxes === moved ? originalBounds : boundsFor(boxes);
      if (frameEnclosures(boxes, bounds).length) continue;
      if (!preservesDirectedColumns(boxes) || minimumFinalViewBox(boxes, bounds).area > baseline.area) continue;
      const evaluated = evaluateCandidateScene(boxes, {
        bounds, routingOptions: { separateRuns: true, sideFor }, checkDesktopFloor: true, ...captions,
        earlyReject: true,
        canFinish: composed => composed.viewBox[0] * composed.viewBox[1] <= baseline.area,
      });
      if (!evaluated) continue;
      const { candidate, next, crossings, budget, spans, bends, avoidable, area, isValid } = evaluated;
      const corridors = corridorMeasures(next);
      const newLabels = new Map(next.labels.map(label => [label.relation, label]));
      if (spans.length > baseline.spans.length - 32 || spans.length >= bestLength || area > baseline.area
          || bends > baseline.bends || avoidable > baseline.avoidable
          || exceedsRouteBudget(baseline.budget, budget) || crossings.length > baseline.crossings.length
          || corridors.length > oldCorridors.length + corridorLengthTolerance || corridors.border > oldCorridors.border + borderDebtTolerance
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
      state.router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
    }
    return best;
  }

  function reflowSmallDiagrams(initial, { direct = false } = {}) {
    const maxReflowWidth = 1100;
    const maxReflowHeight = 680;
    if (!state.automaticComposition || initial.titles.boundaries.length || components.size > 12 || connections.length > 24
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
      if (!preservesDirectedColumns(boxes)) continue;
      const bounds = boundsFor(boxes);
      const checksReflowExtent = !direct && !fan;
      if (checksReflowExtent) {
        const minBox = minimumFinalViewBox(boxes, bounds);
        const minAxis = axis ? minBox.height : minBox.width;
        const minOther = axis ? minBox.width : minBox.height;
        if (minAxis >= initial.viewBox[axis] * 0.8 || minOther > (axis ? maxReflowWidth : maxReflowHeight)) continue;
      }
      const evaluated = evaluateCandidateScene(boxes, {
        bounds, routingOptions: { separateRuns: true, sideFor }, checkDesktopFloor: true, checkLabels,
        earlyReject: true,
        canFinish: checksReflowExtent ? composed => composed.viewBox[axis] < initial.viewBox[axis] * 0.8
          && composed.viewBox[1 - axis] <= (axis ? maxReflowWidth : maxReflowHeight) : undefined,
      });
      if (!evaluated) continue;
      const { candidate, next, crossings, budget, spans, bends, avoidable, imbalance, isValid } = evaluated;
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
          || next.viewBox[1 - axis] > (axis ? maxReflowWidth : maxReflowHeight)) continue;
      const nextScore = [crossings.length, direct ? blocked : fan ? spans.length : next.viewBox[axis],
        bends, spans.length, imbalance.score];
      if ((score && !betterScore(nextScore, score)) || !isValid()) continue;
      best = next;
      bestRouter = candidate;
      score = nextScore;
    }
    if (bestRouter) {
      state.router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
    }
    return best;
  }

  function reduceDenseCrossings(initial, beforeDirect, initialRouter = state.router) {
    const denseCrossingPassLimit = 3;
    const denseTerminalCandidateLimit = 16;
    const uncrossedAreaGrowthLimit = 1.08;
    const uncrossedWidthAllowance = 48;
    let current = { next: initial, candidate: initialRouter };
    if (!state.automaticComposition || !whollyInferred || initial.titles.boundaries.length > 4
        || components.size < 5 || components.size > 16 || connections.length < 6 || connections.length > 24
        || connections.some(conn => conn.fromSide !== undefined || conn.toSide !== undefined)) return current;
    const pairs = measuredCrossingPairs(initial.routes);
    if (!pairs.length) return current;
    const baseline = measureCandidateScene(initial, pairs);
    const checkLabels = candidateLabelCheck(initial);
    if (pairs.length >= 2 && !beforeDirect) {
      let attempts = 0;
      for (const boxes of sharedFrameFanCandidates(initial, pairs)) {
        if (attempts === 2) break;
        if (!cardsHaveClearance(boxes) || [...boxes.values()].some(box => box.x < layout.margin || box.y < layout.margin)) continue;
        const bounds = boundsFor(boxes);
        if (frameConflicts(boxes, bounds) || minimumFinalViewBox(boxes, bounds).area > baseline.area) continue;
        attempts++;
        state.routedFrameLaneCandidates++;
        const proposal = evaluateCandidateScene(boxes, {
          bounds, checkLabels, checkDesktopFloor: true, checkEnclosures: true, earlyReject: true, tryIncidentRepairs: true,
        });
        if (!proposal || proposal.crossings.length || proposal.area > baseline.area || proposal.bends > baseline.bends
            || proposal.spans.length >= baseline.spans.length || exceedsRouteBudget(baseline.budget, proposal.budget)
            || !proposal.isValid()) continue;
        if (current.next === initial || proposal.bends < current.bends
            || (proposal.bends === current.bends && proposal.spans.length < current.spans.length)) current = proposal;
      }
    }
    if (current.next !== initial || initial.titles.boundaries.length > 2) return current;
    const oldBlocked = beforeDirect && blockedLinkCount(initial);
    const straightened = beforeDirect && new Set(initial.routes.filter((route, i) =>
      baseline.spans.spans[i].bends === 0 && beforeDirect.routes[i].points.length > 2).map(route => route.relation));
    const scoreFor = ({ crossings, avoidable, bends, spans }) => [crossings.length, avoidable, bends, spans.length];
    current = { ...current, ...baseline };
    const scores = new Map();
    for (let step = 0; step < denseCrossingPassLimit && current.crossings.length; step++) {
      let best;
      let score = scoreFor(current);
      const maxWidth = Math.max(initial.viewBox[0], current.next.viewBox[0]);
      const proposals = denseTerminalCandidates(current.next, current.crossings, {
        limit: denseTerminalCandidateLimit, refine: current.avoidable ? current.terminal : undefined,
      });
      for (const { boxes: moved, terminal, compactedSink } of proposals) {
        if (compactedSink && score[0] === 0) break;
        if (!preservesDirectedColumns(moved)) continue;
        const boxes = refitBoxesToMargin(moved, boundsFor(moved));
        const bounds = boundsFor(boxes);
        const minBox = minimumFinalViewBox(boxes, bounds);
        // These passes only move cards. A repeated layout must still beat the current score.
        const key = [...boxes.values()].map(b => [b.x, b.y, b.cx, b.cy]).join(';');
        if (scores.has(key) && !betterScore(scores.get(key), score)) continue;
        const maxPossibleWidthLimit = maxWidth + (minBox.area <= baseline.area * uncrossedAreaGrowthLimit ? uncrossedWidthAllowance : 0);
        if (minBox.width > maxPossibleWidthLimit) continue;
        if (compositionImbalance({ boxes, routes: initial.routes, titles: initial.titles, viewBox: [minBox.width, minBox.height] }).sunkenRoots
            > current.imbalance.sunkenRoots) continue;
        const proposal = evaluateCandidateScene(boxes, {
          bounds, routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkEnclosures: true, checkLabels,
          earlyReject: true,
          canFinish: composed => {
            const composedArea = composed.viewBox[0] * composed.viewBox[1];
            const composedWidthLimit = maxWidth + (composedArea <= baseline.area * uncrossedAreaGrowthLimit ? uncrossedWidthAllowance : 0);
            return composed.viewBox[0] <= composedWidthLimit
              && compositionImbalance(composed).sunkenRoots <= current.imbalance.sunkenRoots;
          },
        });
        if (!proposal) continue;
        const { next, crossings, budget, spans, avoidable, area, imbalance, isValid } = proposal;
        const nextScore = scoreFor(proposal);
        scores.set(key, nextScore);
        const widthLimit = maxWidth + (!crossings.length && area <= baseline.area * uncrossedAreaGrowthLimit ? uncrossedWidthAllowance : 0);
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
    const structuredAttemptLimit = 8;
    const uncrossedLimit = 0.9;
    const { next: initial } = finished;
    if (!inferredStructure || !state.automaticComposition || components.size > 16 || connections.length > 24) return finished;
    const baseline = measureCandidateScene(initial);
    const proposals = [...spineFanOutCandidates(initial)];
    if (!baseline.crossings.length && !proposals.length) return finished;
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
    if (baseline.crossings.length) proposals.push(
      ...[...sharedFrameTargetPlacements(initial, baseline.crossings)].map(boxes => ({ boxes })),
      ...spineShortcutCandidates(initial, baseline.crossings),
      ...columnGroups.flatMap(group => [...directedColumnCandidates(initial.boxes, inferredBoxes, group)]),
      ...(columnGroups.length ? [] : [...dualHubBipartiteCandidates(initial)]),
    );
    for (const { boxes: moved, sideFor, portOrderFor } of proposals) {
      if (state.routedStructuredCandidates >= structuredAttemptLimit) break;
      if (!preservesDirectedColumns(moved) || !cardsHaveClearance(moved)) continue;
      const boxes = moved === initial.boxes ? moved : refitBoxesToMargin(moved, boundsFor(moved));
      state.routedStructuredCandidates += 1;
      const proposal = evaluateCandidateScene(boxes, {
        routingOptions: { separateRuns: true, sideFor, portOrderFor },
        checkDesktopFloor: true, checkEnclosures: true, checkLabels: portOrderFor ? checkNestedLabels : checkLabels,
        earlyReject: true,
      });
      if (!proposal) continue;
      // Replacing an uncrossed layout must save at least 10% in both measures.
      if (!baseline.crossings.length && (proposal.crossings.length || proposal.bends > baseline.bends
          || proposal.spans.length > baseline.spans.length * uncrossedLimit
          || proposal.area > baseline.area * uncrossedLimit)) continue;
      const nextScore = scoreFor(proposal, proposal.next.boxes);
      if (exceedsRouteBudget(baseline.budget, proposal.budget)
          || !betterScore(nextScore, score) || !proposal.isValid()) continue;
      best = proposal;
      score = nextScore;
    }
    return best;
  }

  function balanceFanOutPlacement(initial, ordinary) {
    const balancedFanOutWidth = 1060;
    const leadingVoidPrecision = 1000;
    if (!state.automaticComposition || !whollyInferred || components.size > 16
        || connections.some(conn => conn.fromSide !== undefined || conn.toSide !== undefined)) return ordinary;
    // A spine through the first or last local branch leaves a corner empty
    // and sends longer links through that branch's row. Compare the whole
    // incoming chain and its external peers on a centered set of ranks.
    const frames = initial.titles.boundaries;
    if (frames.length && !inferredStructure) return ordinary;
    const offset = framedFanOffset(initial);
    const initialOffset = offset(initial.boxes);
    if (frames.length && !initialOffset) return ordinary;
    const pairs = measuredCrossingPairs(initial.routes);
    const initialImbalance = compositionImbalance(initial);
    if (!initialOffset && !initialImbalance.score && pairs.length < 2) return ordinary;
    const positions = automaticComponentPositions(placementInput, undefined, { balanceFanOut: true });
    let boxes = new Map(sizedComponents.map(([component, size]) =>
      [component.id, measureComponent(component, size, positions)]));
    if (frames.length) {
      boxes = refitBoxesToMargin(boxes, boundsFor(boxes), { margin: placementOrigin(initial.boxes, frames) });
      if (offset(boxes) >= initialOffset || frameConflicts(boxes, boundsFor(boxes))) return ordinary;
    }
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
    const widthLimit = improvesBalance ? Math.max(initial.viewBox[0], balancedFanOutWidth) : initial.viewBox[0];
    const ordinaryMetrics = ordinary.crossings ? ordinary : measureCandidateScene(ordinary.next);
    const scoreFor = ({ crossings, imbalance, avoidable, bends, spans }, scene) =>
      [crossings.length, imbalance.sunkenRoots, Math.round(imbalance.leadingVoid * leadingVoidPrecision), avoidable,
        offset(scene.boxes), bends, spans.length];
    if (balanced.next.viewBox[0] > widthLimit || avoidable > ordinaryMetrics.avoidable
        || exceedsRouteBudget(ordinaryMetrics.budget, budget)
        || (frames.length && balanced.next.viewBox[1] > ordinary.next.viewBox[1])
        || !betterScore(scoreFor(balanced, balanced.next), scoreFor(ordinaryMetrics, ordinary.next))) return ordinary;
    return balanced;
  }

  function harmonizeColumnWidths(finished) {
    const maxColumnWidth = 256;
    const minColumnWidth = 128;
    const { next: initial } = finished;
    if (!state.automaticComposition || !whollyInferred || components.size < 2 || components.size > 24
        || connections.some(conn => conn.fromSide !== undefined || conn.toSide !== undefined)) return finished;
    const authoredSizedIds = new Set(asArray(arch.components).filter(c => c.size).map(c => c.id));
    const comfortableWidthFor = box => {
      if (authoredSizedIds.has(box.id)) return box.width;
      const sublabelFont = scalableComponentText.test(box.sublabel ?? '')
        ? componentTextFit.sublabelScalable : componentTextFit.sublabelPreferred;
      return Math.min(maxColumnWidth, Math.ceil(Math.max(
        minColumnWidth, box.width, minimumNodeTextWidth(box.sublabel, sublabelFont) + 18,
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
      // Growing cards around their centers consumes both neighboring label
      // slots. Re-measure the facing gaps before rerouting the wider columns.
      if (inferredStructure && cur.labels.length) {
        const spacing = facingLabelSpacingCandidate({
          boxes: moved, routes: cur.routes.filter(route => route.points.length === 2),
          labels: cur.labels, titles: { boundaries: boundsFor(moved) },
        }, true);
        if (spacing) moved = spacing.moved;
      }
      const bounds = boundsFor(moved);
      if (frameEnclosures(moved, bounds).length) return null;
      const proposal = evaluateCandidateScene(moved, {
        bounds, routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkEnclosures: true,
        checkLabels: candidateLabelCheck(cur), earlyReject: true,
      });
      if (!proposal) return null;
      const { next, crossings, budget, bends, avoidable, isValid } = proposal;
      const corridors = corridorMeasures(next);
      const newLabels = new Map(next.labels.map(label => [label.relation, label]));
      if (crossings.length > base.crossings.length || addsCrossings(base.crossings, crossings)
          || bends > base.bends || avoidable > base.avoidable
          || exceedsRouteBudget(base.budget, budget)
          || spacingDebt(next).portDebt > oldDebt.portDebt + portDebtTolerance
          || corridors.border > oldCorridors.border + borderDebtTolerance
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
    const reducedBendAreaGrowthLimit = 1.04;
    const unchangedBendAreaGrowthLimit = 1.0001;
    if (!state.automaticComposition || !whollyInferred || components.size > 16 || connections.length > 24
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
        if (!preservesDirectedColumns(boxes) || minimumFinalViewBox(boxes, bounds).area > baseline.area * reducedBendAreaGrowthLimit) continue;
        const evaluated = evaluateCandidateScene(boxes, {
          bounds, routingOptions: { separateRuns: true }, checkDesktopFloor: true, checkEnclosures: true, checkLabels,
          earlyReject: true,
          canFinish: composed => composed.viewBox[0] * composed.viewBox[1] <= baseline.area * reducedBendAreaGrowthLimit,
        });
        if (!evaluated) continue;
        const { candidate, next, crossings, budget, spans, bends, avoidable, area, isValid } = evaluated;
        const corridors = corridorMeasures(next);
        const newLabels = new Map(next.labels.map(label => [label.relation, label]));
        const score = [crossings.length, bends, spans.length];
        const maxArea = baseline.area * (bends < baseline.bends ? reducedBendAreaGrowthLimit : unchangedBendAreaGrowthLimit);
        if (crossings.length > baseline.crossings.length || addsCrossings(baseline.crossings, crossings)
            || bends > baseline.bends || avoidable > baseline.avoidable
            || spans.length > baseline.spans.length - 32 || area > maxArea
            || spans.spans.some((span, i) => span.length > baseline.spans.spans[i].length + 64)
            || exceedsRouteBudget(baseline.budget, budget)
            || corridors.border > oldCorridors.border + borderDebtTolerance
            || next.routes.some((route, i) => (current.routes[i].points.length === 2 && route.points.length > 2)
              || (labelSlots.has(route.relation) && !labelBesideStraightShaft(route, newLabels.get(route.relation))))
            || !betterScore(score, bestScore) || !isValid()) continue;
        best = next;
        bestRouter = candidate;
        bestScore = score;
      }
      if (!bestRouter) break;
      state.router = bestRouter;
      for (const [id, box] of best.boxes) components.set(id, box);
      current = best;
    }
    return current;
  }

  return {
    chooseAutomaticPlacement, recoverWideFrames, fixedCanvasComposition, repairFixedCanvasLabels,
    simplifyFinishedComposition, candidateLabelCheck, evaluateCandidateScene, alignNearlyFacingCards,
    improveFrameLanes, reserveFacingLabelSpace, compactJunctions, reflowSmallDiagrams,
    reduceDenseCrossings, refineStructuredPlacement, balanceFanOutPlacement, harmonizeColumnWidths,
    compactLateralSubtrees, attachCaptions,
  };
}
