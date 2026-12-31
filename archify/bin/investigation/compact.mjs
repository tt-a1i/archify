import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { RELATIONSHIP_COLLECTIONS } from '../../renderers/shared/diagram-semantics.mjs';
import { throwDiagnosticError } from '../../renderers/shared/diagnostics.mjs';
import { NODE_COLLECTIONS } from '../../renderers/shared/node-collections.mjs';
import { validateSchema } from '../../renderers/shared/validator.mjs';
import { defaults } from './draft.mjs';
import { sequenceMessages } from './graph-defaults.mjs';
import { displayed, preview } from './preview.mjs';

// E numbers are local to one verified draft. A suffix uses the printed file
// line numbers, never offsets into the block or lines in EVIDENCE.md.
function expandReferences(session, candidate) {
  const blocks = new Map(session.evidence.map(row => [row.id, preview(row)]));
  const diagnostics = [];
  function problem(path, message) {
    diagnostics.push({ code: 'authoring/citation', subject: { path }, message: path + ' ' + message });
  }
  function expand(ref, path) {
    if (typeof ref !== 'string') return ref; // Native objects pass through the native gates.
    // Accept unambiguous repo-relative "path:line[-end]" shorthand alongside E blocks;
    // the returned object still goes through the pinned native evidence verifier.
    if (!/^E[1-9]\d*(?::|$)/.test(ref)) {
      const fileRef = /^(?![\\/])([^:\\/\s\0]+(?:\/[^:\\/\s\0]+)*):([1-9]\d*)(?:-([1-9]\d*))?$/.exec(ref);
      if (fileRef) {
        const [, file, start, end] = fileRef;
        if (!/(?:^|\/)\.\.(?:\/|$)/.test(file)) {
          const line = Number(start);
          const end_line = end ? Number(end) : line;
          if (end_line < line) return problem(path, ref + ' must use an end line at or after the start line.');
          return { path: file, line, end_line };
        }
      }
    }
    const match = /^(E[1-9]\d*)(?::([1-9]\d*)(?:-([1-9]\d*))?)?$/.exec(ref);
    const row = match && blocks.get(match[1]);
    if (!row) return problem(path, 'Unknown block ' + ref + '. Use the latest session and an E number from its EVIDENCE.md.');
    const line = match[2] ? Number(match[2]) : row.line;
    const end_line = match[2] ? Number(match[3] ?? match[2]) : row.end_line;
    if (line < row.line || end_line > row.end_line || end_line < line) {
      return problem(path, ref + ' must use printed lines within ' + row.path + ':' + row.line + '-' + row.end_line + '.');
    }
    if (displayed(row).filter(n => n >= line && n <= end_line).length !== end_line - line + 1) {
      return problem(path, ref + ' spans omitted code. Cite a continuous visible range such as ' + row.id + ':' + row.line + ' or expand the missing lines.');
    }
    return { path: row.path, line, end_line };
  }
  for (const [key, field] of [[NODE_COLLECTIONS[session.type], 'sources'], [RELATIONSHIP_COLLECTIONS[session.type], 'citations']]) {
    if (!Array.isArray(candidate[key])) continue;
    for (const [i, item] of candidate[key].entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const path = '/' + key + '/' + i + '/' + field;
      const refs = typeof item[field] === 'string' ? [item[field]] : item[field];
      if (!Array.isArray(refs) || !refs.length) problem(path, 'Cite one to three inspected sources.');
      else item[field] = refs.map((ref, j) => expand(ref, path + '/' + j));
    }
  }
  if (diagnostics.length) throwDiagnosticError('Correct the indicated citations.', diagnostics);
}

function canonicalJsonValue(value) {
  if (Array.isArray(value)) return value.map(canonicalJsonValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJsonValue(value[key])]));
  }
  return value;
}

// Anchor links to the relationship, independent of layout and citation edits.
function assignIds(edges) {
  const used = new Set(edges.map(edge => edge?.id));
  const next = new Map();
  for (const edge of edges) {
    if (!edge || typeof edge !== 'object' || edge.id !== undefined) continue;
    const tuple = [edge.from, edge.to, edge.label, edge.condition, edge.role, edge.variant, edge.detail,
      edge.kind, edge.classification, edge.note, edge.fromCardinality, edge.toCardinality,
      edge.fromOptional, edge.toOptional, edge.identifying, edge.payload];
    const base = 'edge-' + createHash('sha256').update(JSON.stringify(canonicalJsonValue(tuple))).digest('hex').slice(0, 20);
    let ordinal = next.get(base) ?? 1;
    do {
      edge.id = ordinal === 1 ? base : base + '-' + ordinal;
      ordinal++;
    } while (used.has(edge.id));
    next.set(base, ordinal);
    used.add(edge.id);
  }
}

// Both compact graphs and edits to a draft inventory use the session pin and showcase gates.
export function validateBuildHeader(session, { diagram_type, schema_version, meta = {} }) {
  const { type, repository } = session;
  if (diagram_type !== undefined && diagram_type !== type) {
    throw new Error(`diagram_type must match the draft. Use "${type}" or omit diagram_type.`);
  }
  const version = type === 'workflow' ? 2 : type === 'lifecycle' ? 3 : 1;
  // Compact native graphs can also supply older versions supported by their schema.
  if (session.candidate && schema_version !== undefined && schema_version !== version) {
    throw new Error(`For this ${type} draft use schema_version ${version} or omit schema_version.`);
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new Error('Use a meta object with the title in meta.title and the locale in meta.locale.');
  }
  if (meta.repository !== undefined && !isDeepStrictEqual(meta.repository, repository)) {
    throw new Error('meta.repository differs from the draft. Omit it or use the exact session pin.');
  }
  if (meta.quality_profile !== undefined && meta.quality_profile !== 'showcase') {
    throw new Error('Build uses showcase. Use native finalize for another quality profile.');
  }
  return version;
}

// Only for verified graph drafts. The native schema and finalize remain the
// authorities for semantics, source verification, layout and delivery.
export function compactGraph(session, input) {
  const { type, repository } = session;
  if (!repository) throw new Error('A supported repository origin is required. Draft again after setting origin.');
  const candidate = structuredClone(input);
  const version = validateBuildHeader(session, candidate);
  candidate.meta = { repository, locale: defaults(session).locale, output: type + '.html', quality_profile: 'showcase', ...candidate.meta };
  if (candidate.schema_version === undefined) candidate.schema_version = version;
  if (candidate.diagram_type === undefined) candidate.diagram_type = type;
  const autoPhases = Array.isArray(candidate.phases)
    && candidate.phases.some(phase => Array.isArray(phase?.nodeIds));
  const explicitColumns = !autoPhases && Array.isArray(candidate.nodes) && candidate.nodes.length > 0
    && candidate.nodes.every(node => Number.isInteger(node?.col) && node.col >= 0 && node.col <= 5);
  const explicitArchGrid = candidate.meta?.viewBox === undefined
    && Array.isArray(candidate.components) && candidate.components.length > 0
    && candidate.components.every(comp => Number.isInteger(comp?.row) && comp.row >= 0
      && Number.isInteger(comp?.col) && comp.col >= 0 && comp.pos === undefined);
  if (candidate.layout === undefined) {
    if (type === 'architecture') {
      candidate.layout = { mode: explicitArchGrid ? 'grid' : 'auto' };
    } else if (type === 'workflow' && candidate.schema_version === 2 && !explicitColumns) {
      candidate.layout = { mode: 'auto' };
    }
  }
  expandReferences(session, candidate);
  const edges = candidate[RELATIONSHIP_COLLECTIONS[type]];
  if (Array.isArray(edges)) assignIds(edges);
  if (type === 'sequence' && Array.isArray(edges) && Array.isArray(candidate.participants)
      && candidate.participants.every(node => node?.id)
      && edges.every(edge => edge && typeof edge.label === 'string'
        && (edge.note === undefined || typeof edge.note === 'string'))) {
    candidate.messages = sequenceMessages(candidate.participants, edges, candidate);
  }
  validateSchema(type, candidate);
  return candidate;
}
