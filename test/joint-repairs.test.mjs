import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { diagramCheck } from './helpers/scene-repairs.mjs';
import { fastShowcase } from './helpers/showcase-validation.mjs';

const readExample = name => JSON.parse(fs.readFileSync(new URL(`../archify/examples/${name}.json`, import.meta.url), 'utf8'));
const bundle = 'optional-reference-bundle';
const cardBacked = 'optional-card-backed-label';

function writeAt(diagram, path, value, op = 'replace') {
  const parts = path.slice(1).split('/');
  const key = parts.pop();
  const owner = parts.reduce((entry, part) => entry[part], diagram);
  assert.equal(Object.hasOwn(owner, key), op === 'replace', path);
  owner[key] = value;
}

function applyChanges(diagram, changes) {
  const copy = structuredClone(diagram);
  for (const { op, path, value } of changes) writeAt(copy, path, value, op);
  return copy;
}

const referenceCases = [
  ['cache-miss-request.sequence', 'participants', 'web', 'weeb', 'verifiedParticipantId', [
    '/messages/0/to', '/messages/1/from', '/messages/10/to', '/messages/11/from', '/activations/0/participant',
  ]],
  ['deployment-release.lifecycle', 'states', 'building', 'builidng', 'verifiedStateId', [
    '/mainPath/1', '/transitions/0/to', '/transitions/1/from', '/transitions/4/to', '/transitions/13/from',
  ]],
  ['web-app.architecture', 'components', 'api', 'aip', 'verifiedComponentId', [
    '/boundaries/1/wraps/1', '/connections/4/to',
  ]],
  ['product-analytics.dataflow', 'nodes', 'edge', 'edeg', 'verifiedNodeId', [
    '/flows/0/to', '/flows/1/to', '/flows/2/from', '/flows/3/from',
  ]],
  ['payment-platform.tree', 'nodes', 'orders', 'ordres', 'verifiedParentId', ['/nodes/4/parent', '/nodes/5/parent']],
  ['payment-incident.timeline', 'lanes', 'monitoring', 'monitroing', 'verifiedLaneId', ['/events/1/lane', '/events/3/lane']],
  ['checkout-request.waterfall', 'spans', 'request', 'requset', 'verifiedParentId', ['/spans/1/parent', '/spans/2/parent']],
  ['payments.class', 'types', 'payment_gateway', 'payemnt_gateway', 'verifiedTarget', [
    '/relationships/0/to', '/relationships/2/to', '/relationships/3/to',
  ]],
  ['orders.erd', 'entities', 'order', 'odrer', 'verifiedTarget', [
    '/entities/2/attributes/1/references', '/entities/5/attributes/1/references', '/relationships/1/to', '/relationships/2/to',
  ]],
];

for (const [fixture, declarations, id, typo, field, paths] of referenceCases) {
  const original = readExample(fixture);
  const type = original.diagram_type;
  test(`${type}: verifies all occurrences of a repeated misspelling in a single repair`, async t => {
    const validate = fastShowcase(t, type);
    const draft = structuredClone(original);
    const changes = paths.map(path => {
      const suffix = path.endsWith('/references') ? '.id' : '';
      writeAt(draft, path, typo + suffix);
      return { op: 'replace', path, value: id + suffix };
    });
    const receipt = await validate(draft);
    assert.equal(receipt.ok, false);
    const verified = receipt.diagnostics.filter(({ evidence }) =>
      evidence.verifiedRepair?.kind === bundle || evidence.verifiedRepairAt !== undefined);
    assert.deepEqual(verified.map(({ subject }) => subject.path).sort(), [...paths].sort(), JSON.stringify(receipt.diagnostics));
    const primaries = verified.filter(({ evidence }) => evidence.verifiedRepair?.kind === bundle);
    assert.equal(primaries.length, 1);
    const [primary] = primaries;
    assert.equal(primary.subject.path, paths[0]);
    assert.deepEqual(primary.evidence.verifiedRepair.changes, changes);
    assert.match(primary.supportedFixes[0], /^If .* in the source, apply these edits together/u);
    for (const path of paths) assert.ok(primary.supportedFixes[0].includes(`set ${path} to `), path);
    for (const { subject, evidence, supportedFixes } of verified) {
      assert.equal(evidence[field], id);
      if (['messages', 'transitions', 'connections'].includes(subject.path.split('/')[1])) {
        assert.equal(evidence.verifiedNodeId, id);
      }
      if (type === 'erd') assert.equal(evidence.verifiedValue, changes.find(({ path }) => path === subject.path).value);
      if (type === 'class') assert.deepEqual(evidence.verifiedTypeIds, [id]);
      if (subject.path !== primary.subject.path) {
        assert.equal(evidence.verifiedRepair, undefined);
        assert.equal(evidence.verifiedRepairAt, primary.subject.path);
        assert.match(supportedFixes[0], new RegExp(`apply the verifiedRepair bundle on ${primary.subject.path} together`));
      }
    }
    const repaired = applyChanges(draft, primary.evidence.verifiedRepair.changes);
    assert.deepEqual(repaired, original);
    assert.equal((await validate(repaired)).ok, true);

    if (!['architecture', 'sequence', 'dataflow', 'lifecycle'].includes(type)) return;
    // An unrelated declaration collision still makes the namespace ambiguous.
    const entries = draft[declarations];
    const first = entries.findIndex(entry => entry.id !== id);
    const duplicate = entries.findIndex((entry, index) => index > first && entry.id !== id);
    entries[duplicate].id = entries[first].id;
    const blocked = await validate(draft);
    assert.ok(blocked.diagnostics.some(({ subject }) => paths.includes(subject.path)));
    assert.ok(blocked.diagnostics.every(({ evidence }) => evidence.verifiedRepair?.kind !== bundle));
  });
}

test('repeated misspelling repairs require an unambiguous spelling and valid relationships', async t => {
  const sequence = fastShowcase(t, 'sequence');
  // A spelling repair would produce a drawable loop, but the geometry
  // cannot confirm that the source intended an internal operation.
  const draft = {
    participants: [{ id: 'web', label: 'Web', type: 'backend' }, { id: 'db', label: 'DB', type: 'database' }],
    messages: [{ from: 'web', to: 'weeb', label: 'Refresh', y: 200 }],
    activations: [{ participant: 'weeb', from: 165, to: 285 }],
  };
  const selfMessage = await sequence(draft);
  assert.equal(selfMessage.ok, false);
  assert.ok(selfMessage.diagnostics.some(({ subject }) => subject.path === '/messages/0/to'), JSON.stringify(selfMessage.diagnostics));
  assert.ok(selfMessage.diagnostics.every(({ evidence }) => evidence.verifiedRepair?.kind !== bundle));
  draft.messages[0].to = 'web';
  draft.activations[0].participant = 'web';
  assert.equal((await sequence(draft)).ok, true);

  const misspelledLoop = { ...draft, messages: [{ ...draft.messages[0], from: 'weeb', to: 'weeb' }] };
  const loopReceipt = await sequence(misspelledLoop);
  const loopRepair = loopReceipt.diagnostics.find(({ evidence }) => evidence.verifiedRepair?.kind === bundle);
  assert.deepEqual(loopRepair?.evidence.verifiedRepair.changes, [
    { op: 'replace', path: '/messages/0/from', value: 'web' },
    { op: 'replace', path: '/messages/0/to', value: 'web' },
  ]);
  assert.deepEqual(applyChanges(misspelledLoop, loopRepair.evidence.verifiedRepair.changes), draft);

  // Both candidates are one edit away. A valid scene cannot settle the spelling.
  const tree = { nodes: [
    { id: 'root', label: 'Root' },
    { id: 'ab', label: 'Accounts', parent: 'root' },
    { id: 'bax', label: 'Billing', parent: 'root' },
    { id: 'first', label: 'First child', parent: 'ba' },
    { id: 'second', label: 'Second child', parent: 'ba' },
  ] };
  const ambiguous = await fastShowcase(t, 'tree')(tree);
  assert.equal(ambiguous.diagnostics.filter(({ code }) => code === 'tree/missing-parent').length, 2);
  assert.ok(ambiguous.diagnostics.every(({ evidence }) => evidence.verifiedRepair?.kind !== bundle));

  const architecture = fastShowcase(t, 'architecture');
  const arch = readExample('web-app.architecture');
  arch.connections[4].to = 'aip';
  arch.boundaries[1].wraps.push('aip');
  const duplicateMember = await architecture(arch);
  assert.ok(duplicateMember.diagnostics.some(({ code }) => code === 'architecture/unknown-boundary-member'));
  assert.ok(duplicateMember.diagnostics.every(({ evidence }) => evidence.verifiedRepair?.kind !== bundle));

  arch.boundaries[1].wraps = ['lb', 'aip'];
  arch.components[1].pos = arch.components[0].pos;
  const overlap = await architecture(arch);
  assert.ok(overlap.diagnostics.some(({ code }) => code === 'layout/component-overlap'));
  assert.ok(overlap.diagnostics.every(({ evidence }) => evidence.verifiedRepair?.kind !== bundle));

  const lifecycle = readExample('deployment-release.lifecycle');
  lifecycle.mainPath.splice(2, 0, 'builidng');
  lifecycle.transitions[4].to = 'builidng';
  const repeatedStep = await fastShowcase(t, 'lifecycle')(lifecycle);
  assert.ok(repeatedStep.diagnostics.some(({ code }) => code === 'lifecycle/unknown-main-path-state'));
  assert.ok(repeatedStep.diagnostics.every(({ evidence }) => evidence.verifiedRepair?.kind !== bundle));

  const erd = readExample('orders.erd');
  erd.relationships[1].to = 'odrer';
  erd.entities[5].attributes[1].references = 'odrer.missing_column';
  const missingColumn = await fastShowcase(t, 'erd')(erd);
  assert.ok(missingColumn.diagnostics.some(({ subject }) => subject.path === '/entities/5/attributes/1/references'));
  assert.ok(missingColumn.diagnostics.every(({ evidence }) => evidence.verifiedRepair?.kind !== bundle));
});

test('both parent renderers reject a cycle formed by the joint edit', async t => {
  for (const [name, collection, parentIndex, childIndex, typo] of [
    ['payment-platform.tree', 'nodes', 1, 4, 'ordres'],
    ['checkout-request.waterfall', 'spans', 0, 1, 'requset'],
  ]) {
    const draft = readExample(name);
    draft[collection][parentIndex].parent = typo;
    draft[collection][childIndex].parent = typo;
    const { diagram_type: type } = draft;
    const receipt = await fastShowcase(t, type)(draft);
    const missing = receipt.diagnostics.filter(({ code }) => code === `${type}/missing-parent`);
    assert.equal(missing.length, 2);
    assert.ok(missing.every(({ evidence }) => evidence.verifiedRepair === undefined && evidence.verifiedParentId === undefined));
  }
});

for (const [fixture, collection] of [
  ['web-app.architecture', 'components'], ['cache-miss-request.sequence', 'participants'],
  ['product-analytics.dataflow', 'nodes'], ['orders.erd', 'entities'], ['payments.class', 'types'],
]) {
  test(`${collection}: identifies the first declaration and each colliding ID`, async t => {
    const draft = readExample(fixture);
    const entries = draft[collection];
    const id = entries[1].id;
    entries[2].id = entries[3].id = id;
    const receipt = await fastShowcase(t, draft.diagram_type)(draft);
    assert.equal(receipt.ok, false);
    const collisions = receipt.diagnostics.filter(({ evidence }) => evidence.duplicateId === id);
    assert.deepEqual(collisions.map(({ code, subject, evidence }) => [code, subject.path, evidence]),
      [2, 3].map(index => {
        const path = `/${collection}/${index}/id`;
        return ['layout/constraint', path, { duplicateId: id, firstPath: `/${collection}/1/id`, duplicatePath: path }];
      }));
  });
}

const longLabel = 'Preserve the complete authored label in a detail card, with every word intact. '.repeat(7).trim();
const cardCases = [
  ['cache-miss-request.sequence', 'participants', 'sequence/participant-label-overflow', true],
  ['deployment-release.lifecycle', 'states', 'lifecycle/state-text-too-long', false],
];
for (const [fixture, collection, overflowCode, existingCards] of cardCases) {
  const original = readExample(fixture);
  const type = original.diagram_type;
  test(`${type}: verifies compact labels and lossless cards as one repair`, async t => {
    const draft = structuredClone(original);
    if (!existingCards) delete draft.cards;
    const labels = [longLabel, `Second label. ${longLabel}`];
    for (const [index, label] of labels.entries()) draft[collection][index].label = label;
    const validate = fastShowcase(t, type);
    const receipt = await validate(draft);
    assert.equal(receipt.ok, false);
    const issues = receipt.diagnostics.filter(({ code }) => code === overflowCode);
    assert.equal(issues.length, 2, JSON.stringify(receipt.diagnostics));
    const cards = labels.map((label, index) => ({ dot: 'slate', title: original[collection][index].id, items: [label] }));
    const placements = existingCards
      ? cards.map((value, index) => ({ op: 'add', path: `/cards/${draft.cards.length + index}`, value }))
      : [{ op: 'add', path: '/cards', value: cards }];
    const changes = [
      ...cards.map(({ title }, index) => ({ op: 'replace', path: `/${collection}/${index}/label`, value: title })),
      ...placements,
    ];
    const [primary, sibling] = issues;
    assert.equal(primary.evidence.verifiedRepair?.kind, cardBacked, JSON.stringify(receipt.diagnostics));
    assert.deepEqual(primary.evidence.verifiedRepair.changes, changes);
    assert.match(primary.supportedFixes[0], /^If showing ".*" .* full label in a detail card is acceptable/u);
    assert.equal(sibling.evidence.verifiedRepair, undefined);
    assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
    assert.match(sibling.supportedFixes[0], new RegExp(`apply the verifiedRepair bundle on ${primary.subject.path} together`));
    for (const { supportedFixes } of issues) {
      assert.ok(supportedFixes.slice(1).some(fix => /shorten.*label/u.test(fix)));
    }
    const repaired = applyChanges(draft, primary.evidence.verifiedRepair.changes);
    assert.deepEqual(repaired.cards, [...(draft.cards ?? []), ...cards]);
    assert.deepEqual(repaired[collection], original[collection].map((node, index) =>
      index < 2 ? { ...node, label: node.id } : node));
    assert.deepEqual(repaired.meta, original.meta);
    const html = await diagramCheck(t, type)(repaired, { legend: true });
    for (const [index, card] of cards.entries()) {
      assert.ok(repaired.cards.some((c) => c.items.includes(labels[index])), 'repaired JSON retains lossless card detail');
      assert.ok(html.includes(`>${card.title}</text>`));
    }
  });

  test(`${type}: withholds card repairs that would make label associations ambiguous`, async t => {
    const draft = structuredClone(original);
    draft[collection][0].label = longLabel;
    const id = draft[collection][0].id;
    const validate = fastShowcase(t, type);
    for (const conflict of ['visible label', 'existing card']) {
      const copy = structuredClone(draft);
      if (conflict === 'visible label') copy[collection][1].label = id;
      else copy.cards = [{ dot: 'slate', title: id, items: ['Existing detail'] }];
      const receipt = await validate(copy);
      const issue = receipt.diagnostics.find(({ code }) => code === overflowCode);
      assert.ok(issue, JSON.stringify(receipt.diagnostics));
      assert.equal(issue.evidence.verifiedRepair, undefined, conflict);
    }
  });
}

test('sequence: withholds a lossless label repair when a pinned viewBox is too tall for Showcase', async t => {
  const draft = readExample('cache-miss-request.sequence');
  draft.meta.viewBox[1] = 1000;
  draft.participants[0].label = longLabel;
  const receipt = await fastShowcase(t, 'sequence')(draft);
  const overflow = receipt.diagnostics.find(({ code }) => code === 'sequence/participant-label-overflow');
  assert.ok(overflow, JSON.stringify(receipt.diagnostics));
  assert.equal(overflow.evidence.verifiedRepair, undefined);
  draft.participants[0].label = draft.participants[0].id;
  await diagramCheck(t, 'sequence')(draft, { viewportHeightIssues: 1 });
});

test('lifecycle: withholds a lossless label repair when transition text still makes the scene too wide', async t => {
  const draft = readExample('deployment-release.lifecycle');
  draft.states[0].label = longLabel;
  draft.transitions[0].label = 'A long requirement that governs progression of the deployment. '.repeat(7).trim();
  const validate = fastShowcase(t, 'lifecycle');
  const overflow = (await validate(draft)).diagnostics.find(({ code }) => code === 'lifecycle/state-text-too-long');
  assert.ok(overflow);
  assert.equal(overflow.evidence.verifiedRepair, undefined);
  draft.states[0].label = draft.states[0].id;
  assert.ok((await validate(draft)).diagnostics.some(({ code }) => code === 'lifecycle/too-wide'));
});

test('lane-free timelines, ambiguous repeated typos, large bundles, and untouched cards stay accurate', async t => {
  const tlDraft = readExample('payment-incident.timeline');
  delete tlDraft.lanes;
  for (const event of tlDraft.events) delete event.lane;
  tlDraft.meta.timezone = 'Invalid/Zone';
  const timeline = await fastShowcase(t, 'timeline')(tlDraft);
  assert.ok(timeline.diagnostics.some(({ code }) => code === 'timeline/invalid-timezone'), JSON.stringify(timeline.diagnostics));
  assert.ok(timeline.diagnostics.every(({ code }) => code !== 'internal/unclassified'));

  const sequence = await fastShowcase(t, 'sequence')({
    participants: ['user', 'web', 'weebx'].map(id => ({ id, label: id, type: 'backend' })),
    messages: [
      { from: 'user', to: 'weeb', label: 'First', y: 180 },
      { from: 'weeb', to: 'user', label: 'Second', y: 240 },
    ],
  });
  const endpoints = sequence.diagnostics.filter(({ code }) => code === 'sequence/unknown-endpoint');
  assert.equal(endpoints.length, 2);
  for (const endpoint of endpoints) {
    assert.deepEqual(endpoint.evidence.candidates, ['web', 'weebx']);
    assert.ok(endpoint.supportedFixes.length > 0);
    assert.equal(endpoint.evidence.verifiedRepair, undefined);
  }

  const manyChildren = await fastShowcase(t, 'tree')({
    nodes: [
      { id: 'orders', label: 'Orders' },
      ...Array.from({ length: 95 }, (_, index) => ({ id: `c${index}`, label: `Child ${index}`, parent: 'ordres' })),
    ],
  });
  assert.equal(manyChildren.diagnostics.filter(({ evidence }) => evidence.verifiedRepair?.kind === bundle).length, 1);
  assert.equal(manyChildren.diagnostics.filter(({ evidence }) => evidence.verifiedRepairAt === '/nodes/1/parent').length, 94);
  assert.ok(JSON.stringify(manyChildren).length < 75_000);

  const untouchedCard = readExample('cache-miss-request.sequence');
  untouchedCard.cards = [{ dot: 'slate', title: 'API', items: ['Existing API detail'] }];
  untouchedCard.participants[0].label = longLabel;
  const cardReceipt = await fastShowcase(t, 'sequence')(untouchedCard);
  const overflow = cardReceipt.diagnostics.find(({ code }) => code === 'sequence/participant-label-overflow');
  assert.equal(overflow.evidence.verifiedRepair?.kind, cardBacked);
});
