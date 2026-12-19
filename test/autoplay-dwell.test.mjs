import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-autoplay-dwell-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const CASES = {
  architecture: 'web-app.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
  erd: 'orders.erd.json',
  class: 'payments.class.json',
  tree: 'payment-platform.tree.json',
  timeline: 'payment-incident.timeline.json',
  waterfall: 'checkout-request.waterfall.json',
};

const AUTHORED = {
  dwell: {
    storyFollowMinMs: 2000,
    journeyStepMs: 1800,
    viewIntervalMs: 4000,
  },
};

function fixture(mode) {
  return JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', CASES[mode]), 'utf8'));
}

function run(mode, doc, suffix) {
  const input = path.join(tmp, `${mode}-${suffix}.json`);
  const output = path.join(tmp, `${mode}-${suffix}.html`);
  fs.writeFileSync(input, JSON.stringify(doc));
  const result = spawnSync(process.execPath, [
    path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`), input, output,
  ], { encoding: 'utf8' });
  return { result, html: fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '' };
}

function authoredHtml(html) {
  const match = html.match(/<script id="archify-motion-data" type="application\/json">(.*?)<\/script>/);
  return match ? JSON.parse(match[1]) : null;
}

test('authored meta.motion emits an effective motion block across all ten native renderers', () => {
  for (const mode of Object.keys(CASES)) {
    const doc = fixture(mode);
    doc.meta.motion = structuredClone(AUTHORED);
    const { result, html } = run(mode, doc, 'authored');
    assert.equal(result.status, 0, `${mode}: ${result.stderr}`);
    const parsed = authoredHtml(html);
    assert.ok(parsed, `${mode}: delivered HTML must carry the authored motion data block`);
    assert.equal(parsed.dwell.storyFollowMinMs, 2000, mode);
    assert.equal(parsed.dwell.journeyStepMs, 1800, mode);
    assert.equal(parsed.dwell.viewIntervalMs, 4000, mode);
  }
});

test('absent meta.motion emits no motion block across all ten native renderers', () => {
  for (const mode of Object.keys(CASES)) {
    const { result, html } = run(mode, fixture(mode), 'plain');
    assert.equal(result.status, 0, `${mode}: ${result.stderr}`);
    assert.equal(authoredHtml(html), null, `${mode}: authored-less render must carry no motion data block`);
  }
});

test('a partial dwell object preserves only authored keys in the emitted data block', () => {
  const doc = fixture('architecture');
  doc.meta.motion = { dwell: { journeyStepMs: 2400 } };
  const { result, html } = run('architecture', doc, 'partial');
  assert.equal(result.status, 0, result.stderr);
  const parsed = authoredHtml(html);
  assert.ok(parsed);
  assert.equal(parsed.dwell.journeyStepMs, 2400);
  assert.equal(parsed.dwell.storyFollowMinMs, undefined);
  assert.equal(parsed.dwell.viewIntervalMs, undefined);
});

test('out-of-bounds authored dwell is rejected by schema validation', () => {
  const tooLow = fixture('architecture');
  tooLow.meta.motion = { dwell: { storyFollowMinMs: 10 } };
  const { result: lowResult } = run('architecture', tooLow, 'too-low');
  assert.notEqual(lowResult.status, 0, 'a dwell below the readability floor must fail validation');
  assert.match(lowResult.stderr, /storyFollowMinMs/, 'the rejection must name the offending field');

  const tooHigh = fixture('architecture');
  tooHigh.meta.motion = { dwell: { viewIntervalMs: 90000 } };
  const { result: highResult } = run('architecture', tooHigh, 'too-high');
  assert.notEqual(highResult.status, 0, 'a dwell above the 60000ms cap must fail validation');
  assert.match(highResult.stderr, /viewIntervalMs/, 'the rejection must name the offending field');
});
