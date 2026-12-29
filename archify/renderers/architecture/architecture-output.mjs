import { edgeCaptionText } from '../shared/wrapped-lines.mjs';
import { fitCardText } from '../shared/text-fit.mjs';
import { ARCHITECTURE_TEXT_FLOOR, readingCard, readingFonts } from './architecture-reading.mjs';
import { automaticGeometry } from './layered-placement.mjs';
import { DESKTOP_READER_DIAGRAM_WIDTH, DESKTOP_READABILITY_VIEWPORT } from '../shared/desktop-readability.mjs';
import { renderNodeCard } from '../shared/node-card.mjs';
import { rendererContext, rendererEnv } from '../shared/renderer-context.mjs';
import { boundaryRadius, layout } from './architecture-boundaries.mjs';
import {
  readerMinimumTextPx, meetsDesktopTextFloor, minimumArchitectureSourceTextPx, hasAutomaticRouteGeometry, routeMarkerScale,
  connectionLabelTextFit, componentTextRows,
} from './architecture-composition.mjs';
import { esc, renderDefinitions } from '../shared/utils.mjs';
import {
  chevronMarkerShape, connectorJunctions, edgeLabelPillAttrs, markerTone, portDotRoutes, portMarkerAttr,
  renderConnectorJunctions,
} from '../shared/connector-style.mjs';
import { NODE_CARD_ATTR, GRID_CRAFT_ATTR, nodeCardStyle, adaptiveGridStyle } from '../shared/node-card-style.mjs';
import {
  animateAttr,
  focusEdgeAttrs,
  svgAccessibleText,
  svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import {
  componentBox, boundaryBox, connectionPath, LAYOUT_V2_CONTRACT, normalizeLayoutFormat, parseLayoutFormatArg,
} from '../shared/layout-report.mjs';
import { withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { relationshipLegendObstacles, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import {
  changeEdgeAttrs,
  changeFrameAttrs,
  changeMarkerDefinitions,
  changeMarkerFor,
  changeMarkerTone,
  frameChangeBadgePos,
  nodeChangeBadgePos,
  renderChangeBadge,
  renderChangeLegendSwatch,
} from '../shared/change-marks.mjs';
import { routeStrokeWidth } from './routing.mjs';
import {
  asArray,
  routePointsValue,
  authoredStraightRouteAttrs,
  componentFill,
  nodeVisualKind,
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
  const adaptiveGrid = Boolean(grid?.columns);
  const studioCraft = adaptiveGrid || (
    grid?.mode === 'grid'
    && !arch.meta?.viewBox
    && !asArray(arch.components).some(c => c.pos !== undefined)
    && ['cellW', 'cellH', 'gapX', 'gapY'].some(key => arch.layout?.[key] === undefined)
  );
  const toneRegions = grid && (studioCraft || boundaries.filter(b => b.kind === 'region').length > 1);
  function regionTone(b) {
    if (!toneRegions || b.kind !== 'region') return '';
    const types = b.wraps.map(id => nodeVisualKind(components.get(id)));
    const majority = types.length / 2;
    const tone = types.filter(type => type === 'database').length > majority ? 'database'
      : types.filter(type => type === 'external' || type === 'messagebus').length > majority ? 'external'
        : types.filter(type => type === 'frontend').length > majority ? 'frontend'
          : types.filter(type => type === 'security').length > majority ? 'security'
            : 'cloud';
    return ` data-frame-tone="${tone}"`;
  }

  // Keep failing authored geometry intact for the projection diagnostic
  // and its repair receipt, including the exact text owner and advance.
  const fixed = Boolean(arch.meta?.viewBox);
  const fonts = (!auto && !grid?.columns) || fixed && !meetsDesktopTextFloor(composition, null)
    ? null : readingFonts(viewBox, { fixed });
  // On wide grids the card font can exceed the measured role label width.
  const scaleLegend = fonts && !architectureLegendEntries.some(entry => entry.roleLabel);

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

  function buildLayoutReportV2({ ok = true, diagnostics = [], qualityProfile } = {}) {
    const resolvedQuality = qualityProfile
      ?? rendererEnv().ARCHIFY_QUALITY_PROFILE
      ?? arch.meta?.quality_profile
      ?? 'standard';
    const layout_meta = grid
      ? {
          mode: 'grid',
          grid: {
            cols: grid.cols,
            ...(grid.columns ? { origin: grid.origin, columns: grid.columns, rows: grid.rows } : {}),
            ...(grid.cellW !== undefined ? { cellW: grid.cellW } : {}),
            ...(grid.cellH !== undefined ? { cellH: grid.cellH } : {}),
            ...(grid.gapX !== undefined ? { gapX: grid.gapX } : {}),
            ...(grid.gapY !== undefined ? { gapY: grid.gapY } : {}),
          },
        }
      : { mode: automaticPositions ? 'auto' : 'free' };
    const nodes = [...components.values()].map((c) => ({
      id: c.id,
      external_id: String(c.external_id ?? c.externalId ?? c.id),
      kind: c.type,
      label: c.label,
      ...(c.sublabel !== undefined ? { sublabel: c.sublabel } : {}),
      ...(c.tag !== undefined ? { tag: c.tag } : {}),
      // Preserve exact finite geometry so fractional node borders align with edge points.
      x: c.x,
      y: c.y,
      width: c.width,
      height: c.height,
      ...(Number.isInteger(c.row) ? { row: c.row } : {}),
      ...(Number.isInteger(c.col) ? { col: c.col } : {}),
      ...(c.change ? { change: c.change } : {}),
      ...(Array.isArray(c.sources) ? { sources: c.sources } : {}),
    }));
    const usedGroupIds = new Set(boundaries.filter(b => b.id !== undefined).map(b => String(b.id)));
    const groups = boundaries.map((b, index) => {
      let id;
      if (b.id !== undefined) {
        id = String(b.id);
      } else {
        const prefix = b.kind || 'boundary';
        let suffix = index;
        id = `${prefix}-${suffix}`;
        while (usedGroupIds.has(id)) {
          suffix += 1;
          id = `${prefix}-${suffix}`;
        }
        usedGroupIds.add(id);
      }
      return {
        id,
        external_id: String(b.external_id ?? b.externalId ?? id),
        kind: b.kind || 'boundary',
        label: b.label,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        member_ids: asArray(b.wraps).map(String),
        ...(b.title ? {
          title_rect: {
            x: b.title.x,
            y: b.title.y,
            width: b.title.width,
            height: b.title.height,
          },
        } : {}),
      };
    });
    const edgeIdCounts = new Map();
    const edges = asArray(arch.connections)
      .filter((conn) => components.has(conn.from) && components.has(conn.to))
      .map((conn) => {
        const routed = pathFor(conn);
        const box = connectionLabelBox(conn);
        const hasAuthoredId = conn.id !== undefined && conn.id !== null && conn.id !== '';
        const baseId = hasAuthoredId ? String(conn.id) : `${conn.from}->${conn.to}`;
        const seen = edgeIdCounts.get(baseId) ?? 0;
        edgeIdCounts.set(baseId, seen + 1);
        const id = seen === 0 ? baseId : `${baseId}#${seen}`;
        const hasExternalId = conn.external_id !== undefined && conn.external_id !== null && conn.external_id !== '';
        const hasLegacyExternalId = conn.externalId !== undefined && conn.externalId !== null && conn.externalId !== '';
        const external_id = hasExternalId
          ? String(conn.external_id)
          : (hasLegacyExternalId ? String(conn.externalId) : (hasAuthoredId ? baseId : id));
        return {
          id,
          external_id,
          from: conn.from,
          to: conn.to,
          variant: conn.variant ?? 'default',
          ...(conn.label !== undefined && conn.label !== null ? { label: conn.label } : {}),
          // Preserve exact floating-point port coordinates for native rendering and repair.
          points: routed.points.map(([x, y]) => [x, y]),
          ...(box ? {
            label_rect: {
              x: box.x,
              y: box.y,
              width: box.width,
              height: box.height,
              anchor: [box.lx, box.ly],
            },
          } : {}),
          ...(conn.change ? { change: conn.change } : {}),
        };
      });
    return {
      contract: LAYOUT_V2_CONTRACT,
      ok,
      diagram_type: 'architecture',
      quality_profile: resolvedQuality,
      viewBox,
      layout_meta,
      nodes,
      groups,
      edges,
      diagnostics,
    };
  }

  function buildLayoutReport(options = {}) {
    const optionFormat = options?.format !== undefined
      ? normalizeLayoutFormat(options.format, 'options.format')
      : undefined;
    const runtimeArgv = (rendererContext() ?? (typeof process !== 'undefined' ? process : undefined))?.argv;
    const argvFormat = parseLayoutFormatArg(runtimeArgv);
    const rawEnvFormat = rendererEnv()?.ARCHIFY_LAYOUT_FORMAT;
    const envFormat = rawEnvFormat !== undefined
      ? normalizeLayoutFormat(rawEnvFormat, 'ARCHIFY_LAYOUT_FORMAT')
      : undefined;
    const requestedFormat = optionFormat ?? argvFormat ?? envFormat ?? 'v1';
    if (requestedFormat === 'v2') {
      return buildLayoutReportV2(options);
    }
    const labels = connectionLabels.map((rect) => ({
      text: rect.label,
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: rect.height,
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
    const rx = boundaryRadius(b);
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="${esc(b.kind || 'boundary')}" data-composition-frame-id="${index}" data-composition-frame-label="${esc(b.label)}"${b.id !== undefined ? ` data-boundary-id="${esc(b.id)}"` : ''}${regionTone(b)}${changeFrameAttrs(changeReview, b)} x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${rx}" class="${cls}" stroke-width="1"/>`;
  }

  function renderBoundaryLabel(b, index) {
    const labelCls = b.kind === 'security-group' ? 't-security' : 't-cloud';
    const rx = boundaryRadius(b);
    const straddles = Boolean(b.title.straddlesTop);
    const badge = renderChangeBadge(b, frameChangeBadgePos(b.title, {
      maxRight: b.x + b.width - layout.boundaryLabelFrameInset,
      fallback: nodeChangeBadgePos(b, { rx }),
    }));
    const x = straddles ? b.title.x + b.title.width / 2 : b.title.x + 4;
    const anchor = straddles ? ' text-anchor="middle"' : '';
    const lineCount = b.title.lines?.length ?? 1;
    const maxFont = Math.max(b.title.fontSize, Math.floor((b.title.height / lineCount / 1.3) * 10) / 10);
    const font = Math.min(Math.max(b.title.fontSize, fonts?.region ?? 0), maxFont);
    const leading = fonts ? Math.min(Math.ceil(font * 1.3), b.title.height / lineCount) : b.title.lineHeight;
    // Keep the painted mask inside the clearance-checked title box so reader
    // scaling never grows over a route verified by finishFrameTitles.
    const height = b.title.height;
    const top = b.title.y;
    const baseline = fonts || straddles ? top + (height - leading * (lineCount - 1)) / 2 + font * 0.35
      : top + b.title.baselineOffset;
    const fitPad = straddles ? 20 : 8;
    const fit = text => {
      if (font === b.title.fontSize) return '';
      const { length } = fitCardText(text, b.title.width - fitPad, font, font);
      return length ? ` textLength="${length}" lengthAdjust="spacingAndGlyphs"` : '';
    };
    const label = b.title.lines
      ? b.title.lines.map((line, i) => `<tspan x="${x}" dy="${i ? leading : 0}"${fit(line)}>${esc(line)}</tspan>`).join('')
      : esc(b.label);
    const maskRx = straddles ? 8 : 3;
    return `        <g data-graph-role="structural-frame-label" data-composition-frame-id="${index}" data-composition-frame-kind="${esc(b.kind || 'boundary')}" data-composition-frame-label="${esc(b.label)}"${b.id !== undefined ? ` data-boundary-id="${esc(b.id)}"` : ''}${regionTone(b)}${changeFrameAttrs(changeReview, b)}>
          <rect data-graph-role="structural-frame-label-mask" x="${b.title.x}" y="${top}" width="${b.title.width}" height="${height}" rx="${maskRx}" class="c-mask"/>
          <text data-boundary-label="" x="${x}" y="${baseline}" class="${labelCls}" font-size="${font}"${anchor}${b.title.lines ? '' : fit(b.label)} font-weight="600">${label}</text>${badge ? `\n          ${badge}` : ''}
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
            ${chevronMarkerShape(tone)}
          </marker>`);
    return id;
  }

  function renderConnectionPath(conn, index, marker, ports) {
    const [cls] = arrowClassMap[conn.variant || 'default'] || arrowClassMap.default;
    const routed = pathFor(conn);
    const strokeWidth = routeStrokeWidth(conn);
    const automaticRoute = hasAutomaticRouteGeometry(conn);
    const underlay = automaticRoute
      ? `          <path data-graph-role="automatic-crossover-underlay" d="${routed.d}" fill="none" stroke="var(--mask)" stroke-width="${strokeWidth + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>\n`
      : '';
    const crossover = automaticRoute
      ? ` data-composition-crossover="halo"${conn.labelAt ? '' : ' data-composition-independent="true"'}` : '';
    const edge = `        <path ${focusEdgeAttrs(conn.from, conn.to, conn.label, index, conn.id)}${changeEdgeAttrs(changeReview, conn)} data-composition-points="${routePointsValue(routed.points)}"${crossover}${authoredStraightRouteAttrs(conn, routed.points)} d="${routed.d}" class="${cls}"${animateAttr(arch.meta, 'edge', index)} stroke-width="${strokeWidth}"${portMarkerAttr(ports, index, changeMarkerFor(conn, (arrowClassMap[conn.variant || 'default'] || arrowClassMap.default)[1], changeReview))} marker-end="url(#${marker})"/>`;
    if (!automaticRoute) return edge;
    // The wrapper is presentation-only: viewer state remains on the one semantic
    // edge, while CSS can keep its preceding mask underlay at the same opacity.
    return `        <g data-graph-role="automatic-crossover" style="--step:${index}">\n${underlay}${edge.replace(/^        /, '          ')}\n        </g>`;
  }

  function renderConnectionLabel(conn, index) {
    const box = connectionLabelBox(conn);
    if (!box) return '';
    const { fontSize, fit } = connectionLabelTextFit(conn, box.width, box.parts, box.leading, { spacious: adaptiveGrid });
    const weight = fontSize > 8 ? ' font-weight="500"' : '';
    const multiline = box.parts?.length > 1;
    // On a multi-line label a semicircular end would cut behind the
    // first and last rows. Keep a full capsule on single-line grid pills.
    const pill = edgeLabelPillAttrs(
      adaptiveGrid ? (multiline ? 16 : box.height) : (multiline ? (box.leading ? 22 : 14) : box.height),
      conn.variant,
    );
    const textY = adaptiveGrid && !multiline ? box.y + box.height / 2 + fontSize * 0.35 : box.ly;
    return `        <g data-detail="context" ${focusEdgeAttrs(conn.from, conn.to, conn.label, index, conn.id)}${changeEdgeAttrs(changeReview, conn)}>
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${pill.rx}" class="${pill.className}"${multiline ? ' data-pill-multiline=""' : ''}/>
          <text x="${box.lx}" y="${textY}" class="${edgeLabelAccent(conn.variant)}" font-size="${fontSize}"${weight}${fit} text-anchor="middle">${edgeCaptionText(conn, box, box.leading)}</text>
        </g>`;
  }

  const wrappedCards = [...composition.boxes.values()].some(c => c.channelRows);
  function renderComponent(c) {
    const card = componentTextRows(c);
    return renderNodeCard(c, fonts ? readingCard(c, card, fonts) : card, {
      meta: arch.meta, context: componentContext(c), changeReview, animationStep: componentSteps.get(c.id),
      ...(c.spaciousCard ? { rx: 10 } : {}),
    });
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
    const markerDefinitions = [changeMarkerDefinitions(changeReview, { connector: true })];
    const routes = connections.map(conn => pathFor(conn));
    const ports = adaptiveGrid ? new Set() : portDotRoutes(routes);
    const paths = connections.map((conn, index) =>
      renderConnectionPath(conn, index, connectionMarker(conn, index, markerDefinitions), ports));
    const junctions = renderConnectorJunctions(connectorJunctions(connections.map((conn, index) => ({
      key: index, points: routes[index].points,
      tone: markerTone(changeMarkerFor(conn, (arrowClassMap[conn.variant || 'default'] || arrowClassMap.default)[1], changeReview)),
    }))));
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
    const readerMinimumText = arch.meta?.viewBox ? '' : ` data-reader-min-text="${fonts ? ARCHITECTURE_TEXT_FLOOR.detail : readerMinimumTextPx}"`;
    const readerPrimaryText = arch.meta?.viewBox ? '' : ' data-reader-primary-text="14"';
    // A short automatic drawing can share the first screen with its notes.
    // The Reader measures the actual bottom cards and enforces its text floor.
    const fitCards = arch.cards?.length && viewBox[0] <= DESKTOP_READER_DIAGRAM_WIDTH
      && viewBox[1] <= DESKTOP_READABILITY_VIEWPORT.height / 2 && !boundaries.length
      && (rendererEnv().ARCHIFY_QUALITY_PROFILE || arch.meta.quality_profile) === 'showcase' && automaticGeometry(arch)
      ? ' data-reader-fit-cards=""' : '';
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(arch.meta, undefined, rendererEnv().ARCHIFY_QUALITY_PROFILE)} ${NODE_CARD_ATTR}${studioCraft ? ` ${GRID_CRAFT_ATTR}` : ''}${readerFit}${readerMinimumText}${readerPrimaryText}${fitCards}${composition.channelFont || wrappedCards ? ' data-degradation-rung="1"' : ''}>
${svgAccessibleText(arch.meta, 'architecture')}
${renderDefinitions(markerDefinitions.join(''), { connector: true })}
${nodeCardStyle()}${studioCraft ? `\n${adaptiveGridStyle()}` : toneRegions ? `
        <style>
          svg[data-node-ui] [data-frame-tone="database"] { --cloud-stroke: var(--database-stroke); }
          svg[data-node-ui] [data-frame-tone="external"] { --cloud-stroke: var(--messagebus-stroke); }
        </style>` : ''}${scaleLegend ? `
        <style>svg[data-node-ui] [data-legend] text { font-size: ${composition.channelFont ?? fonts.detail}px } svg[data-node-ui] [data-legend] > text { font-size: ${Math.max(fonts.detail, 12)}px }</style>` : ''}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Boundaries (behind everything) -->
${boundaries.map(renderBoundaryFrame).join('\n\n')}

        <!-- Connection paths (before components for correct z-order) -->
${paths.join('\n')}${junctions ? `\n${junctions}` : ''}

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

  return { buildLayoutReport, buildLayoutReportV2, renderSvg, renderLegend };
}
