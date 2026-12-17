import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { measureChannelCard, measureSemanticCard, workflowTextLines } from '../archify/renderers/workflow/workflow-layout.mjs';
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

function assertReadableSublabels(result) {
  // The desktop contract has a 930px diagram budget and a 6px projected floor.
  const minimum = Math.max(6, Math.ceil(6 * result.receipt.viewBox[0] / 930 * 10) / 10);
  const rows = [...result.svg.matchAll(/data-detail="context"[^>]*font-size="([\d.]+)"[^>]*>([^<]+)<\/text>/g)];
  assert.ok(rows.length);
  for (const [, font] of rows) assert.ok(Number(font) >= minimum && Number(font) <= 8);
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
