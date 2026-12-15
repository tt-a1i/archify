import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runRendererInProcess } from './helpers/cli.mjs';

const renderer = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));

async function layout(t, groups, links) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-tiers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spec = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Services', output: 'chart.html', quality_profile: 'showcase' },
    components: groups.flatMap(([type, ids]) => ids.map(id => ({ id, type, label: id.toUpperCase(), sublabel: 'Read data' }))),
    boundaries: groups.filter(([, , label]) => label).map(([, wraps, label]) => ({ kind: 'region', label, wraps })),
    connections: links.map(([from, to], i) => ({ from, to, label: ['Read status', 'Write events', 'Listen', 'List items'][i % 4] })),
  };
  const input = join(dir, 'input.json');
  writeFileSync(input, JSON.stringify(spec));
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
