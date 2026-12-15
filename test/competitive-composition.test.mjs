import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { seededDiagram } from './helpers/seeded-diagrams.mjs';

async function draw(t, diagram) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'composition-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const type = diagram.diagram_type;
  const file = path.join(dir, 'source.json');
  const out = path.join(dir, 'render.html');
  fs.writeFileSync(file, JSON.stringify(diagram));
  const renderer = path.resolve(import.meta.dirname, '../archify/renderers', type, 'render-' + type + '.mjs');
  const result = await runInlineStage([renderer, file, out], {
    cwd: dir, env: { ...process.env, ARCHIFY_QUALITY_PROFILE: 'showcase', ARCHIFY_AUTOMATIC_REFLOW: '1' },
  });
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(out, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.ok(checked.ok);
  assert.deepEqual(checked.composition.issues, []);
  const plan = checked.layout;
  if (plan?.strategy) {
    const eligible = plan.candidates.filter(c => !c.rejected);
    const winner = eligible.find(c => c.strategy === plan.strategy);
    assert.ok(winner);
    assert.ok(winner.minFont > 0 && winner.coverage > 0);
    assert.ok(eligible.every(c => c.crossings || !winner.crossings));
    assert.ok(eligible.every(c => !winner.crossings && c.crossings || c.score >= winner.score));
  }
  return { plan, ...layoutReportFromSvg(html, type) };
}

test('an unpinned fan compares routed architecture plans before choosing a landscape hub', async t => {
  const d = seededDiagram('architecture', 200);
  const { plan, nodes } = await draw(t, d);
  assert.equal(nodes.length, d.components.length);
  assert.ok(plan.candidates.filter(c => !c.rejected).length >= 3);
  const chosen = plan.candidates.find(c => c.strategy === plan.strategy);
  assert.ok(chosen.aspect >= 1.3 && chosen.aspect <= 1.9);
  assert.equal(chosen.crossings, 0);
});

test('a single lane can reverse direction on the next row without a side return', async t => {
  const d = seededDiagram('workflow', 200);
  d.lanes = d.lanes.slice(0, 1);
  d.nodes = Array.from({ length: 6 }, (_, col) => ({ ...d.nodes[0], id: 'step' + col, col }));
  d.edges = d.nodes.slice(1).map(({ id }, i) => ({ from: d.nodes[i].id, to: id, label: 'ok' }));
  const { plan, nodes, edges } = await draw(t, d);
  assert.match(plan.strategy, /^lanes-[34]$/);
  assert.equal(edges.length, 5);
  assert.equal(nodes.length, 6);
  assert.equal(new Set(nodes.map(n => n.y)).size, 2);
  assert.ok(nodes.at(-1).x < nodes.at(-2).x);
  assert.equal(plan.candidates.find(c => c.strategy === plan.strategy).crossings, 0);
});

test('stage spacing competes on actual route costs and preserves flow count', async t => {
  const d = seededDiagram('dataflow', 200);
  const { plan, edges } = await draw(t, d);
  assert.equal(edges.length, d.flows.length);
  assert.equal(plan.candidates.length, 3);
  assert.ok(new Set(plan.candidates.map(c => c.length)).size > 1);
});

test('deep trees compare outlines only and explicit direction remains pinned', async t => {
  const d = seededDiagram('tree', 200);
  const { plan } = await draw(t, d);
  assert.deepEqual(plan.candidates.map(c => c.strategy), ['outline', 'compact-outline']);
  d.layout = { direction: 'right' };
  assert.equal((await draw(t, d)).plan?.strategy, undefined);
});
