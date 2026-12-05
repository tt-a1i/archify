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

function runInFreshProcess(program, useDiagnosticMessageIndex) {
  const env = { ...process.env };
  delete env.ARCHIFY_DIAGNOSTIC_FORMAT;
  delete env.ARCHIFY_QUALITY_PROFILE;
  if (useDiagnosticMessageIndex) env.ARCHIFY_DIAGNOSTIC_FORMAT = 'json';
  const child = spawnSync(process.execPath, ['--input-type=module', '--eval', program], { env, encoding: 'utf8', timeout: 15000 });
  assert.equal(child.status, 0, child.stderr || child.error?.message);
  return child.stdout;
}

function nodeResult(useDiagnosticMessageIndex, workflow = canvasWorkflow()) {
  const entry = new URL('../archify/renderers/workflow/workflow-compiler.mjs', import.meta.url).href;
  const program = `
    const { compileWorkflow } = await import(${JSON.stringify(entry)});
    process.stdout.write(JSON.stringify(compileWorkflow({ workflow: ${JSON.stringify(workflow)}, qualityProfile: 'showcase' })));
  `;
  return JSON.parse(runInFreshProcess(program, useDiagnosticMessageIndex));
}

test('ordinary Node diagnostics skip recording before reading the diagnostic', () => {
  const entry = new URL('../archify/renderers/shared/diagnostics.mjs', import.meta.url);
  runInFreshProcess(`
    const { recordDiagnostic } = await import(${JSON.stringify(entry.href)});
    recordDiagnostic({
      get message() { throw new Error('ordinary recording read the message'); },
    });
  `, false);
});

test('late Node initialization ignores prior validator records in ordinary failures', () => {
  const validator = new URL('../archify/renderers/shared/validator.mjs', import.meta.url);
  const diagnostics = new URL('../archify/renderers/shared/diagnostics.mjs', import.meta.url);
  const output = runInFreshProcess(`
    const { validateSchema } = await import(${JSON.stringify(validator.href)});
    let first;
    try {
      validateSchema('workflow', {});
    } catch (error) {
      first = error.archifyDiagnostics[0];
    }
    const { throwDiagnosticProblems, rendererFailure } = await import(${JSON.stringify(diagnostics.href)});
    try {
      throwDiagnosticProblems('later operation', [first.message]);
    } catch (error) {
      console.log(JSON.stringify(rendererFailure(error).diagnostics.map(entry => entry.code)));
    }
  `, false);
  assert.deepEqual(JSON.parse(output), ['layout/constraint']);
});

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

test('configured browser compilers keep brand rejection, Git notices and the sourceEvidence boundary', () => {
  for (const useDiagnosticMessageIndex of [true, false]) {
    const compile = browser.createBrowserWorkflowCompiler({ useDiagnosticMessageIndex });
    for (const brand of ['github', { url: 'https://example.com', sha256: 'a'.repeat(64) }]) {
      const workflow = canvasWorkflow();
      workflow.nodes[0].brand = brand;
      workflow.meta.repository = { url: 'https://github.com/example/project', revision: 'a'.repeat(40) };
      const result = compile({ workflow });
      assert.deepEqual(result, browser.compileWorkflow({ workflow }));
      assert.equal(result.ok, false);
      assert.equal(result.svg, undefined);
      assert.equal(result.diagnostics[0].code, 'browser/unsupported-brand');
      assert.equal(result.notices[0].code, 'browser/git-evidence-unverified');
    }
    for (const evidence of ['repository', 'sources']) {
      const workflow = canvasWorkflow();
      delete workflow.edges[0].labelAt;
      if (evidence === 'repository') workflow.meta.repository = { url: 'https://github.com/example/project', revision: 'a'.repeat(40) };
      else workflow.nodes[0].sources = [{ path: 'src/main.mjs', line: 1 }];
      const result = compile({ workflow });
      assert.equal(result.ok, true);
      assert.deepEqual(result.notices.map(({ code }) => code), ['browser/git-evidence-unverified']);
    }
    const options = { workflow: canvasWorkflow() };
    Object.defineProperty(options, 'sourceEvidence', { get() { throw new Error('browser must not consume Node sourceEvidence'); } });
    assert.deepEqual(compile(options), compile({ workflow: options.workflow }));
  }
});

test('browser reports a brand restriction before schema errors and keeps the Git notice', () => {
  const workflow = canvasWorkflow();
  workflow.meta.locale = 42;
  workflow.nodes[0].brand = 'github';
  workflow.nodes[0].sources = [{ path: 'src/main.mjs', line: 1 }];
  const result = browser.compileWorkflow({ workflow });
  assert.deepEqual(result.diagnostics.map(entry => entry.code), ['browser/unsupported-brand']);
  assert.equal(result.diagnostics[0].subject.path, '/nodes/0/brand');
  assert.deepEqual(result.receipt, { contract: 'fixed-v1', ok: false, diagnostics: result.diagnostics });
  assert.deepEqual(result.notices.map(entry => entry.code), ['browser/git-evidence-unverified']);
});

test('alternating policies and documents restore diagnostic state, suppression and exception state', async () => {
  const core = await import('../archify/renderers/shared/diagnostics-core.mjs');
  const compilers = [false, true].map(useDiagnosticMessageIndex => browser.createBrowserWorkflowCompiler({ useDiagnosticMessageIndex }));
  const first = canvasWorkflow();
  const second = canvasWorkflow();
  second.edges[0] = { ...second.edges[0], id: 'second', labelAt: [-60, 220] };
  const valid = canvasWorkflow();
  delete valid.edges[0].labelAt;
  const warning = structuredClone(valid);
  warning.meta.locale = 'zz';
  const inputs = [first, second, valid, warning, first];
  const expected = compilers.map(compile => inputs.map(workflow => structuredClone(compile({ workflow: structuredClone(workflow) }))));
  for (const messageLookup of [false, true]) {
    core.withIsolatedDiagnosticRecording(() => {
      const outer = { code: 'test/outer', message: 'outer warning', severity: 'warning', subject: { id: 'outer' } };
      core.recordDiagnostic(outer);
      const recorded = core.recordedDiagnostics();
      for (let index = 0; index < inputs.length; index += 1) {
        for (const policy of [1, 0, 1, 0]) {
          assert.deepEqual(compilers[policy]({ workflow: structuredClone(inputs[index]) }), expected[policy][index]);
          assert.deepEqual(core.recordedDiagnostics(), recorded);
        }
      }
      for (const [policy, compile] of compilers.entries()) {
        const crash = canvasWorkflow();
        const error = new TypeError('diagnostic options internal probe');
        Object.defineProperty(crash.meta, 'locale', { get() { throw error; } });
        // The upstream validator catch returns this failure; context/render errors still throw.
        const failed = compile({ workflow: crash });
        assert.equal(failed.ok, false);
        assert.equal(failed.diagnostics[0].code, 'workflow/input-contract');
        assert.deepEqual(failed.diagnostics[0].evidence, { reason: error.message });
        assert.deepEqual(core.recordedDiagnostics(), recorded);
        assert.deepEqual(compile({ workflow: structuredClone(valid) }), expected[policy][2]);
        core.withDiagnosticRecordingSuppressed(() => {
          const result = compile({ workflow: canvasWorkflow() });
          assert.equal(result.diagnostics[0].code, policy ? 'composition/label-canvas-containment' : 'layout/constraint');
          assert.deepEqual(result, expected[policy][0]);
          core.recordDiagnostic({ code: 'test/suppressed', message: 'must stay suppressed' });
        });
        assert.deepEqual(core.recordedDiagnostics(), recorded);
      }
      assert.throws(() => core.throwDiagnosticProblems('outer', [outer.message]), error => {
        assert.equal(error.archifyDiagnostics[0].code, messageLookup ? outer.code : 'layout/constraint');
        return true;
      });
    }, { messageLookup });
  }
  for (const row of expected) assert.equal(row[3].receipt.diagnostics.filter(d => d.code === 'i18n/locale-fallback').length, 1);
});

for (const order of ['node-first', 'browser-first']) {
  for (const format of ['json', 'human']) {
    test(`explicit browser policies survive ${order} imports and ${format} Node initialization`, () => {
      const expected = [nodeResult(false), nodeResult(true)];
      const browserUrl = new URL('../archify/renderers/workflow/workflow-compiler-browser.mjs', import.meta.url).href;
      const nodeUrl = new URL('../archify/renderers/workflow/workflow-compiler.mjs', import.meta.url).href;
      const diagnosticsUrl = new URL('../archify/renderers/shared/diagnostics.mjs', import.meta.url).href;
      const program = `
        import assert from 'node:assert/strict';
        const workflow = ${JSON.stringify(canvasWorkflow())};
        const expected = ${JSON.stringify(expected)};
        async function initializeNode() {
          await import(${JSON.stringify(diagnosticsUrl)});
          const node = await import(${JSON.stringify(nodeUrl)});
          node.compileWorkflow({ workflow: structuredClone(workflow) });
        }
        if (${JSON.stringify(order)} === 'node-first') await initializeNode();
        const browser = await import(${JSON.stringify(browserUrl)});
        const compilers = [false, true].map(useDiagnosticMessageIndex => browser.createBrowserWorkflowCompiler({ useDiagnosticMessageIndex }));
        function verify() {
          for (const policy of [1, 0, 1, 0]) assert.deepEqual(compilers[policy]({ workflow: structuredClone(workflow) }), expected[policy]);
          assert.deepEqual(browser.compileWorkflow({ workflow: structuredClone(workflow) }), expected[0]);
        }
        verify();
        if (${JSON.stringify(order)} === 'browser-first') await initializeNode();
        verify();
      `;
      runInFreshProcess(program, format === 'json');
    });
  }
}
