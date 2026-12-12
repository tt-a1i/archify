import { rendererEnv } from '../shared/renderer-context.mjs';
import { layout } from './architecture-boundaries.mjs';
import {
  readerMinimumTextPx, minimumArchitectureSourceTextPx, hasAutomaticRouteGeometry, routeMarkerScale,
  connectionLabelTextFit, componentBrandY, componentTextRows,
} from './architecture-composition.mjs';
import { esc, renderDefinitions, renderSemanticSigil } from '../shared/utils.mjs';
import { NODE_CARD_ATTR, nodeCardStyle } from '../shared/node-card-style.mjs';
import {
  animateAttr,
  focusEdgeAttrs,
  focusNodeAttrs,
  focusNodeTitle,
  renderDrilldownMark,
  resolveNodeDrilldowns,
  wrapSingleChildAnchor,
  svgAccessibleText,
  svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import { componentBox, boundaryBox, connectionPath } from '../shared/layout-report.mjs';
import { withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { relationshipLegendObstacles, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { brandMetadataFor, renderBrandMark } from '../shared/brand-marks.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import {
  changeEdgeAttrs,
  changeFrameAttrs,
  changeMarkerDefinitions,
  changeMarkerFor,
  changeMarkerTone,
  changeNodeAttrs,
  centredTextBox,
  frameChangeBadgePos,
  nodeChangeBadgePos,
  renderChangeBadge,
  renderChangeEdgePrefix,
  renderChangeLegendSwatch,
} from '../shared/change-marks.mjs';
import { routeStrokeWidth } from './routing.mjs';
import {
  asArray,
  routePointsValue,
  authoredStraightRouteAttrs,
  componentFill,
  componentText,
  arrowClassMap,
  edgeLabelAccent,
} from '../shared/geometry.mjs';

export function createArchitectureOutput({
  arch, auto, composition, components, connections, labelBoxes, pathFor,
  changeReview, componentSteps, architectureLegendEntries, grid, automaticPositions,
  countRoutedPlacementCandidates, discoverFixes,
  compileArchitecture, architectureLegendLayout,
}) {
  const { titles: { boundaries }, labels: connectionLabels, viewBox } = composition;

  function connectionLabelBox(conn) {
    return labelBoxes.get(conn);
  }

  function componentContext(component) {
    const scopes = boundaries
      .filter((boundary) => asArray(boundary.wraps).includes(component.id))
      .sort((a, b) => (b.width * b.height) - (a.width * a.height))
      .map((boundary) => boundary.label);
    return scopes.length ? scopes.join(' › ') : i18nText(arch.meta.locale, 'node.context.architecture');
  }

  function buildLayoutReport() {
    const labels = connectionLabels.map((rect) => ({
      text: rect.label,
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: 14,
      labelAt: [Math.round(rect.lx), Math.round(rect.ly)],
    }));
    return {
      ok: true,
      diagram_type: 'architecture',
      layout: grid ?? { mode: automaticPositions ? 'auto' : 'free' },
      ...(automaticPositions ? {
        routedPlacementCandidates: countRoutedPlacementCandidates(),
      } : {}),
      viewBox,
      components: [...components.values()].map(componentBox),
      boundaries: boundaries.map(boundaryBox),
      connections: asArray(arch.connections)
        .filter((conn) => components.has(conn.from) && components.has(conn.to))
        .map((conn) => {
          const routed = pathFor(conn);
          const box = connectionLabelBox(conn);
          return connectionPath(conn, routed, box ? [box.lx, box.ly] : null);
        }),
      labels,
    };
  }

  function renderBoundaryFrame(b, index) {
    const cls = b.kind === 'security-group' ? 'c-security-group' : 'c-region';
    const rx = b.kind === 'security-group' ? 8 : 12;
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="${esc(b.kind || 'boundary')}" data-composition-frame-id="${index}" data-composition-frame-label="${esc(b.label)}"${changeFrameAttrs(changeReview, b)} x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${rx}" class="${cls}" stroke-width="1"/>`;
  }

  function renderBoundaryLabel(b, index) {
    const labelCls = b.kind === 'security-group' ? 't-security' : 't-cloud';
    const rx = b.kind === 'security-group' ? 8 : 12;
    const badge = renderChangeBadge(b, frameChangeBadgePos(b.title, {
      maxRight: b.x + b.width - layout.boundaryLabelFrameInset,
      fallback: nodeChangeBadgePos(b, { rx }),
    }));
    return `        <g data-graph-role="structural-frame-label" data-composition-frame-id="${index}" data-composition-frame-kind="${esc(b.kind || 'boundary')}" data-composition-frame-label="${esc(b.label)}"${changeFrameAttrs(changeReview, b)}>
          <rect data-graph-role="structural-frame-label-mask" x="${b.title.x}" y="${b.title.y}" width="${b.title.width}" height="${b.title.height}" rx="3" class="c-mask"/>
          <text data-boundary-label="" x="${b.title.x + 4}" y="${b.title.y + b.title.baselineOffset}" class="${labelCls}" font-size="${b.title.fontSize}" font-weight="600">${esc(b.label)}</text>${badge ? `\n          ${badge}` : ''}
        </g>`;
  }

  function connectionMarker(conn, index, definitions) {
    const [, fallback] = arrowClassMap[conn.variant || 'default'] || arrowClassMap.default;
    const marker = changeMarkerFor(conn, fallback, changeReview);
    const stroke = routeStrokeWidth(conn);
    const scale = routeMarkerScale(pathFor(conn).points, stroke);
    if (scale === stroke) return marker;
    const id = `arrowhead-bounded-${index}`;
    const tone = changeMarkerTone(marker);
    definitions.push(`
          <marker id="${id}" markerUnits="userSpaceOnUse" viewBox="0 0 10 7" markerWidth="${10 * scale}" markerHeight="${7 * scale}" refX="9" refY="3.5" orient="auto">
            <polygon points="0 0, 10 3.5, 0 7" class="m-${tone}" />
          </marker>`);
    return id;
  }

  function renderConnectionPath(conn, index, marker) {
    const [cls] = arrowClassMap[conn.variant || 'default'] || arrowClassMap.default;
    const routed = pathFor(conn);
    const strokeWidth = routeStrokeWidth(conn);
    const automaticRoute = hasAutomaticRouteGeometry(conn);
    const underlay = automaticRoute
      ? `          <path data-graph-role="automatic-crossover-underlay" d="${routed.d}" fill="none" stroke="var(--mask)" stroke-width="${strokeWidth + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>\n`
      : '';
    const crossover = automaticRoute
      ? ` data-composition-crossover="halo"${conn.labelAt ? '' : ' data-composition-independent="true"'}` : '';
    const edge = `        <path ${focusEdgeAttrs(conn.from, conn.to, conn.label, index, conn.id)}${changeEdgeAttrs(changeReview, conn)} data-composition-points="${routePointsValue(routed.points)}"${crossover}${authoredStraightRouteAttrs(conn, routed.points)} d="${routed.d}" class="${cls}"${animateAttr(arch.meta, 'edge', index)} stroke-width="${strokeWidth}" marker-end="url(#${marker})"/>`;
    if (!automaticRoute) return edge;
    // The wrapper is presentation-only: viewer state remains on the one semantic
    // edge, while CSS can keep its preceding mask underlay at the same opacity.
    return `        <g data-graph-role="automatic-crossover" style="--step:${index}">\n${underlay}${edge.replace(/^        /, '          ')}\n        </g>`;
  }

  function renderConnectionLabel(conn, index) {
    const box = connectionLabelBox(conn);
    if (!box) return '';
    const label = conn.label;
    const { fontSize, fit } = connectionLabelTextFit(conn, box.width);
    const weight = fontSize > 8 ? ' font-weight="500"' : '';
    return `        <g data-detail="context" ${focusEdgeAttrs(conn.from, conn.to, conn.label, index, conn.id)}${changeEdgeAttrs(changeReview, conn)}>
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="3" class="c-mask"/>
          <text x="${box.lx}" y="${box.ly}" class="${edgeLabelAccent(conn.variant)}" font-size="${fontSize}"${weight}${fit} text-anchor="middle">${renderChangeEdgePrefix(conn)}${esc(label)}</text>
        </g>`;
  }

  function renderComponent(c) {
    const fill = componentFill[c.type] || 'c-external';
    const accent = componentText[c.type] || 't-muted';
    const drilldowns = resolveNodeDrilldowns(c);
    const { rows, compact } = componentTextRows(c, drilldowns);
    const hasSub = Boolean(rows.sublabel);
    const sub = hasSub
      ? `\n        <text data-detail="context" x="${c.x + rows.sublabel.x}" y="${c.y + rows.sublabel.y}" class="t-muted" font-size="${rows.sublabel.font}" text-anchor="middle">${esc(c.sublabel)}</text>`
      : '';
    const tag = rows.tag
      ? `\n        <text data-detail="fine" x="${c.x + rows.tag.x}" y="${c.y + rows.tag.y}" class="${accent}" font-size="${rows.tag.font}" text-anchor="middle">${esc(c.tag)}</text>`
      : '';
    const brandYInset = componentBrandY(c.height);
    const brand = renderBrandMark(c, { x: c.x + c.width - 22, y: c.y + brandYInset });
    // drilldowns / href 简写一并解析：单目标会包 <a> + 角标，多目标只写 Passport 属性
    const passport = { kind: c.type, sublabel: c.sublabel, tag: c.tag, context: componentContext(c), drilldowns, href: c.href, ...brandMetadataFor(c) };
    const mark = drilldowns.length ? `\n          ${renderDrilldownMark(c)}` : '';
    // Compact rows can reach the top edge. Leave room for the badge outside
    // the card, including the taller labeled version used in PR exports.
    let badgeY = c.y;
    if (compact && c.y >= 20) badgeY -= 9;
    else if (compact && c.y + c.height + 20 <= viewBox[1]) badgeY += c.height + 9;
    const textBoxes = [
      centredTextBox(c.x + rows.title.x, c.y + rows.title.y, rows.title.font, c.label),
      hasSub && centredTextBox(c.x + rows.sublabel.x, c.y + rows.sublabel.y, rows.sublabel.font, c.sublabel),
      rows.tag && centredTextBox(c.x + rows.tag.x, c.y + rows.tag.y, rows.tag.font, c.tag),
    ];
    const badgePosition = nodeChangeBadgePos({ ...c, y: badgeY }, { rx: 8, rightInset: brand ? 26 : 0, avoid: badgeY === c.y ? textBoxes : null });
    const changeBadge = renderChangeBadge(c, badgePosition);
    const badge = changeBadge ? `\n          ${changeBadge}` : '';
    return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(c.id, c.label, passport, arch.meta.locale)}${changeNodeAttrs(changeReview, c)}>
          ${focusNodeTitle(c.label, passport)}
          <rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="8" class="c-mask"/>
          <rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="8" class="${fill}"${animateAttr(arch.meta, 'node', componentSteps.get(c.id))} stroke-width="1.5"/>
          ${renderSemanticSigil(c.type, { icon: c.icon, x: c.x + 6, y: c.y + 6 })}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub && !compact ? ' data-detail-anchor=""' : ''} x="${c.x + rows.title.x}" y="${c.y + rows.title.y}" class="t-primary" font-size="${rows.title.font}" font-weight="600" text-anchor="middle">${esc(c.label)}</text>${sub}${tag}${mark}${badge}
        </g>`, drilldowns);
  }

  function renderLegend(onFixedLegendFailure) {
    const obstacles = relationshipLegendObstacles(arch.connections, {
      pointsFor: (connection) => pathFor(connection).points,
      labelRectFor: connectionLabelBox,
    });
    // A taller fixed canvas can move inferred boxes and reroute their links.
    const reflowAutoPositions = auto && arch.components.some(component => !component.pos);
    const verifyFixedHeight = discoverFixes && arch.meta?.viewBox && reflowAutoPositions ? (height) => {
      const maxComponentsForLegendHeightProbe = 24;
      const maxConnectionsForLegendHeightProbe = 48;
      if (arch.components.length > maxComponentsForLegendHeightProbe
          || connections.length > maxConnectionsForLegendHeightProbe) return false;
      try {
        return withIsolatedDiagnosticRecording(() => {
          const proposal = compileArchitecture(
            { ...arch, meta: { ...arch.meta, viewBox: [viewBox[0], height] } }, { discoverFixes: false },
          );
          return proposal.hasValidFixedLegendLayout();
        });
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
        return false;
      }
    } : undefined;
    return renderResolvedLegend({
      entries: architectureLegendEntries,
      locale: arch.meta.locale,
      layout: {
        ...architectureLegendLayout(composition, obstacles),
        fixedMinimumTextPx: arch.meta?.viewBox && !reflowAutoPositions ? minimumArchitectureSourceTextPx(composition) : undefined,
        verifyFixedHeight,
        onFixedLegendFailure,
      },
      renderSwatch: (entry) => renderChangeLegendSwatch(entry)
        || `<rect x="${entry.x}" y="${entry.baseline - 9}" width="16" height="10" rx="2.5" class="${componentFill[entry.kind] || 'c-external'}" stroke-width="1"/>`,
    });
  }

  function renderSvg(onFixedLegendFailure) {
    const markerDefinitions = [changeMarkerDefinitions(changeReview)];
    const paths = connections.map((conn, index) =>
      renderConnectionPath(conn, index, connectionMarker(conn, index, markerDefinitions)));
    // An automatic architecture canvas is compiler-measured geometry. Let the
    // Reader spend the real desktop height budget on it, including when an
    // outer route makes the canvas taller than the ordinary wide-diagram
    // threshold. Authored viewBoxes keep their geometry and existing Reader width policy;
    // their declared height may use readable document scrolling without reflow.
    const readerFit = arch.meta?.viewBox
      ? ' data-diagram-type="architecture" data-reader-fit="authored-height"'
      : ' data-reader-fit="intrinsic-height"';
    // A complete repository architecture is allowed to use normal page scroll;
    // keep its common-desktop text at a comfortable reading size instead of
    // shrinking a semantically rich graph to the universal emergency floor.
    const readerMinimumText = arch.meta?.viewBox ? '' : ` data-reader-min-text="${readerMinimumTextPx}"`;
    const readerPrimaryText = arch.meta?.viewBox ? '' : ' data-reader-primary-text="14"';
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(arch.meta, undefined, rendererEnv().ARCHIFY_QUALITY_PROFILE)} ${NODE_CARD_ATTR}${readerFit}${readerMinimumText}${readerPrimaryText}>
${svgAccessibleText(arch.meta, 'architecture')}
${renderDefinitions(markerDefinitions.join(''))}
${nodeCardStyle()}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Boundaries (behind everything) -->
${boundaries.map(renderBoundaryFrame).join('\n\n')}

        <!-- Connection paths (before components for correct z-order) -->
${paths.join('\n')}

        <!-- Components -->
${[...components.values()].map(renderComponent).join('\n\n')}

        <!-- Connection labels -->
${asArray(arch.connections).map(renderConnectionLabel).join('\n')}

        <!-- Boundary labels (foreground masks keep routes out of titles) -->
${boundaries.map(renderBoundaryLabel).join('\n\n')}

        <!-- Legend -->
${renderLegend(onFixedLegendFailure)}
      </svg>`;
  }

  return { buildLayoutReport, renderSvg, renderLegend };
}
