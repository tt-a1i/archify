import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { runRendererInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileForRender } from '../archify/renderers/architecture/architecture-compiler.mjs';

function example(name) {
  return JSON.parse(fs.readFileSync(new URL('../archify/examples/' + name + '.architecture.json', import.meta.url)));
}

test('ELK nested scopes preserve nodes, labels and connected orthogonal routes with either router', async () => {
  const doc = example('deployment-auto');
  const original = structuredClone(doc);
  const layouts = [];
  for (const engine of ['elk-placement', 'elk']) {
    const { compiled, external } = await compileForRender(doc, engine);
    assert.equal(external, true);
    compiled.validateArchitecture();
    const { components, connections, boundaries, labels } = compiled.buildLayoutReport();
    layouts.push(components);
    assert.deepEqual(components.map(c => c.id), doc.components.map(c => c.id));
    assert.deepEqual(labels.map(l => l.text), doc.connections.map(c => c.label));
    assert.deepEqual(boundaries.map(b => b.label), doc.boundaries.map(b => b.label));
    assert.equal(connections.length, doc.connections.length);
    for (const { from, to, points } of connections) {
      assert.ok(points.length >= 2);
      for (const [i, [x, y]] of points.entries()) {
        if (i) assert.ok(points[i - 1][0] === x || points[i - 1][1] === y);
      }
      for (const [id, [px, py]] of [[from, points[0]], [to, points.at(-1)]]) {
        const { x, y, width, height } = components.find(c => c.id === id);
        // Component positions in the public report are rounded to whole pixels.
        assert.ok(px >= x - 0.5 && px <= x + width + 0.5 && py >= y - 0.5 && py <= y + height + 0.5);
        assert.ok(Math.min(Math.abs(px - x), Math.abs(px - x - width),
          Math.abs(py - y), Math.abs(py - y - height)) <= 0.5);
      }
    }
  }
  assert.deepEqual(layouts[0], layouts[1]);
  assert.deepEqual(doc, original);
});

test('ELK opt-in leaves authored architecture placement intact', async () => {
  const doc = example('web-app-auto');
  const { compiled } = await compileForRender(doc);
  const { x, y } = compiled.buildLayoutReport().components[0];
  doc.components[0].pos = [x, y];
  const baseline = await compileForRender(doc);
  const pinned = await compileForRender(doc, 'elk');
  assert.ok(!pinned.external);
  assert.equal(pinned.compiled.renderSvg(), baseline.compiled.renderSvg());
});

test('the async renderer uses ELK only when selected and keeps its runtime out of HTML', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-elk-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));
  const source = fileURLToPath(new URL('../archify/examples/deployment-auto.architecture.json', import.meta.url));
  const render = async engine => {
    const output = path.join(cwd, (engine || 'default') + '.html');
    const result = await runRendererInProcess([script, source, output], {
      cwd, env: { ...process.env, ARCHIFY_LAYOUT_ENGINE: engine },
    });
    assert.equal(result.status, 0, result.stderr);
    const html = fs.readFileSync(output, 'utf8');
    assert.doesNotMatch(html, /elk\.bundled|org\.eclipse\.elk/);
    return [...html.matchAll(/data-composition-points="([^"]+)"/g)].map(m => m[1]);
  };
  const normal = await render('');
  const elk = await render('elk');
  assert.ok(normal.length > 0);
  assert.equal(elk.length, normal.length);
  assert.notDeepEqual(elk, normal);
  assert.deepEqual(await render(''), normal);
});
