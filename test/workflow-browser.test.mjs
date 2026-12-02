import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { compileWorkflow } from '../archify/renderers/workflow/workflow-compiler.mjs';

const baseline = JSON.parse(fs.readFileSync(new URL('./fixtures/workflow-browser-baseline.json', import.meta.url)));
test('Workflow extraction preserves pre-spike raw SVG, receipt and diagnostics', () => {
  for (const { file, qualityProfile, digest } of baseline) {
    const workflow = JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url)));
    const result = compileWorkflow({ workflow, qualityProfile: qualityProfile ?? undefined });
    assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'), digest, `${file}: ${qualityProfile}`);
  }
});
