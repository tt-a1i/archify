import { automaticCrossovers } from '../shared/automatic-crossovers.mjs';
import { needsGridPlacement, offerGridRepair } from './grid-placement.mjs';
import { duplicateDeclarationDiagnostics, throwDiagnosticProblems, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addReferenceBundles, addVerifiedSceneRepair, applyRepairChanges, oneEditAway, referenceProbe } from '../shared/reference-repair.mjs';
import { svgPathIsOrthogonal } from '../shared/svg-path-analysis.mjs';
import {
  meetsDesktopReadabilityFloor,
  MIN_PROJECTED_NODE_TEXT_PX,
  predictedFixedWidthOverflow,
  projectedNodeTextPx,
} from '../shared/desktop-readability.mjs';
import { legendFootprint, measureLegend } from '../shared/legend.mjs';

import { paintedRouteStrokeWidth } from '../shared/route-proposal-clearance.mjs';
import { bandedLayout, validateErGridPlacement } from './grid.mjs';
import { asArray, cleanAmbiguousCorridorProblems, cleanCrossingProblems, cleanEndpointSideProblems, cleanFlowProblems, cleanLabelRouteClearanceProblems, cleanRouteRhythmProblems, collectLabelCanvasOverflow, isFinitePoint, measureLabelObstacleFix, rectsOverlap, relationshipSubject, suggestComponentSeparation } from '../shared/geometry.mjs';
import { hasAuthoredLabelPlacement } from '../architecture/routing.mjs';
import { drawnPathRectClearance, hasNewPinnedLabelCompetitor, pinnedLabelFitsNewRoute } from '../shared/route-crossings.mjs';
import { fallbackLabelRouteDistance } from '../shared/automatic-labels.mjs';

export function createErdValidation({ er, template, sourceEvidence, discoverFixes, layoutState, routingState, svgState, getRelationshipPlan, compileErd }) {
  const crossovers = automaticCrossovers(needsGridPlacement(er, er.entities));
  const { grid, qualityProfile, showcaseQuality, readerMinimumTextPx, ENTITY_OVERLAP_PADDING, layout, keyColumnWidth, metrics, autoGridGeometry, rowTextWidth, rowInsets, measuredEntities, labelColumnGaps, bands, placeEntities, entities, relationships, DOMAIN_PAD_X, DOMAIN_PAD_TOP, DOMAIN_PAD_BOTTOM, DOMAIN_CAPTION_GAP, domainGroups, unlabelableDomains, domainBandBox, domainBandCaption, rectContains, MARKER_HEIGHT, relationshipEnds, LEGEND_BASELINE_GAP, erLegendEntries, layoutScene, scene, viewBox, entityHeader, minimumErSourceTextPx, renderableRelationship } = layoutState;

  const { relationshipLabelBox, ERD_PORT_SPACING, PORT_INSET, GLYPH_HALF_HEIGHT, relationshipStrokeWidth, isHorizontalSide, relationshipAutoRouted, bundledRelationshipD, cardinalityGlyphBox, relationshipInk, relationshipGeometryConflicts, buildRelationshipPlan } = routingState;

  const { erLegendObstacles, relationshipLegendLayout } = svgState;

  // The header carries one string: the table title. A domain that earns a band is
  // named by the band, and a tagged table the renderer cannot band is refused
  // outright, so nothing depends on the header to carry a name.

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

  function pinnedLabelsStayClear(before, after, movedLabelIndex) {
    for (const index of before.labels.keys()) {
      if (!after.labels.has(index)) return false;
    }
    for (const [index, label] of after.labels) {
      const previous = before.labels.get(index);
      const limit = fallbackLabelRouteDistance(label.rect);
      if (index !== movedLabelIndex) {
        if (previous) {
          const allowedDistance = previous.distance <= limit
            ? Math.min(limit, Math.max(previous.distance + 2, 14))
            : previous.distance + 0.0001;
          if (label.distance > allowedDistance) return false;
        } else if (!pinnedLabelFitsNewRoute(index, { ...label, paths: after.paths }, after.halfStrokes.get(index), limit)) {
          return false;
        }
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
    rankCrossings = false, rejectCrossings = probe, resizedEntityId, geometryConflicts, movedLabelIndex,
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
      !renderableRelationship(relationship) || relationship.from === relationship.to || collapsedRoutes.has(relationship) ? null : relationship));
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
      if (!renderableRelationship(relationship)) continue;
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
      crossingResolved: rankCrossings ? () => true : probe ? undefined : crossovers.resolve,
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
    let remainingLabelProbes = canProbe ? 4 : 0;
    for (const rect of labelRects) {
      let verifyLabel;
      for (const entity of entities.values()) {
        if (!rectsOverlap(rect, entity, -2)) continue;
        const supportedFixes = [];
        const measured = remainingLabelProbes
          ? measureLabelObstacleFix(rect, rect.lx, rect.ly, entity, 'entity', viewBox, labelObstacles, {
            strictObstacles: true,
            repairFits(edit) {
              if (!remainingLabelProbes) return false;
              remainingLabelProbes -= 1;
              verifyLabel ??= sceneProbe(false, rect.relationIndex);
              const changes = Object.entries(edit).map(([field, value]) => ({
                op: Object.hasOwn(rect.relation, field) ? 'replace' : 'add',
                path: `/relationships/${rect.relationIndex}/${field}`, value,
              }));
              if (!verifyLabel(changes, applyRepairChanges)) return false;
              supportedFixes.push(changes.map(({ path, value }) => `set ${path} to ${JSON.stringify(value)}`).join(' and '));
              return true;
            },
          }) : null;
        const hint = measured ? `\n${measured.message}` : '';
        const message = `Label "${rect.label}" overlaps entity "${entity.id}" — adjust labelDx/labelDy/labelSegment or set labelAt.${hint}`;
        addGeometryProblems([message], [rect.relationIndex, rectGeometry(rect), rectGeometry(entity)]);
        if (!probe) overlapDetails.push({
          code: 'layout/constraint', severity: 'error', message,
          subject: relationshipSubject('erd', 'relationships', rect.relationIndex, rect.relation),
          supportedFixes,
        });
      }
    }
    // Standard still needs a clear slot for the edited label, without imposing
    // showcase clearance on every other label in the diagram.
    addGeometryProblems(cleanLabelRouteClearanceProblems({
      relations: routableRelationships,
      labels: movedLabelIndex !== undefined && !showcaseQuality
        ? labelRects.filter(rect => rect.relationIndex === movedLabelIndex) : labelRects,
      showcaseOnly: movedLabelIndex === undefined,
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
          if (offerFixes && finiteEntityGeometry) {
            offerGridRepair(er, 'entities', errors, changes => sceneProbe(false)(changes, applyRepairChanges));
          }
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
              const clearTop = Math.max(contentBottom + 8, ...erLegendObstacles(getRelationshipPlan()).map(obstacle =>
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

  let baselineGeometry;
  function sceneProbe(includeExactResult, movedLabelIndex) {
    return referenceProbe(er, 'relationships', (diagram, options) => {
      const candidate = compileErd(diagram, options);
      baselineGeometry ??= relationshipRepairGeometry(getRelationshipPlan());
      if (candidate.repairSceneFits(baselineGeometry, movedLabelIndex)) return candidate;
    }, { template, sourceEvidence, qualityProfile, hasVisibleLegend: erLegendEntries.length > 0, includeExactResult });
  }

  function repairSceneFits(previousGeometry, movedLabelIndex) {
    const glyphBoxes = relationships.filter(renderableRelationship).flatMap(relationship => {
      const { points } = getRelationshipPlan().pathFor(relationship);
      return points.length < 2 ? [] : [
        cardinalityGlyphBox(points[0], getRelationshipPlan().connectionEndpointSide(relationship, 'source')),
        cardinalityGlyphBox(points.at(-1), getRelationshipPlan().connectionEndpointSide(relationship, 'target')),
      ];
    });
    return !collectLabelCanvasOverflow({ labels: glyphBoxes, viewBox: scene.viewBox, tolerance: 0 }).length
      && validateEr(getRelationshipPlan(), scene, { probe: true, rejectCrossings: showcaseQuality, movedLabelIndex })
      && sceneGeometryConflicts(getRelationshipPlan(), scene, showcaseQuality).next().done
      // A deliberate label move may take it farther from its own route.
      && pinnedLabelsStayClear(previousGeometry, relationshipRepairGeometry(getRelationshipPlan()), movedLabelIndex);
  }
  return { crossovers, renderableRelationship, rebuildScene, bandGridRepair, captionGapX, referenceCandidates, relationshipRepairGeometry, pinnedLabelsStayClear, entityResizeResult, rectGeometry, canvasOverflow, sceneGeometryConflicts, relationshipPathIsOrthogonal, crowdedMarkerPorts, withinSceneRepairBudget, validateEr, sceneProbe, repairSceneFits };
}
