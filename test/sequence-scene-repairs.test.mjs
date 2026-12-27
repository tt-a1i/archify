import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { withRendererContext } from '../archify/renderers/shared/renderer-context.mjs';
import { renderSequence } from '../archify/renderers/sequence/render-sequence.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { applyVerifiedRepair, diagramCheck } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';

test('renderSequence applies qualityProfile consistently to layout, validation, and SVG output', () => {
  const scanToPay = JSON.parse(fs.readFileSync(new URL('./fixtures/sequence-first-draft/scan-to-pay.sequence.json', import.meta.url), 'utf8'));
  const standardSvg = renderSequence(scanToPay, { qualityProfile: 'standard' });
  assert.match(standardSvg, /data-quality-profile="standard"/);

  const asStandard = { ...structuredClone(scanToPay), meta: { ...scanToPay.meta, quality_profile: 'standard' } };
  assert.throws(() => renderSequence(asStandard, { qualityProfile: 'showcase' }), error => {
    assert.ok(error.archifyDiagnostics.some(({ code }) => code === 'sequence/note-overlap'));
    return true;
  });
});

const borderRun = 'sequence/segment-message-border-run';

function phaseBoundary(from, to) {
  return {
    meta: { viewBox: [1080, 480] },
    participants: ['a', 'b', 'c', 'd'].map(id => ({ id, label: id, type: 'backend' })),
    messages: [
      { from: 'a', to: 'b', label: 'Request', y: 200 },
      { from: 'c', to: 'd', label: 'Fetch', y: 204 },
    ],
    segments: [{ label: 'Phase', from, to }],
  };
}

test('Sequence separates close independent rows before moving the border between them', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = phaseBoundary(150, 200);
  const receipt = await validate(diagram);
  const issue = failedDiagnostic(receipt, borderRun);
  assert.equal(issue.evidence.minimumClearancePx, 4);
  assert.deepEqual(issue.supportedFixes, []);
  assert.doesNotMatch(issue.message, /196|204|208/);
  assert.match(issue.message, /spacing/);

  const primary = receipt.diagnostics.find(d => d.evidence.verifiedRepair);
  assert.ok(primary, 'the two rows and their separating edge can be scheduled together');
  const repaired = applyVerifiedRepair(diagram, primary, 'sequence', 'optional-vertical-schedule', primary.evidence.verifiedRepair.changes);
  const [request, fetch] = repaired.messages;
  const [{ from, to }] = repaired.segments;
  assert.ok(from <= request.y && request.y + 4 <= to && to + 4 <= fetch.y);
  assert.equal((await validate(repaired)).ok, true);
});

test('Sequence border fixes keep arrows on their authored side, including arrows exactly on the edge', async t => {
  const validate = fastShowcase(t, 'sequence');
  for (const [edge, border, expected] of [
    ['to', 198, 196], ['to', 200, 204], ['to', 202, 204],
    ['from', 198, 196], ['from', 200, 196], ['from', 202, 204],
  ]) {
    const diagram = phaseBoundary(150, 260);
    diagram.segments[0][edge] = border;
    diagram.messages[1].y = 208;
    const members = () => diagram.messages.filter(({ y }) => diagram.segments[0].from <= y && y <= diagram.segments[0].to);
    const original = members();
    const issue = failedDiagnostic(await validate(diagram), borderRun);
    const side = expected > 200 ? 'above' : 'below';
    const move = `to ${expected} to leave the message ${side} it`;
    assert.deepEqual(issue.supportedFixes, [`set /segments/0/${edge} ${move}`]);
    assert.ok(issue.message.endsWith(`move the edge ${move}.`), issue.message);
    diagram.segments[0][edge] = expected;
    assert.deepEqual(members(), original);
    assert.equal((await validate(diagram)).ok, true);
  }
});

test('Sequence repairs shared and nested borders together without reversing their order', async t => {
  const validate = fastShowcase(t, 'sequence');
  const check = diagramCheck(t, 'sequence');
  for (const other of [
    { label: 'Next', from: 202, to: 300 },
    { label: 'Outer', from: 135, to: 203 },
    { participant: 'b', from: 170, to: 202 },
  ]) {
    const diagram = phaseBoundary(150, 202);
    diagram.messages[1].y = 250;
    if (other.participant) diagram.activations = [other];
    else diagram.segments.push(other);
    const receipt = await validate(diagram);
    const issue = failedDiagnostic(receipt, borderRun);
    assert.doesNotMatch(issue.message, /move the edge/);
    assert.match(issue.supportedFixes[0], /together/);
    assert.ok(receipt.diagnostics.every(d => !d.supportedFixes.some(fix => fix.startsWith('set /segments/0/to'))));
    const repaired = applyVerifiedRepair(diagram, issue, 'sequence', 'optional-vertical-schedule', issue.evidence.verifiedRepair?.changes);
    const [phase, neighbour] = repaired.segments;
    if (other.participant) {
      assert.equal(phase.to, 204);
      assert.equal(repaired.activations[0].to, phase.to);
    } else if (other.from === 202) assert.equal(phase.to, neighbour.from);
    else assert.ok(neighbour.from <= phase.from && phase.to <= neighbour.to);
    await check(repaired);
  }
});

test('Sequence border fixes distinguish rendered note text from reserved clearance', async t => {
  const validate = fastShowcase(t, 'sequence');
  const check = diagramCheck(t, 'sequence');
  const diagram = phaseBoundary(150, 197);
  Object.assign(diagram.messages[0], { y: 176, note: 'Received' });
  diagram.messages[1].y = 199;
  const issue = failedDiagnostic(await validate(diagram), borderRun);
  assert.deepEqual(issue.supportedFixes, []);
  assert.doesNotMatch(issue.message, /195/);
  assert.equal(issue.evidence.verifiedRepair, undefined);

  diagram.messages[1].y = 201;
  assert.equal(checkRenderOutputHtml(await check(diagram)).composition.sequenceNoteBorders, undefined);
  diagram.segments[0].to = 195;
  const [crossing] = checkRenderOutputHtml(await check(diagram)).composition.sequenceNoteBorders;
  assert.equal(crossing.code, 'sequence/note-segment-border');

  diagram.messages[1].y = 250;
  diagram.segments.push({ label: 'Later', from: 248, to: 300 });
  const later = failedDiagnostic(await validate(diagram), borderRun);
  assert.deepEqual(later.evidence.verifiedRepair?.changes, [{ op: 'replace', path: '/segments/1/from', value: 246 }]);
});

test('Sequence bottom edge fixes respect the timeline floor and preserve existing legend diagnostics', async t => {
  const validate = fastShowcase(t, 'sequence');
  // The arrow extends to y + 6, so a border at y + 4 cannot crowd the legend further.
  for (const [y, mode, offersFix, remainingIssue] of [
    [378, 'auto', true],
    [379, 'auto', true, 'legend/vertical-overflow'],
    [379, undefined, true, 'sequence/timeline-height'],
    [379, 'hidden', true],
    [432, 'hidden', false, 'sequence/timeline-height'],
  ]) {
    const diagram = phaseBoundary(150, y + 2);
    diagram.messages.pop();
    diagram.messages[0].y = y;
    if (mode) diagram.meta.legend = { mode };
    const issue = failedDiagnostic(await validate(diagram), borderRun);
    assert.equal(issue.supportedFixes.length, offersFix ? 1 : 0, `y=${y}, legend=${mode}`);
    diagram.segments[0].to = y + 4;
    const moved = await validate(diagram);
    if (remainingIssue) failedDiagnostic(moved, remainingIssue);
    else assert.equal(moved.ok, true);
  }
});

test('Sequence keeps a top edge fix when a later message already crowds the legend', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = phaseBoundary(198, 260);
  diagram.meta.legend = { mode: 'auto' };
  diagram.messages[1].y = 390;
  const issue = failedDiagnostic(await validate(diagram), borderRun);
  assert.deepEqual(issue.supportedFixes, ['set /segments/0/from to 196 to leave the message below it']);
  diagram.segments[0].from = 196;
  const moved = await validate(diagram);
  failedDiagnostic(moved, 'legend/vertical-overflow');
  assert.equal(moved.diagnostics.some(d => d.code === borderRun), false);
});

test('Sequence border moves are not rejected by an unrelated wide explicit legend', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = phaseBoundary(150, 202);
  diagram.messages.pop();
  diagram.meta.legend = { entries: { default: { label: '界'.repeat(80) } } };
  const issue = failedDiagnostic(await validate(diagram), borderRun);
  assert.deepEqual(issue.supportedFixes, ['set /segments/0/to to 204 to leave the message above it']);
  diagram.segments[0].to = 204;
  const moved = await validate(diagram);
  failedDiagnostic(moved, 'legend/label-too-wide');
  assert.equal(moved.diagnostics.some(d => d.code === borderRun), false);
});

test('Sequence border fixes tolerate unrelated, unchanged title overlaps', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = phaseBoundary(150, 198);
  diagram.segments.push({ label: 'A', from: 280, to: 350 }, { label: 'B', from: 285, to: 345 });
  const mixed = await validate(diagram);
  const overlap = failedDiagnostic(mixed, 'sequence/segment-title-overlap');
  assert.deepEqual(failedDiagnostic(mixed, borderRun).supportedFixes, ['set /segments/0/to to 196 to leave the message below it']);
  diagram.segments[0].to = 196;
  assert.deepEqual((await validate(diagram)).diagnostics, [overlap]);
});

test('Sequence withholds border moves that cut a note or displace segment titles', async t => {
  const validate = fastShowcase(t, 'sequence');
  const noted = phaseBoundary(150, 198);
  Object.assign(noted.messages[0], { y: 176, note: 'Received' }); // Ends at the original bottom edge.
  noted.messages[1].y = 200;
  const top = phaseBoundary(198, 300);
  top.messages.pop();
  top.segments.push({ label: 'Earlier', from: 180, to: 186 });
  const bottom = phaseBoundary(129, 198);
  bottom.messages[0].y = 160;
  bottom.messages[1].y = 200;
  bottom.segments[0].label = 'A'.repeat(24);
  bottom.segments.push({ label: 'Earlier', from: 146, to: 186 });
  for (const diagram of [noted, top, bottom]) {
    const issue = failedDiagnostic(await validate(diagram), borderRun);
    assert.deepEqual(issue.supportedFixes, []);
    assert.doesNotMatch(issue.message, /196|204/);
    if (diagram === noted) continue;
    diagram.segments[0][issue.evidence.edge] = 196;
    failedDiagnostic(await validate(diagram), 'sequence/segment-title-overlap');
  }
});

function crowdedQuery(replyY) {
  return {
    meta: { viewBox: [920, 480] },
    participants: [
      { id: 'client', label: 'Client', type: 'backend', sublabel: 'W'.repeat(60) },
      { id: 'api', label: 'API', type: 'backend' },
      { id: 'db', label: 'Store', type: 'database' },
    ],
    messages: [
      { from: 'api', to: 'db', label: 'Query', y: 200, note: 'Read the matching records. '.repeat(6) },
      { from: 'db', to: 'api', label: 'Rows', y: 232 },
      { from: 'api', to: 'client', label: 'Reply', y: replyY },
    ],
  };
}

test('Sequence offers one optional schedule when the fixed canvas also overflows', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = {
    meta: { viewBox: [1360, 1040] },
    participants: ['api', 'auth', 'cache', 'tasks', 'db'].map(id => ({ id, label: id, type: 'backend' })),
    segments: [{ label: 'Admission', from: 165, to: 241 }],
    messages: [
      { from: 'api', to: 'auth', y: 215, label: 'Renew', note: 'Verify caller and authorize the session' },
      { from: 'auth', to: 'cache', y: 300, label: 'Read', note: 'Use the latest session key for the current tenant' },
      { from: 'cache', to: 'auth', y: 330, label: 'Key', variant: 'return' },
    ],
  };
  const issue = failedDiagnostic(await validate(diagram), 'sequence/note-overlap');
  assert.match(issue.supportedFixes[0], /If the canvas and vertical positions are flexible/);
  const repaired = applyVerifiedRepair(diagram, issue, 'sequence', 'optional-auto-canvas-schedule', [
    { op: 'remove', path: '/meta/viewBox' },
    { op: 'replace', path: '/messages/2/y', value: 355 },
    // The first note gains a line on the narrower canvas and must stay inside Admission.
    { op: 'replace', path: '/segments/0/to', value: 248 },
  ]);
  assert.equal((await validate(repaired)).ok, true);
  await diagramCheck(t, 'sequence')(repaired);
});

test('Sequence note repairs keep the database result before the client reply', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = crowdedQuery(244);
  const code = 'sequence/note-overlap';
  const mixed = await validate(diagram);
  failedDiagnostic(mixed, 'sequence/participant-sublabel-overflow');
  const overlap = failedDiagnostic(mixed, code);
  const { blocker, requiredY } = overlap.evidence;
  assert.equal(blocker.path, '/messages/1/y');
  assert.ok(requiredY > diagram.messages[2].y);
  assert.deepEqual(overlap.supportedFixes, []);

  const later = structuredClone(diagram);
  later.messages[2].y = requiredY;
  assert.deepEqual(failedDiagnostic(await validate(later), code).supportedFixes, []);
  later.messages[2].y += 30;
  assert.deepEqual(failedDiagnostic(await validate(later), code).supportedFixes, [`set /messages/1/y to ${requiredY}`]);

  delete diagram.participants[0].sublabel;
  const inverted = structuredClone(diagram);
  inverted.messages[2].y = 220;
  assert.deepEqual(failedDiagnostic(await validate(inverted), code).supportedFixes, []);

  diagram.messages[2].y = 232;
  const equal = failedDiagnostic(await validate(diagram), code);
  const equalChanges = equal.evidence.verifiedRepair?.changes;
  const equalRepaired = applyVerifiedRepair(diagram, equal, 'sequence', 'optional-vertical-schedule', equalChanges);
  assert.equal(equalRepaired.messages[1].y, equalRepaired.messages[2].y);
  assert.equal((await validate(equalRepaired)).ok, true);

  // The smallest gap above 232 can round away when shifted past 256.
  for (const replyY of [244, 232.00000000000003]) {
    diagram.messages[2].y = replyY;
    const vertical = failedDiagnostic(await validate(diagram), code);
    const changes = vertical.evidence.verifiedRepair?.changes;
    const repaired = applyVerifiedRepair(diagram, vertical, 'sequence', 'optional-vertical-schedule', changes);
    const [, rows, reply] = repaired.messages;
    assert.ok(rows.y >= vertical.evidence.requiredY && rows.y < reply.y);
    assert.equal((await validate(repaired)).ok, true);
  }
});

test('Sequence mixed diagnostics only offer single moves that preserve the row and its regions', async t => {
  const validate = fastShowcase(t, 'sequence');
  const code = 'sequence/note-overlap';
  const activation = { participant: 'db', from: 190, to: 245 };
  const segment = { label: 'Read', from: 160, to: 266 };
  const safe = {
    ...crowdedQuery(296),
    activations: [{ ...activation, to: 280 }],
    segments: [{ ...segment, to: 280 }],
  };
  const allowed = failedDiagnostic(await validate(safe), code);
  assert.deepEqual(allowed.supportedFixes, [`set /messages/1/y to ${allowed.evidence.requiredY}`]);

  const noted = crowdedQuery(296);
  noted.messages[1].note = 'Matched';
  noted.segments = safe.segments;
  for (const [name, diagram] of [
    ['split a simultaneous row', crowdedQuery(232)],
    ['leave an activation', { ...crowdedQuery(296), activations: [activation] }],
    ['leave a segment', { ...crowdedQuery(296), segments: [{ ...segment, to: 250 }] }],
    ['land on the segment border', { ...crowdedQuery(296), segments: [segment] }],
    ['push a note through the segment border', noted],
  ]) {
    await t.test(name, async () => {
      const mixed = await validate(diagram);
      failedDiagnostic(mixed, 'sequence/participant-sublabel-overflow');
      const overlap = failedDiagnostic(mixed, code);
      assert.equal(overlap.evidence.blocker.path, '/messages/1/y');
      assert.deepEqual(overlap.supportedFixes, []);
    });
  }

  const combined = { ...crowdedQuery(232), activations: [activation], segments: [segment] };
  delete combined.participants[0].sublabel;
  const issue = failedDiagnostic(await validate(combined), code);
  const repaired = applyVerifiedRepair(combined, issue, 'sequence', 'optional-vertical-schedule', issue.evidence.verifiedRepair?.changes);
  const y = repaired.messages[1].y;
  assert.equal(y, repaired.messages[2].y);
  assert.ok(y >= issue.evidence.requiredY && y <= repaired.activations[0].to && y < repaired.segments[0].to);
  assert.equal((await validate(repaired)).ok, true);
});

test('Sequence note repairs let the next segment title move only if it lands clear', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = crowdedQuery(296);
  diagram.participants.reverse();
  diagram.segments = [{ label: 'Prepare the next phase', from: 278, to: 360 }];
  const code = 'sequence/note-overlap';
  const mixed = await validate(diagram);
  failedDiagnostic(mixed, 'sequence/participant-sublabel-overflow');
  const overlap = failedDiagnostic(mixed, code);
  const fix = ['set /messages/1/y to 266'];
  assert.deepEqual(overlap.supportedFixes, fix);

  // With only vertical errors, the solver should still leave the authored start at 278.
  const vertical = structuredClone(diagram);
  delete vertical.participants[2].sublabel;
  assert.deepEqual(failedDiagnostic(await validate(vertical), code).supportedFixes, fix);
  vertical.messages[1].y = overlap.evidence.requiredY;
  assert.equal((await validate(vertical)).ok, true);

  // Occupy the last free slot with an earlier arrow or another title.
  const arrow = structuredClone(diagram);
  arrow.messages.unshift({ from: 'api', to: 'db', label: 'Start', y: 170 });
  diagram.segments.unshift({ label: 'Start', from: 190, to: 196 });
  for (const [draft, index, conflict] of [
    [arrow, 2, 'sequence/segment-label-overlap'],
    [diagram, 1, 'sequence/segment-title-overlap'],
  ]) {
    const blocked = failedDiagnostic(await validate(draft), code);
    assert.equal(blocked.evidence.blocker.path, `/messages/${index}/y`);
    assert.deepEqual(blocked.supportedFixes, []);
    draft.messages[index].y = blocked.evidence.requiredY;
    failedDiagnostic(await validate(draft), conflict);
  }
});

test('Sequence note repairs preserve unrelated overlapping segment titles', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = crowdedQuery(296);
  diagram.segments = [
    { label: 'A', from: 340, to: 400 },
    { label: 'B', from: 345, to: 385 },
  ];
  // The last frame already crowds out the legend on the original 480px canvas.
  const short = await validate(diagram);
  failedDiagnostic(short, 'sequence/timeline-height');
  const fix = ['set /messages/1/y to 266'];
  assert.deepEqual(failedDiagnostic(short, 'sequence/note-overlap').supportedFixes, fix);

  diagram.meta.viewBox = [920, 520];
  const mixed = await validate(diagram);
  failedDiagnostic(mixed, 'sequence/participant-sublabel-overflow');
  failedDiagnostic(mixed, 'sequence/segment-title-overlap');
  const overlap = failedDiagnostic(mixed, 'sequence/note-overlap');
  assert.deepEqual(overlap.supportedFixes, fix);
  diagram.messages[1].y = overlap.evidence.requiredY;
  assert.deepEqual((await validate(diagram)).diagnostics, mixed.diagnostics.filter(issue => issue !== overlap));
});

test('Sequence note repairs ignore an unchanged later message beyond the canvas', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = crowdedQuery(450);
  diagram.messages[2].note = 'Sent';
  const mixed = await validate(diagram);
  failedDiagnostic(mixed, 'sequence/timeline-height');
  failedDiagnostic(mixed, 'sequence/note-canvas-limit');
  const overlap = failedDiagnostic(mixed, 'sequence/note-overlap');
  assert.deepEqual(overlap.supportedFixes, ['set /messages/1/y to 266']);
  diagram.messages[1].y = overlap.evidence.requiredY;
  assert.deepEqual((await validate(diagram)).diagnostics, mixed.diagnostics.filter(issue => issue !== overlap));
});

function collidingArrows() {
  const diagram = crowdedQuery(232);
  diagram.messages = [
    { from: 'client', to: 'api', label: 'Request', y: 200, note: 'Read the matching records. '.repeat(8) },
    { from: 'api', to: 'db', label: 'Query', y: 232 },
    { from: 'client', to: 'db', label: 'Retry', y: 232 },
  ];
  return diagram;
}

test('Sequence note repairs respect the moved row, note and legend limits', () => {
  // The CLI schema requires 480px, so exercise the compact canvas directly.
  const isOverflow = ({ code }) => code === 'sequence/timeline-height' || code === 'sequence/note-canvas-limit'
    || code === 'legend/vertical-overflow';
  const note = 'Read the matching records. '.repeat(6);
  for (const { height, qualityProfile = 'showcase', mode, retryNote, shift = 0, blockedBy, existingError } of [
    { height: 360, blockedBy: 'sequence/timeline-height' },
    { height: 379 }, // The measured legend fits 2px below the automatic height.
    { height: 360, qualityProfile: 'standard' },
    { height: 360, mode: 'auto', blockedBy: 'legend/vertical-overflow' },
    { height: 360, mode: 'all', blockedBy: 'legend/vertical-overflow' },
    { height: 360, qualityProfile: 'standard', mode: 'auto', blockedBy: 'legend/vertical-overflow' },
    { height: 379, mode: 'auto' },
    { height: 360, mode: 'hidden' },
    { height: 359, mode: 'hidden', blockedBy: 'sequence/timeline-height' },
    { height: 320, mode: 'hidden', shift: -40, existingError: 'layout/constraint' }, // Below the 327px minimum.
    { height: 366, mode: 'hidden', retryNote: note }, // Note ends exactly at y=321.
    { height: 365, mode: 'hidden', retryNote: note, blockedBy: 'sequence/note-canvas-limit' },
  ]) {
    const diagram = { ...collidingArrows(), diagram_type: 'sequence', meta: { viewBox: [920, height] } };
    if (mode) diagram.meta.legend = { mode };
    if (retryNote) diagram.messages[2].note = retryNote;
    for (const message of diagram.messages) message.y += shift;
    const render = () => renderSequence(diagram, { qualityProfile });
    const y = 277 + shift;
    // Only showcase diagnoses note overlap. Check the resulting row in both profiles.
    if (qualityProfile === 'showcase') {
      assert.throws(render, ({ archifyDiagnostics }) => {
        assert.ok(!archifyDiagnostics.some(isOverflow));
        const overlap = archifyDiagnostics.find(({ code }) => code === 'sequence/note-overlap');
        assert.equal(overlap.evidence.requiredY, y);
        assert.deepEqual(overlap.supportedFixes, blockedBy ? [] : [`set /messages/2/y to ${y}`], `height ${height}, legend ${mode}`);
        return true;
      });
    }
    // An unrelated validation error would prevent the explicit legend from rendering.
    delete diagram.participants[0].sublabel;
    diagram.messages[2].y = y;
    const expectedError = blockedBy ?? existingError;
    if (!expectedError) {
      assert.match(render(), /<svg\b/);
      continue;
    }
    assert.throws(render, ({ archifyDiagnostics }) => {
      assert.deepEqual(archifyDiagnostics.map(({ code }) => code), [expectedError]);
      if (!mode) assert.match(archifyDiagnostics[0].message, /at least 381/);
      return true;
    });
  }
});

test('Sequence note repairs reserve height even when an explicit legend is already too wide', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = {
    meta: { viewBox: [480, 480], legend: { entries: { default: { label: 'W'.repeat(77) } } } },
    participants: [
      { id: 'api', label: 'API', type: 'backend', sublabel: 'W'.repeat(60) },
      { id: 'db', label: 'Store', type: 'database' },
    ],
    messages: [
      { from: 'api', to: 'db', label: 'Query', y: 285, note: 'Read the matching records. '.repeat(4) },
      { from: 'db', to: 'api', label: 'Rows', y: 317 },
    ],
  };
  const mixed = await validate(diagram);
  const overflow = 'sequence/participant-sublabel-overflow';
  failedDiagnostic(mixed, overflow);
  const overlap = failedDiagnostic(mixed, 'sequence/note-overlap');
  assert.deepEqual(overlap.supportedFixes, ['set /messages/1/y to 351']);

  // Moving to 377 would fit the timeline but require 481px with the legend.
  const late = structuredClone(diagram);
  for (const message of late.messages) message.y += 26;
  const blocked = failedDiagnostic(await validate(late), 'sequence/note-overlap');
  assert.equal(blocked.evidence.requiredY, 377);
  assert.deepEqual(blocked.supportedFixes, []);

  diagram.messages[1].y = overlap.evidence.requiredY;
  assert.deepEqual((await validate(diagram)).diagnostics.map(({ code }) => code), [overflow]);
  delete diagram.participants[0].sublabel;
  failedDiagnostic(await validate(diagram), 'legend/label-too-wide');
});

test('Sequence note repairs leave room for the legend below the moved note', async t => {
  // At exactly the required height the arrow fits, but its own note would not.
  const validate = fastShowcase(t, 'sequence');
  const exact = collidingArrows();
  for (const message of exact.messages) message.y += 99;
  const fit = failedDiagnostic(await validate(exact), 'sequence/note-overlap');
  assert.deepEqual(fit.supportedFixes, ['set /messages/2/y to 376']);
  exact.messages[2].note = 'Try again';
  assert.deepEqual(failedDiagnostic(await validate(exact), 'sequence/note-overlap').supportedFixes, []);
  exact.meta.legend = { mode: 'hidden' };
  assert.deepEqual(failedDiagnostic(await validate(exact), 'sequence/note-overlap').supportedFixes, fit.supportedFixes);
});

test('Sequence note repairs separate colliding simultaneous arrows in declaration order', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = collidingArrows();
  const mixed = await validate(diagram);
  const overflow = 'sequence/participant-sublabel-overflow';
  failedDiagnostic(mixed, overflow);
  failedDiagnostic(mixed, 'sequence/message-spacing');
  const overlap = failedDiagnostic(mixed, 'sequence/note-overlap');
  assert.deepEqual(overlap.supportedFixes, ['set /messages/2/y to 277']);
  diagram.messages[2].y = overlap.evidence.requiredY;
  assert.deepEqual((await validate(diagram)).diagnostics.map(({ code }) => code), [overflow]);

  diagram.messages[2].y = 232;
  [diagram.messages[1], diagram.messages[2]] = [diagram.messages[2], diagram.messages[1]];
  const reversed = failedDiagnostic(await validate(diagram), 'sequence/note-overlap');
  assert.equal(reversed.evidence.blocker.path, '/messages/1/y');
  assert.deepEqual(reversed.supportedFixes, []);
});

test('Sequence verifies canvas growth for both column fits and preserves the lifelines and legend', async t => {
  const validate = fastShowcase(t, 'sequence');
  const check = diagramCheck(t, 'sequence');
  const code = 'sequence/participant-canvas-width';
  for (const columnFit of ['spread', 'fixed']) {
    const diagram = {
      schema_version: 1, diagram_type: 'sequence',
      meta: { title: 'Participant capacity', viewBox: [640, 480], column_fit: columnFit, quality_profile: 'showcase' },
      participants: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, label: `P${i}`, type: 'backend' })),
      messages: [{ from: 'p0', to: 'p1', label: 'Send', y: 180 }],
    };
    const issue = failedDiagnostic(await validate(diagram), code);
    assert.deepEqual(issue.subject, { diagramType: 'sequence', path: '/meta/viewBox' });
    const width = issue.evidence.requiredViewBoxWidthPx;
    assert.ok(Number.isInteger(width) && width > 640);
    assert.deepEqual([issue.evidence.viewBoxWidth, issue.evidence.columnFit], [640, columnFit]);
    const changes = [{ op: 'replace', path: '/meta/viewBox', value: [width, 480] }];
    const resized = applyVerifiedRepair(diagram, issue, 'sequence', 'optional-viewbox-width', changes);
    assert.equal((await validate(resized)).ok, true);
    const html = await check(resized, { legend: true });
    assert.ok(resized.participants.every(({ id }) => html.includes(`data-node-id="${id}"`)));
    assert.match(html, new RegExp(`<svg viewBox="0 0 ${width} 480" data-sequence-column-fit="${columnFit}"`));
    assert.match(renderSequence(resized, { discoverFixes: false, qualityProfile: 'standard' }), /data-quality-profile="standard"/);

    assert.throws(() => renderSequence(diagram, { discoverFixes: false }), error => {
      assert.equal(error.archifyDiagnostics[0].code, code);
      assert.equal(error.archifyDiagnostics[0].evidence.verifiedRepair, undefined);
      return true;
    });

    const self = structuredClone(diagram);
    self.messages[0].to = self.messages[0].from;
    const selfWidth = failedDiagnostic(await validate(self), code);
    const resizedSelf = applyVerifiedRepair(self, selfWidth, 'sequence', 'optional-viewbox-width', changes);
    assert.equal((await validate(resizedSelf)).ok, true);
    assert.deepEqual(resizedSelf.messages, self.messages);

    const tall = { ...diagram, meta: { ...diagram.meta, viewBox: [640, 700] } };
    const tooTall = await validate(tall);
    assert.deepEqual(tooTall.diagnostics.map(({ code }) => code), [code]);
    const widened = applyVerifiedRepair(tall, tooTall.diagnostics[0], 'sequence', 'optional-viewbox-width', [
      { op: 'replace', path: '/meta/viewBox', value: [1085, 700] },
    ]);
    assert.equal((await validate(widened)).ok, true);
    tall.meta.viewBox[0] = width;
    const resizedTall = await validate(tall);
    assert.ok(resizedTall.composition.issues.some(({ code }) => code === 'composition/viewport-height'));
  }
});

test('Sequence verifies one fixed canvas edit for participant width and right-edge label overflow', async t => {
  const validate = fastShowcase(t, 'sequence');
  for (const [height, labelText] of [
    [480, 'Send'],
    [480, 'Synchronize warehouse inventory across all regions'],
    [560, 'Send'],
  ]) {
    const diagram = {
      meta: { viewBox: [640, height], column_fit: 'fixed' },
      participants: Array.from({ length: 7 }, (_, index) => ({ id: `p${index}`, label: `P${index}`, type: 'backend' })),
      messages: [{ from: 'p5', to: 'p6', label: labelText, y: 180 }],
    };
    const failure = await validate(diagram);
    const width = failedDiagnostic(failure, 'sequence/participant-canvas-width');
    const label = failedDiagnostic(failure, 'composition/label-canvas-containment');
    assert.deepEqual(Object.keys(label.evidence.overflowPx), ['right']);
    assert.ok(label.evidence.overflowPx.right > 0);
    const changes = width.evidence.verifiedRepair?.changes;
    assert.equal(changes?.length, 1);
    const [repairedWidth, repairedHeight] = changes[0].value ?? [];
    assert.ok(Number.isInteger(repairedWidth) && repairedWidth > 640);
    assert.equal(repairedHeight, height);
    const resized = applyVerifiedRepair(diagram, width, 'sequence', 'optional-viewbox-width', changes);
    assert.equal((await validate(resized)).ok, true);
    assert.deepEqual(resized.messages, diagram.messages);
    assert.deepEqual(resized.participants, diagram.participants);
    if (height === 560) {
      const narrower = await validate({ ...diagram, meta: { ...diagram.meta, viewBox: [width.evidence.requiredViewBoxWidthPx, height] } });
      assert.ok(narrower.composition.issues.some(({ code }) => code === 'composition/viewport-height'));
      assert.ok(repairedWidth > width.evidence.requiredViewBoxWidthPx);
    } else if (labelText !== 'Send') {
      const narrower = await validate({ ...diagram, meta: { ...diagram.meta, viewBox: [width.evidence.requiredViewBoxWidthPx, height] } });
      failedDiagnostic(narrower, 'composition/label-canvas-containment');
      assert.ok(repairedWidth > width.evidence.requiredViewBoxWidthPx);
    } else {
      const spread = await validate({ ...diagram, meta: { ...diagram.meta, column_fit: 'spread' } });
      failedDiagnostic(spread, 'composition/label-canvas-containment');
      assert.equal(failedDiagnostic(spread, 'sequence/participant-canvas-width').evidence.verifiedRepair, undefined);
    }
  }
});

test('Sequence: clipped activations share verified growth that preserves their timing', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = {
    meta: { viewBox: [1080, 480], legend: { mode: 'hidden' } },
    participants: [{ id: 'api', label: 'API', type: 'backend' }, { id: 'db', label: 'Store', type: 'database' }],
    messages: [{ from: 'api', to: 'db', label: 'Query', y: 178 }],
    activations: [{ participant: 'db', from: 178, to: 512 }],
  };
  const code = 'sequence/timeline-height';
  const issue = failedDiagnostic(await validate(diagram), code);
  failedDiagnostic(await validate(diagram, 'standard'), code);
  assert.deepEqual(issue.subject, { diagramType: 'sequence', path: '/activations/0/to' });
  assert.equal(issue.evidence.to, 512);
  assert.equal(issue.evidence.lifelineBottom, 415);
  const changes = [{ op: 'replace', path: '/meta/viewBox', value: [1080, 577] }];
  const resized = applyVerifiedRepair(diagram, issue, 'sequence', 'optional-viewbox-height', changes);
  assert.deepEqual(resized.activations, diagram.activations);
  assert.equal((await validate(resized)).ok, true);

  // Even when the bar is inside the SVG, the timeline ends above the footer.
  diagram.activations.push({ participant: 'api', from: 200, to: 450 });
  const receipt = await validate(diagram);
  const primary = failedDiagnostic(receipt, code);
  const sibling = receipt.diagnostics.find(({ subject }) => subject.path === '/activations/1/to');
  assert.equal(sibling?.code, code);
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
  assert.equal(sibling.evidence.verifiedRepair, undefined);
  assert.equal((await validate(applyVerifiedRepair(diagram, primary, 'sequence', 'optional-viewbox-height', changes))).ok, true);

  diagram.activations = [{ participant: 'db', from: 530, to: 512 }];
  const invalid = await validate(diagram);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.diagnostics.some(({ message }) => message.includes('invalid time range')));
  assert.ok(invalid.diagnostics.every(diagnostic => diagnostic.code !== code && !diagnostic.evidence.verifiedRepair));

  diagram.activations = [{ participant: 'db', from: -20, to: 512 }];
  const clippedTop = await validate(diagram);
  const startIssue = failedDiagnostic(clippedTop, 'sequence/activation-start');
  assert.equal(startIssue.subject.path, '/activations/0/from');
  assert.ok(clippedTop.diagnostics.every(diagnostic => !diagnostic.evidence.verifiedRepair));
});

test('automatic reflow keeps tied messages inside their activation and a wrapped change marker on its first line', () => {
  const label = 'GenerateReportAndLoadCacheForCurrentSession';
  const diagram = {
    schema_version: 1, diagram_type: 'sequence', meta: { title: 'Schedule', quality_profile: 'showcase' },
    participants: ['client', 'api'].map(id => ({ id, label: id, type: 'backend' })),
    messages: [
      { from: 'client', to: 'api', label, y: 160, change: 'modified' },
      { from: 'api', to: 'client', label: 'Response', y: 160 },
      { from: 'client', to: 'api', label: 'Refresh', y: 240 },
    ],
    segments: [{ from: 140, to: 300, label: 'Save' }],
    activations: [{ from: 160, to: 240, participant: 'api' }],
  };
  const render = doc => withRendererContext({ env: { ARCHIFY_AUTOMATIC_REFLOW: '1' } },
    () => renderSequence(doc, { discoverFixes: false }));
  const svg = render(diagram);
  assert.equal(checkRenderOutputHtml(svg).ok, true);
  const times = [...svg.matchAll(/data-composition-points="[^,]+,([\d.]+);/g)].map(m => Number(m[1]));
  assert.equal(times.length, 3);
  assert.ok(times[0] < times[1] && times[1] < times[2]);
  const bar = svg.match(/<rect x="[^"]+" y="([^"]+)" width="10" height="([^"]+)"/);
  assert.deepEqual([Number(bar[1]), Number(bar[2])], [times[0], times[2] - times[0]]);
  const changed = svg.match(/<text [^>]*>(<tspan x="[^"]+" dy="0"><tspan class="t-change-badge-modified".*?)<\/text>/);
  assert.ok(changed);
  assert.equal(changed[1].replace(/<[^>]+>/g, ''), '~ ' + label);
  assert.deepEqual(diagram.messages.map(m => m.y), [160, 160, 240]);
  assert.throws(() => render({ ...diagram, meta: { ...diagram.meta, viewBox: [920, 640] } }),
    error => error.archifyDiagnostics.some(d => d.code === 'sequence/message-spacing'));
});
