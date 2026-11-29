import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareDiagramBrandMarks } from '../archify/renderers/shared/brand-marks.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

function fixture() {
  const rows = [
    ['submit', 'buyer', 0, 0], ['retry', 'buyer', 3, 0],
    ['validate', 'order', 0, -50], ['pending', 'order', 1, 50], ['rejected', 'order', 3, -50],
    ['reserve', 'stock', 0, -50], ['release', 'stock', 4, 50],
    ['pay', 'payment', 1, -50], ['result', 'payment', 2, -50],
    ['failed', 'payment', 3, -50], ['deadline', 'payment', 4, 50],
    ['paid', 'confirmation', 2, 0], ['event', 'confirmation', 3, 0], ['close', 'confirmation', 4, 0],
    ['pick', 'warehouse', 3, 0], ['ship', 'warehouse', 4, 0],
  ];
  const links = [
    ['submit', 'validate', ''], ['validate', 'reserve', 'Valid'],
    ['reserve', 'pending', 'Held'], ['reserve', 'rejected', 'Empty', 'error'],
    ['pending', 'pay', ''], ['pay', 'result', ''],
    ['result', 'paid', 'Yes'], ['result', 'failed', 'No', 'error'],
    ['failed', 'retry', 'Retry', 'return'], ['retry', 'pay', 'In time', 'return'],
    ['pending', 'deadline', 'Wait', 'branch'], ['deadline', 'close', 'Yes', 'error'],
    ['paid', 'event', ''], ['event', 'pick', 'Paid', 'async'],
    ['pick', 'ship', ''], ['close', 'release', 'Release'],
  ];
  return {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Retry and expiry', output: 'retry-expiry.html' },
    lanes: ['buyer', 'order', 'stock', 'payment', 'confirmation', 'warehouse'].map(id => ({ id, label: id })),
    nodes: rows.map(([id, lane, col, yOffset]) => ({ id, lane, col, yOffset, type: 'backend', label: id, width: 152, height: 60 })),
    edges: links.map(([from, to, label, role]) => ({ id: `${from}-${to}`, from, to, label, ...(role ? { role } : {}) })),
    mainPath: ['submit', 'validate', 'reserve', 'pending', 'pay', 'result', 'paid', 'event', 'pick', 'ship'],
    semanticChecks: { allowedRoots: ['submit'], allowedTerminals: ['rejected', 'release', 'ship'], requiredPaths: [{ from: 'failed', to: 'pay' }, { from: 'pending', to: 'release' }] },
  };
}

function findRepair(result) {
  return result.diagnostics?.map(d => d.evidence?.verifiedRepair).find(r => r?.kind === 'optional-node-placement');
}

function withoutPositions(workflow) {
  const copy = structuredClone(workflow);
  for (const node of copy.nodes) { delete node.col; delete node.yOffset; }
  return copy;
}

function applyRepair(workflow, repair) {
  const copy = structuredClone(workflow);
  for (const change of repair.changes) {
    assert.ok(['replace', 'add'].includes(change.op));
    const match = change.path.match(/^\/nodes\/(\d+)\/(col|yOffset)$/);
    assert.ok(match, `only node placement may change: ${change.path}`);
    assert.ok(Number.isFinite(change.value));
    copy.nodes[Number(match[1])][match[2]] = change.value;
  }
  assert.deepEqual(withoutPositions(copy), withoutPositions(workflow));
  return copy;
}

test('failed workflow offers a complete optional placement repair without applying it', () => {
  const input = fixture(), original = structuredClone(input);
  const result = compileWorkflow({ workflow: input, qualityProfile: 'showcase' });
  assert.equal(result.ok, false);
  assert.deepEqual(input, original);
  const repair = findRepair(result);
  assert.ok(repair, JSON.stringify(result.diagnostics));
  assert.equal(repair.scope, 'complete-workflow-compile');
  const diagnostic = result.diagnostics.find(d => d.evidence?.verifiedRepair === repair);
  assert.match(diagnostic.supportedFixes[0], /if node columns and row offsets are flexible/);
  assert.match(diagnostic.supportedFixes[0], /browser verification and visual review still required/);
  const repaired = applyRepair(input, repair);
  const success = compileWorkflow({ workflow: repaired, qualityProfile: 'showcase' });
  assert.equal(success.ok, true, JSON.stringify(success.diagnostics));
  assert.equal(success.receipt.nodes.length, input.nodes.length);
  assert.equal(success.receipt.edges.length, input.edges.length);
  assert.equal(findRepair(success), undefined);
});

test('placement patch indexes follow authored node order and do not depend on domain IDs', () => {
  const input = fixture();
  const names = new Map(input.nodes.map((n, i) => [n.id, `step-${i}`]));
  input.nodes = input.nodes.map(n => ({ ...n, id: names.get(n.id) })).reverse();
  input.edges = input.edges.map(e => ({ ...e, from: names.get(e.from), to: names.get(e.to) })).reverse();
  input.mainPath = input.mainPath.map(id => names.get(id));
  input.semanticChecks.allowedRoots = input.semanticChecks.allowedRoots.map(id => names.get(id));
  input.semanticChecks.allowedTerminals = input.semanticChecks.allowedTerminals.map(id => names.get(id));
  input.semanticChecks.requiredPaths = input.semanticChecks.requiredPaths.map(p => ({ from: names.get(p.from), to: names.get(p.to) }));
  const result = compileWorkflow({ workflow: input, qualityProfile: 'showcase' });
  const repair = findRepair(result);
  assert.ok(repair, JSON.stringify(result.diagnostics));
  assert.equal(compileWorkflow({ workflow: applyRepair(input, repair), qualityProfile: 'showcase' }).ok, true);
});

test('standard acceptance and an authored canvas do not acquire placement suggestions', () => {
  const input = fixture();
  assert.equal(findRepair(compileWorkflow({ workflow: input, qualityProfile: 'standard' })), undefined);
  input.meta.viewBox = [1200, 1600];
  const original = structuredClone(input);
  assert.equal(findRepair(compileWorkflow({ workflow: input, qualityProfile: 'showcase' })), undefined);
  assert.deepEqual(input, original);
});

test('a proposed route repair that still fails text checks is not advertised as complete', () => {
  const input = fixture();
  input.nodes.find(n => n.id === 'retry').label = 'W'.repeat(30);
  const result = compileWorkflow({ workflow: input, qualityProfile: 'showcase' });
  assert.equal(result.ok, false);
  assert.equal(findRepair(result), undefined);
});

function applicationBranch(columns, laneIds, branches) {
  const ids = ['submit', 'review', 'approve', 'notify', 'inspect', 'reject'];
  return {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Review an application', output: 'application.html', quality_profile: 'showcase' },
    lanes: ['intake', 'review', 'notify'].map(id => ({ id, label: id })),
    mainPath: ids.slice(0, 4),
    nodes: ids.map((id, index) => ({
      id, col: columns[index], lane: laneIds[index], label: id, type: 'backend', width: 100, height: 52,
    })),
    edges: [
      ['submit', 'review', ''], ['review', 'approve', 'Approved'], ['approve', 'notify', ''],
      ...branches,
    ].map(([from, to, label]) => ({ id: `${from}-${to}`, from, to, label })),
  };
}

const sameLaneBranches = ['intake', 'review', 'review', 'notify', 'review', 'review'];
function nodeOverlapFixture() {
  return applicationBranch([0, 1, 1, 2, 1, 0], [...sameLaneBranches.slice(0, -1), 'intake'], [
    ['review', 'inspect', 'Check'], ['submit', 'reject', 'Withdrawn'],
  ]);
}

test('a placement repair must pass the resolved brand top rail check', async () => {
  const input = nodeOverlapFixture();
  const repair = findRepair(compileWorkflow({ workflow: input }));
  assert.ok(repair);
  Object.assign(input.nodes[0], { brand: 'github', label: 'Application UI' });
  const repaired = applyRepair(input, repair);
  await prepareDiagramBrandMarks('workflow', input);
  await prepareDiagramBrandMarks('workflow', repaired);

  const result = compileWorkflow({ workflow: input });
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some(({ code }) => code === 'workflow/node-overlap'));
  const repairedResult = compileWorkflow({ workflow: repaired });
  assert.equal(repairedResult.ok, false);
  assert.ok(repairedResult.diagnostics.some(({ message }) => /brand top rail leaves 52px.*Application UI/.test(message)));
  assert.equal(findRepair(result), undefined);
});

test('acyclic branches can receive verified placement suggestions for layout conflicts', async t => {
  const cases = [
    {
      code: 'composition/proper-crossing',
      input: applicationBranch([1, 1, 3, 4, 2, 4], sameLaneBranches, [
        ['review', 'inspect', 'Check'], ['inspect', 'notify', 'Clear'], ['review', 'reject', 'Declined'],
      ]),
    },
    {
      code: 'composition/ambiguous-corridor',
      input: applicationBranch([2, 3, 4, 4, 2, 1], sameLaneBranches, [
        ['submit', 'inspect', 'Check'], ['inspect', 'approve', 'Clear'], ['review', 'reject', 'Declined'],
      ]),
    },
    {
      code: 'workflow/node-overlap',
      input: nodeOverlapFixture(),
    },
  ];
  for (const { code, input } of cases) {
    await t.test(code, () => {
      const original = structuredClone(input);
      const result = compileWorkflow({ workflow: input });
      assert.equal(result.ok, false);
      assert.deepEqual(input, original);
      assert.ok(result.diagnostics.some(diagnostic => diagnostic.code === code));
      const repair = findRepair(result);
      assert.ok(repair, JSON.stringify(result.diagnostics));
      const repaired = compileWorkflow({ workflow: applyRepair(input, repair) });
      assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
    });
  }
});

for (const hasMainPath of [true, false]) {
  test(`acyclic predecessor placement repairs multiple branches ${hasMainPath ? 'with' : 'without'} a main path`, () => {
    const input = applicationBranch([0, 0, 0, 0, 0, 0],
      ['intake', 'review', 'review', 'notify', 'notify', 'intake'], [
        ['review', 'inspect', 'Check'], ['submit', 'reject', 'Withdrawn'],
      ]);
    input.nodes.find(node => node.id === 'notify').yOffset = 50;
    input.semanticChecks = { allowedRoots: ['submit'], allowedTerminals: ['notify', 'inspect', 'reject'] };
    if (!hasMainPath) delete input.mainPath;
    const original = structuredClone(input);
    const result = compileWorkflow({ workflow: input, verifyRenderedSvg: () => false });
    assert.equal(findRepair(result), undefined, 'a rejected artifact cannot be advertised as repaired');
    const failed = compileWorkflow({ workflow: input });
    assert.equal(failed.ok, false);
    const repair = findRepair(failed);
    assert.ok(repair, JSON.stringify(failed.diagnostics));
    assert.deepEqual(input, original);
    const repaired = applyRepair(input, repair);
    const verified = compileWorkflow({ workflow: repaired });
    assert.equal(verified.ok, true, JSON.stringify(verified.diagnostics));
    if (!hasMainPath) {
      const notifyIndex = input.nodes.findIndex(node => node.id === 'notify');
      assert.equal(repaired.nodes[notifyIndex].yOffset, original.nodes[notifyIndex].yOffset,
        'the verified placement keeps the authored offset');
    }
  });
}
