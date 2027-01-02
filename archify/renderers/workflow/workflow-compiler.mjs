import { rescueLayout } from './workflow-rescue.mjs';
import { WORKFLOW_LABEL_EDGE_INDEX } from '../shared/layout-report.mjs';
import {
  alignedExitColumns, foldedCardMeasure, laneChannels, laneGrid, stepMainPath, usesNativeGridRoutes, wrapLaneRanks,
} from './lane-channels.mjs';
import { semanticWorkflow, canFoldWorkflow } from './semantic-placement.mjs';
import { orderMetrics, workflowOrderFailure } from './workflow-order.mjs';
import { CONNECTOR_CORNER_CLAMP } from '../shared/connector-style.mjs';
import { arrowheadForPath, chevronArrowhead, fixedArrowheadScales, labelArrowheadMaskPairs, markerApproach } from '../shared/arrowhead.mjs';
import { changeMarkerDefinitions, changeMarkerFor } from '../shared/change-marks.mjs';
import { validateCrossCollectionContracts } from '../shared/diagram-semantics.mjs';
import { MIN_PROJECTED_NODE_TEXT_PX, projectedNodeTextPx } from '../shared/desktop-readability.mjs';
import {
  recordDiagnostic, throwDiagnosticError, withDiagnosticRecordingSuppressed, withIsolatedDiagnosticRecording,
} from '../shared/diagnostics.mjs';
import { validateEngineeringProfile } from '../shared/engineering-profiles.mjs';
import {
  arrowClassMap, asArray, hasAuthoredLabelPlacement, isFinitePoint, rectsOverlap, roundedPathSegments,
} from '../shared/geometry.mjs';
import { legendTitleRoutingRect, measureLegend } from '../shared/legend.mjs';
import {
  addCardBackedLabelRepair, addCardBackedSublabelRepair, addReferenceBundles,
  addVerifiedSceneRepair, applyRepairChanges,
} from '../shared/reference-repair.mjs';
import {
  drawnPathRectClearance, hasNewPinnedLabelCompetitor, prepareCrossingPath,
} from '../shared/route-crossings.mjs';
import { workflowCraftStrokeWidth } from '../shared/node-card-style.mjs';
import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import { availableNodeTextWidth, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { textUnits } from '../shared/utils.mjs';
import { validateSchema } from '../shared/validator.mjs';
import {
  GROUP_FRAME_BOTTOM_INSET, GROUP_FRAME_TOP_INSET,
  GROUP_LABEL_BASELINE_OFFSET, GROUP_LABEL_INSET, GROUP_LABEL_MASK_ASCENT, GROUP_LABEL_MASK_H,
  HARD_ROUTE_RHYTHM, LEGACY_COLUMN_CENTERS, SPARE_LANE_MARGIN, SPARE_LANE_PADDING, SUBLABEL_CANVAS_LIMIT, canonicalReadableWorkflow,
  blockedLaneEntries, compareWorkflowEdges, createLegacyLayout, createReadableLayout, createWorkflowLaneGeometry,
  createWorkflowStepIndexes, documentExemptsInwardGap, effectiveCaption, exceptionLaneBounds, fitWorkflowCards, hasAbsoluteWorkflowPins,
  harmonizeWorkflowCards, hasVerticalStack, laneHeaderWidth, measureWorkflowNodes, phaseRunLabel, placeGroupCaptions, readableGroupBounds,
  rankedWorkflowCards, resolveWorkflowLegendFootprint, singleColumnChain, stableCompare, usesWorkflowCraft, verticalIntervalsOverlap,
  withWorkflowCaptions, workflowChangeReview, workflowEdgeStrokeWidth, workflowLaneInset, workflowTextLines,
} from './workflow-layout.mjs';
import {
  createMappedWorkflowCandidate, intrinsicWorkflow, planningWorkflow,
  preservesWorkflowAbsoluteGeometry,
} from './workflow-migration-geometry.mjs';
import { hasAuthoredRouteAssertions } from './workflow-pins.mjs';
import { blockedReturnBranch, returnFans, shorterWorkflowPlan, sizeReturnFan } from './workflow-return-fan.mjs';
import {
  cloneWorkflowForRepair, proposeNodeOverlapRepairs, proposeStackExitRepairs,
  proposeWorkflowPlacement, rankedWorkflowPlacement,
} from './workflow-placement-repair.mjs';
import { WorkflowLayoutFeedback, createWorkflowRouter } from './workflow-routing.mjs';
import { groupCaptionAdvisories, layoutGroupCaptions, renderWorkflowSvg, workflowCornerRadius } from './workflow-svg.mjs';
import {
  createWorkflowValidation, semanticContractDiagnostics, unusedWorkflowId,
} from './workflow-validation.mjs';

const REPAIR_WIDTH_SCALE = 100;
const AUTOMATIC_SUBLABEL_MAX_WIDTH_PX = 200;
const MAX_READABLE_LAYOUT_FEEDBACK_ROUNDS = 3;
const MAX_FIX_PROBES = 8;
const MAX_ENDPOINT_FIX_PROBES = 6;
const MAX_ENDPOINT_SUGGESTIONS = 3;
const MAX_PINNED_LABEL_ROUTE_DISTANCE = 20;

function compilerFailure(contract, diagnostics, error = diagnostics.map(({ message }) => message).join('\n')) {
  return {
    ok: false,
    error,
    diagnostics,
    receipt: { contract, diagnostics },
  };
}

// Legacy capacity repair: the v1 column-capacity gate and the three fix
// verifiers it uses. They share the measured nodes, the layout and the fix
// acceptor, so they are built together and the body only calls the gate.
function createLegacyCapacityRepair({
  workflow,
  nodes,
  layout,
  discoverFixes,
  authoredQualityProfile,
  nodeTextFit,
  acceptsFix,
}) {
  function verifiedLegacyAlternative(from, to, requiredClearance) {
    const occupied = [...nodes.values()].filter((node) => node.lane === to.lane && node.id !== to.id);
    const candidates = layout.colXs.map((center, col) => ({ center, col }))
      .filter(({ col }) => col !== to.col)
      .sort((a, b) => Math.abs(a.col - to.col) - Math.abs(b.col - to.col) || a.col - b.col);
    for (const candidate of candidates) {
      const candidateRect = { ...to, col: candidate.col, cx: candidate.center, x: candidate.center - to.width / 2 };
      if (occupied.some((node) => rectsOverlap(candidateRect, node, 8))) continue;
      const centerDistance = Math.abs(candidate.center - from.cx);
      const signedClearance = centerDistance - from.width / 2 - to.width / 2;
      if (signedClearance < requiredClearance) continue;
      if (acceptsFix((document) => {
        document.nodes.find((node) => node.id === to.id).col = candidate.col;
      })) return candidate.col;
    }
    return null;
  }

  function readableMigrationProvidesCapacity(from, to, requiredClearance) {
    const readable = createReadableLayout({ ...workflow, schema_version: 2 });
    const centerDistance = Math.abs(readable.colXs[to.col] - readable.colXs[from.col]);
    if (centerDistance - from.width / 2 - to.width / 2 < requiredClearance) return false;
    if (!discoverFixes) return false;

    return withDiagnosticRecordingSuppressed(() => {
      const migrationQualityProfile = authoredQualityProfile;
      let planned = compileWorkflowWithFeedback({
        workflow: intrinsicWorkflow(workflow),
        qualityProfile: migrationQualityProfile,
        discoverFixes: false,
      });
      if (!planned.ok) {
        planned = compileWorkflowWithFeedback({
          workflow: planningWorkflow(workflow),
          qualityProfile: migrationQualityProfile,
          discoverFixes: false,
        });
      }
      if (!planned.ok || !Array.isArray(planned.receipt?.columns)) return false;

      let candidate;
      try {
        candidate = createMappedWorkflowCandidate(
          workflow,
          LEGACY_COLUMN_CENTERS,
          planned.receipt.columns,
        ).document;
      } catch {
        return false;
      }
      let compiled = compileWorkflowWithFeedback({
        workflow: candidate,
        qualityProfile: migrationQualityProfile,
        discoverFixes: false,
      });
      const requiredViewBox = compiled.diagnostics?.length
        && compiled.diagnostics.every(({ code }) => code === 'workflow/viewbox-capacity')
        ? compiled.diagnostics.find(({ evidence }) => Array.isArray(evidence?.requiredViewBox))
          ?.evidence.requiredViewBox
        : null;
      if (!compiled.ok && Array.isArray(candidate.meta?.viewBox) && requiredViewBox) {
        candidate.meta.viewBox = [
          Math.max(candidate.meta.viewBox[0], requiredViewBox[0]),
          Math.max(candidate.meta.viewBox[1], requiredViewBox[1]),
        ];
        compiled = compileWorkflowWithFeedback({
          workflow: candidate,
          qualityProfile: migrationQualityProfile,
          discoverFixes: false,
        });
      }
      return compiled.ok;
    });
  }

  function verifiedReducedWidths(from, to, requiredClearance) {
    const widthBudget = 2 * (Math.abs(to.cx - from.cx) - requiredClearance);
    if (widthBudget < 64) return null;
    const widths = [from.width, to.width];
    let excess = widths[0] + widths[1] - widthBudget;
    for (const index of widths[0] >= widths[1] ? [0, 1] : [1, 0]) {
      const reduction = Math.min(excess, widths[index] - 32);
      widths[index] -= reduction;
      excess -= reduction;
    }
    if (excess > 0.0001) return null;
    const candidates = [from, to];
    const labelsFit = candidates.every((node, index) => (
      textUnits(node.label) * 6.8 <= widths[index] + 6
      && (!node.sublabel || minimumNodeTextWidth(node.sublabel, nodeTextFit.sublabelMinimum) <= availableNodeTextWidth(widths[index]))
      && (!node.tag || minimumNodeTextWidth(node.tag, nodeTextFit.tagMinimum) <= availableNodeTextWidth(widths[index]))
    ));
    if (!labelsFit) return null;
    const serializedWidths = widths.map((width) => Math.floor((width + 1e-9) * REPAIR_WIDTH_SCALE) / REPAIR_WIDTH_SCALE);
    const signedClearance = Math.abs(to.cx - from.cx)
      - serializedWidths[0] / 2 - serializedWidths[1] / 2;
    if (signedClearance + 0.0001 < requiredClearance) return null;
    const accepted = acceptsFix((document) => {
      document.nodes.find((node) => node.id === from.id).width = serializedWidths[0];
      document.nodes.find((node) => node.id === to.id).width = serializedWidths[1];
    });
    return accepted ? serializedWidths : null;
  }

  function enforceLegacyColumnCapacity() {
    if (workflow.schema_version !== 1) return;
    for (const edge of workflow.edges) {
      const from = nodes.get(edge.from);
      const to = nodes.get(edge.to);
      if (!from || !to || from.lane !== to.lane || from.col === to.col) continue;
      if (!verticalIntervalsOverlap(from, to, 8)) continue;
      const centerDistance = Math.abs(to.cx - from.cx);
      const actualSignedClearance = centerDistance - from.width / 2 - to.width / 2;
      const direct = !edge.via && ['auto', 'straight'].includes(edge.route || 'auto')
        && Math.abs(from.cy - to.cy) < 0.0001;
      const requiredDirectClearance = direct ? 28 : 8;
      if (actualSignedClearance >= requiredDirectClearance) continue;
      const alternative = verifiedLegacyAlternative(from, to, requiredDirectClearance);
      const reducedWidths = verifiedReducedWidths(from, to, requiredDirectClearance);
      const capacity = actualSignedClearance < 0
        ? `overlap by ${Math.abs(Math.round(actualSignedClearance))}px`
        : `leave only ${Math.round(actualSignedClearance)}px of direct clearance`;
      const message = `Workflow columns ${from.col}→${to.col} place nodes "${from.id}" and "${to.id}" so they ${capacity} under the fixed-v1 layout.`;
      const supportedFixes = [];
      if (readableMigrationProvidesCapacity(from, to, requiredDirectClearance)) {
        supportedFixes.push('migrate this workflow to schema_version 2');
      }
      if (alternative !== null) supportedFixes.push(`move node "${to.id}" to verified free column ${alternative}`);
      if (reducedWidths) {
        supportedFixes.push(`set node widths "${from.id}"=${Math.round(reducedWidths[0] * REPAIR_WIDTH_SCALE) / REPAIR_WIDTH_SCALE}px and "${to.id}"=${Math.round(reducedWidths[1] * REPAIR_WIDTH_SCALE) / REPAIR_WIDTH_SCALE}px`);
      }
      throwDiagnosticError(message, [{
        code: 'workflow/column-capacity',
        severity: 'error',
        message,
        subject: {
          diagramType: 'workflow',
          edge: edge.id ?? null,
          from: edge.from,
          to: edge.to,
          fromCol: from.col,
          toCol: to.col,
        },
        evidence: {
          centerDistancePx: centerDistance,
          nodeWidthsPx: [from.width, to.width],
          actualSignedClearancePx: actualSignedClearance,
          requiredDirectClearancePx: requiredDirectClearance,
        },
        supportedFixes,
        suppresses: [
          'workflow/short-edge',
          'clean-flow/endpoint-side-direction',
          'workflow/label-node-overlap',
        ],
      }]);
    }
  }
  return { enforceLegacyColumnCapacity };
}

function verifiedCandidateGeometry(candidate, verifyRenderedSvg) {
  if (!candidate.ok || (verifyRenderedSvg && !verifyRenderedSvg(candidate.svg))) return null;
  return candidate.measureRepairGeometry();
}

function preservesRepairGeometry(candidate, measureBaseline, movedLabelIndex) {
  if (!candidate) return false;
  if (!candidate.arrowheadMasks.size && !candidate.pinnedLabels.size) return true;
  const baseline = measureBaseline?.();
  for (const pair of candidate.arrowheadMasks) {
    if (!baseline?.arrowheadMasks.has(pair)) return false;
  }
  for (const [index, after] of candidate.pinnedLabels) {
    const before = baseline?.pinnedLabels.get(index);
    if (!before) continue;
    if (before.distance >= before.halfStroke && after.distance < after.halfStroke) return false;
    // The pin being replaced may need to move away from its own route
    // to clear the node. Keep proximity checks for every unchanged pin.
    if (index === movedLabelIndex) continue;
    if (before.distance > MAX_PINNED_LABEL_ROUTE_DISTANCE) continue;
    if (after.distance > Math.max(16, before.distance + 2)
      || hasNewPinnedLabelCompetitor(index, { ...before, paths: baseline.paths },
        { ...after, paths: candidate.paths }, MAX_PINNED_LABEL_ROUTE_DISTANCE)) return false;
  }
  return true;
}

// A trial owns its feedback counter. No counter is shared with the next
// placement or with the constructive rail, which never asks for feedback.
class TrialLimit extends Error {}

function compileWorkflowInternal({
  trialBudget,
  workflow: inputWorkflow,
  qualityProfile,
  sourceEvidence,
  verifyRenderedSvg,
  fixResults,
  labelRepairIndex,
  discoverFixes = true,
  layoutFeedback = {},
  widthOverrides,
  baselineRouting,
} = {}) {
  if (trialBudget && trialBudget.remaining-- <= 0) throw new TrialLimit();
  if (!inputWorkflow || typeof inputWorkflow !== 'object' || Array.isArray(inputWorkflow)) {
    const diagnostics = [{
      code: 'workflow/input-contract',
      severity: 'error',
      message: 'compileWorkflow requires one parsed workflow document object.',
      subject: { diagramType: 'workflow', path: '/' },
      evidence: {},
      supportedFixes: [],
    }];
    return compilerFailure('fixed-v1', diagnostics, diagnostics[0].message);
  }
  const resolvedQualityProfile = qualityProfile || inputWorkflow.meta?.quality_profile;
  const authoredQualityProfile = inputWorkflow.meta?.quality_profile;
  let qualityResolvedWorkflow = resolvedQualityProfile && resolvedQualityProfile !== inputWorkflow.meta?.quality_profile
    ? { ...inputWorkflow, meta: { ...inputWorkflow.meta, quality_profile: resolvedQualityProfile } }
    : inputWorkflow;
  let inputDiagnostics = [];
  try {
    validateSchema('workflow', qualityResolvedWorkflow);
    validateCrossCollectionContracts('workflow', qualityResolvedWorkflow);
    const measure = foldedCardMeasure(layoutFeedback);
    if (qualityResolvedWorkflow.layout?.mode === 'auto') {
      const fold = layoutFeedback.wrap || usesNativeGridRoutes(layoutFeedback.grid);
      // Batch measurements need the assigned ranks and joined conditions.
      // Keep these nodes in authored order until the source maps are built.
      qualityResolvedWorkflow = semanticWorkflow(qualityResolvedWorkflow, fold || layoutFeedback.cardGrid ? null : measure,
        layoutFeedback.alignHandoffs, layoutFeedback.alignExceptions, layoutFeedback.joinProbe,
        Boolean(layoutFeedback.reverseReadyTies));
      if (fold) {
        const uniformWidth = ['bands', 'columns'].includes(layoutFeedback.grid);
        qualityResolvedWorkflow.nodes = harmonizeWorkflowCards(qualityResolvedWorkflow.nodes, { uniformWidth });
      } else if (layoutFeedback.cardGrid) {
        const grid = rankedWorkflowCards(qualityResolvedWorkflow, layoutFeedback);
        qualityResolvedWorkflow.nodes = grid.nodes;
        layoutFeedback = grid.feedback;
      }
    } else if (measure) {
      qualityResolvedWorkflow = { ...qualityResolvedWorkflow, nodes: qualityResolvedWorkflow.nodes.map(measure) };
    }
  } catch (error) {
    inputDiagnostics = Array.isArray(error?.archifyDiagnostics)
      ? error.archifyDiagnostics.map((diagnostic) => ({
          ...diagnostic,
          supportedFixes: [],
        }))
      : [{
        code: 'workflow/input-contract',
        severity: 'error',
        message: 'Workflow schema validation failed unexpectedly.',
        subject: { diagramType: 'workflow', path: '/' },
        evidence: { reason: error?.message || String(error) },
        supportedFixes: [],
      }];
  }
  if (inputDiagnostics.length) {
    return compilerFailure(
      inputWorkflow.schema_version === 2 ? 'readable-v2' : 'fixed-v1',
      inputDiagnostics,
    );
  }
  qualityResolvedWorkflow = withWorkflowCaptions(qualityResolvedWorkflow);
  const workflow = canonicalReadableWorkflow(qualityResolvedWorkflow, widthOverrides);
  const semanticDiagnostics = semanticContractDiagnostics(workflow);
  if (semanticDiagnostics.length) {
    return compilerFailure(
      workflow.schema_version === 2 ? 'readable-v2' : 'fixed-v1',
      semanticDiagnostics,
    );
  }
  const sourceIndexes = {
    lanes: new Map(asArray(qualityResolvedWorkflow.lanes).map((lane, index) => [lane, index])),
    nodes: new Map(asArray(qualityResolvedWorkflow.nodes).map((node, index) => [node, index])),
    edges: new Map(asArray(qualityResolvedWorkflow.edges).map((edge, index) => [edge, index])),
  };
  fitWorkflowCards(workflow, layoutFeedback.cardProbe);
  // Defer suggested edits until the compact pass. A relative label offset
  // needs its original route and failure evidence even when it cannot fit.
  if (layoutFeedback.cardProbe?.used && !layoutFeedback.cardProbe.labelOffset) discoverFixes = false;
  const layout = layoutFeedback.rescue ? rescueLayout(workflow) : workflow.schema_version === 2
    ? createReadableLayout(workflow, layoutFeedback)
    : createLegacyLayout();

  if (layoutFeedback.grid) laneGrid(workflow, layout, layoutFeedback.grid, layoutFeedback.exitColumns);
  if (layoutFeedback.channels) laneChannels(workflow, layout, layoutFeedback.paired, layoutFeedback.stepped);
  if (layoutFeedback.spinePitch) stepMainPath(workflow, layout, layoutFeedback.spinePitch);
  if (layoutFeedback.wrap) wrapLaneRanks(workflow, layout, layoutFeedback.wrap);
  const changeReview = workflowChangeReview(workflow);
  let markerScales;
  function markerScaleFor(edge, stroke = workflowEdgeStrokeWidth(edge)) {
    if (!changeReview.active && !changeReview.fixedEmphasisMarkers) return stroke;
    markerScales ??= fixedArrowheadScales(changeMarkerDefinitions(changeReview));
    const [, fallback] = arrowClassMap[edge.variant || 'default'] || arrowClassMap.default;
    return markerScales.get(changeMarkerFor(edge, fallback, changeReview)) ?? stroke;
  }
  const {
    workflowLegendEntries,
    legendPackingWidth,
    legendExtraHeight,
    minimumCanvasWidth,
  } = resolveWorkflowLegendFootprint(workflow, layout, changeReview);
  const groupCaptionXs = !layout.groupSpans && workflow.schema_version === 2 && resolvedQualityProfile === 'showcase'
    && !preservesWorkflowAbsoluteGeometry(workflow)
    && !workflow.edges.some(edge => hasAuthoredRouteAssertions(edge)
      || edge.labelSegment !== undefined || edge.labelDx !== undefined || edge.labelDy !== undefined)
    ? placeGroupCaptions(workflow, layout.colXs, layoutFeedback.returnFan) : new Map();

  const laneGeometry = createWorkflowLaneGeometry(workflow, layout, legendExtraHeight, minimumCanvasWidth);
  const {
    autoHeight,
    laneIndex,
    nodeContext,
    laneHeight,
    laneGroupHeaderH,
    laneTop,
    lastLaneBottom,
    legendY,
  } = laneGeometry;

  function workflowLegendLayout(obstacles = []) {
    if (layout.craft) {
      return {
        x: layout.laneX,
        baselineY: legendY(),
        width: layout.laneW,
        fontSize: 9.5,
        itemGap: 14,
        minTitleY: lastLaneBottom() + 8,
        obstacles,
        unfit: workflow.meta?.legend === undefined ? 'hide' : 'error',
        diagramType: 'workflow',
        inlineTitle: true,
        locale: workflow.meta.locale,
      };
    }
    return {
      x: layout.compactFirstColumn ? layout.laneX : 20,
      baselineY: legendY(),
      width: workflow.schema_version === 2 ? legendPackingWidth : scene.viewBox[0] - 40,
      fontSize: 7,
      itemGap: 7,
      minTitleY: lastLaneBottom() + 8,
      obstacles,
      unfit: workflow.meta?.legend === undefined ? 'hide' : 'error',
      diagramType: 'workflow',
    };
  }

  const legendRectsByLayout = new Map();
  function workflowLegendRects() {
    if (!workflowLegendEntries.length) return [];
    const legendLayout = workflowLegendLayout();
    const { x, baselineY, width, minTitleY } = legendLayout;
    const key = `${x}:${baselineY}:${width}:${minTitleY}`;
    if (legendRectsByLayout.has(key)) return legendRectsByLayout.get(key);
    const measured = measureLegend(workflowLegendEntries, legendLayout);
    const rects = measured ? [
      workflow.schema_version === 2
        ? legendTitleRoutingRect(x, measured.titleY, workflow.meta.locale)
        : { kind: 'title', x, y: measured.titleY - 10, width: 48, height: 14 },
      ...measured.entries.map((entry) => ({
        kind: entry.kind,
        x: entry.x,
        y: entry.baseline - 10,
        width: entry.width,
        height: 14,
      })),
    ] : [];
    // Routing callers only read these rectangles. Final legend placement uses its own obstacles.
    legendRectsByLayout.set(key, rects);
    return rects;
  }

  const { nodeTextFit, nodes } = measureWorkflowNodes(workflow, layout, laneGeometry);

  function workflowCompositionFrames() {
    const frames = [];
    for (const [index, lane] of asArray(workflow.lanes).entries()) {
      const y = laneTop(lane.id);
      const height = laneHeight(index);
      const { x, width } = layout.columnFrames?.get(lane.id) ?? { x: layout.laneX, width: layout.laneW };
      frames.push({ id: `lane-${index}`, label: lane.label, kind: 'lane', x: x, y, width: width, height, radius: 10 });
      if (lane.variant === 'exception' && !layout.craft) {
        frames.push({ id: `lane-${index}-exception`, label: `${lane.label} exception`, kind: 'exception-lane',
          ...exceptionLaneBounds(x, y, width, height), radius: 8 });
      }
    }
    for (const [index, group] of asArray(workflow.groups).entries()) {
      const span = groupSpan(group);
      frames.push({
        id: `group-${index}`,
        label: group.label,
        kind: 'group',
        x: span.x,
        y: span.y ?? laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET,
        width: span.width,
        height: span.height ?? (workflow.schema_version === 2
          ? laneHeight(group.lane) - layout.laneTitleH
            - GROUP_FRAME_TOP_INSET - GROUP_FRAME_BOTTOM_INSET
          : layout.laneH - layout.laneTitleH - 16),
        radius: 9,
      });
    }
    return frames;
  }

  function workflowSceneLabelObstacles() {
    const obstacles = [];
    for (const [index, lane] of asArray(workflow.lanes).entries()) {
      obstacles.push({
        kind: 'lane-header',
        id: lane.id,
        x: (layout.columnFrames?.get(lane.id)?.x ?? layout.laneX) + (layout.craft ? 10 : 14),
        y: laneTop(lane.id) + (layout.craft ? 6 : 12),
        width: laneHeaderWidth(lane, index, Boolean(layout.craft)),
        height: layout.craft ? 20 : 14,
      });
    }
    for (const phase of asArray(workflow.phases)) {
      if (!Number.isInteger(phase.fromCol) || !Number.isInteger(phase.toCol)
        || phase.fromCol < 0 || phase.toCol >= layout.colXs.length || phase.fromCol > phase.toCol) continue;
      const span = phaseSpan(phase);
      obstacles.push({
        kind: 'phase-header',
        id: phase.id ?? null,
        x: span.x,
        y: span.y ?? 27,
        width: span.width,
        height: 16,
      });
    }
    if (layout.phaseStarts) {
      for (const node of nodes.values()) {
        const label = phaseRunLabel(layout, node);
        if (label) obstacles.push(label);
      }
    }
    for (const group of asArray(workflow.groups)) {
      if (!laneIndex.has(group.lane)
        || !Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
        || group.fromCol < 0 || group.toCol >= layout.colXs.length || group.fromCol > group.toCol) continue;
      const frameY = groupSpan(group).y ?? laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
      obstacles.push({
        kind: 'group-label',
        id: group.id ?? null,
        ...groupCaptionBox(group, groupSpan(group), frameY + GROUP_LABEL_BASELINE_OFFSET),
      });
    }
    return obstacles;
  }

  const { mainPathSteps, edgeSteps, nodeStep } = createWorkflowStepIndexes(workflow);
  const edgeIndexByEdge = new Map(asArray(workflow.edges).map((edge, index) => [edge, index]));
  const workflowDiagnostics = [];
  // Each routing or sizing retry owns its measured scene and final canvas.
  const scene = {
    workflow, qualityResolvedWorkflow, resolvedQualityProfile, sourceEvidence, sourceIndexes,
    discoverFixes, labelRepairIndex, layoutFeedback, workflowDiagnostics,
    layout, nodes, nodeTextFit, nodeContext, minimumCanvasWidth, autoHeight,
    laneIndex, laneTop, laneHeight, laneGroupHeaderH, gapYBetween, phaseSpan, groupSpan, groupCaptionBox,
    workflowCompositionFrames, workflowSceneLabelObstacles,
    workflowLegendEntries, workflowLegendLayout, workflowLegendRects, legendY,
    changeReview, markerScaleFor, edgeIndexByEdge, edgeSteps, nodeStep,
    viewBox: laneGeometry.initialViewBox,
    requiredViewBox: [...laneGeometry.initialViewBox],
    renderedLaneWidth: layout.laneW,
    measuredPlanReady: false,
  };

  // Cache verified candidate geometry across layout and routing retries. The
  // baseline can move between retries, so compare it with the candidate here.
  function acceptsFix(mutator) {
    if (!discoverFixes) return false;
    const candidate = cloneWorkflowForRepair(workflow);
    if (candidate.layout?.mode === 'auto') {
      // Semantic placement adds node dimensions, columns and phase spans that
      // the auto-layout schema forbids on authored input, and expands edge
      // conditions into label while retaining condition. Reset them before the
      // mutator runs so valid edits re-pass schema validation without
      // duplicating captions, while invalid edits (such as setting width in
      // auto mode) are still rejected.
      for (const node of candidate.nodes) {
        delete node.col;
        delete node.width;
        delete node.height;
        delete node.yOffset;
      }
      for (const phase of asArray(candidate.phases)) {
        delete phase.fromCol;
        delete phase.toCol;
      }
      for (const edge of candidate.edges) {
        delete edge.condition;
      }
    }
    mutator(candidate);
    // Mutators address the canonical order. Restore source indexes so an
    // edit that changes the sort order still compares the same edge pairs.
    const authoredEdges = [];
    workflow.edges.forEach((edge, index) => {
      authoredEdges[sourceIndexes.edges.get(edge)] = candidate.edges[index];
    });
    candidate.edges = authoredEdges;
    if (candidate.layout?.mode === 'auto') {
      const authoredNodes = [];
      workflow.nodes.forEach((node, index) => {
        authoredNodes[sourceIndexes.nodes.get(node)] = candidate.nodes[index];
      });
      candidate.nodes = authoredNodes;
    }
    const key = JSON.stringify(candidate);
    if (!fixResults.has(key)) {
      if (fixResults.size >= MAX_FIX_PROBES) return false;
      const geometry = withDiagnosticRecordingSuppressed(() => {
        const result = compileWorkflowWithFeedback({
          workflow: candidate,
          qualityProfile: resolvedQualityProfile,
          sourceEvidence,
          discoverFixes: false,
        });
        return verifiedCandidateGeometry(result, verifyRenderedSvg);
      });
      fixResults.set(key, geometry);
    }
    return preservesRepairGeometry(fixResults.get(key), measureBaselineRepairGeometry);
  }

  // Apply exactly the fields in the hint to the authored document. In
  // particular, setting labelAt leaves any authored offsets in the JSON.
  function compileLabelRepair(edgeIndex, edit, preExistingProblems) {
    if (!discoverFixes || !Number.isInteger(edgeIndex)) return false;
    const candidate = cloneWorkflowForRepair(inputWorkflow);
    Object.assign(candidate.edges[edgeIndex], edit);
    const result = withDiagnosticRecordingSuppressed(() => compileWorkflowWithFeedback({
      workflow: candidate,
      qualityProfile: resolvedQualityProfile,
      sourceEvidence,
      discoverFixes: false,
      labelRepairIndex: edgeIndex,
    }));
    // Only a completed validation can prove that the remaining errors
    // predate this edit. Schema, pin and solver failures never qualify.
    if (!result.ok && (!result.labelRepairProblems?.length
      || result.labelRepairProblems.some(problem => !preExistingProblems.has(problem)))) return false;
    const geometry = result.ok
      ? verifiedCandidateGeometry(result, verifyRenderedSvg && (svg => verifyRenderedSvg(svg, { diagram: candidate })))
      : result.measureRepairGeometry();
    return preservesRepairGeometry(geometry, measureBaselineRepairGeometry, edgeIndex);
  }

  function repointReferences(document, unknownId, nodeId) {
    for (const entry of asArray(document.edges)) {
      if (entry.from === unknownId) entry.from = nodeId;
      if (entry.to === unknownId) entry.to = nodeId;
    }
    if (Array.isArray(document.mainPath)) {
      document.mainPath = document.mainPath.map((id) => (id === unknownId ? nodeId : id));
    }
  }

  // repointReferences verifies repointing every reference together; suggestions
  // must list that same complete edit set so applying them verbatim is what was
  // verified. Indexes follow the emitter conventions: edges use the
  // sourceIndexes space, mainPath the canonical workflow's.
  function unknownIdReferenceFixes(unknownId, nodeId) {
    const fixes = [];
    asArray(qualityResolvedWorkflow.edges).forEach((entry, index) => {
      for (const field of ['from', 'to']) {
        if (entry[field] === unknownId) fixes.push(`set /edges/${index}/${field} to verified node id "${nodeId}"`);
      }
    });
    asArray(workflow.mainPath).forEach((id, index) => {
      if (id === unknownId) fixes.push(`set /mainPath/${index} to verified node id "${nodeId}"`);
    });
    return fixes;
  }

  function verifiedEndpointFixes(unknownId, candidates) {
    if (!discoverFixes) return [];
    const affectedEdges = workflow.edges.filter(({ from, to }) => from === unknownId || to === unknownId);
    const invalidSelfLoopEndpoints = new Set(affectedEdges
      .filter(({ route }) => workflow.schema_version !== 1 || route !== 'return-left')
      .map(({ from, to }) => from === unknownId ? to : from));
    if (workflow.schema_version !== 1 && invalidSelfLoopEndpoints.has(unknownId)) return [];

    const mainPath = asArray(workflow.mainPath);
    const onMainPath = mainPathSteps.has(unknownId);
    const pathPairs = onMainPath
      ? mainPath.slice(1).map((to, index) => [mainPath[index], to])
        .filter(([from, to]) => from === unknownId || to === unknownId)
      : [];
    const edgeKey = (from, to) => `${from}\0${to}`;
    const edgePairs = new Set(onMainPath ? workflow.edges.map(({ from, to }) => edgeKey(from, to)) : []);
    const directions = affectedEdges.map(({ from, to, route }) => ({
      other: nodes.get(from === unknownId ? to : from),
      direction: (from === unknownId ? 1 : -1) * (route === 'return-left' ? -1 : 1),
    }));

    const ranked = candidates.map(id => {
      const { col } = nodes.get(id);
      const pathConflicts = pathPairs.filter(([from, to]) => {
        const source = from === unknownId ? id : from;
        const target = to === unknownId ? id : to;
        return nodes.get(source)?.col > nodes.get(target)?.col
          || (!edgePairs.has(edgeKey(from, to)) && !edgePairs.has(edgeKey(source, target)));
      }).length;
      // Same-column routes are plausible, but a route with room to run in
      // its expected direction should reach the verifier first.
      const directionScore = directions.reduce((score, { other, direction }) =>
        score + (other ? Math.sign(other.col - col) * direction : 0), 0);
      let prefix = 0;
      while (prefix < unknownId.length && id[prefix] === unknownId[prefix]) prefix += 1;
      return { id, pathConflicts, repeatsStep: onMainPath && mainPathSteps.has(id), directionScore, prefix };
    }).sort((a, b) => a.pathConflicts - b.pathConflicts
      || Number(a.repeatsStep) - Number(b.repeatsStep)
      || Number(invalidSelfLoopEndpoints.has(a.id)) - Number(invalidSelfLoopEndpoints.has(b.id))
      || b.directionScore - a.directionScore
      || b.prefix - a.prefix
      || stableCompare(a.id, b.id));

    const verified = [];
    for (const { id: nodeId } of ranked.slice(0, MAX_ENDPOINT_FIX_PROBES)) {
      if (acceptsFix(document => repointReferences(document, unknownId, nodeId))) {
        verified.push(nodeId);
        if (verified.length === MAX_ENDPOINT_SUGGESTIONS) break;
      }
    }
    return verified.flatMap(nodeId => unknownIdReferenceFixes(unknownId, nodeId));
  }

  const { enforceLegacyColumnCapacity } = createLegacyCapacityRepair({
    workflow,
    nodes,
    layout,
    discoverFixes,
    authoredQualityProfile,
    nodeTextFit,
    acceptsFix,
  });

  function gapYBetween(fromLane, toLane, bias = 0.5) {
    const a = laneTop(fromLane) + laneHeight(fromLane);
    const b = laneTop(toLane);
    return a + (b - a) * bias;
  }

  function spanForCols(fromCol, toCol, pad = 46, minimumWidth = 0) {
    const start = layout.colXs[fromCol] - pad;
    const end = layout.colXs[toCol] + pad;
    const width = Math.max(end - start, minimumWidth);
    if (fromCol === toCol && width > end - start) {
      return { x: start, width, cx: start + width / 2 };
    }
    const cx = (start + end) / 2;
    return { x: cx - width / 2, width, cx };
  }

  function phaseSpan(phase) {
    if (layout.phaseSpans?.has(phase)) return layout.phaseSpans.get(phase);
    const span = spanForCols(
      phase.fromCol,
      phase.toCol,
      46,
      workflow.schema_version === 2 ? textUnits(phase.label) * 5.6 + 8 : 0,
    );
    if (layout.foldedPhase?.phase !== phase) return span;
    const width = Math.min(span.width, textUnits(phase.label) * 5.6 + 48);
    return { ...span, width, x: span.cx - width / 2, y: laneTop(layout.foldedPhase.lane) + 14 };
  }

  function groupSpan(group) {
    const rail = layout.groupSpans?.get(group);
    if (rail) return { ...rail, y: laneTop(group.lane) + rail.top, cx: rail.x + rail.width / 2 };
    if (workflow.schema_version === 2) {
      return readableGroupBounds(workflow, group, layout.colXs);
    }
    return spanForCols(
      group.fromCol,
      group.toCol,
      50,
      0,
    );
  }

  function groupCaptionBox(group, span, baseline, x = groupCaptionXs.get(group) ?? span.x + GROUP_LABEL_INSET) {
    return {
      x,
      y: baseline - GROUP_LABEL_MASK_ASCENT,
      width: textUnits(group.label) * 5.6,
      height: GROUP_LABEL_MASK_H,
    };
  }

  function measuredContentBounds(fitOccupiedRanks = false) {
    let left = layout.laneX;
    let top = 27;
    let right = fitOccupiedRanks ? layout.laneX : layout.laneX + layout.laneW;
    // The automatic grid includes the measured legend boxes below.
    // Reserve the outer margin once, after accounting for any bypasses.
    let bottom = layout.automaticSpacing || (fitOccupiedRanks && !workflowLegendEntries.length)
      ? lastLaneBottom() + 18 : legendY() + 18;
    const owners = {
      left: 'workflow lanes',
      top: asArray(workflow.phases).length ? 'phase header band' : 'workflow top padding',
      right: 'workflow lanes',
      bottom: workflowLegendEntries.length ? 'legend' : 'workflow lanes and bottom padding',
    };
    const includePoint = ([x, y], contributor) => {
      if (x < left) {
        left = x;
        owners.left = contributor;
      }
      if (y < top) {
        top = y;
        owners.top = contributor;
      }
      if (x > right) {
        right = x;
        owners.right = contributor;
      }
      if (y > bottom) {
        bottom = y;
        owners.bottom = contributor;
      }
    };
    const includeRect = (rect, contributor) => {
      includePoint([rect.x, rect.y], contributor);
      includePoint([rect.x + rect.width, rect.y + rect.height], contributor);
    };

    for (const node of nodes.values()) includeRect(node, `node ${node.id}`);
    for (const [index, edge] of workflow.edges.entries()) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      const routed = pathCache.get(edge);
      for (const point of routed.points) includePoint(point, `edge ${edge.id || index}`);
      const label = LABEL_RECT_CACHE.get(routed);
      if (label) includeRect(label, `edge ${edge.id || index} label mask`);
    }
    for (const phase of asArray(workflow.phases)) {
      if (!Number.isInteger(phase.fromCol) || !Number.isInteger(phase.toCol)
        || phase.fromCol < 0 || phase.toCol >= layout.colXs.length || phase.fromCol > phase.toCol) continue;
      const span = phaseSpan(phase);
      includeRect({ x: span.x, y: span.y ?? 27, width: span.width, height: 16 }, `phase ${phase.id}`);
    }
    for (const group of asArray(workflow.groups)) {
      if (!laneIndex.has(group.lane) || !Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
        || group.fromCol < 0 || group.toCol >= layout.colXs.length || group.fromCol > group.toCol) continue;
      const span = groupSpan(group);
      includeRect({
        x: span.x,
        y: span.y ?? laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET,
        width: span.width,
        height: span.height ?? (workflow.schema_version === 2
          ? laneHeight(group.lane) - layout.laneTitleH
            - GROUP_FRAME_TOP_INSET - GROUP_FRAME_BOTTOM_INSET
          : layout.laneH - layout.laneTitleH - 16),
      }, `group ${group.id}`);
      if (workflow.schema_version === 2) {
        const frameY = groupSpan(group).y ?? laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
        includeRect(groupCaptionBox(group, span, frameY + GROUP_LABEL_BASELINE_OFFSET), `group ${group.id} label`);
      }
    }
    if (workflowLegendEntries.length) {
      for (const rect of workflowLegendRects()) includeRect(rect, `legend ${rect.kind}`);
    }
    return {
      left,
      top,
      right,
      bottom,
      contributors: [...new Set([
        ...Object.values(owners),
        ...asArray(layout.widthContributors),
        ...asArray(layout.heightContributors),
      ])],
    };
  }

  function canFitOccupiedRanks() {
    if (layout.gridCenters) return false;
    if (workflow.schema_version !== 2 || workflow.lanes.length < 2 || preservesWorkflowAbsoluteGeometry(workflow)
      || hasVerticalStack(workflow)) return false;
    const lastRank = layout.colXs.length - 1;
    const occupiedRanks = new Set(workflow.nodes.map(({ col }) => col));
    return occupiedRanks.size > 1 && !occupiedRanks.has(lastRank)
      && asArray(workflow.phases).every(({ toCol }) => toCol < lastRank)
      && asArray(workflow.groups).every(({ toCol }) => toCol < lastRank);
  }

  function measuredPlanFootprint() {
    if (canFitOccupiedRanks()) {
      // Route within the full rank plan first. A route using the outer right
      // corridor already reaches past the frame and prevents it from shrinking.
      const bounds = measuredContentBounds(true);
      const laneWidth = Math.ceil(Math.max(layout.laneLabelWidth, bounds.right - layout.laneX + 8));
      if (laneWidth < layout.laneW) {
        bounds.right = layout.laneX + laneWidth;
        return {
          bounds,
          laneWidth,
          requiredViewBox: [bounds.right + 16, Math.ceil(bounds.bottom + 18)],
        };
      }
    }
    const bounds = measuredContentBounds();
    return {
      bounds,
      requiredViewBox: [
        Math.max(minimumCanvasWidth, Math.ceil(bounds.right + 16)),
        Math.max(autoHeight, Math.ceil(bounds.bottom + 18)),
      ],
    };
  }

  function finalizeReadableViewBox() {
    if (workflow.schema_version !== 2) {
      scene.requiredViewBox = [...scene.viewBox];
      return;
    }
    // A bottom bypass can miss every individual swatch while sharing
    // the legend row. Reserve the whole row below the settled tracks.
    if (layoutFeedback.parallelTracks) layout.returnGap = 0;
    if ((workflow.layout?.mode === 'auto' || layoutFeedback.parallelTracks || layout.craft)
        && (layout.insetBottomTracks || workflowLegendEntries.length)) {
      const bottom = lastLaneBottom();
      let lowest = bottom;
      let needsFooter = false;
      for (const [edge, path] of pathCache) {
        const label = LABEL_RECT_CACHE.get(path);
        let extent = label ? label.y + label.height : bottom;
        for (const [, y] of path.points) extent = Math.max(extent, y);
        // An outside return fan can use the legend gap on its own. If
        // a drop also needs the footer, enclose all tracks together.
        if (extent > bottom && router.insetBottomTrack(edge)) needsFooter = true;
        lowest = Math.max(lowest, extent);
      }
      // Grow only the footer, including any inset dashed outline. The
      // card centers and all routed ports stay fixed.
      const [title] = workflowLegendRects();
      if (needsFooter) {
        const last = workflow.lanes.length - 1;
        const extra = Math.ceil(lowest + workflowLaneInset(workflow.lanes[last]) - bottom);
        layout.laneHeights[last] += extra;
        layout.groupFooterHeights[last] += extra;
      } else if (title && lowest > bottom) {
        const ruleTop = layout.craft ? legendY() - 28 : title.y;
        const gap = layout.craft ? 12 : HARD_ROUTE_RHYTHM.interior;
        const extra = Math.max(0, Math.ceil(lowest + gap - ruleTop));
        layout.returnGap = (layout.returnGap ?? 0) + extra;
      }
    }
    const footprint = measuredPlanFootprint();
    const { bounds } = footprint;
    scene.requiredViewBox = footprint.requiredViewBox;
    const outsideOrigin = bounds.left < 0 || bounds.top < 0;
    if (outsideOrigin) {
      const hasAbsolutePins = hasAbsoluteWorkflowPins(workflow);
      const message = `Workflow geometry extends above or left of the viewBox origin (${Math.round(bounds.left)}, ${Math.round(bounds.top)}).`;
      throwDiagnosticError(message, [{
        code: hasAbsolutePins ? 'workflow/explicit-pin-conflict'
          : layoutFeedback.rescue ? 'composition/label-canvas-containment' : 'workflow/solver-budget-exhausted',
        severity: 'error',
        message,
        subject: { diagramType: 'workflow', path: '/meta/viewBox' },
        evidence: {
          actualViewBox: [...scene.viewBox],
          requiredViewBox: [...scene.requiredViewBox],
          contentBounds: [bounds.left, bounds.top, bounds.right, bounds.bottom],
          contributors: bounds.contributors,
        },
        supportedFixes: [],
      }]);
    }
    if (!workflow.meta?.viewBox) {
      scene.renderedLaneWidth = footprint.laneWidth ?? layout.laneW;
      scene.viewBox = [...scene.requiredViewBox];
      return;
    }
    const tooNarrow = scene.viewBox[0] < scene.requiredViewBox[0];
    const tooShort = scene.viewBox[1] < scene.requiredViewBox[1];
    if (!tooNarrow && !tooShort) return;
    const message = `Workflow viewBox ${scene.viewBox[0]}×${scene.viewBox[1]} cannot contain the readable-v2 layout; minimum ${scene.requiredViewBox[0]}×${scene.requiredViewBox[1]}.`;
    const supportedFixes = [];
    if (acceptsFix((document) => {
      document.meta.viewBox = [...scene.requiredViewBox];
    })) {
      supportedFixes.push(`set meta.viewBox to at least [${scene.requiredViewBox[0]}, ${scene.requiredViewBox[1]}]`);
    }
    if (acceptsFix((document) => {
      delete document.meta.viewBox;
    })) {
      supportedFixes.push('omit meta.viewBox so the compiler can use its measured intrinsic canvas');
    }
    throwDiagnosticError(message, [{
      code: 'workflow/viewbox-capacity',
      severity: 'error',
      message,
      subject: { diagramType: 'workflow', path: '/meta/viewBox' },
      evidence: {
        actualViewBox: [...scene.viewBox],
        requiredViewBox: [...scene.requiredViewBox],
        contentBounds: [bounds.left, bounds.top, bounds.right, bounds.bottom],
        contributors: bounds.contributors,
      },
      supportedFixes,
    }]);
  }

  function routedRepairGeometry() {
    const labels = [];
    const pinnedLabels = new Map();
    const paths = new Map();
    for (const [edge, routed] of pathCache) {
      const rect = LABEL_RECT_CACHE.get(routed);
      if (!rect) continue;
      const index = sourceIndexes.edges.get(edge);
      labels.push({ ...rect, relationIndex: index });
      if (Array.isArray(edge.labelAt)) {
        pinnedLabels.set(index, { rect, halfStroke: paintedRouteStrokeWidth(edge, workflowEdgeStrokeWidth(edge)) / 2 });
      }
    }
    const geometry = { arrowheadMasks: new Set(), pinnedLabels, paths };
    if (!labels.length) return geometry;
    const arrowheads = Array.from(pathCache, ([edge, { points }]) => {
      const index = sourceIndexes.edges.get(edge);
      const segments = roundedPathSegments(points, workflowCornerRadius(points), CONNECTOR_CORNER_CLAMP);
      if (pinnedLabels.size) paths.set(index, prepareCrossingPath(segments));
      // Only these craft rules render the chevron at a CSS-defined
      // width. Leave other presets (including hand-drawn tips) unchanged.
      const stroke = layout.craft && workflowCraftStrokeWidth(edge.variant, workflow.meta?.visual_preset);
      if (!stroke) return { relationIndex: index, marker: arrowheadForPath(segments, markerScaleFor(edge)) };
      const approach = markerApproach(segments);
      const marker = approach && chevronArrowhead(approach.end, approach.start, markerScaleFor(edge, stroke));
      return { relationIndex: index, marker };
    });
    for (const [index, label] of pinnedLabels) {
      label.distance = drawnPathRectClearance(paths.get(index), label.rect);
    }
    geometry.arrowheadMasks = new Set(labelArrowheadMaskPairs(labels, arrowheads));
    return geometry;
  }

  let baselineRepairGeometry;
  function measureBaselineRepairGeometry() {
    if (!baselineRepairGeometry || baselineRepairGeometry.routeCount !== pathCache.size) {
      const geometry = pathCache.size === workflow.edges.length ? routedRepairGeometry()
        : withDiagnosticRecordingSuppressed(() => compileWorkflowInternal({
          workflow: qualityResolvedWorkflow,
          sourceEvidence,
          discoverFixes: false,
          layoutFeedback,
          widthOverrides,
          baselineRouting: { pathCache, readableSideCache },
        }).repairGeometry);
      baselineRepairGeometry = { routeCount: pathCache.size, geometry };
    }
    return baselineRepairGeometry.geometry;
  }

  function hasCompleteMeasuredPlan() {
    if (nodes.size !== workflow.nodes.length || pathCache.size !== workflow.edges.length
      || !layout.colXs.every(Number.isFinite) || !scene.viewBox.every(Number.isFinite)) return false;
    for (const node of nodes.values()) {
      if (!isFinitePoint(node.x, node.y, node.width, node.height)
        || node.width <= 0 || node.height <= 0) return false;
    }
    for (const edge of workflow.edges) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) return false;
      const routed = pathCache.get(edge);
      if (!Array.isArray(routed?.points) || routed.points.length < 2
        || !routed.points.every((point) => Array.isArray(point)
          && point.length === 2 && point.every(Number.isFinite))) return false;
      if (!edge.label) continue;
      const rect = LABEL_RECT_CACHE.get(routed);
      if (!rect || !isFinitePoint(rect.x, rect.y, rect.width, rect.height, rect.lx, rect.ly)
        || rect.width <= 0 || rect.height <= 0) return false;
    }
    return true;
  }

  function measuredPlanReceipt(diagnostics, requiredFrame) {
    return {
      contract: layout.contract,
      ...(layoutFeedback.rescue && { rung: 3, mode: 'ordered-rail-rescue' }),
      viewBox: [...scene.viewBox],
      requiredViewBox: [...requiredFrame],
      columns: [...layout.colXs],
      nodes: [...nodes.values()].map((node) => ({
        id: node.id,
        lane: node.lane,
        col: node.col,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
      })),
      edges: workflow.edges.map((edge) => ({
        id: edge.id ?? null,
        from: edge.from,
        to: edge.to,
        points: pathCache.get(edge).points.map((point) => [...point]),
      })),
      labels: workflow.edges.flatMap((edge, edgeIndex) => {
        if (!edge.label || !nodes.has(edge.from) || !nodes.has(edge.to)) return [];
        const { lx: x, ly: y, width, height } = LABEL_RECT_CACHE.get(pathCache.get(edge));
        const labelEntry = { edge: edge.id ?? null, label: edge.label, x, y, width, height };
        Object.defineProperty(labelEntry, WORKFLOW_LABEL_EDGE_INDEX, { value: edgeIndex, enumerable: false });
        return [labelEntry];
      }),
      diagnostics,
    };
  }

  // Leave the footer open during track selection. Only the settled routes
  // contribute to the legend offset and intrinsic canvas in finalizeReadableViewBox.
  if (layoutFeedback.parallelTracks) layout.returnGap = layoutFeedback.parallelTracks * HARD_ROUTE_RHYTHM.interior;
  const router = createWorkflowRouter(scene, { acceptsFix });
  const {
    pathCache, readableSideCache, LABEL_RECT_CACHE, pathFor, registerRouted,
    validateReadablePinnedGeometry,
  } = router;

  const validation = createWorkflowValidation(scene, router, {
    acceptsFix, compileLabelRepair, verifiedEndpointFixes, enforceLegacyColumnCapacity, hasCompleteMeasuredPlan,
  });
  const {
    validateReadableInputsBeforeRouting, validateWorkflow, validateReadableNodeText,
    absoluteGeometrySizingDiagnostic, readableSublabelMinimum,
  } = validation;

  if (baselineRouting) {
    // Early diagnostics can precede routing. Measure the remaining routable
    // edges in isolation, preserving routes already chosen by this attempt.
    for (const [edge, sides] of baselineRouting.readableSideCache) readableSideCache.set(edge, sides);
    for (const [edge, routed] of baselineRouting.pathCache) registerRouted(edge, routed);
    const routableNode = node => node && laneIndex.has(node.lane) && isFinitePoint(node.x, node.y, node.cx, node.cy);
    for (const edge of workflow.edges) {
      if (pathCache.has(edge) || !routableNode(nodes.get(edge.from)) || !routableNode(nodes.get(edge.to))) continue;
      try {
        pathFor(edge);
      } catch (error) {
        if (!(error instanceof WorkflowLayoutFeedback) && !Array.isArray(error?.archifyDiagnostics)) throw error;
      }
    }
    return { repairGeometry: routedRepairGeometry() };
  }

  try {
    validateReadableInputsBeforeRouting();
    validateReadablePinnedGeometry();
    validateWorkflow();
    finalizeReadableViewBox();
    validateReadableNodeText();
    // A rendering failure is not a measured validation rejection.
    scene.measuredPlanReady = false;
    const captions = layoutGroupCaptions(scene, router);
    const svg = renderWorkflowSvg(scene, router, readableSublabelMinimum, captions);
    const receipt = measuredPlanReceipt([...workflowDiagnostics, ...groupCaptionAdvisories(scene, captions)], scene.requiredViewBox);
    const splitTitles = workflow.nodes.filter(node => workflowTextLines(node, 'title').length > 1).length;
    return { ok: true, svg, receipt, splitTitles, measureRepairGeometry: routedRepairGeometry };
  } catch (error) {
    if (!Array.isArray(error?.archifyDiagnostics)) throw error;
    const diagnostics = error.archifyDiagnostics.map((diagnostic) => ({ ...diagnostic }));
    // A route failure can hide the sizing side effect of a newly added pin.
    // Supplement that failure without altering acceptance, geometry or fixes.
    const sizing = !scene.measuredPlanReady && diagnostics.some(({ code }) => [
      'workflow/explicit-pin-conflict', 'workflow/route-preset-conflict', 'workflow/solver-budget-exhausted',
    ].includes(code)) ? absoluteGeometrySizingDiagnostic() : null;
    if (sizing) diagnostics.push(sizing);
    const failure = compilerFailure(layout.contract, diagnostics, sizing ? `${error.message}\n${sizing.message}` : error.message);
    if (scene.labelRepairProblems) failure.labelRepairProblems = scene.labelRepairProblems;
    if (discoverFixes && diagnostics.some(d => d.code === 'workflow/node-overlap')) failure.measuredNodes = nodes;
    failure.measureRepairGeometry = measureBaselineRepairGeometry;
    failure.expectsVisibleLegend = workflowLegendEntries.length > 0;
    if (scene.measuredPlanReady) {
      try {
        const footprint = measuredPlanFootprint();
        if (footprint.requiredViewBox.every(Number.isFinite)) {
          failure.receipt = {
            ...measuredPlanReceipt(diagnostics, footprint.requiredViewBox),
            ok: false,
          };
        }
      } catch {
        // Supplemental evidence must never replace the causal diagnostics.
      }
    }
    return failure;
  }
}

function feedbackFailure(request) {
  const message = `Workflow edge "${request.edge || `${request.from}->${request.to}`}" exhausted bounded readable-v2 layout feedback without a feasible automatic route.`;
  const diagnostics = [{
    code: 'workflow/solver-budget-exhausted',
    severity: 'error',
    message,
    subject: {
      diagramType: 'workflow',
      edge: request.edge,
      from: request.from,
      to: request.to,
    },
    evidence: {
      attemptedCandidateFamilies: request.attemptedCandidateFamilies,
      candidateCount: request.candidateCount,
    },
    supportedFixes: [],
  }];
  return compilerFailure('readable-v2', diagnostics, message);
}

const ARROW_COLLISION = 'composition/arrowhead-collision';
const ROUTE_ORDER_CODES = new Set(['composition/ambiguous-corridor', 'composition/proper-crossing', ARROW_COLLISION]);
const MAX_ROUTE_ORDER_RETRIES = 3;
const MAX_PARALLEL_TRACKS = 4;

// Automatic routes are planned in canonical order, each against those already
// placed, so an earlier edge can take the only clear corridor of a later one
// (a long cross-lane branch dropping between two same-lane neighbours). When
// two automatic edges share a corridor, cross or crowd an arrow, plan the later edge first
// and keep the retry only if it removes errors. The document stays unchanged.
function errorCount(result) {
  return result.ok ? 0 : result.diagnostics.filter((diagnostic) => diagnostic.severity !== 'warning').length;
}
// Routing cannot change column order or phase membership. Leave those
// errors in the result, but don't let them prevent automatic route retries.
function layoutErrors(result) {
  return result.diagnostics.filter(({ severity, code }) =>
    severity !== 'warning' && code !== 'workflow/main-path-backward-step' && code !== 'workflow/phase-overlap');
}
function routesResolved(result) {
  return result.ok || (Array.isArray(result.receipt?.edges) && !layoutErrors(result).length);
}
function routeOrderRetryIndex(result, layoutFeedback, workflow) {
  const conflicts = result.ok ? result.receipt.diagnostics : layoutErrors(result);
  if (!conflicts.length || !conflicts.every((diagnostic) => ROUTE_ORDER_CODES.has(diagnostic.code))) return null;
  const relationshipIndexes = ({ subject, evidence }) =>
    [subject?.index, evidence?.otherRelationship?.index].filter(Number.isInteger);
  // Standard quality can accept a merged corridor with a warning.
  // Reserve the longest bypass first, independent of diagnostic order.
  const merged = result.ok ? conflicts.filter(d => d.code === 'composition/ambiguous-corridor') : [];
  // For a short contact at a port, give the later arrival the same
  // retry it would receive in Showcase, not the longest bypass.
  if (merged.length && merged.every(d => d.evidence.overlapLengthPx >= 8)) {
    const centers = new Map(result.receipt.nodes.map(n => [n.id, n.y + n.height / 2]));
    const span = edge => Math.abs(centers.get(edge.from) - centers.get(edge.to));
    return merged.flatMap(relationshipIndexes)
      .sort((a, b) => span(workflow.edges[b]) - span(workflow.edges[a])
        || compareWorkflowEdges(workflow.edges[a], workflow.edges[b]))[0];
  }
  const tried = new Set(asArray(layoutFeedback.routeFirst));
  for (const diagnostic of conflicts) {
    const indexes = relationshipIndexes(diagnostic);
    if (indexes.length !== 2) continue;
    if (diagnostic.code === ARROW_COLLISION
      && indexes.every(index => hasAuthoredRouteAssertions(workflow.edges[index]))) continue;
    // Diagnostic indexes identify the authored array, not routing priority.
    const later = indexes.sort((a, b) => compareWorkflowEdges(workflow.edges[a], workflow.edges[b])).at(-1);
    if (!tried.has(later)) return later;
  }
  return null;
}

function canRepairAutomaticSublabels(result, { workflow, qualityProfile }) {
  if (workflow.schema_version !== 2
    || (qualityProfile || workflow.meta?.quality_profile) !== 'showcase'
    || preservesWorkflowAbsoluteGeometry(workflow)
    || result.receipt?.contract !== 'readable-v2'
    || !Array.isArray(result.receipt.nodes)) return false;
  const errors = result.diagnostics.filter(({ severity }) => severity !== 'warning');
  return errors.length > 0 && errors.every(({ code, subject, evidence }) => {
    if (code !== 'workflow/sublabel-readability') return false;
    const node = workflow.nodes.find(({ id }) => id === subject.node);
    const measured = result.receipt.nodes.find(({ id }) => id === subject.node);
    if (!node?.sublabel || Number.isFinite(node.width) || !measured) return false;
    const minimum = evidence.requiredFontPx;
    if (!Number.isFinite(minimum) || minimum > Math.min(8, evidence.maximumSlotFontPx)) return false;
    const padding = measured.width - availableNodeTextWidth(measured.width);
    const width = Math.ceil((minimumNodeTextWidth(node.sublabel, minimum) + padding) / 4) * 4;
    return width > measured.width && width <= AUTOMATIC_SUBLABEL_MAX_WIDTH_PX;
  });
}

function compileWithRouteOrderFeedback(options) {
  const { trialBudget } = options;
  let layoutFeedback = options.layoutFeedback;
  const trackProbe = {};
  const first = compileWorkflowInternal(layoutFeedback.cardGrid
    ? { ...options, layoutFeedback: { ...layoutFeedback, trackProbe } } : options);
  if (options.workflow?.schema_version !== 2 || layoutFeedback.nestStackExits || layoutFeedback.parallelTracks) return first;
  if (first.ok) {
    // A drop can leave a later route hugging it or detouring through
    // an exception lane. Give the trapped edge first pick once.
    const crowded = layoutFeedback.cardGrid
      ? routeOrderRetryIndex(first, layoutFeedback, options.workflow) ?? trackProbe.index : undefined;
    if (Number.isInteger(crowded) && !layoutFeedback.routeFirst?.length
        && (!trialBudget || trialBudget.remaining > 0)) {
      const retry = {};
      const candidate = withIsolatedDiagnosticRecording(() => compileFolded({
        ...options, layoutFeedback: { ...layoutFeedback, trackProbe: retry, routeFirst: [crowded] },
      }));
      if (retry.index === undefined && verifiedWorkflowPlan(candidate, options)
          && (first.receipt.diagnostics.some(d => d.code === 'composition/ambiguous-corridor')
            || shorterWorkflowPlan(first.receipt.edges, candidate.receipt.edges, { separateTracks: true }))
          && candidate.receipt.viewBox.every((size, i) => size <= first.receipt.viewBox[i])) return candidate;
    }
    // A valid path with six or more bends can be trapped behind two returns.
    // Do not replan ordinary scenes or disturb explicit geometry.
    if ((options.qualityProfile || options.workflow.meta?.quality_profile) !== 'showcase'
      || preservesWorkflowAbsoluteGeometry(options.workflow)) return first;
    const detours = first.receipt.edges.filter(edge => edge.points.length >= 8);
    if (!detours.length) return first;
    return withDiagnosticRecordingSuppressed(() => tryReturnFans(options, detours, first)) ?? first;
  }
  // A relative drop preset leaves endpoint positions to the renderer. When
  // ordinary routing fails, test the other ordering at most four times.
  // Keep the measured result with any independent errors still attached.
  const errors = layoutErrors(first);
  if (errors.length && errors.every(d => ROUTE_ORDER_CODES.has(d.code)
    || d.code === 'workflow/explicit-pin-conflict' || d.code === 'workflow/route-preset-conflict')
    && !preservesWorkflowAbsoluteGeometry(options.workflow)) {
    const forks = options.workflow.nodes.filter(node => {
      const outgoing = options.workflow.edges.filter(edge => edge.from === node.id);
      return outgoing.length > 1 && outgoing.some(edge => edge.route === 'drop'
        && !edge.via && edge.channelX === undefined && edge.channelY === undefined && !edge.labelAt);
    }).sort((left, right) => stableCompare(left.id, right.id)).slice(0, 4);
    for (const node of forks) {
      try {
        const candidate = compileWorkflowInternal({ ...options, discoverFixes: false,
          layoutFeedback: { ...options.layoutFeedback, reverseSourcePorts: node.id } });
        if (routesResolved(candidate)) return candidate;
      } catch (error) {
        if (!(error instanceof WorkflowLayoutFeedback)) throw error;
      }
    }
  }
  // Reordering alone cannot undo straight paths reserved before the retry.
  // Try at most two implicated return pairs with their shared slots assigned
  // together. Incomplete geometry must keep the original diagnostics.
  if (!preservesWorkflowAbsoluteGeometry(options.workflow) && errors.length
    && errors.every(d => ROUTE_ORDER_CODES.has(d.code) || d.code === 'composition/reversed-entry-overlap'
      || (d.code === 'workflow/solver-budget-exhausted' && d.subject?.from))) {
    const affected = errors.flatMap(d => [d.subject, d.evidence?.otherRelationship]).filter(Boolean);
    const candidate = tryReturnFans(options, affected);
    if (candidate) return candidate;
  }
  // One retry can separate two arrivals on the same face. Reserve the
  // remaining route-order search for the compact plan.
  const retries = (options.verifyingRepair || options.layoutFeedback?.cardProbe?.used) ? 1 : MAX_ROUTE_ORDER_RETRIES;
  let best = first;
  let current = first;
  for (let retry = 0; retry < retries && errorCount(best) > 0; retry += 1) {
    const index = routeOrderRetryIndex(current, layoutFeedback, options.workflow);
    if (index === null) break;
    layoutFeedback = {
      ...layoutFeedback,
      fanInLabelClearance: true,
      routeFirst: [...asArray(layoutFeedback.routeFirst), index],
    };
    try {
      current = compileWorkflowInternal({ ...options, layoutFeedback });
    } catch (error) {
      if (error instanceof WorkflowLayoutFeedback) break;
      throw error;
    }
    // Removing a crossing may expose several text-width errors on a wider
    // canvas. Let the existing bounded sizing loop finish that automatic plan;
    // counting errors alone would discard it before sizing could run.
    if (errorCount(current) < errorCount(best)
      || canRepairAutomaticSublabels(current, options)) best = current;
  }
  // If strict exception-outline shifts or local-drop preferences left
  // unresolved crossings or overlaps, retry once without those soft biases
  // while keeping all overlap, crossing and border-run checks enforced.
  if (errorCount(best) > 0 && options.workflow.layout?.mode === 'auto'
      && !options.layoutFeedback?.relaxExceptionOutline && !options.layoutFeedback?.relaxLaneEscape) {
    // Without an exception frame, relaxing its outline repeats the same solve.
    const hasOutline = asArray(options.workflow.lanes).some(lane => lane?.variant === 'exception');
    for (const relaxLaneEscape of hasOutline ? [false, true] : [true]) {
      if (trialBudget && trialBudget.remaining <= 0) break;
      try {
        const relaxed = withIsolatedDiagnosticRecording(() => compileWithRouteOrderFeedback({
          ...options,
          trialBudget: trialBudget && { remaining: Math.min(trialBudget.remaining, 6) },
          layoutFeedback: { ...options.layoutFeedback, relaxExceptionOutline: true, relaxLaneEscape },
        }));
        if (errorCount(relaxed) < errorCount(best)) best = relaxed;
        if (errorCount(best) === 0) break;
      } catch (error) {
        if (!(error instanceof WorkflowLayoutFeedback) && !(error instanceof TrialLimit)) throw error;
      }
    }
  }
  return best;
}

function tryReturnFans(options, affected, original) {
  const widthOverrides = options.widthOverrides ?? options.layoutFeedback?.cardProbe?.widths;
  for (const fan of returnFans(options.workflow, affected)) {
    try {
      const sizing = sizeReturnFan({ workflow: options.workflow, widthOverrides }, fan);
      const route = routeFirst => compileWorkflowInternal({
        ...options, ...sizing, discoverFixes: false,
        layoutFeedback: { ...options.layoutFeedback, returnFan: fan, routeFirst },
      });
      const candidate = route(fan.order);
      if (original) {
        if (candidate.ok && shorterWorkflowPlan(original.receipt.edges, candidate.receipt.edges)) return candidate;
        continue;
      }
      if (routesResolved(candidate) || canRepairAutomaticSublabels(candidate, options)) return candidate;
      const branch = blockedReturnBranch(options.workflow, fan, candidate.diagnostics);
      if (branch !== undefined) {
        const retry = route([...fan.order, branch]);
        if (routesResolved(retry) || canRepairAutomaticSublabels(retry, options)) return retry;
      }
    } catch (error) {
      if (!(error instanceof WorkflowLayoutFeedback)) throw error;
    }
  }
}

function compileWithLayoutFeedback(options) {
  let layoutFeedback = { ...options.layoutFeedback };
  for (let attempt = 0; attempt <= MAX_READABLE_LAYOUT_FEEDBACK_ROUNDS; attempt += 1) {
    try {
      return compileWithRouteOrderFeedback({ ...options, layoutFeedback });
    } catch (error) {
      if (!(error instanceof WorkflowLayoutFeedback)) throw error;
      const request = error.request;
      let nextFeedback = null;
      if (request.kind === 'rank-gap-minimum'
        && Number.isInteger(request.fromCol)
        && Number.isInteger(request.toCol)
        && Number.isFinite(request.minimum)) {
        const key = `${request.fromCol}:${request.toCol}`;
        const current = layoutFeedback.rankGapMinimums?.[key] ?? -Infinity;
        if (request.minimum > current + 0.0001) {
          nextFeedback = {
            ...layoutFeedback,
            rankGapMinimums: {
              ...(layoutFeedback.rankGapMinimums || {}),
              [key]: request.minimum,
            },
            rankGapContributors: {
              ...(layoutFeedback.rankGapContributors || {}),
              [key]: [
                `rank ${request.fromCol}→${request.toCol} route clearance`,
                `edge ${request.edge || `${request.from}->${request.to}`} route`,
              ],
            },
          };
        }
      } else if (request.kind === 'lane-gap-minimum'
        && Number.isFinite(request.minimum)
        && request.minimum > (layoutFeedback.laneGapMin ?? -Infinity) + 0.0001) {
        nextFeedback = {
          ...layoutFeedback,
          laneGapMin: request.minimum,
          laneGapContributors: [
            `edge ${request.edge || `${request.from}->${request.to}`} lane-gap route clearance`,
          ],
        };
      }
      if (!nextFeedback || attempt === MAX_READABLE_LAYOUT_FEEDBACK_ROUNDS) {
        return feedbackFailure(request);
      }
      layoutFeedback = nextFeedback;
    }
  }
  throw new Error('unreachable readable-v2 layout feedback state');
}

function acceptInwardGapOrRestore(result, options) {
  // An inward gap skips lane-title clearance. Keep that narrow plan only when
  // its compile passes. One retry puts the clearance back and is used only
  // when the restored document passes, so a label or a neighboring route that
  // needed the old columns gets them back.
  if (result.ok || !documentExemptsInwardGap(options.workflow, options.layoutFeedback)) return result;
  const restored = compileWithAutomaticSizing({
    ...options,
    layoutFeedback: { ...options.layoutFeedback, keepLaneTitleShift: true },
  });
  return restored.ok ? restored : result;
}

// For adjacent outcomes, look for an exit to the left one both inside and
// below the right one's incoming span. The lower exit can pass through the
// next column gap and return underneath. Indexes survive text-sizing clones.
function stackExitPassage(workflow, chain) {
  const stages = new Map(chain.nodes.map((node, i) => [node.id, i]));
  const row = workflow.nodes.filter(node => !stages.has(node.id)).sort((a, b) => a.col - b.col);
  if (chain.nodes[0].lane !== workflow.lanes[0].id || row.some(node => node.lane !== row[0].lane)) return;
  const arrivals = new Map(row.map(node => [node.id, []]));
  workflow.edges.forEach((edge, index) => arrivals.get(edge.to)?.push(index));
  const stage = index => stages.get(workflow.edges[index].from);
  for (const group of arrivals.values()) group.sort((a, b) => stage(b) - stage(a));
  for (let i = 1; i < row.length - 1; i++) {
    const [lower, ...earlier] = arrivals.get(row[i - 1].id);
    const fan = arrivals.get(row[i].id);
    if (!earlier.length || fan.length < 2 || stage(lower) <= stage(fan[0])) continue;
    const outer = earlier.filter(index => stage(index) > stage(fan.at(-1)) && stage(index) < stage(fan[0]));
    if (outer.length) return { lower, fan, outer, turn: row[i].id, next: row[i + 1].id };
  }
}

function verifiedWorkflowPlan(result, { verifyRenderedSvg }) {
  return result.ok && !result.receipt.diagnostics.length
    && (!verifyRenderedSvg || verifyRenderedSvg(result.svg, { complete: true }));
}

function compileFolded(options) {
  try { return compileWorkflowInternal(options); } catch (error) {
    if (error instanceof WorkflowLayoutFeedback) return feedbackFailure(error.request);
    throw error;
  }
}

function exceedsReaderWidth({ code, evidence }) {
  return code === 'workflow/sublabel-readability' && evidence.canvasWidthPx > evidence.maximumCanvasWidthPx;
}

// Standalone callers have no plan chooser. Alternating bands can reverse
// a forward path even when an exit is the only card in another lane.
function foldWideRun(result, options) {
  const { workflow } = options;
  if (options.twoDimensional || options.nativeOnly || workflow.groups?.length || workflow.meta?.viewBox
      || (result.ok ? result.receipt.viewBox[0] <= SUBLABEL_CANVAS_LIMIT : !result.diagnostics.every(exceedsReaderWidth))
      || !workflow.edges?.length || !canFoldWorkflow(workflow) || workflow.edges.some(edge => edge.from === edge.to)) return;
  function tryGrid(grid) {
    const folded = compileFolded({
      ...options, discoverFixes: false, twoDimensional: true,
      layoutFeedback: { grid, balanceMargins: true, exitColumns: grid === 'bands' ? alignedExitColumns(workflow) : undefined },
    });
    if (folded.ok && folded.receipt.viewBox[0] <= SUBLABEL_CANVAS_LIMIT
        && !workflowOrderFailure(orderMetrics(folded.svg, workflow, folded.receipt))
        && verifiedWorkflowPlan(folded, options)) return folded;
  }
  if (workflow.phases?.length) return tryGrid('phases');
  const spine = workflow.lanes.length > 1 && workflow.mainPath?.length > 1;
  if (spine && workflow.mainPath.length === workflow.nodes.length) return tryGrid('columns');
  const bands = tryGrid('bands');
  if (bands || !spine || workflow.lanes.length > 5) return bands;
  return tryGrid('columns');
}

// A clear return for one branch is useful only if neither handoff has
// to go around the other. Allow a single track above the source card.
function localHandoffs({ nodes, edges }, handoffs) {
  if (!handoffs) return true;
  const cards = new Map(nodes.map(node => [node.id, node]));
  return edges.every(({ from, to, points }) => {
    if (!handoffs.get(from)?.includes(to)) return true;
    const a = cards.get(from), b = cards.get(to);
    return points.every(([x, y]) => x >= Math.min(a.x, b.x) && x <= Math.max(a.x + a.width, b.x + b.width)
      && y >= a.y - HARD_ROUTE_RHYTHM.interior && y <= b.y + b.height);
  });
}

function compileWorkflowWithFeedback(options) {
  // Give the regular grid an independent routing budget. Only a fully
  // checked, warning-free plan can replace compact measurements.
  if (options.workflow?.layout?.mode !== 'auto') return compileRanked(options);
  const grid = withIsolatedDiagnosticRecording(() => {
    try {
      const trial = {
        ...options, discoverFixes: false, twoDimensional: true,
        trialBudget: options.trialBudget && { ...options.trialBudget },
        layoutFeedback: { ...options.layoutFeedback, cardGrid: true },
      };
      // A forward join can occupy a shortcut or shared recovery's only
      // corridor. Keep the ordinary grid available until verification.
      const joinProbe = {};
      const probeBudget = trial.trialBudget && { ...trial.trialBudget };
      let result;
      try {
        result = compileRanked({
          ...trial, trialBudget: probeBudget, layoutFeedback: { ...trial.layoutFeedback, joinProbe },
        });
      } catch (error) {
        if (!(error instanceof TrialLimit) || !joinProbe.used) throw error;
      }
      if (joinProbe.used) {
        if (result && verifiedWorkflowPlan(result, options) && localHandoffs(result.receipt, joinProbe.handoffs)) {
          return foldWideRun(result, options) ?? result;
        }
        result = compileRanked(trial);
      } else if (probeBudget) {
        // Without a special placement this was the ordinary grid.
        trial.trialBudget.remaining = probeBudget.remaining;
      }
      const folded = foldWideRun(result, options);
      if (folded) return folded;
      if (verifiedWorkflowPlan(result, options)) return result;
      // Standard quality can accept a merged corridor or crossing with a warning.
      // Give the original columns one pass, without another feedback loop.
      if (options.workflow.mainPath?.length && !options.workflow.phases?.length
          && result.receipt.diagnostics.some(d => ['composition/ambiguous-corridor', 'composition/proper-crossing'].includes(d.code))) {
        if (!options.layoutFeedback?.reverseReadyTies) {
          try {
            const alternate = compileRanked({
              ...trial,
              trialBudget: options.trialBudget && { ...options.trialBudget },
              layoutFeedback: { ...trial.layoutFeedback, reverseReadyTies: true },
            });
            if (verifiedWorkflowPlan(alternate, options)) return foldWideRun(alternate, options) ?? alternate;
          } catch (error) {
            if (!(error instanceof TrialLimit)) throw error;
          }
        }
        if (options.layoutFeedback?.alignExceptions !== false
            && options.workflow.lanes?.some(lane => lane.variant === 'exception')) {
          const alternate = compileFolded({
            ...trial, layoutFeedback: { ...trial.layoutFeedback, alignExceptions: false },
          });
          if (verifiedWorkflowPlan(alternate, options)) return alternate;
        }
      }
    } catch (error) {
      if (!(error instanceof TrialLimit)) throw error;
    }
  });
  return grid ?? compileRanked(options);
}

// A label can push an exterior shaft far beyond an otherwise compact
// drawing. Replan the tracks first, then free the margin and lift expensive
// inline labels into channels only if the measured result exceeds the budget.
function tryColumnTracks(original, options) {
  const { workflow, qualityProfile } = options;
  if (workflow?.schema_version !== 2 || workflow.layout?.mode === 'auto'
      || (qualityProfile || workflow.meta?.quality_profile) !== 'showcase'
      || !original.receipt?.nodes || preservesWorkflowAbsoluteGeometry(workflow)) return;
  const widthOf = result => result.receipt?.requiredViewBox?.[0] ?? result.receipt?.viewBox?.[0] ?? Infinity;
  const heightOf = result => result.receipt?.requiredViewBox?.[1] ?? result.receipt?.viewBox?.[1] ?? Infinity;
  const tooWide = result => widthOf(result) > SUBLABEL_CANVAS_LIMIT;
  if (original.ok ? !tooWide(original) : !original.diagnostics.every(d =>
    ROUTE_ORDER_CODES.has(d.code) || exceedsReaderWidth(d))) return;

  const isBetter = (candidate, best) => {
    if (!best) return true;
    const candidateWide = tooWide(candidate);
    const bestWide = tooWide(best);
    if (candidateWide !== bestWide) return !candidateWide;
    const candidateWidth = widthOf(candidate);
    const bestWidth = widthOf(best);
    if (candidateWidth !== bestWidth) return candidateWidth < bestWidth;
    return heightOf(candidate) < heightOf(best);
  };
  const meetsFallbackReadability = candidate => {
    if (!tooWide(candidate) || options.verifyRenderedSvg) return true;
    const viewBoxWidth = candidate.receipt.viewBox?.[0];
    if (!Number.isFinite(viewBoxWidth)) return false;
    if (candidate.receipt.labels?.length || workflow.nodes.some(node => node.sublabel)) return false;
    const labelFonts = [...candidate.svg.matchAll(/data-node-label=""[^>]*\bfont-size="([\d.]+)"/g)]
      .map(match => Number.parseFloat(match[1]));
    const minNodeFont = labelFonts.length ? Math.min(...labelFonts) : 11;
    return projectedNodeTextPx(minNodeFont, viewBoxWidth) >= MIN_PROJECTED_NODE_TEXT_PX;
  };

  let best;
  const consider = candidate => {
    if (!candidate.ok || (original.ok && tooWide(candidate)) || !isBetter(candidate, best)) return;
    if (!meetsFallbackReadability(candidate) || !verifiedWorkflowPlan(candidate, options)) return;
    best = candidate;
  };

  const retry = feedback => withIsolatedDiagnosticRecording(() => compileWithAutomaticSizing({
    ...options, discoverFixes: false,
    layoutFeedback: { ...options.layoutFeedback, parallelTracks: MAX_PARALLEL_TRACKS, fanInLabelClearance: true, ...feedback },
  }));
  const first = retry({ cardProbe: {} });
  consider(first);
  if (tooWide(first) || (!first.ok && tooWide(original))) {
    consider(retry({ balanceMargins: true, compactLabels: true }));
  }
  return best;
}

function compileRanked(options) {
  const diagnostics = [];
  const original = withIsolatedDiagnosticRecording(() =>
    compileWithOptionalProbe(options, 'cardProbe', compileWithBypassFeedback), { diagnostics });
  const open = withDiagnosticRecordingSuppressed(() => tryLaneEntries(original, options));
  if (open) return open;
  const tracks = tryColumnTracks(original, options);
  if (tracks) return tracks;
  const input = options.workflow;
  // A return spanning several ranks can lose its only corridor to a
  // shorter branch. Give that return first pick before folding the lanes.
  if (!original.ok && input?.layout?.mode === 'auto' && input.phases?.length) {
    const conflict = layoutErrors(original).find(d => d.code === 'composition/ambiguous-corridor');
    const index = [conflict?.subject?.index, conflict?.evidence?.otherRelationship?.index]
      .find(i => Number.isInteger(i) && input.edges[i]?.role === 'return');
    if (index !== undefined) {
      const retry = withDiagnosticRecordingSuppressed(() => compileWithBypassFeedback({
        ...options, layoutFeedback: { ...options.layoutFeedback, routeFirst: [index] },
      }));
      if (retry.ok) return retry;
    }
  }
  if (!original.ok && input?.layout?.mode === 'auto' && input.mainPath?.length && !input.phases?.length
      && !options.layoutFeedback?.reverseReadyTies
      && layoutErrors(original).some(d => ROUTE_ORDER_CODES.has(d.code))) {
    const retry = withDiagnosticRecordingSuppressed(() => compileWithOptionalProbe({
      ...options, discoverFixes: false,
      layoutFeedback: { ...options.layoutFeedback, reverseReadyTies: true },
    }, 'cardProbe', compileWithBypassFeedback));
    if (retry.ok) return retry;
  }
  const automatic = !original.ok && !options.twoDimensional && !options.nativeOnly
    && input?.edges?.length && canFoldWorkflow(input);
  if (automatic
      && (options.qualityProfile || input.meta?.quality_profile) === 'showcase'
      && layoutErrors(original).some(d => d.code === 'workflow/solver-budget-exhausted')) {
    return compileWorkflowInternal({
      ...options, discoverFixes: false, layoutFeedback: { rescue: true },
    });
  }
  if (automatic
      && !input.groups?.length && !input.phases?.length
      && input.edges.every(e => e.from !== e.to)
      && layoutErrors(original).some(d => ['workflow/solver-budget-exhausted', 'composition/ambiguous-corridor'].includes(d.code))) {
    const resolved = withDiagnosticRecordingSuppressed(() => compileWorkflowInternal({
      ...options, discoverFixes: false, layoutFeedback: { channels: true },
    }));
    if (resolved.ok) return resolved;
  }
  for (const diagnostic of diagnostics) recordDiagnostic(diagnostic);
  return original;
}

// A heading can force both directions around the first column. Try one
// more plan after ordinary feedback, reusing the measured card widths.
function tryLaneEntries(original, options) {
  const { workflow, qualityProfile } = options;
  if (original.receipt?.contract !== 'readable-v2'
    || (qualityProfile || workflow.meta?.quality_profile) !== 'showcase') return;
  if (!original.ok) {
    const errors = layoutErrors(original);
    if (!errors.length || errors.some(({ code }) =>
      !ROUTE_ORDER_CODES.has(code) && code !== 'workflow/solver-budget-exhausted')) return;
  }
  if (preservesWorkflowAbsoluteGeometry(workflow) || workflow.edges.some(edge =>
    hasAuthoredRouteAssertions(edge) || hasAuthoredLabelPlacement(edge) || edge.bias !== undefined)) return;
  const measured = original.ok ? original.receipt : null;
  const entryLanes = blockedLaneEntries(workflow, measured);
  if (!entryLanes.size) return;
  let candidate;
  try {
    candidate = compileWorkflowInternal({
      ...options, discoverFixes: false,
      widthOverrides: measured && new Map(measured.nodes.map(node => [node.id, node.width])),
      layoutFeedback: { ...options.layoutFeedback, entryLanes, balanceMargins: true },
    });
  } catch (error) {
    if (error instanceof WorkflowLayoutFeedback) return;
    throw error;
  }
  if (!candidate.ok) return;
  if (!measured) return candidate;
  const [width, height] = measured.viewBox;
  if (candidate.receipt.viewBox[0] > width * 1.1 || candidate.receipt.viewBox[1] > height
    || !shorterWorkflowPlan(measured.edges, candidate.receipt.edges, { straighten: true })
    || !preservesRepairGeometry(candidate.measureRepairGeometry(), original.measureRepairGeometry)) return;
  return candidate;
}

function compileWithBypassFeedback(options) {
  // Exhaust ordinary routing feedback before restoring the original tracks
  // and rightward recovery for all bottom bypasses.
  return compileWithOptionalProbe(options, 'bottomBypassProbe', compileWithPortFeedback);
}

function compileWithPortFeedback(options) {
  return compileWithOptionalProbe(options, 'portProbe', compileWithStackExitFeedback);
}

// A locally clear port or bypass can crowd a later route. Replay once without
// the probe only if it affected the search and the complete plan failed.
function compileWithOptionalProbe(options, key, compile) {
  const probe = { used: false };
  const diagnostics = [];
  const first = withIsolatedDiagnosticRecording(() => compile({
    ...options, layoutFeedback: { ...options.layoutFeedback, [key]: probe },
  }), { diagnostics });
  if (!first.ok && probe.used && !options.verifyingRepair && !options.layoutFeedback?.cardProbe?.used && layoutErrors(first).length) {
    if (key === 'cardProbe' && !probe.labelOffset) return compile(options);
    const fallback = withDiagnosticRecordingSuppressed(() => compile({
      ...options, discoverFixes: false,
    }));
    if (routesResolved(fallback)) return fallback;
  }
  for (const diagnostic of diagnostics) recordDiagnostic(diagnostic);
  return first;
}

function compileWithStackExitFeedback(options) {
  const first = compileWithAutomaticSizing(options);
  const { workflow } = options;
  if (first.ok || workflow?.schema_version !== 2) return first;
  const errors = layoutErrors(first);
  if (!errors.length) return first;
  // Free the left bypass margin first. A Craft layout can also use the
  // minimum lane inset on both sides. Recheck routes and text together.
  if (errors.every(exceedsReaderWidth) && !preservesWorkflowAbsoluteGeometry(workflow)) {
    const excess = Math.max(...errors.map(({ evidence }) => evidence.canvasWidthPx - evidence.maximumCanvasWidthPx));
    const margin = options.layoutFeedback?.balanceMargins ? 0 : SPARE_LANE_MARGIN;
    const feedback = { ...options.layoutFeedback, balanceMargins: true };
    if (excess > margin) {
      if (excess > margin + SPARE_LANE_PADDING || feedback.tightMargins
        || !usesWorkflowCraft(workflow, options.qualityProfile || workflow.meta?.quality_profile)) return first;
      feedback.tightMargins = true;
    }
    const balanced = withDiagnosticRecordingSuppressed(() => compileWithAutomaticSizing({
      ...options, discoverFixes: false, layoutFeedback: feedback,
    }));
    return balanced.ok ? balanced : first;
  }
  if (errors.some(d => !ROUTE_ORDER_CODES.has(d.code))) return first;
  const chain = singleColumnChain(workflow);
  if (!chain || chain.exits.length < 2
    || workflow.edges.some(edge => hasAuthoredRouteAssertions(edge)
      || edge.labelAt !== undefined || edge.labelSegment !== undefined || edge.bias !== undefined)) return first;

  // Short exits can crowd out other arrowheads. Retry in canonical order
  // for those collisions, or nest the exits to separate crossing routes.
  const retry = errors.some(d => d.code === ARROW_COLLISION)
    ? { canonicalStackExits: true } : { nestStackExits: true };
  const attempt = feedback => withDiagnosticRecordingSuppressed(() => compileWithAutomaticSizing({
    ...options, discoverFixes: false, layoutFeedback: { ...options.layoutFeedback, ...retry, ...feedback },
  }));
  const candidate = attempt();
  if (routesResolved(candidate)) return candidate;
  const passage = retry.nestStackExits && stackExitPassage(workflow, chain);
  if (!passage) return first;
  // A direct run leaves room for the horizontal label above each track
  // (10px baseline offset + 10px ascent) and an endpoint's worth of clearance.
  const laneGapMin = (passage.fan.length + 1) * HARD_ROUTE_RHYTHM.direct + HARD_ROUTE_RHYTHM.endpoint;
  const alternate = attempt({ passage, laneGapMin });
  return routesResolved(alternate) ? alternate : first;
}

function compileWithAutomaticSizing(options) {
  const { workflow, qualityProfile } = options;
  let result = compileWithLayoutFeedback(options);
  // Keep successful output and authored geometry exactly as before.
  if (result.ok || workflow?.schema_version !== 2
    || (qualityProfile || workflow.meta?.quality_profile) !== 'showcase'
    || preservesWorkflowAbsoluteGeometry(workflow)) return acceptInwardGapOrRestore(result, options);

  let repairWorkflow;
  const widthOverrides = new Map();
  let minimumTick = 60;
  // Each of the 6.1..8.0 minimum-font ticks can trigger at most one batch.
  // Widths are fixed throughout a route/rank solver epoch; every new epoch
  // starts with empty geometry feedback and measures its own final canvas.
  // Only a complete measured receipt carries nodes; early diagnostic-only
  // failures must never start sizing feedback.
  while (!result.ok && result.receipt?.contract === 'readable-v2'
    && Array.isArray(result.receipt.nodes)) {
    const errors = result.diagnostics.filter(({ severity }) => severity !== 'warning');
    if (!errors.length || errors.some(({ code }) => code !== 'workflow/sublabel-readability')) break;
    const minimum = Math.max(...errors.map(({ evidence }) => evidence.requiredFontPx));
    const maximum = Math.min(...errors.map(({ evidence }) => evidence.maximumSlotFontPx));
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum > maximum) break;
    const tick = Math.round(minimum * 10);
    if (tick <= minimumTick || tick > 80) break;
    minimumTick = tick;

    const measuredWidths = new Map(result.receipt.nodes.map(({ id, width }) => [id, width]));
    let changed = false;
    for (const node of workflow.nodes) {
      if (Number.isFinite(node.width) || !node.sublabel) continue;
      const currentWidth = measuredWidths.get(node.id);
      const needed = minimumNodeTextWidth(node.sublabel, minimum);
      if (needed <= availableNodeTextWidth(currentWidth)) continue;
      const padding = currentWidth - availableNodeTextWidth(currentWidth);
      const width = Math.min(AUTOMATIC_SUBLABEL_MAX_WIDTH_PX, Math.ceil((needed + padding) / 4) * 4);
      if (width <= currentWidth) continue;
      widthOverrides.set(node.id, width);
      changed = true;
    }
    if (!changed) break;
    repairWorkflow ||= cloneWorkflowForRepair(workflow);
    result = compileWithLayoutFeedback({ ...options, workflow: repairWorkflow, widthOverrides });
  }
  return acceptInwardGapOrRestore(result, options);
}

function verifiesWorkflowRepair(candidate, result, options) {
  const verified = withDiagnosticRecordingSuppressed(() => compileWorkflowWithFeedback({
    ...options, workflow: candidate, discoverFixes: false, verifyingRepair: true,
  }));
  const geometry = verifiedCandidateGeometry(verified, options.verifyRenderedSvg &&
    (svg => options.verifyRenderedSvg(svg, { complete: true, diagram: candidate })));
  return preservesRepairGeometry(geometry, result.measureRepairGeometry);
}

function addVerifiedCrossingRepair(result, options) {
  const { workflow } = options;
  if (result.ok || workflow?.schema_version !== 2
    || preservesWorkflowAbsoluteGeometry(workflow)) return result;
  const errors = result.diagnostics.filter(({ severity }) => severity !== 'warning');
  if (!errors.length || errors.some(({ code }) => code !== 'composition/proper-crossing')) return result;
  const diagnostic = errors[0];
  const indexes = [diagnostic.subject?.index, diagnostic.evidence?.otherRelationship?.index];
  if (!indexes.every(index => Number.isInteger(index) && workflow.edges[index])) return result;
  const groups = indexes.map(index => ['fromSide', 'toSide', 'route']
    .filter(field => workflow.edges[index][field] && workflow.edges[index][field] !== 'auto')
    .map(field => ({ index, field })));
  // Try each complete set of optional side/preset constraints, then the pair.
  // At most three full compiler probes; do not search every field combination.
  const seen = new Set();
  for (const removals of [...groups, groups.flat()]) {
    const key = JSON.stringify(removals);
    if (!removals.length || seen.has(key)) continue;
    seen.add(key);
    const candidate = cloneWorkflowForRepair(workflow);
    for (const { index, field } of removals) delete candidate.edges[index][field];
    if (!verifiesWorkflowRepair(candidate, result, options)) continue;
    const changes = removals.map(({ index, field }) => ({ op: 'remove', path: `/edges/${index}/${field}` }));
    const fix = `if these endpoint sides and route presets are optional, remove ${changes.map(({ path }) => path).join(', ')} together; this complete workflow passes compilation with those edits (browser verification still required)`;
    diagnostic.evidence = {
      ...diagnostic.evidence,
      verifiedRepair: { scope: 'complete-workflow-compile', changes },
    };
    diagnostic.supportedFixes = [fix, ...diagnostic.supportedFixes];
    return result;
  }
  return result;
}

function addVerifiedPlacementRepair(result, options) {
  const { workflow, qualityProfile } = options;
  if (result.ok || workflow?.schema_version !== 2
    || (qualityProfile || workflow.meta?.quality_profile) !== 'showcase'
    || preservesWorkflowAbsoluteGeometry(workflow)) return result;
  const errors = result.diagnostics.filter(({ severity }) => severity !== 'warning');
  if (!errors.length || errors.some(({ evidence }) => evidence?.verifiedRepair)) return result;
  // Node overlaps stop validation before the routing pass, so they are
  // reported separately from route conflicts.
  const routeConflict = errors.every(({ code }) => ROUTE_ORDER_CODES.has(code));
  const nodeOverlap = errors.every(({ code }) => code === 'workflow/node-overlap');
  if (!routeConflict && !nodeOverlap) return result;
  if (options.verifyRenderedSvg) {
    const candidates = nodeOverlap
      ? proposeNodeOverlapRepairs(workflow, errors, result.measuredNodes)
      : proposeStackExitRepairs(workflow, errors);
    let triedStackRepair = false;
    for (const proposal of candidates) {
      if (!proposal?.changes.length) continue;
      if (routeConflict) triedStackRepair = true;
      if (!verifiesWorkflowRepair(proposal.proposed, result, options)) continue;
      if (nodeOverlap) {
        addVerifiedSceneRepair(workflow, errors, {
          kind: 'optional-node-placement', changes: proposal.changes,
          condition: proposal.condition ?? 'If the authored row offsets are flexible, ',
        });
      } else {
        errors[0].evidence.verifiedRepair = {
          scope: 'complete-workflow-compile', kind: proposal.kind, changes: proposal.changes,
        };
        errors[0].supportedFixes.unshift(`${proposal.instruction} All branches are preserved. Rerun finalize and review the result.`);
      }
      return result;
    }
    // A failed stack search must not fall back to repositioning the entire workflow.
    if (triedStackRepair) return result;
  }
  const proposals = [
    proposeWorkflowPlacement,
    rankedWorkflowPlacement,
    input => rankedWorkflowPlacement(input, { resetMovedOffsets: true }),
  ];
  for (const propose of proposals) {
    const proposal = propose(workflow);
    if (!proposal.eligible || !proposal.changes.length || (nodeOverlap && proposal.rails?.left)) continue;
    if (!verifiesWorkflowRepair(proposal.proposed, result, options)) continue;
    const diagnostic = errors[0];
    diagnostic.evidence = {
      ...diagnostic.evidence,
      verifiedRepair: {
        scope: 'complete-workflow-compile', kind: 'optional-node-placement',
        changes: proposal.changes,
      },
    };
    diagnostic.supportedFixes = [
      'if node columns and row offsets are flexible, apply the complete optional-node-placement changes in evidence.verifiedRepair together; this workflow then passes compilation with every node, relationship, lane, condition and mainPath preserved (browser verification and visual review still required)',
      ...diagnostic.supportedFixes,
    ];
    break;
  }
  return result;
}

const WORKFLOW_NODE_OVERFLOW_CODES = new Set([
  'workflow/node-label-overflow', 'workflow/node-sublabel-overflow', 'workflow/node-tag-overflow',
]);

function sublabelFitsFontBudget({ code, evidence }) {
  return code === 'workflow/sublabel-readability' && evidence.requiredFontPx <= evidence.maximumSlotFontPx;
}

function requiredWorkflowNodeWidth(error) {
  const { code, evidence } = error;
  if (code === 'layout/brand-top-rail') return evidence.minimumWidthPx;
  if (WORKFLOW_NODE_OVERFLOW_CODES.has(code)) return evidence.requiredWidthPx;
  if (sublabelFitsFontBudget(error)) {
    return Math.ceil(evidence.requiredTextWidthPx + (evidence.widthPx - evidence.availableTextWidthPx));
  }
}

function addVerifiedWorkflowPresentationRepair(result, options) {
  const { workflow, qualityProfile, verifyRenderedSvg } = options;
  if (result.ok || !verifyRenderedSvg || !workflow || typeof workflow !== 'object') return;
  const errors = result.diagnostics.filter(({ severity }) => severity === 'error');
  if (!errors.length || errors.some(({ evidence }) => evidence?.verifiedRepair)) return;

  const showcase = (qualityProfile || workflow.meta?.quality_profile) === 'showcase';
  let remainingProbes = 6;
  function verifyCompleteFix(changes) {
    if (remainingProbes === 0) return false;
    remainingProbes -= 1;
    // Structured repairs must verify the authored patch independently of the
    // weaker prose probes cached by acceptsFix.
    return withDiagnosticRecordingSuppressed(() => {
      const candidate = cloneWorkflowForRepair(workflow);
      applyRepairChanges(candidate, changes);
      try {
        validateEngineeringProfile('workflow', candidate);
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
        return false;
      }
      const verified = compileWorkflowWithFeedback({ ...options, workflow: candidate, discoverFixes: false });
      const geometry = verifiedCandidateGeometry(verified, svg =>
        (!result.expectsVisibleLegend || svg.includes(' data-legend=""'))
        && verifyRenderedSvg(svg, { ...(showcase && { complete: true }), diagram: candidate }));
      return preservesRepairGeometry(geometry, result.measureRepairGeometry);
    });
  }

  function offer(kind, changes, condition) {
    if (!verifyCompleteFix(changes)) return false;
    addVerifiedSceneRepair(workflow, result.diagnostics, { kind, changes, condition, affected: errors });
    return true;
  }

  const isUnknownReference = ({ code }) => code === 'workflow/unknown-edge-endpoint' || code === 'workflow/unknown-endpoint';
  const referenceErrors = workflow.schema_version === 2 ? errors.filter(isUnknownReference) : [];
  if (new Set(referenceErrors.map(({ evidence }) => evidence.unknownNodeId)).size > 1) {
    addReferenceBundles(workflow, 'nodes', result.diagnostics, {
      role: 'node', verifiedField: 'verifiedNodeId', verifyReference: verifyCompleteFix,
      reference: diagnostic => isUnknownReference(diagnostic) && { id: diagnostic.evidence.unknownNodeId },
    });
    if (errors.some(({ evidence }) => evidence.verifiedRepair)) return;
  }

  const [error] = errors;
  if (errors.length === 1 && error.supportedFixes.length
    && ['workflow/duplicate-lane-id', 'workflow/duplicate-node-id'].includes(error.code)) {
    const { path } = error.subject;
    const [, collection, index] = path.split('/');
    const value = unusedWorkflowId(workflow, collection, workflow[collection][index].id);
    const changes = [{ op: 'replace', path, value }];
    if (offer('source-confirmed-duplicate-id-rename', changes, 'If the first declaration should keep the ID and its references, ')) {
      error.supportedFixes.length = 1;
    }
    return;
  }
  if (errors.length === 1 && error.code === 'workflow/viewbox-capacity' && Array.isArray(workflow.meta?.viewBox)) {
    const value = workflow.meta.viewBox.map((dim, index) => Math.max(dim, error.evidence.requiredViewBox[index]));
    if (!offer('optional-viewbox-size', [{ op: 'replace', path: '/meta/viewBox', value }], 'If the canvas can grow, ')) {
      offer('optional-viewbox-removal', [{ op: 'remove', path: '/meta/viewBox' }], 'If the canvas dimensions can change, ');
    }
    return;
  }

  const nodeList = asArray(workflow.nodes);
  const nodeIds = nodeList.map(node => node?.id);
  const duplicateNodes = new Set(nodeIds).size !== nodeIds.length;
  const brandOnly = errors.length <= 4 && errors.every(({ code }) => code === 'layout/brand-top-rail');
  const withinTextSceneLimit = nodeList.length <= 32 && asArray(workflow.edges).length <= 48;
  const nodeIndexes = errors.map(({ subject }) => {
    const match = /^\/nodes\/(0|[1-9]\d*)\/(?:width|label|sublabel|tag)$/u.exec(subject?.path);
    return match ? Number(match[1]) : -1;
  });
  if (!duplicateNodes && (brandOnly || withinTextSceneLimit) && nodeIndexes.every(index => nodeList[index])) {
    const requiredWidths = errors.map(requiredWorkflowNodeWidth);
    if (errors.length <= 8 && requiredWidths.every(Number.isFinite)) {
      const widths = new Map();
      for (const [offset, index] of nodeIndexes.entries()) {
        widths.set(index, Math.max(widths.get(index) ?? 0, requiredWidths[offset]));
      }
      const changes = [...widths].sort(([a], [b]) => a - b).map(([index, value]) => ({
        op: Object.hasOwn(nodeList[index], 'width') ? 'replace' : 'add', path: `/nodes/${index}/width`, value,
      }));
      if (offer('optional-node-width', changes, 'If the authored node widths are flexible, ')) return;
    }
    if (!withinTextSceneLimit) return;
    if (errors.every(({ code }) => code === 'workflow/node-label-overflow')) {
      addCardBackedLabelRepair(workflow, 'nodes', errors, {
        role: 'node', fits: () => true, verifyReference: verifyCompleteFix,
      });
    } else if (errors.every(error => error.code === 'workflow/node-sublabel-overflow' || sublabelFitsFontBudget(error))) {
      addCardBackedSublabelRepair(workflow, 'nodes', result.diagnostics, {
        role: 'node', verifyReference: verifyCompleteFix, affected: errors,
      });
    }
    return;
  }

  if (errors.length !== 1 || error.code !== 'workflow/route-preset-conflict') return;
  const { subject: { path }, evidence: { invariant, points } } = error;
  const edge = workflow.edges[Number(path.split('/')[2])];
  if (invariant === 'edge-label node clearance' && effectiveCaption(edge)
    && ['labelAt', 'labelDx', 'labelDy', 'labelSegment'].every(field => edge[field] === undefined)) {
    for (let value = 0; value < Math.min(points.length - 1, 3); value += 1) {
      const changes = [{ op: 'add', path: path.replace(/\/route$/u, '/labelSegment'), value }];
      if (offer('optional-label-segment', changes, 'If the connection label segment is flexible, ')) return;
    }
  }
  if (Object.hasOwn(edge, 'route')) {
    offer('optional-route-preset', [{ op: 'remove', path }], 'If the authored route preset is flexible, ');
  }
}

export function compileWorkflow({
  workflow, nativeOnly = false, qualityProfile, sourceEvidence, verifyRenderedSvg, twoDimensional, layoutFeedback,
} = {}) {
  const options = {
    workflow, nativeOnly, qualityProfile, sourceEvidence, verifyRenderedSvg,
    twoDimensional, layoutFeedback, fixResults: new Map(),
  };
  if (twoDimensional) {
    const trial = { ...options, discoverFixes: false };
    if (layoutFeedback?.rescue || layoutFeedback?.wrap || layoutFeedback?.channels || layoutFeedback?.grid) {
      return compileFolded(trial);
    }
    // Bound native re-solves by the number of node/edge comparisons
    // per epoch. An exhausted trial is not a verdict on the document.
    const work = Math.max(1, workflow.nodes.length) * Math.max(1, workflow.edges?.length ?? 0);
    const remaining = Math.max(1, Math.floor(1024 / work));
    try {
      return compileWorkflowWithFeedback({ ...trial, trialBudget: { remaining } });
    } catch (error) {
      if (!(error instanceof TrialLimit)) throw error;
      return compilerFailure('readable-v2', [{
        code: 'workflow/solver-budget-exhausted', severity: 'error',
        message: 'Native routing reached its independent feedback limit.',
        evidence: { attempts: remaining },
      }]);
    }
  }
  const result = addVerifiedPlacementRepair(addVerifiedCrossingRepair(compileWorkflowWithFeedback(options), options), options);
  addVerifiedWorkflowPresentationRepair(result, options);
  if (result.ok) {
    for (const diagnostic of result.receipt.diagnostics) {
      if (diagnostic.code === 'workflow/group-caption-obscured') recordDiagnostic(diagnostic);
    }
  }
  delete result.measuredNodes;
  delete result.splitTitles;
  delete result.measureRepairGeometry;
  delete result.expectsVisibleLegend;
  return result;
}

export { placeGroupCaptions } from './workflow-layout.mjs';
