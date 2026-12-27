import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertCheckFailureReceipt, cli, deliveryProvenancePath, run,
  runFast, sha256, skillRoot, tmp,
} from './helpers/cli.mjs';

test('cli: check accepts --json and emits the receipt', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'check-json-flag.html');

  const delivered = run(['deliver', 'workflow', input, out, '--json']);
  assert.equal(delivered.status, 0, delivered.stderr);

  const checked = run(['check', out, '--json']);
  assert.equal(checked.status, 0, checked.stderr);
  const receipt = JSON.parse(checked.stdout);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.provenance, 'current');
});

test('cli: using the existing receipt as input fails before invalidating the previous delivery', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'receipt-as-input.html');
  assert.equal(run(['deliver', 'workflow', input, out, '--json']).status, 0);
  const sidecar = deliveryProvenancePath(out);
  const prior = fs.readFileSync(sidecar);
  const failed = run(['deliver', 'workflow', sidecar, out, '--json']);
  assert.equal(failed.status, 1);
  const failure = JSON.parse(failed.stdout);
  assert.equal(failure.stage, 'prepare');
  assert.equal(failure.diagnostics[0].code, 'output/meta-path-syntax');
  assert.deepEqual(fs.readFileSync(sidecar), prior);
  for (const flags of [[], ['--require-provenance']]) {
    const checked = run(['check', out, ...flags]);
    assert.equal(checked.status, 0);
    assert.equal(JSON.parse(checked.stdout).provenance, 'current');
  }
  assert.equal(run(['deliver', 'workflow', input, out, '--json']).status, 0);
  assert.equal(run(['check', out, '--require-provenance']).status, 0);
});

test('cli: provenance strictness distinguishes lower-level render output from delivered output', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'unknown-provenance.html');
  assert.equal(run(['render', 'workflow', input, out]).status, 0);

  const permissive = run(['check', out]);
  assert.equal(permissive.status, 0);
  assert.equal(JSON.parse(permissive.stdout).provenance, 'unknown');

  const strict = run(['check', out, '--require-provenance']);
  assert.equal(strict.status, 1);
  assert.equal(JSON.parse(strict.stdout).diagnostics[0].code, 'delivery/provenance-required');

  const visualStrict = run(['visual-check', out, '--json', '--require-provenance']);
  assert.equal(visualStrict.status, 1);
  assert.equal(JSON.parse(visualStrict.stdout).diagnostics[0].code, 'delivery/provenance-required');
});

test('cli: strict provenance rejects null, incomplete current, and unsupported-schema sidecars', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'malformed-current-provenance.html');
  const sidecar = deliveryProvenancePath(out);
  assert.equal(run(['deliver', 'workflow', input, out, '--json']).status, 0);
  const valid = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
  const incompleteCurrent = { ...valid };
  delete incompleteCurrent.receiptId;
  const unsupportedSchema = { ...valid, schemaVersion: 999 };

  for (const [name, value] of [
    ['null', null],
    ['incomplete-current', incompleteCurrent],
    ['unsupported-schema', unsupportedSchema],
  ]) {
    fs.writeFileSync(sidecar, `${JSON.stringify(value)}\n`);
    const checked = run(['check', out, '--require-provenance']);
    assert.equal(checked.status, 1, `${name}: ${checked.stderr || checked.stdout}`);
    assertCheckFailureReceipt(
      JSON.parse(checked.stdout),
      out,
      /^delivery\/provenance-invalid$/,
    );
  }
});

test('cli: a dangling delivery sidecar is invalid rather than absent', t => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'dangling-provenance.html');
  const sidecar = deliveryProvenancePath(out);
  assert.equal(run(['render', 'workflow', input, out]).status, 0);
  try {
    fs.symlinkSync(path.join(tmp, 'missing-provenance-target.json'), sidecar, 'file');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
      t.skip('symlink creation requires permission');
      return;
    }
    throw error;
  }

  for (const args of [
    ['check', out],
    ['check', out, '--require-provenance'],
  ]) {
    const checked = run(args);
    assert.equal(checked.status, 1, checked.stderr || checked.stdout);
    assertCheckFailureReceipt(
      JSON.parse(checked.stdout),
      out,
      /^delivery\/provenance-invalid$/,
    );
  }
});

test('cli: strict check cannot attach prior provenance after the artifact changes mid-check', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const replacementInput = path.join(skillRoot, 'examples/incident-response.workflow.json');
  const out = path.join(tmp, 'provenance-check-race.html');
  const replacement = path.join(tmp, 'provenance-check-race-replacement.html');
  assert.equal(run(['deliver', 'workflow', input, out, '--json']).status, 0);
  assert.equal(run(['render', 'workflow', replacementInput, replacement]).status, 0);
  const originalSha256 = sha256(out);
  assert.notEqual(sha256(replacement), originalSha256);

  const wrapper = path.join(tmp, 'provenance-check-race-wrapper.mjs');
  fs.writeFileSync(wrapper, `
import fs from 'node:fs';
const openSync = fs.openSync;
const artifactPath = fs.realpathSync.native(${JSON.stringify(out)});
let artifactOpens = 0;
let replaced = false;
fs.openSync = (file, ...args) => {
  if (String(file) === artifactPath) artifactOpens += 1;
  if (!replaced && String(file) === artifactPath && artifactOpens === 2) {
    replaced = true;
    fs.copyFileSync(${JSON.stringify(replacement)}, artifactPath);
  }
  return openSync(file, ...args);
};
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'check', ${JSON.stringify(out)}, '--require-provenance'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
  const checked = spawnSync(process.execPath, [wrapper], { cwd: skillRoot, encoding: 'utf8' });

  assert.equal(checked.status, 1, checked.stderr || checked.stdout);
  assert.notEqual(sha256(out), originalSha256);
  assertCheckFailureReceipt(
    JSON.parse(checked.stdout),
    out,
    /^(?:delivery\/(?:provenance-mismatch|artifact-changed)|input\/artifact-unreadable)$/,
  );
});

test('cli: check validates rendered html', () => {
  const out = path.join(tmp, 'workflow-check.html');
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  assert.equal(run(['render', 'workflow', input, out]).status, 0);

  const result = run(['check', out]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"ok": true/);
});

test('cli: check rejects unknown options and extra positionals', async () => {
  const out = path.join(tmp, 'workflow-check-args.html');
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  assert.equal(run(['render', 'workflow', input, out]).status, 0);

  const unknown = await runFast(['check', '--strict-json', out]);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown check option "--strict-json"/);

  const strict = run(['check', '--require-provenance', out]);
  assert.equal(strict.status, 1);
  assert.equal(JSON.parse(strict.stdout).diagnostics[0].code, 'delivery/provenance-required');

  const extra = await runFast(['check', out, 'ignored-extra']);
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /Usage:/);
});

test('cli: validate emits structured json without keeping html output', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const before = new Set(fs.readdirSync(tmp));
  const result = run(['validate', 'workflow', input, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.type, 'workflow');
  assert.equal(parsed.checks.length, 9);
  assert.equal(parsed.composition.profile, 'showcase');
  assert.deepEqual(parsed.composition.summary, { errors: 0, warnings: 0 });
  assert.equal(parsed.composition.metrics.containerBorderRuns, 0);
  assert.equal(parsed.composition.metrics.ambiguousCorridors, 0);
  assert.deepEqual(new Set(fs.readdirSync(tmp)), before);
});

test('cli: validation and delivery retain successful Workflow compiler warnings', t => {
  const dir = fs.mkdtempSync(path.join(tmp, 'workflow-warnings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [scene, groups] of [
    ['release-delivery', ['Blocking checks']],
    ['incident-response', ['Incident command', 'If impact persists']],
  ]) {
    const input = path.join(dir, `${scene}.workflow.json`);
    const spec = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', `${scene}.workflow.json`), 'utf8'));
    // Reproduce a covered caption with too little header space to move it.
    for (const group of spec.groups) if (groups.includes(group.label)) group.toCol = group.fromCol;
    fs.writeFileSync(input, JSON.stringify(spec));
    const validated = run(['validate', 'workflow', input, '--json']);
    const output = path.join(dir, `${scene}.html`);
    const delivered = run(['deliver', 'workflow', input, output, '--no-update-notice', '--json']);
    assert.equal(validated.status, 0, validated.stderr || validated.stdout);
    assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
    const validation = JSON.parse(validated.stdout);
    const delivery = JSON.parse(delivered.stdout);
    assert.equal(validation.ok, true);
    assert.equal(delivery.ok, true);
    const captionWarnings = ({ diagnostics = [] }) => diagnostics.filter(entry => entry.code === 'workflow/group-caption-obscured');
    const warnings = captionWarnings(validation);
    assert.deepEqual(warnings.map(({ subject }) => subject.label).sort(), groups.sort());
    assert.ok(warnings.every(entry => entry.severity === 'warning'));
    assert.deepEqual(captionWarnings(delivery), warnings);

    const renderedPath = path.join(dir, `${scene}-direct.html`);
    const rendered = run(['render', 'workflow', input, renderedPath]);
    assert.equal(rendered.status, 0, rendered.stderr || rendered.stdout);
    assert.ok(fs.readFileSync(output).equals(fs.readFileSync(renderedPath)), scene);
  }
});

test('cli: validate JSON exposes only the primary v1 column-capacity diagnostic', () => {
  const input = path.join(tmp, 'pinned-column-capacity.workflow.json');
  fs.writeFileSync(input, `${JSON.stringify({
    schema_version: 1,
    diagram_type: 'workflow',
    meta: {
      title: 'Pinned issue 126 diagnostic boundary',
      output: 'pinned-column-capacity.html',
      viewBox: [720, 400],
      legend: { mode: 'hidden' },
    },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'a', lane: 'main', col: 1, type: 'backend', label: 'A' },
      { id: 'b', lane: 'main', col: 2, type: 'backend', label: 'B' },
    ],
    edges: [{
      id: 'ab',
      from: 'a',
      to: 'b',
      fromSide: 'top',
      toSide: 'top',
      via: [[220, 60], [300, 60]],
    }],
  }, null, 2)}\n`);

  const result = run(['validate', 'workflow', input, '--json'], {
    env: { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: 'json' },
  });

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.stderr, '');
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.command, 'validate');
  assert.equal(failure.stage, 'render');
  assert.equal(failure.type, 'workflow');
  assert.equal(failure.diagnostics.length, 1, JSON.stringify(failure.diagnostics, null, 2));
  const [primary] = failure.diagnostics;
  assert.equal(primary.code, 'workflow/column-capacity');
  assert.equal(primary.subject.edge, 'ab');
  assert.equal(primary.subject.fromCol, 1);
  assert.equal(primary.subject.toCol, 2);
  assert.ok(primary.supportedFixes.length > 0);
  assert.ok(failure.diagnostics.every(({ code }) => (
    code !== 'workflow/explicit-pin-conflict' && code !== 'workflow/viewbox-capacity'
  )));
});

test('cli: validate accepts deliverable headers including narrow glyphs and wrapping text', () => {
  // h1 and .subtitle wrap; even an unbreakable run of narrow glyphs fits the
  // widest viewport, so validation must not second-guess the browser with a
  // static width estimate.
  const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/agent-tool-call.workflow.json'), 'utf8'));
  source.meta.title = 'i'.repeat(205);
  source.meta.subtitle = 'a reasonably long subtitle sentence that wraps onto multiple lines inside the viewer header without any need for overflow'.repeat(2);
  const input = path.join(tmp, 'narrow-glyph-header.workflow.json');
  fs.writeFileSync(input, JSON.stringify(source));
  const result = run(['validate', 'workflow', input, '--json']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).ok, true);
});

test('cli: --quality overrides the source profile for render, validate, and deliver', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'workflow-standard.html');
  const rendered = run(['render', 'workflow', input, out, '--quality', 'standard']);
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.match(fs.readFileSync(out, 'utf8'), /data-quality-profile="standard"/);

  const validated = run(['validate', 'workflow', input, '--quality=standard', '--json']);
  assert.equal(validated.status, 0, validated.stderr);
  assert.equal(JSON.parse(validated.stdout).composition.profile, 'standard');

  const deliveredOut = path.join(tmp, 'workflow-delivered-standard.html');
  const delivered = run(['deliver', 'workflow', input, deliveredOut, '--quality=standard', '--json']);
  assert.equal(delivered.status, 0, delivered.stderr);
  assert.equal(JSON.parse(delivered.stdout).validation.compositionProfile, 'standard');
});

for (const source of [undefined, 'standard', 'showcase']) {
  for (const override of [undefined, 'standard', 'showcase']) {
    test(`cli: architecture quality with JSON ${source ?? 'omitted'} and --quality ${override ?? 'omitted'}`, async () => {
      const input = path.join(tmp, 'quality.architecture.json');
      const flags = override ? ['--quality', override] : [];
      const showcase = (override ?? source) === 'showcase';
      async function validate(connection) {
        fs.writeFileSync(input, JSON.stringify({
          schema_version: 1, diagram_type: 'architecture',
          meta: { title: 'Access', output: 'access.html', viewBox: [480, 240], quality_profile: source },
          // Leave a 60px gap and no space to move a wide label above or below the endpoints.
          components: [
            { id: 'client', type: 'frontend', label: 'Client', pos: [80, 20], size: [120, 200] },
            { id: 'api', type: 'backend', label: 'API', pos: [260, 20], size: [120, 200] },
          ],
          connections: [{ from: 'client', to: 'api', ...connection }],
        }));
        const result = await runFast(['validate', 'architecture', input, '--json', ...flags], {
          env: { ...process.env, ARCHIFY_QUALITY_PROFILE: '' },
        });
        assert.equal(result.stderr, '');
        return { status: result.status, diagnostics: JSON.parse(result.stdout).diagnostics ?? [] };
      }

      const route = await validate({ fromSide: 'bottom', toSide: 'bottom', via: [[140, 900], [320, 900]] });
      assert.equal(route.status, showcase ? 1 : 0, JSON.stringify(route.diagnostics));
      for (const code of ['layout/route-out-of-bounds', 'composition/excessive-route-detour']) {
        assert.equal(route.diagnostics.some(issue => issue.code === code), showcase, code);
      }

      const label = await validate({ label: 'Authenticate user' });
      assert.equal(label.status, 1);
      const gap = label.diagnostics.find(issue => issue.code === 'composition/label-gap');
      assert.equal(Boolean(gap), showcase);
      if (showcase) {
        assert.equal(gap.evidence.clearGapPx, 60);
        assert.ok(gap.evidence.minimumGapPx > gap.evidence.clearGapPx);
      } else {
        assert.ok(label.diagnostics.some(issue => issue.code === 'architecture/connection-label-overlap'));
      }
    });
  }
}

test('cli: rejects an unknown quality profile', async () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const result = await runFast(['validate', 'workflow', input, '--quality', 'hero']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Expected standard or showcase/);
});

test('cli: rejects a quality flag without a value', async () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  for (const args of [
    ['validate', 'workflow', input, '--quality'],
    ['deliver', 'workflow', input, '--quality='],
    ['validate', 'workflow', input, '--quality='],
  ]) {
    const result = await runFast(args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--quality requires standard or showcase/);
  }
});

test('cli: validate rejects unknown flags, layout-json assignment typos, and extra positionals', async () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const cases = [
    {
      args: ['validate', 'workflow', input, '--layout-json', '--bogus'],
      pattern: /Unknown validate option "--bogus"/,
    },
    {
      args: ['validate', 'workflow', input, '--layout-json=true'],
      pattern: /Unknown validate option "--layout-json=true"/,
    },
    {
      args: ['validate', 'workflow', input, 'unexpected-output.html', '--layout-json'],
      pattern: /Usage:/,
    },
  ];

  for (const { args, pattern } of cases) {
    const result = await runFast(args);
    assert.equal(result.status, 2, `${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, pattern);
  }
});

test('cli: validate --layout-json keeps one contract across all native diagram types', () => {
  const examples = {
    architecture: 'web-app.architecture.json',
    workflow: 'agent-tool-call.workflow.json',
    sequence: 'cache-miss-request.sequence.json',
    dataflow: 'event-stream.dataflow.json',
    lifecycle: 'agent-run.lifecycle.json',
    erd: 'orders.erd.json',
    class: 'payments.class.json',
    tree: 'payment-platform.tree.json',
    timeline: 'payment-incident.timeline.json',
    waterfall: 'checkout-request.waterfall.json',
  };
  for (const [type, file] of Object.entries(examples)) {
    const result = run(['validate', type, path.join(skillRoot, 'examples', file), '--layout-json', '--json']);
    assert.equal(result.status, 0, `${type}: ${result.stderr || result.stdout}`);
    assert.equal(result.stderr, '', type);
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, true, type);
    assert.equal(report.diagram_type, type);
    assert.equal(report.viewBox.length, 2, `${type} layout report should expose viewBox`);
  }
});

test('cli: validate --json --with-layout returns the verdict and the --layout-json report together for every native type', () => {
  const examples = {
    architecture: 'web-app.architecture.json',
    workflow: 'agent-tool-call.workflow.json',
    sequence: 'cache-miss-request.sequence.json',
    dataflow: 'event-stream.dataflow.json',
    lifecycle: 'agent-run.lifecycle.json',
    erd: 'orders.erd.json',
    class: 'payments.class.json',
    tree: 'payment-platform.tree.json',
    timeline: 'payment-incident.timeline.json',
    waterfall: 'checkout-request.waterfall.json',
  };
  // validate owns its working directory under os.tmpdir(); point that at an
  // empty directory so a leaked layout report or artifact is observable.
  const validateTemp = fs.mkdtempSync(path.join(tmp, 'with-layout-temp-'));
  const env = { ...process.env, TMPDIR: validateTemp, TMP: validateTemp, TEMP: validateTemp };
  for (const [type, file] of Object.entries(examples)) {
    const input = path.join(skillRoot, 'examples', file);
    const combined = run(['validate', type, input, '--json', '--with-layout'], { env });
    assert.equal(combined.status, 0, `${type}: ${combined.stderr || combined.stdout}`);
    const { layout, ...verdict } = JSON.parse(combined.stdout);
    const separate = run(['validate', type, input, '--layout-json']);
    assert.equal(separate.status, 0, `${type}: ${separate.stderr || separate.stdout}`);
    assert.deepEqual(layout, JSON.parse(separate.stdout), `${type}: layout must match --layout-json`);
    if (type === 'architecture') {
      const plain = run(['validate', type, input, '--json']);
      assert.equal(plain.status, 0, plain.stderr);
      assert.deepEqual(verdict, JSON.parse(plain.stdout), 'the verdict must match validate --json');
    } else {
      assert.equal(verdict.ok, true, type);
      assert.equal(verdict.nextAction.command, 'finalize', type);
    }
    assert.deepEqual(fs.readdirSync(validateTemp), [], `${type}: validate must remove its working directory`);
  }
});

test('cli: --with-layout is the only way to request a layout report through the CLI environment', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const callerReport = path.join(tmp, 'caller-layout-report.json');
  const env = { ...process.env, ARCHIFY_LAYOUT_REPORT_PATH: callerReport };
  const plain = run(['validate', 'workflow', input, '--json'], { env });
  assert.equal(plain.status, 0, plain.stderr || plain.stdout);
  assert.equal(JSON.parse(plain.stdout).layout, undefined);
  assert.equal(fs.existsSync(callerReport), false);

  const combined = run(['validate', 'workflow', input, '--json', '--with-layout'], { env });
  assert.equal(combined.status, 0, combined.stderr || combined.stdout);
  assert.equal(JSON.parse(combined.stdout).layout.diagram_type, 'workflow');
  assert.equal(fs.existsSync(callerReport), false);

  fs.writeFileSync(callerReport, 'caller-owned file');
  const rendered = run(['render', 'workflow', input, path.join(tmp, 'ambient-layout-report.html')], { env });
  assert.equal(rendered.status, 0, rendered.stderr || rendered.stdout);
  assert.equal(fs.readFileSync(callerReport, 'utf8'), 'caller-owned file');
});

test('cli: validate --with-layout starts the renderer and checker once and rejects missing or invalid layout reports', () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const validateTemp = fs.mkdtempSync(path.join(tmp, 'with-layout-failure-temp-'));
  const env = { ...process.env, TMPDIR: validateTemp, TMP: validateTemp, TEMP: validateTemp };
  const wrapper = path.join(tmp, 'validate-with-layout-spawns.mjs');
  const log = path.join(tmp, 'validate-with-layout-spawns.log');
  fs.writeFileSync(wrapper, `
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = childProcess.spawnSync;
childProcess.spawnSync = (executable, childArgs, options) => {
  fs.appendFileSync(${JSON.stringify(log)}, String(childArgs?.[0]) + '\\n');
  const result = original(executable, childArgs, options);
  const reportPath = options?.env?.ARCHIFY_LAYOUT_REPORT_PATH;
  if (result.status === 0 && reportPath) {
    switch (process.env.LAYOUT_REPORT_FAULT) {
      case 'missing': fs.unlinkSync(reportPath); break;
      case 'unreadable':
        fs.unlinkSync(reportPath);
        fs.mkdirSync(reportPath);
        break;
      case 'malformed': fs.writeFileSync(reportPath, '{'); break;
      case 'wrong-shape': fs.writeFileSync(reportPath, 'null'); break;
    }
  }
  return result;
};
syncBuiltinESMExports();
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'validate', 'workflow', ${JSON.stringify(input)}, '--json', '--with-layout'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
  const passing = spawnSync(process.execPath, [wrapper], { cwd: skillRoot, encoding: 'utf8', env });
  assert.equal(passing.status, 0, passing.stderr || passing.stdout);
  assert.equal(JSON.parse(passing.stdout).layout.diagram_type, 'workflow');
  const children = fs.readFileSync(log, 'utf8').trim().split('\n').map((entry) => path.basename(entry));
  assert.deepEqual(children, ['render-workflow.mjs', 'check-render-output.mjs']);

  for (const fault of ['missing', 'unreadable', 'malformed', 'wrong-shape']) {
    const failed = spawnSync(process.execPath, [wrapper], {
      cwd: skillRoot, encoding: 'utf8', env: { ...env, LAYOUT_REPORT_FAULT: fault },
    });
    assert.equal(failed.status, 1, `${fault}: ${failed.stderr || failed.stdout}`);
    const receipt = JSON.parse(failed.stdout);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.stage, 'render');
    assert.equal(receipt.diagnostics[0].code, 'validate/layout-report-unavailable');
    assert.equal(receipt.layout, undefined);
    assert.deepEqual(fs.readdirSync(validateTemp), [], `${fault}: validate must remove its working directory`);
  }

  const gateEnv = { ...env, ARCHIFY_CHECK_MAX_BUFFER: '1024' };
  const plain = run(['validate', 'workflow', input, '--json'], { env: gateEnv });
  const combined = run(['validate', 'workflow', input, '--json', '--with-layout'], { env: gateEnv });
  assert.equal(plain.status, 1, plain.stderr || plain.stdout);
  assert.equal(combined.status, plain.status, combined.stderr || combined.stdout);
  const normalizeOutputLimitReceipt = (stdout, label) => {
    const receipt = JSON.parse(stdout);
    assert.equal(receipt.ok, false, `${label}: expected ok=false`);
    assert.equal(receipt.stage, 'check', `${label}: expected stage=check`);
    assert.equal(receipt.diagnostics.length, 1, `${label}: expected one diagnostic`);
    const [entry] = receipt.diagnostics;
    const { evidence } = entry;
    assert.equal(entry.code, 'artifact/check-output-limit', label);
    assert.equal(evidence.systemCode, 'ENOBUFS', label);
    assert.equal(evidence.limitBytes, 1024, label);
    assert.ok(
      Number.isInteger(evidence.receivedBytes) && evidence.receivedBytes > evidence.limitBytes,
      `${label}: unexpected receivedBytes=${evidence.receivedBytes}`,
    );
    assert.equal(
      entry.message,
      `The artifact checker exceeded the ${evidence.limitBytes} byte output buffer and was terminated before reporting a verdict (${evidence.receivedBytes} stdout bytes received); the artifact was not judged.`,
      label,
    );
    const exitedCleanlyBeforeKill = evidence.status === 0 && !('signal' in evidence);
    const terminatedBySigterm = evidence.status === null && evidence.signal === 'SIGTERM';
    const terminatedOnWindows = process.platform === 'win32'
      && Number.isInteger(evidence.status) && evidence.status !== 0 && !('signal' in evidence);
    assert.ok(
      exitedCleanlyBeforeKill || terminatedBySigterm || terminatedOnWindows,
      `${label}: unexpected termination evidence ${JSON.stringify(evidence)}`,
    );
    const { signal, status, receivedBytes, ...stableEvidence } = evidence;
    return {
      ...receipt,
      diagnostics: [{
        ...entry,
        message: entry.message.replace(
          `(${receivedBytes} stdout bytes received)`,
          '(<receivedBytes> stdout bytes received)',
        ),
        evidence: stableEvidence,
      }],
    };
  };
  assert.deepEqual(
    normalizeOutputLimitReceipt(combined.stdout, 'combined'),
    normalizeOutputLimitReceipt(plain.stdout, 'plain'),
  );
  assert.deepEqual(fs.readdirSync(validateTemp), [], 'a failed check must leave no temporary files');
});

test('cli: validate --with-layout requires --json, excludes --layout-json and explainer, and keeps failure receipts', async () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  for (const [args, pattern] of [
    [['validate', 'workflow', input, '--with-layout'], /--with-layout requires --json/],
    [['validate', 'workflow', input, '--json', '--with-layout', '--layout-json'], /cannot be combined with --layout-json/],
    [['validate', 'explainer', path.join(skillRoot, 'examples/delivery.explainer.json'), '--json', '--with-layout'], /explainer has no layout report/],
  ]) {
    const result = await runFast(args);
    assert.equal(result.status, 2, `${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
    assert.match(`${result.stdout}${result.stderr}`, pattern);
  }

  const invalid = path.join(tmp, 'with-layout-invalid.workflow.json');
  fs.writeFileSync(invalid, JSON.stringify({ ...JSON.parse(fs.readFileSync(input, 'utf8')), nodes: [] }));
  const expected = run(['validate', 'workflow', invalid, '--json']);
  const result = run(['validate', 'workflow', invalid, '--json', '--with-layout']);
  assert.notEqual(expected.status, 0, 'fixture must fail validation');
  assert.equal(result.status, expected.status, result.stderr || result.stdout);
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(expected.stdout));
});

test('cli: validate, deliver, and inspect keep argument failures machine-readable with --json', async () => {
  const workflow = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const architecture = path.join(skillRoot, 'examples/web-app.architecture.json');
  const cases = [
    {
      args: ['validate', '--json'],
      command: 'validate',
      code: 'cli/usage',
    },
    {
      args: ['validate', '--json', 'workflow', workflow, '--quality', 'hero'],
      command: 'validate',
      code: 'cli/invalid-option-value',
      subject: { option: '--quality' },
    },
    {
      args: ['validate', 'workflow', workflow, '--quality', '--json'],
      command: 'validate',
      code: 'cli/missing-option-value',
      subject: { option: '--quality' },
    },
    {
      args: ['validate', 'workflow', workflow, '--quality=', '--json'],
      command: 'validate',
      code: 'cli/missing-option-value',
      subject: { option: '--quality' },
    },
    {
      args: ['validate', 'workflow', workflow, '--layout-json=true', '--json'],
      command: 'validate',
      code: 'cli/unknown-option',
      subject: { option: '--layout-json=true' },
    },
    {
      args: ['validate', '--bogus', 'payload', 'workflow', workflow, '--json'],
      command: 'validate',
      code: 'cli/unknown-option',
      subject: { option: '--bogus' },
    },
    {
      args: ['validate', 'workflow', workflow, 'unexpected-output.html', '--json'],
      command: 'validate',
      code: 'cli/usage',
    },
    {
      args: ['validate', 'unknown', workflow, '--json'],
      command: 'validate',
      code: 'cli/unknown-diagram-type',
      subject: { type: 'unknown' },
    },
    {
      args: ['validate', 'architecture', workflow, '--repo-root=', '--json'],
      command: 'validate',
      code: 'cli/missing-option-value',
      subject: { option: '--repo-root' },
    },
    {
      args: ['deliver', '--json', 'workflow', workflow, '--bogus'],
      command: 'deliver',
      code: 'cli/unknown-option',
      subject: { option: '--bogus' },
    },
    {
      args: ['deliver', '--json'],
      command: 'deliver',
      code: 'cli/usage',
    },
    {
      args: ['deliver', 'workflow', workflow, '--repo-root', '--json'],
      command: 'deliver',
      code: 'cli/missing-option-value',
      subject: { option: '--repo-root' },
    },
    {
      args: ['deliver', 'unknown', workflow, '--json'],
      command: 'deliver',
      code: 'cli/unknown-diagram-type',
      subject: { type: 'unknown' },
    },
    {
      args: ['deliver', 'workflow', workflow, 'diagram.html', 'extra.html', '--json'],
      command: 'deliver',
      code: 'cli/usage',
    },
    {
      args: ['inspect', 'architecture', architecture, '--json', '--bogus'],
      command: 'inspect',
      code: 'cli/unknown-option',
      subject: { option: '--bogus' },
    },
    {
      args: ['inspect', 'architecture', '--json'],
      command: 'inspect',
      code: 'cli/usage',
    },
    {
      args: ['inspect', 'architecture', architecture, 'extra.json', '--json'],
      command: 'inspect',
      code: 'cli/usage',
    },
    {
      // The architecture-only selector guard runs before the delegate, so it
      // must raise a rejectable argument failure rather than fail() early.
      args: ['inspect', 'workflow', workflow, '--json'],
      command: 'inspect',
      code: 'cli/unsupported-option',
      subject: { type: 'workflow' },
    },
  ];

  for (const { args, command, code, subject = {} } of cases) {
    const result = await runFast(args);
    assert.equal(result.status, 2, `${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
    assert.equal(result.stderr, '');
    const failure = JSON.parse(result.stdout);
    assert.equal(failure.schemaVersion, 1);
    assert.equal(failure.ok, false);
    assert.equal(failure.command, command);
    assert.equal(failure.stage, 'arguments');
    assert.equal('type' in failure, false);
    assert.equal('input' in failure, false);
    assert.equal(failure.diagnostics.length, 1);
    assert.equal(failure.diagnostics[0].code, code);
    assert.equal(failure.diagnostics[0].severity, 'error');
    assert.deepEqual(failure.diagnostics[0].subject, { command, ...subject });
    assert.ok(failure.diagnostics[0].supportedFixes.length > 0);
    assert.equal('stack' in failure, false);
    assert.equal('stack' in failure.diagnostics[0], false);
  }
});

test('cli: compare argument failures return a JSON receipt or a human error', async () => {
  const cases = [
    {
      args: ['architecture'],
      code: 'cli/usage',
      hint: /compare architecture/i,
      fixHint: /compare architecture/i,
    },
    {
      args: ['architecture', 'a.json', 'b.json', 'out.html', 'extra.html'],
      code: 'cli/usage',
      hint: /compare architecture/i,
      fixHint: /compare architecture/i,
    },
    {
      args: ['workflow', 'a.json', 'b.json'],
      code: 'cli/unsupported-option',
      subject: { type: 'workflow' },
      hint: /architecture/i,
      fixHint: /compare architecture/i,
    },
    ...['--receipt', '--receipt='].map(arg => ({
      args: [arg],
      code: 'cli/missing-option-value',
      option: '--receipt',
      hint: /--receipt/,
      fixHint: /--receipt/,
    })),
    {
      args: ['--bogus'],
      code: 'cli/unknown-option',
      option: '--bogus',
      hint: /--bogus/,
      fixHint: /unknown option/i,
    },
    {
      args: ['--quality', 'bogus'],
      code: 'cli/invalid-option-value',
      option: '--quality',
      hint: /bogus/,
      fixHint: /standard|showcase/i,
    },
    {
      args: ['--repo-root'],
      code: 'cli/missing-option-value',
      option: '--repo-root',
      hint: /--repo-root/,
      fixHint: /--repo-root|repository/i,
    },
  ];
  for (const { args, code, option, subject, hint, fixHint } of cases) {
    const result = await runFast(['compare', ...args, '--json']);
    assert.equal(result.status, 2, `${args.join(' ')}: ${result.stderr || result.stdout}`);
    assert.equal(result.stderr, '');
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.schemaVersion, 1);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.command, 'compare');
    assert.equal(receipt.stage, 'arguments');
    assert.equal(receipt.diagnostics.length, 1);
    const [issue] = receipt.diagnostics;
    assert.equal(receipt.error, issue.message);
    assert.match(issue.message, hint);
    assert.equal(issue.code, code);
    assert.equal(issue.severity, 'error');
    assert.deepEqual(issue.subject, subject ? { command: 'compare', ...subject } : option ? { command: 'compare', option } : { command: 'compare' });
    assert.ok(issue.supportedFixes.some(fix => fixHint.test(fix)), JSON.stringify(issue.supportedFixes));
    if (option === '--quality') assert.equal(issue.evidence.value, 'bogus');

    const human = await runFast(['compare', ...args]);
    assert.equal(human.status, 2, human.stderr);
    assert.equal(human.stdout, '');
    assert.match(human.stderr, hint);
  }
});

test('cli: inspect argument failures exit 2 with a clean, truthful diagnostic', async () => {
  const architecture = path.join(skillRoot, 'examples/web-app.architecture.json');

  // Without `await`, the delegated async validate call rejects past the
  // top-level catch: exit 1, a raw Node stack trace, and a "validate" message.
  const unknown = await runFast(['inspect', 'architecture', architecture, '--bogus']);
  assert.equal(unknown.status, 2, unknown.stderr);
  assert.equal(unknown.stdout, '');
  assert.equal(unknown.stderr.trim(), 'Unknown inspect option "--bogus".');
  assert.doesNotMatch(unknown.stderr, /^\s+at /m);
  assert.equal(unknown.stderr.includes('Node.js v'), false);

  for (const args of [
    ['inspect', 'architecture'],
    ['inspect', 'architecture', architecture, 'extra.json'],
  ]) {
    const result = await runFast(args);
    assert.equal(result.status, 2, `${args.join(' ')}\n${result.stderr}\n${result.stdout}`);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Usage:/m);
    assert.doesNotMatch(result.stderr, /^\s+at /m);
    assert.equal(result.stderr.includes('Node.js v'), false);
  }
});

test('cli: inspect emits architecture layout json', () => {
  const input = path.resolve(skillRoot, '../examples/archify-repo-grid.architecture.json');
  const result = run(['inspect', 'architecture', input]);
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.diagram_type, 'architecture');
  assert.equal(parsed.layout.mode, 'grid');
  assert.ok(parsed.components.length >= 5);
  assert.ok(parsed.connections.length >= 1);
});

test('cli: inspect remains architecture-only while workflow uses validate --layout-json', async () => {
  const input = path.join(skillRoot, 'examples', 'agent-tool-call.workflow.json');
  const result = await runFast(['inspect', 'workflow', input]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /inspect is currently supported for architecture diagrams only/);
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stderr, /^\s+at /m);

  // `--json` must reach the same machine-readable argument receipt as every
  // other rejected `inspect` invocation instead of exiting before it.
  const json = await runFast(['inspect', 'workflow', input, '--json']);
  assert.equal(json.status, 2, json.stderr || json.stdout);
  assert.equal(json.stderr, '');
  const failure = JSON.parse(json.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.command, 'inspect');
  assert.equal(failure.stage, 'arguments');
  assert.equal(failure.diagnostics[0].code, 'cli/unsupported-option');
  assert.deepEqual(failure.diagnostics[0].subject, { command: 'inspect', type: 'workflow' });
  assert.ok(failure.diagnostics[0].supportedFixes.length > 0);
  assert.equal('stack' in failure, false);
});

test('cli: validate returns renderer errors for bad input', () => {
  const input = path.join(tmp, 'bad.workflow.json');
  const validateTmp = path.join(tmp, 'validate-failure-tmp');
  const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/agent-tool-call.workflow.json'), 'utf8'));
  doc.edges[0].to = 'ghost';
  fs.writeFileSync(input, JSON.stringify(doc));
  fs.mkdirSync(validateTmp);

  const result = run(['validate', 'workflow', input], {
    env: { ...process.env, TMPDIR: validateTmp },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unknown target "ghost"/);
  assert.deepEqual(fs.readdirSync(validateTmp), []);
});

test('cli: validate rejects an unknown type without leaking a temp directory', () => {
  const validateTmp = path.join(tmp, 'validate-unknown-type-tmp');
  fs.mkdirSync(validateTmp);

  const result = run(['validate', 'unknown', 'ignored.json'], {
    env: {
      ...process.env,
      TMPDIR: validateTmp,
      TMP: validateTmp,
      TEMP: validateTmp,
    },
  });

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown diagram type "unknown"/);
  assert.deepEqual(fs.readdirSync(validateTmp), []);
});

test('render rejects a mistyped option instead of writing a file named after it', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'render-guard-'));
  const spec = path.join(dir, 'spec.json');
  fs.copyFileSync(path.join(skillRoot, '../examples/archify-repo.architecture.json'), spec);

  // Without the guard this wrote a 600KB file literally named `--json` and
  // never wrote out.html, exiting 0.
  const result = run(['render', 'architecture', spec, '--json', 'out.html'], { cwd: dir });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Unknown render option/);
  assert.deepEqual(fs.readdirSync(dir), ['spec.json']);
});

test('render rejects an extra positional argument', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'render-arity-'));
  const spec = path.join(dir, 'spec.json');
  fs.copyFileSync(path.join(skillRoot, '../examples/archify-repo.architecture.json'), spec);

  const result = run(['render', 'architecture', spec, 'out.html', 'extra.html'], { cwd: dir });

  assert.notEqual(result.status, 0);
  assert.deepEqual(fs.readdirSync(dir), ['spec.json']);
});

test('checkerDiagnostics keeps zero-pixel workflow crossing hints logical and preserves manual route hints', async () => {
  const { checkerDiagnostics } = await import('../archify/bin/cli/runtime.mjs');
  const checker = {
    composition: {
      issues: [
        { severity: 'error', code: 'composition/proper-crossing', relationship: 'a->b' },
        { severity: 'error', code: 'composition/ambiguous-corridor', relationship: 'c->d' },
      ],
    },
  };
  const zeroPixel = Buffer.from(JSON.stringify({ edges: [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }] }));
  const logical = checkerDiagnostics(checker, { type: 'workflow', specification: zeroPixel });
  for (const entry of logical) {
    const text = entry.supportedFixes.join(' ');
    assert.doesNotMatch(text, /\b(via|route|channelX|channelY)\b/);
  }
  assert.match(logical[0].supportedFixes[0], /lanes/);
  assert.match(logical[0].supportedFixes[0], /keep normal steps out of exception lanes/);
  assert.match(logical[1].supportedFixes[0], /columns|lanes/);

  for (const manualEdge of [{ from: 'a', to: 'b', via: [[10, 20]] }, { from: 'a', to: 'b', channelX: 120 }, { from: 'a', to: 'b', channelY: 80 }]) {
    const pinned = checkerDiagnostics(checker, { type: 'workflow', specification: JSON.stringify({ edges: [manualEdge] }) });
    for (const entry of pinned) assert.match(entry.supportedFixes.join(' '), /via\/route\/channelX\/channelY/);
  }

  const fallback = checkerDiagnostics(checker, { type: 'architecture', specification: zeroPixel });
  for (const entry of fallback) assert.match(entry.supportedFixes.join(' '), /via\/route\/channelX\/channelY/);
});
