import assert from 'node:assert/strict';
import test from 'node:test';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { architectureRouteAdvisories } from '../archify/renderers/architecture/architecture-validation.mjs';
import { gridLayout, resolveComponentPos, validateGridPlacement } from '../archify/renderers/architecture/grid.mjs';
import { frameBorderSegments, labelPoint, polylineSegments, rectsOverlap, segmentRectClearance } from '../archify/renderers/shared/geometry.mjs';
import { checkNativeOutputHtml } from '../archify/renderers/shared/native-output-check.mjs';

function card(id, row, col, type = 'backend') {
  return { id, type, row, col, label: id, sublabel: '处理请求与返回结果' };
}

function diagram(components, connections = [], boundaries = []) {
  return {
    meta: { title: 'Service grid', locale: 'zh-CN', quality_profile: 'showcase' },
    layout: { mode: 'grid' }, components, connections, boundaries,
  };
}

function region(label, ...wraps) {
  return { kind: 'region', label, wraps };
}

test('grid tracks fit their cards and reserve only the gutters crossed by captions and frames', () => {
  const spec = diagram([
    { id: 'x', type: 'frontend', label: 'X', row: 0, col: 0 },
    card('gateway', 0, 1), card('store', 0, 2, 'database'),
    { ...card('service', 1, 1), sublabel: 'Read messages and receipts', tag: 'v2' },
    card('cache', 1, 2, 'database'),
  ], [{ from: 'gateway', to: 'store', label: '保存请求并返回版本' }]);
  const layout = () => compileArchitecture(spec).buildLayoutReport({ format: 'v2' });
  const bare = layout();
  const [tiny, gateway, store, service] = bare.nodes;
  assert.equal(tiny.width, 120);
  assert.equal(tiny.height, gateway.height);
  assert.ok(service.width > store.width && store.width >= 170);
  assert.ok(service.height > gateway.height);
  assert.equal(service.width, gateway.width);
  const shortGap = gateway.x - tiny.x - tiny.width;
  const longGap = store.x - gateway.x - gateway.width;
  assert.ok(shortGap >= 90 && longGap > shortGap);
  assert.ok(longGap >= bare.edges[0].label_rect.width + 28);
  spec.boundaries = [region('Persistence', 'store', 'cache')];
  const framed = layout();
  const [first, second, third] = framed.nodes;
  assert.equal(second.x - first.x - first.width, shortGap);
  assert.ok(third.x - second.x - second.width >= longGap + 28);
});

test('one pinned card preserves legacy grid positions and leaves its neighbor clear', () => {
  const spec = diagram([
    { id: 'a', type: 'backend', label: 'A', row: 0, col: 0 },
    { id: 'b', type: 'backend', label: 'B', row: 0, col: 1 },
    { id: 'pin', type: 'backend', label: 'Pinned', pos: [350, 80] }]);
  const grid = gridLayout(spec);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  const { components } = plan.buildLayoutReport();
  assert.deepEqual(components.map(c => [c.x, c.y]), [[40, 80], [200, 80], [350, 80]]);
  assert.deepEqual(spec.components.map(c => resolveComponentPos(c, grid)), components.map(c => [c.x, c.y]));
});

test('authored pitch and explicit geometry survive full and partial grid overrides', () => {
  const spec = diagram([
    card('a', 0, 0), { ...card('b', 1, 1), size: [158, 70] },
    { ...card('pin', 0, 0), pos: [671, 220], size: [155, 54] },
  ]);
  Object.assign(spec.layout, { origin: [37, 51], cols: 2, cellW: 180, cellH: 80, gapX: 31, gapY: 41 });
  const fixed = compileArchitecture(spec).buildLayoutReport();
  assert.deepEqual(fixed.layout, spec.layout);
  const [, b, pin] = fixed.components;
  assert.deepEqual([b.x, b.y, b.width, b.height], [248, 172, 158, 70]);
  assert.deepEqual([pin.x, pin.y, pin.width, pin.height], [671, 220, 155, 54]);
  delete spec.layout.cellH;
  delete spec.layout.gapY;
  const [, mixed, pinned] = compileArchitecture(spec).buildLayoutReport().components;
  assert.deepEqual([mixed.x, mixed.y, pinned.x, pinned.y], [248, 155, 671, 220]);
  spec.components.pop();
  const { nodes: [a, lower], layout_meta } = compileArchitecture(spec).buildLayoutReport({ format: 'v2' });
  assert.deepEqual([a.x, a.y, lower.x], [37, 51, 248]);
  assert.deepEqual(resolveComponentPos(spec.components[1], gridLayout(spec)), [lower.x, lower.y]);
  assert.ok(lower.y - a.y - a.height >= 64);
  assert.equal(layout_meta.grid.gapX, 31);
  assert.equal(layout_meta.grid.cellW, 180);
});

test('automatic canvases keep wide frame titles on screen without moving authored cards', () => {
  for (const fixed of [false, true]) {
    const first = fixed ? { id: 'a', type: 'backend', label: 'A', pos: [20, 22] } : card('a', 0, 0);
    const spec = diagram([first], [], [region('Repository and authorization service boundaries for internal and external clients', 'a')]);
    if (fixed) delete spec.layout;
    else spec.layout.origin = [16, 30];
    const plan = compileArchitecture(spec);
    plan.validateArchitecture();
    const { nodes: [node], groups: [frame] } = plan.buildLayoutReport({ format: 'v2' });
    assert.deepEqual([node.x, node.y], fixed ? first.pos : spec.layout.origin);
    assert.ok(frame.x >= 0 && frame.y >= 0);
    assert.ok(frame.title_rect.x >= frame.x && frame.title_rect.y >= frame.y);
    assert.ok(!rectsOverlap(node, frame.title_rect));
  }
});

test('a second frame title stays clear when stacking above a pinned card would leave the canvas', () => {
  const spec = diagram([
    { id: 'a', type: 'backend', label: 'A', pos: [40, 30] },
    { id: 'b', type: 'backend', label: 'B', pos: [260, 30] },
  ], [], [region('Application', 'a', 'b'), region('Server', 'a')]);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  const { groups } = plan.buildLayoutReport({ format: 'v2' });
  assert.ok(groups.every(g => g.y >= 0 && g.title_rect.y >= g.y));
  assert.ok(!rectsOverlap(groups[0].title_rect, groups[1].title_rect));
});

test('wrapped replies reserve two straight lanes even between short single-letter cards', () => {
  const cards = ['a', 'b', 'c'].map((id, row) => ({ id, row, col: 0, label: id, type: 'backend' }));
  const spec = diagram(cards, [], [region('Services', 'a', 'b', 'c')]);
  const [tiny] = compileArchitecture(spec).buildLayoutReport().components;
  assert.deepEqual([tiny.width, tiny.height], [120, 60]);
  spec.connections = [
    { from: 'a', to: 'b', label: 'Update application status' },
    { from: 'b', to: 'a', label: 'Confirm application status' },
    { from: 'b', to: 'c', label: 'Read' },
  ];
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  const { nodes: [a, b, c], edges } = plan.buildLayoutReport({ format: 'v2' });
  assert.ok(a.width > tiny.width);
  assert.ok(b.y - a.y - a.height > c.y - b.y - b.height);
  assert.ok(edges.every(e => e.points.length === 2));
  assert.ok(!rectsOverlap(edges[0].label_rect, edges[1].label_rect, 4));
});

test('grid labels clear the drawn chevron while preserving pinned labels and clear inline captions', () => {
  function render(edge) {
    const spec = diagram([card('cache', 0, 0, 'database'), card('worker', 0, 1)], [
      { from: 'worker', to: 'cache', label: '仅写入最新状态', ...edge },
    ]);
    const plan = compileArchitecture(spec);
    plan.validateArchitecture();
    return { plan, ...plan.buildLayoutReport({ format: 'v2' }).edges[0] };
  }

  const straight = render({ route: 'straight' });
  const { ok, composition } = checkNativeOutputHtml(straight.plan.renderSvg());
  assert.ok(ok && straight.label_rect);
  assert.ok(!composition.issues.some(issue => issue.code === 'composition/label-arrowhead-mask'));
  const pinned = render({ route: 'straight', labelDy: 0 });
  assert.deepEqual(straight.points, pinned.points);
  assert.deepEqual(pinned.label_rect.anchor, labelPoint({ labelDy: 0 }, pinned.points));

  // The wider legacy triangle would displace this centered caption.
  const { points, label_rect: pill } = render({ variant: 'emphasis' });
  assert.ok(pill.y < points[0][1] && points[0][1] < pill.y + pill.height);
});

test('different authored sizes keep facing ports aligned in measured tracks', () => {
  const spec = diagram([
    { ...card('gateway', 0, 0), size: [200, 60] },
    { ...card('log', 0, 1), size: [180, 80] },
    { ...card('db', 1, 0), size: [170, 70] },
  ], [{ from: 'gateway', to: 'log', label: 'Write' }, { from: 'gateway', to: 'db', label: 'Read' }]);
  const { nodes, edges } = compileArchitecture(spec).buildLayoutReport({ format: 'v2' });
  assert.deepEqual(nodes.map(c => [c.width, c.height]), spec.components.map(c => c.size));
  assert.ok(edges.every(edge => edge.points.length === 2));
});

function serviceGrid() {
  const pair = (from, to, label, reply) => [{ from, to, label }, { from: to, to: from, label: reply }];
  return diagram([
    card('reader', 0, 0, 'frontend'), card('admin', 0, 1, 'frontend'), card('editor', 0, 2, 'frontend'),
    card('stream', 1, 0), card('api', 1, 1), card('docs', 1, 2), card('files', 1, 3, 'database'),
    card('runtime', 2, 0), card('auth', 2, 1, 'security'), card('jobs', 2, 2), card('db', 2, 3, 'database'),
    card('runner', 3, 0, 'external'), card('queue', 3, 1, 'messagebus'),
  ], [
    ...pair('reader', 'stream', '订阅事件', '推送内容'), ...pair('admin', 'api', 'HTTP 请求', '返回主页'),
    ...pair('editor', 'docs', 'GET / PUT', '通知更新'), ...pair('stream', 'runtime', '请求', '输出'),
    ...pair('docs', 'files', '写入与替换', '文件通知'), ...pair('runtime', 'runner', '运行', '退出'),
    ...pair('auth', 'queue', '发送回执', '处理结果'),
    { from: 'auth', to: 'jobs', label: '验证后提交' }, { from: 'jobs', to: 'db', label: '记录与提交' },
    { from: 'runner', to: 'queue', label: '发送' },
    { from: 'api', to: 'runtime', label: '启动' }, { from: 'jobs', to: 'runtime', label: '分派与执行' },
  ], [
    region('Application', 'stream', 'api', 'docs', 'runtime', 'auth', 'jobs'),
    region('Storage', 'files', 'db'), region('Worker services', 'runner', 'queue'),
  ]);
}

test('a multi-region landscape grid keeps neighbor links straight and pills clear of frames and titles', () => {
  const spec = serviceGrid();
  const original = structuredClone(spec);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  const { viewBox: [width, height], nodes, groups, edges } = plan.buildLayoutReport({ format: 'v2' });
  assert.ok(width >= 1150 && width <= 1380 && height >= 540 && height <= 720, [width, height].join(' × '));
  assert.ok(width / height >= 1.65 && width / height <= 2.35);
  const byId = new Map(nodes.map(c => [c.id, c]));
  const report = plan.buildLayoutReport();
  const grid = gridLayout(spec);
  for (const [i, c] of nodes.entries()) {
    assert.deepEqual(resolveComponentPos(c, report.layout), [c.x, c.y]);
    assert.deepEqual(resolveComponentPos(spec.components[i], grid), [c.x, c.y]);
  }
  const gaps = ['reader', 'stream', 'runtime', 'runner'].map(id => byId.get(id));
  const [top, middle, bottom] = gaps.slice(1).map((c, i) => c.y - gaps[i].y - gaps[i].height);
  assert.ok(middle >= 64 && Math.min(top, bottom) >= middle + 24);
  const borders = groups.flatMap(frameBorderSegments);
  for (const { from, to, points, label_rect: pill } of edges) {
    const a = byId.get(from), b = byId.get(to);
    if (Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1) {
      assert.equal(points.length, 2, `${from} → ${to}`);
      const axis = a.row === b.row ? 1 : 0;
      assert.equal(points[0][axis], points[1][axis]);
      assert.equal(points[0][axis], axis ? pill.y + pill.height / 2 : pill.x + pill.width / 2);
    }
    assert.ok(borders.every(border => segmentRectClearance(border, pill) >= 6), `${from} → ${to}`);
    assert.ok(edges.every(e => e.label_rect === pill || !rectsOverlap(pill, e.label_rect, 4)));
    for (const { title_rect: title, y } of groups) {
      assert.ok(title.y < y && title.y + title.height > y, `expected straddling pill around y=${y}, got ${title.y}..${title.y + title.height}`);
      assert.ok(polylineSegments(points).every(line => segmentRectClearance(line, title) >= 8));
    }
  }
  assert.deepEqual(architectureRouteAdvisories(plan.composition), []);
  assert.deepEqual(spec, original);
});

test('multi-region frames and their badges use majority domain colors without restyling security groups', () => {
  const spec = serviceGrid();
  spec.boundaries.push({ kind: 'security-group', label: 'Clients', wraps: ['reader', 'admin', 'editor'] });
  const svg = compileArchitecture(spec).renderSvg();
  const frames = svg.match(/<rect data-graph-role="structural-frame"[^>]*>/g);
  const titles = svg.match(/<g data-graph-role="structural-frame-label"[^>]*>/g);
  for (const [index, tone] of ['cloud', 'database', 'external'].entries()) {
    assert.match(frames[index], /class="c-region"/);
    for (const node of [frames[index], titles[index]]) {
      assert.match(node, /data-composition-frame-kind="region"/);
      assert.ok(node.includes(`data-frame-tone="${tone}"`));
    }
  }
  assert.match(frames[3], /class="c-security-group"/);
  assert.doesNotMatch(frames[3] + titles[3], /data-frame-tone/);
});

test('inferred column counts respect both the schema ceiling and smaller authored limits', () => {
  for (let col = 4; col < 12; col++) {
    const spec = diagram([card('db', 0, col)]);
    const grid = gridLayout(spec);
    const problems = [];
    validateGridPlacement(spec, grid, problems);
    assert.deepEqual(problems, []);
    assert.equal(grid.cols, col + 1);
    assert.equal(compileArchitecture(spec).buildLayoutReport().layout.cols, grid.cols);
  }
  for (const cols of [undefined, 12, 4]) {
    const limit = cols ?? 12;
    const spec = diagram([card('db', 0, limit)]);
    if (cols) spec.layout.cols = cols;
    const problems = [];
    validateGridPlacement(spec, gridLayout(spec), problems);
    assert.equal(problems.length, 1);
    assert.ok(problems[0].includes(`col ${limit} exceeds layout.cols ${limit} (valid: 0..${limit - 1})`));
    assert.throws(() => compileArchitecture(spec).validateArchitecture(), /exceeds layout.cols/);
  }
});

test('five columns leave room for readable two-line request and reply captions', () => {
  const spec = diagram([
    card('client', 0, 0), card('api', 0, 2), card('login', 0, 3),
    card('guard', 1, 1), card('vault', 1, 2), card('orm', 1, 3), card('db', 1, 4),
    card('ws', 2, 1), card('notify', 2, 2), card('push', 2, 3), card('relay', 2, 4),
  ], [
    { from: 'client', to: 'api', label: '登录、同步或更新密码库' },
    { from: 'api', to: 'login', label: 'POST /api/login' },
    { from: 'login', to: 'api', label: '签发 JWT 访问令牌' },
    { from: 'guard', to: 'orm', label: '核对设备与用户身份' },
    { from: 'guard', to: 'vault', label: '鉴权通过' },
    { from: 'vault', to: 'orm', label: '读取可见条目或保存' },
    { from: 'orm', to: 'db', label: 'SQL 读写' },
    { from: 'vault', to: 'notify', label: '保存成功后通知' },
    { from: 'notify', to: 'ws', label: '启用时逐用户发送' },
    { from: 'notify', to: 'push', label: '启用且仅一名用户' },
    { from: 'push', to: 'relay', label: '有设备才 POST' },
  ], [region('Request processing', 'api', 'login', 'guard', 'vault', 'orm'),
    region('Notifications', 'ws', 'notify', 'push')]);
  for (const c of spec.components) c.sublabel = '按受影响用户分发修订信息';
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  assert.deepEqual(architectureRouteAdvisories(plan.composition), []);
  const { viewBox: [width, height], groups, edges, layout_meta } = plan.buildLayoutReport({ format: 'v2' });
  assert.ok(width <= 1600 && width / height < 2.8, `${width} × ${height}`);
  const gaps = Object.values(layout_meta.grid.columns).slice(0, -1).map(c => c.gap);
  assert.ok(gaps.every(gap => gap <= 164) && gaps[1] <= 132 && gaps[2] <= 132, gaps.join(', '));
  const borders = groups.flatMap(frameBorderSegments);
  for (const [index, { label_rect: pill }] of edges.entries()) {
    const { parts } = plan.composition.labels[index];
    assert.equal(parts.join(''), spec.connections[index].label);
    assert.ok(parts.length <= 2);
    assert.ok(borders.every(border => segmentRectClearance(border, pill) >= 6));
    assert.ok(edges.every(e => e.label_rect === pill || !rectsOverlap(pill, e.label_rect, 4)));
  }
  for (const index of [1, 2]) {
    assert.equal(edges[index].points.length, 2);
    assert.equal(plan.composition.labels[index].parts.length, 2);
  }
  const [request, reply] = plan.composition.labels.slice(1, 3);
  for (const token of ['POST', '/api/login']) assert.ok(request.parts.some(line => line.includes(token)));
  assert.ok(reply.parts.some(line => line.includes('JWT')));
  const fonts = [...plan.renderSvg().matchAll(/data-detail="context"[^>]*>\s*<rect [^>]*>\s*<text [^>]*font-size="([\d.]+)"/g)];
  assert.equal(fonts.length, edges.length);
  assert.ok(fonts.every(([, font]) => Number(font) * 1346 / width >= 9.2));
});

test('a cross-column bypass clears the frame around the intervening card', () => {
  const spec = diagram([
    card('notify', 0, 0), card('events', 0, 1), card('db', 0, 2),
    card('hub', 1, 0), card('post', 1, 1),
  ], [
    { from: 'events', to: 'notify', label: '生成事件时' },
    { from: 'notify', to: 'db', label: '写事件' },
    { from: 'notify', to: 'hub', label: '匹配 Web 规则' },
    { from: 'events', to: 'post', label: '分析结束' },
    { from: 'post', to: 'hub', label: '首点或时间不早于上次' },
  ], [region('事件与通知', 'notify', 'events')]);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  assert.deepEqual(architectureRouteAdvisories(plan.composition), []);
});

test('legacy fixed viewBox, explicit via, and explicit labelAt preserve fixed-pitch grid positions', () => {
  const pair = (colA, colB) => [
    { id: 'a', type: 'backend', label: 'A', row: 0, col: colA },
    { id: 'b', type: 'backend', label: 'B', row: 0, col: colB },
  ];
  const fixedCanvas = {
    meta: { title: 'Fixed canvas grid', locale: 'en', viewBox: [360, 250] },
    layout: { mode: 'grid' },
    components: pair(0, 1),
    connections: [],
  };
  const withVia = {
    meta: { title: 'Explicit via grid', locale: 'en' },
    layout: { mode: 'grid' },
    components: pair(0, 1),
    connections: [{ from: 'a', to: 'b', fromSide: 'right', toSide: 'left', via: [[180, 110]] }],
  };
  const withLabelAt = {
    meta: { title: 'Explicit labelAt grid', locale: 'en' },
    layout: { mode: 'grid' },
    components: pair(1, 2),
    connections: [{ from: 'a', to: 'b', label: 'Call', labelAt: [340, 104] }],
  };
  for (const [spec, expected] of [
    [fixedCanvas, [[40, 80], [200, 80]]],
    [withVia, [[40, 80], [200, 80]]],
    [withLabelAt, [[200, 80], [360, 80]]],
  ]) {
    const grid = gridLayout(spec);
    assert.equal(grid.columns, undefined);
    const plan = compileArchitecture(spec);
    plan.validateArchitecture();
    const { components } = plan.buildLayoutReport();
    assert.deepEqual(components.map(c => [c.x, c.y]), expected);
    assert.deepEqual(spec.components.map(c => resolveComponentPos(c, grid)), expected);
  }
});

test('explicit gapX: 0 without cellW preserves legacy cell pitch buffer and avoids overlap', () => {
  for (const components of [
    [
      { id: 'a', type: 'backend', label: 'a', row: 0, col: 0 },
      { id: 'b', type: 'backend', label: 'b', row: 0, col: 1 },
    ],
    [card('a', 0, 0), card('b', 0, 1)],
  ]) {
    const spec = {
      meta: { title: 'Zero gapX grid', locale: 'en' },
      layout: { mode: 'grid', gapX: 0 },
      components,
      connections: [],
    };
    const grid = gridLayout(spec);
    const plan = compileArchitecture(spec);
    plan.validateArchitecture();
    const { nodes: [a, b], layout_meta } = plan.buildLayoutReport({ format: 'v2' });
    assert.equal(layout_meta.grid.gapX, 0);
    assert.equal(b.x - (a.x + a.width), 10);
    assert.deepEqual(components.map(c => resolveComponentPos(c, grid)), [[a.x, a.y], [b.x, b.y]]);
  }
});

test('large wraps arrays do not overflow the call stack during grid planning', () => {
  const spec = diagram(
    [card('a', 0, 0), card('b', 0, 1)],
    [],
    [{ kind: 'region', label: 'Large', wraps: Array(150000).fill('a') }],
  );
  const grid = gridLayout(spec);
  assert.ok(grid.columns[0].start >= 40);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
});

test('combining marks and variation selectors stay normalized and back-to-back boundaries sum rims', () => {
  const widthFor = label => compileArchitecture(diagram([
    { id: 'a', type: 'backend', label, row: 0, col: 0 },
  ])).buildLayoutReport({ format: 'v2' }).nodes[0].width;
  const nfc = widthFor('é'.repeat(8));
  const nfd = widthFor('e\u0301'.repeat(8));
  assert.equal(nfd, nfc);
  assert.ok(nfc <= 140, `expected narrow accented card width, got ${nfc}`);
  const cloud = widthFor('☁'.repeat(8));
  const cloudEmoji = widthFor('☁️'.repeat(8));
  assert.equal(cloudEmoji, cloud);
  assert.ok(cloudEmoji <= 140, `expected non-inflated variation-selector width, got ${cloudEmoji}`);

  const bare = compileArchitecture(diagram([card('a', 0, 0), card('b', 0, 1)]))
    .buildLayoutReport({ format: 'v2' });
  const baseGap = bare.nodes[1].x - (bare.nodes[0].x + bare.nodes[0].width);
  const framed = compileArchitecture(diagram(
    [card('a', 0, 0), card('b', 0, 1)],
    [],
    [
      { kind: 'region', label: 'Left', wraps: ['a'], pad: 30 },
      { kind: 'region', label: 'Right', wraps: ['b'], pad: 30 },
    ],
  ));
  framed.validateArchitecture();
  const report = framed.buildLayoutReport({ format: 'v2' });
  const framedGap = report.nodes[1].x - (report.nodes[0].x + report.nodes[0].width);
  assert.equal(framedGap, baseGap + 60);
  assert.ok(report.groups[1].x - (report.groups[0].x + report.groups[0].width) >= baseGap);
});

test('adaptive grid visual craft harmonizes rich tracks, renders 36px icon tiles, and styles dashed straddling regions', () => {
  const spec = diagram([
    { id: 'ui', type: 'frontend', icon: 'globe', label: 'Web UI', sublabel: 'React workbench', row: 0, col: 0 },
    { id: 'api', type: 'backend', icon: 'server', label: 'HTTP API', sublabel: 'Routes & static', row: 1, col: 0 },
    { id: 'ws', type: 'backend', icon: 'sync', label: 'WS Hub', sublabel: 'Terminal streams', row: 1, col: 1 },
    { id: 'db', type: 'database', icon: 'database', label: 'SQLite', sublabel: 'WAL ledger', row: 1, col: 2 },
  ], [
    { from: 'ui', to: 'api', label: 'HTTP', variant: 'emphasis' },
    { from: 'api', to: 'ws', label: 'Broadcast' },
    { from: 'ws', to: 'db', label: 'Persist', variant: 'emphasis' },
  ], [
    region('Frontend client', 'ui'),
    region('Core runtime', 'api', 'ws'),
    region('Local storage', 'db'),
  ]);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  const { nodes, groups } = plan.buildLayoutReport({ format: 'v2' });
  const widths = new Set(nodes.map(n => n.width));
  const heights = new Set(nodes.map(n => n.height));
  assert.equal(widths.size, 1, `expected uniform harmonized column width, got ${[...widths]}`);
  assert.equal(heights.size, 1, `expected uniform harmonized row height, got ${[...heights]}`);
  assert.ok(nodes[0].width >= 220 && nodes[0].width <= 252, `unexpected width ${nodes[0].width}`);
  assert.ok(nodes[0].height >= 68 && nodes[0].height <= 80, `unexpected height ${nodes[0].height}`);
  for (const frame of groups) {
    assert.ok(frame.title_rect.y < frame.y && frame.title_rect.y + frame.title_rect.height > frame.y,
      `expected straddling pill on ${frame.label}`);
  }
  const svg = plan.renderSvg();
  assert.match(svg, /data-grid-craft=""/);
  assert.match(svg, /stroke-dasharray: 5 4/);
  assert.match(svg, /data-frame-tone="frontend"/);
  assert.match(svg, /data-frame-tone="cloud"/);
  assert.match(svg, /data-frame-tone="database"/);
  assert.match(svg, /scale\(1\.5\)/);
  assert.match(svg, /rx="10" class="c-frontend"/);
  assert.doesNotMatch(svg, /data-sigil-anchor=""/);
  assert.doesNotMatch(svg, /marker-start="url\(#edge-port-/);
  assert.match(svg, /class="grid-footer-rule"/);
  assert.match(svg, /data-pill-multiline/);
  assert.match(svg, /data-boundary-label=""[^>]*text-anchor="middle"/);
});

test('overlapping unpadded adaptive regions clear straddlesTop when relocating displaced titles', () => {
  const spec = diagram([
    { id: 'top', type: 'frontend', icon: 'globe', label: 'Web UI', sublabel: 'Browser client', row: 0, col: 0 },
    { id: 'api', type: 'backend', icon: 'server', label: 'Core API', sublabel: 'Request router', row: 1, col: 0 },
    { id: 'db', type: 'database', icon: 'database', label: 'SQLite', sublabel: 'WAL store', row: 1, col: 1 },
  ], [
    { from: 'top', to: 'api', label: 'HTTP', variant: 'emphasis' },
    { from: 'api', to: 'db', label: 'SQL' },
  ], [
    region('Top primary', 'top'),
    region('Top secondary', 'top'),
    region('Backend primary', 'api', 'db'),
    region('Backend secondary', 'api', 'db'),
  ]);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  const { groups } = plan.buildLayoutReport({ format: 'v2' });
  const byLabel = new Map(groups.map(group => [group.label, group]));
  for (const label of ['Top secondary', 'Backend secondary']) {
    const frame = byLabel.get(label);
    const title = frame.title_rect;
    assert.ok(
      title.y >= frame.y - 1e-9 && title.y + title.height <= frame.y + frame.height + 1e-9,
      `expected displaced title "${label}" inside its expanded frame, got title ${title.y}..${title.y + title.height} vs frame ${frame.y}..${frame.y + frame.height}`,
    );
  }
});

test('compact four-row macro-grids stay within canvas bounds so grid routing keeps facing links straight', () => {
  const spec = diagram([
    card('system', 0, 0, 'external'), card('alert', 0, 1), card('prefs', 0, 2, 'database'), card('cli', 0, 3, 'cloud'),
    card('ui', 1, 0, 'frontend'), card('app', 1, 1), card('store', 1, 2), card('vault', 1, 3, 'security'),
    card('local', 2, 0), card('scan', 2, 1), card('probe', 2, 2), card('api', 2, 3, 'external'),
    card('files', 3, 0, 'database'), card('disk', 3, 1, 'database'), card('live', 3, 2, 'cloud'),
  ], [
    { id: 'system-ui', from: 'system', to: 'ui', label: '点击打开全部用量', variant: 'dashed' },
    { id: 'ui-app', from: 'ui', to: 'app', label: '手动刷新' },
    { id: 'app-store', from: 'app', to: 'store', label: '按批刷新', variant: 'emphasis' },
    { id: 'store-probe', from: 'store', to: 'probe', label: '已启用且需刷新', variant: 'emphasis' },
    { id: 'probe-store', from: 'probe', to: 'store', label: '成功换新，失败退避', variant: 'emphasis' },
    { id: 'probe-api', from: 'probe', to: 'api', label: '按需查询', variant: 'emphasis' },
    { id: 'api-probe', from: 'api', to: 'probe', label: '响应映射为指标' },
    { id: 'probe-vault', from: 'probe', to: 'vault', label: '按需读取登录信息', variant: 'security' },
    { id: 'store-prefs', from: 'store', to: 'prefs', label: '保存成功快照' },
    { id: 'prefs-store', from: 'prefs', to: 'store', label: '启动恢复快照' },
    { id: 'prefs-app', from: 'prefs', to: 'app', label: '账户与布局' },
    { id: 'prefs-cli', from: 'prefs', to: 'cli', label: '读取共享数据' },
    { id: 'cli-store', from: 'cli', to: 'store', label: '可选刷新请求', variant: 'dashed' },
    { id: 'store-ui', from: 'store', to: 'ui', label: '账户指标', variant: 'emphasis' },
    { id: 'app-local', from: 'app', to: 'local', label: '定时检查或强制刷新', variant: 'dashed' },
    { id: 'local-scan', from: 'local', to: 'scan', label: '到期并行采集' },
    { id: 'scan-local', from: 'scan', to: 'local', label: '历史与额度', variant: 'emphasis' },
    { id: 'local-ui', from: 'local', to: 'ui', label: '本地读数', variant: 'emphasis' },
    { id: 'scan-probe', from: 'scan', to: 'probe', label: '补入本地历史' },
    { id: 'files-scan', from: 'files', to: 'scan', label: '增量读取' },
    { id: 'scan-disk', from: 'scan', to: 'disk', label: '更新变化项' },
    { id: 'disk-scan', from: 'disk', to: 'scan', label: '复用文件进度' },
    { id: 'live-scan', from: 'live', to: 'scan', label: '返回实时额度' },
    { id: 'app-alert', from: 'app', to: 'alert', label: '账户轮次结束后评估', variant: 'dashed' },
    { id: 'local-alert', from: 'local', to: 'alert', label: '发布后触发评估', variant: 'dashed' },
    { id: 'alert-system', from: 'alert', to: 'system', label: '已开启且获授权', variant: 'dashed' },
    { id: 'cli-scan', from: 'cli', to: 'scan', label: '本地扫描' },
  ], [
    region('应用调度与账户采集', 'app', 'store', 'scan', 'probe'),
    region('本机数据文件', 'files', 'disk'),
  ]);
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  assert.ok(plan.composition.routes.some(route => route.station), 'expected adaptive grid layered router to succeed');
  for (const route of plan.composition.routes) {
    assert.ok(route.points.every(([x, y]) => x >= 12 && y >= 12),
      `route ${route.relation.id} ventured too close to canvas origin: ${JSON.stringify(route.points)}`);
  }
  const byId = new Map(plan.composition.routes.map(route => [route.relation.id, route.points]));
  for (const id of ['ui-app', 'local-scan', 'scan-local', 'probe-api', 'api-probe', 'alert-system', 'system-ui']) {
    assert.equal(byId.get(id).length, 2, `expected ${id} to stay straight, got ${JSON.stringify(byId.get(id))}`);
  }
  assert.notEqual(byId.get('local-scan')[0][1], byId.get('scan-local')[0][1]);
});

function legendLabels(svg) {
  const entries = svg.matchAll(/data-legend-semantic-kind="([^"]+)"[\s\S]*?<text[^>]*>([^<]+)<\/text>/g);
  return Object.fromEntries([...entries].map(([, kind, label]) => [kind, label]));
}

test('component tone decouples visual color from semantic type while keeping legend swatches and counts visually honest', () => {
  const spec = diagram([
    { id: 'api', type: 'backend', icon: 'server', label: 'Core API', sublabel: 'HTTP router', row: 0, col: 0 },
    { id: 'worker', type: 'backend', tone: 'amber', icon: 'terminal', label: 'Local CLI Worker', sublabel: 'Subprocess runner', row: 0, col: 1 },
    { id: 'helper', type: 'backend', tone: 'amber', icon: 'tool', label: 'Task Shim', sublabel: 'Child process', row: 1, col: 1 },
  ], [
    { from: 'api', to: 'worker', label: 'Spawn', variant: 'emphasis' },
    { from: 'worker', to: 'helper', label: 'Exec' },
  ], [
    region('Local workers', 'worker', 'helper'),
  ]);
  spec.meta.legend = { entries: { cloud: { label: 'CLI workers' } } };
  const plan = compileArchitecture(spec);
  plan.validateArchitecture();
  const svg = plan.renderSvg();
  const workerBlock = svg.match(/<g[^>]*data-node-id="worker"[\s\S]*?<\/g>\s*<\/g>|<g[^>]*data-node-id="worker"[\s\S]*?<\/g>/)?.[0] ?? '';
  assert.match(workerBlock, /data-node-kind="backend"/, 'semantic kind stays honest backend');
  assert.match(workerBlock, /class="c-cloud"/, 'amber tone paints cloud palette');
  assert.match(workerBlock, /class="semantic-sigil s-cloud"/, 'sigil badge matches amber tone');
  const backendLegend = svg.match(/<g data-legend-semantic-kind="backend"[\s\S]*?<\/g>\s*<\/g>/)?.[0] ?? '';
  const cloudLegend = svg.match(/<g data-legend-semantic-kind="cloud"[\s\S]*?<\/g>\s*<\/g>/)?.[0] ?? '';
  assert.match(backendLegend, /data-legend-static-count="1"/, 'backend legend reflects 1 rendered cyan card');
  assert.match(cloudLegend, /CLI workers/, 'amber legend swatch uses custom label');
  assert.match(cloudLegend, /data-legend-static-count="2"/, 'amber legend swatch reflects 2 rendered amber cards');
  assert.match(svg, /data-composition-frame-kind="region"[^>]*data-frame-tone="cloud"/, 'region frame respects majority amber tone');

  // Equal-count tone swaps still disable interactive data-node-kind hover so
  // legend swatches never highlight the wrong colored cards.
  const swapped = diagram([
    { id: 'svc', type: 'backend', tone: 'amber', icon: 'server', label: 'Local CLI', sublabel: 'Subprocess', row: 0, col: 0 },
    { id: 'fn', type: 'cloud', tone: 'emerald', icon: 'cloud', label: 'Edge Fn', sublabel: 'Serverless', row: 0, col: 1 },
  ], [{ from: 'svc', to: 'fn', label: 'Invoke' }]);
  const swappedPlan = compileArchitecture(swapped);
  swappedPlan.validateArchitecture();
  const swappedSvg = swappedPlan.renderSvg();
  assert.match(swappedSvg, /<g data-legend-semantic-kind="backend" data-legend-x=[\s\S]*?data-legend-static-count="1"/);
  assert.match(swappedSvg, /<g data-legend-semantic-kind="cloud" data-legend-x=[\s\S]*?data-legend-static-count="1"/);
  assert.doesNotMatch(swappedSvg, /data-legend-kind="backend"/);
  assert.doesNotMatch(swappedSvg, /data-legend-kind="cloud"/);
  assert.deepEqual(legendLabels(swappedSvg), { backend: '云服务', cloud: '后端' });

  swapped.meta.legend = { mode: 'all' };
  const full = legendLabels(compileArchitecture(swapped).renderSvg());
  assert.equal(full.backend, '后端');
  assert.equal(full.cloud, '云服务');
});

test('an automatic grid legend names every role sharing a color, even in a narrow translated grid', () => {
  const spec = diagram([
    { id: 'ui', type: 'frontend', label: 'Portal web', row: 0, col: 0 },
    { id: 'api', type: 'backend', tone: 'cyan', label: 'Processar pagamentos', row: 1, col: 0 },
    { id: 'worker', type: 'backend', tone: 'violet', label: 'Worker', row: 2, col: 0 },
  ]);
  spec.meta.locale = 'pt-BR';
  spec.meta.legend = { mode: 'auto' };
  const svg = compileArchitecture(spec).renderSvg();
  const labels = legendLabels(svg);
  assert.match(labels.frontend, /Frontend.*Backend/);
  assert.equal(labels.database, 'Backend');
  spec.meta.legend.entries = {};
  assert.deepEqual(legendLabels(compileArchitecture(spec).renderSvg()), labels);
  assert.deepEqual([...svg.matchAll(/data-legend-static-count="(\d+)"/g)].map(match => match[1]), ['2', '1']);
});

test('recolored adaptive grids retain legend and title font scaling across light/dark and wide canvases', () => {
  const wide = diagram(
    Array.from({ length: 8 }, (_, col) => ({
      id: `svc-${col}`,
      type: col === 0 ? 'frontend' : 'backend',
      tone: col % 2 === 0 ? 'violet' : 'cyan',
      label: `Service ${col}`,
      row: 0,
      col,
    })),
    Array.from({ length: 7 }, (_, col) => ({
      from: `svc-${col}`,
      to: `svc-${col + 1}`,
      label: 'call',
    })),
  );
  wide.meta.legend = { mode: 'auto' };

  for (const theme of ['light', 'dark']) {
    wide.meta.theme = theme;
    const svg = compileArchitecture(wide).renderSvg();
    assert.match(svg, /data-grid-craft=""/);
    const styleMatch = svg.match(/svg\[data-node-ui\] \[data-legend\] text \{ font-size: ([\d.]+)px \} svg\[data-node-ui\] \[data-legend\] > text \{ font-size: ([\d.]+)px \}/);
    assert.ok(styleMatch, `${theme} wide recolored grid keeps legend font scaling CSS`);
    const entryFont = Number(styleMatch[1]);
    const titleFont = Number(styleMatch[2]);
    assert.ok(entryFont > 12, `${theme} wide grid scales legend entry font above 12px (got ${entryFont})`);
    assert.ok(titleFont >= entryFont && titleFont > 12, `${theme} wide grid scales legend title font (got ${titleFont})`);
    assert.doesNotMatch(svg, /\[data-legend\] g\[data-legend-semantic-kind\] > text \{[^}]*font-size:\s*11\.5px/, `${theme} adaptive grid style does not override scaled legend font with 11.5px`);
  }

  // Normal narrow grid also preserves legend font scaling CSS without 11.5px override.
  const narrow = diagram([
    { id: 'ui', type: 'frontend', label: 'Portal', row: 0, col: 0 },
    { id: 'api', type: 'backend', tone: 'violet', label: 'API', row: 1, col: 0 },
  ]);
  narrow.meta.theme = 'dark';
  narrow.meta.legend = { mode: 'auto' };
  const narrowSvg = compileArchitecture(narrow).renderSvg();
  assert.match(narrowSvg, /svg\[data-node-ui\] \[data-legend\] text \{ font-size: 10px \} svg\[data-node-ui\] \[data-legend\] > text \{ font-size: 12px \}/);
  assert.doesNotMatch(narrowSvg, /font-size="11\.5"/);
  assert.doesNotMatch(narrowSvg, /\[data-legend\] g\[data-legend-semantic-kind\] > text \{[^}]*font-size:\s*11\.5px/);
});

test('partial via or labelAt tweaks in grid mode preserve fixed-pitch coordinates while retaining studio craft styling', () => {
  const pair = (colA, colB) => [
    { id: 'a', type: 'backend', icon: 'server', label: 'A', sublabel: 'Service A', row: 0, col: colA },
    { id: 'b', type: 'database', icon: 'database', label: 'B', sublabel: 'Store B', row: 0, col: colB },
  ];
  const withVia = {
    meta: { title: 'Partial via tweak', locale: 'en' },
    layout: { mode: 'grid' },
    components: pair(0, 1),
    connections: [{ from: 'a', to: 'b', fromSide: 'right', toSide: 'left', via: [[180, 110]] }],
  };
  const withLabelAt = {
    meta: { title: 'Partial labelAt tweak', locale: 'en' },
    layout: { mode: 'grid' },
    components: pair(1, 2),
    connections: [{ from: 'a', to: 'b', label: 'Call', labelAt: [340, 104] }],
  };
  for (const [spec, expected] of [
    [withVia, [[40, 80], [200, 80]]],
    [withLabelAt, [[200, 80], [360, 80]]],
  ]) {
    const plan = compileArchitecture(spec);
    plan.validateArchitecture();
    assert.deepEqual(plan.buildLayoutReport().components.map(c => [c.x, c.y]), expected);
    const svg = plan.renderSvg();
    assert.match(svg, /data-grid-craft=""/, 'studio craft CSS remains active on partial grid edge tweaks');
    assert.match(svg, /\.sigil-badge/);
  }
});
