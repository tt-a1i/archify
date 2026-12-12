import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { svgRootAttrs } from '../archify/renderers/shared/svg-semantics.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

const sample = () => JSON.parse(readFileSync(
  new URL('../archify/examples/agent-tool-call.workflow.json', import.meta.url), 'utf8',
));

test('svgRootAttrs emits data-motion-pace only for the slow pace', () => {
  assert.match(svgRootAttrs({ title: 't', motion: { pace: 'slow' } }), / data-motion-pace="slow"/);
  // "normal" and omitted are indistinguishable, so default diagrams stay byte-identical.
  assert.doesNotMatch(svgRootAttrs({ title: 't', motion: { pace: 'normal' } }), /data-motion-pace/);
  assert.doesNotMatch(svgRootAttrs({ title: 't' }), /data-motion-pace/);
});

test('a workflow with meta.motion.pace=slow adds only the pace hook', () => {
  const plain = compileWorkflow({ workflow: sample() });
  assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));
  assert.doesNotMatch(plain.svg, /data-motion-pace/);

  const slowWorkflow = sample();
  slowWorkflow.meta.motion = { pace: 'slow' };
  const slow = compileWorkflow({ workflow: slowWorkflow });
  assert.equal(slow.ok, true, JSON.stringify(slow.diagnostics));
  assert.match(slow.svg, /data-motion-pace="slow"/);
  // Timing lives in the Viewer, not the SVG: the diagram stays identical.
  assert.equal(slow.svg.replace(' data-motion-pace="slow"', ''), plain.svg);
});

test('the schema rejects an unknown pace value', () => {
  const workflow = sample();
  workflow.meta.motion = { pace: 'fast' };
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(result.diagnostics), /motion|pace|allowed/i);
});

test('the bundled viewer honors the slow pace', () => {
  const template = readFileSync(
    new URL('../archify/assets/template.html', import.meta.url), 'utf8',
  );
  assert.match(template, /data-motion-pace/);
  // The plan clock stays unscaled; only the emitted CSS duration and delays stretch.
  assert.match(template, /\(cycle \* pace\)\.toFixed\(3\)/);
  assert.doesNotMatch(template, /paceScalePlan/);
});
