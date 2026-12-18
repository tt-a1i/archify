import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';

const direction = 'clean-flow/endpoint-side-direction';
const repairKind = 'optional-endpoint-sides';

function pairedRows(type, count = 1) {
  const nodes = Array.from({ length: count * 2 }, (_, index) => ({
    id: `n${index}`, label: `n${index}`, type: 'backend',
    ...(type === 'architecture'
      ? { pos: [index % 2 ? 350 : 70, 70 + Math.floor(index / 2) * 145], size: [120, 64] }
      : { stage: index % 2, row: Math.floor(index / 2) }),
  }));
  const edges = Array.from({ length: count }, (_, index) => ({
    from: nodes[index * 2].id, to: nodes[index * 2 + 1].id, route: 'straight', label: 'payload', fromSide: 'left',
  }));
  return type === 'architecture' ? { components: nodes, connections: edges }
    : { stages: [{ label: 'Input' }, { label: 'Output' }], nodes, flows: edges };
}

function verifyBundle(receipt, paths) {
  failedDiagnostic(receipt, direction);
  const diagnostics = receipt.diagnostics.filter(({ code }) => code === direction);
  assert.equal(diagnostics.length, paths.length);
  const primary = diagnostics.find(({ subject }) => subject.path === paths[0]);
  const repair = primary?.evidence.verifiedRepair;
  assert.equal(repair?.kind, repairKind, JSON.stringify(diagnostics));
  assert.deepEqual(repair.changes.map(({ path }) => path), paths);
  for (const diagnostic of diagnostics.filter(entry => entry !== primary)) {
    assert.equal(diagnostic.evidence.verifiedRepair, undefined);
    assert.equal(diagnostic.evidence.verifiedRepairAt, paths[0]);
    assert.match(diagnostic.supportedFixes[0], /apply the verifiedRepair bundle on/);
  }
  return repair;
}

function applySides(diagram, { changes }) {
  const candidate = structuredClone(diagram);
  for (const { op, path, value } of changes) {
    const [, collection, index, field] = path.split('/');
    const edge = candidate[collection][index];
    if (op === 'remove') delete edge[field];
    else edge[field] = value;
  }
  return candidate;
}

for (const [type, collection, attached, mask] of [
  ['architecture', 'connections', [264, 90], [332, 102]],
  ['dataflow', 'flows', [205, 142], [241, 157]],
]) {
  test(`${type} verifies joint side removal with authored-order receipts`, async t => {
    const validate = fastShowcase(t, type);
    const diagram = pairedRows(type, 4);
    // Put the target pin first in the authored object. The direction check
    // normally reports the source first.
    const { fromSide, ...edge } = diagram[collection][0];
    diagram[collection][0] = { ...edge, toSide: 'right', fromSide };
    const paths = [`/${collection}/0/toSide`, ...Array.from({ length: 4 }, (_, index) => `/${collection}/${index}/fromSide`)];
    const repair = verifyBundle(await validate(diagram), paths);
    assert.equal(repair.scope, `complete-${type}-compile`);
    assert.ok(repair.changes.every(({ op }) => op === 'remove'));
    assert.equal((await validate(applySides(diagram, repair))).ok, true);
    assert.equal(diagram[collection][0].fromSide, 'left');
  });

  test(`${type} preserves label geometry and declines more than four side repairs`, async t => {
    const validate = fastShowcase(t, type);
    const oversized = await validate(pairedRows(type, 5));
    assert.equal(oversized.diagnostics.filter(({ code }) => code === direction).length, 5);
    assert.ok(oversized.diagnostics.every(({ evidence }) => evidence.verifiedRepair === undefined));

    const diagram = pairedRows(type);
    diagram[collection][0].labelAt = attached;
    const repair = verifyBundle(await validate(diagram), [`/${collection}/0/fromSide`]);
    const candidate = applySides(diagram, repair);
    assert.deepEqual(candidate[collection][0].labelAt, attached);
    assert.equal((await validate(candidate)).ok, true);

    diagram[collection][0].labelAt = [30, 30];
    const detached = failedDiagnostic(await validate(diagram), direction);
    assert.equal(detached.evidence.verifiedRepair, undefined);

    diagram[collection][0] = { ...diagram[collection][0], label: 'x', toSide: 'right', labelAt: mask };
    delete diagram[collection][0].fromSide;
    const masked = failedDiagnostic(await validate(diagram), direction);
    assert.equal(masked.evidence.verifiedRepair, undefined);
    delete diagram[collection][0].toSide;
    assert.equal((await validate(diagram)).ok, true, 'the compiler alone would accept the arrowhead mask');
  });
}

test('Dataflow replaces contradictory bottom-channel pins when removing them leaves tangent endpoints', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = pairedRows('dataflow');
  Object.assign(diagram.flows[0], { route: 'bottom-channel', fromSide: 'right', toSide: 'left' });
  const paths = ['/flows/0/fromSide', '/flows/0/toSide'];
  const repair = verifyBundle(await validate(diagram), paths);
  assert.deepEqual(repair.changes, paths.map(path => ({ op: 'replace', path, value: 'bottom' })));
  assert.equal((await validate(applySides(diagram, repair))).ok, true);
  const removed = applySides(diagram, { changes: paths.map(path => ({ op: 'remove', path })) });
  assert.equal((await validate(removed)).ok, true, 'the named route alone does not enforce the resolved directions');
});

function selfLoop(size, pins, card = {}) {
  return {
    meta: { viewBox: [640, 360] },
    components: [{ id: 'worker', type: 'backend', label: 'Worker', pos: [200, 100], size, ...card }],
    connections: [{ from: 'worker', to: 'worker', ...pins }],
  };
}

test('Architecture releases the minimum authored pins on a cramped self-loop', async t => {
  const validate = fastShowcase(t, 'architecture');
  for (const [diagram, fields] of [
    [selfLoop([120, 60], { fromSide: 'bottom', label: 'Retry' }), ['fromSide']],
    [selfLoop([120, 60], { toSide: 'top', label: 'Retry' }), ['toSide']],
    [selfLoop([120, 60], { fromSide: 'top', toSide: 'top', label: 'Retry' }), ['toSide']],
    // Keep the 23px port constraint without introducing a second, unrelated text overflow.
    [selfLoop([18, 42], { fromSide: 'left', toSide: 'left' }, { label: 'x', icon: 'none' }), ['fromSide', 'toSide']],
  ]) {
    const failed = await validate(diagram);
    const loop = failedDiagnostic(failed, 'layout/self-loop-ports');
    const short = failedDiagnostic(failed, 'composition/short-interior-segment');
    const changes = fields.map(field => ({ op: 'remove', path: `/connections/0/${field}` }));
    assert.equal(loop.subject.path, changes[0].path);
    assert.deepEqual(loop.evidence.verifiedRepair, { kind: repairKind, scope: 'complete-architecture-compile', changes });
    assert.equal(short.subject.path, '/connections/0');
    assert.equal(short.evidence.verifiedRepairAt, loop.subject.path);
    assert.equal(short.evidence.verifiedRepairIndex, undefined);
    if (fields.length === 2) {
      for (const change of changes) {
        const one = applySides(diagram, { changes: [change] });
        const cramped = failedDiagnostic(await validate(one), 'layout/self-loop-ports');
        assert.equal(cramped.evidence.distancePx, 23);
      }
    }
    assert.equal((await validate(applySides(diagram, loop.evidence.verifiedRepair))).ok, true);
  }
});

test('Architecture leaves two cramped loops to whole-scene repair', async t => {
  const validate = fastShowcase(t, 'architecture');
  const diagram = selfLoop([120, 60], { fromSide: 'bottom', toSide: 'bottom', label: 'Retry' });
  diagram.components.push({ ...diagram.components[0], id: 'other', pos: [400, 100] });
  diagram.connections.push({ from: 'other', to: 'other', fromSide: 'top', toSide: 'top' });
  const twoLoops = await validate(diagram);
  assert.equal(twoLoops.diagnostics.filter(({ code }) => code === 'layout/self-loop-ports').length, 2);
  assert.ok(twoLoops.diagnostics.every(({ evidence }) => !evidence.verifiedRepair && !evidence.verifiedRepairAt));
});
