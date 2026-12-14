import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';
import { compileErd } from '../archify/renderers/erd/render-erd.mjs';
import { runRendererInProcess } from './helpers/cli.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

async function draw(t, diagram) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-crossovers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  const type = diagram.diagram_type;
  const renderer = path.join(root, 'archify/renderers', type, 'render-' + type + '.mjs');
  const result = await runRendererInProcess([renderer, input, output], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(output, 'utf8');
  const check = checkRenderOutputHtml(html, { file: output });
  assert.ok(check.ok, JSON.stringify(check.composition?.issues));
  return { html, metrics: check.composition.metrics };
}

function bipartite(left, right) {
  return {
    schema_version: 1, diagram_type: 'erd',
    meta: { title: 'Assignments', output: 'output.html', quality_profile: 'showcase' },
    entities: [...left, ...right].map(id => ({ id, label: id.toUpperCase(), attributes: [{ name: 'id' }, { name: 'name' }] })),
    relationships: [...left].flatMap(from => [...right].map(to => ({
      from, to, fromCardinality: 'many', toCardinality: 'one',
    }))),
  };
}

test('automatic K3,3 reaches its crossing number and requires both opaque halos', async t => {
  const { html, metrics } = await draw(t, bipartite('abc', 'def'));
  assert.equal(metrics.rawCrossings, 1);
  assert.equal(metrics.properCrossingPairs, 1);
  assert.equal(metrics.resolvedCrossovers, 1);
  assert.equal(metrics.ambiguousCorridors, 0);
  const underlay = /<path data-graph-role="automatic-crossover-underlay"[^>]+\/>/g;
  assert.equal(html.match(underlay).length, 2);
  for (const replacement of ['', '<path opacity="0"', '<path stroke-opacity="0"']) {
    const damaged = html.replace(underlay, path => replacement && path.replace('<path', replacement));
    const result = checkRenderOutputHtml(damaged, { file: 'output.html' });
    assert.equal(result.ok, false);
    assert.equal(result.composition.metrics.properCrossings, 1);
  }
});

test('a planar automatic four-cycle stays crossing-free', async t => {
  assert.equal((await draw(t, bipartite('ab', 'cd'))).metrics.rawCrossings, 0);
});

for (const directory of ['test/fixtures', 'archify/examples']) {
  const base = path.join(root, directory);
  for (const name of fs.readdirSync(base, { recursive: true }).sort()) {
    if (!name.endsWith('.json')) continue;
    // Negative fixture with contradictory phases, overlapping nodes and a missing main-path edge.
    if (name === 'workflow-first-draft/release-luna.workflow.json') continue;
    let diagram;
    try { diagram = JSON.parse(fs.readFileSync(path.join(base, name))); } catch { continue; }
    if (!['workflow', 'erd', 'class'].includes(diagram?.diagram_type)) continue;
    test('planar baseline stays crossing-free: ' + directory + '/' + name, async t => {
      // Source-linked fixtures use the same compiler path as their layout suites.
      if (diagram.meta.repository) {
        if (diagram.diagram_type === 'erd') {
          const scene = compileErd(diagram, {});
          scene.validate();
          assert.ok(scene.automaticGridFits());
          assert.doesNotMatch(scene.renderSvg(), /data-composition-crossover/);
        } else {
          const result = compileWorkflow({ workflow: diagram });
          assert.ok(result.ok, JSON.stringify(result.diagnostics));
          assert.doesNotMatch(result.svg, /data-composition-crossover/);
        }
        return;
      }
      const { metrics } = await draw(t, diagram);
      assert.equal(metrics.properCrossingPairs, 0);
      assert.equal(metrics.resolvedCrossovers, 0);
    });
  }
}

test('paired hubs keep foreign-key labels clear of tables and private branches', async t => {
  const sizes = { orders: 16, teams: 7, lines: 5, parts: 6, sales: 3, regions: 8, returns: 6, comments: 4, notes: 1 };
  const diagram = bipartite('', '');
  diagram.entities = Object.entries(sizes).map(([id, size]) => ({
    id, label: id, attributes: Array.from({ length: size }, (_, i) => ({ name: 'field' + i })),
  }));
  const link = (from, to) => ({
    from, to, fromCardinality: 'many', toCardinality: 'one', label: 'references the parent record',
  });
  diagram.relationships = [link('orders', 'teams'),
    ...Object.keys(sizes).slice(2, -2).flatMap(id => [link(id, 'orders'), link(id, 'teams')]),
    link('comments', 'orders'), link('notes', 'comments')];
  const { html, metrics } = await draw(t, diagram);
  assert.equal(metrics.rawCrossings, 0);
  assert.equal(html.match(/>references the parent record<\/text>/g).length, diagram.relationships.length);
});

test('workflow channel fallback preserves long captions and return edges', async t => {
  const nodes = Array.from({ length: 6 }, (_, i) => ({
    id: 'n' + i, label: 'Step ' + i, col: i % 5, lane: i < 5 ? 'one' : 'two',
    type: 'backend', sublabel: 'Persist event and publish status',
  }));
  const label = 'Save a complete audit record '.repeat(7).trim();
  const workflow = {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Long links', output: 'output.html', quality_profile: 'showcase' },
    lanes: [{ id: 'one', label: 'Queue' }, { id: 'two', label: 'Storage' }], nodes,
    edges: nodes.slice(1).flatMap(({ id }, i) => [
      { id: 'edge' + i, from: 'n' + i, to: id, label },
      ...(i ? [{ id: 'retry' + i, from: id, to: 'n0', label: 'retry' }] : []),
    ]),
  };
  const { html, metrics } = await draw(t, workflow);
  assert.equal(metrics.ambiguousCorridors, 0);
  const labels = [...html.matchAll(/<text [^>]*>(.*?)<\/text>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));
  assert.equal(labels.filter(l => l === label).length, 5);
  assert.equal(labels.filter(l => l === 'retry').length, 4);
});

test('long automatic architecture captions keep their complete text on measured rows', async t => {
  const sublabel = 'Reconcile open invoices, then queue another attempt if the customer has credit. '.repeat(2).trim();
  const label = 'Publish the reconciliation only after every pending payment has a recorded outcome. '.repeat(2).trim();
  const diagram = {
    schema_version: 1, diagram_type: 'architecture', layout: { mode: 'auto' },
    meta: { title: 'Settlement', output: 'output.html', quality_profile: 'showcase' },
    components: ['api', 'ledger', 'queue'].map(id => ({ id, label: id, sublabel, type: 'backend' })),
    connections: ['ledger', 'queue'].map(to => ({ from: 'api', to, label })),
  };
  const { html, metrics } = await draw(t, diagram);
  const captions = [...html.matchAll(/<text [^>]*>(.*?)<\/text>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));
  assert.equal(captions.filter(text => text === label).length, 2);
  assert.equal(captions.filter(text => text === sublabel).length, 3);
  assert.equal(metrics.labelRouteClearanceIssues, 0);
});
