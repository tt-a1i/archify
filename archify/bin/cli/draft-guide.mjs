import { readFileSync } from 'node:fs';
import { detailGuidance, textBudgets } from './text-budgets.mjs';
import path from 'node:path';

// Native examples can contain pins. Use the checklist for fresh drafts.
const examples = {
  architecture: 'web-app-auto',
  workflow: 'agent-tool-call',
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

// The mode schema already contains its local $defs. Follow fragment references
// in their own document and include only reachable common definitions.
function commonDefinitions({ $defs: local = {}, ...root }, common) {
  const selected = new Map();
  const seen = new Set();
  function visit(node, defs) {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (typeof node.$ref === 'string') {
      const [, file, name] = /^(common\.schema\.json)?#\/\$defs\/([^/]+)$/.exec(node.$ref) ?? [];
      const target = file ? common : defs;
      if (!name || !Object.hasOwn(target, name)) throw new Error(`Unresolved draft schema reference: ${node.$ref}`);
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

export function formatDraftGuide({ textBudgets, detail, checklist, instructions, examplePath, example, schemaPath, schema, definitions }) {
  return [
    // Both JSON fields start with the same opening. Print it only once.
    ...new Set([...checklist.split('\n\n'), ...instructions.split('\n\n')]),
    `Text budgets (units) ${JSON.stringify(textBudgets)}\ndetail — ${detail}`,
    `Shape example (${examplePath})\n${JSON.stringify(example)}`,
    `${schemaPath}\n${JSON.stringify(schema)}`,
    `Referenced schemas/common.schema.json $defs\n${JSON.stringify(definitions)}`,
  ].join('\n\n');
}
