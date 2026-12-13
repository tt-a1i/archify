import { runCliInProcess, runRendererInProcess } from './helpers/cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { componentTextRows } from '../archify/renderers/architecture/architecture-composition.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');

test('Architecture context can use the space below an icon without compressing the text', () => {
  const node = { type: 'external', width: 156, height: 60, label: 'Issue trackers', sublabel: 'Jira · Linear · GitHub' };
  for (const tag of [undefined, 'Tickets']) {
    const { rows, sigil } = componentTextRows({ ...node, tag }, []);
    assert.equal(rows.sublabel.length, null);
    assert.ok(rows.sublabel.x < rows.title.x);
    assert.equal(sigil.titleAnchor, tag ? 'stack' : '');
    if (tag) assert.equal(rows.tag.x, rows.sublabel.x);
  }
  for (const variant of [{ height: 36 }, { brand: 'github' }, { href: 'detail.html' }]) {
    const { rows, sigil } = componentTextRows({ ...node, ...variant });
    assert.equal(rows.sublabel.x, rows.title.x);
    assert.equal(sigil.titleAnchor, undefined);
  }
});

const cases = {
  architecture: ['web-app.architecture.json', 'components'],
  workflow: ['agent-tool-call.workflow.json', 'nodes'],
  sequence: ['cache-miss-request.sequence.json', 'participants'],
  dataflow: ['product-analytics.dataflow.json', 'nodes'],
  // The first lifecycle state is a start state, which has no default sigil.
  lifecycle: ['agent-run.lifecycle.json', 'states', 3],
};
for (const [mode, [example, collection, index = 0]] of Object.entries(cases)) {
  test(`${mode}: icon overrides preserve geometry and hiding reclaims the icon column`, async () => {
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
      const sigil = /<g aria-hidden="true" data-semantic-sigil="[^"]+"[^>]*>[\s\S]*?<\/g>/;
      const node = spec[collection][index];
      for (const brand of [undefined, 'openai']) {
        delete node.icon;
        if (brand) node.brand = brand;
        const baseline = await render();
        const old = baseline.match(sigil)?.[0];
        assert.ok(old);
        for (const icon of ['calendar', 'terminal']) {
          node.icon = icon;
          const html = await render();
          const current = html.match(sigil)?.[0];
          assert.ok(current.includes(`data-semantic-sigil="${icon}"`));
          assert.equal(current.match(/class="([^"]+)"/)[1], old.match(/class="([^"]+)"/)[1]);
          assert.ok(html.replace(current, '') === baseline.replace(old, ''), 'only the glyph may change');
        }
        node.icon = 'none';
        const hidden = await render();
        if (mode === 'sequence') {
          assert.ok(hidden === baseline.replace(old, ''), 'participant geometry is unchanged');
          continue;
        }
        const card = html => html.split(`id="node-${node.id}"`)[1].split('\n        </g>')[0];
        const before = card(baseline), after = card(hidden);
        assert.doesNotMatch(after, /data-semantic-sigil|sigil-badge/);
        if (brand) assert.match(after, /data-brand-mark="openai"/);
        const origin = block => +block.match(/<text data-node-label[^>]* x="([^"]+)"/)[1];
        if (!node.step) assert.ok(origin(after) < origin(before));
        const labels = block => [...block.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(match => match[1]);
        assert.deepEqual(labels(after), labels(before));
        assert.ok(hidden.replace(after, '') === baseline.replace(before, ''), 'unrelated nodes and connectors are unchanged');
      }
      spec[collection][index].icon = '<svg onload="alert(1)">';
      fs.writeFileSync(input, JSON.stringify(spec));
      const rejected = await runCliInProcess(['validate', mode, input, '--json']);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stdout + rejected.stderr, /icon/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
