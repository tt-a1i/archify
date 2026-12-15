import { sideChannels, pairedChannels } from '../shared/side-channels.mjs';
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
