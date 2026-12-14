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
