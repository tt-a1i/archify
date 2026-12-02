import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const skillRoot = fileURLToPath(new URL('../archify/', import.meta.url));
const cli = path.join(skillRoot, 'bin/archify.mjs');

function fixture(type) {
  const common = {
    schema_version: 1,
    diagram_type: type,
    meta: { title: 'Legacy diagnostic contract', output: 'diagram.html', quality_profile: 'showcase', viewBox: [720, 360], legend: { mode: 'hidden' } },
  };
  if (type === 'dataflow') return {
    ...common,
    stages: [{ label: 'A' }, { label: 'B' }],
    nodes: [
      { id: 'a', type: 'backend', label: 'A', stage: 0, row: 0 },
      { id: 'b', type: 'backend', label: 'B', stage: 1, row: 0 },
    ],
    flows: [{ id: 'ab', from: 'a', to: 'b', label: 'send', labelAt: [760, 220] }],
  };
  return {
    ...common,
    components: [
      { id: 'a', type: 'backend', label: 'A', pos: [80, 100], size: [120, 60] },
      { id: 'b', type: 'backend', label: 'B', pos: [400, 100], size: [120, 60] },
    ],
    connections: [{ id: 'ab', from: 'a', to: 'b', label: 'send', route: 'straight', fromSide: 'right', toSide: 'left', labelAt: [760, 220] }],
  };
}

// These expectations characterize the fixed authored label on the upstream
// baseline, including the ordinary/JSON policy difference that callers retain.
function expectedFailure(type, json) {
  const collection = type === 'dataflow' ? 'flows' : 'connections';
  const rect = type === 'dataflow' ? [743, 209, 34, 16] : [745, 210, 30, 14];
  const overflow = type === 'dataflow' ? 57 : 55;
  const authored = type === 'dataflow' ? 'labelAt' : 'route/fromSide/toSide/labelAt';
  const fix = `if the authored ${authored} are not required by the user, remove them so the renderer can re-plan; otherwise preserve that intent and adjust labelAt, labelDx, labelDy, or labelSegment; otherwise enlarge meta.viewBox`;
  const message = `[composition/label-canvas-containment] showcase ${type} label "send" on ${collection}[0] id "ab" "a" -> "b" extends past the right edge by ${overflow}px (label rect [${rect.join(', ')}]; viewBox 720x360) — ${fix}.`;
  const diagnostic = {
    code: json ? 'composition/label-canvas-containment' : 'layout/constraint',
    severity: 'error',
    message,
    subject: json ? { diagramType: type, collection, index: 0, id: 'ab', from: 'a', to: 'b' } : { diagramType: type },
    evidence: json ? { label: 'send', labelRect: { x: rect[0], y: rect[1], width: rect[2], height: rect[3] }, viewBox: [720, 360], overflowPx: { right: overflow }, tolerancePx: 0.5 } : {},
    supportedFixes: json ? [fix] : [],
  };
  const error = `${type === 'dataflow' ? 'Data-flow' : 'Architecture'} layout validation failed:\n- ${message}`;
  return { error, diagnostics: [diagnostic] };
}

function workspace(t, type) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-legacy-diagnostics-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const input = path.join(cwd, 'source.json');
  const output = path.join(cwd, 'diagram.html');
  fs.writeFileSync(input, JSON.stringify(fixture(type)));
  return { cwd, input, output };
}

function run(args, json, cwd) {
  return spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH || ''}`,
      ARCHIFY_DIAGNOSTIC_FORMAT: json ? 'json' : '',
      ARCHIFY_QUALITY_PROFILE: '',
      ARCHIFY_UPDATE_CHECK_DISABLED: '1',
      NODE_NO_WARNINGS: '1',
    },
  });
}

for (const json of [false, true]) {
  const mode = json ? 'JSON' : 'ordinary';
  test(`legacy Dataflow API preserves complete ${mode} failure diagnostics`, () => {
    const compiler = pathToFileURL(path.join(skillRoot, 'renderers/dataflow/dataflow-compiler.mjs')).href;
    const script = `const { compileDataflow } = await import(${JSON.stringify(compiler)});
      const dataflow = ${JSON.stringify(fixture('dataflow'))};
      const before = JSON.stringify(dataflow);
      try { compileDataflow({ dataflow }); process.exitCode = 2; }
      catch (error) { console.log(JSON.stringify({ name: error.name, error: error.message, diagnostics: error.archifyDiagnostics, inputUnchanged: JSON.stringify(dataflow) === before })); }`;
    const result = run(['--input-type=module', '-e', script], json);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.signal, null);
    assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), { name: 'Error', ...expectedFailure('dataflow', json), inputUnchanged: true });
  });

  for (const entry of ['direct', 'public']) {
    test(`legacy Dataflow ${entry} render preserves ${mode} output channels and diagnostics`, t => {
      const { cwd, input, output } = workspace(t, 'dataflow');
      const renderer = path.join(skillRoot, 'renderers/dataflow/render-dataflow.mjs');
      const args = entry === 'direct' ? [renderer, input, output] : [cli, 'render', 'dataflow', input, output];
      const result = run(args, json, cwd);
      assert.ifError(result.error);
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.signal, null);
      assert.equal(result.stdout, '');
      const expected = expectedFailure('dataflow', json);
      if (json) {
        const receipt = { schemaVersion: 1, ok: false, source: 'renderer', ...expected };
        assert.deepEqual(JSON.parse(result.stderr), receipt);
        assert.equal(result.stderr, `${JSON.stringify(receipt)}\n`);
      } else {
        assert.equal(result.stderr, `${expected.error}\n[layout/constraint] ${expected.diagnostics[0].message}\n`);
      }
      assert.equal(fs.existsSync(output), false);
    });
  }

  test(`legacy Architecture layout JSON preserves ${mode} diagnostics and channels`, t => {
    const { cwd, input, output } = workspace(t, 'architecture');
    const renderer = path.join(skillRoot, 'renderers/architecture/render-architecture.mjs');
    const result = run([renderer, input, output, '--layout-json'], json, cwd);
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.signal, null);
    assert.equal(result.stderr, '');
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.source, 'renderer');
    assert.equal(receipt.schemaVersion, 1);
    assert.equal(receipt.contract, 'archify-architecture-layout-v1');
    const expected = expectedFailure('architecture', json);
    assert.equal(receipt.error, expected.error);
    assert.deepEqual(receipt.diagnostics, expected.diagnostics);
    assert.equal(result.stdout, `${JSON.stringify(receipt, null, 2)}\n`);
    assert.equal(fs.existsSync(output), false);
  });

  test(`legacy renderer failure keeps distinct same-message targets in ${mode} mode`, () => {
    const helper = pathToFileURL(path.join(skillRoot, 'renderers/shared/diagnostics.mjs')).href;
    const warning = { code: 'test/warning', severity: 'warning', message: 'earlier warning', subject: {}, evidence: {}, supportedFixes: [] };
    const details = ['first', 'second'].map(id => ({
      code: 'test/distinct-target', severity: 'error', message: 'same message',
      subject: { id }, evidence: { target: id }, supportedFixes: [`repair ${id}`],
    }));
    const script = `const { recordDiagnostic, throwDiagnosticError, rendererFailure } = await import(${JSON.stringify(helper)});
      recordDiagnostic(${JSON.stringify(warning)});
      try { throwDiagnosticError('Two targets rejected', ${JSON.stringify(details)}); }
      catch (error) { console.log(JSON.stringify(rendererFailure(error))); }`;
    const result = run(['--input-type=module', '-e', script], json);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), {
      schemaVersion: 1, ok: false, source: 'renderer', error: 'Two targets rejected',
      diagnostics: json ? [warning, ...details] : details,
    });
  });
}
