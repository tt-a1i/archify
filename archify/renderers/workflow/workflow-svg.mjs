import { edgeCaptionText } from '../shared/wrapped-lines.mjs';
import { renderNodeCard } from '../shared/node-card.mjs';
import { brandLabelFitWidth } from '../shared/brand-marks.mjs';
import { rendererEnv } from '../shared/renderer-context.mjs';
import {
  changeEdgeAttrs, changeFrameAttrs, changeFrameBadgeWidth, changeMarkerDefinitions, changeMarkerFor,
  frameChangeBadgePos, frameTitleBox, nodeChangeBadgePos, renderChangeBadge,
  renderChangeLegendSwatch,
} from '../shared/change-marks.mjs';
import {
  animateAttr, focusEdgeAttrs, svgAccessibleText, svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import { DESKTOP_READER_DIAGRAM_WIDTH, predictedFixedWidthOverflow } from '../shared/desktop-readability.mjs';
import {
  arrowClassMap, asArray, componentFill, edgeLabelAccent, polylineSegments, rectsOverlap, roundedPath, segmentRectClearanceWithin,
  routePointsValue, variantAccent,
} from '../shared/geometry.mjs';
import {
  CONNECTOR_CORNER_CLAMP, CONNECTOR_CORNER_RADIUS, connectorJunctions, edgeLabelPillAttrs, markerTone, portDotRoutes,
  portMarkerAttr, renderConnectorJunctions,
} from '../shared/connector-style.mjs';
import { relationshipLegendObstacles, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { NODE_CARD_ATTR, WORKFLOW_CRAFT_ATTR, nodeCardStyle, workflowCraftStyle } from '../shared/node-card-style.mjs';
import { fittedNodeFontSize, nodeLabelLayout } from '../shared/text-fit.mjs';
import { esc, renderDefinitions } from '../shared/utils.mjs';
import {
  GROUP_FRAME_BOTTOM_INSET, LANE_TITLE, WORKFLOW_CRAFT_LANE_TITLE,
  GROUP_FRAME_TOP_INSET, GROUP_LABEL_BASELINE_OFFSET, GROUP_LABEL_INSET, GROUP_LABEL_MASK_ASCENT,
  exceptionLaneBounds, groupFrame, hasVerticalStack, laneFrame,
  phaseRunLabel, usesAutomaticCards, workflowCardRows, workflowEdgeStrokeWidth, workflowGridFonts, workflowLabelWidth,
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
      y: span.y ?? 27,
      width: labelW,
      height: 16,
    },
    rule: {
      kind: 'phase-rule',
      id: phase.id ?? null,
      x: x1,
      y: (span.y ?? 27) + 7.5,
      width: x2 - x1,
      height: 1,
    },
  };
}

// Rounded corners must leave every visible straight segment above the
// artifact check's 8px floor, including short arrow attachment stubs.
export function workflowCornerRadius(points) {
  let radius = CONNECTOR_CORNER_RADIUS;
  for (let index = 1; index < points.length; index += 1) {
    const length = Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]);
    const corners = (index > 1 ? 1 : 0) + (index < points.length - 1 ? 1 : 0);
    if (corners) radius = Math.min(radius, Math.max(0, (length - 8) / corners));
  }
  return radius;
}

// Fixed v1 frames can start underneath a card or an existing connector.
// Try free space in the lane header without moving the card or its routes.
export function layoutGroupCaptions(scene, router) {
  const { workflow, layout, laneTitleHeight, laneTop, nodes, groupSpan, groupCaptionBox } = scene;
  const placed = [];
  const cards = [...nodes.values()];
  function obstructed(box) {
    return cards.some(node => rectsOverlap(box, node, 2)) || workflow.edges.some((edge, i) => {
      const label = router.labelRectFor(edge, i);
      return (label && rectsOverlap(box, label, 3)) || polylineSegments(router.pathFor(edge).points)
        .some(segment => segmentRectClearanceWithin(segment, box, 6) < 6);
    });
  }
  function caption(group) {
    const span = groupSpan(group);
    const top = laneTop(group.lane);
    const frameY = span.y ?? top + laneTitleHeight(group.lane) + GROUP_FRAME_TOP_INSET;
    const baseline = frameY + (workflow.schema_version === 2 ? GROUP_LABEL_BASELINE_OFFSET : 14);
    const original = groupCaptionBox(group, span, baseline);
    if (workflow.schema_version === 2 || !obstructed(original)) return original;
    const lane = workflow.lanes.find(lane => lane.id === group.lane);
    const title = frameTitleBox(layout.laneX + 14, top + 22, 10, '00 / ' + lane.label);
    title.width += changeFrameBadgeWidth(lane);
    const width = original.width + changeFrameBadgeWidth(group);
    if (width + 2 * GROUP_LABEL_INSET > span.width) return original;
    for (const x of [span.cx - width / 2, span.x + span.width - width - GROUP_LABEL_INSET, original.x]) {
      const candidate = { ...groupCaptionBox(group, span, top + 22, x), width };
      if (!rectsOverlap(candidate, title, 6) && !placed.some(other => rectsOverlap(candidate, other, 6))
        && !obstructed(candidate)) return candidate;
    }
    return original;
  }
  for (const group of asArray(workflow.groups)) placed.push(caption(group));
  return placed;
}

export function groupCaptionAdvisories(scene, captions) {
  const { qualityResolvedWorkflow, nodes } = scene;
  const groups = asArray(qualityResolvedWorkflow.groups);
  if (!groups.length) return [];
  const nodeIndexes = new Map(qualityResolvedWorkflow.nodes.map(({ id }, index) => [id, index]));
  return groups.flatMap((group, index) => {
    const caption = captions[index];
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

export function renderWorkflowSvg(scene, router, readableSublabelMinimum, captions) {
  const {
    resolvedQualityProfile, workflow, layout, changeReview,
    workflowLegendEntries, nodeContext, laneHeight, laneTop, workflowLegendLayout, nodeTextFit,
    nodes, edgeSteps, nodeStep, phaseSpan, groupSpan, laneTitle, laneTitleHeight,
  } = scene;
  const { pathFor, labelRectFor, independentAutomaticRoute } = router;
  const craft = Boolean(layout.craft);
  const autoCards = usesAutomaticCards(workflow);
  const minimum = Math.min(nodeTextFit.sublabelPreferred, readableSublabelMinimum());

  function renderLane(lane, index) {
    const { x: laneX, width: renderedLaneWidth } = layout.columnFrames?.get(lane.id)
      ?? { x: layout.laneX, width: scene.renderedLaneWidth };
    const y = laneTop(lane.id);
    const height = laneHeight(index);
    const isException = lane.variant === 'exception';
    const inner = !craft && isException && exceptionLaneBounds(laneX, y, renderedLaneWidth, height);
    const exception = inner
      ? `\n        <rect data-graph-role="structural-frame" data-composition-frame-kind="exception-lane" data-composition-frame-id="lane-${index}-exception" x="${inner.x}" y="${inner.y}" width="${inner.width}" height="${inner.height}" rx="8" class="c-security-group" stroke-width="1"/>`
      : '';
    const changeAttrs = changeFrameAttrs(changeReview, laneFrame(workflow, lane));
    const laneRect = { x: laneX, y, width: renderedLaneWidth, height };
    const { text, lines, width, extraHeight } = laneTitle(lane.id);
    const wrapped = lines.length > 1;
    const captionAt = x => (wrapped
      ? lines.map(({ text: line }, lineIndex) => `<tspan x="${x}" dy="${lineIndex ? LANE_TITLE.lineHeight : 0}">${esc(line)}</tspan>`).join('')
      : esc(lines[0].text));
    const titleAttributes = wrapped ? ` aria-label="${esc(text)}"` : '';

    if (craft) {
      const laneCls = isException ? 'c-lane c-lane-exception' : 'c-lane';
      const pillCls = isException ? 'wf-lane-pill wf-lane-pill-exception' : 'wf-lane-pill';
      const titleCls = isException ? 't-security wf-lane-title-exception' : 't-heading wf-lane-title';
      const { fontSize, inset } = WORKFLOW_CRAFT_LANE_TITLE;
      const pillX = laneX + 10;
      const pillY = y + 6;
      const titleX = pillX + inset;
      const titleY = pillY + 14;
      const pillHeight = 20 + extraHeight;
      const badgeTitle = wrapped
        ? { x: pillX, y: pillY, width, height: pillHeight }
        : frameTitleBox(titleX, titleY, fontSize, text);
      const badge = renderChangeBadge(lane, frameChangeBadgePos(
        badgeTitle,
        { maxRight: laneRect.x + laneRect.width - 8, fallback: nodeChangeBadgePos(laneRect, { rx: 10 }) },
      ));
      return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="lane" data-composition-frame-id="lane-${index}"${isException ? ' data-lane-variant="exception"' : ''}${changeAttrs} x="${laneX}" y="${y}" width="${renderedLaneWidth}" height="${height}" rx="10" class="${laneCls}" stroke-width="1"/>
        <rect x="${pillX}" y="${pillY}" width="${width}" height="${pillHeight}" rx="6" class="${pillCls}"/>
        <text${changeAttrs}${titleAttributes} x="${titleX}" y="${titleY}" class="${titleCls}" font-size="${fontSize}" font-weight="650">${captionAt(titleX)}</text>${badge ? `\n        ${badge}` : ''}`;
    }

    const labelClass = isException ? 't-security' : 't-heading';
    const labelX = laneX + LANE_TITLE.inset;
    const labelY = y + LANE_TITLE.baseline;
    const measuredTitle = frameTitleBox(labelX, labelY, LANE_TITLE.fontSize, lines[0].text);
    const badgeTitle = wrapped
      ? { ...measuredTitle, width, height: measuredTitle.height + extraHeight }
      : measuredTitle;
    const badge = renderChangeBadge(lane, frameChangeBadgePos(
      badgeTitle,
      { maxRight: laneRect.x + laneRect.width - 8, fallback: nodeChangeBadgePos(laneRect, { rx: 10 }) },
    ));
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="lane" data-composition-frame-id="lane-${index}"${changeAttrs} x="${laneX}" y="${y}" width="${renderedLaneWidth}" height="${height}" rx="10" class="c-lane" stroke-width="1"/>${exception}
        <text${changeAttrs}${titleAttributes} x="${labelX}" y="${labelY}" class="${labelClass}" font-size="${LANE_TITLE.fontSize}" font-weight="600">${captionAt(labelX)}</text>${badge ? `\n        ${badge}` : ''}`;
  }

  function renderPhase(phase) {
    const paint = phasePaint(phase, phaseSpan(phase), workflowLabelWidth(phase.label));
    const accent = variantAccent(phase.variant);
    const [lineClass] = arrowClassMap[phase.variant || 'default'] || arrowClassMap.default;
    // A hairline spans the phase's columns; only the label is masked, so the
    // span itself stays visible.
    return `        <path d="M ${paint.x1} ${paint.chip.y + 8} H ${paint.x2}" class="${lineClass} phase-rule" stroke-width="1" stroke-linecap="round" fill="none"/>
        <rect x="${paint.chip.x}" y="${paint.chip.y}" width="${paint.chip.width}" height="${paint.chip.height}" rx="8" class="c-mask phase-chip"/>
        <text x="${paint.span.cx}" y="${paint.chip.y + 11.5}" class="${accent}" font-size="8" font-weight="600" text-anchor="middle" letter-spacing=".04em">${esc(phase.label)}</text>`;
  }

  function renderGroup(group, index) {
    const span = groupSpan(group);
    const titleHeight = laneTitleHeight(group.lane);
    const y = span.y ?? laneTop(group.lane) + titleHeight + GROUP_FRAME_TOP_INSET;
    const height = span.height ?? (workflow.schema_version === 2
      ? laneHeight(group.lane) - titleHeight
        - GROUP_FRAME_TOP_INSET - GROUP_FRAME_BOTTOM_INSET
      : layout.laneH - titleHeight - 16);
    const cls = group.variant === 'security' ? 'c-security-group' : 'c-lane';
    const textClass = variantAccent(group.variant);
    const { x: labelX, y: labelTop } = captions[index];
    const labelY = labelTop + GROUP_LABEL_MASK_ASCENT;
    const changeAttrs = changeFrameAttrs(changeReview, groupFrame(workflow, group));
    const badge = renderChangeBadge(group, frameChangeBadgePos(
      frameTitleBox(labelX, labelY, 7, group.label),
      { maxRight: span.x + span.width - 6, fallback: nodeChangeBadgePos({ x: span.x, y, width: span.width, height }, { rx: 9 }) },
    ));
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="group" data-composition-frame-id="group-${index}"${changeAttrs} x="${span.x}" y="${y}" width="${span.width}" height="${height}" rx="9" class="${cls}" stroke-width="1"/>
        <text${changeAttrs} x="${labelX}" y="${labelY}" class="${textClass}" font-size="7" font-weight="600">${esc(group.label)}</text>${badge ? `\n        ${badge}` : ''}`;
  }

  function renderNode(node) {
    const sublabelMinimum = fittedNodeFontSize(node.sublabel, node.width, nodeTextFit.sublabelPreferred, minimum);
    const labels = autoCards
      ? workflowCardRows(node, { ...nodeTextFit, sublabelMinimum })
      : nodeLabelLayout(node, {
        ...nodeTextFit,
        labelMinimum: fittedNodeFontSize(node.label, brandLabelFitWidth(node, node.width), nodeTextFit.labelPreferred, nodeTextFit.labelMinimum),
        sublabelMinimum,
      });
    const phase = phaseRunLabel(layout, node);
    const heading = phase ? `<text data-workflow-phase="${esc(phase.id)}" x="${phase.cx}" y="${phase.baseline}" class="t-heading" text-anchor="middle" font-size="9">${esc(phase.label)}</text>` : '';
    return heading + renderNodeCard(node, labels, {
      meta: workflow.meta, context: nodeContext(node), changeReview, animationStep: nodeStep(node),
      ...(craft ? { rx: 10 } : {}),
    });
  }

  // Keep canonical render keys for routing and selection. Only workflows with
  // claims need the authored order, including on uncited arrows whose render
  // key might otherwise select a different arrow's claim.
  const hasEdgeClaims = workflow.edges.some(edge => edge.detail || edge.citations?.length);
  function edgeAttrs(edge, index) {
    const attrs = focusEdgeAttrs(edge.from, edge.to, edge.label, index, edge.id);
    const authored = scene.sourceIndexes.edges.get(edge);
    return hasEdgeClaims && authored !== index ? attrs + ` data-edge-authored-index="${authored}"` : attrs;
  }

  function renderEdgePath(edge, index, ports) {
    const [cls, fallback] = arrowClassMap[edge.variant || 'default'] || arrowClassMap.default;
    const marker = changeMarkerFor(edge, fallback, changeReview);
    const routed = pathFor(edge);
    const strokeWidth = workflowEdgeStrokeWidth(edge);
    const routing = independentAutomaticRoute(edge) ? ' data-composition-routing="workflow-v2-auto"' : '';
    const role = workflow.schema_version === 2 ? ` data-edge-role="${esc(edge.role || '')}"` : '';
    return `        <path ${edgeAttrs(edge, index)}${changeEdgeAttrs(changeReview, edge)}${routing}${role} data-composition-points="${routePointsValue(routed.points)}" d="${roundedPath(routed.points, workflowCornerRadius(routed.points), CONNECTOR_CORNER_CLAMP)}" class="${cls}"${animateAttr(workflow.meta, 'edge', edgeSteps.get(edge))} stroke-width="${strokeWidth}"${portMarkerAttr(ports, index, marker)} marker-end="url(#${marker})"/>`;
  }

  function renderEdgePaths() {
    const routes = workflow.edges.map(edge => pathFor(edge));
    const ports = craft ? new Set() : portDotRoutes(routes);
    const junctions = renderConnectorJunctions(connectorJunctions(workflow.edges.map((edge, index) => ({
      key: index, points: routes[index].points, radius: workflowCornerRadius(routes[index].points),
      tone: markerTone(changeMarkerFor(edge, (arrowClassMap[edge.variant || 'default'] || arrowClassMap.default)[1], changeReview)),
    }))));
    return workflow.edges.map((edge, index) => renderEdgePath(edge, index, ports)).join('\n') + (junctions ? `\n${junctions}` : '');
  }

  function renderEdgeLabel(edge, index) {
    if (!edge.label) return '';
    const rect = labelRectFor(edge, workflow.edges.indexOf(edge));
    if (!rect) return '';
    const { lx, ly, width: labelW } = rect;
    const multiline = rect.parts?.length > 1;
    const pill = edgeLabelPillAttrs(craft ? (multiline ? 16 : rect.height) : rect.height, edge.variant);
    if (craft) {
      const fontSize = multiline ? 10.5 : 11;
      const textY = !multiline ? rect.y + rect.height / 2 + fontSize * 0.35 : ly;
      return `        <g data-detail="context" ${edgeAttrs(edge, index)}${changeEdgeAttrs(changeReview, edge)}>
          <rect x="${lx - labelW / 2}" y="${rect.y}" width="${labelW}" height="${rect.height}" rx="${pill.rx}" class="${pill.className}"${multiline ? ' data-pill-multiline=""' : ''}/>
          <text x="${lx}" y="${textY}" class="${edgeLabelAccent(edge.variant)}" font-size="${fontSize}" font-weight="500" text-anchor="middle">${edgeCaptionText(edge, rect, rect.leading ?? 15)}</text>
        </g>`;
    }
    return `        <g data-detail="context" ${edgeAttrs(edge, index)}${changeEdgeAttrs(changeReview, edge)}>
          <rect x="${lx - labelW / 2}" y="${rect.y}" width="${labelW}" height="${rect.height}" rx="${pill.rx}" class="${pill.className}"${multiline ? ' data-pill-multiline=""' : ''}/>
          <text x="${lx}" y="${ly}" class="${!edge.variant || edge.variant === 'default' ? 't-muted' : edgeLabelAccent(edge.variant)}" font-size="8" text-anchor="middle">${edgeCaptionText(edge, rect)}</text>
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
        || (craft
          ? `<rect x="${entry.x}" y="${entry.baseline - 9}" width="16" height="10" rx="2.5" class="${componentFill[entry.kind] || 'c-external'}" stroke-width="1"/>`
          : `<rect x="${entry.x}" y="${entry.baseline - 8}" width="14" height="9" rx="2" class="${componentFill[entry.kind] || 'c-external'}" stroke-width="1"/>`),
    });
  }

  const viewBox = scene.viewBox;
  let readerFit = '';
  if (workflow.schema_version === 2 && !workflow.meta?.viewBox) {
    const stacked = (layout.nodeOffsets || hasVerticalStack(workflow))
      && asArray(layout.laneHeights).some(height => height > WIDTH_FIRST_STACK_HEIGHT_THRESHOLD_PX);
    const [width, height] = viewBox;
    if (craft && !stacked) {
      readerFit = ' data-reader-fit="intrinsic-height" data-reader-min-text="8.5" data-reader-primary-text="13.5"';
    } else if (stacked || predictedFixedWidthOverflow({ viewBoxWidth: width, viewBoxHeight: height, diagramType: 'workflow' })) {
      // A landscape workflow can spill below the fold only because the
      // reader enlarged it. Give up enlargement before hiding the last
      // lane. Tall stacks and narrow chains still read at page width.
      const landscape = width >= height && (layout.automaticSpacing || width >= DESKTOP_READER_DIAGRAM_WIDTH);
      const grid = layout.automaticSpacing && !layout.channels;
      const readerMinimum = grid ? workflowGridFonts.sublabelMinimum : 7.5;
      const primary = grid ? workflowGridFonts.labelPreferred : 10;
      readerFit = !stacked && autoCards && landscape
        ? ` data-reader-fit="intrinsic-height" data-reader-min-text="${readerMinimum}" data-reader-primary-text="${primary}"`
        : ' data-reader-fit="width-first"';
    }
  }
  const rescue = scene.layoutFeedback.rescue ? ' data-degradation-rung="3" data-layout-mode="ordered-rail-rescue"' : '';
  const contract = workflow.schema_version === 2 ? ' data-layout-contract="readable-v2"' : '';
  return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}"${readerFit}${contract}${rescue} ${svgRootAttrs(workflow.meta, resolvedQualityProfile, rendererEnv().ARCHIFY_QUALITY_PROFILE)} ${NODE_CARD_ATTR}${craft ? ` ${WORKFLOW_CRAFT_ATTR}` : ''}>
${svgAccessibleText(workflow.meta, 'workflow')}
${renderDefinitions(changeMarkerDefinitions(changeReview, { connector: true }), { connector: true })}
${nodeCardStyle()}${craft ? `\n${workflowCraftStyle()}` : ''}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Swimlanes -->
${workflow.lanes.map(renderLane).join('\n\n')}

        <!-- Phase headers -->
${asArray(workflow.phases).map(renderPhase).join('\n')}

        <!-- Workflow groups -->
${asArray(workflow.groups).map(renderGroup).join('\n')}

        <!-- Edge paths -->
${renderEdgePaths()}

        <!-- Nodes -->
${[...nodes.values()].map(renderNode).join('\n\n')}

        <!-- Edge labels -->
${workflow.edges.map(renderEdgeLabel).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
}
