import { throwDiagnosticError } from '../shared/diagnostics.mjs';
import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { hasAuthoredRouteAssertions } from './workflow-pins.mjs';
import { preservesWorkflowAbsoluteGeometry } from './workflow-migration-geometry.mjs';
import { measureSemanticCard } from './workflow-layout.mjs';

// Pick the earliest authored node belonging to a source SCC of `pending`
// (an SCC with no incoming edges from any other remaining node outside it).
function sourceSccStart(pending, parentsById, successors) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const sccOf = new Map();
  const sccs = [];
  let nextIndex = 0;

  function visit(start) {
    const frames = [{ id: start, next: 0 }];
    index.set(start, nextIndex);
    low.set(start, nextIndex);
    nextIndex += 1;
    stack.push(start);
    onStack.add(start);
    while (frames.length) {
      const frame = frames[frames.length - 1];
      const edges = successors.get(frame.id) || [];
      if (frame.next < edges.length) {
        const to = edges[frame.next++];
        if (!pending.has(to)) continue;
        if (!index.has(to)) {
          index.set(to, nextIndex);
          low.set(to, nextIndex);
          nextIndex += 1;
          stack.push(to);
          onStack.add(to);
          frames.push({ id: to, next: 0 });
        } else if (onStack.has(to)) {
          low.set(frame.id, Math.min(low.get(frame.id), index.get(to)));
        }
        continue;
      }
      frames.pop();
      if (frames.length) {
        const parent = frames[frames.length - 1].id;
        low.set(parent, Math.min(low.get(parent), low.get(frame.id)));
      }
      if (low.get(frame.id) === index.get(frame.id)) {
        const sccId = sccs.length;
        const members = [];
        while (true) {
          const member = stack.pop();
          onStack.delete(member);
          sccOf.set(member, sccId);
          members.push(member);
          if (member === frame.id) break;
        }
        sccs.push(members);
      }
    }
  }

  for (const id of pending.keys()) if (!index.has(id)) visit(id);
  const sourceSccs = new Set();
  for (let sccId = 0; sccId < sccs.length; sccId++) {
    const hasExternalParent = sccs[sccId].some(id =>
      [...parentsById.get(id)].some(parent => pending.has(parent) && sccOf.get(parent) !== sccId));
    if (!hasExternalParent) sourceSccs.add(sccId);
  }
  for (const id of pending.keys()) if (sourceSccs.has(sccOf.get(id))) return id;
  return pending.keys().next().value;
}

// Group disconnected chains contiguously in authored node order, then order
// each component topologically. When a cycle stalls a component, break inside
// a source SCC so downstream nodes never move ahead of the cycle.
function dependencyOrder(incoming) {
  const ids = [...incoming.keys()];
  const rankOf = new Map(ids.map((id, i) => [id, i]));
  const parentsById = new Map(ids.map(id => [id, new Set()]));
  const successors = new Map(ids.map(id => [id, []]));
  const undirected = new Map(ids.map(id => [id, new Set()]));
  for (const [id, parents] of incoming) {
    for (const parent of parents) {
      if (parent === id || !parentsById.has(parent) || parentsById.get(id).has(parent)) continue;
      parentsById.get(id).add(parent);
      successors.get(parent).push(id);
      undirected.get(id).add(parent);
      undirected.get(parent).add(id);
    }
  }
  const visited = new Set();
  const order = [];
  for (const seed of ids) {
    if (visited.has(seed)) continue;
    const component = [];
    const stack = [seed];
    visited.add(seed);
    while (stack.length) {
      const id = stack.pop();
      component.push(id);
      for (const neighbor of undirected.get(id)) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        stack.push(neighbor);
      }
    }
    component.sort((a, b) => rankOf.get(a) - rankOf.get(b));
    const pending = new Map();
    const local = [];
    for (const id of component) {
      const count = parentsById.get(id).size;
      if (count) pending.set(id, count);
      else local.push(id);
    }
    for (let i = 0; i < component.length; i++) {
      if (i === local.length) {
        const id = sourceSccStart(pending, parentsById, successors);
        pending.delete(id);
        local.push(id);
      }
      for (const next of successors.get(local[i])) {
        if (!pending.has(next)) continue;
        const count = pending.get(next) - 1;
        if (count) pending.set(next, count);
        else {
          pending.delete(next);
          local.push(next);
        }
      }
    }
    order.push(...local);
  }
  return order;
}

export function rankWorkflow({ nodes, edges, phases = [], mainPath = [] }, alignHandoffs = false) {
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
      let target = phase ? (spine.has(id) ? end : start)
        : spine.has(id) || !spine.size ? end + 1
          : Math.max(start, ...incoming.get(id).map(from => (columns.get(from) ?? start - 1) + 1));
      if (alignHandoffs && incoming.get(id).length) {
        // A handoff can descend in its parent's column. The per-lane
        // cursor still advances every same-lane dependency, and a later
        // phase cannot move back into the preceding phase.
        target = Math.max(spine.has(id) ? end : start, ...incoming.get(id).map(from => columns.get(from) ?? start));
      }
      const col = Math.max(next.get(node.lane) ?? start, target);
      columns.set(id, col);
      next.set(node.lane, col + 1);
      end = Math.max(end, col);
    }
    start = end + 1;
  }
  return nodes.map(node => ({ ...node, col: columns.get(node.id) }));
}

export function semanticWorkflow(workflow, measureCard = measureSemanticCard, alignHandoffs = false) {
  const ranked = rankWorkflow(workflow, alignHandoffs);
  const nodes = measureCard ? ranked.map(node => measureCard(node)) : ranked;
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

export function unpinnedWorkflowEdges(edges) {
  return edges.every(edge => !hasAuthoredRouteAssertions(edge) && !hasAuthoredLabelPlacement(edge)
    && edge.width === undefined && edge.bias === undefined);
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
  return unpinnedWorkflowEdges(workflow.edges) && !preservesWorkflowAbsoluteGeometry(workflow);
}
