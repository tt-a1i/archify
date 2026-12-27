import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { compileDataflow } from '../archify/renderers/dataflow/dataflow-compiler.mjs';
import { prepareDiagramBrandMarks } from '../archify/renderers/shared/brand-marks.mjs';
import { collectAmbiguousCorridors, polylineSegments, properSegmentIntersection, segmentRectClearanceWithin } from '../archify/renderers/shared/geometry.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { connectorPathSegments } from '../archify/renderers/shared/connector-style.mjs';
import { prepareCrossingPath, visibleCrossings } from '../archify/renderers/shared/route-crossings.mjs';
import { failedDiagnostic, renderedArrowheadMasks, fastShowcase, showcase } from './helpers/showcase-validation.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'dataflow', 'render-dataflow.mjs');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const fixture = path.join(__dirname, 'fixtures', 'dataflow-first-draft', 'ml-features.dataflow.json');

test('Dataflow brand width repairs do not put an arrowhead under a label', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    meta: { title: 'Publish data', output: 'diagram.html' },
    stages: [{ label: 'Source' }, { label: 'Process' }],
    nodes: [
      { id: 'source', label: 'Source', type: 'backend', stage: 0, row: 0 },
      { id: 'publish', label: 'GitHub release job', type: 'backend', brand: 'github', stage: 1, row: 0, width: 80 },
    ],
    flows: [{ from: 'source', to: 'publish', label: 'data', labelAt: [232, 162] }],
  };
  const rail = failedDiagnostic(await validate(diagram), 'layout/brand-top-rail');
  assert.equal(rail.evidence.minimumWidthPx, 135);
  assert.deepEqual(rail.supportedFixes, []);

  // Offsets still render a mask, even when the node-edit verifier has no labelAt to check.
  const { labelAt, ...flow } = diagram.flows[0];
  const offset = { ...diagram, flows: [{ ...flow, labelDx: 28, labelDy: 15 }] };
  await prepareDiagramBrandMarks('dataflow', offset);
  assert.throws(() => compileDataflow({ dataflow: offset, qualityProfile: 'showcase', verifyRenderedSvg: () => true }), error => {
    assert.deepEqual(error.archifyDiagnostics?.find(({ code }) => code === 'layout/brand-top-rail')?.supportedFixes, []);
    return true;
  });

  diagram.nodes[1].width = 135;
  const masked = await validate(diagram);
  assert.ok(masked.ok, JSON.stringify(masked.diagnostics));
  assert.deepEqual(await dataflowArrowheadMasks(diagram), [['0', '0']]);
});

test('Dataflow brand width repairs preserve an unrelated existing arrowhead mask', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages: [{ label: 'Source' }, { label: 'Process' }],
    nodes: [
      { id: 'source', label: 'Source', type: 'backend', stage: 0, row: 0 },
      { id: 'publish', label: 'GitHub release job', type: 'backend', brand: 'github', stage: 1, row: 0, width: 80 },
      { id: 'read', label: 'Read', type: 'backend', stage: 0, row: 2 },
      { id: 'store', label: 'Store', type: 'backend', stage: 1, row: 2, width: 80 },
    ],
    flows: [
      { from: 'source', to: 'publish', label: 'data' },
      { from: 'read', to: 'store', label: 'record', labelAt: [253, 390] },
    ],
  };
  const rail = failedDiagnostic(await validate(diagram), 'layout/brand-top-rail');
  assert.deepEqual(rail.supportedFixes, ['set /nodes/1/width to 135']);
  diagram.nodes[1].width = 135;
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  assert.deepEqual(await dataflowArrowheadMasks(diagram), [['1', '1']]);
});

async function dataflowArrowheadMasks(diagram) {
  const dataflow = { ...diagram, meta: { title: 'Width repair', output: 'diagram.html', ...diagram.meta } };
  await prepareDiagramBrandMarks('dataflow', dataflow);
  return renderedArrowheadMasks(compileDataflow({ dataflow, qualityProfile: 'showcase' }));
}

async function render(diagram, env = process.env) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dataflow-first-draft-'));
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const result = await runRendererInProcess([renderer, input, output], { cwd: directory, env });
  return { ...result, input, output, html: result.status === 0 ? fs.readFileSync(output, 'utf8') : '' };
}

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));

function nodeBox(html, id) {
  const match = html.match(new RegExp(`data-node-id="${id}"[^>]*>[\\s\\S]*?<rect\\b[^>]*>`));
  assert.ok(match, `the ${id} node is drawn`);
  const { x, y, width, height } = attrs(match[0]);
  return { x: Number(x), y: Number(y), width: Number(width), height: Number(height) };
}

function routes(html) {
  return [...html.matchAll(/<path\b[^>]*data-composition-points="[^"]*"[^>]*>/g)].map((match) => attrs(match[0]))
    .filter((route) => route['data-edge-from'])
    .map((route) => ({
      id: route['data-edge-id'],
      from: route['data-edge-from'],
      to: route['data-edge-to'],
      points: route['data-composition-points'].split(';').map((pair) => pair.split(',').map(Number)),
    }));
}

function properCrossings(html) {
  const all = routes(html);
  const crossings = [];
  for (const [index, left] of all.entries()) {
    for (const right of all.slice(index + 1)) {
      if ([left.from, left.to].some((id) => id === right.from || id === right.to)) continue;
      if (left.points.slice(1).some((end, i) => right.points.slice(1).some((otherEnd, j) => (
        properSegmentIntersection(left.points[i], end, right.points[j], otherEnd))))) crossings.push([`${left.from}->${left.to}`, `${right.from}->${right.to}`]);
    }
  }
  return crossings;
}

function gridSvg(nodes, edges, stages = ['Input', 'Transform', 'Output'], verifyRenderedSvg) {
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Grid', output: 'grid.html' },
    stages: stages.map(label => ({ label })),
    nodes: nodes.map(([id, stage, row, sublabel, label = id]) => ({ id, stage, row, type: 'backend', label, sublabel })),
    flows: edges.map(([from, to, label, pins], i) => ({ id: 'f' + i, from, to, label, ...pins })),
  };
  const original = structuredClone(dataflow);
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase', verifyRenderedSvg });
  assert.deepEqual(dataflow, original);
  return svg;
}

function routeGrid(nodes, edges, stages, verifyRenderedSvg) {
  const svg = gridSvg(nodes, edges, stages, verifyRenderedSvg);
  const paths = routes(svg);
  assert.deepEqual(paths.map(({ from, to }) => [from, to]), edges.map(([from, to]) => [from, to]));
  for (const [, , label] of edges) assert.ok(svg.includes(label), label);
  return paths.map(path => path.points);
}

test('a return across a fork uses the outer track without crossing either arm or grazing a card', () => {
  const nodes = [['ledger', 0], ['inbox', 0], ['outbox', 0], ['dispatch', 1], ['worker', 2], ['audit', 2]];
  const edges = [
    ['ledger', 'dispatch', 'Pending'], ['outbox', 'dispatch', 'Messages'], ['dispatch', 'inbox', 'Content'],
    ['inbox', 'worker', 'Read'], ['dispatch', 'worker', 'Dispatch'], ['worker', 'outbox', 'Report'], ['dispatch', 'audit', 'Log'],
  ];
  for (const reverse of [false, true]) {
    const stages = ['Stores', 'Delivery', 'Clients'];
    const grid = reverse ? nodes.map(([id, stage]) => [id, 2 - stage]) : nodes;
    const svg = gridSvg(grid, edges, reverse ? stages.reverse() : stages);
    const paths = routes(svg);
    assertSeparateTracks(paths.map(route => route.points), edges, 0);
    const loop = paths.filter(p => p.from === 'worker' || p.from === 'inbox');
    assert.deepEqual(loop.map(p => p.points.length).sort(), [2, 4], 'one straight arm, two turns on the other');
    assertCardClearance(svg, nodes, paths);
  }
});

test('two sources feeding both nodes in the next stage can use a spare row without crossing', () => {
  const edges = [
    ['web', 'save', 'Draft'], ['app', 'save', 'Values'], ['app', 'auth', 'Key'], ['web', 'auth', 'Session'],
    ['auth', 'save', 'Role'], ['save', 'db', 'Records'], ['db', 'filter', 'Rows'],
    ['auth', 'filter', 'Scope'], ['auth', 'profile', 'User'],
  ];
  for (const outputs of [['profile', 'filter', 'db'], ['db', 'filter', 'profile']]) {
    const nodes = [['web', 0], ['app', 0], ['auth', 1], ['save', 1], ...outputs.map(id => [id, 2])];
    const svg = gridSvg(nodes, edges);
    const { edges: paths, viewBox } = layoutReportFromSvg(svg, 'dataflow');
    assert.deepEqual(paths.map(({ from, to, label }) => [from, to, label]), edges);
    const { metrics } = checkRenderOutputHtml(svg).composition;
    assert.equal(metrics.properCrossings + metrics.resolvedCrossovers, 0);
    assertSeparateTracks(paths.map(path => path.points), edges, 0);
    assertCardClearance(svg, nodes, paths);
    assertStageEnvelope(svg, paths);
    assert.equal(paths.slice(0, 4).filter(path => path.points.length === 2).length, 2);
    assert.ok(paths.reduce((sum, path) => sum + path.points.length - 2, 0) <= 6);
    assert.ok(viewBox[1] <= 518, 'stay within three rows');
  }
});

test('a bypass falls back when the last line of a wrapped heading needs the track', () => {
  const heading = Array.from({ length: 10 }, (_, i) => `StageWord${i}`).join(' ');
  const nodes = [['web', 0], ['app', 0], ['save', 1], ['auth', 1], ['db', 2]];
  const edges = [['web', 'save', 'Draft'], ['app', 'save', 'Values'], ['app', 'auth', 'Key'],
    ['web', 'auth', 'Session'], ['save', 'db', 'Records']];
  function check(grid, flows, stages) {
    const svg = gridSvg(grid, flows, stages, candidate => checkRenderOutputHtml(candidate).ok);
    const index = stages.indexOf(heading);
    const title = [...svg.matchAll(/<text [^>]*class="t-heading"[^>]*>(.*?)<\/text>/gu)][index];
    assert.equal(title[1].replace(/<[^>]*>/g, ''), `0${index + 1} / ${heading}`);
    const baseline = [...title[1].matchAll(/dy="([\d.]+)"/g)]
      .reduce((y, [, dy]) => y + Number(dy), Number(attrs(title[0]).y));
    const { edges: paths, viewBox } = layoutReportFromSvg(svg, 'dataflow');
    assert.ok(paths.every(path => path.points.every(([, y]) => y >= baseline + 4)), 'keep the shaft below the heading');
    assert.ok(viewBox[1] <= 404, 'the fallback must still fit in two rows');
    assert.ok(checkRenderOutputHtml(svg).ok);
  }
  check(nodes, edges, [heading, 'Process', 'Store']);
  check([['a', 0], ['b', 0], ...nodes.map(([id, stage]) => [id, stage + 1]), ['log', 3]],
    [...edges, ['a', 'web', 'Data'], ['b', 'app', 'Data'], ['auth', 'log', 'Data']],
    ['Input', heading, 'Process', 'Store']);
});

test('a skip around a vertical chain clears the bottom card without moving the authored rows', () => {
  const nodes = [['routes', 0, 0], ['team', 1, 0], ['run', 1, 1], ['file', 2, 1], ['pty', 2, 2], ['log', 3, 0]];
  const edges = [['routes', 'file'], ['team', 'run'], ['run', 'pty'], ['run', 'log']].map(pair => [...pair, 'Data']);
  const svg = gridSvg(nodes, edges, ['Requests', 'Control', 'Storage', 'Audit']);
  const paths = routes(svg);
  assertSeparateTracks(paths.map(route => route.points), edges, 0);
  assertCardClearance(svg, nodes, paths);
  for (const [id, , row] of nodes) {
    const box = nodeBox(svg, id);
    assert.equal(box.y + box.height / 2, [157, 271, 385][row], id);
  }
});

test('a vertical exit fits a spare row above its parent without extending the canvas', () => {
  const [draft, approve, publish] = routeGrid(
    [['generate', 0], ['draft', 0], ['approval', 1], ['publish', 1]],
    [['generate', 'draft', 'Draft'], ['draft', 'approval', 'Approve'], ['approval', 'publish', 'Publish']],
    ['Prepare', 'Publish'],
  );
  assert.ok([draft, approve, publish].every(path => path.length === 2));
  assert.equal(draft[0][1], publish[1][1]);
  assert.equal(draft[1][1], publish[0][1]);
});

test('a stage-skipping merge uses the first available row unless a row is pinned or a long heading needs room', async t => {
  const groups = [['a', 'b', 'direct'], ['c', 'd'], ['e', 'f'], ['merge'], ['store', 'ok', 'error']];
  const nodes = groups.flatMap((ids, stage) => ids.map(id => [id, stage]));
  const edges = [
    ['a', 'c'], ['c', 'e'], ['b', 'd'], ['d', 'f'], ['e', 'merge'], ['f', 'merge'], ['direct', 'merge'],
    ['merge', 'ok'], ['merge', 'error'], ['e', 'store'], ['ok', 'store'],
  ].map(pair => [...pair, 'Data']);
  const stages = ['Input', 'Prepare', 'Check', 'Combine', 'Output'];
  const svg = gridSvg(nodes, edges, stages);
  const centers = nodes.map(([id]) => {
    const box = nodeBox(svg, id);
    return box.y + box.height / 2;
  });
  assert.equal(Math.min(...centers), 157, 'row zero must be used');
  assert.ok(Math.max(...centers) <= 385, 'three rows suffice for both branches and the through lane');
  assertSeparateTracks(routes(svg).map(route => route.points), edges, 0);

  const pinned = gridSvg(nodes.map(([id, stage]) => [id, stage, id === 'merge' ? 3 : undefined]), edges, stages);
  const merge = nodeBox(pinned, 'merge');
  assert.equal(merge.y + merge.height / 2, 499, 'the authored fourth row stays in place');
  assertSeparateTracks(routes(pinned).map(route => route.points), edges, 0);

  const validate = fastShowcase(t, 'dataflow');
  const longHeading = Array.from({ length: 16 }, (_, i) => `StageWord${i}`).join(' ');
  const diagram = {
    meta: { title: 'Long heading merge', output: 'diagram.html' },
    stages: [longHeading, ...stages.slice(1)].map(label => ({ label })),
    nodes: nodes.map(([id, stage]) => ({ id, label: id.toUpperCase(), type: 'backend', stage })),
    flows: edges.map(([from, to, label]) => ({ from, to, label })),
  };
  const receipt = await validate(diagram);
  assert.ok(receipt.ok, JSON.stringify(receipt.diagnostics));
});

function assertCardClearance(svg, nodes, paths) {
  for (const [id] of nodes) {
    const box = nodeBox(svg, id);
    for (const { from, to, points } of paths) {
      if (id === from || id === to) continue;
      for (const segment of connectorPathSegments(points)) {
        assert.ok(segmentRectClearanceWithin(segment, box, 14) >= 14, `${from} to ${to} passes ${id}`);
      }
    }
  }
}

function assertSeparateTracks(paths, edges, maxCrossings = 1) {
  assert.deepEqual(collectAmbiguousCorridors({
    routedRelations: edges.map(([from, to], i) => ({ relation: { from, to }, points: paths[i] })),
    includeSharedEndpoints: () => true,
  }), []);
  let crossings = 0;
  for (const [i, path] of paths.entries()) {
    for (const peer of paths.slice(i + 1)) {
      path.slice(1).forEach((p, k) => peer.slice(1).forEach((q, j) => {
        if (properSegmentIntersection(path[k], p, peer[j], q)) crossings++;
      }));
    }
  }
  assert.ok(crossings <= maxCrossings, `${crossings} crossings in the grid`);
}

function assertStageEnvelope(svg, paths) {
  const frames = [...svg.matchAll(/<rect [^>]*data-composition-frame-kind="stage"[^>]*>/g)].map(([tag]) => {
    const { x, y, width, height } = attrs(tag);
    return { left: Number(x), right: Number(x) + Number(width), top: Number(y), bottom: Number(y) + Number(height) };
  });
  const { left, top, bottom } = frames[0], { right } = frames.at(-1);
  for (const { from, to, points } of paths) {
    assert.ok(points.every(([x, y]) => x > left && x < right && y > top && y < bottom),
      `${from} to ${to} leaves the outer stage borders`);
  }
  return frames;
}

function drawnCrossings(paths) {
  const curves = paths.map(p => prepareCrossingPath(connectorPathSegments(p.points)));
  const hits = [];
  for (const [i, curve] of curves.entries()) {
    for (const peer of curves.slice(i + 1)) hits.push(...visibleCrossings(curve, peer));
  }
  return hits;
}

function gridCaptions(svg, paths) {
  const frames = assertStageEnvelope(svg, paths);
  const pills = [...svg.matchAll(/<g data-detail="context" [^>]*data-edge-from[^>]*>\s*<rect\b[^>]+>/g)]
    .map(([tag]) => attrs(tag));
  assert.equal(pills.length, paths.length);
  const labels = Object.fromEntries(pills.map(p => [p['data-edge-from'] + '>' + p['data-edge-to'],
    [p.x, p.y, p.width, p.height].map(Number)]));
  return { frames, labels };
}

// With through traffic on both sides of a complete two-by-two fan,
// swapping rows changes which pair crosses, never the number of crossings.
function assertLocalFan(svg, paths, columns, frames, gap) {
  const cut = paths.filter(p => columns[gap].includes(p.from) && columns[gap + 1].includes(p.to));
  for (const { from, to, points } of cut) {
    assert.ok(points.length <= 4 && points.every(([x], i) => !i || x >= points[i - 1][0]),
      `${from} to ${to} must go forward in at most two turns`);
  }
  const hits = drawnCrossings(cut.filter(p => p.points.length === 4));
  assert.equal(hits.length, 1);
  const [{ point: [x], leftSegment, rightSegment }] = hits;
  assert.ok(x > frames[gap].right && x < frames[gap + 1].left, 'cross inside the gutter');
  assert.deepEqual([leftSegment, rightSegment], [1, 1], 'cross on the shafts, clear of rounded corners');
  const { properCrossings, resolvedCrossovers } = checkRenderOutputHtml(svg).composition.metrics;
  assert.deepEqual([properCrossings, resolvedCrossovers], [0, 1]);
}

function invariantGrid(columns, edges, { localFan, maxCrossings = localFan === undefined ? 0 : 1, sublabels = {}, rows = {} } = {}) {
  const nodes = columns.flatMap((column, stage) => column.map(id => [id, stage, rows[id], sublabels[id]]));
  const interleave = a => a.filter((_, i) => i % 2).concat(a.filter((_, i) => !(i % 2)));
  let first;
  for (const reorder of [a => a, a => [...a].reverse(), interleave]) {
    const flows = reorder(edges);
    const svg = gridSvg(reorder(nodes), flows, columns.map((_, i) => 'Stage ' + i));
    const paths = routes(svg);
    assert.deepEqual(paths.map(({ from, to }) => [from, to]), flows.map(([a, b]) => [a, b]));
    assertSeparateTracks(paths.map(p => p.points), flows, maxCrossings);
    assertCardClearance(svg, nodes, paths);
    const hits = drawnCrossings(paths).length;
    assert.ok(hits <= maxCrossings, `${hits} crossings after rounding`);
    assert.doesNotMatch(svg, /data-pill-multiline/);
    const geometry = {
      ...gridCaptions(svg, paths),
      viewBox: layoutReportFromSvg(svg, 'dataflow').viewBox,
      boxes: Object.fromEntries(nodes.map(([id]) => [id, nodeBox(svg, id)])),
      lines: Object.fromEntries(paths.map(({ from, to, points }) => [from + '>' + to, points])),
    };
    if (localFan !== undefined) assertLocalFan(svg, paths, columns, geometry.frames, localFan);
    if (first) assert.deepEqual(geometry, first, 'declaration order must not move the drawing');
    first = geometry;
  }
  return first;
}

function assertPillsClearFrames({ frames, labels }, clearance = 4) {
  for (const [edge, [x, y, width, height]] of Object.entries(labels)) {
    for (const { left, right, top, bottom } of frames) {
      assert.ok(y >= top + clearance && y + height <= bottom - clearance, `${edge} label crowds a horizontal border`);
      for (const border of [left, right]) {
        assert.ok(x + width <= border - clearance || x >= border + clearance, `${edge} label crowds a stage border`);
      }
    }
  }
}

test('a return under two converging skips leaves a straight through lane for the inner branch', () => {
  const columns = [['in', 'both', 'get'], ['write', 'read'], ['check', 'notify'], ['db', 'retry'], ['error', 'out']];
  const edges = [
    ['in', 'write'], ['both', 'write'], ['both', 'read'], ['get', 'read'], ['write', 'check'],
    ['check', 'db'], ['check', 'retry'], ['retry', 'error'], ['db', 'read'], ['write', 'notify'],
    ['read', 'notify'], ['notify', 'out'], ['read', 'out'],
  ].map(pair => [...pair, 'File record']);
  const { viewBox, lines } = invariantGrid(columns, edges);
  assert.ok(viewBox[1] <= 518, 'three rows suffice');
  assert.equal(lines['notify>out'].length, 2);
  assert.ok(Object.values(lines).reduce((sum, path) => sum + path.length - 2, 0) <= 10);
});

test('an initial two-by-two fan keeps both rows aligned when a branch skips the next stage', () => {
  const columns = [['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h'], ['i', 'j']];
  const edges = [
    ['a', 'c'], ['b', 'c'], ['a', 'd'], ['b', 'd'], ['c', 'e'], ['c', 'f'], ['d', 'g'],
    ['e', 'g'], ['f', 'g'], ['f', 'h'], ['g', 'i'], ['h', 'i'], ['g', 'j'],
  ].map(pair => [...pair, 'Records']);
  const { boxes, viewBox } = invariantGrid(columns, edges);
  assert.equal(new Set(Object.values(boxes).map(box => box.y + box.height / 2)).size, 2);
  assert.ok(viewBox[1] <= 450, 'two rows and a half-row through lane suffice');
});

test('a shared sink can bypass a two-by-two fan with a relay on its main path', () => {
  const columns = [['author', 'request', 'inbox'], ['trace', 'relay'], ['copy', 'archive', 'check'], ['queue', 'main', 'view']];
  // One otherwise planar ordering crosses only after the two horizontal
  // through lanes are rounded. Check the painted paths in every order.
  const edges = [
    ['trace', 'check'], ['author', 'archive'], ['request', 'relay', 'emphasis'],
    ['relay', 'check', 'emphasis'], ['check', 'main', 'emphasis'], ['trace', 'copy'],
    ['request', 'archive'], ['copy', 'view'], ['inbox', 'trace'], ['check', 'queue'], ['author', 'check'],
  ].map(([from, to, variant]) => [from, to, 'Records', { variant }]);
  const grid = invariantGrid(columns, edges);
  assertPillsClearFrames(grid, 8);
  const main = ['request>relay', 'relay>check', 'check>main'].flatMap(key => grid.lines[key]);
  assert.equal(new Set(main.map(([, y]) => y)).size, 1, 'the relay continues on the same shaft');
  assert.ok(grid.viewBox[1] <= 518, 'three card rows suffice');
});

test('a fan beyond the inlet can round its sink when a chain spans two intermediate stages', () => {
  const columns = [['root'], ['a', 'b'], ['first'], ['second'], ['join', 'sink']];
  const edges = [
    ['root', 'a'], ['root', 'b'], ['a', 'first'], ['first', 'second'], ['second', 'join'],
    ['a', 'sink'], ['b', 'sink'], ['b', 'join'],
  ].map(pair => [...pair, 'Records']);
  const grid = invariantGrid(columns, edges);
  assertPillsClearFrames(grid, 8);
  assert.ok(grid.viewBox[1] <= 404, 'two rows suffice with the incoming ports occupied');
});

test('a vertical fork reserves its side track and caption when the stage gutters are fitted', () => {
  const columns = [['b', 'a'], ['step'], ['result', 'log', 'join', 'main', 'copy']];
  const edges = [
    ['a', 'step', 'emphasis'], ['b', 'step'], ['step', 'result'], ['step', 'join', 'emphasis'],
    ['result', 'log'], ['join', 'log'], ['join', 'main', 'emphasis'], ['join', 'copy'],
  ].map(([from, to, variant]) => [from, to, 'Record ID', { variant }]);
  const grid = invariantGrid(columns, edges);
  assertPillsClearFrames(grid, 8);
  assert.equal(grid.lines['a>step'].length, 2);
  assert.equal(grid.lines['join>main'].length, 2);
  const bypass = grid.lines['join>copy'];
  assert.equal(bypass.length, 4);
  const [, [rail, start], [, end]] = bypass;
  const { left, right } = grid.frames.at(-1);
  assert.ok(Math.min(rail - left, right - rail) >= 14, 'a visible gutter remains inside the stage');
  const [x, y, width, height] = grid.labels['join>copy'];
  assert.equal(y + height / 2, (start + end) / 2);
  const gap = Math.max(x - rail, rail - x - width);
  assert.ok(gap >= 6 && gap <= 10, 'the caption stays beside the bypass');
  const peer = grid.boxes.main;
  assert.ok(x >= peer.x + peer.width + 8 || x + width <= peer.x - 8);
  const [leftEdge, top, w, h] = grid.labels['join>log'];
  const { log, join } = grid.boxes;
  assert.ok(top >= log.y + log.height + 12 && top + h <= join.y - 12);
  const shaft = grid.lines['join>log'][0][0];
  assert.ok(rail > shaft ? leftEdge + w < shaft : leftEdge > shaft, 'short captions face away from the bypass');

  const incoming = invariantGrid([...columns].reverse(), edges.map(([from, to, ...rest]) => [to, from, ...rest]));
  assertPillsClearFrames(incoming, 8);
  assert.equal(incoming.lines['main>join'].length, 2, 'a vertical merge keeps its main inlet direct');
  assert.equal(incoming.lines['copy>join'].length, 4);
});

test('a side bypass and a long incoming elbow survive the same gutter refit', () => {
  const columns = [['a', 'b'], ['hub'], ['x', 'y'], ['z', 'join', 'mid', 'end']];
  const edges = [
    ['a', 'hub', 'emphasis'], ['b', 'hub'], ['hub', 'x', 'emphasis'], ['hub', 'y'], ['y', 'z'],
    ['x', 'join', 'emphasis'], ['b', 'join'], ['join', 'mid', 'emphasis'], ['mid', 'end', 'emphasis'], ['join', 'end'],
  ].map(([from, to, variant]) => [from, to, 'Records', { variant }]);
  const grid = invariantGrid(columns, edges);
  assert.equal(grid.lines['b>join'].length, 5);
  assert.equal(grid.lines['join>end'].length, 4);
  assertPillsClearFrames(grid, 8);
});

const attachmentText = 'Submitted records with local attachments';

test('sparse automatic stages can close a gap above a leaf while keeping a through route aligned', () => {
  // The long captions spread the three inputs across five inferred rows.
  // Only the leaf can move up without displacing a through route.
  const nodes = [['a', 0], ['b', 0], ['leaf', 0], ['p', 1], ['q', 1], ['r', 1, undefined, attachmentText], ['s', 1], ['t', 1]];
  const branches = [['a', 'p'], ['a', 'q'], ['b', 'r'], ['b', 's'], ['b', 't']];
  const edges = [['a', 'b', 'Rows'], ['b', 'leaf', 'Rows'],
    ...branches.map(pair => [...pair, attachmentText, { classification: 'Internal' }])];
  const svg = gridSvg(nodes, edges, ['Input', 'Output'], candidate => checkRenderOutputHtml(candidate).ok);
  const y = id => nodeBox(svg, id).y;
  assert.equal(y('b'), y('r'));
  assert.ok(y('b') < y('leaf') && y('leaf') <= y('s'));
  assert.ok(y('s') < y('t'));
  assertPillsClearFrames(gridCaptions(svg, routes(svg)), 14);
});

test('sparse stages keep authored row slots with automatic connectors', () => {
  const columns = [['a', 'b'], ['join', 'deny'], ['list', 'item'], ['one', 'two', 'three']];
  const rows = { a: 0, b: 2, join: 0, deny: 2, list: 0, item: 2, one: 0, two: 1, three: 2 };
  const edges = [
    ['a', 'join'], ['b', 'join'], ['join', 'deny'], ['join', 'list'], ['join', 'item'],
    ['list', 'one'], ['list', 'two'], ['item', 'three'],
  ].map(pair => [...pair, 'Records']);
  const grid = invariantGrid(columns, edges, { rows });
  for (const [id, row] of Object.entries(rows)) assert.equal(grid.boxes[id].y, [128, 242, 356][row], id);
  assert.equal(grid.lines['item>three'].length, 2, 'the lower through route stays straight');
  assertPillsClearFrames(grid, 8);
});

const inletColumns = [['web', 'app'], ['auth', 'save']];
const inletEdges = [
  ['web', 'save', 'emphasis'], ['app', 'save'], ['web', 'auth', 'security'], ['app', 'auth', 'security'],
  ['auth', 'save', 'security'],
].map(([a, b, variant]) => [a, b, 'Records', { variant }]);

test('an initial fan leaves the vertical transfer between its receivers clear', () => {
  const columns = [...inletColumns, ['db'], ['filter'], ['list', 'search']];
  const edges = [
    ['save', 'db'], ['db', 'filter'], ['auth', 'filter'], ['filter', 'list'], ['db', 'list'], ['filter', 'search'],
  ].map(pair => [...pair, 'Records']);
  const { lines, viewBox } = invariantGrid(columns, [...inletEdges, ...edges]);
  assert.equal(lines['auth>save'].length, 2);
  assert.equal(lines['web>save'].length, 2);
  assert.ok(viewBox[1] <= 404, 'no extra row for the crossing');
});

test('a two-stage fan keeps its bypass inside the frame when long source text is refitted', () => {
  // With unequal widths the opposing elbows cross only after rounding.
  invariantGrid(inletColumns, inletEdges, { sublabels: { web: attachmentText } });
  invariantGrid(inletColumns, inletEdges, { sublabels: { web: attachmentText, app: attachmentText } });
});

test('a rounded inlet diagonal can bypass a crossing with a return flow', () => {
  const nodes = [['a', 0], ['b', 0], ['c', 1], ['d', 1, undefined, attachmentText], ['x', 1], ['f', 2], ['g', 3]];
  const edges = [
    ['a', 'c'], ['a', 'd'], ['b', 'c'], ['b', 'd'], ['b', 'g'], ['d', 'a'],
  ].map(pair => [...pair, 'Records']);
  const svg = gridSvg(nodes, edges, ['Input', 'Process', 'Store', 'Output']);
  assert.deepEqual(layoutReportFromSvg(svg, 'dataflow').edges.map(e => [e.from, e.to, e.label]), edges);
  assert.equal(checkRenderOutputHtml(svg).composition.metrics.properCrossings, 0);
});

function inletWithSkips(sublabels, width, skips = [['A', 'G']]) {
  const columns = [['A', 'B'], ['C', 'D', 'X'], ['E'], ['G']];
  const links = [['A', 'C'], ['A', 'D'], ['B', 'C'], ['B', 'D'], ...skips];
  return {
    meta: { title: 'Records', output: 'records.html' },
    stages: ['Input', 'Process', 'Store', 'Output'].map(label => ({ label })),
    nodes: columns.flatMap((ids, stage) => ids.map(id => ({
      id, label: id, stage, type: 'backend', sublabel: sublabels[id],
    }))),
    flows: links.map(([from, to]) => ({ from, to, label: 'Records', width })),
  };
}

const sharedSkipInlet = () => inletWithSkips({ C: attachmentText, D: attachmentText }, 6, [['A', 'G'], ['B', 'G']]);

test('a crowded inlet resolves its crossover while keeping an existing four-turn skip', async t => {
  const diagram = inletWithSkips({ C: attachmentText, D: attachmentText }, 6, [['A', 'G'], ['B', 'E']]);
  const receipt = await fastShowcase(t, 'dataflow')(diagram);
  assert.ok(receipt.ok, JSON.stringify(receipt.diagnostics));
  const { properCrossings, resolvedCrossovers, maxBends } = receipt.composition.metrics;
  assert.deepEqual([properCrossings, resolvedCrossovers], [0, 1]);
  assert.ok(maxBends <= 4);
});

test('showcase resolves a rounded inlet crossing when a skip link blocks the bypass', async t => {
  const validate = showcase(t, 'dataflow', async (type, input, cwd, quality) => {
    const result = await runCliInProcess(['validate', type, input, '--quality', quality, '--json', '--with-layout'], { cwd });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  });
  // A wider B leaves a four-turn detour. With only D widened, the
  // opposing elbows can put both shafts under the same crossover halo.
  const shared = sharedSkipInlet();
  for (const [diagram, clearance] of [
    [inletWithSkips({ B: attachmentText, D: attachmentText }), 6],
    [inletWithSkips({ D: attachmentText }), 6],
    [inletWithSkips({ D: attachmentText }, 6), 8],
    [shared, 8],
    [{ ...shared, flows: [...shared.flows].reverse() }, 8],
  ]) {
    const receipt = await validate(diagram);
    assert.ok(receipt.ok, JSON.stringify(receipt.diagnostics));
    const transfer = ({ from, to, label }) => [from, to, label];
    assert.deepEqual(receipt.layout.edges.map(transfer), diagram.flows.map(transfer));
    const { properCrossings, resolvedCrossovers, maxBends } = receipt.composition.metrics;
    assert.equal(properCrossings, 0);
    assert.ok(resolvedCrossovers <= 1);
    if (resolvedCrossovers) assert.ok(maxBends <= 2, 'a crossover needs no extra detour');

    function shafts(from, to) {
      const { points } = receipt.layout.edges.find(p => p.from === from && p.to === to);
      const vertical = connectorPathSegments(points).flatMap(({ start: [x, y], end: [u, v] }) =>
        x === u ? [{ x, top: Math.min(y, v), bottom: Math.max(y, v) }] : []);
      assert.ok(vertical.length, `missing shaft from ${from} to ${to}`);
      return vertical;
    }
    for (const a of shafts('A', 'D')) for (const b of shafts('B', 'C')) {
      if (a.bottom <= b.top || b.bottom <= a.top) continue;
      assert.ok(Math.abs(a.x - b.x) >= clearance, `overlapping shafts at x=${a.x} and x=${b.x} must clear the halo`);
    }
    if (diagram.flows.some(f => f.from === 'B' && f.to === 'G')) {
      const paths = receipt.layout.edges;
      assert.equal(paths.filter(p => p.points.length === 2).length, 2, 'both through transfers stay straight');
      for (const id of ['C', 'D']) {
        const [[x, y], [u, v]] = paths.filter(p => p.to === id).map(p => p.points.at(-1));
        if (x === u) assert.ok(Math.abs(y - v) >= 7 * 6, `wide chevrons overlap at ${id}`);
      }
    }
  }
});

test('a crowded inlet can use the other diagonal when the first repair fails verification', () => {
  const checked = new Map();
  const svg = compileDataflow({
    dataflow: sharedSkipInlet(), qualityProfile: 'showcase',
    verifyRenderedSvg(candidate, _, { complete }) {
      if (!complete) return false;
      const channel = routes(candidate).find(({ from, to, points }) =>
        ['AD', 'BC'].includes(from + to) && points[0][0] === points[1][0]);
      if (!channel) return false;
      checked.set(channel.from, candidate);
      return checked.size === 2;
    },
  });
  assert.equal(checked.size, 2);
  assert.ok(svg === [...checked.values()].at(-1), 'only the approved drawing may be returned');
  assert.equal(checkRenderOutputHtml(svg).composition.metrics.properCrossings, 0);
});

test('an inlet fan with skip links keeps the shorter grid and avoids extra drawn intersections', () => {
  const nodes = [['a', 0], ['b', 0], ['c', 1, undefined, attachmentText], ['d', 1], ['x', 1], ['e', 2], ['g', 3]];
  const edges = [
    ['a', 'c'], ['a', 'd'], ['a', 'g'], ['b', 'c'], ['b', 'd'], ['b', 'x'], ['b', 'e'], ['d', 'x'],
  ].map(pair => [...pair, 'Records']);
  const svg = gridSvg(nodes, edges, ['Input', 'Process', 'Store', 'Output']);
  const { edges: paths, viewBox } = layoutReportFromSvg(svg, 'dataflow');
  assert.deepEqual(paths.map(e => [e.from, e.to, e.label]), edges);
  const hits = drawnCrossings(paths).length;
  assert.ok(viewBox[1] <= 518 && hits <= 2, `${viewBox[1]}px tall with ${hits} drawn intersections`);
});

test('a third receiver can stay clear of both diagonals of an initial fan', () => {
  const columns = [['a', 'b'], ['c', 'd', 'x'], ['e']];
  const edges = [
    ['a', 'c'], ['b', 'c'], ['a', 'd'], ['b', 'd'], ['a', 'x'], ['c', 'e'], ['d', 'e'], ['x', 'e'], ['b', 'a'],
  ].map(([a, b]) => [a, b, a + ' data']);
  invariantGrid(columns, edges);
});

test('a long input to an interior fan leaves a local bypass beside the other receiver', () => {
  const columns = [['a', 'b', 'c', 'd'], ['join', 'sort'], ['log', 'one', 'two'], ['check', 'read'], ['ok', 'fail']];
  const edges = [
    ['a', 'join'], ['b', 'join', 'emphasis'], ['join', 'log'], ['join', 'one', 'emphasis'], ['c', 'sort'], ['sort', 'two'],
    ['one', 'read'], ['two', 'read'], ['one', 'check', 'emphasis'], ['two', 'check'], ['d', 'check'],
    ['check', 'ok', 'emphasis'], ['check', 'fail'],
  ].map(([a, b, variant]) => [a, b, 'Records', { variant }]);
  const { frames, lines, viewBox } = invariantGrid(columns, edges);
  assert.ok(viewBox[1] <= 632, 'the four input rows suffice');
  for (const id of ['one>check', 'one>read', 'two>check', 'two>read']) {
    assert.ok(lines[id].every(([x]) => x < frames[3].right), 'turn inside the receiving stage');
  }
  for (const id of ['b>join', 'join>one', 'one>check', 'check>ok']) {
    assert.equal(lines[id].length, 2, 'keep the main path straight');
  }
});

test('an interior fan with a shared output keeps the crossover beside a straight main path', () => {
  const columns = [['a', 'b', 'c'], ['join'], ['send', 'guard'], ['read', 'audit'], ['main', 'both', 'copy']];
  const edges = [
    ['a', 'join', 'emphasis'], ['b', 'join'], ['c', 'join'], ['join', 'send', 'emphasis'], ['b', 'guard'],
    ['guard', 'read'], ['guard', 'audit'], ['send', 'read', 'emphasis'], ['send', 'audit'],
    ['read', 'main', 'emphasis'], ['read', 'both'], ['audit', 'both'], ['read', 'copy'],
  ].map(([a, b, variant]) => [a, b, 'Records', { variant }]);
  const grid = invariantGrid(columns, edges, { localFan: 2 });
  assertPillsClearFrames(grid, 8);
  const main = ['a>join', 'join>send', 'send>read', 'read>main'].flatMap(key => grid.lines[key]);
  assert.equal(new Set(main.map(([, y]) => y)).size, 1);
  assert.ok(grid.viewBox[1] <= 518, 'use the three input rows');
});

test('a two-row fan turns inside the receiving stage before a downstream split', () => {
  const columns = [['a', 'b'], ['check', 'load'], ['reject', 'send'], ['sink', 'feed'], ['main', 'copy']];
  const edges = [
    ['a', 'check', 'emphasis'], ['check', 'load', 'emphasis'], ['b', 'load'], ['check', 'reject'],
    ['load', 'send', 'emphasis'], ['send', 'feed', 'emphasis'], ['send', 'sink'], ['reject', 'sink'],
    ['reject', 'feed'], ['feed', 'main', 'emphasis'], ['feed', 'copy'],
  ].map(([a, b, variant]) => [a, b, 'Records', { variant }]);
  const grid = invariantGrid(columns, edges);
  assertPillsClearFrames(grid);
  assert.ok(grid.lines['reject>feed'].every(([x]) => x < grid.frames[3].right));
  assert.equal(grid.lines['send>feed'].length, 2);
  assert.ok(grid.viewBox[1] <= 404);
});

test('an interior two-by-two fan with occupied flanks keeps the straight rows and crosses only in the gutter', () => {
  const columns = [['a', 'b', 'c'], ['open', 'check', 'chat'], ['log', 'queue', 'msg'], ['x', 'y', 'z']];
  const edges = [
    ['a', 'open'], ['b', 'check'], ['c', 'chat'], ['open', 'log', 'emphasis'], ['open', 'queue'],
    ['check', 'log', 'emphasis'], ['check', 'queue'], ['chat', 'msg'], ['msg', 'check'],
    ['log', 'x'], ['queue', 'y'], ['msg', 'z'],
  ].map(([a, b, variant]) => [a, b, 'Records', { variant }]);
  const { viewBox, lines } = invariantGrid(columns, edges, { localFan: 1 });
  assert.ok(viewBox[1] <= 518, 'stay within three rows');
  assert.ok(Object.values(lines).filter(path => path.length === 2).length >= 9);
  assert.ok(Object.values(lines).every(path => path.length <= 6));
  assert.ok([lines['open>log'], lines['check>log']].every(path => path.length <= 4), 'keep the emphasized paths inside');
});

test('an interior fan keeps a long caption on one line beside the crossover', () => {
  const columns = [['a', 'b'], ['app', 'web'], ['auth', 'save'], ['log', 'db']];
  const edges = [
    ['a', 'web'], ['b', 'app'], ['app', 'auth'], ['app', 'save'],
    ['web', 'auth'], ['web', 'save', 'Processed File Records'], ['auth', 'log'], ['save', 'db'],
  ].map(([from, to, label = 'Records']) => [from, to, label]);
  assertPillsClearFrames(invariantGrid(columns, edges, { localFan: 1 }), 8);
});

test('a fan closer to the outlet keeps both diagonals local without a trip to either end', () => {
  const columns = [['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h'], ['i', 'j']];
  const edges = columns.slice(1).flatMap((column, i) => column.map((to, j) => [columns[i][j], to, 'Records']));
  edges.push(['e', 'h', 'Records'], ['f', 'g', 'Records']);
  const { boxes, lines, viewBox } = invariantGrid(columns, edges, { localFan: 2 });
  assert.ok(viewBox[1] <= 404);
  for (const id of ['e>g', 'e>h', 'f>g', 'f>h']) {
    assert.ok(lines[id].every(([x]) => x > boxes.c.x + boxes.c.width));
  }
});

test('a free input flank keeps a through fan planar even when the outlet is closer', () => {
  const columns = [['a'], ['b'], ['first', 'second'], ['x', 'y'], ['live', 'copy']];
  const edges = [
    ['a', 'b'], ['b', 'first'], ['first', 'x'], ['first', 'y'], ['second', 'x'], ['second', 'y'],
    ['x', 'live'], ['y', 'copy'],
  ].map(pair => [...pair, 'Records']);
  const grid = invariantGrid(columns, edges);
  assertPillsClearFrames(grid, 8);
  for (const key of ['first>x', 'first>y', 'second>x', 'second>y']) {
    assert.ok(grid.lines[key].every(([x]) => x > grid.frames[2].left && x < grid.frames[3].right));
  }
});

test('a third input beside a through fan leaves the vertical transfer and all captions clear of frames', () => {
  const columns = [['a', 'b', 'c'], ['x', 'y', 'z'], ['scan', 'sort', 'tag'], ['feed', 'log'], ['live', 'copy']];
  const edges = [
    ['a', 'y', 'emphasis'], ['b', 'y'], ['c', 'z'], ['a', 'x'], ['x', 'scan', 'security'],
    ['y', 'sort', 'emphasis'], ['z', 'sort'], ['sort', 'tag'], ['tag', 'log'],
    ['sort', 'feed', 'emphasis'], ['sort', 'log'], ['scan', 'log', 'security'], ['scan', 'feed'],
    ['feed', 'live', 'emphasis'], ['log', 'copy'],
  ].map(([a, b, variant]) => [a, b, 'Data set', { variant }]);
  const grid = invariantGrid(columns, edges, { localFan: 2 });
  assertPillsClearFrames(grid, 8);
  assert.equal(grid.lines['sort>tag'].length, 2);
  assert.ok(Object.values(grid.lines).filter(points => points.length === 2).length >= 10);
});

test('a sparse pipeline centers on its output stack without displacing an authored row', () => {
  const columns = [['a', 'b'], ['x', 'y'], ['cache', 'join'], ['hub'], ['db', 'feed', 'main', 'copy']];
  const labels = { copy: 'Stored records', feed: 'Load a row of records' };
  const edges = [
    ['a', 'x'], ['x', 'cache'], ['cache', 'join'], ['b', 'y'], ['y', 'join'],
    ['join', 'hub', 'emphasis'], ['join', 'feed'], ['hub', 'main', 'emphasis'], ['hub', 'db'], ['hub', 'copy'],
  ].map(([a, b, variant]) => [a, b, labels[b] ?? 'Data set', { variant }]);
  const grid = invariantGrid(columns, edges);
  const { boxes, lines } = grid;
  const levels = ids => ids.map(id => boxes[id].y).sort((a, b) => a - b);
  const rows = levels(columns.at(-1));
  assert.equal(rows[0], 128);
  for (const stack of columns.slice(0, 3)) assert.deepEqual(levels(stack), rows.slice(1, 3));
  assert.equal(boxes.hub.y, boxes.main.y);
  assert.ok(grid.viewBox[1] <= 626, 'four rows suffice');
  assert.ok(Object.values(lines).reduce((n, points) => n + points.length - 2, 0) <= 4);
  assertPillsClearFrames(grid, 8);

  const nodes = columns.flatMap((ids, stage) => ids.map(id => [id, stage, id === 'copy' ? 4 : undefined]));
  const stages = columns.map((_, i) => 'Stage ' + i);
  const pinned = gridSvg(nodes, edges, stages);
  assert.equal(nodeBox(pinned, 'copy').y, 584, 'a single pin on the fifth row stays put');

  const stores = { db: 'Primary', copy: 'Archive' };
  const unpinned = nodes.map(([id, stage]) => stores[id] ? [id, stage, undefined, stores[id], 'Store'] : [id, stage]);
  const tied = edges.map(([a, b, label, pins], i) =>
    [a, b, stores[b] ? 'Data set' : label, { ...pins, id: 'f' + i }]);
  function positions(flows) {
    const svg = gridSvg(unpinned, flows, stages, candidate => checkRenderOutputHtml(candidate).ok);
    return Object.keys(stores).map(id => nodeBox(svg, id));
  }
  assert.deepEqual(positions(tied), positions([...tied].reverse()));
});

test('a same-stage transfer can pass a sibling on its free side to keep the adjacent stages planar', () => {
  const columns = [['a', 'b', 'c'], ['open', 'events', 'reply'], ['log', 'check', 'archive'], ['ok', 'retry'], ['sync', 'publish']];
  const edges = [
    ['a', 'open'], ['open', 'log'], ['open', 'archive'], ['b', 'events'], ['events', 'check'],
    ['c', 'reply'], ['reply', 'check'], ['reply', 'archive'], ['log', 'check'], ['check', 'ok'],
    ['check', 'retry'], ['ok', 'sync'], ['ok', 'publish'],
  ].map(([a, b]) => [a, b, 'Records']);
  const { boxes, lines } = invariantGrid(columns, edges);
  assert.ok(Object.values(lines).every(points => points.length <= 4));
  assert.equal(new Set(Object.values(boxes).map(box => box.y)).size, 3);
});

test('skip lanes entering a common sink leave the local fork and its caption clear', () => {
  const columns = [['feed', 'files'], ['decode', 'diff', 'key'], ['cache', 'join'], ['draft', 'links'], ['search', 'trace', 'extract', 'copy']];
  const edges = [
    ['feed', 'decode'], ['files', 'diff'], ['files', 'key'], ['decode', 'cache'], ['decode', 'join'],
    ['diff', 'join'], ['join', 'draft'], ['decode', 'draft'], ['join', 'links'], ['decode', 'links'],
    ['diff', 'links'], ['links', 'trace'], ['links', 'search'], ['draft', 'search'], ['key', 'search'], ['cache', 'search'],
    ['draft', 'extract'], ['feed', 'extract'], ['extract', 'copy'], ['feed', 'search'],
  ].map(([a, b]) => [a, b, 'Data set']);
  const { boxes, lines, labels } = invariantGrid(columns, edges, { maxCrossings: 1 });
  const inlet = lines['feed>decode'];
  assert.equal(inlet.length, 2);
  assert.equal(inlet[0][0], boxes.feed.x + boxes.feed.width);
  assert.equal(inlet[1][0], boxes.decode.x);
  const [x, y, width, height] = labels['draft>search'];
  assert.ok(polylineSegments(lines['draft>search']).some(({ start, end }) =>
    start[1] === end[1] && start[0] <= x && end[0] >= x + width
      && segmentRectClearanceWithin({ start, end }, { x, y, width, height }, 10) <= 8));
});

test('a join feeding a return and a remote sink clears the nested skips without wrapping its input', () => {
  const columns = [['a', 'b'], ['c', 'd'], ['join', 'side'], ['item', 'fork', 'log', 'save'], ['x', 'y', 'z']];
  const edges = [
    ['a', 'c'], ['b', 'd'], ['c', 'join'], ['d', 'join', 'Edited lines'], ['join', 'fork'], ['fork', 'y'],
    ['c', 'item'], ['item', 'x'], ['join', 'log'], ['log', 'z'], ['log', 'y'], ['b', 'y'], ['fork', 'side'],
    ['a', 'side'], ['side', 'save'], ['save', 'x'], ['c', 'log'], ['d', 'log'],
  ].map(([a, b, label = 'Data set']) => [a, b, label]);
  const grid = invariantGrid(columns, edges);
  assertPillsClearFrames(grid);
  assert.ok(grid.viewBox[1] <= 632, 'use the four rows of the busiest stage');
  assert.ok(Object.values(grid.lines).every(path => path.length <= 5), 'at most three bends per edge');
});

test('a bridge between complete fans centers on both stacks and keeps facing ports', () => {
  const columns = [['a', 'b'], ['join'], ['one', 'two'], ['merge'], ['x', 'y', 'z']];
  const edges = columns.slice(1).flatMap((column, i) =>
    columns[i].flatMap(from => column.map(to => [from, to, 'Records'])));
  const { boxes, lines } = invariantGrid(columns, edges);
  const center = id => boxes[id].y + boxes[id].height / 2;
  for (const column of columns) {
    assert.equal(column.reduce((sum, id) => sum + center(id), 0) / column.length, center('join'));
  }
  for (const [from, to] of edges) {
    const points = lines[from + '>' + to];
    assert.equal(points[0][0], boxes[from].x + boxes[from].width);
    assert.equal(points.at(-1)[0], boxes[to].x);
    assert.ok(points.length <= 4);
  }
});

test('a multi-stage transfer stays between its siblings at either end of a shared face', () => {
  const nodes = [['user', 0, 2], ['write', 1, 1], ['store', 2, 1], ['stars', 2, 3], ['filter', 3, 2], ['single', 3, 1]];
  const edges = [
    ['store', 'filter', '按时间排序', { variant: 'emphasis' }], ['store', 'single', '指定编号'],
    ['user', 'filter', '用户与角色'], ['user', 'single', '当前用户'], ['user', 'stars', '用户编号'], ['write', 'store', '有效记录'],
  ];
  const stages = ['Input', 'Validation', 'Storage', 'Access'];
  for (const reverse of [false, true]) {
    const flows = reverse ? edges.map(([from, to, ...rest]) => [to, from, ...rest]) : edges;
    const paths = routeGrid(nodes, flows, stages);
    const [sorted, , roles, current, id] = reverse ? paths.map(path => path.reverse()) : paths;
    assertSeparateTracks([current, roles, id], [edges[3], edges[2], edges[4]], 0);
    assert.ok(roles[0][1] - current[0][1] >= 10 && id[0][1] - roles[0][1] >= 10);
    assert.equal(roles.length, 2, 'the open row needs no detour');
    for (const { start: a, end: b } of polylineSegments(sorted)) for (const { start: c, end: d } of polylineSegments(current)) {
      const axis = a[0] === b[0] ? 0 : 1;
      const along = 1 - axis;
      if (c[axis] !== d[axis]) continue;
      if (Math.max(a[along], b[along]) <= Math.min(c[along], d[along])
        || Math.max(c[along], d[along]) <= Math.min(a[along], b[along])) continue;
      assert.ok(Math.abs(a[axis] - c[axis]) >= 10, 'parallel portions of the crossing routes stay apart');
    }
  }
  // Reversing only the emphasized transfer leaves the rows free to
  // separate user → filter from store → single.
  const [[from, to, ...details], ...rest] = edges;
  const inferred = [[to, from, ...details], ...rest];
  const paths = routeGrid(nodes.map(([id, stage]) => [id, stage]), inferred, stages);
  assertSeparateTracks(paths, inferred, 0);
});

test('same-row destinations use the order of their approach tracks on either side of the source', () => {
  const nodes = [['source', 0, 1], ['gate', 1, 4], ['level', 2, 1], ['near', 3, 2], ['far', 4, 2]];
  const edges = ['level', 'near', 'far'].map(to => ['source', to, 'Data']);
  for (const reverse of [false, true]) {
    const grid = reverse ? nodes.map(([id, stage, row]) => [id, 4 - stage, row]) : nodes;
    const paths = routeGrid(grid, edges, ['A', 'B', 'C', 'D', 'E']);
    assertSeparateTracks(paths, edges, 0);
    assert.equal(paths[0].length, 2, 'preserve the straight transfer while sorting the bypasses');
  }
});

test('two automatic fans in one gutter keep their turns distinct without adding detours', () => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Activity reports', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'Activity' }, { label: 'Delivery' }],
    nodes: ['Saved reports', 'Report cache', 'Activity feed', 'Event filter', 'Daily digest', 'Email preview']
      .map((label, i) => ({ id: 'abcdef'[i], label, type: 'backend', stage: i < 4 ? 0 : 1 })),
    flows: [
      ['e', 'f', 'Daily summary'], ['d', 'a', '筛选的事件'], ['a', 'b', 'Current value'],
      ['c', 'f', '全部活动的明细'], ['d', 'f', 'Filtered data'], ['c', 'e', '当日活动记录'],
      ['d', 'e', '筛选规则'], ['c', 'd', '最近的活动列表'],
    ].map(([from, to, label], i) => ({ id: `g${i}`, from, to, label })),
  };
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'showcase' });
  const paths = routes(svg).map(path => path.points);
  assert.equal(paths.length, diagram.flows.length);
  assertSeparateTracks(paths, diagram.flows.map(({ from, to }) => [from, to]));
  assert.ok(paths.every(path => path.length <= 4));
});

test('a growing input face leaves room for both vertical outputs without merging incoming tracks', () => {
  const groups = [['a', 'b', 'c'], ['d', 'e', 'f', 'g'], ['merge', 'save', 'index', 'show']];
  const edges = [
    ...groups.slice(0, 2).flat().map(id => [id, 'merge', 'Data']),
    ['merge', 'save', 'Data'], ['merge', 'index', 'Data'], ['save', 'show', 'Data'],
  ];
  for (const columns of [groups, [...groups].reverse()]) {
    const nodes = columns.flatMap((ids, stage) => ids.map(id => [id, stage]));
    const draw = verify => routeGrid(nodes, edges, undefined, verify);
    const paths = draw(() => true);
    assertSeparateTracks(paths, edges, 0);
    for (const path of paths.slice(-3)) {
      assert.equal(path.length, 2);
      assert.ok(Math.abs(path[1][1] - path[0][1]) >= 34);
    }
    assert.throws(() => draw(() => false), /too short/);
  }
});

test('incoming arrows can separate a shared stem even without a proper crossing', () => {
  const nodes = [['a', 0], ['b', 0], ['c', 0], ['d', 1], ['merge', 2], ['save', 2], ['index', 2]];
  const edges = [...['a', 'b', 'c', 'd'].map(id => [id, 'merge', 'Data']),
    ['merge', 'save', 'Data'], ['merge', 'index', 'Data']];
  const paths = routeGrid(nodes, edges, undefined, () => true);
  assertSeparateTracks(paths, edges, 0);
  assert.ok(paths.every(points => points.length <= 4));
});

test('a through route and a vertical transfer can both reach a terminal fan without crossing', () => {
  const groups = [['tray', 'capture'], ['etl'], ['sessions', 'plan'], ['hour', 'fold'], ['hours', 'tasks', 'timeline']];
  const edges = [['tray', 'capture'], ['capture', 'etl'], ['etl', 'sessions'], ['sessions', 'hour'],
    ['hour', 'hours'], ['hour', 'fold'], ['plan', 'fold'], ['fold', 'tasks'], ['hours', 'timeline'],
    ['tasks', 'timeline'], ['sessions', 'timeline']];
  for (const columns of [groups, [...groups].reverse()]) {
    const paths = routeGrid(columns.flatMap((ids, stage) => ids.map(id => [id, stage])),
      edges.map(([from, to]) => [from, to, 'Data']), ['A', 'B', 'C', 'D', 'E']);
    assertSeparateTracks(paths, edges, 0);
    assert.ok(paths.filter(path => path.length === 2).length >= 9);
    assert.ok(paths.every(path => path.length <= 4));
  }
});

test('a long file transfer clears a busy output column without crowding the preview label', () => {
  const groups = [['launch', 'child'], ['accepted', 'snapshot', 'files'],
    ['observe', 'preview', 'dispatch', 'records'], ['wait', 'automatic', 'longtext', 'evidence']];
  const edges = [['launch', 'child', '准入后启动'], ['launch', 'accepted', '成功返回编号'],
    ['child', 'snapshot', '工具、进度、结算'], ['child', 'files', '按条件留存'],
    ['snapshot', 'observe', '订阅后读快照'], ['snapshot', 'preview', '状态与文本预览'],
    ['snapshot', 'dispatch', '输出与完成摘要'], ['snapshot', 'records', '扩展追加记录'],
    ['dispatch', 'wait', '显式领取'], ['dispatch', 'automatic', '空闲或回合结束'],
    ['dispatch', 'longtext', '超限存原文'], ['records', 'evidence', '分支与代次绑定'],
    ['files', 'evidence', '获准读取的内容']];
  const paths = routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])), edges, ['A', 'B', 'C', 'D']);
  assertSeparateTracks(paths, edges, 0);
  assert.ok(paths.every(path => path.length <= 4));
  assert.equal(paths[5].length, 2);
  assert.equal(paths[4][0][0], paths[4][1][0], 'the subscription leaves space above the preview');
});

test('paired readers cross in open space instead of joining two rounded corners', () => {
  const groups = [['view', 'find', 'init'], ['save', 'open']];
  const edges = [['view', 'save', '引用所选内容'], ['view', 'open', '请求文件预览'],
    ['init', 'open', '打开文件所在行'], ['init', 'save', 'Selected text'],
    ['init', 'view', 'Current value'], ['view', 'find', 'Search phrase']];
  for (const columns of [groups, [...groups].reverse()]) {
    const paths = routeGrid(columns.flatMap((ids, stage) => ids.map(id => [id, stage])), edges, ['A', 'B']);
    assertSeparateTracks(paths, edges);
    const curves = paths.map(path => prepareCrossingPath(connectorPathSegments(path)));
    for (const [i, curve] of curves.entries()) {
      for (let j = 0; j < i; j++) {
        if (!visibleCrossings(curve, curves[j]).length) continue;
        assert.ok(paths[i].slice(1).some((end, a) => paths[j].slice(1).some((other, b) =>
          properSegmentIntersection(paths[i][a], end, paths[j][b], other))), 'the two bends must stay separate');
      }
    }
    assert.ok(paths.filter(path => path.length === 2).length >= 4);
    assert.ok(paths.every(path => path.length <= 4));
  }
});

test('stage-skipping flows reserve a clear lane through several occupied columns', () => {
  const groups = [['client', 'poll'], ['broker', 'feed'], ['index', 'store'],
    ['sync', 'merge', 'send'], ['queue', 'ack', 'view', 'log']];
  const edges = [
    ['store', 'index'], ['index', 'send'], ['client', 'broker'], ['sync', 'log'],
    ['index', 'merge'], ['sync', 'queue'], ['send', 'ack'], ['poll', 'feed'],
    ['sync', 'store'], ['queue', 'broker'], ['store', 'queue'], ['poll', 'client'],
    ['ack', 'send'], ['ack', 'store'], ['poll', 'index'], ['feed', 'broker'],
    ['index', 'store'], ['merge', 'view'], ['send', 'merge'], ['feed', 'index'], ['broker', 'store'],
  ];
  const draw = verify => routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to]) => [from, to, 'Data']), ['A', 'B', 'C', 'D', 'E'], verify);
  const paths = draw(() => true);
  assertSeparateTracks(paths, edges, 0);
  assert.ok(paths.filter(points => points.length === 2).length >= 15);
  assert.ok(paths.reduce((sum, points) => sum + points.length - 2, 0) <= 14);
  assert.deepEqual(draw(() => false), draw(), 'a rejected grid must keep the original routes');
});

test('a three-way vertical fork leaves separate tracks for the flows skipping its stage', () => {
  const groups = [['a', 'b'], ['c', 'd'], ['e', 'f', 'g', 'h', 'i'], ['j', 'k', 'l', 'm'], ['n', 'o']];
  const edges = [
    ['a', 'c'], ['b', 'd'], ['c', 'e'], ['c', 'f'], ['d', 'f'], ['f', 'k'],
    ['j', 'k'], ['k', 'f'], ['f', 'l'], ['j', 'l'], ['l', 'g'], ['l', 'h'],
    ['h', 'm'], ['j', 'm'], ['m', 'i'], ['f', 'n'], ['g', 'n'], ['i', 'o'],
  ];
  const paths = routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to]) => [from, to, 'Result set']), ['A', 'B', 'C', 'D', 'E'], () => true);
  assertSeparateTracks(paths, edges, 3);
  assert.ok(paths.reduce((sum, path) => sum + path.length - 2, 0) <= 20);
  assert.ok(paths.filter(path => path.length === 2).length >= 9);
});

test('an already routed grid can remove crossings even when it changes which pair crosses', () => {
  const groups = [['check', 'plan'], ['input', 'change', 'commit'], ['sync'], ['browse'], ['queue', 'store', 'view', 'log']];
  const edges = [['queue', 'view', '加入计划并确认'], ['view', 'queue'], ['store', 'view'], ['queue', 'store'],
    ['log', 'store', '审核记录'], ['queue', 'log', 'Event'], ['check', 'commit'], ['input', 'plan'], ['plan', 'change'],
    ['commit', 'sync'], ['input', 'sync'], ['view', 'browse'], ['browse', 'log'], ['check', 'store']];
  const draw = verify => routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to, label = 'Data']) => [from, to, label]), ['A', 'B', 'C', 'D', 'E'], verify);
  const verified = new Set();
  const paths = draw((svg, _, { complete } = {}) => {
    if (complete) {
      assert.ok(!verified.has(svg), 'check each unchanged SVG only once');
      verified.add(svg);
    }
    return true;
  });
  assert.ok([...verified].some(svg => JSON.stringify(routes(svg).map(path => path.points)) === JSON.stringify(paths)));
  assertSeparateTracks(paths, edges, 1);
  assert.ok(paths.reduce((sum, path) => sum + path.length - 2, 0) <= 18);
  assert.ok(paths.filter(path => path.length === 2).length >= 7);
  assert.deepEqual(draw(() => false), draw(), 'reject the alternative when the final check is unavailable or fails');
});

test('a shorter gap route cannot displace a row order with separate tracks', () => {
  const groups = [['item0', 'item1', 'item2', 'item3', 'item4'], ['issue', 'check'], ['signed', 'records'],
    ['part0', 'part1', 'part2'], ['out0', 'out1', 'out2']];
  const edges = [['item0', 'issue'], ['item1', 'issue'], ['issue', 'item1'], ['issue', 'signed'],
    ['item1', 'check'], ['item2', 'check'], ['item3', 'check'], ['item4', 'check'], ['check', 'records', '发起读取'],
    ['check', 'part0'], ['records', 'part0'], ['part0', 'out0'], ['check', 'part1'], ['part1', 'out1'],
    ['check', 'part2'], ['records', 'part2'], ['part2', 'out2']];
  const paths = routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to, label = 'Data']) => [from, to, label]), ['A', 'B', 'C', 'D', 'E']);
  assertSeparateTracks(paths, edges, 3);
  assert.ok(paths.filter(path => path.length === 2).length >= 7);
});

test('vertical exchanges keep their tracks and port order when only the flow IDs change', () => {
  const groups = [['capture'], ['etl', 'sessions', 'summarise', 'summary'], ['compose', 'report', 'hours'],
    ['fold', 'day', 'plans', 'draft', 'preview'], ['timeline', 'logs', 'editor', 'progress']];
  const nodes = groups.flatMap((ids, stage) => ids.map(id => [id, stage]));
  const edges = [['capture', 'etl'], ['etl', 'sessions'], ['sessions', 'summarise'], ['sessions', 'compose'],
    ['summary', 'compose'], ['compose', 'report'], ['compose', 'hours'], ['report', 'hours'], ['report', 'fold'],
    ['hours', 'fold'], ['plans', 'fold', '已确认本地计划'], ['day', 'fold', '此前任务摘要'], ['fold', 'day'],
    ['day', 'timeline'], ['hours', 'timeline'], ['sessions', 'timeline'], ['day', 'draft'], ['plans', 'draft'],
    ['draft', 'logs'], ['logs', 'editor'], ['day', 'preview'], ['plans', 'preview'], ['preview', 'editor'], ['editor', 'progress']];
  const draw = id => routeGrid(nodes, edges.map(([from, to, label = 'Data'], i) => [from, to, label, { id: id(i) }]),
    ['A', 'B', 'C', 'D', 'E']);
  const paths = draw(i => 'f' + i);
  assertSeparateTracks(paths, edges, 1);
  assert.ok(paths.filter(path => path.length === 2).length >= 15);
  assert.ok(paths.every(path => path.length <= 6));
  assert.deepEqual(draw(i => 'branch' + (100 - i)), paths);
});

test('a flow crossing several stages can use an open row gap without crossing the short branches', () => {
  const groups = [['a', 'b'], ['c', 'd', 'e', 'f'], ['g'], ['h', 'i'], ['j', 'k']];
  const edges = [['b', 'd'], ['a', 'd'], ['a', 'b'], ['k', 'a'], ['i', 'k'], ['c', 'd']];
  const paths = routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to]) => [from, to, 'Data']), ['A', 'B', 'C', 'D', 'E']);
  assertSeparateTracks(paths, edges, 0);
  assert.ok(paths[3].length <= 5, 'the long transfer needs at most three turns');
  assert.ok(paths.filter(path => path.length === 2).length >= 4);
});

test('nearly level shared ports can align without moving the other arrows on either face', () => {
  const nodes = [['s', 0, 0], ['p', 0, 2], ['t', 1, 0], ['v', 1, 1], ['w', 1, 2]];
  const flows = [['s', 't'], ['s', 'v'], ['s', 'w'], ['p', 't']];
  for (const reverse of [false, true]) {
    const edges = flows.map(([a, b]) => reverse ? [b, a, 'data'] : [a, b, 'data']);
    const [direct, ...peers] = routeGrid(nodes, edges);
    assert.equal(direct.length, 2);
    assert.equal(direct[0][1], direct[1][1]);
    const [pinned, ...unchanged] = routeGrid(nodes, [[...edges[0], { labelDx: 0 }], ...edges.slice(1)]);
    assert.notEqual(pinned[0][1], pinned.at(-1)[1]);
    assert.deepEqual(peers, unchanged);
  }
});

test('opposing branches clear rounded corners and keep the shared row straight', () => {
  const edges = [['s', 't', 'data'], ['s', 'v', 'view'], ['s', 'w', 'store'], ['p', 't', 'batch']];
  for (const row of [0, 2]) {
    const nodes = [['s', 0, row], ['p', 0, 2 - row], ['t', 1, row], ['v', 1, 1], ['w', 1, 2 - row]];
    const paths = routeGrid(nodes, edges, ['Input', 'Output']);
    assertSeparateTracks(paths, edges, 0);
    const curves = paths.map(path => prepareCrossingPath(connectorPathSegments(path)));
    for (const [i, curve] of curves.entries()) {
      for (const peer of curves.slice(i + 1)) assert.equal(visibleCrossings(curve, peer).length, 0);
    }
    assert.equal(paths[0].length, 2);
    assert.ok(paths.reduce((total, path) => total + path.length - 2, 0) <= 7);
    const pinned = routeGrid(nodes, [...edges.slice(0, 3), [...edges[3], { fromSide: 'right' }]], ['Input', 'Output']);
    assert.ok(pinned[3][1][0] > pinned[3][0][0]);
  }
});

test('rejecting an outside corner still tries the straight shared row', () => {
  const nodes = [['s', 0, 0], ['p', 0, 2], ['t', 1, 0], ['v', 1, 1], ['w', 1, 2]];
  const edges = [['s', 't', 'data'], ['s', 'v', 'view'], ['s', 'w', 'store'], ['p', 't', 'batch']];
  let rejected = false;
  const paths = routeGrid(nodes, edges, ['Input', 'Output'], svg => {
    const outside = routes(svg).some(({ points }) => points.length === 5);
    rejected ||= outside;
    return !outside;
  });
  assert.ok(rejected);
  assert.equal(paths[0].length, 2);
  assert.ok(paths.every(path => path.length <= 4));
});

test('a same-stage fan leaves the through branch on the open side of the hub', () => {
  const nodes = [['resolve', 0], ['save', 0], ['read', 1], ['library', 1], ['exporter', 1], ['rpc', 1], ['reply', 2]];
  const edges = [['resolve', 'save'], ['read', 'library'], ['read', 'exporter'],
    ['read', 'rpc'], ['save', 'rpc'], ['rpc', 'reply']].map(([from, to]) => [from, to, 'Data']);
  const paths = routeGrid(nodes, edges);
  assertSeparateTracks(paths, edges, 0);
  assert.ok(paths.filter(path => path.length === 2).length >= 5);
});

test('an independent branch can move to the other side of a long transfer with no new crossings', () => {
  const groups = [['pty', 'kick', 'switch'], ['bus', 'runner', 'ops', 'artifact'], ['mirror', 'runs', 'ledger', 'preview']];
  const edges = [['pty', 'bus'], ['bus', 'mirror'], ['kick', 'ledger'], ['switch', 'runner'],
    ['pty', 'runner'], ['runner', 'runs'], ['runner', 'ops'], ['pty', 'ops'], ['ops', 'pty'],
    ['ops', 'ledger'], ['ledger', 'preview'], ['artifact', 'preview']];
  for (const reverse of [false, true]) {
    const columns = reverse ? [...groups].reverse() : groups;
    const flows = reverse ? edges.map(([from, to]) => [to, from]).reverse() : edges;
    const paths = routeGrid(columns.flatMap((ids, stage) => ids.map(id => [id, stage])),
      flows.map(([from, to]) => [from, to, 'Data']));
    assertSeparateTracks(paths, flows, 0);
    assert.ok(paths.filter(path => path.length === 2).length >= 8);
    assert.ok(paths.every(path => path.length <= 4));
  }
});

test('a required vertical attachment orders free rows in either direction without locking the other stages', () => {
  for (const down of [true, false]) {
    const [raw, states, cleaned] = routeGrid(
      [['first', 0], ['second', 0], [down ? 'store' : 'clean', 1], [down ? 'clean' : 'store', 1]],
      [['first', 'clean', 'Raw'], ['second', 'store', 'States'],
        ['clean', 'store', 'Rows', { fromSide: down ? 'bottom' : 'top', toSide: down ? 'top' : 'bottom' }]],
    );
    for (const path of [raw, states, cleaned]) assert.equal(path.length, 2);
    assert.equal(cleaned[0][0], cleaned[1][0]);
    assert.equal(cleaned[0][1] < cleaned[1][1], down);
    assert.equal(raw[0][1] < states[0][1], down);
  }
});

test('a short branch around a sibling can leave the whole output column free of crossings', () => {
  const paths = routeGrid(
    [['account', 0], ['issue', 1], ['resolve', 1], ['users', 2], ['prompts', 2], ['stars', 2],
      ['read', 3], ['library', 3], ['exporter', 3], ['rpc', 3], ['results', 4]],
    [['account', 'issue'], ['issue', 'users'], ['users', 'resolve'], ['resolve', 'read'], ['prompts', 'read'],
      ['stars', 'library'], ['read', 'library'], ['read', 'exporter'], ['read', 'rpc'], ['library', 'results']]
      .map(([from, to]) => [from, to, to === 'results' ? '词库与收藏标记' : 'Data', { id: from + '_' + to }]),
    ['Input', 'Access', 'Storage', 'Service', 'Output'],
  );
  for (const [i, path] of paths.entries()) {
    const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    const length = path.slice(1).reduce((sum, p, k) => sum + distance(path[k], p), 0);
    assert.ok(length <= 2 * distance(path[0], path.at(-1)));
    for (const peer of paths.slice(i + 1)) {
      assert.ok(path.slice(1).every((p, k) => peer.slice(1).every((q, j) =>
        !properSegmentIntersection(path[k], p, peer[j], q))));
    }
  }
});

test('a stage-skipping input leaves room for direct requests and replies in the middle stage', () => {
  const edges = [
    ['client', 'tasks'], ['setting', 'runner'], ['tasks', 'ledger'], ['bus', 'screen'],
    ['artifact', 'preview'], ['tasks', 'client'], ['client', 'runner'], ['client', 'bus'],
    ['start', 'ledger'], ['start', 'client'], ['tasks', 'runner'], ['preview', 'ledger'],
  ];
  const paths = routeGrid(
    [['client', 0], ['start', 0], ['setting', 0], ['tasks', 1], ['bus', 1], ['artifact', 1],
      ['runner', 1], ['ledger', 2], ['screen', 2], ['preview', 2]],
    edges.map(([from, to]) => [from, to, 'Value']),
  );
  assert.ok(paths.every(path => path.length <= 4));
  assert.ok(paths.filter(path => path.length === 2).length >= 9);
  assertSeparateTracks(paths, edges);
});

test('a spread fallback still separates the near and distant sources of an eight-way merge', () => {
  const groups = [['query', 'flags'], ['a', 'b', 'c', 'd', 'e'], ['extra', 'index'], ['filter', 'kept', 'other']];
  const edges = [
    ...groups.flat().slice(0, 8).map(from => [from, 'index']),
    ['index', 'filter'], ['filter', 'kept'], ['filter', 'other'],
  ];
  const paths = routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to]) => [from, to, 'Data']), ['A', 'B', 'C', 'D'], () => true);
  assertSeparateTracks(paths, edges, 0);
});

test('authoring row numbers leaves room to split coincident shafts without moving their endpoints', () => {
  const inputs = ['a', 'b', 'c', 'd', 'e'];
  const edges = inputs.map(from => [from, 'index', 'Data']);
  for (const row of [0, 4]) {
    const nodes = [...inputs.map((id, i) => [id, 0, i]), ['index', 1, row]];
    const draw = verify => routeGrid(nodes, edges, ['A', 'B'], verify);
    const endpoints = paths => paths.map(points => [points[0], points.at(-1)]);
    const split = draw(() => true);
    assertSeparateTracks(split, edges, 0);
    assert.deepEqual(endpoints(split), endpoints(draw()));
  }
});

test('a second fan can open its incoming tracks by moving the through lanes with them', () => {
  const groups = [
    ['api', 'files', 'logs', 'queue'], ['ingest', 'parse', 'links'], ['scope', 'tree', 'time', 'tags'],
    ['plan', 'run', 'check', 'save'], ['report', 'audit', 'bundle', 'push', 'index'],
  ];
  const edges = [
    ['api', 'ingest'], ['files', 'ingest'], ['logs', 'ingest'], ['queue', 'ingest'],
    ['ingest', 'parse'], ['ingest', 'links'], ['parse', 'scope'], ['parse', 'time'],
    ['scope', 'tree'], ['scope', 'tags'], ['scope', 'plan'], ['plan', 'save'],
    ['plan', 'run'], ['run', 'check'], ['check', 'save'], ['links', 'report'],
    ['save', 'report'], ['save', 'audit'], ['tree', 'report'], ['tags', 'report'],
    ['report', 'bundle'], ['audit', 'bundle'], ['bundle', 'push'], ['bundle', 'index'],
  ];
  const paths = routeGrid(groups.flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to]) => [from, to, 'Data']), ['A', 'B', 'C', 'D', 'E'], () => true);
  assertSeparateTracks(paths, edges, 4);
  assert.ok(paths.reduce((sum, path) => sum + path.length - 2, 0) <= 32);
});

test('a long fan with three shared destinations leaves separate tracks for incoming requests', () => {
  const edges = [
    ['authForm', 'issue'], ['identity', 'issue'], ['issue', 'identity'], ['issue', 'issued'],
    ['identity', 'gate'], ['web', 'gate'], ['draft', 'gate', '会话与草稿', { variant: 'emphasis' }], ['client', 'gate'],
    ['gate', 'save'], ['store', 'save'], ['save', 'store'],
    ['gate', 'library'], ['store', 'library'], ['gate', 'export'], ['store', 'export', '全部可见行', { variant: 'emphasis' }],
    ['gate', 'tools'], ['store', 'tools'], ['save', 'tools', '工具写入回执'],
  ];
  const paths = routeGrid(
    [['authForm', 'identity', 'web', 'draft', 'client'], ['issue', 'gate'], ['issued', 'save', 'store'],
      ['library', 'export', 'tools']].flatMap((ids, stage) => ids.map(id => [id, stage])),
    edges.map(([from, to, label, props]) => [from, to, label ?? 'Rows', props]),
    ['Input', 'Access', 'Storage', 'Output'],
  );
  assertSeparateTracks(paths, edges);
});

test('a stage-skipping flow reserves a clear row even with zero adjacent-stage inversions', () => {
  const paths = routeGrid(
    [['raw', 0], ['job', 0], ['clean', 1], ['data', 2], ['copy', 2]],
    [['raw', 'copy', 'Copy'], ['job', 'clean', 'Tasks'], ['clean', 'data', 'Rows']],
  );
  for (const points of paths) {
    assert.equal(points.length, 2);
    assert.equal(points[0][1], points[1][1]);
  }
  assert.notEqual(paths[0][0][1], paths[1][0][1]);
});

test('two-way reads and writes stay on separate straight tracks beside a longer branch', () => {
  const [read, write, branch, , bypass] = routeGrid(
    [['box', 0, 1], ['rows', 0, 2], ['model', 1, 1], ['draft', 1, 2], ['timeline', 2, 1]],
    [['box', 'model', 'Data'], ['model', 'box', 'Index'], ['box', 'draft', 'Tasks'],
      ['draft', 'rows', 'Copy'], ['box', 'timeline', 'Events']],
  );
  for (const points of [read, write]) {
    assert.equal(points.length, 2);
    assert.equal(points[0][1], points[1][1]);
  }
  assert.ok(Math.abs(read[0][1] - write[0][1]) >= 12);
  assert.ok(read[0][0] < read[1][0] && write[0][0] > write[1][0]);
  assert.ok(branch.length <= 4 && bypass.length <= 4);
});

test('a third port clears the outer read/write caption without sending either arrow around it', () => {
  const [read, write, branch] = routeGrid(
    [['client', 0, 1], ['store', 1, 1], ['next', 0, 2]],
    [['store', 'client', '已有记录'], ['client', 'store', '写入最新结果', { variant: 'emphasis' }],
      ['store', 'next', '选择项目']],
  );
  assert.equal(read.length, 2);
  assert.equal(write.length, 2);
  assert.notEqual(read[0][1], write[1][1]);
  assert.ok(branch.length <= 4);
  assert.ok(branch[0][1] - Math.max(read[0][1], write[1][1]) >= 25);
});

test('a diagonal between two read/write pairs leaves both rows clear for direct transfers', () => {
  const [write, read, check, save, load] = routeGrid(
    [['toggle', 0, 0], ['save', 0, 1], ['stars', 1, 0], ['prompts', 1, 1]],
    [['toggle', 'stars', 'Save change', { id: 'starWrite' }],
      ['stars', 'toggle', 'Previous', { id: 'currentStar' }],
      ['prompts', 'toggle', 'Permission', { id: 'checkStar', variant: 'security' }],
      ['save', 'prompts', 'Write report', { id: 'saveRow', variant: 'emphasis' }],
      ['prompts', 'save', 'Previous data', { id: 'existing' }]],
  );
  for (const path of [write, read, save, load]) {
    assert.equal(path.length, 2);
    assert.equal(path[0][1], path[1][1]);
  }
  assert.equal(check.length, 4);
  assert.equal(check[1][1], check[2][1]);
  assert.ok(Math.max(write[0][1], read[0][1]) < check[1][1]);
  assert.ok(Math.min(save[0][1], load[0][1]) > check[1][1]);
});

test('two clients exchanging data with one store keep separate, traceable round trips', () => {
  for (const stage of [0, 1]) for (const row of [0, 1]) {
    const nodes = [['issue', stage, row], ['query', stage, 1 - row], ['vault', 1 - stage, row]];
    const flows = [['issue', 'vault', 'Write'], ['vault', 'issue', 'Read'],
      ['query', 'vault', 'Key'], ['vault', 'query', 'Reply']];
    const [write, read, key, reply] = routeGrid(nodes, flows);
    assert.equal(write.length, 2);
    assert.equal(read.length, 2);
    assert.notEqual(write[0][1], read[0][1]);
    assert.equal(key.length, 3);
    assert.equal(reply.length, 3);
    assert.notEqual(key.at(-1)[0], reply[0][0]);
    assert.equal(key.at(-1)[1] > key[0][1], row === 1);
    assert.ok(!key.slice(1).some((end, i) => reply.slice(1).some((other, j) =>
      properSegmentIntersection(key[i], end, reply[j], other))));
    const pinned = routeGrid(nodes, [flows[0], flows[1],
      [...flows[2], { toSide: stage === 0 ? 'left' : 'right' }], flows[3]])[2];
    assert.equal(pinned.at(-1)[1], pinned.at(-2)[1]);
  }
});

test('renaming a round trip cannot tangle it with another client on the same store', () => {
  const nodes = [['issue', 0], ['route', 0], ['credentials', 1], ['extras', 1], ['prompts', 1], ['visible', 2]];
  const flows = [['issue', 'credentials'], ['credentials', 'issue'], ['route', 'credentials'],
    ['credentials', 'route'], ['route', 'visible'], ['prompts', 'visible'], ['extras', 'visible']];
  for (const ids of ['abcdefg', 'gfedcba', 'badcfeg']) {
    const edges = flows.map(([from, to], i) => [from, to, 'Data', { id: ids[i] }]);
    const paths = routeGrid(nodes, edges);
    assertSeparateTracks(paths, edges, 0);
    assert.ok(paths.every(path => path.length <= 4));
  }
});

test('a near and a far transfer sharing a column stay apart when an outside writer joins the fan', () => {
  const nodes = [['save', 0], ['stars', 1], ['read', 2], ['library', 2], ['exporter', 2], ['rpc', 2], ['file', 3]];
  const edges = [['stars', 'library'], ['read', 'library'], ['read', 'exporter'], ['read', 'rpc'],
    ['save', 'rpc'], ['exporter', 'file']].map(([from, to], i) => [from, to, 'Data', { id: 'f' + (6 - i) }]);
  const paths = routeGrid(nodes, edges, ['Save', 'Store', 'Read', 'Export']);
  assertSeparateTracks(paths, edges, 0);
});

test('a fourth box between two clients and their store leaves separate query and reply lanes', () => {
  const edges = [
    ['extra', 'vault', 'Prompt data'], ['query', 'record', 'Reply'],
    ['query', 'vault', '读取凭据'], ['vault', 'query', 'Prompt data'],
    ['issue', 'report', 'Log queue'], ['issue', 'vault', '查询结果'], ['vault', 'issue', '读取凭据'],
  ];
  const ids = ['sync', 'save', 'check', 'reply', 'summary', 'access', 'answer'];
  const paths = routeGrid(
    [['issue', 0, 1], ['vault', 1, 1], ['query', 0, 0], ['record', 1, 0], ['extra', 0, 2], ['report', 2, 1]],
    edges.map((edge, index) => [...edge, { id: ids[index] }]),
  );
  const [, direct, query, reply] = paths;
  assert.equal(direct.length, 2);
  for (const path of [query, reply]) {
    assert.equal(path.length, 4);
    assert.equal(path[1][1], path[2][1]);
  }
  assert.notEqual(query[1][1], reply[1][1]);
  assertSeparateTracks(paths, edges);
});

test('an intervening read/write hub leaves a free approach to a target above or below it', () => {
  for (const stage of [0, 1]) for (const row of [0, 2]) {
    const nodes = [['client', stage, row], ['lookup', stage, 1], ['check', stage, 2 - row],
      ['store', 1 - stage, 1], ['cache', 1 - stage, 2 - row]];
    const edges = [['lookup', 'store', 'Lookup'], ['store', 'check', 'Keys'], ['client', 'cache', 'Verify']];
    const [write, read, bypass] = routeGrid(nodes, edges);
    assert.equal(write.length, 2);
    assert.ok(bypass.length <= 5);
    for (const path of [write, read]) {
      assert.ok(!path.slice(1).some((end, i) => bypass.slice(1).some((other, j) =>
        properSegmentIntersection(path[i], end, bypass[j], other))));
    }
    assert.equal(bypass.at(-1)[0], bypass.at(-2)[0]);
    assert.equal(bypass.at(-1)[1] > bypass.at(-2)[1], row === 0);
    assert.ok(Math.abs(bypass.at(-2)[1] - write[0][1]) >= 58 / 2 + 14, 'clear the intervening row');
    const pinned = routeGrid(nodes, [edges[0], edges[1], [...edges[2], { toSide: stage === 0 ? 'left' : 'right' }]])[2];
    assert.equal(pinned.at(-1)[1], pinned.at(-2)[1]);
    assert.equal(pinned.at(-1)[0] > pinned.at(-2)[0], stage === 0);
  }
});

test('a detour around a busy stage can start on the free side without doubling back across the source', () => {
  const [, , draft] = routeGrid(
    [['login', 0, 0], ['editor', 0, 1], ['browser', 0, 2], ['api', 0, 3],
      ['access', 1, 0], ['code', 1, 1], ['session', 1, 3], ['clean', 1, 4]],
    [['login', 'code', 'Lookup'], ['api', 'session', 'Keys'], ['editor', 'clean', 'Draft'],
      ['browser', 'access', 'Role'], ['api', 'access', 'Request']],
  );
  assert.equal(draft.length, 4);
  assert.ok(draft[0][0] > draft[1][0] && draft[1][0] === draft[2][0] && draft[2][0] < draft[3][0]);
});

test('successive independent transfers do not form a false junction where their corners meet', () => {
  for (const step of [-1, 1]) {
    const [upper, lower] = routeGrid(
      [['a', 0, 1 - step], ['b', 1, 1], ['c', 0, 1], ['d', 1, 1 + step]],
      [['a', 'b', 'Rows'], ['c', 'd', 'Events']],
    );
    for (const path of [upper, lower]) {
      assert.equal(path.length, 4);
      assert.equal(path[1][0], path[2][0]);
    }
    assert.equal(lower[0][1], upper.at(-1)[1]);
    assert.ok(upper[2][0] - lower[1][0] >= 8, 'the arriving and departing lines have a visible gap');
  }
});

test('separate pairs of returns in one gap can reuse clear vertical tracks', () => {
  const paths = routeGrid(
    [['input', 0, 0], ['feed', 0, 2], ['draft', 0, 3], ['copy', 0, 4], ['auth', 1, 1], ['db', 1, 4]],
    [['input', 'auth', 'Code'], ['auth', 'input', 'Keys'],
      ['draft', 'db', 'Save'], ['copy', 'db', 'Copy'], ['db', 'draft', 'Rows'], ['feed', 'db', 'Data']],
  );
  // Both directions in each pair used to share a shaft for nearly a row.
  for (const [i, j] of [[0, 1], [2, 4]]) {
    const [a, b] = [paths[i], paths[j]];
    assert.equal(a.length, 4);
    assert.equal(b.length, 4);
    assert.ok(Math.abs(a[1][0] - b[1][0]) >= 8);
  }
});

test('read and write stay straight with an extra branch above one face and below the other', () => {
  const edges = [['store', 'client', 'Pending edits'], ['client', 'store', 'Save draft'],
    ['store', 'next', '选择项目'], ['source', 'client', '有效输入']];
  const paths = routeGrid([['client', 1, 2], ['store', 2, 2], ['next', 1, 3], ['source', 2, 1]], edges);
  assertSeparateTracks(paths, edges);
  const [read, write] = paths;
  for (const points of [read, write]) assert.equal(points.length, 2);
  assert.ok(Math.abs(read[0][1] - write[0][1]) >= 16);
});

test('diagonal inputs can share a row gap without crossing reads and writes on either side', () => {
  const edges = [
    ['db', 'hub', '更新任务列表'], ['hub', 'db', '更新任务列表'], ['api', 'save', 'Head'],
    ['api', 'hub', '写入'], ['web', 'hub', 'Open'], ['hub', 'save', '用户范围'],
    ['hub', 'web', 'Head'], ['save', 'form', '更新任务列表'], ['hub', 'form', 'Head'],
  ];
  for (const [left, right] of [[0, 2], [2, 0]]) {
    const paths = routeGrid([
      ['api', right], ['form', left], ['db', right], ['hub', 1], ['web', left], ['save', 1],
    ], edges);
    assertSeparateTracks(paths, edges, 0);
    assert.equal(paths.filter(points => points.length === 2).length, 7);
    assert.ok(paths.every(points => points.length <= 4));
  }
});

test('reflected rows leave space for long returns beside two pairs of horizontal reads and writes', () => {
  const stages = [['mail', 'web', 'form'], ['zip', 'hub', 'save', 'logs', 'users'], ['queue', 'reply', 'query', 'audit', 'owner']];
  const edges = [
    ['hub', 'form', 'Cache keys'], ['web', 'hub', 'Data'], ['hub', 'web', '校验后更新'],
    ['save', 'form', 'Data'], ['hub', 'query', 'Data'], ['reply', 'hub', 'Data'], ['hub', 'reply', 'Data'],
    ['query', 'save', 'Data'], ['users', 'owner', 'Data'], ['logs', 'audit', 'Data'], ['form', 'save', '用户范围'],
    ['save', 'query', 'Data'], ['mail', 'zip', 'Data'], ['zip', 'queue', 'Data'], ['reply', 'form', 'Data'],
    ['reply', 'owner', 'Data'], ['users', 'query', 'Data'],
  ];
  const paths = routeGrid([2, 1, 0].flatMap(stage => stages[stage].map(id => [id, stage])), edges);
  assertSeparateTracks(paths, edges, 5);
  assert.ok(paths.filter(points => points.length === 2).length >= 12);
  assert.ok(paths.reduce((sum, points) => sum + points.length - 2, 0) <= 12);
});

test('a long transfer leaves adjacent vertical read and write arrows straight in either direction', () => {
  for (const reversed of [false, true]) {
    const nodes = ['plan', 'fold', 'day'].map((id, row) => [id, 1, reversed ? 2 - row : row]);
    const edges = [['plan', 'day', '已确认本地计划'], ['fold', 'day', '此前任务摘要'], ['day', 'fold', '校验后更新任务']]
      .map(([from, to, label]) => reversed ? [to, from, label] : [from, to, label]);
    const paths = routeGrid(nodes, edges);
    assertSeparateTracks(paths, edges, 0);
    assert.deepEqual(paths.map(points => points.length), [4, 2, 2]);
    assert.ok(Math.abs(paths[1][0][0] - paths[2][0][0]) >= 12);
  }
});

test('a long transfer with a specified face keeps its side next to two short vertical arrows', () => {
  const [outer] = routeGrid([['plan', 1, 0], ['fold', 1, 1], ['day', 1, 2]], [
    ['plan', 'day', '已确认本地计划', { fromSide: 'right', toSide: 'right' }],
    ['fold', 'day', '此前任务摘要'], ['day', 'fold', '校验后更新任务'],
  ]);
  assert.ok(outer[1][0] > outer[0][0] && outer.at(-2)[0] > outer.at(-1)[0]);
});

test('an intervening card separates the two directions of a vertical round trip', () => {
  const edges = [['terminal', 'bus', 'PTY 输出块'], ['bus', 'mirror', '订阅输出块'],
    ['runner', 'team', '步骤派单'], ['team', 'runner', '步骤汇报']];
  const [input, output, request, reply] = routeGrid(
    [['terminal', 1, 2], ['bus', 2, 2], ['runner', 2, 1], ['team', 2, 3], ['mirror', 3, 2]],
    edges, ['User', 'Session', 'Runtime', 'Display']);
  assertSeparateTracks([request, reply], edges.slice(2));
  for (const line of [input, output]) assert.equal(line.length, 2);
  const rails = [request, reply].map(points => points.find(([x, y], i) => points[i + 1]?.[0] === x
    && (y - input[0][1]) * (points[i + 1][1] - input[0][1]) < 0)?.[0]).sort((a, b) => a - b);
  assert.ok(rails[0] < input.at(-1)[0] && rails[1] > output[0][0]);
});

test('a reply in a crowded fan can slide a single elbow without moving the direct middle inlet', () => {
  const edges = [['client', 'store', 'Rows'], ['job', 'store', 'Report'],
    ['store', 'job', 'Token'], ['store', 'audit', 'Report']];
  const paths = routeGrid([['audit', 0, 2], ['client', 0, 1], ['job', 0, 0], ['store', 1, 1]], edges);
  assert.equal(paths[0].length, 2);
  assertSeparateTracks(paths, edges);
  assert.ok(Math.abs(paths[1][1][0] - paths[2][1][0]) >= 8);
});

test('splitting a reply keeps the corners of neighbouring short and long paths distinct', () => {
  const paths = routeGrid([
    ['api', 1, 2], ['seed', 0, 2], ['load', 1, 0], ['report', 2, 3], ['auth', 2, 1],
    ['sync', 0, 3], ['log', 2, 2], ['events', 1, 3], ['read', 0, 1], ['edit', 1, 1],
  ], [
    ['log', 'api', 'Status', { labelDx: 0 }], ['api', 'log', 'Logs'], ['auth', 'api', 'Pass'],
    ['log', 'events', 'Feed'], ['api', 'auth', 'Data'], ['edit', 'events', 'Push'],
    ['api', 'load', 'Read'], ['seed', 'sync', 'Keys'], ['report', 'read', 'Audit'],
  ]);
  for (const [x, y] of paths[3].slice(1, -1)) {
    for (const [u, v] of paths[8].slice(1, -1)) assert.ok(Math.hypot(x - u, y - v) >= 4);
  }
});

test('a fan with coincident vertical shafts separates its elbows in reading order', () => {
  const [outer, inner, incoming] = routeGrid(
    [['feed', 0, 2], ['db', 1, 0], ['store', 1, 1], ['job', 0, 1], ['cache', 1, 2]],
    [['feed', 'db', 'Rows'], ['feed', 'store', 'Feed'], ['job', 'db', 'Data'], ['feed', 'cache', 'Items']],
  );
  for (const points of [outer, inner, incoming]) {
    assert.equal(points.length, 4);
    assert.equal(points[1][0], points[2][0]);
  }
  assert.ok(incoming[1][0] < outer[1][0] && outer[1][0] < inner[1][0]);
});

for (const [name, pin] of [['without a crossing', {}], ['with a source side pin', { fromSide: 'right' }],
  ['with a target side pin', { toSide: 'left' }],
  ['with an explicit zero label offset', { labelDx: 0 }]]) {
  test(`a stage-skipping flow remains readable ${name}`, async t => {
    const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
    Object.assign(diagram.flows.find(flow => flow.from === 'store' && flow.to === 'serve'), pin);
    const env = { ...process.env, ARCHIFY_QUALITY_PROFILE: 'showcase' };
    const result = await render(diagram, env);
    t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(routes(result.html).length >= diagram.flows.length);
    const lookup = routes(result.html).find(route => route.from === 'store' && route.to === 'serve');
    const length = lookup.points.slice(1).reduce((total, point, index) => total
      + Math.abs(point[0] - lookup.points[index][0]) + Math.abs(point[1] - lookup.points[index][1]), 0);
    const direct = Math.abs(lookup.points.at(-1)[0] - lookup.points[0][0])
      + Math.abs(lookup.points.at(-1)[1] - lookup.points[0][1]);
    assert.ok(length <= direct * 1.35, `lookup detour is ${length / direct} times its direct distance`);
    assert.ok(lookup.points.length <= 4, 'lookup should not take a four-bend perimeter detour');
    const checked = checkRenderOutputHtml(result.html);
    assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(({ ok }) => !ok)));
    const metrics = checked.composition.metrics;
    assert.equal(metrics.properCrossings, 0);
    if (pin.fromSide || pin.toSide) {
      const from = pin.fromSide !== undefined;
      const nodeId = from ? lookup.from : lookup.to;
      const { x, width } = nodeBox(result.html, nodeId);
      assert.equal(lookup.points.at(from ? 0 : -1)[0], x + (from ? width : 0),
        `the lookup uses the authored ${pin.fromSide || pin.toSide} side of ${nodeId}`);
    } else if (pin.labelDx === 0) {
      const label = result.html.match(/<text\b[^>]*>online lookup<\/text>/);
      assert.ok(label, 'the lookup label is drawn');
      const { x, y } = attrs(label[0]);
      const [a, b] = lookup.points.slice(lookup.points.length === 2 ? 0 : 1);
      const baseY = lookup.points.length === 2 ? a[1] : (a[1] + b[1]) / 2;
      assert.deepEqual([Number(x), Number(y)], [(a[0] + b[0]) / 2, baseY - 10],
        'the lookup keeps the authored zero-offset label anchor');
    } else {
      assert.equal(metrics.resolvedCrossovers, 0, 'the automatic choice fits a clear short route');
      const [start, lowerStart, lowerEnd, end] = lookup.points;
      assert.equal(start[0], lowerStart[0]);
      assert.equal(end[0], lowerEnd[0]);
      assert.equal(lowerStart[1], lowerEnd[1]);
      assert.ok(lowerStart[1] > Math.max(start[1], end[1]), 'the route leaves and enters from below');
    }
    assert.equal(properCrossings(result.html).length, metrics.resolvedCrossovers);
    if (Object.keys(pin).length === 0) {
      const validation = await runCliInProcess(['validate', 'dataflow', result.input, '--quality', 'showcase', '--json']);
      assert.equal(validation.status, 0, validation.stdout + validation.stderr);
    }
  });
}

test('a distant foreign pinned label still allows a crossing-free lookup bypass', async t => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const accounts = diagram.flows.find(flow => flow.label === 'accounts');
  accounts.labelAt = [165, 440];
  const result = await render(diagram);
  t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const checked = checkRenderOutputHtml(result.html);
  assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(({ ok }) => !ok)));
  const metrics = checked.composition.metrics;
  assert.equal(metrics.properCrossings, 0);
  assert.equal(metrics.resolvedCrossovers, 0);
  const label = result.html.match(/<text\b[^>]*>accounts<\/text>/);
  assert.ok(label, 'the accounts label is drawn');
  const { x, y } = attrs(label[0]);
  assert.deepEqual([Number(x), Number(y)], accounts.labelAt);
});

test('a lookup bypass cannot cross an authored straight run at a redundant waypoint', async t => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  diagram.nodes.push({ id: 'archive', type: 'database', label: 'Archive', stage: 0, row: 4 });
  const waypoint = [530, 552];
  diagram.flows.push({
    from: 'registry', to: 'archive', label: 'archive', labelSegment: 2,
    fromSide: 'bottom', toSide: 'right', via: [waypoint, [530, 613]],
  });
  const result = await render(diagram);
  t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const rendered = routes(result.html);
  const pinned = rendered.find(route => route.from === 'registry' && route.to === 'archive');
  const lookup = rendered.find(route => route.from === 'store' && route.to === 'serve');
  const [start, interior, turn] = pinned.points;
  assert.deepEqual(interior, waypoint);
  assert.equal(start[0], interior[0]);
  assert.equal(turn[0], interior[0]);
  assert.ok(start[1] < interior[1] && interior[1] < turn[1], 'the waypoint is inside the straight run');
  assert.ok(lookup.points.slice(1).every((end, i) => !properSegmentIntersection(
    lookup.points[i], end, start, turn,
  )), 'the lookup must avoid the pinned straight run, which cannot use a crossover halo');
});

test('automatic crossing optimization does not replace a readable port bridge with a micro jog', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Shared automatic ports', output: 'diagram.html', quality_profile: 'showcase' },
    stages: ['Input', 'Plan', 'Process', 'Assemble', 'Output'].map(label => ({ label })),
    nodes: [
      ['request', 'Request', 0, 2], ['plan', 'Plan', 1, 2],
      ['a', 'Processor A', 2, 0], ['b', 'Processor B', 2, 2],
      ['c', 'Processor C', 2, 4], ['assembly', 'Assembly', 3, 4],
      ['result', 'Result', 4, 3], ['archive', 'Archive', 4, 2],
    ].map(([id, label, stage, row]) => ({ id, label, stage, row, type: id === 'request' ? 'frontend' : 'backend' })),
    flows: [
      ['request', 'plan', 'configuration'], ['plan', 'a', 'input'],
      ['plan', 'b', 'conditional'], ['plan', 'c', 'render'],
      ['request', 'assembly', 'options'], ['plan', 'result', 'result'],
      ['request', 'archive', 'original input'],
    ].map(([from, to, label], index) => ({ id: `f${index}`, from, to, label, variant: index === 1 ? 'emphasis' : 'default' })),
  };
  for (const freeLabelSlot of [false, true]) {
    if (freeLabelSlot) {
      const labels = ['config', 'task', 'ready', 'data', 'flags', 'result', 'source'];
      diagram.flows.forEach((flow, index) => { flow.label = labels[index]; });
    }
    const result = await render(diagram);
    t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.readFileSync(result.input, 'utf8'), JSON.stringify(diagram));
    const rendered = routes(result.html);
    assert.deepEqual(rendered.map(({ from, to }) => [from, to]),
      diagram.flows.map(({ from, to }) => [from, to]));
    for (const node of diagram.nodes) assert.ok(result.html.includes(`id="node-${node.id}"`));
    for (const flow of diagram.flows) assert.ok(result.html.includes(flow.label));
    if (freeLabelSlot) {
      const target = rendered.find(route => route.from === 'plan' && route.to === 'b');
      assert.ok(target.points.every(([, y]) => Math.abs(y - target.points[0][1]) < 0.0001),
        'a free endpoint should align when its straight route and label both fit');
    }
  }
});

test('ordinary routing treats a straight-through authored via as the interior of its line', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Independent routes', output: 'routes.html', quality_profile: 'showcase' },
    stages: ['First', 'Middle', 'Last'].map(label => ({ label })),
    nodes: [['a', 0, 1], ['b', 2, 1], ['c', 1, 0], ['d', 1, 2]]
      .map(([id, stage, row]) => ({ id, type: 'backend', label: id.toUpperCase(), stage, row })),
    flows: [
      { id: 'across', from: 'a', to: 'b', label: 'Across', via: [[315, 271]] },
      { id: 'down', from: 'c', to: 'd', label: 'Down' },
    ],
  };
  const automatic = await render(diagram);
  t.after(() => fs.rmSync(path.dirname(automatic.input), { recursive: true, force: true }));
  assert.equal(automatic.status, 0, automatic.stdout + automatic.stderr);
  const [across, down] = routes(automatic.html);
  assert.deepEqual(across.points.slice(1, -1), diagram.flows[0].via);
  const [start, end] = [across.points[0], across.points.at(-1)];
  assert.ok(down.points.slice(1).every((point, index) =>
    !properSegmentIntersection(start, end, down.points[index], point)),
  'the automatic flow detours around the authored straight run');

  diagram.flows[1].route = 'straight';
  const authored = await render(diagram);
  t.after(() => fs.rmSync(path.dirname(authored.input), { recursive: true, force: true }));
  assert.notEqual(authored.status, 0);
  assert.match(authored.stderr, /composition\/proper-crossing[^\n]*at \[315, 271\]/);

  diagram.meta.quality_profile = 'standard';
  diagram.flows[1].labelAt = [315, 201];
  const standard = await render(diagram);
  t.after(() => fs.rmSync(path.dirname(standard.input), { recursive: true, force: true }));
  assert.equal(standard.status, 0, standard.stdout + standard.stderr);
  const checked = checkRenderOutputHtml(standard.html);
  assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(({ ok }) => !ok)));
  assert.equal(checked.composition.metrics.properCrossings, 1);
});

test('a pinned dataflow route keeps its geometry and its crossing diagnostic', async () => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  for (const flow of diagram.flows) flow.route = 'auto';
  diagram.flows.find((flow) => flow.from === 'store' && flow.to === 'serve').route = 'straight';
  diagram.flows.find((flow) => flow.from === 'train' && flow.to === 'registry').route = 'straight';
  const result = await render(diagram);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /proper-crossing/);
});

test('retaining an automatic crossing does not merge two independent branches', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Independent branches', quality_profile: 'showcase', output: 'branches.html' },
    stages: ['Inputs', 'Branches', 'Output'].map(label => ({ label })),
    nodes: [
      ['a', 0, 0], ['b', 1, 3], ['c', 0, 1],
      ['d', 1, 4], ['e', 0, 2], ['f', 2, 2],
    ].map(([id, stage, row]) => ({ id, type: 'backend', label: id.toUpperCase(), stage, row })),
    flows: [
      { from: 'a', to: 'b', label: '1' },
      { from: 'c', to: 'd', label: '2' },
      { from: 'e', to: 'f', label: '3' },
    ],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const rendered = routes(result.html);
  assert.deepEqual(rendered.map(({ from, to }) => [from, to]), diagram.flows.map(({ from, to }) => [from, to]));
  assert.deepEqual(collectAmbiguousCorridors({
    routedRelations: rendered.map(route => ({ relation: route, points: route.points })),
  }), [], 'independent branches must retain separate corridors');
});

test('a cheaper crossover cannot retain a route through intervening nodes', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Independent routes and nodes', quality_profile: 'showcase', output: 'obstacles.html' },
    stages: ['Source', 'Prepare', 'Compute', 'Store'].map(label => ({ label })),
    nodes: [
      ['a', 0, 4], ['b', 3, 2], ['c', 1, 4],
      ['d', 2, 2], ['e', 0, 3], ['f', 3, 3],
    ].map(([id, stage, row]) => ({ id, type: 'backend', label: id.toUpperCase(), stage, row })),
    flows: [
      { from: 'a', to: 'b', label: 'one' },
      { from: 'e', to: 'f', label: 'two' },
    ],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(routes(result.html).map(({ from, to }) => [from, to]),
    diagram.flows.map(({ from, to }) => [from, to]));
  const checked = checkRenderOutputHtml(result.html);
  assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(({ ok }) => !ok)));
});

test('automatic independent branches keep separate corridors even without a proper crossing', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Parallel branches', quality_profile: 'showcase', output: 'parallel.html' },
    stages: ['Source', 'Destination'].map(label => ({ label })),
    nodes: [['a', 0, 0], ['b', 1, 3], ['c', 0, 1], ['d', 1, 4]]
      .map(([id, stage, row]) => ({ id, type: 'backend', label: id.toUpperCase(), stage, row })),
    flows: [{ from: 'a', to: 'b', label: 'one' }, { from: 'c', to: 'd', label: 'two' }],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(collectAmbiguousCorridors({
    routedRelations: routes(result.html).map(route => ({ relation: route, points: route.points })),
  }), []);
});

for (const vertical of [false, true]) {
  test(`automatic ${vertical ? 'vertical' : 'horizontal'} routes avoid an intervening node without a perimeter excursion`, async () => {
    const diagram = {
      schema_version: 1, diagram_type: 'dataflow',
      meta: { title: 'Skip a stage or row', quality_profile: 'showcase', output: 'skip.html' },
      stages: ['Source', 'Middle', 'Destination'].map(label => ({ label })),
      nodes: ['source', 'middle', 'destination'].map((id, index) => ({
        id, type: 'backend', label: id, stage: vertical ? 0 : index, row: vertical ? index : 0,
      })),
      flows: [{ from: 'source', to: 'destination', label: 'skip' }],
    };
    const result = await render(diagram);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const [route] = routes(result.html);
    const distance = route.points.slice(1).reduce((sum, point, index) => sum
      + Math.abs(point[0] - route.points[index][0]) + Math.abs(point[1] - route.points[index][1]), 0);
    const direct = Math.abs(route.points.at(-1)[0] - route.points[0][0])
      + Math.abs(route.points.at(-1)[1] - route.points[0][1]);
    assert.ok(distance < direct * 2.1, 'a local obstacle should only need a local detour');
    assert.ok(route.points.length <= 6, 'a single obstacle needs at most four bends');
    const checked = checkRenderOutputHtml(result.html);
    assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(({ ok }) => !ok)));

    diagram.flows[0].route = 'straight';
    const pinned = await render(diagram);
    assert.notEqual(pinned.status, 0, 'explicit straight route must not be silently changed');
    assert.match(pinned.stdout + pinned.stderr, /edge-through-node/);
  });
}

test('two automatic arrivals on one side of a tall node keep at least 16px between their ports', async () => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const arrivals = routes(result.html).filter((route) => route.to === 'fe').map((route) => route.points.at(-1));
  assert.ok(arrivals.length >= 2, `expected at least two arrivals into fe, got ${arrivals.length}`);
  const ys = arrivals.map((point) => point[1]).sort((a, b) => a - b);
  for (let index = 1; index < ys.length; index += 1) {
    assert.ok(ys[index] - ys[index - 1] >= 16, `ports ${ys[index - 1]} and ${ys[index]} are only ${ys[index] - ys[index - 1]}px apart`);
  }
});

test('overlapping obstructed presets can be repaired without blocking each other', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Interleaved skips', quality_profile: 'showcase', output: 'skips.html' },
    stages: ['Prepare', 'Output'].map(label => ({ label })),
    nodes: ['a', 'b', 'c', 'd'].map((id, row) => ({
      id, type: 'backend', label: id.toUpperCase(), stage: 0, row,
    })),
    flows: [{ from: 'a', to: 'c', label: 'one' }, { from: 'b', to: 'd', label: 'two' }],
  };
  for (const flows of [diagram.flows, [...diagram.flows].reverse()]) {
    const result = await render({ ...diagram, flows });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(routes(result.html).map(({ from, to }) => [from, to]),
      flows.map(({ from, to }) => [from, to]));
    const checked = checkRenderOutputHtml(result.html);
    assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(({ ok }) => !ok)));
  }
  diagram.flows[0].route = 'straight';
  const pinned = await render(diagram);
  assert.notEqual(pinned.status, 0, 'an obstructed authored route must remain authoritative');
  assert.match(pinned.stdout + pinned.stderr, /edge-through-node/);
});

test('automatic detours cross stage frames without following their borders', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Stage corridors', quality_profile: 'showcase', output: 'borders.html' },
    stages: ['Input', 'Prepare', 'Compute', 'Store'].map(label => ({ label })),
    nodes: [
      ['a', 1, 0], ['b', 1, 3], ['c', 2, 0], ['d', 2, 1],
      ['e', 2, 3], ['f', 3, 0], ['g', 3, 3],
    ].map(([id, stage, row]) => ({ id, type: 'backend', label: id.toUpperCase(), stage, row,
      ...(id === 'd' ? { sublabel: 'a'.repeat(27) } : {}),
    })),
    flows: [{ from: 'a', to: 'f', label: 'one' }, { from: 'b', to: 'g', label: 'two' }],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(routes(result.html).map(({ from, to }) => [from, to]),
    diagram.flows.map(({ from, to }) => [from, to]));
  const checked = checkRenderOutputHtml(result.html);
  assert.equal(checked.ok, true, JSON.stringify(checked.checks.filter(({ ok }) => !ok)));
});

test('omitted rows align independent branches while explicit rows and flow pins stay authoritative', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Two independent branches', output: 'branches.html', quality_profile: 'showcase' },
    stages: ['Input', 'Worker', 'Output'].map(label => ({ label })),
    nodes: [['a', 0, 0], ['b', 0, 2], ['y', 1], ['idle', 1, 1], ['x', 1], ['c', 2, 0], ['d', 2, 2]]
      .map(([id, stage, row]) => ({ id, stage, row, type: 'backend', label: id })),
    flows: [['a', 'x'], ['b', 'y'], ['x', 'c'], ['y', 'd']]
      .map(([from, to]) => ({ from, to, label: from + to, route: 'auto' })),
  };
  async function draw(input) {
    const result = await render(input);
    t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
    assert.equal(result.status, 0, result.stderr);
    return result.html;
  }
  const declared = { ...diagram, nodes: diagram.nodes.map(node => ({
    ...node, row: node.row ?? (node.id === 'y' ? 0 : 2),
  })) };
  const explicit = await draw(declared);
  const automatic = await draw(diagram);
  assert.ok(nodeBox(automatic, 'x').y < nodeBox(automatic, 'y').y);
  for (const node of diagram.nodes.filter(node => node.row !== undefined)) {
    assert.deepEqual(nodeBox(automatic, node.id), nodeBox(explicit, node.id));
  }
  assert.deepEqual(properCrossings(automatic), []);
  const branches = routes(automatic);
  assert.deepEqual(branches.map(({ from, to }) => [from, to]),
    diagram.flows.map(({ from, to }) => [from, to]));
  for (const { from, to, points } of branches) {
    assert.equal(points.length, 2, `${from} → ${to} stays straight`);
    assert.equal(points[0][1], points[1][1], `${from} → ${to} stays horizontal`);
  }

  // An authored label offset keeps the declaration-order rows.
  diagram.flows[0].labelDx = 0;
  const pinned = await draw(diagram);
  assert.ok(nodeBox(pinned, 'y').y < nodeBox(pinned, 'x').y);
  for (const node of diagram.nodes) assert.deepEqual(nodeBox(pinned, node.id), nodeBox(explicit, node.id));
});

test('automatic placement skips a row blocked by a taller pinned node', async t => {
  const result = await render({
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Tall input', output: 'tall.html', quality_profile: 'showcase' },
    stages: [{ label: 'Prepare' }, { label: 'Finish' }],
    nodes: [
      { id: 'tall', type: 'backend', label: 'Tall', stage: 0, row: 0, height: 150 },
      { id: 'next', type: 'backend', label: 'Next', stage: 0 },
    ],
    flows: [],
  });
  t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
  assert.equal(result.status, 0, result.stderr);
  const tall = nodeBox(result.html, 'tall');
  const next = nodeBox(result.html, 'next');
  assert.equal(tall.y, 128);
  assert.equal(tall.height, 150);
  assert.equal(next.y, 356, 'the automatic node uses row 2');
  assert.ok(next.y - (tall.y + tall.height) >= 10);
});

for (const { name, nodes, expected, viewBox } of [
  {
    name: 'backtracks before declaring a stage full',
    nodes: [{ id: 'short' }, { id: 'tall', height: 180 }, { id: 'pin2', row: 2 }, { id: 'pin4', row: 4 }],
    expected: { short: 470, tall: 128, pin2: 356, pin4: 584 },
  },
  {
    name: 'skips a row above the readable area',
    nodes: [{ id: 'offset', yOffset: -65 }, { id: 'pin', stage: 1, row: 0 }],
    expected: { offset: 177, pin: 128 },
  },
  {
    name: 'clears a pinned node in another stage',
    nodes: [{ id: 'pin', row: 0 }, { id: 'wide', stage: 1, width: 320 }],
    expected: { pin: 128, wide: 242 },
  },
  {
    name: 'backtracks to fit an authored canvas height',
    nodes: [{ id: 'short' }, { id: 'tall', height: 100 }],
    expected: { short: 242, tall: 128 },
    viewBox: [480, 400],
  },
]) {
  test(`automatic placement ${name}`, async t => {
    const result = await render({
      schema_version: 1, diagram_type: 'dataflow',
      meta: { title: 'Automatic placement', output: 'rows.html', quality_profile: 'showcase', viewBox },
      stages: [{ label: 'Prepare' }, { label: 'Finish' }],
      nodes: nodes.map(node => ({ type: 'backend', stage: 0, label: node.id, ...node })),
      flows: [],
    });
    t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
    assert.equal(result.status, 0, result.stderr);
    for (const [id, y] of Object.entries(expected)) assert.equal(nodeBox(result.html, id).y, y, id);
  });
}

test('automatic row swaps preserve clearance from pinned and movable nodes', async t => {
  for (const fixed of [false, true]) {
    for (const yOffset of [5, 4]) {
      const nodes = [
        { id: 'a', stage: 0, row: 0 },
        { id: 'b', stage: 0, row: fixed ? 2 : 1 },
        { id: 'short', stage: 1 },
        ...(fixed ? [{ id: 'pinned', stage: 1, row: 1 }] : []),
        { id: 'tall', stage: 1, height: 100, yOffset },
      ];
      const result = await render({
        schema_version: 1, diagram_type: 'dataflow',
        meta: { title: 'Row swaps', output: 'swaps.html', quality_profile: 'showcase' },
        stages: [{ label: 'Input' }, { label: 'Output' }],
        nodes: nodes.map(node => ({ type: 'backend', label: node.id, ...node })),
        flows: [{ from: 'a', to: 'tall', label: 'A' }, { from: 'b', to: 'short', label: 'B' }],
      });
      t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
      assert.equal(result.status, 0, result.stderr);
      assert.equal(nodeBox(result.html, 'a').y, 128);
      assert.equal(nodeBox(result.html, 'b').y, fixed ? 356 : 242);
      if (fixed) assert.equal(nodeBox(result.html, 'pinned').y, 242);
      if (!fixed && yOffset === 5) {
        assert.ok(nodeBox(result.html, 'tall').y < nodeBox(result.html, 'short').y,
          'the branches can align using a different pair of rows');
      }
      const output = nodes.filter(node => node.stage === 1).map(node => nodeBox(result.html, node.id))
        .sort((a, b) => a.y - b.y);
      for (let i = 1; i < output.length; i++) {
        assert.ok(output[i].y - (output[i - 1].y + output[i - 1].height) >= 10);
      }
    }
  }
});

test('an overfull automatic stage identifies the node without an available row', async t => {
  const nodes = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `prepare${i}`, stage: 0 })),
    ...Array.from({ length: 6 }, (_, i) => ({ id: `n${i}`, stage: 1 })),
    { id: 'later', stage: 0 },
  ].map(node => ({ type: 'backend', label: 'Node', ...node }));
  const result = await render({
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Full stage', output: 'full.html', quality_profile: 'showcase' },
    stages: [{ label: 'Prepare' }, { label: 'Finish' }],
    nodes,
    flows: [],
  });
  t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /No free row for node "n5" in stage 1/);
  const validation = await runCliInProcess(['validate', 'dataflow', result.input, '--json']);
  assert.notEqual(validation.status, 0);
  const { diagnostics } = JSON.parse(validation.stdout);
  const capacity = diagnostics.find(diagnostic => diagnostic.code === 'dataflow/stage-capacity');
  assert.ok(capacity, JSON.stringify(diagnostics));
  assert.deepEqual(capacity.subject, { diagramType: 'dataflow', path: '/nodes/10', nodeId: 'n5' });
  assert.equal(capacity.evidence.stage, 1);
  assert.deepEqual(capacity.evidence.occupiedRows, [0, 1, 2, 3, 4]);
  assert.deepEqual(capacity.evidence.candidateRows.map(row => row.occupiedBy), [['n0'], ['n1'], ['n2'], ['n3'], ['n4']]);
  assert.ok(capacity.supportedFixes.some(fix => /move.*n5.*stage/i.test(fix)));
});

test('a duplicate Dataflow row offers an exact edit only if its routes also validate', async t => {
  const dataflow = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Meter archive and usage table', output: 'meters.html' },
    stages: ['Produce', 'Ingest', 'Store'].map(label => ({ label })),
    nodes: [
      { id: 'meter', type: 'backend', label: 'Meter', stage: 0, row: 0 },
      { id: 'collector', type: 'backend', label: 'Collector', stage: 1, row: 0 },
      { id: 'usage', type: 'database', label: 'Usage table', stage: 2, row: 0 },
      { id: 'archive', type: 'database', label: 'Reading archive', stage: 2, row: 0 },
    ],
    flows: [
      { from: 'meter', to: 'collector', label: 'readings' },
      { from: 'collector', to: 'usage', label: 'usage totals' },
      { from: 'collector', to: 'archive', label: 'raw records' },
    ],
  };
  const { input } = await render(dataflow);
  t.after(() => fs.rmSync(path.dirname(input), { recursive: true, force: true }));
  async function validate(document) {
    fs.writeFileSync(input, JSON.stringify(document));
    const result = await runCliInProcess(['validate', 'dataflow', input, '--quality', 'showcase', '--json']);
    return JSON.parse(result.stdout);
  }
  const rejected = await validate(dataflow);
  assert.equal(rejected.ok, false);
  const diagnosis = rejected.diagnostics.find(d => d.code === 'dataflow/node-overlap');
  assert.deepEqual(diagnosis?.subject, { diagramType: 'dataflow', node: 'archive', path: '/nodes/3/row' });
  const match = diagnosis.supportedFixes[0].match(/^set \/nodes\/3\/row to verified row (\d+)$/);
  assert.ok(match, JSON.stringify(diagnosis));
  const repaired = structuredClone(dataflow);
  repaired.nodes[3].row = Number(match[1]);
  assert.equal((await validate(repaired)).ok, true, 'the emitted row clears both node and route failures');

  dataflow.meta.viewBox = [725, 485];
  const couldNotRepair = await validate(dataflow);
  const pinned = couldNotRepair.diagnostics.find(d => d.code === 'dataflow/node-overlap');
  assert.deepEqual(pinned?.supportedFixes, [], 'the fixed canvas prevents any standalone row repair from passing');
});

test('an isolated Dataflow overlap can be fixed by moving the first node', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    meta: { viewBox: [800, 395] },
    stages: [{ label: 'Prepare' }, { label: 'Finish' }],
    nodes: [
      { id: 'short', type: 'backend', label: 'Short', stage: 0, row: 0 },
      { id: 'tall', type: 'backend', label: 'Tall', stage: 0, row: 0, height: 100 },
    ],
    flows: [],
  };
  const issue = failedDiagnostic(await validate(diagram), 'dataflow/node-overlap');
  assert.deepEqual(issue.subject, { diagramType: 'dataflow', node: 'short', path: '/nodes/0/row' });
  assert.equal(issue.evidence.otherId, 'tall');
  assert.equal(issue.evidence.stage, 0);
  assert.equal(issue.evidence.row, 0);
  assert.match(issue.message, /Node "short" can move/);
  const edit = issue.supportedFixes[0]?.match(/^set \/nodes\/0\/row to verified row (\d+)$/);
  assert.ok(edit, JSON.stringify(issue));
  diagram.nodes[0].row = Number(edit[1]);
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('moving one tall Dataflow node repairs both of its overlaps', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages: [{ label: 'Prepare' }, { label: 'Finish' }],
    nodes: [
      { id: 'tall', type: 'backend', label: 'Tall', stage: 0, row: 0, height: 190 },
      { id: 'first', type: 'backend', label: 'First', stage: 0, row: 0 },
      { id: 'second', type: 'backend', label: 'Second', stage: 0, row: 1 },
    ],
    flows: [],
  };
  const result = await validate(diagram);
  assert.equal(result.ok, false);
  const overlaps = result.diagnostics.filter(({ code }) => code === 'dataflow/node-overlap');
  assert.equal(overlaps.length, 2, JSON.stringify(result.diagnostics));
  const { subject, supportedFixes } = overlaps[0];
  assert.deepEqual(subject, { diagramType: 'dataflow', node: 'tall', path: '/nodes/0/row' });
  assert.equal(supportedFixes.length, 1);
  const edit = supportedFixes[0].match(/^set \/nodes\/0\/row to verified row (\d+)$/);
  assert.ok(edit, JSON.stringify(overlaps[0]));
  for (const overlap of overlaps) {
    assert.deepEqual(overlap.subject, subject);
    assert.deepEqual(overlap.supportedFixes, supportedFixes);
  }
  const [, row] = edit;
  diagram.nodes[0].row = Number(row);
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('independent Dataflow overlaps get one showcase row patch and keep standard guidance', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    stages: [{ label: 'Prepare' }, { label: 'Finish' }],
    nodes: [
      { id: 'prepare-task', type: 'backend', label: 'Task', stage: 0, row: 0 },
      { id: 'prepare-review', type: 'backend', label: 'Review', stage: 0, row: 0 },
      { id: 'finish-task', type: 'backend', label: 'Task', stage: 1, row: 0 },
      { id: 'finish-review', type: 'backend', label: 'Review', stage: 1, row: 0 },
    ],
    flows: [],
  };
  const original = await validate(diagram, 'standard');
  assert.equal(original.ok, false);
  const overlaps = original.diagnostics.filter(({ code }) => code === 'dataflow/node-overlap');
  assert.deepEqual(overlaps.map(({ evidence }) => evidence.stage).sort(), [0, 1]);
  for (const overlap of overlaps) {
    assert.deepEqual(overlap.supportedFixes, []);
    assert.match(overlap.message, /stage\/row|yOffset/);
    assert.match(overlap.message, /revalidate/i);
  }

  const showcaseResult = await validate(diagram);
  assert.equal(showcaseResult.ok, false);
  const repairs = showcaseResult.diagnostics.flatMap(({ evidence }) => evidence.verifiedRepair ?? []);
  assert.equal(repairs.length, 1);
  assert.equal(repairs[0].kind, 'optional-stage-row-placement');
  const changedStages = new Set();
  for (const { op, path, value } of repairs[0].changes) {
    const match = path.match(/^\/nodes\/(\d+)\/row$/);
    assert.ok(match, path);
    assert.equal(op, 'replace');
    const node = diagram.nodes[Number(match[1])];
    changedStages.add(node.stage);
    node.row = value;
  }
  assert.deepEqual([...changedStages].sort(), [0, 1]);
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('a Dataflow row repair keeps a pinned label beside its flow', async t => {
  const validate = fastShowcase(t, 'dataflow');
  const diagram = {
    meta: { viewBox: [800, 475] },
    stages: ['A', 'B', 'C'].map(label => ({ label })),
    nodes: ['a', 'b', 'c'].map((id, index) => ({ id, type: 'backend', label: id, stage: index === 2 ? 2 : 0, row: 0 })),
    // The label is 22px from b -> c, within Dataflow's 36px proximity limit.
    flows: [{ from: 'b', to: 'c', label: 'audit', labelAt: [205, 130] }],
  };
  const issue = failedDiagnostic(await validate(diagram), 'dataflow/node-overlap');
  assert.equal(issue.subject.node, 'a');
  assert.deepEqual(issue.supportedFixes, ['set /nodes/0/row to verified row 1']);
  diagram.nodes[0].row = 1;
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('CLI validate, deliver and finalize retain the overlap receipt for 540 co-located Dataflow nodes', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dataflow-dense-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'candidate.json');
  const nodes = Array.from({ length: 540 }, (_, index) => ({
    id: `node-${index}`, type: 'backend', label: 'Task', stage: 0, row: 0,
  }));
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Dense placement', output: 'diagram.html' },
    stages: [{ label: 'Prepare' }, { label: 'Finish' }], nodes, flows: [],
  }));
  const totalOverlaps = nodes.length * (nodes.length - 1) / 2;
  const summaryEvidence = { totalOverlaps, omittedOverlapPairs: totalOverlaps - 256 };
  for (const command of ['validate', 'deliver', 'finalize']) {
    const output = command === 'validate' ? [] : [`${command}.html`];
    const flags = command === 'finalize' ? ['--no-update-notice'] : [];
    const result = spawnSync(process.execPath,
      [cli, command, 'dataflow', input, ...output, '--quality', 'standard', '--json', ...flags],
      { cwd: directory, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.ok(Buffer.byteLength(result.stdout) < 1024 * 1024, `${command} stdout fits within 1 MiB`);
    const receipt = JSON.parse(result.stdout);
    failedDiagnostic(receipt, 'dataflow/node-overlap');
    assert.deepEqual(failedDiagnostic(receipt, 'dataflow/node-overlap-summary').evidence, summaryEvidence);
    let diagnostics = receipt.diagnostics;
    if (command === 'finalize') {
      assert.equal(receipt.failedStage, 'validate');
      const full = JSON.parse(fs.readFileSync(receipt.evidence.receipt, 'utf8'));
      diagnostics = full.stages.validate.receipt.diagnostics;
    }
    assert.equal(diagnostics.length, 257, command);
    const pairs = diagnostics.filter(({ code }) => code === 'dataflow/node-overlap');
    assert.equal(pairs.length, 256, command);
    assert.deepEqual(pairs[0].subject, { diagramType: 'dataflow', node: 'node-1', path: '/nodes/1/row' });
    assert.equal(pairs[0].evidence.otherId, 'node-0');
    assert.ok(pairs.every(({ supportedFixes }) => supportedFixes.length === 0), command);
    assert.deepEqual(diagnostics.at(-1).evidence, summaryEvidence);
  }
});
