import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import { failedDiagnostic, fastShowcase } from './helpers/showcase-validation.mjs';
import { test } from 'node:test';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { compileTree } from '../archify/renderers/tree/render-tree.mjs';
import { compileWaterfall } from '../archify/renderers/waterfall/render-waterfall.mjs';
import { brandMarkFor, prepareDiagramBrandMarks } from '../archify/renderers/shared/brand-marks.mjs';
import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { rendererFailure, withIsolatedDiagnosticRecording } from '../archify/renderers/shared/diagnostics.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { applyRepairChanges, referenceCandidates, referenceProbe } from '../archify/renderers/shared/reference-repair.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'tree', 'render-tree.mjs');
const small = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'payment-platform.tree.json'), 'utf8'));
const large = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'archify-repository.tree.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

test('tree: a unique single-edit parent repair requires source confirmation and a passing scene', async t => {
  const draft = clone(small);
  draft.nodes[4].parent = 'ordres';
  const validate = fastShowcase(t, 'tree');
  const diagnostic = failedDiagnostic(await validate(draft), 'tree/missing-parent');
  assert.equal(diagnostic.subject.path, '/nodes/4/parent');
  assert.deepEqual(diagnostic.evidence.candidates, ['orders']);
  assert.equal(diagnostic.evidence.verifiedParentId, 'orders');
  assert.match(diagnostic.supportedFixes[0], /^If "orders" is the intended parent in the source hierarchy, /);
  const repair = diagnostic.evidence.verifiedRepair;
  assert.equal(repair.kind, 'source-confirmed-reference');
  assert.deepEqual(repair.changes, [{ op: 'replace', path: '/nodes/4/parent', value: 'orders' }]);
  assert.equal(draft.nodes[4].parent, 'ordres');
  applyRepairChanges(draft, repair.changes);
  assert.deepEqual(draft, small);
  assert.equal((await validate(draft)).ok, true);
});

test('tree: parent repairs withhold exact fixes for ties and invalid ancestor chains', () => {
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  for (const [knownParent, extra, typo, candidates] of [
    ['platform', [{ id: 'ordr', label: 'Order', parent: 'platform' }], 'ordrs', ['orders', 'ordr']],
    ['create_order', [], 'ordrs', []],
    ['undeclared', [], 'ordrs', []],
    ['platform', [{ id: 'orders', label: 'Duplicate', parent: 'platform' }], 'ordrs', []],
  ]) {
    const draft = clone(small);
    draft.nodes[1].parent = knownParent;
    draft.nodes[4].parent = typo;
    draft.nodes.push(...extra);
    assert.throws(() => compileTree(draft, { template }), error => {
      const diagnostic = error.archifyDiagnostics.find(item => item.subject.path === '/nodes/4/parent');
      assert.deepEqual(diagnostic.evidence.candidates, candidates);
      assert.equal(diagnostic.evidence.verifiedParentId, undefined);
      assert.equal(diagnostic.evidence.verifiedRepair, undefined);
      assert.doesNotMatch(diagnostic.supportedFixes.join(' '), /(?:set|remove) \/nodes\/4\/parent/);
      return true;
    });
  }
});

test('tree: a transposition and an insertion are ambiguous even when both repaired trees pass', async t => {
  const validate = fastShowcase(t, 'tree');
  const draft = { nodes: [
    { id: 'root', label: 'Customers' },
    { id: 'ab', label: 'Accounts', parent: 'root' },
    { id: 'bax', label: 'Billing', parent: 'root' },
    { id: 'leaf', label: 'Leaf', parent: 'ba' },
  ] };
  const issue = failedDiagnostic(await validate(draft), 'tree/missing-parent');
  assert.deepEqual(issue.evidence.candidates, ['ab', 'bax']);
  assert.equal(issue.evidence.verifiedParentId, undefined);
  assert.doesNotMatch(issue.supportedFixes.join(' '), /set \/nodes/);
  for (const parent of issue.evidence.candidates) {
    draft.nodes[3].parent = parent;
    assert.equal((await validate(draft)).ok, true);
  }
});

test('tree: a self-parent candidate does not hide a valid spelling repair', async t => {
  const validate = fastShowcase(t, 'tree');
  for (const [root, child, typo] of [['team', 'tear', 'teal'], ['cat', 'cot', 'cut']]) {
    const diagram = { nodes: [{ id: root, label: root }, { id: child, label: child, parent: typo }] };
    const issue = failedDiagnostic(await validate(diagram), 'tree/missing-parent');
    assert.deepEqual(issue.evidence.candidates, [root]);
    assert.equal(issue.evidence.verifiedParentId, root);
    assert.ok(issue.supportedFixes[0].includes(`set /nodes/1/parent to "${root}"`));
    diagram.nodes[1].parent = root;
    assert.equal((await validate(diagram)).ok, true);
  }
});

test('waterfall: a transposed parent can be verified against the full trace', () => {
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  const draft = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'checkout-request.waterfall.json'), 'utf8'));
  draft.spans[1].parent = 'requset';
  assert.throws(() => compileWaterfall(draft, { template }), error => {
    const issue = error.archifyDiagnostics.find(({ code }) => code === 'waterfall/missing-parent');
    assert.deepEqual(issue.evidence.candidates, ['request']);
    assert.equal(issue.evidence.verifiedParentId, 'request');
    return true;
  });
});

test('reference probes share four attempts across edit paths and preserve resolved brand marks', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'Brand probe', output: 'brand.html' },
    components: [
      { id: 'github', type: 'external', label: 'GitHub', brand: 'github', pos: [40, 40] },
      { id: 'api', type: 'backend', label: 'API', pos: [300, 40] },
    ],
    connections: [{ from: 'githbu', to: 'api' }],
    boundaries: [{ kind: 'region', label: 'Service', wraps: ['aip'] }],
  };
  await prepareDiagramBrandMarks('architecture', diagram);
  const mark = brandMarkFor(diagram.components[0]);
  assert.ok(mark);
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  let attempts = 0;
  const compile = (candidate, options) => {
    attempts++;
    assert.equal(options.discoverFixes, false);
    assert.equal(brandMarkFor(candidate.components[0]), mark);
    assert.ok(candidate.connections[0].from === 'github' || candidate.boundaries[0].wraps[0] === 'api');
    throw Object.assign(new Error('The other reference is still unresolved'), { archifyDiagnostics: [{}] });
  };
  const verify = referenceProbe(diagram, 'connections', compile, { template });
  const editWrap = (candidate, id) => { candidate.boundaries[0].wraps[0] = id; };
  for (let index = 0; index < 3; index++) {
    assert.equal(verify(['github'], 0, 'from'), false);
    assert.equal(verify('api', editWrap), false);
  }
  assert.equal(attempts, 4);
  assert.equal(diagram.connections[0].from, 'githbu');
  assert.equal(diagram.boundaries[0].wraps[0], 'aip');

  const oversized = { ...diagram, connections: Array(199).fill(diagram.connections[0]) };
  assert.equal(referenceProbe(oversized, 'connections', compile, { template })(['github'], 0, 'from'), false);
  assert.equal(attempts, 4);
});

test('tree: scene probes reject showcase viewport overflow and isolate failures from the original diagnostic', () => {
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  const draft = clone(small);
  draft.meta.viewBox = [1100, 1000];
  const svg = compileTree(draft).renderSvg();
  const checked = checkRenderOutputHtml(renderDiagramHtml({ template, diagramType: 'tree', meta: draft.meta, svg }));
  assert.equal(checked.ok, true);
  assert.ok(checked.composition.metrics.viewportHeightIssues > 0);
  draft.nodes[4].parent = 'ordrs';
  for (const [qualityProfile, verified] of [['showcase', undefined], ['standard', 'orders']]) {
    assert.throws(() => compileTree(draft, { template, qualityProfile }), error => {
      assert.equal(error.archifyDiagnostics[0].evidence.verifiedParentId, verified);
      return true;
    });
  }
  draft.meta.viewBox = [220, 150];
  const before = JSON.stringify(draft);
  withIsolatedDiagnosticRecording(() => {
    assert.throws(() => compileTree(draft, { template }), error => {
      const { diagnostics } = rendererFailure(error);
      assert.deepEqual(diagnostics.map(item => item.code), ['tree/missing-parent']);
      assert.deepEqual(diagnostics[0].evidence.candidates, ['orders']);
      assert.equal(diagnostics[0].evidence.verifiedParentId, undefined);
      return true;
    });
  }, { capture: true });
  assert.equal(JSON.stringify(draft), before);
});

test('tree: large invalid hierarchies report missing parents without searching for likely fixes', () => {
  const draft = { ...small, nodes: [
    { id: 'root', label: 'Root' },
    ...Array.from({ length: 7999 }, (_, index) => ({ id: `child-${index}`, label: 'Child', parent: 'rot' })),
  ] };
  assert.throws(() => compileTree(draft), error => {
    assert.equal(error.archifyDiagnostics.length, 7999);
    for (const diagnostic of error.archifyDiagnostics) {
      assert.equal(diagnostic.code, 'tree/missing-parent');
      assert.deepEqual(diagnostic.evidence.candidates, []);
    }
    return true;
  });
});

test('reference spelling matches scan declared IDs once for repeated missing references', () => {
  const ids = new Set(['root', ...Array.from({ length: 190 }, (_, index) => `child-${index}`)]);
  let scans = 0;
  ids.keys = () => {
    scans++;
    return ids.values();
  };
  const candidates = referenceCandidates(ids, 191);
  for (let index = 0; index < 190; index++) assert.deepEqual(candidates('rot'), ['root']);
  assert.equal(scans, 1);
  assert.deepEqual(referenceCandidates(ids, 201)('rot'), []);
  assert.equal(scans, 1);
});

async function run(diagram, extra = [], timeout) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-tree-'));
  const input = path.join(directory, 'candidate.tree.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const result = timeout === undefined
    ? await runRendererInProcess([renderer, input, output, ...extra], { cwd: directory })
    : spawnSync(process.execPath, [renderer, input, output, ...extra], { cwd: directory, encoding: 'utf8', timeout });
  return { ...result, output };
}

const layoutOf = async (diagram) => {
  const result = await run(diagram, ['--layout-json']);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [name, diagram] of [['small', small], ['large', large]]) {
  test(`tree: ${name} example renders and passes the showcase artifact checks`, async () => {
    const result = await run(diagram);
    assert.equal(result.status, 0, result.stderr);
    const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
    assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
    assert.equal(receipt.composition.summary.errors, 0);
    assert.equal(receipt.composition.summary.warnings, 0);
  });

  test(`tree: ${name} layout keeps generations aligned and nodes apart`, async () => {
    const report = await layoutOf(diagram);
    const byId = new Map(report.nodes.map((node) => [node.id, node]));
    const down = report.direction === 'down';
    for (const node of report.nodes) {
      for (const other of report.nodes) if (node.id < other.id) assert.ok(!overlap(node, other), `${node.id} overlaps ${other.id}`);
      if (!node.parent) continue;
      const parent = byId.get(node.parent);
      assert.equal(node.depth, parent.depth + 1);
      // Children lie strictly past their parent along the depth axis.
      assert.ok(down ? node.y >= parent.y + parent.height : node.x >= parent.x + parent.width, `${node.id} is not beyond ${parent.id}`);
    }
    // One generation shares one band edge: a row centre going down, a column
    // start going right. A stacked leaf list hangs below its parent instead.
    const bands = new Map();
    for (const node of report.nodes) {
      if (node.stacked) continue;
      const key = down ? Math.round(node.y + node.height / 2) : node.x;
      (bands.get(node.depth) || bands.set(node.depth, new Set()).get(node.depth)).add(key);
    }
    for (const [depth, keys] of bands) assert.equal(keys.size, 1, `generation ${depth} is not aligned`);
    // Every link starts at the shared parent stem and ends at its child.
    const stems = new Map();
    for (const edge of report.edges) {
      const [start, end] = [edge.points[0], edge.points.at(-1)];
      if (stems.has(edge.from)) assert.deepEqual(start, stems.get(edge.from));
      stems.set(edge.from, start);
      const parent = byId.get(edge.from);
      const child = byId.get(edge.to);
      if (down) {
        assert.equal(start[1], parent.y + parent.height);
        assert.ok(start[0] > parent.x && start[0] < parent.x + parent.width, `${edge.from} link leaves its own bottom edge`);
      } else assert.deepEqual(start, [parent.x + parent.width, parent.y + parent.height / 2]);
      assert.deepEqual(end, down && !child.stacked ? [child.x + child.width / 2, child.y] : [child.x, child.y + child.height / 2]);
    }
  });
}

test('tree: a straight middle child shares the exact parent stem with both siblings', () => {
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  const diagram = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Files' }, layout: { direction: 'right' },
    nodes: [{ id: 'root', label: 'Files' }, ...['api', 'lib', 'test'].map(id => ({ id, label: id, parent: 'root' }))],
  };
  const { edges, nodes } = compileTree(diagram, { template }).buildLayoutReport();
  const root = nodes.find(node => node.id === 'root');
  const origin = [root.x + root.width, root.y + root.height / 2];
  for (const edge of edges) assert.deepEqual(edge.points[0], origin);
  const middle = edges.find(edge => edge.to === 'lib');
  assert.equal(middle.points.length, 2);
  assert.equal(middle.points[1][1], origin[1]);
});

test('tree: an unbalanced tree places a parent over its own children only', async () => {
  const report = await layoutOf(small);
  const byId = new Map(report.nodes.map((node) => [node.id, node]));
  const center = (node) => node.x + node.width / 2;
  for (const parent of ['orders', 'payments', 'operations']) {
    const children = report.nodes.filter((node) => node.parent === parent);
    const expected = (center(children[0]) + center(children.at(-1))) / 2;
    assert.ok(Math.abs(center(byId.get(parent)) - expected) <= 1, parent);
  }
});

test('tree: three or more sibling leaves going down become one stacked list', async () => {
  const report = await layoutOf(large);
  const children = (id) => report.nodes.filter((node) => node.parent === id);
  const scripts = children('scripts');
  assert.ok(scripts.length >= 3 && scripts.every((node) => node.stacked));
  // One column, one width, in authored order.
  assert.equal(new Set(scripts.map((node) => node.x)).size, 1);
  assert.equal(new Set(scripts.map((node) => node.width)).size, 1);
  for (let index = 1; index < scripts.length; index += 1) assert.ok(scripts[index].y >= scripts[index - 1].y + scripts[index - 1].height);
  // Two leaves and every branch stay in the row layout.
  assert.ok((await layoutOf(small)).nodes.every((node) => !node.stacked));
  assert.ok(!report.nodes.find((node) => node.id === 'r_shared').stacked);
});

test('tree: a wide parent of a leaf stack and branch clears the preceding sibling', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Mixed branches' },
    layout: { direction: 'down', gapX: 16 },
    nodes: [
      { id: 'root', label: 'Root' },
      { id: 'prev', parent: 'root', label: 'Overview' },
      { id: 'mixed', parent: 'root', label: 'W'.repeat(44) },
      ...Array.from({ length: 3 }, (_, index) => ({ id: `entry${index}`, parent: 'mixed', label: `Entry ${index}` })),
      { id: 'branch', parent: 'mixed', label: 'Other records' },
      { id: 'child', parent: 'branch', label: 'Record' },
    ],
  };
  const report = await layoutOf(diagram);
  const [, prev, mixed] = report.nodes;
  assert.ok(mixed.x - (prev.x + prev.width) >= diagram.layout.gapX - 1,
    `preceding node ends at ${prev.x + prev.width}, mixed parent starts at ${mixed.x}`);
  assert.equal(report.nodes.filter(({ stacked }) => stacked).length, 3);
  assert.deepEqual(report.edges.map(({ from, to }) => ({ from, to })),
    diagram.nodes.slice(1).map(({ id, parent }) => ({ from: parent, to: id })));
});

test('tree: a deep rightward automatic layout can make context readable by tightening default gaps', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Review workflow' },
    layout: { direction: 'right' },
    nodes: [
      { id: 'root', label: 'Root' },
      ...Array.from({ length: 13 }, (_, index) => ({
        id: `step${index}`, parent: index ? `step${index - 1}` : 'root',
        label: `Review stage ${index + 1}`, sublabel: 'A context summary',
      })),
    ],
  };
  const automatic = await layoutOf(diagram);
  const explicit = await layoutOf({ ...diagram, layout: { ...diagram.layout, gapX: 48 } });
  const authored = await layoutOf({ ...diagram, meta: { ...diagram.meta, viewBox: [3000, 650] } });
  assert.deepEqual(authored.nodes, explicit.nodes, 'an authored canvas keeps the established default spacing');
  assert.ok(automatic.viewBox[0] < explicit.viewBox[0]);
  // An 11px context label must project to at least 6px in the 1346px desktop SVG.
  assert.ok(11 * 1346 / automatic.viewBox[0] >= 6);
  assert.deepEqual(automatic.nodes.map(({ id, y, width, height }) => ({ id, y, width, height })),
    explicit.nodes.map(({ id, y, width, height }) => ({ id, y, width, height })));
  for (let index = 1; index < automatic.nodes.length; index++) {
    const prior = automatic.nodes[index - 1], node = automatic.nodes[index];
    assert.ok(node.x - prior.x - prior.width >= 24);
  }
});

test('tree: a nine-edge rightward branch with 28 root leaves fits the legacy desktop reader', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Review workflow' },
    layout: { direction: 'right' },
    nodes: [
      { id: 'root', label: 'Root' },
      ...Array.from({ length: 9 }, (_, index) => ({
        id: `step${index}`, parent: index ? `step${index - 1}` : 'root',
        label: `Stage ${index + 1}`, sublabel: 'Context',
      })),
      ...Array.from({ length: 28 }, (_, index) => ({
        id: `leaf${index}`, parent: 'root', label: `Leaf ${index + 1}`,
      })),
    ],
  };
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
  assert.equal(receipt.composition.desktopReadability.budgetBasis, 'legacy-930');
  assert.equal(receipt.composition.desktopReadability.hardFloorMet, true);
  const { nodes } = await layoutOf(diagram);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (!node.parent) continue;
    const parent = byId.get(node.parent);
    assert.ok(node.x - parent.x - parent.width >= 24);
  }
  const explicit = await run({ ...diagram, layout: { ...diagram.layout, gapX: 48 } });
  assert.equal(explicit.status, 0, explicit.stderr);
  const original = checkRenderOutputHtml(fs.readFileSync(explicit.output, 'utf8'));
  assert.equal(original.composition.desktopReadability.hardFloorMet, false);
});

test('tree: an automatic downward tree reuses space across generations', async () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'tree',
    meta: { title: 'Dispatch outcomes', quality_profile: 'showcase' },
    layout: { direction: 'down', gapX: 34 },
    nodes: [
      { id: 'root', label: 'Dispatch' },
      { id: 'cancel', label: 'Cancel', parent: 'root' },
      { id: 'user', label: 'User canceled', parent: 'cancel' },
      { id: 'system', label: 'System canceled', parent: 'cancel' },
      { id: 'run', label: 'Run', parent: 'root' },
      { id: 'worker', label: 'Choose worker', parent: 'run' },
      { id: 'attempt', label: 'Run attempt', parent: 'worker' },
      { id: 'done', label: 'Done', parent: 'attempt' },
      { id: 'retry', label: 'Retry', parent: 'attempt' },
    ],
  };
  const report = await layoutOf(diagram);
  const authored = await layoutOf({ ...diagram, meta: { ...diagram.meta, viewBox: [1200, 900] } });
  const widthOf = ({ nodes }) => Math.max(...nodes.map(({ x, width }) => x + width)) - Math.min(...nodes.map(({ x }) => x));
  assert.ok(widthOf(report) < widthOf(authored), 'terminal branches should not reserve space on deeper rows');
  assert.deepEqual(report.nodes.map(({ id, parent, y, height }) => ({ id, parent, y, height })),
    authored.nodes.map(({ id, parent, y, height }) => ({ id, parent, y, height })));
  for (const row of [1, 2, 4]) {
    const rowNodes = report.nodes.filter(({ depth }) => depth === row);
    for (let index = 1; index < rowNodes.length; index++) {
      const previous = rowNodes[index - 1];
      assert.ok(rowNodes[index].x - (previous.x + previous.width) >= diagram.layout.gapX - 1);
    }
  }
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
  assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
  assert.equal(receipt.composition.summary.warnings, 0);
});

test('tree: tall rightward automatic layout starts with the root and preserves an authored canvas', async () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'tree',
    meta: { title: 'Repository structure' },
    layout: { direction: 'right', gapY: 26 },
    nodes: [
      { id: 'root', label: 'Repository' },
      ...Array.from({ length: 16 }, (_, index) => ({ id: 'module_' + index, label: 'Module ' + index, parent: 'root' })),
    ],
  };
  const report = await layoutOf(diagram);
  const [root, first] = report.nodes;
  assert.equal(report.direction, 'right');
  assert.ok(first.x > root.x + root.width);
  assert.ok(root.y + root.height <= report.nodes[2].y, 'root should appear beside the first child');
  assert.equal(report.nodes.length, diagram.nodes.length);
  assert.deepEqual(report.edges.map(({ from, to }) => ({ from, to })),
    diagram.nodes.slice(1).map(({ id, parent }) => ({ from: parent, to: id })));
  const compact = await layoutOf({ ...diagram, nodes: diagram.nodes.slice(0, 3) });
  const authored = await layoutOf({ ...diagram, meta: { ...diagram.meta, viewBox: [800, 1600] } });
  assert.deepEqual(authored.viewBox, [800, 1600]);
  const center = ({ y, height }) => y + height / 2;
  for (const layout of [compact, authored]) {
    assert.ok(Math.abs(center(layout.nodes[0]) - (center(layout.nodes[1]) + center(layout.nodes.at(-1))) / 2) <= 1);
  }
});

test('tree: every descendant and link carries its ancestors, and toggles count what they hide', async () => {
  const result = await run(small);
  const html = fs.readFileSync(result.output, 'utf8');
  assert.match(html, /data-node-id="card_payment"[^>]*data-tree-ancestors="payments platform"/);
  assert.match(html, /data-edge-from="payments" data-edge-to="card_payment"[^>]*data-tree-ancestors="payments platform"/);
  assert.match(html, /data-tree-toggle="platform" data-tree-count="9"/);
  assert.match(html, /data-tree-toggle="payments" data-tree-count="2"[^>]*aria-expanded="true" aria-label="Collapse Payments \(2 below\)"/);
  assert.doesNotMatch(html, /data-tree-toggle="card_payment"/);
});

test('tree: authored collapsed state is a Viewer default, not a removal from the SVG', async () => {
  const result = await run(large);
  const html = fs.readFileSync(result.output, 'utf8');
  assert.match(html, /data-tree-toggle="viewer"[^>]*data-tree-initially-collapsed=""/);
  assert.match(html, /data-node-id="v_tree"/);
  assert.doesNotMatch(html.match(/<svg\b[\s\S]*?<\/svg>/)[0], /data-tree-hidden=""/);
});

test('tree: automatic Showcase reflow shortens a tall fan and respects a pinned direction', async () => {
  const cwd = createScratchDirectory(path.join(os.tmpdir(), 'archify-tree-reflow-'));
  const diagram = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Files', quality_profile: 'showcase' },
    nodes: [{ id: 'root', label: 'Project' }, ...Array.from({ length: 6 }, (_, index) => ({
      id: 'dir' + index, label: 'Directory ' + index, parent: 'root',
    }))],
  };
  async function layoutOfDraft(layout) {
    fs.writeFileSync(path.join(cwd, 'tree.json'), JSON.stringify({ ...diagram, layout }));
    const result = await runRendererInProcess([renderer, 'tree.json', '--layout-json'], {
      cwd, env: { ...process.env, ARCHIFY_AUTOMATIC_REFLOW: '1' },
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  const automatic = await layoutOfDraft();
  const pinned = await layoutOfDraft({ direction: 'down' });
  assert.equal(pinned.direction, 'down');
  assert.ok(automatic.viewBox[1] < pinned.viewBox[1]);
  assert.deepEqual(automatic.edges.map(e => [e.from, e.to]), pinned.edges.map(e => [e.from, e.to]));
});

test('tree: inline and subprocess delivery recover the same CJK text on a fixed canvas', {
  skip: Object.hasOwn(process.env, 'ARCHIFY_CHROME') ? false : 'Set ARCHIFY_CHROME for measured glyph recovery',
}, async () => {
  const cwd = createScratchDirectory(path.join(os.tmpdir(), 'archify-tree-cjk-'));
  const label = '訂單處理'.repeat(4);
  const diagram = {
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Orders', output: 'tree.html', viewBox: [650, 300] },
    layout: { direction: 'right' },
    nodes: [{ id: 'root', label }, { id: 'child', label, parent: 'root' }],
  };
  // The conservative two-unit estimate cannot fit. Equality alone could
  // otherwise pass without either delivery exercising glyph recovery.
  assert.throws(() => compileTree(diagram), error => error.archifyDiagnostics?.[0].code === 'tree/canvas-overflow');
  fs.writeFileSync(path.join(cwd, 'tree.json'), JSON.stringify(diagram));
  const env = { ...process.env, ARCHIFY_CLI_SUBPROCESS: '0', NODE_OPTIONS: '', ARCHIFY_CHECK_MAX_BUFFER: '' };
  assert.ok(canInlineStage(renderer, env));
  const unavailable = await runRendererInProcess([renderer, 'tree.json', 'unmeasured.html'], {
    cwd, env: { ...env, ARCHIFY_CHROME: '' },
  });
  assert.equal(unavailable.status, 1);
  assert.match(unavailable.stderr, /tree\/canvas-overflow/);
  assert.ok(!fs.existsSync(path.join(cwd, 'unmeasured.html')));
  async function deliver(name, env) {
    const result = await runCliInProcess(['deliver', 'tree', 'tree.json', name, '--json'], { cwd, env });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return fs.readFileSync(path.join(cwd, name), 'utf8');
  }
  const inline = await deliver('inline.html', env);
  const child = await deliver('subprocess.html', { ...env, ARCHIFY_CLI_SUBPROCESS: '1' });
  assert.match(inline, /<svg viewBox="0 0 650 300"/);
  assert.equal(inline.split('>' + label + '</tspan>').length - 1, 2);
  assert.ok(inline === child, 'delivery must produce byte-identical HTML');
});

function sublabelLines(sublabel, width = 160, measureText) {
  const svg = compileTree({
    ...small, layout: { nodeW: width, nodeMaxW: width },
    nodes: [{ id: 'root', label: 'Source', sublabel }],
  }, { measureText }).renderSvg();
  const text = svg.match(/<text [^>]*tree-sublabel[^>]*>(.*?)<\/text>/)[1];
  return [...text.matchAll(/<tspan [^>]*>(.*?)<\/tspan>/g)].map(match => match[1]);
}

test('tree: unspaced Chinese sublabels keep the last word together within the measured width', () => {
  const text = '用户登录后发送消息';
  const lines = sublabelLines(text, 140);
  assert.equal(lines.join(''), text);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('消息'));
  const measureText = value => value.length * 1.5;
  assert.deepEqual(sublabelLines(text, 140, measureText), [text]);
  assert.equal(sublabelLines(text.repeat(2), 140, measureText).length, 2);
  assert.ok(sublabelLines('将启动请求交给生命周期管理器').some(line => line.includes('周期')));
  assert.ok(sublabelLines('下载预约数据réservation后保存', 140).some(line => line.includes('réservation')));
});

test('tree: long paths wrap at separators while preserving every segment', () => {
  for (const separator of ['/', '.', '·']) {
    const sublabel = ['packages', 'runtime', 'Serializers'].join(separator);
    const lines = sublabelLines(sublabel);
    assert.equal(lines.join(''), sublabel);
    assert.ok(lines.length > 1 && lines.slice(0, -1).every(line => line.endsWith(separator)), JSON.stringify(lines));
  }
  assert.deepEqual(sublabelLines('Supported formats .markdown'), ['Supported formats', '.markdown']);
  assert.deepEqual(sublabelLines('读取 src/renderers.mjs', 120), ['读取 src/', 'renderers.mjs']);
});

test('tree: use shared column width to keep sublabel tokens intact in two lines', () => {
  const svg = compileTree({
    ...small, layout: { direction: 'right' },
    nodes: [
      { id: 'root', label: 'Root' },
      { id: 'formats', parent: 'root', label: 'Formats', sublabel: 'Notebook / SVG / 证书 / 描述文件 / 字体' },
      { id: 'text', parent: 'root', label: 'Text', sublabel: '53 种语言 + 纯文本；diff / log' },
      { id: 'wide', parent: 'root', label: 'ApplicationConfiguration' },
    ],
  }).renderSvg();
  const sublabels = [...svg.matchAll(/<text [^>]*tree-sublabel[^>]*>(.*?)<\/text>/g)]
    .map(([, text]) => [...text.matchAll(/<tspan [^>]*>(.*?)<\/tspan>/g)].map(match => match[1]));
  assert.deepEqual(sublabels, [
    ['Notebook / SVG /', '证书 / 描述文件 / 字体'],
    ['53 种语言 +', '纯文本；diff / log'],
  ]);
});

test('tree: long labels wrap between words instead of overflowing', async () => {
  const diagram = clone(small);
  diagram.nodes.find((node) => node.id === 'refunds').label = 'Refund handling for partially captured multi-currency orders';
  const report = await layoutOf(diagram);
  const node = report.nodes.find((entry) => entry.id === 'refunds');
  assert.ok(node.lines > 1);
  assert.ok(node.width <= 220);
});

async function failure(mutate) {
  const diagram = clone(small);
  mutate(diagram);
  const result = await run(diagram);
  assert.notEqual(result.status, 0, 'renderer accepted an invalid tree');
  return result.stderr;
}

test('tree: structural errors are refused instead of inventing a hierarchy', async () => {
  assert.match(await failure((d) => { d.nodes[4].parent = 'missing'; }), /tree\/missing-parent/);
  assert.match(await failure((d) => { delete d.nodes[1].parent; }), /tree\/root-count/);
  assert.match(await failure((d) => { d.nodes[0].parent = 'orders'; }), /tree\/root-count/);
  const cycle = await failure((d) => {
    d.nodes.find((node) => node.id === 'orders').parent = 'create_order';
  });
  assert.match(cycle, /tree\/cycle/);
  assert.match(cycle, /"orders" -> "create_order" -> "orders"|"create_order" -> "orders" -> "create_order"/);
  assert.match(await failure((d) => { d.nodes[5].id = d.nodes[4].id; }), /tree\/duplicate-id/);
});

test('tree: authored canvas diagnostic carries one resize that fits all nodes at the existing width', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const diagram = {
    meta: { viewBox: [910, 240] },
    layout: { direction: 'right' },
    nodes: [
      { id: 'release', label: 'Release' },
      ...['dev', 'staging', 'production', 'history'].map((id) => ({ id, label: id, parent: 'release' })),
    ],
  };
  const diagnostic = failedDiagnostic(await validate(diagram), 'tree/canvas-overflow');
  assert.equal(diagnostic.subject.path, '/meta/viewBox');
  assert.ok(diagnostic.evidence.nodes.includes('history'));
  const repair = diagnostic.evidence.verifiedRepair;
  assert.deepEqual(repair, {
    kind: 'optional-viewbox-size', scope: 'complete-tree-compile',
    changes: [{ op: 'replace', path: '/meta/viewBox', value: [910, 298] }],
  });
  assert.ok(diagnostic.supportedFixes.some(fix => fix.startsWith('Set /meta/viewBox to [910,298]')));
  applyRepairChanges(diagram, repair.changes);
  assert.equal((await validate(diagram)).ok, true);
});

test('tree: canvas removal is verified when a containing resize is too tall for Showcase', async t => {
  const validate = fastShowcase(t, 'tree');
  const diagram = {
    schema_version: 1, diagram_type: 'tree',
    meta: { title: 'Tall release tree', output: 'tree.html', quality_profile: 'showcase', viewBox: [400, 240] },
    layout: { direction: 'right' },
    nodes: [{ id: 'release', label: 'Release' }, ...Array.from({ length: 14 }, (_, index) => ({
      id: `s${index}`, label: `Child ${index}`, parent: 'release',
    }))],
  };
  const issue = failedDiagnostic(await validate(diagram), 'tree/canvas-overflow');
  assert.deepEqual(issue.evidence.containingViewBox, [400, 888]);
  const repair = issue.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-viewbox-removal');
  assert.deepEqual(repair.changes, [{ op: 'remove', path: '/meta/viewBox' }]);
  const resized = { ...diagram, meta: { ...diagram.meta, viewBox: issue.evidence.containingViewBox } };
  const rendered = await run(resized);
  assert.equal(rendered.status, 0, rendered.stderr);
  const checked = checkRenderOutputHtml(fs.readFileSync(rendered.output, 'utf8'));
  assert.equal(checked.ok, true);
  assert.equal(checked.composition.metrics.viewportHeightIssues, 1);
  applyRepairChanges(diagram, repair.changes);
  assert.equal((await validate(diagram)).ok, true);
});

test('tree: authored canvas overflow with a change legend terminates at extreme gaps', async () => {
  const diagram = {
    schema_version: 1, diagram_type: 'tree',
    meta: { title: 'Extreme gap', output: 'tree.html', viewBox: [600, 300] },
    layout: { direction: 'down', gapY: 1e17 },
    nodes: [
      { id: 'root', label: 'Root' },
      { id: 'child', label: 'Child', parent: 'root', change: 'added' },
    ],
  };
  const result = await run(diagram, [], 10_000);
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /tree\/canvas-overflow/);
});

test('tree: width-only overflow preserves a fitting authored height', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const diagram = {
    meta: { viewBox: [320, 300] },
    layout: { direction: 'right', gapX: 146 },
    nodes: [
      { id: 'release', label: 'Release' },
      ...['dev', 'staging', 'production', 'history'].map(id => ({ id, label: id, parent: 'release' })),
    ],
  };
  const diagnostic = failedDiagnostic(await validate(diagram), 'tree/canvas-overflow');
  const proposed = diagnostic.supportedFixes.join(' ').match(/Set \/meta\/viewBox to (\[(\d+),\s*(\d+)\])/);
  assert.ok(proposed, JSON.stringify(diagnostic));
  const [, viewBox, suggestedWidth, suggestedHeight] = proposed;
  assert.ok(Number(suggestedWidth) > 320);
  assert.equal(Number(suggestedHeight), 300);
  diagram.meta.viewBox = JSON.parse(viewBox);
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('tree: height-only overflow preserves an authored width at the showcase readability limit', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const diagram = {
    meta: { viewBox: [2015, 240] },
    layout: { direction: 'right', gapX: 60 },
    nodes: [
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `step-${index}`, label: `Step ${index + 1}`, ...(index && { parent: `step-${index - 1}` }),
      })),
      ...['build', 'check', 'publish'].map(id => ({ id, label: id, parent: 'step-0' })),
    ],
  };
  const diagnostic = failedDiagnostic(await validate(diagram), 'tree/canvas-overflow');
  const box = diagnostic.supportedFixes.join(' ').match(/Set \/meta\/viewBox to (\[2015,\d+\])/);
  assert.ok(box, JSON.stringify(diagnostic));
  const proposed = JSON.parse(box[1]);
  assert.ok(proposed[1] > diagram.meta.viewBox[1]);
  diagram.meta.viewBox = proposed;
  const repaired = await validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('tree: an authored canvas accepts a visible root and cannot grow to recover a clipped root', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const wideLabel = 'W'.repeat(40);
  const nodes = [
    { id: 'root', label: wideLabel },
    { id: 'branch', parent: 'root', label: 'Branch' },
    ...['a', 'b', 'c'].map(id => ({ id, parent: 'branch', label: wideLabel })),
  ];
  const diagram = { meta: { viewBox: [320, 240] }, nodes };
  const issue = failedDiagnostic(await validate(diagram, 'standard'), 'tree/canvas-overflow');
  assert.ok(issue.evidence.nodes.includes('root'));
  const repair = issue.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-viewbox-removal');
  assert.deepEqual(repair.changes, [{ op: 'remove', path: '/meta/viewBox' }]);

  // The fixed placement centers the root over its narrower branch, at x = -63.
  diagram.meta.viewBox = [432, 513];
  const resized = failedDiagnostic(await validate(diagram, 'standard'), 'tree/canvas-overflow');
  assert.deepEqual(resized.evidence.nodes, ['root']);
  assert.equal(resized.evidence.containingViewBox, undefined);
  assert.ok(resized.supportedFixes.every(fix => !fix.startsWith('Set /meta/viewBox')));

  applyRepairChanges(diagram, repair.changes);
  assert.equal((await validate(diagram, 'standard')).ok, true);
  const automatic = await layoutOf({
    ...diagram, schema_version: 1, diagram_type: 'tree', meta: { title: 'Tree', output: 'tree.html' },
  });
  assert.ok(automatic.nodes.find(node => node.id === 'root').x >= 32);
  const [width, height] = automatic.viewBox;
  assert.ok(automatic.nodes.every(node => node.x >= 16 && node.y >= 16
    && node.x + node.width <= width - 16 && node.y + node.height <= height - 16));

  nodes[0].label = 'W'.repeat(16);
  const authored = { ...diagram, schema_version: 1, diagram_type: 'tree', meta: { title: 'Tree', output: 'tree.html', viewBox: [720, 560] } };
  const visible = await validate(authored, 'standard');
  assert.ok(visible.ok, JSON.stringify(visible.diagnostics));
  const { x } = (await layoutOf(authored)).nodes[0];
  assert.ok(x > 0 && x < 16, `root x: ${x}`);
});

test('tree: cycle diagnostic points into the cycle after entering from a descendant', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const receipt = await validate({ nodes: [
    { id: 'child', label: 'Child', parent: 'alpha' },
    { id: 'alpha', label: 'Alpha', parent: 'beta' },
    { id: 'beta', label: 'Beta', parent: 'alpha' },
    { id: 'root', label: 'Root' },
  ] });
  const diagnostic = failedDiagnostic(receipt, 'tree/cycle');
  assert.ok(['/nodes/1/parent', '/nodes/2/parent'].includes(diagnostic.subject.path));
  assert.deepEqual([...diagnostic.evidence.parentPaths].sort(), ['/nodes/1/parent', '/nodes/2/parent']);
});

test('Tree and Waterfall visit a 1024-declaration chain with bounded work', () => {
  const count = 1024;
  for (const [type, collection, compile] of [
    ['tree', 'nodes', compileTree], ['waterfall', 'spans', compileWaterfall],
  ]) {
    let parentReads = 0;
    const entries = Array.from({ length: count }, (_, index) => ({
      id: `n${index}`, label: `Node ${index}`, start: 0, duration: 10,
      get parent() {
        parentReads += 1;
        return `n${index === count - 1 ? count - 2 : index + 1}`;
      },
    }));
    if (type === 'tree') entries.push({ id: 'root', label: 'Root' });
    assert.throws(() => compile({ meta: { title: 'Long parent chain' }, [collection]: entries }, { discoverFixes: false }), error => {
      const [issue] = error.archifyDiagnostics;
      assert.equal(error.archifyDiagnostics.length, 1);
      assert.equal(issue.code, `${type}/cycle`);
      assert.deepEqual(issue.evidence.cycle, ['n1022', 'n1023']);
      assert.deepEqual(issue.evidence.parentPaths, [`/${collection}/1022/parent`, `/${collection}/1023/parent`]);
      assert.equal(issue.subject.path, issue.evidence.parentPaths[0]);
      return true;
    });
    assert.ok(parentReads < 12 * count, `${type} read parent fields ${parentReads} times for ${count} declarations`);
  }
});

test('tree: duplicate IDs do not produce a cycle diagnostic for a missing parent field', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const receipt = await validate({
    nodes: [{ id: 'a', label: 'A', parent: 'a' }, { id: 'a', label: 'A2' }],
  });
  assert.equal(failedDiagnostic(receipt, 'tree/duplicate-id').subject.path, '/nodes/1/id');
  assert.ok(!receipt.diagnostics.some(({ code }) => code === 'tree/cycle'), JSON.stringify(receipt.diagnostics));
});

test('tree: a duplicate ID does not hide an independent cycle', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const receipt = await validate({ nodes: [
    { id: 'root', label: 'Root' },
    { id: 'x', label: 'X', parent: 'root' },
    { id: 'x', label: 'X2', parent: 'root' },
    { id: 'a', label: 'A', parent: 'b' },
    { id: 'b', label: 'B', parent: 'a' },
  ] });
  assert.equal(failedDiagnostic(receipt, 'tree/duplicate-id').subject.path, '/nodes/2/id');
  const cycle = failedDiagnostic(receipt, 'tree/cycle');
  assert.deepEqual([...cycle.evidence.parentPaths].sort(), ['/nodes/3/parent', '/nodes/4/parent']);
});

test('tree: a wider authored canvas must keep text readable at the fixed desktop width', async (t) => {
  const validate = fastShowcase(t, 'tree');
  const diagram = {
    meta: { viewBox: [910, 240] },
    layout: { direction: 'right' },
    nodes: Array.from({ length: 12 }, (_, index) => ({
      id: `step-${index}`, label: `Step ${index + 1}`, ...(index && { parent: `step-${index - 1}` }),
    })),
  };
  const diagnostic = failedDiagnostic(await validate(diagram), 'tree/canvas-overflow');
  const repair = diagnostic.evidence.verifiedRepair;
  assert.equal(repair?.kind, 'optional-viewbox-removal');
  assert.deepEqual(repair.changes, [{ op: 'remove', path: '/meta/viewBox' }]);
  assert.match(diagnostic.supportedFixes[0], /^If the canvas dimensions can change, /);
  const resized = {
    ...diagram,
    meta: { viewBox: diagnostic.evidence.containingViewBox },
  };
  failedDiagnostic(await validate(resized), 'composition/desktop-readability');
  applyRepairChanges(diagram, repair.changes);
  const repaired = await validate(diagram);
  assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));

  diagram.layout.gapX = 240;
  diagram.meta.viewBox = [910, 240];
  const wideGap = failedDiagnostic(await validate(diagram), 'tree/canvas-overflow');
  assert.equal(wideGap.evidence.verifiedRepair, undefined);
  assert.deepEqual(wideGap.supportedFixes, []);
  assert.match(wideGap.message, /layout\.gapX/);
  failedDiagnostic(await validate({ ...diagram, meta: {} }), 'composition/desktop-readability');

  const standard = failedDiagnostic(await validate(diagram, 'standard'), 'tree/canvas-overflow');
  assert.ok(standard.supportedFixes.some(fix =>
    fix.startsWith(`Set /meta/viewBox to ${JSON.stringify(standard.evidence.containingViewBox)}`)));
  assert.ok(standard.supportedFixes.some(fix => fix.startsWith('Remove /meta/viewBox')));
  const resizedWideGap = { ...diagram, meta: { viewBox: standard.evidence.containingViewBox } };
  for (const candidate of [resizedWideGap, { ...diagram, meta: {} }]) {
    const repaired = await validate(candidate, 'standard');
    assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
    assert.ok(repaired.composition.issues.some(({ code, severity }) =>
      code === 'composition/desktop-readability' && severity === 'warning'));
  }

  delete diagram.meta.viewBox;
  failedDiagnostic(await validate(diagram), 'composition/desktop-readability');
});

test('tree: two unstacked children share one rounded branch and no edge arrowhead', async () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'tree',
    meta: { title: 'Two children' },
    layout: { direction: 'down' },
    nodes: [
      { id: 'root', label: 'Root' },
      { id: 'left', label: 'Left', parent: 'root' },
      { id: 'right', label: 'Right', parent: 'root' },
    ],
  };
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  const edges = [...html.matchAll(/<path\b[^>]*\btree-edge\b[^>]*>/g)].map((match) => match[0]);
  assert.equal(edges.length, 2);
  assert.equal([...html.matchAll(/<circle\b[^>]*\bdata-connector-junction="branch"[^>]*>/g)].length, 1);
  for (const edge of edges) {
    assert.match(edge, /\bd="[^"]*\bQ\b/);
    assert.equal(edge.includes('marker-start'), false);
  }
});

function tagAttr(tag, name) {
  return (tag.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1] ?? '';
}

function quadraticRadii(path) {
  const tokens = tagAttr(path, 'd').trim().split(/\s+/);
  const radii = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index] !== 'Q') continue;
    const radius = Math.hypot(Number(tokens[index + 3]) - Number(tokens[index + 1]), Number(tokens[index + 4]) - Number(tokens[index + 2]));
    radii.push(Math.round(radius * 100) / 100);
    index += 4;
  }
  return radii;
}

function treeEdges(html) {
  return [...html.matchAll(/<path\b[^>]*\btree-edge\b[^>]*>/g)].map((match) => match[0]);
}

function branchJunctions(html) {
  return [...html.matchAll(/<circle\b[^>]*\bdata-connector-junction="branch"[^>]*>/g)].map((match) => match[0]);
}

test('tree: a long arrival bend keeps a 12px corner and a short leg is not crushed', async () => {
  const payment = await run(small);
  assert.equal(payment.status, 0, payment.stderr);
  const paymentEdges = treeEdges(fs.readFileSync(payment.output, 'utf8'));
  const orders = paymentEdges.find((edge) => tagAttr(edge, 'data-edge-to') === 'orders');
  const ordersRadii = quadraticRadii(orders);
  assert.ok(ordersRadii.at(-1) > 11.5, `platform to orders arrival corner is ${ordersRadii.at(-1)}px`);

  const repository = await run(large);
  assert.equal(repository.status, 0, repository.stderr);
  const radii = treeEdges(fs.readFileSync(repository.output, 'utf8')).flatMap(quadraticRadii);
  assert.ok(Math.min(...radii) > 6, `shortest repository corner is ${Math.min(...radii)}px`);
});

test('tree: branch dots use edge keys and the ancestors shared by those edges', async () => {
  const result = await run(small);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  const edges = treeEdges(html);
  const edgeKeys = new Set(edges.map((edge) => tagAttr(edge, 'data-edge-key')));
  const dots = branchJunctions(html);
  assert.ok(dots.length >= 4);
  for (const dot of dots) {
    assert.equal(/\btree-edge-/.test(tagAttr(dot, 'class')), false, tagAttr(dot, 'class'));
    assert.match(dot, /stroke="var\(--mask\)"/);
    const keys = tagAttr(dot, 'data-junction-keys').split(' ').filter(Boolean);
    assert.ok(keys.every((key) => edgeKeys.has(key)), tagAttr(dot, 'data-junction-keys'));
    const chains = keys.map((key) => tagAttr(edges.find((edge) => tagAttr(edge, 'data-edge-key') === key), 'data-tree-ancestors').split(' ').filter(Boolean));
    const shared = chains[0].filter((id) => chains.every((chain) => chain.includes(id)));
    assert.equal(tagAttr(dot, 'data-tree-ancestors'), shared.join(' '));
  }
});

test('tree: a stacked leaf list draws no branch dot', async () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'tree',
    meta: { title: 'Stacked leaves' },
    layout: { direction: 'down' },
    nodes: [
      { id: 'root', label: 'Root' },
      { id: 'one', label: 'One', parent: 'root' },
      { id: 'two', label: 'Two', parent: 'root' },
      { id: 'three', label: 'Three', parent: 'root' },
    ],
  };
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  assert.equal(treeEdges(html).length, 3);
  assert.equal(branchJunctions(html).length, 0);
});

test('tree: one child draws no junction dot and no edge arrowhead', async () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'tree',
    meta: { title: 'One child' },
    layout: { direction: 'down' },
    nodes: [
      { id: 'root', label: 'Root' },
      { id: 'only', label: 'Only', parent: 'root' },
    ],
  };
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  const edges = [...html.matchAll(/<path\b[^>]*\btree-edge\b[^>]*>/g)].map((match) => match[0]);
  assert.equal(edges.length, 1);
  assert.equal([...html.matchAll(/<circle\b[^>]*\bdata-connector-junction=/g)].length, 0);
  assert.equal(edges[0].includes('marker-start'), false);
});

test('tree: wide sibling fans skip stacked junction discovery without cubic member copying', () => {
  const wideTree = (count, direction) => ({
    schema_version: 1,
    diagram_type: 'tree',
    meta: { title: 'Wide tree' },
    layout: { direction },
    nodes: [
      { id: 'root', label: 'Root' },
      ...Array.from({ length: count }, (_, index) => ({ id: `leaf${index}`, label: `Leaf ${index}`, parent: 'root' })),
    ],
  });
  const renderWide = (count, direction) => {
    const started = performance.now();
    const svg = compileTree(wideTree(count, direction), { discoverFixes: false }).renderSvg();
    return { svg, elapsed: performance.now() - started };
  };

  const down = renderWide(600, 'down');
  assert.ok(down.elapsed < 1000, `600 downward leaves took ${down.elapsed}ms`);
  assert.equal(branchJunctions(down.svg).length, 0);

  const right = renderWide(600, 'right');
  assert.ok(right.elapsed < 1500, `600 rightward leaves took ${right.elapsed}ms`);
  const dots = branchJunctions(right.svg);
  assert.ok(dots.length > 500, `rightward branch dots: ${dots.length}`);
  // The straight branch shares the parent's fractional baseline, so
  // every branch belongs to the first junction on the common stem.
  const keys = treeEdges(right.svg).map(edge => tagAttr(edge, 'data-edge-key'));
  assert.equal(keys.length, 600);
  const trunk = dots.map(dot => tagAttr(dot, 'data-junction-keys').split(' ').filter(Boolean))
    .reduce((largest, group) => group.length > largest.length ? group : largest);
  assert.deepEqual(trunk.sort(), keys.sort());
});
