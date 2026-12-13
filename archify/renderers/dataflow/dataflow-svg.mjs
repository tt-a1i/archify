import { esc, renderDefinitions, renderSemanticSigil } from '../shared/utils.mjs';
import { animateAttr, focusEdgeAttrs, focusNodeAttrs, focusNodeTitle, readLabelClipAttr, renderDrilldownMark, resolveNodeDrilldowns, wrapSingleChildAnchor, svgAccessibleText, svgRootAttrs } from '../shared/svg-semantics.mjs';
import { resolveLegend, renderLegend as renderResolvedLegend, legendFootprint } from '../shared/legend.mjs';
import { availableNodeTextWidth, conservativeHeaderTextWidth, fittedNodeFontSize, minimumNodeTextWidth, nodeLabelLayout } from '../shared/text-fit.mjs';
import { brandLabelFitWidth, brandMarkFor, brandMetadataFor, renderBrandMark } from '../shared/brand-marks.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeNodeAttrs, changeReviewFor, reviewLegendEntries, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { arrowClassMap, asArray, routePointsValue, authoredStraightRouteAttrs, edgeLabelAccent } from '../shared/geometry.mjs';
import { flowLabelSize } from './label-capacity.mjs';
import { layout, stageX, nodeTextFit, flowStrokeWidth } from './dataflow-layout.mjs';

let stageHeaderSegmenter;

export function createDataflowOutput({
  dataflow, nodes, viewBox, qualityProfile, automaticShowcase, contextFontMinimum, sourceEvidence, compositionFrames,
  pathFor, flowSides, resolvedCrossoverFlows, resolvedLabelPoints, resolvedLabelRects,
  labelPoint, nodeSteps, automaticPorts,
}) {
    const firstNodeYByStage = new Map();
    for (const { stage, y } of nodes.values()) {
      firstNodeYByStage.set(stage, Math.min(firstNodeYByStage.get(stage) ?? Infinity, y));
    }

    // Include the ordinal in the measured heading and wrap at the legible floor.
    function measureStageHeader(stage, index) {
      const text = `${String(index + 1).padStart(2, '0')} / ${stage.label}`;
      const font = fittedNodeFontSize(text, layout.stageW, automaticShowcase ? 11 : 9, 7);
      const available = availableNodeTextWidth(layout.stageW);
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
      return { text, font, available, lines, firstNodeY, lastLineBottom, fitsSingleLine, fitsWrapped };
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
      const fill = componentFill[node.type] || 'c-external';
      const accent = componentText[node.type] || 't-muted';
      const hasSub = node.sublabel != null && node.sublabel !== '';
      // The default box has room for a larger title and second line.
      // A third row or a short authored box needs the compact baselines.
      const roomy = automaticShowcase && node.height >= 58 && !node.tag;
      const labelFontSize = fittedNodeFontSize(node.label, brandLabelFitWidth(node, node.width), roomy ? 12.5 : 10, 8);
      const preferred = roomy ? 9.5 : nodeTextFit.sublabelPreferred;
      const sublabelFontSize = fittedNodeFontSize(node.sublabel, node.width, Math.max(preferred, contextFontMinimum), contextFontMinimum);
      const tagFontSize = fittedNodeFontSize(node.tag, node.width, Math.max(nodeTextFit.tagPreferred, contextFontMinimum), contextFontMinimum);
      const inset = node.autoHeightInset || 0;
      const titleY = roomy ? (hasSub ? 24 : 33) : 21;
      const textRows = [{ text: node.label, font: labelFontSize, y: titleY + inset }];
      if (hasSub) textRows.push({ text: node.sublabel, font: sublabelFontSize, y: (roomy ? 42 : 37) + inset });
      if (node.tag) textRows.push({ text: node.tag, font: tagFontSize, y: node.height - 11 - inset });
      const labelLayout = nodeLabelLayout({ width: node.width, height: node.height, rows: textRows,
        brand: Boolean(brandMarkFor(node)), source: Boolean(sourceEvidence?.nodes?.[node.id]?.length) });
      const sub = hasSub
        ? `\n          <text data-detail="context" x="${node.cx}" y="${node.y + labelLayout.ys[1]}" class="t-muted" font-size="${sublabelFontSize}" text-anchor="middle">${esc(node.sublabel)}</text>`
        : '';
      const tag = node.tag
        ? `\n        <text data-detail="fine" x="${node.cx}" y="${node.y + labelLayout.ys[hasSub ? 2 : 1]}" class="${accent}" font-size="${tagFontSize}" text-anchor="middle">${esc(node.tag)}</text>`
        : '';
      const stage = asArray(dataflow.stages)[node.stage];
      const context = stage
        ? `${String(node.stage + 1).padStart(2, '0')} / ${stage.label}`
        : i18nText(dataflow.meta.locale, 'node.context.dataflow');
      const brand = renderBrandMark(node, { x: node.x + node.width - 22, y: node.y + 6 });
      const drilldowns = resolveNodeDrilldowns(node);
      const passport = { drilldowns, href: node.href, kind: node.type, sublabel: node.sublabel, tag: node.tag, context, ...brandMetadataFor(node) };
      const mark = drilldowns.length ? `\n          ${renderDrilldownMark(node)}` : '';
      const changeBadge = renderChangeBadge(node, nodeChangeBadgePos(node, { rx: 6, rightInset: brand ? 26 : 0 }));
      const badge = changeBadge ? `\n          ${changeBadge}` : '';
      return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(node.id, node.label, passport, dataflow.meta.locale)}${changeNodeAttrs(changeReview, node)}>
          ${focusNodeTitle(node.label, passport)}
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="6" class="c-mask"/>
          <rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="6" class="${fill}"${animateAttr(dataflow.meta, 'node', nodeSteps.get(node.id))} stroke-width="1.5"/>
          ${renderSemanticSigil(node.type, { icon: node.icon, x: node.x + 6, y: node.y + labelLayout.sigilY, size: labelLayout.sigilSize })}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub ? ' data-detail-anchor=""' : ''} x="${node.x + labelLayout.x}" y="${node.y + labelLayout.ys[0]}" class="t-primary" font-size="${labelFontSize}" font-weight="600" text-anchor="middle">${esc(node.label)}</text>${sub}${tag}${mark}${badge}
        </g>`, drilldowns);
    }

    function flowStrokeWidth(flow) {
      return flow.width || (flow.variant === 'emphasis' ? 1.8 : 1.4);
    }

    function flowMarkerId(flow) {
      const [, marker] = arrowClassMap[flow.variant || 'default'] || arrowClassMap.default;
      return changeMarkerFor(flow, marker, changeReview);
    }

    function renderFlowPath(flow, index) {
      const [cls] = arrowClassMap[flow.variant || 'default'] || arrowClassMap.default;
      const routed = pathFor(flow);
      const strokeWidth = flowStrokeWidth(flow);
      const automatic = resolvedCrossoverFlows.has(flow);
      const edge = `        <path ${focusEdgeAttrs(flow.from, flow.to, flow.label, index, flow.id)}${changeEdgeAttrs(changeReview, flow)} data-composition-points="${routePointsValue(routed.points)}"${automatic ? ' data-composition-crossover="halo"' : ''}${authoredStraightRouteAttrs(flow, routed.points)} d="${routed.d}" class="${cls}"${animateAttr(dataflow.meta, 'edge', index)} stroke-width="${strokeWidth}" marker-end="url(#${flowMarkerId(flow)})"/>`;
      if (!automatic) return edge;
      return `        <g data-graph-role="automatic-crossover" style="--step:${index}">
          <path data-graph-role="automatic-crossover-underlay" d="${routed.d}" fill="none" stroke="var(--mask)" stroke-width="${strokeWidth + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>
${edge}
        </g>`;
    }

    function flowLabelMask(flow, rect) {
      const [lx, ly] = resolvedLabelPoints.get(flow) || labelPoint(flow, pathFor(flow).points);
      const { width, height } = rect || flowLabelSize(flow);
      return { x: lx - width / 2, y: ly - 11, width, height, lx, ly };
    }

    function singleLineFontSize(text, width) {
      // Keep routing and mask dimensions unchanged. Fit the measured
      // caption between two 3.5px insets, using the existing 8px floor.
      const advance = conservativeHeaderTextWidth(text, 1, { bold: true });
      return Math.max(8, Math.min(10, Math.floor((width - 7) * 10 / advance) / 10));
    }

    function renderFlowLabel(flow, index) {
      const rect = resolvedLabelRects.find(rect => rect.relation === flow);
      const { x, y, width, height, lx, ly } = flowLabelMask(flow, rect);
      const lines = rect?.lines;
      const prefix = renderChangeEdgePrefix(flow);
      const labelSize = automaticShowcase && !prefix && !lines && !flow.classification
        ? singleLineFontSize(flow.label, width)
        : 8;
      const text = lines
        ? lines.map((line, i) => `<tspan x="${lx}" dy="${i ? 11 : 0}">${i === 0 ? prefix : ''}${esc(line)}</tspan>`).join('')
        : `${prefix}${esc(flow.label)}`;
      const classification = flow.classification
        ? `\n        <text data-detail="fine" x="${lx}" y="${ly + 11 * (lines?.length || 1)}" class="t-dim" font-size="7" text-anchor="middle">${esc(flow.classification)}</text>`
        : '';
      const clip = flow.classification
        ? readLabelClipAttr({ width, height }, flowLabelSize({ ...flow, classification: '' }, lines))
        : '';
      return `        <g data-detail="context" ${focusEdgeAttrs(flow.from, flow.to, flow.label, index, flow.id)}${changeEdgeAttrs(changeReview, flow)}${clip}>
          <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="4" class="c-mask"/>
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
    const changeMarkers = changeMarkerDefinitions(changeReview);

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

    function renderSvg() {
      ensureAutoLegendFits();
      // Same default-canvas contract as lifecycle: 940x720 is below the 1.55 wide
      // ratio, so without intrinsic-height the desktop Reader can neither narrow
      // nor scroll it and every default dataflow fails the browser gate.
      const readerFit = dataflow.meta?.viewBox ? '' : ' data-reader-fit="intrinsic-height"';
      return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}"${readerFit} ${svgRootAttrs(dataflow.meta, qualityProfile)} data-motion-choreography="stream">
${svgAccessibleText(dataflow.meta, 'dataflow')}
${renderDefinitions(changeMarkers)}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Data Stages -->
${dataflow.stages.map(renderStage).join('\n\n')}

        <!-- Flow paths -->
${asArray(dataflow.flows).map(renderFlowPath).join('\n')}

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

import { componentFill } from '../shared/geometry.mjs';
import { componentText } from '../shared/geometry.mjs';
