import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';
import { readingCard } from '../archify/renderers/architecture/architecture-reading.mjs';
import { stackCardRows } from '../archify/renderers/shared/wrapped-lines.mjs';
import { calibratedDiagram, fitDiagrams } from './helpers/calibrated-diagrams.mjs';

async function draw(t, type, diagram) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-stack-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = path.join(cwd, 'diagram.json'), output = path.join(cwd, 'result.html');
  const meta = { title: 'Dispatch', output: 'result.html', quality_profile: 'showcase' };
  fs.writeFileSync(file, JSON.stringify({ diagram_type: type, schema_version: type === 'lifecycle' ? 3 : 1, meta, ...diagram }));
  const entry = path.resolve(import.meta.dirname, '../archify/renderers', type, 'render-' + type + '.mjs');
  const result = await runInlineStage([entry, file, output], { cwd, env: { ...process.env, ARCHIFY_AUTOMATIC_REFLOW: '1' } });
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const check = checkRenderOutputHtml(html);
  assert.ok(check.ok, JSON.stringify(check.composition?.issues));
  return { html, ...check };
}

test('fractional reader scaling preserves a stacked title and both detail baselines', () => {
  const rows = { title: { text: 'Warehouse dispatch', limit: 110 }, sublabel: { text: '核对发货地址和签收记录', limit: 100 } };
  const layout = { rows, sigil: { badgeSize: 18, titleAnchor: '' }, lines: 2 };
  const height = stackCardRows(layout, 60, 14, 11);
  const before = structuredClone(rows);
  readingCard({ height, channelRows: layout }, layout, { title: 14, detail: 11.1 });
  for (const name of Object.keys(rows)) {
    assert.ok(before[name].parts.length >= 2);
    assert.deepEqual(rows[name].parts, before[name].parts);
    assert.equal(rows[name].y, before[name].y);
  }
  assert.equal(rows.sublabel.font, 11.1);
});

test('a segment opening behind participant headers reflows even when message gaps already fit', async t => {
  const { layout } = await draw(t, 'sequence', {
    participants: ['a', 'b', 'c'].map(id => ({ id, label: id.toUpperCase(), type: 'backend', sublabel: 'Service' })),
    segments: [{ from: 108, to: 365, label: 'Prepare inventory' }],
    messages: [{ from: 'a', to: 'b', label: 'Fetch', y: 200 }, { from: 'b', to: 'c', label: 'Check', y: 290 }],
    activations: [{ participant: 'b', from: 200, to: 290 }],
  });
  assert.equal(layout.degradationRung, 3);
});

test('shared exits and a return cycle keep all long notes without a key', async t => {
  const mainPath = ['start', 'check', 'finish'];
  const states = [...mainPath, 'retry', 'reject'].map((id, i) => ({
    id, label: id, type: ['start', 'active', 'success', 'active', 'failure'][i],
  }));
  const transitions = [[0, 1], [1, 2], [0, 3], [1, 3], [3, 1], [0, 4], [1, 4], [1, 1]].map(([a, b], i) => ({
    from: states[a].id, to: states[b].id, label: 'Dispatch ' + i, note: '核对订单并记录当前库存'.repeat(7) + i,
  }));
  const { layout, html } = await draw(t, 'lifecycle', { mainPath, states, transitions });
  assert.equal(layout.degradationRung, 3);
  assert.equal(layout.badgeCount, 0);
  const visible = html.match(/<svg [^]*?<\/svg>/)[0].replace(/<[^>]*>/g, '');
  for (const edge of transitions) assert.ok(visible.includes(edge.note));
});

test('two large FK hubs preserve domain names and every qualified relationship', async t => {
  const ids = ['orders', 'agents', ...Array.from({ length: 7 }, (_, i) => 'queue' + i)];
  const entities = ids.map((id, i) => ({ id, label: id, tag: i < 2 ? id : i < 6 ? 'Jobs' : 'Batches',
    attributes: Array.from({ length: i < 2 ? 16 : i + 5 }, (_, j) => ({ name: 'col_' + j, type: 'int' })) }));
  const relationships = ids.slice(2).flatMap(from => ids.slice(0, 2).map(to => ({
    from, to, label: from + '_' + to + '_id RESTRICT', fromCardinality: 'many', toCardinality: 'one',
  })));
  relationships.push({ from: 'orders', to: 'agents', label: 'assigned_agent_id RESTRICT', fromCardinality: 'many', toCardinality: 'one' });
  const { html, composition, layout } = await draw(t, 'erd', { entities, relationships });
  assert.equal(layout.degradationRung, 3);
  assert.equal(composition.metrics.properCrossingPairs, 0);
  assert.match(html, />Jobs</);
  for (const e of relationships) assert.ok(html.includes('data-edge-label="' + e.label + '"'));
});

test('calibration resamples role lengths and directed degrees without retaining source text', () => {
  const sample = { diagram_type: 'sequence',
    participants: ['A', 'B', 'C'].map(id => ({ id, label: 'Example', sublabel: 'Testing' })),
    messages: ['B', 'C', 'C', 'B'].map(to => ({ from: 'A', to, label: 'Transmit', note: 'Verify' })),
  };
  const model = fitDiagrams([sample]);
  assert.ok(!JSON.stringify(model).includes('Example'));
  const generated = calibratedDiagram(model, 'sequence', 42);
  assert.deepEqual(generated, calibratedDiagram(model, 'sequence', 42));
  const { sequence } = fitDiagrams([generated]);
  for (const role of ['titles', 'details', 'labels', 'notes']) assert.deepEqual(sequence[role], model.sequence[role]);
  assert.deepEqual(sequence.shapes[0].degrees, model.sequence.shapes[0].degrees);
});

test('frame-aware channels keep interleaved members and their labels inside the intended group', async t => {
  const components = Array.from({ length: 6 }, (_, i) => ({
    id: 's' + i, type: 'backend', label: 'Inventory worker ' + i,
    sublabel: '核对商品并写入仓库处理日志'.repeat(4) + i,
  }));
  const connections = components.slice(1).map((c, i) => ({
    from: components[i].id, to: c.id, label: 'Dispatch request ' + i,
  }));
  const boundaries = ['East', 'West'].map((label, i) => ({
    kind: 'region', label, wraps: components.filter((_, j) => j % 2 === i).map(c => c.id),
  }));
  const { html } = await draw(t, 'architecture', { layout: { mode: 'auto' }, components, connections, boundaries });
  for (const frame of boundaries) assert.ok(html.includes('>' + frame.label + '</text>'));
  const frameRects = [...html.matchAll(/<rect data-graph-role="structural-frame"[^>]*>/g)];
  assert.equal(frameRects.length, boundaries.length);
  function bounds(markup) {
    const [, x, y, width, height] = markup.match(/ x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/).map(Number);
    return { x, y, right: x + width, bottom: y + height };
  }
  for (const [tag] of frameRects) {
    const frame = bounds(tag);
    const members = boundaries.find(b => tag.includes('data-composition-frame-label="' + b.label + '"')).wraps;
    for (const node of components) {
      const box = bounds(html.split('id="node-' + node.id + '"')[1].split('</g>')[0]);
      assert.equal(frame.x < box.x && frame.y < box.y && box.right < frame.right && box.bottom < frame.bottom,
        members.includes(node.id));
    }
  }
  for (const node of components) assert.ok(html.includes('data-node-sublabel="' + node.sublabel + '"'));
  for (const link of connections) assert.ok(html.includes('data-edge-label="' + link.label + '"'));
});

test('dataflow calibration preserves uneven stage occupancy independently of node order', () => {
  const sample = { diagram_type: 'dataflow', stages: Array.from({ length: 4 }, () => ({ label: 'Stage' })),
    nodes: [3, 1, 3, 1, 0, 1, 2].map((stage, i) => ({ id: 'a' + i, label: 'Example', stage })), flows: [] };
  const generated = calibratedDiagram(fitDiagrams([sample]), 'dataflow', 2);
  assert.equal(generated.stages.length, 4);
  assert.deepEqual(generated.nodes.map(n => n.stage), [0, 1, 1, 1, 2, 3, 3]);
});

test('one wide transition gets a visible leader before a multi-row lifecycle retry', async t => {
  const mainPath = ['open', 'review', 'ship'];
  const states = mainPath.map((id, i) => ({ id, label: 'Phase ' + i, type: ['start', 'active', 'success'][i] }));
  const note = 'verifyWarehouseReceipt'.repeat(8);
  const transitions = [
    { from: 'open', to: 'review', label: 'Check', note },
    { from: 'review', to: 'ship', label: 'Confirm' },
  ];
  const { html, layout } = await draw(t, 'lifecycle', { states, mainPath, transitions });
  assert.equal(layout.degradationRung, 2);
  assert.equal(layout.badgeCount, 0);
  assert.equal(html.match(/<line [^>]*data-label-leader="true"/g)?.length, 1);
  assert.ok(html.match(/<svg [^]*?<\/svg>/)[0].replace(/<[^>]*>/g, '').includes(note));
});

test('wide messages and four participant lines survive time reflow with a long note', async t => {
  const label = 'reconciliation'.repeat(9);
  const note = '处理OrderID'.repeat(44);
  const detail = 'reconciliation'.repeat(7);
  const participants = Array.from({ length: 5 }, (_, i) => ({
    id: 'p' + i, label: 'Station ' + i, type: 'backend', ...(i === 0 && { sublabel: detail }),
  }));
  const { layout, html } = await draw(t, 'sequence', { participants, messages: [
    { from: 'p0', to: 'p1', label, note, y: 170 },
    { from: 'p1', to: 'p2', label: 'OK', y: 190 },
  ] });
  assert.equal(layout.degradationRung, 3);
  const svg = html.match(/<svg [^]*?<\/svg>/)[0];
  assert.ok(svg.includes('data-edge-label="' + label + '"'));
  const visible = svg.replace(/<[^>]*>/g, '').replace(/\s/g, '');
  for (const text of [label, note, detail]) assert.ok(visible.includes(text));
});

test('alternate dataflow tracks grow for unbroken names without dropping facts', async t => {
  const stages = ['Receive', 'Check', 'Deliver'].map(label => ({ label }));
  const nodes = stages.map(({ label }, stage) => ({ id: 'n' + stage, stage, type: 'backend',
    label: stage === 1 ? 'InventoryReconciliationCoordinator' : label }));
  const flows = [{ from: 'n0', to: 'n1', label: 'Submit' }, { from: 'n1', to: 'n2', label: 'Report' }];
  const { layout, html } = await draw(t, 'dataflow', { stages, nodes, flows });
  assert.equal(layout.degradationRung, 3);
  for (const node of nodes) assert.ok(html.includes('data-node-label="' + node.label + '"'));
});

test('the ERD grid budgets its header rail even for a table with short fields', async t => {
  const entities = ['InventoryAllocationReconciliationCoordinator', 'Package'].map((label, i) =>
    ({ id: 't' + i, label, attributes: [{ name: 'id', type: 'int' }] }));
  const { html } = await draw(t, 'erd', { entities,
    relationships: [{ from: 't0', to: 't1', fromCardinality: 'one', toCardinality: 'many' }] });
  assert.ok(html.includes('data-node-label="' + entities[0].label + '"'));
});
