import assert from 'node:assert/strict';
import test from 'node:test';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { frameReturnPlacements } from '../archify/renderers/architecture/frame-attachment-lanes.mjs';
import { refineTracks } from '../archify/renderers/shared/side-channels.mjs';
import { compactTracks, peerTracks } from '../archify/renderers/architecture/peer-columns.mjs';

for (const incoming of [false, true]) {
  test(`a busy ${incoming ? 'target' : 'source'} keeps its text-sized card and distinct ports`, () => {
    const components = Array.from({ length: 13 }, (_, i) => ({
      id: 'c' + i, label: 'Component', type: 'backend', sublabel: 'Runs requests',
    }));
    const connections = components.slice(1).map(({ id }) => ({
      from: incoming ? id : 'c0', to: incoming ? 'c0' : id, label: 'Reads persistent data',
    }));
    const plan = compileArchitecture({
      schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
      meta: { title: 'Fan', quality_profile: 'showcase' }, components, connections,
    }, { placementStrategy: 'compact-banks', discoverFixes: false });
    plan.validateArchitecture();
    const report = plan.buildLayoutReport();
    const hub = report.components[0];
    assert.ok(report.components.every(c => c.height === hub.height));
    assert.deepEqual(report.connections.map(c => c.label), connections.map(c => c.label));
    const ports = report.connections.map(c => c.points.at(incoming ? -1 : 0));
    assert.equal(new Set(ports.map(String)).size, connections.length);
    for (const [x, y] of ports) {
      const dx = Math.abs(x - hub.x - hub.width / 2);
      const dy = Math.abs(y - hub.y - hub.height / 2);
      assert.ok((dx === hub.width / 2 && dy < hub.height / 2)
        || (dy === hub.height / 2 && dx < hub.width / 2));
    }
  });
}

test('overlapping stairs from one bank to the other nest without double crossings', () => {
  const tracks = [[200, 237], [252, 523], [215, 305]].map(([start, end], i) => ({
    edge: { from: 'left', to: 'right' }, across: true, sign: 1, distance: 80 + 12 * i, start, end,
  }));
  refineTracks(tracks, 200, () => 0);
  const [upper, lower, middle] = tracks;
  assert.ok(lower.distance < middle.distance && middle.distance < upper.distance);
});

test('paired worker groups with busy internal rails fit at the desktop text floor', () => {
  const groups = ['a', 'b'].map(prefix => Array.from({ length: 14 }, (_, i) => prefix + i));
  const components = groups.flat().map(id => ({
    id, type: 'backend', label: 'Workers', sublabel: 'Fetch events',
  }));
  const boundaries = groups.map((wraps, i) => ({ kind: 'region', label: 'Services ' + i, wraps }));
  const link = (from, to) => ({ from, to, label: 'Send queued events' });
  const connections = [
    ...groups.flatMap(ids => ids.slice(1).map(id => link(ids[0], id))),
    ...groups[0].map((id, i) => link(id, groups[1][i])),
  ];
  const plan = compileArchitecture({
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Processing', quality_profile: 'showcase' }, components, connections, boundaries,
  }, { placementStrategy: 'compact-banks', discoverFixes: false });
  assert.ok(plan);
  plan.validateArchitecture();
  const report = plan.buildLayoutReport();
  assert.equal(new Set(report.components.map(c => c.x)).size, 2);
  assert.equal(report.connections.length, connections.length);
});

test('a broker facing reciprocal peers keeps its natural height when they also report to a collector', () => {
  const peers = ['worker', 'cache'];
  const boxes = new Map(['entry', 'broker', 'collector', ...peers].map(id => [
    id, { id, x: 0, y: 0, width: 144, height: 60 },
  ]));
  const titles = { boundaries: [{ wraps: ['entry', 'broker'] }, { wraps: peers }] };
  const connections = [
    ['entry', 'broker'], ['collector', 'entry'],
    ...peers.flatMap(id => [['broker', id], [id, 'broker'], [id, 'collector']]),
  ].map(([from, to]) => ({ from, to, label: 'Send update' }));
  const [{ moved }] = frameReturnPlacements({ boxes, titles }, connections);
  const broker = moved.get('broker');
  assert.equal(broker.height, boxes.get('broker').height);
  assert.ok(broker.width <= 256);
  for (const peer of peers.map(id => moved.get(id))) {
    assert.ok(peer.y > broker.y + broker.height);
    assert.ok(peer.x < broker.x + broker.width && peer.x + peer.width > broker.x);
  }
});

test('crowded tracks leave room for captions and arrowheads in both directions', () => {
  const center = [{ id: 'hub', height: 66, width: 188, cy: 50 }];
  const bank = [1, 2, 3].map(i => ({ id: 'leaf' + i, height: 66, width: 188, cy: 150 + i * 90 }));
  const boxes = new Map([...center, ...bank].map(c => [c.id, c]));
  for (const sign of [-1, 1]) {
    const edges = bank.map(({ id }) => sign > 0 ? { from: 'hub', to: id, label: 'Read data' }
      : { from: id, to: 'hub', label: 'Read data' });
    const tracks = peerTracks(center, bank, sign, edges, 0);
    const lanes = [...tracks.channels.values()];
    const reserve = lanes[0].width + 32;
    assert.equal(compactTracks(tracks, boxes, reserve + 28), false, 'cannot borrow from the label rail');
    assert.equal(compactTracks(tracks, boxes, reserve + 44), true);
    const offsets = lanes.map(t => t.labelAtEnd ? t.distance : reserve + 44 - t.distance).sort((a, b) => a - b);
    assert.ok(offsets[0] >= 20 && offsets.at(-1) <= 44);
    assert.ok(offsets.slice(1).every((x, i) => x - offsets[i] >= 12));
  }
});
