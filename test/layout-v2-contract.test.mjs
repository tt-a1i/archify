import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileArchitecture } from '../archify/renderers/architecture/architecture-compiler.mjs';
import {
  LAYOUT_V2_CONTRACT,
  layoutReportToV2,
  layoutReportV2FromSvg,
  parseLayoutFormatArg,
} from '../archify/renderers/shared/layout-report.mjs';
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
    if (expectGroups) {
      assert.ok(v2FromSvg.groups.length > 0, `expected ${type} SVG structural-frame groups`);
    }
    assert.ok(v2FromSvg.edges.some((e) => e.label_rect), `expected ${type} SVG edge label_rect`);
  }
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
