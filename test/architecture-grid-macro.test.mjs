import assert from 'node:assert/strict';
import test from 'node:test';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { architectureRouteAdvisories } from '../archify/renderers/architecture/architecture-validation.mjs';
import { gridLayout, resolveComponentPos, validateGridPlacement } from '../archify/renderers/architecture/grid.mjs';
import { frameBorderSegments, polylineSegments, rectsOverlap, segmentRectClearance } from '../archify/renderers/shared/geometry.mjs';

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

test('authored pitch, explicit size and position survive full and partial grid overrides', () => {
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
  const { nodes: [a, lower, pinned], layout_meta } = compileArchitecture(spec).buildLayoutReport({ format: 'v2' });
  assert.deepEqual([a.x, a.y, lower.x, pinned.x, pinned.y], [37, 51, 248, 671, 220]);
  assert.ok(lower.y - a.y - a.height >= 80);
  assert.equal(layout_meta.grid.gapX, 31);
  assert.equal(layout_meta.grid.cellW, 180);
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
  assert.ok(width >= 1150 && width <= 1380 && height >= 580 && height <= 760, [width, height].join(' × '));
  assert.ok(width / height >= 1.7 && width / height <= 2.2);
  const byId = new Map(nodes.map(c => [c.id, c]));
  const report = plan.buildLayoutReport();
  for (const c of nodes) assert.deepEqual(resolveComponentPos(c, report.layout), [c.x, c.y]);
  const gaps = ['reader', 'stream', 'runtime', 'runner'].map(id => byId.get(id));
  const [top, middle, bottom] = gaps.slice(1).map((c, i) => c.y - gaps[i].y - gaps[i].height);
  assert.ok(middle >= 80 && Math.min(top, bottom) >= middle + 28);
  const borders = groups.flatMap(frameBorderSegments);
  for (const { from, to, points, label_rect: pill } of edges) {
    const a = byId.get(from), b = byId.get(to);
    if (Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1) {
      assert.equal(points.length, 2, `${from} → ${to}`);
      const axis = a.row === b.row ? 1 : 0;
      assert.equal(points[0][axis], points[1][axis]);
      assert.equal(points[0][axis], axis ? pill.y + pill.height / 2 : pill.x + pill.width / 2);
    }
    assert.ok(borders.every(border => segmentRectClearance(border, pill) >= 8), `${from} → ${to}`);
    assert.ok(edges.every(e => e.label_rect === pill || !rectsOverlap(pill, e.label_rect, 4)));
    for (const { title_rect: title, y } of groups) {
      assert.ok(title.y >= y + 6 && title.y < y + 32);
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

test('omitted layout.cols infers 5+ columns while explicit layout.cols still enforces its ceiling', () => {
  const spec = diagram([card('edge', 0, 0), card('db', 0, 4, 'database')]);
  const inferred = gridLayout(spec);
  assert.equal(inferred.cols, 5);
  const inferredProblems = [];
  validateGridPlacement(spec, inferred, inferredProblems);
  assert.deepEqual(inferredProblems, []);
  const report = compileArchitecture(spec).buildLayoutReport({ format: 'v2' });
  assert.equal(report.layout_meta.grid.cols, 5);

  const explicit = { ...spec, layout: { mode: 'grid', cols: 4 } };
  const explicitProblems = [];
  validateGridPlacement(explicit, gridLayout(explicit), explicitProblems);
  assert.ok(explicitProblems.some(p => p.includes('col 4 exceeds layout.cols 4')));
});
