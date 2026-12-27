import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inspectCompiledCanvasSvg,
  sanitizeCanvasSvg,
  validateCanvasPathData,
} from '../archify/renderers/canvas/sanitize.mjs';
import { checkCanvasOutputHtml } from '../archify/renderers/canvas/check-canvas.mjs';
import { assertCamoSafeSvg } from '../archify/renderers/shared/svg-bake.mjs';
import { CANVAS_BUDGETS, extractCssUrls } from '../archify/renderers/shared/svg-policy.mjs';

const BASE_META = {
  title: 'Canvas Test',
  subtitle: 'Unit test canvas',
  locale: 'en',
  output: 'canvas.html',
  visual_preset: 'classic',
  quality_profile: 'showcase',
};

function expectReject(svg, expectedCode, label) {
  assert.throws(
    () => sanitizeCanvasSvg(svg, { meta: BASE_META }),
    (error) => {
      const codes = (error.archifyDiagnostics || []).map((d) => d.code);
      assert.ok(
        codes.includes(expectedCode),
        `${label}: expected code ${expectedCode}, got ${JSON.stringify(codes)} (${error.message})`,
      );
      return true;
    },
    `${label}: expected rejection`,
  );
}

test('sanitizer rejects active content, CSS injection, foreign namespaces, external URLs, DTD, comments, and broken tags', () => {
  const cases = [
    ['<svg viewBox="0 0 400 300"><script>alert(1)</script></svg>', 'canvas/disallowed-element', 'script element'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="50" height="50" onclick="alert(1)"/></svg>', 'canvas/disallowed-attribute', 'on* event handler'],
    ['<svg viewBox="0 0 400 300"><foreignObject width="100" height="100"><div>hi</div></foreignObject></svg>', 'canvas/disallowed-element', 'foreignObject'],
    ['<svg viewBox="0 0 400 300"><style>rect{fill:red}</style></svg>', 'canvas/disallowed-element', 'style element'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="50" height="50" style="fill:red"/></svg>', 'canvas/disallowed-attribute', 'inline style attr'],
    ['<svg viewBox="0 0 400 300"><a href="https://example.com"><rect x="0" y="0" width="10" height="10"/></a></svg>', 'canvas/disallowed-element', 'anchor element'],
    ['<svg viewBox="0 0 400 300"><image href="https://example.com/a.png" width="10" height="10"/></svg>', 'canvas/disallowed-element', 'image element'],
    ['<svg viewBox="0 0 400 300"><use xlink:href="#foo"/></svg>', 'canvas/disallowed-element', 'use element'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" href="javascript:alert(1)"/></svg>', 'canvas/disallowed-attribute', 'href attr'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" xlink:href="data:image/svg+xml,x"/></svg>', 'canvas/disallowed-attribute', 'xlink:href attr'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" fill="url(https://evil.example/x)"/></svg>', 'canvas/disallowed-url', 'external url()'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" fill="url(data:image/png;base64,AAAA)"/></svg>', 'canvas/disallowed-url', 'data: url()'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" fill="javascript:alert(1)"/></svg>', 'canvas/disallowed-url', 'javascript: paint'],
    ['<svg viewBox="0 0 400 300"><filter id="f1"></filter></svg>', 'canvas/disallowed-element', 'filter element'],
    ['<svg viewBox="0 0 400 300"><mask id="m1"></mask></svg>', 'canvas/disallowed-element', 'mask element'],
    ['<svg viewBox="0 0 400 300"><animate attributeName="x" from="0" to="10" dur="1s"/></svg>', 'canvas/disallowed-element', 'SMIL animate'],
    ['<svg viewBox="0 0 400 300"><svg viewBox="0 0 50 50"></svg></svg>', 'canvas/disallowed-element', 'nested svg'],
    ['<svg viewBox="0 0 400 300"><math><mi>x</mi></math></svg>', 'canvas/disallowed-element', 'MathML inside SVG'],
    ['<!DOCTYPE svg><svg viewBox="0 0 400 300"></svg>', 'canvas/disallowed-dtd', 'DOCTYPE'],
    ['<!ENTITY x "y"><svg viewBox="0 0 400 300"></svg>', 'canvas/disallowed-dtd', 'ENTITY'],
    ['<?xml version="1.0"?><svg viewBox="0 0 400 300"></svg>', 'canvas/disallowed-pi', 'processing instruction'],
    ['<svg viewBox="0 0 400 300"><text><![CDATA[hi]]></text></svg>', 'canvas/disallowed-cdata', 'CDATA'],
    ['<svg viewBox="0 0 400 300"><!-- author comment --><rect x="0" y="0" width="10" height="10"/></svg>', 'canvas/disallowed-comment', 'author comment'],
    ['<svg viewBox="0 0 400 300"><g><circle cx="50" cy="50" r="10"/></svg>', 'canvas/unclosed-tag', 'missing </g>'],
    ['<svg viewBox="0 0 400 300"><g><rect x="0" y="0" width="10" height="10"></g></svg>', 'canvas/unclosed-tag', 'mismatched close tag'],
    ['<svg viewBox="0 0 400 300"><g></g></g></svg>', 'canvas/malformed-structure', 'stray closing </g>'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" class="custom-injected"/></svg>', 'canvas/disallowed-class', 'custom CSS class'],
    ['<svg viewBox="0 0 400 300" data-diagram-type="architecture"></svg>', 'canvas/disallowed-attribute', 'spoofed data-diagram-type'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" fill="var(--not-a-real-token)"/></svg>', 'canvas/invalid-paint', 'unknown CSS var token'],
    ['<svg viewBox="0 0 400 300"><rect x="0" y="0" width="10" height="10" fill="var(--text, red)"/></svg>', 'canvas/invalid-paint', 'CSS var with fallback'],
  ];

  for (const [svg, code, label] of cases) {
    expectReject(svg, code, label);
  }
});

test('sanitizer validates semantic node/edge contracts and prototype-pollution IDs', () => {
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="__proto__"><text x="10" y="20">Bad</text></g></svg>',
    'canvas/invalid-node-id',
    'prototype pollution node id',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="constructor"><text x="10" y="20">Bad</text></g></svg>',
    'canvas/invalid-node-id',
    'constructor node id',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g><g data-node-id="nested"><text x="10" y="20">Nested</text></g></g></svg>',
    'canvas/nested-semantic-node',
    'nested semantic node',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="a"><text x="10" y="20">A</text></g><g data-node-id="b"><text x="90" y="20">B</text></g><g><path data-edge-from="a" data-edge-to="b" d="M 10 20 L 90 20"/></g></svg>',
    'canvas/nested-semantic-edge',
    'nested semantic edge',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="a"><text x="10" y="20">A</text></g><path data-edge-from="a" data-edge-to="missing" d="M 10 20 L 90 20"/></svg>',
    'canvas/dangling-edge-endpoint',
    'dangling edge endpoint',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="a"><text x="10" y="20">A</text></g><g data-node-id="b"><text x="90" y="20">B</text></g><path data-edge-from="a" data-edge-to="b" data-edge-id="0" d="M 10 20 L 90 20"/></svg>',
    'canvas/invalid-edge-id',
    'purely numeric data-edge-id',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="a" data-decoration="true"><text x="10" y="20">A</text></g></svg>',
    'canvas/invalid-decoration',
    'data-decoration on semantic node',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="a"><text x="10" y="20">Line 1</text><text x="10" y="40">Line 2</text></g></svg>',
    'canvas/missing-node-label',
    'multi-text node without data-node-label',
  );
});

test('sanitizer rewrites colliding author IDs to cv-* deterministically and compiles Host semantics cleanly', () => {
  const input = `<svg viewBox="0 0 640 400">
    <defs>
      <linearGradient id="archify-diagram-title" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="var(--frontend-stroke)"/>
        <stop offset="100%" stop-color="var(--backend-stroke)"/>
      </linearGradient>
      <marker id="node-core" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--arrow)"/>
      </marker>
      <clipPath id="clip-box" clipPathUnits="userSpaceOnUse">
        <rect x="20" y="20" width="120" height="80"/>
      </clipPath>
    </defs>
    <path data-edge-from="api" data-edge-to="db" data-edge-id="api-db" d="M 150 60 C 220 20, 320 100, 420 60" fill="none" stroke="url(#archify-diagram-title)" stroke-width="2" marker-end="url(#node-core)"/>
    <g data-node-id="api" data-node-context="边缘层 › 网关">
      <rect x="20" y="20" width="130" height="80" rx="12" fill="url(#archify-diagram-title)" clip-path="url(#clip-box)" data-label-boundary=""/>
      <text x="85" y="65" text-anchor="middle" font-size="14" class="t-primary">API 网关</text>
    </g>
    <g data-node-id="db" data-node-label="主数据库">
      <circle cx="480" cy="60" r="48" class="c-database" data-label-boundary=""/>
      <text x="480" y="56" text-anchor="middle" font-size="14" class="t-primary"><tspan x="480" dy="0">主数据</tspan><tspan x="480" dy="16">PostgreSQL</tspan></text>
    </g>
  </svg>`;

  const first = sanitizeCanvasSvg(input, { meta: BASE_META });
  const second = sanitizeCanvasSvg(input, { meta: BASE_META });
  assert.equal(first.svg, second.svg, 'reserialization must be deterministic');
  assert.match(first.svg, /data-diagram-type="canvas"/);
  assert.match(first.svg, /<title id="archify-diagram-title">Canvas Test<\/title>/);
  assert.match(first.svg, /<desc id="archify-diagram-description">Unit test canvas<\/desc>/);
  assert.match(first.svg, /id="cv-0"/);
  assert.match(first.svg, /id="cv-1"/);
  assert.match(first.svg, /id="cv-2"/);
  assert.match(first.svg, /fill="url\(#cv-0\)"/);
  assert.match(first.svg, /marker-end="url\(#cv-1\)"/);
  assert.match(first.svg, /clip-path="url\(#cv-2\)"/);
  assert.match(first.svg, /id="node-api"/);
  assert.match(first.svg, /data-node-id="api"/);
  assert.match(first.svg, /data-node-label="API 网关"/);
  assert.match(first.svg, /data-edge-key="0"/);
  // Simple direct single-line text gets data-node-label="" for Direct Edit; complex tspan text does not.
  assert.match(first.svg, /<text[^>]*data-node-label=""[^>]*>API 网关<\/text>/);
  assert.doesNotMatch(first.svg, /<text[^>]*data-node-label=""[^>]*><tspan/);
  assert.equal(first.sourceMap.texts.length, 2);
  assert.equal(first.stats.semanticNodes, 2);
  assert.equal(first.stats.semanticEdges, 1);

  // Compiled output passes compiled-mode inspection cleanly.
  const inspected = inspectCompiledCanvasSvg(first.svg);
  assert.equal(inspected.stats.semanticNodes, 2);
  assert.equal(inspected.stats.semanticEdges, 1);
  assert.equal(inspected.qualityProfile, 'showcase');
});

test('sanitizer enforces resource budgets and validates cubic/arc SVG paths', () => {
  // Valid compact arc flag syntax (a10,10 0 0110,10) and cubic/smooth Bezier
  assert.equal(validateCanvasPathData('M 0 0 C 10 20 30 40 50 60 S 70 80 90 100 Q 110 120 130 140 T 150 160 a10,10 0 0110,10 Z').ok, true);
  assert.equal(validateCanvasPathData('M 0 0 A 10 10 0 2 1 20 20').ok, false);
  assert.equal(validateCanvasPathData('L 10 10').ok, false);

  // Oversized > 1 MiB SVG rejected
  const huge = `<svg viewBox="0 0 100 100"><text x="10" y="10">${'a'.repeat(CANVAS_BUDGETS.maxSvgBytes + 100)}</text></svg>`;
  expectReject(huge, 'canvas/budget-svg-bytes', 'oversized SVG > 1 MiB');

  // Extreme aspect ratio rejected
  expectReject('<svg viewBox="0 0 4000 50"></svg>', 'canvas/budget-viewbox', 'extreme aspect ratio');

  // Deep nesting > 32 rejected
  const deep = `<svg viewBox="0 0 200 200">${'<g>'.repeat(35)}<rect x="0" y="0" width="10" height="10"/>${'</g>'.repeat(35)}</svg>`;
  expectReject(deep, 'canvas/budget-depth', 'nesting depth > 32');

  // Custom low budget check
  assert.throws(
    () => sanitizeCanvasSvg(
      '<svg viewBox="0 0 200 200"><rect x="1" y="1" width="10" height="10"/><rect x="2" y="2" width="10" height="10"/></svg>',
      { meta: BASE_META, budgets: { ...CANVAS_BUDGETS, maxElements: 2 } },
    ),
    (error) => error.archifyDiagnostics?.some((d) => d.code === 'canvas/budget-elements'),
  );
});

test('audit regressions: quoted url() with paren, decoded XML 1.0 control chars, parentHref escaping, decoration wrapping text, and trimmed edge endpoints', () => {
  // P1 #1: extractCssUrls & assertCamoSafeSvg must not be bypassed by ) inside quotes
  assert.deepEqual(extractCssUrls('fill: url("https://evil.com/a)b")'), ['https://evil.com/a)b']);
  assert.deepEqual(extractCssUrls("background: url('https://evil.com/x)y')"), ['https://evil.com/x)y']);
  const camo = assertCamoSafeSvg(
    '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:url("https://evil.com/a)b")}</style></svg>',
    { assert: false },
  );
  assert.equal(camo.ok, false);
  assert.ok(camo.problems.some((p) => p.code === 'svg/external-css-url'));

  // P1 #2: Decoded XML 1.0 illegal control chars rejected in text and attributes
  expectReject(
    '<svg viewBox="0 0 400 300"><text x="10" y="20">a&#x1;b</text></svg>',
    'canvas/malformed-text',
    'decoded XML 1.0 control char in text',
  );
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-node-id="n1" data-node-label="x&#x08;y"><text x="10" y="20">OK</text></g></svg>',
    'canvas/malformed-text',
    'decoded XML 1.0 control char in attribute',
  );

  // P1 #3: meta.parentHref query string must not be double-escaped
  const withParent = sanitizeCanvasSvg(
    '<svg viewBox="0 0 400 300"><g data-node-id="a"><text x="10" y="20">A</text></g></svg>',
    { meta: { ...BASE_META, parentHref: 'parent.html?a=1&b=2' } },
  );
  assert.match(withParent.svg, /data-parent-href="parent\.html\?a=1&amp;b=2"/);
  assert.doesNotMatch(withParent.svg, /&amp;amp;/);

  // P1 #6: <g data-decoration="true"> wrapping <text> or semantic nodes is rejected
  expectReject(
    '<svg viewBox="0 0 400 300"><g data-decoration="true"><text x="10" y="20">Sneaky</text></g></svg>',
    'canvas/invalid-decoration',
    'data-decoration wrapping text',
  );

  // Edge endpoint whitespace normalized cleanly
  const trimmed = sanitizeCanvasSvg(
    '<svg viewBox="0 0 400 300"><g data-node-id="a"><text x="10" y="20">A</text></g><g data-node-id="b"><text x="90" y="20">B</text></g><path data-edge-from=" a " data-edge-to=" b " d="M 10 20 L 90 20"/></svg>',
    { meta: BASE_META },
  );
  assert.match(trimmed.svg, /data-edge-from="a" data-edge-to="b"/);
});

test('CodeRabbit regressions: root presentation attrs preserved, semantic Data: label allowed, padded id rewritten, compiled budget headroom, and duplicate <svg> rejected', () => {
  // Root presentation attrs + semantic "Data: Redis" label + padded id=" grad "
  const src = `<svg viewBox="0 0 500 300" fill="var(--text)" font-family="Inter, sans-serif">
    <defs>
      <linearGradient id=" grad " x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="var(--frontend-stroke)"/>
        <stop offset="100%" stop-color="var(--backend-stroke)"/>
      </linearGradient>
    </defs>
    <g data-node-id="redis">
      <rect x="40" y="40" width="160" height="60" rx="8" fill="url(#grad)"/>
      <text x="120" y="75" text-anchor="middle" font-size="14">Data: Redis</text>
    </g>
  </svg>`;
  const res = sanitizeCanvasSvg(src, { meta: BASE_META });
  assert.match(res.svg, /fill="var\(--text\)"/);
  assert.match(res.svg, /font-family="Inter, sans-serif"/);
  assert.match(res.svg, /id="cv-0"/);
  assert.match(res.svg, /fill="url\(#cv-0\)"/);
  assert.match(res.svg, /data-node-label="Data: Redis"/);
  // Compiled inspection must also pass with "Data: Redis" in data-node-label & aria-label
  const inspected = inspectCompiledCanvasSvg(res.svg);
  assert.equal(inspected.stats.semanticNodes, 1);

  // Compiled inspection allows Host-injected <title>/<desc> headroom at exact maxElements budget
  const tightBudgets = { ...CANVAS_BUDGETS, maxElements: 4 };
  const exact = sanitizeCanvasSvg(
    '<svg viewBox="0 0 400 300"><g data-node-id="a"><rect x="10" y="10" width="80" height="40"/><text x="50" y="34">Hi</text></g></svg>',
    { meta: BASE_META, budgets: tightBudgets },
  );
  assert.equal(inspectCompiledCanvasSvg(exact.svg, { budgets: tightBudgets }).stats.semanticNodes, 1);

  // checkCanvasOutputHtml rejects duplicate top-level <svg> blocks
  const dupHtml = `<!doctype html><html><body><div class="diagram-container">${exact.svg}</div><svg viewBox="0 0 10 10"></svg></body></html>`;
  const checkRes = checkCanvasOutputHtml(dupHtml);
  assert.equal(checkRes.ok, false);
  assert.ok(checkRes.diagnostics.some((d) => d.code === 'canvas/single-svg'));
});
