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

test('lifecycle desktop floor checks displayed roles even above the legacy projection floor', async () => {
  const { observation } = await import('../archify/bin/visual-check-observation.mjs');
  const inspect = (nodeTitle, legend) => observation({
    width: 1440, height: 900, theme: 'light',
    metrics: { diagramType: 'lifecycle', minimumProjectedNodeTextPx: 10,
      firstScreen: { minimumDisplayedPx: { nodeTitle, legend, sublabel: 10, tag: null } } },
  });
  assert.equal(inspect(12, 10).readabilityOk, true);
  assert.equal(inspect(11.99, 10).readabilityOk, false);
  assert.equal(inspect(12, 9.99).readabilityOk, false);
});

test('architecture checks every displayed role at the desktop reading width', async () => {
  const { observation } = await import('../archify/bin/visual-check-observation.mjs');
  for (const role of ['nodeTitle', 'sublabel', 'tag', 'region', 'edgeLabel', 'legend']) {
    const floor = role === 'nodeTitle' ? 12 : 10;
    const inspect = value => observation({
      width: 1440, height: 900, theme: 'light',
      metrics: { diagramType: 'architecture', minimumProjectedNodeTextPx: 10,
        firstScreen: { minimumDisplayedPx: { [role]: value } } },
    });
    assert.equal(inspect(floor).readabilityOk, true);
    assert.equal(inspect(floor - 0.01).readabilityOk, false);
  }
});
