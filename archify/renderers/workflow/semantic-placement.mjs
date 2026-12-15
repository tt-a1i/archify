import { measureSemanticCard } from './workflow-layout.mjs';

export function rankWorkflow({ nodes, edges, phases = [], mainPath = [] }) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const columns = new Map();
  const membership = new Map();
  for (const phase of phases) {
    for (const id of phase.nodeIds) {
      if (!byId.has(id) || membership.has(id)) throw new Error(`Unknown or repeated phase member "${id}".`);
      membership.set(id, phase);
    }
  }
  const order = new Set([...mainPath, ...edges.flatMap(edge => [edge.from, edge.to]), ...byId.keys()]);
  const spine = new Set(mainPath);
  // Index once so a long spine with many side branches and phases
  // does not rescan the whole graph for each new rank.
  const incoming = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) if (edge.role !== 'return') incoming.get(edge.to)?.push(edge.from);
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
  const nodes = rankWorkflow(workflow).map(measureSemanticCard);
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
