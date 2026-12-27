import { balancedLines, edgeCaptionBox } from '../shared/wrapped-lines.mjs';
import { measureBrandTopRailProblem } from '../shared/brand-marks.mjs';
import {
  changeEdgeLabelExtraWidth, changeLegendEntries, changeReviewFor, reviewLegendEntries,
} from '../shared/change-marks.mjs';
import { DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX } from '../shared/desktop-readability.mjs';
import { asArray, nodeVisualKind } from '../shared/geometry.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { legendFootprint, resolveVisualLegend } from '../shared/legend.mjs';
import { availableNodeTextWidth, cardTextWidth, minimumNodeTextWidth, nodeLabelLayout, twoLineText } from '../shared/text-fit.mjs';
import { textUnits } from '../shared/utils.mjs';
import { preservesWorkflowAbsoluteGeometry } from './workflow-migration-geometry.mjs';

const FIXED_V1_LANE_WIDTH_PX = 640;
const FIXED_V1_LANE_HEIGHT_PX = 104;
const FIXED_V1_CANVAS_WIDTH_PX = 720;
export const MAXIMUM_AUTOMATIC_NODE_WIDTH_PX = 200;
const MINIMUM_READABLE_LANE_WIDTH_PX = 640;
const LANE_LEFT_MARGIN = 40;
const LANE_RIGHT_MARGIN = 16;
const AUTOMATIC_LANE_INSET = 14;
const MINIMUM_LANE_INSET = 8;
export const SPARE_LANE_MARGIN = LANE_LEFT_MARGIN - LANE_RIGHT_MARGIN;
export const BASE_READABLE_LANE_HEIGHT_PX = 104;
const baselinePitch = 120;
export const WORKFLOW_CARD_WIDTH = 128;
export const INLINE_LABEL_INSET = 12;
export const LANE_LABEL_GAP = 8;
export const OUTER_TRACK_INSET = 8;
const EXCEPTION_FRAME_INSET = 6;
const AUTO_HEIGHT_ALLOWANCE_PX = 124;
const GROUP_NATURAL_SPAN_PX = 100;
export const LEGACY_COLUMN_CENTERS = Object.freeze([88, 220, 300, 430, 500, 625]);

export const GROUP_FRAME_TOP_INSET = 8;
export const GROUP_FRAME_BOTTOM_INSET = 4;
export const GROUP_LABEL_BASELINE_OFFSET = -2;
export const GROUP_LABEL_MASK_ASCENT = 10;
export const GROUP_LABEL_MASK_H = 14;
export const GROUP_LABEL_INSET = 10;
const GROUP_LABEL_GAP = 4;
const GROUP_NODE_INSET = 4;
export const EDGE_LABEL_ASCENT = 10;
export const EDGE_LABEL_HEIGHT = 14;
export const LANE_TITLE = Object.freeze({ inset: 14, baseline: 22, fontSize: 10, lineHeight: 14, advance: 6.2 });
// Unconfigured studio headings retain the upstream width estimate. Opted-in
// headings use the same monospace advance as frameTitleBox at the rendered size.
const CRAFT_LANE_TITLE_ADVANCE = 5.6;
export const CRAFT_LANE_TITLE_SIZE = 11.5;
const CRAFT_LANE_TITLE_PADDING = 20;
export const WORKFLOW_CRAFT_EDGE_HEIGHT = 22;
export const WORKFLOW_CRAFT_EDGE_ASCENT = 14;
export const WORKFLOW_CRAFT_TILE_SIZE = 34;
export const WORKFLOW_CRAFT_FONTS = Object.freeze({
  labelPreferred: 13.5, labelMinimum: 11,
  sublabelPreferred: 11, sublabelMinimum: 8,
  tagPreferred: 9.5, tagMinimum: 7.5,
});

export function usesWorkflowCraft(workflow, qualityProfile = workflow?.meta?.quality_profile) {
  return workflow?.schema_version === 2
    && qualityProfile === 'showcase'
    && !workflow.layout
    && !workflow.meta?.viewBox
    && !preservesWorkflowAbsoluteGeometry(workflow)
    && !asArray(workflow.nodes).some(node => (
      Number.isFinite(node.width) || Number.isFinite(node.height) || node.yOffset !== undefined
    ))
    && !asArray(workflow.edges).some(edge => (
      (edge.route && edge.route !== 'auto') || edge.fromSide || edge.toSide
    ))
    && ((Array.isArray(workflow.mainPath) && workflow.mainPath.length >= 2)
      || asArray(workflow.nodes).some(node => Boolean(node.icon || node.tone)));
}

export function workflowEdgeCaptionBox(edge, point, { wrap = true, craft = false } = {}) {
  return craft
    ? edgeCaptionBox(edge, point, { wrap, spacious: true, wrapUnits: 14, preferredUnits: 12 })
    : edgeCaptionBox(edge, point, { wrap });
}

// Shared arrow markers end at refX=9 in stroke-width units.
const ARROWHEAD_BACK_LENGTH = 9;

export const HARD_ROUTE_RHYTHM = Object.freeze({ direct: 28, endpoint: 8, interior: 16 });

// Reserve the same clear approach inside either kind of lane, measured
// from the exact outline used by both routing and SVG painting.
export const workflowLaneInset = lane => HARD_ROUTE_RHYTHM.interior
  + (lane.variant === 'exception' ? EXCEPTION_FRAME_INSET : 0);

export function exceptionLaneBounds(x, y, width, height) {
  const inset = EXCEPTION_FRAME_INSET;
  return { x: x + inset, y: y + inset, width: width - 2 * inset, height: height - 2 * inset };
}

export function hardRouteSegmentMinimum(points, index) {
  if (points.length === 2) return HARD_ROUTE_RHYTHM.direct;
  return index === 0 || index === points.length - 2
    ? HARD_ROUTE_RHYTHM.endpoint : HARD_ROUTE_RHYTHM.interior;
}

export function createLegacyLayout() {
  return {
    contract: 'fixed-v1',
    laneX: 40,
    laneY: 52,
    laneW: FIXED_V1_LANE_WIDTH_PX,
    laneH: FIXED_V1_LANE_HEIGHT_PX,
    laneGap: 20,
    laneTitleH: 30,
    colXs: [...LEGACY_COLUMN_CENTERS],
    nodeW: 92,
    nodeH: 52,
    defaultViewBoxWidth: FIXED_V1_CANVAS_WIDTH_PX,
  };
}

export function hasAbsoluteWorkflowPins(workflow) {
  return asArray(workflow.edges).some((edge) => (
    Array.isArray(edge.via)
    || Array.isArray(edge.labelAt)
    || edge.channelX !== undefined
    || edge.channelY !== undefined
  ));
}

export function hasVerticalStack(workflow) {
  const offsetsByLaneAndColumn = new Map();
  for (const node of asArray(workflow.nodes)) {
    if (!Number.isInteger(node.col)) continue;
    const key = `${node.lane}\u0000${node.col}`;
    const offsets = offsetsByLaneAndColumn.get(key) || new Set();
    offsets.add(Number(node.yOffset) || 0);
    if (offsets.size > 1) return true;
    offsetsByLaneAndColumn.set(key, offsets);
  }
  return false;
}

function usesIndependentLaneMeasurement(workflow) {
  return hasVerticalStack(workflow)
    && !workflow.meta?.viewBox
    && !hasAbsoluteWorkflowPins(workflow);
}

export function workflowEdgeStrokeWidth(edge) {
  return edge.width || (edge.variant === 'emphasis' ? 1.8 : 1.4);
}

export function automaticStackGap(edge, craft = false) {
  const strokeWidth = craft && edge.variant === 'emphasis' ? 2.15 : workflowEdgeStrokeWidth(edge);
  const arrowheadLength = ARROWHEAD_BACK_LENGTH * strokeWidth;
  const visibleStem = HARD_ROUTE_RHYTHM.endpoint + 1; // Leave room for the source box stroke.
  if (!edge.label) return Math.max(HARD_ROUTE_RHYTHM.direct, Math.ceil(arrowheadLength + visibleStem));
  // A midpoint label mask covers more of the incoming shaft than the
  // outgoing shaft. Keep both the incoming stem and the complete arrowhead.
  const { y, height } = craft ? workflowEdgeCaptionBox(edge, [0, 0], { craft: true }) : edgeCaptionBox(edge, [0, 0]);
  return Math.ceil(2 * Math.max(visibleStem - y, height + y + arrowheadLength + 2));
}

// A terminal exit in another lane does not participate in the stack's order.
// The entire source lane must still be one unambiguous, auto-routed chain.
export function singleColumnChain(workflow, byId = new Map(workflow.nodes.map(node => [node.id, node]))) {
  const { lanes, nodes, edges } = workflow;
  if (nodes.length < 2 || !edges.length || preservesWorkflowAbsoluteGeometry(workflow)) return null;
  const lane = byId.get(edges[0].from)?.lane;
  if (!lanes.some(item => item.id === lane)) return null;
  const stages = nodes.filter(node => node.lane === lane);
  if (stages.length < 2 || stages.some(node => node.col !== stages[0].col)
    || (lanes.length > 1 && nodes.some(node => node.yOffset !== undefined))) return null;
  const next = new Map();
  const incoming = new Set();
  const exits = [];
  for (const edge of edges) {
    const { from, to, route = 'auto', fromSide = 'auto', toSide = 'auto' } = edge;
    if (byId.get(from)?.lane !== lane || !byId.has(to)) return null;
    if (byId.get(to).lane !== lane) {
      // A relative preset on an exit still constrains that route, but it
      // does not set the distance between two stages in the chain.
      exits.push(edge);
      continue;
    }
    if (route !== 'auto' || fromSide !== 'auto' || toSide !== 'auto'
      || ['bias', 'labelSegment'].some(field => edge[field] !== undefined)
      || next.has(from) || incoming.has(to)) return null;
    next.set(from, edge);
    incoming.add(to);
  }
  if (next.size !== stages.length - 1 || (lanes.length > 1 && !exits.length)) return null;
  const ordered = [];
  let id = stages.find(node => !incoming.has(node.id))?.id;
  for (; id !== undefined && ordered.length < stages.length; id = next.get(id)?.to) ordered.push(byId.get(id));
  return ordered.length === stages.length && id === undefined ? { nodes: ordered, next, exits } : null;
}

function singleColumnOffsets(chain, craft = false) {
  if (!chain) return null;
  const { nodes, next } = chain;
  if (nodes.every(node => node.yOffset === undefined)) {
    let bottom = 0;
    const centers = nodes.map((node, index) => {
      const incoming = index > 0 ? next.get(nodes[index - 1].id) : null;
      const top = bottom + (incoming ? automaticStackGap(incoming, craft) : 0);
      const height = authoredNodeHeight(node, craft);
      bottom = top + height;
      return top + height / 2;
    });
    const middle = bottom / 2;
    return new Map(nodes.map((node, index) => [node.id, centers[index] - middle]));
  }

  const centers = nodes.map(node => node.yOffset ?? 0);
  if (centers.some((center, index) => index > 0 && center <= centers[index - 1])) return null;
  let top = Infinity;
  let bottom = -Infinity;
  for (const [index, node] of nodes.entries()) {
    const halfHeight = authoredNodeHeight(node, craft) / 2;
    top = Math.min(top, centers[index] - halfHeight);
    bottom = Math.max(bottom, centers[index] + halfHeight);
  }
  const middle = (top + bottom) / 2;
  return new Map(nodes.map((node, index) => [node.id, centers[index] - middle]));
}

// A readable-v2 node without an authored width grows to fit its label, up to
// 200px; longer labels still fail the label check. A sublabel or tag that
// would not fit even at 6px also grows the node to fit it at its preferred 8px
// or 7px. Keyed by the node object so the authored document is never rewritten.
const automaticNodeWidths = new WeakMap();
export function automaticNodeWidth(node) {
  const labelWidth = Math.max(92, Math.ceil((textUnits(node.label) * 6.8 - 6) / 4) * 4);
  const secondaryWidths = [[node.sublabel, 8], [node.tag, 7]]
    .filter(([text]) => text && minimumNodeTextWidth(text, 6) > availableNodeTextWidth(labelWidth))
    .map(([text, size]) => Math.ceil((minimumNodeTextWidth(text, size) + labelWidth - availableNodeTextWidth(labelWidth)) / 4) * 4);
  const fitted = Math.max(labelWidth, ...secondaryWidths);
  return fitted > 92 ? Math.min(MAXIMUM_AUTOMATIC_NODE_WIDTH_PX, fitted) : null;
}

function authoredNodeWidth(node) {
  return Number.isFinite(node?.width) ? node.width : automaticNodeWidths.get(node) ?? 92;
}

function nodeWidthContributor(node) {
  return `node ${node.id} width ${authoredNodeWidth(node)}px`;
}

function authoredNodeHeight(node, craft = false) {
  if (Number.isFinite(node?.height)) return node.height;
  if (craft) return node?.tag ? 82 : node?.sublabel ? 72 : 58;
  return node?.tag ? 68 : 52;
}

function craftCardWidth(node, { denseCols = false } = {}) {
  const rich = Boolean(node.sublabel || node.tag);
  const drilldown = Boolean(node.href || node.drilldowns?.length);
  const chrome = rich ? (drilldown ? 74 : 62) : (drilldown ? 56 : 44);
  const richFloor = denseCols ? 156 : 172;
  const maxWidth = denseCols ? 176 : 212;
  const titleMin = cardTextWidth(node.label, WORKFLOW_CRAFT_FONTS.labelMinimum) + (node.brand ? chrome + 20 : chrome);
  const widthCap = Math.max(maxWidth, Math.min(232, Math.ceil(titleMin / 4) * 4));
  const titleW = cardTextWidth(node.label, WORKFLOW_CRAFT_FONTS.labelPreferred) + (node.brand ? chrome + 20 : chrome);
  const subW = node.sublabel ? cardTextWidth(node.sublabel, WORKFLOW_CRAFT_FONTS.sublabelPreferred) : 0;
  const tagW = node.tag ? cardTextWidth(node.tag, WORKFLOW_CRAFT_FONTS.tagPreferred) + chrome : 0;
  const natural = Math.max(
    rich ? richFloor : 120,
    titleW,
    Math.min(maxWidth, subW + chrome),
    subW / 2 + chrome,
    tagW,
  );
  return Math.min(widthCap, Math.ceil(natural / 4) * 4);
}

function assignCraftNodeWidths(workflow) {
  const nodes = asArray(workflow.nodes);
  const colCount = new Set(nodes.map(n => n.col).filter(Number.isInteger)).size;
  const denseCols = colCount >= 6;
  const maxWidth = denseCols ? 176 : 212;
  const colRichWidth = new Map();
  const natural = new Map();
  for (const node of nodes) {
    const w = craftCardWidth(node, { denseCols });
    natural.set(node, w);
    if (node.sublabel || node.tag) {
      colRichWidth.set(node.col, Math.max(colRichWidth.get(node.col) ?? 0, w));
    }
  }
  const richCols = [...colRichWidth.entries()];
  if (richCols.length > 1) {
    const target = Math.min(maxWidth, Math.max(...richCols.map(([, w]) => w)));
    for (const [col, w] of richCols) {
      if (w < target && target - w <= 20) colRichWidth.set(col, target);
    }
  }
  for (const node of nodes) {
    const w = colRichWidth.has(node.col) ? Math.max(colRichWidth.get(node.col), natural.get(node)) : natural.get(node);
    automaticNodeWidths.set(node, w);
  }
}

export function workflowCraftCardRows(node) {
  const layout = nodeLabelLayout(node, WORKFLOW_CRAFT_FONTS, { spaciousTile: WORKFLOW_CRAFT_TILE_SIZE });
  const { rows, sigil, lines } = layout;
  if (lines === 3 && rows.tag?.font >= 9.5) rows.tag.y += 1;
  if (!sigil.titleAnchor && node.height >= 68) {
    const details = [rows.sublabel, rows.tag].filter(Boolean);
    if (details.length) {
      const row = details.reduce((a, b) => a.preferredWidth / a.limit > b.preferredWidth / b.limit ? a : b);
      if (row.preferredWidth > row.limit && row.preferredWidth <= 2.4 * row.limit) {
        const font = row === rows.tag ? WORKFLOW_CRAFT_FONTS.tagPreferred : WORKFLOW_CRAFT_FONTS.sublabelPreferred;
        const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(row.text);
        if (cjk) cardWords ??= new Intl.Segmenter('und', { granularity: 'word' });
        const parts = balancedLines(row.text, row.limit, font, cjk ? cardWords : undefined);
        if (parts.length === 2) {
          const fittedFont = Math.max(
            row === rows.tag ? WORKFLOW_CRAFT_FONTS.tagMinimum : WORKFLOW_CRAFT_FONTS.sublabelMinimum,
            Math.floor(Math.min(font, ...parts.map(part => row.limit / cardTextWidth(part, 1))) * 10) / 10,
          );
          const advance = Math.max(...parts.map(part => cardTextWidth(part, fittedFont)));
          const leading = Math.ceil(fittedFont * 1.25);
          const shift = Math.min(leading / 2, rows.title.y - Math.min(18, node.height / 2 - 16));
          rows.title.y -= shift;
          if (row === rows.tag && rows.sublabel) rows.sublabel.y -= shift;
          if (row === rows.sublabel && rows.tag) rows.tag.y += shift;
          Object.assign(row, {
            parts, leading, font: fittedFont, advance,
            length: advance > row.limit ? row.limit : null,
          });
        }
      }
    }
  }
  layout.measuredHeight = node.height;
  layout.craft = true;
  return layout;
}

const nodeTextFit = Object.freeze({
  labelPreferred: 11, labelMinimum: 9,
  sublabelPreferred: 8, sublabelMinimum: 6,
  tagPreferred: 7, tagMinimum: 6,
});
export const SUBLABEL_CANVAS_LIMIT = Math.floor(
  DESKTOP_READER_DIAGRAM_WIDTH * nodeTextFit.sublabelPreferred / MIN_PROJECTED_NODE_TEXT_PX,
);

export function usesAutomaticCards(workflow) {
  if (workflow.layout?.mode === 'auto') return true;
  return workflow.schema_version === 2 && workflow.meta?.quality_profile === 'showcase'
    && !preservesWorkflowAbsoluteGeometry(workflow);
}

// Measure the same rows we paint, before lane heights and ports are fixed.
// A split consumes one extra baseline. Keep word spaces in the first span.
// Evidence is displayed in the Viewer panel, outside the painted card.
const automaticCardOptions = { maxTileScale: 0.75 };
// At 128px a 16px tile leaves room for eight full-size Han glyphs.
const gridCardOptions = { maxTileScale: 2 / 3 };
const rowLeading = 17;
export const workflowGridFonts = Object.freeze({
  labelPreferred: 12, labelMinimum: 12,
  sublabelPreferred: 8.5, sublabelMinimum: 8.5,
  tagPreferred: 8, tagMinimum: 8,
});
const semanticRows = Symbol('measured workflow rows');
let cardWords;
function cardLines(key, row, limit, { wordBoundaries = true, spare = 0 } = {}) {
  const cjk = wordBoundaries && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(row.text);
  if (cjk && key === 'title' && row.preferredWidth > limit && /\s/u.test(row.text)) {
    // A space before an identifier is a stronger boundary than ICU's
    // character-by-character fallback for unfamiliar compounds.
    const split = twoLineText({ ...row, limit: limit + spare }, row.font, row.font, row.font, /\s+/gu);
    if (split?.preferredWidth > limit) return [row.text]; // Try the next width.
    if (split) return split.parts;
  }
  if (cjk) cardWords ??= new Intl.Segmenter('und', { granularity: 'word' });
  return balancedLines(row.text, limit, row.font, cjk ? cardWords : undefined);
}

function wrappedRow(row, parts, leading) {
  const advance = Math.max(...parts.map(line => cardTextWidth(line, row.font)));
  return { parts: parts.length > 1 ? parts : undefined, leading, advance, preferredWidth: advance, length: null };
}

export function measureChannelCard(node, width = 280) {
  const card = { ...node, width, height: node.tag ? 86 : 72 };
  const layout = nodeLabelLayout(card, nodeTextFit, automaticCardOptions);
  let y = 8;
  for (const [key, row] of Object.entries(layout.rows)) {
    if (key === 'step') continue;
    row.font = key === 'title' ? 11 : 8;
    const parts = cardLines(key, row, row.limit - 4);
    const leading = Math.ceil(row.font * 1.45);
    y += key === 'title' ? 20 : 15;
    Object.assign(row, wrappedRow(row, parts, leading), { y: y + (parts.length - 1) * leading / 2 });
    y += (parts.length - 1) * leading;
  }
  const required = y + 12;
  card.height = Math.max(card.height, required);
  for (const row of Object.values(layout.rows)) row.y += (card.height - required) / 2;
  const anchor = layout.sigil.titleAnchor ? layout.rows.title.y - 4 : card.height / 2;
  layout.sigil.y = anchor - layout.sigil.badgeSize / 3;
  layout.measuredHeight = card.height;
  card[semanticRows] = layout;
  return card;
}

export function measureSemanticCard(node, { singleLine = false, gridWidth } = {}) {
  const baseHeight = authoredNodeHeight(node);
  const fonts = gridWidth ? workflowGridFonts : { ...nodeTextFit, labelMinimum: 11, sublabelMinimum: 8, tagMinimum: 7 };
  const max = singleLine ? 240 : MAXIMUM_AUTOMATIC_NODE_WIDTH_PX;
  const allowWrap = key => !singleLine || (singleLine === 'title' && key !== 'title');
  // A full-width detail still has to meet the desktop readability
  // floor when the canvas reaches SUBLABEL_CANVAS_LIMIT.
  const detailMinimum = singleLine === 'rows' ? nodeTextFit.sublabelPreferred : fonts.sublabelMinimum;
  for (let width = Math.max(automaticNodeWidth(node) ?? 92, gridWidth ?? 92); width <= max; width += 4) {
    const layout = nodeLabelLayout({ ...node, width, height: baseHeight }, fonts,
      gridWidth ? gridCardOptions : automaticCardOptions);
    const detail = layout.rows.sublabel;
    const detailTooWide = detail && minimumNodeTextWidth(detail.text, detailMinimum) > availableNodeTextWidth(width);
    let extra = 0;
    for (const [key, row] of Object.entries(layout.rows)) {
      row.y += extra;
      const exceedsSlot = key === 'sublabel' && detailTooWide;
      if (!row.length && !exceedsSlot) continue;
      if (width < max && !allowWrap(key)) continue;
      const limit = exceedsSlot ? Math.min(row.limit, row.preferredWidth - 1) : row.limit;
      let parts = cardLines(key, row, limit, { spare: Math.min(8, max - width) });
      if (parts.length > 2 && width + 4 > max) parts = cardLines(key, row, limit, { wordBoundaries: false });
      if (parts.length !== 2) continue;
      Object.assign(row, wrappedRow(row, parts, rowLeading));
      row.y += rowLeading / 2;
      extra += rowLeading;
    }
    const titleLines = layout.rows.title.parts ?? [node.label];
    if (width < max && (Object.values(layout.rows).some(row => row.length)
        || (singleLine === 'all' && layout.sigil.titleAnchor)
        || (!allowWrap('sublabel') && detailTooWide)
        || titleLines.some(line => textUnits(line) * 6.8 > width + 6))) continue;
    if (layout.sigil.titleAnchor !== undefined && layout.rows.title.parts) layout.sigil.y += rowLeading / 2;
    else if (layout.sigil.titleAnchor === undefined && extra > 0) layout.sigil.y += extra / 2;
    layout.measuredHeight = baseHeight + extra;
    return { ...node, width, height: layout.measuredHeight, [semanticRows]: layout };
  }
}

// Use at most two widths. Measure again at the chosen width so a title or
// detail that now fits loses its line break before we align the baselines.
export function harmonizeWorkflowCards(nodes, {
  singleLine = 'all', uniformWidth = false, compact = false,
  minimumWidth = compact ? 92 : singleLine ? WORKFLOW_CARD_WIDTH : 120,
} = {}) {
  const measure = (node, gridWidth) => measureSemanticCard({ ...node, width: undefined, height: undefined },
    { singleLine, gridWidth });
  const natural = nodes.map(node => measure(node, minimumWidth));
  const widths = natural.map(node => node.width).sort((a, b) => a - b);
  const median = widths[Math.floor(widths.length / 2)];
  // Absorb one measurement step above the median before snapping to the
  // grid. One long identifier should not widen an entire dense drawing.
  const snap = width => width === minimumWidth ? width : Math.ceil(width / 8) * 8;
  const regular = snap(Math.max(...widths.filter(width => width <= median + 4)));
  // On the last single-line tier widen just the cards that need it.
  // Rounding up entire ranks can force every title onto two lines.
  const compactRows = compact && singleLine === 'rows' && !uniformWidth;
  const wide = compactRows || (compact && uniformWidth) ? widths.at(-1) : snap(widths.at(-1));
  const widthGroup = node => compactRows ? node.id : node.col;
  const wideGroups = new Set(natural.filter(node => node.width > regular).map(widthGroup));
  const cards = natural.map(node => {
    const width = uniformWidth || wideGroups.has(widthGroup(node)) ? wide : regular;
    return width === node.width ? node : measure(node, width);
  });
  return alignCardHeights(cards, uniformWidth && wide >= 160 ? 60 : 0);
}

function alignCardHeights(cards, minimum = 0) {
  const tallest = Math.max(minimum, ...cards.map(node => node.height));
  const uniform = tallest - Math.min(...cards.map(node => node.height)) <= rowLeading;
  const laneHeights = new Map();
  for (const node of cards) laneHeights.set(node.lane, Math.max(node.height, laneHeights.get(node.lane) ?? 0));
  for (const node of cards) node.height = uniform ? tallest : laneHeights.get(node.lane);
  return cards;
}

export function measureAutomaticCards(nodes) {
  return alignCardHeights(nodes.map(node => measureSemanticCard(node)));
}

// Try aligned text, then let details use the whole card, then wrap details
// before titles. Spend unused space between lanes before breaking a line.
// Same-lane cards and inline captions retain their measured clearances.
export function rankedWorkflowCards(workflow, feedback) {
  const uniformWidth = (feedback.alignHandoffs || feedback.joinProbe?.used) && !workflow.phases?.length;
  // A planned join already reserved columns for the branches. Let the
  // cards and their captions supply the gap between those columns.
  const spaced = feedback.alignHandoffs && !feedback.joinProbe?.used;
  const narrowPitches = [64, 0];
  const pitches = feedback.joinProbe?.rising ? narrowPitches : [spaced ? WORKFLOW_CARD_WIDTH + 64 : baselinePitch, ...narrowPitches];
  // Keep the descending stem clear of side cards in the preceding rank.
  const compactPitches = feedback.joinProbe?.bottomBypass ? narrowPitches : [0];
  const sparePadding = 2 * (AUTOMATIC_LANE_INSET - MINIMUM_LANE_INSET);
  const tiers = [{ singleLine: 'all', uniformWidth }];
  if (uniformWidth) {
    // Preserve some breathing room around short titles, then try the
    // exact measured maximum before widening only individual columns.
    const compactGrid = { singleLine: 'all', compact: true, uniformWidth };
    tiers.push({ ...compactGrid, minimumWidth: 112 }, compactGrid, { singleLine: 'all' });
  }
  const hasDetails = workflow.nodes.some(node => node.sublabel);
  if (hasDetails) tiers.push({ singleLine: 'all', compact: true });
  tiers.push({ singleLine: 'rows', uniformWidth });
  if (hasDetails) tiers.push({ singleLine: 'rows', compact: true });
  for (const singleLine of ['title', false]) tiers.push({ singleLine, uniformWidth });
  // A compact row can spend the remaining width on a short title
  // instead of an empty rank. Skip it if no card needs that space.
  tiers.push({ singleLine: 'title', compact: true });
  for (const tier of tiers) {
    const nodes = harmonizeWorkflowCards(workflow.nodes, tier);
    if (feedback.joinProbe?.forkRows) {
      const cards = new Map(nodes.map(node => [node.id, node]));
      for (const [id, branch] of feedback.joinProbe.forkRows) {
        const fork = cards.get(id), side = cards.get(branch.side), join = cards.get(branch.join);
        const span = (Math.max(fork.height, join.height) + side.height) / 2 + HARD_ROUTE_RHYTHM.direct;
        fork.yOffset = join.yOffset = -span / 2;
        side.yOffset = span / 2;
      }
    }
    // One arrival uses the top. Give each remaining arrow its own slot
    // on the short face, including half a slot at either corner.
    if (feedback.joinProbe?.sharedDrops) {
      for (const node of nodes) {
        const fan = feedback.joinProbe.sharedDrops.get(node.id);
        if (fan) node.height = Math.max(node.height, (fan.sources.length - 1) * HARD_ROUTE_RHYTHM.interior);
      }
    }
    const { compact } = tier;
    if (compact && !tier.uniformWidth && nodes.every(node => node.width === 92)) continue;
    // Keep a drop between two turns open even across disjoint rows.
    // Only narrow the pitch once the cards leave room for a full stem.
    let trialPitches = compact ? compactPitches : pitches;
    if (feedback.joinProbe?.branchTracks) {
      const tight = Math.max(...nodes.map(node => node.width)) + HARD_ROUTE_RHYTHM.endpoint;
      trialPitches = tight < baselinePitch ? [baselinePitch, tight] : [baselinePitch];
    }
    for (const rankPitch of trialPitches) {
      const plan = { ...feedback, rankPitch, compact };
      const width = createReadableLayout({ ...workflow, nodes }, plan).defaultViewBoxWidth;
      if (width <= SUBLABEL_CANVAS_LIMIT) return { nodes, feedback: plan };
      const limit = SUBLABEL_CANVAS_LIMIT + (plan.balanceMargins ? 0 : SPARE_LANE_MARGIN);
      if (width <= limit) return { nodes, feedback: { ...plan, balanceMargins: true } };
      // Spend spare padding before breaking a line. Remeasure because
      // a heading or an inset exception frame can still set the width.
      if (compact && tier.singleLine === 'rows' && width <= limit + sparePadding) {
        const tight = { ...plan, balanceMargins: true, tightMargins: true };
        if (createReadableLayout({ ...workflow, nodes }, tight).defaultViewBoxWidth <= SUBLABEL_CANVAS_LIMIT) {
          return { nodes, feedback: tight };
        }
      }
    }
  }
  // A path spanning several rows can outgrow the reader even with
  // wrapped text. Try reusing columns at a handoff before stacking cards.
  if (feedback.joinProbe && workflow.mainPath?.length && workflow.lanes.length >= 3
      && !workflow.phases?.length && !workflow.groups?.length && !workflow.meta?.viewBox) {
    const nodes = harmonizeWorkflowCards(workflow.nodes, { uniformWidth: true });
    const plan = { ...feedback, rankPitch: 0, balanceMargins: true, foldAtHandoffs: true };
    if (createReadableLayout({ ...workflow, nodes }, plan).defaultViewBoxWidth <= SUBLABEL_CANVAS_LIMIT) {
      feedback.joinProbe.used = true;
      return { nodes, feedback: plan };
    }
  }
  // Wrapped cards still need the reserved return ports. Falling back
  // to fixed pitch here can push the join past the readability limit.
  const fallback = feedback.joinProbe?.recoveryJoins ? { ...feedback, compact: true, rankPitch: 0 } : feedback;
  // Before falling back to vertical stacking, lift wide same-lane inline
  // edge labels onto existing top channels when a multi-lane layout still overflows.
  if (feedback.alignHandoffs && workflow.lanes.length >= 3
      && !workflow.phases?.length && !workflow.meta?.viewBox) {
    const nodes = measureAutomaticCards(workflow.nodes);
    if (createReadableLayout({ ...workflow, nodes }, fallback).defaultViewBoxWidth > SUBLABEL_CANVAS_LIMIT) {
      const plan = { ...fallback, compactLabels: true };
      if (createReadableLayout({ ...workflow, nodes }, plan).defaultViewBoxWidth <= SUBLABEL_CANVAS_LIMIT) {
        return { nodes, feedback: plan };
      }
    }
  }
  return { nodes: measureAutomaticCards(workflow.nodes), feedback: fallback };
}

// Move every cached baseline and the sigil together when a neighboring
// card set the height of this row.
export function workflowCardRows(node, fonts = nodeTextFit) {
  const cached = node[semanticRows];
  if (cached) {
    if (node.height === cached.measuredHeight) return cached;
    const delta = (node.height - cached.measuredHeight) / 2;
    const rows = Object.fromEntries(Object.entries(cached.rows).map(([k, r]) => [k, { ...r, y: r.y + delta }]));
    return { ...cached, rows, sigil: { ...cached.sigil, y: cached.sigil.y + delta }, measuredHeight: node.height };
  }
  return nodeLabelLayout(node, fonts, automaticCardOptions);
}

function preferredCardWidths(workflow) {
  const width = MAXIMUM_AUTOMATIC_NODE_WIDTH_PX;
  const cards = [];
  for (const node of workflow.nodes) {
    if (Number.isFinite(node.width)) continue;
    // Hiding a decorative icon gives its space back to this card alone.
    // It must not move a different lane or any of the connectors.
    const { rows } = workflowCardRows({ ...node, width, height: authoredNodeHeight(node), icon: undefined });
    const lines = [rows.title, rows.sublabel, rows.tag].filter(Boolean);
    const required = scale => Math.max(...lines.map(row => width - row.limit + row.preferredWidth * scale));
    const base = authoredNodeWidth(node);
    if (base < width && required(1) > base) cards.push({ node, base, required });
  }
  if (!cards.length) return new Map();

  // Measure rank constraints before routing. Spend the outside margin
  // only when the compact plan already needs it. A failed width trial
  // must never turn into another full route search.
  const budget = createReadableLayout(workflow).defaultViewBoxWidth > SUBLABEL_CANVAS_LIMIT
    ? SUBLABEL_CANVAS_LIMIT + SPARE_LANE_MARGIN : SUBLABEL_CANVAS_LIMIT;
  for (let percent = 100; percent >= 80; percent -= 4) {
    const sizes = new Map();
    for (const { node, base, required } of cards) {
      const target = Math.min(width, Math.ceil(required(percent / 100) / 4) * 4);
      if (target > base) sizes.set(node.id, target);
      automaticNodeWidths.set(node, Math.max(base, target));
    }
    if (!sizes.size || createReadableLayout(workflow, { cardProbe: { used: true } }).defaultViewBoxWidth <= budget) return sizes;
  }
  for (const { node, base } of cards) automaticNodeWidths.set(node, base);
  return new Map();
}

export function fitWorkflowCards(workflow, probe) {
  if (!probe || !usesAutomaticCards(workflow) || usesWorkflowCraft(workflow)) return;
  // Reuse the widths across route-order feedback and sizing clones.
  probe.widths ??= preferredCardWidths(workflow);
  probe.used = probe.widths.size > 0;
  probe.labelOffset ??= workflow.edges.some(edge => edge.labelDx !== undefined || edge.labelDy !== undefined);
  for (const node of workflow.nodes) {
    const width = probe.widths.get(node.id);
    if (width > authoredNodeWidth(node)) automaticNodeWidths.set(node, width);
  }
}

export function workflowLabelWidth(label, edge = null, wrap = true, craft = false) {
  // Phase headings and individual lines inside channel stations never wrap again.
  return edge && wrap ? workflowEdgeCaptionBox(edge, [0, 0], { craft }).width
    : Math.max(30, textUnits(label) * 4.8 + 10) + changeEdgeLabelExtraWidth(edge);
}

export function phaseRunLabel(layout, node) {
  const phase = layout.phaseStarts?.get(node.id);
  if (!phase) return;
  const { width } = layout.phaseSpans.get(phase);
  // A folded run has a caption gutter so vertical handoffs can enter the
  // top of its first card. The ordered rail has room above the card.
  const cx = layout.phaseLabelX ?? node.cx;
  const baseline = layout.phaseLabelX === undefined ? node.y - 12 : node.cy + 3;
  return { kind: 'phase-label', id: phase.id, label: phase.label, cx, baseline,
    x: cx - width / 2, y: baseline - 11, width, height: 15 };
}

export function readableGroupBounds(workflow, group, colXs) {
  if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
    || group.fromCol < 0 || group.fromCol > group.toCol || group.toCol >= colXs.length) {
    return { x: 0, width: 0, cx: 0 };
  }
  const start = colXs[group.fromCol] - 50;
  const end = colXs[group.toCol] + 50;
  const naturalWidth = end - start;
  const minimumWidth = textUnits(group.label) * 5.6 + 2 * GROUP_LABEL_INSET;
  let width = Math.max(naturalWidth, minimumWidth);
  let left = group.fromCol === group.toCol && width > naturalWidth
    ? start
    : (start + end - width) / 2;
  let right = left + width;
  for (const node of asArray(workflow.nodes)) {
    if (node.lane !== group.lane
      || !Number.isInteger(node.col)
      || node.col < group.fromCol
      || node.col > group.toCol
      || node.col < 0
      || node.col >= colXs.length) continue;
    const halfWidth = authoredNodeWidth(node) / 2;
    left = Math.min(left, colXs[node.col] - halfWidth - GROUP_NODE_INSET);
    right = Math.max(right, colXs[node.col] + halfWidth + GROUP_NODE_INSET);
  }
  width = right - left;
  return { x: left, width, cx: left + width / 2 };
}

function groupCaptionStart(label, nextX) {
  const x = Math.max(label.start, nextX);
  return x + label.width <= label.limit + 0.0001 ? x : null;
}

function packGroupCaptionsInOrder(labels) {
  const placements = [];
  let nextX = -Infinity;
  for (const label of labels) {
    const x = groupCaptionStart(label, nextX);
    if (x === null) return null;
    placements.push([label, x]);
    nextX = Math.ceil(x + label.width + GROUP_LABEL_GAP);
  }
  return placements;
}

function searchGroupCaptionOrders(labels) {
  let best = null;
  let bestDisplacement = Infinity;
  const placements = [];

  function search(remaining, nextX, displacement) {
    if (displacement >= bestDisplacement) return;
    if (!remaining.length) {
      best = [...placements];
      bestDisplacement = displacement;
      return;
    }
    const starts = remaining.map(label => groupCaptionStart(label, nextX));
    if (starts.includes(null)) return;
    const minimumDisplacement = remaining.reduce((sum, label, index) => sum + (starts[index] - label.start), displacement);
    if (minimumDisplacement >= bestDisplacement) return;
    for (const [index, label] of remaining.entries()) {
      const x = starts[index];
      placements.push([label, x]);
      search(remaining.filter(other => other !== label), Math.ceil(x + label.width + GROUP_LABEL_GAP),
        displacement + (x - label.start));
      placements.pop();
    }
  }

  search(labels, -Infinity, 0);
  return best;
}

export function placeGroupCaptions(workflow, colXs, returnFan) {
  const labelsByLane = new Map();
  for (const group of asArray(workflow.groups)) {
    const span = readableGroupBounds(workflow, group, colXs);
    if (!span.width) continue;
    if (!labelsByLane.has(group.lane)) labelsByLane.set(group.lane, []);
    labelsByLane.get(group.lane).push({
      group,
      start: span.x + GROUP_LABEL_INSET,
      limit: span.x + span.width - GROUP_LABEL_INSET,
      width: textUnits(group.label) * 5.6,
    });
  }
  const captionXs = new Map();
  for (const labels of labelsByLane.values()) {
    // In a mirrored fan a vertical entry through the first rank can land
    // under the caption. A lone caption can move to the other end safely.
    if (labels.length === 1 && returnFan?.side === 'right') {
      const [{ group, width, limit }] = labels;
      if (!group.change && group.fromCol < group.toCol) {
        const first = new Set(workflow.nodes.filter(n => n.col === group.fromCol).map(n => n.id));
        const inside = new Set(workflow.nodes.filter(n => n.lane === group.lane).map(n => n.id));
        if (workflow.edges.some(e => first.has(e.from) && first.has(e.to)
          && inside.has(e.from) !== inside.has(e.to))) captionXs.set(group, limit - width);
      }
    }
    if (labels.length < 2 || labels.some(({ group }) => group.change)) continue;
    const leftEdgeOrder = (a, b) => a.start - b.start || a.limit - b.limit || stableCompare(a.group.id, b.group.id);
    labels.sort(leftEdgeOrder);
    let placements = packGroupCaptionsInOrder(labels);
    if (!placements) {
      labels.sort((a, b) => (a.limit - a.width) - (b.limit - b.width) || leftEdgeOrder(a, b));
      placements = labels.length <= 8 ? searchGroupCaptionOrders(labels) : packGroupCaptionsInOrder(labels);
    }
    // Keep the original positions if the complete lane cannot fit on one row.
    for (const [{ group, start }, x] of placements || []) {
      if (x > start) captionXs.set(group, x);
    }
  }
  return captionXs;
}

export function verticalIntervalsOverlap(a, b, clearance = 0) {
  const aCenter = Number(a?.yOffset) || 0;
  const bCenter = Number(b?.yOffset) || 0;
  return Math.abs(aCenter - bCenter)
    < authoredNodeHeight(a) / 2 + authoredNodeHeight(b) / 2 + clearance;
}

function edgeIsSameColumnInwardGap(edge, nodesById, center) {
  const from = nodesById.get(edge.from);
  const to = nodesById.get(edge.to);
  if (!from || !to || from.lane !== to.lane || from.col !== to.col) return false;
  const fromY = center(from);
  const toY = center(to);
  return (edge.fromSide === 'bottom' && edge.toSide === 'top' && toY > fromY)
    || (edge.fromSide === 'top' && edge.toSide === 'bottom' && toY < fromY);
}

export function documentExemptsInwardGap(workflow, layoutFeedback = {}) {
  if (workflow?.schema_version !== 2
    || preservesWorkflowAbsoluteGeometry(workflow)
    || layoutFeedback.keepLaneTitleShift) return false;
  const nodesById = new Map(asArray(workflow.nodes).map((node) => [node.id, node]));
  const offsets = singleColumnOffsets(singleColumnChain(workflow, nodesById), usesWorkflowCraft(workflow));
  const center = (node) => offsets?.get(node.id) ?? (Number(node.yOffset) || 0);
  return asArray(workflow.edges).some((edge) => (
    !(Array.isArray(edge.via) || edge.channelX !== undefined)
    && edgeIsSameColumnInwardGap(edge, nodesById, center)
  ));
}

let laneTitleWords;
let laneTitleGraphemes;
const LANE_TITLE_CLOSING_PUNCTUATION = /^[\p{Pe}\p{Pf}、。，．！？；：…]/u;
const LANE_TITLE_OPENING_PUNCTUATION = /[\p{Ps}\p{Pi}]$/u;

function laneTitleTokens(segmenter, text) {
  const tokens = [];
  for (const { segment } of segmenter.segment(text)) {
    const previous = tokens.at(-1);
    if (previous && segment !== ' ' && (
      LANE_TITLE_OPENING_PUNCTUATION.test(previous)
      || (previous !== ' ' && LANE_TITLE_CLOSING_PUNCTUATION.test(segment))
    )) {
      tokens[tokens.length - 1] += segment;
    } else {
      tokens.push(segment);
    }
  }
  return tokens;
}

function wrapLaneTitle(text, maxWidth, advance) {
  if (maxWidth !== undefined) text = text.replace(/\s+/gu, ' ').trim();
  const limit = maxWidth === undefined ? Infinity : Math.floor(maxWidth / advance);
  const totalUnits = textUnits(text);
  if (totalUnits <= limit) return [{ text, width: totalUnits * advance }];
  laneTitleWords ??= new Intl.Segmenter('en', { granularity: 'word' });
  const lines = [];
  let line = '';
  let lineUnits = 0;
  let pendingSpace = false;
  function finishLine() {
    // Preserve a word separator for copying without counting it as visible ink.
    lines.push({ text: pendingSpace ? line + ' ' : line, width: lineUnits * advance });
    line = '';
    lineUnits = 0;
  }
  for (const token of laneTitleTokens(laneTitleWords, text)) {
    if (token === ' ') {
      pendingSpace = true;
      continue;
    }
    const units = textUnits(token);
    let parts = [token];
    if (units > limit) {
      laneTitleGraphemes ??= new Intl.Segmenter('en', { granularity: 'grapheme' });
      parts = laneTitleTokens(laneTitleGraphemes, token);
    }
    for (const part of parts) {
      const partUnits = textUnits(part);
      if (line && lineUnits + Number(pendingSpace) + partUnits > limit) finishLine();
      if (line && pendingSpace) {
        line += ' ';
        lineUnits += 1;
      }
      line += part;
      lineUnits += partUnits;
      pendingSpace = false;
    }
  }
  if (line) finishLine();
  return lines;
}

function laneTitleText(lane, index) {
  const prefix = lane.variant === 'exception' ? 'EX' : String(index + 1).padStart(2, '0');
  return `${prefix} / ${lane.label}`;
}

function measureLaneTitle(lane, index, craft) {
  const text = laneTitleText(lane, index);
  const advance = craft
    ? (lane.labelMaxWidth === undefined ? CRAFT_LANE_TITLE_ADVANCE : CRAFT_LANE_TITLE_SIZE * 0.62)
    : LANE_TITLE.advance;
  const textWidthLimit = craft && lane.labelMaxWidth !== undefined
    ? Math.floor(lane.labelMaxWidth) - CRAFT_LANE_TITLE_PADDING : lane.labelMaxWidth;
  const lines = wrapLaneTitle(text, textWidthLimit, advance);
  const textWidth = lines.reduce((max, line) => Math.max(max, line.width), 0);
  const width = craft ? Math.ceil(textWidth) + CRAFT_LANE_TITLE_PADDING : textWidth;
  return { text, lines, width, extraHeight: (lines.length - 1) * LANE_TITLE.lineHeight };
}

function measureLaneTitles(workflow, craft) {
  return new Map(asArray(workflow.lanes).map((lane, index) => [lane.id, measureLaneTitle(lane, index, craft)]));
}

export function laneHeaderWidth(lane, index, craft = false) {
  if (lane.labelMaxWidth !== undefined) {
    const title = measureLaneTitle(lane, index, craft === true);
    if (craft === true || title.extraHeight) return title.width;
  }
  const units = textUnits(laneTitleText(lane, index));
  // Preserve the established estimate when map passes its array as the third argument.
  return craft ? Math.ceil(units * CRAFT_LANE_TITLE_ADVANCE) + CRAFT_LANE_TITLE_PADDING
    : units * LANE_TITLE.advance;
}

// A straight handoff between neighbouring lanes crosses the lower
// lane's heading. Only consider the first column and actual detours.
// A failed router may have stopped before it could report any paths.
export function blockedLaneEntries(workflow, receipt) {
  const order = new Map(workflow.lanes.map((lane, index) => [lane.id, index]));
  const first = new Map(workflow.nodes.filter(node => node.col === 0).map(node => [node.id, order.get(node.lane)]));
  const entries = new Set();
  for (const { from, to, points } of receipt?.edges ?? workflow.edges) {
    if (points?.length === 2 || !first.has(from) || !first.has(to)) continue;
    const a = first.get(from), b = first.get(to);
    if (Math.abs(a - b) !== 1) continue;
    const index = Math.max(a, b);
    const right = LANE_LEFT_MARGIN + 14 + laneHeaderWidth(workflow.lanes[index], index);
    if (!receipt || right + HARD_ROUTE_RHYTHM.endpoint > receipt.columns[0]) entries.add(index);
  }
  return entries;
}

// A terminal branch can use the free end of its own lane. Keep logical
// rank IDs, and move its heading with the cards. A phase on the main path
// or spanning multiple lanes must retain its original horizontal interval.
function foldTerminalPhase(workflow, colXs, clearance) {
  const phase = workflow.phases?.at(-1);
  if (!phase || phase.fromCol <= 0 || phase.toCol !== colXs.length - 1
      || workflow.groups?.length || !workflow.mainPath?.length) return;
  const branch = workflow.nodes.filter(node => node.col >= phase.fromCol);
  const lane = branch[0]?.lane;
  const mainPathIds = new Set(workflow.mainPath);
  if (!lane || branch.some(node => node.lane !== lane || mainPathIds.has(node.id))) return;
  const index = workflow.lanes.findIndex(item => item.id === lane);
  if (index < 0) return;
  const prior = workflow.nodes.filter(node => node.col < phase.fromCol);
  const right = cards => Math.max(...cards.map(node => colXs[node.col] + authoredNodeWidth(node) / 2));
  const shift = right(branch) - right(prior);
  const left = Math.min(...branch.map(node => colXs[node.col] - authoredNodeWidth(node) / 2)) - shift;
  const heading = LANE_LEFT_MARGIN + laneHeaderWidth(workflow.lanes[index], index) + 24;
  if (shift <= 0 || left < heading || left < right(prior.filter(node => node.lane === lane)) + clearance) return;
  for (let col = phase.fromCol; col <= phase.toCol; col++) colXs[col] -= shift;
  return { phase, lane };
}

// A horizontal shortcut and a vertical handoff cannot both pass through
// the same card. Separate the two paths inside their lane, leaving the
// other lanes at their measured heights.
function bypassRowOffsets({ mainPath, nodes, edges }, byId, lane) {
  if (!mainPath?.length) return;
  const lower = new Map();
  for (let i = 1; i + 1 < mainPath.length; i++) {
    const [before, step, after] = mainPath.slice(i - 1, i + 2).map(id => byId.get(id));
    if (!before || !step || !after || lower.has(step.lane)) continue;
    const row = lane.get(step.lane);
    if (before.lane === step.lane && lane.get(after.lane) > row && step.col < after.col
        && edges.some(e => e.from === before.id && e.to === after.id)
        && edges.some(e => e.from === step.id && byId.get(e.to)?.col === step.col
          && lane.get(byId.get(e.to).lane) > row)) {
      // Leave the direct exit above the decision and its downward branch.
      lower.set(step.lane, new Set([step.id]));
    } else if (lane.get(before.lane) < row && lane.get(after.lane) < row) {
      // Keep an upward return above a branch spanning its column.
      const span = edges.find(e => {
        const a = byId.get(e.from), b = byId.get(e.to);
        return a?.lane === step.lane && b?.lane === step.lane && a.col < step.col && step.col < b.col;
      });
      if (span) lower.set(step.lane, new Set([span.from, span.to]));
    }
  }
  if (!lower.size) return;
  const halfPitch = new Map();
  for (const node of nodes) {
    // A horizontal shaft passes the other row at card-centre height.
    const pitch = authoredNodeHeight(node) / 2 + HARD_ROUTE_RHYTHM.direct;
    halfPitch.set(node.lane, Math.max(halfPitch.get(node.lane) ?? 0, pitch / 2));
  }
  return new Map(nodes.filter(n => lower.has(n.lane)).map(n =>
    [n.id, lower.get(n.lane).has(n.id) ? halfPitch.get(n.lane) : -halfPitch.get(n.lane)]));
}

// Reserve space inside the frame when another card or handoff blocks
// the direct approach. Leave unobstructed rows and columns unchanged.
function rankedTrackSpace(workflow, nodesById, laneOrder, lastCol) {
  const last = workflow.nodes.filter(node => node.col === lastCol);
  const occupied = new Set();
  const bypassed = new Set();
  const bottom = new Set();
  const fromLeft = new Set(), fromRight = new Set();
  const skips = new Map();
  let right = false, drop = false;
  for (const edge of workflow.edges) {
    const from = nodesById.get(edge.from), to = nodesById.get(edge.to);
    if (!from || !to || from.lane === to.lane) continue;
    const a = laneOrder.get(from.lane), b = laneOrder.get(to.lane);
    if (a > b) occupied.add(from);
    else if (from.col === to.col) occupied.add(to);
    // A diagonal descent can need the same track as a climb to the
    // last column. An aligned drop can still turn on the left.
    if (to.col === lastCol && (a > b + 1 || (from.col < lastCol && b > a + 1)) && last.some(node => {
      const row = laneOrder.get(node.lane);
      return row > Math.min(a, b) && row < Math.max(a, b);
    })) right = true;
    if (from.col === lastCol && to.col === lastCol && b > a + 1) {
      for (const node of last) {
        if (laneOrder.get(node.lane) > a && laneOrder.get(node.lane) < b) bypassed.add(node.id);
      }
    }
  }
  for (const edge of workflow.edges) {
    const from = nodesById.get(edge.from), to = nodesById.get(edge.to);
    if (!from || !to) continue;
    // An arrival from the left can seal a drop's approach across lanes too.
    if (bypassed.has(to.id) && from.col < to.col) drop = true;
    if (from.lane !== to.lane) continue;
    if (Math.abs(from.col - to.col) < 2) continue;
    // Two skips into the same face cannot share the upper arch.
    const arrivals = from.col < to.col ? fromLeft : fromRight;
    if (arrivals.has(to)) bottom.add(to.lane);
    arrivals.add(to);
    // A rise or a straight drop in the middle of a skip blocks the upper arch.
    for (const node of occupied) {
      if (node.lane === from.lane && (node.col - from.col) * (node.col - to.col) < 0) bottom.add(node.lane);
    }
    if (!skips.has(from.lane)) skips.set(from.lane, []);
    skips.get(from.lane).push([Math.min(from.col, to.col), Math.max(from.col, to.col)]);
  }
  // Nested or disjoint arches can pass above the cards. Interleaved
  // endpoints (a < c < b < d) need a second track below the row.
  for (const [lane, spans] of skips) {
    if (bottom.has(lane) || spans.length < 2) continue;
    const ends = [];
    for (const [left, right] of spans.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
      while (ends.length && ends.at(-1) <= left) ends.pop();
      if (ends.length && right > ends.at(-1)) {
        bottom.add(lane);
        break;
      }
      ends.push(right);
    }
  }
  return { bottom, right, drop, skips };
}

function trackPitch(edges) {
  let pitch = HARD_ROUTE_RHYTHM.direct;
  for (const edge of edges) {
    if (edge.label) pitch = Math.max(pitch, edgeCaptionBox(edge, [0, 0]).height + LANE_LABEL_GAP);
  }
  return pitch;
}

// A logical rank can straddle a fold. Keep its first center for the
// column report and record the displacement of each subsequent card.
export function shiftLaneRanks(layout, bands) {
  const centers = [];
  layout.spineOffsets = new Map();
  for (const { cards, shift } of bands) {
    for (const { id, col } of cards) {
      const x = layout.colXs[col] + shift;
      centers[col] ??= x;
      if (x !== centers[col]) layout.spineOffsets.set(id, x - centers[col]);
    }
  }
  layout.colXs = layout.colXs.map((x, rank) => centers[rank] ?? x);
}

// Preserve the measured gaps within each run. Only turn when the next
// lane would overflow, then carry that shift through later handoffs.
function foldLaneRuns(workflow, layout, laneOrder, nodesById, sideExtent, rightInset) {
  const { colXs, laneX, defaultViewBoxWidth } = layout;
  const overflow = defaultViewBoxWidth - SUBLABEL_CANVAS_LIMIT;
  if (overflow <= 0 || layout.laneLabelWidth > SUBLABEL_CANVAS_LIMIT - laneX - LANE_RIGHT_MARGIN) return;
  const bands = workflow.lanes.map(() => ({ cards: [], room: Infinity, right: 0 }));
  // Only a sequence of descending runs can reuse the space this way.
  // A return visit would put a later step before an earlier one.
  let lastRow = -1, runs = 0;
  for (const id of workflow.mainPath) {
    const entry = nodesById.get(id);
    const row = laneOrder.get(entry?.lane);
    if (row === undefined || row < lastRow) return;
    if (row === lastRow) continue;
    lastRow = row;
    runs++;
    if (runs === 1) continue;
    const heading = laneX + 14 + laneHeaderWidth(workflow.lanes[row], row);
    bands[row].room = colXs[entry.col] - heading - HARD_ROUTE_RHYTHM.endpoint;
  }
  if (runs < 3) return;
  for (const node of workflow.nodes) {
    const band = bands[laneOrder.get(node.lane)];
    band.cards.push(node);
    band.room = Math.min(band.room, colXs[node.col] - sideExtent(node) - laneX - AUTOMATIC_LANE_INSET);
    band.right = Math.max(band.right, colXs[node.col] + sideExtent(node) + rightInset + LANE_RIGHT_MARGIN);
  }
  let shift = 0;
  for (const band of bands) {
    if (band.right - shift > SUBLABEL_CANVAS_LIMIT) shift = Math.min(overflow, Math.floor(band.room));
    if (shift < 0 || shift > band.room || band.right - shift > SUBLABEL_CANVAS_LIMIT) return;
    band.shift = -shift;
  }
  shiftLaneRanks(layout, bands);
  layout.laneW -= overflow;
  layout.defaultViewBoxWidth -= overflow;
}

export function createReadableLayout(workflow, layoutFeedback = {}) {
  const semantic = workflow.layout?.mode === 'auto';
  const craft = usesWorkflowCraft(workflow);
  const automatic = semantic && Boolean(layoutFeedback.rankPitch !== undefined || layoutFeedback.wrap || layoutFeedback.grid);
  const columnCount = semantic
    ? Math.max(1, ...workflow.nodes.map(node => node.col + 1)) : 6;
  const pack = automatic && layoutFeedback.rankPitch === 0;
  // Keep distinct phase headings separated even when handoffs can align.
  const pitch = pack && workflow.phases?.length ? 64 : layoutFeedback.rankPitch ?? baselinePitch;
  const laneInset = craft ? AUTOMATIC_LANE_INSET : (automatic && !layoutFeedback.tightMargins ? AUTOMATIC_LANE_INSET : MINIMUM_LANE_INSET);
  const columnStart = 94;
  const maxLayoutIterations = 3;
  const channelDetourBudgetPx = craft ? 4 * HARD_ROUTE_RHYTHM.direct
    : (!layoutFeedback.compactLabels ? 4 * HARD_ROUTE_RHYTHM.direct
      : semantic ? HARD_ROUTE_RHYTHM.direct : HARD_ROUTE_RHYTHM.interior);
  const constraints = [];
  const feedbackConstraints = [];
  const channelLabelEdgeKeys = new Set();
  const widthContributors = new Set();
  const heightContributors = new Set();
  const laneTitles = measureLaneTitles(workflow, craft);
  const nodes = asArray(workflow.nodes);
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const chain = singleColumnChain(workflow, nodesById);
  const nodeOffsets = singleColumnOffsets(chain, craft);
  const stackExits = chain?.exits ?? [];
  const canPackFirstColumn = Boolean(nodeOffsets) && !stackExits.length && nodes[0].col === 0
    && !asArray(workflow.phases).length
    && asArray(workflow.groups).every(group => group.fromCol === 0 && group.toCol === 0)
    && !workflow.edges.some(edge => {
      if (!edge.label) return false;
      const centerDistance = nodeOffsets.get(edge.to) - nodeOffsets.get(edge.from);
      const combinedHalfHeights = (authoredNodeHeight(nodesById.get(edge.from), craft)
        + authoredNodeHeight(nodesById.get(edge.to), craft)) / 2;
      // Keep the established width when a short authored gap needs space for
      // a detour and its label outside the stack.
      return centerDistance - combinedHalfHeights + 0.0001 < HARD_ROUTE_RHYTHM.direct;
    });
  const keepsAbsoluteGeometry = preservesWorkflowAbsoluteGeometry(workflow);
  const nodeClearance = keepsAbsoluteGeometry ? 8 : 32;
  const laneOrder = new Map(asArray(workflow.lanes).map((lane, index) => [lane.id, index]));
  const rowOffsets = automatic && !chain && !layoutFeedback.grid && !layoutFeedback.wrap
    && !workflow.groups?.length && !workflow.phases?.length && !keepsAbsoluteGeometry
    ? bypassRowOffsets(workflow, nodesById, laneOrder) : undefined;
  const tracks = layoutFeedback.cardGrid && !keepsAbsoluteGeometry && !nodeOffsets && !rowOffsets
    ? rankedTrackSpace(workflow, nodesById, laneOrder, columnCount - 1) : undefined;

  const { sharedDrops, rising, recoveryJoins, bottomBypass, topBypass, finalJoin, branchTracks, forkRows }
    = layoutFeedback.joinProbe ?? {};
  // Packed ranks can overlap across lanes. Reserve enough of the join's
  // bottom face beyond the intervening cards for every incoming arrow.
  if (finalJoin) {
    const join = nodesById.get(finalJoin.id);
    const count = recoveryJoins.get(join.id).length;
    const span = count * recoveryPortSpacing(join, count, layoutFeedback.compact);
    for (const id of finalJoin.blockers) {
      const card = nodesById.get(id);
      constraints.push({ from: card.col, to: join.col,
        minimum: (authoredNodeWidth(card) - authoredNodeWidth(join)) / 2 + span + HARD_ROUTE_RHYTHM.interior,
        contributors: [nodeWidthContributor(card), nodeWidthContributor(join)] });
    }
  }
  const extraTrack = rising?.entry ? HARD_ROUTE_RHYTHM.direct : 0;
  if (rising) {
    // Only a shaft runs beside the first main-path card. Its center
    // column needs clearance from the card even on a compact grid.
    const risingNode = nodesById.get(rising.from);
    const entry = nodesById.get(workflow.mainPath[0]);
    if (risingNode && entry && risingNode.col < entry.col) {
      constraints.push({ from: risingNode.col, to: entry.col,
        minimum: authoredNodeWidth(entry) / 2 + HARD_ROUTE_RHYTHM.direct + extraTrack,
        contributors: [nodeWidthContributor(entry)] });
    }
  }
  for (const { sources, branches } of sharedDrops?.values() ?? []) {
    const last = nodesById.get(sources.at(-1));
    // A rising branch and the drop around the next main-path step use
    // the same gutter. Leave room for the branch's centered caption.
    for (const id of branches) {
      const branch = nodesById.get(id);
      if (branch.col + 1 !== last.col) continue;
      const edge = workflow.edges.find(e => e.from === id && e.to === last.id);
      const gap = workflowLabelWidth(edge.label, edge) + 2 * (HARD_ROUTE_RHYTHM.interior + LANE_LABEL_GAP);
      constraints.push({ from: branch.col, to: last.col,
        minimum: authoredNodeWidth(branch) / 2 + gap + authoredNodeWidth(last) / 2,
        contributors: [`edge ${workflowEdgeName(edge)} return clearance`] });
    }
  }

  for (let col = 0; col < columnCount - 1; col += 1) {
    constraints.push({ from: col, to: col + 1, minimum: pitch });
  }
  if (craft) {
    const colHalf = new Map();
    for (const node of nodes) {
      if (Number.isInteger(node.col)) {
        colHalf.set(node.col, Math.max(colHalf.get(node.col) ?? 0, authoredNodeWidth(node) / 2));
      }
    }
    for (let col = 0; col < columnCount - 1; col += 1) {
      if (colHalf.has(col) && colHalf.has(col + 1)) {
        constraints.push({
          from: col,
          to: col + 1,
          minimum: colHalf.get(col) + 24 + colHalf.get(col + 1),
          contributors: [`rank ${col}→${col + 1} craft column separation`],
        });
      }
    }
  }
  for (const [key, minimum] of Object.entries(layoutFeedback.rankGapMinimums || {}).sort()) {
    const [from, to] = key.split(':').map(Number);
    constraints.push({
      from,
      to,
      minimum,
      contributors: layoutFeedback.rankGapContributors?.[key]
        || [`rank ${from}→${to} route clearance`],
    });
  }

  for (let leftIndex = 0; leftIndex < nodes.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < nodes.length; rightIndex += 1) {
      const leftNode = nodes[leftIndex];
      const rightNode = nodes[rightIndex];
      if (leftNode.lane !== rightNode.lane || leftNode.col === rightNode.col) continue;
      if (!verticalIntervalsOverlap(leftNode, rightNode, 8)) continue;
      const fromNode = leftNode.col < rightNode.col ? leftNode : rightNode;
      const toNode = fromNode === leftNode ? rightNode : leftNode;
      // Unpinned drafts reserve a route corridor; absolute assertions keep
      // their existing rank plan, including migration planning projections.
      constraints.push({
        from: fromNode.col,
        to: toNode.col,
        minimum: authoredNodeWidth(fromNode) / 2 + nodeClearance + authoredNodeWidth(toNode) / 2,
        contributors: [
          `rank ${fromNode.col}→${toNode.col} node width clearance`,
          nodeWidthContributor(fromNode),
          nodeWidthContributor(toNode),
        ],
      });
    }
  }

  for (const edge of asArray(workflow.edges)) {
    const fromNode = nodesById.get(edge.from);
    const toNode = nodesById.get(edge.to);
    if (!fromNode || !toNode || fromNode.col === toNode.col) continue;
    const inset = layoutFeedback.compact ? LANE_LABEL_GAP : INLINE_LABEL_INSET;
    // At zero pitch a new rank alone cannot keep a downward
    // continuation off the bottom ports of the returning branches.
    const returns = recoveryJoins?.get(edge.from);
    if (pack && returns && fromNode.col < toNode.col && fromNode.lane !== toNode.lane) {
      const spacing = recoveryPortSpacing(fromNode, returns.length, layoutFeedback.compact);
      constraints.push({ from: fromNode.col, to: toNode.col,
        minimum: (authoredNodeWidth(toNode) - authoredNodeWidth(fromNode)) / 2
          + returns.length * spacing + HARD_ROUTE_RHYTHM.endpoint,
        contributors: [`edge ${workflowEdgeName(edge)} return clearance`] });
    }
    // Nested returns need room for the innermost caption and turn
    // even when the join is in the immediately preceding lane.
    const recoveryReturn = recoveryJoins?.get(edge.to)?.includes(edge.from);
    const topTurn = topBypass?.turns.get(edge.to) === edge.from;
    const recoveryExit = sharedDrops?.has(edge.from) && fromNode.col < toNode.col;
    if (fromNode.lane !== toNode.lane && !recoveryReturn && !topTurn && !recoveryExit && !(layoutFeedback.cardProbe?.used
      && Math.abs(fromNode.col - toNode.col) === 1)) continue;
    if (edge.via || edge.channelX !== undefined || edge.channelY !== undefined
      || !['auto', 'straight'].includes(edge.route || 'auto')) continue;
    if ((Number(fromNode.yOffset) || 0) !== (Number(toNode.yOffset) || 0)) continue;
    const earlier = fromNode.col < toNode.col ? fromNode : toNode;
    const later = earlier === fromNode ? toNode : fromNode;
    // Wider cards can close the column gap for an arrival from another
    // lane. Leave a full turn on either side of the vertical segment.
    if (fromNode.lane !== toNode.lane) {
      // A shared recovery exits beside its incoming arrow. Its inset
      // departure already supplies the padding for a vertical caption.
      let gap = (recoveryReturn || recoveryExit) && edge.label
        ? Math.max(nodeClearance, workflowLabelWidth(edge.label, edge, true, craft) + (recoveryExit ? 0 : 2 * inset)) : nodeClearance;
      if (craft && edge.label && !edge.labelAt && later.col - earlier.col === 1) {
        gap = Math.max(gap, workflowLabelWidth(edge.label, edge, true, craft) + 30);
      }
      constraints.push({
        from: earlier.col, to: later.col,
        minimum: authoredNodeWidth(earlier) / 2 + gap + authoredNodeWidth(later) / 2,
        contributors: [nodeWidthContributor(earlier), nodeWidthContributor(later)],
      });
      continue;
    }
    // The measured mask includes the rounded pill's padding. Leave stems
    // beside it for the departure dot and the incoming chevron.
    const craftStems = Math.max(26, Math.ceil(9 * (edge.variant === 'emphasis' ? 2.15 : workflowEdgeStrokeWidth(edge))) + 12);
    const labeledDirectClearance = edge.label && !edge.labelAt
      ? Math.max(28, workflowLabelWidth(edge.label, edge, true, craft) + (craft ? craftStems : automatic ? 2 * inset : 8))
      : 28;
    const branch = forkRows?.get(edge.from);
    if (branch?.join === edge.to) {
      const side = nodesById.get(branch.side);
      // Split the shortcut span evenly. Each lower elbow needs a visible
      // stem between the side card and the vertical through the endpoint.
      const minimum = Math.max(authoredNodeWidth(side) / 2 + HARD_ROUTE_RHYTHM.direct,
        (authoredNodeWidth(earlier) / 2 + labeledDirectClearance + authoredNodeWidth(later) / 2) / 2);
      constraints.push({ from: earlier.col, to: side.col, minimum }, { from: side.col, to: later.col, minimum });
    }
    const directLabelExpansionCost = Math.max(0, labeledDirectClearance - 28);
    const canUseAutomaticLabelChannel = edge.label
      && !edge.labelAt
      && (edge.route || 'auto') === 'auto'
      && !edge.fromSide
      && !edge.toSide
      && edge.channelX === undefined
      && edge.channelY === undefined;
    // A shortcut already uses the arch over its intermediate steps.
    // Lifting the inner labels onto that arch would double back over it.
    const preferLabelChannel = canUseAutomaticLabelChannel
      && directLabelExpansionCost > channelDetourBudgetPx
      && !(layoutFeedback.compactLabels && tracks?.skips.get(earlier.lane)?.some(([lo, hi]) =>
        lo <= earlier.col && later.col <= hi && (lo < earlier.col || later.col < hi)));
    if (preferLabelChannel) channelLabelEdgeKeys.add(stableValueKey(edge));
    constraints.push({
      from: earlier.col,
      to: later.col,
      minimum: authoredNodeWidth(earlier) / 2 + 28 + authoredNodeWidth(later) / 2,
      contributors: [
        `rank ${earlier.col}→${later.col} direct clearance`,
        `rank ${earlier.col}→${later.col} node width clearance`,
        nodeWidthContributor(earlier),
        nodeWidthContributor(later),
      ],
    });
    if (!preferLabelChannel && labeledDirectClearance > 28) {
      const labelConstraintMinimum = authoredNodeWidth(earlier) / 2
        + labeledDirectClearance
        + authoredNodeWidth(later) / 2;
      feedbackConstraints.push({
        from: earlier.col,
        to: later.col,
        minimum: labelConstraintMinimum,
        contributors: [
          `rank ${earlier.col}→${later.col} direct clearance`,
          `edge ${workflowEdgeName(edge)} label mask`,
          nodeWidthContributor(earlier),
          nodeWidthContributor(later),
        ],
      });
    }
  }

  for (const phase of asArray(workflow.phases)) {
    if (!Number.isInteger(phase.fromCol) || !Number.isInteger(phase.toCol)
      || phase.fromCol < 0 || phase.fromCol > phase.toCol || phase.toCol >= columnCount) continue;
    const minimumWidth = textUnits(phase.label) * 5.6 + 8;
    if (phase.fromCol === phase.toCol) {
      if (phase.toCol < columnCount - 1) {
        constraints.push({
          from: phase.toCol,
          to: phase.toCol + 1,
          minimum: baselinePitch + Math.max(0, minimumWidth - 92),
          contributors: [`phase ${phase.id || phase.label} label span`],
        });
      }
      continue;
    }
    constraints.push({
      from: phase.fromCol,
      to: phase.toCol,
      minimum: Math.max(0, minimumWidth - 92),
      contributors: [`phase ${phase.id || phase.label} label span`],
    });
  }

  for (const group of asArray(workflow.groups)) {
    if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)
      || group.fromCol < 0 || group.fromCol > group.toCol || group.toCol >= columnCount) continue;
    const minimumWidth = textUnits(group.label) * 5.6 + 20;
    if (group.fromCol === group.toCol) {
      if (group.toCol < columnCount - 1) {
        constraints.push({
          from: group.toCol,
          to: group.toCol + 1,
          minimum: baselinePitch + Math.max(0, minimumWidth - GROUP_NATURAL_SPAN_PX),
          contributors: [`group ${group.id || group.label} label span`],
        });
      }
      continue;
    }
    constraints.push({
      from: group.fromCol,
      to: group.toCol,
      minimum: Math.max(0, minimumWidth - GROUP_NATURAL_SPAN_PX),
      contributors: [`group ${group.id || group.label} label span`],
    });
  }

  let activeConstraints = [...constraints];
  let colXs;
  let colProvenance;
  for (let iteration = 0; iteration < maxLayoutIterations; iteration += 1) {
    colXs = Array.from({ length: columnCount }, (_, col) => columnStart + col * pitch);
    colProvenance = Array.from({ length: columnCount }, () => new Set());
    const orderedConstraints = activeConstraints
      .filter(({ from, to, minimum }) => (
        Number.isInteger(from) && Number.isInteger(to)
        && from >= 0 && from < to && to < columnCount
        && Number.isFinite(minimum)
      ))
      .sort((a, b) => a.to - b.to || a.from - b.from || a.minimum - b.minimum);
    for (let to = 1; to < columnCount; to += 1) {
      for (const constraint of orderedConstraints) {
        if (constraint.to !== to) continue;
        const candidate = colXs[constraint.from] + constraint.minimum;
        const candidateProvenance = new Set([
          ...colProvenance[constraint.from],
          ...asArray(constraint.contributors),
        ]);
        if (candidate > colXs[to] + 0.0001) {
          colXs[to] = candidate;
          colProvenance[to] = candidateProvenance;
        } else if (Math.abs(candidate - colXs[to]) <= 0.0001
          && candidate > columnStart + to * pitch + 0.0001) {
          for (const contributor of candidateProvenance) colProvenance[to].add(contributor);
        }
      }
    }
    if (iteration > 0 || !feedbackConstraints.length) break;
    activeConstraints = [...activeConstraints, ...feedbackConstraints];
  }

  // Count the inset outline only where an exception card sets a side
  // of the lane. Interior outcomes do not consume any extra width.
  const dashedInsets = new Map(workflow.lanes.filter(lane => lane.variant === 'exception')
    .map(lane => [lane.id, workflowLaneInset(lane) - laneInset]));
  const sideExtent = node => authoredNodeWidth(node) / 2 + (semantic ? dashedInsets.get(node.lane) ?? 0 : 0);
  const firstRankNodes = nodes.filter(node => node.col === 0);
  const firstExtent = firstRankNodes.reduce((maximum, node) => Math.max(maximum, sideExtent(node)), 46);
  // Leave room for the horizontal label of an exit around the first column.
  let leftInset = laneInset;
  for (const edge of stackExits) {
    if (edge.label && nodesById.get(edge.from).col === 0 && nodesById.get(edge.to).col === 0) {
      leftInset = Math.max(leftInset, 8 + Math.ceil(workflowLabelWidth(edge.label, edge)));
    }
  }
  const leftShift = Math.max(0, LANE_LEFT_MARGIN + leftInset + firstExtent - colXs[0]);
  if (leftShift) {
    for (let col = 0; col < colXs.length; col += 1) colXs[col] += leftShift;
    for (const node of firstRankNodes) {
      if (Math.abs(sideExtent(node) - firstExtent) > 0.0001) continue;
      for (const provenance of colProvenance) provenance.add(nodeWidthContributor(node));
    }
  }

  const verticalCenter = (node) => (nodeOffsets ?? rowOffsets)?.get(node.id) ?? (Number(node.yOffset) || 0);
  // The top port of an inward same-column gap faces the other card, not the
  // lane title. Reserve heading clearance only for the remaining top ports.
  // A document with absolute geometry already keeps its historical plan, and
  // its authored points are placed against those column positions, so leave
  // the shift in place there instead of relocating its columns.
  const sameColumnInwardGap = (edge) => (
    !keepsAbsoluteGeometry
    && !layoutFeedback.keepLaneTitleShift
    && edgeIsSameColumnInwardGap(edge, nodesById, verticalCenter)
  );
  const unpinnedTopEndpointIds = new Set();
  for (const edge of asArray(workflow.edges)) {
    const preservesHorizontalPins = Array.isArray(edge.via) || edge.channelX !== undefined;
    if (preservesHorizontalPins || sameColumnInwardGap(edge)) continue;
    if (edge.fromSide === 'top') unpinnedTopEndpointIds.add(edge.from);
    if (edge.toSide === 'top') unpinnedTopEndpointIds.add(edge.to);
  }
  let laneHeaderShift = 0;
  // The outer return and an entry need separate tracks beyond the lane title.
  if (layoutFeedback.returnFan?.source.col === 0) {
    laneHeaderShift = HARD_ROUTE_RHYTHM.interior + HARD_ROUTE_RHYTHM.endpoint;
  }
  const laneHeaderShiftContributors = new Set();
  function clearLaneHeader(lanePosition, routeX, gap) {
    const lane = workflow.lanes[lanePosition];
    if (!lane) return;
    const title = laneTitles.get(lane.id);
    // Preserve the original rank clearance for unconfigured studio headings.
    const width = keepsAbsoluteGeometry || (craft && lane.labelMaxWidth === undefined)
      ? textUnits(title.text) * LANE_TITLE.advance : title.width;
    const laneHeaderRight = LANE_LEFT_MARGIN + LANE_TITLE.inset + width;
    const requiredShift = laneHeaderRight + gap - routeX;
    if (requiredShift > laneHeaderShift + 0.0001) {
      laneHeaderShift = requiredShift;
      laneHeaderShiftContributors.clear();
      laneHeaderShiftContributors.add(`lane ${lane.id} label width`);
    } else if (requiredShift > 0 && Math.abs(requiredShift - laneHeaderShift) <= 0.0001) {
      laneHeaderShiftContributors.add(`lane ${lane.id} label width`);
    }
  }
  for (const nodeId of unpinnedTopEndpointIds) {
    const node = nodesById.get(nodeId);
    if (!node || !Number.isInteger(node.col) || node.col < 0 || node.col >= columnCount) continue;
    clearLaneHeader(laneOrder.get(node.lane), colXs[node.col], 2);
  }
  // A retry into the first column or a drop past another card in it
  // can turn beside the left face. Keep that shaft clear of headings.
  if (automatic && layoutFeedback.cardGrid && !keepsAbsoluteGeometry) {
    const routeX = colXs[0] - firstExtent - HARD_ROUTE_RHYTHM.interior;
    for (const edge of workflow.edges) {
      const from = nodesById.get(edge.from), to = nodesById.get(edge.to);
      if (!from || to?.col !== 0) continue;
      const a = laneOrder.get(from.lane), b = laneOrder.get(to.lane);
      const blocked = from.col === 0 && b > a + 1 && firstRankNodes.some(node => {
        const row = laneOrder.get(node.lane);
        return a < row && row < b;
      });
      const retry = edge.role === 'return' && a > b;
      if (!blocked && !retry) continue;
      for (let i = Math.min(a, b) + 1; i <= Math.max(a, b); i++) {
        clearLaneHeader(i, routeX, HARD_ROUTE_RHYTHM.endpoint);
      }
    }
  }
  if (layoutFeedback.returnFan?.side === 'left') {
    const { far } = layoutFeedback.returnFan;
    const first = laneOrder.get(far.lane);
    const column = nodes.filter(node => node.col === far.col && laneOrder.get(node.lane) >= first);
    const routeX = colXs[far.col] - Math.max(...column.map(node => authoredNodeWidth(node) / 2))
      - HARD_ROUTE_RHYTHM.interior;
    for (let i = first + 1; i < workflow.lanes.length; i += 1) {
      clearLaneHeader(i, routeX, HARD_ROUTE_RHYTHM.endpoint);
    }
    laneHeaderShift = Math.ceil(laneHeaderShift);
  }
  for (const id of layoutFeedback.joinProbe?.returns?.keys() ?? []) {
    const node = nodesById.get(id);
    clearLaneHeader(laneOrder.get(node.lane), colXs[node.col], HARD_ROUTE_RHYTHM.endpoint);
  }
  for (const [id, { sources, local }] of sharedDrops ?? []) {
    if (!local) continue;
    const source = nodesById.get(sources[0]);
    clearLaneHeader(laneOrder.get(nodesById.get(id).lane), colXs[source.col], HARD_ROUTE_RHYTHM.endpoint);
  }
  if (rising) {
    const branch = nodesById.get(rising.from);
    for (let i = 0; i <= laneOrder.get(branch.lane); i++) {
      clearLaneHeader(i, colXs[branch.col], HARD_ROUTE_RHYTHM.interior);
    }
  }
  for (const lane of layoutFeedback.entryLanes ?? []) {
    clearLaneHeader(lane, colXs[0], HARD_ROUTE_RHYTHM.endpoint);
  }
  if (pack || (automatic && (layoutFeedback.alignHandoffs || finalJoin || branchTracks))) {
    // Collapsing unused inter-rank space can put an entire handoff on
    // the first column. Its vertical shaft must pass the lower heading.
    for (const edge of workflow.edges) {
      const from = nodesById.get(edge.from), to = nodesById.get(edge.to);
      if (!from || !to || from.lane === to.lane || colXs[from.col] !== colXs[to.col]) continue;
      const lower = Math.max(laneOrder.get(from.lane), laneOrder.get(to.lane));
      clearLaneHeader(lower, colXs[from.col], HARD_ROUTE_RHYTHM.endpoint);
    }
  }
  if (layoutFeedback.entryLanes) laneHeaderShift = Math.ceil(laneHeaderShift);
  if (laneHeaderShift > 0) {
    for (let col = 0; col < colXs.length; col += 1) colXs[col] += laneHeaderShift;
    for (const provenance of colProvenance) {
      for (const contributor of laneHeaderShiftContributors) provenance.add(contributor);
    }
  }

  let measuredContentLeftShift = asArray(workflow.edges).reduce((maximum, edge) => {
    if (!channelLabelEdgeKeys.has(stableValueKey(edge))) return maximum;
    const fromNode = nodesById.get(edge.from);
    const toNode = nodesById.get(edge.to);
    if (!fromNode || !toNode) return maximum;
    const labelCenter = (colXs[fromNode.col] + colXs[toNode.col]) / 2;
    const labelLeft = labelCenter - workflowLabelWidth(edge.label, edge) / 2;
    return Math.max(maximum, 16 - labelLeft);
  }, 0);
  for (const phase of asArray(workflow.phases)) {
    if (!Number.isInteger(phase.fromCol) || !Number.isInteger(phase.toCol)) continue;
    const width = Math.max(
      colXs[phase.toCol] - colXs[phase.fromCol] + 92,
      textUnits(phase.label) * 5.6 + 8,
    );
    const left = phase.fromCol === phase.toCol
      ? colXs[phase.fromCol] - 46
      : (colXs[phase.fromCol] + colXs[phase.toCol] - width) / 2;
    measuredContentLeftShift = Math.max(measuredContentLeftShift, 16 - left);
  }
  for (const group of asArray(workflow.groups)) {
    if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)) continue;
    const bounds = readableGroupBounds(workflow, group, colXs);
    measuredContentLeftShift = Math.max(measuredContentLeftShift, LANE_LEFT_MARGIN + 4 - bounds.x);
  }
  if (measuredContentLeftShift > 0) {
    for (let col = 0; col < colXs.length; col += 1) colXs[col] += measuredContentLeftShift;
  }

  const foldedPhase = pack && foldTerminalPhase(workflow, colXs, nodeClearance);
  let compactHalfWidth = firstExtent;
  let rightmost = colXs.at(-1) + 50;
  let rightmostContributors = new Set(colProvenance.at(-1));
  for (const node of nodes) {
    if (!Number.isInteger(node.col) || node.col < 0 || node.col >= columnCount) continue;
    const nodeRight = colXs[node.col] + sideExtent(node);
    const nodeContributors = new Set([
      ...colProvenance[node.col],
      nodeWidthContributor(node),
    ]);
    if (nodeRight > rightmost + 0.0001) {
      rightmost = nodeRight;
      rightmostContributors = nodeContributors;
    } else if (Math.abs(nodeRight - rightmost) <= 0.0001) {
      for (const contributor of nodeContributors) rightmostContributors.add(contributor);
    }
  }
  for (const group of asArray(workflow.groups)) {
    if (!Number.isInteger(group.fromCol) || !Number.isInteger(group.toCol)) continue;
    const bounds = readableGroupBounds(workflow, group, colXs);
    const groupRight = bounds.x + bounds.width;
    if (canPackFirstColumn) {
      compactHalfWidth = Math.max(compactHalfWidth, colXs[0] - bounds.x, groupRight - colXs[0]);
    }
    const groupContributors = new Set([
      ...colProvenance[group.fromCol],
      ...colProvenance[group.toCol],
      `group ${group.id || group.label} label span`,
      ...nodes
        .filter((node) => node.lane === group.lane
          && node.col >= group.fromCol && node.col <= group.toCol)
        .map(nodeWidthContributor),
    ]);
    if (groupRight > rightmost + 0.0001) {
      rightmost = groupRight;
      rightmostContributors = groupContributors;
    } else if (Math.abs(groupRight - rightmost) <= 0.0001) {
      for (const contributor of groupContributors) rightmostContributors.add(contributor);
    }
  }
  const widestLaneLabel = asArray(workflow.lanes).reduce((widest, lane, index) => {
    const title = laneTitles.get(lane.id);
    const labelWidth = lane.labelMaxWidth === undefined
      ? textUnits(`${String(index + 1).padStart(2, '0')} / ${lane.label}`) * LANE_TITLE.advance
      : title.width;
    const width = labelWidth + 30;
    return width > widest.width ? { width, lane } : widest;
  }, { width: 0, lane: null });
  const laneLabelWidth = widestLaneLabel.width;
  const rightInset = tracks?.right ? 2 * HARD_ROUTE_RHYTHM.interior
    : laneInset + (tracks?.drop ? HARD_ROUTE_RHYTHM.interior : 0);
  const rightmostLaneWidth = Math.ceil(rightmost - LANE_LEFT_MARGIN + rightInset);
  if (canPackFirstColumn) {
    for (const edge of workflow.edges) {
      if (edge.label) compactHalfWidth = Math.max(compactHalfWidth, workflowLabelWidth(edge.label, edge) / 2);
    }
  }
  // Allow room on both sides for an automatic route around a short stack gap.
  const stackLaneWidth = Math.ceil(2 * (compactHalfWidth + 2 * HARD_ROUTE_RHYTHM.interior));
  const compactLaneWidth = canPackFirstColumn
    ? Math.max(stackLaneWidth, Math.ceil(laneLabelWidth))
    : null;
  const laneW = Math.max(MINIMUM_READABLE_LANE_WIDTH_PX, rightmostLaneWidth, Math.ceil(laneLabelWidth));
  if (laneW > MINIMUM_READABLE_LANE_WIDTH_PX) {
    if (rightmostLaneWidth === laneW) {
      for (const contributor of rightmostContributors) widthContributors.add(contributor);
    }
    if (Math.ceil(laneLabelWidth) === laneW && widestLaneLabel.lane) {
      widthContributors.add(`lane ${widestLaneLabel.lane.id || widestLaneLabel.lane.label} label width`);
    }
  }
  const verticalExtent = (laneId) => {
    let maximum = 0;
    const contributors = new Set();
    for (const node of nodes) {
      if (laneId !== undefined && node.lane !== laneId) continue;
      const yOffset = verticalCenter(node);
      const nodeH = authoredNodeHeight(node, craft);
      const extent = nodeH / 2 + Math.abs(yOffset);
      const contributor = `node ${node.id} height ${nodeH}px${yOffset ? ` with yOffset ${yOffset}px` : ''}`;
      if (extent > maximum + 0.0001) {
        maximum = extent;
        contributors.clear();
        contributors.add(contributor);
      } else if (Math.abs(extent - maximum) <= 0.0001) {
        contributors.add(contributor);
      }
    }
    return { maximum, contributors };
  };
  const sharedVerticalExtent = verticalExtent();
  // A five-lane grid with dedicated recovery columns has the same
  // vertical pressure as a taller stack. Keep a full endpoint on each
  // side and budget the actual arches and return tracks separately.
  const denseLaneCount = tracks && layoutFeedback.joinProbe?.drops?.size ? 5 : 6;
  const dense = automatic && workflow.lanes.length >= denseLaneCount && !workflow.groups?.length
    && !workflow.phases?.length && !keepsAbsoluteGeometry;
  const compactLanes = automatic && layoutFeedback.compact && workflow.lanes.length >= 5 && !workflow.groups?.length;
  const craftCompact = craft && workflow.lanes.length >= 5;
  const laneTitleH = craft ? (craftCompact ? 28 : 30) : (dense ? 22 : compactLanes ? 24 : semantic ? 28 : 30);
  const lanePadding = craft ? (craftCompact ? 14 : 18) : (dense ? 2 * HARD_ROUTE_RHYTHM.endpoint : semantic ? 2 * HARD_ROUTE_RHYTHM.interior : 8);
  const heightFor = extent => laneTitleH + Math.max(craft ? 76 : (dense ? 68 : 74), Math.ceil(extent.maximum * 2 + lanePadding));
  const laneH = heightFor(sharedVerticalExtent);
  const independentLaneMeasurement = craft || semantic || Boolean(nodeOffsets || rowOffsets) || usesIndependentLaneMeasurement(workflow);
  const laneBaseHeights = asArray(workflow.lanes).map((lane) => {
    if (!independentLaneMeasurement) return laneH;
    const ownVerticalExtent = verticalExtent(lane.id);
    const height = heightFor(ownVerticalExtent);
    if (height > BASE_READABLE_LANE_HEIGHT_PX) {
      for (const contributor of ownVerticalExtent.contributors) heightContributors.add(contributor);
    }
    return height;
  });
  if (!independentLaneMeasurement && laneH > BASE_READABLE_LANE_HEIGHT_PX) {
    for (const contributor of sharedVerticalExtent.contributors) heightContributors.add(contributor);
  }
  const groupsByLane = new Map();
  for (const group of asArray(workflow.groups)) {
    groupsByLane.set(group.lane, [...(groupsByLane.get(group.lane) || []), group]);
  }
  // The shorter skip gets the inner track and first choice of port
  // when a retry leaves from the same card.
  const topTracks = topBypass ? [
    workflow.edges.find(e => e.from === topBypass.entry && e.to === topBypass.side),
    workflow.edges.find(e => e.from === topBypass.from && e.to === topBypass.to),
  ] : [];
  const topPitch = topBypass ? trackPitch(topTracks) : extraTrack;
  // The nearest recovery can turn directly up. Keep a labeled track
  // inside the exception outline for each of the remaining returns.
  const returnPitch = trackPitch(recoveryJoins || bottomBypass ? workflow.edges.filter(e =>
    recoveryJoins?.get(e.to)?.includes(e.from) || (bottomBypass?.from === e.from && bottomBypass.to === e.to)) : []);
  const nestedTracks = Math.max(0, ...Array.from(recoveryJoins ?? [], ([join, exits]) =>
    join === bottomBypass?.outerJoin ? exits.length : exits.length - 1));
  const returnSpace = (nestedTracks + (bottomBypass ? 1 : 0)) * returnPitch;
  const groupLaneReserves = asArray(workflow.lanes).map((lane, laneIndex) => {
    const baseContentH = laneBaseHeights[laneIndex] - laneTitleH;
    let header = laneIndex === 0 ? topPitch : 0;
    if (dense && tracks?.skips.has(lane.id)) header += HARD_ROUTE_RHYTHM.interior;
    let footer = 0;
    for (const group of groupsByLane.get(lane.id) || []) {
      const bounds = readableGroupBounds(workflow, group, colXs);
      const labelLeft = bounds.x + 10;
      const labelRight = labelLeft + textUnits(group.label) * 5.6;
      for (const node of nodes) {
        if (node.lane !== group.lane
          || !Number.isInteger(node.col)
          || node.col < group.fromCol
          || node.col > group.toCol
          || node.col < 0
          || node.col >= colXs.length) continue;
        const halfWidth = authoredNodeWidth(node) / 2;
        const nodeLeft = colXs[node.col] - halfWidth;
        const nodeRight = colXs[node.col] + halfWidth;
        const overlapsLabel = nodeRight > labelLeft && nodeLeft < labelRight;
        const topOffset = (baseContentH - authoredNodeHeight(node)) / 2
          + verticalCenter(node);
        const minimumTopOffset = overlapsLabel ? 11 : 9;
        header = Math.max(header, Math.ceil(minimumTopOffset - topOffset));
        const bottomMargin = baseContentH - GROUP_FRAME_BOTTOM_INSET
          - topOffset - authoredNodeHeight(node);
        footer = Math.max(footer, Math.ceil(1 - bottomMargin));
      }
    }
    // The heading already clears the top inset of a dashed frame.
    // Reserve its bottom inset outside the centered card area.
    const inset = semantic ? workflowLaneInset(lane) - HARD_ROUTE_RHYTHM.interior : 0;
    const bypass = tracks?.bottom.has(lane.id) ? returnPitch : 0;
    const returns = lane === workflow.lanes.at(-1) && returnSpace
      ? returnSpace + (dense ? HARD_ROUTE_RHYTHM.endpoint : 0) : 0;
    return { header: Math.max(0, header), footer: Math.max(inset + Math.max(bypass, returns), footer) };
  });
  const groupHeaderHeights = groupLaneReserves.map(({ header }) => header);
  const groupFooterHeights = groupLaneReserves.map(({ footer }) => footer);
  const laneHeights = groupLaneReserves.map(({ header, footer }, index) => laneBaseHeights[index] + header + footer);
  for (const [id, { extraHeight }] of laneTitles) {
    if (extraHeight) heightContributors.add(`lane ${id} wrapped title ${extraHeight}px`);
  }
  const laneGap = Math.max(
    craft ? (craftCompact ? 34 : 36) : (automatic ? EDGE_LABEL_HEIGHT + (compactLanes ? 1 : 2) * LANE_LABEL_GAP : 20),
    Math.ceil(layoutFeedback.laneGapMin || 0),
  );
  for (const [index, reserve] of groupHeaderHeights.entries()) {
    if (!reserve) continue;
    const lane = asArray(workflow.lanes)[index];
    heightContributors.add(`lane ${lane.id || lane.label} group label clearance ${reserve}px`);
  }
  for (const [index, reserve] of groupFooterHeights.entries()) {
    if (!reserve) continue;
    const lane = asArray(workflow.lanes)[index];
    heightContributors.add(`lane ${lane.id || lane.label} group frame containment ${reserve}px`);
  }
  if (laneGap > 20) {
    for (const contributor of asArray(layoutFeedback.laneGapContributors)) {
      heightContributors.add(contributor);
    }
  }
  const laneX = layoutFeedback.balanceMargins && !keepsAbsoluteGeometry ? LANE_RIGHT_MARGIN : LANE_LEFT_MARGIN;
  if (laneX !== LANE_LEFT_MARGIN) colXs = colXs.map(x => x - SPARE_LANE_MARGIN);
  const requiredWidth = laneX + laneW + LANE_RIGHT_MARGIN
    + (foldedPhase ? OUTER_TRACK_INSET + HARD_ROUTE_RHYTHM.interior : 0);

  const layout = {
    contract: 'readable-v2',
    craft,
    foldedPhase,
    automaticSpacing: automatic,
    laneX,
    laneY: craft
      ? (workflow.phases?.length ? 48 : (craftCompact ? 14 : 16))
      : (dense ? LANE_RIGHT_MARGIN : automatic && !workflow.phases?.length ? 24 : 52),
    laneW,
    laneH,
    laneHeights,
    laneGap,
    laneTitleH,
    laneTitles,
    groupHeaderHeights,
    groupFooterHeights,
    insetBottomTracks: Boolean(automatic && tracks && !layoutFeedback.grid && !layoutFeedback.wrap
      && !layoutFeedback.channels && !workflow.meta?.viewBox && !workflow.groups?.length),
    returnPitch,
    topTracks,
    topPitch,
    nodeOffsets,
    rowOffsets,
    stackExits,
    returnGap: layoutFeedback.returnFan ? HARD_ROUTE_RHYTHM.direct : 0,
    compactLaneWidth,
    laneLabelWidth,
    colXs,
    nodeW: 92,
    nodeH: 52,
    defaultViewBoxWidth: requiredWidth,
    channelLabelEdgeKeys,
    widthContributors: [...widthContributors].sort(stableCompare),
    heightContributors: [...heightContributors].sort(stableCompare),
  };
  if (layoutFeedback.foldAtHandoffs && !keepsAbsoluteGeometry && !nodeOffsets && !rowOffsets) {
    foldLaneRuns(workflow, layout, laneOrder, nodesById, sideExtent, rightInset);
  }
  if (branchTracks) {
    // Keep the planned vertical handoffs aligned when stepping ranks.
    // Stagger only the lower worker so its input clears the upper card.
    const offsets = layout.spineOffsets ??= new Map();
    for (const [id, { below }] of branchTracks) {
      if (below) offsets.set(below, (offsets.get(id) ?? 0) + authoredNodeWidth(nodesById.get(id)) / 2
        + HARD_ROUTE_RHYTHM.interior);
    }
  }
  return layout;
}

export function recoveryPortSpacing(node, count, compact) {
  return compact ? HARD_ROUTE_RHYTHM.interior
    : Math.min(HARD_ROUTE_RHYTHM.interior + HARD_ROUTE_RHYTHM.endpoint, node.width / (count + 1));
}

export function workflowEdgeName(edge) {
  return edge.id || `${edge.from}->${edge.to}`;
}

function stableText(value) {
  return value == null ? '' : String(value);
}

export function stableCompare(left, right) {
  const a = stableText(left);
  const b = stableText(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

export function stableValueKey(value) {
  if (Array.isArray(value)) return `[${value.map(stableValueKey).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort(stableCompare).map((key) => `${JSON.stringify(key)}:${stableValueKey(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function compareWorkflowEdges(left, right) {
  return stableCompare(left.id, right.id)
    || stableCompare(left.from, right.from)
    || stableCompare(left.to, right.to)
    || stableCompare(left.label, right.label)
    || stableCompare(left.route, right.route)
    || stableCompare(stableValueKey(left), stableValueKey(right));
}

export function canonicalWorkflowGroups(workflow) {
  const laneOrder = new Map(asArray(workflow.lanes).map((lane, index) => [lane.id, index]));
  return [...asArray(workflow.groups)].sort((left, right) => (
    (laneOrder.get(left.lane) ?? Number.MAX_SAFE_INTEGER) - (laneOrder.get(right.lane) ?? Number.MAX_SAFE_INTEGER)
    || left.fromCol - right.fromCol || left.toCol - right.toCol
    || stableCompare(left.id, right.id)
  ));
}

export function effectiveCaption({ label, condition }) {
  return condition ? [label, condition].filter(Boolean).join(' · ') : label;
}

export function withWorkflowCaptions(workflow) {
  if (workflow.layout?.mode === 'auto' || !asArray(workflow.edges).some(edge => edge.condition)) return workflow;
  const edges = workflow.edges.map(edge => {
    if (!edge.condition) return edge;
    // Repair probes may recompile this copy. Consume the condition once.
    const { condition, ...copy } = edge;
    copy.label = effectiveCaption(edge);
    return copy;
  });
  return { ...workflow, edges };
}

export function canonicalReadableWorkflow(workflow, widthOverrides) {
  if (workflow.schema_version !== 2) return withWorkflowCaptions(workflow);
  const captioned = withWorkflowCaptions(workflow);
  const edges = [...asArray(captioned.edges)].sort(compareWorkflowEdges);
  const craft = usesWorkflowCraft(workflow);
  if (craft && !widthOverrides?.size) {
    assignCraftNodeWidths(workflow);
  } else {
    for (const node of asArray(workflow.nodes)) {
      const width = !preservesWorkflowAbsoluteGeometry(workflow)
        && !Number.isFinite(node.width)
        && Math.max(automaticNodeWidth(node) || 0, widthOverrides?.get(node.id) || 0);
      if (width) automaticNodeWidths.set(node, width);
      else automaticNodeWidths.delete(node);
    }
  }
  const laneOrder = new Map(asArray(workflow.lanes).map((lane, index) => [lane.id, index]));
  const nodes = [...asArray(workflow.nodes)].sort((left, right) => (
    (laneOrder.get(left.lane) ?? Number.MAX_SAFE_INTEGER) - (laneOrder.get(right.lane) ?? Number.MAX_SAFE_INTEGER)
    || left.col - right.col
    || stableCompare(left.id, right.id)
  ));
  const phases = workflow.phases === undefined ? undefined : [...asArray(workflow.phases)].sort((left, right) => (
    left.fromCol - right.fromCol || left.toCol - right.toCol
    || stableCompare(left.id, right.id)
  ));
  const groups = workflow.groups === undefined ? undefined : canonicalWorkflowGroups(workflow);
  return {
    ...workflow,
    nodes,
    edges,
    ...(phases ? { phases } : {}),
    ...(groups ? { groups } : {}),
  };
}

// Legend footprint and canvas width: one phase of the workflow compile, lifted
// out of compileWorkflowInternal so the caller reads as a sequence of steps.
export const laneFrame = (workflow, lane) => ({
  ...lane,
  members: asArray(workflow.nodes).filter((node) => node.lane === lane.id).map((node) => node.id),
});
export const groupFrame = (workflow, group) => ({
  ...group,
  members: asArray(workflow.nodes)
    .filter((node) => node.lane === group.lane && node.col >= group.fromCol && node.col <= group.toCol)
    .map((node) => node.id),
});

export const resolvedNodeGroup = (workflow, node) => asArray(workflow.groups).find((group) => (
  group.lane === node.lane && node.col >= group.fromCol && node.col <= group.toCol
));

export function workflowChangeReview(workflow) {
  return changeReviewFor({
    nodes: asArray(workflow.nodes),
    edges: asArray(workflow.edges),
    frames: [
      ...asArray(workflow.lanes).map((lane) => laneFrame(workflow, lane)),
      ...asArray(workflow.groups).map((group) => groupFrame(workflow, group)),
    ],
  });
}

export function resolveWorkflowLegendFootprint(workflow, layout, changeReview) {
  const LEGEND_CATALOG = [
    'frontend',
    'backend',
    'security',
    'messagebus',
    'database',
    'cloud',
    'external',
  ].map((kind) => ({ kind, label: i18nText(workflow.meta.locale, `legend.workflow.${kind}`) }));
  const workflowLegendEntries = [
    ...reviewLegendEntries(changeReview, resolveVisualLegend(workflow.meta?.legend, LEGEND_CATALOG, asArray(workflow.nodes), { visualKindOf: nodeVisualKind }), workflow.meta?.legend, LEGEND_CATALOG.map((entry) => entry.kind)),
    ...changeLegendEntries(changeReview, workflow.meta?.legend, workflow.meta.locale),
  ];
  const legendFootprintOptions = layout.craft
    ? { fontSize: 9.5, itemGap: 14, inlineTitleWidth: 62 }
    : { fontSize: 7, itemGap: 7 };
  const oneRowLegendFootprint = legendFootprint(workflowLegendEntries, {
    ...legendFootprintOptions,
    width: Number.MAX_SAFE_INTEGER,
  });
  const naturalCanvasWidth = workflow.schema_version === 2
    ? Math.max(layout.defaultViewBoxWidth, oneRowLegendFootprint.minWidth + 40)
    : layout.defaultViewBoxWidth;
  if (Number.isFinite(layout.compactLaneWidth)) {
    const compactLaneWidth = Math.max(layout.compactLaneWidth, oneRowLegendFootprint.minWidth);
    const compactCanvasWidth = layout.laneX + compactLaneWidth + 16;
    // A long legend entry can widen the lane. Center the stack in the final
    // width only if centering needs less room than the established layout.
    if (compactCanvasWidth < naturalCanvasWidth) {
      layout.laneW = compactLaneWidth;
      const shift = layout.laneX + layout.laneW / 2 - layout.colXs[0];
      layout.colXs = layout.colXs.map(x => x + shift);
      layout.defaultViewBoxWidth = compactCanvasWidth;
      layout.compactFirstColumn = true;
    }
  }
  const minimumCanvasWidth = layout.compactFirstColumn ? layout.defaultViewBoxWidth : naturalCanvasWidth;
  const legendPackingWidth = Math.max(
    1,
    layout.compactFirstColumn || layout.craft ? layout.laneW : (workflow.schema_version === 2
      ? minimumCanvasWidth
      : (workflow.meta?.viewBox?.[0] ?? minimumCanvasWidth)) - 40,
  );
  const packedLegendFootprint = legendFootprint(workflowLegendEntries, {
    ...legendFootprintOptions,
    width: legendPackingWidth,
  });
  const legendExtraHeight = workflow.schema_version === 2
    ? packedLegendFootprint.extraHeight
    : 0;
  return {
    workflowLegendEntries,
    legendPackingWidth,
    legendExtraHeight,
    minimumCanvasWidth,
  };
}

// Lane geometry: the canvas height, the lane lookups and the small position
// helpers every later phase reads. Lifted out of compileWorkflowInternal so the
// body reads as phases instead of one script.
export function createWorkflowLaneGeometry(workflow, layout, legendExtraHeight, minimumCanvasWidth) {
  const lanes = asArray(workflow.lanes);
  const laneIndex = new Map(lanes.map((lane, index) => [lane.id, index]));
  const laneLabels = new Map(lanes.map(lane => [lane.id, lane.label]));
  const laneTitles = layout.laneTitles ?? measureLaneTitles(workflow, Boolean(layout.craft));
  // Columns share a top edge, so their cards must clear the tallest title together.
  const columnTitleExtra = layout.columnFrames
    ? Math.max(0, ...Array.from(laneTitles.values(), ({ extraHeight }) => extraHeight)) : null;
  const gaps = Array.from({ length: laneIndex.size - 1 }, () => layout.laneGap);
  if ((layout.automaticSpacing || layout.craft) && !layout.columnFrames && !layout.channels) {
    // Only the crossed gutter needs to grow for a multi-line condition.
    const lanes = new Map(workflow.nodes.map(node => [node.id, laneIndex.get(node.lane)]));
    for (const edge of workflow.edges) {
      const from = lanes.get(edge.from), to = lanes.get(edge.to);
      if (!edge.label || Math.abs(from - to) !== 1) continue;
      const index = Math.min(from, to);
      const pill = workflowEdgeCaptionBox(edge, [0, 0], { craft: Boolean(layout.craft) });
      gaps[index] = Math.max(gaps[index], pill.height + (layout.craft ? 12 : 2 * LANE_LABEL_GAP));
    }
  }
  const tops = [layout.laneY];
  for (const [index, gap] of gaps.entries()) tops.push(tops[index] + laneHeight(index) + gap);
  // The automatic legend baseline sits 44px below the last lane. Match
  // the top margin below it and let the measured bounds expand as needed.
  const autoHeight = lastLaneBottom() + (layout.craft ? 60 : layout.automaticSpacing ? 68 : AUTO_HEIGHT_ALLOWANCE_PX) + legendExtraHeight;
  const initialViewBox = workflow.meta?.viewBox || [minimumCanvasWidth, autoHeight];

  function nodeContext(node) {
    const group = resolvedNodeGroup(workflow, node);
    const phase = asArray(workflow.phases).find((candidate) => (
      node.col >= candidate.fromCol && node.col <= candidate.toCol
    ));
    return [laneLabels.get(node.lane), group?.label, phase?.label].filter(Boolean).join(' › ')
      || i18nText(workflow.meta.locale, 'node.context.workflow');
  }

  function laneHeight(idOrIndex) {
    const index = typeof idOrIndex === 'number' ? idOrIndex : laneIndex.get(idOrIndex);
    // Folded and rescued layouts can replace the base heights before this step.
    return (layout.laneHeights?.[index] ?? layout.laneH) + titleExtraHeight(lanes[index]?.id);
  }

  function laneTitle(id) {
    return laneTitles.get(id);
  }

  function titleExtraHeight(id) {
    return columnTitleExtra ?? laneTitle(id)?.extraHeight ?? 0;
  }

  function laneTitleHeight(id) {
    return layout.laneTitleH + titleExtraHeight(id);
  }

  function laneGroupHeaderH(idOrIndex) {
    const index = typeof idOrIndex === 'number' ? idOrIndex : laneIndex.get(idOrIndex);
    return layout.groupHeaderHeights?.[index] ?? 0;
  }

  function laneGroupFooterH(idOrIndex) {
    const index = typeof idOrIndex === 'number' ? idOrIndex : laneIndex.get(idOrIndex);
    return layout.groupFooterHeights?.[index] ?? 0;
  }

  function laneTop(id) {
    return layout.columnFrames ? layout.laneY : tops[laneIndex.get(id)];
  }

  function lastLaneBottom() {
    if (layout.columnFrames) return layout.laneY + laneHeight(0);
    return tops.at(-1) + laneHeight(tops.length - 1);
  }

  // Keep the original space for pinned tracks above an automatic legend.
  // Its checked heading starts 14px above the baseline (previously 10px).
  const legendGap = layout.craft ? 44
    : (workflow.schema_version === 2 && !workflow.meta?.viewBox && hasAbsoluteWorkflowPins(workflow)
      ? 48 : 44);
  function legendY() {
    return lastLaneBottom() + legendGap + legendExtraHeight + (layout.returnGap ?? 0);
  }

  return {
    autoHeight,
    initialViewBox,
    laneIndex,
    nodeContext,
    laneHeight,
    laneTitle,
    laneTitleHeight,
    laneGroupHeaderH,
    laneGroupFooterH,
    laneTop,
    lastLaneBottom,
    legendY,
  };
}

// Node measurement: the measured node map and the text-fit sizes every later
// phase reads. Kept together so the compiler body reads as phases.
export function measureWorkflowNodes(workflow, layout, laneGeometry) {
  const { laneHeight, laneTitleHeight, laneGroupHeaderH, laneGroupFooterH, laneTop } = laneGeometry;
  function measureNode(node) {
    const width = node.width || (workflow.schema_version === 2 && automaticNodeWidths.get(node)) || layout.nodeW;
    const height = authoredNodeHeight(node, Boolean(layout.craft));
    const center = layout.gridCenters?.get(node.id);
    const cx = center?.[0] ?? (layout.colXs[node.col] + (layout.spineOffsets?.get(node.id) ?? 0));
    const groupHeaderH = laneGroupHeaderH(node.lane);
    const titleHeight = laneTitleHeight(node.lane);
    const contentH = laneHeight(node.lane) - titleHeight - groupHeaderH - laneGroupFooterH(node.lane);
    const y = center
      ? laneTop(node.lane) + center[1] + (titleHeight - layout.laneTitleH) - height / 2
      : laneTop(node.lane) + titleHeight + groupHeaderH
        + (contentH - height) / 2 + ((layout.nodeOffsets ?? layout.rowOffsets)?.get(node.id) ?? node.yOffset ?? 0);
    const measured = {
      ...node,
      width,
      height,
      x: cx - width / 2,
      y,
      cx,
      cy: y + height / 2
    };
    if (layout.craft) measured[semanticRows] = workflowCraftCardRows(measured);
    return measured;
  }

  const nodes = new Map(asArray(workflow.nodes).map((node) => [node.id, measureNode(node)]));

  return { nodeTextFit: layout.craft ? WORKFLOW_CRAFT_FONTS : nodeTextFit, nodes };
}

export function workflowTextLines(node, key) {
  return node[semanticRows]?.rows[key]?.parts ?? [key === 'title' ? node.label : node[key]];
}

export function measureWorkflowNodeText(node, nodeTextFit) {
  const problems = [];
  const secondaryProblems = [];
  const overflows = [];
  const cached = node[semanticRows];
  const rows = cached?.rows;
  if (cached?.craft) {
    let ordinaryRequiredWidthPx = node.width;
    const brandRail = measureBrandTopRailProblem(node, node.width, nodeTextFit.labelMinimum);
    if (brandRail) {
      problems.push(brandRail.message);
    } else if (rows.title.length) {
      const need = Math.ceil(cardTextWidth(node.label, nodeTextFit.labelMinimum) + (node.width - rows.title.limit));
      ordinaryRequiredWidthPx = Math.max(ordinaryRequiredWidthPx, need);
      const message = `Label "${node.label}" (~${need}px) is wider than component "${node.id}" (${node.width}px) — shorten the label or increase node.width.`;
      problems.push(message);
      overflows.push({ field: 'label', message, requiredWidthPx: need });
    }
    for (const [field, value, minimum] of [
      ['Sublabel', node.sublabel, nodeTextFit.sublabelMinimum],
      ['Tag', node.tag, nodeTextFit.tagMinimum],
    ]) {
      if (!value) continue;
      const key = field.toLowerCase();
      const row = rows[key];
      if (!row?.length) continue;
      const longestLine = Math.max(...(row.parts ?? [value]).map(line => cardTextWidth(line, minimum)));
      const requiredWidth = Math.ceil(longestLine + (node.width - row.limit));
      ordinaryRequiredWidthPx = Math.max(ordinaryRequiredWidthPx, requiredWidth);
      const message = `${field} "${value}" needs ~${Math.ceil(longestLine)}px at the ${minimum}px legible minimum, but node "${node.id}" provides ${Math.floor(row.limit)}px — shorten the ${key} or increase node.width.`;
      problems.push(message);
      secondaryProblems.push(message);
      if (!brandRail) overflows.push({ field: key, message, requiredWidthPx: requiredWidth });
    }
    return { problems, secondaryProblems, overflows, brandRail, ordinaryRequiredWidthPx: Math.ceil(ordinaryRequiredWidthPx) };
  }
  const estLabelW = Math.max(...workflowTextLines(node, 'title').map(line => textUnits(line) * 6.8),
    rows ? rows.title.preferredWidth + node.width - rows.title.limit + 6 : 0);
  let ordinaryRequiredWidthPx = estLabelW - 6;
  const brandRail = measureBrandTopRailProblem(node, node.width, nodeTextFit.labelMinimum);
  if (brandRail) {
    problems.push(brandRail.message);
  } else if (estLabelW > node.width + 6) {
    const message = `Label "${node.label}" (~${Math.round(estLabelW)}px) is wider than component "${node.id}" (${node.width}px) — shorten the label or increase node.width.`;
    problems.push(message);
    overflows.push({ field: 'label', message, requiredWidthPx: Math.ceil(estLabelW - 6) });
  }
  const availableTextW = availableNodeTextWidth(node.width);
  for (const [field, value, minimum] of [
    ['Sublabel', node.sublabel, nodeTextFit.sublabelMinimum],
    ['Tag', node.tag, nodeTextFit.tagMinimum],
  ]) {
    if (!value) continue;
    const row = rows?.[field.toLowerCase()];
    const minimumW = Math.max(...workflowTextLines(node, field.toLowerCase()).map(line => minimumNodeTextWidth(line, minimum)),
      row ? row.preferredWidth + availableTextW - row.limit : 0);
    if (minimumW > availableTextW) {
      const requiredWidth = minimumW + (node.width - availableTextW);
      ordinaryRequiredWidthPx = Math.max(ordinaryRequiredWidthPx, requiredWidth);
      const key = field.toLowerCase();
      const message = `${field} "${value}" needs ~${Math.ceil(minimumW)}px at the ${minimum}px legible minimum, but node "${node.id}" provides ${availableTextW}px — shorten the ${key} or increase node.width.`;
      problems.push(message);
      secondaryProblems.push(message);
      if (!brandRail) overflows.push({ field: key, message, requiredWidthPx: Math.ceil(requiredWidth) });
    }
  }
  return { problems, secondaryProblems, overflows, brandRail, ordinaryRequiredWidthPx: Math.ceil(ordinaryRequiredWidthPx) };
}

// Step indexes: where each edge and node sits on the main path. Lifted out so
// the compiler body keeps only the phases that read them.
export function createWorkflowStepIndexes(workflow) {
  const mainPathSteps = new Map(asArray(workflow.mainPath).map((id, index) => [id, index]));
  const edgeSteps = new Map(asArray(workflow.edges).map((edge, index) => {
    const fromStep = mainPathSteps.get(edge.from);
    const toStep = mainPathSteps.get(edge.to);
    const mainStep = Number.isInteger(fromStep) && toStep === fromStep + 1 ? fromStep : null;
    return [edge, mainStep ?? asArray(workflow.mainPath).length + index];
  }));

  function nodeStep(node) {
    return mainPathSteps.get(node.id) ?? asArray(workflow.mainPath).length + asArray(workflow.nodes).findIndex((item) => item.id === node.id);
  }

  return { mainPathSteps, edgeSteps, nodeStep };
}
