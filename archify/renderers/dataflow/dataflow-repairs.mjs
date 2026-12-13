import { withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { collectArrowheadCollisions, collectLabelRouteClearance } from '../shared/geometry.mjs';
import { addCardBackedLabelRepair, addCardBackedSublabelRepair, addEndpointReferenceRepairs, addReferenceBundles, endpointReferenceSearch,
  addVerifiedSceneRepair, applyRepairChanges, canProbeSceneRepairs, referenceProbe, groupedReferenceDiagnostics } from '../shared/reference-repair.mjs';
import { validateCrossCollectionContracts } from '../shared/diagram-semantics.mjs';
import { validateEngineeringProfile } from '../shared/engineering-profiles.mjs';
import { validateSchema } from '../shared/validator.mjs';
import { cloneDiagramWithBrandMarks } from '../shared/brand-marks.mjs';
import { DECLARED_WIDE_READER_RATIO, predictedFixedWidthOverflow } from '../shared/desktop-readability.mjs';
import { hasNewPinnedLabelCompetitor, pinnedLabelFitsNewRoute } from '../shared/route-crossings.mjs';
import { hasPinnedFlowGeometry } from './joint-label-routing.mjs';

import { assignMissingStageRows, layoutFailure, MAX_OWN_ROUTE_DISTANCE, stageX } from './dataflow-layout.mjs';
import { NODE_WIDTH_CODES, STAGE_WIDTH_CODE, HORIZONTAL_BOUNDS_CODE, VERTICAL_BOUNDS_CODES } from './dataflow-validation.mjs';

export function nodeEditPreservesLabels(before, after) {
  for (const pair of after.arrowheadMasks) {
    if (!before?.arrowheadMasks.has(pair)) return false;
  }
  // Failed row assignment has no routed baseline to compare against.
  if (!before) {
    // Standard SVG checks allow warnings, but a suggested slot must keep
    // every label clear of other routes and separate incoming arrowheads.
    if (collectArrowheadCollisions(after).length || collectLabelRouteClearance({ ...after, threshold: 4 }).length) return false;
    for (const [index, label] of after.pinnedLabels) {
      if (!pinnedLabelFitsNewRoute(index, { ...label, paths: after.paths }, label.halfStroke, MAX_OWN_ROUTE_DISTANCE)) return false;
    }
    return true;
  }
  for (const [index, label] of before.pinnedLabels) {
    const next = after.pinnedLabels.get(index);
    if (!next || (label.distance <= MAX_OWN_ROUTE_DISTANCE && next.distance > Math.max(16, label.distance + 2))
      || (label.distance >= label.halfStroke && next.distance < label.halfStroke)
      || hasNewPinnedLabelCompetitor(index, { ...label, paths: before.paths },
        { ...next, paths: after.paths }, MAX_OWN_ROUTE_DISTANCE)) return false;
  }
  return true;
}

export function createDataflowRepairs({ compileDataflowScene, compileRepairCandidate, measureDataflow }) {
function addReferenceRepairs(error, { dataflow, template, sourceEvidence, qualityProfile }) {
  const diagnostics = error.archifyDiagnostics;
  if (!diagnostics.some(({ code }) => code === 'dataflow/unknown-endpoint')) return;
  const search = endpointReferenceSearch(dataflow, 'nodes');
  const stageById = new Map(dataflow.nodes.map(({ id, stage }) => [id, stage]));
  const verifyReference = referenceProbe(dataflow, 'flows', compileRepairCandidate, {
    template, sourceEvidence, qualityProfile, hasVisibleLegend: error.visibleLegend,
    baselineLabelGeometry: error.referenceLabelGeometry,
  });
  const reference = ({ code, evidence }) => code === 'dataflow/unknown-endpoint' && { id: evidence.unknownNodeId };
  const skipVerify = groupedReferenceDiagnostics(diagnostics, reference);
  addEndpointReferenceRepairs(diagnostics, {
    diagramType: 'dataflow', ...search, verifyReference, allowSelfEdges: true, skipVerify,
    rank(eligible, { field, otherId }) {
      const anchorStage = stageById.get(otherId);
      const delta = id => anchorStage === undefined ? 0 : (stageById.get(id) - anchorStage) * (field === 'to' ? 1 : -1);
      return eligible.sort((a, b) => Number(delta(b) > 0) - Number(delta(a) > 0) || delta(a) - delta(b));
    },
  });
  addReferenceBundles(dataflow, 'nodes', diagnostics, {
    role: 'node', verifiedField: 'verifiedNodeId', verifyReference, reference,
  });
}

function addVerifiedStageRowRepair(error, { dataflow, qualityProfile, sourceEvidence, verifyRenderedSvg }) {
  const diagnostics = error.archifyDiagnostics;
  const overlaps = diagnostics.every(({ code, supportedFixes }) => code === 'dataflow/node-overlap' && !supportedFixes.length);
  const routeConflicts = diagnostics.every(({ code }) =>
    code === 'composition/proper-crossing' || code === 'composition/ambiguous-corridor');
  if (!diagnostics.length || (!overlaps && !routeConflicts)) return;

  const involvedNodes = new Set();
  const addFlowEndpoints = ({ from, to }) => {
    involvedNodes.add(from);
    involvedNodes.add(to);
  };
  for (const { subject, evidence } of diagnostics) {
    if (overlaps) {
      involvedNodes.add(subject.node);
      involvedNodes.add(evidence.otherId);
    } else {
      addFlowEndpoints(subject);
      addFlowEndpoints(evidence.otherRelationship);
    }
  }
  const involvedStages = new Set(dataflow.nodes.filter(node => involvedNodes.has(node.id)).map(node => node.stage));
  const baseline = error.measureNodeEditGeometry();
  const tested = new Set();

  function verifyChanges(edits) {
    // Apply exactly the emitted operations to the original input. Missing rows
    // stay missing and must compile with the new authored rows in place.
    const patched = { ...dataflow, nodes: [...dataflow.nodes] };
    for (const { index, row } of edits) patched.nodes[index] = { ...patched.nodes[index], row };
    try {
      const { svg, nodeEditGeometry } = withIsolatedDiagnosticRecording(() => compileDataflowScene({
        dataflow: patched, qualityProfile, sourceEvidence, discoverFixes: false, measureNodeEditGeometry: true,
      }), { capture: true });
      return (!error.visibleLegend || svg.includes(' data-legend=""'))
        && nodeEditPreservesLabels(baseline, nodeEditGeometry)
        && verifyRenderedSvg(svg, patched, { complete: true });
    } catch (proposalError) {
      if (!proposalError.archifyDiagnostics?.length) throw proposalError;
      return false;
    }
  }

  function findVerifiedPlacement(movableStages, movableNodes = null) {
    const unplaced = { ...dataflow, nodes: dataflow.nodes.map(node => {
      if (!movableStages.has(node.stage) || (movableNodes && !movableNodes.has(node.id))) return node;
      return { ...node, row: undefined };
    }) };
    let assignments;
    try {
      // The repair gate excludes geometry pins. Replay still uses the authored routes.
      assignments = withIsolatedDiagnosticRecording(() => assignMissingStageRows(
        unplaced, measureDataflow(unplaced, qualityProfile), { canReorder: true },
      ));
    } catch (proposalError) {
      if (!layoutFailure(proposalError)) throw proposalError;
      return null;
    }
    for (const placement of [assignments.ordered, assignments.baseline]) {
      if (!placement) continue;
      const edits = dataflow.nodes.flatMap(({ row }, index) =>
        row !== undefined && row !== placement[index].row ? [{ index, row: placement[index].row }] : []);
      const key = JSON.stringify(edits);
      if (!edits.length || tested.has(key)) continue;
      tested.add(key);
      if (verifyChanges(edits)) return edits;
    }
    return null;
  }

  let edits = involvedNodes.size ? findVerifiedPlacement(involvedStages, involvedNodes) : null;
  if (!edits) edits = findVerifiedPlacement(involvedStages);
  if (!edits) {
    const connectedNodes = new Set(involvedNodes);
    // Follow flow endpoints so two unrelated flows in one stage cannot join their components.
    for (const id of connectedNodes) {
      for (const { from, to } of dataflow.flows) {
        if (from === id) connectedNodes.add(to);
        if (to === id) connectedNodes.add(from);
      }
    }
    const connectedStages = new Set(dataflow.nodes.filter(node => connectedNodes.has(node.id)).map(node => node.stage));
    if (connectedStages.size > involvedStages.size) {
      edits = findVerifiedPlacement(connectedStages, new Set([...dataflow.nodes
        .filter(node => involvedStages.has(node.stage) || connectedNodes.has(node.id))
        .map(node => node.id)]));
    }
  }
  if (!edits) return;

  function tryReverting(shouldRevert) {
    const smaller = edits.filter(edit => !shouldRevert(edit));
    if (smaller.length && verifyChanges(smaller)) edits = smaller;
  }

  const editedStages = new Set(edits.map(({ index }) => dataflow.nodes[index].stage));
  if (editedStages.size <= 5) {
    const restoreOrder = [...editedStages].sort((a, b) => Number(involvedStages.has(a)) - Number(involvedStages.has(b)));
    for (const stage of restoreOrder) tryReverting(({ index }) => dataflow.nodes[index].stage === stage);
  }
  if (edits.length <= 8) {
    const priority = ({ index }) => {
      const { id, stage } = dataflow.nodes[index];
      return involvedNodes.has(id) ? 2 : Number(involvedStages.has(stage));
    };
    for (const edit of [...edits].sort((a, b) => priority(a) - priority(b))) {
      tryReverting(other => other === edit);
    }
  }

  const changes = edits.map(({ index, row }) => ({ op: 'replace', path: `/nodes/${index}/row`, value: row }));
  const diagnostic = diagnostics[0];
  diagnostic.evidence.verifiedRepair = {
    kind: 'optional-stage-row-placement', scope: 'complete-dataflow-compile', changes,
  };
  diagnostic.supportedFixes = [
    `If the authored rows are flexible, apply these edits together: ${changes.map(({ path, value }) =>
      `set ${path} to ${value}`).join(', ')}. Then run finalize for browser verification`,
    ...diagnostic.supportedFixes,
  ];
}

function addPresentationRepair(error, options) {
  const { dataflow, verifyRenderedSvg, qualityProfile } = options;
  if (!verifyRenderedSvg || !error.measureNodeEditGeometry || !canProbeSceneRepairs(dataflow, options)) return;
  const diagnostics = error.archifyDiagnostics;
  const widthProblems = diagnostics.filter(({ code }) => NODE_WIDTH_CODES.has(code));
  const stageProblem = diagnostics.find(({ code }) => code === STAGE_WIDTH_CODE);
  const errors = diagnostics.filter(({ severity }) => severity === 'error');
  const verticalOnly = errors.length > 0 && errors.length <= 8
    && errors.every(({ code }) => VERTICAL_BOUNDS_CODES.has(code))
    && !dataflow.flows.some(hasPinnedFlowGeometry);
  if (!widthProblems.length && !stageProblem && !verticalOnly) return;
  const isHorizontalOverflow = ({ code, evidence }) =>
    code === HORIZONTAL_BOUNDS_CODE && evidence.requiredViewBoxWidthPx;
  const baseline = error.measureNodeEditGeometry();

  function verify(changes, onViewportHeightIssue) {
    const candidate = cloneDiagramWithBrandMarks(dataflow);
    applyRepairChanges(candidate, changes);
    try {
      return withIsolatedDiagnosticRecording(() => {
        validateSchema('dataflow', candidate);
        validateCrossCollectionContracts('dataflow', candidate);
        validateEngineeringProfile('dataflow', candidate);
        const { svg, nodeEditGeometry } = compileDataflowScene({
          ...options, dataflow: candidate, discoverFixes: false, measureNodeEditGeometry: true,
        });
        return (!error.visibleLegend || svg.includes(' data-legend=""'))
          && nodeEditPreservesLabels(baseline, nodeEditGeometry)
          && verifyRenderedSvg(svg, candidate, { complete: true, onViewportHeightIssue });
      }, { capture: true });
    } catch (proposalError) {
      if (!proposalError.archifyDiagnostics?.length) throw proposalError;
      return false;
    }
  }

  if (verticalOnly) {
    const paths = [...new Set(errors.map(({ subject }) => subject.path))];
    if (paths.every(pointer => pointer.endsWith('/yOffset'))) {
      const changes = paths.sort((a, b) => Number(a.split('/')[2]) - Number(b.split('/')[2]))
        .map(path => ({ op: 'remove', path }));
      if (verify(changes)) {
        addVerifiedSceneRepair(dataflow, diagnostics, {
          kind: 'optional-y-offset-removal', changes, condition: 'If the authored vertical offsets are flexible, ', affected: errors,
        });
        return;
      }
    }
    const viewBox = dataflow.meta?.viewBox;
    if (Array.isArray(viewBox) && errors.every(({ code }) => code === 'dataflow/node-below-area')) {
      const [viewBoxWidth, height] = viewBox;
      const nextHeight = Math.max(...errors.map(({ evidence }) => Math.ceil(evidence.requiredViewBoxHeight)));
      if (nextHeight > height && predictedFixedWidthOverflow({
        viewBoxWidth, viewBoxHeight: nextHeight, readerFit: null, diagramType: null,
      }) === null) {
        const changes = [{ op: 'replace', path: '/meta/viewBox', value: [viewBoxWidth, nextHeight] }];
        if (verify(changes)) addVerifiedSceneRepair(dataflow, diagnostics, {
          kind: 'optional-viewbox-height', changes, condition: 'If the authored canvas height is flexible, ', affected: errors,
        });
      }
    }
    return;
  }

  function verifyCanvasWidth(floor, widthEdits = []) {
    const [, height] = dataflow.meta.viewBox;
    const edit = width => [...widthEdits, { op: 'replace', path: '/meta/viewBox', value: [width, height] }];
    let sawViewportHeightIssue = false;
    const changes = edit(floor);
    if (verify(changes, () => { sawViewportHeightIssue = true; })) return changes;
    if (qualityProfile !== 'showcase' || !sawViewportHeightIssue) return;
    const wider = Math.max(floor, Math.ceil(DECLARED_WIDE_READER_RATIO * height));
    if (wider === floor) return;
    const retry = edit(wider);
    if (verify(retry)) return retry;
  }

  const widths = new Map();
  for (const { subject, evidence } of widthProblems) {
    const index = Number(subject.path.split('/')[2]);
    const required = evidence.requiredWidthPx ?? evidence.minimumWidthPx;
    widths.set(index, Math.max(widths.get(index) ?? 0, required));
  }
  if (widths.size && widths.size <= 8) {
    const changes = [...widths].sort(([a], [b]) => a - b).map(([index, value]) => ({
      op: dataflow.nodes[index].width === undefined ? 'add' : 'replace', path: `/nodes/${index}/width`, value,
    }));
    let widthSawViewportIssue = false;
    if (!stageProblem && verify(changes, () => { widthSawViewportIssue = true; })) {
      const singleBrand = changes.length === 1 && changes[0].op === 'replace'
        ? widthProblems.find(({ code }) => code === 'layout/brand-top-rail') : undefined;
      addVerifiedSceneRepair(dataflow, diagnostics, {
        affected: widthProblems, primary: singleBrand,
        kind: 'optional-node-width', changes, condition: 'If the authored node widths are flexible, ',
      });
      // Preserve the existing single brand-width instruction for callers that use it.
      if (singleBrand) singleBrand.supportedFixes = [`set ${changes[0].path} to ${changes[0].value}`];
      return;
    }
    if (Array.isArray(dataflow.meta?.viewBox) && errors.every(diagnostic =>
      widthProblems.includes(diagnostic) || diagnostic === stageProblem || isHorizontalOverflow(diagnostic))) {
      const [oldWidth, height] = dataflow.meta.viewBox;
      const horizontalFloors = errors.filter(isHorizontalOverflow).map(({ evidence }) => evidence.requiredViewBoxWidthPx);
      const canvasFloor = Math.max(oldWidth, stageProblem?.evidence.requiredWidthPx ?? 0,
        ...horizontalFloors,
        ...[...widths].map(([index, width]) => Math.ceil(stageX(dataflow.nodes[index].stage) + width / 2 + 24)),
        widthSawViewportIssue && qualityProfile === 'showcase' ? Math.ceil(DECLARED_WIDE_READER_RATIO * height) : 0);
      if (canvasFloor > oldWidth) {
        const combined = verifyCanvasWidth(canvasFloor, changes);
        if (combined) {
          addVerifiedSceneRepair(dataflow, diagnostics, {
            affected: errors, primary: stageProblem ?? widthProblems[0],
            kind: 'optional-node-and-canvas-width', changes: combined,
            condition: 'If the authored node and canvas widths are flexible, ',
          });
          return;
        }
      }
    }
  }

  if (errors.length && errors.every(({ code }) => code === 'dataflow/node-label-overflow')) {
    addCardBackedLabelRepair(dataflow, 'nodes', errors, {
      role: 'node', fits: () => true, verifyReference: changes => verify(changes),
    });
  } else if (errors.length && errors.every(({ code }) => code === 'dataflow/node-sublabel-overflow')) {
    addCardBackedSublabelRepair(dataflow, 'nodes', diagnostics, {
      role: 'node', verifyReference: changes => verify(changes), affected: errors,
    });
  }

  if (!stageProblem || !Array.isArray(dataflow.meta?.viewBox)) return;
  const changes = verifyCanvasWidth(stageProblem.evidence.requiredWidthPx);
  if (!changes) return;
  addVerifiedSceneRepair(dataflow, diagnostics, {
    affected: diagnostics.filter(diagnostic => diagnostic === stageProblem || isHorizontalOverflow(diagnostic)),
    primary: stageProblem, kind: 'optional-viewbox-width', changes, condition: 'If the authored canvas width is flexible, ',
  });
}
  return { addReferenceRepairs, addVerifiedStageRowRepair, addPresentationRepair };
}
