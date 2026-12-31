import { rendererEnv } from './renderer-context.mjs';
import { throwDiagnosticError } from './diagnostics.mjs';
import {
  DECLARED_WIDE_READER_RATIO,
  DESKTOP_READER_DIAGRAM_WIDTH,
  MIN_PROJECTED_NODE_TEXT_PX,
  maxWideReaderCanvasWidth,
  meetsDesktopReadabilityFloor,
  minimumReadableSourceTextPx,
  predictedFixedWidthOverflow,
} from './desktop-readability.mjs';
import { rectsOverlap, segmentIntersectsRect } from './geometry.mjs';
import { esc, textUnits } from './utils.mjs';
import { translateMessage } from './i18n.mjs';

const DEFAULT_FONT_SIZE = 8;
const DEFAULT_ITEM_GAP = 22;
const DEFAULT_LINE_GAP = 22;
const DEFAULT_SWATCH_GAP = 8;
const TEXT_ADVANCE_EM = 0.62;
const INTERACTIVE_BADGE_ALLOWANCE = 21;
const STATIC_BADGE_GAP = 4;
const STATIC_BADGE_TRAILING_PAD = 3;
const TITLE_FONT_SIZE = 12;

function staticCountBadgeWidth(count) {
  return Math.max(14, String(count).length * 5 + 8);
}

function entryBadgeAllowance(entry) {
  if (entry.staticCount > 0) {
    return STATIC_BADGE_GAP + staticCountBadgeWidth(entry.staticCount) + STATIC_BADGE_TRAILING_PAD;
  }
  return entry.interactive ? INTERACTIVE_BADGE_ALLOWANCE : 0;
}

// Routing needs the rendered text extent plus the two-pixel clearance
// used by the SVG check, including for long translated headings.
export function legendTitleRoutingRect(x, baseline, locale) {
  const pad = 2;
  const textWidth = textUnits(translateMessage(locale, 'legend.title')) * TITLE_FONT_SIZE * TEXT_ADVANCE_EM;
  return {
    kind: 'title', x: x - pad, y: baseline - TITLE_FONT_SIZE - pad,
    width: Math.max(TITLE_FONT_SIZE, textWidth) + pad * 2,
    height: TITLE_FONT_SIZE * 1.25 + pad * 2,
  };
}

export function relationshipLegendObstacles(relations, { pointsFor, labelRectFor } = {}) {
  const obstacles = [];
  for (const [index, relation] of (Array.isArray(relations) ? relations : []).entries()) {
    const points = typeof pointsFor === 'function' ? pointsFor(relation, index) : [];
    const finitePoints = (Array.isArray(points) ? points : []).filter((point) => (
      Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
    ));
    for (let pointIndex = 0; pointIndex < finitePoints.length - 1; pointIndex += 1) {
      obstacles.push({
        kind: 'relationship-segment',
        start: finitePoints[pointIndex],
        end: finitePoints[pointIndex + 1],
      });
    }
    const labelRect = typeof labelRectFor === 'function' ? labelRectFor(relation, index) : null;
    if (labelRect && [labelRect.x, labelRect.y, labelRect.width, labelRect.height].every(Number.isFinite)) {
      obstacles.push({ kind: 'relationship-label', ...labelRect });
    }
  }
  return obstacles;
}

export function resolveLegend(config, catalog, presentKinds) {
  const mode = config?.mode || 'auto';
  if (mode === 'hidden') return [];
  const present = presentKinds instanceof Set ? presentKinds : new Set(presentKinds || []);
  const overrides = config?.entries || {};

  return catalog.flatMap((catalogEntry) => {
    const override = overrides[catalogEntry.kind] || {};
    const selectedByMode = mode === 'all' || present.has(catalogEntry.kind);
    const visible = override.visible === true || (selectedByMode && override.visible !== false);
    if (!visible) return [];
    return [{
      ...catalogEntry,
      label: override.label || catalogEntry.label,
      present: present.has(catalogEntry.kind),
      interactive: catalogEntry.interactive !== false && present.has(catalogEntry.kind),
    }];
  });
}

export function resolveVisualLegend(config, catalog, items, {
  visualKindOf = (item) => item.type, describeRoles = false,
} = {}) {
  const groups = new Map();
  const mismatchedKinds = new Set();
  for (const item of items || []) {
    const semantic = item?.type;
    const visual = visualKindOf(item);
    if (!visual) continue;
    if (!groups.has(visual)) groups.set(visual, { count: 0, roles: new Set() });
    const group = groups.get(visual);
    group.count += 1;
    group.roles.add(semantic);
    if (semantic && semantic !== visual) {
      mismatchedKinds.add(semantic);
      mismatchedKinds.add(visual);
    }
  }
  const entries = resolveLegend(config, catalog, new Set(groups.keys()));
  return entries.map((entry) => {
    if (!mismatchedKinds.has(entry.kind)) return entry;
    const group = groups.get(entry.kind);
    // Use the catalog's localized names and stable order.
    const roleLabel = describeRoles && group
      ? catalog.filter(({ kind }) => group.roles.has(kind)).map(({ label }) => label).join(' / ')
      : null;
    // Tone overrides decouple rendered palette color from semantic data-node-kind.
    // Emit the exact visual card count statically whenever set membership differs
    // (including equal-count tone swaps) so legend swatches and hover highlights never lie.
    return {
      ...entry,
      interactive: false,
      staticCount: group?.count || 0,
      ...(roleLabel ? { label: roleLabel, roleLabel: true } : {}),
    };
  });
}

// Labels render slightly larger than the layout font size; measure the
// rendered size so a long label cannot run into the next entry.
function renderedLegendFontSize(fontSize) {
  return fontSize < 8 ? fontSize + 0.5 : fontSize + 2;
}

function measuredEntryWidth(entry, renderedFontSize, swatchGap) {
  const swatchWidth = entry.swatchWidth ?? 14;
  return Math.ceil(
    swatchWidth
    + swatchGap
    + textUnits(entry.label) * renderedFontSize * TEXT_ADVANCE_EM
    + entryBadgeAllowance(entry)
    + (entry.trailingWidth ?? 0),
  );
}

// One pure footprint calculation owns both auto-viewBox sizing and final SVG
// placement. Callers must not maintain a second approximation of legend width
// or row count; that would make generated geometry disagree with validation.
export function legendFootprint(entries, {
  width,
  fontSize = DEFAULT_FONT_SIZE,
  itemGap = DEFAULT_ITEM_GAP,
  lineGap = DEFAULT_LINE_GAP,
  swatchGap = DEFAULT_SWATCH_GAP,
  inlineTitleWidth = 0,
} = {}) {
  if (!entries.length) {
    return { measured: [], rows: [], rowCount: 0, minWidth: 0, extraHeight: 0 };
  }
  const renderedFontSize = renderedLegendFontSize(fontSize);
  const measured = entries.map((entry) => ({
    ...entry,
    width: measuredEntryWidth(entry, renderedFontSize, entry.swatchGap ?? swatchGap),
  }));
  const rows = [[]];
  let cursor = inlineTitleWidth;
  for (const entry of measured) {
    const row = rows.at(-1);
    const required = (row.length ? itemGap : 0) + entry.width;
    if (row.length && cursor + required > width) {
      rows.push([entry]);
      cursor = entry.width;
    } else {
      row.push(entry);
      cursor += required;
    }
  }
  return {
    measured,
    rows,
    rowCount: rows.length,
    minWidth: measured.reduce((width, entry) => Math.max(width, entry.width), 0) + inlineTitleWidth,
    extraHeight: (rows.length - 1) * lineGap,
  };
}

export function findReadableLegendAxisWidth({
  axisWidth, canvasOverhead, measureCanvas, sourceTextPx, readerMinimumTextPx, minimumCanvasHeight = 0,
}) {
  let remainingProbes = 12;
  let readableWidth = null;
  const maxReadableCanvasW = maxWideReaderCanvasWidth(sourceTextPx);
  const maxReadableAxisW = maxReadableCanvasW - canvasOverhead;
  const probe = (width) => {
    remainingProbes -= 1;
    return measureCanvas(width);
  };
  const readable = (candidate) => candidate.viewBox.every(Number.isFinite) && candidate.legendFits
    && candidate.viewBox[0] <= maxReadableCanvasW
    && meetsDesktopReadabilityFloor(candidate.viewBox, sourceTextPx, readerMinimumTextPx);

  const canUseWideReader = minimumCanvasHeight <= maxReadableCanvasW / DECLARED_WIDE_READER_RATIO;
  const maxLegacyCanvasW = DESKTOP_READER_DIAGRAM_WIDTH * sourceTextPx / MIN_PROJECTED_NODE_TEXT_PX;
  if (axisWidth <= maxReadableAxisW && (canUseWideReader || axisWidth + canvasOverhead <= maxLegacyCanvasW)) {
    const initial = probe(axisWidth);
    if (readable(initial)) {
      readableWidth = axisWidth;
    } else if (canUseWideReader) {
      // Past the legacy width limit, only a wide canvas can pass. Packing can
      // change with width, so offer only a measured candidate that passes.
      let low = axisWidth + 1;
      let high = maxReadableAxisW;
      while (low <= high && remainingProbes > 0) {
        const mid = Math.floor((low + high) / 2);
        const candidate = probe(mid);
        if (candidate.viewBox[0] > maxReadableCanvasW) {
          high = mid - 1;
        } else if (readable(candidate)) {
          readableWidth = mid;
          high = mid - 1;
        } else {
          low = mid + 1;
        }
      }
    }
  }
  return { readableWidth, probes: 12 - remainingProbes };
}

export function inlineLegendTitleWidth(locale) {
  return Math.ceil(textUnits(translateMessage(locale, 'legend.title')) * 11 * TEXT_ADVANCE_EM) + 18;
}

export function measureLegend(entries, {
  x,
  baselineY,
  width,
  fontSize = DEFAULT_FONT_SIZE,
  itemGap = DEFAULT_ITEM_GAP,
  lineGap = DEFAULT_LINE_GAP,
  swatchGap = DEFAULT_SWATCH_GAP,
  minTitleY = 0,
  fixedViewBox,
  fixedMinimumTextPx,
  qualityProfile,
  canRemoveViewBox,
  verifyFixedHeight,
  onFixedLegendFailure,
  widthRepair,
  obstacles = [],
  unfit = 'error',
  diagramType = 'diagram',
  inlineTitle = false,
  locale,
} = {}) {
  if (!entries.length) return { entries: [], rowCount: 0, titleY: null };
  const inlineTitleWidth = inlineTitle ? inlineLegendTitleWidth(locale) : 0;
  const footprint = legendFootprint(entries, { width, fontSize, itemGap, lineGap, swatchGap, inlineTitleWidth });
  const overflowingEntries = footprint.measured.filter((entry) => entry.width + (inlineTitle ? inlineTitleWidth : 0) > width);
  const [tooWide] = overflowingEntries;
  if (tooWide) {
    if (unfit === 'hide') return null;
    const widestEntry = overflowingEntries.find((entry) => entry.width === footprint.minWidth);
    const repair = widthRepair?.({ entry: tooWide, widestEntry, overflowingEntries, minimumWidth: footprint.minWidth, availableWidth: width });
    const entry = repair?.entry ?? tooWide;
    const message = `[legend/label-too-wide] ${diagramType} legend label for "${entry.kind}" needs ${entry.width}px but only ${width}px is available.`;
    throwDiagnosticError(message, [{
      code: 'legend/label-too-wide',
      severity: 'error',
      message,
      subject: { diagramType, path: `/meta/legend/entries/${entry.kind}/label`, ...repair?.subject },
      evidence: { kind: entry.kind, measuredWidthPx: entry.width, availableWidthPx: width, ...repair?.evidence },
      supportedFixes: repair?.supportedFixes ?? ['shorten the legend label or use a wider viewBox'],
    }]);
  }

  const titleY = inlineTitle ? baselineY - footprint.extraHeight : baselineY - footprint.extraHeight - 20;
  const legendTopY = titleY - (inlineTitle ? 12 : 10);
  // Only callers with a fixed canvas and a bottom-anchored legend opt in.
  // Placing the entire band below real routes also clears a label or segment
  // that the title would otherwise meet at the proposed height.
  function heightRepair(diagnostic) {
    if (!fixedViewBox) return;
    const showcaseQuality = (rendererEnv().ARCHIFY_QUALITY_PROFILE || qualityProfile) === 'showcase';
    let clearTop = minTitleY;
    for (const obstacle of obstacles) {
      const bottom = obstacle.start
        ? Math.max(obstacle.start[1], obstacle.end[1])
        : obstacle.y + obstacle.height;
      clearTop = Math.max(clearTop, bottom + 8);
    }
    const height = Math.ceil(fixedViewBox[1] + (clearTop - legendTopY));
    // The fixed width stays the same. Callers that reflow verify their new fonts.
    const unreadableAtFixedWidth = fixedMinimumTextPx != null
      && fixedMinimumTextPx < minimumReadableSourceTextPx(fixedViewBox[0]);
    const readerOverflow = showcaseQuality && (unreadableAtFixedWidth || predictedFixedWidthOverflow({
      viewBoxWidth: fixedViewBox[0], viewBoxHeight: height, diagramType,
      readerFit: diagramType === 'architecture' ? 'authored-height' : undefined,
    }));
    const offersHeight = !readerOverflow && (!verifyFixedHeight || verifyFixedHeight(height));
    if (offersHeight) {
      diagnostic.supportedFixes.unshift(`If the canvas height can change, set /meta/viewBox to [${fixedViewBox[0]}, ${height}] to place the legend below the content and routes.`);
    } else if (canRemoveViewBox?.()) {
      diagnostic.supportedFixes.unshift('If the canvas dimensions can change, remove /meta/viewBox to fit the content and legend automatically.');
    }
    if (Array.isArray(fixedViewBox)) onFixedLegendFailure?.(diagnostic, { height, offersHeight });
  }

  function throwLegendFailure(diagnostic) {
    // Enrich the single failure before it is normalized and recorded.
    heightRepair(diagnostic);
    throwDiagnosticError(diagnostic.message, [diagnostic]);
  }
  if (legendTopY < minTitleY) {
    if (unfit === 'hide') return null;
    const message = `[legend/vertical-overflow] ${diagramType} legend needs ${footprint.rowCount} rows, which would start at y=${legendTopY} above the available legend band at y=${minTitleY}.`;
    throwLegendFailure({
      code: 'legend/vertical-overflow',
      severity: 'error',
      message,
      subject: { diagramType, path: '/meta/legend' },
      evidence: { rowCount: footprint.rowCount, requiredTopY: legendTopY, availableTopY: minTitleY },
      supportedFixes: ['shorten legend labels, hide nonessential entries, or use a wider viewBox'],
    });
  }

  const positioned = [];
  footprint.rows.forEach((row, rowIndex) => {
    let entryX = x + (inlineTitle && rowIndex === 0 ? inlineTitleWidth : 0);
    const baseline = baselineY - (footprint.rowCount - rowIndex - 1) * lineGap;
    for (const entry of row) {
      positioned.push({ ...entry, x: entryX, baseline, row: rowIndex });
      entryX += entry.width + itemGap;
    }
  });

  const legendRects = [
    { kind: 'title', x, y: legendTopY, width: 48, height: 14 },
    ...positioned.map((entry) => ({
      kind: entry.kind,
      x: entry.x,
      y: entry.baseline - 10,
      width: entry.width,
      height: 14,
    })),
  ];
  const collision = legendRects.find((legendRect) => obstacles.some((obstacle) => (
    Array.isArray(obstacle.start) && Array.isArray(obstacle.end)
      ? segmentIntersectsRect({ start: obstacle.start, end: obstacle.end }, legendRect)
      : rectsOverlap(obstacle, legendRect)
  )));
  if (collision) {
    if (unfit === 'hide') return null;
    const message = `[legend/content-overlap] ${diagramType} legend entry "${collision.kind}" overlaps authored relationship geometry.`;
    throwLegendFailure({
      code: 'legend/content-overlap',
      severity: 'error',
      message,
      subject: { diagramType, path: '/meta/legend' },
      evidence: { legendKind: collision.kind, legendRect: collision },
      supportedFixes: ['shorten or hide legend entries, use a wider viewBox, or move the authored relationship route/label out of the legend band'],
    });
  }

  return {
    entries: positioned,
    rowCount: footprint.rowCount,
    titleY,
    fontSize,
  };
}

// `labelClass`/`labelWeight` let a renderer state that its legend labels are
// the same ink and weight as the value they describe; both default to the
// shared presentation, so callers that pass nothing keep their exact bytes.
export function renderLegend({ entries, layout, renderSwatch, locale, labelClass = 't-muted', labelWeight = 500 }) {
  if (!entries.length) return '';
  const measured = measureLegend(entries, { ...layout, locale });
  if (!measured) return '';
  const hasInteractiveEntries = measured.entries.some((entry) => entry.interactive);
  const renderedFontSize = renderedLegendFontSize(measured.fontSize);
  const rootAttributes = hasInteractiveEntries ? ' data-legend="" data-legend-bridge=""' : ' data-legend=""';
  // Keep any full-width footer divider OUTSIDE <g data-legend> so the legend
  // bounding box stays strictly around its text/swatches and never collides
  // with the viewer's bottom-right floating dock.
  const divider = layout.inlineTitle
    ? `        <line x1="${layout.x}" y1="${measured.titleY - 28}" x2="${layout.x + layout.width}" y2="${measured.titleY - 28}" class="grid-footer-rule"/>\n`
    : '';
  const titleCls = layout.inlineTitle ? 't-muted' : 't-primary';
  const parts = [
    `${divider}        <g${rootAttributes}>`,
    `          <text x="${layout.x}" y="${measured.titleY}" class="${titleCls}" font-size="${TITLE_FONT_SIZE}" font-weight="650">${esc(translateMessage(locale, 'legend.title'))}</text>`,
  ];

  for (const entry of measured.entries) {
    const interactive = entry.interactive
      ? ` data-legend-kind="${esc(entry.kind)}" data-legend-label="${esc(entry.label)}"`
      : '';
    const labelX = entry.x + (entry.swatchWidth ?? 14) + (entry.swatchGap ?? DEFAULT_SWATCH_GAP);
    let staticBadge = '';
    if (entry.staticCount > 0) {
      const countText = String(entry.staticCount);
      const labelTextWidth = Math.ceil(textUnits(entry.label) * renderedFontSize * 0.54);
      const badgeW = staticCountBadgeWidth(entry.staticCount);
      const badgeX = labelX + labelTextWidth + STATIC_BADGE_GAP;
      const badgeY = entry.baseline - 10;
      staticBadge = `\n            <g class="legend-static-badge" data-legend-static-count="${countText}" aria-hidden="true"><rect x="${badgeX}" y="${badgeY}" width="${badgeW}" height="14" rx="7" fill="rgba(148,163,184,0.14)" stroke="rgba(148,163,184,0.28)" stroke-width="0.75"/><text x="${(badgeX + badgeW / 2).toFixed(1)}" y="${entry.baseline - 0.5}" class="t-muted" font-size="9" font-weight="600" text-anchor="middle">${countText}</text></g>`;
    }
    parts.push(`          <g data-legend-semantic-kind="${esc(entry.kind)}"${interactive} data-legend-x="${entry.x}" data-legend-baseline="${entry.baseline}" data-legend-width="${entry.width}">`);
    parts.push(`            ${renderSwatch(entry)}`);
    parts.push(`            <text x="${labelX}" y="${entry.baseline}" class="${labelClass}" font-size="${renderedFontSize}" font-weight="${labelWeight}">${esc(entry.label)}</text>${staticBadge}`);
    parts.push('          </g>');
  }
  parts.push('        </g>');
  return parts.join('\n');
}
