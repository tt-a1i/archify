import { runCliInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { compileDataflow, compileStageCandidate } from '../archify/renderers/dataflow/dataflow-compiler.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { collectAmbiguousCorridors, labelPoint, polylineSegments, properSegmentIntersection, rectsOverlap, segmentRectClearanceWithin } from '../archify/renderers/shared/geometry.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-label-visibility.json', import.meta.url)));
async function render(t, diagram) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dataflow-label-visibility-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'source.json');
  const output = path.join(directory, 'diagram.html');
  const source = JSON.stringify(diagram);
  fs.writeFileSync(input, source);
  const env = { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' };
  delete env.ARCHIFY_QUALITY_PROFILE;
  const result = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(input, 'utf8'), source);
  return fs.readFileSync(output, 'utf8');
}
function flow(html, id = 'launch') {
  const points = html.match(new RegExp(`<path[^>]*data-edge-id="${id}"[^>]*data-composition-points="([^"]+)"`))[1]
    .split(';').map(point => point.split(',').map(Number));
  const mask = captionGroup(html, id).match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
  const [x, y, width, height] = mask.slice(1).map(Number);
  return { points, mask: { x, y, width, height } };
}
function clearRoute(mask, points) {
  return points.slice(1).every((end, index) => segmentRectClearanceWithin({ start: points[index], end }, mask, 4) >= 4);
}
function stageFrames(svg) {
  return [...svg.matchAll(/data-composition-frame-kind="stage"[^>]* x="([^"]+)"[^>]* width="([^"]+)"/g)]
    .map(([, x, width]) => ({ left: Number(x), right: Number(x) + Number(width) }));
}
function captionGroup(svg, id = 'launch') {
  return svg.match(new RegExp(`<g data-detail="context"[^>]*data-edge-id="${id}"[^>]*>[\\s\\S]*?</g>`))[0];
}
function assertTwoLines(group, label) {
  const lines = [...group.matchAll(/<tspan [^>]*>([^<]+)<\/tspan>/g)].map(m => m[1]);
  assert.equal(lines.length, 2);
  assert.equal(lines.join(''), label);
}

test('inline pills clear the departure dot and emphasis chevron in either direction', () => {
  for (const reverse of [false, true]) {
    const diagram = structuredClone(fixture);
    delete diagram.meta.viewBox;
    const edge = diagram.flows[0];
    delete edge.classification;
    edge.variant = 'emphasis';
    edge.label = 'send / report 请求';
    if (reverse) [edge.from, edge.to] = [edge.to, edge.from];
    const { points, mask } = flow(compileDataflow({ dataflow: diagram, qualityProfile: 'showcase' }));
    assert.equal(points.length, 2);
    const [start, end] = points;
    const center = mask.x + mask.width / 2;
    assert.ok(Math.abs(center - (start[0] + end[0]) / 2) <= 1);
    // Include the port dot's offset and the full chevron at stroke 1.8.
    assert.ok(Math.abs(start[0] - center) - mask.width / 2 - 5.4 >= 10);
    assert.ok(Math.abs(end[0] - center) - mask.width / 2 - 10.8 >= 10);
  }
});

test('short vertical transfers on a full grid leave the shaft visible when the pill fits beside it', () => {
  const ids = ['get', 'check', 'read', 'parse', 'show'];
  const nodes = [...ids.map(id => [id, 0]), ['output', 1]];
  const transfers = ids.slice(1, -1).map((to, i) => [ids[i], to, 'Payload', { variant: 'emphasis' }]);
  const svg = captionGrid(['Read', 'Output'], nodes,
    [...transfers, ['parse', 'show', 'Display payload'], ['show', 'output', 'Parsed data']]);
  const [frame] = stageFrames(svg);
  for (const [from, to] of transfers) {
    const { points, mask } = flow(svg, from + '-' + to);
    assert.equal(points.length, 2);
    const [start, end] = points;
    assert.equal(start[0], end[0]);
    assert.ok(segmentRectClearanceWithin({ start, end }, mask, 8) >= 8);
    assert.ok(mask.x >= frame.left + 8 && mask.x + mask.width <= frame.right - 8);
    const center = mask.y + mask.height / 2;
    assert.ok(Math.abs(start[1] - center) - mask.height / 2 - 5.4 >= 10);
    assert.ok(Math.abs(end[1] - center) - mask.height / 2 - 10.8 >= 12);
  }
  const wide = flow(svg, 'parse-show');
  assert.equal(wide.mask.x + wide.mask.width / 2, wide.points[0][0], 'a wider pill stays inline');
});

test('a third inlet leaves both directions of an automatic exchange clear for captions', () => {
  const dataflow = {
    meta: { title: 'Queue', output: 'queue.html' }, stages: [{ label: 'Sources' }, { label: 'Messages' }],
    nodes: [['router', 0], ['retry', 0], ['queue', 1]].map(([id, stage]) => ({ id, stage, label: id, type: 'backend' })),
    flows: [['retry', 'queue', '重试内容'], ['router', 'queue', '发送消息'], ['queue', 'router', '确认回执']]
      .map(([from, to, label], i) => ({ id: 'f' + i, from, to, label })),
  };
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const paths = dataflow.flows.map(({ id }) => flow(svg, id));
  for (const { mask } of paths) {
    for (const { points } of paths) assert.ok(clearRoute(mask, points));
  }
  for (const { points, mask } of paths.slice(1)) {
    assert.equal(points.length, 2);
    const [left, right] = points.map(([x]) => x).sort((a, b) => a - b);
    assert.ok(mask.x - left >= 21 && right - mask.x - mask.width >= 21);
  }
});

test('a compact stage candidate can fold a wide caption without losing text or covering the arrow', () => {
  const dataflow = structuredClone(fixture);
  delete dataflow.meta.viewBox;
  for (const node of dataflow.nodes) delete node.row;
  const edge = dataflow.flows[0];
  delete edge.classification;
  edge.label = 'stdin 提示写入 / PTY onExit';
  const { svg } = compileStageCandidate({ dataflow, qualityProfile: 'showcase' }, { gutter: 32, rowGap: 8 });
  const { points, mask } = flow(svg);
  const text = captionGroup(svg);
  assertTwoLines(text, edge.label);
  assert.ok(Number(text.match(/font-size="([^"]+)"/)[1]) > 8, 'use spare width on both lines');
  assert.ok(clearRoute(mask, points));
  assert.ok(mask.x >= points[0][0] + 16 && mask.x + mask.width <= points[1][0] - 21);
});

function assertEndpointCaption(svg, id, label, path) {
  const text = captionGroup(svg, id).match(/<text [^>]*>(.*?)<\/text>/)[1];
  assert.equal(text.replace(/<[^>]+>/g, ''), label);
  assert.ok(text.includes(path), text);
}

test('a rendered caption never breaks inside a slash-prefixed endpoint', () => {
  const dataflow = structuredClone(fixture);
  delete dataflow.meta.viewBox;
  const [edge] = dataflow.flows;
  delete edge.classification;
  for (const path of ['/api/account-balances', '/v1/user.id:sync', '/api/foo:read']) {
    edge.label = `Read ${path} updates`;
    const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
    assertEndpointCaption(svg, 'launch', edge.label, path);
  }
});

function captionGrid(stages, nodes, flows) {
  const dataflow = {
    meta: { title: 'Stage captions' }, stages: stages.map(label => ({ label })),
    nodes: nodes.map(([id, stage, row]) => ({ id, stage, row, label: id, type: 'backend' })),
    flows: flows.map(([from, to, label, pins]) => ({ id: from + '-' + to, from, to, label, ...pins })),
  };
  return compileDataflow({ dataflow, qualityProfile: 'showcase' });
}

test('a crowded caption keeps the full endpoint on one line after label placement', () => {
  const label = 'Read /api/account-balances updates';
  const svg = captionGrid(['Storage', 'Access'],
    [['db', 0], ['user', 0], ['list', 1], ['item', 1]],
    [['db', 'list', '提示词记录'], ['user', 'list', '管理员看全部'],
      ['db', 'item', label], ['user', 'item', '角色与归属', { fromSide: 'right' }]]);
  assertEndpointCaption(svg, 'db-item', label, '/api/account-balances');
});

test('stacked captions in a stage gap keep clear of each other and the crossing track', () => {
  const svg = captionGrid(['Storage', 'Access', 'Clients'],
    [['db', 0], ['user', 0], ['list', 1], ['item', 1], ['web', 2], ['search', 2], ['get', 2]],
    [['db', 'list', '提示词记录'], ['user', 'list', '管理员看全部'], ['db', 'item', '按标识取值'],
      ['user', 'item', '角色与归属'], ['list', 'web', 'Web'], ['list', 'search', 'Find'], ['item', 'get', 'Read']]);
  const a = flow(svg, 'user-list'), b = flow(svg, 'db-item');
  const [top, bottom] = [a.mask, b.mask].sort((a, b) => a.y - b.y);
  assert.ok(bottom.y - top.y - top.height >= 12, 'allow a full line of space between the two captions');
  assert.ok(clearRoute(a.mask, b.points) && clearRoute(b.mask, a.points));
});

test('two producers feeding both terminal outputs keep clear diagonals and two straight runs', () => {
  const edges = [['main', 'save', 'Primary'], ['backup', 'save', 'Fallback'],
    ['main', 'retry', 'Failure'], ['backup', 'retry', 'Skipped']];
  for (const end of [1, 0]) {
    const svg = captionGrid(['A', 'B'],
      [['main', 1 - end], ['backup', 1 - end], ['save', end], ['retry', end]], end ? edges : edges.toReversed());
    const { metrics } = checkRenderOutputHtml(svg).composition;
    assert.equal(metrics.properCrossings + metrics.resolvedCrossovers, 0);
    const { viewBox, edges: paths } = layoutReportFromSvg(svg, 'dataflow');
    assert.deepEqual(collectAmbiguousCorridors({
      routedRelations: paths.map(relation => ({ relation, points: relation.points })),
      includeSharedEndpoints: () => true,
    }), []);
    assert.ok(viewBox[1] <= 404, 'the detour fits in the two-row canvas');
    assert.equal(paths.filter(p => p.points.length === 2).length, 2);
    const shafts = paths.flatMap(p => polylineSegments(p.points)).filter(s => s.start[0] === s.end[0]);
    const [left, right] = stageFrames(svg);
    for (const id of ['backup-save', 'main-retry']) {
      const { mask } = flow(svg, id);
      assert.ok(mask.x >= left.right + 8 && mask.x + mask.width <= right.left - 8, id);
      assert.ok(shafts.every(s => segmentRectClearanceWithin(s, mask, 12) >= 12), id);
    }
  }
});

test('a single elbow centers in a free gutter and still clears both borders beside a wide caption', () => {
  for (const label of ['OK', 'Archive summary']) {
    const svg = captionGrid(['Inputs', 'Storage'],
      [['source', 0, 0], ['records', 0, 1], ['store', 1, 1]],
      [['source', 'store', label], ['records', 'store', 'Reconciled records']]);
    const [{ right: left }, { left: right }] = stageFrames(svg);
    const { points, mask } = flow(svg, 'source-store');
    assert.equal(points.length, 4);
    const x = points[1][0];
    assert.equal(x, points[2][0]);
    assert.ok(x - left >= 14 && right - x >= 14, 'keep both dashed frames clear');
    if (label === 'OK') assert.equal(x, (left + right) / 2);
    assert.ok(mask.x >= left + 8 && mask.x + mask.width <= right - 8);
    assert.ok(clearRoute(mask, points));
  }
});

test('a short caption regains its single-line pill when the stage gutter opens', () => {
  const svg = captionGrid(['Input', 'Commit', 'State'],
    [['create', 0, 0], ['commit', 1, 1], ['pending', 2, 1], ['outbox', 2, 2]],
    [['create', 'pending', '待办加一'], ['commit', 'pending', '提交后减一', { variant: 'emphasis' }],
      ['commit', 'outbox', '通知载荷']]);
  const { mask } = flow(svg, 'commit-pending');
  const [, left, right] = stageFrames(svg);
  const pill = captionGroup(svg, 'commit-pending');
  assert.match(pill, /\bc-pill-emphasis\b/);
  assert.doesNotMatch(pill, /data-pill-multiline/);
  assert.match(pill, />提交后减一<\/text>/);
  assert.ok(mask.width >= 5 * 10 + 6, 'leave room for five full-size glyphs and padding');
  assert.ok(mask.x >= left.right + 8 && mask.x + mask.width <= right.left - 8);
  for (const edge of layoutReportFromSvg(svg, 'dataflow').edges) assert.ok(clearRoute(mask, edge.points), edge.id);
});

function sharedDestinations(fixed) {
  const nodes = [['report', 0, 2], ['open', 1, 0], ['log', 1, 1], ['join', 2, 0],
    ['history', 3, 0], ['jobs', 3, 1], ['queue', 3, 2]];
  return captionGrid(['Input', 'Register', 'Check', 'Store'], fixed ? nodes : nodes.map(([id, stage]) => [id, stage]),
    [['log', 'join', '入站序号'], ['report', 'join', '已读序号'], ['open', 'history', '变更消息'],
      ['open', 'jobs', '新任务'], ['join', 'history', '有效汇报'], ['join', 'jobs', '结算结果'], ['join', 'queue', '通知载荷']]);
}

function shaftX(svg, id) {
  const shaft = polylineSegments(flow(svg, id).points).find(({ start, end }) => start[0] === end[0]);
  assert.ok(shaft, id);
  return shaft.start[0];
}

function gaps(positions) {
  const sorted = [...positions].sort((a, b) => a - b);
  return sorted.slice(1).map((value, i) => value - sorted[i]);
}

function assertSeparateInlets(svg) {
  assert.ok(Math.abs(shaftX(svg, 'log-join') - shaftX(svg, 'report-join')) >= 10, 'both rising shafts must be visible');
  assert.doesNotMatch(captionGroup(svg, 'log-join'), /data-pill-multiline/);
}

test('a stage-skipping input clears the local inlet even when the join row is fixed', () => {
  assertSeparateInlets(sharedDestinations(true));
});

test('an automatic inlet clears a sibling with a supplied side or channel and keeps both tips visible', () => {
  for (const pin of [{ fromSide: 'right' }, { route: 'vertical-channel', channelX: 207.5 }]) {
    const svg = captionGrid(['Input', 'Check'], [['log', 0, 1], ['report', 0, 2], ['join', 1, 0]],
      [['log', 'join', '入站序号', pin], ['report', 'join', '已读序号']]);
    assertSeparateInlets(svg);
    const log = flow(svg, 'log-join').points, report = flow(svg, 'report-join').points;
    if (pin.channelX) assert.equal(log[1][0], pin.channelX);
    assert.ok(Math.abs(log.at(-1)[1] - report.at(-1)[1]) >= 10);
  }
});

test('separating a pinned join keeps transfers to and from different workers distinct in the adjacent gap', () => {
  const svg = captionGrid(['Input', 'Workers', 'Join'],
    [['source', 0, 0], ['first', 1, 1], ['second', 1, 2], ['third', 1, 3], ['join', 2, 0]],
    [['first', 'join', 'State changes'], ['second', 'join', 'Terms', { route: 'vertical-channel', channelX: 422.5 }],
      ['third', 'join', 'Result'], ['source', 'first', 'Records'], ['second', 'source', 'Result']]);
  const inlets = ['first-join', 'second-join', 'third-join'].map(id => shaftX(svg, id));
  assert.equal(inlets[1], 422.5);
  assert.ok(gaps(inlets).every(gap => gap >= 10), `join shafts at ${inlets}`);
  const transfers = ['source-first', 'second-source'].map(id => shaftX(svg, id));
  assert.ok(Math.abs(transfers[0] - transfers[1]) >= 10, `adjacent shafts at ${transfers}`);
});

test('automatic rows leave a single-line inlet pill and no crossings between shared destinations', () => {
  const svg = sharedDestinations(false);
  assert.doesNotMatch(svg, /data-pill-multiline/);
  assert.match(captionGroup(svg, 'log-join'), /\bc-pill-default\b[\s\S]*>入站序号<\/text>/);
  const borders = stageFrames(svg).flatMap(({ left, right }) => [left, right]);
  const { edges } = layoutReportFromSvg(svg, 'dataflow');
  for (const { id } of edges) {
    const { mask } = flow(svg, id);
    assert.ok(borders.every(x => x <= mask.x - 8 || x >= mask.x + mask.width + 8), id);
  }
  const segments = edges.flatMap(edge => polylineSegments(edge.points));
  for (const [i, a] of segments.entries()) for (const b of segments.slice(0, i)) {
    assert.ok(!properSegmentIntersection(a.start, a.end, b.start, b.end));
  }
});

test('opposite branches leave a straight path between aligned cards and room for the return caption', () => {
  const svg = captionGrid(['Check', 'Write'],
    [['stream', 0], ['lock', 0], ['merge', 1], ['file', 1], ['error', 1]],
    [['stream', 'merge', '快照消息'], ['lock', 'file', '匹配'], ['lock', 'error', '不匹配'], ['file', 'stream', '触发广播']]);
  const { points } = flow(svg, 'lock-file');
  assert.equal(points.length, 2);
  assert.equal(points[0][1], points[1][1]);
  const { mask } = flow(svg, 'file-stream');
  const [left, right] = stageFrames(svg);
  assert.ok(mask.x - left.right >= 10 && right.left - mask.x - mask.width >= 10);
  for (const edge of layoutReportFromSvg(svg, 'dataflow').edges) assert.ok(clearRoute(mask, edge.points));
});

test('a four-way merge centers the pipeline and keeps captions between stage borders and clear of risers', () => {
  const dataflow = {
    meta: { title: 'Reports', output: 'reports.html' },
    stages: ['Input', 'Prepare', 'Generate', 'Output'].map(label => ({ label })),
    nodes: [['timeline', 0], ['code', 0], ['notes', 0], ['state', 0], ['join', 1], ['model', 2], ['hours', 3], ['tasks', 3]]
      .map(([id, stage]) => ({ id, stage, label: id, type: 'backend' })),
    flows: [['timeline', 'join', '小时时间线'], ['code', 'join', '编码摘要'], ['notes', 'join', '会议资料'], ['state', 'join', '候选小时状态'],
      ['join', 'model', '小时证据包'], ['model', 'hours', '小时文本与报告'], ['model', 'tasks', '任务与工时折叠']]
      .map(([from, to, label], i) => ({ id: 'f' + i, from, to, label })),
  };
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const { nodes } = layoutReportFromSvg(svg, 'dataflow');
  const center = id => {
    const { y, height } = nodes.find(n => n.id === id);
    return y + height / 2;
  };
  assert.ok(nodes.every(n => n.width === nodes[0].width && n.height === nodes[0].height));
  assert.equal(center('join'), (center('timeline') + center('state')) / 2);
  assert.equal(center('model'), center('join'));
  assert.equal(center('model'), (center('hours') + center('tasks')) / 2);
  const frames = stageFrames(svg);
  const paths = dataflow.flows.map(({ id }) => flow(svg, id));
  assert.ok(paths.reduce((sum, path) => sum + path.points.length - 2, 0) <= 8);
  for (const [i, { mask }] of paths.entries()) {
    const stage = dataflow.nodes.find(n => n.id === dataflow.flows[i].from).stage;
    assert.ok(mask.x >= frames[stage].right + 8 && mask.x + mask.width <= frames[stage + 1].left - 8);
    for (const [j, other] of paths.entries()) {
      if (i !== j) assert.ok(!rectsOverlap(mask, other.mask, 12));
      for (const [k, end] of other.points.slice(1).entries()) {
        const start = other.points[k];
        if (i !== j || start[0] === end[0]) assert.ok(segmentRectClearanceWithin({ start, end }, mask, 8) >= 8);
      }
    }
  }
  // A single authored row takes precedence over the common axis.
  dataflow.nodes.find(n => n.id === 'join').row = 2;
  const pinned = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const join = layoutReportFromSvg(pinned, 'dataflow').nodes.find(n => n.id === 'join');
  assert.equal(join.y + join.height / 2, 385);
});

test('a four-way split and join share port spacing without enlarging the workers', () => {
  const workers = ['one', 'two', 'three', 'four'];
  const svg = captionGrid(['Input', 'Process', 'Output'],
    [['fork', 0], ...workers.map(id => [id, 1]), ['join', 2]],
    workers.flatMap((id, i) => {
      const style = i === 0 ? { variant: 'emphasis' } : {};
      return [['fork', id, 'Raw records', style], [id, 'join', 'New records', style]];
    }));
  const departures = workers.map(id => flow(svg, 'fork-' + id).points[0][1]);
  const arrivals = workers.map(id => flow(svg, id + '-join').points.at(-1)[1]);
  assert.deepEqual(gaps(departures), gaps(arrivals));
  assert.ok(gaps(arrivals).every(gap => gap >= 7 * 1.8), 'allow for the emphasis arrowhead');
  const { nodes } = layoutReportFromSvg(svg, 'dataflow');
  for (const id of workers) assert.equal(nodes.find(n => n.id === id).height, 58);
});

test('a five-way split has room for its ports even when only four branches rejoin', () => {
  const workers = ['one', 'two', 'three', 'four', 'audit'];
  const svg = captionGrid(['Input', 'Process', 'Output'],
    [['fork', 0], ...workers.map(id => [id, 1]), ['join', 2]],
    [...workers.map(id => ['fork', id, 'Raw records']),
      ...workers.slice(0, 4).map((id, i) => [id, 'join', 'New records', i ? {} : { variant: 'emphasis' }])]);
  const { nodes, edges } = layoutReportFromSvg(svg, 'dataflow');
  const fork = nodes.find(node => node.id === 'fork');
  const ports = edges.filter(edge => edge.from === fork.id).map(edge => edge.points[0]);
  assert.equal(ports.length, workers.length);
  assert.ok(fork.height >= 2 * 16 + 4 * 14, 'reserve both corner gutters and four port intervals');
  assert.ok(ports.every(([x, y]) => x === fork.x + fork.width && y >= fork.y + 16 && y <= fork.y + fork.height - 16));
  assert.ok(gaps(ports.map(([, y]) => y)).every(gap => gap >= 14));
  const arrivals = edges.filter(edge => edge.to === 'join').map(edge => edge.points.at(-1)[1]);
  assert.equal(arrivals.length, 4);
  assert.ok(gaps(arrivals).every(gap => gap >= 14));
});

test('a five-way split retains its baseline height when growing would cross a peer feeding a shared worker', () => {
  const dataflow = {
    meta: { title: 'Five-way split with shared worker' },
    stages: [{ label: 'Input' }, { label: 'Dispatch' }, { label: 'Workers' }],
    nodes: [
      { id: 'peer', stage: 1, row: 0, label: 'Peer', type: 'service' },
      { id: 'fork', stage: 1, row: 1, label: 'Fork', type: 'service' },
      { id: 'w0', stage: 2, row: 0, label: 'Worker 0', type: 'service' },
      { id: 'w1', stage: 2, row: 1, label: 'Worker 1', type: 'service' },
      { id: 'w2', stage: 2, row: 2, label: 'Worker 2', type: 'service' },
      { id: 'w3', stage: 2, row: 3, label: 'Worker 3', type: 'service' },
      { id: 'w4', stage: 2, row: 4, label: 'Worker 4', type: 'service' },
    ],
    flows: [
      { from: 'fork', to: 'w0', label: 'Raw records' },
      { from: 'fork', to: 'w1', label: 'Raw records' },
      { from: 'fork', to: 'w2', label: 'Run log' },
      { from: 'fork', to: 'w3', label: 'Read data' },
      { from: 'fork', to: 'w4', label: 'Process request' },
      { from: 'fork', to: 'peer', label: 'Process request' },
      { from: 'peer', to: 'w2', label: 'Run log' },
    ],
  };
  for (const verify of [false, true]) {
    const svg = compileDataflow({
      dataflow,
      qualityProfile: 'showcase',
      ...(verify ? { verifyRenderedSvg: candidate => checkRenderOutputHtml(candidate).ok } : {}),
    });
    const checked = checkRenderOutputHtml(svg);
    assert.equal(checked.ok, true, `verify=${verify}`);
    assert.equal(checked.composition.metrics.properCrossings, 0, `verify=${verify}`);
    const fork = layoutReportFromSvg(svg, 'dataflow').nodes.find(node => node.id === 'fork');
    assert.equal(fork.height, 58, `verify=${verify}`);
  }
});

test('a five-way split retries wide spacing when compact ports crowd captions beside a pinned downstream inlet', () => {
  const workers = ['w0', 'w1', 'w2', 'w3', 'w4'];
  const dataflow = {
    meta: { title: 'Five-way split pinned inlet' },
    stages: [{ label: 'Input' }, { label: 'Workers' }, { label: 'Output' }],
    nodes: [
      { id: 'fork', stage: 0, row: 3, label: 'Fork', type: 'service' },
      ...workers.map((id, row) => ({ id, stage: 1, row, label: `Worker ${row}`, type: 'service' })),
      { id: 'join', stage: 2, row: 2, label: 'Join', type: 'service' },
    ],
    flows: [
      ...workers.map(id => ({ from: 'fork', to: id, label: 'Submit daily change requests' })),
      ...workers.map((id, row) => ({
        from: id, to: 'join', label: 'Submit daily change requests', ...(row === 2 ? { toSide: 'left' } : {}),
      })),
    ],
  };
  const svg = compileDataflow({
    dataflow,
    qualityProfile: 'showcase',
    verifyRenderedSvg: candidate => checkRenderOutputHtml(candidate).ok,
  });
  const checked = checkRenderOutputHtml(svg);
  assert.equal(checked.ok, true);
  assert.equal(checked.composition.metrics.properCrossings, 0);
  const fork = layoutReportFromSvg(svg, 'dataflow').nodes.find(node => node.id === 'fork');
  assert.ok(fork.height >= 2 * 16 + 4 * 14);
});

test('showcase uses spare space for readable titles, context and captions without widening the route', () => {
  const diagram = structuredClone(fixture);
  delete diagram.meta.viewBox;
  diagram.nodes[0].sublabel = '本地调用';
  diagram.flows[0].label = '请求参数';
  delete diagram.flows[0].classification;
  const render = qualityProfile => compileDataflow({ dataflow: diagram, qualityProfile });
  const standard = render('standard'), showcase = render('showcase');
  const font = (svg, text) => Number(svg.match(new RegExp(`<text [^>]*font-size="([^"]+)"[^>]*>${text}</text>`))[1]);
  assert.deepEqual(flow(showcase), flow(standard));
  for (const text of ['Adapter', '本地调用', '请求参数']) {
    assert.ok(font(showcase, text) > font(standard, text), text);
  }
  assert.ok(4 * font(showcase, '请求参数') + 6 <= flow(showcase).mask.width);
});

test('a busy store can put vertical read and write captions outside the pair', () => {
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Updates', output: 'updates.html' },
    stages: ['Access', 'Storage', 'Outputs'].map(label => ({ label })),
    nodes: [['check', 0, 2], ['save', 1, 4], ['records', 1, 3], ['report', 2, 4],
      ['list', 2, 1], ['view', 2, 2], ['copy', 2, 3]]
      .map(([id, stage, row]) => ({ id, label: id, type: 'backend', stage, row })),
    flows: [['save', 'records', '提交更新'], ['records', 'save', '读取版本'], ['check', 'report', 'Keys'],
      ['records', 'report', 'Emit report'], ['records', 'list', 'Rows'], ['records', 'view', 'Rows'], ['records', 'copy', 'Rows']]
      .map(([from, to, label], i) => ({ id: 'f' + i, from, to, label })),
  };
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const [left, right] = [flow(svg, 'f0'), flow(svg, 'f1')].sort((a, b) => a.points[0][0] - b.points[0][0]);
  for (const { points } of [left, right]) {
    assert.equal(points.length, 2);
    assert.equal(points[0][0], points[1][0]);
  }
  assert.ok(left.mask.x + left.mask.width < left.points[0][0]);
  assert.ok(right.mask.x > right.points[0][0]);
});

test('facing fans keep each caption by its own shaft and leave daylight between unrelated corners', () => {
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Payments', output: 'payments.html' },
    stages: ['Input', 'Processing', 'Output'].map(label => ({ label })),
    nodes: [['up', 0, 0], ['task', 0, 1], ['down', 0, 2], ['top', 1, 0], ['hub', 1, 1], ['lower', 1, 2], ['app', 2, 1]]
      .map(([id, stage, row]) => ({ id, stage, row, type: 'backend', label: id })),
    flows: [['hub', 'up', 'Charge'], ['task', 'hub', 'All events'], ['hub', 'down', 'Review'],
      ['top', 'app', 'Entries'], ['hub', 'app', 'Amount paid'], ['lower', 'app', 'Flag']]
      .map(([from, to, label], index) => ({ id: 'f' + index, from, to, label })),
  };
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const paths = dataflow.flows.map(({ id }) => flow(svg, id));
  for (const index of [1, 4]) {
    const { points, mask } = paths[index];
    assert.equal(points.length, 2);
    const distance = path => Math.min(...path.points.slice(1).map((end, i) =>
      segmentRectClearanceWithin({ start: path.points[i], end }, mask, Infinity)));
    const own = distance(paths[index]);
    assert.ok(own <= mask.height / 2);
    assert.ok(paths.every((path, i) => i === index || distance(path) > own));
  }
  for (const [left, right] of [[0, 3], [2, 5]]) {
    const rightEdge = Math.max(...paths[left].points.map(([x]) => x));
    const leftEdge = Math.min(...paths[right].points.map(([x]) => x));
    assert.ok(leftEdge - rightEdge >= 12, 'the branches must not look joined at the middle stage');
  }
});
test('a third branch leaves read and write captions outside the two straight tracks', () => {
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Draft review', output: 'review.html' },
    stages: ['Processing', 'Records', 'Review'].map(label => ({ label })),
    nodes: [['client', 0, 3], ['store', 1, 3], ['next', 0, 2], ['source', 1, 4], ['extra', 0, 4], ['sink', 1, 2]]
      .map(([id, stage, row]) => ({ id, stage, row, type: 'backend', label: id })),
    flows: [
      { id: 'read', from: 'store', to: 'client', label: '已有记录' },
      { id: 'write', from: 'client', to: 'store', label: '写入最新结果', variant: 'emphasis' },
      { id: 'more', from: 'store', to: 'next', label: '选择项目' },
      { id: 'input', from: 'source', to: 'client', label: '有效输入' },
      { id: 'join', from: 'extra', to: 'client', label: 'Join' },
      { id: 'also', from: 'extra', to: 'source', label: '输出' },
      { id: 'record', from: 'next', to: 'sink', label: '审核记录' },
    ],
  };
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const pair = ['read', 'write'].map(id => flow(svg, id)).sort((a, b) => a.points[0][1] - b.points[0][1]);
  const [upper, lower] = pair;
  for (const { points, mask } of pair) {
    assert.equal(points.length, 2);
    assert.equal(points[0][1], points[1][1]);
    assert.ok(clearRoute(mask, flow(svg, 'input').points));
  }
  assert.ok(upper.points[0][1] < lower.points[0][1]);
  assert.ok(upper.mask.y + upper.mask.height < upper.points[0][1]);
  assert.ok(lower.mask.y > lower.points[0][1]);
});

for (const quality of ['standard', 'showcase']) {
  for (const authoredCanvas of [true, false]) {
    test(`${quality} ${authoredCanvas ? 'authored' : 'automatic'} canvas keeps the entire two-line label above its short connector`, async t => {
      const diagram = structuredClone(fixture);
      diagram.meta.quality_profile = quality;
      if (!authoredCanvas) delete diagram.meta.viewBox;
      const html = await render(t, diagram);
      const { points, mask } = flow(html);
      if (quality === 'showcase' && !authoredCanvas) {
        assert.equal(points.length, 2);
        assert.deepEqual(points[0], [156, 157]);
        assert.equal(points[1][1], points[0][1]);
        assert.ok(mask.x - points[0][0] >= 16);
        assert.ok(points[1][0] - mask.x - mask.width >= 21);
      } else {
        assert.deepEqual(points, [[156, 157], [259, 157]]);
      }
      assert.equal(mask.height, 27);
      assert.ok(clearRoute(mask, points), JSON.stringify({ mask, points }));
      assert.match(html, /font-size="8"[^>]*>argv \/ JSON-RPC<\/text>/);
      assert.match(html, /font-size="7"[^>]*>Native flags<\/text>/);
      if (authoredCanvas) assert.match(html, /viewBox="0 0 600 360"/);
    });
  }
}
for (const pin of [{ labelAt: [207.5, 147] }, { labelDx: 0 }, { labelDy: 0 }, { labelSegment: 0 }]) {
  test(`explicit ${Object.keys(pin)[0]} retains the authored label geometry, including zero`, async t => {
    const diagram = structuredClone(fixture);
    Object.assign(diagram.flows[0], pin);
    const { points, mask } = flow(await render(t, diagram));
    assert.deepEqual(points, [[156, 157], [259, 157]]);
    assert.deepEqual(mask, { x: 164.75, y: 136, width: 85.5, height: 27 });
  });
}
test('single-line labels retain their existing geometry', async t => {
  const diagram = structuredClone(fixture);
  delete diagram.flows[0].classification;
  const html = await render(t, diagram);
  assert.deepEqual(flow(html).mask, { x: 164.75, y: 136, width: 85.5, height: 16 });
  assert.doesNotMatch(html, /<g [^>]*--archify-read-clip/);
});
test('a neighboring pinned label does not push the two-line label back over its connector', async t => {
  const diagram = structuredClone(fixture);
  diagram.flows.push({ id: 'neighbor', from: 'adapter', to: 'provider', label: 'neighbor', labelAt: [207.5, 123] });
  const html = await render(t, diagram);
  const launch = flow(html);
  const neighbor = flow(html, 'neighbor');
  assert.ok(!rectsOverlap(launch.mask, neighbor.mask), JSON.stringify({ launch, neighbor }));
  assert.ok(clearRoute(launch.mask, launch.points), JSON.stringify(launch));
});
test('two-line labels respect stage titles and nodes with authored routes', async t => {
  const diagram = structuredClone(fixture);
  diagram.flows[0].via = [[156, 90], [259, 90]];
  const html = await render(t, diagram);
  const { points, mask } = flow(html);
  assert.deepEqual(points, [[156, 157], [156, 90], [259, 90], [259, 157]]);
  assert.ok(clearRoute(mask, points), JSON.stringify({ mask, points }));
  for (const x of [16, 231]) assert.ok(!rectsOverlap(mask, { x, y: 46, width: 168, height: 36 }), JSON.stringify(mask));
  for (const x of [44, 259]) assert.ok(!rectsOverlap(mask, { x, y: 128, width: 112, height: 58 }), JSON.stringify(mask));
});
test('a neighboring route cannot push the two-line label back over either connector', async t => {
  const diagram = structuredClone(fixture);
  diagram.flows.push({ id: 'neighbor', from: 'adapter', to: 'provider', label: 'neighbor',
    labelAt: [400, 100], via: [[156, 136], [259, 136]] });
  const html = await render(t, diagram);
  const launch = flow(html);
  const neighbor = flow(html, 'neighbor');
  assert.ok(clearRoute(launch.mask, launch.points), JSON.stringify(launch));
  assert.ok(clearRoute(launch.mask, neighbor.points), JSON.stringify({ launch, neighbor }));
});
function crowdedCaption({ crossing = false, label = crossing ? '原文与时长' : '收藏 ID 与分组', pin, crossPin } = {}) {
  const nodes = [['access', 0, 0], ['saved', 0, 1], ['archive', crossing ? 1 : 0, 2], ['library', 1, 1]];
  const incoming = { fromSide: 'right', toSide: 'left', to: 'library' };
  const flows = crossing
    ? [{ id: 'copy', from: 'access', to: 'archive', label: '归档', ...crossPin }]
    : [{ id: 'read', from: 'access', label: '记录与访问权', ...incoming },
      { id: 'details', from: 'archive', label: '数据与作者', ...incoming }];
  flows.push({ id: 'saved-items', from: 'saved', to: 'library', label, ...pin });
  const dataflow = {
    ...fixture, meta: { title: 'Library', output: 'library.html' },
    nodes: nodes.map(([id, stage, row]) => ({ id, stage, row, label: id, type: 'backend' })), flows,
  };
  return compileDataflow({ dataflow, qualityProfile: 'showcase' });
}

test('the middle inlet keeps its caption on the shaft between the port and arrow', () => {
  const svg = crowdedCaption();
  const { points, mask } = flow(svg, 'saved-items');
  assert.equal(points.length, 2);
  const [[left, y], [right]] = points;
  assert.ok(mask.y < y && y < mask.y + mask.height);
  assert.ok(mask.x >= left + 8 && mask.x + mask.width <= right - 16);
  for (const id of ['read', 'details']) assert.ok(clearRoute(mask, flow(svg, id).points));
  const pinned = flow(crowdedCaption({ pin: { labelAt: [150, 233] } }), 'saved-items');
  assert.deepEqual([pinned.mask.x + pinned.mask.width / 2, pinned.mask.y + 11], [150, 233]);
});

test('a caption beside a crossing keeps the complete words close to the horizontal line', () => {
  const svg = crowdedCaption({ crossing: true });
  const { points, mask } = flow(svg, 'saved-items');
  const cross = flow(svg, 'copy').points;
  assert.equal(points.length, 2);
  assert.ok(cross.some(([x, y], i) => x === cross[i + 1]?.[0] && x > points[0][0] && x < points[1][0]
    && y < points[0][1] && cross[i + 1][1] > points[0][1]));
  assert.ok(clearRoute(mask, cross));
  const distance = segmentRectClearanceWithin({ start: points[0], end: points[1] }, mask, Infinity);
  assert.ok(distance >= 4 && distance <= 8);
  assert.match(svg, />原文与时长<\/text>/);
});

test('a wide caption can shift the crossing along its legs while keeping both endpoints', () => {
  const crossing = { crossing: true, label: 'Recent changes' };
  const svg = crowdedCaption(crossing);
  const { points, mask } = flow(svg, 'saved-items');
  const legs = flow(svg, 'copy').points;
  const pinned = flow(crowdedCaption({ ...crossing, crossPin: { fromSide: 'right' } }), 'copy').points;
  assert.equal(legs.length, 4);
  assert.deepEqual([legs[0], legs.at(-1)], [pinned[0], pinned.at(-1)]);
  const mid = (points[0][0] + points[1][0]) / 2;
  assert.equal(pinned[1][0], mid);
  assert.notEqual(legs[1][0], mid);
  assert.ok(legs[1][0] > points[0][0] && legs[1][0] < points[1][0]);
  assert.ok(clearRoute(mask, legs));
  assert.ok(segmentRectClearanceWithin({ start: points[0], end: points[1] }, mask, Infinity) <= 8);
});

test('a middle return caption can wrap beside the horizontal end without masking a bend', () => {
  const dataflow = {
    ...fixture, meta: { title: 'Accounts', output: 'accounts.html' },
    nodes: [['source', 0, 0], ['user', 0, 1], ['batch', 0, 2], ['report', 0, 4], ['auth', 1, 0], ['rows', 1, 3]]
      .map(([id, stage, row]) => ({ id, label: id, type: 'backend', stage, row })),
    flows: [['source', 'auth', '版本'], ['user', 'auth', 'Update'], ['auth', 'user', '账户额度与交易授权凭据'],
      ['batch', 'auth', 'records'], ['report', 'rows', 'route'], ['rows', 'report', 'Update']]
      .map(([from, to, label], i) => ({ id: 'f' + i, from, to, label })),
  };
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const { points, mask } = flow(svg, 'f2');
  assertTwoLines(captionGroup(svg, 'f2'), dataflow.flows[2].label);
  assert.ok(points[1][0] - flow(svg, 'f1').points[1][0] >= 8, 'the return turns outside the inlet');
  for (const { id } of dataflow.flows) {
    const path = flow(svg, id);
    assert.ok(clearRoute(mask, path.points));
    assert.ok(clearRoute(path.mask, path.points), id);
  }
  assert.ok(segmentRectClearanceWithin({ start: points.at(-2), end: points.at(-1) }, mask, Infinity) <= 6);
});

test('automatic Dataflow labels swap sides only when the parallel route is closer', () => {
  function place(otherX) {
    const diagram = structuredClone(fixture);
    delete diagram.meta.viewBox;
    diagram.meta.quality_profile = 'showcase';
    diagram.nodes = [0, 1, 0, 1].map((row, i) => ({
      id: 'n' + i, type: 'backend', label: 'Node ' + i, stage: i < 2 ? 1 : 0, row,
    }));
    diagram.flows = [
      { id: 'main', from: 'n0', to: 'n1', label: 'Main', classification: 'Info' },
      { id: 'other', from: 'n2', to: 'n3', label: 'Side', labelAt: [180, 186],
        fromSide: 'bottom', toSide: 'top', via: [[100, 196], [otherX, 196], [otherX, 230], [100, 230]] },
    ];
    return flow(compileDataflow({ dataflow: diagram }), 'main');
  }
  // The default left plate has a 6px gap to its own vertical segment.
  const { points, mask: left } = place(268);
  const ownerX = points[0][0];
  assert.ok(left.x + left.width < ownerX);
  assert.ok(left.x - 268 > ownerX - left.x - left.width);
  assert.deepEqual(place(269).mask, left, 'a tie keeps the first clear candidate');
  const { mask: right } = place(270);
  assert.ok(left.x - 270 < ownerX - left.x - left.width);
  assert.deepEqual(right, { ...left, x: 2 * ownerX - left.x - left.width });
});

test('opening a crowded fan keeps the write caption closer to its own arrow than the long reader', () => {
  const groups = [['web', 'client', 'cli'], ['issue', 'check'], ['token', 'save', 'store'],
    ['list', 'export', 'tools'], ['download']];
  const edges = [['web', 'issue'], ['client', 'issue'], ['issue', 'client'], ['issue', 'token'],
    ['client', 'check'], ['cli', 'check'], ['check', 'save'], ['save', 'store', '额度与凭据'], ['store', 'save'],
    ['check', 'list'], ['store', 'list'], ['check', 'export'], ['store', 'export'], ['save', 'export'],
    ['export', 'download'], ['check', 'tools'], ['store', 'tools']];
  const dataflow = {
    meta: { title: 'Access checks', output: 'diagram.html' },
    stages: groups.map((_, i) => ({ label: 'Stage ' + i })),
    nodes: groups.flatMap((ids, stage) => ids.map(id => ({ id, label: id, type: 'backend', stage }))),
    flows: edges.map(([from, to, label = 'Data']) => ({ id: from + '-' + to, from, to, label })),
  };
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const { mask, points } = flow(svg, 'save-store');
  const gap = path => Math.min(...path.slice(1).map((end, i) =>
    segmentRectClearanceWithin({ start: path[i], end }, mask, Infinity)));
  assert.ok(gap(points) < gap(flow(svg, 'check-export').points));
});

test('a classified vertical label already beside its own connector retains its placement', async t => {
  const diagram = structuredClone(fixture);
  delete diagram.meta.viewBox;
  diagram.meta.quality_profile = 'showcase';
  diagram.nodes[1].stage = 0;
  diagram.nodes[1].row = 1;
  const result = flow(await render(t, diagram));
  assert.deepEqual(result.points, [[100, 186], [100, 242]]);
  assert.deepEqual(result.mask, { x: 8.5, y: 207, width: 85.5, height: 27 });
});

function twoLineDogleg(controls = {}) {
  const diagram = structuredClone(fixture);
  delete diagram.meta.viewBox;
  diagram.meta.quality_profile = 'showcase';
  Object.assign(diagram.flows[0], {
    fromSide: 'bottom', toSide: 'bottom', route: 'bottom-channel',
    classification: 'Record classification retained across stages', ...controls,
  });
  return diagram;
}

test('a two-line dogleg label clears the horizontal leg even when its first line covers a vertical leg', async t => {
  const html = await render(t, twoLineDogleg());
  const { points, mask } = flow(html);
  assert.deepEqual(points, [[100, 186], [100, 212], [315, 212], [315, 186]]);
  assert.match(html, />argv \/ JSON-RPC<\/text>/);
  assert.match(html, />Record classification retained across stages<\/text>/);
  assert.equal(mask.height, 27);
  const group = captionGroup(html);
  assert.equal(group.match(/<rect\b/g).length, 1);
  const side = Number(group.match(/--archify-read-clip:inset\(0px ([\d.]+)px 11px/)[1]);
  assert.equal(mask.width - 2 * side, 85.5, 'Read retains the width of the primary line alone');
  assert.ok(clearRoute(mask, points), JSON.stringify({ mask, points }));
});

test('two-line dogleg label repair preserves authored label pins', async t => {
  for (const controls of [
    { labelDx: 0 }, { labelDy: 0 }, { labelAt: [207.5, 202] },
    // Give the first segment enough room for this wide label at index zero.
    { labelSegment: 0, labelDx: 14, labelDy: 12 },
  ]) {
    const diagram = twoLineDogleg(controls);
    const { points, mask } = flow(await render(t, diagram));
    assert.deepEqual(points, [[100, 186], [100, 212], [315, 212], [315, 186]]);
    assert.deepEqual([mask.x + mask.width / 2, mask.y + 11], labelPoint(diagram.flows[0], points));
    assert.ok(!clearRoute(mask, points), JSON.stringify({ controls, mask, points }));
  }
});

test('an authored two-line interruption on a long connector remains valid and unchanged', async t => {
  const diagram = structuredClone(fixture);
  diagram.meta.viewBox = [1080, 360];
  diagram.stages.push({ label: 'Middle' }, { label: 'End' });
  diagram.nodes[1].stage = 3;
  diagram.flows[0].labelAt = [422.5, 157];
  const result = flow(await render(t, diagram));
  assert.deepEqual(result.points, [[156, 157], [689, 157]]);
  assert.deepEqual(result.mask, { x: 379.75, y: 146, width: 85.5, height: 27 });
  assert.ok(!clearRoute(result.mask, result.points), 'the intentionally interrupted own line must remain accepted');
});
test('an exhausted label search preserves the previous accepted placement instead of adding a collision', async t => {
  const diagram = structuredClone(fixture);
  const anchors = [[100, 100], [100, 220], [207.5, 123], [207.5, 200], [315, 100], [315, 220]];
  diagram.flows.push(...anchors.map((labelAt, index) => ({
    id: `block${index}`, from: 'adapter', to: 'provider', label: 'neighbor label',
    labelAt, via: [[156, 310], [259, 310]],
  })));
  const html = await render(t, diagram);
  const launch = flow(html);
  assert.deepEqual(launch.points, [[156, 157], [259, 157]]);
  assert.deepEqual(launch.mask, { x: 164.75, y: 136, width: 85.5, height: 27 });
  for (const index of anchors.keys()) assert.ok(!rectsOverlap(launch.mask, flow(html, `block${index}`).mask, -2));
});

test('unpinned reciprocal two-line labels remain readable beside their own routes', async t => {
  const diagram = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-bidirectional-labels.json', import.meta.url)));
  const html = await render(t, diagram);
  const svg = html.match(/<svg\b[^]*?<\/svg>/)[0];
  const rendered = diagram.flows.map(relation => ({ id: relation.id, ...flow(html, relation.id) }));
  for (const [index, relation] of diagram.flows.entries()) {
    const { points, mask } = rendered[index];
    assert.ok(svg.includes(`>${relation.label}</text>`), relation.label);
    assert.ok(svg.includes(`>${relation.classification}</text>`), relation.classification);
    assert.equal(mask.height, 27);
    assert.ok(points.slice(1).some((end, segmentIndex) =>
      segmentRectClearanceWithin({ start: points[segmentIndex], end }, mask, 36) <= 36),
    JSON.stringify(rendered[index]));
    for (const other of rendered) {
      if (other.id === relation.id) continue;
      assert.ok(clearRoute(mask, other.points), JSON.stringify({ label: rendered[index], other }));
      assert.ok(!rectsOverlap(mask, other.mask), JSON.stringify({ label: rendered[index], other }));
    }
  }
});
