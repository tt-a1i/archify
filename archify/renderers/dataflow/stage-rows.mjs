import { throwDiagnosticProblems } from '../shared/diagnostics.mjs';
import { rectsOverlap } from '../shared/geometry.mjs';

export const rowTops = [128, 242, 356, 470, 584];
export const nodeGap = 10;

export function stageRowBounds(node, row = node.row) {
  return { y: rowTops[row] + (node.yOffset ?? 0), height: node.height ?? 58 };
}

const maxSearchStates = 2048;
const maxPlacementProbes = 4;
const sameSlot = (a, b) => a.stage === b.stage && a.row === b.row;

function placementGroups(stages, candidates) {
  // Independent stages need no backtracking across one another. Use the
  // horizontal extent of the movable boxes to group stages that can interact.
  const spans = [];
  for (const indices of stages.values()) {
    const movable = indices.filter(i => candidates[i]);
    if (!movable.length) continue;
    let left = Infinity, right = -Infinity;
    for (const i of movable) {
      const { x, width } = candidates[i][0];
      left = Math.min(left, x);
      right = Math.max(right, x + width);
    }
    spans.push({ left, right, indices: movable });
  }
  const groups = [];
  for (const span of spans.sort((a, b) => a.left - b.left)) {
    const last = groups.at(-1);
    if (last && span.left < last.right + nodeGap) {
      last.right = Math.max(last.right, span.right);
      last.indices = last.indices.concat(span.indices);
    } else {
      groups.push(span);
    }
  }
  return groups.map(({ indices }) => indices.sort((a, b) => a - b));
}

export function assignStageRows(nodes, flows, { canReorder, measureNode, areaTop, areaBottom, verifyPlacement }) {
  const stages = new Map();
  const placed = new Map();
  const candidates = nodes.map((node, i) => {
    if (!stages.has(node.stage)) stages.set(node.stage, []);
    stages.get(node.stage).push(i);
    if (node.row === undefined) return rowTops.map((_, row) => measureNode(node, row));
    placed.set(i, measureNode(node));
    return null;
  });
  function canPlace(box, others) {
    if (box.y < areaTop || box.y + box.height > areaBottom) return false;
    for (const other of others) {
      if (sameSlot(box, other) || rectsOverlap(box, other, nodeGap)) return false;
    }
    return true;
  }

  let states = 0;
  let failure;
  for (const indices of placementGroups(stages, candidates)) {
    const prefix = indices.filter(i => !failure || i < failure.index);
    // The longest reachable prefix identifies the first node that cannot be
    // placed even after retrying all preceding choices in this group.
    let deepest;
    let limited = false;
    function search(depth) {
      if (depth === prefix.length) return true;
      const index = prefix[depth];
      if (states === maxSearchStates) {
        limited = true;
        deepest = { index, others: [...placed.values()] };
        return false;
      }
      states++;
      for (const box of candidates[index]) {
        if (!canPlace(box, placed.values())) continue;
        placed.set(index, box);
        if (search(depth + 1)) return true;
        placed.delete(index);
        if (limited) return false;
      }
      if (!deepest || index > deepest.index) deepest = { index, others: [...placed.values()] };
      return false;
    }
    if (!search(0)) failure = deepest;
    if (limited) reportFailure(failure, true);
  }
  if (failure) reportFailure(failure, false);

  function reportFailure({ index, others }, limited) {
    const node = nodes[index];
    const { x, width, height } = candidates[index][0];
    const occupiedRows = [...new Set(others.filter(other => other.stage === node.stage)
      .map(other => other.row))].sort((a, b) => a - b);
    const supportedFixes = [`Move node "${node.id}" to a stage with a free row and at least ${nodeGap}px of node clearance.`];
    const freeSlot = candidates[index].find(box => !occupiedRows.includes(box.row));
    if (freeSlot && verifyPlacement) {
      const { row } = freeSlot;
      const tops = new Set([areaTop, ...others.map(other => other.y + other.height + nodeGap)]);
      let probes = 0;
      for (const y of tops) {
        if (!canPlace({ ...freeSlot, y }, others)) continue;
        const yOffset = y - rowTops[row];
        if (verifyPlacement(index, { row, yOffset })) {
          supportedFixes.push(`Set row to ${row} and yOffset to ${yOffset} on node "${node.id}".`);
          break;
        }
        if (++probes === maxPlacementProbes) break;
      }
    }
    const reason = limited ? `Automatic row search reached ${maxSearchStates} states at node "${node.id}" in stage ${node.stage}.`
      : `No free row for node "${node.id}" in stage ${node.stage}.`;
    const message = `${reason} ${supportedFixes.join(' ')}`;
    throwDiagnosticProblems('Data-flow layout validation failed', [message], {
      diagnostics: [{
        code: limited ? 'dataflow/stage-row-search-limit' : 'dataflow/stage-capacity',
        message,
        subject: { diagramType: 'dataflow', path: `/nodes/${index}`, nodeId: node.id },
        evidence: {
          stage: node.stage,
          occupiedRows,
          x, width, height,
          areaTop,
          ...(Number.isFinite(areaBottom) ? { areaBottom } : {}),
          minimumVerticalGap: nodeGap,
          candidateRows: candidates[index].map(box => ({
            row: box.row, y: box.y, bottom: box.y + box.height,
            occupiedBy: others.filter(other => sameSlot(box, other)).map(other => other.id),
            overlaps: others.filter(other => rectsOverlap(box, other, nodeGap)).map(other => other.id),
          })),
          ...(limited ? { searchStates: states } : {}),
        },
        supportedFixes,
      }],
    });
  }

  const baseline = nodes.map((node, i) => node.row === undefined ? { ...node, row: placed.get(i).row } : node);
  // Keep the same bounded scene size as the finished-route search.
  if (!canReorder || flows.length > 48) return { baseline };

  const rowOf = i => placed.get(i).row;
  const indexOf = new Map(nodes.map((node, i) => [node.id, i]));
  const boundaries = new Map();
  const neighbors = nodes.map(() => []);
  for (const flow of flows) {
    const from = indexOf.get(flow.from), to = indexOf.get(flow.to);
    const delta = nodes[to]?.stage - nodes[from]?.stage;
    if (Math.abs(delta) !== 1) continue;
    const [left, right] = delta > 0 ? [from, to] : [to, from];
    const boundary = nodes[left].stage;
    if (!boundaries.has(boundary)) boundaries.set(boundary, []);
    boundaries.get(boundary).push([left, right]);
    neighbors[left].push(right);
    neighbors[right].push(left);
  }
  function inversions() {
    let count = 0;
    for (const edges of boundaries.values()) {
      for (let i = 0; i < edges.length; i++) {
        const [a, b] = edges[i];
        for (let j = 0; j < i; j++) {
          const [c, d] = edges[j];
          if ((rowOf(a) - rowOf(c)) * (rowOf(b) - rowOf(d)) < 0) count++;
        }
      }
    }
    return count;
  }

  let best = inversions();
  const initial = best;
  const stageOrder = [...stages.keys()].sort((a, b) => a - b);
  for (const direction of [1, -1]) {
    // Start with the receiving layer so ties keep the input stage's order.
    for (const stage of (direction > 0 ? stageOrder : [...stageOrder].reverse()).slice(1)) {
      if (!best) break;
      const movable = stages.get(stage).filter(i => candidates[i] && neighbors[i].length);
      if (movable.length < 2) continue;
      let order = movable.sort((a, b) => rowOf(a) - rowOf(b));
      function tryOrder(proposed) {
        const previous = order.map(i => placed.get(i));
        order.forEach(i => placed.delete(i));
        let improved;
        function search(depth, firstRow) {
          if (depth === proposed.length) {
            const score = inversions();
            if (score < best) {
              best = score;
              improved = proposed.map(i => placed.get(i));
            }
            return;
          }
          const i = proposed[depth];
          const preferred = previous[depth].row;
          // Keep the current slots on a tie, but allow any ascending assignment.
          const boxes = candidates[i];
          for (const box of [boxes[preferred], ...boxes.filter(box => box.row !== preferred)]) {
            if (!best) break;
            if (box.row < firstRow || box.row > rowTops.length - (proposed.length - depth)
              || !canPlace(box, placed.values())) continue;
            placed.set(i, box);
            search(depth + 1, box.row + 1);
            placed.delete(i);
          }
        }
        search(0, 0);
        if (improved) order = proposed;
        order.forEach((i, depth) => placed.set(i, (improved ?? previous)[depth]));
        return Boolean(improved);
      }
      const center = id => {
        const peers = neighbors[id].filter(i => nodes[i].stage === stage - direction);
        return peers.length ? peers.reduce((sum, i) => sum + rowOf(i), 0) / peers.length : rowOf(id);
      };
      tryOrder([...order].sort((a, b) => center(a) - center(b)));
      for (let pass = 0; pass < order.length && best; pass++) {
        let changed = false;
        for (let i = 1; i < order.length; i++) {
          const proposed = [...order];
          [proposed[i - 1], proposed[i]] = [order[i], order[i - 1]];
          if (tryOrder(proposed)) changed = true;
        }
        if (!changed) break;
      }
    }
  }
  return { baseline, ordered: best < initial
    ? baseline.map((node, i) => rowOf(i) === node.row ? node : { ...node, row: rowOf(i) }) : undefined };
}
