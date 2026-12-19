import { NODE_COLLECTIONS } from './node-collections.mjs';
import { throwDiagnosticProblems } from './diagnostics.mjs';

// Authored `explanation` prose is passport-only reader context. It never
// enters the SVG, so it is collected here by stable node id and handed to the
// template as one JSON block; documents without explanations emit nothing.
export function collectExplanations(diagramType, diagram) {
  const collection = NODE_COLLECTIONS[diagramType];
  const nodes = collection && Array.isArray(diagram?.[collection]) ? diagram[collection] : [];
  const explanations = {};
  nodes.forEach((node) => {
    if (typeof node?.explanation !== 'string' || node.explanation.trim() === '') return;
    explanations[node.id] = node.explanation.trim();
  });
  return Object.keys(explanations).length ? explanations : null;
}

export const RELATIONSHIP_COLLECTIONS = {
  architecture: 'connections',
  workflow: 'edges',
  sequence: 'messages',
  dataflow: 'flows',
  lifecycle: 'transitions',
  erd: 'relationships',
  class: 'relationships',
};

// Relationship IDs are optional for backwards compatibility, but once an
// author supplies one it becomes the durable identity used by viewer links.
// Keep uniqueness enforcement in the shared zero-install path so every typed
// renderer fails the same way even when development dependencies are absent.
export function validateRelationshipIds(diagramType, diagram) {
  const collection = RELATIONSHIP_COLLECTIONS[diagramType];
  const relationships = collection && Array.isArray(diagram[collection]) ? diagram[collection] : [];
  const firstIndexById = new Map();
  const details = [];

  relationships.forEach(({ id }, index) => {
    if (id === undefined || id === null || id === '') return;
    if (firstIndexById.has(id)) {
      const path = `/${collection}/${index}/id`;
      details.push({
        code: 'relationship/duplicate-id',
        severity: 'error',
        message: `${path} duplicates relationship id ${JSON.stringify(id)}`,
        subject: { diagramType, collection, index, path },
        evidence: { id, firstPath: `/${collection}/${firstIndexById.get(id)}/id`, duplicatePath: path },
        supportedFixes: [`Set ${path} to a unique relationship id.`],
      });
    } else {
      firstIndexById.set(id, index);
    }
  });

  if (details.length) {
    throwDiagnosticProblems('Relationship identity validation failed', details.map(({ message }) => message), {
      diagnostics: details,
    });
  }
}

// Share relationship-ID semantic checks between the loader
// and workflow compiler without performing filesystem operations (see #429).
export function validateCrossCollectionContracts(diagramType, diagram) {
  validateRelationshipIds(diagramType, diagram);
  validatePayloadIdentity(diagramType, diagram);
}

const PAYLOAD_COLLECTIONS = { sequence: 'messages', dataflow: 'flows' };

// The Viewer resolves a payload through the relationship's `data-edge-id`, so
// a payload-bearing message or flow must carry an authored id; positional keys
// would silently drift when authors insert or reorder relationships.
export function validatePayloadIdentity(diagramType, diagram) {
  const collection = PAYLOAD_COLLECTIONS[diagramType];
  const relationships = collection && Array.isArray(diagram[collection]) ? diagram[collection] : [];
  const problems = [];
  const details = [];
  relationships.forEach((relationship, index) => {
    if (relationship?.payload === undefined) return;
    if (relationship.id === undefined || relationship.id === null || String(relationship.id).trim() === '') {
      const message = `/${collection}/${index}/payload requires /${collection}/${index}/id so the Viewer can resolve it`;
      problems.push(message);
      details.push({
        code: 'payload/missing-id',
        severity: 'error',
        message,
        subject: { diagramType, collection, index, path: `/${collection}/${index}/payload` },
        evidence: { from: relationship.from, to: relationship.to },
        supportedFixes: [`set /${collection}/${index}/id to a stable, unique relationship id`],
      });
    }
  });
  if (problems.length) {
    throwDiagnosticProblems('Payload identity validation failed', problems, {
      code: 'payload/missing-id',
      subject: { diagramType, collection },
      diagnostics: details,
    });
  }
}

// Payloads are reader-only review context. They never enter the SVG; the
// template receives them keyed by relationship id so canonical exports stay
// clean and documents without payloads emit no block at all.
export function collectPayloads(diagramType, diagram) {
  const collection = PAYLOAD_COLLECTIONS[diagramType];
  const relationships = collection && Array.isArray(diagram?.[collection]) ? diagram[collection] : [];
  const payloads = {};
  relationships.forEach((relationship) => {
    if (!relationship?.payload || typeof relationship.payload !== 'object') return;
    const role = diagramType === 'dataflow' ? 'flow' : relationship.variant === 'return' ? 'response' : 'request';
    payloads[relationship.id] = { role, ...relationship.payload };
  });
  return Object.keys(payloads).length ? payloads : null;
}

// Mirrors common.schema.json#/$defs/returnLink so callers that skip schema
// validation still cannot write javascript:, data: or other schemes into the page.
// A leading // or \\ (browsers read \ as /) names a host, not a path: it leaves
// the origin and, opened from file://, resolves to file://host/share.
const RETURN_HREF = /^(?:https?:\/\/|(?![/\\]{2}|[A-Za-z][A-Za-z0-9+.-]*:))[^\s\u0000-\u001f\u007f]+$/i;

// The pattern checks the shape only. Parsing against a fixed base also rejects
// what a browser cannot open, such as port 65536, while relative links pass.
function parsesAsUrl(href) {
  try {
    new URL(href, 'https://archify.invalid/');
    return true;
  } catch {
    return false;
  }
}

export function validateReturnLink(diagramType, diagram) {
  const href = diagram?.meta?.return?.href;
  if (typeof href !== 'string' || parsesAsUrl(href)) return;
  const message = '/meta/return/href is not a URL a browser can open';
  const subject = { diagramType, path: '/meta/return/href' };
  throwDiagnosticProblems('Return link validation failed', [message], {
    code: 'return/invalid-href',
    subject,
    diagnostics: [{
      code: 'return/invalid-href',
      severity: 'error',
      message,
      subject,
      evidence: { href },
      supportedFixes: ['use an http(s) URL with a valid host and port, or a relative path'],
    }],
  });
}

export function normalizeReturnLink(value) {
  const href = value?.href;
  // Count code points like the schema's maxLength, not UTF-16 units.
  if (typeof href !== 'string' || [...href].length > 2048 || !RETURN_HREF.test(href) || !parsesAsUrl(href)) return null;
  // A blank label would leave the button without a visible or accessible name.
  const label = typeof value.label === 'string' && value.label.trim() ? value.label : null;
  return { href, label };
}
