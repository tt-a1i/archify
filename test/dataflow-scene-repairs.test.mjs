import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyExactFix, diagramCheck } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, showcase } from './helpers/showcase-validation.mjs';

const stages = [{ label: 'Sources' }, { label: 'Processing' }];
function flowNode(id, stage, row, extra = {}) {
  return { id, type: stage ? 'database' : 'backend', label: id, stage, row, ...extra };
}

function stageRepair(receipt) {
  return receipt.diagnostics.find(diagnostic =>
    diagnostic.evidence.verifiedRepair?.kind === 'optional-stage-row-placement')?.evidence.verifiedRepair;
}

function applyStageRepair(diagram, repair) {
  const repaired = structuredClone(diagram);
  for (const { op, path: pointer, value } of repair.changes) {
    const match = pointer.match(/^\/nodes\/(\d+)\/row$/);
    assert.ok(match, pointer);
    const node = repaired.nodes[Number(match[1])];
    assert.equal(op, 'replace');
    assert.notEqual(node.row, undefined);
    assert.notEqual(node.row, value);
    node.row = value;
  }
  return repaired;
}

for (const variant of ['overlap', 'crossing']) {
  test(`Dataflow: exact stage-row patch clears ${variant} and preserves the authored flow`, t => {
    const validate = showcase(t, 'dataflow');
    const check = diagramCheck(t, 'dataflow');
    const diagramStages = [...stages];
    const nodes = [flowNode('source', 0, 0), flowNode('events', 0, 1),
      flowNode('store', 1, 1), flowNode('archive', 1, 0)];
    const flows = [
      { from: 'source', to: 'store', label: 'records', route: 'straight' },
      { from: 'events', to: 'archive', label: 'events', route: 'straight' },
    ];
    if (variant === 'overlap') {
      delete nodes[0].row;
      nodes[1].row = 2;
      nodes[2].row = 0;
      nodes[3].row = 2;
      nodes.push(flowNode('audit', 0, 2), flowNode('history', 1, 2));
      flows.splice(1, 1);
      delete flows[0].route;
    } else {
      diagramStages.push({ label: 'Output' });
      nodes.push(flowNode('display', 2, 4));
    }
    const diagram = { stages: diagramStages, nodes, flows };
    const receipt = validate(diagram);
    failedDiagnostic(receipt, variant === 'overlap' ? 'dataflow/node-overlap' : 'composition/proper-crossing');
    const repair = stageRepair(receipt);
    assert.ok(repair, JSON.stringify(receipt.diagnostics));
    assert.equal(repair.scope, 'complete-dataflow-compile');
    const repaired = applyStageRepair(diagram, repair);
    if (variant === 'crossing') assert.equal(repaired.nodes.find(node => node.id === 'display').row, 4);
    const html = check(repaired, { legend: true });
    for (const node of nodes) assert.ok(html.includes(`data-node-id="${node.id}"`));
    for (const flow of flows) assert.ok(html.includes(`data-edge-label="${flow.label}"`));

    const pinned = structuredClone(diagram);
    pinned.flows[0].via = [];
    assert.equal(stageRepair(validate(pinned)), undefined);
  });
}

test('Dataflow: straight flows can get a verified target row swap', t => {
  const validate = showcase(t, 'dataflow');
  const diagram = {
    stages,
    nodes: [flowNode('a', 0, 0), flowNode('b', 0, 1), flowNode('d', 1, 0), flowNode('c', 1, 1)],
    flows: [
      { from: 'a', to: 'c', label: 'records', route: 'straight' },
      { from: 'b', to: 'd', label: 'events', route: 'straight' },
    ],
  };
  const receipt = validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  assert.ok(repair.changes.length >= 1 && repair.changes.length <= 2, JSON.stringify(repair.changes));
  assert.deepEqual(repaired.flows, diagram.flows);
  diagramCheck(t, 'dataflow')(repaired, { legend: true });
});

test('Dataflow: a stage-row swap cannot hide the end of a thick straight flow', t => {
  const validate = showcase(t, 'dataflow');
  const diagram = {
    stages: [{ label: 'Source' }, { label: 'Output' }],
    nodes: [flowNode('a', 0, 0), flowNode('b', 0, 1), flowNode('c', 1, 1, { type: 'backend' }),
      flowNode('d', 1, 0, { type: 'backend' })],
    flows: [
      { from: 'a', to: 'c', label: 'aaa', route: 'straight', width: 4 },
      { from: 'b', to: 'd', label: 'b', route: 'straight' },
    ],
  };
  const receipt = validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  assert.equal(stageRepair(receipt), undefined);
});

test('Dataflow: a crossing repair keeps all eight rows in two disconnected stages', t => {
  const validate = showcase(t, 'dataflow');
  const disconnected = [2, 3].flatMap(stage => [1, 2, 3, 4].map(row =>
    flowNode(`s${stage}n${row}`, stage, row)));
  const diagram = {
    stages: [...stages, { label: 'Archive' }, { label: 'Reports' }],
    nodes: [flowNode('source', 0, 0), flowNode('events', 0, 1),
      flowNode('store', 1, 1), flowNode('archive', 1, 0), ...disconnected],
    flows: [
      { from: 'source', to: 'store', label: 'records', route: 'straight' },
      { from: 'events', to: 'archive', label: 'events', route: 'straight' },
    ],
  };
  const receipt = validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  assert.deepEqual(repaired.nodes.slice(4), disconnected);
  diagramCheck(t, 'dataflow')(repaired, { legend: true });
});

test('Dataflow: a crossing repair can restore a whole stage from a ten-row candidate', t => {
  const validate = showcase(t, 'dataflow');
  const sourceRows = [2, 3, 4, 0, 1];
  const targetRows = [3, 2, 1, 4, 0];
  const diagram = {
    stages,
    nodes: [sourceRows, targetRows].flatMap((rows, stage) => rows.map((row, index) =>
      flowNode(`s${stage}n${index}`, stage, row))),
    flows: [
      { from: 's0n0', to: 's1n0', label: 'records', route: 'straight' },
      { from: 's0n1', to: 's1n1', label: 'events', route: 'straight' },
    ],
  };
  const receipt = validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  const rowsAt = stage => repaired.nodes.filter(node => node.stage === stage).map(node => node.row);
  assert.ok([sourceRows, targetRows].some((rows, stage) => rowsAt(stage).every((row, index) => row === rows[index])),
    JSON.stringify(repair.changes));
  assert.deepEqual(rowsAt(0).slice(2), sourceRows.slice(2));
  assert.deepEqual(rowsAt(1).slice(2), targetRows.slice(2));
  diagramCheck(t, 'dataflow')(repaired, { legend: true });
});

test('Dataflow: a stage-row repair preserves the pinned row in a disconnected stage', t => {
  const validate = showcase(t, 'dataflow');
  const check = diagramCheck(t, 'dataflow');
  const diagram = {
    stages: [{ label: 'Inputs' }, { label: 'Processing' }, { label: 'Output' }],
    nodes: [flowNode('first', 0, 0), flowNode('second', 0, 0),
      flowNode('third', 1, 0, { type: 'backend' }), flowNode('fourth', 1, 0, { type: 'backend' }),
      flowNode('display', 2, 4, { type: 'backend' })],
    flows: [],
  };
  const receipt = validate(diagram);
  failedDiagnostic(receipt, 'dataflow/node-overlap');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  assert.equal(repaired.nodes[4].row, 4);
  assert.equal(repair.changes.length, 2);
  check(repaired);
});

test('Dataflow: a local row move cannot verify a showcase canvas with a height warning', t => {
  const validate = showcase(t, 'dataflow');
  const check = diagramCheck(t, 'dataflow');
  const diagram = {
    meta: { viewBox: [600, 700] }, stages, flows: [],
    nodes: [flowNode('short', 0, 0), flowNode('tall', 0, 0, { height: 100 })],
  };
  const issue = failedDiagnostic(validate(diagram), 'dataflow/node-overlap');
  assert.equal(issue.supportedFixes.length, 0);
  assert.equal(issue.evidence.verifiedRepair, undefined);
  const standard = failedDiagnostic(validate(diagram, 'standard'), 'dataflow/node-overlap');
  const exact = standard.supportedFixes.find(fix => fix.startsWith('set /nodes/'));
  assert.ok(exact);
  check(applyExactFix(diagram, exact), { viewportHeightIssues: 1 });
});
