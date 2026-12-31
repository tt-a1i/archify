import { frameConflicts, hasAutomaticRouteGeometry, refitBoxesToMargin } from './architecture-composition.mjs';
import { frameBounds, layout } from './architecture-boundaries.mjs';
import { readingArea } from './architecture-reading.mjs';
import { boundaryInsets } from './automatic-placement.mjs';
import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import {
  approachRanks, callerRanks, columnRanks, compactRanks, entryLaneRanks, feedbackRanks, flowFrameRanks, hubFrameRanks,
  foldedPathRanks, forwardForkRanks, layeredGraph, layeredRanks, packedFrameRanks, serviceRowRanks, sharedSinkRanks,
  sourceFrameRanks, splitPairRanks, throughFrameRanks,
} from './component-ranks.mjs';
import { placeDependencies } from './dependency-columns.mjs';
import { hasReplyCaption, stationGaps, routeLayers } from './layered-routing.mjs';
import { READABLE_FRAME_GAP } from './routing-geometry.mjs';
import { baseTierWidth, compactTierWidth, labelStation, tierCards, tierWidth } from './layered-text.mjs';
import { fanColumns, peerColumns, placePeers, sharedDependencies, sharedFrameRanks, sharedRanks } from './peer-columns.mjs';

const stationClearance = stationGaps.verticalStart + stationGaps.verticalTip;
const captionHeight = labelStation({ label: 'A' }, 0).height;
const compactPitch = captionHeight + stationClearance;
const frameMargin = 20;
const leftMargin = layout.margin + boundaryInsets().side;
const tierSpan = 1312;
const minimumTierWidth = 160;
const minimumColumnGap = 80;

function inlineStation(edge, label, gap, frames, connections) {
  let { start, tip } = stationGaps;
  for (const frame of frames) {
    const from = frame.wraps.includes(edge.from), to = frame.wraps.includes(edge.to);
    if (from === to) continue;
    // A singleton's side is exactly one inset away from its port.
    const inset = boundaryInsets(frame.pad).side + (frame.wraps.length === 1 ? READABLE_FRAME_GAP : stationGaps.border);
    if (from) start = Math.max(start, inset);
    else tip = Math.max(tip, inset);
  }
  // Mirror a single exposed marker's approach at the rim. Keep the
  // compact gutter between frames and for replies on separate tracks.
  if (frames.length && !hasReplyCaption(edge, connections)) {
    if (start > stationGaps.start && tip === stationGaps.tip) start += tip - stationGaps.border;
    else if (tip > stationGaps.tip && start === stationGaps.start) tip += start - stationGaps.border;
  }
  // Widen a nearly fitting gutter before breaking a caption across lines.
  const compact = label.width + start + tip > gap + stationGaps.start ? labelStation(edge, gap) : label;
  const station = compact.width < label.width ? compact : label;
  return { station, required: station.width + start + tip };
}

function columnOffsets(gaps, gap, available) {
  // A measured caption can use more than its share. Divide the balance
  // among the remaining gutters without squeezing that caption.
  let lane = gap;
  for (const [i, required] of [...gaps].sort((a, b) => b - a).entries()) {
    lane = Math.min(lane, Math.max(minimumColumnGap, Math.floor(available / (gaps.length - i))));
    if (required <= lane) break;
    available -= required;
  }
  const offsets = [0];
  for (const space of gaps) offsets.push(offsets.at(-1) + Math.max(lane, space));
  return offsets;
}

// Use the same width within a drawing and align card centers within each
// tier. Only the actual text contributes to a card's height.
function measure({ components, boundaries = [], connections }, ranks, pitch, longest, captions, {
  widthOverride, outerLane, landscape, compact,
}) {
  const columns = ranks.flat().map(n => n.x);
  const left = Math.min(...columns), right = Math.max(...columns);
  const cols = Math.ceil(right - left + 1);
  const gap = compact ? minimumColumnGap
    : cols <= 3 ? Math.max(108, Math.min(194, Math.ceil(longest) + 54))
    : cols === 4 ? (landscape ? 120 : 158) : cols === 5 ? 112 : 45;
  const rankOf = new Map(ranks.flatMap((row, i) => row.map(n => [n.id, { i, x: n.x - left }])));
  let top = 69;
  // On the height retry, spend spare top margin on the same marker
  // clearance as an inline caption without growing the drawing.
  if (pitch === undefined) {
    const spare = top - boundaryInsets().top - frameMargin;
    const extra = Math.floor(spare / Math.max(1, ranks.length - 1));
    pitch = Math.min(compactPitch + extra, captionHeight + stationGaps.start + stationGaps.tip);
    top -= (pitch - compactPitch) * (ranks.length - 1);
  }
  const spacing = ranks.map(() => pitch);
  // A lone return beside the last frame only needs its rim clearance
  // unless a caption on an adjacent vertical link requires more room.
  if (compact && ranks.at(-1).length === 1 && !ranks.at(-1)[0].frame && ranks.at(-2)?.some(n => n.frame)) {
    spacing[ranks.length - 1] = 0;
  }
  const gaps = Array(cols - 1).fill(0);
  const stations = new Map();
  for (const [edge, label] of captions) {
    const a = rankOf.get(edge.from), b = rankOf.get(edge.to);
    if (a.i === b.i && Math.abs(a.x - b.x) === 1 && !hasAuthoredLabelPlacement(edge)) {
      // A staggered pair spans parts of two gutters. Reserve both
      // before measuring the cards and interpolating their positions.
      const start = Math.min(a.x, b.x);
      const { station, required } = inlineStation(edge, label, gap, boundaries, connections);
      for (let i = Math.floor(start); i <= Math.ceil(start); i++) gaps[i] = Math.max(gaps[i], required);
      stations.set(edge, station);
    }
    if (a.x !== b.x || Math.abs(a.i - b.i) !== 1) continue;
    const lower = Math.max(a.i, b.i);
    const clearance = hasReplyCaption(edge, connections) ? 2 * stationGaps.verticalTip : stationClearance;
    spacing[lower] = Math.max(spacing[lower], label.height + clearance);
  }
  let offsets = columnOffsets(gaps, gap, tierSpan - cols * baseTierWidth);
  const budget = Math.floor((tierSpan - offsets.at(-1)) / cols / 2) * 2;
  if (budget < minimumTierWidth) return;
  const width = widthOverride ? Math.min(budget, widthOverride) : tierWidth(components, budget);
  // Empty gutters can force the reader to scale down the whole diagram,
  // including the title rails. Preserve measured card and caption widths.
  if (boundaries.length) {
    const framedEnd = ranks.some(row => row.some(n => n.x === right && n.frame));
    const rightMargin = framedEnd ? leftMargin : layout.margin;
    const available = readingArea.width - leftMargin - rightMargin - cols * width;
    if (offsets.at(-1) > available) offsets = columnOffsets(gaps, gap, available);
  }
  const boxes = tierCards(components, width);
  if (!boxes) return;
  // A wider caption should not turn a single-line title into a taller
  // card. Let a layout with fewer columns handle that case.
  if (width < baseTierWidth) {
    const wrapped = components.filter(c => boxes.get(c.id).channelRows.rows.title.parts);
    const base = tierCards(wrapped, baseTierWidth);
    if (!base || wrapped.some(c => !base.get(c.id).channelRows.rows.title.parts)) return;
  }
  const rows = [];
  // In a landscape retry the header inset still clears a bare return
  // track. The router can put its caption beside the frame instead.
  let y = top + (outerLane && !landscape && ranks[0].some(n => n.frame) ? captionHeight : 0), previous;
  for (const rank of ranks) {
    const frame = rank.find(n => n.frame)?.frame;
    // In tight tiers a caption between frames needs a clear strip between
    // the previous bottom rim and the following title rail.
    if (rows.length) y += spacing[rows.length];
    if (rows.length && previous !== frame) y += previous && frame ? 40 : 36;
    const height = Math.max(...rank.map(n => boxes.get(n.id).height));
    const cy = y + height / 2;
    for (const node of rank) {
      const box = boxes.get(node.id);
      const col = node.x - left;
      const start = Math.floor(col);
      const offset = offsets[start] + (col - start) * (offsets[Math.ceil(col)] - offsets[start]);
      const x = leftMargin + col * width + offset;
      Object.assign(box, { x, y: cy - box.height / 2, cx: x + width / 2, cy, rank: rows.length });
    }
    previous = frame;
    rows.push({ y, bottom: y + height });
    y += height;
  }
  // Even one frame can enclose an unrelated card in a mixed row.
  // Fit the rims before routing so stations move with their cards.
  if (!boundaries.length) return { boxes, rows, stations };
  const frames = frameBounds(boundaries, boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  if (frameConflicts(boxes, frames)) return;
  const fitted = refitBoxesToMargin(boxes, frames, { margin: [frameMargin, frameMargin], maximumShift: 0 });
  const first = components[0].id;
  const dy = fitted.get(first).y - boxes.get(first).y;
  return { boxes: fitted, stations, outerLane, rows: rows.map(({ y, bottom }) => ({ y: y + dy, bottom: bottom + dy })) };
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

export function layeredPlans(arch, { landscape = false } = {}) {
  if (!automaticGeometry(arch, !landscape)
      || arch.components.length < 5 || arch.components.length > 40
      || !(arch.connections?.length >= (landscape ? arch.components.length - 1 : 8)) || arch.connections.length > 64) return [];
  const offsets = arch.connections.some(hasAuthoredLabelPlacement);
  const { graph, connections, entryPlans } = layeredGraph(arch, { offsets });
  if (!graph || (landscape && graph.nested)) return [];
  const fan = !landscape && !offsets && fanColumns(graph);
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
  const plans = [], seen = new Set();
  function add(name, pitch, place, {
    keepPitch = false, outerLane = false, compact = false, fallback, alternateWidth = compactWidth,
  } = {}) {
    const widths = alternateWidth ? [[name, undefined], [name + '-compact', alternateWidth]] : [[name, undefined]];
    const primary = { place }, alternate = fallback && { place: fallback };
    for (const [planName, widthOverride] of widths) {
      // Share each rank search across widths, but tighten only the ranks
      // that actually routed at this width.
      let selected = primary;
      function build(rowPitch) {
        if (selected.ranks === undefined) selected.ranks = selected.place() ?? null;
        const { ranks } = selected;
        if (!ranks) return;
        const key = JSON.stringify([widthOverride, rowPitch, outerLane, compact,
          ranks.map(row => row.map(n => [n.id, n.x]))]);
        if (seen.has(key)) return;
        seen.add(key);
        const layout = measure(arch, ranks, rowPitch, longest, captions, { widthOverride, outerLane, landscape, compact });
        if (!layout) return;
        const router = routeLayers(layout, connections, arch.boundaries ?? []);
        if (router) return { boxes: layout.boxes, router };
      }
      function prepare() {
        const plan = build(pitch);
        if (plan || !alternate) return plan;
        selected = alternate;
        return build(pitch);
      }
      plans.push([planName, prepare, keepPitch || offsets ? undefined : () => build()]);
    }
  }
  const longest = Math.max(...arch.connections.map(e => minimumNodeTextWidth(e.label, 11)));
  const captions = arch.connections.filter(edge => edge.label).map(edge => [edge, labelStation(edge, 0)]);
  if (landscape) {
    const cols = 4;
    // Leave a second caption track in a dense grid. A request and its
    // reply count as a single link when estimating the branching.
    const pitch = graph.links.length > graph.nodes.length ? 94 : 78;
    add('columns', pitch, () => columnRanks(graph, cols));
    // Try tighter columns before a folded path can satisfy the height limit.
    const path = foldedPathRanks(graph, cols);
    if (path) add('folded-path', 72, () => path);
    if (arch.boundaries?.length === 1) {
      add('through-frame', 60, () => throughFrameRanks(graph), { keepPitch: true, outerLane: true });
      const services = serviceRowRanks(graph, cols);
      if (services) add('service-row', 64, () => services, { outerLane: true, compact: true });
    }
    const callers = callerRanks(graph, cols);
    if (callers) add('callers', 64, () => callers, { outerLane: true });
    const source = sourceFrameRanks(graph, cols);
    if (source) add('source-frame', 64, () => source, { outerLane: true });
    const entry = { anchor: true, entryRow: true };
    add('entry-row', 72, () => compactRanks(graph, cols, 0, 0.5, 0, entry));
    if (graph.nodes.length > 2 * cols) {
      add('entry-row-clear', 72, () => compactRanks(graph, cols, 0, 0.5, 0, { ...entry, clearSpans: true }));
      add('entry-row-branch', 72, () => compactRanks(graph, cols, 0, 0.5, 1, { ...entry, alternate: true }));
    }
    if (arch.boundaries?.length >= 3) {
      add('adjacent-frames', 78, () => compactRanks(graph, cols, 0, 1, 0, { anchor: true, side: 'adjacent' }));
      for (const width of [cols, cols - 1]) {
        const rows = flowFrameRanks(graph, width);
        add('flow-frames-' + width, compactPitch, () => rows, {
          keepPitch: true, outerLane: true,
          fallback: () => flowFrameRanks(graph, width, { relaxed: true }),
        });
        const forward = rows && forwardForkRanks(graph, rows);
        if (forward) add('forward-fork-' + width, compactPitch, () => forward, {
          keepPitch: true, outerLane: true, alternateWidth: minimumTierWidth,
        });
      }
    }
    return plans;
  }
  const entry = graph.links.filter(({ a, b }) => a.source && !a.frame && !b.frame && b.out.some(n => n.frame))
    .sort((u, v) => u.b.out.length - v.b.out.length || v.main - u.main)[0];
  const canMix = !offsets && !graph.nested;
  if (entryPlans) {
    // When every tier has a frame, its rim already provides clearance.
    const pitch = graph.nodes.every(n => n.frame) ? compactPitch : 64;
    for (const [name, ranks, options] of entryPlans) {
      const alternateWidth = ranks.some(row => row.length === 5) ? minimumTierWidth : compactWidth;
      add(name, options?.pitch ?? pitch, () => ranks, { compact: true, alternateWidth, ...options });
    }
  }
  const besideFrame = () => fold(3, 4, 0, 0.5, 94, { side: 'inline', anchor: true });
  // The ordinary tree planner can stack both the entry chain and every
  // local caller above the service. Try the side lane even for a tree.
  if (arch.connections.length < arch.components.length) {
    if (entry && canMix) besideFrame();
    return plans;
  }
  const pair = canMix && splitPairRanks(graph);
  if (pair) add('split-pair', 78, () => pair, { compact: pair[0].length > 1 });
  const hubs = graph.nodes.filter(n => n.out.length >= 3).sort((a, b) => b.out.length - a.out.length);
  const common = hubs[1]?.out.filter(n => hubs[0].out.includes(n));
  if (common?.length >= 3) {
    const peers = !offsets && peerColumns(graph, hubs);
    if (peers) return peerPlans('facing-peers-', { groups: peers });
    const split = sharedDependencies(graph, hubs, common);
    if (split && !arch.boundaries?.length) {
      for (const inset of [1, 2]) add('shared-dependencies-' + inset, 60, () => sharedRanks(split, inset));
      if (!offsets && longest > 2 * 160) plans.push(['dependency-columns', () => placeDependencies(arch, split)]);
    } else if (split && canMix) {
      add('shared-frame', 64, () => sharedFrameRanks(graph, split), {
        compact: true, fallback: () => sharedFrameRanks(graph, split, { aligned: true }),
      });
    }
  }
  // Compare a depth-first hierarchy with shorter folded layouts. Limit
  // the number of columns so even a full row leaves legible text space.
  const wide = arch.components.length > 12 ? 5 : 4, narrow = wide - 1;
  if (canMix && arch.boundaries?.length) {
    const lane = entryLaneRanks(graph, 4);
    if (lane) add('entry-lane', 64, () => lane, { outerLane: true, compact: true });
    const feedback = feedbackRanks(graph, wide);
    if (feedback) add('feedback', compactPitch, () => feedback, { keepPitch: true, compact: true });
  }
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
  // A one-card boundary needs no rank of its own. Let it trade places
  // with unframed neighbors and check the resulting rims before routing.
  const mixedFrames = arch.boundaries?.length > 1 && graph.nodes.some(n => !n.frame);
  if (canMix && mixedFrames && arch.boundaries.some(f => f.wraps.length === 1)) {
    const mixed = { ...graph, groups: [graph.nodes] };
    add('mixed-frames', 78, () => compactRanks(mixed, wide, 0, 2, 0));
    add('mixed-frames-balanced', 78, () => compactRanks(mixed, wide, 0, 1, 1));
    add('mixed-frames-clear', 78, () => compactRanks(mixed, wide, 0, 0.5, 0, { anchor: true, clearSpans: true }));
  }
  if (canMix && (manyFrames || mixedFrames)) {
    if (manyFrames) {
      const hub = hubFrameRanks(graph);
      if (hub) add('hub-frames', 78, () => hub, { outerLane: true, compact: true });
      const approach = approachRanks(graph);
      if (approach) add('approach', compactPitch, () => approach, { keepPitch: true, compact: true });
    }
    const ranks = sharedSinkRanks(graph, wide);
    if (ranks) add('shared-sink', 78, () => ranks, { outerLane: true });
    else {
      const packed = packedFrameRanks(graph, wide);
      if (packed) add('packed-siblings', compactPitch, () => packed, {
        keepPitch: true, outerLane: mixedFrames, compact: mixedFrames,
      });
      // Fold a full band once if a narrower grid can keep every straight
      // connection clear. Leave room for a return and an outside approach.
      if (packed?.some(row => row.length > narrow)) {
        const folded = packedFrameRanks(graph, narrow, { clearSpans: true });
        if (folded) add('packed-siblings-narrow', captionHeight + 2 * stationGaps.tip,
          () => folded, { keepPitch: true, outerLane: true });
      }
    }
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
    // Keep callbacks close to the caller. The frame insets already
    // separate the entry tier from the services answering it.
    fold(3, narrow, 0, 0.5, canMix && graph.hasCallbacks ? compactPitch : 94, { anchor: true });
  }
  fold(8, wide, 1, 0.5, 78, { anchor: true });
  // An extra row in every narrow region quickly adds a screenful of height.
  if (!manyFrames && graph.groups.length <= 3) fold(11, narrow, 1, 0.7, 78, { anchor: true });
  if (arch.boundaries?.length) {
    // Compare ordinary spacing with extra room for the forwarding elbow
    // when the caller and gateway only need to skirt one service frame.
    if (entry) {
      const ranks = compactRanks(graph, wide, 0, 0.3, 13, { entry });
      add('gateway', 114, () => ranks, { keepPitch: true });
      if (canMix && arch.boundaries.length === 1) add('gateway-inline', 78, () => ranks, { keepPitch: true });
    }
    if (!manyFrames) besideFrame();
    fold(9, 4, 0, 0.25, 84, { side: 'top', anchor: true });
    fold(5, 5, 1, 1, manyFrames ? compactPitch : 94, { side: 'split', anchor: true });
    if (!manyFrames) fold(4, 5, 0, 0.3, 108, { side: 'top' });
  }
  return plans;
}
