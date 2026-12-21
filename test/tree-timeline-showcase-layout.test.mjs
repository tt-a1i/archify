import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ChromeVisualBrowser, findChrome, runVisualCheck } from '../archify/bin/visual-check.mjs';
import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { polylineSegments, segmentRectClearance } from '../archify/renderers/shared/geometry.mjs';
import { textUnits } from '../archify/renderers/shared/utils.mjs';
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

function rendererDirectoryTree() {
  const files = [
    ['architecture', 'automatic-placement-candidates.mjs'],
    ['class', 'render-class.mjs'],
    ['dataflow', 'dataflow-compiler.mjs'],
    ['erd', 'grid.mjs'],
    ['explainer', 'render-explainer.mjs'],
    ['lifecycle', 'render-lifecycle.mjs'],
    ['sequence', 'render-sequence.mjs'],
    ['shared', 'arrowhead.mjs'],
    ['timeline', 'render-timeline.mjs'],
    ['tree', 'render-tree.mjs'],
    ['waterfall', 'render-waterfall.mjs'],
    ['workflow', 'render-workflow.mjs'],
  ];
  const root = { id: 'node_0', label: 'renderers/', sublabel: 'Source directory' };
  return {
    schema_version: 1, diagram_type: 'tree',
    meta: { title: 'Source tree of archify/renderers/', quality_profile: 'showcase' },
    nodes: [root, ...files.flatMap(([directory, file], i) => {
      const id = `node_${2 * i + 1}`;
      return [{ id, label: `${directory}/`, parent: root.id }, { id: `node_${2 * i + 2}`, label: file, parent: id }];
    })],
  };
}

function mixedLeafPairTree(withChange = false) {
  const departments = [
    ['onboarding', 'Merchant onboarding', 'Review merchant identity', 'Activate live processing'],
    ['acceptance', 'Payment acceptance', 'Resolve authorization declines', 'Recover delayed captures'],
    ['fraud', 'Fraud controls', 'Suspend suspicious merchant', 'Release reviewed payments'],
    ['settlement', 'Settlement and payout', 'Reconcile settlement totals', 'Retry returned bank transfer'],
    ['refunds', 'Disputes and refunds', 'Submit chargeback evidence', 'Correct duplicate refunds'],
  ];
  return {
    schema_version: 1, diagram_type: 'tree',
    meta: { title: 'Payment operations playbooks', quality_profile: 'showcase' },
    layout: { direction: 'down' },
    nodes: [
      { id: 'operations', label: 'Payment operations', sublabel: 'Playbooks by owning team' },
      ...departments.flatMap(([id, label, firstLabel, secondLabel]) => {
        const first = { id: `${id}-first`, label: firstLabel, parent: id };
        const second = { id: `${id}-second`, label: secondLabel, parent: id };
        if (withChange && id === 'onboarding') first.change = 'added';
        const escalation = { id: `${id}-escalation`, label: 'Escalate case', parent: id };
        return [
          { id, label, parent: 'operations' },
          ...(id === 'refunds' ? [first, escalation, second] : [first, second, escalation]),
          { id: `${id}-action`, label: 'Page duty lead', parent: escalation.id },
        ];
      }),
    ],
  };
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

function assertSiblingOrder(doc, { nodes, direction }) {
  const placed = new Map(nodes.map(node => [node.id, node]));
  const priorSibling = new Map();
  for (const { id, parent } of doc.nodes) {
    const a = priorSibling.get(parent);
    const b = placed.get(id);
    if (a) {
      const ordered = direction === 'right' ? a.y < b.y : a.x < b.x || (a.x === b.x && a.y < b.y);
      assert.ok(ordered, `${a.id} must precede ${id}`);
    }
    priorSibling.set(parent, b);
  }
}

const treeCases = [['payment-operations', false], ['merchant-operations-zh', true]];

test('a tall downward Tree can balance one contiguous leaf run without moving siblings across branches', () => {
  const leaves = Array.from({ length: 9 }, (_, i) => ({
    id: `module-${i}`, label: `Module ${i}`, sublabel: 'Payment handler', parent: 'src',
  }));
  const doc = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Repository', quality_profile: 'showcase' },
    layout: { direction: 'down' },
    nodes: [
      { id: 'root', label: 'Repository' }, { id: 'src', label: 'Source', parent: 'root' },
      ...leaves, { id: 'test', label: 'Tests', parent: 'src' },
      { id: 'unit', label: 'Unit tests', parent: 'test' }, { id: 'docs', label: 'Docs', parent: 'src' },
    ],
  };
  const sourceEvidence = { nodes: Object.fromEntries(doc.nodes.map(({ id }) => [id, [{ path: id }]])) };
  let measurements = 0;
  const measureText = text => { measurements++; return textUnits(text); };
  const original = input => compileTree(input, { sourceEvidence, measureText, qualityProfile: 'standard' }).buildLayoutReport();
  const before = original(doc);
  const singlePass = measurements;
  measurements = 0;
  const compiled = compileTree(doc, { sourceEvidence, measureText });
  const after = compiled.buildLayoutReport();
  assert.ok(measurements <= 2 * singlePass, 'compare at most one additional layout for the entire tree');
  assert.ok(after.viewBox[1] < before.viewBox[1] * 0.8);
  assert.equal(after.direction, 'down');
  const stacked = after.nodes.filter(node => node.stacked);
  const columns = [...new Set(stacked.map(node => node.x))];
  assert.deepEqual(columns.map(x => stacked.filter(node => node.x === x).length), [5, 4]);
  assert.deepEqual(stacked.map(node => node.id), leaves.map(node => node.id));
  assert.deepEqual(after.nodes.map(({ id, parent, height }) => [id, parent, height]),
    before.nodes.map(({ id, parent, height }) => [id, parent, height]));
  assert.deepEqual(after.edges.map(({ from, to }) => [from, to]), doc.nodes.slice(1).map(({ parent, id }) => [parent, id]));
  assertNoOverlaps(after.nodes);
  assertClearRoutes(after);
  assertSiblingOrder(doc, after);
  const svg = compiled.renderSvg();
  for (const { label } of doc.nodes) assert.ok(svg.includes(label));
  const result = checkRenderOutputHtml(renderTree(doc, compiled));
  assert.equal(result.ok, true, JSON.stringify(result.composition.issues));
  assert.ok(result.composition.metrics.minProjectedNodeTextPx >= 6);
  assert.equal(result.composition.metrics.properCrossings, 0);
  assert.deepEqual(compileTree({ ...doc, layout: undefined }, { sourceEvidence }).buildLayoutReport(), after);
  for (const layout of [{ direction: 'right' }, { gapX: 36 }, { direction: 'down', nodeW: 180 }]) {
    const pinned = { ...doc, layout };
    assert.deepEqual(compileTree(pinned, { sourceEvidence }).buildLayoutReport(), original(pinned));
  }

  // A second stack would squeeze the sublabels below 6px at the normal Reader width.
  const wide = { ...doc, nodes: [...doc.nodes, ...Array.from({ length: 6 }, (_, i) => [
    { id: `service-${i}`, label: 'Service', parent: 'root' },
    { id: `config-${i}`, label: 'Config', parent: `service-${i}` },
  ]).flat()] };
  assert.deepEqual(compileTree(wide, { sourceEvidence }).buildLayoutReport(), original(wide));
});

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
    assert.equal(after.direction, 'down');
    assert.equal(before.nodes.filter(node => node.stacked).length, 0);
    assert.ok(after.nodes.some(node => node.stacked));
    assertNoOverlaps(after.nodes);
    assertClearRoutes(after);
    assertSiblingOrder(doc, after);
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

test('automatic Showcase Tree falls back to a readable rightward renderer directory', () => {
  const doc = rendererDirectoryTree();
  const compiled = compileTree(doc);
  const report = compiled.buildLayoutReport();
  assert.equal(report.direction, 'right');
  assert.equal(report.nodes.length, 25);
  assert.equal(report.edges.length, 24);
  assert.deepEqual(report.nodes.map(({ id, parent }) => [id, parent]),
    doc.nodes.map(({ id, parent }) => [id, parent ?? null]));
  assert.deepEqual(report.edges.map(({ from, to }) => [from, to]),
    doc.nodes.slice(1).map(({ id, parent }) => [parent, id]));
  assertNoOverlaps(report.nodes);
  assertClearRoutes(report);
  assertSiblingOrder(doc, report);
  const result = checkRenderOutputHtml(renderTree(doc, compiled));
  assert.equal(result.ok, true, JSON.stringify(result.composition.issues));
  assert.equal(result.composition.desktopReadability.hardFloorMet, true);

  const standard = compileTree(doc, { qualityProfile: 'standard' });
  const downward = standard.buildLayoutReport();
  assert.equal(downward.direction, 'down');
  assert.equal(checkRenderOutputHtml(renderTree(doc, standard)).composition.desktopReadability.hardFloorMet, false);
  assert.deepEqual(compileTree({ ...doc, layout: { direction: 'down' } }).buildLayoutReport(), downward);

  const descriptiveHeader = { ...doc, meta: { ...doc.meta, title: 'Source tree of Archify renderer modules and shared helpers' } };
  const descriptiveCompiled = compileTree(descriptiveHeader);
  assert.equal(descriptiveCompiled.buildLayoutReport().direction, 'right');
  assert.equal(checkRenderOutputHtml(renderTree(descriptiveHeader, descriptiveCompiled)).ok, true);
});

test('explicit downward Showcase Tree compacts adjacent leaf pairs beside branches', () => {
  const doc = mixedLeafPairTree();
  const standard = compileTree(doc, { qualityProfile: 'standard' });
  const standardReport = standard.buildLayoutReport();
  const standardHtml = renderTree(doc, standard);
  assert.ok(standardReport.nodes.every(node => !node.stacked));
  const standardRetry = compileTree(doc, { qualityProfile: 'standard', stackLeafPairs: 'mixed' });
  assert.ok(standardRetry.buildLayoutReport().nodes.every(node => !node.stacked));
  assert.equal(renderTree(doc, standardRetry), standardHtml);

  const stackedIds = ['onboarding', 'acceptance', 'fraud', 'settlement']
    .flatMap(id => [`${id}-first`, `${id}-second`]);
  for (const withChange of [false, true]) {
    const fixture = withChange ? mixedLeafPairTree(true) : doc;
    const compiled = compileTree(fixture);
    const report = compiled.buildLayoutReport();
    assert.equal(report.direction, 'down');
    assert.ok(report.viewBox[0] < standardReport.viewBox[0]);
    assert.deepEqual(report.nodes.filter(node => node.stacked).map(node => node.id), stackedIds);
    assertNoOverlaps(report.nodes);
    assertClearRoutes(report);
    assertSiblingOrder(fixture, report);
    const html = renderTree(fixture, compiled);
    if (withChange) {
      assert.equal(compiled.hasVisibleLegend, true);
      assert.match(html, /data-change-badge="added"/);
    }
    const result = checkRenderOutputHtml(html);
    assert.equal(result.ok, true, JSON.stringify({ checks: result.checks, issues: result.composition.issues }));
    assert.equal(result.composition.desktopReadability.hardFloorMet, true);
  }

  const automatic = { ...doc, layout: {} };
  const outline = compileTree(automatic);
  assert.equal(outline.buildLayoutReport().direction, 'right');
  const { minimumProjectedTextPx } = checkRenderOutputHtml(renderTree(automatic, outline)).composition.desktopReadability;
  assert.ok(minimumProjectedTextPx >= 10, `rightward outline projects to ${minimumProjectedTextPx} px`);
});

test('explicit downward Showcase Tree tries leaf-only pairs before mixed pairs to preserve wide-layout readability', () => {
  const spine = Array.from({ length: 7 }, (_, i) => ({
    id: `level-${i}`,
    label: `Hierarchy stage ${i + 1}`,
    ...(i > 0 ? { parent: `level-${i - 1}` } : {}),
  }));
  const hubId = spine.at(-1).id;
  const pureBranches = ['alpha', 'beta', 'gamma'].flatMap(id => [
    { id, label: `Operations ${id}`, parent: hubId },
    { id: `${id}-a`, label: `Verify ${id} intake`, parent: id },
    { id: `${id}-b`, label: `Approve ${id} ledger`, parent: id },
  ]);
  const mixedBranches = ['delta', 'epsilon', 'zeta'].flatMap(id => [
    { id, label: `Operations ${id}`, parent: hubId },
    { id: `${id}-a`, label: `Review ${id} case`, parent: id },
    { id: `${id}-b`, label: `Confirm ${id} trace`, parent: id },
    { id: `${id}-esc`, label: `Escalate ${id}`, parent: id },
    { id: `${id}-act`, label: `Page ${id} lead`, parent: `${id}-esc` },
  ]);
  const doc = {
    schema_version: 1,
    diagram_type: 'tree',
    meta: { title: 'Deep operational hierarchy', quality_profile: 'showcase' },
    layout: { direction: 'down' },
    nodes: [...spine, ...pureBranches, ...mixedBranches],
  };

  const compiled = compileTree(doc);
  const report = compiled.buildLayoutReport();
  assert.equal(report.direction, 'down');
  assert.deepEqual(
    report.nodes.filter(node => node.stacked).map(node => node.id),
    ['alpha', 'beta', 'gamma'].flatMap(id => [`${id}-a`, `${id}-b`]),
  );
  const result = checkRenderOutputHtml(renderTree(doc, compiled));
  assert.equal(result.ok, true, JSON.stringify(result.composition.issues));
  assert.equal(result.composition.desktopReadability.hardFloorMet, true);
  assertNoOverlaps(report.nodes);
  assertClearRoutes(report);
  assertSiblingOrder(doc, report);
});

async function assertChromeVisuals(t, cases) {
  const chromePath = process.env.ARCHIFY_CHROME ? findChrome() : null;
  if (!chromePath) return t.skip('Chrome/Chromium is unavailable');
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-showcase-layout-'));
  const browser = new ChromeVisualBrowser(chromePath);
  // Each visual-check gets a fresh page while the batch owns the Chrome process.
  const browserFactory = async () => {
    await browser.resetPage();
    return { inspect: browser.inspect.bind(browser) };
  };
  try {
    for (const [name, html] of cases) {
      const artifactPath = path.join(dir, `${name}.html`);
      fs.writeFileSync(artifactPath, html);
      const { exitCode, receipt } = await runVisualCheck({ artifactPath, chromePath, browserFactory });
      assert.equal(exitCode, 0, `${name}: ${JSON.stringify(receipt.diagnostics)}`);
      assert.equal(receipt.ok, true);
      assert.ok(receipt.containment.viewports.some(({ width, height }) => width === 1440 && height === 900));
    }
  } finally {
    await browser.close();
  }
}

test('Showcase Trees pass visual-check in Chrome', t => assertChromeVisuals(t, [
  ...treeCases.map(([name, zh]) => [name, renderTree(operationsTree(zh))]),
  ['renderer-directory', renderTree(rendererDirectoryTree())],
]));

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

test('stacked Timeline cards leave room for a stem between wrapped titles', () => {
  const timeline = compileTimeline({
    schema_version: 1, diagram_type: 'timeline',
    meta: { title: '发布记录', quality_profile: 'showcase', evidence: 'illustrative', locale: 'zh-CN' },
    layout: { breaks: 'none' },
    events: [
      { id: 'restore', at: '2026-07-08T12:00:00Z', title: '恢复离线工作区并校验所有历史记录与本地备份的完整性' },
      { id: 'update', at: '2026-07-12T12:00:00Z', title: '工作区更新' },
      { id: 'report', at: '2026-07-22T12:00:00Z', title: '补发离线记录并校验服务端同步结果' },
      { id: 'release', at: '2026-11-14T12:00:00Z', title: '新版发布' },
    ],
  });
  const { events: [inner, , outer], lanes: [lane] } = timeline.buildLayoutReport();
  assert.ok(inner.top > lane.lineY && outer.left < inner.left + inner.width);
  const { points } = readTimelineStems(timeline.renderSvg()).find(stem => stem.id === outer.id);
  const turnY = points.at(-2)[1];
  assert.ok(turnY - (inner.top + inner.height) >= 8, 'bend crowds the inner card');
  assert.ok(outer.top - turnY >= 8, 'bend crowds the outer card');
});

test('a Timeline stem clears multiple rows when a wrapped blocker shares a row with a taller card', () => {
  const timeline = compileTimeline({
    schema_version: 1, diagram_type: 'timeline',
    meta: { title: 'Settlement', quality_profile: 'showcase', evidence: 'illustrative' },
    layout: { breaks: 'none' },
    events: [
      ['accept', '10:00', 'Request accepted'],
      ['queue', '10:00', 'Queue settlement'],
      ['check', '10:00', 'Check current payment status and sync transaction history'],
      ['review', '10:00', 'Review requested'],
      ['delay', '10:00', 'Transfer delayed'],
      ['sync', '10:15', 'Sync transfers with the bank'],
      ['fetch', '10:15', 'Fetch the latest bank statement'],
      ['compare', '10:18', 'Compare bank statement against each transaction and verify the total with the clearing service'],
      ['restore', '11:00', 'Balance restored'],
    ].map(([id, time, title]) => ({ id, at: `2026-10-01T${time}:00Z`, title })),
  });
  const { events, lanes: [lane] } = timeline.buildLayoutReport();
  const { check: blocker, delay: outer, compare: taller } = Object.fromEntries(events.map(card => [card.id, card]));
  assert.ok(outer.row > blocker.row && blocker.row > 0);
  assert.ok(taller.top === blocker.top && taller.height > blocker.height);
  const { points } = readTimelineStems(timeline.renderSvg()).find(stem => stem.id === outer.id);
  assert.deepEqual(points[0], [outer.x, lane.lineY]);
  assert.deepEqual(points.at(-1), [outer.x, outer.top]);
  for (const segment of polylineSegments(points)) {
    for (const { id, left, top, width, height } of events) {
      if (id === outer.id) continue;
      assert.ok(segmentRectClearance(segment, { x: left, y: top, width, height }) >= 4, `stem crosses or grazes ${id}`);
    }
  }
});

test('simultaneous Timeline events share only the trunk and clear the cards in front of them', () => {
  for (const count of [6, 8, 10, 12]) {
    // Equal timestamps occupy three to six cards on each side of each lane.
    const lanes = [{ id: 'payments', label: 'Payments' }, { id: 'bank', label: 'Bank' }];
    const doc = {
      schema_version: 1, diagram_type: 'timeline',
      meta: { title: 'Checkout alerts', quality_profile: 'showcase', evidence: 'illustrative', timezone: 'UTC' },
      lanes,
      events: lanes.flatMap(({ id: lane }, laneIndex) => {
        const sharedMinute = laneIndex === 0 ? '01' : '00';
        const minutes = [...Array(count).fill(sharedMinute), '05'];
        return minutes.map((minute, index) => ({
          id: `${lane}-${index}`, at: `2026-10-01T10:${minute}:00Z`,
          title: minute === sharedMinute ? 'Payments service reports an error' : 'Checkout change', lane,
        }));
      }),
    };
    const compiled = compileTimeline(doc);
    const layout = compiled.buildLayoutReport();
    const svg = compiled.renderSvg();
    const stems = readTimelineStems(svg);
    assert.deepEqual(readTimelineStems(compileTimeline(doc).renderSvg()), stems, 'routing is deterministic');

    for (const { id: lane, lineY } of layout.lanes) {
      const cards = layout.events.filter(card => card.lane === lane);
      const firstTime = Math.min(...cards.map(card => card.t));
      const simultaneous = cards.filter(card => card.t === firstTime);
      assert.equal(new Set(simultaneous.map(card => card.x)).size, 1);
      for (const above of [true, false]) {
        const group = simultaneous.filter(card => (card.top < lineY) === above);
        assert.equal(group.length, count / 2);
        const routed = [];
        for (const card of group) {
          const { points } = stems.find(stem => stem.id === card.id);
          assert.deepEqual(points[0], [card.x, lineY]);
          assert.deepEqual(points.at(-1), [card.x, above ? card.top + card.height : card.top]);
          assert.equal(points[1][0], card.x, 'the trunk must be vertical');
          for (const [index, [x, y]] of points.slice(1).entries()) {
            const [previousX, previousY] = points[index];
            const left = Math.min(x, previousX), right = Math.max(x, previousX);
            const top = Math.min(y, previousY), bottom = Math.max(y, previousY);
            const horizontal = y === previousY;
            assert.ok(horizontal !== (x === previousX), `${card.id} has a non-orthogonal or empty segment`);
            for (const other of cards) {
              if (other === card) continue;
              assert.ok(right < other.left || left > other.left + other.width
                || bottom < other.top || top > other.top + other.height, `${card.id} grazes or crosses ${other.id}`);
            }
            for (const other of routed) {
              if (other.id === card.id || right < other.left || left > other.right
                || bottom < other.top || top > other.bottom) continue;
              const sharedTrunk = index === 0 && other.index === 0;
              const branch = horizontal ? { index, left, right } : other;
              const trunk = horizontal ? other : { index };
              const junction = horizontal !== other.horizontal && branch.index === 1 && trunk.index === 0
                && (branch.left === card.x || branch.right === card.x);
              assert.ok(sharedTrunk || junction, `branches of ${card.id} and ${other.id} intersect`);
            }
            routed.push({ id: card.id, index, left, right, top, bottom, horizontal });
          }
        }
      }
    }
    if (count === 6) {
      const html = renderDiagramHtml({ template, diagramType: 'timeline', meta: doc.meta, diagram: doc, svg });
      assert.equal(checkRenderOutputHtml(html).ok, true);
      for (const [input, options] of [[doc, { qualityProfile: 'standard' }], [{ ...doc, layout: { width: 760 } }, {}]]) {
        assert.doesNotMatch(compileTimeline(input, options).renderSvg(), timelineDetour);
      }
    }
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

const releaseTimeline = JSON.parse(fs.readFileSync(new URL('../archify/examples/archify-dev-activity.timeline.json', import.meta.url)));
const { layout: releaseLayout, ...automaticReleaseTimeline } = releaseTimeline;
const timelineDetour = /<polyline\b[^>]*data-timeline-stem/;

function renderReleaseTimeline(svg) {
  const doc = automaticReleaseTimeline;
  return renderDiagramHtml({ template, diagramType: 'timeline', meta: doc.meta, diagram: doc, svg });
}

function readTimelineStems(svg) {
  return [...svg.matchAll(/<(line|polyline)\b[^>]+data-timeline-stem="([^"]+)"[^>]*>/g)].map(([markup, tag, id]) => {
    const attr = key => markup.match(new RegExp(` ${key}="([^"]+)"`))[1];
    const points = tag === 'line'
      ? [[+attr('x1'), +attr('y1')], [+attr('x2'), +attr('y2')]]
      : attr('points').split(' ').map(point => point.split(',').map(Number));
    return { tag, id, points, detail: attr('data-detail') };
  });
}

test('automatic Showcase Timeline detours around blocked stems without merging distinct connectors', () => {
  const timeline = compileTimeline(automaticReleaseTimeline);
  const report = timeline.buildLayoutReport();
  const standardReport = compileTimeline(automaticReleaseTimeline, { qualityProfile: 'standard' }).buildLayoutReport();
  assert.ok(stemOcclusions(standardReport).length > 0);
  const laneY = new Map(report.lanes.map(({ id, lineY }) => [id, lineY]));
  const cards = new Map(report.events.map(card => [card.id, card]));
  const svg = timeline.renderSvg();
  const stems = readTimelineStems(svg);
  assert.equal(stems.length, cards.size);
  assert.equal(new Set(stems.map(({ id }) => id)).size, cards.size);
  assert.ok(stems.some(({ tag }) => tag === 'polyline'));
  const segments = [];
  for (const { tag, id, points, detail } of stems) {
    assert.equal(detail, 'context');
    const card = cards.get(id);
    const lineY = laneY.get(card.lane);
    const above = card.top < lineY;
    assert.deepEqual(points[0], [card.x, lineY]);
    assert.deepEqual(points.at(-1), [card.x, above ? card.top + card.height : card.top]);
    for (const [i, [x1, y1]] of points.slice(1).entries()) {
      const [x0, y0] = points[i];
      assert.ok((x0 === x1) !== (y0 === y1), `${id} must have nonzero orthogonal segments`);
      assert.ok(above ? y1 <= y0 : y1 >= y0, `${id} must progress toward its card`);
      const [left, right] = [Math.min(x0, x1), Math.max(x0, x1)];
      const [top, bottom] = [Math.min(y0, y1), Math.max(y0, y1)];
      segments.push({ id, left, right, top, bottom });
      for (const other of cards.values()) {
        if (other.id === id) continue;
        const dx = Math.max(other.left - right, left - other.left - other.width, 0);
        const dy = Math.max(other.top - bottom, top - other.top - other.height, 0);
        assert.ok(Math.hypot(dx, dy) >= (tag === 'polyline' ? 4 : 0.01), `stem ${id} crosses or grazes ${other.id}`);
      }
    }
  }
  for (const horizontal of segments.filter(segment => segment.top === segment.bottom)) {
    for (const vertical of segments.filter(segment => segment.left === segment.right)) {
      if (horizontal.id === vertical.id) continue;
      assert.ok(!(horizontal.left < vertical.left && vertical.left < horizontal.right
        && vertical.top < horizontal.top && horizontal.top < vertical.bottom),
      `stems ${horizontal.id} and ${vertical.id} cross`);
    }
  }
  const result = checkRenderOutputHtml(renderReleaseTimeline(svg));
  assert.equal(result.ok, true, JSON.stringify({ checks: result.checks, issues: result.composition.issues }));
  assert.equal(result.composition.desktopReadability.hardFloorMet, true);

  assert.ok(releaseLayout.width > 0);
  assert.doesNotMatch(compileTimeline(releaseTimeline).renderSvg(), timelineDetour);
  assert.doesNotMatch(compileTimeline(automaticReleaseTimeline, { qualityProfile: 'standard' }).renderSvg(), timelineDetour);
});

test('automatic Showcase release Timeline passes visual-check in Chrome', t => assertChromeVisuals(t, [
  ['release-timeline', renderReleaseTimeline(compileTimeline(automaticReleaseTimeline).renderSvg())],
  ['descriptive-tree', renderTree({
    ...rendererDirectoryTree(),
    meta: { ...rendererDirectoryTree().meta, title: 'Source tree of Archify renderer modules and shared helpers' },
  })],
  ['downward-mixed-leaf-pairs', renderTree(mixedLeafPairTree(true))],
]));

test('clustered Timeline detours keep separate channels without collinear stem overlap', () => {
  const doc = {
    schema_version: 1, diagram_type: 'timeline',
    meta: { title: 'Clustered deployments', quality_profile: 'showcase', evidence: 'illustrative', timezone: 'UTC' },
    layout: { breaks: 'none' },
    lanes: [{ id: 'deploy', label: 'Deployments' }],
    events: [0, 10, 20, 30, 40, 1000].map((seconds, i) => ({
      id: `ev${i}`,
      at: new Date(Date.UTC(2026, 3, 9, 12, 0, seconds)).toISOString(),
      title: `Deployment completed ${i}`,
      lane: 'deploy',
      kind: 'change',
    })),
  };
  const svg = compileTimeline(doc).renderSvg();
  const segs = [];
  for (const { id, points: pts } of readTimelineStems(svg)) {
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      segs.push({ id, x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1) });
    }
  }
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i], b = segs[j];
      if (a.id === b.id) continue;
      const horizCollinear = a.y0 === a.y1 && b.y0 === b.y1 && a.y0 === b.y0 && Math.min(a.x1, b.x1) >= Math.max(a.x0, b.x0);
      const vertCollinear = a.x0 === a.x1 && b.x0 === b.x1 && a.x0 === b.x0 && Math.min(a.y1, b.y1) >= Math.max(a.y0, b.y0);
      assert.equal(horizCollinear || vertCollinear, false, `stems ${a.id} and ${b.id} share a collinear segment`);
    }
  }
});
