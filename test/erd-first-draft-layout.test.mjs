import { runRendererInProcess } from './helpers/renderer.mjs';
import { test } from 'node:test';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { properSegmentIntersection, rectsOverlap } from '../archify/renderers/shared/geometry.mjs';
import { closeParallelRuns } from '../archify/renderers/architecture/routing-geometry.mjs';
import { compileErd } from '../archify/renderers/erd/render-erd.mjs';
import { routeHugs } from './helpers/route-hugs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'erd', 'render-erd.mjs');
const checker = path.join(skillRoot, 'scripts', 'check-render-output.mjs');
const fixtures = path.join(__dirname, 'fixtures', 'erd-first-draft');
// The crow's foot reaches this far from the table edge and is 16 units tall.
const GLYPH_REACH = 24;
const GLYPH_HALF = 8;

async function render(diagram, env = process.env) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-erd-first-draft-'));
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const result = await runRendererInProcess([renderer, input, output], { cwd: directory, env });
  return { ...result, output, html: result.status === 0 ? fs.readFileSync(output, 'utf8') : '' };
}

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
const svgOf = (html) => html.match(/<svg\b[\s\S]*?<\/svg>/i)[0];

function entityBoxes(html) {
  const boxes = new Map();
  for (const match of svgOf(html).matchAll(/data-node-id="([a-z_]+)"[\s\S]{0,500}?<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="[\d.]+" class="c-database(?: er-table)?"/g)) {
    boxes.set(match[1], { x: +match[2], y: +match[3], width: +match[4], height: +match[5] });
  }
  return boxes;
}

function routes(html) {
  return [...svgOf(html).matchAll(/<path\b[^>]*marker-end[^>]*>/g)].map((match) => attrs(match[0]))
    .filter((route) => route['data-edge-from'] && route['data-composition-points'])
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

// The box a cardinality glyph occupies at a route end lying on a table edge.
function glyphBox([x, y], box) {
  const near = (a, b) => Math.abs(a - b) < 0.5;
  if (near(x, box.x)) return { x: x - GLYPH_REACH, y: y - GLYPH_HALF, width: GLYPH_REACH, height: GLYPH_HALF * 2 };
  if (near(x, box.x + box.width)) return { x, y: y - GLYPH_HALF, width: GLYPH_REACH, height: GLYPH_HALF * 2 };
  if (near(y, box.y)) return { x: x - GLYPH_HALF, y: y - GLYPH_REACH, width: GLYPH_HALF * 2, height: GLYPH_REACH };
  return { x: x - GLYPH_HALF, y, width: GLYPH_HALF * 2, height: GLYPH_REACH };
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

function assertLabelsClear(html) {
  const boxes = entityBoxes(html);
  const glyphs = routes(html).flatMap((route) => [
    glyphBox(route.points[0], boxes.get(route.from)),
    glyphBox(route.points.at(-1), boxes.get(route.to)),
  ]);
  const labels = labelBoxes(html);
  assert.ok(labels.length > 0, 'the fixture draws relationship labels');
  for (const label of labels) {
    for (const [id, box] of boxes) assert.ok(!rectsOverlap(label, box), `label ${label.id} overlaps table ${id}`);
    for (const glyph of glyphs) assert.ok(!rectsOverlap(label, glyph), `label ${label.id} covers a cardinality glyph`);
  }
}

for (const name of ['blog', 'shop', 'warehouse']) {
  test(`unpinned ERD first draft "${name}" renders at showcase with clear labels and no crossings`, async () => {
    const diagram = JSON.parse(fs.readFileSync(path.join(fixtures, `${name}.erd.json`), 'utf8'));
    assert.equal(diagram.meta.quality_profile, 'showcase');
    const result = await render(diagram);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertLabelsClear(result.html);
    assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: name === 'warehouse' }), []);
    const drawnRoutes = routes(result.html);
    if (name === 'warehouse') {
      const delivery = drawnRoutes.find(({ id }) => id === 'purchase_orders_warehouses');
      assert.ok(delivery.points.length - 2 <= 3, 'the bypass drops its extra approach bend');
    }
    // A detour keeps a readable gap from the tables it passes (warehouse used
    // to run 3 units along the products table for its full width).
    assert.deepEqual(routeHugs(drawnRoutes, entityBoxes(result.html)), []);
    const check = await runRendererInProcess([checker, result.output]);
    assert.equal(check.status, 0, check.stdout);
  });
}

test('empty ERD waypoints leave the warehouse bypass automatic without changing the input', () => {
  const diagram = JSON.parse(fs.readFileSync(path.join(fixtures, 'warehouse.erd.json'), 'utf8'));
  const expected = compileErd(diagram, {}).buildLayoutReport();
  for (const edge of diagram.relationships) edge.via = [];
  const original = structuredClone(diagram);
  const result = compileErd(diagram, {});
  assert.ok(result.automaticGridFits());
  assert.deepEqual(result.buildLayoutReport(), expected);
  assert.deepEqual(diagram, original);
});

test('a fan with a peer link preserves authored row spacing', () => {
  const peers = ['a', 'b', 'c', 'd', 'e', 'f'];
  const diagram = {
    schema_version: 1, diagram_type: 'erd',
    meta: { title: 'Fan', quality_profile: 'showcase' },
    layout: { mode: 'grid', gapY: 52 },
    entities: ['hub', ...peers].map(id => ({ id, label: id, attributes: [{ name: 'id', type: 'int' }] })),
    relationships: [...peers.map(to => ({ from: 'hub', to })), { from: 'a', to: 'b' }]
      .map(edge => ({ ...edge, fromCardinality: 'one', toCardinality: 'many' })),
  };
  const result = compileErd(diagram, {});
  assert.ok(result.automaticGridFits());
  const { entities } = result.buildLayoutReport();
  const rows = [...new Set(entities.map(table => table.y))].sort((a, b) => a - b);
  assert.ok(rows.length > 1);
  for (const [index, y] of rows.slice(1).entries()) {
    assert.equal(y - rows[index] - entities[0].height, diagram.layout.gapY);
  }
});

for (const [purpose, count, width] of [
  ['a cross-domain foreign key', 7],
  ['a narrow table with twelve references', 12, 211],
]) {
  test(`a short ERD hub keeps ${purpose} readable without authored cells`, async () => {
    const peers = ['teams', 'members', 'invoices', 'orders', 'sessions', 'refunds', 'profiles',
      'files', 'notes', 'keys', 'tokens', 'jobs'].slice(0, count);
    const accounts = { id: 'accounts', label: 'Accounts', tag: 'Customer records', width,
      attributes: [{ name: 'id', type: 'INT', key: 'pk' }] };
    const tables = peers.map((id, i) => ({
      id, label: id, tag: !width && i < 4 ? accounts.tag : 'Account activities',
      attributes: [
        { name: 'id', type: 'INT', key: 'pk' },
        { name: 'account_id', type: 'INT', key: 'fk', references: 'accounts.id' },
      ],
    }));
    const relationships = peers.map((id, i) => ({
      id: 'ref_' + id, identifying: i % 2 === 0,
      ...(i % 3 === 0
        ? { from: 'accounts', to: id, fromCardinality: 'one', toCardinality: 'many', label: 'has' }
        : { from: id, to: 'accounts', fromCardinality: 'many', toCardinality: 'one', label: 'owned by' }),
    }));
    if (!width) {
      tables.find(table => table.id === 'orders').attributes.push(
        { name: 'session_id', type: 'INT', key: 'fk', references: 'sessions.id' });
      relationships.push({ id: 'session', from: 'orders', to: 'sessions', label: 'placed in',
        fromCardinality: 'many', toCardinality: 'one' });
    }
    const entities = [accounts, ...tables];
    const diagram = {
      schema_version: 1, diagram_type: 'erd',
      meta: { title: 'Account data', quality_profile: 'showcase', output: 'accounts.html' },
      entities, relationships,
    };
    const result = await render(diagram);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const boxes = entityBoxes(result.html);
    const edges = routes(result.html);
    assert.deepEqual(edges.map(({ id, from, to }) => [id, from, to]),
      relationships.map(({ id, from, to }) => [id, from, to]));
    assert.equal(boxes.size, entities.length);
    if (width) assert.equal(boxes.get(accounts.id).width, width);
    assert.ok(new Set([...boxes.values()].map(box => box.y)).size <= Math.ceil(count / 2) + 1,
      'the peers fit in two columns instead of one long stack');
    if (!width) {
      const reflow = await render(diagram, { ...process.env, ARCHIFY_AUTOMATIC_REFLOW: '1' });
      assert.equal(reflow.status, 0, reflow.stderr);
      assert.ok(new Set([...entityBoxes(reflow.html).values()].map(box => box.y)).size <= Math.ceil(count / 2) + 1,
        'automatic reflow should exhaust clear fan layouts before stacking');
      assert.deepEqual(properCrossings(reflow.html, { includeSharedEndpoints: true }), []);
    }
    assertLabelsClear(result.html);
    assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
    const glyphs = edges.flatMap(edge => [
      glyphBox(edge.points[0], boxes.get(edge.from)), glyphBox(edge.points.at(-1), boxes.get(edge.to)),
    ]);
    for (const [i, glyph] of glyphs.entries()) {
      assert.ok(!glyphs.slice(0, i).some(other => rectsOverlap(glyph, other)), 'cardinalities stay distinct');
    }
    const bands = [...svgOf(result.html).matchAll(/data-domain-band="([^"]+)"[^>]*>\s*<rect ([^>]+)>\s*<rect ([^>]+)>/g)];
    assert.equal(bands.length, 2);
    for (const [, tag, band, pill] of bands) {
      const [domain, caption] = [band, pill].map(text => {
        const { x, y, width, height } = attrs(text);
        return { x: +x, y: +y, width: +width, height: +height };
      });
      for (const table of entities) assert.equal(rectsOverlap(domain, boxes.get(table.id)), tag === table.tag);
      for (const glyph of glyphs) assert.ok(!rectsOverlap(glyph, caption), 'a domain title must not hide a marker');
    }
    const check = await runRendererInProcess([checker, result.output]);
    assert.equal(check.status, 0, check.stdout);
  });
}

test('shared ERD ports keep identifying relationships separate from a dashed trunk', async () => {
  const tables = ['accounts', 'billing', 'teams', 'orders', 'sessions', 'prefs'];
  const diagram = {
    schema_version: 1, diagram_type: 'erd',
    meta: { title: 'Account data', quality_profile: 'showcase', output: 'accounts.html' },
    entities: tables.map(id => ({
      id, label: id, tag: id === 'accounts' ? 'Users' : 'Account data',
      attributes: [
        { name: 'id', type: 'INT', key: 'pk' },
        ...(id === 'accounts'
          ? ['name', 'email', 'locale', 'status', 'address'].map(name => ({ name, type: 'TEXT' }))
          : [{ name: 'account_id', type: 'INT', key: 'fk', references: 'accounts.id' }]),
      ],
    })),
    relationships: ['prefs', 'teams', 'orders', 'billing', 'sessions'].map((from, index) => ({
      id: 'ref_' + from, from, to: 'accounts', identifying: from === 'orders',
      fromCardinality: 'many', toCardinality: 'one', label: ['has', 'for', 'owns', 'owns', 'owns'][index],
    })),
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assertLabelsClear(result.html);
  assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
  const edges = routes(result.html);
  const solid = edges.find(edge => edge.from === 'orders');
  for (const dashed of edges.filter(edge => edge !== solid)) {
    assert.deepEqual([...closeParallelRuns(solid.points, dashed.points, 8)], []);
  }
});

for (const tall of [false, true]) {
  test(`solid and dashed keys stay distinct ${tall ? 'around intervening tables' : 'when a pair of branches must move together'}`, async () => {
    const parents = tall ? ['members', 'projects'] : ['projects', 'members'];
    const leaves = ['orders', 'reports', 'notes', 'events'];
    const diagram = {
      schema_version: 1, diagram_type: 'erd',
      meta: { title: 'Activity', quality_profile: 'showcase', output: 'activity.html' },
      layout: { mode: 'grid' },
      entities: ['projects', 'members', ...leaves].map((id, i) => ({
        id, label: id, row: i < 2 ? 0 : i - 1, col: i < 2 ? i : Number(!tall),
        attributes: [
          { name: 'id', type: 'INT', key: 'pk' },
          ...(i < 2 ? [] : [{ name: 'parent_id', type: 'INT', key: 'fk', references: parents[i % 2] + '.id' }]),
          ...(tall ? ['name', 'owner', 'region', 'status', 'date'].map(name => ({ name, type: 'TEXT' })) : []),
        ],
      })),
      relationships: leaves.map((from, i) => ({
        id: 'ref_' + from, from, to: parents[i % 2], identifying: i < 2, fromCardinality: 'many', toCardinality: 'one',
      })),
    };
    const result = await render(diagram);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const boxes = entityBoxes(result.html);
    const column = boxes.get(tall ? 'projects' : 'members').x;
    for (const id of leaves) assert.equal(boxes.get(id).x, column);
    const edges = routes(result.html);
    assert.equal(edges.length, leaves.length);
    assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
    for (const parent of parents) {
      const [solid, dashed] = edges.filter(edge => edge.to === parent);
      assert.deepEqual([...closeParallelRuns(solid.points, dashed.points, 8)], []);
    }
  });
}

test('diagonal foreign keys leave the central gap clear without moving a pinned port', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'erd', meta: { title: 'Sales', quality_profile: 'showcase' },
    layout: { mode: 'grid' },
    entities: ['invoices', 'offices', 'sales', 'clients'].map((id, index) => ({
      id, label: id, col: index % 2, row: Math.floor(index / 2), attributes: [{ name: 'id', type: 'int', key: 'pk' }],
    })),
    relationships: [
      { id: 'billing', from: 'invoices', to: 'clients', label: 'bills', fromCardinality: 'many', toCardinality: 'one' },
      { id: 'sales_region', from: 'offices', to: 'sales', label: 'owns', fromCardinality: 'one', toCardinality: 'many' },
    ],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(properCrossings(result.html), []);
  assertLabelsClear(result.html);
  const edges = routes(result.html);
  assert.equal(edges.length, diagram.relationships.length);
  assert.ok(edges.every(edge => edge.points.length <= 5), 'a diagonal link needs at most three bends');

  diagram.meta.quality_profile = 'standard';
  diagram.relationships[1].fromSide = 'bottom';
  diagram.relationships[1].toSide = 'top';
  const pinned = await render(diagram);
  assert.equal(pinned.status, 0, pinned.stdout + pinned.stderr);
  const tables = entityBoxes(pinned.html);
  assert.deepEqual(tables, entityBoxes(result.html));
  const { points } = routes(pinned.html).find(edge => edge.id === 'sales_region');
  assert.equal(points[0][1], tables.get('offices').y + tables.get('offices').height);
  assert.equal(points.at(-1)[1], tables.get('sales').y);
});

test('aligned peers at different depths approach a shared table face in reading order', async () => {
  const table = (id, row, col) => ({ id, label: id, row, col, attributes: [
    { name: 'id', type: 'bigint', key: 'pk' },
    { name: 'name', type: 'text' },
    { name: 'status', type: 'text' },
    { name: 'created', type: 'date' },
  ] });
  const diagram = {
    schema_version: 1,
    diagram_type: 'erd',
    meta: { title: 'Shared table face', locale: 'en', quality_profile: 'showcase' },
    layout: { mode: 'grid' },
    entities: [table('hub', 1, 0), table('near', 0, 1), table('far', 0, 2)],
    relationships: [
      { id: 'a_far', from: 'hub', to: 'far', fromCardinality: 'one', toCardinality: 'many', identifying: false, label: 'far link' },
      { id: 'z_near', from: 'near', to: 'hub', fromCardinality: 'many', toCardinality: 'one', identifying: true, label: 'near link' },
    ],
  };
  for (const relationships of [diagram.relationships, [...diagram.relationships].reverse()]) {
    const result = await render({ ...diagram, relationships });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const hub = entityBoxes(result.html).get('hub');
    const [farX, farY] = routes(result.html).find(({ id }) => id === 'a_far').points[0];
    const [nearX, nearY] = routes(result.html).find(({ id }) => id === 'z_near').points.at(-1);
    assert.equal(farX, hub.x + hub.width);
    assert.equal(nearX, farX);
    assert.ok(farY - nearY >= 16, 'the nearer peer uses the port toward its row with room between glyphs');
    assert.deepEqual(properCrossings(result.html, { includeSharedEndpoints: true }), []);
    assertLabelsClear(result.html);
  }
});

const twoTables = (relationship, extra = {}) => ({
  schema_version: 1,
  diagram_type: 'erd',
  meta: { title: 'Label gap', locale: 'en', quality_profile: 'showcase' },
  layout: { mode: 'grid', gapX: 56 },
  entities: [
    { id: 'left', label: 'left', row: 0, col: 0, attributes: [{ name: 'id', type: 'bigint', key: 'pk' }] },
    { id: 'right', label: 'right', row: 0, col: 1, attributes: [{ name: 'id', type: 'bigint', key: 'pk' }, { name: 'left_id', type: 'bigint', key: 'fk', references: 'left.id' }] },
  ],
  relationships: [{ id: 'right_left', from: 'right', to: 'left', fromCardinality: 'many', toCardinality: 'one', ...relationship }],
  ...extra,
});

test('non-empty ERD waypoints keep the authored detour', () => {
  const via = [[448, 180], [152, 180]];
  const diagram = twoTables({ fromSide: 'bottom', toSide: 'bottom', via });
  const result = compileErd(diagram, {});
  assert.ok(result.automaticGridFits());
  assert.deepEqual(result.buildLayoutReport().relationships[0].points.slice(1, -1), via);
});

test('automatic ERD placement rejects unavoidable crossings at showcase quality', async () => {
  const left = ['a', 'b', 'c'], right = ['d', 'e', 'f'];
  const result = await render(twoTables({}, {
    entities: [...left, ...right].map(id => ({
      id, label: id, attributes: [{ name: 'id', type: 'int' }, { name: 'name', type: 'text' }],
    })),
    relationships: left.flatMap(from => right.map(to => ({
      from, to, fromCardinality: 'one', toCardinality: 'many',
    }))),
  }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /composition\/proper-crossing/);
  assert.ok(!fs.existsSync(result.output));
});

test('coordinate-free ERD packs interleaved domains into solid blocks and preserves every field and edge', async () => {
  const diagram = twoTables({});
  delete diagram.layout;
  diagram.entities = [
    ['projects', 'Delivery'], ['people', 'Accounts'], ['tasks', 'Delivery'], ['keys', 'Accounts'],
    ['sessions', 'Accounts'], ['comments', 'Delivery'], ['owners', 'Accounts'], ['notes', 'Delivery'],
    ['profiles', 'Accounts'], ['logs', 'Delivery'],
  ].map(([id, tag], i) => ({
    id, tag, label: id, attributes: [
      { name: 'id', type: 'bigint', key: 'pk' },
      ...Array.from({ length: i % 4 }, (_, k) => ({ name: 'text_' + k, type: 'text' })),
    ],
  }));
  diagram.relationships = [
    ['projects', 'people'], ['tasks', 'projects'], ['comments', 'tasks'], ['keys', 'people'],
    ['sessions', 'keys'], ['owners', 'profiles'], ['logs', 'notes'],
  ].map(([from, to]) => ({
    from, to, id: from + '_' + to, label: 'uses', fromCardinality: 'many', toCardinality: 'one',
  }));
  const result = await render(diagram);
  const input = path.join(path.dirname(result.output), 'candidate.json');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(fs.readFileSync(input, 'utf8'), JSON.stringify(diagram));
  const inspected = await runRendererInProcess([renderer, input, result.output, '--layout-json']);
  assert.equal(inspected.status, 0, inspected.stdout + inspected.stderr);
  const { entities, relationships, viewBox } = JSON.parse(inspected.stdout);
  assert.deepEqual(entities.map(table => [table.id, table.attributes]),
    diagram.entities.map(table => [table.id, table.attributes.map(field => field.name)]));
  const endpoints = ({ from, to, fromCardinality, toCardinality }) => [from, to, fromCardinality, toCardinality];
  assert.deepEqual(relationships.map(endpoints), diagram.relationships.map(endpoints));
  assert.deepEqual([...svgOf(result.html).matchAll(/data-domain-band="([^"]+)"/g)].map(match => match[1]),
    ['Delivery', 'Accounts']);
  assert.equal(new Set(entities.map(table => table.row + ',' + table.col)).size, entities.length);
  for (const tag of ['Delivery', 'Accounts']) {
    const group = entities.filter((_, i) => diagram.entities[i].tag === tag);
    const span = axis => Math.max(...group.map(box => box[axis])) - Math.min(...group.map(box => box[axis])) + 1;
    assert.equal(span('row') * span('col'), group.length);
  }
  assert.ok(viewBox[0] <= 1395);
  assert.deepEqual(properCrossings(result.html), []);
  assertLabelsClear(result.html);
});

test('unplaced tables of different heights can share a straight horizontal lane', async () => {
  const diagram = twoTables({ label: 'belongs to' });
  for (const entity of diagram.entities) {
    delete entity.row;
    delete entity.col;
  }
  diagram.entities[1].attributes.push(...Array.from({ length: 9 }, (_, i) => ({ name: 'memo_' + i, type: 'text' })));
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const [{ points }] = routes(result.html);
  assert.equal(points.length, 2);
  assert.equal(points[0][1], points[1][1]);
  assertLabelsClear(result.html);
  for (const pin of [d => { d.entities[0].col = 0; }, d => { d.relationships[0].labelDx = 0; }]) {
    const fixed = structuredClone(diagram);
    pin(fixed);
    const missing = await render(fixed);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stdout + missing.stderr, /needs pos|row\/col/);
  }
});

test('a grid-owned gap widens to hold its label clear of both cardinality glyphs', async () => {
  const result = await render(twoTables({ label: 'settled by invoice' }));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const boxes = entityBoxes(result.html);
  const [label] = labelBoxes(result.html);
  const gap = boxes.get('right').x - (boxes.get('left').x + boxes.get('left').width);
  assert.ok(gap >= label.width + GLYPH_REACH * 2, `gap ${gap} must hold the ${label.width}-unit label and both glyphs`);
  assertLabelsClear(result.html);
});

test('an unlabelled grid keeps the authored gap', async () => {
  const result = await render(twoTables({}));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const boxes = entityBoxes(result.html);
  assert.equal(boxes.get('right').x - (boxes.get('left').x + boxes.get('left').width), 56);
});

test('absolute geometry keeps the authored gap so pinned coordinates stay meaningful', async () => {
  const pinned = twoTables({ label: 'settled by invoice', labelDx: 0 });
  pinned.relationships.push({ id: 'left_self', from: 'left', to: 'right', fromCardinality: 'one', toCardinality: 'many', via: [[300, 20]] });
  pinned.relationships.pop();
  pinned.entities[1].pos = [328, 40];
  const result = await render(pinned);
  // The 56-unit corridor cannot hold the pinned label, so the author still
  // gets the overlap diagnostic instead of a silently moved table.
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /Label "settled by invoice" overlaps entity/);
});

test('pinned ERD routes with empty via arrays preserve midpoint anchors instead of spreading ports', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'erd',
    meta: { title: 'Pinned midpoint', output: 'pinned-midpoint.html' },
    layout: { mode: 'grid' },
    entities: [
      { id: 'a', label: 'A', row: 0, col: 0, attributes: [{ name: 'id', type: 'int', key: 'pk' }] },
      { id: 'b', label: 'B', row: 0, col: 1, attributes: [{ name: 'id', type: 'int', key: 'pk' }] },
      { id: 'c', label: 'C', row: 1, col: 1, attributes: [{ name: 'id', type: 'int', key: 'pk' }] },
    ],
    relationships: [
      { id: 'ab', from: 'a', to: 'b', fromCardinality: 'one', toCardinality: 'many', fromSide: 'right', toSide: 'left', via: [] },
      { id: 'ac', from: 'a', to: 'c', fromCardinality: 'one', toCardinality: 'many', fromSide: 'right', toSide: 'left' },
    ],
  };
  const result = await render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const boxes = entityBoxes(result.html);
  const midY = boxes.get('a').y + boxes.get('a').height / 2;
  const ab = routes(result.html).find(edge => edge.from === 'a' && edge.to === 'b');
  assert.ok(ab && ab.points.length === 2, JSON.stringify(ab));
  assert.equal(ab.points[0][1], midY, 'explicit empty via on pinned grid must stay at the side midpoint');
  assert.equal(ab.points[1][1], midY, 'explicit empty via on pinned grid must arrive at the side midpoint');
});
