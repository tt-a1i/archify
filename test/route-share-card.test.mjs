import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const repoRoot = path.resolve(skillRoot, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-route-share-card-'));

const CASES = {
  architecture: 'web-app.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
};

function render(mode, example) {
  const output = path.join(tmp, `${mode}.html`);
  execFileSync(process.execPath, [
    path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`),
    path.join(skillRoot, 'examples', example),
    output,
  ]);
  return fs.readFileSync(output, 'utf8');
}

function canonicalSvg(html) {
  return html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';
}

test('all five renderers inherit one resolved-only Route Share Card Export item', () => {
  for (const [mode, example] of Object.entries(CASES)) {
    const html = render(mode, example);
    assert.match(html, /data-action="route-share-card"[^>]*hidden disabled[^>]*>[\s\S]*?Route Share Card[\s\S]*?1200(?:&times;|×)630 PNG/, mode);
    assert.match(html, /function syncRouteShareItem\(\)/, mode);
    assert.match(html, /routeShareItem\.hidden\s*=\s*!snapshot;/, mode);
    assert.match(html, /routeShareItem\.disabled\s*=\s*!snapshot;/, mode);
    assert.match(html, /\.toolbar \.export-menu button\[hidden\]\s*\{\s*display:\s*none;?\s*\}/, mode);
    assert.doesNotMatch(html, /id="route-probe-share"|class="route-probe-share"/, mode);
    assert.doesNotMatch(canonicalSvg(html), /data-share-route(?:-|=)/, mode);
  }
});

function extractFunction(html, name) {
  const start = html.indexOf(`function ${name}(`);
  if (start === -1) return '';
  const open = html.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}') {
      depth -= 1;
      if (depth === 0) return html.slice(start, i + 1);
    }
  }
  return '';
}

test('Route Share Card menu lifecycle excludes hidden state from keyboard navigation', () => {
  const html = render('workflow', CASES.workflow);
  assert.match(html, /function open\(focusLast\)[\s\S]*?syncRouteShareItem\(\);/);
  assert.match(html, /items\(\)\.filter\(function\s*\(i\)\s*\{\s*return\s*!i\.hidden\s*&&\s*!i\.disabled;\s*\}\)/);
  assert.match(html, /function clear\(options\)[\s\S]*?Archify\.exportMenu\.syncRouteShare\(\)/);
  assert.match(html, /function showResult\(result,\s*options\)[\s\S]*?Archify\.exportMenu\.syncRouteShare\(\)/);
  assert.match(html, /html\[data-embed="true"\]\s*\.toolbar/);
  assert.match(html, /@media print[\s\S]*?\.toolbar/);
});

test('Route Share Card snapshots copy exact resolved node and relationship identity without rerouting', () => {
  const html = render('architecture', CASES.architecture);
  const snapshotBlock = extractFunction(html, 'exportSnapshot');
  const geometryBlock = extractFunction(html, 'hasDrawableGeometry');
  assert.match(snapshotBlock, /nodeIds:\s*activeNodeIds\.slice\(\)/);
  assert.match(snapshotBlock, /hops:\s*activeEdges\.length/);
  assert.match(snapshotBlock, /edges:\s*activeEdges\.map\(function\s*\(edge\)\s*\{/);
  assert.match(snapshotBlock, /key:\s*edge\.getAttribute\('data-edge-key'\)/);
  assert.match(snapshotBlock, /seenNodeIds\s*=\s*Object\.create\(null\)/);
  assert.match(snapshotBlock, /seenEdgeKeys\s*=\s*Object\.create\(null\)/);
  assert.match(snapshotBlock, /fragment\.getAttribute\('data-edge-from'\)\s*===\s*activeNodeIds\[index\]/);
  assert.match(snapshotBlock, /drawableFragments\s*=\s*fragments\.filter\(hasDrawableGeometry\)/);
  assert.match(snapshotBlock, /drawableFragments\.length\s*!==\s*1/);
  assert.match(snapshotBlock, /drawableFragments\[0\]\s*!==\s*edge/);
  assert.match(geometryBlock, /geometry\.getTotalLength/);
  assert.match(geometryBlock, /Number\.isFinite\(length\)\s*&&\s*length\s*>\s*0/);
  assert.match(geometryBlock, /nan\|infinity/i);
  assert.match(html, /exportSnapshot:\s*exportSnapshot/);
  assert.doesNotMatch(snapshotBlock, /shortestDirectedPath|outgoingByNode|reachableFrom|labelAt|nearest/i);
});

test('Route Share Card snapshot fails closed when the resolved DOM becomes stale or conflicting', () => {
  const html = render('workflow', CASES.workflow);
  const snapshotBlock = extractFunction(html, 'exportSnapshot');
  assert.match(snapshotBlock, /activeNodeIds\.length\s*<\s*2/);
  assert.match(snapshotBlock, /activeEdges\.length\s*!==\s*activeNodeIds\.length\s*-\s*1/);
  assert.match(snapshotBlock, /allNodes\.filter\(function\s*\(node\)/);
  assert.match(snapshotBlock, /!edge\s*\|\|\s*!svg\.contains\(edge\)/);
  assert.match(snapshotBlock, /!edgeKey\s*\|\|\s*seenEdgeKeys\[edgeKey\]/);
  assert.match(snapshotBlock, /!fragments\.every/);
  assert.match(snapshotBlock, /return null/);
});

test('Route variant decorates only a finite canonical clone with dedicated static attributes', () => {
  const html = render('architecture', CASES.architecture);
  const applyBlock = extractFunction(html, 'applyRouteSnapshot');
  assert.match(applyBlock, /snapshot\.edges\.length\s*!==\s*snapshot\.nodeIds\.length\s*-\s*1/);
  assert.match(applyBlock, /snapshot\.hops\s*!==\s*snapshot\.edges\.length/);
  assert.match(applyBlock, /matchedNodes\.length\s*!==\s*1/);
  assert.match(applyBlock, /matchedEdges\.every/);
  assert.match(applyBlock, /drawableMatches\s*=\s*matchedEdges\.filter\(hasDrawableGeometry\)/);
  assert.match(applyBlock, /drawableMatches\.length\s*!==\s*1/);
  assert.match(applyBlock, /data-share-route-match/);
  assert.match(applyBlock, /data-share-route-start/);
  assert.match(applyBlock, /data-share-route-middle/);
  assert.match(applyBlock, /data-share-route-end/);
  assert.match(applyBlock, /clone\.removeAttribute\('data-animation'\)/);
  assert.doesNotMatch(applyBlock, /setAttribute\('data-route-(?:match|step|start|end|active|journey)/);
  assert.match(html, /canonicalStateClean\s*&&\s*finiteSvgDimensions\s*&&\s*applyRouteSnapshot\(clone,\s*opts\.routeSnapshot\)/);
  assert.match(html, /Number\.isFinite\(vb\.width\)[\s\S]*?vb\.width\s*>\s*0\s*&&\s*vb\.height\s*>\s*0/);
  assert.ok(html.search(/var canonicalStateClean\s*=/) < html.search(/applyRouteSnapshot\(clone,\s*opts\.routeSnapshot\)/), 'canonical cleanup must precede route decoration');
});

test('clone-only Route styling retains context and distinguishes start, middle, and end without motion', () => {
  const html = render('dataflow', CASES.dataflow);
  assert.match(html, /svg\[data-share-route\] \[data-node-id\], svg\[data-share-route\] \[data-edge-from\], svg\[data-share-route\] \[data-graph-role=\\?"automatic-crossover-underlay\\?"\] \{ opacity: 0\.18; \}/);
  assert.match(html, /svg\[data-share-route\] \[data-share-route-match\], svg\[data-share-route\] \[data-graph-role=\\?"automatic-crossover\\?"\]:has\(> \[data-share-route-match\]\) > \[data-graph-role=\\?"automatic-crossover-underlay\\?"\] \{ opacity: 1; \}/);
  assert.match(html, /data-share-route-start[\s\S]*?stroke-dasharray: 5 3/);
  assert.match(html, /data-share-route-middle[\s\S]*?stroke-width: 2\.2/);
  assert.match(html, /data-share-route-end[\s\S]*?stroke-width: 3\.4/);
  assert.doesNotMatch(html.match(/if\s*\(opts\.routeSnapshot\)\s*\{[\s\S]*?\n\}/)?.[0] || '', /display:\s*none|animation:|filter:|transform:/);
});

test('Route Share Card reuses one 1200x630 variant seam and publishes a truthful receipt', () => {
  const html = render('architecture', CASES.architecture);
  assert.match(html, /function rasterizeShareCard\(options\)/);
  assert.match(html, /options\.variant\s*!==\s*'route'/);
  assert.match(html, /var snapshot\s*=\s*Archify\.routeProbe\s*&&\s*Archify\.routeProbe\.exportSnapshot\(\)/);
  assert.match(html, /renderShareCard\(\{\s*routeSnapshot:\s*snapshot\s*\}\)/);
  assert.doesNotMatch(html, /function rasterizeRouteShareCard|routeShareCard:/);
  assert.match(html, /var title\s*=\s*titleNode\s*\?\s*titleNode\.textContent\s*:\s*document\.title;/);
  assert.match(html, /viewerCount\('viewer\.export\.card\.routeSummary',\s*routeSnapshot\.hops/);
  assert.match(html, /source:\s*routeSnapshot\.source\.label/);
  assert.match(html, /target:\s*routeSnapshot\.target\.label/);
  assert.match(html, /recordExportReceipt\('share-card',\s*blob,\s*false,\s*\{\s*width:\s*SHARE_CARD_WIDTH,\s*height:\s*SHARE_CARD_HEIGHT\s*\},\s*'route',\s*true\)/);
  assert.match(html, /diagramFilename\(\)\s*\+\s*'-route-share-card\.png'/);
  assert.match(html, /data-last-export-variant/);
  assert.match(html, /data-last-export-route-state-clean/);
  assert.match(html, /clearExportReceipt\(\);[\s\S]*?var snapshot\s*=\s*Archify\.routeProbe/);
  assert.match(html, /function runExport\(format\)[\s\S]*?clearExportReceipt\(\);/);
  assert.match(html, /var ctx\s*=\s*canvas2dOrThrow\(canvas,\s*viewerText\('viewer\.export\.shareCard'\)\)/);
});

test('skill and READMEs describe the optional Export variant and show one real card without changing the hero', () => {
  const viewer = fs.readFileSync(path.join(skillRoot, 'references', 'viewer-runtime.md'), 'utf8');
  assert.match(viewer, /Export → Route Share Card/);
  assert.match(viewer, /format=share-card/);
  assert.match(viewer, /variant=route/);
  assert.match(viewer, /data-share-route-\*/);
  assert.match(viewer, /download-only/i);

  for (const readme of ['README.md', 'README_EN.md', 'README_ZH.md', 'README_JA.md']) {
    const text = fs.readFileSync(path.join(repoRoot, readme), 'utf8');
    assert.match(text, /Export → Route Share Card/, readme);
    assert.match(text, /docs\/assets\/archify-route-share-card\.png/, readme);
  }

  const png = fs.readFileSync(path.join(repoRoot, 'docs/assets/archify-route-share-card.png'));
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);

});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
