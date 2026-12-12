import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const fixture = new URL('./fixtures/workflow-first-draft/automatic-port-slot.workflow.json', import.meta.url);

test('automatic branches use a clear port slot without reversing over an incoming line', () => {
  // The unconnected nodes and spare lane reserve the same columns and gutters
  // as surrounding work. Both branches must fit beside an incoming arrow;
  // shifting only their corners used to leave a reverse shared segment.
  const workflow = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const original = structuredClone(workflow);
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(workflow, original);
  assert.deepEqual(result.receipt.diagnostics, []);
  assert.equal(result.receipt.nodes.length, workflow.nodes.length);
  assert.equal(result.receipt.edges.length, workflow.edges.length);
  for (const node of workflow.nodes) {
    assert.equal(result.receipt.nodes.find(item => item.id === node.id).width, node.width);
    assert.ok(result.svg.includes(node.label));
  }
  const incoming = result.receipt.edges.find(edge => edge.id === 'prepare-spawn');
  const branches = result.receipt.edges.filter(edge => edge.from === 'spawn');
  // Where ports share a node side, keep the arrow's 3.5-stroke half-width
  // clear of each outgoing stroke. Do not prescribe the selected side or slot.
  for (const branch of branches) {
    const tip = incoming.points.at(-1), start = branch.points[0];
    if (Math.abs(tip[0] - start[0]) < 0.0001) {
      assert.ok(Math.abs(tip[1] - start[1]) >= 4 * 1.4 - 0.0001);
    }
  }
  const reordered = structuredClone(workflow);
  reordered.nodes.reverse();
  reordered.edges.reverse();
  assert.deepEqual(compileWorkflow({ workflow: reordered, qualityProfile: 'showcase' }), result);
});

test('a cross-lane handoff clears the central branch port without looping above the source', () => {
  function routes(pins) {
    const workflow = {
      schema_version: 2, diagram_type: 'workflow',
      meta: { title: 'Preview', output: 'preview.html' },
      lanes: [{ id: 'start', label: 'Start' }, { id: 'read', label: 'Read' }, { id: 'end', label: 'End' }],
      phases: [{ id: 'preview', label: 'Preview', fromCol: 0, toCol: 2 }],
      groups: [{ id: 'stop', label: 'Cancel or skip', lane: 'end', fromCol: 1, toCol: 1 }],
      nodes: [
        { id: 'space', lane: 'start', col: 0, type: 'external', label: 'Space' },
        { id: 'capture', lane: 'start', col: 1, type: 'backend', label: 'Capture', height: 68 },
        { id: 'probe', lane: 'read', col: 2, type: 'security', label: 'Probe', height: 68 },
        { id: 'cancel', lane: 'end', col: 1, type: 'backend', label: 'Cancel' },
      ],
      edges: [
        { id: 'space-capture', from: 'space', to: 'capture' },
        { id: 'capture-cancel', from: 'capture', to: 'cancel', variant: 'dashed' },
        { id: 'capture-probe', from: 'capture', to: 'probe', label: 'Read', ...pins },
      ],
    };
    const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const { edges, labels } = result.receipt;
    return {
      main: edges.find(edge => edge.to === 'probe').points,
      branch: edges.find(edge => edge.to === 'cancel').points,
      label: labels[0],
    };
  }

  // The group caption blocks the straight descent to Cancel. The branch
  // takes the right centre, leaving only 16–18px offsets on this 68px side.
  const { main, branch } = routes();
  assert.equal(main.length, 3);
  const [[x, y], bend, end] = main;
  assert.equal(x, branch[0][0]);
  assert.ok(branch[0][1] - y >= 16 && branch[0][1] - y <= 18);
  assert.deepEqual(bend, [end[0], y]);
  assert.ok(end[0] > x && end[1] > y);

  const top = routes({ fromSide: 'top', toSide: 'top' });
  const placed = routes({ labelDy: 2 });
  assert.deepEqual(branch, top.branch);
  assert.deepEqual(placed.main, top.main);
  assert.deepEqual(placed.label, { ...top.label, y: top.label.y + 2 });
  const pinned = routes({ fromSide: 'top', toSide: 'top', channelY: 70 });
  assert.deepEqual(pinned.main.slice(1, -1).map(point => point[1]), [70, 70]);
});

function checkHandoffs(nodes, edges) {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Handoffs', output: 'handoffs.html' },
    lanes: ['top', 'middle', 'bottom'].map(id => ({ id, label: id })),
    nodes: nodes.map(node => ({ type: 'backend', label: node.id, ...node })),
    edges,
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  const pairs = routes => routes.map(({ from, to }) => [from, to]).sort();
  assert.deepEqual(pairs(result.receipt.edges), pairs(edges));
  const checked = checkRenderOutputHtml(`<html><body>${result.svg}</body></html>`);
  assert.equal(checked.ok, true, JSON.stringify(checked.checks));
  assert.deepEqual(checked.composition.issues, []);
}

test('a clear departure on a crowded source still leaves room for both incoming arrows', () => {
  // The right-side slot on n6 put the dashed arrow just 7px from the solid one at n8.
  checkHandoffs([
    { id: 'n5', lane: 'middle', col: 2 },
    { id: 'n6', lane: 'bottom', col: 2, height: 70 },
    { id: 'n7', lane: 'top', col: 3 },
    { id: 'n8', lane: 'middle', col: 3 },
    { id: 'n9', lane: 'bottom', col: 3 },
  ], [
    { from: 'n5', to: 'n8' },
    { from: 'n6', to: 'n7', variant: 'dashed' },
    { from: 'n6', to: 'n8', variant: 'dashed' },
    { from: 'n6', to: 'n9' },
  ]);
});

test('a crowded destination keeps a crossing-free route for an unrelated handoff', () => {
  // The spare card n3 blocks the upper corridor. Changing the arrivals
  // at n11 forced n5 -> n6 across n2 -> n11 even after route reordering.
  checkHandoffs([
    { id: 'n1', lane: 'middle', col: 0 },
    { id: 'n2', lane: 'bottom', col: 0 },
    { id: 'n3', lane: 'top', col: 1 },
    { id: 'n5', lane: 'bottom', col: 1 },
    { id: 'n6', lane: 'top', col: 2 },
    { id: 'n7', lane: 'middle', col: 2 },
    { id: 'n11', lane: 'bottom', col: 3, height: 70 },
  ], [
    { from: 'n2', to: 'n7' },
    { from: 'n1', to: 'n11' },
    { from: 'n5', to: 'n6' },
    { from: 'n2', to: 'n11' },
  ]);
});
