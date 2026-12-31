import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { runCliInProcess, tmp } from './helpers/cli.mjs';
import { collectAmbiguousCorridors, segmentRectClearance } from '../archify/renderers/shared/geometry.mjs';
import { edgeCaptionBox } from '../archify/renderers/shared/wrapped-lines.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import {
  laneHeaderWidth, measureChannelCard, measureSemanticCard, workflowCardRows, workflowTextLines,
} from '../archify/renderers/workflow/workflow-layout.mjs';
import { intrinsicWorkflow } from '../archify/renderers/workflow/workflow-migration-geometry.mjs';
import { migrateWorkflowDocument } from '../archify/migrations/workflow-v2.mjs';

function lendingWorkflow() {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Library lending', locale: 'en', quality_profile: 'showcase', output: 'library-lending.html' },
    lanes: [{ id: 'desk', label: 'Library lending: verify the borrower record, confirm membership is current, check borrowing limits, and approve available books for loan' }],
    nodes: [
      { id: 'verify', lane: 'desk', col: 0, type: 'backend', label: 'Verify', sublabel: 'Review borrower records' },
      { id: 'lend', lane: 'desk', col: 1, type: 'backend', label: 'Lend' },
    ],
    edges: [{ id: 'eligible', from: 'verify', to: 'lend', label: 'eligible' }],
  };
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const digest = (value) => createHash('sha256').update(value).digest('hex');
const widthOf = (result, id) => result.receipt.nodes.find((node) => node.id === id).width;

function compileSuccessfully(workflow, qualityProfile) {
  const result = compileWorkflow({ workflow, qualityProfile });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return result;
}

function assertReadableSublabels(result, maximum = 8) {
  // The desktop contract has a 930px diagram budget and a 6px projected floor.
  const minimum = Math.max(6, Math.ceil(6 * result.receipt.viewBox[0] / 930 * 10) / 10);
  const rows = [...result.svg.matchAll(/<text data-detail="context"[^>]*font-size="([\d.]+)"[^>]*>(.*?)<\/text>/gs)];
  assert.ok(rows.length);
  for (const [, font] of rows) assert.ok(Number(font) >= minimum && Number(font) <= maximum);
  return rows.map(([, , text]) => text.replace(/<[^>]+>/g, ''));
}

function cascadeWorkflow(labelLength = 21) {
  const workflow = lendingWorkflow();
  workflow.meta.legend = { mode: 'hidden' };
  workflow.lanes[0].label = 'Desk';
  workflow.nodes = Array.from({ length: 6 }, (_, col) => ({
    id: `n${col}`, lane: 'desk', col, type: 'backend',
    label: col < 2 ? 'Step' : 'A'.repeat(labelLength),
    ...(col === 0 ? { sublabel: 'Review borrower records' } : {}),
    ...(col === 1 ? { sublabel: 'Check borrower records' } : {}),
  }));
  workflow.edges = Array.from({ length: 5 }, (_, index) => ({ id: `e${index}`, from: `n${index}`, to: `n${index + 1}` }));
  return workflow;
}

test('omitted workflow widths fit sublabels at the final showcase canvas minimum', () => {
  const workflow = lendingWorkflow();
  const before = JSON.stringify(workflow);
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(JSON.stringify(workflow), before);
  const verify = result.receipt.nodes.find(({ id }) => id === 'verify');
  assert.ok(verify.width > 92 && verify.width <= 200);
  assert.match(result.svg, />Review borrower records<\/text>/);
  assert.equal(result.receipt.edges.length, 1);
  assert.equal(result.receipt.nodes.length, 2);
  assertReadableSublabels(result);
});

test('six automatic ranks share the width budget before text is compressed', () => {
  const workflow = cascadeWorkflow();
  workflow.nodes.forEach((node, i) => {
    node.label = `归档本月账单第${i + 1}`;
    node.sublabel = '已确认，可以归档';
  });
  for (const edge of workflow.edges) edge.label = '完成后交给下一级';
  const result = compileSuccessfully(workflow);
  assertReadableSublabels(result);
  assert.ok(result.receipt.edges.every(edge => edge.points.length === 2));
  assert.doesNotMatch(result.svg, /<text [^>]*data-card-width=[^>]*textLength=/);
});

test('automatic width feedback handles a new sublabel failure caused by the first batch', () => {
  // Original canvas is 976px: n0 needs 6.3px, while n1 still fits. Growing n0
  // crosses the 6.4px boundary and requires n1 to grow in the next epoch.
  const workflow = cascadeWorkflow();
  const before = JSON.stringify(workflow);
  const result = compileSuccessfully(workflow);
  assert.ok(widthOf(result, 'n0') > 92);
  assert.ok(widthOf(result, 'n1') > 92);
  assert.ok(result.receipt.nodes.every(({ width }) => width <= 200));
  assertReadableSublabels(result);
  assert.equal(JSON.stringify(workflow), before);
});

test('automatic lanes can spend spare margin before asking for shorter sublabels', () => {
  const workflow = cascadeWorkflow();
  for (const node of workflow.nodes) {
    node.label = 'Step';
    node.sublabel = 'Check borrower account balance';
  }
  for (const edge of workflow.edges) edge.label = 'replace';
  const before = JSON.stringify(workflow);
  const result = compileSuccessfully(workflow);
  assert.equal(JSON.stringify(workflow), before);
  assertReadableSublabels(result);
  assert.equal(result.receipt.edges.filter(edge => edge.points.length === 2).length, workflow.edges.length);
  assert.equal(result.svg.match(/>Check borrower account balance<\/text>/g)?.length, workflow.nodes.length);
});

test('six Craft columns can use spare lane padding without dropping a caption or shrinking sublabels', () => {
  const workflow = cascadeWorkflow();
  workflow.meta.locale = 'zh-CN';
  workflow.lanes[0].label = '文件归档';
  workflow.mainPath = workflow.nodes.map(node => node.id);
  const steps = ['接收文件', '解析文件', '校验内容', '人工审核', '合并变更', '归档文件'];
  const labels = ['文件接收完成', '文件解析完成', '内容校验通过', '人工审核通过', '变更合并完成'];
  workflow.nodes.forEach((node, i) => Object.assign(node, { label: steps[i], sublabel: '核对全部变更记录并签字' }));
  workflow.edges.forEach((edge, i) => Object.assign(edge, { label: labels[i], variant: 'emphasis' }));

  // At 1730px the 24px left margin alone cannot reach the 1705px limit.
  const result = compileSuccessfully(workflow);
  assert.deepEqual(assertReadableSublabels(result, 11), workflow.nodes.map(node => node.sublabel));
  assert.deepEqual(
    result.receipt.labels.map(({ edge, label }) => [edge, label]).sort(),
    workflow.edges.map(({ id, label }) => [id, label]).sort(),
  );
  assert.deepEqual(result.receipt.nodes.map(node => node.col), workflow.nodes.map(node => node.col));

  workflow.meta.quality_profile = 'standard';
  assert.equal(compileSuccessfully(workflow, 'showcase').svg, result.svg);
});

test('six authored columns can lift a label to fit the sublabel reading budget', () => {
  const workflow = cascadeWorkflow();
  for (const node of workflow.nodes) Object.assign(node, { width: 168, label: 'Step', sublabel: 'Entry' });
  workflow.edges.forEach((edge, i) => { edge.label = i === 2 ? 'checked' : 'next'; });
  // Inline captions need 1284px. Balancing the margins alone saves only 24px.
  const baseline = compileSuccessfully(workflow, 'standard');
  assert.ok(baseline.receipt.viewBox[0] > 1264);
  const result = compileSuccessfully(workflow);
  assert.ok(result.receipt.viewBox[0] <= 1240);
  assert.deepEqual(result.receipt.nodes.map(n => [n.col, n.width]), workflow.nodes.map(n => [n.col, n.width]));
  assert.equal(result.receipt.labels.length, workflow.edges.length);
  assertReadableSublabels(result);
  workflow.meta.viewBox = baseline.receipt.viewBox;
  assert.deepEqual(compileSuccessfully(workflow).receipt.columns, baseline.receipt.columns);
});

test('a mixed document repairs automatic widths and preserves explicit widths and endpoint sides', () => {
  const workflow = lendingWorkflow();
  workflow.nodes[1].width = 108;
  Object.assign(workflow.edges[0], { fromSide: 'right', toSide: 'left' });
  const result = compileSuccessfully(workflow);
  assert.ok(widthOf(result, 'verify') > 92);
  assert.equal(widthOf(result, 'lend'), 108);
  assert.equal(workflow.nodes[0].width, undefined);
  assert.equal(workflow.nodes[1].width, 108);
  assertReadableSublabels(result);

  // Keep a real explicit failure after repairing the other node. The source
  // order differs from canonical rank order, so its JSON pointer must still
  // name the authored node rather than the sorted clone's index.
  workflow.nodes[1].width = 92;
  workflow.nodes[1].sublabel = 'Review borrower records';
  workflow.nodes.reverse();
  const before = JSON.stringify(workflow);
  const mixedFailure = compileWorkflow({ workflow });
  assert.equal(mixedFailure.ok, false);
  assert.ok(widthOf(mixedFailure, 'verify') > 92);
  assert.equal(widthOf(mixedFailure, 'lend'), 92);
  assert.deepEqual(mixedFailure.diagnostics.map(({ subject }) => [subject.node, subject.path]), [['lend', '/nodes/0/sublabel']]);
  assert.equal(JSON.stringify(workflow), before);
});

test('same-object edits and quality overrides agree with a fresh input after every compile', () => {
  const workflow = lendingWorkflow();
  const check = (qualityProfile) => {
    const before = JSON.stringify(workflow);
    const reused = compileWorkflow({ workflow, qualityProfile });
    assert.deepEqual(reused, compileWorkflow({ workflow: clone(workflow), qualityProfile }));
    assert.equal(JSON.stringify(workflow), before);
    return reused;
  };
  workflow.nodes[0].sublabel = 'Review';
  assert.equal(widthOf(check(), 'verify'), 92);
  workflow.nodes[0].sublabel = 'Review borrower records';
  assert.ok(widthOf(check(), 'verify') > 92);
  workflow.nodes[0].sublabel = 'Review';
  assert.equal(widthOf(check(), 'verify'), 92);
  workflow.nodes[0].sublabel = 'Review borrower records';
  workflow.meta.quality_profile = 'standard';
  assert.ok(widthOf(check('showcase'), 'verify') > 92);
  assert.equal(widthOf(check('standard'), 'verify'), 92);
  workflow.meta.quality_profile = 'showcase';
  workflow.nodes[0].width = 92;
  assert.equal(check().ok, false);
  delete workflow.nodes[0].width;
  assert.equal(check().ok, true);
  workflow.meta.viewBox = [1000, 420];
  assert.equal(widthOf(check(), 'verify'), 92);
  delete workflow.meta.viewBox;
  assert.equal(check().ok, true);
  for (const pin of [{ via: [[300, 100]] }, { labelAt: [200, 100] }, { channelX: 200 }, { channelY: 100 }]) {
    Object.assign(workflow.edges[0], pin);
    assert.equal(check().ok, false);
    for (const key of Object.keys(pin)) delete workflow.edges[0][key];
    assert.equal(check().ok, true);
  }
  workflow.schema_version = 1;
  check();
  workflow.schema_version = 2;
  assert.equal(check().ok, true);
});

test('migration absolute-geometry policy survives eligibility checks before cloning', () => {
  const original = lendingWorkflow();
  original.meta.viewBox = [1000, 420];
  const planned = intrinsicWorkflow(original);
  assert.equal(planned.meta.viewBox, undefined);
  const result = compileWorkflow({ workflow: planned });
  assert.equal(result.ok, false);
  assert.equal(widthOf(result, 'verify'), 92);
  assert.ok(result.diagnostics.some(({ code }) => code === 'workflow/sublabel-readability'));
});

test('public migration verifies overlap advice under the original geometry policy', () => {
  const authored = lendingWorkflow();
  authored.schema_version = 1;
  authored.meta.viewBox = [1000, 420];
  authored.nodes[1].col = 0;
  const before = JSON.stringify(authored);
  const migration = migrateWorkflowDocument(authored);
  assert.equal(migration.ok, false);
  assert.equal(JSON.stringify(authored), before);
  const overlap = migration.newSchemaDiagnostics.find(({ code }) => code === 'workflow/node-overlap');
  assert.ok(overlap);

  // Applying the free-column edit still leaves the public migration blocked;
  // that edit alone must not be advertised as a verified repair.
  const edited = clone(authored);
  edited.nodes[1].col = 1;
  const editedBefore = JSON.stringify(edited);
  const appliedMigration = migrateWorkflowDocument(edited);
  assert.equal(appliedMigration.ok, false);
  assert.ok(appliedMigration.newSchemaDiagnostics.some(({ code }) => code === 'workflow/sublabel-readability'));
  assert.equal(JSON.stringify(edited), editedBefore);
  const applied = compileWorkflow({ workflow: intrinsicWorkflow(edited) });
  assert.equal(applied.ok, false);
  assert.equal(widthOf(applied, 'verify'), 92);
  assert.ok(applied.diagnostics.some(({ code }) => code === 'workflow/sublabel-readability'));
  assert.deepEqual(overlap.supportedFixes, []);
});

test('ordinary authored canvas removal advice can still verify an automatic-width repair', () => {
  const authored = lendingWorkflow();
  authored.meta.viewBox = [800, 420];
  const before = JSON.stringify(authored);
  const result = compileWorkflow({ workflow: authored });
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(authored), before);
  const capacity = result.diagnostics.find(({ code }) => code === 'workflow/viewbox-capacity');
  assert.ok(capacity);
  assert.ok(capacity.supportedFixes.includes('omit meta.viewBox so the compiler can use its measured intrinsic canvas'));
  delete authored.meta.viewBox;
  const applied = compileSuccessfully(authored);
  assert.ok(widthOf(applied, 'verify') > 92 && widthOf(applied, 'verify') <= 200);
  assertReadableSublabels(applied);
  assert.doesNotMatch(applied.svg, /<text [^>]*textLength=[^>]*>Review borrower records<\/text>/);
});

test('explicit undersizing, automatic capacity and the fixed text-row ceiling remain failures', () => {
  const explicit = lendingWorkflow();
  explicit.nodes[0].width = 92;
  const explicitResult = compileWorkflow({ workflow: explicit });
  assert.equal(explicitResult.ok, false);
  assert.equal(widthOf(explicitResult, 'verify'), 92);
  assert.equal(explicitResult.diagnostics[0].code, 'workflow/sublabel-readability');

  const capacity = lendingWorkflow();
  capacity.nodes[0].sublabel = 'x'.repeat(53);
  const capResult = compileWorkflow({ workflow: capacity });
  assert.equal(capResult.ok, false);
  assert.equal(widthOf(capResult, 'verify'), 200);
  assert.ok(capResult.diagnostics.some(({ code, evidence }) => code === 'workflow/sublabel-readability'
    && evidence.requiredFontPx <= 8 && evidence.requiredTextWidthPx > evidence.availableTextWidthPx));

  const rowCeiling = cascadeWorkflow();
  for (const node of rowCeiling.nodes.slice(2)) node.width = 400;
  const rowResult = compileWorkflow({ workflow: rowCeiling });
  assert.equal(rowResult.ok, false);
  assert.equal(widthOf(rowResult, 'n0'), 92);
  assert.ok(rowResult.diagnostics.some(({ code, evidence }) => code === 'workflow/sublabel-readability' && evidence.requiredFontPx > 8));
});

test('already successful automatic and preserved-geometry output keeps exact baseline geometry receipts', () => {
  // Geometry receipts were captured from e80d489 / compiler 611550d1.
  // Approved card and line styling may change SVG bytes, but not these bounds,
  // routes, labels or sizing decisions. Golden renders protect SVG freshness.
  const cases = [
    [(w) => { w.nodes[0].sublabel = 'Review'; }, '534b97cba075f71755547834250d05b71a12c56b01c66dde92b39abced0cf540'],
    [(w) => { w.nodes[0].sublabel = 'Review borrower records and loan eligibility'; }, '87d8b7618a419fcb4947e1d48c7d8217e2e116de259e79bcc5b7e362b3ae7e61'],
    [(w) => { w.meta.quality_profile = 'standard'; }, '534b97cba075f71755547834250d05b71a12c56b01c66dde92b39abced0cf540'],
    [(w) => { w.meta.viewBox = [1000, 420]; }, 'fbcb1e66f972c89f9f56bba923766b0adc3f11c3d300739c50f3ef7d7855d606'],
    [(w) => { w.nodes[0].width = 104; }, '974133d390cdfbaa38658000eb01dece4860fd98c242159c6ff0e9afc290f56e'],
  ];
  for (const [edit, receiptHash] of cases) {
    const workflow = lendingWorkflow();
    edit(workflow);
    const result = compileSuccessfully(workflow);
    assert.equal(digest(JSON.stringify(result.receipt)), receiptHash);
  }
});

test('auto-layout workflow widens semantic cards to keep single-line titles and aligned subtitles when width fits', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: 'Single line', output: 'out.html', quality_profile: 'showcase' },
    lanes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
    mainPath: ['cmd', 'prep', 'run'],
    nodes: [
      { id: 'cmd', lane: 'a', type: 'frontend', label: '输入命令', sublabel: 'cli run / review' },
      { id: 'prep', lane: 'b', type: 'backend', label: '解析配置并预检', sublabel: '范围、调用单、适配器' },
      { id: 'run', lane: 'b', type: 'backend', label: '并发分发调用', sublabel: '选择单轮或阶段模式' },
    ],
    edges: [
      { from: 'cmd', to: 'prep', label: '进入' },
      { from: 'prep', to: 'run', label: '执行' },
    ],
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase', twoDimensional: true, layoutFeedback: {} });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  for (const node of result.receipt.nodes) {
    assert.ok(node.width > 92, `expected ${node.id} wider than 92px, got ${node.width}`);
    assert.equal(node.height, 52, `expected ${node.id} to stay single-line (52px), got ${node.height}`);
  }
});

test('narrow Workflow titles break between words without losing punctuation, identifiers or graphemes', () => {
  for (const [label, intact] of [
    ['鉴权与目标校验', ['目标', '校验']],
    ['写入派单账本', ['派单', '账本']],
    ['停止成员排队', ['成员']],
    ['验证（目标）', ['（目标）']],
    ['检查 job_id 状态', ['job_id']],
    ['访问 /api/v1', ['/api/v1']],
    ['读取👩‍💻é名录', ['👩‍💻', 'é']],
  ]) {
    const node = { id: 'step', label, type: 'backend' };
    for (const card of [measureSemanticCard(node), measureChannelCard(node, 92)]) {
      const lines = workflowTextLines(card, 'title');
      assert.ok(lines.length > 1, label);
      assert.equal(lines.join(''), label);
      for (const word of intact) assert.ok(lines.some(line => line.includes(word)), lines.join(' / '));
    }
  }
});

test('a narrow detail keeps a two-character word intact when both lines can fit', () => {
  const node = { id: 'step', type: 'backend', label: '订单', sublabel: '处理库存不足的订单' };
  const lines = workflowTextLines(measureSemanticCard(node), 'sublabel');
  assert.equal(lines.join(''), node.sublabel);
  assert.ok(lines.some(line => line.includes('不足')), lines.join(' / '));
});

test('multi-word Korean workflow titles fall back to grapheme wrapping at max card width instead of overflowing', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: '보안 점검', locale: 'ko', quality_profile: 'showcase', output: 'korean-wrap.html' },
    lanes: [{ id: 'sec', label: '보안' }],
    nodes: [
      { id: 'auth', lane: 'sec', type: 'backend', label: '사용자인증서비스설정 데이터베이스접근권한 애플리케이션보안검사' },
      { id: 'done', lane: 'sec', type: 'backend', label: '검토 완료' },
    ],
    edges: [{ from: 'auth', to: 'done', label: '통과' }],
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase', twoDimensional: true });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  const card = measureSemanticCard(workflow.nodes[0], { singleLine: 'title' });
  assert.equal(workflowTextLines(card, 'title').length, 2);
});

function semanticHandoffs(lanes, links) {
  return {
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Synchronize', output: 'flow.html', quality_profile: 'showcase' },
    lanes: [...new Set(lanes)].map(id => ({ id, label: id })),
    nodes: lanes.map((lane, i) => ({ id: 'n' + i, type: 'backend', label: 'N' + i, lane })),
    edges: links.map(([a, b]) => ({ from: 'n' + a, to: 'n' + b })),
  };
}

test('automatic rows share card sizes and keep mixed-script actions intact', () => {
  const workflow = semanticHandoffs(['desk', 'desk', 'desk', 'worker', 'worker'],
    [[0, 1], [1, 2], [2, 3], [3, 4]]);
  Object.assign(workflow.nodes[0], { label: '校验身份与角色', tag: 'token' });
  workflow.nodes[1].label = '创建派单并确保 Worker';
  Object.assign(workflow.nodes[2], { label: '认领并写入 PTY', sublabel: 'queued → submitted' });
  workflow.nodes[3].label = 'Worker 处理任务';
  workflow.edges[0].label = '角色允许';
  const original = structuredClone(workflow);
  const { receipt: { nodes, viewBox }, svg } = compileSuccessfully(workflow);
  assert.equal(new Set(nodes.map(n => n.height)).size, 1);
  assert.ok(new Set(nodes.map(n => n.width)).size <= 2);
  assert.ok(nodes.every(n => n.width >= 120));
  assert.ok(viewBox[0] <= 1240);
  assert.match(svg, />认领并写入 PTY<\/text>/);
  assert.deepEqual(workflow, original);
});

test('one wide detail does not force short details to wrap or move their icons onto the title row', () => {
  const workflow = branchedPath(Array(6).fill('queue'), 6, []);
  for (const edge of workflow.edges) edge.label = '进入队列';
  const details = ['附带原始校验记录', '根据 Queue 状态决定下一步操作', '核对输入记录状态',
    '登记进度', '写入当前处理结果', '结束任务'];
  workflow.nodes.forEach((node, i) => Object.assign(node, { label: '提交记录', sublabel: details[i] }));
  const { receipt: { nodes, viewBox }, svg } = compileAligned(workflow);
  assert.ok(viewBox[0] <= 1240);
  assert.equal(new Set(nodes.map(node => node.height)).size, 1);
  assert.ok(!svg.includes('data-sigil-anchor'), 'keep the icon beside both rows');
  for (const detail of details) assert.ok(svg.includes('>' + detail + '</text>'), detail);
});

test('taller automatic cards center the sigil and every measured text row together', () => {
  const card = measureSemanticCard({ id: 'claim', type: 'backend', label: '认领并写入 PTY', sublabel: 'queued' });
  const lines = workflowTextLines(card, 'title');
  assert.equal(lines.join(''), card.label);
  assert.ok(lines.some(line => line.includes('写入')));
  const { sigil, rows } = workflowCardRows(card);
  const taller = workflowCardRows({ ...card, height: card.height + 16 });
  assert.equal(taller.sigil.y, sigil.y + 8);
  for (const [key, row] of Object.entries(rows)) assert.equal(taller.rows[key].y, row.y + 8);
});

test('automatic inline pills leave visible stems at both ends, including reverse arrows', () => {
  const workflow = semanticHandoffs(['desk', 'desk', 'desk'], [[0, 1], [2, 1]]);
  workflow.phases = [{ id: 'review', label: 'Review', nodeIds: ['n0', 'n1', 'n2'] }];
  workflow.edges[0].label = '逐条处理';
  workflow.edges[1].label = '未认领';
  const { edges, labels } = compileSuccessfully(workflow).receipt;
  for (const { points } of edges) {
    assert.equal(points.length, 2);
    const [left, right] = points.map(([x]) => x).sort((a, b) => a - b);
    const pill = labels.find(({ x }) => x > left && x < right);
    assert.ok(pill.x - pill.width / 2 - left >= 12 - 1e-6);
    assert.ok(right - pill.x - pill.width / 2 >= 12 - 1e-6);
  }
});

function laneFrames(svg) {
  return [...svg.matchAll(/<rect [^>]*data-composition-frame-kind="(?:exception-)?lane"[^>]*>/g)].map(([tag]) => {
    const number = name => Number(tag.match(new RegExp(' ' + name + '="([\\d.]+)"'))[1]);
    const top = number('y'), left = number('x');
    return { top, left, bottom: top + number('height'), right: left + number('width') };
  });
}

function captionBounds({ label, x, y }) {
  const rect = edgeCaptionBox({ label }, [x, y]);
  return { top: rect.y, bottom: rect.y + rect.height };
}

function compileAligned(workflow) {
  const result = compileWorkflow({
    workflow, twoDimensional: true, layoutFeedback: { alignHandoffs: true, balanceMargins: true },
  });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  return result;
}

test('a same-lane branch keeps the main handoff off the perimeter', () => {
  const workflow = semanticHandoffs(
    ['desk', 'local', 'local', 'desk', 'local', 'cloud', 'cloud', 'local', 'desk', 'cloud'],
    [[0, 1], [1, 2], [2, 7], [2, 3], [3, 4], [4, 8], [4, 5], [5, 6], [5, 9]],
  );
  workflow.mainPath = workflow.nodes.slice(0, 7).map(node => node.id);
  const captions = ['任务编号', '生成成功', '个人目标', '外部目标', '批准', '已变更', '一致', '全部确认', '部分失败'];
  workflow.edges.forEach((edge, i) => Object.assign(edge, { id: 'e' + i, label: captions[i] }));
  for (const compile of [compileSuccessfully, compileAligned]) {
    const { svg, receipt } = compile(workflow);
    const review = receipt.nodes.find(node => node.id === 'n3');
    const check = receipt.nodes.find(node => node.id === 'n4');
    const approval = receipt.edges.find(edge => edge.to === check.id);
    const local = ([x, y]) => x >= review.x && x <= check.x + check.width
      && y >= review.y + review.height / 2 && y <= check.y + check.height / 2;
    assert.ok(approval.points.every(local), 'approval must not wrap around the first step or approach from below');
    const skip = captionBounds(receipt.labels.find(label => label.label === '部分失败'));
    const last = laneFrames(svg).at(-1);
    // Include a pixel for the two outline strokes.
    assert.ok(skip.top >= last.top + 9 || skip.bottom <= last.top - 9);
  }
});

function branchedPath(lanes, pathLength, branches) {
  const links = Array.from({ length: pathLength - 1 }, (_, i) => [i, i + 1]);
  const workflow = semanticHandoffs(lanes, [...links, ...branches]);
  workflow.mainPath = workflow.nodes.slice(0, pathLength).map(node => node.id);
  for (const edge of workflow.edges) edge.label = 'send';
  return workflow;
}

function pathWithExceptions(lanes, pathLength, branches) {
  const workflow = branchedPath(lanes, pathLength, branches);
  workflow.lanes.at(-1).variant = 'exception';
  const exits = new Set(workflow.nodes.filter(n => n.lane === 'ex').map(n => n.id));
  for (const edge of workflow.edges) {
    if (exits.has(edge.to)) Object.assign(edge, { role: 'error', variant: 'security' });
  }
  return workflow;
}

function verticals(points) {
  return points.slice(1).flatMap(([x, y], i) => {
    const [u, v] = points[i];
    return x === u ? [{ x, top: Math.min(v, y), bottom: Math.max(v, y) }] : [];
  });
}

function assertTrackSpacing(first, second, minimum = 14) {
  const a = verticals(first), b = verticals(second);
  assert.ok(a.length && b.length);
  for (const left of a) for (const right of b) {
    if (Math.min(left.bottom, right.bottom) > Math.max(left.top, right.top)) {
      assert.ok(Math.abs(left.x - right.x) >= minimum, `crowded tracks at ${left.x} and ${right.x}`);
    }
  }
}

test('a drop past a busy lane uses the open left port instead of hooking under the destination', () => {
  const workflow = branchedPath(['in', 'in', 'work', 'out', 'in'], 3, [[1, 3], [1, 4]]);
  const { receipt: { nodes, edges } } = compileSuccessfully(workflow);
  const target = nodes.find(node => node.id === 'n3');
  const { points } = edges.find(edge => edge.to === target.id);
  assert.equal(points.at(-1)[0], target.x);
  assert.ok(points.every(([, y]) => y <= target.y + target.height));
  assertPortSpacing(edges, 'n1');
});

test('a main handoff can pass an intervening row of branches inside the lane walls', () => {
  const workflow = branchedPath(['a', 'a', 'b', 'b', 'd', 'd', 'c', 'c', 'c'], 6, [[1, 6], [6, 7], [6, 8]]);
  workflow.lanes.sort((a, b) => a.id.localeCompare(b.id));
  const { svg, receipt: { edges } } = compileAligned(workflow);
  const { points } = edges.find(edge => edge.to === 'n4');
  const [, source, middle, target] = laneFrames(svg);
  assert.ok(points.every(([x, y]) => x >= middle.left + 16 && x <= middle.right - 16
    && y >= source.top && y <= target.bottom));
});

test('a straight handoff blocking the upper arch leaves an inset lower track for the skip and its label', () => {
  const workflow = branchedPath(['a', 'b', 'b', 'a', 'b', 'b'], 5, [[1, 5]]);
  workflow.edges.at(-1).label = 'retry';
  const { svg, receipt: { edges, labels } } = compileAligned(workflow);
  const { bottom } = laneFrames(svg).at(-1);
  const { points } = edges.find(edge => edge.to === 'n5');
  assert.ok(points.every(([, y]) => y <= bottom - 16));
  assert.ok(captionBounds(labels.find(label => label.label === 'retry')).bottom <= bottom - 8);
});

test('a shared terminal stays before a later lane visit and leaves the upward handoff clear', () => {
  const workflow = branchedPath(['ui', 'ui', 'queue', 'queue', 'data', 'data', 'queue', 'ui', 'queue'],
    8, [[1, 4], [2, 8], [3, 8]]);
  const { svg, receipt: { nodes, edges } } = compileAligned(workflow);
  const card = id => nodes.find(node => node.id === id);
  assert.ok(card('n8').x + card('n8').width < card('n6').x);
  const { points } = edges.find(edge => edge.to === 'n7');
  assert.equal(points.length, 2);
  const { right } = laneFrames(svg)[0];
  assert.ok(points.every(([x]) => x <= right - 16));
  const skip = edges.find(edge => edge.from === 'n1' && edge.to === 'n4');
  assert.equal(skip.points.at(-1)[0], card('n4').x);
  assertPortSpacing(edges, 'n1');
});

test('both handoffs from a fork to two workers returning to separate outcomes stay local', () => {
  const workflow = branchedPath(['desk', 'work', 'desk', 'work', 'desk'], 3, [[0, 3], [3, 4]]);
  for (const compile of [compileSuccessfully, compileAligned]) {
    const { nodes, edges } = compile(workflow).receipt;
    const fork = nodes.find(n => n.id === 'n0');
    for (const id of ['n1', 'n3']) {
      const child = nodes.find(n => n.id === id);
      const { points } = edges.find(e => e.from === fork.id && e.to === id);
      assert.ok(points.every(([x, y]) => y >= fork.y && y <= child.y + child.height
        && x >= Math.min(fork.x, child.x) && x <= Math.max(fork.x + fork.width, child.x + child.width)),
        `handoff to ${id} leaves the two cards: ${JSON.stringify(points)}`);
    }
  }
});

test('parallel workers returning to one upper join keep both handoffs below the fork', () => {
  const workflow = pathWithExceptions(['ui', 'ui', 'queue', 'queue', 'worker', 'ui', 'ui', 'worker', 'ex'],
    7, [[3, 7], [7, 5], [2, 8], [3, 8]]);
  const { svg, receipt: { nodes, edges } } = compileAligned(workflow);
  const [, queue, worker] = laneFrames(svg);
  for (const id of ['n4', 'n7']) {
    const { points } = edges.find(e => e.from === 'n3' && e.to === id);
    assert.ok(points.length <= 3 && points.every(([, y]) => y >= queue.top && y <= worker.bottom), id);
  }
  const reversed = compileAligned({ ...workflow, nodes: [...workflow.nodes].reverse(), edges: [...workflow.edges].reverse() });
  assert.deepEqual(reversed.receipt.nodes, nodes);
  assert.deepEqual(reversed.receipt.edges, edges);
});

test('a shortcut returning above two rejection paths leaves a straight main descent', () => {
  const workflow = pathWithExceptions(['ui', 'api', 'api', 'api', 'store', 'ui', 'store', 'ex', 'ex', 'ex', 'ex'],
    6, [[2, 6], [6, 5], [0, 7], [1, 8], [3, 9], [3, 10]]);
  for (const edge of workflow.edges) if (edge.from === 'n3') edge.label = '需要额外审核';
  const { edges, diagnostics } = compileSuccessfully(workflow).receipt;
  assert.deepEqual(diagnostics, []);
  const route = to => edges.find(e => e.from === 'n3' && e.to === to).points;
  assert.equal(route('n4').length, 2);
  for (const id of ['n9', 'n10']) assert.ok(route(id).length <= 4, id);
  const reversed = { ...workflow, nodes: [...workflow.nodes].reverse(), edges: [...workflow.edges].reverse() };
  assert.deepEqual(compileSuccessfully(reversed).receipt.edges, edges);
});

test('a drop from an upper branch clears the rising return inside the lane envelope', () => {
  const workflow = pathWithExceptions(['ui', 'ui', 'api', 'run', 'run', 'run', 'run', 'api', 'ui', 'ui', 'ex', 'ex', 'ex', 'ex'],
    9, [[5, 9], [9, 6], [9, 13], [2, 10], [3, 11], [4, 12], [12, 7]]);
  for (const edge of workflow.edges) edge.label = '提交任务';
  const { svg, receipt: { edges, labels } } = compileAligned(workflow);
  const frames = laneFrames(svg);
  const { top, right } = frames[0], { bottom } = frames.at(-2);
  const drop = edges.find(e => e.to === 'n13').points;
  const rise = edges.find(e => e.from === 'n12').points;
  assert.ok(drop.length <= 4);
  assertTrackSpacing(drop, rise);
  assert.ok([...drop, ...rise].every(([x, y]) => x <= right - 14 && y >= top && y <= bottom));
  assert.ok(labels.every(label => captionBounds(label).top >= top && captionBounds(label).bottom <= bottom));
});

const wrappedCardText = /<text data-(?:node-label=""|detail="context")[^>]*><tspan/;

test('a one-step alternative before a downward join keeps dense cards readable in seven columns', () => {
  const workflow = pathWithExceptions(['in', 'in', 'in', 'in', 'check', 'check', 'check', 'check', 'out', 'out', 'ex', 'ex'],
    9, [[7, 9], [9, 8], [4, 10], [7, 11]]);
  for (const edge of workflow.edges) edge.label = '递交审核';
  workflow.edges[4].label = '自动化处理';
  workflow.nodes.forEach((node, i) => Object.assign(node, {
    label: [1, 9].includes(i) ? '标记过期的库存' : '确认仓库库存',
    sublabel: [1, 6].includes(i) ? '未找到可用的库存记录' : '核对库存是否充足',
  }));
  const { svg, receipt: { nodes, edges, viewBox } } = compileAligned(workflow);
  assert.ok(viewBox[0] <= 1240 && new Set(nodes.map(n => n.col)).size <= 7);
  assert.ok(nodes.find(n => n.id === 'n9').col < nodes.find(n => n.id === 'n8').col);
  assert.doesNotMatch(svg, wrappedCardText);
  const { right } = laneFrames(svg)[0];
  assert.ok(edges.find(e => e.to === 'n11').points.every(([x]) => x < right));
});

test('a bottom return and its caption fit inside the last ordinary lane', () => {
  const workflow = branchedPath(['ui', 'pool', 'run', 'run', 'pool', 'ui', 'out', 'out'],
    6, [[2, 6], [3, 7], [6, 4], [7, 4]]);
  const { svg, receipt: { edges, labels } } = compileSuccessfully(workflow);
  const { bottom } = laneFrames(svg).at(-1);
  assert.ok(edges.find(e => e.from === 'n6').points.every(([, y]) => y <= bottom - 8));
  assert.ok(labels.every(label => captionBounds(label).bottom <= bottom - 8));
});

test('a dense automatic row fits a short title without crowding either lane or the dashed enclosure', () => {
  const workflow = branchedPath([...Array(8).fill('process'), 'failure', 'failure'], 8, [[5, 8], [4, 9]]);
  workflow.lanes.at(-1).variant = 'exception';
  workflow.nodes[3].label = '检查运行实例';
  workflow.nodes[3].sublabel = '读取配置';
  for (const tall of [false, true]) {
    if (tall) Object.assign(workflow.nodes[9], { tag: 'retry', label: '请检查执行记录并手动重试已中断的任务' });
    const { svg, receipt: { nodes, edges, labels, viewBox } } = compileSuccessfully(workflow);
    assert.ok(viewBox[0] <= 1240);
    if (!tall) {
      assert.match(svg, />检查运行实例<\/text>/);
      assert.equal(new Set(nodes.map(node => node.height)).size, 1);
      for (const { points: [[left], [right]] } of edges.filter(e => workflow.mainPath.includes(e.to))) {
        const pill = labels.find(l => left < l.x && l.x < right);
        assert.ok(pill.x - pill.width / 2 - left >= 8 && right - pill.x - pill.width / 2 >= 8);
      }
    } else {
      const failures = nodes.filter(node => node.lane === 'failure');
      assert.ok(failures[0].height > 52);
      assert.equal(failures[0].height, failures[1].height);
    }
    const frames = laneFrames(svg);
    assert.equal(frames.length, 3, 'keep both the lane and its dashed exception frame');
    for (const node of nodes) {
      for (const frame of node.lane === 'failure' ? frames.slice(1) : [frames[0]]) {
        assert.ok(node.y - frame.top >= 16 && frame.bottom - node.y - node.height >= 16, node.id);
      }
    }
  }
});

test('the closer of two stacked parents gets the direct drop into the exception lane', () => {
  const workflow = branchedPath(['desk', 'api', 'worker', 'api', 'api', 'ex', 'ex'], 4,
    [[1, 4], [4, 3], [4, 5], [2, 6]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(-2)) Object.assign(edge, { role: 'error', variant: 'security' });
  for (const edges of [workflow.edges, [...workflow.edges].reverse()]) {
    const { receipt } = compileSuccessfully({ ...workflow, edges });
    const col = i => receipt.nodes.find(n => n.id === 'n' + i).col;
    assert.equal(col(2), col(4));
    assert.equal(col(6), col(2));
    assert.equal(Math.abs(col(5) - col(4)), 1);
    assert.equal(receipt.edges.find(e => e.to === 'n6').points.length, 2);
  }
});

test('a fork entered and left from above keeps both failure drops clear of the main return', () => {
  const workflow = branchedPath(['desk', 'api', 'worker', 'api', 'desk', 'api', 'ex', 'ex'],
    5, [[1, 5], [5, 3], [5, 6], [2, 7]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(-2)) Object.assign(edge, { role: 'error', variant: 'security' });
  const { svg, receipt: { nodes, edges } } = compileSuccessfully(workflow);
  const frame = laneFrames(svg).at(-1);
  for (const { id, x, width } of nodes.filter(n => n.lane === 'ex')) {
    assert.ok(x - frame.left >= 16 && frame.right - x - width >= 16);
    assert.equal(edges.find(e => e.to === id).points.length, 2);
  }
  const worker = nodes.find(n => n.id === 'n2');
  const success = edges.find(e => e.from === worker.id && e.to === 'n3');
  assert.ok(success.points.length <= 3 && success.points.every(([, y]) => y <= worker.y + worker.height));
});

test('consecutive steps with separate failures keep the nearer drop straight through a turn', () => {
  for (const path of [['gate', 'work'], ['gate', 'work', 'work']]) {
    const workflow = branchedPath([...path, 'ex', 'ex'], path.length, [[0, path.length], [1, path.length + 1]]);
    workflow.lanes.at(-1).variant = 'exception';
    for (const edge of workflow.edges.slice(-2)) Object.assign(edge, { role: 'error', variant: 'security' });
    const { nodes, edges } = compileAligned(workflow).receipt;
    const drop = id => edges.find(e => e.from === id && !workflow.mainPath.includes(e.to));
    assert.equal(drop('n1').points.length, 2);
    const target = nodes.find(n => n.id === drop('n0').to);
    assert.ok(drop('n0').points.every(([, y]) => y <= target.y + target.height));
  }
});

test('failure drops stay between their rows when three outcomes return to the same join', () => {
  const workflow = branchedPath(['ui', 'ui', 'run', 'work', 'run', 'run', 'ui', 'ex', 'ex', 'ex'],
    7, [[2, 7], [7, 4], [3, 8], [8, 4], [3, 9], [9, 4]]);
  workflow.lanes.at(-1).variant = 'exception';
  // The nearer return sorts before the final drop. Reserving the return
  // first used to put two bends on the same 2px stretch of a corridor.
  const ids = ['begin', 'dispatch', 'send', 'done', 'summary', 'end',
    'cancel', 'skipped', 'interrupt', 'stopped', 'failure', 'failed'];
  const labels = ['接收任务', '创建', '提交', '完成', '处理完毕', '返回',
    '取消任务', '已取消', '任务已超时', '等待处理', '执行任务时失败', '处理错误'];
  workflow.edges.forEach((edge, i) => Object.assign(edge, { id: ids[i], label: labels[i] }));
  for (const i of [6, 8, 10]) Object.assign(workflow.edges[i], { role: 'error', variant: 'security' });
  for (const compile of [compileSuccessfully, compileAligned]) {
    const { svg, receipt: { edges, nodes } } = compile(workflow);
    const frame = laneFrames(svg).at(-1);
    assert.deepEqual(collectAmbiguousCorridors({
      routedRelations: edges.map(relation => ({ relation, points: relation.points })),
      includeSharedEndpoints: () => true, minOverlapPx: 0,
    }), []);
    for (const id of ['send', 'cancel', 'interrupt', 'failure']) {
      const { points, from, to } = edges.find(e => e.id === id);
      const source = nodes.find(n => n.id === from), target = nodes.find(n => n.id === to);
      assert.ok(points.length <= 4 && points.every(([x, y]) =>
        x >= frame.left + 16 && x <= frame.right - 16 && y >= source.y && y <= target.y + target.height), id);
    }
    const route = id => edges.find(e => e.id === id).points;
    assertTrackSpacing(route('interrupt'), route('skipped'), 16);
    assertTrackSpacing(route('failed'), route('skipped'), 16);
  }
});

function assertPortSpacing(edges, id) {
  const ports = edges.filter(e => e.from === id || e.to === id)
    .map(e => e.from === id ? e.points[0] : e.points.at(-1));
  assert.ok(ports.length > 1, id);
  for (const [i, [x, y]] of ports.entries()) {
    for (const [u, v] of ports.slice(0, i)) {
      assert.ok(Math.hypot(x - u, y - v) >= 16, `${id} has crowded ports at ${x},${y} and ${u},${v}`);
    }
  }
}

function compileStableHandoffs(workflow) {
  const result = compileAligned(workflow);
  const reversed = compileAligned({ ...workflow, nodes: [...workflow.nodes].reverse(), edges: [...workflow.edges].reverse() });
  for (const field of ['viewBox', 'nodes', 'edges', 'labels']) {
    assert.deepEqual(reversed.receipt[field], result.receipt[field], field);
  }
  return result;
}

function assertBottomReturns({ svg, receipt: { nodes, edges } }, sources, target) {
  const join = nodes.find(n => n.id === target);
  const { bottom } = laneFrames(svg).at(-1);
  const paths = sources.map(id => {
    const source = nodes.find(n => n.id === id);
    const { points } = edges.find(e => e.from === id && e.to === target);
    assert.ok(points.every(([x, y]) => x >= source.x && x <= join.x + join.width
      && y >= join.y + join.height && y <= bottom - 16), id);
    return points;
  });
  assertTrackSpacing(paths[0], paths[1], 16);
  assertPortSpacing(edges, target);
}

function labelDenseWorkflow(workflow, label = '检查本地记录') {
  workflow.meta.locale = 'zh-CN';
  for (const node of workflow.nodes) Object.assign(node, { label, sublabel: '核对每条输入的记录' });
  for (const edge of workflow.edges) edge.label = '核验成功';
}

function assertInsideLanes({ svg, receipt: { edges, labels } }) {
  const frames = laneFrames(svg);
  const { top, left, right } = frames[0];
  const { bottom } = frames.at(-1);
  const inside = ([x, y]) => x >= left + 8 && x <= right - 8 && y >= top + 8 && y <= bottom - 8;
  for (const { from, to, points } of edges) {
    assert.ok(points.every(inside), `${from} → ${to} leaves the lanes`);
  }
  for (const { label, x, y } of labels) {
    const box = edgeCaptionBox({ label }, [x, y]);
    assert.ok(inside([box.x, box.y]) && inside([box.x + box.width, box.y + box.height]), label);
  }
}

function assertClearHeadings(workflow, { svg, receipt }) {
  const frames = laneFrames(svg);
  for (const [i, lane] of workflow.lanes.entries()) {
    const heading = { x: frames[i].left + 14, y: frames[i].top + 12, width: laneHeaderWidth(lane, i), height: 14 };
    for (const { points } of receipt.edges) {
      for (const [j, end] of points.slice(1).entries()) {
        assert.ok(segmentRectClearance({ start: points[j], end }, heading) >= 8, lane.id);
      }
    }
  }
}

function assertLocalRoutes(workflow, { svg, receipt }) {
  const frames = laneFrames(svg);
  const frameByLane = new Map(workflow.lanes.map((lane, i) => [lane.id, frames[i]]));
  const owner = new Map(workflow.nodes.map(n => [n.id, frameByLane.get(n.lane)]));
  // Every edge in these fixtures has a caption, including anonymous edges.
  assert.equal(receipt.labels.length, receipt.edges.length);
  for (const [i, { from, to, points }] of receipt.edges.entries()) {
    if (owner.get(from) !== owner.get(to)) continue;
    const { top, bottom } = owner.get(from);
    assert.ok(points.every(([, y]) => y >= top + 8 && y <= bottom - 8), from + ' → ' + to);
    const box = captionBounds(receipt.labels[i]);
    assert.ok(box.top >= top && box.bottom <= bottom, from + ' → ' + to);
  }
}

function assertPillClearance({ svg, receipt }) {
  const borders = laneFrames(svg).flatMap(({ top, bottom }) => [top, bottom]);
  for (const label of receipt.labels) {
    const pill = captionBounds(label);
    assert.ok(borders.every(y => pill.bottom <= y - 8 || pill.top >= y + 8), label.edge ?? label.label);
  }
  return borders;
}

test('a blocked first column keeps the handoff straight and both exception paths inside a landscape grid', () => {
  const workflow = pathWithExceptions(['a', 'b', 'c', 'c', 'd', 'd', 'b', 'a', 'ex', 'c', 'd', 'ex', 'ex'],
    8, [[1, 8], [2, 9], [9, 3], [3, 12], [12, 6], [4, 10], [10, 5], [10, 11], [4, 11]]);
  labelDenseWorkflow(workflow);
  for (const lane of workflow.lanes) lane.label = '工作步骤';
  // The recovery sorts ahead of the main descent, which needs its port.
  workflow.edges.forEach((edge, i) => Object.assign(edge, { id: 'link_' + (i + 1), label: '通过' }));
  const result = compileStableHandoffs(workflow);
  const { edges, viewBox: [width, height] } = result.receipt;
  assert.ok(width > height && width <= 1240 && height <= 750);
  assert.doesNotMatch(result.svg, /data-reader-fit="width-first"/);
  assert.doesNotMatch(result.svg, wrappedCardText);
  assertInsideLanes(result);
  assertClearHeadings(workflow, result);
  assertPillClearance(result);
  assert.equal(edges.find(e => e.to === 'n2').points.length, 2);
  assert.ok(edges.find(e => e.to === 'n8').points.length <= 4);
});

test('sibling recoveries before a descending join leave direct drops and a local retry beside the worker', () => {
  const workflow = pathWithExceptions(['a', 'a', 'b', 'b', 'c', 'b', 'd', 'ex', 'ex', 'ex'],
    7, [[0, 7], [7, 2], [1, 8], [8, 2], [5, 3], [4, 9], [9, 3]]);
  labelDenseWorkflow(workflow);
  // Let the nearer return claim its port before the second drop is routed.
  workflow.edges.forEach((edge, i) => edge.id = 'e' + (i + 1));
  workflow.edges[2].label = '提交全部任务';
  workflow.edges[9].label = '继续下一步骤';
  workflow.edges[11].label = '安全检查未通过';
  const result = compileStableHandoffs(workflow);
  assertInsideLanes(result);
  assertPillClearance(result);
  const { edges, nodes } = result.receipt;
  for (const id of ['n7', 'n8']) assert.equal(edges.find(e => e.to === id).points.length, 2);
  const retry = edges.find(e => e.from === 'n9').points;
  const source = nodes.find(n => n.id === 'n9');
  assert.ok(retry.length <= 4 && retry.every(([, y]) => y <= source.y + source.height));
});

test('a local resume stays under its shortcut while a retry clears the cross-lane descent', () => {
  const workflow = pathWithExceptions(
    ['desk', 'desk', 'core', 'work', 'work', 'work', 'core', 'core', 'work', 'desk', 'ex', 'ex', 'ex', 'ex'],
    8, [[1, 3], [3, 8], [8, 4], [5, 9], [6, 2], [2, 10], [2, 11], [3, 12], [3, 13], [4, 13]]);
  labelDenseWorkflow(workflow);
  workflow.edges[6].label = '填写完毕并确认审核结果';
  workflow.edges[8].label = '暂存等待审批';
  Object.assign(workflow.edges[9], { role: 'return', label: '恢复后提交' });
  workflow.edges[11].role = 'return';
  workflow.edges[4].label = '审核已通过';

  const result = compileStableHandoffs(workflow);
  const { nodes, edges, viewBox: [width, height] } = result.receipt;
  assert.ok(width > height && width <= 1240 && height <= 900);
  assertInsideLanes(result);
  assert.equal(edges.length, workflow.edges.length);
  const col = id => nodes.find(node => node.id === id).col;
  assert.ok(col('n3') < col('n8') && col('n8') < col('n4'));
  const shortcut = edges.find(edge => edge.from === 'n1' && edge.to === 'n3');
  assert.ok(shortcut.points.length <= 4, 'the descent should not wrap around the exception lane');
});

test('a free earlier exception slot preserves single-line cards across successive failing handoffs', () => {
  const workflow = pathWithExceptions(['a', 'a', 'b', 'c', 'c', 'c', 'c', 'd', 'd', ...Array(7).fill('ex')],
    9, [[3, 9], [4, 10], [6, 11], [7, 12], [4, 13], [5, 14], [2, 15]]);
  labelDenseWorkflow(workflow);
  Object.assign(workflow.nodes[10], { label: '显示编辑的记录', sublabel: '核对记录 64 KiB' });
  workflow.edges[4].label = workflow.edges[5].label = '检查运行环境';
  workflow.edges[10].label = '请求超时或被拒绝';
  workflow.edges[11].label = '请求过期或取消';
  const result = compileStableHandoffs(workflow);
  const [width, height] = result.receipt.viewBox;
  assert.ok(width <= 1240 && height < 800);
  assert.doesNotMatch(result.svg, wrappedCardText);
  assert.ok(result.receipt.edges.find(e => e.to === 'n11').points.length <= 4);
  assertInsideLanes(result);
  assertPillClearance(result);
});

test('a short gutter still leaves a place for a bent drop caption clear of both exception borders', () => {
  const workflow = pathWithExceptions([...Array(7).fill('a'), 'ex', 'ex'], 7, [[0, 7], [1, 8]]);
  labelDenseWorkflow(workflow);
  workflow.lanes.at(-1).label = '保护与回退';
  for (const edge of workflow.edges.slice(0, 6)) edge.label = '检查每项操作';
  const result = compileStableHandoffs(workflow);
  assert.equal(compileAligned(workflow).svg, result.svg);
  assert.equal(result.receipt.labels.length, workflow.edges.length);
  assertPillClearance(result);
});

test('a shared failure beside two rising arrivals stays local to the join', () => {
  const workflow = pathWithExceptions(['a', 'a', 'b', 'c', 'c', 'a', 'a', 'ex', 'ex', 'c'],
    7, [[0, 7], [2, 8], [3, 9], [9, 5], [3, 8], [5, 8]]);
  labelDenseWorkflow(workflow);
  for (const edge of workflow.edges) edge.label = edge.role === 'error' ? '当前步骤未通过' : '完成';
  const result = compileStableHandoffs(workflow);
  assertInsideLanes(result);
  assertPillClearance(result);
  const drop = result.receipt.edges.find(e => e.from === 'n5' && e.to === 'n8');
  assert.ok(drop.points.length <= 4);
  assert.ok(drop.points.every(([, y]) => y >= drop.points[0][1] && y <= drop.points.at(-1)[1]));
});

test('local alternatives and early exits leave a deep main path on compact horizontal rows', () => {
  const workflow = branchedPath(
    ['in', 'in', 'review', 'review', 'work', 'work', 'work', 'out', 'out', 'review', 'work', 'work', 'out', 'in'],
    9, [[2, 9], [9, 3], [4, 10], [6, 11], [7, 12], [12, 8], [3, 13]],
  );
  labelDenseWorkflow(workflow);
  const result = compileStableHandoffs(workflow);
  const { nodes, viewBox, edges } = result.receipt;
  assertInsideLanes(result);
  assertLocalRoutes(workflow, result);
  assert.ok(viewBox[0] <= 1240 && viewBox[1] < 750);
  assert.equal(new Set(nodes.map(n => [n.width, n.height].join(':'))).size, 1);
  assert.equal(new Set(nodes.map(n => n.y)).size, workflow.lanes.length);
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const [i, to] of workflow.mainPath.slice(1).entries()) {
    const from = workflow.mainPath[i];
    assert.ok(byId.get(to).x >= byId.get(from).x);
    assert.equal(edges.find(e => e.from === from && e.to === to).points.length, 2);
  }
});

test('a path wider than the reader can fold between lanes without reversing or stacking a row', () => {
  const rows = ['in', 'review', 'work', 'out'];
  const workflow = branchedPath([...rows.flatMap(id => [id, id, id]), 'review', 'out', 'work', 'work', 'in'],
    12, [[3, 12], [12, 4], [9, 13], [13, 10], [6, 14], [8, 15], [4, 16]]);
  labelDenseWorkflow(workflow);
  const stepped = compileWorkflow({
    workflow, twoDimensional: true, layoutFeedback: { spinePitch: 24, balanceMargins: true },
  });
  assert.ok(stepped.ok, JSON.stringify(stepped.diagnostics));
  for (const result of [compileStableHandoffs(workflow), stepped]) {
    assertInsideLanes(result);
    assertClearHeadings(workflow, result);
    assertLocalRoutes(workflow, result);
    assertReadableSublabels(result, 8.5);
    const { viewBox, columns, nodes } = result.receipt;
    assert.ok(viewBox[0] <= 1240 && viewBox[1] < 750);
    assert.ok(columns.every(x => x > 0 && x < viewBox[0]));
    for (const lane of rows) {
      const row = nodes.filter(n => n.lane === lane).sort((a, b) => a.col - b.col);
      assert.ok(row.every(n => n.y === row[0].y && n.width === row[0].width));
      assert.ok(row.slice(1).every((n, i) => n.x >= row[i].x + row[i].width));
    }
  }
});

test('a terminal join includes an explicit return without crowding titles or routing a branch outside its lane', () => {
  const workflow = semanticHandoffs(['ui', 'api', 'api', 'api', 'api', 'errors', 'store', 'store', 'ui'],
    [[0, 1], [1, 2], [1, 3], [3, 6], [3, 4], [4, 5], [4, 7], [6, 8], [7, 8]]);
  workflow.mainPath = ['n0', 'n1', 'n3', 'n6', 'n8'];
  for (const [i, edge] of workflow.edges.entries()) {
    edge.id = 'e' + i;
    edge.label = ['request', 'invalid', 'ok', 'create', 'edit', 'denied', 'allow', 'created', 'saved'][i];
  }
  workflow.edges[1].role = workflow.edges[5].role = 'error';
  workflow.edges[4].role = 'branch';
  workflow.edges[8].role = 'return';
  workflow.lanes[1].label = 'Service gateway';
  for (const result of [compileStableHandoffs(workflow), compileSuccessfully(workflow)]) {
    assertInsideLanes(result);
    assertClearHeadings(workflow, result);
    assertLocalRoutes(workflow, result);
    assertBottomReturns(result, ['n6', 'n7'], 'n8');
    for (const { from, to, points } of result.receipt.edges) {
      if (from === 'n1' || to === 'n4') assert.equal(points.length, 2, from + ' → ' + to);
    }
  }
});

test('a retry can pass beside a column or a turn without brushing the headings or leaving the frame', () => {
  for (const lanes of [['a', 'b', 'c', 'd'], ['a', 'b', 'b', 'c'], ['a', 'a', 'b', 'b', 'c']]) {
    const workflow = branchedPath(lanes, lanes.length, [[lanes.length - 1, 0]]);
    for (const lane of workflow.lanes) lane.label = 'Request processing ' + lane.id;
    workflow.edges.at(-1).role = 'return';
    const result = compileAligned(workflow);
    assertInsideLanes(result);
    assertClearHeadings(workflow, result);
    assert.ok(result.receipt.edges.find(e => e.to === 'n0').points.length <= 4);
  }
});

test('interleaved exits have room for both captions inside the same lane', () => {
  const workflow = branchedPath(['a', 'b', 'b', 'b', 'c', 'b', 'b'], 5, [[2, 5], [3, 6]]);
  workflow.edges.at(-2).role = 'branch';
  workflow.edges.at(-1).role = 'error';
  const result = compileAligned(workflow);
  assertInsideLanes(result);
  assertLocalRoutes(workflow, result);
});

test('a shared rejection that rejoins the main path stays inside the exception outline', () => {
  const workflow = pathWithExceptions(['in', 'desk', 'desk', 'work', 'desk', 'in', 'in', 'ex', 'ex'],
    6, [[1, 6], [6, 2], [1, 7], [6, 7], [2, 8], [7, 4]]);
  const result = compileStableHandoffs(workflow);
  assertInsideLanes(result);
  for (const edge of result.receipt.edges.filter(e => e.from === 'n7' || e.to === 'n7')) {
    assert.ok(edge.points.length <= 4, `${edge.from} → ${edge.to} detours around the recovery`);
  }
});

test('a mixed exception footer encloses the incoming drop and the rising return together', () => {
  const workflow = pathWithExceptions(['in', 'run', 'run', 'run', 'in', 'in', 'ex', 'ex'],
    5, [[1, 5], [5, 2], [1, 6], [5, 6], [2, 7], [6, 4]]);
  const { svg, receipt: { edges, labels } } = compileAligned(workflow);
  const { bottom } = laneFrames(svg).at(-1);
  for (const edge of edges) assert.ok(edge.points.every(([, y]) => y <= bottom - 16), edge.from + ' → ' + edge.to);
  for (const label of labels) assert.ok(captionBounds(label).bottom <= bottom - 8);
});

function lowerAlternative(caption) {
  const workflow = branchedPath(['in', 'in', 'run', 'run', 'run', 'out', 'ex', 'ex', 'out', 'ex', 'ex', 'ex'],
    6, [[2, 6], [2, 11], [2, 7], [7, 4], [7, 8], [3, 9], [4, 10], [4, 8]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.filter(e => ['n6', 'n9', 'n10', 'n11'].includes(e.to))) {
    Object.assign(edge, { role: 'error', variant: 'security' });
  }
  const sibling = workflow.edges.find(e => e.to === 'n11');
  delete sibling.label;
  Object.assign(sibling, caption);
  workflow.edges.find(e => e.to === 'n9').label = 'truncated';
  return workflow;
}

test('two failures descend directly past a lower alternative and its shared output', () => {
  const result = compileStableHandoffs(lowerAlternative({ label: 'restricted' }));
  assertInsideLanes(result);
  for (const target of ['n9', 'n10']) {
    const { points } = result.receipt.edges.find(e => e.to === target);
    assert.equal(points.length, 2);
    assert.equal(points[0][0], points[1][0]);
  }
  const pill = captionBounds(result.receipt.labels.find(l => l.label === 'truncated'));
  for (const border of laneFrames(result.svg).flatMap(f => [f.top, f.bottom])) {
    assert.ok(pill.top >= border + 8 || pill.bottom <= border - 8);
  }
});

test('a condition-only failure leaves the shorter send drop straight under the fork', () => {
  const { receipt } = compileAligned(lowerAlternative({ condition: 'Validation failed' }));
  const { points } = receipt.edges.find(e => e.to === 'n6');
  assert.equal(points.length, 2);
  assert.equal(points[0][0], points[1][0]);
  assert.ok(receipt.labels.some(l => l.label === 'Validation failed'));
});

test('a first handoff clears the intervening upward exit inside the left wall', () => {
  const workflow = branchedPath(['in', 'run', 'run', 'run', 'run', 'run', 'run', 'queue'], 7, [[1, 7]]);
  labelDenseWorkflow(workflow);
  workflow.lanes.splice(1, 0, workflow.lanes.pop());
  workflow.lanes[1].label = 'Request queue';
  workflow.lanes[2].label = 'Processing';
  const result = compileAligned(workflow);
  assertInsideLanes(result);
  assert.equal(result.receipt.edges.find(e => e.to === 'n7').points.length, 2);
  assert.doesNotMatch(result.svg, wrappedCardText);
});

test('a backward handoff into the first row turns inside the right wall', () => {
  const workflow = pathWithExceptions(['in', 'desk', 'desk', 'work', 'desk', 'in', 'work', 'desk',
    'in', 'desk', 'desk', 'ex', 'ex'], 8, [[2, 10], [8, 9], [9, 5], [3, 11], [6, 12]]);
  const result = compileAligned(workflow);
  assertInsideLanes(result);
  const turn = r => r.receipt.edges.find(e => e.from === 'n9').points;
  assert.ok(turn(result).length <= 4);
  // Exchange which of the two bends would get first choice by ID.
  workflow.edges.find(e => e.to === 'n9').id = 'z';
  workflow.edges.find(e => e.from === 'n9').id = 'a';
  assert.deepEqual(turn(compileAligned(workflow)), turn(result));
});

test('a local exit and an earlier alternative both fit before the main path revisits their lane', () => {
  const workflow = pathWithExceptions(['in', 'desk', 'work', 'desk', 'in', 'work', 'in', 'desk', 'desk', 'ex', 'ex', 'ex'],
    7, [[0, 7], [7, 4], [1, 8], [2, 9], [5, 10], [5, 11]]);
  labelDenseWorkflow(workflow);
  workflow.lanes[1].label = '记录处理区';
  workflow.edges[2].id = 'resume'; // Route the revisit after the two alternatives.
  const result = compileStableHandoffs(workflow);
  const { edges } = result.receipt;
  const entry = edges.find(e => e.to === 'n1');
  assert.equal(entry.points.length, 2);
  assert.equal(entry.points[0][0], entry.points[1][0]);
  assert.ok(edges.find(e => e.to === 'n5').points.length <= 3);
  assert.doesNotMatch(result.svg, wrappedCardText);
  assertInsideLanes(result);
});

test('an early failure encloses the local alternative and the later rejection rises directly to recovery', () => {
  const workflow = branchedPath(['in', 'desk', 'work', 'work', 'in', 'in', 'desk', 'in', 'work', 'in'],
    6, [[1, 7], [2, 6], [2, 8], [8, 7], [6, 4], [4, 9]]);
  labelDenseWorkflow(workflow);
  workflow.lanes[1].label = '记录处理区';
  for (const edge of workflow.edges.filter(e => ['n7', 'n8'].includes(e.to))) {
    Object.assign(edge, { role: 'error', variant: 'security' });
  }
  const result = compileStableHandoffs(workflow);
  assertInsideLanes(result);
  assert.doesNotMatch(result.svg, wrappedCardText);
  assert.ok(result.receipt.edges.find(e => e.from === 'n8').points.length <= 3);
});

test('a shared terminal after an early failure stays at or beyond its last forward arrival', () => {
  const workflow = branchedPath(['a', 'b', 'a', 'a', 'b', 'b', 'b', 'b', 'a', 'a'],
    8, [[2, 8], [1, 9], [7, 9]]);
  workflow.edges.at(-2).role = 'error';
  const { nodes } = compileAligned(workflow).receipt;
  const finalB = nodes.find(n => n.id === 'n7');
  const terminal = nodes.find(n => n.id === 'n9');
  assert.ok(terminal.col >= finalB.col, `forward handoff from column ${finalB.col} to ${terminal.col}`);
});

test('a long retry clears the shorter branch inside the first lane without breaking text', () => {
  const workflow = pathWithExceptions(['in', 'in', 'desk', 'desk', 'work', 'desk', 'in', 'in', 'ex', 'ex', 'in'],
    8, [[1, 8], [2, 6], [4, 9], [9, 6], [6, 10], [10, 2]]);
  labelDenseWorkflow(workflow);
  workflow.nodes[10].label = '重新核验原记录';
  workflow.edges.at(-2).id = 'skip';
  Object.assign(workflow.edges.at(-1), { role: 'return', variant: 'dashed' });
  const result = compileStableHandoffs(workflow);
  assertInsideLanes(result);
  const { nodes, viewBox } = result.receipt;
  const tracks = ({ receipt: { edges } }) => [
    edges.find(e => e.to === 'n10').points, edges.find(e => e.from === 'n10').points,
  ];
  const [skip, retry] = tracks(result);
  assert.ok(retry[1][1] < skip[1][1] && skip[1][1] < nodes.find(n => n.id === 'n0').y);
  assert.ok(viewBox[0] <= 1240);
  assert.equal(new Set(nodes.map(n => n.height)).size, 1);
  assert.doesNotMatch(result.svg, wrappedCardText);
  workflow.edges.at(-1).id = 'z'; // Sort the retry after the skip instead.
  assert.deepEqual(tracks(compileAligned(workflow)), [skip, retry]);
});

test('nested skips and their captions stay inside the dashed exception outline', () => {
  const workflow = pathWithExceptions(['in', 'desk', 'work', 'work', 'work', 'work', 'ex', 'ex', 'ex', 'ex', 'ex', 'ex'],
    6, [[2, 6], [2, 7], [7, 10], [7, 11], [4, 8], [4, 9]]);
  labelDenseWorkflow(workflow);
  const result = compileSuccessfully(workflow);
  assertInsideLanes(result);
});

test('a longer exception drop leaves its sibling a short return to the shared join', () => {
  const workflow = pathWithExceptions(['in', 'gate', 'gate', 'work', 'work', 'gate', 'in', 'out', 'ex', 'ex'],
    7, [[3, 8], [3, 9], [8, 5], [9, 5], [5, 7], [7, 6]]);
  labelDenseWorkflow(workflow);
  const result = compileSuccessfully(workflow);
  assertInsideLanes(result);
  for (const from of ['n8', 'n9']) {
    assert.ok(result.receipt.edges.find(e => e.from === from).points.length <= 4);
  }
});

test('three adjacent returns leave two local drops and a forward handoff at a wide fork', () => {
  const workflow = pathWithExceptions(['in', 'queue', 'queue', 'worker', 'out', 'out', 'out', 'ex', 'ex', 'ex'],
    7, [[2, 7], [7, 4], [3, 8], [8, 4], [3, 9], [9, 4]]);
  labelDenseWorkflow(workflow);
  workflow.nodes[3].label = '运行多个 Worker';
  const result = compileStableHandoffs(workflow);
  const { nodes, edges } = result.receipt;
  const fork = nodes.find(n => n.id === 'n3');
  for (const { to, points } of edges.filter(e => e.from === fork.id)) {
    const target = nodes.find(n => n.id === to);
    assert.ok(points.length <= 3 && points.every(([x, y]) =>
      x >= fork.x && x <= target.x + target.width && y >= fork.y && y <= target.y), to);
  }
  assertBottomReturns(result, ['n7', 'n8', 'n9'], 'n4');
});

test('a shortcut across two descents stays inside the lanes before a right turn', () => {
  const workflow = branchedPath(['in', 'gate', 'work', 'work'], 4, [[0, 2]]);
  const { receipt: { nodes, edges } } = compileAligned(workflow);
  const entry = nodes.find(n => n.id === 'n0');
  const { points } = edges.find(e => e.from === entry.id && e.to === 'n2');
  assert.ok(points.every(([x, y]) => x > entry.x && y >= entry.y));
});

test('a shortcut around a shared rejection nests inside earlier returns without wrapping titles', () => {
  const workflow = pathWithExceptions(['in', 'gate', 'work', 'work', 'gate', 'in', 'work', 'gate', 'in', 'ex', 'ex', 'ex', 'ex'],
    9, [[1, 9], [0, 2], [4, 6], [4, 12], [5, 12], [3, 11], [11, 7], [2, 10], [10, 7]]);
  labelDenseWorkflow(workflow);
  workflow.edges.find(e => e.from === 'n5' && e.to === 'n6').label = '同意';
  workflow.edges.find(e => e.from === 'n5' && e.to === 'n12').label = '未通过检查';
  const result = compileStableHandoffs(workflow);
  const { nodes, edges, labels } = result.receipt;
  assert.doesNotMatch(result.svg, wrappedCardText);
  assertBottomReturns(result, ['n10', 'n11'], 'n7');
  const { bottom } = laneFrames(result.svg).at(-1);
  for (const [from, to] of [['n0', 'n2'], ['n4', 'n6']]) {
    const fork = nodes.find(n => n.id === from);
    const { points } = edges.find(e => e.from === from && e.to === to);
    assert.ok(points.every(([x, y]) => x > fork.x && y >= fork.y && y <= bottom - 16), from);
  }
  const { label, x, y } = labels.find(l => l.label === '未通过检查');
  const pill = edgeCaptionBox({ label }, [x, y]);
  const { points } = edges.find(e => e.from === 'n5' && e.to === 'n6');
  points.slice(1).forEach((end, i) => assert.ok(segmentRectClearance({ start: points[i], end }, pill) >= 8));
  assert.ok(edges.find(e => e.from === 'n6' && e.to === 'n7').points.length <= 3);
});

test('renaming shared rejections preserves canvas width and both shortcut routes', () => {
  const workflow = pathWithExceptions(['Top', 'Mid', 'Top', 'Work', 'Mid', 'Top', 'Work', 'Mid', 'Top', 'ex', 'ex'],
    9, [[1, 3], [4, 6], [1, 9], [2, 9], [4, 10], [5, 10]]);
  workflow.edges.forEach((edge, i) => { edge.id = 'e' + i; });
  const original = compileSuccessfully(workflow).receipt;
  const swap = id => id === 'n9' ? 'n10' : id === 'n10' ? 'n9' : id;
  for (const node of workflow.nodes) node.id = swap(node.id);
  for (const edge of workflow.edges) edge.to = swap(edge.to);
  const renamed = compileSuccessfully(workflow).receipt;
  assert.equal(renamed.viewBox[0], original.viewBox[0]);
  for (const [from, to] of [['n1', 'n3'], ['n4', 'n6']]) {
    const route = receipt => receipt.edges.find(e => e.from === from && e.to === to).points;
    assert.deepEqual(route(renamed), route(original));
    assert.ok(route(original).length <= 4, `${from} to ${to} should take at most two bends`);
  }
});

test('two skips into one step and a terminal below its join keep their turns in the lanes', () => {
  const workflow = pathWithExceptions(['in', 'front', 'core', 'core', 'core', 'front', 'front', 'core', 'ex', 'ex', 'ex'],
    7, [[2, 8], [8, 5], [2, 4], [3, 7], [7, 4], [4, 9], [3, 9], [9, 5], [5, 10]]);
  labelDenseWorkflow(workflow);
  const result = compileStableHandoffs(workflow);
  const [, front, core] = laneFrames(result.svg);
  const { edges } = result.receipt;
  const main = edges.find(e => e.from === 'n4' && e.to === 'n5');
  assert.ok(main.points.every(([, y]) => y >= front.top && y <= core.bottom));
  for (const { points } of edges.filter(e => e.to === 'n4')) {
    assert.ok(points.every(([, y]) => y >= core.top && y <= core.bottom));
  }
  assertBottomReturns(result, ['n8', 'n9'], 'n5');
});

test('a retry past a terminal turns up inside the last lane into the free bottom face', () => {
  const workflow = pathWithExceptions(['in', 'in', 'work', 'work', 'run', 'run', 'work', 'in', 'ex', 'ex'],
    8, [[1, 8], [6, 9], [9, 2]]);
  labelDenseWorkflow(workflow);
  for (const role of [undefined, 'return']) {
    if (role) workflow.edges.at(-1).role = role;
    const { svg, receipt: { nodes, edges } } = compileStableHandoffs(workflow);
    const target = nodes.find(n => n.id === 'n2');
    const { points } = edges.find(e => e.from === 'n9');
    const { top, bottom } = laneFrames(svg).at(-1);
    assert.equal(points.at(-1)[1], target.y + target.height);
    assert.ok(points.slice(0, -1).every(([, y]) => y >= top && y <= bottom - 16));
    assertPortSpacing(edges, target.id);
  }
});

test('a final join above unequal branches gives both workers a clear bottom approach', () => {
  const workflow = branchedPath(['in', 'in', 'gate', 'work', 'in', 'gate', 'work', 'gate', 'in'],
    5, [[1, 8], [2, 5], [5, 6], [5, 7], [6, 4]]);
  workflow.nodes[7].label = 'Verify all outstanding requests';
  const result = compileStableHandoffs(workflow);
  assertBottomReturns(result, ['n3', 'n6'], 'n4');
  const blocker = result.receipt.nodes.find(n => n.id === 'n7');
  const near = result.receipt.edges.find(e => e.from === 'n6');
  assert.ok(near.points.at(-1)[0] >= blocker.x + blocker.width + 16);
});

test('a shared recovery branch feeding a final join terminates with finite columns and routes', () => {
  const workflow = semanticHandoffs(
    ['in', 'in', 'work', 'job', 'in', 'in', 'in', 'gate', 'job', 'job', 'gate'],
    [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6],
      [1, 7], [7, 5], [7, 8], [8, 6], [4, 9], [5, 9], [1, 10]],
  );
  workflow.lanes = ['in', 'gate', 'work', 'job'].map(id => ({ id, label: id }));
  workflow.lanes.at(-1).variant = 'exception';
  workflow.mainPath = workflow.nodes.slice(0, 7).map(n => n.id);
  // A test-runner timer cannot interrupt a synchronous column search.
  const { receipt } = runInNewContext('compile()', {
    compile: () => compileSuccessfully(workflow, 'standard'),
  }, { timeout: 10_000 });
  assert.equal(receipt.nodes.length, workflow.nodes.length);
  assert.equal(receipt.edges.length, workflow.edges.length);
  assert.ok(receipt.nodes.every(n => [n.col, n.x, n.y].every(Number.isFinite)));
  assert.ok(receipt.edges.every(e => e.points.length >= 2 && e.points.flat().every(Number.isFinite)));
});

test('consecutive recoveries leave the descending continuation clear without breaking titles', () => {
  const workflow = pathWithExceptions(['in', 'in', 'in', 'in', 'work', 'work', 'work', 'work', 'out', 'ex', 'ex', 'ex'],
    9, [[1, 9], [2, 10], [9, 3], [10, 3], [7, 11]]);
  labelDenseWorkflow(workflow);
  workflow.nodes[1].sublabel = '核对输入和输出的记录路径';
  const result = compileStableHandoffs(workflow);
  assertBottomReturns(result, ['n9', 'n10'], 'n3');
  assert.doesNotMatch(result.svg, wrappedCardText);
  assert.ok(result.receipt.viewBox[0] <= 1240);

  // When every title is too wide, wrapping must keep the same two tracks.
  labelDenseWorkflow(workflow, '检查本地记录状态');
  assertBottomReturns(compileAligned(workflow), ['n9', 'n10'], 'n3');
});

test('a five-lane shortcut keeps its alternative before the join and its exit directly below', () => {
  const workflow = pathWithExceptions(['in', 'in', 'gate', 'gate', 'work', 'work', 'out', 'out', 'out', 'gate', 'ex', 'ex', 'ex'],
    9, [[2, 9], [9, 3], [9, 10], [4, 11], [6, 12], [6, 8]]);
  labelDenseWorkflow(workflow);
  for (const i of [9, 11]) workflow.nodes[i].sublabel = '依次核对每条输入的记录';
  workflow.nodes[6].sublabel = '依次核对每条输入的记录表';
  const { svg, receipt: { nodes, edges, viewBox } } = compileStableHandoffs(workflow);
  const x = id => nodes.find(n => n.id === id).x;
  assert.ok(x('n2') < x('n9') && x('n9') < x('n3'));
  assert.equal(edges.find(e => e.to === 'n10').points.length, 2);
  assert.doesNotMatch(svg, wrappedCardText);
  assert.ok(viewBox[0] <= 1240 && viewBox[1] <= 760);
  assert.match(svg, /data-legend=""/);
  assert.doesNotMatch(svg, /data-reader-fit="width-first"/);
});

test('a side branch descends through the open column before the main path fills the lower row', () => {
  const workflow = branchedPath(['gate', 'in', 'work', 'work', 'job', 'work', 'in', 'gate', 'gate', 'gate', 'job'],
    7, [[0, 7], [1, 8], [8, 9], [8, 10], [10, 6]]);
  [workflow.lanes[0], workflow.lanes[1]] = [workflow.lanes[1], workflow.lanes[0]];
  const { svg, receipt: { nodes, edges } } = compileStableHandoffs(workflow);
  const worker = nodes.find(n => n.id === 'n10');
  assert.ok(worker.col < nodes.find(n => n.id === 'n4').col);
  assert.equal(edges.find(e => e.to === worker.id).points.length, 2);
  const { right, bottom } = laneFrames(svg).at(-1);
  assert.ok(edges.find(e => e.from === worker.id).points.every(([x, y]) => x <= right - 16 && y <= bottom - 16));
});

test('a shared exit straddling a rising path leaves the recovery caption inside the frame', () => {
  const workflow = pathWithExceptions(['in', 'gate', 'work', 'work', 'work', 'gate', 'in', 'gate', 'ex', 'in', 'ex', 'ex'],
    7, [[0, 7], [7, 1], [1, 8], [3, 9], [9, 4], [9, 10], [3, 10], [4, 11], [11, 5]]);
  workflow.edges.at(-1).label = 'restore output';
  const { svg, receipt: { edges, labels } } = compileStableHandoffs(workflow);
  const { right, bottom } = laneFrames(svg).at(-1);
  const drops = edges.filter(e => e.to === 'n10');
  assert.equal(drops.length, 2);
  for (const { points } of drops) {
    assert.ok(points.every(([x, y]) => x <= right - 16 && y <= bottom - 16));
  }
  const caption = labels.find(l => l.label === 'restore output');
  assert.ok(caption.x + caption.width / 2 <= right - 8);
});

test('sibling failures and an earlier cancellation rejoin without wrapping around the exception lane', () => {
  const workflow = branchedPath(['in', 'in', 'work', 'work', 'out', 'out', 'ex', 'ex', 'ex'],
    6, [[1, 6], [2, 7], [2, 8], [6, 4], [7, 4], [8, 4]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(5, 8)) Object.assign(edge, { role: 'error', variant: 'security' });
  const { svg, receipt: { edges, nodes } } = compileAligned(workflow);
  const { left, right, bottom } = laneFrames(svg).at(-1);
  const exits = new Set(nodes.filter(n => n.lane === 'ex').map(n => n.id));
  for (const { from, to, points } of edges) {
    if (!exits.has(from) && !exits.has(to)) continue;
    const source = nodes.find(n => n.id === from);
    const target = nodes.find(n => n.id === to);
    const lowest = exits.has(to) ? target.y + target.height : bottom - 16;
    assert.ok(points.every(([x, y]) => x >= left + 16 && x <= right - 16
      && y >= Math.min(source.y, target.y) && y <= lowest), from + ' to ' + to);
  }
  assertPortSpacing(edges, 'n4');
  const returns = edges.filter(e => e.to === 'n4' && exits.has(e.from));
  assert.equal(returns.length, 3);
  for (const [i, a] of returns.entries()) {
    for (const b of returns.slice(0, i)) assertTrackSpacing(a.points, b.points, 16);
  }
});

test('an exit shared by consecutive steps and its sibling return inside the exception lane', () => {
  // The sibling may leave from the same fork or an earlier step.
  for (const fork of [3, 2]) {
    const workflow = branchedPath(['in', 'gate', 'gate', 'work', 'work', 'gate', 'in', 'ex', 'ex'],
      7, [[fork, 7], [3, 8], [4, 8], [7, 5], [8, 5]]);
    workflow.lanes.at(-1).variant = 'exception';
    for (const edge of workflow.edges.slice(6, 9)) Object.assign(edge, { role: 'error', variant: 'security' });
    const { svg, receipt: { edges, nodes } } = compileAligned(workflow);
    const { left, right, bottom } = laneFrames(svg).at(-1);
    const join = nodes.find(node => node.id === 'n5');
    const returns = edges.filter(edge => edge.from === 'n7' || edge.from === 'n8');
    assert.equal(returns.length, 2);
    for (const { from, points } of returns) {
      assert.ok(points.every(([x, y]) => x >= left + 16 && x <= right - 16
        && y >= join.y + join.height && y <= bottom - 16), from);
    }
    assertTrackSpacing(returns[0].points, returns[1].points, 16);
    assertPortSpacing(edges, join.id);
  }
});

test('left-hand tracks clear the headings they pass on both stepped and rescue rails', () => {
  const workflow = branchedPath(['a', 'work', 'data', 'done'], 4, []);
  workflow.lanes[1].label = '核对候选数据';
  for (const layoutFeedback of [{ channels: true, stepped: true }, { rescue: true }]) {
    const { ok, svg, receipt, diagnostics } = compileWorkflow({ workflow, twoDimensional: true, layoutFeedback });
    assert.ok(ok, JSON.stringify(diagnostics));
    assertClearHeadings(workflow, { svg, receipt });
  }
});

function recoveryWithAlternatives() {
  const workflow = branchedPath(['in', 'in', 'work', 'work', 'work', 'out', 'out', 'alt', 'alt', 'ex', 'ex'],
    7, [[2, 7], [7, 4], [3, 8], [8, 4], [2, 9], [3, 9], [4, 9], [9, 5], [5, 10]]);
  workflow.lanes.at(-1).variant = 'exception';
  const ids = ['open', 'start', 'choose', 'decode', 'ready', 'show', 'check', 'alt', 'trim', 'prefix',
    'disabled', 'bad-read', 'unsupported', 'warn', 'abort'];
  workflow.edges.forEach((edge, i) => {
    edge.id = ids[i];
    if (i < 6) edge.variant = 'emphasis';
    if (edge.to === 'n9' || edge.to === 'n10') Object.assign(edge, { role: 'error', variant: 'security' });
  });
  return workflow;
}

function assertInteriorArrivals({ svg, receipt: { nodes, edges } }, id, count) {
  const { left, right } = laneFrames(svg).at(-1);
  const recovery = nodes.find(n => n.id === id);
  const drops = edges.filter(e => e.to === id);
  assert.equal(drops.length, count);
  for (const { from, points } of drops) {
    const source = nodes.find(n => n.id === from);
    assert.ok(points.every(([x, y]) => x >= left + 16 && x <= right - 16
      && y >= source.y && y <= recovery.y + recovery.height), from + ' to ' + id);
  }
  assertPortSpacing(edges, id);
}

test('a lower alternative between three failing steps stays beside its fork on a six-lane page', () => {
  const workflow = pathWithExceptions(
    ['in', 'in', 'queue', 'work', 'work', 'work', 'out', 'out', 'alt', 'ex', 'ex'],
    8, [[3, 8], [8, 5], [3, 9], [4, 9], [5, 9], [9, 6], [6, 10]],
  );
  [workflow.lanes[3], workflow.lanes[4]] = [workflow.lanes[4], workflow.lanes[3]];
  labelDenseWorkflow(workflow);
  workflow.edges[7].label = '采用备用处理方式';
  workflow.edges[10].label = '处理时间超过限制';
  const result = compileStableHandoffs(workflow);
  const { svg, receipt: { edges, nodes, viewBox } } = result;
  const x = id => nodes.find(n => n.id === id).x;
  assert.ok(x('n3') < x('n8') && x('n8') < x('n5'));
  const [, , work, alt] = laneFrames(svg);
  for (const { points } of edges.filter(e => e.from === 'n8' || e.to === 'n8')) {
    assert.ok(points.every(([, y]) => y >= work.top && y <= alt.bottom));
  }
  assertInteriorArrivals(result, 'n9', 3);
  assertInsideLanes(result);
  assert.ok(viewBox[0] <= 1240 && viewBox[1] <= 780, viewBox.join(' × '));
  assert.match(svg, /data-legend=""/);
  assert.doesNotMatch(svg, wrappedCardText);
});

test('an upper decision shares an interior rejection with the fork before a busy downstream row', () => {
  const workflow = pathWithExceptions(
    ['desk', 'api', 'job', 'api', 'job', 'api', 'desk', 'api', 'ex', 'desk', 'ex', 'job', 'job'],
    7, [[0, 7], [7, 1], [1, 8], [3, 9], [9, 4], [9, 10], [3, 10], [4, 11], [11, 12], [12, 5], [11, 5]],
  );
  workflow.edges[11].label = 'deny';
  workflow.edges[12].label = 'policy denied';
  const result = compileStableHandoffs(workflow);
  assertInteriorArrivals(result, 'n10', 2);
  assertInsideLanes(result);
  const { nodes, edges, labels } = result.receipt;
  const decision = nodes.find(n => n.id === 'n9');
  const drop = edges.find(e => e.from === 'n9' && e.to === 'n10');
  assert.equal(drop.points.length, 2);
  const caption = labels.find(l => l.label === 'deny');
  assert.ok(edgeCaptionBox(caption, [caption.x, caption.y]).y >= decision.y + decision.height);
  assertPortSpacing(edges, 'n9');
});

test('a local alternative leaves earlier drops straight and keeps compact single-line cards uniform', () => {
  const workflow = pathWithExceptions(
    ['in', 'in', 'in', 'in', 'review', 'review', 'review', 'write', 'write', 'ex', 'ex', 'write'],
    9, [[4, 9], [5, 10], [7, 11], [11, 8]],
  );
  labelDenseWorkflow(workflow, '核对记录');
  workflow.nodes[1].label = '检查待处理记录';
  workflow.nodes[11].label = '标记待替换条目';
  workflow.edges[1].label = '合并';
  workflow.edges[4].label = '有效';
  const result = compileStableHandoffs(workflow);
  const { svg, receipt: { nodes, edges, viewBox } } = result;
  const x = id => nodes.find(n => n.id === id).x;
  assert.equal(new Set(nodes.map(node => node.width)).size, 1);
  assert.ok(x('n7') < x('n11') && x('n11') < x('n8'));
  for (const edge of edges.filter(e => e.from === 'n11' || e.to === 'n11')) {
    assert.ok(edge.points.length <= 3 && edge.points[0][0] < edge.points.at(-1)[0]);
  }
  for (const id of ['n9', 'n10']) assert.equal(edges.find(e => e.to === id).points.length, 2);
  assertInsideLanes(result);
  assert.ok(viewBox[0] <= 1240 && viewBox[1] < 750);
  assert.doesNotMatch(svg, wrappedCardText);
});

test('three failures share a recovery without wrapping under its outgoing return', () => {
  const workflow = recoveryWithAlternatives();
  // The terminal must not claim the recovery column when listed first.
  const result = compileAligned({ ...workflow, edges: [...workflow.edges].reverse() });
  assertInteriorArrivals(result, 'n9', 3);
  for (const id of ['n2', 'n3', 'n4', 'n5']) assertPortSpacing(result.receipt.edges, id);
});

test('a local diamond leaves the final drop and the shared recovery return in a compact grid', () => {
  const workflow = branchedPath(['in', 'gate', 'work', 'work', 'work', 'gate', 'gate', 'work', 'ex', 'ex'],
    7, [[3, 7], [7, 4], [2, 8], [4, 8], [8, 5], [5, 9]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.filter(e => e.to === 'n8' || e.to === 'n9')) {
    Object.assign(edge, { role: 'error', variant: 'security' });
  }
  const result = compileAligned(workflow);
  assertInteriorArrivals(result, 'n8', 2);
  const { nodes, edges, viewBox } = result.receipt;
  const card = id => nodes.find(node => node.id === id);
  assert.ok(card('n3').col < card('n7').col && card('n7').col < card('n4').col);
  assert.equal(card('n4').col, card('n8').col);
  assert.equal(new Set(nodes.map(node => node.height)).size, 1);
  assert.ok(viewBox[0] <= 1240 && viewBox[1] < 700);
  const { left, right, bottom } = laneFrames(result.svg).at(-1);
  for (const { points } of edges) {
    assert.ok(points.every(([x, y]) => x >= left + 16 && x <= right - 16 && y <= bottom - 16));
  }
  assertPortSpacing(edges, 'n5');
  const reversed = compileAligned({
    ...workflow, edges: [...workflow.edges].reverse(), nodes: [...workflow.nodes].reverse(),
  });
  assert.deepEqual(reversed.receipt.nodes, nodes);
  assert.deepEqual(reversed.receipt.edges, edges);
  assert.ok(migrateWorkflowDocument(workflow).ok);
});

test('a recovery in the last column can climb past a card without hugging the right wall', () => {
  const workflow = branchedPath(['in', 'gate', 'work', 'work', 'work', 'gate', 'work', 'ex'],
    6, [[3, 6], [6, 4], [2, 7], [4, 7], [7, 5]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.filter(e => e.to === 'n7')) Object.assign(edge, { role: 'error', variant: 'security' });
  const { svg, receipt: { edges } } = compileAligned(workflow);
  const { right } = laneFrames(svg).at(-1);
  const { points } = edges.find(edge => edge.from === 'n7');
  assert.ok(verticals(points).every(track => track.x <= right - 16));
});

test('an exhausted shared-recovery trial leaves the ordinary aligned grid its full routing budget', () => {
  // The rising shortcut competes with three consecutive drops. The speculative
  // placement exhausts seven attempts, but the ordinary grid can route it.
  const workflow = branchedPath(['desk', 'desk', 'work', 'work', 'work', 'desk', 'desk', 'alt', 'ex', 'ex'],
    7, [[2, 7], [7, 4], [2, 8], [3, 8], [4, 8], [8, 5], [5, 9]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.filter(e => e.to === 'n8' || e.to === 'n9')) {
    Object.assign(edge, { role: 'error', variant: 'security' });
  }
  const { receipt } = compileAligned(workflow);
  assert.equal(receipt.edges.length, workflow.edges.length);
  const col = id => receipt.nodes.find(node => node.id === id).col;
  assert.equal(col('n1'), col('n2'), 'preserve the aligned handoff');
  assert.equal(col('n2'), col('n7'), 'the ordinary grid keeps the alternative under its fork');
});

test('a long upward branch clears unrelated first-lane cards', () => {
  const { receipt: { edges, nodes } } = compileSuccessfully(recoveryWithAlternatives());
  const { points } = edges.find(e => e.id === 'alt');
  assert.ok(points.length <= 4, 'rise without first wrapping around the side of the source');
  for (const card of nodes.filter(n => n.lane === 'in')) {
    for (const [i, end] of points.entries()) {
      if (i) assert.ok(segmentRectClearance({ start: points[i - 1], end }, card) >= 14, card.id);
    }
  }
});

test('a fourth failure before the fork leaves room for both legs of the alternative', () => {
  const workflow = branchedPath(['in', 'in', 'work', 'work', 'work', 'work', 'out', 'out', 'alt', 'alt', 'ex', 'ex'],
    8, [[3, 8], [8, 5], [4, 9], [9, 5], [2, 10], [3, 10], [4, 10], [5, 10], [10, 6], [6, 11]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.filter(e => e.to === 'n10' || e.to === 'n11')) {
    Object.assign(edge, { role: 'error', variant: 'security' });
  }
  const result = compileAligned(workflow);
  assertInteriorArrivals(result, 'n10', 4);
  const { edges } = result.receipt;
  assertTrackSpacing(edges.find(e => e.to === 'n8').points, edges.find(e => e.from === 'n8').points, 16);
});

test('a recovery with more arrivals than fit its regular height still has distinct interior ports', () => {
  const workflow = branchedPath(['start', 'work', 'work', 'work', 'work', 'work', 'ex'],
    6, [[1, 6], [2, 6], [3, 6], [4, 6], [5, 6]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(5)) Object.assign(edge, { role: 'error', variant: 'security' });
  assertInteriorArrivals(compileAligned(workflow), 'n6', 5);
});

test('a main path returning through the same face keeps its arrow and departure apart', () => {
  const workflow = branchedPath(['api', 'api', 'db', 'api', 'db'], 4, [[0, 4], [4, 1]]);
  const { edges } = compileSuccessfully(workflow).receipt;
  assertPortSpacing(edges, 'n2');
  assertTrackSpacing(edges.find(e => e.to === 'n2').points, edges.find(e => e.from === 'n2').points, 16);
});

test('a bypass caption leaves room beside a straight handoff in the same gutter', () => {
  const workflow = branchedPath(['in', 'in', 'work', 'out', 'out', 'work', 'ex', 'ex'],
    5, [[3, 5], [2, 6], [3, 7], [7, 6]]);
  workflow.lanes.at(-1).variant = 'exception';
  workflow.edges.find(e => e.to === 'n3').label = 'Ready';
  workflow.edges.find(e => e.from === 'n2' && e.to === 'n6').label = '准备失败';
  const { labels } = compileAligned(workflow).receipt;
  const ready = labels.find(l => l.label === 'Ready'), failure = labels.find(l => l.label === '准备失败');
  assert.equal(ready.y, failure.y);
  assert.ok(Math.abs(ready.x - failure.x) - (ready.width + failure.width) / 2 >= 12);
});

test('a shortcut around a busy column leaves both failure approaches inside the lanes', () => {
  const workflow = branchedPath(['ui', 'ui', 'ui', 'run', 'run', 'store', 'store', 'run', 'ex', 'ex'],
    8, [[1, 8], [2, 5], [3, 9], [4, 9]]);
  workflow.lanes.at(-1).variant = 'exception';
  // Resolve the nearer failure before the one from the preceding step.
  workflow.edges[8].id = 'bypass';
  workflow.edges[9].id = 'setup';
  workflow.edges[10].id = 'failure';
  for (const edge of workflow.edges.slice(7)) {
    if (edge.to !== 'n5') Object.assign(edge, { role: 'error', variant: 'security' });
  }
  const { svg, receipt: { nodes, edges } } = compileAligned(workflow);
  const { left, right } = laneFrames(svg).at(-1);
  const [[x, y], [u, v]] = edges.filter(e => e.to === 'n9').map(e => e.points.at(-1));
  assert.ok(Math.hypot(x - u, y - v) >= 16);
  for (const { from, to, points } of edges.filter(e => e.to === 'n9' || e.id === 'bypass')) {
    const a = nodes.find(n => n.id === from), b = nodes.find(n => n.id === to);
    assert.ok(points.every(([x, y]) => x >= left + 16 && x <= right - 16
      && y >= a.y && y <= b.y + b.height), from + ' to ' + to);
  }
});

test('parallel handoffs returning to separate outcomes stay local to their fork', () => {
  const workflow = branchedPath(
    ['ui', 'work', 'service', 'work', 'ui', 'service', 'service', 'work', 'ex', 'ex', 'ex', 'ex'],
    6, [[1, 6], [6, 7], [6, 8], [2, 9], [4, 10], [5, 11]],
  );
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(-4)) Object.assign(edge, { role: 'error', variant: 'security' });
  Object.assign(workflow.edges[5], { id: 'side', role: 'async', label: '图层已开启' });
  for (const compile of [compileSuccessfully, compileAligned]) {
    const { svg, receipt: { nodes, edges, labels, diagnostics } } = compile(workflow);
    assert.deepEqual(diagnostics, []);
    const fork = nodes.find(n => n.id === 'n1');
    const child = nodes.find(n => n.id === 'n6');
    const { points } = edges.find(e => e.id === 'side');
    assert.ok(points.length <= 6 && points.every(([x, y]) =>
      x >= fork.x && x <= child.x + child.width && y >= fork.y && y <= child.y + child.height));
    const label = labels.find(l => l.edge === 'side');
    const caption = captionBounds(label);
    assert.ok(label.x >= fork.x && label.x <= child.x + child.width
      && caption.top >= fork.y && caption.bottom <= child.y + child.height);
    const exception = laneFrames(svg).at(-2);
    for (const edge of edges) {
      if (nodes.find(n => n.id === edge.to).lane === 'ex') continue;
      assert.ok(edge.points.every(([, y]) => y <= exception.top - 14), edge.from + ' to ' + edge.to);
    }
  }
});

test('nested returns to a shared join clear the last card and use separate arrows', () => {
  const workflow = branchedPath(['ui', 'run', 'run', 'run', 'run', 'run', 'ui', 'ex', 'ex', 'ex'],
    7, [[2, 7], [3, 8], [4, 9], [7, 5], [8, 5], [9, 5]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(6, 9)) Object.assign(edge, { role: 'error', variant: 'security' });
  workflow.edges[10].id = 'inner';
  for (const id of ['a', 'z']) {
    workflow.edges[9].id = id; // Route the farther return both first and last.
    const { svg, receipt: { nodes, edges, labels, diagnostics } } = compileSuccessfully(workflow);
    assert.deepEqual(diagnostics, []);
    const routes = ['n7', 'n8'].map(id => edges.find(e => e.from === id).points);
    const [[x, y], [u, v]] = routes.map(points => points.at(-1));
    assert.ok(Math.hypot(x - u, y - v) >= 16);
    assertTrackSpacing(...routes, 16);
    const card = nodes.find(n => n.id === 'n9');
    const { bottom } = laneFrames(svg).at(-1);
    for (const label of labels.filter(l => l.edge === id || l.edge === 'inner')) {
      assert.ok(captionBounds(label).top >= bottom + 16);
    }
    for (const points of routes) {
      for (let i = 1; i < points.length; i++) {
        const start = points[i - 1], end = points[i];
        assert.ok(segmentRectClearance({ start, end }, card) >= 16);
        if (start[1] === end[1] && start[1] > card.y + card.height) assert.ok(start[1] >= bottom + 16);
      }
    }
    // The aligned plan has a free column beneath the join. Every
    // return can use a separate approach without another side turn.
    const aligned = compileAligned(workflow).receipt;
    const fan = ['n7', 'n8', 'n9'].map(id => aligned.edges.find(e => e.from === id).points);
    for (const [i, points] of fan.entries()) {
      assert.ok(points.length <= 4);
      for (const other of fan.slice(0, i)) {
        assertTrackSpacing(points, other, 16);
        const [a, b] = points.at(-1), [c, d] = other.at(-1);
        assert.ok(Math.hypot(a - c, b - d) >= 16);
      }
    }
  }
});

test('a bypass and a rising handoff leave distinct tracks inside the right border', () => {
  const workflow = branchedPath(
    ['desk', 'queue', 'queue', 'worker', 'queue', 'queue', 'desk', 'exit', 'worker', 'exit'],
    7, [[2, 7], [4, 8], [5, 9]],
  );
  workflow.lanes.at(-1).variant = 'exception';
  const result = compileAligned(workflow);
  const { receipt: { edges }, svg } = result;
  const route = to => edges.find(edge => edge.to === to).points;
  assertTrackSpacing(route('n7'), route('n4'));
  const { right } = laneFrames(svg).at(-1);
  assert.ok(route('n9').every(([x]) => x <= right - 16), 'leave space inside the right border');
  assertInsideLanes(result);
});

test('a drop can pass a row extending beyond both endpoints without leaving the frame', () => {
  const workflow = pathWithExceptions(['desk', 'work', 'desk', 'work', 'work', 'ex'],
    3, [[1, 3], [3, 4], [4, 2], [3, 2], [2, 5]]);
  const result = compileAligned(workflow);
  assertInsideLanes(result);
  const drop = result.receipt.edges.find(edge => edge.to === 'n5');
  assert.ok(drop.points.length <= 4);
});

test('a return around a direct handoff clears the lane border and canvas edge', () => {
  const workflow = branchedPath(['ui', 'ui', 'run', 'run', 'work', 'run', 'ui', 'work'],
    7, [[3, 7], [7, 5]]);
  const { svg, receipt: { edges, viewBox } } = compileAligned(workflow);
  const { right } = laneFrames(svg)[0];
  const tracks = edges.filter(e => e.to === 'n5').flatMap(e => verticals(e.points));
  assert.ok(tracks.length);
  for (const { x } of tracks) {
    assert.ok(Math.abs(x - right) >= 16, `return at ${x} grazes the border at ${right}`);
    assert.ok(viewBox[0] - x >= 16);
  }
});

test('two failures bypassing a worker keep separate arrowheads at their shared recovery', () => {
  const workflow = branchedPath(['run', 'run', 'work', 'run', 'work', 'exit'],
    4, [[0, 5], [1, 4], [1, 5], [4, 3]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.filter(e => e.to === 'n5')) {
    Object.assign(edge, { role: 'error', variant: 'security' });
  }
  const { edges } = compileAligned(workflow).receipt;
  const [[x, y], [u, v]] = edges.filter(e => e.to === 'n5').map(e => e.points.at(-1));
  assert.ok(Math.hypot(x - u, y - v) >= 16, 'give each failure its own arrival');
});

test('a replay above a busy row leaves room on both sides of its condition', () => {
  const workflow = branchedPath(['queue', 'queue', 'queue'], 2, [[0, 2], [2, 1]]);
  workflow.edges[1].label = '停止且无配置';
  const { svg, receipt: { labels, nodes } } = compileSuccessfully(workflow);
  const pill = captionBounds(labels.find(l => l.label === '停止且无配置'));
  assert.ok(pill.top - laneFrames(svg)[0].top >= 12);
  assert.ok(nodes.find(n => n.id === 'n1').y - pill.bottom >= 12);
});

test('showcase flags an unmarked error-only lane without changing the authored order', async () => {
  const workflow = semanticHandoffs(['api', 'reject', 'store'], [[0, 2], [0, 1]]);
  workflow.mainPath = ['n0', 'n2'];
  Object.assign(workflow.edges[1], { role: 'error', variant: 'security' });
  const input = path.join(tmp, 'rejections.json');
  fs.writeFileSync(input, JSON.stringify(workflow));
  const result = await runCliInProcess(['validate', 'workflow', input, '--json', '--with-layout']);
  assert.equal(result.status, 0, result.stderr);
  const { layout, diagnostics } = JSON.parse(result.stdout);
  assert.ok(layout.strategy, 'advice must not disqualify showcase plans');
  const lane = id => layout.nodes.find(node => node.lane === id);
  assert.ok(['x', 'y'].some(axis => lane('api')[axis] < lane('reject')[axis]
    && lane('reject')[axis] < lane('store')[axis]));
  const hint = diagnostics?.find(d => d.code === 'workflow/unmarked-exception-lane');
  assert.equal(hint?.severity, 'warning');
  assert.equal(hint.subject.path, '/lanes/1');
});

test('a replay and an occupied arrival leave room for the worker handoff beside a failure drop', () => {
  const workflow = branchedPath(['ui', 'run', 'run', 'work', 'run', 'ex', 'ex', 'ex'],
    5, [[1, 5], [5, 2], [2, 6], [4, 7]]);
  workflow.lanes.at(-1).variant = 'exception';
  const captions = ['请求', '已运行或启动成功', '写入成功', '提交结果', '停机且无启动配置', '启动后重放', '其他投递失败', '水位不符'];
  workflow.edges.forEach((edge, i) => { edge.label = captions[i]; });
  Object.assign(workflow.edges[3], { id: 'submit', variant: 'emphasis' });
  Object.assign(workflow.edges[6], { id: 'reject', role: 'error', variant: 'security' });
  for (const quality of ['showcase', 'standard']) {
    workflow.meta.quality_profile = quality;
    const { svg, receipt: { edges, labels } } = compileAligned(workflow);
    const route = from => edges.find(e => e.from === from).points;
    assertTrackSpacing(edges.find(e => e.id === 'reject').points, route('n3'));
    for (const id of ['submit', 'reject']) {
      const { label, x, y } = labels.find(l => l.edge === id);
      const pill = edgeCaptionBox({ label }, [x, y]);
      for (const point of edges.find(e => e.id === id).points.slice(1, -1)) {
        assert.ok(segmentRectClearance({ start: point, end: point }, pill) >= 8, label);
      }
    }
    const runtime = laneFrames(svg)[1];
    for (const [, y] of route('n5').slice(1, -1)) assert.ok(Math.abs(y - runtime.bottom) >= 10);
  }
});

test('a branch rejoining above a decision keeps both successes out of the exception lane', () => {
  const workflow = branchedPath(['ui', 'api', 'api', 'api', 'store', 'ui', 'store', 'ex', 'ex'],
    6, [[2, 6], [6, 5], [2, 7], [3, 8]]);
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(-2)) Object.assign(edge, { role: 'error', variant: 'security' });
  const shortcut = clone(workflow);
  shortcut.edges.push({ from: 'n1', to: 'n5', label: 'send' });
  shortcut.edges.forEach((edge, i) => { edge.id = 'e' + i; });
  for (const input of [workflow, shortcut]) {
    for (const quality of ['showcase', 'standard']) {
      const { svg, receipt: { edges, diagnostics } } = compileSuccessfully(input, quality);
      assert.deepEqual(diagnostics, []);
      const exception = laneFrames(svg).at(-2);
      for (const edge of edges) {
        if (edge.to === 'n7' || edge.to === 'n8') continue;
        assert.ok(edge.points.every(([, y]) => y <= exception.top - 14), edge.from + ' to ' + edge.to);
      }
      for (const id of ['n4', 'n6']) assert.ok(edges.find(e => e.from === id).points.length <= 4);
      assert.ok(edges.find(e => e.to === 'n8').points.length <= 4, 'keep the rejection local');
    }
  }
});

test('two alternatives entering a lane both precede their shared continuation', () => {
  const workflow = branchedPath(['ui', 'ui', 'run', 'run', 'agent', 'agent', 'ui', 'agent', 'ex'],
    7, [[2, 8], [3, 7], [7, 5], [7, 8]]);
  workflow.lanes.at(-1).variant = 'exception';
  const aligned = compileAligned(workflow);
  const reversed = compileAligned({ ...workflow, edges: [...workflow.edges].reverse() });
  assert.deepEqual(reversed.receipt.nodes, aligned.receipt.nodes);
  for (const result of [aligned, compileSuccessfully(workflow, 'standard')]) {
    const { nodes, edges, diagnostics } = result.receipt;
    assert.deepEqual(diagnostics, []);
    const node = id => nodes.find(n => n.id === id);
    for (const id of ['n4', 'n7']) {
      assert.ok(node(id).x + node(id).width <= node('n5').x);
      const { points } = edges.find(e => e.from === 'n3' && e.to === id);
      assert.ok(points.every(([x, y]) => x >= node('n3').x && y <= node(id).y + node(id).height));
    }
  }
});

test('short alternative chains advance from the fork to the join, even with an early failure exit', () => {
  for (const chain of [[6, 7], [6, 7, 8]]) {
    const failure = chain.at(-1) + 1;
    const links = chain.map((id, i) => [id, chain[i + 1] ?? 4]);
    const workflow = branchedPath(['ui', 'work', 'work', 'run', 'run', 'ui', ...chain.map(() => 'run'), 'ex', 'ex'],
      6, [[2, 6], ...links, [1, failure], [6, failure + 1]]);
    workflow.lanes.at(-1).variant = 'exception';
    for (const edge of workflow.edges.slice(-2)) Object.assign(edge, { role: 'error', variant: 'security' });
    const { nodes, edges } = compileAligned(workflow).receipt;
    const node = i => nodes.find(n => n.id === 'n' + i);
    for (const [id, next] of [[3, 4], ...links]) {
      assert.ok(node(id).x + node(id).width <= node(next).x);
    }
    const side = edges.find(e => e.to === 'n6');
    assert.ok(side.points.every(([x, y]) => x >= node(2).x && y <= node(6).y + node(6).height));
  }
});

test('a forward join must leave the shared recovery and its shortcuts routable', () => {
  const returning = branchedPath(['ui', 'api', 'api', 'api', 'store', 'ui', 'store', 'ex', 'ex', 'ex'],
    6, [[2, 6], [6, 5], [2, 7], [3, 8], [7, 9], [8, 9]]);
  const local = branchedPath(['ui', 'ui', 'run', 'run', 'agent', 'agent', 'ui', 'agent', 'ex', 'ex', 'ex'],
    7, [[2, 8], [3, 7], [7, 5], [7, 9], [8, 10], [9, 10], [3, 5]]);
  for (const workflow of [returning, local]) {
    workflow.lanes.at(-1).variant = 'exception';
    const lane = id => workflow.nodes.find(n => n.id === id).lane;
    workflow.edges.forEach((edge, i) => {
      edge.id = 'e' + i;
      if (lane(edge.to) === 'ex' && lane(edge.from) !== 'ex') Object.assign(edge, { role: 'error', variant: 'security' });
    });
    for (const quality of ['showcase', 'standard']) {
      assert.deepEqual(compileSuccessfully(workflow, quality).receipt.diagnostics, []);
    }
  }
});

test('exception leaves stay under their parents and a skipping branch descends locally', () => {
  const workflow = branchedPath(
    ['ui', 'api', 'api', 'api', 'store', 'ui', 'exit', 'exit', 'exit'],
    6, [[1, 6], [2, 7], [3, 8], [2, 4]],
  );
  workflow.lanes.at(-1).variant = 'exception';
  for (const edge of workflow.edges.slice(5, 8)) Object.assign(edge, { role: 'error', variant: 'security' });
  const { receipt: { nodes, edges }, svg } = compileSuccessfully(workflow);
  assert.doesNotMatch(svg, /data-reader-fit="width-first"/, 'the exception lane should fit on screen');
  const node = id => nodes.find(n => n.id === id);
  for (const { from, to } of workflow.edges.slice(5, 8)) {
    assert.equal(node(to).col, node(from).col);
    assert.equal(edges.find(e => e.to === to).points.length, 2);
  }
  const skip = edges.find(e => e.from === 'n2' && e.to === 'n4');
  assert.ok(skip.points.length <= 4);
  assert.ok(skip.points.slice(1).every(([, y], i) => y >= skip.points[i][1]));
});

test('standard exception placement keeps unrelated branches on distinct tracks', () => {
  const workflow = branchedPath(
    ['desk', 'queue', 'worker', 'queue', 'desk', 'worker', 'queue', 'errors', 'errors'],
    6, [[4, 6], [5, 7], [3, 7], [6, 8]],
  );
  workflow.lanes.at(-1).variant = 'exception';
  workflow.nodes.forEach((node, i) => { node.label = 'Step ' + i; });
  const { receipt: { edges, diagnostics } } = compileSuccessfully(workflow, 'standard');
  assert.deepEqual(diagnostics, []);
  const branches = edges.filter(e => e.to === 'n8' || (e.from === 'n3' && e.to === 'n7'));
  assert.equal(branches.length, 2);
  assert.deepEqual(collectAmbiguousCorridors({
    routedRelations: branches.map(relation => ({ relation, points: relation.points })),
  }), []);
});

test('a shortcut spanning busy lanes gets a clear corridor even when overlaps are warnings', () => {
  const workflow = branchedPath(['ui', 'ui', 'ui', 'run', 'worker', 'finish', 'finish', 'ui', 'run'],
    7, [[1, 7], [2, 5], [3, 8], [4, 8]]);
  workflow.nodes.forEach((node, i) => { node.label = 'Process stage ' + i; });
  for (const quality of ['standard', 'showcase']) {
    assert.deepEqual(compileSuccessfully(workflow, quality).receipt.diagnostics, []);
  }
  const reversed = { ...workflow, edges: [...workflow.edges].reverse() };
  assert.deepEqual(compileSuccessfully(reversed, 'standard').receipt.diagnostics, []);
});

test('shared recovery alignment falls back when it crosses a main-path shortcut', () => {
  const workflow = branchedPath(
    ['work', 'work', 'review', 'work', 'work', 'errors', 'errors', 'errors'],
    5, [[0, 4], [1, 5], [4, 6], [5, 7], [6, 7]],
  );
  workflow.lanes = ['review', 'work', 'errors'].map(id => {
    const lane = workflow.lanes.find(entry => entry.id === id);
    return { ...lane, label: id[0].toUpperCase() + id.slice(1) };
  });
  workflow.lanes.at(-1).variant = 'exception';
  workflow.nodes.forEach((node, i) => { node.label = 'Node ' + i; });
  workflow.edges.forEach((edge, i) => { edge.id = 'e' + i; });
  for (const quality of ['showcase', 'standard']) {
    const { receipt: { diagnostics } } = compileSuccessfully(workflow, quality);
    assert.deepEqual(diagnostics, [], quality);
  }
});

test('exceptions joining a shared recovery keep single-line cards and a visible legend', () => {
  const workflow = branchedPath(
    ['ui', 'work', 'agent', 'agent', 'ui', 'ui', 'agent', 'errors', 'errors', 'errors'],
    6, [[2, 6], [6, 4], [1, 7], [2, 8], [7, 9], [8, 9]],
  );
  workflow.meta.locale = 'zh-CN';
  workflow.lanes.at(-1).variant = 'exception';
  const labels = ['启动待办', '准备工作树', '选择代理', '启动 Cline', '更新会话', '尝试移入评审', '运行命令', '提示准备失败', '提示启动失败', '退回待办'];
  const ids = ['start-tree', 'tree-route', 'route-native', 'native-summary', 'summary-review', 'route-term', 'term-summary',
    'tree-fail', 'route-undo', 'fail-back', 'undo-back'];
  const captions = ['请求准备', '就绪', '原生', '成功', '等待评审', '命令可用', '成功', '失败', '无可用命令', '仍在进行中', '仍在进行中'];
  workflow.nodes.forEach((node, i) => Object.assign(node, { label: labels[i], sublabel: '检查当前列' }));
  workflow.edges.forEach((edge, i) => {
    edge.id = ids[i];
    edge.label = captions[i];
    if (i < 5) edge.variant = 'emphasis';
    if (i === 7 || i === 8) Object.assign(edge, { role: 'error', variant: 'security' });
  });
  const { receipt: { nodes, edges, diagnostics }, svg } = compileSuccessfully(workflow);
  assert.deepEqual(diagnostics, []);
  assert.equal(new Set(nodes.map(node => [node.width, node.height].join('x'))).size, 1);
  for (const label of labels) assert.ok(svg.includes('>' + label + '</text>'), label);
  assert.match(svg, /data-legend=""/);
  assert.doesNotMatch(svg, /data-reader-fit="width-first"/);
  const returns = edges.filter(edge => edge.to === 'n9');
  assert.equal(returns.length, 2);
  assert.ok(returns.every(edge => edge.points.length <= 4));
  assert.ok(returns.some(edge => edge.points.length === 2));
});

test('a parallel branch enters the execution lane without wrapping below its sibling', () => {
  const workflow = branchedPath(
    ['ui', 'plan', 'ui', 'plan', 'run', 'ui', 'ui', 'run', 'run', 'exit', 'exit'],
    7, [[3, 7], [7, 8], [8, 5], [7, 9], [9, 10], [1, 10]],
  );
  workflow.lanes.at(-1).variant = 'exception';
  const { receipt: { edges }, svg } = compileAligned(workflow);
  const { points } = edges.find(e => e.to === 'n7');
  const execution = laneFrames(svg)[2];
  assert.ok(points.length <= 4);
  assert.ok(points.every(([, y]) => y <= execution.bottom));
});

test('early exits use available columns near their parents before later main-path visits', () => {
  const workflow = branchedPath(
    ['a', 'b', 'b', 'c', 'c', 'd', 'd', 'a', 'a', 'd', 'd'], 8, [[1, 8], [2, 9], [2, 10]],
  );
  const { nodes, edges } = compileAligned(workflow).receipt;
  const col = i => nodes.find(node => node.id === 'n' + i).col;
  assert.ok(col(8) < col(7) && Math.abs(col(8) - col(1)) <= 1);
  // A second exit can use the slot to the left when the next column
  // on the right is already occupied by the main path.
  for (const i of [9, 10]) assert.ok(col(i) < col(5) && Math.abs(col(i) - col(2)) <= 1);
  const [x, y] = edges.find(edge => edge.to === 'n2').points.at(-1);
  for (const edge of edges.filter(edge => edge.from === 'n2')) {
    const [u, v] = edge.points[0];
    assert.ok(Math.hypot(u - x, v - y) >= 14, 'leave room beside the incoming arrow');
  }
});

test('a return to the previous lane clears the card above a wide handoff label', () => {
  const workflow = branchedPath(['a', 'b', 'b', 'c', 'c', 'd', 'd', 'a', 'c'], 8, [[5, 8]]);
  workflow.edges[4].label = '看过全部处理结果';
  const { nodes, edges } = compileAligned(workflow).receipt;
  const card = nodes.find(node => node.id === 'n4');
  const { points } = edges.find(edge => edge.to === 'n8');
  for (const [i, end] of points.slice(1).entries()) {
    assert.ok(segmentRectClearance({ start: points[i], end }, card) >= 14);
  }
});

test('branches that rejoin the main path preserve parent order in a shared lane', () => {
  const workflow = branchedPath(['a', 'b', 'b', 'c', 'a', 'c'], 5, [[1, 5], [5, 4]]);
  const { nodes } = compileAligned(workflow).receipt;
  const x = i => nodes.find(node => node.id === 'n' + i).x;
  assert.ok(x(1) < x(2) && x(5) < x(3));
});

test('an outer bottom track leaves the legend heading a full line of clearance', () => {
  const workflow = branchedPath(['a', 'b', 'b', 'a', 'a'], 4, [[1, 4]]);
  const { svg, receipt: { edges } } = compileAligned(workflow);
  const title = svg.match(/<g data-legend=""[^>]*>\s*<text [^>]*y="([\d.]+)"[^>]*font-size="([\d.]+)"/);
  const bottom = Math.max(...edges.flatMap(edge => edge.points.map(([, y]) => y)));
  assert.ok(Number(title[1]) - Number(title[2]) - bottom >= 16);
});

test('branch and handoff pills clear both ordinary and inset exception lane borders', () => {
  const workflow = semanticHandoffs(['desk', 'desk', 'desk', 'desk', 'exit'],
    [[0, 1], [1, 2], [0, 3], [2, 4]]);
  workflow.mainPath = ['n0', 'n1', 'n2', 'n4'];
  workflow.lanes[1].variant = 'exception';
  workflow.edges[2].label = '预览';
  workflow.edges[3].label = '写入失败分支';
  const result = compileSuccessfully(workflow);
  assert.equal(result.receipt.labels.length, 2);
  const borders = assertPillClearance(result);
  assert.equal(borders.length, 6);
  const bypass = result.receipt.edges.find(edge => edge.to === 'n3').points;
  assert.ok(bypass.length >= 4);
  for (const [, y] of bypass.slice(1, -1)) assert.ok(borders.every(border => Math.abs(y - border) >= 8));
});

test('a handoff skipping a busy row uses a clear side track and labels the gap', () => {
  const workflow = semanticHandoffs(['source', 'source', 'worker', 'worker', 'recover'],
    [[0, 1], [1, 2], [2, 3], [1, 4]]);
  workflow.mainPath = ['n0', 'n1', 'n2', 'n3'];
  workflow.lanes.at(-1).variant = 'exception';
  workflow.nodes[1].label = '创建派单并确保 Worker';
  workflow.edges.forEach((edge, i) => { edge.label = ['开始', '处理', '完成', '写入失败分支'][i]; });
  const result = compileWorkflow({
    workflow, twoDimensional: true, layoutFeedback: { alignHandoffs: true, balanceMargins: true },
  });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const { edges, labels, nodes } = result.receipt;
  const { points } = edges.find(edge => edge.to === 'n4');
  const worker = nodes.find(node => node.id === 'n2');
  assert.equal(points.length, 4);
  assert.equal(points[1][0], points[2][0]);
  assert.ok(points[1][0] <= worker.x - 8 || points[1][0] >= worker.x + worker.width + 8);
  const [source, next] = laneFrames(result.svg);
  const pill = captionBounds(labels.find(item => item.label === '写入失败分支'));
  assert.ok(pill.top >= source.bottom + 8 && pill.bottom <= next.top - 8);
});

test('a terminal recovery phase shares the canvas with the main path and a multi-line condition', () => {
  const workflow = semanticHandoffs(['read', 'read', 'read', 'save', 'save', 'save', 'save', 'done', 'retry', 'retry'],
    [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [5, 8], [8, 9]]);
  workflow.lanes.at(-1).variant = 'exception';
  workflow.mainPath = workflow.nodes.slice(0, 8).map(node => node.id);
  workflow.phases = [[0, 1], [2, 3, 4, 5], [6, 7], [8, 9]].map((ids, i) => ({
    id: 'p' + i, label: 'Phase ' + i, nodeIds: ids.map(j => 'n' + j),
  }));
  for (const node of workflow.nodes) node.sublabel = '校验记录';
  workflow.nodes[8].label = '回滚运行并恢复检查点';
  for (const edge of workflow.edges) edge.label = '逐条处理';
  workflow.edges[2].label = '缺口超过 300 秒 · timestamp_gap_secs > GAP_THRESHOLD_SECS';
  const { receipt: { nodes, edges, viewBox, labels }, svg } = compileSuccessfully(workflow);
  assert.equal(edges.length, workflow.edges.length);
  assert.ok(viewBox[0] <= 1240 && nodes.every(node => node.width >= 120));
  const [first, second, , recovery] = laneFrames(svg);
  const condition = labels.find(label => label.label === workflow.edges[2].label);
  assert.ok(condition.height > 14);
  const pill = captionBounds(condition);
  assert.ok(pill.top >= first.bottom + 8 && pill.bottom <= second.top - 8);
  const heading = Number(svg.match(/<text [^>]*y="([\d.]+)"[^>]*>Phase 3<\/text>/)[1]);
  assert.ok(heading > recovery.top && heading < nodes.find(node => node.id === 'n8').y);
});

test('automatic compilation folds long runs when even the compact captions exceed the reader width', () => {
  const workflow = semanticHandoffs(['work', 'work', 'work', 'work', 'work', 'work', 'end', 'end', 'end'],
    [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [2, 6], [3, 7], [5, 8]]);
  for (const node of workflow.nodes) node.sublabel = 'Check the current delivery status';
  for (const edge of workflow.edges) edge.label = 'Continue';
  const { nodes, edges, columns, viewBox } = compileSuccessfully(workflow).receipt;
  assert.equal(edges.length, workflow.edges.length);
  assert.ok(viewBox[0] <= 1240 && columns.every(x => x > 0 && x < viewBox[0]));
  assert.ok(new Set(nodes.filter(n => n.lane === 'work').map(n => n.y)).size > 1);
  assert.equal(new Set(nodes.map(n => n.height)).size, 1);
  const [a, b] = edges.filter(edge => edge.from === 'n3').map(edge => edge.points[0]);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) >= 12, 'departure dots need separate slots');
  for (const { points } of edges) {
    for (let i = 1; i + 1 < points.length; i++) {
      const [a, b, c] = points.slice(i - 1, i + 2);
      assert.ok(b.every((value, axis) => (value - a[axis]) * (c[axis] - value) >= 0), 'route doubles back');
    }
  }
});

test('standalone wide folds preserve reading order on a lane revisit and still fold forward runs', () => {
  for (const revisit of [true, false]) {
    const lanes = Array.from({ length: 10 }, (_, i) => i < 5 || (revisit && i === 9) ? 'a' : 'b');
    const workflow = semanticHandoffs(lanes, lanes.slice(1).map((_, i) => [i, i + 1]));
    workflow.mainPath = workflow.nodes.map(node => node.id);
    const { nodes, viewBox } = compileSuccessfully(workflow, 'standard').receipt;
    const path = workflow.mainPath.map(id => nodes.find(node => node.id === id));
    const center = node => node.x + node.width / 2;
    assert.ok(path.slice(1).every((node, i) => center(node) > center(path[i])
      || (center(node) === center(path[i]) && node.y > path[i].y)));
    if (!revisit) assert.ok(viewBox[0] <= 1240 && path[0].y < path[4].y);
  }
});

test('standalone folding keeps a long forward path readable with a side exit', () => {
  const workflow = branchedPath([...Array(9).fill('delivery'), 'exit'], 9, [[2, 9]]);
  for (const node of workflow.nodes.slice(0, 9)) node.sublabel = 'Check the current delivery status';
  workflow.nodes.at(-1).label = 'Stop';
  for (const profile of ['standard', 'showcase']) {
    const { nodes, edges, viewBox, diagnostics } = compileSuccessfully(workflow, profile).receipt;
    assert.deepEqual(diagnostics, []);
    assert.ok(viewBox[0] <= 1240, String(viewBox));
    const path = workflow.mainPath.map(id => nodes.find(n => n.id === id));
    assert.ok(path.slice(1).every((node, i) => node.y >= path[i].y + path[i].height));
    assert.ok(edges.some(e => e.from === 'n2' && e.to === 'n9'));
  }
});

test('a dense title-only chain respects the reader width and vertical lane borders', () => {
  const lanes = Array.from({ length: 12 }, (_, i) => ['read', 'review', 'submit'][Math.floor(i / 4)]);
  const workflow = semanticHandoffs(lanes, lanes.slice(1).map((_, i) => [i, i + 1]));
  workflow.mainPath = workflow.nodes.map(node => node.id);
  for (const edge of workflow.edges) edge.label = '逐条处理';
  const { receipt: { viewBox, nodes, labels }, svg } = compileSuccessfully(workflow);
  assert.ok(viewBox[0] <= 1240 && viewBox[1] < 820);
  assert.equal(nodes.length, lanes.length);
  assert.ok(nodes.every(node => node.width >= 120));
  assert.equal(labels.length, workflow.edges.length);
  const borders = laneFrames(svg).flatMap(({ left, right }) => [left, right]);
  for (const { x, width } of labels) {
    assert.ok(borders.every(border => Math.abs(x - border) >= width / 2 + 8 - 1e-6));
  }
});

test('wrapped ranks size individual cards to their text while side tracks keep aligned edges', () => {
  const workflow = semanticHandoffs(['sync', 'sync', 'sync', 'sync'], [[0, 1], [1, 2], [2, 3]]);
  workflow.nodes[1].label = '处理下一批工作请求';
  for (const layoutFeedback of [{ wrap: 3 }, { channels: true }]) {
    const result = compileWorkflow({ workflow, twoDimensional: true, layoutFeedback });
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    assert.deepEqual(result.receipt.diagnostics, []);
    const { nodes } = result.receipt;
    if (layoutFeedback.channels) {
      assert.ok(nodes.every(node => node.x === nodes[0].x && node.width === nodes[0].width));
    } else {
      assert.ok(widthOf(result, 'n0') < widthOf(result, 'n1') && widthOf(result, 'n1') < 200);
      assert.match(result.svg, />处理下一批工作请求<\/text>/);
    }
  }
});

test('a single-line subtitle cannot crowd two incoming arrowheads on the ranked plan', () => {
  const workflow = semanticHandoffs(['Client', 'Service', 'Client', 'Client'], [[0, 1], [1, 2], [0, 2], [0, 3]]);
  workflow.nodes[2].sublabel = 'Once per configured site';
  workflow.edges[3].label = 'Synchronize user status';
  const result = compileSuccessfully(workflow);
  assert.deepEqual(result.receipt.diagnostics, []);
  assert.equal(result.receipt.edges.length, 4);
  assert.equal(result.receipt.mode, undefined);
});

test('dense three-lane handoffs keep a clear routing channel when long titles would close it', () => {
  const workflow = semanticHandoffs(['a', 'b', 'c', 'b', 'c', 'c', 'a'],
    [[0, 1], [1, 2], [1, 3], [1, 4], [3, 5], [4, 6], [4, 1], [6, 2]]);
  for (const node of workflow.nodes) node.label = '123456789012345678901234567890';
  workflow.phases = [{ id: 'p', label: 'Sync', nodeIds: workflow.nodes.map(n => n.id) }];
  const original = structuredClone(workflow);
  const result = compileWorkflow({ workflow, twoDimensional: true });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  assert.equal(result.receipt.edges.length, workflow.edges.length);
  assert.equal(result.receipt.mode, undefined);
  assert.deepEqual(workflow, original);
});

test('exception-outline clearance and local-drop preference keep fallback tracks available during standalone showcase migration', () => {
  const recoveryWorkflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: 'Parallel recovery', output: 'parallel-recovery.html', quality_profile: 'showcase' },
    lanes: [
      { id: 'queue', label: 'Queue' },
      { id: 'worker', label: 'Worker' },
      { id: 'store', label: 'Store' },
      { id: 'failure', label: 'Failure', variant: 'exception' },
    ],
    nodes: [
      { id: 'n0', label: 'N0', lane: 'queue', type: 'backend' },
      { id: 'n1', label: 'N1', lane: 'store', type: 'backend' },
      { id: 'n2', label: 'N2', lane: 'queue', type: 'backend' },
      { id: 'n3', label: 'N3', lane: 'queue', type: 'backend' },
      { id: 'n4', label: 'N4', lane: 'worker', type: 'backend' },
      { id: 'n5', label: 'N5', lane: 'queue', type: 'backend' },
      { id: 'n6', label: 'N6', lane: 'failure', type: 'security' },
      { id: 'n7', label: 'N7', lane: 'worker', type: 'backend' },
    ],
    mainPath: ['n0', 'n1', 'n2', 'n3', 'n4', 'n5'],
    edges: [
      ['n0', 'n1', 'start'], ['n1', 'n2', 'send'], ['n2', 'n3', 'done'], ['n3', 'n4', 'notify'],
      ['n4', 'n5', 'reject'], ['n4', 'n6', 'retry'], ['n6', 'n5', 'abort'], ['n1', 'n7', 'report'],
      ['n7', 'n5', 'accept'],
    ].map(([from, to, label]) => ({ from, to, label })),
  };
  const recovery = migrateWorkflowDocument(recoveryWorkflow, { qualityProfile: 'showcase' });
  assert.equal(recovery.ok, true, JSON.stringify(recovery.preExistingDiagnostics));

  const makeDropWorkflow = errorRole => ({
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: 'Dual exception drop', output: 'dual-drop.html', quality_profile: 'showcase' },
    lanes: [
      { id: 'queue', label: 'Queue' },
      { id: 'store', label: 'Store' },
      { id: 'failure', label: 'Failure', variant: 'exception' },
    ],
    nodes: [
      { id: 'n0', label: 'N0', lane: 'queue', type: 'backend' },
      { id: 'n1', label: 'N1', lane: 'store', type: 'backend' },
      { id: 'n2', label: 'N2', lane: 'queue', type: 'backend' },
      { id: 'n3', label: 'N3', lane: 'failure', type: 'security' },
      { id: 'n4', label: 'N4', lane: 'store', type: 'backend' },
      { id: 'n5', label: 'N5', lane: 'failure', type: 'security' },
    ],
    mainPath: ['n0', 'n1', 'n2'],
    edges: [
      ['n0', 'n1', 'start'], ['n1', 'n2', 'send'], ['n1', 'n3', 'done', errorRole],
      ['n3', 'n2', 'notify'], ['n0', 'n4', 'reject'], ['n0', 'n5', 'retry', errorRole],
      ['n5', 'n2', 'abort'],
    ].map(([from, to, label, role]) => (role ? { from, to, label, role } : { from, to, label })),
  });
  for (const role of [undefined, 'error']) {
    const drop = migrateWorkflowDocument(makeDropWorkflow(role), { qualityProfile: 'showcase' });
    assert.equal(drop.ok, true, `role=${role}: ${JSON.stringify(drop.preExistingDiagnostics)}`);
    const ranked = compileWorkflow({ workflow: makeDropWorkflow(role), twoDimensional: true, qualityProfile: 'showcase' });
    assert.equal(ranked.ok, true, `ranked role=${role}: ${JSON.stringify(ranked.diagnostics)}`);
  }
});

test('multi-step side branch keeps forward dependency order even when edge IDs sort in reverse', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: 'Side branch dependency order', output: 'side-branch-order.html', quality_profile: 'showcase' },
    lanes: [
      { id: 'main', label: '01 / Main' },
      { id: 'side', label: '02 / Side' },
    ],
    mainPath: ['start', 'end'],
    nodes: [
      { id: 'start', lane: 'main', label: 'Start', type: 'backend' },
      { id: 'end', lane: 'main', label: 'End', type: 'backend' },
      { id: 'verify', lane: 'side', label: 'Verify', type: 'backend' },
      { id: 'prepare', lane: 'side', label: 'Prepare', type: 'backend' },
      { id: 'done', lane: 'side', label: 'Done', type: 'backend' },
      { id: 'finish', lane: 'side', label: 'Finish', type: 'backend' },
    ],
    edges: [
      { id: 'main-1', from: 'start', to: 'end', label: 'fast' },
      { id: 'branch-1', from: 'start', to: 'verify', label: 'check' },
      { id: 'validate-z', from: 'verify', to: 'prepare', label: 'prep' },
      { id: 'finalize-z', from: 'prepare', to: 'done', label: 'ready' },
      { id: 'archive-a', from: 'done', to: 'finish', label: 'done' },
    ],
  };
  const reversed = {
    ...workflow,
    nodes: [...workflow.nodes].reverse(),
    edges: [...workflow.edges].reverse(),
  };
  for (const [label, doc] of [['forward', workflow], ['reversed', reversed]]) {
    const compiled = compileWorkflow({ workflow: doc, twoDimensional: true, qualityProfile: 'showcase' });
    assert.equal(compiled.ok, true, `${label}: ${JSON.stringify(compiled.diagnostics)}`);
    const xs = new Map(compiled.receipt.nodes.map(node => [node.id, node.x]));
    assert.ok(xs.get('verify') < xs.get('prepare'), `${label}: verify should precede prepare`);
    assert.ok(xs.get('prepare') < xs.get('done'), `${label}: prepare should precede done`);
    assert.ok(xs.get('done') < xs.get('finish'), `${label}: done should precede finish`);
  }
});

test('cross-fork side-branch merge keeps later predecessor ahead of shared continuation', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: 'Cross-fork merge order', output: 'cross-fork-merge.html', quality_profile: 'showcase' },
    lanes: [
      { id: 'main', label: '01 / Main' },
      { id: 'side', label: '02 / Side' },
    ],
    mainPath: ['start', 'end'],
    nodes: [
      { id: 'start', lane: 'main', label: 'Start', type: 'backend' },
      { id: 'end', lane: 'main', label: 'End', type: 'backend' },
      { id: 'review', lane: 'side', label: 'Review', type: 'backend' },
      { id: 'prepare', lane: 'side', label: 'Prepare', type: 'backend' },
      { id: 'verify', lane: 'side', label: 'Verify record status and prepare follow-up request', type: 'backend' },
      { id: 'finish', lane: 'side', label: 'Finish', type: 'backend' },
    ],
    edges: [
      { id: 'm1', from: 'start', to: 'end', label: 'next' },
      { id: 'b1', from: 'start', to: 'review', label: 'audit' },
      { id: 'b2', from: 'review', to: 'finish', label: 'done' },
      { id: 'b3', from: 'end', to: 'prepare', label: 'handoff' },
      { id: 'c-validate', from: 'prepare', to: 'verify', label: 'check' },
      { id: 'a-finish', from: 'verify', to: 'finish', label: 'complete' },
    ],
  };
  const reversed = {
    ...workflow,
    nodes: [...workflow.nodes].reverse(),
    edges: [...workflow.edges].reverse(),
  };
  for (const [label, doc] of [['forward', workflow], ['reversed', reversed]]) {
    const compiled = compileWorkflow({ workflow: doc, twoDimensional: true, qualityProfile: 'showcase' });
    assert.equal(compiled.ok, true, `${label}: ${JSON.stringify(compiled.diagnostics)}`);
    const xs = new Map(compiled.receipt.nodes.map(node => [node.id, node.x]));
    assert.ok(xs.get('prepare') < xs.get('verify'), `${label}: prepare should precede verify`);
    assert.ok(xs.get('verify') < xs.get('finish'), `${label}: verify should precede finish`);
  }
});

test('ready sibling tie-break fallback avoids crossings while preserving cross-fork merge dependencies', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: 'Seven-step merge', output: 'seven-step-merge.html', quality_profile: 'showcase' },
    lanes: [
      { id: 'service', label: '01 / Service' },
      { id: 'review', label: '02 / Review' },
      { id: 'recovery', label: '03 / Recovery' },
    ],
    mainPath: ['submit', 'process', 'notify'],
    nodes: [
      { id: 'submit', lane: 'recovery', label: 'Submit', type: 'backend' },
      { id: 'process', lane: 'service', label: 'Process', type: 'backend' },
      { id: 'notify', lane: 'review', label: 'Notify', type: 'backend' },
      { id: 'complete', lane: 'review', label: 'Complete', type: 'backend' },
      { id: 'inspect', lane: 'service', label: 'Inspect', type: 'backend' },
      { id: 'resolve', lane: 'review', label: 'Resolve', type: 'backend' },
      { id: 'verify', lane: 'review', label: 'Verify', type: 'backend' },
    ],
    edges: [
      { id: 'm1', from: 'submit', to: 'process', label: 'start' },
      { id: 'm2', from: 'process', to: 'notify', label: 'done' },
      { id: 'e2', from: 'notify', to: 'complete', label: 'finish' },
      { id: 'e3', from: 'complete', to: 'inspect', label: 'audit' },
      { id: 'e4', from: 'complete', to: 'resolve', label: 'close' },
      { id: 'e5', from: 'submit', to: 'resolve', label: 'skip' },
      { id: 'e7', from: 'notify', to: 'verify', label: 'check' },
    ],
  };
  const reversed = {
    ...workflow,
    nodes: [...workflow.nodes].reverse(),
    edges: [...workflow.edges].reverse(),
  };
  for (const [label, doc] of [['forward', workflow], ['reversed', reversed]]) {
    const migrated = migrateWorkflowDocument(doc, { qualityProfile: 'showcase' });
    assert.equal(migrated.ok, true, `${label} migrate: ${JSON.stringify(migrated.preExistingDiagnostics)}`);
    const compiled = compileWorkflow({ workflow: doc, twoDimensional: true, qualityProfile: 'showcase' });
    assert.equal(compiled.ok, true, `${label} compile: ${JSON.stringify(compiled.diagnostics)}`);
    const xs = new Map(compiled.receipt.nodes.map(node => [node.id, node.x]));
    assert.ok(xs.get('complete') < xs.get('resolve'), `${label}: complete should precede resolve`);
  }
});

test('multi-lane pipeline with wide inline labels lifts captions instead of collapsing to a vertical stack', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    layout: { mode: 'auto' },
    meta: { title: '多泳道消息处理流程', locale: 'zh-CN', output: 'multi-lane-labels.html', quality_profile: 'showcase' },
    lanes: [
      { id: 'l0', label: '设备接入' },
      { id: 'l1', label: '位置处理' },
      { id: 'l2', label: '事件与通知' },
      { id: 'l3', label: '处理结束' },
      { id: 'l4', label: '丢弃', variant: 'exception' },
    ],
    mainPath: ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9'],
    nodes: [
      { id: 's0', lane: 'l0', label: '输入端', sublabel: '原始上报报文', type: 'external' },
      { id: 's1', lane: 'l0', label: '分帧与协议解析', sublabel: '识别会话，解析字段', type: 'backend' },
      { id: 's2', lane: 'l1', label: '按对象排队', sublabel: '缓冲释放后串行处理', type: 'messagebus' },
      { id: 's3', lane: 'l1', label: '条件过滤', sublabel: '按配置检查无效点、重复点', type: 'backend' },
      { id: 's4', lane: 'l1', label: '计算区域归属', sublabel: '标记当前记录所属区域', type: 'backend' },
      { id: 's5', lane: 'l1', label: '写入记录', sublabel: '单条或批量，成功回填标识', type: 'database' },
      { id: 's6', lane: 'l2', label: '检测事件', sublabel: '进出区域、超限、异常标记', type: 'backend' },
      { id: 's7', lane: 'l2', label: '写入事件', sublabel: '逐条保存，按配置转发', type: 'database' },
      { id: 's8', lane: 'l2', label: '筛选通知', sublabel: '时效、订阅规则与用户状态', type: 'backend' },
      { id: 's9', lane: 'l2', label: '异步推送告警', sublabel: '调用配置的渠道，失败记日志', type: 'backend' },
      { id: 't0', lane: 'l3', label: '处理下一条', sublabel: '最新点更新缓存与连接', type: 'backend' },
      { id: 't1', lane: 'l3', label: '跳过通知', sublabel: '结束本次通知筛选', type: 'backend' },
      { id: 'e0', lane: 'l4', label: '停止解析', sublabel: '不生成记录', type: 'security' },
      { id: 'e1', lane: 'l4', label: '丢弃记录', sublabel: '跳过落库和事件，继续队列', type: 'security' },
    ],
    edges: [
      { id: 'e1', from: 's0', to: 's1', label: '上报原始帧', role: 'main', variant: 'emphasis' },
      { id: 'e2', from: 's1', to: 's2', label: '生成对象', role: 'main', variant: 'emphasis' },
      { id: 'e3', from: 's2', to: 's3', label: '轮到该项', role: 'main', variant: 'emphasis' },
      { id: 'e4', from: 's3', to: 's4', label: '通过', role: 'main', variant: 'emphasis' },
      { id: 'e5', from: 's4', to: 's5', label: '完成前置处理', role: 'main', variant: 'emphasis' },
      { id: 'e6', from: 's5', to: 's6', label: '成功或失败后', role: 'main', variant: 'emphasis' },
      { id: 'e7', from: 's6', to: 's7', label: '每个事件', role: 'main', variant: 'emphasis' },
      { id: 'e8', from: 's7', to: 's8', label: '写入失败也继续', role: 'main', variant: 'emphasis' },
      { id: 'e9', from: 's8', to: 's9', label: '对象符合条件', role: 'main', variant: 'emphasis' },
      { id: 'e10', from: 's1', to: 'e0', label: '无有效会话', role: 'error', variant: 'security' },
      { id: 'e11', from: 's3', to: 'e1', label: '命中过滤规则', role: 'error', variant: 'security' },
      { id: 'e12', from: 's6', to: 't0', label: '检测完毕，含无事件', role: 'branch', variant: 'default' },
      { id: 'e13', from: 's8', to: 't1', label: '过期或无人匹配', role: 'branch', variant: 'default' },
    ],
  };
  const result = compileAligned(workflow);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const [width, height] = result.receipt.viewBox;
  assert.ok(width <= 1240 && width > height, `expected horizontal swimlanes within 1240px, got ${width}x${height}`);
  assert.equal(result.receipt.labels.length, workflow.edges.length);
  assertInsideLanes(result);
  assertPillClearance(result);
});
