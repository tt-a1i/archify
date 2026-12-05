import { cloneWorkflowForRepair, proposeWorkflowPlacement, rankedWorkflowPlacement, separateWorkflowCellPeers } from './workflow-placement-repair.mjs';
import { addCardBackedLabelRepair, addCardBackedSublabelRepair, addReferenceBundles, addVerifiedSceneRepair, applyRepairChanges } from '../shared/reference-repair.mjs';
import { createSpatialGrid } from '../shared/spatial-grid.mjs';
import { shortestOrthogonalGridRoute } from '../shared/route-quality.mjs';
import { arrowheadForPath, fixedArrowheadScales, labelArrowheadMaskPairs } from '../shared/arrowhead.mjs';
import { drawnPathRectClearance, hasNewPinnedLabelCompetitor, prepareCrossingPath } from '../shared/route-crossings.mjs';
import { esc, renderDefinitions, renderSemanticSigil, textUnits } from '../shared/utils.mjs';
import { NODE_CARD_ATTR, nodeCardStyle } from '../shared/node-card-style.mjs';
import {
  animateAttr,
  focusEdgeAttrs,
  focusNodeAttrs,
  focusNodeTitle,
  renderDrilldownMark,
  resolveNodeDrilldowns,
  wrapSingleChildAnchor,
  svgAccessibleText,
  svgRootAttrs,
  validateCrossCollectionContracts,
} from '../shared/cli.mjs';
import {
  recordDiagnostic,
  throwDiagnosticError,
  throwDiagnosticProblems,
  withDiagnosticRecordingSuppressed,
} from '../shared/diagnostics.mjs';
import { validateSchema } from '../shared/validator.mjs';
import { validateEngineeringProfile } from '../shared/engineering-profiles.mjs';
import {
  legendFootprint,
  measureLegend,
  relationshipLegendObstacles,
  resolveLegend,
  renderLegend as renderResolvedLegend,
} from '../shared/legend.mjs';
import { availableNodeTextWidth, fittedNodeFontSize, minimumNodeTextWidth, nodeLabelLayout } from '../shared/text-fit.mjs';
import { brandLabelFitWidth, brandMarkFor, brandMetadataFor, measureBrandTopRailProblem, renderBrandMark } from '../shared/brand-marks.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeEdgeLabelExtraWidth, changeFrameAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeNodeAttrs, centredTextBox, changeReviewFor, reviewLegendEntries, frameChangeBadgePos, frameTitleBox, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import { DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX, minimumReadableSourceTextPx, predictedFixedWidthOverflow } from '../shared/desktop-readability.mjs';
import {
  createMappedWorkflowCandidate,
  intrinsicWorkflow,
  planningWorkflow,
  preservesWorkflowAbsoluteGeometry,
} from './workflow-migration-geometry.mjs';
import {
  joinRoutePoints,
  asArray,
  isFinitePoint,
  rectsOverlap,
  segmentIntersectsRect,
  segmentRectClearance,
  cleanEndpointSideProblems,
  cleanFlowProblems,
  cleanCrossingProblems,
  cleanAmbiguousCorridorProblems,
  cleanBorderRunProblems,
  cleanRouteRhythmProblems,
  cleanLabelRouteClearanceProblems,
  cleanLabelCanvasContainmentProblems,
  collectAmbiguousCorridors,
  collectArrowheadCollisions,
  collectLabelRouteClearance,
  collectBorderRuns,
  forwardCollinearAnalysisSegments,
  sourceSegmentIndexAtPoint,
  polylineBendContacts,
  suggestLabelObstacleFix,
  suggestLabelPairFix,
  anchor,
  automaticPortSpread,
  legacyDefaultFromSide as defaultFromSide,
  legacyDefaultToSide as defaultToSide,
  chosenSide,
  normalizeRoutePoints,
  routeHonorsEndpointSides,
  polylinePath,
  routePointsValue,
  labelPoint,
  componentFill,
  componentText,
  arrowClassMap,
  variantAccent,
  edgeLabelAccent,
  roundedPath,
  roundedPathSegments,
} from '../shared/geometry.mjs';

const LEGACY_COLUMN_CENTERS = Object.freeze([88, 220, 300, 430, 500, 625]);
const READABLE_CANDIDATE_COST_PRIORITY = Object.freeze([
  'properCrossingCount',
  'unrelatedBendContactCount',
  'sharedCorridorPx',
  'automaticForwardReversePx',
  'labelRouteClearanceDeficit',
  'laterArrivalBlockCount',
  'oppositeParallelDeficit',
  'interiorPreferred28Deficit',
  'excessiveVerticalTravelPx',
  'bendCount',
  'stretchMilli',
  'canvasGrowthPx',
  'portDisplacementMilli',
  'legacyCoordinateDisplacement',
  'stableCandidateOrdinal',
]);
const MAX_READABLE_LAYOUT_FEEDBACK_ROUNDS = 3;
const MAX_FIX_PROBES = 8;
const MAX_ENDPOINT_FIX_PROBES = 6;
const MAX_ENDPOINT_SUGGESTIONS = 3;
const ENDPOINT_FIX_VERIFICATION = 'Returned suggestions were verified by applying all repoints for each suggested ID together and recompiling.';
const GROUP_FRAME_TOP_INSET = 8;
const GROUP_FRAME_BOTTOM_INSET = 4;
const GROUP_LABEL_BASELINE_OFFSET = -2;
const GROUP_LABEL_MASK_ASCENT = 10;
const GROUP_LABEL_MASK_H = 14;
const GROUP_LABEL_INSET = 10;
const GROUP_LABEL_GAP = 4;
const GROUP_NODE_INSET = 4;
const EDGE_LABEL_ASCENT = 10;
const EDGE_LABEL_HEIGHT = 14;
const MAX_PINNED_LABEL_ROUTE_DISTANCE = 20;
// Shared arrow markers end at refX=9 in stroke-width units.
const ARROWHEAD_BACK_LENGTH = 9;

function unusedWorkflowId(workflow, collection, base) {
  const used = new Set(workflow[collection].map(({ id }) => id));
  // Reserve unresolved references so the rename cannot take ownership of them.
  if (collection === 'lanes') {
    for (const { lane } of workflow.nodes) used.add(lane);
    for (const { lane } of asArray(workflow.groups)) used.add(lane);
  } else {
    for (const { from, to } of workflow.edges) {
      used.add(from);
      used.add(to);
    }
    for (const id of asArray(workflow.mainPath)) used.add(id);
  }
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

const HARD_ROUTE_RHYTHM = Object.freeze({ direct: 28, endpoint: 8, interior: 16 });

function hardRouteSegmentMinimum(points, index) {
  if (points.length === 2) return HARD_ROUTE_RHYTHM.direct;
  return index === 0 || index === points.length - 2
    ? HARD_ROUTE_RHYTHM.endpoint : HARD_ROUTE_RHYTHM.interior;
}

class WorkflowLayoutFeedback extends Error {
  constructor(request) {
    super(`Workflow layout requires ${request.kind} feedback.`);
    this.name = 'WorkflowLayoutFeedback';
    this.request = request;
  }
}

function createLegacyLayout() {
  return {
    contract: 'fixed-v1',
    laneX: 40,
    laneY: 52,
    laneW: 640,
    laneH: 104,
    laneGap: 20,
    laneTitleH: 30,
    colXs: [...LEGACY_COLUMN_CENTERS],
    nodeW: 92,
    nodeH: 52,
    defaultViewBoxWidth: 720,
  };
}

function hasAbsoluteWorkflowPins(workflow) {
  return asArray(workflow.edges).some((edge) => (
    Array.isArray(edge.via)
    || Array.isArray(edge.labelAt)
    || edge.channelX !== undefined
    || edge.channelY !== undefined
  ));
}

function hasVerticalStack(workflow) {
  const offsetsByLaneAndColumn = new Map();
  for (const node of asArray(workflow.nodes)) {
    if (!Number.isInteger(node.col)) continue;
    const key = `${node.lane}\u0000${node.col}`;
    const offsets = offsetsByLaneAndColumn.get(key) || new Set();
    offsets.add(Number(node.yOffset) || 0);
    if (offsets.size > 1) return true;
    offsetsByLaneAndColumn.set(key, offsets);
  }
  return false;
}

function usesIndependentLaneMeasurement(workflow) {
  return hasVerticalStack(workflow)
    && !workflow.meta?.viewBox
    && !hasAbsoluteWorkflowPins(workflow);
}

function workflowEdgeStrokeWidth(edge) {
  return edge.width || (edge.variant === 'emphasis' ? 1.8 : 1.4);
}

function automaticStackGap(edge) {
  const arrowheadLength = ARROWHEAD_BACK_LENGTH * workflowEdgeStrokeWidth(edge);
  const visibleStem = HARD_ROUTE_RHYTHM.endpoint + 1; // Leave room for the source box stroke.
  if (!edge.label) return Math.max(HARD_ROUTE_RHYTHM.direct, Math.ceil(arrowheadLength + visibleStem));
  // A midpoint label mask covers more of the incoming shaft than the
  // outgoing shaft. Keep both the incoming stem and the complete arrowhead.
  const labelDescent = EDGE_LABEL_HEIGHT - EDGE_LABEL_ASCENT;
  return Math.ceil(2 * Math.max(EDGE_LABEL_ASCENT + visibleStem, labelDescent + arrowheadLength + 2));
}

// Only an unpinned chain in a single lane and column has an unambiguous
// vertical order. Leave branches and manual route geometry to the usual layout.
function singleColumnChain(workflow) {
  const { lanes, nodes, edges } = workflow;
  if (lanes.length !== 1 || nodes.length < 2 || edges.length !== nodes.length - 1
    || preservesWorkflowAbsoluteGeometry(workflow)
    || nodes.some(node => node.lane !== lanes[0].id || node.col !== nodes[0].col)) return null;

  const byId = new Map(nodes.map(node => [node.id, node]));
  const next = new Map();
  const incoming = new Set();
  for (const edge of edges) {
    const { from, to, route = 'auto', fromSide = 'auto', toSide = 'auto' } = edge;
    if (route !== 'auto' || fromSide !== 'auto' || toSide !== 'auto'
      || ['bias', 'labelDx', 'labelDy', 'labelSegment'].some(field => edge[field] !== undefined)
      || !byId.has(from) || !byId.has(to) || next.has(from) || incoming.has(to)) return null;
    next.set(from, edge);
    incoming.add(to);
  }
  const ordered = [];
  let id = nodes.find(node => !incoming.has(node.id))?.id;
  for (; id !== undefined && ordered.length < nodes.length; id = next.get(id)?.to) ordered.push(byId.get(id));
  return ordered.length === nodes.length && id === undefined ? { nodes: ordered, next } : null;
}

function singleColumnOffsets(chain) {
  if (!chain) return null;
  const { nodes, next } = chain;
  if (nodes.every(node => node.yOffset === undefined)) {
    let bottom = 0;
    const centers = nodes.map((node, index) => {
      const incoming = index > 0 ? next.get(nodes[index - 1].id) : null;
      const top = bottom + (incoming ? automaticStackGap(incoming) : 0);
      const height = authoredNodeHeight(node);
      bottom = top + height;
      return top + height / 2;
    });
    const middle = bottom / 2;
    return new Map(nodes.map((node, index) => [node.id, centers[index] - middle]));
  }

  const centers = nodes.map(node => node.yOffset ?? 0);
  if (centers.some((center, index) => index > 0 && center <= centers[index - 1])) return null;
  let top = Infinity;
  let bottom = -Infinity;
  for (const [index, node] of nodes.entries()) {
    const halfHeight = authoredNodeHeight(node) / 2;
    top = Math.min(top, centers[index] - halfHeight);
    bottom = Math.max(bottom, centers[index] + halfHeight);
  }
  const middle = (top + bottom) / 2;
  return new Map(nodes.map((node, index) => [node.id, centers[index] - middle]));
}

// A readable-v2 node without an authored width grows to fit its label, up to
// 200px; longer labels still fail the label check. A sublabel or tag that
// would not fit even at 6px also grows the node to fit it at its preferred 8px
// or 7px. Keyed by the node object so the authored document is never rewritten.
const automaticNodeWidths = new WeakMap();
function automaticNodeWidth(node) {
  const labelWidth = Math.max(92, Math.ceil((textUnits(node.label) * 6.8 - 6) / 4) * 4);
  const secondaryWidths = [[node.sublabel, 8], [node.tag, 7]]
    .filter(([text]) => text && minimumNodeTextWidth(text, 6) > availableNodeTextWidth(labelWidth))
    .map(([text, size]) => Math.ceil((minimumNodeTextWidth(text, size) + labelWidth - availableNodeTextWidth(labelWidth)) / 4) * 4);
  const fitted = Math.max(labelWidth, ...secondaryWidths);
  return fitted > 92 ? Math.min(200, fitted) : null;
}

function authoredNodeWidth(node) {
  return Number.isFinite(node?.width) ? node.width : automaticNodeWidths.get(node) ?? 92;
}

function nodeWidthContributor(node) {
  return `node ${node.id} width ${authoredNodeWidth(node)}px`;
}

function authoredNodeHeight(node) {
  if (Number.isFinite(node?.height)) return node.height;
  return node?.tag ? 68 : 52;
}

function workflowLabelWidth(label, edge = null) {
  return Math.max(30, textUnits(label) * 4.8 + 10) + changeEdgeLabelExtraWidth(edge);
}

function readableGroupBounds(workflow, group, colXs) {
  if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
    || group.fromCol < 0 || group.fromCol > group.toCol || group.toCol >= colXs.length) {
    return { x: 0, width: 0, cx: 0 };
  }
  const start = colXs[group.fromCol] - 50;
  const end = colXs[group.toCol] + 50;
  const naturalWidth = end - start;
  const minimumWidth = textUnits(group.label) * 5.6 + 2 * GROUP_LABEL_INSET;
  let width = Math.max(naturalWidth, minimumWidth);
  let left = group.fromCol === group.toCol && width > naturalWidth
    ? start
    : (start + end - width) / 2;
  let right = left + width;
  for (const node of asArray(workflow.nodes)) {
    if (node.lane !== group.lane
      || !Number.isInteger(node.col)
      || node.col < group.fromCol
      || node.col > group.toCol
      || node.col < 0
      || node.col >= colXs.length) continue;
    const halfWidth = authoredNodeWidth(node) / 2;
    left = Math.min(left, colXs[node.col] - halfWidth - GROUP_NODE_INSET);
    right = Math.max(right, colXs[node.col] + halfWidth + GROUP_NODE_INSET);
  }
  width = right - left;
  return { x: left, width, cx: left + width / 2 };
}

function groupCaptionStart(label, nextX) {
  const x = Math.max(label.start, nextX);
  return x + label.width <= label.limit + 0.0001 ? x : null;
}

function packGroupCaptionsInOrder(labels) {
  const placements = [];
  let nextX = -Infinity;
  for (const label of labels) {
    const x = groupCaptionStart(label, nextX);
    if (x === null) return null;
    placements.push([label, x]);
    nextX = Math.ceil(x + label.width + GROUP_LABEL_GAP);
  }
  return placements;
}

function searchGroupCaptionOrders(labels) {
  let best = null;
  let bestDisplacement = Infinity;
  const placements = [];

  function search(remaining, nextX, displacement) {
    if (displacement >= bestDisplacement) return;
    if (!remaining.length) {
      best = [...placements];
      bestDisplacement = displacement;
      return;
    }
    const starts = remaining.map(label => groupCaptionStart(label, nextX));
    if (starts.includes(null)) return;
    const minimumDisplacement = remaining.reduce((sum, label, index) => sum + (starts[index] - label.start), displacement);
    if (minimumDisplacement >= bestDisplacement) return;
    for (const [index, label] of remaining.entries()) {
      const x = starts[index];
      placements.push([label, x]);
      search(remaining.filter(other => other !== label), Math.ceil(x + label.width + GROUP_LABEL_GAP),
        displacement + (x - label.start));
      placements.pop();
    }
  }

  search(labels, -Infinity, 0);
  return best;
}

export function placeGroupCaptions(workflow, colXs) {
  const labelsByLane = new Map();
  for (const group of asArray(workflow.groups)) {
    const span = readableGroupBounds(workflow, group, colXs);
    if (!span.width) continue;
    if (!labelsByLane.has(group.lane)) labelsByLane.set(group.lane, []);
    labelsByLane.get(group.lane).push({
      group,
      start: span.x + GROUP_LABEL_INSET,
      limit: span.x + span.width - GROUP_LABEL_INSET,
      width: textUnits(group.label) * 5.6,
    });
  }
  const captionXs = new Map();
  for (const labels of labelsByLane.values()) {
    if (labels.length < 2 || labels.some(({ group }) => group.change)) continue;
    const leftEdgeOrder = (a, b) => a.start - b.start || a.limit - b.limit || stableCompare(a.group.id, b.group.id);
    labels.sort(leftEdgeOrder);
    let placements = packGroupCaptionsInOrder(labels);
    if (!placements) {
      labels.sort((a, b) => (a.limit - a.width) - (b.limit - b.width) || leftEdgeOrder(a, b));
      placements = labels.length <= 8 ? searchGroupCaptionOrders(labels) : packGroupCaptionsInOrder(labels);
    }
    // Keep the original positions if the complete lane cannot fit on one row.
    for (const [{ group, start }, x] of placements || []) {
      if (x > start) captionXs.set(group, x);
    }
  }
  return captionXs;
}

function verticalIntervalsOverlap(a, b, clearance = 0) {
  const aCenter = Number(a?.yOffset) || 0;
  const bCenter = Number(b?.yOffset) || 0;
  return Math.abs(aCenter - bCenter)
    < authoredNodeHeight(a) / 2 + authoredNodeHeight(b) / 2 + clearance;
}

function edgeIsSameColumnInwardGap(edge, nodesById, center) {
  const from = nodesById.get(edge.from);
  const to = nodesById.get(edge.to);
  if (!from || !to || from.lane !== to.lane || from.col !== to.col) return false;
  const fromY = center(from);
  const toY = center(to);
  return (edge.fromSide === 'bottom' && edge.toSide === 'top' && toY > fromY)
    || (edge.fromSide === 'top' && edge.toSide === 'bottom' && toY < fromY);
}

function documentExemptsInwardGap(workflow, layoutFeedback = {}) {
  if (workflow?.schema_version !== 2
    || preservesWorkflowAbsoluteGeometry(workflow)
    || layoutFeedback.keepLaneTitleShift) return false;
  const nodesById = new Map(asArray(workflow.nodes).map((node) => [node.id, node]));
  const offsets = singleColumnOffsets(singleColumnChain(workflow));
  const center = (node) => offsets?.get(node.id) ?? (Number(node.yOffset) || 0);
  return asArray(workflow.edges).some((edge) => (
    !(Array.isArray(edge.via) || edge.channelX !== undefined)
    && edgeIsSameColumnInwardGap(edge, nodesById, center)
  ));
}

function createReadableLayout(workflow, layoutFeedback = {}) {
  const columnCount = 6;
  const baselinePitch = 120;
  const columnStart = 94;
  const maxLayoutIterations = 3;
  const channelDetourBudgetPx = 4 * 28;
  const constraints = [];
  const feedbackConstraints = [];
  const channelLabelEdgeKeys = new Set();
  const widthContributors = new Set();
  const heightContributors = new Set();
  const nodes = asArray(workflow.nodes);
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const nodeOffsets = singleColumnOffsets(singleColumnChain(workflow));
  const canPackFirstColumn = Boolean(nodeOffsets) && nodes[0].col === 0
    && !asArray(workflow.phases).length
    && asArray(workflow.groups).every(group => group.fromCol === 0 && group.toCol === 0)
    && !workflow.edges.some(edge => {
      if (!edge.label) return false;
      const centerDistance = nodeOffsets.get(edge.to) - nodeOffsets.get(edge.from);
      const combinedHalfHeights = (authoredNodeHeight(nodesById.get(edge.from))
        + authoredNodeHeight(nodesById.get(edge.to))) / 2;
      // Keep the established width when a short authored gap needs space for
      // a detour and its label outside the stack.
      return centerDistance - combinedHalfHeights + 0.0001 < HARD_ROUTE_RHYTHM.direct;
    });
  const nodeClearance = preservesWorkflowAbsoluteGeometry(workflow) ? 8 : 32;

  for (let col = 0; col < columnCount - 1; col += 1) {
    constraints.push({ from: col, to: col + 1, minimum: baselinePitch });
  }
  for (const [key, minimum] of Object.entries(layoutFeedback.rankGapMinimums || {}).sort()) {
    const [from, to] = key.split(':').map(Number);
    constraints.push({
      from,
      to,
      minimum,
      contributors: layoutFeedback.rankGapContributors?.[key]
        || [`rank ${from}→${to} route clearance`],
    });
  }

  for (let leftIndex = 0; leftIndex < nodes.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < nodes.length; rightIndex += 1) {
      const leftNode = nodes[leftIndex];
      const rightNode = nodes[rightIndex];
      if (leftNode.lane !== rightNode.lane || leftNode.col === rightNode.col) continue;
      if (!verticalIntervalsOverlap(leftNode, rightNode, 8)) continue;
      const fromNode = leftNode.col < rightNode.col ? leftNode : rightNode;
      const toNode = fromNode === leftNode ? rightNode : leftNode;
      // Unpinned drafts reserve a route corridor; absolute assertions keep
      // their existing rank plan, including migration planning projections.
      constraints.push({
        from: fromNode.col,
        to: toNode.col,
        minimum: authoredNodeWidth(fromNode) / 2 + nodeClearance + authoredNodeWidth(toNode) / 2,
        contributors: [
          `rank ${fromNode.col}→${toNode.col} node width clearance`,
          nodeWidthContributor(fromNode),
          nodeWidthContributor(toNode),
        ],
      });
    }
  }

  for (const edge of asArray(workflow.edges)) {
    const fromNode = nodesById.get(edge.from);
    const toNode = nodesById.get(edge.to);
    if (!fromNode || !toNode || fromNode.lane !== toNode.lane || fromNode.col === toNode.col) continue;
    if (edge.via || edge.channelX !== undefined || edge.channelY !== undefined
      || !['auto', 'straight'].includes(edge.route || 'auto')) continue;
    if ((Number(fromNode.yOffset) || 0) !== (Number(toNode.yOffset) || 0)) continue;
    const earlier = fromNode.col < toNode.col ? fromNode : toNode;
    const later = earlier === fromNode ? toNode : fromNode;
    const labeledDirectClearance = edge.label && !edge.labelAt
      ? Math.max(28, workflowLabelWidth(edge.label, edge) + 8)
      : 28;
    const directLabelExpansionCost = Math.max(0, labeledDirectClearance - 28);
    const canUseAutomaticLabelChannel = edge.label
      && !edge.labelAt
      && (edge.route || 'auto') === 'auto'
      && !edge.fromSide
      && !edge.toSide
      && edge.channelX === undefined
      && edge.channelY === undefined;
    const preferLabelChannel = canUseAutomaticLabelChannel
      && directLabelExpansionCost > channelDetourBudgetPx;
    if (preferLabelChannel) channelLabelEdgeKeys.add(stableValueKey(edge));
    constraints.push({
      from: earlier.col,
      to: later.col,
      minimum: authoredNodeWidth(earlier) / 2 + 28 + authoredNodeWidth(later) / 2,
      contributors: [
        `rank ${earlier.col}→${later.col} direct clearance`,
        `rank ${earlier.col}→${later.col} node width clearance`,
        nodeWidthContributor(earlier),
        nodeWidthContributor(later),
      ],
    });
    if (!preferLabelChannel && labeledDirectClearance > 28) {
      const labelConstraintMinimum = authoredNodeWidth(earlier) / 2
        + labeledDirectClearance
        + authoredNodeWidth(later) / 2;
      feedbackConstraints.push({
        from: earlier.col,
        to: later.col,
        minimum: labelConstraintMinimum,
        contributors: [
          `rank ${earlier.col}→${later.col} direct clearance`,
          `edge ${workflowEdgeName(edge)} label mask`,
          nodeWidthContributor(earlier),
          nodeWidthContributor(later),
        ],
      });
    }
  }

  for (const phase of asArray(workflow.phases)) {
    if (!Number.isInteger(phase.fromCol) || !Number.isInteger(phase.toCol)
      || phase.fromCol < 0 || phase.fromCol > phase.toCol || phase.toCol >= columnCount) continue;
    const minimumWidth = textUnits(phase.label) * 5.6 + 8;
    if (phase.fromCol === phase.toCol) {
      if (phase.toCol < columnCount - 1) {
        constraints.push({
          from: phase.toCol,
          to: phase.toCol + 1,
          minimum: baselinePitch + Math.max(0, minimumWidth - 92),
          contributors: [`phase ${phase.id || phase.label} label span`],
        });
      }
      continue;
    }
    constraints.push({
      from: phase.fromCol,
      to: phase.toCol,
      minimum: Math.max(0, minimumWidth - 92),
      contributors: [`phase ${phase.id || phase.label} label span`],
    });
  }

  for (const group of asArray(workflow.groups)) {
    if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
      || group.fromCol < 0 || group.fromCol > group.toCol || group.toCol >= columnCount) continue;
    const minimumWidth = textUnits(group.label) * 5.6 + 20;
    if (group.fromCol === group.toCol) {
      if (group.toCol < columnCount - 1) {
        constraints.push({
          from: group.toCol,
          to: group.toCol + 1,
          minimum: baselinePitch + Math.max(0, minimumWidth - 100),
          contributors: [`group ${group.id || group.label} label span`],
        });
      }
      continue;
    }
    constraints.push({
      from: group.fromCol,
      to: group.toCol,
      minimum: Math.max(0, minimumWidth - 100),
      contributors: [`group ${group.id || group.label} label span`],
    });
  }

  let activeConstraints = [...constraints];
  let colXs;
  let colProvenance;
  for (let iteration = 0; iteration < maxLayoutIterations; iteration += 1) {
    colXs = Array.from({ length: columnCount }, (_, col) => columnStart + col * baselinePitch);
    colProvenance = Array.from({ length: columnCount }, () => new Set());
    const orderedConstraints = activeConstraints
      .filter(({ from, to, minimum }) => (
        Number.isInteger(from) && Number.isInteger(to)
        && from >= 0 && from < to && to < columnCount
        && Number.isFinite(minimum)
      ))
      .sort((a, b) => a.to - b.to || a.from - b.from || a.minimum - b.minimum);
    for (let to = 1; to < columnCount; to += 1) {
      for (const constraint of orderedConstraints) {
        if (constraint.to !== to) continue;
        const candidate = colXs[constraint.from] + constraint.minimum;
        const candidateProvenance = new Set([
          ...colProvenance[constraint.from],
          ...asArray(constraint.contributors),
        ]);
        if (candidate > colXs[to] + 0.0001) {
          colXs[to] = candidate;
          colProvenance[to] = candidateProvenance;
        } else if (Math.abs(candidate - colXs[to]) <= 0.0001
          && candidate > columnStart + to * baselinePitch + 0.0001) {
          for (const contributor of candidateProvenance) colProvenance[to].add(contributor);
        }
      }
    }
    if (iteration > 0 || !feedbackConstraints.length) break;
    activeConstraints = [...activeConstraints, ...feedbackConstraints];
  }

  const firstRankNodes = nodes.filter((node) => node.col === 0);
  const firstExtent = firstRankNodes.reduce(
    (maximum, node) => Math.max(maximum, authoredNodeWidth(node) / 2),
    46,
  );
  const leftInset = 8;
  const leftShift = Math.max(0, 40 + leftInset + firstExtent - colXs[0]);
  if (leftShift) {
    for (let col = 0; col < colXs.length; col += 1) colXs[col] += leftShift;
    for (const node of firstRankNodes) {
      if (Math.abs(authoredNodeWidth(node) / 2 - firstExtent) > 0.0001) continue;
      for (const provenance of colProvenance) provenance.add(nodeWidthContributor(node));
    }
  }

  const verticalCenter = (node) => nodeOffsets?.get(node.id) ?? (Number(node.yOffset) || 0);
  // The top port of an inward same-column gap faces the other card, not the
  // lane title. Reserve heading clearance only for the remaining top ports.
  // A document with absolute geometry already keeps its historical plan, and
  // its authored points are placed against those column positions, so leave
  // the shift in place there instead of relocating its columns.
  const keepsAbsoluteGeometry = preservesWorkflowAbsoluteGeometry(workflow);
  const sameColumnInwardGap = (edge) => (
    !keepsAbsoluteGeometry
    && !layoutFeedback.keepLaneTitleShift
    && edgeIsSameColumnInwardGap(edge, nodesById, verticalCenter)
  );
  const unpinnedTopEndpointIds = new Set();
  for (const edge of asArray(workflow.edges)) {
    const preservesHorizontalPins = Array.isArray(edge.via) || edge.channelX !== undefined;
    if (preservesHorizontalPins || sameColumnInwardGap(edge)) continue;
    if (edge.fromSide === 'top') unpinnedTopEndpointIds.add(edge.from);
    if (edge.toSide === 'top') unpinnedTopEndpointIds.add(edge.to);
  }
  const laneOrder = new Map(asArray(workflow.lanes).map((lane, index) => [lane.id, index]));
  let laneHeaderShift = 0;
  const laneHeaderShiftContributors = new Set();
  for (const nodeId of unpinnedTopEndpointIds) {
    const node = nodesById.get(nodeId);
    if (!node || !Number.isInteger(node.col) || node.col < 0 || node.col >= columnCount) continue;
    const lanePosition = laneOrder.get(node.lane);
    const lane = asArray(workflow.lanes)[lanePosition];
    if (!lane) continue;
    const prefix = lane.variant === 'exception'
      ? 'EX'
      : String(lanePosition + 1).padStart(2, '0');
    const laneHeaderRight = 40 + 14 + textUnits(`${prefix} / ${lane.label}`) * 6.2;
    const requiredShift = laneHeaderRight + 2 - colXs[node.col];
    if (requiredShift > laneHeaderShift + 0.0001) {
      laneHeaderShift = requiredShift;
      laneHeaderShiftContributors.clear();
      laneHeaderShiftContributors.add(`lane ${lane.id} label width`);
    } else if (requiredShift > 0 && Math.abs(requiredShift - laneHeaderShift) <= 0.0001) {
      laneHeaderShiftContributors.add(`lane ${lane.id} label width`);
    }
  }
  if (laneHeaderShift > 0) {
    for (let col = 0; col < colXs.length; col += 1) colXs[col] += laneHeaderShift;
    for (const provenance of colProvenance) {
      for (const contributor of laneHeaderShiftContributors) provenance.add(contributor);
    }
  }

  let measuredContentLeftShift = asArray(workflow.edges).reduce((maximum, edge) => {
    if (!channelLabelEdgeKeys.has(stableValueKey(edge))) return maximum;
    const fromNode = nodesById.get(edge.from);
    const toNode = nodesById.get(edge.to);
    if (!fromNode || !toNode) return maximum;
    const labelCenter = (colXs[fromNode.col] + colXs[toNode.col]) / 2;
    const labelLeft = labelCenter - workflowLabelWidth(edge.label, edge) / 2;
    return Math.max(maximum, 16 - labelLeft);
  }, 0);
  for (const phase of asArray(workflow.phases)) {
    if (!Number.isInteger(phase.fromCol) || !Number.isInteger(phase.toCol)) continue;
    const width = Math.max(
      colXs[phase.toCol] - colXs[phase.fromCol] + 92,
      textUnits(phase.label) * 5.6 + 8,
    );
    const left = phase.fromCol === phase.toCol
      ? colXs[phase.fromCol] - 46
      : (colXs[phase.fromCol] + colXs[phase.toCol] - width) / 2;
    measuredContentLeftShift = Math.max(measuredContentLeftShift, 16 - left);
  }
  for (const group of asArray(workflow.groups)) {
    if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)) continue;
    const bounds = readableGroupBounds(workflow, group, colXs);
    measuredContentLeftShift = Math.max(measuredContentLeftShift, 44 - bounds.x);
  }
  if (measuredContentLeftShift > 0) {
    for (let col = 0; col < colXs.length; col += 1) colXs[col] += measuredContentLeftShift;
  }

  let compactHalfWidth = firstExtent;
  let rightmost = colXs.at(-1) + 50;
  let rightmostContributors = new Set(colProvenance.at(-1));
  for (const node of nodes) {
    if (!Number.isInteger(node.col) || node.col < 0 || node.col >= columnCount) continue;
    const nodeRight = colXs[node.col] + authoredNodeWidth(node) / 2;
    const nodeContributors = new Set([
      ...colProvenance[node.col],
      nodeWidthContributor(node),
    ]);
    if (nodeRight > rightmost + 0.0001) {
      rightmost = nodeRight;
      rightmostContributors = nodeContributors;
    } else if (Math.abs(nodeRight - rightmost) <= 0.0001) {
      for (const contributor of nodeContributors) rightmostContributors.add(contributor);
    }
  }
  for (const group of asArray(workflow.groups)) {
    if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)) continue;
    const bounds = readableGroupBounds(workflow, group, colXs);
    const groupRight = bounds.x + bounds.width;
    if (canPackFirstColumn) {
      compactHalfWidth = Math.max(compactHalfWidth, colXs[0] - bounds.x, groupRight - colXs[0]);
    }
    const groupContributors = new Set([
      ...colProvenance[group.fromCol],
      ...colProvenance[group.toCol],
      `group ${group.id || group.label} label span`,
      ...nodes
        .filter((node) => node.lane === group.lane
          && node.col >= group.fromCol && node.col <= group.toCol)
        .map(nodeWidthContributor),
    ]);
    if (groupRight > rightmost + 0.0001) {
      rightmost = groupRight;
      rightmostContributors = groupContributors;
    } else if (Math.abs(groupRight - rightmost) <= 0.0001) {
      for (const contributor of groupContributors) rightmostContributors.add(contributor);
    }
  }
  const widestLaneLabel = asArray(workflow.lanes).reduce((widest, lane, index) => {
    const width = textUnits(`${String(index + 1).padStart(2, '0')} / ${lane.label}`) * 6.2 + 30;
    return width > widest.width ? { width, lane } : widest;
  }, { width: 0, lane: null });
  const laneLabelWidth = widestLaneLabel.width;
  const rightmostLaneWidth = Math.ceil(rightmost - 40 + 8);
  if (canPackFirstColumn) {
    for (const edge of workflow.edges) {
      if (edge.label) compactHalfWidth = Math.max(compactHalfWidth, workflowLabelWidth(edge.label, edge) / 2);
    }
  }
  // Allow room on both sides for an automatic route around a short stack gap.
  const stackLaneWidth = Math.ceil(2 * (compactHalfWidth + 2 * HARD_ROUTE_RHYTHM.interior));
  const compactLaneWidth = canPackFirstColumn
    ? Math.max(stackLaneWidth, Math.ceil(laneLabelWidth))
    : null;
  const laneW = Math.max(640, rightmostLaneWidth, Math.ceil(laneLabelWidth));
  if (laneW > 640) {
    if (rightmostLaneWidth === laneW) {
      for (const contributor of rightmostContributors) widthContributors.add(contributor);
    }
    if (Math.ceil(laneLabelWidth) === laneW && widestLaneLabel.lane) {
      widthContributors.add(`lane ${widestLaneLabel.lane.id || widestLaneLabel.lane.label} label width`);
    }
  }
  const verticalExtent = (laneId) => {
    let maximum = 0;
    const contributors = new Set();
    for (const node of nodes) {
      if (laneId !== undefined && node.lane !== laneId) continue;
      const yOffset = nodeOffsets?.get(node.id) ?? node.yOffset ?? 0;
      const extent = authoredNodeHeight(node) / 2 + Math.abs(yOffset);
      const contributor = `node ${node.id} height ${authoredNodeHeight(node)}px${yOffset ? ` with yOffset ${yOffset}px` : ''}`;
      if (extent > maximum + 0.0001) {
        maximum = extent;
        contributors.clear();
        contributors.add(contributor);
      } else if (Math.abs(extent - maximum) <= 0.0001) {
        contributors.add(contributor);
      }
    }
    return { maximum, contributors };
  };
  const sharedVerticalExtent = verticalExtent();
  const laneH = 30 + Math.max(74, Math.ceil(sharedVerticalExtent.maximum * 2 + 8));
  const independentLaneMeasurement = Boolean(nodeOffsets) || usesIndependentLaneMeasurement(workflow);
  const laneBaseHeights = asArray(workflow.lanes).map((lane) => {
    if (!independentLaneMeasurement) return laneH;
    const ownVerticalExtent = verticalExtent(lane.id);
    const height = 30 + Math.max(74, Math.ceil(ownVerticalExtent.maximum * 2 + 8));
    if (height > 104) {
      for (const contributor of ownVerticalExtent.contributors) heightContributors.add(contributor);
    }
    return height;
  });
  if (!independentLaneMeasurement && laneH > 104) {
    for (const contributor of sharedVerticalExtent.contributors) heightContributors.add(contributor);
  }
  const groupsByLane = new Map();
  for (const group of asArray(workflow.groups)) {
    groupsByLane.set(group.lane, [...(groupsByLane.get(group.lane) || []), group]);
  }
  const groupLaneReserves = asArray(workflow.lanes).map((lane, laneIndex) => {
    const baseContentH = laneBaseHeights[laneIndex] - 30;
    let header = 0;
    let footer = 0;
    for (const group of groupsByLane.get(lane.id) || []) {
      const bounds = readableGroupBounds(workflow, group, colXs);
      const labelLeft = bounds.x + 10;
      const labelRight = labelLeft + textUnits(group.label) * 5.6;
      for (const node of nodes) {
        if (node.lane !== group.lane
          || !Number.isInteger(node.col)
          || node.col < group.fromCol
          || node.col > group.toCol
          || node.col < 0
          || node.col >= colXs.length) continue;
        const halfWidth = authoredNodeWidth(node) / 2;
        const nodeLeft = colXs[node.col] - halfWidth;
        const nodeRight = colXs[node.col] + halfWidth;
        const overlapsLabel = nodeRight > labelLeft && nodeLeft < labelRight;
        const topOffset = (baseContentH - authoredNodeHeight(node)) / 2
          + (nodeOffsets?.get(node.id) ?? node.yOffset ?? 0);
        const minimumTopOffset = overlapsLabel ? 11 : 9;
        header = Math.max(header, Math.ceil(minimumTopOffset - topOffset));
        const bottomMargin = baseContentH - GROUP_FRAME_BOTTOM_INSET
          - topOffset - authoredNodeHeight(node);
        footer = Math.max(footer, Math.ceil(1 - bottomMargin));
      }
    }
    return { header: Math.max(0, header), footer: Math.max(0, footer) };
  });
  const groupHeaderHeights = groupLaneReserves.map(({ header }) => header);
  const groupFooterHeights = groupLaneReserves.map(({ footer }) => footer);
  const laneHeights = groupLaneReserves.map(({ header, footer }, index) => (
    laneBaseHeights[index] + header + footer
  ));
  const laneGap = Math.max(20, Math.ceil(layoutFeedback.laneGapMin || 0));
  for (const [index, reserve] of groupHeaderHeights.entries()) {
    if (!reserve) continue;
    const lane = asArray(workflow.lanes)[index];
    heightContributors.add(`lane ${lane.id || lane.label} group label clearance ${reserve}px`);
  }
  for (const [index, reserve] of groupFooterHeights.entries()) {
    if (!reserve) continue;
    const lane = asArray(workflow.lanes)[index];
    heightContributors.add(`lane ${lane.id || lane.label} group frame containment ${reserve}px`);
  }
  if (laneGap > 20) {
    for (const contributor of asArray(layoutFeedback.laneGapContributors)) {
      heightContributors.add(contributor);
    }
  }
  const requiredWidth = 40 + laneW + 16;

  return {
    contract: 'readable-v2',
    laneX: 40,
    laneY: 52,
    laneW,
    laneH,
    laneHeights,
    laneGap,
    laneTitleH: 30,
    groupHeaderHeights,
    groupFooterHeights,
    nodeOffsets,
    compactLaneWidth,
    laneLabelWidth,
    colXs,
    nodeW: 92,
    nodeH: 52,
    defaultViewBoxWidth: requiredWidth,
    channelLabelEdgeKeys,
    widthContributors: [...widthContributors].sort(stableCompare),
    heightContributors: [...heightContributors].sort(stableCompare),
  };
}

function compilerFailure(contract, diagnostics, error = diagnostics.map(({ message }) => message).join('\n')) {
  return {
    ok: false,
    error,
    diagnostics,
    receipt: { contract, diagnostics },
  };
}

function workflowEdgeName(edge) {
  return edge.id || `${edge.from}->${edge.to}`;
}

function stableText(value) {
  return value == null ? '' : String(value);
}

function stableCompare(left, right) {
  const a = stableText(left);
  const b = stableText(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

function stableValueKey(value) {
  if (Array.isArray(value)) return `[${value.map(stableValueKey).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort(stableCompare).map((key) => `${JSON.stringify(key)}:${stableValueKey(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function compareWorkflowEdges(left, right) {
  return stableCompare(left.id, right.id)
    || stableCompare(left.from, right.from)
    || stableCompare(left.to, right.to)
    || stableCompare(left.label, right.label)
    || stableCompare(left.route, right.route)
    || stableCompare(stableValueKey(left), stableValueKey(right));
}

function canonicalReadableWorkflow(workflow, widthOverrides) {
  if (workflow.schema_version !== 2) return workflow;
  for (const node of asArray(workflow.nodes)) {
    const width = !preservesWorkflowAbsoluteGeometry(workflow)
      && !Number.isFinite(node.width)
      && Math.max(automaticNodeWidth(node) || 0, widthOverrides?.get(node.id) || 0);
    if (width) automaticNodeWidths.set(node, width);
    else automaticNodeWidths.delete(node);
  }
  const laneOrder = new Map(asArray(workflow.lanes).map((lane, index) => [lane.id, index]));
  const nodes = [...asArray(workflow.nodes)].sort((left, right) => (
    (laneOrder.get(left.lane) ?? Number.MAX_SAFE_INTEGER) - (laneOrder.get(right.lane) ?? Number.MAX_SAFE_INTEGER)
    || left.col - right.col
    || stableCompare(left.id, right.id)
  ));
  const edges = [...asArray(workflow.edges)].sort(compareWorkflowEdges);
  const phases = workflow.phases === undefined ? undefined : [...asArray(workflow.phases)].sort((left, right) => (
    left.fromCol - right.fromCol || left.toCol - right.toCol
    || stableCompare(left.id, right.id)
  ));
  const groups = workflow.groups === undefined ? undefined : [...asArray(workflow.groups)].sort((left, right) => (
    (laneOrder.get(left.lane) ?? Number.MAX_SAFE_INTEGER) - (laneOrder.get(right.lane) ?? Number.MAX_SAFE_INTEGER)
    || left.fromCol - right.fromCol || left.toCol - right.toCol
    || stableCompare(left.id, right.id)
  ));
  return {
    ...workflow,
    nodes,
    edges,
    ...(phases ? { phases } : {}),
    ...(groups ? { groups } : {}),
  };
}

function semanticContractDiagnostics(workflow) {
  const checks = workflow.semanticChecks;
  if (!checks) return [];

  const nodeIds = new Set(asArray(workflow.nodes).map((node) => node.id));
  const incoming = new Map([...nodeIds].map((id) => [id, 0]));
  const outgoing = new Map([...nodeIds].map((id) => [id, 0]));
  const adjacency = new Map([...nodeIds].map((id) => [id, new Set()]));
  for (const edge of asArray(workflow.edges)) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    outgoing.set(edge.from, outgoing.get(edge.from) + 1);
    incoming.set(edge.to, incoming.get(edge.to) + 1);
    adjacency.get(edge.from).add(edge.to);
  }

  const diagnostics = [];
  const diagnostic = (code, message, subject, evidence, supportedFixes) => ({
    code,
    severity: 'error',
    message,
    subject: { diagramType: 'workflow', ...subject },
    evidence,
    supportedFixes,
  });
  const referencedNodes = [
    ...asArray(checks.allowedRoots).map((id, index) => ({ id, path: `/semanticChecks/allowedRoots/${index}` })),
    ...asArray(checks.allowedTerminals).map((id, index) => ({ id, path: `/semanticChecks/allowedTerminals/${index}` })),
    ...asArray(checks.requiredEdges).flatMap((relation, index) => [
      { id: relation.from, path: `/semanticChecks/requiredEdges/${index}/from` },
      { id: relation.to, path: `/semanticChecks/requiredEdges/${index}/to` },
    ]),
    ...asArray(checks.requiredPaths).flatMap((relation, index) => [
      { id: relation.from, path: `/semanticChecks/requiredPaths/${index}/from` },
      { id: relation.to, path: `/semanticChecks/requiredPaths/${index}/to` },
    ]),
  ];
  for (const { id, path } of referencedNodes) {
    if (nodeIds.has(id)) continue;
    diagnostics.push(diagnostic(
      'workflow/semantic-node-reference',
      `Workflow semantic contract references unknown node "${id}" at ${path}.`,
      { node: id, path },
      { knownNodes: [...nodeIds] },
      [`replace "${id}" with an existing node id`, 'add the missing node before compiling'],
    ));
  }
  if (diagnostics.length) return diagnostics;

  if (checks.allowedRoots !== undefined) {
    const allowed = new Set(checks.allowedRoots);
    for (const [node, count] of incoming) {
      if (count > 0 || allowed.has(node)) continue;
      diagnostics.push(diagnostic(
        'workflow/unexpected-root',
        `Workflow node "${node}" has no incoming edge and is not declared in semanticChecks.allowedRoots.`,
        { node, path: '/semanticChecks/allowedRoots' },
        { incomingEdges: 0, allowedRoots: [...allowed] },
        [`add the missing incoming edge to "${node}"`, `declare "${node}" in semanticChecks.allowedRoots if it is an intentional source`],
      ));
    }
  }

  if (checks.allowedTerminals !== undefined) {
    const allowed = new Set(checks.allowedTerminals);
    for (const [node, count] of outgoing) {
      if (count > 0 || allowed.has(node)) continue;
      diagnostics.push(diagnostic(
        'workflow/unexpected-terminal',
        `Workflow node "${node}" has no outgoing edge and is not declared in semanticChecks.allowedTerminals.`,
        { node, path: '/semanticChecks/allowedTerminals' },
        { outgoingEdges: 0, allowedTerminals: [...allowed] },
        [`add the missing outgoing edge from "${node}"`, `declare "${node}" in semanticChecks.allowedTerminals if it is an intentional sink`],
      ));
    }
  }

  const authoredEdges = new Set(asArray(workflow.edges).map((edge) => `${edge.from}\u0000${edge.to}`));
  for (const [index, relation] of asArray(checks.requiredEdges).entries()) {
    if (authoredEdges.has(`${relation.from}\u0000${relation.to}`)) continue;
    diagnostics.push(diagnostic(
      'workflow/required-edge',
      `Workflow semantic contract requires edge "${relation.from}" -> "${relation.to}", but no authored edge matches it.`,
      { from: relation.from, to: relation.to, path: `/semanticChecks/requiredEdges/${index}` },
      { authoredEdgeCount: asArray(workflow.edges).length },
      [`add an edge from "${relation.from}" to "${relation.to}" without deleting the semantic requirement`],
    ));
  }

  function reachable(from, to) {
    const visited = new Set([from]);
    const pending = [from];
    while (pending.length) {
      const current = pending.shift();
      if (current === to) return true;
      for (const next of adjacency.get(current) || []) {
        if (visited.has(next)) continue;
        visited.add(next);
        pending.push(next);
      }
    }
    return false;
  }

  for (const [index, relation] of asArray(checks.requiredPaths).entries()) {
    if (reachable(relation.from, relation.to)) continue;
    diagnostics.push(diagnostic(
      'workflow/required-path',
      `Workflow semantic contract requires a directed path from "${relation.from}" to "${relation.to}", but none exists.`,
      { from: relation.from, to: relation.to, path: `/semanticChecks/requiredPaths/${index}` },
      { reachableNodes: [...new Set([relation.from, ...(adjacency.get(relation.from) || [])])] },
      [`restore a directed path from "${relation.from}" to "${relation.to}" without weakening the semantic requirement`],
    ));
  }

  return diagnostics;
}

// Legend footprint and canvas width: one phase of the workflow compile, lifted
// out of compileWorkflowInternal so the caller reads as a sequence of steps.
const laneFrame = (workflow, lane) => ({
  ...lane,
  members: asArray(workflow.nodes).filter((node) => node.lane === lane.id).map((node) => node.id),
});
const groupFrame = (workflow, group) => ({
  ...group,
  members: asArray(workflow.nodes)
    .filter((node) => node.lane === group.lane && node.col >= group.fromCol && node.col <= group.toCol)
    .map((node) => node.id),
});

function workflowChangeReview(workflow) {
  return changeReviewFor({
    nodes: asArray(workflow.nodes),
    edges: asArray(workflow.edges),
    frames: [
      ...asArray(workflow.lanes).map((lane) => laneFrame(workflow, lane)),
      ...asArray(workflow.groups).map((group) => groupFrame(workflow, group)),
    ],
  });
}

function resolveWorkflowLegendFootprint(workflow, layout, changeReview) {
  const LEGEND_CATALOG = [
    'frontend',
    'backend',
    'security',
    'messagebus',
    'database',
    'cloud',
    'external',
  ].map((kind) => ({ kind, label: i18nText(workflow.meta.locale, `legend.workflow.${kind}`) }));
  const presentLegendKinds = new Set(asArray(workflow.nodes).map((node) => node.type));
  const workflowLegendEntries = [
    ...reviewLegendEntries(changeReview, resolveLegend(workflow.meta?.legend, LEGEND_CATALOG, presentLegendKinds), workflow.meta?.legend, LEGEND_CATALOG.map((entry) => entry.kind)),
    ...changeLegendEntries(changeReview, workflow.meta?.legend, workflow.meta.locale),
  ];
  const legendFootprintOptions = { fontSize: 7, itemGap: 7 };
  const oneRowLegendFootprint = legendFootprint(workflowLegendEntries, {
    ...legendFootprintOptions,
    width: Number.MAX_SAFE_INTEGER,
  });
  const naturalCanvasWidth = workflow.schema_version === 2
    ? Math.max(layout.defaultViewBoxWidth, oneRowLegendFootprint.minWidth + 40)
    : layout.defaultViewBoxWidth;
  if (Number.isFinite(layout.compactLaneWidth)) {
    const compactLaneWidth = Math.max(layout.compactLaneWidth, oneRowLegendFootprint.minWidth);
    const compactCanvasWidth = layout.laneX + compactLaneWidth + 16;
    // A long legend entry can widen the lane. Center the stack in the final
    // width only if centering needs less room than the established layout.
    if (compactCanvasWidth < naturalCanvasWidth) {
      layout.laneW = compactLaneWidth;
      const shift = layout.laneX + layout.laneW / 2 - layout.colXs[0];
      layout.colXs = layout.colXs.map(x => x + shift);
      layout.defaultViewBoxWidth = compactCanvasWidth;
      layout.compactFirstColumn = true;
    }
  }
  const minimumCanvasWidth = layout.compactFirstColumn ? layout.defaultViewBoxWidth : naturalCanvasWidth;
  const legendPackingWidth = Math.max(
    1,
    layout.compactFirstColumn ? layout.laneW : (workflow.schema_version === 2
      ? minimumCanvasWidth
      : (workflow.meta?.viewBox?.[0] ?? minimumCanvasWidth)) - 40,
  );
  const packedLegendFootprint = legendFootprint(workflowLegendEntries, {
    ...legendFootprintOptions,
    width: legendPackingWidth,
  });
  const legendExtraHeight = workflow.schema_version === 2
    ? packedLegendFootprint.extraHeight
    : 0;
  return {
    workflowLegendEntries,
    presentLegendKinds,
    legendPackingWidth,
    packedLegendFootprint,
    legendExtraHeight,
    minimumCanvasWidth,
  };
}

// Lane geometry: the canvas height, the lane lookups and the small position
// helpers every later phase reads. Lifted out of compileWorkflowInternal so the
// body reads as phases instead of one script.
function createWorkflowLaneGeometry(workflow, layout, legendExtraHeight, minimumCanvasWidth) {
  // Content is 680px wide (laneX + laneW); auto height fits the lanes plus legend.
  const autoHeight = layout.laneY
    + (layout.laneHeights?.reduce((total, height) => total + height, 0)
      ?? (workflow.lanes?.length || 1) * layout.laneH)
    + ((workflow.lanes?.length || 1) - 1) * layout.laneGap
    + 124
    + legendExtraHeight;
  const initialViewBox = workflow.meta?.viewBox || [minimumCanvasWidth, autoHeight];
  

  const laneIndex = new Map(asArray(workflow.lanes).map((lane, index) => [lane.id, index]));
  const laneLabels = new Map(asArray(workflow.lanes).map((lane) => [lane.id, lane.label]));

  function nodeContext(node) {
    const group = asArray(workflow.groups).find((candidate) => (
      candidate.lane === node.lane && node.col >= candidate.fromCol && node.col <= candidate.toCol
    ));
    const phase = asArray(workflow.phases).find((candidate) => (
      node.col >= candidate.fromCol && node.col <= candidate.toCol
    ));
    return [laneLabels.get(node.lane), group?.label, phase?.label].filter(Boolean).join(' › ')
      || i18nText(workflow.meta.locale, 'node.context.workflow');
  }

  function laneHeight(idOrIndex) {
    const index = typeof idOrIndex === 'number' ? idOrIndex : laneIndex.get(idOrIndex);
    return layout.laneHeights?.[index] ?? layout.laneH;
  }

  function laneGroupHeaderH(idOrIndex) {
    const index = typeof idOrIndex === 'number' ? idOrIndex : laneIndex.get(idOrIndex);
    return layout.groupHeaderHeights?.[index] ?? 0;
  }

  function laneGroupFooterH(idOrIndex) {
    const index = typeof idOrIndex === 'number' ? idOrIndex : laneIndex.get(idOrIndex);
    return layout.groupFooterHeights?.[index] ?? 0;
  }

  function laneTop(id) {
    const index = laneIndex.get(id);
    const precedingHeight = asArray(workflow.lanes).slice(0, index)
      .reduce((total, _lane, lanePosition) => total + laneHeight(lanePosition), 0);
    return layout.laneY + precedingHeight + index * layout.laneGap;
  }

  function lastLaneBottom() {
    return layout.laneY
      + asArray(workflow.lanes).reduce((total, _lane, index) => total + laneHeight(index), 0)
      + (workflow.lanes.length - 1) * layout.laneGap;
  }

  function legendY() {
    return lastLaneBottom() + 44 + legendExtraHeight;
  }

  return {
    autoHeight,
    initialViewBox,
    laneIndex,
    laneLabels,
    nodeContext,
    laneHeight,
    laneGroupHeaderH,
    laneGroupFooterH,
    laneTop,
    lastLaneBottom,
    legendY,
  };
}

// Node measurement: the measured node map and the text-fit sizes every later
// phase reads. Kept together so the compiler body reads as phases.
function measureWorkflowNodes(workflow, layout, laneGeometry) {
  const { laneHeight, laneGroupHeaderH, laneGroupFooterH, laneTop } = laneGeometry;
  function measureNode(node) {
    const width = node.width || (workflow.schema_version === 2 && automaticNodeWidths.get(node)) || layout.nodeW;
    const height = node.height || (node.tag ? 68 : layout.nodeH);
    const cx = layout.colXs[node.col];
    const groupHeaderH = laneGroupHeaderH(node.lane);
    const contentH = laneHeight(node.lane) - layout.laneTitleH
      - groupHeaderH - laneGroupFooterH(node.lane);
    const y = laneTop(node.lane) + layout.laneTitleH + groupHeaderH
      + (contentH - height) / 2 + (layout.nodeOffsets?.get(node.id) ?? node.yOffset ?? 0);
    return {
      ...node,
      width,
      height,
      x: cx - width / 2,
      y,
      cx,
      cy: y + height / 2
    };
  }

  // Font sizes for this renderer's node text; the fitting geometry is shared.
  const nodeTextFit = {
    labelPreferred: 11,
    labelMinimum: 9,
    sublabelPreferred: 8,
    sublabelMinimum: 6,
    tagPreferred: 7,
    tagMinimum: 6,
  };

  const nodes = new Map(asArray(workflow.nodes).map((node) => [node.id, measureNode(node)]));

  return { measureNode, nodeTextFit, nodes };
}

function measureWorkflowNodeText(node, nodeTextFit) {
  const problems = [];
  const secondaryProblems = [];
  const overflows = [];
  const estLabelW = textUnits(node.label) * 6.8;
  let ordinaryRequiredWidthPx = estLabelW - 6;
  const brandRail = measureBrandTopRailProblem(node, node.width, nodeTextFit.labelMinimum);
  if (brandRail) {
    problems.push(brandRail.message);
  } else if (estLabelW > node.width + 6) {
    const message = `Label "${node.label}" (~${Math.round(estLabelW)}px) is wider than component "${node.id}" (${node.width}px) — shorten the label or increase node.width.`;
    problems.push(message);
    overflows.push({ field: 'label', message, requiredWidthPx: Math.ceil(estLabelW - 6) });
  }
  const availableTextW = availableNodeTextWidth(node.width);
  for (const [field, value, minimum] of [
    ['Sublabel', node.sublabel, nodeTextFit.sublabelMinimum],
    ['Tag', node.tag, nodeTextFit.tagMinimum],
  ]) {
    if (!value) continue;
    const minimumW = minimumNodeTextWidth(value, minimum);
    if (minimumW > availableTextW) {
      const requiredWidth = minimumW + (node.width - availableTextW);
      ordinaryRequiredWidthPx = Math.max(ordinaryRequiredWidthPx, requiredWidth);
      const key = field.toLowerCase();
      const message = `${field} "${value}" needs ~${Math.ceil(minimumW)}px at the ${minimum}px legible minimum, but node "${node.id}" provides ${availableTextW}px — shorten the ${key} or increase node.width.`;
      problems.push(message);
      secondaryProblems.push(message);
      if (!brandRail) overflows.push({ field: key, message, requiredWidthPx: Math.ceil(requiredWidth) });
    }
  }
  return { problems, secondaryProblems, overflows, brandRail, ordinaryRequiredWidthPx: Math.ceil(ordinaryRequiredWidthPx) };
}

// Step indexes: where each edge and node sits on the main path. Lifted out so
// the compiler body keeps only the phases that read them.
function createWorkflowStepIndexes(workflow) {
  const mainPathSteps = new Map(asArray(workflow.mainPath).map((id, index) => [id, index]));
  const edgeSteps = new Map(asArray(workflow.edges).map((edge, index) => {
    const fromStep = mainPathSteps.get(edge.from);
    const toStep = mainPathSteps.get(edge.to);
    const mainStep = Number.isInteger(fromStep) && toStep === fromStep + 1 ? fromStep : null;
    return [edge, mainStep ?? asArray(workflow.mainPath).length + index];
  }));

  function nodeStep(node) {
    return mainPathSteps.get(node.id) ?? asArray(workflow.mainPath).length + asArray(workflow.nodes).findIndex((item) => item.id === node.id);
  }

  return { mainPathSteps, edgeSteps, nodeStep };
}

// Legacy capacity repair: the v1 column-capacity gate and the three fix
// verifiers it uses. They share the measured nodes, the layout and the fix
// acceptor, so they are built together and the body only calls the gate.
function createLegacyCapacityRepair({
  workflow,
  nodes,
  layout,
  discoverFixes,
  resolvedQualityProfile,
  authoredQualityProfile,
  nodeTextFit,
  acceptsFix,
}) {
    function verifiedLegacyAlternative(edge, from, to, requiredClearance) {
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
    const serializedWidths = widths.map((width) => Math.floor((width + 1e-9) * 100) / 100);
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
      const alternative = verifiedLegacyAlternative(edge, from, to, requiredDirectClearance);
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
        supportedFixes.push(`set node widths "${from.id}"=${Math.round(reducedWidths[0] * 100) / 100}px and "${to.id}"=${Math.round(reducedWidths[1] * 100) / 100}px`);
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

// Automatic side selection: which sides an automatic one-bend route leaves and
// enters. Uses the shared side cache and the readable candidate set, so both are
// passed in rather than captured.
function createAutomaticSideSelection({
  workflow,
  readableSideCache,
  readableAutomaticCandidateSet,
  compareCost,
  oneBendCrossLaneVia,
}) {
  function legacyAutomaticOneBendSides(edge, from, to) {
    const automaticRoute = !edge.via && (!edge.route || edge.route === 'auto');
    const automaticFrom = !edge.fromSide || edge.fromSide === 'auto';
    const automaticTo = !edge.toSide || edge.toSide === 'auto';
    if (!automaticRoute || !automaticFrom || !automaticTo || from.lane === to.lane) return null;
    if (from.cx === to.cx || from.cy === to.cy) return null;
    const verticalFrom = to.cy < from.cy ? 'top' : 'bottom';
    const horizontalTo = to.cx < from.cx ? 'right' : 'left';
    const horizontalFrom = to.cx < from.cx ? 'left' : 'right';
    const verticalTo = to.cy < from.cy ? 'bottom' : 'top';
    const candidates = [
      { fromSide: verticalFrom, toSide: horizontalTo },
      { fromSide: horizontalFrom, toSide: verticalTo },
    ];

    return candidates.find(({ fromSide, toSide }) => {
      const start = anchor(from, fromSide);
      const end = anchor(to, toSide);
      return oneBendCrossLaneVia(edge, start, end, fromSide, toSide);
    }) || null;
  }

  function readableAutomaticSides(edge, from, to) {
    const automaticRoute = !edge.via
      && edge.channelX === undefined
      && edge.channelY === undefined
      && (!edge.route || edge.route === 'auto');
    const authoredFrom = edge.fromSide && edge.fromSide !== 'auto' ? edge.fromSide : null;
    const authoredTo = edge.toSide && edge.toSide !== 'auto' ? edge.toSide : null;
    if (!automaticRoute || (authoredFrom && authoredTo)) return null;
    if (readableSideCache.has(edge)) return readableSideCache.get(edge);

    const preferred = [];
    const legacyPreferred = legacyAutomaticOneBendSides(edge, from, to);
    if (legacyPreferred) preferred.push(legacyPreferred);
    preferred.push({
      fromSide: authoredFrom || defaultFromSide(from, to),
      toSide: authoredTo || defaultToSide(from, to),
    });
    const sideOrder = ['right', 'bottom', 'left', 'top'];
    for (const fromSide of authoredFrom ? [authoredFrom] : sideOrder) {
      for (const toSide of authoredTo ? [authoredTo] : sideOrder) {
        preferred.push({ fromSide, toSide });
      }
    }

    const seen = new Set();
    const sidePairs = [];
    for (const candidate of preferred) {
      if (authoredFrom && candidate.fromSide !== authoredFrom) continue;
      if (authoredTo && candidate.toSide !== authoredTo) continue;
      const key = `${candidate.fromSide}:${candidate.toSide}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sidePairs.push(candidate);
    }

    const naturalFromSide = authoredFrom || defaultFromSide(from, to);
    const naturalToSide = authoredTo || defaultToSide(from, to);
    const planFor = (candidate, pairOrdinal) => {
      const start = anchor(from, candidate.fromSide);
      const end = anchor(to, candidate.toSide);
      return {
        start,
        end,
        planned: readableAutomaticCandidateSet(
          edge,
          from,
          to,
          start,
          end,
          candidate.fromSide,
          candidate.toSide,
          {
            ordinalOffset: pairOrdinal * 9,
            naturalFromSide,
            naturalToSide,
          },
        ),
      };
    };

    const primary = sidePairs[0];
    if (primary) {
      const { planned } = planFor(primary, 0);
      if (planned.candidates.length) {
        readableSideCache.set(edge, primary);
        return primary;
      }
    }

    const candidates = [];
    for (const [pairOrdinal, candidate] of sidePairs.entries()) {
      const { planned } = planFor(candidate, pairOrdinal);
      candidates.push(...planned.candidates.map((route) => ({ ...route, ...candidate })));
    }
    candidates.sort((left, right) => compareCost(left.cost, right.cost));
    if (candidates.length) {
      const selected = {
        fromSide: candidates[0].fromSide,
        toSide: candidates[0].toSide,
      };
      readableSideCache.set(edge, selected);
      return selected;
    }
    readableSideCache.set(edge, null);
    return null;
  }

  function automaticOneBendSides(edge, from, to) {
    return workflow.schema_version === 2
      ? readableAutomaticSides(edge, from, to)
      : legacyAutomaticOneBendSides(edge, from, to);
  }
  return { automaticOneBendSides };
}

function verifiedCandidateGeometry(candidate, verifyRenderedSvg) {
  if (!candidate.ok || (verifyRenderedSvg && !verifyRenderedSvg(candidate.svg))) return null;
  return candidate.measureRepairGeometry();
}

function preservesRepairGeometry(candidate, measureBaseline) {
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
    if (before.distance > MAX_PINNED_LABEL_ROUTE_DISTANCE) continue;
    if (after.distance > Math.max(16, before.distance + 2)
      || hasNewPinnedLabelCompetitor(index, { ...before, paths: baseline.paths },
        { ...after, paths: candidate.paths }, MAX_PINNED_LABEL_ROUTE_DISTANCE)) return false;
  }
  return true;
}

function compileWorkflowInternal({
  workflow: inputWorkflow,
  qualityProfile,
  sourceEvidence,
  verifyRenderedSvg,
  fixResults,
  discoverFixes = true,
  layoutFeedback = {},
  widthOverrides,
  baselineRouting,
} = {}) {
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
  const qualityResolvedWorkflow = resolvedQualityProfile && resolvedQualityProfile !== inputWorkflow.meta?.quality_profile
    ? { ...inputWorkflow, meta: { ...inputWorkflow.meta, quality_profile: resolvedQualityProfile } }
    : inputWorkflow;
  let inputDiagnostics = [];
  try {
    validateSchema('workflow', qualityResolvedWorkflow);
    validateCrossCollectionContracts('workflow', qualityResolvedWorkflow);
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
  const layout = workflow.schema_version === 2
    ? createReadableLayout(workflow, layoutFeedback)
    : createLegacyLayout();

const changeReview = workflowChangeReview(workflow);
const {
  workflowLegendEntries,
  presentLegendKinds,
  legendPackingWidth,
  packedLegendFootprint,
  legendExtraHeight,
  minimumCanvasWidth,
} = resolveWorkflowLegendFootprint(workflow, layout, changeReview);
const groupCaptionXs = workflow.schema_version === 2 && resolvedQualityProfile === 'showcase'
  && !preservesWorkflowAbsoluteGeometry(workflow)
  && !workflow.edges.some(edge => hasAuthoredRouteAssertions(edge)
    || edge.labelSegment !== undefined || edge.labelDx !== undefined || edge.labelDy !== undefined)
  ? placeGroupCaptions(workflow, layout.colXs) : new Map();

const laneGeometry = createWorkflowLaneGeometry(workflow, layout, legendExtraHeight, minimumCanvasWidth);
const {
  autoHeight,
  laneIndex,
  laneLabels,
  nodeContext,
  laneHeight,
  laneGroupHeaderH,
  laneGroupFooterH,
  laneTop,
  lastLaneBottom,
  legendY,
} = laneGeometry;
let viewBox = laneGeometry.initialViewBox;
let requiredViewBox = [...viewBox];
let renderedLaneWidth = layout.laneW;
let measuredPlanReady = false;

function workflowLegendLayout(obstacles = []) {
  return {
    x: layout.compactFirstColumn ? layout.laneX : 20,
    baselineY: legendY(),
    width: workflow.schema_version === 2 ? legendPackingWidth : viewBox[0] - 40,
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
    { kind: 'title', x, y: measured.titleY - 10, width: 48, height: 14 },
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

const { measureNode, nodeTextFit, nodes } = measureWorkflowNodes(workflow, layout, laneGeometry);

// Obstacles of the routing search are queried through a uniform grid instead of
// scanned: a candidate can only fail an obstacle its own box can reach.
const OBSTACLE_CELL = 160;

const obstacleGrid = createSpatialGrid(OBSTACLE_CELL);
let rightmostNodeEdge = 0;
for (const node of nodes.values()) {
  obstacleGrid.insert(rectToBounds(node), { kind: 'node', node, bounds: rectToBounds(node) });
  rightmostNodeEdge = Math.max(rightmostNodeEdge, node.x + node.width);
}
let rightmostRoutedEdge = Number.NEGATIVE_INFINITY;

// Routed endpoints per node, so the port search reads only the routes that touch
// the node instead of walking every routed path.
const nodeRoutes = new Map();

function workflowCompositionFrames() {
  const frames = [];
  for (const [index, lane] of asArray(workflow.lanes).entries()) {
    const y = laneTop(lane.id);
    const height = laneHeight(index);
    frames.push({ id: `lane-${index}`, label: lane.label, kind: 'lane', x: layout.laneX, y, width: layout.laneW, height, radius: 10 });
    if (lane.variant === 'exception') {
      frames.push({ id: `lane-${index}-exception`, label: `${lane.label} exception`, kind: 'exception-lane', x: layout.laneX + 6, y: y + 6, width: layout.laneW - 12, height: height - 12, radius: 8 });
    }
  }
  for (const [index, group] of asArray(workflow.groups).entries()) {
    const span = groupSpan(group);
    frames.push({
      id: `group-${index}`,
      label: group.label,
      kind: 'group',
      x: span.x,
      y: laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET,
      width: span.width,
      height: workflow.schema_version === 2
        ? laneHeight(group.lane) - layout.laneTitleH
          - GROUP_FRAME_TOP_INSET - GROUP_FRAME_BOTTOM_INSET
        : layout.laneH - layout.laneTitleH - 16,
      radius: 9,
    });
  }
  return frames;
}

function workflowSceneLabelObstacles() {
  const obstacles = [];
  for (const [index, lane] of asArray(workflow.lanes).entries()) {
    const prefix = lane.variant === 'exception' ? 'EX' : String(index + 1).padStart(2, '0');
    const label = `${prefix} / ${lane.label}`;
    obstacles.push({
      kind: 'lane-header',
      id: lane.id,
      x: layout.laneX + 14,
      y: laneTop(lane.id) + 12,
      width: textUnits(label) * 6.2,
      height: 14,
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
      y: 27,
      width: span.width,
      height: 16,
    });
  }
  for (const group of asArray(workflow.groups)) {
    if (!laneIndex.has(group.lane)
      || !Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
      || group.fromCol < 0 || group.toCol >= layout.colXs.length || group.fromCol > group.toCol) continue;
    const frameY = laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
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

  // Cache verified candidate geometry across layout and routing retries. The
  // baseline can move between retries, so compare it with the candidate here.
  function acceptsFix(mutator) {
    if (!discoverFixes) return false;
    const candidate = cloneWorkflowForRepair(workflow);
    mutator(candidate);
    // Mutators address the canonical order. Restore source indexes so an
    // edit that changes the sort order still compares the same edge pairs.
    const authoredEdges = [];
    workflow.edges.forEach((edge, index) => {
      authoredEdges[sourceIndexes.edges.get(edge)] = candidate.edges[index];
    });
    candidate.edges = authoredEdges;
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
  resolvedQualityProfile,
  authoredQualityProfile,
  nodeTextFit,
  acceptsFix,
});

function verifiedEdgeFix(edge, message, mutator) {
  const edgeIndex = workflow.edges.indexOf(edge);
  if (edgeIndex < 0) return null;
  const accepted = acceptsFix((document) => mutator(document.edges[edgeIndex], document));
  return accepted ? message : null;
}

function verifiedAutomaticRouteFix(edge, { clearSides = false } = {}) {
  const edgeName = workflowEdgeName(edge);
  return verifiedEdgeFix(
    edge,
    clearSides
      ? `remove explicit route geometry and endpoint sides from edge "${edgeName}" so readable-v2 can use its verified automatic candidate`
      : `remove explicit route geometry from edge "${edgeName}" so readable-v2 can use its verified automatic candidate`,
    (candidate) => {
      delete candidate.via;
      delete candidate.channelX;
      delete candidate.channelY;
      delete candidate.route;
      if (clearSides) {
        delete candidate.fromSide;
        delete candidate.toSide;
      }
    },
  );
}

function authoredPinEvidence(edge, field) {
  const authoredEdgeIndex = sourceIndexes.edges.get(edge);
  const value = Array.isArray(edge[field])
    ? edge[field].map((item) => (Array.isArray(item) ? [...item] : item))
    : edge[field];
  return {
    edge: workflowEdgeName(edge),
    field,
    ...(Number.isInteger(authoredEdgeIndex) ? { path: `/edges/${authoredEdgeIndex}/${field}` } : {}),
    value,
  };
}

function combinations(values, size, start = 0, prefix = [], output = []) {
  if (prefix.length === size) {
    output.push([...prefix]);
    return output;
  }
  for (let index = start; index <= values.length - (size - prefix.length); index += 1) {
    prefix.push(values[index]);
    combinations(values, size, index + 1, prefix, output);
    prefix.pop();
  }
  return output;
}

function verifiedPinRemovalAlternatives(edge, fields, reason) {
  if (!discoverFixes) return { removalSets: [], supportedFixes: [] };
  const edgeIndex = workflow.edges.indexOf(edge);
  if (edgeIndex < 0) return { removalSets: [], supportedFixes: [] };
  const uniqueFields = [...new Set(fields.filter((field) => edge[field] !== undefined))];
  for (let size = 1; size <= uniqueFields.length; size += 1) {
    const removalSets = combinations(uniqueFields, size).filter((fieldSet) => (
      acceptsFix((document) => {
        for (const field of fieldSet) delete document.edges[edgeIndex][field];
      })
    ));
    if (!removalSets.length) continue;
    const edgeName = workflowEdgeName(edge);
    return {
      removalSets,
      supportedFixes: removalSets.map((fieldSet) => (
        `remove ${fieldSet.join(' and ')} from edge "${edgeName}" ${reason}`
      )),
    };
  }
  return { removalSets: [], supportedFixes: [] };
}

function conflictPinsFromRemovalSets(edge, removalSets, fallbackFields = []) {
  const fields = removalSets.length
    ? [...new Set(removalSets.flat())]
    : [...new Set(fallbackFields)];
  return fields.map((field) => authoredPinEvidence(edge, field));
}

function authoredRouteAssertionFields(edge) {
  return [
    ...(Array.isArray(edge?.via) ? ['via'] : []),
    ...(edge?.channelX !== undefined ? ['channelX'] : []),
    ...(edge?.channelY !== undefined ? ['channelY'] : []),
    ...(edge?.route && edge.route !== 'auto' ? ['route'] : []),
    ...(edge?.fromSide && edge.fromSide !== 'auto' ? ['fromSide'] : []),
    ...(edge?.toSide && edge.toSide !== 'auto' ? ['toSide'] : []),
  ];
}

function hasAuthoredRouteAssertions(edge) {
  return authoredRouteAssertionFields(edge).length > 0;
}

function verifiedPinReferenceAlternatives(candidateRefs, reason) {
  const seenRefs = new Set();
  const refs = candidateRefs.filter(({ edge, edgeIndex, field }) => {
    if (edgeIndex < 0 || edge?.[field] === undefined) return false;
    const key = `${edgeIndex}:${field}`;
    if (seenRefs.has(key)) return false;
    seenRefs.add(key);
    return true;
  });
  const fallbackPins = refs.map(({ edge, field }) => authoredPinEvidence(edge, field));
  if (!discoverFixes) {
    return {
      removalSets: [], conflictingRefs: refs, conflictingPins: fallbackPins, repairs: [], supportedFixes: [],
    };
  }

  for (let size = 1; size <= refs.length; size += 1) {
    const removalSets = combinations(refs, size).filter((removalSet) => (
      acceptsFix((document) => {
        for (const { edgeIndex, field } of removalSet) delete document.edges[edgeIndex][field];
      })
    ));
    if (!removalSets.length) continue;
    const conflictingRefs = [];
    const conflictingPins = [];
    const seenPins = new Set();
    for (const removalSet of removalSets) {
      for (const { edge, field } of removalSet) {
        const key = `${workflow.edges.indexOf(edge)}:${field}`;
        if (seenPins.has(key)) continue;
        seenPins.add(key);
        conflictingRefs.push({ edge, edgeIndex: workflow.edges.indexOf(edge), field });
        conflictingPins.push(authoredPinEvidence(edge, field));
      }
    }
    const repairs = removalSets.map((removalSet) => {
      const grouped = [];
      for (const ref of removalSet) {
        let group = grouped.find(({ edge }) => edge === ref.edge);
        if (!group) {
          group = { edge: ref.edge, fields: [] };
          grouped.push(group);
        }
        group.fields.push(ref.field);
      }
      const removals = grouped.map(({ edge, fields }) => (
        `remove ${fields.join(' and ')} from edge "${workflowEdgeName(edge)}"`
      ));
      return { removalSet, message: `${removals.join(' and ')} ${reason}` };
    });
    return {
      removalSets,
      conflictingRefs,
      conflictingPins,
      repairs,
      supportedFixes: repairs.map(({ message }) => message),
    };
  }
  return {
    removalSets: [], conflictingRefs: refs, conflictingPins: fallbackPins, repairs: [], supportedFixes: [],
  };
}

function verifiedRoutePairPinAlternatives(leftEdge, rightEdge, reason) {
  const refs = [leftEdge, rightEdge].flatMap((edge) => {
    const edgeIndex = workflow.edges.indexOf(edge);
    return authoredRouteAssertionFields(edge).map((field) => ({ edge, edgeIndex, field }));
  });
  return verifiedPinReferenceAlternatives(refs, reason);
}

function verifiedLabelRoutePinAlternatives(labelEdge, routeEdge) {
  const refs = [];
  const labelEdgeIndex = workflow.edges.indexOf(labelEdge);
  if (Array.isArray(labelEdge?.labelAt)) {
    refs.push({ edge: labelEdge, edgeIndex: labelEdgeIndex, field: 'labelAt' });
  }
  const routeEdgeIndex = workflow.edges.indexOf(routeEdge);
  for (const field of authoredRouteAssertionFields(routeEdge)) {
    refs.push({ edge: routeEdge, edgeIndex: routeEdgeIndex, field });
  }
  return verifiedPinReferenceAlternatives(
    refs,
    Array.isArray(labelEdge?.labelAt)
      ? 'so readable-v2 can replan the remaining authored label-route pins'
      : 'so readable-v2 can replan the remaining authored route assertions',
  );
}

function verifiedLabelPairPinAlternatives(leftEdge, rightEdge) {
  return verifiedPinReferenceAlternatives(
    [leftEdge, rightEdge].flatMap((edge) => (
      Array.isArray(edge?.labelAt)
        ? [{ edge, edgeIndex: workflow.edges.indexOf(edge), field: 'labelAt' }]
        : []
    )),
    'so readable-v2 can replan the remaining authored label pins',
  );
}

function verifiedRepairsWithLabelNudges(alternatives) {
  return alternatives.repairs.flatMap(({ removalSet, message }) => {
    if (removalSet.length !== 1 || removalSet[0].field !== 'labelAt') return [message];
    const nudges = verifiedLabelAtAlternatives(removalSet[0].edge);
    return nudges.length ? nudges : [message];
  });
}

function throwExplicitPinConflict(edge, invariant, evidence, supportedFixes = []) {
  const message = `Workflow edge "${workflowEdgeName(edge)}" has explicit geometry that violates ${invariant}.`;
  const [onlyPin] = asArray(evidence?.conflictingPins);
  const authoredEdgeIndex = sourceIndexes.edges.get(edge);
  const pinPath = asArray(evidence?.conflictingPins).length === 1
    && Number.isInteger(authoredEdgeIndex)
    && onlyPin?.field
    ? onlyPin.path || `/edges/${authoredEdgeIndex}/${onlyPin.field}`
    : null;
  throwDiagnosticError(message, [{
    code: 'workflow/explicit-pin-conflict',
    severity: 'error',
    message,
    subject: {
      diagramType: 'workflow',
      edge: edge.id ?? null,
      from: edge.from,
      to: edge.to,
      ...(pinPath ? { path: pinPath } : {}),
    },
    evidence: { invariant, ...evidence },
    supportedFixes: supportedFixes.filter(Boolean),
  }]);
}

function hasAbsoluteRoutePins(edge) {
  return Array.isArray(edge?.via)
    || edge?.channelX !== undefined
    || edge?.channelY !== undefined;
}

function presentRouteGeometryFields(edge) {
  return [
    ...(Array.isArray(edge?.via) ? ['via'] : []),
    ...(edge?.channelX !== undefined ? ['channelX'] : []),
    ...(edge?.channelY !== undefined ? ['channelY'] : []),
  ];
}

function verifiedRouteGeometryPinAlternatives(
  edge,
  reason = 'so readable-v2 can replan the remaining explicit route assertions',
) {
  const edgeIndex = workflow.edges.indexOf(edge);
  return verifiedPinReferenceAlternatives(
    authoredRouteAssertionFields(edge).map((field) => ({ edge, edgeIndex, field })),
    reason,
  );
}

function properOrthogonalIntersection(leftStart, leftEnd, rightStart, rightEnd) {
  const leftOrientation = segmentOrientation(leftStart, leftEnd);
  const rightOrientation = segmentOrientation(rightStart, rightEnd);
  if (leftOrientation === rightOrientation
    || leftOrientation === 'diagonal'
    || rightOrientation === 'diagonal') return null;
  const horizontalStart = leftOrientation === 'horizontal' ? leftStart : rightStart;
  const horizontalEnd = leftOrientation === 'horizontal' ? leftEnd : rightEnd;
  const verticalStart = leftOrientation === 'vertical' ? leftStart : rightStart;
  const verticalEnd = leftOrientation === 'vertical' ? leftEnd : rightEnd;
  const point = [verticalStart[0], horizontalStart[1]];
  const epsilon = 0.0001;
  const insideHorizontal = point[0] > Math.min(horizontalStart[0], horizontalEnd[0]) + epsilon
    && point[0] < Math.max(horizontalStart[0], horizontalEnd[0]) - epsilon;
  const insideVertical = point[1] > Math.min(verticalStart[1], verticalEnd[1]) + epsilon
    && point[1] < Math.max(verticalStart[1], verticalEnd[1]) - epsilon;
  return insideHorizontal && insideVertical ? point : null;
}

function verifiedLabelAtAlternatives(edge) {
  if (!Array.isArray(edge.labelAt)) return [];
  const [x, y] = edge.labelAt;
  return [
    [0, 24], [0, -24], [24, 0], [-24, 0],
    [0, 48], [0, -48], [48, 0], [-48, 0],
  ].map(([dx, dy]) => {
    const next = [x + dx, y + dy];
    return verifiedEdgeFix(
      edge,
      `set labelAt on edge "${workflowEdgeName(edge)}" to [${next[0]}, ${next[1]}]`,
      (candidate) => { candidate.labelAt = next; },
    );
  }).filter(Boolean);
}

function verifiedLabelAtNudge(edge) {
  const [alternative] = verifiedLabelAtAlternatives(edge);
  if (alternative) return alternative;
  return verifiedEdgeFix(
    edge,
    `remove labelAt from edge "${workflowEdgeName(edge)}" so readable-v2 can use verified automatic label placement`,
    (candidate) => { delete candidate.labelAt; },
  );
}

function throwReadableLabelRoutePinConflict(hit, routePoints = null) {
  const labelEdge = hit.labelRelation;
  const routeEdge = hit.otherRelation;
  const labelPinned = Array.isArray(labelEdge?.labelAt);
  const routePinned = hasAuthoredRouteAssertions(routeEdge);
  if (!labelPinned && !routePinned) return false;
  const alternatives = verifiedLabelRoutePinAlternatives(labelEdge, routeEdge);
  const labelNudges = labelPinned && discoverFixes ? verifiedLabelAtAlternatives(labelEdge) : [];
  // A passing replacement proves the label pin is causal even if its removal
  // recreates the collision under the ordinary automatic reservation policy.
  const conflictingRefs = labelNudges.length
    && !alternatives.conflictingRefs.some(({ edge, field }) => edge === labelEdge && field === 'labelAt')
    ? [{ edge: labelEdge, edgeIndex: workflow.edges.indexOf(labelEdge), field: 'labelAt' }, ...alternatives.conflictingRefs]
    : alternatives.conflictingRefs;
  const supportedFixes = [
    ...labelNudges,
    ...alternatives.repairs.filter(({ removalSet }) => (
      !labelNudges.length || removalSet.length !== 1 || removalSet[0].field !== 'labelAt'
    )).map(({ message }) => message),
  ];
  const actualRoutePoints = routePoints
    || pathCache.get(routeEdge)?.points
    || pathFor(routeEdge).points;
  const diagnosticEdge = conflictingRefs[0]?.edge
    || (labelPinned ? labelEdge : routeEdge);
  throwExplicitPinConflict(diagnosticEdge, 'explicit label-route clearance', {
    conflictingPins: conflictingRefs.map(({ edge, field }) => authoredPinEvidence(edge, field)),
    ...(labelPinned ? { labelAt: [...labelEdge.labelAt] } : {}),
    labelRect: {
      x: hit.rect.x,
      y: hit.rect.y,
      width: hit.rect.width,
      height: hit.rect.height,
    },
    collidedRoute: {
      edge: routeEdge.id || `${routeEdge.from}->${routeEdge.to}`,
      from: routeEdge.from,
      to: routeEdge.to,
      points: actualRoutePoints.map((point) => [...point]),
    },
    routeSegmentIndex: hit.segmentIndex,
    routeSegment: { from: [...hit.start], to: [...hit.end] },
    clearancePx: Math.round(hit.clearance * 10) / 10,
    minimumPx: hit.threshold,
  }, supportedFixes);
  return true;
}

function throwReadableLabelLabelPinConflict(left, right) {
  const leftEdge = left.relation;
  const rightEdge = right.relation;
  const pinnedEdges = [leftEdge, rightEdge].filter((edge) => Array.isArray(edge?.labelAt));
  if (!pinnedEdges.length) return false;
  const alternatives = verifiedLabelPairPinAlternatives(leftEdge, rightEdge);
  const causalLabelEdges = [...new Set(alternatives.conflictingRefs.map(({ edge }) => edge))];
  const diagnosticEdge = causalLabelEdges[0] || pinnedEdges[0];
  throwExplicitPinConflict(diagnosticEdge, 'explicit label-label clearance', {
    conflictingPins: alternatives.conflictingPins,
    labelRects: [left, right].map((rect) => ({
      edge: rect.relation.id ?? null,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    })),
    minimumGapPx: -2,
  }, verifiedRepairsWithLabelNudges(alternatives));
  return true;
}

function classifyFailedAutomaticCandidatePins(edge, rawCandidates) {
  const relationIndex = workflow.edges.indexOf(edge);
  const priorRoutes = [...pathCache.entries()]
    .filter(([otherEdge]) => otherEdge !== edge)
    .map(([relation, routed]) => ({
      relation,
      relationIndex: workflow.edges.indexOf(relation),
      points: routed.points,
    }));
  if (!priorRoutes.length) return;
  const priorLabels = priorRoutes.map(({ relation, relationIndex }) => (
    labelRectFor(relation, relationIndex)
  )).filter(Boolean);

  for (const { points } of rawCandidates) {
    const candidateRect = candidateLabelRect(edge, points);
    const candidateLabel = candidateRect
      ? { ...candidateRect, relation: edge, relationIndex, label: edge.label }
      : null;
    if (candidateLabel) {
      const priorLabel = priorLabels.find((otherLabel) => (
        rectsOverlap(candidateLabel, otherLabel, -2)
        && (Array.isArray(edge.labelAt) || Array.isArray(otherLabel.relation?.labelAt))
      ));
      if (priorLabel) throwReadableLabelLabelPinConflict(candidateLabel, priorLabel);

      const labelRouteHit = collectLabelRouteClearance({
        labels: [candidateLabel],
        routedRelations: priorRoutes,
        threshold: 4,
      }).find((hit) => (
        Array.isArray(edge.labelAt) || hasAbsoluteRoutePins(hit.otherRelation)
      ));
      if (labelRouteHit) {
        const collidedRoute = priorRoutes.find(({ relation }) => relation === labelRouteHit.otherRelation);
        throwReadableLabelRoutePinConflict(labelRouteHit, collidedRoute?.points);
      }
    }

    const reverseHit = collectLabelRouteClearance({
      labels: priorLabels,
      routedRelations: [{ relation: edge, relationIndex, points }],
      threshold: 4,
    }).find((hit) => Array.isArray(hit.labelRelation?.labelAt));
    if (reverseHit) throwReadableLabelRoutePinConflict(reverseHit, points);
  }
}

function validateReadablePairwisePinConflicts() {
  const labels = workflow.edges.map((edge, relationIndex) => (
    labelRectFor(edge, relationIndex)
  )).filter(Boolean);
  const routedRelations = workflow.edges.map((edge, relationIndex) => (
    nodes.has(edge.from) && nodes.has(edge.to)
      ? { relation: edge, relationIndex, points: pathFor(edge).points }
      : null
  )).filter(Boolean);

  const labelRouteHit = collectLabelRouteClearance({
    labels,
    routedRelations,
    threshold: 4,
  }).find((hit) => (
    Array.isArray(hit.labelRelation?.labelAt) || hasAuthoredRouteAssertions(hit.otherRelation)
  ));
  if (labelRouteHit) throwReadableLabelRoutePinConflict(labelRouteHit);

  for (let leftIndex = 0; leftIndex < labels.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < labels.length; rightIndex += 1) {
      const left = labels[leftIndex];
      const right = labels[rightIndex];
      if (!rectsOverlap(left, right, -2)) continue;
      throwReadableLabelLabelPinConflict(left, right);
    }
  }

  const requestedProfile = workflow.meta?.quality_profile;
  if (requestedProfile !== 'showcase') return;
  for (let leftIndex = 0; leftIndex < routedRelations.length; leftIndex += 1) {
    const left = routedRelations[leftIndex];
    for (let rightIndex = leftIndex + 1; rightIndex < routedRelations.length; rightIndex += 1) {
      const right = routedRelations[rightIndex];
      const leftPinned = hasAuthoredRouteAssertions(left.relation);
      const rightPinned = hasAuthoredRouteAssertions(right.relation);
      if (!leftPinned && !rightPinned) continue;
      if ([left.relation.from, left.relation.to].some((id) => (
        id === right.relation.from || id === right.relation.to
      ))) continue;
      const leftAnalysis = forwardCollinearAnalysisSegments(left.points);
      const rightAnalysis = forwardCollinearAnalysisSegments(right.points);
      for (const leftSegment of leftAnalysis) {
        for (const rightSegment of rightAnalysis) {
          const point = properOrthogonalIntersection(
            leftSegment.start,
            leftSegment.end,
            rightSegment.start,
            rightSegment.end,
          );
          if (!point) continue;
          const leftSourceIndex = sourceSegmentIndexAtPoint(leftSegment, point);
          const rightSourceIndex = sourceSegmentIndexAtPoint(rightSegment, point);
          const leftSource = {
            from: left.points[leftSourceIndex],
            to: left.points[leftSourceIndex + 1],
          };
          const rightSource = {
            from: right.points[rightSourceIndex],
            to: right.points[rightSourceIndex + 1],
          };
          const alternatives = verifiedRoutePairPinAlternatives(
            left.relation,
            right.relation,
            'so readable-v2 can replan the remaining authored route assertions',
          );
          const diagnosticEdge = leftPinned ? left.relation : right.relation;
          throwExplicitPinConflict(diagnosticEdge, 'explicit route-route crossing', {
            conflictingPins: alternatives.conflictingPins,
            point,
            segmentIndex: leftSourceIndex,
            otherSegmentIndex: rightSourceIndex,
            routeSegments: [
              { edge: left.relation.id ?? null, from: [...leftSegment.start], to: [...leftSegment.end] },
              { edge: right.relation.id ?? null, from: [...rightSegment.start], to: [...rightSegment.end] },
            ],
            sourceRouteSegments: [
              { edge: left.relation.id ?? null, from: [...leftSource.from], to: [...leftSource.to] },
              { edge: right.relation.id ?? null, from: [...rightSource.from], to: [...rightSource.to] },
            ],
          }, alternatives.supportedFixes);
        }
      }
    }
  }

  const corridorHit = collectAmbiguousCorridors({
    routedRelations,
    minOverlapPx: 8,
  }).find((hit) => (
    hasAuthoredRouteAssertions(hit.left.relation)
    || hasAuthoredRouteAssertions(hit.right.relation)
  ));
  if (corridorHit) {
    const leftSegment = {
      from: corridorHit.left.points[corridorHit.leftSegment],
      to: corridorHit.left.points[corridorHit.leftSegment + 1],
    };
    const rightSegment = {
      from: corridorHit.right.points[corridorHit.rightSegment],
      to: corridorHit.right.points[corridorHit.rightSegment + 1],
    };
    const leftPinned = hasAuthoredRouteAssertions(corridorHit.left.relation);
    const alternatives = verifiedRoutePairPinAlternatives(
      corridorHit.left.relation,
      corridorHit.right.relation,
      'so readable-v2 can replan the remaining authored route assertions',
    );
    const diagnosticEdge = leftPinned ? corridorHit.left.relation : corridorHit.right.relation;
    throwExplicitPinConflict(diagnosticEdge, 'explicit route-route corridor clearance', {
      conflictingPins: alternatives.conflictingPins,
      segmentIndex: corridorHit.leftSegment,
      otherSegmentIndex: corridorHit.rightSegment,
      routeSegments: [
        {
          edge: corridorHit.left.relation.id ?? null,
          from: [...leftSegment.from],
          to: [...leftSegment.to],
        },
        {
          edge: corridorHit.right.relation.id ?? null,
          from: [...rightSegment.from],
          to: [...rightSegment.to],
        },
      ],
      overlapStart: [...corridorHit.overlapStart],
      overlapEnd: [...corridorHit.overlapEnd],
      overlapLengthPx: corridorHit.overlapLength,
      minimumClearancePx: 8,
    }, alternatives.supportedFixes);
  }
}

const READABLE_PRESET_PIN_FIELDS = Object.freeze({
  straight: [],
  drop: ['channelY'],
  'outside-right': ['channelX'],
  'return-left': ['channelX'],
  'bottom-channel': ['channelY'],
  'up-channel': ['channelY'],
});

function presentChannelPins(edge) {
  return ['channelX', 'channelY'].filter((field) => edge[field] !== undefined);
}

function validateReadableRouteControls(edge) {
  const channelPins = presentChannelPins(edge);
  const preset = edge.route || 'auto';
  if (preset === 'auto') return;
  const allowedPins = new Set(READABLE_PRESET_PIN_FIELDS[preset] || []);
  const conflictingPins = channelPins.filter((field) => !allowedPins.has(field));
  if (!conflictingPins.length) return;
  const edgeIndex = workflow.edges.indexOf(edge);
  const alternatives = verifiedPinReferenceAlternatives([
    { edge, edgeIndex, field: 'route' },
    ...conflictingPins.map((field) => ({ edge, edgeIndex, field })),
  ], 'and keep the remaining verified route assertions');
  throwExplicitPinConflict(edge, 'route preset compatibility', {
    route: preset,
    allowedPins: [...allowedPins],
    conflictingPins: alternatives.conflictingPins,
  }, alternatives.supportedFixes);
}

function segmentOrientation(start, end) {
  if (Math.abs(start[0] - end[0]) <= 0.0001) return 'vertical';
  if (Math.abs(start[1] - end[1]) <= 0.0001) return 'horizontal';
  return 'diagonal';
}

function routeSegments(points) {
  return points.slice(0, -1).map((start, index) => ({
    start,
    end: points[index + 1],
    orientation: segmentOrientation(start, points[index + 1]),
  }));
}

function endpointSideIsHonored(points, side, endpoint) {
  if (!side || side === 'auto' || points.length < 2) return true;
  const source = endpoint === 'source';
  const from = source ? points[0] : points.at(-2);
  const to = source ? points[1] : points.at(-1);
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  if (source) {
    if (side === 'right') return dx > 0 && Math.abs(dy) <= 0.0001;
    if (side === 'left') return dx < 0 && Math.abs(dy) <= 0.0001;
    if (side === 'bottom') return dy > 0 && Math.abs(dx) <= 0.0001;
    if (side === 'top') return dy < 0 && Math.abs(dx) <= 0.0001;
    return false;
  }
  if (side === 'right') return dx < 0 && Math.abs(dy) <= 0.0001;
  if (side === 'left') return dx > 0 && Math.abs(dy) <= 0.0001;
  if (side === 'bottom') return dy < 0 && Math.abs(dx) <= 0.0001;
  if (side === 'top') return dy > 0 && Math.abs(dx) <= 0.0001;
  return false;
}

function corridorTopologyMatches(points, axis, coordinate) {
  const collapsed = normalizeRoutePoints(points.map((point) => [...point]));
  const start = collapsed[0];
  const end = collapsed.at(-1);
  const via = axis === 'x'
    ? [[coordinate, start[1]], [coordinate, end[1]]]
    : [[start[0], coordinate], [end[0], coordinate]];
  const expected = joinRoutePoints(start, via, end);
  const actualPattern = routeSegments(collapsed).map(({ orientation }) => orientation);
  const expectedPattern = routeSegments(expected).map(({ orientation }) => orientation);
  return actualPattern.length === expectedPattern.length
    && actualPattern.every((orientation, index) => orientation === expectedPattern[index])
    && routeContainsChannelPin(
      collapsed,
      axis === 'x' ? 'channelX' : 'channelY',
      coordinate,
    );
}

function routeMatchesPresetFamily(preset, points, from, to) {
  const collapsed = normalizeRoutePoints(points.map((point) => [...point]));
  const segments = routeSegments(collapsed);
  if (preset === 'straight') return collapsed.length === 2;
  if (preset === 'drop') {
    if (from.lane === to.lane) return false;
    if (collapsed.length === 2 && segments[0]?.orientation === 'vertical') return true;
    const upper = from.cy <= to.cy ? from : to;
    const lower = upper === from ? to : from;
    return segments.some(({ start, orientation }) => (
      orientation === 'horizontal'
      && start[1] >= upper.y + upper.height - 0.0001
      && start[1] <= lower.y + 0.0001
      && corridorTopologyMatches(points, 'y', start[1])
    ));
  }
  if (preset === 'outside-right' || preset === 'return-left') {
    const boundary = preset === 'outside-right'
      ? Math.max(from.x + from.width, to.x + to.width)
      : Math.min(from.x, to.x);
    return segments.some(({ start, orientation }) => (
      orientation === 'vertical'
      && (preset === 'outside-right'
        ? start[0] > boundary + 0.0001
        : start[0] < boundary - 0.0001)
      && corridorTopologyMatches(points, 'x', start[0])
    ));
  }
  if (preset === 'bottom-channel' || preset === 'up-channel') {
    const boundary = preset === 'bottom-channel'
      ? Math.max(from.y + from.height, to.y + to.height)
      : Math.min(from.y, to.y);
    return segments.some(({ start, orientation }) => (
      orientation === 'horizontal'
      && (preset === 'bottom-channel'
        ? start[1] > boundary + 0.0001
        : start[1] < boundary - 0.0001)
      && corridorTopologyMatches(points, 'y', start[1])
    ));
  }
  return false;
}

function routeContainsChannelPin(points, field, value) {
  return points.slice(0, -1).some((start, index) => {
    const end = points[index + 1];
    if (field === 'channelX') {
      return start[0] === value
        && end[0] === value
        && Math.abs(end[1] - start[1]) > 0.0001;
    }
    return start[1] === value
      && end[1] === value
      && Math.abs(end[0] - start[0]) > 0.0001;
  });
}

function clearStraightAutomaticPlan(edge) {
  if (!independentAutomaticRoute(edge) || edge.from === edge.to) return null;
  // A return must not reserve the shared facing corridor before its main
  // relationship. It can still use a clear straight route in ordinary routing.
  if (edge.role !== 'main' && workflow.edges.some(other => (
    other.role === 'main' && other.from === edge.to && other.to === edge.from
    && !pathCache.has(other)
  ))) return null;
  // Relative label pins are not absolute, but they still participate in
  // placed-label conflict evidence. Reserving a straight path for them first
  // can change which edge owns the corridor and scramble supportedFixes.
  if (edge.labelDx !== undefined || edge.labelDy !== undefined || edge.labelSegment !== undefined) {
    return null;
  }
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  const start = anchor(from, defaultFromSide(from, to));
  const end = anchor(to, defaultToSide(from, to));
  const aligned = Math.abs(start[0] - end[0]) < 0.0001 || Math.abs(start[1] - end[1]) < 0.0001;
  if (!aligned || !routeClearsUnrelatedNodes(edge, [start, end])) return null;
  // Facing centres are only a cheap filter. Port selection, labels and route
  // costs can still select a bent route; reserving that route first would let
  // a long branch displace a shorter one. Preview the ordinary planner and
  // reserve only its selected straight route, without registering obstacles.
  const hadSides = readableSideCache.has(edge);
  const previousSides = readableSideCache.get(edge);
  try {
    const plan = withDiagnosticRecordingSuppressed(() => readableAutomaticRoute(
      edge, from, to, edgeSides(edge), automaticPorts.get(edge),
    ));
    return plan.points.length === 2 ? plan : null;
  } catch (error) {
    // A preview does not own layout feedback or failure diagnostics. Let the
    // ordinary routing order establish them with its complete preceding scene.
    if (error instanceof WorkflowLayoutFeedback || Array.isArray(error?.archifyDiagnostics)) return null;
    throw error;
  } finally {
    if (hadSides) readableSideCache.set(edge, previousSides);
    else readableSideCache.delete(edge);
  }
}

function validateReadablePinnedGeometry() {
  if (workflow.schema_version !== 2) return;
  // Reserve absolute geometry at contested nodes before automatic routing,
  // independently of IDs. Unrelated routes retain their diagnostic ordering.
  for (const edge of workflow.edges) {
    if (!hasAbsoluteRoutePins(edge) || !nodes.has(edge.from) || !nodes.has(edge.to)) continue;
    if (!workflow.edges.some(other => !hasAbsoluteRoutePins(other)
      && [edge.from, edge.to].some(id => id === other.from || id === other.to))) continue;
    validateReadableRouteControls(edge);
    pathFor(edge);
  }
  // Reserve clear straight automatic routes before ID-ordered bending edges so
  // a later edge cannot steal a corridor that already has one good straight path.
  // Fix probes use the same reservation policy as public compilation. A
  // verified labelAt replacement retains causal label-pin evidence even when
  // deleting that pin lets automatic routing recreate its collision.
  // Skip when any edge carries a relative/absolute label pin: straight-first
  // would reorder corridors and scramble placed-label conflict evidence.
  const hasLabelPins = workflow.edges.some((edge) => (
    edge.labelAt !== undefined
    || edge.labelDx !== undefined
    || edge.labelDy !== undefined
    || edge.labelSegment !== undefined
  ));
  if (!hasLabelPins) {
    for (const edge of workflow.edges) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      const plan = clearStraightAutomaticPlan(edge);
      if (!plan) continue;
      validateReadableRouteControls(edge);
      pathFor(edge, plan);
    }
  }
  // Routing order feedback: an automatic edge that an earlier automatic edge
  // forced into a shared corridor or crossing is planned first on a retry.
  for (const index of asArray(layoutFeedback.routeFirst)) {
    // Diagnostics name source indexes; the canonical edge order differs.
    const edge = workflow.edges.find((candidate) => sourceIndexes.edges.get(candidate) === index);
    if (!edge || !nodes.has(edge.from) || !nodes.has(edge.to) || !independentAutomaticRoute(edge)) continue;
    pathFor(edge);
  }
  for (const edge of workflow.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
    validateReadableRouteControls(edge);
    const edgeName = workflowEdgeName(edge);
    const edgeIndex = sourceIndexes.edges.get(edge);
    if (Array.isArray(edge.labelAt)) {
      const rect = labelRectFor(edge, workflow.edges.indexOf(edge));
      if (rect && (rect.x < 0 || rect.y < 0)) {
        throwExplicitPinConflict(edge, 'viewBox-origin containment', {
          conflictingPins: [{
            edge: edgeName,
            field: 'labelAt',
            path: `/edges/${edgeIndex}/labelAt`,
            value: [...edge.labelAt],
          }],
          offendingRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          minimumCoordinate: 0,
        }, [verifiedLabelAtNudge(edge)]);
      }
    }
    const negativeViaIndex = asArray(edge.via).findIndex(([x, y]) => x < 0 || y < 0);
    const negativeRoutePin = negativeViaIndex >= 0
      ? {
          field: 'via',
          path: `/edges/${edgeIndex}/via/${negativeViaIndex}`,
          value: [...edge.via[negativeViaIndex]],
        }
      : edge.channelX < 0
        ? { field: 'channelX', path: `/edges/${edgeIndex}/channelX`, value: edge.channelX }
        : edge.channelY < 0
          ? { field: 'channelY', path: `/edges/${edgeIndex}/channelY`, value: edge.channelY }
          : null;
    if (negativeRoutePin) {
      throwExplicitPinConflict(edge, 'viewBox-origin containment', {
        conflictingPins: [{ edge: edgeName, ...negativeRoutePin }],
        minimumCoordinate: 0,
      }, [
        verifiedAutomaticRouteFix(edge),
        verifiedAutomaticRouteFix(edge, { clearSides: true }),
      ]);
    }
    const hasPinnedRoute = Array.isArray(edge.via)
      || edge.channelX !== undefined
      || edge.channelY !== undefined;
    const points = pathFor(edge).points;
    if (hasPinnedRoute) {
      const invalidPointIndex = points.findIndex((point) => (
        !Array.isArray(point) || point.length !== 2 || !isFinitePoint(...point)
      ));
      if (invalidPointIndex !== -1) {
        const alternatives = verifiedRouteGeometryPinAlternatives(edge);
        throwExplicitPinConflict(edge, 'finite route coordinates', {
          conflictingPins: alternatives.conflictingPins,
          pointIndex: invalidPointIndex,
          point: points[invalidPointIndex],
        }, alternatives.supportedFixes);
      }
      for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex += 1) {
        const start = points[segmentIndex];
        const end = points[segmentIndex + 1];
        const dx = Math.abs(end[0] - start[0]);
        const dy = Math.abs(end[1] - start[1]);
        if (dx <= 0.0001 && dy <= 0.0001) {
          const duplicateFix = Array.isArray(edge.via) && edge.via.length
            ? verifiedEdgeFix(
              edge,
              `remove duplicate via[${Math.min(segmentIndex, edge.via.length - 1)}] and keep the remaining authored pins unchanged`,
              (candidate) => candidate.via.splice(Math.min(segmentIndex, candidate.via.length - 1), 1),
            )
            : verifiedAutomaticRouteFix(edge);
          const alternatives = Array.isArray(edge.via)
            ? null
            : verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, 'non-zero route segments', {
            conflictingPins: alternatives?.conflictingPins
              || [authoredPinEvidence(edge, 'via')],
            segmentIndex,
            from: start,
            to: end,
          }, alternatives?.supportedFixes || [duplicateFix]);
        }
        if (dx > 0.0001 && dy > 0.0001) {
          const alternatives = verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, 'orthogonal route segments', {
            conflictingPins: alternatives.conflictingPins,
            segmentIndex,
            from: start,
            to: end,
          }, alternatives.supportedFixes);
        }
        const endpoint = segmentIndex === 0 || segmentIndex === points.length - 2;
        const minimumPx = points.length === 2 ? 28 : endpoint ? 8 : 16;
        const lengthPx = dx + dy;
        if (lengthPx + 0.0001 < minimumPx) {
          const alternatives = verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, endpoint ? '8px endpoint stub clearance' : '16px interior turn clearance', {
            conflictingPins: alternatives.conflictingPins,
            segmentIndex,
            position: segmentIndex === 0 ? 'source-stub' : segmentIndex === points.length - 2 ? 'target-stub' : 'interior',
            from: start,
            to: end,
            lengthPx,
            minimumPx,
          }, alternatives.supportedFixes);
        }
      }
      const { fromSide, toSide } = edgeSides(edge);
      if (Array.isArray(edge.via)) {
        const missingChannelPins = presentChannelPins(edge).filter((field) => (
          !routeContainsChannelPin(points, field, edge[field])
        ));
        if (missingChannelPins.length) {
          const candidateFields = ['via', ...missingChannelPins];
          const alternatives = verifiedPinRemovalAlternatives(
            edge,
            candidateFields,
            'and replan the remaining explicit route assertions',
          );
          throwExplicitPinConflict(edge, 'channel pin preservation', {
            route: edge.route || 'auto',
            conflictingPins: conflictPinsFromRemovalSets(
              edge,
              alternatives.removalSets,
              candidateFields,
            ),
            points: points.map((point) => [...point]),
          }, alternatives.supportedFixes);
        }
      }
      if (edge.route
        && edge.route !== 'auto'
        && !routeMatchesPresetFamily(
          edge.route,
          points,
          nodes.get(edge.from),
          nodes.get(edge.to),
        )) {
        const authoredEdgeIndex = workflow.edges.indexOf(edge);
        const alternatives = verifiedPinReferenceAlternatives([
          { edge, edgeIndex: authoredEdgeIndex, field: 'route' },
          ...presentRouteGeometryFields(edge)
            .map((field) => ({ edge, edgeIndex: authoredEdgeIndex, field })),
        ], 'and keep the remaining verified route assertions');
        throwExplicitPinConflict(edge, 'route preset compatibility', {
          route: edge.route,
          conflictingPins: alternatives.conflictingPins,
          points: points.map((point) => [...point]),
        }, alternatives.supportedFixes);
      }
      if (!routeHonorsEndpointSides(points, fromSide, toSide)) {
        const mismatchedSideFields = [
          ...(edge.fromSide && edge.fromSide !== 'auto'
            && !endpointSideIsHonored(points, fromSide, 'source') ? ['fromSide'] : []),
          ...(edge.toSide && edge.toSide !== 'auto'
            && !endpointSideIsHonored(points, toSide, 'target') ? ['toSide'] : []),
        ];
        const candidateFields = [
          ...mismatchedSideFields,
          ...presentRouteGeometryFields(edge),
        ];
        const alternatives = verifiedPinRemovalAlternatives(
          edge,
          candidateFields,
          'and replan the remaining explicit pins',
        );
        throwExplicitPinConflict(edge, 'perpendicular endpoint-side direction', {
          conflictingPins: conflictPinsFromRemovalSets(
            edge,
            alternatives.removalSets,
            candidateFields,
          ),
          points: points.map((point) => [...point]),
          fromSide,
          toSide,
        }, alternatives.supportedFixes);
      }
      const nodeCollision = firstRouteNodeCollision(edge, points);
      if (nodeCollision) {
        const alternatives = verifiedRouteGeometryPinAlternatives(edge);
        throwExplicitPinConflict(edge, 'node clearance', {
          conflictingPins: alternatives.conflictingPins,
          ...nodeCollision,
        }, alternatives.supportedFixes);
      }
      const legendObstacle = workflowLegendRects().find((rect) => points.slice(0, -1).some((point, index) => (
        segmentIntersectsRect({ start: point, end: points[index + 1] }, rect)
      )));
      if (legendObstacle) {
        const alternatives = verifiedRouteGeometryPinAlternatives(edge);
        throwExplicitPinConflict(edge, 'legend clearance', {
          conflictingPins: alternatives.conflictingPins,
          points: points.map((point) => [...point]),
          legendObstacle,
        }, alternatives.supportedFixes);
      }
      const compositionObstacle = workflowSceneLabelObstacles().find((rect) => (
        points.slice(0, -1).some((point, index) => (
          segmentIntersectsRect({ start: point, end: points[index + 1] }, rect)
        ))
      ));
      if (compositionObstacle) {
        const alternatives = verifiedRouteGeometryPinAlternatives(edge);
        throwExplicitPinConflict(edge, 'lane/phase/group label clearance', {
          conflictingPins: alternatives.conflictingPins,
          points: points.map((point) => [...point]),
          compositionObstacle,
        }, alternatives.supportedFixes);
      }
      const [frameRun] = collectBorderRuns({
        routedRelations: [{ points }],
        frames: workflowCompositionFrames(),
      });
      if (frameRun) {
        const alternatives = verifiedRouteGeometryPinAlternatives(edge);
        throwExplicitPinConflict(edge, 'structural-frame border clearance', {
          conflictingPins: alternatives.conflictingPins,
          points: points.map((point) => [...point]),
          frame: frameRun.frame?.id ?? frameRun.frameIndex,
          side: frameRun.side,
          overlapLengthPx: frameRun.overlapLength,
        }, alternatives.supportedFixes);
      }
    }

    if (edge.labelAt) {
      const rect = labelRectFor(edge, workflow.edges.indexOf(edge));
      const obstacle = rect && [...nodes.values()].find((node) => rectsOverlap(rect, node, -2));
      if (obstacle) {
        throwExplicitPinConflict(edge, 'edge-label node clearance', {
          conflictingPins: [authoredPinEvidence(edge, 'labelAt')],
          labelAt: [...edge.labelAt],
          labelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          obstacleNode: obstacle.id,
        }, [verifiedEdgeFix(
          edge,
          'remove labelAt so readable-v2 can use its verified automatic label placement',
          (candidate) => { delete candidate.labelAt; },
        )]);
      }
      const legendObstacle = rect && workflowLegendRects().find((legendRect) => (
        rectsOverlap(rect, legendRect)
      ));
      if (legendObstacle) {
        throwExplicitPinConflict(edge, 'edge-label legend clearance', {
          conflictingPins: [authoredPinEvidence(edge, 'labelAt')],
          labelAt: [...edge.labelAt],
          labelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          legendObstacle,
        }, [verifiedEdgeFix(
          edge,
          'remove labelAt so readable-v2 can use its verified automatic label placement',
          (candidate) => { delete candidate.labelAt; },
        )]);
      }
      const compositionObstacle = rect && workflowSceneLabelObstacles().find((candidate) => (
        rectsOverlap(rect, candidate)
      ));
      if (compositionObstacle) {
        throwExplicitPinConflict(edge, 'edge-label lane/phase/group clearance', {
          conflictingPins: [authoredPinEvidence(edge, 'labelAt')],
          labelAt: [...edge.labelAt],
          labelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          compositionObstacle,
        }, [verifiedEdgeFix(
          edge,
          `remove labelAt from edge "${workflowEdgeName(edge)}" so readable-v2 can use its verified automatic label placement`,
          (candidate) => { delete candidate.labelAt; },
        )]);
      }
    }
  }
  validateReadablePairwisePinConflicts();
}

function phaseIntervalConflicts() {
  const MAX_CONFLICTS = 32;
  const MAX_SHARED_NODES = 24;
  const phases = asArray(qualityResolvedWorkflow.phases)
    .map(({ id, fromCol, toCol }, index) => ({ id, fromCol, toCol, path: `/phases/${index}` }))
    .filter(({ fromCol, toCol }) => Number.isInteger(fromCol) && Number.isInteger(toCol)
      && fromCol >= 0 && toCol < layout.colXs.length && fromCol <= toCol)
    .sort((a, b) => a.fromCol - b.fromCol || a.toCol - b.toCol || stableCompare(a.id, b.id));
  const nodesByCol = new Map();
  for (const { id, col } of qualityResolvedWorkflow.nodes) {
    if (!nodesByCol.has(col)) nodesByCol.set(col, []);
    nodesByCol.get(col).push(id);
  }
  const conflicts = [];
  let totalPairs = 0;
  for (const [index, earlier] of phases.entries()) {
    for (let next = index + 1; next < phases.length; next++) {
      const later = phases[next];
      if (later.fromCol > earlier.toCol) break;
      totalPairs += 1;
      if (conflicts.length >= MAX_CONFLICTS) continue;
      const end = Math.min(earlier.toCol, later.toCol);
      const shared = [];
      for (let col = later.fromCol; col <= end; col++) {
        for (const id of nodesByCol.get(col) ?? []) shared.push(id);
      }
      conflicts.push({
        code: 'workflow/phase-overlap', severity: 'error',
        message: `Phase "${later.id}" (${later.fromCol}..${later.toCol}) overlaps phase "${earlier.id}" (${earlier.fromCol}..${earlier.toCol}) — phase ranges are inclusive and must be disjoint.`,
        subject: { diagramType: 'workflow', path: later.path },
        evidence: {
          phases: [earlier, later], sharedColumns: [later.fromCol, end],
          sharedNodeIds: shared.length > MAX_SHARED_NODES ? shared.slice(0, MAX_SHARED_NODES) : shared,
          ...(shared.length > MAX_SHARED_NODES ? { sharedNodeCount: shared.length } : {}),
        },
        supportedFixes: [
          'Check which phase owns the shared steps and update the authored phase ranges to match.',
          ...(earlier.toCol < later.toCol
            ? [`To keep the shared steps in "${earlier.id}", start at col ${earlier.toCol + 1} or later for "${later.id}".`] : []),
          ...(earlier.fromCol < later.fromCol
            ? [`To keep the shared steps in "${later.id}", end "${earlier.id}" at col ${later.fromCol - 1} or earlier.`] : []),
        ],
      });
    }
  }
  if (totalPairs > MAX_CONFLICTS) {
    conflicts[0].evidence.omittedConflictPairs = totalPairs - MAX_CONFLICTS;
  }
  return conflicts;
}

function unknownMainPathDiagnostics(availableNodeIds) {
  return asArray(workflow.mainPath).flatMap((id, index) => {
    if (nodes.has(id)) return [];
    availableNodeIds ??= [...nodes.keys()].sort(stableCompare);
    return [{
      code: 'workflow/unknown-endpoint',
      severity: 'error',
      message: `mainPath references unknown node "${id}".`,
      subject: { diagramType: 'workflow', mainPath: id, path: `/mainPath/${index}` },
      evidence: { unknownNodeId: id, availableNodeIds, fixVerification: ENDPOINT_FIX_VERIFICATION },
      supportedFixes: [],
    }];
  });
}

function addReadableReferenceFixes(diagnostics, availableNodeIds) {
  const [primary, ...siblings] = diagnostics;
  if (!primary) return;
  for (const sibling of siblings) {
    delete sibling.evidence.availableNodeIds;
    sibling.evidence.availableNodeIdsAt = primary.subject.path;
    sibling.evidence.availableNodeCount = availableNodeIds.length;
  }
  const { unknownNodeId } = primary.evidence;
  // A complete repoint for one ID still leaves any other missing IDs unresolved.
  if (siblings.some(({ evidence }) => evidence.unknownNodeId !== unknownNodeId)) return;
  primary.supportedFixes = verifiedEndpointFixes(unknownNodeId, availableNodeIds);
  if (!primary.supportedFixes.length) return;
  for (const sibling of siblings) {
    sibling.supportedFixes = [`See the complete replacement list on ${primary.subject.path}.`];
  }
}

function missingMainPathEdges() {
  const mainPath = asArray(workflow.mainPath);
  const edges = asArray(qualityResolvedWorkflow.edges);
  return mainPath.slice(0, -1).flatMap((from, index) => {
    const to = mainPath[index + 1];
    if (!nodes.has(from) || !nodes.has(to) || edges.some(edge => edge.from === from && edge.to === to)) return [];
    const fromPath = `/mainPath/${index}`;
    const toPath = `/mainPath/${index + 1}`;
    return [{
      code: 'workflow/main-path-missing-edge', severity: 'error',
      message: `mainPath step "${from}" -> "${to}" has no matching edge — consecutive mainPath entries require a direct edge.`,
      subject: { diagramType: 'workflow', from, to, path: fromPath },
      evidence: { fromPath, toPath, adjacentEdges: edges.flatMap((edge, edgeIndex) =>
        edge.from === from || edge.to === to ? [{ from: edge.from, to: edge.to, path: `/edges/${edgeIndex}` }] : []) },
      supportedFixes: ['Check the source for the intended mainPath steps and direct relationships.'],
    }];
  });
}

function validateWorkflow() {
  // Report edges by their authored index; the canonical order is internal.
  const authoredEdges = asArray(qualityResolvedWorkflow.edges);
  const problems = [];
  if (workflow.schema_version !== 1 && workflow.schema_version !== 2) {
    problems.push('Workflow files must set "schema_version" to 1 or 2.');
  }
  if (workflow.diagram_type !== 'workflow') {
    problems.push(`Unsupported diagram_type "${workflow.diagram_type}". Expected "workflow".`);
  }
  if (!workflow.meta || !workflow.meta.title) {
    problems.push('Workflow files must include meta.title.');
  }
  if (!Array.isArray(workflow.lanes) || !workflow.lanes.length) {
    problems.push('Workflow files must include at least one lane.');
  }
  if (!Array.isArray(workflow.nodes)) {
    problems.push('Workflow files must include a nodes array.');
  }
  if (!Array.isArray(workflow.edges)) {
    problems.push('Workflow files must include an edges array.');
  }
  if (workflow.phases !== undefined && !Array.isArray(workflow.phases)) {
    problems.push('Workflow "phases" must be an array.');
  }
  if (workflow.groups !== undefined && !Array.isArray(workflow.groups)) {
    problems.push('Workflow "groups" must be an array.');
  }
  if (workflow.mainPath !== undefined && !Array.isArray(workflow.mainPath)) {
    problems.push('Workflow "mainPath" must be an array of node ids.');
  }
  if (workflow.cards !== undefined && !Array.isArray(workflow.cards)) {
    problems.push('Workflow "cards" must be an array.');
  }
  if (problems.length) {
    throwDiagnosticProblems('Workflow layout validation failed', problems, {
      subject: { diagramType: 'workflow' },
    });
  }

  enforceLegacyColumnCapacity();

  const laneIds = new Set(workflow.lanes.map((lane) => lane.id));
  if (laneIds.size !== workflow.lanes.length) {
    problems.push('Lane ids must be unique.');
  }
  if (nodes.size !== workflow.nodes.length) {
    problems.push('Node ids must be unique.');
  }
  const phaseIds = new Set(asArray(workflow.phases).map((phase) => phase.id));
  if (phaseIds.size !== asArray(workflow.phases).length) {
    problems.push('Phase ids must be unique.');
  }
  const groupIds = new Set(asArray(workflow.groups).map((group) => group.id));
  if (groupIds.size !== asArray(workflow.groups).length) {
    problems.push('Group ids must be unique.');
  }

  const brandRailFailures = [];
  for (const node of nodes.values()) {
    if (!laneIds.has(node.lane)) {
      problems.push(`Node "${node.id}" uses unknown lane "${node.lane}".`);
      continue;
    }
    if (!Number.isInteger(node.col) || node.col < 0 || node.col >= layout.colXs.length) {
      problems.push(`Node "${node.id}" uses column ${node.col}, but valid columns are integers 0..${layout.colXs.length - 1}.`);
      continue;
    }
    if (!isFinitePoint(node.x, node.y, node.cx, node.cy)) {
      problems.push(`Node "${node.id}" produced non-finite coordinates — check col, width, height, and yOffset are numbers.`);
      continue;
    }
    const text = measureWorkflowNodeText(node, nodeTextFit);
    if (text.brandRail) {
      const requiredWidthPx = Math.max(text.brandRail.minimumWidthPx, text.ordinaryRequiredWidthPx);
      const message = [text.brandRail.message, ...text.secondaryProblems].join('\n  ');
      brandRailFailures.push({ node, rail: text.brandRail, message, requiredWidthPx, textFitProblems: text.secondaryProblems });
      problems.push(message);
    } else {
      problems.push(...text.problems);
      if (text.overflows.length) {
        const index = workflow.nodes.findLastIndex(({ id }) => id === node.id);
        const authoredIndex = sourceIndexes.nodes.get(workflow.nodes[index]);
        const authoredPath = authoredIndex === undefined ? undefined : `/nodes/${authoredIndex}`;
        for (const { field, message, requiredWidthPx } of text.overflows) {
          workflowDiagnostics.push({
            code: `workflow/node-${field}-overflow`,
            severity: 'error',
            message,
            subject: { diagramType: 'workflow', node: node.id, ...(authoredPath && { path: `${authoredPath}/${field}` }) },
            evidence: { widthPx: node.width, requiredWidthPx },
            supportedFixes: [],
          });
        }
      }
    }

    const top = laneTop(node.lane);
    const contentTop = top + layout.laneTitleH + laneGroupHeaderH(node.lane);
    const laneRight = layout.laneX + layout.laneW;
    if (node.x < layout.laneX || node.x + node.width > laneRight) {
      problems.push(`Node "${node.id}" exceeds the horizontal bounds of lane "${node.lane}".`);
    }
    if (node.y < contentTop || node.y + node.height > top + laneHeight(node.lane)) {
      problems.push(`Node "${node.id}" collides with the title or boundary of lane "${node.lane}".`);
    }
  }

  for (const phase of asArray(workflow.phases)) {
    if (!Number.isInteger(phase.fromCol) || !Number.isInteger(phase.toCol)) {
      problems.push(`Phase "${phase.id}" must use integer fromCol/toCol values.`);
      continue;
    }
    if (phase.fromCol < 0 || phase.toCol >= layout.colXs.length || phase.fromCol > phase.toCol) {
      problems.push(`Phase "${phase.id}" uses invalid columns ${phase.fromCol}..${phase.toCol}; use an ordered range within 0..${layout.colXs.length - 1}.`);
    }
    const estLabelW = textUnits(phase.label) * 5.6;
    const width = phaseSpan(phase).width;
    if (estLabelW > width + 8) {
      problems.push(`Phase label "${phase.label}" (~${Math.round(estLabelW)}px) is wider than its ${Math.round(width)}px span — shorten the label or widen the phase range.`);
    }
  }
  for (const diagnostic of phaseIntervalConflicts()) {
    problems.push(diagnostic.message);
    workflowDiagnostics.push(diagnostic);
  }

  for (const group of asArray(workflow.groups)) {
    if (!laneIds.has(group.lane)) {
      problems.push(`Group "${group.id}" uses unknown lane "${group.lane}".`);
      continue;
    }
    if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)) {
      problems.push(`Group "${group.id}" must use integer fromCol/toCol values.`);
      continue;
    }
    if (group.fromCol < 0 || group.toCol >= layout.colXs.length || group.fromCol > group.toCol) {
      problems.push(`Group "${group.id}" uses invalid columns ${group.fromCol}..${group.toCol}; use an ordered range within 0..${layout.colXs.length - 1}.`);
    }
    const contained = [...nodes.values()].some((node) => node.lane === group.lane && node.col >= group.fromCol && node.col <= group.toCol);
    if (!contained) {
      problems.push(`Group "${group.id}" does not contain any nodes — align its lane/columns with the parallel or branch work it frames.`);
    }
  }

  const byLane = new Map();
  for (const node of nodes.values()) {
    byLane.set(node.lane, [...(byLane.get(node.lane) || []), node]);
  }
  for (const [lane, laneNodes] of byLane) {
    for (let i = 0; i < laneNodes.length; i += 1) {
      for (let j = i + 1; j < laneNodes.length; j += 1) {
        if (rectsOverlap(laneNodes[i], laneNodes[j], 8)) {
          problems.push(`Nodes "${laneNodes[i].id}" and "${laneNodes[j].id}" are less than 8px apart in lane "${lane}" — move one to another col, adjust yOffset, or reduce width/height.`);
        }
      }
    }
  }

  const shortStackGaps = [];
  for (const edge of workflow.edges) {
    if (!nodes.has(edge.from)) problems.push(`Edge "${edge.label || edge.from}" references unknown source "${edge.from}".`);
    if (!nodes.has(edge.to)) problems.push(`Edge "${edge.label || edge.to}" references unknown target "${edge.to}".`);
    if (nodes.has(edge.from) && nodes.has(edge.to)) {
      const routed = pathFor(edge);
      if (layout.nodeOffsets && routed.points.length > 2) {
        const from = nodes.get(edge.from);
        const to = nodes.get(edge.to);
        const gapPx = to.y - (from.y + from.height);
        if (gapPx < HARD_ROUTE_RHYTHM.direct) {
          shortStackGaps.push({ from: from.id, to: to.id, gapPx, requiredGapPx: automaticStackGap(edge) });
        }
      }
      if (routed.points.length === 2) {
        const [start, end] = routed.points;
        const segmentLength = Math.hypot(end[0] - start[0], end[1] - start[1]);
        if (segmentLength < 28) {
          problems.push(`Edge "${edge.from}" -> "${edge.to}" is too short (${Math.round(segmentLength)}px; minimum 28px) — move the nodes farther apart or use a verified orthogonal route with readable clearance.`);
        }
      }
    }
  }
  if (shortStackGaps.length) {
    const requiredGapPx = HARD_ROUTE_RHYTHM.direct;
    workflowDiagnostics.push({
      code: 'workflow/vertical-stack-clearance',
      severity: 'warning',
      message: `${shortStackGaps.length} connection(s) in the vertical stack bend around nodes because the authored gaps are below the ${requiredGapPx}px straight-arrow minimum.`,
      subject: { diagramType: 'workflow', lane: workflow.lanes[0].id },
      evidence: { requiredGapPx, connections: shortStackGaps },
      supportedFixes: [
        'If spacing is flexible, omit yOffset from every node so the compiler places the steps in edge order with room for straight arrows.',
        `To control the spacing yourself, increase each reported border-to-border gap to its requiredGapPx (${shortStackGaps.map(gap => `${gap.from} -> ${gap.to}: ${gap.requiredGapPx}px`).join('; ')}) and revalidate.`,
      ],
    });
  }

  problems.push(...cleanEndpointSideProblems({
    relations: authoredEdges,
    endpointIds: new Set(nodes.keys()),
    pathFor,
    diagramType: 'workflow',
    relationCollection: 'edges',
    fromSideFor: (edge) => edgeSides(edge).fromSide,
    toSideFor: (edge) => edgeSides(edge).toSide,
    routeHint: 'keep automatic routing, or choose fromSide/toSide and via points whose first and final segments cross node borders perpendicularly',
  }));
  problems.push(...cleanFlowProblems({
    relations: authoredEdges,
    obstacles: nodes.values(),
    pathFor,
    diagramType: 'workflow',
    relationCollection: 'edges',
    obstacleKind: 'node',
    routeHint: 'adjust fromSide/toSide, set route/via or channel coordinates, or move the node to a clearer lane/column'
  }));
  problems.push(...cleanCrossingProblems({
    relations: authoredEdges,
    endpointIds: new Set(nodes.keys()),
    pathFor,
    diagramType: 'workflow',
    relationCollection: 'edges',
    profile: workflow.meta?.quality_profile,
    profileIsAuthoritative: true,
    mergeForwardCollinearWaypoints: workflow.schema_version === 2,
    includeSharedEndpoints: () => workflow.schema_version === 2,
    warnInStandard: workflow.schema_version === 2,
    ...(workflow.schema_version === 2 ? { onDiagnostic: diagnostic => workflowDiagnostics.push(diagnostic) } : {}),
    routeHint: 'adjust route/via, bias, or channel coordinates so the edges use separate lane corridors'
  }));
  problems.push(...cleanAmbiguousCorridorProblems({
    relations: authoredEdges,
    endpointIds: new Set(nodes.keys()),
    pathFor,
    diagramType: 'workflow',
    relationCollection: 'edges',
    profile: workflow.meta?.quality_profile,
    profileIsAuthoritative: true,
    includeSharedEndpoints: () => workflow.schema_version === 2,
    allowShortWorkflowTrunks: workflow.schema_version === 2,
    onDiagnostic: (diagnostic) => workflowDiagnostics.push(diagnostic),
    routeHint: 'adjust route/via, bias, or channel coordinates so unrelated edges do not visually merge'
  }));
  if (workflow.schema_version === 2) {
    const routedRelations = workflow.edges.map((relation, relationIndex) => ({
      relation: { ...relation, width: workflowEdgeStrokeWidth(relation) },
      relationIndex, points: pathFor(relation).points,
    }));
    for (const hit of collectArrowheadCollisions({ routedRelations, allowShortWorkflowTrunks: true })) {
      const severity = resolvedQualityProfile === 'showcase' ? 'error' : 'warning';
      const name = entry => entry.relation.id || `${entry.relation.from}->${entry.relation.to}`;
      const message = `[composition/arrowhead-collision] workflow arrows "${name(hit.left)}" and "${name(hit.right)}" overlap at their destination (clearance ${hit.distance}px; minimum ${hit.minimum}px).`;
      workflowDiagnostics.push({
        code: 'composition/arrowhead-collision', severity, message,
        subject: { diagramType: 'workflow', edge: name(hit.left), from: hit.left.relation.from, to: hit.left.relation.to },
        evidence: { otherEdge: name(hit.right), distancePx: hit.distance, minimumPx: hit.minimum },
        supportedFixes: ['use separate destination sides or ports with clearance for both arrow markers'],
      });
      if (severity === 'error') problems.push(message);
    }
  }
  problems.push(...cleanBorderRunProblems({
    relations: authoredEdges,
    endpointIds: new Set(nodes.keys()),
    frames: workflowCompositionFrames(),
    pathFor,
    diagramType: 'workflow',
    relationCollection: 'edges',
    profile: workflow.meta?.quality_profile,
    profileIsAuthoritative: true,
    routeHint: 'adjust route/via, bias, or channel coordinates so the edge crosses the lane or group perpendicularly instead of following its border'
  }));
  problems.push(...cleanRouteRhythmProblems({
    relations: authoredEdges,
    endpointIds: new Set(nodes.keys()),
    pathFor,
    diagramType: 'workflow',
    relationCollection: 'edges',
    profile: workflow.meta?.quality_profile,
    profileIsAuthoritative: true,
    routeHint: 'adjust route/via, bias, or channel coordinates so each turn has a readable run-up'
  }));

  if (Array.isArray(workflow.mainPath)) {
    if (workflow.schema_version !== 2) {
      for (const diagnostic of unknownMainPathDiagnostics()) {
        const { unknownNodeId, availableNodeIds } = diagnostic.evidence;
        diagnostic.supportedFixes = verifiedEndpointFixes(unknownNodeId, availableNodeIds);
        problems.push(diagnostic.message);
        workflowDiagnostics.push(diagnostic);
      }
    }
    for (const diagnostic of missingMainPathEdges()) {
      problems.push(diagnostic.message);
      workflowDiagnostics.push(diagnostic);
    }
    for (let i = 0; i < workflow.mainPath.length - 1; i += 1) {
      const fromId = workflow.mainPath[i];
      const toId = workflow.mainPath[i + 1];
      const from = nodes.get(fromId);
      const to = nodes.get(toId);
      if (!from || !to) continue;
      if (to.col < from.col) {
        problems.push(`mainPath step "${fromId}" -> "${toId}" moves backward from col ${from.col} to ${to.col} — use a return edge outside mainPath for loops.`);
      }
    }
  }

  const labelRects = [];
  for (const [edgeIndex, edge] of workflow.edges.entries()) {
    const labelRect = labelRectFor(edge, edgeIndex);
    if (labelRect) labelRects.push(labelRect);
  }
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
        problems.push(`Labels "${labelRects[i].label}" and "${labelRects[j].label}" overlap — adjust labelDx/labelDy/labelSegment or route one relationship through a separate corridor.\n${suggestLabelPairFix(labelRects[i], labelRects[j])}`);
      }
    }
  }
  problems.push(...cleanLabelRouteClearanceProblems({
    relations: authoredEdges,
    labels: labelRects,
    endpointIds: new Set(nodes.keys()),
    pathFor,
    diagramType: 'workflow',
    relationCollection: 'edges',
    profile: workflow.meta?.quality_profile,
    profileIsAuthoritative: true,
  }));

  if (workflow.schema_version === 1) {
    if (viewBox[0] < layout.laneX + layout.laneW + 16) {
      problems.push(`viewBox width ${viewBox[0]} clips the ${layout.laneW}px lanes — set meta.viewBox[0] to at least ${layout.laneX + layout.laneW + 16}.`);
    }
    if (legendY() + 18 > viewBox[1]) {
      problems.push(`Legend exceeds viewBox height ${viewBox[1]} — set meta.viewBox[1] to at least ${legendY() + 18}.`);
    }
    // v1 only; see collectLabelCanvasOverflow in shared/geometry.mjs.
    problems.push(...cleanLabelCanvasContainmentProblems({
      labels: labelRects,
      viewBox,
      diagramType: 'workflow',
      relationCollection: 'edges',
      profile: workflow.meta?.quality_profile,
      profileIsAuthoritative: true,
    }));
  }

  for (const { node, rail: { widthPx }, message, requiredWidthPx, textFitProblems } of brandRailFailures) {
    const index = workflow.nodes.findLastIndex(({ id }) => id === node.id);
    const path = `/nodes/${sourceIndexes.nodes.get(workflow.nodes[index])}/width`;
    // The 48px brand reserve already exceeds the Workflow schema's 32px
    // minimum, and the schema sets no upper bound. Verify the resulting layout.
    const repair = brandRailFailures.length === 1 && acceptsFix(document => {
      document.nodes[index].width = requiredWidthPx;
    });
    workflowDiagnostics.push({
      code: 'layout/brand-top-rail',
      severity: 'error',
      message,
      subject: { diagramType: 'workflow', node: node.id, path },
      evidence: { widthPx, minimumWidthPx: requiredWidthPx, ...(textFitProblems.length && { textFitProblems }) },
      supportedFixes: repair ? [`set ${path} to ${requiredWidthPx}`] : [],
    });
  }

  measuredPlanReady = hasCompleteMeasuredPlan();
  if (problems.length) {
    throwDiagnosticProblems('Workflow layout validation failed', problems, {
      subject: { diagramType: 'workflow' },
      diagnostics: workflowDiagnostics,
    });
  }
}

function validateReadableInputsBeforeRouting() {
  if (workflow.schema_version !== 2) return;
  const fail = (diagnostic) => throwDiagnosticError(diagnostic.message, [diagnostic]);
  const authoredLanes = [...workflow.lanes].sort((left, right) => (
    sourceIndexes.lanes.get(left) - sourceIndexes.lanes.get(right)
  ));
  const authoredNodes = [...workflow.nodes].sort((left, right) => (
    sourceIndexes.nodes.get(left) - sourceIndexes.nodes.get(right)
  ));
  const authoredEdges = [...workflow.edges].sort((left, right) => (
    sourceIndexes.edges.get(left) - sourceIndexes.edges.get(right)
  ));

  const firstLaneIndex = new Map();
  for (const lane of authoredLanes) {
    const laneIndex = sourceIndexes.lanes.get(lane);
    if (firstLaneIndex.has(lane.id)) {
      const message = `Workflow lane id "${lane.id}" is duplicated.`;
      const replacement = unusedWorkflowId(workflow, 'lanes', lane.id);
      const canonicalLaneIndex = workflow.lanes.indexOf(lane);
      const supportedFixes = acceptsFix((document) => {
        document.lanes[canonicalLaneIndex].id = replacement;
      }) ? [`rename /lanes/${laneIndex}/id to verified unique id "${replacement}"`] : [];
      fail({
        code: 'workflow/duplicate-lane-id',
        severity: 'error',
        message,
        subject: { diagramType: 'workflow', lane: lane.id, path: `/lanes/${laneIndex}/id` },
        evidence: {
          duplicateLaneId: lane.id,
          firstPath: `/lanes/${firstLaneIndex.get(lane.id)}/id`,
          duplicatePath: `/lanes/${laneIndex}/id`,
        },
        supportedFixes,
      });
    }
    firstLaneIndex.set(lane.id, laneIndex);
  }

  const firstNodeIndex = new Map();
  for (const node of authoredNodes) {
    const nodeIndex = sourceIndexes.nodes.get(node);
    if (firstNodeIndex.has(node.id)) {
      const message = `Workflow node id "${node.id}" is duplicated.`;
      const replacement = unusedWorkflowId(workflow, 'nodes', node.id);
      const canonicalNodeIndex = workflow.nodes.indexOf(node);
      const supportedFixes = acceptsFix((document) => {
        document.nodes[canonicalNodeIndex].id = replacement;
      }) ? [`rename /nodes/${nodeIndex}/id to verified unique id "${replacement}"`] : [];
      fail({
        code: 'workflow/duplicate-node-id',
        severity: 'error',
        message,
        subject: { diagramType: 'workflow', node: node.id, path: `/nodes/${nodeIndex}/id` },
        evidence: {
          duplicateNodeId: node.id,
          firstPath: `/nodes/${firstNodeIndex.get(node.id)}/id`,
          duplicatePath: `/nodes/${nodeIndex}/id`,
        },
        supportedFixes,
      });
    }
    firstNodeIndex.set(node.id, nodeIndex);
  }

  const availableNodeIds = [...nodes.keys()].sort(stableCompare);
  const unknownEndpoints = [];
  for (const edge of authoredEdges) {
    const edgeIndex = sourceIndexes.edges.get(edge);
    for (const [field, endpoint] of [['from', 'source'], ['to', 'target']]) {
      if (nodes.has(edge[field])) continue;
      const message = `Workflow edge "${workflowEdgeName(edge)}" references unknown ${endpoint} "${edge[field]}".`;
      unknownEndpoints.push({
        code: 'workflow/unknown-edge-endpoint',
        severity: 'error',
        message,
        subject: {
          diagramType: 'workflow',
          edge: edge.id ?? null,
          path: `/edges/${edgeIndex}/${field}`,
          from: edge.from,
          to: edge.to,
        },
        evidence: {
          endpoint,
          unknownNodeId: edge[field],
          availableNodeIds,
          fixVerification: ENDPOINT_FIX_VERIFICATION,
        },
        supportedFixes: [],
      });
    }
  }
  const references = [...unknownEndpoints, ...unknownMainPathDiagnostics(availableNodeIds)];
  if (references.length) {
    addReadableReferenceFixes(references, availableNodeIds);
    throwDiagnosticError(references.map(({ message }) => message).join('\n'), references);
  }
  const laneIds = new Set(workflow.lanes.map((lane) => lane.id));
  const availableLaneIds = [...laneIds].sort(stableCompare);
  const nodeSourceIndexes = new Map(authoredNodes.map((node) => [
    node.id,
    sourceIndexes.nodes.get(node),
  ]));

  const byLane = new Map();
  for (const authoredNode of authoredNodes) {
    const nodeIndex = sourceIndexes.nodes.get(authoredNode);
    const node = nodes.get(authoredNode.id);
    if (!laneIds.has(node.lane)) {
      const message = `Workflow node "${node.id}" uses unknown lane "${node.lane}".`;
      const canonicalNodeIndex = workflow.nodes.findIndex((candidate) => candidate.id === node.id);
      // Prefer lanes where this column and vertical band have room. Recompile
      // only a short list because changing lanes can affect routing anywhere.
      const occupiedLanes = new Set([...nodes.values()]
        .filter(other => other.id !== node.id && other.col === node.col && verticalIntervalsOverlap(node, other, 8))
        .map(other => other.lane));
      const candidates = [...availableLaneIds].sort((a, b) => occupiedLanes.has(a) - occupiedLanes.has(b));
      const supportedFixes = candidates.slice(0, 6).flatMap((laneId) => (
        acceptsFix((document) => {
          document.nodes[canonicalNodeIndex].lane = laneId;
        })
          ? [`set /nodes/${nodeIndex}/lane to verified lane id "${laneId}"`]
          : []
      ));
      fail({
        code: 'workflow/unknown-node-lane',
        severity: 'error',
        message,
        subject: { diagramType: 'workflow', node: node.id, path: `/nodes/${nodeIndex}/lane` },
        evidence: { unknownLaneId: node.lane, availableLaneIds },
        supportedFixes,
      });
    }
    if (!Number.isInteger(node.col) || node.col < 0 || node.col >= layout.colXs.length) {
      const message = `Workflow node "${node.id}" uses column ${node.col}, but valid columns are integers 0..${layout.colXs.length - 1}.`;
      const canonicalNodeIndex = workflow.nodes.findIndex((candidate) => candidate.id === node.id);
      const supportedFixes = layout.colXs.flatMap((_x, col) => (
        acceptsFix((document) => {
          document.nodes[canonicalNodeIndex].col = col;
        })
          ? [`set /nodes/${nodeIndex}/col to verified column ${col}`]
          : []
      ));
      fail({
        code: 'workflow/invalid-node-column',
        severity: 'error',
        message,
        subject: { diagramType: 'workflow', node: node.id, path: `/nodes/${nodeIndex}/col` },
        evidence: { actualColumn: node.col, minimumColumn: 0, maximumColumn: layout.colXs.length - 1 },
        supportedFixes,
      });
    }
    if (!isFinitePoint(node.x, node.y, node.cx, node.cy)) {
      const message = `Workflow node "${node.id}" produced non-finite coordinates.`;
      fail({
        code: 'workflow/non-finite-node-geometry',
        severity: 'error',
        message,
        subject: { diagramType: 'workflow', node: node.id, path: `/nodes/${nodeIndex}` },
        evidence: {
          measuredRect: { x: node.x, y: node.y, width: node.width, height: node.height },
          authored: {
            col: authoredNode.col,
            width: authoredNode.width ?? null,
            height: authoredNode.height ?? null,
            yOffset: authoredNode.yOffset ?? null,
          },
        },
        supportedFixes: [],
      });
    }
    byLane.set(node.lane, [...(byLane.get(node.lane) || []), node]);
  }
  // Every overlapping pair is reported at once. Failing on the first pair
  // made an author who stacked two groups of nodes fix one, rerun, and only
  // then learn about the other; the draft already contained both.
  const overlaps = [];
  for (const [lane, laneNodes] of byLane) {
    for (let left = 0; left < laneNodes.length; left += 1) {
      for (let right = left + 1; right < laneNodes.length; right += 1) {
        if (rectsOverlap(laneNodes[left], laneNodes[right], 8)) {
          const leftNode = laneNodes[left];
          const rightNode = laneNodes[right];
          const rightIndex = nodeSourceIndexes.get(rightNode.id);
          const canonicalNodeIndex = workflow.nodes.findIndex((candidate) => (
            candidate.id === rightNode.id
          ));
          const supportedFixes = layout.colXs.flatMap((_x, col) => {
            if (col === rightNode.col) return [];
            return acceptsFix((document) => {
              document.nodes[canonicalNodeIndex].col = col;
            })
              ? [`set /nodes/${rightIndex}/col to verified free column ${col}`]
              : [];
          });
          const message = `Workflow nodes "${leftNode.id}" and "${rightNode.id}" are less than 8px apart in lane "${lane}".`;
          overlaps.push({
            code: 'workflow/node-overlap',
            severity: 'error',
            message,
            subject: { diagramType: 'workflow', node: rightNode.id, path: `/nodes/${rightIndex}` },
            evidence: {
              lane,
              minimumClearancePx: 8,
              nodes: [
                { id: leftNode.id, rect: { x: leftNode.x, y: leftNode.y, width: leftNode.width, height: leftNode.height } },
                { id: rightNode.id, rect: { x: rightNode.x, y: rightNode.y, width: rightNode.width, height: rightNode.height } },
              ],
            },
            supportedFixes,
          });
        }
      }
    }
  }
  if (overlaps.length) {
    const diagnostics = [...overlaps, ...phaseIntervalConflicts(), ...missingMainPathEdges()];
    throwDiagnosticError(diagnostics.length === 1
      ? diagnostics[0].message
      : `Workflow layout validation failed:\n- ${diagnostics.map((entry) => entry.message).join('\n- ')}`, diagnostics);
  }
}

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
  return spanForCols(
    phase.fromCol,
    phase.toCol,
    46,
    workflow.schema_version === 2 ? textUnits(phase.label) * 5.6 + 8 : 0,
  );
}

function groupSpan(group) {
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

function sameLaneAutoVia(start, end) {
  if (start[0] === end[0] || start[1] === end[1]) return [];
  const midX = (start[0] + end[0]) / 2;
  return [[midX, start[1]], [midX, end[1]]];
}

function routeBounds(points) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const point of points) {
    if (point[0] < minX) minX = point[0];
    if (point[0] > maxX) maxX = point[0];
    if (point[1] < minY) minY = point[1];
    if (point[1] > maxY) maxY = point[1];
  }
  return { minX, minY, maxX, maxY };
}

function rectToBounds(rect) {
  return { minX: rect.x, minY: rect.y, maxX: rect.x + rect.width, maxY: rect.y + rect.height };
}

function boundsOverlap(a, b, margin) {
  return a.minX <= b.maxX + margin && b.minX <= a.maxX + margin
    && a.minY <= b.maxY + margin && b.minY <= a.maxY + margin;
}

function routeClearsUnrelatedNodes(edge, points, clearance = 2) {
  const endpointIds = new Set([edge.from, edge.to]);
  const routeExtent = routeBounds(points);
  const queryBox = {
    minX: routeExtent.minX - clearance, minY: routeExtent.minY - clearance,
    maxX: routeExtent.maxX + clearance, maxY: routeExtent.maxY + clearance,
  };
  for (const item of obstacleGrid.query(queryBox)) {
    if (item.kind !== 'node') continue;
    const node = item.node;
    if (endpointIds.has(node.id)) continue;
    if (!boundsOverlap(routeExtent, rectToBounds(node), clearance)) continue;
    for (let index = 0; index < points.length - 1; index += 1) {
      if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, node, clearance)) {
        return false;
      }
    }
  }
  return true;
}

function firstRouteNodeCollision(edge, points) {
  const lastSegment = points.length - 2;
  for (const node of nodes.values()) {
    const endpointRole = node.id === edge.from
      ? 'source-endpoint'
      : node.id === edge.to ? 'target-endpoint' : 'unrelated';
    for (let segmentIndex = 0; segmentIndex <= lastSegment; segmentIndex += 1) {
      if (endpointRole === 'source-endpoint' && segmentIndex === 0) continue;
      if (endpointRole === 'target-endpoint' && segmentIndex === lastSegment) continue;
      const clearancePx = endpointRole === 'unrelated' ? 2 : 0;
      const from = points[segmentIndex];
      const to = points[segmentIndex + 1];
      if (segmentIntersectsRect({ start: from, end: to }, node, clearancePx)) {
        return {
          obstacleNode: node.id,
          obstacleRole: endpointRole,
          segmentIndex,
          from: [...from],
          to: [...to],
          clearancePx,
        };
      }
    }
  }
  return null;
}

function oneBendCrossLaneVia(edge, start, end, fromSide, toSide) {
  const fromVertical = fromSide === 'top' || fromSide === 'bottom';
  const toVertical = toSide === 'top' || toSide === 'bottom';
  if (fromVertical === toVertical) return null;

  const corner = fromVertical ? [start[0], end[1]] : [end[0], start[1]];
  const points = normalizeRoutePoints([start, corner, end]);
  if (points.length !== 3 || !routeHonorsEndpointSides(points, fromSide, toSide)) return null;

  const segmentsAreReadable = points.slice(0, -1).every((point, index) => (
    Math.hypot(
      points[index + 1][0] - point[0],
      points[index + 1][1] - point[1],
    ) >= 8
  ));
  if (!segmentsAreReadable || !routeClearsUnrelatedNodes(edge, points)) return null;
  return points.slice(1, -1);
}

const pathCache = new Map();
const readableSideCache = new Map();
const workflowDiagnostics = [];

const { automaticOneBendSides } = createAutomaticSideSelection({
  workflow,
  readableSideCache,
  readableAutomaticCandidateSet,
  compareCost,
  oneBendCrossLaneVia,
});

const OUTWARD_SIDE_VECTOR = Object.freeze({
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1],
});

function outwardStub(point, side, distance = 16) {
  const [dx, dy] = OUTWARD_SIDE_VECTOR[side] || [0, 0];
  return [point[0] + dx * distance, point[1] + dy * distance];
}

function orthogonalRoute(points) {
  return points.every((point, index) => {
    if (!Array.isArray(point) || point.length !== 2 || !isFinitePoint(...point)) return false;
    if (index === 0) return true;
    const previous = points[index - 1];
    const dx = Math.abs(point[0] - previous[0]);
    const dy = Math.abs(point[1] - previous[1]);
    return (dx <= 0.0001) !== (dy <= 0.0001);
  });
}

function routeClearsEndpointNodes(points, from, to) {
  const lastSegment = points.length - 2;
  for (let index = 0; index <= lastSegment; index += 1) {
    const segment = { start: points[index], end: points[index + 1] };
    if (index > 0 && segmentIntersectsRect(segment, from)) return false;
    if (index < lastSegment && segmentIntersectsRect(segment, to)) return false;
  }
  return true;
}

function routeMeetsHardRhythm(points) {
  if (points.length === 2) {
    return Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) + 0.0001 >= hardRouteSegmentMinimum(points, 0);
  }
  for (let index = 0; index < points.length - 1; index += 1) {
    const point = points[index];
    const length = Math.abs(points[index + 1][0] - point[0]) + Math.abs(points[index + 1][1] - point[1]);
    if (!(length + 0.0001 >= hardRouteSegmentMinimum(points, index))) return false;
  }
  return true;
}

function routeLabelClearsNodes(rect) {
  if (!rect) return true;
  // The comparison shrinks the rect by two pixels, so only nodes inside the
  // shrunk box can fail it.
  const queryBox = {
    minX: rect.x + 2, minY: rect.y + 2,
    maxX: rect.x + rect.width - 2, maxY: rect.y + rect.height - 2,
  };
  for (const item of obstacleGrid.query(queryBox)) {
    if (item.kind !== 'node') continue;
    if (rectsOverlap(rect, item.node, -2)) return false;
  }
  return true;
}

function candidateLabelRect(edge, points) {
  if (!edge.label) return null;
  const [lx, ly] = workflowEdgeLabelPoint(edge, points);
  const width = workflowLabelWidth(edge.label, edge);
  return { x: lx - width / 2, y: ly - EDGE_LABEL_ASCENT, width, height: EDGE_LABEL_HEIGHT };
}

function labelRouteClearanceDeficit(edge, points, threshold = 8) {
  const candidateLabel = candidateLabelRect(edge, points);
  const candidateExtent = routeBounds(points);
  if (candidateLabel) {
    const labelExtent = rectToBounds(candidateLabel);
    candidateExtent.minX = Math.min(candidateExtent.minX, labelExtent.minX);
    candidateExtent.minY = Math.min(candidateExtent.minY, labelExtent.minY);
    candidateExtent.maxX = Math.max(candidateExtent.maxX, labelExtent.maxX);
    candidateExtent.maxY = Math.max(candidateExtent.maxY, labelExtent.maxY);
  }
  const queryBox = {
    minX: candidateExtent.minX - threshold, minY: candidateExtent.minY - threshold,
    maxX: candidateExtent.maxX + threshold, maxY: candidateExtent.maxY + threshold,
  };
  // Accumulate in the order the routes were registered, which is the order the
  // previous full scan used, so the floating-point sum is identical.
  const items = obstacleGrid.query(queryBox)
    .filter((item) => item.kind === 'route' || item.kind === 'label')
    .sort((left, right) => left.sequence - right.sequence || (left.kind === right.kind ? 0 : left.kind === 'route' ? -1 : 1));
  let deficit = 0;
  for (const item of items) {
    if (item.kind === 'route') {
      if (!candidateLabel) continue;
      const otherPoints = item.routed.points;
      for (let index = 0; index < otherPoints.length - 1; index += 1) {
        const clearance = segmentRectClearance({
          start: otherPoints[index],
          end: otherPoints[index + 1],
        }, candidateLabel);
        if (clearance != null) deficit += Math.max(0, threshold - clearance);
      }
    } else if (candidateLabel || !edge.label) {
      for (let index = 0; index < points.length - 1; index += 1) {
        const clearance = segmentRectClearance({
          start: points[index],
          end: points[index + 1],
        }, item.rect);
        if (clearance != null) deficit += Math.max(0, threshold - clearance);
      }
    }
  }
  return deficit;
}

function placedLabelConflictEvidence(edge, candidateLabel, item, conflictType, points, segmentIndex, clearance) {
  const edgeEvidence = (relation) => ({
    edge: relation.id ?? null, from: relation.from, to: relation.to,
    path: `/edges/${sourceIndexes.edges.get(relation)}`,
  });
  const labelEvidence = (relation, rect) => ({
    label: relation.label,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  });
  return {
    conflictType,
    candidateEdge: edgeEvidence(edge),
    otherEdge: edgeEvidence(item.edge),
    ...(candidateLabel ? { candidateLabel: labelEvidence(edge, candidateLabel) } : {}),
    ...(item.kind === 'label' ? { otherLabel: labelEvidence(item.edge, item.rect) } : {}),
    ...(segmentIndex !== undefined ? {
      segment: {
        edge: conflictType === 'route-label' ? 'candidate' : 'other',
        index: segmentIndex, from: [...points[segmentIndex]], to: [...points[segmentIndex + 1]],
      },
      measuredClearancePx: clearance, requiredClearancePx: 4,
    } : {
      rectangleMarginPx: -2,
      overlapPx: {
        x: Math.min(candidateLabel.x + candidateLabel.width, item.rect.x + item.rect.width) - Math.max(candidateLabel.x, item.rect.x),
        y: Math.min(candidateLabel.y + candidateLabel.height, item.rect.y + item.rect.height) - Math.max(candidateLabel.y, item.rect.y),
      },
    }),
  };
}

function routeClearsPlacedLabels(edge, points, candidateLabel, evidence = null) {
  const candidateExtent = routeBounds(points);
  const queryBox = {
    minX: candidateExtent.minX - 4, minY: candidateExtent.minY - 4,
    maxX: candidateExtent.maxX + 4, maxY: candidateExtent.maxY + 4,
  };
  if (candidateLabel) {
    queryBox.minX = Math.min(queryBox.minX, candidateLabel.x - 4);
    queryBox.minY = Math.min(queryBox.minY, candidateLabel.y - 4);
    queryBox.maxX = Math.max(queryBox.maxX, candidateLabel.x + candidateLabel.width + 4);
    queryBox.maxY = Math.max(queryBox.maxY, candidateLabel.y + candidateLabel.height + 4);
  }
  for (const item of obstacleGrid.query(queryBox)) {
    // A label may sit far from the route it annotates, so both boxes are queried.
    if (item.kind === 'label') {
      if (candidateLabel && rectsOverlap(candidateLabel, item.rect, -2)) {
        if (evidence) Object.assign(evidence, placedLabelConflictEvidence(edge, candidateLabel, item, 'label-label'));
        return false;
      }
      const rect = item.rect;
      // Either axis further than the minimum clearance means no segment can reach it.
      if (Math.max(rect.x - candidateExtent.maxX, candidateExtent.minX - (rect.x + rect.width)) >= 4
        || Math.max(rect.y - candidateExtent.maxY, candidateExtent.minY - (rect.y + rect.height)) >= 4) continue;
      for (let index = 0; index < points.length - 1; index += 1) {
        const clearance = segmentRectClearance({
          start: points[index],
          end: points[index + 1],
        }, rect);
        if (clearance != null && clearance + 0.0001 < 4) {
          if (evidence) Object.assign(evidence, placedLabelConflictEvidence(edge, candidateLabel, item, 'route-label', points, index, clearance));
          return false;
        }
      }
    } else if (item.kind === 'route' && candidateLabel) {
      const otherBounds = item.bounds;
      if (Math.max(candidateLabel.x - otherBounds.maxX, otherBounds.minX - (candidateLabel.x + candidateLabel.width)) >= 4
        || Math.max(candidateLabel.y - otherBounds.maxY, otherBounds.minY - (candidateLabel.y + candidateLabel.height)) >= 4) continue;
      const otherPoints = item.routed.points;
      for (let index = 0; index < otherPoints.length - 1; index += 1) {
        const clearance = segmentRectClearance({
          start: otherPoints[index],
          end: otherPoints[index + 1],
        }, candidateLabel);
        if (clearance != null && clearance + 0.0001 < 4) {
          if (evidence) Object.assign(evidence, placedLabelConflictEvidence(edge, candidateLabel, item, 'label-route', otherPoints, index, clearance));
          return false;
        }
      }
    }
  }
  return true;
}

function routeClearsLegend(points, label) {
  if (!workflowLegendEntries.length) return true;
  const legendRects = workflowLegendRects();
  for (const rect of legendRects) {
    for (let index = 0; index < points.length - 1; index += 1) {
      if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, rect)) return false;
    }
    if (label && rectsOverlap(label, rect)) return false;
  }
  return true;
}

// Scene label obstacles are a pure function of the document and the layout.
let cachedSceneLabelObstacles = null;
function sceneLabelObstacles() {
  if (!cachedSceneLabelObstacles) {
    cachedSceneLabelObstacles = workflowSceneLabelObstacles();
    for (const obstacle of cachedSceneLabelObstacles) {
      obstacleGrid.insert(rectToBounds(obstacle), { kind: 'scene', obstacle });
    }
  }
  return cachedSceneLabelObstacles;
}

function routeClearsSceneLabelObstacles(points, label) {
  // Asking for the cached list also publishes it to the grid.
  sceneLabelObstacles();
  const extent = routeBounds(points);
  const queryBox = {
    minX: extent.minX, minY: extent.minY, maxX: extent.maxX, maxY: extent.maxY,
  };
  if (label) {
    queryBox.minX = Math.min(queryBox.minX, label.x);
    queryBox.minY = Math.min(queryBox.minY, label.y);
    queryBox.maxX = Math.max(queryBox.maxX, label.x + label.width);
    queryBox.maxY = Math.max(queryBox.maxY, label.y + label.height);
  }
  for (const item of obstacleGrid.query(queryBox)) {
    if (item.kind !== 'scene') continue;
    for (let index = 0; index < points.length - 1; index += 1) {
      if (segmentIntersectsRect({ start: points[index], end: points[index + 1] }, item.obstacle)) {
        return false;
      }
    }
    if (label && rectsOverlap(label, item.obstacle)) return false;
  }
  return true;
}

// Composition frames are pure as well; only a frame that reaches the candidate
// can share a border line with it.
let cachedCompositionFrames = null;
function compositionFrames() {
  if (!cachedCompositionFrames) cachedCompositionFrames = workflowCompositionFrames();
  return cachedCompositionFrames;
}

function routeClearsFrameBorders(points) {
  const extent = routeBounds(points);
  const nearFrames = compositionFrames().filter((frame) => boundsOverlap(rectToBounds(frame), extent, 0));
  if (!nearFrames.length) return true;
  return collectBorderRuns({
    routedRelations: [{ points }],
    frames: nearFrames,
  }).length === 0;
}

function routeFitsCanvasOrigin(points, label) {
  return points.every(([x, y]) => x >= 0 && y >= 0)
    && (!label || (label.x >= 0 && label.y >= 0 && label.x + label.width >= 0 && label.y + label.height >= 0));
}

// One ordered contract for acceptance and the first rejection. Cheap and
// selective checks run before expensive clearance work. Direct calls need no
// dispatch table, callbacks or context objects, and never collect evidence.
function readableCandidateRejection(edge, points, from, to, fromSide, toSide) {
  if (points.length < 2) return 'route endpoints';
  if (!orthogonalRoute(points)) return 'orthogonal non-zero segments';
  if (!routeMeetsHardRhythm(points)) return 'readable segment rhythm';
  if (!routeHonorsEndpointSides(points, fromSide, toSide)) return 'perpendicular endpoint-side direction';
  if (!routeClearsEndpointNodes(points, from, to)) return 'node clearance';
  const label = candidateLabelRect(edge, points);
  if (!edge.labelAt && !routeLabelClearsNodes(label)) return 'edge-label node clearance';
  if (!routeClearsSceneLabelObstacles(points, label)) return 'lane/phase/group label clearance';
  if (!routeClearsUnrelatedNodes(edge, points)) return 'node clearance';
  if (!routeClearsPlacedLabels(edge, points, label)) return 'placed edge-label clearance';
  if (!routeFitsCanvasOrigin(points, edge.labelAt ? null : label)) return 'canvas origin';
  if (!routeClearsFrameBorders(points)) return 'structural-frame border clearance';
  if (!routeClearsLegend(points, label)) return 'legend clearance';
  return null;
}

function readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide) {
  return readableCandidateRejection(edge, points, from, to, fromSide, toSide) === null;
}

// Inspect only a rejected preset. Keep successful routing and automatic
// candidate enumeration on the short-circuit feasibility path above.
function readablePresetRejection(edge, points, from, to, fromSide, toSide) {
  const invariant = readableCandidateRejection(edge, points, from, to, fromSide, toSide)
    ?? (!routeMatchesPresetFamily(edge.route, points, from, to) ? 'route preset compatibility' : undefined);
  if (invariant === 'edge-label node clearance') {
    // A label move cannot repair a preset whose stroke also crosses a node.
    // Keep the fast feasibility order, but report the obstructed route first.
    const collision = firstRouteNodeCollision(edge, points);
    if (collision) return { invariant: 'node clearance', ...collision };
  }
  if (invariant === 'placed edge-label clearance') {
    const evidence = {};
    routeClearsPlacedLabels(edge, points, candidateLabelRect(edge, points), evidence);
    return { invariant, ...evidence };
  }
  if (invariant === 'node clearance') {
    return { invariant, ...firstRouteNodeCollision(edge, points) };
  }
  if (invariant === 'readable segment rhythm') {
    const segmentIndex = points.slice(0, -1).findIndex((point, index) => {
      const minimum = hardRouteSegmentMinimum(points, index);
      return Math.hypot(points[index + 1][0] - point[0], points[index + 1][1] - point[1]) + 0.0001 < minimum;
    });
    return {
      invariant,
      segmentIndex,
      actualSegmentPx: Math.hypot(
        points[segmentIndex + 1][0] - points[segmentIndex][0],
        points[segmentIndex + 1][1] - points[segmentIndex][1],
      ),
      requiredSegmentPx: hardRouteSegmentMinimum(points, segmentIndex),
    };
  }
  if (invariant === 'edge-label node clearance') {
    const labelRect = candidateLabelRect(edge, points);
    const obstacle = [...nodes.values()].find((node) => rectsOverlap(labelRect, node, -2));
    return { invariant, labelRect, obstacleNode: obstacle?.id };
  }
  return { invariant };
}

function corridorViaY(start, end, fromSide, toSide, y) {
  const startStub = outwardStub(start, fromSide);
  const endStub = outwardStub(end, toSide);
  return [startStub, [startStub[0], y], [endStub[0], y], endStub];
}

function corridorViaX(start, end, fromSide, toSide, x, stub = 16) {
  const startStub = outwardStub(start, fromSide, stub);
  const endStub = outwardStub(end, toSide, stub);
  return [startStub, [x, startStub[1]], [x, endStub[1]], endStub];
}

function properAxisCrossing(a, b, c, d) {
  const firstHorizontal = Math.abs(a[1] - b[1]) <= 0.0001;
  const secondHorizontal = Math.abs(c[1] - d[1]) <= 0.0001;
  if (firstHorizontal === secondHorizontal) return false;
  const horizontal = firstHorizontal ? [a, b] : [c, d];
  const vertical = firstHorizontal ? [c, d] : [a, b];
  const x = vertical[0][0];
  const y = horizontal[0][1];
  return x > Math.min(horizontal[0][0], horizontal[1][0]) + 0.0001
    && x < Math.max(horizontal[0][0], horizontal[1][0]) - 0.0001
    && y > Math.min(vertical[0][1], vertical[1][1]) + 0.0001
    && y < Math.max(vertical[0][1], vertical[1][1]) - 0.0001;
}

function isReadableAutomaticRoute(edge) {
  return workflow.schema_version === 2
    && !Array.isArray(edge.via)
    && edge.channelX === undefined
    && edge.channelY === undefined
    && (!edge.route || edge.route === 'auto');
}

function independentAutomaticRoute(edge) {
  return workflow.schema_version === 2
    && !edge.via && edge.channelX === undefined && edge.channelY === undefined
    && !edge.labelAt
    && (!edge.route || edge.route === 'auto')
    && (!edge.fromSide || edge.fromSide === 'auto')
    && (!edge.toSide || edge.toSide === 'auto');
}

function routeInteractionMetrics(edge, points) {
  let properCrossingCount = 0;
  let unrelatedBendContactCount = 0;
  let sharedCorridorPx = 0;
  let oppositeParallelDeficit = 0;
  const extent = routeBounds(points);
  const nearbyRoutes = obstacleGrid.query({
    minX: extent.minX - 8, minY: extent.minY - 8,
    maxX: extent.maxX + 8, maxY: extent.maxY + 8,
  })
    .filter((item) => item.kind === 'route')
    .sort((left, right) => left.sequence - right.sequence);
  for (const item of nearbyRoutes) {
    const otherEdge = item.edge;
    const routed = item.routed;
    const sharedEndpoint = [edge.from, edge.to].some((id) => id === otherEdge.from || id === otherEdge.to);
    if (sharedEndpoint && workflow.schema_version !== 2) continue;
    if (!sharedEndpoint && isReadableAutomaticRoute(edge)) {
      unrelatedBendContactCount += polylineBendContacts(points, routed.points).length;
    }
    if (isReadableAutomaticRoute(edge)) {
      oppositeParallelDeficit += longCounterflowDeficit(points, routed.points);
    }
    sharedCorridorPx += collectAmbiguousCorridors({
      routedRelations: [{ relation: edge, points }, { relation: otherEdge, points: routed.points }],
      includeSharedEndpoints: () => workflow.schema_version === 2,
      allowShortWorkflowTrunks: workflow.schema_version === 2,
    }).reduce((total, hit) => total + hit.overlapLength, 0);
    for (let left = 0; left < points.length - 1; left += 1) {
      for (let right = 0; right < routed.points.length - 1; right += 1) {
        if (properAxisCrossing(points[left], points[left + 1], routed.points[right], routed.points[right + 1])) {
          properCrossingCount += 1;
        }
      }
    }
  }
  return { properCrossingCount, unrelatedBendContactCount, sharedCorridorPx, oppositeParallelDeficit };
}

// Prefer a clear existing track for long, close counterflow. This is only a
// candidate preference: same-direction trunks and short endpoint runs stay
// under the existing route contracts, and authored geometry is never edited.
function longCounterflowDeficit(points, otherPoints) {
  const left = normalizeRoutePoints(points);
  const right = normalizeRoutePoints(otherPoints);
  let worst = 0;
  for (let a = 1; a < left.length; a += 1) {
    for (let b = 1; b < right.length; b += 1) {
      const horizontal = Math.abs(left[a][1] - left[a - 1][1]) <= 0.0001
        && Math.abs(right[b][1] - right[b - 1][1]) <= 0.0001;
      const vertical = Math.abs(left[a][0] - left[a - 1][0]) <= 0.0001
        && Math.abs(right[b][0] - right[b - 1][0]) <= 0.0001;
      if (!horizontal && !vertical) continue;
      const axis = horizontal ? 0 : 1;
      if ((left[a][axis] - left[a - 1][axis]) * (right[b][axis] - right[b - 1][axis]) >= 0) continue;
      const gap = Math.abs(left[a][1 - axis] - right[b][1 - axis]);
      if (gap <= 0.0001 || gap >= 8) continue;
      const overlap = Math.min(Math.max(left[a][axis], left[a - 1][axis]), Math.max(right[b][axis], right[b - 1][axis]))
        - Math.max(Math.min(left[a][axis], left[a - 1][axis]), Math.min(right[b][axis], right[b - 1][axis]));
      worst = Math.max(worst, Math.max(0, overlap - 24) * (8 - gap));
    }
  }
  return worst;
}

function automaticForwardReversePx(edge, points) {
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  if (!from || !to || ['return', 'error'].includes(edge.role) || to.col <= from.col) return 0;
  return points.slice(0, -1).reduce((total, point, index) => (
    total + Math.max(0, point[0] - points[index + 1][0])
  ), 0);
}

// Reserve only a measured, feasible horizontal arrival, not a future whole
// route. This preference applies to automatic same-column upward rails only.
const laterArrivalCache = new Map();
function laterArrivalBlockCount(edge, points) {
  if (!independentAutomaticRoute(edge)
    || ['labelDx', 'labelDy', 'labelSegment'].some(field => edge[field] !== undefined)) return 0;
  const from = nodes.get(edge.from), to = nodes.get(edge.to);
  if (from.col !== to.col || to.cy >= from.cy) return 0;
  let cached = laterArrivalCache.get(edge);
  if (!cached || cached.routeCount !== pathCache.size) {
    const arrivals = [];
    const eligible = workflow.edges.filter(incoming => {
      if (incoming === edge || pathCache.has(incoming) || !independentAutomaticRoute(incoming)
        || ['labelDx', 'labelDy', 'labelSegment'].some(field => incoming[field] !== undefined)) return false;
      const source = nodes.get(incoming.from), target = nodes.get(incoming.to);
      return source && target && target.col === from.col && source.col !== target.col
        && target.cy > to.cy && target.cy < from.cy;
    });
    // Skip crowded scenes entirely: no order-dependent first-eight choice,
    // and at most eight prospective feasibility probes for this rail/scene.
    for (const incoming of eligible.length <= 8 ? eligible : []) {
      const source = nodes.get(incoming.from), target = nodes.get(incoming.to);
      const fromSide = source.cx < target.cx ? 'right' : 'left';
      const toSide = source.cx < target.cx ? 'left' : 'right';
      const start = anchor(source, fromSide), end = anchor(target, toSide);
      const prospective = joinRoutePoints(start,
        corridorViaX(start, end, fromSide, toSide, (start[0] + end[0]) / 2), end);
      if (!readableCandidateIsFeasible(incoming, prospective, source, target, fromSide, toSide)) continue;
      const interaction = routeInteractionMetrics(incoming, prospective);
      if (interaction.properCrossingCount || interaction.unrelatedBendContactCount || interaction.sharedCorridorPx
        || labelRouteClearanceDeficit(incoming, prospective)) continue;
      arrivals.push([outwardStub(end, toSide), end]);
    }
    cached = { routeCount: pathCache.size, arrivals };
    laterArrivalCache.set(edge, cached);
  }
  return cached.arrivals.filter(([a, b]) => points.slice(1, -2).some((start, index) => (
    properAxisCrossing(start, points[index + 2], a, b)
  ))).length;
}

function readableCandidateCost(
  edge,
  points,
  ordinal,
  naturalFromSide,
  naturalToSide,
) {
  const interaction = routeInteractionMetrics(edge, points);
  const segmentLengths = points.slice(0, -1).map((point, index) => (
    Math.abs(points[index + 1][0] - point[0]) + Math.abs(points[index + 1][1] - point[1])
  ));
  const routeLength = segmentLengths.reduce((total, length) => total + length, 0);
  const directLength = Math.abs(points.at(-1)[0] - points[0][0]) + Math.abs(points.at(-1)[1] - points[0][1]);
  const interiorPreferred28Deficit = segmentLengths.slice(1, -1)
    .reduce((total, length) => total + Math.max(0, 28 - length), 0);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const canvasGrowthPx = Math.max(0, -minX)
    + Math.max(0, maxX - minimumCanvasWidth)
    + Math.max(0, -minY)
    + Math.max(0, maxY - autoHeight);
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  const naturalStart = anchor(from, naturalFromSide);
  const naturalEnd = anchor(to, naturalToSide);
  const portDisplacementPx = Math.abs(points[0][0] - naturalStart[0])
    + Math.abs(points[0][1] - naturalStart[1])
    + Math.abs(points.at(-1)[0] - naturalEnd[0])
    + Math.abs(points.at(-1)[1] - naturalEnd[1]);
  const legacyCoordinateDisplacement = Math.abs(from.cx - LEGACY_COLUMN_CENTERS[from.col])
    + Math.abs(to.cx - LEGACY_COLUMN_CENTERS[to.col]);
  return {
    automaticForwardReversePx: automaticForwardReversePx(edge, points),
    properCrossingCount: interaction.properCrossingCount,
    unrelatedBendContactCount: interaction.unrelatedBendContactCount,
    sharedCorridorPx: interaction.sharedCorridorPx,
    laterArrivalBlockCount: laterArrivalBlockCount(edge, points),
    labelRouteClearanceDeficit: labelRouteClearanceDeficit(edge, points),
    oppositeParallelDeficit: interaction.oppositeParallelDeficit,
    interiorPreferred28Deficit,
    // Keep bend count first for ordinary routes; avoid a many-fold outer trip
    // solely to save a corner when the endpoints share a column.
    excessiveVerticalTravelPx: independentAutomaticRoute(edge) && from.col === to.col && from.cy !== to.cy
      ? Math.max(0, routeLength - 2 * Math.abs(to.cy - from.cy)) : 0,
    bendCount: Math.max(0, points.length - 2),
    stretchMilli: Math.round((directLength > 0 ? routeLength / directLength : 1) * 1000),
    canvasGrowthPx,
    portDisplacementMilli: Math.round(portDisplacementPx * 1000),
    legacyCoordinateDisplacement,
    stableCandidateOrdinal: ordinal,
  };
}

function compareCost(left, right) {
  for (const dimension of READABLE_CANDIDATE_COST_PRIORITY) {
    if ((left[dimension] || 0) !== (right[dimension] || 0)) {
      return (left[dimension] || 0) - (right[dimension] || 0);
    }
  }
  return 0;
}

function readableAutomaticCandidateSet(
  edge,
  from,
  to,
  start,
  end,
  fromSide,
  toSide,
  {
    ordinalOffset = 0,
    naturalFromSide = fromSide,
    naturalToSide = toSide,
  } = {},
) {
  const midX = (start[0] + end[0]) / 2;
  const laneGapY = from.lane === to.lane
    ? laneTop(from.lane) - 16
    : gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
  const topY = Math.max(8, Math.min(laneTop(from.lane), laneTop(to.lane)) - 16);
  const bottomY = Math.max(
    laneTop(from.lane) + laneHeight(from.lane),
    laneTop(to.lane) + laneHeight(to.lane),
  ) + 16;
  const outsideLeft = layout.laneX - 20;
  const outsideRight = layout.laneX + layout.laneW + 12;
  const rawCandidates = [
    { family: 'facing-straight', via: [] },
    { family: 'horizontal-then-vertical', via: [[end[0], start[1]]] },
    { family: 'vertical-then-horizontal', via: [[start[0], end[1]]] },
    { family: 'lane-gap-corridor', via: corridorViaY(start, end, fromSide, toSide, laneGapY) },
    { family: 'column-gap-corridor', via: corridorViaX(start, end, fromSide, toSide, midX) },
    { family: 'outside-left', via: corridorViaX(start, end, fromSide, toSide, outsideLeft) },
    { family: 'outside-right', via: corridorViaX(start, end, fromSide, toSide, outsideRight) },
    { family: 'top-corridor', via: corridorViaY(start, end, fromSide, toSide, topY) },
    { family: 'bottom-corridor', via: corridorViaY(start, end, fromSide, toSide, bottomY) },
    // A full 16px stub may put a cross-lane arrival through a lane title.
    // Try the existing hard minimum too; the same feasibility and route
    // interaction checks decide whether this opens a clear outer corridor.
    ...(layoutFeedback.reverseSourcePorts ? [{ family: 'outside-left-short-stubs', via: corridorViaX(start, end, fromSide, toSide, outsideLeft, HARD_ROUTE_RHYTHM.endpoint) },
    { family: 'outside-right-short-stubs', via: corridorViaX(start, end, fromSide, toSide, outsideRight, HARD_ROUTE_RHYTHM.endpoint) }] : []),
    // Offset tracks let several routes through one gap run side by side.
    ...[-12, 12, -24, 24].flatMap((offset) => [
      { family: 'lane-gap-corridor', via: corridorViaY(start, end, fromSide, toSide, laneGapY + offset) },
      { family: 'column-gap-corridor', via: corridorViaX(start, end, fromSide, toSide, midX + offset) },
    ]),
  ].map((candidate) => ({
    ...candidate,
    // Failed-route diagnostics also inspect rejected candidates. Keep their
    // complete geometry before filtering for feasible routes.
    points: joinRoutePoints(start, candidate.via, end),
  }));
  const candidates = rawCandidates.map((candidate, ordinal) => ({
    ...candidate,
    ordinal: ordinalOffset + ordinal,
  })).filter(({ points }) => (
    readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)
  )).map((candidate) => ({
    ...candidate,
    cost: readableCandidateCost(
      edge,
      candidate.points,
      candidate.ordinal,
      naturalFromSide,
      naturalToSide,
    ),
  })).sort((left, right) => compareCost(left.cost, right.cost));
  return { rawCandidates, candidates, outsideRight };
}

function readableAutomaticVia(edge, from, to, start, end, fromSide, toSide) {
  const { rawCandidates, candidates, outsideRight } = readableAutomaticCandidateSet(
    edge,
    from,
    to,
    start,
    end,
    fromSide,
    toSide,
  );

  if (candidates.length) return candidates[0].points.slice(1, -1);
  const outsideRightCandidate = rawCandidates.find(({ family }) => family === 'outside-right');
  if (outsideRightCandidate) {
    const currentPoints = normalizeRoutePoints([start, ...outsideRightCandidate.via, end]);
    const labelRect = candidateLabelRect(edge, currentPoints);
    let outsideRightMinX = outsideRight;
    if (labelRect) {
      // Only obstacles whose box can reach the label rect can push the corridor.
      const labelQuery = {
        minX: labelRect.x - 4, minY: labelRect.y - 4,
        maxX: labelRect.x + labelRect.width + 4, maxY: labelRect.y + labelRect.height + 4,
      };
      for (const item of obstacleGrid.query(labelQuery)) {
        if (item.kind === 'node') {
          if (!rectsOverlap(labelRect, item.node, -2)) continue;
          const rightwardLabelDeficit = item.node.x + item.node.width - 2 - labelRect.x;
          if (rightwardLabelDeficit > 0) {
            outsideRightMinX = Math.max(outsideRightMinX, outsideRight + rightwardLabelDeficit * 2);
          }
        } else if (item.kind === 'label') {
          if (!rectsOverlap(labelRect, item.rect, -2)) continue;
          const rightwardLabelDeficit = item.rect.x + item.rect.width - 2 - labelRect.x;
          if (rightwardLabelDeficit > 0) {
            outsideRightMinX = Math.max(outsideRightMinX, outsideRight + rightwardLabelDeficit * 2);
          }
        } else if (item.kind === 'route') {
          const otherPoints = item.routed.points;
          for (let index = 0; index < otherPoints.length - 1; index += 1) {
            const clearance = segmentRectClearance({
              start: otherPoints[index],
              end: otherPoints[index + 1],
            }, labelRect);
            if (clearance == null || clearance + 0.0001 >= 4) continue;
            const rightwardLabelDeficit = Math.max(otherPoints[index][0], otherPoints[index + 1][0])
              + 4 - labelRect.x;
            if (rightwardLabelDeficit > 0) {
              outsideRightMinX = Math.max(outsideRightMinX, outsideRight + rightwardLabelDeficit * 2);
            }
          }
        }
      }
    }
    outsideRightMinX = Math.ceil(outsideRightMinX * 1000) / 1000;
    const rightmostPlacedX = Math.max(outsideRight, rightmostNodeEdge, rightmostRoutedEdge);
    let probeGrowth = Math.max(
      32,
      labelRect?.width ?? 0,
      rightmostPlacedX + 16 - outsideRightMinX,
    );
    let lastInfeasibleX = outsideRight;
    for (let probe = 0; probe < 7; probe += 1) {
      if (outsideRightMinX > outsideRight + 0.0001) {
        const expandedPoints = normalizeRoutePoints([
          start,
          ...corridorViaX(start, end, fromSide, toSide, outsideRightMinX),
          end,
        ]);
        if (readableCandidateIsFeasible(edge, expandedPoints, from, to, fromSide, toSide)) {
          let feasibleX = outsideRightMinX;
          let feasiblePoints = expandedPoints;
          let infeasibleX = lastInfeasibleX;
          for (let refinement = 0;
            refinement < 53 && feasibleX - infeasibleX > 0.001;
            refinement += 1) {
            const midpointX = Math.ceil(((infeasibleX + feasibleX) / 2) * 1000) / 1000;
            if (midpointX >= feasibleX - 0.0001) break;
            const midpointPoints = normalizeRoutePoints([
              start,
              ...corridorViaX(start, end, fromSide, toSide, midpointX),
              end,
            ]);
            if (readableCandidateIsFeasible(
              edge,
              midpointPoints,
              from,
              to,
              fromSide,
              toSide,
            )) {
              feasibleX = midpointX;
              feasiblePoints = midpointPoints;
            } else {
              infeasibleX = midpointX;
            }
          }
          return feasiblePoints.slice(1, -1);
        }
        lastInfeasibleX = outsideRightMinX;
      }
      outsideRightMinX = Math.ceil((outsideRightMinX + probeGrowth) * 1000) / 1000;
      probeGrowth *= 2;
    }
  }
  const hasRelevantAbsolutePin = Array.isArray(edge.labelAt)
    || [...pathCache.keys()].some((otherEdge) => (
      Array.isArray(otherEdge.labelAt) || hasAbsoluteRoutePins(otherEdge)
    ));
  if (hasRelevantAbsolutePin) classifyFailedAutomaticCandidatePins(edge, rawCandidates);
  const horizontallyFacing = (
    fromSide === 'right' && toSide === 'left' && end[0] > start[0]
  ) || (
    fromSide === 'left' && toSide === 'right' && start[0] > end[0]
  );
  if (horizontallyFacing && from.col !== to.col) {
    const fromCol = Math.min(from.col, to.col);
    const toCol = Math.max(from.col, to.col);
    const requiredRankGap = from.width / 2 + 32 + to.width / 2;
    const actualRankGap = layout.colXs[toCol] - layout.colXs[fromCol];
    if (actualRankGap + 0.0001 < requiredRankGap) {
      throw new WorkflowLayoutFeedback({
        kind: 'rank-gap-minimum',
        fromCol,
        toCol,
        minimum: Math.ceil(requiredRankGap * 1000) / 1000,
        edge: edge.id ?? null,
        from: edge.from,
        to: edge.to,
        attemptedCandidateFamilies: rawCandidates.map(({ family }) => family),
        candidateCount: rawCandidates.length,
      });
    }
  }
  if (from.lane !== to.lane && layout.laneGap < 32) {
    throw new WorkflowLayoutFeedback({
      kind: 'lane-gap-minimum',
      minimum: 32,
      edge: edge.id ?? null,
      from: edge.from,
      to: edge.to,
      attemptedCandidateFamilies: rawCandidates.map(({ family }) => family),
      candidateCount: rawCandidates.length,
    });
  }
  const message = `Workflow edge "${workflowEdgeName(edge)}" has no feasible readable-v2 automatic route.`;
  throwDiagnosticError(message, [{
    code: 'workflow/solver-budget-exhausted',
    severity: 'error',
    message,
    subject: {
      diagramType: 'workflow',
      edge: edge.id ?? null,
      from: edge.from,
      to: edge.to,
    },
    evidence: {
      attemptedCandidateFamilies: rawCandidates.map(({ family }) => family),
      candidateCount: rawCandidates.length,
    },
    supportedFixes: [],
  }]);
}

function readablePresetVia(edge, from, to, start, end, fromSide, toSide) {
  const preset = edge.route;
  let via;
  switch (preset) {
    case 'straight':
      via = [];
      break;
    case 'drop': {
      const y = gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
      via = [[start[0], y], [end[0], y]];
      break;
    }
    case 'outside-right': {
      const x = layout.laneX + layout.laneW + 12;
      via = [[x, start[1]], [x, end[1]]];
      break;
    }
    case 'return-left': {
      const x = Math.min(from.x, to.x) - 28;
      via = [[x, start[1]], [x, end[1]]];
      break;
    }
    case 'bottom-channel': {
      const y = Math.max(from.y + from.height, to.y + to.height) + 32;
      via = [[start[0], y], [end[0], y]];
      break;
    }
    case 'up-channel': {
      const y = Math.min(from.y, to.y) - 28;
      via = [[start[0], y], [end[0], y]];
      break;
    }
    default:
      return readableAutomaticVia(edge, from, to, start, end, fromSide, toSide);
  }
  const points = joinRoutePoints(start, via, end);
  if (readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)
    && routeMatchesPresetFamily(preset, points, from, to)) {
    return points.slice(1, -1);
  }
  const rejection = readablePresetRejection(edge, points, from, to, fromSide, toSide);
  const obstacle = rejection.obstacleNode
    ? `: ${rejection.segmentIndex === undefined ? 'its label' : `segment ${rejection.segmentIndex}`} intersects node "${rejection.obstacleNode}"`
    : '';
  const message = `Workflow edge "${workflowEdgeName(edge)}" cannot satisfy route preset "${preset}": candidate violates ${rejection.invariant}${obstacle}.`;
  const edgeIndex = workflow.edges.indexOf(edge);
  const authoredEdgeIndex = sourceIndexes.edges.get(edge);
  const edgeName = workflowEdgeName(edge);
  const supportedFixes = [];
  if (discoverFixes && rejection.invariant === 'edge-label node clearance' && edge.label
    && ['labelAt', 'labelDx', 'labelDy', 'labelSegment'].every((field) => edge[field] === undefined)) {
    for (let segment = 0; segment < Math.min(points.length - 1, 3); segment += 1) {
      const fix = verifiedEdgeFix(
        edge,
        `set labelSegment on edge "${edgeName}" to ${segment}`,
        (candidate) => { candidate.labelSegment = segment; },
      );
      if (fix) {
        supportedFixes.push(fix);
        break;
      }
    }
  }
  for (const candidatePreset of ['straight', 'drop', 'outside-right', 'return-left', 'bottom-channel', 'up-channel']) {
    if (candidatePreset === preset) continue;
    if (acceptsFix((document) => {
      document.edges[edgeIndex].route = candidatePreset;
    })) {
      supportedFixes.push(`set edge "${edgeName}" route to verified preset "${candidatePreset}"`);
    }
  }
  if (acceptsFix((document) => {
    delete document.edges[edgeIndex].route;
  })) {
    supportedFixes.push(`remove route from edge "${edgeName}" so readable-v2 can use its verified automatic candidate`);
  }
  throwDiagnosticError(message, [{
    code: 'workflow/route-preset-conflict',
    severity: 'error',
    message,
    subject: {
      diagramType: 'workflow',
      edge: edge.id ?? null,
      from: edge.from,
      to: edge.to,
      route: preset,
      path: `/edges/${authoredEdgeIndex}/route`,
    },
    evidence: {
      ...rejection,
      attemptedCandidateFamily: preset,
      points,
      fromSide,
      toSide,
      requiredEndpointStubPx: HARD_ROUTE_RHYTHM.endpoint,
      requiredInteriorSegmentPx: HARD_ROUTE_RHYTHM.interior,
      requiredDirectClearancePx: HARD_ROUTE_RHYTHM.direct,
    },
    supportedFixes,
  }]);
}

function routeVia(
  edge,
  from,
  to,
  start,
  end,
  fromSide,
  toSide,
  { validateReadablePreset = true } = {},
) {
  if (edge.via) return edge.via;
  const hasCoordinatePins = edge.channelX !== undefined || edge.channelY !== undefined;
  if (workflow.schema_version === 2
    && edge.route
    && edge.route !== 'auto'
    && !hasCoordinatePins
    && validateReadablePreset) {
    return readablePresetVia(edge, from, to, start, end, fromSide, toSide);
  }
  switch (edge.route || 'auto') {
    case 'straight':
      return [];
    case 'drop': {
      const y = edge.channelY ?? gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
      return [[start[0], y], [end[0], y]];
    }
    case 'outside-right': {
      const x = edge.channelX ?? layout.laneX + layout.laneW + 12;
      return [[x, start[1]], [x, end[1]]];
    }
    case 'return-left': {
      const x = edge.channelX ?? Math.min(from.x, to.x) - 28;
      return [[x, start[1]], [x, end[1]]];
    }
    case 'bottom-channel': {
      const y = edge.channelY ?? Math.max(from.y + from.height, to.y + to.height) + 32;
      return [[start[0], y], [end[0], y]];
    }
    case 'up-channel': {
      const y = edge.channelY ?? Math.min(from.y, to.y) - 28;
      return [[start[0], y], [end[0], y]];
    }
    case 'auto':
    default: {
      if (workflow.schema_version === 2) {
        if (edge.channelX !== undefined && edge.channelY !== undefined) {
          return [[edge.channelX, start[1]], [edge.channelX, edge.channelY], [end[0], edge.channelY]];
        }
        if (edge.channelX !== undefined) return [[edge.channelX, start[1]], [edge.channelX, end[1]]];
        if (edge.channelY !== undefined) return [[start[0], edge.channelY], [end[0], edge.channelY]];
        return readableAutomaticVia(edge, from, to, start, end, fromSide, toSide);
      }
      if (from.lane === to.lane) return sameLaneAutoVia(start, end);
      const oneBendVia = oneBendCrossLaneVia(edge, start, end, fromSide, toSide);
      if (oneBendVia) return oneBendVia;
      const y = gapYBetween(from.lane, to.lane, edge.bias ?? 0.5);
      return [[start[0], y], [end[0], y]];
    }
  }
}

function workflowEdgeLabelPoint(edge, points) {
  if (workflow.schema_version === 1) {
    if (edge.labelAt || Number.isInteger(edge.labelSegment) || points.length !== 3) {
      return labelPoint(edge, points);
    }
    const segmentLengths = [0, 1].map((index) => Math.hypot(
      points[index + 1][0] - points[index][0],
      points[index + 1][1] - points[index][1],
    ));
    const labelSegment = segmentLengths[0] >= segmentLengths[1] ? 0 : 1;
    const point = labelPoint({ ...edge, labelSegment }, points);
    if (points[labelSegment][0] === points[labelSegment + 1][0]) point[1] += 10;
    return point;
  }
  if (!edge.labelAt && !Number.isInteger(edge.labelSegment)
    && edge.labelDx === undefined && edge.labelDy === undefined
    && points.length === 2 && points[0][0] === points[1][0]) {
    // Center implicit v2 vertical labels in the corridor. Authored offsets
    // retain their existing source-relative anchor, including explicit zero.
    const x = points[0][0];
    let labelSide = 0;
    if (layoutFeedback.fanInLabelClearance && !preservesWorkflowAbsoluteGeometry(workflow)) {
      // On a failed-route retry, leave the shared arrival side open. The
      // label stays beside its own straight edge, with an 8px mask gap;
      // normal node, route, label and frame checks still decide feasibility.
      const incoming = workflow.edges.filter(other => other !== edge && other.to === edge.to)
        .map(other => nodes.get(other.from)?.cx)
        .filter(value => Number.isFinite(value) && Math.abs(value - x) > 4);
      if (incoming.length && incoming.every(value => value < x)) labelSide = 1;
      else if (incoming.length && incoming.every(value => value > x)) labelSide = -1;
    }
    return [x + labelSide * (workflowLabelWidth(edge.label, edge) / 2 + 8),
      (points[0][1] + points[1][1]) / 2];
  }
  if (edge.labelAt || Number.isInteger(edge.labelSegment) || points.length <= 2) {
    return labelPoint(edge, points);
  }
  const segments = points.slice(0, -1).map((point, index) => ({
    index,
    horizontal: Math.abs(points[index + 1][1] - point[1]) <= 0.0001,
    length: Math.hypot(
      points[index + 1][0] - point[0],
      points[index + 1][1] - point[1],
    ),
  })).sort((left, right) => (
    Number(right.horizontal) - Number(left.horizontal)
    || right.length - left.length
    || left.index - right.index
  ));
  const pointOn = (labelSegment) => {
    const point = labelPoint({ ...edge, labelSegment }, points);
    if (points[labelSegment][0] === points[labelSegment + 1][0]) point[1] += 10;
    return point;
  };
  // The longest horizontal run is the preferred home, but a run shorter than
  // its label pushes the label onto a node, and the planner then detours the
  // whole edge to manufacture a longer run. When the preferred run is that
  // short, use the next run that keeps the label clear of every node and
  // inside one lane, off the lane dividers, before giving up on it.
  const width = workflowLabelWidth(edge.label, edge);
  const clearOfNodes = ([lx, ly]) => {
    const rect = { x: lx - width / 2, y: ly - EDGE_LABEL_ASCENT, width, height: EDGE_LABEL_HEIGHT };
    return ![...nodes.values()].some((node) => rectsOverlap(rect, node, -2));
  };
  const insideOneLane = ([lx, ly]) => lx - width / 2 >= layout.laneX + 4
    && lx + width / 2 <= layout.laneX + layout.laneW - 4
    && asArray(workflow.lanes).some((lane, index) => {
    const top = laneTop(lane.id);
    return ly - EDGE_LABEL_ASCENT >= top + 4
      && ly - EDGE_LABEL_ASCENT + EDGE_LABEL_HEIGHT <= top + laneHeight(index) - 4;
  });
  const preferred = pointOn(segments[0]?.index ?? 0);
  if (!edge.label || !segments[0]?.horizontal || segments[0].length >= width + 8
      || clearOfNodes(preferred)) return preferred;
  for (const segment of segments.slice(1)) {
    if (segment.length < 28) continue;
    const point = pointOn(segment.index);
    if (clearOfNodes(point) && insideOneLane(point)) return point;
  }
  return preferred;
}

function edgeSides(edge) {
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  const resolved = workflow.schema_version === 2 ? readableSideCache.get(edge) : null;
  if (resolved) return resolved;
  const oneBendSides = automaticOneBendSides(edge, from, to);
  if (oneBendSides) return oneBendSides;
  if (workflow.schema_version === 2
    && layout.channelLabelEdgeKeys?.has(stableValueKey(edge))
    && !edge.fromSide
    && !edge.toSide) {
    return { fromSide: 'top', toSide: 'top' };
  }
  return {
    fromSide: chosenSide(edge.fromSide, defaultFromSide(from, to)),
    toSide: chosenSide(edge.toSide, defaultToSide(from, to)),
  };
}

// Drop is a relative family, not an absolute endpoint coordinate. Include it
// in port allocation without changing the authored edge or shared v1 policy.
const portOriginals = new Map();
const portRelations = workflow.edges.map(edge => {
  if (!layoutFeedback.reverseSourcePorts || workflow.schema_version !== 2
    || edge.route !== 'drop' || hasAbsoluteRoutePins(edge) || edge.labelAt) return edge;
  const relative = { ...edge, route: 'auto' };
  portOriginals.set(relative, edge);
  return relative;
});
function allocatedPortSides(edge) {
  if (workflow.schema_version === 2 && edge.route === 'drop' && !hasAbsoluteRoutePins(edge)) {
    const down = nodes.get(edge.to).cy >= nodes.get(edge.from).cy;
    return { fromSide: chosenSide(edge.fromSide, down ? 'bottom' : 'top'),
      toSide: chosenSide(edge.toSide, down ? 'top' : 'bottom') };
  }
  return edgeSides(edge);
}
const automaticPorts = new Map([...automaticPortSpread(portRelations, nodes, {
  spacingFor: (left, right) => portOriginals.has(left) || portOriginals.has(right)
    ? Math.max(HARD_ROUTE_RHYTHM.interior,
      (workflowLabelWidth(left.label, left) + workflowLabelWidth(right.label, right)) / 2 + 8) : 14,
  sideFor: (edge, endpoint) => allocatedPortSides(portOriginals.get(edge) || edge)[endpoint === 'source' ? 'fromSide' : 'toSide'],
})].map(([edge, ports]) => [portOriginals.get(edge) || edge, ports]));

if (layoutFeedback.reverseSourcePorts) {
  for (const [edge, ports] of automaticPorts) {
    if (edge.from !== layoutFeedback.reverseSourcePorts || !ports.from) continue;
    const node = nodes.get(edge.from);
    const side = allocatedPortSides(edge).fromSide;
    const axis = side === 'left' || side === 'right' ? 1 : 0;
    ports.from = [...ports.from];
    ports.from[axis] = 2 * (axis === 0 ? node.cx : node.cy) - ports.from[axis];
  }
}

function automaticPortObstacles(edge, node, axis, center) {
  const occupied = [];
  for (const [other, routed] of nodeRoutes.get(node.id) ?? []) {
    for (const endpoint of ['from', 'to']) {
      if (other[endpoint] !== node.id) continue;
      const point = endpoint === 'from' ? routed.points[0] : routed.points.at(-1);
      const ownWidth = workflowEdgeStrokeWidth(edge);
      const otherWidth = workflowEdgeStrokeWidth(other);
      if (Math.abs(point[1 - axis] - center[1 - axis]) < 0.0001) {
        occupied.push({ coordinate: point[axis], clearance: Math.max(16, 3.5 * (ownWidth + otherWidth)) });
      }
    }
  }
  return occupied;
}

function automaticPortClearance(edge, node, side) {
  const verticalSide = side === 'left' || side === 'right';
  const axis = verticalSide ? 1 : 0;
  const center = anchor(node, side);
  const occupied = automaticPortObstacles(edge, node, axis, center);
  return point => occupied.every(({ coordinate, clearance }) => Math.abs(coordinate - point[axis]) >= clearance - 0.0001);
}

function automaticPortCandidates(edge, node, side, preferred, counterpart) {
  if ((!independentAutomaticRoute(edge) && !layoutFeedback.reverseSourcePorts)
    || !isReadableAutomaticRoute(edge) || edge.labelAt) return [preferred];
  const verticalSide = side === 'left' || side === 'right';
  const axis = verticalSide ? 1 : 0;
  const center = anchor(node, side);
  const occupied = automaticPortObstacles(edge, node, axis, center);
  const blocking = (point) => occupied.filter(({ coordinate, clearance }) => !(Math.abs(coordinate - point[axis]) >= clearance - 0.0001));
  if (!blocking(preferred).length) return [preferred];
  const candidates = [];
  const extent = verticalSide ? node.height : node.width;
  const direction = (verticalSide ? counterpart.cy : counterpart.cx) >= center[axis] ? 1 : -1;
  const limit = extent / 2 - 16;
  const lastOffset = Math.floor(limit / 12) * 12;
  for (let offset = 0; offset <= limit;) {
    let nextClearOffset = Infinity;
    for (const sign of [direction, -direction]) {
      const point = [...center];
      point[axis] += sign * offset;
      const obstacles = blocking(point);
      if (!obstacles.length && !candidates.some((candidate) => candidate[axis] === point[axis])) candidates.push(point);
      let blockedUntil = offset;
      for (const { coordinate, clearance } of obstacles) {
        // Rounding can reach a clear coordinate before the exact interval end.
        const rounding = 2 * Number.EPSILON * Math.abs(coordinate)
          + 2 * Number.EPSILON * Math.abs(center[axis]) + 2 * Number.EPSILON * clearance;
        blockedUntil = Math.max(blockedUntil, sign * (coordinate - center[axis]) + clearance - 0.0001 - rounding);
      }
      nextClearOffset = Math.min(nextClearOffset, blockedUntil);
    }
    if (candidates.length >= 2) return candidates.slice(0, 2);
    let nextOffset = offset + Math.max(12, offset * Number.EPSILON);
    const positive = center[axis] + offset, negative = center[axis] - offset;
    if (center[axis] + nextOffset === positive && center[axis] - nextOffset === negative) {
      // Skip repeated coordinates, not later usable ports. Keep the 12px grid.
      const minimumStep = Math.min(Math.abs(positive), Math.abs(negative)) * Number.EPSILON / 2;
      nextOffset = Math.max(nextOffset, Math.ceil((offset + minimumStep) / 12) * 12);
    }
    // Earlier offsets remain inside an occupied interval on both sides.
    nextOffset = Math.min(Math.max(nextOffset, Math.ceil(nextClearOffset / 12) * 12), lastOffset);
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }
  return candidates.length ? candidates : [preferred];
}

function automaticEndpointRepairs(edge, selected, from, to, naturalFromSide, naturalToSide, narrowSlots = false) {
  if (!independentAutomaticRoute(edge)
    || ['labelDx', 'labelDy', 'labelSegment', 'bias'].some(field => edge[field] !== undefined)
    || selected.cost.properCrossingCount !== 0
    || (!selected.cost.sharedCorridorPx && !selected.cost.unrelatedBendContactCount)
    || selected.points.length < 3) return [];
  const corridorHits = (points) => [...pathCache].flatMap(([relation, routed]) => (
    collectAmbiguousCorridors({
      routedRelations: [{ relation: edge, points }, { relation, points: routed.points }],
      includeSharedEndpoints: () => true,
      allowShortWorkflowTrunks: true,
    })
  ));
  const originalHits = corridorHits(selected.points);
  const originalNeighbours = new Set(originalHits.map(hit => hit.right.relation));
  const contacts = selected.cost.unrelatedBendContactCount ? [...pathCache].flatMap(([other, routed]) => (
    [edge.from, edge.to].some(id => id === other.from || id === other.to)
      ? [] : polylineBendContacts(selected.points, routed.points)
  )) : [];
  const arrowRelation = relation => ({ ...relation, width: workflowEdgeStrokeWidth(relation) });
  const ownArrow = arrowRelation(edge);
  const incoming = [...(nodeRoutes.get(edge.to) ?? [])].map(([relation, routed]) => ({
    relation: arrowRelation(relation), points: routed.points,
  }));
  const repairs = [];
  for (const endpoint of ['from', 'to']) {
    const first = endpoint === 'from';
    const endpointIndex = first ? 0 : selected.points.length - 1;
    const segmentIndex = first ? 0 : selected.points.length - 2;
    const corner = selected.points[first ? 1 : selected.points.length - 2];
    const touchingCorner = contacts.some(point => Math.hypot(point[0] - corner[0], point[1] - corner[1]) <= 0.0001);
    if (!touchingCorner && !originalHits.some(hit => hit.leftSegment === segmentIndex)) continue;
    const node = first ? from : to;
    const side = first ? selected.fromSide : selected.toSide;
    const axis = side === 'left' || side === 'right' ? 1 : 0;
    const minimum = (axis ? node.y : node.x) + 16;
    const maximum = (axis ? node.y + node.height : node.x + node.width) - 16;
    // Keep the side, its perpendicular stub, and the existing corner gutter.
    // Small slides can separate source strokes or a source from an arrow even
    // when the normal 12px port-spread step cannot fit on a 52px node side.
    const offsets = [-8, 8, -10, 10];
    if (narrowSlots) {
      const ownFootprint = (first ? 0.5 : 3.5) * workflowEdgeStrokeWidth(edge);
      let slots = [[minimum, maximum]];
      for (const [relation, routed] of nodeRoutes.get(node.id) ?? []) {
        for (const otherEndpoint of ['from', 'to']) {
          if (relation[otherEndpoint] !== node.id) continue;
          const point = otherEndpoint === 'from' ? routed.points[0] : routed.points.at(-1);
          if (Math.abs(point[1 - axis] - selected.points[endpointIndex][1 - axis]) > 0.0001) continue;
          const radius = ownFootprint + (otherEndpoint === 'from' ? 0.5 : 3.5) * workflowEdgeStrokeWidth(relation);
          const low = point[axis] - radius, high = point[axis] + radius;
          slots = slots.flatMap(([start, end]) => high <= start || low >= end
            ? [[start, end]]
            : [[start, Math.min(end, low)], [Math.max(start, high), end]].filter(([a, b]) => b > a));
        }
      }
      offsets.push(...slots.map(([start, end]) => (start + end) / 2 - selected.points[endpointIndex][axis])
        .sort((a, b) => Math.abs(a) - Math.abs(b) || a - b).slice(0, 4));
    }
    for (const offset of offsets) {
      const points = selected.points.map(point => [...point]);
      points[endpointIndex][axis] += offset;
      points[first ? 1 : points.length - 2][axis] += offset;
      if (points[endpointIndex][axis] < minimum || points[endpointIndex][axis] > maximum) continue;
      const endpointFootprint = (first ? 0.5 : 3.5) * workflowEdgeStrokeWidth(edge);
      const clearPort = [...(nodeRoutes.get(node.id) ?? [])].every(([relation, routed]) => (
        ['from', 'to'].every(otherEndpoint => {
          if (relation[otherEndpoint] !== node.id) return true;
          const point = otherEndpoint === 'from' ? routed.points[0] : routed.points.at(-1);
          if (Math.abs(point[1 - axis] - points[endpointIndex][1 - axis]) > 0.0001) return true;
          const otherFootprint = (otherEndpoint === 'from' ? 0.5 : 3.5) * workflowEdgeStrokeWidth(relation);
          return Math.abs(point[axis] - points[endpointIndex][axis]) + 0.0001 >= endpointFootprint + otherFootprint;
        })
      ));
      if (!clearPort) continue;
      if (!readableCandidateIsFeasible(edge, points, from, to, selected.fromSide, selected.toSide)) continue;
      const cost = readableCandidateCost(edge, points, selected.cost.stableCandidateOrdinal, naturalFromSide, naturalToSide);
      if (cost.properCrossingCount !== 0
        || cost.unrelatedBendContactCount > selected.cost.unrelatedBendContactCount
        || cost.sharedCorridorPx > selected.cost.sharedCorridorPx
        || (cost.sharedCorridorPx === selected.cost.sharedCorridorPx
          && cost.unrelatedBendContactCount === selected.cost.unrelatedBendContactCount)) continue;
      if (corridorHits(points).some(hit => !originalNeighbours.has(hit.right.relation))) continue;
      if (collectArrowheadCollisions({
        routedRelations: [{ relation: ownArrow, points }, ...incoming],
        allowShortWorkflowTrunks: true,
      }).some(hit => hit.left.relation === ownArrow || hit.right.relation === ownArrow)) continue;
      repairs.push({ ...selected, points, cost });
    }
  }
  return repairs;
}

// The fixed center/offset tracks can miss the open space beside a column.
// Only expand a severe vertical detour: try at most 24 nearby node-side tracks,
// preserving the existing feasibility, port and interaction checks.
function readableInternalDetourPlans(edge, selected, from, to, naturalFromSide, naturalToSide) {
  if (!independentAutomaticRoute(edge) || from.col !== to.col) return [];
  const length = selected.points.slice(1).reduce((sum, point, index) => sum
    + Math.abs(point[0] - selected.points[index][0]) + Math.abs(point[1] - selected.points[index][1]), 0);
  const direct = Math.abs(to.cx - from.cx) + Math.abs(to.cy - from.cy);
  if (length <= direct * 2 || length - direct <= 64) return [];
  const down = to.cy > from.cy;
  const fromSide = down ? 'bottom' : 'top';
  const toSide = down ? 'top' : 'bottom';
  const starts = automaticPortCandidates(edge, from, fromSide, anchor(from, fromSide), to);
  const ends = automaticPortCandidates(edge, to, toSide, anchor(to, toSide), from);
  const midX = (from.cx + to.cx) / 2;
  const lowY = Math.min(from.cy, to.cy);
  const highY = Math.max(from.cy, to.cy);
  const tracks = [...new Set([...nodes.values()]
    .filter(node => node.y <= highY && node.y + node.height >= lowY)
    .flatMap(node => [node.x - 8, node.x + node.width + 8]))]
    .filter(x => x >= layout.laneX + 4 && x <= layout.laneX + layout.laneW - 4)
    .sort((a, b) => Math.abs(a - midX) - Math.abs(b - midX) || a - b).slice(0, 24);
  const plans = [];
  for (const start of starts) for (const end of ends) for (const x of tracks) {
    const points = joinRoutePoints(start, corridorViaX(start, end, fromSide, toSide, x), end);
    if (!readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) continue;
    plans.push({
      points, fromSide, toSide, family: 'internal-detour',
      cost: readableCandidateCost(edge, points, 10000 + plans.length, naturalFromSide, naturalToSide),
    });
  }
  return plans;
}

// Fixed offset tracks can miss a free corridor around several occupied rows.
// Search only after the cheaper automatic plans still collide; pins retain
// their existing paths. Four side pairs and explicit grid budgets bound work.
function readableFreeSpacePlans(edge, selected, from, to, naturalFromSide, naturalToSide) {
  if (!independentAutomaticRoute(edge) || from.lane === to.lane
    || ['labelDx', 'labelDy', 'labelSegment', 'bias'].some(field => edge[field] !== undefined)
    || (!selected.cost.sharedCorridorPx && !selected.cost.properCrossingCount
      && !selected.cost.unrelatedBendContactCount)) return [];
  const obstacles = [];
  const add = (x, y, width, height, padding) => obstacles.push({
    x: x - padding, y: y - padding, width: width + padding * 2, height: height + padding * 2,
  });
  for (const node of nodes.values()) add(node.x, node.y, node.width, node.height, 8);
  sceneLabelObstacles();
  for (const item of obstacleGrid.query({ minX: 0, minY: 0,
    maxX: layout.laneX + layout.laneW + 64, maxY: autoHeight + 64 })) {
    if (item.kind === 'label' || item.kind === 'scene') {
      const rect = item.rect ?? item.obstacle;
      add(rect.x, rect.y, rect.width, rect.height, 4);
    } else if (item.kind === 'route' && item.edge !== edge) {
      for (let index = 1; index < item.routed.points.length; index += 1) {
        const a = item.routed.points[index - 1], b = item.routed.points[index];
        add(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), 8);
      }
    }
  }
  const down = to.cy > from.cy;
  const pairs = [
    { fromSide: down ? 'bottom' : 'top', toSide: down ? 'top' : 'bottom' },
    { fromSide: 'left', toSide: 'left' },
    { fromSide: 'right', toSide: 'right' },
    { fromSide: selected.fromSide, toSide: selected.toSide },
  ];
  const plans = [];
  const seen = new Set();
  for (const [ordinal, { fromSide, toSide }] of pairs.entries()) {
    const key = `${fromSide}:${toSide}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const start = automaticPortCandidates(edge, from, fromSide, anchor(from, fromSide), to)[0];
    const end = automaticPortCandidates(edge, to, toSide, anchor(to, toSide), from)[0];
    const candidate = shortestOrthogonalGridRoute({
      start, end, points: selected.points, obstacles, fromSide, toSide,
      clearance: 0, endpointStubPx: 16, bendPenaltyPx: 24,
      maximumObstacleCount: 200, maximumGridNodes: 25600,
      // Keep nearby coordinate candidates: coalescing can erase a whole gap.
      // Workflow's feasibility check still rejects short or reversing segments.
      minimumSegmentPx: 0,
      accept(points) {
        if (!readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) return false;
        const cost = readableCandidateCost(edge, points, 20000 + ordinal, naturalFromSide, naturalToSide);
        return !cost.properCrossingCount && !cost.unrelatedBendContactCount
          && !cost.sharedCorridorPx && !cost.labelRouteClearanceDeficit;
      },
    });
    if (!candidate) continue;
    plans.push({ points: candidate.points, fromSide, toSide, family: 'free-space',
      cost: readableCandidateCost(edge, candidate.points, 20000 + ordinal, naturalFromSide, naturalToSide) });
  }
  return plans;
}

function readableAutomaticRoute(edge, from, to, primarySides, primaryPorts) {
  const authoredFrom = edge.fromSide && edge.fromSide !== 'auto' ? edge.fromSide : null;
  const authoredTo = edge.toSide && edge.toSide !== 'auto' ? edge.toSide : null;
  const sideOrder = ['right', 'bottom', 'left', 'top'];
  const sidePairs = [primarySides];
  for (const fromSide of authoredFrom ? [authoredFrom] : sideOrder) {
    for (const toSide of authoredTo ? [authoredTo] : sideOrder) {
      sidePairs.push({ fromSide, toSide });
    }
  }

  const naturalFromSide = authoredFrom || defaultFromSide(from, to);
  const naturalToSide = authoredTo || defaultToSide(from, to);
  const seen = new Set();
  const plans = [];
  const feedback = [];
  let firstFailure = null;
  // Spreading ports for provisional sides can offset an otherwise clear
  // facing pair. Keep the aligned route in the same feasibility/cost contest.
  // Error and return roles do not imply a detour when that corridor is clear.
  const alignedStart = automaticPortCandidates(edge, from, naturalFromSide, anchor(from, naturalFromSide), to)[0];
  const alignedEnd = automaticPortCandidates(edge, to, naturalToSide, anchor(to, naturalToSide), from)[0];
  const alignedPoints = [alignedStart, alignedEnd];
  if (!edge.fromSide && !edge.toSide && !edge.labelAt
    && readableCandidateIsFeasible(edge, alignedPoints, from, to, naturalFromSide, naturalToSide)) {
    plans.push({
      family: 'aligned-facing',
      points: alignedPoints,
      fromSide: naturalFromSide,
      toSide: naturalToSide,
      cost: readableCandidateCost(edge, alignedPoints, -1, naturalFromSide, naturalToSide),
    });
  }
  for (const candidateSides of sidePairs) {
    if (authoredFrom && candidateSides.fromSide !== authoredFrom) continue;
    if (authoredTo && candidateSides.toSide !== authoredTo) continue;
    const key = `${candidateSides.fromSide}:${candidateSides.toSide}`;
    if (seen.has(key)) continue;
    const pairOrdinal = seen.size;
    seen.add(key);
    const primary = pairOrdinal === 0;
    const preferredStart = primaryPorts?.from && primary
      ? primaryPorts.from
      : anchor(from, candidateSides.fromSide);
    const preferredEnd = primaryPorts?.to && primary
      ? primaryPorts.to
      : anchor(to, candidateSides.toSide);
    const starts = automaticPortCandidates(edge, from, candidateSides.fromSide, preferredStart, to);
    const ends = automaticPortCandidates(edge, to, candidateSides.toSide, preferredEnd, from);
    const [start] = starts;
    const [end] = ends;
    const planned = readableAutomaticCandidateSet(
      edge,
      from,
      to,
      start,
      end,
      candidateSides.fromSide,
      candidateSides.toSide,
      {
        ordinalOffset: pairOrdinal * 9,
        naturalFromSide,
        naturalToSide,
      },
    );
    plans.push(...planned.candidates.map((candidate) => ({
      ...candidate,
      ...candidateSides,
    })));
    let portOrdinal = 0;
    for (const alternativeStart of starts) {
      for (const alternativeEnd of ends) {
        if (alternativeStart === start && alternativeEnd === end) continue;
        portOrdinal += 1;
        const alternative = readableAutomaticCandidateSet(edge, from, to, alternativeStart, alternativeEnd,
          candidateSides.fromSide, candidateSides.toSide, {
            ordinalOffset: pairOrdinal * 9 + portOrdinal * 144,
            naturalFromSide,
            naturalToSide,
          });
        plans.push(...alternative.candidates.map((candidate) => ({ ...candidate, ...candidateSides })));
        if (!alternative.candidates.length) {
          try {
            const via = withDiagnosticRecordingSuppressed(() => readableAutomaticVia(
              edge, from, to, alternativeStart, alternativeEnd, candidateSides.fromSide, candidateSides.toSide,
            ));
            const points = joinRoutePoints(alternativeStart, via, alternativeEnd);
            plans.push({
              points, ...candidateSides,
              cost: readableCandidateCost(edge, points, pairOrdinal * 9 + portOrdinal * 144 + 6, naturalFromSide, naturalToSide),
            });
          } catch (error) {
            if (error instanceof WorkflowLayoutFeedback) feedback.push({ error, pairOrdinal });
            else if (!firstFailure) firstFailure = error;
          }
        }
      }
    }
    if (planned.candidates.length) continue;
    try {
      const expandedVia = withDiagnosticRecordingSuppressed(() => readableAutomaticVia(
        edge,
        from,
        to,
        start,
        end,
        candidateSides.fromSide,
        candidateSides.toSide,
      ));
      const expandedPoints = joinRoutePoints(start, expandedVia, end);
      const outsideRightOrdinal = planned.rawCandidates.findIndex(({ family }) => (
        family === 'outside-right'
      ));
      const ordinal = pairOrdinal * 9 + Math.max(0, outsideRightOrdinal);
      plans.push({
        family: 'outside-right',
        ordinal,
        points: expandedPoints,
        cost: readableCandidateCost(
          edge,
          expandedPoints,
          ordinal,
          naturalFromSide,
          naturalToSide,
        ),
        ...candidateSides,
      });
    } catch (error) {
      if (error instanceof WorkflowLayoutFeedback) {
        feedback.push({ error, pairOrdinal });
      } else if (!firstFailure) {
        firstFailure = error;
      }
    }
  }

  plans.sort((left, right) => compareCost(left.cost, right.cost));
  if (plans.length) {
    // Before paying for a long outside detour, try the existing bounded port
    // slides on up to four otherwise viable plans with a false bend junction.
    // Pins never enter this repair; every slide keeps route and label checks.
    const touchingPlans = plans.filter(plan => plan.cost.unrelatedBendContactCount
      && !plan.cost.properCrossingCount).slice(0, 4);
    for (const plan of touchingPlans) {
      plans.push(...automaticEndpointRepairs(edge, plan, from, to, naturalFromSide, naturalToSide));
    }
    plans.sort((left, right) => compareCost(left.cost, right.cost));
    plans.push(...readableInternalDetourPlans(edge, plans[0], from, to, naturalFromSide, naturalToSide));
    plans.sort((a, b) => compareCost(a.cost, b.cost));
    const endpointRepairs = automaticEndpointRepairs(edge, plans[0], from, to, naturalFromSide, naturalToSide);
    const repairSeeds = plans[0].cost.sharedCorridorPx > 0
      ? plans.filter((plan, index) => plans.findIndex(other => (
        other.fromSide === plan.fromSide && other.toSide === plan.toSide
        && String(other.points[0]) === String(plan.points[0])
        && String(other.points.at(-1)) === String(plan.points.at(-1))
      )) === index).slice(0, 8) : [];
    // A crowded fan-out can exhaust the fixed corridor coordinates even with
    // distinct ports. Repair only interior segments of this automatic route;
    // One pass over at most eight seeds and four offsets bounds the search.
    for (const selected of repairSeeds) {
      if (selected.cost.sharedCorridorPx === 0) continue;
      const alternatives = [];
      for (let segment = 1; segment < selected.points.length - 2; segment += 1) {
        const a = selected.points[segment], b = selected.points[segment + 1];
        const axis = a[0] === b[0] ? 0 : 1;
        for (const offset of [-16, 16, -32, 32]) {
          const points = selected.points.map(point => [...point]);
          points[segment][axis] += offset;
          points[segment + 1][axis] += offset;
          if (!readableCandidateIsFeasible(edge, points, from, to, selected.fromSide, selected.toSide)) continue;
          const cost = readableCandidateCost(edge, points, selected.cost.stableCandidateOrdinal, naturalFromSide, naturalToSide);
          if (compareCost(cost, selected.cost) < 0) alternatives.push({ ...selected, points, cost });
        }
      }
      alternatives.sort((a, b) => compareCost(a.cost, b.cost));
      if (alternatives.length) plans.push(alternatives[0]);
    }
    plans.push(...endpointRepairs);
    plans.sort((a, b) => compareCost(a.cost, b.cost));
    // A corner repair can expose a usable port slot that the original route
    // could not reach. Try at most four measured gaps per endpoint, retaining
    // stroke/arrow footprints and every route/label feasibility check.
    if (plans[0].cost.sharedCorridorPx > 0) {
      plans.push(...automaticEndpointRepairs(edge, plans[0], from, to, naturalFromSide, naturalToSide, true));
      plans.sort((a, b) => compareCost(a.cost, b.cost));
    }
    plans.push(...readableFreeSpacePlans(edge, plans[0], from, to, naturalFromSide, naturalToSide));
    plans.sort((a, b) => compareCost(a.cost, b.cost));
    let selected = plans[0];
    if (independentAutomaticRoute(edge) && selected.points.length > 4
      && from.lane !== to.lane && from.col === to.col
      && ['labelDx', 'labelDy', 'labelSegment', 'bias'].every(field => edge[field] === undefined)) {
      const low = Math.max(from.x, to.x) + 16;
      const high = Math.min(from.x + from.width, to.x + to.width) - 16;
      const down = to.cy > from.cy;
      const fromSide = down ? 'bottom' : 'top';
      const toSide = down ? 'top' : 'bottom';
      const [, startY] = anchor(from, fromSide);
      const [, endY] = anchor(to, toSide);
      const clearsSourcePort = automaticPortClearance(edge, from, fromSide);
      const clearsTargetPort = automaticPortClearance(edge, to, toSide);
      for (const x of new Set([from.cx, to.cx, low, high])) {
        if (x < low || x > high) continue;
        const points = [[x, startY], [x, endY]];
        if (!clearsSourcePort(points[0]) || !clearsTargetPort(points[1])
          || !readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) continue;
        const cost = readableCandidateCost(edge, points, selected.cost.stableCandidateOrdinal,
          naturalFromSide, naturalToSide);
        if (compareCost(cost, selected.cost) < 0) selected = { points, fromSide, toSide, cost };
      }
    }
    return {
      points: selected.points,
      fromSide: selected.fromSide,
      toSide: selected.toSide,
    };
  }

  const feedbackPriority = {
    'rank-gap-minimum': 0,
    'lane-gap-minimum': 1,
  };
  feedback.sort((left, right) => (
    (feedbackPriority[left.error.request?.kind] ?? 99)
      - (feedbackPriority[right.error.request?.kind] ?? 99)
    || left.pairOrdinal - right.pairOrdinal
  ));
  if (feedback.length) throw feedback[0].error;
  const authoredSideFields = [
    ...(authoredFrom ? ['fromSide'] : []),
    ...(authoredTo ? ['toSide'] : []),
  ];
  if (authoredSideFields.length) {
    const alternatives = verifiedPinRemovalAlternatives(
      edge,
      authoredSideFields,
      'so readable-v2 can replan the remaining endpoint-side pins',
    );
    const sourceAnchor = primaryPorts?.from || anchor(from, primarySides.fromSide);
    const targetAnchor = primaryPorts?.to || anchor(to, primarySides.toSide);
    const attemptedEvidence = firstFailure?.archifyDiagnostics?.[0]?.evidence || {};
    throwExplicitPinConflict(edge, 'readable route feasibility with authored endpoint sides', {
      conflictingPins: conflictPinsFromRemovalSets(
        edge,
        alternatives.removalSets,
        authoredSideFields,
      ),
      actualCoordinates: {
        sourceAnchor: [...sourceAnchor],
        targetAnchor: [...targetAnchor],
      },
      fromSide: primarySides.fromSide,
      toSide: primarySides.toSide,
      ...(attemptedEvidence.attemptedCandidateFamilies
        ? { attemptedCandidateFamilies: attemptedEvidence.attemptedCandidateFamilies }
        : {}),
      ...(attemptedEvidence.candidateCount !== undefined
        ? { candidateCount: attemptedEvidence.candidateCount }
        : {}),
    }, alternatives.supportedFixes);
  }
  if (firstFailure) throw firstFailure;
  throw new Error('readable-v2 automatic route enumeration produced no result');
}

function isReadableControlledRoute(edge) {
  return workflow.schema_version === 2 && (
    Array.isArray(edge.via)
    || edge.channelX !== undefined
    || edge.channelY !== undefined
    || (edge.route && edge.route !== 'auto')
  );
}

function readableControlledRoute(edge, from, to) {
  const authoredFrom = edge.fromSide && edge.fromSide !== 'auto' ? edge.fromSide : null;
  const authoredTo = edge.toSide && edge.toSide !== 'auto' ? edge.toSide : null;
  const naturalFromSide = authoredFrom || defaultFromSide(from, to);
  const naturalToSide = authoredTo || defaultToSide(from, to);
  const sideOrder = ['right', 'bottom', 'left', 'top'];
  const preferredPairs = [{
    fromSide: naturalFromSide,
    toSide: naturalToSide,
  }];
  for (const fromSide of authoredFrom ? [authoredFrom] : sideOrder) {
    for (const toSide of authoredTo ? [authoredTo] : sideOrder) {
      preferredPairs.push({ fromSide, toSide });
    }
  }

  const seen = new Set();
  const sidePairs = preferredPairs.filter(({ fromSide, toSide }) => {
    if (authoredFrom && fromSide !== authoredFrom) return false;
    if (authoredTo && toSide !== authoredTo) return false;
    const key = `${fromSide}:${toSide}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const hasAbsoluteRoutePins = Array.isArray(edge.via)
    || edge.channelX !== undefined
    || edge.channelY !== undefined;
  // Relative presets constrain the route family and endpoint directions, not
  // one shared center point. Reuse the already measured spread only on its
  // matching side; absolute geometry retains its original anchors.
  const ports = hasAbsoluteRoutePins ? null : automaticPorts.get(edge);
  const portSides = ports ? allocatedPortSides(edge) : null;
  const candidates = [];
  const diagnosticCandidates = [];
  const materializedCandidates = [];
  for (const [ordinal, { fromSide, toSide }] of sidePairs.entries()) {
    const start = ports?.from && fromSide === portSides.fromSide ? ports.from : anchor(from, fromSide);
    const end = ports?.to && toSide === portSides.toSide ? ports.to : anchor(to, toSide);
    const via = routeVia(
      edge,
      from,
      to,
      start,
      end,
      fromSide,
      toSide,
      { validateReadablePreset: false },
    );
    const authoredPoints = [start, ...via, end];
    const points = hasAbsoluteRoutePins
      ? authoredPoints
      : normalizeRoutePoints(authoredPoints);
    const materialized = { points, fromSide, toSide, ordinal };
    materializedCandidates.push(materialized);
    if (points.length >= 2
      && points.every((point) => (
        Array.isArray(point) && point.length === 2 && isFinitePoint(...point)
      ))
      && routeHonorsEndpointSides(points, fromSide, toSide)) {
      diagnosticCandidates.push(materialized);
    }
    if (!readableCandidateIsFeasible(edge, points, from, to, fromSide, toSide)) continue;
    if (edge.route && edge.route !== 'auto' && !routeMatchesPresetFamily(
      edge.route,
      points,
      from,
      to,
    )) continue;
    if (presentChannelPins(edge).some((field) => (
      !routeContainsChannelPin(points, field, edge[field])
    ))) continue;
    candidates.push({
      points,
      fromSide,
      toSide,
      cost: readableCandidateCost(
        edge,
        points,
        ordinal,
        naturalFromSide,
        naturalToSide,
      ),
    });
  }
  candidates.sort((left, right) => compareCost(left.cost, right.cost));
  if (candidates.length) return candidates[0];

  // Absolute geometry is authoritative even when it is invalid. Preserve the
  // best endpoint-side inference so validation can diagnose the authored
  // segment or preset that actually failed instead of silently falling back to
  // default sides and changing the route's meaning.
  if (hasAbsoluteRoutePins) {
    return diagnosticCandidates[0] || materializedCandidates[0] || null;
  }

  // Preset-only routes retain their dedicated typed conflict (and verified
  // alternative search) when exhaustive side inference found no valid plan.
  const fallback = materializedCandidates[0];
  if (!fallback) return null;
  const fallbackVia = readablePresetVia(
    edge,
    from,
    to,
    fallback.points[0],
    fallback.points.at(-1),
    fallback.fromSide,
    fallback.toSide,
  );
  return {
    ...fallback,
    points: normalizeRoutePoints([
      fallback.points[0],
      ...fallbackVia,
      fallback.points.at(-1),
    ]),
  };
}

// Registering a routed path also publishes it (and its label box) to the grid.
let obstacleSequence = 0;
function registerRouted(edge, routed) {
  pathCache.set(edge, routed);
  const sequence = obstacleSequence++;
  const routeExtent = routeBounds(routed.points);
  obstacleGrid.insert(routeExtent, { kind: 'route', edge, routed, sequence, bounds: routeExtent });
  for (const [x] of routed.points) rightmostRoutedEdge = Math.max(rightmostRoutedEdge, x);
  for (const end of ['from', 'to']) {
    const nodeId = edge[end];
    if (nodeId === undefined || nodeId === null) continue;
    let byEdge = nodeRoutes.get(nodeId);
    if (!byEdge) { byEdge = new Map(); nodeRoutes.set(nodeId, byEdge); }
    byEdge.set(edge, routed);
  }
  const index = edgeIndexByEdge.get(edge);
  const label = index === undefined ? null : labelRectFor(edge, index);
  if (label) {
    obstacleGrid.insert(rectToBounds(label), { kind: 'label', edge, rect: label, sequence });
    rightmostRoutedEdge = Math.max(rightmostRoutedEdge, label.x + label.width);
  }
  return routed;
}

function pathFor(edge, automaticPlan = null) {
  if (pathCache.has(edge)) return pathCache.get(edge);
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  if (isReadableControlledRoute(edge)) {
    const planned = readableControlledRoute(edge, from, to);
    if (planned) {
      readableSideCache.set(edge, {
        fromSide: planned.fromSide,
        toSide: planned.toSide,
      });
      const routed = { d: polylinePath(planned.points), points: planned.points };
      return registerRouted(edge, routed);
    }
  }
  const ports = automaticPorts.get(edge);
  const { fromSide, toSide } = edgeSides(edge);
  if (isReadableAutomaticRoute(edge)) {
    const planned = automaticPlan || readableAutomaticRoute(
      edge,
      from,
      to,
      { fromSide, toSide },
      ports,
    );
    readableSideCache.set(edge, {
      fromSide: planned.fromSide,
      toSide: planned.toSide,
    });
    const routed = { d: polylinePath(planned.points), points: planned.points };
    return registerRouted(edge, routed);
  }
  const start = ports?.from || anchor(from, fromSide);
  const end = ports?.to || anchor(to, toSide);
  const authoredPoints = [start, ...routeVia(edge, from, to, start, end, fromSide, toSide), end];
  const hasAbsoluteRoutePins = Array.isArray(edge.via)
    || edge.channelX !== undefined
    || edge.channelY !== undefined;
  const points = workflow.schema_version === 2 && !hasAbsoluteRoutePins
    ? normalizeRoutePoints(authoredPoints)
    : authoredPoints;
  const routed = { d: polylinePath(points), points };
  return registerRouted(edge, routed);
}

// The label rectangle follows from the routed path, which is fixed once it is
// cached; keying on that object means a re-routed edge gets a fresh rectangle.
const LABEL_RECT_CACHE = new WeakMap();

function labelRectFor(edge, relationIndex) {
  if (!edge.label || !nodes.has(edge.from) || !nodes.has(edge.to)) return null;
  const routed = pathFor(edge);
  const cached = LABEL_RECT_CACHE.get(routed);
  if (cached) return cached;
  const [lx, ly] = workflowEdgeLabelPoint(edge, routed.points);
  const width = workflowLabelWidth(edge.label, edge);
  const rect = {
    relation: edge,
    relationIndex,
    label: edge.label,
    x: lx - width / 2,
    y: ly - EDGE_LABEL_ASCENT,
    width,
    height: EDGE_LABEL_HEIGHT,
    lx,
    ly,
  };
  LABEL_RECT_CACHE.set(routed, rect);
  return rect;
}

function measuredContentBounds(fitOccupiedRanks = false) {
  let left = layout.laneX;
  let top = 27;
  let right = fitOccupiedRanks ? layout.laneX : layout.laneX + layout.laneW;
  let bottom = fitOccupiedRanks && !workflowLegendEntries.length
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
    includeRect({ x: span.x, y: 27, width: span.width, height: 16 }, `phase ${phase.id}`);
  }
  for (const group of asArray(workflow.groups)) {
    if (!laneIndex.has(group.lane) || !Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
      || group.fromCol < 0 || group.toCol >= layout.colXs.length || group.fromCol > group.toCol) continue;
    const span = groupSpan(group);
    includeRect({
      x: span.x,
      y: laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET,
      width: span.width,
      height: workflow.schema_version === 2
        ? laneHeight(group.lane) - layout.laneTitleH
          - GROUP_FRAME_TOP_INSET - GROUP_FRAME_BOTTOM_INSET
        : layout.laneH - layout.laneTitleH - 16,
    }, `group ${group.id}`);
    if (workflow.schema_version === 2) {
      const frameY = laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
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
    requiredViewBox = [...viewBox];
    return;
  }
  const footprint = measuredPlanFootprint();
  const { bounds } = footprint;
  requiredViewBox = footprint.requiredViewBox;
  const outsideOrigin = bounds.left < 0 || bounds.top < 0;
  if (outsideOrigin) {
    const hasAbsolutePins = hasAbsoluteWorkflowPins(workflow);
    const message = `Workflow geometry extends above or left of the viewBox origin (${Math.round(bounds.left)}, ${Math.round(bounds.top)}).`;
    throwDiagnosticError(message, [{
      code: hasAbsolutePins ? 'workflow/explicit-pin-conflict' : 'workflow/solver-budget-exhausted',
      severity: 'error',
      message,
      subject: { diagramType: 'workflow', path: '/meta/viewBox' },
      evidence: {
        actualViewBox: [...viewBox],
        requiredViewBox: [...requiredViewBox],
        contentBounds: [bounds.left, bounds.top, bounds.right, bounds.bottom],
        contributors: bounds.contributors,
      },
      supportedFixes: [],
    }]);
  }
  if (!workflow.meta?.viewBox) {
    renderedLaneWidth = footprint.laneWidth ?? layout.laneW;
    viewBox = [...requiredViewBox];
    return;
  }
  const tooNarrow = viewBox[0] < requiredViewBox[0];
  const tooShort = viewBox[1] < requiredViewBox[1];
  if (!tooNarrow && !tooShort) return;
  const message = `Workflow viewBox ${viewBox[0]}×${viewBox[1]} cannot contain the readable-v2 layout; minimum ${requiredViewBox[0]}×${requiredViewBox[1]}.`;
  const supportedFixes = [];
  if (acceptsFix((document) => {
    document.meta.viewBox = [...requiredViewBox];
  })) {
    supportedFixes.push(`set meta.viewBox to at least [${requiredViewBox[0]}, ${requiredViewBox[1]}]`);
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
      actualViewBox: [...viewBox],
      requiredViewBox: [...requiredViewBox],
      contentBounds: [bounds.left, bounds.top, bounds.right, bounds.bottom],
      contributors: bounds.contributors,
    },
    supportedFixes,
  }]);
}

function renderLane(lane, index) {
  const y = laneTop(lane.id);
  const height = laneHeight(index);
  const exception = lane.variant === 'exception'
    ? `\n        <rect data-graph-role="structural-frame" data-composition-frame-kind="exception-lane" data-composition-frame-id="lane-${index}-exception" x="${layout.laneX + 6}" y="${y + 6}" width="${renderedLaneWidth - 12}" height="${height - 12}" rx="8" class="c-security-group" stroke-width="1"/>`
    : '';
  const labelClass = lane.variant === 'exception' ? 't-security' : 't-muted';
  const prefix = lane.variant === 'exception' ? 'EX' : String(index + 1).padStart(2, '0');
  const changeAttrs = changeFrameAttrs(changeReview, laneFrame(workflow, lane));
  const laneRect = { x: layout.laneX, y, width: renderedLaneWidth, height };
  const badge = renderChangeBadge(lane, frameChangeBadgePos(
    frameTitleBox(layout.laneX + 14, y + 22, 10, `${prefix} / ${lane.label}`),
    { maxRight: laneRect.x + laneRect.width - 8, fallback: nodeChangeBadgePos(laneRect, { rx: 10 }) },
  ));
  return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="lane" data-composition-frame-id="lane-${index}"${changeAttrs} x="${layout.laneX}" y="${y}" width="${renderedLaneWidth}" height="${height}" rx="10" class="c-lane" stroke-width="1"/>${exception}
        <text${changeAttrs} x="${layout.laneX + 14}" y="${y + 22}" class="${labelClass}" font-size="10" font-weight="600">${prefix} / ${esc(lane.label)}</text>${badge ? `\n        ${badge}` : ''}`;
}

function renderPhase(phase) {
  const span = phaseSpan(phase);
  const accent = variantAccent(phase.variant);
  const [lineClass] = arrowClassMap[phase.variant || 'default'] || arrowClassMap.default;
  // A hairline spans the phase's columns; only the label is masked, so the
  // span itself stays visible.
  const labelW = Math.min(span.width - 12, workflowLabelWidth(phase.label) + 10);
  const x1 = span.x + 8;
  const x2 = span.x + span.width - 8;
  return `        <path d="M ${x1} 35 H ${x2}" class="${lineClass} phase-rule" stroke-width="1" stroke-linecap="round" fill="none"/>
        <rect x="${span.cx - labelW / 2}" y="27" width="${labelW}" height="16" rx="8" class="c-mask phase-chip"/>
        <text x="${span.cx}" y="38.5" class="${accent}" font-size="8" font-weight="600" text-anchor="middle" letter-spacing=".04em">${esc(phase.label)}</text>`;
}

function renderGroup(group, index) {
  const span = groupSpan(group);
  const y = laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
  const height = workflow.schema_version === 2
    ? laneHeight(group.lane) - layout.laneTitleH
      - GROUP_FRAME_TOP_INSET - GROUP_FRAME_BOTTOM_INSET
    : layout.laneH - layout.laneTitleH - 16;
  const cls = group.variant === 'security' ? 'c-security-group' : 'c-lane';
  const textClass = variantAccent(group.variant);
  const labelY = workflow.schema_version === 2 ? y + GROUP_LABEL_BASELINE_OFFSET : y + 14;
  const { x: labelX } = groupCaptionBox(group, span, labelY);
  const changeAttrs = changeFrameAttrs(changeReview, groupFrame(workflow, group));
  const badge = renderChangeBadge(group, frameChangeBadgePos(
    frameTitleBox(labelX, labelY, 7, group.label),
    { maxRight: span.x + span.width - 6, fallback: nodeChangeBadgePos({ x: span.x, y, width: span.width, height }, { rx: 9 }) },
  ));
  return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="group" data-composition-frame-id="group-${index}"${changeAttrs} x="${span.x}" y="${y}" width="${span.width}" height="${height}" rx="9" class="${cls}" stroke-width="1"/>
        <text${changeAttrs} x="${labelX}" y="${labelY}" class="${textClass}" font-size="7" font-weight="600">${esc(group.label)}</text>${badge ? `\n        ${badge}` : ''}`;
}

function groupCaptionAdvisories() {
  const groups = asArray(qualityResolvedWorkflow.groups);
  if (!groups.length) return [];
  const nodeIndexes = new Map(qualityResolvedWorkflow.nodes.map(({ id }, index) => [id, index]));
  return groups.flatMap((group, index) => {
    const frameY = laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
    const baseline = frameY + (workflow.schema_version === 2 ? GROUP_LABEL_BASELINE_OFFSET : 14);
    const caption = groupCaptionBox(group, groupSpan(group), baseline);
    const obscuringNodes = [];
    // Node cards are painted after group captions.
    for (const node of nodes.values()) {
      const overlapWidth = Math.min(caption.x + caption.width, node.x + node.width) - Math.max(caption.x, node.x);
      const overlapHeight = Math.min(caption.y + caption.height, node.y + node.height) - Math.max(caption.y, node.y);
      if (overlapWidth > 2 && overlapHeight > 2) {
        obscuringNodes.push({ id: node.id, path: `/nodes/${nodeIndexes.get(node.id)}`, overlapWidth, overlapHeight });
      }
    }
    if (!obscuringNodes.length) return [];
    return [{
      code: 'workflow/group-caption-obscured',
      severity: 'warning',
      message: `Workflow group "${group.id}" caption "${group.label}" may be obscured by node cards: ${obscuringNodes.map(({ id }) => JSON.stringify(id)).join(', ')}.`,
      subject: { diagramType: 'workflow', path: `/groups/${index}`, group: group.id, label: group.label },
      evidence: { caption, obscuringNodes, coordinateUnit: 'svg' },
      supportedFixes: ['If the group and its steps allow it, shift the group\'s fromCol/toCol or adjust lane or column placement so the caption clears the node cards.'],
    }];
  });
}

// Automatic showcase canvases stop sublabel shrinking at the desktop floor.
// Standard and authored canvases retain the established text-fitting contract;
// the preferred font remains the maximum supported by the fixed text rows.
function readableSublabelMinimum() {
  const minimum = nodeTextFit.sublabelMinimum;
  if (workflow.schema_version !== 2 || resolvedQualityProfile !== 'showcase'
      || workflow.meta?.viewBox) return minimum;
  return Math.max(minimum, Math.ceil(minimumReadableSourceTextPx(viewBox[0]) * 10) / 10);
}

function validateReadableNodeText() {
  const diagnostics = [];
  const minimum = readableSublabelMinimum();
  for (const node of nodes.values()) {
    if (!node.sublabel) continue;
    const maximumCanvasWidth = Math.floor(DESKTOP_READER_DIAGRAM_WIDTH
      * nodeTextFit.sublabelPreferred / MIN_PROJECTED_NODE_TEXT_PX);
    const fontBudgetExceeded = minimum > nodeTextFit.sublabelPreferred;
    const minimumW = minimumNodeTextWidth(node.sublabel, minimum);
    if (!fontBudgetExceeded && minimumW <= availableNodeTextWidth(node.width)) continue;
    const message = fontBudgetExceeded
      ? `Sublabel "${node.sublabel}" needs a ${minimum}px minimum that stays readable on this ${viewBox[0]}px canvas, above the supported ${nodeTextFit.sublabelPreferred}px text row — compact the column spacing or node widths so the canvas is at most ${maximumCanvasWidth}px wide; preserve the sublabel's role or protocol.`
      : `Sublabel "${node.sublabel}" needs ~${Math.ceil(minimumW)}px at the ${minimum}px minimum that stays readable on this ${viewBox[0]}px canvas, but node "${node.id}" provides ${availableNodeTextWidth(node.width)}px — shorten the sublabel while preserving its role or protocol.`;
    const authoredNode = workflow.nodes.find((authored) => authored.id === node.id);
    diagnostics.push({
      code: 'workflow/sublabel-readability',
      severity: 'error',
      message,
      subject: {
        diagramType: 'workflow', node: node.id,
        path: `/nodes/${sourceIndexes.nodes.get(authoredNode)}/sublabel`,
      },
      evidence: {
        requiredFontPx: minimum,
        maximumSlotFontPx: nodeTextFit.sublabelPreferred,
        canvasWidthPx: viewBox[0],
        maximumCanvasWidthPx: maximumCanvasWidth,
        requiredTextWidthPx: minimumW,
        availableTextWidthPx: availableNodeTextWidth(node.width),
        widthPx: node.width,
      },
      supportedFixes: fontBudgetExceeded
        ? [`compact column spacing or node widths until the implicit canvas is at most ${maximumCanvasWidth}px wide, preserving every node and relationship`]
        : [`shorten node "${node.id}" sublabel while preserving its role or protocol; move supplementary facts into a card`],
    });
  }
  if (diagnostics.length) throwDiagnosticError('Workflow layout validation failed', diagnostics);
}

function renderNode(node) {
  const fill = componentFill[node.type] || 'c-external';
  const accent = componentText[node.type] || 't-muted';
  const hasSub = node.sublabel != null && node.sublabel !== '';
  const labelFontSize = fittedNodeFontSize(node.label, brandLabelFitWidth(node, node.width), nodeTextFit.labelPreferred, nodeTextFit.labelMinimum);
  const sublabelMinimum = Math.min(nodeTextFit.sublabelPreferred, readableSublabelMinimum());
  const sublabelFontSize = fittedNodeFontSize(node.sublabel, node.width, nodeTextFit.sublabelPreferred, sublabelMinimum);
  const tagFontSize = fittedNodeFontSize(node.tag, node.width, nodeTextFit.tagPreferred, nodeTextFit.tagMinimum);
  const textRows = [{ text: node.label, font: labelFontSize, y: 21 }];
  if (hasSub) textRows.push({ text: node.sublabel, font: sublabelFontSize, y: 38 });
  if (node.tag) textRows.push({ text: node.tag, font: tagFontSize, y: node.height - 12 });
  const labelLayout = nodeLabelLayout({ width: node.width, height: node.height, rows: textRows,
    brand: Boolean(brandMarkFor(node)), source: Boolean(sourceEvidence?.nodes?.[node.id]?.length) });
  const sub = hasSub
    ? `\n          <text data-detail="context" x="${node.cx}" y="${node.y + labelLayout.ys[1]}" class="t-muted" font-size="${sublabelFontSize}" text-anchor="middle">${esc(node.sublabel)}</text>`
    : '';
  const tag = node.tag
    ? `\n        <text data-detail="fine" x="${node.cx}" y="${node.y + labelLayout.ys[hasSub ? 2 : 1]}" class="${accent}" font-size="${tagFontSize}" text-anchor="middle">${esc(node.tag)}</text>`
    : '';
  const brand = renderBrandMark(node, { x: node.x + node.width - 22, y: node.y + 6 });
  // drilldowns / href 简写一并解析：单目标会包 <a> + 角标，多目标只写 Passport 属性
  const drilldowns = resolveNodeDrilldowns(node);
  const passport = { kind: node.type, sublabel: node.sublabel, tag: node.tag, context: nodeContext(node), drilldowns, href: node.href, ...brandMetadataFor(node) };
  const mark = drilldowns.length ? `\n          ${renderDrilldownMark(node)}` : '';
  const textBoxes = [
    centredTextBox(node.x + labelLayout.x, node.y + labelLayout.ys[0], labelFontSize, node.label),
    hasSub && centredTextBox(node.cx, node.y + labelLayout.ys[1], sublabelFontSize, node.sublabel),
    node.tag && centredTextBox(node.cx, node.y + labelLayout.ys[hasSub ? 2 : 1], tagFontSize, node.tag),
  ];
  const changeBadge = renderChangeBadge(node, nodeChangeBadgePos(node, { rx: 8, rightInset: brand ? 26 : 0, avoid: textBoxes }));
  const badge = changeBadge ? `\n          ${changeBadge}` : '';
  return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(node.id, node.label, passport, workflow.meta.locale)}${changeNodeAttrs(changeReview, node)}>
          ${focusNodeTitle(node.label, passport)}
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" class="c-mask"/>
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" class="${fill}"${animateAttr(workflow.meta, 'node', nodeStep(node))} stroke-width="1.5"/>
          ${renderSemanticSigil(node.type, { icon: node.icon, x: node.x + 6, y: node.y + labelLayout.sigilY, size: labelLayout.sigilSize })}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub ? ' data-detail-anchor=""' : ''} x="${node.x + labelLayout.x}" y="${node.y + labelLayout.ys[0]}" class="t-primary" font-size="${labelFontSize}" font-weight="600" text-anchor="middle">${esc(node.label)}</text>${sub}${tag}${mark}${badge}
        </g>`, drilldowns);
}

// Rounded corners must leave every visible straight segment above the
// artifact check's 8px floor, including short arrow attachment stubs.
function workflowCornerRadius(points) {
  let radius = 8;
  for (let index = 1; index < points.length; index += 1) {
    const length = Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]);
    const corners = (index > 1 ? 1 : 0) + (index < points.length - 1 ? 1 : 0);
    if (corners) radius = Math.min(radius, Math.max(0, (length - 8) / corners));
  }
  return radius;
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
  const markerScales = fixedArrowheadScales(changeMarkerDefinitions(changeReview));
  const arrowheads = Array.from(pathCache, ([edge, { points }]) => {
    const index = sourceIndexes.edges.get(edge);
    const segments = roundedPathSegments(points, workflowCornerRadius(points));
    if (pinnedLabels.size) paths.set(index, prepareCrossingPath(segments));
    const [, fallback] = arrowClassMap[edge.variant || 'default'] || arrowClassMap.default;
    const scale = markerScales.get(changeMarkerFor(edge, fallback, changeReview)) ?? workflowEdgeStrokeWidth(edge);
    return { relationIndex: index, marker: arrowheadForPath(segments, scale) };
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

function renderEdgePath(edge, index) {
  const [cls, marker] = arrowClassMap[edge.variant || 'default'] || arrowClassMap.default;
  const routed = pathFor(edge);
  const strokeWidth = workflowEdgeStrokeWidth(edge);
  const routing = independentAutomaticRoute(edge) ? ' data-composition-routing="workflow-v2-auto"' : '';
  const role = workflow.schema_version === 2 ? ` data-edge-role="${esc(edge.role || '')}"` : '';
  return `        <path ${focusEdgeAttrs(edge.from, edge.to, edge.label, index, edge.id)}${changeEdgeAttrs(changeReview, edge)}${routing}${role} data-composition-points="${routePointsValue(routed.points)}" d="${roundedPath(routed.points, workflowCornerRadius(routed.points))}" class="${cls}"${animateAttr(workflow.meta, 'edge', edgeSteps.get(edge))} stroke-width="${strokeWidth}" marker-end="url(#${changeMarkerFor(edge, marker, changeReview)})"/>`;
}

function renderEdgeLabel(edge, index) {
  if (!edge.label) return '';
  const routed = pathFor(edge);
  const [lx, ly] = workflowEdgeLabelPoint(edge, routed.points);
  const labelW = workflowLabelWidth(edge.label, edge);
  return `        <g data-detail="context" ${focusEdgeAttrs(edge.from, edge.to, edge.label, index, edge.id)}${changeEdgeAttrs(changeReview, edge)}>
          <rect x="${lx - labelW / 2}" y="${ly - EDGE_LABEL_ASCENT}" width="${labelW}" height="${EDGE_LABEL_HEIGHT}" rx="3" class="c-mask"/>
          <text x="${lx}" y="${ly}" class="${!edge.variant || edge.variant === 'default' ? 't-muted' : edgeLabelAccent(edge.variant)}" font-size="8" text-anchor="middle">${renderChangeEdgePrefix(edge)}${esc(edge.label)}</text>
        </g>`;
}

function renderLegend() {
  const obstacles = workflow.schema_version === 2
    ? relationshipLegendObstacles(workflow.edges, {
        pointsFor: (edge) => pathFor(edge).points,
        labelRectFor,
      })
    : [];
  return renderResolvedLegend({
    entries: workflowLegendEntries,
    locale: workflow.meta.locale,
    layout: workflowLegendLayout(obstacles),
    renderSwatch: (entry) => renderChangeLegendSwatch(entry)
      || `<rect x="${entry.x}" y="${entry.baseline - 8}" width="14" height="9" rx="2" class="${componentFill[entry.kind] || 'c-external'}" stroke-width="1"/>`,
  });
}

function renderSvg() {
  // A renderer-sized canvas that would overflow the desktop page at full
  // width reads at page width with vertical scroll, like a tall stack.
  const readerFit = workflow.schema_version === 2
    && !workflow.meta?.viewBox
    && (((layout.nodeOffsets || hasVerticalStack(workflow)) && asArray(layout.laneHeights).some((height) => height > 104))
      || predictedFixedWidthOverflow({ viewBoxWidth: viewBox[0], viewBoxHeight: viewBox[1], diagramType: 'workflow' }))
    ? ' data-reader-fit="width-first"'
    : '';
  const contract = workflow.schema_version === 2 ? ' data-layout-contract="readable-v2"' : '';
  return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}"${readerFit}${contract} ${svgRootAttrs(workflow.meta, resolvedQualityProfile)} ${NODE_CARD_ATTR}>
${svgAccessibleText(workflow.meta, 'workflow')}
${renderDefinitions(changeMarkerDefinitions(changeReview))}
${nodeCardStyle()}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Swimlanes -->
${workflow.lanes.map(renderLane).join('\n\n')}

        <!-- Phase headers -->
${asArray(workflow.phases).map(renderPhase).join('\n')}

        <!-- Workflow groups -->
${asArray(workflow.groups).map(renderGroup).join('\n')}

        <!-- Edge paths -->
${workflow.edges.map(renderEdgePath).join('\n')}

        <!-- Nodes -->
${[...nodes.values()].map(renderNode).join('\n\n')}

        <!-- Edge labels -->
${workflow.edges.map(renderEdgeLabel).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
}


function hasCompleteMeasuredPlan() {
  if (nodes.size !== workflow.nodes.length || pathCache.size !== workflow.edges.length
    || !layout.colXs.every(Number.isFinite) || !viewBox.every(Number.isFinite)) return false;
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
    viewBox: [...viewBox],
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
    labels: workflow.edges.flatMap((edge) => {
      if (!edge.label || !nodes.has(edge.from) || !nodes.has(edge.to)) return [];
      const { lx: x, ly: y } = LABEL_RECT_CACHE.get(pathCache.get(edge));
      return [{ edge: edge.id ?? null, label: edge.label, x, y, width: workflowLabelWidth(edge.label, edge), height: EDGE_LABEL_HEIGHT }];
    }),
    diagnostics,
  };
}

function absoluteGeometrySizingDiagnostic() {
  if (workflow.schema_version !== 2 || !preservesWorkflowAbsoluteGeometry(workflow)) return null;
  const affectedNodes = workflow.nodes.flatMap((authored) => {
    if (Number.isFinite(authored.width)) return [];
    const node = nodes.get(authored.id);
    const automaticWidth = automaticNodeWidth(authored);
    if (!node || !automaticWidth || automaticWidth <= node.width) return [];
    const { problems } = measureWorkflowNodeText(node, nodeTextFit);
    // Report only intrinsic text failures that automatic sizing would resolve.
    // Final-canvas readability still belongs to its later measured check.
    if (!problems.length || measureWorkflowNodeText({ ...node, width: automaticWidth }, nodeTextFit).problems.length) return [];
    return [{
      node: node.id,
      path: `/nodes/${sourceIndexes.nodes.get(authored)}/width`,
      currentWidthPx: node.width,
      automaticWidthPx: automaticWidth,
      problems,
    }];
  });
  if (!affectedNodes.length) return null;
  const absoluteConstraints = [
    ...(workflow.meta?.viewBox ? [{ path: '/meta/viewBox', value: [...workflow.meta.viewBox] }] : []),
    ...workflow.edges.flatMap((edge) => ['via', 'labelAt', 'channelX', 'channelY']
      .filter((field) => edge[field] !== undefined)
      .map((field) => ({ path: `/edges/${sourceIndexes.edges.get(edge)}/${field}`, value: edge[field] }))),
  ];
  const message = `Preserving absolute workflow geometry disables automatic node widening: ${affectedNodes.length} node(s) with omitted widths also have text-fit problems. Explicit widths can preserve their full text, but changing widths moves endpoints, so route coordinates must be remeasured. The reported automatic widths resolve these intrinsic text checks only; they are not a verified whole-diagram repair.`;
  return {
    code: 'workflow/absolute-geometry-sizing',
    severity: 'warning',
    message,
    subject: { diagramType: 'workflow' },
    evidence: { absoluteConstraints, affectedNodes },
    supportedFixes: [],
  };
}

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
    measuredPlanReady = false;
    const svg = renderSvg();
    const receipt = measuredPlanReceipt([...workflowDiagnostics, ...groupCaptionAdvisories()], requiredViewBox);
    return { ok: true, svg, receipt, measureRepairGeometry: routedRepairGeometry };
  } catch (error) {
    if (!Array.isArray(error?.archifyDiagnostics)) throw error;
    const diagnostics = error.archifyDiagnostics.map((diagnostic) => ({ ...diagnostic }));
    // A route failure can hide the sizing side effect of a newly added pin.
    // Supplement that failure without altering acceptance, geometry or fixes.
    const sizing = !measuredPlanReady && diagnostics.some(({ code }) => [
      'workflow/explicit-pin-conflict', 'workflow/route-preset-conflict', 'workflow/solver-budget-exhausted',
    ].includes(code)) ? absoluteGeometrySizingDiagnostic() : null;
    if (sizing) diagnostics.push(sizing);
    const failure = compilerFailure(layout.contract, diagnostics, sizing ? `${error.message}\n${sizing.message}` : error.message);
    failure.measureRepairGeometry = measureBaselineRepairGeometry;
    failure.expectsVisibleLegend = workflowLegendEntries.length > 0;
    if (measuredPlanReady) {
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

const ROUTE_ORDER_CODES = new Set(['composition/ambiguous-corridor', 'composition/proper-crossing']);
const MAX_ROUTE_ORDER_RETRIES = 3;

// Automatic routes are planned in canonical order, each against those already
// placed, so an earlier edge can take the only clear corridor of a later one
// (a long cross-lane branch dropping between two same-lane neighbours). When
// the readable result fails only because two automatic edges share a corridor
// or cross, plan the later edge first and keep the retry only if it removes
// errors; the document itself is never changed.
function errorCount(result) {
  return result.ok ? 0 : result.diagnostics.filter((diagnostic) => diagnostic.severity !== 'warning').length;
}
function routeOrderRetryIndex(result, layoutFeedback, workflow) {
  if (result.ok || !Array.isArray(result.diagnostics)) return null;
  const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity !== 'warning');
  if (!errors.length || !errors.every((diagnostic) => ROUTE_ORDER_CODES.has(diagnostic.code))) return null;
  const tried = new Set(asArray(layoutFeedback.routeFirst));
  for (const diagnostic of errors) {
    const indexes = [diagnostic.subject?.index, diagnostic.evidence?.otherRelationship?.index]
      .filter(Number.isInteger);
    if (indexes.length !== 2) continue;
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
    return width > measured.width && width <= 200;
  });
}

function compileWithRouteOrderFeedback(options) {
  const first = compileWorkflowInternal(options);
  if (options.workflow?.schema_version !== 2) return first;
  // A relative drop preset leaves endpoint positions to the renderer. When
  // ordinary routing fails, test the other ordering at at most four forks.
  // Keep an alternative only after the complete compile passes unchanged
  // validation; successful scenes and absolute authored geometry stay intact.
  const errors = first.ok ? [] : first.diagnostics.filter(d => d.severity !== 'warning');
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
        if (candidate.ok) return candidate;
      } catch (error) {
        if (!(error instanceof WorkflowLayoutFeedback)) throw error;
      }
    }
  }
  let best = first;
  let current = first;
  let layoutFeedback = options.layoutFeedback;
  for (let retry = 0; retry < MAX_ROUTE_ORDER_RETRIES && errorCount(best) > 0; retry += 1) {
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
  return best;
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
  const restored = compileWorkflowWithFeedback({
    ...options,
    layoutFeedback: { ...options.layoutFeedback, keepLaneTitleShift: true },
  });
  return restored.ok ? restored : result;
}

function compileWorkflowWithFeedback({ workflow, qualityProfile, ...feedbackOptions } = {}) {
  const options = { workflow, qualityProfile, ...feedbackOptions };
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
      const width = Math.min(200, Math.ceil((needed + padding) / 4) * 4);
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
    const verified = withDiagnosticRecordingSuppressed(() => compileWorkflowWithFeedback({
      ...options, workflow: candidate, discoverFixes: false,
    }));
    const geometry = verifiedCandidateGeometry(verified, options.verifyRenderedSvg);
    if (!preservesRepairGeometry(geometry, result.measureRepairGeometry)) continue;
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
  if (nodeOverlap && options.verifyRenderedSvg) {
    const proposal = separateWorkflowCellPeers(workflow, errors);
    if (proposal?.changes.length) {
      const verified = withDiagnosticRecordingSuppressed(() => compileWorkflowWithFeedback({
        ...options, workflow: proposal.proposed, discoverFixes: false,
      }));
      const geometry = verifiedCandidateGeometry(verified, svg => options.verifyRenderedSvg(svg, { complete: true }));
      if (preservesRepairGeometry(geometry, result.measureRepairGeometry)) {
        addVerifiedSceneRepair(workflow, errors, {
          kind: 'optional-node-placement', changes: proposal.changes,
          condition: 'If the authored row offsets are flexible, ',
        });
        return result;
      }
    }
  }
  const proposals = [
    proposeWorkflowPlacement,
    rankedWorkflowPlacement,
    input => rankedWorkflowPlacement(input, { resetMovedOffsets: true }),
  ];
  for (const propose of proposals) {
    const proposal = propose(workflow);
    if (!proposal.eligible || !proposal.changes.length || (nodeOverlap && proposal.rails?.left)) continue;
    const verified = withDiagnosticRecordingSuppressed(() => compileWorkflowWithFeedback({
      ...options, workflow: proposal.proposed, discoverFixes: false,
    }));
    const geometry = verifiedCandidateGeometry(verified, options.verifyRenderedSvg);
    if (!preservesRepairGeometry(geometry, result.measureRepairGeometry)) continue;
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
  if (invariant === 'edge-label node clearance' && edge.label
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

export function compileWorkflow({ workflow, qualityProfile, sourceEvidence, verifyRenderedSvg } = {}) {
  const options = { workflow, qualityProfile, sourceEvidence, verifyRenderedSvg, fixResults: new Map() };
  const result = addVerifiedPlacementRepair(addVerifiedCrossingRepair(compileWorkflowWithFeedback(options), options), options);
  addVerifiedWorkflowPresentationRepair(result, options);
  if (result.ok) {
    for (const diagnostic of result.receipt.diagnostics) {
      if (diagnostic.code === 'workflow/group-caption-obscured') recordDiagnostic(diagnostic);
    }
  }
  delete result.measureRepairGeometry;
  delete result.expectsVisibleLegend;
  return result;
}
