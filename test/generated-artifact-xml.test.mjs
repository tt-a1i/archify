import { fixtureRoot } from './helpers/site-artifacts.mjs';
import { stageSite } from '../website/scripts/stage-public.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractSvgs, parseXml } from './helpers/xml.mjs';
import { parseExplainer } from '../archify/explainer/parse.mjs';
import { renderExplainer } from '../archify/explainer/render.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const repoRoot = path.resolve(skillRoot, '..');
const artifactRoots = [
  'archify/examples',
  'docs',
  'examples',
  'experiments',
];

function trackedHtmlArtifacts(generated) {
  const tracked = spawnSync('git', ['ls-files', '-z', '--', ...artifactRoots], {
    cwd: repoRoot,
    encoding: 'buffer',
  });
  assert.equal(tracked.status, 0, tracked.stderr.toString());
  return tracked.stdout.toString()
    .split('\0')
    .filter((entry) => entry.endsWith('.html') && !generated.has(entry))
    .sort();
}

test('artifact SVG extraction follows HTML quoting and preserves SVG document boundaries', () => {
  const extracted = extractSvgs(`
    <script>const ignored = '<svg data-node-label></svg>';</script>
    <template><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/></template>
    <iframe srcdoc='&lt;svg xmlns=&quot;http://www.w3.org/2000/svg&quot;&gt;&lt;svg viewBox=&quot;0 0 1 1&quot;/&gt;&lt;/svg&gt;'></iframe>
  `);
  assert.equal(extracted.direct.length, 1, 'template SVG is markup while script text is not');
  assert.equal(extracted.embedded.length, 1, 'srcdoc contributes one top-level SVG document');
  for (const svg of [...extracted.direct, ...extracted.embedded]) assert.doesNotThrow(() => parseXml(svg));

  const inheritedNamespace = extractSvgs(`
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
      <svg><use xlink:href="#icon"/></svg>
    </svg>
  `);
  assert.equal(inheritedNamespace.direct.length, 1, 'nested SVG remains inside its XML document');
  assert.doesNotThrow(() => parseXml(inheritedNamespace.direct[0]));
});

test('tracked and staged HTML embed well-formed XML SVG', async () => {
  const root = fixtureRoot();
  await stageSite(repoRoot, root);
  const generated = new Map(fs.readdirSync(root, { recursive: true })
    .filter(file => file.endsWith('.html'))
    .map(file => ['docs/' + file.split(path.sep).join('/'), path.join(root, file)]));
  for (const name of fs.readdirSync(path.join(repoRoot, 'docs/cases')).filter(name => name.endsWith('.architecture.json'))) {
    assert(generated.has('docs/cases/' + name.replace(/\.json$/, '.html')), name);
  }
  const artifacts = trackedHtmlArtifacts(generated);
  const checkoutArtifact = 'examples/checkout-platform-delta.html';
  assert.ok(artifacts.includes(checkoutArtifact), 'expected the tracked Checkout compare artifact');
  let checkoutSvgs;

  for (const relative of [...artifacts, ...generated.keys()]) {
    const html = fs.readFileSync(generated.get(relative) ?? path.join(repoRoot, relative), 'utf8');
    const extracted = extractSvgs(html);
    if (relative === checkoutArtifact) checkoutSvgs = extracted;
    const svgs = [...extracted.direct, ...extracted.embedded];
    if (svgs.length === 0) continue;
    for (const [index, svg] of svgs.entries()) {
      assert.doesNotThrow(
        () => parseXml(svg),
        `${relative}: SVG ${index + 1} must be well-formed XML`,
      );
    }
  }

  assert.equal(checkoutSvgs?.direct.length, 1, 'Checkout must contain one comparison SVG');
  assert.equal(checkoutSvgs?.embedded.length, 2, 'Checkout must retain its base/head SVG snapshots');
});

test('freshly rendered Explainer HTML embeds well-formed XML SVG including source icons', () => {
  const parsed = parseExplainer([
    '# Source icon XML contract {#source-xml}',
    '',
    'Fresh Explainer source card icons must serialize as well-formed XML.',
    '',
    '@meta locale=en style=product',
    '@source spec title="Spec" url=https://example.com/spec',
    '',
    '## Overview {#overview}',
    '',
    'Cited claim.[](source:spec)',
    '',
  ].join('\n'));
  assert.equal(parsed.diagnostics.length, 0, JSON.stringify(parsed.diagnostics));
  const html = renderExplainer(parsed.document);
  const extracted = extractSvgs(html);
  const svgs = [...extracted.direct, ...extracted.embedded];
  assert.ok(svgs.some((svg) => svg.includes('data-source-kind="code"')), 'expected source-kind icon SVGs');
  for (const [index, svg] of svgs.entries()) {
    assert.doesNotThrow(() => parseXml(svg), `fresh Explainer SVG ${index + 1} must be well-formed XML`);
  }
});

test('legacy example URLs redirect to the current canonical artifacts', () => {
  for (const [legacy, canonical] of [
    ['examples/workflow-agent-tool-call.html', 'workflow-agent-tool-call-rendered.html'],
    ['examples/sequence-cache-miss.html', 'sequence-cache-miss-request.html'],
  ]) {
    const html = fs.readFileSync(path.join(repoRoot, legacy), 'utf8');
    assert.match(html, new RegExp(`<link rel="canonical" href="${canonical}">`));
    assert.match(
      html,
      new RegExp(`window\\.location\\.replace\\("${canonical}" \\+ window\\.location\\.search \\+ window\\.location\\.hash\\)`),
      `${legacy} must preserve query parameters and deep-link fragments`,
    );
    assert.equal(fs.existsSync(path.join(repoRoot, 'examples', canonical)), true);
  }
});
