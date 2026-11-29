import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { renderDiagramHtml } from './cli.mjs';
import { withIsolatedDiagnosticRecording } from './diagnostics.mjs';
import { validateSchema } from './validator.mjs';

const REPAIR_LIMIT = 200;

function oneEditAway(left, right) {
  if (left === right || Math.abs(left.length - right.length) > 1) return false;
  if (left.length > right.length) [left, right] = [right, left];
  let prefix = 0;
  while (prefix < left.length && left[prefix] === right[prefix]) prefix++;
  return left.slice(prefix + (left.length === right.length ? 1 : 0)) === right.slice(prefix + 1);
}

export function referenceCandidates(ids, collectionSize) {
  const matches = new Map();
  return missing => {
    if (collectionSize > REPAIR_LIMIT || ids.size > REPAIR_LIMIT) return [];
    if (!matches.has(missing)) {
      const declared = [...ids.keys()];
      matches.set(missing, typeof missing === 'string' ? declared.filter(id => oneEditAway(missing, id))
        : missing === undefined && declared.length === 1 ? declared : []);
    }
    return matches.get(missing);
  };
}

export function parentCandidates(byId, duplicateIds, collectionSize) {
  const findMatches = referenceCandidates(byId, collectionSize);
  return child => findMatches(child.parent).filter(id => {
    const seen = new Set([child.id]);
    for (let current = id; current !== undefined; current = byId.get(current).parent) {
      if (seen.has(current) || duplicateIds.has(current) || !byId.has(current)) return false;
      seen.add(current);
    }
    return true;
  });
}

export function referenceProbe(diagram, collection, compile, options) {
  const { template, sourceEvidence, qualityProfile, discoverFixes } = options;
  let probes = 0;
  return (candidates, index, field) => {
    if (candidates.length !== 1 || !template || discoverFixes === false || diagram[collection].length > REPAIR_LIMIT
      || probes >= 3) return false;
    probes++;
    return withIsolatedDiagnosticRecording(() => {
      const candidate = structuredClone(diagram);
      candidate[collection][index][field] = candidates[0];
      const diagramType = candidate.diagram_type;
      try {
        validateSchema(diagramType, candidate);
        const compiled = compile(candidate, { ...options, discoverFixes: false });
        const svg = compiled.renderSvg();
        if (compiled.hasVisibleLegend && !svg.includes(' data-legend=""')) return false;
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          template, diagramType, meta: candidate.meta, cards: candidate.cards, sourceEvidence, svg,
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
