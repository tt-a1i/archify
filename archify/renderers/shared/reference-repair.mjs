import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { cloneDiagramWithBrandMarks } from './brand-marks.mjs';
import { renderDiagramHtml, validateCrossCollectionContracts } from './cli.mjs';
import { withIsolatedDiagnosticRecording } from './diagnostics.mjs';
import { validateEngineeringProfile } from './engineering-profiles.mjs';
import { hasAuthoredLabelPlacement } from './geometry.mjs';
import { drawnPathRectClearance, hasNewPinnedLabelCompetitor, pinnedLabelFitsNewRoute } from './route-crossings.mjs';
import { validateSchema } from './validator.mjs';

const REPAIR_LIMIT = 200;
const PROBE_LIMIT = 4;
const LABEL_ATTACHMENT_DISTANCE = 20;
const MAX_AVAILABLE_IDS = 24;

export function oneEditAway(left, right) {
  if (left === right || Math.abs(left.length - right.length) > 1) return false;
  if (left.length > right.length) [left, right] = [right, left];
  let prefix = 0;
  while (prefix < left.length && left[prefix] === right[prefix]) prefix++;
  if (left.length !== right.length) return left.slice(prefix) === right.slice(prefix + 1);
  return left.slice(prefix + 1) === right.slice(prefix + 1)
    || (left[prefix] === right[prefix + 1] && left[prefix + 1] === right[prefix]
      && left.slice(prefix + 2) === right.slice(prefix + 2));
}

export function referenceSceneSize(diagram) {
  const total = Object.entries(diagram).reduce((sum, [key, value]) =>
    sum + (key !== 'cards' && Array.isArray(value) ? value.length : 0), 0);
  if (total > REPAIR_LIMIT) return total;
  return (diagram.boundaries ?? []).reduce((sum, boundary) => sum + (boundary.wraps?.length ?? 0), total);
}

export function endpointReferenceSearch(diagram, collection) {
  const counts = new Map();
  for (const { id } of diagram[collection]) counts.set(id, (counts.get(id) ?? 0) + 1);
  return {
    ids: [...counts.keys()].filter(id => counts.get(id) === 1),
    repairSearchSkipped: referenceSceneSize(diagram) > REPAIR_LIMIT ? 'scene-size-limit' : undefined,
  };
}

export function referenceCandidates(ids, sceneSize) {
  const matches = new Map();
  return missing => {
    if (sceneSize > REPAIR_LIMIT || ids.size > REPAIR_LIMIT) return [];
    if (!matches.has(missing)) {
      const declared = [...ids.keys()];
      matches.set(missing, typeof missing === 'string' ? declared.filter(id => oneEditAway(missing, id))
        : missing === undefined && declared.length === 1 ? declared : []);
    }
    return matches.get(missing);
  };
}

export function parentCandidates(byId, duplicateIds, sceneSize) {
  const findMatches = referenceCandidates(byId, sceneSize);
  return child => findMatches(child.parent).filter(id => {
    const seen = new Set([child.id]);
    for (let current = id; current !== undefined; current = byId.get(current).parent) {
      if (seen.has(current) || duplicateIds.has(current) || !byId.has(current)) return false;
      seen.add(current);
    }
    return true;
  });
}

function referenceLabelsPreserved(authoredLabels, before, after) {
  for (const pair of after.arrowheadMasks ?? []) {
    if (!before.arrowheadMasks?.has(pair)) return false;
  }
  for (const { index, labelAt } of authoredLabels) {
    const rect = after.labels.get(index);
    const path = after.paths.get(index);
    if (!rect || !path || (labelAt && (rect.lx !== labelAt[0] || rect.ly !== labelAt[1]))) return false;
    const distance = drawnPathRectClearance(path, rect);
    const halfStroke = after.halfStroke(index);
    const next = { rect, distance, paths: after.paths };
    const previousRect = before.labels.get(index);
    if (!previousRect) {
      if (after.coversOwnBend?.(index, rect, halfStroke)
        || !pinnedLabelFitsNewRoute(index, next, 0, LABEL_ATTACHMENT_DISTANCE)) return false;
      continue;
    }
    const previousDistance = drawnPathRectClearance(before.paths.get(index), previousRect);
    if (distance < Math.min(previousDistance, halfStroke)
      || distance > Math.max(LABEL_ATTACHMENT_DISTANCE, previousDistance + 0.5)
      || hasNewPinnedLabelCompetitor(index, { rect: previousRect, distance: previousDistance, paths: before.paths }, next)) {
      return false;
    }
  }
  return true;
}

export function referenceProbe(diagram, collection, compile, options) {
  const { template, sourceEvidence, qualityProfile, discoverFixes, hasVisibleLegend, baselineLabelGeometry } = options;
  const eligible = template && discoverFixes !== false && referenceSceneSize(diagram) <= REPAIR_LIMIT;
  const authoredLabels = eligible && baselineLabelGeometry ? (diagram[collection] ?? []).flatMap((edge, index) =>
    edge.label && hasAuthoredLabelPlacement(edge) ? [{ index, labelAt: edge.labelAt }] : []) : [];
  let baselineLabels;
  let probes = 0;
  return (candidates, indexOrMutate, field) => {
    if (!eligible || probes >= PROBE_LIMIT) return false;
    const customEdit = typeof indexOrMutate === 'function';
    if (!customEdit && candidates.length !== 1) return false;
    const value = customEdit ? candidates : candidates[0];
    probes++;
    return withIsolatedDiagnosticRecording(() => {
      const candidate = cloneDiagramWithBrandMarks(diagram);
      if (customEdit) indexOrMutate(candidate, value);
      else candidate[collection][indexOrMutate][field] = value;
      const diagramType = candidate.diagram_type;
      try {
        validateSchema(diagramType, candidate);
        validateCrossCollectionContracts(diagramType, candidate);
        validateEngineeringProfile(diagramType, candidate);
        const compiled = compile(candidate, { ...options, discoverFixes: false });
        if (baselineLabelGeometry && !referenceLabelsPreserved(authoredLabels,
          baselineLabels ??= baselineLabelGeometry(), compiled.referenceLabelGeometry())) return false;
        const svg = compiled.renderSvg();
        if ((hasVisibleLegend ?? compiled.hasVisibleLegend) && !svg.includes(' data-legend=""')) return false;
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          template, diagramType, meta: candidate.meta, cards: candidate.cards, sourceEvidence, diagram: candidate, svg,
        }));
        const { issues, metrics } = checked.composition;
        return checked.ok === true && (qualityProfile === 'showcase'
          ? issues.length === 0 && metrics.desktopReadabilityIssues === 0 && metrics.viewportHeightIssues === 0
          : issues.every(issue => issue.severity !== 'error'));
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
        return false;
      }
    }, { capture: true });
  };
}

function assignAvailableIds(evidence, list) {
  evidence.availableNodeIds = list.length > MAX_AVAILABLE_IDS ? list.slice(0, MAX_AVAILABLE_IDS) : list;
  if (list.length > MAX_AVAILABLE_IDS) evidence.availableNodeCount = list.length;
}

export function addEndpointReferenceRepairs(diagnostics, { diagramType, ids, repairSearchSkipped, verifyReference, rank, allowSelfEdges = false }) {
  for (const diagnostic of diagnostics) {
    if (diagnostic.code !== `${diagramType}/unknown-endpoint`) continue;
    const { subject: { path, from, to }, evidence } = diagnostic;
    const { endpoint, unknownNodeId } = evidence;
    const sourceCheck = `Check the source for the intended ${endpoint} and validate the diagram after correcting the reference.`;
    if (repairSearchSkipped) {
      assignAvailableIds(evidence, ids);
      evidence.repairSearchSkipped = repairSearchSkipped;
      delete evidence.candidates;
      diagnostic.supportedFixes = [sourceCheck];
      continue;
    }
    const [, , index, field] = path.split('/');
    const otherId = field === 'from' ? to : from;
    const eligible = allowSelfEdges ? ids : ids.filter(id => id !== otherId);
    assignAvailableIds(evidence, eligible);
    const spellingCandidates = eligible.filter(id => oneEditAway(unknownNodeId, id));
    if (spellingCandidates.length > 1) {
      evidence.candidates = spellingCandidates;
      diagnostic.supportedFixes = [`Check the source to distinguish the declared ids ${spellingCandidates.map(id => JSON.stringify(id)).join(', ')}.`];
      continue;
    }
    const candidates = spellingCandidates.length ? spellingCandidates
      : rank(eligible.filter(id => id !== otherId), { index: Number(index), field, otherId }).slice(0, 3);
    evidence.candidates = candidates;
    const verified = candidates.filter(id => verifyReference([id], Number(index), field));
    if (spellingCandidates.length && verified.length) [evidence.verifiedNodeId] = verified;
    diagnostic.supportedFixes = verified.length
      ? verified.map(id => `if ${JSON.stringify(id)} is the intended ${endpoint} in the source, set ${path} to verified node id ${JSON.stringify(id)}`)
      : [sourceCheck];
  }
}
