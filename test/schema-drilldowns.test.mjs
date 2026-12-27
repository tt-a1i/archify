import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { NATIVE_DIAGRAM_TYPES } from '../archify/renderers/shared/diagram-types.mjs';
import * as validators from '../archify/renderers/shared/generated-validators.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const EXAMPLE_BY_TYPE = {
  architecture: 'web-app.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
  erd: 'orders.erd.json',
  class: 'payments.class.json',
  tree: 'payment-platform.tree.json',
  timeline: 'payment-incident.timeline.json',
  waterfall: 'checkout-request.waterfall.json',
};

test('workflow drilldowns accept every native diagram type and reject unknown targets', () => {
  const drilldowns = NATIVE_DIAGRAM_TYPES.map(type => ({
    href: `${type}.html`, label: type, diagram_type: type,
  }));
  const document = {
    schema_version: 1, diagram_type: 'workflow',
    meta: { title: 'Overview', output: 'overview.html' },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [{ id: 'step', lane: 'main', col: 0, type: 'backend', label: 'Step', drilldowns }],
    edges: [],
  };
  assert.equal(validators.workflow(document), true, JSON.stringify(validators.workflow.errors));
  drilldowns[0].diagram_type = 'unknown';
  assert.equal(validators.workflow(document), false);
  assert.equal(validators.workflow.errors[0].instancePath, '/nodes/0/drilldowns/0/diagram_type');
});

test('all ten native diagram schemas accept sibling meta.parentHref and reject path escapes', () => {
  for (const type of NATIVE_DIAGRAM_TYPES) {
    const validate = validators[type];
    const document = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', EXAMPLE_BY_TYPE[type]), 'utf8'));
    document.meta.parentHref = 'overview.html#focus=api';
    assert.equal(validate(document), true, `${type}: ${JSON.stringify(validate.errors)}`);
    document.meta.parentHref = '../escape.html';
    assert.equal(validate(document), false, `${type} must reject parent directory escape`);
    assert.equal(validate.errors[0].instancePath, '/meta/parentHref', type);
  }
});
