import { runFast } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';
import { applyVerifiedRepair, diagramCheck } from './helpers/scene-repairs.mjs';
import { withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics.mjs';
import { validateSchema } from '../archify/renderers/shared/validator.mjs';
import { legendFootprint, renderLegend } from '../archify/renderers/shared/legend.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-legend-contract-'));
let sequence = 0;

const FIXTURES = {
  architecture: {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Legend architecture', viewBox: [720, 420] },
    components: [
      { id: 'ui', type: 'frontend', label: 'UI', pos: [60, 90] },
      { id: 'store', type: 'database', label: 'Store', pos: [300, 90] },
    ],
    connections: [],
  },
  workflow: {
    schema_version: 1,
    diagram_type: 'workflow',
    meta: { title: 'Legend workflow', viewBox: [720, 360] },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: [
      { id: 'ui', lane: 'main', col: 0, type: 'frontend', label: 'UI' },
      { id: 'agent', lane: 'main', col: 2, type: 'backend', label: 'Agent' },
    ],
    edges: [],
  },
  sequence: {
    schema_version: 1,
    diagram_type: 'sequence',
    meta: { title: 'Legend sequence', viewBox: [720, 560] },
    participants: [
      { id: 'client', type: 'frontend', label: 'Client' },
      { id: 'api', type: 'backend', label: 'API' },
    ],
    messages: [
      { from: 'client', to: 'api', y: 220, label: 'request', variant: 'emphasis' },
      { from: 'api', to: 'client', y: 280, label: 'response', variant: 'return' },
    ],
  },
  dataflow: {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Default Flow Only' },
    stages: [{ label: 'Input' }, { label: 'Output' }],
    nodes: [
      { id: 'input', type: 'backend', label: 'Input', stage: 0, row: 0 },
      { id: 'output', type: 'backend', label: 'Output', stage: 1, row: 0 },
    ],
    flows: [
      { from: 'input', to: 'output', label: 'request', route: 'straight' },
    ],
  },
  lifecycle: {
    schema_version: 3,
    diagram_type: 'lifecycle',
    meta: { title: 'No Waiting or Failure' },
    mainPath: ['started', 'running', 'completed'],
    states: [
      { id: 'started', type: 'start', label: 'Started' },
      { id: 'running', type: 'active', label: 'Running' },
      { id: 'completed', type: 'success', label: 'Completed' },
    ],
    transitions: [
      { from: 'started', to: 'running' },
      { from: 'running', to: 'completed' },
    ],
  },
};

const CATALOGS = {
  architecture: ['frontend', 'backend', 'database', 'cloud', 'security', 'messagebus', 'external'],
  workflow: ['frontend', 'backend', 'security', 'messagebus', 'database', 'cloud', 'external'],
  sequence: ['emphasis', 'return', 'security', 'dashed', 'default'],
  dataflow: ['emphasis', 'security', 'dashed', 'database', 'default'],
  lifecycle: ['start', 'active', 'waiting', 'decision', 'success', 'failure', 'neutral', 'external'],
};

const AUTO_KINDS = {
  architecture: ['frontend', 'database'],
  workflow: ['frontend', 'backend'],
  sequence: ['emphasis', 'return'],
  dataflow: ['default'],
  lifecycle: ['start', 'active', 'success', 'final'],
};

// Structural entries a renderer appends after its kind catalog when the
// diagram draws the structure they explain (lifecycle final states).
const STRUCTURAL = { lifecycle: ['final'] };
const legendOrder = (type) => [...CATALOGS[type], ...(STRUCTURAL[type] || [])];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function withLegend(type, legend) {
  const doc = clone(FIXTURES[type]);
  if (legend !== undefined) doc.meta.legend = legend;
  return doc;
}

async function run(type, doc, command = 'render', env = {}) {
  const id = sequence++;
  const input = path.join(tmp, `${id}-${type}.json`);
  const output = path.join(tmp, `${id}-${type}.html`);
  const source = clone(doc);
  source.meta.output ??= `${type}.html`;
  fs.writeFileSync(input, JSON.stringify(source));
  const args = command === 'render'
    ? ['render', type, input, output]
    : command === 'deliver'
      ? ['deliver', type, input, output, '--json']
      : ['validate', type, input, command === 'layout' ? '--layout-json' : '--json'];
  const result = await runFast(args, { env: { ...process.env, ...env } });
  return {
    ...result,
    html: result.status === 0 && command === 'render' ? fs.readFileSync(output, 'utf8') : '',
  };
}

async function render(type, doc) {
  const result = await run(type, doc);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.html;
}

function canonicalSvg(html) {
  return html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';
}

function attrValues(source, attribute) {
  const pattern = new RegExp(`${attribute}="([^"]+)"`, 'g');
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

function legendKinds(html) {
  return attrValues(canonicalSvg(html), 'data-legend-semantic-kind');
}

async function validateFailure(type, doc) {
  const result = await run(type, doc, 'validate');
  assert.notEqual(result.status, 0, `expected ${type} validation to fail`);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, false);
  return payload;
}

test('public typed renderers default to auto and expose only authored semantic kinds', async () => {
  for (const type of Object.keys(FIXTURES)) {
    const html = await render(type, FIXTURES[type]);
    assert.deepEqual(legendKinds(html), AUTO_KINDS[type], type);
  }
});

test('Dataflow database node facts are interactive while flow variants stay visual-only', async () => {
  const withDatabase = clone(FIXTURES.dataflow);
  withDatabase.nodes[1].type = 'database';
  const databaseSvg = canonicalSvg(await render('dataflow', withDatabase));
  assert.deepEqual(attrValues(databaseSvg, 'data-legend-semantic-kind'), ['database', 'default']);
  assert.deepEqual(attrValues(databaseSvg, 'data-legend-kind'), ['database']);
  assert.equal((databaseSvg.match(/data-legend-bridge=""/g) || []).length, 1);
  assert.ok(attrValues(databaseSvg, 'data-node-kind').includes('database'));

  const forcedWithoutFact = canonicalSvg(await render('dataflow', withLegend('dataflow', {
    entries: { database: { visible: true } },
  })));
  assert.deepEqual(attrValues(forcedWithoutFact, 'data-legend-semantic-kind'), ['database', 'default']);
  assert.deepEqual(attrValues(forcedWithoutFact, 'data-legend-kind'), []);
  assert.doesNotMatch(forcedWithoutFact, /data-legend-bridge/);
});

test('Issue #52 dataflow and lifecycle reproductions publish truthful default legends', async () => {
  const dataflow = canonicalSvg(await render('dataflow', FIXTURES.dataflow));
  assert.deepEqual(attrValues(dataflow, 'data-legend-semantic-kind'), ['default']);
  assert.doesNotMatch(dataflow, /policy gate|async event|primary data|data store/i);
  assert.doesNotMatch(dataflow, /data-legend-bridge|data-legend-kind=/);

  const lifecycle = canonicalSvg(await render('lifecycle', FIXTURES.lifecycle));
  const lifecycleLegend = lifecycle.slice(lifecycle.indexOf('<!-- Legend -->'));
  assert.deepEqual(attrValues(lifecycleLegend, 'data-legend-semantic-kind'), ['start', 'active', 'success', 'final']);
  assert.doesNotMatch(lifecycleLegend, /waiting|failure \/ exit/i);
  assert.deepEqual(attrValues(lifecycleLegend, 'data-legend-kind'), ['start', 'active', 'success']);
});

test('all mode follows each renderer-owned stable catalog order', async () => {
  for (const type of Object.keys(FIXTURES)) {
    const html = await render(type, withLegend(type, { mode: 'all' }));
    assert.deepEqual(legendKinds(html), legendOrder(type), type);
  }
});

test('hidden mode removes the complete legend and overrides visible true', async () => {
  for (const type of Object.keys(FIXTURES)) {
    const forcedKind = CATALOGS[type].at(-1);
    const html = await render(type, withLegend(type, {
      mode: 'hidden',
      entries: { [forcedKind]: { label: 'Must stay hidden', visible: true } },
    }));
    const svg = canonicalSvg(html);
    assert.doesNotMatch(svg, />Legend</);
    assert.doesNotMatch(svg, /data-legend(?:-semantic-kind|-kind|-bridge)?=/);
    assert.doesNotMatch(svg, /Must stay hidden/);
  }
});

test('visibility overrides apply after auto/all and empty legends leave no chrome', async () => {
  const cases = {
    architecture: { hidden: 'frontend', forced: 'external' },
    workflow: { hidden: 'frontend', forced: 'security' },
    sequence: { hidden: 'emphasis', forced: 'dashed' },
    dataflow: { hidden: 'default', forced: 'database' },
    lifecycle: { hidden: 'active', forced: 'waiting' },
  };
  for (const [type, kinds] of Object.entries(cases)) {
    const html = await render(type, withLegend(type, {
      entries: {
        [kinds.hidden]: { visible: false },
        [kinds.forced]: { visible: true },
      },
    }));
    const expected = AUTO_KINDS[type]
      .filter((kind) => kind !== kinds.hidden)
      .concat(kinds.forced)
      .sort((left, right) => legendOrder(type).indexOf(left) - legendOrder(type).indexOf(right));
    assert.deepEqual(legendKinds(html), expected, type);
  }

  const allMinusSecurity = await render('sequence', withLegend('sequence', {
    mode: 'all',
    entries: { security: { visible: false } },
  }));
  assert.deepEqual(
    legendKinds(allMinusSecurity),
    CATALOGS.sequence.filter((kind) => kind !== 'security'),
  );

  for (const type of Object.keys(FIXTURES)) {
    const entries = Object.fromEntries(AUTO_KINDS[type]
      .filter((kind) => !(STRUCTURAL[type] || []).includes(kind)).map((kind) => [kind, { visible: false }]));
    const empty = canonicalSvg(await render(type, withLegend(type, { entries })));
    assert.doesNotMatch(empty, />Legend</, type);
    assert.doesNotMatch(empty, /data-legend/, type);
  }

  // An explicit visible: true keeps the lifecycle final key even when it is the only entry left.
  const onlyFinal = Object.fromEntries(AUTO_KINDS.lifecycle
    .filter((kind) => kind !== 'final').map((kind) => [kind, { visible: false }]));
  onlyFinal.final = { visible: true };
  const finalOnly = canonicalSvg(await render('lifecycle', withLegend('lifecycle', { entries: onlyFinal })));
  assert.match(finalOnly, />Legend</);
  assert.deepEqual(attrValues(finalOnly.slice(finalOnly.indexOf('<!-- Legend -->')), 'data-legend-semantic-kind'), ['final']);
});

test('label overrides round-trip through all five public renderers', async () => {
  for (const type of Object.keys(FIXTURES)) {
    const kind = AUTO_KINDS[type][0];
    const label = `Custom ${type} label`;
    const svg = canonicalSvg(await render(type, withLegend(type, {
      entries: { [kind]: { label } },
    })));
    assert.match(svg, new RegExp(`data-legend-semantic-kind="${kind}"`), type);
    assert.match(svg, new RegExp(`>${label}<`), type);
    if (['architecture', 'workflow', 'lifecycle'].includes(type)) {
      assert.match(svg, new RegExp(`data-legend-kind="${kind}"[^>]+data-legend-label="${label}"`), type);
    } else {
      assert.doesNotMatch(svg, /data-legend-kind=/, type);
    }
  }
});

test('label overrides preserve stable kinds and exact Semantic Legend boundaries', async () => {
  const architecture = await render('architecture', withLegend('architecture', {
    entries: {
      frontend: { label: 'Reader <UI> & "ops"' },
      external: { label: 'Future integration', visible: true },
    },
  }));
  const svg = canonicalSvg(architecture);
  const baselineSvg = canonicalSvg(await render('architecture', FIXTURES.architecture));
  assert.deepEqual(attrValues(svg, 'data-node-id'), attrValues(baselineSvg, 'data-node-id'));
  assert.deepEqual(attrValues(svg, 'data-node-kind'), attrValues(baselineSvg, 'data-node-kind'));
  assert.deepEqual(attrValues(svg, 'data-edge-from'), attrValues(baselineSvg, 'data-edge-from'));
  assert.match(svg, />Reader &lt;UI&gt; &amp; &quot;ops&quot;</);
  assert.doesNotMatch(svg, /<UI>/);
  assert.match(svg, />Future integration</);
  assert.deepEqual(attrValues(svg, 'data-legend-semantic-kind'), ['frontend', 'database', 'external']);
  assert.deepEqual(attrValues(svg, 'data-legend-kind'), ['frontend', 'database']);
  assert.match(svg, /data-legend-kind="frontend"[^>]+data-legend-label="Reader &lt;UI&gt; &amp; &quot;ops&quot;"/);
  assert.match(architecture, /Archify\.legendPreview\s*=/);
  assert.match(architecture, /el\.removeAttribute\('data-legend-label'\)/);

  for (const type of ['sequence', 'dataflow']) {
    const kind = type === 'sequence' ? 'emphasis' : 'default';
    const html = canonicalSvg(await render(type, withLegend(type, {
      entries: { [kind]: { label: 'Visible only' } },
    })));
    assert.match(html, />Visible only</);
    assert.doesNotMatch(html, /data-legend-bridge|data-legend-kind=/);
  }
});

test('strict per-renderer schemas reject malformed legend contracts with path-prefixed errors', async () => {
  const known = {
    architecture: 'frontend', workflow: 'frontend', sequence: 'default', dataflow: 'default', lifecycle: 'start',
  };
  const cases = [
    [{ entries: { unknown_kind: { visible: true } } }, '/meta/legend/entries'],
    [(type) => ({ entries: { [known[type]]: { label: '' } } }), '/meta/legend/entries/'],
    [(type) => ({ entries: { [known[type]]: { visible: 'yes' } } }), '/meta/legend/entries/'],
    [(type) => ({ entries: { [known[type]]: { color: '#fff' } } }), '/meta/legend/entries/'],
    [{ mode: 'auto', extra: true }, '/meta/legend'],
  ];
  for (const type of Object.keys(FIXTURES)) {
    const failure = await validateFailure(type, withLegend(type, { mode: 'sometimes' }));
    assert.ok(failure.diagnostics.some(({ subject }) => subject.path.startsWith('/meta/legend/mode')),
      `${type}: expected a diagnostic under /meta/legend/mode: ${JSON.stringify(failure.diagnostics)}`);
    for (const [legendOrFactory, pathPrefix] of cases) {
      const legend = typeof legendOrFactory === 'function' ? legendOrFactory(type) : legendOrFactory;
      assert.throws(() => withIsolatedDiagnosticRecording(() => validateSchema(type, withLegend(type, legend))),
        error => {
          const diagnostics = error.archifyDiagnostics;
          assert.ok(diagnostics?.some(({ subject }) => subject.path.startsWith(pathPrefix)),
            `${type}: expected a diagnostic under ${pathPrefix}: ${JSON.stringify(diagnostics)}`);
          return true;
        });
    }
  }
});

test('measured legends fail explicitly instead of wrapping into diagram content', async () => {
  const label = '界'.repeat(40);
  const entries = Object.fromEntries(CATALOGS.workflow.map((kind) => [kind, { label }]));
  const failure = await validateFailure('workflow', withLegend('workflow', { mode: 'all', entries }));
  const diagnostic = failure.diagnostics.find((entry) => entry.code === 'legend/vertical-overflow');
  assert.ok(diagnostic, JSON.stringify(failure.diagnostics));
  assert.equal(diagnostic.subject.path, '/meta/legend');
  assert.ok(diagnostic.evidence.rowCount > 1);

  const routedEntries = Object.fromEntries(CATALOGS.architecture.map((kind) => [
    kind,
    { label: `Long ${kind} convention` },
  ]));
  const routed = withLegend('architecture', { mode: 'all', entries: routedEntries });
  routed.connections = [{
    from: 'ui',
    to: 'store',
    label: 'bottom route',
    fromSide: 'bottom',
    toSide: 'bottom',
    via: [[120, 382], [360, 382]],
    labelAt: [240, 370],
  }];
  const renderFailure = await run('architecture', routed);
  assert.notEqual(renderFailure.status, 0);
  assert.match(renderFailure.stderr, /legend\/content-overlap/);
  assert.equal(renderFailure.html, '');
  const issue = failedDiagnostic(await validateFailure('architecture', routed), 'legend/content-overlap');
  const repair = issue.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-viewbox-size');
  const [heightEdit] = repair.changes;
  assert.equal(heightEdit.path, '/meta/viewBox');
  assert.equal(heightEdit.value[0], routed.meta.viewBox[0]);
  assert.ok(heightEdit.value[1] > routed.meta.viewBox[1]);
  routed.meta.viewBox = heightEdit.value;
  assert.match(await render('architecture', routed), / data-legend=""/);
});

test('explicit Architecture viewBox rejects legend title rectangles that overlap content', async () => {
  const doc = clone(FIXTURES.architecture);
  doc.meta.viewBox = [320, 320];
  doc.meta.legend = { mode: 'auto' };
  doc.components = [
    { id: 'ui', type: 'frontend', label: 'UI', pos: [40, 216], size: [120, 60] },
  ];
  const failure = await validateFailure('architecture', doc);
  const diagnostic = failure.diagnostics.find((entry) => entry.code === 'legend/vertical-overflow');
  assert.ok(diagnostic, JSON.stringify(failure.diagnostics));
  assert.equal(diagnostic.subject.path, '/meta/legend');
  assert.ok(diagnostic.evidence.requiredTopY < diagnostic.evidence.availableTopY);
});

test('a single unfit label fails with a path-specific width diagnostic', async () => {
  const failure = await validateFailure('architecture', withLegend('architecture', {
    entries: { frontend: { label: '界'.repeat(80) } },
  }));
  const diagnostic = failure.diagnostics.find((entry) => entry.code === 'legend/label-too-wide');
  assert.ok(diagnostic, JSON.stringify(failure.diagnostics));
  assert.equal(diagnostic.subject.path, '/meta/legend/entries/frontend/label');
  assert.ok(diagnostic.evidence.measuredWidthPx > diagnostic.evidence.availableWidthPx);
});

test('measured legend rows share baselines and stay within the viewBox for localized labels', async () => {
  const doc = withLegend('lifecycle', {
    mode: 'all',
    entries: {
      start: { label: '开始 / Start of the complete lifecycle' },
      active: { label: '正在执行 active processing' },
      waiting: { label: '等待人工输入' },
      decision: { label: 'Decision gate with deterministic wrapping' },
      success: { label: '成功完成' },
      failure: { label: 'Failure / 失败' },
      neutral: { label: 'Neutral state' },
      external: { label: 'External system' },
    },
  });
  const svg = canonicalSvg(await render('lifecycle', doc));
  const viewBox = attrValues(svg.match(/<svg\b[^>]*>/)?.[0] || '', 'viewBox')[0].split(/\s+/).map(Number);
  const tags = [...svg.matchAll(/<g\b[^>]*data-legend-semantic-kind="[^"]+"[^>]*>/g)].map((match) => match[0]);
  assert.equal(tags.length, legendOrder('lifecycle').length);
  const boxes = tags.map((tag) => ({
    x: Number(attrValues(tag, 'data-legend-x')[0]),
    y: Number(attrValues(tag, 'data-legend-baseline')[0]),
    width: Number(attrValues(tag, 'data-legend-width')[0]),
  }));
  assert.ok(boxes.every((box) => Number.isFinite(box.x) && Number.isFinite(box.y) && Number.isFinite(box.width)));
  assert.ok(boxes.every((box) => box.x >= 0 && box.x + box.width <= viewBox[2]));
  const rows = new Map();
  for (const box of boxes) rows.set(box.y, [...(rows.get(box.y) || []), box]);
  for (const row of rows.values()) {
    const sorted = [...row].sort((left, right) => left.x - right.x);
    for (let index = 1; index < sorted.length; index += 1) {
      assert.ok(sorted[index - 1].x + sorted[index - 1].width <= sorted[index].x);
    }
  }
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

test('legend entries reserve the width of their rendered label font', async () => {
  const { renderLegend } = await import('../archify/renderers/shared/legend.mjs');
  const label = 'post-start-input-writer';
  const svg = renderLegend({
    entries: [{ kind: 'a', label }, { kind: 'b', label: 'next' }],
    layout: { x: 0, baselineY: 100, width: 2000, fontSize: 8 },
    renderSwatch: () => '<rect/>',
  });
  const [first, second] = [...svg.matchAll(/data-legend-x="([\d.]+)"/g)].map((match) => Number(match[1]));
  const fontSize = Number(svg.match(/<text x="[\d.]+" y="[\d.]+" class="t-muted" font-size="([\d.]+)"/)[1]);
  // Monospace label text advances 0.6em per ASCII character after the swatch.
  assert.ok(second - first >= 14 + 8 + label.length * fontSize * 0.6, JSON.stringify({ first, second, fontSize }));
});

test('a fixed Architecture canvas offers a measured height for a fractional legend shortage', async () => {
  const doc = withLegend('architecture', { mode: 'auto' });
  doc.meta.viewBox = [520, 320];
  doc.components = [{ id: 'policy', type: 'backend', label: 'Authorization policy', pos: [56, 218.5], size: [160, 58] }];
  for (const command of ['validate', 'layout', 'render']) {
    const result = await run('architecture', doc, command, { ARCHIFY_DIAGNOSTIC_FORMAT: 'json' });
    assert.equal(result.status, 1, command);
    const receipt = JSON.parse(command === 'render' ? result.stderr : result.stdout);
    const issue = failedDiagnostic(receipt, 'legend/vertical-overflow');
    const candidate = applyVerifiedRepair(doc, issue, 'architecture', 'optional-viewbox-size', [
      { op: 'replace', path: '/meta/viewBox', value: [520, 331] },
    ]);
    assert.match(await render('architecture', candidate), / data-legend=""/);
  }
});

test('an exact Architecture legend height must still fit after automatic layout reflows', async () => {
  const doc = withLegend('architecture', { mode: 'auto' });
  doc.meta.viewBox = [400, 240];
  doc.layout = { mode: 'auto' };
  doc.components = [
    { id: 'ui', type: 'frontend', label: 'UI', pos: [50, 80], size: [100, 60] },
    { id: 'api', type: 'backend', label: 'API', size: [100, 60] },
    { id: 'store', type: 'database', label: 'Store', size: [100, 60] },
  ];
  doc.connections = [{ from: 'ui', to: 'api' }, { from: 'api', to: 'store' }];
  const blocked = failedDiagnostic(await validateFailure('architecture', doc), 'legend/vertical-overflow');
  assert.equal(blocked.evidence.verifiedRepair, undefined);
  async function verifyExactRepairs() {
    const issue = failedDiagnostic(await validateFailure('architecture', doc), 'legend/vertical-overflow');
    const exactRepairs = issue.supportedFixes.flatMap(fix => {
      const proposed = fix.match(/set \/meta\/viewBox to (\[[\d, ]+\])/);
      return proposed ? [JSON.parse(proposed[1])] : [];
    });
    for (const viewBox of exactRepairs) {
      const result = await run('architecture', { ...doc, meta: { ...doc.meta, viewBox } }, 'validate');
      assert.equal(result.status, 0, result.stdout || result.stderr);
    }
    return exactRepairs;
  }
  await verifyExactRepairs();

  doc.meta.viewBox = [520, 240];
  doc.meta.quality_profile = 'showcase';
  doc.components[0].pos = [50, 148];
  assert.ok((await verifyExactRepairs()).length, 'a height that fits should still be offered in showcase');
});

test('an ERD grid legend grows in Standard and remeasures without a fixed canvas in Showcase', async (t) => {
  const validate = fastShowcase(t, 'erd');
  const doc = {
    meta: { viewBox: [480, 320], legend: { mode: 'all' } },
    layout: { mode: 'grid', origin: [32, 210] },
    entities: [{ id: 'purchase', label: 'Purchase', row: 0, col: 0, width: 120,
      attributes: [{ name: 'id', type: 'int', key: 'pk' }] }],
    relationships: [],
  };
  const standard = await validate(doc, 'standard');
  assert.deepEqual(standard.diagnostics.map(({ code }) => code), ['legend/vertical-overflow']);
  const [issue] = standard.diagnostics;
  assert.equal(issue.evidence.rowCount, 2);
  assert.ok(issue.supportedFixes.some(fix =>
    fix.startsWith('If the canvas height can change, ') && fix.includes('set /meta/viewBox to [480, 342]')));
  const grown = applyVerifiedRepair(doc, issue, 'erd', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [480, 342] },
  ]);
  const repaired = await validate(grown, 'standard');
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  assert.ok(repaired.composition.issues.some(({ code, severity }) =>
    code === 'composition/viewport-height' && severity === 'warning'));

  const strict = await validate(doc);
  assert.deepEqual(strict.diagnostics.map(({ code }) => code), ['legend/vertical-overflow']);
  const automatic = applyVerifiedRepair(doc, strict.diagnostics[0], 'erd', 'optional-viewbox-removal', [
    { op: 'remove', path: '/meta/viewBox' },
  ]);
  await diagramCheck(t, 'erd')(automatic, { legend: true });
});

test('a class legend height repair accounts for the fixed-width desktop Reader', async (t) => {
  const doc = {
    schema_version: 1, diagram_type: 'class',
    meta: { title: 'Purchase', viewBox: [480, 320], legend: { mode: 'all' }, quality_profile: 'showcase' },
    types: [{ id: 'purchase', label: 'Purchase', kind: 'class', pos: [48, 175],
      attributes: ['id', 'state', 'total'].map(name => ({ name, type: 'string' })) }],
    relationships: [],
  };
  const validate = fastShowcase(t, 'class');
  const issue = failedDiagnostic(await validate(doc, 'standard'), 'legend/vertical-overflow');
  const grown = applyVerifiedRepair(doc, issue, 'class', 'optional-viewbox-size', [
    { op: 'replace', path: '/meta/viewBox', value: [480, 355] },
  ]);
  const standard = await validate(grown, 'standard');
  assert.ok(standard.ok, JSON.stringify(standard.diagnostics));
  assert.ok(standard.composition.issues.some(({ code, severity }) =>
    code === 'composition/viewport-height' && severity === 'warning'));

  // A narrow canvas exceeds the Reader's height budget. A very wide one
  // stays within that budget but shrinks the member text below the floor.
  const check = diagramCheck(t, 'class');
  for (const width of [480, 2400]) {
    doc.meta.viewBox[0] = width;
    const issue = failedDiagnostic(await validateFailure('class', doc), 'legend/vertical-overflow');
    assert.match(issue.supportedFixes[0], /remove \/meta\/viewBox/);
    assert.ok(issue.supportedFixes.some(fix =>
      fix.startsWith('If the canvas dimensions can change, ') && fix.includes('remove /meta/viewBox')));
    const automatic = applyVerifiedRepair(doc, issue, 'class', 'optional-viewbox-removal', [
      { op: 'remove', path: '/meta/viewBox' },
    ]);
    await check(automatic, { legend: true });
  }
});

for (const type of ['class', 'erd']) {
  function pinnedRelationshipDiagram({ title, viewBox, positions: [first, second], relationship }) {
    const boxes = [
      { id: 'a', label: 'A', pos: first, width: 120 },
      { id: 'b', label: 'B', pos: second, width: 120 },
    ];
    return {
      schema_version: 1, diagram_type: type,
      meta: { title, viewBox, legend: { mode: 'all' }, quality_profile: 'showcase' },
      ...(type === 'class'
        ? { types: boxes.map(box => ({ ...box, kind: 'class' })) }
        : { entities: boxes.map(box => ({ ...box, attributes: [{ name: 'id', type: 'int', key: 'pk' }] })) }),
      relationships: [{
        from: 'a', to: 'b', ...relationship,
        ...(type === 'class' ? { kind: 'association' } : { fromCardinality: 'one', toCardinality: 'many' }),
      }],
    };
  }

  test(`a ${type} legend height repair verifies pinned routes against the automatic canvas`, async () => {
    const doc = pinnedRelationshipDiagram({
      title: 'Pinned association', viewBox: [380, 240], positions: [[32, 140], [220, 140]],
      relationship: { fromSide: 'bottom', toSide: 'bottom', via: [[92, 237], [280, 237]] },
    });
    const issue = failedDiagnostic(await validateFailure(type, doc), 'legend/vertical-overflow');
    assert.equal(issue.evidence.verifiedRepair, undefined);
    delete doc.meta.viewBox;
    failedDiagnostic(await validateFailure(type, doc), 'legend/content-overlap');
    assert.doesNotMatch(issue.supportedFixes.join('\n'), /remove \/meta\/viewBox/i);
  });

  test(`a ${type} legend collision grows the fixed canvas below a pinned route`, async (t) => {
    const doc = pinnedRelationshipDiagram({
      title: 'Pinned relationship route', viewBox: [680, 330], positions: [[40, 70], [280, 70]],
      relationship: { fromSide: 'bottom', toSide: 'bottom', via: [[100, 300], [340, 300]] },
    });
    const { diagnostics } = await validateFailure(type, doc);
    assert.deepEqual(diagnostics.map(({ code }) => code), ['legend/content-overlap']);
    for (const command of ['deliver', 'render']) {
      const result = await run(type, doc, command, { ARCHIFY_DIAGNOSTIC_FORMAT: 'json' });
      assert.equal(result.status, 1, result.stdout + result.stderr);
      const receipt = JSON.parse(command === 'render' ? result.stderr : result.stdout);
      assert.deepEqual(receipt.diagnostics, diagnostics, command);
    }
    const [issue] = diagnostics;
    const grown = applyVerifiedRepair(doc, issue, type, 'optional-viewbox-size', [
      { op: 'replace', path: '/meta/viewBox', value: [680, 376] },
    ]);
    await diagramCheck(t, type)(grown, { legend: true });
  });

  test(`a ${type} legend height repair preserves pinned labels on the canvas`, async () => {
    const doc = pinnedRelationshipDiagram({
      title: 'Pinned relationship label', viewBox: [540, 320], positions: [[40, 240], [260, 240]],
      relationship: { label: 'links', labelAt: [485, 160] },
    });
    const failure = await validateFailure(type, doc);
    assert.deepEqual(failure.diagnostics.map(({ code }) => code), ['legend/vertical-overflow']);
    assert.equal(failure.diagnostics[0].evidence.verifiedRepair, undefined);
    delete doc.meta.viewBox;
    assert.ok((await validateFailure(type, doc)).diagnostics.some(({ code }) => code === 'composition/label-canvas-containment'));
    assert.doesNotMatch(failure.diagnostics[0].supportedFixes.join('\n'), /remove \/meta\/viewBox/i);

    doc.meta.viewBox = [540, 320];
    doc.relationships[0].labelAt = [340, 160];
    const safeRepair = (await validateFailure(type, doc)).diagnostics.find(({ code }) => code === 'legend/vertical-overflow');
    assert.ok(safeRepair);
    assert.match(safeRepair.supportedFixes.join('\n'), /remove \/meta\/viewBox/i);
    const automatic = applyVerifiedRepair(doc, safeRepair, type, 'optional-viewbox-removal', [
      { op: 'remove', path: '/meta/viewBox' },
    ]);
    assert.equal((await run(type, automatic, 'validate')).status, 0);
  });

  test(`a ${type} legend repair withholds edits when an endpoint symbol clips the canvas`, async () => {
    const via = type === 'class' ? [[2, 97], [2, 257]] : [[2, 108], [2, 268]];
    const doc = pinnedRelationshipDiagram({
      title: 'Clipped endpoint symbol', viewBox: [480, 320], positions: [[10, 80], [10, 240]],
      relationship: {
        fromSide: 'left', toSide: 'left', via,
        ...(type === 'class'
          ? { kind: 'inheritance' }
          : { fromCardinality: 'zero-or-one', toCardinality: 'zero-or-many' }),
      },
    });
    const issue = failedDiagnostic(await validateFailure(type, doc), 'legend/vertical-overflow');
    assert.equal(issue.evidence.verifiedRepair, undefined);
  });
}

test('an ERD legend height repair preserves domain captions on the canvas', async () => {
  const tag = 'Accounts receivable and settlement reconciliation';
  const doc = {
    schema_version: 1, diagram_type: 'erd',
    meta: { title: 'Domain legend', viewBox: [480, 320], legend: { mode: 'all' }, quality_profile: 'showcase' },
    entities: [
      { id: 'accounts', label: 'Accounts', row: 0, col: 0, width: 120,
        tag,
        attributes: [{ name: 'id', type: 'int', key: 'pk' }] },
      { id: 'journal', label: 'Journal', pos: [32, 240], width: 120,
        attributes: [{ name: 'id', type: 'int', key: 'pk' }] },
    ],
    relationships: [],
  };
  const failure = await validateFailure('erd', doc);
  const overflow = failedDiagnostic(failure, 'legend/vertical-overflow');
  const automatic = applyVerifiedRepair(doc, overflow, 'erd', 'optional-viewbox-removal', [
    { op: 'remove', path: '/meta/viewBox' },
  ]);
  const svg = canonicalSvg(await render('erd', automatic));
  const band = svg.match(new RegExp(`<g\\b[^>]*data-domain-band="${tag}"[^>]*>[\\s\\S]*?<\\/g>`))?.[0];
  assert.ok(band, 'Expected the full domain band');
  assert.match(band, new RegExp(`<text\\b[^>]*data-domain-label=""[^>]*>${tag}<\\/text>`));

  const [left, top, canvasWidth, canvasHeight] = attrValues(svg.match(/<svg\b[^>]*>/)[0], 'viewBox')[0]
    .split(/\s+/).map(Number);
  for (const cssClass of ['c-lane er-band', 'er-band-pill']) {
    const rect = band.match(new RegExp(`<rect\\b[^>]*class="${cssClass}"[^>]*\\/>`))?.[0];
    assert.ok(rect, `Expected the ${cssClass} rectangle`);
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(attr => Number(attrValues(rect, attr)[0]));
    assert.ok(width > 0 && height > 0, rect);
    assert.ok(x >= left && y >= top && x + width <= left + canvasWidth && y + height <= top + canvasHeight,
      `Domain artwork extends outside the viewBox: ${rect}`);
  }
  const validation = await run('erd', automatic, 'validate');
  assert.equal(validation.status, 0, validation.stderr || validation.stdout);

  doc.meta.viewBox = [2200, 320];
  doc.entities[0].tag = '客戶帳務資料'.repeat(30);
  const tooWide = await validateFailure('erd', doc);
  failedDiagnostic(tooWide, 'erd/domain-not-drawn');
  assert.ok(tooWide.diagnostics.every(({ evidence }) => evidence?.verifiedRepair?.kind !== 'optional-viewbox-removal'));
  delete doc.meta.viewBox;
  const clipped = failedDiagnostic(await validateFailure('erd', doc), 'erd/domain-not-drawn');
  assert.match(clipped.message, /exceeds the widest readable automatic canvas/);
});

test('fixed 720px English dataflow keeps all five legend entries on one row', async () => {
  const allKinds = ['emphasis', 'security', 'dashed', 'database', 'default'];
  const explicitDoc = {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Fixed 720 explicit', locale: 'en', viewBox: [720, 400], legend: { mode: 'all' } },
    stages: [{ label: 'Input' }, { label: 'Store' }],
    nodes: [
      { id: 'in', type: 'backend', label: 'In', stage: 0, row: 0 },
      { id: 'db', type: 'database', label: 'DB', stage: 1, row: 0 },
    ],
    flows: [{ from: 'in', to: 'db', label: 'sync', variant: 'dashed', route: 'straight' }],
  };
  assert.deepEqual(legendKinds(await render('dataflow', explicitDoc)), allKinds);

  const implicitDoc = {
    schema_version: 1,
    diagram_type: 'dataflow',
    meta: { title: 'Fixed 720 implicit', locale: 'en', viewBox: [720, 400] },
    stages: [{ label: 'Input' }, { label: 'Process' }, { label: 'Store' }],
    nodes: [
      { id: 'in0', type: 'backend', label: 'In A', stage: 0, row: 0 },
      { id: 'in1', type: 'backend', label: 'In B', stage: 0, row: 1 },
      { id: 'm0', type: 'backend', label: 'Mid A', stage: 1, row: 0 },
      { id: 'm1', type: 'backend', label: 'Mid B', stage: 1, row: 1 },
      { id: 'db', type: 'database', label: 'DB', stage: 2, row: 0 },
      { id: 'out', type: 'backend', label: 'Out', stage: 2, row: 1 },
    ],
    flows: [
      { from: 'in0', to: 'm0', label: 'p', variant: 'emphasis', route: 'straight' },
      { from: 'in1', to: 'm1', label: 's', variant: 'security', route: 'straight' },
      { from: 'm0', to: 'db', label: 'd', variant: 'dashed', route: 'straight' },
      { from: 'm1', to: 'out', label: 'n', route: 'straight' },
    ],
  };
  assert.deepEqual(legendKinds(await render('dataflow', implicitDoc)), allKinds);
});

test('static count badges stay on the right and reserve exact width for 1-, 2-, and 3-digit counts without leaking 11.5px', () => {
  const entries = [
    { kind: 'backend', label: 'Backend', staticCount: 9, interactive: false },
    { kind: 'cloud', label: 'Backend', staticCount: 10, interactive: false, roleLabel: true },
    { kind: 'database', label: 'Backend', staticCount: 100, interactive: false, roleLabel: true },
  ];
  const footprint = legendFootprint(entries, { width: 1200 });
  const [oneDigit, twoDigit, threeDigit] = footprint.measured;
  assert.equal(twoDigit.width - oneDigit.width, 4, '2-digit static count reserves 4px more than 1-digit');
  assert.equal(threeDigit.width - twoDigit.width, 5, '3-digit static count reserves 5px more than 2-digit');

  const svg = renderLegend({
    entries,
    locale: 'en',
    layout: { x: 40, baselineY: 80, width: 1200, minTitleY: 0 },
    renderSwatch: (entry) => `<rect x="${entry.x}" y="${entry.baseline - 9}" width="16" height="10" rx="2.5"/>`,
  });

  const entryMatches = [...svg.matchAll(/<g data-legend-semantic-kind="([^"]+)"[^>]*data-legend-x="([\d.]+)"[^>]*data-legend-width="([\d.]+)">([\s\S]*?)<\/g>\s*<\/g>/g)];
  assert.equal(entryMatches.length, 3);
  for (const [, kind, entryXStr, entryWStr, body] of entryMatches) {
    const entryX = Number(entryXStr);
    const entryW = Number(entryWStr);
    const textMatch = body.match(/<text x="([\d.]+)"[^>]*font-size="([\d.]+)"[^>]*>([^<]+)<\/text>/);
    const badgeRect = body.match(/data-legend-static-count="(\d+)"[^>]*><rect x="([\d.]+)"[^>]*width="([\d.]+)"/);
    assert.ok(textMatch && badgeRect, `${kind} renders both label and static count badge`);
    const labelX = Number(textMatch[1]);
    const fontSize = Number(textMatch[2]);
    const badgeX = Number(badgeRect[2]);
    const badgeW = Number(badgeRect[3]);
    assert.equal(fontSize, 10, `${kind} does not leak hardcoded dark-mode 11.5px into shared legend`);
    assert.ok(badgeX > labelX, `${kind} places its static count badge consistently to the right of the label`);
    assert.ok(badgeX + badgeW <= entryX + entryW, `${kind} badge right edge (${badgeX + badgeW}) fits within measured entry right edge (${entryX + entryW})`);
  }
});
