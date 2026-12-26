import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { workflow as validateWorkflow } from '../archify/renderers/shared/generated-validators.mjs';
import { bestComposition, compositionCost } from '../archify/renderers/shared/composition-choice.mjs';

function temporal() {
  return JSON.parse(fs.readFileSync(new URL('./fixtures/semantic-temporal.workflow.json', import.meta.url)));
}

test('the standalone Workflow validator accepts automatic placement and enforces edge evidence', () => {
  const workflow = temporal();
  workflow.nodes[0].col = 6;
  workflow.nodes[0].detail = 'Prepare the task';
  Object.assign(workflow.edges[0], {
    condition: 'Ready', detail: 'Schedule the task', citations: [{ path: 'scheduler.go', line: 1 }],
  });
  assert.equal(validateWorkflow(workflow), true, JSON.stringify(validateWorkflow.errors));
  for (const [item, key, value, path] of [
    [workflow.nodes[0], 'detail', '', '/nodes/0/detail'],
    [workflow.edges[0], 'detail', '', '/edges/0/detail'],
    [workflow.edges[0], 'citations', [{ line: 1 }], '/edges/0/citations/0'],
    [workflow.edges[0], 'condition', '', '/edges/0/condition'],
    [workflow.phases[0], 'nodeIds', [], '/phases/0/nodeIds'],
    [workflow.nodes[0], 'width', 100, '/nodes/0/width'],
  ]) {
    const original = item[key];
    item[key] = value;
    assert.equal(validateWorkflow(workflow), false, path);
    assert.ok(validateWorkflow.errors.some(error => error.instancePath === path), path);
    if (original === undefined) delete item[key];
    else item[key] = original;
  }
});

test('semantic phases keep every Temporal relationship and wrap at preferred sizes despite route pins', () => {
  const workflow = temporal();
  const original = structuredClone(workflow);
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(workflow, original);
  assert.equal(result.receipt.edges.length, 13);
  assert.equal(result.receipt.nodes.length, 10);
  const titles = [...result.svg.matchAll(/<text data-node-label="" ([^>]+)>(.*?)<\/text>/g)];
  assert.equal(titles.length, 10);
  assert.ok(titles.some(([, , title]) => title.includes('<tspan')));
  assert.deepEqual(titles.map(([, , title]) => title.replace(/<[^>]*>/g, '')).sort(), workflow.nodes.map(n => n.label).sort());
  for (const [, attrs] of titles) {
    assert.match(attrs, /font-size="11"/);
    assert.doesNotMatch(attrs, /textLength/);
  }
  for (const edge of workflow.edges) {
    for (const key of ['channelX', 'route', 'labelSegment', 'fromSide', 'toSide']) delete edge[key];
  }
  assert.equal(compileWorkflow({ workflow }).svg, result.svg);
});

test('semantic workflows reject ambiguous phases and unbreakable text', () => {
  const workflow = temporal();
  workflow.phases[1].nodeIds.push('need');
  const invalid = compileWorkflow({ workflow });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.diagnostics[0].code, 'workflow/phase-member');
  workflow.phases[1].nodeIds.pop();
  workflow.nodes[0].label = 'W'.repeat(50);
  const result = compileWorkflow({ workflow });
  assert.ok(result.diagnostics.some(d => d.code === 'workflow/node-label-overflow'), JSON.stringify(result.diagnostics));
});

test('automatic ranks follow dependencies and break ties in node order', () => {
  const chain = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }];
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Steps', output: 'steps.html' }, lanes: [{ id: 'api', label: 'API' }],
    nodes: ['c', 'b', 'a'].map(id => ({ id, lane: 'api', type: 'backend', label: id })),
  };
  const retry = { from: 'c', to: 'a', role: 'return' };
  function columns(edges) {
    const result = compileWorkflow({ workflow: { ...workflow, edges } });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    return Object.fromEntries(result.receipt.nodes.map(n => [n.id, n.col]));
  }
  for (const edges of [chain, [...chain].reverse(), [retry, ...chain]]) {
    assert.deepEqual(columns(edges), { a: 0, b: 1, c: 2 });
  }
  // Independent successors take node order. A cycle breaks at the first
  // authored node and resumes dependency order from there.
  const fork = [chain[0], { from: 'a', to: 'c' }];
  const cycle = [...chain, { from: 'c', to: 'a' }];
  for (const edges of [fork, [...fork].reverse()]) assert.deepEqual(columns(edges), { a: 0, c: 1, b: 2 });
  for (const edges of [cycle, [...cycle].reverse()]) assert.deepEqual(columns(edges), { c: 0, a: 1, b: 2 });
});

test('explicit and automatic workflows measure and paint each condition once in authored context', () => {
  for (const mode of [1, 2, 'auto']) {
    const workflow = {
      schema_version: mode === 1 ? 1 : 2, diagram_type: 'workflow',
      ...(mode === 'auto' && { layout: { mode: 'auto' } }),
      meta: { title: 'Save', output: 'save.html' }, lanes: [{ id: 'api', label: 'API' }],
      nodes: ['a', 'b', 'c'].map((id, i) => ({ id, lane: 'api', col: 2 * i, type: 'backend', label: id })),
      edges: [
        { id: 'z', from: 'b', to: 'c', condition: 'Ready', detail: 'After validation' },
        { id: 'a', from: 'a', to: 'b', label: 'Go', condition: 'OK' },
      ],
    };
    const original = structuredClone(workflow);
    assert.equal(validateWorkflow(workflow), true, JSON.stringify(validateWorkflow.errors));
    const result = compileWorkflow({ workflow });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.deepEqual(workflow, original);
    assert.deepEqual(result.receipt.labels.map(item => item.label).sort(), ['Go · OK', 'Ready']);
    assert.match(result.svg, /<text [^>]+>Go · OK<\/text>/);
    assert.match(result.svg, /<text [^>]+>Ready<\/text>/);
    if (mode === 2) {
      assert.match(result.svg, /data-edge-authored-index="1"/);
      assert.match(result.svg, /data-edge-authored-index="0"/);
      workflow.edges[0].to = 'missing';
      const failure = compileWorkflow({ workflow });
      assert.equal(failure.diagnostics.find(d => d.code === 'workflow/unknown-edge-endpoint').subject.path, '/edges/0/to');
    }
  }
});

test('seven automatic ranks render conditions without expanding the native column contract', () => {
  const mainPath = Array.from({ length: 7 }, (_, i) => 'n' + i);
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Save', output: 'save.html' }, lanes: [{ id: 'api', label: 'API' }], mainPath,
    nodes: mainPath.map(id => ({ id, lane: 'api', type: 'backend', label: id })),
    edges: mainPath.slice(1).map((to, i) => ({ from: mainPath[i], to, label: 'Save', condition: 'Valid' })),
  };
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.match(result.svg, /Save · Valid/);
  assert.equal(result.receipt.columns.length, 7);
  delete workflow.layout;
  workflow.nodes.forEach((node, index) => { node.col = index; });
  assert.ok(compileWorkflow({ workflow }).diagnostics.some(d => d.code === 'schema/maximum'));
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

test('disconnected automatic chains stay contiguous above the alternative-plan cutoff and deliver cleanly', () => {
  const nodes = [];
  const edges = [];
  for (let i = 1; i <= 21; i++) {
    const check = `check_${i}`;
    const approve = `approve_${i}`;
    nodes.push(
      { id: check, lane: 'api', type: 'backend', label: `Check ${i}` },
      { id: approve, lane: 'api', type: 'backend', label: `Approve ${i}` },
    );
    edges.push({ from: check, to: approve });
  }
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Independent Pairs', output: 'pairs.html', quality_profile: 'showcase' },
    lanes: [{ id: 'api', label: 'API' }],
    nodes, edges,
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const colById = Object.fromEntries(result.receipt.nodes.map(n => [n.id, n.col]));
  for (let i = 1; i <= 21; i++) {
    assert.equal(colById[`approve_${i}`], colById[`check_${i}`] + 1,
      `pair ${i} must stay contiguous: check=${colById[`check_${i}`]}, approve=${colById[`approve_${i}`]}`);
  }
});

test('retry cycles without phases break inside the source SCC before downstream follow-ups', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', layout: { mode: 'auto' },
    meta: { title: 'Cycle Follow-up', output: 'cycle.html' },
    lanes: [{ id: 'api', label: 'API' }],
    nodes: [
      { id: 'confirm', lane: 'api', type: 'backend', label: 'Send confirmation' },
      { id: 'receive', lane: 'api', type: 'backend', label: 'Receive request' },
      { id: 'review', lane: 'api', type: 'backend', label: 'Review request' },
    ],
    edges: [
      { from: 'receive', to: 'review' },
      { from: 'review', to: 'receive' },
      { from: 'review', to: 'confirm' },
    ],
  };
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const colById = Object.fromEntries(result.receipt.nodes.map(n => [n.id, n.col]));
  assert.deepEqual(colById, { receive: 0, review: 1, confirm: 2 });
});
