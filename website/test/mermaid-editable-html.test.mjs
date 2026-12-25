import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { archifyBrowserRendererPlugin } from '../scripts/archify-vite-plugin.mjs';
import { parseMermaidToArchify } from '../src/lib/mermaid-to-archify.mjs';
import { MERMAID_PRESETS } from '../src/lib/mermaid-presets.mjs';
import { compileWorkflow } from '../../archify/renderers/workflow/workflow-compiler.mjs';
import { renderSequence } from '../../archify/renderers/sequence/render-sequence.mjs';
import { stageViewerTemplate, VIEWER_TEMPLATE_PUBLIC_PATH } from '../scripts/stage-public.mjs';
import {
  VIEWER_TEMPLATE_PATH,
  assembleEditableHtml,
  neutralizeClosingScriptTags,
  resolveDirectEditMode,
  sanitizeEditableSvg,
} from '../src/lib/mermaid-editable-html.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEMPLATE_HTML = fs.readFileSync(path.join(REPO_ROOT, 'archify', 'assets', 'template.html'), 'utf8');

test('resolveDirectEditMode enforces movable for workflow/lifecycle/erd/class and labels for sequence/timeline', () => {
  assert.equal(resolveDirectEditMode('workflow'), 'movable');
  assert.equal(resolveDirectEditMode('lifecycle'), 'movable');
  assert.equal(resolveDirectEditMode('sequence'), 'labels');
  assert.equal(resolveDirectEditMode('erd'), 'movable');
  assert.equal(resolveDirectEditMode('class'), 'movable');
  assert.equal(resolveDirectEditMode('timeline'), 'labels');
  assert.throws(() => resolveDirectEditMode('waterfall'), /Unsupported editable HTML diagram type/);
});

test('neutralizeClosingScriptTags escapes case-insensitive closing script tags', () => {
  assert.equal(neutralizeClosingScriptTags('ok </script> </SCRIPT>'), 'ok <\\/script> <\\/script>');
});

test('sanitizeEditableSvg enforces namespace, rejects unsafe tags/handlers, and locks sequence columns', () => {
  const clean = sanitizeEditableSvg('<svg viewBox="0 0 100 50"><rect width="10" height="10"/></svg>', {
    diagramType: 'workflow',
  });
  assert.match(clean, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(clean, /data-diagram-type="workflow"/);

  const seq = sanitizeEditableSvg('<svg viewBox="0 0 100 50"><rect width="10" height="10"/></svg>', {
    diagramType: 'sequence',
  });
  assert.match(seq, /data-sequence-column-fit="spread"/);

  assert.throws(() => sanitizeEditableSvg('<div>nope</div>'), /single root <svg>/);
  assert.throws(() => sanitizeEditableSvg('<svg xmlns="http://evil.example"><rect/></svg>'), /invalid SVG namespace/);
  assert.throws(() => sanitizeEditableSvg('<svg><script>alert(1)</script></svg>'), /unsafe markup/);
  assert.throws(() => sanitizeEditableSvg('<svg onload="alert(1)"></svg>'), /unsafe markup/);
  assert.throws(() => sanitizeEditableSvg('<svg><foreignObject><body/></foreignObject></svg>'), /unsafe markup/);
});

test('assembleEditableHtml builds standalone workflow HTML with escaping, theme, preset, and locale', () => {
  const preset = MERMAID_PRESETS.find((p) => p.id === 'checkout-retry');
  const maliciousTitle = 'Checkout </script><img src=x onerror=alert(1)> $&';
  const parsed = parseMermaidToArchify(preset.code, { title: maliciousTitle, titleOverride: true });
  assert.equal(parsed.ok, true);
  const rendered = compileWorkflow({ workflow: parsed.diagram, qualityProfile: 'standard' });
  assert.equal(rendered.ok, true, rendered.error);

  const html = assembleEditableHtml({
    templateHtml: TEMPLATE_HTML,
    svg: rendered.svg,
    diagram: parsed.diagram,
    diagramType: 'workflow',
    title: maliciousTitle,
    theme: 'light',
    preset: 'sketch',
    locale: 'zh',
    preview: false,
  });

  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<html lang="zh-CN" data-theme="light" data-preset="sketch">/);
  assert.match(html, /var theme="light";/);
  assert.match(html, /function resolveInitial\(\)[\s\S]{0,260}return "light";/);
  assert.match(html, /id="archify-i18n-data"/);
  const svgOpenTag = html.match(/<svg\b[^>]*>/)?.[0] || '';
  assert.match(svgOpenTag, /data-diagram-type="workflow"/);
  assert.doesNotMatch(svgOpenTag, /data-sequence-column-fit/);
  assert.doesNotMatch(html, /data-archify-preview-bridge/);
  assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/);
  assert.match(html, /&lt;\/script&gt;&lt;img src=x onerror=alert\(1\)&gt; \$&amp;/);
  assert.doesNotMatch(html, /<!-- ARCHIFY:(?:SVG_SLOT_START|CARDS_SLOT_START|I18N_DATA) -->/);
  assert.doesNotMatch(html, /\{\{i18n:/);
  assert.match(html, /movable/);
});

test('assembleEditableHtml preserves sequence labels mode and injects preview bridge only when preview=true', () => {
  const preset = MERMAID_PRESETS.find((p) => p.id === 'oauth2-sequence');
  const parsed = parseMermaidToArchify(preset.code, { title: 'OAuth Flow' });
  assert.equal(parsed.ok, true);
  const svg = renderSequence(parsed.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });

  const previewHtml = assembleEditableHtml({
    templateHtml: TEMPLATE_HTML,
    svg,
    diagram: parsed.diagram,
    diagramType: 'sequence',
    title: 'OAuth Flow',
    theme: 'dark',
    preset: 'blueprint',
    locale: 'en',
    preview: true,
    autoEnterEdit: true,
  });

  assert.match(previewHtml, /<html lang="en" data-theme="dark" data-preset="blueprint">/);
  assert.match(previewHtml, /data-sequence-column-fit="/);
  assert.match(previewHtml, /data-diagram-type="sequence"/);
  assert.match(previewHtml, /labels mode/);
  assert.match(previewHtml, /data-archify-preview-bridge/);
  assert.match(previewHtml, /Archify\.directEdit\.toggle\(\)/);
});

test('assembleEditableHtml supports lifecycle movable mode', () => {
  const lifecycleSvg = '<svg viewBox="0 0 640 320" data-lifecycle-layout="main-path-v3"><g data-node-id="draft"></g></svg>';
  const html = assembleEditableHtml({
    templateHtml: TEMPLATE_HTML,
    svg: lifecycleSvg,
    diagram: { diagram_type: 'lifecycle', states: [{ id: 'draft', label: 'Draft' }], transitions: [] },
    diagramType: 'lifecycle',
    title: 'Order States',
    theme: 'dark',
    preset: 'classic',
    locale: 'en',
    preview: false,
  });

  const svgOpenTag = html.match(/<svg\b[^>]*>/)?.[0] || '';
  assert.match(svgOpenTag, /data-diagram-type="lifecycle"/);
  assert.doesNotMatch(svgOpenTag, /data-sequence-column-fit/);
  assert.match(html, /Offline Direct Edit \(movable\)/);
});

test('stageViewerTemplate copies template.html with software notices to public staging path', (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-viewer-template-'));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  assert.equal(VIEWER_TEMPLATE_PUBLIC_PATH, VIEWER_TEMPLATE_PATH);
  stageViewerTemplate(REPO_ROOT, outDir);
  const stagedPath = path.join(outDir, VIEWER_TEMPLATE_PUBLIC_PATH);
  assert.equal(fs.existsSync(stagedPath), true);
  const staged = fs.readFileSync(stagedPath, 'utf8');
  assert.match(staged, /id="archify-software-notices"/);
  assert.match(staged, /ARCHIFY:SVG_SLOT_START/);
  assert.throws(() => stageViewerTemplate(REPO_ROOT, outDir), /Duplicate public URL/);
});

test('archifyBrowserRendererPlugin transforms diagnostics.mjs so getContext works without Node process', () => {
  const diagnosticsPath = path.join(REPO_ROOT, 'archify', 'renderers', 'shared', 'diagnostics.mjs');
  const source = fs.readFileSync(diagnosticsPath, 'utf8');
  const plugin = archifyBrowserRendererPlugin();
  const transformed = plugin.transform(source, diagnosticsPath);
  assert.ok(transformed?.code, 'expected transform output for diagnostics.mjs');
  assert.doesNotMatch(transformed.code, /process\.env\.ARCHIFY_DIAGNOSTIC_FORMAT/);
  assert.doesNotMatch(transformed.code, /rendererContext\(\)\s*\?\?\s*process\b/);

  const match = transformed.code.match(/getContext:\s*(\(\)\s*=>[^\n]+),\s*$/m);
  assert.ok(match, 'expected transformed getContext line');
  const getContext = vm.runInNewContext(`(${match[1]})`, { rendererContext: () => undefined });
  const fallback = getContext();
  assert.deepEqual(Object.keys(fallback.env), []);
  assert.equal(fallback.argv.length, 0);
  assert.equal(fallback.cwd(), '/');
});
