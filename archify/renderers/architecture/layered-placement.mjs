import { usesAutomaticLayout } from '../shared/automatic-layout.mjs';
import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { architectureGraph, compactRanks, layeredRanks } from './component-ranks.mjs';
import { placeDependencies } from './dependency-columns.mjs';
import { routeLayers } from './layered-routing.mjs';
import { tierCards } from './layered-text.mjs';
import { fanColumns, peerColumns, placePeers, sharedDependencies, sharedRanks } from './peer-columns.mjs';

// Use the same width within a drawing and align card centers within each
// tier. Only the actual text contributes to a card's height.
function measure(components, ranks, pitch) {
  const columns = ranks.flat().map(n => n.x);
  const left = Math.min(...columns);
  const cols = Math.ceil(Math.max(...columns) - left + 1);
  // Keep five-column gaps wide enough for short single-line captions (up to
  // ~84 px plus the 28 px start/arrowhead clearance) without forcing detours.
  const gap = cols <= 3 ? 194 : cols === 4 ? 158 : cols === 5 ? 112 : 45;
  const width = Math.min(264, Math.floor((1312 - (cols - 1) * gap) / cols / 2) * 2);
  const boxes = tierCards(components, width);
  if (!boxes) return;
  const rows = [];
  let y = 69, previous;
  for (const rank of ranks) {
    const frame = rank.find(n => n.frame)?.frame;
    if (rows.length) y += pitch + (previous !== frame ? 36 : 0);
    const height = Math.max(...rank.map(n => boxes.get(n.id).height));
    const cy = y + height / 2;
    for (const node of rank) {
      const box = boxes.get(node.id);
      const x = 70 + (node.x - left) * (width + gap);
      Object.assign(box, { x, y: cy - box.height / 2, cx: x + width / 2, cy, rank: rows.length });
    }
    previous = frame;
    rows.push({ y, bottom: y + height });
    y += height;
  }
  return { boxes, rows };
}

// Only the tier router can reserve a caption at a user-specified
// displacement from each prospective path. Bank stations are fixed.
export const layeredControls = { allowLabelOffsets: true };

export function layeredPlans(arch) {
  if (arch.layout?.mode !== 'auto' || !usesAutomaticLayout(arch, layeredControls)
      || arch.components.length < 5 || arch.components.length > 40
      || !(arch.connections?.length >= 8) || arch.connections.length > 64) return [];
  const graph = architectureGraph(arch);
  if (!graph) return [];
  const offsets = arch.connections.some(hasAuthoredLabelPlacement);
  const fan = !offsets && fanColumns(graph);
  if (fan) return [256, 224, 200].map(width => ['fan-' + width, () => placePeers(arch, fan, width)]);
  // The existing chain and small tree planners already place their
  // spine directly. Dense graphs also need to plan the corridors.
  if (arch.connections.length < arch.components.length) return [];
  const plans = [], seen = new Set();
  function add(name, pitch, place) {
    plans.push([name, () => {
      const ranks = place();
      if (!ranks) return;
      const key = JSON.stringify([pitch, ranks.map(row => row.map(n => [n.id, n.x]))]);
      if (seen.has(key)) return;
      seen.add(key);
      const layout = measure(arch.components, ranks, pitch);
      if (!layout) return;
      const router = routeLayers(layout, arch.connections, arch.boundaries ?? []);
      if (router) return { boxes: layout.boxes, router };
    }]);
  }
  const longest = Math.max(...arch.connections.map(e => minimumNodeTextWidth(e.label, 11)));
  const hubs = graph.nodes.filter(n => n.out.length >= 3).sort((a, b) => b.out.length - a.out.length);
  const common = hubs[1]?.out.filter(n => hubs[0].out.includes(n));
  if (common?.length >= 3) {
    const peers = !offsets && peerColumns(graph, hubs);
    if (peers) return [216, 236, 208].map(width => ['facing-peers-' + width, () => placePeers(arch, { groups: peers }, width)]);
    const split = !arch.boundaries?.length && sharedDependencies(graph, hubs, common);
    if (split) {
      for (const inset of [1, 2]) add('shared-dependencies-' + inset, 60, () => sharedRanks(split, inset));
      if (!offsets && longest > 2 * 160) plans.push(['dependency-columns', () => placeDependencies(arch, split)]);
    }
  }
  // Compare a depth-first hierarchy with shorter folded layouts. Limit
  // the number of columns so even a full row leaves legible text space.
  const wide = arch.components.length > 12 ? 5 : 4, narrow = wide - 1;
  // Captions too long for even four ordinary lines need room in the
  // vertical gaps between tiers. Leave space for a second line of traffic.
  if (longest > 4 * 160) {
    add('wide-captions', 148, () => compactRanks(graph, wide, 2, 2, 2));
    add('wide-captions-staggered', 166, () => layeredRanks(graph, narrow, 2));
  }
  // Frame titles and rims already separate the bands. Extra ranks in
  // every frame make a tall drawing and multiply the bypass routes.
  const manyFrames = arch.boundaries?.length > 2;
  const tiers = manyFrames ? [[wide, 2, 78]] : [[wide, 2, 78], [narrow, 1, 78], [wide, 3, 104]];
  for (const [cols, extra, pitch] of tiers) {
    add('tiers-' + cols + '-' + extra, pitch, () => layeredRanks(graph, cols, extra));
  }
  // Keep the number of full routing passes bounded. Compare a few
  // longer forward hierarchies with tight tiers and with arrangements
  // that leave a lane beside each frame for its external endpoints.
  function fold(seed, cols, extra, flow, pitch, options = {}) {
    const name = options.side ? 'beside-frame-' : options.anchor ? 'compact-tiers-' : 'folded-tiers-';
    add(name + seed, pitch, () => compactRanks(graph, cols, extra, flow, seed, options));
  }
  fold(0, wide, 2, 2, 78);
  if (!manyFrames) {
    fold(1, narrow, 1, 0.8, 104);
    fold(2, wide, 1, 2.5, 104);
    fold(5, wide + 1, 1, 1, 78);
    fold(7, narrow, 1, 0.25, 78);
    fold(3, narrow, 0, 0.5, 94, { anchor: true });
  }
  fold(8, wide, 1, 0.5, 78, { anchor: true });
  // An extra row in every narrow region quickly adds a screenful of height.
  if (!manyFrames && graph.groups.length <= 3) fold(11, narrow, 1, 0.7, 78, { anchor: true });
  if (arch.boundaries?.length) {
    const entry = graph.links.find(({ a, b }) => a.source && !a.frame && !b.frame && b.out.some(n => n.frame));
    if (entry) add('gateway', 114, () => compactRanks(graph, wide, 0, 0.3, 13, { entry }));
    if (!manyFrames) fold(3, 4, 0, 0.5, 94, { side: 'inline', anchor: true });
    fold(9, 4, 0, 0.25, 84, { side: 'top', anchor: true });
    fold(5, 5, 1, 1, 94, { side: 'split', anchor: true });
    if (!manyFrames) fold(4, 5, 0, 0.3, 108, { side: 'top' });
  }
  return plans;
}
