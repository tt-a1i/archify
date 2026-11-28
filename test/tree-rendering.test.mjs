import { test } from 'node:test';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'tree', 'render-tree.mjs');
const checker = path.join(skillRoot, 'scripts', 'check-render-output.mjs');
const small = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'payment-platform.tree.json'), 'utf8'));
const large = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'archify-repository.tree.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

function run(diagram, extra = []) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-tree-'));
  const input = path.join(directory, 'candidate.tree.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const result = spawnSync(process.execPath, [renderer, input, output, ...extra], { cwd: directory, encoding: 'utf8' });
  return { ...result, output };
}

const layoutOf = (diagram) => {
  const result = run(diagram, ['--layout-json']);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
};

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [name, diagram] of [['small', small], ['large', large]]) {
  test(`tree: ${name} example renders and passes the showcase artifact checks`, () => {
    const result = run(diagram);
    assert.equal(result.status, 0, result.stderr);
    const receipt = JSON.parse(spawnSync(process.execPath, [checker, result.output], { encoding: 'utf8' }).stdout);
    assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
    assert.equal(receipt.composition.summary.errors, 0);
    assert.equal(receipt.composition.summary.warnings, 0);
  });

  test(`tree: ${name} layout keeps generations aligned and nodes apart`, () => {
    const report = layoutOf(diagram);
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
    // Every link starts at its parent and ends at its child.
    for (const edge of report.edges) {
      const [start, end] = [edge.points[0], edge.points.at(-1)];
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

test('tree: an unbalanced tree places a parent over its own children only', () => {
  const report = layoutOf(small);
  const byId = new Map(report.nodes.map((node) => [node.id, node]));
  const center = (node) => node.x + node.width / 2;
  for (const parent of ['orders', 'payments', 'operations']) {
    const children = report.nodes.filter((node) => node.parent === parent);
    const expected = (center(children[0]) + center(children.at(-1))) / 2;
    assert.ok(Math.abs(center(byId.get(parent)) - expected) <= 1, parent);
  }
});

test('tree: three or more sibling leaves going down become one stacked list', () => {
  const report = layoutOf(large);
  const children = (id) => report.nodes.filter((node) => node.parent === id);
  const scripts = children('scripts');
  assert.ok(scripts.length >= 3 && scripts.every((node) => node.stacked));
  // One column, one width, in authored order.
  assert.equal(new Set(scripts.map((node) => node.x)).size, 1);
  assert.equal(new Set(scripts.map((node) => node.width)).size, 1);
  for (let index = 1; index < scripts.length; index += 1) assert.ok(scripts[index].y >= scripts[index - 1].y + scripts[index - 1].height);
  // Two leaves and every branch stay in the row layout.
  assert.ok(layoutOf(small).nodes.every((node) => !node.stacked));
  assert.ok(!report.nodes.find((node) => node.id === 'r_shared').stacked);
});

test('tree: a wide parent of a leaf stack and branch clears the preceding sibling', () => {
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
  const report = layoutOf(diagram);
  const [, prev, mixed] = report.nodes;
  assert.ok(mixed.x - (prev.x + prev.width) >= diagram.layout.gapX - 1,
    `preceding node ends at ${prev.x + prev.width}, mixed parent starts at ${mixed.x}`);
  assert.equal(report.nodes.filter(({ stacked }) => stacked).length, 3);
  assert.deepEqual(report.edges.map(({ from, to }) => ({ from, to })),
    diagram.nodes.slice(1).map(({ id, parent }) => ({ from: parent, to: id })));
});

test('tree: a deep rightward automatic layout can make context readable by tightening default gaps', () => {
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
  const automatic = layoutOf(diagram);
  const explicit = layoutOf({ ...diagram, layout: { ...diagram.layout, gapX: 48 } });
  const authored = layoutOf({ ...diagram, meta: { ...diagram.meta, viewBox: [3000, 650] } });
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

test('tree: a nine-edge rightward branch with 28 root leaves fits the legacy desktop reader', () => {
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
  const result = run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(spawnSync(process.execPath, [checker, result.output], { encoding: 'utf8' }).stdout);
  assert.equal(receipt.composition.desktopReadability.budgetBasis, 'legacy-930');
  assert.equal(receipt.composition.desktopReadability.hardFloorMet, true);
  const { nodes } = layoutOf(diagram);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    if (!node.parent) continue;
    const parent = byId.get(node.parent);
    assert.ok(node.x - parent.x - parent.width >= 24);
  }
  const explicit = run({ ...diagram, layout: { ...diagram.layout, gapX: 48 } });
  assert.equal(explicit.status, 0, explicit.stderr);
  const original = JSON.parse(spawnSync(process.execPath, [checker, explicit.output], { encoding: 'utf8' }).stdout);
  assert.equal(original.composition.desktopReadability.hardFloorMet, false);
});

test('tree: an automatic downward tree reuses space across generations', () => {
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
  const report = layoutOf(diagram);
  const authored = layoutOf({ ...diagram, meta: { ...diagram.meta, viewBox: [1200, 900] } });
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
  const result = run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(spawnSync(process.execPath, [checker, result.output], { encoding: 'utf8' }).stdout);
  assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
  assert.equal(receipt.composition.summary.warnings, 0);
});

test('tree: tall rightward automatic layout starts with the root and preserves an authored canvas', () => {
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
  const report = layoutOf(diagram);
  const [root, first] = report.nodes;
  assert.equal(report.direction, 'right');
  assert.ok(first.x > root.x + root.width);
  assert.ok(root.y + root.height <= report.nodes[2].y, 'root should appear beside the first child');
  assert.equal(report.nodes.length, diagram.nodes.length);
  assert.deepEqual(report.edges.map(({ from, to }) => ({ from, to })),
    diagram.nodes.slice(1).map(({ id, parent }) => ({ from: parent, to: id })));
  const compact = layoutOf({ ...diagram, nodes: diagram.nodes.slice(0, 3) });
  const authored = layoutOf({ ...diagram, meta: { ...diagram.meta, viewBox: [800, 1600] } });
  assert.deepEqual(authored.viewBox, [800, 1600]);
  const center = ({ y, height }) => y + height / 2;
  for (const layout of [compact, authored]) {
    assert.ok(Math.abs(center(layout.nodes[0]) - (center(layout.nodes[1]) + center(layout.nodes.at(-1))) / 2) <= 1);
  }
});

test('tree: every descendant and link carries its ancestors, and toggles count what they hide', () => {
  const result = run(small);
  const html = fs.readFileSync(result.output, 'utf8');
  assert.match(html, /data-node-id="card_payment"[^>]*data-tree-ancestors="payments platform"/);
  assert.match(html, /data-edge-from="payments" data-edge-to="card_payment"[^>]*data-tree-ancestors="payments platform"/);
  assert.match(html, /data-tree-toggle="platform" data-tree-count="9"/);
  assert.match(html, /data-tree-toggle="payments" data-tree-count="2"[^>]*aria-expanded="true" aria-label="Collapse Payments \(2 below\)"/);
  assert.doesNotMatch(html, /data-tree-toggle="card_payment"/);
});

test('tree: authored collapsed state is a Viewer default, not a removal from the SVG', () => {
  const result = run(large);
  const html = fs.readFileSync(result.output, 'utf8');
  assert.match(html, /data-tree-toggle="viewer"[^>]*data-tree-initially-collapsed=""/);
  assert.match(html, /data-node-id="v_tree"/);
  assert.doesNotMatch(html.match(/<svg\b[\s\S]*?<\/svg>/)[0], /data-tree-hidden=""/);
});

test('tree: long labels wrap between words instead of overflowing', () => {
  const diagram = clone(small);
  diagram.nodes.find((node) => node.id === 'refunds').label = 'Refund handling for partially captured multi-currency orders';
  const report = layoutOf(diagram);
  const node = report.nodes.find((entry) => entry.id === 'refunds');
  assert.ok(node.lines > 1);
  assert.ok(node.width <= 220);
});

function failure(mutate) {
  const diagram = clone(small);
  mutate(diagram);
  const result = run(diagram);
  assert.notEqual(result.status, 0, 'renderer accepted an invalid tree');
  return result.stderr;
}

test('tree: structural errors are refused instead of inventing a hierarchy', () => {
  assert.match(failure((d) => { d.nodes[4].parent = 'missing'; }), /tree\/missing-parent/);
  assert.match(failure((d) => { delete d.nodes[1].parent; }), /tree\/root-count/);
  assert.match(failure((d) => { d.nodes[0].parent = 'orders'; }), /tree\/root-count/);
  const cycle = failure((d) => {
    d.nodes.find((node) => node.id === 'orders').parent = 'create_order';
  });
  assert.match(cycle, /tree\/cycle/);
  assert.match(cycle, /"orders" -> "create_order" -> "orders"|"create_order" -> "orders" -> "create_order"/);
  assert.match(failure((d) => { d.nodes[5].id = d.nodes[4].id; }), /tree\/duplicate-id/);
});
