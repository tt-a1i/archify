import { lineSpans } from '../shared/wrapped-lines.mjs';
import { rendererEnv } from '../shared/renderer-context.mjs';
import { esc, renderDefinitions, renderSemanticSigil } from '../shared/utils.mjs';
import { animateAttr, focusEdgeAttrs, focusNodeAttrs, focusNodeTitle, svgAccessibleText, svgRootAttrs } from '../shared/svg-semantics.mjs';
import { withDiagnosticRecordingSuppressed, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addFixedLegendRepair, applyRepairChanges } from '../shared/reference-repair.mjs';

import { meetsDesktopReadabilityFloor, predictedFixedWidthOverflow } from '../shared/desktop-readability.mjs';
import { measureLegend, relationshipLegendObstacles, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';

import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { changeEdgeAttrs, changeItemAttrs, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';

import { arrowClassMap, collectLabelCanvasOverflow, routePointsValue, variantAccent } from '../shared/geometry.mjs';
import { JUNCTION_DOT_RADIUS, JUNCTION_HALO_WIDTH, edgeLabelPillAttrs, renderConnectorJunctions } from '../shared/connector-style.mjs';

export function createErdSvg({ er, discoverFixes, layoutState, getRouting, getValidation, getRelationshipPlan }) {
  const { grid, readerMinimumTextPx, layout, KEY_ACCENT, ROW_CHANGE_BADGE_FONT, keyRoles, renderKeyGlyphs, metrics, gridOwnsGeometry, entityDiffGutter, RELATIONSHIP_LABEL_FONT, bands, entities, relationships, domainGroups, domainBandBox, rectContains, DOMAIN_HUES, hueClassOf, renderDomainBands, entitySteps, markerStyleOf, cardinalityMarkerId, MARKER_TOE_X, MARKER_CIRCLE_X, MARKER_CIRCLE_RADIUS, MARKER_STROKE_WIDTH, cardinalityGlyphParts, renderCardinalityDefs, KEY_KINDS, relationshipEnds, LEGEND_KEY_SWATCH, LEGEND_END_SWATCH, changeReview, entityChangeAttrs, erLegendEntries, legendLayout, autoViewBox, scene, viewBox, attributeTypeText, entityHeader, attributeNameX, attributeNameFont, minimumErSourceTextPx } = layoutState;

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
    const routed = getRelationshipPlan().pathFor(relationship);
    const d = getRouting().bundledRelationshipD(routed, getRelationshipPlan().trunkRunsFor(relationship));
    const strokeWidth = getRouting().relationshipStrokeWidth(relationship);
    return `        <path ${focusEdgeAttrs(relationship.from, relationship.to, relationship.label, index, relationship.id)}${changeEdgeAttrs(changeReview, relationship)} data-er-ends="${relationshipEnds(relationship).join(' ')}" data-composition-points="${routePointsValue(routed.points)}" d="${d}" class="${cls}"${animateAttr(er.meta, 'edge', index)} stroke-width="${strokeWidth}" marker-start="url(#${cardinalityMarkerId(relationship, 'from')})" marker-end="url(#${cardinalityMarkerId(relationship, 'to')})"/>`;
  }

  // The bundled trunk is drawn as its own bus path, so its branches meet it at
  // trunk-run endpoints rather than at two coincident route endpoints. Put the
  // shared haloed dot at each of those bus joints. The trunk is not redrawn by
  // the Sketch surface, so keep the dot anchored to that geometry there.
  function renderJunctions() {
    const plan = getRelationshipPlan();
    const indexes = new Map(relationships.map((relationship, index) => [relationship, index]));
    const junctions = new Map();
    // An optionality ring is drawn on the relationship line just outside its
    // port. A junction dot on a short trunk branch can land on that ring, so
    // suppress only the dot whose halo would cover the ring. The ring and all
    // routes stay untouched.
    const ringOffset = MARKER_TOE_X - MARKER_CIRCLE_X;
    const junctionClearance = JUNCTION_DOT_RADIUS + JUNCTION_HALO_WIDTH
      + MARKER_CIRCLE_RADIUS + MARKER_STROKE_WIDTH / 2;
    const direction = ([ax, ay], [bx, by]) => {
      const dx = bx - ax;
      const dy = by - ay;
      const length = Math.hypot(dx, dy);
      return length ? [dx / length, dy / length] : [0, 0];
    };
    const optionalRings = [];
    for (const relationship of relationships) {
      if (!getValidation().renderableRelationship(relationship)) continue;
      const { points } = plan.pathFor(relationship);
      if (points.length < 2) continue;
      if (relationship.fromOptional) {
        const [dx, dy] = direction(points[0], points[1]);
        if (dx || dy) optionalRings.push([points[0][0] + dx * ringOffset, points[0][1] + dy * ringOffset]);
      }
      if (relationship.toOptional) {
        const [dx, dy] = direction(points.at(-1), points.at(-2));
        if (dx || dy) optionalRings.push([points.at(-1)[0] + dx * ringOffset, points.at(-1)[1] + dy * ringOffset]);
      }
    }
    const add = (relationship, point, end) => {
      if (!getValidation().renderableRelationship(relationship)) return;
      const group = plan.trunkAssignments.get(relationship);
      if (!group) return;
      if (optionalRings.some(([x, y]) => Math.hypot(point[0] - x, point[1] - y) <= junctionClearance)) return;
      const keys = new Set();
      for (const member of group.members) {
        const index = indexes.get(member);
        if (index !== undefined) keys.add(String(index));
      }
      if (!keys.size) return;
      const key = point.map((value) => Math.round(value * 100) / 100).join(',');
      const tone = markerStyleOf(relationship);
      const existing = junctions.get(key);
      if (existing) {
        for (const memberKey of keys) existing.keys.add(memberKey);
        existing.tones.add(tone);
        return;
      }
      junctions.set(key, {
        point, vertex: point, back: [0, 0], limit: 0,
        keys, tones: new Set([tone]), end, attrs: 'data-er-junction=""',
      });
    };
    for (const relationship of relationships) {
      if (!getValidation().renderableRelationship(relationship)) continue;
      const { points } = plan.pathFor(relationship);
      for (const run of plan.trunkRunsFor(relationship)) {
        add(relationship, points[run.startIndex], 'start');
        add(relationship, points[run.endIndex], 'end');
      }
    }
    return renderConnectorJunctions([...junctions.values()].map(({ tones, ...junction }) => ({
      ...junction,
      tone: tones.size === 1 ? [...tones][0] : 'default',
    })));
  }

  function renderRelationshipLabel(relationship, index) {
    if (!relationship.label) return '';
    const [lx, ly] = getRelationshipPlan().erLabelPoint(relationship);
    const box = getRouting().relationshipLabelBox(relationship, [lx, ly]);
    const pill = edgeLabelPillAttrs(box.height, relationship.variant);
    return `        <g data-detail="context" ${focusEdgeAttrs(relationship.from, relationship.to, relationship.label, index, relationship.id)}${changeEdgeAttrs(changeReview, relationship)} data-er-ends="${relationshipEnds(relationship).join(' ')}">
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${pill.rx}" class="${pill.className}"/>
          <text x="${lx}" y="${box.y + 10}" class="${variantAccent(relationship.variant)}" font-size="${RELATIONSHIP_LABEL_FONT}" text-anchor="middle">${lineSpans(layoutState.captionLines(relationship.label), lx, 16, renderChangeEdgePrefix(relationship))}</text>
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
      pointsFor: (relationship) => (getValidation().renderableRelationship(relationship) ? pathFor(relationship).points : []),
      labelRectFor: (relationship) => (
        relationship.label && getValidation().renderableRelationship(relationship) && !collapsedRoutes.has(relationship)
          ? getRouting().relationshipLabelBox(relationship, erLabelPoint(relationship))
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
      const autoPlan = getRouting().buildRelationshipPlan(autoScene);
      if (autoPlan.collapsedRoutes.size) return false;
      const labelAndGlyphBoxes = [];
      for (const relationship of relationships.filter(getValidation().renderableRelationship)) {
        const { points } = autoPlan.pathFor(relationship);
        if (!getValidation().relationshipPathIsOrthogonal(autoPlan, relationship)) return false;
        const trunkWidth = autoPlan.trunkRunsFor(relationship).length ? getRouting().DEFAULT_RELATIONSHIP_STROKE_WIDTH : 0;
        const halfStroke = Math.max(getRouting().relationshipStrokeWidth(relationship), trunkWidth) / 2;
        if (!points.every(point => point.every((value, axis) => (
          value >= halfStroke && value <= autoCanvas[axis] - halfStroke
        )))) return false;
        labelAndGlyphBoxes.push(
          getRouting().cardinalityGlyphBox(points[0], autoPlan.connectionEndpointSide(relationship, 'source')),
          getRouting().cardinalityGlyphBox(points.at(-1), autoPlan.connectionEndpointSide(relationship, 'target')),
        );
        if (relationship.label) labelAndGlyphBoxes.push(getRouting().relationshipLabelBox(relationship, autoPlan.erLabelPoint(relationship)));
      }
      if (collectLabelCanvasOverflow({ labels: labelAndGlyphBoxes, viewBox: autoCanvas, tolerance: 0 }).length
        || !withDiagnosticRecordingSuppressed(() => getValidation().validateEr(autoPlan, autoScene, { probe: true }))
        || predictedFixedWidthOverflow({
          viewBoxWidth: autoCanvas[0], viewBoxHeight: autoCanvas[1], readerFit: 'intrinsic-height', diagramType: 'erd',
        })) return false;
      return Boolean(measureLegend(erLegendEntries, {
        ...legendLayout(...autoCanvas, { obstacles: erLegendObstacles(autoPlan), contentBottom, unfit: 'hide' }),
        fixedViewBox: undefined,
      })) && ((rendererEnv().ARCHIFY_QUALITY_PROFILE || er.meta?.quality_profile) !== 'showcase'
        || meetsDesktopReadabilityFloor(autoCanvas, minimumErSourceTextPx(autoScene), readerMinimumTextPx));
    });
    return legendLayout(...viewBox, { obstacles: relationshipObstacles, contentBottom, canRemoveViewBox });
  }

  function renderLegend() {
    return renderResolvedLegend({
      entries: erLegendEntries,
      locale: er.meta.locale,
      layout: {
        ...relationshipLegendLayout(getRelationshipPlan(), scene),
        fixedMinimumTextPx: er.meta?.viewBox ? minimumErSourceTextPx(scene) : undefined,
        onFixedLegendFailure(diagnostic, measured) {
          if (!discoverFixes || !getValidation().withinSceneRepairBudget(scene)) return;
          const verify = getValidation().sceneProbe(false);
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
    const junctions = renderJunctions();
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(er.meta)} data-erd-ui="cards"${layoutState.degradationRung ? ` data-degradation-rung="${layoutState.degradationRung}"` : ''}${readerFit}${readerMinimumText}>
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
${getRouting().bundledTrunkPaths()}

        <!-- Relationship paths (before entities for correct z-order) -->
${relationships.map((relationship, index) => (getValidation().renderableRelationship(relationship) ? renderRelationshipPath(relationship, index) : '')).filter(Boolean).join('\n')}

${junctions ? `        <!-- Connector junctions at bundled-trunk branch joints -->
${junctions}
` : ''}

        <!-- Entities -->
${[...entities.values()].map(renderEntity).join('\n\n')}

        <!-- Relationship labels -->
${relationships.map((relationship, index) => (getValidation().renderableRelationship(relationship) ? renderRelationshipLabel(relationship, index) : '')).filter(Boolean).join('\n')}

        <!-- Legend -->
${renderLegend()}
      </svg>`;
  }
  return { renderEntityColumnRows, renderEntity, renderRelationshipPath, renderRelationshipLabel, legendSwatch, KEY_RING, LEGEND_HOVER_RULES, erLegendObstacles, relationshipLegendLayout, renderLegend, renderSvg };
}
