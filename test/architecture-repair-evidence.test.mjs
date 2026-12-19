import { runFast, runRendererInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';

const root = fileURLToPath(new URL('../archify/', import.meta.url));
const cli = path.join(root, 'bin/archify.mjs');
const renderer = path.join(root, 'renderers/architecture/render-architecture.mjs');
function setup(t, positions, viewBox = [600, 420]) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-repair-evidence-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const input = path.join(cwd, 'source.json');
  const diagram = {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Backend', output: 'diagram.html', quality_profile: 'standard', viewBox },
    components: positions.map((pos, index) => ({ id: `n${index}`, type: 'backend', label: `Node ${index}`, pos, size: [120, 60] })),
    boundaries: [{ kind: 'region', label: 'Backend', wraps: positions.map((_, i) => `n${i}`) }],
  };
  fs.writeFileSync(input, JSON.stringify(diagram));
  return { cwd, input, diagram };
}
function run(args, cwd) {
  if (args[0] === cli) return runFast(args.slice(1), { cwd });
  return runRendererInProcess(args, { cwd });
}
async function validate(input, cwd, flags = []) {
  const result = await run([cli, 'validate', 'architecture', input, '--json', ...flags], cwd);
  assert.equal(result.stderr, '', result.stderr);
  return { result, receipt: JSON.parse(result.stdout) };
}

test('a verified anchor release removes only the label that covers a neighboring route', async t => {
  const { cwd, input, diagram } = setup(t, [[80, 100], [400, 100], [80, 260], [400, 260]], [700, 440]);
  delete diagram.boundaries;
  Object.assign(diagram.meta, { quality_profile: 'showcase', legend: { mode: 'auto' } });
  diagram.connections = [
    { id: 'request', from: 'n0', to: 'n1', label: 'Call Service', labelAt: [270, 290] },
    { id: 'store', from: 'n2', to: 'n3', label: 'Save', labelAt: [300, 276] },
  ].map(edge => ({ ...edge, fromSide: 'right', toSide: 'left', via: [] }));
  const output = path.join(cwd, diagram.meta.output);
  const original = JSON.stringify(diagram);
  fs.writeFileSync(input, original);
  fs.writeFileSync(output, 'previous artifact');
  const failure = (await validate(input, cwd, ['--layout-json'])).receipt;
  assert.equal(failure.ok, false);
  const diagnostic = failure.diagnostics.find(entry => entry.evidence.verifiedRepair);
  assert.equal(diagnostic?.code, 'composition/label-route-clearance', JSON.stringify(failure.diagnostics));
  const repair = diagnostic.evidence.verifiedRepair;
  assert.deepEqual(repair, {
    kind: 'optional-release-conflicting-label-anchors',
    scope: 'complete-architecture-compile',
    changes: [{ op: 'remove', path: '/connections/0/labelAt' }],
  });
  assert.equal(diagnostic.subject.path, '/connections/0/labelAt');
  assert.match(diagnostic.supportedFixes[0], /remove \/connections\/0\/labelAt/u);
  assert.ok(diagnostic.supportedFixes.every(fix => !fix.includes('remove labelAt from connections')));
  assert.equal(fs.readFileSync(input, 'utf8'), original);
  assert.equal(fs.readFileSync(output, 'utf8'), 'previous artifact');

  const mixedFailure = structuredClone(diagram);
  mixedFailure.components[0].label = 'W'.repeat(40);
  fs.writeFileSync(input, JSON.stringify(mixedFailure));
  const mixed = (await validate(input, cwd)).receipt;
  assert.equal(mixed.ok, false);
  assert.ok(mixed.diagnostics.some(entry => entry.code === 'architecture/component-label-overflow'));
  assert.ok(mixed.diagnostics.every(entry => !entry.evidence.verifiedRepair));

  delete diagram.connections[Number(repair.changes[0].path.split('/')[2])].labelAt;
  fs.writeFileSync(input, JSON.stringify(diagram));
  const repaired = (await validate(input, cwd, ['--layout-json'])).receipt;
  assert.equal(repaired.ok, true, JSON.stringify(repaired));
  assert.deepEqual(repaired.components, failure.components);
  assert.deepEqual(repaired.connections.map(edge => edge.points), failure.connections.map(edge => edge.points));
  assert.deepEqual(repaired.connections[1].labelAt, [300, 276]);
  const rendered = await run([cli, 'render', 'architecture', input, output], cwd);
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  assert.match(fs.readFileSync(output, 'utf8'), /<!-- Legend -->\s*<[^>]+data-(?:graph-role|legend)/);
});

test('standard validation withholds an anchor release that overlaps another label', async t => {
  const { cwd, input, diagram } = setup(t, [[80, 100], [400, 100], [80, 260], [400, 260]], [700, 440]);
  delete diagram.boundaries;
  diagram.connections = [
    { from: 'n0', to: 'n1', label: 'Call Service', labelAt: [140, 125] },
    { from: 'n2', to: 'n3', label: 'Save', labelAt: [300, 120] },
  ].map(edge => ({ ...edge, fromSide: 'right', toSide: 'left', via: [] }));
  fs.writeFileSync(input, JSON.stringify(diagram));
  const failure = await validate(input, cwd);
  assert.equal(failure.result.status, 1, failure.result.stdout);
  assert.ok(failure.receipt.diagnostics.some(entry => entry.code === 'architecture/connection-label-overlap'
    && entry.subject.index === 0));

  delete diagram.connections[0].labelAt;
  fs.writeFileSync(input, JSON.stringify(diagram));
  const released = await validate(input, cwd, ['--layout-json']);
  assert.equal(released.result.status, 0, released.result.stdout);
  assert.deepEqual(released.receipt.labels.map(label => label.labelAt), [[300, 120], [300, 120]]);
  assert.ok(failure.receipt.diagnostics.every(entry => !entry.evidence.verifiedRepair), failure.result.stdout);
});

test('layout route coordinates can be reused for an orthogonal repair at fractional ports', async t => {
  const { cwd, input, diagram } = setup(t, [[80, 100], [340, 100]]);
  delete diagram.boundaries;
  diagram.components.forEach(c => { c.size = [121, 60]; });
  diagram.connections = [{ from: 'n0', to: 'n1', fromSide: 'top', toSide: 'top' }];
  fs.writeFileSync(input, JSON.stringify(diagram));
  const measured = await validate(input, cwd, ['--layout-json']);
  assert.equal(measured.result.status, 0, measured.result.stdout);
  const points = measured.receipt.connections[0].points;
  diagram.connections[0].via = [[points[0][0], 60], [points.at(-1)[0], 60]];
  fs.writeFileSync(input, JSON.stringify(diagram));
  const repaired = await validate(input, cwd, ['--layout-json']);
  assert.equal(repaired.result.status, 0, repaired.result.stdout);
  assert.equal(points[0][0], 140.5);
  assert.equal(points.at(-1)[0], 400.5);
});

test('delivered Architecture review names a node blocking the direct main corridor', async t => {
  const { cwd, input, diagram } = setup(t, [[50, 100], [250, 100], [450, 100]], [680, 320]);
  diagram.connections = [{ from: 'n0', to: 'n2', fromSide: 'right', toSide: 'left' }];
  fs.writeFileSync(input, JSON.stringify(diagram));
  const output = path.join(cwd, 'diagram.html');
  const rendered = await run([cli, 'render', 'architecture', input, output], cwd);
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  const checked = await run([path.join(root, 'scripts/check-render-output.mjs'), output], cwd);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  const report = JSON.parse(checked.stdout);
  assert.deepEqual(report.composition.routeReview.detours[0].directCorridorBlockers, [{
    id: 'n1', label: 'Node 1', box: [250, 100, 120, 60],
  }]);
  assert.equal(report.composition.summary.errors, 0, 'an obstacle-aware route remains legal');
});

for (const [side, positions, expected, growsCanvas] of [
  ['left', [[20, 70], [80, 240]], 10, false],
  ['top', [[80, 20], [150, 240]], 10, false],
  ['right', [[480, 70], [440, 240]], 30, true],
  ['bottom', [[80, 70], [150, 350]], 10, true],
]) {
  test(`boundary ${side} overflow gives measured side, members and applicable fixes`, async t => {
    const { cwd, input, diagram } = setup(t, positions);
    const { result, receipt } = await validate(input, cwd);
    assert.equal(result.status, 1);
    const entries = receipt.diagnostics.filter(d => d.code === 'layout/boundary-out-of-bounds');
    assert.equal(entries.length, 1);
    const diagnostic = entries[0];
    assert.deepEqual(diagnostic.subject.boundary.wraps, ['n0', 'n1']);
    assert.equal(diagnostic.evidence.overflow[side], expected);
    assert.deepEqual(diagnostic.evidence.members.map(m => m.id), ['n0', 'n1']);
    assert.deepEqual(diagnostic.evidence.viewBox, [600, 420]);
    assert.equal(diagnostic.supportedFixes.some(f => f.startsWith('increase meta.viewBox')), growsCanvas);
    assert.equal(diagnostic.subject.path, '/boundaries/0');
    if (growsCanvas) {
      assert.equal(diagnostic.evidence.verifiedRepair?.kind, 'optional-viewbox-size');
      diagram.meta.viewBox = diagnostic.evidence.verifiedRepair.changes[0].value;
      fs.writeFileSync(input, JSON.stringify(diagram));
      assert.equal((await validate(input, cwd)).result.status, 0);
    } else {
      assert.equal(diagnostic.evidence.verifiedRepair, undefined);
    }
    if (!growsCanvas) assert.match(diagnostic.supportedFixes.join(' '), /enlarging meta.viewBox cannot fix left\/top/);
    assert.equal(receipt.diagnostics.filter(d => d.message === diagnostic.message).length, 1);
  });
}

test('one verified canvas edit contains both clipped components and their authored boundary', async t => {
  const { cwd, input, diagram } = setup(t, [[480, 70], [440, 240]], [550, 420]);
  const rejected = await validate(input, cwd, ['--layout-json']);
  assert.equal(rejected.result.status, 1, rejected.result.stdout);
  const { diagnostics } = rejected.receipt;
  assert.deepEqual(diagnostics.filter(entry => entry.code === 'layout/component-out-of-bounds')
    .map(entry => entry.subject.path).sort(), ['/components/0', '/components/1']);
  assert.equal(diagnostics.find(entry => entry.code === 'layout/boundary-out-of-bounds')?.subject.path, '/boundaries/0');
  const repairs = diagnostics.flatMap(entry => entry.evidence.verifiedRepair ? [entry.evidence.verifiedRepair] : []);
  assert.equal(repairs.length, 1);
  assert.equal(repairs[0].kind, 'optional-viewbox-size');
  assert.deepEqual(repairs[0].changes, [{ op: 'replace', path: '/meta/viewBox', value: [630, 420] }]);
  applyRepairChanges(diagram, repairs[0].changes);
  fs.writeFileSync(input, JSON.stringify(diagram));
  const repaired = await validate(input, cwd, ['--layout-json']);
  assert.equal(repaired.result.status, 0, repaired.result.stdout);
  assert.equal(repaired.receipt.ok, true);
  assert.deepEqual(repaired.receipt.components.map(component => component.pos), diagram.components.map(component => component.pos));
  assert.deepEqual(repaired.receipt.boundaries.map(boundary => boundary.wraps), diagram.boundaries.map(boundary => boundary.wraps));
});

test('enlarging the canvas cannot repair top overflow; moving members preserves a valid multi-row boundary', async t => {
  const { cwd, input, diagram } = setup(t, [[80, 20], [150, 240]]);
  diagram.meta.viewBox = [1200, 800];
  fs.writeFileSync(input, JSON.stringify(diagram));
  assert.equal((await validate(input, cwd)).result.status, 1);
  diagram.meta.viewBox = [600, 420];
  diagram.components.forEach(c => { c.pos[1] += 30; });
  fs.writeFileSync(input, JSON.stringify(diagram));
  const { result, receipt } = await validate(input, cwd);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(receipt.ok, true);
  assert.deepEqual(diagram.boundaries[0].wraps, ['n0', 'n1']);
});

test('rejected layout JSON retains geometry and diagnostics without changing source or trusted output', async t => {
  const { cwd, input } = setup(t, [[80, 20], [150, 240]]);
  const before = fs.readFileSync(input);
  const output = path.join(cwd, 'trusted.html');
  fs.writeFileSync(output, 'trusted artifact');
  for (const args of [
    [cli, 'validate', 'architecture', input, '--layout-json'],
    [cli, 'validate', 'architecture', input, '--layout-json', '--json'],
    [renderer, input, output, '--layout-json'],
    [cli, 'inspect', 'architecture', input],
  ]) {
    const result = await run(args, cwd);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stderr, '');
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.contract, 'archify-architecture-layout-v1');
    assert.equal(receipt.components.length, 2);
    assert.equal(receipt.boundaries[0].y, -10);
    assert.deepEqual(receipt.connections, []);
    assert.ok(receipt.diagnostics.some(d => d.code === 'layout/boundary-out-of-bounds'));
    assert.deepEqual(fs.readFileSync(input), before);
    assert.equal(fs.readFileSync(output, 'utf8'), 'trusted artifact');
    assert.deepEqual(fs.readdirSync(cwd).sort(), ['source.json', 'trusted.html']);
  }
  const delivery = await run([cli, 'deliver', 'architecture', input, output, '--json'], cwd);
  assert.equal(delivery.status, 1);
  assert.equal(fs.readFileSync(output, 'utf8'), 'trusted artifact');
});

test('direct renderer text explains the boundary repair and retains non-zero exit', async t => {
  const { cwd, input } = setup(t, [[80, 20], [150, 240]]);
  const result = await run([renderer, input, path.join(cwd, 'out.html')], cwd);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /layout\/boundary-out-of-bounds/);
  assert.match(result.stderr, /top by 10px/);
  assert.match(result.stderr, /enlarging meta.viewBox cannot fix left\/top overflow/);
  assert.equal(fs.existsSync(path.join(cwd, 'out.html')), false);
});

test('successful layout keeps existing fields; malformed input never masquerades as computed layout', async t => {
  const { cwd, input } = setup(t, [[80, 70], [150, 240]]);
  const good = await validate(input, cwd, ['--layout-json']);
  assert.equal(good.result.status, 0);
  assert.equal(good.receipt.ok, true);
  assert.equal(good.receipt.components.length, 2);
  assert.equal(good.receipt.contract, undefined);
  fs.writeFileSync(input, '{"components":');
  const invalid = await validate(input, cwd, ['--layout-json']);
  assert.equal(invalid.result.status, 1);
  assert.equal(invalid.receipt.components, undefined);
  assert.ok(invalid.receipt.diagnostics.some(d => d.code === 'input/json-parse'));
});

function outerRoute(t) {
  const { cwd, input, diagram } = setup(t, [[80, 70], [350, 70]]);
  delete diagram.meta.viewBox;
  diagram.meta.quality_profile = 'showcase';
  delete diagram.boundaries;
  diagram.connections = [{ id: 'outer', from: 'n0', to: 'n1', fromSide: 'bottom', toSide: 'bottom', via: [[140, 300], [410, 300]] }];
  fs.writeFileSync(input, JSON.stringify(diagram));
  return { cwd, input, diagram };
}

test('auto canvas includes an outer route even when no label reaches its corridor', async t => {
  const { cwd, input, diagram } = outerRoute(t);
  const { result, receipt } = await validate(input, cwd, ['--layout-json']);
  assert.equal(result.status, 0, result.stdout);
  assert.ok(receipt.viewBox[1] > 300, JSON.stringify(receipt));
  assert.deepEqual(receipt.connections[0].points, [[140, 130], [140, 300], [410, 300], [410, 130]]);
  assert.equal((await validate(input, cwd)).result.status, 0);
  diagram.components[1].pos = [350, 240];
  diagram.connections[0] = { id: 'outer', from: 'n0', to: 'n1', fromSide: 'right', toSide: 'right', via: [[800, 100], [800, 270]] };
  fs.writeFileSync(input, JSON.stringify(diagram));
  const right = await validate(input, cwd, ['--layout-json']);
  assert.equal(right.result.status, 0, right.result.stdout);
  assert.ok(right.receipt.viewBox[0] > 800);
  assert.equal((await validate(input, cwd)).result.status, 0);
});

test('showcase reports clipped explicit routes without rewriting their geometry or authored canvas', async t => {
  const { cwd, input, diagram } = outerRoute(t);
  diagram.meta.viewBox = [600, 260];
  fs.writeFileSync(input, JSON.stringify(diagram));
  const { result, receipt } = await validate(input, cwd, ['--layout-json']);
  assert.equal(result.status, 1);
  const diagnosis = receipt.diagnostics.find(d => d.code === 'layout/route-out-of-bounds');
  assert.ok(diagnosis);
  assert.deepEqual(diagnosis.evidence.outsidePoints, [[140, 300], [410, 300]]);
  assert.equal(diagnosis.subject.id, 'outer');
  assert.deepEqual(receipt.viewBox, [600, 260]);
  assert.deepEqual(JSON.parse(fs.readFileSync(input)), diagram);
  // Standard retains its previous acceptance; stricter clipping diagnostics
  // belong to showcase, just like label canvas containment.
  diagram.meta.quality_profile = 'standard';
  fs.writeFileSync(input, JSON.stringify(diagram));
  assert.equal((await validate(input, cwd)).result.status, 0);
});

test('auto canvas does not hide a negative route by growing right or down', async t => {
  const { cwd, input, diagram } = outerRoute(t);
  diagram.connections[0] = { id: 'outer', from: 'n0', to: 'n1', fromSide: 'top', toSide: 'top', via: [[140, -40], [410, -40]] };
  fs.writeFileSync(input, JSON.stringify(diagram));
  const { result, receipt } = await validate(input, cwd, ['--layout-json']);
  assert.equal(result.status, 1);
  assert.ok(receipt.diagnostics.some(d => d.code === 'layout/route-out-of-bounds' && d.evidence.outsidePoints.every(([, y]) => y < 0)));
});
