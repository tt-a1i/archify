import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rectContains } from '../archify/renderers/architecture/architecture-boundaries.mjs';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import { frameConflicts, frameEnclosures } from '../archify/renderers/architecture/architecture-composition.mjs';
import { automaticComponentPositions } from '../archify/renderers/architecture/automatic-placement.mjs';
import { placeFrameAttachments } from '../archify/renderers/architecture/frame-attachment-placement.mjs';
import { createArchitectureRouter } from '../archify/renderers/architecture/routing.mjs';
import { rectsOverlap } from '../archify/renderers/shared/geometry.mjs';

test('shared and nested frames may overlap but still protect nonmembers at their borders', () => {
  const boxes = new Map(['a', 'b', 'c'].map((id, index) =>
    [id, { id, x: 100 * index, y: 20, width: 80, height: 40 }]));
  const left = { wraps: ['a', 'b'], x: 0, y: 0, width: 200, height: 80 };
  const right = { wraps: ['b', 'c'], x: 80, y: 0, width: 200, height: 80 };
  const parent = { wraps: ['a', 'b', 'c'], x: 0, y: 0, width: 280, height: 80 };
  assert.equal(frameConflicts(boxes, [parent, left, right]), false);
  const expanded = { ...left, width: left.width + 1 };
  assert.equal(frameEnclosures(boxes, [expanded]).length, 0);
  assert.equal(frameConflicts(boxes, [parent, expanded, right]), true);
});

for (const [defect, order, source] of [
  ['overlapping disjoint frames', ['a', 'b', 'c', 'd', 'store'], 'a'],
  ['a frame slicing the shared store', ['a', 'b', 'store', 'c', 'd'], 'b'],
]) {
  test(`crossing reduction avoids ${defect}`, () => {
    const compiled = compileArchitecture({
      meta: { title: 'Shared store', quality_profile: 'showcase' },
      layout: { mode: 'auto' },
      components: order.map(id => ({ id, label: id, type: 'backend', size: [166, 60] })),
      boundaries: [
        { kind: 'region', label: 'Sources', wraps: ['a', 'b'] },
        { kind: 'region', label: 'Workers', wraps: ['c', 'd'] },
      ],
      connections: [
        { from: 'a', to: 'c' }, { from: 'b', to: 'c' }, { from: source, to: 'd' },
        { from: 'a', to: 'store' }, { from: 'b', to: 'store' },
      ],
    });
    compiled.validateArchitecture();
    const { components, boundaries } = compiled.buildLayoutReport();
    assert.ok(!rectsOverlap(boundaries[0], boundaries[1]));
    for (const frame of boundaries) {
      for (const box of components) {
        if (!frame.wraps.includes(box.id)) assert.ok(!rectsOverlap(frame, box), `${frame.label} cuts ${box.id}`);
      }
    }
  });
}

for (const reciprocal of [false, true]) {
  test(`a lone client faces its gateway for a ${reciprocal ? 'round trip' : 'one-way request'}`, () => {
    const components = ['client', 'gateway', 'orders', 'billing']
      .map(id => ({ id, size: id === 'client' ? [160, 70] : [140, 60] }));
    const boundaries = [{ label: 'Platform', wraps: ['gateway', 'orders', 'billing'] }];
    const request = { from: 'client', to: 'gateway' };
    const connections = [request, { from: 'gateway', to: 'orders' }, { from: 'gateway', to: 'billing' }];
    if (reciprocal) connections.push({ from: 'gateway', to: 'client' });

    const positions = automaticComponentPositions({ components, boundaries, connections });
    const boxes = new Map(components.map(({ id, size: [width, height] }) => {
      const [x, y] = positions.get(id);
      return [id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 }];
    }));
    const client = boxes.get('client');
    const gateway = boxes.get('gateway');
    assert.ok(client.cy === gateway.cy || client.cx === gateway.cx);
    assert.ok(!rectsOverlap(client, gateway));
    const { pathFor } = createArchitectureRouter(boxes, connections, { automaticPlacement: true });
    assert.equal(pathFor(request).points.length, 2);
    if (reciprocal) assert.equal(pathFor(connections.at(-1)).points.length, 2);
  });
}

test('a lone attachment preserves membership in partially overlapping boundaries', () => {
  const boundaries = [
    { kind: 'region', label: 'Platform', wraps: ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n8'] },
    { kind: 'security-group', label: 'Internal Services', wraps: ['n2', 'n9'] },
  ];
  const components = [
    ['n1', 146], ['n2', 148], ['n3', 148], ['n4', 148],
    ['n5', 148], ['n6', 146], ['n8', 240], ['n9', 100],
  ].map(([id, width]) => ({ id, label: id, type: 'backend', size: [width, 60] }));
  const connections = [
    ['n9', 'n8'], ['n4', 'n2'], ['n2', 'n6'], ['n6', 'n8'],
    ['n2', 'n1'], ['n5', 'n1'], ['n3', 'n8'],
  ].map(([from, to]) => ({ from, to }));
  const compiled = compileArchitecture({
    meta: { title: 'Overlapping boundaries', quality_profile: 'showcase' },
    layout: { mode: 'auto' }, components, boundaries, connections,
  });

  // Aligning n9 with n8 would pull Internal Services over n6.
  compiled.validateArchitecture();
  const layout = compiled.buildLayoutReport();
  for (const { label, wraps } of boundaries) {
    const frame = layout.boundaries.find(boundary => boundary.label === label);
    assert.deepEqual(frame.wraps, wraps);
    const enclosed = layout.components.filter(box => rectContains(frame, box)).map(box => box.id);
    assert.deepEqual(new Set(enclosed), new Set(wraps), label);
  }
});

test('a client slides only when it has a clear, unshared approach to one frame member', () => {
  const card = (x, y) => ({ x, y, width: 100, height: 60 });
  const frame = { x: 0, y: 200, width: 800, height: 300, leftInset: 30 };
  const gateway = { ...card(20, 140), parent: frame };
  const other = { ...card(300, 0), parent: frame };
  frame.children = [gateway, other];
  const client = card(440, 0);
  const start = client.x;
  const link = originalTo => ({ from: client, to: frame, originalFrom: client, originalTo });
  const place = (edges, blockers = []) => placeFrameAttachments({
    children: [client, frame, ...blockers], edges,
  }, { vertical: true, width: frame.width });

  place([link(gateway), link(other)]);
  assert.equal(client.x, start, 'the client has two targets');
  const neighbor = { ...card(620, 0), width: 140 };
  place([link(gateway), { ...link(gateway), from: neighbor, originalFrom: neighbor }], [neighbor]);
  assert.ok(!rectsOverlap(client, neighbor));
  assert.equal(client.x, start, 'two clients share the entrance');
  place([link(gateway)], [card(230, 0)]);
  assert.equal(client.x, start, 'the client cannot slide through a neighbor');
  place([link(gateway)], [card(50, 110)]);
  assert.equal(client.x, start, 'a card between ranks blocks the approach');
  const clearX = other.x;
  other.x = gateway.x;
  place([link(gateway)]);
  assert.equal(client.x, start, 'another member blocks the entrance');
  other.x = clearX;
  place([link(gateway)]);
  assert.equal(client.x + client.width / 2, frame.leftInset + gateway.x + gateway.width / 2);
});

test('automatic frame placement faces the request and return endpoints across the frame gap', () => {
  const size = [188, 62];
  const components = ['client', 'intake', 'compute', 'controller', 'state', 'events', 'agent', 'reply', 'monitor']
    .map((id) => ({ id, size }));
  const boundaries = [
    { label: 'Application', wraps: ['intake', 'compute', 'controller', 'state', 'events'] },
    { label: 'Worker process', wraps: ['agent', 'reply'] },
  ];
  const connections = [
    ['client', 'intake', 'emphasis'], ['client', 'events'], ['intake', 'compute'], ['compute', 'controller'],
    ['compute', 'state'], ['controller', 'agent'], ['agent', 'reply'], ['reply', 'intake'], ['intake', 'monitor', 'dashed'],
  ].map(([from, to, variant]) => ({ from, to, variant }));
  const positions = automaticComponentPositions({ components, boundaries, connections });
  const [width, height] = size;
  const boxFor = (id) => {
    const [x, y] = positions.get(id);
    return { x, y, width, height };
  };
  const frameFor = ({ wraps }) => {
    const boxes = wraps.map(boxFor);
    const x = Math.min(...boxes.map((box) => box.x)) - 30;
    const y = Math.min(...boxes.map((box) => box.y)) - 30;
    return {
      x, y,
      width: Math.max(...boxes.map((box) => box.x + width)) + 30 - x,
      height: Math.max(...boxes.map((box) => box.y + height)) + 50 - y,
    };
  };
  const crossRankDistance = (a, b) => Math.abs(boxFor(a).x - boxFor(b).x);
  assert.ok(crossRankDistance('client', 'intake') < width / 2);
  assert.ok(crossRankDistance('agent', 'controller') < crossRankDistance('reply', 'controller'));
  assert.ok(crossRankDistance('reply', 'intake') < crossRankDistance('agent', 'intake'));
  const [application, worker] = boundaries.map(frameFor);
  assert.ok(!rectsOverlap(application, worker));
  assert.ok(!rectsOverlap(application, boxFor('client')));
});

test('interchangeable peripheral cards follow their frame endpoints without crowding a rank neighbor', () => {
  const frame = { x: 0, y: 200, width: 500, height: 150, leftInset: 40 };
  const card = (x, y) => ({ x, y, width: 100, height: 60 });
  const leftMember = { ...card(40, 20), parent: frame };
  const rightMember = { ...card(350, 20), parent: frame };
  frame.children = [leftMember, rightMember];
  const leftLeaf = card(370, 30);
  const rightLeaf = card(45, 30);
  const blocker = { ...card(190, 30), width: 60 };
  const attachment = (leaf, member) => ({
    from: leaf, to: frame, originalFrom: leaf, originalTo: member,
  });

  placeFrameAttachments({
    children: [leftLeaf, rightLeaf, blocker, frame],
    edges: [attachment(leftLeaf, leftMember), attachment(rightLeaf, rightMember)],
  }, { vertical: true, width: 520 });

  assert.ok(leftLeaf.x + leftLeaf.width + 40 <= blocker.x);
  assert.ok(rightLeaf.x >= blocker.x + blocker.width + 40);
  assert.equal(leftLeaf.y, rightLeaf.y);
  assert.equal(leftLeaf.y, 30);
  assert.equal(blocker.x, 190);
  assert.ok(Math.abs(leftLeaf.x - 80) < 35 && Math.abs(rightLeaf.x - 390) < 25);
});

test('optional terminals use the actual frame entrances and exits when there is room', () => {
  const card = (x, y, width = 160, height = 60) => ({ x, y, width, height });
  const runtime = { ...card(90, 140, 830, 430), leftInset: 30, topPad: 30 };
  const intake = { ...card(0, 0), parent: runtime };
  const writer = { ...card(290, 180), parent: runtime };
  runtime.children = [intake, writer];

  const clients = [card(100, 0), card(300, 0)];
  const relay = { ...card(860, 720, 240, 140), leftInset: 30, topPad: 30 };
  const relayMember = { ...card(0, 0, 180), parent: relay };
  relay.children = [relayMember];
  const artifact = card(0, 800);
  const worker = { ...card(260, 660, 520, 260), children: [] };
  const attachment = (from, to, originalFrom, originalTo, variant) => ({
    from, to, originalFrom, originalTo, variant,
  });
  const group = {
    children: [...clients, runtime, relay, artifact, worker],
    edges: [
      ...clients.map((client) => attachment(client, runtime, client, intake)),
      attachment(runtime, relay, intake, relayMember, 'dashed'),
      attachment(runtime, artifact, writer, artifact, 'dashed'),
    ],
  };

  placeFrameAttachments(group, { vertical: true, width: 1100, height: 920 }, 24);

  assert.ok(relay.y < runtime.y && relay.y + relay.height <= runtime.y);
  assert.ok(relay.x >= clients[1].x + clients[1].width + 40);
  assert.equal(artifact.x + artifact.width / 2, runtime.x + runtime.leftInset + writer.x + writer.width / 2);
  assert.ok(artifact.y >= runtime.y + runtime.height && artifact.y + artifact.height <= worker.y);
  assert.deepEqual(clients.map(({ x, y }) => [x, y]), [[100, 0], [300, 0]]);
});

const branchedPipeline = [
  ['entry', 'parse'], ['parse', 'plan'], ['plan', 'run'], ['run', 'finish'],
  ['parse', 'audit'], ['plan', 'trace'],
];

for (const { topology, internal, external, side } of [
  {
    topology: 'a pipeline after a diamond join', side: 'left',
    internal: [
      ['entry', 'read'], ['entry', 'check'], ['read', 'merge'], ['check', 'merge'],
      ['merge', 'run'], ['run', 'audit'], ['audit', 'finish'],
    ],
    external: [['audit', 'relay', 'publish event'], ['relay', 'store']],
  },
  {
    topology: 'a fan-out to two terminals', side: 'right', internal: branchedPipeline,
    external: [['audit', 'relay'], ['relay', 'store'], ['relay', 'notify']],
  },
  {
    topology: 'two frame members feeding a shared relay', side: 'right', internal: branchedPipeline,
    external: [['audit', 'relay'], ['trace', 'relay'], ['relay', 'store']],
  },
  {
    topology: 'a relay whose sink also receives links from both sides', side: 'right', internal: branchedPipeline,
    external: [['audit', 'relay'], ['relay', 'store'], ['trace', 'store'], ['run', 'store']],
  },
]) {
  test(`automatic placement folds ${topology} beside its ${side} frame exit`, () => {
    const wraps = [...new Set(internal.flat())];
    const links = [...internal, ...external, ['caller', 'entry']];
    const ids = new Set(links.flatMap(([from, to]) => [from, to]));
    const compiled = compileArchitecture({
      meta: { title: 'Peripheral services', quality_profile: 'showcase' },
      layout: { mode: 'auto' },
      components: [...ids].map(id => ({ id, label: id, type: 'backend', size: [160, 60] })),
      boundaries: [{ kind: 'region', label: 'Cluster', wraps }],
      connections: links.map(([from, to, label]) => ({ from, to, label })),
    });
    compiled.validateArchitecture();
    const { components, boundaries: [frame], connections } = compiled.buildLayoutReport();
    assert.equal(connections.length, links.length);
    for (const box of components) {
      if (wraps.includes(box.id)) {
        assert.ok(rectContains(frame, box));
      } else if (box.id === 'caller') {
        assert.ok(box.y + box.height < frame.y, 'the caller stays above the frame');
      } else {
        assert.ok(side === 'left' ? box.x + box.width < frame.x : box.x > frame.x + frame.width, box.id);
        assert.ok(box.y >= frame.y && box.y + box.height <= frame.y + frame.height, box.id);
      }
    }
  });
}
