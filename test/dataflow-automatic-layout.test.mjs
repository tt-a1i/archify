import { runCliInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { compileDataflow, compileStageCandidate } from '../archify/renderers/dataflow/dataflow-compiler.mjs';
import { hasPinnedFlowGeometry } from '../archify/renderers/dataflow/joint-label-routing.mjs';
import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { layoutReportFromSvg } from '../archify/renderers/shared/layout-report.mjs';
import { withRendererContext } from '../archify/renderers/shared/renderer-context.mjs';
import { recordDiagnostic, withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics.mjs';
import { collectArrowheadCollisions, labelPoint, segmentRectClearanceWithin } from '../archify/renderers/shared/geometry.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { renderedArrowheadMasks } from './helpers/showcase-validation.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('explicit zero-valued geometry and empty waypoints pin a Dataflow route', () => {
  const flow = { from: 'a', to: 'b', route: 'auto' };
  assert.equal(hasPinnedFlowGeometry(flow), false);
  for (const key of ['labelDx', 'labelDy', 'labelSegment', 'channelX', 'channelY']) {
    assert.equal(hasPinnedFlowGeometry({ ...flow, [key]: 0 }), true, key);
  }
  assert.equal(hasPinnedFlowGeometry({ ...flow, via: [] }), true);
});

async function inspect(t, diagram, { quality, envQuality, withLayout = false } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dataflow-auto-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const input = path.join(cwd, 'source.json');
  const source = JSON.stringify(diagram);
  fs.writeFileSync(input, source);
  const env = { ...process.env };
  delete env.ARCHIFY_QUALITY_PROFILE;
  if (envQuality !== undefined) env.ARCHIFY_QUALITY_PROFILE = envQuality;
  const qualityArgs = quality ? ['--quality', quality] : [];
  const layoutArgs = withLayout ? ['--with-layout'] : [];
  const result = await runCliInProcess(['validate', 'dataflow', input, '--json', ...qualityArgs, ...layoutArgs], { env });
  assert.equal(fs.readFileSync(input, 'utf8'), source, 'automatic layout must not rewrite authored input');
  const receipt = JSON.parse(result.stdout);
  return { result, receipt, input, output: path.join(cwd, 'diagram.html'), env, qualityArgs };
}
function pipeline() {
  return {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Request processing', output: 'diagram.html', quality_profile: 'showcase' },
    stages: ['Input', 'Prepare', 'Execute', 'Decode', 'Output'].map(label => ({ label })),
    nodes: [
      { id: 'input', type: 'frontend', label: 'Configuration', stage: 0, row: 0 },
      { id: 'prepare', type: 'backend', label: 'Invocation', stage: 1, row: 0 },
      { id: 'task', type: 'backend', label: 'Task', stage: 2, row: 0 },
      { id: 'provider', type: 'external', label: 'Provider', stage: 2, row: 2 },
      { id: 'bytes', type: 'external', label: 'Log bytes', stage: 3, row: 2 },
      { id: 'decoded', type: 'backend', label: 'Answer and status', stage: 3, row: 0,
        sublabel: 'success / failed / timeout / cancelled' },
      { id: 'output', type: 'backend', label: 'Ordered results', stage: 4, row: 0,
        sublabel: 'complete / partial / failed' },
      { id: 'archive', type: 'database', label: 'Archive', stage: 4, row: 2 },
    ],
    flows: [
      ['input', 'prepare', 'configuration'], ['prepare', 'task', 'task input'],
      ['task', 'provider', 'command'], ['provider', 'bytes', 'log bytes'],
      ['bytes', 'decoded', 'decode'], ['task', 'decoded', 'timeout / cancellation'],
      ['decoded', 'output', 'answer'], ['output', 'archive', 'save mode'],
    ].map(([from, to, label], index) => ({ id: `f${index}`, from, to, label })),
  };
}

test('Dataflow layout inspection returns measured geometry for a rejected route without accepting it', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Storage', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'Input' }, { label: 'Store' }],
    nodes: [
      { id: 'client', type: 'frontend', label: 'Send', stage: 0, row: 0 },
      { id: 'store', type: 'database', label: 'Save', stage: 1, row: 0 },
    ],
    flows: [{ id: 'save', from: 'client', to: 'store', label: 'Record', labelAt: [100, 157] }],
  };
  const { result, input, output, receipt } = await inspect(t, diagram, { withLayout: true });
  assert.equal(result.status, 1);
  assert.equal(receipt.layout, undefined);
  const measured = await runCliInProcess(['validate', 'dataflow', input, '--layout-json']);
  assert.equal(measured.status, 1);
  assert.equal(measured.stderr, '');
  const layout = JSON.parse(measured.stdout);
  assert.equal(layout.ok, false);
  assert.equal(layout.contract, 'archify-dataflow-layout-v1');
  assert.deepEqual(layout.diagnostics, receipt.diagnostics);
  assert.equal(layout.edges[0].id, 'save');
  assert.ok(layout.edges[0].points.length >= 2);
  const client = layout.nodes.find(node => node.id === 'client');
  const label = layout.labels.find(item => item.index === 0);
  assert.deepEqual([label.lx, label.ly], diagram.flows[0].labelAt);
  assert.ok(label.x < client.x + client.width && client.x < label.x + label.width);
  assert.ok(label.y < client.y + client.height && client.y < label.y + label.height);
  assert.equal(fs.existsSync(output), false);

  diagram.flows[0].to = 'missing';
  const broken = await inspect(t, diagram);
  const incomplete = await runCliInProcess(['validate', 'dataflow', broken.input, '--layout-json', '--json']);
  assert.equal(incomplete.status, 1);
  assert.deepEqual(JSON.parse(incomplete.stdout), broken.receipt);
});

test('Showcase requires a packed stage heading to fit above its nodes', async t => {
  const label = '客戶交易對帳與後續處理'.repeat(6);
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Reconciliation', output: 'diagram.html' },
    stages: [{ label }, { label: 'Output' }],
    nodes: [
      { id: 'input', type: 'backend', label: 'Batch', stage: 0, row: 0, yOffset: -22 },
      { id: 'output', type: 'backend', label: 'Output', stage: 1, row: 1 },
    ],
    flows: [{ from: 'input', to: 'output', label: 'Save' }],
  };
  const packed = (await inspect(t, diagram, { quality: 'showcase' })).receipt;
  assert.equal(packed.ok, false);
  const issue = packed.diagnostics.find(({ code }) => code === 'dataflow/stage-header-overflow');
  assert.deepEqual(issue?.subject, { diagramType: 'dataflow', stageIndex: 0, path: '/stages/0/label' });
  assert.ok(issue.evidence.requiredSingleLineWidthPx > issue.evidence.availableWidthPx);
  assert.ok(issue.evidence.wrappedLines > 1);
  assert.ok(issue.evidence.lastLineBottomY > issue.evidence.firstNodeY - 4);
  assert.equal((await inspect(t, diagram, { quality: 'standard' })).receipt.ok, true);

  diagram.nodes[0].label = 'Customer reconciliation';
  diagram.nodes[0].width = 70;
  const withNarrowNode = (await inspect(t, diagram, { quality: 'showcase' })).receipt;
  assert.equal(withNarrowNode.ok, false);
  assert.ok(withNarrowNode.diagnostics.some(({ code }) => code === 'dataflow/node-label-overflow'));
  assert.ok(withNarrowNode.diagnostics.some(({ code }) => code === 'dataflow/stage-header-overflow'));
  assert.ok(withNarrowNode.diagnostics.every(({ evidence }) => evidence.verifiedRepair === undefined));

  diagram.meta.viewBox = [410, 400];
  const withNarrowCanvas = (await inspect(t, diagram, { quality: 'showcase' })).receipt;
  assert.equal(withNarrowCanvas.ok, false);
  for (const code of ['dataflow/node-label-overflow', 'dataflow/stage-canvas-width', 'dataflow/stage-header-overflow']) {
    assert.ok(withNarrowCanvas.diagnostics.some(issue => issue.code === code), JSON.stringify(withNarrowCanvas.diagnostics));
  }
  assert.ok(withNarrowCanvas.diagnostics.every(({ evidence }) => evidence.verifiedRepair === undefined));
  delete diagram.meta.viewBox;

  diagram.nodes[0] = { id: 'input', type: 'backend', label: 'Batch', stage: 0, row: 1 };
  const roomy = await inspect(t, diagram, { quality: 'showcase' });
  assert.equal(roomy.receipt.ok, true, JSON.stringify(roomy.receipt.diagnostics));
  const rendered = await runCliInProcess(['render', 'dataflow', roomy.input, roomy.output, ...roomy.qualityArgs], { env: roomy.env });
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = fs.readFileSync(roomy.output, 'utf8');
  const heading = html.match(/<text x="100" y="68"[^>]*>([\s\S]*?)<\/text>/)?.[1];
  assert.match(heading, /<tspan[^>]*dy="11">/);
  assert.equal(heading.replace(/<[^>]+>/g, ''), `01 / ${label}`);
});

test('automatic Showcase fits primary labels within their stages on the first draft', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Reconciliation', output: 'diagram.html' },
    stages: ['Input', 'Process', 'Output'].map(label => ({ label })),
    nodes: [
      { id: 'input', type: 'backend', label: 'Batch', stage: 0, row: 1 },
      { id: 'process', type: 'backend', label: 'Customer reconciliation', stage: 1, row: 1 },
      { id: 'output', type: 'database', label: '客戶交易對帳與後續處理', stage: 2, row: 1 },
    ],
    flows: [{ from: 'input', to: 'process', label: 'Load' }, { from: 'process', to: 'output', label: 'Save' }],
  };
  const { receipt } = await inspect(t, diagram, { quality: 'showcase', withLayout: true });
  assert.equal(receipt.ok, true, JSON.stringify(receipt.diagnostics));
  assert.deepEqual(receipt.layout.nodes.map(({ label }) => label), [
    'Batch', 'Customer reconciliation', '客戶交易對帳與後續處理',
  ]);
  const [batch, latin, han] = receipt.layout.nodes;
  assert.equal(batch.width, 112);
  assert.ok(latin.width > 112 && latin.width <= 168);
  assert.ok(han.width > 112 && han.width <= 168);

  diagram.flows[0].fromSide = 'right';
  const pinned = (await inspect(t, diagram, { quality: 'showcase' })).receipt;
  assert.ok(pinned.diagnostics.some(({ code, evidence }) =>
    code === 'dataflow/node-label-overflow' && evidence.widthPx === 112), JSON.stringify(pinned.diagnostics));
});

test('automatic dataflow width contains a nearby authored label without moving its pin', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Pinned payload', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'Source' }, { label: 'Sink' }],
    nodes: [
      { id: 'source', type: 'backend', label: 'Source', stage: 0, row: 0 },
      { id: 'sink', type: 'backend', label: 'Sink', stage: 1, row: 0 },
      { id: 'archive', type: 'backend', label: 'Archive', stage: 1, row: 1 },
    ],
    flows: [{ id: 'flow', from: 'sink', to: 'archive', label: 'versioned transaction payload contract', labelAt: [435, 225] }],
  };
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt));
  const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const width = Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]);
  assert.ok(width >= 535 && width < 940, `pin should fit without the old width floor, got ${width}`);
  assert.match(html, /<text x="435" y="225"/);
  assert.match(html, /versioned transaction payload contract/);
  assert.match(html, /data-composition-points="315,186;315,242"/);
});

function longVerticalLabelDiagram(controls = {}) {
  return {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Complete payload contract', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'Source' }, { label: 'Sink' }],
    nodes: [
      { id: 'source', type: 'backend', label: 'Source', stage: 0, row: 0 },
      { id: 'sink', type: 'backend', label: 'Sink', stage: 1, row: 0 },
      { id: 'archive', type: 'backend', label: 'Archive', stage: 1, row: 1 },
    ],
    flows: [{ id: 'flow', from: 'sink', to: 'archive',
      label: 'versioned transaction payload contract with account identifiers, settlement metadata and durable audit references',
      ...controls }],
  };
}

async function renderedFootprint(t, diagram) {
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt));
  const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  const html = fs.readFileSync(output, 'utf8');
  return {
    html,
    metrics: receipt.composition.metrics,
    width: Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]),
    plates: [...html.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="16" rx="[^"]+" class="c-mask(?: c-pill[^"]*)?"/g)].map(match => match.slice(1).map(Number)),
    nodes: [...html.matchAll(/<rect x="[\d.]+" y="(?:128|242)" width="112" height="58"[^>]*>/g)].map(match => match[0]),
  };
}

for (const [profile, name, controls] of [
  ['showcase', 'unpinned', {}],
  ['showcase', 'authored relative label controls', { labelDx: 20, labelDy: 40, labelSegment: 0 }],
  ['standard', 'authored relative label controls', { labelDx: 20, labelDy: 40, labelSegment: 0 }],
]) {
  test(`automatic width includes the final ${profile} ${name} label footprint`, async t => {
    const diagram = longVerticalLabelDiagram(controls);
    diagram.meta.quality_profile = profile;
    const actual = await renderedFootprint(t, diagram);
    // Authored canvases retain their established placement policy. Give the
    // unpinned comparison a valid relative position to isolate node/route size.
    const wideDiagram = structuredClone(diagram);
    wideDiagram.meta.viewBox = [940, 398];
    if (name === 'unpinned') wideDiagram.flows[0].labelDy = 40;
    const wide = await renderedFootprint(t, wideDiagram);
    assert.equal(actual.plates.length, 1);
    const [[left, , labelWidth]] = actual.plates;
    assert.ok(labelWidth > 480 && left > 0, 'complete label exceeds the compact canvas but has a valid left edge');
    assert.ok(actual.width >= Math.ceil(left + labelWidth + 24), 'canvas fits the final plate with the established 24px padding');
    assert.ok(actual.width < 940, 'automatic canvas retains compact packing');
    assert.ok(actual.html.includes(diagram.flows[0].label), 'full meaningful label remains present');
    if (name !== 'unpinned') assert.deepEqual(actual.plates, wide.plates, 'growing canvas preserves authored relative label coordinates');
    assert.deepEqual(actual.nodes, wide.nodes, 'growing canvas preserves node geometry');
    assert.match(actual.html, /data-composition-points="315,186;315,242"/);
    assert.equal(wide.width, 940, 'authored canvas remains authoritative');
  });
}

test('an authored narrow canvas still reports long-label overflow without resizing it', async t => {
  const diagram = longVerticalLabelDiagram();
  diagram.meta.viewBox = [480, 398];
  const { result, receipt } = await inspect(t, diagram);
  assert.notEqual(result.status, 0);
  const overflow = receipt.diagnostics.find(diagnostic => diagnostic.code === 'composition/label-canvas-containment');
  assert.ok(overflow);
  assert.deepEqual(overflow.evidence.viewBox, [480, 398]);
  assert.ok(overflow.evidence.overflowPx.right > 0);
});

function assertPipelineFootprint(svg) {
  const width = Number(svg.match(/viewBox="0 0 (\d+) 512"/)?.[1]);
  // Reserve space for the long captions without spending a whole
  // additional column or pushing the pipeline onto a new row.
  assert.ok(width > 1068 && width < 1068 + 215, `pipeline width ${width}`);
  assert.match(svg, /data-reader-fit="intrinsic-height"/);
}

test('five-stage unpinned pipeline passes first draft with complete text and projected typography', async t => {
  const diagram = pipeline();
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(receipt.composition.metrics.desktopReadabilityIssues, 0);
  assert.ok(receipt.composition.metrics.minProjectedNodeTextPx >= 6);
  const render = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(render.status, 0, render.stderr);
  const html = fs.readFileSync(output, 'utf8');
  assertPipelineFootprint(html);
  assert.ok(html.includes(diagram.nodes[5].sublabel));
  for (const flow of diagram.flows) {
    assert.ok(html.includes(flow.label), flow.label);
    const points = html.match(new RegExp(`<path[^>]*data-edge-id="${flow.id}"[^>]*data-composition-points="([^"]+)"`))[1]
      .split(';').map(point => point.split(',').map(Number));
    const mask = html.match(new RegExp(`<g data-detail="context"[^>]*data-edge-id="${flow.id}"[^>]*>\\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"`));
    const [x, y, width, height] = mask.slice(1).map(Number);
    if (points[0][1] === points.at(-1)[1]) {
      assert.ok(x - points[0][0] >= 16, `${flow.id} leaves space after the departure dot`);
      assert.ok(points.at(-1)[0] - (x + width) >= 21, `${flow.id} leaves space before the arrowhead`);
    }
    assert.ok(points.slice(1).some((end, index) =>
      segmentRectClearanceWithin({ start: points[index], end }, { x, y, width, height }, 36) <= 36), flow.id);
  }
  assert.equal(receipt.composition.metrics.maxBends, 0, 'aligned routes must remain straight');
});

test('a fixed-row Showcase pipeline keeps its readable grid when wider captions fall below 6px', async t => {
  const diagram = pipeline();
  const captions = [
    'Raw event archive with validation and ingestion timestamps',
    'Normalized transaction records with settlement metadata',
    'Reconciled account balances and ledger audit references',
    'Signed reconciliation report with processing status and references',
  ];
  diagram.nodes = ['Archive', 'Normalize', 'Reconcile', 'Sign', 'Report']
    .map((id, stage) => ({ id, label: id, stage, row: 0, type: 'backend' }));
  diagram.flows = captions.map((label, i) => ({ from: diagram.nodes[i].id, to: diagram.nodes[i + 1].id, label }));
  const { result, receipt } = await inspect(t, diagram, { withLayout: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(receipt.composition.metrics.minProjectedNodeTextPx >= 6);
  assert.deepEqual(receipt.layout.edges.map(edge => edge.label), captions);
  assert.deepEqual(receipt.layout.viewBox, [1068, 360], 'retain the original five-stage canvas');
});

test('a wide pipeline preserves path tokens and the projected caption size when wrapping', () => {
  const dataflow = pipeline();
  const label = '仅回环桥接 /api/* 与 /ws/*';
  dataflow.flows[0].label = label;
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const width = Number(svg.match(/viewBox="0 0 (\d+) /)[1]);
  const text = svg.match(/<g data-detail="context"[^>]*data-edge-id="f0"[^>]*>[\s\S]*?<text [^>]*font-size="([^"]+)"[^>]*>(.*?)<\/text>/);
  const lines = [...text[2].matchAll(/<tspan [^>]*>([^<]+)<\/tspan>/g)].map(m => m[1]);
  assert.equal(lines.length, 2);
  assert.equal(lines.join(''), label);
  for (const path of ['/api/*', '/ws/*']) assert.ok(lines.some(line => line.includes(path)), path);
  assert.ok(Number(text[1]) / width >= 8 / 1068, 'keep the original five-stage caption readable at fit width');
});

test('spread vertical ports use perpendicular bridges without tiny interior segments', async t => {
  const diagram = pipeline();
  diagram.stages = [{ label: 'In' }, { label: 'Out' }];
  diagram.nodes = [
    { id: 'a', type: 'backend', label: 'Source', stage: 0, row: 0 },
    { id: 'b', type: 'backend', label: 'Local', stage: 0, row: 1 },
    { id: 'c', type: 'backend', label: 'Remote', stage: 1, row: 1 },
  ];
  diagram.flows = [
    { from: 'a', to: 'b', label: 'local' },
    { from: 'a', to: 'c', label: 'remote', fromSide: 'bottom', toSide: 'top' },
  ];
  const { result, receipt } = await inspect(t, diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(receipt.composition.metrics.microSegmentCount, 0);
  assert.equal(receipt.composition.metrics.shortInteriorSegmentCount, 0);
  assert.ok(receipt.composition.metrics.minInteriorSegmentPx >= 16);
});

for (const pin of [{ labelAt: [530, 176] }, { labelDx: 0 }, { labelDy: 0 }, { labelSegment: 0 }]) {
  test(`authored ${Object.keys(pin)[0]} keeps its vertical-label collision`, async t => {
    const diagram = pipeline();
    Object.assign(diagram.flows[2], pin);
    const { result, receipt } = await inspect(t, diagram);
    assert.equal(result.status, 1);
    assert.ok(receipt.diagnostics.some(({ message }) => /Label "command" overlaps node "task"/.test(message)));
  });
}

test('explicit cross-row straight route and horizontal sides remain correctly rejected', async t => {
  const diagram = pipeline();
  Object.assign(diagram.flows[3], { route: 'straight', fromSide: 'right', toSide: 'left' });
  diagram.nodes[4].row = 1;
  const { result, receipt } = await inspect(t, diagram);
  assert.equal(result.status, 1);
  assert.ok(receipt.diagnostics.some(({ code }) => code === 'clean-flow/endpoint-side-direction'));
});

test('explicit canvas and node width retain the established typography and diagnostics', async t => {
  const diagram = pipeline();
  diagram.meta.viewBox = [1180, 720];
  diagram.nodes[5].width = 160;
  const { result, receipt } = await inspect(t, diagram);
  assert.equal(result.status, 1);
  assert.ok(receipt.diagnostics.some(({ message }) => /Label "command" overlaps node "task"/.test(message)));
  assert.ok(!receipt.diagnostics.some(({ message }) => /7\.7px legible minimum/.test(message)));
});

test('explicit wide adjacent nodes retain the 34px flow-length floor', async t => {
  const diagram = pipeline();
  diagram.meta.viewBox = [1080, 720];
  diagram.nodes[5].width = 200;
  diagram.nodes[6].width = 180;
  const { result, receipt } = await inspect(t, diagram);
  assert.equal(result.status, 1);
  assert.ok(receipt.diagnostics.some(({ message }) => /too short \(25px; minimum 34px\)/.test(message)));
});

test('standard keeps default node sizing and label failure instead of silently restyling', async t => {
  const diagram = pipeline();
  diagram.meta.quality_profile = 'standard';
  const { result, receipt } = await inspect(t, diagram);
  assert.equal(result.status, 1);
  assert.ok(receipt.diagnostics.some(({ message }) => /node "decoded" provides 104px/.test(message)));
  assert.ok(receipt.diagnostics.some(({ message }) => /Label "command" overlaps node "task"/.test(message)));
});

test('automatic labels recover beside their own route rather than escape to a distant island', async t => {
  const diagram = pipeline();
  diagram.stages = [{ label: 'In' }, { label: 'Out' }];
  diagram.nodes = [
    { id: 'a', type: 'backend', label: 'Source', stage: 0, row: 0,
      sublabel: 'Long supporting description for source', height: 100 },
    { id: 'b', type: 'backend', label: 'Target', stage: 1, row: 0,
      sublabel: 'Long supporting description for target', height: 100 },
  ];
  diagram.flows = [{ from: 'a', to: 'b', label: 'Long asset description' }];
  const { html } = await renderedFootprint(t, diagram);
  assert.ok(html.includes('Long asset description'));
  const plate = html.match(/<g data-detail="context"[^>]*>\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
  assert.ok(plate);
  const [x, y, width, height] = plate.slice(1).map(Number);
  const points = html.match(/data-composition-points="([^"]+)"/)[1].split(';').map(point => point.split(',').map(Number));
  const distance = Math.min(...points.slice(1).map((end, index) =>
    segmentRectClearanceWithin({ start: points[index], end }, { x, y, width, height }, 36)));
  assert.ok(distance >= 4 && distance <= 36, 'complete label stays beside its own connector');
});

test('automatic dataflow moves a blocking corridor to make room for a label beside its own route', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Artifact processing', output: 'diagram.html', quality_profile: 'showcase' },
    stages: ['Input', 'Prepare', 'Build', 'Artifacts', 'Results'].map(label => ({ label })),
    nodes: [
      { id: 'producer', type: 'backend', label: 'Producer', stage: 2, row: 4 },
      { id: 'artifact', type: 'database', label: 'Artifact', stage: 3, row: 4 },
      { id: 'consumer', type: 'backend', label: 'Consumer', stage: 4, row: 2 },
      { id: 'bundle', type: 'backend', label: 'Bundle', stage: 4, row: 3 },
      { id: 'output', type: 'database', label: 'Output', stage: 4, row: 4 },
      { id: 'result', type: 'backend', label: 'Result', stage: 4, row: 0 },
      { id: 'archive', type: 'backend', label: 'Archive', stage: 3, row: 4, yOffset: 230 },
    ],
    flows: [
      { id: 'f0', from: 'producer', to: 'artifact', label: 'raw data' },
      { id: 'f1', from: 'artifact', to: 'consumer', label: 'render bytes' },
      { id: 'f2', from: 'bundle', to: 'output', label: 'copy or export' },
      { id: 'f3', from: 'output', to: 'result', label: 'artifact stats' },
      { id: 'f4', from: 'result', to: 'archive', label: 'metadata' },
    ],
  };
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt));
  const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  const html = fs.readFileSync(output, 'utf8');
  for (const node of diagram.nodes) assert.ok(html.includes(`id="node-${node.id}"`));
  for (const flow of diagram.flows) {
    assert.ok(html.includes(`data-edge-id="${flow.id}"`));
    assert.ok(html.includes(flow.label));
  }
  // The same repair must not move a user's explicitly placed label.
  diagram.flows[2].labelAt = [951, 518];
  const pinned = await inspect(t, diagram);
  assert.equal(pinned.result.status, 1);
  assert.ok(pinned.receipt.diagnostics.some(({ message }) => /Label "copy or export" overlaps node "bundle"/.test(message)));
});

test('natural height includes explicit outer route and two-line label plate', async t => {
  const diagram = pipeline();
  diagram.stages = [{ label: 'In' }, { label: 'Out' }];
  diagram.nodes = [
    { id: 'a', type: 'backend', label: 'Source', stage: 0, row: 0 },
    { id: 'b', type: 'backend', label: 'Target', stage: 1, row: 0 },
  ];
  diagram.flows = [{ from: 'a', to: 'b', label: 'archive', classification: 'restricted',
    fromSide: 'bottom', toSide: 'bottom', via: [[100, 560], [315, 560]], labelAt: [210, 560] }];
  const { result, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const render = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(render.status, 0, render.stderr);
  const html = fs.readFileSync(output, 'utf8');
  assert.match(html, /viewBox="0 0 480 674"/);
  assert.match(html, /data-composition-points="100,186;100,560;315,560;315,186"/);
  assert.match(html, /<text x="210" y="560"/);
});

function smallFootprintDiagram(flow) {
  return {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Path footprint', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'In' }, { label: 'Out' }],
    nodes: [
      { id: 'a', type: 'backend', label: 'Source', stage: 0, row: 0 },
      { id: 'b', type: 'backend', label: 'Target', stage: 1, row: 0 },
    ],
    flows: [{ from: 'a', to: 'b', label: 'data', ...flow }],
  };
}

test('a widened automatic stage uses the available header width before wrapping', () => {
  const dataflow = smallFootprintDiagram({ id: 'read' });
  for (const node of dataflow.nodes) delete node.row;
  dataflow.nodes[0].label = 'Complete transaction activity records';
  dataflow.stages[0].label = 'Transaction intake and preprocessing';
  const { svg } = compileStageCandidate({ dataflow, qualityProfile: 'showcase' }, { gutter: 32, rowGap: 8 });
  const heading = svg.match(/<text [^>]*class="t-heading"[^>]*font-size="([\d.]+)"[^>]*>(.*?)<\/text>/);
  assert.equal(heading[2], `01 / ${dataflow.stages[0].label}`);
  assert.ok(Number(heading[1]) > 7);
});

test('a cramped heading can use two intact words above the context on an automatic card', () => {
  const dataflow = smallFootprintDiagram({ id: 'read' });
  const node = dataflow.nodes[0];
  Object.assign(node, { label: 'SQLite · app_state', sublabel: 'Workflow settings' });
  function title() {
    const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
    return svg.match(/<text data-node-label=""[^>]*>([\s\S]*?)<\/text>/u)[0];
  }
  const wrapped = title();
  assert.equal(wrapped.replace(/<[^>]+>/g, ''), node.label);
  assert.equal(wrapped.match(/<tspan /g)?.length, 2);
  assert.ok(Number(wrapped.match(/font-size="([\d.]+)"/)[1]) >= 10.5);
  assert.doesNotMatch(wrapped, /textLength=/);
  for (const extra of [{ tag: 'Config' }, { height: 48 }, { change: 'modified' }, { label: 'day_task_worklogs' }]) {
    dataflow.nodes[0] = { ...node, ...extra };
    assert.doesNotMatch(title(), /<tspan/);
  }
});

test('a near-fitting mixed-script title stays on one line without widening the card or compressing text', () => {
  const dataflow = smallFootprintDiagram({ id: 'read' });
  for (const node of dataflow.nodes) delete node.row;
  for (const label of ['On-demand 分配', 'Markdown 解析器']) {
    Object.assign(dataflow.nodes[0], { label, sublabel: '选择可用的资源' });
    const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
    const [card] = layoutReportFromSvg(svg, 'dataflow').nodes;
    assert.deepEqual([card.width, card.height], [112, 58]);
    const title = svg.match(/<text data-node-label=""[^>]*>([\s\S]*?)<\/text>/u);
    assert.equal(title[1], label);
    assert.ok(Number(title[0].match(/font-size="([\d.]+)"/)[1]) >= 9.5);
    assert.doesNotMatch(title[0], /textLength=/);
  }
});

test('showcase fits a full line of context beneath the title without moving data-flow tracks', () => {
  const dataflow = smallFootprintDiagram({ id: 'read' });
  const render = () => compileDataflow({ dataflow, qualityProfile: 'showcase' });
  const track = svg => svg.match(/data-composition-points="([^"]+)"/)[1];
  const before = track(render());
  for (const tag of [undefined, 'Runtime']) {
    Object.assign(dataflow.nodes[0], { label: 'Gateway', sublabel: 'spawn · stdin · stdout', tag });
    const svg = render();
    assert.equal(track(svg), before);
    const context = svg.match(/<text [^>]+>spawn · stdin · stdout<\/text>/u)[0];
    assert.doesNotMatch(context, /textLength=/);
    assert.match(svg, new RegExp(`data-sigil-anchor="" data-detail-anchor="${tag ? 'stack' : ''}">[^>]*data-semantic-sigil=`));
  }
});

for (const [authored, qualityProfile, environment, expected] of [
  ['standard', 'showcase', undefined, 'showcase'],
  ['showcase', 'standard', undefined, 'standard'],
  [undefined, 'showcase', undefined, 'showcase'],
  [undefined, undefined, undefined, undefined],
  ['showcase', undefined, undefined, 'showcase'],
  ['standard', undefined, 'showcase', 'showcase'],
  ['standard', 'showcase', 'standard', 'showcase'],
  ['showcase', 'standard', 'showcase', 'standard'],
]) {
  test(`compileDataflow quality (JSON ${authored}, option ${qualityProfile}, env ${environment})`, () => {
    const dataflow = smallFootprintDiagram();
    if (authored === undefined) delete dataflow.meta.quality_profile;
    else dataflow.meta.quality_profile = authored;
    const env = environment ? { ARCHIFY_QUALITY_PROFILE: environment } : {};
    const compile = () => withRendererContext({ env }, () => compileDataflow({ dataflow, qualityProfile }));
    const original = structuredClone(dataflow);
    const svg = compile();
    const root = svg.match(/<svg\b[^>]*>/)[0];
    assert.equal(root.match(/data-quality-profile="([^"]+)"/)[1], expected ?? 'standard');
    assert.equal(root.match(/data-quality-gates="([^"]*)"/)?.[1], expected === undefined ? 'advisory' : undefined);
    if (qualityProfile === undefined && expected) {
      assert.equal(svg, compileDataflow({ dataflow, qualityProfile: expected }), 'inherited quality must also select the same layout');
    }
    assert.deepEqual(dataflow, original);

    // Pin the first label across the vertical route to the archive.
    dataflow.nodes.push({ id: 'archive', type: 'database', label: 'Archive', stage: 0, row: 2 });
    dataflow.flows.push({ from: 'a', to: 'archive', label: 'Logs', fromSide: 'bottom', toSide: 'top', labelAt: [100, 270] });
    dataflow.flows[0].labelAt = [100, 201];
    const pinned = structuredClone(dataflow);
    if (expected === 'showcase') assert.throws(compile, /\[composition\/label-route-clearance\] showcase dataflow/);
    else assert.doesNotThrow(compile);
    assert.deepEqual(dataflow, pinned);
  });
}

test('compileDataflow enforces stage border runs only for a declared profile', () => {
  const dataflow = smallFootprintDiagram({ via: [[184, 157], [184, 271]] });
  delete dataflow.meta.quality_profile;
  dataflow.nodes[1].row = 1;
  withRendererContext({ env: {} }, () => {
    assert.doesNotThrow(() => compileDataflow({ dataflow }));
    assert.throws(() => compileDataflow({ dataflow, qualityProfile: 'standard' }), /\[composition\/container-border-run\]/);
  });
});

async function footprintSvg(t, diagram, options) {
  const { result, input, output, env, qualityArgs } = await inspect(t, diagram, options);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const render = await runCliInProcess(['render', 'dataflow', input, output, ...qualityArgs], { env });
  assert.equal(render.status, 0, render.stderr);
  return fs.readFileSync(output, 'utf8').match(/<svg\b[^]*?<\/svg>/)[0];
}

for (const [name, metaQuality, options] of [
  ['CLI showcase without JSON profile', undefined, { quality: 'showcase' }],
  ['CLI showcase overrides JSON standard', 'standard', { quality: 'showcase' }],
  ['environment showcase overrides JSON standard', 'standard', { envQuality: 'showcase' }],
  ['CLI showcase overrides environment standard', 'standard', { quality: 'showcase', envQuality: 'standard' }],
]) {
  test(`${name} enables the complete automatic showcase layout`, async t => {
    const diagram = pipeline();
    if (metaQuality === undefined) delete diagram.meta.quality_profile;
    else diagram.meta.quality_profile = metaQuality;
    const svg = await footprintSvg(t, diagram, options);
    assertPipelineFootprint(svg);
    assert.ok(svg.includes(diagram.nodes[5].sublabel));
    assert.equal(svg, await footprintSvg(t, pipeline()), 'CLI/environment selection must match JSON showcase geometry');
  });
}

function fiveStageDiagram(profile = 'standard') {
  const diagram = pipeline();
  diagram.meta.quality_profile = profile;
  diagram.nodes = diagram.stages.map((_, stage) => ({ id: `n${stage}`, type: 'backend', label: 'Node', stage, row: 0 }));
  diagram.flows = diagram.nodes.slice(1).map((node, index) => ({ id: `f${index}`, from: `n${index}`, to: node.id, label: 'd' }));
  return diagram;
}

for (const [name, profile, options] of [
  ['JSON standard fallback', 'standard', undefined],
  ['missing profile standard default', undefined, undefined],
  ['CLI standard overrides JSON showcase', 'showcase', { quality: 'standard' }],
  ['environment standard overrides JSON showcase', 'showcase', { envQuality: 'standard' }],
  ['CLI standard overrides environment showcase', 'showcase', { quality: 'standard', envQuality: 'showcase' }],
]) {
  test(`${name} fits five stages while preserving standard sizing and height`, async t => {
    const diagram = fiveStageDiagram(profile);
    if (profile === undefined) delete diagram.meta.quality_profile;
    const svg = await footprintSvg(t, diagram, options);
    assert.match(svg, /viewBox="0 0 1068 720"/);
    assert.equal((svg.match(/width="112" height="58" rx="6" class="c-mask"/g) || []).length, 5);
    assert.equal((svg.match(/data-composition-frame-kind="stage"/g) || []).length, 5);
  });
}

for (const profile of ['standard', 'showcase']) {
  test(`${profile} automatic width contains mixed authored and default node widths`, async t => {
    const diagram = fiveStageDiagram(profile);
    diagram.nodes[0].width = 152;
    diagram.nodes[4].width = 220;
    const svg = await footprintSvg(t, diagram);
    assert.match(svg, /viewBox="0 0 1094 720"/);
    assert.match(svg, /x="24" y="128" width="152" height="58"/);
    assert.match(svg, /x="850" y="128" width="220" height="58"/);
    assert.equal((svg.match(/width="112" height="58" rx="6" class="c-mask"/g) || []).length, 3);
  });
}

test('an explicit insufficient canvas retains its width and bounds diagnostics', async t => {
  const diagram = fiveStageDiagram('showcase');
  diagram.meta.viewBox = [940, 720];
  const { result, receipt, input, output, env } = await inspect(t, diagram, { quality: 'showcase' });
  assert.equal(result.status, 1);
  assert.ok(receipt.diagnostics.some(({ message }) => /Node "n4" exceeds the horizontal bounds/.test(message)));
  assert.ok(receipt.diagnostics.some(({ message }) => /Stages exceed viewBox width/.test(message)));
  const render = await runCliInProcess(['render', 'dataflow', input, output, '--quality', 'showcase'], { env });
  assert.equal(render.status, 1);
  assert.equal(fs.existsSync(output), false, 'a fixed insufficient canvas must remain rejected');
});

test('straight ignores inactive channelY in both route and natural height', async t => {
  const plain = await footprintSvg(t, smallFootprintDiagram({ route: 'straight' }));
  const inactive = await footprintSvg(t, smallFootprintDiagram({ route: 'straight', channelY: 1500 }));
  assert.match(plain, /viewBox="0 0 480 360"/);
  assert.match(plain, /data-composition-points="156,157;259,157"/);
  assert.equal(inactive, plain);
});

test('explicit via overrides channelY in both route and natural height', async t => {
  const flow = { route: 'bottom-channel', fromSide: 'bottom', toSide: 'bottom',
    via: [[100, 560], [315, 560]], labelAt: [210, 560], classification: 'restricted' };
  const plain = await footprintSvg(t, smallFootprintDiagram(flow));
  const inactive = await footprintSvg(t, smallFootprintDiagram({ ...flow, channelY: 1500 }));
  assert.match(plain, /viewBox="0 0 480 674"/);
  assert.equal(inactive, plain);
});

test('labelAt overrides labelDy in both label and natural height', async t => {
  const flow = { route: 'straight', labelAt: [210, 210] };
  const plain = await footprintSvg(t, smallFootprintDiagram(flow));
  const inactive = await footprintSvg(t, smallFootprintDiagram({ ...flow, labelDy: 1500 }));
  assert.match(plain, /viewBox="0 0 480 360"/);
  assert.match(plain, /<text x="210" y="210"/);
  assert.equal(inactive, plain);
});

test('empty authored via also suppresses the preset channel footprint', async t => {
  const flow = { route: 'bottom-channel', fromSide: 'right', toSide: 'left', via: [] };
  const plain = await footprintSvg(t, smallFootprintDiagram(flow));
  const inactive = await footprintSvg(t, smallFootprintDiagram({ ...flow, channelY: 1500 }));
  assert.match(plain, /viewBox="0 0 480 360"/);
  assert.equal(inactive, plain);
});

for (const [name, flow, expectedPoints, expectedHeight] of [
  ['default bottom channel', { route: 'bottom-channel', fromSide: 'bottom', toSide: 'bottom', labelAt: [210, 230] },
    '100,186;100,212;315,212;315,186', 360],
  ['authored bottom channel', { route: 'bottom-channel', fromSide: 'bottom', toSide: 'bottom', channelY: 700, labelAt: [210, 700], classification: 'restricted' },
    '100,186;100,700;315,700;315,186', 814],
  ['default top channel', { route: 'top-channel', fromSide: 'top', toSide: 'top', labelAt: [210, 100] },
    '100,128;100,104;315,104;315,128', 360],
  ['authored top channel', { route: 'top-channel', fromSide: 'bottom', toSide: 'bottom', channelY: 700, labelAt: [210, 700], classification: 'restricted' },
    '100,186;100,700;315,700;315,186', 814],
  ['authored label offset', { route: 'straight', labelDy: 550, classification: 'restricted' },
    '156,157;259,157', 811],
]) {
  test(`natural height contains actual points and final label plate for ${name}`, async t => {
    const svg = await footprintSvg(t, smallFootprintDiagram(flow));
    assert.ok(svg.includes(`viewBox="0 0 480 ${expectedHeight}"`), svg.slice(0, 200));
    assert.ok(svg.includes(`data-composition-points="${expectedPoints}"`));
    const contentBottom = expectedHeight - 74 - 24;
    for (const point of expectedPoints.split(';')) assert.ok(Number(point.split(',')[1]) <= contentBottom);
    const masks = [...svg.matchAll(/<rect\b[^>]*y="([\d.]+)"[^>]*height="([\d.]+)"[^>]*class="c-mask(?: c-pill[^"]*)?"/g)];
    assert.equal(masks.length, 3, 'two node masks and the rendered label plate must be measured');
    for (const match of masks) assert.ok(Number(match[1]) + Number(match[2]) <= contentBottom);
  });
}

function verticalChannelDiagram() {
  return {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Channel separation', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'Sources' }, { label: 'Sinks' }],
    nodes: ['a', 'b', 'c', 'd'].map((id, row) => ({
      id, type: 'backend', label: id, stage: row < 2 ? 0 : 1, row,
    })),
    flows: [
      { id: 'upper', from: 'a', to: 'c', label: 'upper', route: 'vertical-channel' },
      { id: 'lower', from: 'b', to: 'd', label: 'lower', route: 'vertical-channel' },
    ],
  };
}

function verticalChannelPaths(svg) {
  return Object.fromEntries([...svg.matchAll(/<path\b[^>]*data-edge-id="([^"]+)"[^>]*data-composition-points="([^"]+)"/g)]
    .map(([, id, points]) => [id, points.split(';').map(point => point.split(',').map(Number))]));
}

async function inspectVerticalChannelPaths(t, diagram) {
  const { result, receipt } = await inspect(t, diagram, { withLayout: true });
  assert.equal(result.status, 0, JSON.stringify(receipt));
  const paths = Object.fromEntries(receipt.layout.edges.map(({ id, points }) => [id, points]));
  return { paths, receipt };
}

test('overlapping vertical-channel presets separate in their stage gutter regardless of flow order', async t => {
  const diagram = verticalChannelDiagram();
  const { paths, receipt } = await inspectVerticalChannelPaths(t, diagram);
  const { metrics } = receipt.composition;
  assert.equal(metrics.ambiguousCorridors, 0);
  assert.equal(metrics.properCrossings, 0);
  assert.equal(metrics.maxStretch, 1);
  assert.ok(metrics.minLabelRouteClearance >= 4, JSON.stringify(metrics));
  assert.deepEqual(Object.keys(paths).sort(), ['lower', 'upper']);
  for (const [id, startY, endY] of [['upper', 157, 385], ['lower', 271, 499]]) {
    const rail = paths[id][1][0];
    assert.deepEqual(paths[id], [[156, startY], [rail, startY], [rail, endY], [259, endY]]);
    assert.ok(rail >= 184 + 4 && rail <= 231 - 4, String(rail));
  }
  assert.notEqual(paths.upper[1][0], paths.lower[1][0]);
  diagram.flows.reverse();
  assert.deepEqual((await inspectVerticalChannelPaths(t, diagram)).paths, paths);
});

test('an authored vertical-channel rail keeps its channelX', async t => {
  const diagram = verticalChannelDiagram();
  diagram.flows[0].channelX = 224;
  const paths = (await inspectVerticalChannelPaths(t, diagram)).paths;
  assert.deepEqual(paths.upper, [[156, 157], [224, 157], [224, 385], [259, 385]]);
  assert.deepEqual(paths.lower, [[156, 271], [200, 271], [200, 499], [259, 499]]);
});

test('a vertical channel to an undeclared stage reports the valid stage range', async t => {
  const diagram = verticalChannelDiagram();
  diagram.nodes.find(node => node.id === 'a').stage = 1;
  diagram.nodes.find(node => node.id === 'c').stage = 2;
  diagram.flows = [diagram.flows[0]];
  const { result, receipt } = await inspect(t, diagram);
  assert.notEqual(result.status, 0);
  assert.ok(receipt.diagnostics.some(diagnostic => diagnostic.code === 'layout/constraint'
    && /Node "c" uses invalid stage 2 .*valid stages are 0\.\.1/.test(diagnostic.message)), JSON.stringify(receipt.diagnostics));
  assert.ok(receipt.diagnostics.every(diagnostic => diagnostic.code !== 'internal/unclassified'));
});

test('an unpinned vertical channel moves away from a conflicting authored channelX', async t => {
  const diagram = verticalChannelDiagram();
  diagram.flows[0].channelX = 200;
  const paths = (await inspectVerticalChannelPaths(t, diagram)).paths;
  assert.equal(paths.upper[1][0], 200);
  assert.equal(paths.upper[2][0], 200);
  assert.notEqual(paths.lower[1][0], 200);
  assert.equal(paths.lower[1][0], paths.lower[2][0]);
});

test('an automatic channel can separate from a pinned channel after the canvas grows', () => {
  const dataflow = verticalChannelDiagram();
  dataflow.nodes.find(node => node.id === 'd').yOffset = 147;
  dataflow.flows[0].channelX = 200;
  const paths = verticalChannelPaths(compileDataflow({ dataflow, qualityProfile: 'showcase' }));
  assert.equal(paths.upper[1][0], 200);
  assert.notEqual(paths.lower[1][0], 200);
});

for (const [name, width, pinned, channelX, automatic] of [
  ['offset 6px strokes separate before their centerlines coincide', 6, 'upper', 201, 'lower'],
  ['14px strokes find a clear rail inside the stage gutter', 14, 'lower', 200, 'upper'],
]) {
  test(name, async t => {
    const diagram = verticalChannelDiagram();
    for (const flow of diagram.flows) flow.width = width;
    diagram.flows.find(flow => flow.id === pinned).channelX = channelX;

    const paths = (await inspectVerticalChannelPaths(t, diagram)).paths;
    assert.equal(paths[pinned][1][0], channelX);
    assert.equal(paths[pinned][2][0], channelX);
    const [, [automaticX], [endX]] = paths[automatic];
    assert.equal(automaticX, endX);
    assert.ok(Math.abs(automaticX - channelX) >= width + 2, JSON.stringify(paths));
  });
}

test('vertical channels too wide for the gutter keep the overlap diagnostic', async t => {
  const diagram = verticalChannelDiagram();
  for (const flow of diagram.flows) flow.width = 26;
  const { result, receipt } = await inspect(t, diagram);
  assert.notEqual(result.status, 0);
  assert.ok(receipt.diagnostics.some(diagnostic => diagnostic.code === 'composition/ambiguous-corridor'), JSON.stringify(receipt.diagnostics));
});

test('disjoint vertical-channel intervals keep the same default rail', async t => {
  const diagram = verticalChannelDiagram();
  [diagram.nodes[1].row, diagram.nodes[2].row] = [2, 1];
  const paths = (await inspectVerticalChannelPaths(t, diagram)).paths;
  assert.deepEqual(paths.upper, [[156, 157], [200, 157], [200, 271], [259, 271]]);
  assert.deepEqual(paths.lower, [[156, 385], [200, 385], [200, 499], [259, 499]]);
});

// Freeze the whole public SVG including icon tiles and text columns. Only
// motion settings and the surrounding Viewer template are out of scope.
for (const [name, mutate, expectedSha256] of [
  ['standard-auto', diagram => { diagram.meta.quality_profile = 'standard'; }, '4acfcd0c1deaa99f8c61593e8e1c0cb9ef71ec04da2a8a49f128422d5212ff2d'],
  ['explicit-viewbox', diagram => { diagram.meta.viewBox = [1080, 720]; }, '7cbe9e1715a1f6ece197008c6aa1d15aa89ab6c21cc026585a58245d71dd39a6'],
  ['explicit-one-width', diagram => { diagram.nodes[0].width = 152; }, '0df6bed1a1db4c3bb70472b17b4c2595c5fc5614abc0a9892dca2b002556e645'],
  ['explicit-both', diagram => { diagram.meta.viewBox = [1080, 720]; diagram.nodes[0].width = 152; }, 'b847c983caff04cccde2d289ada0c418f541b7ed06c6300be813421164eac823'],
]) {
  test(`dev geometry compatibility outside default motion for ${name}`, async t => {
    const diagram = smallFootprintDiagram({ id: 'f' });
    diagram.nodes[0].sublabel = 'context text for processing';
    mutate(diagram);
    const { result, input, output, env } = await inspect(t, diagram);
    assert.equal(result.status, name === 'explicit-viewbox' ? 1 : 0, result.stdout + result.stderr);
    const render = await runCliInProcess(['render', 'dataflow', input, output], { env });
    assert.equal(render.status, 0, render.stderr);
    const svg = fs.readFileSync(output, 'utf8').match(/<svg\b[^]*?<\/svg>/)[0]
      .replace(/ data-animation="trace"/g, '')
      .replace(/ data-motion-choreography="stream"/g, '')
      .replace(/ data-animate="(?:node|edge)" style="--step:[^"]*"/g, '');
    assert.equal(crypto.createHash('sha256').update(svg).digest('hex'), expectedSha256);
  });
}

test('automatic dataflow routes honor perpendicular pinned sides', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Pinned sides', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'A' }, { label: 'B' }],
    nodes: [
      { id: 'source', type: 'backend', label: 'Source', stage: 0, row: 1 },
      { id: 'target', type: 'backend', label: 'Target', stage: 1, row: 0 },
    ],
    flows: [{ id: 'push', from: 'source', to: 'target', label: 'push', fromSide: 'right', toSide: 'bottom' }],
  };
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt.diagnostics));
  const render = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(render.status, 0, render.stderr);
  const points = fs.readFileSync(output, 'utf8').match(/data-composition-points="([^"]+)"/)[1]
    .split(';').map(point => point.split(',').map(Number));
  assert.equal(points.length, 3, JSON.stringify(points));
  assert.ok(points[1][1] > points[2][1], 'final segment rises into the bottom side');
});

test('automatic dataflow routes across stages turn in a clear gap, not inside a middle node', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Across stages', output: 'diagram.html', quality_profile: 'showcase' },
    stages: [{ label: 'A' }, { label: 'B' }, { label: 'C' }, { label: 'D' }],
    nodes: [
      { id: 'source', type: 'backend', label: 'Source', stage: 0, row: 0 },
      { id: 'middle', type: 'backend', label: 'Middle', stage: 1, row: 0 },
      { id: 'other', type: 'backend', label: 'Other', stage: 2, row: 0 },
      { id: 'target', type: 'backend', label: 'Target', stage: 3, row: 1 },
    ],
    flows: [{ id: 'push', from: 'source', to: 'target', label: 'push' }],
  };
  const { result, receipt } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt.diagnostics));
});

function labelCorridorDiagram() {
  return {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Window and summary data', output: 'diagram.html', quality_profile: 'showcase' },
    stages: ['Input', 'Prepare', 'Fields', 'Store'].map(label => ({ label })),
    nodes: [
      {type: 'external', stage: 0, row: 0, id: 'input', label: 'Input'},
      {type: 'external', stage: 0, row: 4, id: 'metadata', label: 'Metadata'},
      {type: 'backend', stage: 1, row: 0, id: 'normalize', label: 'Normalize'},
      {type: 'backend', stage: 1, row: 1, id: 'window', label: 'Window'},
      {type: 'backend', stage: 1, row: 2, id: 'popular', label: 'Popular'},
      {type: 'backend', stage: 1, row: 3, id: 'series', label: 'Series'},
      {type: 'backend', stage: 1, row: 4, id: 'coverage', label: 'Coverage'},
      {type: 'backend', stage: 2, row: 0, id: 'derive', label: 'Derive'},
      {type: 'backend', stage: 2, row: 1, id: 'fields', label: 'Fields', sublabel: 'start / end / source fields'},
      {type: 'backend', stage: 2, row: 2, id: 'entries', label: 'Entries'},
      {type: 'backend', stage: 2, row: 3, id: 'daily', label: 'Daily'},
      {type: 'database', stage: 3, row: 0, id: 'snapshot', label: 'Snapshot'},
      {type: 'database', stage: 3, row: 3, id: 'history', label: 'History'},
    ],
    flows: [
      {id: 'f4', from: 'input', to: 'window', label: 'Timing'},
      {id: 'f6', from: 'normalize', to: 'snapshot', label: 'Total data'},
      {id: 'f8', from: 'window', to: 'fields', label: 'Range data'},
      {id: 'f2', from: 'popular', to: 'entries', label: 'Raw data'},
      {id: 'f7', from: 'window', to: 'series', label: 'Filtered'},
      {id: 'f0', from: 'metadata', to: 'history', label: 'Value count'},
      {id: 'f3', from: 'series', to: 'history', label: 'Value total'},
      {id: 'f5', from: 'normalize', to: 'coverage', label: 'Completion'},
      {id: 'f1', from: 'popular', to: 'coverage', label: 'Completion'},
    ],
  };
}

test('automatic dataflow makes room for a complete label without adding bends or losing content', async t => {
  const diagram = labelCorridorDiagram();
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt.diagnostics));
  const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = fs.readFileSync(output, 'utf8');
  assert.equal((html.match(/data-node-label=""/g) || []).length, diagram.nodes.length);
  const routes = diagram.flows.map(flow => ({ flow, points: html.match(new RegExp(
    `<path[^>]*data-edge-id="${flow.id}"[^>]*data-composition-points="([^"]+)"`))[1]
    .split(';').map(point => point.split(',').map(Number)) }));
  for (const flow of diagram.flows) {
    assert.ok(html.includes(flow.label), flow.label);
    const mask = html.match(new RegExp(`<g data-detail="context"[^>]*data-edge-id="${flow.id}"[^>]*>\\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"`));
    const [x, y, width, height] = mask.slice(1).map(Number);
    for (const { flow: other, points } of routes.filter(route => route.flow !== flow)) {
      assert.ok(points.slice(1).every((end, index) => segmentRectClearanceWithin(
        { start: points[index], end }, { x, y, width, height }, 4) + 0.0001 >= 4), `${flow.id} vs ${other.id}`);
    }
  }
  const { points } = routes.find(route => route.flow.id === 'f5');
  const routeLength = points.slice(1).reduce((total, end, index) => total
    + Math.abs(end[0] - points[index][0]) + Math.abs(end[1] - points[index][1]), 0);
  const direct = Math.abs(points.at(-1)[0] - points[0][0]) + Math.abs(points.at(-1)[1] - points[0][1]);
  assert.ok(points.length - 2 <= 4, 'making room must not add bends');
  assert.ok(routeLength <= direct * 1.35, 'a label repair must not become a perimeter excursion');
});

test('an occupied midpoint keeps a nearby simple corridor instead of a perimeter detour', async t => {
  const diagram = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Shared corridor', output: 'diagram.html', quality_profile: 'showcase' },
    stages: Array.from({ length: 5 }, (_, index) => ({ label: `Stage ${index + 1}` })),
    nodes: [
      ['source', 1, 0], ['window', 1, 1], ['other', 1, 2],
      ['upper', 2, 0], ['sink', 2, 2], ['metrics', 3, 0], ['result', 4, 1],
    ].map(([id, stage, row]) => ({ id, label: id, type: 'backend', stage, row })),
    flows: [
      ['window', 'upper'], ['source', 'sink'], ['window', 'result'],
      ['metrics', 'result'], ['other', 'result'],
    ].map(([from, to], index) => ({ id: `f${index}`, label: `f${index}`, from, to })),
  };
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt));
  const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const points = html.match(/data-edge-id="f1"[^>]*data-composition-points="([^"]+)"/)[1]
    .split(';').map(point => point.split(',').map(Number));
  const distance = points.slice(1).reduce((total, end, index) => total
    + Math.abs(end[0] - points[index][0]) + Math.abs(end[1] - points[index][1]), 0);
  const direct = Math.abs(points.at(-1)[0] - points[0][0]) + Math.abs(points.at(-1)[1] - points[0][1]);
  assert.ok(points.length <= 4, 'a clear adjacent corridor needs at most two bends');
  assert.ok(distance <= direct + 0.0001, 'the route must not double back around an empty region');
  for (const flow of diagram.flows) assert.ok(html.includes(`data-edge-id="${flow.id}"`), flow.id);
});

for (const pin of [{ labelDx: 0 }, { labelDy: 0 }, { labelSegment: 0 }, { labelAt: [368, 217] }]) {
  test(`label-aware routing preserves authored ${Object.keys(pin)[0]} on its obstructing route`, async t => {
    const diagram = labelCorridorDiagram();
    const pinned = Object.assign(diagram.flows.find(flow => flow.id === 'f5'), pin);
    const { result, receipt, input, output, env } = await inspect(t, diagram);
    assert.equal(result.status, 0, JSON.stringify(receipt.diagnostics));
    const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
    assert.equal(rendered.status, 0, rendered.stderr);
    const html = fs.readFileSync(output, 'utf8');
    const points = html.match(/data-edge-id="f5"[^>]*data-composition-points="([^"]+)"/)[1]
      .split(';').map(point => point.split(',').map(Number));
    const text = html.match(/<g data-detail="context"[^>]*data-edge-id="f5"[^>]*>[\s\S]*?<text x="([^"]+)" y="([^"]+)"/);
    assert.deepEqual(text.slice(1).map(Number), labelPoint(pinned, points),
      'moving the other automatic label must not displace the authored label control');
    const rangeText = html.match(/<g data-detail="context"[^>]*data-edge-id="f8"[^>]*>[\s\S]*?<text[^>]*>([\s\S]*?)<\/text>/)[1];
    assert.equal(rangeText.replace(/<[^>]*>/g, ''), 'Range data', 'wrapping must retain visible text, not just edge metadata');
    for (const flow of diagram.flows) assert.ok(html.includes(flow.label));
  });
}

function crowdedInputDiagram() {
  return {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Independent inputs', output: 'diagram.html', quality_profile: 'showcase' },
    stages: ['Inputs', 'Combine', 'Output'].map(label => ({ label })),
    nodes: [
      ...Array.from({ length: 5 }, (_, row) => ({ id: `input${row}`, type: 'external', label: `Input ${row}`, stage: 0, row })),
      { id: 'combine', type: 'backend', label: 'Combine', sublabel: 'All inputs', tag: 'Complete', stage: 1, row: 2 },
      { id: 'output', type: 'database', label: 'Output', stage: 2, row: 2 },
    ],
    flows: [
      ...Array.from({ length: 5 }, (_, index) => ({ id: `f${index}`, from: `input${index}`, to: 'combine', label: `Data ${index}`, ...(index === 2 ? { variant: 'emphasis' } : {}) })),
      { id: 'result', from: 'combine', to: 'output', label: 'Result' },
    ],
  };
}

async function renderedInputGeometry(t, diagram) {
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 0, JSON.stringify(receipt.diagnostics));
  const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(rendered.status, 0, rendered.stdout + rendered.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const group = html.match(/<g [^>]*id="node-combine"[\s\S]*?<\/g>/)[0];
  const [, x, y, width, height] = group.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/).map(Number);
  const paths = new Map([...html.matchAll(/<path[^>]*data-edge-id="([^"]+)"[^>]*data-composition-points="([^"]+)"[^>]*stroke-width="([^"]+)"/g)]
    .map(([, id, points, stroke]) => [id, { points: points.split(';').map(point => point.split(',').map(Number)), stroke: Number(stroke) }]));
  return { html, group, x, y, width, height, paths };
}

function crowdedOutputDiagram() {
  const diagram = crowdedInputDiagram();
  diagram.stages.unshift({ label: 'Source' }, { label: 'Collect' });
  for (const node of diagram.nodes) node.stage = node.stage === 0 ? 3 : 4;
  diagram.nodes.at(-1).row = 3;
  diagram.nodes.push({ id: 'report', type: 'backend', label: 'Report', stage: 4, row: 1 });
  diagram.flows.push({ id: 'markdown', from: 'combine', to: 'report', label: 'report-markdown' });
  return diagram;
}

test('Dataflow omits absolute and relative obstacle hints that hit the adjacent output', async t => {
  const diagram = crowdedOutputDiagram();
  diagram.flows[5].label = 'reportTransactionDetails';
  diagram.flows.push({ id: 'summary', from: 'combine', to: 'output', label: 'downloadFinancialSummary' });
  const { receipt } = await inspect(t, diagram);
  const issue = receipt.diagnostics.find(({ message }) => message.includes('Label "reportTransactionDetails" overlaps node "combine"'));
  assert.ok(issue);
  for (const edit of [{ labelAt: [951, 330] }, { labelDy: -91 }]) {
    const applied = structuredClone(diagram);
    Object.assign(applied.flows[5], edit);
    const { receipt: failed } = await inspect(t, applied);
    assert.ok(failed.diagnostics.some(({ code, evidence }) => code === 'composition/label-route-clearance'
      && evidence.otherRelationship.id === 'markdown' && evidence.clearancePx === 0));
  }
  assert.doesNotMatch(issue.message, /labelAt\s*\[|labelD[xy]\s+-?\d/);
  assert.deepEqual(issue.supportedFixes, []);
});

test('Dataflow rejects a label pin that compresses five incoming arrows even when layout validation succeeds', async t => {
  const diagram = crowdedOutputDiagram();
  diagram.nodes.find(node => node.id === 'output').yOffset = -3;
  diagram.flows[5].label = 'ConsolidatedTransactionSummaryForRegionalReportingExports';
  const { receipt } = await inspect(t, diagram);
  const issue = receipt.diagnostics.find(({ message }) => message.includes('overlaps node "combine"'));
  assert.ok(issue);
  diagram.flows[5].labelAt = [960, 446];
  const { paths, height } = await renderedInputGeometry(t, diagram);
  assert.equal(height, 58);
  const routedRelations = diagram.flows.map(relation => ({ relation, points: paths.get(relation.id).points }));
  assert.equal(collectArrowheadCollisions({ routedRelations }).length, 4);
  assert.doesNotMatch([issue.message, ...issue.supportedFixes].join(' '), /\[960,\s*446\]/);
});

test('crowded automatic dataflow inputs separate arrowheads while retaining a straight output and complete text', async t => {
  const diagram = crowdedInputDiagram();
  const actual = await renderedInputGeometry(t, diagram);
  const tips = diagram.flows.slice(0, 5).map(flow => actual.paths.get(flow.id)).sort((a, b) => a.points.at(-1)[1] - b.points.at(-1)[1]);
  for (let i = 1; i < tips.length; i++) {
    // SVG markers use strokeWidth units and a seven-unit height. Protect
    // visible separation, not a particular automatic port coordinate.
    const required = 7 * (tips[i - 1].stroke + tips[i].stroke) / 2 + 1;
    assert.ok(tips[i].points.at(-1)[1] - tips[i - 1].points.at(-1)[1] >= required, 'incoming arrowheads must remain distinguishable');
  }
  assert.equal(actual.y + actual.height / 2, 356 + 58 / 2, 'keep the authored row centre');
  assert.equal(actual.paths.get('result').points.length, 2, 'a clear same-row output stays straight');
  for (const node of diagram.nodes) assert.ok(actual.html.includes(node.label));
  for (const flow of diagram.flows) assert.ok(actual.html.includes(flow.label));
  const rows = ['Combine', 'All inputs', 'Complete'].map(label =>
    actual.html.match(new RegExp(`<text [^>]*x="([\\d.]+)" y="([\\d.]+)"[^>]*>${label}</text>`)).slice(1).map(Number));
  const center = actual.y + actual.height / 2;
  assert.ok(rows.every(([x]) => x === rows[0][0] && x > actual.x && x < actual.x + actual.width));
  assert.deepEqual(rows.map(([, y]) => y - center), [-12, 4.5, 18], 'growth keeps the complete text block centred');
  assert.equal(actual.paths.size, diagram.flows.length);
});

for (const [label, modify] of [
  ['standard layout', diagram => { diagram.meta.quality_profile = 'standard'; }],
  ['explicit height', diagram => { diagram.nodes[5].height = 58; }],
  ['explicit zero yOffset', diagram => { diagram.nodes[5].yOffset = 0; }],
  ['authored endpoint side', diagram => { diagram.flows[0].toSide = 'left'; }],
]) {
  test(`crowded dataflow inputs preserve ${label}`, async t => {
    const diagram = crowdedInputDiagram();
    modify(diagram);
    const actual = await renderedInputGeometry(t, diagram);
    assert.equal(actual.height, 58);
    assert.equal(actual.y, 356);
  });
}

test('crowded dataflow inputs keep clearance from a taller authored neighbour', async t => {
  const diagram = crowdedInputDiagram();
  diagram.nodes.push({ id: 'neighbour', type: 'backend', label: 'Neighbour', stage: 1, row: 1, height: 100 });
  const actual = await renderedInputGeometry(t, diagram);
  assert.ok(actual.y >= 242 + 100 + 10, 'growth must leave the documented node gap');
  assert.equal(actual.y + actual.height / 2, 356 + 58 / 2);
  assert.equal(actual.paths.size, diagram.flows.length);
});

test('a crowded vertical flow renders its complete first-draft label without a repair pin', async t => {
  const diagram = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-first-draft/vertical-label-corridor.dataflow.json', import.meta.url), 'utf8'));
  const { html, metrics } = await renderedFootprint(t, diagram);
  assert.ok(metrics.resolvedCrossovers <= 1, JSON.stringify(metrics));
  assert.ok(metrics.routesOverSuggestedBends <= 2, JSON.stringify(metrics));
  for (const flow of diagram.flows) assert.ok(html.includes(flow.label), flow.label);
  const points = html.match(/<path[^>]*data-edge-id="flow3"[^>]*data-composition-points="([^"]+)"/)[1]
    .split(';').map(point => point.split(',').map(Number));
  assert.equal(points.length, 2, 'the existing straight connector must not be rerouted to make room');
  assert.equal(points[0][0], points[1][0]);
  const mask = html.match(/<g data-detail="context"[^>]*data-edge-id="flow3"[^>]*>\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
  const [x, y, width, height] = mask.slice(1).map(Number);
  assert.ok(y >= Math.min(points[0][1], points[1][1]) + 4);
  assert.ok(y + height <= Math.max(points[0][1], points[1][1]) - 8);
  assert.ok(segmentRectClearanceWithin({ start: points[0], end: points[1] }, { x, y, width, height }, 4) <= 4,
    'label remains attached to its own connector');
});

test('a crowded vertical flow keeps its label when a side bypass cannot fit it', () => {
  const dataflow = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-first-draft/vertical-label-corridor.dataflow.json', import.meta.url), 'utf8'));
  const flow = dataflow.flows.find(flow => flow.id === 'flow5');
  flow.label = 'Record reconciliation details';
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase' });
  assert.ok(svg.includes(flow.label));
  assert.match(svg, /data-edge-id="flow5"/);
});

test('a vertical label keeps clear of another flow leaving the same node', async t => {
  const diagram = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-first-draft/vertical-label-neighbour.dataflow.json', import.meta.url), 'utf8'));
  const { html } = await renderedFootprint(t, diagram);
  for (const flow of diagram.flows) assert.ok(html.includes(flow.label), flow.label);
  const mask = html.match(/<g data-detail="context"[^>]*data-edge-id="f2"[^>]*>\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
  const [x, y, width, height] = mask.slice(1).map(Number);
  const points = html.match(/<path[^>]*data-edge-id="f4"[^>]*data-composition-points="([^"]+)"/)[1]
    .split(';').map(point => point.split(',').map(Number));
  assert.ok(points.slice(1).every((end, index) => segmentRectClearanceWithin(
    { start: points[index], end }, { x, y, width, height }, 4) + 0.0001 >= 4),
  'the complete label must not mask the neighbouring relationship');
  assert.equal(points.length, 4, 'the side bypass reaches the later row in two bends');
  const [, railStart, railEnd] = points;
  assert.equal(railStart[0], railEnd[0], 'the bypass uses a vertical rail');

  diagram.flows.find(flow => flow.id === 'f4').width = 16;
  const thick = await renderedFootprint(t, diagram);
  const target = verticalChannelPaths(thick.html).f4;
  if (target.length === 4 && target[1][0] === target[2][0]) {
    assert.ok(Math.abs(target[2][0] - target[3][0]) > 16,
      'a 16px stroke and its arrowhead cannot use the narrow side bypass');
  }
});

test('a width-two emphasized flow uses at most two bends with its rendered marker', async t => {
  const diagram = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-first-draft/vertical-label-neighbour.dataflow.json', import.meta.url), 'utf8'));
  Object.assign(diagram.flows.find(flow => flow.id === 'f4'), { width: 2, emphasis: true });
  const { html, metrics } = await renderedFootprint(t, diagram);
  const route = html.match(/<path[^>]*data-edge-id="f4"[^>]*>/)[0];
  assert.match(route, /marker-end="url\(#arrowhead-fixed\)"/);
  const points = route.match(/data-composition-points="([^"]+)"/)[1].split(';');
  assert.ok(points.length >= 2 && points.length <= 4);
  assert.ok(metrics.maxStretch <= 1.2, metrics.maxStretch);
  for (const metric of ['properCrossings', 'resolvedCrossovers', 'arrowheadCollisions', 'labelRouteClearanceIssues']) {
    assert.equal(metrics[metric], 0, metric);
  }
  assert.deepEqual(renderedArrowheadMasks(html.match(/<svg\b[\s\S]*?<\/svg>/)[0]), []);
});

test('a crowded exit label and its blocking corridors settle together without dropping content', async t => {
  const diagram = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-first-draft/joint-label-routing.dataflow.json', import.meta.url), 'utf8'));
  const { html, metrics } = await renderedFootprint(t, diagram);
  assert.ok(metrics.maxStretch <= 2, 'compacting the longer routes removes the perimeter detours');
  assert.ok(metrics.resolvedCrossovers <= 12, 'compacting routes must reduce crossing clutter');
  const routes = diagram.flows.map(flow => {
    assert.ok(html.includes(flow.label), flow.label);
    if (flow.classification) assert.ok(html.includes(flow.classification), flow.classification);
    const match = html.match(new RegExp(`<path[^>]*data-edge-id="${flow.id}"[^>]*data-composition-points="([^"]+)"`));
    assert.ok(match, `preserve relationship ${flow.id}`);
    return { id: flow.id, points: match[1].split(';').map(point => point.split(',').map(Number)) };
  });
  const match = html.match(/<g data-detail="context"[^>]*data-edge-id="f13"[^>]*>\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
  assert.ok(match, 'preserve the complete crowded label');
  const [x, y, width, height] = match.slice(1).map(Number);
  const distance = route => Math.min(...route.points.slice(1).map((end, index) => segmentRectClearanceWithin(
    { start: route.points[index], end }, { x, y, width, height }, 36)));
  const ownDistance = distance(routes.find(route => route.id === 'f13'));
  const foreignDistance = Math.min(...routes.filter(route => route.id !== 'f13').map(distance));
  assert.ok(ownDistance <= foreignDistance + 0.0001, 'a clear label must still read as belonging to its own connector');
});


test('a rejected corridor search recovers a complete classified label without author repair', async t => {
  const diagram = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-first-draft/rejected-grid-recovery.dataflow.json', import.meta.url), 'utf8'));
  const { html } = await renderedFootprint(t, diagram);
  for (const flow of diagram.flows) {
    assert.ok(html.includes(flow.label), `preserve label ${flow.id}`);
    assert.ok(html.includes(flow.classification), `preserve classification ${flow.id}`);
    assert.ok(html.includes(`data-edge-id="${flow.id}"`), `preserve relationship ${flow.id}`);
  }
  const plate = html.match(/<g data-detail="context"[^>]*data-edge-id="f11"[^>]*>\s*<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
  assert.ok(plate, 'the complete classified label remains rendered');
  const [x, y, width, height] = plate.slice(1).map(Number);
  const distances = diagram.flows.map(flow => {
    const path = html.match(new RegExp(`<path[^>]*data-edge-id="${flow.id}"[^>]*data-composition-points="([^"]+)"`));
    assert.ok(path, `preserve connector ${flow.id}`);
    const points = path[1].split(';').map(point => point.split(',').map(Number));
    return { id: flow.id, distance: Math.min(...points.slice(1).map((end, index) =>
      segmentRectClearanceWithin({ start: points[index], end }, { x, y, width, height }, 36))) };
  });
  assert.ok(distances.find(flow => flow.id === 'f11').distance
    <= Math.min(...distances.filter(flow => flow.id !== 'f11').map(flow => flow.distance)) + 0.0001,
  'a recovered label must remain closest to its own connector');
});

function rowlessDataflow(name) {
  const dataflow = JSON.parse(fs.readFileSync(new URL(`./fixtures/dataflow-first-draft/${name}.dataflow.json`, import.meta.url), 'utf8'));
  for (const node of dataflow.nodes) delete node.row;
  return dataflow;
}

function dataflowFailure(options) {
  const diagnostics = [];
  let failure;
  assert.throws(() => withIsolatedDiagnosticRecording(() => compileDataflow(options), { capture: true, diagnostics }), error => {
    assert.match(error.message, /^Data-flow layout validation failed:/);
    failure = { message: error.message, diagnostics: error.archifyDiagnostics };
    return true;
  });
  return { failure, diagnostics };
}

function crowdedStage() {
  return {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Stage capacity', output: 'diagram.html', viewBox: [800, 370] },
    stages: [{ label: 'Input' }, { label: 'Output' }],
    nodes: [
      { id: 'a', label: 'A', type: 'backend', stage: 0, row: 0 },
      { id: 'c', label: 'C', type: 'backend', stage: 0 },
    ],
    flows: [],
  };
}

function assertMoveOnly(issue) {
  assert.equal(issue.code, 'dataflow/stage-capacity');
  assert.deepEqual(issue.supportedFixes, ['Move node "c" to a stage with a free row and at least 10px of node clearance.']);
  assert.ok(issue.message.includes(issue.supportedFixes[0]));
  assert.doesNotMatch(issue.message, /Set row|yOffset|-46/);
}

test('stage capacity filters an offset that leaves a short flow and an overlapping label', async t => {
  const diagram = crowdedStage();
  diagram.flows.push({ from: 'a', to: 'c', label: 'Logs' });
  const { receipt } = await inspect(t, diagram);
  assertMoveOnly(receipt.diagnostics[0]);
  Object.assign(diagram.nodes[1], { row: 1, yOffset: -46 });
  const { receipt: rejected } = await inspect(t, diagram);
  assert.ok(rejected.diagnostics.some(({ message }) => /too short \(10px; minimum 34px\)/.test(message)));
  assert.ok(rejected.diagnostics.some(({ message }) => /Label "Logs" overlaps node "a"/.test(message)));
});

async function applyStageRepair(t, diagram, expectedOffset, options) {
  const { receipt } = await inspect(t, diagram, options);
  const issue = receipt.diagnostics.find(d => d.code === 'dataflow/stage-capacity');
  const fix = issue.supportedFixes[1];
  assert.equal(fix, `Set row to 1 and yOffset to ${expectedOffset} on node "c".`);
  assert.ok(issue.message.includes(fix));
  const [row, yOffset] = fix.match(/-?\d+/g).map(Number);
  Object.assign(diagram.nodes[1], { row, yOffset });
  const repaired = await inspect(t, diagram, options);
  assert.equal(repaired.result.status, 0, JSON.stringify(repaired.receipt.diagnostics));
  assert.equal(repaired.receipt.ok, true);
  const { input, output, qualityArgs, env } = repaired;
  const rendered = await runCliInProcess(['render', 'dataflow', input, output, ...qualityArgs], { env });
  assert.equal(rendered.status, 0, rendered.stderr);
  return repaired.receipt;
}

for (const connected of [false, true]) {
  test(`stage capacity offers a row and offset that validate and render ${connected ? 'after a rejected slot' : 'without flows'}`, async t => {
    const diagram = crowdedStage();
    if (connected) {
      // The taller neighbor supplies a second candidate with room for the flow.
      diagram.nodes.push({ id: 'b', label: 'B', type: 'backend', stage: 1, row: 0, height: 96 });
      diagram.flows.push({ from: 'a', to: 'c', label: 'Logs', labelDy: 30 });
    }
    await applyStageRepair(t, diagram, connected ? -8 : -46);
  });
}

// The larger card titles remain readable at 1600. Use a canvas wide enough
// to exercise the same sub-6px projected type failure with the new size.
for (const [width, warning] of [[1800, 'composition/desktop-readability'], [480, 'composition/viewport-height']]) {
  test(`stage capacity keeps a valid standard repair despite ${warning}`, async t => {
    const diagram = crowdedStage();
    diagram.meta.viewBox = [width, 370];
    diagram.meta.quality_profile = 'showcase';
    assertMoveOnly((await inspect(t, diagram)).receipt.diagnostics[0]);
    const repaired = await applyStageRepair(t, diagram, -46, { quality: 'standard' });
    assert.ok(repaired.composition.issues.some(({ code, severity }) => code === warning && severity === 'warning'));
  });
}

test('standard stage capacity requires 4px between a relative label and another route', () => {
  const dataflow = crowdedStage();
  dataflow.nodes.push({ id: 'b', label: 'B', type: 'backend', stage: 1, row: 0 },
    { id: 'd', label: 'D', type: 'backend', stage: 1, row: 1, yOffset: -46 });
  dataflow.flows = [{ from: 'a', to: 'b', label: 'A' }, { from: 'c', to: 'd', label: 'C' }];
  const capacity = gap => {
    // The upper mask starts at y=136 and the repaired lower route runs at y=225.
    dataflow.flows[0].labelDy = 225 - 136 + gap;
    return dataflowFailure({ dataflow, qualityProfile: 'standard' }).failure.diagnostics[0];
  };
  assertMoveOnly(capacity(0));
  assertMoveOnly(capacity(3));
  assert.ok(capacity(4).supportedFixes[1]);
});

test('standard stage capacity rejects overlapping incoming arrowheads', () => {
  const dataflow = crowdedStage();
  // Keep the upper route's interior segment above the 16px Showcase floor.
  const target = { id: 'b', label: 'B', type: 'backend', stage: 1, row: 0, yOffset: -6, height: 40 };
  dataflow.nodes.push(target);
  dataflow.flows = [{ from: 'a', to: 'b', label: 'A' }, { from: 'c', to: 'b', label: 'C' }];
  const capacity = () => dataflowFailure({ dataflow, qualityProfile: 'standard' }).failure.diagnostics[0];
  // Only 8px between the tips for two 9.8px arrowheads.
  assertMoveOnly(capacity());
  target.height = 50;
  assert.ok(capacity().supportedFixes[1]);
});

test('stage capacity checks the whole diagram even without an SVG verifier', () => {
  const dataflow = crowdedStage();
  const capacity = options => dataflowFailure({ dataflow, ...options }).failure.diagnostics[0];
  assertMoveOnly(capacity({ discoverFixes: false }));
  assertMoveOnly(capacity({ qualityProfile: 'standard', verifyRenderedSvg: () => false }));
  assertMoveOnly(capacity({ qualityProfile: 'showcase', verifyRenderedSvg: (_svg, _diagram, { complete }) => !complete }));
  assert.equal(capacity().supportedFixes[1], 'Set row to 1 and yOffset to -46 on node "c".');
  dataflow.nodes.push({ id: 'b', label: 'B', type: 'backend', stage: 1, row: 0 });
  // Both pins compile, but one covers the arrowhead and the other is detached.
  for (const labelAt of [[239, 170], [208, 238]]) {
    dataflow.flows = [{ from: 'a', to: 'b', label: 'Logs', labelAt }];
    assertMoveOnly(capacity());
  }
  dataflow.flows = [];
  dataflow.nodes.push({ id: 'd', label: 'D', type: 'backend', stage: 1, row: 0 });
  assertMoveOnly(capacity());
});

test('rowless rejected-grid recovery needs a complete Showcase check and keeps inferred rows off the input', async t => {
  const dataflow = rowlessDataflow('rejected-grid-recovery');
  const original = structuredClone(dataflow);
  const options = { dataflow, qualityProfile: 'showcase', discoverFixes: false };
  const compact = dataflowFailure(options);
  let rejected = 0;
  assert.deepEqual(dataflowFailure({
    ...options,
    verifyRenderedSvg(_svg, candidate, { complete }) {
      assert.equal(candidate, dataflow);
      assert.equal(complete, true);
      rejected++;
      recordDiagnostic({ code: 'test/rejected-spread', message: 'This trial is discarded.' });
      return false;
    },
  }), compact);
  assert.equal(rejected, 1);
  assert.deepEqual(dataflow, original);
  assert.throws(() => compileDataflow({
    ...options,
    verifyRenderedSvg() {
      throw new Error('unexpected checker failure');
    },
  }), /unexpected checker failure/);

  const { result, receipt } = await inspect(t, dataflow, { quality: 'showcase', withLayout: true });
  assert.equal(result.status, 0, JSON.stringify(receipt));
  assert.deepEqual(receipt.composition.issues, []);
  const template = fs.readFileSync(new URL('../archify/assets/template.html', import.meta.url), 'utf8');
  let checked;
  const svg = compileDataflow({
    ...options,
    verifyRenderedSvg(candidateSvg, candidate, { complete }) {
      assert.equal(candidate, dataflow);
      assert.equal(complete, true);
      checked = checkRenderOutputHtml(renderDiagramHtml({
        template, diagramType: 'dataflow', diagram: candidate, meta: candidate.meta, cards: candidate.cards, svg: candidateSvg,
      }));
      return checked.ok && !checked.composition.issues.length && !checked.composition.metrics.desktopReadabilityIssues
        && !checked.composition.metrics.viewportHeightIssues;
    },
  });
  assert.ok(checked.ok);
  assert.match(svg, / data-legend=""/);
  assert.deepEqual(dataflow, original);
});

test('row inference fits the dense grid and retains the compact diagnostic when all options fail', () => {
  const dataflow = rowlessDataflow('joint-label-routing');
  // The original rowless case now fits. A wider caption still exhausts
  // both the inferred layout and the independent spread recovery.
  const svg = compileDataflow({ dataflow, qualityProfile: 'showcase', discoverFixes: false });
  const checked = checkRenderOutputHtml(svg);
  assert.equal(checked.ok, true, JSON.stringify(checked.composition.issues));
  assert.equal(checked.composition.metrics.labelRouteClearanceIssues, 0);
  assert.deepEqual(renderedArrowheadMasks(svg), []);
  const labels = [...svg.matchAll(/<g data-detail="context" [^>]*data-edge-id="([^"]+)"[^>]*>[\s\S]*?<text [^>]*>([\s\S]*?)<\/text>/g)];
  assert.deepEqual(labels.map(([, id, label]) => [id, label.replace(/<[^>]+>/g, '')]),
    dataflow.flows.map(flow => [flow.id, flow.label]));
  dataflow.flows.find(flow => flow.id === 'f3').label += ' 记录';
  const options = { dataflow, qualityProfile: 'showcase', discoverFixes: false };
  const compact = dataflowFailure(options);
  assert.ok(compact.failure.diagnostics.some(({ code }) => code === 'composition/label-route-clearance'));
  assert.deepEqual(dataflowFailure({ ...options, verifyRenderedSvg: () => true }), compact);
});

for (const name of ['ml-features', 'vertical-label-corridor']) {
  test(`passing rowless ${name} skips spread recovery without changing its SVG`, () => {
    const dataflow = rowlessDataflow(name);
    const baseline = compileDataflow({ dataflow, qualityProfile: 'showcase', discoverFixes: false });
    const completeChecks = [];
    const withRecovery = compileDataflow({
      dataflow: rowlessDataflow(name),
      qualityProfile: 'showcase',
      discoverFixes: false,
      verifyRenderedSvg(svg, _candidate, { complete = false } = {}) {
        if (complete) completeChecks.push(svg);
        return true;
      },
    });
    // Only the accepted gutter refit needs a check, never a spread alternative.
    assert.deepEqual(completeChecks, name === 'ml-features' ? [baseline] : []);
    assert.equal(withRecovery, baseline);
  });
}


function mixedPortDiagram({ omitReturn = false, omitRelease = false } = {}) {
  const diagram = JSON.parse(fs.readFileSync(new URL('./fixtures/dataflow-first-draft/mixed-port-recovery.dataflow.json', import.meta.url), 'utf8'));
  if (!omitReturn && !omitRelease) return diagram;
  if (omitReturn) {
    diagram.nodes = diagram.nodes.filter(node => node.id !== 'n0');
    diagram.flows = diagram.flows.filter(flow => flow.id !== 'e3');
  }
  if (omitRelease) diagram.flows = diagram.flows.filter(flow => flow.id !== 'e8');
  const stages = [...new Set(diagram.nodes.map(node => node.stage))].sort((a, b) => a - b);
  diagram.stages = stages.map(index => diagram.stages[index]);
  for (const node of diagram.nodes) node.stage = stages.indexOf(node.stage);
  return diagram;
}

test('a crowded mixed input and output side recovers without authored port or label repairs', async t => {
  const diagram = mixedPortDiagram();
  const { html, metrics } = await renderedFootprint(t, diagram);
  assert.ok(metrics.resolvedCrossovers <= 1, JSON.stringify(metrics));
  for (const node of diagram.nodes) assert.ok(html.includes(`data-node-id="${node.id}"`));
  for (const flow of diagram.flows) {
    assert.ok(html.includes(`data-edge-id="${flow.id}"`));
    assert.ok(html.includes(flow.label), `preserve the complete label ${flow.id}`);
  }
});

test('a valid mixed-port layout survives an alternative outlet that would mask its input label', async t => {
  // Removing the outer return and release edges exposes the counterexample:
  // unconditionally balancing the source side makes this valid input fail.
  const diagram = mixedPortDiagram({ omitReturn: true, omitRelease: true });
  const { html } = await renderedFootprint(t, diagram);
  assert.ok(html.includes('value · key · TTL'));
  assert.ok(html.includes('未持有：完成或失败'));
});


test('an invalid authored label preserves its diagnosis and the existing artifact', async t => {
  const diagram = mixedPortDiagram({ omitReturn: true });
  // Pin a label outside the canvas: automatic repair must respect author control.
  diagram.flows.find(flow => flow.id === 'e4').labelAt = [1, 1];
  const { result, receipt, input, output, env } = await inspect(t, diagram);
  assert.equal(result.status, 1);
  assert.ok(receipt.diagnostics.some(diagnostic => /outside|clipp|viewBox|canvas/i.test(diagnostic.message)),
    'report the authored label overflow instead of silently moving its pin');
  fs.writeFileSync(output, 'previous complete diagram');
  const rendered = await runCliInProcess(['render', 'dataflow', input, output], { env });
  assert.equal(rendered.status, 1);
  assert.equal(fs.readFileSync(output, 'utf8'), 'previous complete diagram');
});
