import { AsyncLocalStorage } from 'node:async_hooks';
import { minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { textUnits } from '../shared/utils.mjs';
import { hasPinnedFlowGeometry, hasPinnedFlowPosition } from './joint-label-routing.mjs';
import { FLOW_LABEL_HEIGHT, flowLabelSize } from './label-capacity.mjs';
import { assignStageRows, nodeGap, rowTops, stageRowBounds } from './stage-rows.mjs';
import { asArray, isFinitePoint } from '../shared/geometry.mjs';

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
  minimumFlowLength: 34,
};
export const diagramAreaTop = layout.stageY + layout.stageH + 22;
// Every route search, including nested validation probes, must see the
// same column centers. Isolate alternate measurements per compile.
const columns = new AsyncLocalStorage();
export const stageX = index => columns.getStore()?.[index]?.center ?? layout.leftX + index * layout.colGap;
export const stageWidth = index => columns.getStore()?.[index]?.width ?? layout.stageW;
export const hasStageSpace = () => Boolean(columns.getStore());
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
  return columns.run(sizes, compile);
}
export const maxReportedOverlapPairs = 256;
// Allow a clearance gutter beyond two 16px label heights.
export const MAX_OWN_ROUTE_DISTANCE = 36;

export function flowStrokeWidth(flow) {
      return flow.width || (flow.variant === 'emphasis' ? 1.8 : 1.4);
}

export const portSpan = items => 32 + Math.max(0, items.length - 1) * Math.min(18,
  Math.ceil(Math.max(0, ...items.map(item => item.width * (item.incoming ? 7 : 1)))) + 2);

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
    ? Math.max(6, Math.ceil(minimumReadableSourceTextPx(initialViewBox[0]) * 10) / 10)
    : 6;

  function measureNode(node, row = node.row) {
    const cx = stageX(node.stage);
    // Expand only automatic showcase widths, within the stage and canvas.
    const contextWidth = Math.max(0, ...[node.sublabel, node.tag].map(text =>
      text ? minimumNodeTextWidth(text, Math.max(7, contextFontMinimum)) + 8 : 0));
    const maxAutoWidth = Math.min(stageWidth(node.stage), (cx - 24) * 2, (initialViewBox[0] - 24 - cx) * 2);
    const requiredLabel = unpinnedFlows && !node.brand ? Math.ceil(textUnits(node.label) * 6.2 - 6) : 0;
    const labelWidth = unpinnedFlows && !node.brand && requiredLabel <= maxAutoWidth ? requiredLabel : 0;
    const width = node.width || (automaticShowcase
      ? Math.max(layout.nodeW, labelWidth, Math.min(maxAutoWidth, Math.ceil(contextWidth)))
      : layout.nodeW);
    const bounds = stageRowBounds(node, row);
    const height = bounds.height;
    const y = bounds.y + (columns.getStore()?.[node.stage]?.rowGap ?? 0) * row;
    return { ...node, row, width, height, cx, cy: y + height / 2, x: cx - width / 2, y };
  }

  return { automaticShowcase, initialViewBox, contextFontMinimum, measureNode };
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
