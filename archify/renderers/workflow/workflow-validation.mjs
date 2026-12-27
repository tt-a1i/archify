import { DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX, minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';
import { throwDiagnosticError, throwDiagnosticProblems } from '../shared/diagnostics.mjs';
import {
  asArray, cleanAmbiguousCorridorProblems, cleanBorderRunProblems, cleanCrossingProblems,
  cleanEndpointSideProblems, cleanFlowProblems, cleanLabelCanvasContainmentProblems,
  cleanLabelRouteClearanceProblems, cleanRouteRhythmProblems, collectArrowheadCollisions,
  hasAuthoredLabelPlacement, isFinitePoint, measureLabelObstacleFix, rectsOverlap, relationshipSubject,
  reversedEntryOverlaps, sameReversedEntrySpan, suggestLabelPairFix,
} from '../shared/geometry.mjs';
import { availableNodeTextWidth, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { textUnits } from '../shared/utils.mjs';
import {
  HARD_ROUTE_RHYTHM, SUBLABEL_CANVAS_LIMIT, automaticNodeWidth, automaticStackGap, measureWorkflowNodeText, workflowTextLines,
  stableCompare, verticalIntervalsOverlap, workflowEdgeName, workflowEdgeStrokeWidth,
  workflowLabelWidth,
} from './workflow-layout.mjs';
import { hasAbsoluteRoutePins } from './workflow-pins.mjs';
import { phasePaint } from './workflow-svg.mjs';
import { preservesWorkflowAbsoluteGeometry } from './workflow-migration-geometry.mjs';

const ENDPOINT_FIX_VERIFICATION = 'Returned suggestions were verified by applying all repoints for each suggested ID together and recompiling.';

// Only advise on an implicit lane interrupting the main path. A security
// check can itself be ordinary work, so require explicit error edges too.
export function exceptionLaneAdvisories({ layout, lanes, nodes, edges, mainPath }) {
  if (layout?.mode !== 'auto' || !mainPath?.length || lanes.length < 3) return [];
  const main = new Set(mainPath);
  const pathLanes = new Set();
  const members = new Map(lanes.map(lane => [lane.id, []]));
  for (const { id, lane } of nodes) {
    members.get(lane).push(id);
    if (main.has(id)) pathLanes.add(lane);
  }
  const failures = new Set(), excluded = new Set();
  for (const { from, to, role, variant } of edges) {
    excluded.add(from);
    if (role === 'error' && variant === 'security') failures.add(to);
    else excluded.add(to);
  }
  const ordinary = lane => lane && lane.variant !== 'exception' && pathLanes.has(lane.id);
  return lanes.flatMap(({ id, variant }, index) => {
    if (variant || pathLanes.has(id) || !ordinary(lanes[index - 1]) || !ordinary(lanes[index + 1])) return [];
    const ids = members.get(id);
    if (!ids.length || !ids.every(node => failures.has(node) && !excluded.has(node))) return [];
    return [{
      code: 'workflow/unmarked-exception-lane', severity: 'warning',
      message: `Lane "${id}" contains only terminal errors between main-path lanes. Consider moving it to the end as an exception lane.`,
      subject: { diagramType: 'workflow', lane: id, path: `/lanes/${index}` },
      evidence: { terminals: ids },
      supportedFixes: ['If this is a failure lane, set variant to "exception" and move it after the ordinary lanes.'],
    }];
  });
}

export function unusedWorkflowId(workflow, collection, base) {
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

export function semanticContractDiagnostics(workflow) {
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

export function createWorkflowValidation(scene, router, {
  acceptsFix, compileLabelRepair, verifiedEndpointFixes, enforceLegacyColumnCapacity, hasCompleteMeasuredPlan,
}) {
  const {
    resolvedQualityProfile, qualityResolvedWorkflow, workflow, sourceIndexes, layout,
    laneHeight, laneTitleHeight, laneGroupHeaderH, laneTop, legendY, nodeTextFit, nodes,
    workflowCompositionFrames, phaseSpan, workflowDiagnostics, discoverFixes,
    labelRepairIndex, workflowSceneLabelObstacles,
  } = scene;
  const { edgeSides, pathFor, labelRectFor } = router;
  const authoredEdges = asArray(qualityResolvedWorkflow.edges);

  function validPhase(phase) {
    return Number.isInteger(phase.fromCol) && Number.isInteger(phase.toCol)
      && phase.fromCol >= 0 && phase.toCol < layout.colXs.length && phase.fromCol <= phase.toCol;
  }

  function renderedHeadingObstacles() {
    return [
      ...workflowSceneLabelObstacles().filter((obstacle) => obstacle.kind !== 'phase-header'),
      ...asArray(workflow.phases).flatMap((phase) => {
        if (!validPhase(phase)) return [];
        const paint = phasePaint(phase, phaseSpan(phase), workflowLabelWidth(phase.label));
        return [paint.chip, paint.rule];
      }),
    ];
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

  function mainPathStepDiagnostics() {
    const mainPath = asArray(workflow.mainPath);
    return mainPath.slice(0, -1).flatMap((from, index) => {
      const to = mainPath[index + 1];
      if (!nodes.has(from) || !nodes.has(to)) return [];
      const fromPath = `/mainPath/${index}`;
      const toPath = `/mainPath/${index + 1}`;
      const diagnostics = [];
      if (!authoredEdges.some(edge => edge.from === from && edge.to === to)) diagnostics.push({
        code: 'workflow/main-path-missing-edge', severity: 'error',
        message: `mainPath step "${from}" -> "${to}" has no matching edge — consecutive mainPath entries require a direct edge.`,
        subject: { diagramType: 'workflow', from, to, path: fromPath },
        evidence: { fromPath, toPath, adjacentEdges: authoredEdges.flatMap((edge, edgeIndex) =>
          edge.from === from || edge.to === to ? [{ from: edge.from, to: edge.to, path: `/edges/${edgeIndex}` }] : []) },
        supportedFixes: ['Check the source for the intended mainPath steps and direct relationships.'],
      });
      const fromCol = nodes.get(from).col;
      const toCol = nodes.get(to).col;
      if (toCol < fromCol) diagnostics.push({
        code: 'workflow/main-path-backward-step', severity: 'error',
        message: `mainPath step "${from}" -> "${to}" moves backward from col ${fromCol} to ${toCol}.`,
        subject: { diagramType: 'workflow', from, to, path: toPath },
        evidence: { fromPath, toPath, fromCol, toCol },
        supportedFixes: [
          'Keep the transition in edges. Place consecutive mainPath steps in the same or a later column, even across lanes. If the story wraps to the left, limit the optional mainPath to a continuous forward section.',
        ],
      });
      return diagnostics;
    });
  }

  function hasReadableRoutePin(edge) {
    return hasAbsoluteRoutePins(edge)
      || (typeof edge.route === 'string' && edge.route !== 'auto');
  }

  function receiptSegmentIndex(points, start, end) {
    const epsilon = 0.0001;
    const span = Math.hypot(end[0] - start[0], end[1] - start[1]);
    let bestIndex = points.length - 2;
    let bestLength = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const horizontal = Math.abs(a[1] - b[1]) <= epsilon
        && Math.abs(start[1] - end[1]) <= epsilon
        && Math.abs(a[1] - start[1]) <= epsilon;
      const vertical = Math.abs(a[0] - b[0]) <= epsilon
        && Math.abs(start[0] - end[0]) <= epsilon
        && Math.abs(a[0] - start[0]) <= epsilon;
      if (!horizontal && !vertical) continue;
      const axis = horizontal ? 0 : 1;
      const low = Math.max(Math.min(a[axis], b[axis]), Math.min(start[axis], end[axis]));
      const high = Math.min(Math.max(a[axis], b[axis]), Math.max(start[axis], end[axis]));
      const length = high - low;
      if (length + epsilon >= span) return index;
      if (length > bestLength) {
        bestLength = length;
        bestIndex = index;
      }
    }
    return bestIndex;
  }

  function validateWorkflow() {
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
      const contentTop = top + laneTitleHeight(node.lane) + laneGroupHeaderH(node.lane);
      const frame = layout.columnFrames?.get(node.lane);
      const laneLeft = frame?.x ?? layout.laneX;
      const laneRight = laneLeft + (frame?.width ?? layout.laneW);
      if (node.x < laneLeft || node.x + node.width > laneRight) {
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
        if (layout.nodeOffsets?.has(edge.from) && layout.nodeOffsets.has(edge.to) && routed.points.length > 2) {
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
        subject: { diagramType: 'workflow', lane: nodes.get(shortStackGaps[0].from).lane },
        evidence: { requiredGapPx, connections: shortStackGaps },
        supportedFixes: [
          'If spacing is flexible, omit yOffset from every node so the compiler places the steps in edge order with room for straight arrows.',
          `To control the spacing yourself, increase each reported border-to-border gap to its requiredGapPx (${shortStackGaps.map(gap => `${gap.from} -> ${gap.to}: ${gap.requiredGapPx}px`).join('; ')}) and revalidate.`,
        ],
      });
    }

    const manual = authoredEdges.some(hasAbsoluteRoutePins);
    const endpointIds = new Set(nodes.keys());
    // Shared checks name any controls present on their relations. Keep
    // routing on the original objects while exposing only logical choices.
    const routeChecks = {
      relations: manual ? authoredEdges : authoredEdges.map(({ id, from, to, label, role, variant, width }, index) =>
        ({ id, from, to, label, role, variant, width, index })),
      pathFor: manual ? pathFor : relation => pathFor(authoredEdges[relation.index]),
      endpointIds,
      diagramType: 'workflow',
      relationCollection: 'edges',
      profile: workflow.meta?.quality_profile,
      profileIsAuthoritative: true,
    };
    problems.push(...cleanEndpointSideProblems({
      relations: authoredEdges, endpointIds, pathFor,
      diagramType: 'workflow',
      relationCollection: 'edges',
      fromSideFor: (edge) => edgeSides(edge).fromSide,
      toSideFor: (edge) => edgeSides(edge).toSide,
      routeHint: 'keep automatic routing, or choose fromSide/toSide and via points whose first and final segments cross node borders perpendicularly',
    }));
    problems.push(...cleanFlowProblems({
      ...routeChecks,
      obstacles: nodes.values(),
      obstacleKind: 'node',
      routeHint: manual
        ? 'adjust fromSide/toSide, set route/via or channel coordinates, or move the node to a clearer lane/column'
        : 'move the node to a clearer lane/column or reorder independent steps within their lanes',
    }));
    problems.push(...cleanCrossingProblems({
      ...routeChecks,
      mergeForwardCollinearWaypoints: workflow.schema_version === 2,
      includeSharedEndpoints: () => workflow.schema_version === 2,
      warnInStandard: workflow.schema_version === 2,
      ...(workflow.schema_version === 2 ? { onDiagnostic: diagnostic => workflowDiagnostics.push(diagnostic) } : {}),
      routeHint: manual
        ? 'adjust route/via, bias, or channel coordinates so the edges use separate lane corridors'
        : 'order independent branches consistently across lanes so their edges do not cross',
    }));
    problems.push(...cleanAmbiguousCorridorProblems({
      ...routeChecks,
      includeSharedEndpoints: () => workflow.schema_version === 2,
      minOverlapPx: workflow.layout?.mode === 'auto' ? 0 : 8,
      allowShortWorkflowTrunks: workflow.schema_version === 2
        && (workflow.layout?.mode !== 'auto' || workflow.meta?.quality_profile !== 'showcase'),
      onDiagnostic: (diagnostic) => workflowDiagnostics.push(diagnostic),
      routeHint: manual
        ? 'adjust route/via, bias, or channel coordinates so unrelated edges do not visually merge'
        : 'separate unrelated handoffs into different columns or reorder independent steps within their lanes',
    }));
    // The automatic corridor check includes even the shortest reversed
    // entry. Authored geometry retains its separate sub-8px diagnostic.
    if (workflow.schema_version === 2 && workflow.layout?.mode !== 'auto') {
      const routed = authoredEdges.map((edge) => ({ edge, points: pathFor(edge).points }));
      for (let leftIndex = 0; leftIndex < routed.length; leftIndex += 1) {
        for (let rightIndex = 0; rightIndex < routed.length; rightIndex += 1) {
          if (leftIndex === rightIndex) continue;
          const hits = reversedEntryOverlaps(routed[leftIndex].points, routed[rightIndex].points);
          const reverseHits = reversedEntryOverlaps(routed[rightIndex].points, routed[leftIndex].points);
          for (const hit of hits) {
            if (hit.length + 0.0001 >= 8) continue;
            if (reverseHits.some((other) => sameReversedEntrySpan(hit, other)) && rightIndex < leftIndex) continue;
            const left = routed[leftIndex].edge;
            const right = routed[rightIndex].edge;
            const pinned = hasReadableRoutePin(left) || hasReadableRoutePin(right);
            const severity = (pinned || resolvedQualityProfile === 'showcase') ? 'error' : 'warning';
            const length = Math.round(hit.length * 10) / 10;
            const from = hit.start.map((value) => Math.round(value * 10) / 10);
            const to = hit.end.map((value) => Math.round(value * 10) / 10);
            const leftName = left.id || `${left.from}->${left.to}`;
            const rightName = right.id || `${right.from}->${right.to}`;
            const message = `[composition/reversed-entry-overlap] ${leftName} runs against the entry of ${rightName} for ${length}px at [${from.join(', ')}] -> [${to.join(', ')}].`;
            workflowDiagnostics.push({
              code: 'composition/reversed-entry-overlap',
              severity,
              message,
              subject: relationshipSubject('workflow', 'edges', leftIndex, left),
              evidence: {
                otherRelationship: relationshipSubject('workflow', 'edges', rightIndex, right),
                otherSegmentIndex: receiptSegmentIndex(routed[rightIndex].points, hit.start, hit.end),
                overlapLengthPx: length,
                from: hit.start,
                to: hit.end,
                segmentIndex: receiptSegmentIndex(routed[leftIndex].points, hit.start, hit.end),
                pinned,
              },
              supportedFixes: ['keep the authored port and choose a corridor that does not reverse along the other edge\'s entry'],
            });
            if (severity === 'error') problems.push(message);
          }
        }
      }
    }
    if (workflow.schema_version === 2) {
      const routedRelations = authoredEdges.map((relation, relationIndex) => ({
        relation: { ...relation, width: workflowEdgeStrokeWidth(relation) },
        relationIndex, points: pathFor(relation).points,
      }));
      for (const hit of collectArrowheadCollisions({ routedRelations, allowShortWorkflowTrunks: true })) {
        const severity = resolvedQualityProfile === 'showcase' ? 'error' : 'warning';
        const name = entry => entry.relation.id || `${entry.relation.from}->${entry.relation.to}`;
        const message = `[composition/arrowhead-collision] workflow arrows "${name(hit.left)}" and "${name(hit.right)}" overlap at their destination (clearance ${hit.distance}px; minimum ${hit.minimum}px).`;
        workflowDiagnostics.push({
          code: 'composition/arrowhead-collision', severity, message,
          subject: {
            ...relationshipSubject('workflow', 'edges', hit.left.relationIndex, hit.left.relation),
            edge: name(hit.left),
          },
          evidence: {
            otherRelationship: relationshipSubject('workflow', 'edges', hit.right.relationIndex, hit.right.relation),
            otherEdge: name(hit.right), distancePx: hit.distance, minimumPx: hit.minimum,
          },
          supportedFixes: ['use separate destination sides or ports with clearance for both arrow markers'],
        });
        if (severity === 'error') problems.push(message);
      }
    }
    problems.push(...cleanBorderRunProblems({
      ...routeChecks,
      frames: workflowCompositionFrames(),
      routeHint: manual
        ? 'adjust route/via, bias, or channel coordinates so the edge crosses the lane or group perpendicularly instead of following its border'
        : 'align the connected steps across the lane or group boundary by adjusting their column or order',
    }));
    problems.push(...cleanRouteRhythmProblems({
      ...routeChecks,
      routeHint: manual
        ? 'adjust route/via, bias, or channel coordinates so each turn has a readable run-up'
        : 'leave more columns between the connected steps or place their lanes next to each other',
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
      for (const diagnostic of mainPathStepDiagnostics()) {
        problems.push(diagnostic.message);
        workflowDiagnostics.push(diagnostic);
      }
    }

    const labelRects = [];
    for (const [edgeIndex, edge] of workflow.edges.entries()) {
      const labelRect = labelRectFor(edge, edgeIndex);
      if (labelRect) labelRects.push(labelRect);
    }
    // Collect the whole scene before probing any edit. Identify collisions
    // by authored edge and obstacle, since text can repeat and pinning a
    // label can change the coordinates in another diagnostic.
    const overlaps = [];
    const labelProblemKeys = new Map();
    function addOverlap(rect, obstacle, kind, blockers) {
      const edgeIndex = sourceIndexes.edges.get(rect.relation);
      const index = problems.length;
      labelProblemKeys.set(index, JSON.stringify([edgeIndex, kind, obstacle.id]));
      const name = obstacle.id ? ` "${obstacle.id}"` : '';
      problems.push(`Label "${rect.label}" overlaps ${kind}${name} — adjust labelDx/labelDy/labelSegment or set labelAt.`);
      overlaps.push({ index, edgeIndex, rect, obstacle, kind, blockers });
    }
    for (const rect of labelRects) {
      for (const node of nodes.values()) {
        if (rectsOverlap(rect, node, -2)) addOverlap(rect, node, 'node', nodes.values());
      }
    }
    for (let i = 0; i < labelRects.length; i += 1) {
      for (let j = i + 1; j < labelRects.length; j += 1) {
        if (rectsOverlap(labelRects[i], labelRects[j], -2)) {
          const pair = [labelRects[i], labelRects[j]].map(rect => sourceIndexes.edges.get(rect.relation));
          labelProblemKeys.set(problems.length, JSON.stringify(['pair', ...pair.sort((a, b) => a - b)]));
          problems.push(`Labels "${labelRects[i].label}" and "${labelRects[j].label}" overlap — adjust labelDx/labelDy/labelSegment or route one relationship through a separate corridor.\n${suggestLabelPairFix(labelRects[i], labelRects[j])}`);
        }
      }
    }
    // V1 standard keeps its acceptance policy. Require the edited label
    // alone to pass the same 4px clearance check during a repair probe.
    const probeV1 = labelRepairIndex !== undefined && workflow.schema_version === 1
      && resolvedQualityProfile !== 'showcase';
    problems.push(...cleanLabelRouteClearanceProblems({
      ...routeChecks,
      labels: labelRects.map(rect => {
        const relationIndex = sourceIndexes.edges.get(rect.relation) ?? rect.relationIndex;
        const relation = routeChecks.relations[relationIndex];
        if (manual || !hasAuthoredLabelPlacement(rect.relation)) return { ...rect, relation, relationIndex };
        // Keep release advice for an explicitly placed label only.
        const { labelAt, labelDx, labelDy, labelSegment } = rect.relation;
        return { ...rect, relationIndex, relation: { ...relation, labelAt, labelDx, labelDy, labelSegment } };
      }).filter(rect => !probeV1 || rect.relationIndex === labelRepairIndex),
      routeHint: manual ? undefined : 'reorder independent steps or separate the labeled edge and the other handoff into different columns',
      showcaseOnly: workflow.schema_version !== 2 && !probeV1,
      onDiagnostic: diagnostic => {
        if (!manual && hasAuthoredLabelPlacement(authoredEdges[diagnostic.subject.index])) {
          diagnostic.supportedFixes.push('adjust the authored label position with labelAt, labelDx, labelDy, or labelSegment');
        }
        workflowDiagnostics.push(diagnostic);
      },
    }));
    if (workflow.schema_version === 2) {
      const sceneObstacles = renderedHeadingObstacles();
      for (const rect of labelRects) {
        const obstacle = sceneObstacles.find((candidate) => rectsOverlap(rect, candidate));
        if (obstacle) addOverlap(rect, obstacle, obstacle.kind, sceneObstacles);
      }
    }

    if (workflow.schema_version === 1) {
      if (scene.viewBox[0] < layout.laneX + layout.laneW + 16) {
        problems.push(`viewBox width ${scene.viewBox[0]} clips the ${layout.laneW}px lanes — set meta.viewBox[0] to at least ${layout.laneX + layout.laneW + 16}.`);
      }
      if (legendY() + 18 > scene.viewBox[1]) {
        problems.push(`Legend exceeds viewBox height ${scene.viewBox[1]} — set meta.viewBox[1] to at least ${legendY() + 18}.`);
      }
      // v1 only; see collectLabelCanvasOverflow in shared/geometry.mjs.
      problems.push(...cleanLabelCanvasContainmentProblems({
        labels: labelRects,
        viewBox: scene.viewBox,
        diagramType: 'workflow',
        relationCollection: 'edges',
        profile: workflow.meta?.quality_profile,
        profileIsAuthoritative: true,
      }));
    }

    if (overlaps.length || labelRepairIndex !== undefined) {
      const keys = problems.map((message, index) => labelProblemKeys.get(index) ?? message);
      if (labelRepairIndex !== undefined && !overlaps.some(hit => hit.edgeIndex === labelRepairIndex)) {
        scene.labelRepairProblems = keys;
      }
      const preExistingProblems = new Set(keys);
      // Separate budgets keep a batch of node collisions from crowding out
      // heading repairs. Each label has at most four independent edits.
      const remaining = { node: 8, heading: 8 };
      for (const { index, edgeIndex, rect, obstacle, kind, blockers } of overlaps) {
        const budget = kind === 'node' ? 'node' : 'heading';
        const repairFits = (edit) => {
          if (!discoverFixes || !remaining[budget]) return false;
          remaining[budget]--;
          return compileLabelRepair(edgeIndex, edit, preExistingProblems);
        };
        const hint = measureLabelObstacleFix(rect, rect.lx, rect.ly, obstacle, kind, scene.viewBox, blockers, {
          repairFits, exactOnly: !discoverFixes || !remaining[budget],
        });
        problems[index] += `\n${hint.message}`;
        if (kind === 'node') continue;
        const message = problems[index];
        workflowDiagnostics.push({
          code: 'workflow/label-heading-overlap',
          severity: 'error',
          message,
          subject: {
            diagramType: 'workflow',
            path: `/edges/${edgeIndex}`,
            edge: rect.relation.id ?? null,
            label: rect.label,
            obstacle: obstacle.kind,
            obstacleId: obstacle.id ?? null,
          },
          evidence: {
            labelRect: [rect.x, rect.y, rect.width, rect.height],
            obstacleRect: [obstacle.x, obstacle.y, obstacle.width, obstacle.height],
          },
          supportedFixes: [],
        });
      }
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

    scene.measuredPlanReady = hasCompleteMeasuredPlan();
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
      const diagnostics = [...overlaps, ...phaseIntervalConflicts(), ...mainPathStepDiagnostics()];
      throwDiagnosticError(diagnostics.length === 1
        ? diagnostics[0].message
        : `Workflow layout validation failed:\n- ${diagnostics.map((entry) => entry.message).join('\n- ')}`, diagnostics);
    }
  }

  // Automatic showcase canvases stop sublabel shrinking at the desktop floor.
  // Standard and authored canvases retain the established text-fitting contract;
  // the preferred font remains the maximum supported by the fixed text rows.
  function readableSublabelMinimum() {
    const minimum = nodeTextFit.sublabelMinimum;
    if (workflow.schema_version !== 2 || resolvedQualityProfile !== 'showcase'
        || workflow.meta?.viewBox) return minimum;
    return Math.max(minimum, Math.ceil(minimumReadableSourceTextPx(scene.viewBox[0]) * 10) / 10);
  }

  function validateReadableNodeText() {
    const diagnostics = [];
    const minimum = readableSublabelMinimum();
    const maximumCanvasWidth = layout.craft
      ? Math.floor(DESKTOP_READER_DIAGRAM_WIDTH * nodeTextFit.sublabelPreferred / MIN_PROJECTED_NODE_TEXT_PX)
      : SUBLABEL_CANVAS_LIMIT;
    for (const node of nodes.values()) {
      if (!node.sublabel) continue;
      const fontBudgetExceeded = minimum > nodeTextFit.sublabelPreferred;
      const minimumW = Math.max(...workflowTextLines(node, 'sublabel').map(line => minimumNodeTextWidth(line, minimum)));
      if (!fontBudgetExceeded && minimumW <= availableNodeTextWidth(node.width)) continue;
      const message = fontBudgetExceeded
        ? `Sublabel "${node.sublabel}" needs a ${minimum}px minimum that stays readable on this ${scene.viewBox[0]}px canvas, above the supported ${nodeTextFit.sublabelPreferred}px text row — compact the column spacing or node widths so the canvas is at most ${maximumCanvasWidth}px wide; preserve the sublabel's role or protocol.`
        : `Sublabel "${node.sublabel}" needs ~${Math.ceil(minimumW)}px at the ${minimum}px minimum that stays readable on this ${scene.viewBox[0]}px canvas, but node "${node.id}" provides ${availableNodeTextWidth(node.width)}px — shorten the sublabel while preserving its role or protocol.`;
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
          canvasWidthPx: scene.viewBox[0],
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

  return {
    validateReadableInputsBeforeRouting, validateWorkflow, validateReadableNodeText,
    absoluteGeometrySizingDiagnostic, readableSublabelMinimum,
  };
}
