import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, parseFragment } from 'parse5';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactFinalizeReceipt } from '../archify/bin/finalize.mjs';
import { parseAttrs, parseHtmlSvgAttrs } from '../archify/renderers/shared/svg-tags.mjs';
import { checkRenderOutputFile, checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-output-checks-'));
const checker = path.join(skillRoot, 'scripts/check-render-output.mjs');

test('SVG attribute parsers preserve their duplicate, case, and bare attribute rules', () => {
  const tag = `<path bare ID='first' id=lower data-note=it's __proto__=initial ID="last" __proto__="final"/>`;
  const legacy = parseAttrs(tag);
  assert.deepEqual(Object.entries(legacy), [
    ['ID', 'last'], ['id', 'lower'], ['data-note', "it's"], ['__proto__', 'final'],
  ]);
  assert.equal(Object.getPrototypeOf(legacy), Object.prototype);
  assert.deepEqual(Object.getOwnPropertyDescriptor(legacy, '__proto__'), {
    value: 'final', writable: true, enumerable: true, configurable: true,
  });
  assert.deepEqual(Object.entries(parseHtmlSvgAttrs(tag)), [
    ['bare', ''], ['id', 'first'], ['data-note', "it's"], ['__proto__', 'initial'],
  ]);
  const attributes = ` bare data-flag data-flag="" data-note=it's/`;
  assert.deepEqual(parseAttrs(attributes), { 'data-flag': '', 'data-note': "it's/" });
});

test('render output check: finite_svg preserves slashes in unquoted HTML attribute values', () => {
  for (const [markup, expected] of [
    ['<line x1=NaN/>', 'NaN/'],
    ['<line x1=NaN />', 'NaN'],
    ['<line x1="NaN"/>', 'NaN'],
    ['<line x1=NaN/ x2=10 />', 'NaN/'],
    ['<line x1=NaN/></line>', 'NaN/'],
  ]) {
    const svg = parseFragment(`<svg>${markup}</svg>`).childNodes[0];
    const value = svg.childNodes[0].attrs.find((attr) => attr.name === 'x1').value;
    assert.equal(value, expected, markup);
    const { result } = checkHtml(markup);
    const check = result.checks.find((entry) => entry.name === 'finite_svg');
    assert.equal(check.ok, false, markup);
    assert.deepEqual(check.details, [`line x1="${value}"`], markup);
  }
});

// 240x154 keeps the default fixture at the 1.55 wide ratio, so the fixed-width
// viewport-height rule stays out of tests that target other composition rules.
function checkHtml(svgBody, profile = 'standard', viewBox = '0 0 240 154', head = '', svgAttributes = '') {
  return checkRawHtml(`<!doctype html><html><head>${head}</head><body><svg viewBox="${viewBox}" data-quality-profile="${profile}"${svgAttributes}>${svgBody}</svg></body></html>`);
}

function checkRawHtml(html) {
  const result = checkRenderOutputHtml(html);
  return { code: result.ok ? 0 : 1, result };
}

test('render output check: Explainer dispatch follows the effective HTML document root', () => {
  const marker = '<html data-archify-artifact="explainer">';
  const svg = '<svg viewBox="0 0 400 250">';
  const payload = '<script id="archify-explainer-prepared" type="application/json">{}</script>';
  const cases = [
    ...['iframe', 'noembed', 'noframes', 'xmp', 'style', 'textarea', 'title', 'template'].map(tag => [
      tag, `<${tag}>${marker}${payload}</html></${tag}>${svg}</svg>`, false,
    ]),
    ['escaped script', `<script><!-- <script></script>${marker} --></script>${svg}</svg>`, false],
    ['plaintext', `${svg}</svg><plaintext>${marker}${payload}`, false],
    ['foreign SVG', `${svg}${marker}</html></svg>`, false],
    ['foreign MathML', `<math><mrow>${marker}</html></mrow></math>${svg}</svg>`, false],
    ['iframe', `<iframe srcdoc='ignored'>${marker}${payload}</iframe>${svg}</svg>`, false],
    ['noscript fallback', `<noscript>${marker}${payload}</html></noscript>${svg}</svg>`, false],
    ['noscript unclosed template before marker', `${svg}</svg><noscript><template></noscript>${marker}`, true],
    ['foreign SVG </br> breakout', `${svg}</br>${marker}</html>`, true],
    ['foreign SVG </p> breakout', `${svg}</p>${marker}</html>`, true],
    ['foreign MathML </br> breakout', `<math><mrow></br>${marker}</html>`, true],
    ['SVG integration point', `${svg}<foreignObject>${marker}</html></foreignObject></svg>`, true],
    ['MathML integration point', `<math><mtext>${marker}</html></mtext></math>${svg}</svg>`, true],
    ['merged root', `<html><body>${marker}${svg}</svg></body></html>`, true],
    ['existing root attribute', `<html data-archify-artifact="native"><body>${marker}${svg}</svg></body></html>`, false],
    ['unquoted apostrophe', `<html data-note=it's data-archify-artifact="explainer"><body>${svg}</svg></body></html>`, true],
  ];
  for (const [name, html, explainer] of cases) {
    const root = parse(html).childNodes.find(node => node.tagName === 'html');
    assert.equal(root.attrs.some(attr => attr.name === 'data-archify-artifact' && attr.value === 'explainer'), explainer, name);
    const result = checkRenderOutputHtml(html);
    assert.equal(result.family, explainer ? 'explainer' : undefined, name);
    assert.equal(result.ok, !explainer, name);
    if (explainer) {
      assert.ok(result.diagnostics.some(issue => issue.code === 'explainer/payload'), name);
      assert.ok(!result.diagnostics.some(issue => issue.code === 'explainer/artifact-family'), name);
    }
  }
  const shadowOnlySvg = checkRawHtml('<!doctype html><html><body><div><template shadowrootmode="open"><svg viewBox="0 0 100 100"></svg></template></div></body></html>');
  assert.equal(shadowOnlySvg.result.ok, false);
  assert.equal(shadowOnlySvg.result.checks.find(c => c.name === 'single_svg')?.ok, false);
});

test('render output check: showcase rejects node copy that becomes illegible at 1440px', () => {
  const { code, result } = checkHtml(`
    <g data-node-id="tool-runtime">
      <rect x="1398" y="266" width="194" height="70" rx="6" class="c-mask"/>
      <text data-detail-anchor x="1495" y="299" class="t-primary" font-size="11">ToolRuntime</text>
      <text data-detail="context" x="1495" y="315" class="t-muted" font-size="8.1">permissions and recovery</text>
    </g>
  `, 'showcase', '0 0 1994 804');

  assert.notEqual(code, 0);
  const issue = result.composition.issues.find(
    (item) => item.code === 'composition/desktop-readability',
  );
  assert.equal(issue?.severity, 'error');
  assert.equal(issue?.viewportWidth, 1440);
  assert.ok(issue?.projectedFontPx < issue?.minimumProjectedFontPx);
});

test('render output check: predicts the certain 1440x900 overflow of a fixed-width portrait canvas', () => {
  const node = `
    <g data-node-id="a">
      <rect x="20" y="20" width="200" height="60" rx="6" class="c-mask"/>
      <text data-node-label x="120" y="55" class="t-primary" font-size="12">Node</text>
    </g>
  `;
  // 1080x780 dataflow: measured in Chrome at 972px SVG / 1159px page before cards.
  const portrait = checkHtml(node, 'showcase', '0 0 1080 780', '', '');
  const issue = portrait.result.composition.issues.find((item) => item.code === 'composition/viewport-height');
  assert.equal(issue?.severity, 'warning', 'new rule surfaces as evidence first');
  assert.equal(portrait.code, 0);
  assert.equal(issue.svgHeightPx, 972);
  assert.equal(issue.fixedChromePx, 126);
  assert.equal(issue.pageHeightPx, 1098);
  assert.match(issue.detail, /meta\.viewBox height is at most 696 at this width/);
  assert.match(issue.detail, /width is at least 1209 at this height/);
  assert.equal(portrait.result.composition.summary.warnings, 1);

  const declaredFit = checkHtml(node, 'showcase', '0 0 1080 780', '', ' data-reader-fit="intrinsic-height"');
  assert.equal(declaredFit.result.composition.issues.some((item) => item.code === 'composition/viewport-height'), false, 'a Reader-declared fit can scroll readably');

  // Long automatic rows already have readable document scrolling; declaration
  // changes must not invent fixed-canvas warnings for the same geometry.
  for (const fit of ['intrinsic-height', 'width-first']) {
    const tallAutomatic = checkHtml(node, 'showcase', '0 0 920 2400', '', ` data-reader-fit="${fit}"`);
    assert.equal(tallAutomatic.result.composition.issues.some(item => item.code === 'composition/viewport-height'), false);
  }
  for (const attributes of ['', ' data-reader-fit="unknown"', ' data-sequence-column-fit="fixed"', ' data-waterfall-ui=""']) {
    const tallUndeclared = checkHtml(node, 'showcase', '0 0 920 2400', '', attributes);
    const warning = tallUndeclared.result.composition.issues.find(item => item.code === 'composition/viewport-height');
    assert.equal(warning?.severity, 'warning');
    assert.ok(warning?.pageHeightPx > 3000);
  }

  for (const type of ['architecture', 'workflow', '']) {
    const fixed = checkHtml(node, 'showcase', '0 0 1080 780', '',
      ` data-reader-fit="authored-height" data-diagram-type="${type}"`);
    assert.equal(fixed.result.composition.issues.some(item => item.code === 'composition/viewport-height'), type !== 'architecture');
  }

  const wide = checkHtml(node, 'showcase', '0 0 1600 900');
  assert.equal(wide.result.composition.issues.some((item) => item.code === 'composition/viewport-height'), false, 'a wide canvas is narrowed by the Reader instead');
  assert.equal(wide.result.composition.metrics.viewportHeightIssues, 0);
});

test('render output check: compares exact projected size before rounding diagnostics', () => {
  const sourceFontPx = 8.1;
  const viewBoxWidth = 1260;
  assert.ok(sourceFontPx * 930 / viewBoxWidth < 6);

  const { code, result } = checkHtml(`
    <g data-node-id="tool-runtime">
      <rect x="100" y="100" width="194" height="70" rx="6" class="c-mask"/>
      <text data-detail="context" x="197" y="140" class="t-muted" font-size="${sourceFontPx}">permissions and recovery</text>
    </g>
  `, 'showcase', `0 0 ${viewBoxWidth} 804`);

  assert.notEqual(code, 0);
  const issue = result.composition.issues.find(
    (item) => item.code === 'composition/desktop-readability',
  );
  assert.equal(issue?.severity, 'error');
  assert.ok(issue?.projectedFontPx < issue?.minimumProjectedFontPx);
});

test('render output check: includes primary node labels in desktop readability', () => {
  const { code, result } = checkHtml(`
    <g data-node-id="compact-node">
      <rect x="100" y="100" width="120" height="48" rx="6" class="c-mask"/>
      <text data-node-label x="160" y="126" class="t-primary" font-size="8">Compact node</text>
    </g>
  `, 'showcase', '0 0 1300 700');

  assert.notEqual(code, 0);
  const issue = result.composition.issues.find(
    (item) => item.code === 'composition/desktop-readability',
  );
  assert.equal(issue?.text, 'Compact node');
  assert.equal(issue?.detail, 'primary');
  assert.equal(issue?.availableDiagramWidth, 930);
  assert.ok(issue?.projectedFontPx < issue?.minimumProjectedFontPx);
});

test('render output check: includes semantic boundary labels in desktop readability', () => {
  const { code, result } = checkHtml(`
    <g data-graph-role="structural-frame-label">
      <rect data-graph-role="structural-frame-label-mask" x="100" y="100" width="180" height="16" class="c-mask"/>
      <text x="104" y="113" class="t-cloud" font-size="8.4" data-boundary-label>Disaster recovery boundary</text>
    </g>
  `, 'showcase', '0 0 1376 728');

  assert.notEqual(code, 0);
  const issue = result.composition.issues.find(
    (item) => item.code === 'composition/desktop-readability',
  );
  assert.equal(issue?.text, 'Disaster recovery boundary');
  assert.equal(issue?.detail, 'boundary');
  assert.ok(issue?.projectedFontPx < issue?.minimumProjectedFontPx);
});

test('render output check: recognized declared-wide Reader admits the hard floor but records an unmet 7.5 target', () => {
  const { code, result } = checkHtml(`
    <g data-edge-from="listener" data-edge-to="handler" data-detail="context">
      <text x="120" y="160" class="t-muted" font-size="8">method path body</text>
      <text data-detail="fine" x="120" y="172" class="t-dim" font-size="1">fine annotation</text>
    </g>
  `, 'showcase', '0 0 1438 800', '<meta name="archify-reader-contract" content="declared-wide-v1">', ' data-reader-fit="intrinsic-height" data-reader-min-text="7.5"');

  assert.equal(code, 0, JSON.stringify(result, null, 2));
  assert.equal(result.composition.desktopReadability.budgetBasis, 'recognized-declared-wide');
  assert.equal(result.composition.desktopReadability.availableDiagramWidth, 1346);
  assert.equal(result.composition.desktopReadability.minimumOwner.kind, 'edge');
  assert.equal(result.composition.desktopReadability.minimumOwner.id, null);
  assert.equal(result.composition.desktopReadability.semanticTextCount, 1);
  assert.equal(result.composition.desktopReadability.hardFloorMet, true);
  assert.equal(result.composition.desktopReadability.requestedTargetPx, 7.5);
  assert.equal(result.composition.desktopReadability.requestedTargetMet, false);
  assert.ok(result.composition.desktopReadability.minimumProjectedTextPx < 7.5);
});

test('render output check: width-first preserves the intrinsic declared-wide readability budget', () => {
  const body = '<g data-node-id="node"><text data-node-label x="160" y="126" class="t-primary" font-size="8">Node</text></g>';
  const head = '<meta name="archify-reader-contract" content="declared-wide-v1">';
  const intrinsic = checkHtml(body, 'showcase', '0 0 1438 800', head, ' data-reader-fit="intrinsic-height" data-reader-min-text="7.5"');
  const widthFirst = checkHtml(body, 'showcase', '0 0 1438 800', head, ' data-reader-fit="width-first" data-reader-min-text="7.5"');
  assert.equal(widthFirst.code, intrinsic.code);
  assert.deepEqual(widthFirst.result.composition.desktopReadability, intrinsic.result.composition.desktopReadability);
  for (const marker of ['data-sequence-column-fit="fixed"', 'data-waterfall-ui=""', 'data-reader-fit="unknown"']) {
    const undeclared = checkHtml(body, 'showcase', '0 0 1438 800', head, ` ${marker} data-reader-min-text="7.5"`);
    assert.equal(undeclared.result.composition.desktopReadability.budgetBasis, 'legacy-930');
  }
});

test('render output check: ordinary metadata preserves legacy readability and bare semantic markers', () => {
  const { code, result } = checkHtml(`
    <g data-node-id="compact-node">
      <text data-node-label x="160" y="126" class="t-primary" font-size="8">Compact node</text>
    </g>
  `, 'showcase', '0 0 1300 700', '<meta name="viewport" content="width=device-width">');
  assert.notEqual(code, 0);
  assert.equal(result.composition.desktopReadability.budgetBasis, 'legacy-930');
  const issue = result.composition.issues.find((item) => item.code === 'composition/desktop-readability');
  assert.equal(issue?.detail, 'primary');
  assert.equal(issue?.owner.kind, 'node');
});

test('render output check: marker recognition is exact and old fit/min-only HTML keeps the 930px floor', () => {
  const body = `
    <g data-edge-from="listener" data-edge-to="handler" data-detail="context">
      <text x="120" y="160" class="t-muted" font-size="8">method path body</text>
    </g>
  `;
  const svgAttributes = ' data-reader-fit="intrinsic-height" data-reader-min-text="7.5"';
  for (const [name, head, attributes] of [
    ['old-fit-min-only', '', svgAttributes],
    ['unknown-reader-contract', '<meta name="archify-reader-contract" content="declared-wide-v2">', svgAttributes],
    ['duplicate-reader-contract', '<meta name="archify-reader-contract" content="declared-wide-v1"><meta name="archify-reader-contract" content="declared-wide-v1">', svgAttributes],
    ['invalid-reader-minimum', '<meta name="archify-reader-contract" content="declared-wide-v1">', ' data-reader-fit="intrinsic-height" data-reader-min-text="NaN"'],
    ['explicit-viewbox-geometry', '<meta name="archify-reader-contract" content="declared-wide-v1">', ' data-reader-min-text="7.5"'],
  ]) {
    const { code, result } = checkHtml(body, 'showcase', '0 0 1438 800', head, attributes);
    assert.notEqual(code, 0, name);
    assert.equal(result.composition.desktopReadability.budgetBasis, 'legacy-930', name);
    assert.equal(result.composition.issues.find((item) => item.code === 'composition/desktop-readability')?.detail, 'edge', name);
  }
});

test('render output check: only one active document reader contract grants the wide budget', () => {
  const meta = '<meta name="archify-reader-contract" content="declared-wide-v1">';
  const canvas = '<svg viewBox="0 0 1438 800" data-quality-profile="showcase" data-reader-fit="intrinsic-height" data-reader-min-text="7.5">';
  const label = '<g data-node-id="node"><text data-node-label x="160" y="126" font-size="8">Node</text></g>';
  const svg = canvas + label + '</svg>';
  const foreign = canvas + label + '<foreignObject>' + meta + '</foreignObject></svg>';
  const math = '<math><mtext>' + meta + '</mtext></math>';
  for (const [name, head, body, recognized] of [
    ['present', meta, svg, true],
    ['absent', '', svg, false],
    ['declarative shadow root', '', `<div><template shadowrootmode="open">${meta}</template></div>${svg}`, false],
    ['comment', '<!--' + meta + '-->', svg, false],
    ['text-script', '<script type="text/plain">' + meta + '</script>', svg, false],
    ['template', '<template>' + meta + '</template>', svg, false],
    ['two-real', meta, svg + meta, false],
    ['real-and-comment', meta, svg + '<!--' + meta + '-->', true],
    ['first-of-duplicate-attrs', meta.replace('content=', 'content="unknown" content='), svg, false],
    ['upper-attribute', meta.replace('name=', 'NAME='), svg, true],
    ['foreign-object', '', foreign, false],
    ['foreign-object and active marker', '', foreign + meta, true],
    ['math integration point', '', math + svg, false],
    ['before-svg in body', '', meta + svg, true],
    ['after-svg in body', '', svg + meta, true],
  ]) {
    const { code, result } = checkRawHtml('<!doctype html><html><head>' + head + '</head><body>' + body + '</body></html>');
    const readability = result.composition.desktopReadability;
    assert.equal(readability.budgetBasis, recognized ? 'recognized-declared-wide' : 'legacy-930', name);
    assert.equal(readability.hardFloorMet, recognized, name);
    assert.equal(code, recognized ? 0 : 1, name);
  }
});

test('render output check: an edge below 6 remains warning in standard and error in showcase', () => {
  const body = `
    <g data-edge-from="listener" data-edge-to="handler" data-detail="context">
      <text x="120" y="160" class="t-muted" font-size="5">short semantic edge label</text>
    </g>
  `;
  const head = '<meta name="archify-reader-contract" content="declared-wide-v1">';
  const svgAttributes = ' data-reader-fit="intrinsic-height" data-reader-min-text="7.5"';
  const standard = checkHtml(body, 'standard', '0 0 1438 800', head, svgAttributes);
  const showcase = checkHtml(body, 'showcase', '0 0 1438 800', head, svgAttributes);
  assert.equal(standard.code, 0);
  assert.equal(standard.result.composition.issues.find((item) => item.code === 'composition/desktop-readability')?.severity, 'warning');
  assert.notEqual(showcase.code, 0);
  assert.equal(showcase.result.composition.issues.find((item) => item.code === 'composition/desktop-readability')?.severity, 'error');
});

test('render output check: finite non-positive semantic text remains below the 6px floor', () => {
  const contract = '<meta name="archify-reader-contract" content="declared-wide-v1">';
  const attributes = ' data-reader-fit="intrinsic-height" data-reader-min-text="7.5"';
  for (const [name, body] of [
    ['zero-only', '<g data-edge-from="a" data-edge-to="b" data-detail="context"><text x="1" y="1" font-size="0">zero</text></g>'],
    ['negative-only', '<g data-edge-from="a" data-edge-to="b" data-detail="context"><text x="1" y="1" font-size="-1">negative</text></g>'],
    ['zero-with-normal', '<g data-edge-from="a" data-edge-to="b" data-detail="context"><text x="1" y="1" font-size="8">ordinary</text><text x="1" y="2" font-size="0">zero</text></g>'],
  ]) {
    const showcase = checkHtml(body, 'showcase', '0 0 1438 800', contract, attributes);
    const standard = checkHtml(body, 'standard', '0 0 1438 800', contract, attributes);
    assert.notEqual(showcase.code, 0, name);
    assert.equal(showcase.result.composition.desktopReadability.budgetBasis, 'legacy-930', name);
    assert.equal(showcase.result.composition.issues.find((item) => item.code === 'composition/desktop-readability')?.severity, 'error', name);
    assert.equal(standard.code, 0, name);
    assert.equal(standard.result.composition.issues.find((item) => item.code === 'composition/desktop-readability')?.severity, 'warning', name);
  }
});

test('render output check: fine detail on a context edge is excluded before ownership classification', () => {
  const { code, result } = checkHtml(`
    <g data-edge-from="a" data-edge-to="b" data-detail="context">
      <text x="1" y="1" font-size="8">ordinary relationship label</text>
      <g data-detail="fine"><text x="1" y="2" font-size="1">fine nested note</text></g>
    </g>
  `, 'showcase', '0 0 1438 800', '<meta name="archify-reader-contract" content="declared-wide-v1">', ' data-reader-fit="intrinsic-height" data-reader-min-text="7.5"');
  assert.equal(code, 0, JSON.stringify(result, null, 2));
  assert.equal(result.composition.desktopReadability.minimumOwner.kind, 'edge');
  assert.equal(result.composition.desktopReadability.semanticTextCount, 1);
  assert.ok(result.composition.desktopReadability.minimumProjectedTextPx >= 6);
});

test('render output check: accepts orthogonal arrows away from legend', () => {
  const { code, result } = checkHtml(`
    <path d="M 20 20 L 120 20 L 120 60" class="a-default" stroke-width="1.4" marker-end="url(#arrowhead)"/>
    <!-- Legend -->
    <text x="40" y="120" class="t-primary" font-size="10">Legend</text>
    <rect x="40" y="132" width="14" height="9" class="c-backend"/>
    <text x="60" y="140" class="t-muted" font-size="7">Backend</text>
  `);
  assert.equal(code, 0);
  assert.equal(result.ok, true);
});

test('render output check: rejects two-point diagonal arrows', () => {
  const { code, result } = checkHtml(`
    <path d="M 20 20 L 120 80" class="a-default" stroke-width="1.4" marker-end="url(#arrowhead)"/>
    <!-- Legend -->
    <text x="40" y="120" class="t-primary" font-size="10">Legend</text>
  `);
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'orthogonal_arrows');
  assert.equal(check.ok, false);
  assert.match(check.details[0], /path 1/);
});

test('render output check: recognizes native arrows using effective HTML attributes', () => {
  const diagonal = attrs => checkHtml(`<path d="M 20 20 L 120 80" ${attrs}/>`).result;
  const orthogonal = result => result.checks.find(check => check.name === 'orthogonal_arrows');
  const canonical = diagonal('class="a-default" marker-end="url(#arrowhead)"');
  assert.equal(orthogonal(canonical).ok, false);
  for (const attrs of [
    "class='a-default' marker-end='url(#arrowhead)'",
    'class = "a-default" marker-end = "url(#arrowhead)"',
    'CLASS="a-default" MARKER-END="url(#arrowhead)"',
    'class="a-default" CLASS="decoration" marker-end="url(#arrowhead)"',
    'class="decoration&#x9;a-default" marker-end="url(#arrowhead)"',
    'class="a-default&Tab;extra" marker-end="url(#arrowhead)"',
    'class="a-default&NewLine;extra" marker-end="url(#arrowhead)"',
  ]) {
    const result = diagonal(attrs);
    assert.deepEqual(result.composition, canonical.composition, attrs);
    assert.equal(orthogonal(result).ok, false, attrs);
    assert.match(orthogonal(result).details[0], /^path 1 segment 1:/, attrs);
  }
  for (const attrs of [
    'class="non-a-default" marker-end="url(#arrowhead)"',
    'class="a-default&Tab" marker-end="url(#arrowhead)"',
    'class="a-default&#38;NewLine;extra" marker-end="url(#arrowhead)"',
    'class="decoration" CLASS="a-default" marker-end="url(#arrowhead)"',
    `data-note='class="a-default" marker-end="url(#arrowhead)"'`,
    `class="a-default" data-note='marker-end="url(#arrowhead)"'`,
  ]) {
    assert.equal(orthogonal(diagonal(attrs)).ok, true, attrs);
  }
  const straight = 'CLASS="a-default" MARKER-END="url(#arrowhead)" data-composition-route="straight" data-edge-from="a" data-edge-to="b"';
  assert.equal(orthogonal(diagonal(straight)).ok, true);
});

test('render output check: rejects a diagonal segment inside a polyline', () => {
  const { code, result } = checkHtml(`
    <path d="M 20 20 L 60 35 L 120 35" class="a-default" stroke-width="1.4" marker-end="url(#arrowhead)"/>
    <!-- Legend -->
    <text x="40" y="120" class="t-primary" font-size="10">Legend</text>
  `);
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'orthogonal_arrows');
  assert.equal(check.ok, false);
  assert.match(check.details[0], /path 1/);
  assert.match(check.details[0], /segment 1/);
});

test('render output check: accepts an authored straight path with encoded coordinate separators', () => {
  const path = '<path d="M 20&#32;20 L 100&#32;100" class="a-default" marker-end="url(#arrowhead)"';
  const check = attrs => checkHtml(`${path}${attrs}/>`).result;
  const authored = check(' data-composition-route="straight" data-edge-from="a" data-edge-to="b"');
  assert.equal(authored.ok, true);
  assert.equal(check('').checks.find(item => item.name === 'orthogonal_arrows').ok, false);
});

test('render output check: frame and arrow diagnostics keep their path ordinals', () => {
  const marker = ' marker-end="url(#arrowhead)"';
  const html = `<svg viewBox="0 0 240 154">
    <path d="M 1 1 L 10 1"/>
    <path id="unfinished-frame" d="M 1 1 L" data-composition-frame-kind="stage"/>
    <path id="unfinished-edge" d="M 1 1 L" class="a-default"${marker}/>
    <path d="M 20 20 L 120 80" class="a-default"${marker}/>
  </svg>`;
  const frame = { role: 'structural-frame', pathIndex: 2, id: 'unfinished-frame' };
  const withArrows = checkRenderOutputHtml(html);
  assert.deepEqual(withArrows.diagnostics.map(item => item.subject), [
    { role: 'relationship', pathIndex: 3, id: 'unfinished-edge' }, frame,
  ]);
  assert.match(withArrows.checks.find(item => item.name === 'orthogonal_arrows').details[0], /^path 2 segment 1:/);

  const withoutArrows = checkRenderOutputHtml(html.replaceAll(marker, ''));
  assert.deepEqual(withoutArrows.diagnostics.map(item => item.subject), [frame]);
  assert.equal(withoutArrows.checks.find(item => item.name === 'svg_path_data').ok, false);
  assert.equal(withoutArrows.checks.find(item => item.name === 'orthogonal_arrows').ok, true);
});

test('render output check: composition frames use case-insensitive, first-wins attributes', () => {
  for (const attrs of [
    'DATA-COMPOSITION-FRAME-KIND="stage" DATA-COMPOSITION-FRAME-ID="sources" D="M 1 1 L"',
    'data-composition-frame-kind="stage" data-composition-frame-id="sources" d="M 1 1 L" d="M 1 1 L 10 1"',
  ]) {
    const { result } = checkHtml(`<path ${attrs}/>`);
    assert.equal(result.ok, false, attrs);
    assert.equal(result.diagnostics.length, 1, attrs);
    assert.equal(result.diagnostics[0].code, 'artifact/svg-path-malformed', attrs);
    assert.deepEqual(result.diagnostics[0].subject, {
      role: 'structural-frame', pathIndex: 1, id: 'sources',
    });
  }
  const { result } = checkHtml('<path DATA-COMPOSITION-FRAME-KIND="stage" D="M 1 1 L 10 1" d="M 1 1 L"/>');
  assert.equal(result.ok, true);
});

test('render output check: measures a non-Latin legend label with the shared text model', () => {
  // The renderer's footprint for "\u03a3\u03cd\u03c3\u03c4\u03b7\u03bc\u03b1" at font-size 10 ends near x=103
  // (measured with textUnits), so a route that begins at x=160 is clear of it. A
  // Latin-1-only heuristic bills those seven characters at 1.8 units each and
  // stretches the box to x=186, reporting a crossing that does not exist.
  const { code, result } = checkHtml(`
    <path d="M 200 140 L 160 140" class="a-default" stroke-width="1.4" marker-end="url(#arrowhead)"/>
    <!-- Legend -->
    <text x="40" y="120" class="t-primary" font-size="10">Legend</text>
    <rect x="40" y="132" width="14" height="9" class="c-backend"/>
    <text x="60" y="140" class="t-muted" font-size="10">\u03a3\u03cd\u03c3\u03c4\u03b7\u03bc\u03b1</text>
  `);
  const clearance = result.checks.find((entry) => entry.name === 'legend_clearance');
  assert.equal(code, 0, JSON.stringify(clearance, null, 2));
  assert.equal(result.ok, true);
});

test('render output check: rejects arrows crossing legend text', () => {
  const { code, result } = checkHtml(`
    <path d="M 20 112 L 180 112" class="a-dashed" stroke-width="1.4" marker-end="url(#arrowhead-dashed)"/>
    <!-- Legend -->
    <text x="40" y="120" class="t-primary" font-size="10">Legend</text>
    <rect x="40" y="132" width="14" height="9" class="c-backend"/>
    <text x="60" y="140" class="t-muted" font-size="7">Backend</text>
  `);
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'legend_clearance');
  assert.equal(check.ok, false);
  assert.match(check.details[0], /Legend/);
});

test('render output check: ignores unmarked sequence lifelines near legend', () => {
  const { code, result } = checkHtml(`
    <path d="M 60 20 L 60 126" class="a-default" stroke-width="0.8" stroke-dasharray="3,7"/>
    <!-- Legend -->
    <text x="40" y="120" class="t-primary" font-size="10">Legend</text>
    <path d="M 120 136 L 154 136" class="a-default" stroke-width="1.4" stroke-dasharray="3,5" marker-end="url(#arrowhead)"/>
    <text x="163" y="139" class="t-muted" font-size="8">return</text>
  `);
  assert.equal(code, 0);
  assert.equal(result.ok, true);
});

test('render output check: standard records a proper X as a composition warning', () => {
  const { code, result } = checkHtml(`
    <path data-edge-from="a" data-edge-to="b" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-from="c" data-edge-to="d" d="M 103 20 L 103 120" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
  `);
  assert.equal(code, 0);
  assert.equal(result.composition.profile, 'standard');
  assert.deepEqual(result.composition.summary, { errors: 0, warnings: 1 });
  assert.equal(result.composition.metrics.properCrossings, 1);
  assert.equal(result.composition.issues[0].code, 'composition/proper-crossing');
  assert.equal(result.composition.issues[0].severity, 'warning');
});

test('render output check: showcase rejects a proper X with semantic identities', () => {
  const { code, result } = checkHtml(`
    <path data-edge-id="left" data-edge-from="a" data-edge-to="b" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-id="right" data-edge-from="c" data-edge-to="d" d="M 100 20 L 100 120" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
  `, 'showcase');
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'relationship_crossings');
  assert.equal(check.ok, false);
  assert.match(check.details[0], /\[composition\/proper-crossing\] showcase/);
  assert.match(check.details[0], /relationship id "left"/);
  assert.deepEqual(result.composition.summary, { errors: 1, warnings: 0 });
});

test('render output check: verified automatic crossover halos resolve a proper X', () => {
  const { code, result } = checkHtml(`
    <path data-graph-role="automatic-crossover-underlay" d="M 20 60 L 200 60" fill="none" stroke="var(--mask)" stroke-width="5.5" pointer-events="none"/>
    <path data-edge-id="left" data-edge-from="a" data-edge-to="b" data-composition-crossover="halo" d="M 20 60 L 200 60" class="a-default" stroke-width="1.5" marker-end="url(#arrowhead)"/>
    <path DATA-GRAPH-ROLE = 'automatic-crossover-underlay' d="M 100 20 L 100 120" fill="none" stroke="var(--mask)" stroke-width="5.5" pointer-events="none"/>
    <path data-edge-id="right" data-edge-from="c" data-edge-to="d" data-composition-crossover="halo" d="M 100 20 L 100 120" class="a-dashed" stroke-width="1.5" marker-end="url(#arrowhead-dashed)"/>
  `, 'showcase');
  assert.equal(code, 0, JSON.stringify(result.composition.issues));
  assert.equal(result.composition.metrics.properCrossings, 0);
  assert.equal(result.composition.metrics.resolvedCrossovers, 1);
  assert.deepEqual(result.composition.summary, { errors: 0, warnings: 0 });
});

test('render output check: crossover halos fail closed when sibling adjacency is interrupted', () => {
  const underlay = '<path data-graph-role="automatic-crossover-underlay" d="M 20 60 L 200 60" fill="none" stroke="var(--mask)" stroke-width="5.5" pointer-events="none"/>';
  const route = '<path data-edge-id="left" data-edge-from="a" data-edge-to="b" data-composition-crossover="halo" d="M 20 60 L 200 60" class="a-default" stroke-width="1.5" marker-end="url(#arrowhead)"/>';
  const rightUnderlay = '<path data-graph-role="automatic-crossover-underlay" d="M 100 20 L 100 120" fill="none" stroke="var(--mask)" stroke-width="5.5" pointer-events="none"/>';
  const rightRoute = '<path data-edge-id="right" data-edge-from="c" data-edge-to="d" data-composition-crossover="halo" d="M 100 20 L 100 120" class="a-dashed" stroke-width="1.5" marker-end="url(#arrowhead-dashed)"/>';
  for (const [name, separator] of [
    ['comment', '<!-- an intervening comment -->'],
    ['element', '<path d="M 1 1 L 2 2"/>'],
    ['group', '<g></g>'],
    ['nested route', null],
  ]) {
    const adjacent = separator === null
      ? `${underlay.replace('/>', '>')}${route}</path>`
      : `${underlay}${separator}${route}`;
    const { code, result } = checkHtml(`
      ${adjacent}
      ${rightUnderlay}
      ${rightRoute}
    `, 'showcase');
    assert.notEqual(code, 0, name);
    assert.equal(result.composition.metrics.properCrossings, 1, name);
    assert.equal(result.composition.metrics.resolvedCrossovers, 0, name);
  }
});

test('render output check: a crossover marker without a matching underlay fails closed', () => {
  const { code, result } = checkHtml(`
    <path data-graph-role="automatic-crossover-underlay" d="M 20 61 L 200 61" fill="none" stroke="var(--mask)" stroke-width="5.5" pointer-events="none"/>
    <path data-edge-id="left" data-edge-from="a" data-edge-to="b" data-composition-crossover="halo" d="M 20 60 L 200 60" class="a-default" stroke-width="1.5" marker-end="url(#arrowhead)"/>
    <path data-graph-role="automatic-crossover-underlay" d="M 100 20 L 100 120" fill="none" stroke="var(--mask)" stroke-width="5.5" pointer-events="none"/>
    <path data-edge-id="right" data-edge-from="c" data-edge-to="d" data-composition-crossover="halo" d="M 100 20 L 100 120" class="a-dashed" stroke-width="1.5" marker-end="url(#arrowhead-dashed)"/>
  `, 'showcase');
  assert.notEqual(code, 0);
  assert.equal(result.composition.metrics.properCrossings, 1);
  assert.equal(result.composition.metrics.resolvedCrossovers, 0);
  const crossing = result.composition.issues.find((item) => item.code === 'composition/proper-crossing');
  assert.equal(crossing?.severity, 'error');
});

test('render output check: shared endpoints and endpoint touches pass showcase', () => {
  const { code, result } = checkHtml(`
    <path data-edge-from="a" data-edge-to="b" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-from="a" data-edge-to="c" d="M 100 20 L 100 90" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
    <path data-edge-from="d" data-edge-to="e" d="M 20 100 L 100 100" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-from="f" data-edge-to="g" d="M 100 100 L 100 140" class="a-default" marker-end="url(#arrowhead)"/>
  `, 'showcase');
  assert.equal(code, 0);
  assert.equal(result.composition.metrics.properCrossings, 0);
  assert.equal(result.composition.metrics.ambiguousCorridors, 0);
});

test('render output check: relationship labels cannot hide another shared-source route', () => {
  for (const profile of ['standard', 'showcase']) {
    const { code, result } = checkHtml(`
      <path data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-composition-points="20,60;200,60" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
      <path data-edge-key="1" data-edge-id="sample" data-edge-from="dlq" data-edge-to="ops" data-composition-points="70,55;150,55" d="M 70 55 L 150 55" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
      <g data-detail="context" data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-edge-label="approved replay">
        <rect x="80" y="48" width="60" height="14" rx="3" class="c-mask"/>
        <text x="110" y="58">approved replay</text>
      </g>
    `, profile);

    assert.equal(result.composition.metrics.labelRouteClearanceIssues, 1);
    assert.equal(result.composition.metrics.minLabelRouteClearance, 0);
    const issue = result.composition.issues.find((item) => item.code === 'composition/label-route-clearance');
    assert.deepEqual(issue.labelRelationship, { id: 'approved', from: 'dlq', to: 'replay', label: 'approved replay', collectionIndex: 0, artifactIndex: 1 });
    assert.deepEqual(issue.otherRelationship, { id: 'sample', from: 'dlq', to: 'ops', label: '', collectionIndex: 1, artifactIndex: 2 });
    assert.equal(issue.segmentIndex, 0);
    assert.deepEqual(issue.labelRect, { x: 80, y: 48, width: 60, height: 14 });
    assert.equal(issue.clearance, 0);
    assert.equal(issue.intersectionLength, 60);
    assert.equal(issue.threshold, profile === 'showcase' ? 4 : 2);
    const check = result.checks.find((item) => item.name === 'label_route_clearance');
    if (profile === 'standard') {
      assert.equal(code, 0);
      assert.equal(check.ok, true);
      assert.equal(issue.severity, 'warning');
      assert.deepEqual(result.composition.summary, { errors: 0, warnings: 1 });
    } else {
      assert.notEqual(code, 0);
      assert.equal(check.ok, false);
      assert.match(check.details[0], /approved.*sample/);
      assert.match(check.details[0], /labelAt.*labelDx.*labelDy.*labelSegment/);
      assert.equal(issue.severity, 'error');
      assert.deepEqual(result.composition.summary, { errors: 1, warnings: 0 });
    }
  }
});

// `check` also runs against artifacts it did not produce, so a label the SVG
// canvas clips has to be measurable from the emitted markup alone.
test('render output check: a relationship label cannot leave the canvas', () => {
  for (const profile of ['standard', 'showcase']) {
    const { code, result } = checkHtml(`
      <path data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-composition-points="20,60;200,60" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
      <g data-detail="context" data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-edge-label="approved replay">
        <rect x="200" y="48" width="60" height="14" rx="3" class="c-mask"/>
        <text x="230" y="58">approved replay</text>
      </g>
    `, profile);

    assert.equal(result.composition.metrics.labelCanvasOverflowIssues, 1);
    const issue = result.composition.issues.find((item) => item.code === 'composition/label-canvas-containment');
    assert.equal(issue.label, 'approved replay');
    assert.deepEqual(issue.labelRect, { x: 200, y: 48, width: 60, height: 14 });
    assert.deepEqual(issue.viewBox, [240, 154]);
    assert.deepEqual(issue.overflowPx, { right: 20 });
    assert.match(issue.detail, /extends past the right edge by 20px/);
    // The rule owns no named check: it fails the receipt through composition,
    // exactly like composition/desktop-readability.
    assert.equal(result.checks.length, 9);
    assert.ok(result.checks.every((check) => check.ok));
    if (profile === 'standard') {
      assert.equal(code, 0);
      assert.equal(issue.severity, 'warning');
      assert.deepEqual(result.composition.summary, { errors: 0, warnings: 1 });
    } else {
      assert.notEqual(code, 0);
      assert.equal(issue.severity, 'error');
      assert.deepEqual(result.composition.summary, { errors: 1, warnings: 0 });
      assert.equal(result.ok, false);
    }
  }
});

test('render output check: a contained relationship label reports no overflow', () => {
  const { code, result } = checkHtml(`
    <path data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-composition-points="20,60;200,60" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
    <g data-detail="context" data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-edge-label="approved replay">
      <rect x="170" y="48" width="60" height="14" rx="3" class="c-mask"/>
      <text x="200" y="58">approved replay</text>
    </g>
  `, 'showcase');
  assert.equal(code, 0);
  assert.equal(result.composition.metrics.labelCanvasOverflowIssues, 0);
});

// A foreign artifact may author a legal non-zero viewBox origin, so containment
// is measured against [min-x, min-x + width], not [0, width]: measuring from
// zero passed a label the canvas clips and rejected a contained one.
test('render output check: label containment respects a positive viewBox origin', () => {
  const svgFor = (rect) => `
    <path data-edge-key="0" data-edge-from="a" data-edge-to="b" data-composition-points="110,80;330,80" d="M 110 80 L 330 80" class="a-default" marker-end="url(#arrowhead)"/>
    <g data-edge-key="0" data-edge-from="a" data-edge-to="b" data-edge-label="ship">
      <rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" rx="3" class="c-mask"/>
      <text x="${rect.x + rect.width / 2}" y="${rect.y + 10}">ship</text>
    </g>
  `;

  const contained = checkHtml(svgFor({ x: 280, y: 48, width: 40, height: 14 }), 'showcase', '100 0 240 160');
  assert.equal(contained.code, 0, JSON.stringify(contained.result.composition.issues));
  assert.equal(contained.result.composition.metrics.labelCanvasOverflowIssues, 0);

  const clipped = checkHtml(svgFor({ x: 80, y: 48, width: 60, height: 14 }), 'showcase', '100 0 240 160');
  assert.notEqual(clipped.code, 0);
  const issue = clipped.result.composition.issues.find((item) => item.code === 'composition/label-canvas-containment');
  assert.deepEqual(issue.overflowPx, { left: 20 });
  assert.deepEqual(issue.viewBoxOrigin, [100, 0]);
  assert.match(issue.detail, /extends past the left edge by 20px \(label rect \[80, 48, 60, 14\]; viewBox 240x160 at 100,0\)/);
});

test('render output check: label containment respects a negative viewBox origin', () => {
  const svgFor = (rect) => `
    <path data-edge-key="0" data-edge-from="a" data-edge-to="b" data-composition-points="-40,80;170,80" d="M -40 80 L 170 80" class="a-default" marker-end="url(#arrowhead)"/>
    <g data-edge-key="0" data-edge-from="a" data-edge-to="b" data-edge-label="ship">
      <rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" rx="3" class="c-mask"/>
      <text x="${rect.x + rect.width / 2}" y="${rect.y + 10}">ship</text>
    </g>
  `;

  const contained = checkHtml(svgFor({ x: -50, y: -30, width: 40, height: 14 }), 'showcase', '-60 -40 240 160');
  assert.equal(contained.code, 0, JSON.stringify(contained.result.composition.issues));
  assert.equal(contained.result.composition.metrics.labelCanvasOverflowIssues, 0);

  const clipped = checkHtml(svgFor({ x: 150, y: 48, width: 60, height: 14 }), 'showcase', '-60 -40 240 160');
  assert.notEqual(clipped.code, 0);
  const issue = clipped.result.composition.issues.find((item) => item.code === 'composition/label-canvas-containment');
  assert.deepEqual(issue.overflowPx, { right: 30 });
  assert.deepEqual(issue.viewBoxOrigin, [-60, -40]);
  assert.match(issue.detail, /extends past the right edge by 30px \(label rect \[150, 48, 60, 14\]; viewBox 240x160 at -60,-40\)/);
});

test('render output check: repeated endpoint messages keep their own stable owner identity', () => {
  const { code, result } = checkHtml(`
    <g data-edge-key="0" data-edge-from="client" data-edge-to="api" data-edge-label="first request">
      <path data-composition-edge-from="client" data-composition-edge-to="api" data-composition-points="20,20;200,20" d="M 20 20 L 200 20" class="a-default" marker-end="url(#arrowhead)"/>
      <g data-detail="context"><rect x="70" y="2" width="80" height="16" class="c-mask"/></g>
    </g>
    <g data-edge-key="1" data-edge-from="client" data-edge-to="api" data-edge-label="second request">
      <path data-composition-edge-from="client" data-composition-edge-to="api" data-composition-points="20,60;200,60" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
      <g data-detail="context"><rect x="70" y="72" width="80" height="16" class="c-mask"/></g>
    </g>
    <path data-edge-key="2" data-edge-from="worker" data-edge-to="store" data-composition-points="20,80;200,80" d="M 20 80 L 200 80" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
  `, 'showcase');
  assert.notEqual(code, 0);
  const issues = result.composition.issues.filter((item) => item.code === 'composition/label-route-clearance');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].label, 'second request');
  assert.equal(issues[0].labelRelationship.collectionIndex, 1);
  assert.equal(issues[0].otherRelationship.collectionIndex, 2);
});

test('render output check: duplicate fragments of the owning relationship stay exempt', () => {
  const { code, result } = checkHtml(`
    <path data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-composition-points="20,60;200,60" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-composition-points="20,60;200,60" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
    <g data-detail="context" data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-edge-label="approved replay">
      <rect x="80" y="48" width="60" height="14" rx="3" class="c-mask"/>
      <text x="110" y="58">approved replay</text>
    </g>
  `, 'showcase');
  assert.equal(code, 0);
  assert.equal(result.composition.metrics.labelRouteClearanceIssues, 0);
  assert.equal(result.composition.metrics.minLabelRouteClearance, null);
});

test('render output check: duplicate fragments of another relationship count once', () => {
  const { result } = checkHtml(`
    <path data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-composition-points="20,60;200,60" d="M 20 60 L 200 60" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-key="1" data-edge-id="sample" data-edge-from="dlq" data-edge-to="ops" data-composition-points="70,55;150,55" d="M 70 55 L 150 55" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
    <path data-edge-key="1" data-edge-id="sample" data-edge-from="dlq" data-edge-to="ops" data-composition-points="70,55;150,55" d="M 70 55 L 150 55" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
    <g data-detail="context" data-edge-key="0" data-edge-id="approved" data-edge-from="dlq" data-edge-to="replay" data-edge-label="approved replay">
      <rect x="80" y="48" width="60" height="14" rx="3" class="c-mask"/>
      <text x="110" y="58">approved replay</text>
    </g>
  `, 'showcase');
  assert.equal(result.composition.metrics.labelRouteClearanceIssues, 1);
});

test('render output check: label-route thresholds include exact 2px and 4px boundaries', () => {
  const body = (otherY) => `
    <path data-edge-key="0" data-edge-from="a" data-edge-to="b" data-composition-points="20,70;200,70" d="M 20 70 L 200 70" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-key="1" data-edge-from="c" data-edge-to="d" data-composition-points="70,${otherY};150,${otherY}" d="M 70 ${otherY} L 150 ${otherY}" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
    <g data-detail="context" data-edge-key="0" data-edge-from="a" data-edge-to="b" data-edge-label="handoff">
      <rect x="80" y="48" width="60" height="14" rx="3" class="c-mask"/>
      <text x="110" y="58">handoff</text>
    </g>
  `;
  const standardAtTwo = checkHtml(body(64), 'standard');
  assert.equal(standardAtTwo.code, 0);
  assert.equal(standardAtTwo.result.composition.metrics.labelRouteClearanceIssues, 0);
  assert.equal(standardAtTwo.result.composition.metrics.minLabelRouteClearance, 2);

  const standardBelowTwo = checkHtml(body(63.9), 'standard');
  assert.equal(standardBelowTwo.code, 0);
  assert.equal(standardBelowTwo.result.composition.metrics.labelRouteClearanceIssues, 1);
  assert.equal(standardBelowTwo.result.composition.summary.warnings, 1);

  const showcaseAtTwo = checkHtml(body(64), 'showcase');
  assert.notEqual(showcaseAtTwo.code, 0);
  assert.equal(showcaseAtTwo.result.composition.metrics.labelRouteClearanceIssues, 1);
  assert.equal(showcaseAtTwo.result.composition.issues.find((item) => item.code === 'composition/label-route-clearance').threshold, 4);

  const showcaseAtFour = checkHtml(body(66), 'showcase');
  assert.equal(showcaseAtFour.code, 0);
  assert.equal(showcaseAtFour.result.composition.metrics.labelRouteClearanceIssues, 0);
  assert.equal(showcaseAtFour.result.composition.metrics.minLabelRouteClearance, 4);

  const showcaseBelowFour = checkHtml(body(65.9), 'showcase');
  assert.notEqual(showcaseBelowFour.code, 0);
  assert.equal(showcaseBelowFour.result.composition.metrics.labelRouteClearanceIssues, 1);
  assert.equal(showcaseBelowFour.result.composition.summary.errors, 1);
});

function automaticArrow(id, from, to, points, width = 1.5) {
  const d = points.map(([x, y], index) => `${index ? 'L' : 'M'} ${x} ${y}`).join(' ');
  return `<path data-graph-role="automatic-crossover-underlay" d="${d}" fill="none" stroke="var(--mask)" stroke-width="${width + 4}" pointer-events="none"/>
    <path data-edge-id="${id}" data-edge-from="${from}" data-edge-to="${to}" data-composition-points="${points.map((point) => point.join(',')).join(';')}" data-composition-crossover="halo" data-composition-independent="true" d="${d}" class="a-default" stroke-width="${width}" marker-end="url(#arrowhead)"/>`;
}

function automaticWorkflowArrow(id, from, to, points) {
  const d = points.map(([x, y], index) => `${index ? 'L' : 'M'} ${x} ${y}`).join(' ');
  return `<path data-edge-id="${id}" data-edge-from="${from}" data-edge-to="${to}" data-composition-routing="workflow-v2-auto" data-composition-points="${points.map((point) => point.join(',')).join(';')}" d="${d}" class="a-default" marker-end="url(#arrowhead)"/>`;
}

test('render output check: automatic workflow counterflow warns in standard and fails showcase without a halo', () => {
  const markup = automaticWorkflowArrow('admission', 'a', 'hub', [[60, 20], [60, 100]])
    + automaticWorkflowArrow('dispatch', 'hub', 'b', [[60, 100], [60, 49], [140, 49]]);
  for (const profile of ['standard', 'showcase']) {
    const { code, result } = checkHtml(markup, profile);
    assert.equal(code, profile === 'showcase' ? 1 : 0);
    const issue = result.composition.issues.find((entry) => entry.code === 'composition/ambiguous-corridor');
    assert.equal(issue?.severity, profile === 'showcase' ? 'error' : 'warning');
    assert.equal(issue?.overlapLength, 51);
    assert.deepEqual([issue?.relationship.id, issue?.otherRelationship.id], ['admission', 'dispatch']);
    assert.deepEqual(result.composition.summary, profile === 'showcase'
      ? { errors: 1, warnings: 0 } : { errors: 0, warnings: 1 });
  }
  for (const preserved of [
    markup.replaceAll(' data-composition-routing="workflow-v2-auto"', ''),
    markup.replace(' data-composition-routing="workflow-v2-auto"', ''),
    markup.replaceAll('workflow-v2-auto', 'workflow-v1'),
  ]) {
    const { code, result } = checkHtml(preserved, 'showcase');
    assert.equal(code, 0, JSON.stringify(result));
    assert.equal(result.composition.metrics.ambiguousCorridors, 0);
  }
  const sharedTrunk = automaticWorkflowArrow('first', 'hub', 'a', [[60, 20], [60, 100]])
    + automaticWorkflowArrow('second', 'hub', 'b', [[60, 20], [60, 70], [140, 70]]);
  const sameDirection = checkHtml(sharedTrunk, 'showcase');
  assert.equal(sameDirection.code, 0, JSON.stringify(sameDirection.result));
  assert.equal(sameDirection.result.composition.metrics.ambiguousCorridors, 0);
});

test('render output check: automatic workflow shared-endpoint X is checked independently of halo claims', () => {
  const markup = automaticWorkflowArrow('first', 'a', 'hub', [[20, 20], [80, 20], [80, 80], [140, 80]])
    + automaticWorkflowArrow('second', 'b', 'hub', [[20, 100], [120, 100], [120, 40], [140, 40]]);
  for (const profile of ['standard', 'showcase']) {
    const { code, result } = checkHtml(markup, profile);
    assert.equal(code, profile === 'showcase' ? 1 : 0);
    assert.equal(result.composition.metrics.properCrossings, 1);
    assert.equal(result.composition.metrics.resolvedCrossovers, 0);
    const issue = result.composition.issues.find((entry) => entry.code === 'composition/proper-crossing');
    assert.equal(issue?.severity, profile === 'showcase' ? 'error' : 'warning');
    assert.deepEqual(issue?.point, [120, 80]);
  }
  const mixed = checkHtml(markup.replace(' data-composition-routing="workflow-v2-auto"', ''), 'showcase');
  assert.equal(mixed.code, 0, JSON.stringify(mixed.result));
  const falseHalo = markup.replaceAll('data-composition-routing=', 'data-composition-crossover="halo" data-composition-independent="true" data-composition-routing=');
  const forged = checkHtml(falseHalo, 'showcase');
  assert.equal(forged.code, 1, 'routing provenance cannot certify an absent crossover halo');
  assert.equal(forged.result.composition.metrics.properCrossings, 1);
  assert.equal(forged.result.composition.metrics.resolvedCrossovers, 0);

  const unrelated = markup.replace('data-edge-to="hub"', 'data-edge-to="other"');
  const marked = checkHtml(unrelated, 'showcase');
  const unmarked = checkHtml(unrelated.replaceAll(' data-composition-routing="workflow-v2-auto"', ''), 'showcase');
  assert.equal(marked.code, 1);
  assert.equal(unmarked.code, 1, 'an automatic marker only tightens existing crossing acceptance');
});

test('render output check: independent shared-endpoint crossings still recommend visual review', () => {
  const markup = automaticArrow('first', 'a', 'hub', [[20, 20], [80, 20], [80, 80], [140, 80]])
    + automaticArrow('second', 'b', 'hub', [[20, 100], [120, 100], [120, 40], [140, 40]]);
  const { code, result } = checkHtml(markup, 'showcase');
  assert.equal(code, 0, JSON.stringify(result));
  assert.equal(result.composition.metrics.resolvedCrossovers, 1);
  assert.equal(result.composition.metrics.properCrossings, 0);
  assert.equal(result.composition.metrics.routesOverSuggestedBends, 0);
  assert.equal(result.composition.metrics.routesOverSuggestedStretch, 0);
  const summary = compactFinalizeReceipt({ ok: true, stages: { check: { receipt: result } } });
  assert.deepEqual(summary.visualReviewRecommendation.signals, { rawCrossings: 1, resolvedCrossovers: 1 });
  const affected = summary.visualReviewRecommendation.affectedRoutes;
  assert.equal(affected.crossings.length, 1);
  assert.equal(affected.crossings[0].left.id, 'first');
  assert.equal(affected.crossings[0].right.id, 'second');
  assert.deepEqual(affected.crossings[0].point, [120, 80]);
  assert.equal(affected.crossings[0].sharedNode, 'hub');
  assert.match(summary.visualReviewRecommendation.hints[0], /move node a or b so the two reach hub from different sides/);
  assert.deepEqual(affected.detours, []);
  assert.equal(affected.truncated, false);
  assert.equal(summary.visualReview, 'not-requested');
  // A legacy/authored shared junction must keep its existing interpretation.
  for (const preserved of [
    markup.replaceAll(' data-composition-independent="true"', ''),
    markup.replace(' data-composition-independent="true"', ''),
  ]) {
    const legacy = checkHtml(preserved, 'showcase');
    assert.equal(legacy.code, 0, JSON.stringify(legacy.result));
    assert.equal(legacy.result.composition.metrics.resolvedCrossovers, 0);
    assert.equal(legacy.result.composition.metrics.rawCrossings, 1);
  }
});

test('drawn crossings count multiple encounters of the same two paths, including shared endpoints', () => {
  const markup = automaticArrow('upper', 'a', 'hub', [[20, 70], [200, 70]])
    + automaticArrow('lower', 'b', 'hub', [[50, 30], [50, 110], [150, 110], [150, 30]]);
  for (const independent of [true, false]) {
    const body = independent ? markup : markup.replaceAll(' data-composition-independent="true"', '');
    const { code, result } = checkHtml(body, 'showcase');
    assert.equal(code, 0, JSON.stringify(result.composition.issues));
    const { metrics } = result.composition;
    assert.equal(metrics.properCrossings, 0);
    assert.equal(metrics.resolvedCrossovers, Number(independent));
    assert.equal(metrics.rawCrossings, 2);
    const { visualReviewRecommendation: review } = compactFinalizeReceipt({ ok: true, stages: { check: { receipt: result } } });
    assert.equal(review.signals.rawCrossings, 2);
    assert.equal(review.affectedRoutes.crossings.length, 1);
    assert.equal(review.affectedRoutes.crossings[0].count, 2);
    assert.equal(review.affectedRoutes.crossings[0].sharedNode, 'hub');
  }
});

test('a foreground Architecture title names a hidden stroke even when its arrowhead is clear', () => {
  const frame = `<g data-graph-role="structural-frame-label" data-composition-frame-kind="region"
    data-composition-frame-id="0" data-composition-frame-label="Workers">
    <rect data-graph-role="structural-frame-label-mask" x="100" y="40" width="80" height="16"/></g>`;
  const inspect = (d, behind = false) => {
    const arrow = `<path data-edge-id="read" data-edge-from="api" data-edge-to="db" d="${d}"
      class="a-default" marker-end="url(#arrowhead)" data-composition-points="20,10;240,10"/>`;
    return checkRenderOutputHtml(`<svg viewBox="0 0 400 250" data-diagram-type="architecture">
      ${behind ? frame + arrow : arrow + frame}</svg>`);
  };
  const receipt = inspect('M20 48H240');
  assert.equal(receipt.ok, true);
  assert.equal(receipt.composition.metrics.arrowheadMasks, undefined);
  const { visualReviewRecommendation: review } = compactFinalizeReceipt({
    ok: true, type: 'architecture', stages: { check: { receipt } },
  });
  assert.deepEqual(review.signals, { frameTitleMasks: 1 });
  const [hit] = review.affectedRoutes.frameTitleMasks;
  assert.equal(hit.label, 'Workers');
  assert.equal(hit.relationship.id, 'read');
  assert.equal(inspect('M20 48H240', true).composition.metrics.frameTitleMasks, undefined);
  assert.equal(inspect('M20 40H240').composition.metrics.frameTitleMasks, undefined);
  assert.equal(inspect('M20 48H90M190 48H240').composition.metrics.frameTitleMasks, undefined);
});

test('a Dataflow reply on the request shaft gets a review signal even with zero crossings', () => {
  const inspect = (out, back) => checkRenderOutputHtml(
    `<svg viewBox="0 0 400 250" data-motion-choreography="stream" data-quality-profile="showcase">
      <path data-edge-id="send" data-edge-from="ui" data-edge-to="api" d="${out}"
        class="a-default" marker-end="url(#arrowhead)" data-composition-points="20,10;240,10"/>
      <path data-edge-id="reply" data-edge-from="api" data-edge-to="ui" d="${back}"
        class="a-default" marker-end="url(#arrowhead)" data-composition-points="240,80;20,80"/>
    </svg>`);
  const receipt = inspect('M20 40H240', 'M210 40H120H40');
  assert.equal(receipt.ok, true);
  assert.equal(receipt.composition.metrics.rawCrossings, 0);
  assert.equal(receipt.composition.metrics.counterflowPairs, 1);
  const { visualReviewRecommendation: review } = compactFinalizeReceipt({
    ok: true, type: 'dataflow', stages: { check: { receipt } },
  });
  assert.deepEqual(review.signals, { counterflowPairs: 1 });
  const [hit] = review.affectedRoutes.counterflows;
  assert.deepEqual([hit.left.id, hit.right.id, hit.overlapLength], ['send', 'reply', 170]);
  assert.deepEqual([hit.from, hit.to], [[40, 40], [210, 40]]);
  assert.match(review.reason, /opposite/);
  for (const back of ['M40 40H210', 'M210 50H40', 'M27 40H10', 'M240 40H235M25 40H15']) {
    assert.equal(inspect('M20 40H240', back).composition.metrics.counterflowPairs, 0, back);
  }
  assert.equal(inspect('M20 40H240', 'M240 40H236H232').composition.metrics.counterflowPairs, 1);
  const together = inspect('M20 40H240', 'M40 40H130H210');
  assert.equal(together.composition.metrics.counterflowPairs, 0);
  const same = compactFinalizeReceipt({ ok: true, type: 'dataflow', stages: { check: { receipt: together } } });
  assert.deepEqual(same.visualReviewRecommendation.signals, { sharedFlowPairs: 1 });
  const [shared] = same.visualReviewRecommendation.affectedRoutes.sharedFlows;
  assert.deepEqual([shared.left.id, shared.right.id, shared.overlapLength], ['send', 'reply', 170]);
  assert.equal(inspect('M20 40H240', 'M40 40H47').composition.metrics.sharedFlowPairs, 0);
  assert.equal(inspect('M20 40H240', 'M40 40H150M210 40H190').composition.metrics.sharedFlowPairs, 0);
  const twice = inspect('M20 40H240V160', 'M240 160V40H20').composition;
  assert.equal(twice.metrics.counterflowPairs, 1, 'two shared runs still form one ambiguous pair');
  assert.equal(twice.routeReview.counterflows[0].overlapLength, 220);
});

test('an incomplete Dataflow counterflow review retains the measured crossing count', () => {
  const key = 'ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS';
  const prior = process.env[key];
  try {
    process.env[key] = '1';
    const receipt = checkRenderOutputHtml(`<svg viewBox="0 0 400 250" data-motion-choreography="stream">
      <path data-edge-from="ui" data-edge-to="api" d="M20 40H100V80H240" class="a-default" marker-end="url(#arrowhead)"/>
      <path data-edge-from="api" data-edge-to="ui" d="M240 140H90V180H30" class="a-default" marker-end="url(#arrowhead)"/>
    </svg>`);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.composition.metrics.rawCrossings, 0);
    assert.equal(receipt.composition.metrics.counterflowPairs, null);
    assert.equal(receipt.composition.metrics.sharedFlowPairs, null);
    const review = compactFinalizeReceipt({ ok: true, type: 'dataflow', stages: { check: { receipt } } });
    assert.equal(review.visualReviewRecommendation.signals.counterflowsIncomplete, true);
  } finally {
    if (prior === undefined) delete process.env[key];
    else process.env[key] = prior;
  }
});

test('render output check: automatic shared destinations do not excuse long merged corridors', () => {
  const markup = automaticArrow('first', 'a', 'hub', [[20, 20], [100, 20], [100, 140]])
    + automaticArrow('second', 'b', 'hub', [[180, 60], [100, 60], [100, 120], [140, 120], [140, 140]]);
  const { code, result } = checkHtml(markup, 'showcase');
  assert.equal(code, 1);
  const issue = result.composition.issues.find((entry) => entry.code === 'composition/ambiguous-corridor');
  assert.equal(issue?.overlapLength, 60);
  // Explicit junctions retain their historical compatibility contract.
  const authored = checkHtml(markup.replaceAll('data-composition-crossover="halo"', ''), 'showcase');
  assert.equal(authored.code, 0, JSON.stringify(authored.result));
});

test('render output check: incoming automatic markers must fit their actual stroke width', () => {
  for (const [spacing, width, collision] of [[7, 1.5, true], [14, 1.5, false], [14, 4, true], [32, 4, false]]) {
    const markup = automaticArrow('first', 'a', 'hub', [[100, 40], [100, 120]], width)
      + automaticArrow('second', 'b', 'hub', [[100 + spacing, 40], [100 + spacing, 120]], width);
    const { code, result } = checkHtml(markup, 'showcase');
    assert.equal(code, collision ? 1 : 0, JSON.stringify(result));
    const issue = result.composition.issues.find((entry) => entry.code === 'composition/arrowhead-collision');
    assert.equal(Boolean(issue), collision);
    if (issue) {
      assert.equal(issue.distancePx, spacing);
      assert.equal(issue.minimumPx, width * 7);
    }
  }
});

test('render output check: unrelated shared corridors warn in standard and fail showcase', () => {
  for (const profile of ['standard', 'showcase']) {
    const { code, result } = checkHtml(`
      <path data-edge-id="first" data-edge-from="a" data-edge-to="b" data-composition-points="20,60;140,60;140,100" d="M 20 60 L 140 60 L 140 100" class="a-default" marker-end="url(#arrowhead)"/>
      <path data-edge-id="second" data-edge-from="c" data-edge-to="d" data-composition-points="60,60;180,60;180,100" d="M 60 60 L 180 60 L 180 100" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
    `, profile);
    assert.equal(result.composition.metrics.ambiguousCorridors, 1);
    assert.equal(result.composition.issues[0].code, 'composition/ambiguous-corridor');
    assert.equal(result.composition.issues[0].overlapLength, 80);
    assert.deepEqual(result.composition.issues[0].from, [60, 60]);
    assert.deepEqual(result.composition.issues[0].to, [140, 60]);
    const check = result.checks.find((item) => item.name === 'relationship_corridors');
    if (profile === 'standard') {
      assert.equal(code, 0);
      assert.equal(check.ok, true);
      assert.deepEqual(result.composition.summary, { errors: 0, warnings: 1 });
      assert.equal(result.composition.issues[0].severity, 'warning');
    } else {
      assert.notEqual(code, 0);
      assert.equal(check.ok, false);
      assert.match(check.details[0], /\[composition\/ambiguous-corridor\] showcase/);
      assert.match(check.details[0], /relationship id "first".*relationship id "second"/);
      assert.deepEqual(result.composition.summary, { errors: 1, warnings: 0 });
      assert.equal(result.composition.issues[0].severity, 'error');
    }
  }
});

test('render output check: visible quadratic crossing is caught in showcase', () => {
  const { code, result } = checkHtml(`
    <path data-edge-from="a" data-edge-to="b" d="M 20 90 Q 100 10 180 90" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-from="c" data-edge-to="d" d="M 103 20 L 103 120" class="a-dashed" marker-end="url(#arrowhead-dashed)"/>
  `, 'showcase');
  assert.notEqual(code, 0);
  assert.equal(result.composition.metrics.properCrossings, 1);
  assert.equal(result.composition.status, 'fail');
});

test('render output check: container border runs fail both profiles with frame identity', () => {
  for (const profile of ['standard', 'showcase']) {
    const { code, result } = checkHtml(`
      <rect data-composition-frame-kind="stage" data-composition-frame-id="sources" x="40" y="40" width="160" height="80" rx="10"/>
      <path data-edge-id="events" data-edge-from="web" data-edge-to="edge" data-composition-points="60,40;150,40" d="M 60 40 L 150 40" class="a-default" marker-end="url(#arrowhead)"/>
    `, profile);
    assert.notEqual(code, 0);
    const check = result.checks.find((item) => item.name === 'container_border_runs');
    assert.equal(check.ok, false);
    assert.match(check.details[0], /\[composition\/container-border-run\].*relationship id "events"/);
    assert.match(check.details[0], /stage "sources" top border for 90px/);
    assert.equal(result.composition.summary.errors, 1);
    assert.equal(result.composition.metrics.containerBorderRuns, 1);
    assert.equal(result.composition.issues[0].code, 'composition/container-border-run');
  }
});

test('render output check: perpendicular crossings, rounded-corner touches, and tangent Q curves pass', () => {
  const { code, result } = checkHtml(`
    <rect data-composition-frame-kind="group" data-composition-frame-id="safe" x="40" y="40" width="160" height="80" rx="10"/>
    <path data-edge-from="a" data-edge-to="b" d="M 100 10 L 100 80" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-from="c" data-edge-to="d" d="M 40 40 L 49 40" class="a-default" marker-end="url(#arrowhead)"/>
    <path data-edge-from="e" data-edge-to="f" d="M 20 70 Q 40 40 60 40" class="a-default" marker-end="url(#arrowhead)"/>
  `, 'showcase');
  assert.equal(code, 0);
  assert.equal(result.composition.metrics.containerBorderRuns, 0);
});

test('render output check: a fully collinear quadratic primitive is a border run', () => {
  const { code, result } = checkHtml(`
    <rect data-composition-frame-kind="segment" data-composition-frame-id="retry" x="40" y="40" width="160" height="80" rx="10"/>
    <path data-edge-from="a" data-edge-to="b" d="M 60 40 Q 100 40 140 40" class="a-default" marker-end="url(#arrowhead)"/>
  `);
  assert.notEqual(code, 0);
  assert.equal(result.composition.metrics.containerBorderRuns, 1);
});

test('render output check: composition receipt records neutral normalized route metrics', () => {
  const { code, result } = checkHtml(`
    <path data-edge-from="a" data-edge-to="b" data-composition-points="0,20;10,20;30,20;30,28;50,28;50,50" d="M 0 20 L 30 20 L 30 28 L 50 28 L 50 50" class="a-default" marker-end="url(#arrowhead)"/>
  `);
  assert.equal(code, 0);
  assert.equal(result.composition.metrics.maxBends, 3);
  assert.equal(result.composition.metrics.routesOverSuggestedBends, 1);
  assert.equal(result.composition.metrics.minSegmentPx, 8);
  assert.equal(result.composition.metrics.shortSegmentCount, 1);
  assert.equal(result.composition.metrics.shortInteriorSegmentCount, 1);
  assert.equal(result.composition.metrics.shortEndpointSegmentCount, 0);
  assert.equal(result.composition.metrics.microSegmentCount, 0);
  assert.deepEqual(result.composition.suggestedLimits, { bendsPerRelationship: 2, stretch: 1.35, segmentPx: 16, microSegmentPx: 8 });
});

test('render output check: detours identify intervening nodes without failing valid routing', () => {
  for (const vertical of [false, true]) {
    const point = (x, y) => vertical ? [y, x] : [x, y];
    const rect = (id, x, y, extra = '') => {
      const [left, top] = point(x, y);
      return `<g data-node-id="${id}" data-node-label="${id} role" ${extra}><rect class="c-mask" x="${left}" y="${top}" width="40" height="40"/></g>`;
    };
    const points = [[50, 70], [70, 70], [70, 20], [190, 20], [190, 70], [210, 70]].map(([x, y]) => point(x, y));
    const edge = `<path data-edge-from="a" data-edge-to="b" data-composition-points="${points.map(p => p.join(',')).join(';')}" d="M ${points.map(p => p.join(' ')).join(' L ')}" class="a-default" marker-end="url(#arrowhead)"/>`;
    const endpoints = rect('a', 10, 50) + rect('b', 210, 50);
    const { code, result } = checkHtml(endpoints + rect('blocker', 110, 50) + rect('off-row', 110, 100) + edge, 'showcase', '0 0 560 280');
    assert.equal(code, 0, 'a legal route around an intervening node is still valid');
    assert.deepEqual(result.composition.summary, { errors: 0, warnings: 0 });
    assert.deepEqual(result.composition.routeReview.detours[0].directCorridorBlockers, [{
      id: 'blocker', label: 'blocker role', box: [...point(110, 50), 40, 40],
    }]);

    const transformed = checkHtml(endpoints + `<g transform="translate(100 100)">${rect('blocker', 110, 50)}</g>` + edge, 'showcase', '0 0 560 280');
    assert.equal(transformed.result.composition.routeReview.detours[0].directCorridorBlockers, undefined, 'unresolved coordinate spaces are not guessed');
    const offset = checkHtml(rect('a', 10, 40) + rect('b', 210, 50) + rect('blocker', 110, 50) + edge, 'showcase', '0 0 560 280');
    assert.equal(offset.result.composition.routeReview.detours[0].directCorridorBlockers, undefined, 'different rows have no single direct corridor');
  }
});

test('render output check: endpoint stubs from 8px pass while cramped interior turns are profile-aware', () => {
  const clean = checkHtml(`
    <path data-edge-id="lane-hop" data-edge-from="a" data-edge-to="b" data-composition-points="0,20;13,20;13,60;80,60;80,73" d="M 0 20 L 13 20 L 13 60 L 80 60 L 80 73" class="a-default" marker-end="url(#arrowhead)"/>
  `, 'showcase');
  assert.equal(clean.code, 0);
  assert.equal(clean.result.composition.metrics.shortEndpointSegmentCount, 2);
  assert.equal(clean.result.composition.metrics.shortInteriorSegmentCount, 0);

  const standard = checkHtml(`
    <path data-edge-id="tight" data-edge-from="a" data-edge-to="b" data-composition-points="0,20;24,20;24,29;80,29" d="M 0 20 L 24 20 L 24 29 L 80 29" class="a-default" marker-end="url(#arrowhead)"/>
  `, 'standard');
  assert.equal(standard.code, 0);
  assert.deepEqual(standard.result.composition.summary, { errors: 0, warnings: 1 });
  assert.equal(standard.result.composition.issues[0].code, 'composition/short-interior-segment');
  assert.equal(standard.result.checks.find((item) => item.name === 'route_rhythm').ok, true);

  const showcase = checkHtml(`
    <path data-edge-id="tight" data-edge-from="a" data-edge-to="b" data-composition-points="0,20;24,20;24,29;80,29" d="M 0 20 L 24 20 L 24 29 L 80 29" class="a-default" marker-end="url(#arrowhead)"/>
  `, 'showcase');
  assert.notEqual(showcase.code, 0);
  assert.deepEqual(showcase.result.composition.summary, { errors: 1, warnings: 0 });
  const rhythm = showcase.result.checks.find((item) => item.name === 'route_rhythm');
  assert.equal(rhythm.ok, false);
  assert.match(rhythm.details[0], /\[composition\/short-interior-segment\] showcase relationship id "tight"/);
});

process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

test('readability node ownership survives nested groups and does not leak after closing', () => {
  const nested = checkHtml(`
    <g data-node-id="outer"><g/><g><text data-detail="context" font-size="7">Repeated</text></g></g>
  `, 'showcase', '0 0 1200 400');
  assert.equal(nested.result.composition.issues[0].nodeId, 'outer');
  const loose = checkHtml(`
    <g data-node-id="outer"><g><text data-node-label font-size="12">Readable</text></g></g>
    <text data-boundary-label font-size="7">Repeated</text>
  `, 'showcase', '0 0 1200 400');
  assert.equal(loose.result.composition.issues[0].nodeId, undefined);
});

for (const position of ['before', 'after']) {
  test(`render output check: finite_svg ignores HTML numeric attributes ${position} SVG`, () => {
    const htmlPath = path.join(tmp, `finite-html-${position}.html`);
    const html = '<div x="NaN" width="Infinity"><input width="NaN"><br></div>';
    const svg = '<svg viewBox="0 0 240 160"><rect x="10" y="10" width="20" height="20"/></svg>';
    fs.writeFileSync(htmlPath, `<!doctype html><html><body>${position === 'before' ? html + svg : svg + html}</body></html>`);
    const result = JSON.parse(execFileSync(process.execPath, [checker, htmlPath], { encoding: 'utf8' }));
    const check = result.checks.find(item => item.name === 'finite_svg');
    assert.equal(check.ok, true);
    assert.deepEqual(check.details, []);
  });
}

test('render output check: finite_svg ignores comments and CDATA but still checks real elements', () => {
  const { result } = checkHtml(`
    <!-- <rect x="NaN"/> -->
    <![CDATA[<path d="Infinity"/>]]>
    <rect x="12" y="20" width="50" height="40"/>
    <circle cx="NaN" cy="20" r="5"/>
  `);
  const check = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, ['circle cx="NaN"']);
});

test('file checker preserves raw byte identity and standalone error channels', () => {
  const file = path.join(tmp, 'raw-bytes.html');
  const bytes = Buffer.from([0xff, 0x00, 0xc3, 0x28]);
  for (const readable of [false, true]) {
    if (readable) fs.writeFileSync(file, bytes);
    const { status, stdout, stderr } = spawnSync(process.execPath, [checker, file], { encoding: 'utf8' });
    assert.equal(status, 1);
    assert.deepEqual(checkRenderOutputFile(file), { status, stdout, stderr });
    if (readable) {
      assert.deepEqual(JSON.parse(stdout).artifact, {
        bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    } else {
      assert.equal(stdout, '');
      assert.equal(JSON.parse(stderr).checks[0].name, 'file_readable');
    }
  }
});

test('render output check CLI exits with a JSON failure receipt for invalid HTML geometry', () => {
  const html = '<svg viewBox="0 0 240 154"><rect x="NaN" y="20" width="40" height="40"/></svg>';
  const htmlPath = path.join(tmp, 'invalid-geometry.html');
  fs.writeFileSync(htmlPath, html);

  for (const input of [htmlPath, '--stdin']) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [checker, input], { input: html, encoding: 'utf8' });
    assert.equal(status, 1, stdout + stderr);
    const result = JSON.parse(stdout);
    assert.equal(result.ok, false);
    assert.equal(result.file, input === '--stdin' ? '<stdin>' : htmlPath);
    assert.equal(result.artifact.bytes, Buffer.byteLength(html));
    assert.equal(result.checks.find(({ name }) => name === 'finite_svg')?.ok, false);
  }

  const usage = spawnSync(process.execPath, [checker], { encoding: 'utf8' });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /Usage:/);
});

test('render output check: finite_svg decodes numeric references once and reports raw evidence', () => {
  const { result } = checkHtml(`
    <rect x="&#78;aN" y="&#x49;&#110;&#102;&#105;&#110;&#105;&#116;&#121;"/>
    <circle cx="&#x4eaN" cy="&amp;#78;aN" r="10"/>
    <path d="M 0 0 L &#x4e;aN 12"/>
    <text x="10" y="10" data-note="&#78;aN">&#78;aN</text>
  `);
  const check = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, [
    'rect x="&#78;aN"',
    'rect y="&#x49;&#110;&#102;&#105;&#110;&#105;&#116;&#121;"',
    'path d="M 0 0 L &#x4e;aN 12"',
  ]);
});

test('render output check: finite_svg separates foreignObject HTML from SVG geometry', () => {
  const { result } = checkHtml(`
    <foreignObject x="NaN" y="0" width="100" height="100">
      <div xmlns="http://www.w3.org/1999/xhtml" x="NaN" width="Infinity">
        <input width="NaN"><br><div y="Infinity">HTML content</div>
      </div>
    </foreignObject>
    <rect x="Infinity"/>
  `);
  const check = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, ['foreignObject x="NaN"', 'rect x="Infinity"']);
  const nested = checkHtml(`
    <foreignObject><div x="NaN"><svg><rect x="NaN"/></svg></div></foreignObject>
  `).result.checks.find(item => item.name === 'finite_svg');
  assert.deepEqual(nested.details, ['rect x="NaN"']);
});

test('render output check: finite_svg covers root content after a nested svg closes', () => {
  const { result } = checkHtml(`
    <foreignObject x="0" y="0" width="10" height="10"><div><svg width="4" height="4"></svg></div></foreignObject>
    <rect x="NaN" y="0" width="10" height="10"/>
  `);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  const check = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, ['rect x="NaN"']);
});

test('render output check: encoded-only non-finite tokens follow nested SVG context', () => {
  const html = `<svg viewBox="0 0 240 154">
    <foreignObject><div x="&#78;aN">
      <svg><rect x="&#x4e;aN"/></svg>
      <span x="&#78;aN"></span>
    </div></foreignObject>
    <rect x="&#78;aN"/>
  </svg>`;
  const finite = source => checkRenderOutputHtml(source).checks.find(item => item.name === 'finite_svg');
  assert.deepEqual(finite(html).details, ['rect x="&#x4e;aN"', 'rect x="&#78;aN"']);
  assert.equal(finite(html.replaceAll('&#78;aN', '10').replaceAll('&#x4e;aN', '10')).ok, true);
});

test('render output check: single_svg ignores svg markup inside HTML comments', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<!-- previous draft: <svg viewBox="0 0 10 10"></svg> -->
<svg viewBox="0 0 240 154"><rect x="0" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, true);
});

test('render output check: single_svg still rejects two root svg elements', () => {
  for (const second of ['<svg viewBox="0 0 240 154"></svg>', '<svg viewBox="0 0 240 154">']) {
    const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"></svg>${second}
</body></html>`);
    const single = result.checks.find(item => item.name === 'single_svg');
    assert.equal(single.ok, false);
    assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
  }
});

test('render output check: single_svg checks possible suffix openers in context', () => {
  const root = '<svg viewBox="0 0 240 154"></svg>';
  const ignored = `<!-- <svg></svg> --><div data-note="<svg></svg>"></div><svg\u00a0></svg>`;
  for (const [suffix, count] of [
    ['<div>no additional diagram</div>', 1],
    [ignored, 1],
    [`${ignored}<SVG\fviewBox="0 0 240 154"></SVG>`, 2],
  ]) {
    const result = checkRenderOutputHtml(`${root}${suffix}`);
    assert.deepEqual(result.checks[0], {
      name: 'single_svg', ok: count === 1, details: [`found ${count} <svg> block(s)`],
    });
  }
});

test('render output check: inert HTML does not count as a displayed SVG', () => {
  const svg = '<svg viewBox="0 0 240 154"><rect x="0" width="10"/></svg>';
  const cases = [
    ...['textarea', 'title', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'].map(tag =>
      `<${tag}/></${tag}-suffix></${tag}\u00a0>${svg}</${tag.toUpperCase()} data-value=">">`),
    `<script type="application/json">{"diagram":"${svg.replaceAll('"', '\\"')}"}</ScRiPt>`,
    `<script><!-- <ScRiPt\t>${svg}</SCRIPT>${svg} --></script>`,
    `<script><!-- <script>${svg} --> </script>`,
    `<script><!-- <script>${svg}</scriptx>${svg}</script></script>`,
    `<script><!--> <script> </script>`,
    `<script><!-- ${svg}</script>`,
    `<template/>${svg}<svg/></template>`,
    `<template><template>${svg}</template><textarea></template>${svg}</textarea>${svg}</template>`,
    '<template><svg><![CDATA[</template>]]></svg></template>',
    `<figure><form><div></form><template shadowrootmode="open">${svg}</template></figure>`,
  ];
  const count = html => checkRenderOutputHtml(html).checks.find(check => check.name === 'single_svg');
  for (const inert of cases) {
    assert.deepEqual(count(inert).details, ['found 0 <svg> block(s)'], inert);
    assert.equal(count(inert + svg).ok, true, inert);
    assert.equal(count(svg + inert).ok, true, inert);
    assert.deepEqual(count(svg + inert + svg).details, ['found 2 <svg> block(s)'], inert);
  }
  for (const open of ['<plaintext/>', '<script>', '<textarea>', '<template>', '<style>']) {
    assert.deepEqual(count(open + svg).details, ['found 0 <svg> block(s)'], open);
    assert.equal(count(svg + open + svg).ok, true, open);
  }
  const foreign = checkRenderOutputHtml('<svg viewBox="0 0 240 154"><script/><rect x="NaN"/></svg>');
  assert.equal(foreign.checks.find(check => check.name === 'single_svg').ok, true);
  assert.equal(foreign.checks.find(check => check.name === 'finite_svg').ok, false);
});

test('render output check: inert context scanning scales with document length', () => {
  const root = '<svg viewBox="0 0 240 154"></svg>';
  const fragment = '<template><textarea></textareax><svg></textarea><script><!-- <script><svg></script> --></script></template>';
  const measure = count => {
    const html = root + fragment.repeat(count);
    const start = performance.now();
    for (let trial = 0; trial < 3; trial += 1) {
      assert.equal(checkRenderOutputHtml(html).checks[0].ok, true);
    }
    return performance.now() - start;
  };
  measure(1000);
  const small = measure(4000);
  const large = measure(16000);
  assert.ok(large < small * 8 + 125, `4× input took ${large.toFixed(1)} ms vs ${small.toFixed(1)} ms`);

  const measureParagraphBarrier = (depth, blocks) => {
    const html = `<p>${'<span>'.repeat(depth)}<template>${'<div></div>'.repeat(blocks)}</template>${'</span>'.repeat(depth)}</p>${root}`;
    const start = performance.now();
    for (let trial = 0; trial < 3; trial += 1) {
      assert.equal(checkRenderOutputHtml(html).checks[0].ok, true);
    }
    return performance.now() - start;
  };
  measureParagraphBarrier(500, 500);
  const pSmall = measureParagraphBarrier(1000, 1000);
  const pLarge = measureParagraphBarrier(4000, 4000);
  assert.ok(pLarge < pSmall * 8 + 125, `4× paragraph-barrier input took ${pLarge.toFixed(1)} ms vs ${pSmall.toFixed(1)} ms`);

  const measureSelectForeignInputs = (depth, inputs) => {
    const html = `<select>${'<span>'.repeat(depth)}<svg viewBox="0 0 240 154"><foreignObject>${'<input>'.repeat(inputs)}</foreignObject></svg>${'</span>'.repeat(depth)}</select>`;
    const start = performance.now();
    for (let trial = 0; trial < 3; trial += 1) {
      assert.equal(checkRenderOutputHtml(html).checks[0].ok, true);
    }
    return performance.now() - start;
  };
  measureSelectForeignInputs(500, 500);
  const sSmall = measureSelectForeignInputs(1000, 1000);
  const sLarge = measureSelectForeignInputs(4000, 4000);
  assert.ok(sLarge < sSmall * 8 + 125, `4× select-foreign input took ${sLarge.toFixed(1)} ms vs ${sSmall.toFixed(1)} ms`);
});

test('render output check: top-level SVGs match the HTML parser across foreign-content boundaries', () => {
  const svg = '<svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>';
  const cases = [
    ['<math><annotation-xml><title/></annotation-xml></math>' + svg, 1],
    ['<math><annotation-xml ENCODING="TeXt/HtMl"><textarea><svg></svg></textarea></annotation-xml></math>' + svg, 1],
    ['<math><annotation-xml encoding="application/xhtml+xml"><title><svg></svg></title></annotation-xml></math>', 0],
    ['<math><annotation-xml>' + svg + '</annotation-xml></math>', 1],
    ['<math><mrow>' + svg + '</mrow></math>', 0],
    ['<math><mtext><mglyph><title/></mglyph><textarea><svg></svg></textarea></mtext></math>' + svg, 1],
    ['<math><mrow><![CDATA[> <svg></svg>]]></mrow></math>' + svg, 1],
    ['<template><svg></template>' + svg, 1],
    ['<template><math><mrow></template>' + svg, 1],
    ['<svg><foreignObject><textarea><svg></svg></textarea></foreignObject><rect/></svg>', 1],
    ['<svg><title>Chart</title><rect/></svg>', 1],
    ['<svg><foreignObject><script><!-- <script><svg></svg></script> --></script></foreignObject></svg>' + svg, 2],
    ['<math><annotation-xml><font color=red><textarea><svg></svg></textarea></font>' + svg, 1],
    ['<svg><g><p>' + svg, 2],
    ['<div><svg viewBox="0 0 240 154"></div>' + svg, 2],
    ['<svg viewBox="0 0 240 154"><foreignObject><object></object></foreignObject></svg>', 1],
  ];
  const countSvgRoots = node => node.namespaceURI === 'http://www.w3.org/2000/svg' && node.tagName === 'svg'
    ? 1 : (node.childNodes ?? []).reduce((sum, child) => sum + countSvgRoots(child), 0);
  for (const [html, expected] of cases) {
    assert.equal(countSvgRoots(parseFragment(html)), expected, html);
    assert.deepEqual(checkRenderOutputHtml(html).checks[0], {
      name: 'single_svg', ok: expected === 1, details: ['found ' + expected + ' <svg> block(s)'],
    }, html);
  }
});

test('render output check: single_svg keeps a root with a quoted slash-gt inside an attribute', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154" data-note="a/>b"><rect x="NaN" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, false);
  assert.deepEqual(finite.details, ['rect x="NaN"']);
});

test('render output check: single_svg keeps a root when whitespace precedes an attribute equals', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154" data-quality-profile="standard" data-note = "a/>b"><rect x="NaN"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, false);
  assert.deepEqual(finite.details, ['rect x="NaN"']);
});

test('render output check: single_svg does not self-close a root on an unquoted trailing slash', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154" data-note=value/><rect x="NaN" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, false);
  assert.deepEqual(finite.details, ['rect x="NaN"']);
});

test('render output check: single_svg does not self-close a root on a spaced slash', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154" / ><rect x="NaN" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, false);
  assert.deepEqual(finite.details, ['rect x="NaN"']);
});

test('render output check: single_svg ignores svg-like text inside CDATA', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"><![CDATA[<svg>]]><rect x="0" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
});

test('render output check: single_svg stays fast on a truncated candidate of unterminated quoted tags', () => {
  // A truncated candidate can end inside thousands of unterminated quoted
  // tags (~360 KB here, no <svg> anywhere). A tokenizer that retries its tag
  // pattern at every '<' rescans the remaining suffix per candidate and
  // needs ~50s; a single-pass scan returns at once.
  const startedAt = Date.now();
  for (const truncated of [
    '<x a="'.repeat(60000),
    '<!-- data-archify-artifact -->' + '<script id="'.repeat(60000),
    '<!-- archify-explainer-prepared -->' + '<html a="'.repeat(60000),
  ]) {
    const { result } = checkRawHtml(truncated);
    const single = result.checks.find(item => item.name === 'single_svg');
    assert.equal(single.ok, false);
    assert.deepEqual(single.details, ['found 0 <svg> block(s)']);
  }
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 2000, `block scan took ${elapsedMs}ms`);
});

test('render output check: single_svg ignores svg-like text in a quoted child attribute', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"><text data-x="<svg>">hi</text></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
});

test('render output check: single_svg does not treat a non-breaking space as a tag delimiter', () => {
  // HTML tag names end only at ASCII whitespace, '/' or '>'. A U+00A0 after
  // the name joins the tag name, so the document holds no svg element even
  // though JavaScript \s accepts the character as whitespace.
  const { result } = checkRawHtml('<!doctype html><html><body>\n<svg\u00a0viewBox="0 0 240 154"><rect x="0" y="0" width="10" height="10"/></svg>\n</body></html>');
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 0 <svg> block(s)']);
});

test('render output check: single_svg ends a comment on the HTML bang close', () => {
  // A comment also ends at --!> per the HTML tokenizer, so the svg after it
  // is real markup and a second root must still be counted.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"></svg><!-- note --!><svg viewBox="0 0 240 154"></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: single_svg ends an abruptly closed empty comment', () => {
  // <!--> is a complete (empty) comment per the HTML tokenizer; the svg
  // after it is real markup, not comment text.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<!--><svg viewBox="0 0 240 154"><rect x="0" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
});

test('render output check: single_svg stays fast on many ordinary comments', () => {
  // Probing each comment for a --!> close must stay bounded by the comment
  // itself: with no --!> anywhere, an unbounded probe rescans the remaining
  // suffix per comment (~256 KB of comments took tens of seconds that way).
  const startedAt = Date.now();
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"></svg>${'<!--x-->'.repeat(32000)}
</body></html>`);
  const elapsedMs = Date.now() - startedAt;
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  assert.ok(elapsedMs < 10000, `block scan took ${elapsedMs}ms`);
});

test('render output check: single_svg counts an svg after top-level CDATA text', () => {
  // Outside foreign content, <![CDATA[ is a bogus comment that ends at the
  // first '>' per the HTML tokenizer; the svg after it is real markup, not
  // CDATA text, so a second root must still be counted.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"></svg><![CDATA[x><svg viewBox="0 0 240 154"><rect x="NaN"/></svg>]]>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: single_svg is not hidden by a quote in an unquoted attribute value', () => {
  // A quote inside an unquoted attribute value is literal text per the HTML
  // tokenizer and the tag still ends at its '>'; quote mode starts only on a
  // quote that opens a value after '='.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"></svg><div data=x"><svg viewBox="0 0 240 154"><rect x="NaN"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: single_svg does not self-close a root on a slash after an apostrophe in an unquoted value', () => {
  // The apostrophe in data-note=it's is literal text inside an unquoted
  // value, so the '/' after it is value text too, not the self-closing
  // flag; the root runs to its </svg> and the rect stays in scope.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154" data-note=it's/><rect x="NaN" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, false);
  assert.deepEqual(finite.details, ['rect x="NaN"']);
});

test('render output check: single_svg counts an svg after a bogus declaration holding a comment opener', () => {
  // A <! that opens neither a comment nor a CDATA section is a bogus
  // comment per the HTML tokenizer and ends at the first '>'; the <!--
  // inside it opens nothing, so the svg after that '>' is real markup.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"></svg><!x<!--y><svg viewBox="0 0 240 154"><rect x="NaN"/></svg>-->
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: root attributes survive a lone quote in an unquoted value', () => {
  // A quote inside an unquoted attribute value is literal text per the HTML
  // tokenizer; only a quote right after '=' opens a quoted value. Reading
  // the root opener with a quoted-spans pattern loses everything past the
  // lone quote, so data-quality-profile never reaches the composition
  // profile and a showcase artifact silently degrades to standard.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154" data-note=x" data-quality-profile="showcase"><rect x="10" y="10" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.equal(result.composition.profile, 'showcase');
});

test('render output check: single_svg treats a processing instruction as a bogus comment', () => {
  // <?...> is a bogus comment in HTML and ends at the first '>', so the
  // <svg> inside it opens no element; parse5 reads the input below as two
  // sibling svg elements, and the block scan must agree.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg><?x <svg>></svg><svg></svg></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: single_svg counts an svg after a top-level processing instruction', () => {
  // The bogus comment ends at the first '>' (the one closing the <svg text
  // inside it), so the real root after it stays in scope for every check.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<?x <svg>><svg viewBox="0 0 240 154"><rect x="NaN" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, false);
  assert.deepEqual(finite.details, ['rect x="NaN"']);
});

test('render output check: finite_svg ignores prose that mentions NaN or Infinity', () => {
  const { result } = checkHtml(`
    <g data-node-id="solver" data-node-tag="returns a NaN leaf" aria-label="Focus Solver">
      <title>Solver · returns a NaN leaf · Infinity guard</title>
      <rect x="40" y="40" width="200" height="74" rx="6" class="c-mask"/>
      <text x="140" y="70" class="t-primary" font-size="11" text-anchor="middle">Solver</text>
      <text data-detail="fine" x="140" y="106" class="t-backend" font-size="7">returns a NaN leaf</text>
    </g>
    <!-- Legend -->
    <text x="40" y="140" class="t-primary" font-size="10">Legend</text>
  `);
  const check = result.checks.find((item) => item.name === 'finite_svg');
  assert.equal(check.ok, true);
  assert.deepEqual(check.details, []);
});

test('render output check: finite_svg reports the attribute carrying a non-finite value', () => {
  const { code, result } = checkHtml(`
    <rect x="NaN" y="40" width="200" height="74" rx="6" class="c-mask"/>
    <path d="M 20 20 L undefined 20" class="a-default" stroke-width="1.4"/>
    <text x="140" y="Infinity" class="t-primary" font-size="11">Solver</text>
    <!-- Legend -->
    <text x="40" y="140" class="t-primary" font-size="10">Legend</text>
  `);
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, [
    'rect x="NaN"',
    'path d="M 20 20 L undefined 20"',
    'text y="Infinity"',
  ]);
});

test('render output check: finite_svg parses quoted angle brackets and HTML attribute quoting', () => {
  const { code, result } = checkHtml(`
    <rect aria-label="greater > lesser" x="NaN" y="40" width="200" height="74"/>
    <circle cx='Infinity' cy='40' r='6'/>
    <line x1=undefined y1=10 x2=20 y2=10/>
  `);
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, [
    'rect x="NaN"',
    'circle cx="Infinity"',
    'line x1="undefined"',
  ]);
});

test('render output check: finite_svg covers extended SVG numeric attributes', () => {
  const { code, result } = checkHtml(`
    <path d="M 0 0 L 10 0" pathLength="NaN"/>
    <radialGradient fr="-Infinity"/>
    <feGaussianBlur stdDeviation="undefined"/>
  `);
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, [
    'path pathLength="NaN"',
    'radialGradient fr="-Infinity"',
    'feGaussianBlur stdDeviation="undefined"',
  ]);
});

test('render output check: finite_svg covers element-specific filter numeric attributes', () => {
  const { code, result } = checkHtml(`
    <filter id="lighting">
      <feDiffuseLighting><fePointLight x="10" y="10" z="NaN"/></feDiffuseLighting>
      <feSpecularLighting><feSpotLight x="10" y="10" z="-Infinity"/></feSpecularLighting>
      <feColorMatrix type="saturate" values="undefined"/>
    </filter>
  `);
  assert.notEqual(code, 0);
  const check = result.checks.find((item) => item.name === 'finite_svg');
  assert.equal(check.ok, false);
  assert.deepEqual(check.details, [
    'fePointLight z="NaN"',
    'feSpotLight z="-Infinity"',
    'feColorMatrix values="undefined"',
  ]);
});

test('render output check: finite_svg keeps context-sensitive values attributes scoped', () => {
  const { code, result } = checkHtml(`
    <animate attributeName="data-node-tag" values="NaN;Infinity" dur="1s"/>
  `);
  assert.equal(code, 0);
  const check = result.checks.find((item) => item.name === 'finite_svg');
  assert.equal(check.ok, true);
  assert.deepEqual(check.details, []);
});

for (const [name, markup] of [
  ['comment-open', '<!-- <g data-node-id="other"> -->'],
  ['comment-close', '<!-- </g> -->'],
  ['cdata', '<![CDATA[<g data-node-id="other"></g></g>]]>'],
]) {
  test(`readability node ownership ignores ${name}`, () => {
    const { result } = checkHtml(`
      <g data-node-id="actual">${markup}<text data-detail="context" font-size="7">Repeated</text></g>
    `, 'showcase', '0 0 1200 400');
    const issue = result.composition.issues.find(item => item.code === 'composition/desktop-readability');
    assert.equal(issue.nodeId, 'actual');
    assert.equal(issue.text, 'Repeated');
    assert.equal(issue.projectedFontPx, 5.425);
  });
}

test('render output check: single_svg ends a doctype at a quoted greater-than', () => {
  // Per the HTML tokenizer (13.2.5.59), a '>' inside a quoted DOCTYPE public
  // identifier is an abrupt-doctype-public-identifier parse error: the
  // doctype ends there instead of continuing to the closing quote. parse5
  // reads the input below as one svg root (the <svg> exposed by the abrupt
  // end) with two nested svgs, and the block scan must agree instead of
  // treating the quoted '>' as ending the declaration early in a different
  // way. The scanner already ends the declaration at the first '>', which
  // matches the spec; this test locks that behavior in.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<!doctype html PUBLIC "x><svg>"><svg></svg><svg></svg></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
});

test('render output check: single_svg treats a leading equals sign as an attribute name', () => {
  // Per the HTML tokenizer (13.2.5.32), '=' while waiting for an attribute
  // name starts an attribute whose name is '=' rather than opening a value.
  // The quote after it is literal text inside the name (13.2.5.33), so the
  // tag ends at the '>' and the first tag is <svg =">. The </svg> after it
  // closes that root, and the <svg></svg> following is a second sibling
  // root. parse5 reads two svg elements here, and the block scan must not
  // treat the '=' as opening a quoted value that would swallow the </svg>
  // into the opener and merge both roots into one block.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg ="></svg>"><svg></svg></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: single_svg treats a slash-terminated tag name as self-closing', () => {
  // Per the HTML tokenizer, '/' in tag-name state moves to the self-closing
  // start tag state, so <svg/> is a self-closed root. The attribute-value
  // tracker used to clear the slash flag while still in the tag name, which
  // made a nested <svg/> open a depth level that never closed and the whole
  // document reported zero blocks.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg/>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
});

test('render output check: single_svg keeps a nested self-closing svg inside its root', () => {
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"><svg/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
});

test('render output check: finite_svg still sees through a self-closing foreignObject', () => {
  // <foreignObject/> is self-closing, so it must not stay on the element
  // stack: it is an HTML integration point, and leaving it open hid the
  // following rect from the SVG context, letting a NaN coordinate pass.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"><foreignObject/><rect x="NaN" y="0" width="10" height="10"/></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, true);
  assert.deepEqual(single.details, ['found 1 <svg> block(s)']);
  const finite = result.checks.find(item => item.name === 'finite_svg');
  assert.equal(finite.ok, false);
  assert.deepEqual(finite.details, ['rect x="NaN"']);
});

test('render output check: single_svg consumes a closing bogus declaration through its >', () => {
  // Per the HTML tokenizer, '</!' is not a tag at all: the '/' puts the
  // tokenizer in end-tag-open state and '!' is an invalid first character,
  // so it becomes a bogus comment that runs to its first '>'. The <svg>
  // inside it is comment text, not an element; the scanner used to resume
  // one byte past the '<' and count that inner svg as a real root, merging
  // what HTML parses as two sibling roots into one block.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"></! <svg>></svg><svg viewBox="0 0 240 154"></svg></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: single_svg swallows an inner svg inside a malformed tag name', () => {
  // In tag-name state a quote is literal text, so <x"<svg>> is a single
  // malformed start tag whose name swallows the inner <svg>; HTML never sees
  // that inner svg as an element. The scanner used to reject the '<' and
  // resume one byte later, exposing the swallowed svg as a real root.
  const { result } = checkRawHtml(`<!doctype html><html><body>
<svg viewBox="0 0 240 154"><x"<svg>></svg><svg viewBox="0 0 240 154"></svg></svg>
</body></html>`);
  const single = result.checks.find(item => item.name === 'single_svg');
  assert.equal(single.ok, false);
  assert.deepEqual(single.details, ['found 2 <svg> block(s)']);
});

test('render output check: single_svg drops body SVGs detached or ignored by frameset mode', () => {
  for (const raw of [
    '<!doctype html><frameset></frameset><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>',
    '<!doctype html><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><frameset></frameset>',
    '<!doctype html><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>&NewLine;<frameset></frameset>',
    '<!doctype html><head><template></template></head><frameset></frameset><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>',
    '<!doctype html><head><template></template></head><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><frameset></frameset>',
    '<!doctype html><basefont><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><frameset></frameset>',
  ]) {
    const { result } = checkRawHtml(raw);
    const single = result.checks.find(item => item.name === 'single_svg');
    assert.equal(single.ok, false);
    assert.deepEqual(single.details, ['found 0 <svg> block(s)']);
  }
  for (const raw of [
    '<!doctype html><div><template></template></div><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><frameset></frameset>',
    '<!doctype html><head><template></template></head><body><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><frameset></frameset>',
    '<!doctype html><svg viewBox="0 0 240 154"><text><![CDATA[Label]]></text></svg><frameset></frameset>',
    '<!doctype html><basefont><body><frameset><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>',
    '<!doctype html><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>&#38;Tab;<frameset></frameset>',
    '<!doctype html><math><annotation-xml encoding="text&#38;sol;html"><style></annotation-xml></math><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>',
  ]) {
    const { result: kept } = checkRawHtml(raw);
    const keptSingle = kept.checks.find(item => item.name === 'single_svg');
    assert.equal(keptSingle.ok, true);
    assert.deepEqual(keptSingle.details, ['found 1 <svg> block(s)']);
  }
  const { result: unclosedSingle } = checkRawHtml('<svg viewBox="0 0 240 154"><rect width="10" height="10"/>');
  assert.equal(unclosedSingle.ok, false);
  assert.equal(unclosedSingle.checks.find(item => item.name === 'single_svg').ok, false);
  assert.match(unclosedSingle.checks.find(item => item.name === 'single_svg').details[0], /not closed/);
  for (const implicitlyPopped of [
    '<svg viewBox="0 0 240 154"><rect width="10" height="10"/></br>',
    '<svg viewBox="0 0 240 154"><rect width="10" height="10"/></p>',
    '<!doctype html><div><svg viewBox="0 0 240 154"><rect width="10" height="10"/></div>',
    '<!doctype html><svg viewBox="0 0 240 154"><rect width="10" height="10"/><div></div>',
    '<!doctype html><svg viewBox="0 0 240 154"><rect width="10" height="10"/></br><circle cx="10" cy="10" r="5"/></svg>',
  ]) {
    for (const suffix of ['', '<select><selectedcontent></selectedcontent><option>Pick</option></select>']) {
      const { result: poppedRes } = checkRawHtml(`${implicitlyPopped}${suffix}`);
      assert.equal(poppedRes.ok, false, `${implicitlyPopped}${suffix}`);
      const singleCheck = poppedRes.checks.find(item => item.name === 'single_svg');
      assert.equal(singleCheck.ok, false, `${implicitlyPopped}${suffix}`);
      assert.match(singleCheck.details[0], /not closed/, `${implicitlyPopped}${suffix}`);
    }
  }

  const encodedContractBase = '<!doctype html><html><head><meta name="archify-reader-contract" content="declared-wide-v&#49;"></head><body><svg viewBox="0 0 1500 400" data-quality-profile="showcase"><g data-node-id="n1"><text data-detail="context" font-size="11">Wide</text></g></svg></body></html>';
  assert.equal(checkRawHtml(encodedContractBase).result.ok, true);
  assert.equal(checkRawHtml(`${encodedContractBase}<!-- <select> <selectedcontent> -->`).result.ok, true);

  const { result: budgetExceeded } = checkRawHtml(
    `<svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><select>${'<selectedcontent></selectedcontent>'.repeat(101)}<option>${'<span>x</span>'.repeat(1000)}</option></select>`,
  );
  assert.equal(budgetExceeded.ok, false);
  assert.equal(budgetExceeded.checks.find(item => item.name === 'single_svg').ok, true);
  assert.equal(budgetExceeded.checks.find(item => item.name === 'dom_inspection_budget').ok, false);
  assert.equal(budgetExceeded.diagnostics?.[0]?.code, 'artifact/dom-budget');

  const { result: commentBudgetExceeded } = checkRawHtml(
    `<svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><select>${'<selectedcontent></selectedcontent>'.repeat(101)}<option>${'<!--c-->'.repeat(1000)}</option></select>`,
  );
  assert.equal(commentBudgetExceeded.ok, false);
  assert.equal(commentBudgetExceeded.diagnostics?.[0]?.code, 'artifact/dom-budget');

  const { result: expandedBytesBudgetExceeded } = checkRawHtml(
    `<svg viewBox="0 0 240 154"><foreignObject width="100" height="40"><select>${'<selectedcontent></selectedcontent>'.repeat(40)}<option>${'A'.repeat(512 * 1024)}</option></select></foreignObject></svg>`,
  );
  assert.equal(expandedBytesBudgetExceeded.ok, false);
  assert.equal(expandedBytesBudgetExceeded.diagnostics?.[0]?.code, 'artifact/dom-budget');

  const { result: replacedForeignSvgNaN } = checkRawHtml(
    '<!doctype html><html><body><svg viewBox="0 0 240 154"><foreignObject width="100" height="40"><select><selectedcontent><svg viewBox="0 0 10 10"><rect width="NaN" height="10"/></svg></selectedcontent><option>Text</option></select></foreignObject><rect width="10" height="10"/></svg></body></html>',
  );
  assert.equal(replacedForeignSvgNaN.ok, true);
  assert.equal(replacedForeignSvgNaN.checks.find(item => item.name === 'finite_svg').ok, true);

  const { result: fosteredTableMergedTextSvg } = checkRawHtml(
    '<!doctype html><html><body><svg viewBox="0 0 240 154"><foreignObject width="100" height="40"><table>A<tr><td><select><selectedcontent><svg viewBox="0 0 10 10"><rect width="NaN" height="10"/></svg></selectedcontent><option>Text</option></select></td></tr>B</table></foreignObject><rect width="10" height="10"/></svg></body></html>',
  );
  assert.equal(fosteredTableMergedTextSvg.ok, true);
  assert.equal(fosteredTableMergedTextSvg.checks.find(item => item.name === 'finite_svg').ok, true);

  for (const integrationSvg of [
    '<!doctype html><svg viewBox="0 0 240 154"><title><span>Label</title><rect width="10" height="10"/></svg>',
    '<!doctype html><svg viewBox="0 0 240 154"><desc><span>Label</desc><rect width="10" height="10"/></svg>',
    '<!doctype html><math><mi><span>x</mi></math><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>',
  ]) {
    assert.equal(checkRawHtml(integrationSvg).result.ok, true);
    assert.equal(checkRawHtml(`${integrationSvg}<select><selectedcontent></selectedcontent></select>`).result.ok, true);
  }

  const { result: multibyteCloneBudgetExceeded } = checkRawHtml(
    `<svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><select>${'<selectedcontent></selectedcontent>'.repeat(90)}<option>${'中'.repeat(131072)}</option></select>`,
  );
  assert.equal(multibyteCloneBudgetExceeded.ok, false);
  assert.equal(multibyteCloneBudgetExceeded.diagnostics?.[0]?.code, 'artifact/dom-budget');

  const svgSerializationExceeded = checkRenderOutputHtml(
    '<!doctype html><html><body><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><select><selectedcontent></selectedcontent><option>Pick</option></select></body></html>',
    { maxSvgBytes: 32 },
  );
  assert.equal(svgSerializationExceeded.ok, false);
  assert.equal(svgSerializationExceeded.checks.find(item => item.name === 'dom_inspection_budget'), undefined);
  assert.equal(svgSerializationExceeded.checks.find(item => item.name === 'svg_path_data'), undefined);
  assert.equal(svgSerializationExceeded.checks.find(item => item.name === 'svg_serialization_budget').ok, false);
  assert.equal(svgSerializationExceeded.diagnostics?.[0]?.code, 'artifact/svg-serialization-budget');
  assert.match(svgSerializationExceeded.diagnostics?.[0]?.message ?? '', /32 bytes/);

  const rawTextSvg = '<svg viewBox="0 0 240 154"><foreignObject width="20" height="10"><style>/* 中<a<b */</style></foreignObject><rect width="10" height="10"/></svg>';
  const rawTextPage = rawTextSvg + '<select><selectedcontent></selectedcontent><option>Pick</option></select>';
  const escapedBytes = Buffer.byteLength(rawTextSvg.replace('中<a<b', '中&lt;a&lt;b'), 'utf8');
  assert.equal(checkRenderOutputHtml(rawTextPage, { maxSvgBytes: escapedBytes }).ok, true);
  assert.equal(checkRenderOutputHtml(rawTextPage, { maxSvgBytes: escapedBytes - 1 }).diagnostics?.[0]?.code, 'artifact/svg-serialization-budget');

  const compactedImgSvgExceeded = checkRenderOutputHtml(
    `<!doctype html><html><body><svg viewBox="0 0 240 154"><foreignObject width="100" height="40"><img src="data:image/png;base64,${'A'.repeat(33000)}"></foreignObject><rect width="10" height="10"/></svg><select><selectedcontent></selectedcontent><option>Pick</option></select></body></html>`,
    { maxSvgBytes: 500 },
  );
  assert.equal(compactedImgSvgExceeded.ok, false);
  assert.equal(compactedImgSvgExceeded.checks.find(item => item.name === 'svg_path_data'), undefined);
  assert.equal(compactedImgSvgExceeded.diagnostics?.[0]?.code, 'artifact/svg-serialization-budget');

  for (const label of ['A > B', 'A &gt; B', 'A &amp; B', 'A&ampB', 'A</123>B', '<!-- documentation for <![CDATA[ sections -->X']) {
    const legendSvg = `<!doctype html><html><body><svg viewBox="0 0 240 154"><defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs><path d="M 110 20 L 110 130" class="a-default" marker-end="url(#arrow)"/><!-- Legend --><text x="60" y="120" font-size="10">${label}</text></svg>`;
    assert.equal(checkRawHtml(`${legendSvg}</body></html>`).result.checks.find(c => c.name === 'legend_clearance').ok, true);
    assert.equal(
      checkRawHtml(`${legendSvg}<select><selectedcontent></selectedcontent><option>Pick</option></select></body></html>`).result.checks.find(c => c.name === 'legend_clearance').ok,
      true,
    );
  }
  const splitEntityLegend = '<!doctype html><html><body><svg viewBox="0 0 240 154"><defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs><path d="M 110 20 L 110 130" class="a-default" marker-end="url(#arrow)"/><!-- Legend --><text x="60" y="120" font-size="10">R&<tspan>delta;</tspan></text></svg></body></html>';
  assert.equal(checkRawHtml(splitEntityLegend).result.checks.find(c => c.name === 'legend_clearance').ok, false);
  const strayTrTemplateBeforeFrameset = '<!doctype html><tr><template></template></tr><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><frameset></frameset>';
  assert.equal(checkRawHtml(strayTrTemplateBeforeFrameset).result.checks.find(c => c.name === 'single_svg').ok, true);
  const foreignShadowNanSvg = '<!doctype html><html><body><svg viewBox="0 0 240 154"><foreignObject width="40" height="40"><div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><rect width="NaN" height="10"/></svg></template></div></foreignObject></svg>';
  assert.equal(checkRawHtml(`${foreignShadowNanSvg}</body></html>`).result.checks.find(c => c.name === 'finite_svg').ok, false);
  assert.equal(
    checkRawHtml(`${foreignShadowNanSvg}<select><selectedcontent></selectedcontent></select></body></html>`).result.checks.find(c => c.name === 'finite_svg').ok,
    false,
  );
  const foreignShadowReplacedSelectFallback = '<!doctype html><html><body><svg viewBox="0 0 240 154"><foreignObject width="40" height="40"><div><template shadowrootmode="open"><select><selectedcontent><svg viewBox="0 0 10 10"><rect width="NaN" height="10"/></svg></selectedcontent><option>Safe</option></select></template></div></foreignObject></svg></body></html>';
  assert.equal(checkRawHtml(foreignShadowReplacedSelectFallback).result.checks.find(c => c.name === 'finite_svg').ok, true);
  const foreignInertTemplateNanSvg = '<!doctype html><html><body><svg viewBox="0 0 240 154"><foreignObject width="40" height="40"><template><svg viewBox="0 0 10 10"><rect width="NaN" height="10"/></svg></template></foreignObject><rect width="10" height="10"/></svg>';
  assert.equal(checkRawHtml(`${foreignInertTemplateNanSvg}</body></html>`).result.checks.find(c => c.name === 'finite_svg').ok, true);
  assert.equal(
    checkRawHtml(`${foreignInertTemplateNanSvg}<select><selectedcontent></selectedcontent><option>Pick</option></select></body></html>`).result.checks.find(c => c.name === 'finite_svg').ok,
    true,
  );
  const foreignTextareaCodeSampleSvg = '<!doctype html><html><body><svg viewBox="0 0 240 154"><foreignObject width="120" height="40"><textarea><svg viewBox="0 0 10 10"><rect width="NaN" height="10"/></svg></textarea><xmp><svg viewBox="0 0 10 10"><rect x="Infinity"/></svg></xmp></foreignObject><rect width="10" height="10"/></svg>';
  assert.equal(checkRawHtml(`${foreignTextareaCodeSampleSvg}</body></html>`).result.checks.find(c => c.name === 'finite_svg').ok, true);
  assert.equal(
    checkRawHtml(`${foreignTextareaCodeSampleSvg}<select><selectedcontent></selectedcontent><option>Pick</option></select></body></html>`).result.checks.find(c => c.name === 'finite_svg').ok,
    true,
  );

  const measureCommentedSelect = bytes => {
    const html = `<!doctype html><html><body><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><script type="application/json">{"pad":"${'x'.repeat(bytes)}"}</script><!-- <select> <selectedcontent> --></body></html>`;
    const start = performance.now();
    for (let trial = 0; trial < 3; trial += 1) {
      assert.equal(checkRawHtml(html).result.ok, true);
    }
    return performance.now() - start;
  };
  measureCommentedSelect(64 * 1024);
  const smallCommented = measureCommentedSelect(256 * 1024);
  const largeCommented = measureCommentedSelect(1024 * 1024);
  assert.ok(
    largeCommented < smallCommented * 8 + 125,
    `4× commented-select input took ${largeCommented.toFixed(1)} ms vs ${smallCommented.toFixed(1)} ms`,
  );
});
