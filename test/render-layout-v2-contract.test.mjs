import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import {
  LAYOUT_V2_CONTRACT,
  WORKFLOW_LABEL_EDGE_INDEX,
  layoutReportToV2,
  layoutReportV2FromSvg,
  parseLayoutFormatArg,
} from '../archify/renderers/shared/layout-report.mjs';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { withRendererContext } from '../archify/renderers/shared/renderer-context.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'archify/bin/archify.mjs');

function runLayoutJson(type, exampleRelPath) {
  const stdout = execFileSync(process.execPath, [CLI, 'validate', type, exampleRelPath, '--layout-json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return JSON.parse(stdout);
}

function renderSvg(type, exampleRelPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `archify-layout-v2-${type}-`));
  try {
    const outPath = path.join(tmpDir, `${type}.html`);
    execFileSync(process.execPath, [CLI, 'render', type, exampleRelPath, outPath], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const html = fs.readFileSync(outPath, 'utf8');
    const match = html.match(/<svg[\s\S]*?<\/svg>/);
    assert.ok(match, `expected rendered <svg> for ${type}`);
    return match[0];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function assertValidLayoutV2(report, expectedType) {
  assert.equal(report.contract, LAYOUT_V2_CONTRACT);
  assert.equal(report.contract, 'archify-layout/v2');
  assert.equal(typeof report.ok, 'boolean');
  assert.equal(report.diagram_type, expectedType);
  assert.equal(typeof report.quality_profile, 'string');
  assert.ok(Array.isArray(report.viewBox) && report.viewBox.length === 2, 'expected [width, height] viewBox');
  assert.equal(typeof report.layout_meta, 'object');
  assert.ok(['auto', 'grid', 'free'].includes(report.layout_meta.mode));
  assert.ok(Array.isArray(report.nodes) && report.nodes.length > 0, `expected nodes for ${expectedType}`);
  assert.ok(Array.isArray(report.groups), `expected groups array for ${expectedType}`);
  assert.ok(Array.isArray(report.edges) && report.edges.length > 0, `expected edges for ${expectedType}`);
  assert.ok(Array.isArray(report.diagnostics), `expected diagnostics array for ${expectedType}`);

  for (const node of report.nodes) {
    assert.equal(typeof node.id, 'string');
    assert.equal(typeof node.external_id, 'string');
    assert.equal(typeof node.kind, 'string');
    assert.equal(typeof node.label, 'string');
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y), `node ${node.id} coords`);
    assert.ok(Number.isFinite(node.width) && Number.isFinite(node.height), `node ${node.id} size`);
  }

  for (const group of report.groups) {
    assert.equal(typeof group.id, 'string');
    assert.equal(typeof group.external_id, 'string');
    assert.equal(typeof group.kind, 'string');
    assert.equal(typeof group.label, 'string');
    assert.ok(Array.isArray(group.member_ids));
  }

  for (const edge of report.edges) {
    assert.equal(typeof edge.id, 'string');
    assert.equal(typeof edge.external_id, 'string');
    assert.equal(typeof edge.from, 'string');
    assert.equal(typeof edge.to, 'string');
    assert.equal(typeof edge.variant, 'string');
    assert.ok(Array.isArray(edge.points) && edge.points.length >= 2, `edge ${edge.id} points`);
    for (const [x, y] of edge.points) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y));
    }
    if (edge.label_rect) {
      assert.ok(Number.isFinite(edge.label_rect.x));
      assert.ok(Number.isFinite(edge.label_rect.y));
      assert.ok(Number.isFinite(edge.label_rect.width));
      assert.ok(Number.isFinite(edge.label_rect.height));
      assert.ok(Array.isArray(edge.label_rect.anchor) && edge.label_rect.anchor.length === 2);
    }
  }
}

test('architecture preserves default v1 --layout-json and emits native archify-layout/v2 on demand', () => {
  const archPath = 'archify/examples/web-app.architecture.json';
  const v1Cli = runLayoutJson('architecture', archPath);
  assert.equal(v1Cli.contract, undefined, 'default architecture --layout-json must stay v1');
  assert.ok(Array.isArray(v1Cli.components) && v1Cli.components.length > 0);
  assert.ok(Array.isArray(v1Cli.boundaries) && v1Cli.boundaries.length > 0);
  assert.ok(Array.isArray(v1Cli.connections) && v1Cli.connections.length > 0);
  assert.ok(Array.isArray(v1Cli.labels) && v1Cli.labels.length > 0);

  const arch = JSON.parse(fs.readFileSync(path.join(ROOT, archPath), 'utf8'));
  const compiled = compileArchitecture(arch);

  const v1Direct = compiled.buildLayoutReport();
  assert.deepEqual(v1Direct, v1Cli);

  const v2ByOption = compiled.buildLayoutReport({ format: 'v2' });
  assertValidLayoutV2(v2ByOption, 'architecture');
  assert.equal(v2ByOption.nodes.length, v1Cli.components.length);
  assert.equal(v2ByOption.groups.length, v1Cli.boundaries.length);
  assert.equal(v2ByOption.edges.length, v1Cli.connections.length);
  assert.ok(v2ByOption.groups[0].member_ids.length > 0);
  assert.ok(v2ByOption.groups[0].title_rect, 'architecture boundary title_rect should be included');
  assert.ok(v2ByOption.edges.some((edge) => edge.label_rect), 'labeled architecture edges should include label_rect');

  const v2FromV1 = layoutReportToV2(v1Cli);
  assertValidLayoutV2(v2FromV1, 'architecture');
  assert.equal(v2FromV1.nodes.length, v1Cli.components.length);
  assert.equal(v2FromV1.groups.length, v1Cli.boundaries.length);
  assert.equal(v2FromV1.edges.length, v1Cli.connections.length);
  assert.ok(v2FromV1.edges.some((edge) => edge.label_rect), 'converted architecture edges should include label_rect');

  const v2ByArgv = withRendererContext(
    { argv: ['node', 'render-architecture.mjs', '--layout-format', 'v2'] },
    () => compiled.buildLayoutReport(),
  );
  assert.equal(v2ByArgv.contract, 'archify-layout/v2');

  const v2ByEqArgv = withRendererContext(
    { argv: ['node', 'render-architecture.mjs', '--layout-format=v2'] },
    () => compiled.buildLayoutReport(),
  );
  assert.equal(v2ByEqArgv.contract, 'archify-layout/v2');

  const v2ByEnv = withRendererContext(
    { env: { ARCHIFY_LAYOUT_FORMAT: 'v2' } },
    () => compiled.buildLayoutReport(),
  );
  assert.equal(v2ByEnv.contract, 'archify-layout/v2');

  assert.equal(parseLayoutFormatArg(['--layout-format', 'v2']), 'v2');
  assert.equal(parseLayoutFormatArg(['--layout-format=v2']), 'v2');
  assert.equal(parseLayoutFormatArg(['--layout-format', 'v1']), 'v1');
  assert.equal(parseLayoutFormatArg([]), undefined);
  assert.throws(() => parseLayoutFormatArg(['--layout-format', 'unknown']), /Invalid --layout-format value "unknown"/);
  assert.throws(() => parseLayoutFormatArg(['--layout-format=v3']), /Invalid --layout-format value "v3"/);
  assert.throws(() => parseLayoutFormatArg(['--layout-format=']), /Invalid --layout-format value ""/);
  assert.throws(() => parseLayoutFormatArg(['--layout-format']), /Missing value for --layout-format/);

  assert.throws(() => compiled.buildLayoutReport({ format: 'v3' }), /Invalid options\.format value "v3"/);
  assert.throws(
    () => withRendererContext(
      { argv: ['node', 'render-architecture.mjs', '--layout-format', 'bogus'], env: { ARCHIFY_LAYOUT_FORMAT: 'v2' } },
      () => compiled.buildLayoutReport(),
    ),
    /Invalid --layout-format value "bogus"/,
  );
  assert.throws(
    () => withRendererContext(
      { env: { ARCHIFY_LAYOUT_FORMAT: 'legacy' } },
      () => compiled.buildLayoutReport(),
    ),
    /Invalid ARCHIFY_LAYOUT_FORMAT value "legacy"/,
  );
  assert.throws(
    () => withRendererContext(
      { env: { ARCHIFY_LAYOUT_FORMAT: '' } },
      () => compiled.buildLayoutReport(),
    ),
    /Invalid ARCHIFY_LAYOUT_FORMAT value ""/,
  );

  // Direct renderer CLI supports --layout-format=v2 and --layout-format v2 without treating the flag as outPath.
  const archRenderer = path.join(ROOT, 'archify/renderers/architecture/render-architecture.mjs');
  for (const flagArgs of [['--layout-format=v2'], ['--layout-format', 'v2']]) {
    const directOut = execFileSync(process.execPath, [archRenderer, archPath, '--layout-json', ...flagArgs], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    const parsed = JSON.parse(directOut);
    assertValidLayoutV2(parsed, 'architecture');
    assert.equal(parsed.ok, true);
  }

  // Rejected layout keeps contract: archify-layout/v2 and ok: false when requested.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-layout-v2-reject-'));
  try {
    const badArch = {
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: 'Overlap', output: 'overlap.html', viewBox: [320, 240] },
      components: [
        { id: 'a', type: 'backend', label: 'A', pos: [40, 40], size: [120, 60] },
        { id: 'b', type: 'backend', label: 'B', pos: [60, 50], size: [120, 60] },
      ],
      connections: [],
    };
    const badPath = path.join(tmpDir, 'bad.architecture.json');
    fs.writeFileSync(badPath, JSON.stringify(badArch));
    const rejected = spawnSync(process.execPath, [archRenderer, badPath, '--layout-json', '--layout-format=v2'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(rejected.status, 1);
    const rejectedReport = JSON.parse(rejected.stdout);
    assert.equal(rejectedReport.contract, 'archify-layout/v2');
    assert.equal(rejectedReport.ok, false);
    assert.ok(Array.isArray(rejectedReport.diagnostics) && rejectedReport.diagnostics.length > 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Direct CLI with ARCHIFY_DIAGNOSTIC_FORMAT=json emits a JSON diagnostic envelope on invalid --layout-format.
  const invalidFlag = spawnSync(
    process.execPath,
    [archRenderer, archPath, '--layout-json', '--layout-format=bad'],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: 'json' } },
  );
  assert.equal(invalidFlag.status, 1);
  const envelope = JSON.parse(invalidFlag.stderr);
  assert.equal(envelope.ok, false);
  assert.equal(envelope.source, 'renderer');
  assert.ok(Array.isArray(envelope.diagnostics) && envelope.diagnostics.length > 0);
  assert.match(envelope.diagnostics[0].message, /Invalid --layout-format value "bad"/);
});

test('architecture v2 preserves fractional node coords and deduplicates duplicate/null edge IDs', () => {
  const arch = {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Fractional', output: 'frac.html', viewBox: [420, 240] },
    components: [
      { id: 'a', type: 'service', label: 'A', pos: [40.5, 60.25], width: 120, height: 60 },
      { id: 'b', type: 'service', label: 'B', pos: [240.75, 60.25], width: 120, height: 60 },
    ],
    connections: [
      { id: 'dup', from: 'a', to: 'b', label: 'first' },
      { id: 'dup', from: 'a', to: 'b', label: 'second' },
      { id: null, from: 'a', to: 'b', label: 'third' },
      { id: null, from: 'a', to: 'b', label: 'fourth' },
    ],
  };
  const v2 = compileArchitecture(arch).buildLayoutReport({ format: 'v2' });
  assertValidLayoutV2(v2, 'architecture');
  assert.equal(v2.nodes[0].x, 40.5);
  assert.equal(v2.nodes[0].y, 60.25);
  assert.equal(v2.nodes[1].x, 240.75);
  const edgeIds = v2.edges.map((edge) => edge.id);
  assert.equal(new Set(edgeIds).size, edgeIds.length, `expected unique edge IDs, got ${JSON.stringify(edgeIds)}`);
  assert.deepEqual(edgeIds, ['dup', 'dup#1', 'a->b', 'a->b#1']);
  assert.equal(v2.edges[0].external_id, 'dup');
  assert.equal(v2.edges[1].external_id, 'dup');
  assert.equal(v2.edges[2].external_id, 'a->b');
  assert.equal(v2.edges[3].external_id, 'a->b#1');
});

test('dataflow, workflow, and lifecycle preserve v1 --layout-json and normalize to archify-layout/v2', () => {
  const cases = [
    { type: 'dataflow', file: 'archify/examples/product-analytics.dataflow.json', expectedV1Contract: 'archify-dataflow-layout-v1', expectGroups: true },
    { type: 'workflow', file: 'archify/examples/agent-tool-call.workflow.json', expectedV1Contract: 'readable-v2', expectGroups: true },
    { type: 'lifecycle', file: 'archify/examples/agent-run.lifecycle.json', expectedV1Contract: 'archify-lifecycle-layout-v1', expectGroups: false },
  ];

  for (const { type, file, expectedV1Contract, expectGroups } of cases) {
    const v1 = runLayoutJson(type, file);
    assert.equal(v1.contract, expectedV1Contract, `${type} default --layout-json must stay unchanged`);

    const v2FromReport = layoutReportToV2(v1);
    assertValidLayoutV2(v2FromReport, type);
    assert.equal(v2FromReport.nodes.length, v1.nodes.length);
    assert.equal(v2FromReport.edges.length, v1.edges.length);

    if (type === 'workflow') {
      // Preserve fractional port precision from workflow routing (e.g. 659.2).
      const hasFractional = v1.edges.some((e) => e.points.some(([x, y]) => !Number.isInteger(x) || !Number.isInteger(y)));
      assert.ok(hasFractional, 'expected fractional workflow coordinates in fixture');
      const v2HasFractional = v2FromReport.edges.some((e) => e.points.some(([x, y]) => !Number.isInteger(x) || !Number.isInteger(y)));
      assert.ok(v2HasFractional, 'layout-v2 must preserve floating-point port coordinates');
      assert.ok(v2FromReport.edges.some((e) => e.label_rect), 'workflow layout-v2 should map labels[] to edge.label_rect');
    }

    const svg = renderSvg(type, file);
    const v2FromSvg = layoutReportV2FromSvg(svg, type);
    assertValidLayoutV2(v2FromSvg, type);
    if (type === 'workflow') {
      // Workflow receipt labels store text-anchor [lx, ly]; converted label_rect must match the SVG rect origin.
      const receiptLabelEdge = v2FromReport.edges.find((e) => e.id === 'approval-check');
      const svgLabelEdge = v2FromSvg.edges.find((e) => e.id === 'approval-check');
      assert.ok(receiptLabelEdge?.label_rect && svgLabelEdge?.label_rect);
      assert.equal(receiptLabelEdge.label_rect.x, svgLabelEdge.label_rect.x);
      assert.equal(receiptLabelEdge.label_rect.y, svgLabelEdge.label_rect.y);
      assert.equal(receiptLabelEdge.label_rect.width, svgLabelEdge.label_rect.width);
      assert.equal(receiptLabelEdge.label_rect.height, svgLabelEdge.label_rect.height);
    }
    if (expectGroups) {
      assert.ok(v2FromSvg.groups.length > 0, `expected ${type} SVG structural-frame groups`);
    }
    assert.ok(v2FromSvg.edges.some((e) => e.label_rect), `expected ${type} SVG edge label_rect`);
  }
});

test('workflow un-ided labels match by exact edgeIndex without distance guessing, and parallel SVG edges stay isolated', () => {
  const wf = layoutReportToV2({
    ok: true,
    diagram_type: 'workflow',
    contract: 'readable-v2',
    viewBox: [600, 300],
    nodes: [
      { id: 'a', lane: 'main', col: 0, x: 40, y: 94, width: 100, height: 50 },
      { id: 'b', lane: 'main', col: 1, x: 240, y: 94, width: 100, height: 50 },
      { id: 'c', lane: 'main', col: 0, x: 40, y: 218, width: 100, height: 50 },
      { id: 'd', lane: 'main', col: 1, x: 240, y: 218, width: 100, height: 50 },
    ],
    edges: [
      { id: null, from: 'a', to: 'b', points: [[140, 119], [240, 119]] },
      { id: null, from: 'c', to: 'd', points: [[140, 243], [240, 243]] },
    ],
    // Pinned label at [194, 182] is 61px from c->d (y=243) and 63px from a->b (y=119).
    // Exact edgeIndex=0 must attach it to a->b, never c->d.
    labels: [
      { edge: null, edgeIndex: 0, label: 'pinned-ab', x: 194, y: 182, width: 64, height: 14 },
    ],
    diagnostics: [],
  });
  assertValidLayoutV2(wf, 'workflow');
  assert.deepEqual(wf.edges.map((e) => e.id), ['a->b', 'c->d']);
  assert.equal(wf.edges[0].label, 'pinned-ab');
  assert.deepEqual(wf.edges[0].label_rect, { x: 162, y: 172, width: 64, height: 14, anchor: [194, 182] });
  assert.equal(wf.edges[1].label, undefined);
  assert.equal(wf.edges[1].label_rect, undefined);

  // Legacy/external receipt lacking both edge ID and edgeIndex must NOT guess-attach by proximity.
  const wfUnowned = layoutReportToV2({
    ok: true,
    diagram_type: 'workflow',
    contract: 'readable-v2',
    viewBox: [600, 300],
    nodes: [
      { id: 'a', lane: 'main', col: 0, x: 40, y: 94, width: 100, height: 50 },
      { id: 'b', lane: 'main', col: 1, x: 240, y: 94, width: 100, height: 50 },
      { id: 'c', lane: 'main', col: 0, x: 40, y: 218, width: 100, height: 50 },
      { id: 'd', lane: 'main', col: 1, x: 240, y: 218, width: 100, height: 50 },
    ],
    edges: [
      { id: null, from: 'a', to: 'b', points: [[140, 119], [240, 119]] },
      { id: null, from: 'c', to: 'd', points: [[140, 243], [240, 243]] },
    ],
    labels: [
      { edge: null, label: 'pinned-ab', x: 194, y: 182, width: 64, height: 14 },
    ],
    diagnostics: [],
  });
  assert.equal(wfUnowned.edges[0].label_rect, undefined);
  assert.equal(wfUnowned.edges[1].label_rect, undefined);

  // Live compileWorkflow receipt carries non-enumerable WORKFLOW_LABEL_EDGE_INDEX so v1 JSON
  // and deepStrictEqual stay untouched while layoutReportToV2 preserves exact edge ownership.
  const liveWorkflow = {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: { title: 'Pinned v1 ownership', output: 'pinned.html', viewBox: [700, 400] },
    lanes: [
      { id: 'top', label: 'Top' },
      { id: 'bottom', label: 'Bottom' },
    ],
    nodes: [
      { id: 'a', label: 'A', type: 'frontend', lane: 'top', col: 0 },
      { id: 'b', label: 'B', type: 'backend', lane: 'top', col: 1 },
      { id: 'c', label: 'C', type: 'frontend', lane: 'bottom', col: 0 },
      { id: 'd', label: 'D', type: 'backend', lane: 'bottom', col: 1 },
    ],
    edges: [
      { from: 'a', to: 'b', label: 'pinned-ab', labelAt: [194, 182] },
      { from: 'c', to: 'd' },
    ],
  };
  const liveCompiled = compileWorkflow({ workflow: liveWorkflow });
  assert.equal(liveCompiled.receipt.contract, 'fixed-v1');
  assert.equal(liveCompiled.receipt.labels.length, 1);
  assert.equal(liveCompiled.receipt.labels[0][WORKFLOW_LABEL_EDGE_INDEX], 0);
  assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(liveCompiled.receipt.labels[0])), 'edgeIndex'), false);
  assert.deepEqual(Object.keys(liveCompiled.receipt.labels[0]), ['edge', 'label', 'x', 'y', 'width', 'height']);
  const liveV2 = layoutReportToV2({ ok: liveCompiled.ok, diagram_type: 'workflow', ...liveCompiled.receipt });
  assertValidLayoutV2(liveV2, 'workflow');
  assert.equal(liveV2.edges[0].label, 'pinned-ab');
  assert.deepEqual(liveV2.edges[0].label_rect?.anchor, [194, 182]);
  assert.equal(liveV2.edges[1].label, undefined);
  assert.equal(liveV2.edges[1].label_rect, undefined);

  const svg = `<svg viewBox="0 0 400 200">
    <g data-node-id="a" data-node-label="A"><rect x="20" y="60" width="80" height="40"/></g>
    <g data-node-id="b" data-node-label="B"><rect x="220" y="60" width="80" height="40"/></g>
    <path data-edge-from="a" data-edge-to="b" data-edge-key="0" data-composition-points="100,70;220,70"/>
    <path data-edge-from="a" data-edge-to="b" data-edge-key="1" data-edge-label="second" data-composition-points="100,90;220,90"/>
    <g data-edge-from="a" data-edge-to="b" data-edge-label="second"><rect x="130" y="80" width="60" height="14"/><text x="160" y="90">second</text></g>
  </svg>`;
  const fromSvg = layoutReportV2FromSvg(svg, 'dataflow');
  assertValidLayoutV2(fromSvg, 'dataflow');
  assert.equal(fromSvg.edges[0].label_rect, undefined, 'unlabeled sibling edge must not steal labeled edge rect');
  assert.deepEqual(fromSvg.edges[1].label_rect, { x: 130, y: 80, width: 60, height: 14, anchor: [160, 90] });
});

test('layoutReportToV2 is idempotent and preserves explicit external_id values', () => {
  const converted = layoutReportToV2({
    ok: true,
    diagram_type: 'architecture',
    viewBox: [640, 480],
    components: [{ id: 'svc_1', external_id: 'urn:service:api', type: 'service', label: 'API', x: 10, y: 20, width: 120, height: 60 }],
    boundaries: [{ id: 'grp_1', external_id: 'urn:region:us', kind: 'region', label: 'US', x: 0, y: 0, width: 300, height: 200, wraps: ['svc_1'] }],
    connections: [{ id: 'e_1', external_id: 'urn:edge:1', from: 'svc_1', to: 'svc_1', variant: 'dashed', label: 'self', points: [[10.5, 20.25], [30.75, 40.5]] }],
    labels: [{ edge: 'e_1', text: 'self', x: 12, y: 14, width: 32, height: 14, labelAt: [28, 21] }],
  });
  assertValidLayoutV2(converted, 'architecture');
  assert.equal(converted.nodes[0].external_id, 'urn:service:api');
  assert.equal(converted.groups[0].external_id, 'urn:region:us');
  assert.equal(converted.edges[0].external_id, 'urn:edge:1');
  assert.deepEqual(converted.edges[0].points, [[10.5, 20.25], [30.75, 40.5]]);
  assert.deepEqual(converted.edges[0].label_rect, { x: 12, y: 14, width: 32, height: 14, anchor: [28, 21] });
  assert.strictEqual(layoutReportToV2(converted), converted);
});

test('workflow validate --layout-json --layout-format v2 preserves un-ided captions before JSON serialization while v1 stays unchanged', () => {
  const wfPath = path.join(ROOT, 'archify/examples/incident-response.workflow.json');
  const wfRenderer = path.join(ROOT, 'archify/renderers/workflow/render-workflow.mjs');

  const v1Default = spawnSync(process.execPath, [CLI, 'validate', 'workflow', wfPath, '--layout-json'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(v1Default.status, 0, v1Default.stderr);

  const v1Explicit = spawnSync(process.execPath, [CLI, 'validate', 'workflow', wfPath, '--layout-json', '--layout-format', 'v1'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(v1Explicit.status, 0, v1Explicit.stderr);
  assert.equal(v1Explicit.stdout, v1Default.stdout, 'explicit --layout-format v1 must be byte-identical to default v1');

  const v1Parsed = JSON.parse(v1Default.stdout);
  assert.equal(v1Parsed.contract, 'fixed-v1');
  assert.equal(v1Parsed.labels.length, 1);
  assert.equal(Object.hasOwn(v1Parsed.labels[0], 'edgeIndex'), false);

  for (const flagArgs of [['--layout-format', 'v2'], ['--layout-format=v2']]) {
    const v2Res = spawnSync(process.execPath, [CLI, 'validate', 'workflow', wfPath, '--layout-json', ...flagArgs], {
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.equal(v2Res.status, 0, v2Res.stderr);
    const v2Parsed = JSON.parse(v2Res.stdout);
    assertValidLayoutV2(v2Parsed, 'workflow');
    assert.equal(v2Parsed.contract, LAYOUT_V2_CONTRACT);
    const alertPage = v2Parsed.edges.find((e) => e.from === 'alert' && e.to === 'page');
    assert.ok(alertPage, 'expected alert->page edge in v2 report');
    assert.equal(alertPage.label, 'page');
    assert.deepEqual(alertPage.label_rect, {
      x: 139,
      y: 146,
      width: 30,
      height: 14,
      anchor: [154, 156],
    });
  }

  // Standalone v1 JSON lacks the non-enumerable symbol, so post-serialization conversion cannot recover un-ided ownership.
  const roundTripped = layoutReportToV2(v1Parsed);
  const roundTrippedEdge = roundTripped.edges.find((e) => e.from === 'alert' && e.to === 'page');
  assert.equal(roundTrippedEdge.label, undefined);
  assert.equal(roundTrippedEdge.label_rect, undefined);

  // Direct workflow renderer supports --layout-format=v2 and emits JSON diagnostic envelopes on invalid format.
  const directV2 = spawnSync(process.execPath, [wfRenderer, wfPath, '--layout-json', '--layout-format=v2'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(directV2.status, 0, directV2.stderr);
  assert.equal(JSON.parse(directV2.stdout).edges[0].label, 'page');

  const directInvalid = spawnSync(process.execPath, [wfRenderer, wfPath, '--layout-json', '--layout-format=bad'], {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ARCHIFY_DIAGNOSTIC_FORMAT: 'json' },
  });
  assert.notEqual(directInvalid.status, 0);
  const envelope = JSON.parse(directInvalid.stderr);
  assert.equal(envelope.ok, false);
  assert.match(envelope.diagnostics[0].message, /Invalid --layout-format value "bad"/);

  // CLI rejects invalid/unsupported --layout-format combinations cleanly.
  const badValue = spawnSync(process.execPath, [CLI, 'validate', 'workflow', wfPath, '--layout-json', '--layout-format', 'v3'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.notEqual(badValue.status, 0);
  assert.match(badValue.stderr, /Invalid --layout-format value "v3"/);

  const withoutLayoutJson = spawnSync(process.execPath, [CLI, 'validate', 'workflow', wfPath, '--layout-format', 'v2'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.notEqual(withoutLayoutJson.status, 0);
  assert.match(withoutLayoutJson.stderr, /--layout-format requires --layout-json/);

  const unsupportedType = spawnSync(process.execPath, [CLI, 'validate', 'sequence', path.join(ROOT, 'archify/examples/cache-miss-request.sequence.json'), '--layout-json', '--layout-format', 'v2'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.notEqual(unsupportedType.status, 0);
  assert.match(unsupportedType.stderr, /--layout-format is currently supported for architecture and workflow/);
});
