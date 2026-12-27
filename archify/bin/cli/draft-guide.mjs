import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SUPPORTED_LOCALES } from '../../renderers/shared/i18n.mjs';
import { detailGuidance, textBudgets } from './text-budgets.mjs';

// Native examples can contain pins. Use the checklist for fresh drafts.
const examples = {
  architecture: 'web-app-grid',
  workflow: 'tool-approval',
  sequence: 'cache-miss-request',
  dataflow: 'product-analytics',
  lifecycle: 'deployment-release',
  erd: 'orders',
  tree: 'payment-platform',
  class: 'payments',
  timeline: 'payment-incident',
  waterfall: 'checkout-request',
};

export const DRAFT_EXAMPLE_PATHS = Object.freeze(
  Object.entries(examples).map(([type, name]) => `examples/${name}.${type}.json`),
);

function resolveDefinition(ref, defs, common) {
  const [, file, name] = /^(common\.schema\.json)?#\/\$defs\/([^/]+)$/.exec(ref) ?? [];
  const target = file ? common : defs;
  if (!name || !Object.hasOwn(target, name)) throw new Error(`Unresolved draft schema reference: ${ref}`);
  return { name, target };
}

// The mode schema already contains its local $defs. Follow fragment references
// in their own document and include only reachable common definitions.
function commonDefinitions({ $defs: local = {}, ...root }, common) {
  const selected = new Map();
  const seen = new Set();
  function visit(node, defs) {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (typeof node.$ref === 'string') {
      const { name, target } = resolveDefinition(node.$ref, defs, common);
      if (target === common) selected.set(name, target[name]);
      visit(target[name], target);
    }
    for (const child of Object.values(node)) visit(child, defs);
  }
  visit(root, local);
  return Object.fromEntries(selected);
}

// Readers may take only the opening of either JSON field. Keep the first
// paragraph of each section visible there and in the repository evidence book.
export function draftGuidance(root, type) {
  const sections = readFileSync(path.join(root, 'references/authoring-defaults.md'), 'utf8').split(/^## /m);
  function section(name) {
    const value = sections.find(s => s.split('\n', 1)[0].trim().toLowerCase() === name);
    if (!value) throw new Error(`Missing authoring defaults for ${name}`);
    return value.slice(value.indexOf('\n')).trim().split(/\r?\n\r?\n/);
  }
  const [composition, ...checks] = section('first draft checks');
  const [tip, ...details] = section(type);
  const opening = composition + '\n\n' + tip;
  const shared = ['Composition and meaning', 'Evidence and schema', 'Presentation and modes']
    .flatMap(title => [`## ${title}`, ...section(title.toLowerCase())]);
  return { opening, checks, details, shared };
}

export function draftGuide(root, type) {
  if (!Object.hasOwn(examples, type)) return;
  const read = name => readFileSync(path.join(root, name), 'utf8');
  const { opening, checks, details, shared } = draftGuidance(root, type);
  const schemaPath = `schemas/${type}.schema.json`;
  const examplePath = `examples/${examples[type]}.${type}.json`;
  const schema = JSON.parse(read(schemaPath));
  const common = JSON.parse(read('schemas/common.schema.json')).$defs;
  return {
    ok: true, mode: 'draft', type,
    instructions: [opening, ...details, ...shared].join('\n\n'),
    checklist: [opening, ...checks].join('\n\n'),
    textBudgets: textBudgets(type), detail: detailGuidance,
    examplePath, example: JSON.parse(read(examplePath)),
    schemaPath, schema, definitions: commonDefinitions(schema, common),
  };
}

// Hide optional presentation, manual geometry and review controls in the field index.
const advancedFields = new Set(`
  pos size pad origin gapX gapY cellW cellH entityW headerH rowH nodeW nodeMaxW typeW typeMaxW
  via channelX channelY labelAt labelDx labelDy labelSegment fromSide toSide route bias width height
  yOffset viewBox column_fit subtitle animation visual_preset legend feedback_links return views
  parentHref translations engineering_profile href drilldowns brand icon tone change emphasis previousType
  base_revision semanticChecks
`.trim().split(/\s+/));

function bounds(min, max) {
  return min == null && max == null ? '' : `[${min ?? ''}..${max ?? ''}]`;
}

// The field index describes what to write on a first pass. The complete
// schema returned by --json still accepts older layouts and supplied pins.
function firstDraftFields({ type, schema }) {
  if (type !== 'architecture' && type !== 'workflow') return schema;
  const draft = structuredClone(schema);
  const fields = draft.properties;
  if (type === 'architecture') {
    draft.required.push('layout');
    fields.layout.properties.mode = { const: 'grid' };
    fields.components.items.required.push('row', 'col');
    fields.components.items.properties.col.maximum = fields.layout.properties.cols.maximum - 1;
  } else {
    fields.schema_version = { const: 2 };
    delete fields.layout;
    delete fields.phases.items.properties.nodeIds;
    fields.phases.items.required.push('fromCol', 'toCol');
    fields.nodes.items.required.push('col');
    fields.nodes.items.properties.col.maximum = fields.phases.items.properties.toCol.maximum;
  }
  return draft;
}

function schemaSummary(guide) {
  const { type, definitions } = guide;
  const schema = firstDraftFields(guide);
  // Queue each referenced shape once, including references inside other definitions.
  const used = new Map();
  function shape(node, defs) {
    if (node.$ref) {
      const { name, target } = resolveDefinition(node.$ref, defs, definitions);
      used.set(name, target);
      return name;
    }
    if (node.const !== undefined) return JSON.stringify(node.const);
    if (node.enum) return node.enum.join('|');
    if (node.anyOf) return node.anyOf.map(option => shape(option, defs)).join(' or ');
    if (node.properties) {
      const fields = [];
      for (const [key, child] of Object.entries(node.properties)) {
        const required = node.required?.includes(key);
        if (!required && advancedFields.has(key) && !(key === 'icon' && (type === 'architecture' || type === 'workflow')) && !(key === 'tone' && type === 'architecture')) continue;
        const value = shape(child, defs);
        if (value || required) fields.push(`${key}${required ? '' : '?'}: ${value || 'object'}`);
      }
      if (node === schema) return fields.join('\n');
      if (!fields.length) return '';
      return `{${fields.join(', ')}}` + bounds(node.minProperties, node.maxProperties);
    }
    if (node.type === 'array') {
      const array = 'array' + bounds(node.minItems, node.maxItems);
      return node.items ? `${array} of ${shape(node.items, defs)}` : array;
    }
    if (node.type === 'string') {
      return 'string' + bounds(node.minLength, node.maxLength) + (node.pattern ? ` /${node.pattern}/` : '');
    }
    if (node.type === 'object') return 'object' + bounds(node.minProperties, node.maxProperties);
    return node.type + bounds(node.minimum, node.maximum) + (node.multipleOf ? ` step ${node.multipleOf}` : '');
  }
  const lines = [
    'Core fields for fresh native drafts (? optional unless conditional, | alternatives, [min..max] value/length/count)',
    shape(schema, schema.$defs),
  ];
  for (const [name, defs] of used) {
    const value = name === 'portableOutputPath' ? 'portable POSIX-relative .html string' : shape(defs[name], defs);
    lines.push(`${name} = ${value}`);
  }
  return lines.join('\n');
}

function firstDraft({ instructions, type }) {
  // The opening and type rules precede shared sections and specialized subheadings.
  const core = instructions.split(/^## |^### Deployment ownership$/m, 1)[0].trimEnd();
  const notes = [core];
  if (type === 'architecture') notes.push('For deployment ownership and README diagrams see references/authoring-defaults.md#architecture.');
  if (type === 'erd') notes.push('For identifying: false, omit variant or use dashed.');
  return [
    ...notes,
    `Use fresh IDs and the reader’s language. Set meta.locale (bundled: ${SUPPORTED_LOCALES.join(', ')}). Space CJK and ASCII apart. Count CJK as two text units.`,
    'Preserve supplied geometry. Otherwise omit pixel pins, sizes, routing and canvas overrides. Omit animation, presets and subtitle unless requested. Override the legend only if needed for meaning.',
    'Trace default behavior, guards, bypasses and errors to the caller’s outcome. Show directions and conditions on canvas. A card alone cannot qualify an otherwise unconditional arrow. Never delete meaningful edge labels for spacing. At 1440px aim for 7.5px text or larger (6px floor) with no horizontal overflow.',
    'For repository diagrams use sources on primary elements and citations on relationships. Keep 1–3 inspected references per array, including after edits. Never cite cards. For compact patches follow the evidence book and run build. The session supplies repository, output and quality.',
    'For full native JSON set meta.output (portable relative .html) and meta.quality_profile (default showcase). For repositories pin meta.repository to a credential-free URL and 40-character revision, citing relative path, line and optional verified end_line. Run finalize directly, adding --repo-root for repositories.',
  ].join('\n\n');
}

export function formatDraftGuide(guide, { full = false } = {}) {
  const { type, textBudgets, detail, checklist, instructions, examplePath, example, schemaPath, schema, definitions } = guide;
  const budgets = `Text budgets (units) ${JSON.stringify(textBudgets)}\ndetail — ${detail}`;
  const sample = `Shape example (${examplePath})\n${JSON.stringify(example)}`;
  if (full) {
    return [
      // Both JSON fields start with the same opening. Print it only once.
      ...new Set([...checklist.split('\n\n'), ...instructions.split('\n\n')]),
      budgets, sample,
      `${schemaPath}\n${JSON.stringify(schema)}`,
      `Referenced schemas/common.schema.json $defs\n${JSON.stringify(definitions)}`,
    ].join('\n\n');
  }
  return [
    firstDraft(guide), budgets, schemaSummary(guide),
    'Use the example for field shapes only. Follow the rules above for roles and layout.',
    sample,
    `Full rules and schema: guide --draft ${type} --json or references/authoring-defaults.md, ${schemaPath} and schemas/common.schema.json.`,
  ].join('\n\n');
}
