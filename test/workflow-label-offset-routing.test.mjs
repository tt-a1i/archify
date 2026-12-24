import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { migrateWorkflowDocument } from '../archify/migrations/workflow-v2.mjs';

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

function assertRoutesMatch(plain, shifted) {
  assert.ok(shifted.receipt?.nodes, JSON.stringify(diagnosticsOf(shifted)));
  assert.deepEqual(shifted.receipt.nodes, plain.receipt.nodes);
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

test('a holiday makeup labelDy is measured from the automatic label', () => {
  const source = JSON.parse(readFileSync(
    new URL('../archify/examples/holiday-planning.workflow.json', import.meta.url),
    'utf8',
  ));
  const build = (labelDy) => {
    const workflow = structuredClone(source);
    if (labelDy !== undefined) {
      workflow.edges.find((edge) => edge.id === 'makeup_branch').labelDy = labelDy;
    }
    return workflow;
  };
  const plain = compileWorkflow({ workflow: build(), qualityProfile: 'standard' });
  const zero = compileWorkflow({ workflow: build(0), qualityProfile: 'standard' });
  const four = compileWorkflow({ workflow: build(4), qualityProfile: 'standard' });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  assert.equal(zero.ok, true, JSON.stringify(diagnosticsOf(zero)));
  assert.equal(four.ok, true, JSON.stringify(diagnosticsOf(four)));
  assert.deepEqual(pointsById(zero), pointsById(plain));
  assert.deepEqual(pointsById(four), pointsById(plain));
  const at = (result) => result.receipt.labels.find((label) => label.edge === 'makeup_branch');
  assert.deepEqual([at(zero).x, at(zero).y], [at(plain).x, at(plain).y]);
  assert.equal(at(four).x, at(plain).x);
  assert.equal(at(four).y, at(plain).y + 4);
});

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
      assertRoutesMatch(plain, shifted);
      if (!shifted.ok) {
        assert.ok(
          diagnostics.some(diagnostic => /label/i.test(`${diagnostic.code}\n${diagnostic.message}`)),
          JSON.stringify(diagnostics),
        );
      }
    }

    const centered = compileWorkflow({
      workflow: stackWorkflow(qualityProfile, { labelDy: 0 }),
      qualityProfile,
    });
    assert.equal(centered.ok, true, JSON.stringify(diagnosticsOf(centered)));
    const plainLabel = plain.receipt.labels.find((label) => label.edge === 'ab');
    const centeredLabel = centered.receipt.labels.find((label) => label.edge === 'ab');
    assert.deepEqual([centeredLabel.x, centeredLabel.y], [plainLabel.x, plainLabel.y]);
    assert.deepEqual(centered.receipt.nodes, plain.receipt.nodes);
    assert.deepEqual(pointsById(centered), pointsById(plain));
    assert.deepEqual(gapsOf(centered), gapsOf(plain));
  }
});

test('a label offset that lands on a node keeps the automatic route and fails clearance', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const plain = compileWorkflow({ workflow: issueWorkflow(), qualityProfile });
    const shifted = compileWorkflow({
      workflow: issueWorkflow({ labelDx: -30 }),
      qualityProfile,
    });
    assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
    assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
    assertRoutesMatch(plain, shifted);
    const diagnostics = diagnosticsOf(shifted);
    assert.equal(diagnostics.some(diagnostic => diagnostic.code === 'workflow/node-overlap'), false);
    assert.ok(
      diagnostics.some(diagnostic => /label/i.test(`${diagnostic.code}\n${diagnostic.message}`)),
      JSON.stringify(diagnostics),
    );
  }
});

function platformWorkflow(offset = {}, edgeId = null) {
  const edges = [
    ['req0', 'req1'], ['req1', 'req2'], ['req2', 'req3'], ['req3', 'req4'], ['req4', 'req5'],
    ['svc0', 'svc1'], ['svc1', 'svc2'], ['svc2', 'svc3'], ['svc3', 'svc4'], ['svc4', 'svc5'],
    ['data0', 'data1'], ['data1', 'data2'], ['data2', 'data3'], ['data3', 'data4'], ['data4', 'data5'],
    ['req2', 'svc2'], ['svc0', 'data1'], ['svc3', 'data2'], ['data3', 'svc4'], ['req0', 'req2'],
    ['svc1', 'svc3'], ['req4', 'req3'], ['req1', 'svc0'], ['svc2', 'req3'], ['svc5', 'data5'],
  ].map(([from, to], index) => ({ id: `${from}-${to}-${index}`, from, to, label: 'next' }));
  if (edgeId) Object.assign(edges.find(edge => edge.id === edgeId), offset);
  else if (Object.keys(offset).length) {
    for (const edge of edges) Object.assign(edge, offset);
  }
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Order platform', output: 'platform.html' },
    lanes: [
      { id: 'req', label: 'Requests' },
      { id: 'svc', label: 'Services' },
      { id: 'data', label: 'Data' },
    ],
    nodes: ['req', 'svc', 'data'].flatMap(lane => [0, 1, 2, 3, 4, 5].map(col => ({
      id: lane + col, lane, col, type: 'backend', label: lane + col, sublabel: `${lane} step`,
    }))),
    edges,
  };
}

// One edge per distinct label-anchor path, not all 25. No labelAt or
// labelSegment is present here, so each edge is measured independently.
// The anchor kind (vertical source-relative, horizontal midpoint, multi-bend,
// return) and the corridor are what differ.
// svc1-svc2-6 and req2-svc2-15 are the two edges whose offset used to reroute others.
const PLATFORM_OFFSET_EDGES = [
  'svc2-svc3-7',
  'svc1-svc2-6',
  'req2-svc2-15',
  'svc5-data5-24',
  'svc3-data2-17',
  'svc1-svc3-20',
  'req4-req3-21',
];

function twoRowWorkflow(offset = {}) {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Shifted label on another arrow', output: 'shifted-route.html' },
    lanes: [
      { id: 'upper', label: 'Upper' },
      { id: 'lower', label: 'Lower' },
    ],
    nodes: [
      { id: 'u0', lane: 'upper', col: 0, type: 'backend', label: 'U0' },
      { id: 'u1', lane: 'upper', col: 1, type: 'backend', label: 'U1' },
      { id: 'l0', lane: 'lower', col: 0, type: 'backend', label: 'L0' },
      { id: 'l1', lane: 'lower', col: 1, type: 'backend', label: 'L1' },
    ],
    edges: [
      { id: 'upper', from: 'u0', to: 'u1', label: 'next', ...offset },
      { id: 'lower', from: 'l0', to: 'l1' },
    ],
  };
}

function headingWorkflow(offset = {}) {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Shifted label on a lane heading', output: 'shifted-heading.html' },
    lanes: [{ id: 'care', label: 'Order processing and customer care' }],
    nodes: [
      { id: 'a', lane: 'care', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'care', col: 1, type: 'backend', label: 'B' },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b', label: 'next', ...offset }],
  };
}

function twoHeadingWorkflow(top = {}, bottom = {}, topLabel = 'next', bottomLabel = 'pay') {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Two headings', output: 'two-headings.html' },
    lanes: [
      { id: 'care', label: 'Order processing and customer care' },
      { id: 'ship', label: 'Shipping and delivery follow up' },
    ],
    nodes: [
      { id: 'a', lane: 'care', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'care', col: 1, type: 'backend', label: 'B' },
      { id: 'c', lane: 'ship', col: 0, type: 'backend', label: 'C' },
      { id: 'd', lane: 'ship', col: 1, type: 'backend', label: 'D' },
    ],
    edges: [
      { id: 'ab', from: 'a', to: 'b', label: topLabel, ...top },
      { id: 'cd', from: 'c', to: 'd', label: bottomLabel, ...bottom },
    ],
  };
}

function assertSpacingHeld(plain, shifted) {
  assert.ok(shifted.receipt?.nodes, JSON.stringify(diagnosticsOf(shifted)));
  assert.deepEqual(shifted.receipt.nodes, plain.receipt.nodes);
  assert.deepEqual(pointsById(shifted), pointsById(plain));
  assert.deepEqual(gapsOf(shifted), gapsOf(plain));
}

function assertRouteClearance(result, clearancePx) {
  const diagnostic = diagnosticsOf(result)
    .find((item) => item.code === 'composition/label-route-clearance');
  assert.ok(diagnostic, JSON.stringify(diagnosticsOf(result)));
  assert.equal(diagnostic.subject.diagramType, 'workflow');
  assert.equal(diagnostic.subject.collection, 'edges');
  assert.equal(diagnostic.subject.index, 0);
  assert.equal(diagnostic.subject.id, 'upper');
  assert.equal(diagnostic.subject.from, 'u0');
  assert.equal(diagnostic.subject.to, 'u1');
  assert.equal(diagnostic.evidence.label, 'next');
  assert.equal(diagnostic.evidence.clearancePx, clearancePx);
  assert.equal(diagnostic.evidence.minimumPx, 4);
  assert.equal(diagnostic.evidence.otherRelationship.id, 'lower');
  assert.ok(diagnostic.supportedFixes.some((fix) => fix.includes('labelDy')));
  assert.match(diagnostic.message, /\[composition\/label-route-clearance\]/);
}

test('an offset that covers another arrow keeps the routes and fails clearance', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const plain = compileWorkflow({ workflow: twoRowWorkflow(), qualityProfile });
    const shifted = compileWorkflow({
      workflow: twoRowWorkflow({ labelDy: 138 }),
      qualityProfile,
    });
    assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
    assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
    assertSpacingHeld(plain, shifted);
    assert.equal(
      diagnosticsOf(shifted).some((diagnostic) => diagnostic.code === 'workflow/node-overlap'),
      false,
    );
    assertRouteClearance(shifted, 0);
  }
});

test('an offset that keeps 4px from another arrow stays accepted while 3px fails', () => {
  const plain = compileWorkflow({ workflow: twoRowWorkflow(), qualityProfile: 'standard' });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  const accepted = compileWorkflow({
    workflow: twoRowWorkflow({ labelDy: 126 }),
    qualityProfile: 'standard',
  });
  assert.equal(accepted.ok, true, JSON.stringify(diagnosticsOf(accepted)));
  assertSpacingHeld(plain, accepted);
  const refused = compileWorkflow({
    workflow: twoRowWorkflow({ labelDy: 127 }),
    qualityProfile: 'standard',
  });
  assert.equal(refused.ok, false, JSON.stringify(diagnosticsOf(refused)));
  assertRouteClearance(refused, 3);
  assert.match(
    diagnosticsOf(refused).find((diagnostic) => diagnostic.code === 'composition/label-route-clearance').message,
    /is 3px from/,
  );
  assertSpacingHeld(plain, refused);
});

test('a schema 2 offset that covers another arrow fails without a quality profile', () => {
  const plain = compileWorkflow({ workflow: twoRowWorkflow() });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  const shifted = compileWorkflow({ workflow: twoRowWorkflow({ labelDy: 138 }) });
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  assertSpacingHeld(plain, shifted);
  assertRouteClearance(shifted, 0);
});

test('schema 2 migration reports the same route-clearance diagnostic as compile', () => {
  const clear = migrateWorkflowDocument(twoRowWorkflow({ labelDy: 126 }));
  assert.equal(clear.ok, true, JSON.stringify(clear.preExistingDiagnostics));
  const compiled = compileWorkflow({ workflow: twoRowWorkflow({ labelDy: 138 }) });
  const covered = migrateWorkflowDocument(twoRowWorkflow({ labelDy: 138 }));
  assert.equal(covered.ok, false);
  assertRouteClearance({ diagnostics: covered.preExistingDiagnostics }, 0);
  const fromCompile = diagnosticsOf(compiled).find((item) => item.code === 'composition/label-route-clearance');
  const fromMigrate = covered.preExistingDiagnostics.find((item) => item.code === 'composition/label-route-clearance');
  assert.deepEqual(fromMigrate, fromCompile);
});

function phaseWorkflow(offset = {}) {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Shifted label beside a phase title', output: 'phase-label.html' },
    lanes: [
      { id: 'upper', label: 'Upper' },
      { id: 'lower', label: 'Lower' },
    ],
    phases: [{ id: 'go', label: 'Go', fromCol: 0, toCol: 2 }],
    nodes: [
      { id: 'u0', lane: 'upper', col: 0, type: 'backend', label: 'U0' },
      { id: 'u2', lane: 'upper', col: 2, type: 'backend', label: 'U2' },
      { id: 'l0', lane: 'lower', col: 0, type: 'backend', label: 'L0' },
      { id: 'l2', lane: 'lower', col: 2, type: 'backend', label: 'L2' },
    ],
    edges: [
      { id: 'top', from: 'u0', to: 'u2', label: 'next', ...offset },
      { id: 'bottom', from: 'l0', to: 'l2' },
    ],
  };
}

function paintedPhase(svg) {
  const chip = svg.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="8" class="c-mask phase-chip"\/>/);
  const rule = svg.match(/<path d="M ([0-9.]+) 35 H ([0-9.]+)" class="[^"]* phase-rule"/);
  const label = svg.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="[^"]+" class="c-mask c-pill[^"]*"\/>/);
  return {
    chip: { x: Number(chip[1]), y: Number(chip[2]), width: Number(chip[3]), height: Number(chip[4]) },
    rule: { x: Number(rule[1]), y: 34.5, width: Number(rule[2]) - Number(rule[1]), height: 1 },
    label: { x: Number(label[1]), y: Number(label[2]), width: Number(label[3]), height: Number(label[4]) },
  };
}

function boxesOverlap(left, right) {
  return !(
    left.x + left.width <= right.x
    || right.x + right.width <= left.x
    || left.y + left.height <= right.y
    || right.y + right.height <= left.y
  );
}

function suggestedRepairs(message) {
  const line = message.split('\n').find((entry) => entry.includes('Suggested fix')) ?? '';
  const repairs = [];
  for (const match of line.matchAll(/set labelAt \[(-?\d+), (-?\d+)\]/g)) {
    repairs.push({ labelAt: [Number(match[1]), Number(match[2])] });
  }
  for (const match of line.matchAll(/set labelDx (-?\d+) with labelDy (-?\d+)/g)) {
    repairs.push({ labelDx: Number(match[1]), labelDy: Number(match[2]) });
  }
  for (const match of line.matchAll(/set labelDy (-?\d+)/g)) {
    repairs.push({ labelDy: Number(match[1]) });
  }
  return repairs;
}

function assertRepairsCompile(baseOffset, result, qualityProfile, build = phaseWorkflow) {
  const message = diagnosticsOf(result).map((diagnostic) => diagnostic.message).join('\n');
  const repairs = suggestedRepairs(message);
  assert.ok(repairs.length > 0, message);
  for (const repair of repairs) {
    const offset = { ...baseOffset, ...repair };
    const repaired = compileWorkflow({ workflow: build(offset), qualityProfile });
    assert.equal(repaired.ok, true, `${JSON.stringify(offset)} ${JSON.stringify(diagnosticsOf(repaired))}`);
  }
  return message;
}

test('v1 node repairs keep the label clear of a competing drop even under standard', () => {
  const build = (offset) => {
    const workflow = twoRowWorkflow(offset);
    workflow.schema_version = 1;
    workflow.nodes[1].col = 2;
    workflow.nodes.pop();
    workflow.edges[1] = { id: 'lower', from: 'u0', to: 'l0' };
    return workflow;
  };
  // The drop runs at x=88. The 30px label crosses it at x=100 and misses by 3px at x=106.
  for (const [x, clearance] of [[100, 0], [106, 3], [107, 4]]) {
    const below = build({ labelAt: [x, 159] });
    const checked = compileWorkflow({ workflow: below, qualityProfile: 'showcase' });
    if (clearance < 4) assertRouteClearance(checked, clearance);
    else assert.equal(checked.ok, true);
    for (const qualityProfile of ['standard', 'showcase']) {
      const offset = { labelAt: [x, 114] };
      const shifted = compileWorkflow({ workflow: build(offset), qualityProfile });
      const message = assertRepairsCompile(offset, shifted, qualityProfile, build);
      assert.match(message, /overlaps node "u0"/);
      assert.equal(message.includes(`set labelAt [${x}, 159]`), clearance === 4, message);
    }
  }
});

test('v2 node repairs recompile absolute and relative edits independently with labelDx intact', () => {
  const offset = { labelDx: -60 };
  const verified = [];
  const shifted = compileWorkflow({
    workflow: headingWorkflow(offset),
    qualityProfile: 'standard',
    verifyRenderedSvg(svg, { diagram }) {
      verified.push(diagram.edges[0]);
      return true;
    },
  });
  const message = assertRepairsCompile(offset, shifted, 'standard', headingWorkflow);
  assert.match(message, /overlaps node "a"/);
  assert.match(message, /set labelDy /);
  const absolute = suggestedRepairs(message).find(edit => edit.labelAt);
  assert.ok(absolute, message);
  assert.ok(verified.some(edge => edge.labelDx === offset.labelDx
    && edge.labelAt?.every((value, index) => value === absolute.labelAt[index])));
});

test('same-text node repairs clear only the intended authored edge while another error remains', () => {
  const offset = { labelDx: -60 };
  const workflow = twoHeadingWorkflow(offset, offset, 'next', 'next');
  workflow.edges.reverse();
  const shifted = compileWorkflow({ workflow, qualityProfile: 'standard' });
  assert.equal(shifted.diagnostics.length, 2);
  for (const [index, edge] of workflow.edges.entries()) {
    const diagnostic = shifted.diagnostics.find(d => d.message.includes(`overlaps node "${edge.from}"`));
    const repairs = suggestedRepairs(diagnostic.message);
    assert.ok(repairs.some(edit => 'labelDy' in edit), diagnostic.message);
    for (const repair of repairs) {
      const candidate = structuredClone(workflow);
      Object.assign(candidate.edges[index], repair);
      const result = compileWorkflow({ workflow: candidate, qualityProfile: 'standard' });
      assert.equal(result.diagnostics.length, 1, JSON.stringify(result.diagnostics));
      assert.ok(result.diagnostics[0].message.includes(`overlaps node "${workflow.edges[1 - index].from}"`));
    }
  }
});

function narrowPhaseWorkflow(offset = {}, extras = {}) {
  const lanes = [
    { id: 'upper', label: 'Upper' },
    { id: 'lower', label: 'Lower' },
  ];
  const nodes = [
    { id: 'u0', lane: 'upper', col: 0, type: 'backend', label: 'U0' },
    { id: 'u2', lane: 'upper', col: 1, type: 'backend', label: 'U2' },
    { id: 'l0', lane: 'lower', col: 0, type: 'backend', label: 'L0' },
    { id: 'l2', lane: 'lower', col: 1, type: 'backend', label: 'L2' },
  ];
  const edges = [
    { id: 'top', from: 'u0', to: 'u2', label: 'confirm payment', ...offset },
    { id: 'bottom', from: 'l0', to: 'l2', ...(extras.bottom || {}) },
  ];
  if (extras.third) {
    lanes.push({ id: 'third', label: 'Third' });
    nodes.push(
      { id: 't0', lane: 'third', col: 0, type: 'backend', label: 'T0' },
      { id: 't2', lane: 'third', col: 1, type: 'backend', label: 'T2' },
    );
    edges.push({ id: 'third', from: 't0', to: 't2', ...extras.third });
  }
  if (extras.fourth) {
    lanes.push({ id: 'fourth', label: 'Fourth lane heading' });
    nodes.push(
      { id: 'f0', lane: 'fourth', col: 0, type: 'backend', label: 'F0' },
      { id: 'f2', lane: 'fourth', col: 1, type: 'backend', label: 'F2' },
    );
    edges.push({ id: 'fourth', from: 'f0', to: 'f2', ...extras.fourth });
  }
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Narrow phase label', output: 'narrow-phase.html' },
    lanes,
    phases: [{ id: 'go', label: 'Go', fromCol: 0, toCol: 1 }],
    nodes,
    edges,
  };
}

test('a shifted label beside a phase title and clear of its rule stays accepted', () => {
  const plain = compileWorkflow({ workflow: phaseWorkflow(), qualityProfile: 'standard' });
  const shifted = compileWorkflow({
    workflow: phaseWorkflow({ labelDx: -114, labelDy: -80 }),
    qualityProfile: 'standard',
  });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  assert.equal(shifted.ok, true, JSON.stringify(diagnosticsOf(shifted)));
  assertSpacingHeld(plain, shifted);
  const painted = paintedPhase(shifted.svg);
  const headerBand = {
    x: painted.rule.x,
    y: painted.chip.y,
    width: painted.rule.width,
    height: painted.chip.height,
  };
  assert.equal(boxesOverlap(painted.label, headerBand), true);
  assert.equal(boxesOverlap(painted.label, painted.chip), false);
  assert.equal(boxesOverlap(painted.label, painted.rule), false);
  const showcase = compileWorkflow({
    workflow: phaseWorkflow({ labelDx: -114, labelDy: -80 }),
    qualityProfile: 'showcase',
  });
  assert.equal(showcase.ok, true, JSON.stringify(diagnosticsOf(showcase)));
  assertSpacingHeld(plain, showcase);
});

test('a shifted label on a phase title keeps the route and fails clearance', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const plain = compileWorkflow({ workflow: phaseWorkflow(), qualityProfile });
    const shifted = compileWorkflow({
      workflow: phaseWorkflow({ labelDy: -74 }),
      qualityProfile,
    });
    assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
    assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
    assertSpacingHeld(plain, shifted);
    assert.ok(
      diagnosticsOf(shifted).some(diagnostic => diagnostic.message.includes('phase-header')),
      JSON.stringify(diagnosticsOf(shifted)),
    );
    const message = assertRepairsCompile({ labelDy: -74 }, shifted, qualityProfile);
    assert.match(message, /labelAt \[/);
  }
});

test('a shifted label on a phase rule keeps the route and fails clearance', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const plain = compileWorkflow({ workflow: phaseWorkflow(), qualityProfile });
    const shifted = compileWorkflow({
      workflow: phaseWorkflow({ labelDx: -114, labelDy: -78 }),
      qualityProfile,
    });
    assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
    assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
    assertSpacingHeld(plain, shifted);
    assert.ok(
      diagnosticsOf(shifted).some(diagnostic => diagnostic.message.includes('phase-rule')),
      JSON.stringify(diagnosticsOf(shifted)),
    );
    const message = assertRepairsCompile({ labelDx: -114, labelDy: -78 }, shifted, qualityProfile);
    assert.doesNotMatch(message, /labelAt \[/);
  }
});

test('a narrow phase keeps a labelAt that compiles after the pin shrinks the span', () => {
  const offset = { labelDx: 147, labelDy: -78 };
  for (const qualityProfile of ['standard', 'showcase']) {
    const shifted = compileWorkflow({ workflow: narrowPhaseWorkflow(offset), qualityProfile });
    assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
    const message = assertRepairsCompile(offset, shifted, qualityProfile, narrowPhaseWorkflow);
    assert.match(message, /labelAt \[332, 50\]/);
    assert.match(message, /labelAt \[332, 27\]/);
  }
});

test('a heading pin may move an existing label–node overlap but must not create one', () => {
  const offset = { labelDx: 147, labelDy: -78 };
  const bottomX = result => result.receipt.labels.find(label => label.edge === 'bottom').x;
  const clash = /Label "ship" overlaps node "l0"/;
  for (const qualityProfile of ['standard', 'showcase']) {
    const compile = (labelDx, repair) => compileWorkflow({
      workflow: narrowPhaseWorkflow({ ...offset, ...repair }, { bottom: { label: 'ship', labelDx } }),
      qualityProfile,
    });
    const pins = result => {
      const heading = diagnosticsOf(result).find(d => d.code === 'workflow/label-heading-overlap');
      assert.ok(heading, JSON.stringify(diagnosticsOf(result)));
      return suggestedRepairs(heading.message).filter(repair => repair.labelAt);
    };

    const before = compile(-65);
    assert.ok(diagnosticsOf(before).some(d => clash.test(d.message)));
    const [pin] = pins(before);
    assert.ok(pin, 'expected an absolute heading repair');
    const after = compile(-65, pin);
    assert.notEqual(bottomX(after), bottomX(before));
    assert.equal(diagnosticsOf(after).length, 1);
    assert.match(diagnosticsOf(after)[0].message, clash);

    // With less offset the lower label only hits l0 after the columns shrink.
    const clear = compile(-20);
    assert.equal(diagnosticsOf(clear).length, 1);
    assert.ok(diagnosticsOf(compile(-20, pin)).some(d => clash.test(d.message)));
    assert.ok(!pins(clear).some(({ labelAt }) => labelAt.every((v, i) => v === pin.labelAt[i])));
  }
});

test('a narrow phase omits label moves that land on neighboring labels', () => {
  const offset = { labelDx: 147, labelDy: -78 };
  const extras = {
    bottom: { label: 'paid', labelDx: 105, labelDy: -217 },
    third: { label: 'done', labelDx: 105, labelDy: -298 },
  };
  const build = (next) => narrowPhaseWorkflow(next, extras);
  const shifted = compileWorkflow({ workflow: build(offset), qualityProfile: 'standard' });
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  const message = assertRepairsCompile(offset, shifted, 'standard', build);
  assert.match(message, /labelAt \[/);
  assert.doesNotMatch(message, /labelDy -59/);
  assert.doesNotMatch(message, /labelDy -82/);
});

test('a heading repair that covers another label stays unnamed while a different heading remains', () => {
  const offset = { labelDx: 147, labelDy: -78 };
  const build = (topOffset, fourthOffset = { label: 'hold', labelDy: -35 }) => narrowPhaseWorkflow(topOffset, {
    bottom: { label: 'paid', labelDx: 105, labelDy: -217 },
    third: { label: 'done', labelDx: 105, labelDy: -298 },
    fourth: fourthOffset,
  });
  const shifted = compileWorkflow({ workflow: build(offset), qualityProfile: 'standard' });
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  const headings = diagnosticsOf(shifted).filter((diagnostic) => diagnostic.code === 'workflow/label-heading-overlap');
  const top = headings.find((diagnostic) => diagnostic.subject.edge === 'top');
  const fourth = headings.find((diagnostic) => diagnostic.subject.edge === 'fourth');
  assert.ok(top && fourth, JSON.stringify(diagnosticsOf(shifted)));
  assert.doesNotMatch(top.message, /labelDy -59/);
  assert.doesNotMatch(top.message, /labelDy -82/);
  const above = (message) => Number(message.match(/set labelDy (-?\d+) \(above\)/)?.[1]);
  const fourthDy = above(fourth.message);
  assert.ok(Number.isFinite(fourthDy), fourth.message);
  assert.doesNotMatch(fourth.message, /no placement directly above or below/);
  const landed = compileWorkflow({
    workflow: build({ labelDx: 147, labelDy: -59 }, { label: 'hold', labelDy: fourthDy }),
    qualityProfile: 'standard',
  });
  assert.equal(landed.ok, false, JSON.stringify(diagnosticsOf(landed)));
  assert.ok(
    diagnosticsOf(landed).some((diagnostic) => diagnostic.message.includes('Labels "done" and "confirm payment" overlap')),
    JSON.stringify(diagnosticsOf(landed)),
  );
});

function twoHeadingWorkflowWithNodeClash() {
  const workflow = twoHeadingWorkflow({ labelDy: -35 }, { labelDy: -35 });
  workflow.lanes.push({ id: 'hold', label: 'Hold lane heading' });
  workflow.nodes.push(
    { id: 'e', lane: 'hold', col: 0, type: 'backend', label: 'E' },
    { id: 'f', lane: 'hold', col: 1, type: 'backend', label: 'F' },
  );
  // This label already sits on its node before either heading move.
  workflow.edges.push({ id: 'ef', from: 'e', to: 'f', label: 'ship', labelDx: -65 });
  return workflow;
}

test('a heading repair still names the move when the document already fails elsewhere', () => {
  const shifted = compileWorkflow({ workflow: twoHeadingWorkflowWithNodeClash(), qualityProfile: 'standard' });
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  const diagnostics = diagnosticsOf(shifted);
  assert.ok(
    diagnostics.some((diagnostic) => diagnostic.message.includes('overlaps node')),
    JSON.stringify(diagnostics),
  );
  const headings = diagnostics.filter((diagnostic) => diagnostic.code === 'workflow/label-heading-overlap');
  assert.equal(headings.length, 2, JSON.stringify(diagnostics));
  for (const diagnostic of headings) {
    assert.doesNotMatch(diagnostic.message, /no placement directly above or below/);
    assert.match(diagnostic.message, /set labelDy -?\d+ \(below\)/);
    assert.match(diagnostic.message, /set labelDy -?\d+ \(above\)/);
  }
});

test('a showcase offset that covers a lane heading keeps the route and fails clearance', () => {
  const plain = compileWorkflow({ workflow: headingWorkflow(), qualityProfile: 'showcase' });
  const shifted = compileWorkflow({
    workflow: headingWorkflow({ labelDy: -35 }),
    qualityProfile: 'showcase',
  });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  assertSpacingHeld(plain, shifted);
  const diagnostics = diagnosticsOf(shifted);
  assert.equal(diagnostics.some(diagnostic => diagnostic.code === 'workflow/node-overlap'), false);
  assert.ok(
    diagnostics.some(diagnostic => /lane-header/.test(`${diagnostic.code}\n${diagnostic.message}`)),
    JSON.stringify(diagnostics),
  );
});

test('two heading collisions name the move that clears each label', () => {
  const plain = compileWorkflow({ workflow: twoHeadingWorkflow(), qualityProfile: 'standard' });
  const shifted = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: -35 }, { labelDy: -35 }),
    qualityProfile: 'standard',
  });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  assertSpacingHeld(plain, shifted);
  const diagnostics = diagnosticsOf(shifted);
  const next = diagnostics.find((diagnostic) => diagnostic.message.includes('Label "next" overlaps'));
  const pay = diagnostics.find((diagnostic) => diagnostic.message.includes('Label "pay" overlaps'));
  assert.ok(next && pay, JSON.stringify(diagnostics));
  assert.doesNotMatch(next.message, /no placement directly above or below/);
  assert.doesNotMatch(pay.message, /no placement directly above or below/);
  const above = (message) => Number(message.match(/set labelDy (-?\d+) \(above\)/)?.[1]);
  const topDy = above(next.message);
  const bottomDy = above(pay.message);
  assert.ok(Number.isFinite(topDy) && Number.isFinite(bottomDy), `${next.message}\n${pay.message}`);
  const repaired = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: topDy }, { labelDy: bottomDy }),
    qualityProfile: 'standard',
  });
  assert.equal(repaired.ok, true, JSON.stringify(diagnosticsOf(repaired)));
  assertSpacingHeld(plain, repaired);
});

test('two headings named by the same label text still name each move', () => {
  const plain = compileWorkflow({
    workflow: twoHeadingWorkflow({}, {}, 'next', 'next'),
    qualityProfile: 'standard',
  });
  const shifted = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: -35 }, { labelDy: -35 }, 'next', 'next'),
    qualityProfile: 'standard',
  });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  assertSpacingHeld(plain, shifted);
  const diagnostics = diagnosticsOf(shifted)
    .filter((diagnostic) => diagnostic.message.includes('Label "next" overlaps'));
  assert.equal(diagnostics.length, 2, JSON.stringify(diagnosticsOf(shifted)));
  for (const diagnostic of diagnostics) {
    assert.doesNotMatch(diagnostic.message, /no placement directly above or below/);
  }
  const above = (message) => Number(message.match(/set labelDy (-?\d+) \(above\)/)?.[1]);
  const topDy = above(diagnostics[0].message);
  const bottomDy = above(diagnostics[1].message);
  assert.ok(Number.isFinite(topDy) && Number.isFinite(bottomDy), JSON.stringify(diagnostics.map((d) => d.message)));
  const repaired = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: topDy }, { labelDy: bottomDy }, 'next', 'next'),
    qualityProfile: 'standard',
  });
  assert.equal(repaired.ok, true, JSON.stringify(diagnosticsOf(repaired)));
  assertSpacingHeld(plain, repaired);
});

test('moving one of two same-named labels still names the other move', () => {
  const plain = compileWorkflow({
    workflow: twoHeadingWorkflow({}, {}, 'next', 'next'),
    qualityProfile: 'standard',
  });
  const shifted = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: -35 }, { labelDy: -35 }, 'next', 'next'),
    qualityProfile: 'standard',
  });
  const headings = diagnosticsOf(shifted).filter((diagnostic) => diagnostic.code === 'workflow/label-heading-overlap');
  assert.equal(headings.length, 2, JSON.stringify(diagnosticsOf(shifted)));
  const above = (message) => Number(message.match(/set labelDy (-?\d+) \(above\)/)?.[1]);
  const byEdge = Object.fromEntries(headings.map((diagnostic) => [diagnostic.subject.edge, diagnostic]));
  const topDy = above(byEdge.ab.message);
  const bottomDy = above(byEdge.cd.message);
  assert.ok(Number.isFinite(topDy) && Number.isFinite(bottomDy), JSON.stringify(headings.map((d) => d.message)));
  assert.notDeepEqual(byEdge.ab.subject.path, byEdge.cd.subject.path);
  const aboveAt = (message) => {
    const part = message.split('; or ').find((entry) => entry.includes('(above)'));
    const match = part?.match(/set labelAt \[(-?\d+), (-?\d+)\]/);
    return match ? [Number(match[1]), Number(match[2])] : null;
  };
  assert.notDeepEqual(aboveAt(byEdge.ab.message), aboveAt(byEdge.cd.message));
  const half = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: topDy }, { labelDy: -35 }, 'next', 'next'),
    qualityProfile: 'standard',
  });
  assert.equal(half.ok, false, JSON.stringify(diagnosticsOf(half)));
  assertSpacingHeld(plain, half);
  const left = diagnosticsOf(half).filter((diagnostic) => diagnostic.code === 'workflow/label-heading-overlap');
  assert.equal(left.length, 1, JSON.stringify(diagnosticsOf(half)));
  assert.equal(left[0].subject.edge, 'cd');
  assert.doesNotMatch(left[0].message, /no placement directly above or below/);
  assert.equal(above(left[0].message), bottomDy);
  const repaired = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: topDy }, { labelDy: bottomDy }, 'next', 'next'),
    qualityProfile: 'standard',
  });
  assert.equal(repaired.ok, true, JSON.stringify(diagnosticsOf(repaired)));
  assertSpacingHeld(plain, repaired);
});

test('same heading labels that contain a quote still name each move', () => {
  const text = 'say "go"';
  const plain = compileWorkflow({
    workflow: twoHeadingWorkflow({}, {}, text, text),
    qualityProfile: 'standard',
  });
  const shifted = compileWorkflow({
    workflow: twoHeadingWorkflow({ labelDy: -35 }, { labelDy: -35 }, text, text),
    qualityProfile: 'standard',
  });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  assert.equal(shifted.ok, false, JSON.stringify(diagnosticsOf(shifted)));
  assertSpacingHeld(plain, shifted);
  const headings = diagnosticsOf(shifted).filter((diagnostic) => diagnostic.code === 'workflow/label-heading-overlap');
  assert.equal(headings.length, 2, JSON.stringify(diagnosticsOf(shifted)));
  for (const diagnostic of headings) {
    assert.doesNotMatch(diagnostic.message, /no placement directly above or below/);
  }
  const above = (message) => Number(message.match(/set labelDy (-?\d+) \(above\)/)?.[1]);
  const byEdge = Object.fromEntries(headings.map((diagnostic) => [diagnostic.subject.edge, diagnostic]));
  const repaired = compileWorkflow({
    workflow: twoHeadingWorkflow(
      { labelDy: above(byEdge.ab.message) },
      { labelDy: above(byEdge.cd.message) },
      text,
      text,
    ),
    qualityProfile: 'standard',
  });
  assert.equal(repaired.ok, true, JSON.stringify(diagnosticsOf(repaired)));
  assertSpacingHeld(plain, repaired);
});

function legacyTwoRowWorkflow(labelAt) {
  return {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: { title: 'Legacy label on a route', output: 'legacy.html', viewBox: [700, 400] },
    lanes: [
      { id: 'first', label: 'First' },
      { id: 'second', label: 'Second' },
    ],
    nodes: [
      { id: 'a0', lane: 'first', col: 0, type: 'backend', label: 'A0' },
      { id: 'a1', lane: 'first', col: 2, type: 'backend', label: 'A1' },
      { id: 'b0', lane: 'second', col: 0, type: 'backend', label: 'B0' },
      { id: 'b1', lane: 'second', col: 2, type: 'backend', label: 'B1' },
    ],
    edges: [
      { id: 'top', from: 'a0', to: 'a1', label: 'next', ...(labelAt ? { labelAt } : {}) },
      { id: 'bottom', from: 'b0', to: 'b1' },
    ],
  };
}

test('a standard v1 labelAt on another arrow stays accepted and keeps the routes', () => {
  const plain = compileWorkflow({ workflow: legacyTwoRowWorkflow(), qualityProfile: 'standard' });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  const bottom = plain.receipt.edges.find(edge => edge.id === 'bottom').points[0];
  const top = plain.receipt.edges.find(edge => edge.id === 'top').points;
  const labelAt = [Math.round((top[0][0] + top.at(-1)[0]) / 2 + 20), Math.round(bottom[1])];
  const pinned = compileWorkflow({
    workflow: legacyTwoRowWorkflow(labelAt),
    qualityProfile: 'standard',
  });
  assert.equal(pinned.ok, true, JSON.stringify(diagnosticsOf(pinned)));
  assertSpacingHeld(plain, pinned);
  const placed = pinned.receipt.labels.find(label => label.edge === 'top');
  assert.deepEqual([placed.x, placed.y], labelAt);
});

test('label offsets on the order platform keep every automatic route', () => {
  const plain = compileWorkflow({ workflow: platformWorkflow(), qualityProfile: 'showcase' });
  assert.equal(plain.ok, true, JSON.stringify(diagnosticsOf(plain)));
  for (const offset of [{ labelDy: 4 }, { labelDy: 0 }, { labelDx: 4 }]) {
    const all = compileWorkflow({ workflow: platformWorkflow(offset), qualityProfile: 'showcase' });
    assertRoutesMatch(plain, all);
    for (const edgeId of PLATFORM_OFFSET_EDGES) {
      const one = compileWorkflow({
        workflow: platformWorkflow(offset, edgeId),
        qualityProfile: 'showcase',
      });
      assertRoutesMatch(plain, one);
    }
  }
});
