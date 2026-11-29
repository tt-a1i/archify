import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyVerifiedRepair } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, showcase } from './helpers/showcase-validation.mjs';

test('Sequence: clipped activations share verified growth that preserves their timing', t => {
  const validate = showcase(t, 'sequence');
  const diagram = {
    meta: { viewBox: [1080, 480], legend: { mode: 'hidden' } },
    participants: [{ id: 'api', label: 'API', type: 'backend' }, { id: 'db', label: 'Store', type: 'database' }],
    messages: [{ from: 'api', to: 'db', label: 'Query', y: 178 }],
    activations: [{ participant: 'db', from: 178, to: 512 }],
  };
  const code = 'sequence/timeline-height';
  const issue = failedDiagnostic(validate(diagram), code);
  failedDiagnostic(validate(diagram, 'standard'), code);
  assert.deepEqual(issue.subject, { diagramType: 'sequence', path: '/activations/0/to' });
  assert.equal(issue.evidence.to, 512);
  assert.equal(issue.evidence.lifelineBottom, 415);
  const changes = [{ op: 'replace', path: '/meta/viewBox', value: [1080, 577] }];
  const resized = applyVerifiedRepair(diagram, issue, 'sequence', 'optional-viewbox-height', changes);
  assert.deepEqual(resized.activations, diagram.activations);
  assert.equal(validate(resized).ok, true);

  // Even when the bar is inside the SVG, the timeline ends above the footer.
  diagram.activations.push({ participant: 'api', from: 200, to: 450 });
  const receipt = validate(diagram);
  const primary = failedDiagnostic(receipt, code);
  const sibling = receipt.diagnostics.find(({ subject }) => subject.path === '/activations/1/to');
  assert.equal(sibling?.code, code);
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
  assert.equal(sibling.evidence.verifiedRepair, undefined);
  assert.equal(validate(applyVerifiedRepair(diagram, primary, 'sequence', 'optional-viewbox-height', changes)).ok, true);

  diagram.activations = [{ participant: 'db', from: 530, to: 512 }];
  const invalid = validate(diagram);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.diagnostics.some(({ message }) => message.includes('invalid time range')));
  assert.ok(invalid.diagnostics.every(diagnostic => diagnostic.code !== code && !diagnostic.evidence.verifiedRepair));

  diagram.activations = [{ participant: 'db', from: -20, to: 512 }];
  const clippedTop = validate(diagram);
  const startIssue = failedDiagnostic(clippedTop, 'sequence/activation-start');
  assert.equal(startIssue.subject.path, '/activations/0/from');
  assert.ok(clippedTop.diagnostics.every(diagnostic => !diagnostic.evidence.verifiedRepair));
});
