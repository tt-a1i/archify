import test from 'node:test';
import assert from 'node:assert/strict';
import { addAuthorRepairs } from '../archify/bin/author-repairs.mjs';
import { callOutBlockedFlow } from '../archify/renderers/dataflow/label-capacity.mjs';
import { fitDiagrams, calibratedDiagram, tailDiagram } from './helpers/calibrated-diagrams.mjs';
import { textUnits } from '../archify/renderers/shared/utils.mjs';

test('source caption advice preserves the schema rejection and evidence identity', () => {
  const source = { path: 'src/job.ts', line: 41, label: '依据'.repeat(25) };
  const bytes = JSON.stringify({ diagram_type: 'workflow', nodes: [{ id: 'job', sources: [source] }] });
  const entry = { code: 'schema/maxLength', subject: { path: '/nodes/0/sources/0/label' }, evidence: { limit: 48 } };
  const receipt = { type: 'workflow', layoutMode: 'automatic', diagnostics: [entry] };
  addAuthorRepairs(receipt, bytes);
  assert.equal(entry.code, 'schema/maxLength');
  assert.match(entry.supportedFixes[0], /\/nodes\/0\/sources\/0\/label.*48 characters.*preserve.*revision/);
  assert.deepEqual(JSON.parse(bytes).nodes[0].sources[0], source);
  assert.ok(!receipt.ok);
});

test('positioned workflow guidance names the conflicting pins, column range and minimum card width', () => {
  const bytes = JSON.stringify({ diagram_type: 'workflow', edges: [{ id: 'ship', route: 'straight', fromSide: 'right' }] });
  const diagnostics = [
    { code: 'workflow/route-preset-conflict', subject: { edge: 'ship', path: '/edges/0/route' } },
    { code: 'workflow/explicit-pin-conflict', subject: { edge: 'ship' }, evidence: { conflictingPins: [{ path: '/edges/1/via' }] } },
    { code: 'schema/maximum', subject: { path: '/nodes/7/col' }, evidence: { limit: 5 } },
    { code: 'workflow/node-label-overflow', subject: { path: '/nodes/2/label' }, evidence: { requiredWidthPx: 123 } },
  ];
  const receipt = { type: 'workflow', diagnostics };
  addAuthorRepairs(receipt, bytes);
  assert.match(diagnostics[0].supportedFixes[0], /\/edges\/0\/route.*auto.*\/edges\/0\/fromSide/);
  assert.match(diagnostics[1].supportedFixes[0], /\/edges\/1\/via/);
  assert.match(diagnostics[2].supportedFixes[0], /\/nodes\/7\/col.*0–5/);
  assert.match(diagnostics[3].supportedFixes[0], /\/nodes\/2\/width.*123.*124/);
  for (const d of diagnostics) delete d.supportedFixes;
  addAuthorRepairs({ ...receipt, layoutMode: 'automatic' }, bytes);
  assert.ok(diagnostics.every(d => !d.supportedFixes));
});

test('explicit crossings point to both endpoints without replacing a verified repair', () => {
  const bytes = JSON.stringify({ diagram_type: 'erd', entities: ['a', 'b', 'c', 'd'].map((id, i) => ({ id, row: i, col: 0 })) });
  const entry = { code: 'composition/proper-crossing', subject: { from: 'a', to: 'b' },
    evidence: { otherRelationship: { from: 'c', to: 'd' } } };
  const verified = { ...entry, evidence: { verifiedRepair: { changes: [] } }, supportedFixes: ['Apply together'] };
  addAuthorRepairs({ type: 'erd', diagnostics: [entry, verified] }, bytes);
  assert.match(entry.supportedFixes[0], /\/entities\/0\/row.*\/entities\/3\/col/);
  assert.deepEqual(verified.supportedFixes, ['Apply together']);
});

test('a dataflow callout preserves the full classification and respects an explicit anchor', () => {
  const relation = { label: 'Sync', classification: 'ArchiveNotificationDelivered' };
  const label = { relation, x: 40, y: 10, width: 140, height: 27 };
  const route = { relation, points: [[100, 50], [100, 240]] };
  const place = () => callOutBlockedFlow([label], [route], [{ x: 50, y: 0, width: 100, height: 50 }], [360, 300], 280);
  const result = place();
  assert.equal(result.detail.join(''), relation.classification);
  assert.equal(result.lines.join(''), relation.label);
  assert.equal(result.leader[0], 100);
  assert.equal(result.leader[1], result.leader[3]);
  relation.labelAt = [110, 21];
  assert.equal(place(), undefined);
});

test('seeded tail doubles the empirical limit without perturbing topology or optional fields', () => {
  const model = fitDiagrams([{ diagram_type: 'sequence', participants: [
    { id: 'client', label: 'Client' }, { id: 'api', label: 'Server' }],
    messages: [{ from: 'client', to: 'api', label: 'Request' }] }]);
  let peak = 0;
  for (let seed = 0; seed < 200; seed++) {
    const regular = calibratedDiagram(model, 'sequence', seed);
    const heavy = tailDiagram(model, 'sequence', seed);
    assert.deepEqual(heavy, tailDiagram(model, 'sequence', seed));
    const { from, to, label, note } = heavy.messages[0];
    assert.deepEqual([from, to], [regular.messages[0].from, regular.messages[0].to]);
    assert.equal(note, undefined);
    peak = Math.max(peak, textUnits(label));
  }
  assert.equal(peak, 14);
});
