import * as validators from './generated-validators.mjs';
import { throwDiagnosticError } from './diagnostics.mjs';

// "/nodes/3/label" reads much better as "/nodes/3 (id: "router") /label" for the
// LLM fixing the JSON; resolve the nearest enclosing element's id or label.
function annotatedPath(instancePath, data) {
  if (!instancePath) return { path: '/', identity: null };
  let node = data;
  let hint = null;
  for (const seg of instancePath.split('/').slice(1)) {
    if (node == null || typeof node !== 'object') break;
    node = node[/^\d+$/.test(seg) ? Number(seg) : seg];
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      const tag = node.id ?? node.label;
      if (tag != null) hint = String(tag);
    }
  }
  return { path: instancePath, identity: hint };
}

function annotatePath(instancePath, data) {
  const annotated = annotatedPath(instancePath, data);
  return annotated.identity != null
    ? `${annotated.path} (id/label: ${JSON.stringify(annotated.identity)})`
    : annotated.path;
}

function formatErrors(errors, data) {
  return errors.map((e) => {
    const where = annotatePath(e.instancePath, data);
    const detail = e.params && Object.keys(e.params).length
      ? ' ' + JSON.stringify(e.params)
      : '';
    return `  ${where} ${e.message}${detail}`;
  }).join('\n');
}

// Cards can contain evidence limits. Only recommend a move if the complete
// document validates with all the original cards, including any at the root.
function misplacedCardsFix(error, data, validate) {
  if (error.keyword !== 'additionalProperties' || error.instancePath !== '/meta'
    || error.params.additionalProperty !== 'cards' || !Array.isArray(data.meta.cards)) return;
  const { cards, ...meta } = data.meta;
  const append = Object.hasOwn(data, 'cards');
  if (append && !Array.isArray(data.cards)) return;
  if (!validate({ ...data, meta, cards: append ? [...data.cards, ...cards] : cards })) return;
  return append
    ? 'append the entries from /meta/cards to /cards and remove /meta/cards'
    : 'move /meta/cards to /cards';
}

export function validateSchema(diagramType, data, { sourceReferencesOnly = false } = {}) {
  const validate = validators[diagramType];
  if (!validate) {
    throw new Error(`validateSchema: unknown diagram type "${diagramType}"`);
  }
  if (!validate(data)) {
    // Headless code-analysis accepts a partial architecture IR for mapping.
    // Reuse the same generated source schema without requiring layout fields.
    const errors = sourceReferencesOnly ? validate.errors.filter(error => /^\/components\/\d+\/sources(?:\/|$)/.test(error.instancePath)) : validate.errors;
    if (!errors.length) return;
    const cardsFix = errors.length === 1 && misplacedCardsFix(errors[0], data, validate);
    const diagnostics = errors.map((error) => {
      const annotated = annotatedPath(error.instancePath, data);
      const subject = {
        diagramType,
        path: annotated.path,
        ...(annotated.identity != null ? { identity: String(annotated.identity) } : {}),
      };
      const evidence = {
        keyword: error.keyword,
        expected: error.schema,
        ...error.params,
      };
      const supportedFixes = {
        additionalProperties: [cardsFix || `remove unsupported property ${JSON.stringify(error.params?.additionalProperty)}`],
        'false schema': [`remove unsupported value at ${annotated.path}`],
        required: [`add required property ${JSON.stringify(error.params?.missingProperty)}`],
        type: [`use ${JSON.stringify(error.params?.type)} at ${annotated.path}`],
        enum: [`choose one of the allowed values`],
        pattern: [`match the required pattern ${JSON.stringify(error.params?.pattern)}`],
        minimum: [`use a value ${error.params?.comparison || '>='} ${error.params?.limit}`],
        maximum: [`use a value ${error.params?.comparison || '<='} ${error.params?.limit}`],
        minItems: [`provide at least ${error.params?.limit} item(s)`],
        maxItems: [`provide at most ${error.params?.limit} item(s)`],
        minLength: [`provide at least ${error.params?.limit} character(s)`],
        maxLength: [`provide at most ${error.params?.limit} character(s)`],
      }[error.keyword] || [];
      return {
        code: `schema/${error.keyword}`,
        severity: 'error',
        message: `${annotatePath(error.instancePath, data)} ${error.message}`,
        subject,
        evidence,
        supportedFixes,
      };
    });
    throwDiagnosticError(
      `${diagramType} schema validation failed:\n${formatErrors(errors, data)}`,
      diagnostics,
    );
  }
}
