import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { viewerCssSources } from '../scripts/generate-viewer.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function linguistGenerated(relativePath) {
  const output = execFileSync(
    'git',
    ['check-attr', 'linguist-generated', '--', relativePath],
    { cwd: repoRoot, encoding: 'utf8' },
  ).trim();
  return output.slice(output.lastIndexOf(':') + 1).trim();
}

test('repository language metadata separates generated artifacts from implementation source', () => {
  for (const generatedPath of [
    'archify/assets/template.html',
    'examples/web-app-rendered.html',
    'examples/web-app.html',
    'docs/cases/mco-runtime.architecture.evidence.json',
    'docs/cases/explainer/finalize-delivery.html',
    'experiments/mco-showcase/mco-runtime.html',
    'archify/renderers/shared/generated-brand-marks.mjs',
    'archify/renderers/shared/generated-architecture.mjs',
    'archify/renderers/shared/generated-validators.mjs',
  ]) {
    assert.equal(
      linguistGenerated(generatedPath),
      'true',
      `${generatedPath} must be excluded from GitHub language statistics`,
    );
  }

  for (const sourcePath of [
    'viewer/template.source.html',
    'viewer/fonts.css',
    ...viewerCssSources.map((file) => `viewer/${file}`),
    'viewer/reader-layout.js',
    'viewer/viewer-chrome-layout.js',
    'viewer/viewer-camera.js',
    'viewer/semantic-radar.js',
    'viewer/motion-governor.js',
    'viewer/node-finder.js',
    'viewer/intent-trace.js',
    'viewer/legend-preview.js',
    'viewer/route-probe.js',
    'viewer/focus.js',
    'viewer/export.js',
    'viewer/export-cleanup.js',
    'scripts/generate-viewer.mjs',
    'archify/renderers/shared/geometry.mjs',
  ]) {
    assert.equal(
      linguistGenerated(sourcePath),
      'unspecified',
      `${sourcePath} must remain visible as implementation source`,
    );
  }
});
