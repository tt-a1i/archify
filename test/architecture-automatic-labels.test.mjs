import { runCliInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectLabelRouteClearance, rectsOverlap, labelPoint } from '../archify/renderers/shared/geometry.mjs';

const root = fileURLToPath(new URL('../archify/', import.meta.url));
async function inspect(t, diagram, extra = []) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-auto-labels-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const input = path.join(cwd, 'source.json');
  const source = JSON.stringify(diagram);
  fs.writeFileSync(input, source);
  const result = await runCliInProcess(['validate', 'architecture', input, '--layout-json', ...extra]);
  assert.equal(result.stderr, '');
  assert.equal(fs.readFileSync(input, 'utf8'), source);
  return { result, report: JSON.parse(result.stdout), cwd, input };
}
function vertical() {
  return {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Cache read', output: 'diagram.html', quality_profile: 'showcase', viewBox: [480, 480] },
    components: [
      { id: 'api', type: 'backend', label: 'API', pos: [120, 70] },
      { id: 'cache', type: 'database', label: 'Cache', pos: [120, 320] },
    ],
    connections: [{ id: 'read', from: 'api', to: 'cache', label: 'Read cache' }],
  };
}
function assertLabelsClear(diagram, report) {
  for (const label of report.labels) {
    for (const component of report.components) assert.equal(rectsOverlap(label, component, -2), false);
  }
  const hits = collectLabelRouteClearance({
    labels: report.labels.map((label, relationIndex) => ({ ...label, relationIndex, relation: diagram.connections[relationIndex] })),
    routedRelations: report.connections.map((route, relationIndex) => ({ ...route, relationIndex, relation: diagram.connections[relationIndex] })),
    threshold: 4,
  });
  assert.deepEqual(hits, []);
}

test('vertical auto label clears the source without moving endpoints and is consistent in delivered SVG', async t => {
  const diagram = vertical();
  const { result, report, input, cwd } = await inspect(t, diagram);
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(report.connections[0].points, [[180, 130], [180, 320]]);
  assert.deepEqual(report.viewBox, diagram.meta.viewBox);
  assertLabelsClear(diagram, report);
  assert.notDeepEqual(report.connections[0].labelAt, labelPoint(diagram.connections[0], report.connections[0].points));
  const output = path.join(cwd, 'out.html');
  const delivery = await runCliInProcess(['deliver', 'architecture', input, output, '--json']);
  assert.equal(delivery.status, 0, delivery.stdout + delivery.stderr);
  const [x, y] = report.connections[0].labelAt;
  assert.ok(fs.readFileSync(output, 'utf8').includes(`<text x="${x}" y="${y}"`));
  const check = await runCliInProcess(['check', output, '--require-provenance']);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test('frozen K2.8 draft clears its labels and renderer-owned automatic crossing', async t => {
  const diagram = JSON.parse(fs.readFileSync(path.join(root, '..', 'test/fixtures/architecture-label-repair/worldscope.json')));
  const { result, report } = await inspect(t, diagram);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.diagnostics, undefined);
  assertLabelsClear(diagram, report);
  const standard = structuredClone(diagram);
  standard.meta.quality_profile = 'standard';
  const old = (await inspect(t, standard)).report;
  assert.deepEqual(report.components, old.components);
  assert.deepEqual(report.connections.map(c => c.points), old.connections.map(c => c.points));
  assert.deepEqual(report.viewBox, old.viewBox);
  assert.deepEqual(report.connections.map(c => [c.from, c.to, c.label]), old.connections.map(c => [c.from, c.to, c.label]));
  assert.deepEqual(report.labels, (await inspect(t, diagram)).report.labels);
});

for (const control of [{ labelDx: 0 }, { labelDy: 0 }, { labelSegment: 0 }, { labelAt: [180, 120] }]) {
  test(`explicit ${Object.keys(control)[0]} preserves the authored collision and failure`, async t => {
    const diagram = vertical();
    Object.assign(diagram.connections[0], control);
    const { report, result } = await inspect(t, diagram);
    assert.equal(result.status, 1);
    assert.deepEqual(report.connections[0].labelAt, [180, 120]);
    assert.ok(report.diagnostics.some(d => /overlaps component/.test(d.message)));
  });
}

for (const quality of ['standard', 'showcase']) {
  test(`--quality ${quality} controls automatic labels on a fixed canvas`, async t => {
    const diagram = vertical();
    diagram.meta.quality_profile = quality;
    const expected = await inspect(t, diagram);
    if (quality === 'standard') {
      assert.equal(expected.result.status, 1);
      assert.deepEqual(expected.report.connections[0].labelAt, [180, 120]);
    } else {
      assert.equal(expected.result.status, 0);
      assertLabelsClear(diagram, expected.report);
    }
    for (const declared of [undefined, 'standard', 'showcase']) {
      diagram.meta.quality_profile = declared;
      const { result, report } = await inspect(t, diagram, ['--quality', quality]);
      assert.deepEqual(report.labels, expected.report.labels, `JSON profile: ${declared}`);
      assert.equal(result.status, expected.result.status);
    }
  });

  test(`--quality ${quality} controls a labeled dashed terminal without opting legacy frames into title composition`, async t => {
    const diagram = {
      schema_version: 1, diagram_type: 'architecture',
      meta: { title: 'Request logging', output: 'diagram.html', quality_profile: quality },
      layout: { mode: 'auto' },
      components: ['api', 'worker', 'store', 'logs'].map(id => ({ id, type: 'backend', label: id, size: [300, 60] })),
      boundaries: [{ kind: 'region', label: 'Platform', wraps: ['api', 'worker'], pad: 16 }],
      connections: [
        { from: 'api', to: 'worker' }, { from: 'worker', to: 'store' },
        { from: 'api', to: 'logs', variant: 'dashed', label: 'Log' },
      ],
    };
    const { report: expected } = await inspect(t, diagram);
    const [api, , store, logs] = expected.components;
    // Only showcase can relocate the label above the start of a straight downward route.
    if (quality === 'showcase') {
      assert.equal(logs.x, api.x);
      assert.ok(logs.y < store.y);
    } else {
      assert.equal(logs.y, store.y);
    }
    for (const declared of [undefined, 'standard', 'showcase']) {
      diagram.meta.quality_profile = declared;
      const { result, report } = await inspect(t, diagram, ['--quality', quality]);
      assert.equal(result.status, 0, result.stdout);
      assert.deepEqual(report.components, expected.components, `JSON profile: ${declared}`);
      assert.deepEqual(report.labels, expected.labels);
      assert.equal(report.components[0].y - report.boundaries[0].y, declared ? 24 : 22);
    }
  });
}

test('clear horizontal label and explicit route points stay unchanged', async t => {
  const diagram = vertical();
  diagram.components[1].pos = [340, 70];
  diagram.connections[0].label = 'Read';
  diagram.connections[0].via = [[300, 100]];
  const { result, report } = await inspect(t, diagram);
  assert.equal(result.status, 0, result.stdout);
  assert.deepEqual(report.connections[0].points, [[240, 100], [300, 100], [340, 100]]);
  assert.deepEqual(report.connections[0].labelAt, [320, 90]);
});

for (const direction of ['horizontal', 'vertical']) {
  test(`standard automatic layout clears a dashed frame exit label in a ${direction} layout`, async t => {
    const diagram = {
      schema_version: 1, diagram_type: 'architecture',
      meta: { title: 'Inspection Report', output: 'diagram.html', quality_profile: 'standard' },
      layout: { mode: 'auto' },
      components: [
        { id: 'client', type: 'frontend', label: 'Client' },
        { id: 'runtime', type: 'backend', label: 'Runtime' },
        { id: 'report', type: 'database', label: 'Report' },
      ],
      boundaries: [{ kind: 'region', label: 'Inspection Service', wraps: ['runtime'] }],
      connections: [
        { from: 'client', to: 'runtime' },
        { from: 'runtime', to: 'report', variant: 'dashed', label: 'Write the inspection report' },
      ],
    };
    if (direction === 'vertical') {
      diagram.components.push({ id: 'worker', type: 'backend', label: 'Worker' });
      for (const component of diagram.components) component.size = [340, 60];
      diagram.boundaries[0].wraps.push('worker');
      diagram.connections.push({ from: 'runtime', to: 'worker' });
    }
    const { result, report } = await inspect(t, diagram);
    assert.equal(result.status, 0, result.stdout);
    assert.equal(report.labels[0].text, diagram.connections[1].label);
  });
}

test('bounded fallback finds a clear position without hiding or shrinking the label', async t => {
  const diagram = vertical();
  diagram.components[1].pos = [120, 160];
  diagram.components.push(
    { id: 'left', type: 'backend', label: 'Left', pos: [0, 90], size: [112, 150] },
    { id: 'right', type: 'backend', label: 'Right', pos: [248, 90], size: [112, 150] },
  );
  const { result, report } = await inspect(t, diagram);
  assert.equal(result.status, 0, result.stdout);
  assert.notDeepEqual(report.connections[0].labelAt, [180, 120]);
  assert.equal(report.labels[0].text, 'Read cache');
  assertLabelsClear(diagram, report);
});

test('a short gap cannot pass by relocating its label above an endpoint', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Authentication', output: 'diagram.html', quality_profile: 'showcase' },
    components: [
      { id: 'client', type: 'frontend', label: 'Client', pos: [45, 55], size: [180, 72] },
      { id: 'gateway', type: 'cloud', label: 'Gateway', pos: [310, 55], size: [220, 72] },
    ],
    connections: [{ id: 'login', from: 'client', to: 'gateway', label: '登录 · 配对 · 加密帧' }],
  };
  const crowded = await inspect(t, diagram);
  assert.equal(crowded.result.status, 1, crowded.result.stdout);
  const diagnostic = crowded.report.diagnostics.find(d => d.code === 'composition/label-gap');
  assert.ok(diagnostic, crowded.result.stdout);
  assert.equal(diagnostic.subject.id, 'login');
  assert.ok(diagnostic.evidence.minimumGapPx > diagnostic.evidence.clearGapPx);
  assert.ok(diagnostic.supportedFixes.some(fix => /increase the clear gap/.test(fix)));

  for (const control of [{ labelDx: 0 }, { labelAt: [267.5, 81] }]) {
    const pinned = structuredClone(diagram);
    Object.assign(pinned.connections[0], control);
    const explicit = await inspect(t, pinned);
    assert.equal(explicit.result.status, 1);
    assert.ok(explicit.report.diagnostics.some(d => /overlaps component/.test(d.message)));
    assert.ok(!explicit.report.diagnostics.some(d => d.code === 'composition/label-gap'));
  }

  diagram.components[1].pos[0] = 390;
  const repaired = await inspect(t, diagram);
  assert.equal(repaired.result.status, 0, repaired.result.stdout);
  assertLabelsClear(diagram, repaired.report);
  assert.equal(repaired.report.labels[0].text, diagram.connections[0].label);
});
