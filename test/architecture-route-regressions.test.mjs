import { connectorPath, connectorPathSegments } from '../archify/renderers/shared/connector-style.mjs';
import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { automaticComponentPositions } from '../archify/renderers/architecture/automatic-placement.mjs';
import { placeAutomaticLabels } from '../archify/renderers/shared/automatic-labels.mjs';
import { arrowheadTriangle, maskCoversArrowhead } from '../archify/renderers/shared/arrowhead.mjs';
import { drawnPathRectClearance, prepareCrossingPath } from '../archify/renderers/shared/route-crossings.mjs';
import { measuredCrossingPairs, routeSpanMeasures, sharedNeighborCandidates } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { connectionLabelBoxAt, createArchitectureRouter, parallelRunMeasures, routeStrokeWidth } from '../archify/renderers/architecture/routing.mjs';
import { frameBorderSegments, properSegmentIntersection, rectsOverlap, roundedPath, segmentRectClearance } from '../archify/renderers/shared/geometry.mjs';

const fixtureUrl = name => new URL(`fixtures/architecture-route-regressions/${name}.json`, import.meta.url);
const load = name => JSON.parse(readFileSync(fixtureUrl(name), 'utf8'));
const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
const renderer = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));

async function measuredLayout(name) {
  const result = await runRendererInProcess([renderer, '--layout-json', fileURLToPath(fixtureUrl(name))]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const layout = JSON.parse(result.stdout);
  return new Map(load(name).connections.map(({ id }, index) => [id, layout.connections[index]]));
}

async function inferredLayout(t, components, connections, boundaries, quality = 'showcase') {
  const dir = mkdtempSync(join(tmpdir(), 'archify-inferred-layout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'input.json');
  writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Inferred layout', output: 'output.html', quality_profile: quality },
    components, connections, boundaries,
  }));
  const { status, receipt } = await validate(input, quality, '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  return receipt;
}

async function renderFacingCards(t, { horizontal = true, gap, connection, peer = false }) {
  const dir = mkdtempSync(join(tmpdir(), 'archify-facing-cards-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'input.json');
  const output = join(dir, 'output.html');
  const positions = [[80, 80], horizontal ? [200 + gap, 80] : [80, 140 + gap]];
  const components = positions.map((pos, index) => ({
    id: index ? 'target' : 'source', type: 'backend', label: index ? 'Target' : 'Source', pos, size: [120, 60],
  }));
  const connections = [{ from: 'source', to: 'target', ...connection }];
  if (peer) {
    components.push(
      { id: 'producer', type: 'backend', label: 'Producer', pos: [80, 190], size: [120, 60] },
      { id: 'consumer', type: 'backend', label: 'Consumer', pos: [232, 190], size: [120, 60] },
    );
    connections.push({ from: 'producer', to: 'consumer', fromSide: 'right', toSide: 'left', via: [] });
  }
  writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Facing cards', viewBox: [560, 360], output: 'output.html' },
    components, connections,
  }));
  const result = await runRendererInProcess([renderer, input, output]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const html = readFileSync(output, 'utf8');
  const edge = html.match(/<path [^>]*data-edge-from="source"[^>]*>/)[0];
  const points = edge.match(/data-composition-points="([^"]+)"/)[1].split(';')
    .map(point => point.split(',').map(Number));
  return { html, edge, points, positions };
}

test('short connections between facing cards keep a wide label beside a straight shaft', async t => {
  for (const horizontal of [true, false]) {
    const gap = horizontal ? 55 : 36;
    const label = 'Fetch current metadata';
    const { html, points, positions } = await renderFacingCards(t, { horizontal, gap, connection: { label } });
    assert.equal(points.length, 2, JSON.stringify(points));
    const along = horizontal ? 0 : 1;
    assert.equal(points[0][1 - along], points[1][1 - along]);
    assert.equal(points[1][along] - points[0][along], gap);
    const mask = html.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="[^"]+" class="c-mask(?: c-pill[^"]*)?"\/>\s*<text [^>]*>Fetch current metadata<\/text>/);
    assert.ok(mask, 'the relationship mask is rendered');
    const [x, y, width, height] = mask.slice(1).map(Number);
    const rect = { x, y, width, height };
    assert.ok(width > gap);
    for (const [x, y] of positions) assert.equal(rectsOverlap(rect, { x, y, width: 120, height: 60 }, 2), false);
    const [start, end] = points;
    const distance = segmentRectClearance({ start, end }, rect);
    assert.ok(distance > 0.75 && distance <= height * 3, JSON.stringify({ distance, rect, points }));
    assert.equal(maskCoversArrowhead(rect, arrowheadTriangle(end, start, 1.5)), false);
  }
});

test('a side label in a short gap stays closer to its own shaft than to a neighboring route', async t => {
  const label = 'Fetch current metadata';
  const { html, points } = await renderFacingCards(t, { gap: 32, connection: { label }, peer: true });
  assert.equal(points.length, 2);
  const mask = html.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" rx="[^"]+" class="c-mask(?: c-pill[^"]*)?"\/>\s*<text [^>]*>Fetch current metadata<\/text>/);
  assert.ok(mask, 'the relationship mask is rendered');
  const [x, y, width, height] = mask.slice(1).map(Number);
  const rect = { x, y, width, height };
  const [start, end] = points;
  const own = segmentRectClearance({ start, end }, rect);
  assert.ok(own > 0.75 && own <= 2 * height, JSON.stringify({ own, rect, points }));
  const peerPath = html.match(/<path [^>]*data-edge-from="producer"[^>]*data-composition-points="([^"]+)"/);
  assert.ok(peerPath, 'the competing shaft is rendered');
  const [peerStart, peerEnd] = peerPath[1].split(';').map(point => point.split(',').map(Number));
  assert.ok(own < segmentRectClearance({ start: peerStart, end: peerEnd }, rect));
});

test('wide architecture markers respect absolute and final approach bounds', async t => {
  for (const { gap, via } of [
    { gap: 40 },
    { gap: 140 },
    { gap: 100, via: [[220, 110], [220, 50], [270, 50], [270, 110]] },
  ]) {
    const { edge, html, points } = await renderFacingCards(t, {
      gap, connection: { width: 8, fromSide: 'right', toSide: 'left', ...(via && { via }) },
    });
    assert.deepEqual(points, [[200, 110], ...(via || []), [200 + gap, 110]]);
    assert.match(edge, /stroke-width="8"/);
    const approach = via ? edge.match(/\sd="[^"]* ([-\d.]+) 110 L ([-\d.]+) 110"/)
      .slice(1).map(Number).reduce((start, end) => end - start) : gap;
    const markerId = edge.match(/marker-end="url\(#([^)]*)\)"/)[1];
    const marker = html.match(new RegExp(`<marker id="${markerId}"[^>]*>`))[0];
    assert.match(marker, /markerUnits="userSpaceOnUse"/);
    const length = Number(marker.match(/markerWidth="([^"]+)"/)[1]);
    const width = Number(marker.match(/markerHeight="([^"]+)"/)[1]);
    assert.ok(length <= Math.min(24, approach * 0.4) && length >= 8, marker);
    assert.ok(Math.abs(width - length * 0.7) < 0.0001, marker);
  }
  const { edge } = await renderFacingCards(t, { gap: 70, connection: {} });
  assert.match(edge, /stroke-width="1.5"(?: marker-start="url\(#edge-port-default\)")? marker-end="url\(#arrowhead\)"/);
});

test('an inferred input with a deep consumer approaches from an adjacent slot', async t => {
  const components = [
    ['cli', 'external'], ['collect', 'backend'], ['remote', 'cloud'], ['snapshot', 'database'],
    ['analyze', 'backend'], ['guidance', 'external'], ['report', 'external'],
  ].map(([id, type]) => ({ id, type, label: id, size: [160, 66] }));
  const connections = [
    ['cli', 'collect', '运行采集', 'emphasis'], ['collect', 'remote', 'gh 请求'],
    ['collect', 'snapshot', '输出 JSON', 'emphasis'], ['snapshot', 'analyze', '提供数据', 'emphasis'],
    ['guidance', 'analyze', '解释口径'], ['analyze', 'report', '整理结论', 'emphasis'],
  ].map(([from, to, label, variant]) => ({ from, to, label, variant }));
  const layout = await inferredLayout(t, components, connections);
  const branch = layout.connections.find(route => route.from === 'guidance');
  assert.equal(branch.points.length, 2);
  assert.equal(branch.points[0][1], branch.points[1][1]);
  assert.ok(Math.abs(branch.points[0][0] - branch.points[1][0]) <= 80, JSON.stringify(branch));
});

test('an inferred relationship label keeps the marker on its short final approach visible', async t => {
  const components = [
    ['ui', 'frontend', 150], ['worker', 'backend', 160], ['store', 'database', 160],
    ['auth', 'security', 160], ['client', 'external', 150],
  ].map(([id, type, width]) => ({ id, type, label: id, size: [width, 65] }));
  const connections = [
    ['ui', 'worker', '词库请求', 'emphasis'], ['worker', 'store', '读取与写入', 'emphasis'],
    ['worker', 'auth', '身份检查'], ['client', 'auth', '密钥认证'], ['auth', 'store', '查询凭据'],
  ].map(([from, to, label, variant]) => ({ from, to, label, variant }));
  for (const quality of ['standard', 'showcase']) {
    const { connections: routes } = await inferredLayout(t, components, connections, undefined, quality);
    const route = routes.find(entry => entry.from === 'client');
    const [x, y] = route.points.at(-1);
    assert.ok(route.points.at(-2)[1] > y && route.points.at(-2)[0] === x);
    const marker = { x: x - 5.25, y: y - 1.5, width: 10.5, height: 15 };
    assert.equal(rectsOverlap(connectionLabelBoxAt(route, route.labelAt), marker), false, quality);
  }
});

function stageChain(length, longEdges = []) {
  const components = Array.from({ length }, (_, index) => ({
    id: `card${index}`, type: 'frontend', label: `Stage ${index + 1}`, size: [180, 70],
  }));
  const connections = components.slice(1).map(({ id }, index) => ({
    from: components[index].id, to: id,
    label: longEdges.includes(index + 1) ? 'writeObject（本地路径字符串）' : '下一步',
  }));
  return { components, connections };
}

test('a tall inferred chain folds once while keeping the sequence of links', async t => {
  const { components, connections } = stageChain(7);
  const layout = await inferredLayout(t, components, connections);
  assert.ok(layout.viewBox[1] <= 650, JSON.stringify(layout.viewBox));
  assert.equal(new Set(layout.components.map(({ x }) => x)).size, 2);
  assert.deepEqual(layout.connections.map(({ from, to }) => [from, to]), connections.map(({ from, to }) => [from, to]));
});

test('a wide middle label can stay on a vertical link while a neighboring link turns the chain', async t => {
  const { components, connections } = stageChain(7, [4]);
  const layout = await inferredLayout(t, components, connections);
  assert.ok(layout.viewBox[1] <= 650, JSON.stringify(layout.viewBox));
  assert.equal(new Set(layout.components.map(({ x }) => x)).size, 2);
  assert.deepEqual(layout.components.map(card => card.label), components.map(card => card.label));
  assert.deepEqual(layout.connections.map(({ from, to, label }) => ({ from, to, label })), connections);
  assert.deepEqual(layout.labels.map(label => label.text), connections.map(link => link.label));
  for (const { points } of layout.connections) {
    assert.equal(points.length, 2);
    assert.ok(points[0][0] === points[1][0] || points[0][1] === points[1][1]);
  }
  const turns = layout.connections.filter(({ points: [a, b] }) => a[1] === b[1]);
  assert.deepEqual(turns.map(link => link.label), ['下一步']);
  const routes = layout.connections.map(relation => ({ relation, d: connectorPath(relation.points) }));
  assert.equal(measuredCrossingPairs(routes).length, 0);
  assert.ok(layout.routedPlacementCandidates <= 3);
});

test('a wide label keeps its midpoint turn when the fold fits the area budget', async t => {
  const { components, connections } = stageChain(8, [4]);
  const layout = await inferredLayout(t, components, connections);
  const [a, b] = layout.connections[3].points;
  assert.equal(a[1], b[1]);
  assert.equal(layout.routedPlacementCandidates, 1);
});

test('six stages and chains with no affordable turn keep a single column', async t => {
  for (const { components, connections } of [stageChain(6, [4]), stageChain(7, [3, 4, 5])]) {
    const layout = await inferredLayout(t, components, connections);
    assert.equal(new Set(layout.components.map(({ x }) => x)).size, 1);
    assert.deepEqual(layout.labels.map(label => label.text), connections.map(link => link.label));
  }
});

test('two close arrivals get room between their arrowheads on the same face', async t => {
  const fixture = JSON.parse(readFileSync(new URL(
    'fixtures/architecture-viewport/readable-scroll-worldscope.architecture.json', import.meta.url), 'utf8'));
  const components = fixture.components.map(({ pos, ...card }) => card);
  const connections = fixture.connections.map(({ fromSide, toSide, labelAt, via, route, ...link }) => link);
  const layout = await inferredLayout(t, components, connections, fixture.boundaries);
  const [api, agent] = ['api', 'agent'].map(id => layout.connections.find(({ from, to }) => from === id && to === 'context'));
  const [first, second] = [api, agent].map(route => route.points.at(-1));
  assert.equal(first[1], second[1]);
  assert.ok(Math.abs(first[0] - second[0]) >= 22 - 0.001, JSON.stringify({ first, second }));
});

test('staggered request and return routes choose separate shafts when their facing gap is narrow', async t => {
  const components = [
    ['author', 'external', 149], ['agent', 'frontend', 164], ['existing', 'external', 178], ['cli', 'backend', 197],
    ['renderer', 'backend', 172], ['viewer', 'frontend', 172], ['output', 'external', 135],
  ].map(([id, type, width]) => ({ id, type, label: id, size: [width, 60] }));
  const connections = [
    ['author', 'agent', 'Prompt', 'emphasis'], ['agent', 'cli', 'Typed JSON', 'emphasis'],
    ['existing', 'cli', 'Direct CLI call'], ['cli', 'renderer', 'Spec by type'],
    ['renderer', 'cli', 'Staged HTML'], ['cli', 'viewer', 'Publish if checked', 'emphasis'],
    ['viewer', 'output', 'Export in browser'],
  ].map(([from, to, label, variant]) => ({ from, to, label, variant }));
  const layout = await inferredLayout(t, components, connections);
  const pair = layout.connections.filter(({ from, to }) => [from, to].every(id => ['cli', 'renderer'].includes(id)));
  assert.equal(pair.length, 2);
  const measured = parallelRunMeasures(pair.map(relation => ({ relation, points: relation.points })));
  assert.ok(measured.length < 40, JSON.stringify(pair));
});

test('a shorter route cannot cause the final label solver to put another label on an arrow', async () => {
  await measuredLayout('clearance');
});

test('the delivered Queues messages label reads closer to its own route', async () => {
  const routes = await measuredLayout('ownership');
  const owner = routes.get('r17');
  const rect = connectionLabelBoxAt(owner, owner.labelAt);
  const gap = ({ points }) => Math.min(...points.slice(1).map((end, index) =>
    segmentRectClearance({ start: points[index], end }, rect)));
  assert.ok(gap(owner) < gap(routes.get('r10')));
});

test('simplifying one route cannot turn a crossing with another route into two', async () => {
  const routes = await measuredLayout('double-crossing');
  const { points: a } = routes.get('r3');
  const { points: b } = routes.get('r6');
  const crossings = a.slice(1).flatMap((end, index) => b.slice(1).filter((otherEnd, otherIndex) =>
    properSegmentIntersection(a[index], end, b[otherIndex], otherEnd)));
  assert.ok(crossings.length <= 1, JSON.stringify({ a, b }));
});

test('unconnected cards outside the routing corridor do not seed a scene-wide channel search', () => {
  const { components, connections } = load('budget');
  const boxes = new Map(components.map(({ id, pos: [x, y], size: [width, height] }) =>
    [id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 }]));
  const compact = createArchitectureRouter(boxes, connections, { automaticPlacement: true }).routingMetrics();
  for (let index = 0; index < 2000; index += 1) {
    const id = `extra${index}`;
    const x = 60 + (index * 93 % 1900) + index / 1024;
    const y = 1100 + Math.floor(index / 12) * 70 + (index % 12) * 17.3;
    boxes.set(id, { id, x, y, width: 70, height: 24, cx: x + 35, cy: y + 12 });
  }
  const large = createArchitectureRouter(boxes, connections, { automaticPlacement: true }).routingMetrics();
  assert.ok(large.residualCandidateCount > 0);
  assert.ok(large.residualCandidateCount <= compact.residualCandidateCount * 2,
    `2,000 remote boxes should not dominate candidate count (${compact.residualCandidateCount} vs ${large.residualCandidateCount})`);
});

async function validate(input, quality, ...args) {
  const result = await runCliInProcess(['validate', 'architecture', input, '--quality', quality, ...args]);
  return { status: result.status, receipt: JSON.parse(result.stdout) };
}

test('automatic placement leaves room for the frame inside an authored canvas', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('bounded-frame')), 'standard', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  assert.deepEqual(receipt.viewBox, [330, 250]);
  const [frame] = receipt.boundaries;
  assert.ok(frame.y + frame.height <= 250);
});

test('unplaced labelled endpoints produce the typed component diagnostic', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('missing-placement')), 'standard', '--json');
  assert.equal(status, 1);
  assert.ok(receipt.diagnostics.some(d => d.code === 'architecture/non-finite-component-geometry'));
  assert.ok(receipt.diagnostics.every(d => d.code !== 'internal/unclassified'));
});

test('automatic Queue Gateway places the service frame above the worker and preserves its pinned sides', async t => {
  const spec = JSON.parse(readFileSync(new URL('fixtures/architecture-first-draft/queue-luna.architecture.json', import.meta.url)));
  spec.layout = { mode: 'auto' };
  for (const component of spec.components) delete component.pos;
  const directory = mkdtempSync(join(tmpdir(), 'archify-queue-route-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, 'queue.json');
  const positions = automaticComponentPositions(spec);
  const pinned = { ...spec, components: spec.components.map(box => ({ ...box, pos: positions.get(box.id) })) };
  writeFileSync(input, JSON.stringify(pinned));
  const downgraded = await validate(input, 'standard', '--layout-json');
  writeFileSync(input, JSON.stringify({ ...pinned, meta: { ...pinned.meta, quality_profile: 'standard' } }));
  const standard = await validate(input, 'standard', '--layout-json');
  assert.equal(downgraded.status, standard.status);
  assert.deepEqual(downgraded.receipt.labels, standard.receipt.labels);

  // Standard leaves the default token label overlapping auth. Use the open
  // horizontal segment for the pinned layout, keeping the automatic input intact.
  pinned.connections = spec.connections.map(edge => edge.id === 'token' ? { ...edge, labelSegment: 3 } : edge);
  writeFileSync(input, JSON.stringify(pinned));
  const recovered = await validate(input, 'standard', '--layout-json');
  assert.equal(recovered.status, 0, JSON.stringify(recovered.receipt.diagnostics));
  assert.deepEqual(recovered.receipt.components.map(box => box.pos),
    pinned.components.map(box => box.pos.map(Math.round)));
  writeFileSync(input, JSON.stringify(spec));
  const { status, receipt } = await validate(input, 'showcase', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  const routes = new Map(spec.connections.map(({ id }, index) => [id, receipt.connections[index].points]));
  const token = routes.get('token');
  const [start, departure] = token;
  const [approach, end] = token.slice(-2);
  assert.ok(start[0] === departure[0] && departure[1] > start[1], 'leaves the pinned bottom side');
  assert.ok(end[0] === approach[0] && approach[1] < end[1], 'enters the pinned top side');
  const [first, last] = [routes.get('retry')[0], routes.get('retry').at(-1)];
  const worker = receipt.components.find(c => c.id === 'worker');
  const auth = receipt.components.find(c => c.id === 'auth');
  assert.ok(auth.y + auth.height < worker.y, 'the token route can take a direct approach from above');
  assert.equal(first[1], worker.y + worker.height);
  assert.equal(last[1], first[1]);
  assert.ok(Math.abs(last[0] - first[0]) >= 24, 'same-side loop ports have room for the two arrows');
});

test('automatic placement can exchange equal terminal slots to clear crossed branches', async () => {
  const routes = await measuredLayout('crossed-sinks');
  const save = routes.get('save').points;
  const write = routes.get('write').points;
  assert.ok(save.slice(1).every((end, index) => write.slice(1).every((otherEnd, otherIndex) =>
    !properSegmentIntersection(save[index], end, write[otherIndex], otherEnd))));
});

function assertRoutesDoNotCross(routes, first, second) {
  const { points: a } = routes.get(first);
  const { points: b } = routes.get(second);
  assert.ok(a.slice(1).every((end, index) => b.slice(1).every((otherEnd, otherIndex) =>
    !properSegmentIntersection(a[index], end, b[otherIndex], otherEnd))), JSON.stringify({ a, b }));
}

test('simplification keeps shared-endpoint routes clear of an arrow with a pinned label', async () => {
  assertRoutesDoNotCross(await measuredLayout('small-excluded-369'), 'r7', 'r8');
});

test('an automatic arrow can follow its pinned label and open a crossing-free corridor', async () => {
  const routes = await measuredLayout('small-regressed-603');
  assertRoutesDoNotCross(routes, 'r0', 'r1');
  assertRoutesDoNotCross(routes, 'r0', 'r10');
  assertRoutesDoNotCross(routes, 'r1', 'r10');
  const { points, labelAt, ...labelled } = routes.get('r10');
  assert.deepEqual(labelAt, [148, 50]);
  const rect = connectionLabelBoxAt(labelled, labelAt);
  assert.ok(points.slice(1).some((end, index) => segmentRectClearance({ start: points[index], end }, rect) <= 20));
});

test('a wide automatic shaft leaves clearance beside a foreign pinned label', async t => {
  const components = ['Source', 'Sink', 'Worker', 'Store'].map((label, index) => ({
    id: `card${index}`, type: 'backend', label, size: [120, 60],
  }));
  const pinned = { from: 'card0', to: 'card1', label: 'Read', labelAt: [620, 68] };
  const peer = { from: 'card2', to: 'card3', fromSide: 'right', toSide: 'left', width: 6 };
  const before = await inferredLayout(t, components, [{ ...pinned, labelAt: undefined }, peer]);
  const { components: boxes, connections: [owner, route] } = await inferredLayout(t, components, [pinned, peer]);
  assert.deepEqual(boxes, before.components, 'the local route shift preserves card positions');
  assert.deepEqual(owner.labelAt, pinned.labelAt);
  assert.equal(route.points.length, 2);
  const clearance = 4 + peer.width / 2;
  const path = prepareCrossingPath(connectorPathSegments(route.points));
  assert.ok(drawnPathRectClearance(path, connectionLabelBoxAt(pinned, owner.labelAt), clearance) >= clearance);
});

function twoPinnedLabels(pinY = 68) {
  const components = Array.from({ length: 8 }, (_, index) => ({
    id: `card${index}`, type: 'backend', label: `Service ${index}`, size: [120, 60],
  }));
  const connections = Array.from({ length: 4 }, (_, index) => ({
    from: `card${2 * index}`, to: `card${2 * index + 1}`, fromSide: 'right', toSide: 'left', width: 6,
  }));
  // The lower pair's labels sit beside two different shafts on the upper row.
  Object.assign(connections[2], { label: 'Read', labelAt: [214, pinY] });
  Object.assign(connections[3], { label: 'Write', labelAt: [618, pinY] });
  return { components, connections };
}

function assertPinnedLabelClearance(connections, before, after) {
  const pathFor = ({ points }) => prepareCrossingPath(connectorPathSegments(points));
  for (const owner of [2, 3]) {
    const pin = connections[owner];
    assert.deepEqual(after.connections[owner].labelAt, pin.labelAt);
    const plate = connectionLabelBoxAt(pin, pin.labelAt);
    assert.ok(drawnPathRectClearance(pathFor(before.connections[owner - 2]), plate) < 4 + pin.width / 2);
    for (const [index, route] of after.connections.entries()) {
      if (index === owner) continue;
      const clearance = 4 + connections[index].width / 2;
      assert.ok(drawnPathRectClearance(pathFor(route), plate) >= clearance,
        `route ${index} clears the ${pin.label} label`);
    }
  }
}

test('independently blocked routes clear both pinned labels with an authored route present', async t => {
  const { components, connections } = twoPinnedLabels();
  connections[2].via = [];
  const before = await inferredLayout(t, components, connections.map(conn => ({ ...conn, labelAt: undefined })));
  const after = await inferredLayout(t, components, connections);
  assertPinnedLabelClearance(connections, before, after);
});

test('the placement receipt counts card translations that clear two pinned labels', async t => {
  // At this height, clearing either label with a local shift would enter the card corners.
  const { components, connections } = twoPinnedLabels(81);
  const before = await inferredLayout(t, components, connections.map(conn => ({ ...conn, labelAt: undefined })));
  const after = await inferredLayout(t, components, connections);
  assertPinnedLabelClearance(connections, before, after);
  assert.ok(after.components.some(({ x, y }, index) => x !== before.components[index].x || y !== before.components[index].y));
  assert.ok(after.routedPlacementCandidates > 0);
});

test('clearing a pinned label keeps a previously farther route from competing for another pin', async t => {
  const { components, connections } = twoPinnedLabels(81);
  Object.assign(connections[0], { label: 'A', labelAt: [387, 213] });
  delete connections[2].label;
  delete connections[2].labelAt;
  const { connections: routes } = await inferredLayout(t, components, connections, undefined, 'standard');
  const pin = connections[0];
  assert.deepEqual(routes[0].labelAt, pin.labelAt);
  const plate = connectionLabelBoxAt(pin, pin.labelAt);
  const centerlineGap = ({ points }) => Math.min(...points.slice(1).map((end, index) =>
    segmentRectClearance({ start: points[index], end }, plate)));
  const drawnGap = ({ points }) => drawnPathRectClearance(prepareCrossingPath(connectorPathSegments(points)), plate);
  assert.ok(centerlineGap(routes[3]) > centerlineGap(routes[0]), 'A stays closer to its own centerline');
  assert.ok(drawnGap(routes[3]) > drawnGap(routes[0]), 'A stays closer to its own drawn route');
});

test('a local repair cannot create an ownership tie for another pinned label', async t => {
  const { components, connections } = twoPinnedLabels(148);
  connections[3].labelAt = [214, 68];
  const { connections: routes } = await inferredLayout(t, components, connections, undefined, 'standard');
  const pin = connections[2];
  assert.deepEqual(routes[2].labelAt, pin.labelAt);
  assert.deepEqual(routes[3].labelAt, connections[3].labelAt);
  const plate = connectionLabelBoxAt(pin, pin.labelAt);
  const centerlineGap = ({ points }) => Math.min(...points.slice(1).map((end, index) =>
    segmentRectClearance({ start: points[index], end }, plate)));
  const drawnGap = ({ points }) => drawnPathRectClearance(prepareCrossingPath(connectorPathSegments(points)), plate);
  for (const gap of [centerlineGap, drawnGap]) {
    const foreign = gap(routes[0]);
    const own = gap(routes[2]);
    assert.ok(foreign > own + 0.0001, `Read label is ${own}px from its own route and ${foreign}px from route 0`);
  }
});

test('the bounded channel search considers gaps at the ends of the feasible interval', async () => {
  const routes = await measuredLayout('corridor-end-cuts');
  assertRoutesDoNotCross(routes, 'r0', 'r1');
  assertRoutesDoNotCross(routes, 'r0', 'r3');
});

test('a fully inferred frame fits a viable authored canvas', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('frame-full-auto')), 'standard', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  assert.deepEqual(receipt.viewBox, [330, 250]);
  const [frame] = receipt.boundaries;
  assert.ok(frame.y + frame.height <= 250);
});

test('same-side self-loop recovery can move both inferred ports', async () => {
  const { points } = (await measuredLayout('loop-60')).get('retry');
  const [start, end] = [points[0], points.at(-1)];
  assert.equal(start[0], 320);
  assert.equal(end[0], 320);
  assert.ok(Math.abs(start[1] - end[1]) >= 24);
});

test('a frame with an unplaced member reports only the typed placement error', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('missing-frame')), 'showcase', '--json');
  assert.equal(status, 1);
  assert.deepEqual(receipt.diagnostics.map(d => d.code), ['architecture/non-finite-component-geometry']);
  assert.match(receipt.diagnostics[0].message, /Component "a" must include pos/);
});

test('automatic placement keeps non-members out of overlapping frames', async () => {
  const name = 'overlapping-frames';
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl(name)), 'showcase', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  assert.deepEqual(receipt.boundaries.map(frame => frame.wraps), load(name).boundaries.map(frame => frame.wraps));
  const support = receipt.boundaries.find(frame => frame.label === 'Support');
  const other = receipt.components.find(box => box.id === 'b');
  assert.ok(other.x >= support.x + support.width || other.x + other.width <= support.x
    || other.y >= support.y + support.height || other.y + other.height <= support.y);
});

for (const [name, description] of [
  ['layers-with-dashed-branch', 'a dashed branch competing with a frame entrance'],
  ['shared-frame-attachment', 'shared dependencies leaving the same framed layer'],
  ['skip-layer-branch', 'a branch crossing a route that skips a layer'],
]) {
  test(`automatic placement clears ${description}`, async () => {
    const routes = await measuredLayout(name);
    const ids = [...routes.keys()];
    for (const [index, first] of ids.entries()) {
      for (const second of ids.slice(index + 1)) assertRoutesDoNotCross(routes, first, second);
    }
  });
}

test('a rounded corner crossing counts at its exact sample point', () => {
  const corner = { relation: { id: 'corner' }, d: roundedPath([[0, 100], [100, 100], [100, 200]], 8) };
  const crosses = d => measuredCrossingPairs([corner, { relation: { id: 'other' }, d }]).length;
  for (const x of [97.99, 98, 98.01]) assert.equal(crosses(`M ${x} 0 L ${x} 300`), 1);
  assert.equal(crosses('M 98 0 L 98 102 L 98 300'), 1, 'both paths can have an interior vertex there');
  assert.equal(crosses('M 98 0 L 98 102'), 0, 'touching a true endpoint is not a crossing');
  assert.equal(crosses('M 95 105 L 98 102 L 97 106'), 0, 'a route that turns back at the contact only touches');
});

test('a rendered corner crosses at the same point in the router and validation', async () => {
  for (const name of ['rounded-sample-crossing', 'rounded-sample-crossing-offset']) {
    const spec = load(name);
    const boxes = new Map(spec.components.map(({ id, pos: [x, y], size: [width, height] }) =>
      [id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 }]));
    assert.equal(createArchitectureRouter(boxes, spec.connections).crossingPairs().length, 1);
    const { status, receipt } = await validate(fileURLToPath(fixtureUrl(name)), 'showcase', '--json');
    assert.equal(status, 1);
    assert.ok(receipt.diagnostics.some(diagnostic => diagnostic.code === 'composition/proper-crossing'), JSON.stringify(receipt));
  }
});

for (const name of ['fixed-canvas-overflow', 'fixed-canvas-false-membership', 'fixed-canvas-pinned-outsider']) {
  test(`fixed-canvas recovery leaves valid frame membership and bounds in ${name}`, async () => {
    const spec = load(name);
    const { status, receipt } = await validate(fileURLToPath(fixtureUrl(name)), 'showcase', '--layout-json');
    assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
    assert.deepEqual(receipt.viewBox, spec.meta.viewBox);
    for (const pin of spec.components.filter(card => card.pos)) {
      const placed = receipt.components.find(card => card.id === pin.id);
      assert.deepEqual([placed.x, placed.y], pin.pos);
    }
  });
}

test('nested titles leave an authored approach and its arrowhead visible', () => {
  const diagram = {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Copies', output: 'copies.html', quality_profile: 'showcase' },
    components: [
      { id: 'start', type: 'backend', label: 'Origin', pos: [120, 64] },
      { id: 'end', type: 'database', label: 'Copy', pos: [320, 340], size: [126, 62] },
    ],
    connections: [{ from: 'start', to: 'end', route: 'orthogonal-v', label: 'Write', labelAt: [280, 202] }],
    boundaries: [
      { kind: 'region', label: 'Secondary region', wraps: ['end'] },
      { kind: 'security-group', label: 'Private network', wraps: ['end'], pad: 14 },
    ],
  };
  const plan = compileArchitecture(diagram);
  plan.validateArchitecture();
  const { boxes, titles, routes, labels } = plan.composition;
  const [{ points, relation }] = routes;
  assert.deepEqual(points.at(-1), [383, 340]);
  const { x, y } = connectionLabelBoxAt(relation, diagram.connections[0].labelAt);
  assert.deepEqual([labels[0].x, labels[0].y], [x, y]);
  const marker = arrowheadTriangle(points.at(-1), points.at(-2), routeStrokeWidth(relation));
  for (const { title } of titles.boundaries) {
    assert.ok(!maskCoversArrowhead(title, marker));
    assert.ok(!rectsOverlap(title, boxes.get('end'), 2));
  }
  assert.ok(!rectsOverlap(...titles.boundaries.map(frame => frame.title), 2));
});

test('a narrow frame keeps its full caption visible beside a through route', () => {
  const ids = ['collect', 'preview', 'publish', 'notify'];
  const label = 'Document preview and indexing';
  const plan = compileArchitecture({
    meta: { title: 'Publishing', quality_profile: 'showcase' },
    layout: { mode: 'auto' },
    components: ids.map(id => ({ id, type: 'backend', label: id, size: [200, 60] })),
    connections: ids.slice(1).map((to, i) => ({ from: ids[i], to })),
    boundaries: [{ label, kind: 'region', wraps: ['preview'] }],
  }, { discoverFixes: false });
  plan.validateArchitecture();
  const { routes, titles } = plan.composition;
  const { title } = titles.boundaries[0];
  for (const route of routes) {
    const path = prepareCrossingPath(connectorPathSegments(route.points));
    assert.ok(drawnPathRectClearance(path, title) > 2, 'caption mask covers a connector');
  }
  const caption = plan.renderSvg().match(/<text data-boundary-label[^>]*>(.*?)<\/text>/s)[1];
  assert.equal(caption.replace(/<[^>]+>/g, ''), label);
  assert.ok(title.fontSize >= 9);
});

test('inferred boundary titles clear the incoming arrowhead as well as its shaft', () => {
  const spec = JSON.parse(readFileSync(new URL('../archify/examples/deployment-auto.architecture.json', import.meta.url)));
  const { composition } = compileArchitecture(spec);
  const { title } = composition.titles.boundaries.find(frame => frame.wraps.includes('db') && frame.wraps.length === 1);
  const { points, relation } = composition.routes.find(route => route.relation.to === 'db');
  const { bounds } = arrowheadTriangle(points.at(-1), points.at(-2), routeStrokeWidth(relation));
  assert.ok(!rectsOverlap(title, bounds, 4), JSON.stringify({ title, bounds }));
});

for (const name of ['label-masks-neighbor-arrowhead', 'label-relocation-masks-return-arrowhead', 'pin-skips-arrowhead-clearance', 'repeated-endpoint-arrowhead']) {
  test(`automatic labels keep every arrowhead visible in ${name}`, async () => {
    const { status, receipt } = await validate(fileURLToPath(fixtureUrl(name)), 'standard', '--layout-json');
    assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
    const routes = receipt.connections;
    const relations = load(name).connections;
    for (const [index, route] of routes.entries()) {
      if (!route.label) continue;
      const rect = connectionLabelBoxAt(relations[index], route.labelAt);
      for (const [markerIndex, { points }] of routes.entries()) {
        const marker = relations[markerIndex];
        const stroke = marker.width || (marker.variant === 'emphasis' ? 1.8 : 1.5);
        const tip = points.at(-1);
        const before = points.findLast(([x, y]) => x !== tip[0] || y !== tip[1]);
        const triangle = arrowheadTriangle(tip, before, stroke);
        assert.ok(triangle, `${marker.label || marker.to} has a measurable arrowhead`);
        assert.equal(maskCoversArrowhead(rect, triangle), false,
          `${route.label} masks ${marker.label || marker.to}`);
      }
    }
  });
}

test('large automatic terminal branches stay readable within the placement routing budget', async t => {
  const name = 'runtime-24-terminal-branches';
  const sorted = load(name);
  const targets = new Set(sorted.connections.map(({ to }) => to));
  const cardOrder = new Map(sorted.components.map(({ id }, index) => [id, index]));
  const sourceRank = new Map(sorted.connections.filter(({ from }) => !targets.has(from))
    .map(({ from, to }) => [from, cardOrder.get(to)]));
  sorted.components.sort((a, b) => (sourceRank.get(a.id) ?? sorted.components.length)
    - (sourceRank.get(b.id) ?? sorted.components.length));
  const dir = mkdtempSync(join(tmpdir(), 'archify-terminal-branches-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sortedInput = join(dir, 'sorted.json');
  writeFileSync(sortedInput, JSON.stringify(sorted));

  for (const [order, input] of [['scrambled', fileURLToPath(fixtureUrl(name))], ['target-sorted', sortedInput]]) {
    const { status, receipt } = await validate(input, 'standard', '--json', '--with-layout');
    assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
    const { connections, routedPlacementCandidates } = receipt.layout;
    const routes = connections.map(relation => ({ relation, d: connectorPath(relation.points) }));
    assert.equal(measuredCrossingPairs(routes).length, 0, order);
    assert.equal(receipt.composition.metrics.desktopReadabilityIssues, 0, order);
    assert.ok(routedPlacementCandidates > 0 && routedPlacementCandidates <= 4,
      `Routed ${routedPlacementCandidates} candidates for ${order} input`);
  }
});

test('already crossing-free terminal branches retain their compact routes', async t => {
  const { components, connections } = load('runtime-24-terminal-branches');
  const documentOrder = [...components.slice(0, 8), ...components.slice(8, 16).reverse(), ...components.slice(16)];
  const unlabelled = connections.map(({ label, ...edge }) => edge.from === 'n23' ? { ...edge, to: 'n6' } : edge);
  const layout = await inferredLayout(t, documentOrder, unlabelled, undefined, 'standard');
  const routes = layout.connections.map(relation => ({ relation, points: relation.points, d: connectorPath(relation.points) }));
  const boxes = new Map(layout.components.map(box => [box.id, {
    cx: box.x + box.width / 2, cy: box.y + box.height / 2,
  }]));
  const { length } = routeSpanMeasures(routes, boxes, layout.viewBox);
  assert.equal(measuredCrossingPairs(routes).length, 0);
  // Document-order baseline before sorting was introduced.
  assert.ok(length <= 15058 && layout.viewBox[1] <= 2126, `${length}px of routes on a ${layout.viewBox[1]}px high canvas`);
});

test('router and delivered artifact count crossings with a shared endpoint and a pinned label', async t => {
  const name = 'shared-pinned-crossing';
  const { components, connections } = load(name);
  const boxes = new Map(components.map(({ id, pos: [x, y], size: [width, height] }) =>
    [id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 }]));
  const pairs = createArchitectureRouter(boxes, connections).crossingPairs();
  assert.ok(pairs.some(pair => pair.some(conn => conn.id === 'r1') && pair.some(conn => conn.id === 'r10')));

  const dir = mkdtempSync(join(tmpdir(), 'archify-pinned-crossing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'chart.html');
  const result = spawnSync(process.execPath, [cli, 'finalize', 'architecture', fileURLToPath(fixtureUrl(name)), output, '--json'],
    { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { signals, affectedRoutes } = JSON.parse(result.stdout).visualReviewRecommendation;
  assert.equal(signals.resolvedCrossovers, 3);
  assert.ok(affectedRoutes.crossings.some(({ left, right }) => left.id === 'r1' && right.id === 'r10'));
  assert.deepEqual((await measuredLayout(name)).get('r10').labelAt, [148, 50]);
});

test('a tight fixed canvas allows an inferred card to use the frame padding as its lower bound', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('tight-fixed-frame')), 'standard', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  assert.deepEqual(receipt.viewBox, [320, 240]);
  const [frame] = receipt.boundaries;
  assert.ok(frame.x >= 0 && frame.x + frame.width <= receipt.viewBox[0]);
  assert.ok(frame.y >= 0 && frame.y + frame.height <= receipt.viewBox[1]);
});

test('an inferred frame can compact its members to clear two falsely enclosed cards', async () => {
  const name = 'two-frame-outsiders';
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl(name)), 'showcase', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  assert.deepEqual(receipt.boundaries.map(frame => frame.wraps), load(name).boundaries.map(frame => frame.wraps));
  const frame = receipt.boundaries.find(frame => frame.label === 'Support');
  for (const { x, y, width, height } of receipt.components.filter(box => ['b', 'e'].includes(box.id))) {
    assert.ok(x >= frame.x + frame.width || x + width <= frame.x || y >= frame.y + frame.height || y + height <= frame.y);
  }
});

test('enclosure recovery follows the effective CLI quality profile when it overrides meta.quality_profile', async t => {
  const source = load('two-frame-outsiders');
  const dir = mkdtempSync(join(tmpdir(), 'archify-effective-profile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const standardDraft = join(dir, 'standard.json');
  writeFileSync(standardDraft, JSON.stringify({ ...source, meta: { ...source.meta, quality_profile: 'standard' } }));
  const showcaseDraft = join(dir, 'showcase.json');
  writeFileSync(showcaseDraft, JSON.stringify({ ...source, meta: { ...source.meta, quality_profile: 'showcase' } }));

  const upgraded = await validate(standardDraft, 'showcase', '--layout-json');
  assert.equal(upgraded.status, 0, JSON.stringify(upgraded.receipt.diagnostics));
  assert.deepEqual(upgraded.receipt.boundaries.map(frame => frame.wraps), source.boundaries.map(frame => frame.wraps));
  const support = upgraded.receipt.boundaries.find(frame => frame.label === 'Support');
  for (const { x, y, width, height } of upgraded.receipt.components.filter(box => ['b', 'e'].includes(box.id))) {
    assert.ok(x >= support.x + support.width || x + width <= support.x
      || y >= support.y + support.height || y + height <= support.y);
  }

  const downgraded = await validate(showcaseDraft, 'standard', '--layout-json');
  const baselineStandard = await validate(standardDraft, 'standard', '--layout-json');
  assert.equal(downgraded.status, baselineStandard.status);
  assert.deepEqual(downgraded.receipt.components, baselineStandard.receipt.components);
});

test('automatic enclosure recovery can keep a partial improvement and fix another scope next', async t => {
  const source = load('two-frame-outsiders');
  const diagram = { ...source, components: [], connections: [], boundaries: [] };
  for (const zone of ['First', 'Second']) {
    const id = name => `${zone.toLowerCase()}-${name}`;
    diagram.components.push(...source.components.map(box => ({ ...box, id: id(box.id) })));
    diagram.connections.push(...source.connections.map(conn => ({ ...conn, from: id(conn.from), to: id(conn.to) })));
    diagram.boundaries.push(...source.boundaries.map(frame =>
      ({ ...frame, label: `${zone} ${frame.label}`, wraps: frame.wraps.map(id) })));
    diagram.boundaries.push({ kind: 'region', label: `${zone} zone`, wraps: source.components.map(box => id(box.id)) });
  }
  const dir = mkdtempSync(join(tmpdir(), 'archify-two-scopes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'architecture.json');
  writeFileSync(input, JSON.stringify(diagram));
  const { status, receipt } = await validate(input, 'showcase', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  assert.deepEqual(receipt.boundaries.map(frame => frame.wraps), diagram.boundaries.map(frame => frame.wraps));
});


test('opposing direct lanes use both cards’ available corner clearance', async () => {
  const routes = await measuredLayout('reciprocal-lane-gap');
  const [a, b] = [...routes.values()].map(({ points }) => points);
  assert.equal(a.length, 2);
  assert.equal(b.length, 2);
  assert.deepEqual(a.map(([, y]) => y), [64, 64]);
  assert.deepEqual(b.map(([, y]) => y), [92, 92]);
});

test('an automatic label beside a return keeps a visible ownership margin', () => {
  const routes = [
    { relationIndex: 0, points: [[20, 146], [220, 146]] },
    { relationIndex: 1, points: [[220, 120], [20, 120]] },
  ];
  const between = { relation: {}, relationIndex: 0, label: 'First response',
    x: 80, y: 126, width: 80, height: 14, lx: 120, ly: 136 };
  const [label] = placeAutomaticLabels({
    routes, labels: [between], components: [], titles: [], viewBox: [240, 220],
    repairOwnership: true, ownershipMargin: 4,
  });
  const distance = ({ points: [start, end] }) => segmentRectClearance({ start, end }, label);
  assert.ok(distance(routes[1]) >= distance(routes[0]) + 4);
  assert.notDeepEqual(label, between);
});

test('a pinned card leaves a full band available for automatic marker clearance', async () => {
  const [dispatch] = [...(await measuredLayout('C-pinned-card-arrowhead-mask')).values()];
  const relation = load('C-pinned-card-arrowhead-mask').connections[0];
  assert.deepEqual(dispatch.points, [[777, 386.375], [869, 386.375]]);
  const rect = connectionLabelBoxAt(relation, dispatch.labelAt);
  const marker = arrowheadTriangle(dispatch.points[1], dispatch.points[0], relation.width);
  assert.equal(maskCoversArrowhead(rect, marker), false);
  assert.ok(rect.y + rect.height < dispatch.points[0][1]);
});

test('the final automatic label belongs to the drawn authorization route', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('C-showcase-label-wrong-owner')), 'showcase', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  const owner = receipt.connections.find(relation => relation.label === 'Check authorization');
  const spec = load('C-showcase-label-wrong-owner').connections.find(relation => relation.label === owner.label);
  const rect = connectionLabelBoxAt(spec, owner.labelAt);
  const distance = ({ points }) => Math.min(...points.slice(1).map((end, index) =>
    segmentRectClearance({ start: points[index], end }, rect)));
  for (const other of receipt.connections.filter(relation => relation !== owner)) {
    assert.ok(distance(other) >= distance(owner) + 4, JSON.stringify({ owner, other, rect }));
  }
});


test('shared long input routes can be shortened by moving their inferred cards as one ordered group', () => {
  const uid = (id, x, y) => ({ id, x, y, width: 100, height: 60, cx: x + 50, cy: y + 30 });
  const cards = [uid('first', 48, 48), uid('second', 48, 212), uid('target', 502, 452), uid('other', 900, 650)];
  const boxes = new Map(cards.map(box => [box.id, box]));
  const routes = [
    { relation: { from: 'first', to: 'target' }, points: [[148, 78], [480, 78], [480, 470], [502, 470]] },
    { relation: { from: 'second', to: 'target' }, points: [[148, 242], [458, 242], [458, 490], [502, 490]] },
  ];
  const viewBox = [1040, 750];
  const { spans } = routeSpanMeasures(routes, boxes, viewBox);
  const [{ moved, gain }] = sharedNeighborCandidates({ boxes, routes, viewBox, titles: { boundaries: [] } }, spans);
  const first = moved.get('first');
  const second = moved.get('second');
  assert.notDeepEqual(first, cards[0]);
  assert.notDeepEqual(second, cards[1]);
  assert.deepEqual(moved.get('target'), cards[2]);
  assert.deepEqual(moved.get('other'), cards[3]);
  assert.ok(first.x < second.x || first.x === second.x && first.y < second.y);
  assert.ok(gain > 300);

  const invalidFrame = { x: 24, y: 24, width: 148, height: 272, wraps: ['first', 'second', 'missing'] };
  assert.deepEqual(sharedNeighborCandidates({ boxes, routes, viewBox, titles: { boundaries: [invalidFrame] } }, spans), []);
});

test('grouping distant links keeps a straight main-chain connection direct', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('review8-group-detour')), 'standard', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  const link = receipt.connections.find(route => route.from === 'n1' && route.to === 'n2');
  assert.equal(link.points.length, 2);
  assert.ok(Math.hypot(link.points[0][0] - link.points[1][0], link.points[0][1] - link.points[1][1]) <= 131);
});

test('group proposals that cannot preserve a nearby route spend no additional routed candidates', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('review8-group-runtime')), 'standard', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  assert.ok(receipt.routedPlacementCandidates <= 4, JSON.stringify(receipt.routedPlacementCandidates));
});

test('a fully automatic standard diagram finds label slots between vertical cards', async t => {
  const groups = [
    ['Job dispatcher', 'Resource loader', 'Execution handler', 'Response adapter', 'Result session'],
    ['Submitter', 'Job manager', 'Engine', 'Configuration', 'Result'],
  ];
  const links = [
    [[0, 2, 'starts agent'], [0, 1, 'prepares resources'], [1, 2, 'supplies loader'],
      [2, 4, 'creates session'], [2, 3, 'if schema supplied'], [3, 4, 'registers tool']],
    [[0, 1, 'queues work'], [1, 2, 'starts engine'], [2, 3, 'loads configuration'],
      [3, 4, 'supplies loader'], [2, 4, 'creates result']],
  ];
  const components = groups.flatMap((labels, group) =>
    labels.map((label, index) => ({ id: `group-${group}-${index}`, type: 'backend', label })));
  const boundaries = groups.map((labels, group) => ({
    kind: 'region', label: ['Processing runtime', 'Background process'][group],
    wraps: labels.map((_, index) => `group-${group}-${index}`),
  }));
  const connections = links.flatMap((edges, group) => edges.map(([from, to, label]) =>
    ({ from: `group-${group}-${from}`, to: `group-${group}-${to}`, label })));
  const receipt = await inferredLayout(t, components, connections, boundaries, 'standard');
  const route = receipt.connections.find(({ label }) => label === 'queues work');
  const mask = connectionLabelBoxAt(route, route.labelAt);
  assert.equal(route.points.length, 2);
  assert.equal(route.points[0][0], route.points[1][0]);
  assert.ok(mask.y > route.points[0][1] && mask.y + mask.height < route.points[1][1]);
  assert.ok(segmentRectClearance({ start: route.points[0], end: route.points[1] }, mask) <= mask.height);
});

test('automatic placement centers a dispatcher beside a long rank of leaves', async t => {
  const components = ['Dispatcher', 'Status panel', 'Event monitor', 'Timer schedule',
    'Safety checks', 'Job runner', 'Display state', 'Menu actions'].map((label, index) =>
    ({ id: `node-${index}`, type: 'backend', label }));
  const connections = [
    [0, 1, 'opens panel'], [0, 7, 'registers menu'], [0, 2, 'starts monitor'],
    [2, 0, 'event received'], [0, 3, 'updates timer'], [0, 4, 'checks limits'],
    [0, 5, 'starts job'], [0, 6, 'updates display'],
  ].map(([from, to, label]) => ({ from: `node-${from}`, to: `node-${to}`, label }));
  const boundaries = [{ kind: 'region', label: 'Desktop runtime', wraps: components.map(({ id }) => id) }];
  const receipt = await inferredLayout(t, components, connections, boundaries, 'standard');
  const [hub, ...leaves] = receipt.components;
  const rows = leaves.map(box => box.y + box.height / 2).sort((a, b) => a - b);
  const center = hub.y + hub.height / 2;
  assert.ok(center >= rows[2] && center <= rows[4], JSON.stringify({ center, rows }));
  assert.ok(receipt.connections.some(({ points }) => points.length === 2));
});

test('an inferred return label keeps its elbows and competing shafts visible', async () => {
  const { status, receipt } = await validate(fileURLToPath(fixtureUrl('rounded-return-label')), 'showcase', '--layout-json');
  assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
  const label = receipt.labels.find(({ text }) => text === 'first passing candidate');
  const owner = receipt.connections.find(({ from, to }) => from === 'judge' && to === 'runner');
  const ownPath = prepareCrossingPath(connectorPathSegments(owner.points));
  const corners = { ...ownPath, segments: ownPath.segments.filter(segment => segment.control) };
  assert.ok(drawnPathRectClearance(corners, label) >= 0.75);
  const ownDistance = drawnPathRectClearance(ownPath, label);
  for (const route of receipt.connections) {
    if (route === owner) continue;
    const path = prepareCrossingPath(connectorPathSegments(route.points));
    assert.ok(drawnPathRectClearance(path, label) >= ownDistance + 4);
  }
});

for (const [name, text] of [
  ['review9-fixed-074', 'Fetch data 5'],
  ['review9-fixed-125', 'Retrieve configuration 6'],
]) {
  test(`automatic labels clear strokes and markers without moving pinned geometry in ${name}`, async t => {
    const input = load(name);
    const scratch = mkdtempSync(join(tmpdir(), 'archify-label-mask-'));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const artifact = join(scratch, 'chart.html');
    const layout = join(scratch, 'layout.json');
    const rendered = await runRendererInProcess([renderer, fileURLToPath(fixtureUrl(name)), artifact], {
      env: {
        ...process.env,
        ARCHIFY_LAYOUT_REPORT_PATH: layout,
        ARCHIFY_QUALITY_PROFILE: input.meta.quality_profile ?? 'standard',
      },
    });
    assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
    const receipt = JSON.parse(readFileSync(layout, 'utf8'));
    assert.deepEqual(receipt.components.map(({ x, y }) => [x, y]), input.components.map(({ pos }) => pos));
    const points = receipt.connections.map(route => route.points);
    const ownerIndex = receipt.connections.findIndex(({ label }) => label === text);
    // Layout receipts round anchors for display. Read the drawn mask so
    // rounding cannot erase a fractional pixel of valid ownership clearance.
    const html = readFileSync(artifact, 'utf8');
    const mask = [...html.matchAll(/<g data-detail="context" ([^>]+)>\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/g)]
      .find(([, attrs]) => attrs.includes(`data-edge-key="${ownerIndex}"`));
    assert.ok(mask, `missing rendered mask for ${text}`);
    const [x, y, width, height] = mask.slice(2).map(Number);
    const label = { x, y, width, height };
    const paths = points.map(route => prepareCrossingPath(connectorPathSegments(route)));
    const own = drawnPathRectClearance(paths[ownerIndex], label);
    for (const [index, route] of points.entries()) {
      const { width, variant } = input.connections[index];
      const stroke = width || (variant === 'emphasis' ? 1.8 : 1.5);
      assert.equal(maskCoversArrowhead(label, arrowheadTriangle(route.at(-1), route.at(-2), stroke)), false);
      if (index !== ownerIndex) assert.ok(drawnPathRectClearance(paths[index], label) >= own + 4);
    }
  });
}

for (const [fixture, texts] of [
  ['label-fixed-125-frame-29', ['Retrieve configuration 6', 'Fetch data 5']],
  ['label-fixed-093-frame-9', ['Commit records 5']],
  ['label-fixed-005', ['Send status']],
]) {
  test(`the fixed-canvas label leaves its shaft and all arrowheads visible in ${fixture}`, async () => {
    const input = load(fixture);
    const { status, receipt } = await validate(fileURLToPath(fixtureUrl(fixture)),
      input.meta.quality_profile ?? 'standard', '--layout-json');
    assert.equal(status, 0, JSON.stringify(receipt.diagnostics));
    const borders = receipt.boundaries.flatMap(frame =>
      frameBorderSegments({ ...frame, radius: frame.kind === 'security-group' ? 8 : 12 }));
    for (const text of texts) {
      const labelIndex = receipt.connections.findIndex(route => route.label === text);
      const label = connectionLabelBoxAt(input.connections[labelIndex], receipt.connections[labelIndex].labelAt);
      assert.ok(borders.every(border => segmentRectClearance(border, label) >= 0.5), `${text} covers a frame border`);
      for (const [index, { points }] of receipt.connections.entries()) {
        const { width, variant } = input.connections[index];
        const stroke = width || (variant === 'emphasis' ? 1.8 : 1.5);
        const marker = arrowheadTriangle(points.at(-1), points.at(-2), stroke);
        assert.ok(marker, `connection ${index} has a measurable arrowhead`);
        assert.equal(maskCoversArrowhead(label, marker), false, `${text} covers arrowhead ${index}`);
        const path = prepareCrossingPath(connectorPathSegments(points));
        assert.ok(drawnPathRectClearance(path, label) >= stroke / 2, `${text} covers shaft ${index}`);
      }
    }
  });
}

test('external readers face their own frame members without crossing a separate lookup', async t => {
  const components = [
    ['client', 128], ['entry', 128], ['starter', 156], ['listener', 147], ['queue', 171],
    ['scanner', 160], ['cache', 128], ['journal', 164], ['flags', 156],
  ].map(([id, width]) => ({ id, type: 'backend', label: id, size: [width, 60] }));
  const connections = [
    ['client', 'entry', 'Local RPC', 'emphasis'],
    ['entry', 'queue', 'Read and update'],
    ['entry', 'starter', 'Start listener'],
    ['starter', 'listener', 'Bind if needed'],
    ['listener', 'queue', 'Submit work'],
    ['queue', 'scanner', 'Index jobs'],
    ['scanner', 'cache', 'Read local cache'],
    ['scanner', 'journal', 'Read history', 'dashed'],
    ['queue', 'flags', 'Read flags'],
  ].map(([from, to, label, variant]) => ({ from, to, label, variant }));
  const boundaries = [{
    kind: 'region', label: 'Job service', wraps: ['entry', 'starter', 'listener', 'queue', 'scanner'],
  }];

  const dir = mkdtempSync(join(tmpdir(), 'archify-frame-lanes-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'input.json');
  const output = join(dir, 'chart.html');
  writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Job preview and local storage', output: 'chart.html', quality_profile: 'standard' },
    components, connections, boundaries,
  }));

  const render = await runRendererInProcess([renderer, input, output]);
  assert.equal(render.status, 0, render.stdout + render.stderr);
  const check = await runCliInProcess(['check', output, '--json']);
  assert.equal(check.status, 0, check.stdout + check.stderr);
  const { metrics } = JSON.parse(check.stdout).composition;
  assert.equal(metrics.resolvedCrossovers, 0);
  assert.equal(metrics.routesOverSuggestedBends, 0);
  assert.equal(metrics.routesOverSuggestedStretch, 0);
});

test('automatic layout finds room for a long handoff label without changing the authored chain', async t => {
  const components = ['Source', 'Dispatcher', 'Worker', 'Archive']
    .map((label, i) => ({ id: 'n' + i, type: 'backend', label }));
  const connections = [
    'Verify the payment reference and confirm the original amount before dispatch', 'Payload', 'Receipt',
  ].map((label, i) => ({ from: components[i].id, to: components[i + 1].id, label }));
  const layout = await inferredLayout(t, components, connections);
  assert.deepEqual(layout.connections.map(({ from, to, label }) => ({ from, to, label })), connections);
});

test('general router straightens facing Z-bends and pairs reciprocal neighbors in shared corridors', () => {
  const spec = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'General router facing alignment', locale: 'zh-CN', quality_profile: 'showcase' },
    layout: { mode: 'grid' },
    components: [
      { id: 'system', type: 'external', row: 0, col: 0, label: '通知中心', sublabel: '投递提醒' },
      { id: 'alert', type: 'backend', row: 0, col: 1, label: '提醒判定', sublabel: '余量阈值' },
      { id: 'prefs', type: 'database', row: 0, col: 2, label: '配置存储', sublabel: '快照缓存' },
      { id: 'ui', type: 'frontend', row: 1, col: 0, label: '菜单栏弹窗', sublabel: '支持手动刷新', size: [228, 80] },
      { id: 'app', type: 'backend', row: 1, col: 1, label: 'AppContainer', sublabel: '定时调度', size: [228, 80] },
      { id: 'store', type: 'backend', row: 1, col: 2, label: '快照管理', sublabel: '去重退避', size: [228, 80] },
      { id: 'local', type: 'backend', row: 2, col: 0, label: '本地用量状态', sublabel: '合并两路结果', size: [228, 80] },
      { id: 'scan', type: 'backend', row: 2, col: 1, label: '本地用量采集器', sublabel: '按日汇总', size: [228, 80] },
      { id: 'probe', type: 'backend', row: 2, col: 2, label: '探针分派', sublabel: '按类型选择', size: [228, 80] },
      { id: 'files', type: 'database', row: 3, col: 0, label: '本机工具数据', sublabel: '日志与快照' },
      { id: 'disk', type: 'database', row: 3, col: 1, label: '扫描缓存', sublabel: '进度文件' },
    ],
    // Set an explicit width on one unrelated edge so tryGridRoutes yields to the general router.
    connections: [
      { id: 'system-ui', from: 'system', to: 'ui', label: '点击打开', variant: 'dashed', width: 1.6 },
      { id: 'ui-app', from: 'ui', to: 'app', label: '手动刷新' },
      { id: 'app-store', from: 'app', to: 'store', label: '按批刷新', variant: 'emphasis' },
      { id: 'store-ui', from: 'store', to: 'ui', label: '账户指标', variant: 'emphasis' },
      { id: 'app-local', from: 'app', to: 'local', label: '定时检查', variant: 'dashed' },
      { id: 'local-scan', from: 'local', to: 'scan', label: '到期并行采集' },
      { id: 'scan-local', from: 'scan', to: 'local', label: '历史与额度', variant: 'emphasis' },
      { id: 'local-ui', from: 'local', to: 'ui', label: '本地读数', variant: 'emphasis' },
      { id: 'scan-probe', from: 'scan', to: 'probe', label: '补入历史' },
      { id: 'files-scan', from: 'files', to: 'scan', label: '增量读取' },
      { id: 'scan-disk', from: 'scan', to: 'disk', label: '更新缓存' },
      { id: 'app-alert', from: 'app', to: 'alert', label: '评估阈值', variant: 'dashed' },
      { id: 'alert-system', from: 'alert', to: 'system', label: '获授权', variant: 'dashed' },
      { id: 'prefs-app', from: 'prefs', to: 'app', label: '账户布局' },
      { id: 'store-prefs', from: 'store', to: 'prefs', label: '保存快照' },
    ],
  };
  const plan = compileArchitecture(spec, { discoverFixes: false });
  plan.validateArchitecture();
  assert.ok(plan.composition.routes.every(route => !route.station), 'expected general router path');
  const byId = new Map(plan.composition.routes.map(route => [route.relation.id, route.points]));
  assert.equal(byId.get('ui-app').length, 2, `ui-app should straighten: ${JSON.stringify(byId.get('ui-app'))}`);
  assert.equal(byId.get('local-scan').length, 2, `local-scan should stay straight: ${JSON.stringify(byId.get('local-scan'))}`);
  assert.equal(byId.get('scan-local').length, 2, `scan-local should stay straight: ${JSON.stringify(byId.get('scan-local'))}`);
  assert.notEqual(byId.get('local-scan')[0][1], byId.get('scan-local')[0][1]);
});
