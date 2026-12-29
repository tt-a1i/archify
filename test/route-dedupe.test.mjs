import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRoutePoints, closeParallelRuns, routePointHash } from '../archify/renderers/architecture/routing-geometry.mjs';

test('route point dedupe compares coordinates when distinct routes share one hash bucket', () => {
  const first = [[247, 265], [248, 267]];
  const second = [[292, 156], [293, 158]];
  assert.equal(routePointHash(first), routePointHash(second));
  const seen = new Map();
  assert.equal(addRoutePoints(seen, first), true);
  assert.equal(addRoutePoints(seen, second), true);
  assert.equal(addRoutePoints(seen, first.map(point => [...point])), false);
  assert.equal(addRoutePoints(seen, second.map(point => [...point])), false);
  assert.equal(seen.size, 1);
  assert.equal(seen.get(routePointHash(first)).length, 2);
});

test('closeParallelRuns preserves parallel-segment order and payload fields', () => {
  const points = [[0, 0], [100, 0], [100, 50], [240, 50]];
  const peers = [[0, 10], [100, 10], [100, 62], [300, 62]];
  assert.deepEqual([...closeParallelRuns(points, peers, 12)], [
    { index: 0, across: 1, separation: -10, overlap: 100, peer: { start: [0, 10], end: [100, 10] }, gap: 12 },
    { index: 1, across: 0, separation: 0, overlap: 40, peer: { start: [100, 10], end: [100, 62] }, gap: 12 },
  ]);
});
