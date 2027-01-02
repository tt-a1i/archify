import { throwDiagnosticError } from '../shared/diagnostics.mjs';
import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { hasAuthoredRouteAssertions } from './workflow-pins.mjs';
import { preservesWorkflowAbsoluteGeometry } from './workflow-migration-geometry.mjs';
import { compareWorkflowEdges, effectiveCaption, measureAutomaticCards, stableCompare, workflowLabelWidth } from './workflow-layout.mjs';

export { effectiveCaption };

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

// The spine gets first choice of columns. Its last visit to a lane must
// not push an earlier exit past every free slot beside its parent.
function branchColumn(used, target, { returnsToLane, allowEarlier, exitColumn }) {
  // A branch can descend directly before a shared continuation.
  if (exitColumn !== undefined && !used.has(exitColumn)) return exitColumn;
  // Offset a branch going back to the previous lane so it does not
  // reverse along the incoming handoff.
  let distance = returnsToLane ? 1 : 0;
  while (used.has(target + distance)) {
    // Only a terminal can move left without reversing its continuation.
    if (allowEarlier && distance <= target && !used.has(target - distance)) return target - distance;
    distance++;
  }
  return target + distance;
}

// Only exchange terminal slots. A recovery with successors has already
// contributed to their columns. The closest parent gets the direct drop
// even if its edge appeared last or its sibling was placed first.
function alignTerminalDrops(exceptionExits, branchParents, outgoing, byId, laneIndex, columns) {
  const slots = new Map();
  for (const id of exceptionExits) {
    if (outgoing.get(id).length) continue;
    const parent = branchParents.get(id);
    const lane = laneIndex.get(byId.get(id).lane);
    const col = columns.get(parent.id);
    const key = `${lane}:${col}`;
    const slot = slots.get(key) ?? { col, distance: Infinity };
    const distance = Math.abs(lane - laneIndex.get(parent.lane));
    if (columns.get(id) === col) slot.direct = id;
    if (distance < slot.distance || (distance === slot.distance && slot.direct === id)) {
      slot.distance = distance;
      slot.closest = id;
    }
    slots.set(key, slot);
  }
  for (const { direct, closest, col } of slots.values()) {
    if (!direct || direct === closest) continue;
    columns.set(direct, columns.get(closest));
    columns.set(closest, col);
  }
}

// The last step of a run of failures can drop into the top of the
// recovery. Reserve the side ports for earlier steps in path order.
function sharedRecovery(id, parents, incoming, branchParents, stepIndex, rowOf) {
  const row = rowOf(parents[0]);
  if (row >= rowOf(id) || !parents.every(p => stepIndex.has(p) && rowOf(p) === row)
      || new Set(parents).size !== parents.length) return;
  const sources = [...parents].sort((a, b) => stepIndex.get(a) - stepIndex.get(b));
  const last = sources.at(-1);
  const branches = incoming.get(last).filter(p => {
    const fork = branchParents.get(p)?.id;
    return rowOf(p) > row && rowOf(p) < rowOf(id) && rowOf(fork) === row && stepIndex.get(fork) < stepIndex.get(last);
  });
  // A branch that starts before an intervening drop cannot pass it
  // on the way back to the final step.
  const forkStep = p => stepIndex.get(branchParents.get(p).id);
  branches.sort((a, b) => forkStep(a) - forkStep(b) || stableCompare(a, b));
  const outer = branches.find(p => forkStep(p) < stepIndex.get(sources.at(-2)));
  // In a same-lane diamond the alternative must precede the last
  // failing step, leaving the column below that step open for its drop.
  const local = incoming.get(last).filter(p => rowOf(p) === row && branchParents.has(p)
    && rowOf(branchParents.get(p).id) === row && forkStep(p) === stepIndex.get(last) - 1);
  if (local.length === 1) return { sources, branches, outer, local: local[0] };
  if (sources.length >= 3 || outer) return { sources, branches, outer };
}

// Index only visits separated by a trip through another lane.
function laneRevisits(mainPath, rowOf) {
  const previous = new Map(), visits = new Map();
  for (const [i, id] of mainPath.entries()) {
    const row = rowOf(id), prior = previous.get(row);
    if (prior && prior !== mainPath[i - 1]) visits.set(prior, id);
    previous.set(row, id);
  }
  return visits;
}

// A retry back to an earlier stage, or a failure rising to a shared
// terminal, can enclose a local skip in the first row. Only reserve an
// unambiguous pair so the choice of tracks never depends on ID order.
function nestedTopReturn(mainPath, edges, branchParents, incoming, outgoing, stepIndex, rowOf) {
  const skips = [...branchParents].filter(([id, fork]) => rowOf(id) === 0 && rowOf(fork.id) === 0
    && rowOf(mainPath[stepIndex.get(fork.id) + 1]) === 0
    && outgoing.get(id).every(edge => edge.role === 'return'));
  if (skips.length !== 1) return;
  const [[side, fork]] = skips;
  const earlier = id => rowOf(id) > 0 && stepIndex.get(id) < stepIndex.get(fork.id);
  const returns = edges.filter(({ from, to, role }) => (
    (role === 'return' && from === side && earlier(to))
    || (role === 'error' && earlier(from) && rowOf(to) === 0 && !stepIndex.has(to)
      && incoming.get(to).length > 1 && !outgoing.get(to).length)
  ));
  if (returns.length !== 1) return;
  const [{ from, to }] = returns;
  // Keep a shaft beside both main-path handoffs, even on packed ranks.
  const lower = from === side ? to : from;
  const turns = new Map([lower, fork.id].map(id => [id, mainPath[stepIndex.get(id) - 1]]));
  return { from, to, entry: fork.id, side, turns };
}

// Order off-path nodes topologically so multi-step side branches always rank
// after their predecessors, breaking ties among ready nodes by earliest spine
// fork and canonical edge/node order so declaration order cannot shift columns.
function orderBranchNodes(seeded, nodes, edges, incoming, outgoing, byId, lanes, laneIndex, stepIndex,
  reverseReadyTies = false) {
  const placed = new Set(seeded);
  const remaining = [];
  for (const node of nodes) if (!placed.has(node.id)) remaining.push(node.id);
  if (remaining.length < 2) return remaining;

  const spineSize = stepIndex.size;
  const priority = new Map();
  const consider = (id, edge) => {
    const rank = stepIndex.get(edge.from) ?? spineSize;
    const prev = priority.get(id);
    if (!prev || rank < prev.rank || (rank === prev.rank && compareWorkflowEdges(edge, prev.edge) < 0)) {
      priority.set(id, { rank, edge });
    }
  };
  const hasIncoming = new Set();
  for (const edge of edges) {
    if (edge.role === 'return' || placed.has(edge.to)) continue;
    hasIncoming.add(edge.to);
    consider(edge.to, edge);
  }
  for (const edge of edges) {
    if (edge.role === 'return' || placed.has(edge.from) || hasIncoming.has(edge.from)) continue;
    consider(edge.from, edge);
  }
  const compareReady = (a, b) => {
    const pa = priority.get(a), pb = priority.get(b);
    const ra = pa ? pa.rank : spineSize + 1;
    const rb = pb ? pb.rank : spineSize + 1;
    const tie = (pa && pb ? compareWorkflowEdges(pa.edge, pb.edge) : 0)
      || stableCompare(a, b);
    return ra - rb || (reverseReadyTies ? -tie : tie);
  };

  const remainingSet = new Set(remaining);
  const forkRank = new Map(remaining.map(id => [id, priority.get(id)?.rank ?? spineSize]));
  let relaxed = true;
  while (relaxed) {
    relaxed = false;
    for (const id of remaining) {
      for (const parent of incoming.get(id) ?? []) {
        if (!remainingSet.has(parent)) continue;
        const nextRank = forkRank.get(parent);
        if (nextRank < forkRank.get(id)) {
          forkRank.set(id, nextRank);
          relaxed = true;
        }
      }
    }
  }
  const parentsById = new Map(remaining.map(id => [id, new Set()]));
  const successors = new Map(remaining.map(id => [id, []]));
  for (const id of remaining) {
    const directRank = priority.get(id)?.rank ?? spineSize;
    const directExceptionTerminal = directRank < spineSize
      && lanes[laneIndex.get(byId.get(id).lane)]?.variant === 'exception'
      && !outgoing.get(id).length;
    for (const parent of incoming.get(id) ?? []) {
      if (parent === id || !remainingSet.has(parent) || parentsById.get(id).has(parent)) continue;
      // A directly anchored terminal exception recovery keeps its earlier drop
      // column instead of waiting behind a later fork merging back into it.
      if (directExceptionTerminal && forkRank.get(parent) > directRank) continue;
      parentsById.get(id).add(parent);
      successors.get(parent).push(id);
    }
  }

  const pending = new Map();
  const ready = [];
  for (const id of [...remaining].sort(compareReady)) {
    const count = parentsById.get(id).size;
    if (count) pending.set(id, count);
    else ready.push(id);
  }

  const ordered = [];
  while (ordered.length < remaining.length) {
    if (!ready.length) {
      const id = sourceSccStart(pending, parentsById, successors);
      pending.delete(id);
      ready.push(id);
    }
    ready.sort(compareReady);
    const id = ready.shift();
    ordered.push(id);
    for (const next of successors.get(id)) {
      if (!pending.has(next)) continue;
      const count = pending.get(next) - 1;
      if (count) pending.set(next, count);
      else {
        pending.delete(next);
        ready.push(next);
      }
    }
  }
  return ordered;
}

export function rankWorkflow({ nodes, edges, lanes = [], phases = [], mainPath = [] },
  alignHandoffs = false, alignExceptions = true, joinProbe, reverseReadyTies = false) {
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
  // Index once so a long spine with many side branches and phases
  // does not rescan the whole graph for each new rank.
  const spine = new Map(mainPath.map((id, i) => [id, byId.get(mainPath[i - 1])]));
  const stepIndex = new Map(mainPath.map((id, i) => [id, i]));
  const finish = mainPath.at(-1);
  const incoming = new Map(nodes.map(node => [node.id, []]));
  const outgoing = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    outgoing.get(edge.from)?.push(edge);
    if (edge.role !== 'return') incoming.get(edge.to)?.push(edge.from);
  }
  const laneIndex = new Map(lanes.map((lane, i) => [lane.id, i]));
  const branchParents = new Map();
  const localForks = new Set();
  const branchLanes = new Map();
  const splitHandoffs = new Set();
  const exceptionExits = new Set();
  const joinRanks = new Map();
  const beforeStep = new Map();
  let nextInLane;
  let alignColumns = alignHandoffs;
  if (spine.size && !phases.length) {
    // When several branches end at the same recovery in their own
    // lane, only the recovery needs a new column after the last branch.
    const recoveries = new Set();
    for (const [id, parents] of incoming) {
      if (parents.length > 1 && !outgoing.get(id).length
          && parents.every(parent => byId.get(parent)?.lane === byId.get(id).lane)) recoveries.add(id);
    }
    for (const [id, parents] of incoming) {
      if (spine.has(id) || parents.length !== 1) continue;
      const parent = byId.get(parents[0]);
      if (!parent) continue;
      const { lane } = byId.get(id);
      const next = outgoing.get(id);
      if (alignExceptions && laneIndex.has(parent.lane) && parent.lane !== lane && lanes[laneIndex.get(lane)]?.variant === 'exception'
          && (!next.length || (next.length === 1 && next[0].role !== 'return' && recoveries.has(next[0].to)))) {
        exceptionExits.add(id);
      } else if (!spine.has(parent.id)) continue;
      branchParents.set(id, parent);
      if (parent.lane === lane) localForks.add(parent.id);
      if (!branchLanes.has(lane)) branchLanes.set(lane, new Set());
    }
    const dropsFrom = id => outgoing.get(id).filter(({ to }) => exceptionExits.has(to));
    const rowOf = id => laneIndex.get(byId.get(id)?.lane);
    // Only reserve a shared output when the two branches identify it
    // unambiguously, regardless of the order of their edges.
    function sharedOutput(branch, other, row, allowContinuation = false) {
      const matches = outgoing.get(branch).filter(({ to, role }) => role !== 'return' && !spine.has(to)
        && rowOf(to) === row && (allowContinuation || !outgoing.get(to).length)
        && incoming.get(to).length === 2 && incoming.get(to).includes(other));
      if (matches.length === 1) return matches[0].to;
    }
    // Keep the shared output in its branch's column and the continuation
    // beyond both of them. Nearer exits can still claim earlier columns.
    function insertSharedBranch(fork, branch, output, join, earlier = []) {
      beforeStep.set(join, [...earlier, branch, output]);
      joinRanks.set(branch, { anchor: fork, offset: 1 });
      joinRanks.set(output, { anchor: branch, offset: 0 });
      joinRanks.set(join, { anchor: branch, offset: 1, minimum: true });
    }
    let bottomBypass;
    if (joinProbe) {
      const candidates = [...incoming.keys()].filter(id => !spine.has(id)
        && (recoveries.has(id) || lanes[rowOf(id)]?.variant === 'exception')).sort(stableCompare);
      for (const id of candidates) {
        const parents = incoming.get(id);
        if (parents.length < 2 || recoveries.has(id)) continue;
        const fan = sharedRecovery(id, parents, incoming, branchParents, stepIndex, rowOf);
        if (!fan) continue;
        (joinProbe.sharedDrops ??= new Map()).set(id, fan);
        alignColumns = true;
        if (fan.local) {
          beforeStep.set(fan.sources.at(-1), [fan.local]);
          joinRanks.set(fan.local, { anchor: branchParents.get(fan.local).id, offset: 0 });
        }
        if (fan.outer && !beforeStep.has(mainPath[0])) {
          const fork = branchParents.get(fan.outer).id;
          const join = fan.sources.at(-1);
          if (!fan.local && fan.branches.length === 1 && rowOf(fan.outer) === rowOf(fork) + 1
              && stepIndex.get(join) === stepIndex.get(fork) + 2) {
            // One failing step inside a diamond needs a way out. Stagger
            // the two workers in its column and pass on opposite sides
            // of them, leaving both downward exits open.
            const worker = fan.sources.at(-2);
            joinRanks.set(fan.outer, { anchor: worker, offset: 0 });
            const tracks = joinProbe.branchTracks ??= new Map();
            tracks.set(fork, { to: fan.outer, above: worker });
            tracks.set(worker, { to: join, below: fan.outer });
            continue;
          }
          // A longer run needs an open column before the first step.
          beforeStep.set(mainPath[0], [fan.outer]);
          // If an earlier step can fail, the branch's input must also
          // pass above that drop, inside the longer return.
          const entry = stepIndex.get(fork) > stepIndex.get(fan.sources[0]) ? fork : undefined;
          joinProbe.rising = { from: fan.outer, to: join, entry };
        }
      }

      // Place sibling recoveries before their join so a return cannot
      // cut across the next sibling's only downward approach. A shared
      // exit needs to follow the last of its inputs, not the first.
      if (recoveries.size || alignHandoffs) nextInLane = laneRevisits(mainPath, rowOf);
      const returningExits = new Map();
      const lastLane = lanes.at(-1);
      const anchors = new Map();
      function reserveDrop(id, anchor) {
        joinRanks.set(id, { anchor, offset: 0 });
        (joinProbe.drops ??= new Set()).add(id);
      }
      let shortcut;
      for (const id of candidates) {
        const parents = incoming.get(id);
        if (!parents.length || !parents.every(p => spine.has(p))) continue;
        const anchor = parents.reduce((a, b) => stepIndex.get(a) > stepIndex.get(b) ? a : b);
        if (recoveries.has(id)) {
          // Keep a local terminal beside its last parent. A later visit
          // to this lane needs a clear column to turn back up.
          const next = nextInLane.get(anchor);
          if (next) {
            if (!beforeStep.has(next)) beforeStep.set(next, []);
            beforeStep.get(next).push(id);
            joinRanks.set(id, { anchor, offset: 1 });
            alignColumns = true;
          }
          continue;
        }
        if (lastLane?.variant !== 'exception' || byId.get(id).lane !== lastLane.id) continue;
        const links = outgoing.get(id);
        // Two paths rising into a join can seal off its shared failure.
        // Give the join a column beyond the first arrival and reserve
        // both approaches before routing the failure beside them.
        const arrivals = incoming.get(anchor);
        if (alignHandoffs && !links.length && parents.length > 1 && arrivals.length > 1
            && arrivals.every(source => rowOf(source) > rowOf(anchor))) {
          splitHandoffs.add(anchor);
          reserveDrop(id, anchor);
          (joinProbe.siblingReturns ??= new Map()).set(anchor, arrivals);
        }
        // Reserve the single bottom track for the last qualifying shortcut
        // on the main path, independent of the rejection IDs.
        if (!links.length && parents.length === 2) {
          const index = stepIndex.get(anchor);
          if (shortcut && index <= stepIndex.get(shortcut.anchor)) continue;
          const fork = spine.get(anchor);
          const next = mainPath[index + 1];
          if (fork && parents.includes(fork.id) && rowOf(anchor) < rowOf(fork.id)
              && rowOf(fork.id) < rowOf(next) && rowOf(next) < rowOf(id) && incoming.get(next).includes(fork.id)) {
            shortcut = { id, anchor, from: fork.id, to: next };
          }
        }
        if (links.length !== 1) continue;
        const join = links[0].to;
        const entry = spine.get(join);
        if (!entry || join === anchor) continue;
        if (stepIndex.get(join) < stepIndex.get(anchor)) {
          // Leave the entry's terminal directly below it. A retry from
          // the last lane can then rise into the next card's bottom.
          if (alignHandoffs && rowOf(entry.id) < rowOf(join) && rowOf(join) < rowOf(id) && dropsFrom(entry.id).length) {
            splitHandoffs.add(join);
            joinProbe.used = true;
          }
          continue;
        }
        if (links[0].role === 'return') continue;
        anchors.set(id, anchor);
        if (!returningExits.has(join)) returningExits.set(join, []);
        returningExits.get(join).push(id);
      }
      if (shortcut) {
        // Keep the shared rejection under the higher step with a free
        // column on either side for the two legs of the shortcut.
        const { id, anchor, from, to } = shortcut;
        alignColumns = true;
        for (const step of [from, anchor, to]) splitHandoffs.add(step);
        reserveDrop(id, anchor);
        bottomBypass = { from, to };
      }
      for (const [join, exits] of returningExits) {
        // Even one earlier recovery needs a separate track when its
        // return spans the shortcut and the shared terminal.
        const enclosing = bottomBypass && !bottomBypass.outerJoin && stepIndex.get(join) > stepIndex.get(bottomBypass.to)
          && exits.every(id => stepIndex.get(anchors.get(id)) < stepIndex.get(bottomBypass.from));
        if (!enclosing && exits.length === 1) {
          // A continuation descending between the fork and the rejoin
          // would occupy the recovery's shaft. Move the continuation over.
          const [exit] = exits;
          const anchor = anchors.get(exit);
          const continuation = mainPath[stepIndex.get(anchor) + 1];
          if (alignHandoffs && incoming.get(exit).length === 1 && continuation !== join
              && rowOf(anchor) < rowOf(continuation) && rowOf(continuation) < rowOf(exit)) {
            splitHandoffs.add(continuation);
            reserveDrop(exit, anchor);
            bottomBypass ??= { from: exit, to: join };
          }
          continue;
        }
        const shared = exits.some(id => incoming.get(id).length > 1);
        // A downward continuation blocks the returns from consecutive
        // forks in the join's own lane. Give it a separate rank.
        const next = mainPath[stepIndex.get(join) + 1];
        const descending = rowOf(next) > rowOf(join);
        if (enclosing) bottomBypass.outerJoin = join;
        else if (!shared) {
          const forks = exits.map(id => anchors.get(id));
          const entry = spine.get(join).id;
          if (rowOf(entry) > rowOf(join)) {
            // An upward join can take a pair of sibling returns above
            // the last row. Keep the existing ranks for the main path.
            if (forks.length === 2 && forks[0] === forks[1]) {
              (joinProbe.siblingReturns ??= new Map()).set(join, exits);
              joinProbe.used = true;
            }
            continue;
          }
          const local = descending && forks.every(id => rowOf(id) === rowOf(join));
          // When the last fork descends into the join, placing the join
          // under that fork would cut off its own recovery.
          const beforeDescent = rowOf(entry) < rowOf(join) && forks.includes(entry)
            && forks.every(id => rowOf(id) === rowOf(entry));
          if (!local && !beforeDescent && new Set(forks).size === exits.length) continue;
        }
        // Give the first canonical return the innermost turn on ties.
        exits.sort((a, b) => stepIndex.get(anchors.get(a)) - stepIndex.get(anchors.get(b))
          || compareWorkflowEdges(outgoing.get(b)[0], outgoing.get(a)[0]));
        for (const id of exits) {
          const anchor = anchors.get(id);
          if (!shared) splitHandoffs.add(anchor);
          reserveDrop(id, anchor);
        }
        // Keep both a downward continuation and any terminal drop off
        // the join's return ports.
        if (descending) splitHandoffs.add(next);
        for (const { to } of dropsFrom(join)) {
          if (!outgoing.get(to).length && !joinRanks.has(to)) joinRanks.set(to, { anchor: join, offset: 1 });
        }
        beforeStep.set(join, [...(beforeStep.get(join) ?? []), ...exits]);
        (joinProbe.recoveryJoins ??= new Map()).set(join, exits);
      }

      // Give local branches feeding the last lane priority over unrelated
      // terminals. Keep the descent to each worker clear of earlier exits.
      function reserveWorkerInputs(workers) {
        const sides = new Set();
        for (const worker of workers) {
          if (spine.has(worker) || incoming.get(worker).length !== 1) continue;
          const [side] = incoming.get(worker);
          if (branchParents.get(side)?.lane === byId.get(side).lane && rowOf(side) < rowOf(worker)
              && !joinRanks.has(side)) sides.add(side);
        }
        if (!sides.size) return;
        alignColumns = true;
        const reserved = beforeStep.get(finish) ?? [];
        beforeStep.set(finish, reserved.concat([...sides].sort(stableCompare)));
        for (const side of sides) {
          for (const { to, role } of outgoing.get(side)) {
            if (role !== 'return' && rowOf(side) < rowOf(to) && rowOf(to) < lanes.length - 1
                && !outgoing.get(to).length && incoming.get(to).length === 1 && !joinRanks.has(to)) {
              joinRanks.set(to, { anchor: side, offset: 1 });
            }
          }
        }
      }

      function reserveFinalJoin() {
        if (!spine.get(finish) || outgoing.get(finish).length || rowOf(finish) >= lanes.length - 1) return;
        // Returns do not advance dependency ranks, but they still need
        // distinct tracks into a terminal alongside the main arrival.
        const parents = edges.filter(edge => edge.to === finish).map(edge => edge.from);
        if (parents.length < 2) return;
        const workers = parents.filter(id => rowOf(id) === lanes.length - 1 && outgoing.get(id).length === 1);
        // The main path can be one of the bottom returns. Reserve its
        // turn together with the side branches, just like recoveries.
        if (workers.length === parents.length) {
          for (const id of workers) (joinProbe.drops ??= new Set()).add(id);
          (joinProbe.recoveryJoins ??= new Map()).set(finish, workers);
          reserveWorkerInputs(workers);
          return;
        }
        // A branch descending through an intermediate lane must take
        // its column before the main path fills the bottom row. Leave
        // room for local alternatives beside each descent.
        const [worker] = workers;
        if (parents.length !== 2 || !worker || spine.has(worker) || incoming.get(worker).length !== 1) return;
        const [side] = incoming.get(worker);
        const fork = branchParents.get(side);
        if (!fork || fork.lane !== byId.get(finish).lane) return;
        const next = mainPath[stepIndex.get(fork.id) + 1];
        const descends = rowOf(fork.id) < rowOf(side) && rowOf(side) < rowOf(next) && rowOf(next) < rowOf(worker);
        if (!descends || beforeStep.has(next) || joinRanks.has(side) || joinRanks.has(worker)) return;
        // Placement keeps the first reservation. A shared recovery can
        // already need the side branch before the fork has a column.
        for (const reserved of beforeStep.values()) {
          if (reserved.includes(side) || reserved.includes(worker)) return;
        }
        const descentOffset = id => 1 + outgoing.get(id).filter(({ to, role }) => role !== 'return'
          && !spine.has(to) && rowOf(to) === rowOf(id) && incoming.get(to).length === 1).length;
        const entry = spine.get(fork.id);
        if (entry?.lane === byId.get(side).lane) {
          joinRanks.set(fork.id, { anchor: entry.id, offset: descentOffset(entry.id) });
        }
        beforeStep.set(next, [side, worker]);
        joinRanks.set(side, { anchor: fork.id, offset: 0 });
        joinRanks.set(worker, { anchor: side, offset: 0 });
        joinRanks.set(next, { anchor: fork.id, offset: descentOffset(side) });
        joinRanks.set(finish, { anchor: spine.get(finish).id, offset: 0 });
        (joinProbe.drops ??= new Set()).add(next);
        (joinProbe.handoffs ??= new Map()).set(side, [worker]);
        bottomBypass = { from: worker, to: finish };
        alignColumns = true;
      }
      reserveFinalJoin();
      if (alignHandoffs && localForks.size && !joinProbe.rising) {
        const arch = nestedTopReturn(mainPath, edges, branchParents, incoming, outgoing, stepIndex, rowOf);
        if (arch) {
          for (const id of arch.turns.keys()) splitHandoffs.add(id);
          // Leave the first free slot to the inner skip. A later forward
          // arrival can push the shared terminal farther to the right.
          if (arch.from !== arch.side) {
            joinRanks.set(arch.to, { anchor: mainPath.findLast(id => rowOf(id) === 0), offset: 2, minimum: true });
          }
          joinProbe.topBypass = arch;
          joinProbe.used = true;
        }
      }
    }
    for (const [join, step] of spine) {
      if (joinProbe?.recoveryJoins?.has(join)) continue;
      const prior = spine.get(step?.id);
      const parents = incoming.get(join) ?? [];
      // A return to the very next step resumes forward progress. Keep
      // the intermediate card under the shortcut, without treating
      // genuine retries as dependencies.
      if (joinProbe && alignHandoffs && step && localForks.has(step.id)
          && step.lane === byId.get(join)?.lane && !beforeStep.has(join)) {
        const resumes = outgoing.get(step.id).filter(({ to }) => {
          const links = outgoing.get(to);
          return branchParents.get(to) === step && byId.get(to).lane === step.lane
            && links.length === 1 && links[0].role === 'return' && links[0].to === join;
        });
        if (resumes.length === 1) {
          beforeStep.set(join, [resumes[0].to]);
          joinProbe.used = true;
        }
      }
      if (joinProbe && step && parents.length === 2) {
        const side = parents.find(id => branchParents.get(id) === step);
        const next = mainPath[stepIndex.get(join) + 1];
        const drops = side ? dropsFrom(side) : [];
        // A lower alternative returning past a failing step can enclose
        // its drop. Leave the step its column and insert the alternative
        // and its shared output just before the join.
        const lower = prior && parents.find(id => branchParents.get(id) === prior
          && lanes[rowOf(id)]?.variant === 'exception');
        if (lower && prior.lane === step.lane && rowOf(step.id) === rowOf(join)
            && rowOf(join) < rowOf(next) && rowOf(next) < rowOf(lower)
            && !beforeStep.has(join) && !joinRanks.has(join) && !joinRanks.has(lower)) {
          const output = sharedOutput(lower, join, rowOf(next));
          // Keep the narrowest caption under its fork. Longer siblings
          // have room beside it once the intervening drop is in place.
          const width = edge => {
            const label = effectiveCaption(edge);
            return label ? workflowLabelWidth(label, { ...edge, label }) : 0;
          };
          const terminals = id => dropsFrom(id).filter(e => !outgoing.get(e.to).length && rowOf(e.to) === rowOf(lower))
            .sort((a, b) => width(a) - width(b) || compareWorkflowEdges(a, b)).map(e => e.to);
          const local = terminals(step.id);
          if (output && !joinRanks.has(output) && local.length && terminals(join).length) {
            insertSharedBranch(step.id, lower, output, join, [...local, ...terminals(prior.id)]);
            splitHandoffs.add(next);
            (joinProbe.innerArrivals ??= new Map()).set(lower, join);
            alignColumns = true;
          }
        }
        // A local alternative needs its own exit column before the
        // shortcut rejoins. A late exit would displace the row below.
        const sharedExit = alignHandoffs && side && lanes.at(-1)?.variant === 'exception'
          && sharedOutput(side, step.id, lanes.length - 1);
        if ((drops.length || sharedExit) && rowOf(step.id) === rowOf(join)
            && rowOf(side) === rowOf(join) && !beforeStep.has(join)) {
          beforeStep.set(join, [side]);
          if (sharedExit) (joinProbe.drops ??= new Set()).add(sharedExit);
          for (const { to } of drops) (joinProbe.drops ??= new Set()).add(to);
        } else if (side && rowOf(step.id) < rowOf(join) && rowOf(side) === rowOf(join)
            && rowOf(next) > rowOf(join) && outgoing.get(side).length === 1 && dropsFrom(join).length && !beforeStep.has(join)) {
          // The alternative can sit below its fork. Keep the
          // continuation beside the join's own downward exit.
          beforeStep.set(join, [side]);
          joinRanks.set(side, { anchor: step.id, offset: 0 });
          splitHandoffs.add(next);
        } else if (alignHandoffs && side && prior?.lane === step.lane && rowOf(side) === rowOf(join)
            && rowOf(join) > rowOf(step.id) && outgoing.get(side).length === 1) {
          // A one-step alternative can use the preceding column and
          // continue forward into the join below the fork.
          joinRanks.set(side, { anchor: prior.id, offset: 0 });
        } else if (side && rowOf(side) < rowOf(step.id) && rowOf(step.id) < rowOf(join)
            && rowOf(join) < lanes.length - 1 && lanes.at(-1).variant === 'exception' && !beforeStep.has(join)) {
          // Keep a shared rejection directly below the upper decision,
          // before the continuation fills the lower row. The shortcut
          // passes over the decision instead of sealing off its drop.
          const exit = sharedOutput(side, step.id, lanes.length - 1);
          if (exit && !joinRanks.has(exit)) {
            alignColumns = true;
            splitHandoffs.add(step.id);
            if (next) splitHandoffs.add(next);
            insertSharedBranch(step.id, side, exit, join);
            (joinProbe.drops ??= new Set()).add(exit);
            (joinProbe.branchTracks ??= new Map()).set(step.id, { to: join, above: side });
          }
        } else if (side && rowOf(side) < rowOf(step.id) && rowOf(step.id) === rowOf(join)) {
          // The spine blocks a drop from the upper branch. Its terminal
          // needs an approach beyond the join and its rising return.
          const exits = drops.filter(({ to }) => !outgoing.get(to).length && rowOf(to) > rowOf(join));
          const descending = rowOf(next) > rowOf(join);
          const to = sharedOutput(side, step.id, lanes.length - 1, descending);
          const links = outgoing.get(to);
          const resume = links?.length === 1 && links[0].role !== 'return' ? links[0].to : undefined;
          const rejoins = descending && rowOf(resume) === rowOf(join) && stepIndex.get(resume) > stepIndex.get(join);
          if (!bottomBypass && to && rowOf(join) < lanes.length - 1 && rowOf(finish) === rowOf(side)
              && ((!links.length && rowOf(next) < rowOf(join)) || rejoins)) {
            // Two drops straddle the rising path. Keep the shared exit
            // beyond it and let the nearer fork pass below the last row.
            if (rejoins) {
              // The recovery can turn back from the far side. Keep the
              // intervening descent and its own recovery in a free column.
              alignColumns = true;
              splitHandoffs.add(step.id);
              splitHandoffs.add(resume);
              (joinProbe.drops ??= new Set()).add(side).add(resume);
            }
            const last = spine.get(finish)?.id;
            if (last === next || last === resume) joinRanks.set(finish, { anchor: last, offset: 0 });
            joinRanks.set(side, { anchor: join, offset: 0 });
            joinRanks.set(to, { anchor: finish, offset: 1, minimum: true });
            splitHandoffs.add(next);
            (joinProbe.drops ??= new Set()).add(rejoins ? to : next);
            (joinProbe.handoffs ??= new Map()).set(side, [to]);
            bottomBypass = { from: step.id, to };
          } else if (alignHandoffs && exits.length === 1) {
            joinRanks.set(exits[0].to, { anchor: join, offset: 1 });
            (joinProbe.handoffs ??= new Map()).set(side, [exits[0].to]);
          }
        }
      }
      if (!prior || laneIndex.get(prior.lane) >= laneIndex.get(step.lane)) continue;
      // Stacking all three cards seals both ends of a shortcut across
      // consecutive descents. Leave a clear approach above its target.
      if (joinProbe && alignColumns && rowOf(join) > rowOf(step.id) && parents.includes(prior.id)) {
        splitHandoffs.add(join);
        joinProbe.used = true;
        // A straight retry across the skipped lane cuts the descent.
        // Reserve the shortcut first and turn back above its entry.
        const retry = nextInLane?.get(step.id);
        if (retry && rowOf(prior.id) === 0 && !joinProbe.topBypass && !joinProbe.rising
            && outgoing.get(retry).some(e => e.role === 'return' && e.to === step.id)) {
          splitHandoffs.add(retry);
          joinProbe.topBypass = { entry: prior.id, side: join, from: retry, to: step.id,
            turns: new Map([[retry, spine.get(retry).id]]) };
        }
      }
      const destination = byId.get(join)?.lane;
      const above = laneIndex.get(destination) < laneIndex.get(step.lane);
      const siblings = parents.filter(id => !spine.has(id) && byId.get(id)?.lane === step.lane);
      const parallel = joinProbe && above && parents.length === 2 && siblings.length === 1
        && branchParents.get(siblings[0]) === prior;
      if (parallel || (alignHandoffs && above && siblings.length)) {
        // Separate the drop and return columns for parallel workers.
        // A longer branch straddles the short path before returning.
        const [side] = siblings;
        if (parallel || siblings.some(end => incoming.get(end).some(id =>
          branchParents.get(id) === prior && byId.get(id).lane === step.lane))) {
          splitHandoffs.add(step.id);
          splitHandoffs.add(join);
        }
        if (!parallel) continue;
        joinRanks.set(side, { anchor: prior.id, offset: 0 });
        (joinProbe.handoffs ??= new Map()).set(prior.id, [step.id, side]);
        // A shared failure can descend from the preceding step without
        // passing through either worker.
        const entry = spine.get(prior.id);
        if (entry?.lane !== prior.lane) continue;
        for (const { to } of outgoing.get(prior.id)) {
          const sources = incoming.get(to);
          if (sources?.length === 2 && sources.includes(entry.id) && !outgoing.get(to).length
              && lanes[rowOf(to)]?.variant === 'exception') {
            joinRanks.set(to, { anchor: entry.id, offset: 0 });
          }
        }
        continue;
      }
      if (!joinProbe || lanes[laneIndex.get(step.lane)]?.variant === 'exception') continue;
      // Put a short alternative on the approach side of a turn. Beyond
      // the join it can cut across the join's vertical handoffs. At the
      // first turn, open a slot for an exit competing with the next fork.
      const previous = spine.get(prior.id);
      const firstTurn = !previous && localForks.has(join) && !beforeStep.has(prior.id);
      if (destination === step.lane && (firstTurn || previous?.lane === prior.lane)) {
        const alternatives = outgoing.get(step.id).filter(({ to, role }) => {
          if (role === 'return' || branchParents.get(to) !== step
              || byId.get(to).lane !== step.lane || joinRanks.has(to)) return false;
          const exits = outgoing.get(to);
          return !exits.length || (!firstTurn && exits.length === 1
            && exits[0].to === join && exits[0].role !== 'return');
        });
        if (alternatives.length === 1) {
          const [{ to }] = alternatives;
          alignColumns = true;
          if (firstTurn) {
            beforeStep.set(prior.id, [to]);
            joinProbe.used = true;
          } else if (outgoing.get(to).length && !beforeStep.has(join)
              && dropsFrom(previous.id).some(edge => rowOf(edge.to) > rowOf(step.id))) {
            // The preceding column carries a through drop. Keep the
            // alternative between its fork and join, under the shortcut.
            beforeStep.set(join, [to]);
            (joinProbe.forkRows ??= new Map()).set(step.id, { side: to, join });
            joinProbe.used = true;
          } else joinRanks.set(to, { anchor: previous.id, offset: 0 });
        }
      }
      // A downward continuation followed by a right turn blocks the
      // higher exit. Reuse a free column on the approach side of the
      // descent before spending a new rank on the lower step.
      if (alignHandoffs && destination === step.lane) {
        const upper = dropsFrom(prior.id), lower = dropsFrom(step.id);
        if (upper.length && lower.length) {
          const approach = spine.get(previous?.id);
          // Two terminals can share the approach and the column directly
          // below the upper step. Leave the next column for the lower exit.
          const reuse = approach && approach.lane === previous.lane && rowOf(previous.id) < rowOf(prior.id)
            && !dropsFrom(approach.id).length && !dropsFrom(previous.id).length
            && upper.length <= 2 && upper.every(({ to }) => rowOf(to) === rowOf(upper[0].to)
              && !outgoing.get(to).length && !joinRanks.has(to));
          if (reuse) joinRanks.set(upper.sort(compareWorkflowEdges)[0].to, { anchor: approach.id, offset: 0 });
          if (!reuse || upper.length > 1) splitHandoffs.add(step.id);
          for (const { to } of [...upper, ...lower]) (joinProbe.drops ??= new Set()).add(to);
        }
      }
      if (destination === prior.lane && !siblings.length) {
        // In a diamond with an input and output above, stacking the
        // parallel workers seals one failure inside the diamond. Give
        // the side worker its own drop and return over the input card.
        const peer = parents.find(id => branchParents.get(id) === prior && byId.get(id).lane === prior.lane);
        const entry = spine.get(prior.id);
        const next = outgoing.get(join).find(({ to }) => spine.get(to)?.id === join);
        if (peer && entry && next && entry.lane === byId.get(next.to).lane
            && laneIndex.get(entry.lane) < laneIndex.get(prior.lane) && dropsFrom(peer).length && dropsFrom(step.id).length) {
          beforeStep.set(entry.id, [peer]);
          joinRanks.set(entry.id, { anchor: peer, offset: 1 });
          joinRanks.set(prior.id, { anchor: entry.id, offset: 0 });
          joinRanks.set(step.id, { anchor: prior.id, offset: 0 });
          localForks.delete(prior.id);
          splitHandoffs.add(next.to);
          (joinProbe.returns ??= new Map()).set(peer, entry.id);
          continue;
        }
        // A descent with recoveries feeding the same join needs the
        // first exit under the fork. Starting one rank later puts a
        // straight return across the lower step's remaining drops.
        const returns = parents.filter(id => {
          const parent = branchParents.get(id);
          return (parent === prior || parent === step) && outgoing.get(id).length === 1
            && lanes[laneIndex.get(byId.get(id).lane)]?.variant === 'exception';
        });
        if (new Set(returns.map(id => branchParents.get(id))).size === 2) {
          splitHandoffs.add(step.id);
          splitHandoffs.add(join);
          for (const id of returns) {
            joinRanks.set(id, { anchor: branchParents.get(id).id, offset: 0 });
            (joinProbe.drops ??= new Set()).add(id);
          }
        }
        // A straight return between a fork and its primary step can
        // seal off the approach. At the head of a path we can put the
        // two branches on opposite sides without displacing a prior step.
        const branches = outgoing.get(prior.id).filter(({ to }) =>
          branchParents.get(to) === prior && byId.get(to).lane === step.lane);
        if (branches.length !== 1) continue;
        const side = branches[0].to;
        const exits = outgoing.get(side).filter(({ to, role }) => role !== 'return' && !spine.has(to)
          && byId.get(to)?.lane === prior.lane && incoming.get(to).length === 1 && !outgoing.get(to).length);
        if (exits.length !== 1) continue;
        const leaf = exits[0].to;
        if (!spine.get(prior.id)) {
          beforeStep.set(prior.id, [leaf]);
          joinRanks.set(side, { anchor: leaf, offset: 0 });
          splitHandoffs.add(step.id);
        } else {
          beforeStep.set(step.id, [side, leaf]);
          joinRanks.set(side, { anchor: prior.id, offset: 1 });
          joinRanks.set(leaf, { anchor: side, offset: 0 });
        }
        (joinProbe.handoffs ??= new Map()).set(prior.id, [step.id, side]);
        continue;
      }
      if (siblings.length !== 1) continue;
      const [end] = siblings;
      const fork = branchParents.get(end);
      if (destination === step.lane && parents.length === 2) {
        // Walk back through a short, unambiguous alternative. Start below
        // the fork and let the lane cursor reserve the rest before the join.
        const chain = [end];
        while (chain.length < 3) {
          const sources = incoming.get(chain[0]);
          const [parent] = sources;
          if (sources.length !== 1 || spine.has(parent) || byId.get(parent)?.lane !== step.lane) break;
          chain.unshift(parent);
        }
        if (branchParents.get(chain[0]) !== prior) continue;
        if (chain.length === 1) splitHandoffs.add(step.id);
        else beforeStep.set(step.id, chain);
        joinRanks.set(chain[0], { anchor: prior.id, offset: 0 });
      } else if (above && fork && fork === spine.get(prior.id) && fork.lane === prior.lane) {
        const exits = dropsFrom(prior.id).filter(({ to }) => rowOf(to) > rowOf(step.id));
        if (!exits.length) continue;
        if (exits.length > 1 && exits.every(({ to }) => !outgoing.get(to).length)) {
          // The two returns enclose the right side. Reserve consecutive
          // drop tracks on the approach side, in canonical branch order.
          exits.sort(compareWorkflowEdges);
          joinRanks.set(prior.id, { anchor: fork.id, offset: exits.length });
          exits.forEach(({ to }, offset) => joinRanks.set(to, { anchor: fork.id, offset }));
          (joinProbe.handoffs ??= new Map()).set(prior.id, exits.map(e => e.to));
        }
        // Put the main step under the decision and leave the far side
        // of the shortcut open for both returns to the shared join.
        joinRanks.set(step.id, { anchor: prior.id, offset: 0 });
        joinRanks.set(end, { anchor: prior.id, offset: 1 });
        joinRanks.set(join, { anchor: prior.id, offset: 2 });
      }
    }
    if (bottomBypass) joinProbe.bottomBypass = bottomBypass;
    if (joinRanks.size || joinProbe?.drops || joinProbe?.sharedDrops) joinProbe.used = true;
  }
  // Earlier forks claim their side columns first, while multi-step side
  // branches stay in topological order so edge IDs cannot invert columns.
  const path = beforeStep.size ? mainPath.flatMap(id => [...(beforeStep.get(id) ?? []), id]) : mainPath;
  const seeded = [...path, ...(joinProbe?.sharedDrops?.keys() ?? [])];
  const order = phases.length
    ? new Set([...seeded, ...edges.flatMap(edge => [edge.from, edge.to]), ...byId.keys()])
    : spine.size
      ? new Set([...seeded, ...orderBranchNodes(seeded, nodes, edges, incoming, outgoing, byId, lanes, laneIndex, stepIndex, reverseReadyTies)])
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
      if (alignColumns && incoming.get(id).length && !joinProbe?.recoveryJoins?.has(id)) {
        // A handoff can descend in its parent's column. The per-lane
        // cursor still advances every same-lane dependency, and a later
        // phase cannot move back into the preceding phase.
        target = Math.max(spine.has(id) ? end : start, ...incoming.get(id).map(from => columns.get(from) ?? start));
        const prior = spine.get(id);
        if ((branchParents.size || splitHandoffs.size) && prior && prior.lane !== node.lane) {
          // An earlier alternative landing in the fork's lane gets first
          // choice of the vacant columns. Leave room for the local exit
          // too, before the main path returns and seals its approach.
          if (localForks.has(prior.id)) {
            const entry = alignHandoffs && nextInLane?.has(prior.id) && spine.get(prior.id);
            const alternatives = entry && entry.lane !== prior.lane ? outgoing.get(entry.id).filter(({ to, role }) =>
              role !== 'return' && branchParents.get(to) === entry && byId.get(to).lane === prior.lane && !columns.has(to)).length : 0;
            if (alternatives) joinProbe.used = true;
            next.set(prior.lane, columns.get(prior.id) + 2 + alternatives);
          }
          if (splitHandoffs.has(id)) target = Math.max(target, columns.get(prior.id) + 1);
          // Leave a shaft beside the main path if a branch can occupy
          // the handoff column in an intervening lane.
          const a = laneIndex.get(prior.lane), b = laneIndex.get(node.lane);
          for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++) {
            if (!branchLanes.has(lanes[i].id)) continue;
            target++;
            break;
          }
        }
      }
      const parent = branchParents.get(id);
      const rank = joinRanks.get(id);
      if (rank) {
        const reserved = columns.get(rank.anchor) + rank.offset;
        target = rank.minimum ? Math.max(reserved, target) : reserved;
      }
      // Reject the speculative plan before a non-finite column can enter
      // the occupied set. The compiler retries on the ordinary grid.
      if (!Number.isFinite(target)) throw new Error(`Unresolved workflow column for "${id}".`);
      const used = branchLanes.get(node.lane);
      const cursor = next.get(node.lane) ?? start;
      const col = parent ? branchColumn(used, target, {
        exitColumn: rank?.offset === 0 ? target : !rank && exceptionExits.has(id) ? columns.get(parent.id) : undefined,
        returnsToLane: alignColumns && spine.get(parent.id)?.lane === node.lane,
        allowEarlier: alignColumns && parent.lane !== node.lane && !outgoing.get(id).length,
      }) : Math.max(cursor, target);
      used?.add(col);
      columns.set(id, col);
      next.set(node.lane, Math.max(cursor, col + 1));
      end = Math.max(end, col);
    }
    start = end + 1;
  }
  alignTerminalDrops(exceptionExits, branchParents, outgoing, byId, laneIndex, columns);
  // A final join has no continuation to displace. Take the first clear
  // column past its sources, including any late side exits in the scan.
  const returns = joinProbe?.recoveryJoins?.get(finish);
  if (returns && !outgoing.get(finish).length) {
    const row = laneIndex.get(byId.get(finish).lane);
    const lower = nodes.filter(n => n.id !== finish && laneIndex.get(n.lane) >= row);
    const occupied = new Set(lower.map(n => columns.get(n.id)));
    let col = Math.max(columns.get(finish), ...returns.map(id => columns.get(id) + 1));
    while (occupied.has(col)) col++;
    columns.set(finish, col);
    const blockers = lower.filter(n => laneIndex.get(n.lane) > row && n.lane !== lanes.at(-1).id && columns.get(n.id) < col);
    joinProbe.finalJoin = { id: finish, blockers: blockers.map(n => n.id) };
  }
  return nodes.map(node => ({ ...node, col: columns.get(node.id) }));
}

export function semanticWorkflow(workflow, measureCard,
  alignHandoffs = false, alignExceptions = true, joinProbe, reverseReadyTies = false) {
  const ranked = rankWorkflow(workflow, alignHandoffs, alignExceptions, joinProbe, reverseReadyTies);
  const nodes = measureCard === undefined ? measureAutomaticCards(ranked)
    : measureCard ? ranked.map(node => measureCard(node)) : ranked;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const phases = workflow.phases?.map(phase => {
    const cols = phase.nodeIds.map(id => byId.get(id).col);
    return { ...phase, fromCol: Math.min(...cols), toCol: Math.max(...cols) };
  });
  const edges = workflow.edges.map(edge => {
    const copy = { ...edge };
    for (const key of ['fromSide', 'toSide', 'route', 'via', 'labelAt', 'labelDx', 'labelDy',
      'labelSegment', 'channelX', 'channelY', 'bias', 'width']) delete copy[key];
    if (edge.condition) copy.label = effectiveCaption(edge);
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
      || !Array.isArray(workflow.lanes)
      || !workflow.nodes.every(node => node && node.width === undefined && node.height === undefined && node.yOffset === undefined)) return false;
  const laneIds = new Set(workflow.lanes.map(lane => lane?.id));
  if (!workflow.nodes.every(node => laneIds.has(node.lane))) return false;
  const ids = new Set(workflow.nodes.map(node => node.id));
  if (!workflow.edges.every(edge => edge && ids.has(edge.from) && ids.has(edge.to))) return false;
  // Semantic placement discards legacy geometry before routing.
  if (workflow.layout?.mode === 'auto') return true;
  return unpinnedWorkflowEdges(workflow.edges) && !preservesWorkflowAbsoluteGeometry(workflow);
}
