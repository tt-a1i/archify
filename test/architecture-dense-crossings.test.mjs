import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compositionImbalance } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { normalizeRoutePoints } from '../archify/renderers/shared/geometry.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { extractCanonicalSvg } from '../archify/renderers/shared/svg-bake.mjs';
import { denseArchitecture } from './helpers/dense-architecture.mjs';

const renderer = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));
const checker = fileURLToPath(new URL('../archify/scripts/check-render-output.mjs', import.meta.url));

function run(script, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.error?.message ?? (result.stderr || result.stdout));
  return result.stdout;
}

// Crossing counts measured by the SVG checker on Round 24 (0e6eb0a95).
// Retain a ceiling so any other valid improvement can pass these properties.
const cases = [
  { cards: 9, seed: 13, previous: 1 },
  { cards: 9, seed: 107, previous: 1, improved: true },
  { cards: 10, seed: 13, previous: 1 },
  { cards: 10, seed: 107, previous: 0 },
  { cards: 11, seed: 13, previous: 1 },
  { cards: 11, seed: 107, previous: 1 },
  { cards: 12, seed: 13, previous: 0 },
  { cards: 12, seed: 107, previous: 1 },
];

for (const { cards, seed, previous, improved } of cases) {
  test(`automatic layout with ${cards} cards (seed ${seed}) keeps or reduces rendered crossings`, t => {
    const directory = mkdtempSync(join(tmpdir(), 'archify-dense-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const input = join(directory, 'input.json');
    const output = join(directory, 'chart.html');
    writeFileSync(input, JSON.stringify(denseArchitecture(seed, cards)));
    run(renderer, input, output);
    const { composition: { metrics } } = JSON.parse(run(checker, output, '--json'));
    const crossings = metrics.resolvedCrossovers + metrics.properCrossings;
    assert.ok(crossings <= previous, `previously ${previous} crossings, now ${crossings}`);
    if (improved) assert.ok(crossings < previous, 'a misplaced shared store should no longer cross the other route');

    const first = readFileSync(output, 'utf8');
    run(renderer, input, output);
    assert.equal(readFileSync(output, 'utf8'), first);
  });
}

test('two independent terminal crossings are removed in a 14-card layout', t => {
  // One pair crosses at the shared reporting sink and the other at the record store.
  const { metrics } = renderDense(t, denseArchitecture(7, 14)).check();
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
});

test('an uncrossed side leaf moves out of the skip-link corridor', t => {
  const diagram = renderDense(t, denseArchitecture(5, 12));
  const { metrics } = diagram.check();
  const layout = diagram.layout();
  // The skip link card-2 -> card-7 crosses the branch card-3 -> card-11
  // while the uncrossed leaf card-8 occupies a lane beside card-5.
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
  const intermediate = layout.components.find(({ id }) => id === 'card-5');
  const leaf = layout.components.find(({ id }) => id === 'card-8');
  assert.ok(leaf.y >= intermediate.y + intermediate.height, 'the leaf clears the route beside the intermediate card');
});

test('shared external sinks route without crossings and stay outside the frame', t => {
  const wraps = ['api', 'worker'];
  const sinks = ['queue', 'db', 'media', 'ml'];
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Shared external services', output: 'chart.html' },
    components: ['client', ...wraps, ...sinks].map(id => ({ id, label: id, type: 'backend' })),
    boundaries: [{ kind: 'region', label: 'Application', wraps }],
    connections: [
      ['api', 'db'], ['api', 'ml'], ['api', 'media'], ['client', 'api'],
      ['worker', 'queue'], ['worker', 'ml'], ['worker', 'media'], ['worker', 'db'], ['api', 'queue'],
    ].map(([from, to]) => ({ from, to, variant: to === 'queue' ? 'dashed' : undefined })),
  });
  const { metrics } = diagram.check();
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
  const { boundaries: [frame], components } = diagram.layout();
  assert.deepEqual(frame.wraps, wraps);
  for (const card of components) {
    if (wraps.includes(card.id)) {
      assert.ok(card.x >= frame.x && card.x + card.width <= frame.x + frame.width
        && card.y >= frame.y && card.y + card.height <= frame.y + frame.height, card.id);
    } else {
      assert.ok(card.x >= frame.x + frame.width || card.x + card.width <= frame.x
        || card.y >= frame.y + frame.height || card.y + card.height <= frame.y, card.id);
    }
  }
});

test('compacting a shared sink opens a slot for a crossed leaf', t => {
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Context rendering', output: 'chart.html' },
    components: ['server', 'engine', 'context', 'writer', 'reg', 'table', 'binding', 'render']
      .map(id => ({ id, label: id, type: 'backend', size: [240, 60] })),
    connections: [
      ['server', 'engine'], ['engine', 'context'], ['context', 'writer'], ['writer', 'server'],
      ['reg', 'table'], ['engine', 'table'], ['context', 'binding'], ['context', 'render'],
      ['render', 'writer'], ['engine', 'writer'],
    ].map(([from, to]) => ({ from, to })),
  });
  const { metrics } = diagram.check();
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
});

test('labeled shared targets use a compact canvas outside their common source frame', t => {
  const wraps = ['request', 'worker'];
  const cards = [
    ['client', 128], ['request', 120], ['worker', 135], ['queue', 120],
    ['records', 120], ['files', 120], ['service', 135],
  ];
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Processing runtime', output: 'chart.html', quality_profile: 'showcase' },
    components: cards.map(([id, width]) => ({ id, label: id, type: 'backend', size: [width, 60] })),
    boundaries: [{ kind: 'region', label: 'Runtime', wraps }],
    connections: [
      ['client', 'request', 'HTTP call', 'emphasis'],
      ['request', 'queue', 'Add task', 'dashed'],
      ['worker', 'queue', 'Take tasks', 'dashed'],
      ['request', 'records', 'Read row'],
      ['worker', 'records', 'Store results'],
      ['request', 'files', 'Save files'],
      ['worker', 'files', 'Read or write files'],
      ['worker', 'service', 'Analyze job payload'],
      ['request', 'service', 'Analyze cache misses'],
    ].map(([from, to, label, variant]) => ({ from, to, label, variant })),
  });
  const { metrics } = diagram.check();
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
  assert.equal(metrics.routesOverSuggestedBends + metrics.routesOverSuggestedStretch, 0);
  const { viewBox: [width, height], nodes } = diagram.drawn();
  const cardArea = nodes.reduce((area, card) => area + card.width * card.height, 0);
  assert.ok(cardArea / (width * height) > 0.11, 'the cards should occupy more than 11% of the canvas');

  const padded = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Padded processing runtime', output: 'chart.html', quality_profile: 'showcase' },
    components: cards.map(([id, cardWidth]) => ({ id, label: id, type: 'backend', size: [cardWidth, 60] })),
    boundaries: [{ kind: 'region', label: 'Runtime', wraps, pad: 90 }],
    connections: [
      ['client', 'request', 'HTTP call', 'emphasis'],
      ['request', 'queue', 'Add task', 'dashed'],
      ['worker', 'queue', 'Take tasks', 'dashed'],
      ['request', 'records', 'Read row'],
      ['worker', 'records', 'Store results'],
      ['request', 'files', 'Save files'],
      ['worker', 'files', 'Read or write files'],
      ['worker', 'service', 'Analyze job payload'],
      ['request', 'service', 'Analyze cache misses'],
    ].map(([from, to, label, variant]) => ({ from, to, label, variant })),
  });
  const paddedMetrics = padded.check().metrics;
  assert.equal(paddedMetrics.resolvedCrossovers + paddedMetrics.properCrossings, 0);
  const { boundaries: [runtimeFrame], components: paddedNodes } = padded.layout();
  const client = paddedNodes.find(card => card.id === 'client');
  assert.ok(
    client.x + client.width + 24 <= runtimeFrame.x
      || client.x >= runtimeFrame.x + runtimeFrame.width + 24
      || client.y + client.height + 24 <= runtimeFrame.y
      || client.y >= runtimeFrame.y + runtimeFrame.height + 24,
    'external entry card must stay outside the padded frame border',
  );
});

test('a labeled forward shortcut and its return clear both branches of the request spine', t => {
  const cards = [
    ['server', 174], ['dispatch', 192], ['table', 192], ['register', 210],
    ['handle', 210], ['decode', 178], ['format', 210], ['reply', 192],
  ];
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Request processing', output: 'chart.html', quality_profile: 'showcase' },
    components: cards.map(([id, width]) => ({ id, label: id, type: 'backend', size: [width, 72] })),
    connections: [
      ['server', 'dispatch', 'Start HTTP', 'emphasis'],
      ['dispatch', 'table', 'Find matching path'],
      ['register', 'table', 'Install rules'],
      ['dispatch', 'handle', 'Run matched handler', 'emphasis'],
      ['handle', 'decode', 'Bind data'],
      ['handle', 'format', 'Render now', 'emphasis'],
      ['handle', 'reply', 'Direct write'],
      ['dispatch', 'reply', 'Redirect canonical URL'],
      ['format', 'reply', 'Send body', 'emphasis'],
      ['reply', 'server', 'HTTP reply', 'emphasis'],
    ].map(([from, to, label, variant]) => ({ from, to, label, variant })),
  });
  const { metrics } = diagram.check();
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
  assert.equal(metrics.routesOverSuggestedBends + metrics.routesOverSuggestedStretch, 0);
  const { nodes } = diagram.drawn();
  const spine = ['server', 'dispatch', 'handle', 'reply'].map(id => nodes.find(card => card.id === id));
  const verticalSpine = spine.slice(1).every((card, index) => card.y >= spine[index].y + spine[index].height)
    && Math.max(...spine.map(card => card.x)) < Math.min(...spine.map(card => card.x + card.width));
  const horizontalSpine = spine.slice(1).every((card, index) => card.x >= spine[index].x + spine[index].width)
    && Math.max(...spine.map(card => card.y)) < Math.min(...spine.map(card => card.y + card.height));
  assert.ok(verticalSpine || horizontalSpine, 'the request spine should stay aligned and ordered along one axis');
});

test('a nine-card fan-out keeps the entry above the bottom band and fills the leading region', t => {
  const cards = [
    ['client', 135], ['entry', 156], ['collect', 120], ['search', 120], ['update', 128],
    ['samples', 120], ['files', 156], ['index', 142], ['history', 135],
  ];
  const links = [
    ['client', 'entry', 'Start request', 'emphasis'],
    ['entry', 'collect', 'Scan'],
    ['entry', 'search', 'Find records'],
    ['entry', 'update', 'Prepare and confirm'],
    ['collect', 'samples', 'Sample data'],
    ['collect', 'files', 'Read files'],
    ['collect', 'index', 'Commit records and index'],
    ['search', 'index', 'Find and save results'],
    ['search', 'files', 'Verify and read files'],
    ['update', 'index', 'Read and write receipts'],
    ['update', 'files', 'Apply verified changes'],
    ['update', 'history', 'Write audit records'],
  ];
  const spec = {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Record management', output: 'chart.html', quality_profile: 'showcase' },
    components: cards.map(([id, width]) => ({ id, label: id, type: 'backend', size: [width, 60] })),
    connections: links.map(([from, to, label, variant]) => ({ from, to, label, variant })),
  };
  const diagram = renderDense(t, spec);
  const { metrics } = diagram.check();
  assert.ok(metrics.resolvedCrossovers + metrics.properCrossings <= 1);
  const { nodes, edges, viewBox } = diagram.drawn();
  const boxes = new Map(nodes.map(card => [card.id, { ...card, cy: card.y + card.height / 2 }]));
  for (const { from, to } of spec.connections) {
    const source = boxes.get(from);
    assert.ok(source.x + source.width <= boxes.get(to).x, `${from} must be in a column before ${to}`);
  }
  const scene = { boxes, routes: spec.connections.map(relation => ({ relation })),
    titles: { boundaries: [] }, viewBox };
  assert.deepEqual(compositionImbalance(scene), { leadingVoid: 0, sunkenRoots: 0, score: 0 });
  const routePoints = (from, to) => normalizeRoutePoints(
    edges.find(conn => conn.from === from && conn.to === to).points,
  );
  assert.equal(routePoints('collect', 'samples').length, 2);
  assert.equal(routePoints('update', 'history').length, 2);
});

test('a crossed framed scene with an unknown boundary member still emits its layout diagnostic', t => {
  const directory = mkdtempSync(join(tmpdir(), 'archify-dense-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, 'input.json');
  writeFileSync(input, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Unknown frame member', output: 'chart.html' },
    components: ['client', 'api', 'worker', 'queue', 'db', 'media', 'ml'].map(id => ({ id, label: id, type: 'backend' })),
    boundaries: [{ kind: 'region', label: 'Application', wraps: ['api', 'missing'] }],
    connections: [
      ['api', 'db'], ['api', 'ml'], ['api', 'media'], ['client', 'api'],
      ['worker', 'queue'], ['worker', 'ml'], ['worker', 'media'], ['worker', 'db'], ['api', 'queue'],
    ].map(([from, to]) => ({ from, to, variant: to === 'queue' ? 'dashed' : undefined })),
  }));
  const result = spawnSync(process.execPath, [renderer, input, '--layout-json'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.ok(Array.isArray(report.diagnostics) && report.diagnostics.length > 0);
});

test('a cyclic dual-hub service topology resolves its K2,3 spoke and satellite connections without crossings', t => {
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Federated social instance', output: 'chart.html', quality_profile: 'showcase' },
    components: [
      { id: 'clients', type: 'frontend', label: 'Web Clients', sublabel: 'Browser & REST API' },
      { id: 'web', type: 'backend', label: 'Web App', sublabel: 'REST & Inbox' },
      { id: 'db', type: 'database', label: 'PostgreSQL', sublabel: 'Accounts & statuses' },
      { id: 'bus', type: 'messagebus', label: 'Redis', sublabel: 'Queues & Pub/Sub' },
      { id: 'worker', type: 'backend', label: 'Worker', sublabel: 'Async delivery' },
      { id: 'stream', type: 'backend', label: 'Streaming', sublabel: 'WebSocket / SSE' },
      { id: 'peers', type: 'external', label: 'Remote Peers', sublabel: 'ActivityPub Inbox' },
    ],
    connections: [
      { id: 'c-rest', from: 'clients', to: 'web', label: 'REST requests', variant: 'emphasis' },
      { id: 'w-db', from: 'web', to: 'db', label: 'Read & write posts', variant: 'emphasis' },
      { id: 'w-bus', from: 'web', to: 'bus', label: 'Enqueue & timeline', variant: 'dashed' },
      { id: 'bus-wk', from: 'bus', to: 'worker', label: 'Dequeue jobs', variant: 'dashed' },
      { id: 'wk-db', from: 'worker', to: 'db', label: 'Persist records' },
      { id: 'wk-bus', from: 'worker', to: 'bus', label: 'Publish fanout', variant: 'dashed' },
      { id: 'bus-st', from: 'bus', to: 'stream', label: 'Subscribe events', variant: 'dashed' },
      { id: 'st-db', from: 'stream', to: 'db', label: 'Verify token', variant: 'security' },
      { id: 'st-c', from: 'stream', to: 'clients', label: 'WebSocket / SSE', variant: 'emphasis' },
      { id: 'p-in', from: 'peers', to: 'web', label: 'Signed activities' },
      { id: 'wk-out', from: 'worker', to: 'peers', label: 'Signed POST', variant: 'dashed' },
    ],
  });
  const { metrics, issues } = diagram.check();
  assert.equal(metrics.properCrossings + metrics.resolvedCrossovers, 0);
  assert.deepEqual(issues.filter((issue) => issue.severity === 'error'), []);
});

function renderDense(t, spec) {
  const directory = mkdtempSync(join(tmpdir(), 'archify-dense-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, 'input.json');
  const output = join(directory, 'chart.html');
  writeFileSync(input, JSON.stringify(spec));
  let rendered = false;
  const render = () => {
    if (rendered) return;
    run(renderer, input, output);
    rendered = true;
  };
  return {
    check() {
      render();
      return JSON.parse(run(checker, output, '--json')).composition;
    },
    drawn() {
      render();
      return layoutReportFromSvg(extractCanonicalSvg(readFileSync(output, 'utf8')), 'architecture');
    },
    layout: () => JSON.parse(run(renderer, input, '--layout-json')),
  };
}
