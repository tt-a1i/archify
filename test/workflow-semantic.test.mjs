import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { usesAutomaticLayout } from '../archify/renderers/shared/automatic-layout.mjs';

function temporal() {
  return JSON.parse(fs.readFileSync(new URL('./fixtures/semantic-temporal.workflow.json', import.meta.url)));
}

test('semantic phases keep every Temporal relationship and wrap at preferred sizes despite route pins', () => {
  const workflow = temporal();
  const original = structuredClone(workflow);
  assert.equal(usesAutomaticLayout(workflow), true);
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(workflow, original);
  assert.equal(result.receipt.edges.length, 13);
  assert.equal(result.receipt.nodes.length, 10);
  const titles = [...result.svg.matchAll(/<text data-node-label="" ([^>]+)>(.*?)<\/text>/g)];
  assert.equal(titles.length, 10);
  assert.ok(titles.some(([, , title]) => title.includes('<tspan')));
  assert.deepEqual(titles.map(([, , title]) => title.replace(/<[^>]*>/g, '')).sort(), workflow.nodes.map(n => n.label).sort());
  for (const [, attrs] of titles) {
    assert.match(attrs, /font-size="11"/);
    assert.doesNotMatch(attrs, /textLength/);
  }
  for (const edge of workflow.edges) {
    for (const key of ['channelX', 'route', 'labelSegment', 'fromSide', 'toSide']) delete edge[key];
  }
  assert.equal(compileWorkflow({ workflow }).svg, result.svg);
});

test('semantic workflows reject ambiguous phases and unbreakable text', () => {
  const workflow = temporal();
  workflow.phases[1].nodeIds.push('need');
  assert.equal(compileWorkflow({ workflow }).ok, false);
  workflow.phases[1].nodeIds.pop();
  workflow.nodes[0].label = 'W'.repeat(50);
  const result = compileWorkflow({ workflow });
  assert.ok(result.diagnostics.some(d => d.code === 'workflow/node-label-overflow'), JSON.stringify(result.diagnostics));
});

test('seven automatic ranks render conditions without expanding the native column contract', () => {
  const mainPath = Array.from({ length: 7 }, (_, i) => 'n' + i);
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Save', output: 'save.html' }, lanes: [{ id: 'api', label: 'API' }], mainPath,
    nodes: mainPath.map(id => ({ id, lane: 'api', type: 'backend', label: id })),
    edges: mainPath.slice(1).map((to, i) => ({ from: mainPath[i], to, label: 'Save', condition: 'Valid' })),
  };
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.match(result.svg, /Save · Valid/);
  assert.equal(result.receipt.columns.length, 7);
  delete workflow.layout;
  workflow.nodes.forEach((node, index) => { node.col = index; });
  assert.ok(compileWorkflow({ workflow }).diagnostics.some(d => d.code === 'schema/maximum'));
});
