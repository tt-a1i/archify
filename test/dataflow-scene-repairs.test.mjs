import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyExactFix, applyVerifiedRepair, diagramCheck } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, fastShowcase, renderedArrowheadMasks } from './helpers/showcase-validation.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { withoutCardRepairs } from '../archify/renderers/shared/diagnostics.mjs';

const stages = [{ label: 'Sources' }, { label: 'Processing' }];
function flowNode(id, stage, row, extra = {}) {
  return { id, type: stage ? 'database' : 'backend', label: id, stage, row, ...extra };
}

function threeStageFlow() {
  return {
    stages: [...stages, { label: 'Storage' }],
    nodes: [flowNode('source', 0, 1), flowNode('transform', 1, 1), flowNode('store', 2, 1)],
    flows: [{ from: 'source', to: 'transform', label: 'Load' }, { from: 'transform', to: 'store', label: 'Save' }],
  };
}

test('Dataflow filters a node repair that would put the label on a competing flow', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('sink', 1, 0), flowNode('archive', 0, 2)],
    flows: [
      { from: 'source', to: 'sink', label: 'Payload', labelAt: [100, 157] },
      { from: 'source', to: 'archive', label: 'Logs' },
    ],
  };
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.match(issue.message, /Label "Payload" overlaps node "source"/);
  diagram.flows[0].labelAt = [100, 201];
  const conflict = failedDiagnostic(await validate(diagram), 'composition/label-route-clearance');
  assert.equal(conflict.evidence.clearancePx, 0);
  assert.equal(conflict.evidence.otherRelationship.index, 1);
  assert.doesNotMatch([issue.message, ...issue.supportedFixes].join(' '), /\[100,\s*201\]/);
});

test('Dataflow offers both ways to put a single-line label on its own vertical flow', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('archive', 0, 2)],
    flows: [{ from: 'source', to: 'archive', label: 'Logs', labelDy: -19 }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  const absolute = issue.message.match(/set labelAt \[(\d+), (\d+)\]/);
  const relative = issue.message.match(/set labelDy (-?\d+)/);
  assert.ok(absolute && relative, issue.message);
  for (const edit of [{ labelAt: absolute.slice(1).map(Number) }, { labelDy: Number(relative[1]) }]) {
    const [key] = Object.keys(edit);
    const fix = issue.supportedFixes.find(text => text.includes(`/flows/0/${key}`));
    assert.ok(fix, issue.message);
    const applied = applyExactFix(diagram, fix);
    assert.deepEqual(applied.flows[0], { ...diagram.flows[0], ...edit });
    const result = await validate(applied);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
  // The slot above the source is detached from this downward route.
  assert.doesNotMatch([issue.message, ...issue.supportedFixes].join(' '), /\[100,\s*119\]|-57/);
});

test('Dataflow does not offer an inline slot over the destination arrowhead', async t => {
  const diagram = {
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('archive', 0, 2)],
    flows: [{ from: 'source', to: 'archive', label: 'Logs', labelAt: [100, 356] }],
  };
  const issue = failedDiagnostic(await fastShowcase(t, 'dataflow')(diagram), 'layout/constraint');
  // The original label already covers the arrow. Moving clear of the node
  // alone still leaves the same arrow hidden.
  diagram.flows[0].labelAt = [100, 347];
  const html = await diagramCheck(t, 'dataflow')(diagram);
  assert.deepEqual(renderedArrowheadMasks(html), [['0', '0']]);
  assert.doesNotMatch([issue.message, ...issue.supportedFixes].join(' '), /\[100,\s*347\]/);
});

test('Dataflow retains a relative repair when an absolute pin would merge incoming ports', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('sink', 1, 0), flowNode('archive', 0, 1)],
    flows: [
      { from: 'source', to: 'sink', label: 'Payload', labelDx: -60 },
      { from: 'archive', to: 'sink', label: 'Logs' },
    ],
  };
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.doesNotMatch(issue.message, /set labelAt \[/);
  assert.match(issue.message, /set labelDy -?\d+/);
  assert.ok(issue.supportedFixes.length);
  for (const fix of issue.supportedFixes) {
    assert.doesNotMatch(fix, /labelAt/);
    assert.equal((await validate(applyExactFix(diagram, fix))).ok, true);
  }
});

function crowdedLabelRepair(rows, width, outputRow, yOffset) {
  const inputs = rows.map(row => flowNode(`input${row}`, 0, row));
  return {
    stages,
    nodes: [...inputs, flowNode('combine', 1, 2), flowNode('output', 1, outputRow, { yOffset })],
    flows: [
      ...inputs.map(({ id }) => ({ from: id, to: 'combine', label: id, width, emphasis: true })),
      { from: 'combine', to: 'output', label: 'ConsolidatedTransactionSummaryForRegionalReportingExports' },
    ],
  };
}

test('Dataflow rejects a label pin that crowds fixed arrowheads on thin inputs', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = crowdedLabelRepair([0, 1, 3, 4], 1.2, 3, -16);
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.equal(issue.evidence.obstacleId, 'combine');
  // Pinning shrinks the node from 65 to 58px. The 8.67px gaps fit
  // stroke-scaled 8.4px arrows, but not the fixed 9.8px markers.
  assert.doesNotMatch(issue.message, /set labelAt \[/);
  assert.ok(issue.supportedFixes.every(fix => !fix.includes('/labelAt')));
  for (const flow of diagram.flows.slice(0, 4)) delete flow.emphasis;
  const ordinary = failedDiagnostic(await validate(diagram), 'layout/constraint');
  assert.ok(ordinary.supportedFixes.some(fix => fix.includes('/flows/4/labelAt')));
});

test('Dataflow retains a relative label repair when fixed arrowheads fit on thick inputs', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = crowdedLabelRepair([0, 1, 3], 2.5, 1, 14);
  const issue = failedDiagnostic(await validate(diagram), 'layout/constraint');
  // The new 13px gaps fit fixed 9.8px markers despite the 2.5px shafts.
  assert.match(issue.message, /set labelDy -?\d+/);
  const fix = issue.supportedFixes.find(text => text.includes('/flows/3/labelDy'));
  assert.ok(fix, issue.message);
  assert.equal((await validate(applyExactFix(diagram, fix))).ok, true);
});

test('Dataflow verifies a joint removal of the offsets that cross the vertical bounds', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = { ...threeStageFlow(), meta: { viewBox: [920, 400] } };
  diagram.nodes[0].yOffset = -140;
  diagram.nodes[2].yOffset = 180;
  const receipt = await validate(diagram);
  const top = failedDiagnostic(receipt, 'dataflow/node-above-area');
  const bottom = failedDiagnostic(receipt, 'dataflow/node-below-area');
  assert.equal(top.subject.path, '/nodes/0/yOffset');
  assert.equal(bottom.subject.path, '/nodes/2/yOffset');
  assert.equal(bottom.evidence.verifiedRepairAt, top.subject.path);
  const changes = [top, bottom].map(({ subject: { path } }) => ({ op: 'remove', path }));
  const repaired = applyVerifiedRepair(diagram, top, 'dataflow', 'optional-y-offset-removal', changes);
  assert.equal((await validate(repaired)).ok, true);
  assert.deepEqual(repaired.flows, diagram.flows);
  await diagramCheck(t, 'dataflow')(repaired, { legend: true });

  diagram.flows[0].fromSide = 'right';
  const pinned = await validate(diagram);
  failedDiagnostic(pinned, 'dataflow/node-above-area');
  failedDiagnostic(pinned, 'dataflow/node-below-area');
  assert.ok(pinned.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));

  const collision = { ...threeStageFlow(), meta: { viewBox: [920, 400] } };
  collision.nodes.push(flowNode('backup', 0, 1, { yOffset: -140 }));
  const separate = failedDiagnostic(await validate(collision), 'dataflow/node-above-area');
  assert.equal(separate.evidence.verifiedRepair, undefined);
  delete collision.nodes.at(-1).yOffset;
  failedDiagnostic(await validate(collision), 'dataflow/node-overlap');
});

test('Dataflow grows an authored canvas to the tallest node that would clip when it fits the viewport', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = { ...threeStageFlow(), meta: { viewBox: [920, 360] } };
  diagram.nodes.slice(1).forEach(node => { node.height = 110; });
  const receipt = await validate(diagram);
  const issue = failedDiagnostic(receipt, 'dataflow/node-below-area');
  assert.deepEqual(receipt.diagnostics.map(({ subject }) => subject.path), ['/nodes/0', '/nodes/1', '/nodes/2']);
  assert.deepEqual(receipt.diagnostics.map(({ evidence }) => evidence.requiredViewBoxHeight), [374, 426, 426]);
  assert.equal(receipt.diagnostics[1].evidence.verifiedRepairAt, issue.subject.path);
  assert.equal(receipt.diagnostics[2].evidence.verifiedRepairAt, issue.subject.path);
  const changes = [{ op: 'replace', path: '/meta/viewBox', value: [920, 426] }];
  assert.equal((await validate(applyVerifiedRepair(diagram, issue, 'dataflow', 'optional-viewbox-height', changes))).ok, true);

  // When every node has an offset, removing those fields alone still clips the nodes.
  diagram.nodes.forEach(node => { node.yOffset = 0; });
  const offset = failedDiagnostic(await validate(diagram), 'dataflow/node-below-area');
  const repaired = applyVerifiedRepair(diagram, offset, 'dataflow', 'optional-viewbox-height', changes);
  await diagramCheck(t, 'dataflow')(repaired, { legend: true });

  diagram.meta.viewBox[0] = 640;
  diagram.nodes.forEach(node => { node.height = 300; });
  const tooTall = await validate(diagram);
  const blocked = failedDiagnostic(tooTall, 'dataflow/node-below-area');
  assert.equal(blocked.evidence.requiredViewBoxFitsViewport, false);
  assert.ok(tooTall.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));
});

test('Dataflow verifies one width per overflowing node in a single repair', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = threeStageFlow();
  Object.assign(diagram.nodes[1], {
    width: 64, label: 'Transformation', sublabel: 'regional replication policy', tag: 'customer ownership policy',
  });
  Object.assign(diagram.nodes[2], { width: 64, label: 'GitHub job', brand: 'github' });
  const receipt = await validate(diagram);
  const affected = ['label', 'sublabel', 'tag'].map(field =>
    failedDiagnostic(receipt, `dataflow/node-${field}-overflow`));
  assert.deepEqual(affected.map(({ subject }) => subject.path), ['/nodes/1/label', '/nodes/1/sublabel', '/nodes/1/tag']);
  affected.push(failedDiagnostic(receipt, 'layout/brand-top-rail'));
  const [primary, ...extra] = receipt.diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
  assert.ok(primary);
  assert.deepEqual(extra, []);
  const repair = primary.evidence.verifiedRepair;
  assert.equal(repair.kind, 'optional-node-width');
  assert.deepEqual(repair.changes.map(({ op, path }) => [op, path]), [
    ['replace', '/nodes/1/width'], ['replace', '/nodes/2/width'],
  ]);
  for (const diagnostic of affected.filter(entry => entry !== primary)) {
    assert.equal(diagnostic.evidence.verifiedRepairAt, primary.subject.path);
  }
  const candidate = structuredClone(diagram);
  applyRepairChanges(candidate, repair.changes);
  assert.equal((await validate(candidate)).ok, true);
  await diagramCheck(t, 'dataflow')(candidate, { legend: true });

  diagram.nodes[2].tag = 'An exceptionally long context line that cannot fit inside this stage. '.repeat(4);
  const blocked = await validate(diagram);
  failedDiagnostic(blocked, 'dataflow/node-tag-overflow');
  assert.ok(blocked.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));
});

test('Dataflow verifies width alone for an authored canvas and checks showcase height', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const check = diagramCheck(t, 'dataflow');
  for (const height of [400, 490]) {
    const diagram = { ...threeStageFlow(), meta: { viewBox: [540, height] } };
    const stage = failedDiagnostic(await validate(diagram), 'dataflow/stage-canvas-width');
    assert.equal(stage.subject.path, '/meta/viewBox');
    assert.equal(stage.evidence.verifiedRepair?.kind, 'optional-viewbox-width');
    const [edit] = stage.evidence.verifiedRepair.changes;
    const [width, nextHeight] = edit.value;
    const floor = stage.evidence.requiredWidthPx;
    assert.deepEqual([edit.op, edit.path, nextHeight], ['replace', '/meta/viewBox', height]);
    if (height === 400) assert.equal(width, floor);
    else {
      assert.ok(width > floor);
      await check({ ...diagram, meta: { viewBox: [floor, height] } }, { viewportHeightIssues: 1 });
    }
    applyRepairChanges(diagram, [edit]);
    assert.equal((await validate(diagram)).ok, true);
    await check(diagram, { legend: true });

    diagram.meta.viewBox[0] = 540;
    diagram.nodes[1].height = 450;
    const blocked = await validate(diagram);
    failedDiagnostic(blocked, 'dataflow/node-below-area');
    assert.ok(blocked.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));
  }
});

test('Dataflow verifies node and canvas widths together, including the Showcase height retry', async t => {
  const validate = fastShowcase(t, 'dataflow');
  for (const height of [400, 490]) {
    const diagram = { ...threeStageFlow(), meta: { viewBox: [540, height] } };
    Object.assign(diagram.nodes[1], { width: 64, label: 'Transformation' });
    const receipt = await validate(diagram);
    const stage = failedDiagnostic(receipt, 'dataflow/stage-canvas-width');
    const repair = stage.evidence.verifiedRepair;
    assert.equal(repair?.kind, 'optional-node-and-canvas-width');
    assert.equal(receipt.diagnostics.filter(({ evidence }) => evidence.verifiedRepair).length, 1);
    const [nodeEdit, canvasEdit] = repair.changes;
    const floor = stage.evidence.requiredWidthPx;
    assert.deepEqual(nodeEdit, { op: 'replace', path: '/nodes/1/width', value: 81 });
    assert.deepEqual([canvasEdit.op, canvasEdit.path, canvasEdit.value[1]], ['replace', '/meta/viewBox', height]);
    if (height === 400) assert.equal(canvasEdit.value[0], floor);
    else assert.ok(canvasEdit.value[0] > floor);
    for (const issue of receipt.diagnostics.filter(issue => issue !== stage && issue.severity === 'error')) {
      assert.equal(issue.evidence.verifiedRepairAt, stage.subject.path);
    }
    const candidate = structuredClone(diagram);
    applyRepairChanges(candidate, repair.changes);
    assert.equal((await validate(candidate)).ok, true);

    diagram.nodes[1].height = 450;
    const blocked = await validate(diagram);
    failedDiagnostic(blocked, 'dataflow/node-below-area');
    assert.ok(blocked.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));
  }
});

test('Dataflow grows a canvas that would clip a widened rightmost node', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = { ...threeStageFlow(), meta: { viewBox: [638, 400] } };
  Object.assign(diagram.nodes[2], { width: 64, label: 'Quarterly customer reconciliation' });
  const receipt = await validate(diagram);
  const issue = failedDiagnostic(receipt, 'dataflow/node-label-overflow');
  assert.ok(receipt.diagnostics.every(({ code }) => code !== 'dataflow/stage-canvas-width'));
  const repair = issue.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-node-and-canvas-width');
  assert.deepEqual(repair.changes, [
    { op: 'replace', path: '/nodes/2/width', value: 199 },
    { op: 'replace', path: '/meta/viewBox', value: [654, 400] },
  ]);
  applyRepairChanges(diagram, repair.changes);
  assert.equal((await validate(diagram)).ok, true);

  const alreadyClippedRight = { ...threeStageFlow(), meta: { viewBox: [638, 400] } };
  Object.assign(alreadyClippedRight.nodes[1], { width: 64, label: 'Transformation' });
  alreadyClippedRight.nodes[2].width = 200;
  const clippedReceipt = await validate(alreadyClippedRight);
  const clippedPrimary = failedDiagnostic(clippedReceipt, 'dataflow/node-label-overflow');
  assert.equal(clippedPrimary.evidence.verifiedRepair?.kind, 'optional-node-and-canvas-width');
  applyRepairChanges(alreadyClippedRight, clippedPrimary.evidence.verifiedRepair.changes);
  assert.equal((await validate(alreadyClippedRight)).ok, true);

  const heightBound = { ...threeStageFlow(), meta: { viewBox: [638, 490] } };
  Object.assign(heightBound.nodes[1], { width: 64, label: 'Transformation' });
  const heightIssue = failedDiagnostic(await validate(heightBound), 'dataflow/node-label-overflow');
  assert.equal(heightIssue.evidence.verifiedRepair?.kind, 'optional-node-and-canvas-width');
  applyRepairChanges(heightBound, heightIssue.evidence.verifiedRepair.changes);
  assert.equal((await validate(heightBound)).ok, true);
});

test('Dataflow keeps the default width for a primary label that cannot fit its stage', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = threeStageFlow();
  const label = 'A'.repeat(84);
  diagram.nodes[1].label = label;
  const issue = failedDiagnostic(await validate(diagram), 'dataflow/node-label-overflow');
  assert.equal(issue.evidence.widthPx, 112);
  assert.equal(issue.evidence.verifiedRepair?.kind, 'optional-card-backed-label');
  applyRepairChanges(diagram, issue.evidence.verifiedRepair.changes);
  assert.deepEqual(diagram.cards[0].items, [label]);
  assert.equal((await validate(diagram)).ok, true);
});

test('Dataflow keeps width first, then verifies lossless card fallbacks for node text', async t => {
  const validate = fastShowcase(t, 'dataflow');
  for (const field of ['label', 'sublabel']) {
    const diagram = threeStageFlow();
    const node = diagram.nodes[1];
    node.width = 64;
    const code = `dataflow/node-${field}-overflow`;
    node[field] = field === 'label' ? 'Transform records' : 'Regional replication policy';
    const width = failedDiagnostic(await validate(diagram), code).evidence.verifiedRepair;
    assert.equal(width?.kind, 'optional-node-width');

    const detail = 'Quarterly cross-regional compliance reconciliation and settlement orchestration service'.repeat(2);
    const title = field === 'label' ? node.id : 'Café';
    if (field === 'sublabel') node.label = title;
    node[field] = detail;
    diagram.cards = [{ dot: 'cyan', title: 'Overview', items: ['Existing context'] }];
    const repair = failedDiagnostic(await validate(diagram), code).evidence.verifiedRepair;
    assert.equal(repair?.kind, `optional-card-backed-${field}`);
    assert.deepEqual(repair.changes, [
      field === 'label' ? { op: 'replace', path: '/nodes/1/label', value: node.id } : { op: 'remove', path: '/nodes/1/sublabel' },
      { op: 'add', path: '/cards/1', value: { dot: 'slate', title, items: [detail] } },
    ]);
    const candidate = structuredClone(diagram);
    applyRepairChanges(candidate, repair.changes);
    assert.deepEqual(candidate.flows, diagram.flows);
    assert.deepEqual(candidate.cards[0], diagram.cards[0]);
    assert.equal((await validate(candidate)).ok, true);

    const collidingTitle = ` ${title.normalize('NFD')} `;
    const collision = structuredClone(diagram);
    collision.cards[0].title = collidingTitle;
    assert.equal(failedDiagnostic(await validate(collision), code).evidence.verifiedRepair, undefined);
    const duplicate = structuredClone(diagram);
    duplicate.nodes[2].label = collidingTitle;
    assert.equal(failedDiagnostic(await validate(duplicate), code).evidence.verifiedRepair, undefined);

    diagram.flows[1].to = 'undeclared';
    const mixed = await validate(diagram);
    failedDiagnostic(mixed, 'dataflow/unknown-endpoint');
    assert.equal(failedDiagnostic(mixed, code).evidence.verifiedRepair, undefined);
  }
});

test('Dataflow verifies flow endpoint typos only when the complete scene passes', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const good = {
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('orders', 1, 0)],
    flows: [{ from: 'source', to: 'orders', label: 'Orders' }],
  };
  assert.equal((await validate(good)).ok, true);
  for (const [field, typo, id] of [['from', 'soucre', 'source'], ['to', 'ordres', 'orders']]) {
    const draft = structuredClone(good);
    draft.flows[0][field] = typo;
    const issue = failedDiagnostic(await validate(draft), 'dataflow/unknown-endpoint');
    const path = `/flows/0/${field}`;
    assert.equal(issue.subject.path, path);
    assert.deepEqual(issue.evidence.candidates, [id]);
    assert.equal(issue.evidence.verifiedNodeId, id);
    assert.equal(issue.supportedFixes.length, 1);
    assert.match(issue.supportedFixes[0], new RegExp(`^if .*, set ${path} to verified node id "${id}"$`));

    draft.nodes.push(flowNode('overlap', 1, 0));
    const broken = await validate(draft);
    failedDiagnostic(broken, 'dataflow/node-overlap');
    const blocked = failedDiagnostic(broken, 'dataflow/unknown-endpoint');
    assert.deepEqual(blocked.evidence.candidates, [id]);
    assert.equal(blocked.evidence.verifiedNodeId, undefined);
    assert.doesNotMatch(blocked.supportedFixes.join(' '), /verified node id/);
  }

  good.flows[0].to = 'benchmark-ghost-node';
  good.nodes.push(flowNode('overlap', 1, 0));
  const fallback = failedDiagnostic(await validate(good), 'dataflow/unknown-endpoint');
  assert.ok(fallback.evidence.candidates.length > 0);
  assert.doesNotMatch(fallback.supportedFixes.join(' '), /set \//);

  const retry = {
    stages,
    nodes: [flowNode('orders', 0, 0), flowNode('orders2', 1, 0)],
    flows: [{ from: 'orders', to: 'orders', label: 'Retry', fromSide: 'bottom', toSide: 'right', via: [[100, 224], [208, 224], [208, 157]] }],
  };
  assert.equal((await validate(retry)).ok, true);
  retry.flows[0].to = 'ordres';
  const selfIssue = failedDiagnostic(await validate(retry), 'dataflow/unknown-endpoint');
  assert.deepEqual(selfIssue.evidence.candidates, ['orders']);
  assert.equal(selfIssue.evidence.verifiedNodeId, 'orders');
});

test('Dataflow withholds a reference repair when the corrected scene is too tall for showcase', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    meta: { viewBox: [630, 765] }, stages,
    nodes: [flowNode('source', 0, 0), flowNode('orders', 1, 0)],
    flows: [{ from: 'source', to: 'orders', label: 'Orders' }],
  };
  await diagramCheck(t, 'dataflow')(diagram, { viewportHeightIssues: 1 });
  diagram.flows[0].to = 'ordres';
  const showcaseIssue = failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint');
  assert.deepEqual(showcaseIssue.evidence.candidates, ['orders']);
  assert.equal(showcaseIssue.evidence.verifiedNodeId, undefined);
  assert.doesNotMatch(showcaseIssue.supportedFixes.join(' '), /verified node id/);
  assert.equal(failedDiagnostic(await validate(diagram, 'standard'), 'dataflow/unknown-endpoint').evidence.verifiedNodeId, 'orders');
});

test('Dataflow verifies a repaired endpoint only when its authored label belongs to the new route', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages,
    nodes: [
      flowNode('source', 0, 0), flowNode('orders', 1, 0),
      flowNode('events', 0, 1), flowNode('archive', 1, 1),
    ],
    flows: [
      { from: 'source', to: 'orders', label: 'Orders' },
      { from: 'events', to: 'archive', label: 'Archive' },
    ],
  };
  const flow = diagram.flows[0];
  // The two routes run at y=157 and y=271. A label at y=243 is closer
  // to the second route, even though the rendered Dataflow passes showcase.
  for (const placement of [{ labelAt: [220, 243] }, { labelDy: 96 }]) {
    Object.assign(flow, placement);
    const repaired = await validate(diagram);
    assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
    flow.to = 'ordres';
    const issue = failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint');
    assert.deepEqual(issue.evidence.candidates, ['orders']);
    assert.equal(issue.evidence.verifiedNodeId, undefined);
    assert.doesNotMatch(issue.supportedFixes.join(' '), /set \/flows/);
    flow.to = 'orders';
    delete flow[Object.keys(placement)[0]];
  }
  flow.to = 'ordres';
  flow.labelAt = [220.25, 147.5];
  const issue = failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint');
  assert.equal(issue.evidence.verifiedNodeId, 'orders');

  flow.labelAt = [220, 157];
  assert.equal(failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint').evidence.verifiedNodeId, 'orders');

  flow.labelAt = [295, 157];
  assert.equal(failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint').evidence.verifiedNodeId, undefined);

  flow.via = [[220, 157], [220, 210]];
  flow.toSide = 'bottom';
  flow.labelAt = [220, 157];
  assert.equal(failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint').evidence.verifiedNodeId, undefined);
});

test('Dataflow withholds an endpoint repair when the new route competes for an existing pinned label', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages,
    nodes: [
      flowNode('source', 0, 0), flowNode('orders', 1, 0),
      flowNode('events', 0, 1), flowNode('archive', 1, 1),
    ],
    flows: [
      { from: 'source', to: 'orders', label: 'Orders' },
      { from: 'events', to: 'archive', label: 'Archive', labelAt: [220, 209] },
    ],
  };
  assert.equal((await validate(diagram)).ok, true);
  diagram.flows[0].to = 'ordres';
  const issue = failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint');
  assert.deepEqual(issue.evidence.candidates, ['orders']);
  assert.equal(issue.evidence.verifiedNodeId, undefined);
  assert.doesNotMatch(issue.supportedFixes.join(' '), /set \/flows/);

  diagram.flows[1].labelAt[1] = 261;
  assert.equal(failedDiagnostic(await validate(diagram), 'dataflow/unknown-endpoint').evidence.verifiedNodeId, 'orders');
});

test('Dataflow reports declared endpoint IDs when its repair search exceeds the scene limit', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const issue = failedDiagnostic(await validate({
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('orders', 1, 0)],
    flows: Array.from({ length: 199 }, () => ({ from: 'source', to: 'ordres', label: 'Orders' })),
  }), 'dataflow/unknown-endpoint');
  assert.deepEqual(issue.evidence.availableNodeIds, ['source', 'orders']);
  assert.equal(issue.evidence.repairSearchSkipped, 'scene-size-limit');
  assert.equal(issue.evidence.candidates, undefined);
  assert.equal(issue.evidence.verifiedNodeId, undefined);
  assert.doesNotMatch(issue.supportedFixes.join(' '), /set \//);
});

function stageRepair(receipt) {
  return receipt.diagnostics.find(diagnostic =>
    diagnostic.evidence.verifiedRepair?.kind === 'optional-stage-row-placement')?.evidence.verifiedRepair;
}

function applyStageRepair(diagram, repair) {
  const repaired = structuredClone(diagram);
  for (const { op, path: pointer, value } of repair.changes) {
    const match = pointer.match(/^\/nodes\/(\d+)\/row$/);
    assert.ok(match, pointer);
    const node = repaired.nodes[Number(match[1])];
    assert.equal(op, 'replace');
    assert.notEqual(node.row, undefined);
    assert.notEqual(node.row, value);
    node.row = value;
  }
  return repaired;
}

for (const variant of ['overlap', 'crossing']) {
  test(`Dataflow: exact stage-row patch clears ${variant} and preserves the authored flow`, async t => {
    const validate = fastShowcase(t, 'dataflow');
    const check = diagramCheck(t, 'dataflow');
    const diagramStages = [...stages];
    const nodes = [flowNode('source', 0, 0), flowNode('events', 0, 1),
      flowNode('store', 1, 1), flowNode('archive', 1, 0)];
    const flows = [
      { from: 'source', to: 'store', label: 'records', route: 'straight' },
      { from: 'events', to: 'archive', label: 'events', route: 'straight' },
    ];
    if (variant === 'overlap') {
      delete nodes[0].row;
      nodes[1].row = 2;
      nodes[2].row = 0;
      nodes[3].row = 2;
      nodes.push(flowNode('audit', 0, 2), flowNode('history', 1, 2));
      flows.splice(1, 1);
      delete flows[0].route;
    } else {
      diagramStages.push({ label: 'Output' });
      nodes.push(flowNode('display', 2, 4));
    }
    const diagram = { stages: diagramStages, nodes, flows };
    const receipt = await validate(diagram);
    failedDiagnostic(receipt, variant === 'overlap' ? 'dataflow/node-overlap' : 'composition/proper-crossing');
    const repair = stageRepair(receipt);
    assert.ok(repair, JSON.stringify(receipt.diagnostics));
    assert.equal(repair.scope, 'complete-dataflow-compile');
    const repaired = applyStageRepair(diagram, repair);
    if (variant === 'crossing') assert.equal(repaired.nodes.find(node => node.id === 'display').row, 4);
    const html = await check(repaired, { legend: true });
    for (const node of nodes) assert.ok(html.includes(`data-node-id="${node.id}"`));
    for (const flow of flows) assert.ok(html.includes(`data-edge-label="${flow.label}"`));

    const pinned = structuredClone(diagram);
    pinned.flows[0].via = [];
    assert.equal(stageRepair(await validate(pinned)), undefined);
  });
}

test('Dataflow: straight flows can get a verified target row swap', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages,
    nodes: [flowNode('a', 0, 0), flowNode('b', 0, 1), flowNode('d', 1, 0), flowNode('c', 1, 1)],
    flows: [
      { from: 'a', to: 'c', label: 'records', route: 'straight' },
      { from: 'b', to: 'd', label: 'events', route: 'straight' },
    ],
  };
  const receipt = await validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  assert.ok(repair.changes.length >= 1 && repair.changes.length <= 2, JSON.stringify(repair.changes));
  assert.deepEqual(repaired.flows, diagram.flows);
  await diagramCheck(t, 'dataflow')(repaired, { legend: true });
});

test('Dataflow: a stage-row swap cannot hide the end of a thick straight flow', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages: [{ label: 'Source' }, { label: 'Output' }],
    nodes: [flowNode('a', 0, 0), flowNode('b', 0, 1), flowNode('c', 1, 1, { type: 'backend' }),
      flowNode('d', 1, 0, { type: 'backend' })],
    flows: [
      { from: 'a', to: 'c', label: 'aaa', route: 'straight', width: 4 },
      { from: 'b', to: 'd', label: 'b', route: 'straight' },
    ],
  };
  const receipt = await validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  assert.equal(stageRepair(receipt), undefined);
});

test('Dataflow: a crossing repair keeps all eight rows in two disconnected stages', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const disconnected = [2, 3].flatMap(stage => [1, 2, 3, 4].map(row =>
    flowNode(`s${stage}n${row}`, stage, row)));
  const diagram = {
    stages: [...stages, { label: 'Archive' }, { label: 'Reports' }],
    nodes: [flowNode('source', 0, 0), flowNode('events', 0, 1),
      flowNode('store', 1, 1), flowNode('archive', 1, 0), ...disconnected],
    flows: [
      { from: 'source', to: 'store', label: 'records', route: 'straight' },
      { from: 'events', to: 'archive', label: 'events', route: 'straight' },
    ],
  };
  const receipt = await validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  assert.deepEqual(repaired.nodes.slice(4), disconnected);
  await diagramCheck(t, 'dataflow')(repaired, { legend: true });
});

test('Dataflow: a crossing repair can restore a whole stage from a ten-row candidate', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const sourceRows = [2, 3, 4, 0, 1];
  const targetRows = [3, 2, 1, 4, 0];
  const diagram = {
    stages,
    nodes: [sourceRows, targetRows].flatMap((rows, stage) => rows.map((row, index) =>
      flowNode(`s${stage}n${index}`, stage, row))),
    flows: [
      { from: 's0n0', to: 's1n0', label: 'records', route: 'straight' },
      { from: 's0n1', to: 's1n1', label: 'events', route: 'straight' },
    ],
  };
  const receipt = await validate(diagram);
  failedDiagnostic(receipt, 'composition/proper-crossing');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  const rowsAt = stage => repaired.nodes.filter(node => node.stage === stage).map(node => node.row);
  assert.ok([sourceRows, targetRows].some((rows, stage) => rowsAt(stage).every((row, index) => row === rows[index])),
    JSON.stringify(repair.changes));
  assert.deepEqual(rowsAt(0).slice(2), sourceRows.slice(2));
  assert.deepEqual(rowsAt(1).slice(2), targetRows.slice(2));
  await diagramCheck(t, 'dataflow')(repaired, { legend: true });
});

test('Dataflow: a stage-row repair preserves the pinned row in a disconnected stage', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const check = diagramCheck(t, 'dataflow');
  const diagram = {
    stages: [{ label: 'Inputs' }, { label: 'Processing' }, { label: 'Output' }],
    nodes: [flowNode('first', 0, 0), flowNode('second', 0, 0),
      flowNode('third', 1, 0, { type: 'backend' }), flowNode('fourth', 1, 0, { type: 'backend' }),
      flowNode('display', 2, 4, { type: 'backend' })],
    flows: [],
  };
  const receipt = await validate(diagram);
  failedDiagnostic(receipt, 'dataflow/node-overlap');
  const repair = stageRepair(receipt);
  assert.ok(repair, JSON.stringify(receipt.diagnostics));
  const repaired = applyStageRepair(diagram, repair);
  assert.equal(repaired.nodes[4].row, 4);
  assert.equal(repair.changes.length, 2);
  await check(repaired);
});

test('Dataflow: a local row move cannot verify a showcase canvas with a height warning', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const check = diagramCheck(t, 'dataflow');
  const diagram = {
    meta: { viewBox: [600, 700] }, stages, flows: [],
    nodes: [flowNode('short', 0, 0), flowNode('tall', 0, 0, { height: 100 })],
  };
  const issue = failedDiagnostic(await validate(diagram), 'dataflow/node-overlap');
  assert.equal(issue.supportedFixes.length, 0);
  assert.equal(issue.evidence.verifiedRepair, undefined);
  const standard = failedDiagnostic(await validate(diagram, 'standard'), 'dataflow/node-overlap');
  const exact = standard.supportedFixes.find(fix => fix.startsWith('set /nodes/'));
  assert.ok(exact);
  await check(applyExactFix(diagram, exact), { viewportHeightIssues: 1 });
});

test('Dataflow reports an explicit self-loop diagnostic instead of port-direction or length errors', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const cases = [
    { id: 'retry', from: 'source', to: 'source', label: 'Retry' },
    { id: 'retry', from: 'source', to: 'source', label: 'Retry', fromSide: 'left', toSide: 'right' },
    { id: 'retry', from: 'source', to: 'source', label: 'Retry', fromSide: 'top', toSide: 'top' },
    { id: 'retry', from: 'source', to: 'source', label: 'Retry', route: 'bottom-channel' },
    { id: 'retry', from: 'source', to: 'source', label: 'Retry', fromSide: 'bottom', toSide: 'right', via: [] },
    { id: 'retry', from: 'source', to: 'source', label: 'Retry', fromSide: 'bottom', toSide: 'right', via: [[100, 224], [100, 224]] },
  ];
  for (const profile of ['showcase', 'standard']) {
    for (const loop of cases) {
      const receipt = await validate({
        stages,
        nodes: [flowNode('source', 0, 0), flowNode('sink', 1, 0)],
        flows: [loop, { from: 'source', to: 'sink', label: 'Forward' }],
      }, profile);
      const issue = failedDiagnostic(receipt, 'dataflow/self-loop');
      assert.deepEqual(receipt.diagnostics.map(({ code }) => code), ['dataflow/self-loop']);
      assert.deepEqual(issue.subject, {
        diagramType: 'dataflow',
        collection: 'flows',
        index: 0,
        id: 'retry',
        from: 'source',
        to: 'source',
        path: '/flows/0',
      });
      assert.deepEqual(issue.evidence, { node: 'source' });
      assert.match(issue.message, /source/);
      assert.match(issue.message, /retry/);
      assert.equal(issue.supportedFixes.length, 4);
      const [cardless] = withoutCardRepairs([issue], 'diagram.svg');
      assert.equal(cardless.supportedFixes.length, 3);
      assert.ok(cardless.supportedFixes.some(fix => fix.includes('explicit via waypoints')));
      assert.ok(cardless.supportedFixes.some(fix => fix.includes('node sublabel')));
      assert.ok(cardless.supportedFixes.every(fix => !fix.includes('card')));
      assert.match(cardless.message, /node sublabel/);
      assert.doesNotMatch(cardless.message, /\bcard\b/);
    }
  }

  // Missing endpoints keep unknown-endpoint diagnostics rather than claiming a self-loop.
  const missing = await validate({
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('sink', 1, 0)],
    flows: [{ id: 'ghost', from: 'missing', to: 'missing', label: 'Retry' }],
  });
  assert.deepEqual(missing.diagnostics.map(({ code }) => code), ['dataflow/unknown-endpoint', 'dataflow/unknown-endpoint']);

  // Filtering a self-loop from downstream geometry checks preserves later flow indices.
  const mixed = await validate({
    stages,
    nodes: [flowNode('source', 0, 0), flowNode('sink', 1, 0)],
    flows: [
      { id: 'retry', from: 'source', to: 'source', label: 'Retry' },
      { id: 'forward', from: 'source', to: 'sink', label: 'Forward', fromSide: 'top', route: 'straight' },
    ],
  });
  assert.equal(failedDiagnostic(mixed, 'dataflow/self-loop').subject.index, 0);
  assert.equal(failedDiagnostic(mixed, 'clean-flow/endpoint-side-direction').subject.index, 1);
});
