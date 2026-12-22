import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpatialGrid } from '../archify/renderers/shared/spatial-grid.mjs';

test('a query returns the items its box reaches, once each', () => {
  const grid = createSpatialGrid(100);
  const near = { id: 'near' };
  const far = { id: 'far' };
  grid.insert({ minX: 90, minY: 0, maxX: 210, maxY: 60 }, near);
  grid.insert({ minX: 900, minY: 900, maxX: 960, maxY: 960 }, far);
  assert.deepEqual(grid.query({ minX: 0, minY: 0, maxX: 140, maxY: 80 }), [near]);
  assert.deepEqual(grid.query({ minX: 850, minY: 850, maxX: 1000, maxY: 1000 }), [far]);
});

test('an item spanning several cells is reported once', () => {
  const grid = createSpatialGrid(100);
  const long = { id: 'long' };
  grid.insert({ minX: 0, minY: 0, maxX: 500, maxY: 40 }, long);
  assert.deepEqual(grid.query({ minX: 0, minY: 0, maxX: 500, maxY: 60 }), [long]);
});

test('an item with an unbounded box stays out of the buckets and never stalls', () => {
  const grid = createSpatialGrid(100);
  const huge = { id: 'huge' };
  const normal = { id: 'normal' };
  grid.insert({ minX: 0, minY: 0, maxX: Number.MAX_VALUE, maxY: Number.MAX_VALUE }, huge);
  grid.insert({ minX: 10, minY: 10, maxX: 20, maxY: 20 }, normal);
  assert.deepEqual(grid.query({ minX: 0, minY: 0, maxX: 30, maxY: 30 }), [normal, huge]);
});

test('a query that cannot be walked returns every item instead of stalling', () => {
  const grid = createSpatialGrid(100);
  const first = { id: 'first' };
  const second = { id: 'second' };
  grid.insert({ minX: 0, minY: 0, maxX: 20, maxY: 20 }, first);
  grid.insert({ minX: 500, minY: 500, maxX: 520, maxY: 520 }, second);
  const all = grid.query({ minX: -Number.MAX_VALUE, minY: -Number.MAX_VALUE, maxX: Number.MAX_VALUE, maxY: Number.MAX_VALUE });
  assert.deepEqual(all, [first, second]);
});

test('a legal but enormous box is answered without walking cells', () => {
  const grid = createSpatialGrid(1);
  const only = { id: 'only' };
  grid.insert({ minX: 0, minY: 0, maxX: 0, maxY: 0 }, only);
  assert.deepEqual(grid.query({ minX: 0, minY: 0, maxX: 1e9, maxY: 1e9 }), [only]);
});

test('repeated inserts of the same item are deduplicated in first-seen order across queries', () => {
  const grid = createSpatialGrid(50);
  const first = { id: 'first' };
  const second = { id: 'second' };
  const third = { id: 'third' };
  grid.insert({ minX: 0, minY: 0, maxX: 40, maxY: 40 }, first);
  grid.insert({ minX: 20, minY: 0, maxX: 80, maxY: 40 }, second);
  grid.insert({ minX: 10, minY: 0, maxX: 70, maxY: 40 }, first);
  grid.insert({ minX: 60, minY: 0, maxX: 90, maxY: 40 }, third);
  assert.deepEqual(grid.query({ minX: 0, minY: 0, maxX: 100, maxY: 50 }), [first, second, third]);
  // A subsequent narrower query must not retain stale marks from the prior query.
  assert.deepEqual(grid.query({ minX: 55, minY: 0, maxX: 95, maxY: 50 }), [second, first, third]);
});

test('overflow and normal inserts share deduplication in query order', () => {
  const grid = createSpatialGrid(100);
  const item = { id: 'both' };
  const other = { id: 'other' };
  grid.insert({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, item);
  grid.insert({ minX: 0, minY: 0, maxX: Number.MAX_VALUE, maxY: Number.MAX_VALUE }, item);
  grid.insert({ minX: 0, minY: 0, maxX: Number.MAX_VALUE, maxY: Number.MAX_VALUE }, other);
  assert.deepEqual(grid.query({ minX: 0, minY: 0, maxX: 20, maxY: 20 }), [item, other]);
});

test('stamp array growth preserves deduplication and order beyond 64 unique items', () => {
  const grid = createSpatialGrid(100);
  const items = Array.from({ length: 140 }, (_, i) => ({ id: i }));
  for (const item of items) {
    grid.insert({ minX: 0, minY: 0, maxX: 250, maxY: 20 }, item);
  }
  assert.deepEqual(grid.query({ minX: 0, minY: 0, maxX: 250, maxY: 20 }), items);
  assert.deepEqual(grid.query({ minX: 50, minY: 0, maxX: 150, maxY: 20 }), items);
});
