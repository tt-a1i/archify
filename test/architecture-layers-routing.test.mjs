import assert from 'node:assert/strict';
import test from 'node:test';
import { readingArea } from '../archify/renderers/architecture/architecture-reading.mjs';
import { measuredCrossingPairs } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { routeLayers } from '../archify/renderers/architecture/layered-routing.mjs';
import {
  labelPoint, polylineSegments, rectsOverlap, segmentIntersectsRect, segmentRectClearance,
} from '../archify/renderers/shared/geometry.mjs';
import { frameBounds, measureBoundaryTitle, rectContains } from '../archify/renderers/architecture/architecture-boundaries.mjs';
import { layout, routeCrossings, assertNoCrossings, layoutInOrders, readingHeight } from './helpers/architecture-layers.mjs';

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
