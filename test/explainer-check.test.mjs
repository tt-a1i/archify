import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import { parse } from 'parse5';
import { injectUpdateNotice } from '../archify/bin/update-notice.mjs';
import {checkExplainerHtml,findExplainerMarkup,isExplainerHtml,scanHtml} from '../archify/explainer/check.mjs';
import {checkRenderOutputHtml} from '../archify/scripts/check-render-output.mjs';
import {computeExplainerRevision} from '../archify/explainer/revision.mjs';
import {EXPLAINER_PACKAGED_READER_JS, packPageBundle, unpackPageBundle} from '../archify/explainer/page-bundle.mjs';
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
    const shadowExtra = html.replace(firstSrc + ' alt="first swatch">',
      firstSrc + ' alt="first swatch"><div><template shadowrootmode="open"><img ' + secondSrc + ' alt="shadow-extra"></template></div>');
    expectImageIssues(shadowExtra, 'asset-content', ['first']);
    const slotFallbackReplacedBySpan = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><slot><img ${firstSrc} alt="first swatch"></slot></template><span>Placeholder</span></div>`);
    expectImageIssues(slotFallbackReplacedBySpan, 'asset-content', ['first']);
    const slotFallbackReplacedByText = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><slot><img ${firstSrc} alt="first swatch"></slot></template>Placeholder</div>`);
    expectImageIssues(slotFallbackReplacedByText, 'asset-content', ['first']);
    const unslottedLightImage = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><p>Caption</p></template><img ${firstSrc} alt="first swatch"></div>`);
    expectImageIssues(unslottedLightImage, 'asset-content', ['first']);
    const slotFilledWithFrozenImage = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><slot><img ${secondSrc} alt="fallback"></slot></template><img ${firstSrc} alt="first swatch"></div>`);
    assert.deepEqual(checkExplainerHtml(slotFilledWithFrozenImage).diagnostics, []);
    const emptySlotRendersFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><slot><img ${firstSrc} alt="first swatch"></slot></template></div>`);
    assert.deepEqual(checkExplainerHtml(emptySlotRendersFallback).diagnostics, []);
    const ignoredDeclarativeManualAttrSlotsChild = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open" shadowrootslotassignment="manual"><slot><img ${firstSrc} alt="first swatch"></slot></template><span>Slotted</span></div>`);
    expectImageIssues(ignoredDeclarativeManualAttrSlotsChild, 'asset-content', ['first']);
    const entityNamedSlot = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><slot name="cover&ndash;art&star;&cdot;"></slot></template><img slot="cover–art☆ċ" ${firstSrc} alt="first swatch"></div>`);
    assert.deepEqual(checkExplainerHtml(entityNamedSlot).diagnostics, []);
    const closedShadowOnlyImage = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="closed"><slot><img ${firstSrc} alt="first swatch"></slot></template></div>`);
    expectImageIssues(closedShadowOnlyImage, 'asset-content', ['first']);
    const closedShadowSlottedLightImage = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="closed"><slot></slot></template><img ${firstSrc} alt="first swatch"></div>`);
    assert.deepEqual(checkExplainerHtml(closedShadowSlottedLightImage).diagnostics, []);
    const closedShadowUnassignedSecondImage = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="closed"><slot name="pick"></slot></template><img slot="pick" ${firstSrc} alt="first swatch"><img ${secondSrc} alt="hidden"></div>`);
    expectImageIssues(closedShadowUnassignedSecondImage, 'asset-content', ['first']);
    const closedShadowUnassignedOutsideBlock = html.replace('</main>',
      `<div><template shadowrootmode="closed"><slot name="pick"></slot></template><span slot="pick">Shown</span><span>Hidden</span></div></main>`);
    assert.ok(checkExplainerHtml(closedShadowUnassignedOutsideBlock).diagnostics.some(d => d.code === 'explainer/closed-shadow'));
    const closedShadowOrderedDefaultAndNamed = html.replace('</main>',
      `<div><template shadowrootmode="closed"><slot></slot><slot name="badge"></slot></template>Lead <b slot="badge">verified</b></div></main>`);
    assert.deepEqual(checkExplainerHtml(closedShadowOrderedDefaultAndNamed).diagnostics, []);
    const closedShadowDroppedInterSlotSpace = html.replace('</main>',
      `<div><template shadowrootmode="closed"><slot name="a"></slot><slot name="b"></slot></template><span slot="a">Ada</span> <span slot="b">Lovelace</span></div></main>`);
    assert.ok(checkExplainerHtml(closedShadowDroppedInterSlotSpace).diagnostics.some(d => d.code === 'explainer/closed-shadow'));
    const closedShadowEncodedMode = html.replace('</main>',
      `<div><template shadowrootmode="cl&#111;sed"><slot name="a"></slot></template><span slot="a">Shown</span> trailing</div></main>`);
    assert.ok(checkExplainerHtml(closedShadowEncodedMode).diagnostics.some(d => d.code === 'explainer/closed-shadow'));
    const closedShadowInNoscriptAndDialogAllowed = html.replace('</main>',
      `<noscript><div><template shadowrootmode="closed"><p>No-JS fallback</p></template></div></noscript><dialog><div><template shadowrootmode="closed"><p>Dialog only</p></template></div></dialog></main>`);
    assert.deepEqual(checkExplainerHtml(closedShadowInNoscriptAndDialogAllowed).diagnostics, []);
    const authoredImageInsideOmittedTools = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div class="tools"><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    expectImageIssues(authoredImageInsideOmittedTools, 'asset-content', ['first']);
    const closedShadowStyledSlotHidden = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="closed"><slot style="display:none"></slot></template><img ${firstSrc} alt="first swatch"></div>`);
    expectImageIssues(closedShadowStyledSlotHidden, 'asset-content', ['first']);
    const closedShadowManyAssignedChildren = html.replace('</main>',
      `<div><template shadowrootmode="closed"><slot></slot></template>${'<span></span>'.repeat(130000)}</div></main>`);
    assert.deepEqual(checkExplainerHtml(closedShadowManyAssignedChildren).diagnostics, []);
    const pictureContainerFeatureNotAlways = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-inline-size: 0px)" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureContainerFeatureNotAlways, 'asset-content', ['first']);
    const pictureXpngAndJxlSelectable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="image/x-png" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureXpngAndJxlSelectable, 'asset-content', ['first']);
    const pictureJxlSelectable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="image/jxl" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureJxlSelectable, 'asset-content', ['first']);
    const pictureZeroDensityWins = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="${urls[1]} 0x"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureZeroDensityWins, 'asset-content', ['first']);
    const imgSrcsetExplicit1xExcludesSrc = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img srcset="${urls[0]} 1x" ${secondSrc} alt="first swatch">`);
    assert.deepEqual(checkExplainerHtml(imgSrcsetExplicit1xExcludesSrc).diagnostics, []);
    const imgSrcsetWidthDescriptorExcludesSrc = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img srcset="${urls[0]} 100w" ${secondSrc} alt="first swatch">`);
    assert.deepEqual(checkExplainerHtml(imgSrcsetWidthDescriptorExcludesSrc).diagnostics, []);
    const imgSrcsetPlusDensityInvalidFallsBack = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img srcset="${urls[0]} +1x" ${secondSrc} alt="first swatch">`);
    expectImageIssues(imgSrcsetPlusDensityInvalidFallsBack, 'asset-content', ['first']);
    const pictureTrailingCommaMediaNotAlways = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="print," srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureTrailingCommaMediaNotAlways, 'asset-content', ['first']);
    const pictureTiffSourceReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="image/tiff" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureTiffSourceReachable, 'asset-content', ['first']);
    const pictureMediaCommentIgnored = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="all /* (width < 0px) */" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureMediaCommentIgnored, 'asset-content', ['first']);
    const closedShadowHiddenFallbackSlot = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="closed"><slot name="a"><slot name="b"></slot></slot></template><img slot="a" ${firstSrc} alt="first swatch"><img slot="b" ${secondSrc} alt="hidden"></div>`);
    expectImageIssues(closedShadowHiddenFallbackSlot, 'asset-content', ['first']);
    const pictureNbspMimeFallsBack = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="image/png&nbsp;" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureNbspMimeFallsBack, 'asset-content', ['first']);
    const pictureNbspMediaFallsBack = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="all&nbsp;" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureNbspMediaFallsBack, 'asset-content', ['first']);
    const pictureBareNbspMediaFallsBack = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="&nbsp;" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureBareNbspMediaFallsBack, 'asset-content', ['first']);
    const pictureNbspNotAllFallsBack = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="not&nbsp;all" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureNbspNotAllFallsBack, 'asset-content', ['first']);
    const pictureGifCharsetWins = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="image/gif; charset=binary" srcset="${urls[0]}"><source type="image/gif" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(pictureGifCharsetWins).diagnostics, []);
    const pictureCodecsParamKeepsFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="image/webp; codecs=invalid" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureCodecsParamKeepsFallback, 'asset-content', ['first']);
    const pictureNegativeMinWidthMatches = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: -1px)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureNegativeMinWidthMatches, 'asset-content', ['first']);
    const pictureUnconditionalFirstWins = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(pictureUnconditionalFirstWins).diagnostics, []);
    for (const alwaysRange of ['(width >= 0px)', '(0px <= width)', '(width > -1px)', '(-1px < width)', 'not (width < 0px)', 'not/**/(width < 0px)']) {
      const pictureRangeWins = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${alwaysRange}" srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      assert.deepEqual(checkExplainerHtml(pictureRangeWins).diagnostics, []);
    }
    const pictureNotFuncSyntaxFallsBack = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="not(width < 0px)" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureNotFuncSyntaxFallsBack, 'asset-content', ['first']);
    const pictureInteractiveSourceDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source class="interactive" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureInteractiveSourceDroppedOnExport, 'asset-content', ['first']);
    const pictureNoticeSourceDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source data-archify-update-notice srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureNoticeSourceDroppedOnExport, 'asset-content', ['first']);
    const svgInteractiveForeignObjectDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<svg class="interactive" viewBox="0 0 16 16"><foreignObject width="16" height="16"><img ${firstSrc} alt="first swatch"></foreignObject></svg>`);
    expectImageIssues(svgInteractiveForeignObjectDroppedOnExport, 'asset-content', ['first']);
    const svgNoticeForeignObjectDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<svg data-archify-update-notice viewBox="0 0 16 16"><foreignObject width="16" height="16"><img ${firstSrc} alt="first swatch"></foreignObject></svg>`);
    expectImageIssues(svgNoticeForeignObjectDroppedOnExport, 'asset-content', ['first']);
    const svgScriptForeignObjectDroppedOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<svg viewBox="0 0 16 16"><script><foreignObject width="16" height="16"><img ${firstSrc} alt="first swatch"></foreignObject></script></svg>`);
    expectImageIssues(svgScriptForeignObjectDroppedOnExport, 'asset-content', ['first']);
    const pictureShadowedSameMediaSource = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 800px)" srcset="${urls[0]}"><source media="(min-width: 800px)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(pictureShadowedSameMediaSource).diagnostics, []);
    const pictureShadowedWiderBoundAndDisjunction = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 600px), print" srcset="${urls[0]}"><source media="only screen and (min-width: 800px)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(pictureShadowedWiderBoundAndDisjunction).diagnostics, []);
    const pictureAvifDoesNotShadowUntyped = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 800px)" type="image/avif" srcset="${urls[0]}"><source media="(min-width: 800px)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(pictureAvifDoesNotShadowUntyped, 'asset-content', ['first']);
    const legacyReaderScript = '<script>(()=>{async function pageImage(){const clone = root.cloneNode(true); return clone;} window.ArchifyExplainer={pageImage};})();</script>';
    const legacyLightHtml = html.replace(/<script\b[^>]*>(?:(?!<script)[\s\S])*window\.ArchifyExplainer[\s\S]*?<\/script>/, legacyReaderScript);
    assert.notEqual(legacyLightHtml, html);
    assert.deepEqual(checkExplainerHtml(legacyLightHtml).diagnostics, []);
    const legacyOpenShadowImage = legacyLightHtml.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    expectImageIssues(legacyOpenShadowImage, 'asset-content', ['first']);
    const legacyNestedBoardSpacerImage = legacyLightHtml.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div class="board-spacer"><img ${firstSrc} alt="first swatch"></div>`);
    expectImageIssues(legacyNestedBoardSpacerImage, 'asset-content', ['first']);
    const modernNestedBoardSpacerImage = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div class="board-spacer"><img ${firstSrc} alt="first swatch"></div>`);
    assert.deepEqual(checkExplainerHtml(modernNestedBoardSpacerImage).diagnostics, []);
    const complementaryPictureCover = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width <= 600px)" srcset="${urls[0]}"><source media="(width > 600px)" srcset="${urls[0]}"><source srcset="${urls[1]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(complementaryPictureCover).diagnostics, []);
    const complementaryPictureGapAt600 = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width < 600px)" srcset="${urls[0]}"><source media="(width > 600px)" srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(complementaryPictureGapAt600, 'asset-content', ['first']);
    const complementaryPicturePointClosedAt600 = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width < 600px)" srcset="${urls[0]}"><source media="(width: 600px)" srcset="${urls[0]}"><source media="(width > 600px)" srcset="${urls[0]}"><source srcset="${urls[1]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(complementaryPicturePointClosedAt600).diagnostics, []);
    const separatedOperatorMediaDoesNotLockFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width > = 0px)" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(separatedOperatorMediaDoesNotLockFallback, 'asset-content', ['first']);
    const invalidOnlyAndMediaDoesNotLockFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="only and (width >= 0px)" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(invalidOnlyAndMediaDoesNotLockFallback, 'asset-content', ['first']);
    const exhaustiveOrientationCover = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(orientation: portrait)" srcset="${urls[0]}"><source media="(orientation: landscape)" srcset="${urls[0]}"><source srcset="${urls[1]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(exhaustiveOrientationCover).diagnostics, []);
    const unsupportedReducedDataKeepsFallbackReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(prefers-reduced-data: no-preference)" srcset="${urls[0]}"><source media="(prefers-reduced-data: reduce)" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(unsupportedReducedDataKeepsFallbackReachable, 'asset-content', ['first']);
    const dualAnyPointerRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 1400px)" srcset="${urls[0]}"><source media="(any-pointer: coarse) and (any-pointer: fine)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(dualAnyPointerRemainsReachable, 'asset-content', ['first']);
    const contradictoryRangeSourceIgnored = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 900px) and (max-width: 600px)" srcset="${urls[1]}"><source media="(orientation: portrait) and (orientation: landscape)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(contradictoryRangeSourceIgnored).diagnostics, []);
    const overflowingSrcsetWidthDoesNotLockFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="${urls[0]} 2147483648w"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(overflowingSrcsetWidthDoesNotLockFallback, 'asset-content', ['first']);
    const constantCalcMediaShadowsLaterSources = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: calc(0px))" srcset="${urls[0]}"><source srcset="${urls[1]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(constantCalcMediaShadowsLaterSources).diagnostics, []);
    const invalidUnitlessCalcDoesNotLockFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: calc(0))" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(invalidUnitlessCalcDoesNotLockFallback, 'asset-content', ['first']);
    const trailingCommaMaxDoesNotLockFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: max(0px,))" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(trailingCommaMaxDoesNotLockFallback, 'asset-content', ['first']);
    const deeplyNestedCalcStaysBounded = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: ${'calc('.repeat(2000)}0px${')'.repeat(2000)})" srcset="${urls[0]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(deeplyNestedCalcStaysBounded).diagnostics, []);
    const closedShadowIndentedBlockSlotPasses = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div>\n  <template shadowrootmode="closed">\n    <slot></slot>\n  </template>\n  <img ${firstSrc} alt="first swatch">\n</div>`);
    assert.deepEqual(checkExplainerHtml(closedShadowIndentedBlockSlotPasses).diagnostics, []);
    const closedShadowInlineSpanSlotReportsClosedShadow = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<span><template shadowrootmode="closed">\n  <slot></slot>\n</template><img ${firstSrc} alt="first swatch"></span>`);
    assert.deepEqual(checkExplainerHtml(closedShadowInlineSpanSlotReportsClosedShadow).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const closedShadowInlineStyledDivReportsClosedShadow = html.replace('</main>',
      `Word1<div style="display:inline"><template shadowrootmode="closed"> <slot></slot> </template>mid</div>Word2</main>`);
    assert.ok(checkExplainerHtml(closedShadowInlineStyledDivReportsClosedShadow).diagnostics.some(d => d.code === 'explainer/closed-shadow'));
    const commentWithoutSpaceCalcDoesNotLockFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width:calc(0px/**/+/**/0px))" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(commentWithoutSpaceCalcDoesNotLockFallback, 'asset-content', ['first']);
    const hugeMaxArgListStaysBounded = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: max(${Array.from({ length: 150000 }, () => '0px').join(',')}))" srcset="${urls[0]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(hugeMaxArgListStaysBounded).diagnostics, []);
    const inertParameterizedJsWithLegacyText = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace('</main>', '</main><script type="text/javascript; charset=utf-8">window.ArchifyExplainer={};root.cloneNode(true);</script><script type="   ">window.ArchifyExplainer={};root.cloneNode(true);</script>');
    assert.deepEqual(checkExplainerHtml(inertParameterizedJsWithLegacyText).diagnostics, []);
    const helperReadingPageImageHtml = inertParameterizedJsWithLegacyText
      .replace('</main>', '</main><script>const copySubtree = root => root.cloneNode(true); void window.ArchifyExplainer.pageImage;</script>');
    assert.notEqual(helperReadingPageImageHtml, inertParameterizedJsWithLegacyText);
    assert.deepEqual(checkExplainerHtml(helperReadingPageImageHtml).diagnostics, []);
    const truncatedContractShadowReader = inertParameterizedJsWithLegacyText
      .replace(/<script id="explainer-reader">[\s\S]*?<\/script>/, '<script id="explainer-reader">const ARCHIFY_EXPORT_CONTRACT={"capability":"shadow-dom-v1"};</script>');
    expectImageIssues(truncatedContractShadowReader, 'asset-content', ['first']);
    const overriddenByLaterLegacyReader = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace('</body>', '<script>async function pageImage(){const clone=root.cloneNode(true);return clone;}window.ArchifyExplainer={pageImage};</script></body>');
    expectImageIssues(overriddenByLaterLegacyReader, 'asset-content', ['first']);
    const overriddenByLaterCustomAssign = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace('</body>', '<script>window.ArchifyExplainer={pageImage:async()=>new Blob()};</script></body>');
    expectImageIssues(overriddenByLaterCustomAssign, 'asset-content', ['first']);
    const commentAndStringMentionDoesNotDowngradeReader = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace('</body>', '<script>/* window.ArchifyExplainer = {}; */\n// window.ArchifyExplainer = {};\nconst note = "window.ArchifyExplainer = {};"; void note;</script></body>');
    assert.deepEqual(checkExplainerHtml(commentAndStringMentionDoesNotDowngradeReader).diagnostics, []);
    const crlfShadowHtml = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace(/\n/g, '\r\n');
    assert.deepEqual(checkExplainerHtml(crlfShadowHtml).diagnostics, []);
    const readerMovedToHeadBeforePayloads = (() => {
      const readerMatch = html.match(/<script id="explainer-reader">[\s\S]*?<\/script>/);
      assert.ok(readerMatch);
      return html
        .replace(readerMatch[0], '')
        .replace('</head>', `${readerMatch[0]}</head>`)
        .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    })();
    expectImageIssues(readerMovedToHeadBeforePayloads, 'asset-content', ['first']);
    const plusCalcMediaDoesNotShadowFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width:+calc(0px))" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(plusCalcMediaDoesNotShadowFallback, 'asset-content', ['first']);
    const rchMediaRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 1rch)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(rchMediaRemainsReachable, 'asset-content', ['first']);
    const roundMathMediaRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: round(1px, 1px))" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(roundMathMediaRemainsReachable, 'asset-content', ['first']);
    const mixedUnitChainedRangeRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(500px < width < 50em)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(mixedUnitChainedRangeRemainsReachable, 'asset-content', ['first']);
    const escapedScreenMediaTypeRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="scre\\65n" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(escapedScreenMediaTypeRemainsReachable, 'asset-content', ['first']);
    const escapedDelimiterMediaRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="not \\*" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(escapedDelimiterMediaRemainsReachable, 'asset-content', ['first']);
    const escapedDigitIdentDoesNotShadowFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: \\30 px)" srcset="${urls[0]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    expectImageIssues(escapedDigitIdentDoesNotShadowFallback, 'asset-content', ['first']);
    const literalStarDecoyIgnored = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="*" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(literalStarDecoyIgnored).diagnostics, []);
    const mixedUnitCalcRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: calc(20em + 1px))" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(mixedUnitCalcRemainsReachable, 'asset-content', ['first']);
    const mixedUnitRangeCalcRemainsReachable = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width >= min(100vw, 600px))" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(mixedUnitRangeCalcRemainsReachable, 'asset-content', ['first']);
    const closedShadowInertTemplateBesideSlotPasses = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="closed"><template><p>Unused</p></template><slot></slot></template><img ${firstSrc} alt="first swatch"></div>`);
    assert.deepEqual(checkExplainerHtml(closedShadowInertTemplateBesideSlotPasses).diagnostics, []);
    const closedShadowInertTemplateTextPasses = html.replace('</main>',
      `<div><template shadowrootmode="closed"><template><span>Inert</span></template><slot></slot></template>Visible text</div></main>`);
    assert.deepEqual(checkExplainerHtml(closedShadowInertTemplateTextPasses).diagnostics, []);
    const interactiveSlottedChildExposesFallbackOnExport = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img ${firstSrc} alt="first swatch"><div><template shadowrootmode="open"><slot><img ${secondSrc} alt="fallback"></slot></template><span class="interactive">Toggle</span></div>`);
    expectImageIssues(interactiveSlottedChildExposesFallbackOnExport, 'asset-content', ['first']);
    const closedShadowStyleHidingHost = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="closed"><style>:host{display:none}</style><slot></slot></template><img ${firstSrc} alt="first swatch"></div>`);
    expectImageIssues(closedShadowStyleHidingHost, 'asset-content', ['first']);
    const literalStarMediaDoesNotShadowSecondSource = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="*" srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(literalStarMediaDoesNotShadowSecondSource, 'asset-content', ['first']);
    const pictureUnreachableSources = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="not all" srcset="${urls[1]}"><source type="image/unknown" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(pictureUnreachableSources).diagnostics, []);
    const pictureUnreachableExternal = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="not all" srcset="https://example.com/other.png"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.ok(checkExplainerHtml(pictureUnreachableExternal).diagnostics.some(d => d.code === 'explainer/external-image'));
    const pictureDifferentSource = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><picture><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture></template></div>`);
    expectImageIssues(pictureDifferentSource, 'asset-content', ['first']);
    const imgSrcsetDifferent = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img ${firstSrc} srcset="${urls[0]} 1x, ${urls[1]} 2x" alt="first swatch">`);
    expectImageIssues(imgSrcsetDifferent, 'asset-content', ['first']);
    const pictureMatchingSources = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="${urls[0]} 1x, ${urls[0]} 2x"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(pictureMatchingSources).diagnostics, []);
    const slottedImgInShadowPicture = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open"><picture><source srcset="${urls[1]}"><slot></slot></picture></template><img ${firstSrc} alt="first swatch"></div>`);
    assert.deepEqual(checkExplainerHtml(slottedImgInShadowPicture).diagnostics, []);
    const emptySrcsetFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="   "><img ${firstSrc} srcset="" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(emptySrcsetFallback).diagnostics, []);
    const resDominatedSource = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-resolution: 2dppx)" srcset="${urls[0]}"><source media="(min-resolution: 3dppx)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(resDominatedSource).diagnostics, []);
    const resCrossUnitDominated = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-resolution: calc(1dppx + 96dpi))" srcset="${urls[0]}"><source media="(resolution >= 2.5x)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(resCrossUnitDominated).diagnostics, []);
    const resPartitionCovered = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(max-resolution: 192dpi)" srcset="${urls[0]}"><source media="(-webkit-min-device-pixel-ratio: 2)" srcset="${urls[0]}"><source srcset="${urls[1]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(resPartitionCovered).diagnostics, []);
    const resNeverZeroOrBelow = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(resolution < 0dppx)" srcset="${urls[1]}"><source media="(max-resolution: 0dppx)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(resNeverZeroOrBelow).diagnostics, []);
    const resInvalidNegativeDoesNotDominate = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-resolution: -1dppx)" srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(resInvalidNegativeDoesNotDominate, 'asset-content', ['first']);
    const emRemPartitionCovered = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width <= 48em)" srcset="${urls[0]}"><source media="(width > 48rem)" srcset="${urls[0]}"><source srcset="${urls[1]}"><img src="${urls[1]}" alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(emRemPartitionCovered).diagnostics, []);
    const emRemCalcDominated = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: calc(20em + 28rem))" srcset="${urls[0]}"><source media="(min-width: 60rem)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(emRemCalcDominated).diagnostics, []);
    const pictureExternalSource = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="https://example.com/other.png 1x"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.ok(checkExplainerHtml(pictureExternalSource).diagnostics.some(d => d.code === 'explainer/external-image'));
    const measurePictureSources = count => {
      const manySources = `<picture>${`<source srcset="${urls[0]} 1x">`.repeat(count)}<img ${firstSrc} alt="first swatch"></picture>`;
      const docHtml = html.replace(`<img ${firstSrc} alt="first swatch">`, manySources);
      const start = performance.now();
      assert.deepEqual(checkExplainerHtml(docHtml).diagnostics, []);
      return performance.now() - start;
    };
    measurePictureSources(300);
    const smallPic = measurePictureSources(1200);
    const largePic = measurePictureSources(4800);
    assert.ok(largePic < smallPic * 8 + 150, `4× picture sources took ${largePic.toFixed(1)} ms vs ${smallPic.toFixed(1)} ms`);
    const firstBlockRe = /<div class="block block-image" id="first" data-block-type="image">[\s\S]*?<\/div>/;
    const siblingUnclosedLi = html.replace(firstBlockRe,
      `<ul><li id="first" data-block-type="image">Caption<li id="other"><div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div></ul>`);
    assert.notEqual(siblingUnclosedLi, html);
    expectImageIssues(siblingUnclosedLi, 'asset-content', ['first']);
    const siblingUnclosedTd = html.replace(firstBlockRe,
      `<table><tr><td id="first" data-block-type="image">Caption<td id="other"><div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div></table>`);
    assert.notEqual(siblingUnclosedTd, html);
    expectImageIssues(siblingUnclosedTd, 'asset-content', ['first']);
    const fosterParentedTableDiv = html.replace(firstBlockRe,
      `<table id="first" data-block-type="image"><div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div></table>`);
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
    const multilineSelectCloseDefaultSlotFallback = html.replace(firstBlockRe,
      `<div id="first" data-block-type="image"><template shadowrootmode="open"><slot name="pick"></slot><slot><img ${firstSrc} alt="first swatch"></slot></template><select slot="pick"><option>One</option></select\n></div>`);
    assert.notEqual(multilineSelectCloseDefaultSlotFallback, html);
    assert.deepEqual(checkExplainerHtml(multilineSelectCloseDefaultSlotFallback).diagnostics, []);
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
    const deepLightAndShadow = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<div><template shadowrootmode="open">${'<div>'.repeat(4500)}<slot></slot>${'</div>'.repeat(4500)}</template><img ${firstSrc} alt="first swatch"></div>${'<div>'.repeat(4500)}${'</div>'.repeat(4500)}`);
    assert.deepEqual(checkExplainerHtml(deepLightAndShadow).diagnostics, []);
    for (const alwaysVpMedia of [
      '(width <= 100vw)',
      '(width >= 100vw)',
      '(width = 100vw)',
      '(max-width: 100vi)',
      '(height <= 100vh)',
      '(min-height: 100svb)',
      '(width <= 120vw)',
      '(width >= 50vw)',
      '(min-width: 100svmin)',
      '(max-width: 100vmax)',
      '(min-width: 100svw)',
      '(max-height: 100lvh)',
      '(width <= calc(50vw + 50vi))',
      '(min-width:0px',
      '((min-width: 0px',
      '(min-width: 800px), (max-width: 800px',
      '(width < 600px) or (width >= 600px)',
      'all and ((width < 600px) or (width >= 600px))',
      '(orientation: portrait) or (orientation: landscape)',
      'not ((width < 600px) and (width >= 600px))',
    ]) {
      const vpLockedPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${alwaysVpMedia}" srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${secondSrc} alt="first swatch"></picture>`);
      assert.deepEqual(checkExplainerHtml(vpLockedPic).diagnostics, [], `Expected ${alwaysVpMedia} to lock <picture>`);
    }
    for (const conditionalMobileVhMedia of [
      '(height >= 100vh)',
      '(min-height: 100vh)',
      '(min-height: 100vb)',
      '(height = 100vh)',
      '(min-height: 100vmin)',
    ]) {
      const mobileVhPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${conditionalMobileVhMedia}" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
      expectImageIssues(mobileVhPic, 'asset-content', ['first']);
    }
    const svgUseByteBudgetHtml = html.replace('</main>',
      `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs><symbol id="big-img-sym"><image href="data:image/png;base64,${'A'.repeat(200_000)}"/></symbol></defs>${'<use href="#big-img-sym"/>'.repeat(90)}</svg></template></div></main>`);
    const svgUseByteReceipt = checkExplainerHtml(svgUseByteBudgetHtml);
    assert.deepEqual(svgUseByteReceipt.diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    assert.match(svgUseByteReceipt.diagnostics[0].message, /16777216 expanded SVG bytes/);
    const eofUnclosedWrongFirstPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width:0px" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(eofUnclosedWrongFirstPic, 'asset-content', ['first']);
    const eofUnclosedRightFirstPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width:0px" srcset="${urls[0]}"><source srcset="${urls[1]}"><img ${secondSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(eofUnclosedRightFirstPic).diagnostics, []);
    const closedWsPreserveHtml = html.replace('</head>', '<style>.ws-keep { white-space-collapse: preserve; }</style></head>')
      .replace('</main>', '<div class="ws-keep"><template shadowrootmode="closed">A    B</template>A B</div></main>');
    assert.deepEqual(checkExplainerHtml(closedWsPreserveHtml).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const lightStyledOverBudgetHtml = html.replace('</main>',
      `<div><template shadowrootmode="open"><span>ok</span></template></div><svg viewBox="0 0 10 10"><defs><g id="g99">${'<rect width="1" height="1"/>'.repeat(99)}</g></defs>${'<use fill="red" href="#g99"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(lightStyledOverBudgetHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const animatedLightDagHtml = html.replace('</head>', '<style>@keyframes pulse{from{opacity:1}to{opacity:.9}}main{animation:pulse 2s infinite}</style></head>')
      .replace('</main>', `<svg viewBox="0 0 10 10"><defs>${Array.from({ length: 5 }, (_, i) => `<g id="ldag-${i}">${`<use href="#ldag-${i + 1}"/>`.repeat(5)}</g>`).join('')}<rect id="ldag-5" width="2" height="2"/></defs><use href="#ldag-0"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(animatedLightDagHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const paramOnlyMimeWrongPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="; charset=UTF-8" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(paramOnlyMimeWrongPic, 'asset-content', ['first']);
    const paramOnlyMimeBothFrozenPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source type="; charset=UTF-8" srcset="${urls[0]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(paramOnlyMimeBothFrozenPic).diagnostics, []);
    const envResolutionPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-resolution: calc(env(unknown-pixel-density, 10dppx) + 0dppx))" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(envResolutionPic, 'asset-content', ['first']);
    const omittedDef501UseHtml = html.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><div class="interactive"><svg viewBox="0 0 10 10"><symbol id="omitted-sym99">${'<rect width="1" height="1"/>'.repeat(99)}</symbol></svg></div><svg viewBox="0 0 10 10">${'<use href="#omitted-sym99"/>'.repeat(501)}</svg></main>`);
    const omittedDefReceipt = checkExplainerHtml(omittedDef501UseHtml);
    assert.equal(omittedDefReceipt.ok, false);
    assert.deepEqual(omittedDefReceipt.diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const unusedSymRefToolbarGradHtml = html.replace('</main>',
      `<div class="interactive"><svg viewBox="0 0 10 10"><defs><linearGradient id="tb-grad"><stop offset="0%" stop-color="red"/></linearGradient></defs></svg></div><svg viewBox="0 0 10 10"><defs><symbol id="unused-sym"><rect width="4" height="4" fill="url(#tb-grad)"/></symbol></defs><rect width="6" height="6" fill="green"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(unusedSymRefToolbarGradHtml).diagnostics, []);
    const selfContainedInteractiveSvgHtml = html.replace('</main>',
      `<div class="interactive"><svg viewBox="0 0 10 10"><symbol id="inner-only"><rect width="2" height="2"/></symbol><use href="#inner-only"/></svg></div></main>`);
    assert.deepEqual(checkExplainerHtml(selfContainedInteractiveSvgHtml).diagnostics, []);
    const spacerOverBudgetHtml = html.replace('<div class="board">',
      `<div class="board"><div class="board-spacer"><svg viewBox="0 0 10 10"><defs><g id="sp-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="#sp-g100"/>'.repeat(501)}</svg></div>`)
      .replace('</main>', '<div><template shadowrootmode="open"><span>sr</span></template></div></main>');
    assert.deepEqual(checkExplainerHtml(spacerOverBudgetHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    for (const fractionalMedia of [
      '(min-width:800px) and (max-width:799.99px)',
      '(800px <= width <= 799.99px)',
      'not ((min-width:800px) and (max-width:799.99px))',
      '(width < 800px) or (width > 799.995px)',
      '(max-width: -0.001px)',
      '(width > -0.001px)',
      '(width > 0px)',
      'not (width <= 0px)',
    ]) {
      const fracWrongSourcePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${fractionalMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      expectImageIssues(fracWrongSourcePic, 'asset-content', ['first']);
      const fracWrongFallbackPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${fractionalMedia}" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
      expectImageIssues(fracWrongFallbackPic, 'asset-content', ['first']);
    }
    const openGapDisjointSourcesPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width < 800px)" srcset="${urls[0]}"><source media="(width > 799.995px)" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(openGapDisjointSourcesPic, 'asset-content', ['first']);
    const openLowerNearClosedSourcePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width > 799.9999999px)" srcset="${urls[0]}"><source media="(min-width: 800px)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(openLowerNearClosedSourcePic, 'asset-content', ['first']);
    const openUpperNearClosedSourcePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width < 800.0000001px)" srcset="${urls[0]}"><source media="(max-width: 800px)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(openUpperNearClosedSourcePic, 'asset-content', ['first']);
    for (const emptyStrictReversedMedia of [
      '(width > 800px) and (width < 799.99px)',
      '(min-width: 800px) and (width < 799.99px)',
      '(width > 800px) and (max-width: 799.99px)',
      '(800px < width < 799.99px)',
    ]) {
      const strictEmptyPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${emptyStrictReversedMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      assert.deepEqual(checkExplainerHtml(strictEmptyPic).diagnostics, [], `Expected ${emptyStrictReversedMedia} to be unreachable`);
    }
    const acyclic16LevelsDefs = Array.from({ length: 15 }, (_, i) => `<g id="lv16-${i}"><use href="#lv16-${i + 1}"/></g>`).join('') + '<rect id="lv16-15" width="2" height="2"/>';
    const acyclic16LevelsHtml = html.replace('</main>', `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs>${acyclic16LevelsDefs}</defs><use href="#lv16-0"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(acyclic16LevelsHtml).diagnostics, []);
    const acyclic17LevelsDefs = Array.from({ length: 16 }, (_, i) => `<g id="lv17-${i}"><use href="#lv17-${i + 1}"/></g>`).join('') + '<rect id="lv17-16" width="2" height="2"/>';
    const acyclic17LevelsHtml = html.replace('</main>', `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs>${acyclic17LevelsDefs}</defs><use id="deep-use" href=" #lv17-\t0\n"/></svg></main>`);
    const acyclic17Receipt = checkExplainerHtml(acyclic17LevelsHtml);
    assert.equal(acyclic17Receipt.ok, false);
    assert.deepEqual(acyclic17Receipt.diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    assert.equal(acyclic17Receipt.diagnostics[0].subject.id, 'deep-use');
    assert.match(acyclic17Receipt.diagnostics[0].message, /16 nested <use> levels/);
    const animationPage = html.replace('</main>', [
      '<div class="interactive"><i class="only-control"></i></div>',
      '<div class="panel"><div class="panel-body"><p>Alpha</p></div></div>',
      '<div class="block block-diagram" id="animation-diagram"><div class="diagram-preview"><svg viewBox="0 0 10 10"><rect data-node-id="alpha" data-node-label="Alpha" width="8" height="8"/></svg></div><span class="diagram-fit-status"></span></div>',
      `<svg><defs>${acyclic17LevelsDefs}</defs><use href="#lv17-0"/></svg></main>`,
    ].join(''));
    const pulseSheet = '<style>@keyframes Pulse{to{opacity:.5}}</style>';
    const budgetCodes = page => checkExplainerHtml(page).diagnostics.map(d => d.code);
    for (const [rule, expands] of [
      ['.absent, .only-control::before, :where(.tools,#toast) {animation:Pulse 1s}', false],
      ['main:not(main), main:has(> .absent), :is(.absent,.only-control):hover {animation-name:Pulse}', false],
      ['.absent { @media screen { & > * { animation:Pulse 1s } } }', false],
      ['main { .only-control {animation-name:Pulse} }', false],
      ['main {animation-name:pulse}', false],
      ['#PALETTE.PANEL {animation-name:Pulse}', false],
      ['html.js[data-theme] main:has(.only-control) {animation-name:Pulse}', true],
      ['main { @media screen { & > :is(.absent,.panel):not(.tools) { animation:Pulse 1s } } }', true],
      ['.panel-body > p > span.term[data-node] {animation-name:Pulse}', true],
      ['.diagram-preview[data-diagram-fit] [data-node-id].reader-highlight {animation-name:Pulse}', true],
    ]) {
      const page = animationPage.replace('</head>', `<style>${rule}</style>${pulseSheet}</head>`);
      assert.deepEqual(budgetCodes(page), expands ? ['explainer/svg-use-budget'] : [], rule);
    }
    const quirksAnimation = animationPage.replace(/^<!doctype html>/i, '')
      .replace('</head>', `${pulseSheet}<style>#PALETTE.PANEL {animation-name:Pulse}</style></head>`);
    assert.deepEqual(budgetCodes(quirksAnimation), ['explainer/svg-use-budget']);
    const inlineAnimation = animationPage.replace('<p>Alpha', '<p style="animation-name:Pulse">Alpha');
    assert.deepEqual(budgetCodes(inlineAnimation), []);
    assert.deepEqual(budgetCodes(inlineAnimation.replace('</head>', `${pulseSheet}</head>`)), ['explainer/svg-use-budget']);
    const pureLightUnexpanded501UseHtml = html.replace('</main>', `<svg viewBox="0 0 10 10"><defs><g id="pure-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g>${acyclic17LevelsDefs}</defs>${'<use href="#pure-g100"/>'.repeat(501)}<use href="#lv17-0"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(pureLightUnexpanded501UseHtml).diagnostics, []);
    const pureLightWithUpdateNotice = injectUpdateNotice(pureLightUnexpanded501UseHtml, {
      installedVersion: '1.0.0',
      availableVersion: '1.1.0',
      severity: 'normal',
    });
    assert.equal(pureLightWithUpdateNotice.embedded, true);
    assert.deepEqual(checkExplainerHtml(pureLightWithUpdateNotice.html).diagnostics, []);
    const svgUseQaAttrByteBudgetHtml = html.replace('</main>',
      `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs><symbol id="qa-sym"><rect width="1" height="1" data-qa-path="${'A'.repeat(200_000)}"/></symbol></defs>${'<use href="#qa-sym"/>'.repeat(90)}</svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(svgUseQaAttrByteBudgetHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const svgUseXmlEscapedAmpByteBudgetHtml = html.replace('</main>',
      `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs><symbol id="amp-sym"><rect width="1" height="1" data-note="${'&amp;'.repeat(40_000)}"/></symbol></defs>${'<use href="#amp-sym"/>'.repeat(90)}</svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(svgUseXmlEscapedAmpByteBudgetHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const impliedBodyOpenShadowImagePassesHtml = html
      .replace('<body>', '')
      .replace('</body>', '')
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    assert.deepEqual(checkExplainerHtml(impliedBodyOpenShadowImagePassesHtml).diagnostics, []);
    const foreignSvgStyleMenuBeforeToolbarHtml = html
      .replace('<body>', '<body><svg class="style-menu"></svg>')
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    expectImageIssues(foreignSvgStyleMenuBeforeToolbarHtml, 'asset-content', ['first']);
    const inactiveStylesDoNotPoisonClosedWsHostHtml = html
      .replace('</head>', '<style media="not all">div{white-space:pre}</style><style type="text/plain">div{white-space:pre}</style><style>@media not all{div{white-space:pre}}</style><link rel="stylesheet" disabled href="data:text/css,div%7Bwhite-space:pre%7D"><link rel="alternate stylesheet" title="Alt" href="data:text/css,div%7Bwhite-space:pre%7D"></head>')
      .replace('</main>', '<div><template shadowrootmode="closed">A   B</template>A B</div></main>');
    assert.deepEqual(checkExplainerHtml(inactiveStylesDoNotPoisonClosedWsHostHtml).diagnostics, []);
    const styleDisabledAttrRemainsActiveOnClosedWsHostHtml = html
      .replace('</head>', '<style disabled>div{white-space:pre}</style></head>')
      .replace('</main>', '<div><template shadowrootmode="closed">A   B</template>A B</div></main>');
    assert.deepEqual(checkExplainerHtml(styleDisabledAttrRemainsActiveOnClosedWsHostHtml).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const relAlternateThemeRemainsActiveOnClosedWsHostHtml = html
      .replace('</head>', '<link rel="stylesheet alternate-theme" href="data:text/css,div%7Bwhite-space:pre%7D"></head>')
      .replace('</main>', '<div><template shadowrootmode="closed">A   B</template>A B</div></main>');
    assert.deepEqual(checkExplainerHtml(relAlternateThemeRemainsActiveOnClosedWsHostHtml).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const displayInheritClosedHostEdgeSpaceHtml = html.replace('</main>',
      '<span>Word1 <div style="display:inherit"><template shadowrootmode="closed"> <slot></slot> </template>Word2</div> Word3</span></main>');
    assert.deepEqual(checkExplainerHtml(displayInheritClosedHostEdgeSpaceHtml).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    for (const svgScriptTag of [
      '<svg viewBox="0 0 10 10"><script href="https://example.com/evil.js"></script></svg>',
      '<svg viewBox="0 0 10 10"><script xlink:href="https://example.com/evil.js"></script></svg>',
    ]) {
      const svgExtRuntimeHtml = html
        .replace('</main>', `${svgScriptTag}</main>`)
        .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
      const svgExtCodes = checkExplainerHtml(svgExtRuntimeHtml).diagnostics.map(d => d.code);
      assert.ok(svgExtCodes.includes('explainer/external-runtime'), `Expected external-runtime for ${svgScriptTag}`);
      assert.ok(svgExtCodes.includes('explainer/asset-content'), `Expected shadow export certification withheld for ${svgScriptTag}`);
    }
    const shadowInlineReaderOverrideHtml = html
      .replace('</main>', '<div><template shadowrootmode="open"><script>window.ArchifyExplainer = { pageImage: async () => null };</script><noscript>Static fallback</noscript></template></div></main>')
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    expectImageIssues(shadowInlineReaderOverrideHtml, 'asset-content', ['first']);
    const cspBlockingReaderHtml = html
      .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="script-src \'none\'">')
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    expectImageIssues(cspBlockingReaderHtml, 'asset-content', ['first']);
    const readerB64Sha256 = createHash('sha256').update(EXPLAINER_PACKAGED_READER_JS, 'utf8').digest('base64');
    const cspAllowingReaderHashHtml = html
      .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${readerB64Sha256}'">`)
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    assert.deepEqual(checkExplainerHtml(cspAllowingReaderHashHtml).diagnostics, []);
    const aliasUse1001Html = html.replace('</main>', `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs><rect id="leaf-r" width="2" height="2"/><use id="alias-u" href="#leaf-r"/></defs>${'<use href="#alias-u"/>'.repeat(1001)}</svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(aliasUse1001Html).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const measureAndChain = count => {
      const andMq = Array.from({ length: count }, () => '(min-width: 1px)').join(' and ');
      const docHtml = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${andMq}" srcset="${urls[0]}"><img ${firstSrc} alt="first swatch"></picture>`);
      const t0 = performance.now();
      assert.deepEqual(checkExplainerHtml(docHtml).diagnostics, []);
      return performance.now() - t0;
    };
    measureAndChain(150);
    const smallAndMs = measureAndChain(400);
    const largeAndMs = measureAndChain(1600);
    assert.ok(largeAndMs < smallAndMs * 8 + 120, `4× media conjunction took ${largeAndMs.toFixed(1)} ms vs ${smallAndMs.toFixed(1)} ms`);
    const envCaseDistinctSourcesPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: env(SAFE-AREA-INSET-TOP, 10000px))" srcset="${urls[0]}"><source media="(min-width: env(safe-area-inset-top, 10000px))" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(envCaseDistinctSourcesPic, 'asset-content', ['first']);
    const closedSlotAssignedEmptyTemplatePasses = html.replace('</main>',
      `<div><template shadowrootmode="closed"><slot>Fallback</slot></template><template></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(closedSlotAssignedEmptyTemplatePasses).diagnostics, []);
    const nestedOpenShadowSlottedStyleSuppressesFallback = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img ${firstSrc} alt="first swatch"><div><template shadowrootmode="open"><div><template shadowrootmode="open"><slot><img ${secondSrc} alt="fallback"></slot></template><style>span{color:inherit}</style></div></template></div>`);
    assert.deepEqual(checkExplainerHtml(nestedOpenShadowSlottedStyleSuppressesFallback).diagnostics, []);
    const encodedSrcsetPlaceholderSpoof = html.replace(`<img ${secondSrc} alt="second swatch">`,
      `<p>${'pad '.repeat(9000)}</p><img src="${urls[0]}" srcset="data:image/png;base64,${'A'.repeat(300)} 1x&amp;x" alt="big-srcset"><img src="${urls[0]}" srcset="&#97;rchifyref0zu0 1x" alt="spoof-srcset">`);
    assert.ok(checkExplainerHtml(encodedSrcsetPlaceholderSpoof).diagnostics.some(d => d.code === 'explainer/external-image'));
    const singleLongDataUrlWithCrAndSecondCandidatePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="${urls[0]} 1x,\r\n${urls[1]} 2x"><img ${firstSrc} alt="first swatch"></picture><!--${'p'.repeat(512)}-->`);
    expectImageIssues(singleLongDataUrlWithCrAndSecondCandidatePic, 'asset-content', ['first']);
    const singleLongDataUrlWithEntityAndSecondCandidatePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source srcset="data:image/png;base64,${'A'.repeat(260)} 1x, ${urls[1]} 2x, data:image/png&#59;base64,iVBORw0KGgo= 3x"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(singleLongDataUrlWithEntityAndSecondCandidatePic, 'asset-content', ['first']);
    const screenAndNegatedHoverRemainsReachablePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="screen and (not (hover: hover))" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(screenAndNegatedHoverRemainsReachablePic, 'asset-content', ['first']);
    const invalidColorFnMediaIgnoredPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: rgb(0, 0, 0))" srcset="${urls[1]}"><source media="(min-width: calc(rgb(0, 0, 0) + 1px))" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(invalidColorFnMediaIgnoredPic).diagnostics, []);
    const spacedWhiteSpaceNormalClosedHostPasses = html.replace('</head>', '<style>div { white-space: normal; display: block; }</style></head>')
      .replace('</main>', '<div style="white-space: normal"><template shadowrootmode="closed">\n  <slot></slot>\n</template>Text</div></main>');
    assert.deepEqual(checkExplainerHtml(spacedWhiteSpaceNormalClosedHostPasses).diagnostics, []);
    const closedHostWithRule = (selector, declaration) => spacedWhiteSpaceNormalClosedHostPasses
      .replace('<div style="white-space: normal">', '<div class="term" style="white-space: normal">')
      .replace('</head>', `<style>${selector}{${declaration}}</style></head>`);
    for (const [selector, declaration, codes] of [
      ['li:not(.skip, .term), div:where(p, .other)', 'white-space:pre!important', []],
      ['#other:has(.term)::before, .other:nth-last-child(2 of .term, div)::after', 'content:"x"', []],
      ['div:is(.other, :where(p, .term-lit))::after', 'content:"x"', ['explainer/closed-shadow']],
    ]) {
      const result = checkExplainerHtml(closedHostWithRule(selector, declaration));
      assert.deepEqual(result.diagnostics.map(d => d.code), codes, selector);
    }
    const retainedUseTargetOmitsInteractiveChildren = html.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs><symbol id="ret-sym"><rect width="2" height="2"/><g class="interactive">${'<rect width="1" height="1"/>'.repeat(120)}</g></symbol></defs>${'<use href="#ret-sym"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(retainedUseTargetOmitsInteractiveChildren).diagnostics, []);
    const recoveredUseTargetWithStylesheet = html.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs class="interactive"><g id="recovered-style"><foreignObject width="10" height="10"><link rel="stylesheet" disabled href="data:text/css,/*${'a'.repeat(35000)}*/"></foreignObject><rect width="2" height="2"/></g></defs>${'<use href="#recovered-style"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(recoveredUseTargetWithStylesheet).diagnostics, []);
    const recoveredUseTargetWithActiveStylesheet = recoveredUseTargetWithStylesheet.replace('rel="stylesheet" disabled href=', 'rel="stylesheet" href=');
    assert.deepEqual(checkExplainerHtml(recoveredUseTargetWithActiveStylesheet).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const replacedSelectedContentExternalScript = html.replace('</main>',
      '<select><selectedcontent><script src="https://example.com/evil.js"></script></selectedcontent><option>Safe</option></select></main>');
    assert.ok(checkExplainerHtml(replacedSelectedContentExternalScript).diagnostics.some(d => d.code === 'explainer/external-runtime'));
    const sameAttrEntitySpoofSrcset = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<p>${'pad '.repeat(9000)}</p><picture><source srcset="data:image/png;base64,${'A'.repeat(300)} 1x, &#97;rchifyref0zu0 2x"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.ok(checkExplainerHtml(sameAttrEntitySpoofSrcset).diagnostics.some(d => d.code === 'explainer/external-image'));
    const overlappingFractionalPxCoversViewportPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(width < 800.9px)" srcset="${urls[0]}"><source media="(width > 800.1px)" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(overlappingFractionalPxCoversViewportPic).diagnostics, []);
    const generalEnclosedOrTrueLocksFallbackPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 0px) or future-feature()" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(generalEnclosedOrTrueLocksFallbackPic).diagnostics, []);
    const generalEnclosedOrMaybeRemainsReachablePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: 600px) or future-feature()" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(generalEnclosedOrMaybeRemainsReachablePic, 'asset-content', ['first']);
    const unknownCalcUnitIgnoredPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(min-width: calc(10pzx))" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(unknownCalcUnitIgnoredPic).diagnostics, []);
    const lhsCalcRangeReachablePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(calc(300px + 100px) < width)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(lhsCalcRangeReachablePic, 'asset-content', ['first']);
    const lhsCalcRangeCoversViewportPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(calc(300px + 100px) < width)" srcset="${urls[0]}"><source media="(width <= 400px)" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(lhsCalcRangeCoversViewportPic).diagnostics, []);
    const lhsMixedCalcRangeReachablePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(calc(50vw + 100px) < width)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(lhsMixedCalcRangeReachablePic, 'asset-content', ['first']);
    const closedHostBeforeEdgeSpaceHtml = html.replace('</head>', '<style>.total-row::before { content: "Total:"; }</style></head>')
      .replace('</main>', '<div class="total-row"><template shadowrootmode="closed"> 10</template>10</div></main>');
    assert.deepEqual(checkExplainerHtml(closedHostBeforeEdgeSpaceHtml).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const closedHostAfterEdgeSpaceHtml = html.replace('</head>', '<style>.unit-row::after { content: "ms"; }</style></head>')
      .replace('</main>', '<div class="unit-row"><template shadowrootmode="closed">10 </template>10</div></main>');
    assert.deepEqual(checkExplainerHtml(closedHostAfterEdgeSpaceHtml).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const closedShadowOwnHostBeforeEdgeSpaceHtml = html.replace('</main>',
      '<div><template shadowrootmode="closed"><style>:host::before { content: "Total:"; }</style> 10</template>10</div></main>');
    assert.deepEqual(checkExplainerHtml(closedShadowOwnHostBeforeEdgeSpaceHtml).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const measureDeepUseAncestry = (depth, uses) => {
      const deepSvg = `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs><rect id="leaf-anc" width="1" height="1"/></defs>${'<g>'.repeat(depth)}${'<use href="#leaf-anc"/>'.repeat(uses)}${'</g>'.repeat(depth)}</svg>`;
      const docHtml = html.replace('</main>', `${deepSvg}</main>`);
      const t0 = performance.now();
      assert.deepEqual(checkExplainerHtml(docHtml).diagnostics, []);
      return performance.now() - t0;
    };
    const deepAncestryOverCapHtml = html.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs><g id="leaf-anc-100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<g>'.repeat(200)}${'<use href="#leaf-anc-100"/>'.repeat(501)}${'</g>'.repeat(200)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(deepAncestryOverCapHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    measureDeepUseAncestry(200, 200);
    const smallAncMs = measureDeepUseAncestry(500, 500);
    const largeAncMs = measureDeepUseAncestry(2000, 2000);
    assert.ok(largeAncMs < smallAncMs * 8 + 120, `4× depth and <use> count took ${largeAncMs.toFixed(1)} ms vs ${smallAncMs.toFixed(1)} ms`);
    const measureTrailingCssWsWithClosedShadow = padLen => {
      const docHtml = html
        .replace('</head>', `<style>div{display:block}${' '.repeat(padLen)}</style></head>`)
        .replace('</main>', '<div><template shadowrootmode="closed"><slot></slot></template>ok</div></main>');
      const t0 = performance.now();
      assert.deepEqual(checkExplainerHtml(docHtml).diagnostics, []);
      return performance.now() - t0;
    };
    measureTrailingCssWsWithClosedShadow(10000);
    const smallCssWsMs = measureTrailingCssWsWithClosedShadow(40000);
    const largeCssWsMs = measureTrailingCssWsWithClosedShadow(160000);
    assert.ok(largeCssWsMs < smallCssWsMs * 8 + 120, `4× trailing stylesheet whitespace took ${largeCssWsMs.toFixed(1)} ms vs ${smallCssWsMs.toFixed(1)} ms`);
    for (const clampNoneMedia of [
      '(min-width: clamp(none, 600px, 900px))',
      '(max-width: clamp(300px, 600px, none))',
      '(min-width: clamp(none, 600px, none))',
      '(min-width: calc(1s / 1s * 600px))',
      '(min-width: calc(1turn / 360deg * 600px))',
      '(min-width: calc(50% / 1% * 10px))',
      '(min-width: calc(atan(1) / 45deg * 800px))',
      '(min-width: calc(acos(0) / 90deg * 800px))',
      `(min-width: calc(${'('.repeat(20)}600px${')'.repeat(20)}))`,
    ]) {
      const clampNonePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${clampNoneMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      expectImageIssues(clampNonePic, 'asset-content', ['first']);
    }
    const detachedBodyExternalScriptBeforeFrameset = fixture()
      .replace('<body>', '')
      .replace('</body>', '<script src="https://example.com/detached.js"></script><frameset></frameset>');
    assert.ok(checkExplainerHtml(detachedBodyExternalScriptBeforeFrameset).diagnostics.some(d => d.code === 'explainer/external-runtime'));
    const escapedWsDistinctSourcesPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="scr\\65  en" srcset="${urls[0]}"><source media="scr\\65 en" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    expectImageIssues(escapedWsDistinctSourcesPic, 'asset-content', ['first']);
    const screenOrNotScreenLocksFallbackPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="screen, not screen" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(screenOrNotScreenLocksFallbackPic).diagnostics, []);
    const splitScreenAndNotScreenLocksFallbackPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="screen" srcset="${urls[0]}"><source media="not screen" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(splitScreenAndNotScreenLocksFallbackPic).diagnostics, []);
    const unrelatedShadowPreDoesNotPoisonClosedHost = html.replace('</main>',
      `<div><template shadowrootmode="open"><style>div{white-space:pre}</style><span>Scoped</span></template></div><div><template shadowrootmode="closed">A    B</template>A B</div></main>`);
    assert.deepEqual(checkExplainerHtml(unrelatedShadowPreDoesNotPoisonClosedHost).diagnostics, []);
    const escapedCommaDoesNotSplitAllClausePic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="screen\\,all" srcset="${urls[0]}"><img ${secondSrc} alt="first swatch"></picture>`);
    expectImageIssues(escapedCommaDoesNotSplitAllClausePic, 'asset-content', ['first']);
    const attrDotSelectorStillFlagsClosedWsHost = html.replace('</head>', '<style>div[data-label="a.b"]{white-space:pre}</style></head>')
      .replace('</main>', '<div data-label="a.b"><template shadowrootmode="closed">A   B</template>A B</div></main>');
    assert.deepEqual(checkExplainerHtml(attrDotSelectorStillFlagsClosedWsHost).diagnostics.map(d => d.code), ['explainer/closed-shadow']);
    const invalidOrientationIgnoredPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<picture><source media="(orientation: diagonal)" srcset="${urls[1]}"><source media="not (orientation: diagonal)" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
    assert.deepEqual(checkExplainerHtml(invalidOrientationIgnoredPic).diagnostics, []);
    const hugeGroupedWsRuleDoesNotThrow = html.replace('</head>', `<style>${Array.from({ length: 130000 }, () => '.u').join(',')}{white-space:pre}</style></head>`)
      .replace('</main>', '<div><template shadowrootmode="closed"><slot></slot></template>ok</div></main>');
    assert.deepEqual(checkExplainerHtml(hugeGroupedWsRuleDoesNotThrow).diagnostics, []);
    const selfAncestorUseHtml = html.replace('</main>', '<div><template shadowrootmode="open"><svg viewBox="0 0 20 20"><g id="self-g"><rect width="4" height="4"/><use x="10" href="#self-g"/></g></svg></template></div></main>');
    assert.deepEqual(checkExplainerHtml(selfAncestorUseHtml).diagnostics, []);
    const cyclicUseHtml = html.replace('</main>', '<svg viewBox="0 0 10 10"><defs><g id="cyc-0"><use href="#cyc-1"/><rect width="2" height="2"/></g><g id="cyc-1"><use href="#cyc-0"/></g></defs><use href="#cyc-0"/></svg></main>');
    assert.deepEqual(checkExplainerHtml(cyclicUseHtml).diagnostics, []);
    const nonSvgHtmlPanelUseHtml = html.replace('</main>', `<div id="html-panel-100">${'<span>x</span>'.repeat(100)}</div><svg viewBox="0 0 10 10">${'<use href="#html-panel-100"/>'.repeat(600)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(nonSvgHtmlPanelUseHtml).diagnostics, []);
    for (const calcConstMedia of [
      '(min-width: calc(pi * 1px))',
      '(min-width: calc(e * 10px))',
      '(max-width: clamp(0px, calc(infinity * 1px), 500px))',
      '(max-width: calc(1px / 0))',
      '(min-width: calc(100px / 1px * 1px))',
      '(min-width: calc(100vw / 1rem * 1px))',
      '(min-width: calc(1 / (1 / 100px)))',
      '(min-width: calc(sqrt(10000) * 1px))',
    ]) {
      const calcConstPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${calcConstMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      expectImageIssues(calcConstPic, 'asset-content', ['first']);
    }
    for (const nonLockingVpMedia of [
      '(width > 100vw)',
      '(width < 100vw)',
      '(height < 100vh)',
      '(height > 100vh)',
      'not (width > 100vw)',
      '(width < 100vmin)',
      '(width > 100vmax)',
      '(width <= 50vw)',
      '(width <= 100vmin)',
      '(width <= 100svw)',
      '(height <= 100svh)',
      '(height <= 100dvh)',
    ]) {
      const vpUnlockedPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${nonLockingVpMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      expectImageIssues(vpUnlockedPic, 'asset-content', ['first']);
    }
    const twoNested1000Defs = `<g id="tile-1k">${'<rect width="2" height="2"/>'.repeat(1000)}</g><g id="pair-1k"><use href="#tile-1k"/><use href="#tile-1k"/></g>`;
    const validShadowUseHtml = html.replace('</main>', `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs>${twoNested1000Defs}</defs><use href="#pair-1k"/></svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(validShadowUseHtml).diagnostics, []);
    const dagDefs = Array.from({ length: 5 }, (_, i) => `<g id="dag-${i}">${`<use href="#dag-${i + 1}"/>`.repeat(5)}</g>`).join('') + '<rect id="dag-5" width="2" height="2"/>';
    const overUseCountHtml = html.replace('</main>', `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs>${dagDefs}</defs><use id="bad-dag" href="#dag-0"/></svg></template></div></main>`);
    const overUseReceipt = checkExplainerHtml(overUseCountHtml);
    assert.equal(overUseReceipt.ok, false);
    assert.deepEqual(overUseReceipt.diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    assert.equal(overUseReceipt.diagnostics[0].subject.id, 'bad-dag');
    assert.match(overUseReceipt.diagnostics[0].supportedFixes[0], /1,000 nested <use>|50,000 expanded elements/);
    const overElCountHtml = html.replace('</main>', `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs><g id="chunk-1k">${'<rect width="2" height="2"/>'.repeat(1000)}</g></defs>${'<use href="#chunk-1k"/>'.repeat(51)}</svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(overElCountHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const unusedDefsDagHtml = html.replace('</main>', `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs>${dagDefs}</defs><rect width="2" height="2"/></svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(unusedDefsDagHtml).diagnostics, []);
    const omittedControlDagHtml = html.replace('</main>', `<div data-archify-update-notice><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs>${dagDefs}</defs><use href="#dag-0"/></svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(omittedControlDagHtml).diagnostics, []);

    const shared = await render([blocks[0], { ...blocks[1], path: blocks[0].path }]);
    assert.deepEqual(checkExplainerHtml(shared).diagnostics, []);
    const inertTemplate = html.replace(firstSrc + ' alt="first swatch">', firstSrc + ' alt="first swatch"><template><img ' + secondSrc + ' alt="inert"></template>');
    assert.deepEqual(checkExplainerHtml(inertTemplate).diagnostics, []);
    const noImages = await render([{ id: 'note', type: 'prose', text: 'Palette notes.' }]);
    assert.deepEqual(checkExplainerHtml(noImages).diagnostics, []);
    const noImagesOverUseHtml = noImages.replace('</main>', `<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><defs>${dagDefs}</defs><use href="#dag-0"/></svg></template></div></main>`);
    assert.deepEqual(checkExplainerHtml(noImagesOverUseHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);

    const lightDag = `<svg viewBox="0 0 10 10"><defs>${dagDefs}</defs><use href="#dag-0"/></svg>`;
    const unanimatedDagHtml = noImages.replace('</main>', `${lightDag}</main>`);
    const frames = '@keyframes pulse{from{opacity:1}to{opacity:.9}}';
    const animation = 'main{animation:pulse 2s infinite}';
    for (const [css, expected] of [
      [`${frames}@supports not (display: block){${animation}}`, []],
      [`@supports not ((display: block) or (unknown-feature: x)){${frames}}${animation}`, []],
      [`${frames}@supports (display: block){${animation}}`, ['explainer/svg-use-budget']],
      [`${frames}@supports not (unknown-feature: x){${animation}}`, ['explainer/svg-use-budget']],
    ]) {
      const page = unanimatedDagHtml.replace('</head>', `<style>${css}</style></head>`);
      assert.deepEqual(budgetCodes(page), expected, css);
    }
    const formattedReader = EXPLAINER_PACKAGED_READER_JS.replace(
      'async function pageImage(', 'async /* export */ function pageImage (\n\n    // Page image format\n    ',
    );
    assert.notEqual(formattedReader, EXPLAINER_PACKAGED_READER_JS);
    const withFormattedReader = page => page.replace(EXPLAINER_PACKAGED_READER_JS, () => formattedReader);
    const formattedUnanimatedDagHtml = withFormattedReader(unanimatedDagHtml);
    assert.notEqual(formattedUnanimatedDagHtml, unanimatedDagHtml);
    assert.deepEqual(checkExplainerHtml(unanimatedDagHtml).diagnostics, []);
    assert.deepEqual(checkExplainerHtml(formattedUnanimatedDagHtml).diagnostics, []);
    assert.deepEqual(checkExplainerHtml(withFormattedReader(animatedLightDagHtml)).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    assert.ok(budgetCodes(withFormattedReader(noImagesOverUseHtml)).includes('explainer/svg-use-budget'));
    expectImageIssues(withFormattedReader(crlfShadowHtml.replace(/\r\n/g, '\n')), 'asset-content', ['first']);

    const withEmbeddedReader = script => fixture()
      .replace('</main>', `${lightDag}</main>`)
      .replace('</body>', `<script>${script}</script></body>`);
    const budgetGuard = "if (depth > /* SVG nesting */ maxUseDepth) throw new Error('Export SVG use limit exceeded');";
    const budgetPageImage = `async function pageImage (depth) { const maxUseDepth = 16; ${budgetGuard} return new Blob(); }
      window.ArchifyExplainer = { pageImage };`;
    assert.deepEqual(checkExplainerHtml(withEmbeddedReader(budgetPageImage)).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const delegatedBudget = `function verifyExportUseBudget(depth) { const maxUseDepth = 16; ${budgetGuard} }
      window.ArchifyExplainer = { async pageImage() { verifyExportUseBudget(17); return new Blob(); } };`;
    assert.deepEqual(budgetCodes(withEmbeddedReader(delegatedBudget)), ['explainer/svg-use-budget']);
    const legacyPageImage = `function unrelated(depth, maxUseDepth) { ${budgetGuard} }
      function verifyExportUseBudget(root) { return root; }
      async function pageImage () {
        /* ${budgetGuard} */
        const example = ${JSON.stringify(budgetGuard)};
        return verifyExportUseBudget(document.documentElement).cloneNode(true);
      }
      window.ArchifyExplainer = { pageImage };`;
    assert.deepEqual(checkExplainerHtml(withEmbeddedReader(legacyPageImage)).diagnostics, []);

    for (const badTypedMathMedia of [
      '(min-width: abs(1s))',
      '(min-width: round(10s, 1s))',
      '(min-width: mod(5s, 2s))',
      '(min-width: hypot(3s, 4s))',
      '(min-width: sqrt(4))',
      '(min-width: sqrt(100px * 100px))',
      '(min-width: sqrt(env(safe-area-inset-top, 4)))',
      '(min-width: pow(2, 3))',
      '(min-width: sin(0))',
      '(min-width: atan2(10px, 20px))',
      '(min-resolution: abs(-2dppx))',
    ]) {
      const badMathPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${badTypedMathMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      assert.deepEqual(checkExplainerHtml(badMathPic).diagnostics, [], `Expected incompatible math result type to be ignored: ${badTypedMathMedia}`);
    }
    for (const goodTypedMathMedia of [
      '(min-width: abs(-600px))',
      '(min-width: round(600px, 100px))',
      '(min-width: hypot(300px, 400px))',
      '(min-width: mod(900px, 500px))',
    ]) {
      const goodMathPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${goodTypedMathMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      expectImageIssues(goodMathPic, 'asset-content', ['first']);
    }
    const cspTrustedTypesHtml = html
      .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="require-trusted-types-for \'script\'">')
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    expectImageIssues(cspTrustedTypesHtml, 'asset-content', ['first']);
    const defaultStylePragmaAnimHtml = html
      .replace('</head>', '<meta http-equiv="default-style" content="StaticSet"><style title="StaticSet">body{margin:0}</style><style title="AnimSet">@keyframes p{from{opacity:1}to{opacity:.9}}main{animation:p 1s infinite}</style><meta http-equiv="default-style" content="AnimSet"></head>')
      .replace('</main>', `<svg viewBox="0 0 10 10"><defs><g id="ds-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="#ds-g100"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(defaultStylePragmaAnimHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const uncertainLinkTitleAnimHtml = html
      .replace('</head>', '<link rel="stylesheet" title="StaticSet" href="data:text/css,body%7Bmargin%3A0%7D"><style title="AnimSet">@keyframes p{from{opacity:1}to{opacity:.9}}main{animation:p 1s infinite}</style></head>')
      .replace('</main>', `<svg viewBox="0 0 10 10"><defs><g id="ul-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="#ul-g100"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(uncertainLinkTitleAnimHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const sameDocRelUseHtml = html.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs><g id="sd-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="page.html#sd-g100"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkExplainerHtml(sameDocRelUseHtml, { file: '/tmp/page.html' }).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    assert.deepEqual(checkExplainerHtml(sameDocRelUseHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    assert.deepEqual(checkExplainerHtml(sameDocRelUseHtml, { file: '/tmp/other.html' }).diagnostics, []);
    const sameDocBrokenUseHtml = html.replace('</main>', '<svg viewBox="0 0 10 10"><use href="page.html#missing-glyph"/></svg></main>');
    assert.deepEqual(checkExplainerHtml(sameDocBrokenUseHtml, { file: '/tmp/page.html' }).diagnostics.map(d => d.code), ['explainer/unresolved-reference']);
    assert.deepEqual(checkExplainerHtml(sameDocBrokenUseHtml, { file: '/tmp/other.html' }).diagnostics, []);
    for (const fontRelMedia of [
      '(min-width: 40ch)',
      '(min-width: 30ex)',
      '(min-width: 25lh)',
      '(min-width: calc(40ch + 2ex))',
    ]) {
      const fontRelPic = html.replace(`<img ${firstSrc} alt="first swatch">`,
        `<picture><source media="${fontRelMedia}" srcset="${urls[1]}"><img ${firstSrc} alt="first swatch"></picture>`);
      expectImageIssues(fontRelPic, 'asset-content', ['first']);
    }
    assert.deepEqual(checkRenderOutputHtml(sameDocRelUseHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const outDoc = {
      schema_version: 1, diagram_type: 'explainer', meta: { id: 'swatches', title: 'Palette samples', output: 'page.html' },
      answer: { summary: 'The two samples document palette colors.' },
      panels: [{ id: 'palette', title: 'Palette', blocks }], sources: [],
    };
    const outPrep = await prepareExplainer(JSON.stringify(outDoc), { inputPath: path.join(dir, 'page.json'), output: 'page.html' });
    const htmlWithDeclaredOutput = renderExplainer(outPrep.document, { ...outPrep, preparedBundle: outPrep });
    assert.deepEqual(checkRenderOutputHtml(htmlWithDeclaredOutput).diagnostics, []);
    const declaredPageOverUseHtml = htmlWithDeclaredOutput.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs><g id="mo-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="page.html#mo-g100"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkRenderOutputHtml(declaredPageOverUseHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const declaredOtherUseHtml = htmlWithDeclaredOutput.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs><g id="mo-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="other.html#mo-g100"/>'.repeat(501)}</svg></main>`);
    assert.deepEqual(checkRenderOutputHtml(declaredOtherUseHtml).diagnostics, []);
    const encodedOutput = 'page@#%20name.html';
    const encodedOutputPrep = await prepareExplainer(JSON.stringify(outDoc), { inputPath: path.join(dir, 'page.json'), output: encodedOutput });
    const htmlWithEncodedOutput = renderExplainer(encodedOutputPrep.document, { ...encodedOutputPrep, preparedBundle: encodedOutputPrep });
    const encodedPageOverUseHtml = htmlWithEncodedOutput.replace('</main>',
      `<div><template shadowrootmode="open"><span>sr</span></template></div><svg viewBox="0 0 10 10"><defs><g id="encoded-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="page@%23%2520name.html#encoded-g100"/>'.repeat(501)}</svg></main>`);
    const encodedPageMissingTargetHtml = htmlWithEncodedOutput.replace('</main>',
      '<svg viewBox="0 0 10 10"><use href="page@%23%2520name.html#missing"/></svg></main>');
    for (const file of ['<stdin>', path.join(dir, encodedOutput)]) {
      assert.deepEqual(checkRenderOutputHtml(encodedPageOverUseHtml, { file }).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
      assert.deepEqual(checkRenderOutputHtml(encodedPageMissingTargetHtml, { file }).diagnostics.map(d => d.code), ['explainer/unresolved-reference']);
    }
    const differentEncodedPageUseHtml = encodedPageOverUseHtml.replaceAll('page@%23%2520name.html#encoded-g100', 'page@%23%20name.html#encoded-g100');
    assert.deepEqual(checkRenderOutputHtml(differentEncodedPageUseHtml, { file: '<stdin>' }).diagnostics, []);
    const cspBlockedBaseHtml = html
      .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="base-uri \'none\'"><base href="https://example.com/other/">')
      .replace('</main>', `<div><template shadowrootmode="open"><span>sr</span></template></div><a href="#missing-local">Jump</a><svg viewBox="0 0 10 10"><defs><g id="cb-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="#cb-g100"/>'.repeat(501)}</svg></main>`);
    const cspBlockedBaseCodes = checkExplainerHtml(cspBlockedBaseHtml).diagnostics.map(d => d.code);
    assert.ok(cspBlockedBaseCodes.includes('explainer/unresolved-reference'));
    assert.ok(cspBlockedBaseCodes.includes('explainer/svg-use-budget'));
    const invalidFirstBaseIgnoresSecondBaseHtml = html
      .replace('<head>', '<head><base href="javascript:void(0)"><base href="https://example.com/other/">')
      .replace('</main>', '<a href="#missing-after-two-bases">Jump</a></main>');
    assert.ok(checkExplainerHtml(invalidFirstBaseIgnoresSecondBaseHtml).diagnostics.some(d => d.code === 'explainer/unresolved-reference'));
    const baseBeforeCspMetaRemainsFrozenHtml = html
      .replace('<head>', '<head><base href="https://example.com/other/"><meta http-equiv="Content-Security-Policy" content="base-uri \'none\'">')
      .replace('</main>', '<a href="#external-base-section">Jump</a></main>');
    assert.deepEqual(checkExplainerHtml(baseBeforeCspMetaRemainsFrozenHtml).diagnostics, []);
    const missingExportToggleAttrHtml = html
      .replace('data-export-toggle ', '')
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`);
    expectImageIssues(missingExportToggleAttrHtml, 'asset-content', ['first']);
    const srcsetFirstCandidateMismatchHtml = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img ${firstSrc} srcset="${urls[1]} 1x, ${urls[0]} 2x" alt="first swatch">`);
    expectImageIssues(srcsetFirstCandidateMismatchHtml, 'asset-content', ['first']);
    const disabledLinkInNamedSlotExposesFallbackHtml = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img ${firstSrc} alt="first swatch"><div><template shadowrootmode="open"><slot name="s"><img ${secondSrc} alt="fallback"></slot></template><link slot="s" rel="stylesheet" disabled href="data:text/css,"></div>`);
    expectImageIssues(disabledLinkInNamedSlotExposesFallbackHtml, 'asset-content', ['first']);
    const inactiveAltLinkInNamedSlotExposesFallbackHtml = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img ${firstSrc} alt="first swatch"><div><template shadowrootmode="open"><slot name="s"><img ${secondSrc} alt="fallback"></slot></template><link slot="s" rel="alternate stylesheet" title="Alt" href="data:text/css,"></div>`);
    expectImageIssues(inactiveAltLinkInNamedSlotExposesFallbackHtml, 'asset-content', ['first']);
    const activeDataLinkInNamedSlotKeepsFallbackHiddenHtml = html.replace(`<img ${firstSrc} alt="first swatch">`,
      `<img ${firstSrc} alt="first swatch"><div><template shadowrootmode="open"><slot name="s"><img ${secondSrc} alt="fallback"></slot></template><link slot="s" rel="stylesheet" href="data:text/css,"></div>`);
    assert.deepEqual(checkExplainerHtml(activeDataLinkInNamedSlotKeepsFallbackHiddenHtml).diagnostics, []);
    for (const indirectOverrideSnippet of [
      'const api = window.ArchifyExplainer; api.pageImage = async () => new Blob();',
      'const { ArchifyExplainer: api } = window; Object.assign(api, { pageImage: async () => new Blob() });',
      'const api = window["Archify" + "Explainer"]; api["page" + "Image"] = async () => new Blob();',
    ]) {
      const indirectReaderOverrideHtml = html
        .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
        .replace('</body>', `<script>${indirectOverrideSnippet}</script></body>`);
      expectImageIssues(indirectReaderOverrideHtml, 'asset-content', ['first']);
    }
    const namelessAnimShorthandLightUseHtml = html
      .replace('</head>', '<style>main{animation:1s ease}.chip{animation:250ms 50ms cubic-bezier(0.2,0,0,1) infinite alternate both paused}.explicit-none{animation:none 1s linear}</style></head>')
      .replace('</main>', `<svg viewBox="0 0 10 10"><defs><g id="na-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g>${acyclic17LevelsDefs}</defs>${'<use href="#na-g100"/>'.repeat(501)}<use href="#lv17-0"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(namelessAnimShorthandLightUseHtml).diagnostics, []);
    const duplicateKeywordNamedAnimLightUseHtml = html
      .replace('</head>', '<style>@keyframes ease{from{opacity:1}to{opacity:.9}}main{animation:1s ease ease}</style></head>')
      .replace('</main>', `<svg viewBox="0 0 10 10"><defs>${acyclic17LevelsDefs}</defs><use href="#lv17-0"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(duplicateKeywordNamedAnimLightUseHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const stringNamedAnimLightUseHtml = html
      .replace('</head>', '<style>@keyframes p{from{opacity:1}to{opacity:.9}}main{animation:1s "p"}</style></head>')
      .replace('</main>', `<svg viewBox="0 0 10 10"><defs>${acyclic17LevelsDefs}</defs><use href="#lv17-0"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(stringNamedAnimLightUseHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
    const benignLocalObjectAssignShadowHtml = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace('</body>', '<script>const cfg = Object.assign({}, { theme: "dark" }); const arr = [0]; arr[0] = cfg.theme;</script></body>');
    assert.deepEqual(checkExplainerHtml(benignLocalObjectAssignShadowHtml).diagnostics, []);
    const globalAssignTamperShadowHtml = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace('</body>', '<script>const g = window; g["Archify" + "Explainer"] = {};</script></body>');
    expectImageIssues(globalAssignTamperShadowHtml, 'asset-content', ['first']);
    const tamperedReaderWordsMarkupHtml = html.replace(
      /(<script type="application\/json" id="explainer-reader-words">)([\s\S]*?)(<\/script>)/,
      (_, open, body, close) => {
        const parsedWords = JSON.parse(body);
        parsedWords.ask = '<img src=x onerror=alert(1)>';
        return `${open}${json(parsedWords)}${close}`;
      },
    );
    assert.ok(checkExplainerHtml(tamperedReaderWordsMarkupHtml).diagnostics.some(d => d.code === 'explainer/reader-words'));
    const alteredReaderWordsShadowHtml = html
      .replace(`<img ${firstSrc} alt="first swatch">`, `<div><template shadowrootmode="open"><img ${firstSrc} alt="first swatch"></template></div>`)
      .replace(
        /(<script type="application\/json" id="explainer-reader-words">)([\s\S]*?)(<\/script>)/,
        (_, open, body, close) => {
          const parsedWords = JSON.parse(body);
          parsedWords.ask = 'Custom ask label';
          return `${open}${json(parsedWords)}${close}`;
        },
      );
    expectImageIssues(alteredReaderWordsShadowHtml, 'asset-content', ['first']);
    for (const remoteSvgImageTag of [
      '<svg viewBox="0 0 10 10"><image href="https://example.com/remote.png" width="10" height="10"/></svg>',
      '<svg viewBox="0 0 10 10"><image xlink:href="missing-local.png" width="10" height="10"/></svg>',
    ]) {
      const remoteSvgImageHtml = html.replace('</main>', `${remoteSvgImageTag}</main>`);
      assert.ok(checkExplainerHtml(remoteSvgImageHtml).diagnostics.some(d => d.code === 'explainer/external-image'));
    }
    const dataSvgIconImageAndTrailingSpaceUseHtml = html.replace(
      '</main>',
      '<svg viewBox="0 0 20 10"><defs><rect id="trail-shape" width="4" height="4"/></defs><image href="data:image/x-icon;base64,AAAA" width="4" height="4"/><use href="#trail-shape " x="6"/></svg></main>',
    );
    assert.deepEqual(checkExplainerHtml(dataSvgIconImageAndTrailingSpaceUseHtml).diagnostics, []);
    const animNameVarLightUseHtml = html
      .replace('</head>', '<style>:root{--pulse:p}@keyframes p{from{opacity:1}to{opacity:.9}}main{animation-name:var(--pulse);animation-duration:1s}</style></head>')
      .replace('</main>', `<svg viewBox="0 0 10 10"><defs>${acyclic17LevelsDefs}</defs><use href="#lv17-0"/></svg></main>`);
    assert.deepEqual(checkExplainerHtml(animNameVarLightUseHtml).diagnostics.map(d => d.code), ['explainer/svg-use-budget']);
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
    for (const remoteFeImageTag of [
      '<svg viewBox="0 0 10 10"><defs><filter id="f1"><feImage href="https://example.com/tex.png"/></filter></defs></svg>',
      '<svg viewBox="0 0 10 10"><defs><filter id="f2"><feImage xlink:href="local-tex.png"/></filter></defs></svg>',
    ]) {
      const remoteFeImageHtml = html.replace('</main>', `${remoteFeImageTag}</main>`);
      assert.ok(checkExplainerHtml(remoteFeImageHtml).diagnostics.some(d => d.code === 'explainer/external-image'));
    }
    const localFeImageAndDataFeImageHtml = html.replace(
      '</main>',
      '<svg viewBox="0 0 10 10"><defs><rect id="fe-src" width="4" height="4"/><filter id="fe-ok"><feImage href="#fe-src"/><feImage href="data:image/png;base64,AAAA"/></filter></defs></svg></main>',
    );
    assert.deepEqual(checkExplainerHtml(localFeImageAndDataFeImageHtml).diagnostics, []);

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
 const shadowExternal=fixture().replace('</main>','<div><template shadowrootmode="open"><p id="question">Shadow</p><img src="missing-photo.png"></template></div></main>');
 const shadowReceipt=checkExplainerHtml(shadowExternal);
 assert.equal(shadowReceipt.ok,false);
 assert.deepEqual(shadowReceipt.diagnostics.map(d=>d.code),['explainer/external-image']);
 const inertExternal=fixture().replace('</main>','<div><template><img src="missing-photo.png"></template></div></main>');
 assert.equal(checkExplainerHtml(inertExternal).ok,true);
 const obsoleteShadow=fixture().replace('</main>','<div><template shadowroot="open"><img src="missing-photo.png"></template></div></main>');
 assert.equal(checkExplainerHtml(obsoleteShadow).ok,true);
 const duplicateHostShadow=fixture().replace('</main>','<div><template shadowrootmode="open"><p>First</p></template><template shadowrootmode="open"><img src="missing-photo.png"></template></div></main>');
 assert.equal(checkExplainerHtml(duplicateHostShadow).ok,true);
 const shadowLocalSvgUse=fixture().replace('</main>','<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><path id="icon" d="M0 0H1"/><use href="#icon"/></svg></template></div></main>');
 assert.equal(checkExplainerHtml(shadowLocalSvgUse).ok,true);
 const shadowCrossRootSvgUse=fixture().replace('</main>','<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><path id="icon" d="M0 0H1"/></svg></template></div><div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><use href="#icon"/></svg></template></div></main>');
 assert.ok(checkExplainerHtml(shadowCrossRootSvgUse).diagnostics.some(d=>d.code==='explainer/unresolved-reference'));
 const shadowDuplicateId=fixture().replace('</main>','<div><template shadowrootmode="open"><svg viewBox="0 0 10 10"><path id="icon" d="M0 0H1"/><path id="icon" d="M0 1H1"/><use href="#icon"/></svg></template></div></main>');
 assert.ok(checkExplainerHtml(shadowDuplicateId).diagnostics.some(d=>d.code==='explainer/duplicate-id'));
 const shadowAcrossSeparateRoots=fixture().replace('</main>','<div><template shadowrootmode="open"><p id="shared">A</p></template></div><div><template shadowrootmode="open"><p id="shared">B</p></template></div></main>');
 assert.equal(checkExplainerHtml(shadowAcrossSeparateRoots).ok,true);
 const implicitBodyShadow=fixture().replace('<body>','').replace('</body>','').replace('</main>','</main><template shadowrootmode="open"><img src="missing-photo.png"></template>');
 assert.ok(checkExplainerHtml(implicitBodyShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const omittedHeadCloseShadow=fixture().replace('</head><body>','').replace('</body>','').replace('</main>','</main><template shadowrootmode="open"><img src="missing-photo.png"></template>');
 assert.ok(checkExplainerHtml(omittedHeadCloseShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const showcaseMissingShadowAria=fixture({quality:'showcase'}).replace('</main>','<div><template shadowrootmode="open"><button aria-labelledby="absent">Open</button></template></div></main>');
 assert.ok(checkExplainerHtml(showcaseMissingShadowAria).diagnostics.some(d=>d.code==='explainer/unresolved-idref'));
 const showcaseValidShadowAria=fixture({quality:'showcase'}).replace('</main>','<div><template shadowrootmode="open"><span id="local-cap">Caption</span><button aria-labelledby="local-cap">Open</button></template></div></main>');
 assert.equal(checkExplainerHtml(showcaseValidShadowAria).ok,true);
 const showcaseShadowSelectOptionAria=fixture({quality:'showcase'}).replace('</main>','<div><template shadowrootmode="open"><select><option><span id="shadow-choice">One</span></option></select><button aria-labelledby="shadow-choice">Open</button></template></div></main>');
 assert.equal(checkExplainerHtml(showcaseShadowSelectOptionAria).ok,true);
 const shadowSelectedContentDupId=fixture().replace('</main>','<div><template shadowrootmode="open"><select><selectedcontent></selectedcontent><option><span id="shadow-sc-dup">One</span></option></select></template></div></main>');
 assert.ok(checkExplainerHtml(shadowSelectedContentDupId).diagnostics.some(d=>d.code==='explainer/duplicate-id'&&d.message.includes('shadow-sc-dup')));
 const noscriptLocalAnchor=fixture().replace('</main>','<noscript><p id="fb">Fallback</p><a href="#fb">Jump</a></noscript></main>');
 assert.equal(checkExplainerHtml(noscriptLocalAnchor).ok,true);
 const noscriptDupId=fixture().replace('</main>','<noscript><p id="fb">1</p><p id="fb">2</p></noscript></main>');
 assert.ok(checkExplainerHtml(noscriptDupId).diagnostics.some(d=>d.code==='explainer/duplicate-id'));
 const scriptAnchorToNoscript=fixture().replace('</main>','<a href="#fb">Outside</a><noscript><p id="fb">Fallback</p></noscript></main>');
 assert.ok(checkExplainerHtml(scriptAnchorToNoscript).diagnostics.some(d=>d.code==='explainer/unresolved-reference'));
 const implicitPCloseShadow=fixture().replace('</main>','<section><p><template shadowrootmode="open"><span>1</span></template><div>Child</div><template shadowrootmode="open"><img src="missing-photo.png"></template></section></main>');
 assert.ok(checkExplainerHtml(implicitPCloseShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const consumedShadowTemplateId=fixture().replace('</main>','<div><template id="question" shadowrootmode="open"><p>Shadow</p></template></div></main>');
 assert.equal(checkExplainerHtml(consumedShadowTemplateId).ok,true);
 const linkToConsumedShadowTemplateId=fixture().replace('</main>','<a href="#ghost-shadow">Ghost</a><div><template id="ghost-shadow" shadowrootmode="open"><p>Shadow</p></template></div></main>');
 assert.ok(checkExplainerHtml(linkToConsumedShadowTemplateId).diagnostics.some(d=>d.code==='explainer/unresolved-reference'));
 const dottedCustomHostShadow=fixture().replace('</main>','<figure><chart-card.v1><template shadowrootmode="open"><img src="missing-photo.png"></template></chart-card.v1></figure></main>');
 assert.ok(checkExplainerHtml(dottedCustomHostShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const ignoredNestedFormShadow=fixture().replace('</main>','<form><div><form><template shadowrootmode="open"><img src="missing-photo.png"></template></div></form></main>');
 assert.ok(checkExplainerHtml(ignoredNestedFormShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const closedFormOpenDivShadow=fixture().replace('</main>','<figure><form><div></form><template shadowrootmode="open"><img src="missing-photo.png"></template></figure></main>');
 assert.ok(checkExplainerHtml(closedFormOpenDivShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const ignoredStrayTdShadow=fixture().replace('</main>','<div><td><template shadowrootmode="open"><img src="missing-photo.png"></template></td></div></main>');
 assert.ok(checkExplainerHtml(ignoredStrayTdShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const ignoredNestedBodyShadow=fixture().replace('</main>','<div><body><template shadowrootmode="open"><img src="missing-photo.png"></template></div></main>');
 assert.ok(checkExplainerHtml(ignoredNestedBodyShadow).diagnostics.some(d=>d.code==='explainer/external-image'));
 const distinctStarEntities=fixture().replace('</main>','<span id="&star;">A</span><span id="⋆">B</span></main>');
 assert.equal(checkExplainerHtml(distinctStarEntities).ok,true);
 const reservedHyphenTagShadow=fixture().replace('</main>','<figure><font-face><template shadowrootmode="open"><img src="missing-photo.png"></template></font-face></figure></main>');
 assert.equal(checkExplainerHtml(reservedHyphenTagShadow).ok,true);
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
 const cloneCompactedScriptWithClosedShadowHtml=fixture().replace('</main>',`<div><template shadowrootmode="closed"><slot></slot></template></div><select>${'<selectedcontent></selectedcontent>'.repeat(40)}<option><script type="application/json">"${'A'.repeat(512 * 1024)}"</script></option></select></main>`);
 assert.ok(checkExplainerHtml(cloneCompactedScriptWithClosedShadowHtml).diagnostics.some(d=>d.code==='explainer/dom-budget'));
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
