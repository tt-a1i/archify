import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { ARCHITECTURE_TEXT_FLOOR, readingArea, readingFonts } from '../archify/renderers/architecture/architecture-reading.mjs';
import { measuredCrossingPairs } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { architectureGraph, packedFrameRanks } from '../archify/renderers/architecture/component-ranks.mjs';
import { layeredPlans } from '../archify/renderers/architecture/layered-placement.mjs';
import { routeLayers } from '../archify/renderers/architecture/layered-routing.mjs';
import { connectorPath } from '../archify/renderers/shared/connector-style.mjs';
import {
  labelPoint, polylineSegments, rectsOverlap, segmentIntersectsRect, segmentRectClearance,
} from '../archify/renderers/shared/geometry.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { baseTierWidth, compactTierWidth, labelStation, tierCards, tierWidth } from '../archify/renderers/architecture/layered-text.mjs';
import { frameBounds, measureBoundaryTitle, rectContains } from '../archify/renderers/architecture/architecture-boundaries.mjs';
import { runRendererInProcess } from './helpers/cli.mjs';

const renderer = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));

async function layout(t, groups, links, labels = ['Read status', 'Write events', 'Listen', 'List items'], alias = id => id) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-tiers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spec = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Services', output: 'chart.html', quality_profile: 'showcase' },
    components: groups.flatMap(([type, ids, , sublabel = 'Read data']) =>
      ids.map(id => ({ id: alias(id), type, label: id.toUpperCase(), sublabel }))),
    boundaries: groups.filter(([, , label]) => label).map(([, wraps, label]) => ({ kind: 'region', label, wraps: wraps.map(alias) })),
    connections: links.map(([from, to], i) => ({ from: alias(from), to: alias(to), label: labels[i % labels.length] })),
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

function routeCrossings(connections) {
  const routes = connections.map(c => ({ relation: c, d: connectorPath(c.points) }));
  const pairs = measuredCrossingPairs(routes, { countAll: true });
  return { pairs, count: pairs.reduce((sum, [, , count]) => sum + count, 0) };
}

function assertNoCrossings(connections) {
  assert.deepEqual(routeCrossings(connections).pairs, []);
}

function legendRowCount(svg) {
  return new Set([...svg.matchAll(/data-legend-baseline="([^"]+)"/g)].map(m => m[1])).size;
}

test('an entry chain and several local callers fit beside a framed service tree', async t => {
  const main = { variant: 'emphasis' };
  const { viewBox: [width, height], connections } = await layout(t, [
    ['frontend', ['client', 'relay']],
    ['backend', ['bridge', 'web', 'cli', 'api', 'bot', 'jobs', 'queue', 'db'], 'Runtime'],
  ], [
    ['client', 'relay'], ['relay', 'bridge'], ['bridge', 'api'], ['web', 'api', main], ['cli', 'api'],
    ['bot', 'api'], ['api', 'jobs', main], ['jobs', 'queue', main], ['jobs', 'db', main],
  ]);
  assert.ok(width > height && height <= 740, `${width} × ${height}`);
  assertNoCrossings(connections);
});

test('a narrow tree with independent callers fits across the screen with one legend row', async t => {
  const { nodes, edges, viewBox: [width, height], svg } = await renderShowcase(t, {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Shared access', quality_profile: 'showcase' },
    components: [
      ['web', 'frontend'], ['bot', 'external'], ['http'], ['rpc'], ['access', 'security'],
      ['search'], ['roles', 'database'], ['catalog', 'database'],
    ].map(([id, type = 'backend']) => ({ id, type, label: id, sublabel: 'Read data' })),
    boundaries: [
      { kind: 'region', label: 'Application server', wraps: ['http', 'rpc', 'access', 'search'] },
      { kind: 'region', label: 'Storage', wraps: ['roles', 'catalog'] },
    ],
    connections: [
      ['web', 'http'], ['bot', 'rpc'], ['http', 'access'], ['rpc', 'access'],
      ['access', 'roles'], ['access', 'search'], ['search', 'catalog'],
    ].map(([from, to]) => ({ from, to, label: 'Request' })),
  });
  assert.ok(width > height && height <= 820 - 160, `${width} × ${height}`);
  const x = id => nodes.find(n => n.id === id).x;
  assert.ok(x('web') < x('http') && x('bot') < x('rpc') && x('search') < x('catalog'));
  assert.equal(legendRowCount(svg), 1);
  assertNoCrossings(edges);
});

test('an upstream asset, framed callers and a dense service tier fit with their shared store', async t => {
  const callers = ['app', 'bot'];
  const services = ['api', 'rpc', 'policy', 'write', 'query', 'export'];
  const main = { variant: 'emphasis' };
  const connections = [
    ['assets', 'app'], ['app', 'api', main], ['api', 'app'], ['bot', 'rpc'], ['rpc', 'bot'],
    ['api', 'policy'], ['rpc', 'policy'], ['api', 'write', main], ['rpc', 'write'],
    ['write', 'store', main], ['policy', 'store'], ['api', 'query'], ['rpc', 'query'],
    ['query', 'store'], ['export', 'query'], ['export', 'policy'], ['app', 'export'],
  ].map(([from, to, options]) => ({ from, to, label: 'Request', ...options }));
  const { nodes, edges, viewBox: [width, height], svg, composition } = await renderShowcase(t, {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Shared services', quality_profile: 'showcase' },
    components: ['assets', ...callers, ...services, 'store'].map(id => ({
      id, type: id === 'store' ? 'database' : callers.includes(id) ? 'frontend' : 'backend',
      label: id, sublabel: 'Read data',
    })),
    boundaries: [
      { kind: 'region', label: 'Clients', wraps: callers },
      { kind: 'region', label: 'Service runtime', wraps: services },
    ],
    connections,
  });
  assert.deepEqual(edges.map(e => [e.from, e.to, e.label]), connections.map(e => [e.from, e.to, e.label]));
  assert.ok(width > height && width <= 1440 && height <= 720, `${width} × ${height}`);
  assert.equal(legendRowCount(svg), 1);
  const runtime = nodes.filter(n => services.includes(n.id));
  assert.deepEqual(['x', 'y'].map(axis => new Set(runtime.map(n => n[axis])).size).sort(), [2, 3]);
  const badges = [...svg.matchAll(/<rect data-graph-role="structural-frame-label-mask" x="([^"]+)" y="([^"]+)"/g)];
  for (const frame of [runtime, nodes.filter(n => callers.includes(n.id))]) {
    const x = Math.min(...frame.map(n => n.x)), y = Math.min(...frame.map(n => n.y));
    assert.ok(badges.some(([, left, top]) => left < x && x - left <= 30 && top < y && y - top <= 30),
      'each frame keeps its title at the upper left');
  }
  // Drop the asset leaf and contract the client frame. The resulting
  // bipartite graph has 14 distinct links on eight vertices, two over
  // the planar limit of 2V - 4.
  const { properCrossings, resolvedCrossovers } = composition.metrics;
  assert.ok(properCrossings + resolvedCrossovers <= 2, 'avoid crossing the whole service tier');
});

test('a wrapped legend can justify a wider layout even for a short service tree', async t => {
  const { svg, edges } = await renderShowcase(t, {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Lookup', quality_profile: 'showcase', legend: { mode: 'all' } },
    components: [
      ['cli', 'frontend'], ['api', 'backend'], ['auth', 'security'], ['file', 'database'], ['filter', 'external'],
    ].map(([id, type]) => ({ id, type, label: id, sublabel: 'Service' })),
    connections: [['cli', 'api'], ['api', 'auth'], ['api', 'file'], ['api', 'filter']]
      .map(([from, to]) => ({ from, to, label: 'Read' })),
  });
  assert.equal(legendRowCount(svg), 1);
  assertNoCrossings(edges);
});

test('a branch with a shared state and a reply uses the middle columns for work', async t => {
  const main = { variant: 'emphasis' };
  const { components, connections, viewBox: [width, height] } = await layout(t, [
    ['frontend', ['user', 'app']], ['backend', ['read', 'parse', 'plan', 'verify', 'apply']],
    ['external', ['cache', 'export']], ['database', ['log', 'state'], 'Stored records'],
  ], [
    ['user', 'app', main], ['app', 'read', main], ['read', 'parse', main], ['parse', 'state', main],
    ['app', 'plan', main], ['plan', 'verify', main], ['verify', 'apply', main], ['apply', 'export', main],
    ['apply', 'cache'], ['apply', 'log'], ['apply', 'state', main], ['state', 'apply'],
  ], ['Load', 'Process', 'Save']);
  assertNoCrossings(connections);
  assert.ok(height <= 740 && width > height);
  assert.ok(components.some(c => c.x > width / 4 && c.x + c.width < 3 * width / 4 && c.y > height / 4
    && c.y + c.height < 3 * height / 4));
  for (const { from, to, points } of connections) {
    const hasReply = connections.some(edge => edge.from === to && edge.to === from);
    assert.ok(points.length <= (hasReply ? 2 : 4), from + ' to ' + to);
    for (const { start, end } of polylineSegments(points)) {
      assert.ok(Math.abs(end[0] - start[0]) < width / 2 && Math.abs(end[1] - start[1]) < height / 2);
    }
  }
});

test('a return to the main caller keeps the entry on the left and the runtime path clear', async t => {
  const main = { variant: 'emphasis' };
  const { cards, components, connections } = await layout(t, [
    ['frontend', ['app', 'bot']], ['backend', ['jobs', 'pool', 'join'], 'Batch service'],
    ['backend', ['session', 'proxy', 'worker', 'report']], ['database', ['disk'], 'Storage'],
  ], [
    ['app', 'jobs', main], ['bot', 'jobs'], ['app', 'session'], ['session', 'proxy'],
    ['jobs', 'pool', main], ['pool', 'proxy', main], ['proxy', 'worker', main], ['worker', 'proxy'],
    ['proxy', 'pool'], ['pool', 'join', main], ['join', 'report', main], ['report', 'disk', main], ['join', 'app'],
  ], ['Request', 'Process', 'Save']);
  assert.equal(cards.app.x, Math.min(...components.map(c => c.x)));
  assert.ok(cards.app.x < cards.jobs.x);
  assertNoCrossings(connections);
  for (const edge of connections.filter(c => ['pool', 'join', 'report'].includes(c.to) && c.variant === 'emphasis')) {
    assert.ok(edge.points.length <= 3, edge.from + ' to ' + edge.to);
  }
});

test('a store shared by callers and a service sits clear of the service feedback loop', async t => {
  const main = { variant: 'emphasis' };
  const { connections, viewBox } = await layout(t, [
    ['frontend', ['web', 'cli'], 'Clients'], ['backend', ['api', 'run', 'events', 'view', 'worker'], 'Services'],
    ['database', ['data', 'repo'], 'Storage'], ['external', ['shell']],
  ], [
    ['web', 'api', main], ['web', 'run'], ['cli', 'api'], ['cli', 'data'], ['api', 'repo'],
    ['api', 'data', main], ['api', 'events', main], ['api', 'view'], ['data', 'view'],
    ['view', 'events', main], ['events', 'web', main], ['run', 'worker'], ['run', 'shell'],
  ], ['Request', 'Create', 'Read']);
  assertNoCrossings(connections);
  assert.ok(viewBox[1] <= 740);
});

test('parallel entry chains leave room for the service branches and legend on a laptop', async t => {
  const main = { variant: 'emphasis' };
  const { viewBox: [width, height], connections } = await layout(t, [
    ['frontend', ['app', 'proxy', 'admin', 'prefs']], ['backend', ['api', 'read', 'parse', 'fallback', 'view'], 'Service'],
  ], [
    ['app', 'proxy', main], ['proxy', 'api', main], ['admin', 'prefs'], ['prefs', 'api'], ['api', 'read', main],
    ['read', 'parse', main], ['read', 'fallback'], ['parse', 'view', main], ['parse', 'fallback'], ['fallback', 'view'],
  ], ['Read', 'Submit', 'Update']);
  assert.ok(width > height && height <= 820 - 160, `${width} × ${height}`);
  assertNoCrossings(connections);
});

test('a shared preference and a second handler stay clear of each other below the entry chain', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, viewBox: [width, height] } = await layout(t, [
    ['external', ['file', 'opener']], ['frontend', ['host'], 'Host'],
    ['database', ['prefs']], ['frontend', ['icon'], 'Icon service'],
    ['backend', ['preview', 'read', 'lookup', 'parse', 'document', 'draw'], 'Preview service'],
  ], [
    ['file', 'opener', main], ['opener', 'preview', main], ['opener', 'icon'],
    ['host', 'prefs'], ['prefs', 'icon'], ['prefs', 'preview'],
    ['preview', 'read', main], ['read', 'lookup', main], ['lookup', 'parse', main],
    ['lookup', 'document'], ['parse', 'document', main], ['document', 'draw', main],
  ], ['Request']);
  assertNoCrossings(connections);
  assert.ok(width > height && height <= 740, `${width} × ${height}`);
  const entry = [cards.file, cards.opener, cards.preview, cards.read];
  assert.ok(entry.every((card, i) => card.y === entry[0].y && (!i || card.x > entry[i - 1].x)));
});

test('two entry points can reach both branches of a shared store without crossing', async t => {
  const { viewBox: [width, height], connections, labels, cards } = await layout(t, [
    ['frontend', ['web', 'cli']], ['backend', ['api', 'rpc', 'auth', 'core'], 'Services'], ['database', ['data']],
  ], [
    ['web', 'api'], ['cli', 'rpc'], ['api', 'auth'], ['rpc', 'auth'],
    ['api', 'core'], ['rpc', 'core'], ['auth', 'data'], ['core', 'data'],
  ], ['Load data', 'Request', 'Validate', 'Read']);
  assert.ok(width > height);
  assertNoCrossings(connections);
  assert.equal(cards.data.y, (cards.auth.y + cards.core.y) / 2);
  assert.ok(labels.every((a, i) => labels.slice(i + 1).every(b => !rectsOverlap(a, b, 10))));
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

function tierGrid(bands, dx, dy, width = 172) {
  const boxes = new Map(), rows = [];
  for (const [rank, ids] of bands.entries()) {
    const y = 69 + rank * dy;
    rows.push({ y, bottom: y + 66 });
    for (const [col, id] of ids.entries()) {
      if (!id) continue;
      const x = 70 + col * dx;
      boxes.set(id, { id, rank, x, y, width, height: 66, cx: x + width / 2, cy: y + 33 });
    }
  }
  return { boxes, rows };
}

test('vertical request and reply captions share the middle of the gap and clear both departure dots', () => {
  const { boxes, rows } = tierGrid([['client'], ['service']], 0, 180);
  const edges = [
    { from: 'client', to: 'service', label: 'Submit' },
    { from: 'service', to: 'client', label: 'Result or error' },
  ];
  const router = routeLayers({ boxes, rows }, edges, [{ label: 'Server', wraps: ['service'] }]);
  const middle = (rows[0].bottom + rows[1].y) / 2;
  const stations = edges.map(edge => {
    const { points, station } = router.pathFor(edge);
    assert.equal(points.length, 2);
    const gap = Math.min(station.y - rows[0].bottom, rows[1].y - station.y - station.height);
    assert.ok(gap - 6 >= 10, 'allow six units for the departure marker');
    assert.ok(Math.abs(station.y + station.height / 2 - middle) <= 2);
    return station;
  });
  assert.ok(!rectsOverlap(stations[0], stations[1], 10));
});

test('an unlabeled vertical track clears the neighboring caption in either routing order', () => {
  const grid = tierGrid([['app'], ['store']], 0, 144, 180);
  const write = { from: 'app', to: 'store' };
  const read = { ...write, label: 'Load data' };
  for (const edges of [[read, write], [write, read]]) {
    const router = routeLayers(grid, edges, []);
    const { station } = router.pathFor(read);
    const segments = polylineSegments(router.pathFor(write).points);
    assert.ok(segments.every(s => segmentRectClearance(s, station) >= 8));
  }
});

test('a diagonal into a busy store leaves both reply shafts and their captions clear', () => {
  const grid = tierGrid([['tray', 'db'], ['engine', 'daemon']], 332, 144);
  const edges = [
    ['tray', 'db', '过滤后写帧'], ['db', 'daemon', '增量活动帧'], ['daemon', 'db', '保存会话与日任务'],
    ['daemon', 'engine', '自动起草'], ['tray', 'engine', '启动子进程'], ['engine', 'db', '校验并存草稿'],
  ].map(([from, to, label]) => ({ from, to, label }));
  const router = routeLayers(grid, edges, [{ label: 'Local', wraps: [...grid.boxes.keys()] }]);
  const routes = edges.map(relation => ({ relation, ...router.pathFor(relation) }));
  assert.deepEqual(measuredCrossingPairs(routes), []);
  for (const { points, station } of routes.slice(1, 3)) {
    assert.equal(points.length, 2);
    assert.equal(station.lx, points[0][0], 'keep each caption on its own shaft');
  }
  for (const route of routes) {
    for (const card of grid.boxes.values()) assert.ok(!rectsOverlap(route.station, card, 16), 'reserve six units for a dot');
    for (const other of routes) {
      if (route === other) continue;
      for (const s of polylineSegments(other.points)) {
        if (s.start[0] === s.end[0]) assert.ok(segmentRectClearance(s, route.station) >= 10);
      }
    }
  }
});

test('a third arrival above a store leaves both captions centered on their own shafts', () => {
  const grid = tierGrid([['tray', 'daemon'], ['client', 'db']], 330, 144);
  const edges = [
    ['tray', 'db', 'Log data'], ['db', 'daemon', 'Use'], ['daemon', 'db', 'Save report'],
    ['tray', 'client', 'Start worker'], ['client', 'db', 'Save draft'],
  ].map(([from, to, label]) => ({ from, to, label }));
  const router = routeLayers(grid, edges, []);
  const arrival = polylineSegments(router.pathFor(edges[0]).points);
  for (const edge of edges.slice(1, 3)) {
    const { points, station } = router.pathFor(edge);
    assert.equal(points.length, 2);
    assert.equal(station.lx, points[0][0]);
    assert.ok(arrival.every(s => segmentRectClearance(s, station) >= 10));
  }
});

test('a horizontal bypass clears the top or bottom wall of a frame it enters', () => {
  const frames = [{ label: 'Services', wraps: ['peer', 'api'] }];
  const edge = { from: 'client', to: 'api', label: 'Start' };
  const row = ['client', 'peer', 'api'];
  // The next row supplies a closer track just below the bottom wall.
  for (const rows of [[row], [row, [null, 'store']]]) {
    const grid = tierGrid(rows, 330, 150);
    const [frame] = frameBounds(frames, grid.boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
    const { points } = routeLayers(grid, [edge], frames).pathFor(edge);
    const runs = polylineSegments(points).filter(s => s.start[1] === s.end[1]);
    assert.ok(runs.length && runs.every(s => segmentRectClearance(s, frame) >= 16));
  }
});

test('a shared frame uses a free inner lane instead of skimming the wall', () => {
  const grid = tierGrid([['first', 'peer'], ['middle'], ['last']], 330, 144);
  const frames = [{ label: 'Services', wraps: [...grid.boxes.keys()] }];
  const edge = { from: 'last', to: 'first' };
  const [frame] = frameBounds(frames, grid.boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  const { points } = routeLayers(grid, [edge], frames).pathFor(edge);
  for (const [x] of points) assert.ok(x >= frame.x + 16 && x <= frame.x + frame.width - 16);
});

test('a same-column bypass stays inside the frame even when a store connects to all three rows', () => {
  const grid = tierGrid([[null, 'read'], ['handler', 'write', 'store'], ['check', 'worker']], 330, 144);
  const frames = [{ label: 'Services', wraps: ['handler', 'worker', 'check', 'write', 'read'] }];
  const edges = [
    ['worker', 'read'], ['read', 'store'], ['write', 'store'], ['check', 'store'],
    ['handler', 'read'], ['handler', 'write'],
  ].map(([from, to]) => ({ from, to, label: 'Request' }));
  const [frame] = frameBounds(frames, grid.boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  const { points, station } = routeLayers(grid, edges, frames).pathFor(edges[0]);
  assert.ok(points.every(([x, y]) => rectContains(frame, { x, y, width: 0, height: 0 })));
  assert.ok(rectContains(frame, station));
});

test('an elbow can change ports to keep the service title at its left inset', () => {
  const grid = tierGrid([['caller', null, 'web'], ['disk', 'api', 'worker']], 330, 184);
  const frames = [
    { label: 'Clients', wraps: ['caller', 'web'] }, { label: 'Storage', wraps: ['disk'] },
    { label: 'Services', wraps: ['api', 'worker'] },
  ];
  const edge = { from: 'caller', to: 'api', label: 'Read' };
  const { points } = routeLayers(grid, [edge], frames).pathFor(edge);
  const bounds = frameBounds(frames, grid.boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  const title = measureBoundaryTitle(bounds[2], 9);
  assert.equal(points.length, 3);
  assert.ok(polylineSegments(points).every(s => segmentRectClearance(s, title) >= 16));
});

test('opposite one-way captions share the open strip outside a service frame', async t => {
  const { cards, boundaries: [frame], labels } = await layout(t, [
    ['frontend', ['web', 'cli']], ['backend', ['api', 'rpc', 'auth', 'core'], 'Services'],
    ['database', ['data', 'logs']],
  ], [
    ['web', 'api'], ['cli', 'rpc'], ['api', 'auth'], ['rpc', 'auth'],
    ['api', 'core'], ['rpc', 'core'], ['auth', 'logs'], ['core', 'data'],
  ], ['Load', 'POST /mcp', 'Verify', 'Allow', 'Query', 'Call', 'Find', 'Read tasks']);
  for (const [pill, card] of [[labels.at(-1), cards.data], [labels[1], cards.cli]]) {
    const gap = pill.x - frame.x - frame.width;
    assert.ok(gap >= 12, pill.text);
    assert.ok(Math.abs(gap - (card.x - pill.x - pill.width)) <= 1, pill.text);
  }
});

test('a vertical caption on an elbow uses the space between frame rims', () => {
  const grid = tierGrid([['web', null, 'bot'], ['front', 'api']], 292, 184);
  const frames = [{ label: 'Clients', wraps: ['web', 'bot'] }, { label: 'Services', wraps: ['front', 'api'] }];
  const edge = { from: 'api', to: 'web', label: 'Load data' };
  const { station } = routeLayers(grid, [edge], frames).pathFor(edge);
  const [upper, lower] = frameBounds(frames, grid.boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  assert.ok(station.y - upper.y - upper.height >= 16);
  assert.ok(lower.y - station.y - station.height >= 16);
});

test('a caption between a rounded elbow and a frame clears the curved part of its own shaft', () => {
  const grid = tierGrid([['client', 'db'], ['worker', 'service']], 330, 184);
  const frames = [{ label: 'Local', wraps: ['client', 'db'] }, { label: 'Remote', wraps: ['worker', 'service'] }];
  const edges = [
    { from: 'client', to: 'db', label: 'Internal connection' },
    { from: 'client', to: 'worker', label: '隐私检查后请求' },
    { from: 'worker', to: 'client', label: '匹配建议' },
    { from: 'client', to: 'service', label: '批准后建单或评论' },
  ];
  const { points, station } = routeLayers(grid, edges, frames).pathFor(edges.at(-1));
  for (const corner of points.slice(1, -1)) {
    assert.ok(segmentRectClearance({ start: corner, end: corner }, station) >= 16);
  }
  const [, lower] = frameBounds(frames, grid.boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  assert.ok(lower.y - station.y - station.height >= 8);
});

test('a shared store stays accessible from the clients without crossing the service frame', async t => {
  const emphasis = { variant: 'emphasis' };
  const { connections, boundaries: [, services] } = await layout(t, [
    ['frontend', ['desk', 'tool'], 'Clients'], ['backend', ['api', 'jobs', 'events'], 'Services'],
    ['database', ['files'], 'Storage'], ['external', ['repo', 'worker', 'shell'], 'Tools'],
  ], [
    ['desk', 'api', emphasis], ['desk', 'jobs'], ['tool', 'api'], ['tool', 'files'], ['tool', 'jobs'],
    ['api', 'repo'], ['api', 'files', emphasis], ['api', 'events'], ['events', 'desk'],
    ['jobs', 'worker'], ['jobs', 'shell'],
  ], ['Update', 'Launch', 'Query', 'Write', 'Run', 'Prepare', 'Read', 'Notify', 'Refresh', 'Fetch', 'Open']);
  const write = connections.find(c => c.from === 'tool' && c.to === 'files');
  assert.ok(polylineSegments(write.points).every(s => !segmentIntersectsRect(s, services)));
  assert.deepEqual(measuredCrossingPairs(connections.map(c => ({ relation: c, d: connectorPath(c.points) }))), []);
  assert.ok(connections.reduce((sum, c) => sum + c.points.length - 2, 0) <= connections.length);
});

test('a branching service frame leaves room for independent dependencies and the legend on screen', async t => {
  const emphasis = { variant: 'emphasis' };
  const { cards, components, boundaries: [clients, services], connections, viewBox } = await layout(t, [
    ['frontend', ['desk', 'sync'], 'Clients'],
    ['backend', ['api', 'dispatch', 'events', 'local', 'worker'], 'Runtime'],
    ['database', ['files'], 'Storage'], ['external', ['repo', 'shell'], 'Tools'],
  ], [
    ['desk', 'sync', emphasis], ['sync', 'api', emphasis], ['api', 'files', emphasis],
    ['files', 'events'], ['api', 'events'], ['events', 'sync'], ['api', 'repo'], ['desk', 'api'],
    ['desk', 'dispatch', emphasis], ['dispatch', 'local'], ['dispatch', 'worker'],
    ['worker', 'shell'], ['worker', 'api'],
  ], ['Change', 'Sync data', 'Save version', 'Refresh', 'Notify', 'Push', 'Create', 'Prepare', 'Start', 'Local', 'Run', 'Execute', 'Merge']);
  assert.ok(new Set(components.map(c => c.y)).size <= 4);
  assert.ok(new Set(services.wraps.map(id => cards[id].y)).size <= 2);
  assert.ok(viewBox[1] <= 900 - 160, 'reserve desktop space for the viewer around the drawing and legend');
  const sync = connections.find(c => c.from === 'sync' && c.to === 'api');
  for (const { start, end } of polylineSegments(sync.points)) {
    if (start[1] === end[1]) assert.ok(Math.abs(start[1] - clients.y - clients.height) >= 8);
  }
  assert.deepEqual(measuredCrossingPairs(connections.map(c => ({ relation: c, d: connectorPath(c.points) }))), []);
});

test('independent sink frames share the tier below a branching runtime without a crossing', async t => {
  const main = { variant: 'emphasis' };
  const { boundaries: [, runtime, storage, tools], connections, viewBox } = await layout(t, [
    ['frontend', ['desk', 'sync'], 'Clients'],
    ['backend', ['api', 'run', 'hub', 'local', 'pty'], 'Runtime'],
    ['database', ['store'], 'Storage'], ['external', ['repo', 'cli'], 'Tools'],
  ], [
    ['desk', 'api'], ['api', 'repo'], ['desk', 'run', main], ['run', 'local', main], ['run', 'pty'],
    ['pty', 'cli'], ['sync', 'api', main], ['api', 'store', main], ['api', 'hub'], ['hub', 'sync'], ['desk', 'sync'],
  ], ['准备工作树', '按需创建', '启动会话', '原生模式', '可用命令', '启动进程', '读写状态', '校验后写入', '保存成功', '更新快照', '看板变更']);
  assert.equal(storage.y, tools.y);
  assert.ok(storage.y > runtime.y + runtime.height && !rectsOverlap(storage, tools));
  assert.ok(viewBox[1] <= 820 - 160);
  assert.deepEqual(measuredCrossingPairs(connections.map(c => ({ relation: c, d: connectorPath(c.points) }))), []);
});

async function layoutInOrders(t, groups, links, { shuffle = false, crossings = 0 } = {}) {
  const first = await layout(t, groups, links, ['Request']);
  for (const frame of first.boundaries) for (const card of first.components) {
    if (frame.wraps.includes(card.id)) assert.ok(rectContains(frame, card));
    else assert.ok(!rectsOverlap(frame, card), frame.label + ' overlaps ' + card.id);
  }
  const orders = [items => [...items].reverse()];
  if (shuffle) orders.push(items => [...items.filter((_, i) => i % 2), ...items.filter((_, i) => !(i % 2))]);
  for (const order of orders) {
    const reordered = await layout(t, order(groups).map(([type, ids, ...rest]) =>
      [type, order(ids), ...rest]), order(links), ['Request']);
    assert.deepEqual(reordered.viewBox, first.viewBox);
    assert.deepEqual(reordered.cards, first.cards);
    assert.deepEqual(reordered.connections, order(first.connections));
    for (const frame of reordered.boundaries) {
      const original = first.boundaries.find(b => b.label === frame.label);
      assert.deepEqual(frame, { ...original, wraps: order(original.wraps) });
    }
  }
  const { pairs, count } = routeCrossings(first.connections);
  assert.equal(count, crossings);
  return { ...first, pairs };
}

test('the longer highlighted branch reads across the top even when a shorter fork comes first', async t => {
  const main = { variant: 'emphasis' };
  const { cards } = await layoutInOrders(t, [
    ['frontend', ['client']], ['backend', ['fetch', 'sync', 'model', 'plan', 'check', 'apply', 'target']],
    ['database', ['logs', 'state', 'store'], 'Records'],
  ], [
    ['client', 'fetch', main], ['fetch', 'sync', main], ['sync', 'store'], ['fetch', 'model'],
    ['client', 'plan', main], ['plan', 'check', main], ['check', 'apply', main], ['apply', 'target'],
    ['apply', 'logs', main], ['apply', 'state', main], ['apply', 'store'], ['target', 'fetch'],
  ]);
  const path = [cards.client, cards.plan, cards.check, cards.apply];
  assert.ok(path.slice(1).every((n, i) => n.y === cards.client.y && n.x > path[i].x));
  assert.ok(cards.fetch.y > cards.client.y);
});

function sharedServiceFixture() {
  const main = { variant: 'emphasis' };
  const groups = [
    ['frontend', ['source', 'client', 'agent']], ['backend', ['api', 'jobs', 'check', 'save', 'read'], 'Services'],
    ['database', ['ledger']],
  ];
  const links = [
    ['source', 'client'], ['client', 'api', main], ['api', 'client'], ['agent', 'jobs'], ['jobs', 'agent'],
    ['api', 'check'], ['jobs', 'check'], ['check', 'ledger'], ['api', 'save', main], ['jobs', 'save'],
    ['save', 'ledger', main], ['api', 'read'], ['jobs', 'read'], ['read', 'ledger'],
  ];
  return { groups, links };
}

test('two handlers keep their shared service links inside the frame and the crossover off the main path', async t => {
  const { groups, links } = sharedServiceFixture();
  const { cards, connections, boundaries: [frame], pairs } = await layoutInOrders(t, groups, links,
    { shuffle: true, crossings: 1 });
  assert.ok(cards.source.x < cards.api.x && cards.client.x < cards.api.x);
  assert.ok(cards.api.x < cards.save.x && cards.save.x < cards.ledger.x);
  assert.ok(connections.every(c => c.points.length <= 4));
  for (const { from, to, points, labelAt } of connections) {
    if (!frame.wraps.includes(from) || !frame.wraps.includes(to)) continue;
    if (from === 'jobs') assert.equal(points.length, 2);
    assert.ok([...points, labelAt].every(([x, y]) => rectContains(frame, { x, y, width: 0, height: 0 })),
      from + ' to ' + to + ' leaves the frame');
  }
  // The handlers and ledger face three shared services, forming K3,3.
  const [[a, b]] = pairs;
  assert.ok([a, b].some(c => c.to === 'ledger'));
  assert.ok([a, b].every(c => c.variant !== 'emphasis'));
});

test('wrapped captions on shared services keep the single unavoidable crossing', async t => {
  const { groups, links } = sharedServiceFixture();
  const { connections } = await layout(t, groups, links, [Array(6).fill('Request').join(' ')]);
  const { count } = routeCrossings(connections);
  assert.ok(count <= 1, `expected at most one crossing, got ${count}`);
});

test('a feeder precedes the highlighted request across a frame despite replies at both ends', async t => {
  const main = { variant: 'emphasis' };
  const { cards, boundaries: [frame] } = await layoutInOrders(t, [
    ['frontend', ['source', 'client', 'bot']], ['backend', ['api', 'jobs', 'check', 'save'], 'Services'],
    ['database', ['ledger']],
  ], [
    ['source', 'client'], ['api', 'client'], ['client', 'api', main], ['bot', 'jobs'], ['jobs', 'bot'],
    ['api', 'check'], ['jobs', 'check'], ['check', 'ledger'], ['api', 'save', main], ['jobs', 'save'],
    ['ledger', 'save'], ['save', 'ledger', main],
  ], { shuffle: true });
  assert.ok(cards.source.x < frame.x && cards.client.x < frame.x && cards.ledger.x > frame.x + frame.width);
  assert.ok(cards.api.x < cards.save.x && cards.source.y <= cards.client.y);
});

test('two subscribers reach the same dispatcher without wrapping around the event store', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, boundaries: [service] } = await layout(t, [
    ['frontend', ['web', 'shell']], ['backend', ['server', 'route', 'guard', 'events'], 'Service'],
    ['backend', ['worker', 'adapter', 'plugin', 'sandbox'], 'Execution'], ['external', ['store', 'target']],
  ], [
    ['web', 'server', main], ['shell', 'server'], ['server', 'route', main], ['route', 'worker', main],
    ['worker', 'adapter', main], ['worker', 'plugin'], ['adapter', 'target', main], ['plugin', 'target'],
    ['server', 'guard'], ['guard', 'server'], ['worker', 'sandbox'], ['worker', 'events'],
    ['events', 'store', main], ['events', 'web'], ['events', 'shell'],
  ], ['Request']);
  assertNoCrossings(connections);
  for (const client of [cards.web, cards.shell]) assert.ok(client.x + client.width < service.x);
  for (const edge of connections.filter(c => c.from === 'web' || c.from === 'shell' || c.from === 'events')) {
    assert.ok(edge.points.length <= 4, edge.from + ' to ' + edge.to);
  }
});

test('a fork spanning two terminal frames clears both inputs to the nearer sink', async t => {
  const main = { variant: 'emphasis' };
  const { boundaries, cards, connections, viewBox } = await layout(t, [
    ['frontend', ['state', 'view', 'list', 'ask'], 'Clients'], ['backend', ['api', 'join', 'fetch', 'poll'], 'Services'],
    ['database', ['cache', 'db'], 'Stores'], ['external', ['feed', 'model'], 'Upstreams'],
  ], [
    ['state', 'view', main], ['state', 'list'], ['state', 'ask'], ['view', 'api', main], ['list', 'api'],
    ['ask', 'fetch'], ['api', 'join', main], ['join', 'cache', main], ['join', 'db'], ['fetch', 'db'],
    ['fetch', 'model'], ['poll', 'cache'], ['poll', 'feed'], ['join', 'feed'],
  ], ['Request']);
  assertNoCrossings(connections);
  assert.ok(cards.api.x < cards.join.x);
  assert.ok(boundaries.every((b, i) => !i || b.y > boundaries[i - 1].y + boundaries[i - 1].height));
  assert.ok(viewBox[0] > viewBox[1] && viewBox[1] <= readingArea.height);
});

test('a long entry beside a frame descends from its source through a merge', async t => {
  const main = { variant: 'emphasis' };
  const { cards, components, connections, viewBox } = await layout(t, [
    ['frontend', ['hook', 'client']], ['external', ['input', 'history', 'worker']],
    ['backend', ['decode', 'merge', 'describe', 'find', 'query']], ['database', ['report', 'edges', 'notes'], 'Records'],
  ], [
    ['hook', 'client', main], ['client', 'decode', main], ['input', 'decode'], ['decode', 'merge', main],
    ['history', 'merge', main], ['merge', 'report', main], ['merge', 'edges'], ['report', 'find'], ['history', 'find'],
    ['client', 'describe'], ['report', 'describe', main], ['describe', 'worker'], ['describe', 'notes', main],
    ['notes', 'query', main],
  ], ['Request']);
  assertNoCrossings(connections);
  const path = [cards.hook, cards.client, cards.decode, cards.merge];
  assert.equal(cards.hook.y, Math.min(...components.map(c => c.y)));
  assert.ok(path.slice(1).every((c, i) => c.y > path[i].y));
  assert.ok(connections.find(c => c.from === 'input').points.length <= 4);
  assert.ok(viewBox[1] <= readingArea.height);
});

test('a gateway shared by framed clients stays near its dependency and both callers', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, viewBox } = await layout(t, [
    ['frontend', ['shell', 'web'], 'Clients'], ['backend', ['gateway', 'tools']],
    ['backend', ['direct', 'batch', 'child', 'guard'], 'Tasks'], ['external', ['provider', 'log', 'sessions']],
  ], [
    ['shell', 'gateway', main], ['web', 'gateway', main], ['web', 'sessions'], ['gateway', 'tools', main],
    ['gateway', 'provider'], ['tools', 'direct'], ['tools', 'batch', main], ['direct', 'child'],
    ['batch', 'child', main], ['guard', 'child'], ['child', 'provider'], ['batch', 'log'], ['log', 'batch'],
  ], ['Request']);
  assertNoCrossings(connections);
  assert.ok(cards.web.x < cards.gateway.x && cards.shell.x < cards.gateway.x);
  assert.ok(cards.provider.x > cards.gateway.x && cards.provider.x - cards.gateway.x < viewBox[0] / 2);
  assert.ok(connections.filter(c => c.to === 'gateway').every(c => c.points.every(([, y]) => y >= cards.gateway.y)));
});

test('request traffic ranks the service above the busier worker despite replies to both clients', async t => {
  const main = { variant: 'emphasis' };
  const { boundaries, viewBox } = await layoutInOrders(t, [
    ['frontend', ['console', 'web'], 'Callers'], ['backend', ['runner', 'policy', 'sandbox'], 'Workers'],
    ['backend', ['events', 'service', 'data'], 'Sessions'], ['backend', ['native', 'pool', 'plugin'], 'Runtime'],
    ['external', ['tool', 'model']],
  ], [
    ['console', 'service', main], ['web', 'service'], ['service', 'runner', main], ['runner', 'policy', main],
    ['policy', 'pool', main], ['policy', 'sandbox'], ['sandbox', 'native'], ['pool', 'native'], ['pool', 'plugin', main],
    ['plugin', 'model', main], ['plugin', 'tool'], ['service', 'data'], ['runner', 'events'],
    ['events', 'web'], ['events', 'console'],
  ]);
  const [clients, workers, sessions, runtime] = boundaries;
  assert.ok(clients.y + clients.height < sessions.y && sessions.y + sessions.height < workers.y);
  assert.ok(workers.y + workers.height < runtime.y && viewBox[1] <= readingArea.height);
});

function relayFixture() {
  const main = { variant: 'emphasis' };
  const groups = [
    ['frontend', ['command', 'client', 'server'], 'Entry'], ['backend', ['host', 'job', 'rules'], 'Runtime'],
    ['backend', ['session', 'guard'], 'Workers'], ['external', ['dispatcher', 'helper', 'log', 'model']],
  ];
  const links = [
    ['command', 'host'], ['client', 'server', main], ['server', 'host', main], ['host', 'job', main],
    ['rules', 'job'], ['job', 'dispatcher', main], ['job', 'helper'], ['dispatcher', 'log'],
    ['log', 'dispatcher'], ['helper', 'job'], ['dispatcher', 'session', main], ['helper', 'session'],
    ['guard', 'session'], ['session', 'model'],
  ];
  return { groups, links };
}

test('a relay replying to two caller frames reaches the worker without crossings', async t => {
  const { groups, links } = relayFixture();
  const calls = [...links, ['server', 'helper'], ['helper', 'server']];
  for (const edges of [calls, [...calls, ['dispatcher', 'job']]]) {
    const { connections } = await layout(t, groups, edges, ['Request']);
    assert.equal(routeCrossings(connections).count, 0);
  }
});

test('a relay replying to one caller and forwarding to its neighbor fits at desktop reading size', async t => {
  const main = { variant: 'emphasis' };
  const { viewBox, connections } = await layout(t, [
    ['frontend', ['command', 'client', 'server'], 'Entry'],
    ['backend', ['host', 'job', 'rules'], 'Runtime'],
    ['backend', ['guard', 'worker', 'session'], 'Workers'],
    ['external', ['dispatcher', 'helper', 'log', 'model']],
  ], [
    ['command', 'host'], ['client', 'server', main], ['server', 'dispatcher', main],
    ['host', 'job'], ['job', 'dispatcher'], ['dispatcher', 'job'], ['dispatcher', 'rules', main],
    ['host', 'guard'], ['job', 'worker'], ['rules', 'session', main],
    ['guard', 'log'], ['worker', 'helper'], ['session', 'model'], ['session', 'worker'],
  ], ['Request']);
  const height = readingHeight(viewBox);
  assert.ok(height <= 740, `projected reading height: ${height}px`);
  assertNoCrossings(connections);
});

test('loose relays between frames can reach the same worker without crossing the dispatch path', async t => {
  const main = { variant: 'emphasis' };
  const { groups, links } = relayFixture();
  const { cards, boundaries: [entry, runtime, workers] } = await layoutInOrders(t, groups,
    [...links, ['dispatcher', 'job']], { shuffle: true });
  assert.ok(entry.y + entry.height < runtime.y);
  for (const relay of [cards.dispatcher, cards.helper]) {
    assert.ok(runtime.y + runtime.height < relay.y && relay.y + relay.height < workers.y);
  }

  // A single unframed relay feeding two downstream frames reuses one relay row
  // instead of exceeding the four-row landscape budget across three frames.
  const shared = await layout(t, [
    ['frontend', ['c1', 'c2', 'c3'], 'Entry'],
    ['backend', ['w1', 'w2'], 'Runtime'],
    ['external', ['t1', 't2', 't3', 't4'], 'Tools'],
    ['backend', ['relay']],
  ], [
    ['c1', 'relay', main], ['relay', 'w1', main], ['relay', 't1', main],
    ['c2', 'w2'], ['w1', 't2'], ['w2', 't3'], ['c3', 't4'],
  ], ['Request']);
  assertNoCrossings(shared.connections);
  const [sharedEntry, sharedRuntime, sharedTools] = shared.boundaries;
  assert.ok(sharedEntry.y + sharedEntry.height < shared.cards.relay.y
    && shared.cards.relay.y + shared.cards.relay.height < sharedRuntime.y
    && sharedRuntime.y + sharedRuntime.height < sharedTools.y);
});

async function compactEntry(t, groups, links) {
  const first = await layoutInOrders(t, groups, links, { shuffle: true });
  const { cards, components, connections, boundaries, viewBox } = first;
  assert.ok(viewBox[0] <= 1440 && viewBox[1] <= readingArea.height, viewBox.join(' × '));
  const center = c => c.y + c.height / 2;
  const tiers = new Set(components.map(center));
  assert.ok(tiers.size <= 4);
  const [entry] = groups[0][1];
  assert.equal(center(cards[entry]), Math.min(...tiers));
  for (const frame of boundaries) for (const { from, to, points } of connections) {
    const inside = frame.wraps.includes(from);
    if (inside !== frame.wraps.includes(to)) continue;
    const clear = inside
      ? points.every(([x, y]) => rectContains(frame, { x, y, width: 0, height: 0 }))
      : polylineSegments(points).every(s => !segmentIntersectsRect(s, frame));
    assert.ok(clear, from + ' to ' + to + ' crosses ' + frame.label);
  }
  await assertOpaqueIdInvariance(t, groups, links, first);
  return first;
}

// Change the opaque ids independently of visible text and declaration order.
async function assertOpaqueIdInvariance(t, groups, links, first) {
  const { components, connections, boundaries, viewBox } = first;
  const ids = new Map(components.map(({ id }, i) => [id, 'node' + String(components.length - i).padStart(2, '0')]));
  const renamed = await layout(t, groups, links, ['Request'], id => ids.get(id));
  assert.deepEqual(renamed.viewBox, viewBox);
  assert.deepEqual(renamed.components, components.map(c => ({ ...c, id: ids.get(c.id) })));
  assert.deepEqual(renamed.boundaries, boundaries.map(b => ({ ...b, wraps: b.wraps.map(id => ids.get(id)) })));
  assert.deepEqual(renamed.labels, first.labels);
  assert.deepEqual(renamed.connections, connections.map(e => ({ ...e, from: ids.get(e.from), to: ids.get(e.to) })));
}

function assertForwardPath(cards, path) {
  for (const [i, id] of path.slice(1).entries()) {
    const a = cards[path[i]], b = cards[id];
    assert.ok(a.y < b.y || (a.y === b.y && a.x < b.x), a.id + ' to ' + b.id);
  }
}

test('independent source frames share the approach to a service tier and leave space for loose sinks', async t => {
  const main = { variant: 'emphasis' };
  const groups = [
    ['frontend', ['portal', 'viewer', 'stream', 'detail'], 'Clients'],
    ['backend', ['gateway', 'search', 'render', 'import'], 'Services'],
    ['database', ['cache', 'index'], 'Stores'], ['external', ['catalog', 'feed'], 'Inputs'],
    ['external', ['preview']],
  ];
  const links = [
    ['portal', 'viewer', main], ['portal', 'stream', main], ['viewer', 'detail'],
    ['viewer', 'gateway'], ['stream', 'gateway', main], ['detail', 'gateway'],
    ['gateway', 'render'], ['render', 'preview'], ['gateway', 'search', main],
    ['catalog', 'search'], ['feed', 'import'], ['import', 'cache'],
    ['search', 'index'], ['search', 'cache', main],
  ];
  const { cards, connections, boundaries: [clients, services, stores, inputs] } = await compactEntry(t, groups, links);
  assert.ok(inputs.y < clients.y + clients.height && clients.y < inputs.y + inputs.height);
  assert.ok(inputs.y + inputs.height <= services.y);
  for (const { from, points } of connections) {
    if (!inputs.wraps.includes(from)) continue;
    assert.equal(points.length, 2);
    assert.ok(points[1][1] - points[0][1] <= cards[from].width);
  }
  assert.ok(cards.preview.y >= stores.y && cards.preview.y + cards.preview.height <= stores.y + stores.height);
  assertForwardPath(cards, ['portal', 'stream', 'gateway', 'search', 'cache']);

  const mixed = await layout(t, [...groups, ['external', ['upload']]], [...links, ['upload', 'import']], ['Request']);
  assert.equal(new Set(mixed.components.map(c => c.y + c.height / 2)).size, 4, mixed.viewBox.join(' × '));
  assertNoCrossings(mixed.connections);
  assert.equal(mixed.cards.upload.y, mixed.cards.feed.y);
  assert.ok(mixed.cards.upload.y < mixed.cards.import.y);
  assert.equal(mixed.cards.preview.y, mixed.cards.cache.y);
});

test('a highlighted fork keeps its entry on the left and the publishing path facing its destinations', async t => {
  const main = { variant: 'emphasis' };
  const destinations = ['east', 'west', 'north'];
  const path = ['editor', 'load', 'draft', 'check', 'publish'];
  const { cards, components, connections, labels, boundaries: [targets, records] } = await compactEntry(t, [
    ['frontend', ['editor']], ['backend', [...path.slice(1), 'catalog']],
    ['external', destinations, 'Destinations'], ['database', ['log', 'state'], 'Records'],
  ], [
    ...path.slice(1).map((id, i) => [path[i], id, main]),
    ['load', 'catalog', main], ['catalog', 'state'], ['publish', 'state', main], ['publish', 'log'],
    ...destinations.map(id => ['publish', id, main]),
  ]);
  assert.equal(cards.editor.x, Math.min(...components.map(c => c.x)));
  assertForwardPath(cards, path);
  assert.ok(path.slice(1).every((id, i) => cards[id].x >= cards[path[i]].x));
  assert.ok(targets.x > cards.publish.x + cards.publish.width);
  const write = labels[connections.findIndex(e => e.from === 'publish' && e.to === 'state')];
  assert.ok(!rectsOverlap(write, records, 12));
});

test('a private leaf and an external relay can flank a service frame without crossing their routes', async t => {
  const main = { variant: 'emphasis' };
  const { components, cards, boundaries: [runtime] } = await compactEntry(t, [
    ['external', ['batch', 'export', 'worker']], ['frontend', ['board']],
    ['backend', ['edit', 'run', 'local', 'remote', 'updates'], 'Runtime'], ['database', ['archive']],
  ], [
    ['board', 'edit', main], ['edit', 'archive', main], ['edit', 'export'],
    ['board', 'run', main], ['batch', 'run'], ['run', 'local', main], ['run', 'remote'],
    ['remote', 'worker'], ['edit', 'updates'], ['archive', 'updates'],
    ['local', 'updates'], ['remote', 'updates'], ['updates', 'board'],
  ]);
  assert.ok(new Set(components.map(c => c.y + c.height / 2)).size <= 3);
  assert.ok(cards.board.x < runtime.x);
  assert.ok(cards.export.x < runtime.x && runtime.x + runtime.width < cards.archive.x);
});

test('a shared side service and settings source fit beside a multi-row processing frame', async t => {
  const main = { variant: 'emphasis' };
  const { cards, components } = await compactEntry(t, [
    ['external', ['user', 'open']], ['frontend', ['editor'], 'Settings'], ['database', ['config']],
    ['frontend', ['icon'], 'Icon service'],
    ['backend', ['start', 'stream_reader', 'select', 'parse', 'binary', 'draw', 'error'], 'Processing', 'File metadata · Type'],
  ], [
    ['user', 'open', main], ['open', 'start', main], ['open', 'icon'],
    ['editor', 'config'], ['config', 'start'], ['config', 'icon'],
    ['start', 'stream_reader', main], ['stream_reader', 'select', main], ['select', 'parse', main],
    ['select', 'binary'], ['select', 'error'], ['parse', 'draw', main], ['binary', 'draw'],
    ['parse', 'error'], ['draw', 'open'],
  ]);
  assertForwardPath(cards, ['user', 'open', 'start', 'stream_reader', 'select', 'parse', 'draw']);
  assert.ok(components.every(c => c.height === cards.user.height));
});

test('callers sharing an event stream stay together above the service that answers them', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, components, boundaries: [service], viewBox } = await layout(t, [
    ['frontend', ['shell', 'desk']], ['backend', ['api', 'check', 'events'], 'Control'],
    ['backend', ['run', 'select', 'local', 'driver', 'box'], 'Execution', 'CSV · JSON · Plain text'],
    ['database', ['store']], ['external', ['provider']],
  ], [
    ['shell', 'api', main], ['desk', 'api'], ['api', 'check'], ['check', 'events'], ['api', 'store'],
    ['api', 'run', main], ['run', 'select', main], ['select', 'local'], ['select', 'driver', main],
    ['driver', 'box'], ['driver', 'provider', main], ['run', 'events'], ['events', 'desk'], ['events', 'shell'],
  ], ['Request']);
  assert.equal(cards.desk.y, cards.shell.y);
  assert.ok(cards.shell.y + cards.shell.height < service.y);
  assert.ok(components.every(c => c.height === cards.shell.height && c.y >= cards.shell.y));
  assert.ok(viewBox[1] <= readingArea.height);
  assertNoCrossings(connections);
  for (const { points } of connections.slice(0, 2)) assert.ok(points.every(([, y]) => y <= cards.api.y));
});

test('framed clients reach both shared handlers and their common store without a crossover', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, labels, viewBox } = await layout(t, [
    ['frontend', ['web', 'tool'], 'Clients'], ['backend', ['api', 'rpc', 'check', 'write'], 'Server'],
    ['database', ['data']],
  ], [
    ['web', 'api', main], ['tool', 'rpc'], ['api', 'check'], ['rpc', 'check'],
    ['api', 'write', main], ['rpc', 'write'], ['check', 'data'], ['write', 'data', main],
  ]);
  assertNoCrossings(connections);
  assertForwardPath(cards, ['web', 'api', 'write', 'data']);
  assert.ok(viewBox[0] <= 1440 && viewBox[1] <= readingArea.height);
  assert.ok(labels.every((a, i) => labels.slice(i + 1).every(b => !rectsOverlap(a, b, 10))));
});

test('a terminal fan faces its writer even when the writer feeds back into another frame', async t => {
  const main = { variant: 'emphasis' };
  const sinks = ['local', 'shared', 'remote'];
  const { cards, connections, boundaries: [, frame] } = await layout(t, [
    ['frontend', ['user']], ['backend', ['scan', 'index', 'plan', 'check', 'apply']],
    ['database', ['state', 'log'], 'Records'], ['external', sinks, 'Destinations'],
  ], [
    ['user', 'scan'], ['scan', 'index'], ['index', 'state'], ['user', 'plan', main],
    ['plan', 'check', main], ['state', 'check'], ['check', 'apply', main], ['apply', 'state', main],
    ['apply', 'log'], ...sinks.map(id => ['apply', id]),
  ], ['Request']);
  assertNoCrossings(connections);
  const row = sinks.every(id => cards[id].y === cards.local.y);
  assert.ok(row || sinks.every(id => cards[id].x === cards.local.x));
  assertForwardPath(cards, ['user', 'plan', 'check', 'apply']);
  for (const { points } of connections.slice(-sinks.length)) {
    assert.ok(points.length <= 4 && points.every(([, y]) => y <= frame.y + frame.height));
  }
});

test('tied terminal frames leave a compact row for the writer with a return', async t => {
  const main = { variant: 'emphasis' };
  // Declare the first fan first, but let the second sort ahead of it by ID.
  const first = ['z0', 'z1', 'z2'], second = ['a0', 'a1', 'a2'];
  const { cards, connections, viewBox, boundaries: [branch, terminal] } = await layout(t, [
    ['backend', ['user', 'first', 'second', 'record'], undefined, ''],
    ['external', first, 'First destinations', ''], ['external', second, 'Second destinations', ''],
  ], [
    ['user', 'first', main], ['first', 'second', main], ['second', 'record', main], ['record', 'second'],
    ...first.map(id => ['first', id]), ...second.map(id => ['second', id]),
  ], ['Records'], id => id === 'record' ? 'db' : id);
  assert.ok(terminal.y > branch.y + branch.height, viewBox.join(' × '));
  assert.ok(first.every(id => cards[id].x === cards.z0.x));
  assert.ok(second.every(id => cards[id].y === cards.a0.y && cards[id].y > cards.second.y));
  assertNoCrossings(connections);
});

test('an infeasible terminal row keeps the fallback layout stable under opaque ID changes', async t => {
  const main = { variant: 'emphasis' };
  const steps = Array.from({ length: 10 }, (_, i) => 'p' + i);
  const path = ['client', ...steps, 'store'];
  const sinks = ['d0', 'd1', 'd2'];
  const groups = [
    ['frontend', ['client']], ['backend', steps], ['database', ['store'], 'Records'],
    ['external', sinks, 'Destinations'],
  ];
  const links = [
    ...path.slice(1).map((id, i) => [path[i], id, main]), ['store', 'p5'],
    ...sinks.map(id => ['p9', id]),
  ];
  const original = await layout(t, groups, links, ['Request']);
  await assertOpaqueIdInvariance(t, groups, links, original);
});

test('a framed pipeline stays in order when its last stage fans out and writes back to a shared store', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, boundaries: [pipeline], viewBox } = await layoutInOrders(t, [
    ['frontend', ['shell']], ['external', ['upload']], ['backend', ['build', 'read', 'plan'], 'Pipeline'],
    ['database', ['data', 'log'], 'Records'], ['external', ['cdn', 'cloud', 'mirror'], 'Mirrors'],
  ], [
    ['shell', 'read', main], ['upload', 'read'], ['read', 'plan', main], ['read', 'data'],
    ['plan', 'build', main], ['build', 'log', main], ['build', 'data', main], ['data', 'build'],
    ['build', 'cdn', main], ['build', 'cloud'], ['build', 'mirror'],
  ]);
  assert.ok(cards.read.x < cards.plan.x && cards.plan.x < cards.build.x);
  for (const { from, to, points } of connections) {
    if (pipeline.wraps.includes(from) && pipeline.wraps.includes(to)) {
      assert.ok(points.every(([x, y]) => rectContains(pipeline, { x, y, width: 0, height: 0 })));
    }
  }
  assert.ok(viewBox[0] <= 1440 && viewBox[1] <= readingArea.height);
});

test('a pipeline with two four-card sibling frames fits the desktop reading area', async t => {
  const main = { variant: 'emphasis' };
  const { viewBox } = await layout(t, [
    ['frontend', ['shell']], ['external', ['upload']],
    ['backend', ['read', 'plan', 'check', 'build'], 'Pipeline'],
    ['database', ['store', 'log', 'index', 'db'], 'Records'],
    ['external', ['east', 'west', 'north', 'south'], 'Mirrors'],
  ], [
    ['shell', 'read', main], ['upload', 'read'], ['read', 'plan', main], ['plan', 'check', main], ['check', 'build', main],
    ['build', 'store'], ['store', 'log'], ['log', 'index'], ['index', 'db'],
    ['build', 'east'], ['east', 'west'], ['west', 'north'], ['north', 'south'], ['build', 'south'],
  ], ['Request']);
  const height = readingHeight(viewBox);
  assert.ok(height <= readingArea.height, `projected reading height: ${height}px`);
});

test('a parallel caller branch rejoins beside a compact service frame without wrapping around storage', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, boundaries: [service, storage], labels } = await layout(t, [
    ['frontend', ['app', 'web']], ['backend', ['job', 'pool'], 'Service'],
    ['backend', ['client', 'daemon', 'bridge']], ['external', ['chip']],
    ['database', ['save', 'disk'], 'Storage'],
  ], [
    ['app', 'job', main], ['web', 'job'], ['app', 'client'], ['client', 'daemon'], ['daemon', 'bridge'],
    ['job', 'pool', main], ['pool', 'bridge', main], ['bridge', 'chip', main], ['chip', 'bridge'],
    ['bridge', 'pool'], ['pool', 'save'], ['save', 'disk'],
  ], ['Request']);
  assertNoCrossings(connections);
  assert.ok(cards.job.x < cards.pool.x && cards.pool.x - cards.job.x < 2 * cards.job.width,
    'no empty column inside the service frame');
  for (const { from, to, points } of connections) {
    if (from !== 'daemon' && to !== 'daemon') continue;
    assert.ok(points.length <= 3, from + ' to ' + to);
    assert.ok(Math.abs(cards[from].x - cards[to].x) < 2 * cards[from].width, from + ' to ' + to);
  }
  const write = labels[connections.findIndex(e => e.to === 'save')];
  assert.ok(!rectsOverlap(write, service, 12) && !rectsOverlap(write, storage, 12));
});

test('a request and reply stay beside their sole partner when a framed stage calls out and rejoins', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections } = await layout(t, [
    ['frontend', ['app', 'page']], ['database', ['files']], ['external', ['peer']],
    ['backend', ['watch', 'read', 'aggregate'], 'Analysis'], ['backend', ['test', 'vault'], 'Verification'],
  ], [
    ['app', 'watch', main], ['files', 'watch'], ['watch', 'read', main], ['read', 'test', main],
    ['read', 'aggregate'], ['test', 'vault'], ['test', 'peer'], ['peer', 'test'],
    ['test', 'aggregate', main], ['aggregate', 'page', main],
  ], ['Request']);
  assertNoCrossings(connections);
  for (const { points } of connections.filter(e => e.from === 'peer' || e.to === 'peer')) {
    assert.equal(points.length, 2);
    const [[x, y], [u, v]] = points;
    assert.ok(Math.hypot(u - x, v - y) <= cards.test.width, 'the private peer should be one gutter away');
  }
  for (const { from, to, points } of connections.filter(e => e.variant === 'emphasis')) {
    assert.ok(points.length <= 3, from + ' to ' + to);
  }
});

test('a separately framed input leaves the leading fork and its continuation facing forward', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, viewBox } = await layout(t, [
    ['frontend', ['start', 'map', 'list', 'detail'], 'Workspace'],
    ['backend', ['api', 'query', 'worker'], 'Services'], ['external', ['source'], 'Provider'],
    ['database', ['cache', 'store'], 'Records'],
  ], [
    ['start', 'map', main], ['start', 'list', main], ['map', 'detail'], ['list', 'api', main],
    ['detail', 'query'], ['api', 'cache', main], ['worker', 'cache'], ['source', 'worker'],
    ['worker', 'store'], ['query', 'store'],
  ], ['Request']);
  assertNoCrossings(connections);
  assertForwardPath(cards, ['start', 'map', 'detail', 'query']);
  assertForwardPath(cards, ['start', 'list', 'api', 'cache']);
  assert.ok(viewBox[1] <= readingArea.height);
});

function serviceFeedback(t, replyTo) {
  const main = { variant: 'emphasis' };
  return compactEntry(t, [
    ['frontend', ['panel', 'bridge', 'settings'], 'Console'],
    ['backend', ['data', 'jobs', 'writer', 'reader'], 'Processing'],
    ['external', ['remote', 'export'], 'Partners'], ['backend', ['tool', 'proxy']],
  ], [
    ['panel', 'bridge', main], ['bridge', 'settings'], ['settings', 'data'], ['bridge', 'data', main],
    ['data', 'jobs', main], ['jobs', replyTo, main], ['bridge', 'writer', main], ['writer', 'data', main],
    ['writer', 'remote'], ['remote', 'writer'], ['jobs', 'remote'], ['writer', 'export'],
    ['tool', 'proxy'], ['proxy', 'reader'], ['reader', 'data'],
  ]);
}

test('a side input chain shares the entry tier above a reciprocal service pair', async t => {
  const { cards } = await serviceFeedback(t, 'data');
  assert.ok(cards.panel.y < cards.data.y && cards.data.y < cards.remote.y);
  assert.equal(cards.panel.y, cards.tool.y);
  assert.ok(cards.tool.x < cards.proxy.x && cards.proxy.y < cards.reader.y);
});

test('a highlighted three-service feedback cycle keeps a compact entry and its return arrow', async t => {
  const { cards, connections } = await serviceFeedback(t, 'writer');
  assertForwardPath(cards, ['panel', 'bridge', 'writer', 'data', 'jobs']);
  assert.equal(connections.find(e => e.from === 'jobs' && e.to === 'writer').variant, 'emphasis');
});

test('an independent updater reaches the service without crossing the main write or the provider frame', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections } = await compactEntry(t, [
    ['frontend', ['menu', 'map', 'list', 'detail'], 'Workspace'],
    ['backend', ['api', 'lookup', 'query'], 'Server'], ['external', ['feed', 'archive'], 'Providers'],
    ['backend', ['poller']], ['database', ['cache', 'store']], ['external', ['model']],
  ], [
    ['menu', 'map', main], ['menu', 'list', main], ['map', 'detail'], ['list', 'api', main],
    ['map', 'api'], ['detail', 'api'], ['api', 'lookup', main], ['lookup', 'cache', main],
    ['lookup', 'archive'], ['poller', 'feed'], ['poller', 'lookup'], ['poller', 'store'],
    ['api', 'query'], ['query', 'store'], ['query', 'model'],
  ]);
  assert.ok(cards.menu.x < cards.api.x || cards.menu.y < cards.api.y);
  assert.ok(connections.find(e => e.from === 'poller' && e.to === 'lookup').points.length <= 3);
});

test('a second input to a long entry chain leaves the main source on the left and the fan captions clear', async t => {
  const main = { variant: 'emphasis' };
  const path = ['shell', 'scan', 'plan', 'check', 'apply'];
  const { cards, components, labels, boundaries: [, records], connections } = await compactEntry(t, [
    ['frontend', ['shell']], ['backend', path.slice(1)], ['external', ['source']],
    ['external', ['live', 'stage', 'preview'], 'Environments'], ['database', ['audit', 'index'], 'Records'],
  ], [
    ...path.slice(1).map((id, i) => [path[i], id, main]), ['source', 'scan'],
    ['apply', 'live', main], ['apply', 'stage'], ['apply', 'preview'],
    ['apply', 'audit', main], ['apply', 'index', main], ['scan', 'index'],
  ]);
  assert.equal(cards.shell.x, Math.min(...components.map(c => c.x)));
  assert.ok(cards.shell.x < cards.apply.x);
  for (const [i, id] of path.slice(1).entries()) {
    assert.ok(cards[id].x >= cards[path[i]].x && cards[id].y >= cards[path[i]].y);
  }
  const caption = labels[connections.findIndex(e => e.from === 'apply' && e.to === 'index')];
  assert.ok(caption.y + caption.height + 8 <= records.y);
});

test('a source frame above a shared gateway keeps both sides of the downstream diamond moving forward', async t => {
  const main = { variant: 'emphasis' };
  const { cards, boundaries: [clients], connections } = await compactEntry(t, [
    ['frontend', ['terminal', 'web'], 'Clients'], ['backend', ['parent', 'router', 'job', 'workflow']],
    ['external', ['provider']], ['security', ['guard', 'child'], 'Sandbox'], ['database', ['disk', 'history']],
  ], [
    ['terminal', 'parent'], ['web', 'parent'], ['parent', 'provider'], ['parent', 'router', main],
    ['router', 'job'], ['router', 'workflow'], ['job', 'guard'], ['workflow', 'guard'],
    ['guard', 'child', main], ['workflow', 'disk'], ['child', 'history'],
  ]);
  assert.ok(clients.y + clients.height < cards.parent.y);
  for (const { from, to } of connections) {
    const a = cards[from], b = cards[to];
    assert.ok(b.y > a.y || (b.y === a.y && b.x > a.x), from + ' to ' + to);
  }
});

test('a captioned 13-step pipeline still fits the tighter four-row layout', async t => {
  const path = Array.from({ length: 13 }, (_, i) => 'n' + i);
  const links = path.slice(1).map((id, i) => [path[i], id, { variant: 'emphasis' }]);
  const { viewBox: [width, height], connections } = await layout(t, [['backend', path]], links, ['Request']);
  assertNoCrossings(connections);
  assert.ok(width <= readingArea.width && height <= 551, `expected compact columns, got ${width} × ${height}`);
});

function deepEntryPipeline() {
  const main = { variant: 'emphasis' };
  const path = ['user', 'start', 'inspect', 'resolve', 'plan', 'check', 'write'];
  const groups = [
    ['frontend', path.slice(0, 2)], ['backend', path.slice(2)],
    ['database', ['audit', 'state'], 'Records'], ['external', ['files', 'remote'], 'Destinations'],
  ];
  const links = [
    ...path.slice(1).map((id, i) => [path[i], id, main]),
    ['write', 'files'], ['write', 'remote'], ['write', 'audit', main], ['write', 'state', main],
  ];
  return { path, groups, links };
}

test('a deep entry path folds above its terminal frames without crossing or scrolling', async t => {
  const { path, groups, links } = deepEntryPipeline();
  const { cards, components, boundaries, viewBox: [width, height] } = await layoutInOrders(t, groups, links, { shuffle: true });
  assert.ok(width > height && height <= readingArea.height);
  assert.ok(new Set(components.map(c => c.y)).size <= 4);
  assert.ok(cards.user.x < cards.start.x && cards.user.y === cards.start.y);
  assert.ok(path.slice(1).every((id, i) => cards[id].y >= cards[path[i]].y));
  assert.ok(boundaries.every(frame => frame.y > cards.write.y + cards.write.height));
});

test('a seven-card pipeline with a second source reads forward within four tiers beside its terminal frames', async t => {
  const { path, groups, links } = deepEntryPipeline();
  const { cards, boundaries: [records, destinations] } = await compactEntry(t,
    [...groups, ['external', ['trigger']]], [...links, ['trigger', 'start']]);
  assertForwardPath(cards, path);
  assert.ok(!rectsOverlap(records, destinations));
});

test('a gateway with a singleton sink and seven other store callers fits in four rows', async t => {
  const main = { variant: 'emphasis' };
  const stores = ['s0', 's1', 's2', 's3'];
  const callers = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'];
  const { components, viewBox: [, height] } = await layout(t, [
    ['frontend', ['entry']], ['backend', ['gateway']], ['database', stores, 'Stores'],
    ['external', ['sink'], 'Sink'], ['frontend', callers],
  ], [
    ['entry', 'gateway', main], ['gateway', stores[0], main],
    ...stores.slice(1).map(id => ['gateway', id]), ['gateway', 'sink'],
    ...callers.map((id, i) => [id, stores[i % stores.length]]),
  ], ['Request']);
  assert.ok(height <= readingArea.height, `expected four rows within the reading area, got ${height}px`);
  assert.ok(new Set(components.map(c => c.y)).size <= 4);
});

test('a service frame with more loose peers than two side columns can hold fits in four rows', async t => {
  const main = { variant: 'emphasis' };
  const { components, connections, viewBox: [width, height] } = await layoutInOrders(t, [
    ['frontend', ['shell']], ['external', ['feed', 'history', 'trigger', 'worker']],
    ['backend', ['scan', 'decode', 'merge', 'extract', 'query', 'server']],
    ['database', ['records', 'index', 'cache'], 'Records'],
  ], [
    ['trigger', 'scan'], ['shell', 'scan', main], ['feed', 'decode', main], ['scan', 'decode'],
    ['history', 'scan', main], ['scan', 'merge', main], ['decode', 'merge', main], ['merge', 'records', main],
    ['merge', 'index'], ['shell', 'extract'], ['records', 'extract', main], ['extract', 'worker', main],
    ['worker', 'extract'], ['extract', 'cache', main], ['cache', 'trigger'], ['shell', 'query'],
    ['server', 'query'], ['history', 'query'], ['records', 'query'], ['index', 'query'],
  ], { shuffle: true });
  assert.ok(width > height && height <= readingArea.height);
  assert.ok(new Set(components.map(c => c.y)).size <= 4);
  assert.equal(connections.find(c => c.to === 'trigger').points.length, 2);
  for (const { points, from, to } of connections) {
    const length = points.slice(1).reduce((sum, [x, y], i) =>
      sum + Math.abs(x - points[i][0]) + Math.abs(y - points[i][1]), 0);
    assert.ok(length < width / 2, from + ' to ' + to + ' takes a perimeter detour');
  }
});

test('a source frame stays above its shared gateway even when one client receives updates', async t => {
  const main = { variant: 'emphasis' };
  const groups = [
    ['frontend', ['shell', 'browser'], 'Clients'], ['backend', ['policy', 'runner'], 'Tasks'],
    ['backend', ['session', 'router', 'manager', 'jobs', 'events']], ['external', ['inference', 'store']],
  ];
  const links = [
    ['shell', 'session'], ['browser', 'session'], ['session', 'router', main], ['session', 'inference'],
    ['router', 'manager', main], ['manager', 'policy'], ['jobs', 'policy'],
    ['policy', 'runner', main], ['runner', 'inference'], ['jobs', 'store'], ['manager', 'events'],
    ['jobs', 'events'], ['events', 'browser'],
  ];
  const { cards, components, boundaries: [entry, tasks], pairs } = await layoutInOrders(t, groups,
    [...links, ['router', 'jobs']], { shuffle: true, crossings: 1 });
  assert.equal(cards.shell.y, Math.min(...components.map(c => c.y)));
  assert.equal(cards.browser.y, cards.shell.y);
  assert.ok(entry.y + entry.height < cards.session.y && cards.manager.y < tasks.y);
  assert.ok(cards.session.y === cards.router.y && cards.session.x < cards.router.x);
  // Session, manager and jobs reach router, policy and events through
  // disjoint paths (via inference/runner and browser), a K3,3 subdivision.
  const [[a, b]] = pairs;
  assert.ok([a, b].every(c => c.variant !== 'emphasis' && c.to !== 'policy' && c.to !== 'browser'));

  // With an independent job source the graph is planar.
  const separate = await layout(t, groups, links, ['Request']);
  assertNoCrossings(separate.connections);
  assert.equal(separate.cards.jobs.y, separate.cards.shell.y);
  assert.ok(separate.cards.session.y <= separate.cards.router.y);
});

test('independent records separate an entry chain from a shared reader without crossing the writer', async t => {
  const main = { variant: 'emphasis' };
  const baseNodes = [
    ['frontend', ['hook', 'client']], ['backend', ['decode', 'merge', 'describe', 'find', 'git', 'model', 'query']],
    ['database', ['report', 'edges', 'notes', 'index'], 'Records'],
  ];
  const baseEdges = [
    ['hook', 'client', main], ['client', 'decode', main], ['decode', 'merge', main], ['git', 'merge', main],
    ['merge', 'report', main], ['merge', 'edges'], ['edges', 'find'], ['git', 'find'], ['report', 'find'],
    ['client', 'describe'], ['report', 'describe', main], ['describe', 'model'], ['model', 'describe'],
    ['describe', 'notes', main], ['notes', 'hook'], ['decode', 'index'], ['index', 'query'], ['notes', 'query'],
  ];
  for (const [extra, labels] of [
    [[], ['Request']],
    [[['hook', 'client', main]], [...baseEdges.map(() => 'Request'), 'Update state']],
  ]) {
    const { cards, boundaries: [records], connections, viewBox } = await layout(
      t, baseNodes, [...baseEdges, ...extra], labels,
    );
    assertNoCrossings(connections);
    assert.ok(cards.hook.x < records.x && cards.client.x < records.x && records.x + records.width < cards.query.x);
    assert.ok(connections.slice(0, 3).every(c => c.points.length === 2));
    assert.ok(viewBox[1] <= 660, `expected compact through-frame layout, got height ${viewBox[1]}`);
  }
});

test('interleaved sink frames fit the reading area without routing a lookup around the other frame', async t => {
  const main = { variant: 'emphasis' };
  const { viewBox, connections, boundaries: [, , external] } = await layout(t, [
    ['frontend', ['state', 'view', 'feed', 'chat'], 'Clients'], ['backend', ['api', 'reader', 'jobs', 'worker'], 'Services'],
    ['external', ['source', 'model'], 'External'], ['database', ['snapshot', 'store'], 'Data'],
  ], [
    ['state', 'view'], ['state', 'api', main], ['state', 'feed'], ['feed', 'chat'], ['chat', 'worker'],
    ['api', 'reader', main], ['reader', 'jobs', main], ['jobs', 'source', main], ['reader', 'snapshot'],
    ['reader', 'store'], ['worker', 'store'], ['worker', 'model'],
  ], ['Request']);
  assertNoCrossings(connections);
  assert.ok(viewBox[1] <= readingArea.height);
  for (const c of connections.filter(c => c.to === 'store')) {
    assert.ok(c.points.length <= 4 && c.points.slice(1).every(([, y], i) => y >= c.points[i][1]));
    assert.ok(polylineSegments(c.points).every(s => !segmentIntersectsRect(s, external)));
  }
});

test('unframed callers and a loose dependency leave sibling sink frames on one tier', async t => {
  const main = { variant: 'emphasis' };
  const { components, boundaries: [services, records, devices], connections } = await layoutInOrders(t, [
    ['frontend', ['portal', 'console']], ['backend', ['orders', 'dispatch', 'events'], 'Services'],
    ['database', ['ledger'], 'Records'], ['external', ['scanner', 'printer'], 'Devices'], ['external', ['courier']],
  ], [
    ['portal', 'orders', main], ['console', 'orders'], ['console', 'ledger'],
    ['portal', 'dispatch', main], ['console', 'dispatch'], ['orders', 'ledger', main],
    ['orders', 'events'], ['events', 'portal'], ['orders', 'scanner'],
    ['dispatch', 'courier'], ['dispatch', 'printer'],
  ]);
  assert.equal(records.y, devices.y);
  assert.ok(records.y > services.y + services.height && !rectsOverlap(records, devices));
  assert.ok(new Set(components.map(c => c.y)).size <= 3);
  for (const edge of connections.filter(c => devices.wraps.includes(c.to))) {
    assert.ok(edge.points.length <= 4);
    assert.ok(polylineSegments(edge.points).every(s => !segmentIntersectsRect(s, records)));
  }
});

test('a highlighted chain turns down to its feedback endpoint beside a shared frame', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, boundaries: [storage] } = await layoutInOrders(t, [
    ['frontend', ['client']], ['external', ['feed']], ['backend', ['read', 'report', 'plan', 'verify', 'apply']],
    ['external', ['mirror']], ['database', ['state', 'journal'], 'Storage'],
  ], [
    ['client', 'read', main], ['feed', 'read'], ['mirror', 'read'], ['read', 'report'],
    ['read', 'plan', main], ['plan', 'state'], ['client', 'verify', { variant: 'security' }],
    ['plan', 'verify', main], ['verify', 'apply', main], ['apply', 'mirror', main],
    ['apply', 'journal'], ['apply', 'state', main], ['state', 'apply'],
  ]);
  const path = [cards.client, cards.read, cards.plan, cards.verify, cards.apply, cards.mirror];
  for (const [i, a] of path.slice(0, -1).entries()) {
    const b = path[i + 1];
    assert.ok((b.x > a.x && b.y === a.y) || (b.y > a.y && b.x === a.x), a.id + ' to ' + b.id);
    const step = connections.find(c => c.from === a.id && c.to === b.id);
    assert.equal(step.points.length, 2);
  }
  assert.ok(cards.read.x < cards.plan.x && cards.plan.x < cards.verify.x);
  assert.equal(cards.apply.x, cards.mirror.x);
  const feedback = connections.find(c => c.from === 'mirror');
  assert.ok(feedback.points.length <= 4);
  for (const segment of polylineSegments(feedback.points)) {
    const { start, end } = segment;
    assert.ok(end[0] <= start[0] && end[1] <= start[1], 'return stays between its endpoints');
    assert.ok(!segmentIntersectsRect(segment, storage));
  }
  for (const edge of connections.filter(c => [c.from, c.to].includes('apply') && [c.from, c.to].includes('state'))) {
    assert.equal(edge.points.length, 2);
  }
});

test('two loose sinks fill a spare slot beside packed sink frames without crossings', async t => {
  const main = { variant: 'emphasis' };
  const { cards, boundaries: [, records, devices], connections } = await layout(t, [
    ['frontend', ['portal', 'console']], ['backend', ['orders', 'dispatch', 'events'], 'Services'],
    ['database', ['ledger'], 'Records'], ['external', ['scanner', 'printer'], 'Devices'],
    ['external', ['courier', 'notifier']],
  ], [
    ['portal', 'orders', main], ['console', 'orders'], ['console', 'ledger'],
    ['portal', 'dispatch', main], ['console', 'dispatch'], ['orders', 'ledger', main],
    ['orders', 'events'], ['events', 'portal'], ['orders', 'scanner'],
    ['dispatch', 'courier'], ['dispatch', 'notifier'], ['dispatch', 'printer'],
  ]);
  assert.equal(records.y, devices.y);
  assert.ok(cards.courier.y === cards.ledger.y || cards.notifier.y === cards.ledger.y);
  assertNoCrossings(connections);
});

test('an emphasized feedback return and cross-peer frame link preserve the straight feedback chain', async t => {
  const main = { variant: 'emphasis' };
  const baseGroups = [
    ['frontend', ['client']], ['external', ['feed']], ['backend', ['read', 'report', 'plan', 'verify', 'apply']],
    ['external', ['mirror']], ['database', ['state', 'journal'], 'Storage'],
  ];
  const baseLinks = [
    ['client', 'read', main], ['feed', 'read'], ['mirror', 'read'], ['read', 'report'],
    ['read', 'plan', main], ['plan', 'state'], ['client', 'verify', { variant: 'security' }],
    ['plan', 'verify', main], ['verify', 'apply', main], ['apply', 'mirror', main],
    ['apply', 'journal'], ['apply', 'state', main], ['state', 'apply'],
  ];
  const emphasizedReturn = baseLinks.map(link => (link[0] === 'mirror' ? ['mirror', 'read', main] : link));
  const withClientJournal = [...baseLinks, ['client', 'journal']];
  for (const links of [emphasizedReturn, withClientJournal]) {
    const { cards, boundaries: [storage], components } = await layout(t, baseGroups, links, ['Request']);
    assert.equal(new Set([cards.client.y, cards.read.y, cards.plan.y, cards.verify.y]).size, 1);
    assert.ok(cards.client.x < cards.read.x && cards.read.x < cards.plan.x && cards.plan.x < cards.verify.x);
    assert.equal(cards.apply.x, cards.mirror.x);
    for (const card of components) {
      if (storage.wraps.includes(card.id)) assert.ok(rectContains(storage, card));
      else assert.ok(!rectsOverlap(storage, card), 'storage frame must not enclose ' + card.id);
    }
  }
});

test('a shared state frame can sit next to the unframed chain that writes to it', async t => {
  const main = { variant: 'emphasis' };
  const { cards, components, connections } = await layout(t, [
    ['backend', ['cli', 'scan', 'index', 'map', 'plan', 'apply']],
    ['database', ['db'], 'State'], ['external', ['one', 'two', 'three'], 'Targets'],
  ], [
    ['cli', 'scan', main], ['scan', 'index', main], ['index', 'map', main], ['map', 'plan', main], ['plan', 'apply', main],
    ['index', 'db'], ['apply', 'db', main], ['apply', 'one'], ['apply', 'two'], ['apply', 'three'],
  ]);
  assert.ok(new Set(components.map(c => c.y)).size <= 3);
  assert.ok(cards.db.y === cards.apply.y && cards.db.x > cards.apply.x);
  assertNoCrossings(connections);
});

function localJobs() {
  const main = { variant: 'emphasis' };
  const frames = [
    ['Clients', ['desk', 'sync']], ['Services', ['api', 'run', 'events', 'local']],
    ['Storage', ['data']], ['Tools', ['repo', 'shell']],
  ];
  return {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Local jobs', quality_profile: 'showcase' },
    components: frames.flatMap(([, ids]) => ids.map(id => ({ id, type: 'backend', label: id, sublabel: 'Local' }))),
    boundaries: frames.map(([label, wraps]) => ({ kind: 'region', label, wraps })),
    connections: [
      ['desk', 'sync', '看板变更'], ['sync', 'api', '保存与冲突重读'], ['desk', 'run', '启动会话', main],
      ['run', 'local', '选择原生代理', main], ['run', 'shell', '命令可用'], ['api', 'repo', '准备工作树'],
      ['api', 'data', '校验版本并写入'], ['api', 'events', '保存成功'], ['events', 'sync', '推送快照'],
      ['local', 'events', '会话摘要'], ['desk', 'api', '请求任务目录'],
    ].map(([from, to, label, style]) => ({ from, to, label, ...style })),
  };
}

test('a cheaper interleaved order cannot discard the best contiguous sibling tier', () => {
  const ranks = packedFrameRanks(architectureGraph(localJobs()), 4);
  assert.ok(ranks);
  const sinks = ranks.find(row => row.some(n => n.id === 'data'));
  const peers = sinks.filter(n => n.frame.label === 'Tools');
  assert.equal(peers.length, 2);
  assert.equal(sinks.indexOf(peers[1]) - sinks.indexOf(peers[0]), 1);
});

test('a shortcut past a busy service row fits above the legend without cutting through the return path', async t => {
  const { viewBox, composition, nodes } = await renderShowcase(t, localJobs());
  assert.ok(viewBox[1] <= 900 - 160);
  assert.equal(composition.metrics.properCrossings + composition.metrics.resolvedCrossovers, 0);
  const sinks = nodes.filter(n => ['data', 'repo', 'shell'].includes(n.id));
  assert.equal(new Set(sinks.map(n => n.y)).size, 1);
});

test('in separate tiers the service approaches clear the outside wall and bypass the unrelated storage frame', () => {
  const arch = localJobs();
  const [, build] = layeredPlans(arch).find(([name]) => name === 'tiers-4-2');
  const prepared = build();
  assert.ok(prepared);
  const plan = compileArchitecture(arch, { prepared, discoverFixes: false });
  plan.validateArchitecture();
  const { boundaries: [, services, storage], connections } = plan.buildLayoutReport();
  for (const edge of connections.filter(c => c.from === 'sync' || c.to === 'repo')) {
    const verticals = polylineSegments(edge.points).filter(s => s.start[0] === s.end[0]);
    assert.ok(verticals.length);
    for (const segment of verticals) {
      assert.ok(segment.start[0] >= services.x + services.width + 16);
      assert.ok(segmentRectClearance(segment, storage) >= 16);
    }
  }
});

test('a labeled bypass between two outside cards stays outside the peer frame', () => {
  const plan = compileArchitecture({
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Bypass', quality_profile: 'showcase', viewBox: [740, 760] },
    components: [['Client', 320, 78], ['Peer', 262, 234], ['Service', 250, 558]].map(([label, x, y]) =>
      ({ id: label.toLowerCase(), label, type: 'backend', pos: [x, y], size: [120, 60] })),
    boundaries: [{ kind: 'region', label: 'Peers', wraps: ['peer'] }],
    connections: [{ from: 'client', to: 'service', label: 'Connect' }],
  });
  plan.validateArchitecture();
  const { boundaries: [frame] } = plan.buildLayoutReport();
  const { edges: [bypass] } = layoutReportFromSvg(plan.renderSvg(), 'architecture');
  assert.ok(polylineSegments(bypass.points).every(segment => !segmentIntersectsRect(segment, frame)));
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

test('empty gutters in a framed tier give back desktop space without narrowing cards', async t => {
  const main = { variant: 'emphasis' };
  const { viewBox, components, connections } = await layout(t, [
    ['backend', ['client', 'scan', 'plan', 'check', 'apply'], 'Service'],
    ['database', ['index', 'map', 'history', 'receipt'], 'Local storage'],
    ['external', ['target']],
  ], [
    ['client', 'scan', main], ['scan', 'index', main], ['index', 'plan', main], ['plan', 'check', main],
    ['check', 'apply', main], ['apply', 'target'], ['apply', 'map'], ['apply', 'history'],
    ['apply', 'receipt', main], ['receipt', 'apply'],
  ], ['Request']);
  assert.ok(viewBox[0] <= readingArea.width, `framed tiers require scaling: ${viewBox}`);
  assert.ok(components.every(card => card.width >= baseTierWidth));
  assertNoCrossings(connections);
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

test('the selected layout reads left to right along the emphasized service path', async t => {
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
  const { nodes } = await renderShowcase(t, arch);
  const x = id => nodes.find(n => n.id === id).x;
  assert.ok(x('cli') < x('prov'));
  assert.ok(x('orch') < x('adapt'));
});

test('small process frames share rows without squeezing a single file caption onto a second line', async t => {
  const main = { variant: 'emphasis' };
  const reply = '输出信息及错误';
  const { nodes, svg, composition } = await renderShowcase(t, {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Build jobs', quality_profile: 'showcase' },
    components: ['cli', 'rpc', 'jobs', 'session', 'pool', 'adapter', 'worker', 'writer', 'store'].map(id =>
      ({ id, type: 'backend', label: id, sublabel: id === 'store' ? 'run.json 与 result.md' : 'Service' })),
    boundaries: [
      { kind: 'region', label: 'Dispatch', wraps: ['jobs', 'pool'] },
      { kind: 'region', label: 'Process', wraps: ['worker'] },
      { kind: 'region', label: 'Files', wraps: ['store'] },
    ],
    connections: [
      ['cli', 'jobs', main], ['cli', 'rpc'], ['rpc', 'jobs'], ['cli', 'session'], ['session', 'adapter'],
      ['jobs', 'pool', main], ['pool', 'adapter', main], ['adapter', 'worker', main], ['worker', 'adapter'],
      ['adapter', 'pool'], ['pool', 'writer', main], ['writer', 'store', main],
    ].map(([from, to, style]) => ({ from, to, label: from === 'worker' ? reply : 'Request', ...style })),
  });
  const { jobs, pool, adapter, worker } = Object.fromEntries(nodes.map(n => [n.id, n]));
  assert.ok(jobs.x < pool.x && pool.x < adapter.x && adapter.x < worker.x);
  // Reserve the arrow approach, the process frame inset and a clear gap to its rim.
  assert.ok(worker.x - adapter.x - adapter.width >= labelStation({ label: reply }, 0).width + 20 + 30 + 12);
  assert.equal(new Set(nodes.map(n => n.height)).size, 1);
  assert.match(svg, />run\.json 与 result\.md<\/text>/);
  assert.ok(new Set(nodes.map(n => n.y)).size <= 3);
  assert.equal(composition.metrics.properCrossings + composition.metrics.resolvedCrossovers, 0);
});

test('strictly nested boundaries route through layered tiers while partial overlaps fall back', () => {
  const base = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Nested', quality_profile: 'showcase' },
    components: ['daemon', 'cli', 'watch', 'db', 'web', 'cfg', 'ext1', 'ext2'].map(id => ({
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
  const region = { kind: 'region', label: 'Region', wraps: ['cli', 'daemon', 'watch', 'db', 'web', 'cfg'] };
  const vpc = { kind: 'region', label: 'VPC', wraps: ['daemon', 'watch', 'db', 'cfg'] };
  const subnet = { kind: 'security-group', label: 'Subnet', wraps: ['daemon', 'watch'] };
  for (const boundaries of [[region, subnet], [region, vpc, subnet], [subnet, region, vpc]]) {
    const nested = { ...base, boundaries };
    const prepared = layeredPlans(nested).map(([, build]) => build()).filter(Boolean);
    assert.ok(prepared.length);
    for (const proposal of prepared) {
      const plan = compileArchitecture(nested, { prepared: proposal, discoverFixes: false });
      plan.validateArchitecture();
      const { boundaries: frames, components } = plan.buildLayoutReport();
      for (const frame of frames) {
        for (const card of components) {
          if (frame.wraps.includes(card.id)) assert.ok(rectContains(frame, card));
          else assert.ok(!rectsOverlap(frame, card), frame.label + ' encloses ' + card.id);
        }
        for (const child of frames) {
          if (child.wraps.length < frame.wraps.length) assert.ok(rectContains(frame, child));
        }
      }
    }
  }
  const partial = {
    ...base,
    boundaries: [
      { kind: 'region', label: 'A', wraps: ['cli', 'daemon', 'watch'] },
      { kind: 'region', label: 'B', wraps: ['daemon', 'watch', 'db'] },
    ],
  };
  assert.deepEqual(layeredPlans(partial), []);
});

async function renderShowcase(t, arch) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-services-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'input.json'), output = join(dir, 'services.html');
  writeFileSync(input, JSON.stringify({ ...arch, meta: { ...arch.meta, output: 'services.html' } }));
  const result = await runRendererInProcess([renderer, input, output], { cwd: dir });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const html = readFileSync(output, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.equal(checked.ok, true, JSON.stringify(checked.composition.issues));
  assert.equal(checked.composition.profile, 'showcase');
  assert.deepEqual(checked.composition.issues, []);
  const svg = html.match(/<svg [^>]*data-node-ui[^>]*>[\s\S]*?<\/svg>/)[0];
  return { ...layoutReportFromSvg(svg, 'architecture'), svg, composition: checked.composition };
}

test('moving terminal branches recovers the upper inset and leaves room for bottom cards', async t => {
  const arch = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Task lookup', quality_profile: 'showcase' },
    components: ['cli', 'api', 'auth', 'file', 'filter'].map(id => ({ id, type: 'backend', label: id, sublabel: 'Service' })),
    connections: [['cli', 'api'], ['api', 'auth'], ['api', 'file'], ['api', 'filter'], ['api', 'cli']]
      .map(([from, to]) => ({ from, to, label: 'Read' })),
    cards: [{ dot: 'cyan', title: 'Lookup', items: ['Read a task.'] }],
  };
  const { nodes, edges, svg, composition } = await renderShowcase(t, arch);
  assert.deepEqual(nodes.map(n => n.id), arch.components.map(n => n.id));
  assert.deepEqual(edges.map(({ from, to, label }) => ({ from, to, label })), arch.connections);
  assert.ok(composition.leadingSpace.emptyTopRatio < 0.2, JSON.stringify(composition.leadingSpace));
  assert.equal(composition.metrics.properCrossings + composition.metrics.resolvedCrossovers, 0);
  assert.ok(composition.metrics.minProjectedNodeTextPx >= 6);
  assert.match(svg, /data-reader-fit-cards=/);

  // A supplied size stays authoritative and keeps the original Reader policy.
  arch.components[2].size = [128, 60];
  const pinned = await renderShowcase(t, arch);
  const standard = compileArchitecture({ ...arch, meta: { ...arch.meta, quality_profile: 'standard' } }).buildLayoutReport();
  const positions = boxes => boxes.map(({ id, x, y }) => [id, x, y]);
  assert.deepEqual(positions(pinned.nodes), positions(standard.components));
  const auth = pinned.nodes.find(n => n.id === 'auth');
  assert.deepEqual([auth.width, auth.height], arch.components[2].size);
  assert.doesNotMatch(pinned.svg, /data-reader-fit-cards=/);
});

function serviceNetwork() {
  const components = [
    ['client', '管理控制台', 'Browser UI'], ['api', '请求入口 API', '身份验证与服务流量分发器'],
    ['jobs', '任务调度器', 'Job scheduler'], ['media', '媒体服务', '文件与图片处理'],
    ['users', '用户中心', 'User profiles'], ['cache', '会话缓存', 'Session cache'],
    ['db', '任务数据库', 'SQL storage'], ['files', '对象存储', 'Object store'],
    ['events', '事件队列', 'Message broker'], ['logs', '操作日志', 'Audit log'],
  ].map(([id, label, sublabel]) => ({ id, type: 'backend', label, sublabel }));
  const connections = [
    ['client', 'api'], ['api', 'jobs'], ['api', 'media'], ['api', 'users'], ['jobs', 'cache'],
    ['jobs', 'db'], ['media', 'files'], ['users', 'events'], ['users', 'logs'], ['db', 'events'], ['events', 'logs'],
  ].map(([from, to]) => ({ from, to, label: 'Read' }));
  return {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Service network', quality_profile: 'showcase' }, components, connections,
    boundaries: [
      { kind: 'region', label: 'Services', wraps: ['api', 'jobs', 'media', 'users'] },
      { kind: 'region', label: 'Storage', wraps: ['cache', 'db', 'files', 'events', 'logs'] },
    ],
  };
}

test('tightening a tier layout keeps its columns and leaves space for both port markers', () => {
  const arch = serviceNetwork();
  const plans = layeredPlans(arch);
  const [, build, retry] = plans.find(([name]) => name.startsWith('tiers-'));
  const columns = plan => [...plan.boxes.values()].map(c => [c.id, c.x]);
  const original = columns(build());
  // Other proposals exchange cards on the same graph before the winner retries.
  plans.find(([name]) => name.startsWith('folded-tiers-'))[1]();
  const tight = retry();
  assert.deepEqual(columns(tight), original);
  const routes = arch.connections.map(e => tight.router.pathFor(e))
    .filter(({ points: p }) => p.length === 2 && p[0][0] === p[1][0] && p[0][1] < p[1][1]);
  assert.ok(routes.length);
  for (const { points, station } of routes) {
    assert.ok(station.y - points[0][1] >= 12);
    assert.ok(points[1][1] - station.y - station.height >= 20);
  }
});

test('four-line vertical captions retain the clear runs at both ports', () => {
  const arch = serviceNetwork();
  const edge = arch.connections[1];
  edge.label = 'Verify the payment reference and confirm the original amount before dispatch';
  function directCaption(proposal) {
    if (!proposal) return false;
    const a = proposal.boxes.get(edge.from), b = proposal.boxes.get(edge.to);
    if (a.x !== b.x || b.rank !== a.rank + 1) return false;
    const { station, points } = proposal.router.pathFor(edge);
    assert.equal(station.parts.join(''), edge.label);
    assert.ok(b.y - a.y - a.height >= station.height + 28);
    return points.length === 2;
  }
  let compact;
  for (const [, build, retry] of layeredPlans(arch)) {
    if (directCaption(build())) compact ??= retry;
  }
  assert.ok(compact, 'a wrapped caption should fit on a direct vertical link');
  assert.ok(directCaption(compact()), 'a tighter pitch must leave space for the same caption');
});

const readingHeight = viewBox => viewBox[1] * ARCHITECTURE_TEXT_FLOOR.detail / readingFonts(viewBox).detail;

test('layers that already fit at reading size keep the original plans even when the source is taller', async t => {
  const arch = serviceNetwork();
  const { id } = arch.components.pop();
  arch.connections = arch.connections.filter(edge => edge.to !== id && edge.from !== id);
  arch.boundaries[1].wraps = arch.boundaries[1].wraps.filter(member => member !== id);
  for (const component of arch.components) component.tag = 'Core';
  const { svg, viewBox } = await renderShowcase(t, arch);
  assert.ok(viewBox[1] > 740 && readingHeight(viewBox) <= 740);
  const choice = JSON.parse(decodeURIComponent(svg.match(/data-layout-choice="([^"]+)"/)[1]));
  assert.deepEqual(choice.candidates.map(row => row.strategy), layeredPlans(arch).map(([name]) => name));
});

test('tall cards can use tighter columns even when the original tiers have no crossings', async t => {
  const arch = serviceNetwork();
  for (const card of arch.components) card.tag = 'Core';
  const { viewBox, edges, svg } = await renderShowcase(t, arch);
  assert.ok(readingHeight(viewBox) <= 740, `service tiers overflow the desktop reading area: ${viewBox}`);
  assert.equal(legendRowCount(svg), 1);
  assertNoCrossings(edges);
});

test('three service columns fit their CJK and English text with at most one tighter tier trial', async t => {
  const arch = serviceNetwork();
  const { components, connections } = arch;
  const { nodes, edges, svg, viewBox, composition } = await renderShowcase(t, arch);
  const choice = JSON.parse(decodeURIComponent(svg.match(/data-layout-choice="([^"]+)"/)[1]));
  assert.ok(choice.candidates.length <= layeredPlans(arch).length + 1);
  assert.ok(readingHeight(viewBox) <= 740, `service tiers overflow the desktop reading area: ${viewBox}`);
  assert.deepEqual(nodes.map(n => n.id), components.map(n => n.id));
  assert.deepEqual(edges.map(({ from, to, label }) => ({ from, to, label })), connections);
  assert.equal(composition.metrics.properCrossings + composition.metrics.resolvedCrossovers, 0);
  assert.ok(composition.metrics.minProjectedNodeTextPx >= 6);
  const columns = [...new Set(nodes.map(card => card.x))].sort((a, b) => a - b);
  assert.equal(columns.length, 3);
  assert.ok(columns[2] - columns[0] <= 2 * (nodes[0].width + 160));
  for (const [i, card] of nodes.entries()) {
    assert.ok(card.width >= 168 && card.width <= 220 && card.height <= 70, JSON.stringify(card));
    assert.ok(!nodes.slice(0, i).some(other => rectsOverlap(card, other)));
  }
  const rows = [...svg.matchAll(/<text (?:data-node-label|data-detail="context")[^>]*>([^<]+)<\/text>/g)];
  assert.deepEqual(rows.map(([, text]) => text), components.flatMap(c => [c.label, c.sublabel]));
  assert.ok(rows.every(([tag]) => !tag.includes('textLength')));
});

test('source metadata does not widen automatic Architecture cards or alter routes', () => {
  const plain = serviceNetwork();
  const sourced = {
    ...serviceNetwork(),
    components: serviceNetwork().components.map(c => ({ ...c, sources: [{ path: `src/${c.id}.ts`, line: 10 }] })),
  };
  assert.equal(tierWidth(sourced.components), tierWidth(plain.components));
  assert.equal(compactTierWidth(sourced.components), compactTierWidth(plain.components));
  const firstPlan = arch => {
    for (const [, build] of layeredPlans(arch)) {
      const result = build();
      if (result) return result;
    }
  };
  const a = firstPlan(plain), b = firstPlan(sourced);
  assert.ok(a && b);
  for (const c of plain.components) {
    const ba = a.boxes.get(c.id), bb = b.boxes.get(c.id);
    assert.deepEqual([bb.x, bb.y, bb.width, bb.height], [ba.x, ba.y, ba.width, ba.height]);
  }
  assert.deepEqual(
    sourced.connections.map(edge => b.router.pathFor(edge).points),
    plain.connections.map(edge => a.router.pathFor(edge).points),
  );
});

test('compact tier candidate narrows cards with a few long CJK subtitles without compressing text or splitting identifiers', async t => {
  const arch = serviceNetwork();
  arch.components[1].sublabel = '读取工作区并协调 Agent 启动与并发复用';
  arch.components[1].drilldowns = [{ href: 'detail.html', label: 'Detail' }];
  const natural = tierWidth(arch.components);
  const compact = compactTierWidth(arch.components, natural);
  assert.ok(natural >= 220, `expected wide natural baseline, got ${natural}`);
  assert.equal(compact, 192);
  const { nodes, svg } = await renderShowcase(t, arch);
  assert.ok(nodes.every(card => card.width === 192), `expected compact 192px cards, got ${nodes.map(n => n.width)}`);
  const api = nodes.find(n => n.id === 'api');
  assert.ok(api.height <= 76, `expected modest 2-line height, got ${api.height}`);
  const nodeTexts = [...svg.matchAll(/<text (?:data-node-label|data-detail="context")[^>]*>([\s\S]*?)<\/text>/g)];
  assert.ok(nodeTexts.every(([tag]) => !tag.includes('textLength')));
  const sub = svg.match(/data-node-id="api"[\s\S]*?<text data-detail="context"[^>]*>([\s\S]*?)<\/text>/);
  assert.equal(sub[1].replace(/<[^>]+>/g, ''), arch.components[1].sublabel);

  // Unbroken or punctuation-joined identifiers reject mid-token splitting.
  for (const token of ['RepositorySyncCoordinatorService', 'local-registry.internal:5000']) {
    const identifierArch = serviceNetwork();
    identifierArch.components[1].sublabel = token;
    assert.equal(compactTierWidth(identifierArch.components, tierWidth(identifierArch.components)), null, token);
  }

  // Colon-joined tokens like HH:03 stay intact when a CJK subtitle wraps.
  const timedArch = serviceNetwork();
  timedArch.components[1].sublabel = '整点 HH:03 补算与日终汇总处理任务';
  const timedCompact = compactTierWidth(timedArch.components, tierWidth(timedArch.components));
  assert.equal(timedCompact, 192);
  const timedLines = tierCards(timedArch.components, timedCompact).get('api').channelRows.rows.sublabel.parts;
  assert.ok(timedLines?.some(line => line.includes('HH:03')), `expected HH:03 intact in ${JSON.stringify(timedLines)}`);

  // A branded, drilldown-enabled node with a long title stays protected from forced title wrapping.
  const brandedArch = serviceNetwork();
  brandedArch.components[1].brand = 'openai';
  brandedArch.components[1].label = 'Global Payment Gateway';
  brandedArch.components[1].sublabel = '读取工作区并协调 Agent 启动与并发复用';
  const brandedNatural = tierWidth(brandedArch.components);
  const brandedCompact = compactTierWidth(brandedArch.components, brandedNatural);
  if (brandedCompact !== null) {
    const boxes = tierCards(brandedArch.components, brandedCompact);
    assert.ok(!boxes.get('api').channelRows.rows.title.parts, 'compact width must not force a new title wrap');
  }
});

test('two-line subtitles break between list entries before splitting a multiword name', () => {
  for (const [sublabel, name, width] of [
    ['Tools · Visual Studio · CI', 'Visual Studio', 192],
    ['Tools • Visual Studio • CI', 'Visual Studio', 192],
    ['Tools | Visual Studio | CI', 'Visual Studio', 192],
    ['Codex、Claude Code、Pi', 'Claude Code', 172],
    ['Codex, Claude Code, Pi', 'Claude Code', 172],
  ]) {
    const card = { id: 'tools', type: 'backend', label: 'Editors', sublabel };
    const row = tierCards([card], width).get(card.id).channelRows.rows.sublabel;
    assert.equal(row.parts.length, 2);
    assert.equal(row.parts.join(''), sublabel);
    assert.match(row.parts[0], /[·•|、,]\s*$/u);
    assert.ok(row.parts.some(line => line.includes(name)), sublabel);
    assert.equal(row.length, null);
  }
});

test('long titles and tags use available width, then grow the card without losing text', () => {
  const short = { id: 'a', type: 'backend', label: 'API' };
  const tagged = { ...short, tag: 'Production read replicas' };
  const long = { ...tagged, label: 'Regional service discovery and request scheduling' };
  assert.ok(tierWidth([short]) < tierWidth([tagged]));
  assert.ok(tierWidth([tagged]) < tierWidth([long]));
  const width = tierWidth([long]);
  assert.ok(width <= 248);
  const box = tierCards([long], width).get('a');
  assert.ok(box.height > tierCards([tagged], width).get('a').height);
  const { title, tag } = box.channelRows.rows;
  assert.equal(title.parts.join(''), long.label);
  assert.equal(tag.text, long.tag);
  assert.ok(!title.length && !tag.length);
});

test('a small frame can still use tall side columns when that route is clear', () => {
  const arch = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Side dependencies', quality_profile: 'showcase' },
    components: [...'abcdefghijk'].map(id => ({ id, type: 'backend', label: id.toUpperCase() })),
    boundaries: [{ kind: 'region', label: 'Group', wraps: ['b', 'c'] }],
    connections: ['ab', 'bc', 'bd', 'ce', 'df', 'eg', 'fh', 'gi', 'hj', 'ik', 'jk']
      .map(([from, to]) => ({ from, to, label: 'Read' })),
  };
  const side = layeredPlans(arch).filter(([name]) => name.startsWith('beside-frame'));
  const prepared = side.map(([, build]) => build()).find(Boolean);
  assert.ok(prepared);
  const plan = compileArchitecture(arch, { prepared, discoverFixes: false });
  plan.validateArchitecture();
  const report = plan.buildLayoutReport();
  assert.equal(report.connections.length, arch.connections.length);
  assert.ok(report.viewBox[1] > report.boundaries[0].height * 3);
});

test('entry-row layout keeps emphasized request left-to-right even when its reply is declared first', async t => {
  const caption = 'Read the saved configuration';
  const makeArch = replyFirst => {
    const reply = { from: 'b', to: 'a', label: caption };
    const main = [
      { from: 'a', to: 'b', label: caption, variant: 'emphasis' },
      { from: 'b', to: 'c', label: caption, variant: 'emphasis' },
      { from: 'c', to: 'd', label: caption, variant: 'emphasis' },
    ];
    const rest = [
      { from: 'a', to: 'e', label: caption },
      { from: 'e', to: 'f', label: caption },
      { from: 'a', to: 'g', label: caption },
      { from: 'e', to: 'g', label: caption },
    ];
    return {
      schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
      meta: { title: 'Reply-first entry row', quality_profile: 'showcase' },
      components: [...'abcdefg'].map(id => ({ id, type: 'backend', label: `Service ${id.toUpperCase()}` })),
      connections: replyFirst ? [reply, ...main, ...rest] : [...main, ...rest, reply],
    };
  };
  for (const replyFirst of [true, false]) {
    const { nodes } = await renderShowcase(t, makeArch(replyFirst));
    const byId = new Map(nodes.map(n => [n.id, n]));
    assert.ok(byId.get('a').x < byId.get('b').x, `replyFirst=${replyFirst}: expected a left of b`);
    assert.ok(byId.get('b').x < byId.get('c').x, `replyFirst=${replyFirst}: expected b left of c`);
    assert.ok(byId.get('c').x < byId.get('d').x, `replyFirst=${replyFirst}: expected c left of d`);
  }
});
