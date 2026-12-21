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

// A three-way vertical fork or a shortcut over a two-step chain needs
// a bypass. Seed independent cards before the fork, then sources before
// sinks, so declaration order cannot choose the main path's direct port.
function verticalForkOrder(nodes, flows) {
  const rank = nodes.map(({ id, stage }) => ({ id, stage, main: false, incoming: new Set(), outgoing: new Set() }));
  const links = new Map(rank.map(node => [node.id, node]));
  const main = [];
  for (const flow of flows) {
    const a = links.get(flow.from), b = links.get(flow.to);
    if (!a || !b) continue;
    if (flow.variant === 'emphasis') {
      a.main = b.main = true;
      if (a.stage === b.stage) main.push([a, b]);
    }
    if (a.stage !== b.stage) continue;
    a.outgoing.add(b);
    b.incoming.add(a);
  }
  if (!main.some(([a, b]) => a.outgoing.size > 2 || b.incoming.size > 2
    || [...b.outgoing].some(end => a.outgoing.has(end)))) return;
  return (i, j) => {
    const a = rank[i], b = rank[j];
    return a.incoming.size - b.incoming.size || a.outgoing.size - b.outgoing.size
      || Number(b.main) - Number(a.main) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
}

export function assignStageRows(nodes, flows, { canReorder, measureNode, areaTop, areaBottom, verifyPlacement, compareStages }) {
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

  // Keep capacity diagnostics in the authored order. Only reorder
  // interchangeable slots on an entirely automatic grid.
  if (compareStages && canReorder && flows.length <= 48
    && nodes.every(n => n.row === undefined && n.yOffset === undefined && n.height === undefined)
    && flows.every(f => f.fromSide === undefined && f.toSide === undefined)) {
    const byFork = verticalForkOrder(nodes, flows);
    if (byFork) for (const group of stages.values()) {
      group.sort(byFork).forEach((i, row) => placed.set(i, candidates[i][row]));
    }
  }

  const baseline = nodes.map((node, i) => node.row === undefined ? { ...node, row: placed.get(i).row } : node);
  // Keep the same bounded scene size as the finished-route search.
  if (!canReorder || !flows.length || flows.length > 48) return { baseline };

  const local = () => orderNeighbours(nodes, flows, baseline, stages, candidates, placed, canPlace);
  if (!compareStages) return local();
  const order = distribute => orderStages(nodes, flows, baseline, stages, candidates, new Map(placed), canPlace, distribute);
  const primary = order(false) ?? {};
  const { rows: ordered, unshifted } = primary;
  if (!ordered) {
    const fallback = local();
    return unshifted ? { ...fallback, unshifted } : fallback;
  }
  // On a crowded grid, neighbouring columns can have a better local
  // solution. Defer that search until the finished global routes need it.
  const alternative = () => {
    const rows = local().ordered;
    return rows?.some((node, i) => node.row !== ordered[i].row) ? rows : undefined;
  };
  let spread;
  return { baseline, ordered, unshifted, alternative, distribute: () => (spread ??= order(true)?.rows) };
}

function orderNeighbours(nodes, flows, baseline, stages, candidates, placed, canPlace) {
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

function orderStages(nodes, flows, baseline, stages, candidates, placed, canPlace, distribute) {
  // Keep the best prefix ending at each possible assignment of a stage.
  // Five rows bound this to 5! states per stage. Adjacent stages are solved
  // jointly; a longer flow is scored against the actual prefix it traverses.
  const indices = new Map(nodes.map((node, i) => [node.id, i]));
  const linked = new Set();
  const edges = [];
  for (const flow of flows) {
    const from = indices.get(flow.from), to = indices.get(flow.to);
    if (from === undefined || to === undefined || from === to) continue;
    const [a, b] = nodes[from].stage <= nodes[to].stage ? [from, to] : [to, from];
    const left = nodes[a].stage, right = nodes[b].stage;
    linked.add(a);
    linked.add(b);
    const up = flow.fromSide === 'top' || flow.toSide === 'bottom';
    const down = flow.fromSide === 'bottom' || flow.toSide === 'top';
    edges.push({ a, b, left, right, main: flow.variant === 'emphasis', direction: up === down ? 0 : up ? -1 : 1 });
  }
  const pitch = rowTops[1] - rowTops[0];
  // Use the router's pixel costs. An order inversion is especially costly
  // here: fixing it later may require leaving and re-entering the gap.
  const bend = 48, crossing = 160;
  const inversion = 3 * crossing;
  const original = baseline.map(node => node.row);
  let prefixes = [{ rows: original, cost: 0, order: 0 }];
  for (const stage of [...stages.keys()].sort((a, b) => a - b)) {
    const group = stages.get(stage);
    const movable = group.filter(i => candidates[i] && linked.has(i));
    // Account for a stage-skipping flow as it passes each intermediate
    // column, instead of discovering at the target that its lane is blocked.
    const vertical = edges.filter(edge => edge.left === stage && edge.right === stage);
    const tracks = edges.filter(edge => edge.left < stage && edge.right >= stage)
      .map(({ a, b, right }) => ({ a, b, skip: right !== stage }));
    // Only the congestion retry spends spare rows to separate parallel
    // approaches. Reserve both sides of a long incoming trunk when it
    // splits into three or more destinations in this stage.
    const crowded = distribute && tracks.length > group.length;
    const fans = new Map();
    if (distribute) {
      for (const { a, b, skip } of tracks) {
        if (skip || nodes[b].stage - nodes[a].stage < 2) continue;
        if (!fans.has(a)) fans.set(a, new Set());
        fans.get(a).add(b);
      }
    }
    const branches = [...fans].filter(([, ends]) => ends.size >= 3).map(([a, ends]) => [a, [...ends]]);

    // Evaluate cheap prefixes first. Keep their original enumeration
    // order as the tiebreaker so pruning cannot change the chosen rows.
    prefixes.sort((a, b) => a.cost - b.cost);
    const current = original.slice();
    function stageCost() {
      let score = 0;
      if (crowded) {
        const occupied = group.map(i => current[i]);
        const span = Math.max(...occupied) - Math.min(...occupied);
        score += crossing * (rowTops.length - 1 - span);
      }
      for (const { a, b, direction, main } of vertical) {
        const span = Math.abs(current[a] - current[b]);
        score += span * pitch;
        if (!direction && current[a] > current[b]) score += bend;
        for (const i of group) {
          // Prefer to spend an unavoidable detour on a secondary branch.
          if ((current[i] - current[a]) * (current[i] - current[b]) < 0) score += inversion + (main ? bend : 0);
        }
      }
      return score;
    }

    const hasSkips = tracks.some(track => track.skip);
    function skipCost(row) {
      let score = 0;
      if (group.some(i => current[i] === row)) score += 4 * bend + 2 * crossing;
      if (vertical.some(({ a, b }) => (current[a] - row) * (current[b] - row) < 0)) score += 2 * crossing;
      return score;
    }

    function approachCost({ rows, cost }, skipCosts, best) {
      let score = cost;
      for (const [a, ends] of branches) {
        if (ends.every(i => current[i] >= rows[a]) || ends.every(i => current[i] <= rows[a])) score += 2 * crossing;
      }
      for (let i = 0; i < tracks.length; i++) {
        if (score > best) break;
        const { a, b, skip } = tracks[i];
        const target = skip ? rows[a] : current[b];
        if (skip) {
          score += skipCosts[target];
        } else if (rows[a] !== target) {
          score += Math.abs(rows[a] - target) * pitch + 2 * bend;
        }
        for (let j = 0; j < i; j++) {
          const prior = tracks[j];
          // A flow skipping this stage still uses its source row as a
          // placeholder. On the congestion retry it can turn before the
          // stage. Charge for blocked lanes above, but defer crossings
          // with that placeholder to the finished routes.
          if (distribute && (skip || prior.skip)) continue;
          const previous = prior.skip ? rows[prior.a] : current[prior.b];
          if ((rows[a] - rows[prior.a]) * (target - previous) < 0) score += inversion;
        }
      }
      return score;
    }

    const next = [];
    for (const i of movable) placed.delete(i);
    function search(depth) {
      if (depth === movable.length) {
        // A vertical attachment can determine which end must be above
        // the other. Do not spend this stage's best prefix on a reversed pair.
        if (vertical.some(({ a, b, direction }) => direction
          && Math.sign(placed.get(b).row - placed.get(a).row) !== direction)) return;
        // Each arrangement pays its own vertical and movement penalties
        // once, regardless of which preceding column wins.
        let movement = 0;
        for (const i of movable) {
          current[i] = placed.get(i).row;
          movement += Math.abs(current[i] - original[i]);
        }
        const skipCosts = hasSkips ? rowTops.map((_, row) => skipCost(row)) : null;
        let best = Infinity, winner;
        for (const prefix of prefixes) {
          // All remaining penalties are nonnegative.
          if (prefix.cost > best) break;
          const score = approachCost(prefix, skipCosts, best);
          if (score < best || (score === best && prefix.order < winner.order)) {
            best = score;
            winner = prefix;
          }
        }
        const rows = winner.rows.slice();
        for (const i of movable) rows[i] = current[i];
        next.push({ rows, cost: best + stageCost() + movement, order: next.length });
        return;
      }
      const i = movable[depth];
      for (const box of candidates[i]) {
        if (!canPlace(box, placed.values())) continue;
        placed.set(i, box);
        search(depth + 1);
        placed.delete(i);
      }
    }
    search(0);
    for (const i of movable) placed.set(i, candidates[i][original[i]]);
    if (!next.length) return;
    prefixes = next;
  }
  const { rows } = prefixes.reduce((a, b) => a.cost <= b.cost ? a : b);
  // A terminal vertical link can point either way. Prefer a spare slot
  // above its parent over adding a row solely for the last leaf.
  const bottom = Math.max(...rows);
  const tip = rows.indexOf(bottom);
  if (bottom > Math.max(...original) && candidates[tip] && rows.lastIndexOf(bottom) === tip) {
    const links = edges.filter(({ a, b }) => a === tip || b === tip);
    const link = links[0];
    if (links.length === 1 && !link.direction && link.left === link.right && link.b === tip
      && rows[link.a] === bottom - 1 && bottom >= 2
      && stages.get(link.right).every(i => rows[i] !== bottom - 2)) rows[tip] = bottom - 2;
  }
  const materialize = candidate => {
    if (candidate.every((row, i) => row === original[i])) return undefined;
    // Two unusually wide automatic boxes can reach across a stage boundary.
    const verified = [];
    for (const [i, row] of candidate.entries()) {
      const box = candidates[i]?.[row] ?? placed.get(i);
      if (!canPlace(box, verified)) return undefined;
      verified.push(box);
    }
    return baseline.map((node, i) => candidate[i] === node.row ? node : { ...node, row: candidate[i] });
  };
  // Prefix scoring can leave the entire grid below unused rows. Translate
  // all stages together so internal gaps for through routes stay intact,
  // keeping the unshifted layout as a fallback when wrapped headings need room.
  const first = Math.min(...rows);
  if (first > 0 && nodes.every(node => node.row === undefined && node.yOffset === undefined)) {
    const unshifted = materialize(rows);
    for (let i = 0; i < rows.length; i++) rows[i] -= first;
    return { rows: materialize(rows), unshifted };
  }
  return { rows: materialize(rows) };
}
