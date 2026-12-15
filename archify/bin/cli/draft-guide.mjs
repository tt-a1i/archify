import { readFileSync } from 'node:fs';
import { detailGuidance, textBudgets } from '../../renderers/shared/text-budgets.mjs';
import path from 'node:path';

// These are small shape examples. The renderer defaults include finished
// showcases with optional pins that don't belong in a fresh diagram.
const examples = {
  architecture: 'web-app-auto',
  workflow: 'draft-review',
  sequence: 'cache-miss-request',
  dataflow: 'net-sales',
  lifecycle: 'deployment-release',
  erd: 'enrollment',
  tree: 'payment-platform',
  class: 'notifications',
  timeline: 'payment-incident',
  waterfall: 'checkout-request',
};

// Keep the type's constraints verbatim. Include the high-use common
// definitions once and leave specialist references for on-demand lookup.
const commonFields = [
  'id', 'locale', 'qualityProfile', 'componentType', 'nodeIcon', 'changeStatus', 'emphasis',
  'legendMode', 'legendEntry', 'variant', 'side', 'point', 'repository', 'sourceReferences', 'cards',
];

export function draftGuide(root, type) {
  if (!Object.hasOwn(examples, type)) return;
  const read = name => readFileSync(path.join(root, name), 'utf8');
  const sections = read('references/authoring-defaults.md').split(/^## /m);
  function section(name) {
    const value = sections.find(s => s.split('\n', 1)[0].trim().toLowerCase() === name);
    if (!value) throw new Error(`Missing authoring defaults for ${name}`);
    return value.slice(value.indexOf('\n')).trim();
  }
  const schemaPath = `schemas/${type}.schema.json`;
  const examplePath = `examples/${examples[type]}.${type}.json`;
  const schema = JSON.parse(read(schemaPath));
  const common = JSON.parse(read('schemas/common.schema.json')).$defs;
  const refs = JSON.stringify(schema);
  const definitions = Object.fromEntries(commonFields.filter(key =>
    refs.includes(`"common.schema.json#/$defs/${key}"`)).map(key => [key, common[key]]));
  return {
    ok: true, mode: 'draft', type, textBudgets: textBudgets(type), detail: detailGuidance,
    checklist: section('first draft checks'), instructions: section(type),
    examplePath, example: JSON.parse(read(examplePath)),
    schemaPath, schema, definitions,
  };
}

export function formatDraftGuide({ textBudgets, detail, checklist, instructions, examplePath, example, schemaPath, schema, definitions }) {
  return [
    checklist, instructions,
    `Text budgets (units) ${JSON.stringify(textBudgets)}\ndetail — ${detail}`,
    `Shape example (${examplePath})\n${JSON.stringify(example)}`,
    `${schemaPath}\n${JSON.stringify(schema)}`,
    `Selected schemas/common.schema.json $defs\n${JSON.stringify(definitions)}`,
  ].join('\n\n');
}
