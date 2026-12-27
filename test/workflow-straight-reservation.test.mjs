import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { labelPoint, segmentIntersectsRect } from '../archify/renderers/shared/geometry.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'test/fixtures/workflow-first-draft/automatic-fanout.workflow.json');
const cli = path.join(root, 'archify/bin/archify.mjs');
const load = () => JSON.parse(fs.readFileSync(fixture, 'utf8'));
const length = points => points.slice(1).reduce((sum, point, index) => (
  sum + Math.hypot(point[0] - points[index][0], point[1] - points[index][1])
), 0);
const edgeById = (result, id) => result.receipt.edges.find(edge => edge.id === id);

function assertStraightBranch(points, nodes) {
  assert.equal(points.length, 2, JSON.stringify(points));
  const [[x1, y1], [x2, y2]] = points;
  const source = nodes.find(node => node.id === 'begin');
  const target = nodes.find(node => node.id === 'messages');
  assert.equal(x1, x2);
  assert.equal(y1, source.y + source.height);
  assert.equal(y2, target.y);
  assert.ok(y1 < y2);
  for (const node of [source, target]) assert.ok(x1 > node.x && x1 < node.x + node.width);
}

function assertShortFanOut(result) {
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  const main = edgeById(result, 'begin-llm');
  const branch = edgeById(result, 'begin-messages');
  // On the old straight-first path the branch grew to 1494px and displaced
  // the main edge. Bound the user-visible detour, without choosing its ports
  // or freezing a better future automatic route to these exact coordinates.
  assert.ok(length(main.points) <= 200, JSON.stringify(main));
  assert.ok(length(branch.points) <= 650, JSON.stringify(branch));
  assert.ok(main.points.length - 2 <= 2);
  assert.ok(branch.points.length - 2 <= 4);
}

test('the automatic cross-lane branch shares one vertical port position in both profiles', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const result = compileWorkflow({ workflow: load(), qualityProfile });
    assertShortFanOut(result);
    assertStraightBranch(edgeById(result, 'begin-messages').points, result.receipt.nodes);
  }
});

test('a diagonal handoff can use one horizontal run beside a long caption', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', meta: { title: 'Templates', output: 'flow.html' },
    lanes: [{ id: 'web', label: 'Web' }, { id: 'library', label: 'Library' }],
    nodes: [
      { id: 'visible', lane: 'library', col: 1, type: 'backend', label: 'Visible' },
      { id: 'detail', lane: 'web', col: 1, type: 'backend', label: 'Detail' },
      { id: 'link', lane: 'web', col: 2, type: 'backend', label: 'Link' },
      { id: 'copy', lane: 'library', col: 2, type: 'backend', label: 'Copy' },
    ],
    edges: [
      { id: 'open', from: 'visible', to: 'detail', label: 'Read or copy a template' },
      { id: 'share', from: 'detail', to: 'link', label: 'Share' },
      { id: 'quick', from: 'visible', to: 'copy', label: 'Quick' },
      { id: 'fill', from: 'detail', to: 'copy', label: 'Fill' },
    ],
  };
  const compile = () => compileWorkflow({ workflow, qualityProfile: 'showcase' });
  const result = compile();
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const points = edgeById(result, 'fill').points;
  assert.ok(points.length <= 4, JSON.stringify(points));
  for (const id of ['open', 'share', 'quick']) assert.equal(edgeById(result, id).points.length, 2);

  // Relative offsets still apply to the automatic caption, including on a
  // replacement path. They must not change the selected route.
  const caption = plan => plan.receipt.labels.find(label => label.edge === 'fill');
  workflow.edges.at(-1).labelDy = 2;
  const shifted = compile();
  assert.equal(shifted.ok, true, JSON.stringify(shifted.diagnostics));
  assert.deepEqual(shifted.receipt.edges, result.receipt.edges);
  assert.equal(caption(shifted).y, caption(result).y + 2);
});

test('simplifying one lane change leaves room for the other diagonal return', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', meta: { title: 'Handoffs', output: 'flow.html' },
    lanes: [{ id: 'r0', label: 'Review' }, { id: 'r1', label: 'Run' }],
    nodes: ['a10', 'a12', 'a11', 'a00', 'a02', 'a01'].map(id => ({
      id, label: id, type: 'backend', lane: 'r' + id[1], col: Number(id[2]) + 1,
    })),
    edges: [
      { id: 'p0', from: 'a00', to: 'a01', label: 'Finish' },
      { id: 'p1', from: 'a01', to: 'a02' },
      { id: 'p2', from: 'a00', to: 'a10', label: '任务开始', variant: 'emphasis' },
      { id: 'p3', from: 'a10', to: 'a11', label: 'Finish' },
      { id: 'p4', from: 'a00', to: 'a11' },
      { id: 'p5', from: 'a12', to: 'a01', label: '报告' },
    ],
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  // Taking the open track too early sends the return around the top row.
  for (const id of ['p4', 'p5']) {
    const points = edgeById(result, id).points;
    assert.ok(length(points) < 250, JSON.stringify(points));
  }
});

test('public validation and rendered SVG preserve the mixed fan-out without a large detour', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-straight-reservation-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const run = args => spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8', env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  const validated = run(['validate', 'workflow', fixture, '--quality', 'showcase', '--json']);
  assert.equal(validated.status, 0, validated.stdout + validated.stderr);
  const receipt = JSON.parse(validated.stdout);
  for (const metric of ['properCrossings', 'ambiguousCorridors', 'arrowheadCollisions']) {
    assert.equal(receipt.composition.metrics[metric], 0, metric);
  }
  const output = path.join(directory, 'fan-out.html');
  const rendered = run(['render', 'workflow', fixture, output, '--quality', 'showcase']);
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const nodes = [...html.matchAll(/<g\b[^>]*data-node-id="(begin|messages)"[^>]*>[^]*?<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map(([, id, x, y, width, height]) => ({ id, x: +x, y: +y, width: +width, height: +height }));
  for (const id of ['begin-llm', 'begin-messages']) {
    const tag = [...html.matchAll(/<path\b[^>]*>/g)].map(match => match[0])
      .find(value => value.includes(`data-edge-id="${id}"`));
    assert.ok(tag, id);
    const points = tag.match(/data-composition-points="([^"]+)"/)[1]
      .split(';').map(pair => pair.split(',').map(Number));
    if (id === 'begin-messages') assertStraightBranch(points, nodes);
    assert.ok(length(points) <= (id === 'begin-messages' ? 650 : 200), id);
  }
});

test('an already valid same-style fan-out keeps short routes rather than moving to an outer corridor', () => {
  const workflow = load();
  workflow.edges[0].variant = 'emphasis';
  delete workflow.edges[0].role;
  assertShortFanOut(compileWorkflow({ workflow, qualityProfile: 'showcase' }));
});

test('straight reservation preserves input content and deterministic node geometry', () => {
  const workflow = load();
  const before = JSON.stringify(workflow);
  const reordered = structuredClone(workflow);
  reordered.nodes.reverse();
  reordered.edges.reverse();
  for (const qualityProfile of ['standard', 'showcase']) {
    const first = compileWorkflow({ workflow, qualityProfile });
    const second = compileWorkflow({ workflow: reordered, qualityProfile });
    assert.deepEqual(second, first);
    assert.equal(first.receipt.nodes.length, workflow.nodes.length);
    assert.equal(first.receipt.edges.length, workflow.edges.length);
  }
  assert.equal(JSON.stringify(workflow), before);
});

test('a central blocker keeps the cross-lane branch on a clear detour', () => {
  const workflow = load();
  workflow.nodes.push({ id: 'blocker', lane: 'tools', col: 1, type: 'backend', label: 'Blocker' });
  for (const qualityProfile of ['standard', 'showcase']) {
    const baseline = compileWorkflow({ workflow: load(), qualityProfile });
    const straightBranch = edgeById(baseline, 'begin-messages').points;
    const result = compileWorkflow({ workflow, qualityProfile });
    assertShortFanOut(result);
    const blocker = result.receipt.nodes.find(node => node.id === 'blocker');
    assert.ok(segmentIntersectsRect({ start: straightBranch[0], end: straightBranch[1] }, blocker));
    const { points } = edgeById(result, 'begin-messages');
    assert.ok(points.length > 2);
    assert.ok(points.slice(1).every((end, index) => !segmentIntersectsRect({ start: points[index], end }, blocker)));
  }
});

// Keep the source lane narrow. With roomy cards even the ordinary planner
// can use a straight route, so it would not detect a lost routing control.
function narrowFanOut() {
  const workflow = load();
  for (const node of workflow.nodes) if (node.lane === 'runtime') node.width = 92;
  return workflow;
}

test('authored endpoint sides keep their ports without the straight shortcut', () => {
  const workflow = narrowFanOut();
  Object.assign(workflow.edges[0], { fromSide: 'bottom', toSide: 'top' });
  for (const qualityProfile of ['standard', 'showcase']) {
    const result = compileWorkflow({ workflow, qualityProfile });
    assertShortFanOut(result);
    const { points } = edgeById(result, 'begin-messages');
    const source = result.receipt.nodes.find(node => node.id === 'begin');
    const target = result.receipt.nodes.find(node => node.id === 'messages');
    assert.ok(points.length > 2);
    assert.equal(points[0][1], source.y + source.height);
    assert.equal(points[0][0], points[1][0]);
    assert.ok(points[0][1] < points[1][1]);
    assert.equal(points.at(-1)[1], target.y);
    assert.equal(points.at(-1)[0], points.at(-2)[0]);
    assert.ok(points.at(-2)[1] < points.at(-1)[1]);
  }
});

test('labelDx and labelDy leave the same-column cross-lane branch straight', () => {
  const labelOf = result => result.receipt.labels.find(entry => entry.edge === 'begin-messages');
  const compile = (qualityProfile, fields) => {
    const workflow = load();
    Object.assign(workflow.edges[0], fields);
    return compileWorkflow({ workflow, qualityProfile });
  };
  for (const qualityProfile of ['standard', 'showcase']) {
    const omitted = compile(qualityProfile, {});
    assert.equal(omitted.ok, true, JSON.stringify(omitted.diagnostics));
    const omittedPoints = edgeById(omitted, 'begin-messages').points;
    assertStraightBranch(omittedPoints, omitted.receipt.nodes);
    const omittedLabel = labelOf(omitted);
    for (const fields of [{ labelDx: 0 }, { labelDy: 0 }]) {
      const result = compile(qualityProfile, fields);
      assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
      const points = edgeById(result, 'begin-messages').points;
      assertStraightBranch(points, result.receipt.nodes);
      assert.deepEqual(points, omittedPoints);
      const label = labelOf(result);
      assert.deepEqual([label.x, label.y], [omittedLabel.x, omittedLabel.y]);
    }
    const shifted = compile(qualityProfile, { labelDy: 4 });
    assert.equal(shifted.ok, true, JSON.stringify(shifted.diagnostics));
    assert.deepEqual(edgeById(shifted, 'begin-messages').points, omittedPoints);
    const shiftedLabel = labelOf(shifted);
    assert.equal(shiftedLabel.x, omittedLabel.x);
    assert.equal(shiftedLabel.y, omittedLabel.y + 4);
  }
});

test('bias alone does not straighten the same-column cross-lane branch', () => {
  for (const qualityProfile of ['standard', 'showcase']) {
    const workflow = narrowFanOut();
    workflow.edges[0].bias = 0.5;
    const result = compileWorkflow({ workflow, qualityProfile });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.ok(edgeById(result, 'begin-messages').points.length > 2);
  }
});

test('explicit canvas, node dimensions, endpoint sides and absolute waypoints stay authoritative', () => {
  const workflow = load();
  workflow.meta.viewBox = [1024, 1000];
  workflow.nodes.forEach(node => { node.width = node.id === 'messages' ? 128 : 92; });
  Object.assign(workflow.edges[0], {
    fromSide: 'right', toSide: 'top', via: [[276, 246], [276, 483], [214, 483]],
  });
  const before = JSON.stringify(workflow);
  const result = compileWorkflow({ workflow, qualityProfile: 'standard' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  assert.equal(JSON.stringify(workflow), before);
  assert.deepEqual(result.receipt.viewBox, workflow.meta.viewBox);
  for (const node of workflow.nodes) {
    assert.equal(result.receipt.nodes.find(entry => entry.id === node.id).width, node.width);
  }
  const edge = edgeById(result, 'begin-messages');
  assert.deepEqual(edge.points.slice(1, -1), workflow.edges[0].via);
  const source = result.receipt.nodes.find(node => node.id === 'begin');
  const target = result.receipt.nodes.find(node => node.id === 'messages');
  assert.equal(edge.points[0][0], source.x + source.width);
  assert.equal(edge.points.at(-1)[1], target.y);
  // The neighbour may slide its own port to distinguish its stroke from the
  // pinned branch. It must leave the authored route and all boxes untouched.
  const showcase = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(showcase.ok, true, JSON.stringify(showcase.diagnostics));
  assert.deepEqual(showcase.receipt.diagnostics, []);
  assert.deepEqual(showcase.receipt.nodes, result.receipt.nodes);
  assert.deepEqual(showcase.receipt.viewBox, workflow.meta.viewBox);
  assert.deepEqual(edgeById(showcase, 'begin-messages').points, edge.points);
  const main = edgeById(showcase, 'begin-llm');
  assert.ok(length(main.points) <= 200, JSON.stringify(main));
  assert.notDeepEqual(main.points[0], edge.points[0]);
});

test('endpoint clearance repair does not move the neighbours authored endpoint-side controls', () => {
  const workflow = load();
  workflow.meta.viewBox = [1024, 1000];
  workflow.nodes.forEach(node => { node.width = node.id === 'messages' ? 128 : 92; });
  Object.assign(workflow.edges[0], {
    fromSide: 'right', toSide: 'top', via: [[276, 246], [276, 483], [214, 483]],
  });
  // With both source sides pinned, the collision remains actionable; a
  // successful repair must never be obtained by silently sliding either pin.
  workflow.edges[1].fromSide = 'right';
  const result = compileWorkflow({ workflow, qualityProfile: 'standard' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.ok(result.receipt.diagnostics.some(diagnostic => diagnostic.code === 'composition/ambiguous-corridor'));
  const branch = edgeById(result, 'begin-messages');
  assert.deepEqual(branch.points.slice(1, -1), workflow.edges[0].via);
  const source = result.receipt.nodes.find(node => node.id === 'begin');
  const main = edgeById(result, 'begin-llm');
  assert.equal(main.points[0][0], source.x + source.width);
  assert.deepEqual(main.points[0], branch.points[0]);
});

test('authored zero-valued relative label controls retain their source segment anchor', () => {
  const workflow = load();
  Object.assign(workflow.edges[0], { labelDx: 0, labelDy: 0, labelSegment: 0 });
  const before = JSON.stringify(workflow);
  const result = compileWorkflow({ workflow, qualityProfile: 'standard' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(JSON.stringify(workflow), before);
  const edge = edgeById(result, 'begin-messages');
  const label = result.receipt.labels.find(entry => entry.edge === 'begin-messages');
  assert.deepEqual([label.x, label.y], labelPoint(workflow.edges[0], edge.points));
});
