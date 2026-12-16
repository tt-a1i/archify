import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { measuredCrossingPairs } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { layeredPlans } from '../archify/renderers/architecture/layered-placement.mjs';
import { routeLayers } from '../archify/renderers/architecture/layered-routing.mjs';
import { connectorPath } from '../archify/renderers/shared/connector-style.mjs';
import { labelPoint } from '../archify/renderers/shared/geometry.mjs';
import { runRendererInProcess } from './helpers/cli.mjs';

const renderer = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));

async function layout(t, groups, links, labels = ['Read status', 'Write events', 'Listen', 'List items']) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-tiers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spec = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Services', output: 'chart.html', quality_profile: 'showcase' },
    components: groups.flatMap(([type, ids]) => ids.map(id => ({ id, type, label: id.toUpperCase(), sublabel: 'Read data' }))),
    boundaries: groups.filter(([, , label]) => label).map(([, wraps, label]) => ({ kind: 'region', label, wraps })),
    connections: links.map(([from, to], i) => ({ from, to, label: labels[i % labels.length] })),
  };
  const input = join(dir, 'input.json');
  const connections = spec.connections.map((link, i) => ({ ...link, ...links[i][2] }));
  writeFileSync(input, JSON.stringify({ ...spec, connections }));
  const result = await runRendererInProcess([renderer, input, '--layout-json'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.connections.map(({ from, to, label }) => ({ from, to, label })), spec.connections);
  assert.deepEqual(report.boundaries.map(b => b.wraps), spec.boundaries.map(b => b.wraps));
  assert.deepEqual(report.components.map(c => c.id), spec.components.map(c => c.id));
  return { ...report, cards: Object.fromEntries(report.components.map(c => [c.id, c])) };
}

test('two callers enter a server above its services, with stores below and captions on their own runs', async t => {
  const stores = ['store', 'cache', 'files', 'mail', 'push'];
  const { cards, boundaries: [frame], components, connections } = await layout(t, [
    ['frontend', ['client', 'author']],
    ['backend', ['gateway', 'api', 'socket', 'handler', 'events'], 'Server process'],
    ['database', stores],
  ], [
    ['client', 'gateway'], ['author', 'gateway'], ['gateway', 'api'], ['gateway', 'socket'],
    ['gateway', 'handler'], ['gateway', 'events'], ['api', 'handler'], ['handler', 'events'],
    ['events', 'socket'], ['handler', 'store'], ['handler', 'cache'], ['handler', 'files'],
    ['events', 'mail'], ['events', 'push'],
  ]);
  for (const id of ['client', 'author']) assert.ok(cards[id].y + cards[id].height < frame.y);
  for (const id of stores) assert.ok(cards[id].y > frame.y + frame.height);
  assert.ok(cards.gateway.y < cards.handler.y);
  assert.ok(new Set(frame.wraps.map(id => cards[id].x)).size >= 2);
  assert.ok(components.every(c => c.height === cards.gateway.height && c.width === cards.gateway.width));
  for (const { points, labelAt: [x, y], from, to } of connections) {
    const adjacent = points.slice(1).some(([u, v], i) => {
      const [a, b] = points[i];
      return x >= Math.min(a, u) - 8 && x <= Math.max(a, u) + 8 && y >= Math.min(b, v) - 8 && y <= Math.max(b, v) + 8;
    });
    assert.ok(adjacent, from + ' to ' + to);
  }
});

test('an external gateway stays next to its caller and forwards directly into the service group', async t => {
  const emphasis = { variant: 'emphasis' };
  const { cards, connections: [request, forward], boundaries: [runtime, stores] } = await layout(t, [
    ['frontend', ['client']], ['backend', ['proxy']], ['external', ['files', 'access', 'audit', 'notify']],
    ['backend', ['api', 'queue', 'indexer', 'jobs', 'manager'], 'Runtime'],
    ['database', ['catalog', 'cache', 'reports', 'events'], 'Stores'],
  ], [
    ['client', 'proxy', emphasis], ['proxy', 'api', emphasis], ['client', 'files'], ['proxy', 'files'],
    ['proxy', 'access'], ['access', 'events'], ['api', 'files'], ['api', 'audit'], ['api', 'catalog'],
    ['api', 'cache'], ['api', 'queue'], ['queue', 'indexer'], ['queue', 'jobs'], ['jobs', 'reports'],
    ['indexer', 'catalog'], ['jobs', 'catalog'], ['manager', 'api'], ['manager', 'jobs'],
    ['jobs', 'notify'], ['jobs', 'audit'],
  ]);
  assert.ok(cards.client.y + cards.client.height < cards.proxy.y);
  assert.ok(cards.proxy.x + cards.proxy.width < runtime.x);
  assert.ok(runtime.y + runtime.height < stores.y);
  assert.equal(request.points.length, 2);
  assert.ok(forward.points.length <= 3);
});

test('a route-relative caption stays at its authored offset through a multi-column service group', async t => {
  const offset = { labelDx: -28, labelDy: 4 };
  const { connections, cards, boundaries: [frame] } = await layout(t, [
    ['frontend', ['client', 'publisher']],
    ['backend', ['router', 'jobs', 'tasks', 'worker'], 'Cluster'],
    ['database', ['events', 'catalog']],
  ], [
    ['router', 'jobs', offset], ['client', 'router'], ['publisher', 'router'], ['worker', 'router'],
    ['router', 'tasks'], ['router', 'catalog'], ['jobs', 'tasks'], ['tasks', 'jobs'],
    ['jobs', 'events'], ['tasks', 'events'], ['jobs', 'catalog'],
  ], ['Start a scheduled background job', 'Poll for changes', 'Read status']);
  const [request] = connections;
  assert.deepEqual(request.labelAt, labelPoint(offset, request.points).map(Math.round));
  assert.ok(new Set(frame.wraps.map(id => cards[id].x)).size > 1);
  assert.ok(cards.client.y + cards.client.height < frame.y);
  assert.ok(cards.events.y > frame.y + frame.height);
});

test('a tier proposal cannot repair an impossible caption offset by silently recentering it', () => {
  const boxes = new Map(['reader', 'store'].map((id, i) => {
    const x = 70 + 400 * i;
    return [id, { id, x, y: 70, cx: x + 100, cy: 108, width: 200, height: 76, rank: 0 }];
  }));
  const layout = { boxes, rows: [{ y: 70, bottom: 146 }] };
  const read = { from: 'reader', to: 'store', label: 'Read' };
  assert.ok(routeLayers(layout, [read], []));
  assert.equal(routeLayers(layout, [{ ...read, labelDx: 700 }], []), undefined);
});

test('a framed service pair faces shared dependencies without stretching either service', async t => {
  const peers = ['a', 'b', 'c', 'd', 'e', 'f'];
  const { cards, boundaries: [frame], connections } = await layout(t, [
    ['frontend', ['client']], ['backend', ['api', 'worker'], 'Service pair'], ['database', peers],
  ], [
    ['client', 'api'], ['api', 'client'], ...peers.flatMap(id => [['api', id], ['worker', id]]),
  ]);
  assert.ok(cards.client.x < frame.x);
  assert.ok(peers.some(id => cards[id].x > frame.x + frame.width));
  assert.equal(cards.api.x, cards.worker.x);
  assert.equal(cards.api.height, cards.a.height);
  const endpoints = connections.filter(c => c.to === 'api' || c.from === 'api')
    .map(c => c.points.at(c.to === 'api' ? -1 : 0));
  assert.equal(new Set(endpoints.map(String)).size, endpoints.length);
});

test('the request and reply between tiers can trade ports with a neighboring link to avoid a crossing', () => {
  const rows = [69, 223, 377].map(y => ({ y, bottom: y + 76 }));
  const boxes = new Map();
  for (const [rank, row] of [['app', 'client'], ['queue', 'api'], ['worker', 'store']].entries()) {
    for (const [col, id] of row.entries()) {
      const x = 70 + col * 360, y = rows[rank].y;
      boxes.set(id, { id, rank, width: 202, height: 76, x, y, cx: x + 101, cy: y + 38 });
    }
  }
  const edges = [
    ['client', 'api'], ['worker', 'api'], ['store', 'api'], ['worker', 'client'], ['api', 'worker'],
  ].map(([from, to]) => ({ from, to, label: 'Read data' }));
  const router = routeLayers({ boxes, rows }, edges, []);
  const routes = edges.map(relation => ({ relation, ...router.pathFor(relation) }));
  assert.deepEqual(measuredCrossingPairs(routes), []);
  assert.ok(routes.every(r => r.station.parts.join('') === r.relation.label));
});

test('a framed fan-out keeps the caller above a card-sized hub and shares the load between its sides', async t => {
  const leaves = Array.from({ length: 12 }, (_, i) => 'connector' + i);
  const { cards, boundaries: [frame], connections: [publish, ...routes] } = await layout(t, [
    ['frontend', ['client']], ['backend', ['server', ...leaves], 'Message service'],
  ], [['client', 'server'], ...leaves.map(id => ['server', id])]);
  assert.ok(cards.client.y + cards.client.height < frame.y);
  assert.equal(publish.points.length, 2);
  assert.equal(cards.client.x, cards.server.x);
  assert.equal(cards.server.height, cards.connector0.height);
  assert.equal(leaves.filter(id => cards[id].x < cards.server.x).length, 6);
  assert.equal(leaves.filter(id => cards[id].x > cards.server.x).length, 6);
  assert.equal(new Set(routes.map(r => String(r.points[0]))).size, routes.length);
  for (const { points, labelAt, to } of routes) {
    assert.ok(points.length <= 4);
    assert.ok(Math.abs(labelAt[1] - points.at(-1)[1]) < 5, to);
  }
});

test('parallel workers stay next to their shared sinks in a forward flow', async t => {
  const workers = Array.from({ length: 12 }, (_, i) => 'worker' + i);
  const stores = ['alpha', 'bravo', 'charlie', 'delta'];
  const { cards, boundaries: [frame] } = await layout(t, [
    ['frontend', ['client']], ['backend', ['queue', ...workers], 'Workers'], ['database', stores],
  ], [['client', 'queue'], ...workers.flatMap((worker, i) =>
    [['queue', worker], [worker, stores[i % stores.length]]])]);
  assert.ok(cards.client.y + cards.client.height < frame.y);
  assert.equal(cards.queue.height, cards.worker0.height);
  for (const [i, store] of stores.entries()) {
    const group = workers.filter((_, j) => j % stores.length === i).map(id => cards[id]);
    assert.ok(group.every(w => w.x > cards.queue.x));
    assert.ok(cards[store].x > frame.x + frame.width);
    assert.ok(group[0].y < cards[store].y && cards[store].y < group.at(-1).y);
    if (i) assert.ok(cards[stores[i - 1]].y < group[0].y);
  }
});

test('long request and reply labels follow separate shafts with shared stores between their callers', async t => {
  const stores = ['sql', 'objects', 'cache'];
  const consumers = ['east', 'west', 'north', 'south', 'cloud'];
  const { cards, connections: [request, reply] } = await layout(t, [
    ['frontend', ['browser']], ['backend', ['api', 'worker']], ['database', stores], ['external', consumers],
  ], [
    ['browser', 'api'], ['api', 'browser'],
    ...stores.flatMap(id => [['api', id], ['worker', id]]), ...consumers.map(id => ['worker', id]),
  ], ['Prepare a receipt for this inventory batch', 'Notify the store manager when the inventory receipt is ready']);
  for (const id of stores) assert.ok(cards.api.x < cards[id].x && cards[id].x < cards.worker.x);
  assert.equal(request.points.length, 2);
  assert.equal(reply.points.length, 2);
  const distance = (label, edge) => Math.abs(label[0] - edge.points[0][0]);
  for (const [own, other] of [[request, reply], [reply, request]]) {
    assert.ok(distance(own.labelAt, own) < distance(own.labelAt, other));
  }
});

test('relocating a two-line caption keeps both baselines within the final mask', () => {
  const arch = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Reader', quality_profile: 'showcase' },
    components: [{ id: 'a', type: 'backend', label: 'Reader' }, { id: 'b', type: 'database', label: 'Store' }],
    connections: [{ from: 'a', to: 'b', label: 'Reads data from store' }],
  };
  const boxes = new Map(arch.components.map((c, i) => [c.id, {
    ...c, width: 146, height: 70, x: 60 + i * 400, y: 100, cx: 133 + i * 400, cy: 135,
  }]));
  const points = [[206, 135], [460, 135]];
  // This reservation collides with the reader, so the final label pass
  // must move it to the clear portion of the shaft.
  const station = { x: 126, y: 116, width: 124, height: 38, lx: 188, ly: 138, parts: ['Reads data ', 'from store'] };
  const router = {
    pathFor: () => ({ points, d: connectorPath(points), station }),
    connectionEndpointSide: (_edge, end) => end === 'source' ? 'right' : 'left',
  };
  const plan = compileArchitecture(arch, { prepared: { boxes, router }, discoverFixes: false });
  plan.validateArchitecture();
  const svg = plan.renderSvg();
  const [, x, top, height, anchor] = svg.match(/<rect x="([^"]+)" y="([^"]+)" width="[^"]+" height="([^"]+)" [^>]*c-pill[^>]*>\s*<text x="[^"]+" y="([^"]+)"/).map(Number);
  assert.ok(x > 206);
  const baselines = [...svg.matchAll(/<tspan [^>]*dy="(-?\d+)">(?:Reads data |from store)<\/tspan>/g)]
    .reduce((ys, [, dy]) => [...ys, (ys.at(-1) ?? anchor) + Number(dy)], []);
  assert.equal(baselines.length, 2);
  assert.ok(baselines[0] - 10 >= top && baselines[1] + 3 <= top + height);
});

test('five-column tiers keep short adjacent captions on direct horizontal links', () => {
  const row = ['a', 'b', 'c', 'd', 'e'];
  const arch = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Five columns', quality_profile: 'showcase' },
    components: [...row, 'm0', 'm1', 'm2', 'm3', 's0', 's1', 's2', 's3'].map(id => ({
      id, type: 'backend', label: id.toUpperCase(),
    })),
    connections: [
      { from: 'a', to: 'b', label: '发现元数据' },
      { from: 'b', to: 'c', label: 'List items' },
      { from: 'c', to: 'd', label: 'Hook 调用' },
      { from: 'd', to: 'e', label: 'Listen' },
      { from: 'm0', to: 'a', label: 'Read' }, { from: 'm0', to: 'b', label: 'Read' },
      { from: 'm1', to: 'c', label: 'Read' }, { from: 'm2', to: 'd', label: 'Read' },
      { from: 'm3', to: 'e', label: 'Read' },
      { from: 'a', to: 's0', label: 'Read' }, { from: 'b', to: 's1', label: 'Read' },
      { from: 'c', to: 's2', label: 'Read' }, { from: 'd', to: 's3', label: 'Read' },
      { from: 'e', to: 's3', label: 'Read' },
    ],
  };
  const verified = new Set();
  for (const [, build] of layeredPlans(arch)) {
    const plan = build();
    if (!plan) continue;
    const xs = [...new Set([...plan.boxes.values()].map(b => b.x))].sort((a, b) => a - b);
    if (xs.length !== 5) continue;
    const step = xs[1] - xs[0];
    assert.ok(step - plan.boxes.get('a').width >= 112);
    for (const edge of arch.connections.slice(0, 4)) {
      const a = plan.boxes.get(edge.from), b = plan.boxes.get(edge.to);
      if (a.cy !== b.cy || Math.abs(b.x - a.x) !== step) continue;
      assert.equal(plan.router.pathFor(edge).points.length, 2, edge.label);
      verified.add(edge.label);
    }
  }
  assert.deepEqual([...verified].sort(), ['Hook 调用', 'List items', 'Listen', '发现元数据']);
});

test('compact ranks mirror net right-to-left side-lane layouts without changing topology', () => {
  const emphasis = { variant: 'emphasis' };
  const arch = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'LTR mirror', quality_profile: 'showcase' },
    components: [
      { id: 'caller', type: 'external', label: 'Caller' },
      { id: 'cli', type: 'frontend', label: 'CLI' },
      { id: 'policy', type: 'security', label: 'Policy' },
      { id: 'orch', type: 'backend', label: 'Orchestrator' },
      { id: 'adapt', type: 'backend', label: 'Adapter' },
      { id: 'acp', type: 'backend', label: 'ACP' },
      { id: 'mcp', type: 'backend', label: 'MCP' },
      { id: 'install', type: 'backend', label: 'Install' },
      { id: 'daemon', type: 'backend', label: 'Daemon' },
      { id: 'cfg', type: 'database', label: 'Config' },
      { id: 'prov', type: 'external', label: 'Provider' },
      { id: 'state', type: 'database', label: 'State' },
      { id: 'out', type: 'database', label: 'Artifacts' },
    ],
    boundaries: [
      { kind: 'region', label: 'CLI proc', wraps: ['cli', 'policy', 'orch', 'adapt', 'acp'] },
      { kind: 'region', label: 'Aux proc', wraps: ['mcp', 'install', 'daemon'] },
    ],
    connections: [
      { from: 'caller', to: 'cli', label: 'run', ...emphasis },
      { from: 'caller', to: 'mcp', label: 'stdio' },
      { from: 'cli', to: 'policy', label: 'load' },
      { from: 'cli', to: 'orch', label: 'submit', ...emphasis },
      { from: 'cli', to: 'daemon', label: 'session' },
      { from: 'cli', to: 'mcp', label: 'serve' },
      { from: 'cli', to: 'install', label: 'install' },
      { from: 'policy', to: 'cfg', label: 'read' },
      { from: 'mcp', to: 'orch', label: 'invoke' },
      { from: 'orch', to: 'adapt', label: 'dispatch', ...emphasis },
      { from: 'orch', to: 'out', label: 'write' },
      { from: 'adapt', to: 'acp', label: 'acp' },
      { from: 'adapt', to: 'prov', label: 'spawn', ...emphasis },
      { from: 'acp', to: 'prov', label: 'rpc' },
      { from: 'prov', to: 'acp', label: 'cb' },
      { from: 'daemon', to: 'adapt', label: 'call' },
      { from: 'daemon', to: 'state', label: 'rw' },
    ],
  };
  const entry = layeredPlans(arch).find(([name]) => name === 'beside-frame-9');
  assert.ok(entry);
  const plan = entry[1]();
  assert.ok(plan);
  assert.ok(plan.boxes.get('cli').x < plan.boxes.get('prov').x);
  assert.ok(plan.boxes.get('orch').x < plan.boxes.get('adapt').x);
});

test('strictly nested boundaries route through layered tiers while partial overlaps fall back', () => {
  const base = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Nested', quality_profile: 'showcase' },
    components: ['cli', 'daemon', 'watch', 'db', 'web', 'cfg', 'ext1', 'ext2'].map(id => ({
      id, type: id.startsWith('ext') ? 'external' : 'backend', label: id.toUpperCase(),
    })),
    connections: [
      { from: 'ext1', to: 'cli', label: 'cmd' },
      { from: 'cli', to: 'daemon', label: 'rpc' },
      { from: 'watch', to: 'daemon', label: 'emit' },
      { from: 'daemon', to: 'db', label: 'write' },
      { from: 'cli', to: 'db', label: 'read' },
      { from: 'web', to: 'db', label: 'query' },
      { from: 'ext2', to: 'web', label: 'http' },
      { from: 'daemon', to: 'cfg', label: 'load' },
    ],
  };
  const nested = {
    ...base,
    boundaries: [
      { kind: 'region', label: 'Runtime', wraps: ['cli', 'daemon', 'watch', 'db', 'web', 'cfg'] },
      { kind: 'security-group', label: 'Daemon', wraps: ['daemon', 'watch'] },
    ],
  };
  const routed = layeredPlans(nested).map(([, build]) => build()).find(Boolean);
  assert.ok(routed, 'expected a routed layered proposal for strictly nested boundaries');
  const outer = ['cli', 'db', 'web', 'cfg'].map(id => routed.boxes.get(id).y);
  const inner = ['daemon', 'watch'].map(id => routed.boxes.get(id).y);
  assert.ok(Math.max(...inner) < Math.min(...outer) || Math.min(...inner) > Math.max(...outer)
    || new Set(inner).size === 1);
  const partial = {
    ...base,
    boundaries: [
      { kind: 'region', label: 'A', wraps: ['cli', 'daemon', 'watch'] },
      { kind: 'region', label: 'B', wraps: ['daemon', 'watch', 'db'] },
    ],
  };
  assert.deepEqual(layeredPlans(partial), []);
});
