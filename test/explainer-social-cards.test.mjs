import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { runCli } from '../archify/bin/cli/dispatch.mjs';
import { compileExplainerDiagram } from '../archify/explainer/diagrams.mjs';
import { prepareExplainer } from '../archify/explainer/prepare.mjs';
import { renderExplainer } from '../archify/explainer/render.mjs';
import { buildSocialCards } from '../archify/explainer/social-cards.mjs';
import { run } from './helpers/cli.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const example = fileURLToPath(new URL('../archify/examples/delivery.explainer.json', import.meta.url));
const markdown = fileURLToPath(new URL('../docs/cases/explainer/p99-tail-latency.archify.md', import.meta.url));
const prepare = inputPath => prepareExplainer(fs.readFileSync(inputPath, 'utf8'), { inputPath });
const attr = (node, name) => node.attrs?.find(item => item.name === name)?.value;
const text = node => node.value ?? (node.childNodes || []).map(text).join('');
function cards(html) {
  const walk = node => attr(node, 'data-page') ? [node] : (node.childNodes || []).flatMap(walk);
  return walk(parse(html));
}

test('social cards paginate a real Explainer with numbered citations and offline palettes', async () => {
  const bundle = await prepare(example);
  for (const theme of ['light', 'dark']) {
    for (const preset of ['playbook', 'sketch', 'classic']) {
      const { html, cardCount } = buildSocialCards(bundle, { theme, preset });
      assert.match(html, new RegExp(`<html [^>]*data-theme="${theme}" data-preset="${preset}"`));
      assert.doesNotMatch(html, /https?:\/\/|<script[^>]+\bsrc=|@import\b/i);
      for (const font of ['Excalifont', 'JetBrains Mono']) {
        assert.match(html, new RegExp(`@font-face[^}]+font-family: '${font}'[^}]+data:font/woff2;base64,`));
      }
      const pages = cards(html);
      assert.equal(cardCount, pages.length);
      assert.ok(pages.length >= bundle.document.panels.length + 2);
      for (const [i, page] of pages.entries()) {
        assert.equal(attr(page, 'width'), '1080');
        assert.equal(attr(page, 'height'), '1440');
        assert.equal(attr(page, 'data-page'), String(i + 1));
      }
      assert.equal(attr(pages[0], 'data-kind'), 'cover');
      assert.ok(text(pages[0]).includes(bundle.document.meta.title));
      assert.match(text(pages[0]), /数据库查询/);
      assert.match(text(pages[1]), /\[1\]/);
      assert.equal(attr(pages.at(-1), 'data-kind'), 'summary');
      assert.match(text(pages.at(-1)), /Redis SET/);
    }
  }
});

async function deckFor(block) {
  const input = {
    schema_version: 1, diagram_type: 'explainer', meta: { id: 'cache', title: 'Cache', locale: 'en' },
    answer: { summary: 'The API reads Redis.' }, sources: [],
    panels: [{ id: 'request', title: 'Request', blocks: [block] }],
  };
  return buildSocialCards(await prepareExplainer(JSON.stringify(input), { inputPath: example })).html;
}

test('comparison cards keep the assessment alongside a custom verdict without repeating text', async () => {
  const html = await deckFor({ type: 'comparison', id: 'cost', columns: ['A', 'B'], rows: [
    { id: 'price', label: 'Cost', cells: [
      { assessment: 'good', verdict: 'Cheap', text: 'Free tier' },
      { assessment: 'caution', verdict: 'Metered', text: 'Metered' },
    ] },
  ] });
  const body = cards(html).slice(1, -1).map(text).join('');
  assert.match(body, /A\s*·\s*Favorable\s*·\s*Cheap\s*·\s*Free tier/);
  assert.match(body, /B\s*·\s*Tradeoff\s*·\s*Metered/);
  assert.equal(body.match(/Metered/g).length, 1);
});

test('change cards name and highlight only the modified parallel edge', async () => {
  const spec = compileExplainerDiagram('sequence', [
    'actor api | API | backend', 'actor redis | Redis | database', 'api | redis | Read', 'api | redis | Write',
  ], { id: 'messages' });
  const block = { type: 'diagram', id: 'messages', diagramType: 'sequence', spec,
    changes: [{ target: 'api-to-redis-2', change: 'modified' }] };
  const html = await deckFor(block);
  const body = cards(html).slice(1, -1).map(text).join('');
  assert.match(body, /Modified · API → Redis · Write/);
  assert.doesNotMatch(body, /Read/);
  const { media } = JSON.parse(html.match(/id="card-data">([^<]+)<\/script>/)[1]);
  const svg = Buffer.from(media[0].split(',')[1], 'base64').toString();
  const marked = svg.match(/<\w+[^>]*data-explainer-change="modified"[^>]*>/g);
  assert.ok(marked?.length && marked.every(tag => tag.includes('data-edge-id="api-to-redis-2"')));
  assert.ok(svg.includes('[data-explainer-change="modified"]') && svg.includes('stroke:var(--explainer-change)'));

  spec.messages[0].label = 'Write';
  const repeated = cards(await deckFor(block)).slice(1, -1).map(text).join('');
  assert.match(repeated, /api-to-redis-2/);
  assert.doesNotMatch(repeated, /api-to-redis-1/);
});

test('long panels continue without losing or executing authored code', async () => {
  const input = JSON.parse(fs.readFileSync(example));
  const snippet = '</script><script>window.injected=1</script>';
  const rows = Array.from({ length: 70 }, (_, i) => 'literal-row-' + String(i).padStart(2, '0'));
  input.panels = [{ id: 'code', title: 'A literal example', blocks: [
    { type: 'snippet', id: 'snippet', language: 'html', text: [snippet, ...rows].join('\n') },
  ] }];
  const bundle = await prepareExplainer(JSON.stringify(input), { inputPath: example });
  const { html } = buildSocialCards(bundle);
  const content = cards(html).filter(card => attr(card, 'data-kind') === 'content');
  assert.ok(content.length > 1);
  assert.doesNotMatch(html, /<script>window\.injected/);
  const rendered = content.map(text).join('');
  assert.ok(rendered.includes(snippet));
  assert.deepEqual(rendered.match(/literal-row-\d+/g), rows);
});

test('a JSON draft keeps metric limits, typical-value qualifications and local image bytes', async () => {
  const cwd = createScratchDirectory(path.join(os.tmpdir(), 'archify-metrics-'));
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1EAAAAASUVORK5CYII=';
  fs.writeFileSync(path.join(cwd, 'pixel.png'), Buffer.from(pixel, 'base64'));
  fs.writeFileSync(path.join(cwd, 'draft.json'), JSON.stringify({
    schema_version: 1, diagram_type: 'explainer', meta: { title: 'Latency & throughput', locale: 'en', id: 'metrics' },
    answer: { summary: 'Measure the slow path.' }, sources: [],
    panels: [{ title: 'Request time', id: 'timing', blocks: [
      { type: 'metric', id: 'latency', label: 'P99', value: 120, limit: 100, unit: 'ms', typical: true },
      { type: 'metric', id: 'budget', label: 'Total', limit: 200, unit: 'ms' },
      { type: 'image', id: 'sample', path: 'pixel.png', alt: 'A local file' },
    ] }],
  }));
  const result = await runCli(['explainer', 'cards', 'draft.json', 'cards.html', '--json'], { cwd, capture: true });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const deck = fs.readFileSync(JSON.parse(result.stdout).output, 'utf8');
  const pages = cards(deck);
  assert.ok(deck.includes('data:image/png;base64,' + pixel));
  assert.ok(!deck.includes('pixel.png'));
  const body = pages.slice(1, -1).map(text).join('');
  assert.match(body, /120ms \/ 100ms/);
  assert.match(body, /Typical value/);
  assert.match(body, /Limit 200ms/);
  assert.match(body, /A local file/);
});

test('cards CLI accepts Markdown and the frozen HTML without its draft, with identical receipts and bytes', async () => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-cards-'));
  const bundle = await prepare(markdown);
  const frozen = path.join(dir, 'standalone.html');
  fs.writeFileSync(frozen, renderExplainer(bundle.document, { ...bundle, preparedBundle: bundle }));
  const options = { theme: 'dark', preset: 'playbook' };
  const expected = buildSocialCards(bundle, options);
  assert.doesNotMatch(expected.html, /https?:\/\/|htmlGzip|archify-explainer-prepared/);
  assert.ok(!expected.html.includes(markdown));
  const pages = cards(expected.html);
  assert.ok(pages.some(page => attr(page, 'data-kind') === 'diagram'));
  assert.ok(pages.some(page => attr(page, 'data-kind') === 'chart'));
  for (const input of [markdown, frozen]) {
    const result = run(['explainer', 'cards', input, 'cards.html', '--theme', 'dark', '--preset', 'playbook', '--json'],
      { cwd: dir, env: { ...process.env, ARCHIFY_CHROME: '' } });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.action, 'cards');
    assert.equal(receipt.cardCount, pages.length);
    assert.deepEqual([receipt.width, receipt.height, receipt.theme, receipt.preset], [1080, 1440, 'dark', 'playbook']);
    assert.equal(receipt.sha256, createHash('sha256').update(expected.html).digest('hex'));
    const out = fs.readFileSync(path.join(dir, 'cards.html'));
    assert.equal(receipt.bytes, out.length);
    assert.equal(createHash('sha256').update(out).digest('hex'), receipt.sha256);
  }
});

test('invalid inputs, output aliases and unavailable PNG export preserve existing artifacts', async () => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-cards-'));
  const output = path.join(dir, 'prior.html');
  const bundle = await prepare(example);
  const page = renderExplainer(bundle.document, { ...bundle, preparedBundle: bundle });
  const frozen = path.join(dir, 'frozen.html');
  fs.writeFileSync(frozen, page);
  fs.writeFileSync(output, 'keep me');
  for (const args of [
    [example, output, '--theme', 'blue'],
    [example, output, '--preset', 'unknown'],
    [example, output, '--png-dir', 'images'],
    [example, 'bad.html', '--png-dir', 'bad.html/images'],
    [output, 'other.html'],
    [frozen, frozen],
  ]) {
    const result = await runCli(['explainer', 'cards', ...args, '--json'],
      { cwd: dir, capture: true, env: { ...process.env, ARCHIFY_CHROME: '' } });
    assert.notEqual(result.status, 0, args.join(' '));
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, false);
    assert.ok(receipt.diagnostics[0].code);
    assert.equal(fs.readFileSync(output, 'utf8'), 'keep me');
    assert.ok(fs.readFileSync(frozen, 'utf8') === page);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['frozen.html', 'prior.html']);
  }
});
