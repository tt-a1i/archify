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

const EXPECTED_EXAMPLE_TARGETS = [
  ['workflow', 'agent-tool-call.workflow.json', 'workflow-agent-tool-call-rendered.html'],
  ['sequence', 'cache-miss-request.sequence.json', 'sequence-cache-miss-request.html'],
  ['dataflow', 'product-analytics.dataflow.json', 'dataflow-product-analytics.html'],
  ['lifecycle', 'agent-run.lifecycle.json', 'lifecycle-agent-run.html'],
  ['architecture', 'web-app.architecture.json', 'web-app-rendered.html'],
  ['erd', 'orders.erd.json', 'erd-orders-rendered.html'],
  ['erd', 'subscription-billing.erd.json', 'subscription-billing-rendered.html'],
  ['tree', 'payment-platform.tree.json', 'tree-payment-platform-rendered.html'],
  ['tree', 'archify-repository.tree.json', 'tree-archify-repository-rendered.html'],
  ['class', 'payments.class.json', 'class-payments-rendered.html'],
  ['class', 'payment-processors.class.json', 'class-payment-processors-rendered.html'],
  ['timeline', 'payment-incident.timeline.json', 'timeline-payment-incident-rendered.html'],
  ['timeline', 'archify-dev-activity.timeline.json', 'timeline-archify-dev-activity-rendered.html'],
  ['waterfall', 'checkout-request.waterfall.json', 'waterfall-checkout-request-rendered.html'],
  ['waterfall', 'example-rebuild.waterfall.json', 'waterfall-example-rebuild-rendered.html'],
  ['architecture', 'drilldown-overview.architecture.json', 'drilldown-overview.html'],
  ['architecture', 'drilldown-platform.architecture.json', 'drilldown-platform.html'],
  ['architecture', 'drilldown-integrations.architecture.json', 'drilldown-integrations.html'],
  ['dataflow', 'drilldown-api.dataflow.json', 'drilldown-api-dataflow.html'],
  ['sequence', 'drilldown-api.sequence.json', 'drilldown-api-sequence.html'],
];

test('example targets cover the independent 20-entry public example contract', () => {
  assert.deepEqual(EXAMPLE_TARGETS, EXPECTED_EXAMPLE_TARGETS, 'EXAMPLE_TARGETS drifted from the 20-entry public example contract');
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
