import assert from 'node:assert/strict';
import test from 'node:test';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { compileWorkflow as compileBrowser } from '../archify/renderers/workflow/workflow-compiler-browser.mjs';
import { createWorkflowCompiler } from '../archify/renderers/workflow/workflow-compiler-core.mjs';
import { createDocumentI18n } from '../archify/renderers/shared/i18n-browser.mjs';

function workflow() {
  return {
    schema_version: 1, diagram_type: 'workflow',
    meta: { title: 'Locale compatibility', output: 'locale.html', locale: 'en', quality_profile: 'standard', legend: { mode: 'hidden' } },
    lanes: [{ id: 'main', label: 'M' }],
    nodes: [
      { id: 'a', lane: 'main', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b', label: 'send' }],
  };
}

test('invalid Workflow locale values retain schema diagnostics before translation', () => {
  for (const locale of [42, true, {}, [], null]) {
    const input = workflow();
    input.meta.locale = locale;
    input.meta.translations = { 'diagram.description.workflow': 'Authored description' };
    const before = structuredClone(input);
    const node = compileWorkflow({ workflow: input });
    assert.equal(node.ok, false);
    assert.equal(node.svg, undefined);
    assert.ok(node.diagnostics.some(entry => entry.code === 'schema/type' && entry.subject.path === '/meta/locale'));
    assert.deepEqual(node.receipt.diagnostics, node.diagnostics);
    assert.deepEqual(compileBrowser({ workflow: input }), node);
    assert.deepEqual(input, before);
  }
});

test('a Workflow translation context is created once only after successful validation', () => {
  let calls = 0;
  const compile = createWorkflowCompiler({ createDocumentI18n(meta) { calls += 1; return createDocumentI18n(meta); } });
  assert.equal(compile({ workflow: {} }).ok, false);
  assert.equal(calls, 0);
  const input = workflow();
  assert.equal(compile({ workflow: input }).ok, true);
  assert.equal(calls, 1);
  assert.equal(compile({ workflow: input }).ok, true);
  assert.equal(calls, 2);
});
