import { sideChannels } from '../shared/side-channels.mjs';
import { wrappedLines } from '../shared/wrapped-lines.mjs';
import { workflowLabelWidth, laneHeaderWidth } from './workflow-layout.mjs';

// Keep lane and rank order, folding ranks down the page. A separate
// horizontal departure for each label keeps it clear of every return.
export function laneChannels(workflow, layout) {
  const { cardWidth, extents, channels } = sideChannels(workflow.nodes, workflow.edges, edge => {
    const parts = edge.label ? wrappedLines(edge.label, 114, 8) : [];
    return {
      parts, width: Math.ceil(Math.max(0, ...parts.map(line => workflowLabelWidth(line, edge)))) + 8,
      height: 14 + 11 * Math.max(0, parts.length - 1),
    };
  });
  const header = Math.ceil(Math.max(...workflow.lanes.map(laneHeaderWidth)));
  const center = layout.laneX + header + extents[0] + cardWidth / 2;
  layout.laneW = header + extents[0] + cardWidth + extents[1];
  layout.defaultViewBoxWidth = layout.laneX + layout.laneW + 16;
  layout.compactLaneWidth = undefined;
  layout.colXs.fill(center);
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
