import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderDefinitions, renderSemanticSigil, textUnits } from '../shared/utils.mjs';
import { loadDiagram, writeDiagram } from '../shared/cli.mjs';
import {
  animateAttr,
  focusEdgeAttrs,
  focusNodeAttrs,
  focusNodeTitle,
  svgAccessibleText,
  svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import { duplicateDeclarationDiagnostics, throwDiagnosticProblems, withDiagnosticRecordingSuppressed, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addFixedLegendRepair, addReferenceBundles, addVerifiedSceneRepair, applyRepairChanges, oneEditAway, referenceProbe } from '../shared/reference-repair.mjs';
import { svgPathIsOrthogonal } from '../shared/svg-path-analysis.mjs';
import {
  meetsDesktopReadabilityFloor,
  MIN_PROJECTED_NODE_TEXT_PX,
  predictedFixedWidthOverflow,
  projectedNodeTextPx,
} from '../shared/desktop-readability.mjs';
import {
  legendFootprint,
  measureLegend,
  relationshipLegendObstacles,
  resolveLegend,
  renderLegend as renderResolvedLegend,
} from '../shared/legend.mjs';
import { nodeTextFit, fittedNodeFontSize } from '../shared/text-fit.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeEdgeLabelExtraWidth, changeItemAttrs, changeLegendEntries, changeNodeAttrs, changeReviewFor, changeStrokeVar, isChangeMarked, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import {
  DEFAULT_ER_GRID,
  bandedLayout,
  entityHeight,
  erGridLayout,
  resolveEntityPos,
  resolvedEntityWidth,
  validateErGridPlacement,
} from './grid.mjs';
import {
  asArray,
  automaticPortSpread,
  arrowClassMap,
  chosenSide,
  cleanAmbiguousCorridorProblems,
  cleanCrossingProblems,
  cleanEndpointSideProblems,
  cleanFlowProblems,
  cleanLabelRouteClearanceProblems,
  cleanRouteRhythmProblems,
  collectLabelCanvasOverflow,
  isFinitePoint,
  labelPoint,
  legacyDefaultFromSide,
  legacyDefaultToSide,
  properSegmentIntersection,
  rectsOverlap,
  roundedPath,
  roundedPathSegments,
  routeBudgetMetrics,
  routePointsValue,
  segmentIntersectsRect,
  segmentRectClearance,
  suggestComponentSeparation,
  suggestLabelObstacleFix,
  variantAccent,
} from '../shared/geometry.mjs';
import { createRouter, hasAuthoredLabelPlacement } from '../architecture/routing.mjs';
import { drawnPathRectClearance, hasNewPinnedLabelCompetitor, pinnedLabelFitsNewRoute, prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import { fallbackLabelRouteDistance, placeAutomaticLabels } from '../shared/automatic-labels.mjs';
import { entityBox, connectionPath as relationshipPath } from '../shared/layout-report.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

function compileErd(er, { template, sourceEvidence, discoverFixes = true }) {
  const grid = erGridLayout(er);
  const qualityProfile = process.env.ARCHIFY_QUALITY_PROFILE || er.meta?.quality_profile;
  const showcaseQuality = qualityProfile === 'showcase';
  const readerMinimumTextPx = 7.5;
  const ENTITY_OVERLAP_PADDING = 0;

  const layout = {
    margin: 24,
    legendH: 34,
    padX: 12,
    keyWidth: 30,
    keyFont: 9,
    headerFont: 13,
    headerFontMinimum: 10,
    rowFont: 11,
    rowFontMinimum: 9,
    typeFont: 10.5,
    typeFontMinimum: 9,
    minRelationshipLength: 24,
  };

  const KEY_ACCENT = { pk: 't-database', fk: 't-messagebus', uk: 't-muted' };
  // Each key role is a tinted badge; the badge carries the role so the stylesheet
  // tints it in the role's own family and the legend hover can find it.
  const KEY_BADGE_W = 22;
  const KEY_BADGE_GAP = 3;
  const KEY_BADGE_INSET = 2;
  const DOMAIN_CAPTION_FONT = 9;
  const ROW_CHANGE_BADGE_FONT = 9;

  // A column can carry more than one key role: a junction table's tenant_id is
  // both part of the primary key and a foreign key to tenant.id, and stating only
  // one of the two roles would claim less than the schema does. `key` is a role or
  // a list of roles, and a role named twice still draws once.
  const KEY_ROLE_GAP = 5;

  function keyRoles(attribute) {
    const key = attribute?.key;
    const roles = typeof key === 'string' ? [key] : asArray(key);
    return [...new Set(roles)];
  }

  // The run of badges one row's roles occupy past the column's start (the first
  // badge sits a small inset to the left of it), so the column can be sized from it.
  function keyGlyphWidth(roles) {
    if (!roles.length) return 0;
    return roles.length * KEY_BADGE_W + (roles.length - 1) * KEY_BADGE_GAP - KEY_BADGE_INSET;
  }

  // One key column per table, floored at the shared width so a table that states a
  // single role keeps the alignment every earlier diagram already has.
  function keyColumnWidth(entity) {
    const widest = asArray(entity?.attributes)
      .reduce((max, attribute) => Math.max(max, keyGlyphWidth(keyRoles(attribute))), 0);
    // The trailing gap is the porch between the last marker and the field name.
    return Math.max(layout.keyWidth, widest ? widest + KEY_ROLE_GAP : 0);
  }

  // One glyph per role, each in its legend's own ink so a composite key reads as
  // two known markers rather than one unfamiliar token.
  function renderKeyBadge(role, x, baseline) {
    return `<rect x="${x}" y="${baseline - 10}" width="${KEY_BADGE_W}" height="13" rx="3" class="er-key-badge" data-er-badge="${esc(role)}"/><text data-detail="context" x="${x + KEY_BADGE_W / 2}" y="${baseline}" class="${KEY_ACCENT[role] || 't-muted'}" font-size="${layout.keyFont}" font-weight="600">${esc(role.toUpperCase())}</text>`;
  }

  function renderKeyGlyphs(attribute, x0, baseline) {
    return keyRoles(attribute)
      .map((role, index) => renderKeyBadge(role, x0 - KEY_BADGE_INSET + index * (KEY_BADGE_W + KEY_BADGE_GAP), baseline))
      .join('');
  }

  // ---- Measure entities from the banded grid -----------------------------------
  // Header and row metrics live in the grid contract so the banded layout and the
  // renderer can never disagree about a box's height.
  const metrics = grid ?? DEFAULT_ER_GRID;

  // Widening a table moves grid columns and route endpoints, just like widening
  // a relationship-label gap. Leave those coordinates alone when they are pinned.
  const gridOwnsGeometry = grid
    && !asArray(er.entities).some((entity) => Array.isArray(entity.pos))
    && !asArray(er.relationships).some((relationship) => relationship.via?.length || relationship.labelAt
      || (relationship.route && relationship.route !== 'auto')
      || relationship.channelX !== undefined || relationship.channelY !== undefined);
  const autoGridGeometry = gridOwnsGeometry && !Array.isArray(er.meta?.viewBox);

  function rowTextWidth(attribute) {
    const nameWidth = textUnits(attribute.name) * nodeTextFit.widthFactor * layout.rowFont;
    const typeWidth = textUnits(attributeTypeText(attribute)) * nodeTextFit.widthFactor * layout.typeFont;
    return nameWidth + (typeWidth ? typeWidth + 8 : 0);
  }

  function entityDiffGutter(entity) {
    return asArray(entity.attributes).some(isChangeMarked) ? 18 : 0;
  }

  function rowInsets(entity) {
    return layout.padX * 2 + entityDiffGutter(entity) + keyColumnWidth(entity);
  }

  const measuredEntities = asArray(er.entities).map((entity) => {
    const attributes = asArray(entity.attributes);
    const baseWidth = resolvedEntityWidth(entity, grid);
    let width = baseWidth;
    if (autoGridGeometry && er.layout?.entityW === undefined && entity.width === undefined) {
      const widestRow = attributes.reduce((max, attribute) => Math.max(max, rowTextWidth(attribute)), 0);
      width = Math.max(baseWidth, Math.ceil(widestRow + rowInsets(entity)));
    }
    return {
      ...entity,
      attributes,
      width,
      height: entityHeight({ ...entity, attributes }, grid ?? DEFAULT_ER_GRID),
    };
  });

  // A relationship label is semantic data and the smallest text the diagram
  // carries: at the shared 8-unit default it projects to ~7.0px on a tall canvas,
  // under the 7.5px the canvas declares.
  const RELATIONSHIP_LABEL_FONT = 9;
  // The label's advance is measured from that size, not from a literal: the mask
  // the renderer draws, the rect the layout checks measure, and the obstacle the
  // legend measures must be the same rectangle, or a label can sit on a table edge
  // with no diagnostic (the checks would be measuring a narrower box than the ink).
  const RELATIONSHIP_LABEL_ADVANCE = 0.62;
  const relationshipLabelWidth = (label, relationship = null) => Math.max(30, textUnits(label) * RELATIONSHIP_LABEL_FONT * RELATIONSHIP_LABEL_ADVANCE + 10) + changeEdgeLabelExtraWidth(relationship);

  // A label between two neighbouring columns is drawn in the gap between them:
  // on the straight line of a same-row relationship, or across the channel of a
  // bent one. The fixed gap was narrower than an ordinary two-word label plus the
  // cardinality glyph at each table edge, so most first drafts failed with a
  // label drawn over a table. When the grid owns every coordinate (no pinned
  // position, route, channel, or label point refers to absolute geometry), each
  // such gap widens just enough for its widest label to clear both glyphs.
  const LABEL_GLYPH_CLEARANCE = 24 + 4;
  function labelColumnGaps() {
    if (!autoGridGeometry) return null;
    const rawEntities = asArray(er.entities);
    const rawRelationships = asArray(er.relationships);
    const byId = new Map(rawEntities.map((entity) => [entity.id, entity]));
    const gaps = new Map();
    for (const relationship of rawRelationships) {
      if (!relationship.label) continue;
      const from = byId.get(relationship.from);
      const to = byId.get(relationship.to);
      if (![from?.col, to?.col].every(Number.isInteger) || Math.abs(from.col - to.col) !== 1) continue;
      const gap = Math.min(from.col, to.col);
      const demand = Math.ceil(relationshipLabelWidth(relationship.label, relationship) + LABEL_GLYPH_CLEARANCE * 2);
      gaps.set(gap, Math.max(gaps.get(gap) || 0, demand));
    }
    return gaps.size ? gaps : null;
  }

  const bands = grid ? bandedLayout(measuredEntities, grid, { columnGaps: labelColumnGaps() }) : null;

  function placeEntities(tables, bands) {
    return new Map(tables.map((entity) => {
      const [x, y] = resolveEntityPos(entity, grid, bands);
      return [entity.id, { ...entity, x, y, cx: x + entity.width / 2, cy: y + entity.height / 2 }];
    }));
  }

  const entities = placeEntities(measuredEntities, bands);
  const relationships = asArray(er.relationships);

  // ---- Domain bands ------------------------------------------------------------
  // A `tag` names a domain, and a domain has to read as one block. The band is
  // measured from the placed boxes of the entities that carry the tag, so it
  // follows the authored grid instead of introducing a second layout pass. Only a
  // block the members actually fill earns a band: a tag whose members are spread
  // across the canvas is a grouping the author did not actually make, and drawing
  // a band around the gap would claim a structure the table placement contradicts.
  // Since the band is the only place a domain name is drawn, an unbandable tag is
  // refused rather than published unnamed; see `erd/domain-not-drawn`.
  const DOMAIN_PAD_X = 12;
  const DOMAIN_PAD_TOP = 18;
  const DOMAIN_PAD_BOTTOM = 8;
  const DOMAIN_CAPTION_GAP = 4;

  // A domain is drawn as a band when its members fill a solid rectangle of grid
  // cells: every cell of the bounding box holds one of them, so the band encloses
  // no cell the domain does not own. A single row or column, the common case, is
  // that same claim with one dimension of one; an L or diagonal is not contiguous.
  function gridRunIsContiguous(members) {
    const cols = members.map((entity) => entity.col);
    const rows = members.map((entity) => entity.row);
    const cells = new Set(members.map((entity) => `${entity.row}:${entity.col}`));
    if (cells.size !== members.length) return false;
    const box = (Math.max(...cols) - Math.min(...cols) + 1) * (Math.max(...rows) - Math.min(...rows) + 1);
    return cells.size === box;
  }

  // A band is measured from grid cells, so it can only follow a table that is
  // placed by them. A table that also declares `pos` is drawn at that point
  // whatever its cells say, and banding it would wrap a box the domain does not
  // own around wherever the author put it.
  function placedByGrid(entity) {
    return Number.isInteger(entity.row) && Number.isInteger(entity.col)
      && !(Array.isArray(entity.pos) && entity.pos.length === 2);
  }

  const domainGroups = (() => {
    const byTag = new Map();
    for (const entity of entities.values()) {
      if (!entity.tag) continue;
      if (!byTag.has(entity.tag)) byTag.set(entity.tag, []);
      byTag.get(entity.tag).push(entity);
    }
    const groups = [];
    for (const [tag, members] of byTag) {
      if (!members.every(placedByGrid)) continue;
      if (!gridRunIsContiguous(members)) continue;
      groups.push({ tag, members });
    }
    return groups;
  })();

  // A band is the only place a domain name is drawn, because the header carries
  // the table title alone. A tag whose members cannot form one therefore loses its
  // name from the canvas while the tables look complete, so the render refuses the
  // document instead of drawing a domain the reader cannot name.
  const unlabelableDomains = (() => {
    const banded = new Set(domainGroups.map((group) => group.tag));
    const byTag = new Map();
    for (const entity of entities.values()) {
      if (!entity.tag || banded.has(entity.tag)) continue;
      if (!byTag.has(entity.tag)) byTag.set(entity.tag, []);
      byTag.get(entity.tag).push(entity);
    }
    return [...byTag.entries()].map(([tag, members]) => {
      const gridPlaced = members.every(placedByGrid);
      // Two members can share a cell, which the grid placement check already
      // reports with the pair that has to move; do not also blame the block.
      const sharedCell = gridPlaced
        && new Set(members.map((entity) => `${entity.row}:${entity.col}`)).size !== members.length;
      return {
        tag,
        members,
        reason: sharedCell ? 'shared-cell' : gridPlaced ? 'scattered' : 'no-grid',
        offGrid: members.filter((entity) => !placedByGrid(entity)).map((entity) => entity.id),
      };
    });
  })();

  // The band box and the caption the band draws, measured once so the drawing and
  // the capacity check cannot disagree about where the domain name lands.
  function domainBandBox(members) {
    const minX = Math.min(...members.map((entity) => entity.x));
    const minY = Math.min(...members.map((entity) => entity.y));
    const maxX = Math.max(...members.map((entity) => entity.x + entity.width));
    const maxY = Math.max(...members.map((entity) => entity.y + entity.height));
    return {
      x: minX - DOMAIN_PAD_X,
      y: minY - DOMAIN_PAD_TOP,
      width: maxX - minX + DOMAIN_PAD_X * 2,
      height: maxY - minY + DOMAIN_PAD_TOP + DOMAIN_PAD_BOTTOM,
    };
  }

  function domainBandCaption(box) {
    return { x: box.x + 10, y: box.y + 13 };
  }

  function domainCaptionRect(box, tag) {
    return {
      x: domainBandCaption(box).x - 2,
      y: box.y - 7,
      width: Math.ceil(textUnits(tag) * (DOMAIN_CAPTION_FONT * nodeTextFit.widthFactor + 0.8) + 14),
      height: 15,
    };
  }

  function rectContains(outer, inner) {
    return inner.x >= outer.x && inner.y >= outer.y
      && inner.x + inner.width <= outer.x + outer.width
      && inner.y + inner.height <= outer.y + outer.height;
  }

  // Each domain owns one hue that its band and its tables share, so a table's
  // domain reads from its header before the band caption is found. Untagged
  // tables keep the schema's database hue.
  const DOMAIN_HUES = ['database', 'frontend', 'backend', 'cloud', 'messagebus', 'security'];
  const domainHue = new Map();
  for (const entity of entities.values()) {
    if (entity.tag && !domainHue.has(entity.tag)) domainHue.set(entity.tag, DOMAIN_HUES[domainHue.size % DOMAIN_HUES.length]);
  }
  const hueClassOf = (tag) => `er-hue-${(tag && domainHue.get(tag)) || 'database'}`;

  function renderDomainBands() {
    if (!domainGroups.length) return '';
    return domainGroups.map(({ tag, members }) => {
      const box = domainBandBox(members);
      const caption = domainBandCaption(box);
      const pill = domainCaptionRect(box, tag);
      return `        <g data-domain-band="${esc(tag)}" class="${hueClassOf(tag)}">
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="12" class="c-lane er-band" stroke-width="1"/>
          <rect x="${pill.x}" y="${pill.y}" width="${pill.width}" height="${pill.height}" rx="7.5" class="c-mask"/>
          <rect x="${pill.x}" y="${pill.y}" width="${pill.width}" height="${pill.height}" rx="7.5" class="er-band-pill"/>
          <text data-domain-label="" x="${caption.x + 5}" y="${box.y + 3.6}" class="t-muted er-band-label" font-size="${DOMAIN_CAPTION_FONT}" font-weight="700">${esc(tag)}</text>
        </g>`;
    }).join('\n');
  }

  const entitySteps = new Map();
  for (const [index, relationship] of relationships.entries()) {
    if (!entitySteps.has(relationship.from)) entitySteps.set(relationship.from, index);
    if (!entitySteps.has(relationship.to)) entitySteps.set(relationship.to, index + 1);
  }
  for (const [index, entity] of asArray(er.entities).entries()) {
    if (!entitySteps.has(entity.id)) entitySteps.set(entity.id, index);
  }

  // ---- Cardinality -------------------------------------------------------------
  // A relationship reads `from` -> `to` and both ends declare their own maximum.
  // The schema requires each one, so an unstated maximum fails validation before
  // rendering instead of reading as a fact the author never asserted; this
  // fallback only keeps an already-invalid diagram from crashing the renderer.
  function cardinalityOf(relationship, endpoint) {
    const value = endpoint === 'from' ? relationship.fromCardinality : relationship.toCardinality;
    if (value === 'one' || value === 'many') return value;
    return endpoint === 'from' ? 'many' : 'one';
  }

  function optionalOf(relationship, endpoint) {
    return (endpoint === 'from' ? relationship.fromOptional : relationship.toOptional) === true;
  }

  // `identifying: false` is a fact about the key and the dashed line is how this
  // renderer draws that fact, so the flag owns the dash. The schema rejects a
  // `variant` that would contradict it; this precedence keeps a document that
  // reached the renderer without passing the schema from drawing the
  // relationship solid.
  function markerStyleOf(relationship) {
    if (relationship.identifying === false) return 'dashed';
    return relationship.variant ?? 'default';
  }

  function cardinalityMarkerId(relationship, endpoint) {
    const cardinality = cardinalityOf(relationship, endpoint);
    const optional = optionalOf(relationship, endpoint) ? '-optional' : '';
    const change = changeStrokeVar(relationship) ? `-change-${relationship.change}` : '';
    return `er-${cardinality}${optional}-${endpoint === 'from' ? 'start' : 'end'}${change}`;
  }

  // Crow's foot notation: the foot opens toward the entity whose cardinality it
  // describes. The toes touch that entity at the path endpoint and the apex sits
  // one foot back along the relationship, so the glyph reads as "many rows here"
  // rather than as an arrowhead pointing away from the table it describes.
  // `start` markers are mirrored because an oriented marker's +x axis points
  // along the path direction, which leaves the from-endpoint heading outward.
  // The glyph is drawn in the muted text ink rather than the shared arrow token:
  // at the light theme's arrow colour a crow's foot over a table fill sits near
  // 2:1 contrast and reads as a smudge.
  //
  // The optionality ring sits past the apex rather than inside the toes. Both
  // facts are about the same end, so a ring centred on the foot would be
  // bisected by its middle toe and read as one muddy shape instead of
  // "zero or many".
  const MARKER_GLYPH_WIDTH = 24;
  const MARKER_TOE_X = 22;
  const MARKER_APEX_X = 8;
  const MARKER_CIRCLE_X = 3.5;
  // The glyph spans y 1..15, so two ports closer than this draw overlapping
  // symbols and the side reads as one lattice instead of N cardinalities.
  const MARKER_HEIGHT = 14;
  const MARKER_STROKE_WIDTH = 1.75;
  // One glyph source for the relationship markers and the legend swatches, so the
  // legend can never teach a different symbol than the lines draw.
  function cardinalityGlyphParts({ cardinality, optional, mirror = false }) {
    const flip = (x) => (mirror ? MARKER_TOE_X - x : x);
    const parts = [];
    if (cardinality === 'many') {
      parts.push(`<path d="M ${flip(MARKER_APEX_X)} 8 L ${flip(MARKER_TOE_X)} 1 M ${flip(MARKER_APEX_X)} 8 L ${flip(MARKER_TOE_X)} 8 M ${flip(MARKER_APEX_X)} 8 L ${flip(MARKER_TOE_X)} 15"/>`);
    } else if (cardinality === 'one') {
      parts.push(`<path d="M ${flip(17)} 1 L ${flip(17)} 15"/>`);
    }
    if (optional) {
      // The ring sits on the relationship line, so the line has to be masked
      // under it: a stroked circle alone leaves the dashes running through the
      // middle and the symbol reads as a crossed-out dot.
      parts.push(`<circle cx="${flip(MARKER_CIRCLE_X)}" cy="8" r="2.6" class="c-mask"/>`);
      parts.push(`<circle cx="${flip(MARKER_CIRCLE_X)}" cy="8" r="2.6"/>`);
    }
    return parts;
  }

  function cardinalityMarkerMarkup(id, { cardinality, optional, mirror, strokeVar = '--text-muted' }) {
    const refX = mirror ? 0 : MARKER_TOE_X;
    return `          <marker id="${esc(id)}" markerWidth="${MARKER_GLYPH_WIDTH}" markerHeight="18" refX="${refX}" refY="8" orient="auto" markerUnits="userSpaceOnUse" class="a-default" style="stroke: var(${strokeVar})" stroke-width="${MARKER_STROKE_WIDTH}">
            ${cardinalityGlyphParts({ cardinality, optional, mirror }).join('\n            ')}
          </marker>`;
  }

  function renderCardinalityDefs() {
    const used = new Set();
    for (const relationship of relationships) {
      used.add(`${cardinalityOf(relationship, 'from')}|${optionalOf(relationship, 'from')}|start`);
      used.add(`${cardinalityOf(relationship, 'to')}|${optionalOf(relationship, 'to')}|end`);
    }
    const ids = [];
    for (const cardinality of ['one', 'many']) {
      for (const optional of [false, true]) {
        for (const end of ['start', 'end']) {
          ids.push({ id: `er-${cardinality}${optional ? '-optional' : ''}-${end}`, cardinality, optional, mirror: end === 'start', key: `${cardinality}|${optional}|${end}` });
        }
      }
    }
    const markup = ids.filter((entry) => used.has(entry.key))
      .map((entry) => cardinalityMarkerMarkup(entry.id, entry));
    const changed = new Map();
    for (const relationship of relationships) {
      const strokeVar = changeStrokeVar(relationship);
      if (!strokeVar) continue;
      for (const endpoint of ['from', 'to']) {
        const id = cardinalityMarkerId(relationship, endpoint);
        if (changed.has(id)) continue;
        changed.set(id, cardinalityMarkerMarkup(id, {
          cardinality: cardinalityOf(relationship, endpoint),
          optional: optionalOf(relationship, endpoint),
          mirror: endpoint === 'from',
          strokeVar,
        }));
      }
    }
    markup.push(...changed.values());
    if (!markup.length) return '';
    return `\n          <!-- Cardinality symbols -->\n${markup.join('\n')}`;
  }

  // ---- Legend ------------------------------------------------------------------
  // The ERD kinds are column keys and relationship ends, not `data-node-kind`
  // values, so the Viewer's counted node lens would mark every entry as zero.
  // The entries stay static and highlight their matches in the SVG on hover.
  const LEGEND_CATALOG = ['pk', 'fk', 'uk', 'one', 'many', 'optional']
    .map((kind) => ({ kind, label: i18nText(er.meta.locale, `legend.erd.${kind}`), interactive: false }));
  const KEY_KINDS = new Set(['pk', 'fk', 'uk']);

  // The kinds one relationship shows at its two ends; the legend hover matches
  // a route and its label by this list.
  function relationshipEnds(relationship) {
    const ends = new Set([cardinalityOf(relationship, 'from'), cardinalityOf(relationship, 'to')]);
    if (optionalOf(relationship, 'from') || optionalOf(relationship, 'to')) ends.add('optional');
    return [...ends];
  }

  const presentKinds = new Set();
  for (const entity of entities.values()) {
    for (const attribute of entity.attributes) {
      for (const role of keyRoles(attribute)) presentKinds.add(role);
    }
  }
  for (const relationship of relationships) {
    for (const kind of relationshipEnds(relationship)) presentKinds.add(kind);
  }

  // The reserved legend band: its baseline sits this far above the canvas bottom,
  // and its labels are set at this size. Both are part of the band's footprint.
  const LEGEND_BASELINE_GAP = 16;
  const LEGEND_FONT_SIZE = 10;
  const LEGEND_KEY_SWATCH = 22;
  const LEGEND_END_SWATCH = 30;
  // Extra space before the first relationship entry that follows a key entry, so
  // the divider between the column and relationship groups has room on both sides.
  const LEGEND_GROUP_LEAD = 10;

  // The shared renderer sets labels two units above the measured font size, so
  // each entry reserves that difference and the hover pill never overlaps its
  // neighbour. Computed from the resolved label, so an authored label is measured.
  // A table whose columns changed is itself part of the change, so the review
  // treats it as modified for context purposes even without an authored mark.
  const entitiesWithChangedColumns = new Set(
    [...entities.values()]
      .filter((entity) => asArray(entity.attributes).some((attribute) => attribute.change && attribute.change !== 'unchanged'))
      .map((entity) => entity.id),
  );
  const changeReview = changeReviewFor({
    nodes: [...entities.values()].map((entity) => (
      entity.change || !entitiesWithChangedColumns.has(entity.id) ? entity : { ...entity, change: 'modified' }
    )),
    edges: relationships,
  });

  function entityChangeAttrs(entity) {
    if (!entity.change && entitiesWithChangedColumns.has(entity.id)) {
      return `${entity.emphasis === true ? ' data-emphasis=""' : ''} data-change-context="neighbour"`;
    }
    return changeNodeAttrs(changeReview, entity);
  }

  const erLegendEntries = [
    ...resolveLegend(er.meta?.legend, LEGEND_CATALOG, presentKinds).map((entry, index, all) => {
      const isKey = KEY_KINDS.has(entry.kind);
      const lead = !isKey && index > 0 && KEY_KINDS.has(all[index - 1].kind) ? LEGEND_GROUP_LEAD : 0;
      return {
        ...entry,
        lead,
        swatchWidth: (isKey ? LEGEND_KEY_SWATCH : LEGEND_END_SWATCH) + lead,
        trailingWidth: Math.ceil(textUnits(entry.label) * 2 * 0.62),
      };
    }),
    ...changeLegendEntries(changeReview, er.meta?.legend, er.meta.locale).map((entry) => ({ ...entry, lead: 0, trailingWidth: Math.ceil(textUnits(entry.label) * 2 * 0.62) })),
  ];

  // One layout object for the reserved legend band, shared by the sizing probe
  // and the render call so the drawing area is never sized against a different
  // strip than the one the legend is placed into.
  function legendLayout(width, height, { obstacles = [], unfit = 'error', contentBottom, canRemoveViewBox } = {}) {
    return {
      x: layout.margin,
      fixedViewBox: er.meta?.viewBox,
      qualityProfile: er.meta?.quality_profile,
      canRemoveViewBox,
      baselineY: height - LEGEND_BASELINE_GAP,
      width: width - layout.margin * 2,
      fontSize: LEGEND_FONT_SIZE,
      minTitleY: contentBottom + 8,
      obstacles,
      unfit,
      diagramType: 'erd',
    };
  }

  // The default legend is part of the generated content, so the drawing area is
  // sized to hold it: a reserved strip that is a few units short grows the
  // canvas instead of dropping the key. An authored `meta.viewBox` is a fixed
  // area, and there the same measurement raises the capacity diagnostic.
  function sizeAutoCanvas(initialWidth, maxY) {
    let width = initialWidth;
    let footprint = legendFootprint(erLegendEntries, { width: Math.max(1, width - layout.margin * 2) });
    if (footprint.minWidth > width - layout.margin * 2) {
      width = Math.ceil(footprint.minWidth + layout.margin * 2);
      footprint = legendFootprint(erLegendEntries, { width: width - layout.margin * 2 });
    }
    let height = Math.ceil(maxY + layout.margin + layout.legendH + footprint.extraHeight);
    // The shared measurement decides whether the strip fits; each attempt adds a
    // whole band, so the loop ends after at most a few rounds.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (measureLegend(erLegendEntries, legendLayout(width, height, { unfit: 'hide', contentBottom: maxY }))) break;
      height += layout.legendH;
    }
    return [width, height];
  }

  function autoViewBox(tables, domainGroups = [], domainCaptions = []) {
    const maxX = Math.max(0, ...tables.map((entity) => entity.x + entity.width));
    const maxY = Math.max(0, ...tables.map((entity) => entity.y + entity.height));
    const base = sizeAutoCanvas(Math.ceil(maxX + layout.margin), maxY);
    if (!showcaseQuality || !domainGroups.length) return base;
    const domainRight = Math.max(
      base[0],
      ...domainGroups.map(({ members }) => Math.ceil(domainBandBox(members).x + domainBandBox(members).width + 4)),
      ...domainCaptions.map((caption) => Math.ceil(caption.x + caption.width + layout.margin)),
    );
    if (domainRight <= base[0]) return base;
    const grown = sizeAutoCanvas(domainRight, maxY);
    return meetsDesktopReadabilityFloor(grown, minimumErSourceTextPx({ entities, domainGroups }), readerMinimumTextPx)
      ? grown : base;
  }

  // The legends are measured before routing exists (this runs at module load), so
  // the probe covers the sizing failure modes — label width and band height. A
  // route or label that later collides with the placed band is a real capacity
  // failure and keeps its diagnostic.
  function layoutScene(measuredEntities, bands, entities, domainGroups) {
    const domainCaptions = domainGroups.map(({ tag, members }) => domainCaptionRect(domainBandBox(members), tag));
    return {
      measuredEntities,
      bands,
      entities,
      domainGroups,
      domainCaptions,
      viewBox: er.meta?.viewBox ?? autoViewBox([...entities.values()], domainGroups, domainCaptions),
    };
  }

  const scene = layoutScene(measuredEntities, bands, entities, domainGroups);
  const { viewBox } = scene;

  // ---- Routing -----------------------------------------------------------------
  // Relationships that would share one corridor get a deterministic lane each, so
  // two routes never sit on the identical channel line. The lane is only a
  // preference: a lane that breaks the endpoint contract or hits an entity is
  // skipped and the shared candidate families run unchanged.
  const LANE_STEP = 12;

  function relationshipLabelBox(relationship, [lx, ly]) {
    const width = relationshipLabelWidth(relationship.label, relationship);
    return { x: lx - width / 2, y: ly - 10, width, height: 14 };
  }

  // A cardinality glyph is 14 units tall, so two relationships leaving the same
  // table side must sit at least this far apart: the shared 14px spread put them
  // close enough to read as one shape. The trunk bridge below is derived from it.
  const ERD_PORT_SPACING = 24;
  const PORT_INSET = 16;
  const GLYPH_HALF_HEIGHT = 10;

  // The shared router defaults to dominant-axis inference. ERDs use horizontal
  // faces for tables in different columns so their fan-in shares one face.
  function legacySide(relationship, endpoint, entities) {
    const from = entities.get(relationship.from);
    const to = entities.get(relationship.to);
    if (!from || !to) return undefined;
    return endpoint === 'source' ? legacyDefaultFromSide(from, to) : legacyDefaultToSide(from, to);
  }

  function depthOrderedPorts(entities) {
    const ranks = Object.fromEntries(['cx', 'cy'].map(axis => {
      const coordinates = [...new Set([...entities.values()].map(table => table[axis]))].sort((a, b) => a - b);
      return [axis, new Map(coordinates.map((value, rank) => [value, rank]))];
    }));
    return (relationship, endpoint, side) => {
      const table = entities.get(endpoint === 'source' ? relationship.from : relationship.to);
      const peer = entities.get(endpoint === 'source' ? relationship.to : relationship.from);
      const [along, depth] = isHorizontalSide(side) ? ['cy', 'cx'] : ['cx', 'cy'];
      const position = ranks[along].get(peer[along]);
      const separation = Math.abs(ranks[depth].get(peer[depth]) - ranks[depth].get(table[depth]));
      // The closer peer needs the port toward that row or column when two peers
      // align. Leave the primary order intact for peers that do not align.
      return position * (2 * entities.size) - Math.sign(peer[along] - table[along]) * separation;
    };
  }

  function outerRowRoutes({ entities, domainCaptions, viewBox }, portOrderFor) {
    const routes = new Map();
    const reservedPorts = new Map();
    if (!autoGridGeometry) return { routes, reservedPorts };
    const sideFor = (relationship, endpoint) => legacySide(relationship, endpoint, entities);
    const tables = [...entities.values()].filter(table => Number.isInteger(table.row) && Number.isInteger(table.col));
    const minRow = Math.min(...tables.map(table => table.row));
    const maxRow = Math.max(...tables.map(table => table.row));
    const eligible = relationships.filter(relationship => {
      if (!relationshipAutoRouted(relationship) || relationship.fromSide || relationship.toSide
          || ['labelDx', 'labelDy', 'labelSegment'].some(key => relationship[key] !== undefined)) return false;
      const from = entities.get(relationship.from);
      const to = entities.get(relationship.to);
      if (from.row !== to.row || (from.row !== minRow && from.row !== maxRow)) return false;
      const facing = { start: sideAnchor(from, sideFor(relationship, 'source')),
        end: sideAnchor(to, sideFor(relationship, 'target')) };
      return tables.some(table => table.row === from.row && (table.col - from.col) * (table.col - to.col) < 0
        && segmentIntersectsRect(facing, table));
    });
    if (!eligible.length) return { routes, reservedPorts };

    // Keep the existing spread on faces that gain a bypass. It gives the
    // reservation pass and the router the same occupied slots.
    const legacyPorts = automaticPortSpread(relationships, entities, {
      sideFor, maxSpacing: ERD_PORT_SPACING, orderFor: portOrderFor,
    });
    const slots = new Map();
    const faceKey = (table, side) => `${table.id}\u0000${side}`;
    function addSlot(relationship, field, table, side, point) {
      const key = faceKey(table, side);
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key).push({ relationship, field, point, side });
    }
    for (const relationship of relationships.filter(renderableRelationship)) {
      for (const [field, endpoint, sideField] of [['from', 'source', 'fromSide'], ['to', 'target', 'toSide']]) {
        const table = entities.get(relationship[field]);
        const side = chosenSide(relationship[sideField], sideFor(relationship, endpoint));
        addSlot(relationship, field, table, side, legacyPorts.get(relationship)?.[field] ?? sideAnchor(table, side));
      }
    }
    const affectedFaces = new Set();
    for (const relationship of eligible) {
      const from = entities.get(relationship.from);
      const to = entities.get(relationship.to);
      const sides = from.row === minRow ? (from.row === maxRow ? ['top', 'bottom'] : ['top']) : ['bottom'];
      const halfStroke = relationshipStrokeWidth(relationship) / 2;
      const captionGapX = Math.max(GLYPH_HALF_HEIGHT, halfStroke + 4);
      const captionGapY = Math.max(6, Math.ceil(halfStroke + 4));
      const tableGap = halfStroke + 2;
      const obstacles = [
        ...domainCaptions.map(({ x, y, width, height }) => ({
          x: x - captionGapX, y: y - captionGapY,
          width: width + captionGapX * 2, height: height + captionGapY * 2,
        })),
        ...tables.filter(table => table !== from && table !== to).map(({ x, y, width, height }) => ({
          x: x - tableGap, y: y - tableGap, width: width + tableGap * 2, height: height + tableGap * 2,
        })),
        ...[...routes.values()].flatMap(rail => {
          const gap = rail.halfStroke + halfStroke + 4;
          const [fromX, fromY] = rail.from;
          const [toX, toY] = rail.to;
          return [segmentBox(fromX, fromY, fromX, rail.y, gap),
            segmentBox(fromX, rail.y, toX, rail.y, gap), segmentBox(toX, rail.y, toX, toY, gap)];
        }),
        ...[...slots.values()].flat().filter(slot => slot.relationship !== relationship)
          .map(slot => cardinalityGlyphBox(slot.point, slot.side)),
      ];
      for (const side of sides) {
        const route = outerRail(viewBox, from, to, side, obstacles, halfStroke,
          slots.get(faceKey(from, side)) ?? [], slots.get(faceKey(to, side)) ?? []);
        if (!route) continue;
        // Reserve the full path so a later bypass can use another rail only if
        // its legs and rail can clear the paint of the previous bypass.
        routes.set(relationship, { side, ...route, halfStroke });
        for (const [field, table] of [['from', from], ['to', to]]) {
          const legacyKey = faceKey(table, sideFor(relationship, field === 'from' ? 'source' : 'target'));
          slots.set(legacyKey, slots.get(legacyKey).filter(slot => slot.relationship !== relationship));
          affectedFaces.add(faceKey(table, side));
          addSlot(relationship, field, table, side, route[field]);
        }
        break;
      }
    }
    for (const key of affectedFaces) {
      for (const { relationship, field, point } of slots.get(key)) {
        const endpoints = reservedPorts.get(relationship) ?? {};
        endpoints[field] = point;
        reservedPorts.set(relationship, endpoints);
      }
    }
    return { routes, reservedPorts };
  }

  function segmentBox(x, y, otherX, otherY, gap = 0) {
    return {
      x: Math.min(x, otherX) - gap, y: Math.min(y, otherY) - gap,
      width: Math.abs(x - otherX) + gap * 2, height: Math.abs(y - otherY) + gap * 2,
    };
  }

  function outerWaypoints({ from, to, y }) {
    return [[from[0], y], [to[0], y]];
  }

  function outerRail(viewBox, from, to, side, obstacles, halfStroke, sourceSlots, targetSlots) {
    const top = side === 'top';
    const direction = top ? -1 : 1;
    const fromY = sideAnchor(from, side)[1];
    const toY = sideAnchor(to, side)[1];
    const nearRail = (top ? Math.min(fromY, toY) : Math.max(fromY, toY)) + direction * ERD_PORT_SPACING;
    const outwardRails = [nearRail, ...obstacles.map(rect => top ? rect.y : rect.y + rect.height)]
      .filter(y => y >= halfStroke && y <= viewBox[1] - halfStroke && direction * (y - nearRail) >= 0)
      .sort((a, b) => direction * (a - b));
    const portPositions = (table, other, occupied) => {
      const low = table.x + PORT_INSET;
      const high = table.x + table.width - PORT_INSET;
      const toward = table.cx < other.cx ? 1 : -1;
      return [...new Set([low, high,
        ...obstacles.flatMap(rect => [rect.x, rect.x + rect.width]),
        ...occupied.flatMap(({ point: [x] }) => [x - ERD_PORT_SPACING, x + ERD_PORT_SPACING]),
      ])].filter(x => x >= low && x <= high && x >= halfStroke && x <= viewBox[0] - halfStroke
        && occupied.every(({ point }) => Math.abs(point[0] - x) >= ERD_PORT_SPACING))
        .sort((a, b) => toward * (b - a));
    };
    const clear = (x, y, otherX, otherY) => {
      const segment = segmentBox(x, y, otherX, otherY);
      return obstacles.every(rect => !rectsOverlap(segment, rect));
    };
    const sourceXs = portPositions(from, to, sourceSlots);
    const targetXs = portPositions(to, from, targetSlots);
    for (const y of new Set(outwardRails)) {
      const launches = sourceXs.filter(x => clear(x, fromY, x, y));
      const arrivals = targetXs.filter(x => clear(x, toY, x, y));
      for (const x of launches) {
        const otherX = arrivals.find(candidate => clear(x, y, candidate, y));
        if (otherX !== undefined) return { from: [x, fromY], to: [otherX, toY], y };
      }
    }
  }

  const bandKey = (entity) => (
    Number.isInteger(entity.row) && Number.isInteger(entity.col)
      ? `i${entity.row},${entity.col}`
      : `p${Math.round(entity.x || 0)},${Math.round(entity.y || 0)}`
  );

  function planRelationships(scene, { routes: outerRoutes = new Map(), reservedPorts = [] } = {}, portOrderFor = null) {
    const { entities } = scene;
    const { ports, pathFor, inferredSides, connectionEndpointSide } = createRouter(entities, relationships, {
      sideFor: (relationship, endpoint) => outerRoutes.get(relationship)?.side ?? legacySide(relationship, endpoint, entities),
      portOrderFor,
      preferredCandidates: (context) => {
        const outer = outerRoutes.get(context.conn);
        const trunk = trunkCandidateShape(context, trunkAssignments);
        const candidates = [...(trunk ? [trunk] : []), ...laneCandidates(context, laneOffsets)];
        if (outer && context.fromSide === outer.side && context.toSide === outer.side
            && context.start[0] === outer.from[0] && context.end[0] === outer.to[0]) {
          candidates.unshift(outerWaypoints(outer));
        }
        return candidates;
      },
      // A bundled trunk is drawn as one bus path and the trunk stretch is removed
      // from each branch's drawn route, so the router's rhythm floors — which
      // describe a route drawn exactly as planned — do not describe what this
      // renderer draws. The composition gate still measures the drawn result.
      compositionFloors: false,
      // A cardinality glyph is 14 units tall, so ports must clear it (see
      // ERD_PORT_SPACING, which the trunk bridge is derived from).
      maxPortSpacing: ERD_PORT_SPACING,
      minimumPortSpacing: Math.ceil(MARKER_HEIGHT + MARKER_STROKE_WIDTH),
      // Greedy planning routes each relationship against only the earlier ones, so
      // a later route could cross an earlier corridor while an empty side of the
      // table was free. Architecture's bounded readability sweep re-plans one
      // route at a time against the complete scene and keeps a change only when it
      // removes crossings or bends at bounded extra length.
      preferReadableRoutes: true,
      // A proper crossing fails the showcase gate, so a relationship that needs
      // the obstacle search first looks for a detour that crosses nothing.
      crossingFreeGridFirst: true,
      // A detour keeps a readable gap from every table it only passes instead of
      // running along its border at the grid's 2-unit clearance.
      componentGapPx: 10,
      // Corners are drawn with a 6-unit radius; an end segment shorter than the
      // radius plus the 8-unit micro-segment floor fails the drawn-route gate.
      minimumTerminalSegmentPx: 14,
    });
    for (const [relationship, endpoints] of reservedPorts) {
      ports.set(relationship, { ...ports.get(relationship), ...endpoints });
    }
    const laneOffsets = planLaneOffsets(inferredSides, entities);
    const trunkAssignments = planTrunkAssignments(inferredSides, ports, entities);
    const trunkRunCache = new Map();
    const trunkRunsFor = relationship => {
      if (!trunkRunCache.has(relationship)) {
        trunkRunCache.set(relationship, relationshipTrunkRuns(relationship, trunkAssignments, pathFor, connectionEndpointSide));
      }
      return trunkRunCache.get(relationship);
    };
    const collapsedRoutes = new Set(relationships.filter(relationship =>
      renderableRelationship(relationship) && pathFor(relationship).points.length < 2));
    // Bundled labels default to the source stub so they don't annotate the bus.
    const defaultLabelPoint = relationship => labelPoint(trunkAssignments.has(relationship)
      ? { ...relationship, labelSegment: relationship.labelSegment ?? 0 } : relationship, pathFor(relationship).points);
    const resolvedLabelPoints = placeRelationshipLabels({
      pathFor, connectionEndpointSide, trunkRunsFor, defaultLabelPoint, collapsedRoutes,
    }, scene);
    const erLabelPoint = relationship => collapsedRoutes.has(relationship)
      ? null : resolvedLabelPoints.get(relationship) ?? defaultLabelPoint(relationship);
    return { pathFor, inferredSides, connectionEndpointSide, trunkAssignments, trunkRunsFor, resolvedLabelPoints, erLabelPoint, collapsedRoutes };
  }

  function corridorKey(relationship, inferredSides, entities) {
    const from = entities.get(relationship.from);
    const to = entities.get(relationship.to);
    if (!from || !to) return null;
    const { fromSide, toSide } = inferredSides(relationship);
    const horizontalPorts = (fromSide === 'left' || fromSide === 'right');
    const verticalPorts = (fromSide === 'top' || fromSide === 'bottom');
    if (horizontalPorts === verticalPorts) return null;
    const ordered = horizontalPorts
      ? [from, to].sort((left, right) => left.cx - right.cx)
      : [from, to].sort((left, right) => left.cy - right.cy);
    return `${horizontalPorts ? 'h' : 'v'}:${bandKey(ordered[0])}|${bandKey(ordered[1])}`;
  }

  function planLaneOffsets(inferredSides, entities) {
    const laneOffsets = new Map();
    const groups = new Map();
    for (const relationship of relationships) {
      const key = corridorKey(relationship, inferredSides, entities);
      if (!key) continue;
      const list = groups.get(key) || [];
      list.push(relationship);
      groups.set(key, list);
    }
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      list.sort((left, right) => {
        const leftKey = `${left.from}\u0000${left.to}\u0000${left.id || ''}`;
        const rightKey = `${right.from}\u0000${right.to}\u0000${right.id || ''}`;
        return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
      });
      for (const [index, relationship] of list.entries()) {
        laneOffsets.set(relationship, index - (list.length - 1) / 2);
      }
    }
    return laneOffsets;
  }

  // ---- Bundled fan-in / fan-out trunks ------------------------------------------
  // Relationships that share one entity side read better as a single trunk with
  // short branches than as a sheaf of parallel lines (bus-style fan-in). A trunk
  // group shares the resolved side, the marker style, and automatic routing;
  // anything authored (route/via/labelAt) keeps its own line. The trunk is only
  // a preferred candidate: a route that would break the endpoint contract or
  // clip an entity falls back to the ordinary families and stays unbundled.
  const TRUNK_OFFSETS = [16, 22, 12, 28];
  const TRUNK_SNAP = LANE_STEP;
  // One port step of uncovered bus is a bus with a gap in it: the branches were
  // spread by ERD_PORT_SPACING, so the gap they leave is exactly that wide. Two
  // steps means the runs belong to different groups and stay separate lines.
  const TRUNK_BRIDGE = ERD_PORT_SPACING + 8;
  const TRUNK_CAP = 10;
  const TRUNK_LEG = 12;
  const DEFAULT_RELATIONSHIP_STROKE_WIDTH = 1.5;

  function relationshipStrokeWidth(relationship) {
    return Number.isFinite(relationship.width) ? relationship.width : DEFAULT_RELATIONSHIP_STROKE_WIDTH;
  }

  const isHorizontalSide = (side) => (side === 'left' || side === 'right');

  function relationshipAutoRouted(relationship) {
    return renderableRelationship(relationship)
      && !relationship.via
      && (!relationship.route || relationship.route === 'auto')
      && relationship.channelX === undefined
      && relationship.channelY === undefined
      && !relationship.labelAt;
  }

  function sideAnchor(entity, side) {
    if (side === 'left') return [entity.x, entity.cy];
    if (side === 'right') return [entity.x + entity.width, entity.cy];
    if (side === 'top') return [entity.cx, entity.y];
    return [entity.cx, entity.y + entity.height];
  }

  function planTrunkAssignments(inferredSides, ports, entities) {
    const trunkGroups = [];
    const trunkAssignments = new Map();
    const fanIn = new Map();
    const fanOut = new Map();
    const push = (map, key, entry) => {
      const list = map.get(key) || [];
      list.push(entry);
      map.set(key, list);
    };
    for (const [index, relationship] of relationships.entries()) {
      if (!relationshipAutoRouted(relationship)) continue;
      const { fromSide, toSide } = inferredSides(relationship);
      const styleKey = markerStyleOf(relationship);
      push(fanIn, `${relationship.to}\u0000${toSide}\u0000${styleKey}`, { index, relationship, side: toSide });
      push(fanOut, `${relationship.from}\u0000${fromSide}\u0000${styleKey}`, { index, relationship, side: fromSide });
    }
    const taken = new Set();
    const buildGroups = (map, role) => {
      const grouped = [...map.values()]
        .filter((list) => list.length >= 2)
        .sort((left, right) => left[0].index - right[0].index);
      for (const list of grouped) {
        const members = list.filter((entry) => !taken.has(entry.relationship));
        if (members.length < 2) continue;
        const { relationship: head, side } = members[0];
        const group = {
          role,
          entity: entities.get(role === 'in' ? head.to : head.from),
          side,
          styleKey: markerStyleOf(head),
          members: members.map((entry) => entry.relationship),
        };
        for (const { relationship } of members) taken.add(relationship);
        trunkGroups.push(group);
      }
    };
    buildGroups(fanIn, 'in');
    buildGroups(fanOut, 'out');

    // One trunk coordinate per group, just outside the shared side. A coordinate
    // close to an already chosen trunk snaps onto it, so fan-in and fan-out
    // groups sharing one channel read as a single bus with drops on both sides.
    const chosenLines = [];
    for (const group of trunkGroups) {
      group.axis = isHorizontalSide(group.side) ? 0 : 1;
      const portAxis = group.axis === 0 ? 1 : 0;
      const coordinates = group.members.map((relationship) => {
        const port = ports.get(relationship)?.[group.role === 'in' ? 'to' : 'from'];
        return (port || sideAnchor(group.entity, group.side))[portAxis];
      });
      const low = Math.min(...coordinates) - TRUNK_CAP;
      const high = Math.max(...coordinates) + TRUNK_CAP;
      const clearsSpan = (coordinate) => {
        const segment = group.axis === 0
          ? { start: [coordinate, low], end: [coordinate, high] }
          : { start: [low, coordinate], end: [high, coordinate] };
        return [...entities.values()].every((entity) => !segmentIntersectsRect(segment, entity));
      };
      const base = isHorizontalSide(group.side)
        ? (group.side === 'left' ? group.entity.x : group.entity.x + group.entity.width)
        : (group.side === 'top' ? group.entity.y : group.entity.y + group.entity.height);
      const outward = group.side === 'left' || group.side === 'top' ? -1 : 1;
      for (const offset of TRUNK_OFFSETS) {
        const candidate = base + outward * offset;
        if (!clearsSpan(candidate)) continue;
        const near = chosenLines.find((line) => line.axis === group.axis
          && line.styleKey === group.styleKey
          && Math.abs(line.coordinate - candidate) < TRUNK_SNAP);
        // A snapped coordinate serves another group's span; it must clear this
        // one too, otherwise the next offset is tried.
        if (near && !clearsSpan(near.coordinate)) continue;
        // A differently styled trunk never shares a coordinate: the bus would
        // have to render in one group's dash language, so the next offset is
        // tried until the two lines are a lane apart.
        const clashing = chosenLines.some((line) => line.axis === group.axis
          && line.styleKey !== group.styleKey
          && Math.abs(line.coordinate - candidate) < TRUNK_SNAP);
        if (clashing) continue;
        group.coordinate = near ? near.coordinate : candidate;
        break;
      }
      if (group.coordinate === undefined) continue;
      for (const relationship of group.members) trunkAssignments.set(relationship, group);
      chosenLines.push({ axis: group.axis, coordinate: group.coordinate, styleKey: group.styleKey });
    }
    return trunkAssignments;
  }

  function trunkCandidateShape({ conn, start, end, fromSide, toSide }, trunkAssignments) {
    const group = trunkAssignments.get(conn);
    if (!group) return null;
    const { axis, coordinate } = group;
    const sideOffset = (side) => (side === 'right' || side === 'bottom' ? 1 : -1);
    if (axis === 0) {
      const startHorizontal = isHorizontalSide(fromSide);
      const endHorizontal = isHorizontalSide(toSide);
      if (startHorizontal && endHorizontal) return [[coordinate, start[1]], [coordinate, end[1]]];
      if (startHorizontal) {
        const approachY = end[1] + sideOffset(toSide) * TRUNK_LEG;
        return [[coordinate, start[1]], [coordinate, approachY], [end[0], approachY]];
      }
      if (endHorizontal) {
        const exitY = start[1] + sideOffset(fromSide) * TRUNK_LEG;
        return [[start[0], exitY], [coordinate, exitY], [coordinate, end[1]]];
      }
      return null;
    }
    const startHorizontal = isHorizontalSide(fromSide);
    const endHorizontal = isHorizontalSide(toSide);
    if (!startHorizontal && !endHorizontal) return [[start[0], coordinate], [end[0], coordinate]];
    if (!startHorizontal) {
      const approachX = end[0] + sideOffset(toSide) * TRUNK_LEG;
      return [[start[0], coordinate], [approachX, coordinate], [approachX, end[1]]];
    }
    if (!endHorizontal) {
      const exitX = start[0] + sideOffset(fromSide) * TRUNK_LEG;
      return [[exitX, start[1]], [exitX, coordinate], [end[0], coordinate]];
    }
    return null;
  }

  // The rendered `d` skips each trunk stretch — one shared trunk path carries it
  // — while the logical points keep it, so every gate, label, and legend check
  // still reasons about the full route.
  function relationshipTrunkRuns(relationship, trunkAssignments, pathFor, connectionEndpointSide) {
    const group = trunkAssignments.get(relationship);
    if (!group) return [];
    const { axis, coordinate, role, side } = group;
    // The readability sweep may move a member to another table side after the
    // groups were formed. Such a route no longer leaves through the shared side,
    // so it is drawn whole instead of losing a coincidental stretch to the bus.
    if (connectionEndpointSide(relationship, role === 'in' ? 'target' : 'source') !== side) return [];
    const points = pathFor(relationship).points;
    const runs = [];
    for (let index = 0; index < points.length - 1; index += 1) {
      const [a, b] = [points[index], points[index + 1]];
      if (Math.abs(a[axis] - coordinate) > 0.5 || Math.abs(b[axis] - coordinate) > 0.5) continue;
      const low = Math.min(a[1 - axis], b[1 - axis]);
      const high = Math.max(a[1 - axis], b[1 - axis]);
      if (high - low < 1) continue;
      const last = runs[runs.length - 1];
      if (last && last.endIndex === index) {
        last.endIndex = index + 1;
        last.high = high;
      } else {
        runs.push({ startIndex: index, endIndex: index + 1, low, high });
      }
    }
    return runs;
  }

  function bundledRelationshipD(routed, runs) {
    if (!runs.length) return routed.d;
    const inRun = new Set();
    for (const run of runs) {
      for (let index = run.startIndex; index < run.endIndex; index += 1) inRun.add(index);
    }
    const pieces = [];
    let current = [routed.points[0]];
    for (let index = 0; index < routed.points.length - 1; index += 1) {
      if (inRun.has(index)) {
        pieces.push(current);
        current = null;
        continue;
      }
      if (current === null) current = [routed.points[index]];
      current.push(routed.points[index + 1]);
    }
    if (current) pieces.push(current);
    return pieces
      .filter((piece) => piece.length >= 2)
      .map((piece) => roundedPath(piece, 8))
      .join(' ');
  }

  function bundledTrunkPaths() {
    const clusters = new Map();
    for (const relationship of relationships) {
      const runs = trunkRunsFor(relationship);
      if (!runs.length) continue;
      const { axis, coordinate } = trunkAssignments.get(relationship);
      const styleKey = markerStyleOf(relationship);
      // Style is part of the cluster key so differently styled groups can never
      // share one trunk path even if their coordinates ever coincide.
      const key = `${axis}:${coordinate}:${styleKey}`;
      const list = clusters.get(key) || [];
      for (const run of runs) {
        list.push({ low: run.low, high: run.high, styleKey, relationship });
      }
      clusters.set(key, list);
    }
    const paths = [];
    const bridged = [];
    const routed = relationships.filter(renderableRelationship)
      .map((relationship) => ({ relationship, points: pathFor(relationship).points, width: relationshipStrokeWidth(relationship) }));
    for (const [key, runs] of clusters) {
      const [axis, coordinate] = key.split(':').slice(0, 2).map(Number);
      const members = new Set(runs.map((run) => run.relationship));
      runs.sort((left, right) => left.low - right.low);
      const merged = [];
      for (const run of runs) {
        const last = merged[merged.length - 1];
        if (last && run.low <= last.high + 0.5) last.high = Math.max(last.high, run.high);
        else merged.push({ ...run });
      }
      // Branches that interleave leave short uncovered stretches on an otherwise
      // continuous bus. Bridge them when the bridged line stays clear of every
      // entity; anything wider stays separate so no phantom corridor is drawn.
      const segments = [];
      for (const segment of merged) {
        const last = segments[segments.length - 1];
        const gap = last ? segment.low - last.high : Infinity;
        if (last && gap > 0.5 && gap <= TRUNK_BRIDGE) {
          const probe = axis === 0
            ? { start: [coordinate, last.high], end: [coordinate, segment.low] }
            : { start: [last.high, coordinate], end: [segment.low, coordinate] };
          // 桥接不在任何逻辑关系中，必须检查它实际增加的墨迹。同簇成员可以共享总线；
          // 无关路线和已补出的其他桥接一旦交叉、相接或重叠，就保留两段独立主干。
          const box = {
            x: probe.start[0], y: probe.start[1],
            width: probe.end[0] - probe.start[0], height: probe.end[1] - probe.start[1],
          };
          // 两条线的半宽之和才是描边的接触边界，显式加粗关系也使用实际绘制宽度。
          const conflicts = routed.some(({ relationship, points, width }) => !members.has(relationship)
            && points.slice(1).some((end, index) => segmentIntersectsRect(
              { start: points[index], end }, box, (DEFAULT_RELATIONSHIP_STROKE_WIDTH + width) / 2,
            )))
            || bridged.some((other) => segmentIntersectsRect(other, box, DEFAULT_RELATIONSHIP_STROKE_WIDTH));
          if (!conflicts && ![...entities.values()].some((entity) => segmentIntersectsRect(probe, entity))) {
            bridged.push(probe);
            last.high = segment.high;
            continue;
          }
        }
        segments.push({ ...segment });
      }
      for (const segment of segments) {
        const [cls] = arrowClassMap[segment.styleKey] || arrowClassMap.default;
        const points = axis === 0
          ? [[coordinate, segment.low], [coordinate, segment.high]]
          : [[segment.low, coordinate], [segment.high, coordinate]];
        paths.push(`        <path data-er-trunk="" data-composition-points="${routePointsValue(points)}" d="${roundedPath(points, 8)}" class="${cls}" stroke-width="${DEFAULT_RELATIONSHIP_STROKE_WIDTH}"/>`);
      }
    }
    return paths.join('\n');
  }

  // ---- Automatic label placement ----------------------------------------------
  // The default point is the midpoint of one segment, which knows nothing about
  // the tables, glyphs, or other routes around it: a vertical relationship put
  // its label on the source table's cardinality glyph, and a label in a busy gap
  // sat over a neighbouring table or channel. The shared bounded placer (the one
  // architecture and dataflow use) keeps every clear default and moves only a
  // colliding unpinned label to the nearest clear spot beside its own route.
  // Each relationship end reserves its cardinality glyph, and a bundled member's
  // shared trunk counts as another route, so a moved label never annotates the
  // bus or covers a crow's foot.
  // Half the glyph's 16-unit height plus the 2-unit overlap the shared placer
  // tolerates before it moves a label, so even a default spot keeps clear ink.
  function cardinalityGlyphBox(point, side) {
    const [x, y] = point;
    const reach = MARKER_GLYPH_WIDTH;
    if (side === 'left') return { x: x - reach, y: y - GLYPH_HALF_HEIGHT, width: reach, height: GLYPH_HALF_HEIGHT * 2 };
    if (side === 'right') return { x, y: y - GLYPH_HALF_HEIGHT, width: reach, height: GLYPH_HALF_HEIGHT * 2 };
    if (side === 'top') return { x: x - GLYPH_HALF_HEIGHT, y: y - reach, width: GLYPH_HALF_HEIGHT * 2, height: reach };
    return { x: x - GLYPH_HALF_HEIGHT, y, width: GLYPH_HALF_HEIGHT * 2, height: reach };
  }

  function placeRelationshipLabels({ pathFor, connectionEndpointSide, trunkRunsFor, defaultLabelPoint, collapsedRoutes }, { entities, domainCaptions, viewBox }) {
    const resolvedLabelPoints = new Map();
    const placeable = relationships.filter(relationship =>
      renderableRelationship(relationship) && !collapsedRoutes.has(relationship));
    const labels = placeable.filter((relationship) => relationship.label).map((relationship) => {
      const [lx, ly] = defaultLabelPoint(relationship);
      return {
        relation: relationship, relationIndex: relationships.indexOf(relationship), label: relationship.label,
        ...relationshipLabelBox(relationship, [lx, ly]), lx, ly,
      };
    });
    if (labels.length) {
      const routes = [];
      const glyphs = [];
      placeable.forEach((relationship) => {
        const relationIndex = relationships.indexOf(relationship);
        const { points } = pathFor(relationship);
        glyphs.push(cardinalityGlyphBox(points[0], connectionEndpointSide(relationship, 'source')));
        glyphs.push(cardinalityGlyphBox(points.at(-1), connectionEndpointSide(relationship, 'target')));
        const runs = trunkRunsFor(relationship);
        if (!runs.length) {
          routes.push({ relationIndex, points });
          return;
        }
        const inRun = new Set(runs.flatMap((run) => Array.from({ length: run.endIndex - run.startIndex }, (_, step) => run.startIndex + step)));
        let piece = [points[0]];
        for (let index = 0; index < points.length - 1; index += 1) {
          if (inRun.has(index)) {
            if (piece.length > 1) routes.push({ relationIndex, points: piece });
            routes.push({ relationIndex: -1 - routes.length, points: [points[index], points[index + 1]] });
            piece = [points[index + 1]];
          } else {
            piece.push(points[index + 1]);
          }
        }
        if (piece.length > 1) routes.push({ relationIndex, points: piece });
      });
      const footprint = legendFootprint(erLegendEntries, { width: Math.max(1, viewBox[0] - layout.margin * 2) });
      const placed = placeAutomaticLabels({
        labels,
        routes,
        components: [...entities.values(), ...glyphs],
        titles: domainCaptions,
        viewBox,
        placementBottom: viewBox[1] - layout.legendH - footprint.extraHeight,
        keepFallbackNearRoute: true,
      });
      placed.forEach((rect, index) => {
        if (rect !== labels[index]) resolvedLabelPoints.set(rect.relation, [rect.lx, rect.ly]);
      });
    }
    return resolvedLabelPoints;
  }

  function channelFallback({ conn, start, end, fromSide, toSide }) {
    const horizontalPorts = fromSide === 'left' || fromSide === 'right';
    const verticalPorts = fromSide === 'top' || fromSide === 'bottom';
    if (horizontalPorts === verticalPorts) return null;
    const axis = horizontalPorts ? 0 : 1;
    const toPoints = (channel) => (horizontalPorts
      ? [[channel, start[1]], [channel, end[1]]]
      : [[start[0], channel], [end[0], channel]]);
    return { axis, toPoints, low: Math.min(start[axis], end[axis]), high: Math.max(start[axis], end[axis]) };
  }

  function laneCandidates(context, laneOffsets) {
    const lane = laneOffsets.get(context.conn);
    if (lane === undefined) return [];
    const channel = channelFallback(context);
    if (!channel) return [];
    const base = (context.start[channel.axis] + context.end[channel.axis]) / 2;
    return [channel.toPoints(base + lane * LANE_STEP)];
  }

  // ---- Validation --------------------------------------------------------------
  function renderableRelationship(relationship) {
    return entities.has(relationship.from) && entities.has(relationship.to);
  }

  // The header carries one string: the table title. A domain that earns a band is
  // named by the band, and a tagged table the renderer cannot band is refused
  // outright, so nothing depends on the header to carry a name.
  function entityHeader(entity) {
    const titleInset = 30;
    const titleWidth = entity.width - titleInset - layout.padX;
    const labelFont = fittedNodeFontSize(entity.label, titleWidth + nodeTextFit.horizontalPadding, layout.headerFont, layout.headerFontMinimum);
    const labelWidth = textUnits(entity.label) * labelFont * nodeTextFit.widthFactor;
    if (labelWidth > titleWidth) {
      return { problem: true, titleWidth, requiredEntityWidth: Math.ceil(titleInset + labelWidth + layout.padX) };
    }
    // The title is centered on the table's own center line. It is measured against
    // a narrower interval than the box — the sigil porch on the left, the padding
    // on the right — so a title that nearly fills that interval is held inside it
    // rather than left to reach either edge.
    const leftEdge = entity.x + titleInset;
    const rightEdge = leftEdge + titleWidth;
    const labelX = Math.round(Math.min(Math.max(entity.x + entity.width / 2, leftEdge + labelWidth / 2), rightEdge - labelWidth / 2) * 10) / 10;
    return { labelFont, labelY: 19, labelX };
  }

  function rebuildScene(original, tables) {
    const bands = grid && bandedLayout(tables, grid, { columnGaps: labelColumnGaps() });
    const placed = placeEntities(tables, bands);
    const groups = original.domainGroups.map(({ tag, members }) => ({
      tag, members: members.map(member => placed.get(member.id)),
    }));
    return layoutScene(tables, bands, placed, groups);
  }

  function bandGridRepair(scene, details, verify) {
    if (!grid || er.meta?.viewBox || scene.measuredEntities.some(entity => Array.isArray(entity.pos))) return null;
    const fitsGrid = details.every(({ evidence }) =>
      ['off-canvas', 'band-covers-entity'].includes(evidence.reason));
    if (!details.length || !fitsGrid) return null;

    const patch = {};
    for (const { evidence } of details) {
      if (evidence.reason === 'off-canvas') {
        // Include the band at the left and the caption pill above it.
        patch.origin = [
          Math.max(grid.origin[0], DOMAIN_PAD_X + 4),
          Math.max(grid.origin[1], DOMAIN_PAD_TOP + 7 + 4),
        ];
        continue;
      }
      const members = evidence.entities.map(id => scene.entities.get(id));
      for (const table of scene.entities.values()) {
        if (members.includes(table) || !rectsOverlap(evidence.band, table)) continue;
        const outside = axis => table[axis] < Math.min(...members.map(member => member[axis]))
          || table[axis] > Math.max(...members.map(member => member[axis]));
        if (outside('col')) patch.gapX = Math.max(grid.gapX, DOMAIN_PAD_X * 2 + 2);
        if (outside('row')) patch.gapY = Math.max(grid.gapY, DOMAIN_PAD_TOP + DOMAIN_PAD_BOTTOM + 7 + 2);
      }
    }
    if (!Object.keys(patch).length) return null;
    const verifyPatch = patch => {
      const fields = er.layout ? patch : { mode: 'grid', ...patch };
      const changes = er.layout ? Object.entries(fields).map(([key, value]) => ({
        op: Object.hasOwn(er.layout, key) ? 'replace' : 'add', path: `/layout/${key}`, value,
      })) : [{ op: 'add', path: '/layout', value: fields }];
      const { exact, verified } = verify(changes, applyRepairChanges);
      return exact ? { fields, changes, verified } : null;
    };
    const verified = verifyPatch(patch);
    if (verified) return verified;

    const minimumGapX = patch.gapX ?? grid.gapX;
    const gapX = captionGapX(scene, minimumGapX);
    return gapX > minimumGapX ? verifyPatch({ ...patch, gapX }) : null;
  }

  function captionGapX({ measuredEntities, bands, domainGroups, domainCaptions }, gapX) {
    if (domainCaptions.length < 2) return gapX;
    // Removing the current column gaps isolates the fixed table widths and
    // caption insets. Each intervening column contributes one new gap.
    const packed = bandedLayout(measuredEntities, { ...grid, gapX: 0 });
    const captions = domainCaptions.map((caption, index) => {
      const col = Math.min(...domainGroups[index].members.map(member => member.col));
      return { ...caption, col, x: caption.x - bands.columnX.get(col) + packed.columnX.get(col) };
    }).sort((a, b) => a.col - b.col);
    for (const [index, left] of captions.entries()) {
      for (const right of captions.slice(index + 1)) {
        if (left.y !== right.y || left.col === right.col) continue;
        const clearance = left.x + left.width + DOMAIN_CAPTION_GAP - right.x;
        gapX = Math.max(gapX, Math.ceil(clearance / (right.col - left.col)));
      }
    }
    return gapX;
  }

  function referenceCandidates(targetId, targetColumn, entities) {
    const target = entities.get(targetId);
    const columnMatches = target ? target.attributes
      .filter(({ name }) => oneEditAway(targetColumn, name) && !name.includes('.'))
      .map(({ name }) => `${targetId}.${name}`) : [];
    const tableMatches = !targetColumn.includes('.') ? [...entities.values()]
      .filter(table => oneEditAway(targetId, table.id) && table.attributes.some(({ name }) => name === targetColumn))
      .map(table => `${table.id}.${targetColumn}`) : [];
    return [...columnMatches, ...tableMatches];
  }

  function relationshipRepairGeometry(plan) {
    const paths = new Map();
    const halfStrokes = new Map();
    const labels = new Map();
    const hasAuthoredLabel = relationship => relationship.label && hasAuthoredLabelPlacement(relationship);
    if (relationships.some(hasAuthoredLabel)) {
      for (const [index, relationship] of relationships.entries()) {
        if (!renderableRelationship(relationship) || relationship.from === relationship.to
            || plan.collapsedRoutes.has(relationship)) continue;
        const path = relationshipInk(plan, relationship);
        paths.set(index, path);
        halfStrokes.set(index, paintedRouteStrokeWidth(relationship, relationshipStrokeWidth(relationship)) / 2);
        if (!hasAuthoredLabel(relationship)) continue;
        const rect = relationshipLabelBox(relationship, plan.erLabelPoint(relationship));
        labels.set(index, { rect, distance: drawnPathRectClearance(path, rect) });
      }
    }
    return { paths, halfStrokes, labels };
  }

  function pinnedLabelsStayClear(before, after) {
    for (const index of before.labels.keys()) {
      if (!after.labels.has(index)) return false;
    }
    for (const [index, label] of after.labels) {
      const previous = before.labels.get(index);
      const limit = fallbackLabelRouteDistance(label.rect);
      if (previous) {
        const allowedDistance = previous.distance <= limit
          ? Math.min(limit, Math.max(previous.distance + 2, 14))
          : previous.distance + 0.0001;
        if (label.distance > allowedDistance) return false;
      } else if (!pinnedLabelFitsNewRoute(index, { ...label, paths: after.paths }, after.halfStrokes.get(index), limit)) {
        return false;
      }

      for (const [route, path] of after.paths) {
        const halfStroke = after.halfStrokes.get(route);
        if (drawnPathRectClearance(path, label.rect, halfStroke) >= halfStroke) continue;
        const previousPath = before.paths.get(route);
        const previousHalfStroke = before.halfStrokes.get(route);
        if (!previous || !previousPath
            || drawnPathRectClearance(previousPath, previous.rect, previousHalfStroke) >= previousHalfStroke) return false;
      }

      if (previous && hasNewPinnedLabelCompetitor(index, { ...previous, paths: before.paths },
        { ...label, paths: after.paths }, limit)) return false;
    }
    return true;
  }

  function entityResizeResult(entityIndex, width, original, originalPlan) {
    const { measuredEntities } = original;
    const tables = measuredEntities.map((table, index) => index === entityIndex ? { ...table, width } : table);
    // A wider grid column can move the other tables with it.
    const candidate = rebuildScene(original, tables);
    const placed = candidate.entities;
    if ([...placed.values()].some(({ x, y, width, height }) => !isFinitePoint(x, y, width, height))) return 'unverified';
    const resizedId = tables[entityIndex].id;
    const resized = placed.get(resizedId);
    for (const other of placed.values()) {
      if (other.id === resizedId) continue;
      if (rectsOverlap(resized, other, ENTITY_OVERLAP_PADDING)) return 'blocked';
    }
    return withIsolatedDiagnosticRecording(() => {
      const options = { probe: true, discoverFixes: false, rejectCrossings: showcaseQuality, resizedEntityId: resizedId };
      const plan = buildRelationshipPlan(candidate);
      if ([...plan.collapsedRoutes].some(relationship => !originalPlan.collapsedRoutes.has(relationship))) return 'blocked';
      if (!pinnedLabelsStayClear(relationshipRepairGeometry(originalPlan), relationshipRepairGeometry(plan))) return 'blocked';
      const geometryConflicts = [...sceneGeometryConflicts(plan, candidate, showcaseQuality)];
      const valid = validateEr(plan, candidate, { ...options, geometryConflicts });
      if (!geometryConflicts.length && valid) {
        return validateEr(plan, candidate, { probe: true, discoverFixes: false, rejectCrossings: showcaseQuality })
          ? 'fits'
          : 'fits-entity';
      }
      if (!geometryConflicts.length) return 'unverified';

      // An existing conflict elsewhere cannot tell the author to move this table.
      // Compare the failed checks and the geometry of the objects they involve.
      const originalConflicts = [...sceneGeometryConflicts(originalPlan, original, showcaseQuality)];
      validateEr(originalPlan, original, { ...options, geometryConflicts: originalConflicts });
      const originalKeys = new Set(originalConflicts.map(conflict => JSON.stringify(conflict)));
      return geometryConflicts.some(conflict => !originalKeys.has(JSON.stringify(conflict))) ? 'blocked' : 'unverified';
    });
  }

  function rectGeometry({ id, x, y, width, height }) {
    return [id, x, y, width, height];
  }

  function canvasOverflow({ x, y, width, height }, [canvasWidth, canvasHeight]) {
    return [Math.max(0, -x), Math.max(0, -y),
      Math.max(0, x + width - canvasWidth), Math.max(0, y + height - canvasHeight)];
  }

  function* sceneGeometryConflicts(plan, scene, showcaseQuality) {
    const { entities, domainGroups, domainCaptions, viewBox } = scene;
    const [width, height] = viewBox;
    const canvas = { x: 0, y: 0, width, height };
    for (const table of entities.values()) {
      if (!rectContains(canvas, table)) yield ['table-outside-canvas', table.id, canvasOverflow(table, viewBox)];
    }
    for (const [index, { tag, members }] of domainGroups.entries()) {
      const band = domainBandBox(members);
      if (!rectContains(canvas, band)) yield ['band-outside-canvas', tag, canvasOverflow(band, viewBox)];
      const caption = domainCaptions[index];
      if (!rectContains(canvas, caption)) yield ['caption-outside-canvas', tag, canvasOverflow(caption, viewBox)];
      for (const table of entities.values()) {
        if (rectsOverlap(caption, table)) yield ['caption-overlap', tag, rectGeometry(caption), rectGeometry(table)];
      }
      for (const other of domainCaptions.slice(index + 1)) {
        if (rectsOverlap(caption, other, DOMAIN_CAPTION_GAP)) {
          yield ['caption-pair-overlap', tag, rectGeometry(caption), rectGeometry(other)];
        }
      }
    }

    const routable = relationships.filter(relationship => renderableRelationship(relationship)
      && relationship.from !== relationship.to && !plan.collapsedRoutes.has(relationship));
    for (const [index, relationship] of routable.entries()) {
      if (!relationshipPathIsOrthogonal(plan, relationship)) yield ['diagonal-route', index, plan.pathFor(relationship).points];
    }
    yield* relationshipGeometryConflicts(plan, routable, scene, { rejectCrossings: showcaseQuality });

    const legend = relationshipLegendLayout(plan, scene);
    const measure = overrides => measureLegend(erLegendEntries, { ...legend, ...overrides, unfit: 'hide' });
    if (!measure()) {
      // Isolate the capacity checks so an existing legend problem cannot mask
      // a new route or label intruding into the legend band.
      const noObstacles = { obstacles: [], minTitleY: -Infinity };
      if (!measure(noObstacles)) {
        yield ['legend-width', legend.width];
      } else {
        if (!measure({ obstacles: [] })) yield ['legend-height', legend.width, legend.baselineY, legend.minTitleY];
        for (const obstacle of legend.obstacles) {
          if (!measure({ ...noObstacles, obstacles: [obstacle] })) {
            yield ['legend-obstacle', legend.width, legend.baselineY, obstacle];
          }
        }
      }
    }

    if (showcaseQuality) {
      const minimumFont = minimumErSourceTextPx(scene);
      const readable = er.meta?.viewBox
        ? projectedNodeTextPx(minimumFont, width) >= MIN_PROJECTED_NODE_TEXT_PX
        : meetsDesktopReadabilityFloor(viewBox, minimumFont, readerMinimumTextPx);
      if (!readable) yield ['desktop-readability', viewBox, minimumFont];
      if (er.meta?.viewBox && predictedFixedWidthOverflow({ viewBoxWidth: width, viewBoxHeight: height })) {
        yield ['viewport-height', viewBox];
      }
    }
  }

  function relationshipPathIsOrthogonal(plan, relationship) {
    return svgPathIsOrthogonal(bundledRelationshipD(plan.pathFor(relationship), plan.trunkRunsFor(relationship)));
  }

  function minimumErSourceTextPx({ entities, domainGroups }) {
    let minimumFont = domainGroups.length ? DOMAIN_CAPTION_FONT : Infinity;
    if (relationships.filter(renderableRelationship).some(relationship => relationship.label)) minimumFont = Math.min(minimumFont, RELATIONSHIP_LABEL_FONT);
    for (const table of entities.values()) {
      // An overfull header on another table has no fitted label font.
      minimumFont = Math.min(minimumFont, entityHeader(table).labelFont ?? Infinity);
      const nameX = attributeNameX(table);
      for (const attribute of table.attributes) {
        const typeText = attributeTypeText(attribute);
        minimumFont = Math.min(minimumFont, attributeNameFont(table, attribute, typeText, nameX));
        if (typeText) minimumFont = Math.min(minimumFont, layout.typeFont);
        if (keyRoles(attribute).length) minimumFont = Math.min(minimumFont, layout.keyFont);
        if (isChangeMarked(attribute)) minimumFont = Math.min(minimumFont, ROW_CHANGE_BADGE_FONT);
      }
    }
    return minimumFont;
  }

  function crowdedMarkerPorts({ inferredSides }, entities) {
    const counts = new Map();
    const add = (id, side) => {
      const sides = counts.get(id) ?? new Map();
      sides.set(side, (sides.get(side) ?? 0) + 1);
      counts.set(id, sides);
    };
    for (const relationship of relationships) {
      if (!relationshipAutoRouted(relationship)) continue;
      const { fromSide, toSide } = inferredSides(relationship);
      add(relationship.from, fromSide);
      add(relationship.to, toSide);
    }
    const crowded = [];
    for (const [entityId, entity] of entities) {
      for (const [side, count] of counts.get(entityId) ?? []) {
        if (count < 2) continue;
        const extent = isHorizontalSide(side) ? entity.height : entity.width;
        const spacing = Math.min(ERD_PORT_SPACING, Math.max(0, extent - PORT_INSET * 2) / (count - 1));
        if (spacing >= MARKER_HEIGHT) continue;
        const widthFloor = Math.ceil((count - 1) * MARKER_HEIGHT + PORT_INSET * 2);
        crowded.push({ entityId, side, count, spacing, extent, widthFloor });
      }
    }
    return crowded;
  }

  function withinSceneRepairBudget({ measuredEntities }) {
    return measuredEntities.length <= 24 && relationships.length <= 48;
  }

  function validateEr(plan, scene, {
    probe = false, discoverFixes: offerFixes = discoverFixes && !probe,
    rejectCrossings = probe, resizedEntityId, geometryConflicts,
  } = {}) {
    const { pathFor, connectionEndpointSide, erLabelPoint, collapsedRoutes } = plan;
    const { measuredEntities, bands, entities, domainGroups, domainCaptions, viewBox } = scene;
    const problems = [];
    const addGeometryProblems = (messages, evidence) => {
      problems.push(...messages);
      if (geometryConflicts) {
        for (const message of messages) geometryConflicts.push(['validation', message, evidence]);
      }
    };
    // Report self-relationships and collapsed routes below. The other route
    // checks need a drawable line.
    const routableRelationships = relationships.map((relationship) => (
      relationship.from === relationship.to || collapsedRoutes.has(relationship) ? null : relationship));
    const headerDetails = [];
    const domainDetails = [];
    const attributeDetails = [];
    const overlapDetails = [];
    const referenceDetails = [];
    const canvasDetails = [];
    const duplicates = duplicateDeclarationDiagnostics('erd', 'entities', asArray(er.entities),
      id => `Entity ids must be unique; "${id}" is declared twice.`);
    const finiteEntityGeometry = [...entities.values()].every(({ x, y, width, height }) => isFinitePoint(x, y, width, height));
    const canProbe = offerFixes && finiteEntityGeometry && withinSceneRepairBudget(scene);
    const crowdedPorts = crowdedMarkerPorts(plan, entities);
    const entityIndices = new Map(measuredEntities.map(({ id }, index) => [id, index]));
    const outsideEntities = new Set();
    const fixedCanvas = Array.isArray(er.meta?.viewBox);
    const canvas = { x: 0, y: 0, width: viewBox[0], height: viewBox[1] };
    if ((fixedCanvas || showcaseQuality) && finiteEntityGeometry) {
      for (const entity of entities.values()) {
        if (rectContains(canvas, entity)) continue;
        if (probe && !geometryConflicts) return false;
        const { id, x, y, width, height } = entity;
        outsideEntities.add(id);
        const message = `Entity "${id}" is clipped by the ${fixedCanvas ? 'fixed ' : ''}canvas.`;
        const [left, top, right, bottom] = canvasOverflow(entity, viewBox);
        addGeometryProblems([message], [id, left, top, right, bottom]);
        if (probe) continue;
        const index = entityIndices.get(id);
        canvasDetails.push({
          code: 'erd/entity-outside-canvas', severity: 'error', message,
          subject: { diagramType: 'erd', entityId: id, path: `/entities/${index}${Array.isArray(er.entities[index]?.pos) ? '/pos' : ''}` },
          evidence: { bounds: { x, y, width, height }, overflow: { left, top, right, bottom } },
          supportedFixes: ['Place the full entity inside the canvas and revalidate its relationships and domain.'],
        });
      }
    }
    const widthRepairs = new Map();
    let remainingWidthProbes = canProbe ? 4 : 0;
    const widthRepair = (index) => {
      if (widthRepairs.has(index)) return widthRepairs.get(index);
      const table = entities.get(measuredEntities[index].id);
      const header = entityHeader(table);
      const inset = rowInsets(table);
      const ports = crowdedPorts.filter(port => port.entityId === table.id && !isHorizontalSide(port.side));
      const attributeFloor = table.attributes.reduce((max, attribute) =>
        Math.max(max, Math.ceil(rowTextWidth(attribute) + inset)), 0);
      const floor = Math.max(table.width, header.requiredEntityWidth ?? 0, attributeFloor, ...ports.map(port => port.widthFloor));
      const probed = remainingWidthProbes > 0;
      // The route collision boxes are wider than the glyphs measured at the port.
      const clearanceWidth = Math.max(floor, ...ports.map(({ count }) =>
        Math.ceil((count - 1) * GLYPH_HALF_HEIGHT * 2 + PORT_INSET * 2)));
      let width = floor;
      let result = 'unverified';
      for (const candidateWidth of new Set([floor, clearanceWidth])) {
        if (remainingWidthProbes === 0) break;
        remainingWidthProbes -= 1;
        width = candidateWidth;
        result = entityResizeResult(index, width, scene, plan);
        if (result === 'fits') break;
      }
      const repair = { floor, width, result, probed };
      widthRepairs.set(index, repair);
      return repair;
    };
    for (const entity of entities.values()) {
      if (resizedEntityId !== undefined && entity.id !== resizedEntityId) continue;
      const header = entityHeader(entity);
      if (!header.problem) continue;
      if (probe) {
        if (!geometryConflicts) return false;
        addGeometryProblems([`Entity "${entity.id}" title does not fit the header at a readable size`], rectGeometry(entity));
        continue;
      }
      const entityIndex = entityIndices.get(entity.id);
      const path = `/entities/${entityIndex}/width`;
      const { probed, result: resize, width, floor } = widthRepair(entityIndex);
      const fitsTable = resize === 'fits' || resize === 'fits-entity';
      const problem = `Entity "${entity.id}" title does not fit the header at a readable size`;
      const verifyNote = probed ? ' The width change could not be verified until other reported errors are resolved.' : '';
      const message = fitsTable
        ? `${problem} — widen the entity to at least ${width}px or shorten the title.`
        : resize === 'blocked'
          ? `${problem}. Widening it to at least ${floor}px requires adjusting nearby layout or canvas space, or you can shorten a display-only title.`
          : `${problem}.${verifyNote} Widen the entity to at least ${floor}px and revalidate the layout, or shorten a display-only title.`;
      const widthFix = fitsTable
        ? `set ${path} to ${width}`
        : resize === 'blocked'
          ? 'Widen the entity while preserving clearance from nearby tables, routes, relationship labels, and domain bands and keeping the canvas readable.'
          : `Widen the entity to at least ${floor}px and revalidate the layout.`;
      problems.push(message);
      headerDetails.push({
        code: 'erd/header-text-capacity', severity: 'error', message,
        subject: { diagramType: 'erd', entityId: entity.id, path: `/entities/${entityIndex}/label` },
        evidence: {
          label: entity.label, availableWidth: header.titleWidth, requiredEntityWidth: header.requiredEntityWidth,
          combinedWidthFloor: floor, verifiedEntityWidth: resize === 'fits' ? width : undefined,
          ...(resize === 'fits-entity' ? { verifiedTableWidth: width } : {}), headerHeight: metrics.headerH,
        },
        supportedFixes: [
          widthFix,
          'For a display-only title, consider shortening it.',
        ],
      });
    }
    for (const domain of unlabelableDomains) {
      // A shared cell is already reported by the grid placement check, with the
      // pair that has to move; blaming the block as well would give the author two
      // fixes for one mistake.
      if (domain.reason === 'shared-cell') continue;
      const members = domain.members.map((entity) => entity.id);
      const listed = members.map((id) => `"${id}"`).join(', ');
      const offGrid = domain.offGrid.map((id) => `"${id}"`).join(', ');
      const message = domain.reason === 'no-grid'
        ? `Domain "${domain.tag}" is named but cannot be drawn: ${offGrid} have no grid cells, and a band is measured from them. Give every member row/col cells, or drop the tag.`
        : `Domain "${domain.tag}" is named but cannot be drawn: ${listed} do not fill a solid rectangle of grid cells (a row, a column, or a filled block — not an L or diagonal), and a band around them would enclose cells the domain does not own. Move them into one block, or split the tag.`;
      const subjectId = (domain.reason === 'no-grid' ? domain.offGrid[0] : undefined) ?? members[0];
      problems.push(message);
      domainDetails.push({
        code: 'erd/domain-not-drawn', severity: 'error', message,
        subject: { diagramType: 'erd', entityId: subjectId, domain: domain.tag, path: `/entities/${entityIndices.get(subjectId)}/tag` },
        evidence: { domain: domain.tag, entities: members, reason: domain.reason, offGrid: domain.offGrid },
        supportedFixes: domain.reason === 'no-grid'
          ? ['Give every domain member row/col cells.', 'Drop the tag to group nothing.']
          : ['Give the domain members one solid rectangle of grid cells (a row, a column, or a filled block — not an L).', 'Split the tag so each domain can be drawn as a band.', 'Drop the tag to group nothing.'],
      });
    }
    // Check the full domain artwork on fixed canvases and in Showcase.
    // Standard automatic canvases keep the caption anchor check.
    for (const [index, { tag, members }] of domainGroups.entries()) {
      const band = domainBandBox(members);
      const caption = domainBandCaption(band);
      const captionVisible = caption.x >= 4 && caption.y >= 4 && caption.y <= viewBox[1] - 4 && caption.x <= viewBox[0] - 4;
      const captionBounds = domainCaptions[index];
      if ((fixedCanvas || showcaseQuality) && finiteEntityGeometry) {
        if (rectContains(canvas, band) && rectContains(canvas, captionBounds) && captionVisible) continue;
        // The entity diagnostic owns the resize for a clipped member and its domain.
        if (members.some(({ id }) => outsideEntities.has(id))) continue;
      } else if (captionVisible) continue;
      const listed = members.map((entity) => `"${entity.id}"`).join(', ');
      const autoCaptionTooWide = !fixedCanvas && band.x >= 0 && band.y >= 0 && captionBounds.x >= 0 && captionBounds.y >= 0 && captionVisible;
      const message = autoCaptionTooWide
        ? `Domain "${tag}" is named but cannot be drawn: its caption (${captionBounds.width}px) exceeds the widest readable automatic canvas (${viewBox[0]}px) for ${listed}. Shorten the domain tag while preserving its meaning, or drop the tag to group nothing.`
        : `Domain "${tag}" is named but cannot be drawn: the canvas does not contain the full band and caption for ${listed}. Move the domain clear of the canvas edge, or drop the tag.`;
      addGeometryProblems([message], [tag, caption, viewBox]);
      domainDetails.push({
        code: 'erd/domain-not-drawn', severity: 'error', message,
        subject: { diagramType: 'erd', entityId: members[0].id, domain: tag, path: `/entities/${entityIndices.get(members[0].id)}/tag` },
        evidence: { domain: tag, entities: members.map((entity) => entity.id), reason: 'off-canvas', caption, band, captionBounds, viewBox },
        supportedFixes: autoCaptionTooWide
          ? ['Shorten the domain tag while preserving its meaning.', 'Drop the tag to group nothing.']
          : ['Move the domain clear of the canvas edge.', 'Drop the tag to group nothing.'],
      });
    }
    // A band claims the box it covers. With gaps smaller than the band padding the
    // box reaches a table the domain does not own, which is the same false claim as
    // a band drawn across a gap.
    for (const { tag, members } of domainGroups) {
      const memberIds = new Set(members.map((entity) => entity.id));
      const box = domainBandBox(members);
      const intrudes = (entity) => !memberIds.has(entity.id)
        && entity.x < box.x + box.width && entity.x + entity.width > box.x
        && entity.y < box.y + box.height && entity.y + entity.height > box.y;
      const tables = [...entities.values()];
      const intruder = tables.find(intrudes);
      if (!intruder) continue;
      if (geometryConflicts) {
        for (const table of tables.filter(intrudes)) {
          geometryConflicts.push(['band-intrusion', tag, box, rectGeometry(table)]);
        }
      }
      const listed = members.map((entity) => `"${entity.id}"`).join(', ');
      const message = `Domain "${tag}" is named but cannot be drawn: its band would cover the unrelated table "${intruder.id}". Widen layout.gapX/gapY past the band padding, or split the tag.`;
      problems.push(message);
      domainDetails.push({
        code: 'erd/domain-not-drawn', severity: 'error', message,
        subject: { diagramType: 'erd', entityId: members[0].id, domain: tag, path: `/entities/${entityIndices.get(members[0].id)}/tag` },
        evidence: { domain: tag, entities: members.map((entity) => entity.id), reason: 'band-covers-entity', band: box, coveredEntity: intruder.id },
        supportedFixes: ['Widen layout.gapX/gapY past the band padding.', 'Split the tag so each band covers only its own tables.'],
      });
    }
    const gridProblems = [];
    validateErGridPlacement({ ...er, entities: measuredEntities }, grid, bands, gridProblems);
    addGeometryProblems(gridProblems);
    problems.push(...duplicates.map(({ message }) => message));
    for (const [entityIndex, entity] of asArray(er.entities).entries()) {
      if (!Number.isFinite(entity.width) && entity.width !== undefined) {
        problems.push(`Entity "${entity.id}" width must be a finite number.`);
      }
      const { width } = measuredEntities[entityIndex];
      const insets = rowInsets(entity);
      const available = width - insets;
      const seenColumns = new Set();
      for (const [attributeIndex, attribute] of asArray(entity.attributes).entries()) {
        if (seenColumns.has(attribute.name)) {
          problems.push(`Entity "${entity.id}" declares attribute "${attribute.name}" twice.`);
        }
        seenColumns.add(attribute.name);
        const needed = rowTextWidth(attribute);
        if (needed > available) {
          const requiredEntityWidth = Math.ceil(needed + insets);
          const fix = `For this attribute row's text capacity, entities[${entityIndex}].width needs at least ${requiredEntityWidth}px. Preserve the attribute name, type and key roles and revalidate the layout.`;
          const repair = !probe ? widthRepair(entityIndex) : null;
          const fitsTable = repair?.result === 'fits' || repair?.result === 'fits-entity';
          const supportedFixes = [fitsTable
            ? `For this attribute row's text capacity, set entities[${entityIndex}].width to ${repair.width}px, preserving the attribute name, type and key roles. ${repair.result === 'fits' ? 'This width passed the scene check.' : 'This width fits this table; resolve the other reported errors and revalidate.'}`
            : fix];
          if (autoGridGeometry && er.layout?.entityW !== undefined && entity.width === undefined) {
            supportedFixes.push('Remove layout.entityW to size tables without an explicit width from their attribute rows.');
          }
          const message = `Entity "${entity.id}" attribute ${attributeIndex} "${attribute.name}" needs ${Math.ceil(needed)}px of text but only ${Math.floor(available)}px is available — ${fix}`;
          problems.push(message);
          attributeDetails.push({
            code: 'erd/attribute-text-capacity', severity: 'error', message,
            subject: { diagramType: 'erd', entityId: entity.id, attributeIndex, attributeName: attribute.name,
              path: `/entities/${entityIndex}/attributes/${attributeIndex}` },
            evidence: {
              entityWidth: width, requiredEntityWidth,
              combinedWidthFloor: repair?.floor, verifiedEntityWidth: repair?.result === 'fits' ? repair.width : undefined,
              ...(repair?.result === 'fits-entity' ? { verifiedTableWidth: repair.width } : {}),
              availableTextWidth: available, requiredTextWidth: needed,
              paddingWidth: layout.padX * 2, keyColumnWidth: keyColumnWidth(entity),
              nameFontSize: layout.rowFont, typeFontSize: layout.typeFont,
            },
            supportedFixes,
          });
        }
      }
    }

    const maxReportedOverlapPairs = 256;
    let totalOverlaps = 0;
    for (const entity of entities.values()) {
      for (const other of entities.values()) {
        if (entity.id >= other.id) continue;
        if (!rectsOverlap(entity, other, ENTITY_OVERLAP_PADDING)) continue;
        totalOverlaps += 1;
        // Header resize probes compare every pair so they can detect a new conflict.
        if (totalOverlaps > maxReportedOverlapPairs && !geometryConflicts) continue;
        addGeometryProblems(
          [`Entity "${entity.id}" overlaps entity "${other.id}".\n${suggestComponentSeparation(entity, other)}`],
          [rectGeometry(entity), rectGeometry(other)],
        );
      }
    }
    if (totalOverlaps > maxReportedOverlapPairs && !geometryConflicts) {
      const omittedOverlapPairs = totalOverlaps - maxReportedOverlapPairs;
      const message = `${omittedOverlapPairs} additional entity overlap pairs omitted. Separate the affected entities and validate again.`;
      overlapDetails.push({
        code: 'erd/entity-overlap-summary', severity: 'error', message,
        subject: { diagramType: 'erd' }, evidence: { totalOverlaps, omittedOverlapPairs }, supportedFixes: [],
      });
      problems.push(message);
    }

    const addReferenceProblem = (message, originalValue, path, candidates, subject) => {
      problems.push(message);
      if (probe) return;
      const detail = {
        code: 'layout/constraint', severity: 'error', message,
        subject: { diagramType: 'erd', path, ...subject },
        evidence: { value: originalValue, candidates }, supportedFixes: [],
      };
      referenceDetails.push(detail);
    };

    for (const [index, relationship] of relationships.entries()) {
      const id = relationship.id ? ` id "${relationship.id}"` : '';
      const unknown = ['from', 'to'].filter(field => !entities.has(relationship[field]));
      for (const field of unknown) {
        const role = field === 'from' ? 'source' : 'target';
        const other = field === 'from' ? relationship.to : relationship.from;
        const candidates = probe ? [] : [...entities.keys()].filter(candidate =>
          candidate !== other && oneEditAway(relationship[field], candidate));
        addReferenceProblem(
          `Relationship ${index}${id} references unknown ${role} entity "${relationship[field]}".`,
          relationship[field], `/relationships/${index}/${field}`, candidates, { relationshipId: relationship.id },
        );
      }
      if (unknown.length) continue;
      if (relationship.from === relationship.to) {
        problems.push(`Relationship ${index}${id} connects entity "${relationship.from}" to itself — draw it between two entities or describe the self-reference in a card.`);
        continue;
      }
      const routed = pathFor(relationship);
      const [start, end] = [routed.points[0], routed.points[routed.points.length - 1]];
      const distance = collapsedRoutes.has(relationship) ? 0 : Math.hypot(end[0] - start[0], end[1] - start[1]);
      if (distance < layout.minRelationshipLength) {
        addGeometryProblems(
          [`Relationship ${index}${id} "${relationship.from}" -> "${relationship.to}" is too short (${Math.round(distance)}px; minimum ${layout.minRelationshipLength}px) — place the entities farther apart.`],
          [start, end],
        );
      }
    }

    for (const [index, entity] of asArray(er.entities).entries()) {
      for (const [attributeIndex, attribute] of asArray(entity.attributes).entries()) {
        if (typeof attribute.references !== 'string') continue;
        const [targetId, targetColumn] = attribute.references.split('.');
        const target = entities.get(targetId);
        const message = !target
          ? `Entity "${entity.id}" attribute ${attributeIndex} "${attribute.name}" references unknown entity "${targetId}" in "${attribute.references}".`
          : !target.attributes.some(({ name }) => name === targetColumn)
            ? `Entity "${entity.id}" attribute ${attributeIndex} "${attribute.name}" references unknown attribute "${attribute.references}" — "${targetId}" has no attribute "${targetColumn}".`
            : null;
        if (message) {
          addReferenceProblem(message, attribute.references, `/entities/${index}/attributes/${attributeIndex}/references`,
            probe ? [] : referenceCandidates(targetId, targetColumn, entities), { entityId: entity.id, attributeIndex });
        }
      }
    }

    const portSpacingDetails = [];
    for (const port of crowdedPorts) {
      const { entityId, side, count, spacing, extent, widthFloor } = port;
      const widthSide = !isHorizontalSide(side);
      const entityIndex = entityIndices.get(entityId);
      const path = `/entities/${entityIndex}/width`;
      const repair = widthSide && !probe ? widthRepair(entityIndex) : null;
      const fitsTable = repair?.result === 'fits' || repair?.result === 'fits-entity';
      const widthFix = fitsTable ? `set ${path} to ${repair.width}` : null;
      const advice = widthSide
        ? `The ${side} side needs at least ${widthFloor}px of table width. Widen the table and revalidate the layout, or use other sides with room.`
        : 'Use other sides with room or adjust the layout of the relationships.';
      const message = `Entity "${entityId}" shares its ${side} side with ${count} relationship ends: their ports would sit ${Math.round(spacing)}px apart, under the ${MARKER_HEIGHT}px a cardinality glyph is tall, so the symbols overlap. ${advice}`;
      addGeometryProblems([message], spacing);
      portSpacingDetails.push({
        code: 'layout/marker-capacity',
        severity: 'error',
        message,
        subject: { diagramType: 'erd', path: `/entities/${entityIndex}` },
        evidence: {
          entity: entityId, side, relationshipEnds: count, spacingPx: Math.round(spacing),
          markerHeightPx: MARKER_HEIGHT, sideExtentPx: extent,
          ...(widthSide ? {
            requiredEntityWidth: widthFloor, combinedWidthFloor: repair?.floor,
            verifiedEntityWidth: repair?.result === 'fits' ? repair.width : undefined,
            ...(repair?.result === 'fits-entity' ? { verifiedTableWidth: repair.width } : {}),
          } : {}),
        },
        supportedFixes: [
          ...(widthFix ? [widthFix] : []),
          'spread the relationships across the sides that have room or move related tables to change their approach',
        ],
      });
    }

    addGeometryProblems(cleanEndpointSideProblems({
      relations: routableRelationships,
      endpointIds: new Set(entities.keys()),
      pathFor,
      diagramType: 'erd',
      relationCollection: 'relationships',
      fromSideFor: (relationship) => connectionEndpointSide(relationship, 'source'),
      toSideFor: (relationship) => connectionEndpointSide(relationship, 'target'),
      routeHint: 'keep automatic routing so the renderer can use a side-aware bridge, or set truthful fromSide/toSide',
    }));
    addGeometryProblems(cleanFlowProblems({
      relations: routableRelationships,
      obstacles: entities.values(),
      pathFor,
      diagramType: 'erd',
      relationCollection: 'relationships',
      obstacleKind: 'entity',
      routeHint: 'adjust fromSide/toSide, set route/via, or move the entity',
    }));
    addGeometryProblems(cleanCrossingProblems({
      relations: routableRelationships,
      endpointIds: new Set(entities.keys()),
      pathFor,
      diagramType: 'erd',
      relationCollection: 'relationships',
      profile: rejectCrossings ? 'showcase' : er.meta?.quality_profile,
      profileIsAuthoritative: rejectCrossings,
      routeHint: 'move the entities so unrelated relationships use separate corridors — put a junction beside both parents inside one solid domain rectangle',
    }));
    addGeometryProblems(cleanAmbiguousCorridorProblems({
      relations: routableRelationships,
      endpointIds: new Set(entities.keys()),
      pathFor,
      diagramType: 'erd',
      relationCollection: 'relationships',
      profile: er.meta?.quality_profile,
      routeHint: 'give the relationships different fromSide/toSide targets, or move an entity so their corridors differ',
    }));
    addGeometryProblems(cleanRouteRhythmProblems({
      relations: routableRelationships,
      endpointIds: new Set(entities.keys()),
      pathFor,
      diagramType: 'erd',
      relationCollection: 'relationships',
      profile: er.meta?.quality_profile,
      routeHint: 'widen the gap between bands so every turn has room to read',
    }));

    const labelRects = [];
    for (const [index, relationship] of relationships.entries()) {
      if (!relationship.label || !renderableRelationship(relationship) || collapsedRoutes.has(relationship)) continue;
      const [lx, ly] = erLabelPoint(relationship);
      labelRects.push({
        relation: relationship,
        relationIndex: index,
        label: relationship.label,
        ...relationshipLabelBox(relationship, [lx, ly]),
        lx,
        ly,
      });
    }
    const labelObstacles = [...entities.values(), ...domainCaptions];
    for (const rect of labelRects) {
      for (const entity of entities.values()) {
        if (!rectsOverlap(rect, entity, -2)) continue;
        const hint = finiteEntityGeometry
          ? `\n${suggestLabelObstacleFix(rect, rect.lx, rect.ly, entity, 'entity', viewBox, labelObstacles, {
            strictObstacles: true,
          })}` : '';
        addGeometryProblems(
          [`Label "${rect.label}" overlaps entity "${entity.id}" — adjust labelDx/labelDy/labelSegment or set labelAt.${hint}`],
          [rect.relationIndex, rectGeometry(rect), rectGeometry(entity)],
        );
      }
    }
    addGeometryProblems(cleanLabelRouteClearanceProblems({
      relations: routableRelationships,
      labels: labelRects,
      endpointIds: new Set(entities.keys()),
      pathFor,
      diagramType: 'erd',
      relationCollection: 'relationships',
      profile: er.meta?.quality_profile,
    }));

    if (probe) {
      if (problems.length && !geometryConflicts) return false;
      const overflow = collectLabelCanvasOverflow({ labels: labelRects, viewBox });
      if (geometryConflicts) {
        for (const hit of overflow) {
          geometryConflicts.push(['label-outside-canvas', hit.relationIndex, rectGeometry(hit.rect), hit.overflowPx]);
        }
      }
      return problems.length === 0 && overflow.length === 0;
    }
    if (problems.length) {
      if (canProbe && referenceDetails.length) {
        let remainingReferenceProbes = 4;
        const verifyReference = sceneProbe(false);
        const repeated = addReferenceBundles(er, 'entities', referenceDetails, {
          role: 'entity', verifiedField: 'verifiedTarget',
          verifyReference: (...args) => {
            if (!remainingReferenceProbes) return false;
            remainingReferenceProbes -= 1;
            return verifyReference(...args);
          },
          reference: ({ subject, evidence }) => {
            if (subject.attributeIndex === undefined) {
              return { id: evidence.value, verifiedEvidence: id => ({ verifiedValue: id }) };
            }
            const [id, column, ...rest] = evidence.value.split('.');
            if (!column || rest.length) return undefined;
            const suffix = `.${column}`;
            return { id, suffix, verifiedEvidence: id => ({ verifiedValue: id + suffix }) };
          },
        });
        const verifySingleReference = sceneProbe(true);
        for (const detail of referenceDetails) {
          const { subject: { path }, evidence, supportedFixes } = detail;
          if (repeated.has(detail) || evidence.candidates.length !== 1 || remainingReferenceProbes <= 0) continue;
          remainingReferenceProbes -= 1;
          const [value] = evidence.candidates;
          const changes = [{ op: 'replace', path, value }];
          const { exact, verified } = verifySingleReference(changes, applyRepairChanges);
          if (exact) {
            evidence.verifiedValue = value;
            supportedFixes.push(`set ${path} to ${JSON.stringify(value)} if confirmed by the source schema`);
          }
          if (verified) addVerifiedSceneRepair(er, [detail], {
            kind: 'source-confirmed-reference', changes, condition: 'If confirmed by the source schema, ',
          });
        }
      }
      const gridRepair = canProbe && domainDetails.length ? bandGridRepair(scene, domainDetails, sceneProbe(true)) : null;
      const gridPatch = gridRepair?.fields;
      if (gridPatch) {
        const fix = er.layout
          ? Object.entries(gridPatch).map(([key, value]) => `set /layout/${key} to ${JSON.stringify(value)}`).join(' and ')
          : `set /layout to ${JSON.stringify(gridPatch)}`;
        for (const detail of domainDetails) {
          detail.evidence.verifiedGridLayout = gridPatch;
          detail.supportedFixes.unshift(fix);
        }
      }
      throwDiagnosticProblems('Entity-relationship layout validation failed', problems, {
        code: 'layout/constraint',
        subject: { diagramType: 'erd' },
        diagnostics: [...duplicates, ...canvasDetails, ...headerDetails, ...domainDetails, ...portSpacingDetails, ...attributeDetails, ...overlapDetails, ...referenceDetails],
        enrichDiagnostics(diagnostics) {
          const errors = diagnostics.filter(({ severity }) => severity === 'error');
          if (!fixedCanvas && canProbe && !relationships.length && errors.length && errors.length <= 8
            && errors.every(({ code, subject, evidence }) =>
              code === 'erd/entity-outside-canvas' && subject.path.endsWith('/pos')
              && (evidence.overflow.left > 0 || evidence.overflow.top > 0)
              && evidence.overflow.right === 0 && evidence.overflow.bottom === 0)) {
            const changes = errors.map(({ subject: { path } }) => ({
              op: 'replace', path, value: er.entities[Number(path.split('/')[2])].pos.map(value => value < 0 ? 2 : value),
            }));
            if (sceneProbe(false)(changes, applyRepairChanges)) {
              addVerifiedSceneRepair(er, diagnostics, {
                kind: 'optional-position-clamp', changes, condition: 'If the negative positions are flexible, ', affected: errors,
              });
              return;
            }
          }
          const canGrowCanvas = error => fixedCanvas && ((error.code === 'erd/entity-outside-canvas'
            && error.evidence.bounds.x >= 0 && error.evidence.bounds.y >= 0)
            || (error.code === 'erd/domain-not-drawn' && error.evidence.reason === 'off-canvas'
              && error.evidence.band.x >= 0 && error.evidence.band.y >= 0
              && error.evidence.captionBounds.x >= 0 && error.evidence.captionBounds.y >= 0
              && error.evidence.caption.x >= 4 && error.evidence.caption.y >= 4));
          if (canProbe && errors.length && errors.every(canGrowCanvas)) {
            const boxes = [...entities.values(), ...domainGroups.map(({ members }) => domainBandBox(members)), ...domainCaptions];
            // Leave one unit for the outlines around the measured boxes.
            let [nextWidth, nextHeight] = boxes.reduce(([width, height], box) => [
              Math.max(width, Math.ceil(box.x + box.width + 1)), Math.max(height, Math.ceil(box.y + box.height + 1)),
            ], viewBox);
            for (const { evidence } of errors) {
              if (evidence.caption) {
                nextWidth = Math.max(nextWidth, Math.ceil(evidence.caption.x + 4));
                nextHeight = Math.max(nextHeight, Math.ceil(evidence.caption.y + 4));
              }
            }
            if (erLegendEntries.length) {
              let footprint = legendFootprint(erLegendEntries, { width: Math.max(1, nextWidth - layout.margin * 2) });
              if (footprint.minWidth > nextWidth - layout.margin * 2) {
                nextWidth = Math.ceil(footprint.minWidth + layout.margin * 2);
                footprint = legendFootprint(erLegendEntries, { width: nextWidth - layout.margin * 2 });
              }
              const contentBottom = Math.max(0, ...[...entities.values()].map(entity => entity.y + entity.height));
              const clearTop = Math.max(contentBottom + 8, ...erLegendObstacles(relationshipPlan).map(obstacle =>
                (obstacle.start ? Math.max(obstacle.start[1], obstacle.end[1]) : obstacle.y + obstacle.height) + 8));
              nextHeight = Math.max(nextHeight, Math.ceil(clearTop + LEGEND_BASELINE_GAP + footprint.extraHeight + 30));
            }
            const changes = [{ op: 'replace', path: '/meta/viewBox', value: [nextWidth, nextHeight] }];
            if (sceneProbe(false)(changes, applyRepairChanges)) addVerifiedSceneRepair(er, diagnostics, {
              kind: 'optional-viewbox-size', changes, condition: 'If the canvas can grow, ', affected: errors,
            });
          }
          if (gridRepair?.verified) addVerifiedSceneRepair(er, diagnostics, {
            kind: 'optional-domain-grid-layout', changes: gridRepair.changes,
            condition: 'If the authored domain grid placement is flexible, ',
            affected: diagnostics.filter(({ code }) => code === 'erd/domain-not-drawn'),
          });
          // Only offer a width bundle when it covers every reported problem.
          if (remainingWidthProbes === 0 || diagnostics.some(({ evidence }) => evidence.verifiedEntityWidth === undefined)) return;
          const changes = er.entities.flatMap((entity, index) => {
            const repair = widthRepairs.get(index);
            return repair?.result === 'fits' ? [{
              op: Object.hasOwn(entity, 'width') ? 'replace' : 'add', path: `/entities/${index}/width`, value: repair.width,
            }] : [];
          });
          remainingWidthProbes -= 1;
          if (sceneProbe(false)(changes, applyRepairChanges)) addVerifiedSceneRepair(er, diagnostics, {
            kind: 'optional-entity-width', changes,
            condition: 'If the authored entity widths are flexible, ',
          });
        },
      });
    }
  }

  function buildLayoutReport() {
    return {
      ok: true,
      diagram_type: 'erd',
      viewBox,
      layout,
      entities: [...entities.values()].map(entityBox),
      relationships: relationships
        .filter(renderableRelationship)
        .map((relationship) => ({
          ...relationshipPath(relationship, pathFor(relationship), relationship.labelAt || resolvedLabelPoints.get(relationship)),
          fromCardinality: cardinalityOf(relationship, 'from'),
          toCardinality: cardinalityOf(relationship, 'to'),
        })),
    };
  }

  // ---- Rendering ---------------------------------------------------------------
  // A column whose type changed shows both types in its type slot.
  function attributeTypeText(attribute) {
    if (!attribute.type) return '';
    return attribute.previousType ? `${attribute.previousType} \u2192 ${attribute.type}` : attribute.type;
  }

  function attributeNameX(entity, diffGutter = entityDiffGutter(entity)) {
    return entity.x + layout.padX + diffGutter + keyColumnWidth(entity);
  }

  function attributeNameFont(entity, attribute, typeText, nameX) {
    const typeSpace = typeText ? textUnits(typeText) * layout.typeFont * nodeTextFit.widthFactor : 0;
    const available = Math.max(40, entity.x + entity.width - layout.padX - typeSpace - (typeSpace ? 8 : 0) - nameX);
    return fittedNodeFontSize(
      attribute.name,
      available + nodeTextFit.horizontalPadding,
      layout.rowFont,
      layout.rowFontMinimum,
    );
  }

  function renderEntityColumnRows(entity) {
    const diffGutter = entityDiffGutter(entity);
    const nameX = attributeNameX(entity, diffGutter);
    return entity.attributes.map((attribute, index) => {
      const rowTop = entity.y + metrics.headerH + index * metrics.rowH;
      const baseline = rowTop + metrics.rowH - 5;
      // The row carries `data-detail="context"` as a group, and each text repeats
      // it: the Viewer's reader sizes the diagram from the texts that declare the
      // level themselves, so a field that is only context inside a group would be
      // shrunk past the readable floor on a tall schema.
      const keyGlyph = renderKeyGlyphs(attribute, entity.x + layout.padX + diffGutter, baseline);
      const typeText = attributeTypeText(attribute);
      const changeBadge = renderChangeBadge(attribute, { x: entity.x + layout.padX + 7, y: baseline - 4, size: 'row', fontSize: ROW_CHANGE_BADGE_FONT });
      const nameFontSize = attributeNameFont(entity, attribute, typeText, nameX);
      const type = typeText
        ? `<text data-detail="context" x="${entity.x + entity.width - layout.padX}" y="${baseline}" class="er-type"${attribute.previousType ? ' data-er-type-change=""' : ''} font-size="${layout.typeFont}" text-anchor="end">${esc(typeText)}</text>`
        : '';
      const zebra = index % 2
        ? `<rect x="${entity.x + 4}" y="${rowTop + 1}" width="${entity.width - 8}" height="${metrics.rowH - 2}" rx="4" class="er-zebra"/>`
        : '';
      const primary = keyRoles(attribute).includes('pk');
      return `          <g data-detail="context" data-er-row="${index}"${changeItemAttrs(attribute)}>
            <line x1="${entity.x}" y1="${rowTop}" x2="${entity.x + entity.width}" y2="${rowTop}" class="c-grid er-row-rule" stroke-width="0.5"/>
            ${zebra}
            ${keyGlyph}
            <text data-detail="context" x="${nameX}" y="${baseline}" class="t-primary${primary ? ' er-name-pk' : ''}" font-size="${nameFontSize}">${esc(attribute.name)}</text>
            ${type}${changeBadge ? `\n            ${changeBadge}` : ''}
          </g>`.replace(/[ \t]+$/gm, '');
    }).join('\n');
  }

  function renderEntity(entity) {
    const header = entity.y + metrics.headerH;
    const { labelFont, labelY, labelX } = entityHeader(entity);
    const passport = {
      kind: 'database',
      sublabel: entity.sublabel,
      tag: entity.tag,
      context: i18nText(er.meta.locale, 'node.context.erd'),
    };
    const rows = renderEntityColumnRows(entity);
    const r = 8;
    const changeBadge = renderChangeBadge(entity, nodeChangeBadgePos(entity, { rx: 8 }));
    return `        <g ${focusNodeAttrs(entity.id, entity.label, passport, er.meta.locale)}${entityChangeAttrs(entity)} class="${hueClassOf(entity.tag)}">
          ${focusNodeTitle(entity.label, passport)}
          <rect x="${entity.x}" y="${entity.y}" width="${entity.width}" height="${entity.height}" rx="${r}" class="c-mask"/>
          <rect x="${entity.x}" y="${entity.y}" width="${entity.width}" height="${entity.height}" rx="${r}" class="c-database er-table"${animateAttr(er.meta, 'node', entitySteps.get(entity.id))} stroke-width="1.2"/>
          <path class="er-table-header" d="M ${entity.x + r} ${entity.y} H ${entity.x + entity.width - r} A ${r} ${r} 0 0 1 ${entity.x + entity.width} ${entity.y + r} V ${header} H ${entity.x} V ${entity.y + r} A ${r} ${r} 0 0 1 ${entity.x + r} ${entity.y} Z"/>
          <path class="er-table-cap" d="M ${entity.x + 12} ${entity.y + 1.4} H ${entity.x + entity.width - 12}" stroke-width="2.6" stroke-linecap="round" fill="none"/>
          ${renderSemanticSigil('database', { x: entity.x + 8, y: entity.y + 7, size: 14 })}
          <text data-node-label="" x="${labelX}" y="${entity.y + labelY}" class="t-primary er-title" font-size="${labelFont}" font-weight="700" text-anchor="middle">${esc(entity.label)}</text>
          <line x1="${entity.x}" y1="${header}" x2="${entity.x + entity.width}" y2="${header}" class="c-grid er-header-rule" stroke-width="1"/>
${rows}${changeBadge ? `\n          ${changeBadge}` : ''}
        </g>`;
  }

  function renderRelationshipPath(relationship, index) {
    const [cls] = arrowClassMap[markerStyleOf(relationship)] || arrowClassMap.default;
    const routed = pathFor(relationship);
    const d = bundledRelationshipD(routed, trunkRunsFor(relationship));
    const strokeWidth = relationshipStrokeWidth(relationship);
    return `        <path ${focusEdgeAttrs(relationship.from, relationship.to, relationship.label, index, relationship.id)}${changeEdgeAttrs(changeReview, relationship)} data-er-ends="${relationshipEnds(relationship).join(' ')}" data-composition-points="${routePointsValue(routed.points)}" d="${d}" class="${cls}"${animateAttr(er.meta, 'edge', index)} stroke-width="${strokeWidth}" marker-start="url(#${cardinalityMarkerId(relationship, 'from')})" marker-end="url(#${cardinalityMarkerId(relationship, 'to')})"/>`;
  }

  function renderRelationshipLabel(relationship, index) {
    if (!relationship.label) return '';
    const [lx, ly] = erLabelPoint(relationship);
    const box = relationshipLabelBox(relationship, [lx, ly]);
    return `        <g data-detail="context" ${focusEdgeAttrs(relationship.from, relationship.to, relationship.label, index, relationship.id)}${changeEdgeAttrs(changeReview, relationship)} data-er-ends="${relationshipEnds(relationship).join(' ')}">
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="3" class="c-mask"/>
          <text x="${lx}" y="${ly}" class="${variantAccent(relationship.variant)}" font-size="${RELATIONSHIP_LABEL_FONT}" text-anchor="middle">${renderChangeEdgePrefix(relationship)}${esc(relationship.label)}</text>
        </g>`;
  }

  // A key swatch is the badge a field row draws. A relationship swatch is a short
  // route meeting a table edge, carrying the marker's own glyph, ink, and weight,
  // so the legend shows the symbol in the context the diagram draws it.
  function legendSwatch(entry) {
    const changeSwatch = renderChangeLegendSwatch(entry);
    if (changeSwatch) return changeSwatch;
    const x = entry.x + entry.lead;
    const centerY = entry.baseline - 4;
    const hit = `<rect class="er-legend-hit" tabindex="0" role="img" aria-label="${esc(entry.label)}" x="${x - 6}" y="${entry.baseline - 15}" width="${entry.width - entry.lead + 12}" height="22" rx="11"/>`;
    const divider = entry.lead && entry.x > layout.margin
      ? `<line x1="${entry.x - 4}" y1="${centerY - 8}" x2="${entry.x - 4}" y2="${centerY + 8}" class="er-legend-divider" stroke-width="1"/>`
      : '';
    if (KEY_KINDS.has(entry.kind)) {
      return `${hit}<rect x="${x}" y="${entry.baseline - 10}" width="${LEGEND_KEY_SWATCH}" height="13" rx="3" class="er-key-badge" data-er-badge="${entry.kind}"/><text x="${x + LEGEND_KEY_SWATCH / 2}" y="${entry.baseline}" class="${KEY_ACCENT[entry.kind]}" text-anchor="middle" font-size="${layout.keyFont}" font-weight="600">${esc(entry.kind.toUpperCase())}</text>`;
    }
    const edgeX = x + LEGEND_END_SWATCH - 2;
    const glyph = cardinalityGlyphParts({
      cardinality: entry.kind === 'optional' ? null : entry.kind,
      optional: entry.kind === 'optional',
    });
    return `${divider}${hit}<line x1="${x}" y1="${centerY}" x2="${edgeX}" y2="${centerY}" class="er-legend-route" stroke-width="1.5"/><line x1="${edgeX}" y1="${centerY - 7}" x2="${edgeX}" y2="${centerY + 7}" class="er-legend-edge" stroke-width="2"/><g class="er-legend-glyph" transform="translate(${edgeX - MARKER_TOE_X} ${centerY - 8})" style="stroke: var(--text-muted)" stroke-width="1.75" fill="none">${glyph.join('')}</g>`;
  }

  // The ring a highlighted badge takes, in the ink of the role's own text.
  const KEY_RING = { pk: 'var(--database-stroke)', fk: 'var(--messagebus-stroke)', uk: 'var(--text-muted)' };

  const LEGEND_HOVER_RULES = [
    ...Object.entries(KEY_RING).map(([kind, ring]) => `          svg[data-erd-ui="cards"]:has([data-legend-semantic-kind="${kind}"]:is(:hover, :focus-within)) [data-er-row]:not(:has([data-er-badge="${kind}"])) { opacity: .22; }
          svg[data-erd-ui="cards"]:has([data-legend-semantic-kind="${kind}"]:is(:hover, :focus-within)) [data-er-row] [data-er-badge="${kind}"] { stroke: ${ring}; stroke-width: 1.25; }`),
    // Most schemas carry one and many on every route, so dimming alone would show
    // nothing: the matching glyph itself takes the accent ink wherever it is drawn.
    ...Object.entries({ one: '[id^="er-one"]', many: '[id^="er-many"]', optional: '[id*="-optional"]' }).map(([kind, marker]) => `          svg[data-erd-ui="cards"]:has([data-legend-semantic-kind="${kind}"]:is(:hover, :focus-within)) [data-er-ends]:not([data-er-ends~="${kind}"]) { opacity: .12; }
          svg[data-erd-ui="cards"]:has([data-legend-semantic-kind="${kind}"]:is(:hover, :focus-within)) marker${marker} { stroke: var(--database-stroke) !important; stroke-width: 2.25; }`),
  ].join('\n');

  function erLegendObstacles({ pathFor, erLabelPoint, collapsedRoutes }) {
    return relationshipLegendObstacles(relationships, {
      pointsFor: (relationship) => (renderableRelationship(relationship) ? pathFor(relationship).points : []),
      labelRectFor: (relationship) => (
        relationship.label && renderableRelationship(relationship) && !collapsedRoutes.has(relationship)
          ? relationshipLabelBox(relationship, erLabelPoint(relationship))
          : null
      ),
    });
  }

  function relationshipLegendLayout(plan, scene) {
    const { entities, viewBox } = scene;
    const relationshipObstacles = erLegendObstacles(plan);
    const contentBottom = Math.max(0, ...[...entities.values()].map(entity => entity.y + entity.height));
    const canRemoveViewBox = () => withIsolatedDiagnosticRecording(() => {
      // Removing the canvas can enable grid remeasurement. This probe uses the
      // current table geometry, so only verify the edit when that geometry stays fixed.
      if (!discoverFixes || gridOwnsGeometry) return false;
      const autoCanvas = autoViewBox([...entities.values()]);
      const autoScene = { ...scene, viewBox: autoCanvas };
      const canvas = { x: 0, y: 0, width: autoCanvas[0], height: autoCanvas[1] };
      if (autoScene.domainCaptions.some(caption => !rectContains(canvas, caption))
        || autoScene.domainGroups.some(({ members }) => !rectContains(canvas, domainBandBox(members)))) return false;
      const autoPlan = buildRelationshipPlan(autoScene);
      if (autoPlan.collapsedRoutes.size) return false;
      const labelAndGlyphBoxes = [];
      for (const relationship of relationships.filter(renderableRelationship)) {
        const { points } = autoPlan.pathFor(relationship);
        if (!relationshipPathIsOrthogonal(autoPlan, relationship)) return false;
        const trunkWidth = autoPlan.trunkRunsFor(relationship).length ? DEFAULT_RELATIONSHIP_STROKE_WIDTH : 0;
        const halfStroke = Math.max(relationshipStrokeWidth(relationship), trunkWidth) / 2;
        if (!points.every(point => point.every((value, axis) => (
          value >= halfStroke && value <= autoCanvas[axis] - halfStroke
        )))) return false;
        labelAndGlyphBoxes.push(
          cardinalityGlyphBox(points[0], autoPlan.connectionEndpointSide(relationship, 'source')),
          cardinalityGlyphBox(points.at(-1), autoPlan.connectionEndpointSide(relationship, 'target')),
        );
        if (relationship.label) labelAndGlyphBoxes.push(relationshipLabelBox(relationship, autoPlan.erLabelPoint(relationship)));
      }
      if (collectLabelCanvasOverflow({ labels: labelAndGlyphBoxes, viewBox: autoCanvas, tolerance: 0 }).length
        || !withDiagnosticRecordingSuppressed(() => validateEr(autoPlan, autoScene, { probe: true }))
        || predictedFixedWidthOverflow({
          viewBoxWidth: autoCanvas[0], viewBoxHeight: autoCanvas[1], readerFit: 'intrinsic-height', diagramType: 'erd',
        })) return false;
      return Boolean(measureLegend(erLegendEntries, {
        ...legendLayout(...autoCanvas, { obstacles: erLegendObstacles(autoPlan), contentBottom, unfit: 'hide' }),
        fixedViewBox: undefined,
      })) && ((process.env.ARCHIFY_QUALITY_PROFILE || er.meta?.quality_profile) !== 'showcase'
        || meetsDesktopReadabilityFloor(autoCanvas, minimumErSourceTextPx(autoScene), readerMinimumTextPx));
    });
    return legendLayout(...viewBox, { obstacles: relationshipObstacles, contentBottom, canRemoveViewBox });
  }

  function renderLegend() {
    return renderResolvedLegend({
      entries: erLegendEntries,
      locale: er.meta.locale,
      layout: {
        ...relationshipLegendLayout(relationshipPlan, scene),
        fixedMinimumTextPx: er.meta?.viewBox ? minimumErSourceTextPx(scene) : undefined,
        onFixedLegendFailure(diagnostic, measured) {
          if (!discoverFixes || !withinSceneRepairBudget(scene)) return;
          const verify = sceneProbe(false);
          addFixedLegendRepair(er, diagnostic, measured, changes => verify(changes, applyRepairChanges));
        },
      },
      renderSwatch: legendSwatch,
      labelClass: 't-primary',
      labelWeight: 600,
    });
  }

  function renderSvg() {
    // A schema with more tables than one screen holds is a normal ERD, and the
    // reader asked for readable fields over a squeezed canvas: an automatic
    // canvas declares its height as intrinsic so the desktop reader scrolls
    // instead of shrinking the tables. An authored meta.viewBox stays
    // authoritative and keeps the established Viewer contract.
    const readerFit = er.meta?.viewBox ? '' : ' data-reader-fit="intrinsic-height"';
    const readerMinimumText = er.meta?.viewBox ? '' : ` data-reader-min-text="${readerMinimumTextPx}"`;
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(er.meta, undefined, process.env.ARCHIFY_QUALITY_PROFILE)} data-erd-ui="cards"${readerFit}${readerMinimumText}>
${svgAccessibleText(er.meta, 'erd')}
${renderDefinitions(renderCardinalityDefs())}
        <style>
${DOMAIN_HUES.map((hue) => `          svg[data-erd-ui="cards"] .er-hue-${hue} { --er-hue: var(--${hue}-stroke); --er-wash: var(--${hue}-fill); }`).join('\n')}
${changeReview.active ? `          svg[data-erd-ui="cards"] [data-domain-band] { --er-hue: var(--text-dim); --er-wash: color-mix(in srgb, var(--text-dim) 10%, var(--mask)); }
          svg[data-erd-ui="cards"] [data-node-id][data-change-context] { --er-hue: var(--text-dim); --er-wash: color-mix(in srgb, var(--text-dim) 8%, var(--mask)); }
          svg[data-erd-ui="cards"] [data-node-id][data-change="added"] { --er-hue: var(--backend-stroke); --er-wash: color-mix(in srgb, var(--backend-stroke) 14%, var(--mask)); }
          svg[data-erd-ui="cards"] [data-node-id][data-change="modified"] { --er-hue: var(--cloud-stroke); --er-wash: color-mix(in srgb, var(--cloud-stroke) 15%, var(--mask)); }
          svg[data-erd-ui="cards"] [data-node-id][data-change="removed"] { --er-hue: var(--security-stroke); --er-wash: color-mix(in srgb, var(--security-stroke) 9%, var(--mask)); }
` : ''}          svg[data-erd-ui="cards"] .er-band { fill: color-mix(in srgb, var(--er-hue) 4%, transparent); stroke: color-mix(in srgb, var(--er-hue) 20%, transparent); stroke-dasharray: none; }
          svg[data-erd-ui="cards"] .er-band-pill { fill: var(--er-wash); stroke: color-mix(in srgb, var(--er-hue) 30%, transparent); stroke-width: .8; }
          svg[data-erd-ui="cards"] .er-band-label { fill: var(--er-hue); letter-spacing: .08em; text-transform: uppercase; }
          svg[data-erd-ui="cards"] .er-table { fill: var(--mask); stroke: color-mix(in srgb, var(--er-hue) 34%, var(--lane-stroke)); }
          svg[data-erd-ui="cards"] .er-table-header { fill: var(--er-wash); stroke: none; }
          svg[data-erd-ui="cards"] .er-table-cap { stroke: var(--er-hue); pointer-events: none; }
          svg[data-erd-ui="cards"] .er-header-rule { stroke: color-mix(in srgb, var(--er-hue) 30%, var(--lane-stroke)); }
          svg[data-erd-ui="cards"] [class*="er-hue-"] .semantic-sigil { color: var(--er-hue); }
          svg[data-erd-ui="cards"] .er-row-rule { stroke-opacity: 0; }
          svg[data-erd-ui="cards"] .er-zebra { fill: color-mix(in srgb, var(--er-hue) 6%, transparent); }
          svg[data-erd-ui="cards"] .er-name-pk { font-weight: 700; }
          svg[data-erd-ui="cards"] .er-type { fill: var(--text-muted); opacity: .86; }
          svg[data-erd-ui="cards"] .er-key-badge { fill: var(--database-fill); stroke: none; }
          svg[data-erd-ui="cards"] .er-key-badge[data-er-badge="fk"] { fill: var(--messagebus-fill); }
          svg[data-erd-ui="cards"] .er-key-badge[data-er-badge="uk"] { fill: none; stroke: var(--lane-stroke); }
          svg[data-erd-ui="cards"] .er-key-badge + text { text-anchor: middle; }
          svg[data-erd-ui="cards"] [data-legend] text.t-primary { fill: var(--text); }
          svg[data-erd-ui="cards"] [data-legend] > text.t-primary { fill: var(--text-muted); font-size: 10px; letter-spacing: .08em; text-transform: uppercase; }
          svg[data-erd-ui="cards"] .er-legend-hit { fill: transparent; transition: fill .15s; }
          svg[data-erd-ui="cards"] .er-legend-hit:focus { outline: none; }
          svg[data-erd-ui="cards"] .er-legend-hit:focus-visible { stroke: var(--database-stroke); stroke-width: 1.5; }
          svg[data-erd-ui="cards"] [data-legend-semantic-kind]:is(:hover, :focus-within) .er-legend-hit { fill: var(--database-fill); }
          svg[data-erd-ui="cards"] [data-legend-semantic-kind]:is(:hover, :focus-within) .er-legend-glyph { stroke: var(--database-stroke) !important; }
          svg[data-erd-ui="cards"] .er-legend-route { stroke: var(--text-muted); stroke-opacity: .55; }
          svg[data-erd-ui="cards"] .er-legend-edge { stroke: var(--lane-stroke); stroke-linecap: round; }
          svg[data-erd-ui="cards"] .er-legend-divider { stroke: var(--lane-stroke); }
          svg[data-erd-ui="cards"] [data-er-row], svg[data-erd-ui="cards"] [data-er-ends] { transition: opacity .15s; }
${LEGEND_HOVER_RULES}
          @media (prefers-reduced-motion: reduce) { svg[data-erd-ui="cards"] * { transition: none !important; } }
        </style>

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Domain bands (behind the routes so a channel is never washed out) -->
${renderDomainBands()}

        <!-- Bundled relationship trunks (under the branches: a bus runs close
             to the shared side, so a cardinality glyph that reaches further out
             has to stay readable over it, and the ring's mask has to be able to
             punch through) -->
${bundledTrunkPaths()}

        <!-- Relationship paths (before entities for correct z-order) -->
${relationships.map((relationship, index) => (renderableRelationship(relationship) ? renderRelationshipPath(relationship, index) : '')).filter(Boolean).join('\n')}

        <!-- Entities -->
${[...entities.values()].map(renderEntity).join('\n\n')}

        <!-- Relationship labels -->
${relationships.map((relationship, index) => (renderableRelationship(relationship) ? renderRelationshipLabel(relationship, index) : '')).filter(Boolean).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
  }

  function selectRelationshipPlan(scene, portOrderFor = null) {
    const { domainCaptions, viewBox } = scene;
    const outer = outerRowRoutes(scene, portOrderFor);
    if (!outer.routes.size) return planRelationships(scene, undefined, portOrderFor);

    const candidate = planRelationships(scene, outer, portOrderFor);
    if (candidate.collapsedRoutes.size) return planRelationships(scene, undefined, portOrderFor);
    const routable = relationships.filter(relationship => renderableRelationship(relationship) && relationship.from !== relationship.to);
    const followsReservedRails = [...outer.routes].every(([relationship, rail]) => {
      const expected = [rail.from, ...outerWaypoints(rail), rail.to];
      const { points } = candidate.pathFor(relationship);
      return points.length === expected.length && points.every(([x, y], index) => (
        x === expected[index][0] && y === expected[index][1]
      ));
    });
    const strokesFitCanvas = routable.every(relationship => {
      const halfStroke = relationshipStrokeWidth(relationship) / 2;
      return candidate.pathFor(relationship).points.every(([x, y]) => (
        x >= halfStroke && x <= viewBox[0] - halfStroke && y >= halfStroke && y <= viewBox[1] - halfStroke
      ));
    });
    // Changing a side also changes port spread, trunks, and labels for other
    // relationships. Check the finished scene before keeping any bypasses.
    if (!followsReservedRails || !strokesFitCanvas
        || !withDiagnosticRecordingSuppressed(() => validateEr(candidate, scene, { probe: true }))
        || !measureLegend(erLegendEntries, { ...relationshipLegendLayout(candidate, scene), unfit: 'hide' })) {
      return planRelationships(scene, undefined, portOrderFor);
    }

    const facing = planRelationships(scene, undefined, portOrderFor);
    if (facing.collapsedRoutes.size) return candidate;
    const introducesCaptionOverlap = domainCaptions.length && routable.some(relationship => {
      if (!relationship.label) return false;
      const mask = relationshipLabelBox(relationship, candidate.erLabelPoint(relationship));
      const baselineMask = relationshipLabelBox(relationship, facing.erLabelPoint(relationship));
      return domainCaptions.some(caption => rectsOverlap(mask, caption) && !rectsOverlap(baselineMask, caption));
    });
    if (introducesCaptionOverlap) return facing;

    const budget = plan => routeBudgetMetrics({ routedRelations: routable.map(plan.pathFor) });
    const proposed = budget(candidate);
    const baseline = budget(facing);
    if (proposed.routesOverSuggestedBends > baseline.routesOverSuggestedBends
        || proposed.routesOverSuggestedStretch > baseline.routesOverSuggestedStretch) return facing;
    return candidate;
  }

  // A bypass can cross a second approach on their shared table face. Keep its
  // departure and end directly on the face that already borders the bypass.
  function shortenCrossingApproach(plan, scene) {
    if (!autoGridGeometry) return plan;
    const { entities, domainCaptions, viewBox } = scene;
    const routable = relationships.filter(relationship => renderableRelationship(relationship)
      && relationship.from !== relationship.to);
    const segmentsFor = points => points.slice(1).map((end, index) => ({ start: points[index], end }));
    for (const relationship of routable) {
      if (!relationshipAutoRouted(relationship) || relationship.fromSide || relationship.toSide
          || relationship.labelDx !== undefined || relationship.labelDy !== undefined
          || relationship.labelSegment !== undefined || plan.trunkRunsFor(relationship).length) continue;
      const routed = plan.pathFor(relationship);
      if (routed.points.length !== 6) continue;
      const [start, turn, rail] = routed.points;
      const target = entities.get(relationship.to);
      const fromSide = plan.connectionEndpointSide(relationship, 'source');
      const oldToSide = plan.connectionEndpointSide(relationship, 'target');
      const axis = Number(isHorizontalSide(fromSide));
      if (isHorizontalSide(oldToSide) !== isHorizontalSide(fromSide)
          || turn[axis] === rail[axis] || start[axis] !== turn[axis]) continue;
      const [lowSide, highSide] = axis === 1 ? ['top', 'bottom'] : ['left', 'right'];
      const direction = Math.sign(rail[axis] - turn[axis]);
      const toSide = direction < 0 ? lowSide : highSide;
      const targetCenter = sideAnchor(target, toSide);
      if (direction * (rail[axis] - targetCenter[axis]) <= 0) continue;

      const peers = routable.filter(other => other !== relationship).map(other => {
        const { points } = plan.pathFor(other);
        return { other, points, segments: segmentsFor(points) };
      });
      const oldSegments = segmentsFor(routed.points);
      if (!peers.some(({ other, segments }) => [other.from, other.to].includes(relationship.to)
          && segments.some(({ start: a, end: b }) => oldSegments.some(({ start: c, end: d }) => (
            properSegmentIntersection(a, b, c, d)))))) continue;

      const halfStroke = relationshipStrokeWidth(relationship) / 2;
      const glyphs = peers.flatMap(({ other, points }) => [
        cardinalityGlyphBox(points[0], plan.connectionEndpointSide(other, 'source')),
        cardinalityGlyphBox(points.at(-1), plan.connectionEndpointSide(other, 'target')),
      ]);
      const peerInk = peers.flatMap(({ other, points }) => prepareCrossingPath(roundedPathSegments(points, 8))
        .segments.map(({ box: [left, top, right, bottom] }) => (
          segmentBox(left, top, right, bottom, relationshipStrokeWidth(other) / 2))));
      const otherTables = [...entities.values()].filter(table => table.id !== relationship.from && table.id !== relationship.to);
      const labelsByRelationship = new Map(routable.filter(other => other.label)
        .map(other => [other, relationshipLabelBox(other, plan.erLabelPoint(other))]));
      const label = labelsByRelationship.get(relationship);
      const obstacles = [...domainCaptions, ...labelsByRelationship.values(), ...glyphs, ...peerInk, ...otherTables];
      const [position, size] = axis === 1 ? ['y', 'height'] : ['x', 'width'];
      const clearance = halfStroke + 2;
      const terminal = MARKER_GLYPH_WIDTH + 8;
      const channels = [rail[axis], targetCenter[axis] + direction * terminal, ...domainCaptions.map(caption => direction < 0
        ? caption[position] - clearance - 1 : caption[position] + caption[size] + clearance + 1)]
        .filter(value => direction * (value - rail[axis]) >= 0)
        .sort((a, b) => direction * (a - b));
      const along = 1 - axis;
      const [portPosition, portSize] = along === 0 ? ['x', 'width'] : ['y', 'height'];
      const firstPort = target[portPosition] + PORT_INSET;
      const lastPort = target[portPosition] + target[portSize] - PORT_INSET;
      const ports = [firstPort, lastPort, targetCenter[along], ...domainCaptions.flatMap(caption => [
        caption[portPosition] - GLYPH_HALF_HEIGHT - 1,
        caption[portPosition] + caption[portSize] + GLYPH_HALF_HEIGHT + 1,
      ])].filter(value => value >= firstPort && value <= lastPort)
        .sort((a, b) => Math.abs(a - rail[along]) - Math.abs(b - rail[along]));
      const approaches = [...new Set(ports)].flatMap(port => [...new Set(channels)].map(channel => ({ port, channel })));
      for (const { port, channel } of approaches) {
        const end = [...targetCenter];
        end[along] = port;
        if (direction * (channel - end[axis]) < terminal) continue;
        const railStart = [...rail];
        const railEnd = [...end];
        railStart[axis] = railEnd[axis] = channel;
        const points = [start, turn, railStart, railEnd, end];
        const glyph = cardinalityGlyphBox(end, toSide);
        const ink = prepareCrossingPath(roundedPathSegments(points, 8));
        if (!points.every(point => point.every((value, index) => (
          value >= halfStroke && value <= viewBox[index] - halfStroke)))
            || obstacles.some(rect => rectsOverlap(glyph, rect))
            || obstacles.some(rect => drawnPathRectClearance(ink, rect, clearance) < clearance)) continue;
        if (label) {
          const distance = routeSegments => Math.min(...routeSegments.map(segment => segmentRectClearance(segment, label)));
          if (distance(segmentsFor(points)) > distance(oldSegments)) continue;
        }
        const stretch = route => routeBudgetMetrics({ routedRelations: [route] }).maxStretch;
        if (stretch({ points }) > stretch(routed)) continue;

        const candidate = {
          ...plan,
          pathFor: other => other === relationship ? { points, d: roundedPath(points, 8) } : plan.pathFor(other),
          connectionEndpointSide: (other, endpoint) => other === relationship && endpoint === 'target'
            ? toSide : plan.connectionEndpointSide(other, endpoint),
          inferredSides: other => other === relationship ? { fromSide, toSide } : plan.inferredSides(other),
        };
        if (!withDiagnosticRecordingSuppressed(() => validateEr(candidate, scene, { probe: true }))
            || !measureLegend(erLegendEntries, { ...relationshipLegendLayout(candidate, scene), unfit: 'hide' })) continue;
        // Keep the accepted label attached to the departure the bypass retained.
        if (relationship.label) candidate.resolvedLabelPoints.set(relationship, plan.erLabelPoint(relationship));
        return candidate;
      }
    }
    return plan;
  }

  function relationshipInk(plan, relationship) {
    return prepareCrossingPath(roundedPathSegments(plan.pathFor(relationship).points, 8));
  }

  function hasCrossingAtAlignedPorts(plan, routable, entities) {
    const faces = new Map();
    for (const relationship of routable) {
      if (plan.trunkRunsFor(relationship).length) continue;
      for (const [tableId, peerId, endpoint] of [[relationship.from, relationship.to, 'source'],
        [relationship.to, relationship.from, 'target']]) {
        const side = plan.connectionEndpointSide(relationship, endpoint);
        const [along, depth] = isHorizontalSide(side) ? ['cy', 'cx'] : ['cx', 'cy'];
        const peer = entities.get(peerId);
        if (peer[along] === entities.get(tableId)[along]) continue;
        const key = `${tableId}|${side}|${peer[along]}`;
        const occupants = faces.get(key) ?? [];
        if (occupants.some(other => other.peer[depth] !== peer[depth]
            && visibleCrossings(relationshipInk(plan, relationship), relationshipInk(plan, other.relationship), 1).length)) return true;
        occupants.push({ relationship, peer });
        faces.set(key, occupants);
      }
    }
    return false;
  }

  function relationshipGeometryStaysClear(plan, routable, scene) {
    return relationshipGeometryConflicts(plan, routable, scene).next().done;
  }

  function* relationshipGeometryConflicts(plan, routable, { entities, domainCaptions, viewBox }, { rejectCrossings = true } = {}) {
    const routes = routable.map((relationship, index) => {
      const { points } = plan.pathFor(relationship);
      const fromSide = plan.connectionEndpointSide(relationship, 'source');
      const toSide = plan.connectionEndpointSide(relationship, 'target');
      const glyphs = [
        { table: relationship.from, rect: cardinalityGlyphBox(points[0], fromSide) },
        { table: relationship.to, rect: cardinalityGlyphBox(points.at(-1), toSide) },
      ];
      return { index, relationship, points, glyphs, ink: relationshipInk(plan, relationship),
        label: relationship.label ? relationshipLabelBox(relationship, plan.erLabelPoint(relationship)) : null };
    });
    const labels = routes.filter(({ label }) => label !== null);
    const captions = domainCaptions.map((rect, index) => ({ rect, key: ['caption', index, rectGeometry(rect)] }));
    const tables = [...entities.values()];
    const tableObstacles = tables.map(rect => ({ rect, key: ['table', rectGeometry(rect)] }));
    const labelObstacles = labels.map(({ index, label: rect }) => ({ rect, key: ['label', index, rectGeometry(rect)] }));
    const glyphObstacles = [...captions, ...labelObstacles];
    for (const { relationship, points, glyphs, ink, label, index } of routes) {
      const halfStroke = relationshipStrokeWidth(relationship) / 2;
      const peers = routes.filter(peer => peer.index !== index);
      const foreignTables = tableObstacles.filter(({ rect }) => rect.id !== relationship.from && rect.id !== relationship.to);
      if (label) {
        for (const { rect, key } of [...captions, ...tableObstacles, ...labelObstacles]) {
          if (rect !== label && rectsOverlap(label, rect)) yield ['label-overlap', index, rectGeometry(label), key];
        }
      }
      for (const [pointIndex, point] of points.entries()) {
        if (!point.every((value, axis) => value >= halfStroke && value <= viewBox[axis] - halfStroke)) {
          const [x, y] = point;
          const strokeBox = { x: x - halfStroke, y: y - halfStroke, width: halfStroke * 2, height: halfStroke * 2 };
          yield ['route-outside-canvas', index, pointIndex, canvasOverflow(strokeBox, viewBox)];
        }
      }
      const clearance = halfStroke + 2;
      for (const { rect, key } of [...captions, ...foreignTables]) {
        if (drawnPathRectClearance(ink, rect, clearance) < clearance) yield ['route-clearance', index, points, key];
      }
      if (rejectCrossings) {
        for (const peer of routes.slice(index + 1)) {
          if (visibleCrossings(ink, peer.ink, 1).length) yield ['route-crossing', index, points, peer.index, peer.points];
        }
      }
      for (const { table, rect } of glyphs) {
        for (const obstacle of [...glyphObstacles, ...tableObstacles]) {
          if (obstacle.rect.id !== table && rectsOverlap(rect, obstacle.rect)) {
            yield ['glyph-overlap', index, table, rectGeometry(rect), obstacle.key];
          }
        }
        for (const peer of peers) {
          for (const glyph of peer.glyphs) {
            if (rectsOverlap(rect, glyph.rect)) {
              yield ['glyph-pair-overlap', index, table, rectGeometry(rect), peer.index, glyph.table, rectGeometry(glyph.rect)];
            }
          }
          const peerHalfStroke = relationshipStrokeWidth(peer.relationship) / 2;
          if (drawnPathRectClearance(peer.ink, rect, peerHalfStroke) < peerHalfStroke) {
            yield ['route-glyph-overlap', index, table, rectGeometry(rect), peer.index, peer.points];
          }
        }
      }
    }
  }

  function selectDepthOrder(baseline, scene) {
    if (!autoGridGeometry || relationships.some(relationship => [
      'fromSide', 'toSide', 'labelDx', 'labelDy', 'labelSegment',
    ].some(field => relationship[field] !== undefined))) return baseline;
    const routable = relationships.filter(relationship => renderableRelationship(relationship)
      && relationship.from !== relationship.to);
    if (!hasCrossingAtAlignedPorts(baseline, routable, scene.entities)) return baseline;
    const candidate = selectRelationshipPlan(scene, depthOrderedPorts(scene.entities));
    if (candidate.collapsedRoutes.size) return baseline;
    const budget = plan => routeBudgetMetrics({ routedRelations: routable.map(plan.pathFor) });
    const before = budget(baseline);
    const after = budget(candidate);
    if (after.maxBends > before.maxBends || after.routesOverSuggestedBends > before.routesOverSuggestedBends
        || after.maxStretch > before.maxStretch || after.routesOverSuggestedStretch > before.routesOverSuggestedStretch
        || !relationshipGeometryStaysClear(candidate, routable, scene)
        || !withDiagnosticRecordingSuppressed(() => validateEr(candidate, scene, { probe: true }))
        || !measureLegend(erLegendEntries, { ...relationshipLegendLayout(candidate, scene), unfit: 'hide' })) return baseline;
    return candidate;
  }

  function buildRelationshipPlan(scene) {
    const plan = selectRelationshipPlan(scene);
    if (plan.collapsedRoutes.size) return plan;
    return shortenCrossingApproach(selectDepthOrder(plan, scene), scene);
  }

  const relationshipPlan = buildRelationshipPlan(scene);
  const { pathFor, trunkAssignments, trunkRunsFor, resolvedLabelPoints, erLabelPoint } = relationshipPlan;
  let baselineGeometry;
  function sceneProbe(includeExactResult) {
    return referenceProbe(er, 'relationships', (diagram, options) => {
      const candidate = compileErd(diagram, options);
      if (candidate.repairSceneFits(baselineGeometry ??= relationshipRepairGeometry(relationshipPlan))) return candidate;
    }, { template, sourceEvidence, qualityProfile, hasVisibleLegend: erLegendEntries.length > 0, includeExactResult });
  }

  function repairSceneFits(previousGeometry) {
    const glyphBoxes = relationships.filter(renderableRelationship).flatMap(relationship => {
      const { points } = relationshipPlan.pathFor(relationship);
      return points.length < 2 ? [] : [
        cardinalityGlyphBox(points[0], relationshipPlan.connectionEndpointSide(relationship, 'source')),
        cardinalityGlyphBox(points.at(-1), relationshipPlan.connectionEndpointSide(relationship, 'target')),
      ];
    });
    return !collectLabelCanvasOverflow({ labels: glyphBoxes, viewBox: scene.viewBox, tolerance: 0 }).length
      && validateEr(relationshipPlan, scene, { probe: true, rejectCrossings: showcaseQuality })
      && sceneGeometryConflicts(relationshipPlan, scene, showcaseQuality).next().done
      && pinnedLabelsStayClear(previousGeometry, relationshipRepairGeometry(relationshipPlan));
  }

  return {
    validate: () => validateEr(relationshipPlan, scene),
    repairSceneFits, buildLayoutReport, renderSvg,
  };
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = process.argv.includes('--layout-json');
  const cliArgs = process.argv.filter((arg) => arg !== '--layout-json');
  const { diagram, template, outPath, sourceEvidence } = loadDiagram({
    rendererDir: __dirname,
    diagramType: 'erd',
    defaultExample: 'orders.erd.json',
    argv: cliArgs,
  });

  const { validate, buildLayoutReport, renderSvg } = compileErd(diagram, { template, sourceEvidence });
  validate();
  if (layoutJsonMode) {
    // No process.exit() here: let the write drain first, since exit would
    // discard the part of the report still buffered for a pipe.
    process.stdout.write(`${JSON.stringify(buildLayoutReport(), null, 2)}\n`);
  } else {
    writeDiagram({
      outPath,
      template,
      diagramType: 'erd',
      meta: diagram.meta,
      svg: renderSvg(),
      cards: diagram.cards,
      sourceEvidence,
      layoutReport: buildLayoutReport,
    });
  }
}
