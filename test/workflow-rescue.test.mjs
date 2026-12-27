import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

function phasedRetry() {
  return {
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Retry', output: 'retry.html', quality_profile: 'showcase' },
    lanes: [{ id: 'client', label: 'Client' }, { id: 'server', label: 'Service' }],
    nodes: [
      { id: 'send', label: 'Send', lane: 'client', type: 'frontend' },
      { id: 'save', label: 'Save', lane: 'server', type: 'backend' },
    ],
    phases: [{ id: 'submit', label: 'Submit', nodeIds: ['send'] }, { id: 'persist', label: 'Persist', nodeIds: ['save'] }],
    mainPath: ['send', 'save'],
    edges: [
      { id: 'loop', from: 'send', to: 'send', label: 'Retry' },
      { id: 'handoff', from: 'send', to: 'save', label: 'Ready' },
    ],
  };
}

async function renderWorkflow(t, workflow) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-rescue-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const report = path.join(dir, 'layout.json');
  const file = path.join(dir, 'source.json');
  const out = path.join(dir, 'render.html');
  fs.writeFileSync(file, JSON.stringify(workflow));
  const renderer = path.resolve(import.meta.dirname, '../archify/renderers/workflow/render-workflow.mjs');
  const result = await runInlineStage([renderer, file, out], {
    cwd: dir, env: { ...process.env, ARCHIFY_QUALITY_PROFILE: 'showcase', ARCHIFY_LAYOUT_REPORT_PATH: report },
  });
  return { result, report, out };
}

test('a rail rejected for unreadable phase headings cannot be returned by native fallback', async t => {
  const mainPath = Array.from({ length: 8 }, (_, i) => 'n' + i);
  const workflow = {
    ...phasedRetry(), mainPath, lanes: [{ id: 'client', label: 'Client' }],
    nodes: mainPath.map(id => ({ id, lane: 'client', type: 'backend', label: id })),
    phases: mainPath.map(id => ({ id: 'phase-' + id, label: 'Detailed workflow preparation step ' + id, nodeIds: [id] })),
    edges: [{ id: 'loop', from: 'n0', to: 'n0', label: 'Retry' },
      ...mainPath.slice(1).map((to, i) => ({ from: mainPath[i], to }))],
  };
  const rail = compileWorkflow({ workflow, twoDimensional: true, layoutFeedback: { rescue: true } });
  assert.ok(rail.ok);
  assert.ok(checkRenderOutputHtml(rail.svg).composition.issues.some(issue => issue.code === 'composition/desktop-readability'));
  const { result, out } = await renderWorkflow(t, workflow);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /workflow\/solver-budget-exhausted/);
  assert.equal(fs.existsSync(out), false);
});

test('exhausting native feedback still delivers a checked phased workflow', async t => {
  const workflow = phasedRetry();
  const { result, report, out } = await renderWorkflow(t, workflow);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(out, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.ok(checked.ok);
  assert.deepEqual(checked.composition.issues, []);
  const { strategy, candidates, mode, rung } = JSON.parse(fs.readFileSync(report, 'utf8'));
  assert.equal(mode, 'ordered-rail-rescue');
  assert.equal(rung, 3);
  assert.match(html, /<svg [^>]*data-degradation-rung="3"/);
  assert.ok(candidates.some(row => row.rejected === 'workflow/solver-budget-exhausted'));
  assert.equal(strategy, 'ordered-rail-rescue');
  const winner = candidates.find(row => row.strategy === strategy);
  assert.equal(winner.reversals, 0);
  assert.equal(winner.laneErrors, 0);
  for (const phase of workflow.phases) assert.ok(html.includes('data-workflow-phase="' + phase.id + '"'));
});

test('rescue leaves the input and previous results intact and preserves distinct loop ports', () => {
  const workflow = phasedRetry();
  const original = structuredClone(workflow);
  for (const node of workflow.nodes) Object.freeze(node);
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.receipt.rung, 3);
  assert.equal(result.receipt.mode, 'ordered-rail-rescue');
  const loop = result.receipt.edges.find(edge => edge.id === 'loop');
  assert.notDeepEqual(loop.points[0], loop.points.at(-1));
  assert.deepEqual(result.receipt.labels.map(item => item.label).sort(), ['Ready', 'Retry']);
  assert.equal(compileWorkflow({ workflow }).svg, result.svg);
  assert.deepEqual(workflow, original);
});

test('automatic retry rescue ignores legacy edge pins just like semantic placement', () => {
  const workflow = phasedRetry();
  const unpinned = compileWorkflow({ workflow });
  workflow.edges[0].fromSide = 'right';
  const pinned = compileWorkflow({ workflow });
  for (const result of [unpinned, pinned]) {
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.equal(result.receipt.mode, 'ordered-rail-rescue');
  }
  assert.equal(pinned.svg, unpinned.svg);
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

test('automatic channels and ordered rail rescue still reject proper crossings in showcase', () => {
  const workflow = phasedRetry();
  delete workflow.phases;
  delete workflow.mainPath;
  workflow.nodes = Array.from({ length: 6 }, (_, i) => ({
    id: 'n' + i, label: 'N' + i, type: 'backend', lane: i < 3 ? 'client' : 'server',
  }));
  workflow.edges = workflow.nodes.slice(0, 3).flatMap(a =>
    workflow.nodes.slice(3).map(b => ({ from: a.id, to: b.id })));
  for (const layoutFeedback of [{ channels: true }, { rescue: true }]) {
    const result = compileWorkflow({ workflow, twoDimensional: true, layoutFeedback });
    assert.equal(result.ok, false);
    const crossing = result.diagnostics.find(d => d.code === 'composition/proper-crossing' && d.severity === 'error');
    assert.ok(crossing);
    assert.match(crossing.message, /column|lane|order/);
    for (const diagnostic of result.diagnostics.filter(d => d.code.startsWith('composition/'))) {
      assert.doesNotMatch(diagnostic.message, /\b(?:via|channelX|channelY|bias|exception)\b/i);
    }
  }
});
