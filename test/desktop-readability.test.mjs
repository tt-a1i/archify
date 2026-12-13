import assert from 'node:assert/strict';
import { test } from 'node:test';
import { meetsDesktopReadabilityFloor } from '../archify/renderers/shared/desktop-readability.mjs';

test('desktop readability can switch to the legacy budget as the canvas narrows', () => {
  assert.equal(meetsDesktopReadabilityFloor([2000, 1290], 11, 10), true);
  assert.equal(meetsDesktopReadabilityFloor([1999, 1290], 11, 10), false);
  assert.equal(meetsDesktopReadabilityFloor([1705, 1290], 11, 10), true);
});

test('desktop readability enforces the text floor at the wide reader viewport cap', () => {
  assert.equal(meetsDesktopReadabilityFloor([2467, 1500], 11, 10), true);
  assert.equal(meetsDesktopReadabilityFloor([2468, 1500], 11, 10), false);
});
