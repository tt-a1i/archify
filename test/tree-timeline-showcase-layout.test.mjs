import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findChrome, runVisualCheck } from '../archify/bin/visual-check.mjs';
import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { clearTimelineStems, compileTimeline } from '../archify/renderers/timeline/render-timeline.mjs';
import { compileTree } from '../archify/renderers/tree/render-tree.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const template = fs.readFileSync(new URL('../archify/assets/template.html', import.meta.url), 'utf8');
const branches = [
  ['onboarding', 'Merchant onboarding', '商戶服務開通', 'review', 'Review merchant identity', '查核申請商戶及實際受益人身分', 'activate', 'Activate live processing', '啟用商戶正式付款服務'],
  ['acceptance', 'Payment acceptance', '付款受理作業', 'authorize', 'Resolve authorization declines', '查明信用卡交易授權失敗原因', 'capture', 'Recover delayed captures', '補登延遲入帳的付款交易'],
  ['fraud', 'Fraud controls', '防制付款詐欺', 'block', 'Suspend suspicious merchant', '暫停異常可疑的商戶收款資格', 'allow', 'Release reviewed payments', '解除已完成風險審查的交易'],
  ['disputes', 'Disputes and refunds', '爭議與退款處理', 'evidence', 'Submit chargeback evidence', '提交信用卡交易爭議佐證資料', 'refund', 'Correct duplicate refunds', '更正重複退款的商戶帳目'],
  ['settlement', 'Settlement and payout', '付款結算及撥款', 'settle', 'Reconcile settlement totals', '比對商戶結算金額與銀行明細', 'retry', 'Retry returned bank transfer', '重試銀行退回的商戶撥款'],
  ['reporting', 'Financial reporting', '財務報表製作', 'export', 'Publish merchant statements', '發布商戶對帳單及交易明細', 'close', 'Close monthly ledger', '結算商戶應付的月底帳目'],
  ['compliance', 'Compliance operations', '法規遵循作業', 'list', 'Resolve sanctions screening', '審查商戶制裁名單比對結果', 'hold', 'Apply regulatory payment holds', '依主管機關要求暫停付款'],
];

function operationsTree(zh = false) {
  const text = (en, chinese) => zh ? chinese : en;
  const root = { id: 'operations', label: text('Payment operations', '商戶付款營運管理手冊'),
    sublabel: text('Playbooks by owning team', '依負責團隊查閱各項作業流程') };
  return {
    schema_version: 1, diagram_type: 'tree',
    meta: { title: text('Payment operations playbooks', '商戶付款營運管理手冊'),
      quality_profile: 'showcase', ...(zh ? { locale: 'zh-TW' } : {}) },
    nodes: [root, ...branches.flatMap(([id, en, chinese, first, firstEn, firstZh, second, secondEn, secondZh]) => [
      { id, label: text(en, chinese), parent: root.id },
      { id: first, label: text(firstEn, firstZh), parent: id },
      { id: second, label: text(secondEn, secondZh), parent: id },
    ])],
  };
}

function renderTree(doc, compiled = compileTree(doc)) {
  return renderDiagramHtml({ template, diagramType: 'tree', meta: doc.meta, diagram: doc, svg: compiled.renderSvg() });
}

const overlap = (a, a2, b, b2) => Math.max(a, b) < Math.min(a2, b2);

function assertNoOverlaps(boxes) {
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      assert.ok(!(overlap(a.x, a.x + a.width, b.x, b.x + b.width)
        && overlap(a.y, a.y + a.height, b.y, b.y + b.height)), `${a.id} overlaps ${b.id}`);
    }
  }
}

function assertClearRoutes({ nodes, edges }) {
  for (const { from, to, points } of edges) {
    for (const { id, x, y, width, height } of nodes) {
      if (id === from || id === to) continue;
      for (const [i, [x1, y1]] of points.slice(1).entries()) {
        const [x0, y0] = points[i];
        assert.ok(x0 === x1 || y0 === y1, `${from} -> ${to} must be orthogonal`);
        const intrusion = x0 === x1
          ? x < x0 && x0 < x + width && overlap(Math.min(y0, y1), Math.max(y0, y1), y, y + height)
          : y < y0 && y0 < y + height && overlap(Math.min(x0, x1), Math.max(x0, x1), x, x + width);
        assert.equal(intrusion, false, `${from} -> ${to} crosses ${id}`);
      }
    }
  }
}

function assertSiblingOrder(doc, nodes) {
  const placed = new Map(nodes.map(node => [node.id, node]));
  const priorSibling = new Map();
  for (const { id, parent } of doc.nodes) {
    const a = priorSibling.get(parent);
    const b = placed.get(id);
    if (a) assert.ok(a.x < b.x || (a.x === b.x && a.y < b.y), `${a.id} must precede ${id}`);
    priorSibling.set(parent, b);
  }
}

const treeCases = [['payment-operations', false], ['merchant-operations-zh', true]];

for (const [name, zh] of treeCases) {
  test(`${name} clears the 6 px Showcase floor with readable and unobstructed sibling order`, () => {
    const doc = operationsTree(zh);
    const standard = compileTree(doc, { qualityProfile: 'standard' });
    const showcase = compileTree(doc);
    const before = standard.buildLayoutReport();
    const after = showcase.buildLayoutReport();
    const { composition: { desktopReadability: original } } = checkRenderOutputHtml(renderTree(doc, standard));
    const upgraded = checkRenderOutputHtml(renderTree(doc, showcase));
    assert.equal(original.hardFloorMet, false);
    assert.equal(upgraded.ok, true, JSON.stringify(upgraded.composition.issues));
    assert.equal(upgraded.composition.desktopReadability.hardFloorMet, true);
    assert.ok(after.viewBox[0] < before.viewBox[0]);
    const topology = ({ nodes, edges }) => ({
      nodes: nodes.map(({ id, parent, depth }) => [id, parent, depth]),
      edges: edges.map(({ from, to }) => [from, to]),
    });
    assert.deepEqual(topology(after), topology(before));
    assert.equal(before.nodes.filter(node => node.stacked).length, 0);
    assert.ok(after.nodes.some(node => node.stacked));
    assertNoOverlaps(after.nodes);
    assertClearRoutes(after);
    assertSiblingOrder(doc, after.nodes);
  });
}

test('Tree retains its authored viewBox, gapX and rightward direction', () => {
  function layoutForBothProfiles(doc) {
    const report = compileTree(doc).buildLayoutReport();
    assert.deepEqual(report, compileTree(doc, { qualityProfile: 'standard' }).buildLayoutReport());
    assert.ok(report.nodes.every(node => !node.stacked));
    return report;
  }

  const fixed = operationsTree();
  const authoredViewBox = [2900, 420];
  fixed.meta.viewBox = [...authoredViewBox];
  assert.deepEqual(layoutForBothProfiles(fixed).viewBox, authoredViewBox);

  const spaced = operationsTree();
  const gapX = 36;
  spaced.layout = { gapX };
  const spacedReport = layoutForBothProfiles(spaced);
  for (const [branch] of branches) {
    const [left, right] = spacedReport.nodes.filter(node => node.parent === branch);
    assert.equal(left.y, right.y);
    assert.equal(right.x - (left.x + left.width), gapX);
  }

  const rightward = operationsTree();
  rightward.layout = { direction: 'right' };
  const rightwardReport = layoutForBothProfiles(rightward);
  const placed = new Map(rightwardReport.nodes.map(node => [node.id, node]));
  assert.equal(rightwardReport.direction, 'right');
  for (const { from, to } of rightwardReport.edges) {
    assert.ok(placed.get(from).x < placed.get(to).x, `${from} must precede ${to} horizontally`);
  }
});

test('both Showcase Trees pass visual-check in Chrome', async t => {
  const chromePath = findChrome();
  if (!chromePath) return t.skip('Chrome/Chromium is unavailable');
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-showcase-tree-'));
  for (const [name, zh] of treeCases) {
    const artifactPath = path.join(dir, `${name}.html`);
    fs.writeFileSync(artifactPath, renderTree(operationsTree(zh)));
    const { exitCode, receipt } = await runVisualCheck({ artifactPath, chromePath });
    assert.equal(exitCode, 0, `${name}: ${JSON.stringify(receipt.diagnostics)}`);
    assert.equal(receipt.ok, true);
  }
});

function settlementTimeline() {
  return {
    schema_version: 1, diagram_type: 'timeline',
    meta: { title: 'Settlement batch correction', quality_profile: 'showcase', evidence: 'illustrative', timezone: 'Europe/Amsterdam' },
    lanes: [{ id: 'operations', label: 'Operations' }, { id: 'bank', label: 'Partner bank' }],
    events: [
      ['import', '09T14:00', 'Settlement report imported', 'operations', 'change'],
      ['notice', '09T14:10', 'Fee difference found', 'operations', 'alert'],
      ['pause', '09T14:11', 'Hold statement publication', 'operations', 'action'],
      ['review', '09T14:12', 'Compare signed bank report against the merchant ledger', 'operations', 'action'],
      ['contact', '09T14:13', 'Ask partner bank for corrected file', 'operations', 'action'],
      ['reply', '09T14:18', 'Bank acknowledges discrepancy', 'bank', 'action'],
      ['deliver', '10T09:00', 'Deliver revised statement', 'bank', 'change'],
      ['reconcile', '10T09:05', 'Balances restored', 'operations', 'recovery'],
    ].map(([id, time, title, lane, kind]) => ({ id, at: `2026-04-${time}:00+02:00`, title, lane, kind })),
  };
}

function stemOcclusions({ events, lanes }) {
  const lines = new Map(lanes.map(({ id, lineY }) => [id, lineY]));
  const above = event => event.top < lines.get(event.lane);
  return events.flatMap(card => events.filter(stem =>
    card.lane === stem.lane && above(card) === above(stem) && card.row < stem.row
    && card.left < stem.x && stem.x < card.left + card.width)
    .map(stem => [card.id, stem.id]));
}

function assertStemInCard({ id, x, left, width }) {
  assert.ok(left + 8 <= x && x <= left + width - 8, `${id} must contain its own stem`);
}

test('automatic Showcase Timeline clears both occluded stems without changing non-horizontal geometry', () => {
  const doc = settlementTimeline();
  const before = compileTimeline(doc, { qualityProfile: 'standard' }).buildLayoutReport();
  const after = compileTimeline(doc).buildLayoutReport();
  const anchored = ({ events, ...scene }) => ({ ...scene, events: events.map(({ left, ...event }) => event) });
  assert.deepEqual(anchored(after), anchored(before));
  assert.deepEqual(stemOcclusions(before), [['notice', 'review'], ['pause', 'contact']]);
  assert.deepEqual(stemOcclusions(after), []);
  assertNoOverlaps(after.events.map(({ left, top, ...card }) => ({ ...card, x: left, y: top })));
  after.events.forEach(assertStemInCard);
});

test('Timeline leaves fixed widths and change-review layouts alone', () => {
  const fixed = settlementTimeline();
  fixed.layout = { width: 960 };
  const marked = settlementTimeline();
  marked.events[1].change = 'modified';
  for (const doc of [fixed, marked]) {
    const layout = compileTimeline(doc).buildLayoutReport();
    assert.deepEqual(layout, compileTimeline(doc, { qualityProfile: 'standard' }).buildLayoutReport());
  }
});

test('Timeline clears a stem across an empty row', () => {
  const inner = { id: 'inner', side: 'above', row: 0, x: 90, left: 62, width: 60 };
  const outer = { id: 'outer', side: 'above', row: 2, x: 115, left: 85, width: 60 };
  assert.ok(outer.x < inner.left + inner.width && outer.x > inner.left);
  clearTimelineStems([inner, outer], { axisX0: 0, axisX1: 250, cardGap: 10 });
  assert.equal(outer.left, 85);
  assert.ok(inner.left + inner.width <= outer.x - 4);
  [inner, outer].forEach(assertStemInCard);
});
