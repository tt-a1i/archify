import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyExactFix, applyVerifiedRepair, diagramCheck } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';

function classType(id, pos, extra = {}) {
  return { id, label: id, kind: 'class', ...(pos && { pos }), ...extra };
}

function labelOnType() {
  return {
    meta: { viewBox: [800, 500], legend: { mode: 'hidden' } },
    types: [
      classType('a', [40, 110], { width: 120 }),
      classType('b', [300, 110], { width: 120 }),
      classType('c', [40, 300], { width: 120 }),
    ],
    relationships: [
      { from: 'a', to: 'b', kind: 'association', label: 'owns', labelAt: [100, 130] },
      { from: 'a', to: 'c', kind: 'association' },
    ],
  };
}

test('Class: label repairs avoid the competing route in both profiles', async t => {
  const validate = fastShowcase(t, 'class');
  const diagram = labelOnType();
  const blocked = structuredClone(diagram);
  blocked.relationships[0].labelAt = [100, 158];
  assert.equal(failedDiagnostic(await validate(blocked), 'composition/label-route-clearance').evidence.clearancePx, 0);

  for (const profile of ['showcase', 'standard']) {
    const issue = failedDiagnostic(await validate(diagram, profile), 'layout/constraint');
    assert.doesNotMatch(issue.message, /set labelAt \[100, 158\]/);
    assert.match(issue.message, /set labelAt \[100, 102\]/);
    assert.deepEqual(issue.supportedFixes, ['set /relationships/0/labelAt to [100, 102]']);
    const repaired = applyExactFix(diagram, issue.supportedFixes[0]);
    assert.equal((await validate(repaired, profile)).ok, true);
  }

  // Standard still allows a different pinned label 3px from the horizontal route.
  Object.assign(diagram.relationships[1], { label: 'uses', labelAt: [220, 120] });
  const issue = failedDiagnostic(await validate(diagram, 'standard'), 'layout/constraint');
  assert.match(issue.message, /set labelAt \[100, 102\]/);
  assert.doesNotMatch(issue.message, /set labelAt \[100, 158\]/);
});

test('Class: rounded absolute and relative label repairs must each clear the route by 4px', async t => {
  const validate = fastShowcase(t, 'class');
  // Only the lower slot fits. The 30px mask lands 4px or 3.75px from the vertical
  // route depending on whether we round the anchor or retain the offset.
  for (const [left, right, hint, fix] of [
    [40, 299.5, 'set labelAt [119, 60]', 'set /relationships/0/labelAt to [119, 60]'],
    [40.25, 300.25, 'set labelDy 37', 'set /relationships/0/labelDy to 37'],
  ]) {
    const diagram = labelOnType();
    diagram.types[0].pos = [left, 12];
    diagram.types[1].pos = [right, 12];
    diagram.types[2].pos[0] = left;
    delete diagram.relationships[0].labelAt;
    Object.assign(diagram.relationships[0], { label: 'tag', labelDx: -111, labelDy: 9, labelSegment: 0 });
    const issue = failedDiagnostic(await validate(diagram, 'standard'), 'layout/constraint');
    assert.ok(issue.message.includes(hint), issue.message);
    assert.doesNotMatch(issue.message, hint.includes('labelAt') ? /set labelDy/ : /set labelAt \[/);
    assert.deepEqual(issue.supportedFixes, [fix]);
    assert.equal((await validate(applyExactFix(diagram, fix))).ok, true);
  }
});

test('Class: a label clamped to the canvas offers both offsets as one edit', async t => {
  const validate = fastShowcase(t, 'class');
  const diagram = labelOnType();
  diagram.types[0].pos = [2, 12];
  diagram.types[1].pos = [300, 12];
  diagram.types[2].pos[0] = 2;
  delete diagram.relationships[0].labelAt;
  Object.assign(diagram.relationships[0], { label: 'tag', labelDx: -207, labelDy: 9 });
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.match(issue.message, /set labelDx -196 with labelDy 37/);
  const offsets = issue.supportedFixes.filter(fix => fix.includes('labelD'));
  assert.deepEqual(offsets, ['set /relationships/0/labelDx to -196 and set /relationships/0/labelDy to 37']);
  assert.equal((await validate(applyExactFix(diagram, offsets[0]))).ok, true);
});

test('Class: label conflicts and exhausted repair budgets leave only qualitative advice', async t => {
  const validate = fastShowcase(t, 'class');
  const diagram = labelOnType();
  async function assertOnlyAdvice(count) {
    const issues = (await validate(diagram)).diagnostics.filter(issue => issue.message.includes('overlaps type'));
    assert.equal(issues.length, count);
    for (const issue of issues) {
      assert.match(issue.message, /adjust labelDx/);
      assert.match(issue.message, /label rect: \[/);
      assert.ok(issue.message.includes(`type "${issue.evidence.typeId}" rect: [`), issue.message);
      assert.match(issue.message, /move the label to an open area with labelAt and revalidate/);
      assert.doesNotMatch(issue.message, /set labelAt \[|set labelD[xy]|no placement directly above or below/);
      assert.deepEqual(issue.supportedFixes, []);
    }
  }

  Object.assign(diagram.relationships[1], { label: 'uses', labelAt: [100, 102] });
  await assertOnlyAdvice(1);

  // Each overlap prevents verifying the other's open slot, even with probes left.
  diagram.relationships[1].labelAt = [100, 320];
  await assertOnlyAdvice(2);
  const firstFixed = structuredClone(diagram);
  firstFixed.relationships[0].labelAt = [100, 102];
  const second = failedDiagnostic(await validate(firstFixed), 'layout/constraint');
  assert.match(second.supportedFixes[0], /^set \/relationships\/1\/labelAt to /);
  assert.equal((await validate(applyExactFix(firstFixed, second.supportedFixes[0]))).ok, true);

  // The marker above c rules out one slot, leaving five candidates for four probes.
  diagram.types.push(classType('d', [300, 300], { width: 120 }));
  diagram.relationships.push({ from: 'b', to: 'd', kind: 'association', label: 'reads', labelAt: [360, 130] });
  await assertOnlyAdvice(3);

  // No probes remain for d. Its incoming marker blocks the upper slot.
  diagram.relationships.push({ from: 'c', to: 'd', kind: 'association', label: 'writes', labelAt: [360, 320] });
  await assertOnlyAdvice(4);
  diagram.types.push(classType('below', [300, 347], { width: 120 }));
  await assertOnlyAdvice(4);
});

test('Class: a 14px label fits the 16px gap below a type with or without repair probes', async t => {
  const validate = fastShowcase(t, 'class');
  const type = (id, pos) => classType(id, pos, { width: 120 });
  const extraTypes = Array.from({ length: 21 }, (_, i) =>
    type(`t${i}`, [480 + 160 * (i % 4), 60 + 80 * Math.floor(i / 4)]));
  for (const extra of [[], extraTypes]) {
    const diagram = {
      meta: { viewBox: [1200, 600], legend: { mode: 'hidden' } },
      types: [
        type('b', [300, 110]), type('c', [40, 300]),
        type('d', [300, 300]), type('below', [300, 350]), ...extra,
      ],
      relationships: [
        { from: 'b', to: 'd', kind: 'association' },
        { from: 'c', to: 'd', kind: 'association', label: 'writes', labelAt: [360, 320] },
      ],
    };
    const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
    assert.equal(issue.evidence.typeId, 'd');
    assert.match(issue.message, /move the label to an open area with labelAt and revalidate/);
    assert.doesNotMatch(issue.message, /no placement directly above or below/);
    assert.deepEqual(issue.supportedFixes, []);

    // The incoming marker blocks the upper slot. Below d, y=335..349 leaves 1px on each side.
    diagram.relationships[1].labelAt = [360, 345];
    assert.equal((await validate(diagram)).ok, true);
  }
});

test('Class: a type flush with a decimal canvas edge is not clipped, a real overflow still is', async t => {
  // 80.4 + 240.3 is 320.7 in decimal and 320.70000000000005 in binary, so an exact comparison
  // rejects a type that ends exactly on the canvas edge.
  const validate = fastShowcase(t, 'class');
  const flush = {
    meta: { viewBox: [320.7, 240.2], legend: { mode: 'hidden' } },
    types: [classType('edge', [80.4, 100.2], { width: 240.3 })],
    relationships: [],
  };
  assert.equal((await validate(flush)).ok, true);
  const overflowing = { ...flush, types: [classType('edge', [80.4, 100.2], { width: 240.4 })] };
  const issue = failedDiagnostic(await validate(overflowing), 'class/type-outside-canvas');
  assert.ok(issue.evidence.overflow.right > 0.09);

  const diagram = labelOnType();
  diagram.meta.viewBox[0] = 800.4;
  diagram.types.push(classType('edge', [550.1, 100], { width: 250.3 }));
  const collision = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.match(collision.supportedFixes[0], /^set \/relationships\/0\/labelAt to /);
  const repaired = applyExactFix(diagram, collision.supportedFixes[0]);
  assert.deepEqual(repaired.types, diagram.types);
  assert.equal((await validate(repaired)).ok, true);
  await diagramCheck(t, 'class')(repaired);
});

test('Class: fixed canvas growth covers clipped types with one linked repair', async t => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    meta: { viewBox: [960, 480], legend: { mode: 'hidden' } },
    types: [classType('service', [1020, 100], { width: 249 })],
    relationships: [],
  };
  const code = 'class/type-outside-canvas';
  const issue = failedDiagnostic(await validate(diagram), code);
  failedDiagnostic(await validate(diagram, 'standard'), code);
  assert.deepEqual(issue.subject, { diagramType: 'class', typeId: 'service', path: '/types/0/pos' });
  assert.equal(issue.evidence.bounds.width, 249);
  assert.deepEqual(issue.evidence.overflow, { left: 0, top: 0, right: 309, bottom: 0 });
  const resized = applyVerifiedRepair(diagram, issue, 'class', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [1270, 480] },
  ]);
  assert.equal((await validate(resized)).ok, true);

  diagram.types.push(classType('store', [100, 480], { width: 249 }));
  const receipt = await validate(diagram);
  const primary = failedDiagnostic(receipt, code);
  const sibling = receipt.diagnostics.find(({ subject }) => subject.typeId === 'store');
  assert.equal(sibling?.code, code);
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
  assert.equal(sibling.evidence.verifiedRepair, undefined);
  const changes = [{ op: 'replace', path: '/meta/viewBox', value: [1270, 481 + sibling.evidence.bounds.height] }];
  assert.equal((await validate(applyVerifiedRepair(diagram, primary, 'class', 'optional-viewbox-size', changes))).ok, true);

  diagram.types[0].pos[0] = -100;
  const negative = await validate(diagram);
  assert.equal(failedDiagnostic(negative, code).evidence.overflow.left, 100);
  assert.ok(negative.diagnostics.every(({ evidence }) => evidence.verifiedRepair === undefined));

  const withLegend = {
    meta: { viewBox: [1080, 480] },
    types: [classType('source', [40, 470], { width: 140 }), classType('target', [280, 470], { width: 140 })],
    relationships: [{ from: 'source', to: 'target', kind: 'association' }],
  };
  const legendClipped = failedDiagnostic(await validate(withLegend), code);
  const grownWithLegend = applyVerifiedRepair(withLegend, legendClipped, 'class', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [1080, 558] },
  ]);
  assert.equal((await validate(grownWithLegend)).ok, true);
});

test('Class: Showcase clamps an off-canvas automatic position only when the destination is clear', async t => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [classType('service', [-64, 32], { width: 140 })],
    relationships: [],
  };
  const code = 'class/type-outside-canvas';
  const issue = failedDiagnostic(await validate(diagram), code);
  assert.equal(issue.message, 'Type "service" is clipped by the canvas.');
  assert.equal(issue.subject.path, '/types/0/pos');
  assert.deepEqual(issue.evidence.overflow, { left: 64, top: 0, right: 0, bottom: 0 });
  const changes = [{ op: 'replace', path: '/types/0/pos', value: [2, 32] }];
  assert.equal((await validate(applyVerifiedRepair(diagram, issue, 'class', 'optional-position-clamp', changes))).ok, true);
  assert.equal((await validate(diagram, 'standard')).ok, true);

  diagram.types.push(classType('neighbor', [100, 32], { label: 'Store', width: 140 }));
  const crowded = await validate(diagram);
  assert.equal(failedDiagnostic(crowded, code).evidence.verifiedRepair, undefined);
  assert.equal(crowded.diagnostics.filter(({ severity }) => severity === 'error').length, 1);
  assert.doesNotMatch(failedDiagnostic(crowded, code).supportedFixes.join(' '), /If the negative positions are flexible/);
});

test('Class: title width edits are verified separately when wrapping can crowd the legend', async t => {
  const validate = fastShowcase(t, 'class');
  const check = diagramCheck(t, 'class');
  const diagram = {
    meta: { viewBox: [640, 320], legend: { mode: 'all' } },
    types: [classType('service', [40, 161], {
      label: 'InvoiceProcessor', width: 120,
      attributes: [{ name: 'destination', type: 'QualifiedDestinationType' }],
    })],
    relationships: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/title-text-capacity');
  const exactEdits = issue.supportedFixes.filter(fix => /^(set|remove) \//.test(fix));
  assert.deepEqual(exactEdits, ['remove /types/0/width']);
  const repaired = applyVerifiedRepair(diagram, issue, 'class', 'optional-type-width', [
    { op: 'remove', path: '/types/0/width' },
  ]);
  const html = await check(repaired, { legend: true });
  for (const text of ['InvoiceProcessor', 'destination', 'QualifiedDestinationType']) assert.ok(html.includes(text));
});

test('Class: a verified explicit title width is offered when the automatic width would overlap', async t => {
  const validate = fastShowcase(t, 'class');
  const check = diagramCheck(t, 'class');
  const diagram = {
    types: [classType('service', [40, 100], {
      label: 'InvoiceProcessor', width: 120,
      attributes: [{ name: 'destination', type: 'FullyQualifiedDestinationTypeForArchivedTransactions' }],
    })],
    relationships: [],
  };
  const open = failedDiagnostic(await validate(diagram), 'class/title-text-capacity');
  assert.ok(open.supportedFixes.includes('remove /types/0/width'));
  assert.ok(open.supportedFixes.includes(`set /types/0/width to ${open.evidence.requiredWidth}`));
  assert.deepEqual(open.evidence.verifiedRepair.changes, [{ op: 'remove', path: '/types/0/width' }]);

  diagram.types.push(classType('neighbor', [280, 100]));
  const crowded = failedDiagnostic(await validate(diagram), 'class/title-text-capacity');
  assert.ok(!crowded.supportedFixes.includes('remove /types/0/width'));
  const repaired = applyVerifiedRepair(diagram, crowded, 'class', 'optional-type-width', [
    { op: 'replace', path: '/types/0/width', value: crowded.evidence.requiredWidth },
  ]);
  await check(repaired);
});

test('Class: a shared half-column gets an open nearby cell without moving its neighbor', async t => {
  const validate = fastShowcase(t, 'class');
  const check = diagramCheck(t, 'class');
  const diagram = {
    types: [
      classType('service', null, { row: 0, col: 0.5 }),
      classType('store', null, { row: 0, col: 1 }),
      classType('audit', null, { row: 1, col: 1 }),
    ],
    relationships: [], layout: { mode: 'grid', gapX: 150 },
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/shared-grid-cell');
  assert.equal(issue.subject.path, '/types/1/col');
  const exact = issue.supportedFixes.find(fix => fix.startsWith('set /types/1/'));
  assert.ok(exact);
  const cellChanges = issue.evidence.verifiedRepair?.changes ?? [];
  assert.ok(cellChanges.length >= 1 && cellChanges.length <= 2);
  for (const change of cellChanges) {
    assert.match(change.path, /^\/types\/1\/(?:row|col)$/);
    assert.ok(Number.isInteger(change.value) && change.value >= 0);
  }
  const repaired = applyVerifiedRepair(diagram, issue, 'class', 'optional-type-grid-cell', cellChanges);
  assert.deepEqual(repaired, applyExactFix(diagram, exact));
  assert.deepEqual(repaired.types[0], diagram.types[0]);
  const target = repaired.types[1];
  assert.ok(target.row !== 0 || (Math.floor(target.col) > 1));
  await check(repaired);

  const anchoredVertical = {
    types: [
      classType('first', null, { row: 0, col: 2 }),
      classType('second', null, { row: 0, col: 2 }),
      classType('sink', [380, 420], { width: 360 }),
    ],
    relationships: [{ from: 'second', to: 'sink', kind: 'association', label: 'audit', labelAt: [725, 280] }],
    layout: { mode: 'grid', gapX: 160, gapY: 80 },
  };
  const sharedAnchored = failedDiagnostic(await validate(anchoredVertical), 'class/shared-grid-cell');
  const moveAnchored = sharedAnchored.supportedFixes.find(fix => fix.startsWith('set /types/1/'));
  assert.ok(moveAnchored);
  const movedDiagram = applyExactFix(anchoredVertical, moveAnchored);
  assert.notEqual(movedDiagram.types[1].col, 1);
  await check(movedDiagram);
});

test('Class: unknown endpoints get a joint verified pair and cycles withhold the correction', async t => {
  const validate = fastShowcase(t, 'class');
  const check = diagramCheck(t, 'class');
  const types = [classType('invoice', [40, 90]), classType('store', [420, 90])];
  for (const endpoints of [{ from: 'invoic', to: 'strore' }, { to: 'strore', from: 'invoic' }]) {
    const diagram = { types, relationships: [{ ...endpoints, kind: 'dependency', label: 'stores' }] };
    const expected = { from: 'invoice', to: 'store' };
    const changes = Object.keys(endpoints).map(field => ({
      op: 'replace', path: `/relationships/0/${field}`, value: expected[field],
    }));
    const receipt = await validate(diagram);
    const issues = receipt.diagnostics.filter(({ code }) => code === 'class/unknown-endpoint');
    assert.deepEqual(issues.map(({ subject }) => subject.path), changes.map(({ path }) => path));
    const [primary, sibling] = issues;
    assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
    assert.equal(sibling.evidence.verifiedRepair, undefined);
    assert.match(primary.supportedFixes[0], /^If confirmed by the source model, /);
    const exact = changes.map(({ path, value }) => `set ${path} to ${JSON.stringify(value)}`).join(' and ');
    for (const [index, issue] of issues.entries()) {
      assert.deepEqual(issue.evidence.verifiedTypeIds, [changes[index].value]);
      assert.deepEqual(issue.evidence.verifiedPairs, [expected]);
      assert.ok(issue.supportedFixes.includes(exact));
    }
    const repaired = applyVerifiedRepair(diagram, primary, 'class', 'source-confirmed-reference', changes);
    assert.match(await check(repaired, { legend: true }), /data-edge-label="stores"/);
  }

  const cyclic = { types, relationships: [
    { from: 'invoic', to: 'store', kind: 'inheritance' },
    { from: 'store', to: 'invoice', kind: 'inheritance' },
  ] };
  const invalid = failedDiagnostic(await validate(cyclic), 'class/unknown-endpoint');
  assert.deepEqual(invalid.supportedFixes, []);
});

test('Class: a reference repair in an automatic grid edits only the confirmed endpoint', async t => {
  const diagram = {
    types: ['service', 'store', 'record'].map(id => ({ id, label: id, kind: 'class' })),
    relationships: [
      { from: 'service', to: 'strore', kind: 'dependency', label: 'uses' },
      { from: 'store', to: 'record', kind: 'association' },
    ],
  };
  const validate = fastShowcase(t, 'class');
  const issue = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  const repaired = applyVerifiedRepair(diagram, issue, 'class', 'source-confirmed-reference', [
    { op: 'replace', path: '/relationships/0/to', value: 'store' },
  ]);
  assert.deepEqual(repaired.types, diagram.types);
  assert.equal((await validate(repaired)).ok, true);
});

test('Class: a single valid endpoint keeps exact advice when several declared spellings match', async t => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      classType('invoice', [40, 90]), classType('store', [420, 90]),
      classType('invoick', [40, 230], { kind: 'interface' }),
    ],
    relationships: [{ from: 'invoic', to: 'store', kind: 'inheritance' }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.deepEqual(issue.evidence.candidates, ['invoice', 'invoick']);
  assert.deepEqual(issue.evidence.verifiedTypeIds, ['invoice']);
  assert.deepEqual(issue.supportedFixes, ['set /relationships/0/from to "invoice"']);
  assert.equal(issue.evidence.verifiedRepair, undefined);
});

test('Class: a repaired endpoint must give the authored label a clear, nearby route', async t => {
  const validate = fastShowcase(t, 'class');
  const relationship = { from: 'invoic', to: 'store', kind: 'dependency', label: 'stores', labelAt: [410, 320] };
  const diagram = {
    meta: { viewBox: [1000, 560] },
    types: [classType('invoice', [40, 90], { label: 'Invoice' }), classType('store', [490, 90], { label: 'Store' })],
    relationships: [relationship],
  };
  for (const labelAt of [[410, 320], [410, 107], [466, 95]]) {
    relationship.labelAt = labelAt;
    const issue = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
    assert.deepEqual(issue.evidence.candidates, ['invoice']);
    assert.deepEqual(issue.evidence.verifiedTypeIds, [], JSON.stringify(labelAt));
    assert.deepEqual(issue.supportedFixes, []);
  }

  relationship.labelAt = [410, 95];
  const attached = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.deepEqual(attached.evidence.verifiedTypeIds, ['invoice']);
  assert.ok(attached.supportedFixes.includes('set /relationships/0/from to "invoice"'));
  const repaired = applyVerifiedRepair(diagram, attached, 'class', 'source-confirmed-reference', [
    { op: 'replace', path: '/relationships/0/from', value: 'invoice' },
  ]);
  assert.deepEqual(repaired.relationships[0].labelAt, [410, 95]);
  await diagramCheck(t, 'class')(repaired, { legend: true });

  relationship.labelAt = [410, 135];
  const nearOwnRoute = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.deepEqual(nearOwnRoute.evidence.verifiedTypeIds, ['invoice']);
  diagram.types.push(classType('audit', [40, 134]), classType('queue', [490, 134]));
  diagram.relationships.push({ from: 'audit', to: 'queue', kind: 'dependency' });
  const closerToPeer = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.deepEqual(closerToPeer.supportedFixes, []);
});

test('Class: an endpoint repair must keep offset labels with their own dependencies', async t => {
  const validate = fastShowcase(t, 'class');
  const diagram = {
    types: [
      classType('invoice', [40, 90]), classType('store', [490, 90]),
      classType('audit', [40, 180]), classType('queue', [490, 180]),
    ],
    relationships: [
      { from: 'invoic', to: 'store', kind: 'dependency', label: 'stores', labelDy: 78 },
      { from: 'audit', to: 'queue', kind: 'dependency' },
    ],
  };
  // The lines are 90px apart. The label would sit 62px from its own line and 14px from the other.
  const newLabel = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.equal(newLabel.subject.path, '/relationships/0/from');
  assert.deepEqual(newLabel.evidence.candidates, ['invoice']);
  assert.deepEqual(newLabel.evidence.verifiedTypeIds, []);
  assert.deepEqual(newLabel.supportedFixes, []);

  diagram.relationships[0].from = 'invoice';
  diagram.relationships[1].from = 'audi';
  const existingLabel = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.equal(existingLabel.subject.path, '/relationships/1/from');
  assert.deepEqual(existingLabel.evidence.candidates, ['audit']);
  assert.deepEqual(existingLabel.evidence.verifiedTypeIds, []);
  assert.deepEqual(existingLabel.supportedFixes, []);

  delete diagram.relationships[0].labelDy;
  diagram.relationships[0].labelAt = [375, 186];
  const distantAnchor = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.deepEqual(distantAnchor.evidence.candidates, ['audit']);
  assert.deepEqual(distantAnchor.evidence.verifiedTypeIds, []);
  assert.deepEqual(distantAnchor.supportedFixes, []);

  delete diagram.relationships[0].labelAt;
  diagram.relationships[0].labelDy = 0;
  const clear = failedDiagnostic(await validate(diagram), 'class/unknown-endpoint');
  assert.deepEqual(clear.evidence.verifiedTypeIds, ['audit']);
});

test('Class: only implementation of an interface can produce a verified realization edit', async t => {
  const validate = fastShowcase(t, 'class');
  const check = diagramCheck(t, 'class');
  const diagram = {
    types: [classType('invoice', [40, 100]), classType('store', [420, 95], { kind: 'interface' })],
    relationships: [{ from: 'invoice', to: 'store', kind: 'inheritance' }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'class/inheritance-kind');
  assert.deepEqual(issue.supportedFixes.filter(fix => fix.startsWith('set /')), ['set /relationships/0/kind to "realization"']);
  assert.match(issue.supportedFixes[0], /^If the source confirms that this type implements the target interface, /);
  const repaired = applyVerifiedRepair(diagram, issue, 'class', 'source-confirmed-supertype', [
    { op: 'replace', path: '/relationships/0/kind', value: 'realization' },
  ]);
  const html = await check(repaired, { legend: true });
  assert.match(html, /data-class-relationship="realization"/);
  diagram.relationships[0] = { from: 'store', to: 'invoice', kind: 'inheritance' };
  const invalid = failedDiagnostic(await validate(diagram), 'class/inheritance-kind');
  assert.deepEqual(invalid.supportedFixes, []);
  assert.equal(invalid.evidence.verifiedRepair, undefined);
});

test('Class: realization can become inheritance when the same endpoints express extension', async t => {
  const validate = fastShowcase(t, 'class');
  const check = diagramCheck(t, 'class');
  const diagram = {
    types: [classType('invoice', [40, 100]), classType('store', [420, 95])],
    relationships: [{ id: 'extension', from: 'invoice', to: 'store', kind: 'realization' }],
  };
  for (const [from, to] of [['class', 'class'], ['abstract', 'class'], ['interface', 'interface']]) {
    diagram.types[0].kind = from;
    diagram.types[1].kind = to;
    const issue = failedDiagnostic(await validate(diagram), 'class/realization-target');
    assert.match(issue.supportedFixes[0], /^If the source confirms that these same endpoints express extension, /);
    const repaired = applyVerifiedRepair(diagram, issue, 'class', 'source-confirmed-supertype', [
      { op: 'replace', path: '/relationships/0/kind', value: 'inheritance' },
    ]);
    assert.match(await check(repaired, { legend: true }), /data-class-relationship="inheritance"/);
  }
  diagram.types[1].kind = 'class';
  for (const from of ['enum', 'record', 'interface']) {
    diagram.types[0].kind = from;
    const issue = failedDiagnostic(await validate(diagram), 'class/realization-target');
    assert.equal(issue.evidence.verifiedRepair, undefined, `${from} -> class`);
  }

  diagram.types[0].kind = 'class';
  const cyclic = structuredClone(diagram);
  cyclic.relationships.push({ from: 'store', to: 'invoice', kind: 'inheritance' });
  assert.equal(failedDiagnostic(await validate(cyclic), 'class/realization-target').evidence.verifiedRepair, undefined);
  cyclic.relationships[0].kind = 'inheritance';
  failedDiagnostic(await validate(cyclic), 'class/inheritance-cycle');

  diagram.meta = { viewBox: [600, 700] };
  assert.equal(failedDiagnostic(await validate(diagram), 'class/realization-target').evidence.verifiedRepair, undefined);

  diagram.meta.viewBox = [1000, 560];
  Object.assign(diagram.relationships[0], { label: 'extension', labelAt: [435, 115] });
  assert.equal(failedDiagnostic(await validate(diagram), 'class/realization-target').evidence.verifiedRepair, undefined);
});

test('Class: a showcase height warning withholds both box and title edits', async t => {
  const validate = fastShowcase(t, 'class');
  const check = diagramCheck(t, 'class');
  const overlap = {
    meta: { viewBox: [600, 700] },
    types: [classType('a', [80, 100], { width: 120 }), classType('b', [160, 100], { width: 120 })],
    relationships: [],
  };
  const overlapIssue = failedDiagnostic(await validate(overlap), 'class/type-overlap');
  assert.deepEqual(overlapIssue.supportedFixes, []);
  assert.equal(overlapIssue.evidence.verifiedRepair, undefined);
  const standard = failedDiagnostic(await validate(overlap, 'standard'), 'class/type-overlap');
  await check(applyExactFix(overlap, standard.supportedFixes[0]), { viewportHeightIssues: 1 });

  const narrowTitle = { ...overlap, types: [classType('service', [40, 100], { label: 'InvoiceProcessor', width: 120 })] };
  const issue = failedDiagnostic(await validate(narrowTitle), 'class/title-text-capacity');
  assert.ok(issue.supportedFixes.every(fix => !/^(set|remove) \//.test(fix)));
  assert.equal(issue.evidence.verifiedRepair, undefined);
  const standardTitle = failedDiagnostic(await validate(narrowTitle, 'standard'), 'class/title-text-capacity');
  const setWidth = standardTitle.supportedFixes.find(fix => fix.startsWith('set /'));
  assert.ok(setWidth);
  await check(applyExactFix(narrowTitle, setWidth), { viewportHeightIssues: 1 });
});
