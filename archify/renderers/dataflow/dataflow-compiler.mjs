import { esc, renderDefinitions, renderSemanticSigil, textUnits } from '../shared/utils.mjs';
import { animateAttr, focusEdgeAttrs, focusNodeAttrs, focusNodeTitle, renderDrilldownMark, resolveNodeDrilldowns, wrapSingleChildAnchor, svgAccessibleText, svgRootAttrs } from '../shared/svg-semantics.mjs';
import { validateCrossCollectionContracts } from '../shared/diagram-semantics.mjs';
import { duplicateDeclarationDiagnostics, throwDiagnosticProblems, withIsolatedDiagnosticRecording, rendererFailure } from '../shared/diagnostics.mjs';
import { addCardBackedLabelRepair, addCardBackedSublabelRepair, addEndpointReferenceRepairs, addEndpointSideRepair, addReferenceBundles, endpointReferenceSearch,
  addVerifiedSceneRepair, applyRepairChanges, canProbeSceneRepairs, referenceProbe, groupedReferenceDiagnostics } from '../shared/reference-repair.mjs';
import { resolveLegend, renderLegend as renderResolvedLegend, legendFootprint, measureLegend } from '../shared/legend.mjs';
import { availableNodeTextWidth, fittedNodeFontSize, minimumNodeTextWidth, nodeLabelLayout } from '../shared/text-fit.mjs';
import { brandLabelFitWidth, brandMarkFor, brandMetadataFor, cloneDiagramWithBrandMarks, measureBrandTopRailProblem, renderBrandMark } from '../shared/brand-marks.mjs';
import { validateEngineeringProfile } from '../shared/engineering-profiles.mjs';
import { validateSchema } from '../shared/validator.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeNodeAttrs, changeReviewFor, reviewLegendEntries, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { DECLARED_WIDE_READER_RATIO, minimumReadableSourceTextPx, predictedFixedWidthOverflow } from '../shared/desktop-readability.mjs';
import { placeAutomaticLabels } from '../shared/automatic-labels.mjs';
import { shortestOrthogonalGridRoute } from '../shared/route-quality.mjs';
import { paintedRouteStrokeWidth, prepareRouteInk, routeInkStaysClear } from '../shared/route-proposal-clearance.mjs';
import { arrowheadForPath, fixedArrowheadScales, labelArrowheadMaskPairs, maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { drawnPathRectClearance, drawnPathViolatesClearance, hasNewPinnedLabelCompetitor, prepareCrossingPath } from '../shared/route-crossings.mjs';
import { assignStageRows, nodeGap, rowTops, stageRowBounds } from './stage-rows.mjs';
import { hasPinnedFlowGeometry, repairLabelRoutes } from './joint-label-routing.mjs';
import { FLOW_LABEL_HEIGHT, flowLabelSize, wrapBlockedFlowLabels } from './label-capacity.mjs';
import {
  asArray,
  isFinitePoint,
  rectsOverlap,
  cleanEndpointSideProblems,
  cleanFlowProblems,
  cleanCrossingProblems,
  collectAmbiguousCorridors,
  collectBorderRuns,
  cleanAmbiguousCorridorProblems,
  cleanBorderRunProblems,
  frameBorderSegments,
  cleanRouteRhythmProblems,
  collectRouteRhythmIssues,
  cleanLabelRouteClearanceProblems,
  cleanLabelCanvasContainmentProblems,
  suggestLabelObstacleFix,
  suggestLabelPairFix,
  anchor,
  automaticPortSpread,
  alignAutomaticFacingPorts,
  automaticPortRhythmBridge,
  segmentIntersectsRect,
  segmentRectClearanceWithin,
  routeHonorsEndpointSides,
  normalizeRoutePoints,
  routeBudgetMetrics,
  polylineSegments as segmentsOf,
  legacyDefaultFromSide as defaultFromSide,
  legacyDefaultToSide as defaultToSide,
  chosenSide,
  polylinePath,
  routePointsValue,
  authoredStraightRouteAttrs,
  labelPoint as legacyLabelPoint,
  componentFill,
  componentText,
  arrowClassMap,
  edgeLabelAccent,
  properSegmentIntersection
} from '../shared/geometry.mjs';

const nodeTextFit = {
  sublabelPreferred: 7,
  sublabelMinimum: 6,
  tagPreferred: 7,
  tagMinimum: 6,
};

const layoutFailure = error => error?.archifyDiagnostics?.length
  && error.message.startsWith('Data-flow layout validation failed:');

const layout = {
  stageY: 46,
  stageH: 36,
  stageBottomPad: 74,
  leftX: 100,
  colGap: 215,
  stageW: 168,
  nodeW: 112,
  labelH: FLOW_LABEL_HEIGHT,
};
let stageHeaderSegmenter;
const diagramAreaTop = layout.stageY + layout.stageH + 22;
const stageX = index => layout.leftX + index * layout.colGap;
const maxReportedOverlapPairs = 256;
// Allow a clearance gutter beyond two 16px label heights.
const MAX_OWN_ROUTE_DISTANCE = 36;

function measureDataflow(dataflow, qualityProfile) {
  // Authored geometry preserves established node sizing and canvas height.
  const automaticShowcase = qualityProfile === 'showcase'
    && dataflow.meta?.viewBox === undefined
    && !asArray(dataflow.nodes).some(node => node.width !== undefined);
  const unpinnedFlows = automaticShowcase && !asArray(dataflow.flows).some(hasPinnedFlowGeometry);
  const stageRight = stageX(asArray(dataflow.stages).length - 1) + layout.stageW / 2;
  const nodeRights = asArray(dataflow.nodes).map(node =>
    stageX(node.stage) + (node.width || layout.nodeW) / 2).filter(Number.isFinite);
  const pinnedLabelRights = asArray(dataflow.flows).filter(flow => flow.label && Array.isArray(flow.labelAt) && isFinitePoint(...flow.labelAt))
    .map(flow => flow.labelAt[0] + flowLabelSize(flow).width / 2);
  const contentWidth = Math.ceil(Math.max(stageRight, ...nodeRights, ...pinnedLabelRights, 0) + 24);
  const initialViewBox = dataflow.meta?.viewBox || [Math.max(480, contentWidth), 720];
  const contextFontMinimum = automaticShowcase
    ? Math.max(6, Math.ceil(minimumReadableSourceTextPx(initialViewBox[0]) * 10) / 10)
    : 6;

  function measureNode(node, row = node.row) {
    const cx = stageX(node.stage);
    // Expand only automatic showcase widths, within the stage and canvas.
    const contextWidth = Math.max(0, ...[node.sublabel, node.tag].map(text =>
      text ? minimumNodeTextWidth(text, Math.max(7, contextFontMinimum)) + 8 : 0));
    const maxAutoWidth = Math.min(layout.stageW, (cx - 24) * 2, (initialViewBox[0] - 24 - cx) * 2);
    const requiredLabel = unpinnedFlows && !node.brand ? Math.ceil(textUnits(node.label) * 6.2 - 6) : 0;
    const labelWidth = unpinnedFlows && !node.brand && requiredLabel <= maxAutoWidth ? requiredLabel : 0;
    const width = node.width || (automaticShowcase
      ? Math.max(layout.nodeW, labelWidth, Math.min(maxAutoWidth, Math.ceil(contextWidth)))
      : layout.nodeW);
    const { y, height } = stageRowBounds(node, row);
    return { ...node, row, width, height, cx, cy: y + height / 2, x: cx - width / 2, y };
  }

  return { automaticShowcase, initialViewBox, contextFontMinimum, measureNode };
}

export function compileDataflow(options) {
  const { dataflow, qualityProfile, verifyRenderedSvg } = options;
  const { nodes, flows, meta } = dataflow;
  const eligible = options.discoverFixes !== false && verifyRenderedSvg && qualityProfile === 'showcase'
    && nodes.length <= 40 && flows.length <= 64 && meta?.viewBox === undefined
    && nodes.some(node => node.row !== undefined)
    && !nodes.some(node => node.yOffset !== undefined)
    && !flows.some(flow => ['via', 'channelX', 'channelY', 'labelAt', 'labelDx', 'labelDy', 'labelSegment', 'fromSide', 'toSide']
      .some(field => flow[field] !== undefined));
  try {
    return eligible
      ? withIsolatedDiagnosticRecording(() => compileDataflowScene(options), { capture: true }).svg
      : compileDataflowScene(options).svg;
  } catch (error) {
    if (layoutFailure(error)) {
      if (eligible) addVerifiedStageRowRepair(error, options);
      if (options.discoverFixes !== false) {
        addPresentationRepair(error, options);
        addReferenceRepairs(error, options);
        addEndpointSideRepair(dataflow, 'flows', error.archifyDiagnostics, compileRepairCandidate, {
          ...options, hasVisibleLegend: error.visibleLegend, baselineLabelGeometry: error.referenceLabelGeometry,
        });
      }
    }
    throw error;
  }
}

function compileRepairCandidate(dataflow, options) {
  const { svg, referenceLabelGeometry, endpointRoute } = compileDataflowScene({ ...options, dataflow });
  return { renderSvg: () => svg, referenceLabelGeometry, endpointRoute };
}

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

function nodeEditPreservesLabels(before, after) {
  for (const pair of after.arrowheadMasks) {
    if (!before.arrowheadMasks.has(pair)) return false;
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

const NODE_WIDTH_CODES = new Set([
  'dataflow/node-label-overflow', 'dataflow/node-sublabel-overflow', 'dataflow/node-tag-overflow', 'layout/brand-top-rail',
]);
const STAGE_WIDTH_CODE = 'dataflow/stage-canvas-width';
const HORIZONTAL_BOUNDS_CODE = 'layout/constraint';
const VERTICAL_BOUNDS_CODES = new Set(['dataflow/node-above-area', 'dataflow/node-below-area']);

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

function assignMissingStageRows(dataflow, geometry, { canReorder = !dataflow.flows.some(hasPinnedFlowGeometry) } = {}) {
  return assignStageRows(dataflow.nodes, dataflow.flows, {
    canReorder,
    measureNode: geometry.measureNode,
    areaTop: diagramAreaTop,
    areaBottom: geometry.automaticShowcase ? Infinity : geometry.initialViewBox[1] - layout.stageBottomPad,
  });
}

function compileDataflowScene({ verifyRenderedSvg, discoverFixes = true, measureNodeEditGeometry = false, ...options }) {
  const { nodes } = options.dataflow;
  const tested = new Map();
  const verifyNodeRowEdit = discoverFixes && verifyRenderedSvg ? (index, row, measureBaseline) => {
    const key = `${index}/${row}`;
    if (!tested.has(key)) {
      if (tested.size >= (rowTops.length - 1) * 2) return false;
      const dataflow = {
        ...options.dataflow,
        nodes: nodes.map((node, i) => i === index ? { ...node, row } : node),
      };
      let nextGeometry = null;
      try {
        const next = withIsolatedDiagnosticRecording(() => compileDataflowScene({
          ...options,
          dataflow,
          discoverFixes: false,
          measureNodeEditGeometry: true,
        }));
        if (verifyRenderedSvg(next.svg, dataflow)) nextGeometry = next.nodeEditGeometry;
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
      }
      tested.set(key, nextGeometry);
    }
    const nextGeometry = tested.get(key);
    return Boolean(nextGeometry && nodeEditPreservesLabels(measureBaseline(), nextGeometry));
  } : null;
  const measurePresentationEdit = Boolean(verifyRenderedSvg && canProbeSceneRepairs(options.dataflow, { ...options, discoverFixes }));
  const compilation = { ...options, discoverFixes, verifyNodeRowEdit, measureNodeEditGeometry, measurePresentationEdit };
  const geometry = measureDataflow(options.dataflow, options.qualityProfile);
  if (!nodes.some(node => node.row === undefined)) return compileAtRows(compilation, geometry);
  const { baseline, ordered } = assignMissingStageRows(options.dataflow, geometry);
  const eligibleSpread = geometry.automaticShowcase && Boolean(verifyRenderedSvg) && nodes.length <= 24
    && options.dataflow.flows.length <= 32 && nodes.every(node => node.row === undefined && node.yOffset === undefined)
    && !options.dataflow.flows.some(hasPinnedFlowGeometry) && !Array.isArray(options.dataflow.meta?.viewBox);
  const compile = (rows, compareRows = Boolean(ordered)) => compileAtRows({
    ...compilation, measureSpreadLegend: eligibleSpread, dataflow: { ...options.dataflow, nodes: rows },
  }, geometry, compareRows);
  try {
    return compileInferredRows(baseline, ordered, compile);
  } catch (failure) {
    if (!eligibleSpread || !layoutFailure(failure)) throw failure;
    const stages = new Map();
    for (const node of nodes) {
      if (!stages.has(node.stage)) stages.set(node.stage, []);
      stages.get(node.stage).push(node);
    }
    const rowMap = new Map();
    for (const group of stages.values()) {
      group.forEach((node, index) => rowMap.set(node,
        group.length === 1 ? 2 : Math.round(4 * index / (group.length - 1))));
    }
    const spread = nodes.map(node => ({ ...node, row: rowMap.get(node) }));
    const candidate = withIsolatedDiagnosticRecording(() => {
      try {
        const result = compile(spread, true);
        if ((!failure.visibleLegend || result.svg.includes(' data-legend=""'))
          && verifyRenderedSvg(result.svg, options.dataflow, { complete: true })) return result;
      } catch (error) {
        // A failed speculative layout leaves the original diagnostic intact.
        if (!layoutFailure(error)) throw error;
      }
      return null;
    });
    if (candidate) return candidate;
    throw failure;
  }
}

function compileInferredRows(baseline, ordered, compile) {
  if (!ordered) return compile(baseline);
  let original, diagnostic;
  try {
    original = compile(baseline);
    if (!original.adjacentCrossings) return original;
  } catch (error) {
    if (!layoutFailure(error)) throw error;
    diagnostic = error;
  }
  try {
    const candidate = compile(ordered);
    if (!original || (candidate.adjacentCrossings < original.adjacentCrossings
      && candidate.crossings <= original.crossings
      && candidate.budget.routesOverSuggestedBends <= original.budget.routesOverSuggestedBends
      && candidate.budget.maxStretch <= original.budget.maxStretch + 0.0001)) return candidate;
  } catch (error) {
    if (!layoutFailure(error)) throw error;
    if (!original) throw diagnostic;
  }
  return original;
}

function compileAtRows({
  dataflow, template, sourceEvidence, qualityProfile, discoverFixes, verifyNodeRowEdit, measureNodeEditGeometry,
  measurePresentationEdit, measureSpreadLegend,
}, geometry, compareRows = false) {
  const { automaticShowcase, initialViewBox, contextFontMinimum, measureNode } = geometry;
  function build(rebalancePorts, probe = null, capture = null) {
    // Mirrors the authored minimum in schemas/dataflow.schema.json: a repair that
    // would need a node shorter than the schema allows cannot be offered.
    const minimumNodeHeight = 36;
    const viewBox = [...initialViewBox];

    function stageFrame(stage, index) {
      return {
        id: index,
        label: stage.label,
        kind: 'stage',
        x: stageX(index) - layout.stageW / 2,
        y: layout.stageY,
        width: layout.stageW,
        height: viewBox[1] - layout.stageY - layout.stageBottomPad,
        radius: 10,
      };
    }

    const nodes = new Map(asArray(dataflow.nodes).map((node) => [node.id, measureNode(node)]));
    // Move one outgoing arrow off a crowded mixed side when its
    // perpendicular exit has capacity and reaches the target with a clear corner.

    // Arrowheads are seven stroke-width units tall. Reserve two units of
    // clear ink within the automatic spread's existing 18px spacing limit.
    const portSpan = items => 32 + Math.max(0, items.length - 1) * Math.min(18,
      Math.ceil(Math.max(0, ...items.map(item => item.width * (item.incoming ? 7 : 1)))) + 2);

    const automaticSourceSides = new Map();
    if (automaticShowcase && rebalancePorts) {
      const flows = asArray(dataflow.flows);
      for (const node of nodes.values()) {
        const authored = dataflow.nodes.find(item => item.id === node.id);
        if (authored.height !== undefined || authored.yOffset !== undefined) continue;
        const incident = flows.filter(flow => flow.from === node.id || flow.to === node.id);
        if (incident.some(hasPinnedFlowGeometry)) continue;
        const sides = { left: [], right: [], top: [], bottom: [] };
        for (const flow of incident) {
          const from = nodes.get(flow.from), to = nodes.get(flow.to);
          if (!from || !to) continue;
          const incoming = flow.to === node.id;
          const side = incoming ? defaultToSide(from, to)
            : automaticSourceSides.get(flow) || defaultFromSide(from, to);
          sides[side].push({ flow, incoming, width: flowStrokeWidth(flow) });
        }
        const choices = [];
        for (const side of ['left', 'right']) {
          const items = sides[side];
          if (!items.some(item => item.incoming) || portSpan(items) <= node.height) continue;
          for (const item of items.filter(item => !item.incoming)) {
            const target = nodes.get(item.flow.to), dy = target.cy - node.cy;
            if (Math.abs(dy) < (node.height + target.height) / 2 + 16) continue;
            const alternate = dy > 0 ? 'bottom' : 'top';
            if (portSpan([...sides[alternate], item]) > node.width) continue;
            const toSide = defaultToSide(node, target);
            if (toSide !== 'left' && toSide !== 'right') continue;
            const start = anchor(node, alternate), end = anchor(target, toSide);
            const points = normalizeRoutePoints([start, [start[0], end[1]], end]);
            if (!routeHonorsEndpointSides(points, alternate, toSide)) continue;
            if ([...nodes.values()].some(other => points.slice(1).some((point, index) =>
              segmentIntersectsRect({ start: points[index], end: point }, other, 2)
              && !((other.id === node.id && index === 0)
                || (other.id === target.id && index === points.length - 2))))) continue;
            choices.push({ flow: item.flow, alternate,
              distance: Math.abs(start[0] - end[0]) + Math.abs(start[1] - end[1]) });
          }
        }
        choices.sort((a, b) => a.distance - b.distance);
        if (choices.length) automaticSourceSides.set(choices[0].flow, choices[0].alternate);
      }
    }

    if (rebalancePorts && !automaticSourceSides.size) return null;

    // Seven incoming arrows cannot fit on a 58px box after the corner gutters.
    // Use spare row space around its centre, so clear same-row outputs stay
    // straight. Explicit geometry and incident route/label pins stay authoritative.
    if (automaticShowcase) {
      const flows = asArray(dataflow.flows);
      const originalBoxes = [...nodes.values()].map(node => ({ ...node }));
      const rowBudget = Math.min(...rowTops.slice(1).map((y, index) => y - rowTops[index])) - nodeGap;
      for (const authored of asArray(dataflow.nodes)) {
        if (authored.height !== undefined || authored.yOffset !== undefined) continue;
        const node = nodes.get(authored.id);
        const incident = flows.filter(flow => flow.from === node.id || flow.to === node.id);
        if (incident.some(hasPinnedFlowGeometry)) continue;
        const sides = { left: [], right: [] };
        for (const flow of incident) {
          if (!nodes.has(flow.from) || !nodes.has(flow.to)) continue;
          // A finished-route bypass may redistribute ports on these boxes.
          // Use the original sides when measuring the boxes themselves.
          const { fromSide, toSide } = flowSides(flow, null);
          if (flow.from === node.id) sides[fromSide]?.push({ incoming: false, width: flowStrokeWidth(flow) });
          if (flow.to === node.id) sides[toSide]?.push({ incoming: true, width: flowStrokeWidth(flow) });
        }
        const desired = Math.max(node.height, ...Object.values(sides)
          .filter(items => items.some(item => item.incoming)).map(portSpan));
        const neighbours = originalBoxes.filter(other => other.id !== node.id
          && other.x < node.x + node.width + nodeGap && other.x + other.width + nodeGap > node.x);
        const height = Math.min(desired, rowBudget,
          2 * (node.cy - diagramAreaTop),
          ...neighbours.map(other => {
            const distance = Math.abs(other.cy - node.cy);
            // Split spare space with another growing box, and also respect a
            // taller authored neighbour. Use original bounds for stable ordering.
            return Math.min(distance - nodeGap, 2 * distance - other.height - 2 * nodeGap);
          }));
        if (height > node.height) {
          node.autoHeightInset = (height - node.height) / 2;
          node.y -= node.autoHeightInset;
          node.height = height;
        }
      }
    }
    const nodeSteps = new Map();
    for (const [index, flow] of asArray(dataflow.flows).entries()) {
      if (!nodeSteps.has(flow.from)) nodeSteps.set(flow.from, index);
      if (!nodeSteps.has(flow.to)) nodeSteps.set(flow.to, index + 1);
    }
    for (const [index, node] of asArray(dataflow.nodes).entries()) {
      if (!nodeSteps.has(node.id)) nodeSteps.set(node.id, index);
    }

    function validateDataflow() {
      const problems = [];
      const diagnostics = [];
      const duplicateNodeIds = new Set();
      if (nodes.size !== asArray(dataflow.nodes).length) {
        const duplicates = duplicateDeclarationDiagnostics('dataflow', 'nodes', dataflow.nodes, () => 'Node ids must be unique.');
        for (const { evidence } of duplicates) duplicateNodeIds.add(evidence.duplicateId);
        diagnostics.push(...duplicates);
        problems.push(...duplicates.map(({ message }) => message));
      }

      const stages = asArray(dataflow.stages);
      const stageCount = stages.length;
      if (qualityProfile === 'showcase') {
        stages.forEach((stage, index) => {
          const { text, font, available, lines, firstNodeY, lastLineBottom, fitsWrapped } = measureStageHeader(stage, index);
          if (fitsWrapped) return;
          const requiredSingleLineWidthPx = Math.ceil(minimumNodeTextWidth(text, font));
          const lastLineBottomY = Math.ceil(lastLineBottom);
          const path = `/stages/${index}/label`;
          const message = `Stage ${index + 1} heading "${text}" overflows its ${layout.stageW}px stage header area: single-line text needs ~${requiredSingleLineWidthPx}px (${available}px available), and wrapping into ${lines.length} lines reaches y=${lastLineBottomY} into node area starting at y=${firstNodeY}.`;
          problems.push(message);
          diagnostics.push({
            code: 'dataflow/stage-header-overflow', severity: 'error', message,
            subject: { diagramType: 'dataflow', stageIndex: index, path },
            evidence: { text, fontSize: font, stageWidthPx: layout.stageW, availableWidthPx: available,
              requiredSingleLineWidthPx, wrappedLines: lines.length, lastLineBottomY, firstNodeY },
            supportedFixes: [`Shorten ${path} while preserving its meaning, or leave vertical room above the topmost node in stage ${index + 1} so the wrapped heading fits.`],
          });
        });
      }
      const nodeIndices = new Map(dataflow.nodes.map(({ id }, index) => [id, index]));
      for (const node of nodes.values()) {
        const index = nodeIndices.get(node.id);
        if (typeof node.stage !== 'number' || node.stage < 0 || node.stage >= stageCount) {
          problems.push(`Node "${node.id}" uses invalid stage ${node.stage} — valid stages are 0..${stageCount - 1}.`);
        }
        if (typeof node.row !== 'number' || node.row < 0 || node.row >= rowTops.length) {
          problems.push(`Node "${node.id}" uses invalid row ${node.row} — valid rows are 0..${rowTops.length - 1}.`);
        }
        if (!isFinitePoint(node.x, node.y, node.cx, node.cy)) {
          problems.push(`Node "${node.id}" produced non-finite coordinates — check stage, row, width, height, and yOffset are numbers.`);
          continue;
        }
        if (node.x < 24 || node.x + node.width > viewBox[0] - 24) {
          const message = `Node "${node.id}" exceeds the horizontal bounds of the viewBox — reduce node.width or increase meta.viewBox[0].`;
          problems.push(message);
          diagnostics.push({
            code: HORIZONTAL_BOUNDS_CODE, severity: 'error', message,
            subject: { diagramType: 'dataflow', node: node.id, path: `/nodes/${index}/width` },
            evidence: node.x >= 24 ? { requiredViewBoxWidthPx: Math.ceil(node.x + node.width + 24) } : {},
            supportedFixes: [],
          });
        }
        const diagramAreaBottom = viewBox[1] - layout.stageBottomPad;
        // y is the node's top edge, so the top bound moves only with yOffset —
        // height cannot repair it. Both bounds are reported independently, because
        // a node tall enough to cross the whole area violates both at once.
        if (node.y < diagramAreaTop) {
          const message = `Node "${node.id}" starts above the readable diagram area — keep y at or above ${diagramAreaTop}.`;
          diagnostics.push({
            code: 'dataflow/node-above-area',
            severity: 'error',
            message,
            subject: { diagramType: 'dataflow', node: node.id,
              path: `/nodes/${index}${Object.hasOwn(dataflow.nodes[index], 'yOffset') ? '/yOffset' : ''}` },
            evidence: { y: node.y, areaTop: diagramAreaTop, yOffset: node.yOffset || 0 },
            supportedFixes: [
              `raise or remove the negative yOffset on node "${node.id}"`,
            ],
          });
          problems.push(message);
        }
        if (node.y + node.height > diagramAreaBottom) {
          const nodeBottom = node.y + node.height;
          const requiredViewBoxHeight = nodeBottom + layout.stageBottomPad;
          // Only offer a repair that can clear this bound on its own. Lowering
          // yOffset moves the whole node, which reaches the bound only while the
          // node is short enough to fit between them at all; reducing height moves
          // only the bottom edge, and only reaches the bound while a node short
          // enough to do it is still legal to author.
          const supportedFixes = [];
          const roomForNode = diagramAreaBottom - diagramAreaTop;
          // The height that clears the bound at the node's current y. The room
          // between the bounds is the cap only while the node can still move; once
          // it sits below the area, the cap is what remains below it.
          const heightCapAtY = Math.min(roomForNode, diagramAreaBottom - node.y);
          if (node.height <= roomForNode) {
            supportedFixes.push(`lower yOffset on node "${node.id}"`);
          }
          if (heightCapAtY >= minimumNodeHeight) {
            supportedFixes.push(`reduce node "${node.id}" height to at most ${heightCapAtY}`);
          }
          // A dataflow canvas with an authored meta.viewBox gets no readable-scroll
          // exception, so the raised canvas is offered as a standalone repair only
          // while the delivered page still fits the target viewport — the same
          // page-fit math the checker applies for composition/viewport-height. The
          // raise is bounded above too: growing the height lowers the canvas ratio,
          // and under the wide threshold the Reader can no longer narrow the page,
          // so advice that stopped at the minimum let an author overshoot into a
          // certain visual-check failure.
          const raisedOverflow = predictedFixedWidthOverflow({
            viewBoxWidth: viewBox[0],
            viewBoxHeight: requiredViewBoxHeight,
            readerFit: null,
            diagramType: null,
          });
          const raisedCanvasFits = raisedOverflow === null;
          let maximumViewBoxHeight = Math.floor(viewBox[0] / DECLARED_WIDE_READER_RATIO);
          // The ratio boundary can land between integers; step down until the same
          // predicate the checker uses accepts the height.
          while (maximumViewBoxHeight > 1 && predictedFixedWidthOverflow({
            viewBoxWidth: viewBox[0],
            viewBoxHeight: maximumViewBoxHeight,
            readerFit: null,
            diagramType: null,
          }) !== null) {
            maximumViewBoxHeight -= 1;
          }
          const raiseTarget = maximumViewBoxHeight > requiredViewBoxHeight
            ? `to at least ${requiredViewBoxHeight} and at most ${maximumViewBoxHeight}`
            : `to ${requiredViewBoxHeight}`;
          if (raisedCanvasFits) {
            supportedFixes.push(`raise meta.viewBox[1] ${raiseTarget}, then rerun deliver and visual-check`);
          }
          // The bound belongs to y + height, so name the y that satisfies it. The
          // unadjusted "keep y between 104 and areaBottom" let an author follow the
          // message exactly and still fail.
          const extent = node.height <= roomForNode
            ? `keep y within [${diagramAreaTop}, ${diagramAreaBottom - node.height}] so that y + height does not pass ${diagramAreaBottom}`
            : heightCapAtY >= minimumNodeHeight
              ? `it is taller than the area from y = ${diagramAreaTop} to y = ${diagramAreaBottom}, so no yOffset can fit it — reduce node height to at most ${heightCapAtY} and keep y within [${diagramAreaTop}, ${diagramAreaBottom - heightCapAtY}] so that y + height does not pass ${diagramAreaBottom}`
              : `it is taller than the area from y = ${diagramAreaTop} to y = ${diagramAreaBottom} and sits too low for any legal height, so no single change clears this bound — reduce node height to at most ${roomForNode} and move it up so that y + height does not pass ${diagramAreaBottom}`;
          const raiseClause = raisedCanvasFits
            ? ` Raising meta.viewBox[1] ${raiseTarget} also fits it and still fits the target viewport.`
            : ` Raising meta.viewBox[1] to ${requiredViewBoxHeight} would fit the node, but the page then reaches at least ~${raisedOverflow.pageHeightPx}px in the 1440x900 viewport, so the raise cannot stand on its own — compact the node instead.`;
          const message = `Node "${node.id}" exceeds the readable diagram area — ${extent}.${raiseClause}`;
          diagnostics.push({
            code: 'dataflow/node-below-area',
            severity: 'error',
            message,
            subject: { diagramType: 'dataflow', node: node.id,
              path: `/nodes/${index}${Object.hasOwn(dataflow.nodes[index], 'yOffset') ? '/yOffset' : ''}` },
            evidence: {
              y: node.y,
              height: node.height,
              areaBottom: diagramAreaBottom,
              requiredViewBoxHeight,
              requiredViewBoxFitsViewport: raisedCanvasFits,
              maximumViewBoxHeight,
              ...(raisedCanvasFits ? {} : { requiredViewBoxPageHeightPx: raisedOverflow.pageHeightPx }),
              viewBoxHeight: viewBox[1],
            },
            supportedFixes,
          });
          problems.push(message);
        }
        const estLabelW = textUnits(node.label) * 6.2;
        let ordinaryRequiredWidthPx = estLabelW - 6;
        const widthProblem = (field, message, requiredWidthPx) => {
          problems.push(message);
          diagnostics.push({
            code: `dataflow/node-${field}-overflow`, severity: 'error', message,
            subject: { diagramType: 'dataflow', node: node.id, path: `/nodes/${index}/${field}` },
            evidence: { widthPx: node.width, requiredWidthPx: Math.ceil(requiredWidthPx) }, supportedFixes: [],
          });
        };
        if (estLabelW > node.width + 6) {
          widthProblem('label', `Label "${node.label}" (~${Math.round(estLabelW)}px) is wider than component "${node.id}" (${node.width}px) — shorten the label or increase node.width.`, ordinaryRequiredWidthPx);
        }
        const rail = measureBrandTopRailProblem(node, node.width, 8);
        if (rail) problems.push(rail.message);
        // sublabel and tag render as single unwrapped <text> elements; shrink-to-fit
        // handles the ordinary case, this rejects what it cannot rescue.
        const availableTextW = availableNodeTextWidth(node.width);
        for (const [field, value, minimum] of [
          ['Sublabel', node.sublabel, contextFontMinimum],
          ['Tag', node.tag, contextFontMinimum],
        ]) {
          if (!value) continue;
          const minimumW = minimumNodeTextWidth(value, minimum);
          if (minimumW > availableTextW) {
            const required = minimumW + (node.width - availableTextW);
            ordinaryRequiredWidthPx = Math.max(ordinaryRequiredWidthPx, required);
            widthProblem(field.toLowerCase(), `${field} "${value}" needs ~${Math.ceil(minimumW)}px at the ${minimum}px legible minimum, but node "${node.id}" provides ${availableTextW}px — shorten the ${field.toLowerCase()} or increase node.width.`, required);
          }
        }
        if (rail) {
          const { message, widthPx } = rail;
          const requiredWidthPx = Math.max(rail.minimumWidthPx, Math.ceil(ordinaryRequiredWidthPx));
          const path = `/nodes/${index}/width`;
          diagnostics.push({
            code: 'layout/brand-top-rail',
            severity: 'error',
            message,
            subject: { diagramType: 'dataflow', node: node.id, path },
            evidence: { widthPx, minimumWidthPx: requiredWidthPx },
            supportedFixes: [],
          });
        }
      }

      const nodeList = asArray(dataflow.nodes);
      const overlaps = [];
      let totalOverlaps = 0;
      let sharedCandidates = [];
      for (let i = 0; i < nodeList.length; i += 1) {
        const a = nodes.get(nodeList[i].id);
        for (let j = i + 1; j < nodeList.length; j += 1) {
          const b = nodes.get(nodeList[j].id);
          if (!rectsOverlap(a, b, nodeGap)) continue;
          // A single row edit must move a node shared by every overlapping pair.
          if (totalOverlaps === 0) sharedCandidates = [j, i];
          else if (sharedCandidates.length) sharedCandidates = sharedCandidates.filter(index => index === i || index === j);
          totalOverlaps += 1;
          if (totalOverlaps <= maxReportedOverlapPairs) overlaps.push({ a, b, secondIndex: j });
        }
      }
      let verifiedEdit;
      if (verifyNodeRowEdit) {
        for (const index of sharedCandidates) {
          const node = nodes.get(nodeList[index].id);
          const row = rowTops.map((_, row) => row)
            .filter(row => row !== node.row)
            .sort((left, right) => Math.abs(left - node.row) - Math.abs(right - node.row))
            .find(row => verifyNodeRowEdit(index, row, nodeEditGeometry));
          if (row === undefined) continue;
          verifiedEdit = { index, row };
          break;
        }
      }
      for (const { a, b, secondIndex } of overlaps) {
        const { index: targetIndex, row } = verifiedEdit ?? { index: secondIndex };
        const target = nodes.get(nodeList[targetIndex].id);
        const otherId = target === b ? a.id : b.id;
        const path = `/nodes/${targetIndex}/row`;
        const message = `Nodes "${a.id}" and "${b.id}" are less than ${nodeGap}px apart. `
          + (row === undefined
            ? 'Move one node in each overlapping pair to another stage/row or adjust yOffset, then revalidate.'
            : `Node "${target.id}" can move to row ${row} in its current stage.`);
        diagnostics.push({
          code: 'dataflow/node-overlap',
          severity: 'error',
          message,
          subject: { diagramType: 'dataflow', node: target.id, path },
          evidence: { otherId, minimumGapPx: nodeGap, stage: target.stage, row: target.row },
          supportedFixes: row === undefined ? [] : [`set ${path} to verified row ${row}`],
        });
        problems.push(message);
      }
      if (totalOverlaps > maxReportedOverlapPairs) {
        const omittedOverlapPairs = totalOverlaps - maxReportedOverlapPairs;
        const message = `${omittedOverlapPairs} additional node overlap pairs omitted. Separate the affected nodes and validate again.`;
        diagnostics.push({
          code: 'dataflow/node-overlap-summary', severity: 'error', message,
          subject: { diagramType: 'dataflow' }, evidence: { totalOverlaps, omittedOverlapPairs }, supportedFixes: [],
        });
        problems.push(message);
      }

      for (const [flowIndex, flow] of asArray(dataflow.flows).entries()) {
        for (const [field, endpoint] of [['from', 'source'], ['to', 'target']]) {
          if (nodes.has(flow[field])) continue;
          const problem = `Flow "${flow.label || flow[field]}" references unknown ${endpoint} "${flow[field]}".`;
          diagnostics.push({
            code: 'dataflow/unknown-endpoint', severity: 'error', message: problem,
            subject: {
              diagramType: 'dataflow',
              flow: flow.id ?? null,
              path: `/flows/${flowIndex}/${field}`,
              from: flow.from,
              to: flow.to,
            },
            evidence: { endpoint, unknownNodeId: flow[field] },
          });
          problems.push(problem);
        }
        if (!flow.label) problems.push(`Flow "${flow.from}" -> "${flow.to}" must include a short data label.`);
        if (nodes.has(flow.from) && nodes.has(flow.to)) {
          const routed = pathFor(flow);
          const [start, end] = [routed.points[0], routed.points[routed.points.length - 1]];
          const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
          if (distance < 34) problems.push(`Flow "${flow.label}" is too short (${Math.round(distance)}px; minimum 34px) — route it through a channel or spread its nodes.`);
          if (Array.isArray(flow.via)) {
            let viaIndexByPoint;
            for (let segmentIndex = 0; segmentIndex < routed.points.length - 1; segmentIndex += 1) {
              const segmentStart = routed.points[segmentIndex];
              const segmentEnd = routed.points[segmentIndex + 1];
              const isDiagonal = Math.abs(segmentStart[0] - segmentEnd[0]) > 0.01
                && Math.abs(segmentStart[1] - segmentEnd[1]) > 0.01;
              if (!isDiagonal) continue;
              // Routed points omit consecutive duplicates. Find the authored waypoint by identity.
              viaIndexByPoint ??= new Map(flow.via.map((point, index) => [point, index]));
              const viaIndex = viaIndexByPoint.get(segmentEnd) ?? viaIndexByPoint.get(segmentStart)
                ?? (flow.via.length ? 0 : null);
              const viaPath = `/flows/${flowIndex}/via`;
              const ambiguous = duplicateNodeIds.has(flow.from) || duplicateNodeIds.has(flow.to);
              const guidance = viaIndex === null
                ? 'add a waypoint that makes both segments horizontal or vertical'
                : `align via[${viaIndex}] with its adjacent point by sharing the same x or y coordinate`;
              const message = `Flow "${flow.label}" has a diagonal segment from (${segmentStart.join(', ')}) to (${segmentEnd.join(', ')}) — ${ambiguous ? 'give every node a unique id first' : guidance}.`;
              const fix = ambiguous ? 'Give every node a unique id before adjusting route waypoints.'
                : viaIndex === null ? 'Add a waypoint in via that forms one horizontal segment and one vertical segment.'
                  : 'Align the waypoint in via with its adjacent route point so they share the same x or y coordinate.';
              diagnostics.push({
                code: 'dataflow/diagonal-via-segment', severity: 'error', message,
                subject: {
                  diagramType: 'dataflow', collection: 'flows', index: flowIndex,
                  path: viaIndex === null ? viaPath : `${viaPath}/${viaIndex}`,
                  ...(flow.id ? { id: flow.id } : {}), from: flow.from, to: flow.to,
                },
                evidence: { segmentIndex, viaIndex, start: segmentStart, end: segmentEnd },
                supportedFixes: [fix],
              });
              problems.push(message);
            }
          }
        }
      }

      problems.push(...cleanEndpointSideProblems({
        relations: dataflow.flows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        fromSideFor: (flow) => flowSides(flow).fromSide,
        toSideFor: (flow) => flowSides(flow).toSide,
        routeHint: 'keep automatic routing, or choose fromSide/toSide and via points whose first and final segments cross node borders perpendicularly',
      }));
      problems.push(...cleanFlowProblems({
        relations: dataflow.flows,
        obstacles: nodes.values(),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        obstacleKind: 'node',
        routeHint: 'adjust fromSide/toSide, set route/via or channelX/channelY, or move the node to another stage/row'
      }));
      problems.push(...cleanCrossingProblems({
        relations: dataflow.flows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        profile: dataflow.meta?.quality_profile,
        mergeForwardCollinearWaypoints: true,
        crossingResolved: (left, right) => resolvedCrossoverFlows.has(left) && resolvedCrossoverFlows.has(right),
        routeHint: 'adjust route/via or channelX/channelY so the flows use separate stage corridors'
      }));
      problems.push(...cleanAmbiguousCorridorProblems({
        relations: dataflow.flows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        profile: dataflow.meta?.quality_profile,
        routeHint: 'adjust route/via or channelX/channelY so unrelated flows do not visually merge'
      }));
      problems.push(...cleanBorderRunProblems({
        relations: dataflow.flows,
        endpointIds: new Set(nodes.keys()),
        frames: compositionFrames,
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        profile: dataflow.meta?.quality_profile,
        routeHint: 'adjust route/via or channelX/channelY so the flow crosses the stage perpendicularly instead of following its border'
      }));
      problems.push(...cleanRouteRhythmProblems({
        relations: dataflow.flows,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        profile: dataflow.meta?.quality_profile,
        routeHint: 'adjust route/via or channelX/channelY so each turn uses a clear inter-stage corridor'
      }));

      const labelRects = resolvedLabelRects;
      for (const rect of labelRects) {
        for (const node of nodes.values()) {
          if (rectsOverlap(rect, node, -2)) {
            problems.push(`Label "${rect.label}" overlaps node "${node.id}" — adjust labelDx/labelDy/labelSegment or set labelAt.\n${suggestLabelObstacleFix(rect, rect.lx, rect.ly, node, 'node', viewBox, nodes.values())}`);
          }
        }
      }
      for (let i = 0; i < labelRects.length; i += 1) {
        for (let j = i + 1; j < labelRects.length; j += 1) {
          if (rectsOverlap(labelRects[i], labelRects[j], -2)) {
            problems.push(`Labels "${labelRects[i].label}" and "${labelRects[j].label}" overlap — adjust labelDx/labelDy.\n${suggestLabelPairFix(labelRects[i], labelRects[j])}`);
          }
        }
      }
      problems.push(...cleanLabelRouteClearanceProblems({
        relations: dataflow.flows,
        labels: labelRects,
        endpointIds: new Set(nodes.keys()),
        pathFor,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        profile: dataflow.meta?.quality_profile,
        routeHint: 'adjust labelAt, labelDx, labelDy, or labelSegment; otherwise adjust the other flow route/via/channelX/channelY'
      }));
      problems.push(...cleanLabelCanvasContainmentProblems({
        labels: labelRects,
        viewBox,
        diagramType: 'dataflow',
        relationCollection: 'flows',
        profile: dataflow.meta?.quality_profile,
      }));

      const lastStageX = stageX(stageCount - 1);
      if (lastStageX + layout.stageW / 2 > viewBox[0] - 24) {
        const requiredWidthPx = Math.ceil(lastStageX + layout.stageW / 2 + 24);
        const message = `Stages exceed viewBox width — set meta.viewBox[0] to at least ${requiredWidthPx}.`;
        problems.push(message);
        diagnostics.push({
          code: STAGE_WIDTH_CODE, severity: 'error', message,
          subject: { diagramType: 'dataflow', path: '/meta/viewBox' },
          evidence: { widthPx: viewBox[0], requiredWidthPx }, supportedFixes: [],
        });
      }

      if (problems.length) {
        throwDiagnosticProblems('Data-flow layout validation failed', problems, {
          subject: { diagramType: 'dataflow' },
          diagnostics,
        });
      }
    }

    function supportsAutomaticCrossover(flow) {
      return automaticShowcase && !flow.via && (!flow.route || flow.route === 'auto')
        && flow.channelX === undefined && flow.channelY === undefined;
    }

    function routeVia(flow, from, to, start, end) {
      if (flow.via) return flow.via;
      switch (flow.route || 'auto') {
        case 'straight':
          return [];
        case 'vertical-channel': {
          const x = flow.channelX ?? start[0] + (end[0] > start[0] ? 44 : -44);
          return [[x, start[1]], [x, end[1]]];
        }
        case 'bottom-channel': {
          const y = flow.channelY ?? Math.max(from.y + from.height, to.y + to.height) + 26;
          return [[start[0], y], [end[0], y]];
        }
        case 'top-channel': {
          const y = flow.channelY ?? Math.min(from.y, to.y) - 24;
          return [[start[0], y], [end[0], y]];
        }
        case 'auto':
        default: {
          const { fromSide, toSide } = flowSides(flow);
          const fromVertical = fromSide === 'top' || fromSide === 'bottom';
          const toVertical = toSide === 'top' || toSide === 'bottom';
          const acrossDelta = fromVertical && toVertical
            ? Math.abs(start[0] - end[0]) : Math.abs(start[1] - end[1]);
          if (automaticShowcase && acrossDelta > 0.0001 && acrossDelta < 16) {
            // Spread ports can differ by only 7px/14px. Reuse the bounded bridge
            // rather than emit a midpoint turn below our own rhythm floor.
            const bridge = automaticPortRhythmBridge(start, end, fromSide, toSide, {
              accept: points => ![...nodes.values()].some(node => (
                node.id !== from.id && node.id !== to.id && points.slice(1).some((point, index) =>
                  segmentIntersectsRect({ start: points[index], end: point }, node, 2))
              )),
            });
            if (bridge) return bridge.slice(1, -1);
          }
          if (fromVertical !== toVertical) {
            // Perpendicular sides meet at one corner when both endpoints face it;
            // otherwise each leaves through a short stub before the corner.
            const outward = { left: [-24, 0], right: [24, 0], top: [0, -24], bottom: [0, 24] };
            const stub = (point, side) => [point[0] + outward[side][0], point[1] + outward[side][1]];
            const startStub = stub(start, fromSide);
            const endStub = stub(end, toSide);
            const route = [
              [fromVertical ? [start[0], end[1]] : [end[0], start[1]]],
              [startStub, [startStub[0], endStub[1]], endStub],
              [startStub, [endStub[0], startStub[1]], endStub],
            ].find(candidate => {
              const points = normalizeRoutePoints([start, ...candidate, end]);
              return routeHonorsEndpointSides(points, fromSide, toSide)
                && ![...nodes.values()].some(node => points.slice(1).some((point, index) => (
                  segmentIntersectsRect({ start: points[index], end: point }, node, 2)
                  && !((node.id === from.id && index === 0) || (node.id === to.id && index === points.length - 2)))));
            });
            if (route) return route;
          }
          if (automaticShowcase && fromVertical && toVertical) {
            if (Math.abs(start[0] - end[0]) < 0.0001) return [];
            const midY = (start[1] + end[1]) / 2;
            return [[start[0], midY], [end[0], midY]];
          }
          if (Math.abs(start[1] - end[1]) < 4) return [];
          const midX = start[0] + (end[0] - start[0]) / 2;
          // Across several stages the midpoint can fall inside a middle stage's
          // node; then turn in the clear inter-stage gap nearest to it.
          const gapXs = asArray(dataflow.stages).slice(1).map((_, index) => (stageX(index) + stageX(index + 1)) / 2)
            .filter((x) => x > Math.min(start[0], end[0]) && x < Math.max(start[0], end[0]))
            .sort((left, right) => Math.abs(left - midX) - Math.abs(right - midX));
          const turnX = [midX, ...gapXs].find((x) => {
            const points = [start, [x, start[1]], [x, end[1]], end];
            return ![...nodes.values()].some((node) => node.id !== from.id && node.id !== to.id
              && points.slice(1).some((point, index) => segmentIntersectsRect({ start: points[index], end: point }, node, 2)));
          }) ?? midX;
          return [[turnX, start[1]], [turnX, end[1]]];
        }
      }
    }

    // A free side can be tried against the finished diagram. Preserve other
    // port slots and labels so an alternative cannot restart crowded routing.
    const pathCache = new Map(probe ? [...probe.baseline.routes].map(([flow, route]) => {
      const points = flow === probe.flow ? probe.points : route.points;
      return [flow, { points, d: polylinePath(points) }];
    }) : []);

    function flowSides(flow, bypass = probe) {
      const from = nodes.get(flow.from);
      const to = nodes.get(flow.to);
      if (bypass?.flow === flow) return { fromSide: bypass.side, toSide: bypass.side };
      if (bypass?.baseline.routes.has(flow)) return bypass.baseline.routes.get(flow).sides;
      return {
        fromSide: chosenSide(flow.fromSide, automaticSourceSides.get(flow) || defaultFromSide(from, to)),
        toSide: chosenSide(flow.toSide, defaultToSide(from, to)),
      };
    }

    // The shared default of 14px packs two 10px arrowheads on top of each other.
    // Raise the ceiling so a side that has room spreads them; a short side still
    // clamps to usable/(n-1) and keeps the previous layout.
    const automaticPorts = automaticPortSpread(dataflow.flows, nodes, {
      sideFor: (flow, endpoint) => flowSides(flow)[endpoint === 'source' ? 'fromSide' : 'toSide'],
      maxSpacing: 18,
    });

    function pathFor(flow) {
      if (pathCache.has(flow)) return pathCache.get(flow);
      const from = nodes.get(flow.from);
      const to = nodes.get(flow.to);
      const ports = automaticPorts.get(flow);
      const { fromSide, toSide } = flowSides(flow);
      let start = ports?.from || anchor(from, fromSide);
      let end = ports?.to || anchor(to, toSide);
      if (automaticShowcase && flow.labelDx === undefined && flow.labelDy === undefined && flow.labelSegment === undefined) {
        const aligned = alignAutomaticFacingPorts(flow, from, to, start, end, fromSide, toSide, ports, {
          accept: points => {
            if ([...nodes.values()].some(node => node.id !== from.id && node.id !== to.id
                && segmentIntersectsRect({ start: points[0], end: points[1] }, node, 2))) return false;
            // A pinned route still occupies its endpoint. Check both ends: on a
            // short crowded side, keeping the bridge also preserves space for
            // labels between neighbouring branches.
            for (const [rect, side, point] of [
              [from, fromSide, points[0]], [to, toSide, points[1]],
            ]) {
              for (const other of asArray(dataflow.flows)) {
                if (other === flow || !nodes.has(other.from) || !nodes.has(other.to)) continue;
                for (const field of ['from', 'to']) {
                  if (other[field] !== rect.id || flowSides(other)[field === 'from' ? 'fromSide' : 'toSide'] !== side) continue;
                  const occupied = automaticPorts.get(other)?.[field] || anchor(rect, side);
                  if (Math.hypot(point[0] - occupied[0], point[1] - occupied[1]) < 18 - 0.0001) return false;
                }
              }
            }
            return true;
          },
        });
        start = aligned.start;
        end = aligned.end;
      }
      // Drop consecutive duplicate points so a purely vertical (or horizontal)
      // auto-route never emits a zero-length final segment — SVG derives
      // marker-end orientation from the last segment, and a degenerate segment
      // leaves the arrowhead angle undefined (see #169).
      const rawPoints = [start, ...routeVia(flow, from, to, start, end), end];
      const points = [];
      for (const p of rawPoints) {
        const prev = points.at(-1);
        if (!prev || Math.abs(p[0] - prev[0]) > 0.0001 || Math.abs(p[1] - prev[1]) > 0.0001) {
          points.push(p);
        }
      }
      // Guard against an all-degenerate route (e.g. start === end): keep both
      // endpoints so the path is still well-formed even if the marker is hidden.
      if (points.length < 2) points.push(end);
      const routed = { d: polylinePath(points), points };
      pathCache.set(flow, routed);
      return routed;
    }

    const resolvedCrossoverFlows = new Set();
    const routable = asArray(dataflow.flows).filter(flow => nodes.has(flow.from) && nodes.has(flow.to));
    const related = (left, right) => [left.from, left.to].some(id => id === right.from || id === right.to);
    // A forward-collinear via is interior to the drawn line. Keep the original
    // points for rendering and labelSegment, and merge only for route analysis.
    const crossingSegments = points => segmentsOf(normalizeRoutePoints(points));
    const intersectionCount = (points, otherPoints) => {
      const pts = normalizeRoutePoints(points);
      const otherPts = normalizeRoutePoints(otherPoints);
      let count = 0;
      for (let i = 0; i < pts.length - 1; i += 1) {
        for (let j = 0; j < otherPts.length - 1; j += 1) {
          if (properSegmentIntersection(pts[i], pts[i + 1], otherPts[j], otherPts[j + 1])) count += 1;
        }
      }
      return count;
    };
    const crosses = (left, right) => intersectionCount(pathFor(left).points, pathFor(right).points) > 0;
    const unrelated = flow => routable.filter(other => other !== flow && !related(flow, other));
    const length = points => {
      let sum = 0;
      for (let i = 0; i < points.length - 1; i += 1) {
        sum += Math.abs(points[i + 1][0] - points[i][0]);
        sum += Math.abs(points[i + 1][1] - points[i][1]);
      }
      return sum;
    };
    const DETOUR_NODE_GAP = 12;
    const ENDPOINT_STUB = 24;
    function intrudesNode(flow, points) {
      return [...nodes.values()].some(node => segmentsOf(points).some((segment, index) => (
        segmentIntersectsRect(segment, node, 2)
        && !((node.id === flow.from && index === 0) || (node.id === flow.to && index === points.length - 2))
      )));
    }
    function sharesCorridor(flow, points, deferred = new Set()) {
      return unrelated(flow).some(other => {
        const occupied = deferred.has(other)
          ? endpointStubs(other).map(({ start, end }) => [start, end])
          : [pathFor(other).points];
        return occupied.some(otherPoints => collectAmbiguousCorridors({
          routedRelations: [{ relation: flow, points }, { relation: other, points: otherPoints }],
        }).length > 0);
      });
    }
    function endpointStubs(flow) {
      const points = pathFor(flow).points;
      const { fromSide, toSide } = flowSides(flow);
      const directions = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
      return [[points[0], fromSide], [points.at(-1), toSide]].map(([start, side]) => ({
        start, end: start.map((value, axis) => value + directions[side][axis] * ENDPOINT_STUB),
      }));
    }
    function crossingFlows(flow, points) {
      return unrelated(flow).filter(other => intersectionCount(points, pathFor(other).points) > 0);
    }
    function readingCost(flow, points) {
      return length(points) + Math.max(0, points.length - 2) * 48 + crossingFlows(flow, points).length * 160;
    }

    // Check nearby simple corridors before accepting a grid detour. Coordinate
    // thinning can discard an open two-bend corridor beside an occupied one.
    // Bound these candidates; the grid still handles routes around obstacles.
    function compactCorridors(flow, frames, { railBounds, occupiedRails = [] } = {}) {
      const { fromSide, toSide } = flowSides(flow);
      const axis = fromSide === 'right' && toSide === 'left' ? 0
        : fromSide === 'left' && toSide === 'right' ? 0
        : fromSide === 'bottom' && toSide === 'top' ? 1
        : fromSide === 'top' && toSide === 'bottom' ? 1 : -1;
      if (axis < 0) return [];
      const [start, end] = [pathFor(flow).points[0], pathFor(flow).points.at(-1)];
      const low = Math.min(start[axis], end[axis]) + ENDPOINT_STUB;
      const high = Math.max(start[axis], end[axis]) - ENDPOINT_STUB;
      if (low > high) return [];
      const middle = (low + high) / 2;
      const coordinates = new Set([low, middle, high, ...(railBounds ?? [])]);
      for (const { points: [[x]], clearance } of occupiedRails) {
        coordinates.add(x - Math.ceil(clearance));
        coordinates.add(x + Math.ceil(clearance));
      }
      const others = routable.filter(other => other !== flow);
      for (const other of others) {
        for (const segment of segmentsOf(pathFor(other).points)) {
          if (segment.start[axis] === segment.end[axis]) {
            coordinates.add(segment.start[axis] - 8);
            coordinates.add(segment.start[axis] + 8);
            if (railBounds) {
              coordinates.add(segment.start[axis] - 24);
              coordinates.add(segment.start[axis] + 24);
            }
          }
        }
      }
      return [...coordinates].filter(value => value >= low && value <= high
        && (!railBounds || (value >= railBounds[0] && value <= railBounds[1]))
        && occupiedRails.every(({ points: [[x]], clearance }) => Math.abs(value - x) >= clearance))
        .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle) || (railBounds ? a - b : 0)).slice(0, 16)
        .map(value => {
          const a = [...start], b = [...end];
          a[axis] = b[axis] = value;
          return normalizeRoutePoints([start, a, b, end]);
        }).filter(points => routeHonorsEndpointSides(points, fromSide, toSide)
          && !intrudesNode(flow, points)
          && !collectRouteRhythmIssues({ routedRelations: [{ points }] }).length
          && !collectBorderRuns({ routedRelations: [{ points }], frames })
            .some(hit => railBounds !== undefined || hit.side !== 'bottom')
          && crossingFlows(flow, points).every(supportsAutomaticCrossover)
          && !others.some(other => collectAmbiguousCorridors({
            routedRelations: [{ relation: flow, points }, { relation: other, points: pathFor(other).points }],
            includeSharedEndpoints: () => true,
          }).length));
    }

    // Preset paths can cross unrelated flows. Prefer a short clear detour, but
    // give resolved crossings the same finite reading cost as Architecture rather
    // than forcing a perimeter excursion. Crossings with authored routes still
    // need a clear detour; only actual automatic/automatic crosses get halos.
    if (automaticShowcase && !probe) {
      // The stage bottoms are fitted below the final routes and labels later.
      // Reserve the fixed tops/sides now, extending sides past the search area.
      const routingBottom = Math.max(viewBox[1], ...[...nodes.values()].map(node => node.y + node.height),
        ...routable.flatMap(flow => pathFor(flow).points.map(point => point[1]))) + DETOUR_NODE_GAP + ENDPOINT_STUB;
      const routingFrames = asArray(dataflow.stages).map((stage, index) => ({
        ...stageFrame(stage, index), height: routingBottom - layout.stageY,
      }));
      const stageBorders = routingFrames.flatMap(frame => frameBorderSegments(frame).filter(border => border.side !== 'bottom'));
      function gridDetour(flow, allowAvoidedCrossings = false, deferred = new Set()) {
        const { points } = pathFor(flow);
        const { fromSide, toSide } = flowSides(flow);
        const others = unrelated(flow);
        const options = {
          start: points[0],
          end: points.at(-1),
          points: [points[0], points.at(-1)],
          // Keep a detour a readable gap away from the nodes it passes; only its
          // own endpoints are held to the grid's 2-unit clearance.
          obstacles: [...nodes.values()].map(node => (node.id === flow.from || node.id === flow.to ? node : {
            x: node.x - DETOUR_NODE_GAP, y: node.y - DETOUR_NODE_GAP,
            width: node.width + DETOUR_NODE_GAP * 2, height: node.height + DETOUR_NODE_GAP * 2,
          })),
          fromSide,
          toSide,
          clearance: 2,
          maximumObstacleCount: 80,
          endpointStubPx: ENDPOINT_STUB,
          maximumGridNodes: 4096,
          avoidedSegments: others.flatMap(other => deferred.has(other) ? endpointStubs(other) : crossingSegments(pathFor(other).points)),
          allowAvoidedCrossings,
          minimumAvoidedOverlapPx: 8,
          routeSeparationPx: 8,
          minimumSegmentPx: 16,
          bendPenaltyPx: 48,
        };
        let detour = shortestOrthogonalGridRoute(options);
        // Frame constraints add coordinates to the grid. Keep an already-clear
        // route stable; only retry if this route actually borrows a frame side.
        if (detour && collectBorderRuns({ routedRelations: [{ points: detour.points }], frames: routingFrames })
          .some(hit => hit.side !== 'bottom')) {
          detour = shortestOrthogonalGridRoute({ ...options, borderSegments: stageBorders });
        }
        // The grid preserves both endpoint coordinates, even when their axes
        // are closer than its coalescing distance. Check the resulting route
        // before a cheaper micro jog can replace a readable port bridge.
        const normalized = detour && normalizeRoutePoints(detour.points);
        return normalized && !collectRouteRhythmIssues({ routedRelations: [{ points: normalized }] }).length
          ? normalized : null;
      }
      function detourFor(flow) {
        const { points } = pathFor(flow);
        const normalized = gridDetour(flow);
        if (!normalized) return null;
        // Reuse Architecture's finite reading cost: 48px per bend, 160px per
        // resolved crossing. A small clear detour still wins over a crossover.
        const currentCost = readingCost(flow, points);
        const detourCost = length(normalized) + Math.max(0, normalized.length - 2) * 48;
        // A halo resolves an edge/edge crossing, never an edge through a node.
        // Keep the clear detour even when the obstructed preset costs less.
        const canResolve = supportsAutomaticCrossover(flow) && crossingFlows(flow, points).every(supportsAutomaticCrossover)
          && !sharesCorridor(flow, points) && !intrudesNode(flow, points);
        if (canResolve && detourCost >= currentCost) return null;
        return { flow, routed: { d: polylinePath(normalized), points: normalized }, cost: detourCost - currentCost };
      }
      // A skipped stage/row or shared corridor can obstruct a preset without a
      // proper crossing. Repair those routes first; otherwise the crossing pass either
      // misses them or treats every neighbouring edge as an impenetrable wall.
      // Both bounded searches keep node clearance and separate corridors. Only
      // automatic/automatic crosses can use the shorter, halo-resolved option.
      // Repairing a later preset can free a corridor for an earlier one. An
      // already-obstructed automatic preset is not a settled corridor: two such
      // presets can cover each other's endpoint stubs. Defer those presets while
      // repairing one route, but reserve their endpoint stubs so they can still
      // leave and enter their nodes. Plan the others around that repaired route.
      // Supplied routes and routes already clear of nodes remain obstacles.
      // Node intrusions only decrease; stop as soon as no route improves. Final
      // validation still checks every route, including any unrepaired preset.
      for (let pass = 0; pass < routable.length; pass += 1) {
        let repaired = false;
        for (const flow of routable) {
          if (!supportsAutomaticCrossover(flow)) continue;
          const current = pathFor(flow).points;
          if (!intrudesNode(flow, current) && !sharesCorridor(flow, current)) continue;
          const { fromSide, toSide } = flowSides(flow);
          const candidatesFor = deferred => [gridDetour(flow, false, deferred), gridDetour(flow, true, deferred)].filter(points => points
            && routeHonorsEndpointSides(points, fromSide, toSide) && !intrudesNode(flow, points)
            && !sharesCorridor(flow, points, deferred) && crossingFlows(flow, points).every(supportsAutomaticCrossover));
          let candidates = candidatesFor(new Set());
          if (!candidates.length) {
            const deferred = new Set(unrelated(flow).filter(other => supportsAutomaticCrossover(other)
              && intrudesNode(other, pathFor(other).points)));
            if (deferred.size) candidates = candidatesFor(deferred);
          }
          candidates.push(...compactCorridors(flow, routingFrames));
          candidates.sort((left, right) => readingCost(flow, left) - readingCost(flow, right));
          if (candidates.length && JSON.stringify(candidates[0]) !== JSON.stringify(current)) {
            pathCache.set(flow, { d: polylinePath(candidates[0]), points: candidates[0] });
            repaired = true;
          }
        }
        if (!repaired) break;
      }
      // Resolve the most useful clear detour first. Remaining automatic crosses
      // get explicit halos; supplied geometry retains its crossing diagnostic.
      for (let pass = 0; pass < routable.length; pass += 1) {
        const crossing = routable.filter(flow => supportsAutomaticCrossover(flow) && unrelated(flow).some(other => crosses(flow, other)));
        const options = crossing.map(detourFor).filter(Boolean).sort((left, right) => left.cost - right.cost);
        const before = routable.filter(flow => unrelated(flow).some(other => crosses(flow, other))).length;
        const chosen = options.find(({ flow, routed }) => {
          const previous = pathCache.get(flow);
          pathCache.set(flow, routed);
          const after = routable.filter(other => unrelated(other).some(next => crosses(other, next))).length;
          if (after < before) return true;
          pathCache.set(flow, previous);
          return false;
        });
        if (!chosen) break;
      }
    }

    const foldsBack = points => {
      const segments = segmentsOf(points);
      return segments.some((segment, index) => segments.slice(index + 2).some(other => segmentIntersectsRect(segment, {
        x: Math.min(other.start[0], other.end[0]), y: Math.min(other.start[1], other.end[1]),
        width: Math.abs(other.end[0] - other.start[0]), height: Math.abs(other.end[1] - other.start[1]),
      })));
    };

    // Route detours can reverse the direction used to sort a shared node's ports.
    // Reorder the existing slots by the first turn of the settled route, only when
    // the whole automatic group becomes shorter without adding any intersection.
    if (automaticShowcase && !probe) {
      const portFrames = asArray(dataflow.stages).map(stageFrame);
      const groups = new Map();
      for (const flow of routable) for (const field of ['from', 'to']) {
        const side = flowSides(flow)[field === 'from' ? 'fromSide' : 'toSide'];
        const key = `${flow[field]}\0${side}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ flow, field, side });
      }
      const pinned = flow => !supportsAutomaticCrossover(flow)
        || ['fromSide', 'toSide', 'labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined);
      let probes = 0;
      for (const group of groups.values()) {
        if (probes >= 16) break;
        if (group.length < 2 || group.length > 8
          || group.some(({ flow, field }) => pinned(flow) || !automaticPorts.get(flow)?.[field])) continue;
        const axis = ['left', 'right'].includes(group[0].side) ? 1 : 0;
        const currentRoutes = group.map(item => ({ ...item, current: normalizeRoutePoints(pathFor(item.flow).points) }));
        if (currentRoutes.some(({ current }) => current.length < 2
          || current.some(point => !point.every(Number.isFinite)))) continue;
        const items = currentRoutes.map(({ current, ...item }) => {
          const outward = item.field === 'from' ? current : [...current].reverse();
          return { ...item, current, outward, coordinate: outward[0][axis],
            turn: outward.find(point => Math.abs(point[axis] - outward[0][axis]) > 0.0001)?.[axis] ?? outward[0][axis] };
        });
        const slots = items.map(item => item.coordinate).sort((a, b) => a - b);
        const ordered = [...items].sort((a, b) => a.turn - b.turn || a.coordinate - b.coordinate);
        if (ordered.every((item, index) => item.coordinate === slots[index])) continue;
        probes++;
        const proposal = new Map();
        let straightened = false;
        for (const [index, item] of ordered.entries()) {
          const outward = item.outward.map(point => [...point]);
          outward[0][axis] = slots[index];
          if (outward.length > 2) outward[1][axis] = slots[index];
          let points = item.field === 'from' ? outward : outward.reverse();
          const { fromSide, toSide } = flowSides(item.flow);
          const direct = [points[0], points.at(-1)];
          if (routeHonorsEndpointSides(direct, fromSide, toSide)
            && (direct[0][0] === direct[1][0] || direct[0][1] === direct[1][1])) points = direct;
          points = normalizeRoutePoints(points);
          if (points.length === 2 && item.current.length > 2) straightened = true;
          proposal.set(item.flow, points);
        }
        if (!straightened || items.some(({ flow, current }) => {
          const points = proposal.get(flow), { fromSide, toSide } = flowSides(flow);
          return points.length > current.length || length(points) > length(current) + 0.0001 || foldsBack(points)
            || !routeHonorsEndpointSides(points, fromSide, toSide) || intrudesNode(flow, points)
            || collectRouteRhythmIssues({ routedRelations: [{ points }] }).length
            || collectBorderRuns({ routedRelations: [{ points }], frames: portFrames }).length
            || points.some(([x, y]) => x < 0 || y < 0 || x > viewBox[0] || y > viewBox[1] - layout.stageBottomPad)
            || routable.some(other => other !== flow && (
              intersectionCount(points, proposal.get(other) || pathFor(other).points)
                > intersectionCount(current, pathFor(other).points)
              || collectAmbiguousCorridors({
                routedRelations: [{ relation: flow, points }, { relation: other, points: proposal.get(other) || pathFor(other).points }],
                includeSharedEndpoints: () => true,
              }).length));
        })) continue;
        for (const { flow, field } of items) {
          const points = proposal.get(flow);
          pathCache.set(flow, { points, d: polylinePath(points) });
          automaticPorts.get(flow)[field] = field === 'from' ? points[0] : points.at(-1);
        }
      }
    }

    // The legacy two-point anchor is relative to the source's y coordinate.
    // On an automatic vertical flow that places the label inside the source.
    // Start in the inter-node corridor; explicit offsets retain their old anchor.
    function labelPoint(flow, points) {
      if (probe?.flow === flow && (probe.side === 'left' || probe.side === 'right')) {
        const { width, height } = flowLabelSize(flow);
        const sign = probe.side === 'left' ? 1 : -1;
        const gap = Math.max(6, flowStrokeWidth(flow) / 2 + 4);
        return [probe.rail + sign * (width / 2 + gap), (points[0][1] + points.at(-1)[1] - height) / 2 + 11];
      }
      if (automaticShowcase && !flow.classification && points.length === 2 && points[0][0] === points[1][0]
        && !['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined)) {
        const anchor = [points[0][0], (points[0][1] + points[1][1]) / 2 - 10];
        const { width, height } = flowLabelSize(flow);
        const rect = { x: anchor[0] - width / 2, y: anchor[1] - 11, width, height };
        // Sibling flows share a fixed source-side corridor. Keep the old search
        // anchor if a sibling occupies the midpoint; interior routes from other
        // nodes can still move during the later label/corridor repair.
        if (routable.every(other => other === flow || other.from !== flow.from || segmentsOf(pathFor(other).points)
          .every(segment => segmentRectClearanceWithin(segment, rect, 4) + 0.0001 >= 4))) return anchor;
      }
      return legacyLabelPoint(flow, points);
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
      if (probe && (flow !== probe.flow || probe.side === 'top')) {
        const rect = probe.baseline.routes.get(flow)?.rect;
        if (rect) return [{ ...rect, ly: rect.ly - 1 }];
      }
      const [lx, ly] = labelPoint(flow, pathFor(flow).points);
      const { width, height } = flowLabelSize(flow);
      // The shared placer uses a 10px baseline inset; Dataflow masks use 11px.
      // Adapt the baseline so it tests exactly the rectangle we later render.
      const rect = { relation: flow, relationIndex, label: flow.label,
        x: lx - width / 2, y: ly - 11, width, height, lx, ly: ly - 1 };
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
      canMove: rect => !probe || rect.relation === probe.flow,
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
      const labelGap = 4;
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
            for (const coordinate of [low - labelGap, low + size + labelGap]) {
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
            || intrudesNode(flow, points) || sharesCorridor(flow, points)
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

    if (automaticShowcase) {
      for (const [index, left] of routable.entries()) for (const right of routable.slice(index + 1)) {
        if (!related(left, right) && supportsAutomaticCrossover(left) && supportsAutomaticCrossover(right) && crosses(left, right)) {
          resolvedCrossoverFlows.add(left); resolvedCrossoverFlows.add(right);
        }
      }
    }

    const firstNodeYByStage = new Map();
    for (const { stage, y } of nodes.values()) {
      firstNodeYByStage.set(stage, Math.min(firstNodeYByStage.get(stage) ?? Infinity, y));
    }

    // Include the ordinal in the measured heading and wrap at the legible floor.
    function measureStageHeader(stage, index) {
      const text = `${String(index + 1).padStart(2, '0')} / ${stage.label}`;
      const font = fittedNodeFontSize(text, layout.stageW, 9, 7);
      const available = availableNodeTextWidth(layout.stageW);
      const fitsSingleLine = minimumNodeTextWidth(text, font) <= available;
      const lines = [];
      if (fitsSingleLine) {
        lines.push(text);
      } else {
        let line = '';
        // Prefer word boundaries and keep each grapheme and all whitespace.
        stageHeaderSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
        for (const word of text.match(/\s+|\S+/gu) || []) {
          if (line && minimumNodeTextWidth(line + word, font) > available) {
            lines.push(line); line = '';
          }
          for (const { segment } of stageHeaderSegmenter.segment(word)) {
            if (line && minimumNodeTextWidth(line + segment, font) > available) {
              lines.push(line); line = '';
            }
            line += segment;
          }
        }
        if (line) lines.push(line);
      }
      const firstNodeY = Math.min(firstNodeYByStage.get(index) ?? Infinity, viewBox[1] - layout.stageBottomPad);
      const lastLineBottom = layout.stageY + 22 + (lines.length - 1) * (font + 4) + font * 0.3;
      const fitsWrapped = fitsSingleLine || lastLineBottom <= firstNodeY - 4;
      return { text, font, available, lines, firstNodeY, lastLineBottom, fitsSingleLine, fitsWrapped };
    }

    function renderStageHeader(stage, index, cx) {
      const { text, font, lines, fitsSingleLine, fitsWrapped } = measureStageHeader(stage, index);
      const open = `<text x="${cx}" y="${layout.stageY + 22}" class="t-dim" font-size="${font}" font-weight="600" text-anchor="middle">`;
      if (fitsSingleLine || !fitsWrapped) return `${open}${esc(text)}</text>`;
      const content = lines.length === 1 ? esc(text) : lines.map((line, i) =>
        `<tspan x="${cx}" dy="${i ? font + 4 : 0}">${esc(line)}</tspan>`).join('');
      return `${open}${content}</text>`;
    }

    function renderStage(stage, index) {
      const frame = compositionFrames[index];
      const cx = stageX(index);
      return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="stage" data-composition-frame-id="${index}" x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="${frame.radius}" class="c-lane" stroke-width="1"/>
        ${renderStageHeader(stage, index, cx)}`;
    }

    function renderNode(node) {
      const fill = componentFill[node.type] || 'c-external';
      const accent = componentText[node.type] || 't-muted';
      const hasSub = node.sublabel != null && node.sublabel !== '';
      const labelFontSize = fittedNodeFontSize(node.label, brandLabelFitWidth(node, node.width), 10, 8);
      const sublabelFontSize = fittedNodeFontSize(node.sublabel, node.width, Math.max(nodeTextFit.sublabelPreferred, contextFontMinimum), contextFontMinimum);
      const tagFontSize = fittedNodeFontSize(node.tag, node.width, Math.max(nodeTextFit.tagPreferred, contextFontMinimum), contextFontMinimum);
      const inset = node.autoHeightInset || 0;
      const textRows = [{ text: node.label, font: labelFontSize, y: 21 + inset }];
      if (hasSub) textRows.push({ text: node.sublabel, font: sublabelFontSize, y: 37 + inset });
      if (node.tag) textRows.push({ text: node.tag, font: tagFontSize, y: node.height - 11 - inset });
      const labelLayout = nodeLabelLayout({ width: node.width, height: node.height, rows: textRows,
        brand: Boolean(brandMarkFor(node)), source: Boolean(sourceEvidence?.nodes?.[node.id]?.length) });
      const sub = hasSub
        ? `\n          <text data-detail="context" x="${node.cx}" y="${node.y + labelLayout.ys[1]}" class="t-muted" font-size="${sublabelFontSize}" text-anchor="middle">${esc(node.sublabel)}</text>`
        : '';
      const tag = node.tag
        ? `\n        <text data-detail="fine" x="${node.cx}" y="${node.y + labelLayout.ys[hasSub ? 2 : 1]}" class="${accent}" font-size="${tagFontSize}" text-anchor="middle">${esc(node.tag)}</text>`
        : '';
      const stage = asArray(dataflow.stages)[node.stage];
      const context = stage
        ? `${String(node.stage + 1).padStart(2, '0')} / ${stage.label}`
        : i18nText(dataflow.meta.locale, 'node.context.dataflow');
      const brand = renderBrandMark(node, { x: node.x + node.width - 22, y: node.y + 6 });
      const drilldowns = resolveNodeDrilldowns(node);
      const passport = { drilldowns, href: node.href, kind: node.type, sublabel: node.sublabel, tag: node.tag, context, ...brandMetadataFor(node) };
      const mark = drilldowns.length ? `\n          ${renderDrilldownMark(node)}` : '';
      const changeBadge = renderChangeBadge(node, nodeChangeBadgePos(node, { rx: 6, rightInset: brand ? 26 : 0 }));
      const badge = changeBadge ? `\n          ${changeBadge}` : '';
      return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(node.id, node.label, passport, dataflow.meta.locale)}${changeNodeAttrs(changeReview, node)}>
          ${focusNodeTitle(node.label, passport)}
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="6" class="c-mask"/>
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="6" class="${fill}"${animateAttr(dataflow.meta, 'node', nodeSteps.get(node.id))} stroke-width="1.5"/>
          ${renderSemanticSigil(node.type, { icon: node.icon, x: node.x + 6, y: node.y + labelLayout.sigilY, size: labelLayout.sigilSize })}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub ? ' data-detail-anchor=""' : ''} x="${node.x + labelLayout.x}" y="${node.y + labelLayout.ys[0]}" class="t-primary" font-size="${labelFontSize}" font-weight="600" text-anchor="middle">${esc(node.label)}</text>${sub}${tag}${mark}${badge}
        </g>`, drilldowns);
    }

    function flowStrokeWidth(flow) {
      return flow.width || (flow.variant === 'emphasis' ? 1.8 : 1.4);
    }

    function flowMarkerId(flow) {
      const [, marker] = arrowClassMap[flow.variant || 'default'] || arrowClassMap.default;
      return changeMarkerFor(flow, marker, changeReview);
    }

    function renderFlowPath(flow, index) {
      const [cls] = arrowClassMap[flow.variant || 'default'] || arrowClassMap.default;
      const routed = pathFor(flow);
      const strokeWidth = flowStrokeWidth(flow);
      const automatic = resolvedCrossoverFlows.has(flow);
      const edge = `        <path ${focusEdgeAttrs(flow.from, flow.to, flow.label, index, flow.id)}${changeEdgeAttrs(changeReview, flow)} data-composition-points="${routePointsValue(routed.points)}"${automatic ? ' data-composition-crossover="halo"' : ''}${authoredStraightRouteAttrs(flow, routed.points)} d="${routed.d}" class="${cls}"${animateAttr(dataflow.meta, 'edge', index)} stroke-width="${strokeWidth}" marker-end="url(#${flowMarkerId(flow)})"/>`;
      if (!automatic) return edge;
      return `        <g data-graph-role="automatic-crossover" style="--step:${index}">
          <path data-graph-role="automatic-crossover-underlay" d="${routed.d}" fill="none" stroke="var(--mask)" stroke-width="${strokeWidth + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>
${edge}
        </g>`;
    }

    function flowLabelMask(flow, rect) {
      const [lx, ly] = resolvedLabelPoints.get(flow) || labelPoint(flow, pathFor(flow).points);
      const { width, height } = rect || flowLabelSize(flow);
      return { x: lx - width / 2, y: ly - 11, width, height, lx, ly };
    }

    function renderFlowLabel(flow, index) {
      const rect = resolvedLabelRects.find(rect => rect.relation === flow);
      const { x, y, width, height, lx, ly } = flowLabelMask(flow, rect);
      const lines = rect?.lines;
      const prefix = renderChangeEdgePrefix(flow);
      const text = lines
        ? lines.map((line, i) => `<tspan x="${lx}" dy="${i ? 11 : 0}">${i === 0 ? prefix : ''}${esc(line)}</tspan>`).join('')
        : `${prefix}${esc(flow.label)}`;
      const classification = flow.classification
        ? `\n        <text data-detail="fine" x="${lx}" y="${ly + 11 * (lines?.length || 1)}" class="t-dim" font-size="7" text-anchor="middle">${esc(flow.classification)}</text>`
        : '';
      return `        <g data-detail="context" ${focusEdgeAttrs(flow.from, flow.to, flow.label, index, flow.id)}${changeEdgeAttrs(changeReview, flow)}>
          <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="4" class="c-mask"/>
          <text x="${lx}" y="${ly}" class="${edgeLabelAccent(flow.variant)}" font-size="8" text-anchor="middle">${text}</text>${classification}
        </g>`;
    }

    const LEGEND_CATALOG = [
      { kind: 'emphasis', className: 'a-emphasis', marker: 'arrowhead-emphasis', strokeWidth: 1.8, swatchWidth: 34, swatchGap: 9, interactive: false },
      { kind: 'security', className: 'a-security', marker: 'arrowhead-security', swatchWidth: 34, swatchGap: 9, interactive: false },
      { kind: 'dashed', className: 'a-dashed', marker: 'arrowhead-dashed', swatchWidth: 34, swatchGap: 9, interactive: false },
      { kind: 'database' },
      { kind: 'default', className: 'a-default', marker: 'arrowhead', swatchWidth: 34, swatchGap: 9, interactive: false },
    ].map((entry) => ({
      ...entry,
      label: i18nText(dataflow.meta.locale, `legend.dataflow.${entry.kind}`),
    }));

    const changeReview = changeReviewFor({ nodes: asArray(dataflow.nodes), edges: asArray(dataflow.flows) });
    const changeMarkers = changeMarkerDefinitions(changeReview);

    function legendEntries() {
      const presentKinds = new Set(asArray(dataflow.flows).map((flow) => flow.variant || 'default'));
      if ([...nodes.values()].some((node) => node.type === 'database')) presentKinds.add('database');
      return [
        ...reviewLegendEntries(changeReview, resolveLegend(dataflow.meta?.legend, LEGEND_CATALOG, presentKinds), dataflow.meta?.legend, ['database']),
        ...changeLegendEntries(changeReview, dataflow.meta?.legend, dataflow.meta.locale),
      ];
    }

    function legendLayout() {
      return {
        x: 40,
        baselineY: viewBox[1] - 36,
        width: viewBox[0] - 80,
        minTitleY: viewBox[1] - 66,
        unfit: dataflow.meta?.legend === undefined ? 'hide' : 'error',
        diagramType: 'dataflow',
      };
    }

    function renderLegend() {
      return renderResolvedLegend({
        entries: legendEntries(),
        locale: dataflow.meta.locale,
        layout: legendLayout(),
        renderSwatch: (entry) => renderChangeLegendSwatch(entry) || (entry.kind === 'database'
          ? `<rect x="${entry.x}" y="${entry.baseline - 8}" width="14" height="9" rx="2" class="c-database" stroke-width="1"/>`
          : `<path d="M ${entry.x} ${entry.baseline - 3} L ${entry.x + 34} ${entry.baseline - 3}" class="${entry.className}" stroke-width="${entry.strokeWidth || 1.4}"${entry.dash ? ` stroke-dasharray="${entry.dash}"` : ''} marker-end="url(#${entry.marker})"/>`),
      });
    }

    function ensureAutoLegendFits() {
      // Narrow auto canvases can wrap the legend onto extra rows. Stage frames
      // fill the canvas height, so growing height alone does not free a legend
      // band — widen just enough for a one-row pack instead.
      if (dataflow.meta?.viewBox) return;
      const entries = legendEntries();
      if (!entries.length) return;
      if (legendFootprint(entries, { width: Math.max(1, viewBox[0] - 80) }).extraHeight <= 0) return;
      let width = viewBox[0];
      while (width < 1600
        && legendFootprint(entries, { width: Math.max(1, width - 80) }).extraHeight > 0) {
        width += 40;
      }
      viewBox[0] = width;
    }

    function renderSvg() {
      ensureAutoLegendFits();
      // Same default-canvas contract as lifecycle: 940x720 is below the 1.55 wide
      // ratio, so without intrinsic-height the desktop Reader can neither narrow
      // nor scroll it and every default dataflow fails the browser gate.
      const readerFit = dataflow.meta?.viewBox ? '' : ' data-reader-fit="intrinsic-height"';
      return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}"${readerFit} ${svgRootAttrs(dataflow.meta, undefined, process.env.ARCHIFY_QUALITY_PROFILE)} data-motion-choreography="stream">
${svgAccessibleText(dataflow.meta, 'dataflow')}
${renderDefinitions(changeMarkers)}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Data Stages -->
${dataflow.stages.map(renderStage).join('\n\n')}

        <!-- Flow paths -->
${asArray(dataflow.flows).map(renderFlowPath).join('\n')}

        <!-- Nodes -->
${[...nodes.values()].map(renderNode).join('\n\n')}

        <!-- Flow labels -->
${asArray(dataflow.flows).map(renderFlowLabel).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
    }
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

    let measuredNodeEditGeometry;
    function currentArrowheadMasks(labels) {
      const markerScales = fixedArrowheadScales(changeMarkers);
      const arrowheads = dataflow.flows.flatMap((flow, relationIndex) => {
        if (!nodes.has(flow.from) || !nodes.has(flow.to)) return [];
        const { points } = pathFor(flow);
        const scale = markerScales.get(flowMarkerId(flow)) ?? flowStrokeWidth(flow);
        return [{ relationIndex, marker: arrowheadForPath(segmentsOf(points), scale) }];
      });
      return new Set(labelArrowheadMaskPairs(labels, arrowheads));
    }

    function referenceLabelGeometry() {
      const paths = new Map();
      for (const [index, flow] of dataflow.flows.entries()) {
        if (nodes.has(flow.from) && nodes.has(flow.to)) {
          paths.set(index, prepareCrossingPath(segmentsOf(pathFor(flow).points)));
        }
      }
      const maskedLabels = resolvedLabelRects.map(rect =>
        ({ relationIndex: rect.relationIndex, ...flowLabelMask(rect.relation, rect) }));
      return {
        paths,
        labels: new Map(maskedLabels.map(label => [label.relationIndex, label])),
        arrowheadMasks: currentArrowheadMasks(maskedLabels),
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

    function nodeEditGeometry() {
      if (measuredNodeEditGeometry) return measuredNodeEditGeometry;
      const labels = resolvedLabelRects.map(rect =>
        ({ relationIndex: rect.relationIndex, ...flowLabelMask(rect.relation, rect) }));
      const arrowheadMasks = currentArrowheadMasks(labels);
      const paths = new Map();
      const pinnedLabels = new Map();
      const pinned = resolvedLabelRects.filter(({ relation }) => Array.isArray(relation.labelAt));
      if (pinned.length) {
        for (const [index, flow] of dataflow.flows.entries()) {
          if (nodes.has(flow.from) && nodes.has(flow.to)) {
            paths.set(index, prepareCrossingPath(segmentsOf(pathFor(flow).points)));
          }
        }
        for (const rect of pinned) {
          const { relation: flow, relationIndex: index } = rect;
          const distance = drawnPathRectClearance(paths.get(index), rect);
          pinnedLabels.set(index, { rect, distance, halfStroke: paintedRouteStrokeWidth(flow, flowStrokeWidth(flow)) / 2 });
        }
      }
      measuredNodeEditGeometry = { paths, pinnedLabels, arrowheadMasks };
      return measuredNodeEditGeometry;
    }
    try {
      validateDataflow();
    } catch (error) {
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
    if (capture && automaticShowcase && routable.length <= 48) {
      const terminalUses = (node, side) => routable.some(flow => {
        const sides = flowSides(flow);
        return (flow.from === node && sides.fromSide === side) || (flow.to === node && sides.toSide === side);
      });
      const options = [];
      let crossings = 0;
      let bends = 0;
      const routes = new Map(), crossedPairs = new Map();
      const crossedFlows = new Set();
      const labels = new Map(resolvedLabelRects.map(rect => [rect.relation, rect]));
      const markerScales = fixedArrowheadScales(changeMarkers);
      for (const [index, flow] of routable.entries()) {
        const points = pathFor(flow).points;
        const routeBends = Math.max(0, normalizeRoutePoints(points).length - 2);
        bends += routeBends;
        for (const [otherIndex, other] of routable.slice(index + 1).entries()) {
          const count = intersectionCount(points, pathFor(other).points);
          if (count) {
            crossedPairs.set(index * routable.length + index + 1 + otherIndex, count);
            crossedFlows.add(flow);
            crossedFlows.add(other);
          }
          crossings += count;
        }
        const direct = length([points[0], points.at(-1)]);
        const distance = length(points);
        const strokeWidth = flowStrokeWidth(flow);
        const markerScale = markerScales.get(flowMarkerId(flow)) ?? strokeWidth;
        const stroke = Math.max(paintedRouteStrokeWidth(flow, strokeWidth),
          resolvedCrossoverFlows.has(flow) ? strokeWidth + 4 : 0);
        routes.set(flow, { points, sides: flowSides(flow), rect: labels.get(flow), length: distance, bends: routeBends,
          stretch: direct > 0 ? distance / direct : Infinity, markerScale, stroke });
      }
      if (probe && !bypassInkIsClear(routes, labels)) return null;
      for (const [flow, { bends }] of routes) {
        if (probe || options.length >= 4) break;
        if (hasPinnedFlowGeometry(flow)) continue;
        const from = nodes.get(flow.from), to = nodes.get(flow.to);
        const span = Math.abs(from.stage - to.stage);
        const unoccupied = side => !terminalUses(from.id, side) && !terminalUses(to.id, side);
        // Facing points on free top sides keep a shallow bypass short.
        if (span > 0 && bends >= 4 && unoccupied('top')) {
          const rail = Math.min(from.y, to.y) - Math.max(8, Math.ceil(9 * flowStrokeWidth(flow)));
          if (rail >= layout.stageY + layout.stageH + 4) {
            const direction = Math.sign(to.cx - from.cx);
            const start = [from.cx + direction * Math.max(0, from.width / 2 - 16), from.y];
            const end = [to.cx - direction * Math.max(0, to.width / 2 - 16), to.y];
            addBypass(flow, 'top', rail, start, end);
          }
        }
        if (options.length >= 4) break;
        if (span > 1 && (crossedFlows.has(flow) || bends >= 4) && unoccupied('bottom')) {
          const firstStage = Math.min(from.stage, to.stage);
          const lastStage = Math.max(from.stage, to.stage);
          const rail = Math.max(...[...nodes.values()].filter(node => node.stage >= firstStage && node.stage <= lastStage)
            .map(node => node.y + node.height)) + 24;
          addBypass(flow, 'bottom', rail);
        }
        if (span === 0 && bends >= 4 && [...nodes.values()].some(node => node.stage === from.stage
          && node.cy > Math.min(from.cy, to.cy) && node.cy < Math.max(from.cy, to.cy))) {
          for (const side of ['left', 'right']) {
            if (options.length >= 4) break;
            if (!unoccupied(side)) continue;
            const frame = compositionFrames[from.stage];
            const x = side === 'left' ? Math.max(frame.x + 8, Math.min(from.x, to.x) - 16)
              : Math.min(frame.x + frame.width - 8, Math.max(from.x + from.width, to.x + to.width) + 16);
            if (compositionFrames.some(frame => Math.abs(x - frame.x) < 8
                || Math.abs(x - (frame.x + frame.width)) < 8)) continue;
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
      }
      const compactOptions = compactBottomBypasses(routes);
      Object.assign(capture, { crossings, crossedPairs, bends, routes, options, compactOptions,
        width: viewBox[0], height: viewBox[1] });
    }
    const svg = renderSvg();
    const repairGeometry = measureNodeEditGeometry ? nodeEditGeometry() : undefined;
    const endpointRoute = index => {
      const flow = dataflow.flows[index];
      return { points: pathFor(flow).points, ...flowSides(flow) };
    };
    const result = { svg, referenceLabelGeometry, endpointRoute, nodeEditGeometry: repairGeometry };
    if (!compareRows) return result;
    // Measure the final routes, including any accepted bypass. A better layer
    // ordering can still produce exactly the same crossings around labels.
    let crossings = 0, adjacentCrossings = 0;
    const boundary = flow => {
      const from = nodes.get(flow.from).stage, to = nodes.get(flow.to).stage;
      return Math.abs(from - to) === 1 ? Math.min(from, to) : -1;
    };
    for (let i = 0; i < routable.length; i++) {
      const flow = routable[i], stage = boundary(flow);
      for (let j = 0; j < i; j++) {
        const other = routable[j];
        const count = intersectionCount(pathFor(flow).points, pathFor(other).points);
        crossings += count;
        if (stage >= 0 && boundary(other) === stage) adjacentCrossings += count;
      }
    }
    return { ...result, crossings, adjacentCrossings,
      budget: routeBudgetMetrics({ routedRelations: routable.map(pathFor) }) };

    function bypassInkIsClear(routes, labels) {
      const footprint = rect => rect && [rect.lx, rect.ly, rect.width, rect.height, rect.lines];
      const paths = new Map([...routes].map(([flow, { points, stroke, markerScale }]) =>
        [flow, prepareRouteInk(segmentsOf(points), stroke, markerScale)]));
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
        // Existing labels may deliberately sit on their own lines. A new
        // bypass label must stay clear, and no shaft may lose a foreign label.
        const checkWholeRoute = inkChanged || labelMoved;
        const checkedLabels = checkWholeRoute ? [...labels] : movedLabels;
        if (!checkWholeRoute && !checkedLabels.length) continue;
        const wasOnRoute = previous.rect && segmentsOf(previous.points).some(segment => segmentIntersectsRect(segment, previous.rect));
        if (!routeInkStaysClear({
          ink: paths.get(flow), from: flow.from, to: flow.to,
          nodes: checkWholeRoute ? components : [], frames: checkWholeRoute ? compositionFrames : [],
          viewBox, requireMarkerStub: routeMoved,
          labels: checkedLabels.map(([owner, label]) => ({
            rect: label, belongsToRoute: owner === flow, mayInterrupt: wasOnRoute && flow !== probe.flow,
          })),
        })) return false;
      }
      return true;
    }
  }

  function attempt(rebalancePorts, probe, capture) {
    return withIsolatedDiagnosticRecording(() => {
      try { return build(rebalancePorts, probe, capture); }
      catch (error) {
        if (error?.archifyDiagnostics) error.archifyDiagnostics = rendererFailure(error).diagnostics;
        throw error;
      }
    }, { capture: Boolean(template && discoverFixes) });
  }

  function buildWithBypass(rebalancePorts) {
    let baseline = {};
    let svg = attempt(rebalancePorts, null, baseline);
    const tryOptions = (options, withinCrossingBudget) => {
      for (const proposal of options ?? []) {
        const candidate = {};
        try {
          const proposalSvg = attempt(rebalancePorts, { ...proposal, baseline }, candidate);
          if (proposalSvg === null) continue;
          const before = baseline.routes.get(proposal.flow), after = candidate.routes.get(proposal.flow);
          if (candidate.width <= baseline.width && candidate.height <= baseline.height + 36
            && [...candidate.routes].every(([flow, route]) => route.bends <= baseline.routes.get(flow).bends
              && route.stretch <= Math.max(1.35, baseline.routes.get(flow).stretch) + 0.0001)
            && after.bends <= 2
            && after.length <= before.length * 1.38
            && withinCrossingBudget(candidate)) {
            svg = proposalSvg;
            baseline = candidate;
            return true;
          }
        } catch (error) {
          if (!layoutFailure(error)) throw error;
        }
      }
      return false;
    };
    tryOptions(baseline.options, candidate =>
      [...candidate.crossedPairs].every(([pair, count]) => count <= (baseline.crossedPairs.get(pair) ?? 0))
      && (candidate.crossings < baseline.crossings || candidate.bends < baseline.bends));
    // A compact route can trade an unpinned crossing for a much shorter path.
    // Keep the completed diagram inside its original crossing budget. Run
    // at most two passes so one shortened path can release a second corridor.
    const originalCrossings = baseline.crossings;
    for (let pass = 0; pass < 2; pass++) {
      if (!tryOptions(baseline.compactOptions, candidate =>
        candidate.crossings <= originalCrossings && candidate.bends < baseline.bends)) break;
    }
    return svg;
  }
  try {
    return buildWithBypass(false);
  } catch (initial) {
    if (!layoutFailure(initial)) throw initial;
    try {
      const recovered = buildWithBypass(true);
      if (recovered !== null) return recovered;
    } catch (error) {
      // A failed geometry proposal leaves the original actionable diagnosis.
      // Unexpected implementation errors still escape with their own stack.
      if (!layoutFailure(error)) throw error;
    }
    throw initial;
  }
}
