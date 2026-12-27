import { PORT_DOT_RADIUS } from '../shared/connector-style.mjs';
import { compactRowTops, flowStrokeWidth, layout, rowTops } from './dataflow-layout.mjs';
import { crossedFan, relayDiagonals } from './dataflow-tracks.mjs';
import { flowLabelSize } from './label-capacity.mjs';

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const compareFlows = (a, b) => compare(a.from, b.from) || compare(a.to, b.to);
const isLane = item => typeof item === 'object';
// Count partial permutations too. The regular stage solver remains
// available for wide or disconnected layers that exhaust the search.
const maxPrefixes = 16384;
const maxLayerSize = 8;

// An order contains card ids and one virtual vertex for each passing
// flow. Use the flow itself in every column it traverses. Two wires can
// cross at a cut only if their endpoints reverse order there.
function orderLayers(columns, steps, { returns, leaves, wrap, parent, over, rim, fanRows, search }) {
  let states = [{ layers: [], cost: 0 }];
  for (const [i, column] of columns.entries()) {
    const next = new Map(), n = column.length;
    if (!n || n > maxLayerSize) return;
    const prefix = fanRows && column.filter(id => fanRows.has(id)).sort((a, b) => fanRows.get(a) - fanRows.get(b));
    for (const { layers, cost } of states) {
      const prior = layers.at(-1);
      const inversions = column.map(() => column.map(() => 0));
      const edges = steps[i].map(([a, b]) => [prior.indexOf(a), column.indexOf(b)]);
      for (const [a, b] of edges) {
        for (const [x, y] of edges) if (a > x && b !== y) inversions[b][y]++;
      }
      // Long inputs can enter a sink on its far side only when they
      // already run above or below every ordinary approach.
      let top = [], bottom = [];
      if (i === columns.length - 1 && returns.size) {
        const sources = edges.map(([a]) => a);
        top = prior.filter((f, j) => returns.has(f) && j < Math.min(...sources));
        bottom = prior.filter((f, j) => returns.has(f) && j > Math.max(...sources));
        if (top.length + bottom.length !== returns.size) continue;
      }
      // Keep the cheapest prefix ending in each permutation. Appending
      // j fixes its order against every vertex still in the bit mask.
      const order = [];
      function visit(mask, score, key) {
        if (score > search.limit || search.remaining-- <= 0) return;
        if (!mask) {
          if (next.get(key)?.cost <= score) return;
          const row = order.map(j => column[j]);
          if (parent && i === 0 && row[1] !== parent) return;
          if (wrap && row.includes(wrap) && row[0] !== wrap) return;
          // Compact away from the outer approach, then reflect the ranks.
          if (!fanRows && rim && row.includes(rim) && row.at(-1) !== rim) return;
          if (leaves.some(f => row.includes(f.to) && row.indexOf(f.to) !== row.indexOf(f.from) + 1)) return;
          next.set(key, { cost: score, layers: [...layers, [...top, ...row, ...bottom]] });
          return;
        }
        const required = prefix?.[order.length];
        for (let j = 0; j < n; j++) {
          if (!(mask & (1 << j))) continue;
          if (required !== undefined && column[j] !== required) continue;
          let add = 0;
          for (let k = 0; k < n; k++) if (mask & (1 << k)) add += inversions[j][k];
          order.push(j);
          visit(mask ^ (1 << j), score + add, key * n + j);
          order.pop();
        }
      }
      visit((1 << n) - 1, cost, 0);
      if (search.remaining < 0) return;
    }
    if (!next.size) return;
    // Among planar exits keep the return closest to its outer rail.
    states = [...next.values()].sort((a, b) => a.cost - b.cost
      || (over ? b.layers.at(-1).indexOf(over) - a.layers.at(-1).indexOf(over) : 0));
  }
  return states[0].layers;
}

// A lateral transfer may need to span a sibling to keep the adjacent
// gaps planar. In a forward graph the sibling's unused side is known
// directly from its incident edges.
function freeFlank(layers, stage, lateral, forward) {
  for (const flow of lateral) {
    const column = layers[stage.get(flow.from)];
    const a = column.indexOf(flow.from), b = column.indexOf(flow.to);
    const middle = column.slice(Math.min(a, b) + 1, Math.max(a, b));
    if (!middle.length || middle.some(isLane)) continue;
    if (!forward.some(f => middle.includes(f.from))) return { flow, side: 'right', internal: true };
    if (!forward.some(f => middle.includes(f.to))) return { flow, side: 'left', internal: true };
  }
}

// Longest paths in the separation constraints give the most compact
// ranks. A wire fits in a half row. A positive cycle means that two
// alignments disagree about which track must be higher.
function assignRanks(layers, forward, { wrap, returns, feedback, fanRows, lead, outlet }) {
  const vertices = [...new Set(layers.flat())];
  const gaps = [];
  const join = (a, b) => gaps.push([a, b, 0], [b, a, 0]);
  for (const layer of layers) {
    for (let i = 1; i < layer.length; i++) {
      const a = layer[i - 1], b = layer[i];
      gaps.push([a, b, isLane(a) || isLane(b) ? 1 : 2]);
    }
  }
  if (wrap) join(wrap, wrap.to);
  if (lead) join(lead, lead.to);
  if (feedback) join(feedback.from, feedback);
  function compact() {
    const ranks = new Map(vertices.map(v => [v, 0]));
    for (let i = 0; i < vertices.length; i++) {
      let moved = false;
      for (const [a, b, d] of gaps) {
        const next = ranks.get(a) + d;
        if (next <= ranks.get(b)) continue;
        // Aligning a skip with its source must not displace the fan by
        // half a row. Leave the wire on its own track in that case.
        if (fanRows?.has(b) && next > 2 * fanRows.get(b)) return;
        ranks.set(b, next);
        moved = true;
      }
      if (!moved) return ranks;
    }
  }
  let ranks = compact();
  if (!ranks) return;
  const height = Math.max(...ranks.values());
  function align(a, b, c) {
    const start = gaps.length;
    join(a, b);
    if (c) join(b, c);
    const next = compact();
    if (next && Math.max(...next.values()) <= height) ranks = next;
    else gaps.length = start;
  }
  // Keep the departing skip on the rim with its returning input. The
  // shorter branches can then sit between that wire and the other rows.
  if (feedback) {
    for (const f of forward) if (f.from === feedback.to && ranks.has(f)) align(f.from, f);
  }
  // Straighten short hops first, then entire through routes, then
  // either end independently. Continue a fixed main path before a
  // shorter side branch takes its row. Never increase the height.
  const span = f => Math.abs(ranks.get(f.from) - ranks.get(f.to));
  const main = f => fanRows?.has(f.from) && f.variant === 'emphasis' ? 1 : 0;
  const links = forward.filter(f => f !== wrap && f !== outlet && !returns.has(f));
  links.sort((a, b) => Number(ranks.has(a)) - Number(ranks.has(b)) || main(b) - main(a) || span(a) - span(b));
  for (const f of links) align(f.from, f.to, ranks.has(f) ? f : undefined);
  for (const f of vertices) {
    if (!isLane(f) || f === wrap || f === feedback || f === lead) continue;
    if (!returns.has(f)) align(f.to, f);
    align(f.from, f);
  }
  return ranks;
}

const side = (dy, facing) => dy < 0 ? 'top' : dy > 0 ? 'bottom' : facing;
const elbow = (dy, verticalExit) => verticalExit
  ? { fromSide: side(dy), toSide: 'left' } : { fromSide: 'right', toSide: side(-dy) };

// A skip can push the deepest stack down a row while shorter stacks
// stay at the top. Preserve the planar order and center each stack in
// the minimum number of rows, keeping shared rows on the same axis.
function centeredGrid({ nodes, stages, flows }, { boxes }) {
  const stacks = stages.map((_, i) => nodes.filter(n => n.stage === i)
    .sort((a, b) => boxes.get(a.id).cy - boxes.get(b.id).cy));
  const height = Math.max(...stacks.map(stack => stack.length));
  if (height < 3 || !stacks.some(stack => stack.length === height && boxes.get(stack[0].id).row > 0)) return;
  const ranks = new Map();
  for (const stack of stacks) {
    const start = Math.round((height - stack.length) / 2);
    stack.forEach((node, i) => ranks.set(node.id, start + i));
  }

  // Only single-input leaves of the same hub are interchangeable.
  // Give the main output the nearest slot and turn the neighbouring
  // branches directly onto the rows with room for their captions.
  const lanes = new Map();
  const leaves = new Map();
  for (const flow of flows) {
    const { from, to } = flow;
    if (boxes.get(to).stage !== boxes.get(from).stage + 1
      || flows.some(f => f !== flow && (f.from === to || f.to === to))) continue;
    if (!leaves.has(from)) leaves.set(from, []);
    leaves.get(from).push(flow);
  }
  for (const [hub, group] of leaves) {
    if (group.length < 2) continue;
    const axis = ranks.get(hub);
    const slots = group.map(f => ranks.get(f.to)).sort((a, b) => Math.abs(a - axis) - Math.abs(b - axis) || a - b);
    const cost = f => f.variant === 'emphasis' ? 0 : flowLabelSize(f).width;
    group.sort((a, b) => cost(a) - cost(b) || compare(boxes.get(a.to).label, boxes.get(b.to).label)
      || compareFlows(a, b));
    group.forEach((flow, i) => {
      ranks.set(flow.to, slots[i]);
      const dy = slots[i] - axis;
      if (Math.abs(dy) === 1) lanes.set(flow, elbow(dy, true));
    });
  }
  const tops = compactRowTops(ranks, boxes, flows);
  const rows = nodes.map(n => {
    const row = ranks.get(n.id);
    return { ...n, row, yOffset: tops.get(n.id) - rowTops[row] };
  });
  return { rows, lanes, compact: true };
}

function throughTracks(forward, ranks, { returns, wrap, outlet }, pitch, first) {
  const y = v => first + pitch * ranks.get(v);
  const lanes = new Map();
  for (const flow of forward) {
    const { from, to } = flow;
    if (outlet && (flow === wrap || flow === outlet)) {
      const flank = flow === wrap ? 'left' : 'right';
      lanes.set(flow, { fromSide: flank, toSide: flank, wrap: flank });
      continue;
    }
    if (flow === wrap) {
      lanes.set(flow, { fromSide: 'bottom', toSide: 'left', source: -Infinity, wrap: 'left', y: y(from) + pitch });
      continue;
    }
    if (!ranks.has(flow)) {
      const dy = y(to) - y(from);
      // The join sits between the arms of its fork. A half-row hop
      // takes one elbow, a full row can turn in the intervening gap.
      if (outlet && Math.abs(dy) === pitch && (from === wrap.from || to === wrap.from)) {
        lanes.set(flow, elbow(dy, from === wrap.from));
        continue;
      }
      // A shorter branch nested under a departing skip needs its own
      // turn beyond the skip's track, or it would cut across the fork.
      const nested = Math.abs(dy) > pitch && forward.some(g => g.from === from && g !== wrap
        && ranks.has(g) && (y(g) - y(from)) * (y(g) - y(to)) < 0);
      if (nested || (outlet && Math.abs(dy) === 2 * pitch)) {
        const mid = y(to) - Math.sign(dy) * pitch;
        lanes.set(flow, { fromSide: side(mid - y(from)), toSide: side(mid - y(to)), y: mid });
      }
      continue;
    }
    const rail = y(flow);
    const fromSide = side(rail - y(from), 'right');
    if (returns.has(flow)) {
      // From either direction, turn the innermost wire first. Reverse
      // their order on the right face so the approaches remain nested.
      const direction = Math.sign(rail - y(to));
      const inner = [...returns].filter(f => f.to === to && Math.sign(y(f) - y(to)) === direction
        && (rail - y(f)) * direction > 0).length;
      lanes.set(flow, { fromSide, toSide: 'right', source: rail, target: direction * (returns.size - inner),
        reach: 20 + layout.trackGap * inner, y: rail });
    } else if (outlet && (rail - y(from)) * (rail - y(to)) < 0) {
      // Turn in the last gutter before the skip would enter the stack.
      lanes.set(flow, { fromSide, toSide: 'left', y: rail, source: Infinity, target: rail, approach: true });
    } else if (rail !== y(from) || rail !== y(to)) {
      lanes.set(flow, { fromSide, toSide: side(rail - y(to), 'left'), y: rail,
        source: fromSide === 'top' ? rail : undefined, target: rail === y(to) ? rail : undefined });
    }
  }
  // A single row gap can carry both the short branch and its enclosing
  // skip. Split the free space equally to avoid a shared horizontal run.
  for (const [f, branch] of lanes) {
    if (ranks.has(f)) continue;
    for (const [g, skip] of lanes) {
      if (f.from !== g.from || !ranks.has(g) || skip.wrap || skip.y !== branch.y) continue;
      const offset = Math.sign(y(f.to) - branch.y) * layout.trackGap / 2;
      branch.y += offset;
      skip.y -= offset;
    }
  }
  return lanes;
}

const diagonalRows = (down, up) => new Map([[down.from, 0], [up.to, 0], [up.from, 1], [down.to, 1]]);

// Only round a free side of one of the two stages. With both inputs
// and outputs occupied, removing a diagonal from the ordering problem
// still straightens the through paths, but it must cross its peer locally.
function fanChoices(fan, { flows }, { forward, stage, skips }) {
  const from = stage.get(fan[0].from), to = stage.get(fan[0].to);
  const opposite = edge => fan.find(f => f.from !== edge.from && f.to !== edge.to);
  const cost = f => f.variant === 'emphasis' ? 2 : opposite(f).variant === 'emphasis' ? 1 : 0;
  const degree = f => from === 0 ? flows.filter(g => g.from === f.to).length : 0;
  const ordered = [...fan].sort((a, b) => cost(a) - cost(b) || degree(b) - degree(a) || compareFlows(a, b));
  const choices = [];
  for (const over of ordered) {
    const inner = opposite(over);
    if (from === 0 || !forward.some(f => f.to === inner.from)) {
      choices.push({ over, rim: over.to, flank: from });
    }
    if (from !== 0 && !forward.some(f => f.from === inner.to)) {
      choices.push({ over, rim: over.from, flank: to });
    }
  }
  if (!choices.length) {
    for (const over of ordered) choices.push({ over, rim: over.from, crossover: opposite(over) });
  }

  // A passing wire or a third card can separate the two straight pairs
  // even on an inversion-free cut. Try keeping them in the top two rows.
  const anchored = [];
  for (const choice of choices) {
    const { over } = choice;
    if (!skips && [...stage.values()].filter(i => i === stage.get(choice.rim)).length === 2) continue;
    const inner = opposite(over);
    const fanRows = choice.rim === over.to ? diagonalRows(inner, over) : diagonalRows(over, inner);
    anchored.push({ ...choice, fanRows });
  }
  return skips ? [...anchored, ...choices] : [...choices, ...anchored];
}

// Free one edge from the cuts only if one endpoint can be exposed
// on the top row. A long return rounds the downstream end of a fork.
function laneChoices(dataflow, prior, graph) {
  const { forward, span, stage } = graph;
  const { flows, stages } = dataflow;
  const last = stages.length - 1;
  const back = flows.filter(f => span(f) < -1);
  if (back.length) {
    const [over] = back;
    if (back.length === 1 && forward.some(f => f.from === over.to && stage.get(f.to) > stage.get(over.from))) {
      return [{ over, rim: over.to }];
    }
    return [];
  }
  const fan = crossedFan(prior, dataflow);
  if (fan) return fanChoices(fan, dataflow, graph);
  const remote = forward.filter(f => stage.get(f.to) === last && span(f) > 1);
  const adjacent = forward.filter(f => span(f) < 0);
  if (adjacent.length) {
    // A fork returning to the preceding stage and feeding a remote
    // input's sink can trap its own incoming join. Expose the fork on
    // the rim and round opposite ends of the grid on the way in and out.
    if (adjacent.length !== 1 || prior.crossings < 2 || !remote.length) return [];
    const fork = adjacent[0].from;
    const outlets = forward.filter(f => f.from === fork && span(f) === 1 && remote.some(g => g.to === f.to));
    const inputs = forward.filter(f => f.to === fork && span(f) > 0
      && forward.filter(g => g.to === f.from && span(g) > 0).length >= 2);
    return inputs.flatMap(wrap => outlets.map(outlet => ({ wrap, outlet, lead: { to: wrap.from } })));
  }
  const choices = [{}];
  // Expose the sink above the relay. At the inlet its branch can leave
  // on the left. Further in, round the sink's free right side instead.
  // All intermediate cards and legs still participate in the cuts.
  const skips = forward.filter(f => span(f) > 1);
  for (const over of skips) {
    for (const inner of skips) {
      if (!relayDiagonals(over, inner, prior.boxes, flows)) continue;
      const fanRows = diagonalRows(inner, over);
      choices.push(stage.get(over.from) === 0 ? { over, rim: over.to, fanRows }
        : { over: inner, rim: inner.from, flank: stage.get(inner.to), fanRows });
    }
  }
  const outer = new Set(remote.filter(f => remote.some(g => f !== g && g.to === f.to)
    && flows.every(g => g.from !== f.to)));
  if (outer.size) choices.push({ returns: outer });
  // A branch trapped inside an earlier fork can reach an exterior
  // through lane by rounding the fork's source once. Model its outbound
  // leg as a vertex above the source, keeping the direct inlet intact.
  const roots = forward.filter(f => stage.get(f.from) === 0 && span(f) === 1
    && forward.some(g => g.from === f.from && span(g) > 1));
  for (const wrap of forward) {
    const root = roots.find(f => f.to === wrap.from);
    if (root && span(wrap) === 1 && forward.filter(e => e.to === wrap.to || e.from === wrap.to).length === 2) {
      choices.push({ returns: outer, wrap, parent: root.from });
    }
  }
  return choices;
}

// On a busy cut leave one diagonal on facing ports and put just its
// peer in the row gap. The two straight shafts then meet at right angles.
function upperTrack({ over, rim, flank, crossover }, forward, lanes, { ranks, stage, peak, first, pitch }) {
  const inlet = stage.get(over.from), outlet = stage.get(over.to);
  const fan = inlet < outlet;
  const through = flank === undefined && outlet > inlet + 1;
  const nested = crossover && forward.find(f => f.from === over.to
    && stage.get(f.to) === outlet + 1 && ranks.get(f.to) === 0);
  if (crossover) {
    if (nested) lanes.set(nested, { fromSide: 'top', toSide: 'bottom', y: first + pitch });
  } else if (inlet === 0) {
    lanes.set(over, { wrap: 'left', flank: 0, fromSide: 'left', toSide: 'top', reach: layout.portInset });
  } else if (fan) {
    lanes.set(over, { wrap: rim === over.to ? 'left' : 'right', flank, fromSide: 'top', toSide: 'top', y: first + pitch });
  } else {
    lanes.set(over, { wrap: 'right', fromSide: 'right', toSide: 'top' });
  }
  const outer = rank => rank === 0 || rank === peak;
  for (const flow of forward) {
    const from = stage.get(flow.from), to = stage.get(flow.to);
    const a = ranks.get(flow.from), b = ranks.get(flow.to);
    if (a === b || lanes.has(flow)) continue;
    // At a remote join the relay needs both horizontal faces for the
    // through path. Turn neighbouring branches in the row gap instead.
    const atFan = crossover ? flow === crossover
      : Math.min(from, to) === inlet || (through && (from === outlet || to === outlet));
    if (fan && atFan && Math.abs(from - to) === 1 && Math.abs(a - b) === 2) {
      lanes.set(flow, { fromSide: side(b - a), toSide: side(a - b), y: first + pitch * (a + b) / 2 });
    } else if ((!fan || nested) && to === from + 1 && outer(a) !== outer(b)) {
      // Keep the middle row's horizontal ports free for the through path.
      lanes.set(flow, elbow(b - a, nested ? outer(b) : outer(a)));
    }
  }
}

export function* orderedGrids(dataflow, measureNode, prior) {
  if (!prior.crossings && !prior.roundedDiagonals.length) {
    const grid = centeredGrid(dataflow, prior);
    if (grid) yield grid;
    return;
  }
  const { nodes, flows, stages } = dataflow;
  const stage = new Map(nodes.map(n => [n.id, n.stage]));
  const span = f => stage.get(f.to) - stage.get(f.from);
  if (flows.some(f => !stage.has(f.from) || !stage.has(f.to))) return;
  const links = flows.filter(f => span(f)).sort(compareFlows);
  const lateral = flows.filter(f => !span(f)).sort(compareFlows);
  const leaves = lateral.filter(f => flows.every(g => g === f || (g.from !== f.to && g.to !== f.to)));
  const skips = links.some(f => span(f) > 1);
  // Share the prefix budget across all exterior choices. Going over
  // the grid is only worthwhile if every other cut becomes planar.
  const search = { remaining: maxPrefixes };
  for (const choice of laneChoices(dataflow, prior, { forward: links, span, stage, skips })) {
    if (search.remaining <= 0) return;
    const { returns = new Set(), wrap, over, rim, fanRows, lead, outlet } = choice;
    const feedback = over && span(over) < 0 ? over : undefined;
    search.limit = skips && prior.crossings > 1 && !over && !outlet ? 1 : 0;
    const forward = links.filter(f => f !== over);
    // Keep the main path straight on both sides of the fan.
    const main = new Set(fanRows || choice.flank !== undefined
      ? forward.filter(f => f.variant === 'emphasis').flatMap(f => [f.from, f.to]) : []);
    // A long bypass reserves the upper row for the sink. Continue the
    // main path below it when a downstream split has two planar orders.
    const direction = over && span(over) > 1 ? -1 : 1;
    const order = (a, b) => direction * (Number(main.has(b)) - Number(main.has(a))) || compare(a, b);
    const columns = stages.map((_, i) => nodes.filter(n => n.stage === i).map(n => n.id).sort(order));
    const steps = columns.map(() => []);
    // The two legs of the left turn compete for space independently.
    // Include the lead up to the join in every cut it traverses.
    for (const f of lead ? [lead, ...links] : links) {
      if ((f === over && !feedback) || f === outlet) continue;
      const onLeft = f === wrap || f === lead;
      if (onLeft) columns[0].push(f);
      // Only the order at the cut is undirected. Keep the real flow
      // for ports, labels and arrowheads.
      if (!onLeft && span(f) === -1) {
        steps[stage.get(f.from)].push([f.to, f.from]);
        continue;
      }
      // The outbound leg of a return still competes for space through
      // every stage on its way to the right edge.
      const end = f === feedback ? columns.length : stage.get(f.to);
      let a = onLeft ? f : f.from;
      for (let i = onLeft ? 1 : stage.get(f.from) + 1; i <= end && i < columns.length; i++) {
        if (i !== end) columns[i].push(f);
        else if (returns.has(f)) break;
        const b = i === end ? f.to : f;
        steps[i].push([a, b]);
        a = b;
      }
    }
    const constraints = { ...choice, returns, feedback, leaves, search };
    const layers = orderLayers(columns, steps, constraints);
    if (!layers) continue;
    const ranks = assignRanks(layers, forward, constraints);
    if (!ranks) continue;
    const peak = Math.max(...ranks.values());
    // A reflection preserves every adjacent inversion. Prefer the
    // orientation in which lateral transfers read from top to bottom.
    const upward = !skips && lateral.reduce((sum, f) => sum + ranks.get(f.to) - ranks.get(f.from), 0) < 0;
    if (!fanRows && (over || outlet || upward)) {
      // A single virtual track can fit above the first row of cards.
      const last = outlet ? Math.max(...nodes.map(n => ranks.get(n.id))) : peak;
      if (peak - last > 1) continue;
      for (const [id, rank] of ranks) ranks.set(id, last - rank);
    }
    if (over && ranks.get(rim) !== 0) continue;
    if (over && !feedback && ranks.get(rim === over.to ? over.from : over.to) !== 2) continue;
    const first = measureNode(nodes[0], 0);
    const pitch = Math.min((rowTops[1] - rowTops[0]) / 2, Math.floor((rowTops.at(-1) - rowTops[0]) / Math.max(peak, 1)));
    if (pitch < first.height / 2 + layout.labelH + 4) continue;
    const rows = nodes.map(n => {
      const row = Math.floor(ranks.get(n.id) / 2);
      const offset = first.cy + pitch * ranks.get(n.id) - measureNode(n, row).cy;
      return offset ? { ...n, row, yOffset: offset } : { ...n, row };
    });
    const lanes = throughTracks(forward, ranks, constraints, pitch, first.cy);
    if (over) upperTrack(choice, forward, lanes, { ranks, stage, peak, first: first.cy, pitch });
    yield lanes.size ? { rows, lanes, over, outlet, crossover: choice.crossover }
      : { rows, outside: freeFlank(layers, stage, lateral, forward) };
  }
}

export function laneVia({ y, reach, wrap, flank, fromSide, toSide, approach }, start, end, nodes, gap) {
  if (wrap) {
    const boxes = [...nodes.values()].filter(n => flank === undefined || n.stage === flank);
    const inset = reach ?? layout.trackGap;
    const x = wrap === 'left' ? Math.min(...boxes.map(n => n.x)) - inset
      : Math.max(...boxes.map(n => n.x + n.width)) + inset;
    if (fromSide === wrap && toSide === wrap) return [[x, start[1]], [x, end[1]]];
    if (toSide === 'left') return [[start[0], y], [x, y], [x, end[1]]];
    const top = Math.min(start[1], end[1]) - gap;
    if (fromSide === 'right' || fromSide === 'left') return [[x, start[1]], [x, top], [end[0], top]];
    return wrap === 'left'
      ? [[start[0], y], [x, y], [x, top], [end[0], top]]
      : [[start[0], top], [x, top], [x, y], [end[0], y]];
  }
  if (approach) return [[start[0], y], [end[0] - gap, y], [end[0] - gap, end[1]]];
  const via = fromSide === 'right' ? [] : [[start[0], toSide === 'left' ? end[1] : y]];
  if (reach) via.push([end[0] + reach, fromSide === 'right' ? start[1] : y], [end[0] + reach, end[1]]);
  else if (toSide !== 'left') via.push([end[0], fromSide === 'right' ? start[1] : y]);
  return via;
}

// A shared face normally splits the slots about the midpoint. Keep
// the through path on the row axis if the two markers still fit with
// a pixel between them. Chevron height is seven stroke widths.
function centerThroughPorts(groups, nodes, ports, spacing) {
  const level = ({ flow }) => nodes.get(flow.from).cy === nodes.get(flow.to).cy;
  const radius = ({ flow, field }) => field === 'to' ? 3.5 * flowStrokeWidth(flow) : PORT_DOT_RADIUS;
  for (const group of groups.values()) {
    if (group.length !== 2 || !['left', 'right'].includes(group[0].side) || level(group[0]) === level(group[1])) continue;
    const [{ flow, field }] = group;
    const node = nodes.get(flow[field]);
    const offset = Math.min(spacing, node.height / 2 - layout.portInset);
    if (offset < radius(group[0]) + radius(group[1]) + 1) continue;
    for (const item of group) {
      const point = ports.get(item.flow)[item.field];
      point[1] = node.cy + (level(item) ? 0 : Math.sign(point[1] - node.cy) * offset);
    }
  }
}

export function alignLanePorts(lanes, flows, nodes, ports, spacing, centeredGroups) {
  if (centeredGroups) centerThroughPorts(centeredGroups, nodes, ports, spacing);
  // On a local bypass, move free vertical ports toward their turn.
  const outer = [...lanes.values()].find(track => track.wrap);
  const local = Boolean(centeredGroups) || outer?.flank !== undefined;
  for (const [flow, { wrap, fromSide, toSide }] of lanes) {
    if (!local && (!wrap || fromSide !== 'top' || toSide !== 'top')) continue;
    function shift(end, side, sign) {
      const pair = ports.get(flow);
      if (pair?.[end] || (side !== 'top' && side !== 'bottom')) return;
      const node = nodes.get(flow[end]);
      const y = side === 'top' ? node.y : node.y + node.height;
      const offset = local ? node.width / 2 - layout.portInset : node.width / 4;
      ports.set(flow, { ...pair, [end]: [node.cx + sign * offset, y] });
    }
    const direction = Math.sign(nodes.get(flow.to).cx - nodes.get(flow.from).cx);
    if (local || wrap === 'left') shift('from', fromSide, wrap === 'left' ? -1 : direction);
    if (local || wrap === 'right') shift('to', toSide, wrap === 'right' ? 1 : -direction);
  }
  // Two spread faces can put a same-rank connection in opposite slots.
  // A receiver with a free vertical margin can follow the upstream port
  // without disturbing the spacing on either of its faces.
  const sinks = new Set([...lanes].filter(([, track]) => !track.wrap && (track.reach || track.approach))
    .map(([f]) => f.to));
  for (const id of sinks) {
    const sink = nodes.get(id);
    const inputs = flows.filter(f => f.to === id);
    const level = inputs.filter(f => !lanes.has(f) && nodes.get(f.from).cy === sink.cy);
    if (level.length !== 1) continue;
    const pair = ports.get(level[0]);
    if (!pair?.from || !pair.to) continue;
    const dy = pair.from[1] - pair.to[1];
    if (!dy || Math.abs(dy) > spacing) continue;
    if ([...nodes.values()].some(n => n !== sink && n.stage === sink.stage
      && Math.abs(n.cy - sink.cy - dy) < (n.height + sink.height) / 2 + layout.trackGap)) continue;
    sink.y += dy;
    sink.cy += dy;
    for (const f of flows) {
      const pair = ports.get(f);
      if (f.to === id && pair?.to) pair.to[1] += dy;
      if (f.from === id && pair?.from) pair.from[1] += dy;
    }
  }
}
