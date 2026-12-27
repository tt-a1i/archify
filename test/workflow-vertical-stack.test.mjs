import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

function workflow() {
  return {
    schema_version: 2,
    diagram_type: 'workflow',
    meta: { title: 'Release gates', output: 'release.html', quality_profile: 'showcase' },
    lanes: [{ id: 'release', label: 'Release pipeline' }],
    groups: [{ id: 'gates', label: 'Review gates', lane: 'release', fromCol: 0, toCol: 0 }],
    nodes: [
      { id: 'publish', type: 'backend', lane: 'release', col: 0, label: 'Publish', height: 60 },
      { id: 'build', type: 'backend', lane: 'release', col: 0, label: 'Build' },
      { id: 'review', type: 'external', lane: 'release', col: 0, label: 'Review', tag: 'approval' },
    ],
    edges: [
      { from: 'review', to: 'publish', variant: 'emphasis' },
      { from: 'build', to: 'review', label: 'review required' },
    ],
  };
}

function compile(document) {
  const before = structuredClone(document);
  const result = compileWorkflow({ workflow: document });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(document, before);
  return result;
}

function setOffsets(document) {
  const offsets = { build: 0, review: 80, publish: 160 };
  for (const node of document.nodes) node.yOffset = offsets[node.id];
}

function numericAttribute(tag, name) {
  return Number(tag.match(new RegExp(`\\b${name}="([0-9.]+)"`))[1]);
}

function laneBounds(svg) {
  const lane = svg.match(/<rect\b[^>]+data-composition-frame-id="lane-0"[^>]*>/)[0];
  return { x: numericAttribute(lane, 'x'), width: numericAttribute(lane, 'width') };
}

function releaseStack() {
  const steps = [
    ['start', 144], ['read', 168], ['plan', 136], ['inspect', 128], ['approve', 96], ['preflight', 168],
    ['deploy', 112], ['receipt', 144], ['undo'], ['validate', 144], ['restore', 144], ['finish', 144],
  ];
  const stages = steps.map(([id]) => id);
  const outcomes = [['blocked', 120], ['declined', 96], ['reverted', 128], ['help', 160], ['invalid', 140]];
  const exits = [
    ['plan', 'blocked', 'invalid release'], ['approve', 'declined', 'declined'],
    ['preflight', 'blocked', 'version conflict'], ['deploy', 'reverted', 'restored previous'],
    ['deploy', 'help', 'rollback incomplete'], ['receipt', 'help', 'publish error'],
    ['undo', 'declined', 'declined'], ['validate', 'invalid', 'invalid release status'],
    ['restore', 'help', 'restore failed'], ['finish', 'help', 'metadata write failed'],
  ];
  const document = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Release review', output: 'release.html', quality_profile: 'showcase' },
    lanes: [{ id: 'flow', label: 'Release flow' }, { id: 'outcomes', label: 'Stops and recovery', variant: 'exception' }],
    nodes: [...steps, ...outcomes].map(([id, width], i) => ({
      id, label: id, type: 'backend',
      lane: i < stages.length ? 'flow' : 'outcomes', col: Math.max(0, i - stages.length),
      ...(id === 'undo' ? { sublabel: 'Preview paths, confirm' } : { width }),
    })),
    edges: [
      ...stages.slice(1).map((to, i) => ({ from: stages[i], to })),
      ...exits.map(([from, to, label]) => ({ from, to, label, role: 'error' })),
    ].map((edge, i) => ({ ...edge, id: `edge${i}` })),
  };
  return { document, stages };
}

test('five terminal outcomes keep every branch and remeasure automatic text after nesting', () => {
  const { document, stages } = releaseStack();
  const { receipt, svg } = compile(document);
  assert.deepEqual(receipt.diagnostics, []);
  const chain = receipt.nodes.filter(n => n.lane === 'flow').sort((a, b) => a.y - b.y);
  assert.deepEqual(chain.map(n => n.id), stages);
  assert.equal(new Set(chain.map(n => n.x + n.width / 2)).size, 1);
  assert.deepEqual(receipt.nodes.map(n => [n.id, n.lane, n.col]).sort(),
    document.nodes.map(n => [n.id, n.lane, n.col]).sort());
  assert.deepEqual(receipt.edges.map(e => [e.id, e.from, e.to]).sort(),
    document.edges.map(e => [e.id, e.from, e.to]).sort());
  assert.deepEqual(receipt.labels.map(l => [l.edge, l.label]).sort(),
    document.edges.filter(e => e.label).map(e => [e.id, e.label]).sort());
  const arrivals = receipt.edges.filter(e => e.to === 'help').map(e => e.points.at(-1).join(','));
  assert.equal(new Set(arrivals).size, 4, 'each recovery branch needs a distinct arrival port');
  assert.match(svg, />Preview paths, confirm<\/text>/);
  assert.ok(chain.find(n => n.id === 'undo').width > 92, 'the default width cannot fit the final text size');
  for (const node of document.nodes.filter(n => n.width)) {
    assert.equal(receipt.nodes.find(n => n.id === node.id).width, node.width);
  }

  // Neither a mainPath nor declaration order should decide the four arrivals at help.
  document.nodes.reverse();
  document.edges.reverse();
  assert.deepEqual(compile(document).receipt, receipt);
});

function verifiedStackRepair(input, expected, conflict, { reject = true } = {}) {
  const original = structuredClone(input);
  const { svg, receipt } = compile(expected);
  assert.deepEqual(receipt.edges.map(e => [e.from, e.to]).sort(), input.edges.map(e => [e.from, e.to]).sort());
  function probe(accept) {
    function verifyRenderedSvg(rendered, options) {
      if (!options?.complete) return false;
      assert.deepEqual(options.diagram, expected);
      assert.equal(rendered, svg);
      return accept;
    }
    const result = compileWorkflow({ workflow: input, verifyRenderedSvg });
    assert.deepEqual(input, original);
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.some(d => d.code === conflict));
    const diagnostic = result.diagnostics.find(d => d.evidence.verifiedRepair);
    if (!diagnostic) return;
    assert.equal(diagnostic, result.diagnostics.find(d => d.severity !== 'warning'));
    return { repair: diagnostic.evidence.verifiedRepair, instruction: diagnostic.supportedFixes[0] };
  }
  if (reject) assert.equal(probe(false), undefined);
  return probe(true);
}

test('manual offsets can be removed together only after every branch verifies', () => {
  const { document, stages } = releaseStack();
  const automatic = structuredClone(document);
  document.nodes.forEach((node, i) => { node.yOffset = 110 * (i % stages.length); });
  const { repair } = verifiedStackRepair(document, automatic, 'composition/ambiguous-corridor');
  const changes = document.nodes.map((_, i) => ({ op: 'remove', path: `/nodes/${i}/yOffset` }));
  assert.deepEqual(repair, { scope: 'complete-workflow-compile', kind: 'optional-stack-spacing', changes });
});

function fourOutcomeStack() {
  const { document } = releaseStack();
  document.nodes = document.nodes.filter(n => n.id !== 'invalid');
  document.edges.find(e => e.to === 'invalid').to = 'blocked';
  for (const edge of document.edges) delete edge.id;
  const undo = document.nodes.find(n => n.id === 'undo');
  delete undo.sublabel;
  undo.width = 96;
  return document;
}

test('interleaved arrivals keep their terminal columns without a wide detour', () => {
  const document = fourOutcomeStack();
  const { receipt } = compile(document);
  assert.deepEqual(receipt.diagnostics, []);
  assert.deepEqual(receipt.nodes.map(n => [n.id, n.lane, n.col, n.width]).sort(),
    document.nodes.map(n => [n.id, n.lane, n.col, n.width]).sort());
  assert.deepEqual(receipt.edges.map(e => [e.from, e.to]).sort(), document.edges.map(e => [e.from, e.to]).sort());
  assert.deepEqual(receipt.labels.map(l => l.label).sort(), document.edges.flatMap(e => e.label ?? []).sort());
  const right = receipt.nodes.find(n => n.id === 'help');
  assert.ok(receipt.viewBox[0] - (right.x + right.width) < right.width, 'leave less than one extra column');
  document.edges.reverse();
  document.nodes.reverse();
  assert.deepEqual(compile(document).receipt, receipt);
});

test('a terminal column swap preserves wide stages and respects fixed exit routes', () => {
  const document = fourOutcomeStack();
  // A pinned lane-gap bias rules out the automatic passage between outcomes.
  document.edges.at(-1).bias = 0.5;
  const swapped = structuredClone(document);
  const changes = ['blocked', 'declined'].map((id, i) => {
    const index = swapped.nodes.findIndex(n => n.id === id);
    swapped.nodes[index].col = 1 - i;
    return { op: 'replace', path: `/nodes/${index}/col`, value: 1 - i };
  });
  const forward = verifiedStackRepair(document, swapped, 'composition/proper-crossing');
  assert.deepEqual(forward.repair, { scope: 'complete-workflow-compile', kind: 'optional-node-placement', changes });

  // The first crossing now involves two arrivals at help, not the columns to swap.
  document.edges.reverse();
  swapped.edges.reverse();
  assert.deepEqual(verifiedStackRepair(document, swapped, 'composition/proper-crossing', { reject: false }), forward);

  swapped.nodes.find(n => n.id === 'finish').width = 200;
  assert.deepEqual(compile(swapped).receipt.labels.map(l => l.label).sort(),
    document.edges.flatMap(e => e.label ?? []).sort());

  document.edges.find(e => e.from === 'validate' && e.to === 'blocked').route = 'drop';
  const pinned = compileWorkflow({ workflow: document, verifyRenderedSvg: () => true });
  assert.deepEqual(pinned.diagnostics.map(d => d.code), ['workflow/route-preset-conflict']);
  assert.equal(pinned.diagnostics[0].evidence.verifiedRepair, undefined);
});

test('relative offsets move only the chosen label on converging exits', () => {
  const { document } = releaseStack();
  const { receipt } = compile(document);
  for (const offset of [{ labelDx: 0 }, { labelDx: 1 }, { labelDy: 1 }]) {
    const input = structuredClone(document);
    const exit = Object.assign(input.edges.at(-1), offset);
    const expected = structuredClone(receipt);
    const label = expected.labels.find(label => label.edge === exit.id);
    label.x += offset.labelDx ?? 0;
    label.y += offset.labelDy ?? 0;
    assert.deepEqual(compile(input).receipt, expected);
  }
});

test('a failed nested layout keeps the original route conflicts when text width is fixed', () => {
  const { document } = releaseStack();
  document.nodes.find(n => n.id === 'undo').width = 92;
  const before = structuredClone(document);
  const result = compileWorkflow({ workflow: document });
  assert.deepEqual(document, before);
  assert.equal(result.ok, false);
  assert.ok(result.diagnostics.some(d => d.code === 'composition/proper-crossing'));
  // Pin the default lane-gap bias to rule out nesting without moving the exit.
  document.edges.at(-1).bias = 0.5;
  const ordinary = compileWorkflow({ workflow: document });
  assert.deepEqual(result.diagnostics, ordinary.diagnostics);
});

function workflowWithExit() {
  const document = workflow();
  document.lanes.push({ id: 'exits', label: 'Exits' });
  document.nodes.push({ id: 'cancel', lane: 'exits', col: 1, type: 'backend', label: 'Cancel' });
  document.edges.push({ from: 'review', to: 'cancel' });
  return document;
}

test('compact stacks keep automatic exits clear at a shared outcome below either side', () => {
  for (const [ids, col, targetCol] of [['abcd', 2, 1], ['abcdef', 1, 2]]) {
    const stages = [...ids];
    const document = workflowWithExit();
    document.groups = [];
    const target = document.nodes.at(-1);
    target.col = targetCol;
    document.nodes = [
      ...stages.map(id => ({ id, label: id, type: 'backend', lane: 'release', col })),
      target,
    ];
    document.edges = [
      ...stages.slice(1).map((to, i) => ({ from: stages[i], to })),
      ...stages.map(from => ({ from, to: target.id })),
    ];
    const { receipt } = compile(document);
    assert.deepEqual(receipt.diagnostics, []);
    assert.equal(receipt.edges.filter(edge => edge.to === target.id).length, stages.length);
  }
});

test('a terminal branch respects explicit ports and keeps the single-lane stage spacing', () => {
  const document = workflowWithExit();
  Object.assign(document.edges.at(-1), { fromSide: 'left', toSide: 'bottom' });
  const { receipt } = compile(document);
  assert.deepEqual(receipt.diagnostics, []);
  const nodes = new Map(receipt.nodes.map(node => [node.id, node]));
  const { points } = receipt.edges.find(edge => edge.to === 'cancel');
  assert.equal(points[0][0], nodes.get('review').x);
  assert.equal(points.at(-1)[1], nodes.get('cancel').y + nodes.get('cancel').height);
  const single = compile(workflow()).receipt;
  for (const { id, y, height } of single.nodes) {
    assert.equal(nodes.get(id).y, y);
    assert.equal(nodes.get(id).height, height);
  }
});

test('a terminal branch cannot override fixed placement or make a fork or cycle a chain', () => {
  for (const edit of [
    input => input.edges.push({ from: 'build', to: 'publish' }),
    input => input.edges.push({ from: 'publish', to: 'build' }),
    input => input.edges.push({ from: 'cancel', to: 'publish' }),
    input => { input.nodes.at(-1).yOffset = 0; },
    input => { input.meta.viewBox = [1200, 1600]; },
    input => { input.edges[0].via = [[80, 120]]; },
  ]) {
    const document = workflowWithExit();
    edit(document);
    const result = compileWorkflow({ workflow: document });
    assert.equal(result.ok, false);
    assert.ok(result.diagnostics.some(d => d.code === 'workflow/node-overlap'), JSON.stringify(result.diagnostics));
  }
});

test('an offset-free vertical chain leaves straight-arrow clearance for measured node heights', () => {
  const document = workflow();
  const { receipt, svg } = compile(document);
  const nodes = new Map(receipt.nodes.map(node => [node.id, node]));
  assert.match(svg, /data-reader-fit="width-first"/);
  assert.match(svg, />review required<\/text>/);
  assert.deepEqual(receipt.diagnostics, []);
  assert.equal(nodes.get('review').height, 68);
  assert.equal(nodes.get('publish').height, 60);
  const lane = laneBounds(svg);
  assert.ok(lane.width <= Math.max(...receipt.nodes.map(node => node.width)) + 120,
    'unused logical columns must not widen a one-column lane');
  for (const node of nodes.values()) assert.equal(node.x + node.width / 2, lane.x + lane.width / 2);
  for (const edge of receipt.edges) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    assert.equal(edge.points.length, 2);
    assert.equal(edge.points[0][0], edge.points[1][0]);
    assert.equal(edge.points[0][1], from.y + from.height);
    assert.equal(edge.points[1][1], to.y);
    assert.ok(to.y - (from.y + from.height) >= 28);
  }
  document.nodes.reverse();
  document.edges.reverse();
  assert.deepEqual(compile(document).receipt, receipt);
});

test('compact vertical chains retain authored distances and report gaps that force detours', () => {
  const document = workflow();
  setOffsets(document);
  const { receipt, svg } = compile(document);
  const nodes = [...receipt.nodes].sort((left, right) => left.y - right.y);
  const centers = nodes.map(node => node.y + node.height / 2);
  assert.deepEqual(nodes.map(node => node.id), ['build', 'review', 'publish']);
  assert.ok(nodes[0].y < 120, 'the first box starts just below the lane and group headings');
  assert.deepEqual(centers.map(center => center - centers[0]), [0, 80, 160]);
  assert.ok(receipt.edges.every(edge => edge.points.length > 2));
  assert.ok(laneBounds(svg).width >= 640, 'the grouped short-gap label retains its routing space');
  const warning = receipt.diagnostics.find(entry => entry.code === 'workflow/vertical-stack-clearance');
  assert.equal(warning.severity, 'warning');
  assert.deepEqual(warning.evidence, {
    requiredGapPx: 28,
    connections: [
      { from: 'build', to: 'review', gapPx: 20, requiredGapPx: 38 },
      { from: 'review', to: 'publish', gapPx: 16, requiredGapPx: 28 },
    ],
  });
  assert.match(warning.supportedFixes[0], /omit yOffset from every node/);
});

test('reported manual gaps keep labeled arrowheads and unlabeled stems visible', () => {
  const document = workflow();
  setOffsets(document);
  for (const edge of document.edges) edge.id = `${edge.from}-${edge.to}`;
  const initial = compile(document);
  const warning = initial.receipt.diagnostics.find(entry => entry.code === 'workflow/vertical-stack-clearance');
  const nodes = new Map(initial.receipt.nodes.map(node => [node.id, node]));
  const offsets = new Map([['build', 0]]);
  for (const gap of warning.evidence.connections) {
    const from = nodes.get(gap.from);
    const to = nodes.get(gap.to);
    offsets.set(gap.to, offsets.get(gap.from) + from.height / 2 + gap.requiredGapPx + to.height / 2);
    assert.ok(warning.supportedFixes[1].includes(`${gap.from} -> ${gap.to}: ${gap.requiredGapPx}px`));
  }
  for (const node of document.nodes) node.yOffset = offsets.get(node.id);
  const { receipt, svg } = compile(document);
  assert.ok(!receipt.diagnostics.some(entry => entry.code === 'workflow/vertical-stack-clearance'));
  for (const edge of receipt.edges) {
    assert.equal(edge.points.length, 2);
    const [start, end] = edge.points;
    const path = [...svg.matchAll(/<path\b[^>]+>/g)].map(match => match[0])
      .find(tag => tag.includes(`data-edge-id="${edge.id}"`));
    assert.ok(path, `rendered path for ${edge.from} -> ${edge.to}`);
    const markerId = path.match(/marker-end="url\(#([^)]*)\)"/)[1];
    const marker = [...svg.matchAll(/<marker\b[^>]*>/g)].map(match => match[0])
      .find(tag => tag.includes(`id="${markerId}"`));
    const headStart = end[1] - numericAttribute(marker, 'refX') * numericAttribute(path, 'stroke-width');
    if (edge.from === 'build') {
      const label = svg.match(/<g\b[^>]*data-edge-id="build-review"[^>]*>\s*(<rect[^>]+>)/)[1];
      assert.ok(headStart - numericAttribute(label, 'y') - numericAttribute(label, 'height') >= 1);
      assert.ok(numericAttribute(label, 'y') - start[1] >= 8);
    } else {
      assert.ok(headStart - start[1] >= 8);
    }
  }
});

test('an explicit canvas retains lane-centered placement and supplied dimensions', () => {
  const document = workflow();
  document.meta.viewBox = [840, 640];
  setOffsets(document);
  const { receipt } = compile(document);
  assert.deepEqual(receipt.viewBox, [840, 640]);
  assert.equal(receipt.nodes.find(node => node.id === 'build').y, 250);
  assert.ok(!receipt.diagnostics.some(entry => entry.code === 'workflow/vertical-stack-clearance'));
});

test('a compact stack fits wide edge and legend labels and a nonzero column stays authored', () => {
  const document = workflow();
  const narrow = compile(document);
  document.meta.legend = {
    entries: { external: { label: 'Independent review performed by the designated release manager' } },
  };
  document.edges[1].label = 'approval, release window and publication record confirmed';
  const wide = compile(document);
  const lane = laneBounds(wide.svg);
  assert.ok(lane.width > laneBounds(narrow.svg).width);
  assert.equal(wide.receipt.viewBox[0] - lane.x - lane.width, 16);
  assert.ok(wide.receipt.nodes.every(node => node.x + node.width / 2 === lane.x + lane.width / 2));
  assert.ok(wide.receipt.edges.every(edge => edge.points.length === 2));
  assert.match(wide.svg, />Independent review performed by the designated release manager<\/text>/);
  const [, mask, caption] = wide.svg.match(/(<rect [^>]*data-pill-multiline=""[^>]*>)\s*<text [^>]*>(.*?)<\/text>/);
  assert.equal(caption.replace(/<[^>]+>/g, ''), document.edges[1].label);
  assert.equal(numericAttribute(mask, 'height'), wide.receipt.labels[0].height);
  assert.equal(numericAttribute(mask, 'width'), wide.receipt.labels[0].width);

  for (const node of document.nodes) node.col = 3;
  document.groups[0].fromCol = 3;
  document.groups[0].toCol = 3;
  const authored = compile(document);
  assert.ok(laneBounds(authored.svg).width >= 640);
  assert.ok(authored.receipt.nodes.every(node => node.x + node.width / 2 === 454));
});

test('automatic stack gaps leave the rendered arrowheads and stems clear of label masks', () => {
  const document = workflow();
  document.groups = [];
  document.nodes = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, index) => ({
    id, type: 'backend', lane: 'release', col: 0, label: `Stage ${index + 1}`,
  }));
  document.edges = [
    { id: 'ab', from: 'a', to: 'b', label: 'Review requested' },
    { id: 'bc', from: 'b', to: 'c', variant: 'emphasis', label: 'Approved' },
    { id: 'cd', from: 'c', to: 'd', variant: 'dashed', label: 'Signed' },
    { id: 'de', from: 'd', to: 'e', width: 4 },
    { id: 'ef', from: 'e', to: 'f', variant: 'security', width: 3, label: 'Protected' },
  ];
  const { receipt, svg } = compile(document);
  const emittedPaths = [...svg.matchAll(/<path\b[^>]+ data-edge-id="([^"]+)"[^>]*>/g)];
  const emittedLabels = [...svg.matchAll(/<g\b[^>]+ data-edge-id="([^"]+)"[^>]*>\s*(<rect[^>]+>)/g)];
  const markers = [...svg.matchAll(/<marker\b[^>]* id="([^"]+)"[^>]*>/g)];
  assert.equal(emittedPaths.length, document.edges.length);
  assert.equal(emittedLabels.length, 4);
  for (const edge of receipt.edges) {
    const [start, end] = edge.points;
    assert.equal(edge.points.length, 2);
    assert.equal(start[0], end[0]);
    const path = emittedPaths.find(([, id]) => id === edge.id)[0];
    const markerId = path.match(/marker-end="url\(#([^)]*)\)"/)[1];
    const marker = markers.find(([, id]) => id === markerId)[0];
    const headStart = end[1] - numericAttribute(marker, 'refX') * numericAttribute(path, 'stroke-width');
    const labelRect = emittedLabels.find(([, id]) => id === edge.id)?.[2];
    if (labelRect) {
      const labelTop = numericAttribute(labelRect, 'y');
      const labelBottom = labelTop + numericAttribute(labelRect, 'height');
      assert.ok(labelTop - start[1] >= 8, `${edge.id}: clear stem above label`);
      assert.ok(headStart - labelBottom >= 1, `${edge.id}: label must leave the arrowhead visible`);
    } else {
      assert.ok(headStart - start[1] >= 8, `${edge.id}: wide arrowhead leaves a stem`);
    }
  }
});

test('centering keeps the narrower established footprint when a group heading dominates', () => {
  for (const repetitions of [2, 3]) {
    const document = workflow();
    document.nodes = document.nodes.filter(node => node.id !== 'publish');
    document.nodes.find(node => node.id === 'build').yOffset = -45;
    document.nodes.find(node => node.id === 'review').yOffset = 45;
    document.groups[0].label = 'Confirm authorization and prepare promotion to the production release environment. '
      .repeat(repetitions).trim();
    document.edges = [{ from: 'build', to: 'review' }];
    const automatic = compile(document).receipt;

    // An explicit source side selects the established rank geometry and
    // uses the same natural facing port as the automatic straight edge.
    document.edges[0].fromSide = 'bottom';
    const established = compile(document).receipt;
    assert.equal(automatic.viewBox[0], established.viewBox[0]);
    assert.deepEqual(automatic.nodes.map(({ x, width }) => [x, width]),
      established.nodes.map(({ x, width }) => [x, width]));
    assert.ok(automatic.edges.every(edge => edge.points.length === 2));
  }
});
