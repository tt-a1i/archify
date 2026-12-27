import { runRendererInProcess } from './helpers/renderer.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-relationship-permalink-'));

const CASES = {
  architecture: { example: 'web-app.architecture.json', collection: 'connections' },
  workflow: { example: 'agent-tool-call.workflow.json', collection: 'edges' },
  sequence: { example: 'cache-miss-request.sequence.json', collection: 'messages' },
  dataflow: { example: 'product-analytics.dataflow.json', collection: 'flows' },
  lifecycle: { example: 'agent-run.lifecycle.json', collection: 'transitions' },
  erd: { example: 'orders.erd.json', collection: 'relationships' },
  class: { example: 'payments.class.json', collection: 'relationships' },
};

function fixture(mode) {
  return JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', CASES[mode].example), 'utf8'));
}

async function run(mode, doc, suffix, env = {}) {
  const input = path.join(tmp, `${mode}-${suffix}.json`);
  const output = path.join(tmp, `${mode}-${suffix}.html`);
  fs.writeFileSync(input, JSON.stringify(doc));
  const result = await runRendererInProcess([
    path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`), input, output,
  ], { env: { ...process.env, ...env } });
  return { result, html: fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '' };
}

function canonicalSvg(html) {
  return html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';
}

function relationshipKey(html, id) {
  return html.match(new RegExp(`data-edge-key="(\\d+)" data-edge-id="${id}"`))?.[1] ?? null;
}

test('all typed renderers preserve optional authored relationship ids beside runtime keys', async () => {
  for (const mode of Object.keys(CASES)) {
    const doc = fixture(mode);
    doc[CASES[mode].collection][0].id = 'shareable-relation';
    const { result, html } = await run(mode, doc, 'stable-id');
    assert.equal(result.status, 0, `${mode}: ${result.stderr}`);
    assert.match(html, /data-edge-key="\d+" data-edge-id="shareable-relation"/, mode);
    assert.match(canonicalSvg(html), /data-edge-id="shareable-relation"/, mode);
  }
});

test('authored relationship identity and readable-v2 compiler keys survive source-order changes', async () => {
  const original = fixture('workflow');
  const reordered = fixture('workflow');
  const moved = reordered.edges.shift();
  reordered.edges.splice(1, 0, moved);

  const first = await run('workflow', original, 'original-order');
  const second = await run('workflow', reordered, 'reordered');
  assert.equal(first.result.status, 0, first.result.stderr);
  assert.equal(second.result.status, 0, second.result.stderr);
  assert.notEqual(relationshipKey(first.html, 'request-chat'), null);
  assert.equal(
    relationshipKey(second.html, 'request-chat'),
    relationshipKey(first.html, 'request-chat'),
  );
});

test('relationship ids stay optional and duplicate ids fail closed in the shared zero-install path', async () => {
  for (const mode of Object.keys(CASES)) {
    const idless = fixture(mode);
    delete idless[CASES[mode].collection][0].id;
    const plain = await run(mode, idless, 'idless');
    assert.equal(plain.result.status, 0, `${mode}: ${plain.result.stderr}`);
    const keyZeroTags = Array.from(plain.html.matchAll(/<(?:path|g)\b[^>]*data-edge-key="0"[^>]*>/g), (match) => match[0]);
    assert.ok(keyZeroTags.length > 0, `${mode} emits runtime key zero`);
    assert.ok(keyZeroTags.every((tag) => !tag.includes('data-edge-id=')), `${mode} does not invent a durable id`);

    const duplicate = fixture(mode);
    duplicate[CASES[mode].collection][1].id = duplicate[CASES[mode].collection][0].id;
    const rejected = await run(mode, duplicate, 'duplicate', { ARCHIFY_DIAGNOSTIC_FORMAT: 'json' });
    assert.notEqual(rejected.result.status, 0, mode);
    const receipt = JSON.parse(rejected.result.stderr);
    assert.match(receipt.error, /Relationship identity validation failed/);
    const [issue] = receipt.diagnostics;
    const { collection } = CASES[mode];
    assert.equal(issue.code, 'relationship/duplicate-id');
    assert.match(issue.message, /duplicates relationship id/);
    assert.deepEqual(issue.subject, { diagramType: mode, collection, index: 1, path: `/${collection}/1/id` });
    assert.deepEqual(issue.evidence, {
      id: duplicate[collection][0].id, firstPath: `/${collection}/0/id`, duplicatePath: `/${collection}/1/id`,
    });
  }
});

test('relationship id syntax is schema-checked before viewer output is written', async () => {
  const doc = fixture('workflow');
  doc.edges[0].id = 'not a stable id';
  const { result, html } = await run('workflow', doc, 'invalid-id');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /\/edges\/0\/id/);
  assert.match(result.stderr, /must match pattern/);
  assert.equal(html, '');
});

test('canonical SVG keeps authored identity without runtime relationship overlays', async () => {
  const { result, html } = await run('architecture', fixture('architecture'), 'export-boundary');
  assert.equal(result.status, 0, result.stderr);
  assert.match(canonicalSvg(html), /data-edge-id="users-to-cdn"/);
  assert.doesNotMatch(canonicalSvg(html), /data-relationship-hit-overlay|data-relationship-id=/);
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
