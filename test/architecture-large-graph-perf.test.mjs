import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { forRouting } from '../archify/renderers/architecture/architecture-boundaries.mjs';
import { createArchitectureRouter } from '../archify/renderers/architecture/routing.mjs';
import { polylineSegments, segmentIntersectsRect } from '../archify/renderers/shared/geometry.mjs';

function detour(dense) {
  const boxes = new Map();
  function add(id, x, y, width = 80, height = 60) {
    boxes.set(id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 });
  }
  add('source', 40, 200);
  add('target', 500, 200);
  add('wall', 255, 90, 80, 280);
  add('a', 40, 600);
  add('b', 240, 600);
  for (let i = 0; i < (dense ? 81 : 75); ++i) {
    if (dense) add('extra' + i, 140 + i % 10 * 11, 60 + Math.floor(i / 10) * 13, 8, 8);
    else add('extra' + i, 3000 + i * 100, 3000);
  }
  const link = { from: 'source', to: 'target', fromSide: 'right', toSide: 'left' };
  const router = createArchitectureRouter(boxes, [{ from: 'a', to: 'b', label: 'call' }, link], {
    automaticPlacement: true,
  });
  return { boxes, points: router.pathFor(link).points, metrics: router.routingMetrics() };
}

test('80 cards plus a reserved label still allow an obstacle-free detour', () => {
  const { boxes, points, metrics } = detour(false);
  assert.equal(metrics.conflictFallbackCount, 0);
  for (const box of boxes.values()) {
    if (box.id === 'source' || box.id === 'target') continue;
    assert.ok(!polylineSegments(points).some(segment => segmentIntersectsRect(segment, box, 2)), box.id);
  }
});

test('a locally over-budget edge stops grid and stub retries after one fallback', () => {
  const { metrics } = detour(true);
  assert.equal(metrics.gridSearchCount, 1);
  assert.equal(metrics.conflictFallbackCount, 1);
  assert.equal(metrics.gridAttempts.filter(attempt => attempt.status === 'fast-fallback').length, 1);
});

test('fast auto planning keeps all 80 components, 97 labelled edges and eight frames', t => {
  const components = Array.from({ length: 80 }, (_, i) => ({
    id: 'm' + i, label: 'Module ' + i, sublabel: 'pkg/mod' + i, type: 'backend',
  }));
  let seed = 42;
  const randomIndex = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * components.length);
  };
  const connections = Array.from({ length: 97 }, (_, i) => {
    const from = randomIndex(), to = randomIndex();
    return { id: 'e' + i, from: 'm' + from, to: 'm' + (from === to ? (to + 1) % 80 : to),
      label: (i < 79 ? 'call ' : 'dep ') + i };
  });
  const boundaries = Array.from({ length: 8 }, (_, i) => ({
    kind: 'region', label: 'Group ' + i, wraps: components.slice(i * 10, i * 10 + 10).map(c => c.id),
  }));
  const diagram = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Services', quality_profile: 'showcase' }, components, connections, boundaries,
  };
  const original = structuredClone(diagram);
  const start = performance.now();
  const { composition } = compileArchitecture(diagram, { qualityProfile: 'fast' });
  t.diagnostic(`80n/97e fast compile: ${(performance.now() - start).toFixed(1)} ms`);
  assert.deepEqual(diagram, original);
  assert.equal(composition.boxes.size, components.length);
  assert.equal(composition.titles.boundaries.length, boundaries.length);
  assert.deepEqual(composition.routes.map(route => route.relation.id), connections.map(edge => edge.id));
  assert.deepEqual(composition.labels.map(label => label.label), connections.map(edge => edge.label));
  assert.ok(composition.routes.every(route => route.points.length >= 2 && route.points.flat().every(Number.isFinite)));

  // Measure actual work, independent of host speed and parallel test load.
  const metrics = createArchitectureRouter(composition.boxes, connections, {
    fast: true, automaticPlacement: true, frames: forRouting(composition.titles.boundaries),
  }).routingMetrics();
  assert.ok(metrics.gridSearchCount <= metrics.maximumGridSearchCount);
  assert.ok(metrics.gridBudgetExhaustedCount <= connections.length);
  const exhausted = metrics.gridAttempts.filter(attempt => attempt.status === 'fast-fallback');
  assert.equal(new Set(exhausted.map(attempt => attempt.relationship)).size, metrics.gridBudgetExhaustedCount);
});

test('fast planning preserves authored routes, label anchors and validation', () => {
  const link = { from: 'a', to: 'b', label: 'save', fromSide: 'right', toSide: 'left',
    via: [[240, 110]], labelAt: [240, 85] };
  const diagram = {
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'Orders', quality_profile: 'showcase' },
    layout: { mode: 'auto' },
    components: [
      { id: 'a', label: 'Orders', type: 'backend', pos: [40, 80], size: [120, 60] },
      { id: 'b', label: 'Store', type: 'database', pos: [320, 80], size: [120, 60] },
    ],
    connections: [link],
  };
  const plan = compileArchitecture(diagram, { qualityProfile: 'fast' });
  plan.validateArchitecture();
  const { routes, labels: [label] } = plan.composition;
  assert.deepEqual(routes[0].points.slice(1, -1), link.via);
  assert.deepEqual([label.lx, label.ly], link.labelAt);
  diagram.components.push({ id: 'wall', label: 'Other', type: 'backend', pos: [180, 80], size: [120, 60] });
  const blocked = compileArchitecture(diagram, { qualityProfile: 'fast', discoverFixes: false });
  assert.throws(() => blocked.validateArchitecture(), /edge-through-node/);
});

test('reserved labels pushing a corridor over obstacle budget still allow the label-free retry', () => {
  const boxes = new Map();
  function add(id, x, y, width = 80, height = 60) {
    boxes.set(id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 });
  }
  add('source', 40, 200);
  add('target', 500, 200);
  add('wall', 255, 90, 80, 250);
  // 70 tiny components + source + target + wall + la + lb = 75 components (<= 80).
  // 10 parallel labeled edges on la->lb stay unobstructed and contribute reserved labels
  // inside the corridor, pushing the label-honouring obstacle set above gridObstacleLimit (80).
  for (let i = 0; i < 70; ++i) {
    const x = 140 + (i % 10) * 10;
    const y = 300 + Math.floor(i / 10) * 10;
    add('c' + i, x, y, 4, 4);
  }
  add('la', 140, 400, 40, 24);
  add('lb', 380, 400, 40, 24);
  const labelConnections = Array.from({ length: 10 }, (_, i) => ({
    id: 'lbl' + i, from: 'la', to: 'lb', label: 'lbl' + i,
  }));
  const link = { from: 'source', to: 'target', fromSide: 'right', toSide: 'left' };
  const router = createArchitectureRouter(boxes, [...labelConnections, link], {
    automaticPlacement: true,
  });
  const points = router.pathFor(link).points;
  const metrics = router.routingMetrics();
  const linkAttempts = metrics.gridAttempts.filter(attempt => attempt.relationship === 'source->target');
  assert.ok(linkAttempts.some(attempt => attempt.status === 'obstacle-budget-exceeded'),
    `expected initial label-honouring pass to hit obstacle budget, saw ${JSON.stringify(linkAttempts.map(a => a.status))}`);
  assert.ok(linkAttempts.some(attempt => attempt.accepted),
    'expected label-free retry to find an accepted obstacle-free route');
  assert.ok(!polylineSegments(points).some(segment => segmentIntersectsRect(segment, boxes.get('wall'), 2)),
    'route must clear wall via label-free retry');
  assert.equal(metrics.gridBudgetExhaustedCount, 0,
    'label-free retry should rescue without permanently exhausting grid');
});

test('reserved labels triggering node-budget-exceeded still allow the label-free retry and pass validation', () => {
  const components = [
    { id: 'src', label: 'Source', type: 'backend', pos: [40, 200], size: [80, 60] },
    { id: 'dst', label: 'Target', type: 'backend', pos: [500, 200], size: [80, 60] },
    { id: 'wall', label: 'Wall', type: 'backend', pos: [255, 160], size: [80, 140] },
  ];
  for (let i = 0; i < 47; i += 1) {
    components.push({
      id: 'g' + i, label: 'G' + i, type: 'backend',
      pos: [700 + i * 61, 1000 + i * 57], size: [40, 40],
    });
  }
  for (let i = 0; i < 6; i += 1) {
    components.push({ id: 'la' + i, label: 'A' + i, type: 'backend', pos: [40 + i * 19, 420 + i * 71], size: [50, 30] });
    components.push({ id: 'lb' + i, label: 'B' + i, type: 'backend', pos: [220 + i * 23, 420 + i * 71], size: [50, 30] });
  }
  const connections = [
    ...Array.from({ length: 6 }, (_, i) => ({
      id: 'lbl' + i, from: 'la' + i, to: 'lb' + i, label: 'call-' + i,
    })),
    { id: 'blocked', from: 'src', to: 'dst', fromSide: 'right', toSide: 'left' },
  ];
  const diagram = {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Node Budget Retry', quality_profile: 'standard' },
    layout: { mode: 'manual' },
    components, connections,
  };
  const plan = compileArchitecture(diagram);
  plan.validateArchitecture();

  const router = createArchitectureRouter(plan.composition.boxes, connections);
  const attempts = router.routingMetrics().gridAttempts.filter(attempt => attempt.relationship === 'blocked');
  assert.equal(attempts[0]?.status, 'node-budget-exceeded');
  assert.equal(attempts[1]?.status, 'routed');
  assert.equal(attempts[1]?.accepted, true);
  assert.equal(router.routingMetrics().gridBudgetExhaustedCount, 0);
});
