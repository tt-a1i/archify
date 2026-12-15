import test from 'node:test';
import assert from 'node:assert/strict';
import { textBudgets, textRepairs } from '../archify/renderers/shared/text-budgets.mjs';

test('automatic copy diagnostics use the failing element, role and exact display budget', () => {
  const diagram = { diagram_type: 'sequence', participants: [
    { id: 'left', sublabel: '录'.repeat(24) }, { id: 'right', sublabel: '录'.repeat(25) },
  ] };
  const issue = { code: 'sequence/participant-sublabel-overflow', subject: { path: '/participants/0/sublabel' } };
  assert.deepEqual(textRepairs(diagram, [issue]), []);
  issue.subject.path = '/participants/1/sublabel';
  const [repair] = textRepairs(diagram, [issue]);
  assert.equal(repair.code, 'text/over-budget');
  assert.equal(repair.subject.id, 'right');
  assert.equal(repair.evidence.units, 50);
  assert.equal(repair.evidence.maxUnits, textBudgets('sequence').sublabel);
  assert.match(repair.message, /right.*50.*48.*text only/);
  assert.deepEqual(textRepairs(diagram, [{ code: 'composition/proper-crossing' }]), []);
});

test('a wide lifecycle with short text remains an engine issue', () => {
  const d = { diagram_type: 'lifecycle', transitions: [{ from: 'a', to: 'b', label: 'x'.repeat(36) }] };
  const failures = [{ code: 'lifecycle/too-wide' }];
  assert.deepEqual(textRepairs(d, failures), []);
  d.transitions[0].label += 'x';
  assert.equal(textRepairs(d, failures)[0].evidence.maxUnits, 36);
});

test('a viewer collision attributes excess copy to the corresponding owner and role', () => {
  const d = { diagram_type: 'tree', nodes: [{ id: 'a', label: 'x'.repeat(45) }, { id: 'b', label: 'b' }] };
  const issue = { code: 'viewer/primary-label-collision', evidence: { role: 'node-title', owner: 'b' } };
  assert.deepEqual(textRepairs(d, [issue]), []);
  issue.evidence.owner = 'a';
  assert.equal(textRepairs(d, [issue])[0].subject.path, '/nodes/0/label');
});
