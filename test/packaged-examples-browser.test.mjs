import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, runVisualCheck } from '../archify/bin/visual-check.mjs';
import { EXAMPLE_TARGETS } from '../archify/scripts/example-targets.mjs';
import { createSharedVisualBrowser, forEachBrowserCase } from './helpers/isolated-visual-browser.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const chromePath = process.env.ARCHIFY_CHROME ? findChrome() : null;
const pool = createSharedVisualBrowser(chromePath);
test.after(() => pool.close());
// The Skill ships example JSON only; `archify examples` renders this HTML on demand.
const examplesRoot = path.join(skillRoot, '..', 'examples');
const packagedHtmlExamples = [...new Set(EXAMPLE_TARGETS.map(([, , output]) => output))].sort();

test('example targets cover every checked-in rendered HTML example referenced by render-examples', () => {
  assert.equal(EXAMPLE_TARGETS.length, packagedHtmlExamples.length, 'expected unique output filename per example target');
  const missing = packagedHtmlExamples.filter((name) => !fs.existsSync(path.join(examplesRoot, name)));
  assert.deepEqual(missing, [], 'expected every declared example output to exist in examples/');
});

test('all rendered HTML examples pass the real visual-check desktop gate', {
  skip: chromePath ? false : 'Set ARCHIFY_CHROME to run the real browser regression.',
}, async () => {
  assert.ok(packagedHtmlExamples.length > 0, 'expected at least one packaged HTML example');
  await forEachBrowserCase(packagedHtmlExamples, async (name, tmp) => {
    const artifact = path.join(tmp, name);
    fs.copyFileSync(path.join(examplesRoot, name), artifact);
    const result = await runVisualCheck({
      artifactPath: artifact, chromePath, browserFactory: () => pool.acquire(),
    });
    assert.equal(result.exitCode, 0, `${name}: ${JSON.stringify(result.receipt, null, 2)}`);
    assert.equal(result.receipt.containment.status, 'pass', name);
    assert.equal(result.receipt.containment.viewports.every((viewport) => viewport.ok), true, name);
  });
});
