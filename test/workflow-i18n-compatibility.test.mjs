import assert from 'node:assert/strict';
import test from 'node:test';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { compileWorkflow as compileBrowser } from '../archify/renderers/workflow/workflow-compiler-browser.mjs';
import { createWorkflowCompiler } from '../archify/renderers/workflow/workflow-compiler-core.mjs';
import { createDocumentI18n } from '../archify/renderers/shared/i18n-browser.mjs';
import { registerLocale } from '../archify/renderers/shared/i18n.mjs';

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

test('registered Node Workflow catalogs retain precedence without entering browser contexts', () => {
  for (const locale of ['en', 'zz']) {
    const external = {
      'diagram.description.workflow': 'External description',
      'legend.title': 'External legend',
      'legend.workflow.backend': 'External node',
      'legend.change.added': 'External added',
    };
    registerLocale(locale, external);
    try {
      const input = workflow();
      input.meta.locale = locale;
      input.meta.legend = { mode: 'auto', entries: { backend: { visible: true } } };
      input.nodes[0].change = 'added';
      input.meta.translations = Object.fromEntries(Object.keys(external).map(key => [key, external[key].replace('External', 'Document')]));
      const node = compileWorkflow({ workflow: input });
      assert.equal(node.ok, true, node.error);
      assert.match(node.svg, /<desc[^>]*>External description<\/desc>/);
      for (const text of ['External legend', 'External node', 'External added']) assert.ok(node.svg.includes(text), text);
      assert.match(node.svg, new RegExp(`lang="${locale}"`));
      assert.deepEqual(node.receipt.diagnostics, []);
      const saved = structuredClone(node);
      const browser = compileBrowser({ workflow: input });
      assert.equal(browser.ok, true, browser.error);
      assert.match(browser.svg, /<desc[^>]*>Document description<\/desc>/);
      assert.ok(!browser.svg.includes('External'));
      assert.equal(compileWorkflow({ workflow: {} }).ok, false);
      assert.deepEqual(compileWorkflow({ workflow: input }), saved);
      registerLocale(locale, { ...external, 'diagram.description.workflow': 'Replacement description' });
      assert.match(compileWorkflow({ workflow: input }).svg, /<desc[^>]*>Replacement description<\/desc>/);
      assert.deepEqual(node, saved);
    } finally {
      registerLocale(locale);
    }
  }
});

test('unregistered document translations keep the browser spike behavior and omitted locale ignores registrations', () => {
  const input = workflow();
  input.meta.locale = 'fr';
  input.meta.translations = { 'diagram.description.workflow': 'Document translation' };
  const result = compileWorkflow({ workflow: input });
  assert.equal(result.ok, true, result.error);
  assert.match(result.svg, /<desc[^>]*>Document translation<\/desc>/);
  assert.deepEqual(compileBrowser({ workflow: input }), result);
  registerLocale('en', { 'diagram.description.workflow': 'External English' });
  try {
    const omitted = workflow();
    delete omitted.meta.locale;
    const node = compileWorkflow({ workflow: omitted });
    assert.equal(node.ok, true, node.error);
    assert.match(node.svg, /<desc[^>]*>A workflow diagram generated by Archify\.<\/desc>/);
    assert.deepEqual(compileBrowser({ workflow: omitted }), node);
  } finally {
    registerLocale('en');
  }
});

test('Workflow validator exceptions retain the legacy failure result contract', () => {
  for (const typed of [false, true]) {
    const error = new TypeError('validator compatibility probe');
    if (typed) error.archifyDiagnostics = [{
      code: 'schema/probe', severity: 'error', message: 'Typed validator failure',
      subject: { diagramType: 'workflow', path: '/probe' }, evidence: { probe: true }, supportedFixes: ['A validator suggestion'],
    }];
    const input = workflow();
    Object.defineProperty(input, 'diagram_type', { get() { throw error; } });
    const result = compileWorkflow({ workflow: input });
    assert.equal(result.ok, false);
    assert.equal(result.svg, undefined);
    assert.deepEqual(result.diagnostics, typed
      ? [{ ...error.archifyDiagnostics[0], supportedFixes: [] }]
      : [{
        code: 'workflow/input-contract', severity: 'error', message: 'Workflow schema validation failed unexpectedly.',
        subject: { diagramType: 'workflow', path: '/' }, evidence: { reason: error.message }, supportedFixes: [],
      }]);
    assert.deepEqual(result.receipt.diagnostics, result.diagnostics);
    assert.deepEqual(compileBrowser({ workflow: input }), result);
    assert.equal(compileWorkflow({ workflow: workflow() }).ok, true);
  }
});
