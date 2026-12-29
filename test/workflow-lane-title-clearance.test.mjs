import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseAttrs } from '../archify/renderers/shared/svg-tags.mjs';
import { cardTextWidth } from '../archify/renderers/shared/text-fit.mjs';
import { segmentIntersectsRect } from '../archify/renderers/shared/geometry.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'archify/bin/archify.mjs');

function compile(workflow) {
  return compileWorkflow({ workflow, qualityProfile: 'showcase' });
}

function withoutSides(workflow, ids) {
  const copy = structuredClone(workflow);
  for (const edge of copy.edges) {
    if (ids.includes(edge.id)) {
      delete edge.fromSide;
      delete edge.toSide;
    }
  }
  return copy;
}

const laneTitleWorkflow = {
  schema_version: 2,
  diagram_type: 'workflow',
  meta: { title: 'Lane label test', locale: 'zh-CN', output: 'lane-label.html' },
  lanes: [
    { id: 'requester', label: '发起人（职责和入口待确定）' },
    { id: 'handler', label: '处理人员（职责和入口待确定）以及相关业务参与者' },
  ],
  nodes: [
    { id: 'request', lane: 'requester', col: 0, type: 'frontend', label: '发起请求' },
    { id: 'identify', lane: 'handler', col: 0, type: 'frontend', label: '识别请求' },
  ],
  edges: [
    { id: 'handoff', from: 'request', to: 'identify', role: 'main', fromSide: 'bottom', toSide: 'top' },
  ],
  mainPath: ['request', 'identify'],
};

test('an opted-in lane title wraps without pushing a straight handoff past the full heading', () => {
  const plain = compile(laneTitleWorkflow);
  const workflow = structuredClone(laneTitleWorkflow);
  workflow.lanes[1].labelMaxWidth = 96;
  const result = compile(workflow);

  assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.ok(result.receipt.viewBox[0] < plain.receipt.viewBox[0]);
  assert.ok(result.receipt.nodes[0].x < plain.receipt.nodes[0].x);
  assert.equal(result.receipt.nodes[0].y, plain.receipt.nodes[0].y);
  const { points } = result.receipt.edges.find(({ id }) => id === 'handoff');
  assert.equal(points.length, 2);
  assert.equal(points[0][0], points[1][0]);

  const label = result.svg.match(/<text aria-label="02 \/ [^"]+" x="[^"]+" y="([^"]+)"[^>]*>(.*?)<\/text>/u);
  assert.ok(label, 'the wrapped heading exposes the full label');
  const spans = [...label[2].matchAll(/<tspan x="[^"]+" dy="([^"]+)">([^<]+)<\/tspan>/gu)];
  assert.ok(spans.length > 1);
  assert.equal(spans.map(([, , text]) => text).join('').replace(/\s+/g, ''),
    `02/${workflow.lanes[1].label}`);
  assert.ok(spans.every(([, , text]) => !/^[）。，]/u.test(text)));
  const lastBaseline = Number(label[1]) + spans.reduce((sum, [, dy]) => sum + Number(dy), 0);
  assert.ok(result.receipt.nodes[1].y > lastBaseline);
});

test('a wrapped studio heading fits its pill and keeps the whole background clear of the handoff', () => {
  const workflow = withoutSides(laneTitleWorkflow, ['handoff']);
  const lane = workflow.lanes[1];
  lane.label = 'Review and approve the proposed release schedule';
  lane.labelMaxWidth = 100;
  const result = compile(workflow);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));

  const heading = result.svg.match(/(<rect [^>]*class="wf-lane-pill"[^>]*>)\s*(<text [^>]*aria-label="02 \/ [^"]+"[^>]*>)(.*?)<\/text>/u);
  assert.ok(heading, 'expected a wrapped studio lane title');
  const { x, y, width, height } = parseAttrs(heading[1]);
  const pill = { x: Number(x), y: Number(y), width: Number(width), height: Number(height) };
  const title = parseAttrs(heading[2]);
  const spans = [...heading[3].matchAll(/<tspan ([^>]+)>([^<]+)<\/tspan>/gu)];
  assert.ok(spans.length > 1 && pill.width <= lane.labelMaxWidth);
  assert.equal(spans.map(([, , text]) => text).join(''), `02 / ${lane.label}`);
  let baseline = Number(title.y);
  for (const [, attributes, text] of spans) {
    const line = parseAttrs(attributes);
    baseline += Number(line.dy);
    assert.ok(Number(line.x) + cardTextWidth(text.trimEnd(), Number(title['font-size'])) <= pill.x + pill.width);
  }
  assert.ok(baseline < pill.y + pill.height && pill.y + pill.height < result.receipt.nodes[1].y);
  const { points } = result.receipt.edges[0];
  for (const [index, start] of points.slice(0, -1).entries()) {
    assert.ok(!segmentIntersectsRect({ start, end: points[index + 1] }, pill));
  }
});

test('a short title fits without changing the existing drawing and v1 rejects the wrap option', () => {
  const workflow = structuredClone(laneTitleWorkflow);
  workflow.lanes[1].label = 'Review';
  for (const example of [workflow, withoutSides(workflow, ['handoff'])]) {
    const plain = compile(example);
    example.lanes[1].labelMaxWidth = 96;
    const result = compile(example);
    assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.deepEqual(result.receipt, plain.receipt);
    assert.equal(result.svg, plain.svg);
  }

  workflow.schema_version = 1;
  const v1 = compile(workflow);
  assert.equal(v1.ok, false);
  assert.ok(v1.diagnostics.some(({ subject }) => subject?.path === '/lanes/1/labelMaxWidth'));
});

test('a wrapped heading retains whole English words and escaped punctuation', () => {
  const workflow = structuredClone(laneTitleWorkflow);
  workflow.lanes[1].label = '审批（Readiness & accessibility review）';
  workflow.lanes[1].labelMaxWidth = 100;
  const result = compile(workflow);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const heading = result.svg.match(/<text aria-label="(02 \/ [^"]+)"[^>]*>(.*?)<\/text>/u);
  assert.ok(heading);
  assert.equal(heading[1], '02 / 审批（Readiness &amp; accessibility review）');
  assert.equal(heading[2].replace(/<[^>]+>/gu, ''), heading[1], 'copying the heading retains word separators');
  const spans = [...heading[2].matchAll(/<tspan[^>]*>([^<]+)<\/tspan>/gu)].map(([, line]) => line);
  assert.ok(spans.some((line) => line.includes('accessibility')));
  assert.ok(spans.every((line) => !line.startsWith('）')));
  assert.ok(spans.every((line) => !line.endsWith('（')));
});

function pinnedTitleWorkflow() {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Pinned lane heading', output: 'pinned.html' },
    lanes: [{ id: 'first', label: 'Build' }, { id: 'second', label: 'Release preparation X' }],
    nodes: [
      { id: 'a', lane: 'first', col: 0, type: 'backend', label: 'Build' },
      { id: 'b', lane: 'first', col: 2, type: 'backend', label: 'Verify' },
      { id: 'c', lane: 'second', col: 0, type: 'backend', label: 'Release' },
    ],
    edges: [
      { id: 'pinned', from: 'a', to: 'b', fromSide: 'top', toSide: 'top', via: [[217.2, 83], [457.2, 83]] },
      { id: 'handoff', from: 'a', to: 'c', fromSide: 'bottom', toSide: 'top' },
    ],
  };
}

test('wrapping a later lane preserves the shared columns for an absolute route', () => {
  const workflow = pinnedTitleWorkflow();
  const plain = compile(workflow);
  assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));

  workflow.lanes[1].labelMaxWidth = 150;
  const wrapped = compile(workflow);
  assert.equal(wrapped.ok, true, JSON.stringify(wrapped.diagnostics));
  assert.match(wrapped.svg, /<tspan [^>]*>X<\/tspan>/u);
  assert.deepEqual(wrapped.receipt.columns, plain.receipt.columns);
  assert.deepEqual(wrapped.receipt.edges.find(({ id }) => id === 'pinned'),
    plain.receipt.edges.find(({ id }) => id === 'pinned'));
});

test('a pinned route clears a short wrapped line and still rejects an intersection with a longer line', () => {
  const workflow = pinnedTitleWorkflow();
  workflow.lanes = [{ id: 'first', label: 'Release preparation X', labelMaxWidth: 150 }];
  workflow.nodes.pop();
  workflow.edges.pop();
  workflow.edges[0].via = [[94, 83], [334, 83]];

  const besideShortLine = compile(workflow);
  assert.equal(besideShortLine.ok, true, JSON.stringify(besideShortLine.diagnostics));
  assert.deepEqual(besideShortLine.receipt.edges[0].points.slice(1, -1), workflow.edges[0].via);

  workflow.edges[0].via = [[94, 70], [334, 70]];
  const throughLongLine = compile(workflow);
  assert.equal(throughLongLine.ok, false);
  assert.ok(throughLongLine.diagnostics.some(({ message }) => message.includes('lane/phase/group label clearance')));
});

const releaseFlow = {
  schema_version: 2,
  diagram_type: 'workflow',
  meta: { title: 'Release flow', output: 'stack.html' },
  lanes: [{ id: 'pipe', label: 'Pipeline' }],
  nodes: [
    { id: 'a', lane: 'pipe', col: 0, type: 'backend', label: 'Compile', sublabel: 'build sources', yOffset: -90 },
    { id: 'b', lane: 'pipe', col: 0, type: 'backend', label: 'Test', sublabel: 'run the suite', yOffset: 0 },
    { id: 'c', lane: 'pipe', col: 0, type: 'backend', label: 'Package', sublabel: 'make artifacts', yOffset: 90 },
    { id: 's1', lane: 'pipe', col: 1, type: 'backend', label: 'Review', sublabel: 'checks the change and its tests' },
    { id: 's2', lane: 'pipe', col: 2, type: 'backend', label: 'Approve', sublabel: 'signs off on the release scope' },
    { id: 's3', lane: 'pipe', col: 3, type: 'backend', label: 'Deploy', sublabel: 'rolls out to every environment' },
    { id: 's4', lane: 'pipe', col: 4, type: 'backend', label: 'Verify', sublabel: 'runs smoke tests in production' },
    { id: 's5', lane: 'pipe', col: 5, type: 'backend', label: 'Announce', sublabel: 'posts release notes to channel' },
  ],
  edges: [
    { id: 'ab', from: 'a', to: 'b', fromSide: 'bottom', toSide: 'top' },
    { id: 'bc', from: 'b', to: 'c', fromSide: 'bottom', toSide: 'top' },
    { id: 'c1', from: 'c', to: 's1', label: 'hand off' },
    { id: 'e1', from: 's1', to: 's2', label: 'next step' },
    { id: 'e2', from: 's2', to: 's3', label: 'next step' },
    { id: 'e3', from: 's3', to: 's4', label: 'next step' },
    { id: 'e4', from: 's4', to: 's5', label: 'next step' },
  ],
};

test('adjacent handoffs clear the first-column headers in both directions', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', meta: { title: 'Access', output: 'access.html' },
    lanes: ['Web', 'Library', 'Tooling'].map(id => ({ id, label: id })),
    nodes: [
      { id: 'edit', label: 'Edit', type: 'backend', lane: 'Web', col: 0 },
      { id: 'login', label: 'Login', type: 'backend', lane: 'Library', col: 0 },
      { id: 'key', label: 'Get a key', type: 'backend', lane: 'Tooling', col: 0 },
    ],
    edges: [{ from: 'login', to: 'edit', label: 'Editors' }, { from: 'login', to: 'key', label: 'Members' }],
  };
  const result = compile(workflow);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  assert.equal(result.receipt.labels.length, 2);
  for (const edge of result.receipt.edges) {
    assert.equal(edge.points.length, 2);
    assert.equal(edge.points[0][0], edge.points[1][0]);
  }
  assert.ok(result.receipt.viewBox[0] <= 820);
});

test('same-column inward bottom-to-top pins do not widen the canvas', () => {
  const pinned = compile(releaseFlow);
  const plain = compile(withoutSides(releaseFlow, ['ab', 'bc']));
  assert.equal(pinned.ok, true, JSON.stringify(pinned.diagnostics));
  assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));
  assert.deepEqual(pinned.receipt.columns, plain.receipt.columns);
  assert.deepEqual(pinned.receipt.viewBox, plain.receipt.viewBox);
  assert.deepEqual(pinned.receipt.diagnostics, []);
  assert.ok(pinned.receipt.viewBox[0] <= 1240);
});

test('the upward inward gap is the same exemption', () => {
  const upward = structuredClone(releaseFlow);
  upward.edges = [
    { id: 'cb', from: 'c', to: 'b', fromSide: 'top', toSide: 'bottom' },
    { id: 'ba', from: 'b', to: 'a', fromSide: 'top', toSide: 'bottom' },
    ...releaseFlow.edges.filter((edge) => edge.id !== 'ab' && edge.id !== 'bc'),
  ];
  const pinned = compile(upward);
  const plain = compile(withoutSides(upward, ['cb', 'ba']));
  assert.equal(pinned.ok, true, JSON.stringify(pinned.diagnostics));
  assert.deepEqual(pinned.receipt.columns, plain.receipt.columns);
  assert.deepEqual(pinned.receipt.viewBox, plain.receipt.viewBox);
});

test('a same-column route around the middle card keeps the inward exemption', () => {
  for (const edge of [
    { id: 'ac', from: 'a', to: 'c', fromSide: 'bottom', toSide: 'top' },
    { id: 'ca', from: 'c', to: 'a', fromSide: 'top', toSide: 'bottom' },
  ]) {
    const workflow = structuredClone(releaseFlow);
    workflow.edges = [edge, ...releaseFlow.edges.filter((item) => item.id !== 'ab' && item.id !== 'bc')];
    const pinned = compile(workflow);
    const plain = compile(withoutSides(workflow, [edge.id]));
    assert.equal(pinned.ok, true, JSON.stringify(pinned.diagnostics));
    assert.deepEqual(pinned.receipt.columns, plain.receipt.columns, edge.id);
  }
});

test('arriving on the upper card top still clears the lane title', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Upper top', output: 'upper-top.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'pipe', label: 'Pipeline' }],
    nodes: [
      { id: 'a', lane: 'pipe', col: 0, type: 'backend', label: 'Compile', yOffset: -90 },
      { id: 'c', lane: 'pipe', col: 0, type: 'backend', label: 'Package', yOffset: 90 },
    ],
    edges: [{ id: 'ca', from: 'c', to: 'a', toSide: 'top' }],
  };
  const pinned = compile(workflow);
  const plain = compile(withoutSides(workflow, ['ca']));
  assert.equal(pinned.ok, true, JSON.stringify(pinned.diagnostics));
  assert.equal(plain.ok, true, JSON.stringify(plain.diagnostics));
  assert.ok(pinned.receipt.columns[0] > plain.receipt.columns[0]);
  const titleRight = 54 + '01 / Pipeline'.length * 6.2;
  const route = pinned.receipt.edges.find((edge) => edge.id === 'ca').points;
  assert.ok(route.some((point) => point[0] + 0.0001 >= titleRight && point[1] < 82));
});

test('a cross-lane top route still moves farther for a wider lane title', () => {
  const make = (label) => ({
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Lane header route obstacle', output: 'lane-header-obstacle.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'top', label }, { id: 'bottom', label: 'Bottom' }],
    nodes: [
      { id: 'a', lane: 'top', col: 0, type: 'backend', label: 'A' },
      { id: 'b', lane: 'bottom', col: 4, type: 'database', label: 'B' },
    ],
    edges: [{ id: 'ab', from: 'a', to: 'b', fromSide: 'top', toSide: 'top' }],
  });
  const wide = compile(make('Responsibility owner'));
  const narrow = compile(make('R'));
  assert.equal(wide.ok, true, JSON.stringify(wide.diagnostics));
  assert.equal(narrow.ok, true, JSON.stringify(narrow.diagnostics));
  assert.ok(wide.receipt.columns[0] > narrow.receipt.columns[0]);
});

test('authored absolute geometry keeps the lane-title shift', () => {
  // An inward pin here supplies the only shift, so exempting it would move the
  // cards away from the authored `via` points of another edge.
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Mixed pins', output: 'mixed.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'pipe', label: 'Pipeline owner' }],
    nodes: [
      { id: 'compile', lane: 'pipe', col: 0, type: 'backend', label: 'Compile', yOffset: -90 },
      { id: 'test', lane: 'pipe', col: 0, type: 'backend', label: 'Test', yOffset: 0 },
      { id: 'deploy', lane: 'pipe', col: 1, type: 'backend', label: 'Deploy', yOffset: 90 },
    ],
    edges: [
      { id: 'ab', from: 'compile', to: 'test', fromSide: 'bottom', toSide: 'top' },
      {
        id: 'bz',
        from: 'test',
        to: 'deploy',
        fromSide: 'bottom',
        toSide: 'left',
        via: [[173.8, 244], [224.8, 244], [224.8, 292]],
      },
    ],
  };
  for (const qualityProfile of ['standard', 'showcase']) {
    const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const route = result.receipt.edges.find((edge) => edge.id === 'bz').points;
    assert.equal(route[0][0], result.receipt.columns[0]);
    assert.equal(route[0][0], route[1][0], 'the authored first segment must stay vertical');
  }
});

test('a wide straight inward label stays inside the canvas', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Wide label', output: 'wide.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'pipe', label: 'Release Pipeline' }],
    nodes: [
      { id: 'compile', lane: 'pipe', col: 0, type: 'backend', label: 'Compile', yOffset: -80 },
      { id: 'test', lane: 'pipe', col: 0, type: 'backend', label: 'Test', yOffset: 80 },
    ],
    edges: [{
      id: 'ab',
      from: 'compile',
      to: 'test',
      fromSide: 'bottom',
      toSide: 'top',
      route: 'straight',
      label: 'Run integration tests and verify build artifacts',
    }],
  };
  for (const qualityProfile of ['standard', 'showcase']) {
    const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
});

test('cross-lane routes beside an inward stack stay valid', () => {
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Cross lane beside stack', output: 'cross.html', legend: { mode: 'hidden' } },
    lanes: [{ id: 'rp', label: 'Release Pipeline' }, { id: 'pay', label: 'Payments' }],
    nodes: [
      { id: 'review', lane: 'rp', col: 0, type: 'backend', label: 'Review', yOffset: -60 },
      { id: 'approve', lane: 'rp', col: 0, type: 'backend', label: 'Approve', yOffset: 42 },
      { id: 'notify', lane: 'pay', col: 1, type: 'backend', label: 'Notify', yOffset: 0 },
      { id: 'reconcile', lane: 'pay', col: 0, type: 'backend', label: 'Reconcile', yOffset: 70 },
    ],
    edges: [
      { id: 'ab', from: 'review', to: 'approve', fromSide: 'bottom', toSide: 'top', label: 'Transfer requested' },
      { id: 'handoff', from: 'review', to: 'notify' },
      { id: 'ret', from: 'reconcile', to: 'review', fromSide: 'bottom' },
    ],
  };
  for (const qualityProfile of ['standard', 'showcase']) {
    const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  }
});

test('public validation accepts the reported same-column stack', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-lane-title-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'stack.workflow.json');
  fs.writeFileSync(input, JSON.stringify(releaseFlow));
  const validated = spawnSync(process.execPath, [cli, 'validate', 'workflow', input, '--layout-json', '--quality', 'showcase'], {
    encoding: 'utf8',
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  const receipt = JSON.parse(validated.stdout);
  assert.equal(receipt.ok, true);
  assert.ok(receipt.viewBox[0] <= 1240);
});
