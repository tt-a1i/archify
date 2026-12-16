import assert from 'node:assert/strict';
import test from 'node:test';
import { visualMetrics, visualRegressions } from '../scripts/replay-corpus.mjs';
import { readabilityFailure } from '../archify/renderers/shared/readability-cost.mjs';
import { bestComposition, compositionCost } from '../archify/renderers/shared/composition-choice.mjs';
import { stationLines } from '../archify/renderers/shared/wrapped-lines.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { semanticWorkflow } from '../archify/renderers/workflow/semantic-placement.mjs';

const diagram = {
  schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
  meta: { title: 'Dispatch', output: 'dispatch.html', quality_profile: 'showcase' },
  lanes: ['start', 'process', 'done'].map(id => ({ id, label: id })),
  nodes: ['start', 'process', 'done'].map(lane => ({ id: lane, lane, label: lane, type: 'backend' })),
  mainPath: ['start', 'process'],
  edges: [{ from: 'start', to: 'process', label: 'Read' }, { from: 'start', to: 'done', label: 'Cached' }],
};

test('a side branch from the entry cannot move the final lane up the page', () => {
  assert.deepEqual(semanticWorkflow(diagram).lanes, diagram.lanes);
  const reversed = '<svg viewBox="0 0 400 300">' + ['done', 'process', 'start'].map((id, i) =>
    `<rect data-composition-frame-kind="lane" x="0" y="${100 * i}" width="400" height="100"/>
    <g data-node-id="${id}"><rect x="100" y="${100 * i + 25}" width="200" height="60"/></g>`).join('') + '</svg>';
  const metrics = visualMetrics(reversed, diagram);
  assert.equal(metrics.laneErrors, 2);
  assert.equal(metrics.reversals, 1);
  assert.ok(metrics.startLag > 0.5);
  assert.equal(readabilityFailure(metrics), 'composition/reading-order');
});

test('long conditions reserve readable stations in the actual channel drawing', () => {
  const workflow = structuredClone(diagram);
  const text = '记录缓存未命中且调用方允许重新校验 / verifyTransactionAgainstCurrentState'.repeat(2);
  workflow.edges[0].label = text;
  const parts = stationLines(text);
  assert.equal(parts.join(''), text);
  assert.ok(parts.length <= 4);
  const result = compileWorkflow({ workflow, twoDimensional: true, layoutFeedback: { channels: true } });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const metrics = visualMetrics(result.svg, workflow);
  assert.equal(metrics.labels, 2);
  assert.ok(metrics.minRatio >= 2);
  assert.equal(metrics.maxLines, 4);
  assert.equal(metrics.minCard, 280);
  assert.equal(readabilityFailure(metrics), undefined);
  assert.ok(result.svg.includes('data-edge-label="' + text + '"'));
});

test('a thin mask fails replay even for two rows and no card movement', () => {
  const mask = width => visualMetrics(`<svg viewBox="0 0 400 300">
    <rect width="${width}" height="25" class="c-mask c-pill"/>
    <text font-size="8"><tspan>verify</tspan><tspan>status</tspan></text></svg>`, diagram);
  assert.deepEqual(visualRegressions(mask(100), mask(60)), ['strips']);
  assert.deepEqual(visualRegressions(mask(100), mask(100)), []);
  assert.equal(readabilityFailure(mask(48)), 'composition/edge-label-shape');
});

test('a centered stack beats a scattered grid with equal crossing counts', () => {
  const draw = (width, coords) => compositionCost(`<svg viewBox="0 0 600 600">${coords.map(([x, y], i) =>
    `<g data-node-id="${i}"><rect x="${x}" y="${y}" width="${width}" height="110"/></g>`).join('')}</svg>`,
  { diagram_type: 'workflow', nodes: [], edges: [] }, { rawCrossings: 0 });
  const compact = draw(280, [[160, 50], [160, 230], [160, 410]]);
  const scattered = draw(200, [[0, 50], [0, 200], [400, 410]]);
  assert.equal(bestComposition([scattered, compact]), compact);
  assert.equal(compact.columns, 1);
  assert.deepEqual(visualRegressions(compact, scattered), []);
});

test('an increasing rank can return to an earlier lane, but the reading axis cannot change mid-path', () => {
  const ranked = { ...diagram, mainPath: ['start', 'process', 'done'] };
  function measure(x) {
    const cards = ranked.nodes.map(({ id }, i) =>
      `<g data-node-id="${id}"><rect x="${x[i]}" y="${[0, 220, 110][i]}" width="120" height="72"/></g>`);
    return visualMetrics(`<svg viewBox="0 0 600 400">${cards.join('')}</svg>`, ranked);
  }
  const forward = measure([0, 200, 400]);
  const reversed = measure([0, 400, 200]);
  assert.equal(forward.reversals, 0);
  assert.equal(reversed.reversals, 1);
  assert.ok(visualRegressions(forward, reversed).includes('reversals'));
});

test('stage order is checked against both the frames and their contents', () => {
  const flow = { diagram_type: 'dataflow', nodes: [{ id: 'source', stage: 0 }] };
  const measure = positions => visualMetrics(`<svg viewBox="0 0 600 240">
    ${positions.map(x => `<rect data-composition-frame-kind="stage" x="${x}" y="0" width="250" height="200"/>`).join('')}
    <g data-node-id="source"><rect x="50" y="50" width="120" height="70"/></g></svg>`, flow);
  assert.deepEqual(visualRegressions(measure([0, 300]), measure([300, 0])), ['stageErrors']);
});

test('same-rank actor handoffs are possible only along a nondecreasing horizontal spine', () => {
  const ranked = { ...diagram, mainPath: ['start', 'process', 'done'] };
  const measure = x => visualMetrics(`<svg viewBox="0 0 500 400">
    <g data-node-id="start"><rect x="${x}" y="200" width="120" height="72"/></g>
    <g data-node-id="process"><rect x="210" y="100" width="120" height="72"/></g>
    <g data-node-id="done"><rect x="210" y="0" width="120" height="72"/></g></svg>`, ranked);
  assert.equal(measure(0).handoffs, 1);
  assert.equal(measure(0).reversals, 0);
  assert.equal(measure(210).reversals, 2);
  assert.ok(measure(370).reversals > 0);
});

test('overlap of card projections does not imply a return to an earlier rank', () => {
  const metrics = visualMetrics(`<svg viewBox="0 0 500 400">
    <g data-node-id="start"><rect x="30" y="200" width="200" height="72"/></g>
    <g data-node-id="process"><rect x="170" y="50" width="200" height="72"/></g></svg>`, diagram);
  assert.equal(metrics.reversals, 0);
});

test('a returning actor can advance along the rail without reordering lanes', () => {
  const workflow = structuredClone(diagram);
  workflow.mainPath = ['start', 'process', 'done'];
  workflow.lanes = [workflow.lanes[0], workflow.lanes[2], workflow.lanes[1]];
  workflow.edges[1] = { from: 'process', to: 'done', label: 'Commit' };
  const result = compileWorkflow({ workflow, twoDimensional: true, layoutFeedback: { channels: true, stepped: true } });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const metrics = visualMetrics(result.svg, workflow);
  assert.equal(metrics.reversals, 0);
  assert.equal(metrics.laneErrors, 0);
  assert.equal(metrics.handoffs, 0);
  assert.equal(metrics.minCard, 280);
});

test('card fill counts wrapped lines and detects empty height even when canvas coverage grows', () => {
  const metrics = h => visualMetrics(`<svg viewBox="0 0 600 400">
    <g data-node-id="s" data-node-card=""><rect x="50" y="50" width="200" height="${h}"/>
    <g><path/></g><text data-node-label="" y="90" font-size="12" data-card-width="180">
      <tspan dy="-8">First</tspan><tspan dy="16">second</tspan></text></g></svg>`, { diagram_type: 'lifecycle' });
  assert.equal(metrics(80).cardFill, 28 / 80);
  assert.ok(metrics(80).cardFill > metrics(320).cardFill);
  assert.deepEqual(visualRegressions(metrics(80), metrics(320)), []);
});

test('architecture prefers less canvas and shorter connections within the crossing window', () => {
  const measure = (scale, crossings) => compositionCost(`<svg viewBox="0 0 ${600 * scale} ${400 * scale}">
    <g data-node-id="a"><rect x="20" y="100" width="160" height="64"/></g>
    <g data-node-id="b"><rect x="${600 * scale - 180}" y="100" width="160" height="64"/></g>
    <path data-edge-from="a" data-edge-to="b" data-composition-points="180,132;${600 * scale - 180},132"/>
    </svg>`, { diagram_type: 'architecture', connections: [{ from: 'a', to: 'b' }] }, { rawCrossings: crossings });
  const small = measure(1, 0), large = measure(2, 0);
  assert.equal(small.areaPerNode, 120000);
  assert.equal(small.meanEdgeLength, 240);
  assert.equal(bestComposition([large, small]), small);
  assert.equal(bestComposition([large, measure(1, 1)]), large);
});

test('replay gates real card defects and ignores changes in canvas proportions', () => {
  const metrics = (width, x, font, y) => visualMetrics(`<svg viewBox="0 0 ${width} 300">
    <g data-node-id="a" data-node-card=""><rect x="0" y="0" width="160" height="80"/>
    <text data-node-label="" y="${y}" font-size="${font}" data-card-width="100">Title</text></g>
    <g data-node-id="b"><rect x="${x}" y="0" width="160" height="80"/></g></svg>`, { diagram_type: 'architecture' });
  const base = metrics(400, 160, 12, 40);
  assert.deepEqual(visualRegressions(base, metrics(1200, 160, 12, 40)), []);
  assert.deepEqual(visualRegressions(base, metrics(400, 159, 11, 88)), ['overlaps', 'smallText', 'cardOverflow']);
});

test('crossings must exceed both limits, and projected text at the floor passes', () => {
  const defects = (a, b, px = 6) => visualRegressions({ rawCrossings: a, minProjectedNodeTextPx: 8 },
    { rawCrossings: b, minProjectedNodeTextPx: px });
  assert.deepEqual(defects(0, 3), []);
  assert.deepEqual(defects(0, 4), ['crossings']);
  assert.deepEqual(defects(20, 25), []);
  assert.deepEqual(defects(20, 26, 5.9), ['minProjectedNodeTextPx', 'crossings']);
  assert.deepEqual(visualRegressions({ labelCanvasOverflowIssues: 0 }, { labelCanvasOverflowIssues: 1 }),
    ['labelCanvasOverflowIssues']);
});

test('cards under the width floor and a later entry point still fail replay', () => {
  assert.deepEqual(visualRegressions({ narrowCards: 0, startLag: 0 }, { narrowCards: 1, startLag: 0 }), ['narrowCards']);
  assert.deepEqual(visualRegressions({ narrowCards: 0, startLag: 0 }, { narrowCards: 0, startLag: 0.2 }), ['startLag']);
  assert.deepEqual(visualRegressions({ narrowCards: 0, startLag: 0.1 }, { narrowCards: 0, startLag: 0.15 }), []);
});

test('workflow composition does not let a fat single-column detour outscore a direct multi-column swimlane', () => {
  const wf = {
    diagram_type: 'workflow',
    mainPath: ['a', 'b', 'c'],
    nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }],
  };
  const wide = compositionCost(`<svg viewBox="0 0 900 500">
    <g data-node-id="a"><rect x="40" y="60" width="120" height="52"/></g>
    <g data-node-id="b"><rect x="340" y="200" width="120" height="52"/></g>
    <g data-node-id="c"><rect x="640" y="340" width="120" height="52"/></g>
    <path data-edge-from="a" data-edge-to="b" data-composition-points="160,86;400,86;400,200"/>
    <path data-edge-from="b" data-edge-to="c" data-composition-points="460,226;700,226;700,340"/>
  </svg>`, wf, { rawCrossings: 0 });
  const fatStack = compositionCost(`<svg viewBox="0 0 600 900">
    <g data-node-id="a"><rect x="160" y="40" width="280" height="72"/></g>
    <g data-node-id="b"><rect x="160" y="380" width="280" height="72"/></g>
    <g data-node-id="c"><rect x="160" y="720" width="280" height="72"/></g>
    <path data-edge-from="a" data-edge-to="b" data-composition-points="440,76;560,76;560,416;440,416"/>
    <path data-edge-from="b" data-edge-to="c" data-composition-points="160,416;40,416;40,756;160,756"/>
  </svg>`, wf, { rawCrossings: 0 });
  assert.equal(bestComposition([fatStack, wide]), wide);
});
