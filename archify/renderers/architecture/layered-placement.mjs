import { hasAutomaticRouteGeometry, refitBoxesToMargin } from './architecture-composition.mjs';
import { frameBounds } from './architecture-boundaries.mjs';
import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { architectureGraph, compactRanks, layeredRanks } from './component-ranks.mjs';
import { placeDependencies } from './dependency-columns.mjs';
import { routeLayers } from './layered-routing.mjs';
import { compactTierWidth, labelStation, tierCards, tierWidth } from './layered-text.mjs';
import { fanColumns, peerColumns, placePeers, sharedDependencies, sharedRanks } from './peer-columns.mjs';

const stationClearance = 28;
const compactPitch = labelStation({ label: 'A' }, 0).height + stationClearance;

// Use the same width within a drawing and align card centers within each
// tier. Only the actual text contributes to a card's height.
function measure({ components, boundaries = [] }, ranks, pitch, longest, captions, widthOverride) {
  const columns = ranks.flat().map(n => n.x);
  const left = Math.min(...columns);
  const cols = Math.ceil(Math.max(...columns) - left + 1);
  // Keep five-column gaps wide enough for short single-line captions (up to
  // ~84 px plus the 28 px start/arrowhead clearance) without forcing detours.
  const gap = cols <= 3 ? Math.max(108, Math.min(194, Math.ceil(longest) + 54))
    : cols === 4 ? 158 : cols === 5 ? 112 : 45;
  const budget = Math.floor((1312 - (cols - 1) * gap) / cols / 2) * 2;
  const width = widthOverride ? Math.min(budget, widthOverride) : tierWidth(components, budget);
  const boxes = tierCards(components, width);
  if (!boxes) return;
  // A direct vertical run needs the whole mask plus the start and tip
  // clearances used by the station search, even in the tightest tiers.
  const rankOf = new Map(ranks.flatMap((row, i) => row.map(n => [n.id, { i, x: n.x }])));
  const spacing = ranks.map(() => pitch);
  for (const [edge, height] of captions) {
    const a = rankOf.get(edge.from), b = rankOf.get(edge.to);
    if (a.x !== b.x || Math.abs(a.i - b.i) !== 1) continue;
    const lower = Math.max(a.i, b.i);
    spacing[lower] = Math.max(spacing[lower], height + stationClearance);
  }
  const rows = [];
  let y = 69, previous;
  for (const rank of ranks) {
    const frame = rank.find(n => n.frame)?.frame;
    if (rows.length) y += spacing[rows.length] + (previous !== frame ? 36 : 0);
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
  // Move overflowing nested rims before routing so paths, cards and
  // caption stations stay in the same coordinate system.
  if (boundaries.length < 2) return { boxes, rows };
  const frames = frameBounds(boundaries, boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  const fitted = refitBoxesToMargin(boxes, frames, { margin: [20, 20], maximumShift: 0 });
  const first = components[0].id;
  const dy = fitted.get(first).y - boxes.get(first).y;
  return { boxes: fitted, rows: rows.map(({ y, bottom }) => ({ y: y + dy, bottom: bottom + dy })) };
}

// Only the tier router can reserve a caption at a user-specified
// displacement from each prospective path. Bank stations are fixed.
export function automaticGeometry(arch, allowOffsets = false) {
  return arch.layout?.mode === 'auto' && !arch.meta?.viewBox
    && Object.keys(arch.layout).every(key => key === 'mode')
    && !arch.boundaries?.some(frame => frame.pad !== undefined)
    && !arch.components.some(c => c.pos || c.size || c.row !== undefined || c.col !== undefined)
    && (arch.connections ?? []).every(e => hasAutomaticRouteGeometry(e)
      && [e.fromSide, e.toSide].every(side => !side || side === 'auto')
      && e.width === undefined && e.labelAt === undefined && e.labelSegment === undefined
      && (allowOffsets || !hasAuthoredLabelPlacement(e)));
}

export function layeredPlans(arch) {
  if (!automaticGeometry(arch, true)
      || arch.components.length < 5 || arch.components.length > 40
      || !(arch.connections?.length >= 8) || arch.connections.length > 64) return [];
  const graph = architectureGraph(arch);
  if (!graph) return [];
  const offsets = arch.connections.some(hasAuthoredLabelPlacement);
  const fan = !offsets && fanColumns(graph);
  const naturalWidth = tierWidth(arch.components);
  const compactWidth = compactTierWidth(arch.components, naturalWidth);
  function peerPlans(name, columns) {
    const widths = [...new Set([
      naturalWidth,
      ...(compactWidth ? [compactWidth] : []),
      Math.min(naturalWidth, 220),
      Math.min(naturalWidth, 200),
    ])];
    return widths.map(width => [name + width, () => placePeers(arch, columns, width)]);
  }
  if (fan) return peerPlans('fan-', fan);
  // The existing chain and small tree planners already place their
  // spine directly. Dense graphs also need to plan the corridors.
  if (arch.connections.length < arch.components.length) return [];
  const plans = [], seen = new Set();
  function add(name, pitch, place, { keepPitch = false } = {}) {
    const widths = compactWidth ? [[name, undefined], [name + '-compact', compactWidth]] : [[name, undefined]];
    let cachedRanks;
    for (const [planName, widthOverride] of widths) {
      function build(rowPitch) {
        if (cachedRanks === undefined) cachedRanks = place() ?? null;
        if (!cachedRanks) return;
        const key = JSON.stringify([widthOverride ?? 'natural', rowPitch, cachedRanks.map(row => row.map(n => [n.id, n.x]))]);
        if (seen.has(key)) return;
        seen.add(key);
        const layout = measure(arch, cachedRanks, rowPitch, longest, captions, widthOverride);
        if (!layout) return;
        const router = routeLayers(layout, arch.connections, arch.boundaries ?? []);
        if (router) return { boxes: layout.boxes, router };
      }
      plans.push([planName, () => build(pitch), keepPitch || offsets ? undefined : () => build(compactPitch)]);
    }
  }
  const longest = Math.max(...arch.connections.map(e => minimumNodeTextWidth(e.label, 11)));
  const captions = arch.connections.filter(edge => edge.label).map(edge => [edge, labelStation(edge, 0).height]);
  const hubs = graph.nodes.filter(n => n.out.length >= 3).sort((a, b) => b.out.length - a.out.length);
  const common = hubs[1]?.out.filter(n => hubs[0].out.includes(n));
  if (common?.length >= 3) {
    const peers = !offsets && peerColumns(graph, hubs);
    if (peers) return peerPlans('facing-peers-', { groups: peers });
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
    // This plan pins the caller and gateway outside the service frame. Its
    // extra clearance keeps the forwarding elbow on the direct approach.
    if (entry) add('gateway', 114, () => compactRanks(graph, wide, 0, 0.3, 13, { entry }), { keepPitch: true });
    if (!manyFrames) fold(3, 4, 0, 0.5, 94, { side: 'inline', anchor: true });
    fold(9, 4, 0, 0.25, 84, { side: 'top', anchor: true });
    fold(5, 5, 1, 1, 94, { side: 'split', anchor: true });
    if (!manyFrames) fold(4, 5, 0, 0.3, 108, { side: 'top' });
  }
  return plans;
}
