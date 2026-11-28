import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectAmbiguousCorridors, properSegmentIntersection } from '../archify/renderers/shared/geometry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'dataflow', 'render-dataflow.mjs');
const cli = path.join(skillRoot, 'bin', 'archify.mjs');
const fixture = path.join(__dirname, 'fixtures', 'dataflow-first-draft', 'ml-features.dataflow.json');

function render(diagram, env = process.env) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dataflow-first-draft-'));
  const input = path.join(directory, 'candidate.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const result = spawnSync(process.execPath, [renderer, input, output], { cwd: directory, encoding: 'utf8', env });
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

for (const [name, pin] of [['without a crossing', {}], ['with a source side pin', { fromSide: 'right' }],
  ['with a target side pin', { toSide: 'left' }],
  ['with an explicit zero label offset', { labelDx: 0 }]]) {
  test(`a stage-skipping flow remains readable ${name}`, t => {
    const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
    Object.assign(diagram.flows.find(flow => flow.from === 'store' && flow.to === 'serve'), pin);
    const env = { ...process.env, ARCHIFY_QUALITY_PROFILE: 'showcase' };
    const result = render(diagram, env);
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
    const checked = spawnSync(process.execPath, [cli, 'check', result.output, '--json'], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
    const metrics = JSON.parse(checked.stdout).composition.metrics;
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
      const validation = spawnSync(process.execPath, [cli, 'validate', 'dataflow', result.input, '--quality', 'showcase', '--json'], { encoding: 'utf8' });
      assert.equal(validation.status, 0, validation.stdout + validation.stderr);
    }
  });
}

test('a distant foreign pinned label still allows a crossing-free lookup bypass', t => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const accounts = diagram.flows.find(flow => flow.label === 'accounts');
  accounts.labelAt = [165, 440];
  const result = render(diagram);
  t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const checked = spawnSync(process.execPath, [cli, 'check', result.output, '--json'], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  const metrics = JSON.parse(checked.stdout).composition.metrics;
  assert.equal(metrics.properCrossings, 0);
  assert.equal(metrics.resolvedCrossovers, 0);
  const label = result.html.match(/<text\b[^>]*>accounts<\/text>/);
  assert.ok(label, 'the accounts label is drawn');
  const { x, y } = attrs(label[0]);
  assert.deepEqual([Number(x), Number(y)], accounts.labelAt);
});

test('a lookup bypass cannot cross an authored straight run at a redundant waypoint', t => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  diagram.nodes.push({ id: 'archive', type: 'database', label: 'Archive', stage: 0, row: 4 });
  const waypoint = [530, 552];
  diagram.flows.push({
    from: 'registry', to: 'archive', label: 'archive', labelSegment: 2,
    fromSide: 'bottom', toSide: 'right', via: [waypoint, [530, 613]],
  });
  const result = render(diagram);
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

test('automatic crossing optimization does not replace a readable port bridge with a micro jog', t => {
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
    const result = render(diagram);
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

test('ordinary routing treats a straight-through authored via as the interior of its line', t => {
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
  const automatic = render(diagram);
  t.after(() => fs.rmSync(path.dirname(automatic.input), { recursive: true, force: true }));
  assert.equal(automatic.status, 0, automatic.stdout + automatic.stderr);
  const [across, down] = routes(automatic.html);
  assert.deepEqual(across.points.slice(1, -1), diagram.flows[0].via);
  const [start, end] = [across.points[0], across.points.at(-1)];
  assert.ok(down.points.slice(1).every((point, index) =>
    !properSegmentIntersection(start, end, down.points[index], point)),
  'the automatic flow detours around the authored straight run');

  diagram.flows[1].route = 'straight';
  const authored = render(diagram);
  t.after(() => fs.rmSync(path.dirname(authored.input), { recursive: true, force: true }));
  assert.notEqual(authored.status, 0);
  assert.match(authored.stderr, /composition\/proper-crossing[^\n]*at \[315, 271\]/);

  diagram.meta.quality_profile = 'standard';
  diagram.flows[1].labelAt = [315, 201];
  const standard = render(diagram);
  t.after(() => fs.rmSync(path.dirname(standard.input), { recursive: true, force: true }));
  assert.equal(standard.status, 0, standard.stdout + standard.stderr);
  const checked = spawnSync(process.execPath, [cli, 'check', standard.output, '--json'], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.equal(JSON.parse(checked.stdout).composition.metrics.properCrossings, 1);
});

test('a pinned dataflow route keeps its geometry and its crossing diagnostic', () => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  for (const flow of diagram.flows) flow.route = 'auto';
  diagram.flows.find((flow) => flow.from === 'store' && flow.to === 'serve').route = 'straight';
  diagram.flows.find((flow) => flow.from === 'train' && flow.to === 'registry').route = 'straight';
  const result = render(diagram);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /proper-crossing/);
});

test('retaining an automatic crossing does not merge two independent branches', () => {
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
  const result = render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const rendered = routes(result.html);
  assert.deepEqual(rendered.map(({ from, to }) => [from, to]), diagram.flows.map(({ from, to }) => [from, to]));
  assert.deepEqual(collectAmbiguousCorridors({
    routedRelations: rendered.map(route => ({ relation: route, points: route.points })),
  }), [], 'independent branches must retain separate corridors');
});

test('a cheaper crossover cannot retain a route through intervening nodes', () => {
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
  const result = render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(routes(result.html).map(({ from, to }) => [from, to]),
    diagram.flows.map(({ from, to }) => [from, to]));
  const checked = spawnSync(process.execPath, [cli, 'check', result.output, '--json'], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('automatic independent branches keep separate corridors even without a proper crossing', () => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Parallel branches', quality_profile: 'showcase', output: 'parallel.html' },
    stages: ['Source', 'Destination'].map(label => ({ label })),
    nodes: [['a', 0, 0], ['b', 1, 3], ['c', 0, 1], ['d', 1, 4]]
      .map(([id, stage, row]) => ({ id, type: 'backend', label: id.toUpperCase(), stage, row })),
    flows: [{ from: 'a', to: 'b', label: 'one' }, { from: 'c', to: 'd', label: 'two' }],
  };
  const result = render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(collectAmbiguousCorridors({
    routedRelations: routes(result.html).map(route => ({ relation: route, points: route.points })),
  }), []);
});

for (const vertical of [false, true]) {
  test(`automatic ${vertical ? 'vertical' : 'horizontal'} routes avoid an intervening node without a perimeter excursion`, () => {
    const diagram = {
      schema_version: 1, diagram_type: 'dataflow',
      meta: { title: 'Skip a stage or row', quality_profile: 'showcase', output: 'skip.html' },
      stages: ['Source', 'Middle', 'Destination'].map(label => ({ label })),
      nodes: ['source', 'middle', 'destination'].map((id, index) => ({
        id, type: 'backend', label: id, stage: vertical ? 0 : index, row: vertical ? index : 0,
      })),
      flows: [{ from: 'source', to: 'destination', label: 'skip' }],
    };
    const result = render(diagram);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const [route] = routes(result.html);
    const distance = route.points.slice(1).reduce((sum, point, index) => sum
      + Math.abs(point[0] - route.points[index][0]) + Math.abs(point[1] - route.points[index][1]), 0);
    const direct = Math.abs(route.points.at(-1)[0] - route.points[0][0])
      + Math.abs(route.points.at(-1)[1] - route.points[0][1]);
    assert.ok(distance < direct * 2.1, 'a local obstacle should only need a local detour');
    assert.ok(route.points.length <= 6, 'a single obstacle needs at most four bends');
    const checked = spawnSync(process.execPath, [cli, 'check', result.output, '--json'], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);

    diagram.flows[0].route = 'straight';
    const pinned = render(diagram);
    assert.notEqual(pinned.status, 0, 'explicit straight route must not be silently changed');
    assert.match(pinned.stdout + pinned.stderr, /edge-through-node/);
  });
}

test('two automatic arrivals on one side of a tall node keep at least 16px between their ports', () => {
  const diagram = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  const result = render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const arrivals = routes(result.html).filter((route) => route.to === 'fe').map((route) => route.points.at(-1));
  assert.ok(arrivals.length >= 2, `expected at least two arrivals into fe, got ${arrivals.length}`);
  const ys = arrivals.map((point) => point[1]).sort((a, b) => a - b);
  for (let index = 1; index < ys.length; index += 1) {
    assert.ok(ys[index] - ys[index - 1] >= 16, `ports ${ys[index - 1]} and ${ys[index]} are only ${ys[index] - ys[index - 1]}px apart`);
  }
});

test('overlapping obstructed presets can be repaired without blocking each other', () => {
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
    const result = render({ ...diagram, flows });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(routes(result.html).map(({ from, to }) => [from, to]),
      flows.map(({ from, to }) => [from, to]));
    const checked = spawnSync(process.execPath, [cli, 'check', result.output, '--json'], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  }
  diagram.flows[0].route = 'straight';
  const pinned = render(diagram);
  assert.notEqual(pinned.status, 0, 'an obstructed authored route must remain authoritative');
  assert.match(pinned.stdout + pinned.stderr, /edge-through-node/);
});

test('automatic detours cross stage frames without following their borders', () => {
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
  const result = render(diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(routes(result.html).map(({ from, to }) => [from, to]),
    diagram.flows.map(({ from, to }) => [from, to]));
  const checked = spawnSync(process.execPath, [cli, 'check', result.output, '--json'], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('omitted rows align independent branches while explicit rows and flow pins stay authoritative', t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Two independent branches', output: 'branches.html', quality_profile: 'showcase' },
    stages: ['Input', 'Worker', 'Output'].map(label => ({ label })),
    nodes: [['a', 0, 0], ['b', 0, 2], ['y', 1], ['idle', 1, 1], ['x', 1], ['c', 2, 0], ['d', 2, 2]]
      .map(([id, stage, row]) => ({ id, stage, row, type: 'backend', label: id })),
    flows: [['a', 'x'], ['b', 'y'], ['x', 'c'], ['y', 'd']]
      .map(([from, to]) => ({ from, to, label: from + to, route: 'auto' })),
  };
  function draw(input) {
    const result = render(input);
    t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
    assert.equal(result.status, 0, result.stderr);
    return result.html;
  }
  const declared = { ...diagram, nodes: diagram.nodes.map(node => ({
    ...node, row: node.row ?? (node.id === 'y' ? 0 : 2),
  })) };
  const explicit = draw(declared);
  const automatic = draw(diagram);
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
  const pinned = draw(diagram);
  assert.ok(nodeBox(pinned, 'y').y < nodeBox(pinned, 'x').y);
  for (const node of diagram.nodes) assert.deepEqual(nodeBox(pinned, node.id), nodeBox(explicit, node.id));
});

test('automatic placement skips a row blocked by a taller pinned node', t => {
  const result = render({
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
  test(`automatic placement ${name}`, t => {
    const result = render({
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

test('automatic row swaps preserve clearance from pinned and movable nodes', t => {
  for (const fixed of [false, true]) {
    for (const yOffset of [5, 4]) {
      const nodes = [
        { id: 'a', stage: 0, row: 0 },
        { id: 'b', stage: 0, row: fixed ? 2 : 1 },
        { id: 'short', stage: 1 },
        ...(fixed ? [{ id: 'pinned', stage: 1, row: 1 }] : []),
        { id: 'tall', stage: 1, height: 100, yOffset },
      ];
      const result = render({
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

test('an overfull automatic stage identifies the node without an available row', t => {
  const nodes = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `prepare${i}`, stage: 0 })),
    ...Array.from({ length: 6 }, (_, i) => ({ id: `n${i}`, stage: 1 })),
    { id: 'later', stage: 0 },
  ].map(node => ({ type: 'backend', label: 'Node', ...node }));
  const result = render({
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Full stage', output: 'full.html', quality_profile: 'showcase' },
    stages: [{ label: 'Prepare' }, { label: 'Finish' }],
    nodes,
    flows: [],
  });
  t.after(() => fs.rmSync(path.dirname(result.input), { recursive: true, force: true }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /No free row for node "n5" in stage 1/);
  const validation = spawnSync(process.execPath, [cli, 'validate', 'dataflow', result.input, '--json'], { encoding: 'utf8' });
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
