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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-reach-share-card-'));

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

test('all five renderers inherit one active-reach-only Reach Share Card item', () => {
  for (const [mode, example] of Object.entries(CASES)) {
    const html = render(mode, example);
    assert.match(html, /data-action="reach-share-card"[^>]*hidden disabled[^>]*>[\s\S]*?Reach Share Card[\s\S]*?1200(?:&times;|×)630 PNG/, mode);
    assert.match(html, /function syncReachShareItem\(\)/, mode);
    assert.match(html, /reachShareItem\.hidden\s*=\s*!snapshot;/, mode);
    assert.match(html, /reachShareItem\.disabled\s*=\s*!snapshot;/, mode);
    assert.match(html, /function open\(focusLast\)[\s\S]*?syncReachShareItem\(\);/, mode);
    assert.doesNotMatch(html, /id="reach-share-card"|class="reach-share-card"/, mode);
    assert.doesNotMatch(canonicalSvg(html), /data-share-reach(?:-|=)/, mode);
  }
});

test('Reach Share Card snapshots copy the active authored closure without rerunning traversal', () => {
  const html = render('architecture', CASES.architecture);
  const start = html.indexOf('function reachabilitySnapshot()');
  const end = html.indexOf('function setPassportValue', start);
  const snapshotBlock = start >= 0 && end > start ? html.slice(start, end) : '';

  assert.match(snapshotBlock, /activeReachability\.nodeIds\.slice\(\)/);
  assert.match(snapshotBlock, /activeReachability\.edgeKeys\.slice\(\)/);
  assert.match(snapshotBlock, /activeReachability\.depths/);
  assert.match(snapshotBlock, /direction:\s*reachabilityMode/);
  assert.match(snapshotBlock, /origin:\s*\{\s*id:\s*originId,\s*label:/);
  assert.match(snapshotBlock, /maxDepth:\s*activeReachability\.maxDepth/);
  assert.match(snapshotBlock, /seenNodeIds\s*=\s*Object\.create\(null\)/);
  assert.match(snapshotBlock, /seenEdgeKeys\s*=\s*Object\.create\(null\)/);
  assert.match(snapshotBlock, /drawableFragments\s*=\s*fragments\.filter\(hasDrawableGeometry\)/);
  assert.match(snapshotBlock, /drawableFragments\.length\s*!==\s*1/);
  assert.match(snapshotBlock, /return null/);
  assert.doesNotMatch(snapshotBlock, /computeReachability|reachabilityFor|queue\s*=|shortestDirectedPath/);
  assert.match(html, /reachabilitySnapshot:\s*reachabilitySnapshot/);
});

test('Reach variant decorates only a finite canonical clone with static authored identity', () => {
  const html = render('workflow', CASES.workflow);
  const start = html.indexOf('function applyReachSnapshot(clone,snapshot)');
  const altStart = start >= 0 ? start : html.indexOf('function applyReachSnapshot(clone, snapshot)');
  const end = html.indexOf('function serializeSvg', altStart);
  const applyBlock = altStart >= 0 && end > altStart ? html.slice(altStart, end) : '';

  assert.match(applyBlock, /snapshot\.direction\s*!==\s*'upstream'/);
  assert.match(applyBlock, /snapshot\.direction\s*!==\s*'downstream'/);
  assert.match(applyBlock, /snapshot\.nodeIds\.length\s*<\s*2/);
  assert.match(applyBlock, /snapshot\.origin\.label\.trim\(\)/);
  assert.match(applyBlock, /nodeId\s*===\s*snapshot\.origin\.id\s*\?\s*depth\s*!==\s*0\s*:\s*depth\s*<\s*1/);
  assert.match(applyBlock, /edge\.depth\s*!==\s*Math\.max\(snapshot\.depths\[edge\.from\],\s*snapshot\.depths\[edge\.to\]\)/);
  assert.match(applyBlock, /matchedNodes\.length\s*!==\s*1/);
  assert.match(applyBlock, /drawableMatches\.length\s*!==\s*1/);
  assert.match(applyBlock, /data-share-reach-match/);
  assert.match(applyBlock, /data-share-reach-origin/);
  assert.match(applyBlock, /data-share-reach-depth/);
  assert.match(applyBlock, /clone\.setAttribute\('data-share-reach',\s*snapshot\.direction\)/);
  assert.doesNotMatch(applyBlock, /setAttribute\('data-reach-(?:active|match|origin|depth)/);
  assert.doesNotMatch(applyBlock, /animation:|setTimeout|requestAnimationFrame/);
  assert.match(html, /canonicalStateClean\s*&&\s*finiteSvgDimensions\s*&&\s*!opts\.routeSnapshot\s*&&\s*applyReachSnapshot\(clone,\s*opts\.reachSnapshot\)/);
  assert.ok(html.search(/var canonicalStateClean\s*=/) < html.search(/applyReachSnapshot\(clone,\s*opts\.reachSnapshot\)/), 'canonical cleanup must precede reach decoration');
});

test('Reach styling preserves context, direction, and Blueprint restraint without motion', () => {
  const html = render('dataflow', CASES.dataflow);
  assert.match(html, /svg\[data-share-reach\] \[data-node-id\], svg\[data-share-reach\] \[data-edge-from\], svg\[data-share-reach\] \[data-graph-role=\\?"automatic-crossover-underlay\\?"\] \{ opacity: 0\.14; \}/);
  assert.match(html, /svg\[data-share-reach\] \[data-share-reach-match\], svg\[data-share-reach\] \[data-graph-role=\\?"automatic-crossover\\?"\]:has\(> \[data-share-reach-match\]\) > \[data-graph-role=\\?"automatic-crossover-underlay\\?"\] \{ opacity: 1; \}/);
  assert.match(html, /data-share-reach=\\?"upstream\\?"[\s\S]*?--database-stroke/);
  assert.match(html, /data-share-reach=\\?"downstream\\?"[\s\S]*?--backend-stroke/);
  assert.match(html, /data-preset=\\?"blueprint\\?"\]\[data-share-reach\][\s\S]*?filter: none/);
  const reachStyleBlock = html.match(/if\s*\(opts\.reachSnapshot\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  assert.doesNotMatch(reachStyleBlock, /animation:|display:\s*none|transform:/);
});

test('Reach Share Card reuses the 1200x630 seam and publishes a truthful scoped receipt', () => {
  const html = render('architecture', CASES.architecture);
  assert.match(html, /options\.variant\s*!==\s*'route'\s*&&\s*options\.variant\s*!==\s*'reach'/);
  assert.match(html, /Archify\.focus\.reachabilitySnapshot\(\)/);
  assert.match(html, /renderShareCard\(\{\s*reachSnapshot:\s*snapshot\s*\}\)/);
  assert.doesNotMatch(html, /function rasterizeReachShareCard|reachShareCard:/);
  assert.match(html, /viewerText\('viewer\.export\.card\.reachSummary'/);
  assert.match(html, /direction:\s*directionLabel/);
  assert.match(html, /origin:\s*reachSnapshot\.origin\.label/);
  assert.match(html, /reachSnapshot\.nodeIds\.length\s*-\s*1/);
  assert.match(html, /reachSnapshot\.edges\.length/);
  assert.match(html, /reachSnapshot\.maxDepth/);
  assert.match(html, /recordExportReceipt\('share-card',\s*blob,\s*false,\s*\{\s*width:\s*SHARE_CARD_WIDTH,\s*height:\s*SHARE_CARD_HEIGHT\s*\},\s*'reach',\s*false,\s*true\)/);
  assert.match(html, /'-'\s*\+\s*snapshot\.direction\s*\+\s*'-reach-share-card\.png'/);
  assert.match(html, /data-last-export-reach-state-clean/);
  assert.match(html, /Trace authored reach before exporting a Reach Share Card/);
  assert.match(html, /downloadReachShareCard:\s*runReachShareCard/);
});

test('Skill, product docs, and READMEs keep the optional truthful boundary explicit', () => {
  const viewer = fs.readFileSync(path.join(skillRoot, 'references', 'viewer-runtime.md'), 'utf8');
  assert.match(viewer, /Export → Reach Share Card/);
  assert.match(viewer, /variant=reach/);
  assert.match(viewer, /data-share-reach-\*/);
  assert.match(viewer, /authored reachability/i);
  assert.match(viewer, /download-only/i);

  for (const readme of ['README.md', 'README_EN.md', 'README_ZH.md', 'README_JA.md']) {
    const text = fs.readFileSync(path.join(repoRoot, readme), 'utf8');
    assert.match(text, /Reach Share Card/, readme);
    assert.match(text, /docs\/assets\/mco-runtime-reach-share-card\.png/, readme);
  }
  const png = fs.readFileSync(path.join(repoRoot, 'docs/assets/mco-runtime-reach-share-card.png'));
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);

  const product = fs.readFileSync(path.join(repoRoot, 'PRODUCT.md'), 'utf8');
  const design = fs.readFileSync(path.join(repoRoot, 'DESIGN.md'), 'utf8');
  assert.match(product, /Reach Share Card/);
  assert.match(design, /Reach Share Card/);
  assert.match(design, /not (?:runtime )?(?:impact|causality|breakage)/i);
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
