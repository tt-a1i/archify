import { usesAutomaticLayout } from '../shared/automatic-layout.mjs';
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
  const gap = cols <= 3 ? 194 : cols === 4 ? 158 : cols === 5 ? 74 : 45;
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

export function layeredPlans(arch) {
  if (arch.layout?.mode !== 'auto' || !usesAutomaticLayout(arch)
      || arch.components.length < 5 || arch.components.length > 40
      || !(arch.connections?.length >= 8) || arch.connections.length > 64) return [];
  const graph = architectureGraph(arch);
  if (!graph) return [];
  const fan = fanColumns(graph);
  if (fan) return [256, 224, 200].map(width => ['fan-' + width, () => placePeers(arch, fan.groups, width, fan.entry)]);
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
    const peers = peerColumns(graph, hubs);
    if (peers) return [216, 236, 208].map(width => ['facing-peers-' + width, () => placePeers(arch, peers, width)]);
    const split = !arch.boundaries?.length && sharedDependencies(graph, hubs, common);
    if (split) {
      for (const inset of [1, 2]) add('shared-dependencies-' + inset, 60, () => sharedRanks(split, inset));
      if (longest > 2 * 160) plans.push(['dependency-columns', () => placeDependencies(arch, split)]);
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
  for (const [cols, extra, pitch] of [[wide, 2, 78], [narrow, 1, 78], [narrow, 3, 78], [wide, 3, 104]]) {
    add('tiers-' + cols + '-' + extra, pitch, () => layeredRanks(graph, cols, extra));
  }
  const folds = [
    [wide, 2, 2, 78], [narrow, 1, 0.8, 104], [wide, 1, 2.5, 104], [narrow, 2, 0.5, 104],
    [wide, 2, 0.35, 78], [wide + 1, 1, 1, 78], [narrow, 1, 2, 78], [narrow, 1, 0.25, 78],
  ];
  for (const [seed, [cols, extra, flow, pitch]] of folds.entries()) {
    add('folded-tiers-' + seed, pitch, () => compactRanks(graph, cols, extra, flow, seed));
  }
  if (arch.boundaries?.length) {
    for (const [cols, extra, flow, pitch, seed] of [[4, 1, 0.9, 83, 9], [5, 0, 0.3, 108, 4], [5, 1, 0.9, 83, 3], [4, 1, 0.65, 83, 8]]) {
      add('beside-frame-' + seed, pitch, () => compactRanks(graph, cols, extra, flow, seed, true));
    }
  }
  return plans;
}
