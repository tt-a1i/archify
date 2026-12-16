import { throwDiagnosticError } from '../shared/diagnostics.mjs';
import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { hasAuthoredRouteAssertions } from './workflow-pins.mjs';
import { preservesWorkflowAbsoluteGeometry } from './workflow-migration-geometry.mjs';
import { measureSemanticCard } from './workflow-layout.mjs';

// Build both the initial queue and each successor list in node order.
// When a cycle stalls the queue, resume at the first remaining authored step.
function dependencyOrder(incoming) {
  const successors = new Map([...incoming.keys()].map(id => [id, []]));
  const pending = new Map();
  const order = [];
  for (const [id, parents] of incoming) {
    for (const parent of parents) successors.get(parent)?.push(id);
    if (parents.length) pending.set(id, parents.length);
    else order.push(id);
  }
  const remaining = pending.keys();
  for (let i = 0; i < incoming.size; i++) {
    if (i === order.length) {
      const id = remaining.next().value;
      pending.delete(id);
      order.push(id);
    }
    for (const next of successors.get(order[i])) {
      if (!pending.has(next)) continue;
      const count = pending.get(next) - 1;
      if (count) pending.set(next, count);
      else {
        pending.delete(next);
        order.push(next);
      }
    }
  }
  return order;
}

export function rankWorkflow({ nodes, edges, phases = [], mainPath = [] }) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const columns = new Map();
  const membership = new Map();
  for (const [i, phase] of phases.entries()) {
    for (const [j, id] of phase.nodeIds.entries()) {
      if (!byId.has(id) || membership.has(id)) {
        const message = `Unknown or repeated phase member "${id}".`;
        throwDiagnosticError(message, [{
          code: 'workflow/phase-member', message,
          subject: { diagramType: 'workflow', node: id, path: `/phases/${i}/nodeIds/${j}` },
          evidence: { phase: phase.id, previousPhase: membership.get(id)?.id },
        }]);
      }
      membership.set(id, phase);
    }
  }
  const spine = new Set(mainPath);
  // Index once so a long spine with many side branches and phases
  // does not rescan the whole graph for each new rank.
  const incoming = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) if (edge.role !== 'return') incoming.get(edge.to)?.push(edge.from);
  const order = phases.length || spine.size
    ? new Set([...mainPath, ...edges.flatMap(edge => [edge.from, edge.to]), ...byId.keys()])
    : dependencyOrder(incoming);
  const buckets = new Map([...phases, undefined].map(phase => [phase, []]));
  for (const id of order) if (byId.has(id)) buckets.get(membership.get(id)).push(id);
  let start = 0;
  for (const [phase, members] of buckets) {
    const next = new Map();
    let end = start - 1;
    for (const id of members) {
      const node = byId.get(id);
      // Across lanes a phase can advance vertically. Without a phase,
      // reserve a new rank for each dependency on the primary path.
      const target = phase ? (spine.has(id) ? end : start)
        : spine.has(id) || !spine.size ? end + 1
          : Math.max(start, ...incoming.get(id).map(from => (columns.get(from) ?? start - 1) + 1));
      const col = Math.max(next.get(node.lane) ?? start, target);
      columns.set(id, col);
      next.set(node.lane, col + 1);
      end = Math.max(end, col);
    }
    start = end + 1;
  }
  return nodes.map(node => ({ ...node, col: columns.get(node.id) }));
}

export function semanticWorkflow(workflow) {
  const nodes = rankWorkflow(workflow).map(node => measureSemanticCard(node));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const phases = workflow.phases?.map(phase => {
    const cols = phase.nodeIds.map(id => byId.get(id).col);
    return { ...phase, fromCol: Math.min(...cols), toCol: Math.max(...cols) };
  });
  const edges = workflow.edges.map(edge => {
    const copy = { ...edge };
    for (const key of ['fromSide', 'toSide', 'route', 'via', 'labelAt', 'labelDx', 'labelDy',
      'labelSegment', 'channelX', 'channelY', 'bias', 'width']) delete copy[key];
    if (edge.condition) copy.label = [edge.label, edge.condition].filter(Boolean).join(' · ');
    return copy;
  });
  return { ...workflow, nodes, edges, phases };
}

// Authored columns describe rank order. Absolute positions, card dimensions
// and edge controls cannot be carried over to a new channel layout.
export function canFoldWorkflow(workflow) {
  if (workflow.schema_version !== 2 || !Array.isArray(workflow.nodes) || !Array.isArray(workflow.edges)
      || !workflow.nodes.every(node => node && node.width === undefined && node.height === undefined && node.yOffset === undefined)) return false;
  const ids = new Set(workflow.nodes.map(node => node.id));
  if (!workflow.edges.every(edge => edge && ids.has(edge.from) && ids.has(edge.to))) return false;
  // Semantic placement discards legacy geometry before routing.
  if (workflow.layout?.mode === 'auto') return true;
  return workflow.edges.every(edge => !hasAuthoredRouteAssertions(edge) && !hasAuthoredLabelPlacement(edge)
      && edge.width === undefined && edge.bias === undefined)
    && !preservesWorkflowAbsoluteGeometry(workflow);
}
