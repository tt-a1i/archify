import { hasAmbiguousRuns, nestBranchLanes } from './branch-lanes.mjs';
import { ERD_PORT_SPACING, PORT_INSET, GLYPH_HALF_HEIGHT } from './grid.mjs';
import { meetsDesktopReadabilityFloor } from '../shared/desktop-readability.mjs';
import { closeParallelRuns } from '../architecture/routing-geometry.mjs';
import { withDiagnosticRecordingSuppressed } from '../shared/diagnostics.mjs';

import { legendFootprint, measureLegend } from '../shared/legend.mjs';

import { automaticPortSpread, arrowClassMap, chosenSide, labelPoint, legacyDefaultFromSide, legacyDefaultToSide, properSegmentIntersection, rectsOverlap, roundedPath, roundedPathSegments, routeBudgetMetrics, routePointsValue, segmentIntersectsRect, segmentRectClearance } from '../shared/geometry.mjs';
import { createRouter } from '../architecture/routing.mjs';
import { canReplanGridRoutes, depthOrderedPorts, resolveGridCrossings } from '../architecture/grid-crossings.mjs';
import { drawnPathRectClearance, prepareCrossingPath, visibleCrossings } from '../shared/route-crossings.mjs';
import { placeAutomaticLabels } from '../shared/automatic-labels.mjs';

export function createErdRouting({ er, layoutState, automaticCells, getValidation, getSvg, getRelationshipPlan }) {
  const { grid, layout, autoGridGeometry, relationshipLabelWidth, entities, relationships, markerStyleOf, MARKER_GLYPH_WIDTH, MARKER_HEIGHT, MARKER_STROKE_WIDTH, erLegendEntries, scene, viewBox } = layoutState;

  const LANE_STEP = 12;

  function relationshipLabelBox(relationship, [lx, ly]) {
    const width = relationshipLabelWidth(relationship.label, relationship);
    const extra = Math.max(0, layoutState.captionLines(relationship.label).length - 1) * 16;
    return { x: lx - width / 2, y: ly - 10 - extra / 2, width, height: 14 + extra };
  }

  // The shared router defaults to dominant-axis inference. ERDs use horizontal
  // faces for tables in different columns so their fan-in shares one face.
  function legacySide(relationship, endpoint, entities) {
    const from = entities.get(relationship.from);
    const to = entities.get(relationship.to);
    if (!from || !to) return undefined;
    return endpoint === 'source' ? legacyDefaultFromSide(from, to) : legacyDefaultToSide(from, to);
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
    for (const relationship of relationships.filter(getValidation().renderableRelationship)) {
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

  function planRelationships(scene, { routes: outerRoutes = new Map(), reservedPorts = [], reservedSides, spread = automaticCells, fan = false } = {}, portOrderFor = null) {
    const { entities } = scene;
    const { ports, pathFor, inferredSides, connectionEndpointSide } = createRouter(entities, relationships.filter(getValidation().renderableRelationship), {
      sideFor: (relationship, endpoint) => outerRoutes.get(relationship)?.side ?? legacySide(relationship, endpoint, entities),
      reservedSides,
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
    // Tables in an automatic row share a top edge. A tall table can
    // meet its shorter neighbour on the latter's centreline, even when
    // the two centres exceed the shared router's near-alignment limit.
    if (automaticCells && !fan) for (const edge of relationships) {
      if (ports.has(edge) || !relationshipAutoRouted(edge)) continue;
      const from = entities.get(edge.from), to = entities.get(edge.to);
      if (from.y !== to.y || Math.abs(from.col - to.col) !== 1 || from.cy === to.cy) continue;
      const { fromSide, toSide } = inferredSides(edge);
      if (!isHorizontalSide(fromSide) || !isHorizontalSide(toSide) || fromSide === toSide) continue;
      const y = Math.min(from.cy, to.cy);
      ports.set(edge, { from: [sideAnchor(from, fromSide)[0], y], to: [sideAnchor(to, toSide)[0], y] });
    }
    if (fan) clearFanCaptions(scene, ports, inferredSides);
    const laneOffsets = planLaneOffsets(inferredSides, entities);
    const trunkAssignments = planTrunkAssignments(inferredSides, ports, entities, spread);
    return finishPlan(scene, { pathFor, inferredSides, connectionEndpointSide, trunkAssignments });
  }

  function finishPlan(scene, { pathFor, inferredSides, connectionEndpointSide, trunkAssignments }) {
    const trunkRunCache = new Map();
    const trunkRunsFor = relationship => {
      if (!trunkRunCache.has(relationship)) {
        trunkRunCache.set(relationship, relationshipTrunkRuns(relationship, trunkAssignments, pathFor, connectionEndpointSide));
      }
      return trunkRunCache.get(relationship);
    };
    const collapsedRoutes = new Set(relationships.filter(relationship =>
      getValidation().renderableRelationship(relationship) && pathFor(relationship).points.length < 2));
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
  // Automatic placement and the second crossing pass need room for the
  // cardinality glyph, its rounded approach and a lane per hub.
  const trunkStart = MARKER_GLYPH_WIDTH + 6;
  const SPREAD_OFFSETS = [trunkStart, trunkStart + LANE_STEP, trunkStart + 2 * LANE_STEP, MARKER_GLYPH_WIDTH, 18];
  const TRUNK_OFFSETS = automaticCells ? SPREAD_OFFSETS : [16, 22, 12, 28];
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
    return getValidation().renderableRelationship(relationship)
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

  function planTrunkAssignments(inferredSides, ports, entities, spread) {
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
      for (const offset of spread ? SPREAD_OFFSETS : TRUNK_OFFSETS) {
        const candidate = base + outward * offset;
        if (!clearsSpan(candidate)) continue;
        const near = !spread && chosenLines.find((line) => line.axis === group.axis
          && line.styleKey === group.styleKey
          && Math.abs(line.coordinate - candidate) < TRUNK_SNAP);
        // A snapped coordinate serves another group's span; it must clear this
        // one too, otherwise the next offset is tried.
        if (near && !clearsSpan(near.coordinate)) continue;
        // A differently styled trunk never shares a coordinate: the bus would
        // have to render in one group's dash language, so the next offset is
        // tried until the two lines are a lane apart.
        const clashing = chosenLines.some((line) => line.axis === group.axis
          && (spread || line.styleKey !== group.styleKey)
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
      const runs = getRelationshipPlan().trunkRunsFor(relationship);
      if (!runs.length) continue;
      const { axis, coordinate } = getRelationshipPlan().trunkAssignments.get(relationship);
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
    const routed = relationships.filter(getValidation().renderableRelationship)
      .map((relationship) => ({ relationship, points: getRelationshipPlan().pathFor(relationship).points, width: relationshipStrokeWidth(relationship) }));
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
      getValidation().renderableRelationship(relationship) && !collapsedRoutes.has(relationship));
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

  function selectRelationshipPlan(scene, portOrderFor = null) {
    const { domainCaptions, viewBox } = scene;
    const outer = outerRowRoutes(scene, portOrderFor);
    if (!outer.routes.size) return planRelationships(scene, undefined, portOrderFor);

    const candidate = planRelationships(scene, outer, portOrderFor);
    if (candidate.collapsedRoutes.size) return planRelationships(scene, undefined, portOrderFor);
    const routable = relationships.filter(relationship => getValidation().renderableRelationship(relationship) && relationship.from !== relationship.to);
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
        || !withDiagnosticRecordingSuppressed(() => getValidation().validateEr(candidate, scene, { probe: true }))
        || !measureLegend(erLegendEntries, { ...getSvg().relationshipLegendLayout(candidate, scene), unfit: 'hide' })) {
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
    const routable = relationships.filter(relationship => getValidation().renderableRelationship(relationship)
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
        if (!withDiagnosticRecordingSuppressed(() => getValidation().validateEr(candidate, scene, { probe: true }))
            || !measureLegend(erLegendEntries, { ...getSvg().relationshipLegendLayout(candidate, scene), unfit: 'hide' })) continue;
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
    const captions = domainCaptions.map((rect, index) => ({ rect, key: ['caption', index, getValidation().rectGeometry(rect)] }));
    const tables = [...entities.values()];
    const tableObstacles = tables.map(rect => ({ rect, key: ['table', getValidation().rectGeometry(rect)] }));
    const labelObstacles = labels.map(({ index, label: rect }) => ({ rect, key: ['label', index, getValidation().rectGeometry(rect)] }));
    const glyphObstacles = [...captions, ...labelObstacles];
    for (const { relationship, points, glyphs, ink, label, index } of routes) {
      const halfStroke = relationshipStrokeWidth(relationship) / 2;
      const peers = routes.filter(peer => peer.index !== index);
      const foreignTables = tableObstacles.filter(({ rect }) => rect.id !== relationship.from && rect.id !== relationship.to);
      if (label) {
        for (const { rect, key } of [...captions, ...tableObstacles, ...labelObstacles]) {
          if (rect !== label && rectsOverlap(label, rect)) yield ['label-overlap', index, getValidation().rectGeometry(label), key];
        }
      }
      for (const [pointIndex, point] of points.entries()) {
        if (!point.every((value, axis) => value >= halfStroke && value <= viewBox[axis] - halfStroke)) {
          const [x, y] = point;
          const strokeBox = { x: x - halfStroke, y: y - halfStroke, width: halfStroke * 2, height: halfStroke * 2 };
          yield ['route-outside-canvas', index, pointIndex, getValidation().canvasOverflow(strokeBox, viewBox)];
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
            yield ['glyph-overlap', index, table, getValidation().rectGeometry(rect), obstacle.key];
          }
        }
        for (const peer of peers) {
          for (const glyph of peer.glyphs) {
            if (rectsOverlap(rect, glyph.rect)) {
              yield ['glyph-pair-overlap', index, table, getValidation().rectGeometry(rect), peer.index, glyph.table, getValidation().rectGeometry(glyph.rect)];
            }
          }
          const peerHalfStroke = relationshipStrokeWidth(peer.relationship) / 2;
          if (drawnPathRectClearance(peer.ink, rect, peerHalfStroke) < peerHalfStroke) {
            yield ['route-glyph-overlap', index, table, getValidation().rectGeometry(rect), peer.index, peer.points];
          }
        }
      }
    }
  }

  function selectDepthOrder(baseline, scene) {
    if (!autoGridGeometry || relationships.some(relationship => [
      'fromSide', 'toSide', 'labelDx', 'labelDy', 'labelSegment',
    ].some(field => relationship[field] !== undefined))) return baseline;
    const routable = relationships.filter(relationship => getValidation().renderableRelationship(relationship)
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
        || !withDiagnosticRecordingSuppressed(() => getValidation().validateEr(candidate, scene, { probe: true }))
        || !measureLegend(erLegendEntries, { ...getSvg().relationshipLegendLayout(candidate, scene), unfit: 'hide' })) return baseline;
    return candidate;
  }

  // Work on the chosen layout only: fixing an early grid can otherwise
  // prevent the placement search from finding a much straighter one.
  function separateCrossedBranches(plan, scene) {
    if (relationships.length > 36 || !relationships.every(getValidation().renderableRelationship)) return plan;
    const paths = new Map();
    const faces = new Map();
    const pathFor = edge => paths.get(edge) ?? plan.pathFor(edge);
    const setPath = (edge, points) => paths.set(edge, { points, d: roundedPath(points, 8) });

    for (const relation of relationships) {
      const { points } = plan.pathFor(relation);
      if (points.length < 4) continue;
      for (const end of ['source', 'target']) {
        const side = plan.connectionEndpointSide(relation, end);
        const id = end === 'source' ? relation.from : relation.to;
        const key = id + ':' + side;
        const axis = isHorizontalSide(side) ? 0 : 1;
        const path = end === 'source' ? [...points].reverse() : points;
        const lane = path.at(-2)[axis];
        if (path.at(-3)[axis] !== lane) continue;
        const trunk = plan.trunkAssignments.get(relation);
        const peers = faces.get(key) ?? [];

        // Keep the exact ports, directions and length. Only the final
        // parallel run moves, leaving full room for both cardinality glyphs.
        const move = (offset, partner) => {
          if (offset === lane) return points;
          for (const adjacent of [path.at(-4), path.at(-1)]) {
            const distance = offset - adjacent[axis];
            if ((lane - adjacent[axis]) * distance <= 0 || Math.abs(distance) < MARKER_GLYPH_WIDTH) return;
          }
          const next = [...path];
          for (const i of [next.length - 3, next.length - 2]) {
            next[i] = [...next[i]];
            next[i][axis] = offset;
          }
          // An occupied lane may carry several branches. Never lay a
          // different stroke over it even when the two no longer cross.
          const run = next.slice(-3, -1);
          if (relationships.some(other => other !== relation && other !== partner
            && !(trunk && trunk.coordinate === offset && plan.trunkAssignments.get(other) === trunk)
            && !closeParallelRuns(run, pathFor(other).points, LANE_STEP).next().done)) return;
          return end === 'source' ? next.reverse() : next;
        };
        for (const peer of peers) {
          if (relation === peer.relation || lane === peer.lane || paths.has(relation) || paths.has(peer.relation)) continue;
          const a = path.slice(-4), b = peer.path.slice(-4);
          if (!a.slice(1).some((q, i) => b.slice(1).some((t, j) => properSegmentIntersection(a[i], q, b[j], t)))) continue;
          const shared = trunk && peer.trunk === trunk && trunk.entity.id === id && trunk.side === side;
          // Rejoin a shared trunk after a bypass. Otherwise try nesting
          // the two lanes, or move just one branch past the occupied lane.
          const step = Math.sign(peer.lane - lane) * LANE_STEP;
          const slots = shared ? [[trunk.coordinate, trunk.coordinate]]
            : [[peer.lane, lane], [peer.lane + step, peer.lane], [lane, lane - step]];
          for (const [here, there] of slots) {
            const left = move(here, peer.relation);
            const right = peer.move(there, relation);
            if (!left || !right) continue;
            setPath(relation, left);
            setPath(peer.relation, right);
            break;
          }
        }
        peers.push({ path, relation, move, lane, trunk });
        faces.set(key, peers);
      }
    }
    if (!paths.size) return plan;
    const candidate = finishPlan(scene, { ...plan, pathFor });
    const ok = relationshipGeometryStaysClear(candidate, relationships, scene)
      && withDiagnosticRecordingSuppressed(() => getValidation().validateEr(candidate, scene, { probe: true }))
      && measureLegend(erLegendEntries, { ...getSvg().relationshipLegendLayout(candidate, scene), unfit: 'hide' });
    return ok ? candidate : plan;
  }

  // A long domain name can cover the top port of the first table.
  // Shift both ends of an aligned link together to keep it straight.
  function clearFanCaptions({ entities, domainGroups, domainCaptions }, ports, inferredSides) {
    for (const edge of relationships) {
      const { fromSide, toSide } = inferredSides(edge);
      if (fromSide !== 'top' && toSide !== 'top') continue;
      const end = fromSide === 'top' ? 'from' : 'to';
      const other = end === 'from' ? 'to' : 'from';
      const table = entities.get(edge[end]);
      const caption = domainCaptions[domainGroups.findIndex(group => group.tag === table.tag)];
      if (!caption || caption.y + caption.height < table.y - MARKER_GLYPH_WIDTH) continue;
      const x = caption.x + caption.width + GLYPH_HALF_HEIGHT + 2;
      const current = ports.get(edge);
      if (x <= (current?.[end]?.[0] ?? table.cx) || x > table.x + table.width - PORT_INSET) continue;
      const pair = { ...current, [end]: [x, table.y] };
      const peer = entities.get(edge[other]);
      if ((end === 'from' ? toSide : fromSide) === 'bottom' && peer.col === table.col
          && x >= peer.x + PORT_INSET && x <= peer.x + peer.width - PORT_INSET) {
        pair[other] = [x, peer.y + peer.height];
      }
      ports.set(edge, pair);
    }
  }

  function buildRelationshipPlan(scene, reservedSides) {
    if (layoutState.stack) {
      const pathFor = edge => layoutState.stack.paths.get(edge);
      for (const route of layoutState.stack.paths.values()) route.d = roundedPath(route.points, 8);
      const plan = finishPlan(scene, { pathFor, inferredSides: pathFor,
        connectionEndpointSide: e => pathFor(e).fromSide, trunkAssignments: new Map() });
      for (const edge of relationships) {
        const { lx, ly } = pathFor(edge).label;
        if (edge.label) plan.resolvedLabelPoints.set(edge, [lx, ly]);
      }
      return plan;
    }
    if (reservedSides) {
      return planRelationships(scene, { reservedSides, fan: true }, depthOrderedPorts(scene.entities));
    }
    const plan = selectRelationshipPlan(scene);
    if (plan.collapsedRoutes.size) return plan;
    const baseline = shortenCrossingApproach(selectDepthOrder(plan, scene), scene);
    if (!autoGridGeometry || !relationships.every(getValidation().renderableRelationship)
        || !canReplanGridRoutes(relationships, scene.entities)) return baseline;

    const { showcaseQuality, minimumErSourceTextPx, readerMinimumTextPx } = layoutState;
    const [width, height] = scene.viewBox;
    function canvasFor(candidate) {
      const right = Math.max(...relationships.flatMap(edge =>
        candidate.pathFor(edge).points.map(([x]) => x + relationshipStrokeWidth(edge) / 2)));
      if (right <= width) return scene;
      // The rightmost branch can need another lane outside the margin.
      const nextWidth = Math.ceil(right + 8);
      if (nextWidth <= width + 3 * LANE_STEP) return { ...scene, viewBox: [nextWidth, height] };
    }
    function fits(candidate, trial, rejectCrossings) {
      return relationshipGeometryConflicts(candidate, relationships, trial, { rejectCrossings }).next().done
        && withDiagnosticRecordingSuppressed(() => getValidation().validateEr(candidate, trial, { probe: true }))
        && measureLegend(erLegendEntries, { ...getSvg().relationshipLegendLayout(candidate, trial), unfit: 'hide' });
    }
    function spreadFits(candidate, trial, rejectCrossings) {
      return trial && !hasAmbiguousRuns(candidate, relationships, markerStyleOf)
        && (!showcaseQuality || meetsDesktopReadabilityFloor(trial.viewBox, minimumErSourceTextPx(trial), readerMinimumTextPx))
        && fits(candidate, trial, rejectCrossings);
    }
    function nest(candidate) {
      const branches = nestBranchLanes(candidate, relationships, {
        styleOf: markerStyleOf, glyph: MARKER_GLYPH_WIDTH, step: LANE_STEP,
      });
      return branches ? finishPlan(scene, { ...candidate, ...branches }) : candidate;
    }
    let outer;
    const selected = resolveGridCrossings(baseline, {
      relationships, boxes: scene.entities,
      accepts: (candidate, spread) => spread
        ? spreadFits(candidate, canvasFor(candidate), false) : fits(candidate, scene, false),
      replan: reservedSides => planRelationships(scene, { reservedSides }),
      retry(reservedSides) {
        // Keep unrelated outer routes clear of intervening domain titles.
        outer ??= outerRowRoutes(scene);
        const clash = [...reservedSides.keys()].some(edge => outer.reservedPorts.has(edge));
        return nest(planRelationships(scene, { ...(!clash && outer), reservedSides, spread: true }));
      },
    });
    // A passing plan can still cross at a shared table or obscure a dash.
    // A final branch-only change must clear every crossing in the scene.
    const nested = nest(selected);
    if (nested !== selected) {
      const trial = canvasFor(nested);
      if (spreadFits(nested, trial, true)) {
        scene.viewBox[0] = trial.viewBox[0];
        return nested;
      }
    }
    if (selected !== baseline) scene.viewBox[0] = canvasFor(selected).viewBox[0];
    return selected;
  }
  return { separateCrossedBranches, LANE_STEP, relationshipLabelBox, ERD_PORT_SPACING, PORT_INSET, GLYPH_HALF_HEIGHT, legacySide, depthOrderedPorts, outerRowRoutes, segmentBox, outerWaypoints, outerRail, bandKey, planRelationships, corridorKey, planLaneOffsets, TRUNK_OFFSETS, TRUNK_SNAP, TRUNK_BRIDGE, TRUNK_CAP, TRUNK_LEG, DEFAULT_RELATIONSHIP_STROKE_WIDTH, relationshipStrokeWidth, isHorizontalSide, relationshipAutoRouted, sideAnchor, planTrunkAssignments, trunkCandidateShape, relationshipTrunkRuns, bundledRelationshipD, bundledTrunkPaths, cardinalityGlyphBox, placeRelationshipLabels, channelFallback, laneCandidates, selectRelationshipPlan, shortenCrossingApproach, relationshipInk, hasCrossingAtAlignedPorts, relationshipGeometryStaysClear, relationshipGeometryConflicts, selectDepthOrder, buildRelationshipPlan };
}
