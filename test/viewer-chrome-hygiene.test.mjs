import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const CHECKED_IN_EXAMPLES = {
  architecture: 'examples/web-app-rendered.html',
  workflow: 'examples/workflow-agent-tool-call-rendered.html',
  sequence: 'examples/sequence-cache-miss-request.html',
  dataflow: 'examples/dataflow-product-analytics.html',
  lifecycle: 'examples/lifecycle-agent-run.html',
};

test('generated artifacts across renderers omit promotional footer and shortcut manual', () => {
  for (const [type, relativePath] of Object.entries(CHECKED_IN_EXAMPLES)) {
    const html = fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
    assert.doesNotMatch(html, /<p class="footer">/, `${type}: footer element`);
    assert.doesNotMatch(html, /Built with Archify/, `${type}: product signature`);
    assert.doesNotMatch(html, /Create yours/, `${type}: promotional CTA`);
    assert.doesNotMatch(html, /Hover to trace/, `${type}: shortcut manual`);
    assert.doesNotMatch(html, /source=artifact/, `${type}: removed artifact CTA URL`);
    assert.match(html, /id="btn-diagram-guide"/, `${type}: diagram guide remains available`);
    assert.match(html, /<svg[\s\S]*?<\/svg>/, `${type}: SVG missing`);
  }
});

test('viewer template supports wide screens without forcing an empty subtitle row', () => {
  const template = fs.readFileSync(path.join(repoRoot, 'archify/assets/template.html'), 'utf8');
  assert.match(template, /max-width:\s*var\(--archify-reader-width,\s*1440px\)/);
  assert.match(template, /Archify\.readerLayout\s*=\s*\(function\s*\(\)/);

  const webAppInput = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'archify/examples/web-app.architecture.json'), 'utf8'),
  );
  assert.equal(webAppInput.meta.subtitle, undefined, 'fixture must omit meta.subtitle');
  const webAppHtml = fs.readFileSync(path.join(repoRoot, CHECKED_IN_EXAMPLES.architecture), 'utf8');
  assert.doesNotMatch(webAppHtml, /class="subtitle"/);
});
