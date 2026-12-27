import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectAmbiguousCorridors, properSegmentIntersection, rectsOverlap } from '../archify/renderers/shared/geometry.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { routeHugs } from './helpers/route-hugs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'class', 'render-class.mjs');
const fixtures = path.join(__dirname, 'fixtures', 'class-first-draft');

async function render(diagram, env = process.env) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-class-first-draft-'));
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const result = await runRendererInProcess([renderer, input, output], { cwd: directory, env });
  return { ...result, input, output, html: result.status === 0 ? fs.readFileSync(output, 'utf8') : '' };
}

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
const svgOf = (html) => html.match(/<svg\b[\s\S]*?<\/svg>/i)[0];

function routes(html) {
  return [...svgOf(html).matchAll(/<path\b[^>]*data-class-relationship[^>]*>/g)].map((match) => attrs(match[0]))
    .filter((route) => route['data-composition-points'])
    .map((route) => ({
      id: route['data-edge-id'],
      from: route['data-edge-from'],
      to: route['data-edge-to'],
      points: route['data-composition-points'].split(';').map((pair) => pair.split(',').map(Number)),
    }));
}

function labelBoxes(html) {
  return [...svgOf(html).matchAll(/<g data-detail="context"[^>]*data-edge-id="([^"]+)"[^>]*>\s*<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((match) => ({ id: match[1], x: +match[2], y: +match[3], width: +match[4], height: +match[5] }));
}

function typeBoxes(html) {
  const boxes = new Map();
  for (const match of svgOf(html).matchAll(/data-node-id="([^"]+)"[^>]*>[\s\S]{0,600}?<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
    if (!boxes.has(match[1])) boxes.set(match[1], { x: +match[2], y: +match[3], width: +match[4], height: +match[5] });
  }
  return boxes;
}

function properCrossings(html, { includeSharedEndpoints = false } = {}) {
  const all = routes(html);
  const crossings = [];
  for (const [index, left] of all.entries()) {
    for (const right of all.slice(index + 1)) {
      if (!includeSharedEndpoints && [left.from, left.to].some((id) => id === right.from || id === right.to)) continue;
      const crosses = left.points.slice(1).some((end, i) => right.points.slice(1).some((otherEnd, j) => (
        properSegmentIntersection(left.points[i], end, right.points[j], otherEnd))));
      if (crosses) crossings.push([left.id, right.id]);
    }
  }
  return crossings;
}

for (const name of ['notifications', 'repository', 'shapes']) {
  test(`unpinned class first draft "${name}" passes showcase without a crossing or a repair`, async () => {
    const diagram = JSON.parse(fs.readFileSync(path.join(fixtures, `${name}.class.json`), 'utf8'));
    assert.equal(diagram.meta.quality_profile, 'showcase');
    const env = { ...process.env, ARCHIFY_QUALITY_PROFILE: 'showcase' };
    const result = await render(diagram, env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(properCrossings(result.html), []);
    // shapes used to run 3 units along the Shape type, notifications along
    // EmailChannel: a detour keeps a readable gap from the types it passes.
    assert.deepEqual(routeHugs(routes(result.html), typeBoxes(result.html)), []);
    if (name === 'notifications') {
      const storeRoute = routes(result.html).find(route => route.id === 'r_store');
      assert.equal(storeRoute.points.length, 2, 'the facing contact lane fits a straight relationship');
      assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
      const explicitAuto = structuredClone(diagram);
      explicitAuto.relationships.find(relationship => relationship.id === 'r_store').route = 'auto';
      const automatic = await render(explicitAuto, env);
      assert.equal(automatic.status, 0, automatic.stdout + automatic.stderr);
      assert.deepEqual(routes(automatic.html).find(route => route.id === 'r_store').points, storeRoute.points);
    }
    assert.ok(labelBoxes(result.html).length > 0, 'the fixture draws relationship labels');
    const command = name === 'notifications'
      ? ['validate', 'class', result.input, '--quality', 'showcase', '--json']
      : ['check', result.output, '--json'];
    const checked = await runCliInProcess(command);
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  });
}

test('the repository draft keeps the "publishes" label off the Order type', async () => {
  const diagram = JSON.parse(fs.readFileSync(path.join(fixtures, 'repository.class.json'), 'utf8'));
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const order = [...svgOf(result.html).matchAll(/data-node-id="order"[\s\S]{0,400}?<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)]
    .map((match) => ({ x: +match[1], y: +match[2], width: +match[3], height: +match[4] }))[0];
  assert.ok(order, 'the Order type is drawn');
  for (const label of labelBoxes(result.html)) assert.ok(!rectsOverlap(label, order), `label ${label.id} overlaps Order`);
});

test('a pinned label point is never moved by the automatic placer', async () => {
  const diagram = JSON.parse(fs.readFileSync(path.join(fixtures, 'shapes.class.json'), 'utf8'));
  const relationship = diagram.relationships.find((entry) => entry.label);
  const before = await render(diagram);
  const [authored] = labelBoxes(before.html).filter((box) => box.id === relationship.id);
  relationship.labelAt = [authored.x + authored.width / 2 + 4, authored.y + 10];
  const pinned = await render(diagram);
  assert.equal(pinned.status, 0, pinned.stdout + pinned.stderr);
  const [moved] = labelBoxes(pinned.html).filter((box) => box.id === relationship.id);
  assert.equal(moved.x, authored.x + 4);
  assert.equal(moved.y, authored.y);
});

function gridDiagram(title, cells, relationships) {
  return {
    schema_version: 1, diagram_type: 'class', meta: { title, quality_profile: 'showcase' },
    layout: { mode: 'grid' },
    types: cells.map(([id, label, row, col]) => ({
      id, label, row, col, kind: 'class', methods: [{ name: 'run', returns: 'Result' }],
    })),
    relationships: relationships.map(([id, from, to, kind, label]) => ({ id, from, to, kind, ...(label && { label }) })),
  };
}

function wrappedTaskGrid(name, returns) {
  const ids = ['queue', 'scheduler', 'dispatcher', 'processor', 'store', 'reporter'];
  const diagram = gridDiagram('Task dispatch', ids.map(id => [id, id]),
    ids.slice(1).map((to, i) => ['e' + i, ids[i], to, 'dependency', 'uses']));
  for (const type of diagram.types) {
    type.methods = Array.from({ length: 8 }, (_, i) => ({
      name: name + i, parameters: 'task: WorkRequest, queue: Queue', returns,
    }));
  }
  return diagram;
}

async function assertGridReplay(diagram, result, env = process.env) {
  const checked = await runCliInProcess(['validate', 'class', result.input, '--quality', 'showcase', '--layout-json'], { env });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  const { layout, types, replay } = JSON.parse(checked.stdout);
  assert.deepEqual(types.map(type => type.id), diagram.types.map(type => type.id));
  assert.equal(fs.readFileSync(result.input, 'utf8'), JSON.stringify(diagram));
  const fixed = structuredClone(diagram);
  fixed.layout = layout;
  for (const [i, { row, col }] of types.entries()) Object.assign(fixed.types[i], { row, col });
  const pinned = await render(fixed, { ...process.env, ARCHIFY_CLASS_REPLAY: replay });
  assert.equal(pinned.status, 0, pinned.stdout + pinned.stderr);
  assert.equal(checkRenderOutputHtml(pinned.html).ok, true);
  assert.deepEqual(typeBoxes(pinned.html), typeBoxes(result.html));
  assert.deepEqual(routes(pinned.html), routes(result.html));
  assert.deepEqual(labelBoxes(pinned.html), labelBoxes(result.html));
  return { types, fixed, replay };
}

test('a copied Class grid replays wrapped relationship captions without another reflow search', async () => {
  const ids = Array.from({ length: 8 }, (_, i) => 'c' + i);
  const diagram = {
    schema_version: 1, diagram_type: 'class', meta: { title: 'Settlement', quality_profile: 'showcase' },
    types: ids.map(id => ({ id, label: id, kind: 'class', width: 280 })),
    relationships: ids.slice(1).map((to, i) => ({
      id: 'e' + i, from: ids[Math.floor(i / 2)], to, kind: 'dependency',
      label: 'Publishes the verified settlement report to the accounting service',
    })),
  };
  const env = { ...process.env, ARCHIFY_AUTOMATIC_REFLOW: '1' };
  const result = await render(diagram, env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(svgOf(result.html), /<tspan\b[^>]*>Publishes /);
  const { replay } = await assertGridReplay(diagram, result, env);
  assert.match(replay, /:wrap$/);
});

test('a Class replay retains the column space measured for a long relationship label', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'class', meta: { title: 'Dispatch results', quality_profile: 'showcase' },
    types: [{ id: 'queue', label: 'Queue', kind: 'class' }, { id: 'report', label: 'Report', kind: 'class' }],
    relationships: [{ id: 'publish', from: 'queue', to: 'report', kind: 'dependency', label: 'publishes completed dispatch result' }],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { types, fixed, replay } = await assertGridReplay(diagram, result);
  assert.equal(replay, 'auto');
  const [left, right] = types.sort((a, b) => a.x - b.x);
  const [label] = labelBoxes(result.html);
  assert.ok(left.x + left.width < label.x && label.x + label.width < right.x);

  // The same cells without replay still honor an authored horizontal gap.
  const authored = await render(fixed);
  assert.equal(authored.status, 0, authored.stderr);
  const boxes = typeBoxes(authored.html);
  assert.equal(boxes.get(right.id).x - boxes.get(left.id).x - left.width, fixed.layout.gapX);
  assert.ok(fixed.layout.gapX < right.x - left.x - left.width);

  const explicit = { ...diagram, layout: { mode: 'grid', gapX: fixed.layout.gapX } };
  const withGap = await render(explicit);
  assert.equal(withGap.status, 0, withGap.stderr);
  assert.equal((await assertGridReplay(explicit, withGap)).replay, 'fixed-gap');
});

test('a clear two-column stack gives way to a shorter desktop grid without crossing the hierarchy', async () => {
  const ids = ['entry', 'reader', 'writer', 'pool', 'session', 'agent', 'job', 'queue'];
  const links = [[1, 0], [2, 0], [2, 3], [1, 2], [1, 4], [1, 5], [5, 4], [6, 4], [6, 2], [7, 6], [7, 5]];
  const diagram = gridDiagram('Task state', ids.map(id => [id, id]), links.map(([a, b], i) =>
    ['r' + i, ids[a], ids[b], b ? 'dependency' : 'realization', b ? 'uses' : undefined]));
  diagram.types[0].kind = 'interface';
  for (const type of diagram.types) {
    type.methods = ['getStatus', 'setStatus'].map(name => ({ name, parameters: 'request: TaskRequest', returns: 'TaskStatus' }));
  }
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stderr);
  const { types } = await assertGridReplay(diagram, result);
  assert.ok(new Set(types.map(t => t.row)).size <= 3);
  assert.ok(types[0].row < types[1].row && types[0].row < types[2].row);
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
});

test('a tall automatic grid spends spare width on wrapped members while authored cells keep their sizing', async () => {
  const diagram = wrappedTaskGrid('dispatch', 'DeliveryResult');
  const ids = diagram.types.map(type => type.id);
  const limited = await render({ ...diagram, layout: { mode: 'grid', typeMaxW: 300 } });
  const automatic = await render(diagram);
  for (const result of [limited, automatic]) assert.equal(result.status, 0, result.stderr);
  const height = html => Number(svgOf(html).match(/viewBox="0 0 \d+ (\d+)"/)[1]);
  assert.ok(height(automatic.html) < height(limited.html) * 0.8);
  const svg = svgOf(automatic.html);
  assert.equal(typeBoxes(svg).size, ids.length);
  assert.equal((svg.match(/data-class-member="methods"/g) ?? []).length, ids.length * 8);
  for (const text of ['WorkRequest', 'DeliveryResult']) {
    assert.equal(svg.split(text).length - 1, ids.length * 8);
  }
  assert.deepEqual(routes(svg).map(r => [r.from, r.to]), diagram.relationships.map(r => [r.from, r.to]));
  assert.deepEqual(properCrossings(svg, { includeSharedEndpoints: true }), []);
  const { metrics, issues } = checkRenderOutputHtml(automatic.html).composition;
  assert.deepEqual(issues, []);
  assert.equal(metrics.arrowheadCollisions, 0);
  assert.ok(metrics.minProjectedNodeTextPx >= 6);
  await assertGridReplay(diagram, automatic);

  diagram.types.forEach((type, i) => {
    type.row = Math.floor(i / 3);
    type.col = type.row ? 5 - i : i;
  });
  const pinned = await render(diagram);
  const explicit = await render({ ...diagram, layout: { mode: 'grid', typeMaxW: 300, gapY: 84 } });
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.equal(svgOf(pinned.html), svgOf(explicit.html));
});

test('wider members that cost an extra grid row keep the original layout', async () => {
  const diagram = wrappedTaskGrid('dispatchForProcessing', 'ScheduledDeliveryResult');
  const original = await render({ ...diagram, layout: { mode: 'grid', typeMaxW: 300 } });
  const automatic = await render(diagram);
  for (const result of [original, automatic]) assert.equal(result.status, 0, result.stderr);
  assert.equal(svgOf(automatic.html), svgOf(original.html));
});

test('automatic Class placement rejects unavoidable crossings at showcase quality', async () => {
  const left = ['a', 'b', 'c'], right = ['d', 'e', 'f'];
  const result = await render(gridDiagram('Dense dependencies', [...left, ...right].map(id => [id, id]),
    left.flatMap(from => right.map(to => [from + to, from, to, 'dependency']))));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /composition\/proper-crossing/);
  assert.ok(!fs.existsSync(result.output));
});

test('dense dependencies leave both supertype families above their children without crossing', async () => {
  const names = ['Port', 'Service', 'Cache', 'Worker', 'Registry', 'History',
    'Client', 'Controller', 'Provider', 'Index', 'Config'];
  const inheritance = [['Service', 'Port'], ['Cache', 'Port'], ['Registry', 'Worker']];
  const dependencies = [
    ['Worker', 'Service'], ['Cache', 'History'], ['History', 'Client'], ['Service', 'Controller'],
    ['Client', 'Provider'], ['Index', 'Service'], ['Config', 'Cache'], ['Provider', 'Service'],
    ['History', 'Worker'], ['Client', 'Registry'],
  ];
  const diagram = gridDiagram('Task coordination', names.map(id => [id, id]), [
    ...inheritance.map(([from, to]) => [from + to, from, to, 'inheritance']),
    ...dependencies.map(([from, to]) => [from + to, from, to, 'dependency']),
  ]);
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const boxes = typeBoxes(result.html);
  for (const [child, parent] of inheritance) assert.ok(boxes.get(child).y > boxes.get(parent).y);
  assert.equal(routes(result.html).length, diagram.relationships.length);
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
  assert.ok(routes(result.html).every(route => route.points.length <= 4));
});

test('a scheduler and its runner keep their shared inputs and results without a crossing', async () => {
  const names = ['Scheduler', 'Runner', 'Worker', 'Local', 'Request', 'Handle', 'Status', 'Reply', 'Part', 'Endpoint'];
  const dependencies = [
    ['Scheduler', 'Runner', 'selects'], ['Scheduler', 'Request', 'creates request'],
    ['Scheduler', 'Status', 'checks status'], ['Scheduler', 'Reply', 'collects results'],
    ['Runner', 'Request', 'submit'], ['Runner', 'Handle', 'starts'],
    ['Runner', 'Status', 'reports'], ['Runner', 'Reply', 'returns reply'],
  ];
  const diagram = gridDiagram('Task scheduling', names.map(id => [id, id]), [
    ...dependencies.map(([from, to, label]) => [from + to, from, to, 'dependency', label]),
    ['implements', 'Worker', 'Runner', 'realization'],
    ['extends', 'Local', 'Worker', 'inheritance'],
    ['calls', 'Worker', 'Endpoint', 'dependency'],
    ['parts', 'Reply', 'Part', 'composition'],
  ]);
  diagram.types[1].kind = 'interface';
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const links = routes(result.html);
  assert.equal(links.length, diagram.relationships.length);
  assert.equal(labelBoxes(result.html).length, dependencies.length);
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
  assert.ok(links.every(link => link.points.length <= 4));
  const boxes = typeBoxes(result.html);
  assert.ok(boxes.get('Runner').y < boxes.get('Worker').y && boxes.get('Worker').y < boxes.get('Local').y);
  await assertGridReplay(diagram, result);
});

test('a class draft without coordinates centres its supertype and keeps replayable cells outside the IR', async () => {
  const diagram = gridDiagram('Storage adapters', [
    ['local', 'Local'], ['storage', 'Storage'], ['remote', 'Remote'],
  ], [
    ['local_store', 'local', 'storage', 'realization'],
    ['remote_store', 'remote', 'storage', 'realization'],
  ]);
  delete diagram.layout;
  diagram.types[1].kind = 'interface';
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const { types: [left, parent, right] } = await assertGridReplay(diagram, result);
  assert.ok(parent.row < left.row && left.row === right.row);
  assert.equal(parent.col, (left.col + right.col) / 2);
  assert.equal(parent.x + parent.width / 2, (left.x + left.width / 2 + right.x + right.width / 2) / 2);
  assert.equal(routes(result.html).length, diagram.relationships.length);
});

test('partial placements, pinned geometry and inheritance errors still require an author decision', async () => {
  const diagram = gridDiagram('Tool hierarchy', [['editor', 'Editor'], ['tool', 'Tool']],
    [['extends', 'editor', 'tool', 'inheritance']]);
  for (const [mutate, error] of [
    [d => { d.types[0].row = 1; }, /needs grid row\/col/],
    [d => { d.relationships[0].fromSide = 'top'; }, /needs grid row\/col/],
    [d => { d.relationships[0].labelAt = [50, 90]; }, /needs grid row\/col/],
    [d => { d.meta.viewBox = [1024, 768]; }, /needs grid row\/col/],
    [d => { d.relationships.push({ from: 'tool', to: 'editor', kind: 'inheritance' }); }, /cycle/i],
  ]) {
    const candidate = structuredClone(diagram);
    mutate(candidate);
    const result = await render(candidate);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, error);
  }
});

test('a hierarchy can share a trunk below a taller neighbour without moving it', async () => {
  const diagram = gridDiagram('Adapters', [
    ['base', 'Adapter', 0, 0], ['config', 'Settings', 0, 1], ['local', 'Local', 1, 1], ['remote', 'Remote', 1, 2],
  ], [['one', 'local', 'base', 'inheritance'], ['two', 'remote', 'base', 'inheritance']]);
  diagram.types[1].attributes = Array.from({ length: 18 }, (_, i) => ({ name: 'field' + i, type: 'string' }));
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const boxes = typeBoxes(result.html);
  const neighbour = boxes.get('config');
  const paths = routes(result.html);
  assert.equal(paths.length, 2);
  assert.deepEqual(paths[0].points.slice(-2), paths[1].points.slice(-2));
  const junctionY = paths[0].points.at(-2)[1];
  assert.ok(junctionY > neighbour.y + neighbour.height && junctionY < boxes.get('local').y);
  assert.equal(neighbour.x, boxes.get('local').x);
});

test('Class marker capacity uses the resolved sides after a branch changes direction', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'class', meta: { title: 'Subscriptions', quality_profile: 'showcase' },
    types: [
      { id: 'event', kind: 'record', label: 'Event', row: 0, col: 0 },
      { id: 'listener', kind: 'interface', label: 'Listener', row: 0, col: 1 },
      { id: 'queue', kind: 'class', label: 'Queue', row: 1, col: 0 },
    ],
    relationships: [
      { from: 'event', to: 'listener', kind: 'dependency' },
      { from: 'queue', to: 'event', kind: 'composition' },
      { from: 'listener', to: 'queue', kind: 'composition' },
    ],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const target = typeBoxes(result.html).get('listener');
  const [incoming, , outgoing] = routes(result.html);
  assert.equal(incoming.points.at(-1)[0], target.x);
  assert.equal(outgoing.points[0][1], target.y + target.height);
});

test('a header-only Class hub leaves separate ports for all clients without inventing members', async () => {
  const clients = Array.from({ length: 9 }, (_, i) => ({ id: 'client' + i, label: 'Client' + i, kind: 'class' }));
  const diagram = {
    schema_version: 1, diagram_type: 'class', meta: { title: 'Clients', quality_profile: 'showcase' },
    types: [{ id: 'api', label: 'API', kind: 'interface' }, ...clients],
    relationships: clients.map(({ id }) => ({ from: id, to: 'api', kind: 'dependency' })),
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const ports = routes(result.html).map(entry => entry.points.at(-1));
  assert.equal(ports.length, clients.length);
  for (const [i, [x, y]] of ports.entries()) {
    for (const [a, b] of ports.slice(i + 1)) assert.ok(Math.hypot(x - a, y - b) >= 16);
  }
  await assertGridReplay(diagram, result);
});

test('a wide automatic class grid sizes relationship text for the desktop reader', async () => {
  const pipeline = ['order', 'invoice', 'ledger', 'archive', 'queue', 'send', 'receipt', 'retry', 'stop', 'log', 'audit'];
  const diagram = gridDiagram('Delivery pipeline', pipeline.map((id, i) => [id, id, Math.max(i - 4, 0), Math.min(i, 4)]),
    [['records', 'invoice', 'ledger', 'dependency', 'records']]);
  diagram.layout.gapX = 132;
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const checked = await runCliInProcess(['check', result.output, '--json']);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  const boxes = [...typeBoxes(result.html).values()];
  assert.equal(boxes[1].x - boxes[0].x - boxes[0].width, diagram.layout.gapX);
  const font = Number(svgOf(result.html).match(/font-size="([\d.]+)"[^>]*>records<\/text>/)[1]);
  const [label] = labelBoxes(result.html);
  assert.ok(label.width >= 'records'.length * font * 0.62 + 10, 'mask grows with the text');
});

test('crossed dependencies keep the two facing links straight and the authored cells in order', async () => {
  const diagram = gridDiagram('Store access', [
    ['users', 'Users', 0, 0], ['login', 'Login', 0, 1], ['audit', 'Audit', 1, 0], ['save', 'Save', 1, 1],
  ], [
    ['record', 'login', 'audit', 'dependency', 'logs'], ['check', 'save', 'users', 'dependency', 'checks'],
    ['load', 'login', 'users', 'dependency', 'loads'], ['write', 'save', 'audit', 'dependency', 'writes'],
  ]);
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const boxes = typeBoxes(result.html);
  assert.ok(boxes.get('login').y < boxes.get('save').y && boxes.get('users').x < boxes.get('login').x);
  const edges = routes(result.html);
  assert.deepEqual(edges.map(edge => [edge.from, edge.to]).sort(),
    diagram.relationships.map(edge => [edge.from, edge.to]).sort());
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
  assert.deepEqual(edges.filter(edge => edge.points.length === 2).map(edge => edge.id).sort(), ['load', 'write']);
  assert.ok(edges.every(edge => edge.points.length <= 5));
});

test('a class branch around an intervening type separates from the incoming arrows at each end', async () => {
  const diagram = gridDiagram('Store notifications', [
    ['cache', 'Cache', 0, 0], ['store', 'Store', 0, 1], ['jobs', 'Jobs', 1, 0],
    ['log', 'Logger', 1, 1], ['writer', 'Writer', 2, 0], ['events', 'Events', 2, 1],
  ], [
    ['reads', 'jobs', 'store', 'dependency', 'reads'], ['calls', 'writer', 'events', 'dependency', 'calls'],
    ['uses', 'cache', 'store', 'dependency', 'uses'], ['notifies', 'store', 'events', 'dependency', 'notifies'],
    ['sends', 'log', 'events', 'dependency', 'sends'],
  ]);
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
  const edges = routes(result.html);
  const ends = edges.filter(edge => edge.to === 'events').map(edge => edge.points.at(-1).join(','));
  assert.equal(new Set(ends).size, 3, 'the three incoming arrows have separate tips');
  assert.equal(edges.find(edge => edge.id === 'notifies').points.length, 4);
  assert.deepEqual(routeHugs(edges, typeBoxes(result.html)), []);
});

test('an automatic route around a single row blocker passes in two bends', async () => {
  const diagram = gridDiagram('Invoice recovery across an archive', [
    ['invoice', 'InvoiceService', 0, 0], ['archive', 'ArchiveSnapshot', 0, 1], ['recover', 'RecoveryWorker', 0, 2],
  ], [['requests_recovery', 'invoice', 'recover', 'dependency', 'requests recovery']]);
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(routes(result.html)[0].points.length, 4);
  assert.deepEqual(routeHugs(routes(result.html), typeBoxes(result.html)), []);

  const explicit = diagram.relationships[0];
  explicit.fromSide = 'right';
  explicit.toSide = 'left';
  explicit.via = [[342, 72], [342, 27], [663, 27], [663, 72]];
  const pinned = await render(diagram);
  assert.equal(pinned.status, 0, pinned.stdout + pinned.stderr);
  assert.deepEqual(routes(pinned.html)[0].points, [[227, 72], ...explicit.via, [687, 72]]);
  assert.deepEqual(typeBoxes(pinned.html), typeBoxes(result.html));
});

test('stacked generalizations keep vertical endpoints around an intervening class', async () => {
  for (const kind of ['inheritance', 'realization']) {
    const diagram = gridDiagram('Stacked hierarchy', [
      ['parent', 'Parent', 0, 0], ['middle', 'Middle', 1, 0], ['child', 'Child', 2, 0],
    ], [['generalizes', 'child', 'parent', kind]]);
    if (kind === 'realization') diagram.types[0].kind = 'interface';
    const result = await render(diagram);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const [route] = routes(result.html);
    const boxes = typeBoxes(result.html);
    const child = boxes.get('child'), parent = boxes.get('parent');
    const [start, exit] = route.points;
    const [approach, end] = route.points.slice(-2);
    assert.equal(start[1], child.y, `${kind} leaves the child's top face`);
    assert.equal(end[1], parent.y + parent.height, `${kind} enters the parent's bottom face`);
    assert.equal(start[0], exit[0]);
    assert.equal(approach[0], end[0]);
    assert.ok(exit[1] < start[1] && approach[1] > end[1]);
  }
});

test('a return next to an implementation reaches the other face without crossing it twice', async () => {
  const type = (id, kind, row, col, width, fields) => ({
    id, label: id, kind, row, col, width,
    attributes: Array.from({ length: fields }, (_, i) => ({ name: 'field' + i, type: 'int' })),
  });
  const diagram = {
    schema_version: 1, diagram_type: 'class', meta: { title: 'Service contract', quality_profile: 'showcase' },
    types: [
      type('task', 'record', 1, 1, 300, 4), type('contract', 'interface', 0, 1, 300, 10),
      type('service', 'class', 2, 0, 260, 2), type('read', 'interface', 0, 0, 290, 2),
      type('result', 'record', 1, 0, 210, 4),
    ],
    relationships: [
      { id: 'implementation', from: 'service', to: 'contract', kind: 'realization' },
      { id: 'reader', from: 'contract', to: 'read', kind: 'association' },
      { id: 'returns', from: 'contract', to: 'result', kind: 'dependency', label: 'returns' },
      { id: 'reads', from: 'read', to: 'result', kind: 'dependency' },
    ],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(routes(result.html).length, diagram.relationships.length);
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
  assert.ok(routes(result.html).find(route => route.from === 'contract' && route.to === 'result').points.length <= 3);
});

test('opposite directions keep distinct lanes between offset classes', async () => {
  const diagram = gridDiagram('Nested store references', [
    ['store', 'DocumentStore', 0, 1], ['preview', 'DocumentPreview', 1, 0],
    ['library', 'DocumentLibrary', 1, 1], ['document', 'DocumentRevision', 1, 2],
  ], [
    ['a_document', 'store', 'document', 'dependency', 'reads revision'],
    ['b_library', 'store', 'library', 'dependency', 'lists files'],
    ['c_preview', 'store', 'preview', 'dependency', 'loads preview'],
    ['d_preview', 'preview', 'store', 'association', 'references storage'],
    ['e_document', 'document', 'store', 'association', 'references storage'],
  ]);
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const routeEntries = routes(result.html).map(route => ({ relation: route, points: route.points }));
  assert.equal(routeEntries.length, diagram.relationships.length);
  assert.deepEqual(collectAmbiguousCorridors({ routedRelations: routeEntries, includeSharedEndpoints: () => true }), []);
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
});
