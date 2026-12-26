import assert from 'node:assert/strict';
import test from 'node:test';
import { readingArea } from '../archify/renderers/architecture/architecture-reading.mjs';
import { measuredCrossingPairs } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { connectorPath } from '../archify/renderers/shared/connector-style.mjs';
import { polylineSegments, rectsOverlap, segmentIntersectsRect } from '../archify/renderers/shared/geometry.mjs';
import { rectContains } from '../archify/renderers/architecture/architecture-boundaries.mjs';
import { layout, assertNoCrossings, layoutInOrders, readingHeight } from './helpers/architecture-layers.mjs';

test('multiple callbacks do not put the highlighted caller below its service', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections } = await layout(t, [
    ['frontend', ['client']], ['backend', ['gateway', 'auth', 'write', 'notify', 'live'], 'Server'], ['database', ['db']],
  ], [
    ['client', 'gateway', main], ['gateway', 'auth'], ['auth', 'client'], ['auth', 'write', main],
    ['write', 'db', main], ['write', 'notify'], ['gateway', 'live'], ['notify', 'live'], ['live', 'client'],
  ], ['Request']);
  assert.ok(cards.client.y <= cards.gateway.y);
  assert.ok(connections.filter(e => e.to === 'client').every(e => e.points.length <= 4));
  assertNoCrossings(connections);
});

test('a full processing tier leaves its upstream chain ahead of the frame', async t => {
  const main = { variant: 'emphasis' };
  const { cards, connections, viewBox } = await layout(t, [
    ['external', ['mobile', 'proxy']], ['backend', ['parse', 'store', 'check', 'send'], 'Stages'],
    ['backend', ['alarm', 'email'], 'Alerts'], ['backend', ['api', 'feed'], 'Dashboard'],
    ['database', ['db', 'broker', 'reader']],
  ], [
    ['mobile', 'proxy', main], ['proxy', 'parse', main], ['parse', 'store', main], ['store', 'db', main],
    ['store', 'check', main], ['check', 'send'], ['check', 'alarm', main], ['alarm', 'db'], ['alarm', 'email'],
    ['alarm', 'broker'], ['send', 'broker'], ['broker', 'feed'], ['feed', 'db'], ['reader', 'feed'],
    ['feed', 'reader'], ['reader', 'api'], ['api', 'db'], ['api', 'reader'],
  ], ['Request']);
  assertForwardPath(cards, ['mobile', 'proxy', 'parse', 'store', 'db']);
  assert.ok(readingHeight(viewBox) <= readingArea.height);
  assertNoCrossings(connections);
});

test('request and reply frames can share the screen around a common service', async t => {
  const main = { variant: 'emphasis' };
  const { boundaries: [web, service, , workers], viewBox } = await layout(t, [
    ['frontend', ['panel', 'screen'], 'Web'], ['backend', ['index', 'api', 'jobs', 'shell'], 'Services'],
    ['database', ['files', 'store'], 'Storage'], ['external', ['agent', 'runner'], 'Workers'],
  ], [
    ['panel', 'index', main], ['index', 'files', main], ['index', 'panel'], ['panel', 'api', main],
    ['api', 'panel'], ['api', 'jobs'], ['api', 'shell', main], ['screen', 'shell'], ['shell', 'screen'],
    ['agent', 'jobs', main], ['jobs', 'store', main], ['store', 'jobs'], ['jobs', 'shell', main],
    ['shell', 'agent'], ['shell', 'runner', main], ['runner', 'shell'], ['runner', 'jobs', main], ['jobs', 'runner'],
  ], ['Request']);
  assert.ok(readingHeight(viewBox) <= readingArea.height);
  assert.ok(web.x + web.width < service.x && service.x + service.width < workers.x);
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
