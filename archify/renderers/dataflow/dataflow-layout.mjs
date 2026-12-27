import { DESKTOP_READER_DIAGRAM_WIDTH, meetsDesktopReadabilityFloor, minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { textUnits } from '../shared/utils.mjs';
import { hasPinnedFlowGeometry, hasPinnedFlowPosition } from './joint-label-routing.mjs';
import { balancedCaption, FLOW_LABEL_HEIGHT, flowLabelSize } from './label-capacity.mjs';
import { assignStageRows, nodeGap, rowTops, stageRowBounds } from './stage-rows.mjs';
import { asArray, isFinitePoint, polylineSegments, segmentRectClearanceWithin } from '../shared/geometry.mjs';

export const nodeTextFit = {
  sublabelPreferred: 7,
  sublabelMinimum: 6,
  tagPreferred: 7,
  tagMinimum: 6,
};

export const layoutFailure = error => error?.archifyDiagnostics?.length
  && error.message.startsWith('Data-flow layout validation failed:');

export const layout = {
  stageY: 46,
  stageH: 36,
  stageBottomPad: 74,
  leftX: 100,
  colGap: 215,
  stageW: 168,
  nodeW: 112,
  labelH: FLOW_LABEL_HEIGHT,
  cardInset: 14,
  labelInset: 8,
  portInset: 16,
  trackGap: 14,
  minimumFlowLength: 34,
};
export const diagramAreaTop = layout.stageY + layout.stageH + 22;
// Every route search, including nested validation probes, must see the
// same column centers. Isolate alternate measurements per compile with a
// synchronous stack (no node:async_hooks dependency).
const columnStack = [];
const columns = {
  getStore: () => (columnStack.length ? columnStack[columnStack.length - 1] : undefined),
  run(store, fn) {
    columnStack.push(store);
    try {
      return fn();
    } finally {
      columnStack.pop();
    }
  },
};
export const stageX = index => columns.getStore()?.sizes[index]?.center ?? layout.leftX + index * layout.colGap;
export const stageWidth = index => columns.getStore()?.sizes[index]?.width ?? layout.stageW;
export const hasStageSpace = () => Boolean(columns.getStore()?.expanded);
export const hasLabelGutters = () => Boolean(columns.getStore()?.wraps);
export const captionRail = (flow, index) => columns.getStore()?.sizes[index]?.rails?.get(flow);
export const captionLines = flow => columns.getStore()?.wraps?.get(flow);
// When rows tighten, give the captions a full track gap horizontally.
export const captionInset = (flow, outside, tops = columns.getStore()?.tops) =>
  tops || flow === outside?.inner ? layout.trackGap : layout.labelInset;
export const stageGap = index => {
  const left = stageX(index) + stageWidth(index) / 2;
  const right = stageX(index + 1) - stageWidth(index + 1) / 2;
  return { left, right, center: (left + right) / 2 };
};

// Put the risers beside a fan's common endpoint. Preserve the order
// of the routed tracks. On a shared track, turn the longer branch
// closer to the hub, leaving the opposite legs for captions.
function reserveCaptionRails(stage, index, boxes, outside, minGutter) {
  const { branches, rails } = stage;
  const elbows = branches.filter(b => b.rise);
  if (!elbows.length) return;
  const distinct = key => new Set(branches.map(b => b.flow[key])).size;
  const end = distinct('from') < distinct('to') ? 'from' : 'to';
  // A return in the same gap must not choose which side of the
  // crossover carries the captions just by being declared first.
  const hub = boxes.get((elbows.find(b => b.crossed) ?? elbows[0]).flow[end]).stage;
  const sign = hub === index ? 1 : -1;
  const flank = sign > 0 ? 'right' : 'left';
  const bypass = outside && !outside.internal && ['from', 'to'].some(key => boxes.get(outside.flow[key]).stage === hub
    && (outside.sides?.[key + 'Side'] ?? outside.side) === flank);
  const first = layout.trackGap * (bypass ? 2 : 1);
  const pinned = branches.filter(b => hasPinnedFlowGeometry(b.flow));
  // Center a lone riser as far as its caption permits. A crossing
  // caption also needs the full horizontal slot on the same side.
  if (elbows.length === 1 && !bypass && !pinned.length) {
    const [elbow] = elbows;
    const slot = elbow.crossed ? stage.gutter : elbow.slot;
    stage.gutter = Math.max(minGutter, stage.gutter, slot + first);
    rails.set(elbow.flow, sign * Math.min(stage.gutter / 2, stage.gutter - slot));
    return;
  }
  for (const { flow, rise, x, band } of elbows) {
    const outer = elbows.filter(other => {
      // An ordered lane keeps its vertical interval across refits.
      // Disjoint turns with enough clearance can use the same riser.
      if (band && (other.band[0] >= band[1] + layout.trackGap || band[0] >= other.band[1] + layout.trackGap)) return false;
      return other.x === x ? other.rise * rise > 0 && Math.abs(other.rise) > Math.abs(rise)
        : sign * (x - other.x) > 0;
    }).length;
    rails.set(flow, sign * (first + layout.trackGap * outer));
  }
  stage.gutter += Math.max(...[...rails.values()].map(Math.abs));
  // Mixed free and prescribed ports may already use the central track.
  if (pinned.length && pinned.length < branches.length) rails.clear();
}

function grazesCard(flow, points, boxes) {
  const segments = polylineSegments(points);
  return [...boxes.values()].some(node => node.id !== flow.from && node.id !== flow.to
    && segments.some(s => segmentRectClearanceWithin(s, node, layout.trackGap) < layout.trackGap));
}

// A distant stack may need an intermediate row that a sparse stage
// only traverses. Keep logical rows and aligned runs intact. Tighten
// the physical spacing only for a bottom card reached entirely from
// above the gap. An authored row pins its slot in the original grid.
export function compactStageTops({ nodes, flows, stages }, { boxes, routes, crossings }) {
  if (crossings || columns.getStore() || !stages?.length || flows.some(hasPinnedFlowGeometry)
    || nodes.some(node => node.row !== undefined)) return;
  const stacks = stages.map(() => []);
  const ranks = new Map();
  const peers = new Map();
  for (const node of boxes.values()) {
    if (node.y !== rowTops[node.row]) return;
    stacks[node.stage].push(node);
    ranks.set(node.id, node.row);
    peers.set(node.id, []);
  }
  if (stacks.every(stack => stack.length < 3)) return;
  for (const [flow, route] of routes) {
    const a = boxes.get(flow.from), b = boxes.get(flow.to);
    if (Math.abs(a.stage - b.stage) > 1 || route.bends > 2) return;
    peers.get(a.id).push(b);
    peers.get(b.id).push(a);
  }
  let compact = false;
  for (const stack of stacks) {
    if (stack.length < 2) continue;
    stack.sort((a, b) => a.row - b.row);
    const last = stack.at(-1), upper = stack.at(-2);
    const next = upper.row + 1;
    const attached = peers.get(last.id);
    if (last.row <= next || !attached.length || attached.some(n => n.row > upper.row)) continue;
    // An empty row across the entire drawing may be intentional.
    if (!stacks.some(other => [upper.row, next, last.row].every(row => other.some(n => n.row === row)))) continue;
    ranks.set(last.id, next);
    compact = true;
  }
  if (!compact) return;
  return compactRowTops(ranks, boxes, flows);
}

export function compactRowTops(ranks, boxes, flows) {
  // Leave a full caption slot between vertically connected cards.
  // Independent cards need just the two facing track clearances.
  const tops = [rowTops[0]];
  const pitch = rowTops[1] - rowTops[0];
  const tallest = Math.max(...[...boxes.values()].map(node => node.height));
  const tight = Math.min(pitch, tallest + 2 * layout.trackGap);
  for (let row = 1; row < rowTops.length; row++) {
    const linked = flows.some(({ from, to }) => boxes.get(from).stage === boxes.get(to).stage
      && (ranks.get(from) < row) !== (ranks.get(to) < row));
    tops.push(tops.at(-1) + (linked ? pitch : tight));
  }
  return new Map([...ranks].map(([id, row]) => [id, tops[row]]));
}

// Keep the regular column pitch for short captions. In a crowded gap
// reserve the full pill plus air on both sides of the stage borders.
// The card inset also clears the port dot and the six-unit chevron.
export function withLabelGutters(dataflow, { boxes, routes, crossedFlows, width, height }, outside, compile, {
  force = false, lanes, tops, gutter = 0, previous,
} = {}) {
  const { nodes, stages, flows } = dataflow;
  if (hasLabelGutters() || dataflow.meta?.viewBox || !stages?.length
    || nodes.some(n => n.width !== undefined || n.height !== undefined || n.yOffset !== undefined)
    || flows.some(hasPinnedFlowPosition)) return;
  const space = columns.getStore();
  const fitCaption = width > DESKTOP_READER_DIAGRAM_WIDTH;
  const sizes = stages.map((_, i) => ({
    ...space?.sizes[i], cardWidth: layout.nodeW, gutter: 0, branches: [], rails: new Map(),
  }));
  const wraps = new Map();
  for (const node of boxes.values()) {
    const stage = sizes[node.stage];
    if (!stage) return;
    stage.cardWidth = Math.max(stage.cardWidth, node.width);
  }
  const flank = outside?.internal ? boxes.get(outside.flow.from).stage : undefined;
  let shortCaption = 0;
  let crowded = Boolean(outside || force || tops);
  for (const [flow, { rect, points, markerScale }] of routes) {
    crowded ||= grazesCard(flow, points, boxes);
    if (!rect) continue;
    const from = boxes.get(flow.from).stage, to = boxes.get(flow.to).stage;
    if (from === flank && from === to && shortVertical(flow, points, rect.height)) {
      const caption = flowLabelSize(flow, undefined, rect.reflow, fitCaption);
      if (caption.width <= sizes[from].cardWidth / 2 + layout.cardInset) {
        shortCaption = Math.max(shortCaption, Math.ceil(caption.width));
      }
    }
    if (Math.abs(from - to) !== 1) {
      // The midpoint of a vertical handoff or an even-length skip is
      // inside a stage. Reserve room there before fitting the gutters.
      const middle = sizes[(from + to) / 2];
      if (lanes && middle && !lanes.get(flow)?.wrap) {
        const width = flowLabelSize(flow, undefined, rect.reflow, fitCaption).width;
        middle.width = Math.max(middle.width ?? 0, Math.ceil(width) + 2 * layout.labelInset);
      }
      continue;
    }
    const stage = sizes[Math.min(from, to)];
    // Moving the outer diagonal frees one rail for the inner one,
    // even if that route previously needed a four-turn detour.
    const elbow = flow === outside?.inner || (flow !== outside?.flow && flow !== outside?.onward
      && points.length === 4 && points[1][0] === points[2][0]);
    const rise = elbow ? points[0][1] - points.at(-1)[1] : 0;
    const inset = Math.max(captionInset(flow, outside, tops), Math.ceil(6 * markerScale) + 10 - layout.cardInset);
    // The compact grid may have forced a short caption onto two lines.
    // Size the new gutter for the full pill before retaining an elbow break.
    let labelWidth = flowLabelSize(flow, undefined, rect.reflow, fitCaption).width;
    if (points.length === 3 || labelWidth + layout.labelInset > layout.colGap - layout.stageW) crowded = true;
    // An alternate grid cannot introduce a new line break. Size its
    // gutter for the unbroken caption instead of rejecting it later.
    const canWrap = labelWidth > layout.nodeW && !flow.classification && (!previous || previous.get(flow).rect?.lines);
    if (canWrap && rise && rect.lines) {
      wraps.set(flow, rect.lines);
      labelWidth = flowLabelSize(flow, rect.lines, rect.reflow, fitCaption).width;
    } else if (canWrap && !rect.lines && labelWidth <= 2 * layout.nodeW) {
      const split = balancedCaption(flow, rect.reflow, fitCaption);
      if (split?.width <= layout.nodeW) {
        wraps.set(flow, split.lines);
        labelWidth = split.width;
      }
    }
    const slot = Math.ceil(labelWidth + 2 * inset);
    stage.gutter = Math.max(stage.gutter, slot);
    const band = lanes && [points[0][1], points.at(-1)[1]].sort((a, b) => a - b);
    stage.branches.push({ flow, rise, x: points[1][0], slot, band, crossed: crossedFlows.has(flow) });
  }
  if (!crowded) return;
  for (const stage of sizes) stage.width = Math.max(stage.width ?? 0, stage.cardWidth + 2 * layout.cardInset);
  // Include the rail and its clearance in the frame it rounds, including
  // the terminal fallback when the ordered grid cannot fit the captions.
  function reserveFlank(index, reach) {
    const edge = sizes.at(index);
    edge.flankInset = Math.max(edge.flankInset ?? 0, reach + layout.labelInset);
    edge.width = Math.max(edge.width, edge.cardWidth + 2 * edge.flankInset);
  }
  if (outside?.inner) {
    const { fromSide, toSide } = outside.sides;
    reserveFlank(fromSide === 'left' || toSide === 'left' ? 0 : -1, layout.cardInset + layout.trackGap);
  }
  if (flank !== undefined) {
    // Give the bypass its own caption margin. Short vertical transfers
    // use the opposite side so their pills can't be read as its label.
    const rect = routes.get(outside.flow)?.rect;
    if (!rect || rect.lines) return;
    const caption = flowLabelSize(outside.flow, undefined, rect.reflow, fitCaption);
    if (caption.width > layout.nodeW) return;
    const stage = sizes[flank];
    const margin = 2 * layout.labelInset;
    const inset = layout.portInset + Math.ceil(caption.width) + margin;
    const near = Math.max(0, inset - (stage.width - stage.cardWidth) / 2);
    const far = Math.max(0, shortCaption + margin - stage.width / 2);
    stage.width += near + far;
    stage.cardOffset = (outside.side === 'left' ? near - far : far - near) / 2;
    stage.flankInset = (stage.width - stage.cardWidth) / 2;
  }
  for (const track of lanes?.values() ?? []) {
    if (track.wrap || track.reach) {
      reserveFlank(track.flank ?? (track.wrap === 'left' ? 0 : -1), track.reach ?? layout.trackGap);
    }
  }
  sizes[0].center = Math.max(layout.leftX, 24 + sizes[0].width / 2);
  for (let i = 1; i < sizes.length; i++) {
    const a = sizes[i - 1], b = sizes[i];
    const halfWidths = (a.width + b.width) / 2;
    const minGutter = Math.max(layout.colGap - (lanes ? layout.stageW : halfWidths), space?.gutter ?? 0, gutter);
    reserveCaptionRails(a, i - 1, boxes, outside, minGutter);
    b.center = a.center + halfWidths + Math.max(a.gutter, minGutter);
    for (const [flow, offset] of a.rails) {
      a.rails.set(flow, (offset > 0 ? a.center + a.width / 2 : b.center - b.width / 2) + offset);
    }
  }
  // Preserve the original text floor when the intrinsic-height reader
  // can display it. Otherwise let the new canvas set its normal minimum.
  const last = sizes.at(-1);
  const canvas = Math.ceil(last.center + last.width / 2 + 24);
  const original = minimumReadableSourceTextPx(width);
  const minimum = Math.ceil(original * 10) / 10;
  const floor = meetsDesktopReadabilityFloor([canvas, height + 24], minimum, 10) ? minimum : undefined;
  // Compensate for the extra downscaling up to the normal subtitle size.
  const scale = minimumReadableSourceTextPx(canvas) / original;
  const cardMinimum = Math.min(9.5, Math.ceil(nodeTextFit.sublabelPreferred * scale * 10) / 10);
  return columns.run({ sizes, wraps, floor, fitCaption, cardMinimum, tops, expanded: space?.expanded }, compile);
}

export function withStageSpace(dataflow, { gutter, rowGap }, compile) {
  const sizes = dataflow.stages.map(() => ({ width: layout.stageW, rowGap }));
  for (const n of dataflow.nodes) {
    if (!sizes[n.stage]) return;
    const required = Math.ceil(Math.max(textUnits(n.label) * 6.2 - 6,
      minimumNodeTextWidth(n.sublabel, 8) + 8, minimumNodeTextWidth(n.tag, 8) + 8));
    sizes[n.stage].width = Math.max(sizes[n.stage].width, required + 16);
  }
  let x = 24;
  for (const stage of sizes) {
    stage.center = x + stage.width / 2;
    x += stage.width + gutter;
  }
  return columns.run({ sizes, expanded: true, gutter }, compile);
}
export const maxReportedOverlapPairs = 256;
// Allow a clearance gutter beyond two 16px label heights.
export const MAX_OWN_ROUTE_DISTANCE = 36;

export function flowStrokeWidth(flow) {
  return flow.width || (flow.variant === 'emphasis' ? 1.8 : 1.4);
}

// The dot and chevron consume both ends of a short vertical shaft.
export function shortVertical(flow, points, height) {
  if (points.length !== 2 || points[0][0] !== points[1][0] || height !== layout.labelH) return false;
  const shaft = Math.abs(points[1][1] - points[0][1]) - 6 - 6 * flowStrokeWidth(flow);
  return shaft - height < 2 * layout.trackGap;
}

export const portPitch = (width, incoming) => Math.ceil(width * (incoming ? 7 : 1)) + 2;

export function portSpan(items, minimumPitch = 0) {
  const pitch = Math.min(18, Math.max(minimumPitch, ...items.map(item => portPitch(item.width, item.incoming))));
  return 2 * layout.portInset + Math.max(0, items.length - 1) * pitch;
}

export function measureDataflow(dataflow, qualityProfile) {
  // Authored geometry preserves established node sizing and canvas height.
  const automaticShowcase = qualityProfile === 'showcase'
    && dataflow.meta?.viewBox === undefined
    && !asArray(dataflow.nodes).some(node => node.width !== undefined);
  const unpinnedFlows = automaticShowcase && !asArray(dataflow.flows).some(hasPinnedFlowGeometry);
  const stageRight = stageX(asArray(dataflow.stages).length - 1) + stageWidth(asArray(dataflow.stages).length - 1) / 2;
  const nodeRights = asArray(dataflow.nodes).map(node =>
    stageX(node.stage) + (node.width || layout.nodeW) / 2).filter(Number.isFinite);
  const pinnedLabelRights = asArray(dataflow.flows).filter(flow => flow.label && Array.isArray(flow.labelAt) && isFinitePoint(...flow.labelAt))
    .map(flow => flow.labelAt[0] + flowLabelSize(flow).width / 2);
  const contentWidth = Math.ceil(Math.max(stageRight, ...nodeRights, ...pinnedLabelRights, 0) + 24);
  const initialViewBox = dataflow.meta?.viewBox || [Math.max(480, contentWidth), 720];
  const contextFontMinimum = automaticShowcase
    ? columns.getStore()?.floor ?? Math.max(6, Math.ceil(minimumReadableSourceTextPx(initialViewBox[0]) * 10) / 10)
    : 6;

  function measureNode(node, row = node.row) {
    const space = columns.getStore();
    const stage = space?.sizes[node.stage];
    const cx = stageX(node.stage) + (stage?.cardOffset ?? 0);
    // Refitting the text must not consume the space reserved for a bypass.
    const available = stageWidth(node.stage) - 2 * (stage?.flankInset ?? 0);
    const contextWidth = Math.max(0, ...[node.sublabel, node.tag].map(text =>
      text ? minimumNodeTextWidth(text, Math.max(7, contextFontMinimum)) + 8 : 0));
    const maxAutoWidth = Math.min(available, (cx - 24) * 2, (initialViewBox[0] - 24 - cx) * 2);
    const requiredLabel = unpinnedFlows && !node.brand ? Math.ceil(textUnits(node.label) * 6.2 - 6) : 0;
    const labelWidth = unpinnedFlows && !node.brand && requiredLabel <= maxAutoWidth ? requiredLabel : 0;
    const width = node.width || (automaticShowcase
      ? Math.max(stage?.cardWidth ?? layout.nodeW, labelWidth, Math.min(maxAutoWidth, Math.ceil(contextWidth)))
      : layout.nodeW);
    const bounds = stageRowBounds(node, row);
    const height = bounds.height;
    const top = row === node.row ? space?.tops?.get(node.id) : undefined;
    const y = top ?? bounds.y + (stage?.rowGap ?? 0) * row;
    return { ...node, row, width, height, cx, cy: y + height / 2, x: cx - width / 2, y };
  }

  const { fitCaption, cardMinimum } = columns.getStore() ?? {};
  return { automaticShowcase, initialViewBox, contextFontMinimum, measureNode, fitCaption, cardMinimum };
}

export function assignMissingStageRows(dataflow, geometry, {
  // A required face is relative to its node. The compiler can still fit
  // omitted rows while honoring that face on the completed route.
  canReorder = !dataflow.flows.some(geometry.automaticShowcase ? hasPinnedFlowPosition : hasPinnedFlowGeometry),
  verifyPlacement,
} = {}) {
  return assignStageRows(dataflow.nodes, dataflow.flows, {
    canReorder, verifyPlacement, compareStages: geometry.automaticShowcase,
    measureNode: geometry.measureNode,
    areaTop: diagramAreaTop,
    areaBottom: geometry.automaticShowcase ? Infinity : geometry.initialViewBox[1] - layout.stageBottomPad,
  });
}

export { rowTops, nodeGap };
