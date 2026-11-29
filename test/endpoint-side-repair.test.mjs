import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failedDiagnostic, showcase } from './helpers/showcase-validation.mjs';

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
  test(`${type} verifies joint side removal with authored-order receipts`, t => {
    const validate = showcase(t, type);
    const diagram = pairedRows(type, 4);
    // Put the target pin first in the authored object. The direction check
    // normally reports the source first.
    const { fromSide, ...edge } = diagram[collection][0];
    diagram[collection][0] = { ...edge, toSide: 'right', fromSide };
    const paths = [`/${collection}/0/toSide`, ...Array.from({ length: 4 }, (_, index) => `/${collection}/${index}/fromSide`)];
    const repair = verifyBundle(validate(diagram), paths);
    assert.equal(repair.scope, `complete-${type}-compile`);
    assert.ok(repair.changes.every(({ op }) => op === 'remove'));
    assert.equal(validate(applySides(diagram, repair)).ok, true);
    assert.equal(diagram[collection][0].fromSide, 'left');
  });

  test(`${type} preserves label geometry and declines more than four side repairs`, t => {
    const validate = showcase(t, type);
    const oversized = validate(pairedRows(type, 5));
    assert.equal(oversized.diagnostics.filter(({ code }) => code === direction).length, 5);
    assert.ok(oversized.diagnostics.every(({ evidence }) => evidence.verifiedRepair === undefined));

    const diagram = pairedRows(type);
    diagram[collection][0].labelAt = attached;
    const repair = verifyBundle(validate(diagram), [`/${collection}/0/fromSide`]);
    const candidate = applySides(diagram, repair);
    assert.deepEqual(candidate[collection][0].labelAt, attached);
    assert.equal(validate(candidate).ok, true);

    diagram[collection][0].labelAt = [30, 30];
    const detached = failedDiagnostic(validate(diagram), direction);
    assert.equal(detached.evidence.verifiedRepair, undefined);

    diagram[collection][0] = { ...diagram[collection][0], label: 'x', toSide: 'right', labelAt: mask };
    delete diagram[collection][0].fromSide;
    const masked = failedDiagnostic(validate(diagram), direction);
    assert.equal(masked.evidence.verifiedRepair, undefined);
    delete diagram[collection][0].toSide;
    assert.equal(validate(diagram).ok, true, 'the compiler alone would accept the arrowhead mask');
  });
}

test('Dataflow replaces contradictory bottom-channel pins when removing them leaves tangent endpoints', t => {
  const validate = showcase(t, 'dataflow');
  const diagram = pairedRows('dataflow');
  Object.assign(diagram.flows[0], { route: 'bottom-channel', fromSide: 'right', toSide: 'left' });
  const paths = ['/flows/0/fromSide', '/flows/0/toSide'];
  const repair = verifyBundle(validate(diagram), paths);
  assert.deepEqual(repair.changes, paths.map(path => ({ op: 'replace', path, value: 'bottom' })));
  assert.equal(validate(applySides(diagram, repair)).ok, true);
  const removed = applySides(diagram, { changes: paths.map(path => ({ op: 'remove', path })) });
  assert.equal(validate(removed).ok, true, 'the named route alone does not enforce the resolved directions');
});
