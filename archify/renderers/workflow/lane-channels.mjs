import { sideChannels, pairedChannels, refineTracks } from '../shared/side-channels.mjs';
import { wrappedLines } from '../shared/wrapped-lines.mjs';
import { workflowLabelWidth, laneHeaderWidth } from './workflow-layout.mjs';

// Keep lane and rank order, folding ranks down the page. A separate
// horizontal departure for each label keeps it clear of every return.
export function laneChannels(workflow, layout, paired = false) {
  const split = Math.ceil(layout.colXs.length / 2);
  const banks = [[], []];
  for (const node of workflow.nodes) banks[Number(node.col >= split)].push(node);
  const measure = edge => {
    const parts = edge.label ? wrappedLines(edge.label, paired ? 48 : 114, 8) : [];
    return {
      parts, width: Math.ceil(Math.max(0, ...parts.map(line => workflowLabelWidth(line, edge)))) + 8,
      height: 14 + 11 * Math.max(0, parts.length - 1),
    };
  };
  const { cardWidth, extents, channels, gap = 0 } = paired
    ? pairedChannels(banks, workflow.edges, measure)
    : sideChannels(workflow.nodes, workflow.edges, measure);
  const header = Math.ceil(Math.max(...workflow.lanes.map(laneHeaderWidth)));
  const center = layout.laneX + header + extents[0] + cardWidth / 2;
  layout.laneW = header + extents[0] + cardWidth + extents[1];
  layout.defaultViewBoxWidth = layout.laneX + layout.laneW + 16;
  layout.compactLaneWidth = undefined;
  layout.colXs.fill(center);
  if (paired) {
    layout.colXs.fill(center + cardWidth + gap, split);
    layout.laneW += cardWidth + gap;
    layout.defaultViewBoxWidth += cardWidth + gap;
  }
  layout.nodeOffsets = new Map();
  layout.stackExits = [];
  layout.laneHeights = workflow.lanes.map(lane => {
    const members = workflow.nodes.filter(node => node.lane === lane.id);
    let height = 0;
    for (const node of members) {
      layout.nodeOffsets.set(node.id, height + node.height / 2);
      height += node.height + 32;
    }
    for (const node of members) layout.nodeOffsets.set(node.id, layout.nodeOffsets.get(node.id) - (height - 32) / 2);
    return layout.laneTitleH + Math.max(74, height);
  });
  layout.channels = channels;
}

// Keep semantic ranks and lane membership. Each lane starts left to right,
// then reverses direction on each new baseline. Only the measured centers change.
export function wrapLaneRanks(workflow, layout, limit) {
  const ranks = layout.colXs.length;
  const columns = Math.min(limit, ranks);
  const width = Math.max(layout.nodeW, ...workflow.nodes.map(n => n.width || 200));
  const pitch = width + (limit === 3 ? 112 : 72);
  const left = layout.laneX + Math.max(...workflow.lanes.map(laneHeaderWidth)) + 36 + width / 2;
  layout.colXs = layout.colXs.map((_, rank) => left + (Math.floor(rank / columns) % 2 ? columns - 1 - rank % columns : rank % columns) * pitch);
  layout.laneW = left + (columns - 1) * pitch + width / 2 + 40 - layout.laneX;
  layout.defaultViewBoxWidth = layout.laneX + layout.laneW + 16;
  layout.compactLaneWidth = undefined;
  if (columns === ranks) return;
  layout.nodeOffsets = new Map();
  layout.stackExits = [];
  layout.laneHeights = workflow.lanes.map(lane => {
    const members = workflow.nodes.filter(n => n.lane === lane.id).sort((a, b) => a.col - b.col);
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

// Read ranks within their own lane. A global modulo would leave holes
// where a different lane owns a rank. Rows have independent heights and
// alternate direction so a turn stays on the same side of the lane.
export function laneGrid(workflow, layout, mode) {
  const columns = mode === 'columns';
  const compact = mode === 'compact';
  const native = columns || mode === 'bands';
  const rows = workflow.lanes.map(lane => {
    const members = workflow.nodes.filter(n => n.lane === lane.id).sort((a, b) => a.col - b.col);
    const size = columns || compact || mode === 'staggered' ? 1 : native ? 3 : 2;
    const lines = [];
    for (let i = 0; i < members.length; i += size) {
      const row = members.slice(i, i + size);
      lines.push(row.map((node, j) => ({ node, col: lines.length % 2 ? size - j - 1 : j })));
    }
    return lines;
  });
  const width = Math.max(...workflow.nodes.map(n => n.width));
  const header = Math.ceil(Math.max(...workflow.lanes.map(laneHeaderWidth))) + 24;
  const start = layout.laneX;
  let centers, gap;
  if (columns) {
    const cell = Math.max(header, width + 48);
    const pitch = cell + 60;
    layout.columnFrames = new Map(workflow.lanes.map((lane, i) =>
      [lane.id, { x: start + i * pitch, width: cell }]));
    layout.laneW = pitch * workflow.lanes.length - 60;
    centers = workflow.lanes.map(l => layout.columnFrames.get(l.id).x + cell / 2);
  } else if (native) {
    centers = Array.from({ length: 3 }, (_, i) => start + header + width / 2 + i * (width + 108));
    layout.laneW = centers.at(-1) + width / 2 + 32 - start;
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
    const plan = pairedChannels(banks, workflow.edges, edge => {
      const parts = edge.label ? wrappedLines(edge.label, 36, 8) : [];
      return {
        parts, width: Math.ceil(Math.max(0, ...parts.map(line => workflowLabelWidth(line, edge)))) + 8,
        height: 14 + 11 * Math.max(0, parts.length - 1),
      };
    }, true);
    layout.channels = plan.channels;
    gap = plan.gap;
    const first = start + header + plan.extents[0] + width / 2;
    centers = [first, first + width + plan.gap];
    layout.laneW = centers[1] + width / 2 + plan.extents[1] - start;
  }
  layout.defaultViewBoxWidth = start + layout.laneW + 16;
  layout.compactLaneWidth = undefined;
  layout.gridCenters = new Map();
  layout.laneHeights = rows.map((lines, i) => {
    let top = layout.laneTitleH + 24;
    for (const line of lines) {
      const height = Math.max(...line.map(c => c.node.height));
      const offset = native ? 0 : rowOffset(line, layout.channels);
      for (const { node, col } of line) {
        const shift = Math.max(0, col ? offset : -offset);
        layout.gridCenters.set(node.id, [centers[columns ? i : col], top + height / 2 + shift]);
      }
      top += height + 48 + Math.abs(offset);
    }
    return Math.max(layout.laneTitleH + 74, top - 16);
  });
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
  if (mode === 'adjacent' || mode === 'staggered' || mode === 'compact') {
    // Move entire lanes, never individual steps across ownership boundaries.
    // Preserve the relative order of lanes on the declared main path.
    const lanes = new Map(rows.map((row, i) => [row, workflow.lanes[i]]));
    const spine = new Set((workflow.mainPath ?? []).map(id => positions.get(id)?.cell.node.lane));
    const fixed = rows.filter(row => spine.has(lanes.get(row).id));
    function scoreOrder() {
      let index = 0;
      for (const lane of rows) {
        for (const line of lane) {
          for (const cell of line) positions.get(cell.node.id).index = index;
          index++;
        }
      }
      return cost();
    }
    for (let sweep = 0; sweep < 3; sweep++) {
      const before = best;
      for (const row of rows.slice()) {
        const initial = rows.indexOf(row);
        rows.splice(initial, 1);
        let at = initial, mirror = false;
        for (let i = 0; i <= rows.length; i++) {
          rows.splice(i, 0, row);
          if (fixed.every((lane, j) => !j || rows.indexOf(lane) > rows.indexOf(fixed[j - 1]))) {
            for (const reflected of [false, true]) {
              const score = scoreOrder();
              if (score < best) { best = score; at = i; mirror = reflected; }
              flip(row);
            }
          }
          rows.splice(i, 1);
        }
        if (mirror) flip(row);
        rows.splice(at, 0, row);
      }
      if (best === before) break;
    }
    if (mode === 'compact') {
      // Each singleton may switch face to remove a remaining inversion.
      // For a tie favor runs that can share a row.
      const packedCost = () => {
        let count = 0;
        for (const lane of rows) {
          for (let i = 0; i + 1 < lane.length; i++) {
            if (lane[i][0].col !== lane[i + 1][0].col) { count++; i++; }
          }
        }
        return scoreOrder() - 4 * count;
      };
      let score = packedCost();
      for (let sweep = 0; sweep < 3; sweep++) {
        for (const line of rows.flat()) {
          line[0].col = 1 - line[0].col;
          const next = packedCost();
          if (next < score) score = next;
          else line[0].col = 1 - line[0].col;
        }
      }
    }
    workflow.lanes = rows.map(row => lanes.get(row));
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
