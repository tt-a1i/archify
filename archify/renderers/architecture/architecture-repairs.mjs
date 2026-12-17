import { rendererEnv } from '../shared/renderer-context.mjs';
import { rectContains } from './architecture-boundaries.mjs';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { renderDiagramHtml } from '../shared/cli.mjs';
import { recordDiagnostic, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addCardBackedLabelRepair, addCardBackedSublabelRepair,
  addEndpointReferenceRepairs, addEndpointSideRepair, addReferenceBundles, addVerifiedSceneRepair,
  applyRepairChanges, canProbeSceneRepairs, endpointReferenceSearch, oneEditAway, referenceProbe,
  groupedReferenceDiagnostics } from '../shared/reference-repair.mjs';
import { frameEnclosureCandidates } from './automatic-placement-candidates.mjs';
import { connectionLabelBoxAt, hasAuthoredLabelPlacement } from './routing.mjs';
import { asArray, rectsOverlap } from '../shared/geometry.mjs';

const maxLegacyRepairComponents = 40;
const maxLegacyRepairConnections = 64;

const capacityFields = new Map([
  ['architecture/component-label-overflow', 'label'],
  ['architecture/component-sublabel-overflow', 'sublabel'],
  ['architecture/component-tag-overflow', 'tag'],
  ['architecture/component-text-height', 'size'],
]);

export function validateWithRepairs({
  arch, compiled, template, sourceEvidence, layoutJsonMode, compileArchitecture,
}) {
  const LABEL_CONFLICTS = new Set([
    'architecture/connection-label-overlap', 'architecture/boundary-connection-label-overlap',
    'composition/label-gap', 'composition/label-route-clearance', 'composition/label-canvas-containment',
    'composition/label-arrowhead-mask', 'composition/label-route-ownership',
  ]);

  function addVerifiedLabelAnchorRelease(error, original) {
    const diagnostics = error.archifyDiagnostics;
    if (!diagnostics?.length || !diagnostics.every(({ code }) => LABEL_CONFLICTS.has(code))) return;
    const conflicting = new Set();
    for (const { subject } of diagnostics) {
      // A route that passes under someone else's label is not a label conflict
      // for the relationship whose shaft is obscured.
      if (subject.collection !== 'connections') continue;
      const connection = arch.connections[subject.index];
      if (connection?.labelAt !== undefined
        && ['labelDx', 'labelDy', 'labelSegment'].every(field => connection[field] === undefined)) {
        conflicting.add(subject.index);
      }
    }
    const maxAnchorsToRelease = 6;
    if (!conflicting.size || conflicting.size > maxAnchorsToRelease) return;
    const connections = arch.connections.map((connection, i) => {
      if (!conflicting.has(i)) return connection;
      const { labelAt, ...released } = connection;
      return released;
    });
    const diagram = { ...arch, connections };
    const verified = withIsolatedDiagnosticRecording(() => {
      try {
        const candidate = compileArchitecture(diagram, { discoverFixes: false });
        if (!candidate.verifyLabelAnchorRelease(original)) return false;
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          template, diagramType: 'architecture', meta: diagram.meta, cards: diagram.cards,
          sourceEvidence, diagram, svg: candidate.renderSvg(),
        }));
        return checked.ok && checked.composition.metrics.desktopReadabilityIssues === 0
          && checked.composition.metrics.viewportHeightIssues === 0
          && !checked.composition.issues.some(({ code, labelRelationship }) =>
            code === 'composition/label-arrowhead-mask'
            || (code === 'composition/label-route-ownership' && conflicting.has(labelRelationship?.collectionIndex)));
      } catch (candidateError) {
        if (!candidateError.archifyDiagnostics?.length) throw candidateError;
        return false;
      }
    });
    if (!verified) return;
    const primary = diagnostics.find(({ subject }) => conflicting.has(subject.index));
    const changes = [...conflicting].sort((a, b) => a - b)
      .map(index => ({ op: 'remove', path: `/connections/${index}/labelAt` }));
    primary.evidence.verifiedRepair = {
      kind: 'optional-release-conflicting-label-anchors',
      scope: 'complete-architecture-compile',
      changes,
    };
    primary.subject.path = `/connections/${primary.subject.index}/labelAt`;
    const previous = `If the label position is optional, remove labelAt from connections[${primary.subject.index}] and validate again.`;
    primary.supportedFixes = primary.supportedFixes.filter(fix => fix !== previous);
    primary.supportedFixes.unshift(
      `if those connection label anchors are flexible, apply evidence.verifiedRepair together (remove ${changes.map(({ path }) => path).join(', ')}) to allow automatic label placement while preserving nodes, route settings, sides, and remaining anchors`,
    );
  }

  function frameRepairChanges(original, proposal) {
    const sides = asArray(proposal.connections).flatMap((connection, index) => {
      const before = original.connections[index];
      if (before.from !== before.to) return [];
      return ['fromSide', 'toSide'].filter(field => before[field] !== undefined && connection[field] === undefined)
        .map(field => ({ op: 'remove', path: `/connections/${index}/${field}` }));
    });
    const positions = proposal.components.flatMap(({ pos }, index) =>
      pos.some((coordinate, axis) => coordinate !== original.components[index].pos[axis])
        ? [{ op: 'replace', path: `/components/${index}/pos`, value: pos }]
        : []);
    const anchors = asArray(proposal.connections).flatMap(({ labelAt }, index) => {
      const before = original.connections[index].labelAt;
      if (JSON.stringify(labelAt) === JSON.stringify(before)) return [];
      const path = `/connections/${index}/labelAt`;
      if (labelAt === undefined) return [{ op: 'remove', path }];
      return [{ op: before === undefined ? 'add' : 'replace', path, value: labelAt }];
    });
    return [...sides, ...positions, ...anchors];
  }

  function applyFrameRepairChanges(original, changes) {
    // Spreading the components retains any resolved brand marks.
    const diagram = {
      ...original,
      components: original.components.map(component => ({ ...component })),
      ...(original.connections && { connections: original.connections.map(connection => ({ ...connection })) }),
    };
    applyRepairChanges(diagram, changes);
    return diagram;
  }

  function* frameRepairPlacements(boxes, enclosures, alignMembers) {
    const frames = new Set(enclosures.map(({ frame }) => frame));
    if (alignMembers) {
      for (const frame of frames) {
        const members = [...new Set(frame.wraps)];
        for (const id of members) {
          const box = boxes.get(id);
          for (const peer of members) {
            if (peer === id) continue;
            for (const axis of ['x', 'y']) {
              const coordinate = boxes.get(peer)[axis];
              if (coordinate === box[axis]) continue;
              const aligned = { ...box, [axis]: coordinate };
              if ([...boxes.values()].every(other => other === box || !rectsOverlap(aligned, other, 12))) {
                yield new Map(boxes).set(id, aligned);
              }
            }
          }
        }
      }
    }

    yield* frameEnclosureCandidates(boxes, enclosures);
    for (const frame of frames) {
      const outsiders = enclosures.filter(enclosure => enclosure.frame === frame).map(({ box }) => box);
      for (const { axis, perpendicular, extent, perpendicularExtent } of [
        { axis: 'x', perpendicular: 'y', extent: 'width', perpendicularExtent: 'height' },
        { axis: 'y', perpendicular: 'x', extent: 'height', perpendicularExtent: 'width' },
      ]) {
        const groups = [outsiders, ...outsiders.map(seed => [...boxes.values()].filter(box =>
          !frame.wraps.includes(box.id)
          && Math.abs(box[perpendicular] - seed[perpendicular]) < Math.min(box[perpendicularExtent], seed[perpendicularExtent]) / 2))];
        for (const group of groups) {
          const start = Math.min(...group.map(box => box[axis]));
          const end = Math.max(...group.map(box => box[axis] + box[extent]));
          const deltas = [frame[axis] + frame[extent] + 24 - start, frame[axis] - 24 - end];
          for (const delta of deltas) {
            const translated = group.map(box => ({ ...box, [axis]: box[axis] + delta }));
            if (translated.some(box => box[axis] < 0 || [...boxes.values()].some(other =>
              !group.includes(other) && rectsOverlap(box, other, 12)))) continue;
            const moved = new Map(boxes);
            for (const box of translated) moved.set(box.id, box);
            yield moved;
          }
        }
      }
    }
  }

  function labelConflictIndices(diagnostics) {
    return new Set(diagnostics.filter(({ code }) => LABEL_CONFLICTS.has(code)).map(diagnostic =>
      diagnostic.labelRelationship?.collectionIndex ?? diagnostic.subject?.index));
  }

  function* frameRepairGutters(diagram, boxes, indices) {
    for (const index of indices) {
      const relation = diagram.connections?.[index];
      if (!relation?.label || hasAuthoredLabelPlacement(relation)) continue;
      const from = boxes.get(relation.from);
      const to = boxes.get(relation.to);
      if (!from || !to || from === to) continue;
      const [left, right] = from.x <= to.x ? [from, to] : [to, from];
      const gap = right.x - left.x - left.width;
      const extra = Math.ceil(connectionLabelBoxAt(relation, [0, 0]).width + 28 - gap);
      if (gap < 0 || extra <= 0) continue;
      for (const { moves, dx } of [
        { moves: component => component.id === left.id, dx: -extra },
        { moves: component => component.pos[0] >= right.x, dx: extra },
        { moves: component => component.id === right.id, dx: extra },
      ]) {
        const components = diagram.components.map(component => moves(component)
          ? { ...component, pos: [component.pos[0] + dx, component.pos[1]] }
          : component);
        if (components.every(({ pos }) => pos[0] >= 0)) yield { ...diagram, components };
      }
    }
  }

  function frameRepairLabelPlacement(candidate, diagnostics, {
    allAutomatic = false, releaseAnchors = true, freezeAffected = false,
  } = {}) {
    const affected = labelConflictIndices(diagnostics);
    const labels = new Map(candidate.compiled.finishedLabels().map(label => [label.relationIndex, label]));
    const before = new Map(candidate.compiled.composition.labels.map(label => [label.relationIndex, label]));
    const connections = asArray(candidate.diagram.connections).map((connection, index) => {
      if (affected.has(index) && releaseAnchors && connection.labelAt !== undefined
          && ['labelDx', 'labelDy', 'labelSegment'].every(field => connection[field] === undefined)) {
        const { labelAt, ...released } = connection;
        return released;
      }
      if (!(allAutomatic || affected.has(index)) || hasAuthoredLabelPlacement(connection)) return connection;
      const label = labels.get(index);
      const previous = before.get(index);
      return label && previous && (freezeAffected || label.lx !== previous.lx || label.ly !== previous.ly)
        ? { ...connection, labelAt: [label.lx, label.ly] } : connection;
    });
    return connections.some((connection, index) => connection !== candidate.diagram.connections[index])
      ? { ...candidate.diagram, connections } : null;
  }

  function canProbeFrameRepair(diagram) {
    return (rendererEnv().ARCHIFY_QUALITY_PROFILE || diagram.meta?.quality_profile) === 'showcase'
      && diagram.boundaries?.length && diagram.components.length <= maxLegacyRepairComponents
      && asArray(diagram.connections).length <= maxLegacyRepairConnections
      && diagram.components.every(component => Array.isArray(component.pos));
  }

  function probeFrameRepair(error, baseline) {
    if (!canProbeFrameRepair(arch)) return;
    const diagnostics = error.archifyDiagnostics ?? [];
    const target = diagnostics.find(({ code }) => code === 'layout/boundary-encloses-non-member');
    if (!target) return;
    const loops = diagnostics.filter(({ code }) => code === 'layout/self-loop-ports');
    const loop = loops[0];
    const loopIndex = loop?.subject.index;
    const relationships = asArray(arch.connections);
    const loopRelationship = relationships[loopIndex];
    const shortSegments = diagnostics.filter(({ code, subject }) => code === 'composition/short-interior-segment'
      && subject.collection === 'connections' && subject.index === loopIndex);
    if (loops.length > 1 || (loop && (!loopRelationship || loopRelationship.from !== loopRelationship.to
      || shortSegments.length !== 1))) return;
    if (!diagnostics.every(diagnostic => diagnostic.code === target.code || LABEL_CONFLICTS.has(diagnostic.code)
      || diagnostic === loop || (loop && diagnostic === shortSegments[0]))) return;

    const maxFrameRepairBuilds = 24;
    const maxFrameRepairDepth = 3;
    const maxInlineRepairChanges = 8;
    let remainingBuilds = maxFrameRepairBuilds;
    const tried = new Set();
    const onlyLabelConflicts = (candidate) => candidate?.diagnostics.length
      && candidate.diagnostics.every(({ code }) => LABEL_CONFLICTS.has(code));

    function evaluate(proposal) {
      if (!remainingBuilds) return null;
      const changes = frameRepairChanges(arch, proposal);
      const key = JSON.stringify(changes);
      if (!changes.length || tried.has(key)) return null;
      tried.add(key);
      remainingBuilds -= 1;

      // Every candidate is the exact patch applied to a fresh copy of the original.
      const diagram = applyFrameRepairChanges(arch, changes);
      return withIsolatedDiagnosticRecording(() => {
        try {
          const compiled = compileArchitecture(diagram, { discoverFixes: false });
          const result = { diagram, compiled, changes, diagnostics: compiled.repairDiagnostics() };
          if (result.diagnostics.length || !compiled.frameRepairSceneFits(baseline.composition)) return result;
          const checked = checkRenderOutputHtml(renderDiagramHtml({
            template, diagramType: 'architecture', meta: diagram.meta, cards: diagram.cards,
            sourceEvidence, diagram, svg: compiled.renderSvg(),
          }));
          const { metrics, issues } = checked.composition;
          result.diagnostics = issues;
          result.verified = checked.ok && metrics.desktopReadabilityIssues === 0
            && metrics.viewportHeightIssues === 0 && issues.length === 0;
          return result;
        } catch (candidateError) {
          if (!candidateError.archifyDiagnostics?.length) throw candidateError;
          return null;
        }
      }, { capture: true });
    }

    function accept(candidate) {
      if (!candidate?.verified) return false;
      const { changes } = candidate;
      target.evidence.verifiedRepair = {
        kind: 'optional-boundary-component-placement',
        scope: 'complete-architecture-compile',
        changes,
      };
      const instructions = changes.length <= maxInlineRepairChanges
        ? `apply these edits together: ${changes.map(({ op, path, value }) =>
          op === 'remove' ? `remove ${path}` : `set ${path} to ${JSON.stringify(value)}`).join(', ')}`
        : 'run `validate architecture <input> --quality showcase --json` and apply the edits in evidence.verifiedRepair together';
      target.supportedFixes.push(`If the listed positions, label anchors, and loop sides are flexible, ${instructions}`);
      return true;
    }

    let start = { diagram: arch, compiled: baseline };
    if (loop) {
      const connections = relationships.map((connection, index) => {
        if (index !== loopIndex) return connection;
        const { fromSide, toSide, ...unpinLoop } = connection;
        return unpinLoop;
      });
      start = evaluate({ ...arch, connections });
      if (!start) return;
    }

    for (let depth = 1; depth <= maxFrameRepairDepth && remainingBuilds; depth += 1) {
      const { diagram, compiled } = start;
      const { boxes } = compiled.composition;
      const enclosures = compiled.enclosures();
      const placements = [...frameRepairPlacements(boxes, enclosures, Boolean(loop))]
        .map(moved => ({ moved, predicted: compiled.predictedEnclosures(moved) }))
        .sort((a, b) => a.predicted - b.predicted);
      let best;
      for (const { moved } of placements) {
        if (!remainingBuilds) break;
        const components = diagram.components.map(component => {
          const { x, y } = moved.get(component.id);
          return { ...component, pos: [x, y] };
        });
        const candidate = evaluate({ ...diagram, components });
        if (accept(candidate)) return;
        if (!candidate) continue;

        const enclosed = candidate.compiled.enclosures().length;
        if (!enclosed && onlyLabelConflicts(candidate)) {
          const indices = new Set([...labelConflictIndices(candidate.diagnostics), ...labelConflictIndices(diagnostics)]);
          if (depth < maxFrameRepairDepth) {
            for (const gutter of frameRepairGutters(candidate.diagram, moved, indices)) {
              const opened = evaluate(gutter);
              if (accept(opened)) return;
              if (loop && onlyLabelConflicts(opened)) {
                const anchored = frameRepairLabelPlacement(opened, opened.diagnostics, { releaseAnchors: false, freezeAffected: true });
                if (anchored && accept(evaluate(anchored))) return;
              }
            }
          }
          for (const allAutomatic of [false, true]) {
            const anchored = frameRepairLabelPlacement(candidate, candidate.diagnostics, { allAutomatic });
            if (anchored && accept(evaluate(anchored))) return;
          }
        }
        if (enclosed && enclosed < enclosures.length && (!best || enclosed < best.enclosed
          || (enclosed === best.enclosed && candidate.diagnostics.length < best.diagnostics.length))) {
          best = { ...candidate, enclosed };
        }
      }
      if (!best) break;
      start = best;
    }
  }

  function compileRepairCandidate(candidate, options) {
    const proposal = compileArchitecture(candidate, options);
    proposal.validateArchitecture();
    return proposal;
  }

  function preservesFrameClearance(proposal) {
    // An authored scene may already cut through an unrelated card. A repair
    // cannot introduce such a cut or a new implied frame membership.
    const before = compiled.composition;
    const after = proposal.composition;
    return after.titles.boundaries.every((frame, index) => {
      const oldFrame = before.titles.boundaries[index];
      return [...after.boxes.values()].every(box => {
        if (frame.wraps.includes(box.id) || !rectsOverlap(frame, box)) return true;
        const oldBox = before.boxes.get(box.id);
        return oldFrame && rectsOverlap(oldFrame, oldBox)
          && (!rectContains(frame, box) || rectContains(oldFrame, oldBox));
      });
    });
  }

  function authoredPositionChange(id, value) {
    const index = arch.components.findIndex(component => component.id === id);
    if (!Array.isArray(arch.components[index]?.pos)
      || asArray(arch.connections).some(edge => (edge.from === id || edge.to === id) && Object.hasOwn(edge, 'via'))) return null;
    return { op: 'replace', path: `/components/${index}/pos`, value };
  }

  function verifyGeometryRepair(changes, options) {
    const probe = referenceProbe(arch, 'connections', compileRepairCandidate, {
      ...options, preserveOwnBends: true, verifyCompiled: preservesFrameClearance,
    });
    return probe(changes, applyRepairChanges);
  }

  function addJointOverlapRepair(errors, proposedMove, options) {
    const maxJointOverlapErrors = 4;
    const maxJointOverlapAssignmentsToProbe = 2;
    if (errors.length < 1 || errors.length > maxJointOverlapErrors
      || !errors.every(diagnostic => diagnostic.code === 'layout/component-overlap' && proposedMove.has(diagnostic))) return;
    const subjectIndices = errors.map(({ subject }) => arch.components.findIndex(component => component.id === subject.nodeId));
    if (subjectIndices.some(index => index < 0)) return;
    const perError = errors.map(diagnostic =>
      proposedMove.get(diagnostic).map(({ box, pos }) => authoredPositionChange(box.id, pos)).filter(Boolean));
    if (perError.some(choices => !choices.length)) return;

    const assignments = [];
    const seenKeys = new Set();
    const buildAssignments = (errorIndex, current) => {
      if (errorIndex === perError.length) {
        const edits = [...current.values()];
        const key = JSON.stringify(edits);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          assignments.push(edits);
        }
        return;
      }
      for (const change of perError[errorIndex]) {
        const existing = current.get(change.path);
        if (existing && (existing.value[0] !== change.value[0] || existing.value[1] !== change.value[1])) continue;
        const next = new Map(current);
        next.set(change.path, change);
        buildAssignments(errorIndex + 1, next);
      }
    };
    buildAssignments(0, new Map());
    assignments.sort((a, b) => a.length - b.length);
    const probe = referenceProbe(arch, 'connections', compileRepairCandidate, {
      ...options, preserveOwnBends: true, verifyCompiled: preservesFrameClearance,
    });
    for (const edits of assignments.slice(0, maxJointOverlapAssignmentsToProbe)) {
      if (!probe(edits, applyRepairChanges)) continue;
      errors.forEach((diagnostic, index) => {
        const subjectIndex = subjectIndices[index];
        diagnostic.subject.path = `/components/${subjectIndex}${Array.isArray(arch.components[subjectIndex]?.pos) ? '/pos' : ''}`;
      });
      addVerifiedSceneRepair(arch, errors, {
        kind: 'optional-component-position', changes: edits, condition: 'If the component positions are flexible, ',
      });
      return;
    }
  }

  function addDirectLabelGapRepair(errors, options) {
    if (errors.length !== 1 || errors[0].code !== 'composition/label-gap'
      || arch.layout?.mode) return;
    const [diagnostic] = errors;
    const { index } = diagnostic.subject;
    const { from, to } = arch.connections[index];
    const { points } = compiled.endpointRoute(index);
    if (points.length !== 2) return;
    const [start, end] = points;
    const dx = end[0] - start[0], dy = end[1] - start[1];
    const labelGapAxisTolerance = 0.0001;
    const axis = Math.abs(dy) < labelGapAxisTolerance && Math.abs(dx) >= labelGapAxisTolerance ? 0
      : Math.abs(dx) < labelGapAxisTolerance && Math.abs(dy) >= labelGapAxisTolerance ? 1 : -1;
    if (axis < 0) return;
    const id = end[axis] > start[axis] ? to : from;
    const pos = arch.components.find(component => component.id === id)?.pos;
    if (!Array.isArray(pos)) return;
    const { minimumGapPx, clearGapPx } = diagnostic.evidence;
    const value = [...pos];
    value[axis] += Math.ceil(minimumGapPx - clearGapPx);
    const change = authoredPositionChange(id, value);
    if (!change || !verifyGeometryRepair([change], options)) return;
    diagnostic.subject.path = `/connections/${index}/label`;
    addVerifiedSceneRepair(arch, errors, {
      kind: 'optional-component-position', changes: [change], condition: 'If the component positions are flexible, ',
    });
  }

  function addFixedLegendHeightRepair(diagnostic, { height, offersHeight }, options) {
    const [width, oldHeight] = arch.meta.viewBox;
    if (!offersHeight || !Number.isFinite(height) || height <= oldHeight) return;
    const changes = [{ op: 'replace', path: '/meta/viewBox', value: [width, height] }];
    if (!verifyGeometryRepair(changes, { ...options, hasVisibleLegend: true })) return;
    addVerifiedSceneRepair(arch, [diagnostic], {
      kind: 'optional-viewbox-size', changes, condition: 'If the canvas can grow, ',
    });
  }

  function addComponentSizeRepair(diagnostics, options) {
    const errors = diagnostics.filter(({ severity }) => severity === 'error');
    if (!errors.length || !errors.every(({ code }) => capacityFields.has(code))) return;
    const byId = new Map();
    for (const diagnostic of errors) {
      const { nodeId } = diagnostic.subject;
      if (!nodeId) return;
      if (!byId.has(nodeId)) byId.set(nodeId, []);
      byId.get(nodeId).push(diagnostic);
    }
    const indices = new Map();
    for (const [index, component] of arch.components.entries()) {
      if (!byId.has(component.id)) continue;
      if (indices.has(component.id)) return;
      indices.set(component.id, index);
    }
    if (indices.size !== byId.size) return;

    for (const { code, subject } of errors) {
      subject.path = `/components/${indices.get(subject.nodeId)}/${capacityFields.get(code)}`;
    }

    const maxSizeRepairProbes = 8;
    const probe = referenceProbe(arch, 'connections', compileRepairCandidate, {
      ...options, preserveOwnBends: true, verifyCompiled: preservesFrameClearance, maxProbes: maxSizeRepairProbes,
    });
    const verifyReference = changes => probe(changes, applyRepairChanges);
    if ([...indices.values()].every(index => Array.isArray(arch.components[index].size))) {
      const changes = [...indices].map(([id, index]) => ({
        op: 'replace', path: `/components/${index}/size`,
        value: compiled.componentCapacitySize(index, byId.get(id).some(({ code }) => capacityFields.get(code) === 'size')),
      }));
      if (changes.every(({ value }) => value) && verifyReference(changes)) {
        addVerifiedSceneRepair(arch, errors, {
          kind: 'optional-component-size', changes, condition: 'If the authored component sizes are flexible, ',
        });
        return;
      }
    }

    const field = capacityFields.get(errors[0].code);
    if ((field !== 'label' && field !== 'sublabel') || !errors.every(({ code }) => capacityFields.get(code) === field)) return;
    if (field === 'label') {
      // The full candidate compile checks whether the ID fits the card.
      addCardBackedLabelRepair(arch, 'components', errors, { role: 'component', fits: () => true, verifyReference });
    } else {
      addCardBackedSublabelRepair(arch, 'components', errors, { role: 'component', verifyReference });
    }
  }

  function addComponentBoundsRepair(diagnostics, options) {
    const errors = diagnostics.filter(({ severity }) => severity === 'error');
    if (!errors.length || !errors.every(({ code, subject }) => code === 'layout/component-out-of-bounds'
      || (code === 'layout/boundary-out-of-bounds' && subject.path))) return;
    const overflowsOrigin = errors.some(({ evidence: { overflow } }) => overflow.left > 0 || overflow.top > 0);
    const overflowsFarEdge = errors.some(({ evidence: { overflow } }) => overflow.right > 0 || overflow.bottom > 0);
    if (overflowsOrigin === overflowsFarEdge || (overflowsOrigin && errors.some(({ code }) => code === 'layout/boundary-out-of-bounds'))) return;

    const indices = errors.map(({ code, subject }) => code === 'layout/component-out-of-bounds'
      ? arch.components.findIndex(component => component.id === subject.nodeId) : null);
    if (indices.includes(-1)) return;
    let changes;
    if (overflowsFarEdge) {
      if (!Array.isArray(arch.meta?.viewBox)) return;
      const [width, height] = arch.meta.viewBox;
      const bounds = errors.map(({ evidence }) => evidence.bounds);
      changes = [{ op: 'replace', path: '/meta/viewBox', value: [
        Math.max(width, ...bounds.map(box => Math.ceil(box.x + box.width))),
        Math.max(height, ...bounds.map(box => Math.ceil(box.y + box.height))),
      ] }];
    } else {
      if (arch.layout?.mode && arch.layout.mode !== 'free') return;
      const connections = asArray(arch.connections);
      changes = [];
      for (const index of [...new Set(indices)].sort((a, b) => a - b)) {
        const { id, pos } = arch.components[index];
        if (!Array.isArray(pos) || connections.some(edge => (edge.from === id || edge.to === id) && edge.via?.length)) return;
        changes.push({ op: 'replace', path: `/components/${index}/pos`, value: pos.map(value => Math.max(0, value)) });
      }
    }

    if (!verifyGeometryRepair(changes, options)) return;
    for (const [index, diagnostic] of errors.entries()) {
      if (indices[index] !== null) {
        diagnostic.subject.path = `/components/${indices[index]}${overflowsOrigin ? '/pos' : ''}`;
      }
    }
    addVerifiedSceneRepair(arch, diagnostics, {
      kind: overflowsFarEdge ? 'optional-viewbox-size' : 'optional-component-position', changes,
      condition: overflowsFarEdge ? 'If the canvas can grow, ' : 'If the component positions are flexible, ',
      affected: errors,
    });
  }

  function addReferenceRepairs(diagnostics) {
    if (!diagnostics.some(({ code }) => code === 'architecture/unknown-endpoint' || code === 'architecture/unknown-boundary-member')) return;
    const search = endpointReferenceSearch(arch, 'components');
    const { ids, repairSearchSkipped } = search;
    const verifyReference = referenceProbe(arch, 'connections', compileRepairCandidate, {
      template, sourceEvidence, qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile,
      hasVisibleLegend: !repairSearchSkipped && ids.length > 0 && compiled.hasVisibleLegend(),
      baselineLabelGeometry: compiled.referenceLabelGeometry,
    });
    const reference = ({ code, evidence }) => ({
      id: code === 'architecture/unknown-endpoint' ? evidence.unknownNodeId
        : code === 'architecture/unknown-boundary-member' ? evidence.unknownComponentId : undefined,
      verifiedEvidence: code === 'architecture/unknown-endpoint' ? id => ({ verifiedNodeId: id }) : undefined,
    });
    const skipVerify = groupedReferenceDiagnostics(diagnostics, reference);
    addEndpointReferenceRepairs(diagnostics, {
      diagramType: 'architecture', ...search, verifyReference, allowSelfEdges: true, skipVerify,
      rank(eligible, { index, otherId }) {
        if (!eligible.length) return eligible;
        const neighbors = new Set();
        for (const [edgeIndex, edge] of arch.connections.entries()) {
          if (edgeIndex === index) continue;
          if (edge.from === otherId) neighbors.add(edge.to);
          if (edge.to === otherId) neighbors.add(edge.from);
        }
        const { boxes } = compiled.composition;
        const anchor = boxes.get(otherId);
        const distance = id => {
          if (!anchor) return 0;
          const box = boxes.get(id);
          const dx = Math.max(0, anchor.x - box.x - box.width, box.x - anchor.x - anchor.width);
          const dy = Math.max(0, anchor.y - box.y - box.height, box.y - anchor.y - anchor.height);
          return Math.hypot(dx, dy);
        };
        return eligible.filter(id => id !== otherId).sort((a, b) =>
          Number(neighbors.has(b)) - Number(neighbors.has(a)) || distance(a) - distance(b) || a.localeCompare(b));
      },
    });
    for (const diagnostic of diagnostics) {
      if (diagnostic.code !== 'architecture/unknown-boundary-member') continue;
      const { subject: { boundary, path }, evidence } = diagnostic;
      diagnostic.supportedFixes ??= ['Check the source for the intended component before replacing this boundary member.'];
      if (repairSearchSkipped) {
        evidence.repairSearchSkipped = repairSearchSkipped;
        continue;
      }
      const [, , boundaryIndex, , wrapIndex] = path.split('/');
      const { wraps } = arch.boundaries[boundaryIndex];
      const candidates = ids.filter(id => !wraps.includes(id) && oneEditAway(evidence.unknownComponentId, id));
      evidence.candidates = candidates;
      if (candidates.length > 1) {
        diagnostic.supportedFixes = [`Check the source to distinguish the declared ids ${candidates.map(id => JSON.stringify(id)).join(', ')}.`];
        continue;
      }
      const [id] = candidates;
      if (candidates.length === 1 && !skipVerify.has(diagnostic) && verifyReference(id, (candidate, value) => {
        candidate.boundaries[boundaryIndex].wraps[wrapIndex] = value;
      })) {
        evidence.verifiedComponentId = id;
        diagnostic.supportedFixes = [`if ${JSON.stringify(id)} belongs in boundary ${JSON.stringify(boundary)} in the source, set ${path} to ${JSON.stringify(id)}`];
      }
    }
    addReferenceBundles(arch, 'components', diagnostics, {
      role: 'component', verifiedField: 'verifiedComponentId', verifyReference, reference,
      valid: (candidate, changes) => changes.every(({ path }) => {
        const [, collection, index] = path.split('/');
        if (collection !== 'boundaries') return true;
        const { wraps } = candidate.boundaries[index];
        return new Set(wraps).size === wraps.length;
      }),
    });
  }

  const connections = asArray(arch.connections);
  const components = asArray(arch.components);
  const legacyDiscovery = components.length <= maxLegacyRepairComponents
    && connections.length <= maxLegacyRepairConnections
    && (canProbeFrameRepair(arch) || connections.some(conn => Object.hasOwn(conn, 'labelAt')));
  const sceneDiscovery = canProbeSceneRepairs(arch, { template });
  const overlapDiscovery = sceneDiscovery && (connections.some(conn =>
    Object.hasOwn(conn, 'fromSide') || Object.hasOwn(conn, 'toSide')) || Array.isArray(arch.meta?.viewBox)
    || components.some(c => Array.isArray(c.size) || Array.isArray(c.pos)));
  const repairOptions = () => ({
    template, sourceEvidence, qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || arch.meta?.quality_profile,
    hasVisibleLegend: compiled.hasVisibleLegend(), baselineLabelGeometry: compiled.referenceLabelGeometry,
  });
  const repairLegend = sceneDiscovery ? (diagnostic, measured) =>
    addFixedLegendHeightRepair(diagnostic, measured, repairOptions()) : undefined;
  const validate = () => {
    compiled.validateArchitecture(undefined, undefined, {
      repairReferences: addReferenceRepairs,
      repairOverlaps: overlapDiscovery ? (errors, moves) => addJointOverlapRepair(errors, moves, repairOptions()) : undefined,
    });
    if (!layoutJsonMode) return compiled.renderSvg(repairLegend);
    if (Array.isArray(arch.meta?.viewBox) && arch.meta.legend !== undefined) compiled.renderLegend(repairLegend);
  };
  if (!legacyDiscovery && !sceneDiscovery) return validate();
  try {
    return withIsolatedDiagnosticRecording(validate, { capture: true });
  } catch (error) {
    if (legacyDiscovery) {
      probeFrameRepair(error, compiled);
      addVerifiedLabelAnchorRelease(error, compiled.composition);
    }
    if (sceneDiscovery && error.archifyDiagnostics?.length) {
      const options = repairOptions();
      addEndpointSideRepair(arch, 'connections', error.archifyDiagnostics, compileRepairCandidate, options);
      addComponentSizeRepair(error.archifyDiagnostics, options);
      addComponentBoundsRepair(error.archifyDiagnostics, options);
      const errors = error.archifyDiagnostics.filter(({ severity }) => severity === 'error');
      addDirectLabelGapRepair(errors, options);
    }
    for (const diagnostic of error.archifyDiagnostics ?? []) recordDiagnostic(diagnostic);
    throw error;
  }
}
