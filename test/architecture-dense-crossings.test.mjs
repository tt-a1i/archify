import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compositionImbalance } from '../archify/renderers/architecture/automatic-placement-candidates.mjs';
import { createArchitectureRouter } from '../archify/renderers/architecture/routing.mjs';
import { normalizeRoutePoints, routeBudgetMetrics } from '../archify/renderers/shared/geometry.mjs';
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

function measuredBoxes(cards) {
  return new Map(cards.map(([id, x, y, width, height]) =>
    [id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 }]));
}

test('a 68px fan-out gap can use narrow rails when both ordinary channels are blocked', () => {
  const boxes = measuredBoxes([
    ['hub', 60, 60, 120, 60], ['near', 60, 188, 120, 60],
    ['middle', 230, 188, 120, 60], ['far', 400, 188, 120, 60],
  ]);
  const connections = ['near', 'middle', 'far'].map(to =>
    ({ from: 'hub', to, fromSide: 'bottom', toSide: 'top' }));
  const frames = [
    { x: 144, y: 144, width: 44, height: 10, radius: 0 },
    { x: 200, y: 154, width: 40, height: 10, radius: 0 },
  ];
  const options = { frames, automaticPlacement: true, separateRuns: true };
  const bendDebt = router => routeBudgetMetrics({
    routedRelations: connections.map(conn => router.pathFor(conn)),
  }).routesOverSuggestedBends;
  assert.equal(bendDebt(createArchitectureRouter(boxes, connections, options)), 1);
  const compact = createArchitectureRouter(boxes, connections, { ...options, compactFanOutChannels: true });
  assert.equal(bendDebt(compact), 0);
  assert.deepEqual(compact.crossingPairs(), []);
  assert.ok(compact.planIsClear([1000, 600]));
});

test('renderer compact fan-out retry eliminates an over-bend detour on inferred row fan-outs', t => {
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Workspace execution fan-out', output: 'chart.html', quality_profile: 'showcase' },
    components: [
      ['web', 'Web UI', [150, 64]], ['api', 'API Server', [140, 64]], ['cli', 'CLI Client', [160, 64]],
      ['workspace', 'Workspace', [160, 64]], ['runner', 'Task Runner', [165, 64]],
      ['harvest', 'Collector', [175, 64]], ['sources', 'Data Sources', [251, 64]],
      ['intelligence', 'Analyzer', [185, 64]], ['storage', 'Local Store', [176, 64]],
      ['quant', 'Scorer', [255, 64]], ['agent', 'Coordinator', [190, 64]],
    ].map(([id, label, size]) => ({ id, label, type: 'backend', size })),
    connections: [
      ['web', 'api', 'HTTP API', 'emphasis'],
      ['api', 'workspace', 'Manage', 'emphasis'],
      ['cli', 'workspace', 'Invoke', 'emphasis'],
      ['workspace', 'runner', 'Dispatch', 'emphasis'],
      ['runner', 'harvest', 'Fetch', 'emphasis'],
      ['harvest', 'sources', 'Query feed'],
      ['runner', 'intelligence', 'Inspect', 'emphasis'],
      ['workspace', 'storage', 'Read state'],
      ['runner', 'storage', 'Persist run'],
      ['workspace', 'quant', 'Rank items'],
      ['workspace', 'agent', 'Plan tasks'],
    ].map(([from, to, label, variant]) => ({ from, to, label, ...(variant ? { variant } : {}) })),
  });
  const { metrics, issues } = diagram.check();
  assert.equal(metrics.properCrossings + metrics.resolvedCrossovers, 0);
  assert.equal(metrics.routesOverSuggestedBends, 0);
  assert.deepEqual(issues.filter(issue => issue.severity === 'error'), []);
});

test('rounded component clearance accounts for wide relationship strokes', () => {
  const boxes = measuredBoxes([
    ['from', 40, 96, 100, 68],
    ['to', 360, 96, 100, 68],
    ['nearby', 200, 133, 100, 60],
  ]);
  const wide = { from: 'from', to: 'to', width: 12 };
  const router = createArchitectureRouter(boxes, [wide], { automaticPlacement: true });
  // Centerline at y=130 is 3px above nearby (y=133), so a 12px stroke (halfWidth=6) intrudes 3px into nearby.
  assert.equal(router.planIsClear([600, 300], { checkProvisionalLabels: false, checkRoundedComponents: true }), false);
});

test('sliding the incident dogleg opens a two-bend bypass beside a shared card', () => {
  const boxes = measuredBoxes([
    ['client', 516, 292, 116, 60], ['producer', 96, 382, 116, 84], ['queue', 212, 92, 140, 84],
    ['relay', 504, 492, 140, 72], ['store', 504, 182, 116, 60],
  ]);
  const connections = [
    ['publish', 'producer', 'queue'], ['restore', 'store', 'relay'], ['archive', 'relay', 'store'],
    ['retry', 'relay', 'queue'], ['deliver', 'relay', 'client'],
  ].map(([id, from, to], index) => ({ id: `route-${index}-${id}`, from, to, variant: 'emphasis' }));
  const [, bypass, , dogleg] = connections;
  const router = createArchitectureRouter(boxes, connections, { automaticPlacement: true });
  assert.equal(router.pathFor(bypass).points.length, 5);
  const before = router.pathFor(dogleg).points;
  const sides = router.connectionSides(dogleg);
  const paired = [];
  router.repairFinishedRoutes([800, 660], [], changes => {
    if (changes.length === 2) paired.push(changes.map(({ conn }) => conn.id));
    return true;
  });
  assert.ok(paired.some(pair => pair.includes(bypass.id) && pair.includes(dogleg.id)));
  assert.deepEqual(router.connectionSides(bypass), { fromSide: 'left', toSide: 'left' });
  assert.equal(router.pathFor(bypass).points.length, 4);
  assert.deepEqual(router.connectionSides(dogleg), sides);
  assert.equal(router.pathFor(dogleg).points.length, before.length);
  assert.notEqual(router.pathFor(dogleg).points[0][1], before[0][1]);
  assert.deepEqual(router.crossingPairs(), []);
  assert.ok(router.planIsClear([800, 660]));
});

test('a straight route and its crossing dogleg slide together on their authored faces', () => {
  const boxes = measuredBoxes([
    ['source', 75, 230, 120, 60], ['hub', 360, 230, 120, 60], ['sink', 250, 350, 120, 60],
  ]);
  const line = { from: 'source', to: 'hub', fromSide: 'right', toSide: 'left' };
  const dogleg = { from: 'hub', to: 'sink', fromSide: 'left', toSide: 'top' };
  const router = createArchitectureRouter(boxes, [line, dogleg], {
    automaticPlacement: true, portOrderFor: conn => Number(conn === line),
  });
  const before = router.pathFor(line).points;
  assert.equal(before.length, 2);
  assert.equal(router.pathFor(dogleg).points.length, 3);
  assert.equal(router.crossingPairs().length, 1);
  router.repairFinishedRoutes([750, 620], [], changes =>
    changes.length === 2 && changes.every(({ conn }) => conn === line || conn === dogleg));
  const after = router.pathFor(line).points;
  assert.equal(after.length, 2);
  assert.notEqual(after[0][1], before[0][1]);
  assert.equal(after[0][1], after[1][1]);
  assert.equal(router.pathFor(dogleg).points.length, 3);
  assert.deepEqual(router.connectionSides(line), { fromSide: 'right', toSide: 'left' });
  assert.deepEqual(router.connectionSides(dogleg), { fromSide: 'left', toSide: 'top' });
  assert.deepEqual(router.crossingPairs(), []);
  assert.ok(router.planIsClear([750, 620]));
});

test('a pinned self-loop leaves its neighboring port outside the loop', () => {
  const boxes = measuredBoxes([['source', 240, 112, 100, 60], ['worker', 240, 240, 92, 60]]);
  const loop = { id: 'loop', from: 'worker', to: 'worker', fromSide: 'top', toSide: 'top' };
  const input = { id: 'input', from: 'source', to: 'worker' };
  const router = createArchitectureRouter(boxes, [loop, input], { automaticPlacement: true });
  const path = router.pathFor(loop).points;
  const contacts = [path[0][0], path.at(-1)[0]];
  const x = router.pathFor(input).points.at(-1)[0];
  assert.ok(x < Math.min(...contacts) || x > Math.max(...contacts));
  assert.deepEqual(router.connectionSides(loop), { fromSide: 'top', toSide: 'top' });
  assert.deepEqual(router.crossingPairs(), []);
  assert.ok(router.planIsClear([700, 600]));
});

test('an unpinned loop leaves a blocked vertical spine for a clear side face', t => {
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Worker retry loop', output: 'chart.html', viewBox: [700, 600] },
    components: [
      ['source', 'Up', [263, 112], [40, 60]],
      ['worker', 'Worker', [240, 240], [92, 60]],
      ['sink', 'Sink', [240, 326], [92, 60]],
    ].map(([id, label, pos, size]) => ({ id, label, type: 'backend', pos, size })),
    connections: [
      { id: 'loop', from: 'worker', to: 'worker' },
      { id: 'spine', from: 'source', to: 'worker' },
      { id: 'down', from: 'worker', to: 'sink' },
    ],
  });
  const [loop, spine] = diagram.layout().connections;
  assert.equal(loop.points.length, 4);
  assert.equal(loop.points[0][0], loop.points.at(-1)[0]);
  assert.ok(loop.points[0][0] === 240 || loop.points[0][0] === 332);
  assert.equal(spine.points.length, 2);
  assert.equal(spine.points.at(-1)[1], 240);
  const { metrics } = diagram.check();
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
});

test('inferred placement removes a crossing while honoring authored endpoint sides', t => {
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Message routing', output: 'chart.html' },
    components: [
      ['source', 132], ['router', 152], ['transform', 132], ['store', 152], ['queue', 132], ['reader', 132],
    ].map(([id, width]) => ({ id, label: id, type: 'backend', size: [width, 60] })),
    connections: [
      { from: 'transform', to: 'source', fromSide: 'bottom', toSide: 'bottom' },
      { from: 'reader', to: 'store' },
      { from: 'router', to: 'source' },
      { from: 'source', to: 'queue' },
      { from: 'source', to: 'transform', fromSide: 'right' },
      { from: 'store', to: 'reader' },
      { from: 'queue', to: 'source', toSide: 'bottom' },
    ],
  });
  const { metrics } = diagram.check();
  assert.equal(metrics.resolvedCrossovers + metrics.properCrossings, 0);
  const layoutReport = diagram.layout();
  assert.ok(layoutReport.routedPlacementCandidates > 0);
  const { components, connections } = layoutReport;
  const boxes = new Map(components.map(card => [card.id, card]));
  const [returnPath, , , , forwardPath, , dequeue] = connections;
  const bottom = id => boxes.get(id).y + boxes.get(id).height;
  assert.equal(returnPath.points[0][1], bottom('transform'));
  assert.equal(returnPath.points.at(-1)[1], bottom('source'));
  assert.equal(dequeue.points.at(-1)[1], bottom('source'));
  assert.equal(forwardPath.points[0][0], boxes.get('source').x + boxes.get('source').width);
});

test('removing a crossing leaves a pinned label and fixed diagram coordinates in place', t => {
  const viewBox = [1166, 500];
  const labelAt = [450, 289];
  const components = [
    ['source', 740, 48, 112], ['router', 740, 204, 112], ['transform', 944, 204, 112],
    ['store', 516, 204, 132], ['queue', 292, 204, 132], ['reader', 48, 204, 152],
  ].map(([id, x, y, width]) => ({ id, label: id, type: 'backend', pos: [x, y], size: [width, 60] }));
  const diagram = renderDense(t, {
    schema_version: 1,
    diagram_type: 'architecture',
    layout: { mode: 'auto' },
    meta: { title: 'Acknowledgment route', output: 'chart.html', viewBox },
    components,
    connections: [
      { from: 'reader', to: 'store', fromSide: 'left', label: 'Ack', labelAt },
      { from: 'router', to: 'transform' },
      { from: 'queue', to: 'store' },
      { from: 'queue', to: 'source', fromSide: 'top' },
      { from: 'store', to: 'source', fromSide: 'left' },
      { from: 'reader', to: 'queue', fromSide: 'right', toSide: 'bottom' },
      { from: 'store', to: 'router' },
    ],
  });
  const { metrics } = diagram.check();
  // The original fixed layout has two visible crossings.
  assert.ok(metrics.resolvedCrossovers + metrics.properCrossings <= 1);
  assert.equal(metrics.labelRouteClearanceIssues, 0);
  const layout = diagram.layout();
  assert.deepEqual(layout.viewBox, viewBox);
  assert.deepEqual(layout.components.map(card => [card.x, card.y]), components.map(card => card.pos));
  assert.deepEqual(layout.labels[0].labelAt, labelAt);
  assert.equal(layout.connections[0].points[0][0], 48);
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
