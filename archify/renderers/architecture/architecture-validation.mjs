import { connectorPathSegments } from '../shared/connector-style.mjs';
import { componentBox } from '../shared/layout-report.mjs';
import {
  asArray, isFinitePoint, formatRect, rectsOverlap, componentSeparationOptions,
  authoredStraightRouteAttrs, polylineSegments, segmentIntersectsRect, cleanEndpointSideProblems,
  cleanRouteRhythmProblems, cleanFlowProblems, cleanCrossingProblems,
  cleanAmbiguousCorridorProblems, collectArrowheadCollisions, cleanBorderRunProblems, labelPoint,
  frameBorderSegments, measureLabelObstacleFix, cleanLabelRouteClearanceProblems,
  cleanLabelCanvasContainmentProblems, relationshipSubject, labelPlacementControls, NUMERIC_CLEARANCE_PX,
} from '../shared/geometry.mjs';
import {
  duplicateDeclarationDiagnostics, withIsolatedDiagnosticRecording, throwDiagnosticProblems,
} from '../shared/diagnostics.mjs';
import { validateGridPlacement } from './grid.mjs';
import { availableNodeTextWidth, cardTextWidth, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { textUnits } from '../shared/utils.mjs';
import { brandTopRailProblem } from '../shared/brand-marks.mjs';
import { resolveNodeDrilldowns } from '../shared/svg-semantics.mjs';
import { automaticComponentPositions } from './automatic-placement.mjs';
import { svgPathIsOrthogonal } from '../shared/svg-path-analysis.mjs';
import { OUTLINE_RUN_GAP, OUTLINE_RUN_LENGTH } from './routing-geometry.mjs';
import { routeLabelDistance, hasAuthoredLabelPlacement, routeStrokeWidth, connectionLabelBoxAt } from './routing.mjs';
import { labelArrowheadMaskPairs, maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { prepareCrossingPath, visibleCrossings, drawnPathRectClearance } from '../shared/route-crossings.mjs';
import { cleanRouteDetourProblems } from '../shared/route-quality.mjs';
import {
  componentTextRows, componentTextFit, readerMinimumTextPx, meetsDesktopTextFloor, frameEnclosures,
  pinnedLabelsPreserved, hasAutomaticRouteGeometry, roundedRoutePaths, architectureOutlineRuns,
} from './architecture-composition.mjs';
import { boundaryRadius, forRouting, rectContains } from './architecture-boundaries.mjs';

const minimumConnectionDistance = 24;
const repairLimits = {
  sceneComponents: 24,
  sceneConnections: 48,
  boxSeparationComponents: 64,
  boxSeparationPairs: 16,
  overlapRouteProbes: 8,
  labelRouteProbes: 8,
  labelAnchorRuns: 4,
};

// Keep each warning on one line. The evidence retains the original text.
const caption = text => JSON.stringify(text.replace(/[\s\u0085]+/gu, ' ').trim());

// Rounding to the cutoff would make a warning look like a passing measurement.
function px(value, cutoff = 0) {
  const rounded = Number(value.toFixed(1));
  return rounded === cutoff ? Number(value.toFixed(4)) : rounded;
}

// Run only after selection. Some layout and repair probes reject any diagnostic.
export function architectureRouteAdvisories({ boxes, titles, routes, labels }) {
  if (!routes.length) return [];
  const proximity = 24;
  const card = id => caption(boxes.get(id)?.label || id);
  const endpoints = edge => `${card(edge.from)} → ${card(edge.to)}`;
  const paths = roundedRoutePaths(routes);
  const runsByRoute = new Map();
  for (const { route, ...run } of architectureOutlineRuns({ boxes, titles, routes }, paths)) {
    if (!runsByRoute.has(route)) runsByRoute.set(route, []);
    runsByRoute.get(route).push(run);
  }
  const diagnostics = [];
  const subject = ({ relation, relationIndex }) => ({
    ...relationshipSubject('architecture', 'connections', relationIndex, relation),
    path: `/connections/${relationIndex}`,
  });
  for (const [route, runs] of runsByRoute) {
    const { relation } = route;
    const name = relation.label ? `The ${caption(relation.label)} line` : `The line ${endpoints(relation)}`;
    runs.sort((a, b) => a.distancePx - b.distancePx || b.overlapLengthPx - a.overlapLengthPx);
    const [nearest] = runs;
    const outline = nearest.componentId ? card(nearest.componentId) : caption(nearest.frameLabel);
    diagnostics.push({
      code: 'architecture/outline-run', severity: 'warning', subject: subject(route),
      message: `${name} runs ${px(nearest.distancePx)} px from the ${nearest.side} edge of ${outline}`
        + ` for ${px(nearest.overlapLengthPx, OUTLINE_RUN_LENGTH)} px${runs.length > 1 ? ` (closest of ${runs.length} runs)` : ''}.`,
      evidence: { runs, thresholdPx: OUTLINE_RUN_GAP, minimumOverlapPx: OUTLINE_RUN_LENGTH },
      supportedFixes: ['If the line is hard to follow, leave more space between the cards you can move.'],
    });
  }
  const placed = new Map(labels.map(label => [label.relationIndex, label]));
  for (const route of routes) {
    const { relation, relationIndex, points } = route;
    const label = placed.get(relationIndex);
    if (!label || !hasAuthoredLabelPlacement(relation)) continue;
    const distance = drawnPathRectClearance(paths.get(relationIndex), label);
    if (!Number.isFinite(distance) || distance <= proximity + NUMERIC_CLEARANCE_PX) continue;
    const controls = labelPlacementControls(relation, points);
    const fix = controls.length ? `adjust ${controls.join(' and ')}` : 'remove labelSegment to allow automatic placement';
    diagnostics.push({
      code: 'architecture/label-drift', severity: 'warning', subject: subject(route),
      message: `The ${caption(label.label)} label is ${px(distance, proximity)} px from its line (${endpoints(relation)}).`,
      evidence: { label: label.label, distancePx: distance, thresholdPx: proximity },
      supportedFixes: [`If the label can move, ${fix} on connections[${relationIndex}]. Keep it clear of cards and other lines.`],
    });
  }
  return diagnostics;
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

export function createArchitectureValidator({
  discoverFixes, arch, auto, qualityProfile, connections, architectureLegendEntries, sceneValidationDiagnostics,
  enforcesBoundaryTitleComposition, requiresNestedBoundaryMembership, compileArchitecture, sceneTools,
  boundaryLayout, placement, measurements, routing,
}) {
  const showcase = qualityProfile === 'showcase';
  // Preserve undefined so border runs stay advisory unless a profile was requested.
  const gateProfile = { profile: qualityProfile, profileIsAuthoritative: true };
  const { canRoute, makeRouter, routedEndpointIds } = routing;
  const { grid, sizedComponents, automaticPositions, placementInput, measureComponent } = measurements;
  const { legendFits, resolveConnectionComposition, finishAutomaticLabels, routeArrowheads } = sceneTools;
  const { boundsFor } = boundaryLayout;
  const { simplifyFinishedComposition } = placement;

  function validateScene(originalScene, candidate, {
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
      radius: boundaryRadius(boundary),
    }));
    const problems = [];
    const diagnostics = [];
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
      // Standard fixed diagrams retain their authored width budgets. Showcase
      // and automatic placement also check the actual inset of each row.
      const card = showcase || auto ? componentTextRows(c, resolveNodeDrilldowns(c)) : null;
      const labelAvailableW = card?.rows.title.limit ?? c.width;
      const authoredLabelW = textUnits(c.label) * 6.6;
      const titleLines = card?.rows.title.parts ?? [c.label];
      const estLabelW = card ? Math.max(...titleLines.map(line => cardTextWidth(line, 8))) : authoredLabelW;
      if ((card && estLabelW > labelAvailableW) || (!inferredSize && authoredLabelW > c.width + 8)) {
        const minimumExplicitWidth = Math.ceil(Math.max(authoredLabelW - 8,
          card ? estLabelW + Math.max(44, c.width - labelAvailableW) : 0));
        const message = inferredSize
          ? `Label "${c.label}" needs ~${Math.ceil(estLabelW)}px at the 8px legible minimum, but component "${c.id}" provides ${labelAvailableW}px — shorten the label or provide a wider size.`
          : `Label "${c.label}" (~${minimumExplicitWidth}px required) is wider than component "${c.id}" (${c.width}px) — shorten the label or widen size.`;
        diagnostics.push({
          code: 'architecture/component-label-overflow', severity: 'error', message,
          subject: { diagramType: 'architecture', nodeId: c.id },
          evidence: inferredSize
            ? { text: c.label, minimumFontPx: 8, requiredWidthPx: Math.ceil(estLabelW), availableWidthPx: labelAvailableW }
            : { text: c.label, estimatedWidthPx: Math.round(estLabelW), availableWidthPx: labelAvailableW },
          supportedFixes: [
            `shorten component "${c.id}" label "${c.label}" while preserving its meaning`,
            inferredSize
              ? `or set component "${c.id}" size to [${minimumExplicitWidth}, ${c.height}]`
              : `or widen component "${c.id}" to at least ${minimumExplicitWidth}px`,
          ],
        });
        problems.push(message);
      }
      const brandRailProblem = titleLines.map(label => brandTopRailProblem({ ...c, label }, c.width, 8, 'Component')).find(Boolean);
      if (brandRailProblem) problems.push(brandRailProblem);
      if (showcase && !card.fits) {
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
      for (const [fieldKey, minimum] of [
        ['sublabel', componentTextFit.sublabelMinimum],
        ['tag', componentTextFit.tagMinimum],
      ]) {
        const value = c[fieldKey];
        if (!value) continue;
        const row = card?.rows[fieldKey];
        const availableTextW = row?.limit ?? availableNodeTextWidth(c.width);
        const minimumW = row
          ? Math.max(...(row.parts ?? [value]).map(line => cardTextWidth(line, minimum)))
          : minimumNodeTextWidth(value, minimum);
        if (minimumW > availableTextW) {
          const field = fieldKey === 'tag' ? 'Tag' : 'Sublabel';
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
    const requestedMinimumTextPx = arch.meta?.viewBox ? null : readerMinimumTextPx;
    const reflowAutoPositions = auto && list.some(box => !box.pos);
    const legendMustFit = arch.meta?.legend !== undefined
      || (offerOverlapRepairs && finiteComponentGeometry && architectureLegendEntries.length > 0
        && legendFits(originalScene, pathFor));
    const needsScene = routableConnections.length || asArray(arch.boundaries).length
      || legendMustFit || showcase || reflowAutoPositions;
    const probeScene = list.length <= repairLimits.sceneComponents && connections.length <= repairLimits.sceneConnections;
    const probeBoxSeparation = offerOverlapRepairs && finiteComponentGeometry
      && list.length <= repairLimits.boxSeparationComponents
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
    let remainingBoxSeparationPairs = repairLimits.boxSeparationPairs;
    let remainingOverlapRouteProbes = repairLimits.overlapRouteProbes;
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
              const scene = showcase
                ? simplifyFinishedComposition(finishAutomaticLabels(initial), proposal)
                : initial;
              if (showcase && !meetsDesktopTextFloor(scene, requestedMinimumTextPx)) return false;
              const candidateCanvas = { x: 0, y: 0, width: scene.viewBox[0], height: scene.viewBox[1] };
              const candidateBoundaries = scene.titles.boundaries;
              if (candidateBoundaries.some(boundary => !rectContains(candidateCanvas, boundary))
                  || (showcase && frameEnclosures(boxes, candidateBoundaries).length)) return false;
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
                ...gateProfile,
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
                  && (!showcase || scene.routes.every(({ relation, points }) =>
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

    // Boundaries: every explicit id must be unique; every wrapped id must exist; the computed box must stay in view.
    const seenBoundaryIds = new Map();
    for (const [boundaryIndex, boundary] of asArray(arch.boundaries).entries()) {
      if (boundary.id !== undefined) {
        if (seenBoundaryIds.has(boundary.id)) {
          const message = `Boundary id "${boundary.id}" duplicates /boundaries/${seenBoundaryIds.get(boundary.id)}/id.`;
          problems.push(message);
          diagnostics.push({
            code: 'architecture/duplicate-boundary-id', severity: 'error', message,
            subject: { diagramType: 'architecture', boundary: boundary.id, path: `/boundaries/${boundaryIndex}/id` },
            evidence: { id: boundary.id, firstPath: `/boundaries/${seenBoundaryIds.get(boundary.id)}/id`, duplicatePath: `/boundaries/${boundaryIndex}/id` },
            supportedFixes: [`Set /boundaries/${boundaryIndex}/id to a unique boundary id.`],
          });
        } else {
          seenBoundaryIds.set(boundary.id, boundaryIndex);
        }
      }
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
      const titleFitsFrame = boundary.title.straddlesTop
        ? boundary.title.x >= boundary.x - 1e-9
          && boundary.title.x + boundary.title.width <= boundary.x + boundary.width + 1e-9
          && boundary.title.y >= boundary.y - boundary.title.height / 2 - 1e-9
          && boundary.title.y + boundary.title.height <= boundary.y + boundary.height + 1e-9
        : rectContains(boundary, boundary.title);
      if (!titleFitsFrame) {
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
    if (showcase) {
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
        if (showcase && outsidePoints.length) {
          const message = `Connection "${conn.id || `${conn.from}->${conn.to}`}" extends outside the viewBox — move the measured outside route points inward or enlarge an authored viewBox for right/bottom overflow.`;
          diagnostics.push({
            code: 'layout/route-out-of-bounds', severity: 'error', message,
            subject: { diagramType: 'architecture', collection: 'connections', index: connIndex, ...(conn.id ? { id: conn.id } : {}), from: conn.from, to: conn.to },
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
            subject: { diagramType: 'architecture', collection: 'connections', index: connIndex, ...(conn.id ? { id: conn.id } : {}), from: conn.from, to: conn.to },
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
      ...gateProfile,
      includeSharedEndpoints: () => true,
      visiblePathFor: ({ points }) => prepareCrossingPath(connectorPathSegments(points)),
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
      ...gateProfile,
      includeSharedEndpoints: (left, right) => hasAutomaticRouteGeometry(left) && !left.labelAt
        && hasAutomaticRouteGeometry(right) && !right.labelAt,
      routeHint: 'adjust route/via or fromSide/toSide so distinct connections do not visually merge'
    }));
    if (showcase) {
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
      ...gateProfile,
      routeHint: 'adjust route/via or fromSide/toSide so the connection crosses the boundary perpendicularly instead of following its border'
    }));
    problems.push(...cleanRouteRhythmProblems({
      relations: arch.connections,
      endpointIds: routedEndpointIds,
      pathFor,
      diagramType: 'architecture',
      relationCollection: 'connections',
      ...gateProfile,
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
      profile: qualityProfile,
    }));
    // Connection labels must not land on top of components.
    const labelRects = connectionLabels;
    const recheckRoutes = connections.length > 1 || auto;
    // Even with a single connection, labelAt switches an adaptive grid to
    // fixed spacing. Offsets still use the original grid and its label size.
    const pinReflowsGrid = connections.length === 1 && Boolean(grid?.columns);
    const labelGapAxisTolerance = 0.0001;
    let remainingLabelRouteProbes = repairLimits.labelRouteProbes;
    let renderedArrowheads;
    for (const rect of labelRects) {
      const blockedComponents = [...components.values()].filter(c => rectsOverlap(rect, c, -2));
      const labelPinned = hasAuthoredLabelPlacement(rect.relation);
      const points = pathFor(rect.relation).points;
      const shortHorizontalGap = points.length === 2 && Math.abs(points[0][1] - points[1][1]) < labelGapAxisTolerance
        ? Math.abs(points[1][0] - points[0][0]) : null;
      const requiredGap = Math.ceil(rect.width + 16);
      if (showcase && !labelPinned && blockedComponents.length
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
          for (const { start: [x1, y1], end: [x2, y2] } of runs.slice(0, repairLimits.labelAnchorRuns)) {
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
        const ownPath = probeLabel && prepareCrossingPath(connectorPathSegments(points));
        const minimumOwnClearance = Math.max(2, routeStrokeWidth(relation) / 2);
        const placementFits = (x, y) => {
          if (recheckRoutes && (!probeScene || remainingLabelRouteProbes === 0)) return false;
          const candidate = connectionLabelBoxAt(relation, [x, y], { spacious: pinReflowsGrid });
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
          if (pinReflowsGrid && boundaries.length && sceneTools.drawnLabelProblems({
            ...originalScene, labels: [{ ...rect, ...candidate }],
          }).size) return false;
          renderedArrowheads ??= routeArrowheads(routes, true);
          if (renderedArrowheads.some(({ marker }) => maskCoversArrowhead(candidate, marker))) return false;

          if (!recheckRoutes) {
            return !legendMustFit || legendFits(originalScene, pathFor, labelRects.map(label =>
              label === rect ? { ...candidate, relation } : label));
          }

          return verifyPin([x, y]);
        };
        function verifyPin(labelAt) {
          if (!probeScene || remainingLabelRouteProbes === 0) return false;
          remainingLabelRouteProbes -= 1;
          const editedConnections = connections.map((conn, i) => i === index ? { ...conn, labelAt } : conn);
          const candidateProblems = withIsolatedDiagnosticRecording(() => {
            const proposal = compileArchitecture({ ...arch, connections: editedConnections }, { discoverFixes: false });
            if (pinReflowsGrid && sceneTools.drawnLabelProblems(proposal.composition).size) return null;
            return proposal.labelRepairDiagnostics(index, legendMustFit);
          });
          return candidateProblems !== null && improvesValidation(candidateProblems);
        };
        const atRoute = candidates.find(pinReflowsGrid ? verifyPin : ([x, y]) => placementFits(x, y));
        const labelAtFix = ([x, y]) => `set /connections/${index}/labelAt to [${x}, ${y}]`;
        for (const c of blockedComponents) {
          const obstacleFix = probeLabel
            ? measureLabelObstacleFix(rect, rect.lx, rect.ly, c, 'component', viewBox, components.values(), {
              placementFits,
              repairFits: pinReflowsGrid ? edit => !edit.labelAt || verifyPin(edit.labelAt) : undefined,
              exactOnly: recheckRoutes,
            }) : null;
          const placements = obstacleFix?.placements ?? [];
          const supportedFixes = [...new Set((atRoute ? [atRoute, ...placements] : placements).map(labelAtFix))];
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
      ...gateProfile,
    }));
    // See collectLabelCanvasOverflow in shared/geometry.mjs. An auto canvas now
    // covers these rects, so this reports authored viewBoxes and the origin side,
    // which growth cannot reach.
    problems.push(...cleanLabelCanvasContainmentProblems({
      labels: labelRects,
      viewBox,
      diagramType: 'architecture',
      relationCollection: 'connections',
      ...gateProfile,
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

  return validateScene;
}
