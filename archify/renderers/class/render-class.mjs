import { identifierLines, lineSpans } from '../shared/wrapped-lines.mjs';
import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderDefinitions, textUnits } from '../shared/utils.mjs';
import { loadDiagram, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import {
  animateAttr,
  focusEdgeAttrs,
  focusNodeAttrs,
  focusNodeTitle,
  svgAccessibleText,
  svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import { duplicateDeclarationDiagnostics, rendererFailure, throwDiagnosticProblems, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addFixedLegendRepair, addReferenceBundles, addVerifiedSceneRepair, applyRepairChanges, oneEditAway, referenceProbe } from '../shared/reference-repair.mjs';
import { svgPathIsOrthogonal } from '../shared/svg-path-analysis.mjs';
import {
  legendFootprint,
  measureLegend,
  relationshipLegendObstacles,
  resolveLegend,
  renderLegend as renderResolvedLegend,
} from '../shared/legend.mjs';
import { nodeTextFit } from '../shared/text-fit.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeEdgeLabelExtraWidth, changeItemAttrs, changeLegendEntries, changeNodeAttrs, changeReviewFor, isChangeMarked, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import { bandedLayout, resolveEntityPos } from '../erd/grid.mjs';
import { compactGridPlacement, needsGridPlacement, offerGridRepair, placementCandidates, selectGridPlan } from '../erd/grid-placement.mjs';
import {
  CONNECTOR_CORNER_CLAMP,
  CONNECTOR_CORNER_RADIUS,
  JUNCTION_DOT_RADIUS,
  JUNCTION_HALO_WIDTH,
  connectorJunctions,
  connectorPath,
  connectorPathSegments,
  edgeLabelPillAttrs,
  renderConnectorJunctions,
} from '../shared/connector-style.mjs';
import {
  anchor,
  asArray,
  cleanAmbiguousCorridorProblems,
  cleanCrossingProblems,
  cleanEndpointSideProblems,
  cleanFlowProblems,
  cleanLabelRouteClearanceProblems,
  cleanRouteRhythmProblems,
  collectAmbiguousCorridors,
  collectArrowheadCollisions,
  collectLabelCanvasOverflow,
  collectLabelRouteClearance,
  collectRouteRhythmIssues,
  componentSeparationOptions,
  isFinitePoint,
  legacyDefaultFromSide,
  legacyDefaultToSide,
  measureLabelObstacleFix,
  normalizeRoutePoints,
  polylineSegments,
  properSegmentIntersection,
  rectsOverlap,
  routeHonorsEndpointSides,
  routePointsValue,
  segmentIntersectsRect,
} from '../shared/geometry.mjs';
import { createRouter, hasAuthoredLabelPlacement } from '../architecture/routing.mjs';
import { canReplanGridRoutes, canSearchGrid, depthOrderedPorts, inspectGridRoutes, resolveGridCrossings } from '../architecture/grid-crossings.mjs';
import { labelFollowsRoute, relationshipsShareEndpoint } from '../architecture/routing-geometry.mjs';
import { branchCorridors } from './branch-corridors.mjs';
import { fallbackLabelRouteDistance, placeAutomaticLabels } from '../shared/automatic-labels.mjs';
import { connectionPath as relationshipPath } from '../shared/layout-report.mjs';
import { drawnPathRectClearance, drawnPathViolatesClearance, pinnedLabelFitsNewRoute, prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import {
  DESKTOP_FIXED_VERTICAL_CHROME_PX, DESKTOP_READABILITY_VIEWPORT, DESKTOP_READER_DIAGRAM_WIDTH,
  meetsDesktopReadabilityFloor, MIN_PROJECTED_NODE_TEXT_PX, predictedFixedWidthOverflow, projectedNodeTextPx,
} from '../shared/desktop-readability.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

let graphemeSegmenter;
const GENERALIZATION = new Set(['inheritance', 'realization']);

const CLASS_CONNECTOR = { radius: CONNECTOR_CORNER_RADIUS, clamp: CONNECTOR_CORNER_CLAMP };
const CLASS_BUS_CONNECTOR = { radius: CONNECTOR_CORNER_RADIUS, clamp: CONNECTOR_CORNER_CLAMP.segment };
const CLASS_BASE_CONNECTOR = { radius: 8, clamp: 0.5 };
const CLASS_CORNER_POLICIES = [CLASS_CONNECTOR, { radius: 10, clamp: CONNECTOR_CORNER_CLAMP }, CLASS_BASE_CONNECTOR];
const CLASS_BUS_CORNER_POLICIES = [
  CLASS_BUS_CONNECTOR,
  { radius: 10, clamp: CONNECTOR_CORNER_CLAMP.segment },
  { radius: 8, clamp: CONNECTOR_CORNER_CLAMP.segment },
];

function compileClass(cd, { template, sourceEvidence, discoverFixes = true, cells, headerGrowth, compactGap, foldLabels = false }) {
  const locale = cd.meta.locale;
  const qualityProfile = rendererEnv().ARCHIFY_QUALITY_PROFILE || cd.meta?.quality_profile;
  const readerMinimumTextPx = 7.5;
  const RELATIONSHIP_STROKE_WIDTH = 1.5;
  // Ports on one side closer than the tallest glyph would merge two markers.
  const MARKER_HEIGHT = 16;

  // The grid is always on: a type without `pos` is placed by its row/col cell.
  // Gaps are wider than the ERD's because a relationship here carries a marker
  // at one end and usually a label, and both need a corridor to sit in.
  const grid = {
    origin: [32, 40],
    gapX: compactGap ?? 128,
    gapY: 84,
    typeW: 180,
    typeMaxW: 300,
    ...(cd.layout || {}),
  };

  const layout = {
    margin: 24,
    legendH: 34,
    padX: 12,
    headerH: 44,
    headerPlainH: 34,
    nameFont: 13.5,
    stereotypeFont: 9.5,
    memberFont: 11,
    memberChangeBadgeFont: 9,
    rowH: 20,
    compartmentPad: 5,
    minRelationshipLength: 28,
  };

  // ---- Type kinds --------------------------------------------------------------
  // The kind owns the box's colour family and its header keyword. A plain class
  // carries no keyword, which is the UML default; every other kind states it, so
  // an interface can never be read as a class that merely has no fields.
  const KIND_TONE = {
    class: 'backend',
    abstract: 'backend',
    interface: 'frontend',
    enum: 'messagebus',
    record: 'database',
  };
  const STEREOTYPE = {
    abstract: '«abstract»',
    interface: '«interface»',
    enum: '«enumeration»',
    record: '«record»',
  };

  const VISIBILITY_GLYPH = { public: '+', protected: '#', package: '~', private: '-' };

  function visibilityPrefix(member) {
    return member.visibility ? `${VISIBILITY_GLYPH[member.visibility]} ` : '';
  }

  function attributeTypeText(attribute) {
    if (!attribute.type) return '';
    return attribute.previousType ? `${attribute.previousType} \u2192 ${attribute.type}` : attribute.type;
  }

  function attributeText(attribute) {
    const typeText = attributeTypeText(attribute);
    return `${visibilityPrefix(attribute)}${attribute.name}${typeText ? `: ${typeText}` : ''}`;
  }

  function methodText(method) {
    return `${visibilityPrefix(method)}${method.name}(${method.parameters ?? ''})${method.returns ? `: ${method.returns}` : ''}`;
  }

  // Member rows are set in a monospace face, whose ASCII advance is the shared
  // 0.6em estimate; wide glyphs count as two units, so the measurement never
  // under-reserves space and a member is never clipped by its own box.
  const MEMBER_ADVANCE = layout.memberFont * nodeTextFit.widthFactor;
  const CONTINUATION_INDENT = 2;
  // The visibility chip is wider than the two-character `+ ` prefix the member
  // text is measured with; every box reserves the difference.
  const VIS_CHIP = 14;
  const VIS_GAP = 6;
  const VIS_EXTRA = Math.ceil(VIS_CHIP + VIS_GAP - 2 * MEMBER_ADVANCE);

  function nameWidth(type) {
    // Bold display text runs wider than the regular estimate.
    return textUnits(type.label) * layout.nameFont * nodeTextFit.widthFactor * 1.08;
  }

  function memberRows(type) {
    return [
      { kind: 'attributes', rows: asArray(type.attributes).map((attribute) => ({ member: attribute, text: attributeText(attribute) })) },
      { kind: 'methods', rows: asArray(type.methods).map((method) => ({ member: method, text: methodText(method) })) },
    ].filter((compartment) => compartment.rows.length);
  }

  // A member longer than its box wraps instead of being cut: breaks fall after
  // an opening parenthesis or a parameter comma, or before the return type, and
  // continuation lines are indented so they read as one signature. A method
  // that wraps is set the way a formatter sets it: the open parenthesis ends the
  // first line, parameters hang one step deeper, and `): Return` closes it, so
  // every wrapped signature in a diagram has the same shape. A single token
  // longer than a whole line is split at grapheme boundaries, never dropped.
  const PARAMETER_INDENT = 4;

  function fillLines(pieces, limit, firstIndent, indent) {
    const lines = [];
    let current = '';
    const room = () => limit - (lines.length ? indent : firstIndent);
    const push = (text) => lines.push({ text, indent: lines.length ? indent : firstIndent });
    // Keep whole parameters when they fit. Within oversized pieces, prefer
    // annotation and generic boundaries, keeping a visibility prefix attached.
    const tokens = pieces.flatMap((piece, index) => textUnits(piece.trimEnd()) <= limit - (index ? indent : firstIndent)
      ? [piece] : piece.split(/(?<!^[+#~-] )(?<=[\s:,\[])(?=\S)/u));
    for (const piece of tokens) {
      if (textUnits((current + piece).trimEnd()) <= room()) {
        current += piece;
        continue;
      }
      if (current) push(current.trimEnd());
      current = piece.trimStart();
      if (textUnits(current) > room()) {
        const ascii = !/[^\x20-\x7e]/.test(current);
        const chunks = ascii ? current
          : (graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })).segment(current);
        current = '';
        let units = 0;
        for (const chunk of chunks) {
          const grapheme = ascii ? chunk : chunk.segment;
          const chunkUnits = ascii ? 1 : textUnits(grapheme);
          if (current && units + chunkUnits > room()) {
            push(current);
            current = '';
            units = 0;
          }
          current += grapheme;
          units += chunkUnits;
          if (units > room()) {
            push(current);
            current = '';
            units = 0;
          }
        }
      }
    }
    if (current) push(current.trimEnd());
    return lines;
  }

  // Find the matching closing quote for a literal starting at `start`, ignoring
  // Rust lifetime apostrophes (e.g. `&'a str`) and returning -1 when unclosed.
  function findClosingQuote(text, start) {
    const quote = text[start];
    if (quote === "'" && start > 0 && text[start - 1] === '&') return -1;
    let escaped = false;
    for (let i = start + 1; i < text.length; i += 1) {
      const ch = text[i];
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        if (quote === "'" && text[i - 1] === '&') continue;
        return i;
      }
    }
    return -1;
  }

  // Split text on `,` outside single- or double-quoted literals, respecting
  // backslash escapes and preserving the exact authored whitespace after `,`.
  function splitOutsideQuotes(text, { requireTrailingSpace = false } = {}) {
    const parts = [];
    let start = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const close = findClosingQuote(text, i);
        if (close !== -1) {
          i = close;
          continue;
        }
      }
      if (ch === ',' && (!requireTrailingSpace || text[i + 1] === ' ')) {
        if (requireTrailingSpace) {
          parts.push({ text: text.slice(start, i + 2), isDelimiter: false });
          i += 1;
          start = i + 1;
        } else {
          if (i > start) parts.push({ text: text.slice(start, i), isDelimiter: false });
          let end = i + 1;
          while (end < text.length && /\s/.test(text[end])) end += 1;
          parts.push({ text: text.slice(i, end), isDelimiter: true });
          i = end - 1;
          start = end;
        }
      }
    }
    if (start < text.length) parts.push({ text: text.slice(start), isDelimiter: false });
    return parts;
  }

  function wrapMember(text, availablePx) {
    const limit = Math.max(8, Math.floor(availablePx / MEMBER_ADVANCE));
    if (textUnits(text) <= limit) return [{ text, indent: 0 }];
    const open = text.indexOf('(');
    const close = text.lastIndexOf(')');
    if (open === -1 || close < open) {
      return fillLines(splitOutsideQuotes(text, { requireTrailingSpace: true }).map((part) => part.text), limit, 0, CONTINUATION_INDENT);
    }
    const head = text.slice(0, open + 1);
    const parameters = splitOutsideQuotes(text.slice(open + 1, close), { requireTrailingSpace: true }).map((part) => part.text);
    const tail = text.slice(close);
    return [
      ...fillLines([head], limit, 0, CONTINUATION_INDENT),
      ...fillLines(parameters, limit, PARAMETER_INDENT, PARAMETER_INDENT),
      ...fillLines([tail], limit, CONTINUATION_INDENT, CONTINUATION_INDENT),
    ];
  }

  function headerHeight(type) {
    return (STEREOTYPE[type.kind] ? layout.headerH : layout.headerPlainH) + (headerGrowth?.get(type.id) ?? 0);
  }

  // Header badge (a lettered kind marker) reserves room on the left of the name.
  const BADGE_SIZE = 16;
  const BADGE_PORCH = BADGE_SIZE + 8;

  function headerWidth(type) {
    return Math.ceil(layout.padX * 2 + BADGE_PORCH * 2 + Math.max(
      nameWidth(type),
      STEREOTYPE[type.kind] ? textUnits(STEREOTYPE[type.kind]) * layout.stereotypeFont * nodeTextFit.widthFactor : 0,
    ));
  }

  const typeDiffGutter = (type) => ([...asArray(type.attributes), ...asArray(type.methods)].some(isChangeMarked) ? 18 : 0);

  // An authored width is authoritative. An omitted one grows to the widest
  // member up to `layout.typeMaxW`; past that, members wrap. The title never
  // wraps, so a box is always at least as wide as its header needs.
  function resolvedWidth(type, maxWidth) {
    if (Number.isFinite(type.width)) return type.width;
    const members = memberRows(type).flatMap((compartment) => compartment.rows)
      .reduce((max, row) => Math.max(max, textUnits(row.text) * MEMBER_ADVANCE), 0);
    const wanted = Math.ceil(members + layout.padX * 2 + VIS_EXTRA + typeDiffGutter(type));
    return Math.max(headerWidth(type), Math.min(maxWidth, Math.max(grid.typeW, wanted)));
  }

  function compartments(type) {
    const available = type.width - layout.padX * 2 - VIS_EXTRA - typeDiffGutter(type);
    return memberRows(type).map((compartment) => ({
      ...compartment,
      rows: compartment.rows.map((row) => ({ ...row, lines: wrapMember(row.text, available) })),
    }));
  }

  const inputTypes = asArray(cd.types);
  const placedTypes = cells ? inputTypes.map((type, i) => ({ ...type, ...cells[i] })) : inputTypes;
  function measureType(type, maxWidth) {
    const width = resolvedWidth(type, maxWidth);
    const memberCompartments = compartments({ ...type, width });
    const height = headerHeight(type) + memberCompartments.reduce((sum, compartment) => sum
      + compartment.rows.reduce((lines, row) => lines + row.lines.length, 0) * layout.rowH
      + layout.compartmentPad * 2, 0);
    return { ...type, width, height, memberCompartments };
  }
  const measuredTypes = placedTypes.map(type => measureType(type, grid.typeMaxW));

  function widerMemberPlan(selected, edges) {
    if (qualityProfile !== 'showcase' || foldLabels || !canSearchGrid(inputTypes.length, edges)
        || Object.keys(cd.layout ?? {}).some(key => key !== 'mode')
        || inputTypes.some(type => type.width !== undefined)) return;
    // Only spend another routing pass when continuation lines account for
    // at least half the member text and the current grid needs scrolling.
    const rows = measuredTypes.flatMap(type => type.memberCompartments.flatMap(group => group.rows));
    if (!rows.length || rows.reduce((sum, row) => sum + row.lines.length, 0) < 2 * rows.length) return;
    const { viewBox: [, height], types } = selected.buildLayoutReport();
    const chrome = Object.values(DESKTOP_FIXED_VERTICAL_CHROME_PX).reduce((sum, px) => sum + px, 0);
    if (height * readerMinimumTextPx / layout.memberFont <= DESKTOP_READABILITY_VIEWPORT.height - chrome) return;

    // Let the widest signatures use a column's share of the Reader budget.
    // Shorter types still shrink to their measured demand. Recheck the full
    // canvas with its real column gaps, marker clearances and legend below.
    const columns = Math.max(2, ...types.map(type => Math.ceil(type.col) + 1));
    const budget = DESKTOP_READER_DIAGRAM_WIDTH * layout.stereotypeFont / MIN_PROJECTED_NODE_TEXT_PX;
    const typeMaxW = Math.floor((budget - grid.origin[0]) / columns);
    if (typeMaxW <= grid.typeMaxW) return;
    const gapY = layout.minRelationshipLength + 2 * MARKER_HEIGHT;
    const wider = inputTypes.map(type => measureType(type, typeMaxW));
    const [cells] = placementCandidates(wider, edges, { ...grid, typeMaxW, gapY }, layout.stereotypeFont, 10);
    if (cells) return verifyShorterGrid(cells, height, { ...cd, layout: { ...cd.layout, typeMaxW, gapY } });
  }

  function verifyShorterGrid(cells, height, diagram = cd) {
    try {
      return withIsolatedDiagnosticRecording(() => {
        const candidate = compileClass(diagram, { template, sourceEvidence, cells, discoverFixes: false });
        if (!candidate.automaticGridFits() || candidate.buildLayoutReport().viewBox[1] + grid.gapY > height) return;
        const routes = inspectGridRoutes(candidate.plan, candidate.relationships);
        if (!routes || routes.crossings || routes.maxBends > 4 || routes.maxStretch > 1.6) return;
        candidate.validateClassDiagram();
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          template, diagramType: 'class', diagram: cd, meta: cd.meta, cards: cd.cards, sourceEvidence, svg: candidate.renderSvg(),
        }));
        if (checked.ok && !checked.composition.issues.length) return candidate;
      });
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
    }
  }

  // Only the measured copy receives cells. The diagram used for evidence,
  // source edits and repair probes remains exactly the author's input.
  if (!cells && needsGridPlacement(cd, inputTypes)) {
    const edges = asArray(cd.relationships);
    // On the last grid search reserve 2px of projection headroom for
    // intercolumn captions. Font sizes and acceptance checks stay fixed.
    const reserve = foldLabels && compactGap ? 2 : 0;
    const placements = placementCandidates(measuredTypes, edges, grid, 9.5 - reserve, 10 - reserve);
    const compile = (cells, gap = compactGap) => compileClass(cd, { template, sourceEvidence, discoverFixes, cells, compactGap: gap, foldLabels });
    function compact(options) {
      if (cd.layout?.gapX !== undefined) return;
      // Keep measured label gaps even on the tighter grid.
      const gapX = grid.gapX / 2;
      const alternate = compactGridPlacement(measuredTypes, edges, { ...grid, gapX }, 9.5, options);
      if (alternate) return compile(alternate, gapX);
    }
    const selected = selectGridPlan(placements, compile, compact, () => compact({ clusterHubs: true }));
    const wider = widerMemberPlan(selected, edges);
    if (wider) return wider;
    if (!foldLabels && selected.gridConflicts() && edges.length >= inputTypes.length
        && canSearchGrid(inputTypes.length + 2, edges) && selected.automaticGridFits()) {
      // A packed hierarchy can leave no room for a branch to turn. Reserve
      // one vacant cell per bank during the search only, never in the scene.
      const { viewBox: [, height] } = selected.buildLayoutReport();
      const vacant = { width: 0, height: 0 };
      const alternatives = placementCandidates([...measuredTypes, vacant, vacant], edges, grid, 9.5, 10);
      for (const proposal of alternatives) {
        const cells = proposal.slice(0, inputTypes.length);
        if (cells.every(cell => cell.col <= 1)) continue;
        const rows = new Map(inputTypes.map((type, i) => [type.id, cells[i].row]));
        if (edges.some(edge => GENERALIZATION.has(edge.kind) && rows.get(edge.from) <= rows.get(edge.to))) continue;
        const candidate = verifyShorterGrid(cells, height);
        if (candidate) return candidate;
      }
    }
    if (!foldLabels && rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1'
        && (edges.some(edge => textUnits(edge.label || '') > 28)
          || measuredTypes.some(node => node.width >= grid.typeMaxW))
        && !selected.automaticGridFits()) {
      for (const compactGap of [undefined, 72]) {
        const alternate = compileClass(cd, { template, sourceEvidence, discoverFixes, foldLabels: true, compactGap });
        if (alternate.automaticGridFits()) return alternate;
      }
    }
    return selected;
  }
  // A copied grid has the same schema as an authored one. Only explicit
  // replay restores automatic sizing, including whether gapX was a floor.
  function gridSizing() {
    if (cells) {
      if (cd.layout?.gapX !== undefined) return 'fixed-gap';
      return compactGap ? 'compact' : 'auto';
    }
    const replay = /^(auto|compact|fixed-gap)(:wrap)?$/.exec(rendererEnv().ARCHIFY_CLASS_REPLAY);
    if (replay && !cd.meta.viewBox
        && inputTypes.every(type => placedByGrid(type) && type.row !== undefined && type.col !== undefined)) {
      foldLabels = Boolean(replay[2]);
      return replay[1];
    }
  }
  const sizing = gridSizing();
  function labelColumnGaps() {
    if (!sizing || sizing === 'fixed-gap') return null;
    const byId = new Map(measuredTypes.map(type => [type.id, type]));
    const gaps = new Map();
    for (const edge of asArray(cd.relationships)) {
      if (!edge.label) continue;
      const from = byId.get(edge.from), to = byId.get(edge.to);
      if (!from || !to || from.row !== to.row || Math.abs(from.col - to.col) !== 1) continue;
      const gap = Math.min(from.col, to.col);
      // Leave one marker and a clear gap on both sides of the mask.
      const demand = Math.ceil(relationshipLabelWidth(edge, 10) + 32);
      gaps.set(gap, Math.max(gaps.get(gap) ?? 0, demand));
    }
    return gaps;
  }
  const bands = bandedLayout(measuredTypes, { ...grid, entityW: grid.typeW }, { columnGaps: labelColumnGaps() });
  // Types are centred in their row band, so a relationship between two types of
  // one row runs straight across instead of jogging between their centres.
  const types = new Map(measuredTypes.map((type) => {
    const [x, top] = resolveEntityPos(type, { ...grid, entityW: grid.typeW }, bands);
    const y = placedByGrid(type) ? top + ((bands.heights.get(type.row) ?? type.height) - type.height) / 2 : top;
    return [type.id, { ...type, x, y, cx: x + type.width / 2, cy: y + type.height / 2 }];
  }));

  // Routing runs at module load, so a type without a position is reported before
  // any geometry is computed from it.
  {
    const unplaced = [...types.values()].filter((type) => !Number.isFinite(type.x) || !Number.isFinite(type.y));
    if (unplaced.length) {
      throwDiagnosticProblems('Class diagram placement failed',
        unplaced.map((type) => `Type "${type.id}" needs grid row/col or an absolute pos [x,y].`),
        { code: 'layout/constraint', subject: { diagramType: 'class' } });
    }
  }

  const relationships = asArray(cd.relationships).map((relationship) => {
    if (!Array.isArray(relationship.via) || relationship.via.length) return relationship;
    // 空路径与省略字段等价，统一主干和普通路由的判断，同时保留作者原始文档。
    const automatic = { ...relationship };
    delete automatic.via;
    return automatic;
  });

  const typeSteps = new Map();
  for (const [index, relationship] of relationships.entries()) {
    if (!typeSteps.has(relationship.to)) typeSteps.set(relationship.to, index);
    if (!typeSteps.has(relationship.from)) typeSteps.set(relationship.from, index + 1);
  }
  for (const [index, type] of asArray(cd.types).entries()) {
    if (!typeSteps.has(type.id)) typeSteps.set(type.id, index);
  }

  // ---- Relationship notation -----------------------------------------------------
  // One notation table owns the line dash, the marker at each end, and the legend
  // swatch, so the legend can never teach a different symbol than the lines draw.
  //
  // Every relationship reads `from` -> `to`:
  // - dependency:  `from` uses `to`            dashed, open arrow at `to`
  // - association: `from` holds a `to`         solid,  open arrow at `to`
  // - inheritance: `from` extends `to`         solid,  hollow triangle at `to`
  // - realization: `from` implements `to`      dashed, hollow triangle at `to`
  // - composition: `from` owns `to` (lifetime) solid,  filled diamond at `from`
  // - aggregation: `from` groups `to`          solid,  hollow diamond at `from`
  const NOTATION = {
    dependency: { dashed: true, end: 'open' },
    association: { dashed: false, end: 'open' },
    inheritance: { dashed: false, end: 'triangle' },
    realization: { dashed: true, end: 'triangle' },
    composition: { dashed: false, start: 'diamond-filled' },
    aggregation: { dashed: false, start: 'diamond-hollow' },
  };
  const RELATIONSHIP_KINDS = Object.keys(NOTATION);

  // Marker glyphs, in marker space. The path end sits on the type border at refX,
  // so a triangle's tip and a diamond's point touch the type they describe.
  const GLYPH = {
    open: { width: 12, height: 12, refX: 11, refY: 6, body: '<path d="M 1 1 L 11 6 L 1 11" fill="none"/>' },
    triangle: { width: 16, height: 16, refX: 15, refY: 8, body: '<path d="M 1 1.5 L 15 8 L 1 14.5 Z" class="cl-marker-hollow"/>' },
    'diamond-filled': { width: 20, height: 12, refX: 1, refY: 6, body: '<path d="M 1 6 L 10 1 L 19 6 L 10 11 Z" class="cl-marker-filled"/>' },
    'diamond-hollow': { width: 20, height: 12, refX: 1, refY: 6, body: '<path d="M 1 6 L 10 1 L 19 6 L 10 11 Z" class="cl-marker-hollow"/>' },
  };
  // A hierarchy bus is drawn from the supertype outward (see renderRelationshipPath),
  // so its triangle is a start marker turned back toward the supertype.
  GLYPH['triangle-start'] = { ...GLYPH.triangle, orient: 'auto-start-reverse' };
  const MARKER_STROKE_WIDTH = 1.5;
  const TRIANGLE_MARKER_REACH = GLYPH.triangle.refX - 1 + MARKER_STROKE_WIDTH / 2;
  const PORT_INSET = 16;
  const PORT_SPACING = 26;

  function renderMarkerDefs() {
    const used = new Set();
    for (const relationship of relationships) {
      const notation = NOTATION[relationship.kind];
      const suffix = isChangeMarked(relationship) ? `-${relationship.change}` : '';
      if (notation?.end) used.add(`${notation.end}${suffix}`);
      if (notation?.start) used.add(`${notation.start}${suffix}`);
    }
    for (const relationship of busPaths) {
      const suffix = isChangeMarked(relationship) ? `-${relationship.change}` : '';
      used.add(`triangle-start${suffix}`);
    }
    const ordered = Object.entries(GLYPH).flatMap(([id, glyph]) =>
      ['', '-added', '-modified', '-removed']
        .filter((suffix) => used.has(`${id}${suffix}`))
        .map((suffix) => [id, glyph, suffix]),
    );
    const markup = ordered.map(([id, glyph, suffix]) => {
      const cls = suffix ? `cl-marker cl-marker${suffix}` : 'cl-marker';
      return `          <marker id="cl-${id}${suffix}" markerWidth="${glyph.width}" markerHeight="${glyph.height}" refX="${glyph.refX}" refY="${glyph.refY}" orient="${glyph.orient || 'auto'}" markerUnits="userSpaceOnUse" class="${cls}" stroke-width="${MARKER_STROKE_WIDTH}" stroke-linejoin="round">
            ${glyph.body}
          </marker>`;
    });
    return markup.length ? `\n          <!-- UML relationship markers -->\n${markup.join('\n')}` : '';
  }

  // ---- Layout --------------------------------------------------------------------
  function placedByGrid(type) {
    return !(Array.isArray(type.pos) && type.pos.length === 2);
  }

  const typesWithChangedMembers = new Set(
    [...types.values()]
      .filter((type) => [...asArray(type.attributes), ...asArray(type.methods)].some(isChangeMarked))
      .map((type) => type.id),
  );
  const changeReview = changeReviewFor({
    nodes: [...types.values()].map((type) => (
      type.change || !typesWithChangedMembers.has(type.id) ? type : { ...type, change: 'modified' }
    )),
    edges: relationships,
  });

  function typeChangeAttrs(type) {
    if (!type.change && typesWithChangedMembers.has(type.id)) {
      return `${type.emphasis === true ? ' data-emphasis=""' : ''} data-change-context="neighbour"`;
    }
    return changeNodeAttrs(changeReview, type);
  }

  const LEGEND_CATALOG = RELATIONSHIP_KINDS
    .map((kind) => ({ kind, label: i18nText(locale, `legend.class.${kind}`), interactive: false }));
  const presentKinds = new Set(relationships.map((relationship) => relationship.kind));
  const LEGEND_SWATCH = 34;
  const LEGEND_BASELINE_GAP = 16;
  const LEGEND_FONT_SIZE = 10;
  // A box that ends exactly on the canvas edge leaves a float residual (80.4 + 240.3 - 320.7 is 5.7e-14), so the
  // overflow comparison uses the same epsilon the architecture renderer's rectContains uses.
  const EDGE_EPSILON = 1e-9;
  const legendEntries = [
    ...resolveLegend(cd.meta?.legend, LEGEND_CATALOG, presentKinds)
      .map((entry) => ({ ...entry, swatchWidth: LEGEND_SWATCH })),
    ...changeLegendEntries(changeReview, cd.meta?.legend, locale),
  ];

  function contentBounds(boxes = types) {
    const placed = [...boxes.values()].filter((type) => Number.isFinite(type.x) && Number.isFinite(type.y));
    return {
      maxX: Math.max(0, ...placed.map((type) => type.x + type.width)),
      maxY: Math.max(0, ...placed.map((type) => type.y + type.height)),
    };
  }

  function legendLayout(width, height, {
    obstacles = [], unfit = 'error', contentBottom = contentBounds().maxY, canRemoveViewBox,
  } = {}) {
    return {
      x: layout.margin,
      fixedViewBox: cd.meta?.viewBox,
      qualityProfile: cd.meta?.quality_profile,
      canRemoveViewBox,
      baselineY: height - LEGEND_BASELINE_GAP,
      width: width - layout.margin * 2,
      fontSize: LEGEND_FONT_SIZE,
      minTitleY: contentBottom + 8,
      obstacles,
      unfit,
      diagramType: 'class',
    };
  }

  function autoViewBox(boxes = types) {
    const { maxX, maxY } = contentBounds(boxes);
    let width = Math.ceil(maxX + layout.margin);
    let footprint = legendFootprint(legendEntries, { width: Math.max(1, width - layout.margin * 2) });
    if (footprint.minWidth > width - layout.margin * 2) {
      width = Math.ceil(footprint.minWidth + layout.margin * 2);
      footprint = legendFootprint(legendEntries, { width: width - layout.margin * 2 });
    }
    let height = Math.ceil(maxY + layout.margin + (legendEntries.length ? layout.legendH + footprint.extraHeight : 0));
    for (let attempt = 0; legendEntries.length && attempt < 4; attempt += 1) {
      if (measureLegend(legendEntries, legendLayout(width, height, { unfit: 'hide', contentBottom: maxY }))) break;
      height += layout.legendH;
    }
    return [Math.max(320, width), Math.max(240, height)];
  }

  const viewBox = Array.isArray(cd.meta?.viewBox) ? cd.meta.viewBox : autoViewBox();

  // ---- Routing -------------------------------------------------------------------
  // A generalization is drawn vertically whenever the two types are not side by
  // side: the supertype above, its subtypes below, which is how a reader expects
  // a hierarchy to stand. Other relationships keep the shared horizontal-first
  // inference, and stacked types always use their facing top/bottom sides.
  function sideFor(relationship, endpoint, boxes) {
    const from = boxes.get(relationship.from);
    const to = boxes.get(relationship.to);
    if (!from || !to) return undefined;
    const overlapX = from.x < to.x + to.width && to.x < from.x + from.width;
    const overlapY = from.y < to.y + to.height && to.y < from.y + from.height;
    const vertical = overlapX || (!overlapY && GENERALIZATION.has(relationship.kind));
    if (!vertical) return endpoint === 'source' ? legacyDefaultFromSide(from, to) : legacyDefaultToSide(from, to);
    const down = to.cy > from.cy;
    if (endpoint === 'source') return down ? 'bottom' : 'top';
    return down ? 'top' : 'bottom';
  }

  function renderableRelationship(relationship) {
    return types.has(relationship.from) && types.has(relationship.to) && relationship.from !== relationship.to;
  }

  const routable = relationships.filter(renderableRelationship);

  // ---- Hierarchy bus -------------------------------------------------------------
  // Two or more automatic generalizations of one kind into one supertype, all
  // from subtypes placed below it, draw as one tree: a single triangle and trunk
  // under the supertype, a horizontal bus, and a drop to each subtype. That is
  // the conventional UML shape, and it reads as "these all implement X" instead
  // of as N unrelated arrows. A bus that would cross another type is not drawn;
  // its members fall back to ordinary routes.
  const BUS_MIN_GAP = 40;

  function autoRouted(relationship) {
    return !relationship.via?.length && (!relationship.route || relationship.route === 'auto')
      && !relationship.fromSide && !relationship.toSide && !relationship.labelAt;
  }

  function ordinaryRouter(boxes, relations, separateFallbackRoutes, reservedSides) {
    return createRouter(boxes, relations, {
      sideFor: (relationship, endpoint) => sideFor(relationship, endpoint, boxes),
      cornerRadius: CLASS_CONNECTOR.radius,
      cornerClamp: CLASS_CONNECTOR.clamp,
      reservedSides,
      maxPortSpacing: PORT_SPACING,
      portOrderFor: compactGap || sizing === 'compact' ? depthOrderedPorts(boxes) : null,
      minimumPortSpacing: headerGrowth ? MARKER_HEIGHT : 0,
      distinctAutomaticPorts: separateFallbackRoutes,
      // As for the ERD: re-plan a route against the complete scene when it crosses
      // or bends needlessly, and look for a detour that crosses nothing before the
      // obstacle search that may cross earlier routes. The showcase gate rejects
      // any proper crossing, so the shorter crossing route only buys a repair.
      preferReadableRoutes: true,
      crossingFreeGridFirst: true,
      // A detour keeps a readable gap from every type it only passes instead of
      // running along its border at the grid's 2-unit clearance.
      componentGapPx: 10,
    });
  }

  function classRoutesConflict(left, right) {
    for (const [leftField, leftPoint] of [['from', left.points[0]], ['to', left.points.at(-1)]]) {
      for (const [rightField, rightPoint] of [['from', right.points[0]], ['to', right.points.at(-1)]]) {
        if (left.relation[leftField] === right.relation[rightField]
          && Math.hypot(leftPoint[0] - rightPoint[0], leftPoint[1] - rightPoint[1]) < MARKER_HEIGHT - 0.0001) return true;
      }
    }
    if (collectAmbiguousCorridors({
      routedRelations: [left, right],
      includeSharedEndpoints: () => true,
    }).length) return true;
    return left.points.slice(1).some((end, index) => right.points.slice(1)
      .some((otherEnd, otherIndex) => properSegmentIntersection(
        left.points[index], end, right.points[otherIndex], otherEnd,
      )));
  }

  function buildClassRouter(types, reservedSides) {
    const busPaths = new Map();
    const busGroups = new Map();
    const groups = new Map();
    for (const relationship of routable) {
      if (!GENERALIZATION.has(relationship.kind) || !autoRouted(relationship)) continue;
      const key = `${relationship.to}\u0000${relationship.kind}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(relationship);
    }
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const target = types.get(members[0].to);
      const bottom = target.y + target.height;
      const sources = members.map((relationship) => types.get(relationship.from));
      const firstTop = Math.min(...sources.map((source) => source.y));
      if (firstTop - bottom < BUS_MIN_GAP) continue;
      // A short supertype can sit next to a taller card in the same
      // band. If the midpoint cuts through it, use the open strip below
      // the card. The complete path and marker checks still apply.
      const left = Math.min(target.cx, ...sources.map(type => type.cx));
      const right = Math.max(target.cx, ...sources.map(type => type.cx));
      const middle = (bottom + firstTop) / 2;
      let ceiling = bottom;
      for (const type of types.values()) {
        if (type === target || type.y >= firstTop || type.x > right + 10 || type.x + type.width < left - 10) continue;
        const edge = type.y + type.height;
        if (edge + 10 > middle && firstTop - edge >= BUS_MIN_GAP) ceiling = Math.max(ceiling, edge);
      }
      const busY = Math.round((ceiling + firstTop) / 2);
      const paths = members.map((relationship, index) => {
        const source = sources[index];
        return Math.abs(source.cx - target.cx) < 0.5
          ? [[source.cx, source.y], [target.cx, bottom]]
          : [[source.cx, source.y], [source.cx, busY], [target.cx, busY], [target.cx, bottom]];
      });
      // Each drop may touch only its own subtype and the supertype; a deeper
      // subtype's drop must not run through a sibling placed above it.
      const clear = paths.every((points, member) => {
        const others = [...types.values()].filter((type) => type !== target && type !== sources[member]);
        return points.slice(1).every((point, index) => others
          .every((type) => !segmentIntersectsRect({ start: points[index], end: point }, type)));
      });
      if (!clear) continue;
      members.forEach((relationship, index) => {
        busPaths.set(relationship, paths[index]);
        busGroups.set(relationship, members);
      });
    }

    let separateFallbackRoutes = false;
    let router;
    for (;;) {
      router = ordinaryRouter(types, routable.filter(relationship => !busPaths.has(relationship)), separateFallbackRoutes, reservedSides);
      if (!busPaths.size) break;
      const routes = routable.map((relation) => ({
        relation, points: busPaths.get(relation) || router.pathFor(relation).points,
      }));
      const rejected = new Set();
      for (let leftIndex = 0; leftIndex < routes.length; leftIndex += 1) {
        const left = routes[leftIndex];
        const leftGroup = busGroups.get(left.relation);
        for (let rightIndex = leftIndex + 1; rightIndex < routes.length; rightIndex += 1) {
          const right = routes[rightIndex];
          const rightGroup = busGroups.get(right.relation);
          // 只有同一主干组可以共享端口和线段；其他路线仍保留各自的关系符号。
          if ((!leftGroup && !rightGroup) || leftGroup === rightGroup) continue;
          if (!classRoutesConflict(left, right)) continue;
          if (leftGroup) rejected.add(leftGroup);
          if (rightGroup) rejected.add(rightGroup);
        }
      }
      if (!rejected.size) break;
      // 回退后的独立关系即使共享目标，也不能重新合并成没有语义归属的走廊。
      separateFallbackRoutes = true;
      // 整组回退后重新规划，避免新路线撞到剩余主干；每轮只删除组，次数有界。
      for (const group of rejected) {
        for (const relationship of group) {
          busPaths.delete(relationship);
          busGroups.delete(relationship);
        }
      }
    }
    const routeOverrides = new Map();
    const cornerPolicies = new Map();
    function cornerPolicy(relationship) {
      return cornerPolicies.get(relationship) ?? (busPaths.has(relationship) ? CLASS_BUS_CONNECTOR : CLASS_CONNECTOR);
    }
    function connectorPathFor(relationship, points) {
      const { radius, clamp } = cornerPolicy(relationship);
      return connectorPath(points, radius, clamp);
    }
    function connectorSegmentsFor(relationship, points) {
      const { radius, clamp } = cornerPolicy(relationship);
      return connectorPathSegments(points, radius, clamp);
    }
    function pathFor(relationship) {
      const override = routeOverrides.get(relationship);
      if (override) return override.routed;
      const points = busPaths.get(relationship);
      if (points) return { points, d: connectorPathFor(relationship, points) };
      const route = router.pathFor(relationship);
      return cornerPolicies.has(relationship) ? { points: route.points, d: connectorPathFor(relationship, route.points) } : route;
    }
    function resolveCornerPolicies() {
      const pointsFor = relationship => pathFor(relationship).points;
      const candidates = routable.filter(relationship => !busPaths.has(relationship)
        && pointsFor(relationship).length > 2);
      const busCandidates = [...new Set(busGroups.values())]
        .filter(members => members.some(relationship => pointsFor(relationship).length > 2));
      if (!candidates.length && !busCandidates.length) return;
      const base = new Map(routable.map(relationship => [relationship, prepareCrossingPath(connectorPathSegments(
        pointsFor(relationship), CLASS_BASE_CONNECTOR.radius, CLASS_BASE_CONNECTOR.clamp))]));
      const conflicts = () => {
        const current = new Map(routable.map(relationship => [relationship,
          prepareCrossingPath(connectorSegmentsFor(relationship, pointsFor(relationship)))]));
        const pairs = [];
        for (let leftIndex = 0; leftIndex < routable.length; leftIndex += 1) {
          for (let rightIndex = leftIndex + 1; rightIndex < routable.length; rightIndex += 1) {
            const left = routable[leftIndex];
            const right = routable[rightIndex];
            if (!visibleCrossings(current.get(left), current.get(right), 1).length) continue;
            if (visibleCrossings(base.get(left), base.get(right), 1).length) continue;
            pairs.push([left, right]);
          }
        }
        return pairs;
      };
      const maxSteps = candidates.length * (CLASS_CORNER_POLICIES.length - 1)
        + busCandidates.length * (CLASS_BUS_CORNER_POLICIES.length - 1);
      for (let step = 0; step < maxSteps; step += 1) {
        const pairs = conflicts();
        if (!pairs.length) return;
        const target = candidates.find(relationship => cornerPolicy(relationship) !== CLASS_BASE_CONNECTOR
          && pairs.some(([left, right]) => left === relationship || right === relationship));
        if (target) {
          const index = CLASS_CORNER_POLICIES.indexOf(cornerPolicy(target));
          cornerPolicies.set(target, CLASS_CORNER_POLICIES[index + 1]);
          continue;
        }
        // Bus members share curves at their turns; lower the whole group so
        // painted paths, motion paths, and junction dots keep one corner policy.
        const group = busCandidates.find(members => cornerPolicy(members[0]) !== CLASS_BUS_CORNER_POLICIES.at(-1)
          && pairs.some(([left, right]) => members.includes(left) || members.includes(right)));
        if (!group) return;
        const index = CLASS_BUS_CORNER_POLICIES.indexOf(cornerPolicy(group[0]));
        const next = CLASS_BUS_CORNER_POLICIES[index + 1];
        for (const relationship of group) cornerPolicies.set(relationship, next);
      }
    }
    resolveCornerPolicies();
    // A bus drop leaves the subtype's top and the trunk enters the supertype's
    // bottom; every other relationship keeps the router's resolved sides.
    function connectionEndpointSide(relationship, endpoint) {
      const override = routeOverrides.get(relationship);
      if (override) return override.sides[endpoint === 'source' ? 'fromSide' : 'toSide'];
      if (busPaths.has(relationship)) return endpoint === 'source' ? 'top' : 'bottom';
      return router.connectionEndpointSide(relationship, endpoint);
    }
    return { router, busPaths, busGroups, routeOverrides, pathFor, connectionEndpointSide,
      cornerPolicy, connectorPathFor, connectorSegmentsFor };
  }

  // Use the spare height in the 14px mask when a tall grid would shrink
  // captions below the desktop floor. Measure placement with the same font.
  const RELATIONSHIP_LABEL_FONT = qualityProfile === 'showcase' && !cd.meta?.viewBox
    && !meetsDesktopReadabilityFloor(viewBox, 9.5, readerMinimumTextPx)
    && meetsDesktopReadabilityFloor(viewBox, 10, readerMinimumTextPx) ? 10 : 9.5;
  const NEW_PINNED_LABEL_ROUTE_DISTANCE = 20;
  function captionLines(edge) {
    return foldLabels ? identifierLines(edge.label, 28) : [edge.label];
  }
  function relationshipLabelWidth(relationship, font = RELATIONSHIP_LABEL_FONT) {
    return Math.max(30, Math.max(...captionLines(relationship).map(textUnits)) * font * 0.62 + 10) + changeEdgeLabelExtraWidth(relationship);
  }
  // A label sits on the segment with the most room unless the author picks one:
  // above a horizontal run, beside a vertical one, so it never covers its own
  // line or lands on the box the relationship leaves.
  function defaultRelationshipLabelPoint(relationship, routes) {
    if (relationship.labelAt) return relationship.labelAt;
    const points = routes(relationship).points;
    const width = relationshipLabelWidth(relationship);
    const vertical = (index) => Math.abs(points[index][0] - points[index + 1][0]) < Math.abs(points[index][1] - points[index + 1][1]);
    const room = (index) => {
      const length = Math.hypot(points[index + 1][0] - points[index][0], points[index + 1][1] - points[index][1]);
      return length - (vertical(index) ? 22 : width + 8);
    };
    const index = Number.isInteger(relationship.labelSegment)
      ? Math.min(points.length - 2, relationship.labelSegment)
      : points.slice(1).reduce((best, _, candidate) => (room(candidate) > room(best) ? candidate : best), 0);
    const [a, b] = [points[index], points[index + 1]];
    const dx = relationship.labelDx || 0;
    const dy = relationship.labelDy || 0;
    if (vertical(index)) return [a[0] + width / 2 + 6 + dx, (a[1] + b[1]) / 2 + 4 + dy];
    return [(a[0] + b[0]) / 2 + dx, a[1] - 6 + dy];
  }
  function relationshipLabelBox(relationship, [lx, ly]) {
    const width = relationshipLabelWidth(relationship);
    const extra = (captionLines(relationship).length - 1) * 16;
    return { x: lx - width / 2, y: ly - 10 - extra / 2, width, height: 14 + extra };
  }

  // The default point picks the roomiest segment but knows nothing about other
  // routes, markers, or types near it. A colliding unpinned label goes through the
  // shared bounded placer (architecture, dataflow, and erd use it too), with
  // the rendered markers reserved, so it moves beside its own route instead of
  // failing the gate; a clear default is kept as it is.
  const MARKER_REACH = 20;
  // Half the tallest marker plus the 2-unit overlap the placer tolerates.
  const MARKER_HALF = 10;
  function markerBox([x, y], side) {
    if (side === 'left') return { x: x - MARKER_REACH, y: y - MARKER_HALF, width: MARKER_REACH, height: MARKER_HALF * 2 };
    if (side === 'right') return { x, y: y - MARKER_HALF, width: MARKER_REACH, height: MARKER_HALF * 2 };
    if (side === 'top') return { x: x - MARKER_HALF, y: y - MARKER_REACH, width: MARKER_HALF * 2, height: MARKER_REACH };
    return { x: x - MARKER_HALF, y, width: MARKER_HALF * 2, height: MARKER_REACH };
  }
  function renderedGlyphBox([x, y], side, glyphId) {
    const { width, height, refX } = GLYPH[glyphId];
    const reach = Math.max(refX, width - refX);
    const half = height / 2;
    if (side === 'left') return { x: x - reach, y: y - half, width: reach, height };
    if (side === 'right') return { x, y: y - half, width: reach, height };
    if (side === 'top') return { x: x - half, y: y - reach, width: height, height: reach };
    return { x: x - half, y, width: height, height: reach };
  }
  function relationshipMarkers(routeFor, sideFor) {
    return routable.flatMap(relationship => endpointMarkerBoxes(relationship, routeFor, sideFor));
  }

  function endpointMarkerBoxes(relationship, routeFor, sideFor) {
    const { points } = routeFor(relationship);
    if (points.length < 2) return [];
    const notation = NOTATION[relationship.kind];
    const boxes = [];
    if (notation?.start) boxes.push({
      ...markerBox(points[0], sideFor(relationship, 'source')), typeId: relationship.from,
    });
    if (notation?.end) boxes.push({
      ...markerBox(points.at(-1), sideFor(relationship, 'target')), typeId: relationship.to,
    });
    return boxes;
  }

  function placeRelationshipLabels(routeFor, sideFor, boxes, canvas) {
    const labels = routable.filter((relationship) => relationship.label).map((relationship) => {
      const [lx, ly] = defaultRelationshipLabelPoint(relationship, routeFor);
      return { relation: relationship, relationIndex: relationships.indexOf(relationship), label: relationship.label,
        ...relationshipLabelBox(relationship, [lx, ly]), lx, ly };
    });
    const markers = relationshipMarkers(routeFor, sideFor);
    if (!labels.length) return { labels, markers };
    const footprint = legendEntries.length
      ? layout.legendH + legendFootprint(legendEntries, { width: Math.max(1, canvas[0] - layout.margin * 2) }).extraHeight
      : 0;
    const inputs = {
      labels,
      routes: routable.map((relationship) => ({ relationIndex: relationships.indexOf(relationship), points: routeFor(relationship).points })),
      components: [...boxes.values(), ...markers],
      titles: [],
      viewBox: canvas,
      placementBottom: canvas[1] - footprint,
      keepFallbackNearRoute: true,
    };
    // First find a clear position, then improve attribution where space
    // permits. A strict first search can strand a mask inside a type.
    let placed = placeAutomaticLabels(inputs);
    if (sizing && routable.length > 1) {
      placed = placeAutomaticLabels({ ...inputs, labels: placed, ownershipMargin: 2, repairOwnership: true });
    }
    return { labels: placed, markers };
  }

  function routeFitsCanvas(points, viewBox) {
    const halfStroke = 0.75;
    return points.every(point => point.every((value, axis) => value >= halfStroke && value <= viewBox[axis] - halfStroke));
  }

  function planClassRelationships(types, viewBox, reservedSides) {
    const { router, busPaths, busGroups, routeOverrides, pathFor, connectionEndpointSide,
      cornerPolicy, connectorPathFor, connectorSegmentsFor } = buildClassRouter(types, reservedSides);

    function acceptsClassRoute(relationship, candidate, sides, reflow = false) {
      const routes = other => other === relationship ? candidate : pathFor(other);
      const endpoints = (other, end) => other === relationship
        ? sides[end === 'source' ? 'fromSide' : 'toSide'] : connectionEndpointSide(other, end);
      const halfStroke = 0.75;
      if (!routeFitsCanvas(candidate.points, viewBox)) return false;
      const foreignTypes = [...types.values()].filter(type => type.id !== relationship.from && type.id !== relationship.to);
      if (candidate.points.slice(1).some((end, i) => foreignTypes.some(type =>
        segmentIntersectsRect({ start: candidate.points[i], end }, type, 10)))) return false;
      const moved = { relation: relationship, points: candidate.points };
      const drawn = (relationshipFor, points) => prepareCrossingPath(connectorSegmentsFor(relationshipFor, points));
      const path = drawn(relationship, candidate.points);
      const markerBoxes = endpointMarkerBoxes(relationship, routes, endpoints);
      if (markerBoxes.some(box => foreignTypes.some(type => rectsOverlap(box, type)))) return false;
      for (const relation of routable) {
        if (relation === relationship) continue;
        const { points } = pathFor(relation);
        if (classRoutesConflict(moved, { relation, points })) return false;
        const peer = drawn(relation, points);
        if (visibleCrossings(path, peer, 1).length || markerBoxes.some(box => drawnPathViolatesClearance(peer, box, halfStroke))) return false;
        if (endpointMarkerBoxes(relation, pathFor, connectionEndpointSide).some(box => drawnPathViolatesClearance(path, box, halfStroke)
          || markerBoxes.some(marker => rectsOverlap(marker, box)))) return false;
      }
      const placement = placeRelationshipLabels(routes, endpoints, types, viewBox);
      const { labels, markers } = placement;
      if (reflow) {
        const follows = (rect, route) => labelFollowsRoute(rect, route(rect.relation).points,
          routable.filter(other => other !== rect.relation).map(route));
        if (labels.some((rect, index) => !follows(rect, routes) && follows(labelPlacement.labels[index], pathFor))) return false;
      } else if (labels.some((rect, index) => rect.relation !== relationship
          && (rect.lx !== labelPlacement.labels[index].lx || rect.ly !== labelPlacement.labels[index].ly))) return false;
      const obstacles = [...types.values(), ...markers];
      const ownLabel = labels.find(rect => rect.relation === relationship);
      if ((ownLabel && (drawnPathViolatesClearance(path, ownLabel, halfStroke)
          || labels.some(rect => rect !== ownLabel && rectsOverlap(rect, ownLabel))))
          || labels.some(rect => obstacles.some(box => rectsOverlap(rect, box)))
          || collectLabelCanvasOverflow({ labels, viewBox }).length
          || collectLabelRouteClearance({
            labels, threshold: 4,
            routedRelations: routable.map((relation) => ({ relation, relationIndex: relationships.indexOf(relation), points: routes(relation).points })),
          }).length) return false;
      const legendObstacles = relationshipLegendObstacles(routable, {
        pointsFor: (relation) => routes(relation).points,
        labelRectFor: (relation) => labels.find(rect => rect.relation === relation),
      });
      if (legendEntries.length && !measureLegend(legendEntries,
        legendLayout(viewBox[0], viewBox[1], { obstacles: legendObstacles, unfit: 'hide', contentBottom: contentBounds(types).maxY }))) return false;
      labelPlacement = placement;
      return true;
    }

    let labelPlacement = placeRelationshipLabels(pathFor, connectionEndpointSide, types, viewBox);
    router.simplifyFinishedRoutes(viewBox, [], (conn, routed, sides) =>
      routed.points.length < pathFor(conn).points.length && acceptsClassRoute(conn, routed, sides), undefined, ({ conn, points }) =>
      points.length > 4 && !busPaths.has(conn)
      && ['fromSide', 'toSide', 'labelAt', 'labelDx', 'labelDy', 'labelSegment']
        .every(key => conn[key] === undefined));
    // Shorten an automatic obstacle bypass or separate two independent corridor
    // lines without moving a type or putting either relationship on an authored port.
    function improveClassCorridors() {
      const length = points => points.slice(1).reduce((sum, [x, y], index) =>
        sum + Math.abs(x - points[index][0]) + Math.abs(y - points[index][1]), 0);
      const shifted = (point, axis, value) => point.map((coordinate, index) => index === axis ? value : coordinate);
      const eligible = routable.filter(conn => !busPaths.has(conn)
        && (!conn.route || conn.route === 'auto') && !conn.via && conn.channelX === undefined && conn.channelY === undefined
        && [conn.fromSide, conn.toSide].every(side => !side || side === 'auto') && !hasAuthoredLabelPlacement(conn));
      for (const conn of eligible) {
        const before = pathFor(conn).points;
        if (before.length < 4) continue;
        const currentSides = { fromSide: connectionEndpointSide(conn, 'source'), toSide: connectionEndpointSide(conn, 'target') };
        const candidates = [];
        const from = types.get(conn.from);
        const to = types.get(conn.to);
        // A same-side bypass would change a stacked generalization's endpoint faces.
        const verticalGeneralization = GENERALIZATION.has(conn.kind) && ['top', 'bottom'].includes(currentSides.fromSide);
        if (before.length > 4 && !verticalGeneralization) {
          for (const [side, axis, sign] of [['top', 1, -1], ['bottom', 1, 1], ['left', 0, -1], ['right', 0, 1]]) {
            const start = anchor(from, side);
            const end = anchor(to, side);
            const extreme = sign < 0 ? Math.min : Math.max;
            const corridor = extreme(start[axis], end[axis]) + sign * MARKER_REACH;
            const near = 1 - axis;
            const contact = (point, type, peer) => {
              const size = near ? type.height : type.width;
              return shifted(point, near, point[near] + Math.sign(peer[near] - point[near]) * Math.max(0, size / 2 - MARKER_HEIGHT));
            };
            for (const [first, last] of [[start, end], [contact(start, from, end), contact(end, to, start)]]) {
              candidates.push({ points: [first, shifted(first, axis, corridor), shifted(last, axis, corridor), last],
                sides: { fromSide: side, toSide: side } });
            }
          }
        }
        if (before.length === 4 && routable.some(peer => peer !== conn && !busPaths.has(peer)
          && collectAmbiguousCorridors({
            routedRelations: [{ relation: conn, points: before }, { relation: peer, points: pathFor(peer).points }],
            includeSharedEndpoints: () => true,
          }).length)) {
          const axis = Number(before[1][1] === before[2][1]);
          for (const offset of [-MARKER_HEIGHT, MARKER_HEIGHT]) {
            const lane = before[1][axis] + offset;
            candidates.push({ points: [before[0], shifted(before[1], axis, lane), shifted(before[2], axis, lane), before[3]],
              sides: currentSides });
          }
        }
        for (const { points: raw, sides } of candidates.sort((a, b) => length(a.points) - length(b.points))) {
          const points = normalizeRoutePoints(raw);
          if ((before.length > 4 && length(points) > length(before) + 0.0001)
            || !routeHonorsEndpointSides(points, sides.fromSide, sides.toSide)
            || collectRouteRhythmIssues({ routedRelations: [{ points }] }).length
            || points.slice(1).some((end, index) => [from, to].some((type, endpoint) =>
              index !== (endpoint === 0 ? 0 : points.length - 2)
              && segmentIntersectsRect({ start: points[index], end }, type)))) continue;
          const routed = { points, d: connectorPathFor(conn, points) };
          if (!acceptsClassRoute(conn, routed, sides)) continue;
          routeOverrides.set(conn, { routed, sides });
          break;
        }
      }
    }
    improveClassCorridors();
    const result = { busPaths, busGroups, pathFor, connectionEndpointSide, labelPlacement, separateBranches,
      cornerPolicy, connectorPathFor, connectorSegmentsFor };

    // Only the selected grid needs this pass. Leave hierarchy buses intact.
    function separateBranches() {
      const maxProbes = 48;
      const previous = new Map(routeOverrides);
      let probes = 0;
      for (const relation of routable) {
        if (GENERALIZATION.has(relation.kind)) continue;
        const { points } = pathFor(relation);
        if (points.length <= 2 || !routable.some(other => other !== relation && relationshipsShareEndpoint(relation, other)
          && classRoutesConflict({ relation, points }, { relation: other, points: pathFor(other).points }))) continue;
        const candidates = branchCorridors({
          from: types.get(relation.from), to: types.get(relation.to), before: points,
          peers: routable.filter(other => other !== relation).map(other => ({ relation: other, points: pathFor(other).points })),
          boxes: [...types.values()], canvas: viewBox, spacing: PORT_SPACING, clearance: MARKER_HEIGHT,
        });
        for (const { points: trial, sides } of candidates) {
          if (++probes > maxProbes) break;
          const routed = { points: trial, d: connectorPathFor(relation, trial) };
          if (!acceptsClassRoute(relation, routed, sides, true)) continue;
          routeOverrides.set(relation, { routed, sides });
          break;
        }
        if (probes >= maxProbes) break;
      }
      if (result.labelPlacement === labelPlacement) return;
      if (classRelationshipSceneFits({ ...result, labelPlacement }, types, viewBox)) {
        result.labelPlacement = labelPlacement;
      } else {
        routeOverrides.clear();
        for (const [relation, route] of previous) routeOverrides.set(relation, route);
      }
    }
    return result;
  }

  const initialPlan = planClassRelationships(types, viewBox);
  const automaticGrid = !cd.meta?.viewBox && routable.length === relationships.length && canReplanGridRoutes(relationships, types);
  const selected = automaticGrid ? resolveGridCrossings(initialPlan, {
    relationships, boxes: types,
    canMove: relation => !GENERALIZATION.has(relation.kind),
    replan: reservedSides => planClassRelationships(types, viewBox, reservedSides),
    accepts: candidate => classRelationshipSceneFits(candidate, types, viewBox),
  }) : initialPlan;
  if (automaticGrid) selected.separateBranches();
  const { busPaths, busGroups, pathFor, connectionEndpointSide, labelPlacement,
    cornerPolicy, connectorPathFor, connectorSegmentsFor } = selected;
  // A header-only type can be shorter than two marker slots.
  // Re-measure the band once, using the actual port demand on each face.
  if (sizing && !headerGrowth) {
    const growth = new Map();
    hasMarkerCapacityViolation(types, selected, ({ typeId, side, count, extent }) => {
      if (side !== 'left' && side !== 'right') return;
      const needed = PORT_INSET * 2 + (count - 1) * MARKER_HEIGHT;
      growth.set(typeId, Math.max(growth.get(typeId) ?? 0, needed - extent));
    });
    if (growth.size) return compileClass(cd, { template, sourceEvidence, discoverFixes, cells, headerGrowth: growth, compactGap, foldLabels });
  }
  const finalLabelRects = new Map(labelPlacement.labels.map(rect => [rect.relation, rect]));

  // ---- Validation ----------------------------------------------------------------
  function detail(code, message, subject, evidence, supportedFixes) {
    return { code, severity: 'error', message, subject: { diagramType: 'class', ...subject }, evidence, supportedFixes };
  }

  function generalizationCycle() {
    const parents = new Map();
    for (const relationship of relationships) {
      if (relationship.kind !== 'inheritance' || !renderableRelationship(relationship)) continue;
      if (!parents.has(relationship.from)) parents.set(relationship.from, []);
      parents.get(relationship.from).push(relationship.to);
    }
    const state = new Map();
    const stack = [];
    const visit = (id) => {
      if (state.get(id) === 'done') return null;
      if (state.get(id) === 'open') return [...stack.slice(stack.indexOf(id)), id];
      state.set(id, 'open');
      stack.push(id);
      for (const parent of parents.get(id) || []) {
        const cycle = visit(parent);
        if (cycle) return cycle;
      }
      stack.pop();
      state.set(id, 'done');
      return null;
    };
    for (const id of parents.keys()) {
      const cycle = visit(id);
      if (cycle) return cycle;
    }
    return null;
  }

  // Busy sides can leave less room than a marker is tall. A bus uses a
  // shared trunk, so only ordinary relationship ends count separately.
  function hasMarkerCapacityViolation(boxes, { connectionEndpointSide, busPaths }, reportViolation) {
    // A route can change sides after the initial placement. Count where it
    // actually meets the type, including any subsequent branch override.
    const counts = new Map();
    function add(id, side) {
      if (!counts.has(id)) counts.set(id, new Map());
      const sides = counts.get(id);
      sides.set(side, (sides.get(side) ?? 0) + 1);
    }
    for (const relationship of routable) {
      if (busPaths.has(relationship)) continue;
      add(relationship.from, connectionEndpointSide(relationship, 'source'));
      add(relationship.to, connectionEndpointSide(relationship, 'target'));
    }
    let violation = false;
    for (const [typeId, type] of boxes) {
      for (const [side, count] of counts.get(typeId) ?? []) {
        if (count < 2) continue;
        const extent = side === 'left' || side === 'right' ? type.height : type.width;
        const spacing = Math.min(PORT_SPACING, Math.max(0, extent - PORT_INSET * 2) / (count - 1));
        if (spacing >= MARKER_HEIGHT) continue;
        if (!reportViolation) return true;
        reportViolation({ typeId, side, count, spacing, extent });
        violation = true;
      }
    }
    return violation;
  }

  function minimumClassSourceTextPx(labels) {
    return Math.min(
      layout.nameFont,
      [...types.values()].some(type => type.height > headerHeight(type)) ? layout.memberFont : Infinity,
      typesWithChangedMembers.size ? layout.memberChangeBadgeFont : Infinity,
      labels.length ? RELATIONSHIP_LABEL_FONT : Infinity,
    );
  }

  const maxClassRepairProbes = 8;
  const maxBoxSeparationPairs = 16;
  const maxReportedOverlapPairs = 256;
  let routedOverlapProbes = 0;
  let exactEditProbes = 0;
  const classRepairProbes = () => routedOverlapProbes + exactEditProbes;
  let boxSeparationPairs = 0;

  function moveClearsRelationships(moved, minimumSourceTextPx, needsScene) {
    if (!needsScene && minimumSourceTextPx == null) return true;
    const boxes = new Map(types).set(moved.id, moved);
    const canvas = cd.meta?.viewBox ?? autoViewBox(boxes);
    if (qualityProfile === 'showcase' && cd.meta?.viewBox && predictedFixedWidthOverflow({
      viewBoxWidth: canvas[0], viewBoxHeight: canvas[1],
    })) return false;
    if (minimumSourceTextPx != null) {
      const readable = cd.meta?.viewBox
        ? projectedNodeTextPx(minimumSourceTextPx, canvas[0]) >= MIN_PROJECTED_NODE_TEXT_PX
        : meetsDesktopReadabilityFloor(canvas, minimumSourceTextPx, readerMinimumTextPx);
      if (!readable) return false;
    }

    // An unrelated box can change routing or block a hierarchy bus.
    if (!needsScene) return true;
    routedOverlapProbes += 1;
    return withIsolatedDiagnosticRecording(() =>
      classRelationshipSceneFits(planClassRelationships(boxes, canvas), boxes, canvas));
  }

  function routeForPinnedLabel(pathFor, routedRelationships) {
    const routed = new Set(routedRelationships);
    return relationship => routed.has(relationship) ? pathFor(relationship) : null;
  }

  let pinnedLabelClearances;
  function pinnedClassLabelsPreserved(candidate, candidateRelationships = relationships, movedLabelIndex) {
    const pinned = initialPlan.labelPlacement.labels.filter(({ relation }) => hasAuthoredLabelPlacement(relation));
    const newPins = candidateRelationships === relationships ? [] : candidateRelationships.flatMap((relation, index) =>
      relation.label && hasAuthoredLabelPlacement(relation) && !renderableRelationship(relationships[index]) ? [index] : []);
    if (!pinned.length && !newPins.length && movedLabelIndex === undefined) return true;
    const halfStrokeFor = relation =>
      paintedRouteStrokeWidth(relation, RELATIONSHIP_STROKE_WIDTH, { removedOverridesEmphasis: true }) / 2;
    const tieTolerance = 0.0001;
    const paths = (routeFor, relations, segmentsFor) => new Map(relations.flatMap((relation, index) => {
      const route = routeFor(relation);
      return route?.points?.length >= 2
        ? [[index, prepareCrossingPath(segmentsFor(relation, route.points))]]
        : [];
    }));
    const indexOf = new Map(relationships.map((relation, index) => [relation, index]));
    if (!pinnedLabelClearances) {
      const baseline = paths(routeForPinnedLabel(pathFor, routable), relationships, connectorSegmentsFor);
      pinnedLabelClearances = pinned.map(label => {
        const index = indexOf.get(label.relation);
        const own = drawnPathRectClearance(baseline.get(index), label);
        const competingRoutes = new Map();
        for (const [relation, path] of baseline) {
          if (relation === index) continue;
          const gap = drawnPathRectClearance(path, label, own + tieTolerance);
          if (gap <= own + tieTolerance) competingRoutes.set(relation, gap);
        }
        return { label, index, own, competingRoutes };
      });
    }
    const nextPaths = paths(candidateRelationships === relationships
      ? routeForPinnedLabel(candidate.pathFor, routable) : candidate.pathFor, candidateRelationships,
      candidate.connectorSegmentsFor ?? connectorSegmentsFor);
    const nextLabels = new Map(candidate.labelPlacement.labels.map(label => [label.relation, label]));
    // An intentional label move may be far from its own route. Keep the mask
    // clear of the painted line and competing routes without ranking distances.
    if (movedLabelIndex !== undefined) {
      const relation = candidateRelationships[movedLabelIndex];
      const rect = nextLabels.get(relation);
      if (!rect || !nextPaths.has(movedLabelIndex)) return false;
      for (const [index, path] of nextPaths) {
        if (drawnPathViolatesClearance(path, rect, index === movedLabelIndex ? halfStrokeFor(relation) : 4)) return false;
      }
    }
    for (const index of newPins) {
      const relation = candidateRelationships[index];
      const rect = nextLabels.get(relation);
      const path = nextPaths.get(index);
      if (!rect || !path) return false;
      const distance = drawnPathRectClearance(path, rect, NEW_PINNED_LABEL_ROUTE_DISTANCE);
      if (!pinnedLabelFitsNewRoute(index, { rect, distance, paths: nextPaths },
        halfStrokeFor(relation), NEW_PINNED_LABEL_ROUTE_DISTANCE)) return false;
    }
    return pinnedLabelClearances.every(({ label, index, own, competingRoutes }) => {
      if (index === movedLabelIndex) return true;
      const next = nextLabels.get(candidateRelationships[index]);
      const fixedPosition = Array.isArray(label.relation.labelAt);
      if (!next || (fixedPosition && (next.lx !== label.lx || next.ly !== label.ly))) return false;
      const nearOwnRoute = own <= fallbackLabelRouteDistance(label);
      const limit = nearOwnRoute ? Math.max(own + 0.5, 16) : own + 0.5;
      const nextOwn = drawnPathRectClearance(nextPaths.get(index), next, limit);
      const halfStroke = halfStrokeFor(label.relation);
      if ((own >= halfStroke && nextOwn < halfStroke) || nextOwn > limit) return false;
      const nextLimit = nextOwn + tieTolerance;
      for (const [relation, nextPath] of nextPaths) {
        if (relation === index) continue;
        const gap = competingRoutes.get(relation);
        if (gap !== undefined) {
          const wasTied = gap + tieTolerance >= own;
          const nextGap = drawnPathRectClearance(nextPath, next, wasTied ? Math.max(gap, nextOwn) : gap);
          if (nextGap + tieTolerance < gap || (wasTied && nextGap + tieTolerance < nextOwn)) return false;
        } else if (drawnPathRectClearance(nextPath, next, nextLimit) <= nextLimit) {
          return false;
        }
      }
      return true;
    });
  }

  function classRelationshipSceneFits(candidate, boxes, canvas, movedLabelIndex) {
    const { pathFor, connectionEndpointSide, connectorSegmentsFor: candidateConnectorSegments,
      labelPlacement: { labels, markers } } = candidate;
    if (hasMarkerCapacityViolation(boxes, candidate)) return false;
    for (const relationship of routable) {
      const { points, d } = pathFor(relationship);
      if (points.length < 2 || !routeFitsCanvas(points, canvas) || !svgPathIsOrthogonal(d)) return false;
      const [sx, sy] = points[0];
      const [tx, ty] = points.at(-1);
      if (Math.hypot(sx - tx, sy - ty) < layout.minRelationshipLength) return false;
      const notation = NOTATION[relationship.kind];
      const glyphs = [
        notation?.start && renderedGlyphBox(points[0], connectionEndpointSide(relationship, 'source'), notation.start),
        notation?.end && renderedGlyphBox(points.at(-1), connectionEndpointSide(relationship, 'target'), notation.end),
      ].filter(Boolean);
      if (collectLabelCanvasOverflow({ labels: glyphs, viewBox: canvas, tolerance: 0 }).length) return false;
    }
    const typeBoxes = [...boxes.values()];
    const movedLabel = labels.find(label => label.relationIndex === movedLabelIndex);
    if (markers.some(marker => typeBoxes.some(box => box.id !== marker.typeId && rectsOverlap(marker, box)))) return false;
    if (collectLabelCanvasOverflow({ labels, viewBox: canvas, tolerance: 0 }).length
      || labels.some((label, index) => typeBoxes.some(box => rectsOverlap(label, box, label === movedLabel ? 0 : -2))
        || markers.some(box => rectsOverlap(label, box))
        || labels.slice(index + 1).some(other =>
          rectsOverlap(label, other, label === movedLabel || other === movedLabel ? 0 : -2)))) return false;
    const shared = {
      relations: routable,
      endpointIds: new Set(boxes.keys()),
      pathFor,
      diagramType: 'class',
      relationCollection: 'relationships',
      profile: cd.meta?.quality_profile,
    };
    const hasRouteProblems = withIsolatedDiagnosticRecording(() => (
      cleanEndpointSideProblems({
        ...shared,
        fromSideFor: relationship => connectionEndpointSide(relationship, 'source'),
        toSideFor: relationship => connectionEndpointSide(relationship, 'target'),
      }).length
      || cleanFlowProblems({ ...shared, obstacles: boxes.values(), obstacleKind: 'type' }).length
      || cleanCrossingProblems(shared).length
      || cleanCrossingProblems({
        ...shared,
        visiblePathFor: ({ points }, relation) => prepareCrossingPath(candidateConnectorSegments(relation, points)),
        visibleCrossingFor: (left, right) => visibleCrossings(left, right, 1)[0],
      }).length
      || cleanAmbiguousCorridorProblems(shared).length
      || cleanRouteRhythmProblems(shared).length
      || cleanLabelRouteClearanceProblems({
        ...shared, labels: movedLabel && qualityProfile !== 'showcase' ? [movedLabel] : labels,
        showcaseOnly: !movedLabel,
      }).length
    ));
    if (hasRouteProblems || !pinnedClassLabelsPreserved(candidate)) return false;
    if (qualityProfile === 'showcase'
      && collectArrowheadCollisions({
        routedRelations: routable
          .filter(relation => NOTATION[relation.kind]?.end && !candidate.busPaths.has(relation))
          .map(relation => ({ relation, points: pathFor(relation).points })),
      }).length) return false;

    if (legendEntries.length) {
      const obstacles = classLegendObstacles(pathFor, new Map(labels.map(label => [label.relation, label])));
      return hasVisibleLegend(boxes, canvas, obstacles);
    }
    return true;
  }

  function canVerifyClassRepair() {
    return discoverFixes && types.size <= 24 && relationships.length <= 48
      && classRepairProbes() < maxClassRepairProbes;
  }

  function compileRepairCandidate(diagram, options) {
    const candidate = compileClass(diagram, options);
    candidate.validateClassDiagram();
    if (candidate.repairSceneFits(options.movedLabelIndex)
        && pinnedClassLabelsPreserved(candidate.plan, candidate.relationships, options.movedLabelIndex)) return candidate;
  }

  function verifyClassChanges(changes, { requireVisibleLegend = false, movedLabelIndex } = {}) {
    if (!canVerifyClassRepair()) return { exact: false, verified: false };
    exactEditProbes += 1;
    const probe = referenceProbe(cd, 'relationships', compileRepairCandidate, {
      template, sourceEvidence, qualityProfile, hasVisibleLegend: requireVisibleLegend || hasVisibleLegend(),
      includeExactResult: true, movedLabelIndex,
    });
    return probe(changes, applyRepairChanges);
  }

  const gridColumns = (col) => new Set([Math.floor(col), Math.ceil(col)]);
  const gridKey = (row, col) => `${row},${col}`;

  function openClassCellFix(type, index, occupied) {
    if (!canVerifyClassRepair()) return { fixes: [] };
    const open = [];
    for (let row = 0; row <= 12; row += 1) {
      for (let col = 0; col <= 12; col += 1) {
        if (occupied.has(gridKey(row, col))) continue;
        open.push({ row, col, distance: Math.abs(type.row - row) + Math.abs(type.col - col) });
      }
    }
    open.sort((a, b) => a.distance - b.distance || a.row - b.row || a.col - b.col);
    for (const { row, col } of open.slice(0, 4)) {
      const changes = Object.entries({ row, col }).filter(([field, value]) => type[field] !== value)
        .map(([field, value]) => ({ op: Object.hasOwn(type, field) ? 'replace' : 'add', path: `/types/${index}/${field}`, value }));
      const { exact, verified } = verifyClassChanges(changes);
      if (exact) return {
        fixes: [`set /types/${index}/row to ${row} and set /types/${index}/col to ${col}`],
        repair: verified ? { kind: 'optional-type-grid-cell', changes,
          condition: 'If the authored grid cell placement is flexible, ' } : undefined,
      };
    }
    return { fixes: [] };
  }

  function classEndpointChoices(id) {
    return types.has(id) ? [id] : [...types.keys()].filter(typeId => oneEditAway(id, typeId)).sort().slice(0, 3);
  }

  function verifiedClassEndpoints({ from: sources, to: targets }, issues) {
    if (!canVerifyClassRepair()) return [];
    const candidates = [];
    let attempted = 0;
    for (const from of sources) {
      for (const to of targets) {
        if (from === to) continue;
        const endpoints = { from, to };
        const changes = issues.flatMap(({ subject, evidence: { endpoint, unknownTypeId } }) =>
          endpoints[endpoint] === unknownTypeId ? [] : [{ op: 'replace', path: subject.path, value: endpoints[endpoint] }]);
        if (!changes.length) continue;
        if (attempted === 4) return candidates;
        attempted += 1;
        candidates.push({ endpoints, changes, ...verifyClassChanges(changes) });
      }
    }
    return candidates;
  }

  function addRelationshipRepairs(referenceIssues) {
    if (!referenceIssues.length || !canVerifyClassRepair()) return;
    const verifyReference = referenceProbe(cd, 'relationships', (diagram, options) => {
      exactEditProbes += 1;
      return compileRepairCandidate(diagram, options);
    }, { template, sourceEvidence, qualityProfile, hasVisibleLegend: hasVisibleLegend() });
    const repeated = addReferenceBundles(cd, 'types', referenceIssues.flatMap(({ issues }) => issues), {
      role: 'type', verifiedField: 'verifiedTarget',
      bundleDistinctIds: referenceIssues.length > 1,
      verifyReference: (...args) => canVerifyClassRepair() && verifyReference(...args),
      reference: ({ evidence }) => ({
        id: evidence.unknownTypeId, verifiedEvidence: id => ({ verifiedTypeIds: [id] }),
      }),
    });
    // A single relationship edit cannot resolve a typo elsewhere. A repeated
    // typo on both ends of one relationship would create a self-relationship.
    if (repeated.size) return;
    for (const { choices, issues } of referenceIssues) {
      const results = verifiedClassEndpoints(choices, issues);
      const candidates = results.filter(({ exact }) => exact).map(({ endpoints }) => endpoints);
      const fixes = candidates.map(edits => issues.map(({ subject, evidence }) =>
        `set ${subject.path} to ${JSON.stringify(edits[evidence.endpoint])}`).join(' and '));
      for (const { evidence, supportedFixes } of issues) {
        evidence.verifiedTypeIds = [...new Set(candidates.map(edits => edits[evidence.endpoint]))];
        if (issues.length === 2) evidence.verifiedPairs = candidates;
        supportedFixes.push(...fixes);
      }
      const verified = results.find(result => result.verified);
      if (verified && issues.every(({ evidence: { endpoint } }) => choices[endpoint].length === 1)) {
        addVerifiedSceneRepair(cd, issues, {
          kind: 'source-confirmed-reference', changes: verified.changes,
          condition: 'If confirmed by the source model, ', affected: issues,
        });
      }
    }
  }

  function validateClassDiagram() {
    const problems = [];
    const details = [];
    const { labels, markers } = labelPlacement;
    const checkReadability = qualityProfile === 'showcase';
    const minimumSourceTextPx = checkReadability ? minimumClassSourceTextPx(labels) : null;
    const fail = (entry, repair) => {
      if (repair) addVerifiedSceneRepair(cd, [entry], repair);
      problems.push(entry.message);
      details.push(entry);
    };

    for (const duplicate of duplicateDeclarationDiagnostics('class', 'types', asArray(cd.types),
      id => `Type ids must be unique; "${id}" is declared twice.`)) fail(duplicate);
    const cells = new Map();
    const occupied = new Set();
    for (const type of placedTypes.filter(placedByGrid)) {
      for (const col of gridColumns(type.col)) occupied.add(gridKey(type.row, col));
    }
    for (const [index, type] of placedTypes.entries()) {
      if (placedByGrid(type)) {
        if (!Number.isInteger(type.row) || !Number.isInteger(type.col * 2)) {
          problems.push(`Type "${type.id}" needs grid row/col (col may be a half step, e.g. 1.5) or an absolute pos [x,y].`);
        } else {
          // A half column straddles the two columns beside it.
          const sharedCells = [];
          for (const col of gridColumns(type.col)) {
            const key = gridKey(type.row, col);
            if (cells.has(key)) sharedCells.push({ row: type.row, col, occupiedBy: cells.get(key) });
            else cells.set(key, type.id);
          }
          if (sharedCells.length) {
            const { row, col, occupiedBy } = sharedCells[0];
            const { fixes, repair } = openClassCellFix(type, index, occupied);
            fail(detail('class/shared-grid-cell',
              `Types "${occupiedBy}" and "${type.id}" share grid cell row ${row} col ${col}. Choose an open cell and preserve the relationship layout.`,
              { path: `/types/${index}/col`, typeId: type.id },
              { sharedCells }, fixes), repair);
          }
        }
      }
      const attributeNames = new Set();
      for (const attribute of asArray(type.attributes)) {
        if (attributeNames.has(attribute.name)) problems.push(`Type "${type.id}" declares attribute "${attribute.name}" twice.`);
        attributeNames.add(attribute.name);
      }
      // Members wrap, but the title is one line: a box must be wide enough for it.
      const placed = types.get(type.id);
      const needed = headerWidth(type);
      if (placed && needed > placed.width) {
        const widthPath = `/types/${index}/width`;
        const fixes = [];
        let changes;
        if (type.width !== undefined) {
          const remove = [{ op: 'remove', path: widthPath }];
          const { exact, verified } = verifyClassChanges(remove);
          if (exact) fixes.push(`remove ${widthPath}`);
          if (verified) changes = remove;
        }
        const set = [{ op: Object.hasOwn(type, 'width') ? 'replace' : 'add', path: widthPath, value: needed }];
        const { exact, verified } = verifyClassChanges(set);
        if (exact) fixes.push(`set ${widthPath} to ${needed}`);
        if (verified) changes ??= set;
        if (!fixes.length) fixes.push('Adjust the type width and surrounding layout to fit the title, or shorten a display-only title.');
        fail(detail('class/title-text-capacity',
          `Type "${type.id}" title "${type.label}" needs ${needed}px but the type is ${placed.width}px wide. Preserve the title and adjust the width and surrounding layout together if needed.`,
          { path: widthPath, typeId: type.id },
          { label: type.label, width: placed.width, requiredWidth: needed }, fixes), changes && {
          kind: 'optional-type-width', changes, condition: 'If the authored type widths are flexible, ',
        });
      }
    }

    const needsScene = routable.length > 0 || legendEntries.length > 0;
    const canProbeScene = types.size <= 24 && relationships.length <= 48;
    const typeBoxes = [...types.values()];
    const finiteTypeGeometry = typeBoxes.every(({ x, y, width, height }) => isFinitePoint(x, y, width, height));
    const canProbeBoxSeparation = finiteTypeGeometry && types.size <= 64 && (!needsScene || canProbeScene);
    const typeIndexes = new Map(measuredTypes.map(({ id }, index) => [id, index]));
    const fixedCanvas = Array.isArray(cd.meta?.viewBox);
    if (fixedCanvas || qualityProfile === 'showcase') {
      for (const { id, x, y, width, height } of typeBoxes) {
        if (!isFinitePoint(x, y, width, height)) continue;
        const overflow = {
          left: Math.max(0, -x), top: Math.max(0, -y),
          right: Math.max(0, x + width - viewBox[0]), bottom: Math.max(0, y + height - viewBox[1]),
        };
        if (!Object.values(overflow).some(value => value > EDGE_EPSILON)) continue;
        const index = typeIndexes.get(id);
        const path = `/types/${index}${Array.isArray(cd.types[index]?.pos) ? '/pos' : ''}`;
        fail(detail('class/type-outside-canvas',
          `Type "${id}" is clipped by the ${fixedCanvas ? 'fixed ' : ''}canvas.`, { typeId: id, path },
          { bounds: { x, y, width, height }, overflow },
          ['Place the full type inside the canvas and revalidate its relationships.']));
      }
    }
    const pairKey = (from, to) => JSON.stringify(from < to ? [from, to] : [to, from]);
    const connectedPairKeys = new Set();
    const incidentByType = new Map();
    const pinnedTypeIds = new Set();
    for (const relationship of relationships) {
      const { from, to, via, labelAt } = relationship;
      connectedPairKeys.add(pairKey(from, to));
      if (via?.length || Array.isArray(labelAt)) {
        pinnedTypeIds.add(from);
        pinnedTypeIds.add(to);
      }
      if (!canProbeScene || !renderableRelationship(relationship)) continue;
      for (const id of [from, to]) {
        if (!incidentByType.has(id)) incidentByType.set(id, []);
        incidentByType.get(id).push(relationship);
      }
    }
    const linked = (left, right) => connectedPairKeys.has(pairKey(left, right));
    let totalOverlaps = 0;
    for (const type of types.values()) {
      for (const other of types.values()) {
        if (type.id >= other.id || !rectsOverlap(type, other, 0)) continue;
        totalOverlaps += 1;
        if (totalOverlaps > maxReportedOverlapPairs) continue;
        const gap = linked(type.id, other.id) ? layout.minRelationshipLength : 8;
        const absoluteTypes = [other, type].filter(box => !placedByGrid(box));
        const movableTypes = absoluteTypes.filter(box => !pinnedTypeIds.has(box.id));
        let target = movableTypes[0] ?? absoluteTypes[0] ?? other;
        let options = [];
        const probePair = discoverFixes && canProbeBoxSeparation && movableTypes.length && boxSeparationPairs < maxBoxSeparationPairs
          && (!needsScene || classRepairProbes() < maxClassRepairProbes);
        if (probePair) boxSeparationPairs += 1;
        for (const moving of probePair ? movableTypes : []) {
          if (needsScene && classRepairProbes() >= maxClassRepairProbes) break;
          const stationary = moving === other ? type : other;
          const foreignSegments = routable
            .filter(({ from, to }) => from !== moving.id && to !== moving.id)
            .flatMap((relationship) => polylineSegments(pathFor(relationship).points));
          const fits = ({ pos: [x, y] }) => {
            if (needsScene && classRepairProbes() >= maxClassRepairProbes) return false;
            const moved = { ...moving, x, y, cx: x + moving.width / 2, cy: y + moving.height / 2 };
            const clearsObstacles = isFinitePoint(x, y) && x >= 0 && y >= 0
              && (!cd.meta?.viewBox || (x + moved.width <= viewBox[0] && y + moved.height <= viewBox[1]))
              && typeBoxes.every(box => box === moving
                || !rectsOverlap(moved, box, linked(moving.id, box.id) ? layout.minRelationshipLength : 8))
              && !foreignSegments.some(segment => segmentIntersectsRect(segment, moved, 2));
            if (!clearsObstacles) return false;
            return moveClearsRelationships(moved, minimumSourceTextPx, needsScene);
          };
          options = componentSeparationOptions(stationary, moving, gap).filter(fits);
          if (!options.length && incidentByType.get(moving.id)?.some(({ from, to, route, via }) =>
            route === 'straight' && !via?.length && (from === stationary.id || to === stationary.id))) {
            const aligned = { ...moving, x: stationary.cx - moving.width / 2, y: stationary.cy - moving.height / 2 };
            const [right, below] = componentSeparationOptions(stationary, aligned, gap);
            options = [
              { pos: [right.pos[0], aligned.y] },
              { pos: [aligned.x, below.pos[1]] },
              { pos: [Math.floor(stationary.x - moving.width - gap), aligned.y] },
              { pos: [aligned.x, Math.floor(stationary.y - moving.height - gap)] },
            ].filter(fits);
          }
          if (!options.length) {
            options = [
              { pos: [Math.floor(stationary.x - moving.width - gap), Math.round(moving.y)] },
              { pos: [Math.round(moving.x), Math.floor(stationary.y - moving.height - gap)] },
            ].filter(fits);
          }
          if (options.length) {
            target = moving;
            break;
          }
        }
        const blockedBy = target === other ? type : other;
        const path = `/types/${typeIndexes.get(target.id)}/${placedByGrid(target) ? 'row' : 'pos'}`;
        const supportedFixes = options.map(({ pos }) => `set ${path} to [${pos.join(', ')}]`);
        const message = `Type "${type.id}" overlaps type "${other.id}".`
          + (supportedFixes.length ? ` Separate the boxes: ${supportedFixes.join(' or ')}.`
            : ' Separate the boxes while preserving any authored route coordinates.');
        fail(detail('class/type-overlap', message,
          { path, typeId: target.id },
          { blockedBy: blockedBy.id, bounds: [target.x, target.y, target.width, target.height], minimumGap: gap },
          supportedFixes));
      }
    }
    if (totalOverlaps > maxReportedOverlapPairs) {
      const omittedOverlapPairs = totalOverlaps - maxReportedOverlapPairs;
      fail(detail('class/type-overlap-summary',
        `${omittedOverlapPairs} additional type overlap pairs omitted. Separate the affected types and validate again.`,
        {}, { totalOverlaps, omittedOverlapPairs }, []));
    }

    const referenceIssues = [];
    for (const [index, relationship] of relationships.entries()) {
      const id = relationship.id ? ` id "${relationship.id}"` : '';
      const from = types.get(relationship.from);
      const to = types.get(relationship.to);
      if (!from || !to) {
        const unknown = Object.keys(cd.relationships[index]).filter(field =>
          (field === 'from' || field === 'to') && !types.has(relationship[field]));
        const choices = { from: classEndpointChoices(relationship.from), to: classEndpointChoices(relationship.to) };
        const issues = unknown.map(field =>
          detail('class/unknown-endpoint',
            `Relationship ${index}${id} references unknown type "${relationship[field]}" in ${field}. Confirm the intended type before editing.`,
            { path: `/relationships/${index}/${field}`, relationshipIndex: index },
            {
              endpoint: field,
              unknownTypeId: relationship[field],
              candidates: choices[field],
              verifiedTypeIds: [],
              ...(unknown.length === 2 && { verifiedPairs: [] }),
            }, []));
        referenceIssues.push({ choices, issues });
        issues.forEach(issue => fail(issue));
        continue;
      }
      if (relationship.from === relationship.to) {
        problems.push(`Relationship ${index}${id} connects type "${relationship.from}" to itself — describe the self-reference as a member type or in a card.`);
        continue;
      }
      // The hollow triangle claims a supertype; the claim has to agree with the
      // kinds, or the diagram states an impossible hierarchy.
      if (relationship.kind === 'realization' && (to.kind !== 'interface' || from.kind === 'interface')) {
        const extendable = kind => kind === 'class' || kind === 'abstract';
        const canExtend = (from.kind === 'interface' && to.kind === 'interface')
          || (extendable(from.kind) && extendable(to.kind));
        const changes = [{ op: 'replace', path: `/relationships/${index}/kind`, value: 'inheritance' }];
        const verified = canExtend && verifyClassChanges(changes).verified;
        fail(detail('class/realization-target',
          `Relationship ${index}${id} "${relationship.from}" realizes "${relationship.to}", but realization runs from a non-interface type to an interface (here ${from.kind} -> ${to.kind}). Use inheritance for class-to-class or interface-to-interface extension.`,
          { path: `/relationships/${index}`, relationshipIndex: index },
          { from: relationship.from, fromKind: from.kind, to: relationship.to, toKind: to.kind },
          ['Use kind "inheritance" for extension between two classes or two interfaces.', 'Point the realization at the interface it implements.']), verified && {
          kind: 'source-confirmed-supertype', changes,
          condition: 'If the source confirms that these same endpoints express extension, ',
        });
      }
      if (relationship.kind === 'inheritance' && (from.kind === 'interface') !== (to.kind === 'interface')) {
        const canRealize = to.kind === 'interface';
        const advice = canRealize
          ? 'Use realization if the source type implements the interface.'
          : 'An interface cannot realize a class. Confirm the intended endpoints and relationship.';
        const changes = [{ op: 'replace', path: `/relationships/${index}/kind`, value: 'realization' }];
        const { exact, verified } = canRealize ? verifyClassChanges(changes) : {};
        const fixes = exact ? [`set /relationships/${index}/kind to "realization"`] : [];
        fail(detail('class/inheritance-kind',
          `Relationship ${index}${id} "${relationship.from}" inherits from "${relationship.to}" across an interface boundary (${from.kind} -> ${to.kind}). ${advice}`,
          { path: `/relationships/${index}`, relationshipIndex: index },
          { from: relationship.from, fromKind: from.kind, to: relationship.to, toKind: to.kind }, fixes), verified && {
          kind: 'source-confirmed-supertype', changes,
          condition: 'If the source confirms that this type implements the target interface, ',
        });
      }
      const routed = pathFor(relationship);
      const [start, end] = [routed.points[0], routed.points.at(-1)];
      const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
      if (distance < layout.minRelationshipLength) {
        problems.push(`Relationship ${index}${id} "${relationship.from}" -> "${relationship.to}" is too short (${Math.round(distance)}px; minimum ${layout.minRelationshipLength}px) — place the types farther apart.`);
      }
    }

    const cycle = generalizationCycle();
    if (cycle) {
      fail(detail('class/inheritance-cycle',
        `Inheritance forms a cycle: ${cycle.map((id) => `"${id}"`).join(' -> ')}. A type cannot be its own supertype.`,
        { path: '/relationships', typeId: cycle[0] },
        { cycle },
        ['Remove or reverse one inheritance relationship in the cycle.']));
    }

    hasMarkerCapacityViolation(types, selected, ({ typeId, side, count, spacing, extent }) => {
      fail(detail('layout/marker-capacity',
        `Type "${typeId}" shares its ${side} side with ${count} relationship ends ${Math.round(spacing)}px apart, under the ${MARKER_HEIGHT}px a relationship marker needs, so the markers overlap. Spread the relationships across sides or place the related types so they arrive from different directions.`,
        { path: `/types/${typeId}` },
        { type: typeId, side, relationshipEnds: count, spacingPx: Math.round(spacing), markerHeightPx: MARKER_HEIGHT, sideExtentPx: extent },
        ['Spread the relationships across sides with room.', 'Move related types so they approach from different sides.']));
    });

    const shared = {
      relations: routable,
      endpointIds: new Set(types.keys()),
      pathFor,
      diagramType: 'class',
      relationCollection: 'relationships',
      profile: cd.meta?.quality_profile,
    };
    problems.push(...cleanEndpointSideProblems({
      ...shared,
      fromSideFor: (relationship) => connectionEndpointSide(relationship, 'source'),
      toSideFor: (relationship) => connectionEndpointSide(relationship, 'target'),
      routeHint: 'keep automatic routing, or set truthful fromSide/toSide',
    }));
    problems.push(...cleanFlowProblems({
      relations: routable,
      obstacles: types.values(),
      pathFor,
      diagramType: 'class',
      relationCollection: 'relationships',
      obstacleKind: 'type',
      routeHint: 'adjust fromSide/toSide, set route/via, or move the type',
    }));
    problems.push(...cleanCrossingProblems({ ...shared, routeHint: 'move the types so unrelated relationships use separate corridors' }));
    const baseCrossingPaths = new Map();
    const baseCrossingPath = (relationship) => {
      if (!baseCrossingPaths.has(relationship)) baseCrossingPaths.set(relationship, prepareCrossingPath(connectorPathSegments(
        pathFor(relationship).points, CLASS_BASE_CONNECTOR.radius, CLASS_BASE_CONNECTOR.clamp)));
      return baseCrossingPaths.get(relationship);
    };
    problems.push(...cleanCrossingProblems({
      ...shared,
      visiblePathFor: ({ points }, relation) => prepareCrossingPath(connectorSegmentsFor(relation, points)),
      visibleCrossingFor: (left, right) => visibleCrossings(left, right, 1)[0],
      crossingResolved: (left, right) => visibleCrossings(baseCrossingPath(left), baseCrossingPath(right), 1).length > 0
        || polylineSegments(pathFor(left).points).some((segment) => polylineSegments(pathFor(right).points)
          .some((other) => properSegmentIntersection(segment.start, segment.end, other.start, other.end))),
      routeHint: 'move the types so unrelated relationships use separate corridors',
    }));
    problems.push(...cleanAmbiguousCorridorProblems({ ...shared, routeHint: 'give the relationships different sides, or move a type so their corridors differ' }));
    problems.push(...cleanRouteRhythmProblems({ ...shared, routeHint: 'widen layout.gapX/gapY so every turn has room to read' }));

    const labelObstacles = [...types.values(), ...markers];
    let remainingLabelProbes = 4;
    const canProbeLabel = () => remainingLabelProbes > 0 && canVerifyClassRepair();
    for (const rect of labels) {
      for (const type of types.values()) {
        if (!rectsOverlap(rect, type, -2)) continue;
        const index = rect.relationIndex;
        const path = `/relationships/${index}`;
        const supportedFixes = [];
        const repairFits = edit => {
          if (!canProbeLabel()) return false;
          remainingLabelProbes -= 1;
          // labelAt overrides offsets and segment selection. Leave every field
          // outside this particular suggestion exactly as the author supplied it.
          const changes = Object.entries(edit).map(([field, value]) => ({
            op: Object.hasOwn(rect.relation, field) ? 'replace' : 'add', path: `${path}/${field}`, value,
          }));
          if (!verifyClassChanges(changes, { movedLabelIndex: index }).verified) return false;
          supportedFixes.push(changes.map(({ path, value }) =>
            `set ${path} to ${Array.isArray(value) ? `[${value.join(', ')}]` : value}`).join(' and '));
          return true;
        };
        const measured = finiteTypeGeometry
          ? measureLabelObstacleFix(rect, rect.lx, rect.ly, type, 'type', viewBox, labelObstacles, {
            strictObstacles: true, exactOnly: !canProbeLabel(), repairFits,
          }) : null;
        const hint = measured ? `\n${measured.message}` : '';
        fail(detail('layout/constraint',
          `Label "${rect.label}" overlaps type "${type.id}" — adjust labelDx/labelDy/labelSegment or set labelAt.${hint}`,
          { path, relationshipIndex: index }, { typeId: type.id }, supportedFixes));
      }
    }
    problems.push(...cleanLabelRouteClearanceProblems({ ...shared, labels }));

    if (problems.length) {
      addRelationshipRepairs(referenceIssues);
      throwDiagnosticProblems('Class diagram validation failed', problems, {
        code: 'layout/constraint',
        subject: { diagramType: 'class' },
        diagnostics: details,
        enrichDiagnostics(diagnostics) {
          const errors = diagnostics.filter(({ severity }) => severity === 'error');
          if (!finiteTypeGeometry || !canVerifyClassRepair() || !errors.length) return;
          if (!fixedCanvas) {
            offerGridRepair(cd, 'types', errors, changes => verifyClassChanges(changes).verified);
            if (relationships.length || errors.length > 8 || !errors.every(({ code, subject, evidence }) =>
              code === 'class/type-outside-canvas' && subject.path.endsWith('/pos')
              && (evidence.overflow.left > 0 || evidence.overflow.top > 0)
              && evidence.overflow.right === 0 && evidence.overflow.bottom === 0)) return;
            const changes = errors.map(({ subject: { path } }) => ({
              op: 'replace', path, value: cd.types[Number(path.split('/')[2])].pos.map(value => value < 0 ? 2 : value),
            }));
            if (verifyClassChanges(changes, { requireVisibleLegend: legendEntries.length > 0 }).verified) {
              addVerifiedSceneRepair(cd, diagnostics, {
                kind: 'optional-position-clamp', changes, condition: 'If the negative positions are flexible, ', affected: errors,
              });
            }
            return;
          }
          if (errors.some(({ code, evidence }) => code !== 'class/type-outside-canvas'
              || evidence.bounds.x < 0 || evidence.bounds.y < 0)) return;
          let [nextWidth, nextHeight] = typeBoxes.reduce(([canvasWidth, canvasHeight], { x, y, width, height, emphasis }) => {
            // Include the outer half of the type outline, which is wider for emphasis.
            const margin = emphasis === true ? 1.2 : 1;
            return [Math.max(canvasWidth, Math.ceil(x + width + margin)),
              Math.max(canvasHeight, Math.ceil(y + height + margin))];
          }, viewBox);
          if (legendEntries.length) {
            let footprint = legendFootprint(legendEntries, { width: Math.max(1, nextWidth - layout.margin * 2) });
            if (footprint.minWidth > nextWidth - layout.margin * 2) {
              nextWidth = Math.ceil(footprint.minWidth + layout.margin * 2);
              footprint = legendFootprint(legendEntries, { width: nextWidth - layout.margin * 2 });
            }
            const obstacles = classLegendObstacles(pathFor, finalLabelRects);
            const clearTop = Math.max(contentBounds().maxY + 8, ...obstacles.map(obstacle =>
              (obstacle.start ? Math.max(obstacle.start[1], obstacle.end[1]) : obstacle.y + obstacle.height) + 8));
            nextHeight = Math.max(nextHeight, Math.ceil(clearTop + LEGEND_BASELINE_GAP + footprint.extraHeight + 30));
          }
          const changes = [{ op: 'replace', path: '/meta/viewBox', value: [nextWidth, nextHeight] }];
          if (verifyClassChanges(changes, { requireVisibleLegend: legendEntries.length > 0 }).verified) {
            addVerifiedSceneRepair(cd, diagnostics, {
              kind: 'optional-viewbox-size', changes, condition: 'If the canvas can grow, ', affected: errors,
            });
          }
        },
      });
    }
  }

  function buildLayoutReport() {
    return {
      ok: true,
      diagram_type: 'class',
      viewBox,
      layout: { mode: 'grid', ...grid },
      ...(sizing && { replay: foldLabels ? sizing + ':wrap' : sizing }),
      routedOverlapProbes,
      boxSeparationPairs,
      types: [...types.values()].map((type) => ({
        id: type.id,
        label: type.label,
        kind: type.kind,
        x: Math.round(type.x),
        y: Math.round(type.y),
        width: type.width,
        height: type.height,
        ...(Number.isInteger(type.row) ? { row: type.row } : {}),
        ...(Number.isInteger(type.col * 2) ? { col: type.col } : {}),
      })),
      relationships: routable.map((relationship) => ({
        ...relationshipPath(relationship, pathFor(relationship), relationship.labelAt),
        kind: relationship.kind,
      })),
    };
  }

  // ---- Rendering -----------------------------------------------------------------
  // A member reads like a signature in an editor: the visibility glyph and every
  // type annotation are quiet, so the names carry the row.
  const VISIBILITY_CLASS = { '+': 'public', '#': 'protected', '~': 'package', '-': 'private' };

  function punctuated(text) {
    return esc(text).replace(/[(),]/g, (mark) => `<tspan class="t-muted cl-punct">${mark}</tspan>`);
  }

  function memberSpans(text, first) {
    let out = '';
    let rest = text;
    // A continuation line with no annotation of its own is the rest of a type
    // (`PaymentProcessor>`), so it is set like the start of that type.
    if (!first && !rest.includes(':') && !rest.startsWith(')')) return `<tspan class="t-muted cl-type-ref">${esc(rest)}</tspan>`;
    const glyph = first ? rest.match(/^([+#~-]) /) : null;
    if (glyph) {
      out += `<tspan class="t-muted cl-vis cl-vis-${VISIBILITY_CLASS[glyph[1]]}">${esc(glyph[1])}</tspan> `;
      rest = rest.slice(2);
    }
    let last = 0;
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] !== ':') continue;
      let spaceEnd = i + 1;
      while (spaceEnd < rest.length && /\s/.test(rest[spaceEnd])) spaceEnd += 1;
      let typeEnd = spaceEnd;
      while (typeEnd < rest.length) {
        const ch = rest[typeEnd];
        if (ch === '"' || ch === "'") {
          const close = findClosingQuote(rest, typeEnd);
          if (close !== -1) {
            typeEnd = close + 1;
            continue;
          }
        }
        if (ch === ',' || ch === '(' || ch === ')') break;
        typeEnd += 1;
      }
      if (typeEnd === spaceEnd) continue;
      out += `${punctuated(rest.slice(last, i))}<tspan class="t-muted cl-punct">:</tspan>${esc(rest.slice(i + 1, spaceEnd))}<tspan class="t-muted cl-type-ref">${esc(rest.slice(spaceEnd, typeEnd))}</tspan>`;
      last = typeEnd;
      i = typeEnd - 1;
    }
    return out + punctuated(rest.slice(last));
  }

  // The visibility glyph is set as a chip in its own column, like a key badge in
  // an ERD; a one-line member puts its type in a right-aligned column so the
  // names and the types each read down one edge.
  function visibilityChip(glyph, x, baseline) {
    const kind = VISIBILITY_CLASS[glyph];
    return `<rect x="${x}" y="${baseline - 10.5}" width="${VIS_CHIP}" height="${VIS_CHIP}" rx="4" class="cl-vis-chip cl-vis-${kind}"/><text x="${x + VIS_CHIP / 2}" y="${baseline}" class="t-muted cl-vis cl-vis-${kind}" font-size="${layout.memberFont}" text-anchor="middle">${esc(glyph)}</text>`;
  }

  function findColonOutsideQuotes(text) {
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const close = findClosingQuote(text, i);
        if (close !== -1) {
          i = close;
          continue;
        }
      }
      if (ch === ':') return i;
    }
    return -1;
  }

  function memberColumns(member, kind) {
    if (kind === 'attributes') return { left: punctuated(member.name), right: attributeTypeText(member) };
    const parameters = member.parameters
      ? splitOutsideQuotes(String(member.parameters)).map(({ text: part, isDelimiter }) => {
        if (isDelimiter) return `<tspan class="t-muted cl-punct">,</tspan>${esc(part.slice(1))}`;
        const colon = findColonOutsideQuotes(part);
        return colon !== -1
          ? `<tspan class="cl-param">${esc(part.slice(0, colon))}</tspan><tspan class="t-muted cl-punct">:</tspan><tspan class="t-muted cl-type-ref">${esc(part.slice(colon + 1))}</tspan>`
          : `<tspan class="cl-param">${esc(part)}</tspan>`;
      }).join('')
      : '';
    return {
      left: `${esc(member.name)}<tspan class="t-muted cl-punct">(</tspan>${parameters}<tspan class="t-muted cl-punct">)</tspan>`,
      right: member.returns,
    };
  }

  function renderMembers(type) {
    let top = type.y + headerHeight(type);
    let stripe = 0;
    const diffGutter = typeDiffGutter(type);
    return type.memberCompartments.map((compartment) => {
      const rule = `<line x1="${type.x}" y1="${top}" x2="${type.x + type.width}" y2="${top}" class="cl-rule" stroke-width="1"/>`;
      let line = 0;
      const rows = compartment.rows.flatMap(({ member, lines }) => {
        const style = [
          member.static ? 'text-decoration: underline' : '',
          member.abstract ? 'font-style: italic' : '',
        ].filter(Boolean).join('; ');
        const styleAttr = style ? ` style="${style}"` : '';
        const rowTop = top + layout.compartmentPad + line * layout.rowH;
        const zebra = stripe++ % 2
          ? `<rect x="${type.x + 4}" y="${rowTop + 1}" width="${type.width - 8}" height="${lines.length * layout.rowH - 2}" rx="4" class="cl-zebra"/>`
          : '';
        const glyph = member.visibility ? VISIBILITY_GLYPH[member.visibility] : '';
        const x0 = type.x + layout.padX + diffGutter;
        const chip = glyph ? visibilityChip(glyph, x0, rowTop + layout.rowH - 5) : '';
        const textX = glyph ? x0 + VIS_CHIP + VIS_GAP : x0;
        const itemAttrs = changeItemAttrs(member);
        const rowBadge = renderChangeBadge(member, {
          x: type.x + layout.padX + 7, y: rowTop + layout.rowH - 9,
          size: 'row', fontSize: layout.memberChangeBadgeFont,
        });
        const wrapRow = (content) => (itemAttrs ? `<g data-class-row=""${itemAttrs}>${content}${rowBadge}</g>` : content);
        if (lines.length === 1) {
          const baseline = top + layout.compartmentPad + (line += 1) * layout.rowH - 5;
          const { left, right } = memberColumns(member, compartment.kind);
          const typeText = right
            ? `<text data-detail="context" x="${type.x + type.width - layout.padX}" y="${baseline}" class="t-muted cl-member cl-type-ref" font-size="${layout.memberFont}" text-anchor="end"${styleAttr}>${esc(right)}</text>`
            : '';
          return [wrapRow(`${zebra}${chip}<text data-detail="context" data-class-member="${compartment.kind}" x="${textX}" y="${baseline}" class="t-primary cl-member" font-size="${layout.memberFont}"${styleAttr}>${left}</text>${typeText}`)];
        }
        const rendered = lines.map((entry, index) => {
          const baseline = top + layout.compartmentPad + (line += 1) * layout.rowH - 5;
          const text = index || !glyph ? entry.text : entry.text.slice(2);
          const x = index || !glyph ? x0 + (glyph ? VIS_CHIP + VIS_GAP - 2 * MEMBER_ADVANCE : 0) + entry.indent * MEMBER_ADVANCE : textX;
          const continued = index ? ' data-class-continuation=""' : '';
          return `${index ? '' : `${zebra}${chip}`}<text data-detail="context" data-class-member="${compartment.kind}"${continued} x="${x}" y="${baseline}" class="t-primary cl-member" font-size="${layout.memberFont}"${styleAttr}>${memberSpans(text, !index)}</text>`;
        });
        return itemAttrs ? [wrapRow(rendered.join(''))] : rendered;
      });
      top += line * layout.rowH + layout.compartmentPad * 2;
      return `          <g data-detail="context" data-class-compartment="${compartment.kind}">
            ${rule}
            ${rows.join('\n            ')}
          </g>`;
    }).join('\n');
  }

  function renderType(type) {
    const tone = KIND_TONE[type.kind] || 'backend';
    const header = headerHeight(type);
    const stereotype = STEREOTYPE[type.kind];
    const kindLabel = i18nText(locale, `node.context.class.${type.kind}`);
    const passport = { kind: type.kind, sublabel: type.sublabel, context: kindLabel };
    const cx = type.x + type.width / 2;
    const headerTop = type.y + (headerGrowth?.get(type.id) ?? 0) / 2;
    const nameY = headerTop + (stereotype ? 34 : 22);
    const badgeX = type.x + layout.padX;
    const badgeY = headerTop + (stereotype ? 14 : 9);
    const italic = type.kind === 'abstract' ? ' font-style="italic"' : '';
    const r = 8;
    const changeBadge = renderChangeBadge(type, nodeChangeBadgePos(type, {
      rx: r,
      rightInset: sourceEvidence?.nodes?.[type.id]?.length ? 28 : 0,
    }));
    return `        <g ${focusNodeAttrs(type.id, type.label, passport, locale)}${typeChangeAttrs(type)} data-class-kind="${esc(type.kind)}" class="cl-hue-${tone}">
          ${focusNodeTitle(type.label, passport)}
          <rect x="${type.x}" y="${type.y}" width="${type.width}" height="${type.height}" rx="${r}" class="c-mask"/>
          <rect x="${type.x}" y="${type.y}" width="${type.width}" height="${type.height}" rx="${r}" class="c-${tone} cl-type"${animateAttr(cd.meta, 'node', typeSteps.get(type.id))} stroke-width="1.2"/>
          <path class="cl-header c-${tone}" stroke="none" d="M ${type.x + r} ${type.y} H ${type.x + type.width - r} A ${r} ${r} 0 0 1 ${type.x + type.width} ${type.y + r} V ${type.y + header} H ${type.x} V ${type.y + r} A ${r} ${r} 0 0 1 ${type.x + r} ${type.y} Z"/>
          <path class="cl-cap" d="M ${type.x + 12} ${type.y + 1.4} H ${type.x + type.width - 12}" stroke-width="2.6" stroke-linecap="round" fill="none"/>
          <g aria-hidden="true" class="cl-badge">
            <rect x="${badgeX}" y="${badgeY}" width="${BADGE_SIZE}" height="${BADGE_SIZE}" rx="${BADGE_SIZE * 0.3}" class="cl-badge-chip"/>
            <text x="${badgeX + BADGE_SIZE / 2}" y="${badgeY + BADGE_SIZE / 2 + 3.5}" class="t-${tone} cl-badge-letter" font-size="10" font-weight="800" text-anchor="middle">${esc(type.kind[0].toUpperCase())}</text>
          </g>
          ${stereotype ? `<text x="${cx}" y="${headerTop + 16}" class="t-muted cl-stereotype" font-size="${layout.stereotypeFont}" text-anchor="middle">${esc(stereotype)}</text>` : ''}
          <text data-node-label="" x="${cx}" y="${nameY}" class="t-primary" font-size="${layout.nameFont}" font-weight="700" text-anchor="middle"${italic}>${esc(type.label)}</text>
${renderMembers(type)}${changeBadge ? `\n          ${changeBadge}` : ''}
        </g>`;
  }

  function markerAttrs(kindOrRel, { reversed = false } = {}) {
    const kind = typeof kindOrRel === 'string' ? kindOrRel : kindOrRel.kind;
    const suffix = typeof kindOrRel === 'string' || !isChangeMarked(kindOrRel) ? '' : `-${kindOrRel.change}`;
    const notation = NOTATION[kind];
    if (reversed) return ` marker-start="url(#cl-${notation.end}-start${suffix})"`;
    return `${notation.start ? ` marker-start="url(#cl-${notation.start}${suffix})"` : ''}${notation.end ? ` marker-end="url(#cl-${notation.end}${suffix})"` : ''}`;
  }

  function relationshipClass(kind) {
    return `a-default cl-relationship${NOTATION[kind].dashed ? ' cl-dashed' : ''}`;
  }

  // Bus members share their trunk and bus, so each is drawn starting at the
  // supertype: the overlapping stretches then begin at one point and their dash
  // patterns coincide instead of beating into a smeared line.
  function renderRelationshipPath(relationship, index) {
    const routed = pathFor(relationship);
    const reversed = busPaths.has(relationship);
    const d = reversed ? connectorPathFor(relationship, [...routed.points].reverse()) : routed.d;
    const bus = reversed ? ` data-class-bus="${esc(relationship.to)}" data-motion-path="${esc(routed.d)}"` : '';
    return `        <path ${focusEdgeAttrs(relationship.from, relationship.to, relationship.label, index, relationship.id)}${changeEdgeAttrs(changeReview, relationship)} data-class-relationship="${relationship.kind}"${bus} data-composition-points="${routePointsValue(routed.points)}" d="${d}" class="${relationshipClass(relationship.kind)}"${animateAttr(cd.meta, 'edge', index)} stroke-width="${RELATIONSHIP_STROKE_WIDTH}"${markerAttrs(relationship, { reversed })}/>`;
  }

  const BUS_JUNCTION_START_CLEARANCE = TRIANGLE_MARKER_REACH + JUNCTION_DOT_RADIUS + JUNCTION_HALO_WIDTH;
  function busGroupJunctionRoutes(members, indexes) {
    return members.flatMap((relationship) => {
      const index = indexes.get(relationship);
      if (index === undefined || !renderableRelationship(relationship)) return [];
      const { radius, clamp } = cornerPolicy(relationship);
      return [{
        key: String(index),
        points: [...pathFor(relationship).points].reverse(),
        tone: 'default',
        radius,
        clamp,
      }];
    });
  }

  function renderJunctions() {
    const indexes = new Map(relationships.map((relationship, index) => [relationship, index]));
    const junctions = [];
    for (const members of new Set(busGroups.values())) {
      const routes = busGroupJunctionRoutes(members, indexes);
      if (routes.length < 2) continue;
      const [startX, startY] = routes[0].points[0];
      for (const junction of connectorJunctions(routes)) {
        if (junction.end === 'start' && Math.hypot(junction.point[0] - startX, junction.point[1] - startY) < BUS_JUNCTION_START_CLEARANCE) continue;
        junctions.push({ ...junction, className: 'cl-junction' });
      }
    }
    return renderConnectorJunctions(junctions);
  }

  function renderRelationshipLabel(relationship, index) {
    const box = finalLabelRects.get(relationship);
    if (!box) return '';
    const { lx } = box;
    const ly = foldLabels ? box.y + 10 : box.ly;
    const pill = edgeLabelPillAttrs(box.height, 'default');
    return `        <g data-detail="context" ${focusEdgeAttrs(relationship.from, relationship.to, relationship.label, index, relationship.id)}${changeEdgeAttrs(changeReview, relationship)} data-class-relationship="${relationship.kind}">
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${pill.rx}" class="${pill.className}"/>
          <text x="${lx}" y="${ly}" class="t-muted" font-size="${RELATIONSHIP_LABEL_FONT}" text-anchor="middle">${lineSpans(captionLines(relationship), lx, 16, renderChangeEdgePrefix(relationship))}</text>
        </g>`;
  }

  // A swatch is a short relationship drawn in the same notation: dash, line, and
  // the marker at the end it belongs to.
  function legendSwatch(entry) {
    const changeSwatch = renderChangeLegendSwatch(entry);
    if (changeSwatch) return changeSwatch;
    const notation = NOTATION[entry.kind];
    const y = entry.baseline - 4;
    const x0 = entry.x + 2;
    const x1 = entry.x + LEGEND_SWATCH - 2;
    const hit = `<rect class="cl-legend-hit" tabindex="0" role="img" aria-label="${esc(entry.label)}" x="${entry.x - 6}" y="${entry.baseline - 15}" width="${entry.width + 12}" height="22" rx="11"/>`;
    return `${hit}<path d="M ${x0} ${y} L ${x1} ${y}" class="${relationshipClass(entry.kind)}" stroke-width="1.5"${markerAttrs(entry.kind)}/>`;
  }

  const LEGEND_HOVER_RULES = RELATIONSHIP_KINDS.map((kind) => `          svg[data-class-ui]:has([data-legend-semantic-kind="${kind}"]:is(:hover, :focus-within)) [data-class-relationship]:not([data-class-relationship="${kind}"]) { opacity: .15; }`).join('\n');

  function classLegendObstacles(routeFor, labelsByRelationship) {
    return relationshipLegendObstacles(routable, {
      pointsFor: relationship => routeFor(relationship).points,
      labelRectFor: relationship => labelsByRelationship.get(relationship),
    });
  }

  function hasVisibleLegend(boxes = types, canvas = viewBox, obstacles = classLegendObstacles(pathFor, finalLabelRects)) {
    return legendEntries.length > 0 && Boolean(measureLegend(legendEntries, legendLayout(...canvas, {
      obstacles, unfit: 'hide', contentBottom: contentBounds(boxes).maxY,
    })));
  }

  function renderLegend() {
    const obstacles = classLegendObstacles(pathFor, finalLabelRects);
    const canRemoveViewBox = () => withIsolatedDiagnosticRecording(() => {
      const autoCanvas = autoViewBox(types);
      const autoPlan = planClassRelationships(types, autoCanvas);
      return classRelationshipSceneFits(autoPlan, types, autoCanvas)
        && !predictedFixedWidthOverflow({
          viewBoxWidth: autoCanvas[0], viewBoxHeight: autoCanvas[1], readerFit: 'intrinsic-height', diagramType: 'class',
        })
        && ((rendererEnv().ARCHIFY_QUALITY_PROFILE || cd.meta?.quality_profile) !== 'showcase'
          || meetsDesktopReadabilityFloor(autoCanvas, minimumClassSourceTextPx(autoPlan.labelPlacement.labels), readerMinimumTextPx));
    });
    return renderResolvedLegend({
      entries: legendEntries,
      locale,
      layout: {
        ...legendLayout(...viewBox, { obstacles, canRemoveViewBox: discoverFixes ? canRemoveViewBox : undefined }),
        fixedMinimumTextPx: cd.meta?.viewBox ? minimumClassSourceTextPx(labelPlacement.labels) : undefined,
        onFixedLegendFailure(diagnostic, measured) {
          if (!canVerifyClassRepair()) return;
          addFixedLegendRepair(cd, diagnostic, measured,
            changes => verifyClassChanges(changes, { requireVisibleLegend: true }).verified);
        },
      },
      renderSwatch: legendSwatch,
    });
  }

  function renderSvg() {
    // Like the ERD, an automatic canvas lets the reader scroll a tall model
    // instead of shrinking member rows past legibility.
    const readerFit = cd.meta?.viewBox ? '' : ` data-reader-fit="intrinsic-height" data-reader-min-text="${readerMinimumTextPx}"`;
    const junctions = renderJunctions();
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(cd.meta, undefined, rendererEnv().ARCHIFY_QUALITY_PROFILE)} data-class-ui=""${foldLabels ? ' data-degradation-rung="1"' : ''}${readerFit}>
${svgAccessibleText(cd.meta, 'class')}
${renderDefinitions(renderMarkerDefs())}
        <style>
          svg[data-class-ui] .cl-zebra { fill: color-mix(in srgb, var(--cl-hue) 6%, transparent); }
          svg[data-class-ui] .cl-param { fill: color-mix(in srgb, var(--text) 72%, var(--text-muted)); }
${[...new Set(Object.values(KIND_TONE))].map((tone) => `          svg[data-class-ui] .cl-hue-${tone} { --cl-hue: var(--${tone}-stroke); }`).join('\n')}
          svg[data-class-ui] .cl-type { fill: var(--mask); stroke: color-mix(in srgb, var(--cl-hue) 46%, var(--lane-stroke)); }
          svg[data-class-ui] [data-class-kind="abstract"] .cl-type { stroke-dasharray: 5 3; stroke: color-mix(in srgb, var(--cl-hue) 64%, var(--lane-stroke)); }
          svg[data-class-ui] .cl-header { stroke: none; }
          svg[data-class-ui] .cl-cap { stroke: var(--cl-hue); pointer-events: none; }
          svg[data-class-ui] .cl-badge-chip { fill: var(--cl-hue); }
          svg[data-class-ui] .cl-badge-letter { fill: var(--mask); }
          svg[data-class-ui] .cl-stereotype { fill: var(--text-muted); letter-spacing: .04em; }
          svg[data-class-ui] .cl-rule { stroke: color-mix(in srgb, var(--cl-hue) 22%, var(--lane-stroke)); }
          svg[data-class-ui] .cl-vis { font-weight: 700; }
          svg[data-class-ui] .cl-vis-chip { fill: color-mix(in srgb, var(--text) 6%, transparent); }
          svg[data-class-ui] .cl-type-ref { fill: var(--text-muted); }
          svg[data-class-ui] .cl-punct { fill: var(--text-muted); opacity: .8; }
          svg[data-class-ui] .cl-member { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono CJK SC', 'PingFang SC', 'Microsoft YaHei', monospace; }
          svg[data-class-ui] .cl-dashed { stroke-dasharray: 6 4; }
          svg[data-class-ui] [data-connector-junction].cl-junction { fill: var(--arrow); }
          svg[data-class-ui] .cl-marker { stroke: var(--arrow); }
          svg[data-class-ui] .cl-marker-hollow { fill: var(--mask); }
          svg[data-class-ui] .cl-marker-filled { fill: var(--arrow); }
          svg[data-class-ui] .cl-legend-hit { fill: transparent; transition: fill .15s; }
          svg[data-class-ui] .cl-legend-hit:focus { outline: none; }
          svg[data-class-ui] .cl-legend-hit:focus-visible { stroke: var(--arrow); stroke-width: 1.5; }
          svg[data-class-ui] [data-legend-semantic-kind]:is(:hover, :focus-within) .cl-legend-hit { fill: var(--lane-fill); }
          svg[data-class-ui] [data-class-relationship] { transition: opacity .15s; }
${LEGEND_HOVER_RULES}${changeReview.active ? `
          svg[data-class-ui] [data-node-id][data-change-context] { --cl-hue: var(--text-dim); }
          svg[data-class-ui] [data-node-id][data-change="added"] { --cl-hue: var(--backend-stroke); }
          svg[data-class-ui] [data-node-id][data-change="modified"] { --cl-hue: var(--cloud-stroke); }
          svg[data-class-ui] [data-node-id][data-change="removed"] { --cl-hue: var(--security-stroke); }
          svg[data-class-ui] [data-node-id][data-class-kind][data-change] > .cl-type { fill: color-mix(in srgb, var(--cl-hue) 9%, var(--mask)); }
          svg[data-class-ui] [data-node-id][data-class-kind][data-change="added"] > .cl-type { stroke: var(--backend-stroke); stroke-width: 1.75; }
          svg[data-class-ui] [data-node-id][data-class-kind][data-change="modified"] > .cl-type { stroke: var(--cloud-stroke); stroke-width: 1.75; }
          svg[data-class-ui] [data-node-id][data-class-kind][data-change="removed"] > .cl-type { stroke: var(--security-stroke); stroke-width: 1.6; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }
          svg[data-class-ui] path[data-edge-from][data-change="removed"] { stroke: var(--security-stroke); stroke-width: 1.6; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }
          svg[data-class-ui] .cl-marker-added { stroke: var(--backend-stroke); }
          svg[data-class-ui] .cl-marker-added .cl-marker-filled { fill: var(--backend-stroke); }
          svg[data-class-ui] .cl-marker-modified { stroke: var(--cloud-stroke); }
          svg[data-class-ui] .cl-marker-modified .cl-marker-filled { fill: var(--cloud-stroke); }
          svg[data-class-ui] .cl-marker-removed { stroke: var(--security-stroke); }
          svg[data-class-ui] .cl-marker-removed .cl-marker-filled { fill: var(--security-stroke); }` : ''}
          svg[data-class-ui] [data-node-id][data-class-kind][data-emphasis] > .cl-type { stroke-width: 2.4; }
          @media (prefers-reduced-motion: reduce) { svg[data-class-ui] * { transition: none !important; } }
        </style>

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Relationships (before types for correct z-order) -->
${relationships.map((relationship, index) => (renderableRelationship(relationship) ? renderRelationshipPath(relationship, index) : '')).filter(Boolean).join('\n')}${junctions ? `\n${junctions}` : ''}

        <!-- Types -->
${[...types.values()].map(renderType).join('\n\n')}

        <!-- Relationship labels -->
${relationships.map((relationship, index) => (renderableRelationship(relationship) ? renderRelationshipLabel(relationship, index) : '')).filter(Boolean).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
  }

  const plan = { busPaths, busGroups, pathFor: routeForPinnedLabel(pathFor, routable), connectionEndpointSide, labelPlacement,
    cornerPolicy, connectorPathFor, connectorSegmentsFor };
  function repairSceneFits(movedLabelIndex) {
    return [...types.values()].every(({ x, y, width, height }) =>
      isFinitePoint(x, y, width, height) && x >= -EDGE_EPSILON && y >= -EDGE_EPSILON
      && x + width <= viewBox[0] + EDGE_EPSILON && y + height <= viewBox[1] + EDGE_EPSILON)
      && classRelationshipSceneFits(plan, types, viewBox, movedLabelIndex);
  }

  function automaticGridFits() {
    return routable.length === relationships.length
      && meetsDesktopReadabilityFloor(viewBox, minimumClassSourceTextPx(labelPlacement.labels), readerMinimumTextPx)
      && repairSceneFits();
  }
  // Keep a readable two-column stack as a fallback, but let the selector
  // compare the remaining candidates at the same crossing count.
  function gridConflicts() {
    return Number(qualityProfile === 'showcase' && viewBox[1] > viewBox[0]
      && placedTypes.length >= 6 && placedTypes.every(type => type.col <= 1));
  }
  return { validateClassDiagram, buildLayoutReport, renderSvg, repairSceneFits, plan, relationships, automaticGridFits, gridConflicts };
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram, template, outPath, sourceEvidence, sourceWarnings } = loadDiagram({
    rendererDir: __dirname,
    diagramType: 'class',
    defaultExample: 'payments.class.json',
    argv: cliArgs,
  });

  const { validateClassDiagram, buildLayoutReport, renderSvg } = compileClass(diagram, { template, sourceEvidence });
  if (layoutJsonMode) {
    let report;
    try {
      validateClassDiagram();
      report = buildLayoutReport();
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      report = { ...buildLayoutReport(), ...rendererFailure(error), contract: 'archify-class-layout-v1' };
      runtime.exitCode = 1;
    }
    // No process.exit() here: let the write drain first, since exit would
    // discard the part of the report still buffered for a pipe.
    runtime.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    validateClassDiagram();
    writeDiagram({
      warnings: sourceWarnings,
      outPath,
      template,
      diagramType: 'class',
      meta: diagram.meta,
      svg: renderSvg(),
      cards: diagram.cards,
      sourceEvidence,
      diagram,
      layoutReport: buildLayoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
