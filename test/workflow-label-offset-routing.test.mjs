import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

function issueWorkflow(offset = {}) {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Label offset side effect', output: 'label-offset.html' },
    lanes: [
      { id: 'req', label: 'Requests' },
      { id: 'svc', label: 'Services' },
    ],
    nodes: [
      { id: 'req0', lane: 'req', col: 0, type: 'external', label: 'Client' },
      { id: 'req1', lane: 'req', col: 1, type: 'backend', label: 'Gateway' },
      { id: 'req2', lane: 'req', col: 2, type: 'backend', label: 'Auth' },
      { id: 'svc2', lane: 'svc', col: 2, type: 'backend', label: 'Stock' },
      { id: 'svc3', lane: 'svc', col: 3, type: 'backend', label: 'Payments' },
    ],
    edges: [
      { id: 'req0-req1', from: 'req0', to: 'req1', label: 'next' },
      { id: 'req1-req2', from: 'req1', to: 'req2', label: 'next' },
      { id: 'req0-req2', from: 'req0', to: 'req2', label: 'skip' },
      { id: 'req2-svc2', from: 'req2', to: 'svc2', label: 'check' },
      { id: 'svc2-svc3', from: 'svc2', to: 'svc3', label: 'next', ...offset },
    ],
  };
}

function stackWorkflow(qualityProfile, offset = {}) {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Release gates', output: 'release.html', quality_profile: qualityProfile },
    lanes: [{ id: 'release', label: 'Release pipeline' }],
    groups: [],
    nodes: ['a', 'b', 'c', 'd', 'e', 'f'].map((id, index) => ({
      id, type: 'backend', lane: 'release', col: 0, label: `Stage ${index + 1}`,
    })),
    edges: [
      { id: 'ab', from: 'a', to: 'b', label: 'Review requested', ...offset },
      { id: 'bc', from: 'b', to: 'c', variant: 'emphasis', label: 'Approved' },
      { id: 'cd', from: 'c', to: 'd', variant: 'dashed', label: 'Signed' },
      { id: 'de', from: 'd', to: 'e', width: 4 },
      { id: 'ef', from: 'e', to: 'f', variant: 'security', width: 3, label: 'Protected' },
    ],
  };
}

function diagnosticsOf(result) {
  return result.diagnostics ?? result.receipt?.diagnostics ?? [];
}

function pointsById(result) {
  return Object.fromEntries(result.receipt.edges.map(edge => [edge.id, edge.points]));
}

function gapsOf(result) {
  const nodes = new Map(result.receipt.nodes.map(node => [node.id, node]));
  return result.receipt.edges.map(edge => {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    return to.y - (from.y + from.height);
  });
}

function assertPlanMatches(plain, shifted) {
  assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));
  assert.equal(shifted.ok, true, JSON.stringify(shifted.diagnostics ?? shifted.receipt?.diagnostics));
  assert.deepEqual(shifted.receipt.nodes, plain.receipt.nodes);
  assert.deepEqual(shifted.receipt.viewBox, plain.receipt.viewBox);
  assert.deepEqual(pointsById(shifted), pointsById(plain));
}

function assertOnlyTargetLabelMoves(plain, shifted, dx, dy) {
  const plainLabels = new Map(plain.receipt.labels.map(label => [label.edge, label]));
  const shiftedLabels = new Map(shifted.receipt.labels.map(label => [label.edge, label]));
  assert.deepEqual([...shiftedLabels.keys()], [...plainLabels.keys()]);
  for (const [id, label] of plainLabels) {
    const next = shiftedLabels.get(id);
    if (id !== 'svc2-svc3') {
      assert.deepEqual(next, label);
      continue;
    }
    assert.equal(next.x, label.x + dx);
    assert.equal(next.y, label.y + dy);
    assert.equal(next.label, label.label);
    assert.equal(next.width, label.width);
    assert.equal(next.height, label.height);
    assert.equal(next.edge, label.edge);
  }
}

for (const [title, offset, dx, dy] of [
  ['labelDy moves only that edge label', { labelDy: 4 }, 0, 4],
  ['labelDx moves only that edge label', { labelDx: 4 }, 4, 0],
]) {
  test(`a ${title} on an automatic workflow`, () => {
    for (const qualityProfile of ['standard', 'showcase']) {
      const plain = compileWorkflow({ workflow: issueWorkflow(), qualityProfile });
      const shifted = compileWorkflow({ workflow: issueWorkflow(offset), qualityProfile });
      assertPlanMatches(plain, shifted);
      assertOnlyTargetLabelMoves(plain, shifted, dx, dy);
    }
  });
}

test('an explicit zero labelDy matches the same edge with the field omitted', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const plain = compileWorkflow({ workflow: issueWorkflow(), qualityProfile });
    const shifted = compileWorkflow({ workflow: issueWorkflow({ labelDy: 0 }), qualityProfile });
    assertPlanMatches(plain, shifted);
    assert.deepEqual(shifted.receipt.labels, plain.receipt.labels);
  }
});

test('an automatic vertical stack keeps its gaps when one edge carries a label offset', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const plain = compileWorkflow({ workflow: stackWorkflow(qualityProfile), qualityProfile });
    assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));
    for (const offset of [{ labelDy: 4 }, { labelDy: 0 }, { labelDx: 0 }, { labelDx: 4 }]) {
      const shifted = compileWorkflow({
        workflow: stackWorkflow(qualityProfile, offset),
        qualityProfile,
      });
      const diagnostics = diagnosticsOf(shifted);
      assert.deepEqual(
        diagnostics.filter(diagnostic => diagnostic.code === 'workflow/node-overlap'),
        [],
        JSON.stringify(diagnostics),
      );
      assert.deepEqual(shifted.receipt.nodes, plain.receipt.nodes);
      for (const [id, points] of Object.entries(pointsById(plain))) {
        if (id === 'ab') continue;
        assert.deepEqual(pointsById(shifted)[id], points, id);
      }
      if (!shifted.ok) {
        assert.ok(
          diagnostics.some(diagnostic => /clearance|overlap/i.test(`${diagnostic.code}\n${diagnostic.message}`)),
          JSON.stringify(diagnostics),
        );
      }
    }

    // Authored vertical offsets use the source-relative anchor. Half the
    // straight gap plus 10 places that anchor at the corridor center.
    const [start, end] = plain.receipt.edges.find(edge => edge.id === 'ab').points;
    const labelDy = (end[1] - start[1]) / 2 + 10;
    const clear = compileWorkflow({
      workflow: stackWorkflow(qualityProfile, { labelDy }),
      qualityProfile,
    });
    assert.equal(clear.ok, true, JSON.stringify(clear.diagnostics));
    assert.deepEqual(clear.receipt.nodes, plain.receipt.nodes);
    assert.deepEqual(pointsById(clear), pointsById(plain));
    assert.deepEqual(gapsOf(clear), gapsOf(plain));
  }
});
