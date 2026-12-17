import { stackedRoutes } from '../shared/stacked-routes.mjs';
import { identifierLines } from '../shared/wrapped-lines.mjs';
import { rendererEnv } from '../shared/renderer-context.mjs';
import { esc, textUnits } from '../shared/utils.mjs';

import { meetsDesktopReadabilityFloor } from '../shared/desktop-readability.mjs';
import { legendFootprint, measureLegend, resolveLegend } from '../shared/legend.mjs';
import { nodeTextFit, fittedNodeFontSize } from '../shared/text-fit.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeLabelExtraWidth, changeLegendEntries, changeNodeAttrs, changeReviewFor, changeStrokeVar, isChangeMarked } from '../shared/change-marks.mjs';

import {
  DEFAULT_ER_GRID, ERD_PORT_SPACING, GLYPH_HALF_HEIGHT, MARKER_GLYPH_WIDTH, PORT_INSET,
  bandedLayout, entityHeight, erGridLayout, resolveEntityPos, resolvedEntityWidth,
} from './grid.mjs';
import { flowDomainTops } from './domain-placement.mjs';
import { needsGridPlacement, placementCandidates } from './grid-placement.mjs';
import { asArray } from '../shared/geometry.mjs';

export function createErdLayout({ er, template, sourceEvidence, discoverFixes, cells, fan, flow, foldLabels, transpose, stacked }) {
  function renderableRelationship(relationship) {
    // A geometry pin can disable automatic placement, including in a repair
    // probe. Keep unplaced tables for validation, but never route through NaN.
    const from = entities.get(relationship.from);
    const to = entities.get(relationship.to);
    return Number.isFinite(from?.x) && Number.isFinite(from.y)
      && Number.isFinite(to?.x) && Number.isFinite(to.y);
  }

  function attributeTypeText(attribute) {
    if (!attribute.type) return '';
    return attribute.previousType ? `${attribute.previousType} \u2192 ${attribute.type}` : attribute.type;
  }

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

  const inputEntities = asArray(er.entities);
  const automatic = !cells && needsGridPlacement(er, inputEntities);
  const baseGrid = erGridLayout(er) ?? (automatic || cells ? DEFAULT_ER_GRID : null);
  // A direct link between adjacent peers needs room for two glyphs.
  const grid = fan?.extra && er.layout?.gapY === undefined
    ? { ...baseGrid, gapY: Math.max(baseGrid.gapY, 2 * MARKER_GLYPH_WIDTH + 8) } : baseGrid;
  const qualityProfile = rendererEnv().ARCHIFY_QUALITY_PROFILE || er.meta?.quality_profile;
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
  const domainCaptionWidth = tag => Math.ceil(textUnits(tag) * (DOMAIN_CAPTION_FONT * nodeTextFit.widthFactor + 0.8) + 14);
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

  let grewHeader = false;
  const measuredEntities = inputEntities.map((entity, index) => {
    const attributes = asArray(entity.attributes);
    const baseWidth = resolvedEntityWidth(entity, grid);
    let width = baseWidth;
    if (autoGridGeometry && er.layout?.entityW === undefined && entity.width === undefined) {
      const widestRow = attributes.reduce((max, attribute) => Math.max(max, rowTextWidth(attribute)), 0);
      width = Math.max(baseWidth, Math.ceil(widestRow + rowInsets(entity)));
      // Apply the same rail and padding as entityHeader before the
      // grid, domains and relationship ports are measured.
      if (rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1') {
        const header = entityHeader({ ...entity, width });
        if (header.problem) {
          width = Math.max(width, header.requiredEntityWidth);
          grewHeader = true;
        }
      }
      if (entity === fan?.hub) {
        width = Math.max(width, 2 * PORT_INSET + (fan.portCount - 1) * (2 * GLYPH_HALF_HEIGHT + 1));
        if (fan.besideCaption) {
          const inset = domainCaptionWidth(entity.tag) + GLYPH_HALF_HEIGHT;
          width = Math.max(width, 2 * inset + (fan.besideCaption - 1) * ERD_PORT_SPACING);
        }
      }
    }
    return {
      ...entity,
      ...cells?.[index],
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
  const captionLines = (label, fold = foldLabels) => fold ? identifierLines(label, stacked ? 16 : 28) : [label];
  const relationshipLabelWidth = (label, relationship = null) => Math.max(30, Math.max(0, ...captionLines(label).map(textUnits)) * RELATIONSHIP_LABEL_FONT * RELATIONSHIP_LABEL_ADVANCE + 10) + changeEdgeLabelExtraWidth(relationship);

  // A label between two neighbouring columns is drawn in the gap between them:
  // on the straight line of a same-row relationship, or across the channel of a
  // bent one. The fixed gap was narrower than an ordinary two-word label plus the
  // cardinality glyph at each table edge, so most first drafts failed with a
  // label drawn over a table. When the grid owns every coordinate (no pinned
  // position, route, channel, or label point refers to absolute geometry), each
  // such gap widens just enough for its widest label to clear both glyphs.
  const LABEL_GLYPH_CLEARANCE = MARKER_GLYPH_WIDTH + 4;
  const labelGap = edge => edge.label
    ? Math.ceil(relationshipLabelWidth(edge.label, edge) + LABEL_GLYPH_CLEARANCE * 2) : 0;
  if (automatic) {
    const placements = placementCandidates(measuredEntities, asArray(er.relationships), grid,
      RELATIONSHIP_LABEL_FONT, RELATIONSHIP_LABEL_FONT, labelGap);
    return { placements, captionLines };
  }
  function labelColumnGaps() {
    if (!autoGridGeometry) return null;
    const rawRelationships = asArray(er.relationships);
    if (fan) {
      // The innermost lanes carry the farthest peers. Leave room for a
      // label between either table and the nearest lane on its side.
      const reach = Math.max(2 * MARKER_GLYPH_WIDTH + 2, ...rawRelationships.map(labelGap));
      let gap = 2 * reach + (fan.portCount - 1) * ERD_PORT_SPACING;
      if (fan.partner) {
        const direct = rawRelationships.find(edge => edge !== fan.extra
          && (edge.from === fan.partner.id || edge.to === fan.partner.id));
        const hub = measuredEntities.find(table => table.id === fan.hub.id);
        gap = Math.max(gap, hub.width + 2 * labelGap(direct));
      }
      return new Map([[0, gap]]);
    }
    const byId = new Map(measuredEntities.map((entity) => [entity.id, entity]));
    const gaps = new Map();
    const tracks = new Map();
    for (const relationship of rawRelationships) {
      if (!relationship.label) continue;
      const from = byId.get(relationship.from);
      const to = byId.get(relationship.to);
      if (![from?.col, to?.col].every(Number.isInteger) || Math.abs(from.col - to.col) !== 1) continue;
      const gap = Math.min(from.col, to.col);
      // Offset rows need independent tracks for bent, labelled links.
      if (flow && from.row !== to.row) tracks.set(gap, (tracks.get(gap) ?? 0) + 1);
      const demand = labelGap(relationship);
      gaps.set(gap, Math.max(gaps.get(gap) || 0, demand));
    }
    for (const [gap, count] of tracks) gaps.set(gap, gaps.get(gap) + (count - 1) * ERD_PORT_SPACING);
    return gaps.size ? gaps : null;
  }

  const bands = grid ? bandedLayout(measuredEntities, grid, { columnGaps: labelColumnGaps() }) : null;

  function placeEntities(tables, bands) {
    const tops = flow && flowDomainTops(tables, grid);
    return new Map(tables.map((entity) => {
      // An automatic spanning row has one cell covering both columns.
      // Reuse the midpoint calculation without authoring a half-column.
      const centered = (flow && entity.span === 2) || fan && (fan.spans.has(entity.row) || fan.hub.id === entity.id);
      const placement = centered ? { ...entity, col: 0.5 } : entity;
      const [x, baseline] = resolveEntityPos(placement, grid, bands);
      const y = flow ? tops.get(entity.id) : baseline;
      return [entity.id, { ...entity, x, y, cx: x + entity.width / 2, cy: y + entity.height / 2 }];
    }));
  }

  const entities = placeEntities(measuredEntities, bands);
  const relationships = asArray(er.relationships);

  const stack = stacked && stackedRoutes([...entities.values()],
    [...entities.values()].sort((a, b) => a.row - b.row).map(t => t.id), relationships,
    e => ({ width: relationshipLabelWidth(e.label, e) + 24,
      height: Math.max(16, captionLines(e.label).length * 16) }));
  if (stack) {
    for (const { label, points } of stack.paths.values()) {
      label.lx += Math.sign(points[1][0] - points[0][0]) * 12;
    }
  }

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
    if (flow) {
      for (const entity of members) {
        if (entity.span !== 2) continue;
        if (cells.has(`${entity.row}:1`)) return false;
        cols.push(1);
        cells.add(`${entity.row}:1`);
      }
    }
    const box = (Math.max(...cols) - Math.min(...cols) + 1) * (Math.max(...rows) - Math.min(...rows) + 1);
    const spans = fan && Math.min(...cols) !== Math.max(...cols)
      ? members.filter(member => fan.spans.has(member.row)).length : 0;
    return cells.size + spans === box;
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
      width: domainCaptionWidth(tag),
      height: 15,
    };
  }

  function rectContains(outer, inner) {
    const epsilon = 1e-9;
    return outer.x <= inner.x + epsilon
      && outer.y <= inner.y + epsilon
      && outer.x + outer.width + epsilon >= inner.x + inner.width
      && outer.y + outer.height + epsilon >= inner.y + inner.height;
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
    const maxX = Math.max(stack?.contentRight ?? 0, ...tables.map((entity) => entity.x + entity.width));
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
  return { stack, captionLines, degradationRung: stack || transpose ? 3 : foldLabels || grewHeader ? 1 : 0, grid, qualityProfile, showcaseQuality, readerMinimumTextPx, ENTITY_OVERLAP_PADDING, layout, KEY_ACCENT, KEY_BADGE_W, KEY_BADGE_GAP, KEY_BADGE_INSET, DOMAIN_CAPTION_FONT, ROW_CHANGE_BADGE_FONT, KEY_ROLE_GAP, keyRoles, keyGlyphWidth, keyColumnWidth, renderKeyBadge, renderKeyGlyphs, metrics, gridOwnsGeometry, autoGridGeometry, rowTextWidth, entityDiffGutter, rowInsets, measuredEntities, RELATIONSHIP_LABEL_FONT, RELATIONSHIP_LABEL_ADVANCE, relationshipLabelWidth, LABEL_GLYPH_CLEARANCE, labelColumnGaps, bands, placeEntities, entities, relationships, renderableRelationship, DOMAIN_PAD_X, DOMAIN_PAD_TOP, DOMAIN_PAD_BOTTOM, DOMAIN_CAPTION_GAP, gridRunIsContiguous, placedByGrid, domainGroups, unlabelableDomains, domainBandBox, domainBandCaption, domainCaptionRect, rectContains, DOMAIN_HUES, domainHue, hueClassOf, renderDomainBands, entitySteps, cardinalityOf, optionalOf, markerStyleOf, cardinalityMarkerId, MARKER_GLYPH_WIDTH, MARKER_TOE_X, MARKER_APEX_X, MARKER_CIRCLE_X, MARKER_HEIGHT, MARKER_STROKE_WIDTH, cardinalityGlyphParts, cardinalityMarkerMarkup, renderCardinalityDefs, LEGEND_CATALOG, KEY_KINDS, relationshipEnds, presentKinds, LEGEND_BASELINE_GAP, LEGEND_FONT_SIZE, LEGEND_KEY_SWATCH, LEGEND_END_SWATCH, LEGEND_GROUP_LEAD, entitiesWithChangedColumns, changeReview, entityChangeAttrs, erLegendEntries, legendLayout, sizeAutoCanvas, autoViewBox, layoutScene, scene, viewBox, attributeTypeText, entityHeader, attributeNameX, attributeNameFont, minimumErSourceTextPx };
}
