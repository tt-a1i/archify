import { layout, rowTops } from './dataflow-layout.mjs';
import { interiorFan } from './dataflow-tracks.mjs';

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
function orderLayers(columns, steps, { returns, leaves, wrap, parent, over, rim, search }) {
  let states = [{ layers: [], cost: 0 }];
  for (const [i, column] of columns.entries()) {
    const next = new Map(), n = column.length;
    if (!n || n > maxLayerSize) return;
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
          if (wrap && i === 0 && row[1] !== parent) return;
          if (wrap && row.includes(wrap) && row[0] !== wrap) return;
          // Compact away from the outer approach, then reflect the ranks.
          if (rim && row.includes(rim) && row.at(-1) !== rim) return;
          if (leaves.some(f => row.includes(f.to) && row.indexOf(f.to) !== row.indexOf(f.from) + 1)) return;
          next.set(key, { cost: score, layers: [...layers, [...top, ...row, ...bottom]] });
          return;
        }
        for (let j = 0; j < n; j++) {
          if (!(mask & (1 << j))) continue;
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
function assignRanks(layers, wrap, returns, forward, feedback) {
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
  if (feedback) join(feedback.from, feedback);
  function compact() {
    const ranks = new Map(vertices.map(v => [v, 0]));
    for (let i = 0; i < vertices.length; i++) {
      let moved = false;
      for (const [a, b, d] of gaps) {
        if (ranks.get(a) + d <= ranks.get(b)) continue;
        ranks.set(b, ranks.get(a) + d);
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
  // either end independently. Never increase the required height.
  const span = f => Math.abs(ranks.get(f.from) - ranks.get(f.to));
  const links = forward.filter(f => f !== wrap && !returns.has(f));
  links.sort((a, b) => Number(ranks.has(a)) - Number(ranks.has(b)) || span(a) - span(b));
  for (const f of links) align(f.from, f.to, ranks.has(f) ? f : undefined);
  for (const f of vertices) {
    if (!isLane(f) || f === wrap || f === feedback) continue;
    if (!returns.has(f)) align(f.to, f);
    align(f.from, f);
  }
  return ranks;
}

function throughTracks(forward, ranks, returns, wrap, pitch, first) {
  const y = v => first + pitch * ranks.get(v);
  const side = (dy, facing) => dy < 0 ? 'top' : dy > 0 ? 'bottom' : facing;
  const lanes = new Map();
  for (const flow of forward) {
    const { from, to } = flow;
    if (flow === wrap) {
      lanes.set(flow, { fromSide: 'bottom', toSide: 'left', source: -Infinity, wrap: 'left', y: y(from) + pitch });
      continue;
    }
    if (!ranks.has(flow)) {
      // A shorter branch nested under a departing skip needs its own
      // turn beyond the skip's track, or it would cut across the fork.
      if (Math.abs(y(from) - y(to)) > pitch && forward.some(g => g.from === from && g !== wrap
        && ranks.has(g) && (y(g) - y(from)) * (y(g) - y(to)) < 0)) {
        const mid = y(to) + Math.sign(y(from) - y(to)) * pitch;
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

// Free one edge from the cuts only if one endpoint can be exposed
// on the top row. A long return rounds the downstream end of a fork.
// In a complete fan, prefer to leave the emphasized connections inside.
function laneChoices(dataflow, prior, forward, span, stage) {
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
  const fan = interiorFan(prior, dataflow);
  if (fan) {
    // Round the nearer end of the pipeline. On the right the upper
    // approach leaves the source instead of entering the destination.
    const left = stage.get(fan[0].from) <= last - stage.get(fan[0].to);
    return fan.sort((a, b) => Number(a.variant === 'emphasis') - Number(b.variant === 'emphasis')
      || compareFlows(a, b)).map(over => ({ over, rim: left ? over.to : over.from }));
  }
  if (forward.some(f => span(f) < 0)) return [];
  const choices = [{}];
  const remote = forward.filter(f => stage.get(f.to) === last && span(f) > 1);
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
function upperTrack({ over, rim }, forward, lanes, { ranks, stage, peak, first, pitch }) {
  const fan = stage.get(over.from) < stage.get(over.to);
  lanes.set(over, fan
    ? { wrap: rim === over.to ? 'left' : 'right', fromSide: 'top', toSide: 'top', y: first + pitch }
    : { wrap: 'right', fromSide: 'right', toSide: 'top' });
  const outer = rank => rank === 0 || rank === peak;
  for (const flow of forward) {
    const from = stage.get(flow.from), to = stage.get(flow.to);
    const a = ranks.get(flow.from), b = ranks.get(flow.to);
    if (a === b || lanes.has(flow)) continue;
    const fromSide = a < b ? 'bottom' : 'top', toSide = a < b ? 'top' : 'bottom';
    if (fan) {
      if (Math.min(from, to) === stage.get(over.from) && Math.abs(from - to) === 1 && Math.abs(a - b) === 2) {
        lanes.set(flow, { fromSide, toSide, y: first + pitch * (a + b) / 2 });
      }
    } else if (to === from + 1 && outer(a) !== outer(b)) {
      lanes.set(flow, outer(a) ? { fromSide, toSide: 'left' } : { fromSide: 'right', toSide });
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
  const search = { limit: skips && prior.crossings > 1 ? 1 : 0, remaining: maxPrefixes };
  for (const choice of laneChoices(dataflow, prior, links, span, stage)) {
    if (search.remaining <= 0) return;
    const { returns = new Set(), wrap, over, rim } = choice;
    const feedback = over && span(over) < 0 ? over : undefined;
    if (over) search.limit = 0;
    const forward = links.filter(f => f !== over);
    const columns = stages.map((_, i) => nodes.filter(n => n.stage === i).map(n => n.id).sort(compare));
    const steps = columns.map(() => []);
    if (wrap) columns[0].push(wrap);
    for (const f of links) {
      if (f === over && !feedback) continue;
      // Only the order at the cut is undirected. Keep the real flow
      // for ports, labels and arrowheads.
      if (span(f) === -1) {
        steps[stage.get(f.from)].push([f.to, f.from]);
        continue;
      }
      // The outbound leg of a return still competes for space through
      // every stage on its way to the right edge.
      const end = f === feedback ? columns.length : stage.get(f.to);
      let a = wrap === f ? f : f.from;
      for (let i = wrap === f ? 1 : stage.get(f.from) + 1; i <= end && i < columns.length; i++) {
        if (i !== end) columns[i].push(f);
        else if (returns.has(f)) break;
        const b = i === end ? f.to : f;
        steps[i].push([a, b]);
        a = b;
      }
    }
    const layers = orderLayers(columns, steps, { ...choice, returns, leaves, search });
    if (!layers) continue;
    const ranks = assignRanks(layers, wrap, returns, forward, feedback);
    if (!ranks) continue;
    const peak = Math.max(...ranks.values());
    // A reflection preserves every adjacent inversion. Prefer the
    // orientation in which lateral transfers read from top to bottom.
    if (over || (!skips && lateral.reduce((sum, f) => sum + ranks.get(f.to) - ranks.get(f.from), 0) < 0)) {
      for (const [id, rank] of ranks) ranks.set(id, peak - rank);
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
    const lanes = throughTracks(forward, ranks, returns, wrap, pitch, first.cy);
    if (over) upperTrack(choice, forward, lanes, { ranks, stage, peak, first: first.cy, pitch });
    yield lanes.size ? { rows, lanes, over } : { rows, outside: freeFlank(layers, stage, lateral, forward) };
  }
}

export function laneVia({ y, reach, wrap, fromSide, toSide }, start, end, nodes, gap) {
  if (wrap) {
    const boxes = [...nodes.values()];
    const x = wrap === 'left' ? Math.min(...boxes.map(n => n.x)) - layout.trackGap
      : Math.max(...boxes.map(n => n.x + n.width)) + layout.trackGap;
    if (toSide === 'left') return [[start[0], y], [x, y], [x, end[1]]];
    const top = Math.min(start[1], end[1]) - gap;
    if (fromSide === 'right') return [[x, start[1]], [x, top], [end[0], top]];
    return wrap === 'left'
      ? [[start[0], y], [x, y], [x, top], [end[0], top]]
      : [[start[0], top], [x, top], [x, y], [end[0], y]];
  }
  const via = fromSide === 'right' ? [] : [[start[0], toSide === 'left' ? end[1] : y]];
  if (reach) via.push([end[0] + reach, fromSide === 'right' ? start[1] : y], [end[0] + reach, end[1]]);
  else if (toSide !== 'left') via.push([end[0], fromSide === 'right' ? start[1] : y]);
  return via;
}

export function alignLanePorts(lanes, flows, nodes, ports, spacing) {
  // The two diagonals turn in opposite directions in the same gap.
  // Offset the outer elbow on a free face, preserving any shared slots.
  for (const [flow, { wrap, fromSide, toSide }] of lanes) {
    if (!wrap || fromSide !== 'top' || toSide !== 'top') continue;
    const end = wrap === 'left' ? 'from' : 'to';
    const pair = ports.get(flow), node = nodes.get(flow[end]);
    if (pair?.[end]) continue;
    const offset = (wrap === 'left' ? -1 : 1) * node.width / 4;
    ports.set(flow, { ...pair, [end]: [node.cx + offset, node.y] });
  }
  // Two spread faces can put a same-rank connection in opposite slots.
  // A terminal with a free vertical margin can follow the upstream port
  // without disturbing the spacing on either of its faces.
  const sinks = new Set([...lanes].filter(([, track]) => track.reach).map(([f]) => f.to));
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
    for (const f of inputs) {
      const point = ports.get(f)?.to;
      if (point) point[1] += dy;
    }
  }
}
