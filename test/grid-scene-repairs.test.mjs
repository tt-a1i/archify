import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyVerifiedRepair, diagramCheck } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';

for (const [type, collection] of [['class', 'types'], ['erd', 'entities']]) {
  test(`${type} keeps a crossed grid fixed and offers a verified alternative only for free ports`, async t => {
    const validate = fastShowcase(t, type);
    const ids = ['items', 'orders', 'contacts', 'addresses', 'accounts', 'shipments'];
    const diagram = {
      [collection]: ids.map((id, i) => ({
        id, label: id, row: Math.floor(i / 3), col: i % 3,
        ...(type === 'class' ? { kind: 'class' } : { attributes: [{ name: 'id', type: 'int', key: 'pk' }] }),
      })),
      // The contacts-to-addresses diagonal blocks the free outer route
      // that lets the five other links coexist on the original grid.
      relationships: [[0, 1], [1, 4], [5, 1], [2, 4], [3, 4], [2, 3]].map(([from, to], index) => ({
        id: 'r' + index, from: ids[from], to: ids[to],
        ...(type === 'class' ? { kind: 'dependency' } : { fromCardinality: 'many', toCardinality: 'one', identifying: false }),
      })),
    };

    const issue = failedDiagnostic(await validate(diagram), 'composition/proper-crossing');
    assert.match(issue.supportedFixes[0], /If every grid cell is flexible/);
    const repaired = applyVerifiedRepair(diagram, issue, type, 'optional-grid-placement',
      ids.flatMap((_, index) => ['row', 'col'].map(field => ({ op: 'remove', path: `/${collection}/${index}/${field}` }))));
    await diagramCheck(t, type)(repaired);

    diagram.relationships[0].fromSide = 'right';
    const pinned = failedDiagnostic(await validate(diagram), 'composition/proper-crossing');
    assert.equal(pinned.evidence.verifiedRepair, undefined);
  });
}
