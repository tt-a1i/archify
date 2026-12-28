import { sideChannels, pairedChannels, refineTracks } from '../shared/side-channels.mjs';
import { textUnits } from '../shared/utils.mjs';
import { stationLines } from '../shared/wrapped-lines.mjs';
import { rankWorkflow, unpinnedWorkflowEdges } from './semantic-placement.mjs';
import {
  INLINE_LABEL_INSET, LANE_LABEL_GAP, SUBLABEL_CANVAS_LIMIT, laneHeaderText, measureChannelCard, measureSemanticCard,
  shiftLaneRanks, workflowLabelWidth, workflowLaneInset,
} from './workflow-layout.mjs';

export function channelStation(edge, units) {
  const parts = stationLines(edge.label ?? '', units);
  const height = 14 + 11 * Math.max(0, parts.length - 1);
  const measured = Math.ceil(Math.max(0, ...parts.map(line => workflowLabelWidth(line, edge, false)))) + 8;
  return { parts, height, width: Math.max(measured, height * 2, parts.length > 1 ? 96 : 0) };
}

// Folded and rescue layouts use the original caption allowance to position
// their rails. Sizing these tracks from the Showcase pill moves automatic cards.
export function channelHeadingReserve(lanes, first = 0) {
  const units = lanes.map((lane, index) => textUnits(laneHeaderText(lane, index)));
  return Math.ceil(Math.max(...units.slice(first)) * 5.6) + 20;
}

// A vertical rail crosses the heading of each lane it enters. Reserve
// that space before distributing the spare width over the staircase.
export function leftChannelExtent({ nodes, lanes }, channels, extent) {
  const laneOf = new Map(nodes.map(node => [node.id, node.lane]));
  let distance = 0;
  for (const [edge, track] of channels) {
    if (track.sign < 0 && !track.across && laneOf.get(edge.from) !== laneOf.get(edge.to)) {
      distance = Math.max(distance, track.distance);
    }
  }
  if (!distance) return extent;
  const heading = channelHeadingReserve(lanes, 1);
  return Math.max(extent, distance + 14 + heading + LANE_LABEL_GAP);
}

// After folding, logical ranks no longer determine horizontal positions.
// Keep an ordered phase key and label the start of each run in its lane.
export function phaseKey(phases, columns, left) {
  const phaseSpans = new Map(), phaseFor = new Map();
  let x = left;
  for (const phase of phases) {
    const width = Math.ceil(workflowLabelWidth(phase.label) * 1.2) + 24;
    phaseSpans.set(phase, { x, width, cx: x + width / 2 });
    x += width;
    for (let col = phase.fromCol; col <= Math.min(columns - 1, phase.toCol); col++) phaseFor.set(col, phase);
  }
  return { phaseSpans, phaseFor, width: x - left };
}

// Keep lane and rank order, folding ranks down the page. A separate
// horizontal departure for each label keeps it clear of every return.
export function laneChannels(workflow, layout, paired = false, stepped = false) {
  const split = Math.ceil(layout.colXs.length / 2);
  const banks = [[], []];
  for (const node of workflow.nodes) banks[Number(node.col >= split)].push(node);
  const measure = edge => channelStation(edge, paired ? 16 : 23);
  const { cardWidth, extents, channels, gap = 0 } = paired
    ? pairedChannels(banks, workflow.edges, measure)
    : sideChannels(workflow.nodes, workflow.edges, measure);
  extents[0] = leftChannelExtent(workflow, channels, extents[0]);
  const spine = stepped ? workflow.mainPath : [];
  const available = SUBLABEL_CANVAS_LIMIT - layout.laneX - 16 - extents[0] - extents[1] - cardWidth;
  const pitch = spine.length > 1 ? Math.max(0, Math.min(72, Math.floor(available / (spine.length - 1)))) : 0;
  const run = Math.max(0, spine.length - 1) * pitch;
  const offsets = new Map(spine.map((id, i) => [id, i * pitch]));
  // Keep vertical tracks outside the entire staircase, even for a
  // connection departing from the opposite end of the main path.
  for (const track of channels.values()) {
    const offset = offsets.get(track.edge.from) ?? run / 2;
    track.distance += track.sign < 0 ? offset : run - offset;
  }
  const content = extents[0] + cardWidth + run + extents[1];
  const header = Math.max(0, channelHeadingReserve(workflow.lanes) - content);
  const center = layout.laneX + header + extents[0] + cardWidth / 2;
  layout.laneW = header + content;
  layout.defaultViewBoxWidth = layout.laneX + layout.laneW + 16;
  layout.compactLaneWidth = undefined;
  layout.colXs.fill(center);
  if (paired) {
    layout.colXs.fill(center + cardWidth + gap, split);
    layout.laneW += cardWidth + gap;
    layout.defaultViewBoxWidth += cardWidth + gap;
  }
  layout.gridCenters = new Map();
  layout.stackExits = [];
  layout.laneHeights = workflow.lanes.map(lane => {
    let top = layout.laneTitleH + 20;
    for (const node of workflow.nodes.filter(node => node.lane === lane.id)) {
      const x = layout.colXs[node.col] + (offsets.get(node.id) ?? run / 2);
      layout.gridCenters.set(node.id, [x, top + node.height / 2]);
      top += node.height + 36;
    }
    return Math.max(layout.laneTitleH + 74, top - 36 + Math.max(20, workflowLaneInset(lane)));
  });
  layout.channels = channels;
}

// Keep semantic ranks and lane membership. Each lane starts left to right,
// then reverses direction on each new baseline. Only the measured centers change.
export function wrapLaneRanks(workflow, layout, limit) {
  const ranks = layout.colXs.length;
  const columns = Math.min(limit, ranks);
  const width = Math.max(layout.nodeW, ...workflow.nodes.map(n => n.width));
  const labelGap = Math.max(72, ...workflow.edges.map(edge => workflowLabelWidth(edge.label, edge) + 40));
  const maximumGap = limit === 3 ? 112 : layout.automaticSpacing ? 92 : 72;
  const pitch = width + Math.min(labelGap, maximumGap);
  const left = layout.laneX + channelHeadingReserve(workflow.lanes) + 36 + width / 2;
  layout.colXs = layout.colXs.map((_, rank) => left + (Math.floor(rank / columns) % 2 ? columns - 1 - rank % columns : rank % columns) * pitch);
  layout.laneW = left + (columns - 1) * pitch + width / 2 + 40 - layout.laneX;
  layout.defaultViewBoxWidth = layout.laneX + layout.laneW + 16;
  layout.compactLaneWidth = undefined;
  if (columns === ranks) return;
  const bands = workflow.lanes.map(lane =>
    workflow.nodes.filter(node => node.lane === lane.id).sort((a, b) => a.col - b.col));
  if (layout.automaticSpacing) {
    // The fold may fall between lanes. When no lane uses all columns,
    // line up their right edges and reclaim the empty outer column.
    const extents = bands.map(cards => {
      const xs = cards.map(node => layout.colXs[node.col]);
      return { cards, left: Math.min(...xs), right: Math.max(...xs) };
    });
    const span = Math.max(...extents.map(band => band.right - band.left));
    if (span < (columns - 1) * pitch - 0.001) {
      for (const band of extents) band.shift = left + span - band.right;
      shiftLaneRanks(layout, extents);
      layout.laneW = 2 * (left - layout.laneX) + span;
      layout.defaultViewBoxWidth = layout.laneX + layout.laneW + 16;
    }
  }
  layout.nodeOffsets = new Map();
  layout.stackExits = [];
  layout.laneHeights = bands.map(members => {
    const rows = [];
    for (const node of members) {
      const rank = Math.floor(node.col / columns);
      let row = rows.at(-1);
      if (!row || row.rank !== rank || row.nodes.at(-1).col === node.col) {
        row = { rank, nodes: [], height: 0 };
        rows.push(row);
      }
      row.nodes.push(node);
      row.height = Math.max(row.height, node.height || (node.tag ? 68 : layout.nodeH));
    }
    const height = rows.reduce((sum, row) => sum + row.height + 52, 0);
    let y = -height / 2 + 26;
    for (const row of rows) {
      for (const node of row.nodes) layout.nodeOffsets.set(node.id, y + row.height / 2);
      y += row.height + 52;
    }
    return layout.laneTitleH + Math.max(74, height);
  });
}

const RUN_SIZE = 3;
const COLUMN_GAP = 108;

export function usesNativeGridRoutes(mode) {
  return mode === 'bands' || mode === 'columns' || mode === 'phases';
}

// The automatic router can use measured cards. Side tracks require
// equal widths so both ends reach the same vertical channel.
export function foldedCardMeasure({ wrap, grid, rescue, channels, paired }) {
  if (wrap || usesNativeGridRoutes(grid)) return node => measureSemanticCard(node, { singleLine: 'all' });
  if (rescue || channels || grid) {
    const width = rescue ? 240 : channels && !paired ? 280 : 200;
    return node => measureChannelCard(node, width);
  }
}

// Give successive lanes a common handoff column. One spare column lets
// a short run continue to the right after a three-card run. Longer paths
// fold back only at a row boundary. The ordinary router can use facing
// ports for the aligned steps and still find outside paths for bypasses.
function phaseColumns(workflow, layout, rows, key, header) {
  const spine = new Set(workflow.mainPath);
  const widths = [];
  let handoff = 0;
  layout.phaseSpans = key.phaseSpans;
  layout.phaseStarts = new Map();
  for (const line of rows.flat()) {
    const first = line.findIndex(({ node }) => spine.has(node.id));
    const start = first < 0 ? 0 : Math.max(0, Math.min(handoff - first, RUN_SIZE + 1 - line.length));
    const phase = key.phaseFor.get(line[0].node.col);
    if (phase) layout.phaseStarts.set(line[0].node.id, phase);
    for (const cell of line) {
      cell.col += start;
      widths[cell.col] = Math.max(widths[cell.col] ?? 0, cell.node.width);
      if (spine.has(cell.node.id)) handoff = cell.col;
    }
  }
  const labelWidth = Math.max(header, ...Array.from(key.phaseSpans.values(), span => span.width));
  layout.phaseLabelX = layout.laneX + labelWidth / 2;
  let left = layout.laneX + labelWidth + 16;
  // Spend spare margin on the label stations while keeping room for
  // the last card's 32px inset and the 16px outer margin.
  const spare = SUBLABEL_CANVAS_LIMIT - left - 48 - widths.reduce((sum, width) => sum + width, 0);
  const gap = Math.max(72, Math.min(COLUMN_GAP, Math.floor(spare / Math.max(1, widths.length - 1))));
  const centers = widths.map(width => {
    const center = left + width / 2;
    left += width + gap;
    return center;
  });
  layout.laneW = Math.max(key.width, centers.at(-1) + widths.at(-1) / 2 + 32 - layout.laneX);
  for (const { node, col } of rows.flat(2)) {
    layout.colXs[node.col] = centers[col];
    // Ranks can share a physical column after folding. Remeasure the
    // narrower cards at that column's width, retaining their row height.
    if (layout.automaticSpacing && node.width < widths[col]) {
      const card = measureSemanticCard({ ...node, height: undefined }, { singleLine: 'all', gridWidth: widths[col] });
      Object.assign(node, card, { height: node.height });
    }
  }
  return centers;
}

// Read ranks within their own lane. A global modulo would leave holes
// where a different lane owns a rank. Rows have independent heights and
// alternate direction so a turn stays on the same side of the lane.
function gridRows(workflow, size, key) {
  return workflow.lanes.map(lane => {
    const members = workflow.nodes.filter(n => n.lane === lane.id).sort((a, b) => a.col - b.col);
    const lines = [];
    for (const node of members) {
      const last = lines.at(-1);
      if (!last || last.length === size || (key && key.phaseFor.get(last[0].node.col) !== key.phaseFor.get(node.col))) {
        lines.push([]);
      }
      const row = lines.at(-1);
      const reverse = !key && lines.length % 2 === 0;
      row.push({ node, col: reverse ? size - row.length - 1 : row.length });
    }
    return lines;
  });
}

// Mirror at most one row of independent exits. Count every incoming link
// against the actual folded columns, never the author's logical ranks.
export function alignedExitColumns(workflow) {
  if (workflow.layout?.mode !== 'auto' || workflow.meta?.viewBox || workflow.lanes.length < 2
      || workflow.groups?.length || workflow.phases?.length || !unpinnedWorkflowEdges(workflow.edges)) return;
  const rows = gridRows({ ...workflow, nodes: rankWorkflow(workflow) }, RUN_SIZE);
  const incoming = new Map(workflow.nodes.map(n => [n.id, []]));
  const fixed = new Set(workflow.mainPath);
  for (const { from, to, role } of workflow.edges) {
    fixed.add(from);
    if (role === 'return' || role === 'main') fixed.add(to);
    incoming.get(to).push(from);
  }
  const upstream = new Map();
  let best, saved = 0;
  for (const lines of rows) {
    for (const line of lines) {
      if (line.length < 2 || line.some(({ node: { id } }) => fixed.has(id) || !incoming.get(id).length
          || incoming.get(id).some(from => !upstream.has(from)))) continue;
      let gain = 0;
      const reversed = new Map();
      for (const [i, { node, col }] of line.entries()) {
        const next = line.at(-1 - i).col;
        reversed.set(node.id, next);
        for (const from of incoming.get(node.id)) {
          const source = upstream.get(from);
          gain += Math.abs(source - col) - Math.abs(source - next);
        }
      }
      if (gain > saved) {
        best = reversed;
        saved = gain;
      }
    }
    for (const { node, col } of lines.flat()) upstream.set(node.id, col);
  }
  return best;
}

export function laneGrid(workflow, layout, mode, exitColumns) {
  const columns = mode === 'columns';
  const compact = mode === 'compact';
  const native = usesNativeGridRoutes(mode);
  const key = mode === 'phases' && phaseKey(workflow.phases, layout.colXs.length, layout.laneX);
  const size = columns || compact || mode === 'staggered' ? 1 : native ? RUN_SIZE : 2;
  const rows = gridRows(workflow, size, key);
  const width = Math.max(...workflow.nodes.map(n => n.width));
  const header = channelHeadingReserve(workflow.lanes) + 24;
  const start = layout.laneX;
  let centers, gap;
  if (key) {
    centers = phaseColumns(workflow, layout, rows, key, header);
    // The first column already reserves the full lane and phase titles.
    // These lanes need no second heading strip above the cards.
    if (layout.automaticSpacing) {
      layout.laneTitleH = 0;
      const shift = (layout.laneW - key.width) / 2;
      for (const span of key.phaseSpans.values()) {
        span.x += shift;
        span.cx += shift;
      }
    }
  } else if (columns) {
    const cell = Math.max(header, width + 48);
    const lanes = new Map(workflow.nodes.map(n => [n.id, n.lane]));
    const handoffs = workflow.edges.filter(edge => edge.label && lanes.get(edge.from) !== lanes.get(edge.to));
    const gutter = layout.automaticSpacing
      ? Math.max(60, ...handoffs.map(edge => Math.ceil(workflowLabelWidth(edge.label, edge) + 2 * LANE_LABEL_GAP))) : 60;
    const pitch = cell + gutter;
    layout.columnFrames = new Map(workflow.lanes.map((lane, i) =>
      [lane.id, { x: start + i * pitch, width: cell }]));
    layout.laneW = pitch * workflow.lanes.length - gutter;
    centers = workflow.lanes.map(l => layout.columnFrames.get(l.id).x + cell / 2);
  } else if (native) {
    const inset = layout.automaticSpacing ? Math.round((header + 32) / 2) : header;
    const room = (SUBLABEL_CANVAS_LIMIT - start - 16 - 2 * inset - RUN_SIZE * width) / (RUN_SIZE - 1);
    const captions = workflow.edges.filter(edge => edge.label).map(edge => workflowLabelWidth(edge.label, edge) + 2 * INLINE_LABEL_INSET);
    const spacing = layout.automaticSpacing
      ? Math.max(COLUMN_GAP, Math.min(Math.floor(room), Math.ceil(Math.max(...captions)))) : COLUMN_GAP;
    centers = Array.from({ length: RUN_SIZE }, (_, i) => start + inset + width / 2 + i * (width + spacing));
    layout.laneW = centers.at(-1) + width / 2 + (layout.automaticSpacing ? inset : 32) - start;
  } else {
    if (mode !== 'serpentine') balanceBands(rows, workflow, mode);
    if (compact) {
      // Consecutive ranks assigned to opposite faces can share a row.
      // Their vertical order relative to all other cards is unchanged.
      for (const lines of rows) {
        for (let i = 0; i < lines.length - 1; i++) {
          if (lines[i][0].col !== lines[i + 1][0].col) lines[i].push(...lines.splice(i + 1, 1)[0]);
        }
      }
    }
    const banks = [[], []];
    for (const { node, col } of rows.flat(2)) banks[col].push(node);
    const plan = pairedChannels(banks, workflow.edges, edge => channelStation(edge, 16), true);
    layout.channels = plan.channels;
    gap = plan.gap;
    const first = start + header + plan.extents[0] + width / 2;
    centers = [first, first + width + plan.gap];
    layout.laneW = centers[1] + width / 2 + plan.extents[1] - start;
  }
  layout.defaultViewBoxWidth = start + layout.laneW + 16;
  layout.compactLaneWidth = undefined;
  layout.gridCenters = new Map();
  const rankCenters = [];
  layout.laneHeights = rows.map((lines, i) => {
    const inset = key && layout.automaticSpacing ? workflowLaneInset(workflow.lanes[i]) : undefined;
    let top = layout.laneTitleH + (inset ?? (key ? 10 : 24));
    for (const [index, line] of lines.entries()) {
      if (index) top += 48;
      const height = Math.max(...line.map(c => c.node.height));
      const offset = native ? 0 : rowOffset(line, layout.channels);
      for (const { node, col } of line) {
        const shift = Math.max(0, col ? offset : -offset);
        const column = columns ? i : exitColumns?.get(node.id) ?? col;
        if (native && layout.automaticSpacing && !key) rankCenters[node.col] ??= centers[column];
        layout.gridCenters.set(node.id, [centers[column], top + height / 2 + shift]);
      }
      top += height + Math.abs(offset);
    }
    return Math.max(layout.laneTitleH + 74, top + (inset ?? (key ? 12 : 32)));
  });
  if (rankCenters.length) layout.colXs = layout.colXs.map((x, i) => rankCenters[i] ?? x);
  if (columns) layout.laneHeights.fill(Math.max(...layout.laneHeights));
  if (gap) {
    const baselines = new Map();
    let y = 0;
    for (const [index, lines] of rows.entries()) {
      for (const { node } of lines.flat()) baselines.set(node.id, y + layout.gridCenters.get(node.id)[1]);
      y += layout.laneHeights[index] + layout.laneGap;
    }
    refineTracks(layout.channels, gap, id => baselines.get(id));
  }
}

// Avoid a tiny middle jog when ports on the same baseline almost align.
// Reserve the extra height before placing the next row.
function rowOffset(line, tracks) {
  if (line.length !== 2) return 0;
  const [left, right] = line.slice().sort((a, b) => a.col - b.col);
  const gaps = [];
  for (const { edge, start, end } of tracks.values()) {
    if (edge.from === left.node.id && edge.to === right.node.id) gaps.push(end - start);
    if (edge.from === right.node.id && edge.to === left.node.id) gaps.push(start - end);
  }
  for (let offset = 0; ; offset += 2) {
    for (const dy of [offset, -offset]) {
      if (gaps.every(gap => Math.abs(gap + dy) >= 20)) return dy;
    }
  }
}

// Each whole lane can be mirrored independently. Order inversions
// between banks and interleaved intervals on outer rails lower-bound
// the number of intersections, regardless of the eventual card sizes.
function balanceBands(rows, workflow, mode) {
  const { edges } = workflow;
  const positions = new Map();
  rows.flat().forEach((line, index) => {
    for (const cell of line) positions.set(cell.node.id, { cell, index });
  });
  const pairs = edges.map(e => [positions.get(e.from), positions.get(e.to)]);
  if (pairs.some(([a, b]) => !a || !b)) return;
  function cost() {
    const rails = [[], [], []];
    let value = 0;
    for (const [a, b] of pairs) {
      const cross = a.cell.col !== b.cell.col;
      const [x, y] = (cross ? a.cell.col : a.index > b.index) ? [b.index, a.index] : [a.index, b.index];
      const rail = rails[cross ? 2 : a.cell.col];
      for (const [u, v] of rail) {
        if (cross ? (x - u) * (y - v) < 0 : x < u && u < y && y < v || u < x && x < v && v < y) value += 100;
      }
      if (cross) value += Math.abs(x - y);
      rail.push([x, y]);
    }
    return value;
  }
  let best = cost();
  const flip = lane => lane.forEach(line => line.forEach(c => { c.col = 1 - c.col; }));
  if (mode === 'compact') {
    // Only change faces. Lane positions encode the author's reading order.
    function packedCost() {
      let count = 0;
      for (const lane of rows) {
        for (let i = 0; i + 1 < lane.length; i++) {
          if (lane[i][0].col !== lane[i + 1][0].col) { count++; i++; }
        }
      }
      return cost() - 4 * count;
    }
    let score = packedCost();
    for (let sweep = 0; sweep < 3; sweep++) {
      for (const line of rows.flat()) {
        line[0].col = 1 - line[0].col;
        const next = packedCost();
        if (next < score) score = next;
        else line[0].col = 1 - line[0].col;
      }
    }
    return;
  }
  if (mode === 'directions' && rows.length <= 9) {
    // Global reflection has the same intersections. Fix lane one and
    // walk the other orientations in Gray-code order, one flip per step.
    let mask = 0, winner = 0;
    for (let i = 1; i < 2 ** (rows.length - 1); i++) {
      const next = i ^ (i >> 1);
      flip(rows[1 + Math.log2(next ^ mask)]);
      mask = next;
      const score = cost();
      if (score < best) { winner = mask; best = score; }
    }
    for (let j = 1; j < rows.length; j++) {
      if ((mask ^ winner) & (1 << (j - 1))) flip(rows[j]);
    }
    return;
  }
  for (let sweep = 0; sweep < 3; sweep++) {
    for (const lane of rows) {
      flip(lane);
      const score = cost();
      if (score < best) best = score;
      else flip(lane);
    }
    rows = rows.slice().reverse();
  }
}


// Multiple actors can share one semantic rank. Fan those handoffs out
// horizontally inside their own rank when a later actor is above an
// earlier one. Keep all lane, phase and group memberships unchanged.
export function stepMainPath(workflow, layout, pitch) {
  // Folded rows already place the spine independently in each lane.
  // Moving those centers again can close a handoff or undo the fold.
  if (layout.spineOffsets) return;
  const nodes = new Map(workflow.nodes.map(n => [n.id, n]));
  const ranks = new Map();
  for (const id of workflow.mainPath) {
    const col = nodes.get(id)?.col;
    if (!ranks.has(col)) ranks.set(col, []);
    ranks.get(col).push(id);
  }
  layout.spineOffsets = new Map();
  for (const ids of ranks.values()) {
    const gap = Math.min(pitch, 96 / Math.max(1, ids.length - 1));
    ids.forEach((id, i) => layout.spineOffsets.set(id, Math.round((i - (ids.length - 1) / 2) * gap)));
  }
}
