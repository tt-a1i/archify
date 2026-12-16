import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { stressWorkflow } from './helpers/workflow-stress.mjs';

function rail(workflow) {
  const result = compileWorkflow({
    workflow, twoDimensional: true, layoutFeedback: { rescue: true, allowCrossovers: true },
  });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  return result;
}

test('exhausting native feedback still delivers a checked phased workflow', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-rescue-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const workflow = stressWorkflow(1);
  const file = path.join(dir, 'source.json');
  const out = path.join(dir, 'render.html');
  fs.writeFileSync(file, JSON.stringify(workflow));
  const renderer = path.resolve(import.meta.dirname, '../archify/renderers/workflow/render-workflow.mjs');
  const result = await runInlineStage([renderer, file, out], {
    cwd: dir, env: { ...process.env, ARCHIFY_QUALITY_PROFILE: 'showcase', ARCHIFY_AUTOMATIC_REFLOW: '1' },
  });
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(out, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.ok(checked.ok);
  assert.deepEqual(checked.composition.issues, []);
  const { strategy, candidates } = checked.layout;
  assert.ok(candidates.some(row => row.rejected === 'workflow/solver-budget-exhausted'));
  assert.equal(strategy, 'ordered-rail-rescue');
  const winner = candidates.find(row => row.strategy === strategy);
  assert.equal(winner.reversals, 0);
  assert.equal(winner.laneErrors, 0);
  for (const phase of workflow.phases) assert.ok(html.includes('data-workflow-phase="' + phase.id + '"'));
});

test('bounded routing preserves handoffs, labels, terminal branches and distinct parallel ports', () => {
  for (let seed = 0; seed < 20; seed++) {
    const workflow = stressWorkflow(seed);
    const original = structuredClone(workflow);
    const { receipt, svg } = rail(workflow);
    assert.deepEqual(workflow, original);
    assert.equal(receipt.nodes.length, workflow.nodes.length);
    assert.equal(receipt.edges.length, workflow.edges.length);
    const labels = new Map(receipt.labels.map(l => [l.edge, l.label]));
    const ports = new Set();
    for (const { id, points } of receipt.edges) {
      assert.equal(points.length, 4);
      for (const point of [points[0], points.at(-1)]) {
        assert.ok(!ports.has(point.join(',')));
        ports.add(point.join(','));
      }
      assert.notEqual(points[1][1], points[2][1]);
      assert.equal(points[1][0], points[2][0]);
    }
    for (const edge of workflow.edges) {
      assert.equal(labels.get(edge.id), edge.label);
      assert.ok(svg.includes('data-edge-label="' + edge.label + '"'));
    }
  }
});

test('loop ports and native group bounds are deterministic and isolate exactly the member ranks', () => {
  const workflow = stressWorkflow(3);
  workflow.edges.push({ id: 'retry', from: 'step1', to: 'step1', label: '继续等待处理结果' });
  const { receipt, svg } = rail(workflow);
  assert.equal(rail(workflow).svg, svg);
  const loop = receipt.edges.find(e => e.id === 'retry');
  assert.notDeepEqual(loop.points[0], loop.points.at(-1));
  const [, x, y, w, h] = svg.match(/<rect [^>]*data-composition-frame-kind="group"[^>]* x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/).map(Number);
  const [group] = workflow.groups;
  for (const n of receipt.nodes) {
    const inside = n.x >= x && n.y >= y && n.x + n.width <= x + w && n.y + n.height <= y + h;
    assert.equal(inside, n.lane === group.lane && n.col >= group.fromCol && n.col <= group.toCol);
  }
});

test('standalone showcase compilation rescues a self-loop but cannot discard a label pin', () => {
  const workflow = {
    diagram_type: 'workflow', schema_version: 2, meta: { title: 'Retry', output: 'flow.html' },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [{ id: 'one', col: 0, label: 'Only', type: 'backend', lane: 'main' }],
    edges: [{ id: 'loop', from: 'one', to: 'one', label: 'try again' }],
  };
  const compile = () => compileWorkflow({ workflow, qualityProfile: 'showcase' });
  const result = compile();
  assert.ok(result.ok);
  assert.equal(result.receipt.labels[0].label, 'try again');
  workflow.edges[0].labelAt = [100, 100];
  const pinned = compile();
  assert.equal(pinned.ok, false);
  assert.equal(pinned.diagnostics[0].subject.edge, 'loop');
  assert.deepEqual(workflow.edges[0].labelAt, [100, 100]);
});

test('workflowCardRows recenters cached channel card rows and sigil without mutating when height expands', async () => {
  const { measureChannelCard, workflowCardRows } = await import('../archify/renderers/workflow/workflow-layout.mjs');
  const card = measureChannelCard({ id: 'entry', type: 'frontend', label: 'Parse', sublabel: 'CLI options' }, 240);
  const initial = workflowCardRows(card);
  const initialTitleY = initial.rows.title.y;
  const initialSigilY = initial.sigil.y;
  const taller = { ...card, height: card.height + 34 };
  const shifted = workflowCardRows(taller);
  assert.equal(shifted.rows.title.y, initialTitleY + 17);
  assert.equal(shifted.sigil.y, initialSigilY + 17);
  assert.equal(workflowCardRows(card).rows.title.y, initialTitleY);
  assert.equal(workflowCardRows(card).sigil.y, initialSigilY);
});
