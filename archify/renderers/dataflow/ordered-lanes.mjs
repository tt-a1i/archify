import { layout, rowTops } from './dataflow-layout.mjs';
import { crossedFan, relayDiagonals } from './dataflow-tracks.mjs';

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

// Route one diagonal around the nearer end of the pipeline. Prefer
// straight main paths, then the inner diagonal. At the inlet put the
// branching receiver above the through lane.
function fanChoices(fan, { flows, stages }, { forward, stage, skips }) {
  const from = stage.get(fan[0].from), to = stage.get(fan[0].to);
  const left = from <= stages.length - 1 - to;
  const opposite = edge => fan.find(f => f.from !== edge.from && f.to !== edge.to);
  const cost = f => f.variant === 'emphasis' ? 2 : opposite(f).variant === 'emphasis' ? 1 : 0;
  const degree = f => from === 0 ? flows.filter(g => g.from === f.to).length : 0;
  const choices = [...fan].sort((a, b) => cost(a) - cost(b) || degree(b) - degree(a) || compareFlows(a, b))
    .map(over => ({
      over, rim: left ? over.to : over.from,
      // A sink above the lower receiver leaves a free right flank,
      // even when the two straight pairs need no row constraints.
      flank: !left && !forward.some(f => f.from === opposite(over).to) ? to : undefined,
    }));

  // A passing wire or a third card can separate the two straight pairs
  // even on an inversion-free cut. Try keeping them in the top two rows.
  const rimStage = left ? to : from;
  if (!skips && [...stage.values()].filter(i => i === rimStage).length === 2) return choices;
  const anchored = choices.map(choice => {
    const { over } = choice;
    const inner = opposite(over);
    return { ...choice, fanRows: left ? diagonalRows(inner, over) : diagonalRows(over, inner) };
  });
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

// The upper route rounds the occupied inlet of an interior fan, or
// the outlet spanned by a return. Keep the remaining diagonals in
// their row gaps and give the outer rows a single turn where possible.
function upperTrack({ over, rim, flank }, forward, lanes, { ranks, stage, peak, first, pitch }) {
  const inlet = stage.get(over.from), outlet = stage.get(over.to);
  const fan = inlet < outlet;
  const through = flank === undefined && outlet > inlet + 1;
  // The lower receiver can itself feed the top row of the next stage.
  // Keep its departure inside the returning elbow, on a separate rail.
  const nested = fan && rim === over.from && flank === undefined && forward.find(f => f.from === over.to
    && stage.get(f.to) === outlet + 1 && ranks.get(f.to) === 0);
  if (inlet === 0) {
    lanes.set(over, { wrap: 'left', flank: 0, fromSide: 'left', toSide: 'top', reach: layout.portInset });
  } else if (fan) {
    const middle = first + pitch;
    const track = { wrap: rim === over.to ? 'left' : 'right', flank, fromSide: 'top', toSide: 'top', y: middle };
    if (nested) {
      track.target = Infinity;
      track.y += layout.trackGap / 2;
      lanes.set(nested, { fromSide: 'top', toSide: 'bottom', y: middle - layout.trackGap / 2 });
    }
    lanes.set(over, track);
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
    const atFan = Math.min(from, to) === inlet || (through && (from === outlet || to === outlet));
    if (fan && atFan && Math.abs(from - to) === 1 && Math.abs(a - b) === 2) {
      lanes.set(flow, { fromSide: side(b - a), toSide: side(a - b), y: first + pitch * (a + b) / 2 });
    } else if ((!fan || nested) && to === from + 1 && outer(a) !== outer(b)) {
      // Keep the middle row's horizontal ports free for the through path.
      lanes.set(flow, elbow(b - a, nested ? outer(b) : outer(a)));
    }
  }
}

export function* orderedGrids(dataflow, measureNode, prior) {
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
    yield lanes.size ? { rows, lanes, over, outlet } : { rows, outside: freeFlank(layers, stage, lateral, forward) };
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

export function alignLanePorts(lanes, flows, nodes, ports, spacing) {
  // On a local bypass, move free vertical ports toward their turn.
  // When the return shares a top face with an outgoing branch, shift
  // the inner elbows too so they clear the two spread ports.
  const outer = [...lanes.values()].find(track => track.wrap);
  const local = outer?.flank !== undefined;
  for (const [flow, { wrap, fromSide, toSide }] of lanes) {
    const align = local || (!wrap && outer?.target === Infinity);
    if (!align && (!wrap || fromSide !== 'top' || toSide !== 'top')) continue;
    function shift(end, side, sign) {
      const pair = ports.get(flow);
      if (pair?.[end] || (side !== 'top' && side !== 'bottom')) return;
      const node = nodes.get(flow[end]);
      const y = side === 'top' ? node.y : node.y + node.height;
      const offset = local ? node.width / 2 - layout.portInset : node.width / 4;
      ports.set(flow, { ...pair, [end]: [node.cx + sign * offset, y] });
    }
    const direction = Math.sign(nodes.get(flow.to).cx - nodes.get(flow.from).cx);
    if (align || wrap === 'left') shift('from', fromSide, wrap === 'left' ? -1 : direction);
    if (align || wrap === 'right') shift('to', toSide, wrap === 'right' ? 1 : -direction);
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
