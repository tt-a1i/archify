import { channelStation } from './lane-channels.mjs';
import { SUBLABEL_CANVAS_LIMIT, laneHeaderWidth, workflowLabelWidth } from './workflow-layout.mjs';

// One sweep over the canonical lane/rank order. Retire a track only
// after both ports have been placed, including for loops and parallel
// edges. There is no route search, backtracking or shared solver state.
function routeTracks(nodes, edges) {
  const rows = nodes.map(() => ({ open: [], close: [], up: [], down: [] }));
  const rank = new Map(nodes.map((n, i) => [n.id, i]));
  const channels = new Map();
  for (const edge of edges) {
    const a = rank.get(edge.from), b = rank.get(edge.to);
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const track = { ...channelStation(edge, 16), hi };
    channels.set(edge, track);
    rows[lo].open.push(track);
    rows[hi].close.push(track);
    // Endpoint buckets give ports in remote rank order without sorting.
    rows[hi].down.push({ track, row: lo, field: a <= b ? 'start' : 'end' });
    rows[lo].up.push({ track, row: hi, field: a <= b ? 'end' : 'start' });
  }
  const faces = [-1, 1].map(sign => ({ sign, free: [], active: new Set(), count: 0, width: 0 }));
  for (const row of rows) {
    for (const track of row.open) {
      // An interval ending inside the new one would interleave. Prefer
      // the other face, then the less congested side.
      const cost = f => Number(f.last?.hi < track.hi && f.active.has(f.last)) * edges.length + f.active.size;
      const face = cost(faces[0]) <= cost(faces[1]) ? faces[0] : faces[1];
      face.active.add(track);
      face.last = track;
      face.width = Math.max(face.width, track.width);
      track.slot = face.free.pop() ?? face.count++;
      track.sign = face.sign;
    }
    for (const track of row.close) {
      const face = faces[Number(track.sign > 0)];
      face.free.push(track.slot);
      face.active.delete(track);
    }
  }
  const ports = nodes.map(() => [[], []]);
  for (const direction of ['up', 'down']) {
    for (let i = rows.length - 1; i >= 0; i--) {
      for (const port of rows[i][direction]) ports[port.row][Number(port.track.sign > 0)].push(port);
    }
  }
  for (const [i, pair] of ports.entries()) {
    for (const side of pair) {
      const pitch = p => p.field === 'start' ? p.track.height + 18 : 26;
      const total = side.reduce((sum, p) => sum + pitch(p), 0);
      nodes[i].height = Math.max(nodes[i].height, total + 20);
      let y = -total / 2;
      for (const p of side) {
        p.track[p.field] = y + pitch(p) / 2;
        y += pitch(p);
      }
    }
  }
  // Earlier intervals run farther out, so nested returns need not cross.
  for (const track of channels.values()) {
    const face = faces[Number(track.sign > 0)];
    track.distance = face.width + 40 + (face.count - track.slot - 1) * 10;
  }
  return { channels, extents: faces.map(f => f.count ? f.width + 56 + f.count * 10 : 24) };
}

// The rail folds the time axis, not actor ownership. Keep a phase key
// above the lanes and repeat the phase at each run of its member cards.
export function rescueLayout(workflow) {
  const { lanes, nodes, edges, phases = [], groups = [], mainPath = [] } = workflow;
  const { channels, extents } = routeTracks(nodes, edges);
  const columns = workflow.layout?.mode === 'auto' ? Math.max(1, ...nodes.map(n => n.col + 1)) : 6;
  const phaseSpans = new Map(), phaseFor = new Map(), phaseStarts = new Map();
  let keyRight = 16;
  for (const phase of phases) {
    const width = Math.ceil(workflowLabelWidth(phase.label) * 1.2) + 24;
    phaseSpans.set(phase, { x: keyRight, width, cx: keyRight + width / 2 });
    keyRight += width;
    for (let col = phase.fromCol; col <= Math.min(columns - 1, phase.toCol); col++) phaseFor.set(col, phase);
  }
  const spare = SUBLABEL_CANVAS_LIMIT - 32 - extents[0] - extents[1];
  const cardWidth = nodes[0].width;
  const pitch = mainPath.length > 1 ? Math.max(0, Math.min(72, Math.floor((spare - cardWidth) / (mainPath.length - 1)))) : 0;
  const run = pitch * Math.max(0, mainPath.length - 1);
  const offset = new Map(mainPath.map((id, i) => [id, i * pitch]));
  for (const [edge, track] of channels) {
    const dx = offset.get(edge.from) ?? run / 2;
    track.distance += track.sign < 0 ? dx : run - dx;
  }
  const laneLabelWidth = Math.ceil(Math.max(...lanes.map(laneHeaderWidth))) + 32;
  const laneW = Math.max(keyRight - 16, laneLabelWidth, extents[0] + cardWidth + run + extents[1]);
  const left = 16 + extents[0], cx = left + cardWidth / 2;
  const members = new Map(lanes.map(l => [l.id, []]));
  for (const node of nodes) members.get(node.lane)?.push(node);
  const firstAt = new Map();
  for (const [lane, list] of members) {
    const first = new Map();
    for (const node of list) if (!first.has(node.col)) first.set(node.col, node);
    firstAt.set(lane, first);
  }
  const gridCenters = new Map(), groupSpans = new Map();
  const groupStarts = new Map();
  for (const group of groups) {
    let first;
    for (let col = group.fromCol; col <= group.toCol && !first; col++) first = firstAt.get(group.lane)?.get(col);
    if (!first) continue;
    if (!groupStarts.has(first)) groupStarts.set(first, []);
    groupStarts.get(first).push(group);
  }
  const laneHeights = lanes.map(lane => {
    let top = 50, previous;
    const bottoms = new Map();
    for (const node of members.get(lane.id)) {
      for (const group of groupStarts.get(node) ?? []) {
        top += 24;
        groupSpans.set(group, { x: left - 10, width: cardWidth + run + 20, top });
        top += 16;
      }
      const phase = phaseFor.get(node.col);
      if (phase && phase !== previous) {
        phaseStarts.set(node.id, phase);
        top += 26;
      }
      previous = phase;
      gridCenters.set(node.id, [cx + (offset.get(node.id) ?? run / 2), top + node.height / 2]);
      bottoms.set(node.col, top + node.height + 10);
      top += node.height + 36;
    }
    // Native groups have at most six columns. A group ends at its
    // last member, not at the bottom of the surrounding lane.
    for (const node of members.get(lane.id)) {
      for (const group of groupStarts.get(node) ?? []) {
        const span = groupSpans.get(group);
        for (let col = group.toCol; col >= group.fromCol; col--) {
          if (bottoms.has(col)) { span.height = bottoms.get(col) - span.top; break; }
        }
      }
    }
    return Math.max(104, top - 16);
  });
  return {
    contract: 'readable-v2', laneX: 16, laneY: 52, laneGap: 20, laneTitleH: 30,
    laneW, laneHeights, laneLabelWidth, defaultViewBoxWidth: laneW + 32,
    colXs: Array(columns).fill(cx), nodeW: cardWidth, nodeH: 72, stackExits: [], returnGap: 0,
    channels, gridCenters, phaseSpans, phaseStarts, groupSpans,
  };
}
