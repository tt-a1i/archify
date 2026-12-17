import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const fixtures = path.join(skillRoot, '..', 'test', 'fixtures/architecture-first-draft');

async function validate(type, input, ...extra) {
  const result = await runCliInProcess(['validate', type, input, '--quality', 'showcase', '--json', ...extra]);
  return { status: result.status, receipt: JSON.parse(result.stdout) };
}

async function layout(input) {
  const result = await runCliInProcess(['validate', 'architecture', input, '--quality', 'showcase', '--layout-json']);
  return JSON.parse(result.stdout);
}

test('architecture: automatic routes avoid the final minimum title rail while keeping authored sides', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-title-rail-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'diagram.json');
  const spec = {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Storage reader', output: 'diagram.html', quality_profile: 'showcase' },
    components: [
      { id: 'writer', type: 'backend', label: 'Writer', pos: [330, 40], size: [210, 70] },
      { id: 'reader', type: 'frontend', label: 'Reader', pos: [50, 240], size: [210, 70] },
      { id: 'backend', type: 'database', label: 'Storage', pos: [330, 240], size: [210, 70] },
      { id: 'other', type: 'backend', label: 'Other', pos: [270, 130], size: [100, 60] },
    ],
    connections: [{ from: 'writer', to: 'reader', label: 'read', fromSide: 'bottom', toSide: 'top' }],
    boundaries: [{ kind: 'region', label: 'Storage backend', wraps: ['backend'], pad: 16 }],
  };
  fs.writeFileSync(input, JSON.stringify(spec));
  const result = await layout(input);
  // The old route followed the final top border even though it cleared the
  // pre-title frame. Validation must see a clear route without changing intent.
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.components.map(c => c.pos), spec.components.map(c => c.pos));
  assert.deepEqual(result.components.map(c => [c.width, c.height]), spec.components.map(c => c.size));
  assert.deepEqual(result.boundaries[0].wraps, ['backend']);
  const route = result.connections[0];
  assert.deepEqual([route.from, route.to, route.label], ['writer', 'reader', 'read']);
  const points = route.points;
  assert.equal(points[0][1], 110);
  assert.equal(points.at(-1)[1], 240);
  assert.ok(points[1][1] > points[0][1] && points[1][0] === points[0][0]);
  assert.ok(points.at(-2)[1] < points.at(-1)[1] && points.at(-2)[0] === points.at(-1)[0]);
  assert.ok(points.length <= 4, 'the clear corridor needs at most two bends');
});

test('architecture: adjacent request and callback stay straight when their complete labels fit outside the pair', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-reciprocal-label-'));
  try {
    const input = path.join(tmp, 'pair.json');
    const spec = { schema_version: 1, diagram_type: 'architecture',
      meta: { title: 'Payment interaction', output: 'pair.html', quality_profile: 'showcase' },
      components: [
        { id: 'service', type: 'backend', label: 'Payment service', pos: [40, 40], size: [200, 74] },
        { id: 'provider', type: 'external', label: 'Provider', pos: [320, 40], size: [190, 74] },
      ],
      connections: [
        { from: 'service', to: 'provider', label: '同步支付请求' },
        { from: 'provider', to: 'service', label: '支付回调', variant: 'dashed' },
      ],
      boundaries: [{ kind: 'region', label: 'Internal', wraps: ['service'], pad: 22 }],
    };
    for (const connections of [spec.connections, [...spec.connections].reverse()]) {
      fs.writeFileSync(input, JSON.stringify({ ...spec, connections }));
      const result = await layout(input);
      assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
      assert.deepEqual(result.components.map(c => c.pos), spec.components.map(c => c.pos));
      assert.deepEqual(result.components.map(c => [c.width, c.height]), spec.components.map(c => c.size));
      assert.deepEqual(result.boundaries[0].wraps, ['service']);
      assert.deepEqual(result.connections.map(c => [c.from, c.to, c.label, c.variant]),
        connections.map(c => [c.from, c.to, c.label, c.variant || 'default']));
      for (const connection of result.connections) assert.equal(connection.points.length, 2,
        'automatic routes need no turns when node and label clearance permits two distinct straight lanes');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('architecture: pinned sides clear a boundary without changing authored geometry', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-border-corridor-'));
  try {
    const input = path.join(tmp, 'border.json');
    const spec = { schema_version: 1, diagram_type: 'architecture',
      meta: { title: 'Storage boundary', output: 'border.html', quality_profile: 'showcase' },
      components: [
        { id: 'producer', type: 'backend', label: 'Producer', pos: [100, 80], size: [180, 72] },
        { id: 'store', type: 'database', label: 'Storage', pos: [100, 280], size: [180, 72] },
      ],
      connections: [{ from: 'producer', to: 'store', label: 'Persist', fromSide: 'right', toSide: 'right' }],
      boundaries: [{ kind: 'region', label: 'Stored data', wraps: ['store'], pad: 24 }],
    };
    fs.writeFileSync(input, JSON.stringify(spec));
    const result = await layout(input);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.deepEqual(result.components.map(c => c.pos), spec.components.map(c => c.pos));
    assert.deepEqual(result.boundaries[0].wraps, ['store']);
    const points = result.connections[0].points;
    assert.equal(points[0][0], 280);
    assert.ok(points[0][1] > 80 && points[0][1] < 152);
    assert.equal(points.at(-1)[0], 280);
    assert.ok(points.at(-1)[1] > 280 && points.at(-1)[1] < 352);
    assert.ok(points[1][0] > points[0][0] && points[1][1] === points[0][1]);
    assert.ok(points.at(-2)[0] > points.at(-1)[0] && points.at(-2)[1] === points.at(-1)[1]);
    // An explicit path remains authoritative even when it follows the border.
    spec.connections[0].via = [[304, 116], [304, 316]];
    fs.writeFileSync(input, JSON.stringify(spec));
    const pinned = await layout(input);
    assert.equal(pinned.ok, false);
    assert.match(JSON.stringify(pinned.diagnostics), /container-border-run/);
    assert.deepEqual(pinned.connections[0].points.slice(1, -1), spec.connections[0].via);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('architecture: automatic side changes keep incoming arrowheads distinct', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-final-ports-'));
  try {
    const input = path.join(tmp, 'ports.json');
    fs.writeFileSync(input, JSON.stringify({
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: 'Shared destination', output: 'ports.html', quality_profile: 'showcase' },
      components: [
        ['a', 40, 40], ['b', 290, 40], ['c', 800, 40],
        ['block', 0, 400], ['hub', 40, 485], ['store', 290, 485],
      ].map(([id, x, y]) => ({ id, type: 'backend', label: id, pos: [x, y], size: [180, 68] })),
      connections: ['a', 'b', 'c'].map((from) => ({ id: from, from, to: 'hub' })),
    }));
    const result = await layout(input);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const endpoints = result.connections.map((conn) => conn.points.at(-1));
    for (let left = 0; left < endpoints.length; left += 1) {
      for (let right = left + 1; right < endpoints.length; right += 1) {
        const distance = Math.hypot(endpoints[left][0] - endpoints[right][0], endpoints[left][1] - endpoints[right][1]);
        assert.ok(distance >= 14, `arrowheads share a port: ${JSON.stringify(endpoints)}`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('architecture: wide incoming arrows reserve a whole side before routing', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-wide-ports-'));
  try {
    for (const { widths, height } of [
      { widths: [4, 4], height: 68 },
      { widths: [4, 4], height: 72 },
      { widths: [4, 1, 4], height: 80 },
    ]) {
      const components = widths.map((_, index) => ({
        id: `source-${index}`, type: 'backend', label: `Source ${index}`,
        pos: [40, 40 + index * 140], size: [120, 68],
      }));
      components.push({ id: 'hub', type: 'backend', label: 'Hub', pos: [600, 140], size: [180, height] });
      const connections = widths.map((width, index) => ({
        id: `edge-${index}`, from: `source-${index}`, to: 'hub', toSide: 'left', width,
      }));
      for (const ordered of [connections, [...connections].reverse()]) {
        const input = path.join(tmp, 'wide.json');
        fs.writeFileSync(input, JSON.stringify({ schema_version: 1, diagram_type: 'architecture',
          meta: { title: 'Wide incoming arrows', output: 'wide.html', quality_profile: 'showcase' },
          components, connections: ordered,
        }));
        const result = await layout(input);
        assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
        const tips = new Map(result.connections.map((conn) => [conn.from, conn.points.at(-1)]));
        for (let index = 1; index < connections.length; index += 1) {
          const distance = Math.abs(tips.get(`source-${index}`)[1] - tips.get(`source-${index - 1}`)[1]);
          assert.ok(distance >= 3.5 * (widths[index] + widths[index - 1]), `colliding arrows: ${distance}px`);
        }
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Keep the original first drafts: route-floor repairs must stay fixed, but
// their cramped labels must not pass by being moved far from their own edge.
function assertOnlyLabelDefects(receipt) {
  assert.equal(receipt.ok, false);
  assert.ok(receipt.diagnostics.length > 0);
  for (const issue of receipt.diagnostics) {
    assert.ok(issue.code === 'composition/label-gap'
      || issue.code === 'composition/label-route-clearance'
      || issue.code === 'layout/boundary-encloses-non-member'
      || /^Label ".*" overlaps component /.test(issue.message), JSON.stringify(issue));
  }
}
async function assertVerifiedBoundaryRepair(t, input, receipt) {
  const enclosure = receipt.diagnostics.find(({ evidence }) =>
    evidence.verifiedRepair?.kind === 'optional-boundary-component-placement');
  assert.ok(enclosure, JSON.stringify(receipt.diagnostics));
  assert.equal(enclosure.code, 'layout/boundary-encloses-non-member');
  const { scope, changes } = enclosure.evidence.verifiedRepair;
  assert.equal(scope, 'complete-architecture-compile');
  assert.ok(changes.some(change => change.path.startsWith('/components/')));
  assert.ok(enclosure.supportedFixes.some(fix => fix.includes(changes[0].path) || fix.includes('evidence.verifiedRepair')));

  const original = JSON.parse(fs.readFileSync(input, 'utf8'));
  const repaired = structuredClone(original);
  for (const { op, path: pointer, value } of changes) {
    const [, collection, index, field] = pointer.split('/');
    const item = repaired[collection][Number(index)];
    if (collection === 'components') {
      assert.equal(field, 'pos');
      assert.equal(op, 'replace');
    } else {
      assert.equal(collection, 'connections');
      if (field === 'labelAt') {
        assert.ok(['labelDx', 'labelDy', 'labelSegment'].every(pin => item[pin] === undefined));
      } else {
        assert.ok(field === 'fromSide' || field === 'toSide');
        assert.equal(item.from, item.to);
        assert.equal(op, 'remove');
      }
    }
    assert.equal(Object.hasOwn(item, field), op !== 'add');
    if (op === 'remove') delete item[field];
    else item[field] = value;
  }
  assert.deepEqual(repaired.boundaries, original.boundaries);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-boundary-repair-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const patched = path.join(directory, 'repaired.json');
  const output = path.join(directory, 'repaired.html');
  fs.writeFileSync(patched, JSON.stringify(repaired));
  const render = await runCliInProcess(['render', 'architecture', patched, output, '--quality', 'showcase'], { cwd: directory });
  assert.ifError(render.error);
  assert.equal(render.status, 0, render.stdout + render.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const checked = checkRenderOutputHtml(html);
  assert.equal(checked.ok, true, JSON.stringify(checked.composition.issues));
  assert.deepEqual(checked.composition.issues, []);
  assert.equal(checked.composition.metrics.desktopReadabilityIssues, 0);
  assert.equal(checked.composition.metrics.viewportHeightIssues, 0);
  assert.ok(html.includes(' data-legend=""'));
}

for (const name of ['audit-luna', 'audit-terra', 'queue-sol']) {
  test(`architecture: first draft ${name} fails until its verified boundary repair is applied`, async t => {
    const input = path.join(fixtures, `${name}.architecture.json`);
    const { status, receipt } = await validate('architecture', input);
    assert.equal(status, 1);
    assertOnlyLabelDefects(receipt);
    await assertVerifiedBoundaryRepair(t, input, receipt);
  });
}

test('architecture: the planner keeps a long automatic route to a few strokes instead of an obstacle-hugging staircase', async () => {
  const { connections } = await layout(path.join(fixtures, 'audit-luna.architecture.json'));
  const route = connections.find((conn) => conn.from === 'policy' && conn.to === 'review');
  assert.ok(route, 'policy -> review is routed');
  assert.ok(route.points.length <= 5, `expected at most 4 bends, got ${JSON.stringify(route.points)}`);
});

test('architecture: an automatic route beside a boundary keeps off the frame border', async () => {
  const { connections, boundaries } = await layout(path.join(fixtures, 'queue-sol.architecture.json'));
  const route = connections.find((conn) => conn.from === 'worker' && conn.to === 'dead-letter');
  const frame = boundaries.find((boundary) => boundary.wraps.includes('worker'));
  const right = frame.x + frame.width;
  for (const [x] of route.points.slice(1, -1)) assert.notEqual(Math.round(x), Math.round(right));
});

test('architecture: the queue first draft gives a complete boundary repair and names its cramped self-loop', async t => {
  const input = path.join(fixtures, 'queue-luna.architecture.json');
  const { status, receipt } = await validate('architecture', input);
  assert.equal(status, 1);
  const issue = receipt.diagnostics.find((entry) => entry.code === 'layout/self-loop-ports');
  assert.ok(issue, JSON.stringify(receipt.diagnostics, null, 2));
  const gap = receipt.diagnostics.find(({ code }) => code === 'composition/label-gap');
  assert.ok(gap);
  assert.equal(gap.evidence.verifiedRepair, undefined);
  assert.equal(issue.subject.id, 'retry');
  assert.match(issue.message, /remove fromSide\/toSide/);
  assert.doesNotMatch(issue.message, /farther apart/);
  assert.deepEqual(
    receipt.diagnostics.flatMap(({ evidence }) => evidence.verifiedRepair ? [evidence.verifiedRepair.kind] : []),
    ['optional-boundary-component-placement'],
  );
  await assertVerifiedBoundaryRepair(t, input, receipt);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-self-loop-'));
  try {
    const candidate = JSON.parse(fs.readFileSync(input, 'utf8'));
    for (const conn of candidate.connections) {
      if (conn.from === conn.to) {
        delete conn.fromSide;
        delete conn.toSide;
      }
    }
    const repaired = path.join(tmp, 'queue-luna.architecture.json');
    fs.writeFileSync(repaired, JSON.stringify(candidate));
    const result = await validate('architecture', repaired);
    assert.equal(result.status, 1);
    assertOnlyLabelDefects(result.receipt);
    assert.ok(!result.receipt.diagnostics.some(issue => issue.code === 'layout/self-loop-ports'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The workflow draft from the same study stacked two separate groups of nodes
// in one lane. Failing on the first pair cost the author a full round before
// the second group was even reported.
test('workflow: Luna reports every overlapping pair and its structural conflicts in one round', async () => {
  const { status, receipt } = await validate('workflow', path.join(skillRoot, '..', 'test', 'fixtures/workflow-first-draft/release-luna.workflow.json'));
  assert.equal(status, 1);
  const overlaps = receipt.diagnostics.filter((entry) => entry.code === 'workflow/node-overlap');
  assert.equal(overlaps.length, 7, JSON.stringify(receipt.diagnostics, null, 2));
  const pairs = overlaps.map((entry) => entry.evidence.nodes.map((node) => node.id).join('>'));
  assert.ok(pairs.includes('test_join>staging_deploy'));
  assert.ok(pairs.includes('metric_gate>rollback_stable'));
  const phases = receipt.diagnostics.filter(({ code }) => code === 'workflow/phase-overlap');
  assert.deepEqual(phases.map(({ evidence }) => evidence.phases.map(({ path }) => path)), [
    ['/phases/0', '/phases/1'], ['/phases/1', '/phases/2'],
  ]);
  assert.deepEqual(phases.map(({ evidence }) => evidence.sharedColumns), [[2, 2], [4, 4]]);
  const missingEdges = receipt.diagnostics.filter(({ code }) => code === 'workflow/main-path-missing-edge');
  assert.equal(missingEdges.length, 1);
  assert.deepEqual(missingEdges[0].subject, {
    diagramType: 'workflow', from: 'submit_release', to: 'test_join', path: '/mainPath/0',
  });
  assert.equal(missingEdges[0].evidence.toPath, '/mainPath/1');
  assert.ok(receipt.diagnostics.every(({ evidence }) => evidence.verifiedRepair === undefined));
});

// The same study's queue draft placed the tenant auth component, which only the
// integration boundary wraps, inside the gateway-process frame as well. The
// picture claimed a membership the source never stated.
test('architecture: a component inside a boundary frame it is not wrapped by is reported', async () => {
  const { status, receipt } = await validate('architecture', path.join(fixtures, 'queue-sol.architecture.json'));
  assert.equal(status, 1);
  const issue = receipt.diagnostics.find((entry) => entry.code === 'layout/boundary-encloses-non-member');
  assert.ok(issue, JSON.stringify(receipt.diagnostics, null, 2));
  assert.equal(issue.subject.component, 'auth');
  assert.equal(issue.subject.boundary.label, 'Queue gateway process');
  const example = await validate('architecture', path.join(skillRoot, 'examples', 'production-deployment.architecture.json'));
  assert.equal(example.status, 0, JSON.stringify(example.receipt?.diagnostics));
});

test('architecture: repeated boundary members preserve the showcase enclosure diagnostic', async t => {
  const validate = fastShowcase(t, 'architecture');
  const receipt = await validate({
    meta: { quality_profile: 'showcase' },
    components: [
      { id: 'a', label: 'Member', type: 'backend', pos: [200, 200], size: [120, 60] },
      { id: 'b', label: 'Outsider', type: 'backend', pos: [350, 215], size: [80, 50] },
    ],
    boundaries: [
      { kind: 'region', label: 'Unresolved boundary', wraps: ['missing'] },
      { kind: 'region', label: 'Service boundary', wraps: ['a', 'a'], pad: 130 },
    ],
  });
  const issue = failedDiagnostic(receipt, 'layout/boundary-encloses-non-member');
  assert.equal(issue.subject.component, 'b');
  assert.equal(issue.subject.path, '/boundaries/1');
  assert.doesNotMatch(issue.supportedFixes.join(' '), /add.*wraps/i);
  assert.ok(receipt.diagnostics.every(({ code }) => code !== 'internal/unclassified'));
});

test('architecture: the CLI showcase override diagnoses an enclosure and offers a verified repair', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-enclosure-override-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = path.join(tmp, 'enclosure.json');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Service boundary', output: 'out.html' },
    layout: { mode: 'auto' },
    components: [
      { id: 'member', label: 'Member', type: 'backend', pos: [200, 200], size: [120, 60] },
      { id: 'outsider', label: 'Outsider', type: 'backend', pos: [400, 210], size: [80, 50] },
    ],
    boundaries: [{ kind: 'region', label: 'Service boundary', wraps: ['member'], pad: 170 }],
    connections: [{ id: 'call', from: 'member', to: 'outsider', label: 'calls', labelDy: -8 }],
  }));
  const { status, receipt } = await validate('architecture', input);
  assert.equal(status, 1);
  const enclosure = failedDiagnostic(receipt, 'layout/boundary-encloses-non-member');
  assert.equal(enclosure.subject.component, 'outsider');
  await assertVerifiedBoundaryRepair(t, input, receipt);
});

test('architecture: route-relative label offsets follow a verified boundary repair', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-boundary-relative-label-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const input = path.join(tmp, 'relative-label.json');
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Boundary offset label', output: 'out.html', quality_profile: 'showcase' },
    components: [
      { id: 'member', label: 'Member', type: 'backend', pos: [200, 200], size: [120, 60] },
      { id: 'outsider', label: 'Outsider', type: 'backend', pos: [400, 210], size: [80, 50] },
    ],
    boundaries: [{ kind: 'region', label: 'Service boundary', wraps: ['member'], pad: 170 }],
    connections: [{ id: 'call', from: 'member', to: 'outsider', label: 'calls', labelDy: -8 }],
  }));
  const result = await validate('architecture', input);
  assert.equal(result.status, 1);
  await assertVerifiedBoundaryRepair(t, input, result.receipt);

  const detached = path.join(tmp, 'detached-anchor.json');
  fs.writeFileSync(detached, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Detached fixed anchor', output: 'out.html', quality_profile: 'showcase' },
    components: [
      { id: 'member', label: 'Member', type: 'backend', pos: [260, 200], size: [120, 60] },
      { id: 'outsider', label: 'Outsider', type: 'backend', pos: [450, 215], size: [80, 50] },
      { id: 'sink', label: 'Sink', type: 'backend', pos: [560, 380], size: [120, 60] },
    ],
    boundaries: [{ kind: 'region', label: 'Service boundary', wraps: ['member'], pad: 190 }],
    connections: [{ id: 'call', from: 'outsider', to: 'sink', label: 'writes', labelAt: [528, 350] }],
  }));
  const detachedResult = await validate('architecture', detached);
  assert.equal(detachedResult.status, 1);
  const issue = detachedResult.receipt.diagnostics.find(({ code }) => code === 'layout/boundary-encloses-non-member');
  assert.ok(issue);
  if (issue.evidence.verifiedRepair) {
    const changes = issue.evidence.verifiedRepair.changes;
    assert.ok(!changes.some(change => change.path === '/components/1/pos' && change.value[0] < 200)
      || changes.some(change => change.path === '/connections/0/labelAt' && change.op === 'remove'),
    JSON.stringify(changes));
  }
});

test('architecture: non-member enclosure keeps standard compatibility and rejects misleading showcase membership', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-boundary-profile-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const candidate = JSON.parse(fs.readFileSync(path.join(fixtures, 'queue-sol.architecture.json'), 'utf8'));
  // Isolate ownership from the source fixture's unrelated label-gap defects.
  for (const connection of candidate.connections) delete connection.label;
  const input = path.join(tmp, 'boundary.json');
  for (const quality of ['standard', 'showcase']) {
    candidate.meta.quality_profile = quality;
    fs.writeFileSync(input, JSON.stringify(candidate));
    const result = await runCliInProcess(['validate', 'architecture', input, '--quality', quality, '--json']);
    const receipt = JSON.parse(result.stdout);
    assert.equal(result.status, quality === 'standard' ? 0 : 1, result.stdout + result.stderr);
    const enclosure = receipt.diagnostics?.filter(issue => issue.code === 'layout/boundary-encloses-non-member') || [];
    assert.equal(enclosure.length, quality === 'standard' ? 0 : 1);
  }
});
