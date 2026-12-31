import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cli = path.resolve(__dirname, '..', 'archify', 'bin', 'archify.mjs');
// An unedited first draft: the long "no approval needed" branch from the agent
// lane to the execution lane was planned before the same-lane "denied" edge
// and took the gap between Human Approval and Blocked, so "denied" could only
// detour through the same corridor (composition/ambiguous-corridor on dev).
const fixture = path.join(__dirname, 'fixtures', 'workflow-first-draft', 'agent-tool-call.workflow.json');
const load = () => JSON.parse(fs.readFileSync(fixture, 'utf8'));

test('crossing straight corridors leave one direct path and one two-turn bypass in either priority order', () => {
  for (const verticalFirst of [true, false]) {
    const workflow = {
      schema_version: 2, diagram_type: 'workflow',
      meta: { title: 'Independent tasks', output: 'tasks.html' },
      lanes: ['input', 'queue', 'output'].map(id => ({ id, label: id })),
      nodes: [
        { id: 'start', lane: 'input', col: 2 },
        { id: 'finish', lane: 'output', col: 2 },
        { id: 'send', lane: 'queue', col: 1 },
        { id: 'receive', lane: 'queue', col: 3 },
      ].map(node => ({ ...node, type: 'backend', label: node.id })),
      edges: [
        { id: 'horizontal', from: 'send', to: 'receive', label: 'dispatch' },
        { id: verticalFirst ? 'first' : 'last', from: 'start', to: 'finish', label: 'save' },
      ],
    };
    const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.equal(result.ok, true, result.error);
    const [direct, bypass] = result.receipt.edges.map(edge => edge.points).sort((a, b) => a.length - b.length);
    assert.equal(direct.length, 2);
    assert.equal(bypass.length, 4);
    const axis = direct[0][0] === direct[1][0] ? 1 : 0;
    assert.equal(bypass[1][axis], bypass[2][axis]);
    const ends = direct.map(point => point[axis]);
    assert.ok(bypass[1][axis] < Math.min(...ends) || bypass[1][axis] > Math.max(...ends),
      'the bypass must clear the full span of the other relationship');
  }
});

test('parallel drops past an occupied row keep their tracks separate and inside the SVG', () => {
  const columns = [...'abcde'];
  const rows = ['', 'm', 't'];
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Checks', output: 'checks.html' },
    lanes: rows.map((_, i) => ({ id: `l${i}`, label: `Lane ${i}` })),
    nodes: rows.flatMap((prefix, i) => columns.map((key, col) => ({
      id: prefix + key, label: prefix + key, col, lane: `l${i}`, type: 'backend', width: 112,
    }))),
    edges: [
      ...columns.map(from => ({ from, to: 't' + from, label: 'invalid key', role: 'error' })),
      ...rows.slice(0, 2).flatMap(prefix => columns.slice(1).map((key, i) =>
        ({ from: prefix + columns[i], to: prefix + key, label: 'next' }))),
    ],
  };
  const { ok, error, receipt, svg } = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(ok, true, error);
  const [width, height] = receipt.viewBox;
  assert.ok(svg.includes(`viewBox="0 0 ${width} ${height}"`));
  assert.equal(receipt.edges.length, workflow.edges.length);
  const tracks = [];
  for (const { points } of receipt.edges) {
    assert.ok(points.every(([x, y]) => x > 0 && x < width && y > 0 && y < height));
    for (let i = 1; i < points.length - 2; i++) {
      const a = points[i], b = points[i + 1];
      const axis = a[0] === b[0] ? 0 : 1;
      const [lo, hi] = [a[1 - axis], b[1 - axis]].sort((x, y) => x - y);
      for (const track of tracks) {
        if (track.axis === axis && track.lo < hi && lo < track.hi) assert.ok(Math.abs(track.at - a[axis]) >= 12);
      }
      tracks.push({ axis, lo, hi, at: a[axis] });
    }
  }
});

test('parallel-track retries keep the narrowest verified wide plan when readability passes', () => {
  const columns = [...'abcde'];
  const rows = ['', 'm', 't'];
  const make = (nodeExtra = {}, edgeExtra = {}) => ({
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Checks', output: 'checks.html' },
    lanes: rows.map((_, i) => ({ id: `l${i}`, label: `Lane ${i}` })),
    nodes: rows.flatMap((prefix, i) => columns.map((key, col) => ({
      id: prefix + key, label: prefix + key, ...nodeExtra, col, lane: `l${i}`, type: 'backend', width: 196,
    }))),
    edges: [
      ...columns.map(from => ({ from, to: 't' + from, role: 'error', ...edgeExtra })),
      ...rows.slice(0, 2).flatMap(prefix => columns.slice(1).map((key, i) =>
        ({ from: prefix + columns[i], to: prefix + key, ...edgeExtra }))),
    ],
  });

  // Without edge labels or sublabels, the original plan fails with an ambiguous
  // corridor while both parallel-track retries pass full HTML readability.
  // Retry 1 (1268x528) must win over the wider retry 2 (1276x528).
  const plain = make();
  const result = compileWorkflow({ workflow: plain, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.receipt.requiredViewBox, [1268, 528]);
  const template = fs.readFileSync(path.resolve(__dirname, '..', 'archify', 'assets', 'template.html'), 'utf8');
  const checked = checkRenderOutputHtml(renderDiagramHtml({
    template, diagramType: 'workflow', meta: plain.meta, cards: plain.cards, diagram: plain, svg: result.svg,
  }));
  assert.equal(checked.ok, true, JSON.stringify(checked.composition?.issues));
  assert.equal(checked.composition.metrics.desktopReadabilityIssues, 0);
  assert.equal(checked.composition.issues.length, 0);

  // Adding 8px sublabels or edge labels beyond 1240px must still be rejected
  // when standalone compilation runs without verifyRenderedSvg.
  const sublabeled = compileWorkflow({ workflow: make({ sublabel: 'entry' }), qualityProfile: 'showcase' });
  assert.equal(sublabeled.ok, false);
  assert.ok(sublabeled.diagnostics.some(d => d.code === 'composition/ambiguous-corridor'));
  const sublabeledRetry = compileWorkflow({
    workflow: make({ sublabel: 'entry' }), qualityProfile: 'showcase',
    layoutFeedback: { parallelTracks: 4, fanInLabelClearance: true, cardProbe: {} },
  });
  assert.equal(sublabeledRetry.ok, false);
  assert.ok(sublabeledRetry.diagnostics.some(d => d.code === 'workflow/sublabel-readability'));

  // Adding even one 8px edge label makes a >1240px retry fail the desktop
  // readability floor when standalone compilation runs without verifyRenderedSvg.
  const oneLabeled = make();
  oneLabeled.edges.find(edge => edge.from === 'a' && edge.to === 'b').label = 'go';
  const labeled = compileWorkflow({ workflow: oneLabeled, qualityProfile: 'showcase' });
  assert.equal(labeled.ok, false);
  assert.ok(labeled.diagnostics.some(d => d.code === 'composition/ambiguous-corridor'));
});

test('a local resume and its reverse use the free side of a straight handoff', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Job retry', output: 'jobs.html' },
    lanes: [{ id: 'desk', label: 'Desk' }, { id: 'run', label: 'Run' }, { id: 'end', label: 'End', variant: 'exception' }],
    nodes: [
      ['send', 'desk', 1], ['queue', 'desk', 2, 120], ['park', 'desk', 3],
      ['claim', 'run', 2, 128], ['work', 'run', 3, 120], ['cancel', 'end', 2], ['stop', 'end', 3],
    ].map(([id, lane, col, width = 92]) => ({ id, lane, col, width, label: id, type: 'backend' })),
    edges: [
      ['send', 'queue', '通过预检'], ['queue', 'claim', '准备就绪可发出'], ['queue', 'park', '等待新配置', 'branch'],
      ['park', 'claim', '重启后试', 'return'], ['claim', 'park', '目标无法接收', 'return'],
      ['claim', 'work', '分配成功'], ['claim', 'cancel', '任务撤销', 'error'], ['work', 'stop', '处理失败', 'error'],
    ].map(([from, to, label, role]) => ({ from, to, label, role })),
  };
  const { ok, error, receipt } = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(ok, true, error);
  const path = (from, to) => receipt.edges.find(e => e.from === from && e.to === to).points;
  const direct = path('queue', 'claim');
  assert.equal(direct.length, 2);
  for (const turn of [path('park', 'claim'), path('claim', 'park')]) {
    assert.ok(turn.every(([x, y]) => x > direct[0][0] && y >= direct[0][1] && y <= direct[1][1]));
  }
});

test('a rejection branch clears the intervening card without wrapping outside the phase', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Publish a document', output: 'review.html' },
    lanes: [{ id: 'app', label: 'Editor' }, { id: 'db', label: 'Storage' }],
    phases: [{ id: 'gate', label: 'Publish', fromCol: 0, toCol: 2 }],
    nodes: [
      { id: 'start', lane: 'app', col: 0 },
      { id: 'check', lane: 'app', col: 1 },
      { id: 'denied', lane: 'app', col: 2 },
      { id: 'save', lane: 'db', col: 1 },
    ].map(node => ({ ...node, type: 'backend', label: node.id })),
    edges: [
      { id: 'submit', from: 'start', to: 'check', role: 'main' },
      { id: 'commit', from: 'check', to: 'save', role: 'main' },
      { id: 'error', from: 'start', to: 'denied', role: 'error', label: 'forbidden' },
    ],
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, result.error);
  const { nodes, edges } = result.receipt;
  const check = nodes.find(node => node.id === 'check');
  const bypass = edges.find(edge => edge.id === 'error').points;
  assert.equal(bypass.length, 4);
  assert.ok(bypass[1][1] < check.y && bypass[2][1] < check.y);
  assert.ok(edges.filter(edge => edge.id !== 'error').every(edge => edge.points.length === 2));
});

test('a labeled vertical bypass leaves the direct continuation clear', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Queue a report', output: 'report.html' },
    lanes: ['reader', 'api', 'queue'].map(id => ({ id, label: id })),
    nodes: [
      { id: 'read', lane: 'reader', col: 0 },
      { id: 'notify', lane: 'reader', col: 1 },
      { id: 'check', lane: 'api', col: 0 },
      { id: 'save', lane: 'api', col: 1 },
      { id: 'retry', lane: 'queue', col: 0 },
    ].map(node => ({ ...node, type: 'backend', label: node.id })),
    edges: [
      { id: 'store', from: 'check', to: 'save', role: 'main' },
      { id: 'defer', from: 'read', to: 'retry', role: 'error', label: 'queue it' },
      { id: 'post', from: 'read', to: 'notify', role: 'branch', label: 'ping' },
      { id: 'submit', from: 'read', to: 'check', role: 'main', label: 'validate it' },
    ],
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, result.error);
  const { edges, labels } = result.receipt;
  const bypass = edges.find(edge => edge.id === 'defer').points;
  const direct = edges.find(edge => edge.id === 'submit').points;
  const label = labels.find(item => item.edge === 'defer');
  assert.equal(bypass.length, 4);
  assert.equal(direct.length, 2);
  assert.ok(Math.abs(label.x - bypass[1][0]) - label.width / 2 <= 8.01);
  assert.ok(Math.abs(label.x - direct[0][0]) > label.width / 2);
});

function jobWorkflow(nodes, edges) {
  return {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Work queue', output: 'jobs.html' },
    lanes: ['app', 'ops', 'worker', 'terminal', 'error'].map(id => ({
      id, label: id, ...(id === 'error' ? { variant: 'exception' } : {}),
    })),
    nodes: nodes.map(([id, lane, col]) => ({ id, lane, col, label: id, type: 'backend' })),
    edges: edges.map(([from, to, role, label]) => ({ id: `${from}-${to}`, from, to, role, ...(label && { label }) })),
  };
}

function changeWorkflow({ mirrored = false } = {}) {
  return {
    schema_version: 2, diagram_type: 'workflow',
    meta: { quality_profile: 'showcase', title: 'Change control', output: 'changes.html' },
    lanes: ['plan', 'write', 'undo', 'recovery'].map(id => ({
      id, label: id, ...(id === 'recovery' ? { variant: 'exception' } : {}),
    })),
    nodes: [
      ['plan', 'plan', 1], ['confirm', 'write', 2], ['apply', 'write', 3], ['undo', 'undo', 4],
      ['aborted', 'recovery', 1], ['rolled', 'recovery', 2], ['recover', 'recovery', 3],
    ].map(([id, lane, col]) => ({
      id, lane, col: mirrored ? 4 - col : col, label: id, type: 'backend', tag: 'Report',
    })),
    edges: [
      ['ready', 'plan', 'confirm', 'main'], ['confirm', 'confirm', 'apply', 'main'],
      ['undo', 'apply', 'undo', 'return'], ['precheck', 'apply', 'aborted', 'error'],
      ['fail', 'apply', 'rolled', 'error'], ['compfail', 'apply', 'recover', 'error'],
      ['undofail', 'undo', 'recover', 'error'],
    ].map(([id, from, to, role], i) => ({
      from, to, role, ...(mirrored ? { id: `f${i}` } : { id, label: 'status' }),
    })),
  };
}

test('a straight exit and its two siblings fit between the fork and the recovery row', () => {
  const result = compileWorkflow({ workflow: changeWorkflow(), qualityProfile: 'showcase' });
  assert.equal(result.ok, true, result.error);
  const pathFor = to => result.receipt.edges.find(edge => edge.from === 'apply' && edge.to === to).points;
  assert.equal(pathFor('recover').length, 2);
  for (const target of ['aborted', 'rolled']) {
    const points = pathFor(target);
    assert.ok(points.every(([, y]) => y >= points[0][1] && y <= points.at(-1)[1]), JSON.stringify(points));
  }
});

test('a mirrored fork at the left margin clears the rendered legend heading', () => {
  const workflow = changeWorkflow({ mirrored: true });
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, result.error);
  assert.match(result.svg, />Legend<\/text>/);
  const check = checkRenderOutputHtml(result.svg);
  assert.ok(check.ok, JSON.stringify(check.checks.filter(item => !item.ok)));
});

test('a branch that skips a check leaves the one-turn approach to that check open', () => {
  const workflow = jobWorkflow([
    ['review', 'app', 1], ['check', 'ops', 1], ['work', 'worker', 0],
    ['terminal', 'terminal', 0], ['abort', 'error', 0],
  ], [
    ['work', 'check', 'main'], ['check', 'review', 'main'], ['abort', 'review', 'branch'],
    ['work', 'terminal', 'branch', 'Log'], ['work', 'abort', 'error', 'Failed'],
  ]);
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, result.error);
  const pathFor = id => result.receipt.edges.find(edge => edge.id === id).points;
  assert.equal(pathFor('work-check').length, 3);
  assert.equal(pathFor('check-review').length, 2);
  const check = result.receipt.nodes.find(node => node.id === 'check');
  assert.ok(pathFor('abort-review').some(([x]) => x > check.x + check.width));
});

test('a labeled retry clears both failure inputs and stays on the left of the first column', () => {
  const workflow = jobWorkflow([
    ['enter', 'app', 0], ['submit', 'app', 1], ['review', 'app', 3],
    ['prepare', 'ops', 1], ['check', 'ops', 3], ['build', 'worker', 1],
    ['work', 'worker', 2], ['merge', 'worker', 4], ['terminal', 'terminal', 2], ['failed', 'error', 0],
  ], [
    ['enter', 'submit', 'main', 'Send job'], ['submit', 'prepare', 'main'], ['prepare', 'build', 'main'],
    ['build', 'work', 'main'], ['work', 'check', 'main'], ['check', 'review', 'main'], ['review', 'merge', 'main'],
    ['prepare', 'failed', 'error', 'Rejected'], ['build', 'failed', 'error'],
    ['failed', 'enter', 'return', 'Try again'], ['work', 'terminal', 'branch', 'Send job'],
  ]);
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, result.error);
  const { edges, nodes, labels } = result.receipt;
  assert.equal(edges.length, workflow.edges.length);
  const retry = edges.find(edge => edge.id === 'failed-enter').points;
  assert.equal(retry.length, 4);
  assert.equal(retry[1][0], retry[2][0]);
  assert.ok(retry[1][0] < Math.min(...nodes.map(node => node.x)));
  const caption = labels.find(label => label.edge === 'failed-enter');
  assert.ok(caption.x - caption.width / 2 > retry[1][0]);
});

test('automatic counterflows share a gap as two straight arrows with captions on the outside', () => {
  for (const vertical of [false, true]) {
    const workflow = {
      schema_version: 2, diagram_type: 'workflow', meta: { title: 'Review', output: 'review.html' },
      lanes: [{ id: 'edit', label: 'Editing' }, ...(vertical ? [{ id: 'check', label: 'Check' }] : [])],
      nodes: [
        { id: 'draft', lane: 'edit', col: 1, type: 'frontend', label: 'Edit draft' },
        { id: 'gate', lane: vertical ? 'check' : 'edit', col: vertical ? 1 : 2, type: 'security', label: 'Review' },
      ],
      edges: [
        { id: 'submit', from: 'draft', to: 'gate', label: 'submit' },
        { id: 'revise', from: 'gate', to: 'draft', label: 'changes needed', role: 'return' },
      ],
    };
    const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.equal(result.ok, true, result.error);
    const { edges, labels } = result.receipt;
    const axis = vertical ? 0 : 1;
    const [low, high] = edges.toSorted((a, b) => a.points[0][axis] - b.points[0][axis]);
    assert.ok(low.points[0][axis] < high.points[0][axis]);
    for (const edge of [low, high]) {
      assert.equal(edge.points.length, 2);
      const slot = edge.points[0][axis];
      assert.equal(edge.points[1][axis], slot);
      const label = labels.find(item => item.edge === edge.id);
      const position = vertical ? label.x : label.y;
      assert.ok(edge === low ? position < slot : position > slot);
    }
  }
});

test('two returns nest around the last lane and keep incoming arrowheads distinct in either direction', () => {
  for (const mirrored of [false, true]) {
    const workflow = {
      schema_version: 2, diagram_type: 'workflow',
      meta: { title: 'Job routing', output: 'jobs.html' },
      lanes: [
        { id: 'jobs', label: 'Processing' }, { id: 'route', label: 'Routing' },
        { id: 'history', label: '运行时调用与回写' }, { id: 'api', label: 'Return' },
      ],
      nodes: [
        { id: 'gate', lane: 'jobs', col: 2, sublabel: 'Access checks and publishing' },
        { id: 'write', lane: 'jobs', col: 1 },
        { id: 'hidden', lane: 'route', col: 2 },
        { id: 'old', lane: 'history', col: 1 },
        { id: 'client', lane: 'api', col: 4 },
      ].map(node => ({ ...node, col: mirrored ? 4 - node.col : node.col, type: 'backend', label: node.id })),
      edges: [
        { id: 'arrive', from: 'write', to: 'gate' },
        { id: 'backup', from: 'old', to: 'gate' },
        { id: 'outer', from: 'client', to: 'write', role: 'return', variant: 'emphasis' },
        { id: 'inner', from: 'client', to: 'gate', role: 'return', variant: 'emphasis' },
        { id: 'hide', from: 'gate', to: 'hidden' },
      ],
    };
    if (mirrored) workflow.edges.reverse();
    const original = structuredClone(workflow);
    const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(workflow, original);
    const { edges } = result.receipt;
    const route = id => edges.find(edge => edge.id === id).points;
    assert.equal(route('arrive').length, 2);
    assert.ok(Math.max(...route('outer').map(p => p[1])) > Math.max(...route('inner').map(p => p[1])));
    const tips = edges.filter(edge => edge.to === 'gate').map(edge => edge.points.at(-1)[1]).sort((a, b) => a - b);
    assert.equal(tips.length, 3);
    assert.ok(tips[1] - tips[0] >= 7 * 1.4 && tips[2] - tips[1] >= 3.5 * (1.4 + 1.8));

    // A condition-only return needs the same port allocation as its visible label.
    const inner = workflow.edges.find(edge => edge.id === 'inner');
    inner.label = 'OK';
    const labeled = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.ok(labeled.ok, labeled.error);
    delete inner.label;
    inner.condition = 'OK';
    const conditional = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.ok(conditional.ok, conditional.error);
    assert.deepEqual(conditional.receipt.edges, labeled.receipt.edges);
  }
});

test('two returns leave room for the report branch, even when a long outer detour would pass', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Notifications', output: 'notify.html' },
    lanes: ['Processing', 'Routing', 'Report', 'Return'].map(label => ({ id: label.toLowerCase(), label })),
    nodes: [
      { id: 'read', lane: 'processing', col: 4 },
      { id: 'gate', lane: 'processing', col: 2, width: 152 },
      { id: 'write', lane: 'processing', col: 1 },
      { id: 'log', lane: 'report', col: 3 },
      { id: 'api', lane: 'return', col: 4 },
      { id: 'hidden', lane: 'routing', col: 2 },
      { id: 'share', lane: 'routing', col: 3 },
    ].map(node => ({ ...node, type: 'backend', label: node.id })),
    edges: [
      { from: 'api', to: 'gate' }, { id: 'report-read', from: 'log', to: 'read' },
      { from: 'api', to: 'write' }, { id: 'report-api', from: 'log', to: 'api' },
    ],
  };
  for (const busy of [false, true]) {
    // The extra arrivals turn a six-bend detour into a reversed entry overlap.
    if (busy) workflow.edges.push({ from: 'write', to: 'gate' },
      { from: 'gate', to: 'hidden' }, { from: 'share', to: 'hidden' });
    const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.ok(result.ok, result.error);
    const { edges } = result.receipt;
    assert.equal(edges.length, workflow.edges.length);
    for (const edge of edges) assert.ok(edge.points.length <= (edge.from === 'log' ? 3 : 5),
      `${edge.from}->${edge.to} took ${edge.points.length - 2} bends`);
  }

  // The header error is real. The renderer can still fix the reversed entries
  // without sending the author back to edit the process or pin either route.
  workflow.phases = [
    { id: 'initial', label: 'Initial', fromCol: 1, toCol: 2 },
    { id: 'final', label: 'Final', fromCol: 2, toCol: 4 },
  ];
  const failed = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.diagnostics.filter(d => d.severity !== 'warning').map(d => d.code),
    ['workflow/phase-overlap']);
  assert.equal(failed.receipt.edges.length, workflow.edges.length);
  workflow.phases[0].toCol = 1;
  const corrected = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.ok(corrected.ok, corrected.error);
  assert.deepEqual(failed.receipt.edges.map(d => d.points), corrected.receipt.edges.map(d => d.points));
});

test('a diagonal return leaves the one-bend exit of a review fork free in either direction', () => {
  for (const [start, end] of [[1, 2], [2, 1]]) {
    const workflow = {
      schema_version: 2, diagram_type: 'workflow',
      meta: { title: 'Approval', output: 'approval.html' },
      lanes: ['Draft', 'Review', 'Decision'].map(id => ({ id, label: id })),
      nodes: [
        ['draft', 'Draft', start], ['summary', 'Draft', end],
        ['review', 'Review', start], ['edit', 'Review', end], ['approve', 'Decision', end],
      ].map(([id, lane, col]) => ({ id, lane, col, label: id, type: 'backend' })),
      edges: [
        { from: 'draft', to: 'review', label: 'Review' },
        { from: 'draft', to: 'summary', label: 'Save' },
        { from: 'review', to: 'edit', role: 'branch' },
        { from: 'edit', to: 'draft', role: 'return', label: 'Revise draft' },
        { from: 'review', to: 'approve' },
      ],
    };
    const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
    assert.ok(result.ok, result.error);
    const route = to => result.receipt.edges.find(edge => edge.to === to).points;
    assert.equal(route('approve').length, 3);
    assert.ok(route('draft').length <= 5);
    for (const id of ['review', 'summary', 'edit']) assert.equal(route(id).length, 2);
  }
});

test('a side-pinned exit stays straight by aligning its free port and sliding its label past an arrival', () => {
  const workflow = {
    schema_version: 2, diagram_type: 'workflow', meta: { title: 'Access', output: 'access.html' },
    lanes: [{ id: 'ui', label: 'Share' }, { id: 'api', label: 'Access' }],
    nodes: [
      { id: 'link', type: 'frontend', label: 'Share', lane: 'ui', col: 1 },
      { id: 'gate', type: 'backend', label: 'Access', lane: 'api', col: 0 },
      { id: 'download', type: 'backend', label: 'Download', lane: 'api', col: 2 },
    ],
    edges: [
      { id: 'arrival', from: 'link', to: 'gate', fromSide: 'bottom', toSide: 'right', label: 'Shared link' },
      { id: 'exit', from: 'gate', to: 'download', fromSide: 'right', toSide: 'left', label: 'Export' },
    ],
  };
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, result.error);
  const { edges, nodes, labels } = result.receipt;
  const arrival = edges.find(edge => edge.id === 'arrival').points;
  const exit = edges.find(edge => edge.id === 'exit').points;
  const gate = nodes.find(node => node.id === 'gate');
  assert.equal(exit.length, 2, 'a small port offset should not force a U-shaped route');
  assert.equal(exit[0][1], exit[1][1]);
  assert.equal(exit[0][0], gate.x + gate.width);
  assert.equal(exit[1][0], nodes.find(node => node.id === 'download').x);
  assert.equal(exit[0][0], arrival.at(-1)[0]);
  assert.ok(Math.abs(exit[0][1] - arrival.at(-1)[1]) >= 14, 'keep the shared ports distinct');
  const label = labels.find(entry => entry.label === 'Export');
  assert.ok(label.x - label.width / 2 > arrival[0][0] + 4, 'keep the label clear of the vertical arrival');
});

test('automatic exception routes find free space without moving nodes out of their authored lanes and columns', () => {
  // Reduced synthetic failure: a lower exception and a normal arrival occupy
  // the fixed offset tracks. Neither dropping the branch nor changing its
  // lane is an acceptable repair. Mixed-script text retains width pressure.
  const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'workflow-free-space.json'), 'utf8'));
  const authored = structuredClone(workflow);
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(workflow, authored);
  const sorted = entries => entries.sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(sorted(result.receipt.nodes.map(node => [node.id, node.lane, node.col])),
    sorted(workflow.nodes.map(node => [node.id, node.lane, node.col])));
  assert.deepEqual(sorted(result.receipt.edges.map(edge => [edge.id, edge.from, edge.to])),
    sorted(workflow.edges.map(edge => [edge.id, edge.from, edge.to])));
  assert.deepEqual(result.receipt.labels.map(entry => entry.label).sort(),
    workflow.edges.map(edge => edge.label).sort());
  assert.deepEqual(compileWorkflow({ workflow: authored }).receipt, result.receipt);
});

test('an automatic edge squeezed into a shared corridor is planned first instead of failing the draft', () => {
  const validation = spawnSync(process.execPath, [cli, 'validate', 'workflow', fixture, '--quality', 'showcase', '--json'], { encoding: 'utf8' });
  assert.equal(validation.status, 0, validation.stdout + validation.stderr);
});

test('route-order feedback is deterministic and leaves the document untouched', () => {
  const workflow = load();
  const before = JSON.stringify(workflow);
  const first = compileWorkflow({ workflow });
  const second = compileWorkflow({ workflow: load() });
  assert.equal(first.ok, true, first.error);
  assert.equal(JSON.stringify(workflow), before);
  assert.deepEqual(first.receipt.edges, second.receipt.edges);
});

test('a row reset in mainPath does not force the author to reroute a recoverable branch', () => {
  const apply = ['confirm', 'checks', 'paths', 'write', 'receipt'];
  const undo = ['undoask', 'undoconfirm', 'undocheck', 'reverse', 'undone'];
  const mainPath = [...apply, ...undo];
  const row = (lane, ids) => ids.map((id, col) => ({ id, lane, col, type: 'backend', label: id }));
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Approval', output: 'approval.html', quality_profile: 'showcase', legend: { mode: 'hidden' } },
    lanes: [{ id: 'apply', label: 'Apply' }, { id: 'failure', label: 'Failure', variant: 'exception' }, { id: 'undo', label: 'Undo' }],
    mainPath,
    nodes: [
      ...row('apply', apply), ...row('undo', [...undo, 'recover']),
      { id: 'stop', label: 'Stop', type: 'backend', lane: 'failure', col: 1 },
      { id: 'rollback', label: 'Rollback', type: 'backend', lane: 'failure', col: 3 },
    ],
    edges: [
      ...mainPath.slice(1).map((to, i) => ({ from: mainPath[i], to })),
      { from: 'checks', to: 'stop', label: 'stale', role: 'error' },
      { from: 'paths', to: 'stop', label: 'conflict', role: 'error' },
      { from: 'write', to: 'rollback', label: 'failure', role: 'error' },
      { from: 'reverse', to: 'recover', label: 'conflict', role: 'error' },
    ],
  };
  const before = structuredClone(workflow);
  const result = compileWorkflow({ workflow });
  assert.equal(result.ok, false);
  assert.deepEqual(workflow, before);
  assert.deepEqual(result.diagnostics.map(d => d.code), ['workflow/main-path-backward-step']);
  assert.deepEqual(result.diagnostics[0].subject, {
    diagramType: 'workflow', from: 'receipt', to: 'undoask', path: '/mainPath/5',
  });
  assert.deepEqual(result.diagnostics[0].evidence, {
    fromPath: '/mainPath/4', toPath: '/mainPath/5', fromCol: 4, toCol: 0,
  });
  const corrected = compileWorkflow({ workflow: { ...workflow, mainPath: apply } });
  assert.ok(corrected.ok, corrected.error);
  assert.deepEqual(result.receipt.edges, corrected.receipt.edges);

  workflow.nodes.push({ id: 'duplicate', lane: 'apply', col: 0, type: 'backend', label: 'Duplicate' });
  workflow.edges.splice(4, 1);
  const overlapping = compileWorkflow({ workflow });
  assert.deepEqual(overlapping.diagnostics.map(d => d.code).sort(), [
    'workflow/main-path-backward-step', 'workflow/main-path-missing-edge', 'workflow/node-overlap',
  ]);
});

test('pinned geometry keeps its own diagnostic: only automatic edges are re-ordered', () => {
  const workflow = load();
  workflow.edges.find((edge) => edge.id === 'e_auto').via = [[480.8, 243], [480.8, 449], [539.2, 449]];
  workflow.edges.find((edge) => edge.id === 'e_denied').via = [[480.8, 367], [480.8, 325], [539.2, 325]];
  const authored = structuredClone(workflow);
  const pinned = compileWorkflow({ workflow });
  assert.equal(pinned.ok, false);
  assert.deepEqual(pinned.diagnostics.filter(({ severity }) => severity !== 'warning')
    .map(({ code }) => code), ['workflow/explicit-pin-conflict']);
  assert.deepEqual(workflow, authored);
});

// The "customer impact" edge runs from the on-call lane down to the comms lane,
// and its one horizontal stretch is shorter than its 82px label. Keeping
// the label there made the planner detour the edge into a U below its target.
const incident = path.join(__dirname, 'fixtures', 'workflow-first-draft', 'incident-response.workflow.json');

test('a label that does not fit its preferred stretch moves to a run that clears every node, so the edge does not detour to make room', () => {
  const validation = spawnSync(process.execPath, [cli, 'validate', 'workflow', incident, '--quality', 'showcase', '--json'], { encoding: 'utf8' });
  assert.equal(validation.status, 0, validation.stdout + validation.stderr);
  const raw = JSON.parse(fs.readFileSync(incident, 'utf8'));
  for (const qualityProfile of ['showcase', 'standard']) {
    const result = compileWorkflow({ workflow: structuredClone(raw), qualityProfile });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    const edge = result.receipt.edges.find((entry) => entry.from === 'triage' && entry.to === 'status');
    const source = result.receipt.nodes.find(node => node.id === 'triage');
    const target = result.receipt.nodes.find(node => node.id === 'status');
    assert.equal(edge.points.length, 3, `${qualityProfile}: one bend, even with the short horizontal run`);
    const [start, turn, end] = edge.points;
    assert.equal(start[1], source.y + source.height);
    assert.deepEqual(turn, [start[0], end[1]]);
    assert.deepEqual(end, [target.x, target.y + target.height / 2]);
    if (qualityProfile === 'standard') {
      assert.ok(end[0] - turn[0] < result.receipt.labels.find(label => label.label === 'customer impact').width);
    }
  }
});

// Two error edges into Denied used to share a 12px port gap (arrowheads
// overlapping). Raising the same-side clearance floor to 16px separates them.
const refund = path.join(__dirname, 'fixtures', 'workflow-first-draft', 'customer-refund.workflow.json');

test('two automatic arrivals on one side of a node keep at least 16px between their ports', () => {
  const result = compileWorkflow({ workflow: JSON.parse(fs.readFileSync(refund, 'utf8')) });
  assert.equal(result.ok, true, result.error);
  const ends = result.receipt.edges
    .filter((edge) => edge.to === 'deny')
    .map((edge) => edge.points.at(-1));
  assert.ok(ends.length >= 2);
  const axis = Math.abs(ends[0][0] - ends[1][0]) >= Math.abs(ends[0][1] - ends[1][1]) ? 0 : 1;
  const values = ends.map((point) => point[axis]).sort((a, b) => a - b);
  for (let index = 1; index < values.length; index += 1) {
    assert.ok(values[index] - values[index - 1] >= 16, `ports ${values[index - 1]} and ${values[index]} are only ${values[index] - values[index - 1]}px apart`);
  }
});

test('a crossing-free route retry can finish automatic sublabel sizing before error counts are compared', () => {
  // Synthetic mixed-script text holds the width pressure of the reproduction.
  // Retrying a return edge removes one crossing but exposes several readable
  // font-width errors. Counting errors alone discarded that recoverable plan.
  const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'workflow-route-text-recovery.json'), 'utf8'));
  const original = structuredClone(workflow);
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(workflow, original);
  assert.deepEqual(result.receipt.nodes.map(node => node.id).sort(), workflow.nodes.map(node => node.id).sort());
  assert.deepEqual(result.receipt.edges.map(edge => [edge.from, edge.to]).sort(), workflow.edges.map(edge => [edge.from, edge.to]).sort());
});

test('automatic cancellation arrivals clear a sibling label without authoring ports or deleting branches', () => {
  const workflow = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'workflow-fanin-label-recovery.json'), 'utf8'));
  const original = structuredClone(workflow);
  const result = compileWorkflow({ workflow, qualityProfile: 'showcase' });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(workflow, original);
  assert.deepEqual(result.receipt.nodes.map(node => node.id).sort(), workflow.nodes.map(node => node.id).sort());
  assert.deepEqual(result.receipt.edges.map(edge => [edge.id, edge.from, edge.to]).sort(),
    workflow.edges.map(edge => [edge.id, edge.from, edge.to]).sort());
  assert.deepEqual(result.receipt.labels.map(entry => entry.label).sort(),
    workflow.edges.filter(edge => edge.label).map(edge => edge.label).sort());

  // Receipt indexes refer to the input array, while routing uses canonical
  // order. Reordering that array must not change the recovered scene.
  const reordered = structuredClone(workflow);
  reordered.edges.reverse();
  const reversed = compileWorkflow({ workflow: reordered, qualityProfile: 'showcase' });
  assert.equal(reversed.ok, true, JSON.stringify(reversed.diagnostics));
  assert.deepEqual(reversed.receipt.edges, result.receipt.edges);
  assert.deepEqual(reversed.receipt.labels, result.receipt.labels);
});
