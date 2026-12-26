import { throwDiagnosticError } from '../shared/diagnostics.mjs';
import {
  asArray, collectAmbiguousCorridors, collectBorderRuns, collectLabelRouteClearance,
  forwardCollinearAnalysisSegments, isFinitePoint, joinRoutePoints, normalizeRoutePoints,
  rectsOverlap, routeHonorsEndpointSides, segmentIntersectsRect, sourceSegmentIndexAtPoint,
} from '../shared/geometry.mjs';
import { workflowEdgeName } from './workflow-layout.mjs';

function authoredRouteAssertionFields(edge) {
  return [
    ...(Array.isArray(edge?.via) ? ['via'] : []),
    ...(edge?.channelX !== undefined ? ['channelX'] : []),
    ...(edge?.channelY !== undefined ? ['channelY'] : []),
    ...(edge?.route && edge.route !== 'auto' ? ['route'] : []),
    ...(edge?.fromSide && edge.fromSide !== 'auto' ? ['fromSide'] : []),
    ...(edge?.toSide && edge.toSide !== 'auto' ? ['toSide'] : []),
  ];
}

export function hasAuthoredRouteAssertions(edge) {
  return authoredRouteAssertionFields(edge).length > 0;
}

export function hasAbsoluteRoutePins(edge) {
  return Array.isArray(edge?.via)
    || edge?.channelX !== undefined
    || edge?.channelY !== undefined;
}

function presentRouteGeometryFields(edge) {
  return [
    ...(Array.isArray(edge?.via) ? ['via'] : []),
    ...(edge?.channelX !== undefined ? ['channelX'] : []),
    ...(edge?.channelY !== undefined ? ['channelY'] : []),
  ];
}

function properOrthogonalIntersection(leftStart, leftEnd, rightStart, rightEnd) {
  const leftOrientation = segmentOrientation(leftStart, leftEnd);
  const rightOrientation = segmentOrientation(rightStart, rightEnd);
  if (leftOrientation === rightOrientation
    || leftOrientation === 'diagonal'
    || rightOrientation === 'diagonal') return null;
  const horizontalStart = leftOrientation === 'horizontal' ? leftStart : rightStart;
  const horizontalEnd = leftOrientation === 'horizontal' ? leftEnd : rightEnd;
  const verticalStart = leftOrientation === 'vertical' ? leftStart : rightStart;
  const verticalEnd = leftOrientation === 'vertical' ? leftEnd : rightEnd;
  const point = [verticalStart[0], horizontalStart[1]];
  const epsilon = 0.0001;
  const insideHorizontal = point[0] > Math.min(horizontalStart[0], horizontalEnd[0]) + epsilon
    && point[0] < Math.max(horizontalStart[0], horizontalEnd[0]) - epsilon;
  const insideVertical = point[1] > Math.min(verticalStart[1], verticalEnd[1]) + epsilon
    && point[1] < Math.max(verticalStart[1], verticalEnd[1]) - epsilon;
  return insideHorizontal && insideVertical ? point : null;
}

const READABLE_PRESET_PIN_FIELDS = Object.freeze({
  straight: [],
  drop: ['channelY'],
  'outside-right': ['channelX'],
  'return-left': ['channelX'],
  'bottom-channel': ['channelY'],
  'up-channel': ['channelY'],
});

export function presentChannelPins(edge) {
  return ['channelX', 'channelY'].filter((field) => edge[field] !== undefined);
}

function segmentOrientation(start, end) {
  if (Math.abs(start[0] - end[0]) <= 0.0001) return 'vertical';
  if (Math.abs(start[1] - end[1]) <= 0.0001) return 'horizontal';
  return 'diagonal';
}

function routeSegments(points) {
  return points.slice(0, -1).map((start, index) => ({
    start,
    end: points[index + 1],
    orientation: segmentOrientation(start, points[index + 1]),
  }));
}

function endpointSideIsHonored(points, side, endpoint) {
  if (!side || side === 'auto' || points.length < 2) return true;
  const source = endpoint === 'source';
  const from = source ? points[0] : points.at(-2);
  const to = source ? points[1] : points.at(-1);
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  if (source) {
    if (side === 'right') return dx > 0 && Math.abs(dy) <= 0.0001;
    if (side === 'left') return dx < 0 && Math.abs(dy) <= 0.0001;
    if (side === 'bottom') return dy > 0 && Math.abs(dx) <= 0.0001;
    if (side === 'top') return dy < 0 && Math.abs(dx) <= 0.0001;
    return false;
  }
  if (side === 'right') return dx < 0 && Math.abs(dy) <= 0.0001;
  if (side === 'left') return dx > 0 && Math.abs(dy) <= 0.0001;
  if (side === 'bottom') return dy < 0 && Math.abs(dx) <= 0.0001;
  if (side === 'top') return dy > 0 && Math.abs(dx) <= 0.0001;
  return false;
}

function corridorTopologyMatches(points, axis, coordinate) {
  const collapsed = normalizeRoutePoints(points.map((point) => [...point]));
  const start = collapsed[0];
  const end = collapsed.at(-1);
  const via = axis === 'x'
    ? [[coordinate, start[1]], [coordinate, end[1]]]
    : [[start[0], coordinate], [end[0], coordinate]];
  const expected = joinRoutePoints(start, via, end);
  const actualPattern = routeSegments(collapsed).map(({ orientation }) => orientation);
  const expectedPattern = routeSegments(expected).map(({ orientation }) => orientation);
  return actualPattern.length === expectedPattern.length
    && actualPattern.every((orientation, index) => orientation === expectedPattern[index])
    && routeContainsChannelPin(
      collapsed,
      axis === 'x' ? 'channelX' : 'channelY',
      coordinate,
    );
}

export function routeMatchesPresetFamily(preset, points, from, to) {
  const collapsed = normalizeRoutePoints(points.map((point) => [...point]));
  const segments = routeSegments(collapsed);
  if (preset === 'straight') return collapsed.length === 2;
  if (preset === 'drop') {
    if (from.lane === to.lane) return false;
    if (collapsed.length === 2 && segments[0]?.orientation === 'vertical') return true;
    const upper = from.cy <= to.cy ? from : to;
    const lower = upper === from ? to : from;
    return segments.some(({ start, orientation }) => (
      orientation === 'horizontal'
      && start[1] >= upper.y + upper.height - 0.0001
      && start[1] <= lower.y + 0.0001
      && corridorTopologyMatches(points, 'y', start[1])
    ));
  }
  if (preset === 'outside-right' || preset === 'return-left') {
    const boundary = preset === 'outside-right'
      ? Math.max(from.x + from.width, to.x + to.width)
      : Math.min(from.x, to.x);
    return segments.some(({ start, orientation }) => (
      orientation === 'vertical'
      && (preset === 'outside-right'
        ? start[0] > boundary + 0.0001
        : start[0] < boundary - 0.0001)
      && corridorTopologyMatches(points, 'x', start[0])
    ));
  }
  if (preset === 'bottom-channel' || preset === 'up-channel') {
    const boundary = preset === 'bottom-channel'
      ? Math.max(from.y + from.height, to.y + to.height)
      : Math.min(from.y, to.y);
    return segments.some(({ start, orientation }) => (
      orientation === 'horizontal'
      && (preset === 'bottom-channel'
        ? start[1] > boundary + 0.0001
        : start[1] < boundary - 0.0001)
      && corridorTopologyMatches(points, 'y', start[1])
    ));
  }
  return false;
}

export function routeContainsChannelPin(points, field, value) {
  return points.slice(0, -1).some((start, index) => {
    const end = points[index + 1];
    if (field === 'channelX') {
      return start[0] === value
        && end[0] === value
        && Math.abs(end[1] - start[1]) > 0.0001;
    }
    return start[1] === value
      && end[1] === value
      && Math.abs(end[0] - start[0]) > 0.0001;
  });
}

export function createWorkflowPinChecks(scene, routeAccess, acceptsFix) {
  const {
    discoverFixes, layout, layoutFeedback, workflow, sourceIndexes, workflowLegendRects, nodes,
    workflowCompositionFrames, workflowSceneLabelObstacles,
  } = scene;
  const {
    clearStraightAutomaticPlan, pathCache, edgeSides, pathFor, labelRectFor,
    settleLabelSlides, firstRouteNodeCollision, candidateLabelRect, independentAutomaticRoute,
  } = routeAccess;

  function verifiedEdgeFix(edge, message, mutator) {
    const edgeIndex = workflow.edges.indexOf(edge);
    if (edgeIndex < 0) return null;
    const accepted = acceptsFix((document) => mutator(document.edges[edgeIndex], document));
    return accepted ? message : null;
  }

  function verifiedAutomaticRouteFix(edge, { clearSides = false } = {}) {
    const edgeName = workflowEdgeName(edge);
    return verifiedEdgeFix(
      edge,
      clearSides
        ? `remove explicit route geometry and endpoint sides from edge "${edgeName}" so readable-v2 can use its verified automatic candidate`
        : `remove explicit route geometry from edge "${edgeName}" so readable-v2 can use its verified automatic candidate`,
      (candidate) => {
        delete candidate.via;
        delete candidate.channelX;
        delete candidate.channelY;
        delete candidate.route;
        if (clearSides) {
          delete candidate.fromSide;
          delete candidate.toSide;
        }
      },
    );
  }

  function authoredPinEvidence(edge, field) {
    const authoredEdgeIndex = sourceIndexes.edges.get(edge);
    const value = Array.isArray(edge[field])
      ? edge[field].map((item) => (Array.isArray(item) ? [...item] : item))
      : edge[field];
    return {
      edge: workflowEdgeName(edge),
      field,
      ...(Number.isInteger(authoredEdgeIndex) ? { path: `/edges/${authoredEdgeIndex}/${field}` } : {}),
      value,
    };
  }

  function combinations(values, size, start = 0, prefix = [], output = []) {
    if (prefix.length === size) {
      output.push([...prefix]);
      return output;
    }
    for (let index = start; index <= values.length - (size - prefix.length); index += 1) {
      prefix.push(values[index]);
      combinations(values, size, index + 1, prefix, output);
      prefix.pop();
    }
    return output;
  }

  function verifiedPinRemovalAlternatives(edge, fields, reason) {
    if (!discoverFixes) return { removalSets: [], supportedFixes: [] };
    const edgeIndex = workflow.edges.indexOf(edge);
    if (edgeIndex < 0) return { removalSets: [], supportedFixes: [] };
    const uniqueFields = [...new Set(fields.filter((field) => edge[field] !== undefined))];
    for (let size = 1; size <= uniqueFields.length; size += 1) {
      const removalSets = combinations(uniqueFields, size).filter((fieldSet) => (
        acceptsFix((document) => {
          for (const field of fieldSet) delete document.edges[edgeIndex][field];
        })
      ));
      if (!removalSets.length) continue;
      const edgeName = workflowEdgeName(edge);
      return {
        removalSets,
        supportedFixes: removalSets.map((fieldSet) => (
          `remove ${fieldSet.join(' and ')} from edge "${edgeName}" ${reason}`
        )),
      };
    }
    return { removalSets: [], supportedFixes: [] };
  }

  function conflictPinsFromRemovalSets(edge, removalSets, fallbackFields = []) {
    const fields = removalSets.length
      ? [...new Set(removalSets.flat())]
      : [...new Set(fallbackFields)];
    return fields.map((field) => authoredPinEvidence(edge, field));
  }

  function verifiedPinReferenceAlternatives(candidateRefs, reason) {
    const seenRefs = new Set();
    const refs = candidateRefs.filter(({ edge, edgeIndex, field }) => {
      if (edgeIndex < 0 || edge?.[field] === undefined) return false;
      const key = `${edgeIndex}:${field}`;
      if (seenRefs.has(key)) return false;
      seenRefs.add(key);
      return true;
    });
    const fallbackPins = refs.map(({ edge, field }) => authoredPinEvidence(edge, field));
    if (!discoverFixes) {
      return {
        removalSets: [], conflictingRefs: refs, conflictingPins: fallbackPins, repairs: [], supportedFixes: [],
      };
    }

    for (let size = 1; size <= refs.length; size += 1) {
      const removalSets = combinations(refs, size).filter((removalSet) => (
        acceptsFix((document) => {
          for (const { edgeIndex, field } of removalSet) delete document.edges[edgeIndex][field];
        })
      ));
      if (!removalSets.length) continue;
      const conflictingRefs = [];
      const conflictingPins = [];
      const seenPins = new Set();
      for (const removalSet of removalSets) {
        for (const { edge, field } of removalSet) {
          const key = `${workflow.edges.indexOf(edge)}:${field}`;
          if (seenPins.has(key)) continue;
          seenPins.add(key);
          conflictingRefs.push({ edge, edgeIndex: workflow.edges.indexOf(edge), field });
          conflictingPins.push(authoredPinEvidence(edge, field));
        }
      }
      const repairs = removalSets.map((removalSet) => {
        const grouped = [];
        for (const ref of removalSet) {
          let group = grouped.find(({ edge }) => edge === ref.edge);
          if (!group) {
            group = { edge: ref.edge, fields: [] };
            grouped.push(group);
          }
          group.fields.push(ref.field);
        }
        const removals = grouped.map(({ edge, fields }) => (
          `remove ${fields.join(' and ')} from edge "${workflowEdgeName(edge)}"`
        ));
        return { removalSet, message: `${removals.join(' and ')} ${reason}` };
      });
      return {
        removalSets,
        conflictingRefs,
        conflictingPins,
        repairs,
        supportedFixes: repairs.map(({ message }) => message),
      };
    }
    return {
      removalSets: [], conflictingRefs: refs, conflictingPins: fallbackPins, repairs: [], supportedFixes: [],
    };
  }

  function verifiedRoutePairPinAlternatives(leftEdge, rightEdge, reason) {
    const refs = [leftEdge, rightEdge].flatMap((edge) => {
      const edgeIndex = workflow.edges.indexOf(edge);
      return authoredRouteAssertionFields(edge).map((field) => ({ edge, edgeIndex, field }));
    });
    return verifiedPinReferenceAlternatives(refs, reason);
  }

  function verifiedLabelRoutePinAlternatives(labelEdge, routeEdge) {
    const refs = [];
    const labelEdgeIndex = workflow.edges.indexOf(labelEdge);
    if (Array.isArray(labelEdge?.labelAt)) {
      refs.push({ edge: labelEdge, edgeIndex: labelEdgeIndex, field: 'labelAt' });
    }
    const routeEdgeIndex = workflow.edges.indexOf(routeEdge);
    for (const field of authoredRouteAssertionFields(routeEdge)) {
      refs.push({ edge: routeEdge, edgeIndex: routeEdgeIndex, field });
    }
    return verifiedPinReferenceAlternatives(
      refs,
      Array.isArray(labelEdge?.labelAt)
        ? 'so readable-v2 can replan the remaining authored label-route pins'
        : 'so readable-v2 can replan the remaining authored route assertions',
    );
  }

  function verifiedLabelPairPinAlternatives(leftEdge, rightEdge) {
    return verifiedPinReferenceAlternatives(
      [leftEdge, rightEdge].flatMap((edge) => (
        Array.isArray(edge?.labelAt)
          ? [{ edge, edgeIndex: workflow.edges.indexOf(edge), field: 'labelAt' }]
          : []
      )),
      'so readable-v2 can replan the remaining authored label pins',
    );
  }

  function verifiedRepairsWithLabelNudges(alternatives) {
    return alternatives.repairs.flatMap(({ removalSet, message }) => {
      if (removalSet.length !== 1 || removalSet[0].field !== 'labelAt') return [message];
      const nudges = verifiedLabelAtAlternatives(removalSet[0].edge);
      return nudges.length ? nudges : [message];
    });
  }

  function throwExplicitPinConflict(edge, invariant, evidence, supportedFixes = []) {
    const message = `Workflow edge "${workflowEdgeName(edge)}" has explicit geometry that violates ${invariant}.`;
    const [onlyPin] = asArray(evidence?.conflictingPins);
    const authoredEdgeIndex = sourceIndexes.edges.get(edge);
    const pinPath = asArray(evidence?.conflictingPins).length === 1
      && Number.isInteger(authoredEdgeIndex)
      && onlyPin?.field
      ? onlyPin.path || `/edges/${authoredEdgeIndex}/${onlyPin.field}`
      : null;
    throwDiagnosticError(message, [{
      code: 'workflow/explicit-pin-conflict',
      severity: 'error',
      message,
      subject: {
        diagramType: 'workflow',
        edge: edge.id ?? null,
        from: edge.from,
        to: edge.to,
        ...(pinPath ? { path: pinPath } : {}),
      },
      evidence: { invariant, ...evidence },
      supportedFixes: supportedFixes.filter(Boolean),
    }]);
  }

  function verifiedRouteGeometryPinAlternatives(
    edge,
    reason = 'so readable-v2 can replan the remaining explicit route assertions',
  ) {
    const edgeIndex = workflow.edges.indexOf(edge);
    return verifiedPinReferenceAlternatives(
      authoredRouteAssertionFields(edge).map((field) => ({ edge, edgeIndex, field })),
      reason,
    );
  }

  function verifiedLabelAtAlternatives(edge) {
    if (!Array.isArray(edge.labelAt)) return [];
    const [x, y] = edge.labelAt;
    return [
      [0, 24], [0, -24], [24, 0], [-24, 0],
      [0, 48], [0, -48], [48, 0], [-48, 0],
    ].map(([dx, dy]) => {
      const next = [x + dx, y + dy];
      return verifiedEdgeFix(
        edge,
        `set labelAt on edge "${workflowEdgeName(edge)}" to [${next[0]}, ${next[1]}]`,
        (candidate) => { candidate.labelAt = next; },
      );
    }).filter(Boolean);
  }

  function verifiedLabelAtNudge(edge) {
    const [alternative] = verifiedLabelAtAlternatives(edge);
    if (alternative) return alternative;
    return verifiedEdgeFix(
      edge,
      `remove labelAt from edge "${workflowEdgeName(edge)}" so readable-v2 can use verified automatic label placement`,
      (candidate) => { delete candidate.labelAt; },
    );
  }

  function throwReadableLabelRoutePinConflict(hit, routePoints = null) {
    const labelEdge = hit.labelRelation;
    const routeEdge = hit.otherRelation;
    const labelPinned = Array.isArray(labelEdge?.labelAt);
    const routePinned = hasAuthoredRouteAssertions(routeEdge);
    if (!labelPinned && !routePinned) return false;
    const alternatives = verifiedLabelRoutePinAlternatives(labelEdge, routeEdge);
    const labelNudges = labelPinned && discoverFixes ? verifiedLabelAtAlternatives(labelEdge) : [];
    // A passing replacement proves the label pin is causal even if its removal
    // recreates the collision under the ordinary automatic reservation policy.
    const conflictingRefs = labelNudges.length
      && !alternatives.conflictingRefs.some(({ edge, field }) => edge === labelEdge && field === 'labelAt')
      ? [{ edge: labelEdge, edgeIndex: workflow.edges.indexOf(labelEdge), field: 'labelAt' }, ...alternatives.conflictingRefs]
      : alternatives.conflictingRefs;
    const supportedFixes = [
      ...labelNudges,
      ...alternatives.repairs.filter(({ removalSet }) => (
        !labelNudges.length || removalSet.length !== 1 || removalSet[0].field !== 'labelAt'
      )).map(({ message }) => message),
    ];
    const actualRoutePoints = routePoints
      || pathCache.get(routeEdge)?.points
      || pathFor(routeEdge).points;
    const diagnosticEdge = conflictingRefs[0]?.edge
      || (labelPinned ? labelEdge : routeEdge);
    throwExplicitPinConflict(diagnosticEdge, 'explicit label-route clearance', {
      conflictingPins: conflictingRefs.map(({ edge, field }) => authoredPinEvidence(edge, field)),
      ...(labelPinned ? { labelAt: [...labelEdge.labelAt] } : {}),
      labelRect: {
        x: hit.rect.x,
        y: hit.rect.y,
        width: hit.rect.width,
        height: hit.rect.height,
      },
      collidedRoute: {
        edge: routeEdge.id || `${routeEdge.from}->${routeEdge.to}`,
        from: routeEdge.from,
        to: routeEdge.to,
        points: actualRoutePoints.map((point) => [...point]),
      },
      routeSegmentIndex: hit.segmentIndex,
      routeSegment: { from: [...hit.start], to: [...hit.end] },
      clearancePx: Math.round(hit.clearance * 10) / 10,
      minimumPx: hit.threshold,
    }, supportedFixes);
  }

  function throwReadableLabelLabelPinConflict(left, right) {
    const leftEdge = left.relation;
    const rightEdge = right.relation;
    const pinnedEdges = [leftEdge, rightEdge].filter((edge) => Array.isArray(edge?.labelAt));
    if (!pinnedEdges.length) return false;
    const alternatives = verifiedLabelPairPinAlternatives(leftEdge, rightEdge);
    const causalLabelEdges = [...new Set(alternatives.conflictingRefs.map(({ edge }) => edge))];
    const diagnosticEdge = causalLabelEdges[0] || pinnedEdges[0];
    throwExplicitPinConflict(diagnosticEdge, 'explicit label-label clearance', {
      conflictingPins: alternatives.conflictingPins,
      labelRects: [left, right].map((rect) => ({
        edge: rect.relation.id ?? null,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      })),
      minimumGapPx: -2,
    }, verifiedRepairsWithLabelNudges(alternatives));
  }

  function classifyFailedAutomaticCandidatePins(edge, rawCandidates) {
    const relationIndex = workflow.edges.indexOf(edge);
    const priorRoutes = [...pathCache.entries()]
      .filter(([otherEdge]) => otherEdge !== edge)
      .map(([relation, routed]) => ({
        relation,
        relationIndex: workflow.edges.indexOf(relation),
        points: routed.points,
      }));
    if (!priorRoutes.length) return;
    const priorLabels = priorRoutes.map(({ relation, relationIndex }) => (
      labelRectFor(relation, relationIndex)
    )).filter(Boolean);

    for (const { points } of rawCandidates) {
      const candidateRect = candidateLabelRect(edge, points);
      const candidateLabel = candidateRect
        ? { ...candidateRect, relation: edge, relationIndex, label: edge.label }
        : null;
      if (candidateLabel) {
        const priorLabel = priorLabels.find((otherLabel) => (
          rectsOverlap(candidateLabel, otherLabel, -2)
          && (Array.isArray(edge.labelAt) || Array.isArray(otherLabel.relation?.labelAt))
        ));
        if (priorLabel) throwReadableLabelLabelPinConflict(candidateLabel, priorLabel);

        const labelRouteHit = collectLabelRouteClearance({
          labels: [candidateLabel],
          routedRelations: priorRoutes,
          threshold: 4,
        }).find((hit) => (
          Array.isArray(edge.labelAt) || hasAbsoluteRoutePins(hit.otherRelation)
        ));
        if (labelRouteHit) {
          const collidedRoute = priorRoutes.find(({ relation }) => relation === labelRouteHit.otherRelation);
          throwReadableLabelRoutePinConflict(labelRouteHit, collidedRoute?.points);
        }
      }

      const reverseHit = collectLabelRouteClearance({
        labels: priorLabels,
        routedRelations: [{ relation: edge, relationIndex, points }],
        threshold: 4,
      }).find((hit) => Array.isArray(hit.labelRelation?.labelAt));
      if (reverseHit) throwReadableLabelRoutePinConflict(reverseHit, points);
    }
  }

  function validateReadablePairwisePinConflicts() {
    const labels = workflow.edges.map((edge, relationIndex) => (
      labelRectFor(edge, relationIndex)
    )).filter(Boolean);
    const routedRelations = workflow.edges.map((edge, relationIndex) => (
      nodes.has(edge.from) && nodes.has(edge.to)
        ? { relation: edge, relationIndex, points: pathFor(edge).points }
        : null
    )).filter(Boolean);

    const labelRouteHit = collectLabelRouteClearance({
      labels,
      routedRelations,
      threshold: 4,
    }).find((hit) => (
      Array.isArray(hit.labelRelation?.labelAt) || hasAuthoredRouteAssertions(hit.otherRelation)
    ));
    if (labelRouteHit) throwReadableLabelRoutePinConflict(labelRouteHit);

    for (let leftIndex = 0; leftIndex < labels.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < labels.length; rightIndex += 1) {
        const left = labels[leftIndex];
        const right = labels[rightIndex];
        if (!rectsOverlap(left, right, -2)) continue;
        throwReadableLabelLabelPinConflict(left, right);
      }
    }

    const requestedProfile = workflow.meta?.quality_profile;
    if (requestedProfile !== 'showcase') return;
    for (let leftIndex = 0; leftIndex < routedRelations.length; leftIndex += 1) {
      const left = routedRelations[leftIndex];
      for (let rightIndex = leftIndex + 1; rightIndex < routedRelations.length; rightIndex += 1) {
        const right = routedRelations[rightIndex];
        const leftPinned = hasAuthoredRouteAssertions(left.relation);
        const rightPinned = hasAuthoredRouteAssertions(right.relation);
        if (!leftPinned && !rightPinned) continue;
        if ([left.relation.from, left.relation.to].some((id) => (
          id === right.relation.from || id === right.relation.to
        ))) continue;
        const leftAnalysis = forwardCollinearAnalysisSegments(left.points);
        const rightAnalysis = forwardCollinearAnalysisSegments(right.points);
        for (const leftSegment of leftAnalysis) {
          for (const rightSegment of rightAnalysis) {
            const point = properOrthogonalIntersection(
              leftSegment.start,
              leftSegment.end,
              rightSegment.start,
              rightSegment.end,
            );
            if (!point) continue;
            const leftSourceIndex = sourceSegmentIndexAtPoint(leftSegment, point);
            const rightSourceIndex = sourceSegmentIndexAtPoint(rightSegment, point);
            const leftSource = {
              from: left.points[leftSourceIndex],
              to: left.points[leftSourceIndex + 1],
            };
            const rightSource = {
              from: right.points[rightSourceIndex],
              to: right.points[rightSourceIndex + 1],
            };
            const alternatives = verifiedRoutePairPinAlternatives(
              left.relation,
              right.relation,
              'so readable-v2 can replan the remaining authored route assertions',
            );
            const diagnosticEdge = leftPinned ? left.relation : right.relation;
            throwExplicitPinConflict(diagnosticEdge, 'explicit route-route crossing', {
              conflictingPins: alternatives.conflictingPins,
              point,
              segmentIndex: leftSourceIndex,
              otherSegmentIndex: rightSourceIndex,
              routeSegments: [
                { edge: left.relation.id ?? null, from: [...leftSegment.start], to: [...leftSegment.end] },
                { edge: right.relation.id ?? null, from: [...rightSegment.start], to: [...rightSegment.end] },
              ],
              sourceRouteSegments: [
                { edge: left.relation.id ?? null, from: [...leftSource.from], to: [...leftSource.to] },
                { edge: right.relation.id ?? null, from: [...rightSource.from], to: [...rightSource.to] },
              ],
            }, alternatives.supportedFixes);
          }
        }
      }
    }

    const corridorHit = collectAmbiguousCorridors({
      routedRelations,
      minOverlapPx: 8,
    }).find((hit) => (
      hasAuthoredRouteAssertions(hit.left.relation)
      || hasAuthoredRouteAssertions(hit.right.relation)
    ));
    if (corridorHit) {
      const leftSegment = {
        from: corridorHit.left.points[corridorHit.leftSegment],
        to: corridorHit.left.points[corridorHit.leftSegment + 1],
      };
      const rightSegment = {
        from: corridorHit.right.points[corridorHit.rightSegment],
        to: corridorHit.right.points[corridorHit.rightSegment + 1],
      };
      const leftPinned = hasAuthoredRouteAssertions(corridorHit.left.relation);
      const alternatives = verifiedRoutePairPinAlternatives(
        corridorHit.left.relation,
        corridorHit.right.relation,
        'so readable-v2 can replan the remaining authored route assertions',
      );
      const diagnosticEdge = leftPinned ? corridorHit.left.relation : corridorHit.right.relation;
      throwExplicitPinConflict(diagnosticEdge, 'explicit route-route corridor clearance', {
        conflictingPins: alternatives.conflictingPins,
        segmentIndex: corridorHit.leftSegment,
        otherSegmentIndex: corridorHit.rightSegment,
        routeSegments: [
          {
            edge: corridorHit.left.relation.id ?? null,
            from: [...leftSegment.from],
            to: [...leftSegment.to],
          },
          {
            edge: corridorHit.right.relation.id ?? null,
            from: [...rightSegment.from],
            to: [...rightSegment.to],
          },
        ],
        overlapStart: [...corridorHit.overlapStart],
        overlapEnd: [...corridorHit.overlapEnd],
        overlapLengthPx: corridorHit.overlapLength,
        minimumClearancePx: 8,
      }, alternatives.supportedFixes);
    }
  }

  function validateReadableRouteControls(edge) {
    const channelPins = presentChannelPins(edge);
    const preset = edge.route || 'auto';
    if (preset === 'auto') return;
    const allowedPins = new Set(READABLE_PRESET_PIN_FIELDS[preset] || []);
    const conflictingPins = channelPins.filter((field) => !allowedPins.has(field));
    if (!conflictingPins.length) return;
    const edgeIndex = workflow.edges.indexOf(edge);
    const alternatives = verifiedPinReferenceAlternatives([
      { edge, edgeIndex, field: 'route' },
      ...conflictingPins.map((field) => ({ edge, edgeIndex, field })),
    ], 'and keep the remaining verified route assertions');
    throwExplicitPinConflict(edge, 'route preset compatibility', {
      route: preset,
      allowedPins: [...allowedPins],
      conflictingPins: alternatives.conflictingPins,
    }, alternatives.supportedFixes);
  }

  // Both bends of a return to the original lane can use the same face.
  // Reserve the outgoing bend first if it goes back to an earlier rank
  // or closes a loop over a straight connection.
  function reserveReturnTurns() {
    const backward = new Map(), inputs = new Map();
    const pending = [];
    for (const edge of workflow.edges) {
      const from = nodes.get(edge.from), to = nodes.get(edge.to);
      if (!from || !to || from.col === to.col) continue;
      const path = pathCache.get(edge);
      if (path?.points.length === 2 && from.lane === to.lane && from.col > to.col) {
        backward.set(from, to);
      }
      if (path || from.lane === to.lane || !independentAutomaticRoute(edge)) continue;
      if (!inputs.has(edge.to)) inputs.set(edge.to, []);
      inputs.get(edge.to).push(from);
      pending.push(edge);
    }
    const turns = pending.filter(edge => {
      const end = nodes.get(edge.to);
      return inputs.get(edge.from)?.some(start => start.lane === end.lane
        && (start.col > end.col || backward.get(end) === start));
    });
    turns.sort((a, b) => nodes.get(b.from).cx - nodes.get(a.from).cx || nodes.get(a.to).cx - nodes.get(b.to).cx
      || nodes.get(a.from).cy - nodes.get(b.from).cy || nodes.get(a.to).cy - nodes.get(b.to).cy);
    for (const edge of turns) pathFor(edge);
  }

  function validateReadablePinnedGeometry() {
    if (workflow.schema_version !== 2) return;
    // Reserve absolute geometry at contested nodes before automatic routing,
    // independently of IDs. Unrelated routes retain their diagnostic ordering.
    for (const edge of workflow.edges) {
      if (!hasAbsoluteRoutePins(edge) || !nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      if (!workflow.edges.some(other => !hasAbsoluteRoutePins(other)
        && [edge.from, edge.to].some(id => id === other.from || id === other.to))) continue;
      validateReadableRouteControls(edge);
      pathFor(edge);
    }
    // Reserve clear straight automatic routes before ID-ordered bending edges so
    // a later edge cannot steal a corridor that already has one good straight path.
    // Fix probes use the same reservation policy as public compilation. A
    // verified labelAt replacement retains causal label-pin evidence even when
    // deleting that pin lets automatic routing recreate its collision.
    // Skip when an edge carries labelAt or labelSegment: straight-first would
    // reorder corridors and scramble placed-label conflict evidence.
    const hasLabelAtOrSegment = workflow.edges.some((edge) => (
      edge.labelAt !== undefined
      || edge.labelSegment !== undefined
    ));
    if (!hasLabelAtOrSegment) {
      // A same-lane branch can bypass a reserved vertical, but routing that
      // branch first can seal both approaches to a nested return.
      const vertical = edge => nodes.get(edge.from)?.col === nodes.get(edge.to)?.col;
      const edges = layoutFeedback.returnFan
        ? [...workflow.edges].sort((a, b) => Number(vertical(b)) - Number(vertical(a))) : workflow.edges;
      for (const edge of edges) {
        if (pathCache.has(edge) || !nodes.has(edge.from) || !nodes.has(edge.to)) continue;
        const plan = clearStraightAutomaticPlan(edge);
        if (!plan) continue;
        validateReadableRouteControls(edge);
        pathFor(edge, plan);
        if (plan.reverse) pathFor(plan.other, plan.reverse);
      }
    }
    // Keep the straight reservations centred. Fit local turns before spanning
    // drops, then work inward from the side with room for the outer wraps.
    if (layoutFeedback.parallelTracks) {
      const span = edge => Math.abs(nodes.get(edge.from).cy - nodes.get(edge.to).cy);
      const skipsColumn = edge => Math.abs(nodes.get(edge.from).col - nodes.get(edge.to).col) > 1;
      const pending = workflow.edges.filter(edge => !pathCache.has(edge) && independentAutomaticRoute(edge));
      pending.sort((a, b) => span(a) - span(b) || Number(skipsColumn(a)) - Number(skipsColumn(b))
        || nodes.get(b.to).cx - nodes.get(a.to).cx || nodes.get(b.from).cx - nodes.get(a.from).cx);
      for (const edge of pending) pathFor(edge);
    }
    // Routing order feedback: an automatic edge that an earlier automatic edge
    // forced into a shared corridor or crossing is planned first on a retry.
    for (const index of asArray(layoutFeedback.routeFirst)) {
      // Diagnostics name source indexes; the canonical edge order differs.
      const edge = workflow.edges.find((candidate) => sourceIndexes.edges.get(candidate) === index);
      if (!edge || !nodes.has(edge.from) || !nodes.has(edge.to) || !independentAutomaticRoute(edge)) continue;
      pathFor(edge);
    }
    // The inner skip and outer retry can share a card's top face.
    // Assign their ports from inside out, independent of edge IDs.
    for (const edge of layout.topTracks ?? []) pathFor(edge);
    // Reserve the paired turns around a branch before any of the
    // shorter drops can take the outside ports they need.
    const branchTracks = layoutFeedback.joinProbe?.branchTracks;
    if (branchTracks) {
      for (const edge of workflow.edges) if (branchTracks.get(edge.from)?.to === edge.to) pathFor(edge);
    }
    // The return needs the port between two departures on the same face.
    const innerArrivals = layoutFeedback.joinProbe?.innerArrivals;
    if (innerArrivals) {
      for (const edge of workflow.edges) if (innerArrivals.get(edge.from) === edge.to) pathFor(edge);
    }
    // If one sibling can rise straight to the join, the other's turn
    // must clear it before a longer drop comes across from the fork.
    for (const [join, exits] of layoutFeedback.joinProbe?.siblingReturns ?? []) {
      const returns = workflow.edges.filter(e => e.to === join && exits.includes(e.from));
      if (!returns.some(e => pathCache.get(e)?.points.length === 2)) continue;
      for (const edge of returns) pathFor(edge);
    }
    // A return rising between two adjacent outcomes can block the
    // shorter drop into its sibling. Reserve the drops before the fan.
    const drops = layoutFeedback.joinProbe?.drops;
    if (drops) {
      // Reserve the deepest drops first, then the rising arrivals from
      // below. The short turn must keep its port beside the longer one.
      const reserved = workflow.edges.filter(e => drops.has(e.to));
      reserved.sort((a, b) => nodes.get(b.to).cy - nodes.get(a.to).cy || nodes.get(a.to).cx - nodes.get(b.to).cx
        || nodes.get(b.from).cy - nodes.get(a.from).cy || nodes.get(a.from).cx - nodes.get(b.from).cx);
      for (const edge of reserved) pathFor(edge);
      // Reserve the outer turns before a shorter return can take a
      // middle slot on the join's bottom face.
      const joins = layoutFeedback.joinProbe.recoveryJoins;
      if (joins) {
        const returns = workflow.edges.filter(e => joins.has(e.to) && drops.has(e.from));
        returns.sort((a, b) => nodes.get(a.from).cx - nodes.get(b.from).cx);
        for (const edge of returns) pathFor(edge);
        // The upward turn into the outer join shares its source face
        // with the arriving main path. Leave the wider port for the turn.
        const bypass = layoutFeedback.joinProbe.bottomBypass;
        if (bypass?.outerJoin) {
          const turn = workflow.edges.find(e => e.from === bypass.to && e.to === bypass.outerJoin);
          if (turn) pathFor(turn);
        }
      }
    }
    for (const [target, { sources, branches, local }] of layoutFeedback.joinProbe?.sharedDrops ?? []) {
      // An upward alternative has to get past the shorter drops. Route
      // the inside branch first, then nest the failures from left to right.
      const rising = workflow.edges.filter(e => e.to === sources.at(-1) && branches.includes(e.from));
      rising.sort((a, b) => nodes.get(b.from).cx - nodes.get(a.from).cx);
      for (const edge of rising) pathFor(edge);
      const arrivals = workflow.edges.filter(e => e.to === target);
      arrivals.sort((a, b) => nodes.get(a.from).cx - nodes.get(b.from).cx);
      for (const edge of arrivals) pathFor(edge);
      // Reserve the inside turn back past the diamond before a later
      // terminal drop can take its port on the join.
      if (local) for (const edge of workflow.edges) if (edge.from === target) pathFor(edge);
    }
    if (layout.insetBottomTracks && !hasLabelAtOrSegment) reserveReturnTurns();
    // Nest the short exits next to the stack before longer branches take
    // their only clear approach. When nesting right-hand wraps, reserve
    // the innermost turn for the rightmost outcome at a fork.
    if (layout.stackExits.length > 1 && !layoutFeedback.canonicalStackExits) {
      const span = edge => Math.abs(nodes.get(edge.from).cy - nodes.get(edge.to).cy);
      const order = (a, b) => span(a) - span(b)
        || (layoutFeedback.nestStackExits ? nodes.get(b.to).cx - nodes.get(a.to).cx : 0);
      for (const edge of [...layout.stackExits].sort(order)) {
        validateReadableRouteControls(edge);
        pathFor(edge);
      }
    }
    for (const edge of workflow.edges) {
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
      validateReadableRouteControls(edge);
      const edgeName = workflowEdgeName(edge);
      const edgeIndex = sourceIndexes.edges.get(edge);
      if (Array.isArray(edge.labelAt)) {
        const rect = labelRectFor(edge, workflow.edges.indexOf(edge));
        if (rect && (rect.x < 0 || rect.y < 0)) {
          throwExplicitPinConflict(edge, 'viewBox-origin containment', {
            conflictingPins: [{
              edge: edgeName,
              field: 'labelAt',
              path: `/edges/${edgeIndex}/labelAt`,
              value: [...edge.labelAt],
            }],
            offendingRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            minimumCoordinate: 0,
          }, [verifiedLabelAtNudge(edge)]);
        }
      }
      const negativeViaIndex = asArray(edge.via).findIndex(([x, y]) => x < 0 || y < 0);
      const negativeRoutePin = negativeViaIndex >= 0
        ? {
            field: 'via',
            path: `/edges/${edgeIndex}/via/${negativeViaIndex}`,
            value: [...edge.via[negativeViaIndex]],
          }
        : edge.channelX < 0
          ? { field: 'channelX', path: `/edges/${edgeIndex}/channelX`, value: edge.channelX }
          : edge.channelY < 0
            ? { field: 'channelY', path: `/edges/${edgeIndex}/channelY`, value: edge.channelY }
            : null;
      if (negativeRoutePin) {
        throwExplicitPinConflict(edge, 'viewBox-origin containment', {
          conflictingPins: [{ edge: edgeName, ...negativeRoutePin }],
          minimumCoordinate: 0,
        }, [
          verifiedAutomaticRouteFix(edge),
          verifiedAutomaticRouteFix(edge, { clearSides: true }),
        ]);
      }
      const hasPinnedRoute = hasAbsoluteRoutePins(edge);
      const points = pathFor(edge).points;
      if (hasPinnedRoute) {
        const invalidPointIndex = points.findIndex((point) => (
          !Array.isArray(point) || point.length !== 2 || !isFinitePoint(...point)
        ));
        if (invalidPointIndex !== -1) {
          const alternatives = verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, 'finite route coordinates', {
            conflictingPins: alternatives.conflictingPins,
            pointIndex: invalidPointIndex,
            point: points[invalidPointIndex],
          }, alternatives.supportedFixes);
        }
        for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex += 1) {
          const start = points[segmentIndex];
          const end = points[segmentIndex + 1];
          const dx = Math.abs(end[0] - start[0]);
          const dy = Math.abs(end[1] - start[1]);
          if (dx <= 0.0001 && dy <= 0.0001) {
            const duplicateFix = Array.isArray(edge.via) && edge.via.length
              ? verifiedEdgeFix(
                edge,
                `remove duplicate via[${Math.min(segmentIndex, edge.via.length - 1)}] and keep the remaining authored pins unchanged`,
                (candidate) => candidate.via.splice(Math.min(segmentIndex, candidate.via.length - 1), 1),
              )
              : verifiedAutomaticRouteFix(edge);
            const alternatives = Array.isArray(edge.via)
              ? null
              : verifiedRouteGeometryPinAlternatives(edge);
            throwExplicitPinConflict(edge, 'non-zero route segments', {
              conflictingPins: alternatives?.conflictingPins
                || [authoredPinEvidence(edge, 'via')],
              segmentIndex,
              from: start,
              to: end,
            }, alternatives?.supportedFixes || [duplicateFix]);
          }
          if (dx > 0.0001 && dy > 0.0001) {
            const alternatives = verifiedRouteGeometryPinAlternatives(edge);
            throwExplicitPinConflict(edge, 'orthogonal route segments', {
              conflictingPins: alternatives.conflictingPins,
              segmentIndex,
              from: start,
              to: end,
            }, alternatives.supportedFixes);
          }
          const endpoint = segmentIndex === 0 || segmentIndex === points.length - 2;
          const minimumPx = points.length === 2 ? 28 : endpoint ? 8 : 16;
          const lengthPx = dx + dy;
          if (lengthPx + 0.0001 < minimumPx) {
            const alternatives = verifiedRouteGeometryPinAlternatives(edge);
            throwExplicitPinConflict(edge, endpoint ? '8px endpoint stub clearance' : '16px interior turn clearance', {
              conflictingPins: alternatives.conflictingPins,
              segmentIndex,
              position: segmentIndex === 0 ? 'source-stub' : segmentIndex === points.length - 2 ? 'target-stub' : 'interior',
              from: start,
              to: end,
              lengthPx,
              minimumPx,
            }, alternatives.supportedFixes);
          }
        }
        const { fromSide, toSide } = edgeSides(edge);
        if (Array.isArray(edge.via)) {
          const missingChannelPins = presentChannelPins(edge).filter((field) => (
            !routeContainsChannelPin(points, field, edge[field])
          ));
          if (missingChannelPins.length) {
            const candidateFields = ['via', ...missingChannelPins];
            const alternatives = verifiedPinRemovalAlternatives(
              edge,
              candidateFields,
              'and replan the remaining explicit route assertions',
            );
            throwExplicitPinConflict(edge, 'channel pin preservation', {
              route: edge.route || 'auto',
              conflictingPins: conflictPinsFromRemovalSets(
                edge,
                alternatives.removalSets,
                candidateFields,
              ),
              points: points.map((point) => [...point]),
            }, alternatives.supportedFixes);
          }
        }
        if (edge.route
          && edge.route !== 'auto'
          && !routeMatchesPresetFamily(
            edge.route,
            points,
            nodes.get(edge.from),
            nodes.get(edge.to),
          )) {
          const authoredEdgeIndex = workflow.edges.indexOf(edge);
          const alternatives = verifiedPinReferenceAlternatives([
            { edge, edgeIndex: authoredEdgeIndex, field: 'route' },
            ...presentRouteGeometryFields(edge)
              .map((field) => ({ edge, edgeIndex: authoredEdgeIndex, field })),
          ], 'and keep the remaining verified route assertions');
          throwExplicitPinConflict(edge, 'route preset compatibility', {
            route: edge.route,
            conflictingPins: alternatives.conflictingPins,
            points: points.map((point) => [...point]),
          }, alternatives.supportedFixes);
        }
        if (!routeHonorsEndpointSides(points, fromSide, toSide)) {
          const mismatchedSideFields = [
            ...(edge.fromSide && edge.fromSide !== 'auto'
              && !endpointSideIsHonored(points, fromSide, 'source') ? ['fromSide'] : []),
            ...(edge.toSide && edge.toSide !== 'auto'
              && !endpointSideIsHonored(points, toSide, 'target') ? ['toSide'] : []),
          ];
          const candidateFields = [
            ...mismatchedSideFields,
            ...presentRouteGeometryFields(edge),
          ];
          const alternatives = verifiedPinRemovalAlternatives(
            edge,
            candidateFields,
            'and replan the remaining explicit pins',
          );
          throwExplicitPinConflict(edge, 'perpendicular endpoint-side direction', {
            conflictingPins: conflictPinsFromRemovalSets(
              edge,
              alternatives.removalSets,
              candidateFields,
            ),
            points: points.map((point) => [...point]),
            fromSide,
            toSide,
          }, alternatives.supportedFixes);
        }
        const nodeCollision = firstRouteNodeCollision(edge, points);
        if (nodeCollision) {
          const alternatives = verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, 'node clearance', {
            conflictingPins: alternatives.conflictingPins,
            ...nodeCollision,
          }, alternatives.supportedFixes);
        }
        const legendObstacle = workflowLegendRects().find((rect) => points.slice(0, -1).some((point, index) => (
          segmentIntersectsRect({ start: point, end: points[index + 1] }, rect)
        )));
        if (legendObstacle) {
          const alternatives = verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, 'legend clearance', {
            conflictingPins: alternatives.conflictingPins,
            points: points.map((point) => [...point]),
            legendObstacle,
          }, alternatives.supportedFixes);
        }
        const compositionObstacle = workflowSceneLabelObstacles().find((rect) => (
          points.slice(0, -1).some((point, index) => (
            segmentIntersectsRect({ start: point, end: points[index + 1] }, rect)
          ))
        ));
        if (compositionObstacle) {
          const alternatives = verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, 'lane/phase/group label clearance', {
            conflictingPins: alternatives.conflictingPins,
            points: points.map((point) => [...point]),
            compositionObstacle,
          }, alternatives.supportedFixes);
        }
        const [frameRun] = collectBorderRuns({
          routedRelations: [{ points }],
          frames: workflowCompositionFrames(),
        });
        if (frameRun) {
          const alternatives = verifiedRouteGeometryPinAlternatives(edge);
          throwExplicitPinConflict(edge, 'structural-frame border clearance', {
            conflictingPins: alternatives.conflictingPins,
            points: points.map((point) => [...point]),
            frame: frameRun.frame?.id ?? frameRun.frameIndex,
            side: frameRun.side,
            overlapLengthPx: frameRun.overlapLength,
          }, alternatives.supportedFixes);
        }
      }

      if (edge.labelAt) {
        const rect = labelRectFor(edge, workflow.edges.indexOf(edge));
        const obstacle = rect && [...nodes.values()].find((node) => rectsOverlap(rect, node, -2));
        if (obstacle) {
          throwExplicitPinConflict(edge, 'edge-label node clearance', {
            conflictingPins: [authoredPinEvidence(edge, 'labelAt')],
            labelAt: [...edge.labelAt],
            labelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            obstacleNode: obstacle.id,
          }, [verifiedEdgeFix(
            edge,
            'remove labelAt so readable-v2 can use its verified automatic label placement',
            (candidate) => { delete candidate.labelAt; },
          )]);
        }
        const legendObstacle = rect && workflowLegendRects().find((legendRect) => (
          rectsOverlap(rect, legendRect)
        ));
        if (legendObstacle) {
          throwExplicitPinConflict(edge, 'edge-label legend clearance', {
            conflictingPins: [authoredPinEvidence(edge, 'labelAt')],
            labelAt: [...edge.labelAt],
            labelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            legendObstacle,
          }, [verifiedEdgeFix(
            edge,
            'remove labelAt so readable-v2 can use its verified automatic label placement',
            (candidate) => { delete candidate.labelAt; },
          )]);
        }
        const compositionObstacle = rect && workflowSceneLabelObstacles().find((candidate) => (
          rectsOverlap(rect, candidate)
        ));
        if (compositionObstacle) {
          throwExplicitPinConflict(edge, 'edge-label lane/phase/group clearance', {
            conflictingPins: [authoredPinEvidence(edge, 'labelAt')],
            labelAt: [...edge.labelAt],
            labelRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            compositionObstacle,
          }, [verifiedEdgeFix(
            edge,
            `remove labelAt from edge "${workflowEdgeName(edge)}" so readable-v2 can use its verified automatic label placement`,
            (candidate) => { delete candidate.labelAt; },
          )]);
        }
      }
    }
    settleLabelSlides();
    validateReadablePairwisePinConflicts();
  }

  return {
    validateReadablePinnedGeometry, verifiedEdgeFix, verifiedPinRemovalAlternatives,
    conflictPinsFromRemovalSets, throwExplicitPinConflict,
    classifyFailedAutomaticCandidatePins,
  };
}
