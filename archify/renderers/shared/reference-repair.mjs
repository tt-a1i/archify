import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { cloneDiagramWithBrandMarks } from './brand-marks.mjs';
import { renderDiagramHtml } from './cli.mjs';
import { validateCrossCollectionContracts } from './diagram-semantics.mjs';
import { withIsolatedDiagnosticRecording } from './diagnostics.mjs';
import { validateEngineeringProfile } from './engineering-profiles.mjs';
import { hasAuthoredLabelPlacement, normalizeRoutePoints, routeHonorsEndpointSides } from './geometry.mjs';
import { jointEditList } from './repair-text.mjs';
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

export function canProbeSceneRepairs(diagram, { template, discoverFixes }) {
  return Boolean(template && discoverFixes !== false && referenceSceneSize(diagram) <= REPAIR_LIMIT);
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

export function repairOutputIsClean(html, qualityProfile) {
  return cleanRepairCheck(checkRenderOutputHtml(html), qualityProfile);
}

function cleanRepairCheck(checked, qualityProfile) {
  const { issues, metrics } = checked.composition;
  return checked.ok === true && (qualityProfile === 'showcase'
    ? issues.length === 0 && metrics.desktopReadabilityIssues === 0 && metrics.viewportHeightIssues === 0
    : issues.every(issue => issue.severity !== 'error'));
}

function exactSceneCheck(checked, qualityProfile) {
  const { metrics } = checked.composition;
  return checked.ok && (qualityProfile !== 'showcase'
    || (metrics.desktopReadabilityIssues === 0 && metrics.viewportHeightIssues === 0));
}

function referenceLabelsPreserved(authoredLabels, before, after, preserveOwnBends) {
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
      || (preserveOwnBends && after.coversOwnBend?.(index, rect, halfStroke)
        && !before.coversOwnBend?.(index, previousRect, before.halfStroke(index)))
      || hasNewPinnedLabelCompetitor(index, { rect: previousRect, distance: previousDistance, paths: before.paths }, next)) {
      return false;
    }
  }
  return true;
}

export function referenceProbe(diagram, collection, compile, options) {
  const { template, sourceEvidence, qualityProfile, hasVisibleLegend, verifyCompiled,
    baselineLabelGeometry, preserveOwnBends = false, includeExactResult = false,
    maxProbes = PROBE_LIMIT } = options;
  const eligible = canProbeSceneRepairs(diagram, options);
  const authoredLabels = eligible && baselineLabelGeometry ? (diagram[collection] ?? []).flatMap((edge, index) =>
    edge.label && hasAuthoredLabelPlacement(edge) ? [{ index, labelAt: edge.labelAt }] : []) : [];
  let baselineLabels;
  let probes = 0;
  const rejected = includeExactResult ? { exact: false, verified: false } : false;
  return (candidates, indexOrMutate, field) => {
    if (!eligible || probes >= maxProbes) return rejected;
    const customEdit = typeof indexOrMutate === 'function';
    if (!customEdit && candidates.length !== 1) return rejected;
    const value = customEdit ? candidates : candidates[0];
    probes++;
    return withIsolatedDiagnosticRecording(() => {
      const candidate = cloneDiagramWithBrandMarks(diagram);
      if (customEdit) {
        if (indexOrMutate(candidate, value) === false) return rejected;
      } else {
        candidate[collection][indexOrMutate][field] = value;
      }
      const diagramType = candidate.diagram_type;
      try {
        let valid = true;
        try {
          validateSchema(diagramType, candidate);
          validateCrossCollectionContracts(diagramType, candidate);
          validateEngineeringProfile(diagramType, candidate);
        } catch (error) {
          // Existing exact advice can still use the compiled scene verdict.
          if (!includeExactResult || !error.archifyDiagnostics?.length) throw error;
          valid = false;
        }
        const compiled = compile(candidate, { ...options, discoverFixes: false });
        if (!compiled || (verifyCompiled && !verifyCompiled(compiled))) return rejected;
        if (baselineLabelGeometry) {
          baselineLabels ??= baselineLabelGeometry();
          const candidateLabels = compiled.referenceLabelGeometry?.();
          if (!baselineLabels || !candidateLabels
            || !referenceLabelsPreserved(authoredLabels, baselineLabels, candidateLabels, preserveOwnBends)) return rejected;
        }
        const svg = compiled.renderSvg();
        if ((hasVisibleLegend ?? compiled.hasVisibleLegend) && !svg.includes(' data-legend=""')) return rejected;
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          template, diagramType, meta: candidate.meta, cards: candidate.cards, sourceEvidence, diagram: candidate, svg,
        }));
        const verified = valid && cleanRepairCheck(checked, qualityProfile);
        return includeExactResult ? { exact: exactSceneCheck(checked, qualityProfile), verified } : verified;
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
        return rejected;
      }
    }, { capture: true });
  };
}

export function applyRepairChanges(candidate, changes) {
  for (const { op, path, value } of changes) {
    const parts = path.slice(1).split('/').map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'));
    const field = parts.pop();
    const target = parts.reduce((entry, key) => entry[key], candidate);
    if (Array.isArray(target) && op === 'remove') target.splice(Number(field), 1);
    else if (Array.isArray(target) && op === 'add') target.splice(field === '-' ? target.length : Number(field), 0, structuredClone(value));
    else if (op === 'remove') delete target[field];
    else target[field] = structuredClone(value);
  }
}

function repairInstruction(condition, changes) {
  if (changes.length > 8) return `${condition}apply all changes in evidence.verifiedRepair together.`;
  return `${condition}${jointEditList(changes)}.`;
}

function compareAuthoredPointers(diagram, left, right) {
  const leftParts = left.slice(1).split('/');
  const rightParts = right.slice(1).split('/');
  let owner = diagram;
  for (const [index, key] of leftParts.entries()) {
    const other = rightParts[index];
    if (key !== other) {
      if (Array.isArray(owner)) return Number(key) - Number(other);
      const keys = Object.keys(owner);
      return keys.indexOf(key) - keys.indexOf(other);
    }
    owner = owner[key];
  }
  return 0;
}

export function addVerifiedSceneRepair(diagram, diagnostics, { kind, changes, condition, affected = diagnostics, primary }) {
  const ordered = [...affected].sort((a, b) => compareAuthoredPointers(diagram, a.subject.path, b.subject.path));
  primary ??= ordered[0];
  const primaryPointer = primary.subject.path;
  const primaryIndex = diagnostics.indexOf(primary);
  const sharedPrimaryPointer = diagnostics.some(({ subject: { path: pointer } }, index) =>
    index !== primaryIndex && pointer === primaryPointer);
  for (const diagnostic of ordered) {
    diagnostic.supportedFixes ??= [];
    if (diagnostic === primary) {
      diagnostic.evidence.verifiedRepair = { kind, scope: `complete-${diagram.diagram_type}-compile`, changes };
      diagnostic.supportedFixes.unshift(repairInstruction(condition, changes));
    } else if (sharedPrimaryPointer) {
      diagnostic.evidence.verifiedRepairIndex = primaryIndex;
      diagnostic.supportedFixes.unshift(`${condition}apply the verifiedRepair bundle in diagnostics[${primaryIndex}] together.`);
    } else {
      diagnostic.evidence.verifiedRepairAt = primaryPointer;
      diagnostic.supportedFixes.unshift(`${condition}apply the verifiedRepair bundle on ${primaryPointer} together.`);
    }
  }
}

export function addFixedLegendRepair(diagram, diagnostic, { height }, verifyChanges) {
  const [width, oldHeight] = diagram.meta.viewBox;
  const resize = [{ op: 'replace', path: '/meta/viewBox', value: [width, height] }];
  if (Number.isFinite(height) && height > oldHeight && verifyChanges(resize)) {
    addVerifiedSceneRepair(diagram, [diagnostic], {
      kind: 'optional-viewbox-size', changes: resize, condition: 'If the canvas can grow, ',
    });
    return;
  }
  const remove = [{ op: 'remove', path: '/meta/viewBox' }];
  if (verifyChanges(remove)) addVerifiedSceneRepair(diagram, [diagnostic], {
    kind: 'optional-viewbox-removal', changes: remove, condition: 'If the canvas dimensions can change, ',
  });
}

const endpointSides = new Set(['top', 'bottom', 'left', 'right']);

function replacementSide({ from, to, authoredField }) {
  const sign = authoredField === 'fromSide' ? 1 : -1;
  const dx = (to[0] - from[0]) * sign;
  const dy = (to[1] - from[1]) * sign;
  if (Math.abs(dy) <= 0.0001 && Math.abs(dx) > 0.0001) return dx > 0 ? 'right' : 'left';
  if (Math.abs(dx) <= 0.0001 && Math.abs(dy) > 0.0001) return dy > 0 ? 'bottom' : 'top';
  return null;
}

export function addEndpointSideRepair(diagram, collection, diagnostics, compile, options) {
  const errors = diagnostics.filter(({ severity }) => severity === 'error');
  if (!errors.length || !options.baselineLabelGeometry || !canProbeSceneRepairs(diagram, options)) return;
  const loop = errors.find(diagnostic => diagnostic.code === 'layout/self-loop-ports');
  if (loop && diagram.diagram_type === 'architecture') {
    const index = loop.subject?.index;
    const edge = diagram[collection]?.[index];
    if (!edge || edge.from !== edge.to || !errors.every(diagnostic => diagnostic === loop
      || (diagnostic.code === 'composition/short-interior-segment'
        && diagnostic.subject?.collection === collection && diagnostic.subject?.index === index))) return;

    const pins = ['fromSide', 'toSide'].filter(field => Object.hasOwn(edge, field) && endpointSides.has(edge[field]));
    if (!pins.length) return;
    const edgePath = `/${collection}/${index}`;
    const probe = referenceProbe(diagram, collection, compile, {
      ...options, preserveOwnBends: true,
      verifyCompiled(compiled) {
        const { points, fromSide, toSide } = compiled.endpointRoute(index);
        if (normalizeRoutePoints(points).length < 2 || !endpointSides.has(fromSide) || !endpointSides.has(toSide)) return false;
        const [x, y] = points[0];
        const [endX, endY] = points.at(-1);
        return Math.hypot(endX - x, endY - y) >= loop.evidence.minimumPx
          && routeHonorsEndpointSides(points, fromSide, toSide);
      },
    });
    for (const fields of [...pins.map(field => [field]), ...(pins.length === 2 ? [pins] : [])]) {
      const changes = fields.map(field => ({ op: 'remove', path: `${edgePath}/${field}` }));
      if (!probe(changes, applyRepairChanges)) continue;
      loop.subject.path = changes[0].path;
      for (const diagnostic of errors) {
        if (diagnostic !== loop) diagnostic.subject.path ??= edgePath;
      }
      addVerifiedSceneRepair(diagram, diagnostics, {
        kind: 'optional-endpoint-sides', changes, condition: 'If the authored endpoint sides are flexible, ',
        affected: errors, primary: loop,
      });
      break;
    }
    return;
  }
  if (!errors.every(({ code, evidence }) => code === 'clean-flow/endpoint-side-direction' && evidence.sideOrigin === 'authored')) return;
  const indices = new Set(errors.map(({ subject }) => subject.index));
  if (indices.size > 4) return;
  const pathFor = ({ subject, evidence }) => `/${collection}/${subject.index}/${evidence.authoredField}`;
  const sites = new Map(errors.map(diagnostic => [pathFor(diagnostic), diagnostic]));
  if (sites.size > 8) return;
  const paths = [...sites.keys()].sort((a, b) => compareAuthoredPointers(diagram, a, b));
  const probe = referenceProbe(diagram, collection, compile, {
    ...options, preserveOwnBends: true,
    verifyCompiled(compiled) {
      // Named routes and via can bypass inferred-side validation after removal.
      // The candidate must still leave and enter the resolved ports correctly.
      for (const index of indices) {
        const { points, fromSide, toSide } = compiled.endpointRoute(index);
        if (!endpointSides.has(fromSide) || !endpointSides.has(toSide)
          || normalizeRoutePoints(points).length < 2 || !routeHonorsEndpointSides(points, fromSide, toSide)) return false;
      }
      return true;
    },
  });
  let changes = paths.map(path => ({ op: 'remove', path }));
  if (!probe(changes, applyRepairChanges)) {
    changes = paths.map(path => ({ op: 'replace', path, value: replacementSide(sites.get(path).evidence) }));
    if (changes.some(({ value }) => value === null) || !probe(changes, applyRepairChanges)) return;
  }
  for (const diagnostic of errors) diagnostic.subject.path = pathFor(diagnostic);
  addVerifiedSceneRepair(diagram, errors, {
    kind: 'optional-endpoint-sides', changes, condition: 'If the authored endpoint sides are flexible, ',
  });
}

export function groupedReferenceDiagnostics(diagnostics, reference) {
  const byMissingId = new Map();
  for (const diagnostic of diagnostics) {
    const id = reference(diagnostic)?.id;
    if (typeof id !== 'string' || !id) continue;
    if (!byMissingId.has(id)) byMissingId.set(id, new Map());
    byMissingId.get(id).set(diagnostic.subject.path, diagnostic);
  }
  const grouped = new Set();
  // Joint repairs handle these references. Editing one site would leave
  // another unresolved in the complete scene.
  for (const sites of byMissingId.values()) {
    if (byMissingId.size > 1 || sites.size >= 2) {
      for (const diagnostic of sites.values()) grouped.add(diagnostic);
    }
  }
  return grouped;
}

export function addReferenceBundles(diagram, collection, diagnostics, {
  reference, role, verifiedField, verifyReference, valid, bundleDistinctIds = true,
}) {
  const repeated = new Set();
  const declared = diagram[collection] ?? [];
  if (!diagnostics.length || !declared.length || referenceSceneSize(diagram) > REPAIR_LIMIT) return repeated;
  const ids = new Set(declared.map(({ id }) => id));
  if (declared.length !== ids.size) return repeated;

  const byMissingId = new Map();
  for (const diagnostic of diagnostics) {
    const site = reference(diagnostic);
    if (!site || typeof site.id !== 'string' || !site.id || ids.has(site.id)) continue;
    if (!byMissingId.has(site.id)) byMissingId.set(site.id, new Map());
    byMissingId.get(site.id).set(diagnostic.subject.path, { diagnostic, ...site });
  }
  // Independent misspellings can leave each other unresolved in single-ID
  // probes. Try one complete patch when every ID has unique spelling evidence.
  if (bundleDistinctIds && byMissingId.size > 1) {
    const groups = [...byMissingId].map(([missingId, sites]) => {
      const candidates = [...ids].filter(id => oneEditAway(missingId, id));
      return { sites, candidates };
    });
    if (groups.every(({ candidates }) => candidates.length === 1)) {
      const byPath = new Map(groups.flatMap(({ sites, candidates: [id] }) =>
        [...sites].map(([path, site]) => [path, { ...site, id }])));
      const paths = [...byPath.keys()].sort((a, b) => compareAuthoredPointers(diagram, a, b));
      const changes = paths.map(path => {
        const { id, suffix } = byPath.get(path);
        return { op: 'replace', path, value: id + (suffix ?? '') };
      });
      if (verifyReference(changes, (candidate, edits) => {
        applyRepairChanges(candidate, edits);
        return valid?.(candidate, edits);
      })) {
        const affected = paths.map(path => {
          const { diagnostic, id, verifiedEvidence } = byPath.get(path);
          if (verifiedField) diagnostic.evidence[verifiedField] = id;
          if (verifiedEvidence) Object.assign(diagnostic.evidence, verifiedEvidence(id));
          return diagnostic;
        });
        addVerifiedSceneRepair(diagram, diagnostics, {
          kind: 'optional-reference-bundle', changes, affected,
          condition: 'If the source confirms all of these references, ',
        });
        return new Set(affected);
      }
    }
  }
  for (const [missingId, sites] of byMissingId) {
    if (sites.size < 2) continue;
    for (const { diagnostic } of sites.values()) {
      repeated.add(diagnostic);
      diagnostic.supportedFixes ??= [`Check the source for the intended ${role} before replacing this reference.`];
    }
    // An individual group cannot repair a scene with other unknown IDs.
    if (byMissingId.size > 1) continue;
    const spellingCandidates = [...ids].filter(id => oneEditAway(missingId, id));
    if (spellingCandidates.length !== 1) continue;
    const [id] = spellingCandidates;
    const paths = [...sites.keys()].sort((a, b) => compareAuthoredPointers(diagram, a, b));
    const changes = paths.map(path => ({ op: 'replace', path, value: id + (sites.get(path).suffix ?? '') }));
    if (!verifyReference(changes, (candidate, edits) => {
      applyRepairChanges(candidate, edits);
      return valid?.(candidate, edits);
    })) continue;
    const affected = paths.map(path => {
      const { diagnostic, verifiedEvidence } = sites.get(path);
      diagnostic.evidence[verifiedField] = id;
      if (verifiedEvidence) Object.assign(diagnostic.evidence, verifiedEvidence(id));
      return diagnostic;
    });
    addVerifiedSceneRepair(diagram, diagnostics, {
      kind: 'optional-reference-bundle', changes, affected,
      condition: `If ${JSON.stringify(id)} is the intended ${role} in the source, `,
    });
  }
  return repeated;
}

function appendCardChanges(diagram, cards) {
  return diagram.cards === undefined
    ? [{ op: 'add', path: '/cards', value: cards }]
    : cards.map((card, offset) => ({ op: 'add', path: `/cards/${diagram.cards.length + offset}`, value: card }));
}

const normalizedCardTitle = text => text.normalize('NFC').trim().replace(/\s+/gu, ' ');

export function addCardBackedSublabelRepair(diagram, collection, diagnostics, { role, verifyReference, affected = diagnostics }) {
  if (!affected.length || referenceSceneSize(diagram) > REPAIR_LIMIT) return false;
  if (diagram.cards !== undefined && !Array.isArray(diagram.cards)) return false;
  const declarations = diagram[collection];
  const counts = new Map();
  for (const { label } of declarations) {
    const title = normalizedCardTitle(label);
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  const titles = new Set((diagram.cards ?? []).map(({ title }) => normalizedCardTitle(title)));
  const changes = [], cards = [];
  for (const { subject: { path } } of affected) {
    const { label, sublabel } = declarations[Number(path.split('/')[2])];
    const title = normalizedCardTitle(label);
    if (!title || counts.get(title) !== 1 || titles.has(title)) return false;
    titles.add(title);
    changes.push({ op: 'remove', path });
    cards.push({ dot: 'slate', title: label, items: [sublabel] });
  }
  changes.push(...appendCardChanges(diagram, cards));
  if (!verifyReference(changes, applyRepairChanges)) return false;
  addVerifiedSceneRepair(diagram, diagnostics, {
    kind: 'optional-card-backed-sublabel', changes, affected,
    condition: `If readers may find the full ${role} detail in cards below the diagram, `,
  });
  return true;
}

export function addCardBackedLabelRepair(diagram, collection, diagnostics, { role, fits, verifyReference }) {
  if (!diagnostics.length || referenceSceneSize(diagram) > REPAIR_LIMIT) return;
  if (diagram.cards !== undefined && !Array.isArray(diagram.cards)) return;
  const declarations = diagram[collection] ?? [];
  const overflow = new Map(diagnostics.map(diagnostic => [diagnostic.subject.path, diagnostic]));
  const labelCounts = new Map();
  for (const [index, { id, label }] of declarations.entries()) {
    const finalLabel = normalizedCardTitle(overflow.has(`/${collection}/${index}/label`) ? id : label);
    labelCounts.set(finalLabel, (labelCounts.get(finalLabel) ?? 0) + 1);
  }
  const cardTitles = new Set((diagram.cards ?? []).map(card => normalizedCardTitle(card.title)));
  const changes = [], cards = [], repaired = [];
  for (const [index, declaration] of declarations.entries()) {
    const { id, label } = declaration;
    const path = `/${collection}/${index}/label`;
    const diagnostic = overflow.get(path);
    if (!diagnostic) continue;
    const compact = normalizedCardTitle(id);
    if (id === label || !fits(declaration, diagnostic) || labelCounts.get(compact) !== 1 || cardTitles.has(compact)) return;
    changes.push({ op: 'replace', path, value: id });
    cards.push({ dot: 'slate', title: id, items: [label] });
    repaired.push({ diagnostic, path, id });
  }
  if (repaired.length !== overflow.size) return;
  changes.push(...appendCardChanges(diagram, cards));
  if (!verifyReference(changes, applyRepairChanges)) return;
  const [primaryPath] = repaired.map(({ path }) => path);
  const verifiedRepair = { kind: 'optional-card-backed-label', scope: `complete-${diagram.diagram_type}-compile`, changes };
  for (const [index, { diagnostic, id }] of repaired.entries()) {
    const condition = `If showing ${JSON.stringify(id)} on the ${role} with the full label in a detail card is acceptable, `;
    if (index === 0) {
      diagnostic.evidence.verifiedRepair = verifiedRepair;
      diagnostic.supportedFixes.unshift(repairInstruction(condition, changes));
    } else {
      diagnostic.evidence.verifiedRepairAt = primaryPath;
      diagnostic.supportedFixes.unshift(`${condition}apply the verifiedRepair bundle on ${primaryPath} together.`);
    }
  }
}

function assignAvailableIds(evidence, list) {
  evidence.availableNodeIds = list.length > MAX_AVAILABLE_IDS ? list.slice(0, MAX_AVAILABLE_IDS) : list;
  if (list.length > MAX_AVAILABLE_IDS) evidence.availableNodeCount = list.length;
}

export function addEndpointReferenceRepairs(diagnostics, {
  diagramType, ids, repairSearchSkipped, verifyReference, rank, allowSelfEdges = false, skipVerify = null,
}) {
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
    const verified = skipVerify?.has(diagnostic) ? [] : candidates.filter(id => verifyReference([id], Number(index), field));
    if (spellingCandidates.length && verified.length) [evidence.verifiedNodeId] = verified;
    diagnostic.supportedFixes = verified.length
      ? verified.map(id => `if ${JSON.stringify(id)} is the intended ${endpoint} in the source, set ${path} to verified node id ${JSON.stringify(id)}`)
      : [sourceCheck];
  }
}
