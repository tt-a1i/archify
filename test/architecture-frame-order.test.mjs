import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { componentTextRows } from '../archify/renderers/architecture/architecture-composition.mjs';
import { measuredCrossingPairs } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { frameLanePlacements } from '../archify/renderers/architecture/frame-lane-placement.mjs';
import { connectionLabelBoxAt } from '../archify/renderers/architecture/routing-geometry.mjs';
import { roundedPath } from '../archify/renderers/shared/geometry.mjs';

test('moving the last service away from the top row reclaims its empty space', () => {
  const services = { system: 192, host: 120, preview: 236, icon: 256, read: 192,
    display: 256, card: 200, settings: 192, storage: 128, prefs: 120 };
  const links = [
    ['system', 'preview'], ['system', 'icon'], ['preview', 'read'], ['preview', 'display'],
    ['read', 'display', 'content → 视图'], ['icon', 'card', 'DocumentCard.read(url)'], ['card', 'read'],
    ['host', 'read'], ['host', 'display'], ['host', 'card'], ['read', 'storage'],
    ['host', 'prefs', '写 revision'], ['settings', 'prefs'],
    ['preview', 'settings', 'extensionSnapshot()'], ['icon', 'settings', 'extensionSnapshot()'],
  ];
  const type = { system: 'external', host: 'frontend', prefs: 'database' };
  const plan = compileArchitecture({
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Document services', quality_profile: 'showcase' },
    components: Object.entries(services).map(([id, width]) => ({
      id, label: id, type: type[id] || 'backend', size: [width, 60],
    })),
    connections: links.map(([from, to, label], i) => ({ id: 'c' + i, from, to, label })),
    boundaries: ['host', 'preview', 'icon'].map(id => ({
      kind: 'region', label: id === 'host' ? '宿主进程 · App Sandbox（可写共享域）' : 'Worker', wraps: [id],
    })),
  }, { discoverFixes: false });
  plan.validateArchitecture();
  const { boxes, titles, routes } = plan.composition;
  const top = Math.min(...[...boxes.values(), ...titles.boundaries].map(box => box.y));
  assert.ok(top >= 0 && top <= 80, `first card or frame starts at ${top}`);
  assert.equal(routes.length, links.length);
});

function checkedFrameLayout(components, connections, frames, crossingLimit) {
  const input = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Service groups', quality_profile: 'showcase', output: 'services.html' },
    components, connections,
    boundaries: frames.map((wraps, i) => ({ label: 'Group ' + i, kind: 'region', wraps })),
  };
  const expected = structuredClone(input);
  const plan = compileArchitecture(input, { discoverFixes: false });
  plan.validateArchitecture();
  const layout = plan.buildLayoutReport();
  assert.deepEqual(input, expected);
  assert.deepEqual(layout.connections.map(({ from, to }) => [from, to]), connections.map(({ from, to }) => [from, to]));
  assert.deepEqual(layout.boundaries.map(frame => frame.wraps), frames);
  const routes = layout.connections.map(relation => ({ relation, d: roundedPath(relation.points, 8) }));
  const crossings = measuredCrossingPairs(routes, { countAll: true }).reduce((sum, pair) => sum + pair[2], 0);
  assert.ok(crossings <= crossingLimit, `${crossings} crossings`);
  return layout;
}

function uncrossedLayout(components, connections, frames) {
  return checkedFrameLayout(components, connections, frames, 0);
}

test('independent paths inside a frame can reach shared targets without a perimeter detour', () => {
  const services = ['desktop', 'mobile', 'gateway', 'render', 'auth', 'store', 'timer', 'batch',
    'update', 'objects', 'notify'];
  const links = [
    ['desktop', 'gateway'], ['mobile', 'gateway'], ['gateway', 'render'], ['gateway', 'auth'],
    ['render', 'store'], ['auth', 'store'], ['timer', 'store'], ['timer', 'batch'], ['batch', 'update'],
    ['update', 'objects'], ['update', 'store'], ['update', 'notify'], ['render', 'objects'], ['timer', 'notify'],
  ];
  const layout = uncrossedLayout(
    services.map(id => ({ id, type: 'backend', label: id, size: [144, 60] })),
    links.map(([from, to], i) => ({ id: 'c' + i, from, to, label: 'Fetch data' })),
    [['gateway', 'render', 'auth', 'timer', 'batch', 'update']],
  );
  assert.ok(layout.connections.every(route => route.points.length <= 3));
  assert.ok(layout.connections.filter(route => route.points.length === 2).length >= links.length / 2);
});

test('a small side frame can span two rows without stretching the service stack', () => {
  const frames = [
    ['web', 'cli', 'sdk'], ['api', 'realtime', 'relay', 'gateway', 'scheduler'], ['db', 'artifacts'],
    ['host', 'runner', 'harness', 'workspace'], ['provider', 'tools', 'sandbox'],
  ];
  const links = [
    ['web', 'api'], ['cli', 'api'], ['sdk', 'api'], ['api', 'db'], ['api', 'artifacts'],
    ['api', 'runner'], ['runner', 'relay'], ['relay', 'db'], ['relay', 'realtime'],
    ['realtime', 'web'], ['realtime', 'cli'], ['realtime', 'sdk'], ['host', 'gateway'],
    ['runner', 'gateway'], ['scheduler', 'host'], ['scheduler', 'sandbox'], ['host', 'runner'],
    ['runner', 'harness'], ['runner', 'workspace'], ['harness', 'provider'], ['runner', 'tools'],
  ];
  // The component list is in reverse order relative to the group outline.
  const components = frames.flat().reverse().map(id => ({
    id, type: 'backend', label: id, sublabel: 'Record attributes from a single request',
  }));
  const layout = checkedFrameLayout(components,
    links.map(([from, to], i) => ({ id: 'e' + i, from, to, label: 'Data flow' })), frames, 5);
  assert.deepEqual(layout.components.map(c => c.id), components.map(c => c.id));
  assert.equal(layout.labels.length, links.length);
  assert.ok(layout.viewBox[1] <= 900, 'the storage group should not need its own full row');
  assert.ok(layout.connections.every(route => route.points.length <= 6), 'avoid long perimeter detours');
});

test('compact context breaks at phrases and preserves the complete authored string', () => {
  const box = { label: 'Service', width: 160, height: 74, wrapContext: true };
  const rows = (sublabel, extra) => componentTextRows({ ...box, sublabel, ...extra }, []).rows;
  for (const text of ['按需合并事件，提交结果并记录会话状态', 'Record attributes from a single request']) {
    const { sublabel } = rows(text);
    assert.equal(sublabel.parts?.length, 2);
    assert.equal(sublabel.parts.join(''), text);
    assert.match(sublabel.parts[0], /[， ]$/);
    assert.ok(sublabel.font >= 8);
    assert.equal(rows(text, { wrapContext: false }).sublabel.parts, undefined);
  }
  assert.equal(rows('SingleUnbrokenServiceIdentifier').sublabel.parts, undefined);
});

test('several client frames can face a shared subsystem without stretching its internal links', () => {
  const services = ['app', 'edit', 'main', 'thumb', 'prefs', 'flow', 'icon', 'read',
    'check', 'formats', 'view', 'query', 'config', 'input', 'file'];
  const types = { app: 'frontend', view: 'frontend', check: 'security', input: 'external',
    config: 'database', file: 'database' };
  const links = [
    ['input', 'main'], ['input', 'thumb'], ['main', 'prefs'], ['thumb', 'prefs'],
    ['edit', 'config'], ['prefs', 'config'], ['main', 'flow'], ['thumb', 'icon'],
    ['app', 'flow'], ['flow', 'read'], ['icon', 'read'], ['read', 'file'],
    ['flow', 'check'], ['icon', 'check'], ['flow', 'formats'], ['formats', 'query'],
    ['flow', 'view'], ['view', 'main'], ['view', 'app'],
  ];
  const layout = checkedFrameLayout(
    services.map(id => ({ id, type: types[id] || 'backend', label: id, size: [152, 60] })),
    links.map(([from, to], i) => ({ id: 'c' + i, from, to, label: 'Read files' })),
    [['app', 'edit'], ['main'], ['thumb'], services.slice(4, 12)], 2,
  );
  assert.ok(layout.viewBox[1] < 900);
  assert.ok(layout.connections.filter(edge => edge.points.length === 2).length >= 8);
});

test('clients with callbacks face the service row and leave the far side for storage', () => {
  const frames = [['app'], ['api', 'stream', 'queue', 'pool'], ['indexer', 'checker'], ['runs', 'files']];
  const types = { app: 'frontend', indexer: 'external', checker: 'external', runs: 'database', files: 'database' };
  const links = [
    ['app', 'api'], ['app', 'stream'], ['api', 'queue'], ['queue', 'pool'],
    ['stream', 'pool'], ['pool', 'stream'], ['pool', 'indexer'], ['pool', 'checker'],
    ['indexer', 'api'], ['checker', 'api'], ['queue', 'runs'], ['pool', 'runs'], ['api', 'files'],
  ];
  const layout = checkedFrameLayout(
    frames.flat().map(id => ({ id, type: types[id] || 'backend', label: id })),
    links.map(([from, to], i) => ({ id: 'c' + i, from, to, label: 'Data' })), frames, 2,
  );
  assert.ok(layout.connections.filter(edge => edge.points.length === 2).length >= 8);
  assert.ok(layout.connections.every(edge => edge.points.length <= 4));
});

test('staggered frame rows share the reader width without dropping the external publisher', () => {
  const frames = [
    ['catalog', 'widgets', 'pages'], ['upstream', 'issues', 'fetch', 'cache'],
    ['load', 'build'], ['posts', 'history', 'detail', 'script'],
  ];
  const services = [...frames.flat(), 'host'];
  const types = { pages: 'frontend', upstream: 'external', issues: 'external', cache: 'database',
    posts: 'frontend', history: 'frontend', detail: 'frontend', script: 'frontend', host: 'cloud' };
  const links = [
    ['catalog', 'pages'], ['widgets', 'pages'], ['pages', 'build'], ['build', 'posts'],
    ['upstream', 'fetch'], ['issues', 'fetch'], ['fetch', 'cache'], ['cache', 'load'],
    ['load', 'build'], ['build', 'history'], ['build', 'detail'], ['history', 'script'],
    ['script', 'history'], ['build', 'host'],
  ];
  // The narrower cards fit by translating whole rows. The wider case
  // needs less space between columns while retaining the actual card size.
  for (const width of [180, 208]) {
    const layout = uncrossedLayout(
      services.map(id => ({ id, type: types[id] || 'backend', label: id, size: [width, 60] })),
      links.map(([from, to], i) => ({ id: 'c' + i, from, to, label: 'Read files' })),
      frames,
    );
    assert.ok(layout.viewBox[0] <= (width === 180 ? 1600 : 2200));
    assert.deepEqual(layout.components.map(box => box.id), services);
    assert.ok(layout.components.every(box => box.width === width && box.height === 60));
    assert.ok(layout.connections.filter(edge => edge.points.length === 2).length >= 7);
  }
});

test('a tall pipeline can fold at frame boundaries while keeping its final branches clear', () => {
  const services = ['docs', 'source', 'issues', 'fetch', 'cache', 'load', 'build', 'dist', 'host', 'web', 'detail'];
  const types = { source: 'external', issues: 'external', cache: 'database', dist: 'database',
    host: 'cloud', web: 'frontend', detail: 'frontend' };
  const links = [
    ['source', 'fetch'], ['issues', 'fetch'], ['fetch', 'cache'], ['docs', 'build'],
    ['cache', 'load'], ['load', 'build'], ['build', 'dist'], ['dist', 'host'],
    ['host', 'web'], ['host', 'detail'], ['web', 'detail'],
  ];
  const layout = uncrossedLayout(
    services.map(id => ({ id, type: types[id] || 'backend', label: id })),
    links.map(([from, to], i) => ({ id: 'c' + i, from, to, label: 'Read files' })),
    [['load', 'build'], ['web', 'detail']],
  );
  assert.ok(layout.viewBox[1] < 750);
  assert.ok(layout.connections.filter(edge => edge.points.length === 2).length >= 9);
});

test('two framed groups face their actual neighbors, including both directions of a queue', () => {
  const components = ['sync', 'files', 'queue', 'agent', 'router', 'writer', 'app', 'storage', 'worker']
    .map(id => ({ id, label: id, type: 'backend' }));
  const connections = [
    ['app', 'sync'], ['agent', 'router'], ['worker', 'storage'], ['writer', 'files'], ['sync', 'queue'],
    ['router', 'sync'], ['app', 'router'], ['router', 'worker'], ['queue', 'sync'], ['router', 'writer'],
  ].map(([from, to]) => ({ from, to }));
  const layout = uncrossedLayout(components, connections, [['router', 'writer', 'worker', 'sync'], ['app', 'agent']]);
  for (const link of layout.connections.filter(({ from, to }) => ['files', 'storage', 'queue'].includes(to) || from === 'queue')) {
    assert.equal(link.points.length, 2, link.from + ' to ' + link.to);
  }
});

test('a shared client can reach both services without a marked main path', () => {
  const components = ['api', 'worker', 'queue', 'boot', 'cache', 'files', 'client', 'profile', 'monitor', 'dispatch', 'db']
    .map(id => ({ id, type: 'backend', label: id }));
  const connections = [
    ['api', 'worker'], ['api', 'cache'], ['worker', 'dispatch'], ['worker', 'queue'], ['queue', 'worker'],
    ['boot', 'api'], ['cache', 'files'], ['client', 'worker'], ['client', 'boot'], ['client', 'profile'],
    ['monitor', 'worker'], ['monitor', 'queue'], ['dispatch', 'db'],
  ].map(([from, to]) => ({ from, to, label: 'Load' }));
  const groups = [['api', 'boot', 'cache'], ['worker', 'queue', 'monitor', 'dispatch']];
  for (const reverse of [false, true]) {
    const order = list => reverse ? [...list].reverse() : list;
    const layout = uncrossedLayout(order(components), order(connections), groups);
    const direct = layout.connections.filter(edge => edge.points.length === 2);
    assert.ok(direct.length >= connections.length - 1);
    assert.equal(direct.filter(edge => edge.from === 'client').length, 3);
  }
});

test('two frames can reach their common service without routing through one another', () => {
  const components = ['capture', 'store', 'index', 'events', 'import', 'sync', 'api', 'cli',
    'reader', 'timeline', 'query', 'reports', 'tool'].map(id => ({ id, label: id, type: 'backend' }));
  const connections = [
    ['capture', 'store'], ['index', 'store'], ['import', 'events'], ['import', 'store'],
    ['sync', 'store'], ['sync', 'api'], ['sync', 'cli'], ['timeline', 'reader'],
    ['reader', 'store'], ['reports', 'query'], ['tool', 'query'], ['query', 'store'],
  ].map(([from, to]) => ({ from, to, label: 'Event' }));
  const layout = uncrossedLayout(components, connections, [['capture', 'reader', 'timeline'], ['index', 'import', 'sync']]);
  const [upper, lower] = [...layout.boundaries].sort((a, b) => a.y - b.y);
  const store = layout.components.find(box => box.id === 'store');
  assert.ok(upper.y + upper.height < store.y && store.y + store.height < lower.y);
  assert.equal(layout.labels.length, connections.length);
  for (const link of layout.connections) {
    assert.ok(link.points.length <= 3, `${link.from} to ${link.to} should need at most one turn`);
  }
});

test('two independent branches read through the shared service between frames', () => {
  const components = ['capture', 'store', 'index', 'import', 'reader', 'publish', 'query', 'archive', 'cli']
    .map(id => ({ id, label: id, type: 'backend' }));
  const connections = [
    ['capture', 'store'], ['index', 'store'], ['import', 'store'], ['reader', 'store'],
    ['store', 'publish'], ['query', 'store'], ['publish', 'archive'], ['cli', 'query'],
  ].map(([from, to]) => ({ from, to, label: 'Event' }));
  const frames = [['capture', 'reader'], ['index', 'import']];
  for (const links of [connections, [...connections].reverse()]) {
    const layout = uncrossedLayout(components, links, frames);
    const box = id => layout.components.find(node => node.id === id);
    const [upper, lower] = [...layout.boundaries].sort((a, b) => a.y - b.y);
    const row = ['cli', 'query', 'store', 'publish', 'archive'].map(box);
    for (const [i, node] of row.entries()) {
      assert.ok(node.y > upper.y + upper.height && node.y + node.height < lower.y);
      if (i) assert.ok(row[i - 1].x + row[i - 1].width < node.x, node.id);
    }
    assert.equal(layout.labels.length, connections.length);
    for (const link of layout.connections) assert.equal(link.points.length, 2, link.from + ' to ' + link.to);
  }
});

test('wide fans leave the side branches clear without wrapping the outer members', () => {
  for (const lower of [['read', 'post', 'send'], ['read', 'post', 'send', 'batch']]) {
    const frames = [['app', 'site', 'api', 'jobs'], lower];
    const peers = [...frames.flat(), 'query', 'publish'];
    const components = [...peers, 'store', 'cli', 'archive'].map(id => ({ id, label: id, type: 'backend' }));
    const leaves = lower.length === 3 ? [['query', 'cli'], ['publish', 'archive']] : [['app', 'cli'], ['read', 'archive']];
    const connections = [...peers.map(id => ['store', id]), ...leaves]
      .map(([from, to]) => ({ from, to, label: 'Event' }));
    const layout = uncrossedLayout(components, connections, frames);
    assert.equal(layout.labels.length, connections.length);
    for (const link of layout.connections) assert.ok(link.points.length <= 3, link.from + ' to ' + link.to);
  }
});

test('a fan with a shared hub leaves an outside lane for a connection that skips the hub', () => {
  const ids = ['capture', 'tray', 'ui', 'db', 'etl', 'ingest', 'worklog', 'llm', 'pm', 'cli', 'mcp', 'skill',
    'agents', 'provider', 'trackers'];
  const widths = [250, 220, 210, 260, 220, 200, 220, 180, 210, 250, 170, 180, 250, 180, 260];
  const components = ids.map((id, i) => ({ id, label: id, type: 'backend', size: [widths[i], 60] }));
  const connections = [
    ['capture', 'db'], ['tray', 'db'], ['ui', 'tray'], ['etl', 'db'], ['ingest', 'agents'], ['ingest', 'db'],
    ['worklog', 'db'], ['worklog', 'llm'], ['llm', 'provider'], ['pm', 'db'], ['pm', 'trackers'],
    ['tray', 'pm'], ['cli', 'db'], ['mcp', 'cli'], ['skill', 'cli'],
  ].map(([from, to]) => ({ from, to, label: from === 'ui' ? 'read and write changes' : 'event' }));
  const layout = uncrossedLayout(components, connections, [
    ['capture', 'tray', 'ui'], ['etl', 'ingest', 'worklog', 'llm', 'pm'], ['cli', 'mcp', 'skill'],
  ]);
  assert.equal(layout.connections.find(edge => edge.to === 'provider').points.length, 2);
  assert.equal(layout.labels.length, connections.length);
});

test('reciprocal peers can switch flanks while a terminal stays below its producers', () => {
  const components = ['client', 'api', 'events', 'dispatch', 'runtime', 'store', 'coordinator', 'workers']
    .map(id => ({ id, label: id, type: 'backend', size: [180, 60] }));
  const connections = [
    ['client', 'api'], ['api', 'client'], ['client', 'events'], ['events', 'client'],
    ['coordinator', 'api'], ['workers', 'api'], ['api', 'coordinator'], ['dispatch', 'workers'],
    ['runtime', 'coordinator'], ['runtime', 'workers'], ['coordinator', 'runtime'], ['workers', 'runtime'],
    ['runtime', 'events'], ['dispatch', 'store'], ['runtime', 'store'],
  ].map(([from, to]) => ({ from, to, label: 'events' }));
  const layout = uncrossedLayout(components, connections, [['api', 'events', 'dispatch', 'runtime']]);
  const byId = new Map(layout.components.map(card => [card.id, card]));
  const store = byId.get('store');
  for (const id of ['runtime', 'dispatch']) assert.ok(store.y > byId.get(id).y);
  assert.ok(layout.connections.every(edge => edge.points.length <= 4));
});

test('two peers can reply and report independently beside a shared store', () => {
  const components = ['client', 'api', 'runtime', 'coordinator', 'worker', 'dispatch', 'store']
    .map(id => ({ id, label: id, type: 'backend', sublabel: 'Local service' }));
  const connections = [
    ['client', 'api'], ['api', 'client'], ['api', 'runtime'], ['runtime', 'api'],
    ['runtime', 'coordinator'], ['coordinator', 'runtime'], ['coordinator', 'dispatch'],
    ['dispatch', 'runtime'], ['runtime', 'worker'], ['worker', 'runtime'],
    ['worker', 'dispatch'], ['dispatch', 'store'], ['runtime', 'store'],
  ].map(([from, to], i) => ({ from, to, label: ['Request', 'Reply', 'Start process', 'Publish updates'][i % 4] }));
  const layout = uncrossedLayout(components, connections, [['api', 'runtime', 'dispatch'], ['coordinator', 'worker']]);
  assert.equal(layout.labels.length, connections.length);
  assert.ok(layout.connections.filter(edge => edge.points.length === 2).length >= 9);
  assert.ok(layout.connections.every(edge => edge.points.length <= 4));
  const byId = new Map(layout.components.map(card => [card.id, card]));
  assert.ok(byId.get('store').y > byId.get('runtime').y);
});

test('three sibling callbacks reach a shared receiver without cutting through a storage branch', () => {
  const ids = ['store', 'core', 'input', 'editor', 'sender', 'reader', 'socket', 'queue', 'writer', 'api'];
  const widths = [220, 160, 200, 220, 220, 200, 180, 220, 220, 220];
  const components = ids.map((id, i) => ({ id, label: id, type: 'backend', size: [widths[i], 60] }));
  const connections = [
    ['writer', 'api'], ['core', 'sender'], ['input', 'socket'], ['sender', 'writer'], ['input', 'api'],
    ['sender', 'socket'], ['core', 'queue'], ['reader', 'api'], ['api', 'core'], ['queue', 'sender'],
    ['core', 'store'], ['socket', 'core'], ['sender', 'reader'], ['editor', 'api'], ['sender', 'editor'],
  ].map(([from, to], i) => ({ from, to, label: ['events', 'update', '投递队列', 'process', 'read only'][i % 5] }));
  const layout = uncrossedLayout(components, connections, [
    ['core', 'sender', 'socket', 'queue', 'api'], ['editor', 'reader', 'writer'],
  ]);
  assert.equal(layout.labels.length, connections.length);
  assert.equal(layout.connections.find(edge => edge.to === 'store').points.length, 2);
});

for (const relay of [false, true]) {
  test(`paired clients keep separate request and reply ports while reporting ${relay ? 'via a proxy' : 'to the gateway'}`, () => {
    const ids = ['client', 'gateway', relay ? 'proxy' : 'engine', 'broker', 'cache', 'editor', 'viewer'];
    const components = ids.map(id => ({ id, label: id, type: 'backend' }));
    const peers = ['editor', 'viewer'];
    const connections = [
      ['client', 'gateway', 'Open session'], ['gateway', 'client', 'Session id'],
      ...(relay ? [['proxy', 'gateway', 'Events'], ['gateway', 'broker', 'Run'], ['broker', 'cache', 'State']]
        : [['gateway', 'engine', 'Connect'], ['engine', 'broker', 'Run'], ['engine', 'cache', 'State']]),
      ['broker', 'gateway', 'Output'],
      ...peers.flatMap(id => [
        ['broker', id, 'Send command'], [id, 'broker', 'Status'], [id, relay ? 'proxy' : 'gateway', 'Report'],
      ]),
    ].map(([from, to, label]) => ({ from, to, label }));
    const core = relay ? ['gateway', 'broker'] : ['gateway', 'engine', 'broker'];
    const layout = uncrossedLayout(components, connections, [core, peers]);
    assert.equal(layout.labels.length, connections.length);
    for (const id of peers) {
      const request = layout.connections.find(c => c.from === 'broker' && c.to === id);
      const reply = layout.connections.find(c => c.from === id && c.to === 'broker');
      assert.equal(request.points.length, 2);
      assert.equal(reply.points.length, 2);
      assert.notDeepEqual(request.points[0], reply.points[1]);
      assert.notDeepEqual(request.points[1], reply.points[0]);
    }
  });
}

test('a terminal can sit beside a downward chain with room for its label or continue below it', () => {
  const boxes = new Map(['entry', 'service', 'store'].map((id, i) => {
    const y = [220, 340, 610][i];
    return [id, { id, x: 520, y, width: 140, height: 60, cx: 590, cy: y + 30 }];
  }));
  const boundaries = [{ wraps: ['entry', 'service'], x: 490, y: 190, width: 200, height: 240 }];
  const exit = { from: 'service', to: 'store', label: 'persist the entire transaction' };
  const moves = frameLanePlacements({ boxes, titles: { boundaries }, viewBox: [1200, 800] },
    [{ from: 'entry', to: 'service' }, exit], new Set(['store']), () => boundaries);
  const service = boxes.get('service');
  const stores = moves.map(candidate => candidate.get('store'));
  assert.ok(stores.every(store => store.cy >= service.cy));
  const width = connectionLabelBoxAt(exit, [0, 0]).width;
  assert.ok(stores.some(store => store.cy === service.cy
    && Math.abs(store.cx - service.cx) - (service.width + store.width) / 2 >= width));
});
