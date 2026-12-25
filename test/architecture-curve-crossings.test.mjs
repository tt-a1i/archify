import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { roundedRoutePaths } from '../archify/renderers/architecture/architecture-composition.mjs';
import { architectureRouteAdvisories } from '../archify/renderers/architecture/architecture-validation.mjs';
import { analyzeSvgPath } from '../archify/renderers/shared/svg-path-analysis.mjs';
import {
  prepareCrossingPath, visibleCrossings, drawnPathRectClearance, drawnPathViolatesClearance, countRoundedRectCrossings,
} from '../archify/renderers/shared/route-crossings.mjs';

const spec = name => fileURLToPath(new URL(`fixtures/architecture-route-regressions/${name}.json`, import.meta.url));
const path = d => prepareCrossingPath(analyzeSvgPath(d).subpaths[0].commands);
const run = (args, overrides = {}) => runCliInProcess(args, { env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1', ...overrides } });

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-visible-crossings-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

const reviewedPaths = {
  // Chromium's two centerlines touch at (200, 200) without changing sides.
  tangent: [
    'M 198.125 199.875 Q 206.125 199.875 206.125 207.875',
    'M 198.828125 199.921875 Q 203.828125 199.921875 203.828125 204.921875',
  ],
  // At x = 199.99, 200, 200.01 the side ordering is +, -, +.
  'double crossing': [
    'M 192.903168 196.472832 Q 200.903168 196.472832 200.903168 204.472832',
    'M 199.112896 199.559024 Q 200.112896 199.559024 200.112896 200.559024',
  ],
};

for (const [name, paths] of Object.entries(reviewedPaths)) {
  test(`visible quadratic ${name} agrees with Chromium and the architecture checker`, async t => {
    const isCrossing = name === 'double crossing';
    const [a, b] = paths.map(path);
    const hits = visibleCrossings(a, b);
    assert.equal(hits.length, isCrossing ? 2 : 0, JSON.stringify(hits));
    assert.equal(visibleCrossings(b, a).length, hits.length);
    const output = join(scratch(t), 'chart.html');
    const arrows = paths.map((d, i) =>
      `<path class="a-default" data-edge-from="a${i}" data-edge-to="b${i}" d="${d}" marker-end="url(#arrowhead)"/>`);
    writeFileSync(output, `<!doctype html><html><body><svg viewBox="0 0 420 280" data-diagram-type="architecture" data-quality-profile="showcase">${arrows.join('')}</svg></body></html>`);
    const result = await run(['check', output, '--json']);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.composition.metrics.properCrossings, Number(isCrossing));
    assert.equal(result.status, Number(isCrossing), result.stdout);
    if (isCrossing) {
      const capped = await run(['check', output, '--json'], { ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS: '4' });
      assert.match(capped.stdout, /composition\/crossing-analysis-budget/);
    }
  });
}

test('drawn path clearance uses a strict threshold with its numeric tolerance', () => {
  const rect = { x: 40, y: 40, width: 20, height: 20 };
  const drawn = path('M 0 35 L 100 35');
  assert.equal(drawnPathRectClearance(drawn, rect, 5), 5);
  assert.equal(drawnPathViolatesClearance(drawn, rect, 5.0001), false);
  assert.equal(drawnPathViolatesClearance(drawn, rect, 5.0002), true);
  assert.equal(drawnPathViolatesClearance(drawn, rect, Infinity), true);
  assert.equal(drawnPathViolatesClearance(drawn, rect, NaN), false);
});

test('drawn path clearance still accounts for a later curve with non-finite coordinates', () => {
  const rect = { x: 40, y: 40, width: 20, height: 20 };
  const control = [50, 32];
  const drawn = prepareCrossingPath([
    { start: [0, 35], end: [100, 35] },
    { start: [0, 35], control, end: [100, 35] },
  ]);
  assert.equal(drawnPathViolatesClearance(drawn, rect, 10), true);
  control[0] = Infinity;
  assert.ok(Number.isNaN(drawnPathRectClearance(drawn, rect, 10)));
  assert.equal(drawnPathViolatesClearance(drawn, rect, 10), false);
});

test('rounded paths use the current route coordinates and a fresh map', () => {
  const routes = [{ relationIndex: 0, points: [[0, 20], [100, 20]] }];
  const first = roundedRoutePaths(routes);
  routes[0].points[0][1] = 40;
  routes[0].points[1][1] = 40;
  assert.deepEqual(roundedRoutePaths(routes).get(0).bounds, [0, 40, 100, 40]);
  first.clear();
  assert.ok(roundedRoutePaths(routes).has(0));
});

test('a common tangent can cross at a command join only when the branches change sides', () => {
  const lineIntoCorner = path('M -10 0 L 0 0 Q 5 0 10 10');
  const differentSides = path('M -10 1 Q 0 -1 10 1');
  const sameSide = path('M -10 -1 Q 0 1 10 -1');
  assert.deepEqual(visibleCrossings(lineIntoCorner, differentSides).map(({ point }) => point), [[0, 0]]);
  assert.deepEqual(visibleCrossings(lineIntoCorner, sameSide), []);
});

test('rounded frame crossings follow the SVG rectangle through corner joins', () => {
  const frame = { x: 100, y: 100, width: 80, height: 80, radius: 12 };
  const count = d => countRoundedRectCrossings(path(d), frame);
  for (const [d, crossings] of [
    // The top-left arc meets the flat top at (112, 100).
    ['M 112 60 L 112 150', 1],
    ['M 112 60 L 112 100 L 112 190', 2],
    // The arc at x=102 starts between y=105 and y=106.
    ['M 102 60 L 102 105', 0],
    ['M 102 60 L 102 106', 1],
    ['M 80 100 L 190 100', 0],
    ['M 80 100 L 140 100 L 140 150', 1],
    ['M 120 80 Q 150 120 170 80', 0],
    ['M 120 80 Q 150 122 170 80', 2],
  ]) assert.equal(count(d), crossings, d);
  // The narrow rect clamps rx to 5. Its ry stays at 12.
  assert.equal(countRoundedRectCrossings(path('M 101 80 L 101 103'), { ...frame, width: 10 }), 0);

  // Adding the frame radius can round up across a power of two.
  for (const radius of [8, 12]) {
    for (const y of [0.1, 248.1, 500.2, 508.2, 999.9]) {
      const runs = t => path(`M 130 ${y + 10} V ${t} H 140 V ${y + 10}`);
      const translated = { ...frame, y, radius };
      assert.equal(countRoundedRectCrossings(runs(y), translated), 0);
      assert.equal(countRoundedRectCrossings(runs(y - 0.1), translated), 2);
    }
  }
  // At t = 0.5, the quadratic reaches the arc-to-flat join at (112, 500.2).
  const translated = { ...frame, y: 500.2 };
  assert.equal(countRoundedRectCrossings(path('M 104 507.2 Q 112 493.2 120 507.2'), translated), 0);
  assert.equal(countRoundedRectCrossings(path('M 104 507.1 Q 112 493.1 120 507.1'), translated), 2);
});

test('the renderer and checker accept a rounded shared-origin near miss', async t => {
  const output = join(scratch(t), 'chart.html');
  const render = await run(['render', 'architecture', spec('shared-origin-rounded-near-miss'), output]);
  assert.equal(render.status, 0, render.stdout + render.stderr);
  const checked = await run(['check', output, '--json']);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.equal(JSON.parse(checked.stdout).composition.metrics.properCrossings, 0);
});

for (const [name, point] of [
  ['authored-straight-waypoint-control', [300, 130]],
  ['B-straight-waypoint-crossing', [326, 162]],
  ['B-straight-waypoint-crossing-control', [326, 162]],
]) {
  test(`showcase reports the drawn crossing for ${name}`, async () => {
    const result = await run(['validate', 'architecture', spec(name), '--layout-json']);
    assert.equal(result.status, 1);
    const receipt = JSON.parse(result.stdout);
    assert.deepEqual(receipt.diagnostics.find(({ code }) => code === 'composition/proper-crossing')?.evidence.point, point);
  });
}

test('collinear waypoint metadata cannot conceal an SVG crossing', async t => {
  const html = join(scratch(t), 'chart.html');
  writeFileSync(html, `<!doctype html><html><body><svg viewBox="0 0 600 320" data-diagram-type="architecture" data-quality-profile="showcase">
    <path class="a-default" data-edge-from="a" data-edge-to="b" data-composition-points="130,130;300,130;450,130"
      d="M 130 130 L 292 130 Q 300 130 308 130 L 450 130" marker-end="url(#arrowhead)"/>
    <path class="a-default" data-edge-from="c" data-edge-to="d"
      d="M 300 60 L 300 200" marker-end="url(#arrowhead)"/>
    </svg></body></html>`);
  const result = await run(['check', html, '--json']);
  assert.equal(result.status, 1);
  const { composition } = JSON.parse(result.stdout);
  assert.equal(composition.metrics.properCrossings, 1);
  assert.deepEqual(composition.issues.find(issue => issue.code === 'composition/proper-crossing').point, [300, 130]);
});

test('a rounded crossing diagnostic cites the original polyline segment', async () => {
  const result = await run(['validate', 'architecture', spec('rounded-crossing-segment-index'), '--layout-json']);
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  const { evidence } = report.diagnostics.find(({ code }) => code === 'composition/proper-crossing');
  assert.deepEqual(evidence.point, [297, 223]);
  assert.equal(evidence.segmentIndex, 3);
  assert.equal(evidence.otherSegmentIndex, 0);
});


test('the artifact checker names the route competing for a relationship label', async t => {
  const html = join(scratch(t), 'chart.html');
  writeFileSync(html, `<!doctype html><html><body><svg viewBox="0 0 400 250" data-diagram-type="architecture">
    <path class="a-default" data-edge-from="a" data-edge-to="b" data-edge-key="1"
      d="M 40 70 L 340 70" marker-end="url(#arrowhead)"/>
    <path class="a-default" data-edge-from="b" data-edge-to="a" data-edge-key="2"
      d="M 340 125 L 40 125" marker-end="url(#arrowhead)"/>
    <g data-edge-from="a" data-edge-to="b" data-edge-key="1" data-edge-label="Request">
      <rect class="c-mask" x="140" y="108" width="80" height="10"/>
      <text x="180" y="115">Request</text>
    </g></svg></body></html>`);
  const checked = await run(['check', html, '--json']);
  assert.equal(checked.status, 0, checked.stdout);
  const issue = JSON.parse(checked.stdout).composition.issues.find(item => item.code === 'composition/label-route-ownership');
  assert.equal(issue.label, 'Request');
  assert.equal(issue.ownClearance, 38);
  assert.equal(issue.otherClearance, 7);
  assert.equal(issue.otherRelationship.from, 'b');
});

test('the artifact checker measures ownership against the drawn quadratic', async t => {
  const output = join(scratch(t), 'chart.html');
  const render = await run(['render', 'architecture', spec('review8-rounded-ownership'), output]);
  assert.equal(render.status, 0, render.stdout + render.stderr);
  const checked = await run(['check', output, '--json']);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.ok(!JSON.parse(checked.stdout).composition.issues.some(({ code }) =>
    code === 'composition/label-route-ownership'));
});

test('Architecture advises on the selected routes without failing showcase or changing delivery', async t => {
  const source = fileURLToPath(new URL('../examples/rag-pipeline.architecture.json', import.meta.url));
  const result = await run(['validate', 'architecture', source, '--json', '--with-layout']);
  assert.equal(result.status, 0, result.stderr);
  const { diagnostics = [], composition, nextAction } = JSON.parse(result.stdout);
  assert.deepEqual(composition.summary, { errors: 0, warnings: 0 });
  assert.equal(nextAction.command, 'finalize');
  const vectors = diagnostics.find(d => d.subject.id === 'embedder-to-vectordb');
  assert.equal(vectors?.code, 'architecture/outline-run');
  assert.ok(vectors.message.includes('"vectors"') && vectors.message.includes('Query Runtime'));
  const [nearest] = vectors.evidence.runs;
  assert.equal(nearest.frameLabel, 'Query Runtime');
  assert.equal(nearest.side, 'bottom');
  assert.equal(nearest.distancePx, 1);
  assert.equal(nearest.overlapLengthPx, 175.5);
  assert.ok(vectors.evidence.runs.some(r => r.componentId === 'reranker' && r.side === 'bottom' && r.distancePx === 21));
  const raw = diagnostics.find(d => d.subject.id === 'sources-to-loader');
  assert.equal(raw?.code, 'architecture/label-drift');
  assert.equal(raw.evidence.label, 'raw docs');
  assert.ok(Math.abs(raw.evidence.distancePx - 48.6) < 0.05);
  assert.match(raw.message, /48\.6 px/);
  assert.ok(raw.supportedFixes.some(fix => fix.includes('labelAt')));
  assert.ok(diagnostics.every(d => d.severity === 'warning' && d.supportedFixes.length));
  const delivered = await run(['deliver', 'architecture', source, join(scratch(t), 'rag.html'), '--json']);
  assert.equal(delivered.status, 0, delivered.stderr);
  const receipt = JSON.parse(delivered.stdout);
  assert.equal(receipt.validation.warnings, 0);
  assert.deepEqual(receipt.diagnostics, diagnostics);
});

test('a multiline caption or frame title stays in one warning and survives in the evidence', async t => {
  const diagram = JSON.parse(readFileSync(new URL('../examples/rag-pipeline.architecture.json', import.meta.url)));
  const connection = diagram.connections.find(c => c.label === 'raw docs');
  delete connection.id;
  connection.label = 'raw\ndocs';
  diagram.boundaries[0].label = 'Query\r\nRuntime';
  const source = join(scratch(t), 'multiline.json');
  writeFileSync(source, JSON.stringify(diagram));
  const result = await run(['validate', 'architecture', source, '--json', '--quality', 'standard']);
  assert.equal(result.status, 0, result.stdout);
  const { diagnostics } = JSON.parse(result.stdout);
  const lines = result.stderr.trimEnd().split(/\r\n|[\r\n\u2028\u2029]/);
  assert.deepEqual(lines, diagnostics.map(d => `archify: ${d.message}`));
  const raw = diagnostics.find(d => d.evidence.label === connection.label);
  assert.equal(raw.subject.index, diagram.connections.indexOf(connection));
  assert.ok(diagnostics.some(d => d.evidence.runs?.some(r => r.frameLabel === diagram.boundaries[0].label)));
});

test('outline advice measures a continuous visible run, even across a straight waypoint', () => {
  const boxes = new Map([['card', { id: 'card', x: 20, y: 40, width: 80, height: 40 }]]);
  const runs = (points, from = 'a') => {
    const route = { relation: { from, to: 'b' }, relationIndex: 3, points };
    const advice = architectureRouteAdvisories({ boxes, titles: { boundaries: [] }, routes: [route], labels: [] });
    return advice.flatMap(d => d.evidence.runs);
  };
  // The straight top starts at x=28. The bend at x=52 leaves only 12px before the curve.
  assert.deepEqual(runs([[0, 16], [52, 16], [52, 100]]), []);
  assert.deepEqual(runs([[0, 15], [100, 15]]), []);
  assert.deepEqual(runs([[0, 16], [100, 16]], 'card'), []);
  assert.deepEqual(runs([[0, 16], [36, 16], [48, 16]]), [
    { componentId: 'card', side: 'top', segmentIndex: 0, distancePx: 24, overlapLengthPx: 20 },
  ]);
  assert.deepEqual(runs([[0, 16], [20, 16], [100, 16]]).map(r => r.segmentIndex), [1]);
  assert.deepEqual(runs([[120, 16], [92, 16], [20, 16]]).map(r => r.segmentIndex), [1]);
});

test('one vertical line can follow either side of a frame without duplicating a border violation', () => {
  const frame = { x: 120, y: 40, width: 240, height: 360, kind: 'region', label: 'API', authoredIndex: 0 };
  const routes = [96, 120, 144, 145].map((x, relationIndex) => ({
    relation: { from: 'a', to: 'b' }, relationIndex, points: [[x, 420], [x, 20]],
  }));
  const diagnostics = architectureRouteAdvisories({
    boxes: new Map(), titles: { boundaries: [frame] }, labels: [], routes,
  });
  assert.deepEqual(diagnostics.map(d => d.subject.index), [0, 2]);
  for (const { evidence } of diagnostics) {
    assert.deepEqual(evidence.runs, [{
      frameLabel: 'API', frameKind: 'region', frameIndex: 0, side: 'left',
      segmentIndex: 0, distancePx: 24, overlapLengthPx: 336,
    }]);
  }
});

test('label drift follows the actual rounded path and the authored connection index', () => {
  const advice = (x, y, placement, points = [[0, 100], [100, 100], [100, 200]]) => {
    const relation = { from: 'a', to: 'b', label: 'Send', ...placement };
    const owner = { relation, relationIndex: 4 };
    return architectureRouteAdvisories({
      boxes: new Map(), titles: { boundaries: [] },
      routes: [{ ...owner, points }],
      labels: [{ ...owner, label: relation.label, x, y, width: 20, height: 14 }],
    });
  };
  assert.deepEqual(advice(40, 62, { labelDy: -18 }), []); // Exactly 24px.
  assert.match(advice(40, 61.99, { labelDy: -18.01 })[0].message, /24\.01 px/);
  assert.deepEqual(advice(40, 61, {}), []); // No author override.
  const [straight] = advice(40, 30, { labelDy: -50, labelSegment: 0 }, [[0, 100], [100, 100]]);
  assert.deepEqual(straight.supportedFixes.join(' ').match(/label[A-Z]\w+/g), ['labelDy']);
  // The square corner is 22.6px away. Rounding pulls the wire back to 26.9px.
  const [drift] = advice(116, 70, { labelAt: [126, 80], labelDy: -40 });
  assert.equal(drift.subject.path, '/connections/4');
  assert.deepEqual(drift.supportedFixes.join(' ').match(/label[A-Z]\w+/g), ['labelAt']);
  assert.ok(Math.abs(drift.evidence.distancePx - Math.hypot(19, 19)) < 0.0001);
});
