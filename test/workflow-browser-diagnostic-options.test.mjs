import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as browser from '../archify/renderers/workflow/workflow-compiler-browser.mjs';

function canvasWorkflow() {
  return {
    schema_version: 1, diagram_type: 'workflow',
    meta: { title: 'Browser diagnostic options', output: 'diagnostic-options.html', quality_profile: 'showcase', legend: { mode: 'hidden' } },
    lanes: [{ id: 'main', label: 'M' }],
    nodes: [
      { id: 'a', lane: 'main', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b', label: 'send', labelAt: [760, 220] }],
  };
}

function nodeResult(useDiagnosticMessageIndex, workflow = canvasWorkflow()) {
  const entry = new URL('../archify/renderers/workflow/workflow-compiler.mjs', import.meta.url).href;
  const program = `
    const { compileWorkflow } = await import(${JSON.stringify(entry)});
    process.stdout.write(JSON.stringify(compileWorkflow({ workflow: ${JSON.stringify(workflow)}, qualityProfile: 'showcase' })));
  `;
  const env = { ...process.env };
  delete env.ARCHIFY_DIAGNOSTIC_FORMAT;
  delete env.ARCHIFY_QUALITY_PROFILE;
  if (useDiagnosticMessageIndex) env.ARCHIFY_DIAGNOSTIC_FORMAT = 'json';
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', program], { env, encoding: 'utf8', timeout: 15000 });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  return JSON.parse(child.stdout);
}

test('legacy browser entry keeps ordinary Node diagnostics and JSON mode keeps its detail', () => {
  const result = browser.compileWorkflow({ workflow: canvasWorkflow(), qualityProfile: 'showcase' });
  assert.deepEqual(result, nodeResult(false));
  assert.equal(result.diagnostics[0].code, 'layout/constraint');
  const json = nodeResult(true);
  assert.equal(json.diagnostics[0].code, 'composition/label-canvas-containment');
  assert.equal(json.diagnostics[0].subject.id, 'ab');
  assert.deepEqual(json.diagnostics[0].evidence.overflowPx, { right: 55 });
  assert.equal(json.diagnostics[0].supportedFixes.length, 1);
});

test('browser caller can opt into the same diagnostic policy as either Node mode', () => {
  assert.equal(typeof browser.createBrowserWorkflowCompiler, 'function');
  for (const useDiagnosticMessageIndex of [true, false]) {
    const compile = browser.createBrowserWorkflowCompiler({ useDiagnosticMessageIndex });
    assert.deepEqual(compile({ workflow: canvasWorkflow(), qualityProfile: 'showcase' }), nodeResult(useDiagnosticMessageIndex));
  }
  const defaults = browser.createBrowserWorkflowCompiler();
  assert.deepEqual(defaults({ workflow: canvasWorkflow() }), browser.compileWorkflow({ workflow: canvasWorkflow() }));
});


