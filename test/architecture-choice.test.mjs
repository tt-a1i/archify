import test from 'node:test';
import assert from 'node:assert/strict';
import { compositionCost } from '../archify/renderers/shared/composition-choice.mjs';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';

const diagram = { diagram_type: 'architecture', connections: [{ from: 'api', to: 'store' }] };

function measure(x, height) {
  return compositionCost(`<svg viewBox="0 0 800 500">
    <g data-node-id="api"><rect x="320" y="${200 - height}" width="160" height="${height}"/></g>
    <g data-node-id="store"><rect x="${x - 80}" y="360" width="160" height="60"/></g>
    <path data-edge-from="api" data-edge-to="store" data-composition-points="400,200;400,280;${x},280;${x},360"/>
    </svg>`, diagram, { rawCrossings: 0 });
}

test('empty space inside an architecture card cannot improve its score', () => {
  const natural = measure(200, 60);
  const padded = measure(200, 160);
  assert.ok(padded.coverage > natural.coverage);
  assert.equal(padded.score, natural.score);
});

test('downward architecture branches can fan out equally to either side', () => {
  assert.equal(measure(200, 60).score, measure(600, 60).score);
});

test('placementMemo reuses identical initial placements while separating hub-trunk eligibility', () => {
  const arch = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Memo test', quality_profile: 'showcase' },
    layout: { mode: 'auto' },
    components: [
      { id: 'api', label: 'API', type: 'backend' },
      { id: 'db', label: 'DB', type: 'database' },
    ],
    connections: [{ from: 'api', to: 'db', label: 'query' }],
  };
  const cache = new Map();
  const firstMemo = { cache, key: null, hit: false };
  const firstPlan = compileArchitecture(arch, { discoverFixes: false, placementStrategy: 'ranked', placementMemo: firstMemo });
  assert.ok(firstPlan);
  assert.equal(firstMemo.hit, false);
  assert.ok(firstMemo.key);
  cache.set(firstMemo.key, { marker: true });

  const dupMemo = { cache, key: null, hit: false };
  const dupPlan = compileArchitecture(arch, { discoverFixes: false, placementStrategy: 'median-ranks', placementMemo: dupMemo });
  assert.equal(dupPlan, null);
  assert.equal(dupMemo.hit, true);
  assert.equal(dupMemo.key, firstMemo.key);

  const hubMemo = { cache, key: null, hit: false };
  const hubPlan = compileArchitecture(arch, { discoverFixes: false, placementStrategy: 'balanced-hub', placementMemo: hubMemo });
  assert.ok(hubPlan);
  assert.equal(hubMemo.hit, false);
  assert.notEqual(hubMemo.key, firstMemo.key);
});
