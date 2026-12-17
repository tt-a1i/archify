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

// Keep the type's constraints verbatim. Include the high-use common
// definitions once and leave specialist references for on-demand lookup.
const commonFields = [
  'id', 'locale', 'qualityProfile', 'componentType', 'nodeIcon', 'changeStatus', 'emphasis',
  'legendMode', 'legendEntry', 'variant', 'side', 'point', 'repository', 'sourceReferences', 'cards',
];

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
  return { opening, checks, details };
}

export function draftGuide(root, type) {
  if (!Object.hasOwn(examples, type)) return;
  const read = name => readFileSync(path.join(root, name), 'utf8');
  const { opening, checks, details } = draftGuidance(root, type);
  const schemaPath = `schemas/${type}.schema.json`;
  const examplePath = `examples/${examples[type]}.${type}.json`;
  const schema = JSON.parse(read(schemaPath));
  const common = JSON.parse(read('schemas/common.schema.json')).$defs;
  const refs = JSON.stringify(schema);
  const definitions = Object.fromEntries(commonFields.filter(key =>
    refs.includes(`"common.schema.json#/$defs/${key}"`)).map(key => [key, common[key]]));
  return {
    ok: true, mode: 'draft', type,
    instructions: [opening, ...details].join('\n\n'),
    checklist: [opening, ...checks].join('\n\n'),
    textBudgets: textBudgets(type), detail: detailGuidance,
    examplePath, example: JSON.parse(read(examplePath)),
    schemaPath, schema, definitions,
  };
}

export function formatDraftGuide({ textBudgets, detail, checklist, instructions, examplePath, example, schemaPath, schema, definitions }) {
  return [
    // Both JSON fields stand alone. Print shared paragraphs only once.
    ...new Set([...checklist.split('\n\n'), ...instructions.split('\n\n')]),
    `Text budgets (units) ${JSON.stringify(textBudgets)}\ndetail — ${detail}`,
    `Shape example (${examplePath})\n${JSON.stringify(example)}`,
    `${schemaPath}\n${JSON.stringify(schema)}`,
    `Selected schemas/common.schema.json $defs\n${JSON.stringify(definitions)}`,
  ].join('\n\n');
}
