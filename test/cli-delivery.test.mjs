import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { bipartiteArchitectureSpec } from './helpers/dense-fixture.mjs';
import {
  assertCheckFailureReceipt, cli, deliveryPendingPath, deliveryProvenancePath,
  run, runFast, sha256, skillRoot, tmp,
} from './helpers/cli.mjs';

test('cli: finalize captures a near-limit check receipt with provenance after default-limit delivery', { timeout: 180000 }, () => {
  const input = path.join(tmp, 'near-limit-finalize.architecture.json');
  fs.writeFileSync(input, JSON.stringify(bipartiteArchitectureSpec(10)));
  const out = path.join(tmp, 'near-limit-finalize.html');
  // The same receipt also verifies default delivery against Node's implicit
  // 1 MiB limit. Scrub the override so this setup exercises Archify's default.
  const setupEnv = { ...process.env };
  delete setupEnv.ARCHIFY_CHECK_MAX_BUFFER;
  const delivered = run(['deliver', 'architecture', input, out, '--json'], { env: setupEnv });
  assert.equal(delivered.status, 0, delivered.stderr);
  const delivery = JSON.parse(delivered.stdout);
  assert.equal(delivery.ok, true);
  assert.equal(delivery.command, 'deliver');
  const provenance = JSON.parse(fs.readFileSync(deliveryProvenancePath(out), 'utf8'));
  assert.equal(provenance.status, 'current');

  // The finalize gate that must capture big bytes is `check
  // --require-provenance`: its echo = raw checker receipt + provenance
  // additions. Size the knob inside [raw, echo) — the checker then admits
  // it while only capture headroom lets the wider echo through.
  const measured = spawnSync(process.execPath, [path.join(skillRoot, 'scripts/check-render-output.mjs'), out], {
    cwd: skillRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: setupEnv,
  });
  assert.equal(measured.status, 0, measured.stderr);
  assert.equal(JSON.parse(measured.stdout).ok, true);
  const rawBytes = Buffer.byteLength(measured.stdout, 'utf8');
  assert.ok(rawBytes > 4 * 1024 * 1024, `fixture receipt (${rawBytes} bytes) must exceed the 4 MiB capture floor for this test to bind`);

  const echoed = run(['check', out, '--require-provenance'], { env: setupEnv });
  assert.equal(echoed.status, 0, echoed.stderr);
  const echoBytes = Buffer.byteLength(echoed.stdout, 'utf8');
  assert.ok(echoBytes > rawBytes + 64, `provenance window missing (raw ${rawBytes}, echo ${echoBytes})`);
  const knob = rawBytes + Math.floor((echoBytes - rawBytes) / 2);

  const outDir = path.join(tmp, 'near-limit-finalize-evidence');
  const missingChrome = path.join(tmp, 'missing-finalize-chrome');
  const result = run([
    'finalize', 'architecture', input, out,
    '--quality', 'standard', '--json', '--out-dir', outDir,
  ], {
    env: {
      ...process.env,
      ARCHIFY_CHECK_MAX_BUFFER: String(knob),
      ARCHIFY_CHROME: missingChrome,
    },
  });

  assert.equal(result.status, 2, result.stderr || result.stdout);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.status, 'skipped');
  assert.equal(summary.failedStage, 'browser-check');
  assert.deepEqual(summary.gates, {
    validate: 'pass', deliver: 'pass', check: 'pass', 'browser-check': 'skipped',
  });
  const full = JSON.parse(fs.readFileSync(summary.evidence.receipt, 'utf8'));
  assert.equal(full.stages.check.status, 'pass');
  assert.equal(full.stages.check.receipt.provenance, 'current');
  assert.equal(fs.existsSync(out), true, 'verified delivery remains available');
});

test('cli: deliver binds successful checker receipts to passing checks and candidate bytes', async () => {
  const previousInput = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const dir = fs.mkdtempSync(path.join(tmp, 'checker-binding-'));
  const input = path.join(dir, 'candidate.workflow.json');
  const output = path.join(dir, 'delivered.html');
  const delivered = await runFast(['deliver', 'workflow', previousInput, output, '--json', '--no-update-notice']);
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
  const previous = fs.readFileSync(output);
  const previousIdentity = JSON.parse(delivered.stdout).artifact;
  const document = JSON.parse(fs.readFileSync(previousInput, 'utf8'));
  document.meta.title = 'Updated workflow candidate';
  fs.writeFileSync(input, JSON.stringify(document));

  const faults = [
    ['missing-warning-issues', 'composition-warnings', 'composition.issues', (receipt) => {
      receipt.composition.summary.warnings = 1;
      delete receipt.composition.issues;
    }],
    ['non-array-warning-issues', 'composition-warnings', 'composition.issues', (receipt) => {
      receipt.composition.summary.warnings = 1;
      receipt.composition.issues = {};
    }],
    ['invalid-warning-entry', 'composition-warnings', 'composition.issues', (receipt) => {
      receipt.composition.summary.warnings = 1;
      receipt.composition.issues = [null];
    }],
    ['negative-warning-count', 'composition-warnings', 'composition.summary.warnings', (receipt) => {
      receipt.composition.summary.warnings = -1;
    }],
    ['unsafe-warning-count', 'composition-warnings', 'composition.summary.warnings', (receipt) => {
      receipt.composition.summary.warnings = Number.MAX_SAFE_INTEGER + 1;
    }],
    ['overall-verdict', 'verdict', 'ok', (receipt) => { receipt.ok = false; }],
    ['missing-checks', 'checks', 'checks', (receipt) => { delete receipt.checks; }],
    ['empty-checks', 'checks', 'checks', (receipt) => { receipt.checks = []; }],
    ['failed-check', 'failed-check', 'checks[0].ok', (receipt) => {
      receipt.checks[0] = { name: 'injected-check', ok: false };
    }],
    ['composition-status', 'composition', 'composition.status', (receipt) => { receipt.composition.status = 'fail'; }],
    ['composition-profile', 'composition', 'composition.profile', (receipt) => { receipt.composition.profile = ''; }],
    ['composition-errors', 'composition', 'composition.summary.errors', (receipt) => { receipt.composition.summary.errors = 1; }],
    ['stale-hash', 'artifact-identity', 'artifact.sha256', (receipt) => { receipt.artifact.sha256 = '0'.repeat(64); }],
    ['wrong-byte-count', 'artifact-identity', 'artifact.bytes', (receipt) => { receipt.artifact.bytes++; }],
  ];
  const withWarning = (receipt) => {
    receipt.composition.summary.warnings++;
    receipt.composition.issues.push({ severity: 'warning', message: 'Advisory warning in checker receipt' });
  };
  const wrapper = path.join(dir, 'checker-binding.mjs');
  fs.writeFileSync(wrapper, `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const mutations = new Map([
  ${[...faults.map(([name, , , mutate]) => [name, mutate]), ['warning', withWarning]]
    .map(([name, mutate]) => `[${JSON.stringify(name)}, ${mutate}]`).join(',\n  ')}
]);
const original = childProcess.spawnSync;
childProcess.spawnSync = (executable, args, options) => {
  const result = original(executable, args, options);
  if (result.status === 0 && String(args[0]).endsWith('check-render-output.mjs')) {
    const receipt = JSON.parse(result.stdout);
    mutations.get(process.env.ARCHIFY_TEST_CHECKER_MUTATION)(receipt);
    result.stdout = JSON.stringify(receipt);
  }
  return result;
};
syncBuiltinESMExports();
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'deliver', 'workflow', ${JSON.stringify(input)}, process.argv[2], '--json', '--no-update-notice'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
  const deliverWithMutation = (name, target = output) => spawnSync(process.execPath, [wrapper, target], {
    cwd: skillRoot,
    encoding: 'utf8',
    env: { ...process.env, ARCHIFY_TEST_CHECKER_MUTATION: name },
  });
  const artifactMismatches = [];
  const hasPendingJournal = () => fs.readdirSync(dir).some(file => file.endsWith('.delivery-pending.json'));
  for (const [name, reason, field] of faults) {
    const result = deliverWithMutation(name);
    assert.equal(result.status, 1, name + ': ' + result.stdout + result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, false, name);
    assert.equal(receipt.stage, 'check', name);
    const [diagnostic] = receipt.diagnostics;
    assert.equal(diagnostic.code, 'delivery/receipt-invalid', name);
    const evidence = diagnostic.evidence;
    assert.equal(evidence.reason, reason, name);
    assert.equal(evidence.field, field, name);
    if (reason === 'artifact-identity') {
      artifactMismatches.push(evidence);
    } else {
      assert.deepEqual(evidence, {
        reason, field,
        ...(reason === 'failed-check' ? { failedCheck: { name: 'injected-check', ok: false } } : {}),
      }, name);
    }
    const provenance = JSON.parse(fs.readFileSync(deliveryProvenancePath(output), 'utf8'));
    assert.equal(provenance.status, 'failed', name);
    assert.equal(provenance.stage, 'check', name);
    assert.equal(provenance.receiptId, receipt.receiptId, name);
    assert.deepEqual(provenance.artifact, previousIdentity, name);
    assert.deepEqual(fs.readFileSync(output), previous, name);
    assert.equal(hasPendingJournal(), false, name);
  }
  const checked = await runFast(['check', output, '--require-provenance']);
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  assert.equal(JSON.parse(checked.stdout).diagnostics[0].code, 'delivery/provenance-failed');

  const freshOutput = path.join(dir, 'first-delivery.html');
  const firstFailure = deliverWithMutation('missing-warning-issues', freshOutput);
  assert.equal(firstFailure.status, 1, firstFailure.stdout + firstFailure.stderr);
  assert.equal(JSON.parse(firstFailure.stdout).diagnostics[0].code, 'delivery/receipt-invalid');
  assert.equal(fs.existsSync(freshOutput), false);
  assert.equal(fs.existsSync(deliveryProvenancePath(freshOutput)), false);
  assert.equal(hasPendingJournal(), false);

  const warning = deliverWithMutation('warning');
  assert.equal(warning.status, 0, warning.stdout + warning.stderr);
  const receipt = JSON.parse(warning.stdout);
  assert.ok(receipt.validation.warnings > 0);
  assert.deepEqual(receipt.artifact, { sha256: sha256(output), bytes: fs.statSync(output).size });
  assert.notEqual(receipt.artifact.sha256, previousIdentity.sha256);
  assert.deepEqual(artifactMismatches.map(({ reported, actual }) => [reported, actual]), [
    [{ ...receipt.artifact, sha256: '0'.repeat(64) }, receipt.artifact],
    [{ ...receipt.artifact, bytes: receipt.artifact.bytes + 1 }, receipt.artifact],
  ]);
  assert.equal(JSON.parse(fs.readFileSync(deliveryProvenancePath(output), 'utf8')).status, 'current');
});

test('cli: deliver reports renderer failure as json and preserves the previous artifact', async () => {
  const validInput = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const input = path.join(tmp, 'invalid-delivery.workflow.json');
  const source = JSON.parse(fs.readFileSync(validInput, 'utf8'));
  source.nodes[0].unexpected = true;
  fs.writeFileSync(input, JSON.stringify(source));

  const out = path.join(tmp, 'renderer-failure-preserved.html');
  const delivered = await runFast(['deliver', 'workflow', validInput, out, '--json']);
  assert.equal(delivered.status, 0, delivered.stderr);
  const trustedPriorArtifact = fs.readFileSync(out);

  const result = await runFast(['deliver', 'workflow', input, out, '--json']);
  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.stage, 'render');
  assert.match(failure.error, /schema validation failed/i);
  assert.deepEqual(fs.readFileSync(out), trustedPriorArtifact);
  const provenance = JSON.parse(fs.readFileSync(deliveryProvenancePath(out), 'utf8'));
  assert.equal(provenance.status, 'failed');
  assert.equal(provenance.stage, 'render');
  assert.equal(provenance.artifact.sha256, sha256(out));
  assert.equal(provenance.receiptId, failure.receiptId);

  const checked = await runFast(['check', out]);
  assert.equal(checked.status, 1);
  const checkReceipt = JSON.parse(checked.stdout);
  assert.equal(checkReceipt.provenance, 'failed');
  assert.equal(checkReceipt.diagnostics[0].code, 'delivery/provenance-failed');

  const visual = run(['visual-check', out, '--json']);
  assert.equal(visual.status, 1);
  const visualReceipt = JSON.parse(visual.stdout);
  assert.equal(visualReceipt.provenance, 'failed');
  assert.equal(visualReceipt.diagnostics[0].code, 'delivery/provenance-failed');
});

test('cli: a later successful delivery replaces stale provenance with an artifact-bound receipt', async () => {
  const input = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const out = path.join(tmp, 'delivery-provenance-recovers.html');
  fs.writeFileSync(out, '<!doctype html><title>old artifact</title>\n');
  fs.writeFileSync(deliveryProvenancePath(out), JSON.stringify({ status: 'failed' }));

  const delivered = await runFast(['deliver', 'workflow', input, out, '--json']);
  assert.equal(delivered.status, 0, delivered.stderr);
  const receipt = JSON.parse(delivered.stdout);
  const provenance = JSON.parse(fs.readFileSync(deliveryProvenancePath(out), 'utf8'));
  assert.equal(provenance.status, 'current');
  assert.match(receipt.receiptId, /^[0-9a-f-]{36}$/i);
  assert.equal(provenance.receiptId, receipt.receiptId);
  assert.deepEqual(provenance.specification, receipt.specification);
  assert.deepEqual(provenance.artifact, receipt.artifact);
  const currentCheck = await runFast(['check', out]);
  assert.equal(currentCheck.status, 0);
  assert.equal(JSON.parse(currentCheck.stdout).provenance, 'current');
  assert.equal(JSON.parse(currentCheck.stdout).deliveryReceiptId, receipt.receiptId);

  fs.appendFileSync(out, '<!-- changed after delivery -->');
  const checked = await runFast(['check', out]);
  assert.equal(checked.status, 1);
  const mismatch = JSON.parse(checked.stdout);
  assert.equal(mismatch.provenance, 'mismatch');
  assert.equal(mismatch.diagnostics[0].code, 'delivery/provenance-mismatch');
});

test('cli: unreadable preserved artifact still leaves a journal that blocks later checks', async () => {
  const validInput = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const invalidInput = path.join(tmp, 'unreadable-preserved-artifact.workflow.json');
  const invalid = JSON.parse(fs.readFileSync(validInput, 'utf8'));
  invalid.nodes[0].unexpected = true;
  fs.writeFileSync(invalidInput, JSON.stringify(invalid));
  const out = path.join(tmp, 'unreadable-preserved-artifact.html');
  assert.equal((await runFast(['deliver', 'workflow', validInput, out, '--json'])).status, 0);

  const wrapper = path.join(tmp, 'unreadable-preserved-artifact-wrapper.mjs');
  fs.writeFileSync(wrapper, `
import fs from 'node:fs';
const readFileSync = fs.readFileSync;
fs.readFileSync = (file, ...args) => {
  if (String(file) === ${JSON.stringify(out)}) {
    const error = new Error('injected unreadable preserved artifact');
    error.code = 'EACCES';
    throw error;
  }
  return readFileSync(file, ...args);
};
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'deliver', 'workflow', ${JSON.stringify(invalidInput)}, ${JSON.stringify(out)}, '--json'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
  const result = spawnSync(process.execPath, [wrapper], { cwd: skillRoot, encoding: 'utf8' });

  assert.equal(result.status, 1);
  assert.equal(fs.existsSync(deliveryPendingPath(out)), true);
  const checked = await runFast(['check', out, '--require-provenance']);
  assert.equal(checked.status, 1);
  assertCheckFailureReceipt(
    JSON.parse(checked.stdout),
    out,
    /^delivery\/provenance-failed$/,
  );
});

test('cli: provenance writes cannot follow the former predictable temporary symlink', t => {
  const input = path.join(tmp, 'invalid-provenance-symlink.workflow.json');
  const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/agent-tool-call.workflow.json'), 'utf8'));
  source.nodes[0].unexpected = true;
  fs.writeFileSync(input, JSON.stringify(source));
  const out = path.join(tmp, 'provenance-symlink.html');
  const sentinel = path.join(tmp, 'provenance-symlink-sentinel.txt');
  const sentinelContents = 'must not be overwritten';
  fs.writeFileSync(out, '<!doctype html><title>trusted</title>\n');
  fs.writeFileSync(sentinel, sentinelContents);

  const wrapper = path.join(tmp, 'provenance-symlink-wrapper.mjs');
  fs.writeFileSync(wrapper, `
import fs from 'node:fs';
const sidecar = ${JSON.stringify(deliveryProvenancePath(out))};
try {
  fs.symlinkSync(${JSON.stringify(sentinel)}, sidecar + '.tmp-' + process.pid, 'file');
} catch (error) {
  if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) process.exit(77);
  throw error;
}
process.argv = [process.execPath, ${JSON.stringify(cli)}, 'deliver', 'workflow', ${JSON.stringify(input)}, ${JSON.stringify(out)}, '--json'];
await import(${JSON.stringify(pathToFileURL(cli).href)});
`);
  const result = spawnSync(process.execPath, [wrapper], { cwd: skillRoot, encoding: 'utf8' });
  if (result.status === 77) {
    t.skip('symlink creation requires permission');
    return;
  }
  assert.equal(result.status, 1);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), sentinelContents);
  assert.equal(JSON.parse(fs.readFileSync(deliveryProvenancePath(out), 'utf8')).status, 'failed');
});

test('cli: deliver reports unreadable input as json without touching the target', async () => {
  const input = path.join(tmp, 'malformed-delivery.json');
  fs.writeFileSync(input, '{not valid json');
  const out = path.join(tmp, 'malformed-input-preserved.html');
  const trustedPriorArtifact = '<!doctype html><title>still trusted</title>\n';
  fs.writeFileSync(out, trustedPriorArtifact);

  const result = await runFast(['deliver', 'architecture', input, out, '--json']);
  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.stage, 'input');
  assert.match(failure.error, /Could not read delivery input/);
  assert.equal(fs.readFileSync(out, 'utf8'), trustedPriorArtifact);
});

test('cli: invalid source output metadata fails before renderer or delivery side effects', async () => {
  const workingDirectory = path.join(tmp, 'invalid-output-metadata');
  fs.mkdirSync(workingDirectory, { recursive: true });
  const input = path.join(workingDirectory, 'source.architecture.json');
  const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json'), 'utf8'));
  source.meta.output = 17;
  fs.writeFileSync(input, JSON.stringify(source));
  const out = path.join(workingDirectory, 'architecture.html');
  const trustedPriorArtifact = '<!doctype html><title>metadata did not replace me</title>\n';
  fs.writeFileSync(out, trustedPriorArtifact);

  const result = await runFast(['deliver', 'architecture', input, '--json'], { cwd: workingDirectory });
  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.stage, 'prepare');
  assert.equal(failure.diagnostics[0].code, 'output/meta-path-syntax');
  assert.equal(fs.readFileSync(out, 'utf8'), trustedPriorArtifact);
  assert.deepEqual(fs.readdirSync(workingDirectory).sort(), [
    'architecture.html',
    'source.architecture.json',
  ]);
});

test('cli: deliver rejects a non-regular target before commit without a false success receipt', async () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const outputDirectory = path.join(tmp, 'commit-target-is-a-directory.html');
  fs.mkdirSync(outputDirectory, { recursive: true });

  const result = await runFast(['deliver', 'architecture', input, outputDirectory, '--json']);
  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.stage, 'prepare');
  assert.equal(failure.diagnostics[0].code, 'output/target-not-regular-file');
  assert.match(failure.error, /HTML artifact target is not a regular file/);
  assert.equal(fs.statSync(outputDirectory).isDirectory(), true);
  assert.equal(fs.readdirSync(outputDirectory).length, 0);
});

test('cli: deliver reports preparation failure as json without touching the blocker', async () => {
  const input = path.join(skillRoot, 'examples/web-app.architecture.json');
  const blockingFile = path.join(tmp, 'delivery-parent-is-a-file');
  fs.writeFileSync(blockingFile, 'do not replace me');
  const out = path.join(blockingFile, 'cannot-write.html');

  const result = await runFast(['deliver', 'architecture', input, out, '--json']);
  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stdout);
  assert.equal(failure.ok, false);
  assert.equal(failure.stage, 'prepare');
  assert.equal(failure.diagnostics[0].code, 'output/path-resolution-indeterminate');
  assert.match(failure.error, /Output path could not be resolved safely/);
  assert.equal(fs.readFileSync(blockingFile, 'utf8'), 'do not replace me');
});
