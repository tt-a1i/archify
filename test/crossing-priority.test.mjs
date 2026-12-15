import assert from 'node:assert/strict';
import test from 'node:test';
import { bestComposition } from '../archify/renderers/shared/composition-choice.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { seededDiagram } from './helpers/seeded-diagrams.mjs';

test('the crossing window is anchored at the best remaining count, even after rejection', () => {
  const rows = [10, 11, 12, 13].map(crossings => ({ crossings, score: 100 - crossings }));
  assert.equal(bestComposition(rows.slice().reverse()).crossings, 11);
  assert.equal(bestComposition(rows.slice(1)).crossings, 12);
  assert.equal(bestComposition([...rows, { crossings: 0, score: 999 }]).crossings, 0);
  assert.equal(bestComposition([{ crossings: 99, score: 900 }, { crossings: 102, score: 0 }]).crossings, 99);
});

function parallelChains() {
  const workflow = seededDiagram('workflow', 200);
  workflow.nodes = workflow.lanes.flatMap((lane, i) => Array.from({ length: 4 }, (_, col) => ({
    id: 's' + i + col, col, lane: lane.id, label: 'Verify', type: 'backend',
  })));
  workflow.edges = workflow.nodes.filter(n => n.col > 0).map(n => ({
    from: n.id.slice(0, -1) + (n.col - 1), to: n.id, label: 'ok',
  }));
  return workflow;
}

for (const grid of ['columns', 'bands', 'serpentine', 'adjacent']) {
  test('workflow ' + grid + ' retains steps, ownership and direction', () => {
    const workflow = parallelChains();
    const input = structuredClone(workflow);
    const result = compileWorkflow({
      workflow, qualityProfile: 'showcase', twoDimensional: true,
      layoutFeedback: { grid, balanceMargins: true, allowCrossovers: true },
    });
    assert.deepEqual(workflow, input);
    assert.equal(result.ok, true);
    assert.deepEqual(result.receipt.diagnostics, []);
    const { nodes, edges } = layoutReportFromSvg(result.svg, 'workflow');
    assert.equal(nodes.length, workflow.nodes.length);
    assert.equal(edges.length, workflow.edges.length);
    const frames = [...result.svg.matchAll(/data-composition-frame-kind="lane"[^>]+? x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
      .map(match => match.slice(1).map(Number));
    assert.equal(frames.length, workflow.lanes.length);
    assert.equal(new Set(frames.map(f => f[0])).size, grid === 'columns' ? frames.length : 1);
    for (const [index, lane] of workflow.lanes.entries()) {
      const steps = workflow.nodes.filter(n => n.lane === lane.id).map(n => nodes.find(b => b.id === n.id));
      const [x, y, w, h] = frames[index];
      assert.ok(steps.every(n => n.x >= x && n.y > y && n.x + n.width <= x + w && n.y + n.height <= y + h));
      if (grid === 'columns') {
        assert.equal(new Set(steps.map(n => n.x)).size, 1);
        assert.ok(steps.slice(1).every((n, i) => n.y > steps[i].y));
      } else {
        assert.ok(steps[1].x > steps[0].x);
        assert.ok(steps[3].y > steps[0].y);
        if (grid === 'serpentine') assert.ok(steps[3].x < steps[2].x);
      }
    }
  });
}

test('the center gutter separates parallel handoffs staggered by one row', async () => {
  const { pairedChannels, channelRoute, refineTracks } = await import('../archify/renderers/shared/side-channels.mjs');
  const { properSegmentIntersection } = await import('../archify/renderers/shared/geometry.mjs');
  const banks = ['left', 'right'].map(prefix => [0, 1, 2].map(i => ({
    id: prefix + i, width: 140, height: 80, cy: 50 + 120 * i,
  })));
  const edges = [0, 1].map(i => ({ from: 'left' + i, to: 'right' + (i + 1) }));
  const { channels, gap } = pairedChannels(banks, edges, () => ({ width: 56, height: 16 }), true);
  const nodes = new Map(banks.flat().map(node => [node.id, node]));
  for (const [i, bank] of banks.entries()) {
    for (const node of bank) node.cx = 100 + i * (140 + gap);
  }
  refineTracks(channels, gap, id => nodes.get(id).cy);
  const [first, second] = edges.map(edge =>
    channelRoute(channels.get(edge), nodes.get(edge.from), nodes.get(edge.to)).points);
  for (let i = 1; i < first.length; i++) {
    for (let j = 1; j < second.length; j++) {
      assert.ok(!properSegmentIntersection(first[i - 1], first[i], second[j - 1], second[j]));
    }
  }
});
