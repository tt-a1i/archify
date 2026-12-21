import { connectorPathSegments } from '../shared/connector-style.mjs';
import { junctionBends } from './junction-placement.mjs';
import {
  measuredCrossingPairs, overBudgetPerpendicularRoutes, crossingPlacementCandidates,
  frameAttachmentCandidates, perpendicularSideFoldCandidates, coordinatedFrameSwapCandidates,
  authoredFacePlacementCandidates,
} from './automatic-placement-candidates.mjs';
import { hasAuthoredLabelPlacement, pinnedLabelClearance, pinnedLabelLaneObstacles } from './routing.mjs';
import { READABLE_FRAME_GAP, clearsBypass } from './routing-geometry.mjs';
import { frameLanePlacements } from './frame-lane-placement.mjs';
import { prepareCrossingPath, drawnPathViolatesClearance, drawnPathRectClearance } from '../shared/route-crossings.mjs';
import {
  sceneBudget, exceedsRouteBudget, addsCrossings, hasAutomaticRouteGeometry, measureCandidateScene,
  refitBoxesToMargin, betterScore, pinnedLabelsPreserved, preservesLabels, meetsDesktopTextFloor,
  frameConflicts, frameEnclosures,
} from './architecture-composition.mjs';

export function createRouteRefinements({
  whollyInferred, connections, auto, sceneValidationDiagnostics, validatesCandidateScene, state,
  placement, sceneTools, boundaryLayout, measurements, routing,
}) {
  const { components } = state;
  const { canRoute, makeRouter } = routing;
  const { automaticPositions } = measurements;
  const { candidateLabelCheck, evaluateCandidateScene } = placement;
  const { drawnLabelProblems, resolveConnectionComposition, finishAutomaticLabels } = sceneTools;
  const { boundsFor } = boundaryLayout;

  function preservesEdgeBudgets(before, after) {
    const budgets = new Map(before.routes.map(route => [route.relation, sceneBudget([route])]));
    return after.routes.every(route => budgets.has(route.relation)
      && !exceedsRouteBudget(budgets.get(route.relation), sceneBudget([route])));
  }

  function finishedLabelCheck(scene) {
    return candidateLabelCheck(scene, next => drawnLabelProblems(next, { checkDrawnOwnership: true, checkTitleStrokes: true }));
  }

  // Measure the settled widths, including columns widened for their text.
  // Try the existing port and grid search with a full bypass lane only when
  // needed. Keep the valid baseline if the graph has no such corridor.
  function clearBypasses(finished) {
    const { next: initial } = finished;
    const clearsCards = ({ relation, points }) => clearsBypass(initial.boxes, relation, points);
    const inside = (frames, { from, to }, points) => frames.every(frame =>
      !frame.wraps.includes(from) || !frame.wraps.includes(to)
      || points.every(([x, y]) => x >= frame.x + READABLE_FRAME_GAP && y >= frame.y + READABLE_FRAME_GAP
        && x <= frame.x + frame.width - READABLE_FRAME_GAP && y <= frame.y + frame.height - READABLE_FRAME_GAP));
    const contained = frames => initial.routes.every(({ relation, points }) => inside(frames, relation, points));
    const clear = initial.routes.every(clearsCards);
    if (clear && contained(initial.titles.boundaries)) return finished;
    const frames = boundsFor(initial.boxes, initial.routes);
    const checkLabels = finishedLabelCheck(initial);
    if (clear && contained(frames) && !frameConflicts(initial.boxes, frames)) {
      // Keep a clear path in its existing lane when only the enclosing rim
      // needs to move. Refit the title and legend before accepting the frame.
      const { titles, viewBox } = resolveConnectionComposition(initial.boxes, finished.candidate.pathFor, frames);
      const next = { ...initial, titles, viewBox };
      if (meetsDesktopTextFloor(next) && checkLabels(next) && validatesCandidateScene(next, finished.candidate)) {
        return { ...finished, next };
      }
    }
    // Preserve direct links when another edge needs to change faces.
    const side = finished.candidate.connectionEndpointSide;
    const reservedSides = new Map(initial.routes.filter(route => route.points.length === 2 && clearsCards(route))
      .map(({ relation }) => [relation, { fromSide: side(relation, 'source'), toSide: side(relation, 'target') }]));
    const acceptsBypass = (conn, points) => clearsBypass(initial.boxes, conn, points) && inside(frames, conn, points);
    const proposal = evaluateCandidateScene(initial.boxes, {
      bounds: frames,
      routingOptions: { ...initial.routingOptions, acceptsBypass, reservedSides },
      checkDesktopFloor: true, checkEnclosures: true, checkRoundedComponents: true, tryIncidentRepairs: true,
      checkLabels, earlyReject: true,
    });
    if (!proposal || addsCrossings(measuredCrossingPairs(initial.routes), proposal.crossings)
        || proposal.next.routes.some(({ relation, points }) => reservedSides.has(relation) && points.length > 2)
        || !preservesEdgeBudgets(initial, proposal.next) || !proposal.isValid()) return finished;
    return proposal;
  }

  function retryCompactFanOut(finished) {
    const { next: initial } = finished;
    if (!state.automaticComposition || !whollyInferred) return finished;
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
    if (!whollyInferred || components.size > 16 || connections.length > 24 || state.rawBoundaries.length > 6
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
      state.routedAuthoredSideCandidates += 1;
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
    let remainingSideMoves = 12;
    for (const sideFor of crossingSidePreferences(sideBaseline.crossings, sideBaseline.candidate)) {
      if (!remainingSideMoves-- || !best.crossings.length) break;
      state.routedAuthoredSideCandidates += 1;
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
    let remainingCrossingMoves = 12;
    for (const sideFor of crossingSidePreferences(crossings, initialRouter, false)) {
      if (!remainingCrossingMoves-- || !bestCrossings.length) break;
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

  function refineAuthoredFaceOrder(finished) {
    if (!whollyInferred || components.size > 16 || connections.length > 24
        || connections.some(conn => !canRoute(conn) || !hasAutomaticRouteGeometry(conn)
          || hasAuthoredLabelPlacement(conn))
        || !connections.some(({ fromSide, toSide }) =>
          [fromSide, toSide].every(side => side && side !== 'auto'))) return finished;
    let best = finished;
    const routeLengthTolerance = 0.0001;
    const spanRatioTolerance = 0.0001;
    let remainingFaceOrders = 12;
    while (remainingFaceOrders > 0) {
      const initial = best.next;
      const measured = best === finished
        ? measureCandidateScene(initial, measuredCrossingPairs(initial.routes, { countAll: true })) : best;
      if (!measured.budget.routesOverSuggestedBends) break;
      const checkLabels = finishedLabelCheck(initial);
      const placements = authoredFacePlacementCandidates(initial);
      while (remainingFaceOrders > 0) {
        const { value: boxes, done } = placements.next();
        if (done) break;
        remainingFaceOrders -= 1;
        state.routedAuthoredSideCandidates += 1;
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
            || proposal.spans.length > measured.spans.length + routeLengthTolerance
            || proposal.spans.longest > measured.spans.longest + spanRatioTolerance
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
      const path = prepareCrossingPath(connectorPathSegments(points));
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
    const competingPinTieTolerance = 0.0001;
    let initialProblems;
    const checkLabels = (scene, detachedPins) => {
      initialProblems ??= measureLabelProblems(initial, 0);
      const problems = measureLabelProblems(scene, competingPinTieTolerance);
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
    let remainingDetours = 8;
    for (const { relation, blocked } of blockedRoutes) {
      const previous = best.candidate;
      for (const path of previous.pinnedLabelRouteCandidates(relation, blocked, initial.viewBox, previous.pathFor)) {
        if (!remainingDetours) break;
        remainingDetours -= 1;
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
      if (remainingDetours <= 0) break;
    }

    if (best !== finished && !validatesCandidateScene(best.next, best.candidate)) best = finished;
    if (state.rawBoundaries.some(boundary => boundary?.rect || boundary?.pos || boundary?.size)
        || initial.routes.some(({ relation }) => !hasAutomaticRouteGeometry(relation))) return best;
    // A compact plan can have several pinned masks across its routing lanes.
    // Translate the inferred arrangement while keeping nearby relationships
    // attached to their labels and preserving the rest of the label checks.
    const detachedPins = new Set(pins.filter(pin => {
      const { points } = initialRouter.pathFor(pin.relation);
      return drawnPathRectClearance(prepareCrossingPath(connectorPathSegments(points)), pin, 20) > 20;
    }).map(pin => String(pin.relationIndex)));
    const translationAttemptLimit = 8;
    for (const [dx, dy] of pinnedLabelTranslations(blockedRoutes)) {
      if (state.routedPinnedLabelCandidates >= translationAttemptLimit) break;
      const boxes = new Map([...initial.boxes].map(([id, box]) => [id, {
        ...box, x: box.x + dx, y: box.y + dy, cx: box.cx + dx, cy: box.cy + dy,
      }]));
      if ([...boxes.values()].some(box => box.x < 0 || box.y < 0)) continue;
      const translatedBounds = boundsFor(boxes);
      state.routedPinnedLabelCandidates += 1;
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

  return {
    retryCompactFanOut, clearBypasses, freeLoopSpine, refineAuthoredSidePlacement, reducePinnedLabelCrossings,
    refineAuthoredFaceOrder, clearPinnedLabelRoutes,
  };
}
