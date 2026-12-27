import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { prepareExplainer, writePreparedBundle } from '../archify/explainer/prepare.mjs';
import { scanHtml } from '../archify/explainer/check.mjs';
import { compileExplainerDiagram, inlineDiagramDiagnostic } from '../archify/explainer/diagrams.mjs';
import { unpackPageBundle } from '../archify/explainer/page-bundle.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8XcAAAAASUVORK5CYII=', 'base64');
function run(args, env = {}) {
  return runCliInProcess(args, {
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1', ...env },
  });
}
function fixture() {return {schema_version:1,diagram_type:'explainer',meta:{id:'cli-document',title:'How is a draft delivered?',locale:'en'},answer:{summary:'A checked candidate preserves the authored draft.'},panels:[{id:'delivery',title:'What is checked?',blocks:[{id:'delivery-text',type:'prose',text:'The draft is parsed and checked before publication.'}]}],sources:[]};}
function temporary(t) {const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-explainer-cli-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
function write(dir,document=fixture()) {const input=path.join(dir,'author-draft.json');fs.writeFileSync(input,JSON.stringify(document,null,2)+'\n');return input;}
function bundle(file) {const scripts=scanHtml(fs.readFileSync(file,'utf8')).scripts;return JSON.parse(scripts.find(script=>script.attrs.id==='archify-explainer-prepared').text);}

test('explainer validate and render reject assessment tags in comparison row labels', async t => {
  const dir = temporary(t);
  const input = path.join(dir, 'status.md');
  const output = path.join(dir, 'status.html');
  fs.writeFileSync(input, '# Order checks\n\nCheck orders before dispatch.\n\n## Status comparison\n\n| Status | Fulfillment |\n| --- | --- |\n| {good:Ready} | Packed {good:On time} |\n| {caution:Delayed} | Held {caution:Waiting} |\n| {bad:Blocked} | Stopped {bad:Cancelled} |\n');
  const checked = await run(['validate', 'explainer', input, '--json']);
  assert.equal(checked.status, 1, checked.stdout + checked.stderr);
  const receipt = JSON.parse(checked.stdout);
  assert.equal(receipt.ok, false);
  assert.deepEqual(receipt.diagnostics.map(issue => [issue.code, issue.subject.line]), [
    ['explainer/parse-comparison', 9], ['explainer/parse-comparison', 10], ['explainer/parse-comparison', 11],
  ]);
  assert.ok(receipt.diagnostics.every(issue => /row label.*columns 1\+/i.test(issue.message)));
  const rendered = await run(['render', 'explainer', input, output]);
  assert.notEqual(rendered.status, 0, rendered.stdout + rendered.stderr);
  assert.equal(fs.existsSync(output), false);
});

test('explainer rejects layout receipts before reading input or creating temporary HTML', async t => {
  const dir = temporary(t);
  const input = write(dir);
  const before = fs.readdirSync(dir).sort();
  const env = { TMPDIR: dir, TEMP: dir, TMP: dir };
  const plain = await run(['validate', 'explainer', input, '--layout-json'], env);
  assert.equal(plain.status, 2, plain.stdout + plain.stderr);
  assert.match(plain.stderr, /--layout-json is supported for native diagram types; explainer has no layout report/);
  assert.equal(plain.stdout, '');

  for (const page of [input, path.join(dir, 'missing.md')]) {
    const json = await run(['validate', 'explainer', page, '--layout-json', '--json'], env);
    assert.equal(json.status, 2, json.stdout + json.stderr);
    const [issue] = JSON.parse(json.stdout).diagnostics;
    assert.equal(issue.code, 'cli/unsupported-option');
    assert.deepEqual(issue.subject, { command: 'validate', option: '--layout-json', type: 'explainer' });
    assert.deepEqual(issue.supportedFixes, ['use validate explainer <input> --json for explainer validation']);
  }
  const bothFlags = await run(['validate', 'explainer', input, '--json', '--with-layout', '--layout-json'], env);
  assert.equal(bothFlags.status, 2, bothFlags.stdout + bothFlags.stderr);
  assert.deepEqual(JSON.parse(bothFlags.stdout).diagnostics[0].supportedFixes, [
    'use validate explainer <input> --json for explainer validation',
  ]);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);

  const dupDoc = fixture();
  dupDoc.panels[0].blocks = [{
    id: 'seq', type: 'diagram', diagramType: 'sequence',
    spec: {
      schema_version: 1, diagram_type: 'sequence',
      meta: { title: 'Dup', output: 'dup.html' },
      participants: [{ id: 'a', label: 'A', type: 'backend' }, { id: 'b', label: 'B', type: 'backend' }],
      messages: [
        { id: 'req', from: 'a', to: 'b', label: 'First', y: 170 },
        { id: 'req', from: 'a', to: 'b', label: 'Second', y: 220 },
      ],
    },
  }];
  const dupRun = await run(['validate', 'explainer', write(dir, dupDoc), '--json'], env);
  assert.equal(dupRun.status, 1, dupRun.stdout + dupRun.stderr);
  const [dupIssue] = JSON.parse(dupRun.stdout).diagnostics;
  assert.equal(dupIssue.subject.path, '/panels/0/blocks/0/spec/messages/1/id');
  assert.deepEqual(dupIssue.supportedFixes, [
    'Set /panels/0/blocks/0/spec/messages/1/id to a unique relationship id.',
  ]);

  const inspect = await run(['inspect', 'explainer', input, '--json'], env);
  assert.equal(inspect.status, 2, inspect.stdout + inspect.stderr);
  const [issue] = JSON.parse(inspect.stdout).diagnostics;
  assert.equal(issue.code, 'cli/unsupported-option');
  assert.deepEqual(issue.supportedFixes, [
    'use an architecture diagram', 'use validate explainer <input> --json to validate an explainer document',
  ]);
});

test('verified Workflow rename replays from native, inline, and external receipts', async t => {
  const dir = temporary(t);
  const document = fixture();
  const spec = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Release workflow', output: 'workflow.html' },
    lanes: [{ id: 'team', label: 'Delivery' }, { id: 'team', label: 'Archive' }],
    nodes: [{ id: 'build', label: 'Build', type: 'backend', lane: 'team', col: 0 }],
    edges: [],
  };
  document.panels[0].blocks.push({ id: 'workflow', type: 'diagram', diagramType: 'workflow', spec });

  const nativeInput = path.join(dir, 'release.workflow.json');
  fs.writeFileSync(nativeInput, JSON.stringify(spec));
  const native = await run(['validate', 'workflow', nativeInput, '--json']);
  assert.equal(native.status, 1, native.stdout + native.stderr);
  const [nativeIssue] = JSON.parse(native.stdout).diagnostics;
  assert.equal(nativeIssue.code, 'workflow/duplicate-lane-id');
  const bundle = nativeIssue.evidence.verifiedRepair;
  assert.deepEqual(bundle, {
    kind: 'source-confirmed-duplicate-id-rename', scope: 'complete-workflow-compile',
    changes: [{ op: 'replace', path: '/lanes/1/id', value: 'team-2' }],
  });
  const repairedNativeSpec = structuredClone(spec);
  applyRepairChanges(repairedNativeSpec, bundle.changes);
  const repairedInput = path.join(dir, 'repaired.workflow.json');
  fs.writeFileSync(repairedInput, JSON.stringify(repairedNativeSpec));
  const repairedNative = await run(['validate', 'workflow', repairedInput, '--json']);
  assert.equal(repairedNative.status, 0, repairedNative.stdout + repairedNative.stderr);

  const check = await run(['validate', 'explainer', write(dir, document), '--json']);
  assert.equal(check.status, 1, check.stdout + check.stderr);
  const [issue] = JSON.parse(check.stdout).diagnostics.filter(entry => entry.evidence?.native?.code === 'workflow/duplicate-lane-id');
  assert.equal(issue.subject.path, '/panels/0/blocks/1/spec/lanes/1/id');
  assert.deepEqual(issue.evidence.verifiedRepair, {
    ...bundle, changes: [{ ...bundle.changes[0], path: issue.subject.path }],
  });
  assert.deepEqual(issue.supportedFixes, [
    `If the first declaration should keep the ID and its references, apply these edits together: set ${issue.subject.path} to "team-2".`,
  ]);
  assert.equal(issue.evidence.native.evidence.verifiedRepair, undefined);
  assert.deepEqual(issue.evidence.native.supportedFixes, []);

  const repairedInline = structuredClone(document);
  applyRepairChanges(repairedInline, issue.evidence.verifiedRepair.changes);
  const repaired = await run(['validate', 'explainer', write(dir, repairedInline), '--json']);
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);

  const block = document.panels[0].blocks[1];
  delete block.spec;
  block.source = path.basename(nativeInput);
  const external = await run(['validate', 'explainer', write(dir, document), '--json']);
  assert.equal(external.status, 1, external.stdout + external.stderr);
  const [externalIssue] = JSON.parse(external.stdout).diagnostics;
  assert.equal(externalIssue.subject.input, nativeInput);
  assert.equal(externalIssue.subject.path, '/lanes/1/id');
  assert.deepEqual(externalIssue.evidence.verifiedRepair, bundle);
  assert.deepEqual(externalIssue.supportedFixes, nativeIssue.supportedFixes);
  const externalSpec = JSON.parse(fs.readFileSync(nativeInput, 'utf8'));
  applyRepairChanges(externalSpec, externalIssue.evidence.verifiedRepair.changes);
  fs.writeFileSync(nativeInput, JSON.stringify(externalSpec));
  const repairedExternal = await run(['validate', 'explainer', write(dir, document), '--json']);
  assert.equal(repairedExternal.status, 0, repairedExternal.stdout + repairedExternal.stderr);

  const danglingLane = {
    ...spec, groups: [{ id: 'group', label: 'Group', lane: 'team-2', fromCol: 0, toCol: 0 }],
  };
  fs.writeFileSync(nativeInput, JSON.stringify(danglingLane));
  const unresolvedGroup = await run(['validate', 'workflow', nativeInput, '--json']);
  assert.equal(unresolvedGroup.status, 1, unresolvedGroup.stdout + unresolvedGroup.stderr);
  const [groupIssue] = JSON.parse(unresolvedGroup.stdout).diagnostics;
  assert.equal(groupIssue.code, 'workflow/duplicate-lane-id');
  assert.deepEqual(groupIssue.supportedFixes, []);
  assert.equal(groupIssue.evidence.verifiedRepair, undefined);

  externalSpec.nodes[0].col = 2;
  externalSpec.nodes.push({ ...externalSpec.nodes[0], col: 0 });
  fs.writeFileSync(nativeInput, JSON.stringify(externalSpec));
  const duplicatedNode = await run(['validate', 'workflow', nativeInput, '--json']);
  assert.equal(duplicatedNode.status, 1, duplicatedNode.stdout + duplicatedNode.stderr);
  const [nodeIssue] = JSON.parse(duplicatedNode.stdout).diagnostics;
  assert.equal(nodeIssue.code, 'workflow/duplicate-node-id');
  assert.deepEqual(nodeIssue.evidence.verifiedRepair, {
    ...bundle, changes: [{ op: 'replace', path: '/nodes/1/id', value: 'build-2' }],
  });
  const repairedNodeSpec = structuredClone(externalSpec);
  applyRepairChanges(repairedNodeSpec, nodeIssue.evidence.verifiedRepair.changes);
  fs.writeFileSync(repairedInput, JSON.stringify(repairedNodeSpec));
  const repairedNode = await run(['validate', 'workflow', repairedInput, '--json']);
  assert.equal(repairedNode.status, 0, repairedNode.stdout + repairedNode.stderr);

  externalSpec.nodes.push({ id: 'publish', label: 'Publish', type: 'backend', lane: 'team', col: 4 });
  externalSpec.edges = [{ from: 'build-2', to: 'publish' }];
  fs.writeFileSync(nativeInput, JSON.stringify(externalSpec));
  const unresolvedEdge = await run(['validate', 'workflow', nativeInput, '--json']);
  assert.equal(unresolvedEdge.status, 1, unresolvedEdge.stdout + unresolvedEdge.stderr);
  const [unresolvedIssue] = JSON.parse(unresolvedEdge.stdout).diagnostics;
  assert.equal(unresolvedIssue.code, 'workflow/duplicate-node-id');
  assert.equal(unresolvedIssue.evidence.verifiedRepair, undefined);
  assert.deepEqual(unresolvedIssue.supportedFixes, []);

  externalSpec.edges = [];
  externalSpec.lanes.push({ ...externalSpec.lanes[0], label: 'Another delivery lane' });
  fs.writeFileSync(nativeInput, JSON.stringify(externalSpec));
  const multipleDuplicates = await run(['validate', 'explainer', write(dir, document), '--json']);
  assert.equal(multipleDuplicates.status, 1, multipleDuplicates.stdout + multipleDuplicates.stderr);
  const [unverified] = JSON.parse(multipleDuplicates.stdout).diagnostics;
  assert.equal(unverified.evidence.native.code, 'workflow/duplicate-lane-id');
  assert.equal(unverified.evidence.verifiedRepair, undefined);
});

test('Explainer withholds a duplicate Workflow node rename that would capture an authored target', async t => {
  const dir = temporary(t);
  const spec = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Build workflow', output: 'workflow.html' },
    lanes: [{ id: 'team', label: 'Delivery' }],
    nodes: [
      { id: 'build', label: 'Build once', type: 'backend', lane: 'team', col: 0 },
      { id: 'build', label: 'Build again', type: 'backend', lane: 'team', col: 2 },
    ],
    edges: [],
  };
  const source = 'release.workflow.json';
  fs.writeFileSync(path.join(dir, source), JSON.stringify(spec));
  const step = target => ({
    id: 'step-list', type: 'steps', items: [{ id: 'step', text: 'Inspect the build.', target }],
  });
  const target = node => ({ diagram: 'workflow', node });
  for (const [name, diagramInput, reference] of [
    ['inline step', { spec }, step(target('build-2'))],
    ['external step', { source }, step(target('build-2'))],
    ['external step route', { source }, step({ diagram: 'workflow', route: ['build', 'build-2'] })],
    ['external step edges', { source }, step({ diagram: 'workflow', edges: ['build-2'] })],
    ['external prose focus', { source }, { id: 'link', type: 'prose', text: 'Inspect [the build](node:workflow.build-2).' }],
    ['external prose route', { source }, { id: 'link', type: 'prose', text: 'Inspect [the route](route:workflow.build~build-2).' }],
  ]) {
    const document = fixture();
    document.panels[0].blocks.push({ id: 'workflow', type: 'diagram', diagramType: 'workflow', ...diagramInput }, reference);
    const check = await run(['validate', 'explainer', write(dir, document), '--json']);
    assert.equal(check.status, 1, check.stdout + check.stderr);
    const { diagnostics } = JSON.parse(check.stdout);
    if (diagramInput.spec) {
      assert.ok(diagnostics.some(issue => issue.code === 'explainer/diagram-node'), name);
    } else {
      assert.ok(diagnostics.some(issue => issue.evidence?.native?.code === 'workflow/duplicate-node-id'), name);
    }
    for (const issue of diagnostics) {
      assert.equal(issue.evidence?.verifiedRepair, undefined, name);
      assert.equal(issue.evidence?.native?.evidence?.verifiedRepair, undefined, name);
      assert.ok(!issue.supportedFixes.some(fix => fix.includes('build-2')), name);
    }
  }
  const aliased = fixture();
  aliased.panels[0].blocks.push(
    { id: 'workflow', type: 'diagram', diagramType: 'workflow', source },
    { id: 'same-workflow', type: 'diagram', diagramType: 'workflow', source },
    step({ diagram: 'same-workflow', node: 'build-2' }),
  );
  const check = await run(['validate', 'explainer', write(dir, aliased), '--json']);
  assert.equal(check.status, 1, check.stdout + check.stderr);
  const [first] = JSON.parse(check.stdout).diagnostics;
  assert.equal(first.subject.diagram, 'workflow');
  assert.equal(first.evidence.native.code, 'workflow/duplicate-node-id');
  assert.equal(first.evidence.verifiedRepair, undefined);
  assert.ok(!first.supportedFixes.some(fix => fix.includes('build-2')));
});

test('inline diagram repairs rebase the subject, bundle, and prose to the authored Explainer spec', async t => {
  const dir = temporary(t);
  const document = fixture();
  const component = (id, pos) => ({ id, pos, label: id, type: 'backend', size: [120, 60] });
  const classType = (id, fields) => ({ id, label: id, kind: 'class', ...fields });
  const erEntity = (id, fields) => ({ id, label: id, ...fields });
  const erLink = (from, to, fields) => ({ from, to, fromCardinality: 'many', toCardinality: 'one', ...fields });
  const example = name => JSON.parse(fs.readFileSync(new URL(`../archify/examples/${name}.json`, import.meta.url)));
  const dataflow = example('product-analytics.dataflow');
  const lifecycle = example('deployment-release.lifecycle');
  const detail = 'Quarterly cross-regional compliance reconciliation and settlement orchestration service'.repeat(2);
  const tree = example('payment-platform.tree');
  tree.nodes[4].parent = 'ordres';
  const timeline = example('payment-incident.timeline');
  timeline.lanes = timeline.lanes.slice(0, 1);
  timeline.events = timeline.events.slice(0, 1);
  delete timeline.events[0].lane;
  const waterfall = example('checkout-request.waterfall');
  waterfall.spans[1].parent = 'requst';
  const workflowNode = (id, lane, col, fields = {}) => ({ id, lane, col, type: 'backend', label: id, ...fields });
  const workflowLanes = (...ids) => ids.map(id => ({ id, label: id }));
  const cases = [
    {
      type: 'workflow', kind: 'optional-node-width', subject: '/nodes/1/width',
      spec: {
        lanes: workflowLanes('team'),
        nodes: [workflowNode('read', 'team', 0),
          workflowNode('publish', 'team', 2, { label: 'GitHub release job', brand: 'github', width: 80 })],
        edges: [{ from: 'read', to: 'publish', label: 'data' }],
      },
      edits: [{ op: 'replace', path: '/nodes/1/width', value: 146 }],
    },
    {
      type: 'workflow', kind: 'optional-label-segment', subject: '/edges/0/route',
      spec: {
        schema_version: 2, lanes: workflowLanes('undo', 'follow-up'),
        nodes: [workflowNode('receipt', 'undo', 5, { type: 'database' }), workflowNode('rescan', 'follow-up', 5)],
        edges: [{ id: 'follow-up', from: 'receipt', to: 'rescan', label: '成功后按需另行 Scan', role: 'branch',
          variant: 'dashed', route: 'outside-right', fromSide: 'right', toSide: 'right' }],
      },
      edits: [{ op: 'add', path: '/edges/0/labelSegment', value: 1 }],
    },
    {
      type: 'workflow', kind: 'optional-route-preset', subject: '/edges/0/route',
      spec: {
        schema_version: 2, lanes: workflowLanes('source', 'target'),
        nodes: [workflowNode('a', 'source', 0), workflowNode('b', 'target', 2)],
        edges: [{ id: 'ab', from: 'a', to: 'b', route: 'straight' }],
      },
      edits: [{ op: 'remove', path: '/edges/0/route' }],
    },
    ...['label', 'sublabel'].map(field => {
      const spec = structuredClone(dataflow);
      const node = spec.nodes[1];
      node[field] = detail;
      return {
        type: 'dataflow', kind: `optional-card-backed-${field}`, subject: `/nodes/1/${field}`, spec,
        edits: [
          field === 'label' ? { op: 'replace', path: '/nodes/1/label', value: node.id } : { op: 'remove', path: '/nodes/1/sublabel' },
          { op: 'add', path: `/cards/${spec.cards.length}`, value: { dot: 'slate', title: field === 'label' ? node.id : node.label, items: [detail] } },
        ],
        withhold(spec) {
          spec.cards.push({ dot: 'slate', title: field === 'label' ? node.id : node.label, items: ['Another topic'] });
        },
      };
    }),
    {
      type: 'lifecycle', kind: 'optional-card-backed-sublabel', subject: '/states/0/sublabel',
      spec: { ...lifecycle, cards: undefined, states: lifecycle.states.map((state, index) => index === 0 ? { ...state, sublabel: detail } : state) },
      edits: [
        { op: 'remove', path: '/states/0/sublabel' },
        { op: 'add', path: '/cards', value: [{ dot: 'slate', title: lifecycle.states[0].label, items: [detail] }] },
      ],
    },
    ...['label', 'sublabel'].map(field => {
      const pointer = `/components/0/${field}`;
      return {
        type: 'architecture', kind: `optional-card-backed-${field}`, subject: pointer,
        spec: {
          layout: { mode: 'auto' },
          components: [{ id: 'api', label: 'API service', type: 'backend', [field]: detail }],
          connections: [],
        },
        edits: [
          field === 'label' ? { op: 'replace', path: pointer, value: 'api' } : { op: 'remove', path: pointer },
          { op: 'add', path: '/cards', value: [{ dot: 'slate', title: field === 'label' ? 'api' : 'API service', items: [detail] }] },
        ],
      };
    }),
    {
      type: 'architecture', kind: 'optional-component-position', subject: '/components/0/pos', sibling: '/components/2/pos',
      spec: { meta: { viewBox: [640, 480] }, components: [
        component('a1', [80, 80]), component('b1', [85, 80]),
        component('a2', [360, 270]), component('b2', [365, 270]),
      ], connections: [] },
      dynamicEdits: /^\/components\/[0-3]\/pos$/,
    },
    {
      type: 'architecture', kind: 'optional-component-position', subject: '/connections/0/label',
      spec: {
        components: [
          { ...component('client', [45, 55]), type: 'frontend', label: 'Client', size: [180, 72] },
          { ...component('gateway', [310, 55]), type: 'cloud', label: 'Gateway', size: [220, 72] },
        ],
        connections: [{ from: 'client', to: 'gateway', label: '登录 · 配对 · 加密帧', id: 'login' }],
      },
      edits: [{ op: 'replace', path: '/components/1/pos', value: [347, 55] }],
    },
    {
      type: 'architecture', kind: 'optional-viewbox-size', subject: '/meta/legend',
      spec: { meta: { viewBox: [520, 320], legend: { mode: 'auto' } },
        components: [{ ...component('policy', [56, 218.5]), label: 'Authorization policy', size: [160, 58] }], connections: [] },
      edits: [{ op: 'replace', path: '/meta/viewBox', value: [520, 331] }],
    },
    ...[
      ['tree', tree, 'replace', '/nodes/4/parent', 'orders'],
      ['timeline', timeline, 'add', '/events/0/lane', 'release'],
      ['waterfall', waterfall, 'replace', '/spans/1/parent', 'request'],
    ].map(([type, spec, op, subject, value]) => ({
      type, kind: 'source-confirmed-reference', subject, spec, edits: [{ op, path: subject, value }],
    })),
    {
      type: 'lifecycle', kind: 'source-confirmed-main-path', subject: '/mainPath',
      spec: {
        mainPath: ['ready', 'checking', 'ready', 'checking', 'approved'],
        states: [
          { id: 'ready', type: 'start', label: 'Ready' },
          { id: 'checking', type: 'decision', label: 'Checking' },
          { id: 'approved', type: 'success', label: 'Approved' },
        ],
        transitions: [
          { from: 'ready', to: 'checking' },
          { from: 'checking', to: 'ready', label: 'Retry' },
          { from: 'checking', to: 'approved', label: 'Pass' },
        ],
      },
      edits: [{ op: 'replace', path: '/mainPath', value: ['ready', 'checking', 'approved'] }],
    },
    {
      type: 'architecture', kind: 'optional-viewbox-size', subject: '/components/0', sibling: '/components/1',
      spec: { meta: { viewBox: [640, 360] }, components: [component('right', [550, 60]), component('bottom', [60, 330])], connections: [] },
      edits: [{ op: 'replace', path: '/meta/viewBox', value: [670, 390] }],
    },
    {
      type: 'architecture', kind: 'optional-component-position', subject: '/components/0/pos',
      spec: { meta: { viewBox: [640, 360] }, components: [component('worker', [-32.5, 100.25])], connections: [] },
      edits: [{ op: 'replace', path: '/components/0/pos', value: [0, 100.25] }],
    },
    {
      type: 'architecture', kind: 'optional-endpoint-sides', subject: '/connections/0/fromSide', sibling: '/connections/0',
      spec: { meta: { viewBox: [640, 360] }, components: [component('worker', [200, 100])],
        connections: [{ from: 'worker', to: 'worker', fromSide: 'bottom', label: 'Retry' }] },
      edits: [{ op: 'remove', path: '/connections/0/fromSide' }],
    },
    {
      type: 'tree', kind: 'optional-viewbox-size', subject: '/meta/viewBox',
      spec: { meta: { viewBox: [910, 240] }, layout: { direction: 'right' }, nodes: [
        { id: 'release', label: 'Release' }, ...['dev', 'staging', 'production', 'history'].map(id => ({ id, label: id, parent: 'release' })),
      ] },
      edits: [{ op: 'replace', path: '/meta/viewBox', value: [910, 298] }],
    },
    {
      type: 'timeline', kind: 'optional-layout-width', subject: '/meta/translations/legend.timeline.recovery',
      spec: { meta: { evidence: 'illustrative', locale: 'zh-TW', translations: {
        'legend.timeline.recovery': '讀取暫存備份並還原資料的同步與查詢服務'.repeat(4),
      } }, events: [
        { id: 'switch', at: '2026-10-04T01:29:00+08:00', title: '開始移轉', kind: 'change' },
        { id: 'restored', at: '2026-10-04T02:36:00+08:00', title: '完成移轉', kind: 'recovery' },
      ] },
      edits: [{ op: 'add', path: '/layout' }],
    },
    {
      type: 'waterfall', kind: 'optional-hidden-legend', subject: '/spans/0/service',
      spec: { meta: { evidence: 'measured' }, layout: { width: 360 }, spans: Array.from({ length: 40 }, (_, index) => ({
        id: `s${index}`, name: 'Request', start: index * 10, duration: 15,
        service: `production-fulfillment-inventory-reconciliation-worker-${String(index).padStart(2, '0')}`,
      })) },
      edits: [{ op: 'add', path: '/meta/legend', value: { mode: 'hidden' } }],
    },
    {
      type: 'erd', kind: 'optional-domain-grid-layout', subject: '/entities/0/tag', sibling: '/entities/1/tag',
      spec: { layout: { mode: 'grid', gapX: 1, gapY: 80 }, relationships: [], entities: [
        erEntity('alpha', { row: 0, col: 0, tag: 'Alpha domain' }),
        erEntity('beta', { row: 0, col: 1, tag: 'Beta domain' }),
      ] },
      edits: [{ op: 'replace', path: '/layout/gapX' }],
    },
    {
      type: 'erd', kind: 'optional-entity-width', subject: '/entities/0/label', sibling: '/entities/0',
      spec: { entities: [
        erEntity('hub', { label: 'Customer billing account', pos: [500, 520], width: 80, attributes: [
          { name: 'id', key: 'pk' }, { name: 'external_reference_code', key: 'uk', type: 'varchar(128)' },
        ] }),
        erEntity('leaf', { pos: [500, 100], width: 290, attributes: [{ name: 'id' }] }),
      ], relationships: Array.from({ length: 5 }, (_, i) => erLink('leaf', 'hub', {
        id: `link${i}`, fromSide: 'bottom', toSide: 'top',
      })) },
      edits: [{ op: 'replace', path: '/entities/0/width' }],
    },
    {
      type: 'erd', kind: 'optional-entity-width', subject: '/entities/0/label',
      spec: { layout: { mode: 'grid', entityW: 80 }, relationships: [], entities: [
        erEntity('history', { label: 'Transaction history', row: 0, col: 0 }),
      ] },
      edits: [{ op: 'add', path: '/entities/0/width', value: 156 }],
    },
    {
      type: 'erd', kind: 'source-confirmed-reference', subject: '/entities/0/attributes/0/references',
      spec: { entities: [
        erEntity('invoice', { pos: [45, 90], width: 175, attributes: [{ name: 'customer_id', key: 'fk', references: 'customer.i' }] }),
        erEntity('customer', { pos: [430, 90], width: 175, attributes: [{ name: 'id', key: 'pk' }] }),
      ], relationships: [erLink('invoice', 'customer')] },
      edits: [{ op: 'replace', path: '/entities/0/attributes/0/references', value: 'customer.id' }],
    },
    {
      type: 'class', kind: 'source-confirmed-reference', subject: '/relationships/0/to', sibling: '/relationships/0/from',
      spec: {
        types: [classType('invoice', { pos: [40, 90] }), classType('store', { pos: [420, 90] })],
        relationships: [{ to: 'strore', from: 'invoic', kind: 'dependency', label: 'stores' }],
      },
      edits: [
        { op: 'replace', path: '/relationships/0/to', value: 'store' },
        { op: 'replace', path: '/relationships/0/from', value: 'invoice' },
      ],
    },
    {
      type: 'class', kind: 'optional-type-width', subject: '/types/0/width',
      spec: { types: [classType('service', { pos: [40, 100], label: 'InvoiceProcessor', width: 120 })], relationships: [] },
      edits: [{ op: 'remove', path: '/types/0/width' }],
    },
    {
      type: 'class', kind: 'optional-position-clamp', subject: '/types/0/pos',
      spec: { types: [classType('service', { pos: [-64, 32] })], relationships: [] },
      edits: [{ op: 'replace', path: '/types/0/pos', value: [2, 32] }],
    },
    {
      type: 'dataflow', kind: 'optional-y-offset-removal', subject: '/nodes/0/yOffset', sibling: '/nodes/2/yOffset',
      spec: {
        meta: { viewBox: [920, 400] },
        stages: [{ label: 'Sources' }, { label: 'Processing' }, { label: 'Storage' }],
        nodes: ['source', 'transform', 'store'].map((id, stage) => ({
          id, label: id, type: stage ? 'database' : 'backend', stage, row: 1,
          ...([{ yOffset: -140 }, {}, { yOffset: 180 }][stage]),
        })),
        flows: [{ from: 'source', to: 'transform', label: 'Load' }, { from: 'transform', to: 'store', label: 'Save' }],
      },
      edits: [{ op: 'remove', path: '/nodes/0/yOffset' }, { op: 'remove', path: '/nodes/2/yOffset' }],
    },
    {
      type: 'sequence', kind: 'optional-viewbox-width', subject: '/meta/viewBox',
      spec: {
        meta: { viewBox: [640, 480] },
        participants: Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, label: `P${i}`, type: 'backend' })),
        messages: [{ from: 'p0', to: 'p1', label: 'Send', y: 180 }],
      },
      edits: [{ op: 'replace', path: '/meta/viewBox', value: [778, 480] }],
    },
    {
      type: 'class', kind: 'optional-type-grid-cell', subject: '/types/1/col',
      spec: { layout: { mode: 'grid', gapX: 150 }, relationships: [], types: [
        classType('service', { row: 0, col: 0.5 }), classType('store', { row: 0, col: 1 }), classType('audit', { row: 1, col: 1 }),
      ] },
      dynamicEdits: /^\/types\/1\/(?:row|col)$/,
    },
    ...['inheritance', 'realization'].map(kind => ({
      type: 'class', kind: 'source-confirmed-supertype', subject: '/relationships/0',
      spec: { types: [classType('service', { pos: [40, 100] }), classType('store', {
        pos: [420, 95], kind: kind === 'inheritance' ? 'interface' : 'class',
      })], relationships: [{ from: 'service', to: 'store', kind }] },
      edits: [{ op: 'replace', path: '/relationships/0/kind', value: kind === 'inheritance' ? 'realization' : 'inheritance' }],
    })),
  ];
  const prefix = '/panels/0/blocks/1/spec';
  const prepare = () => prepareExplainer(JSON.stringify(document), {
    inputPath: path.join(dir, 'study.explainer.json'), quality: 'showcase',
  });
  const rejectedDiagnostics = async () => {
    let diagnostics;
    await assert.rejects(prepare(), error => {
      assert.ok(error.archifyDiagnostics?.length, error.message);
      diagnostics = error.archifyDiagnostics;
      return true;
    });
    return diagnostics;
  };
  for (const { type, kind, spec, subject, sibling, edits, dynamicEdits, withhold } of cases) {
    const block = { id: 'native', type: 'diagram', diagramType: type, spec: {
      schema_version: type === 'lifecycle' ? 3 : 1, diagram_type: type, ...structuredClone(spec),
      meta: { title: 'Native study', output: 'diagram.html', ...spec.meta },
    } };
    document.panels[0].blocks[1] = block;
    const diagnostics = await rejectedDiagnostics();
    const [primary] = diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
    assert.equal(primary?.evidence.verifiedRepair.kind, kind, JSON.stringify(diagnostics));
    assert.equal(primary.evidence.verifiedRepair.scope, `complete-${type}-compile`);
    assert.equal(primary.subject.path, prefix + subject);
    const actualChanges = primary.evidence.verifiedRepair.changes;
    const changes = dynamicEdits
      ? actualChanges.map(change => {
        assert.ok(change.path.startsWith(prefix), change.path);
        assert.match(change.path.slice(prefix.length), dynamicEdits);
        return change;
      })
      : edits.map((edit, index) => ({
        ...edit, path: prefix + edit.path,
        ...(Object.hasOwn(edit, 'value') || edit.op === 'remove' ? {} : { value: actualChanges[index]?.value }),
      }));
    assert.ok(changes.length >= 1);
    if (kind === 'optional-layout-width') assert.ok(actualChanges[0]?.value?.width > 760);
    assert.deepEqual(actualChanges, changes);
    const operandList = changes.map(({ op, path: pointer, value }) => op === 'add' ? `add ${JSON.stringify(value)} at ${pointer}`
      : op === 'remove' ? `remove ${pointer}` : `set ${pointer} to ${JSON.stringify(value)}`).join(', ');
    assert.ok(primary.supportedFixes[0].endsWith(`${operandList}.`), primary.supportedFixes[0]);
    if (kind.startsWith('optional-card-backed-')) {
      assert.match(primary.supportedFixes[0], /Explore viewer.*omitted from the static page and print\/image exports/u);
    }
    if (sibling) {
      const linked = diagnostics.find(({ subject: target }) => target.path === prefix + sibling);
      assert.equal(linked?.evidence.verifiedRepairAt, primary.subject.path, JSON.stringify(diagnostics));
      assert.ok(linked.supportedFixes[0].endsWith(`on ${primary.subject.path} together.`));
    }
    for (const { evidence } of diagnostics) {
      assert.equal(evidence.native.evidence.verifiedRepair, undefined);
      assert.equal(evidence.native.evidence.verifiedRepairAt, undefined);
      assert.equal(evidence.native.evidence.verifiedRepairIndex, undefined);
      assert.deepEqual(evidence.native.supportedFixes, []);
    }
    const expected = structuredClone(document);
    applyRepairChanges(expected.panels[0].blocks[1].spec, changes.map(change => ({ ...change, path: change.path.slice(prefix.length) })));
    applyRepairChanges(document, primary.evidence.verifiedRepair.changes);
    assert.deepEqual(document, expected);
    const repaired = await prepare();
    assert.deepEqual(repaired.document.panels[0].blocks[1].spec, expected.panels[0].blocks[1].spec);
    if (withhold) {
      block.spec = structuredClone(spec);
      withhold(block.spec);
      const collision = await rejectedDiagnostics();
      const issue = collision.find(issue => issue.subject.path === prefix + subject);
      assert.ok(issue, JSON.stringify(collision));
      assert.equal(issue.evidence.verifiedRepair, undefined);
    }
  }
});

test('an inline fixed-canvas legend repair removes the authored viewBox and replays cleanly', async t => {
  const dir = temporary(t);
  const document = fixture();
  document.panels[0].blocks[0] = { id: 'native', type: 'diagram', diagramType: 'erd', spec: {
    schema_version: 1, diagram_type: 'erd',
    meta: { title: 'Purchase', viewBox: [480, 320], legend: { mode: 'all' } },
    layout: { mode: 'grid', origin: [32, 210] },
    entities: [{ id: 'purchase', label: 'Purchase', row: 0, col: 0, width: 120,
      attributes: [{ name: 'id', type: 'int', key: 'pk' }] }],
    relationships: [],
  } };
  const validate = () => run(['validate', 'explainer', write(dir, document), '--quality', 'showcase', '--json']);
  const failed = await validate();
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  const { diagnostics } = JSON.parse(failed.stdout);
  assert.equal(diagnostics.length, 1, failed.stdout);
  const [{ subject, evidence, supportedFixes }] = diagnostics;
  const pointer = '/panels/0/blocks/0/spec';
  assert.equal(subject.path, `${pointer}/meta/legend`);
  assert.deepEqual(evidence.verifiedRepair, { kind: 'optional-viewbox-removal', scope: 'complete-erd-compile',
    changes: [{ op: 'remove', path: `${pointer}/meta/viewBox` }] });
  assert.match(supportedFixes[0], /^If the canvas dimensions can change, /u);
  assert.ok(supportedFixes[0].endsWith(`remove ${pointer}/meta/viewBox.`), supportedFixes[0]);
  assert.equal(evidence.native.evidence.verifiedRepair, undefined);
  assert.deepEqual(evidence.native.supportedFixes, []);
  applyRepairChanges(document, evidence.verifiedRepair.changes);
  const repaired = await validate();
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
});

test('inline and external Workflow card repairs target the authored source and keep the full text in Explore', async t => {
  const dir = temporary(t);
  const document = fixture();
  const child = path.join(dir, 'workflow.json');
  const output = path.join(dir, 'explainer.html');
  const detail = 'Quarterly "cross-regional" compliance reconciliation and settlement orchestration service. '.repeat(2).trimEnd();
  const blockPointer = '/panels/0/blocks/1';
  for (const external of [false, true]) {
    const field = external ? 'label' : 'sublabel';
    const spec = JSON.parse(fs.readFileSync(new URL('../archify/examples/agent-tool-call.workflow.json', import.meta.url)));
    const node = spec.nodes[1];
    const title = external ? node.id : node.label;
    node[field] = detail;
    document.panels[0].blocks[1] = {
      id: 'tool-flow', type: 'diagram', diagramType: 'workflow',
      ...(external ? { source: 'workflow.json' } : { spec }),
    };
    if (external) fs.writeFileSync(child, JSON.stringify(spec));
    const input = write(dir, document);
    const failed = await run(['validate', 'explainer', input, '--quality', 'showcase', '--json']);
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    const { diagnostics } = JSON.parse(failed.stdout);
    const repairs = diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
    assert.equal(repairs.length, 1, failed.stdout);
    const [{ subject, evidence, supportedFixes }] = repairs;
    const prefix = external ? '' : `${blockPointer}/spec`;
    assert.equal(subject.path, `${prefix}/nodes/1/${field}`);
    assert.equal(subject.input, external ? child : input);
    if (external) assert.equal(evidence.origin.path, `${blockPointer}/source`);
    assert.equal(evidence.native.evidence.verifiedRepair, undefined);
    assert.deepEqual(evidence.native.supportedFixes, []);
    assert.match(supportedFixes[0], /only in .*Explore viewer.*omitted from the static page and print\/image exports/u);
    assert.equal(evidence.verifiedRepair.kind, `optional-card-backed-${field}`);
    const { changes } = evidence.verifiedRepair;
    const card = { dot: 'slate', title, items: [detail] };
    assert.deepEqual(changes, [
      external ? { op: 'replace', path: subject.path, value: node.id } : { op: 'remove', path: subject.path },
      { op: 'add', path: `${prefix}/cards/2`, value: card },
    ]);
    for (const { path: pointer } of changes) assert.ok(supportedFixes[0].includes(pointer));

    applyRepairChanges(external ? spec : document, changes);
    if (external) fs.writeFileSync(child, JSON.stringify(spec));
    const rendered = await run(['render', 'explainer', write(dir, document), output, '--quality', 'showcase']);
    assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
    const { html } = unpackPageBundle(bundle(output)).preparedDiagrams.diagrams['tool-flow'];
    assert.ok(html.includes('<svg'), 'prepared diagram renders its canonical SVG');
    const savedCards = external ? spec.cards : document.panels[0].blocks[1].spec.cards;
    assert.ok(savedCards.some((c) => c.items.includes(detail)), 'repair preserves full detail in cards JSON');
  }
});

test('inline Dataflow step selections resolve flow IDs and offer stable deduplication only for a clean page', async t => {
  const dir = temporary(t);
  const document = fixture();
  const blocks = document.panels[0].blocks;
  const native = {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Record flow', output: 'flow.html' },
    stages: ['Source', 'Transform', 'Store'].map(label => ({ label })),
    nodes: ['source', 'transform', 'store'].map((id, stage) => ({ id, label: id, type: 'backend', stage, row: 1 })),
    flows: [
      { id: 'load', from: 'source', to: 'transform', label: 'Load' },
      { id: 'save', from: 'transform', to: 'store', label: 'Save' },
    ],
  };
  const target = { diagram: 'record-flow', edges: ['save', 'load'] };
  blocks.push({ id: 'record-flow', type: 'diagram', diagramType: 'dataflow', spec: native },
    { id: 'steps', type: 'steps', items: [{ id: 'selected-flow', text: 'Follow the selected flows.', target }] });
  const validate = () => run(['validate', 'explainer', write(dir, document), '--quality', 'showcase', '--json']);
  const check = async () => {
    const validation = await validate();
    assert.equal(validation.status, 0, validation.stdout + validation.stderr);
    const out = path.join(dir, 'record.html');
    const render = await run(['render', 'explainer', write(dir, document), out, '--quality', 'showcase']);
    assert.equal(render.status, 0, render.stdout + render.stderr);
    const checked = await run(['check', out, '--json']);
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
    assert.deepEqual(JSON.parse(checked.stdout).composition.issues, []);
    assert.deepEqual(bundle(out).document.panels[0].blocks[2].items[0].target, target);
  };
  await check();

  target.edges = ['save', 'load', 'save', 'load'];
  const failure = await validate();
  assert.equal(failure.status, 1);
  const { diagnostics } = JSON.parse(failure.stdout);
  const [primary, ...extra] = diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
  assert.deepEqual(extra, []);
  assert.equal(primary.code, 'explainer/duplicate-reference');
  const repair = primary.evidence.verifiedRepair;
  assert.equal(repair.kind, 'optional-step-edge-dedup');
  const edgesPath = '/panels/0/blocks/2/items/0/target/edges';
  assert.deepEqual(repair.changes, [{ op: 'replace', path: edgesPath, value: ['save', 'load'] }]);
  assert.ok(primary.supportedFixes.some(fix => fix.includes(edgesPath)));
  assert.equal(diagnostics.find(entry => entry.subject.path === `${edgesPath}/3`).evidence.verifiedRepairAt, primary.subject.path);
  target.edges = repair.changes[0].value;
  await check();

  target.edges = ['load', 'missing', 'load'];
  const unknown = JSON.parse((await validate()).stdout).diagnostics;
  assert.ok(unknown.some(({ code }) => code === 'explainer/unresolved-reference'));
  assert.ok(unknown.every(({ evidence }) => !evidence.verifiedRepair));

  target.edges = ['load', 'load'];
  blocks.push({ id: 'missing-asset', type: 'image', path: 'missing.png', alt: 'Missing file' });
  const missingAsset = JSON.parse((await validate()).stdout).diagnostics;
  assert.ok(missingAsset.some(({ code }) => code === 'explainer/duplicate-reference'));
  assert.ok(missingAsset.every(({ evidence }) => !evidence.verifiedRepair));

  fs.writeFileSync(path.join(dir, 'flow.json'), JSON.stringify(native));
  const markdown = path.join(dir, 'record.md');
  const row = '| markdown-step | Follow `a|b` through the flow. | | record-flow | | | save, load, save |';
  const source = ['# Where is the record?', '', 'The transformer prepares the record.', '',
    '## Follow the record', '', '@dataflow id=record-flow source=flow.json', '', '@steps id=selected-steps', row, ''].join('\n');
  fs.writeFileSync(markdown, source);
  const markdownFailure = await run(['validate', 'explainer', markdown, '--quality', 'showcase', '--json']);
  assert.equal(markdownFailure.status, 1, markdownFailure.stdout + markdownFailure.stderr);
  const markdownIssue = JSON.parse(markdownFailure.stdout).diagnostics.find(({ evidence }) => evidence.verifiedRepair);
  assert.equal(markdownIssue?.evidence.verifiedRepair.kind, 'optional-step-edge-dedup');
  assert.ok(markdownIssue.supportedFixes.some(fix => /edge IDs cell.*save, load/u.test(fix)));
  assert.equal(fs.readFileSync(markdown, 'utf8'), source);
  fs.writeFileSync(markdown, source.replace('save, load, save', 'save, load'));
  const markdownRetry = await run(['validate', 'explainer', markdown, '--quality', 'showcase', '--json']);
  assert.equal(markdownRetry.status, 0, markdownRetry.stdout + markdownRetry.stderr);
});

test('compact cyclic diagrams remain deliverable with a stricter quality override',async t=>{
  const dir=temporary(t),input=path.join(dir,'ring.archify.md'),output=path.join(dir,'ring.html');
  const examples=[{type:'architecture',rows:[...Array.from({length:10},(_,i)=>`n${i} | Node ${i}`),...Array.from({length:10},(_,i)=>`n${i} > n${(i+1)%10}`)]},
    {type:'workflow',rows:[...Array.from({length:8},(_,i)=>`n${7-i} | N${7-i}`),...Array.from({length:8},(_,i)=>`n${i} > n${(i+1)%8}`),'n1 > n0','n1 > n3','n4 > n2']}];
  for(const {type,rows} of examples){
    const metadata='@meta quality_profile=standard locale=zh-CN';
    const source=`# Ring\n\nKeep every connection readable.\n\n${type==='workflow'?metadata+'\n\n':''}## Connections {#connections}\n\n@${type}\n${rows.map(row=>`| ${row} |`).join('\n')}\n${type==='architecture'?'\n'+metadata+'\n':''}`;
    fs.writeFileSync(input,source);
    const delivered=await run(['deliver','explainer',input,output,'--quality','showcase','--json']);
    assert.equal(delivered.status,0,delivered.stdout+delivered.stderr);
    assert.equal(bundle(output).quality,'showcase');
    assert.equal(bundle(output).document.meta.quality_profile,'standard');
    assert.equal(bundle(output).document.meta.locale,'zh-CN');
    assert.equal(fs.readFileSync(input,'utf8'),source);
    const checked=await run(['check',output,'--json','--require-provenance']);
    assert.equal(checked.status,0,checked.stdout+checked.stderr);
    const standardOutput=path.join(dir,'standard',path.basename(output));fs.mkdirSync(path.dirname(standardOutput),{recursive:true});
    const standard=await run(['deliver','explainer',input,standardOutput,'--quality','standard','--json']);
    assert.equal(standard.status,0,standard.stdout+standard.stderr);
    assert.deepEqual(bundle(standardOutput).document,bundle(output).document,'render quality cannot change the normalized source or its automatic anchors');
  }
});

test('patch quality changes resolve shorthand under the new context and preserve other authored panels',async t=>{
  const dir=temporary(t),input=path.join(dir,'draft.md'),output=path.join(dir,'original.html'),replacement=path.join(dir,'panel.md'),patched=path.join(dir,'patched.html');
  const rows=[...Array.from({length:10},(_,i)=>`n${i} | Node ${i}`),...Array.from({length:10},(_,i)=>`n${i} > n${(i+1)%10}`)];
  const source=`# Ring\n\nPreserve the graph.\n\n@meta quality_profile=standard\n\n## Notes {#notes}\n\nOriginal note.\n\n## Graph {#graph}\n\n@architecture id=ring\n${rows.join('\n')}\n`;
  fs.writeFileSync(input,source);fs.writeFileSync(replacement,'## Notes {#notes}\n\nEdited note.\n\n');
  const first=await run(['deliver','explainer',input,output,'--quality','showcase','--json']);assert.equal(first.status,0,first.stdout+first.stderr);
  const change=await run(['patch','explainer',output,'notes',replacement,patched,'--quality','standard','--json']);assert.equal(change.status,0,change.stdout+change.stderr);
  const saved=bundle(patched);assert.equal(saved.quality,'standard');assert.equal(saved.draftOmitted,true);assert.equal(saved.source.sha256,sha(Buffer.from(source.replace('Original note.','Edited note.'))));
  assert.equal(saved.document.panels[1].id,'graph');assert.equal(saved.document.panels[1].blocks[0].spec.connections.length,10);
  const checked=await run(['check',patched,'--json','--require-provenance']);assert.equal(checked.status,0,checked.stdout+checked.stderr);
});

test('explainer CLI binds original draft bytes through validate, deliver and strict check',async t=>{
  const dir=temporary(t),input=write(dir),output=path.join(dir,'result.html');
  const validation=await run(['validate','explainer',input,'--json']);assert.equal(validation.status,0,validation.stdout+validation.stderr);
  assert.equal(JSON.parse(validation.stdout).candidate.sha256,sha(fs.readFileSync(input)));
  const delivery=await run(['deliver','explainer',input,output,'--json']);assert.equal(delivery.status,0,delivery.stdout+delivery.stderr);
  const receipt=JSON.parse(delivery.stdout);assert.equal(receipt.specification.sha256,sha(fs.readFileSync(input)));assert.equal(receipt.artifact.sha256,sha(fs.readFileSync(output)));
  const frozen=bundle(output);assert.equal(frozen.draftOmitted,true);assert.equal(frozen.source.sha256,sha(fs.readFileSync(input)));assert.equal(frozen.sourcePath,undefined);
  const check=await run(['check',output,'--json','--require-provenance']);assert.equal(check.status,0,check.stdout+check.stderr);assert.equal(JSON.parse(check.stdout).deliveryReceiptId,receipt.receiptId);
});

test('explainer CLI parse and semantic failures preserve an existing artifact and actionable locations',async t=>{
  const dir=temporary(t),input=write(dir),output=path.join(dir,'result.html');
  assert.equal((await run(['deliver','explainer',input,output,'--json'])).status,0);const previous=fs.readFileSync(output);
  const doc=fixture();doc.panels[0].blocks[0].type='unsupported-widget';fs.writeFileSync(input,JSON.stringify(doc,null,2));
  const failure=await run(['deliver','explainer',input,output,'--json']);assert.equal(failure.status,1);assert.deepEqual(fs.readFileSync(output),previous);
  const diagnostic=JSON.parse(failure.stdout).diagnostics[0];assert.ok(diagnostic.code.startsWith('explainer/'));assert.ok(diagnostic.subject.line>0);assert.ok(diagnostic.subject.component);assert.ok(diagnostic.evidence.reason);assert.ok(diagnostic.evidence.example);
  fs.writeFileSync(input,'{\n  broken');const malformed=await run(['finalize','explainer',input,output,'--json']);assert.equal(malformed.status,1);const final=JSON.parse(malformed.stdout);assert.deepEqual(Object.keys(final.gates),['validate','deliver','check','browser-check']);assert.deepEqual(fs.readFileSync(output),previous);
});

test('Explainer Showcase rejects malformed source text with exact locations and Standard still delivers it', async t => {
  const dir = temporary(t);
  const doc = fixture();
  doc.answer.summary += '\u0000';
  doc.panels[0].blocks[0].text += '\uDFFF';
  doc.meta.quality_profile = 'showcase';
  const input = write(dir, doc);
  const output = path.join(dir, 'result.html');
  const standard = await run(['deliver', 'explainer', input, output, '--quality', 'standard', '--json']);
  assert.equal(standard.status, 0, standard.stdout + standard.stderr);
  const previous = fs.readFileSync(output);
  const sourceLines = fs.readFileSync(input, 'utf8').split('\n');
  const showcase = await run(['deliver', 'explainer', input, output, '--json']);
  assert.equal(showcase.status, 1, showcase.stdout + showcase.stderr);
  assert.deepEqual(fs.readFileSync(output), previous);
  const diagnostics = JSON.parse(showcase.stdout).diagnostics;
  for (const [field, pointer, codeUnit] of [
    ['summary', '/answer/summary', 'U+0000'],
    ['text', '/panels/0/blocks/0/text', 'U+DFFF'],
  ]) {
    const issue = diagnostics.find(entry => entry.subject.path === pointer);
    assert.equal(issue?.code, 'explainer/malformed-text');
    assert.equal(issue.subject.line, sourceLines.findIndex(line => line.includes(`"${field}":`)) + 1);
    assert.equal(issue.evidence.codeUnit, codeUnit);
    assert.ok(issue.supportedFixes.length);
  }

  doc.meta.quality_profile = 'standard';
  write(dir, doc);
  const overridden = await run(['validate', 'explainer', input, '--quality', 'showcase', '--json']);
  assert.equal(overridden.status, 1, overridden.stdout + overridden.stderr);
  assert.deepEqual(JSON.parse(overridden.stdout).diagnostics.map(issue => issue.code),
    ['explainer/malformed-text', 'explainer/malformed-text']);

  doc.answer.summary = 'The original glyphs remain valid 😀 �.';
  doc.panels[0].blocks[0].text = 'A valid surrogate pair and a deliberate replacement character.';
  write(dir, doc);
  const corrected = await run(['validate', 'explainer', input, '--quality', 'showcase', '--json']);
  assert.equal(corrected.status, 0, corrected.stdout + corrected.stderr);

  const native = {
    schema_version: 1, diagram_type: 'sequence', meta: { title: 'Request', output: 'request.html' },
    participants: [{ id: 'a', label: 'A\uD800', type: 'backend' }, { id: 'b', label: 'B', type: 'backend' }],
    messages: [{ from: 'a', to: 'b', label: 'Request', y: 170 }],
  };
  const nativeFile = path.join(dir, 'request.sequence.json');
  fs.writeFileSync(nativeFile, JSON.stringify(native));
  doc.panels[0].blocks.push({ id: 'request-flow', type: 'diagram', diagramType: 'sequence', source: path.basename(nativeFile) });
  write(dir, doc);
  const nested = await run(['validate', 'explainer', input, '--quality', 'showcase', '--json']);
  assert.equal(nested.status, 1, nested.stdout + nested.stderr);
  const nativeIssue = JSON.parse(nested.stdout).diagnostics.find(issue => issue.evidence.native?.code === 'source/malformed-text');
  assert.equal(nativeIssue?.subject.input, nativeFile);
  assert.equal(nativeIssue.subject.path, '/participants/0/label');
  assert.match(nativeIssue.supportedFixes[0], /reported path/);

  const blockPath = '/panels/0/blocks/1';
  const rebased = inlineDiagramDiagnostic(nativeIssue.evidence.native, blockPath, native);
  assert.equal(rebased.pointer, `${blockPath}/spec/participants/0/label`);
  assert.deepEqual(rebased.supportedFixes, nativeIssue.supportedFixes);
});

test('Explainer Showcase points malformed shorthand text to its authored row', async t => {
  const input = path.join(temporary(t), 'request.md');
  fs.writeFileSync(input, [
    '# Request', '', 'The API reads from storage.', '', '## What happens? {#request}', '',
    '@sequence id=flow', '| actor api | API | backend |', '| actor db | DB\u0000 | database |',
    '| api | db | Read |', '',
  ].join('\n'));
  const result = await run(['validate', 'explainer', input, '--quality', 'showcase', '--json']);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const issue = JSON.parse(result.stdout).diagnostics.find(entry => entry.code === 'explainer/malformed-text');
  assert.equal(issue?.subject.input, input);
  assert.equal(issue.subject.path, '/panels/0/blocks/0');
  assert.equal(issue.subject.line, 9);
  assert.deepEqual(issue.supportedFixes, [
    'Edit the diagram shorthand on line 9 to remove or replace the malformed character, then rerun validation.',
  ]);
});

test('explainer finalize checks the candidate SHA before parsing or preparing changed drafts', async t => {
  const dir = temporary(t);
  const document = fixture();
  const input = write(dir, document);
  const output = path.join(dir, 'publication', 'page.html');
  const receiptPath = path.join(dir, 'evidence', 'finalize.json');
  const validation = await run(['validate', 'explainer', input, '--quality', 'showcase', '--json']);
  assert.equal(validation.status, 0, validation.stdout + validation.stderr);
  const { candidate } = JSON.parse(validation.stdout);
  const finalize = (...flags) => run(['finalize', 'explainer', input, output, '--receipt', receiptPath, ...flags, '--json']);

  document.panels[0].blocks[0].text = 'A different valid sentence.';
  const changedProse = JSON.stringify(document);
  document.panels[0].blocks.push({ id: 'child', type: 'diagram', diagramType: 'sequence', source: 'invalid-child.json' });
  fs.writeFileSync(path.join(dir, 'invalid-child.json'), '{invalid');
  const malformed = '{\n  broken';
  for (const bytes of [changedProse, JSON.stringify(document), malformed]) {
    fs.writeFileSync(input, bytes);
    const result = await finalize('--candidate-sha256', candidate.sha256);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const [issue] = JSON.parse(result.stdout).diagnostics;
    assert.equal(issue.code, 'finalize/candidate-changed');
    assert.equal(issue.evidence.expectedSha256, candidate.sha256);
    assert.equal(issue.evidence.actualSha256, sha(bytes));
    assert.equal(fs.existsSync(path.dirname(output)), false);
    assert.equal(fs.existsSync(path.dirname(receiptPath)), false);
  }
  const unparseable = await finalize('--candidate-sha256', sha(malformed));
  assert.equal(unparseable.status, 1, unparseable.stdout + unparseable.stderr);
  assert.match(JSON.parse(unparseable.stdout).diagnostics[0].code, /^explainer\/parse-/);
  assert.equal(fs.existsSync(path.dirname(output)), false);
  assert.equal(fs.existsSync(path.dirname(receiptPath)), false);

  write(dir, document);
  const childPath = path.join(dir, 'invalid-child.json');
  const aliased = await run(['finalize', 'explainer', input, output, '--receipt', childPath, '--json']);
  assert.equal(aliased.status, 1, aliased.stdout + aliased.stderr);
  assert.match(JSON.parse(aliased.stdout).diagnostics[0].message, /input/i);
  assert.equal(fs.readFileSync(childPath, 'utf8'), '{invalid');
  assert.equal(fs.existsSync(path.dirname(output)), false);
});

test('explainer finalize persists failed child preparation and rebases width advice to the full draft', async t => {
  const dir = temporary(t);
  const document = fixture();
  const input = write(dir, document);
  const output = path.join(dir, 'page.html');
  const delivered = await run(['deliver', 'explainer', input, output, '--json']);
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
  const previous = fs.readFileSync(output);
  document.panels[0].blocks.push({
    id: 'sequence', type: 'diagram', diagramType: 'sequence',
    spec: {
      schema_version: 1, diagram_type: 'sequence',
      meta: { title: 'Participant capacity', output: 'sequence.html', viewBox: [640, 560], column_fit: 'fixed' },
      participants: Array.from({ length: 7 }, (_, index) => ({ id: `p${index}`, label: `P${index}`, type: 'backend' })),
      messages: [{ from: 'p5', to: 'p6', label: 'Send', y: 180 }],
    },
  });
  write(dir, document);
  const receiptPath = path.join(dir, 'custom.json');
  const finalize = () => run(['finalize', 'explainer', input, output, '--receipt', receiptPath, '--json']);
  const result = await finalize();
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const summary = JSON.parse(result.stdout);
  const full = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  assert.equal(summary.evidence.receipt, receiptPath);
  assert.equal(summary.evidence.summaryReceipt, path.join(dir, 'custom-summary.json'));
  assert.deepEqual(JSON.parse(fs.readFileSync(summary.evidence.summaryReceipt, 'utf8')), summary);
  assert.deepEqual(summary.gates, { validate: 'fail', deliver: 'not-run', check: 'not-run', 'browser-check': 'not-run' });
  assert.equal(full.status, 'fail');
  assert.equal(full.failedStage, 'validate');
  assert.equal(full.stages.validate.execution, 'prepare');
  assert.equal(full.stages.validate.exitCode, 1);
  assert.deepEqual(full.stages.validate.diagnostics, full.diagnostics);
  assert.equal(full.specification.sha256, sha(fs.readFileSync(input)));
  assert.equal(full.artifact.sha256, sha(previous));
  assert.ok(Date.parse(full.finishedAt) >= Date.parse(full.startedAt));
  assert.deepEqual(fs.readFileSync(output), previous);

  const pointer = '/panels/0/blocks/1/spec/meta/viewBox';
  const issue = summary.diagnostics.find(d => d.evidence.native?.code === 'sequence/participant-canvas-width');
  assert.equal(issue?.subject.path, pointer, result.stdout);
  assert.ok(issue.supportedFixes.includes(`Grow ${pointer} width to fit every participant without dropping lifelines.`));
  const repair = issue.evidence.verifiedRepair;
  assert.equal(repair.kind, 'optional-viewbox-width');
  assert.deepEqual(repair.changes.map(change => change.path), [pointer]);
  write(dir, applyRepairChanges(document, repair.changes));
  const repaired = await finalize();
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
});

test('inline advice rebases only the edit operand and preserves quoted text', () => {
  const spec = { meta: { viewBox: [640, 480] }, lanes: [{ id: 'a' }, { id: 'a' }] };
  for (const [path, text] of [
    ['/meta/viewBox', 'Grow /meta/viewBox width as described in "Grow /meta/viewBox" and `Grow /meta/viewBox`.'],
    ['/lanes/1/id', 'rename /lanes/1/id to verified unique id "a-2"'],
  ]) {
    for (const pointer of ['/panels/0/blocks/1', '/blocks/1']) {
      const advice = inlineDiagramDiagnostic({ subject: { path }, supportedFixes: [text] }, pointer, spec);
      assert.deepEqual(advice.supportedFixes, [text.replace(path, `${pointer}/spec${path}`)]);
    }
  }
});

test('finalize reports a missing out-dir value as a structured argument error', async t => {
  const dir = temporary(t);
  const input = write(dir);
  for (const option of ['--out-dir', '--out-dir=']) {
    const result = await run(['finalize', 'explainer', input, path.join(dir, 'page.html'), option, '--json']);
    assert.equal(result.status, 2, result.stdout + result.stderr);
    const [issue] = JSON.parse(result.stdout).diagnostics;
    assert.equal(issue.code, 'cli/missing-option-value');
    assert.deepEqual(issue.subject, { command: 'finalize', option: '--out-dir' });
    assert.deepEqual(issue.supportedFixes, ['provide a directory path after --out-dir']);
    assert.deepEqual(fs.readdirSync(dir), [path.basename(input)]);
  }
});

test('explainer prepared resource mutation fails before overwriting last good HTML',async t=>{
  const dir=temporary(t),doc=fixture();doc.panels[0].blocks.push({id:'contained-image',type:'image',path:'asset.png',alt:'A contained test image'});
  const input=write(dir,doc),output=path.join(dir,'result.html');fs.writeFileSync(path.join(dir,'asset.png'),png);
  const delivered=await run(['deliver','explainer',input,output,'--json']);assert.equal(delivered.status,0,delivered.stdout+delivered.stderr);const previous=fs.readFileSync(output);
  const prepared=await prepareExplainer(fs.readFileSync(input,'utf8'),{inputPath:input});const preparedPath=writePreparedBundle(dir,prepared);
  fs.writeFileSync(path.join(dir,'asset.png'),Buffer.concat([png,Buffer.from('mutation')]));
  const result=await run(['deliver','explainer',input,output,'--json'],{ARCHIFY_EXPLAINER_PREPARED:preparedPath});assert.equal(result.status,1);assert.ok(JSON.parse(result.stdout).diagnostics.some(d=>d.code==='explainer/dependency-changed'));assert.deepEqual(fs.readFileSync(output),previous);
});

test('explainer refuses a prepared bundle bound to different original source bytes',async t=>{
  const dir=temporary(t),input=write(dir),output=path.join(dir,'result.html');fs.writeFileSync(output,'last good artifact');
  const prepared=await prepareExplainer(fs.readFileSync(input,'utf8'),{inputPath:input});const preparedPath=writePreparedBundle(dir,prepared);fs.appendFileSync(input,'\n');
  const result=await run(['deliver','explainer',input,output,'--json'],{ARCHIFY_EXPLAINER_PREPARED:preparedPath});assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).diagnostics[0].code,'explainer/prepared-mismatch');assert.equal(fs.readFileSync(output,'utf8'),'last good artifact');
});

test('explainer direct render resolves contained resources against author directory',async t=>{
  const dir=temporary(t),doc=fixture();doc.panels[0].blocks.push({id:'contained-image',type:'image',path:'asset.png',alt:'A contained test image'});
  const input=write(dir,doc),output=path.join(dir,'result.html');fs.writeFileSync(path.join(dir,'asset.png'),png);
  const rendered=await run(['render','explainer',input,output]);assert.equal(rendered.status,0,rendered.stderr);assert.ok(fs.readFileSync(output,'utf8').includes('data:image/png;base64,'));
});

test('explainer finalize opts into the browser gate and reports unavailability',async t=>{
  const dir=temporary(t),input=write(dir),output=path.join(dir,'final.html');
  const result=await run(['finalize','explainer',input,output,'--browser-check','--json'],{ARCHIFY_CHROME:''});assert.equal(result.status,2,result.stdout+result.stderr);
  const receipt=JSON.parse(result.stdout);assert.deepEqual(receipt.gates,{validate:'pass',deliver:'pass',check:'pass','browser-check':'skipped'});assert.deepEqual(receipt.browserCheck,{requested:true,ran:false});assert.equal(receipt.quality,'showcase');assert.equal(receipt.specification.sha256,sha(fs.readFileSync(input)));assert.equal(receipt.ok,false);
});

test('explainer prepared bundle cannot follow same-byte draft into a different author directory',async t=>{
  const dir=temporary(t),input=write(dir),subdir=path.join(dir,'moved');fs.mkdirSync(subdir);const moved=path.join(subdir,'author-draft.json');fs.copyFileSync(input,moved);
  const prepared=await prepareExplainer(fs.readFileSync(input,'utf8'),{inputPath:input});const preparedPath=writePreparedBundle(dir,prepared),output=path.join(dir,'result.html');fs.writeFileSync(output,'last good');
  const result=await run(['deliver','explainer',moved,output,'--json'],{ARCHIFY_EXPLAINER_PREPARED:preparedPath});assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).diagnostics[0].evidence.reason,'draft-path-mismatch');assert.equal(fs.readFileSync(output,'utf8'),'last good');
});

test('explainer public writing modes warn, reject strict drafts, and permit explicit off',async t=>{
  const dir=temporary(t),document=fixture();document.panels[0].blocks[0].text='We will perform an analysis of each and every request.';const input=write(dir,document),output=path.join(dir,'result.html');
  const warning=await run(['deliver','explainer',input,output,'--writing','warn','--json']);assert.equal(warning.status,0,warning.stdout+warning.stderr);assert.ok(JSON.parse(warning.stdout).diagnostics.some(d=>d.code.startsWith('explainer/writing-')&&d.severity==='warning'));assert.equal(bundle(output).writingMode,'warn');const previous=fs.readFileSync(output);
  for(const command of ['validate','deliver','finalize']) {
    const result=await run([command,'explainer',input,...(command==='validate'?[]:[output]),'--writing','strict','--json']);assert.equal(result.status,1,result.stdout+result.stderr);assert.ok(JSON.parse(result.stdout).diagnostics.some(d=>d.code.startsWith('explainer/writing-')&&d.severity==='error'));assert.deepEqual(fs.readFileSync(output),previous);
  }
  const disabled=await run(['deliver','explainer',input,output,'--writing=off','--json']);assert.equal(disabled.status,0,disabled.stdout+disabled.stderr);assert.equal(bundle(output).writingMode,'off');assert.ok(!(JSON.parse(disabled.stdout).diagnostics||[]).some(d=>d.code.startsWith('explainer/writing-')));
  const validation = await run(['validate', 'explainer', input, '--writing', 'off', '--json']);
  assert.equal(validation.status, 0, validation.stdout + validation.stderr);
  const { command, arguments: args } = JSON.parse(validation.stdout).nextAction;
  assert.equal(command, 'finalize');
  assert.deepEqual(args.slice(args.indexOf('--writing'), args.indexOf('--writing') + 2), ['--writing', 'off']);
  const replay = await run([command, ...args.map(arg => arg === '<output.html>' ? output : arg)]);
  assert.equal(replay.status, 0, replay.stdout + replay.stderr);
  assert.equal(bundle(output).writingMode, 'off');
  assert.ok(JSON.parse(replay.stdout).diagnostics.every(d => !d.code.startsWith('explainer/writing-')));
  const native=await run(['validate','workflow',input,'--writing','strict','--json']);assert.equal(native.status,2,native.stdout+native.stderr);assert.equal(JSON.parse(native.stdout).diagnostics[0].code,'cli/unsupported-option');
});

test('explainer prepared writing mode cannot silently change across stages',async t=>{
  const dir=temporary(t),input=write(dir),output=path.join(dir,'result.html');fs.writeFileSync(output,'last good');const prepared=await prepareExplainer(fs.readFileSync(input,'utf8'),{inputPath:input,writingMode:'off'});const preparedPath=writePreparedBundle(dir,prepared);
  const result=await run(['deliver','explainer',input,output,'--writing','strict','--json'],{ARCHIFY_EXPLAINER_PREPARED:preparedPath});assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).diagnostics[0].evidence.reason,'writing-mode-mismatch');assert.equal(fs.readFileSync(output,'utf8'),'last good');
});

test('default explainer finalize succeeds without discovering or launching a browser',async t=>{
 const dir=temporary(t),input=write(dir),output=path.join(dir,'fast.html');
 const result=await run(['finalize','explainer',input,output,'--json'],{ARCHIFY_CHROME:path.join(dir,'does-not-exist')});assert.equal(result.status,0,result.stdout+result.stderr);
 const summary=JSON.parse(result.stdout);assert.deepEqual(summary.gates,{validate:'pass',deliver:'pass',check:'pass','browser-check':'not-run'});assert.deepEqual(summary.browserCheck,{requested:false,ran:false});assert.equal(summary.ok,true);
 const full=JSON.parse(fs.readFileSync(summary.evidence.receipt,'utf8'));assert.deepEqual(full.browserCheck,summary.browserCheck);assert.equal(full.stages['browser-check'].execution,'not-requested');
});

test('CR-only drafts return structured failures through public commands and preserve output (#1083)',async t=>{
  const dir=temporary(t),input=path.join(dir,'cr-only.md'),output=path.join(dir,'result.html');
  const source='# Title\r\rAnswer.\r\r## Question\r\rText.\r';
  fs.writeFileSync(input,source);fs.writeFileSync(output,'previous verified artifact');
  for(const command of ['validate','deliver','finalize']) {
    const result=await run([command,'explainer',input,...(command==='validate'?[]:[output]),'--json']);
    assert.equal(result.status,1,result.stdout+result.stderr);
    const receipt=JSON.parse(result.stdout);
    assert.ok(receipt.diagnostics.some(entry=>entry.code.startsWith('explainer/parse-')),result.stdout);
    assert.ok(receipt.diagnostics.every(entry=>entry.code!=='input/read'),result.stdout);
    assert.doesNotMatch(result.stdout+result.stderr,/Cannot read properties of null/);
    assert.equal(fs.readFileSync(output,'utf8'),'previous verified artifact');
    assert.equal(fs.readFileSync(input,'utf8'),source);
  }
});


test('literal heading separators survive public validate, deliver and finalize (#1083)',async t=>{
  const dir=temporary(t),input=path.join(dir,'headings.md'),output=path.join(dir,'result.html');
  for(const separator of ['\r','\u2028','\u2029']) {
    const source=`# Title${separator}continued {#heading}\n\nAnswer.\n\n## Question${separator}continued {#question span=7}\n\nText.\n`;
    fs.writeFileSync(input,source);
    for(const command of ['validate','deliver','finalize']) {
      const result=await run([command,'explainer',input,...(command==='validate'?[]:[output]),'--json']);
      assert.equal(result.status,0,result.stdout+result.stderr);
      assert.equal(JSON.parse(result.stdout).ok,true,result.stdout);
      if(command!=='validate') {
        const saved=bundle(output);
        assert.equal(saved.draftOmitted,true);assert.equal(saved.source.sha256,sha(fs.readFileSync(input)));
        assert.equal(saved.document.meta.title,`Title${separator}continued`);
        assert.equal(saved.document.meta.id,'heading');
        assert.equal(saved.document.panels[0].title,`Question${separator}continued`);
        assert.equal(saved.document.panels[0].id,'question');
        assert.equal(saved.document.panels[0].span,7);
      }
      assert.equal(fs.readFileSync(input,'utf8'),source);
    }
  }
});

test('workflow shorthand carries page locale into rendered lane labels (#1082)',async t=>{
  const dir=temporary(t);
  for(const [locale,label] of [['en','Branch 1'],['es','Branch 1'],['zh-CN','分支 1'],['zh-TW','分支 1'],['zh-Hant','分支 1'],[undefined,'分支 1']]) {
    const input=path.join(dir,`${locale||'default'}.md`),output=path.join(dir,`${locale||'default'}.html`);
    const source=`# Release flow\n\nA build either ships or rolls back.\n\n${locale?`@meta locale=${locale}\n\n`:''}## How does a release branch? {#question}\n\n@workflow id=flow\n| a | Build | backend |\n| b | Ship | backend |\n| c | Roll back | backend |\n| a > b | green |\n| a > c | red |\n`;
    fs.writeFileSync(input,source);
    const result=await run(['deliver','explainer',input,output,'--quality','standard','--json']);
    assert.equal(result.status,0,result.stdout+result.stderr);
    const frozen=bundle(output),html=fs.readFileSync(output,'utf8');
    assert.equal(frozen.draftOmitted,true);assert.equal(frozen.source.sha256,sha(fs.readFileSync(input)));
    assert.equal(frozen.document.panels[0].blocks[0].spec.lanes[1].label,label);
    assert.ok(html.includes(`data-node-context="${label}"`),locale||'default');
    assert.ok(html.includes(`<title>Roll back · ${label}</title>`),locale||'default');
    assert.match(html,new RegExp(`aria-label="[^"]*Roll back[^"]*${label}"`,'u'),locale||'default');
  }
});


test('page title links validate against prepared external native targets',async t=>{
  const dir=temporary(t),document=fixture();
  const native=compileExplainerDiagram('architecture',['api | API | backend','store | Store | database','api > store | writes'],{id:'system'});
  fs.writeFileSync(path.join(dir,'system.json'),JSON.stringify(native));
  document.panels[0].blocks.push({id:'system-view',type:'diagram',diagramType:'architecture',source:'system.json'});
  document.meta.title='Inspect [API](node:system-view.api)';
  const input=write(dir,document),prepared=await prepareExplainer(JSON.stringify(document),{inputPath:input});
  assert.ok(prepared.preparedDiagrams.diagrams['system-view'].semantic.nodes.some(node=>node.id==='api'));
  document.meta.title='Inspect [missing](node:system-view.absent)';
  await assert.rejects(prepareExplainer(JSON.stringify(document),{inputPath:input}),error=>{
    const issue=error.archifyDiagnostics?.find(d=>d.subject.path==='/meta/title');
    assert.ok(issue,JSON.stringify(error.archifyDiagnostics));
    assert.match(issue.message,/absent/);
    return true;
  });
});

test('failed speculative step-edge deduplication does not leak child diagnostics into render-explainer JSON output',async t=>{
  const dir=temporary(t),document=fixture();
  const badDataflow={
    schema_version:1,diagram_type:'dataflow',
    meta:{title:'Flow',output:'flow.html',quality_profile:'showcase'},
    stages:[{label:'Input'},{label:'Output'}],
    nodes:[
      {id:'src',type:'backend',label:'Source',stage:0,row:0,width:64,tag:'T'.repeat(40)},
      {id:'dst',type:'database',label:'Store',stage:1,row:0},
    ],
    flows:[{id:'load',from:'src',to:'dst',label:'load'}],
  };
  fs.writeFileSync(path.join(dir,'flow.json'),JSON.stringify(badDataflow));
  document.panels[0].blocks=[
    {id:'flow-view',type:'diagram',diagramType:'dataflow',source:'flow.json'},
    {id:'steps',type:'steps',items:[{id:'s1',text:'Load',target:{diagram:'flow-view',edges:['load','load']}}]},
  ];
  const input=write(dir,document),output=path.join(dir,'out.html');
  const result=await run(['validate','explainer',input,'--quality','showcase','--json']);
  assert.notEqual(result.status,0);
  const receipt=JSON.parse(result.stdout);
  assert.ok(receipt.diagnostics.every(d=>d.code==='explainer/duplicate-reference'),JSON.stringify(receipt.diagnostics));
  assert.ok(receipt.diagnostics.every(d=>d.evidence?.verifiedRepair===undefined));
  void output;
});

test('explainer finalize guards declared image paths, invalid UTF-8, preparation I/O receipts, and plain-text error output', async t => {
  const dir = temporary(t);
  const output = path.join(dir, 'out.html');

  // 1. Declared image path colliding with --receipt must not be overwritten.
  const collisionDoc = fixture();
  const protectedFile = path.join(dir, 'mistaken-image.json');
  const protectedBytes = '{"keep":true}\n';
  fs.writeFileSync(protectedFile, protectedBytes);
  collisionDoc.panels[0].blocks.push({ id: 'bad-img', type: 'image', path: 'mistaken-image.json', alt: 'Not an image' });
  const collisionInput = write(dir, collisionDoc);
  const collided = await run(['finalize', 'explainer', collisionInput, output, '--receipt', protectedFile, '--json']);
  assert.equal(collided.status, 1, collided.stdout + collided.stderr);
  assert.equal(fs.readFileSync(protectedFile, 'utf8'), protectedBytes);

  // 2. Invalid UTF-8 bytes report explainer/source-encoding on finalize just like validate.
  const invalidUtf8 = path.join(dir, 'invalid-utf8.md');
  fs.writeFileSync(invalidUtf8, Buffer.from([0xff, 0xfe, 0x23, 0x20, 0x54]));
  const utf8Result = await run(['finalize', 'explainer', invalidUtf8, output, '--json']);
  assert.equal(utf8Result.status, 1, utf8Result.stdout + utf8Result.stderr);
  assert.equal(JSON.parse(utf8Result.stdout).diagnostics[0].code, 'explainer/source-encoding');

  // 3. Preparation I/O error marks persisted receipts failed instead of leaving status: running.
  const validInput = path.join(dir, 'valid-draft.json');
  fs.writeFileSync(validInput, JSON.stringify(fixture(), null, 2));
  const ioReceipt = path.join(dir, 'io-receipt.json');
  const ioFail = await run(['finalize', 'explainer', validInput, output, '--receipt', ioReceipt, '--json'], {
    TMPDIR: path.join(dir, 'missing-tmpdir'),
  });
  assert.equal(ioFail.status, 1, ioFail.stdout + ioFail.stderr);
  const ioSummary = JSON.parse(ioFail.stdout);
  const ioFull = JSON.parse(fs.readFileSync(ioReceipt, 'utf8'));
  assert.equal(ioSummary.status, 'fail');
  assert.equal(ioFull.status, 'fail');
  assert.equal(ioFull.failedStage, 'validate');
  assert.equal(ioFull.diagnostics[0].code, 'finalize/runtime');

  // 4. Plain-text finalize prints preparation diagnostic message and repair guidance on stderr.
  const chartDoc = fixture();
  fs.writeFileSync(path.join(dir, 'ambiguous.csv'), 'name,value\nNorth,"1,25"\nSouth,3\n');
  chartDoc.panels[0].blocks.push({ id: 'sales', type: 'chart', data: { path: 'ambiguous.csv', kind: 'bar', x: 'name', y: ['value'] } });
  const chartInput = path.join(dir, 'chart-draft.json');
  fs.writeFileSync(chartInput, JSON.stringify(chartDoc, null, 2));
  const plainFail = await run(['finalize', 'explainer', chartInput, output, '--quality', 'showcase']);
  assert.equal(plainFail.status, 1, plainFail.stdout + plainFail.stderr);
  assert.match(plainFail.stderr, /\[explainer\/chart-data\].*Column "value" in data row 1/);
  assert.match(plainFail.stderr, /Fix: Confirm the recorded number in the source/);
});

test('deliver explainer emits Traditional Chinese chrome for zh-TW, zh-Hant and zh-HK (#1125)',async t=>{
  const dir=temporary(t);
  for(const locale of ['zh-TW','zh-Hant','zh-HK']) {
    const input=path.join(dir,`${locale}.md`),output=path.join(dir,`${locale}.html`);
    fs.writeFileSync(input,`# 快取策略\n\n使用短 TTL 控制記憶體。\n\n@meta locale=${locale}\n\n## 為什麼選擇 TTL？\n\n避免過期資料佔用空間。\n`);
    const result=await run(['deliver','explainer',input,output,'--quality','standard','--json']);
    assert.equal(result.status,0,result.stdout+result.stderr);
    const receipt=JSON.parse(result.stdout);
    assert.equal(receipt.ok,true,`${locale} receipt must be ok`);
    const checked=await run(['check',output,'--json']);
    assert.equal(checked.status,0,checked.stdout+checked.stderr);
    const html=fs.readFileSync(output,'utf8');
    for(const expected of ['結論','來源','列印 / PDF','匯出','樣式','1 個面板','跳至本文','檢視追問']) {
      assert.ok(html.includes(expected),`${locale} missing "${expected}"`);
    }
    for(const leaked of ['结论','个面板','个来源','打印 / PDF','导出','样式','跳至正文','查看追问']) {
      assert.ok(!html.includes(leaked),`${locale} leaked Simplified "${leaked}"`);
    }
  }
  const zhInput=path.join(dir,'zh-CN.md'),zhOutput=path.join(dir,'zh-CN.html');
  fs.writeFileSync(zhInput,'# 缓存策略\n\n使用短 TTL 控制内存。\n\n@meta locale=zh-CN\n\n## 为什么选择 TTL？\n\n避免过期数据占用空间。\n');
  const zhResult=await run(['deliver','explainer',zhInput,zhOutput,'--quality','standard','--json']);
  assert.equal(zhResult.status,0,zhResult.stdout+zhResult.stderr);
  const zhHtml=fs.readFileSync(zhOutput,'utf8');
  for(const expected of ['结论','来源','打印 / PDF','导出','样式','1 个面板','跳至正文','查看追问']) {
    assert.ok(zhHtml.includes(expected),`zh-CN missing "${expected}"`);
  }
});
