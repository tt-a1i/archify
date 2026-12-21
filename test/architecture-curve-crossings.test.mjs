import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { roundedRoutePaths } from '../archify/renderers/architecture/architecture-composition.mjs';
import { analyzeSvgPath } from '../archify/renderers/shared/svg-path-analysis.mjs';
import { prepareCrossingPath, visibleCrossings, drawnPathRectClearance, drawnPathViolatesClearance } from '../archify/renderers/shared/route-crossings.mjs';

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

test('quadratic root solving matches line-curve crossings and rect clearance across edge cases', () => {
  // Grazing touch at the quadratic vertex (y = 0 at t = 0.5) must not cross.
  const arc = path('M 0 10 Q 50 -10 100 10');
  assert.equal(visibleCrossings(arc, path('M 0 0 L 100 0')).length, 0);
  // Strict interior crossing at two symmetric points (y = 1 intersects twice).
  const doubleHits = visibleCrossings(arc, path('M 0 1 L 100 1'));
  assert.equal(doubleHits.length, 2);
  assert.ok(doubleHits[0].point[0] < 50 && doubleHits[1].point[0] > 50);
  // Single crossing with a large coefficient ratio (stresses cancellation stability).
  const steep = path('M 0 0 Q 10000 0 10000 1e-4');
  assert.equal(visibleCrossings(steep, path('M 0 2.5e-5 L 10000 2.5e-5')).length, 1);
  // Drawn path clearance against a rectangle straddling a quadratic arc.
  assert.equal(drawnPathRectClearance(arc, { x: 45, y: -2, width: 10, height: 4 }, 10), 0);
  assert.ok(Math.abs(drawnPathRectClearance(arc, { x: 45, y: -5, width: 10, height: 3 }, 10) - 2) < 1e-9);
  // Rectangle touching the curve endpoint only.
  assert.equal(drawnPathRectClearance(arc, { x: 100, y: 10, width: 10, height: 10 }, 5), 0);
});
