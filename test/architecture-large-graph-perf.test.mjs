import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { forRouting } from '../archify/renderers/architecture/architecture-boundaries.mjs';
import { createArchitectureRouter, createRouter } from '../archify/renderers/architecture/routing.mjs';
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

test('a locally over-budget edge does not consume the shared grid search cap', () => {
  const { metrics } = detour(true);
  assert.equal(metrics.gridSearchCount, 0);
  assert.equal(metrics.gridBudgetExhaustedCount, 0);
  assert.ok(metrics.gridAttempts.some(attempt => attempt.status === 'obstacle-budget-exceeded'));
});

test('oversized corridors do not starve a later routable blocked connection', () => {
  // Dense 9x9 cluster gives 81 tiny cards inside a tight bounding box.
  // Earlier short connections across rows/columns trigger >64 oversized corridor
  // rejections (>80 obstacles each) without ever entering the A* grid.
  const boxes = new Map();
  function add(id, x, y, width = 8, height = 8) {
    boxes.set(id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 });
  }
  for (let row = 0; row < 9; row += 1) {
    for (let col = 0; col < 9; col += 1) {
      add(`d${row}_${col}`, 100 + col * 18, 100 + row * 18);
    }
  }
  const crowdedLinks = [];
  for (let row = 0; row < 9; row += 1) {
    for (let startCol = 0; startCol < 3; startCol += 1) {
      crowdedLinks.push({
        id: `crowd_${row}_${startCol}`,
        from: `d${row}_${startCol}`,
        to: `d${row}_${startCol + 6}`,
        fromSide: 'right',
        toSide: 'left',
      });
    }
  }
  // Sparse blocked connection far from the dense cluster so its local corridor fits <= 80.
  add('lateSrc', 1400, 1400, 80, 60);
  add('lateDst', 1900, 1400, 80, 60);
  add('lateWall', 1640, 1340, 80, 180);
  const lateLink = {
    id: 'lateBlocked', from: 'lateSrc', to: 'lateDst', fromSide: 'right', toSide: 'left',
  };
  const router = createArchitectureRouter(boxes, [...crowdedLinks, lateLink], {
    automaticPlacement: true,
  });
  const points = router.pathFor(lateLink).points;
  const metrics = router.routingMetrics();
  const oversized = metrics.gridAttempts.filter(attempt => (
    attempt.relationship.startsWith('crowd_') && attempt.status === 'obstacle-budget-exceeded'
  ));
  assert.ok(oversized.length >= metrics.maximumGridSearchCount,
    `expected >=${metrics.maximumGridSearchCount} oversized rejections, got ${oversized.length}`);
  const lateAttempts = metrics.gridAttempts.filter(attempt => attempt.relationship === 'lateBlocked');
  assert.ok(lateAttempts.some(attempt => attempt.status === 'routed' && attempt.accepted),
    `expected lateBlocked to still get a search slot and route cleanly, saw ${JSON.stringify(lateAttempts)}`);
  assert.equal(metrics.gridBudgetExhaustedCount, 0);
  assert.ok(!polylineSegments(points).some(segment => segmentIntersectsRect(segment, boxes.get('lateWall'), 2)));
});

test('default-mode 32-node architecture retries with a shorter stub after 24px hits node budget', () => {
  const components = [
    { id: 'source', label: 'Source', type: 'backend', pos: [40, 200], size: [100, 60] },
    { id: 'target', label: 'Target', type: 'backend', pos: [500, 200], size: [100, 60] },
    { id: 'wall', label: 'Wall', type: 'backend', pos: [255, 90], size: [80, 280] },
    ...Array.from({ length: 29 }, (_, i) => ({
      id: 'c' + i, label: 'C' + i, type: 'backend',
      pos: [710 + 150 * i, 800 + 115 * i], size: [100, 60],
    })),
  ];
  const link = { id: 'edge', from: 'source', to: 'target', fromSide: 'right', toSide: 'left' };
  const diagram = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Stub Retry', quality_profile: 'standard' },
    components, connections: [link],
  };
  const plan = compileArchitecture(diagram);
  plan.validateArchitecture();

  const router = createArchitectureRouter(plan.composition.boxes, [link], { automaticPlacement: true });
  const points = router.pathFor(link).points;
  const attempts = router.routingMetrics().gridAttempts.filter(attempt => attempt.relationship === 'edge');
  assert.equal(attempts[0]?.status, 'node-budget-exceeded');
  assert.equal(attempts[1]?.status, 'routed');
  assert.equal(attempts[1]?.accepted, true);
  assert.ok(!polylineSegments(points).some(segment => segmentIntersectsRect(segment, plan.composition.boxes.get('wall'), 2)));
});

test('shared router crossingFreeGridFirst falls back to relaxed search after strict hits node budget', () => {
  const boxes = new Map();
  function add(id, x, y, width = 100, height = 60) {
    boxes.set(id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 });
  }
  add('source', 40, 200);
  add('target', 500, 200);
  add('wall', 255, 90, 80, 280);
  add('x1', 160, 20, 60, 40);
  add('x2', 410, 420, 60, 40);
  for (let i = 0; i < 28; i += 1) {
    add('d' + i, 710 + 150 * i, 800 + 115 * i);
  }
  const cross = { id: 'cross', from: 'x1', to: 'x2', via: [[190, 120], [440, 120], [440, 320]] };
  const main = { id: 'main', from: 'source', to: 'target', fromSide: 'right', toSide: 'left' };
  const router = createRouter(boxes, [cross, main], { crossingFreeGridFirst: true, componentGapPx: 10 });
  const points = router.pathFor(main).points;
  const attempts = router.routingMetrics().gridAttempts.filter(attempt => attempt.relationship === 'main');
  assert.ok(attempts.some(attempt => attempt.status === 'node-budget-exceeded' && attempt.inputAvoidedSegmentCount > 0),
    `expected strict attempt to hit node budget, saw ${JSON.stringify(attempts)}`);
  assert.ok(attempts.some(attempt => attempt.status === 'routed' && attempt.accepted && attempt.inputAvoidedSegmentCount === 0),
    `expected relaxed fallback to route cleanly, saw ${JSON.stringify(attempts)}`);
  assert.ok(!polylineSegments(points).some(segment => segmentIntersectsRect(segment, boxes.get('wall'), 2)));
});

test('default-mode 80-node router stays within the shared grid search budget', t => {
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
  const boxes = new Map(components.map((component, index) => {
    const x = 40 + (index % 10) * 160;
    const y = 40 + Math.floor(index / 10) * 120;
    return [component.id, { id: component.id, x, y, width: 110, height: 60, cx: x + 55, cy: y + 30 }];
  }));
  const start = performance.now();
  const router = createArchitectureRouter(boxes, connections, {
    automaticPlacement: true,
    frames: forRouting(boundaries.map((boundary, index) => ({
      x: 20, y: 20 + index * 120, width: 1620, height: 100,
    }))),
  });
  const metrics = router.routingMetrics();
  t.diagnostic(`80n/97e default router: ${(performance.now() - start).toFixed(1)} ms, searches: ${metrics.gridSearchCount}/${metrics.maximumGridSearchCount}`);
  assert.ok(metrics.gridSearchCount <= metrics.maximumGridSearchCount);
  assert.equal(metrics.routeCount, connections.length);
  for (const conn of connections) {
    const points = router.pathFor(conn).points;
    assert.ok(points.length >= 2 && points.flat().every(Number.isFinite));
  }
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
