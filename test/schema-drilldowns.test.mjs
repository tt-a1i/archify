import assert from 'node:assert/strict';
import test from 'node:test';
import { NATIVE_DIAGRAM_TYPES } from '../archify/renderers/shared/diagram-types.mjs';
import { workflow } from '../archify/renderers/shared/generated-validators.mjs';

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
  assert.equal(workflow(document), true, JSON.stringify(workflow.errors));
  drilldowns[0].diagram_type = 'unknown';
  assert.equal(workflow(document), false);
  assert.equal(workflow.errors[0].instancePath, '/nodes/0/drilldowns/0/diagram_type');
});
