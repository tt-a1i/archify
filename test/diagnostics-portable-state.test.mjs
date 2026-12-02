import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  recordDiagnostic,
  recordedDiagnostics,
  withIsolatedDiagnosticRecording,
} from '../archify/renderers/shared/diagnostics-core.mjs';

const coreUrl = new URL('../archify/renderers/shared/diagnostics-core.mjs', import.meta.url);

test('diagnostic core source remains text-reviewable without literal NUL bytes', () => {
  assert.equal(fs.readFileSync(coreUrl).includes(0), false);
});

test('diagnostic deduplication preserves code, message and subject identity', () => {
  withIsolatedDiagnosticRecording(() => {
    const entry = { code: 'test/duplicate', message: 'same message', subject: { id: 'a' } };
    recordDiagnostic(entry);
    recordDiagnostic({ ...entry, evidence: { ignoredForIdentity: true } });
    recordDiagnostic({ ...entry, code: 'test/other' });
    recordDiagnostic({ ...entry, message: 'another message' });
    recordDiagnostic({ ...entry, subject: { id: 'b' } });
    assert.deepEqual(recordedDiagnostics().map(({ code, message, subject }) => ({ code, message, subject })), [
      entry,
      { ...entry, code: 'test/other' },
      { ...entry, message: 'another message' },
      { ...entry, subject: { id: 'b' } },
    ]);
  });
});

for (const order of ['node-first', 'browser-first']) {
  for (const format of ['human', 'json']) {
    test(`browser diagnostics remain independent with ${order} imports and ${format} Node diagnostics`, () => {
      const program = `
        import assert from 'node:assert/strict';
        const core = await import(${JSON.stringify(coreUrl.href)});
        const nodeUrl = ${JSON.stringify(new URL('../archify/renderers/workflow/workflow-compiler.mjs', import.meta.url).href)};
        const nodeDiagnosticsUrl = ${JSON.stringify(new URL('../archify/renderers/shared/diagnostics.mjs', import.meta.url).href)};
        const browserUrl = ${JSON.stringify(new URL('../archify/renderers/workflow/workflow-compiler-browser.mjs', import.meta.url).href)};
        if (${JSON.stringify(order)} === 'node-first') {
          await import(nodeDiagnosticsUrl);
          await import(nodeUrl);
        }
        const { compileWorkflow: browser } = await import(browserUrl);
        const valid = {
          schema_version: 1, diagram_type: 'workflow',
          meta: { title: 'Diagnostic isolation', output: 'isolation.html', quality_profile: 'showcase', legend: { mode: 'hidden' } },
          lanes: [{ id: 'main', label: 'Main' }],
          nodes: [
            { id: 'a', lane: 'main', col: 0, type: 'backend', label: 'A' },
            { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
          ],
          edges: [{ id: 'ab', from: 'a', to: 'b', label: 'send' }],
        };
        const invalid = structuredClone(valid);
        invalid.edges[0].labelAt = [760, 220];
        const warning = structuredClone(valid);
        warning.meta.locale = 'zz';
        const inputs = [valid, invalid, {}, warning, valid];
        const before = inputs.map(workflow => browser({ workflow }));
        assert.equal(before[0].ok, true);
        assert.equal(before[1].ok, false);
        assert.equal(before[1].diagnostics[0].code, 'layout/constraint');
        assert.equal(before[3].receipt.diagnostics.filter(d => d.code === 'i18n/locale-fallback').length, 1);
        if (${JSON.stringify(order)} === 'browser-first') await import(nodeDiagnosticsUrl);
        const { compileWorkflow: node } = await import(nodeUrl);
        for (const messageLookup of [true, false, true]) {
          core.setDiagnosticMessageLookup(messageLookup);
          core.withIsolatedDiagnosticRecording(() => {
            const outer = { code: 'test/outer', message: 'outer warning', severity: 'warning', subject: { id: 'outer' } };
            core.recordDiagnostic(outer);
            const recorded = core.recordedDiagnostics();
            for (const workflow of inputs) node({ workflow });
            assert.deepEqual(inputs.map(workflow => browser({ workflow })), before);
            assert.deepEqual(core.recordedDiagnostics(), recorded);
            // The browser must restore the caller's lookup policy as well as recording state.
            assert.throws(() => core.throwDiagnosticProblems('outer', [outer.message]), error => {
              assert.equal(error.archifyDiagnostics[0].code, messageLookup ? outer.code : 'layout/constraint');
              return true;
            });
            core.withDiagnosticRecordingSuppressed(() => {
              browser({ workflow: invalid });
              core.recordDiagnostic({ code: 'test/suppressed', message: 'not recorded' });
            });
            assert.ok(!core.recordedDiagnostics().some(d => d.code === 'test/suppressed'));
          });
        }
      `;
      const env = { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: format === 'json' ? 'json' : '' };
      const result = spawnSync(process.execPath, ['--input-type=module', '--eval', program], {
        encoding: 'utf8', env, timeout: 15000,
      });
      assert.equal(result.status, 0, result.stderr || result.error?.message);
    });
  }
}
