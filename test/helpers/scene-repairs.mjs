import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../../archify/scripts/check-render-output.mjs';
import { applyRepairChanges } from '../../archify/renderers/shared/reference-repair.mjs';

const cli = fileURLToPath(new URL('../../archify/bin/archify.mjs', import.meta.url));

export function diagramCheck(t, type) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-scene-repairs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'diagram.json');
  const output = path.join(dir, 'diagram.html');
  return (diagram, { viewportHeightIssues = 0, legend } = {}) => {
    fs.writeFileSync(input, JSON.stringify({
      schema_version: 1, diagram_type: type, ...diagram,
      meta: { title: 'Scene repair', output: 'diagram.html', ...diagram.meta },
    }));
    const result = spawnSync(process.execPath, [cli, 'render', type, input, output, '--quality', 'showcase'],
      { cwd: dir, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const html = fs.readFileSync(output, 'utf8');
    const checked = checkRenderOutputHtml(html);
    assert.equal(checked.ok, true, JSON.stringify(checked.composition.issues));
    assert.equal(checked.composition.metrics.desktopReadabilityIssues, 0);
    assert.equal(checked.composition.metrics.viewportHeightIssues, viewportHeightIssues);
    assert.ok(checked.composition.issues.every(issue => issue.code === 'composition/viewport-height'),
      JSON.stringify(checked.composition.issues));
    if (legend !== undefined) assert.equal(html.includes(' data-legend=""'), legend);
    return html;
  };
}

export function applyExactFix(diagram, fix) {
  const patched = structuredClone(diagram);
  for (const edit of fix.split(' and ')) {
    const match = edit.match(/^(remove|set) (\/\S+)(?: to (?:verified row )?(.+?)(?: if confirmed by the source schema)?)?$/);
    assert.ok(match, edit);
    const [, op, pointer, value] = match;
    const fields = pointer.split('/').slice(1);
    const key = fields.pop();
    const target = fields.reduce((object, field) => object[field], patched);
    if (op === 'remove') delete target[key];
    else target[key] = JSON.parse(value);
  }
  return patched;
}

export function applyVerifiedRepair(diagram, diagnostic, type, kind, changes) {
  const repair = diagnostic.evidence.verifiedRepair;
  assert.deepEqual(repair, { kind, scope: `complete-${type}-compile`, changes });
  const patched = structuredClone(diagram);
  applyRepairChanges(patched, repair.changes);
  return patched;
}
