import { renderNodeCard } from '../shared/node-card.mjs';
import { minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';
import { esc, renderDefinitions, SIGIL_BADGE_SIZE } from '../shared/utils.mjs';
import { animateAttr, focusEdgeAttrs, readLabelClipAttr, readLabelPillAttr, svgAccessibleText, svgRootAttrs } from '../shared/svg-semantics.mjs';
import { resolveLegend, renderLegend as renderResolvedLegend, legendFootprint } from '../shared/legend.mjs';
import { availableNodeTextWidth, conservativeHeaderTextWidth, fittedNodeFontSize, minimumNodeTextWidth, nodeLabelLayout } from '../shared/text-fit.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeReviewFor, reviewLegendEntries, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { arrowClassMap, asArray, routePointsValue, authoredStraightRouteAttrs, edgeLabelAccent } from '../shared/geometry.mjs';
import { lineSpans } from '../shared/wrapped-lines.mjs';
import {
  connectorJunctions, connectorPath, edgeLabelPillAttrs, markerTone, portDotRoutes, portMarkerAttr, renderConnectorJunctions,
} from '../shared/connector-style.mjs';
import { layout, hasLabelGutters, hasStageSpace, stageX, nodeTextFit, flowStrokeWidth } from './dataflow-layout.mjs';
import { FLOW_LABEL_FONT, FLOW_LABEL_PADDING } from './label-capacity.mjs';

let stageHeaderSegmenter;

export function createDataflowOutput({
  dataflow, nodes, viewBox, qualityProfile, automaticShowcase, contextFontMinimum, cardMinimum, sourceEvidence, compositionFrames,
  pathFor, flowSides, resolvedCrossoverFlows, resolvedLabelPoints, resolvedLabelRects,
  labelPoint, measureLabel, nodeSteps, automaticPorts,
}) {
    // A wider canvas scales the whole diagram down. Use the spare height
    // in the existing cards before spending any more horizontal space.
    const wide = hasLabelGutters() && minimumReadableSourceTextPx(viewBox[0]) > nodeTextFit.sublabelPreferred;
    const firstNodeYByStage = new Map();
    for (const { stage, y } of nodes.values()) {
      firstNodeYByStage.set(stage, Math.min(firstNodeYByStage.get(stage) ?? Infinity, y));
    }

    // Include the ordinal in the measured heading and wrap at the legible floor.
    function measureStageHeader(stage, index) {
      const text = `${String(index + 1).padStart(2, '0')} / ${stage.label}`;
      const stageWidthPx = compositionFrames[index].width;
      const font = fittedNodeFontSize(text, stageWidthPx, automaticShowcase ? 11 : 9, 7);
      const available = availableNodeTextWidth(stageWidthPx);
      const fitsSingleLine = minimumNodeTextWidth(text, font) <= available;
      const lines = [];
      if (fitsSingleLine) {
        lines.push(text);
      } else {
        let line = '';
        // Prefer word boundaries and keep each grapheme and all whitespace.
        stageHeaderSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
        for (const word of text.match(/\s+|\S+/gu) || []) {
          if (line && minimumNodeTextWidth(line + word, font) > available) {
            lines.push(line); line = '';
          }
          for (const { segment } of stageHeaderSegmenter.segment(word)) {
            if (line && minimumNodeTextWidth(line + segment, font) > available) {
              lines.push(line); line = '';
            }
            line += segment;
          }
        }
        if (line) lines.push(line);
      }
      const firstNodeY = Math.min(firstNodeYByStage.get(index) ?? Infinity, viewBox[1] - layout.stageBottomPad);
      const lastLineBottom = layout.stageY + 22 + (lines.length - 1) * (font + 4) + font * 0.3;
      const fitsWrapped = fitsSingleLine || lastLineBottom <= firstNodeY - 4;
      return { text, font, stageWidthPx, available, lines, firstNodeY, lastLineBottom, fitsSingleLine, fitsWrapped };
    }

    function renderStageHeader(stage, index, cx) {
      const { text, font, lines, fitsSingleLine, fitsWrapped } = measureStageHeader(stage, index);
      const open = `<text x="${cx}" y="${layout.stageY + 22}" class="t-heading" font-size="${font}" font-weight="600" text-anchor="middle">`;
      if (fitsSingleLine || !fitsWrapped) return `${open}${esc(text)}</text>`;
      const content = lines.length === 1 ? esc(text) : lines.map((line, i) =>
        `<tspan x="${cx}" dy="${i ? font + 4 : 0}">${esc(line)}</tspan>`).join('');
      return `${open}${content}</text>`;
    }

    function renderStage(stage, index) {
      const frame = compositionFrames[index];
      const cx = stageX(index);
      return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="stage" data-composition-frame-id="${index}" x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="${frame.radius}" class="c-lane" stroke-width="1"/>
        ${renderStageHeader(stage, index, cx)}`;
    }

    function renderNode(node) {
      const roomy = automaticShowcase && node.height >= 58 && !node.tag;
      const fit = maxTileScale => nodeLabelLayout(node, {
        labelPreferred: roomy ? 12.5 : 11.5, labelMinimum: wide ? Math.max(8.5, cardMinimum) : 8,
        sublabelPreferred: Math.max(roomy ? 9.5 : 9, contextFontMinimum),
        sublabelMinimum: wide ? Math.max(8, cardMinimum, contextFontMinimum)
          : fittedNodeFontSize(node.sublabel, node.width, nodeTextFit.sublabelPreferred, contextFontMinimum),
        tagPreferred: Math.max(nodeTextFit.tagPreferred, contextFontMinimum), tagMinimum: contextFontMinimum,
      }, { maxTileScale, wrapTitle: automaticShowcase });
      let labels = fit(automaticShowcase ? 0.75 : 1);
      // Use the largest badge that saves a line without compressing
      // the title. Keep the original tile if it still needs two lines.
      for (let size = 16; size >= 13 && labels.rows.title.parts; size--) {
        const compact = fit(size / SIGIL_BADGE_SIZE);
        if (!compact.rows.title.parts) labels = compact;
      }
      const stage = asArray(dataflow.stages)[node.stage];
      const context = stage
        ? `${String(node.stage + 1).padStart(2, '0')} / ${stage.label}`
        : i18nText(dataflow.meta.locale, 'node.context.dataflow');
      return renderNodeCard(node, labels, {
        meta: dataflow.meta, context, changeReview, animationStep: nodeSteps.get(node.id), rx: 6,
      });
    }

    function flowMarkerId(flow) {
      const [, marker] = arrowClassMap[flow.variant || 'default'] || arrowClassMap.default;
      return changeMarkerFor(flow, marker, changeReview);
    }

    function renderFlowPath(flow, index, ports) {
      const [cls] = arrowClassMap[flow.variant || 'default'] || arrowClassMap.default;
      const routed = pathFor(flow);
      const d = connectorPath(routed.points);
      const strokeWidth = flowStrokeWidth(flow);
      const automatic = resolvedCrossoverFlows.has(flow);
      const marker = flowMarkerId(flow);
      const edge = `        <path ${focusEdgeAttrs(flow.from, flow.to, flow.label, index, flow.id)}${changeEdgeAttrs(changeReview, flow)} data-composition-points="${routePointsValue(routed.points)}"${automatic ? ' data-composition-crossover="halo"' : ''}${authoredStraightRouteAttrs(flow, routed.points)} d="${d}" class="${cls}"${animateAttr(dataflow.meta, 'edge', index)} stroke-width="${strokeWidth}"${portMarkerAttr(ports, index, marker)} marker-end="url(#${marker})"/>`;
      if (!automatic) return edge;
      return `        <g data-graph-role="automatic-crossover" style="--step:${index}">
          <path data-graph-role="automatic-crossover-underlay" d="${d}" fill="none" stroke="var(--mask)" stroke-width="${strokeWidth + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>
${edge}
        </g>`;
    }

    function flowLabelMask(flow, rect) {
      const [lx, ly] = resolvedLabelPoints.get(flow) || labelPoint(flow, pathFor(flow).points);
      const { width, height } = rect || measureLabel(flow);
      return { x: lx - width / 2, y: ly - 11, width, height, lx, ly };
    }

    function singleLineFontSize(text, width) {
      // Wide diagrams use the actual regular weight and 3px insets.
      const advance = conservativeHeaderTextWidth(text, 1, { bold: !wide });
      const available = width - (wide ? FLOW_LABEL_PADDING : 7);
      return Math.max(8, Math.min(FLOW_LABEL_FONT, Math.floor(available * 10 / advance) / 10));
    }

    function renderFlowLabel(flow, index) {
      const rect = resolvedLabelRects.find(rect => rect.relation === flow);
      const { x, y, width, height, lx, ly } = flowLabelMask(flow, rect);
      const lines = rect?.lines;
      const prefix = renderChangeEdgePrefix(flow);
      const read = flow.classification ? measureLabel({ ...flow, classification: '' }, lines) : null;
      // All lines share a size and must also fit with fine detail hidden.
      const textWidth = Math.min(width, read?.width ?? width);
      const labelSize = automaticShowcase && !prefix && (wide || (!flow.classification && (!lines || hasLabelGutters())))
        ? Math.min(...(lines ?? [flow.label]).map(line => singleLineFontSize(line, textWidth)))
        : 8;
      const text = lineSpans(lines ?? [flow.label], lx, 11, prefix);
      const classification = flow.classification
        ? `\n        <text data-detail="fine" x="${lx}" y="${ly + 11 * (lines?.length || 1)}" class="t-dim" font-size="7" text-anchor="middle">${lineSpans(rect?.detail ?? [flow.classification], lx, 11)}</text>`
        : '';
      const clip = read ? readLabelClipAttr({ width, height }, read) : '';
      const readPill = read ? readLabelPillAttr({ x, y, width, height }, read) : '';
      const pill = edgeLabelPillAttrs(lines?.length > 1 ? 16 : height, flow.variant);
      const leader = rect?.leader;
      const stem = leader ? `<line data-label-leader="true" x1="${leader[0]}" y1="${leader[1]}" x2="${leader[2]}" y2="${leader[3]}" stroke="var(--arrow)" stroke-width="1"/>` : '';
      return `        <g data-detail="context" ${focusEdgeAttrs(flow.from, flow.to, flow.label, index, flow.id)}${changeEdgeAttrs(changeReview, flow)}${clip}>${stem}
          <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${pill.rx}" class="${pill.className}"${readPill}${lines?.length > 1 ? ' data-pill-multiline=""' : ''}/>
          <text x="${lx}" y="${ly}" class="${edgeLabelAccent(flow.variant)}" font-size="${labelSize}" text-anchor="middle">${text}</text>${classification}
        </g>`;
    }

    const LEGEND_CATALOG = [
      { kind: 'emphasis', className: 'a-emphasis', marker: 'arrowhead-emphasis', strokeWidth: 1.8, swatchWidth: 34, swatchGap: 9, interactive: false },
      { kind: 'security', className: 'a-security', marker: 'arrowhead-security', swatchWidth: 34, swatchGap: 9, interactive: false },
      { kind: 'dashed', className: 'a-dashed', marker: 'arrowhead-dashed', swatchWidth: 34, swatchGap: 9, interactive: false },
      { kind: 'database' },
      { kind: 'default', className: 'a-default', marker: 'arrowhead', swatchWidth: 34, swatchGap: 9, interactive: false },
    ].map((entry) => ({
      ...entry,
      label: i18nText(dataflow.meta.locale, `legend.dataflow.${entry.kind}`),
    }));

    const changeReview = changeReviewFor({ nodes: asArray(dataflow.nodes), edges: asArray(dataflow.flows) });
    const changeMarkers = changeMarkerDefinitions(changeReview, { connector: true });

    function legendEntries() {
      const presentKinds = new Set(asArray(dataflow.flows).map((flow) => flow.variant || 'default'));
      if ([...nodes.values()].some((node) => node.type === 'database')) presentKinds.add('database');
      return [
        ...reviewLegendEntries(changeReview, resolveLegend(dataflow.meta?.legend, LEGEND_CATALOG, presentKinds), dataflow.meta?.legend, ['database']),
        ...changeLegendEntries(changeReview, dataflow.meta?.legend, dataflow.meta.locale),
      ];
    }

    function legendLayout() {
      return {
        x: 40,
        baselineY: viewBox[1] - 36,
        width: viewBox[0] - 80,
        minTitleY: viewBox[1] - 66,
        unfit: dataflow.meta?.legend === undefined ? 'hide' : 'error',
        diagramType: 'dataflow',
      };
    }

    function renderLegend() {
      return renderResolvedLegend({
        entries: legendEntries(),
        locale: dataflow.meta.locale,
        layout: legendLayout(),
        renderSwatch: (entry) => renderChangeLegendSwatch(entry) || (entry.kind === 'database'
          ? `<rect x="${entry.x}" y="${entry.baseline - 8}" width="14" height="9" rx="2" class="c-database" stroke-width="1"/>`
          : `<path d="M ${entry.x} ${entry.baseline - 3} L ${entry.x + 34} ${entry.baseline - 3}" class="${entry.className}" stroke-width="${entry.strokeWidth || 1.4}"${entry.dash ? ` stroke-dasharray="${entry.dash}"` : ''} marker-end="url(#${entry.marker})"/>`),
      });
    }

    function ensureAutoLegendFits() {
      // Narrow auto canvases can wrap the legend onto extra rows. Stage frames
      // fill the canvas height, so growing height alone does not free a legend
      // band — widen just enough for a one-row pack instead.
      if (dataflow.meta?.viewBox) return;
      const entries = legendEntries();
      if (!entries.length) return;
      if (legendFootprint(entries, { width: Math.max(1, viewBox[0] - 80) }).extraHeight <= 0) return;
      let width = viewBox[0];
      while (width < 1600
        && legendFootprint(entries, { width: Math.max(1, width - 80) }).extraHeight > 0) {
        width += 40;
      }
      viewBox[0] = width;
    }

    function renderFlowPaths() {
      const flows = asArray(dataflow.flows);
      const routes = flows.map(flow => pathFor(flow));
      const ports = portDotRoutes(routes);
      const junctions = renderConnectorJunctions(connectorJunctions(flows.map((flow, index) => ({
        key: index, points: routes[index].points, tone: markerTone(flowMarkerId(flow)),
      }))));
      return flows.map((flow, index) => renderFlowPath(flow, index, ports)).join('\n') + (junctions ? `\n${junctions}` : '');
    }

    function renderSvg() {
      ensureAutoLegendFits();
      // Same default-canvas contract as lifecycle: 940x720 is below the 1.55 wide
      // ratio, so without intrinsic-height the desktop Reader can neither narrow
      // nor scroll it and every default dataflow fails the browser gate.
      const readerFit = dataflow.meta?.viewBox ? '' : ` data-reader-fit="intrinsic-height"${automaticShowcase ? ' data-reader-min-text="10"' : ''}`;
      const folded = automaticShowcase && resolvedLabelRects.some(rect => rect.lines?.length > 1);
      const rung = hasStageSpace() ? 3 : resolvedLabelRects.some(r => r.leader) ? 2 : folded ? 1 : 0;
      return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}"${readerFit}${rung ? ` data-degradation-rung="${rung}"` : ''} ${svgRootAttrs(dataflow.meta, qualityProfile)} data-motion-choreography="stream">
${svgAccessibleText(dataflow.meta, 'dataflow')}
${renderDefinitions(changeMarkers, { connector: true })}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Data Stages -->
${dataflow.stages.map(renderStage).join('\n\n')}

        <!-- Flow paths -->
${renderFlowPaths()}

        <!-- Nodes -->
${[...nodes.values()].map(renderNode).join('\n\n')}

        <!-- Flow labels -->
${asArray(dataflow.flows).map(renderFlowLabel).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
    }
  return { renderSvg, ensureAutoLegendFits, legendEntries, legendLayout, flowLabelMask, flowMarkerId, changeReview, changeMarkers, measureStageHeader };
}
