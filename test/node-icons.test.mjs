import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const cases = {
  architecture: ['web-app.architecture.json', 'components'],
  workflow: ['agent-tool-call.workflow.json', 'nodes'],
  sequence: ['cache-miss-request.sequence.json', 'participants'],
  dataflow: ['product-analytics.dataflow.json', 'nodes'],
  // The first lifecycle state is a start state, which has no default sigil.
  lifecycle: ['agent-run.lifecycle.json', 'states', 3],
};
for (const [mode, [example, collection, index = 0]] of Object.entries(cases)) {
  test(`${mode}: icon overrides and hiding preserve all non-icon output`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-icons-'));
    try {
      const spec = JSON.parse(fs.readFileSync(path.join(root, 'examples', example)));
      const input = path.join(dir, 'input.json');
      const output = path.join(dir, 'output.html');
      const render = async () => {
        fs.writeFileSync(input, JSON.stringify(spec));
        const result = await runRendererInProcess([path.join(root, `renderers/${mode}/render-${mode}.mjs`), input, output]);
        assert.equal(result.status, 0, result.stderr);
        return fs.readFileSync(output, 'utf8');
      };
      const baseline = await render();
      const sigil = /<g aria-hidden="true" data-semantic-sigil="[^"]+"[^>]*>[\s\S]*?<\/g>/;
      const old = baseline.match(sigil)?.[0];
      assert.ok(old);
      // geometry.test.mjs covers the full shared icon catalog. Every renderer
      // still proves override/hiding, unchanged non-icon output, brand
      // coexistence and schema rejection through its real entrypoint.
      for (const icon of ['calendar', 'none']) {
        spec[collection][index].icon = icon;
        const html = await render();
        if (icon === 'none') {
          assert.equal(html, baseline.replace(old, ''));
        } else {
          const current = html.match(sigil)?.[0];
          assert.ok(current.includes(`data-semantic-sigil="${icon}"`));
          assert.equal(current.match(/class="([^"]+)"/)[1], old.match(/class="([^"]+)"/)[1]);
          assert.equal(html.replace(current, ''), baseline.replace(old, ''));
        }
      }
      delete spec[collection][index].icon;
      spec[collection][index].brand = 'openai';
      const branded = await render();
      const brandedSigil = branded.match(sigil)[0];
      for (const icon of ['calendar', 'none']) {
        spec[collection][index].icon = icon;
        const html = await render();
        assert.match(html, /data-brand-mark="openai"/);
        assert.equal(icon === 'none' ? html : html.replace(html.match(sigil)[0], ''), branded.replace(brandedSigil, ''));
      }
      spec[collection][index].icon = '<svg onload="alert(1)">';
      fs.writeFileSync(input, JSON.stringify(spec));
      const rejected = await runCliInProcess(['validate', mode, input, '--json']);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stdout + rejected.stderr, /icon/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
