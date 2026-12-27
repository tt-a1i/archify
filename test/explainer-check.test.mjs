import { siteArtifact } from './helpers/site-artifacts.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import { parse } from 'parse5';
import {checkExplainerHtml,findExplainerMarkup,isExplainerHtml,scanHtml} from '../archify/explainer/check.mjs';
import {checkRenderOutputHtml} from '../archify/scripts/check-render-output.mjs';
import {computeExplainerRevision} from '../archify/explainer/revision.mjs';
import {packPageBundle, unpackPageBundle} from '../archify/explainer/page-bundle.mjs';
import {prepareExplainer} from '../archify/explainer/prepare.mjs';
import {renderExplainer} from '../archify/explainer/render.mjs';
const hash=text=>createHash('sha256').update(text).digest('hex');
const json=value=>JSON.stringify(value).replace(/[<>&]/g,c=>`\\u${c.charCodeAt(0).toString(16).padStart(4,'0')}`);
function fixture({children={},dependencies=[],asset,quality=Object.keys(children).length?'showcase':'standard',sources=[],excerpts={}}={}) {
 const document={schema_version:1,diagram_type:'explainer',meta:{id:'case',title:'Case'},answer:{summary:'Answer'},panels:[{id:'question',title:'Why?',blocks:[{id:'explanation',type:'prose',text:'Explanation'},...Object.keys(children).map(id=>({id,type:'diagram'}))]}],sources};
 const source={text:JSON.stringify(document)};
 const manifest={version:1,artifactId:'case',revision:hash(source.text),sourceSha256:hash(source.text),documentSha256:hash(JSON.stringify(document)),dependencies,children:Object.fromEntries(Object.entries(children).map(([id,c])=>[id,{sha256:c.sha256,bytes:c.bytes}])),assets:asset?{image:asset}:{},sources:{}};
 const bundle={schemaVersion:1,kind:'archify-explainer-prepared',document,sourceText:source.text,source:{sha256:hash(source.text),bytes:Buffer.byteLength(source.text)},dependencies,preparedSources:{sources:excerpts},preparedDiagrams:{diagrams:children},quality};bundle.digest=hash(JSON.stringify(bundle));
 manifest.revision=computeExplainerRevision(bundle);
 delete manifest.dependencies;
 const payloads={'archify-explainer-prepared':bundle,'explainer-manifest':manifest};
 return `<!doctype html><html data-archify-artifact="explainer" data-revision="${manifest.revision}"><head><title>Case</title></head><body><main id="question"><p id="explanation">Explanation</p>${Object.keys(children).map(id=>`<div id="${id}">Diagram preview</div>`).join('')}${asset?`<img alt="contained" src="data:${asset.mime};base64,${dependencies[0].contentBase64}">`:''}</main>${sources.map(({id,title})=>`<p id="source-${id}">${title}</p>`).join('')}${Object.entries(payloads).map(([id,p])=>`<script id="${id}" type="application/json">${json(p)}</script>`).join('')}</body></html>`;
}
test('zero native diagrams is a valid explainer family and CLI check dispatch',()=>{
 const html=fixture();assert.equal(checkExplainerHtml(html).ok,true);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'explainer-check-test-'));try {const file=path.join(dir,'page.html');fs.writeFileSync(file,html);const run=spawnSync(process.execPath,['archify/scripts/check-render-output.mjs',file],{encoding:'utf8'});assert.equal(run.status,0,run.stdout+run.stderr);assert.equal(JSON.parse(run.stdout).family,'explainer');}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('Explainer reports declarative Shadow DOM at each HTML template start tag', () => {
  const html = fixture().replace('</main>', [
    '',
    '  <div>',
    '    <template shadowrootmode="open"><p>Open</p></template>',
    '  </div>',
    '  <noscript><section>',
    '    <template shadowrootmode="cl&#111;sed"><p>Fallback</p></template>',
    '  </section></noscript>',
    '  <svg><foreignObject>',
    '    <TEMPLATE SHADOWROOTMODE="OPEN"></TEMPLATE>',
    '  </foreignObject></svg>',
    '  <template><template>',
    '    <template shadowrootmode="closed"></template>',
    '  </template></template>',
    '  <select><mglyph>',
    '    <template shadowrootmode="open"></template>',
    '  </mglyph><option>One</option></select>',
    '</main>',
  ].join('\r\n'));
  const result = checkExplainerHtml(html, { file: 'page.html' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ code, subject }) => [
    code, subject.input, subject.line, subject.column,
  ]), [
    ['explainer/unsupported-shadow-dom', 'page.html', 3, 5],
    ['explainer/unsupported-shadow-dom', 'page.html', 6, 5],
    ['explainer/unsupported-shadow-dom', 'page.html', 9, 5],
    ['explainer/unsupported-shadow-dom', 'page.html', 12, 5],
    ['explainer/unsupported-shadow-dom', 'page.html', 15, 5],
  ]);
  assert.match(result.diagnostics[0].supportedFixes[0], /light DOM/i);
});

test('Explainer preserves the template column after compacting a long script on the same line', () => {
  const script = `<script type="application/json">"${'x'.repeat(33_000)}"</script>`;
  const html = fixture().replace('</main>',
    `\n<div>${script}<template shadowrootmode="open"></template></div></main>`);
  const result = checkExplainerHtml(html);
  assert.deepEqual(result.diagnostics.map(({ code, subject }) => [code, subject.line, subject.column]), [
    ['explainer/unsupported-shadow-dom', 2, '<div>'.length + script.length + 1],
  ]);
});

test('Explainer ignores Shadow DOM lookalikes outside active HTML templates', () => {
  const declaration = '<template shadowrootmode="open"></template>';
  const escapedDeclaration = declaration.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const html = fixture().replace('</main>', [
    `<pre><code>${escapedDeclaration}</code></pre>`,
    `<script type="application/json">${JSON.stringify({ declaration })}</script>`,
    `<!-- ${declaration} -->`,
    `<template><code>${escapedDeclaration}</code></template>`,
    `<svg><g>${declaration}</g></svg>`,
    `<math><mrow>${declaration}</mrow></math>`,
    '<prefix:template shadowrootmode="open"></prefix:template>',
    '<template prefix:shadowrootmode="open"></template>',
    '<template data-shadowrootmode="closed"></template>',
    '<template shadowrootmode=" open "></template>',
    '<template shadowrootmode="other" SHADOWROOTMODE="open"></template>',
    '<template shadowroot="open"><img src="inert.png"></template>',
    '</main>',
  ].join('\n'));
  assert.deepEqual(checkExplainerHtml(html).diagnostics, []);
});

test('Explainer ignores Shadow DOM text in a body detached by a frameset', () => {
  const html = [
    '<!doctype html><html data-archify-artifact="explainer"><head><title>Case</title></head>',
    '<div>',
    '<script type="application/json">{"example":"<template shadowrootmode=closed></template>"}</script>',
    '<script src="https://example.com/detached.js"></script>',
    '</div>',
    '<frameset></frameset></html>',
  ].join('\n');
  const result = checkExplainerHtml(html);
  // The detached script is still subject to resource validation.
  assert.ok(result.diagnostics.some(({ code, subject }) =>
    code === 'explainer/external-runtime' && subject.line === 4));
  assert.ok(result.diagnostics.every(({ code }) => code !== 'explainer/unsupported-shadow-dom'));
});

test('historical and freshly rendered Explainers still pass validation', () => {
  for (const name of ['finalize-delivery', 'first-rental', 'p99-tail-latency', 'tls-first-visit']) {
    const file = siteArtifact(`cases/explainer/${name}.html`);
    const result = checkExplainerHtml(fs.readFileSync(file, 'utf8'), { file });
    assert.deepEqual(result.diagnostics, [], name);
    assert.equal(result.ok, true, name);
  }
});

test('image resource URLs must be embedded or point to the same document', () => {
  const dataGif = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  const dataSvg = 'data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20viewBox=%270,0,4,4%27/%3E';
  const offline = fixture().replace('</main>', [
    `<picture><source srcset="${dataSvg} 1x, ${dataGif} 2x"><img src="${dataGif}" alt="Embedded"></picture>`,
    `<input type="image" src="${dataGif}" alt="Submit">`,
    `<svg><defs><rect id="shape"/><filter id="filter"><feImage href="#shape"/><feImage href="${dataGif}"/></filter></defs>`,
    '<image xlink:href="data:image/x-icon;base64,AAAA"/><image href="#shape"/><use href="#shape "/></svg></main>',
  ].join(''));
  assert.deepEqual(checkExplainerHtml(offline).diagnostics, []);

  for (const [markup, code] of [
    ['<img src="https://example.com/photo.png" alt="Remote">', 'external-image'],
    ['<input type="IMAGE" src="submit.gif" alt="Submit">', 'external-image'],
    ['<svg><image href="https://example.com/photo.png"/></svg>', 'external-image'],
    ['<svg><image xlink:href="photo.png"/></svg>', 'external-image'],
    [`<svg><image href="${dataGif}" xlink:href="photo.png"/></svg>`, 'external-image'],
    ['<svg><filter><feImage href="https://example.com/texture.png"/></filter></svg>', 'external-image'],
    ['<svg><filter><feImage xlink:href="texture.png"/></filter></svg>', 'external-image'],
    [`<picture><source media="not all" srcset="${dataSvg} 1x, //example.com/photo.png 1x"><img src="${dataGif}" alt="Picture"></picture>`, 'external-image'],
    ['<img srcset="   " alt="Empty candidates">', 'external-image'],
    ['<img src="#missing" alt="Missing target">', 'unresolved-reference'],
    ['<svg><image href="#missing"/></svg>', 'unresolved-reference'],
    ['<svg><use href="file:///tmp/page.html#missing"/></svg>', 'unresolved-reference'],
    ['<svg><use href="https://example.com/sprite.svg#shape"/></svg>', 'unresolved-reference'],
    ['<svg><defs><rect id="shape"/></defs><use href="#shape" xlink:href="other.svg#shape"/></svg>', 'unresolved-reference'],
    [`<img src="${dataGif}" srcset="${dataGif} 1x, jav&#97;script:alert(1) invalid" alt="Candidate">`, 'unsafe-url'],
  ]) {
    const html = fixture().replace('</main>', `\n${markup}</main>`);
    const diagnostic = checkExplainerHtml(html).diagnostics.find(issue => issue.code === `explainer/${code}`);
    assert.equal(diagnostic?.subject.line, 2, markup);
  }
  const sameFileUrlSvg = fixture().replace('</main>',
    '\n<svg><defs><rect id="shape"/></defs><use href="file:///tmp/page.html#missing"/></svg></main>');
  assert.equal(checkExplainerHtml(sameFileUrlSvg, { file: '/tmp/page.html' }).diagnostics[0]?.code, 'explainer/unresolved-reference');
});

test('styles must load without external resources', () => {
  const page = (head, body = '') => fixture().replace('</head>', `\n${head}</head>`).replace('</main>', `${body}</main>`);
  const opts = { file: '/tmp/page.html' };
  const dataCss = css => `data:text/css,${encodeURIComponent(css)}`;
  const offline = page([
    '<style>',
    '  @namespace svg url(http://www.w3.org/2000/svg);',
    '  @font-face { font-family: sample; src: url(data:font/woff2;base64,d09GMg==) }',
    '  .swatch { background-image: image-set("data:image/png;base64,iVBORw0KGgo=" 1x type("image/png")) }',
    '  .swatch::after { content: "url(https://example.com/text)" }',
    '  /* url(https://example.com/comment) */',
    `  @import url("${dataCss('.imported{color:blue}')}");`,
    '  rect { fill: url(page.html#gradient); clip-path: url("#mask") }',
    '</style>',
    `<link rel="stylesheet" href="${dataCss('.swatch{color:red}')}">`,
  ].join('\n'), '<svg><defs><linearGradient id="gradient"/><clipPath id="mask"/></defs><rect style="fill:url(#gradient)"/></svg><a href="https://example.com/">Source</a>');
  assert.deepEqual(checkExplainerHtml(offline, opts).diagnostics, []);

  for (const [head, body] of [
    ['<link rel="alternate StyleSheet" href="theme.css">'],
    ['<link rel="stylesheet" href="https://example.com/theme.css">'],
    ['<style>@import "https://example.com/theme.css";</style>'],
    ['<style>@import url(//example.com/theme.css);</style>'],
    ['<style>@font-face{font-family:sample;src:url(font.woff2)}</style>'],
    ['<style>.swatch{background:url(https://example.com/tile.png)}</style>'],
    ['<style>.swatch{background-image:image-set("https://example.com/tile.png" 1x)}</style>'],
    ['<style>.swatch{fill:url(file:///tmp/page.html#gradient)}</style>'],
    ['<style>.swatch{fill:url(other.html#gradient)}</style>'],
    [String.raw`<style>.swatch{background:u\72l(\68 ttps://example.com/tile.png)}</style>`],
    ['<style>.swatch{background:url(javascript:alert(1))}</style>'],
    [`<link rel="stylesheet" href="${dataCss('@import "theme.css";')}">`],
    ['', '<div style="background:url(tile.png)"></div>'],
    ['', '<div style="background:url(&quot;vbscript:example&quot;)"></div>'],
  ]) {
    const receipt = checkExplainerHtml(page(head, body), opts);
    assert.ok(receipt.diagnostics.some(issue => issue.code === 'explainer/external-style'), head || body);
  }
});

test('@supports feature-query preludes do not load external style resources', () => {
  const page = css => fixture().replace('</head>', `<style>${css}</style></head>`);
  const dataCss = css => `data:text/css,${encodeURIComponent(css)}`;
  const cases = [
    '@supports (background-image: image-set("sample.png" 1x)) { .swatch { color: red } }',
    '@supports (background-image: url("https://example.com/probe.png")) { .swatch { color: red } }',
    '@supports (background-image: url(https://example.com/probe.png)) { .swatch { color: red } }',
    '@supports selector(:has(.a > .b)) and ((display: grid) or (display: inline-grid)) and (not (color: red)) { .swatch { color: red } }',
    '@supports (content: ";} /* url(https://example.com/text.png) */") and (display: grid) { .swatch { color: red } }',
    '@supports /* url(https://example.com/comment.png) */ (display: grid) { .swatch { color: red } }',
    '@supports (background-image: url("https://example.com/a;{b}.png")) { .swatch { color: red } }',
    '@supports (background-image: url(https://example.com/a;{b}.png)) { .swatch { color: red } }',
    String.raw`@supports (background-image: u\72l("https://example.com/probe.png")) { .swatch { color: red } }`,
    String.raw`@su\70 ports (background-image: image-set("sample.png" 1x)) { .swatch { color: red } }`,
    '@supports (display: grid) { @supports (background-image: url("nested.png")) { .swatch { color: red } } }',
    '@SuPpOrTs/**/\nnot (display: grid) { .a { color: red } }',
    '@supports font-tech(color-COLRv1) or font-format(woff2) { .a { color: red } }',
    '@supports selector(a > [title="{"] /* } */) { .a { color: red } }',
    '@supports (background: url("sample.png" /* ) { */)) { .a { color: red } }',
    '@supports (background: \\75rl(sample{.png)) { .a { color: red } }',
    '@supports (--theme: { swatch: red; icon: url(sample.png) }) { .a { color: red } }',
    'a:hover { @supports (background: url(sample.png)) { color: red } }',
    '<!-- @supports (background: url(sample.png)) { .a { color: red } } -->',
  ];
  for (const css of cases) {
    assert.deepEqual(checkExplainerHtml(page(css), { file: '/tmp/page.html' }).diagnostics, [], css);
  }
  const linked = fixture().replace('</head>',
    `<link rel="stylesheet" href="${dataCss(cases[0])}"></head>`);
  assert.deepEqual(checkExplainerHtml(linked, { file: '/tmp/page.html' }).diagnostics, []);
});

test('@supports tokens in selectors and declaration values keep ordinary resource scanning', () => {
  const styles = [
    '.a { --label: @supports; content: "@supports"; --fallback: attr(title, @supports) }',
    '.a { --tokens: { @supports; }; --list: [a; @supports]; }',
    '.\\@supports[data-label="@supports"] { color: red }',
  ];
  for (const css of styles) {
    const page = fixture().replace('</head>', '<style>' + css + '</style></head>');
    assert.deepEqual(checkExplainerHtml(page).diagnostics, [], css);
  }
  const inline = fixture().replace('<main ', '<main style="--label: @supports;" ');
  assert.deepEqual(checkExplainerHtml(inline).diagnostics, []);

  for (const value of ['@supports url(sample.png) {}', '{ @supports (background: url(sample.png)) {} }']) {
    for (const page of [
      fixture().replace('</head>', '<style>.a { --tokens: ' + value + ' }</style></head>'),
      fixture().replace('<main ', '<main style="--tokens: ' + value + '" '),
    ]) {
      assert.ok(checkExplainerHtml(page).diagnostics.some(issue => issue.code === 'explainer/external-style'), value);
    }
  }
});

test('@supports block bodies and nested at-rules still reject external style resources', () => {
  const cases = [
    '@supports (display: grid) { .a { background-image: image-set("evil.png" 1x); } }',
    '@supports (display: grid) { .a { background-image: image-set("https://example.com/evil.png" 1x); } }',
    '@supports (background-image: url("header.png")) { .a { background: url("https://example.com/evil.png"); } }',
    '@supports (display: grid) { @import "https://example.com/evil.css"; }',
    '@supports (display: grid) { @supports (background-image: image-set("header.png" 1x)) { .a { background: url(evil.png); } } }',
    '@supports (display: grid) { @media all { .a { background-image: image-set("evil.png" 1x); } } }',
    '@supports selector([title="{"]) { .a { color: red } } .later { background: url(later.png) }',
  ];
  for (const css of cases) {
    const html = fixture().replace('</head>', `<style>${css}</style></head>`);
    const receipt = checkExplainerHtml(html, { file: '/tmp/page.html' });
    assert.ok(receipt.diagnostics.some(issue => issue.code === 'explainer/external-style'), css);
  }
});

test('malformed @supports preludes fail closed without hiding later style resources', () => {
  const cases = [
    '@supports (background-image: image-set("evil.png" 1x) { .safe { color: red } } .later { color: blue }',
    '@supports (display: grid; .safe { color: red } } .later { color: blue }',
    '@supports (display: grid) .later { background: url("https://example.com/later.png"); }',
    '@supports "unterminated\n .later { background: url("https://example.com/later.png"); }',
    '@supports (display: grid)) { .safe { color: red } }',
    '@supports selector([title=x)) { .safe { color: red } }',
    '@supports (background: url(sample file)) { .safe { color: red } }',
    '@supports /**/ { .safe { color: red } }',
    '@supports (display: grid) /* unterminated',
    '@supports (display: grid)',
  ];
  for (const css of cases) {
    const html = fixture().replace('</head>', `<style>${css}</style></head>`);
    const receipt = checkExplainerHtml(html, { file: '/tmp/page.html' });
    assert.ok(receipt.diagnostics.some(issue => issue.code === 'explainer/external-style'), css);
  }
});

test('render output dispatch uses only effective Explainer marker attributes', () => {
  const svg = '<svg viewBox="0 0 240 154"></svg>';
  const fakeMarkers = '<html data-archify-artifact="explainer"><script id="archify-explainer-prepared">';
  for (const [htmlAttrs, head] of [
    ['', `<!-- ${fakeMarkers} -->`],
    ['', `<script>const example = '${fakeMarkers}';</script>`],
    [' data-archify-artifact="architecture" DATA-ARCHIFY-ARTIFACT="explainer"', ''],
    ['', '<script id="other" ID="archify-explainer-prepared"></script>'],
  ]) {
    const html = `<!doctype html><html${htmlAttrs}><head>${head}</head><body>${svg}</body></html>`;
    const result = checkRenderOutputHtml(html);
    assert.equal(result.ok, true, html);
    assert.equal(result.checks.find(check => check.name === 'single_svg').ok, true, html);
  }

  const html = fixture().replace('data-archify-artifact="explainer"',
    'DATA-ARCHIFY-ARTIFACT="ExPlAiNeR" data-archify-artifact="architecture"');
  const result = checkRenderOutputHtml(html);
  assert.equal(result.family, 'explainer');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.ok, true);
});

test('explainer checker receipts identify the raw stdin bytes', () => {
  const input = Buffer.concat([Buffer.from(fixture() + '<!--'), Buffer.from([0xff]), Buffer.from('-->')]);
  const run = spawnSync(process.execPath, ['archify/scripts/check-render-output.mjs', '--stdin'], {
    input, encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const receipt = JSON.parse(run.stdout);
  assert.equal(receipt.family, 'explainer');
  assert.equal(receipt.ok, true);
  assert.deepEqual(receipt.artifact, { sha256: hash(input), bytes: input.length });
});

test('Explainer validation uses the merged root and active DOM IDs and payloads', () => {
  const original = fixture();
  const rootAttrs = original.match(/<html([^>]*)>/)[1];
  const fake = '<html data-archify-artifact="native" data-revision="wrong" id="question">'
    + '<p id="explanation"></p><script id="archify-explainer-prepared">wrong</script></html>';
  const html = original.replace(`<html${rootAttrs}>`, '<html data-note=it\'s>')
    .replace('<body>', `<body><template>${fake}</template><textarea>${fake}</textarea><html${rootAttrs}>`);
  const root = parse(html).childNodes.find(node => node.tagName === 'html');
  const expectedAttrs = Object.fromEntries(root.attrs.map(({ name, value }) => [name, value]));
  assert.deepEqual(scanHtml(html).elements.find(element => element.tag === 'html').attrs, expectedAttrs);
  assert.deepEqual(checkRenderOutputHtml(html).diagnostics, []);

  const framed = html.replace('<body>', `<body><iframe id="embedded">${fake}</iframe>`);
  const result = checkExplainerHtml(framed);
  assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.subject.id]), [
    ['explainer/external-frame', 'embedded'],
  ]);
});

test('Explainer dispatch uses active HTML and SVG scripts as fallback markers', () => {
  const payload = '<script id="archify-explainer-prepared" type="application/json">{}</script>';
  const svg = '<svg viewBox="0 0 400 250">';
  for (const [name, html] of [['HTML', `${payload}${svg}</svg>`], ['SVG', `${svg}${payload}</svg>`]]) {
    const root = parse(html).childNodes.find(node => node.tagName === 'html');
    const body = root.childNodes.find(node => node.tagName === 'body');
    const parent = name === 'HTML' ? root.childNodes.find(node => node.tagName === 'head') : body.childNodes[0];
    const script = parent.childNodes.find(node => node.tagName === 'script');
    assert.equal(script.childNodes[0].value, '{}', name);
    assert.deepEqual(scanHtml(html).scripts.map(item => [item.attrs.id, item.text]), [['archify-explainer-prepared', '{}']], name);
    const result = checkRenderOutputHtml(html);
    assert.equal(result.family, 'explainer', name);
    assert.ok(result.diagnostics.some(issue => issue.code === 'explainer/artifact-family'), name);
    assert.ok(!result.diagnostics.some(issue => issue.code === 'explainer/payload' && issue.message.includes('archify-explainer-prepared')), name);
  }
});

test('both Explainer identity payloads require JSON objects', () => {
  const html = fixture();
  assert.equal(checkExplainerHtml(html).ok, true);
  for (const id of ['archify-explainer-prepared', 'explainer-manifest']) {
    const payload = new RegExp(`(<script id="${id}" type="application/json">)[\\s\\S]*?(</script>)`);
    assert.match(html, payload);
    for (const [value, diagnostic] of [
      ...['null', 'false', '0', '""', '[]', '"text"'].map(value => [value, 'explainer/payload-shape']),
      ['{', 'explainer/payload-json'],
    ]) {
      const result = checkExplainerHtml(html.replace(payload, (_, open, close) => open + value + close));
      assert.equal(result.ok, false, `${id}: ${value}`);
      assert.equal(result.checks.find(check => check.name === 'explainer_payload_identity').ok, false);
      assert.ok(result.diagnostics.some(issue => issue.code === diagnostic && issue.subject.id === id), `${id}: ${value}`);
    }
  }
});

function withPayloadChanges(html, change) {
  const { scripts } = scanHtml(html);
  const bundleScript = scripts.find(script => script.attrs.id === 'archify-explainer-prepared');
  const manifestScript = scripts.find(script => script.attrs.id === 'explainer-manifest');
  const bundle = unpackPageBundle(JSON.parse(bundleScript.text));
  const manifest = JSON.parse(manifestScript.text);
  change(bundle, manifest);
  bundle.digest = hash(JSON.stringify({ ...bundle, digest: undefined }));
  return html.replace(bundleScript.text, () => json(bundle)).replace(manifestScript.text, () => json(manifest));
}

function expectMalformedReceipt(html, codes, checkName) {
  const receipt = checkExplainerHtml(html);
  assert.equal(receipt.ok, false, `Expected failure with ${codes.join(', ')}`);
  assert.equal(receipt.checks.find(check => check.name === checkName).ok, false);
  for (const code of codes) {
    assert.ok(receipt.diagnostics.some(issue => issue.code === `explainer/${code}`),
      `Missing ${code} in ${JSON.stringify(receipt.diagnostics)}`);
  }
  return receipt;
}

test('malformed frozen and compact dependency manifests fail the dependency check', () => {
  const html = fixture();
  for (const [value, code] of [[null, 'dependency-manifest'], [{}, 'dependency-manifest'], [[null], 'dependency-shape']]) {
    const malformed = withPayloadChanges(html, bundle => { bundle.dependencies = value; });
    expectMalformedReceipt(malformed, [code], 'explainer_dependencies');
  }
  for (const value of [null, {}, [null], [{ kind: 'image', id: 'missing' }]]) {
    const malformed = withPayloadChanges(html, (bundle, manifest) => { manifest.dependencies = value; });
    expectMalformedReceipt(malformed, ['manifest-dependencies'], 'explainer_dependencies');
  }
  const matching = withPayloadChanges(html, (bundle, manifest) => { manifest.dependencies = []; });
  assert.equal(checkExplainerHtml(matching).ok, true);
  assert.equal(checkExplainerHtml(html).ok, true, 'The compact manifest may omit dependencies');
});

test('missing or malformed canonical documents and source text fail payload identity', () => {
  const html = fixture();
  for (const value of [null, undefined, [], 123]) {
    const malformed = withPayloadChanges(html, bundle => {
      bundle.document = value;
      bundle.sourceText = value;
    });
    expectMalformedReceipt(malformed, ['canonical-document', 'source-hash'], 'explainer_payload_identity');
  }
  const malformedHash = withPayloadChanges(html, (bundle, manifest) => { manifest.sourceSha256 = null; });
  expectMalformedReceipt(malformedHash, ['source-hash'], 'explainer_payload_identity');
});

test('malformed canonical panels, blocks and sources produce one envelope diagnostic per page', () => {
  const html = fixture();
  for (const change of [
    bundle => { bundle.document.panels = [null]; },
    bundle => { bundle.document.panels[0].blocks = 123; },
    bundle => { bundle.document.panels[0].blocks = [null]; },
    bundle => { bundle.document.sources = [null]; },
    bundle => { delete bundle.document.panels[0].id; },
    bundle => { bundle.document.panels[0].blocks = [{}]; },
    bundle => { bundle.document.sources = [{}]; },
    bundle => {
      bundle.document.panels = [null];
      bundle.document.sources = [null];
    },
  ]) {
    const receipt = expectMalformedReceipt(withPayloadChanges(html, change), ['canonical-document'], 'explainer_payload_identity');
    assert.equal(receipt.diagnostics.filter(issue => issue.code === 'explainer/canonical-document').length, 1);
  }
});

test('malformed image assets and prepared sources fail the dependency check', () => {
  const html = fixture({ quality: 'showcase', sources: [{ id: 'cache', title: 'Cache lookup' }] });
  for (const value of [null, [], { image: null }, { image: {} }]) {
    const malformed = withPayloadChanges(html, (bundle, manifest) => { manifest.assets = value; });
    expectMalformedReceipt(malformed, ['asset-binding'], 'explainer_dependencies');
  }
  for (const value of [null, { sources: [] }, { sources: { cache: null } }]) {
    const malformed = withPayloadChanges(html, bundle => { bundle.preparedSources = value; });
    expectMalformedReceipt(malformed, ['source-binding'], 'explainer_dependencies');
  }
});

test('malformed dependency and excerpt fields produce diagnostics without string coercion', () => {
  const uncoercible = { toString: null, valueOf: null };
  const content = Buffer.from('frozen image');
  const asset = { mime: 'image/png', sha256: hash(content), bytes: content.length };
  const dependency = { kind: 'image', id: 'image', sha256: asset.sha256, bytes: asset.bytes, contentBase64: content.toString('base64') };
  const imageHtml = fixture({ dependencies: [dependency], asset });
  for (const id of [undefined, uncoercible]) {
    const malformedId = withPayloadChanges(imageHtml, bundle => { bundle.dependencies[0].id = id; });
    expectMalformedReceipt(malformedId, ['dependency-shape'], 'explainer_dependencies');
  }
  const malformedBytes = withPayloadChanges(imageHtml, bundle => { bundle.dependencies[0].contentBase64 = uncoercible; });
  expectMalformedReceipt(malformedBytes, ['dependency-hash', 'asset-content'], 'explainer_dependencies');

  const source = { id: 'cache', title: 'Cache lookup', revision: 'ab'.repeat(20) };
  const sourceHtml = fixture({ quality: 'showcase', sources: [source] });
  const malformedRevision = withPayloadChanges(sourceHtml, bundle => {
    const text = 'return cached;';
    const identity = { id: source.id, revision: uncoercible, sha256: hash(text), bytes: Buffer.byteLength(text) };
    bundle.preparedSources.sources.cache = { ...identity, text };
    bundle.dependencies = [{ ...identity, kind: 'repository', contentBase64: Buffer.from(text).toString('base64') }];
  });
  expectMalformedReceipt(malformedRevision, ['source-revision', 'source-binding'], 'explainer_dependencies');
});

test('malformed native diagram tables and child bindings fail the native diagram check', () => {
  const html = fixture();
  const arrayTable = withPayloadChanges(html, bundle => { bundle.preparedDiagrams = { diagrams: [] }; });
  expectMalformedReceipt(arrayTable, ['native-count'], 'explainer_native_diagrams');
  const bundleScript = scanHtml(arrayTable).scripts.find(script => script.attrs.id === 'archify-explainer-prepared');
  const packed = packPageBundle(JSON.parse(bundleScript.text));
  assert.deepEqual(unpackPageBundle(packed).preparedDiagrams.diagrams, []);
  const packedHtml = arrayTable.replace(bundleScript.text, () => json(packed));
  expectMalformedReceipt(packedHtml, ['native-count'], 'explainer_native_diagrams');

  const childHtml = '<html><body>Diagram</body></html>';
  const withChild = fixture({ children: { diagram: { html: childHtml, sha256: hash(childHtml), bytes: Buffer.byteLength(childHtml) } } });
  const nullChild = withPayloadChanges(withChild, bundle => { bundle.preparedDiagrams.diagrams.diagram = null; });
  expectMalformedReceipt(nullChild, ['native-count', 'native-hash'], 'explainer_native_diagrams');

  const nullChildren = withPayloadChanges(html, (bundle, manifest) => { manifest.children = null; });
  expectMalformedReceipt(nullChildren, ['native-hash'], 'explainer_native_diagrams');
  const arrayBinding = withPayloadChanges(withChild, (bundle, manifest) => { manifest.children.diagram = []; });
  expectMalformedReceipt(arrayBinding, ['native-hash'], 'explainer_native_diagrams');
});

test('archify check --json emits a failure receipt for malformed embedded resources', () => {
  const html = withPayloadChanges(fixture(), (bundle, manifest) => {
    bundle.dependencies = [null];
    manifest.assets = { hero: null };
    bundle.preparedDiagrams.diagrams = { d1: null };
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-malformed-'));
  try {
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, html);
    const run = spawnSync(process.execPath, ['archify/bin/archify.mjs', 'check', file, '--json'], { encoding: 'utf8' });
    assert.ifError(run.error);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    const receipt = JSON.parse(run.stdout);
    assert.equal(receipt.family, 'explainer');
    assert.equal(receipt.ok, false);
    for (const code of ['dependency-shape', 'asset-binding', 'native-hash']) {
      assert.ok(receipt.diagnostics.some(issue => issue.code === `explainer/${code}`), `Missing ${code}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Showcase checks each token in accessible caption and description references', () => {
  const withReferences = (quality, targets) => fixture({ quality }).replace('<main id="question">', `
<main id="question" aria-labelledby="explanation  caption"
  aria-describedby="explanation&#x9;description&#xA;extra">${targets}`);
  const unresolved = withReferences('showcase', '<span id="extra">Extra context</span>');
  const result = checkExplainerHtml(unresolved);
  assert.equal(result.ok, false);
  assert.equal(result.checks.find(check => check.name === 'explainer_caption_targets').ok, false);
  assert.deepEqual(result.diagnostics.map(issue => [issue.code, issue.message, issue.subject.id, issue.subject.line]), [
    ['explainer/unresolved-idref', 'aria-labelledby has a missing target: caption', 'question', 2],
    ['explainer/unresolved-idref', 'aria-describedby has a missing target: description', 'question', 2],
  ]);
  assert.equal(checkExplainerHtml(withReferences('standard', '')).ok, true);
  const resolved = checkExplainerHtml(withReferences('showcase', '<span id="caption"></span><span id="description"></span><span id="extra"></span>'));
  assert.equal(resolved.ok, true);
  assert.equal(resolved.checks.find(check => check.name === 'explainer_caption_targets').ok, true);
});

test('each frozen native diagram receives the existing native geometry checks',()=>{
 const native=fs.readFileSync(new URL('../examples/erd-orders-rendered.html',import.meta.url),'utf8');
 const child={html:native,sha256:hash(native),bytes:Buffer.byteLength(native)};
 const receipt=checkExplainerHtml(fixture({children:{diagram:child}}));assert.equal(receipt.ok,true,JSON.stringify(receipt.diagnostics));assert.equal(receipt.composition.nativeDiagrams.length,1);assert.ok(receipt.composition.nativeDiagrams[0].receipt.checks.some(c=>c.name==='single_svg'));
 const multiple=checkExplainerHtml(fixture({children:{first:child,second:child}}));assert.equal(multiple.ok,true,JSON.stringify(multiple.diagnostics));assert.equal(multiple.composition.nativeDiagrams.length,2);assert.ok(multiple.composition.nativeDiagrams.every(c=>c.receipt.ok&&c.receipt.artifact.sha256===child.sha256));
 assert.deepEqual(multiple.composition.nativeDiagrams.map(({id,receipt})=>[id,receipt.file,receipt.artifact]),[
  ['first','<explainer:first>',{sha256:child.sha256,bytes:child.bytes}],['second','<explainer:second>',{sha256:child.sha256,bytes:child.bytes}],
 ]);
 const corrupt='<html><body>No SVG</body></html>';
 const bad={html:corrupt,sha256:hash(corrupt),bytes:Buffer.byteLength(corrupt)};
 assert.ok(checkExplainerHtml(fixture({children:{diagram:bad}})).diagnostics.some(d=>d.code==='explainer/native-check'));
 const twoChildren=fixture({children:{'diagram-0':child,'diagram-1':child}});
 const isolated=checkExplainerHtml(twoChildren,{
  checkNativeChild:(childHtml,opts)=>{
   if(opts.file==='<explainer:diagram-0>')throw new Error('simulated checker crash');
   return checkRenderOutputHtml(childHtml,opts);
  },
 });
 assert.equal(isolated.ok,false);
 assert.equal(isolated.composition.nativeDiagrams.length,2);
 assert.equal(isolated.composition.nativeDiagrams[0].receipt,null);
 assert.equal(isolated.composition.nativeDiagrams[1].receipt.ok,true);
 assert.ok(isolated.diagnostics.some(d=>d.code==='explainer/native-check'&&d.message.includes('diagram-0')));
 assert.ok(!isolated.diagnostics.some(d=>d.message.includes('diagram-1')));
});
test('a recomputed prepared-bundle digest cannot retain a stale content revision after resource changes',()=>{
 const original=fixture(),script=scanHtml(original).scripts.find(s=>s.attrs.id==='archify-explainer-prepared'),bundle=JSON.parse(script.text),bytes=Buffer.from('new frozen resource');
 bundle.dependencies.push({kind:'image',id:'new-image',sha256:hash(bytes),bytes:bytes.length,contentBase64:bytes.toString('base64')});bundle.digest=hash(JSON.stringify({...bundle,digest:undefined}));
 const changed=original.slice(0,original.indexOf(script.text))+json(bundle)+original.slice(original.indexOf(script.text)+script.text.length);
 const receipt=checkExplainerHtml(changed);assert.deepEqual(receipt.diagnostics.map(d=>d.code),['explainer/content-revision']);assert.equal(receipt.checks.find(c=>c.name==='explainer_dependencies').ok,true,'Frozen bytes and bundle digest remain valid; stale semantic identity is rejected independently');
});
test('immutable source, children and resource byte bindings fail on corruption',()=>{
 const data=Buffer.from('safe image bytes'),dep={kind:'image',id:'image',contentBase64:data.toString('base64'),sha256:hash(data),bytes:data.length};
 assert.equal(checkExplainerHtml(fixture({dependencies:[dep],asset:{sha256:dep.sha256,bytes:dep.bytes,mime:'image/png'}})).ok,true);
 const corrupted=fixture({dependencies:[{...dep,sha256:'0'.repeat(64)}]});assert.ok(checkExplainerHtml(corrupted).diagnostics.some(d=>d.code==='explainer/dependency-hash'));
 const changed=fixture().replace('\"sourceText\":','\"sourceText\":\"changed\",\"originalIgnored\":');assert.ok(checkExplainerHtml(changed).diagnostics.some(d=>d.code==='explainer/source-hash'));
});

test('Showcase checks the authored revision of every frozen source excerpt', () => {
  const revision = 'ab'.repeat(20);
  const text = 'return fresh;';
  const identity = { revision, sha256: hash(text), bytes: Buffer.byteLength(text) };
  const source = { id: 'cache', title: 'Cache lookup', path: 'cache.js', lines: [1, 1] };
  const excerpt = { ...source, ...identity, text };
  const dependencies = [{ kind: 'repository', id: source.id, path: source.path, ...identity,
    contentBase64: Buffer.from(text).toString('base64') }];
  const check = (authoredRevision, quality) => checkExplainerHtml(fixture({
    quality, dependencies, excerpts: { cache: excerpt },
    sources: [{ id: 'other', title: 'Plain citation' }, { ...source, revision: authoredRevision }],
  }));

  const mismatch = check('cd'.repeat(20), 'showcase');
  assert.equal(mismatch.ok, false);
  assert.deepEqual(mismatch.diagnostics.map(({ code, subject }) => [code, subject.component, subject.id]),
    [['explainer/source-revision', 'source', 'source-cache']]);
  assert.equal(check(revision.toUpperCase(), 'showcase').ok, true);
  assert.equal(check('cd'.repeat(20), 'standard').ok, true);
});

test('Showcase retains an older citation and pins the footer to the frozen excerpt', async () => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-explainer-citation-'));
  const localGitVars = (spawnSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).stdout || '')
    .split(/\r?\n/).filter(Boolean);
  const isolatedKeys = [...new Set([
    ...localGitVars,
    'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_PREFIX', 'GIT_SUPER_PREFIX', 'GIT_NAMESPACE',
    'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM',
  ])];
  const previousGitEnv = Object.fromEntries(isolatedKeys.map(key => [key, process.env[key]]));
  for (const key of isolatedKeys) delete process.env[key];
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_SYSTEM = '/dev/null';
  try {
    const env = {
      ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_AUTHOR_NAME: 'Explainer Test', GIT_AUTHOR_EMAIL: 'explainer@example.test', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
      GIT_COMMITTER_NAME: 'Explainer Test', GIT_COMMITTER_EMAIL: 'explainer@example.test', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    };
    const git = (...args) => {
      const result = spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', env });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git('init');
    git('remote', 'add', 'origin', 'https://github.com/example/explainer-citation.git');
    const file = 'cache.js';
    const oldText = 'export const result = "cached";';
    const headText = 'export const result = "fresh";';
    fs.writeFileSync(path.join(repoRoot, file), oldText + '\n');
    git('add', file);
    const olderRevision = git('commit-tree', git('write-tree'), '-m', 'Cached result');
    fs.writeFileSync(path.join(repoRoot, file), headText + '\n');
    git('add', file);
    const headRevision = git('commit-tree', git('write-tree'), '-p', olderRevision, '-m', 'Fresh result');
    git('update-ref', 'HEAD', headRevision);

    const source = { id: 'cache', title: 'Cache lookup', path: file, lines: [1, 1] };
    const currentSource = { ...source, id: 'current', title: 'Current lookup', revision: headRevision };
    const prepare = (quality, revision, includeExcerpt = false) => prepareExplainer(JSON.stringify({
      schema_version: 1, diagram_type: 'explainer', meta: { id: 'case', title: 'Cache lookup', locale: 'en' },
      answer: { summary: 'The cache lookup returns the current result.' },
      panels: [{ id: 'runtime', title: 'Runtime', blocks: [
        { id: 'contract', type: 'prose', text: 'Read the [previous cache lookup](source:cache).' },
        ...(includeExcerpt ? [{ id: 'excerpt', type: 'code', source: currentSource.id }] : []),
      ] }],
      sources: [{ ...source, revision }, ...(includeExcerpt ? [currentSource] : [])],
    }), { inputPath: path.join(repoRoot, 'case.explainer.json'), repoRoot, quality });
    const render = bundle => renderExplainer(bundle.document, { ...bundle, preparedBundle: bundle });

    const showcase = await prepare('showcase', olderRevision);
    assert.deepEqual(showcase.preparedSources.sources.cache, { ...source, revision: olderRevision });
    assert.deepEqual(showcase.dependencies, []);
    const plainHtml = render(showcase);
    assert.equal(checkExplainerHtml(plainHtml).ok, true);
    assert.doesNotMatch(plainHtml, /code pinned to/u);

    const mixedCitations = await prepare('showcase', olderRevision, true);
    const mixedHtml = render(mixedCitations);
    assert.equal(mixedCitations.preparedSources.sources.current.text, headText);
    assert.equal(checkExplainerHtml(mixedHtml).ok, true);
    assert.ok(mixedHtml.includes('code pinned to ' + headRevision.slice(0, 7)));
    assert.ok(!mixedHtml.includes('code pinned to ' + olderRevision.slice(0, 7)));

    for (const [quality, revision] of [['standard', olderRevision], ['showcase', headRevision.toUpperCase()]]) {
      const prepared = await prepare(quality, revision);
      assert.equal(prepared.preparedSources.sources.cache.revision, headRevision);
      assert.equal(prepared.preparedSources.sources.cache.text, headText);
      assert.equal(prepared.dependencies.length, 1);
    }
  } finally {
    for (const [key, value] of Object.entries(previousGitEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(repoRoot, { recursive: true, force: true });
  }
});
test('rendered Explainer images must each match their own compact manifest entry', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-image-ownership-'));
  try {
    const first = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
    const second = Buffer.from(first);
    second[13] = 127; // Change one palette color in the valid one-pixel GIF.
    fs.writeFileSync(path.join(dir, 'first.gif'), first);
    fs.writeFileSync(path.join(dir, 'second.gif'), second);
    const urls = [first, second].map(bytes => 'data:image/gif;base64,' + bytes.toString('base64'));
    const blocks = ['first', 'second'].map(id => ({ id, type: 'image', path: id + '.gif', alt: id + ' swatch' }));
    async function render(imageBlocks) {
      const doc = {
        schema_version: 1, diagram_type: 'explainer', meta: { id: 'swatches', title: 'Palette samples' },
        answer: { summary: 'The two samples document palette colors.' },
        panels: [{ id: 'palette', title: 'Palette', blocks: imageBlocks }], sources: [],
      };
      const prepared = await prepareExplainer(JSON.stringify(doc), { inputPath: path.join(dir, 'page.json') });
      return renderExplainer(prepared.document, { ...prepared, preparedBundle: prepared });
    }
    function expectImageIssues(html, code, ids) {
      const receipt = checkExplainerHtml(html);
      assert.equal(receipt.ok, false);
      assert.deepEqual(receipt.diagnostics.map(issue => [issue.code, issue.subject.id]),
        ids.map(id => ['explainer/' + code, id]));
    }

    const html = await render(blocks);
    assert.deepEqual(checkExplainerHtml(html).diagnostics, []);
    const duplicateId = html.replace('id="first" data-block-type="image"',
      'id="first" ID="second" data-block-type="image"');
    assert.notEqual(duplicateId, html);
    assert.deepEqual(checkExplainerHtml(duplicateId).diagnostics, []);
    const [firstSrc, secondSrc] = urls.map(url => 'src="' + url + '"');
    assert.ok(html.includes(firstSrc) && html.includes(secondSrc));
    const unquoted = html.replace('id="first" data-block-type="image"', `data-note=it's id="first" data-block-type="image"`)
      .replace(`<img ${firstSrc}`, `<img data-note=it"s ${firstSrc}`);
    assert.ok(unquoted.includes(`<img data-note=it"s ${firstSrc}`));
    assert.deepEqual(checkExplainerHtml(unquoted).diagnostics, []);
    const swapped = html.replace(firstSrc, 'src="swapped"').replace(secondSrc, firstSrc).replace('src="swapped"', secondSrc);
    expectImageIssues(swapped, 'asset-content', ['first', 'second']);

    const manifestScript = scanHtml(html).scripts.find(script => script.attrs.id === 'explainer-manifest');
    const manifest = JSON.parse(manifestScript.text);
    delete manifest.assets.first;
    expectImageIssues(html.replace(manifestScript.text, json(manifest)), 'asset-binding', ['first']);
    const extra = html.replace(firstSrc + ' alt="first swatch">', firstSrc + ' alt="first swatch"><img ' + firstSrc + ' alt="extra">');
    expectImageIssues(extra, 'asset-content', ['first']);
    const noscriptExtra = html.replace(firstSrc + ' alt="first swatch">',
      firstSrc + ' alt="first swatch"><noscript><img ' + secondSrc + ' alt="noscript-extra"></noscript>');
    expectImageIssues(noscriptExtra, 'asset-content', ['first']);
    const authoredImageInsideOmittedTools = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div class="tools"><img ${firstSrc} alt="first swatch"></div>`);
    expectImageIssues(authoredImageInsideOmittedTools, 'asset-content', ['first']);
    const withFirstImage = markup => html.replace(`<img ${firstSrc} alt="first swatch">`, markup);
    const matchingPicture = withFirstImage(
      `<picture><source media="(min-width: 800px)" type="image/gif" sizes="(min-width: 900px) 40vw, 100vw" srcset="${urls[0]} 100w, ${urls[0]} 200w"><img ${firstSrc} srcset="${urls[0]} 1x, ${urls[0]} 2x" alt="first swatch"></picture>`);
    assert.notEqual(matchingPicture, html);
    assert.deepEqual(checkExplainerHtml(matchingPicture).diagnostics, []);
    const emptySrcsetFallback = withFirstImage(
      `<picture><source srcset="   "><img ${firstSrc} srcset="" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(emptySrcsetFallback).diagnostics, []);

    for (const candidate of [
      // A matching source alone cannot render the image.
      `<picture><source srcset="${urls[0]}"></picture>`,
      // Explicit 1x and width candidates may supersede src in browsers.
      `<img ${secondSrc} srcset="${urls[0]} 1x" alt="first swatch">`,
      `<img ${secondSrc} srcset="${urls[0]} 100w" alt="first swatch">`,
      `<img srcset="${urls[0]} 1x" alt="first swatch">`,
      `<img ${firstSrc} srcset="${urls[0]} 1x, ${urls[1]} 1x" alt="first swatch">`,
      `<img ${firstSrc} srcset="${urls[1]} invalid" alt="first swatch">`,
      `<div><picture><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture></div>`,
      `<picture><source srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`,
      `<picture><source media="not all" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`,
      `<picture><source type="image/unknown" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`,
    ]) {
      const tampered = withFirstImage(candidate);
      assert.notEqual(tampered, html, candidate);
      expectImageIssues(tampered, 'asset-content', ['first']);
    }
    const svgInteractiveForeignObjectDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<svg class="interactive" viewBox="0 0 16 16"><foreignObject width="16" height="16"><img ${firstSrc} alt="first swatch"></foreignObject></svg>`);
    expectImageIssues(svgInteractiveForeignObjectDroppedOnExport, 'asset-content', ['first']);
    const svgNoticeForeignObjectDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<svg data-archify-update-notice viewBox="0 0 16 16"><foreignObject width="16" height="16"><img ${firstSrc} alt="first swatch"></foreignObject></svg>`);
    expectImageIssues(svgNoticeForeignObjectDroppedOnExport, 'asset-content', ['first']);
    const svgScriptForeignObjectDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<svg viewBox="0 0 16 16"><script><foreignObject width="16" height="16"><img ${firstSrc} alt="first swatch"></foreignObject></script></svg>`);
    expectImageIssues(svgScriptForeignObjectDroppedOnExport, 'asset-content', ['first']);
    const nestedBoardSpacerImage = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div class="board-spacer"><img ${firstSrc} alt="first swatch"></div>`);
    assert.deepEqual(checkExplainerHtml(nestedBoardSpacerImage).diagnostics, []);
    const firstBlockRe = /<div class="block block-image" id="first" data-block-type="image">[\s\S]*?<\/div>/;
    const siblingUnclosedLi = html.replace(firstBlockRe,
      `<ul><li id="first" data-block-type="image">Caption<li id="other"><div><img ${firstSrc} alt="first swatch"></div></ul>`);
    assert.notEqual(siblingUnclosedLi, html);
    expectImageIssues(siblingUnclosedLi, 'asset-content', ['first']);
    const siblingUnclosedTd = html.replace(firstBlockRe,
      `<table><tr><td id="first" data-block-type="image">Caption<td id="other"><div><img ${firstSrc} alt="first swatch"></div></table>`);
    assert.notEqual(siblingUnclosedTd, html);
    expectImageIssues(siblingUnclosedTd, 'asset-content', ['first']);
    const fosterParentedTableDiv = html.replace(firstBlockRe,
      `<table id="first" data-block-type="image"><div><img ${firstSrc} alt="first swatch"></div></table>`);
    assert.notEqual(fosterParentedTableDiv, html);
    expectImageIssues(fosterParentedTableDiv, 'asset-content', ['first']);
    const siblingUnclosedOptgroup = html.replace(firstBlockRe,
      `<select><optgroup id="first" data-block-type="image"><option>One<optgroup id="other"><option><img ${firstSrc} alt="first swatch"></select>`);
    assert.notEqual(siblingUnclosedOptgroup, html);
    expectImageIssues(siblingUnclosedOptgroup, 'asset-content', ['first']);
    const selectOptionTextareaImage = html.replace(firstBlockRe,
      `<select><option id="first" data-block-type="image"><textarea>Note</textarea><img ${firstSrc} alt="first swatch"></option></select>`);
    assert.notEqual(selectOptionTextareaImage, html);
    assert.deepEqual(checkExplainerHtml(selectOptionTextareaImage).diagnostics, []);
    const selectOptionDatalistImage = html.replace(firstBlockRe,
      `<select><option id="first" data-block-type="image"><datalist><option>Hint</option></datalist><img ${firstSrc} alt="first swatch"></option></select>`);
    assert.notEqual(selectOptionDatalistImage, html);
    assert.deepEqual(checkExplainerHtml(selectOptionDatalistImage).diagnostics, []);
    const selectOptionSpanHrImage = html.replace(firstBlockRe,
      `<select><option id="first" data-block-type="image"><span><hr><img ${firstSrc} alt="first swatch"></span></option></select>`);
    assert.notEqual(selectOptionSpanHrImage, html);
    assert.deepEqual(checkExplainerHtml(selectOptionSpanHrImage).diagnostics, []);
    const selectOptionStrayCloseObjectImage = html.replace(firstBlockRe,
      `<select><option id="first" data-block-type="image"></object><img ${firstSrc} alt="first swatch"></option></select>`);
    assert.notEqual(selectOptionStrayCloseObjectImage, html);
    assert.deepEqual(checkExplainerHtml(selectOptionStrayCloseObjectImage).diagnostics, []);
    const largeFourMiBImage = html.replace('</main>',
      `<img src="data:image/png;base64,${'A'.repeat(4 * 1024 * 1024)}" alt="large-4mib"></main>`);
    assert.deepEqual(checkExplainerHtml(largeFourMiBImage).diagnostics, []);
    const largeFourMiBSrcset = html.replace('</main>',
      `<picture><source srcset="data:image/png;base64,${'A'.repeat(4 * 1024 * 1024)} 2x\n"><img src="${urls[0]}" srcset="data:image/png;base64,${'B'.repeat(4 * 1024 * 1024)} 1x" alt="large-4mib-srcset"></picture>\n<a href="#missing-after-srcset">bad</a></main>`);
    assert.ok(findExplainerMarkup(largeFourMiBSrcset));
    const srcsetMemDir = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-srcset-mem-'));
    try {
      const srcsetFile = path.join(srcsetMemDir, 'page.html');
      fs.writeFileSync(srcsetFile, largeFourMiBSrcset);
      const memProbe = [
        'import fs from "node:fs";',
        'import v8 from "node:v8";',
        'import { checkExplainerHtml, findExplainerMarkup } from "./archify/explainer/check.mjs";',
        'const html = fs.readFileSync(process.argv[1], "utf8");',
        'global.gc();',
        'const heapBefore = process.memoryUsage().heapUsed;',
        'if (!findExplainerMarkup(html)) process.exit(2);',
        'const res = checkExplainerHtml(html);',
        'if (!res.diagnostics.some(d => d.code === "explainer/unresolved-reference")) process.exit(3);',
        'const heapDelta = process.memoryUsage().heapUsed - heapBefore;',
        'const peakMalloced = v8.getHeapStatistics().peak_malloced_memory;',
        'process.stdout.write(JSON.stringify({ heapDelta, peakMalloced }));',
      ].join('\n');
      const memRun = spawnSync(
        process.execPath,
        ['--expose-gc', '--max-old-space-size=128', '--input-type=module', '-e', memProbe, srcsetFile],
        { cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 30000 },
      );
      assert.ifError(memRun.error);
      assert.equal(memRun.status, 0, memRun.stderr);
      const { heapDelta, peakMalloced } = JSON.parse(memRun.stdout);
      assert.ok(heapDelta < 64 * 1024 * 1024 && peakMalloced < 96 * 1024 * 1024, `Expected compacted 8 MiB srcset parse to stay bounded in isolated 128 MiB heap, got heapDelta=${heapDelta}, peakMalloced=${peakMalloced}`);
    } finally {
      fs.rmSync(srcsetMemDir, { recursive: true, force: true });
    }
    const srcsetLineIssue = checkExplainerHtml(largeFourMiBSrcset).diagnostics.find(d => d.code === 'explainer/unresolved-reference');
    assert.ok(srcsetLineIssue);
    const smallSrcsetLineHtml = html.replace('</main>',
      `<picture><source srcset="${urls[0]} 2x\n"><img src="${urls[0]}" srcset="${urls[0]} 1x" alt="small-srcset"></picture>\n<a href="#missing-after-srcset">bad</a></main>`);
    assert.equal(srcsetLineIssue.subject.line, checkExplainerHtml(smallSrcsetLineHtml).diagnostics.find(d => d.code === 'explainer/unresolved-reference').subject.line);
    const cloneSrcsetBudgetHtml = html.replace('</main>',
      `<select>${'<selectedcontent></selectedcontent>'.repeat(40)}<option><img src="${urls[0]}" srcset="data:image/png;base64,${'A'.repeat(512 * 1024)} 2x" alt="opt"></option></select></main>`);
    assert.ok(checkExplainerHtml(cloneSrcsetBudgetHtml).diagnostics.some(d => d.code === 'explainer/dom-budget'));
    const encodedPlaceholderSpoof = html.replace(`<img ${secondSrc} alt="second swatch">`,
      `<p>${'pad '.repeat(9000)}</p><img src="data:image/png;base64,${'A'.repeat(300)}" alt="big"><img src="&#97;rchifyref0zi0" alt="spoof">`);
    assert.ok(checkExplainerHtml(encodedPlaceholderSpoof).diagnostics.some(d => d.code === 'explainer/external-image'));
    const deepLightDom = html.replace('</main>',
      `${'<div>'.repeat(9000)}${'</div>'.repeat(9000)}</main>`);
    assert.deepEqual(checkExplainerHtml(deepLightDom).diagnostics, []);
    const encodedSrcsetPlaceholderSpoof = html.replace(`<img ${secondSrc} alt="second swatch">`,
      `<p>${'pad '.repeat(9000)}</p><img src="${urls[0]}" srcset="data:image/png;base64,${'A'.repeat(300)} 1x&amp;x" alt="big-srcset"><img src="${urls[0]}" srcset="&#97;rchifyref0zu0 1x" alt="spoof-srcset">`);
    assert.ok(checkExplainerHtml(encodedSrcsetPlaceholderSpoof).diagnostics.some(d => d.code === 'explainer/external-image'));
    const singleLongDataUrlWithCrAndSecondCandidatePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="${urls[0]} 1x,\r\n${urls[1]} 2x"><img ${firstSrc} alt="first swatch"></picture><!--${'p'.repeat(512)}-->`);
    expectImageIssues(singleLongDataUrlWithCrAndSecondCandidatePic, 'asset-content', ['first']);
    const singleLongDataUrlWithEntityAndSecondCandidatePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="data:image/png;base64,${'A'.repeat(260)} 1x, ${urls[1]} 2x, data:image/png&#59;base64,iVBORw0KGgo= 3x"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(singleLongDataUrlWithEntityAndSecondCandidatePic, 'asset-content', ['first']);
    const replacedSelectedContentExternalScript = html.replace('</main>',
      '<select><selectedcontent><script src="https://example.com/evil.js"></script></selectedcontent><option>Safe</option></select></main>');
    assert.ok(checkExplainerHtml(replacedSelectedContentExternalScript).diagnostics.some(d => d.code === 'explainer/external-runtime'));
    const sameAttrEntitySpoofSrcset = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<p>${'pad '.repeat(9000)}</p><picture><source srcset="data:image/png;base64,${'A'.repeat(300)} 1x, &#97;rchifyref0zu0 2x"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.ok(checkExplainerHtml(sameAttrEntitySpoofSrcset).diagnostics.some(d => d.code === 'explainer/external-image'));
    const outDoc = {
      schema_version: 1, diagram_type: 'explainer', meta: { id: 'swatches', title: 'Palette samples', output: 'page.html' },
      answer: { summary: 'The two samples document palette colors.' },
      panels: [{ id: 'palette', title: 'Palette', blocks }], sources: [],
    };
    const outPrep = await prepareExplainer(JSON.stringify(outDoc), { inputPath: path.join(dir, 'page.json'), output: 'page.html' });
    const htmlWithDeclaredOutput = renderExplainer(outPrep.document, { ...outPrep, preparedBundle: outPrep });
    assert.deepEqual(checkRenderOutputHtml(htmlWithDeclaredOutput).diagnostics, []);
    const declaredPageValidTargetHtml = htmlWithDeclaredOutput.replace('</main>',
      '<svg viewBox="0 0 10 10"><defs><rect id="glyph"/></defs><use href="page.html#glyph"/></svg></main>');
    assert.deepEqual(checkRenderOutputHtml(declaredPageValidTargetHtml).diagnostics, []);
    const declaredPageMissingTargetHtml = declaredPageValidTargetHtml.replace('page.html#glyph', 'page.html#missing');
    assert.deepEqual(checkRenderOutputHtml(declaredPageMissingTargetHtml).diagnostics.map(d => d.code), ['explainer/unresolved-reference']);
    assert.deepEqual(checkRenderOutputHtml(declaredPageValidTargetHtml.replace('page.html#glyph', 'other.html#glyph')).diagnostics.map(d => d.code),
      ['explainer/unresolved-reference']);
    const encodedOutput = 'page@#%20name.html';
    const encodedOutputPrep = await prepareExplainer(JSON.stringify(outDoc), { inputPath: path.join(dir, 'page.json'), output: encodedOutput });
    const htmlWithEncodedOutput = renderExplainer(encodedOutputPrep.document, { ...encodedOutputPrep, preparedBundle: encodedOutputPrep });
    const encodedPageValidTargetHtml = htmlWithEncodedOutput.replace('</main>',
      '<svg viewBox="0 0 10 10"><defs><rect id="glyph"/></defs><use href="page@%23%2520name.html#glyph"/></svg></main>');
    const encodedPageMissingTargetHtml = encodedPageValidTargetHtml.replace('page@%23%2520name.html#glyph', 'page@%23%2520name.html#missing');
    for (const file of ['<stdin>', path.join(dir, encodedOutput)]) {
      assert.deepEqual(checkRenderOutputHtml(encodedPageValidTargetHtml, { file }).diagnostics, []);
      assert.deepEqual(checkRenderOutputHtml(encodedPageMissingTargetHtml, { file }).diagnostics.map(d => d.code), ['explainer/unresolved-reference']);
    }
    const differentEncodedPageUseHtml = encodedPageValidTargetHtml.replace('page@%23%2520name.html#glyph', 'page@%23%20name.html#glyph');
    assert.deepEqual(checkRenderOutputHtml(differentEncodedPageUseHtml, { file: '<stdin>' }).diagnostics.map(d => d.code),
      ['explainer/unresolved-reference']);
    const cspBlockedBaseHtml = html
      .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="base-uri \'none\'"><base href="https://example.com/other/">')
      .replace('</main>', '<a href="#missing-local">Jump</a><svg viewBox="0 0 10 10"><use href="#missing-glyph"/></svg></main>');
    assert.deepEqual(checkExplainerHtml(cspBlockedBaseHtml).diagnostics.map(d => d.code),
      ['explainer/unresolved-reference', 'explainer/unresolved-reference']);
    const invalidFirstBaseIgnoresSecondBaseHtml = html
      .replace('<head>', '<head><base href="javascript:void(0)"><base href="https://example.com/other/">')
      .replace('</main>', '<a href="#missing-after-two-bases">Jump</a></main>');
    assert.ok(checkExplainerHtml(invalidFirstBaseIgnoresSecondBaseHtml).diagnostics.some(d => d.code === 'explainer/unresolved-reference'));
    const baseBeforeCspMetaRemainsFrozenHtml = html
      .replace('<head>', '<head><base href="https://example.com/other/"><meta http-equiv="Content-Security-Policy" content="base-uri \'none\'">')
      .replace('</main>', '<a href="#external-base-section">Jump</a></main>');
    assert.deepEqual(checkExplainerHtml(baseBeforeCspMetaRemainsFrozenHtml).diagnostics, []);
    const tamperedReaderWordsMarkupHtml = html.replace(
      /(<script type="application\/json" id="explainer-reader-words">)([\s\S]*?)(<\/script>)/,
      (_, open, body, close) => {
        const parsedWords = JSON.parse(body);
        parsedWords.ask = '<img src=x onerror=alert(1)>';
        return `${open}${json(parsedWords)}${close}`;
      },
    );
    assert.ok(checkExplainerHtml(tamperedReaderWordsMarkupHtml).diagnostics.some(d => d.code === 'explainer/reader-words'));
    const missingReaderWordsWithPackagedReaderHtml = html.replace(
      /<script type="application\/json" id="explainer-reader-words">[\s\S]*?<\/script>/,
      '',
    );
    assert.ok(checkExplainerHtml(missingReaderWordsWithPackagedReaderHtml).diagnostics.some(d => d.code === 'explainer/payload'));
    const quoteAttrBreakoutReaderWordsHtml = html.replace(
      /(<script type="application\/json" id="explainer-reader-words">)([\s\S]*?)(<\/script>)/,
      (_, open, body, close) => {
        const parsedWords = JSON.parse(body);
        parsedWords.askCancel = '" autofocus onfocus="alert(1)';
        return `${open}${json(parsedWords)}${close}`;
      },
    );
    assert.ok(checkExplainerHtml(quoteAttrBreakoutReaderWordsHtml).diagnostics.some(d => d.code === 'explainer/reader-words'));
    const replaceMessages = transform => html.replace(
      /(<script type="application\/json" id="explainer-reader-words">)([\s\S]*?)(<\/script>)/,
      (_, open, body, close) => {
        const words = JSON.parse(body);
        words.messages = transform(words.messages);
        return `${open}${json(words)}${close}`;
      },
    );
    for (const changed of [replaceMessages(()=>undefined), replaceMessages(messages=>({...messages,draftConflict:'Modified label'}))]) {
      assert.ok(checkExplainerHtml(changed).diagnostics.some(d => d.code === 'explainer/reader-words'));
    }
    const legacyInterpolatingModifiedWordsHtml = html
      .replace(
        /<script id="explainer-reader">[\s\S]*?<\/script>/,
        '<script>const words = JSON.parse(document.getElementById("explainer-reader-words").textContent); const d = document.createElement("div"); d.innerHTML = words.ask;</script>',
      )
      .replace(
        /(<script type="application\/json" id="explainer-reader-words">)([\s\S]*?)(<\/script>)/,
        (_, open, body, close) => {
          const parsedWords = JSON.parse(body);
          parsedWords.ask = 'Modified label';
          return `${open}${json(parsedWords)}${close}`;
        },
      );
    assert.ok(checkExplainerHtml(legacyInterpolatingModifiedWordsHtml).diagnostics.some(d => d.code === 'explainer/reader-words'));
    const preparedScript = scanHtml(html).scripts.find(script => script.attrs.id === 'archify-explainer-prepared');
    const origJsonParse = JSON.parse;
    let prepParseCountFile = 0;
    let prepParseCountMem = 0;
    JSON.parse = function countedParse(str, ...rest) {
      if (str === preparedScript.text) prepParseCountFile += 1;
      return origJsonParse.call(this, str, ...rest);
    };
    try {
      assert.deepEqual(checkExplainerHtml(html, { file: '/tmp/page.html' }).diagnostics, []);
    } finally {
      JSON.parse = origJsonParse;
    }
    JSON.parse = function countedParseMem(str, ...rest) {
      if (str === preparedScript.text) prepParseCountMem += 1;
      return origJsonParse.call(this, str, ...rest);
    };
    try {
      assert.deepEqual(checkExplainerHtml(html).diagnostics, []);
    } finally {
      JSON.parse = origJsonParse;
    }
    assert.equal(prepParseCountFile, 1, `Expected prepared payload JSON.parse once with explicit file, got ${prepParseCountFile}`);
    assert.equal(prepParseCountMem, 1, `Expected prepared payload JSON.parse once in memory, got ${prepParseCountMem}`);
    const damagedBundle = unpackPageBundle(JSON.parse(preparedScript.text));
    damagedBundle.document.panels[0].blocks = 'damaged';
    const damagedHtml = html.replace(preparedScript.text, json(damagedBundle));
    const damagedReceipt = checkExplainerHtml(damagedHtml);
    assert.equal(damagedReceipt.ok, false);
    assert.ok(damagedReceipt.diagnostics.length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('scanner ignores markup inside raw JSON and gives actionable HTML positions',()=>{
 const html=fixture().replace('Explanation</p>','Explanation</p>\n<a href="#missing">bad</a>');const diagnostic=checkExplainerHtml(html).diagnostics.find(d=>d.code==='explainer/unresolved-reference');assert.equal(diagnostic.subject.line,2);assert.equal(diagnostic.subject.component,'reference');assert.ok(diagnostic.evidence.reason&&diagnostic.evidence.example);
 const noscriptHtml=fixture().replace('</main>','<noscript><a href="#missing-noscript">Fallback</a></noscript></main>');
 assert.ok(checkExplainerHtml(noscriptHtml).diagnostics.some(d=>d.code==='explainer/unresolved-reference'&&d.message.includes('#missing-noscript')));
 const closedNoscriptBeforePayloads=fixture().replace('<script id="archify-explainer-prepared"','<noscript>Static reading mode</noscript><script id="archify-explainer-prepared"');
 assert.equal(checkExplainerHtml(closedNoscriptBeforePayloads).ok,true);
 const truncatedClosingScript=fixture().replace(/<\/script><\/body><\/html>$/,'</script');
 const truncatedReceipt=checkExplainerHtml(truncatedClosingScript);
 assert.equal(truncatedReceipt.ok,false);
 assert.ok(truncatedReceipt.diagnostics.some(d=>d.code==='explainer/payload-json'));
 const eofUnclosedScript=fixture().replace(/<\/script><\/body><\/html>$/,'');
 assert.equal(checkExplainerHtml(eofUnclosedScript).ok,true);
 const eofUnclosedLargeScript=fixture().replace('</main>',`<p>${'pad '.repeat(9000)}</p></main>`).replace(/<\/script><\/body><\/html>$/,'');
 assert.equal(checkExplainerHtml(eofUnclosedLargeScript).ok,true);
 const framesetExplainer='<frameset><style><html data-archify-artifact="explainer"></style></frameset><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg>';
 const framesetDispatch=checkRenderOutputHtml(framesetExplainer);
 assert.equal(framesetDispatch.family,'explainer');
 assert.equal(framesetDispatch.ok,false);
 const inertExternal=fixture().replace('</main>','<div><template><img src="missing-photo.png"></template></div></main>');
 assert.equal(checkExplainerHtml(inertExternal).ok,true);
 const noscriptLocalAnchor=fixture().replace('</main>','<noscript><p id="fb">Fallback</p><a href="#fb">Jump</a></noscript></main>');
 assert.equal(checkExplainerHtml(noscriptLocalAnchor).ok,true);
 const noscriptDupId=fixture().replace('</main>','<noscript><p id="fb">1</p><p id="fb">2</p></noscript></main>');
 assert.ok(checkExplainerHtml(noscriptDupId).diagnostics.some(d=>d.code==='explainer/duplicate-id'));
 const scriptAnchorToNoscript=fixture().replace('</main>','<a href="#fb">Outside</a><noscript><p id="fb">Fallback</p></noscript></main>');
 assert.ok(checkExplainerHtml(scriptAnchorToNoscript).diagnostics.some(d=>d.code==='explainer/unresolved-reference'));
 const distinctStarEntities=fixture().replace('</main>','<span id="&star;">A</span><span id="⋆">B</span></main>');
 assert.equal(checkExplainerHtml(distinctStarEntities).ok,true);
 const nativeWithSelector='<!doctype html><html><body><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><script>const q = \'[data-archify-artifact="explainer"]\';</script></body></html>';
 assert.equal(isExplainerHtml(nativeWithSelector),false);
 assert.equal(findExplainerMarkup(nativeWithSelector),null);
 const validBase=fixture();
 const reusedMarkup=findExplainerMarkup(validBase);
 assert.equal(checkExplainerHtml(validBase,{markup:reusedMarkup}).ok,true);
 assert.equal(checkExplainerHtml(validBase,{markup:reusedMarkup}).ok,true);
 assert.equal(checkExplainerHtml('no markup',{markup:reusedMarkup}).ok,false);
 const optionSpanLink=fixture().replace('</main>','<select><option><span id="choice-label">Choice</span></option></select><a href="#choice-label">Pick</a></main>');
 assert.equal(checkExplainerHtml(optionSpanLink).ok,true);
 const selectedContentDupId=fixture().replace('</main>','<select><selectedcontent></selectedcontent><option><span id="choice">One</span></option></select></main>');
 assert.ok(checkExplainerHtml(selectedContentDupId).diagnostics.some(d=>d.code==='explainer/duplicate-id'&&d.message.includes('choice')));
 const selectedContentReplacedInit=fixture().replace('</main>','<select><selectedcontent><span id="replaced-init">Init</span></selectedcontent><option><span>One</span></option></select><a href="#replaced-init">Gone</a></main>');
 assert.ok(checkExplainerHtml(selectedContentReplacedInit).diagnostics.some(d=>d.code==='explainer/unresolved-reference'&&d.message.includes('#replaced-init')));
 const selectedContentMultiple=fixture().replace('</main>','<select multiple><selectedcontent></selectedcontent><option selected><span id="multi-choice">One</span></option></select></main>');
 assert.equal(checkExplainerHtml(selectedContentMultiple).ok,true);
 const selectedContentPlusSize=fixture().replace('</main>','<select size="+2"><selectedcontent><span id="plus-init">Init</span></selectedcontent><option><span id="plus-opt">One</span></option></select><a href="#plus-init">Keep</a></main>');
 assert.equal(checkExplainerHtml(selectedContentPlusSize).ok,true);
 const selectedContentAfterOption=fixture().replace('</main>','<select><option>A</option><selectedcontent><span id="after-opt-init">Init</span></selectedcontent></select><a href="#after-opt-init">Retained</a></main>');
 assert.equal(checkExplainerHtml(selectedContentAfterOption).ok,true);
 const nestedOptgroupExcluded=fixture().replace('</main>','<select><selectedcontent></selectedcontent><optgroup><div><optgroup><option selected><span id="nested-og-id">Only</span></option></optgroup></div></optgroup></select></main>');
 assert.equal(checkExplainerHtml(nestedOptgroupExcluded).ok,true);
 const nestedSelectInsideOption=fixture().replace('</main>','<select><option><table><tr><td><select><selectedcontent></selectedcontent><option><span id="inner-choice">One</span></option></select></td></tr></table></option></select></main>');
 assert.equal(checkExplainerHtml(nestedSelectInsideOption).ok,true);
 const nestedSelectInsideSelectTable=fixture().replace('</main>','<select><table><tr><td><select><selectedcontent><span id="nested-sel-fb">Init</span></selectedcontent><option selected><span id="nested-sel-opt">One</span></option></select></td></tr></table></select><a href="#nested-sel-fb">Keep</a></main>');
 assert.equal(checkExplainerHtml(nestedSelectInsideSelectTable).ok,true);
 const selectReconstructedBoldDup=fixture().replace('</main>','<select><option><b id="reconstructed-choice">One</select>Caption</main>');
 assert.ok(checkExplainerHtml(selectReconstructedBoldDup).diagnostics.some(d=>d.code==='explainer/duplicate-id'&&d.message.includes('reconstructed-choice')));
 const svgCdataPayloadHtml=fixture().replace(
   /(<script[^>]*id="explainer-manifest"[^>]*>)([\s\S]*?)(<\/script>)/,
   (_,open,body,close)=>`<svg width="0" height="0">${open}<![CDATA[${body}]]>${close}</svg>`,
 );
 const svgCdataCodes=checkExplainerHtml(svgCdataPayloadHtml).diagnostics.map(d=>d.code);
 assert.ok(svgCdataCodes.includes('explainer/payload-escaping'));
 assert.ok(!svgCdataCodes.includes('explainer/payload-json'));
 const headTemplateFramesetAfterBody='<!doctype html><head><template></template></head><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><frameset></frameset><script id="archify-explainer-prepared" type="application/json">{}</script>';
 assert.equal(findExplainerMarkup(headTemplateFramesetAfterBody),null);
 const headTemplateFramesetReceipt=checkRenderOutputHtml(headTemplateFramesetAfterBody);
 assert.equal(headTemplateFramesetReceipt.family,undefined);
 assert.deepEqual(headTemplateFramesetReceipt.checks.find(c=>c.name==='single_svg').details,['found 0 <svg> block(s)']);
 const headTemplateFramesetAfterExplicitBody=headTemplateFramesetAfterBody.replace('</head>','</head><body>');
 assert.equal(checkRenderOutputHtml(headTemplateFramesetAfterExplicitBody).family,'explainer');
 const tableFosteredSelectHiddenInput=fixture().replace('</main>','<table><select><selectedcontent></selectedcontent><input type="hidden"><option><span id="foster-hidden-dup">One</span></option></select></table></main>');
 assert.ok(checkExplainerHtml(tableFosteredSelectHiddenInput).diagnostics.some(d=>d.code==='explainer/duplicate-id'&&d.message.includes('foster-hidden-dup')));
 const overflowSelectSizeDup=fixture().replace('</main>','<select size="4294967296"><selectedcontent></selectedcontent><option><span id="overflow-size-dup">One</span></option></select></main>');
 assert.ok(checkExplainerHtml(overflowSelectSizeDup).diagnostics.some(d=>d.code==='explainer/duplicate-id'&&d.message.includes('overflow-size-dup')));
 const replacedFallbackOptionTwoTargets=fixture().replace('</main>','<select><selectedcontent><option><span id="replaced-opt-id">Init</span></option></selectedcontent><selectedcontent></selectedcontent><option>Real</option></select></main>');
 assert.equal(checkExplainerHtml(replacedFallbackOptionTwoTargets).ok,true);
 const deselectedDisabledBeforeDetachedSelected=fixture().replace('</main>','<select><option selected disabled><b id="disabled-prior-choice">One</b></option><selectedcontent><option selected>Two</option></selectedcontent></select></main>');
 assert.equal(checkExplainerHtml(deselectedDisabledBeforeDetachedSelected).ok,true);
 const impliedEndTagBeforeSecondOption=fixture().replace('</main>','<select><selectedcontent></selectedcontent><option><p id="first-opt-p">One<option selected>Two</select></main>');
 assert.equal(checkExplainerHtml(impliedEndTagBeforeSecondOption).ok,true);
 const measureSelectScaling = count => {
   const html = fixture().replace('</main>', [
     `<select>${'<selectedcontent><span>Init</span></selectedcontent>'.repeat(count)}${'<option selected>Pick</option>'.repeat(count)}</select>`,
     `<select>${'<option selected>Pick</option>'.repeat(count)}<selectedcontent></selectedcontent></select>`,
     `<select><selectedcontent>${'<div>'.repeat(count)}Fallback${'</div>'.repeat(count)}</selectedcontent><option>One</option></select>`,
   ].join('') + '</main>');
   const start = performance.now();
   for (let trial = 0; trial < 3; trial += 1) {
     assert.equal(checkExplainerHtml(html).ok, true);
   }
   return performance.now() - start;
 };
 measureSelectScaling(125);
 const selectSmall = measureSelectScaling(250);
 const selectLarge = measureSelectScaling(1000);
 assert.ok(selectLarge < selectSmall * 8 + 125, `4× select input took ${selectLarge.toFixed(1)} ms vs ${selectSmall.toFixed(1)} ms`);
 const replacedSelectedContentNative='<select><selectedcontent><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><script id="archify-explainer-prepared" type="application/json">{}</script></selectedcontent><option>Text only</option></select>';
 const replacedNativeReceipt=checkRenderOutputHtml(replacedSelectedContentNative);
 assert.equal(replacedNativeReceipt.ok,false);
 assert.deepEqual(replacedNativeReceipt.checks.find(c=>c.name==='single_svg').details,['found 0 <svg> block(s)']);
 const svgTitleUnclosedDivExplainer='<svg viewBox="0 0 240 154"><title><div></title><html data-archify-artifact="explainer"></svg>';
 const svgTitleDispatch=checkRenderOutputHtml(svgTitleUnclosedDivExplainer);
 assert.equal(svgTitleDispatch.family,'explainer');
 assert.equal(svgTitleDispatch.ok,false);
 const commentUnclosedQuoteExplainer='<!-- <script data-note=\' -->\n<!doctype html><html data-archify-artifact="explainer"><body><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg></body></html>';
 const commentQuoteDispatch=checkRenderOutputHtml(commentUnclosedQuoteExplainer);
 assert.equal(commentQuoteDispatch.family,'explainer');
 assert.equal(commentQuoteDispatch.ok,false);
 const cloneBudgetHtml=fixture().replace('</main>',`<select>${'<selectedcontent></selectedcontent>'.repeat(101)}<option>${'<span>x</span>'.repeat(1000)}</option></select><select><selectedcontent></selectedcontent><option><span id="late-dup">D</span></option></select></main>`);
 const cloneBudgetReceipt=checkExplainerHtml(cloneBudgetHtml);
 assert.equal(cloneBudgetReceipt.ok,false);
 assert.ok(cloneBudgetReceipt.diagnostics.some(d=>d.code==='explainer/dom-budget'));
 const cloneCommentBudgetHtml=fixture().replace('</main>',`<select>${'<selectedcontent></selectedcontent>'.repeat(101)}<option>${'<!--c-->'.repeat(1000)}</option></select></main>`);
 assert.ok(checkExplainerHtml(cloneCommentBudgetHtml).diagnostics.some(d=>d.code==='explainer/dom-budget'));
 const cloneTextBytesBudgetHtml=fixture().replace('</main>',`<select>${'<selectedcontent></selectedcontent>'.repeat(40)}<option>${'A'.repeat(512 * 1024)}</option></select></main>`);
 assert.ok(checkExplainerHtml(cloneTextBytesBudgetHtml).diagnostics.some(d=>d.code==='explainer/dom-budget'));
 const cloneCompactedScriptHtml=fixture().replace('</main>',`<select>${'<selectedcontent></selectedcontent>'.repeat(40)}<option><script type="application/json">"${'A'.repeat(512 * 1024)}"</script></option></select></main>`);
 assert.ok(checkExplainerHtml(cloneCompactedScriptHtml).diagnostics.some(d=>d.code==='explainer/dom-budget'));
 const cloneMultibyteBudgetHtml=fixture().replace('</main>',`<select>${'<selectedcontent></selectedcontent>'.repeat(90)}<option>${'中'.repeat(131072)}</option></select></main>`);
 assert.ok(checkExplainerHtml(cloneMultibyteBudgetHtml).diagnostics.some(d=>d.code==='explainer/dom-budget'));
 const smallCrHtml=fixture().replace('</main>','<script type="application/json">{"cr":"1"}\r\r\r</script>\n<a href="#missing-cr">bad</a></main>');
 const largeCrHtml=fixture().replace('</main>',`<script type="application/json">{"pad":"${'x'.repeat(34000)}"}\r\r\r</script>\n<a href="#missing-cr">bad</a></main>`);
 assert.equal(
   checkExplainerHtml(largeCrHtml).diagnostics.find(d=>d.code==='explainer/unresolved-reference').subject.line,
   checkExplainerHtml(smallCrHtml).diagnostics.find(d=>d.code==='explainer/unresolved-reference').subject.line,
 );
 const oversizedExplainerChildHtml=`<!doctype html><html data-archify-artifact="explainer">${' '.repeat(16 * 1024 * 1024 + 64)}</html>`;
 const oversizedChild={html:oversizedExplainerChildHtml,sha256:hash(oversizedExplainerChildHtml),bytes:Buffer.byteLength(oversizedExplainerChildHtml)};
 const oversizedReceipt=checkExplainerHtml(fixture({children:{huge:oversizedChild}}));
 assert.equal(oversizedReceipt.ok,false);
 assert.deepEqual(oversizedReceipt.diagnostics.map(d=>d.code),['explainer/native-check']);
 assert.match(oversizedReceipt.diagnostics[0].message,/16777216-byte check limit/);
 assert.match(oversizedReceipt.diagnostics[0].message,new RegExp(String(oversizedChild.bytes)));
 assert.deepEqual(checkExplainerHtml(fixture({children:{huge:oversizedChild}}),{checkNative:false}).diagnostics.map(d=>d.code),['explainer/native-family']);
 const largeValidNativeHtml=`<!doctype html><html><body><svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><!--${'x'.repeat(16 * 1024 * 1024 + 64)}--></body></html>`;
 const largeValidChild={html:largeValidNativeHtml,sha256:hash(largeValidNativeHtml),bytes:Buffer.byteLength(largeValidNativeHtml)};
 assert.equal(checkExplainerHtml(fixture({children:{huge:largeValidChild}}),{checkNative:false}).ok,true);
 const longDataUrlId=`data:image/png;base64,${'A'.repeat(300)}`;
 const imgWithDataUrlId=fixture().replace('</main>',`<p>${'pad '.repeat(9000)}</p><img id="${longDataUrlId}" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><a href="#${longDataUrlId}">Self</a></main>`);
 assert.equal(checkExplainerHtml(imgWithDataUrlId).ok,true);
 const prefixRunHtml=fixture().replace('</main>',`${'<select><option>x</option></select>'.repeat(50)}<p>archifyref${'0'.repeat(5000)}z</p></main>`);
 assert.equal(checkExplainerHtml(prefixRunHtml).ok,true);
 const multilineImgSrcHtml=`${fixture().replace('</main>',`<p>${'pad '.repeat(9000)}</p><img src\n=\n"data:image/gif;base64,${'A'.repeat(300)}">\n<a href="#missing-after-img">bad</a></main>`)}`;
 const multilineImgIssue=checkExplainerHtml(multilineImgSrcHtml).diagnostics.find(d=>d.code==='explainer/unresolved-reference');
 assert.equal(multilineImgIssue.subject.line,4);
 const mathAnnotationNamedSlash='<svg viewBox="0 0 240 154"><rect width="10" height="10"/></svg><math><annotation-xml encoding="text&sol;html"><script id="archify-explainer-prepared" type="application/json">{}</script></annotation-xml></math>';
 const mathDispatch=checkRenderOutputHtml(mathAnnotationNamedSlash);
 assert.equal(mathDispatch.family,'explainer');
 assert.equal(mathDispatch.ok,false);
 const manyScripts=fixture().replace('</main>',`${`<script type="application/json">{"pad":"${'x'.repeat(300)}"}</script>`.repeat(500)}</main>`);
 const origIdx=String.prototype.indexOf;
 let nlChars=0;
 String.prototype.indexOf=function(s,p){
   const res=origIdx.call(this,s,p);
   if(s==='\n')nlChars+=(res===-1?this.length:res+1)-Math.max(0,p??0);
   return res;
 };
 try{assert.equal(checkExplainerHtml(manyScripts).ok,true);}finally{String.prototype.indexOf=origIdx;}
 assert.ok(nlChars<=manyScripts.length*4,`expected linear newline scan cost, scanned ${nlChars} chars for ${manyScripts.length}-char input`);
 const scanned=scanHtml('<script type="application/json">{"text":"<div id=\"fake\">"}</script><p id="real">real</p>');assert.deepEqual(scanned.elements.filter(e=>e.attrs.id).map(e=>e.attrs.id),['real']);
});

test('scanner preserves element and script positions across raw text and comments', () => {
  const style = '<style>\ntext{fill:red}\n</style>';
  const scriptText = '\n{"content":"<p>not an element</p>"}\n';
  const script = `<script type="application/json">${scriptText}</script>`;
  const comment = '<!--\n<div id="ignored">\n-->';
  const html = ['<!doctype html>', style, script, comment, '<p id="last">Text</p>',
    '<a href="#last">Link</a>'].join('\n');
  const elements = [
    { tag: 'style', attrs: {}, line: 2, index: html.indexOf(style) },
    { tag: 'script', attrs: { type: 'application/json' }, line: 5, index: html.indexOf(script) },
    { tag: 'p', attrs: { id: 'last' }, line: 11, index: html.indexOf('<p id="last">') },
    { tag: 'a', attrs: { href: '#last' }, line: 12, index: html.indexOf('<a href="#last">') },
  ];
  assert.deepEqual(scanHtml(html), { elements, scripts: [{ ...elements[1], text: scriptText }] });
});

test('scanner does not repeat newline searches for elements on the same line', () => {
  const count = 4000;
  const tag = '<path d="M0 0H16V16H0Z" fill="none"/>';
  const html = `${tag.repeat(count)}\n<p id="after">ok</p>`;
  const elements = [
    ...Array.from({ length: count }, (_, i) => ({
      tag: 'path', attrs: { d: 'M0 0H16V16H0Z', fill: 'none' }, line: 1, index: i * tag.length,
    })),
    { tag: 'p', attrs: { id: 'after' }, line: 2, index: count * tag.length + 1 },
  ];
  const originalIndexOf = String.prototype.indexOf;
  let newlineSearches = 0;
  String.prototype.indexOf = function countedIndexOf(searchString, position) {
    if (searchString === '\n') newlineSearches += 1;
    return originalIndexOf.call(this, searchString, position);
  };
  let scanned;
  try {
    scanned = scanHtml(html);
  } finally {
    String.prototype.indexOf = originalIndexOf;
  }
  assert.deepEqual(scanned, { elements, scripts: [] });
  assert.equal(newlineSearches, 2);
});

for (const valid of [true, false]) {
 test(`large explainer receipt flushes through a pipe (${valid ? 'success' : 'failure'})`,()=>{
  const native=fs.readFileSync(new URL('../examples/erd-orders-rendered.html',import.meta.url),'utf8');
  const child={html:native,sha256:hash(native),bytes:Buffer.byteLength(native)};
  const children=Object.fromEntries(Array.from({length:20},(_,i)=>[`diagram-${i}`,child]));
  let html=fixture({children});
  if (!valid) html=html.replace('</main>','<a href="#missing">Missing</a></main>');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'explainer-flush-'));
  try {
   const file=path.join(dir,'page.html');fs.writeFileSync(file,html);
   const run=spawnSync(process.execPath,['archify/scripts/check-render-output.mjs',file],{encoding:'utf8',maxBuffer:4*1024*1024,timeout:30000});
   assert.ifError(run.error);
   assert.equal(run.status,valid?0:1,run.stderr);
   const receipt=JSON.parse(run.stdout); // Reject truncated JSON or a second receipt.
   assert.ok(Buffer.byteLength(run.stdout)>65536,'exercise a receipt larger than a pipe buffer');
   assert.equal(receipt.ok,valid);
   assert.equal(receipt.family,'explainer');
   assert.equal(receipt.composition.nativeDiagrams.length,20);
   assert.ok(receipt.composition.nativeDiagrams.every(c=>c.receipt.ok&&c.receipt.artifact.sha256===child.sha256));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
 });
}
