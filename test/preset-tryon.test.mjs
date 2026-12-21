import { runRendererInProcess, successfulStdout } from './helpers/renderer.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-preset-tryon-'));

const CASES = {
  architecture: 'web-app.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
};

async function render(mode, preset) {
  const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', CASES[mode]), 'utf8'));
  if (preset === undefined) delete source.meta.visual_preset;
  else source.meta.visual_preset = preset;
  source.meta.animation = 'none';
  const fixtureName = preset || 'default';
  const input = path.join(tmp, `${mode}-${fixtureName}.json`);
  const output = path.join(tmp, `${mode}-${fixtureName}.html`);
  fs.writeFileSync(input, JSON.stringify(source));
  successfulStdout(await runRendererInProcess([path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`), input, output]));
  return fs.readFileSync(output, 'utf8');
}

function svgBlock(html) {
  return html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';
}

function presetRuntime(html) {
  return html.match(/Archify\.preset\s*=\s*\(function\s*\(\)\s*\{[\s\S]*?\n\}\)\(\);/)?.[0] || '';
}

test('all five renderers expose one reader-controlled visual style picker', async () => {
  for (const mode of Object.keys(CASES)) {
    const html = await render(mode);
    assert.match(html, /id="btn-preset"[^>]+aria-haspopup="menu"[^>]+aria-controls="preset-menu"/, mode);
    assert.match(html, /id="preset-label"/, mode);
    assert.match(html, /title="Choose visual style \(S cycles\)"/, mode);
    assert.match(html, /id="preset-menu" role="menu" aria-label="Visual style"/, mode);
    for (const preset of ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook']) {
      assert.match(html, new RegExp(`data-preset-value="${preset}"[^>]+role="menuitemradio"`), `${mode}: ${preset}`);
    }
    assert.match(html, /Archify\.preset\s*=\s*\(function\s*\(\)/, mode);
    assert.match(fs.readFileSync(path.join(skillRoot, '../viewer/template.source.html'), 'utf8'), /S -> cycle visual style/, mode);
  }
});

test('style selection synchronizes page, picker, and canonical SVG without touching geometry', async () => {
  const html = await render('architecture');
  const runtime = presetRuntime(html);
  assert.match(runtime, /\['classic',\s*'signal-flow',\s*'blueprint',\s*'editorial',\s*'sketch',\s*'pastel',\s*'playbook',\s*'notebook'\]/);
  assert.match(runtime, /html\.setAttribute\('data-preset',\s*preset\)/);
  assert.match(runtime, /svg\.setAttribute\('data-preset',\s*preset\)/);
  assert.match(runtime, /data-preset-option/);
  assert.match(runtime, /option\.setAttribute\('aria-checked',\s*String\(selected\)\)/);
  assert.match(runtime, /return\s*\{\s*cycle:\s*cycle,\s*apply:\s*apply,\s*current:\s*current,\s*authored:\s*authored,\s*open:\s*open,\s*close:\s*close,\s*isOpen:\s*isOpen\s*\}/);
});

test('omitted visual preset opens as Classic and theme switching cannot change it', async () => {
  const html = await render('architecture');
  const themeRuntime = html.match(/Archify\.theme\s*=\s*\(function\s*\(\)\s*\{[\s\S]*?\n\}\)\(\);/)?.[0] || '';
  assert.match(html, /<html lang="en" data-theme="dark" data-preset="classic">/);
  assert.match(svgBlock(html), /<svg\b[^>]* data-preset="classic"/);
  assert.match(themeRuntime, /html\.setAttribute\('data-theme',\s*theme\)/);
  assert.doesNotMatch(themeRuntime, /data-preset|Archify\.preset/);
});

test('style picker follows the accessible menu-button interaction contract', async () => {
  const html = await render('architecture');
  const runtime = presetRuntime(html);
  assert.match(runtime, /function open\(focusLast\)/);
  assert.match(runtime, /function close\(focusTrigger\)/);
  assert.match(runtime, /e\.key\s*===\s*'ArrowDown'\s*\|\|\s*e\.key\s*===\s*'ArrowUp'/);
  assert.match(runtime, /e\.key\s*===\s*'Escape'/);
  assert.match(runtime, /e\.key\s*===\s*'Tab'/);
  assert.match(runtime, /case\s*'Home':/);
  assert.match(runtime, /case\s*'End':/);
  assert.match(runtime, /document\.addEventListener\('click'/);
  assert.match(html, /\.preset-option-swatch\.editorial/);
  assert.match(
    html,
    /@media \(max-width:\s*720px\)[\s\S]*?\.toolbar\s*\{[\s\S]*?position:\s*relative/,
    'the mobile toolbar must preserve its stacking context so the fixed preset menu stays above the diagram',
  );
});

test('style try-on is session-only and unavailable to passive embeds', async () => {
  const html = await render('workflow', 'signal-flow');
  const runtime = presetRuntime(html);
  assert.match(runtime, /html\.getAttribute\('data-embed'\)\s*===\s*'true'/);
  assert.doesNotMatch(runtime, /localStorage|sessionStorage|history\.|location\.|URLSearchParams/);
  assert.match(html, /html\[data-embed="true"\] \.toolbar/);
  assert.match(html, /@media print/);
});

test('same topology keeps identical canonical SVG geometry across all eight styles', async () => {
  const normalize = (svg) => svg.replace(/ data-preset="(?:classic|signal-flow|blueprint|editorial|sketch|pastel|playbook|notebook)"/, '');
  const variants = [];
  for (const preset of ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook']) {
    variants.push(normalize(svgBlock(await render('architecture', preset))));
  }
  for (let i = 1; i < variants.length; i += 1) {
    assert.equal(variants[i], variants[0]);
  }
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
