import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { alignedExitColumns } from '../archify/renderers/workflow/lane-channels.mjs';
import { runRendererInProcess, skillRoot, tmp } from './helpers/renderer.mjs';

async function checkedChoice(diagram) {
  const dir = fs.mkdtempSync(path.join(tmp, 'route-'));
  const input = path.join(dir, 'workflow.json');
  const out = path.join(dir, 'workflow.html');
  const report = path.join(dir, 'layout.json');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Process', output: 'workflow.html', locale: 'zh-CN', quality_profile: 'showcase' },
    ...diagram,
  }));
  const renderer = path.join(skillRoot, 'renderers/workflow/render-workflow.mjs');
  const result = await runRendererInProcess([renderer, input, out], {
    env: { ...process.env, ARCHIFY_LAYOUT_REPORT_PATH: report },
  });
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(out, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.ok(checked.ok);
  assert.deepEqual(checked.composition.issues, []);
  const layout = JSON.parse(fs.readFileSync(report, 'utf8'));
  assert.deepEqual(layout.diagnostics, []);
  const winner = layout.candidates.find(row => row.strategy === layout.strategy);
  assert.equal(winner.crossings, 0);
  assert.deepEqual(layout.edges.map(e => [e.id, e.from, e.to]).sort(), diagram.edges.map(e => [e.id, e.from, e.to]).sort());
  return { layout, winner, html, metrics: checked.composition.metrics };
}

function independentExits() {
  const steps = ['send', 'check', 'record', 'deliver', 'execute', 'settle'];
  const exits = ['queued', 'failed', 'outbox'];
  return {
    schema_version: 2, layout: { mode: 'auto' },
    lanes: [{ id: 'work', label: 'Task processing' }, { id: 'side', label: 'Other outcomes', variant: 'exception' }],
    nodes: [...steps, ...exits].map(id => ({
      id, lane: steps.includes(id) ? 'work' : 'side', type: 'backend', label: id,
      sublabel: 'Check the current delivery status', tag: 'Task',
    })),
    edges: [
      ...steps.slice(1).map((to, i) => ({ id: to, from: steps[i], to, label: 'Continue', variant: 'emphasis' })),
      ...exits.map((to, i) => ({ id: to, from: ['record', 'deliver', 'settle'][i], to, label: 'Unavailable', variant: 'dashed' })),
    ],
  };
}

test('independent exits follow the folded upstream row without a tall column or extra crossings', async () => {
  const diagram = independentExits();
  const { layout, winner, metrics } = await checkedChoice(diagram);
  assert.deepEqual(layout.nodes.map(n => n.id).sort(), diagram.nodes.map(n => n.id).sort());
  assert.equal(winner.labels, diagram.edges.length);
  assert.ok(metrics.minProjectedNodeTextPx >= 6);
  const pinned = structuredClone(diagram);
  pinned.edges[0].labelDx = 0;
  const original = await checkedChoice(pinned);
  assert.ok(layout.viewBox[1] < original.layout.viewBox[1] * 0.8);
  assert.ok(winner.length < original.winner.length);
  assert.deepEqual(layout.candidates.filter(row => row !== winner).map(row => row.strategy),
    original.layout.candidates.map(row => row.strategy));
});

test('a band reversal requires independent exits and a strict saving in upstream travel', () => {
  const diagram = independentExits();
  assert.ok(alignedExitColumns(diagram));
  for (const change of [
    d => delete d.layout,
    d => { d.meta = { viewBox: [1200, 900] }; },
    d => { d.phases = [{ nodeIds: ['record', 'deliver'] }]; },
    d => { d.groups = [{ lane: 'work' }]; },
    d => { d.edges[0].labelDx = 0; },
    d => { d.edges[0].fromSide = 'right'; },
    d => { d.edges.at(-1).role = 'return'; },
    d => { d.mainPath = ['record', 'queued']; },
    d => d.edges.push({ from: 'failed', to: 'settle' }),
    d => d.edges.pop(),
    d => { d.edges.at(-1).from = 'record'; },
    d => d.lanes.reverse(),
  ]) {
    const changed = structuredClone(diagram);
    change(changed);
    assert.equal(alignedExitColumns(changed), undefined, String(change));
  }
});

test('an automatic decision without mainPath keeps the forward branch moving right', async () => {
  const { layout, winner } = await checkedChoice({
    lanes: [{ id: 'prep', label: '启动检查' }, { id: 'result', label: '处理结果' }],
    nodes: [
      { id: 'lock', label: '取得独占权' }, { id: 'recover', label: '清理中断记录' },
      { id: 'read', label: '按游标读取', sublabel: '最多 100 帧' },
      { id: 'check', label: '首批有帧吗', icon: 'decision' },
      { id: 'empty', label: '返回空列表', lane: 'result' },
      { id: 'snapshot', label: '读取会话与时间戳' },
      { id: 'open', label: '建立检查点', sublabel: '起始状态校验通过', lane: 'result' },
    ].map(node => ({ type: 'backend', lane: 'prep', ...node })),
    edges: [
      ['lock', 'recover', '取得成功'], ['recover', 'read', '清理成功'], ['read', 'check', '查询成功'],
      ['check', 'empty', '否'], ['check', 'snapshot', '是'], ['snapshot', 'open', '读取成功'],
    ].map(([from, to, label]) => ({ id: to, from, to, label })),
  });
  const branch = layout.edges.find(edge => edge.to === 'snapshot').points;
  assert.ok(branch[0][0] < branch.at(-1)[0]);
  const empty = layout.edges.find(edge => edge.to === 'empty');
  assert.notDeepEqual(branch[0], empty.points[0]);
  assert.ok(layout.viewBox[1] < 500 && winner.bends <= 2 && winner.length < 700);
  assert.ok(layout.nodes.every(node => node.width < 150));
});

test('a compact two-lane decision still has separate approval and rejection exits', async () => {
  const { layout, winner } = await checkedChoice({
    lanes: [{ id: 'check', label: '父运行校验' }, { id: 'result', label: '启动结果' }],
    mainPath: ['load', 'guard', 'create', 'start'],
    nodes: [
      ['load', 'check', '加载子脚本', '执行器接受请求'], ['guard', 'check', '父运行有效？', '同工作区且仍活动'],
      ['create', 'result', '创建子记录', '保存父运行编号'], ['start', 'result', '安排后台执行', '返回初始记录'],
      ['reject', 'check', '拒绝启动', '不创建子记录'],
    ].map(([id, lane, label, sublabel]) => ({ id, lane, label, sublabel, type: id === 'guard' ? 'security' : 'backend' })),
    edges: [
      ['load', 'guard', '复核仍可接单'], ['guard', 'create', '通过'],
      ['guard', 'reject', '未通过'], ['create', 'start', '写入成功'],
    ].map(([from, to, label]) => ({ id: to, from, to, label })),
  });
  const exits = layout.edges.filter(edge => edge.from === 'guard').map(edge => edge.points[0]);
  assert.notDeepEqual(exits[0], exits[1]);
  assert.ok(winner.bends <= 1 && winner.length < 400);
  assert.ok(layout.viewBox[0] < 750 && layout.viewBox[1] < 450);
});

test('a checked single-line workflow keeps Chinese titles intact over a one-bend saving', async () => {
  const mainPath = ['send', 'gate', 'ledger', 'deliver', 'work', 'report'];
  const nodes = [
    ['send', 'external', 'task send', 'Orchestrator 发出派单'],
    ['gate', 'security', '鉴权与目标校验', 'token · 角色 · 成员名'],
    ['ledger', 'database', '写入派单账本', 'assignment 置为 queued'],
    ['deliver', 'backend', 'API 投递', 'claim 后 enqueueWorkItem'],
    ['work', 'backend', 'Worker 执行', '在队列内处理任务'],
    ['report', 'backend', 'task report', '写入报告并转发'],
    ['unknown', 'security', '未知成员 409', '返回当前成员名册'],
    ['parked', 'messagebus', '停止成员排队', '下次启动重放投递'],
    ['failed', 'security', '投递失败', '重新排队或取消派单'],
    ['outbox', 'database', '报告出站队列', 'Orchestrator 离线时排队'],
  ].map(([id, type, label, sublabel]) => ({
    id, type, label, sublabel, lane: mainPath.includes(id) ? 'protocol' : 'retry', ...(id === 'send' && { tag: 'HTTP 202' }),
  }));
  const { layout, winner, html } = await checkedChoice({
    lanes: [{ id: 'protocol', label: '协作协议主链' }, { id: 'retry', label: '异常与恢复', variant: 'exception' }],
    phases: [
      { id: 'intake', label: '派单入账', nodeIds: ['send', 'gate', 'unknown', 'ledger', 'parked'] },
      { id: 'execute', label: '投递与执行', nodeIds: ['deliver', 'failed', 'work'] },
      { id: 'reporting', label: '报告与转发', nodeIds: ['report', 'outbox'] },
    ],
    mainPath, nodes,
    edges: [
      ['send', 'gate', 'POST /api/task/send'], ['gate', 'ledger', 'enqueueTaskForSubscriber'],
      ['ledger', 'deliver', 'claim + enqueueWorkItem'], ['deliver', 'work', '注入派单提示'],
      ['work', 'report', 'Worker 汇报'], ['gate', 'unknown', '未知成员', 'error'],
      ['ledger', 'parked', '成员已停止', 'branch'], ['deliver', 'failed', '写入失败', 'error'],
      ['report', 'outbox', 'Orchestrator 离线', 'branch'],
    ].map(([from, to, label, role]) => ({ id: to, from, to, label, role })),
  });
  assert.ok(layout.viewBox[0] <= 1240 && winner.bends <= 4 && winner.length < 1300);
  const titles = [...html.matchAll(/<text [^>]*data-node-label=""[^>]*>([^<]+)<\/text>/g)];
  assert.deepEqual(titles.map(([, text]) => text).sort(), nodes.map(node => node.label).sort());
});

test('wide phases fold into readable lane runs with direct links and a separate failure path', async () => {
  const runs = [['capture', 'etl', 'sessions'], ['index', 'summary'], ['pipeline', 'tasks'],
    ['draft'], ['approve'], ['publish'], ['retry']];
  const mainPath = runs.flat().filter(id => id !== 'index' && id !== 'retry');
  const phases = [runs[0], runs[1], runs[2], runs[3], ['approve', 'publish'], runs[6]]
    .map((nodeIds, i) => ({ id: 'p' + i, label: 'Phase ' + i, nodeIds }));
  const lanes = runs.map(([id], i) => ({ id, label: 'Lane ' + i, ...(id === 'retry' && { variant: 'exception' }) }));
  const { layout, winner, html } = await checkedChoice({
    lanes, phases, mainPath,
    nodes: runs.flatMap(([lane, ...rest]) => [lane, ...rest].map(id => ({
      id, lane, label: id, type: 'backend', sublabel: '检查当前任务的处理状态',
    }))),
    edges: [
      ...mainPath.slice(1).map((to, i) => ({ id: to, from: mainPath[i], to, label: '提交下一步', role: 'main' })),
      { id: 'index', from: 'index', to: 'sessions', label: '更新索引', role: 'async', variant: 'dashed' },
      { id: 'failure', from: 'summary', to: 'retry', label: '重试耗尽', role: 'error', variant: 'dashed' },
    ],
  });
  assert.ok(layout.viewBox[0] <= 1240 && layout.viewBox[1] < 1300, layout.viewBox.join(' × '));
  assert.ok(winner.bends < 10 && winner.length < 3500);
  for (const id of mainPath.slice(1)) {
    const { points } = layout.edges.find(edge => edge.id === id);
    assert.equal(points.length, 2, id);
    const [[x, y], [endX, endY]] = points;
    assert.ok((x < endX && y === endY) || (x === endX && y < endY), id);
  }
  const tags = new Map([...html.matchAll(/<g [^>]*data-node-id="([^"]+)"[^>]*>/g)].map(([tag, id]) => [id, tag]));
  for (const phase of phases) {
    assert.ok(html.includes('data-workflow-phase="' + phase.id + '"'));
    for (const id of phase.nodeIds) {
      const lane = lanes[runs.findIndex(run => run.includes(id))];
      assert.ok(tags.get(id).includes('data-node-context="' + lane.label + ' › ' + phase.label + '"'), id);
    }
  }
});
