import { runRendererInProcess } from './helpers/renderer.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeRoutePoints, properSegmentIntersection } from '../archify/renderers/shared/geometry.mjs';

const renderer = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));

async function render(t, components, connections) {
  const directory = mkdtempSync(join(tmpdir(), 'archify-reflow-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, 'input.json');
  writeFileSync(input, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Service dependencies', output: 'chart.html' },
    components: components.map(([id, size]) => ({
      id, label: id[0].toUpperCase() + id.slice(1), type: 'backend', size,
    })),
    connections: connections.map(([from, to, label]) => ({ from, to, label })),
  }));
  const result = await runRendererInProcess([renderer, input, '--layout-json'], { cwd: directory });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

const ids = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}-${i}`);
const distance = ([x, y], [u, v]) => Math.abs(x - u) + Math.abs(y - v);
const routeLength = points => points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0);

function crossingCount(routes) {
  const paths = routes.map(({ points }) => points.slice(1).map((to, i) => [points[i], to]));
  return paths.reduce((total, path, i) => total + paths.slice(i + 1).filter(other =>
    path.some(([a, b]) => other.some(([c, d]) => properSegmentIntersection(a, b, c, d)))).length, 0);
}

for (const hubCount of [2, 3]) for (const sharedCount of [3, 4, 5]) for (const hasPrivate of [false, true]) {
  test(`${hubCount} hubs share a compact column of ${sharedCount} sinks${hasPrivate ? ' and one private sink' : ''}`, async t => {
    const hubs = ids('hub', hubCount);
    const sinks = ids('store', sharedCount);
    const allSinks = hasPrivate ? [...sinks, `store-${sharedCount}`] : sinks;
    const layout = await render(t, [
      ['entry', [150, 64]], ...hubs.map(id => [id, [140, 108]]), ...allSinks.map(id => [id, [145, 64]]),
    ], [
      ['entry', hubs[0], 'Start request'],
      ...hubs.flatMap(hub => sinks.map(sink => [hub, sink])),
      ...(hasPrivate ? [[hubs[0], allSinks.at(-1)]] : []),
    ]);
    const cards = new Map(layout.components.map(card => [card.id, card]));
    const centerY = id => cards.get(id).y + cards.get(id).height / 2;
    const ordered = allSinks.toSorted((a, b) => centerY(a) - centerY(b));
    const barycenter = id => {
      const incoming = layout.connections.filter(route => route.to === id);
      return incoming.reduce((sum, route) => sum + centerY(route.from), 0) / incoming.length;
    };
    assert.ok(ordered.every(id => cards.get(id).x === cards.get(ordered[0]).x), 'sinks share a column');
    assert.ok(ordered.slice(1).every((id, i) => barycenter(ordered[i]) <= barycenter(id)), 'sinks follow hub barycenters');
    const fan = layout.connections.filter(route => hubs.includes(route.from));
    for (const { from, to, points } of fan) {
      const [x, y] = points[0];
      const [u, v] = points.at(-1);
      const [nextX, nextY] = points[1];
      assert.ok((nextX - x) * (u - x) + (nextY - y) * (v - y) > 0, `${from} faces ${to}`);
      assert.ok(routeLength(points) <= distance(points[0], points.at(-1)) + 64, `${from} to ${to} stays local`);
    }
    const total = fan.reduce((sum, route) => sum + routeLength(route.points), 0);
    assert.ok(total / fan.length < 250, `mean fan route length is ${total / fan.length}`);
    if (hubCount === 2) assert.equal(crossingCount(fan), 0);
  });
}

async function renderChain(t, length, branches, wide = false) {
  const chain = ids('stage', length);
  const leaves = ids('helper', branches);
  const layout = await render(t, [...chain, ...leaves].map(id => [id, [wide ? 92 : 132, 60]]), [
    ...chain.slice(1).map((id, i) => [chain[i], id, wide ? 'Send' : 'Forward request']),
    ...leaves.map((id, i) => [chain[length - 2 - i], id, wide ? 'Send' : 'Export results']),
  ]);
  assert.equal(layout.connections.length, length + branches - 1);
  assert.equal(crossingCount(layout.connections), 0);
  assert.ok(layout.connections.every(route => normalizeRoutePoints(route.points).length === 2), 'all relationships have straight shafts');
  return layout;
}

for (const length of [6, 7, 8, 9]) for (const branches of [1, 2, 3]) {
  test(`a ${length}-stage tall chain with ${branches} side cards folds without extra bends`, async t => {
    const { viewBox: [width, height] } = await renderChain(t, length, branches);
    assert.ok(height < 720 && width / height > 1, `folded canvas is ${width} × ${height}`);
  });
}

test('an overwide chain folds into rows with straight relationships', async t => {
  const { viewBox: [width, height] } = await renderChain(t, 6, 1, true);
  assert.ok(width < 800 && height >= width / 1.75, `folded canvas is ${width} × ${height}`);
});

function assertDirectLink(layout, from, to, reciprocal = false) {
  const forward = layout.connections.find(route => route.from === from && route.to === to);
  const path = normalizeRoutePoints(forward.points);
  assert.equal(path.length, 2, `${from} to ${to} has a straight shaft`);
  const along = path[0][0] === path[1][0] ? 1 : 0;
  const across = 1 - along;
  const [start, end] = [path[0][along], path[1][along]].sort((a, b) => a - b);
  for (const card of layout.components.filter(card => card.id !== from && card.id !== to)) {
    const near = along ? card.y : card.x;
    const far = near + (along ? card.height : card.width);
    const acrossStart = along ? card.x : card.y;
    const acrossSize = along ? card.width : card.height;
    const lane = path[0][across];
    assert.ok(far <= start || near >= end || lane < acrossStart || lane > acrossStart + acrossSize,
      `${card.id} stays out of the direct link corridor`);
  }
  if (reciprocal) {
    const reverse = layout.connections.find(route => route.from === to && route.to === from);
    const back = normalizeRoutePoints(reverse.points);
    assert.equal(back.length, 2, `${to} to ${from} has a straight shaft`);
    assert.equal(back[0][across], back[1][across], 'both arrows follow the same axis');
    assert.ok((path[1][along] - path[0][along]) * (back[1][along] - back[0][along]) < 0);
    const separation = Math.abs(path[0][across] - back[0][across]);
    assert.ok(separation >= 18 && separation <= 44, `shaft separation is ${separation}`);
  }
}

const triangleCards = [['a', [120, 60]], ['b', [150, 60]], ['c', [146, 60]]];
const triangleLinks = [['a', 'c', 'Load editor'], ['a', 'b', 'Start here'], ['b', 'c', 'Apply changes']];

for (const reciprocal of [false, true]) for (const hasTail of [false, true]) {
  test(`a ${reciprocal ? 'reciprocal' : 'one-way'} skip link passes beside the intermediate card${hasTail ? ' in a four-card flow' : ''}`, async t => {
    const cards = [...triangleCards, ...(hasTail ? [['d', [125, 60]]] : [])];
    const links = [...triangleLinks, ...(reciprocal ? [['c', 'a', 'Notify host']] : []),
      ...(hasTail ? [['c', 'd', 'Save output']] : [])];
    const layout = await render(t, cards, links);
    assertDirectLink(layout, 'a', 'c', reciprocal);
    assert.equal(crossingCount(layout.connections), 0);
    assert.ok(layout.connections.reduce((sum, route) => sum + normalizeRoutePoints(route.points).length - 2, 0) <= 2);
  });
}

test('declaring a reply first keeps the request and both proxy links direct', async t => {
  const links = [
    ['client', 'proxy', 'Request'], ['proxy', 'api', 'Forward'], ['api', 'proxy', 'Reply'],
  ];
  for (const order of [links, [...links].reverse()]) {
    const layout = await render(t, [['client'], ['proxy'], ['api']], order);
    assert.deepEqual(layout.connections.map(({ from, to }) => [from, to]),
      order.map(([from, to]) => [from, to]), 'the report keeps the authored order and directions');
    assertDirectLink(layout, 'client', 'proxy');
    assertDirectLink(layout, 'proxy', 'api', true);
  }
});

test('a reciprocal shortcut follows the one-way request path even when the proxy is declared first', async t => {
  const links = [['client', 'api'], ['client', 'proxy'], ['proxy', 'api'], ['api', 'client']];
  for (const order of [links, [...links].reverse()]) {
    const layout = await render(t, [['proxy'], ['client'], ['api']], order);
    const x = new Map(layout.components.map(card => [card.id, card.x]));
    assert.ok(x.get('client') < x.get('proxy') && x.get('proxy') < x.get('api'),
      'the request reads from client through proxy to API');
    assertDirectLink(layout, 'client', 'proxy');
  }
});

test('parallel same-direction links keep one-way reachability for reciprocal tiebreaking', async t => {
  const links = [
    ['client', 'api'],
    ['client', 'proxy', 'HTTP'],
    ['client', 'proxy', 'Metrics'],
    ['proxy', 'api'],
    ['api', 'client'],
  ];
  for (const order of [links, [...links].reverse()]) {
    const layout = await render(t, [['proxy'], ['client'], ['api']], order);
    const x = new Map(layout.components.map(card => [card.id, card.x]));
    assert.ok(x.get('client') < x.get('proxy') && x.get('proxy') < x.get('api'),
      'parallel request edges still keep client before proxy and API');
  }
});

test('a displaced intermediate card keeps its reciprocal neighbor aligned', async t => {
  const layout = await render(t, [...triangleCards, ['d', [125, 60]], ['e', [150, 60]],
    ...['g', 'h', 'i'].map(id => [id, [140, 60]])], [
    triangleLinks[0], ['c', 'a', 'Notify host'], ...triangleLinks.slice(1),
    ['a', 'g', 'Read storage'], ['c', 'h', 'Commit history'], ['c', 'i', 'Render shapes'],
    ['b', 'd', 'Send updates'], ['d', 'b', 'Get updates'], ['b', 'e', 'Save output'],
  ]);
  assertDirectLink(layout, 'a', 'c', true);
  assertDirectLink(layout, 'b', 'd', true);
  assert.equal(crossingCount(layout.connections), 0);
  assert.ok(layout.connections.reduce((sum, route) => sum + normalizeRoutePoints(route.points).length - 2, 0) <= 4);
});

test('a reciprocal skip link also clears an intermediate card in a column', async t => {
  const cards = triangleCards.map(([id], i) => [id, [300 + 8 * i, 60]]);
  const layout = await render(t, cards, [...triangleLinks, ['c', 'a', 'Notify host']]);
  assertDirectLink(layout, 'a', 'c', true);
  assert.equal(crossingCount(layout.connections), 0);
  const { points } = layout.connections.find(route => route.from === 'a' && route.to === 'c');
  assert.equal(points[0][0], points.at(-1)[0], 'the main flow keeps its vertical reading direction');
});

test('a diagonal reciprocal pair can align with another neighbor still attached', async t => {
  const layout = await render(t, [...triangleCards, ['d', [125, 60]]], [
    triangleLinks[0], ['c', 'a', 'Notify host'], ...triangleLinks.slice(1), ['b', 'd', 'Save output'],
  ]);
  assertDirectLink(layout, 'a', 'c', true);
  assert.equal(crossingCount(layout.connections), 0);
});

test('a tall vertical chain with return and shortcut edges folds into a compact canvas', async t => {
  const layout = await render(t, [
    ['api_gw', [160, 60]], ['checkout', [164, 60]], ['metrics', [160, 60]], ['alertmgr', [160, 60]],
    ['pager', [160, 60]], ['runbook', [149, 60]], ['slack', [160, 60]], ['status', [160, 60]],
  ], [
    ['api_gw', 'checkout', 'gRPC order'],
    ['checkout', 'metrics', 'export 5xx'],
    ['metrics', 'alertmgr', 'SLO breach'],
    ['alertmgr', 'pager', 'sev1 page'],
    ['alertmgr', 'slack', 'open thread'],
    ['pager', 'runbook', 'trigger checks'],
    ['runbook', 'checkout', 'health probe'],
    ['runbook', 'slack', 'post diagnostics'],
    ['slack', 'status', 'update incident'],
    ['pager', 'slack', 'ack status'],
  ]);
  const [width, height] = layout.viewBox;
  assert.ok(height < 720, `expected folded height < 720, got ${width} × ${height}`);
  assert.ok(width / height > 0.7, `expected balanced aspect ratio > 0.7, got ${width} × ${height}`);
  assert.equal(crossingCount(layout.connections), 0);
});
