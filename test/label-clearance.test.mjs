import { runCliInProcess, successfulStdout } from './helpers/cli.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-label-clearance-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let counter = 0;
const load = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
function find(node, predicate) {
  return [...(predicate(node) ? [node] : []), ...(node.childNodes || []).flatMap(child => find(child, predicate))];
}
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');
async function deliver(type, doc, quality = 'standard') {
  const id = ++counter;
  doc.meta = { ...doc.meta, output: `case-${id}.html`, quality_profile: quality };
  const input = path.join(tmp, `case-${id}.json`), output = path.join(tmp, `case-${id}.html`);
  fs.writeFileSync(input, JSON.stringify(doc));
  const receipt = JSON.parse(successfulStdout(await runCliInProcess(['deliver', type, input, output, '--quality', quality, '--json'])));
  assert.equal(receipt.ok, true);
  return parse(fs.readFileSync(output, 'utf8'));
}
function parts(page, id) {
  const group = find(page, n => attr(n, 'data-node-id') === id)[0];
  assert.ok(group, id);
  const label = find(group, n => n.tagName === 'text' && attr(n, 'data-node-label') !== undefined)[0];
  const rect = find(group, n => n.tagName === 'rect')[0];
  const sigil = find(group, n => attr(n, 'data-semantic-sigil') !== undefined)[0];
  const [x, y, scale] = attr(sigil, 'transform').match(/-?[\d.]+/g).map(Number);
  const badge = find(sigil, n => attr(n, 'class') === 'sigil-badge')[0];
  assert.ok(badge, 'the icon must stay on its tile');
  return { group, label, rect, icon: {
    x: x + scale * +attr(badge, 'x'), y: y + scale * +attr(badge, 'y'), size: scale * +attr(badge, 'width'),
  } };
}
function checkLabel(p, expected) {
  assert.equal(text(p.label), expected);
  assert.equal(attr(p.label, 'text-anchor'), 'start');
  const x = +attr(p.label, 'x'), font = +attr(p.label, 'font-size');
  const width = +attr(p.label, 'textLength') || expected.length * font * 0.6;
  const icon = p.icon;
  assert.ok(icon.x > +attr(p.rect, 'x') && x >= icon.x + icon.size + 2);
  assert.ok(Math.abs(icon.y + icon.size / 2 - +attr(p.rect, 'y') - +attr(p.rect, 'height') / 2) < 1e-6);
  assert.ok(width > 0 && x + width < +attr(p.rect, 'x') + +attr(p.rect, 'width'));
}
for (const quality of ['standard', 'showcase']) {
  test(`previously valid narrow dataflow still delivers with full text and sigil (${quality})`, async () => {
    const doc = load('examples/product-analytics.dataflow.json');
    const first = doc.nodes[0]; Object.assign(first, { label: 'Ingester', width: 50 });
    delete first.brand; delete first.sublabel; delete first.tag;
    const p = parts(await deliver('dataflow', doc, quality), first.id);
    checkLabel(p, 'Ingester');
    assert.equal(+attr(p.rect, 'width'), 50);
    assert.ok(p.icon.size >= 10 && p.icon.size < 24);
    assert.ok(+attr(p.label, 'font-size') >= 8);
  });
  test(`long stage header wraps without rejecting or losing text (${quality})`, async () => {
    const doc = load('examples/product-analytics.dataflow.json');
    const title = 'Stream Processing, Enrichment, and Deduplication'; doc.stages[0].label = title;
    const header = find(await deliver('dataflow', doc, quality), n => n.tagName === 'text' && text(n) === `01 / ${title}`)[0];
    assert.ok(header);
    const lines = find(header, n => n.tagName === 'tspan');
    assert.ok(lines.length >= 2);
    assert.ok(+attr(header, 'font-size') >= 7);
    assert.ok(+attr(header, 'y') + (lines.length - 1) * 11 < 128);
  });
}
for (const version of [1, 2]) {
  test(`workflow v${version} clears PromptScript without changing box width or shrinking text`, async () => {
    const doc = version === 1 ? load('../test/fixtures/v1-workflow-700x400.workflow.json') : load('examples/agent-tool-call.workflow.json');
    const first = doc.nodes[0]; Object.assign(first, { label: 'PromptScript', width: 92 });
    delete first.brand; delete first.sublabel; delete first.tag;
    const p = parts(await deliver('workflow', doc), first.id); checkLabel(p, 'PromptScript');
    assert.equal(+attr(p.rect, 'width'), 92);
    assert.equal(+attr(p.label, 'font-size'), 11);
  });
}
test('a short fixed box fits only the decorative sigil while retaining text and bounds', async () => {
  const doc = load('../test/fixtures/v1-workflow-700x400.workflow.json');
  const first = doc.nodes[0]; Object.assign(first, { label: 'PromptScript', width: 92, height: 32 });
  delete first.brand; delete first.sublabel; delete first.tag;
  const p = parts(await deliver('workflow', doc), first.id); checkLabel(p, 'PromptScript');
  assert.equal(+attr(p.rect, 'height'), 32); assert.equal(+attr(p.label, 'font-size'), 11);
  assert.ok(p.icon.size > 0);
});
test('lifecycle clears its badge and retains the step and text details', async () => {
  const doc = load('examples/agent-run.lifecycle.json');
  const first = doc.states[0]; Object.assign(first, { label: 'Prompt Compiler', step: '01', sublabel: 'context', tag: 'tag', icon: 'start' });
  delete first.brand;
  const p = parts(await deliver('lifecycle', doc), first.id); checkLabel(p, 'Prompt Compiler');
  for (const value of ['01', 'context', 'tag']) assert.ok(find(p.group, n => n.tagName === 'text' && text(n) === value).length);
});

test('mixed-script dataflow labels share baselines and only a constrained title stacks its context', async () => {
  const doc = load('examples/product-analytics.dataflow.json');
  const nodes = doc.nodes.filter(node => node.row === 0);
  const labels = ['S3', '网页收藏', '切换个人星标', 'Worker 核验读取请求'];
  nodes.forEach((node, i) => Object.assign(node, { label: labels[i], width: 112, sublabel: '详情', tag: undefined }));
  const page = await deliver('dataflow', doc);
  const positions = nodes.map(({ id, label }) => {
    const { group, rect, label: title } = parts(page, id);
    const subtitle = find(group, n => attr(n, 'data-detail') === 'context')[0];
    assert.equal(text(title), label);
    return [title, subtitle].map(row => [+attr(row, 'x') - +attr(rect, 'x'), +attr(row, 'y')]);
  });
  assert.equal(positions.length, labels.length);
  for (const position of positions.slice(0, -1)) assert.deepEqual(position, positions[0]);
  const [longTitle, context] = positions.at(-1);
  assert.deepEqual(longTitle, positions[0][0]);
  assert.equal(context[1], positions[0][1][1]);
  assert.ok(context[0] < longTitle[0]);
});
test('Chinese stage titles retain every character when wrapped', async () => {
  const doc = load('examples/product-analytics.dataflow.json');
  const title = '用户行为采集与事件清洗标准化处理以及后续数据分发'; doc.stages[0].label = title;
  assert.ok(find(await deliver('dataflow', doc), n => n.tagName === 'text' && text(n) === `01 / ${title}`).length);
});

test('an extreme title does not wrap into the node area', async () => {
  const doc = load('examples/product-analytics.dataflow.json');
  const title = 'Stream processing and enrichment '.repeat(12);
  doc.stages[0].label = title;
  const header = find(await deliver('dataflow', doc), n => n.tagName === 'text' && text(n) === `01 / ${title}`)[0];
  assert.ok(header);
  assert.equal(find(header, n => n.tagName === 'tspan').length, 0,
    'keep the compatible single line when the full title cannot fit above the nodes');
});
