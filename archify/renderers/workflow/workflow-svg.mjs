import { rendererEnv } from '../shared/renderer-context.mjs';
import { brandLabelFitWidth, brandMarkFor, brandMetadataFor, renderBrandMark } from '../shared/brand-marks.mjs';
import {
  centredTextBox, changeEdgeAttrs, changeFrameAttrs, changeMarkerDefinitions, changeMarkerFor,
  changeNodeAttrs, frameChangeBadgePos, frameTitleBox, nodeChangeBadgePos, renderChangeBadge,
  renderChangeEdgePrefix, renderChangeLegendSwatch,
} from '../shared/change-marks.mjs';
import {
  animateAttr, focusEdgeAttrs, focusNodeAttrs, focusNodeTitle, renderDrilldownMark,
  resolveNodeDrilldowns, svgAccessibleText, svgRootAttrs, wrapSingleChildAnchor,
} from '../shared/svg-semantics.mjs';
import { predictedFixedWidthOverflow } from '../shared/desktop-readability.mjs';
import {
  arrowClassMap, asArray, componentFill, componentText, edgeLabelAccent, roundedPath,
  routePointsValue, variantAccent,
} from '../shared/geometry.mjs';
import { relationshipLegendObstacles, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { NODE_CARD_ATTR, nodeCardStyle } from '../shared/node-card-style.mjs';
import { fittedNodeFontSize, nodeLabelLayout } from '../shared/text-fit.mjs';
import { esc, renderDefinitions, renderSemanticSigil } from '../shared/utils.mjs';
import {
  EDGE_LABEL_ASCENT, EDGE_LABEL_HEIGHT, GROUP_FRAME_BOTTOM_INSET,
  GROUP_FRAME_TOP_INSET, GROUP_LABEL_BASELINE_OFFSET, groupFrame, hasVerticalStack, laneFrame,
  workflowEdgeStrokeWidth, workflowLabelWidth,
} from './workflow-layout.mjs';

const WIDTH_FIRST_STACK_HEIGHT_THRESHOLD_PX = 104;

// The painted phase title is the chip. The rule is the hairline under it.
// Clearance uses these boxes, not the full column span reserved while routing.
export function phasePaint(phase, span, labelWidth) {
  const labelW = Math.min(span.width - 12, labelWidth + 10);
  const x1 = span.x + 8;
  const x2 = span.x + span.width - 8;
  return {
    span,
    x1,
    x2,
    chip: {
      kind: 'phase-header',
      id: phase.id ?? null,
      x: span.cx - labelW / 2,
      y: 27,
      width: labelW,
      height: 16,
    },
    rule: {
      kind: 'phase-rule',
      id: phase.id ?? null,
      x: x1,
      y: 34.5,
      width: x2 - x1,
      height: 1,
    },
  };
}

// Rounded corners must leave every visible straight segment above the
// artifact check's 8px floor, including short arrow attachment stubs.
export function workflowCornerRadius(points) {
  let radius = 8;
  for (let index = 1; index < points.length; index += 1) {
    const length = Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]);
    const corners = (index > 1 ? 1 : 0) + (index < points.length - 1 ? 1 : 0);
    if (corners) radius = Math.min(radius, Math.max(0, (length - 8) / corners));
  }
  return radius;
}

export function groupCaptionAdvisories(scene) {
  const {
    qualityResolvedWorkflow, workflow, layout, laneTop, nodes, groupSpan, groupCaptionBox,
  } = scene;
  const groups = asArray(qualityResolvedWorkflow.groups);
  if (!groups.length) return [];
  const nodeIndexes = new Map(qualityResolvedWorkflow.nodes.map(({ id }, index) => [id, index]));
  return groups.flatMap((group, index) => {
    const frameY = laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
    const baseline = frameY + (workflow.schema_version === 2 ? GROUP_LABEL_BASELINE_OFFSET : 14);
    const caption = groupCaptionBox(group, groupSpan(group), baseline);
    const obscuringNodes = [];
    // Node cards are painted after group captions.
    for (const node of nodes.values()) {
      const overlapWidth = Math.min(caption.x + caption.width, node.x + node.width) - Math.max(caption.x, node.x);
      const overlapHeight = Math.min(caption.y + caption.height, node.y + node.height) - Math.max(caption.y, node.y);
      if (overlapWidth > 2 && overlapHeight > 2) {
        obscuringNodes.push({ id: node.id, path: `/nodes/${nodeIndexes.get(node.id)}`, overlapWidth, overlapHeight });
      }
    }
    if (!obscuringNodes.length) return [];
    return [{
      code: 'workflow/group-caption-obscured',
      severity: 'warning',
      message: `Workflow group "${group.id}" caption "${group.label}" may be obscured by node cards: ${obscuringNodes.map(({ id }) => JSON.stringify(id)).join(', ')}.`,
      subject: { diagramType: 'workflow', path: `/groups/${index}`, group: group.id, label: group.label },
      evidence: { caption, obscuringNodes, coordinateUnit: 'svg' },
      supportedFixes: ['If the group and its steps allow it, shift the group\'s fromCol/toCol or adjust lane or column placement so the caption clears the node cards.'],
    }];
  });
}

export function renderWorkflowSvg(scene, router, readableSublabelMinimum) {
  const {
    sourceEvidence, resolvedQualityProfile, workflow, layout, changeReview,
    workflowLegendEntries, nodeContext, laneHeight, laneTop, workflowLegendLayout, nodeTextFit,
    nodes, edgeSteps, nodeStep, phaseSpan, groupSpan, groupCaptionBox,
  } = scene;
  const { pathFor, labelRectFor, independentAutomaticRoute } = router;

  function renderLane(lane, index) {
    const renderedLaneWidth = scene.renderedLaneWidth;
    const y = laneTop(lane.id);
    const height = laneHeight(index);
    const exception = lane.variant === 'exception'
      ? `\n        <rect data-graph-role="structural-frame" data-composition-frame-kind="exception-lane" data-composition-frame-id="lane-${index}-exception" x="${layout.laneX + 6}" y="${y + 6}" width="${renderedLaneWidth - 12}" height="${height - 12}" rx="8" class="c-security-group" stroke-width="1"/>`
      : '';
    const labelClass = lane.variant === 'exception' ? 't-security' : 't-heading';
    const prefix = lane.variant === 'exception' ? 'EX' : String(index + 1).padStart(2, '0');
    const changeAttrs = changeFrameAttrs(changeReview, laneFrame(workflow, lane));
    const laneRect = { x: layout.laneX, y, width: renderedLaneWidth, height };
    const badge = renderChangeBadge(lane, frameChangeBadgePos(
      frameTitleBox(layout.laneX + 14, y + 22, 10, `${prefix} / ${lane.label}`),
      { maxRight: laneRect.x + laneRect.width - 8, fallback: nodeChangeBadgePos(laneRect, { rx: 10 }) },
    ));
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="lane" data-composition-frame-id="lane-${index}"${changeAttrs} x="${layout.laneX}" y="${y}" width="${renderedLaneWidth}" height="${height}" rx="10" class="c-lane" stroke-width="1"/>${exception}
        <text${changeAttrs} x="${layout.laneX + 14}" y="${y + 22}" class="${labelClass}" font-size="10" font-weight="600">${prefix} / ${esc(lane.label)}</text>${badge ? `\n        ${badge}` : ''}`;
  }

  function renderPhase(phase) {
    const paint = phasePaint(phase, phaseSpan(phase), workflowLabelWidth(phase.label));
    const accent = variantAccent(phase.variant);
    const [lineClass] = arrowClassMap[phase.variant || 'default'] || arrowClassMap.default;
    // A hairline spans the phase's columns; only the label is masked, so the
    // span itself stays visible.
    return `        <path d="M ${paint.x1} 35 H ${paint.x2}" class="${lineClass} phase-rule" stroke-width="1" stroke-linecap="round" fill="none"/>
        <rect x="${paint.chip.x}" y="${paint.chip.y}" width="${paint.chip.width}" height="${paint.chip.height}" rx="8" class="c-mask phase-chip"/>
        <text x="${paint.span.cx}" y="38.5" class="${accent}" font-size="8" font-weight="600" text-anchor="middle" letter-spacing=".04em">${esc(phase.label)}</text>`;
  }

  function renderGroup(group, index) {
    const span = groupSpan(group);
    const y = laneTop(group.lane) + layout.laneTitleH + GROUP_FRAME_TOP_INSET;
    const height = workflow.schema_version === 2
      ? laneHeight(group.lane) - layout.laneTitleH
        - GROUP_FRAME_TOP_INSET - GROUP_FRAME_BOTTOM_INSET
      : layout.laneH - layout.laneTitleH - 16;
    const cls = group.variant === 'security' ? 'c-security-group' : 'c-lane';
    const textClass = variantAccent(group.variant);
    const labelY = workflow.schema_version === 2 ? y + GROUP_LABEL_BASELINE_OFFSET : y + 14;
    const { x: labelX } = groupCaptionBox(group, span, labelY);
    const changeAttrs = changeFrameAttrs(changeReview, groupFrame(workflow, group));
    const badge = renderChangeBadge(group, frameChangeBadgePos(
      frameTitleBox(labelX, labelY, 7, group.label),
      { maxRight: span.x + span.width - 6, fallback: nodeChangeBadgePos({ x: span.x, y, width: span.width, height }, { rx: 9 }) },
    ));
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="group" data-composition-frame-id="group-${index}"${changeAttrs} x="${span.x}" y="${y}" width="${span.width}" height="${height}" rx="9" class="${cls}" stroke-width="1"/>
        <text${changeAttrs} x="${labelX}" y="${labelY}" class="${textClass}" font-size="7" font-weight="600">${esc(group.label)}</text>${badge ? `\n        ${badge}` : ''}`;
  }

  function renderNode(node) {
    const fill = componentFill[node.type] || 'c-external';
    const accent = componentText[node.type] || 't-muted';
    const hasSub = node.sublabel != null && node.sublabel !== '';
    const labelFontSize = fittedNodeFontSize(node.label, brandLabelFitWidth(node, node.width), nodeTextFit.labelPreferred, nodeTextFit.labelMinimum);
    const sublabelMinimum = Math.min(nodeTextFit.sublabelPreferred, readableSublabelMinimum());
    const sublabelFontSize = fittedNodeFontSize(node.sublabel, node.width, nodeTextFit.sublabelPreferred, sublabelMinimum);
    const tagFontSize = fittedNodeFontSize(node.tag, node.width, nodeTextFit.tagPreferred, nodeTextFit.tagMinimum);
    const textRows = [{ text: node.label, font: labelFontSize, y: 21 }];
    if (hasSub) textRows.push({ text: node.sublabel, font: sublabelFontSize, y: 38 });
    if (node.tag) textRows.push({ text: node.tag, font: tagFontSize, y: node.height - 12 });
    const labelLayout = nodeLabelLayout({ width: node.width, height: node.height, rows: textRows,
      brand: Boolean(brandMarkFor(node)), source: Boolean(sourceEvidence?.nodes?.[node.id]?.length) });
    const sub = hasSub
      ? `\n          <text data-detail="context" x="${node.cx}" y="${node.y + labelLayout.ys[1]}" class="t-muted" font-size="${sublabelFontSize}" text-anchor="middle">${esc(node.sublabel)}</text>`
      : '';
    const tag = node.tag
      ? `\n        <text data-detail="fine" x="${node.cx}" y="${node.y + labelLayout.ys[hasSub ? 2 : 1]}" class="${accent}" font-size="${tagFontSize}" text-anchor="middle">${esc(node.tag)}</text>`
      : '';
    const brand = renderBrandMark(node, { x: node.x + node.width - 22, y: node.y + 6 });
    // drilldowns / href 简写一并解析：单目标会包 <a> + 角标，多目标只写 Passport 属性
    const drilldowns = resolveNodeDrilldowns(node);
    const passport = { kind: node.type, sublabel: node.sublabel, tag: node.tag, context: nodeContext(node), drilldowns, href: node.href, ...brandMetadataFor(node) };
    const mark = drilldowns.length ? `\n          ${renderDrilldownMark(node)}` : '';
    const textBoxes = [
      centredTextBox(node.x + labelLayout.x, node.y + labelLayout.ys[0], labelFontSize, node.label),
      hasSub && centredTextBox(node.cx, node.y + labelLayout.ys[1], sublabelFontSize, node.sublabel),
      node.tag && centredTextBox(node.cx, node.y + labelLayout.ys[hasSub ? 2 : 1], tagFontSize, node.tag),
    ];
    const changeBadge = renderChangeBadge(node, nodeChangeBadgePos(node, { rx: 8, rightInset: brand ? 26 : 0, avoid: textBoxes }));
    const badge = changeBadge ? `\n          ${changeBadge}` : '';
    return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(node.id, node.label, passport, workflow.meta.locale)}${changeNodeAttrs(changeReview, node)}>
          ${focusNodeTitle(node.label, passport)}
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" class="c-mask"/>
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8" class="${fill}"${animateAttr(workflow.meta, 'node', nodeStep(node))} stroke-width="1.5"/>
          ${renderSemanticSigil(node.type, { icon: node.icon, x: node.x + 6, y: node.y + labelLayout.sigilY, size: labelLayout.sigilSize })}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub ? ' data-detail-anchor=""' : ''} x="${node.x + labelLayout.x}" y="${node.y + labelLayout.ys[0]}" class="t-primary" font-size="${labelFontSize}" font-weight="600" text-anchor="middle">${esc(node.label)}</text>${sub}${tag}${mark}${badge}
        </g>`, drilldowns);
  }

  function renderEdgePath(edge, index) {
    const [cls, marker] = arrowClassMap[edge.variant || 'default'] || arrowClassMap.default;
    const routed = pathFor(edge);
    const strokeWidth = workflowEdgeStrokeWidth(edge);
    const routing = independentAutomaticRoute(edge) ? ' data-composition-routing="workflow-v2-auto"' : '';
    const role = workflow.schema_version === 2 ? ` data-edge-role="${esc(edge.role || '')}"` : '';
    return `        <path ${focusEdgeAttrs(edge.from, edge.to, edge.label, index, edge.id)}${changeEdgeAttrs(changeReview, edge)}${routing}${role} data-composition-points="${routePointsValue(routed.points)}" d="${roundedPath(routed.points, workflowCornerRadius(routed.points))}" class="${cls}"${animateAttr(workflow.meta, 'edge', edgeSteps.get(edge))} stroke-width="${strokeWidth}" marker-end="url(#${changeMarkerFor(edge, marker, changeReview)})"/>`;
  }

  function renderEdgeLabel(edge, index) {
    if (!edge.label) return '';
    const rect = labelRectFor(edge, workflow.edges.indexOf(edge));
    if (!rect) return '';
    const { lx, ly, width: labelW } = rect;
    return `        <g data-detail="context" ${focusEdgeAttrs(edge.from, edge.to, edge.label, index, edge.id)}${changeEdgeAttrs(changeReview, edge)}>
          <rect x="${lx - labelW / 2}" y="${ly - EDGE_LABEL_ASCENT}" width="${labelW}" height="${EDGE_LABEL_HEIGHT}" rx="3" class="c-mask"/>
          <text x="${lx}" y="${ly}" class="${!edge.variant || edge.variant === 'default' ? 't-muted' : edgeLabelAccent(edge.variant)}" font-size="8" text-anchor="middle">${renderChangeEdgePrefix(edge)}${esc(edge.label)}</text>
        </g>`;
  }

  function renderLegend() {
    const obstacles = workflow.schema_version === 2
      ? relationshipLegendObstacles(workflow.edges, {
          pointsFor: (edge) => pathFor(edge).points,
          labelRectFor,
        })
      : [];
    return renderResolvedLegend({
      entries: workflowLegendEntries,
      locale: workflow.meta.locale,
      layout: workflowLegendLayout(obstacles),
      renderSwatch: (entry) => renderChangeLegendSwatch(entry)
        || `<rect x="${entry.x}" y="${entry.baseline - 8}" width="14" height="9" rx="2" class="${componentFill[entry.kind] || 'c-external'}" stroke-width="1"/>`,
    });
  }

  const viewBox = scene.viewBox;
  // A renderer-sized canvas that would overflow the desktop page at full
  // width reads at page width with vertical scroll, like a tall stack.
  const readerFit = workflow.schema_version === 2
    && !workflow.meta?.viewBox
    && (((layout.nodeOffsets || hasVerticalStack(workflow)) && asArray(layout.laneHeights).some((height) => height > WIDTH_FIRST_STACK_HEIGHT_THRESHOLD_PX))
      || predictedFixedWidthOverflow({ viewBoxWidth: viewBox[0], viewBoxHeight: viewBox[1], diagramType: 'workflow' }))
    ? ' data-reader-fit="width-first"'
    : '';
  const contract = workflow.schema_version === 2 ? ' data-layout-contract="readable-v2"' : '';
  return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}"${readerFit}${contract} ${svgRootAttrs(workflow.meta, resolvedQualityProfile, rendererEnv().ARCHIFY_QUALITY_PROFILE)} ${NODE_CARD_ATTR}>
${svgAccessibleText(workflow.meta, 'workflow')}
${renderDefinitions(changeMarkerDefinitions(changeReview))}
${nodeCardStyle()}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Swimlanes -->
${workflow.lanes.map(renderLane).join('\n\n')}

        <!-- Phase headers -->
${asArray(workflow.phases).map(renderPhase).join('\n')}

        <!-- Workflow groups -->
${asArray(workflow.groups).map(renderGroup).join('\n')}

        <!-- Edge paths -->
${workflow.edges.map(renderEdgePath).join('\n')}

        <!-- Nodes -->
${[...nodes.values()].map(renderNode).join('\n\n')}

        <!-- Edge labels -->
${workflow.edges.map(renderEdgeLabel).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
}
