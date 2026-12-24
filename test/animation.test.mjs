import { runRendererInProcess, successfulStdout } from './helpers/renderer.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-animation-'));

const CASES = {
  architecture: 'web-app.architecture.json',
  workflow: 'agent-tool-call.workflow.json',
  sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json',
  lifecycle: 'agent-run.lifecycle.json',
};

const NODE_COLLECTION = {
  architecture: 'components',
  workflow: 'nodes',
  sequence: 'participants',
  dataflow: 'nodes',
  lifecycle: 'states',
};

async function render(mode, example, animation = 'trace', visualPreset) {
  const doc = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', example), 'utf8'));
  if (animation) doc.meta = { ...doc.meta, animation };
  else delete doc.meta.animation;
  if (visualPreset) doc.meta.visual_preset = visualPreset;
  else if (visualPreset === null) delete doc.meta.visual_preset;
  const suffix = `${animation || 'static'}-${visualPreset || 'default'}`;
  const input = path.join(tmp, `${mode}-${suffix}.json`);
  const output = path.join(tmp, `${mode}-${suffix}.html`);
  fs.writeFileSync(input, JSON.stringify(doc));
  successfulStdout(await runRendererInProcess([path.join(skillRoot, `renderers/${mode}/render-${mode}.mjs`), input, output]));
  return fs.readFileSync(output, 'utf8');
}

function svgBlock(html) {
  return html.match(/<svg\b[\s\S]*?<\/svg>/)?.[0] || '';
}

test('all ten diagram modes enable motion without an authoring switch', async () => {
  const examples = { ...CASES, erd: 'orders.erd.json', class: 'payments.class.json',
    tree: 'payment-platform.tree.json', timeline: 'payment-incident.timeline.json',
    waterfall: 'checkout-request.waterfall.json' };
  for (const [mode, example] of Object.entries(examples)) {
    const defaultSvg = svgBlock(await render(mode, example, null, null));
    assert.match(defaultSvg, /data-animation="trace"/, mode);
    assert.match(defaultSvg, /data-animate="node"/, mode);
    assert.equal(defaultSvg, svgBlock(await render(mode, example, 'trace', null)), `${mode}: unchanged geometry`);
    assert.equal(defaultSvg, svgBlock(await render(mode, example, 'none', null)), `${mode}: legacy input remains accepted`);
  }
});

test('classic preset remains the default for existing diagrams', async () => {
  const html = await render('architecture', CASES.architecture, null, null);
  assert.match(html, /<html lang="en" data-theme="dark" data-preset="classic">/);
  assert.match(svgBlock(html), /data-preset="classic"/);
  assert.match(html, /svg\[data-preset="classic"\] \.c-grid/);
});

test('signal-flow preset reaches the page, SVG, and motion export surface', async () => {
  const html = await render('workflow', CASES.workflow, 'trace', 'signal-flow');
  assert.match(html, /<html lang="en" data-theme="dark" data-preset="signal-flow">/);
  assert.match(svgBlock(html), /data-preset="signal-flow"/);
  assert.match(html, /content:\s*attr\(data-preset-badge-signal-flow\)/);
  assert.match(html, /data-preset-badge-signal-flow="SIGNAL FLOW"/);
  assert.match(html, /data-format="webm"/);
  assert.match(html, /data-last-motion-bytes/);
  assert.match(html, /Archify\.motion\s*=\s*\{\s*canRecord:\s*canRecordMotion,\s*recordWebm:\s*recordWebm\s*\}/);
  assert.match(html, /recorder\.requestData\(\)/);
  assert.match(html, /aria-label="Diagram view controls"/);
  assert.match(html, /Archify\.focus\s*=\s*\(function\s*\(\)/);
  assert.match(html, /Archify\.view\s*=\s*\(function\s*\(\)/);
  assert.match(html, /clone\.style\.removeProperty\('transform'\)/);
  assert.match(html, /clone\.removeAttribute\('data-view-scale'\)/);
  assert.match(html, /data-last-export-canonical/);
  assert.match(html, /data-last-export-error-format/);
  assert.match(html, /data-last-export-error/);
  assert.match(html, /WebM unavailable in this browser/);
  assert.match(html, /Motion capture unavailable in this browser/);
  assert.match(html, /canonicalStateClean:\s*canonicalStateClean/);
  assert.match(html, /recordExportReceipt\('svg',\s*blob,\s*d\.canonicalStateClean\)/);
});

test('webm renders an explicit time-varying canvas scene instead of replaying one cached SVG bitmap', async () => {
  const html = await render('architecture', CASES.architecture, 'trace', 'signal-flow');
  const recordBlock = html.match(/function recordWebm\(options\)\s*\{[\s\S]*?\nvar menu\s*=/)?.[0] || '';

  assert.match(recordBlock, /var motionScene\s*=\s*createMotionScene\(svg\b/);
  assert.match(recordBlock, /drawMotionFrame\(ctx,\s*backgroundImage,\s*motionScene,\s*0\)/);
  assert.match(recordBlock, /drawMotionFrame\(ctx,\s*backgroundImage,\s*motionScene,\s*elapsed\s*\/\s*clockScale\)/);
  assert.match(html, /getPointAtLength/);
  assert.match(recordBlock, /performance\.now\(\)/);
  assert.doesNotMatch(
    recordBlock,
    /function draw\(\)\s*\{[\s\S]*?ctx\.drawImage\(img,\s*0,\s*0,\s*canvas\.width,\s*canvas\.height\);[\s\S]*?requestAnimationFrame\(draw\)/,
  );
});

test('gif export reuses the shared motion scene and exposes a loopable menu entry', async () => {
  const html = await render('workflow', CASES.workflow, 'trace', 'signal-flow');
  assert.match(html, /data-format="gif"/);
  assert.match(html, /Archify\.gif\s*=\s*\{\s*canExport:\s*canExportGif,\s*exportGif:\s*exportGif\s*\}/);
  assert.match(html, /viewer\.export\.error\.gifRequirements/);
  assert.match(html, /'GIF89a'/);
  // The global colour table size lives in the low three bits of the packed
  // field; leaving them at 0 makes every strict decoder read a 2-colour table.
  assert.match(html, /bytes\.push\(0x80\s*\|\s*0x70\s*\|\s*0x07,\s*0,\s*0\)/);
  const gifBlock = html.match(/function exportGif\(options\)\s*\{[\s\S]*?\nvar menu\s*=/)?.[0] || '';
  // The GIF samples the same plan as the WebM recording: a Sequence plan or a
  // Lifecycle walk, whichever the governor provides.
  assert.match(gifBlock, /var plan\s*=\s*governor\s*&&\s*governor\.recordingPlan\s*\?\s*governor\.recordingPlan\(\)/);
  assert.match(gifBlock, /createMotionScene\(svg,\s*plan,\s*secondsPerPlanSecond\)/);
  assert.match(gifBlock, /drawGifMotionFrame\(ctx,\s*backgroundImage,\s*motionScene,\s*index,\s*interval,\s*clockScale\)/);
  assert.match(gifBlock, /writeGifHeader\(bytes,\s*width,\s*height,\s*palette\)/);
  assert.match(gifBlock, /writeGifFrame\(bytes,\s*width,\s*height,\s*delay,\s*indexes,\s*previous,\s*last\s*&&\s*clears\)/);
  // Every frame is written as it is rendered; no frame pixels are kept.
  assert.doesNotMatch(gifBlock, /frames\.push\(/);
  assert.match(gifBlock, /URL\.revokeObjectURL\(sourceUrl\)/);
  assert.match(html, /function gifLzwEncode\(indexes,\s*minCodeSize\)/);
  // Light-theme frames are mostly near-white surfaces; the palette merges
  // 5:5:5 buckets and weights them by area^(1/2) so small ink clusters still
  // earn slots instead of being washed into white.
  assert.match(html, /function gifBucketHistogram\(histogram\)/);
  assert.match(html, /function gifBucketKey\(r,\s*g,\s*b\)/);
  assert.match(html, /var GIF_RARITY_EXPONENT\s*=\s*0\.5;/);
  assert.match(html, /function medianCutGifPalette\(entries,maxColors,weightOf\)/);
  assert.match(html, /colors=medianCutGifPalette\(entries,available,function\(item\)\{\s*return item\.weight;\s*\}\)/);
  // `maxWidth` (default 1280, the WebM scene cap) bounds the diagram's width;
  // `pixelRatio` is GIF pixels per diagram pixel and follows the display's
  // device pixel ratio, capped at 2 and by one frame's pixel budget.
  assert.match(html, /var GIF_MAX_WIDTH\s*=\s*1280;/);
  assert.match(html, /var GIF_MAX_PIXEL_RATIO\s*=\s*2;/);
  assert.match(html, /var maxWidth=Math\.max\(2,\s*Number\(options\.maxWidth\)\s*\|\|\s*GIF_MAX_WIDTH\)/);
  assert.match(gifBlock, /var sceneScale=Math\.min\(1,\s*maxWidth\/vb\.width\)/);
  assert.match(gifBlock, /serializeSvg\(sceneScale\s*\*\s*pixelRatio\)/);
  assert.match(gifBlock, /window\.devicePixelRatio/);
  // Dithering must stay correct in the shipped bundle: errors go to the
  // pixel and channel they belong to, each colour picks its true nearest
  // entry, and pixels already on an entry absorb incoming error.
  assert.match(html, /var neighbor=3\*\(x\+\(leftToRight\?1:-1\)\)/);
  assert.match(html, /var below=3\*x;/);
  assert.match(html, /new Int32Array\(262144\)\.fill\(-1\)/);
  assert.match(html, /var own=colorCache\.lookup\(data\[offset\],data\[offset\+1\],data\[offset\+2\]\)/);
});

test('blueprint preset reaches every visual surface without changing the default', async () => {
  const html = await render('architecture', CASES.architecture, null, 'blueprint');
  assert.match(html, /<html lang="en" data-theme="dark" data-preset="blueprint">/);
  assert.match(svgBlock(html), /data-preset="blueprint"/);
  assert.match(html, /content:\s*attr\(data-preset-badge-blueprint\)/);
  assert.match(html, /data-preset-badge-blueprint="BLUEPRINT \/ REV 01"/);
  assert.match(html, /\[data-preset="blueprint"\]\[data-theme="dark"\]/);
  assert.match(html, /svg\[data-preset="blueprint"\] \.c-grid/);
  assert.match(html, /html\[data-preset="blueprint"\] \.card/);
});

test('blueprint preset is accepted by all five typed renderers', async () => {
  for (const [mode, example] of Object.entries(CASES)) {
    const html = await render(mode, example, null, 'blueprint');
    assert.match(html, /data-preset="blueprint"/, mode);
    assert.match(svgBlock(html), /data-preset="blueprint"/, mode);
  }
});

test('editorial preset reaches every visual surface and all five typed renderers', async () => {
  for (const [mode, example] of Object.entries(CASES)) {
    const html = await render(mode, example, null, 'editorial');
    assert.match(html, /<html lang="en" data-theme="dark" data-preset="editorial">/, mode);
    assert.match(svgBlock(html), /data-preset="editorial"/, mode);
    assert.match(html, /content:\s*attr\(data-preset-badge-editorial\)/, mode);
    assert.match(html, /data-preset-badge-editorial="EDITORIAL \/ FIELD NOTE"/, mode);
    assert.match(html, /content:\s*attr\(data-preset-badge-editorial-plate\)/, mode);
    assert.match(html, /data-preset-badge-editorial-plate="ARCHIFY \/ PLATE 04"/, mode);
    assert.match(html, /\[data-preset="editorial"\]\[data-theme="dark"\]/, mode);
    assert.match(html, /html\[data-preset="editorial"\] \.diagram-container/, mode);
  }
});

test('all five renderers add one geometry-neutral semantic sigil per sigil-bearing node', async () => {
  for (const [mode, example] of Object.entries(CASES)) {
    const source = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', example), 'utf8'));
    // Lifecycle start, active and neutral states have no default sigil unless final.
    const outgoing = new Set((source.transitions || []).map((transition) => transition.from));
    const expected = source[NODE_COLLECTION[mode]].filter((node) => mode !== 'lifecycle' || node.icon
      || !['start', 'active', 'neutral'].includes(node.type) || !outgoing.has(node.id)).length;
    const staticHtml = await render(mode, example, null, 'classic');
    const traceHtml = await render(mode, example, 'trace', 'classic');
    const staticSvg = svgBlock(staticHtml);
    const traceSvg = svgBlock(traceHtml);
    const sigils = (svg) => [...svg.matchAll(/<g aria-hidden="true" data-semantic-sigil="[^"]+"[\s\S]*?<\/g>/g)].map((match) => match[0]);

    assert.equal(sigils(staticSvg).length, expected, mode);
    assert.deepEqual(sigils(traceSvg), sigils(staticSvg), `${mode} trace must not change sigil geometry`);
    assert.match(staticHtml, /svg \.semantic-sigil\s*\{/i, mode);
    assert.match(staticHtml, /svg \.s-database\s*\{\s*color:\s*var\(--database-stroke\);?\s*\}/, mode);
  }
});

test('unknown visual presets are rejected by schema validation', async () => {
  await assert.rejects(
    render('architecture', CASES.architecture, null, 'hologram'),
    /visual_preset/,
  );
});

for (const [mode, example] of Object.entries(CASES)) {
  test(`${mode}: trace animation annotates svg, edges, and nodes`, async () => {
    const svg = svgBlock(await render(mode, example));
    assert.match(svg, /<svg[^>]+data-animation="trace"/);
    assert.match(svg, /data-animate="edge" style="--step:0"/);
    assert.match(svg, /data-animate="node" style="--step:0"/);
    assert.match(svg, /aria-labelledby="archify-diagram-title archify-diagram-description"/);
    assert.match(svg, /<title id="archify-diagram-title">[^<]+<\/title>/);
    assert.match(svg, /<desc id="archify-diagram-description">[^<]+<\/desc>/);
    assert.match(svg, /id="node-[^"]+" data-node-id="[^"]+"[^>]+role="button"[^>]+aria-pressed="false"/);
    assert.match(svg, /data-edge-from="[^"]+" data-edge-to="[^"]+"/);
  });
}

test('semantic SVG identity is deterministic for unchanged input', async () => {
  const first = svgBlock(await render('workflow', CASES.workflow));
  const second = svgBlock(await render('workflow', CASES.workflow));
  const hooks = (svg) => [...svg.matchAll(/(?:id="node-|data-edge-from=")[^>]+/g)].map((match) => match[0]);
  assert.deepEqual(hooks(first), hooks(second));
});

test('Live relay ships comet layers whose timing the Motion Governor plans', async () => {
  const html = await render('architecture', CASES.architecture);
  for (const layer of ['wake', 'glow', 'halo', 'tail', 'head', 'ripple']) {
    assert.match(html, new RegExp(`\\.ambient-flow-${layer}\\s*\\{`));
  }
  assert.match(html, /@keyframes archify-node-enter/);
  assert.match(html, /--flow-cycle:\s*11\.64s/);
  assert.match(html, /html\[data-theme="light"\] svg\[data-animation="trace"\]\s*\{/);
  assert.match(html, /html\[data-theme="light"\] \.ambient-flow-head\s*\{/);
  // Per-edge keyframes come from the planned relay; no fixed shared-cycle
  // cascade, echo comet or load-time trace layer remains.
  assert.match(html, /function planRelay\(records,\s*windows\)/);
  assert.match(html, /animation-name:\s*var\(--flow-name,\s*none\)/);
  assert.doesNotMatch(html, /archify-cascade-|archify-flow-ripple-echo|tail echo|--flow-step-delay/);
  assert.doesNotMatch(html, /archify-ambient-flow|--ambient-flow-duration/);
  assert.doesNotMatch(html, /ambient-flow-trace|archify-trace-in|archify-trace-fade/);
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
