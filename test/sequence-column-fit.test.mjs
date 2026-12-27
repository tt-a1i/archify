import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { textUnits } from '../archify/renderers/shared/utils.mjs';
import { minimumNodeTextWidth } from '../archify/renderers/shared/text-fit.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { diagramCheck } from './helpers/scene-repairs.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');

async function renderOutcome(doc, publicCli = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-column-fit-'));
  const input = path.join(tmp, 'input.json');
  const output = path.join(tmp, 'output.html');
  const renderDoc = structuredClone(doc);
  renderDoc.meta = { ...renderDoc.meta, output: 'sequence-column-fit.html' };
  fs.writeFileSync(input, JSON.stringify(renderDoc));
  try {
    const result = publicCli
      ? await runCliInProcess(['render', 'sequence', input, output])
      : await runRendererInProcess([path.join(skillRoot, 'renderers/sequence/render-sequence.mjs'), input, output]);
    if (result.status !== 0) return { code: result.status ?? 1, stderr: result.stderr, html: '' };
    return { code: 0, stderr: '', html: fs.readFileSync(output, 'utf8') };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function render(doc, publicCli = false) {
  const outcome = await renderOutcome(doc, publicCli);
  assert.equal(outcome.code, 0, outcome.stderr);
  return outcome.html;
}

function participantBoxes(html) {
  return [...html.matchAll(/<rect x="([\d.]+)" y="72" width="([\d.]+)" height="60"/g)]
    .map(([, x, width]) => ({ x: Number(x), width: Number(width) }))
    .filter((box, index, all) => all.findIndex((other) => other.x === box.x) === index)
    .sort((left, right) => left.x - right.x);
}

function wideSequence(columnFit) {
  const meta = { title: 'Column fit', viewBox: [1320, 620] };
  if (columnFit) meta.column_fit = columnFit;
  return {
    schema_version: 1,
    diagram_type: 'sequence',
    meta,
    participants: [
      { id: 'browser', type: 'frontend', label: 'Browser' },
      { id: 'gateway', type: 'backend', label: 'Gateway' },
      { id: 'idp', type: 'security', label: 'IdP' },
      { id: 'api', type: 'backend', label: 'API' },
      { id: 'store', type: 'database', label: 'Store' }
    ],
    messages: [
      { from: 'browser', to: 'gateway', y: 200, label: 'request' },
      { from: 'gateway', to: 'idp', y: 260, label: 'authorize' },
      { from: 'idp', to: 'api', y: 320, label: 'token' },
      { from: 'api', to: 'store', y: 380, label: 'read' }
    ]
  };
}

function twoParticipantSequence(meta) {
  return {
    meta,
    participants: [{ id: 'api', type: 'backend', label: 'API' }, { id: 'db', type: 'database', label: 'DB' }],
    messages: [{ id: 'request', label: 'Query', y: 190, from: 'api', to: 'db' }],
  };
}

test('Sequence prefers spread when it keeps the complete sublabel in place', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = twoParticipantSequence({ column_fit: 'fixed' });
  const detail = 'scheduled reconciliation job';
  diagram.participants[0].sublabel = detail;
  const issue = failedDiagnostic(await validate(diagram), 'sequence/participant-sublabel-overflow');
  assert.equal(issue.evidence.verifiedRepair?.kind, 'optional-column-fit');
  assert.deepEqual(issue.evidence.verifiedRepair.changes, [{ op: 'replace', path: '/meta/column_fit', value: 'spread' }]);
  const candidate = structuredClone(diagram);
  applyRepairChanges(candidate, issue.evidence.verifiedRepair.changes);
  assert.deepEqual(candidate.participants, diagram.participants);
  assert.deepEqual(candidate.messages, diagram.messages);
  assert.equal((await validate(candidate)).ok, true);
  assert.ok((await diagramCheck(t, 'sequence')(candidate, { legend: true })).includes(`>${detail}</text>`));
});

test('Sequence prefers spread over cards for fixed-column participant titles', async t => {
  const validate = fastShowcase(t, 'sequence');
  const check = diagramCheck(t, 'sequence');
  const label = 'Settlement processor';
  const sublabel = 'scheduled reconciliation job';
  for (const withSublabel of [false, true]) {
    const diagram = twoParticipantSequence({ column_fit: 'fixed' });
    Object.assign(diagram.participants[0], { label, ...(withSublabel && { sublabel }) });
    const receipt = await validate(diagram);
    const primary = failedDiagnostic(receipt, 'sequence/participant-label-overflow');
    assert.equal(primary.evidence.verifiedRepair?.kind, 'optional-column-fit');
    assert.equal(receipt.diagnostics.filter(({ evidence }) => evidence.verifiedRepair).length, 1);
    if (withSublabel) {
      const detail = failedDiagnostic(receipt, 'sequence/participant-sublabel-overflow');
      assert.equal(detail.evidence.verifiedRepairAt, primary.subject.path);
    }
    const changes = primary.evidence.verifiedRepair.changes;
    assert.deepEqual(changes, [{ op: 'replace', path: '/meta/column_fit', value: 'spread' }]);
    const candidate = structuredClone(diagram);
    applyRepairChanges(candidate, changes);
    assert.equal((await validate(candidate)).ok, true);
    const html = await check(candidate, { legend: true });
    assert.ok(html.includes(`>${label}</text>`));
    if (withSublabel) assert.ok(html.includes(`>${sublabel}</text>`));
  }

  const blocked = twoParticipantSequence({ column_fit: 'fixed' });
  blocked.participants[0].label = label;
  blocked.messages[0].to = 'undeclared';
  const issue = failedDiagnostic(await validate(blocked), 'sequence/participant-label-overflow');
  assert.equal(issue.evidence.verifiedRepair, undefined);

  const oversized = twoParticipantSequence({ column_fit: 'fixed' });
  oversized.participants[0].label = 'A'.repeat(87);
  const fallback = failedDiagnostic(await validate(oversized), 'sequence/participant-label-overflow').evidence.verifiedRepair;
  assert.equal(fallback?.kind, 'optional-card-backed-label');
  applyRepairChanges(oversized, fallback.changes);
  assert.equal((await validate(oversized)).ok, true);

  const branded = twoParticipantSequence({ column_fit: 'fixed' });
  Object.assign(branded.participants[0], { brand: 'github', label: 'GitHub actions', sublabel });
  const brandedReceipt = await validate(branded);
  const brandedPrimary = failedDiagnostic(brandedReceipt, 'sequence/participant-label-overflow');
  const brandedSibling = failedDiagnostic(brandedReceipt, 'sequence/participant-sublabel-overflow');
  assert.equal(brandedPrimary.evidence.verifiedRepair?.kind, 'optional-column-fit');
  assert.equal(brandedSibling.evidence.verifiedRepairAt, brandedPrimary.subject.path);
  applyRepairChanges(branded, brandedPrimary.evidence.verifiedRepair.changes);
  assert.equal((await validate(branded)).ok, true);
});

test('Sequence offers an exact detail card only for an unambiguous participant label', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = twoParticipantSequence({ column_fit: 'fixed' });
  const detail = '保留完整的請求內容與稽核條件，供日後重新對帳並核對服務紀錄。';
  Object.assign(diagram.participants[0], { label: 'Résumé API', sublabel: detail });
  const issue = failedDiagnostic(await validate(diagram), 'sequence/participant-sublabel-overflow');
  assert.equal(issue.evidence.verifiedRepair?.kind, 'optional-card-backed-sublabel');
  assert.deepEqual(issue.evidence.verifiedRepair.changes, [
    { op: 'remove', path: '/participants/0/sublabel' },
    { op: 'add', path: '/cards', value: [{ dot: 'slate', title: 'Résumé API', items: [detail] }] },
  ]);
  const candidate = structuredClone(diagram);
  applyRepairChanges(candidate, issue.evidence.verifiedRepair.changes);
  assert.equal((await validate(candidate)).ok, true);
  assert.ok((await diagramCheck(t, 'sequence')(candidate)).includes(detail));
  assert.deepEqual(candidate.messages, diagram.messages);

  const sameLabel = 'Re\u0301sume\u0301  API';
  for (const blocked of [
    { ...diagram, cards: [{ dot: 'slate', title: sameLabel, items: ['Existing detail'] }] },
    { ...diagram, participants: [diagram.participants[0], { ...diagram.participants[1], label: sameLabel }] },
    { ...diagram, messages: [{ ...diagram.messages[0], to: 'undeclared' }] },
  ]) {
    const receipt = await validate(blocked);
    failedDiagnostic(receipt, 'sequence/participant-sublabel-overflow');
    assert.ok(receipt.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));
  }
});

test('Sequence verifies pinned height with the original message timing and legend intact', async t => {
  const validate = fastShowcase(t, 'sequence');
  const diagram = twoParticipantSequence({ viewBox: [960, 480], locale: 'xx' });
  diagram.messages[0].y = 435;
  diagram.messages.push({ id: 'reply', from: 'db', to: 'api', label: 'Reply', y: 470, variant: 'return' });
  const receipt = await validate(diagram);
  const primary = failedDiagnostic(receipt, 'sequence/timeline-height');
  assert.ok(receipt.diagnostics.some(({ code }) => code === 'i18n/locale-fallback'));
  assert.equal(primary.evidence.verifiedRepair?.kind, 'optional-viewbox-height');
  assert.equal(receipt.diagnostics.filter(({ evidence }) => evidence.verifiedRepair).length, 1);
  const sibling = receipt.diagnostics.find(({ evidence }) => Number.isInteger(evidence.verifiedRepairIndex));
  assert.ok(sibling);
  assert.equal(receipt.diagnostics[sibling.evidence.verifiedRepairIndex], primary);
  assert.ok(sibling.supportedFixes[0].includes(`diagnostics[${sibling.evidence.verifiedRepairIndex}]`));
  const [change] = primary.evidence.verifiedRepair.changes;
  assert.deepEqual([change.op, change.path, change.value[0]], ['replace', '/meta/viewBox', 960]);
  assert.ok(change.value[1] > 480);
  const candidate = structuredClone(diagram);
  applyRepairChanges(candidate, [change]);
  assert.deepEqual(candidate.messages, diagram.messages);
  assert.equal((await validate(candidate)).ok, true);
  await diagramCheck(t, 'sequence')(candidate, { legend: true });

  diagram.messages[1].y = 1400;
  const blocked = await validate(diagram);
  failedDiagnostic(blocked, 'sequence/timeline-height');
  assert.ok(blocked.diagnostics.every(({ evidence }) => !evidence.verifiedRepair));

  const pinnedLegend = twoParticipantSequence({ viewBox: [960, 480], legend: { mode: 'auto' } });
  pinnedLegend.messages[0].y = 390;
  const legendIssue = failedDiagnostic(await validate(pinnedLegend), 'legend/vertical-overflow');
  const legendRepair = legendIssue.evidence.verifiedRepair;
  assert.equal(legendRepair?.kind, 'optional-viewbox-height');
  applyRepairChanges(pinnedLegend, legendRepair.changes);
  assert.equal((await validate(pinnedLegend)).ok, true);
  await diagramCheck(t, 'sequence')(pinnedLegend, { legend: true });
});

test('fixed column fit keeps the historical 108px gap regardless of viewBox width', async () => {
  const boxes = participantBoxes(await render(wideSequence('fixed')));
  assert.equal(boxes.length, 5);
  assert.deepEqual(boxes, [19, 127, 235, 343, 451].map(x => ({ x, width: 86 })));
  assert.equal(boxes[1].x - boxes[0].x, 108);
  assert.equal(boxes.at(-1).x + boxes.at(-1).width < 600, true,
    'fixed lanes stay packed on the left, leaving the wide canvas unused');
});

test('spread column fit uses the viewBox width and stays inside it', async () => {
  const boxes = participantBoxes(await render(wideSequence('spread')));
  assert.equal(boxes.length, 5);
  assert.ok(boxes[0].width > 86, 'participant boxes widen with the available room');
  assert.ok(boxes[1].x - boxes[0].x > 108, 'columns spread past the fixed gap');
  assert.equal(boxes[0].x, 62, 'first lane keeps the side margin');
  assert.ok(boxes.at(-1).x + boxes.at(-1).width <= 1320 - 40,
    'last lane stays inside the viewBox with the reserved margin');
});

test('an authored viewBox with unset column fit renders like explicit spread', async () => {
  assert.equal(await render(wideSequence()), await render(wideSequence('spread')));
});

const wideLabel = 'Payment Gateway Service';

function labelledSequence(columnFit) {
  const doc = wideSequence(columnFit);
  doc.participants[1].label = wideLabel;
  return doc;
}

test('a label the fixed box rejects fits the spread box on the same viewBox', async () => {
  const estimatedLabelW = textUnits(wideLabel) * 6.8;
  assert.ok(estimatedLabelW > 86 + 6, 'the fixture label must actually exceed the fixed box');

  const fixed = await renderOutcome(labelledSequence('fixed'));
  assert.notEqual(fixed.code, 0, 'the fixed box still rejects a label it cannot hold');
  assert.ok(fixed.stderr.includes(`Label "${wideLabel}"`), `expected the label in stderr:\n${fixed.stderr}`);
  assert.ok(fixed.stderr.includes('component "gateway" (86px)'), `expected the fixed box width in stderr:\n${fixed.stderr}`);

  const spread = await renderOutcome(labelledSequence('spread'));
  assert.equal(spread.code, 0, spread.stderr);
  const box = participantBoxes(spread.html)[1];
  assert.ok(estimatedLabelW <= box.width + 6, `label ~${estimatedLabelW}px must fit the ${box.width}px spread box`);
  assert.ok(spread.html.includes(`>${wideLabel}</text>`), 'the label renders unshortened');
});

test('the sublabel diagnostic reports the width in force, not the historical constant', async () => {
  const unrescuable = 'Payment authorization gateway detail text that stays far too long to shrink';
  const doc = wideSequence('spread');
  doc.participants[0].sublabel = unrescuable;

  const { code, stderr } = await renderOutcome(doc);
  assert.notEqual(code, 0, 'a sublabel past the legible minimum is still rejected');
  assert.match(stderr, /participant boxes are 190px for this viewBox width and 5 participants/);
  assert.doesNotMatch(stderr, /boxes are a fixed/, 'spread must not quote the fixed layout');
});

test('the authoring contract explains automatic spread and explicit geometry compatibility', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(skillRoot, 'schemas/sequence.schema.json'), 'utf8'));
  const description = schema.properties.meta.properties.column_fit.description;
  const skill = fs.readFileSync(path.join(skillRoot, 'references/authoring-defaults.md'), 'utf8');
  const rendererReadme = fs.readFileSync(path.join(skillRoot, 'renderers/sequence/README.md'), 'utf8');

  assert.match(description, /wide viewBox/);
  assert.match(description, /meaningful participant labels/);
  assert.match(description, /Defaults to spread whether or not meta\.viewBox is supplied/);
  assert.match(description, /Explicit fixed preserves the historical 86px boxes and 108px column gap/);
  assert.match(skill, /use `spread` when a wide viewBox leaves unused horizontal space or meaningful labels need width/);
  assert.match(rendererReadme, /Use `"spread"` when a wide/);
  assert.match(rendererReadme, /default to `meta\.column_fit: "spread"`, whether or not\s+`meta\.viewBox` is supplied/);
  assert.match(rendererReadme, /try `meta\.column_fit: "spread"` before shortening/);
});

test('message names use readable primary type with a plate wide enough for the same text', async () => {
  const doc = wideSequence('spread');
  doc.meta.quality_profile = 'showcase';
  const html = await render(doc);
  const match = html.match(/<rect x="[^"]+" y="[^"]+" width="([^"]+)" height="[^"]+" rx="3" class="c-mask"\/>\s*<text[^>]*font-size="([^"]+)"[^>]*>authorize<\/text>/);
  assert.ok(match, 'message and its plate are present');
  assert.ok(Number(match[2]) >= 11, 'primary message text should be at least 11 source px');
  assert.ok(Number(match[1]) >= 9 * 6.4 + 12, 'plate must fit the larger monospace text');
});


test('standard retains acceptance for parallel schema-v1 labels with legacy spacing', async () => {
  const doc = {
    schema_version: 1, diagram_type: 'sequence', meta: { title: 'Parallel requests' },
    participants: ['a', 'b', 'c', 'd'].map(id => ({ id, type: 'backend', label: id })),
    messages: [
      { from: 'a', to: 'b', y: 200, label: '123456789012345678901234567890123' },
      { from: 'c', to: 'd', y: 200, label: '123456789012345678901234567890123' },
    ],
  };
  const result = await renderOutcome(doc);
  assert.equal(result.code, 0);
  const plate = result.html.match(/<rect x="[^"]+" y="[^"]+" width="([^"]+)" height="([^"]+)" rx="3" class="c-mask"\/>\s*<text[^>]*font-size="([^"]+)"[^>]*>123456789012345678901234567890123<\/text>/);
  assert.ok(plate, 'legacy parallel message label is present');
  assert.equal(Number(plate[1]), textUnits(doc.messages[0].label) * 5.2 + 12);
  assert.equal(Number(plate[2]), 12);
  assert.equal(Number(plate[3]), 9);
});


test('seven participants fit an authored 820px frame with real card gutters', async () => {
  const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/async-job-roundtrip.sequence.json'), 'utf8'));
  assert.equal(doc.meta.column_fit, undefined);
  const original = structuredClone(doc);
  const html = await render(doc);
  const boxes = participantBoxes(html);
  assert.equal(boxes.length, 7);
  assert.equal(boxes[0].x, 62);
  assert.equal(boxes.at(-1).x + boxes.at(-1).width, 780);
  for (let i = 1; i < boxes.length; i++) {
    const gap = boxes[i].x - boxes[i - 1].x;
    assert.ok(gap < 108 && gap >= boxes[i - 1].width + 16);
  }
  assert.match(html, /viewBox="0 0 820 920"/);
  assert.deepEqual(doc, original, 'rendering never rewrites the authored input');
  assert.equal(html, await render({ ...doc, meta: { ...doc.meta, column_fit: 'spread' } }));
  const nodes = [...html.matchAll(/<g id="node-([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(nodes, doc.participants.map(participant => participant.id));
  const paths = [...html.matchAll(/data-composition-edge-from="([^"]+)" data-composition-edge-to="([^"]+)"[^>]* d="M ([\d.]+) ([\d.]+) L ([\d.]+) ([\d.]+)"/g)];
  assert.deepEqual(paths.map(match => [match[1], match[2], Number(match[4]), Number(match[6])]),
    doc.messages.map(message => [message.from, message.to, message.y, message.y]));
  for (const match of paths) assert.ok(Math.abs(Number(match[5]) - Number(match[3])) >= 60);
  for (const message of doc.messages) assert.ok(html.includes(`>${message.label}</text>`));
});

test('spread capacity still rejects an infeasible frame and unrescuable participant label', async () => {
  const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/async-job-roundtrip.sequence.json'), 'utf8'));
  doc.meta.viewBox[0] = 740;
  const narrow = await renderOutcome(doc);
  assert.notEqual(narrow.code, 0);
  assert.match(narrow.stderr, /Participants exceed viewBox width/);
  doc.meta.viewBox[0] = 820;
  doc.participants[0].label = 'A participant label far beyond the available frame capacity';
  const long = await renderOutcome(doc);
  assert.notEqual(long.code, 0);
  assert.ok(long.stderr.includes(`wider than component "${doc.participants[0].id}" (86px)`), long.stderr);
});


test('narrow authored canvases reduce only the spread left margin to retain feasible capacity', async () => {
  for (const [width, height, count, expectedLeft] of [[480, 620, 4, 48], [794, 920, 7, 56]]) {
    const doc = wideSequence();
    doc.meta.viewBox = [width, height];
    doc.participants = Array.from({ length: count }, (_, index) => ({ id: `p${index}`, type: 'backend', label: `P${index}` }));
    doc.messages = [{ from: 'p0', to: `p${count - 1}`, y: 200, label: 'request' }];
    const html = await render(doc, true);
    const boxes = participantBoxes(html);
    assert.equal(boxes.length, count);
    assert.equal(boxes[0].x, expectedLeft);
    assert.equal(boxes[0].width, 86);
    assert.equal(boxes.at(-1).x + boxes.at(-1).width, width - 40);
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].x - boxes[i - 1].x - boxes[i - 1].width >= 16);
    assert.match(html, new RegExp(`viewBox="0 0 ${width} ${height}"`));
    assert.equal(html, await render({ ...doc, meta: { ...doc.meta, column_fit: 'spread' } }, true));
    const fixedBoxes = participantBoxes(await render({ ...doc, meta: { ...doc.meta, column_fit: 'fixed' } }, true));
    assert.deepEqual(fixedBoxes, Array.from({ length: count }, (_, index) => ({ x: 19 + index * 108, width: 86 })));
  }
});


test('few-participant automatic spread packs below 920px when labels fit', async () => {
  for (const count of [2, 3]) {
    const doc = {
      schema_version: 1, diagram_type: 'sequence',
      meta: { title: `${count} participants`, quality_profile: 'showcase' },
      participants: Array.from({ length: count }, (_, index) => ({
        id: `p${index}`, type: 'backend', label: `P${index}`,
      })),
      messages: [{ id: 'm0', from: 'p0', to: `p${count - 1}`, y: 200, label: 'ping' }],
    };
    const html = await render(doc, true);
    const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
    assert.equal(width, 560, `${count}p should pack to 560, got ${width}`);
    assert.match(html, /data-sequence-column-fit="spread"/);
  }
  // Four participants retain the established 920px spread contract.
  const four = {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Four participants', quality_profile: 'showcase' },
    participants: Array.from({ length: 4 }, (_, index) => ({
      id: `p${index}`, type: 'backend', label: `P${index}`,
    })),
    messages: [{ id: 'm0', from: 'p0', to: 'p3', y: 200, label: 'ping' }],
  };
  const fourHtml = await render(four, true);
  assert.match(fourHtml, /viewBox="0 0 920 /);
});

function compactSequence() {
  return {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Complete timeline', quality_profile: 'showcase' },
    participants: [{ id: 'client', type: 'external', label: 'Client' }, { id: 'api', type: 'backend', label: 'API' }],
    messages: [{ id: 'request', from: 'client', to: 'api', y: 200, label: 'ping' }],
  };
}

test('compact automatic sequence includes full message and segment label footprints', async () => {
  for (const content of ['message', 'segment']) {
    const doc = compactSequence();
    const label = 'POST /api/v1/accounts/{accountId}/transactions/{transactionId}/settlement?include=balance,ledger';
    if (content === 'message') doc.messages[0].label = label;
    else doc.segments = [{ from: 160, to: 250, label }];
    const html = await render(doc, true);
    const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
    assert.ok(width > 560 && width < 920, `${content} should widen only enough to fit, got ${width}`);
    assert.ok(html.includes(label), 'full authored label remains in the SVG');
    if (content === 'message') {
      const boxes = participantBoxes(html);
      const center = (boxes[0].x + boxes[0].width / 2 + boxes[1].x + boxes[1].width / 2) / 2;
      const labelWidth = textUnits(label) * 6.6 + 12;
      assert.ok(center - labelWidth / 2 >= 0 && center + labelWidth / 2 <= width);
    } else assert.ok(56 + textUnits(label) * 5.2 + 14 <= width - 48);
  }
});

test('automatic spread widens for timeline labels even when eight headings already fit', async () => {
  const messageLabel = '向清算系统返回交易状态和手续费明细并附凭证';
  const segmentLabel = '付款确认后的余额预留与账目核对包括订单请求身份校验余额检查额度冻结重试与异常回滚支付结果发布审计记录生成以及最终向客户端返回支付凭证，并将交易结果推送到下游系统。';
  const doc = {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Settlement timeline', quality_profile: 'showcase' },
    participants: Array.from({ length: 8 }, (_, index) => ({
      id: `p${index}`, type: 'backend', label: `P${index}`, sublabel: 'Stage',
    })),
    messages: [{ id: 'request', from: 'p6', to: 'p7', y: 200, label: 'Process request' }],
  };
  const withMessage = structuredClone(doc);
  Object.assign(withMessage.messages[0], { label: messageLabel, change: 'added' });
  const withSegment = { ...doc, segments: [{ from: 160, to: 270, label: segmentLabel }] };
  for (const [candidate, fullLabel] of [[withMessage, messageLabel], [withSegment, segmentLabel]]) {
    const html = await render(candidate, true);
    const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
    assert.ok(width > 920 && width <= 1085, `readable canvas width: ${width}`);
    assert.ok(html.includes(fullLabel));
    assert.match(html, /<path[^>]*d="M [\d.]+ 200 L [\d.]+ 200"/);
    const authored = await renderOutcome({ ...candidate, meta: { ...candidate.meta, viewBox: [920, 480] } }, true);
    assert.notEqual(authored.code, 0, 'the authored canvas remains authoritative');
    assert.match(authored.stderr, /label-canvas-containment|exceeds the segment frame/);
  }
});

test('automatic timeline height includes late content when its legend is empty', async () => {
  for (const legend of [{ mode: 'hidden' }, { entries: { default: { visible: false } } }]) {
    const doc = compactSequence();
    doc.meta.legend = legend;
    doc.messages[0].y = 500;
    doc.messages[0].note = 'Complete note';
    doc.activations = [{ participant: 'api', from: 480, to: 530 }];
    doc.segments = [{ from: 160, to: 540, label: 'Phase' }];
    const html = await render(doc, true);
    const height = Number(html.match(/<svg viewBox="0 0 \d+ (\d+)"/)[1]);
    assert.ok(height >= 583 && height < 760, `late content should fit in a compact timeline, got ${height}`);
    assert.match(html, /Complete note/);
    assert.match(html, /data-composition-points="[^\"]*,500;/);
  }
});

test('eight participants fit the automatic 920px canvas with default and explicit spread', async () => {
  const doc = {
    schema_version: 1, diagram_type: 'sequence', meta: { title: 'Eight participants' },
    participants: Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, type: 'backend', label: `P${index}` })),
    messages: [{ from: 'p0', to: 'p7', y: 200, label: 'request' }],
  };
  const original = structuredClone(doc);
  const html = await render(doc, true);
  const boxes = participantBoxes(html);
  assert.equal(boxes.length, 8);
  assert.equal(boxes[0].x, 62);
  assert.equal(boxes.at(-1).x + boxes.at(-1).width, 880);
  for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].x - boxes[i - 1].x - boxes[i - 1].width >= 16);
  assert.match(html, /viewBox="0 0 920 327"/);
  assert.deepEqual(doc, original);
  assert.equal(html, await render({ ...doc, meta: { ...doc.meta, column_fit: 'spread' } }, true));
  const fixedBoxes = participantBoxes(await render({ ...doc, meta: { ...doc.meta, column_fit: 'fixed' } }, true));
  assert.deepEqual(fixedBoxes, Array.from({ length: 8 }, (_, index) => ({ x: 19 + index * 108, width: 86 })));
});
for (const count of [9, 10]) {
  test(`an automatic showcase canvas fits ${count} participant headers`, async () => {
    const doc = {
      schema_version: 1, diagram_type: 'sequence',
      meta: { title: 'Event delivery', quality_profile: 'showcase' },
      participants: ['Client', 'Gateway', 'Cache', 'Store', 'Audit', 'Queue', 'Service', 'Worker', 'Replica', 'Agent']
        .slice(0, count).map((label, i) => ({ id: `p${i}`, type: 'backend', label })),
      messages: [{ from: 'p0', to: 'p1', label: 'Request', y: 200 }, { from: 'p1', to: `p${count - 1}`, label: 'Authorize', y: 260 }],
    };
    const html = await render(doc);
    const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
    const boxes = participantBoxes(html);
    assert.ok(width >= 80 + count * 86 + (count - 1) * 16 && width <= 1085, `canvas width ${width}`);
    assert.equal(boxes.length, count);
    assert.ok(boxes[0].x >= 40 && boxes.at(-1).x + boxes.at(-1).width <= width - 40);
    for (let i = 1; i < boxes.length; i++) {
      assert.ok(boxes[i].x - boxes[i - 1].x - boxes[i - 1].width >= 16);
    }
    for (const { label } of doc.participants) assert.ok(html.includes(`>${label}</text>`), label);
  });
}

test('a dense participant row can grow with its fonts but respects a supplied width', async () => {
  const doc = {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Event delivery', quality_profile: 'showcase' },
    participants: Array.from({ length: 12 }, (_, index) => ({
      id: `p${index}`, type: 'backend', label: `Step ${index}`, sublabel: index === 6 ? 'Customer records' : 'context',
    })),
    messages: [{ from: 'p0', to: 'p11', label: 'Send', y: 200 }],
  };
  const html = await render(doc);
  const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
  const boxes = participantBoxes(html);
  assert.equal(boxes.length, doc.participants.length);
  assert.ok(boxes[0].x >= 40 && boxes.at(-1).x + boxes.at(-1).width <= width - 40);
  for (const [index, box] of boxes.entries()) {
    if (index) assert.ok(box.x - boxes[index - 1].x - boxes[index - 1].width >= 16);
    const { label, sublabel } = doc.participants[index];
    for (const text of [label, sublabel]) {
      const font = Number(html.match(new RegExp(`font-size="([\\d.]+)"[^>]*>${text}</text>`))[1]);
      assert.ok(font * 930 / width >= 6);
      assert.ok(minimumNodeTextWidth(text, font) <= box.width - 8);
    }
  }
  const pinned = await renderOutcome({ ...doc, meta: { ...doc.meta, viewBox: [1085, 640] } });
  assert.notEqual(pinned.code, 0);
  assert.match(pinned.stderr, /Participants exceed viewBox width/);
});

// The Viewer fit declaration is independent of fixed/spread column geometry.
test('automatic sequence declares width-first fit; authored viewBox does not', async () => {
  for (const columnFit of [undefined, 'fixed', 'spread']) {
    const doc = wideSequence(columnFit);
    delete doc.meta.viewBox;
    const root = (await render(doc)).match(/<svg\b[^>]*>/)?.[0];
    assert.match(root, /data-reader-fit="width-first"/);
    assert.match(root, new RegExp(`data-sequence-column-fit="${columnFit || 'spread'}"`));
    const authoredRoot = (await render(wideSequence(columnFit))).match(/<svg\b[^>]*>/)?.[0];
    assert.doesNotMatch(authoredRoot, /data-reader-fit=/);
  }
});

test('automatic spread canvas widens for participant labels up to the readable width', async () => {
  const participant = (id, label) => ({ id, type: 'backend', label });
  const doc = {
    schema_version: 1,
    diagram_type: 'sequence',
    meta: { title: 'Automatic width', quality_profile: 'showcase' },
    participants: [
      participant('a', 'Web UI'), participant('b', 'Orchestrator'), participant('c', 'team CLI'), participant('d', 'Runtime'),
      participant('e', 'Team operations'), participant('f', 'SQLite'), participant('g', 'Stdin queue'), participant('h', 'Worker'),
    ],
    messages: [{ from: 'a', to: 'h', label: 'send', y: 180 }],
  };
  const html = await render(doc);
  const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
  assert.ok(width > 920 && width <= 1085, String(width));
  for (const box of participantBoxes(html)) assert.ok(box.width + 6 >= textUnits('Team operations') * 6.8, JSON.stringify(box));

  doc.participants[6].label = 'Stdin dispatcher queue';
  const requiredBox = Math.ceil(textUnits(doc.participants[6].label) * 6.8 - 6);
  assert.ok(8 * requiredBox + 7 * 16 + 80 > 1085,
    'even the entire bounded row cannot hold these uniform boxes with real gutters and margins');
  const crowded = await renderOutcome(doc);
  assert.notEqual(crowded.code, 0);
  assert.match(crowded.stderr, /shorten it to at most \d+ text units[^]*keep meta\.viewBox omitted/);
});

function sevenParticipantCapacity() {
  return {
    schema_version: 1, diagram_type: 'sequence',
    meta: { title: 'Seven participant capacity', quality_profile: 'showcase' },
    participants: Array.from({ length: 7 }, (_, index) => ({
      id: `p${index}`, type: 'backend',
      label: index === 0 ? 'ParticipantEndpoint' : index === 6 ? '中文参与者终端接口' : `P${index}`,
      sublabel: index === 6 ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZab' : `context ${index}`,
      ...(index === 2 ? { brand: 'redis' } : {}),
    })),
    messages: [{ id: 'send', from: 'p0', to: 'p6', y: 200, label: 'send' }],
  };
}

test('automatic spread uses feasible header capacity without losing endpoint text or sublabel readability', async () => {
  const doc = sevenParticipantCapacity();
  const original = JSON.stringify(doc);
  const html = await render(doc, true);
  const boxes = participantBoxes(html);
  const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
  assert.equal(boxes.length, doc.participants.length);
  assert.ok(width <= 1085);
  assert.ok(boxes[0].x >= 40 && boxes.at(-1).x + boxes.at(-1).width <= width - 40);
  for (let index = 0; index < boxes.length; index++) {
    const box = boxes[index];
    const participant = doc.participants[index];
    assert.ok(box.width >= 86 && box.width <= 190);
    assert.ok(textUnits(participant.label) * 6.8 <= box.width + 6);
    if (index) assert.ok(box.x - boxes[index - 1].x - boxes[index - 1].width >= 16);
    assert.ok(html.includes(`>${participant.label}</text>`));
    const sublabel = html.match(new RegExp(`font-size="([\\d.]+)"[^>]*>${participant.sublabel}</text>`));
    assert.ok(sublabel, participant.sublabel);
    const font = Number(sublabel[1]);
    assert.ok(font * Math.min(1, 930 / width) >= 6);
    assert.ok(minimumNodeTextWidth(participant.sublabel, font) <= box.width - 8);
  }
  assert.match(html, /data-brand-mark="redis"/);
  assert.deepEqual([...html.matchAll(/<g id="node-([^"]+)"/g)].map(match => match[1]), doc.participants.map(p => p.id));
  assert.equal(JSON.stringify(doc), original, 'rendering preserves all authored content');
  assert.equal(html, await render({ ...doc, meta: { ...doc.meta, column_fit: 'spread' } }, true));
});

test('feasible automatic header fallback preserves authored viewBox and fixed rejection', async () => {
  const doc = sevenParticipantCapacity();
  const authored = await renderOutcome({ ...doc, meta: { ...doc.meta, viewBox: [1085, 620] } }, true);
  assert.notEqual(authored.code, 0);
  assert.match(authored.stderr, /wider than component "p0" \(113px\)/);
  const fixed = await renderOutcome({ ...doc, meta: { ...doc.meta, column_fit: 'fixed' } }, true);
  assert.notEqual(fixed.code, 0);
  assert.match(fixed.stderr, /participant boxes are 86px/);
});

test('automatic header fallback retains failure when actual sublabel or brand rail cannot fit', async () => {
  const sublabel = sevenParticipantCapacity();
  sublabel.participants[6].sublabel += 'c';
  const outcome = await renderOutcome(sublabel, true);
  assert.notEqual(outcome.code, 0);
  assert.match(outcome.stderr, /7px minimum that stays readable on this 1085px canvas/);
  assert.match(outcome.stderr, /participant boxes are 113px/);
  const standard = structuredClone(sublabel);
  standard.meta.quality_profile = 'standard';
  assert.equal((await renderOutcome(standard, true)).code, 0, 'standard retains its historical 6px minimum');

  const branded = sevenParticipantCapacity();
  branded.participants[0].brand = 'redis';
  const brandOutcome = await renderOutcome(branded, true);
  assert.notEqual(brandOutcome.code, 0);
  assert.match(brandOutcome.stderr, /Participant "p0" brand top rail/);
  assert.match(brandOutcome.stderr, /participant boxes are 113px/);
});

test('automatic header fallback wraps boundary notes before height while preserving timeline y and real collisions', async () => {
  const doc = sevenParticipantCapacity();
  const token = `${'x'.repeat(25)}文`;
  doc.messages[0].y = 700;
  doc.messages[0].note = token;
  doc.segments = [{ from: 160, to: 720, label: 'Phase' }];
  doc.activations = [{ participant: 'p2', from: 680, to: 710 }];
  const original = JSON.stringify(doc);
  const html = await render(doc, true);
  const boxes = participantBoxes(html);
  const lanes = boxes.map(box => box.x + box.width / 2);
  const note = html.match(/<text data-detail="context" x="([\d.]+)" y="([\d.]+)"[^>]*>(.*?)<\/text>/);
  assert.ok(note);
  const lines = [...note[3].matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map(match => match[1]);
  assert.ok(lines.length > 1, 'the note crosses the final gap wrapping boundary');
  assert.equal(lines.join(''), token);
  assert.equal(Number(note[1]), lanes[0] + 19);
  assert.equal(Number(note[2]), doc.messages[0].y + 18);
  for (const line of lines) assert.ok(Number(note[1]) + minimumNodeTextWidth(line, 7) <= lanes[1] - 11);
  const height = Number(html.match(/<svg viewBox="0 0 \d+ (\d+)"/)[1]);
  assert.ok(height - 65 >= Number(note[2]) + (lines.length - 1) * 11 + 4);
  assert.match(html, /data-composition-points="[^\"]*,700;/);
  assert.match(html, /y="680" width="10" height="30"/);
  assert.match(html, /y="160"[^>]*height="560"/);
  assert.equal(JSON.stringify(doc), original);

  doc.messages.push({ id: 'reply', from: 'p1', to: 'p0', y: 730, label: 'reply' });
  const collision = await renderOutcome(doc, true);
  assert.notEqual(collision.code, 0);
  assert.match(collision.stderr, /Note on message "send"[^]*reaches message "reply" at y=730/);
});

test('a widened automatic canvas reports sublabels at the size that stays readable there', async () => {
  const participant = (id, label, sublabel) => ({ id, type: 'backend', label, ...(sublabel ? { sublabel } : {}) });
  const doc = {
    schema_version: 1,
    diagram_type: 'sequence',
    meta: { title: 'Readable sublabel', quality_profile: 'showcase' },
    participants: [
      participant('a', 'Web UI'), participant('b', 'Orchestrator'), participant('c', 'team CLI'), participant('d', 'Runtime'),
      participant('e', 'Team operations'), participant('f', 'SQLite'), participant('g', 'Stdin queue', 'tmp 或 reports/review'), participant('h', 'Worker'),
    ],
    messages: [{ from: 'a', to: 'h', label: 'send', y: 180 }],
  };
  const outcome = await renderOutcome(doc);
  assert.notEqual(outcome.code, 0);
  assert.match(outcome.stderr, /Sublabel "tmp 或 reports\/review" needs ~\d+px at the [\d.]+px minimum that stays readable on this \d+px canvas/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-sequence-diagnostic-'));
  try {
    const input = path.join(tmp, 'input.json');
    fs.writeFileSync(input, JSON.stringify({ ...doc, meta: { ...doc.meta, output: 'sequence.html' } }));
    const result = await runCliInProcess(['validate', 'sequence', input, '--json']);
    assert.notEqual(result.status, 0);
    const diagnostic = JSON.parse(result.stdout).diagnostics.find(entry => entry.code === 'sequence/participant-sublabel-overflow');
    assert.equal(diagnostic.subject.nodeId, 'g');
    assert.equal(diagnostic.subject.path, '/participants/6/sublabel');
    assert.ok(diagnostic.evidence.requiredWidth > diagnostic.evidence.availableWidth);
    assert.ok(diagnostic.evidence.minimumFontPx > 6);
    assert.ok(diagnostic.supportedFixes.some(fix => /preserving its role or protocol/u.test(fix)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('standard fixed authored canvases retain accepted sublabel fitting', async () => {
  const doc = wideSequence('fixed');
  doc.meta.quality_profile = 'standard';
  doc.participants[0].sublabel = 'ABCDEFGHIJKLMNOPQRST';
  const html = await render(doc, true);
  assert.match(html, /font-size="6\.5"[^>]*>ABCDEFGHIJKLMNOPQRST<\/text>/);
  assert.deepEqual(participantBoxes(html), [19, 127, 235, 343, 451].map(x => ({ x, width: 86 })));
});

test('wide authored canvases retain the preferred sublabel font size', async () => {
  for (const columnFit of ['fixed', 'spread']) {
    const doc = wideSequence(columnFit);
    doc.meta.quality_profile = 'standard';
    doc.meta.viewBox = [3000, 760];
    doc.participants[0].sublabel = 'DB';
    assert.match(await render(doc, true), /class="t-muted" font-size="7"[^>]*>DB<\/text>/);
  }
});

test('automatic showcase spread retains a readable sublabel font after widening', async () => {
  const doc = {
    schema_version: 1, diagram_type: 'sequence', meta: { title: 'Readable automatic width', quality_profile: 'showcase' },
    participants: Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, type: 'backend', label: 'Team operations', sublabel: 'context' })),
    messages: [{ from: 'p0', to: 'p7', label: 'send', y: 180 }],
  };
  const html = await render(doc, true);
  const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
  assert.ok(width > 920 && width <= 1085, String(width));
  const fonts = [...html.matchAll(/font-size="([\d.]+)"[^>]*>context<\/text>/g)].map(match => Number(match[1]));
  assert.ok(fonts.length >= 8);
  for (const font of fonts) assert.ok(font * Math.min(1, 930 / width) >= 6, `${font}px on ${width}px canvas`);
});

test('standard sequence preserves verified endpoint repairs when its implicit legend stays hidden', async t => {
  const receipt = await fastShowcase(t, 'sequence')({
    meta: { viewBox: [960, 480] },
    participants: [
      { id: 'client', type: 'frontend', label: 'Client' },
      { id: 'database', type: 'database', label: 'Database' },
    ],
    messages: [{ from: 'client', to: 'databsae', label: 'Query', y: 390 }],
  }, 'standard');
  const issue = failedDiagnostic(receipt, 'sequence/unknown-endpoint');
  assert.equal(issue.evidence.verifiedNodeId, 'database');
});

test('sequence message label mask paints before the arrow and clears the arrowhead band', async () => {
  for (const [profile, minGap] of [['showcase', 6], ['standard', 8]]) {
    const html = await render({
      schema_version: 1,
      diagram_type: 'sequence',
      meta: { title: `Arrowhead clearance (${profile})`, quality_profile: profile },
      participants: [
        { id: 'client', type: 'frontend', label: 'Web Client' },
        { id: 'api', type: 'backend', label: 'API Gateway' },
      ],
      messages: [
        { id: 'm1', from: 'client', to: 'api', y: 180, variant: 'emphasis', label: 'startAgent(workspace, agentId)' },
        { id: 'm2', from: 'api', to: 'client', y: 230, variant: 'return', label: '200 OK with streaming snapshot' },
      ],
    }, true);
    for (const [id, messageY] of [['m1', 180], ['m2', 230]]) {
      const group = html.match(new RegExp(`<g[^>]*data-edge-id="${id}"[^>]*>[\\s\\S]*?<\\/g>\\s*<\\/g>`))?.[0];
      assert.ok(group, `${profile}/${id}: message group must exist`);
      const maskIdx = group.indexOf('class="c-mask"');
      const pathIdx = group.indexOf('<path ');
      assert.ok(maskIdx > 0 && pathIdx > maskIdx, `${profile}/${id}: label mask must paint before arrow path`);
      const rect = group.match(/<rect x="[^"]+" y="([\d.]+)" width="[^"]+" height="([\d.]+)" rx="3" class="c-mask"\/>/);
      assert.ok(rect, `${profile}/${id}: label mask rect must exist`);
      const bottom = Number(rect[1]) + Number(rect[2]);
      assert.ok(bottom <= messageY - minGap, `${profile}/${id}: mask bottom ${bottom} encroaches arrowhead at y=${messageY}`);
    }
    assert.match(html, /<marker id="arrowhead-emphasis" markerUnits="userSpaceOnUse" viewBox="0 0 10 7" markerWidth="13" markerHeight="9\.1"/);
    assert.match(html, /data-edge-id="m1"[\s\S]*?stroke-linecap="round" marker-start="url\(#edge-port-emphasis\)" marker-end="url\(#arrowhead-emphasis\)"/);
    const returnGroup = html.match(/<g[^>]*data-edge-id="m2"[^>]*>[\s\S]*?<\/g>\s*<\/g>/)?.[0] || '';
    assert.match(returnGroup, /stroke-linecap="round" stroke-dasharray="4,4" marker-end="url\(#arrowhead\)"/);
    assert.ok(!returnGroup.includes('marker-start='), `${profile}: return arrows should omit departure port dots`);
  }
});
