import { boundaryHierarchy, connectionPlan, depthFirstOrder } from './automatic-placement.mjs';

const landscapeRows = 4;
const entryLanes = [0, 1, 2, 3];
const wideEntryLanes = [0, 1, 2, 3, 4];
const pipelineRows = 3;

// Keep the layout search independent of declaration order. Start with
// real sources. When a feedback loop reaches every source, use the
// highlighted path to distinguish a caller from its downstream peers.
export function layeredGraph(arch, { offsets }) {
  const main = arch.connections.filter(edge => edge.variant === 'emphasis');
  if (offsets || !arch.boundaries?.length || !main.length) {
    return { graph: architectureGraph(arch), connections: arch.connections };
  }
  function ordered(components, { allowPipeline = false } = {}) {
    const connections = connectionPlan({ ...arch, components }, arch.connections, true).map(p => p.relation);
    const graph = architectureGraph({ ...arch, components, connections });
    // Ordering can change which of two tied terminal frames comes first.
    const entry = graph && frameEntry(graph);
    if (!entry || (entry.pipeline && !allowPipeline)) return { graph, connections };
    const entryPlans = frameEntryRanks(graph, entry).filter(([, ranks]) => ranks);
    // Only a pipeline needs to fit before its ordering can seed other layouts.
    if (entry.pipeline && !entryPlans.length) return;
    return { graph, connections, entryPlans };
  }
  const ranked = entryComponents(arch);
  if (ranked) {
    const plan = ordered(ranked, { allowPipeline: true });
    if (plan) return plan;
  }
  const incoming = new Set(arch.connections.map(e => e.to));
  const starts = new Set(arch.connections.map(e => e.from).filter(id => !incoming.has(id)));
  if (!starts.size) for (const { from } of main) {
    if (!main.some(e => e.to === from)) starts.add(from);
  }
  return ordered([...arch.components].sort((a, b) =>
    starts.has(b.id) - starts.has(a.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
}

// A frame occupies consecutive ranks. Unframed callers and dependencies can
// then sit immediately above and below it, facing the services they use.
function regions(nodes, root, callers) {
  if (!nodes.some(n => n.frame)) return [nodes];
  const above = [], below = [];
  for (const node of nodes) {
    if (node.frame) continue;
    const calls = node.out.filter(peer => peer.frame).length;
    const receives = node.in.filter(peer => peer.frame).length;
    // Replies from several services can outnumber the highlighted request.
    const source = callers.includes(node) || calls > receives
      || (calls === receives && node.out.length && (!node.in.length || node.out[0].index > node.index));
    (source ? above : below).push(node);
  }
  // Rank only siblings against one another. Direct members form one
  // sibling alongside the child subtrees, even in a deeply nested frame.
  function subtree(parent) {
    const children = parent.children.filter(child => child.children).map(subtree);
    const direct = parent.children.filter(child => !child.children);
    if (parent !== root && direct.length) children.push([direct]);
    const ranked = children.map(groups => {
      const members = new Set(groups.flat());
      const external = peer => peer.frame && !members.has(peer);
      let priority = 0;
      for (const node of members) priority += node.out.filter(external).length - node.in.filter(external).length;
      return { groups, priority, first: members.has(nodes[0]) };
    });
    ranked.sort((a, b) => b.first - a.first || b.priority - a.priority
      || a.groups[0][0].index - b.groups[0][0].index);
    return ranked.flatMap(child => child.groups);
  }
  return [above, ...subtree(root), below].filter(group => group.length);
}

export function architectureGraph(arch) {
  const frames = arch.boundaries ?? [];
  const byId = new Map(arch.components.map(({ id }, index) => [id, { id, index, in: [], out: [] }]));
  if (byId.size !== arch.components.length) return;
  const root = boundaryHierarchy(frames, byId, { strict: true });
  if (!root) return;
  for (const node of byId.values()) node.frame = node.parent.frame;
  const links = [], directed = [];
  for (const edge of arch.connections) {
    const a = byId.get(edge.from), b = byId.get(edge.to);
    if (!a || !b || a === b) return;
    directed.push({ a, b, main: edge.variant === 'emphasis' });
    if (!a.out.includes(b)) {
      a.out.push(b);
      b.in.push(a);
    }
    const weight = edge.variant === 'emphasis' ? 3 : 1;
    const other = links.find(link => link.a === a && link.b === b || link.a === b && link.b === a);
    if (other) {
      other.repeated++;
      other.main ||= weight > 1;
      other.direction += other.a === a ? weight : -weight;
      if (other.a === b) other.reciprocal = true;
    } else links.push({ a, b, repeated: 0, reciprocal: false, main: weight > 1, direction: weight });
  }
  const nodes = [...byId.values()];
  for (const n of nodes) {
    n.source = !n.in.length && n.out.length > 0;
    n.sink = !n.out.length && n.in.length > 0;
    n.externalInputs = n.in.filter(p => p.frame !== n.frame).length;
  }
  const main = directed.filter(link => link.main);
  const entries = nodes.filter(n => main.some(e => e.a === n) && !main.some(e => e.b === n));
  const callers = entries.filter(n => !n.frame && main.some(({ a, b }) => a === n && b.frame));
  return {
    nodes, links, directed, main, entries, groups: regions(nodes, root, callers),
    nested: nodes.some(n => n.parent.parent?.frame),
    hasCallbacks: callers.some(n => n.in.some(peer => peer.frame)),
  };
}

// Two callers of the same pair of services cannot both run straight down
// to both services. Split the services above and below the callers instead.
// Their common sink can then receive both paths around the outside.
export function splitPairRanks({ nodes }) {
  for (const sink of nodes) {
    if (!sink.sink || sink.in.length !== 2) continue;
    const [upper, lower] = sink.in;
    const callers = upper.in.filter(n => lower.in.includes(n)).sort((a, b) => a.index - b.index);
    if (callers.length !== 2) continue;
    const [left, right] = callers;
    const middle = [...left.in, left, right, ...right.in, sink];
    if (middle.length + 2 !== nodes.length || new Set([upper, lower, ...middle]).size !== nodes.length) continue;
    const place = ({ id, frame }, x) => ({ id, frame, x });
    // Splitting the two inputs around the handlers would enclose the
    // handlers in their clients' frame. Alternate callers and services
    // instead, leaving only the closing link to go around the store.
    if (left.in.length === 1 && right.in.length === 1 && left.in[0].frame
        && left.in[0].frame === right.in[0].frame && left.in[0].frame !== left.frame) {
      return [
        [place(left.in[0], 0), place(right.in[0], 2)],
        [left, upper, right, lower].map(place),
        [place(sink, 2)],
      ];
    }
    const x = middle.indexOf(right);
    return [[place(upper, x)], middle.map(place), [place(lower, x)]];
  }
}

// A standalone sink used by both the entry and service bands can sit
// beside the callers. Otherwise the direct write cuts through the entire
// service frame. Keep the two writers on that flank and their peers nearby.
export function sharedSinkRanks({ groups, nested }, cols) {
  if (nested || groups.length < 3 || groups.some(row => !row[0]?.frame || row.length > cols)) return;
  const [callers, services, ...rest] = groups;
  if (callers.length >= cols) return;
  const single = rest.find(row => row.length === 1 && row[0].sink
    && row[0].in.some(n => callers.includes(n)) && row[0].in.some(n => services.includes(n))
    && row[0].in.every(n => callers.includes(n) || services.includes(n)));
  if (!single) return;
  const writers = single[0].in;
  const priority = n => writers.includes(n) ? 2 : Number(writers.some(w => w.frame === n.frame
    && (n.in.includes(w) || n.out.includes(w))));
  const byWriter = (a, b) => priority(a) - priority(b);
  const rows = [[...callers].sort(byWriter).concat(single), [...services].sort(byWriter),
    ...rest.filter(group => group !== single)];
  const columns = new Map();
  // Start each downstream band in the order of the services feeding it.
  const parent = n => Math.min(cols, ...n.in.map(p => columns.get(p) ?? cols));
  return rows.map((row, rank) => {
    const ordered = rank < 2 ? row : [...row].sort((a, b) => parent(a) - parent(b));
    return ordered.map((node, i) => {
      const x = i + (cols - row.length) / 2;
      columns.set(node, x);
      return { id: node.id, frame: node.frame, x };
    });
  });
}

function byDegree(a, b, tie = 0) {
  return b.out.length - a.out.length || b.in.length - a.in.length || tie || a.id.localeCompare(b.id);
}

// Mixed bands have no designated entry frame. Start with the busiest
// outside callers and give loose sinks the spare slots beside their peers.
function mixedBands({ nodes, groups }, maxCols) {
  const services = [], sinks = [];
  for (const group of groups) {
    if (!group[0].frame) continue;
    const bands = group.every(n => n.sink) ? sinks : services;
    bands.push([...group].sort(byDegree));
  }
  // A component declared first can promote its whole frame in regions().
  // Pack the smallest independent frames first regardless of that order.
  sinks.sort((a, b) => a.length - b.length || byDegree(a[0], b[0]));
  if (sinks.length < 2 || sinks[0].length + sinks[1].length > maxCols) return;
  const peers = nodes.filter(n => !n.frame).sort(byDegree);
  return [peers.filter(n => !n.sink), ...services, ...sinks, ...peers.filter(n => n.sink).map(n => [n])].filter(row => row.length);
}

// Independent sibling frames can share a tier. Give a branching frame
// only as many rows as it needs, then let the usual exchange pass align
// the dependencies with their callers.
export function packedFrameRanks(graph, maxCols, { clearSpans = false } = {}) {
  if (graph.nested || graph.groups.length < 2 || graph.groups.some(group => !group.length)) return;
  const mixed = graph.groups.some(group => !group[0].frame);
  const bands = mixed ? mixedBands(graph, maxCols) : graph.groups.map(group => [...group].sort(byDegree));
  if (!bands) return;
  const groups = [];
  for (const group of bands) {
    const previous = groups.at(-1);
    if (previous && previous.length + group.length <= maxCols
        && (!mixed || previous.every(n => n.sink) && group.every(n => n.sink))
        && !group.some(n => [...n.in, ...n.out].some(peer => previous.includes(peer)))) {
      previous.push(...group);
    } else groups.push([...group]);
  }
  if (groups.length === bands.length) return;
  // Drop spare columns only when every band keeps its minimum row count.
  const cols = Math.max(...groups.map(group => {
    const height = Math.ceil(group.length / maxCols);
    return Math.ceil(group.length / height);
  }));
  // Keep the callers of a shared terminal tier close to it. Skipping a
  // service row forces their transfers through another branch's fan-out.
  const siblings = groups.filter(group => group.some(n => n.frame !== group[0].frame));
  const packedSinks = new Set(siblings.filter(group => group.every(n => n.sink)).flat());
  function eligible() {
    // Each merged group fits one row. A frame cannot surround a sibling.
    for (const group of siblings) {
      const row = [...group].sort((a, b) => a.x - b.x);
      const runs = row.filter((n, i) => n.frame && (!i || n.frame !== row[i - 1].frame));
      if (new Set(runs.map(n => n.frame)).size !== runs.length) return false;
    }
    return true;
  }
  const nodes = mixed ? groups.flat() : graph.nodes;
  return compactRanks({ ...graph, nodes, groups, packedSinks }, cols, 0, 2, 0, { eligible, clearSpans: clearSpans || mixed });
}

function inLinkBounds(a, b, p) {
  return p !== a && p !== b && (a.x - p.x) * (b.x - p.x) <= 0 && (a.y - p.y) * (b.y - p.y) <= 0;
}

function side(a, b, p) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

// Compare cheap projections before doing any text layout or routing. Give
// priority to a visible entry, forward edges and uncluttered short spans.
// A straight shot through a third card will need at least two extra turns.
// In a tight arrangement, anchor the first caller to the leading
// edge and keep emphasized paths as close to straight as possible.
function cost({ nodes, links, packedSinks }, cols, flow, anchor = false) {
  let total = 0;
  for (const n of nodes) {
    if (n.source) total += (25 + n.out.length * 8) * n.y;
    total += Math.abs(2 * n.x + 1 - cols) * 4;
    if (n === nodes[0]) {
      if (!n.sink) total += (anchor ? 190 : 85) * n.y;
      total += n.x * (anchor ? 40 : 8);
    }
  }
  for (let i = 0; i < links.length; i++) {
    const { a, b, repeated, reciprocal, main } = links[i];
    const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    const span = dx * 1.6 + dy;
    total += span * (11 + repeated * 5) + span * span * 1.5;
    if (dy > 1 && packedSinks?.has(b)) total += 85 * (dy - 1);
    if (dx && dy) total += 8;
    if (anchor && main && !reciprocal) total += (span - 1) * 32 + (dx && dy ? 25 : 0);
    if (repeated > 0) total += (dx + dy - 1) * 140 * repeated + (dx && cols > 4 ? 65 : 0);
    if (repeated > 1 && dy && cols <= 4) total += 240;
    if (!reciprocal) {
      const backward = a.y > b.y ? 110 : a.y === b.y ? (a.x > b.x ? 94 : cols > 4 ? 42 : 26) : 0;
      total += backward * flow * (main ? 1.6 : 1);
    }
    if (dx > 1 || dy > 1) {
      for (const p of nodes) {
        if (!inLinkBounds(a, b, p)) continue;
        const area = Math.abs(side(a, b, p));
        if (!area) total += 85;
        else if (area < 0.4 * span) total += 17;
      }
    }
    for (let j = 0; j < i; j++) {
      const { a: u, b: v } = links[j];
      if (side(a, b, u) * side(a, b, v) < 0 && side(u, v, a) * side(u, v, b) < 0) total += 170;
    }
  }
  return total;
}

function cells(items, lanes, height, start) {
  return Array.from({ length: lanes.length * height }, (_, i) => {
    const node = items[i] ?? {};
    node.x = lanes[i % lanes.length];
    node.y = start + Math.floor(i / lanes.length);
    return node;
  });
}

function frameBands(groups, lanes, extra, start = 0) {
  return groups.map(group => {
    const count = Math.ceil(group.length / lanes.length);
    const dense = group.length >= 4 && group.length / count > 0.6 * lanes.length;
    const height = count + (dense && (group[0].frame || groups.length === 1) ? extra : 0);
    const band = cells(group, lanes, height, start);
    start += height;
    return band;
  });
}

function byExternalInputs(a, b, tie = 0) {
  return b.externalInputs - a.externalInputs || byDegree(a, b, tie);
}

// The first node carries the upper-left preference in the exchange cost.
function withEntry(graph, entry) {
  return entry ? { ...graph, nodes: [entry, ...graph.nodes.filter(n => n !== entry)] } : graph;
}

// Contract disjoint frames and cancel traffic in opposite directions
// before sorting. A busy dispatcher can have more outgoing links than
// its caller. Only incoming links from *remaining* frames block a rank.
function orderedFrames({ groups, links, nodes, main }, tie = () => 0) {
  const pending = groups.filter(row => row[0].frame);
  if (pending.length > landscapeRows) return [];
  const incoming = new Map(pending.map(row => [row[0].frame, new Map()]));
  function add(from, to, weight) {
    if (!from || !to || from === to) return;
    incoming.get(to).set(from, (incoming.get(to).get(from) ?? 0) + weight);
    incoming.get(from).set(to, (incoming.get(from).get(to) ?? 0) - weight);
  }
  for (const { a, b, direction } of links) add(a.frame, b.frame, direction);
  for (const n of nodes) {
    if (n.frame) continue;
    for (const a of n.in) for (const b of n.out) add(a.frame, b.frame, 1);
  }
  const rows = [];
  const inputs = row => row.reduce((sum, n) => sum + n.externalInputs, 0);
  // Among equally busy peers, start with the side branches and work
  // toward the main path. Keep callers of a common gateway together.
  const highlighted = new Set(main.flatMap(({ a, b }) => [a, b]));
  const proximity = n => Number(highlighted.has(n)) + Number(n.out.some(p => highlighted.has(p)));
  while (pending.length) {
    // Keep a shared sink near its callers when two bands become ready
    // together. Break a cycle at the least costly return.
    const weight = ([n]) => pending.reduce((sum, [other]) =>
      sum + Math.max(0, incoming.get(n.frame).get(other.frame) ?? 0), 0);
    pending.sort((a, b) => weight(a) - weight(b) || inputs(b) - inputs(a) || a[0].index - b[0].index);
    rows.push([...pending.shift()].sort((a, b) => byExternalInputs(a, b, proximity(a) - proximity(b) || tie(a, b))));
  }
  return rows;
}

// When all traffic between frames goes through one service, put its
// busiest request/reply peers on opposite faces. Stacking those frames
// makes their return paths compete for the same outside track.
export function hubFrameRanks(graph) {
  if (graph.nested || graph.groups.some(row => !row[0].frame)) return;
  // Seed each band with the least dependent cards first, independent of
  // the order in which the components were declared.
  const groups = graph.groups.map(row => [...row].sort((a, b) => byExternalInputs(b, a)));
  const traffic = graph.links.filter(({ a, b }) => a.frame !== b.frame);
  const hub = groups.find(([n]) => traffic.every(({ a, b }) => a.frame === n.frame || b.frame === n.frame));
  if (!hub) return;
  const replies = ([n]) => traffic.filter(({ a, b, reciprocal }) =>
    reciprocal && (a.frame === n.frame || b.frame === n.frame)).length;
  const [left, right, ...others] = groups.filter(row => row !== hub).sort((a, b) => replies(b) - replies(a));
  if (!right || !replies(right)) return;
  const middle = entryLanes.slice(1, -1);
  const height = Math.max(left.length, right.length, Math.ceil(hub.length / middle.length));
  const top = others.length;
  if (height + top > landscapeRows || others.some(row => row.length > entryLanes.length)) return;
  const bands = frameBands(others, entryLanes, 0);
  bands.push(cells(hub, middle, height, top), cells(left, [0], height, top), cells(right, [entryLanes.at(-1)], height, top));
  return exchangeRanks(withEntry(graph, primaryEntry(graph)), bands, entryLanes.length, 1, 0, { anchor: true });
}

// A full service row has no spare cell for its upstream path. Reserve
// the approach first and let the smaller downstream frames share rows
// with their relays, keeping their enclosures disjoint.
export function approachRanks(graph) {
  const start = primaryEntry(graph);
  if (!start?.source || start.frame || graph.nested) return;
  const path = mainChain(start, graph.main);
  const depth = path.findIndex(n => n.frame);
  const cols = entryLanes.length;
  if (depth < 1 || depth > cols) return;
  const [first, ...rest] = orderedFrames(graph);
  if (first?.length !== cols || !first.includes(path[depth])) return;
  const entry = path.slice(0, depth);
  const loose = graph.nodes.filter(n => !n.frame && !entry.includes(n)).sort(byExternalInputs);
  const tail = [...rest.flat(), ...loose];
  const height = Math.ceil(tail.length / cols);
  if (!height || height + 2 > landscapeRows) return;
  cells(entry, entryLanes, 1, 0);
  const bands = [cells(first, entryLanes, 1, 1), cells(tail, entryLanes, height, 2)];
  return exchangeRanks(withEntry(graph, start), bands, cols, 0.5, 2, {
    anchor: true, entryRow: true, eligible: separateFrames(tail),
  });
}

// Use one row per frame and exchange loose cards in the spare columns.
// A relay between frames gets a row between its callers and consumers.
export function flowFrameRanks(graph, cols, { relaxed = false } = {}) {
  const frames = orderedFrames(graph);
  if (frames.length < 3 || frames.some(row => row.length > cols)) return;
  const loose = graph.nodes.filter(n => !n.frame).sort(byExternalInputs);
  const lanes = Array.from({ length: cols }, (_, i) => i);
  const frameIndex = new Map(frames.map((row, i) => [row[0].frame, i]));
  const destinations = [];
  for (const n of loose) {
    // A relay can reply to a caller and forward to another card in the same frame.
    const firstCaller = Math.min(...n.in.map(p => frameIndex.get(p.frame) ?? Infinity));
    const down = n.out.filter(p => !n.in.includes(p)).map(p => frameIndex.get(p.frame))
      .filter(i => i !== undefined && i > firstCaller);
    if (down.length) destinations.push(Math.min(...down));
  }
  const relayRows = new Set(destinations);
  const sharedRow = relayRows.size < destinations.length;
  if (relaxed && !sharedRow) return;
  const bands = [], free = [];
  let y = 0, previous;
  for (const [i, row] of frames.entries()) {
    if (i && relayRows.has(i)) {
      free.push(...cells([], lanes, 1, y++));
    }
    // When two sibling sink frames need interleaved inputs, the later
    // frame can take the outside lanes left open by the centered one.
    // When a band widens by a column, grow to the right of its callers.
    const offset = (cols - row.length) / 2;
    const start = i && frames[i - 1].length < row.length ? Math.ceil(offset) : Math.floor(offset);
    const sink = row.every(n => n.sink);
    const inside = sink && previous && previous.length + row.length === cols
      ? lanes.filter(x => !previous.includes(x)) : lanes.slice(start, start + row.length);
    const outside = lanes.filter(x => !inside.includes(x));
    bands.push(cells(row, inside, 1, y));
    free.push(...cells([], outside, 1, y++));
    previous = sink ? inside : undefined;
  }
  if (free.length < loose.length || y > landscapeRows) return;
  if (loose.length) bands.push(free.map((slot, i) => Object.assign(loose[i] ?? {}, slot)));
  // When relays share a tier, a bypass around a sibling can cut
  // through both dispatch lanes before they reach the worker.
  // If that search cannot route, try a different exchange order
  // and let the router decide which spans can take a detour.
  return exchangeRanks(withEntry(graph, graph.entries[0]), bands, cols, 0.5, relaxed ? 2 : 0,
    { anchor: true, clearSpans: sharedRow && !relaxed });
}

// A fork reaching different frames can end up behind its caller when
// the sinks share columns. Open one more lane on the forward side of
// the caller, carrying the separation down through the receiving tiers.
export function forwardForkRanks({ main }, rows) {
  for (const { a, b } of main) {
    if (!a.frame || a.frame !== b.frame) continue;
    const targets = new Set(b.out.map(n => n.frame).filter(f => f && f !== b.frame));
    if (targets.size < 2) continue;
    const tier = rows.findIndex(row => row.some(n => n.id === a.id));
    const x = rows[tier].find(n => n.id === a.id).x;
    if (!rows[tier].some(n => n.id === b.id && n.x < x)) continue;
    return rows.map((row, i) => i < tier ? row : row.map(n => {
      if (n.id === b.id) return { ...n, x: x + 1 };
      return n.id !== a.id && n.x >= x ? { ...n, x: n.x + 1 } : n;
    }).sort((u, v) => u.x - v.x));
  }
}

// Parallel requests to one destination still describe a single step.
function mainChain(start, main) {
  const path = [start];
  while (true) {
    const next = main.filter(e => e.a === path.at(-1));
    if (!next.length || next.some(e => e.b !== next[0].b) || path.includes(next[0].b)) return path;
    path.push(next[0].b);
  }
}

// With an independent service band, the callers and the consumers can
// face opposite sides of the same frame. Keep the longest uninterrupted
// entry chain on the left, stopping at the first fork, merge or frame.
export function throughFrameRanks(graph) {
  const { nodes, main, entries } = graph;
  const frame = nodes.filter(n => n.frame);
  const height = frame.length;
  if (height < 2 || height > landscapeRows || frame.some(n => n.out.some(p => p.frame))) return;
  const sinks = nodes.filter(n => n.sink && !n.frame && n.in.every(p => p.frame));
  if (!sinks.length || sinks.length > height) return;
  const paths = entries.filter(n => !n.frame).map(start => {
    const path = mainChain(start, main).slice(0, height);
    const stop = path.findIndex((n, i) => n.frame || main.some(e => e.b === n && e.a !== path[i - 1]));
    return stop < 0 ? path : path.slice(0, stop);
  });
  const [entry] = paths.sort((a, b) => b.length - a.length);
  if (!entry || entry.length < 2) return;
  const peers = nodes.filter(n => !n.frame && !entry.includes(n) && !sinks.includes(n)).sort(byExternalInputs);
  const adjacentToFrame = n => n.in.some(p => p.frame) || n.out.some(p => p.frame);
  const near = peers.filter(adjacentToFrame), far = peers.filter(n => !adjacentToFrame(n));
  if (!near.length || near.length > height || far.length > height) return;
  // Start at the entry's attachment, then keep services that share
  // a caller or handler together. A common sink is on the far side.
  const line = [];
  let adjacent = [entry[0]];
  const neighbors = n => [...n.in, ...n.out].filter(p => !sinks.includes(p));
  const affinity = n => neighbors(n).filter(p => adjacent.includes(p)).length;
  while (frame.length) {
    frame.sort((a, b) => affinity(b) - affinity(a));
    line.push(frame.shift());
    adjacent = neighbors(line.at(-1));
  }
  const cols = far.length ? 5 : 4;
  cells(entry, [0], entry.length, 0);
  cells(line, [cols - 2], height, 0);
  const bands = [cells(near, [cols - 3], height, 0)];
  if (far.length) bands.push(cells(far, [1], height, 0));
  bands.push(cells(sinks, [cols - 1], height, 0));
  return exchangeRanks({ ...graph, nodes: [...entry, ...peers, ...line, ...sinks] }, bands,
    cols, 0.25, 0, { anchor: true, entryRow: true });
}

// When even two side columns would overflow, put the independent
// services along one edge. Use the spare end of the row for their
// busiest writers and let the remaining callers fill the whole grid.
export function serviceRowRanks(graph, cols) {
  const { nodes } = graph;
  const frame = nodes.filter(n => n.frame);
  const loose = nodes.filter(n => !n.frame).sort(byDegree);
  const height = Math.ceil(nodes.length / cols);
  if (loose.length <= 2 * landscapeRows || height > landscapeRows
      || frame.length < 2 || frame.length > cols || frame.some(n => n.out.some(p => p.frame))) return;
  const calls = n => n.out.filter(p => p.frame).length;
  const writers = loose.filter(calls).sort((a, b) => calls(b) - calls(a)).slice(0, cols - frame.length);
  if (frame.length + writers.length < cols) return;
  const shared = n => writers.filter(p => p.out.includes(n)).length;
  frame.sort((a, b) => shared(a) - shared(b) || byDegree(a, b));
  const lanes = Array.from({ length: cols }, (_, i) => i);
  const services = cells([...frame, ...writers], lanes, 1, height - 1).slice(0, frame.length);
  const free = cells(loose.filter(n => !writers.includes(n)), lanes, height - 1, 0);
  // Feedback through the frame has no single forward direction.
  const rows = exchangeRanks(graph, [services, free], cols, 0, 0, { entryRow: true });
  // Stagger aligned endpoints of a long return. This opens a straight
  // port past the intervening cards without circling the entire stack.
  for (const side of [0, -1]) {
    const source = rows.at(-1).at(side), target = rows[0].at(side);
    if (!source.frame || source.x !== target.x) continue;
    if (!graph.directed.some(({ a, b }) => a.id === source.id && b.id === target.id)) continue;
    if (!rows.slice(1, -1).some(row => row.some(n => n.x === source.x))) continue;
    source.x += side === 0 ? -0.5 : 0.5;
    target.x = source.x;
  }
  return rows;
}

// A long entry path ending in a fan can turn at the end of each row.
// Keep successive steps adjacent and each terminal frame in one run.
export function foldedPathRanks({ nodes }, cols) {
  const path = nodes.filter(n => n.source);
  if (cols < 2 || path.length !== 1 || path[0].frame) return;
  while (path.at(-1).out.length === 1) {
    const [next] = path.at(-1).out;
    if (next.frame || next.in.length !== 1) break;
    path.push(next);
  }
  const leaves = path.at(-1).out;
  if (path.length <= landscapeRows || path.length + leaves.length !== nodes.length
      || leaves.length > cols || !leaves.every(n => n.sink)) return;
  const rows = [];
  for (let start = 0; start < path.length; start += cols) {
    const row = path.slice(start, start + cols);
    const back = rows.length % 2;
    if (back) row.reverse();
    rows.push(row.map(({ id, frame }, i) => ({ id, frame, x: i + (back ? cols - row.length : 0) })));
  }
  if (leaves.length) {
    const ordered = [...leaves].sort(byDegree);
    const frames = new Set(ordered.map(n => n.frame));
    const row = [...frames].flatMap(frame => ordered.filter(n => n.frame === frame));
    rows.push(row.map(({ id, frame }, i) => ({ id, frame, x: i + (cols - row.length) / 2 })));
  }
  return rows;
}

function swap(a, b) {
  const x = a.x, y = a.y;
  a.x = b.x; a.y = b.y;
  b.x = x; b.y = y;
}

// A caller can reach a service via a gateway outside its frame. Keep
// those two together at the upper left. The remaining outside peers
// can trade places along the top and left edges of the framed tiers.
function gatewayBands({ groups, nodes }, lanes, { a, b, inlineSingles }) {
  const inside = n => n.frame && (!inlineSingles || n.frame.wraps.length > 1);
  const frames = groups.filter(g => inside(g[0]));
  const bands = frameBands(frames, lanes.slice(1), 0, 1);
  const free = nodes.filter(n => !inside(n));
  const tail = free.slice(lanes.length);
  const frameBottom = bands.at(-1).at(-1).y;
  const height = Math.max(frameBottom, tail.length);
  const outside = [...cells(free, lanes, 1, 0), ...cells(tail, [0], height, 1)];
  for (const [y, node] of [a, b].entries()) {
    swap(node, outside.find(p => p.x === 0 && p.y === y));
    outside.splice(outside.indexOf(node), 1);
  }
  bands.push(outside);
  return bands;
}

// A highlighted path may start at the gateway shared by several clients.
// Reserve the leading cells for their source frame, including clients
// that receive updates, and leave the rest of the row open for returns.
export function sourceFrameRanks(graph, cols) {
  const { nodes } = graph;
  const sources = nodes.filter(n => n.source);
  const frame = sources.find(n => n.frame)?.frame;
  if (!frame || sources.some(n => n.frame && n.frame !== frame) || nodes.length > cols * landscapeRows) return;
  const row = nodes.filter(n => n.frame === frame);
  if (row.length < 2 || row.length + sources.filter(n => !n.frame).length > cols
      || !row[0].out.some(p => !p.frame && row.every(n => n.out.includes(p)))) return;
  const rest = nodes.filter(n => n.frame !== frame).sort(byDegree);
  const lanes = Array.from({ length: cols }, (_, i) => i);
  const free = cells([...row, ...rest], lanes, Math.ceil(nodes.length / cols), 0).slice(row.length);
  // Allow independent sources to exchange columns beside the clients.
  // A return may climb back to its caller, but the main path reads down.
  const forward = graph.main.filter(({ a, b }) => b.frame !== frame && !b.out.includes(a));
  const eligible = () => sources.every(n => n.y === 0) && forward.every(({ a, b }) => a.y <= b.y);
  return exchangeRanks(graph, [free], cols, 1, 0, { anchor: true, entryRow: true, eligible });
}

function reachable(start, links) {
  const seen = new Set([start]);
  for (const node of seen) for (const link of links) if (link.a === node) seen.add(link.b);
  return seen;
}

function primaryEntry({ entries, main }) {
  // If two callers lead to the same chain, leave the one with extra
  // dependencies below the first so those links can continue down.
  return [...entries].sort((a, b) => reachable(b, main).size - reachable(a, main).size || a.out.length - b.out.length)[0];
}

// Seed the exchanges and route order from the same graph. A loose
// input can otherwise precede the main caller just because of its ID.
// Use visible card content only to break ties such as twin clients.
function entryComponents(arch) {
  const graph = architectureGraph(arch);
  if (!graph || graph.nested) return;
  if (!frameEntry(graph) && (arch.boundaries.length < 2 || !splitPairRanks(graph))) return;
  const keys = graph.nodes.map(n => {
    const { type, label, sublabel, tag } = arch.components[n.index];
    return {
      outgoing: graph.main.filter(e => e.a === n).length,
      incoming: graph.main.filter(e => e.b === n).length,
      upstream: n.in.reduce((sum, p) => sum + p.in.length, 0),
      siblings: n.in.reduce((sum, p) => sum + p.out.length - 1, 0),
      frameSize: n.frame?.wraps.length ?? 0,
      display: JSON.stringify([type, label, sublabel, tag]),
    };
  });
  return graph.nodes.sort((a, b) => {
    const u = keys[a.index], v = keys[b.index];
    return b.source - a.source || v.outgoing - u.outgoing || byDegree(a, b,
      v.incoming - u.incoming || v.upstream - u.upstream || u.siblings - v.siblings
      || v.frameSize - u.frameSize || u.display.localeCompare(v.display));
  }).map(n => arch.components[n.index]);
}

// A relay outside a frame connects two members. Putting it on the
// caller side and a private leaf of its writer on the opposite side
// interleaves the two bypasses. Give the leaf the near side instead.
function flankingEntry({ nodes, entries }, frame) {
  const outside = nodes.filter(n => !n.frame);
  const writers = new Set(outside.filter(n => !entries.includes(n) && n.in.length === 1 && n.in[0].frame
    && n.out.length === 1 && n.out[0].frame && n.out[0] !== n.in[0]).map(n => n.in[0]));
  const leaves = outside.filter(n => n.sink && n.in.length === 1 && writers.has(n.in[0]));
  if (!leaves.length) return;
  const left = outside.filter(n => n.source || entries.includes(n) || leaves.includes(n));
  const right = outside.filter(n => !left.includes(n));
  return { flanks: [left, frame, right] };
}

// Only reserve a leading tier when the sources identify an unambiguous
// entrance. The highlighted path can start just *after* a client frame.
function frameEntry(graph) {
  const { nodes, groups, entries, main, nested } = graph;
  if (nested || nodes.length > wideEntryLanes.length * landscapeRows) return;
  const frames = groups.filter(row => row[0].frame);
  if (frames.length === 1) return flankingEntry(graph, frames[0]);
  const sources = nodes.filter(n => n.source);
  if (!sources.length && entries.length === 1) {
    const group = callerGroup(graph);
    if (group?.reply && group.owner.length < entryLanes.length) return { start: group.start, subscribers: group };
  }
  if (sources.length === 1 && entries.includes(sources[0])) {
    const [start] = sources;
    const path = mainChain(start, main);
    const privateFans = frames.filter(row => row.every(n => n.sink && n.in.length === 1 && n.in[0] === row[0].in[0]));
    // An earlier fork can hide the writer from a forward walk. Trace
    // the unique highlighted approach backwards from a common fan.
    const side = privateFans.filter(row => row.length <= landscapeRows).sort((a, b) => b.length - a.length)[0];
    const fan = side?.[0].in[0];
    if (fan && !path.includes(fan) && frames.every(row => row.every(n => n.sink && n.in.includes(fan)))) {
      const approach = mainChain(fan, main.map(({ a, b }) => ({ a: b, b: a }))).reverse();
      if (approach[0] === start) return { start, path: approach, side };
    }
    // A shared terminal store can already sit beside its writer. When
    // the store feeds an earlier stage, reserve a row for the private
    // leaves so that the return can take the opposite side of the hub.
    const terminal = privateFans.find(row => row.length >= 3 && row.length <= entryLanes.length
      && path.includes(row[0].in[0]));
    if (terminal) {
      const writer = terminal[0].in[0];
      const returns = main.filter(({ a, b }) => a === writer && reachable(b, graph.directed).has(writer)
        && !reachable(b, main).has(writer));
      if (returns.length) return { start, terminal, returns };
    }
  }
  if (sources.length < 2) return;
  const clients = frames.find(row => row.length === sources.length && row.every(n => n.source));
  if (clients) {
    const gateway = entries.find(n => !n.frame && clients.every(p => p.out.includes(n)));
    if (gateway) return { clients, gateway };
  }
  const roots = entries.filter(n => n.source);
  if (roots.length !== 1) return;
  const [start] = roots;
  // Single inputs can use spare grid cells even when an independent
  // source frame also qualifies for contiguous lanes beside the entry.
  const singleInput = sources.some(n => n !== start && (!n.frame || n.frame.wraps.length === 1));
  if (start.frame && nodes.every(n => n.frame || n.source || n.sink)) {
    const inputs = frames.filter(row => !row.includes(start)
      && row.every(n => n.source && n.out.every(p => p.frame !== start.frame)));
    if (inputs.some(row => row.length > 1)) return { start, inputs, singleInput };
  }
  if (!singleInput) return;
  if (start.frame) return { start };
  const path = mainChain(start, main);
  const firstFrame = path.findIndex(n => n.frame);
  // Two loose inputs can use adjacent faces of the same gateway. Follow
  // the local pipeline even when the highlighted path leaves and rejoins it.
  if (firstFrame === 1 && sources.length === 2) {
    const gateway = path[1];
    const peer = sources.find(n => n !== start);
    const cols = wideEntryLanes.length;
    if (peer.frame || !peer.out.includes(gateway) || nodes.length > cols * pipelineRows
        || gateway.frame.wraps.length >= cols || frames.some(row => row.length > cols)) return;
    const local = graph.directed.filter(({ b }) => b.frame === gateway.frame);
    const pipeline = mainChain(gateway, local);
    if (pipeline.length > 1 && pipeline.length === gateway.frame.wraps.length) return { start, pipeline, peer };
  }
  // Single-card boundaries can use the same outside lanes as loose
  // callers, leaving a rectangular block for the gateway's service.
  const inlet = firstFrame === 2 && path[firstFrame].frame.wraps.length > 1
    && frames.every(row => row.length === 1 || row.includes(path[firstFrame]))
    ? { a: start, b: path[1], inlineSingles: true } : undefined;
  if (firstFrame >= 0) path.length = firstFrame;
  if (path.length < 2) return;
  const fan = path.at(-1);
  const terminals = frames.filter(row => row.every(n => n.sink && n.in.includes(fan)));
  const side = terminals.length > 1 ? terminals.sort((a, b) => b.length - a.length)[0] : undefined;
  if (inlet || side) return { start, inlet, path, side };
}

// Bottom-align independent inputs with the last row of the entry
// frame. Their links can then enter the next tier without spanning
// the height of the entire entry. Loose sinks share the final tier.
function parallelInputRanks(graph, { start, inputs }, fixed) {
  const peers = inputs.flat();
  const frames = orderedFrames(graph, (a, b) => a.index - b.index)
    .filter(row => !peers.includes(row[0]));
  const entry = frames.shift();
  if (!entry?.includes(start) || !frames.length) return;
  for (const n of graph.nodes) {
    if (!n.frame) (n.sink ? frames.at(-1) : peers).push(n);
  }
  const lanes = [entryLanes, wideEntryLanes].find(row =>
    entry.length <= (row.length - peers.length) * (landscapeRows - frames.length)
    && frames.every(group => group.length <= row.length));
  if (!lanes) return;
  const lead = lanes.slice(0, -peers.length);
  const height = Math.ceil(entry.length / lead.length);
  const bands = [
    cells(entry, lead, height, 0), cells(peers, lanes.slice(lead.length), 1, height - 1),
    ...frames.map((row, i) => cells(row, lanes, 1, height + i)),
  ];
  return exchangeRanks(withEntry(graph, start), bands, lanes.length, 1, 0, {
    entryRow: true, eligible: () => start.x === 0 && start.y === 0 && fixed.eligible(),
  });
}

// Use the open ends of the first and last frames for independent
// inputs and sinks. A hub with three internal neighbors cannot face
// them all on one row. Give it a spare tier, keeping the left lane
// clear for links that bypass the frame.
function inputBands(graph, start, lanes) {
  const frames = orderedFrames(graph, (a, b) => a.index - b.index);
  if (!frames[0]?.includes(start)) return;
  // With no loose inputs competing for space, seed the first row in
  // entry order. A fork can then put its main continuation beside it.
  if (graph.nodes.every(n => n.frame)) frames[0].sort((a, b) => a.index - b.index);
  const branch = frames.length < landscapeRows && frames.slice(1).find(row => row.some(n =>
    new Set([...n.in, ...n.out].filter(p => p.frame === n.frame)).size > 2));
  for (const n of graph.nodes) {
    if (!n.frame) (n.sink ? frames.at(-1) : frames[0]).push(n);
  }
  if (frames.some(row => row.length > (row === branch ? 2 * (lanes.length - 1) : lanes.length))) return;
  let y = 0;
  return frames.map(row => {
    const height = row === branch ? 2 : 1;
    const band = cells(row, row === branch ? lanes.slice(1) : lanes, height, y);
    y += height;
    return band;
  });
}

function gatewayBlockRanks(graph, { start, inlet }, fixed) {
  const bands = gatewayBands(graph, entryLanes, inlet);
  if (bands.some(band => band.some(n => n.y >= landscapeRows))) return;
  const ranks = exchangeRanks(withEntry(graph, start), bands, entryLanes.length, 1, 0, fixed);
  // Center shorter runs under the service header. This leaves space
  // on both flanks for links that skip the intervening tier.
  for (const row of ranks ?? []) {
    if (!row.every(n => n.frame === row[0].frame) || !(row[0].frame?.wraps.length > 1)) continue;
    const shift = (entryLanes.length - row[0].x - row.at(-1).x) / 2;
    for (const n of row) n.x += shift;
  }
  return ranks;
}

function terminalRowRanks(graph, { start, terminal }, fixed) {
  const hub = terminal[0].in[0];
  const peers = graph.nodes.filter(n => !terminal.includes(n));
  const cols = Math.max(terminal.length, Math.ceil(peers.length / (landscapeRows - 1)));
  if (cols > entryLanes.length) return;
  const height = Math.ceil(peers.length / cols);
  const lanes = entryLanes.slice(0, cols);
  cells(terminal, lanes.map(x => x + (cols - terminal.length) / 2), 1, height);
  const free = cells(peers, lanes, height, 0);
  return exchangeRanks(withEntry(graph, start), [free], cols, 1, 0, {
    ...fixed, clearSpans: true,
    eligible: () => start.y === 0 && hub.y === height - 1 && fixed.eligible(),
  });
}

// Align subscribers above their common gateway and return. Offset
// the service frames so their unframed sinks can take opposite sides.
function subscriberRanks(graph, { start, callers, owner, other, loose }, fixed) {
  const top = entryLanes.slice(-owner.length);
  const bottom = entryLanes.slice(0, Math.ceil(other.length / 2));
  const free = [
    ...cells([], entryLanes.slice(0, -owner.length), 1, 1),
    ...cells([], entryLanes.slice(bottom.length), 2, 2),
  ];
  if (other.length > 2 * bottom.length || loose.length > free.length) return;
  const bands = [
    cells(callers, entryLanes, 1, 0), cells(owner, top, 1, 1), cells(other, bottom, 2, 2),
    free.map((slot, i) => Object.assign(loose[i] ?? {}, slot)),
  ];
  return exchangeRanks(withEntry(graph, start), bands, entryLanes.length, 0.5, 0, {
    ...fixed, clearSpans: true,
    eligible: () => callers.every(n => n === start || start.x < n.x) && fixed.eligible(),
  });
}

// Keep the service row intact. Use the simpler input on the left so
// the other caller can run a parallel branch from the adjacent tier.
function pipelineRanks(graph, { start, peer, pipeline }, lanes) {
  const [left, side] = start.out.length <= peer.out.length ? [start, peer] : [peer, start];
  const row = [left, ...pipeline];
  for (const n of mainChain(row.at(-1), graph.main).slice(1)) {
    if (n.frame || row.length === lanes.length) break;
    row.push(n);
  }
  // For a return from another frame, leave room below that frame for
  // its peers. Otherwise, a fan and a store can flank the same writer.
  const rejoin = graph.main.some(({ a, b }) => a.frame && a.frame !== b.frame && pipeline.includes(b));
  const [tier, inputTier] = rejoin ? [0, 1] : [1, 0];
  const peers = graph.nodes.filter(n => n !== side && !row.includes(n));
  const free = cells([], lanes, pipelineRows, 0).filter(({ x, y }) =>
    (y !== tier || x >= row.length) && (y !== inputTier || x !== 1));
  cells([side], [1], 1, inputTier);
  cells(row, lanes, 1, tier);
  const band = free.map((slot, i) => Object.assign(peers[i] ?? {}, slot));
  // A contiguous run cannot enclose a foreign card or a hollow column.
  const frames = graph.groups.filter(group => group[0].frame && group[0].frame !== pipeline[0].frame);
  const contiguous = group => {
    const xs = group.map(n => n.x);
    return group.every(n => n.y === group[0].y) && Math.max(...xs) - Math.min(...xs) === group.length - 1;
  };
  // Leave at least one elbow open on each highlighted diagonal.
  const open = (x, y) => !graph.nodes.some(n => n.x === x && n.y === y);
  const eligible = () => frames.every(contiguous) && graph.main.every(({ a, b }) =>
    a.x === b.x || a.y === b.y || open(a.x, b.y) || open(b.x, a.y));
  return exchangeRanks(graph, [band], lanes.length, 1, 0, { anchor: true, entryRow: true, clearSpans: true, eligible });
}

// Keep the inlet fixed while exchanging the other cards. A centered
// frame may leave holes, but none of them can hold a foreign card.
function frameEntryRanks(graph, entry) {
  if (entry.flanks) {
    // The groups already pin the callers to the left. Let the return
    // compete with the highlighted links for the nearest row.
    const ranks = columnRanks({ ...graph, groups: entry.flanks }, entryLanes.length, { anchor: false });
    return [['flanking-columns', ranks]];
  }
  if (entry.pipeline) return [['pipeline', pipelineRanks(graph, entry, wideEntryLanes), { pitch: 72 }]];
  const { nodes, main } = graph;
  const { start, clients, gateway, path, side, inlet, terminal, subscribers } = entry;
  const separate = separateFrames(nodes);
  // Follow the entrance first, then the other highlighted roots in
  // canonical flow order. Only cycle-closing edges may read backward.
  const root = start ?? gateway;
  const outgoing = new Map(nodes.map(n => [n, []]));
  for (const edge of main) outgoing.get(edge.a).push(edge);
  const { backward } = depthFirstOrder([root, ...graph.entries, ...nodes], outgoing, edge => edge.b);
  // Include writes whose cycle closes through an unhighlighted read.
  for (const edge of entry.returns ?? []) backward.add(edge);
  const forward = main.filter(edge => !backward.has(edge));
  // A fan can reach both above and below its writer when the entire
  // destination column lies to its right.
  const eligible = column => forward.every(({ a, b }) => column?.includes(b)
    ? a.x < b.x : a.y < b.y || (a.y === b.y && a.x < b.x)) && separate();
  const fixed = { anchor: true, entryRow: true, eligible };
  const gutters = { pitch: 78, compact: false };
  if (terminal) return [['terminal-row', terminalRowRanks(graph, entry, fixed)]];
  if (subscribers) {
    const ranks = subscriberRanks(graph, subscribers, fixed);
    // Keep the return above the callers and preserve the natural
    // height of both service rows when their labels fit at full width.
    return [['subscriber-tier', ranks, { outerLane: true, alternateWidth: null }]];
  }
  if (clients) {
    const peers = nodes.filter(n => !clients.includes(n));
    if (clients.length > entryLanes.length || peers.length > entryLanes.length * (landscapeRows - 1)) return [];
    cells(clients, entryLanes, 1, 0);
    const free = cells(peers, entryLanes, landscapeRows - 1, 1);
    const ranks = exchangeRanks(graph, [free], entryLanes.length, 1, 0, {
      ...fixed, eligible: () => gateway.y === 1 && eligible(),
    });
    return [['client-tier', ranks]];
  }
  if (path) {
    // A gateway block and a terminal column can fit the same fan.
    // Let the showcase selector compare both after routing.
    const plans = [];
    if (inlet) {
      const ranks = gatewayBlockRanks(graph, entry, fixed);
      if (ranks) plans.push(['gateway-block', ranks]);
    }
    if (!side || side.length > landscapeRows) return plans;
    // Turn a long chain down before its fan. The largest terminal
    // frame can face the fan along the outside column.
    const lanes = entryLanes.slice(0, -1);
    const order = [...path, ...nodes.filter(n => !path.includes(n))];
    const inside = order.filter(n => !side.includes(n));
    if (inside.length > lanes.length * landscapeRows) return plans;
    // Wrap only when the path cannot fit by moving down and right.
    // The forward check still orders each tier from left to right.
    const mustWrap = path.length > landscapeRows + lanes.length - 1;
    const grid = cells(inside, lanes, landscapeRows, 0);
    // Seed the continuation down the last column beside the fan.
    if (!mustWrap) {
      const column = grid.filter(n => n.x === lanes.at(-1) && n.y > 0);
      path.slice(lanes.length).forEach((n, i) => swap(n, column[i]));
    }
    const bands = [
      grid.slice(Math.min(path.length, lanes.length)),
      cells(side, [lanes.length], side.length, landscapeRows - side.length),
    ];
    const ranks = exchangeRanks({ ...graph, nodes: order }, bands, lanes.length + 1, 1, 0, {
      ...fixed, eligible: () => eligible(side) && (mustWrap || path.every((n, i) => !i || n.x >= path[i - 1].x)),
    });
    if (ranks) plans.push(['terminal-column', ranks, mustWrap ? undefined : gutters]);
    return plans;
  }
  const plans = [];
  if (entry.inputs) {
    plans.push(['parallel-inputs', parallelInputRanks(graph, entry, fixed), gutters]);
    if (!entry.singleInput) return plans;
  }
  const lanes = wideEntryLanes;
  const ordered = withEntry(graph, start);
  plans.push(['entry-grid', compactRanks(ordered, lanes.length, 0, 1, 0, fixed)]);
  const bands = inputBands(ordered, start, lanes);
  if (bands) {
    const ranks = exchangeRanks(ordered, bands, lanes.length, 2, 0, {
      ...fixed, eligible: () => start.x === 0 && eligible(),
    });
    plans.push(['input-bands', ranks]);
  }
  return plans;
}

function callerGroup(graph) {
  const frames = graph.groups.filter(row => row[0].frame);
  if (frames.length !== 2) return;
  const start = primaryEntry(graph);
  const gateway = start && mainChain(start, graph.main)[1];
  if (!gateway || Boolean(start.frame) === Boolean(gateway.frame)) return;
  const callers = [start, ...gateway.in.filter(n => n !== start && n.frame === start.frame && !gateway.out.includes(n))];
  const height = callers.length;
  if (height < 2 || height >= landscapeRows) return;
  const owner = frames.find(row => row.includes(start) || row.includes(gateway));
  const other = frames.find(row => row !== owner);
  const loose = graph.nodes.filter(n => !n.frame && n !== gateway && !callers.includes(n));
  const reply = !start.frame && start.in.find(n => n !== gateway && owner.includes(n) && callers.every(p => p.in.includes(n)));
  if (!start.frame && (!reply || loose.some(n => !n.sink))) return;
  return { start, gateway, callers, owner, other, loose, reply };
}

// Stack callers on the left of their common gateway. Keep the other
// frame intact while exchanging its members independently of the callers.
export function callerRanks(graph, cols) {
  const group = callerGroup(graph);
  if (!group) return;
  const { start, gateway, callers, owner, other, loose, reply } = group;
  const height = callers.length;
  const bands = [];
  if (start.frame) {
    if (owner.length !== height) return;
    // The gateway and downstream frame leave an L-shaped space for
    // unframed dependencies, including those shared across frames.
    const inside = Array.from({ length: cols - 2 }, (_, i) => i + 2);
    const rows = Math.max(height, Math.ceil(other.length / inside.length) + 1);
    if (rows > landscapeRows) return;
    const free = [
      ...cells([], inside, 1, 0), ...cells([], [1], rows - 1, 1), ...cells([], [0], rows - height, height),
    ];
    if (loose.length > free.length) return;
    cells([gateway], [1], 1, 0);
    bands.push(cells([...other].sort(byDegree), inside, rows - 1, 1));
    // Seed the open cells beside the gateway with its direct dependencies.
    loose.sort((a, b) => b.in.includes(gateway) - a.in.includes(gateway) || byDegree(a, b));
    bands.push(free.map((slot, i) => Object.assign(loose[i] ?? {}, slot)));
  } else {
    // A common return needs a separate row facing the callers. Flank
    // the downstream frame with the return's sinks and the other sinks.
    const peers = owner.filter(n => n !== gateway && n !== reply);
    const left = loose.filter(n => n.in.includes(reply)), right = loose.filter(n => !n.in.includes(reply));
    const rows = landscapeRows - height;
    const inside = Array.from({ length: cols - 1 }, (_, i) => i + 1);
    if (peers.length > height || other.length > rows * inside.length || Math.max(left.length, right.length) > rows) return;
    cells([gateway, reply], [1], height, 0);
    bands.push(cells(peers, [2], height, 0), cells(other, inside, rows, height));
    cells(left, [0], rows, height);
    cells(right, [cols], right.length, landscapeRows - right.length);
  }
  cells(callers, [0], height, 0);
  const width = start.frame ? cols : cols + 1;
  const ranks = exchangeRanks(withEntry(graph, start), bands, width, 0, 0, { entryRow: true, anchor: !start.frame });
  // Offset the second caller so the return can pass it on the inside
  // and approach the first caller from below.
  if (!start.frame) for (const row of ranks.slice(0, height)) {
    for (const n of row) if (n.id !== start.id) n.x += 0.5;
  }
  return ranks;
}

// Preserve a straight approach to a frame even when other inputs join
// partway along it. A source feeding the first caller can sit above it,
// leaving the whole second row for the request and its dependencies.
export function entryLaneRanks(graph, cols) {
  const { nodes, main } = graph;
  if (nodes.length > cols * landscapeRows) return;
  const start = primaryEntry(graph);
  if (!start || start.frame) return;
  const chain = mainChain(start, main);
  const depth = chain.findIndex(n => n.frame);
  if (depth < 1) return;
  const path = start.source ? chain.slice(0, depth) : chain;
  const peers = nodes.filter(n => !path.includes(n));
  const lanes = Array.from({ length: cols }, (_, i) => i);
  let free;
  if (start.source) {
    if (depth < 3 || depth > landscapeRows || nodes.length > depth * cols) return;
    // Seed the continuation beside the entry before adding side inputs.
    peers.sort((a, b) => chain.includes(b) - chain.includes(a) || byDegree(a, b, b.externalInputs - a.externalInputs));
    cells(path, [0], depth, 0);
    free = cells(peers, lanes.slice(1), depth, 0);
  } else {
    if (path.length > cols || peers.length > cols || !start.in.some(n => n.source && !n.frame)) return;
    cells(path, lanes, 1, 1);
    free = cells(peers, lanes, 1, 0);
  }
  return exchangeRanks(withEntry(graph, start), [free], cols, 0.25, 0, {
    anchor: true, entryRow: true, eligible: separateFrames(nodes),
  });
}

// Give the leading path a straight first row. A reply into the caller
// does not make it a downstream dependency. At a fork prefer continuing
// through the same frame over leaving it for a worker or a store.
function entryRowBands({ nodes, directed, entries, main: path }, lanes, alternate) {
  const row = [entries[0] ?? nodes.find(n => n.source) ?? nodes[0]];
  while (row.length < lanes.length) {
    const last = row.at(-1);
    const next = directed.filter(({ a, b }) => a === last && !row.includes(b));
    if (!next.length) break;
    const main = next.filter(link => link.main);
    const choices = main.length ? main.sort(({ b: u }, { b: v }) => reachable(v, path).size - reachable(u, path).size) : next;
    const preferred = choices.find(({ b }) => b.frame === last.frame) ?? choices[0];
    const other = alternate && main.find(({ b }) => b !== preferred.b);
    row.push((other || preferred).b);
    if (other) alternate = false;
  }
  if (row.length < 2 || alternate) return;
  const ordered = [...row, ...nodes.filter(n => !row.includes(n))];
  return [cells(ordered, lanes, Math.ceil(nodes.length / lanes.length), 0).slice(row.length)];
}

// A highlighted chain that feeds back into its first row can turn down
// the last column. Keep the return below the framed dependencies, so the
// writer and its destination stay on the same side of the frame.
export function feedbackRanks(graph, cols) {
  if (graph.nested || cols < 2) return;
  const next = new Map();
  for (const { a, b, main } of graph.directed) {
    if (!main || a.frame || b.frame) continue;
    if (next.has(a) && next.get(a) !== b) return;
    next.set(a, b);
  }
  if (next.size < cols) return;
  const targets = new Set(next.values());
  const path = [...next.keys()].filter(n => !targets.has(n));
  if (path.length !== 1) return;
  let closed = false;
  while (next.has(path.at(-1))) {
    const n = next.get(path.at(-1));
    const index = path.indexOf(n);
    if (index >= 0) {
      if (index >= cols - 1 || path.length <= cols) return;
      closed = true;
      break;
    }
    path.push(n);
  }
  if (path.length <= cols || path.length !== next.size + (closed ? 0 : 1)
      || !path.some(n => n.out.some(p => p.frame))) return;
  const row = path.slice(0, cols), tail = path.slice(cols, -1);
  if (!row.slice(0, -1).some(n => path.at(-1).out.includes(n))) return;
  const peers = graph.nodes.filter(n => !path.includes(n)).sort((a, b) => a.id.localeCompare(b.id));
  const inside = Array.from({ length: cols - 1 }, (_, i) => i);
  const height = Math.max(tail.length, Math.ceil(peers.length / inside.length));
  cells(row, [...inside, cols - 1], 1, 0);
  cells(tail, [cols - 1], tail.length, 1);
  cells(path.slice(-1), [cols - 1], 1, height + 1);
  const bands = [cells(peers, inside, height, 1)];
  return exchangeRanks({ ...graph, nodes: [...path, ...peers] }, bands, cols, 0.5, 0, {
    anchor: true, entryRow: true, eligible: separateFrames(peers),
  });
}

function separateFrames(peers) {
  const byFrame = [...new Set(peers.map(n => n.frame).filter(Boolean))]
    .map(frame => peers.filter(n => n.frame === frame));
  return () => {
    const boxes = byFrame.map(members => ({
      frame: members[0].frame,
      minX: Math.min(...members.map(n => n.x)), maxX: Math.max(...members.map(n => n.x)),
      minY: Math.min(...members.map(n => n.y)), maxY: Math.max(...members.map(n => n.y)),
    }));
    for (const { frame, minX, maxX, minY, maxY } of boxes) {
      if (peers.some(n => n.frame !== frame
          && n.x >= minX && n.x <= maxX && n.y >= minY && n.y <= maxY)) return false;
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY) return false;
      }
    }
    return true;
  };
}

// Keep outside services beside the frame they serve. A small third frame
// can also sit beside the other two without breaking its membership.
function sideBands({ nodes, groups, nested }, lanes, extra, left, mode) {
  const owners = groups.filter(g => g[0].frame);
  if (!owners.length) return;
  const free = nodes.filter(n => !n.frame);
  let top, side;
  // A dependency of both callers and services needs a face on each
  // band. Keep it beside the services so the direct call can avoid them.
  if (mode === 'adjacent') {
    if (nested || owners.length < 3) return;
    const callers = owners.shift();
    const peer = owners.findIndex(group => group.length <= Math.ceil(nodes.length / lanes.length)
      && group.some(n => n.in.some(p => callers.includes(p)))
      && group.some(n => n.in.some(p => p.frame && p.frame !== n.frame && !callers.includes(p))));
    if (peer < 0) return;
    top = [...callers, ...free];
    [side] = owners.splice(peer, 1);
    left = true;
  } else {
    // Leave an entry beside its destination when the alternative is a
    // full-width row with a single distant caller.
    top = mode === 'inline' && free.length > 1 ? []
      : free.filter(n => !n.index || (n.source && n.out.length > 1));
    side = free.filter(n => !top.includes(n));
  }
  if (!side.length && !nested && owners.length >= 3) {
    const small = [...owners].sort((a, b) => a.length - b.length)[0];
    if (small.length * 4 > nodes.length) return;
    owners.splice(owners.indexOf(small), 1);
    side.push(...small);
  }
  if (!side.length || top.length > lanes.length) return;
  const split = side.length >= (mode === 'split' ? 4 : 6);
  const outside = split ? [0, lanes.at(-1)] : [left ? 0 : lanes.at(-1)];
  const inside = lanes.filter(lane => !outside.includes(lane));
  const bands = [];
  if (top.length) bands.push(cells(top, lanes, 1, 0));
  const start = bands.length;
  let y = start;
  for (const group of owners) {
    const add = group.length >= 6 && extra > 0 ? 1 : 0;
    extra -= add;
    const height = Math.ceil(group.length / inside.length) + add;
    bands.push(cells(group, inside, height, y));
    y += height;
  }
  const sideHeight = Math.ceil(side.length / outside.length);
  bands.push(cells(side, outside, Math.max(y - start, sideHeight), start));
  return bands;
}

export function compactRanks(graph, cols, extra, flow, seed, options = {}) {
  const { side, entry, entryRow } = options;
  const lanes = Array.from({ length: cols }, (_, i) => i);
  const bands = entryRow ? entryRowBands(graph, lanes, options.alternate)
    : entry ? gatewayBands(graph, lanes, entry)
    : side ? sideBands(graph, lanes, extra, seed % 2, side) : frameBands(graph.groups, lanes, extra);
  if (bands) return exchangeRanks(graph, bands, cols, flow, seed, options);
}

function exchangeRanks(graph, bands, cols, flow, seed, { side, anchor, entry, entryRow, eligible, clearSpans }) {
  // A fixed cooling schedule permits an exchange that temporarily costs
  // more, e.g. moving a whole branch across its parent one node at a time.
  let state = 9311 + 73 * seed;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const steps = anchor ? 3600 : side || entry ? 4400 : 3000;
  const snapshot = () => graph.nodes.map(({ id, x, y, frame }) => ({ id, x, y, frame }));
  // Constrain only the recorded minimum. Intermediate exchanges can still
  // move whole frames past one another on the original cooling schedule.
  let previous = cost(graph, cols, flow, anchor), best = Infinity, result;
  function record(score) {
    if (score >= best || (eligible && !eligible())) return;
    // Detouring around an intervening card can cut across its branches
    // even when the projected straight lines have no intersections.
    if (clearSpans && graph.links.some(({ a, b }) => (a.x === b.x || a.y === b.y)
      && graph.nodes.some(p => inLinkBounds(a, b, p)))) return;
    result = snapshot();
    best = score;
  }
  record(previous);
  for (let i = 0; i < steps; i++) {
    const band = bands[Math.floor(random() * bands.length)];
    const a = band[Math.floor(random() * band.length)], b = band[Math.floor(random() * band.length)];
    if (a === b || !a.id && !b.id) continue;
    swap(a, b);
    const score = cost(graph, cols, flow, anchor);
    record(score);
    const temperature = 60 * (1 - i / steps) ** 2;
    if (score <= previous || random() < Math.exp((previous - score) / temperature)) previous = score;
    else swap(a, b);
  }
  if (!result) return;
  // Mirror layouts that settled into net right-to-left flow (preserving exact
  // planarity, frame membership, and side-lane separation without disturbing
  // the annealing basin or explicit gateway pinning).
  if (!entry && !entryRow) {
    const byId = new Map(result.map(n => [n.id, n]));
    let flowX = 0;
    for (const { a, b, direction } of graph.links) {
      const dx = byId.get(b.id).x - byId.get(a.id).x;
      flowX += dx * direction;
    }
    // A single long return must not flip the entire highlighted path.
    const primary = graph.nodes.some(n => n.frame)
      && graph.main.reduce((sum, { a, b }) => sum + byId.get(b.id).x - byId.get(a.id).x, 0);
    if ((primary || flowX) < 0) for (const n of result) n.x = cols - 1 - n.x;
  }
  const levels = [...new Set(result.map(n => n.y))].sort((a, b) => a - b);
  return levels.map(y => result.filter(n => n.y === y).sort((a, b) => a.x - b.x));
}

// Rank consecutive frame bands as columns. Transpose the grid before
// measuring so text, gutters, frame titles and ports keep their own axes.
export function columnRanks(graph, columns, { anchor = true } = {}) {
  // Allow a slightly taller grid to absorb the remainder of each frame.
  const heights = [columns, columns - 1].map(cols => Math.ceil(graph.nodes.length / cols));
  const count = (groups, h) => groups.reduce((sum, group) => sum + Math.ceil(group.length / h), 0);
  let height = heights.find(h => count(graph.groups, h) <= columns);
  let bands;
  if (height) {
    bands = compactRanks(graph, height, 0, 1, 0, { anchor });
  } else {
    // A lone source can sit above the callers it serves in the same
    // column. Keep them together while ranking the services by depth.
    const [head, ...rest] = graph.groups;
    const [source] = head;
    if (head.length !== 1 || source.frame || !source.source) return;
    const callers = rest.find(group => group[0].frame && source.out.every(n => group.includes(n)));
    if (!callers) return;
    const groups = rest.filter(group => group !== callers);
    height = heights.find(h => callers.length < h && count(groups, h) < columns);
    if (!height) return;
    const entry = [source, ...source.out, ...callers.filter(n => !source.out.includes(n))];
    bands = layeredRanks({ ...graph, groups }, height, 0, entry);
  }
  if (!bands) return;
  const rows = Array.from({ length: height }, () => []);
  for (const [x, band] of bands.entries()) {
    for (const node of band) rows[node.x].push({ id: node.id, frame: node.frame, x });
  }
  return rows.filter(row => row.length);
}

// Ignore the return half of a request/reply while ranking. Start with
// callers, admitting the earliest ready vertex in declaration order. A
// feedback arc closes an already visited loop and cannot deepen its entry.
function depths(group) {
  const todo = new Set(group), ordered = [];
  while (todo.size) {
    let best = Infinity, first;
    for (const node of todo) {
      const unmet = node.in.filter(n => todo.has(n) && !node.out.includes(n)).length;
      if (unmet < best) {
        best = unmet;
        first = node;
      }
    }
    todo.delete(first);
    first.depth = Math.max(0, ...first.in.filter(n => ordered.includes(n) && !first.out.includes(n)).map(n => n.depth + 1));
    ordered.push(first);
  }
  // A caller with no other work belongs next to its first consumer.
  for (const node of ordered.reverse()) {
    if (node.depth || node.index === 0) continue;
    const later = node.out.filter(n => group.includes(n) && n.depth > 0);
    if (later.length) node.depth = Math.max(0, Math.min(...later.map(n => n.depth)) - 1);
  }
  return Math.max(...group.map(n => n.depth)) + 1;
}

export function layeredRanks(graph, cols, relax, entryColumn) {
  const { groups } = graph;
  const rows = entryColumn ? [entryColumn] : [];
  for (const group of groups) {
    const depth = depths(group);
    const min = Math.ceil(group.length / cols);
    const count = Math.max(min, Math.min(depth, min + relax));
    const bands = Array.from({ length: count }, () => []);
    for (const n of group) {
      const y = depth <= 1 ? 0 : Math.round(n.depth * (count - 1) / (depth - 1));
      const closest = bands.map((band, i) => band.length === cols ? Infinity : Math.abs(i - y));
      bands[closest.indexOf(Math.min(...closest))].push(n);
    }
    for (const [i, row] of bands.entries()) {
      if (!row.length) continue;
      const prior = rows.at(-1);
      if (i && prior && relax <= 2 && row.length + prior.length <= Math.min(3, cols - 1) && prior[0].frame === row[0].frame) {
        prior.push(...row);
      } else rows.push(row);
    }
  }
  // A transposed grid needs whole row indices. Keep the outside source
  // at the end of its column so the callers' frame cannot enclose it.
  const movable = entryColumn ? rows.slice(1) : rows;
  const inset = row => entryColumn ? Math.floor((cols - row.length) / 2) : (cols - row.length) / 2;
  for (const [i, row] of rows.entries()) row.forEach((n, j) => {
    n.x = j + inset(row);
    n.y = i;
  });
  const average = (n, dir) => {
    const neighbors = [...n.in, ...n.out].filter(p => (p.y - n.y) * dir > 0);
    if (!neighbors.length) return n.x;
    return neighbors.reduce((sum, p) => sum + p.x, 0) / neighbors.length;
  };
  for (const dir of [-1, 1, -1]) {
    for (const row of dir > 0 ? [...movable].reverse() : movable) {
      row.sort((a, b) => average(a, dir) - average(b, dir));
      row.forEach((n, j) => { n.x = j + inset(row); });
    }
  }
  // Slide or exchange neighbors while keeping the rank intact.
  let best = cost(graph, cols, 2);
  for (let pass = 0; pass < 4; pass++) {
    const previous = best;
    for (const row of movable) {
      for (const n of row) {
        for (const p of row) {
          if (p === n) continue;
          [p.x, n.x] = [n.x, p.x];
          const score = cost(graph, cols, 2);
          if (score < best) best = score;
          else [p.x, n.x] = [n.x, p.x];
        }
        for (let x = 0; x < cols; x += entryColumn ? 1 : 0.5) {
          if (x === n.x || x > cols - 1 || row.some(p => p !== n && Math.abs(p.x - x) < 1)) continue;
          const old = n.x;
          n.x = x;
          const score = cost(graph, cols, 2);
          if (score < best) best = score;
          else n.x = old;
        }
      }
    }
    if (previous === best) break;
  }
  // The winning ranks may be measured again after other plans move these nodes.
  return rows.map(row => row.sort((a, b) => a.x - b.x).map(({ id, frame, x }) => ({ id, frame, x })));
}
