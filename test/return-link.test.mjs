import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderDiagramHtml } from '../archify/renderers/shared/cli.mjs';
import { loadViewerStyles } from '../archify/renderers/shared/svg-bake.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(repoRoot, 'archify/bin/archify.mjs');
const template = fs.readFileSync(path.join(repoRoot, 'archify/assets/template.html'), 'utf8');
const button = /<button id="btn-return" type="button" data-return-href="([^"]*)" title="[^"]*">\s*<span class="return-icon" aria-hidden="true">&#10005;<\/span>\s*<span>([^<]*)<\/span>\s*<\/button>/;
const examples = {
  architecture: 'web-app.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
  erd: 'orders.erd.json',
  tree: 'payment-platform.tree.json',
  class: 'payments.class.json',
  timeline: 'payment-incident.timeline.json',
  waterfall: 'checkout-request.waterfall.json',
};

function run(t, command, type, mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-return-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const spec = JSON.parse(fs.readFileSync(path.join(repoRoot, 'archify/examples', examples[type]), 'utf8'));
  mutate?.(spec);
  const input = path.join(dir, 'in.json');
  const output = path.join(dir, 'out.html');
  fs.writeFileSync(input, JSON.stringify(spec));
  const args = command === 'render' ? [cli, 'render', type, input, output] : [cli, 'validate', type, input];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  return { ...result, html: command === 'render' && result.status === 0 ? fs.readFileSync(output, 'utf8') : '' };
}

test('meta.return ends every diagram toolbar with a close control; unset pages have none', (t) => {
  const unset = run(t, 'render', 'architecture');
  assert.equal(unset.status, 0, unset.stderr);
  assert.ok(!unset.html.includes('<button id="btn-return"'));

  for (const type of Object.keys(examples)) {
    const { status, stderr, html } = run(t, 'render', type, (spec) => {
      spec.meta.return = { href: 'https://example.com/docs?a=1&b=2#diagrams' };
    });
    assert.equal(status, 0, `${type}: ${stderr}`);
    const match = html.match(button);
    assert.ok(match, `${type}: close control rendered`);
    assert.equal(match[1], 'https://example.com/docs?a=1&amp;b=2#diagrams', `${type}: href attribute-escaped`);
    assert.equal(match[2], 'Close', `${type}: default label`);
    assert.match(html, /<button id="btn-return"[^>]*>(?:(?!<button)[\s\S])*?<\/button>\s*<\/div>\s*<div class="container">/,
      `${type}: close control is the last toolbar child`);
  }
});

test('the default close label follows meta.locale; an authored label is shown verbatim', (t) => {
  const localized = run(t, 'render', 'architecture', (spec) => {
    spec.meta.locale = 'zh-CN';
    spec.meta.return = { href: '../index.html' };
  });
  assert.equal(localized.status, 0, localized.stderr);
  assert.equal(localized.html.match(button)?.[2], '关闭');

  // Authored text is neither localized nor read as a replacement pattern.
  const authored = run(t, 'render', 'architecture', (spec) => {
    spec.meta.return = { href: '../index.html', label: '<b>{{i18n:viewer.common.close}} $&' };
  });
  assert.equal(authored.status, 0, authored.stderr);
  assert.equal(authored.html.match(button)?.[2], '&lt;b&gt;{{i18n:viewer.common.close}} $&amp;');
});

test('validate accepts http(s) and relative return links and rejects other schemes, protocol-relative forms and unparseable URLs', (t) => {
  for (const href of ['https://github.com/owner/repo#readme', 'HTTP://example.com/', '../index.html', '/docs/', 'docs//index.html', '?view=all']) {
    const { status, stderr } = run(t, 'validate', 'architecture', (spec) => { spec.meta.return = { href }; });
    assert.equal(status, 0, `${JSON.stringify(href)}: ${stderr}`);
  }
  for (const href of ['javascript:alert(1)', 'JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'mailto:a@example.com', 'file:///etc/hosts', ' https://example.com', 'https://',
    'https://example.com:65536/', '//[bad/',
    // A leading // or \\ names a host, and browsers read \ as /, so mixed forms count too.
    '//example.com/path', '\\\\example.com\\path', '/\\example.com/path', '\\/example.com/path']) {
    const { status, stderr } = run(t, 'validate', 'architecture', (spec) => { spec.meta.return = { href }; });
    assert.notEqual(status, 0, `${JSON.stringify(href)} must be rejected`);
    assert.match(stderr, /\/meta\/return\/href/, JSON.stringify(href));
  }
  const blank = run(t, 'validate', 'architecture', (spec) => { spec.meta.return = { href: '../index.html', label: '   ' }; });
  assert.notEqual(blank.status, 0, 'a blank label must be rejected');
  assert.match(blank.stderr, /\/meta\/return\/label/);
});

test('rendering without schema validation still drops unsafe return links', () => {
  const render = (meta, page = template) => renderDiagramHtml({ template: page, diagramType: 'architecture', meta: { title: 'T', ...meta }, svg: '<svg></svg>', cards: [] });
  assert.ok(!render({ return: { href: 'javascript:alert(1)' } }).includes('<button id="btn-return"'));
  assert.ok(!render({ return: { href: 'java\nscript:alert(1)' } }).includes('<button id="btn-return"'));
  assert.ok(!render({ return: { href: 'https://example.com:65536/' } }).includes('<button id="btn-return"'));
  assert.ok(!render({ return: { href: '//example.com/path' } }).includes('<button id="btn-return"'));
  assert.ok(!render({ return: { href: '\\\\example.com\\path' } }).includes('<button id="btn-return"'));
  assert.match(render({ return: { href: 'https://example.com/' } }), button);
  assert.equal(render({ return: { href: 'https://example.com/', label: '   ' } }).match(button)?.[2], 'Close', 'a blank label keeps the default');
  // The length limit counts code points, as the schema's maxLength does.
  assert.match(render({ return: { href: '😀'.repeat(2048) } }), button);
  assert.ok(!render({ return: { href: '😀'.repeat(2049) } }).includes('<button id="btn-return"'));
  // A custom template without a complete section must not drop an authored control silently.
  const legacy = template.replace(/^ *<!-- ARCHIFY:RETURN_START -->[\s\S]*?<!-- ARCHIFY:RETURN_END -->\n/m, '');
  const truncated = legacy.replace('</body>', '    <!-- ARCHIFY:RETURN_START -->\n    <!-- ARCHIFY:RETURN_END -->\n</body>');
  assert.doesNotThrow(() => render({}, legacy));
  for (const page of [legacy, truncated]) {
    assert.throws(() => render({ return: { href: 'https://example.com/' } }, page), /meta\.return requires a complete/);
  }
});

test('story and PR stages keep their toolbar CSS free of the close control', () => {
  const { css } = loadViewerStyles().toolbar;
  assert.match(css, /#btn-export/, 'toolbar CSS was extracted');
  assert.doesNotMatch(css, /btn-return|return-icon/);
});
