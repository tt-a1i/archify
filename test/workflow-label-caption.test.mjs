import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { renderedArrowheadMasks } from './helpers/showcase-validation.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function compile(workflow) {
  return compileWorkflow({ workflow, qualityProfile: 'showcase' });
}

const labelOwnership = {
  schema_version: 2,
  diagram_type: 'workflow',
  meta: { title: 'Label ownership', output: 'label.html' },
  lanes: [
    { id: 'req', label: 'Requests' },
    { id: 'svc', label: 'Services' },
  ],
  nodes: [
    { id: 'client', lane: 'req', col: 0, type: 'external', label: 'Client' },
    { id: 'gateway', lane: 'req', col: 1, type: 'backend', label: 'Gateway' },
    { id: 'orders', lane: 'svc', col: 0, type: 'backend', label: 'Orders' },
    { id: 'pricing', lane: 'svc', col: 1, type: 'backend', label: 'Pricing' },
  ],
  edges: [
    { id: 'client-gateway', from: 'client', to: 'gateway' },
    { id: 'gateway-orders', from: 'gateway', to: 'orders', label: 'order' },
    { id: 'orders-pricing', from: 'orders', to: 'pricing', label: 'next' },
  ],
};

function labelBox(label) {
  return {
    left: label.x - label.width / 2,
    right: label.x + label.width / 2,
  };
}

test('automatic captions clear the arrow on a short final turn and a wide straight stroke', () => {
  const wrapped = 'Authorize editing for the selected access group before publishing';
  for (const [straight, label] of [[false, 'Editor access'], [true, 'OK'], [true, wrapped]]) {
    const workflow = {
      ...labelOwnership,
      // A long heading keeps the first-column detour in the compact plan.
      lanes: [{ id: 'web', label: 'Web' }, { id: 'library', label: 'Group assignments' }].slice(0, straight ? 1 : 2),
      nodes: [
        { id: 'login', lane: straight ? 'web' : 'library', col: 0, type: 'backend', label: 'Login' },
        { id: 'new', lane: 'web', col: straight ? 1 : 0, type: 'backend', label: 'New' },
      ],
      edges: [{
        id: 'author', from: 'login', to: 'new',
        label, ...(straight && { width: 3.5 }),
      }],
    };
    const clear = compile(workflow);
    assert.ok(clear.ok);
    assert.equal(clear.receipt.edges[0].points.length === 2, straight);
    assert.deepEqual(renderedArrowheadMasks(clear.svg), []);
    if (label === wrapped) {
      const mask = clear.svg.match(/<rect [^>]* y="([^"]+)"[^>]* height="([^"]+)"[^>]*data-pill-multiline[^>]*>\s*<text [^>]* y="([^"]+)"[^>]*>(.*?)<\/text>/);
      assert.ok(mask);
      const [, top, height, anchor, spans] = mask;
      const lines = [...spans.matchAll(/<tspan [^>]*dy="([^"]+)"[^>]*>(.*?)<\/tspan>/g)];
      assert.equal(lines.length, 4);
      assert.equal(lines.map(line => line[2]).join(''), label);
      let baseline = Number(anchor);
      for (const [, dy, text] of lines) {
        baseline += Number(dy);
        assert.ok(baseline - 10 >= Number(top) && baseline + 4 <= Number(top) + Number(height), text);
      }
    }
    // An authored zero offset still pins the caption. Report the conflict
    // without using a different path to make the label fit.
    workflow.edges[0].labelDy = 0;
    const pinned = compile(workflow);
    assert.ok(pinned.ok);
    assert.deepEqual(clear.receipt.edges, pinned.receipt.edges);
    assert.equal(renderedArrowheadMasks(pinned.svg).length, 1);
  }
});

test('an automatic label slides along its edge until it clears an unrelated node', () => {
  const result = compile(labelOwnership);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.diagnostics, []);
  const edge = result.receipt.edges.find((item) => item.id === 'gateway-orders');
  assert.deepEqual(edge.points, [[224, 145], [224, 166], [32, 166], [32, 243], [48, 243]]);
  const client = result.receipt.nodes.find((node) => node.id === 'client');
  const gateway = result.receipt.nodes.find((node) => node.id === 'gateway');
  const order = result.receipt.labels.find((label) => label.label === 'order');
  const next = result.receipt.labels.find((label) => label.label === 'next');
  const box = labelBox(order);
  assert.equal(order.y, 156);
  assert.ok(box.left >= client.x + client.width, `order still overlaps Client at ${box.left}`);
  assert.ok(box.right <= gateway.x, `order overlaps Gateway at ${box.right}`);
  assert.deepEqual(next, { edge: 'orders-pricing', label: 'next', x: 159, y: 233, width: 30, height: 14 });
});

test('an automatic label stays put when the open spot holds a pinned label', () => {
  const workflow = structuredClone(labelOwnership);
  workflow.edges[0].label = 'go';
  workflow.edges[0].labelAt = [165, 156];
  workflow.edges[1].fromSide = 'bottom';
  workflow.edges[1].toSide = 'left';
  workflow.edges[1].via = [[224, 166], [32, 166], [32, 243]];
  for (const profile of ['showcase', 'standard']) {
    const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile: profile });
    assert.equal(result.ok, true, `${profile} ${JSON.stringify(result.diagnostics)}`);
    const order = result.receipt.labels.find((label) => label.label === 'order');
    const go = result.receipt.labels.find((label) => label.label === 'go');
    assert.equal(order.x, 128, profile);
    assert.equal(order.y, 156, profile);
    assert.deepEqual([go.x, go.y], [165, 156], profile);
    const edge = result.receipt.edges.find((item) => item.id === 'gateway-orders');
    assert.deepEqual(edge.points, [[224, 145], [224, 166], [32, 166], [32, 243], [48, 243]], profile);
  }
});

test('an automatic label stays put when another label occupies the open spot', () => {
  const orderEdge = (workflow) => workflow.edges.find((edge) => edge.id === 'gateway-orders');
  const nextEdge = (workflow) => workflow.edges.find((edge) => edge.id === 'orders-pricing');
  for (const nextFirst of [false, true]) {
    const workflow = structuredClone(labelOwnership);
    const order = orderEdge(workflow);
    const next = nextEdge(workflow);
    order.fromSide = 'bottom';
    order.toSide = 'left';
    next.labelDy = -80;
    const client = workflow.edges.find((edge) => edge.id === 'client-gateway');
    workflow.edges = nextFirst ? [client, next, order] : [client, order, next];
    for (const profile of ['showcase', 'standard']) {
      const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile: profile });
      assert.equal(result.ok, true, `${profile} nextFirst=${nextFirst} ${JSON.stringify(result.diagnostics)}`);
      const paintedOrder = result.receipt.labels.find((label) => label.label === 'order');
      const paintedNext = result.receipt.labels.find((label) => label.label === 'next');
      assert.equal(paintedOrder.x, 128, profile);
      assert.equal(paintedOrder.y, 156, profile);
      assert.deepEqual([paintedNext.x, paintedNext.y], [159, 153], profile);
      const edge = result.receipt.edges.find((item) => item.id === 'gateway-orders');
      assert.deepEqual(edge.points, [[224, 145], [224, 166], [32, 166], [32, 243], [48, 243]], profile);
    }
  }
});

test('an automatic label stays put when the open spot covers an authored route', () => {
  const workflow = structuredClone(labelOwnership);
  Object.assign(workflow.edges.find((edge) => edge.id === 'client-gateway'), {
    fromSide: 'right',
    toSide: 'left',
    via: [[151, 119], [151, 154], [170, 154], [170, 119]],
  });
  Object.assign(workflow.edges.find((edge) => edge.id === 'gateway-orders'), {
    fromSide: 'bottom',
    toSide: 'left',
    via: [[224, 166], [32, 166], [32, 243]],
  });
  for (const profile of ['showcase', 'standard']) {
    const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile: profile });
    assert.equal(result.ok, true, `${profile} ${JSON.stringify(result.diagnostics)}`);
    const order = result.receipt.labels.find((label) => label.label === 'order');
    assert.deepEqual([order.x, order.y], [128, 156], profile);
    assert.ok(order.x + order.width / 2 <= 151,
      `${profile} order covers the authored route at ${order.x} + ${order.width / 2}`);
  }
});

function orderBlockedBy(via, toSide) {
  const workflow = structuredClone(labelOwnership);
  workflow.edges[0] = {
    id: 'client-orders',
    from: 'client',
    to: 'orders',
    fromSide: 'bottom',
    toSide,
    via,
  };
  Object.assign(workflow.edges.find((edge) => edge.id === 'gateway-orders'), {
    fromSide: 'bottom',
    toSide: 'left',
    via: [[224, 166], [32, 166], [32, 243]],
  });
  return workflow;
}

function assertSlidClearOf(via, toSide, blockingX, routePoints) {
  const workflow = orderBlockedBy(via, toSide);
  for (const profile of ['showcase', 'standard']) {
    const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile: profile });
    assert.equal(result.ok, true, `${profile} ${JSON.stringify(result.diagnostics)}`);
    const order = result.receipt.labels.find((label) => label.label === 'order');
    const blocking = result.receipt.edges.find((item) => item.id === 'client-orders');
    const gatewayOrders = result.receipt.edges.find((item) => item.id === 'gateway-orders');
    assert.deepEqual([order.x, order.y], [159, 156], profile);
    assert.ok(order.x - order.width / 2 >= blockingX + 4,
      `${profile} slid label meets the authored route at ${order.x - order.width / 2}`);
    assert.deepEqual(blocking.points, routePoints, profile);
    assert.deepEqual(gatewayOrders.points, [[224, 145], [224, 166], [32, 166], [32, 243], [48, 243]], profile);
    assert.match(result.svg, /data-legend=""/);
    const check = checkRenderOutputHtml(result.svg);
    assert.ok(check.ok, JSON.stringify(check.checks.filter(item => !item.ok)));
  }
}

test('an automatic label slides clear of an authored route across its unslid spot', () => {
  assertSlidClearOf(
    [[94, 154], [135, 154], [16, 154], [16, 290], [94, 290]],
    'bottom',
    135,
    [[94, 145], [94, 154], [135, 154], [16, 154], [16, 290], [94, 290], [94, 269]],
  );
});

test('an automatic label slides clear of an authored route that stops short of the gap', () => {
  assertSlidClearOf(
    [[94, 154], [120, 154], [16, 154], [16, 290], [94, 290]],
    'bottom',
    120,
    [[94, 145], [94, 154], [120, 154], [16, 154], [16, 290], [94, 290], [94, 269]],
  );
});

test('an automatic label stays put when an authored route is just across a grid boundary', () => {
  // The route runs at x=159 while the slide candidate starts at x=160, so the
  // route sits in the cell before the label: 1px away and easy to miss. The
  // spot must stay unused rather than produce a diagram the clearances reject.
  const workflow = {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Label ownership', output: 'label.html' },
    lanes: [
      { id: 'req', label: 'Requests' },
      { id: 'svc', label: 'Services' },
    ],
    nodes: [
      { id: 'client', lane: 'req', col: 0, type: 'external', label: 'Client', width: 110 },
      { id: 'gateway', lane: 'req', col: 1, type: 'backend', label: 'Gateway' },
      { id: 'orders', lane: 'svc', col: 0, type: 'backend', label: 'Orders' },
      { id: 'pricing', lane: 'svc', col: 1, type: 'backend', label: 'Pricing' },
    ],
    edges: [
      {
        id: 'client-orders',
        from: 'client',
        to: 'orders',
        fromSide: 'bottom',
        toSide: 'bottom',
        via: [[103, 154], [16, 154], [16, 174], [159, 174], [159, 157], [159, 310], [103, 310]],
      },
      {
        id: 'gateway-orders',
        from: 'gateway',
        to: 'orders',
        label: 'order',
        fromSide: 'bottom',
        toSide: 'left',
        via: [[233, 166], [32, 166], [32, 243]],
      },
      { id: 'orders-pricing', from: 'orders', to: 'pricing', label: 'next' },
    ],
  };
  for (const profile of ['showcase', 'standard']) {
    const result = compileWorkflow({ workflow: structuredClone(workflow), qualityProfile: profile });
    const diagnostics = result.diagnostics ?? result.receipt.diagnostics;
    assert.equal(diagnostics.some((item) => item.code === 'workflow/explicit-pin-conflict'), false, profile);
    // Showcase still rejects the two authored route crossings, and it does so
    // with this label removed, so only standard is asserted to compile here.
    if (profile === 'standard') {
      assert.equal(result.ok, true, `${profile} ${JSON.stringify(diagnostics)}`);
    }
    const order = result.receipt.labels.find((label) => label.label === 'order');
    const blocking = result.receipt.edges.find((item) => item.id === 'client-orders');
    const gatewayOrders = result.receipt.edges.find((item) => item.id === 'gateway-orders');
    assert.deepEqual([order.x, order.y], [132.5, 156], profile);
    assert.ok(order.x + order.width / 2 <= 159 - 4,
      `${profile} order still crowds the route in the next cell at ${order.x + order.width / 2}`);
    assert.deepEqual(blocking.points, [
      [103, 145], [103, 154], [16, 154], [16, 174], [159, 174], [159, 157], [159, 310], [103, 310], [103, 269],
    ], profile);
    assert.deepEqual(gatewayOrders.points, [[233, 145], [233, 166], [32, 166], [32, 243], [57, 243]], profile);
  }
});

test('gallery labels that already read on their own edge stay put', () => {
  const expected = [
    ['docs/gallery/sources/incident-response.workflow.json', 'page', { x: 154, y: 156, width: 30 }],
    ['docs/gallery/sources/release-delivery.workflow.json', 'merge', { x: 260, y: 156, width: 34 }],
    ['docs/gallery/sources/release-delivery.workflow.json', 'healthy', { x: 625, y: 528, width: 43.6 }],
    ['docs/gallery/sources/agent-tool-call.workflow.json', 'record result', { x: 748.6, y: 569, width: 72.4 }],
  ];
  for (const [file, text, place] of expected) {
    const workflow = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
    const result = compile(workflow);
    assert.equal(result.ok, true, `${text} ${JSON.stringify(result.diagnostics)}`);
    const label = result.receipt.labels.find((item) => item.label === text);
    assert.equal(label.x, place.x, text);
    assert.equal(label.y, place.y, text);
    assert.equal(label.width, place.width, text);
  }
});
