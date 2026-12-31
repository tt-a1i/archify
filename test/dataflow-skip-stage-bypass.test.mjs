import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDataflow } from '../archify/renderers/dataflow/dataflow-compiler.mjs';
import { normalizeRoutePoints, properSegmentIntersection } from '../archify/renderers/shared/geometry.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';

function extractEdges(svg) {
  return layoutReportFromSvg(svg, 'dataflow').edges.map(edge => ({
    ...edge,
    points: normalizeRoutePoints(edge.points),
  }));
}

function extractNodeBoxes(svg) {
  const boxes = new Map();
  for (const node of layoutReportFromSvg(svg, 'dataflow').nodes) {
    boxes.set(node.id, node);
  }
  return boxes;
}

function countCrossings(edges) {
  let count = 0;
  for (let i = 0; i < edges.length; i += 1) {
    for (let j = i + 1; j < edges.length; j += 1) {
      const a = edges[i].points, b = edges[j].points;
      for (let p = 0; p < a.length - 1; p += 1) {
        for (let q = 0; q < b.length - 1; q += 1) {
          if (properSegmentIntersection(a[p], a[p + 1], b[q], b[q + 1])) count += 1;
        }
      }
    }
  }
  return count;
}

function manhattanStretch(points) {
  let dist = 0;
  for (let i = 1; i < points.length; i += 1) {
    dist += Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1]);
  }
  const direct = Math.abs(points.at(-1)[0] - points[0][0]) + Math.abs(points.at(-1)[1] - points[0][1]);
  return direct > 0 ? dist / direct : Infinity;
}

function downwardSkipDiagram() {
  return {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Downward skip crossing', output: 'd.html', quality_profile: 'standard', viewBox: [1180, 620] },
    stages: [{ label: 'S0' }, { label: 'S1' }, { label: 'S2' }, { label: 'S3' }, { label: 'S4' }],
    nodes: [
      { id: 'in', type: 'backend', label: 'In', stage: 0, row: 1 },
      { id: 'bus', type: 'messagebus', label: 'Bus', stage: 1, row: 1 },
      { id: 'worker', type: 'backend', label: 'Worker', stage: 2, row: 1 },
      { id: 'r1', type: 'messagebus', label: 'R1', stage: 3, row: 0 },
      { id: 'r2', type: 'messagebus', label: 'R2', stage: 3, row: 2 },
      { id: 'sink', type: 'database', label: 'Sink', stage: 4, row: 2 },
    ],
    flows: [
      { from: 'in', to: 'bus', label: 'emit', variant: 'emphasis' },
      { from: 'bus', to: 'worker', label: 'batch', variant: 'emphasis' },
      { from: 'worker', to: 'sink', label: 'commit', variant: 'emphasis' },
      { from: 'worker', to: 'r1', label: 'retry', variant: 'dashed' },
      { from: 'r1', to: 'r2', label: 'backoff', variant: 'security', labelAt: [745, 201] },
    ],
  };
}

function upwardSkipDiagram() {
  return {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Upward skip crossing', output: 'd.html', quality_profile: 'standard', viewBox: [1180, 620] },
    stages: [{ label: 'S0' }, { label: 'S1' }, { label: 'S2' }, { label: 'S3' }, { label: 'S4' }],
    nodes: [
      { id: 'src', type: 'external', label: 'Src', stage: 0, row: 0 },
      { id: 'api', type: 'frontend', label: 'API', stage: 1, row: 2 },
      { id: 'enc', type: 'cloud', label: 'Enc', stage: 2, row: 0 },
      { id: 'idx', type: 'database', label: 'Idx', stage: 2, row: 2 },
      { id: 'ret', type: 'backend', label: 'Ret', stage: 3, row: 1 },
      { id: 'out', type: 'frontend', label: 'Out', stage: 4, row: 1 },
    ],
    flows: [
      { from: 'src', to: 'enc', label: 'docs', variant: 'emphasis' },
      { from: 'enc', to: 'idx', label: 'vectors', variant: 'emphasis', labelDx: -96, labelDy: 56 },
      { from: 'api', to: 'ret', label: 'query', variant: 'emphasis' },
      { from: 'idx', to: 'ret', label: 'matches' },
      { from: 'ret', to: 'out', label: 'reply', variant: 'emphasis' },
    ],
  };
}

test('skip-stage bypass eliminates single crossing on downward pinned grid without moving nodes', () => {
  const diagram = downwardSkipDiagram();
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'standard' });
  const edges = extractEdges(svg);
  assert.equal(countCrossings(edges), 0);

  const skip = edges.find(edge => edge.from === 'worker' && edge.to === 'sink');
  assert.ok(skip, 'expected worker -> sink edge');
  assert.equal(skip.points.length - 2, 2, 'bypass must stay 2-bend');
  assert.ok(manhattanStretch(skip.points) <= 1.35, `stretch ${manhattanStretch(skip.points)} exceeds 1.35`);
  assert.ok(skip.points[1][1] > 414, 'bypass must route below row 2');

  const boxes = extractNodeBoxes(svg);
  assert.equal(boxes.get('worker').y, 242);
  assert.equal(boxes.get('r1').y, 128);
  assert.equal(boxes.get('r2').y, 356);
  assert.equal(boxes.get('sink').y, 356);
});

test('skip-stage bypass eliminates single crossing on upward pinned grid without moving nodes', () => {
  const diagram = upwardSkipDiagram();
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'standard' });
  const edges = extractEdges(svg);
  assert.equal(countCrossings(edges), 0);

  const skip = edges.find(edge => edge.from === 'api' && edge.to === 'ret');
  assert.ok(skip, 'expected api -> ret edge');
  assert.equal(skip.points.length - 2, 2, 'bypass must stay 2-bend');
  assert.ok(manhattanStretch(skip.points) <= 1.35, `stretch ${manhattanStretch(skip.points)} exceeds 1.35`);
  assert.ok(skip.points[1][1] > 414, 'bypass must route below row 2');

  const boxes = extractNodeBoxes(svg);
  assert.equal(boxes.get('api').y, 356);
  assert.equal(boxes.get('enc').y, 128);
  assert.equal(boxes.get('idx').y, 356);
  assert.equal(boxes.get('ret').y, 242);
});

test('skip-stage bypass uses unobstructed top-channel when lower rows are excluded', () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Top skip bypass', output: 'd.html', quality_profile: 'standard', viewBox: [960, 620] },
    stages: [{ label: 'S0' }, { label: 'S1' }, { label: 'S2' }],
    nodes: [
      { id: 'a', type: 'backend', label: 'A', stage: 0, row: 1 },
      { id: 't', type: 'messagebus', label: 'T', stage: 1, row: 1 },
      { id: 'b', type: 'messagebus', label: 'B', stage: 1, row: 3 },
      { id: 'c', type: 'backend', label: 'C', stage: 2, row: 2 },
    ],
    flows: [
      { from: 'a', to: 'c', label: 'skip', variant: 'emphasis' },
      { from: 't', to: 'b', label: 'vertical', variant: 'security', labelAt: [315, 315] },
    ],
  };
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'standard' });
  const edges = extractEdges(svg);
  assert.equal(countCrossings(edges), 0);
  const skip = edges.find(edge => edge.from === 'a' && edge.to === 'c');
  assert.ok(skip.points.length - 2 <= 2);
  assert.ok(manhattanStretch(skip.points) <= 1.35);
  assert.ok(skip.points[1][1] < 242, 'expected top-channel above intermediate vertical chain');
});

test('skip-stage bypass preserves pinned flow geometry', () => {
  const diagram = downwardSkipDiagram();
  const skipFlow = diagram.flows.find(flow => flow.from === 'worker' && flow.to === 'sink');
  skipFlow.fromSide = 'right';
  skipFlow.toSide = 'left';
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'standard' });
  const edges = extractEdges(svg);
  const skip = edges.find(edge => edge.from === 'worker' && edge.to === 'sink');
  assert.equal(skip.points[0][0], 586, 'pinned fromSide must stay on right face');
  assert.equal(countCrossings(edges), 1, 'pinned skip-stage flow must not be rerouted');
});

test('skip-stage bypass rejects detours that exceed the bounded stretch budget', () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Straight skip over vertical', output: 'd.html', quality_profile: 'standard', viewBox: [960, 620] },
    stages: [{ label: 'S0' }, { label: 'S1' }, { label: 'S2' }],
    nodes: [
      { id: 'a', type: 'backend', label: 'A', stage: 0, row: 1 },
      { id: 't', type: 'messagebus', label: 'T', stage: 1, row: 0 },
      { id: 'b', type: 'messagebus', label: 'B', stage: 1, row: 2 },
      { id: 'c', type: 'backend', label: 'C', stage: 2, row: 1 },
    ],
    flows: [
      { from: 'a', to: 'c', label: 'straight skip', variant: 'emphasis' },
      { from: 't', to: 'b', label: 'vertical', variant: 'security', labelAt: [315, 201] },
    ],
  };
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'standard' });
  const edges = extractEdges(svg);
  const skip = edges.find(edge => edge.from === 'a' && edge.to === 'c');
  assert.equal(skip.points.length, 2, 'straight flow whose U-detour exceeds 1.35 stretch must stay straight');
  assert.equal(countCrossings(edges), 1);
});

test('skip-stage bypass skips endpoints whose exterior faces are already occupied', () => {
  const diagram = downwardSkipDiagram();
  diagram.nodes.push(
    { id: 'below_worker', type: 'database', label: 'Cache', stage: 2, row: 2 },
    { id: 'above_worker', type: 'database', label: 'Cfg', stage: 2, row: 0 },
  );
  diagram.flows.push(
    { from: 'worker', to: 'below_worker', label: 'read', labelAt: [530, 326] },
    { from: 'above_worker', to: 'worker', label: 'cfg', labelAt: [530, 214] },
  );
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'standard' });
  const edges = extractEdges(svg);
  const skip = edges.find(edge => edge.from === 'worker' && edge.to === 'sink');
  assert.equal(skip.points[0][0], 586, 'occupied top/bottom faces must leave worker -> sink on right face');
  assert.equal(countCrossings(edges), 1);
});

test('skip-stage bypass eliminates single crossing in showcase mode with pinned rows', () => {
  const diagram = downwardSkipDiagram();
  diagram.meta.quality_profile = 'showcase';
  delete diagram.meta.viewBox;
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'showcase' });
  const edges = extractEdges(svg);
  assert.equal(countCrossings(edges), 0);
  const skip = edges.find(edge => edge.from === 'worker' && edge.to === 'sink');
  const frameBottom = Math.max(...[...svg.matchAll(/<rect [^>]*data-composition-frame-kind="stage"[^>]*>/g)]
    .map(([tag]) => Number(tag.match(/\by="([^"]+)"/)[1]) + Number(tag.match(/\bheight="([^"]+)"/)[1])));
  assert.ok(skip.points.every(([, y]) => y <= frameBottom), 'bypass channel must stay inside grown stage frames');
});

test('skip-stage bypass leaves no crossings when two independent skip-stage edges cross verticals', () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Two independent skip crossings', output: 'd.html', quality_profile: 'standard', viewBox: [1400, 620] },
    stages: [{ label: 'S0' }, { label: 'S1' }, { label: 'S2' }, { label: 'S3' }, { label: 'S4' }, { label: 'S5' }],
    nodes: [
      { id: 's0', type: 'backend', label: 'S0', stage: 0, row: 1 },
      { id: 'v1a', type: 'messagebus', label: 'V1A', stage: 1, row: 0 },
      { id: 'v1b', type: 'messagebus', label: 'V1B', stage: 1, row: 2 },
      { id: 'mid1', type: 'backend', label: 'Mid1', stage: 2, row: 2 },
      { id: 'mid2', type: 'backend', label: 'Mid2', stage: 3, row: 1 },
      { id: 'v4a', type: 'messagebus', label: 'V4A', stage: 4, row: 0 },
      { id: 'v4b', type: 'messagebus', label: 'V4B', stage: 4, row: 2 },
      { id: 'end', type: 'database', label: 'End', stage: 5, row: 2 },
    ],
    flows: [
      { from: 's0', to: 'mid1', label: 'skip1', variant: 'emphasis' },
      { from: 'v1a', to: 'v1b', label: 'vert1', variant: 'security', labelAt: [315, 201] },
      { from: 'mid2', to: 'end', label: 'skip2', variant: 'emphasis' },
      { from: 'v4a', to: 'v4b', label: 'vert2', variant: 'security', labelAt: [960, 201] },
    ],
  };
  const svg = compileDataflow({ dataflow: diagram, qualityProfile: 'standard' });
  const edges = extractEdges(svg);
  assert.equal(countCrossings(edges), 0);
  for (const [from, to] of [['s0', 'mid1'], ['mid2', 'end']]) {
    const edge = edges.find(e => e.from === from && e.to === to);
    assert.ok(edge.points.length - 2 <= 2);
    assert.ok(manhattanStretch(edge.points) <= 1.35);
  }
});
