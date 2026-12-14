import { measureSemanticCard } from './workflow-layout.mjs';

// Preserve lane order except for off-path lanes whose only neighbour is
// on the spine. Put those beside their parent to keep return paths local.
function adjacentLanes({ lanes, edges, mainPath = [] }, byId) {
  const spine = new Set(mainPath.map(id => byId.get(id)?.lane));
  const neighbours = new Map(lanes.map(lane => [lane.id, new Set()]));
  for (const edge of edges) {
    const a = byId.get(edge.from)?.lane, b = byId.get(edge.to)?.lane;
    if (a === b) continue;
    neighbours.get(a)?.add(b);
    neighbours.get(b)?.add(a);
  }
  const parent = new Map();
  for (const [id, peers] of neighbours) {
    const [only] = peers;
    if (!spine.has(id) && peers.size === 1 && spine.has(only)) parent.set(id, only);
  }
  return lanes.filter(lane => !parent.has(lane.id))
    .flatMap(lane => [lane, ...lanes.filter(child => parent.get(child.id) === lane.id)]);
}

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
  let start = 0;
  for (const phase of [...phases, undefined]) {
    const next = new Map();
    let end = start - 1;
    for (const id of order) {
      const node = byId.get(id);
      if (!node || membership.get(id) !== phase) continue;
      // Across lanes a phase can advance vertically. Without a phase,
      // reserve a new rank for each dependency on the primary path.
      const target = phase ? (spine.has(id) ? end : start)
        : spine.has(id) || !spine.size ? end + 1
          : Math.max(start, ...edges.filter(e => e.to === id && e.role !== 'return')
            .map(e => (columns.get(e.from) ?? start - 1) + 1));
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
  return { ...workflow, nodes, edges, lanes: adjacentLanes(workflow, byId), phases };
}
