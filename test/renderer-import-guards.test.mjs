import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skill = new URL('../archify/', import.meta.url);
const examples = {
  architecture: 'web-app.architecture.json',
  class: 'payments.class.json',
  dataflow: 'product-analytics.dataflow.json',
  erd: 'orders.erd.json',
  explainer: 'delivery.explainer.json',
  lifecycle: 'agent-run.lifecycle.json',
  sequence: 'cache-miss-request.sequence.json',
  timeline: 'payment-incident.timeline.json',
  tree: 'payment-platform.tree.json',
  waterfall: 'checkout-request.waterfall.json',
  workflow: 'agent-tool-call.workflow.json',
};

const importProgram = `
  import assert from 'node:assert/strict';
  import { writeFileSync } from 'node:fs';

  for (const event of ['exit', 'beforeExit', 'uncaughtException', 'uncaughtExceptionMonitor', 'unhandledRejection']) {
    process.on(event, () => {});
  }
  const listeners = () => new Map(process.eventNames().map(event => [event, process.rawListeners(event)]));
  const before = listeners();
  const argv = [...process.argv];
  const env = { ...process.env };
  const cwd = process.cwd();
  process.exitCode = 23;

  await import(process.argv[4]);

  assert.equal(process.exitCode, 23);
  assert.deepEqual(listeners(), before);
  assert.deepEqual(process.argv, argv);
  assert.deepEqual({ ...process.env }, env);
  assert.equal(process.cwd(), cwd);
  writeFileSync(3, 'complete');
`;

for (const [type, example] of Object.entries(examples)) {
  const entry = new URL(`renderers/${type}/render-${type}.mjs`, skill);

  for (const format of ['text', 'json']) {
    test(`${type} import leaves the host untouched (${format} diagnostics)`, () => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-renderer-import-'));
      try {
        const child = spawnSync(process.execPath, [
          '--input-type=module', '--eval', importProgram,
          'unrelated-host.mjs', 'missing-input.json', 'output.html', entry.href,
        ], {
          cwd, encoding: 'utf8', timeout: 15000,
          env: { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: format },
          stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
        });
        assert.ifError(child.error);
        assert.equal(child.stdout, '');
        assert.equal(child.stderr, '');
        assert.equal(child.output[3], 'complete');
        assert.equal(child.status, 23);
        assert.deepEqual(fs.readdirSync(cwd), []);
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    });
  }

  test(`${type} runs as a CLI through a symlink`, t => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-renderer-symlink-'));
    try {
      const link = path.join(cwd, 'renderer.mjs');
      try {
        fs.symlinkSync(fileURLToPath(entry), link, 'file');
      } catch (error) {
        if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
          t.skip(`File symlinks unavailable: ${error.code}`);
          return;
        }
        throw error;
      }
      const input = fileURLToPath(new URL(`examples/${example}`, skill));
      const output = path.join(cwd, 'output.html');
      const child = spawnSync(process.execPath, [link, input, output], {
        cwd, encoding: 'utf8', timeout: 15000,
      });
      assert.ifError(child.error);
      assert.equal(child.status, 0, child.stderr);
      assert.match(fs.readFileSync(output, 'utf8'), /^<!DOCTYPE html>/i);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
}
