import { normalizeRoutePoints, polylinePath, routeHonorsEndpointSides } from '../shared/geometry.mjs';
import { diagramAreaTop, layout, rowTops, stageGap } from './dataflow-layout.mjs';
import { detachedFlowLabels } from './dataflow-tracks.mjs';
import { clearsTurns, sharedCorridorCount } from './return-routing.mjs';
import { throughLaneOrders } from './through-lanes.mjs';

// In a chain of complete splits and joins every stack has the same
// barycenter. Place the smaller stacks on that axis, including half rows.
// A partial fan, through lane or lateral transfer needs the general solver.
export function bridgeRows({ nodes, stages, flows }) {
  const stacks = stages.map((_, i) => nodes.filter(node => node.stage === i));
  // Four or more ports need the tall-fan solver's spacing and card
  // growth. Only center stacks whose branches can all use facing sides.
  const tallest = Math.max(...stacks.map(stack => stack.length));
  if (tallest > 3) return;
  if (stacks.filter(stack => stack.length > 1).length < 2) return;
  if (stacks.some((stack, i) => !stack.length || (stack.length > 1 && stacks[i - 1]?.length > 1))) return;
  const expected = stacks.slice(1).reduce((sum, stack, i) => sum + stack.length * stacks[i].length, 0);
  if (expected !== flows.length) return;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const links = new Set();
  const emphasis = new Map();
  for (const { from, to, variant } of flows) {
    const a = byId.get(from), b = byId.get(to);
    if (!a || !b || Math.abs(a.stage - b.stage) !== 1) return;
    links.add(a.stage < b.stage ? from + '\0' + to : to + '\0' + from);
    if (variant === 'emphasis') for (const id of [from, to]) emphasis.set(id, (emphasis.get(id) ?? 0) + 1);
  }
  if (links.size !== flows.length) return;
  const pitch = rowTops[1] - rowTops[0];
  for (const stack of stacks) {
    stack.sort((a, b) => (emphasis.get(b.id) ?? 0) - (emphasis.get(a.id) ?? 0)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return nodes.map(node => {
    const stack = stacks[node.stage];
    return { ...node, row: stack.indexOf(node), yOffset: (tallest - stack.length) * pitch / 2 };
  });
}

// A pipeline with a tall fan at one end has a common axis, even
// between rows. Keep each stack in order and give its outer branches
// a single turn onto the hub's top and bottom faces.
export function centerFanStages(nodes, flows) {
  const columns = new Map();
  for (const node of nodes.values()) {
    if (!columns.has(node.stage)) columns.set(node.stage, []);
    columns.get(node.stage).push(node);
  }
  const stacks = [...columns.values()].sort((a, b) => b.length - a.length);
  const tallest = stacks[0];
  if (!tallest || tallest.length < 3 || flows.length !== nodes.size - 1) return;
  const branches = new Map(), hubs = new Map();
  for (const flow of flows) {
    const { from, to } = flow;
    const a = nodes.get(from), b = nodes.get(to);
    if (!a || !b || Math.abs(a.stage - b.stage) !== 1) return;
    const left = columns.get(a.stage), right = columns.get(b.stage);
    if (left.length === 1 && right.length === 1) continue;
    if (left.length > 1 && right.length > 1) return;
    const [peer, hub] = left.length > 1 ? [a, b] : [b, a];
    if (branches.has(peer) || (hubs.has(hub) && hubs.get(hub) !== peer.stage)) return;
    hubs.set(hub, peer.stage);
    branches.set(peer, flow);
  }
  for (const stack of stacks) {
    if (stack.length > 1 && stack.some(node => !branches.has(node))) return;
    stack.sort((a, b) => a.cy - b.cy);
  }
  const sides = new Map();
  const center = (tallest[0].cy + tallest.at(-1).cy) / 2;
  const pitch = (tallest.at(-1).cy - tallest[0].cy) / (tallest.length - 1);
  for (const stack of stacks) {
    for (const [i, node] of stack.entries()) {
      node.cy = center + (i - (stack.length - 1) / 2) * pitch;
      node.y = node.cy - node.height / 2;
      if (stack.length === 1 || (i !== 0 && i !== stack.length - 1)) continue;
      const flow = branches.get(node);
      const vertical = i === 0 ? 'top' : 'bottom';
      const rightward = nodes.get(flow.from).stage < nodes.get(flow.to).stage;
      sides.set(flow, node.id === flow.from
        ? { fromSide: rightward ? 'right' : 'left', toSide: vertical }
        : { fromSide: vertical, toSide: rightward ? 'left' : 'right' });
    }
  }
  return sides;
}

// Several stages can feed the same face even if no individual stage
// pair looks congested. Fixed rows have fewer ways to split three inputs.
export function incomingFans(nodes, flows, minimum) {
  const stages = new Map(nodes.map(node => [node.id, node.stage]));
  const fans = [];
  for (const { id, stage } of nodes) {
    const inputs = flows.filter(flow => flow.to === id);
    if (inputs.length < minimum) continue;
    for (const direction of [1, -1]) {
      const branches = inputs.filter(flow => (stage - stages.get(flow.from)) * direction > 0);
      if (branches.length >= minimum && branches.length <= 8) fans.push({ stage, direction, branches });
    }
  }
  return fans.length ? fans : undefined;
}

// Mirror the busiest receiving stage within its occupied rows. This keeps
// vertical chains intact and lets the hub face the shorter through lanes.
function* fanOrders({ fans, rows, alternate, dataflow, pinnedRows }, reorder) {
  if (pinnedRows) {
    yield rows;
    return;
  }
  const { stage, branches } = fans.reduce((a, b) => a.branches.length >= b.branches.length ? a : b);
  const used = rows.filter(node => node.stage === stage).map(node => node.row);
  const sum = Math.min(...used) + Math.max(...used);
  const reflected = rows.map(node => node.stage === stage ? { ...node, row: sum - node.row } : node);
  if (used.length > 1) yield reflected;
  yield rows;
  // A new order may need separate incoming lanes before it beats the
  // old order. Price both changes together on congested grids.
  if (reorder) {
    if (used.length === 2 && Math.abs(used[0] - used[1]) > 1) {
      // A spread fallback pushes two peers to opposite ends of the
      // stage. Try the most connected node at the centre as well.
      const target = branches[0].to;
      const mid = Math.floor(rowTops.length / 2);
      yield rows.map(node => node.stage === stage ? { ...node, row: node.id === target ? mid : mid + 1 } : node);
    }
    yield* throughLaneOrders(rows, dataflow);
  }
  if (alternate?.some((node, i) => node.row !== rows[i].row)
    && alternate.some((node, i) => node.row !== reflected[i].row)) yield alternate;
}

// Growing a face around its centre can shorten the arrows immediately
// above and below. Shift whole rows before computing any port coordinates.
export function reserveVerticalGaps(nodes, flows) {
  const gaps = rowTops.map(() => 0);
  for (const { from, to } of flows) {
    const a = nodes.get(from), b = nodes.get(to);
    if (!a || !b || a.stage !== b.stage || Math.abs(a.row - b.row) !== 1) continue;
    const [top, bottom] = a.row < b.row ? [a, b] : [b, a];
    const available = bottom.y - top.y - top.height;
    // Leave a pixel at either end for rounding.
    gaps[bottom.row] = Math.max(gaps[bottom.row], Math.ceil(layout.minimumFlowLength + 2 - available));
  }
  for (let i = 1; i < gaps.length; i++) gaps[i] += gaps[i - 1];
  for (const node of nodes.values()) {
    node.y += gaps[node.row];
    node.cy += gaps[node.row];
  }
}

// Orthogonal projections are used only to rank paths. Every completed
// proposal still goes through the normal rounded-ink and label checks.
function spans(points) {
  return points.slice(1).map(([x, y], i) => {
    const [a, b] = points[i], vertical = a === x;
    const lo = vertical ? Math.min(b, y) : Math.min(a, x);
    const hi = vertical ? Math.max(b, y) : Math.max(a, x);
    return { vertical, at: vertical ? x : y, lo, hi };
  });
}

// A crossing in open space is easier to read than contact at a bend.
// Running along another shaft costs more than either kind of crossing.
function conflictCost(one, other) {
  let cost = 0;
  for (const a of one) for (const b of other) {
    if (a.vertical === b.vertical) {
      const overlap = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
      if (overlap >= 5 && Math.abs(a.at - b.at) < 7) cost += a.at === b.at ? 12 : 4;
    } else {
      const depth = Math.min(a.at - b.lo, b.hi - a.at, b.at - a.lo, a.hi - b.at);
      if (depth >= -4) cost += depth >= 7 ? 3 : depth > 0 ? 4 : 5;
    }
  }
  return cost;
}

function openLanes(nodes, stage, direction, viewBox) {
  const slots = new Set();
  const bottom = Math.max(viewBox[1] - layout.stageBottomPad - 8,
    ...[...nodes.values()].map(node => node.y + node.height + 28));
  for (const node of nodes.values()) {
    if ((stage - node.stage) * direction <= 0) continue;
    for (let gap = 16; gap < 56; gap += 12) {
      if (node.y - gap >= diagramAreaTop + 8) slots.add(node.y - gap);
      const y = node.y + node.height + gap;
      if (y <= bottom) slots.add(y);
    }
  }
  for (const node of nodes.values()) slots.add(node.cy);
  return slots;
}

function routeFan({ stage, branches, direction }, {
  routable, nodes, pathFor, pathCache, flowSides, intrudesNode, viewBox, length,
}) {
  const fromSide = direction === 1 ? 'right' : 'left', toSide = direction === 1 ? 'left' : 'right';
  const group = branches.filter(flow => flowSides(flow).fromSide === fromSide && flowSides(flow).toSide === toSide);
  if (group.length < 3) return;
  const atGap = col => stageGap(Math.min(col, col + direction)).center;
  const last = atGap(stage - direction);
  const slots = openLanes(nodes, stage, direction, viewBox);
  const fixed = routable.filter(flow => !group.includes(flow)).map(flow => spans(pathFor(flow).points));
  const plans = group.map(flow => {
    const { points } = pathFor(flow);
    return { flow, points, start: points[0], end: points.at(-1) };
  }).sort((a, b) => a.end[1] - b.end[1]);

  // Follow the order of the receiving ports. Keep alternative prefixes so
  // an early branch cannot greedily take the only clear lane of a later one.
  let beam = [{ cost: 0, routes: [] }];
  for (const [i, { flow, points, start, end }] of plans.entries()) {
    const first = atGap(nodes.get(flow.from).stage);
    const [x0, y0] = start, y3 = end[1];
    const choices = [];
    function add(path) {
      const segments = spans(path);
      if (segments.some((span, i) => span.hi - span.lo < (i === segments.length - 1 || !i ? 17 : 16))
        || !routeHonorsEndpointSides(path, fromSide, toSide) || intrudesNode(flow, path)) return;
      let cost = length(path) + 48 * (path.length - 2);
      for (const peer of fixed) cost += 72 * conflictCost(segments, peer);
      choices.push({ flow, points: path, segments, cost });
    }
    add(points);
    if (first === last) {
      for (let x = first - 30; x <= first + 30; x += 10) add(normalizeRoutePoints([start, [x, y0], [x, y3], end]));
    } else {
      const pitch = Math.min(10, 56 / (group.length - 1));
      const inset = ((group.length - 1) / 2 - i) * pitch * direction;
      for (const y of [...slots, y0, y3]) {
        const x1 = first + Math.sign(y - y0) * inset;
        const x2 = last + Math.sign(y3 - y) * inset;
        // Turn early if a neighbouring column already uses the middle.
        for (const x of [x1, x0 + 24 * direction]) {
          add(normalizeRoutePoints([start, [x, y0], [x, y], [x2, y], [x2, y3], end]));
        }
      }
    }
    if (!choices.length) return;
    const next = [];
    choices.sort((a, b) => a.cost - b.cost);
    for (const state of beam) for (const choice of choices) {
      let cost = state.cost + choice.cost;
      // Branches meeting the same box are harder to distinguish at a
      // crossing than unrelated traffic. Prefer to separate them first.
      for (const peer of state.routes) cost += 80 * conflictCost(choice.segments, peer.segments);
      next.push({ cost, routes: state.routes.concat(choice) });
    }
    beam = next.sort((a, b) => a.cost - b.cost).slice(0, 16);
  }
  for (const { flow, points } of beam[0].routes) pathCache.set(flow, { points, d: polylinePath(points) });
}

export function spreadIncoming(fans, routing) {
  for (const fan of fans) routeFan(fan, routing);
}

function measureFan({ routing }) {
  return {
    overlaps: sharedCorridorCount(routing),
    loose: detachedFlowLabels(routing.routes, 0, 14).size,
    turns: routing.mergedTurns + routing.touchingTurns,
    straight: [...routing.routes.values()].filter(route => !route.bends).length,
  };
}

export function chooseFanLayout(before, seeds, render) {
  const prev = before && measureFan(before);
  if (prev && !prev.overlaps && (seeds.pinnedRows || before.crossings < 3)) return;
  let best, score = Infinity;
  const reorder = prev?.overlaps > 1 && before.crossings >= 4;
  for (const rows of fanOrders(seeds, reorder)) {
    const next = render(rows);
    if (!next) continue;
    const q = measureFan(next);
    const heightAllowance = reorder && !q.overlaps ? 36 : 24;
    // A pair of branches can merge, split and merge again. If the fan
    // still shares shafts, it must at least disentangle a whole pair.
    if (prev && (next.crossings > before.crossings || (q.overlaps && q.overlaps >= prev.overlaps)
      || next.routing.counterflows.length > before.routing.counterflows.length
      || (!prev.overlaps && next.crossings === before.crossings)
      || next.bends > before.bends + 2 || next.budget.maxBends > before.budget.maxBends
      || next.distance > before.distance * 1.08 || q.straight < prev.straight
      || q.loose > prev.loose || q.turns > prev.turns || next.routing.height > before.routing.height + heightAllowance
      || !clearsTurns(before.routing, next.routing))) continue;
    const value = next.distance + next.bends * 48 + next.crossings * 240 + q.overlaps * 480 + (q.turns + q.loose) * 320;
    if (value < score) { best = next; score = value; }
    if (!q.overlaps && !q.loose && !q.turns && !next.crossings) break;
  }
  return best;
}
