import { test } from 'node:test';
import assert from 'node:assert/strict';

import { gridCost } from '../archify/renderers/erd/grid-placement.mjs';

const grid = { origin: [40, 80], gapX: 64, gapY: 26 };

function random(seed) {
  return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
}

function shuffled(count, cols, rows, next) {
  const order = [...Array(count).keys(), ...Array(cols * rows - count).fill(-1)];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function fixture(count, linkCount, next) {
  const boxes = Array.from({ length: count }, () => ({ width: 120 + Math.floor(next() * 140), height: 60 + Math.floor(next() * 120) }));
  const links = [];
  for (let i = 1; i < count; i++) links.push({ from: i, to: Math.floor(next() * i), generalization: next() < 0.25 });
  while (links.length < linkCount) {
    const from = Math.floor(next() * count), to = Math.floor(next() * count);
    if (from !== to) links.push({ from, to, generalization: false, gap: next() < 0.5 ? 90 : undefined });
  }
  return { boxes, links };
}

test('a swap trial cutoff never changes a cost below it and never reports less than the cutoff', () => {
  const next = random(7);
  for (const options of [{}, { centreHubs: true, sameRowPenalty: 8 }, { centreHubs: true, sameRowPenalty: 8, clusterHubs: true }]) {
    for (let round = 0; round < 20; round++) {
      const { boxes, links } = fixture(20, 24, next);
      const cols = 4 + (round % 2), rows = Math.ceil(20 / cols) + 1;
      const cost = gridCost(boxes, links, grid, cols, rows, 1200, options);
      for (let trial = 0; trial < 40; trial++) {
        const order = shuffled(20, cols, rows, next);
        const full = cost(order);
        for (const cutoff of [full, full + 0.0001, full - 1, full - 40, full / 2, full + 40]) {
          const value = cost(order, cutoff);
          if (full < cutoff) assert.equal(value, full);
          else assert.ok(value >= cutoff, `${value} < ${cutoff}`);
        }
      }
    }
  }
});

test('only proper crossings between independent links add crossing cost', () => {
  const boxes = Array.from({ length: 4 }, () => ({ width: 100, height: 80 }));
  const a = { from: 0, to: 1 }, b = { from: 2, to: 3 };
  // Inclusion-exclusion leaves only the pair term of the two links.
  const pairCost = order => {
    const cost = links => gridCost(boxes, links, grid, 3, 3, 2000)(order);
    return cost([a, b]) - cost([a]) - cost([b]) + cost([]);
  };
  const cells = (...slots) => {
    const order = Array(9).fill(-1);
    slots.forEach((slot, box) => { order[slot] = box; });
    return order;
  };
  assert.ok(pairCost(cells(0, 8, 2, 6)) > 1, 'diagonals cross at the centre');
  assert.ok(pairCost(cells(0, 5, 3, 2)) > 1, 'steep and shallow diagonals cross');
  for (const [name, order] of [
    ['parallel diagonals', cells(0, 4, 1, 5)],
    ['a row link beside a column link', cells(0, 1, 2, 5)],
    ['an end touching the other link', cells(0, 2, 1, 7)],
    ['disjoint bounds', cells(0, 1, 6, 7)],
    ['perpendicular links that do not meet', cells(0, 2, 5, 8)],
  ]) {
    assert.ok(Math.abs(pairCost(order)) < 1e-6, name);
  }
});
