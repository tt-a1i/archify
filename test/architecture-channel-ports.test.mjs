import assert from 'node:assert/strict';
import test from 'node:test';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { refineTracks } from '../archify/renderers/shared/side-channels.mjs';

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
