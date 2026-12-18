import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { automaticStackGap, hasVerticalStack, singleColumnChain } from './workflow-layout.mjs';
import { hasAuthoredRouteAssertions } from './workflow-pins.mjs';
import { TRACK_PITCH_PX } from './workflow-route-candidates.mjs';

function placeMainPath(main, moved, laneIndex, start, end) {
  let col = start;
  for (const [index, id] of main.entries()) {
    const current = moved.get(id), previous = moved.get(main[index - 1]);
    if (previous && laneIndex.get(current.lane) <= laneIndex.get(previous.lane)) col++;
    current.col = Math.min(col, end);
  }
  return col;
}

function placementChanges(input, proposed) {
  return proposed.nodes.flatMap((node, index) => ['col', 'yOffset'].flatMap(field => {
    const original = input.nodes[index];
    return original[field] === node[field] ? [] : [{
      op: field in original ? 'replace' : 'add',
      path: `/nodes/${index}/${field}`,
      value: node[field],
    }];
  }));
}

// Try one horizontal arrangement for a collapsed multi-lane path with terminal branches.
function proposeHorizontalPlacement(input, measured) {
  const { mainPath, nodes, edges, lanes } = input;
  if (!measured || !mainPath?.length
    || input.groups?.length || input.phases?.length || nodes.some(node => node.yOffset !== undefined)
    || edges.some(hasAuthoredRouteAssertions)) return;
  const main = new Set(mainPath);
  if (main.size !== mainPath.length || mainPath.some(id => !measured.has(id))
    || new Set(mainPath.map(id => measured.get(id).lane)).size < 2
    || edges.some(edge => !main.has(edge.from))) return;

  const proposed = cloneWorkflowForRepair(input);
  const moved = new Map(proposed.nodes.map(node => [node.id, node]));
  const laneIndex = new Map(lanes.map((lane, index) => [lane.id, index]));
  const lastColumn = 5;
  if (placeMainPath(mainPath, moved, laneIndex, 0, lastColumn) > lastColumn) return;
  for (const { id } of lanes) {
    const row = proposed.nodes.filter(node => node.lane === id);
    const spine = row.filter(node => main.has(node.id));
    const outcomes = row.filter(node => !main.has(node.id));
    if (!outcomes.length) continue;
    if (outcomes.length > lastColumn + 1) return;
    const incoming = [];
    const sourceColumns = new Map();
    for (const node of outcomes) {
      const parents = edges.filter(edge => edge.to === node.id);
      incoming.push(...parents);
      if (!parents.length) return;
      sourceColumns.set(node.id, parents.reduce((sum, edge) => sum + moved.get(edge.from).col, 0) / parents.length);
    }
    outcomes.sort((a, b) => sourceColumns.get(a.id) - sourceColumns.get(b.id) || a.col - b.col);
    if (spine.length) {
      // Fan out above the path so downward exits can still reach the next lane.
      const source = moved.get(incoming[0].from);
      if (source.lane !== id || incoming.some(edge => edge.from !== source.id)) return;
      const height = row => Math.max(...row.map(node => measured.get(node.id).height));
      const gap = Math.max(...incoming.map(automaticStackGap)) + (incoming.length - 1) * TRACK_PITCH_PX;
      const top = -(height(spine) + gap) / 2, bottom = (height(outcomes) + gap) / 2;
      for (const node of spine) node.yOffset = bottom;
      for (const [index, node] of outcomes.entries()) {
        node.yOffset = top;
        node.col = index;
      }
    } else {
      // Stay near the source while reserving one cell for each later outcome.
      let next = 0;
      for (const [index, node] of outcomes.entries()) {
        const limit = lastColumn - (outcomes.length - index - 1);
        node.col = Math.min(limit, Math.max(next, Math.round(sourceColumns.get(node.id))));
        next = node.col + 1;
      }
    }
  }
  return {
    proposed, changes: placementChanges(input, proposed),
    condition: 'If the authored columns and row offsets are flexible, ',
  };
}

// One optional placement proposal for a failed readable workflow.
// Never applied to the authored input; the compiler verifies the complete result.
export function proposeWorkflowPlacement(input) {
  if (input.schema_version !== 2 || input.meta?.viewBox
    || input.groups?.length || input.phases?.length
    || !input.mainPath?.length || input.nodes.length > 64
    || input.edges.some(e => ['via', 'channelX', 'channelY', 'labelAt'].some(k => e[k] !== undefined))) {
    return { eligible: false, reason: 'Needs unpinned v2, complete mainPath, no authored regions, <=64 nodes.' };
  }
  const main = input.mainPath;
  const mainIndex = new Map(main.map((id, i) => [id, i]));
  const nodes = new Map(input.nodes.map(n => [n.id, n]));
  const laneIndex = new Map(input.lanes.map((l, i) => [l.id, i]));
  if (main.some(id => !nodes.has(id)) || new Set(main).size !== main.length)
    return { eligible: false, reason: 'Invalid mainPath.' };
  const out = new Map(input.nodes.map(n => [n.id, input.edges.filter(e => e.from === n.id).map(e => e.to)]));
  function reachable(id) {
    const found = new Set(), todo = [...out.get(id)];
    while (todo.length) {
      const next = todo.pop();
      if (found.has(next) || !nodes.has(next)) continue;
      found.add(next); todo.push(...out.get(next));
    }
    return found;
  }
  const reach = new Map(input.nodes.map(n => [n.id, reachable(n.id)]));
  const offMain = input.nodes.filter(n => !mainIndex.has(n.id));
  const offIds = new Set(offMain.map(n => n.id));
  const components = [], assigned = new Set();
  for (const n of offMain) {
    if (assigned.has(n.id)) continue;
    const component = [], todo = [n.id];
    while (todo.length) {
      const id = todo.pop();
      if (assigned.has(id)) continue;
      assigned.add(id); component.push(id);
      for (const e of input.edges) {
        if (e.from === id && offIds.has(e.to)) todo.push(e.to);
        if (e.to === id && offIds.has(e.from)) todo.push(e.from);
      }
    }
    const cyclic = component.some(id => main.some(m => reach.get(id).has(m) && reach.get(m).has(id)));
    components.push({ ids: component, cyclic });
  }
  const leftRail = components.some(c => c.cyclic);
  if (!leftRail && !input.edges.some(e => mainIndex.has(e.from) && offIds.has(e.to))) {
    return { eligible: false, reason: 'No branch connected to the main path.' };
  }
  const rightRail = components.some(c => !c.cyclic && c.ids.length > 1);
  const start = leftRail ? 1 : 0, end = rightRail ? 4 : 5;
  const proposed = cloneWorkflowForRepair(input), moved = new Map(proposed.nodes.map(n => [n.id, n]));
  placeMainPath(main, moved, laneIndex, start, end);
  for (const component of components) {
    for (const id of component.ids) {
      const n = moved.get(id);
      const parents = input.edges.filter(e => e.to === id && mainIndex.has(e.from)).map(e => moved.get(e.from));
      n.col = component.cyclic ? 0 : component.ids.length > 1 ? 5
        : Math.min(end, Math.max(start, ...parents.map(p => p.col + 1)));
      // Place same-lane failure branches below their main-path source row.
      if (component.cyclic && parents.some(p => p.lane === n.lane)) {
        const sameLane = main.map(m => moved.get(m)).filter(m => m.lane === n.lane);
        n.yOffset = Math.max(...sameLane.map(m => (m.yOffset || 0) + (m.height || 52) / 2)) + (n.height || 52) / 2 + 40;
      }
    }
  }
  const groups = new Map();
  for (const n of proposed.nodes) {
    const key = n.lane + ':' + n.col;
    groups.set(key, [...groups.get(key) || [], n]);
  }
  function order(n) {
    if (mainIndex.has(n.id)) return mainIndex.get(n.id);
    const incoming = input.edges.filter(e => e.to === n.id && mainIndex.has(e.from)).map(e => mainIndex.get(e.from));
    return incoming.length ? Math.min(...incoming) + 0.5 : main.length;
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id));
    const total = group.reduce((sum, n) => sum + (n.height || 52), 0) + 40 * (group.length - 1);
    let top = -total / 2;
    for (const n of group) {
      n.yOffset = top + (n.height || 52) / 2;
      top += (n.height || 52) + 40;
    }
  }
  const changes = placementChanges(input, proposed);
  return {eligible: true, proposed, changes, components, rails: {left: leftRail, right: rightRail}};
}

export function cloneWorkflowForRepair(input) {
  const clone = structuredClone(input);
  const copySymbols = (original, target) => {
    for (const symbol of Object.getOwnPropertySymbols(original)) {
      Object.defineProperty(target, symbol, Object.getOwnPropertyDescriptor(original, symbol));
    }
  };
  // Geometry provenance and resolved brand marks live outside the JSON.
  copySymbols(input, clone);
  for (const key of ['nodes', 'lanes', 'edges']) {
    input[key]?.forEach((item, index) => copySymbols(item, clone[key][index]));
  }
  return clone;
}

export function* proposeNodeOverlapRepairs(input, overlaps, measured) {
  if (input.nodes.length > 40 || input.edges.length > 64 || input.edges.some(hasAuthoredLabelPlacement)) return;
  yield proposeHorizontalPlacement(input, measured);
  yield separateWorkflowCellPeers(input, overlaps);
}

function separateWorkflowCellPeers(input, overlaps) {
  const { nodes, phases = [], groups = [], mainPath = [] } = input;
  // The overlap receipt already covers intersecting phases and missing links.
  // Check the remaining region and main-path constraints before moving peers.
  if ([phases, groups].some(regions => new Set(regions.map(({ id }) => id)).size !== regions.length
    || regions.some(({ fromCol, toCol }) => fromCol > toCol))
    || groups.some(({ lane, fromCol, toCol }) => !nodes.some(node =>
      node.lane === lane && node.col >= fromCol && node.col <= toCol))) return;
  const byId = new Map(nodes.map((node, index) => [node.id, { node, index }]));
  const spine = mainPath.map(id => byId.get(id)?.node);
  if (spine.some((node, index) => !node || (index > 0 && node.col < spine[index - 1].col))) return;

  const cells = new Map();
  for (const { evidence } of overlaps) {
    const [left, right] = evidence.nodes;
    const first = byId.get(left.id).node;
    if (first.col !== byId.get(right.id).node.col) return;
    const key = JSON.stringify([first.lane, first.col]);
    if (!cells.has(key)) cells.set(key, new Map());
    for (const { id, rect } of evidence.nodes) cells.get(key).set(id, rect.height);
  }

  const proposed = cloneWorkflowForRepair(input);
  const gap = 40;
  for (const cell of cells.values()) {
    const peers = [...cell].map(([id, height]) => ({ ...byId.get(id), height }));
    peers.sort((a, b) => (a.node.yOffset ?? 0) - (b.node.yOffset ?? 0) || a.index - b.index);
    const height = peers.reduce((sum, peer) => sum + peer.height, gap * (peers.length - 1));
    let top = -height / 2;
    for (const peer of peers) {
      proposed.nodes[peer.index].yOffset = top + peer.height / 2;
      top += peer.height + gap;
    }
  }
  return { proposed, changes: placementChanges(input, proposed) };
}

// Enough to cover every pair of five outcomes without an unbounded compile loop.
const MAX_STACK_EXIT_SWAP_PROBES = 10;

export function* proposeStackExitRepairs(input, conflicts) {
  if (input.lanes.length < 2 || input.nodes.length > 64) return;
  if (hasVerticalStack(input)) {
    const proposed = cloneWorkflowForRepair(input);
    const changes = [];
    for (const [index, node] of proposed.nodes.entries()) {
      if (node.yOffset === undefined) continue;
      delete node.yOffset;
      changes.push({ op: 'remove', path: `/nodes/${index}/yOffset` });
    }
    if (!singleColumnChain(proposed)?.exits.length) return;
    yield {
      proposed, changes, kind: 'optional-stack-spacing',
      instruction: 'If all row offsets are flexible, omit yOffset from every node together.',
    };
    return;
  }

  if (input.groups?.length || input.phases?.length) return;
  const chain = singleColumnChain(input);
  if (!chain?.exits.length) return;
  const terminalIds = new Set(chain.exits.map(edge => edge.to));
  const terminals = input.nodes.filter(node => terminalIds.has(node.id))
    .sort((a, b) => a.lane.localeCompare(b.lane) || a.col - b.col || a.id.localeCompare(b.id));

  // Diagnostic indexes follow authored edge order. Converging exits can
  // implicate just one outcome even when swapping two others clears the route.
  const pairKey = (a, b) => JSON.stringify([a, b].sort());
  const implicated = new Set();
  for (const { subject, evidence } of conflicts) {
    const a = input.edges[subject?.index]?.to;
    const b = input.edges[evidence?.otherRelationship?.index]?.to;
    if (a && b && a !== b) implicated.add(pairKey(a, b));
  }

  const priority = [], remaining = [];
  for (const [index, left] of terminals.entries()) {
    for (const right of terminals.slice(index + 1)) {
      if (left.lane !== right.lane || left.col === right.col) continue;
      const pairs = implicated.has(pairKey(left.id, right.id)) ? priority : remaining;
      pairs.push([left, right]);
    }
  }
  for (const [left, right] of [...priority, ...remaining].slice(0, MAX_STACK_EXIT_SWAP_PROBES)) {
    const i = input.nodes.indexOf(left), j = input.nodes.indexOf(right);
    const proposed = cloneWorkflowForRepair(input);
    proposed.nodes[i].col = right.col;
    proposed.nodes[j].col = left.col;
    yield {
      proposed, kind: 'optional-node-placement',
      changes: [i, j].map(index => ({ op: 'replace', path: `/nodes/${index}/col`, value: proposed.nodes[index].col })),
      instruction: `If the terminal columns are flexible, swap the columns of "${left.id}" and "${right.id}".`,
    };
  }
}

export function rankedWorkflowPlacement(input, { resetMovedOffsets = false } = {}) {
  if (input.schema_version !== 2 || input.nodes.length > 64 || input.meta?.viewBox
    || input.groups?.length || input.phases?.length
    || input.edges.some(edge => ['via', 'channelX', 'channelY', 'labelAt'].some(key => edge[key] !== undefined))) {
    return { eligible: false };
  }

  const proposed = cloneWorkflowForRepair(input);
  const nodeById = new Map(proposed.nodes.map(node => [node.id, node]));
  const laneIndex = new Map(proposed.lanes.map((lane, index) => [lane.id, index]));
  const successors = new Map(proposed.nodes.map(node => [node.id, []]));
  const remainingParents = new Map(proposed.nodes.map(node => [node.id, 0]));
  for (const { from, to } of proposed.edges) {
    if (!nodeById.has(from) || !nodeById.has(to)) return { eligible: false };
    successors.get(from).push(to);
    remainingParents.set(to, remainingParents.get(to) + 1);
  }

  const ordered = proposed.nodes.filter(node => remainingParents.get(node.id) === 0);
  const ranks = new Map(proposed.nodes.map(node => [node.id, 0]));
  const laneRanks = new Map(ranks);
  for (const node of ordered) {
    for (const child of successors.get(node.id)) {
      ranks.set(child, Math.max(ranks.get(child), ranks.get(node.id) + 1));
      const lowerLane = laneIndex.get(nodeById.get(child).lane) > laneIndex.get(node.lane);
      laneRanks.set(child, Math.max(laneRanks.get(child), laneRanks.get(node.id) + (lowerLane ? 0 : 1)));
      remainingParents.set(child, remainingParents.get(child) - 1);
      if (remainingParents.get(child) === 0) ordered.push(nodeById.get(child));
    }
  }
  if (ordered.length !== proposed.nodes.length) return { eligible: false };
  // Only downward lane changes may share a column with their predecessors.
  const columns = Math.max(...ranks.values()) <= 5 ? ranks : laneRanks;
  if (Math.max(...columns.values()) > 5) return { eligible: false };

  const groups = new Map();
  for (const [index, node] of proposed.nodes.entries()) {
    node.col = columns.get(node.id);
    const key = `${node.lane}:${node.col}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ node, original: input.nodes[index] });
  }
  let resetOffset = false;
  for (const peers of groups.values()) {
    if (peers.length === 1) {
      const [{ node, original }] = peers;
      if (resetMovedOffsets && node.col !== original.col && original.yOffset) {
        node.yOffset = 0;
        resetOffset = true;
      }
      continue;
    }
    const total = peers.reduce((sum, { node }) => sum + (node.height || 52), 0) + 40 * (peers.length - 1);
    let top = -total / 2;
    for (const { node } of peers) {
      const height = node.height || 52;
      node.yOffset = top + height / 2;
      top += height + 40;
    }
  }
  if (resetMovedOffsets && !resetOffset) return { eligible: false };
  return { eligible: true, proposed, changes: placementChanges(input, proposed) };
}
