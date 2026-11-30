import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {checkExplainerHtml,scanHtml} from '../archify/explainer/check.mjs';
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
    const [firstSrc, secondSrc] = urls.map(url => 'src="' + url + '"');
    assert.ok(html.includes(firstSrc) && html.includes(secondSrc));
    const swapped = html.replace(firstSrc, 'src="swapped"').replace(secondSrc, firstSrc).replace('src="swapped"', secondSrc);
    expectImageIssues(swapped, 'asset-content', ['first', 'second']);

    const manifestScript = scanHtml(html).scripts.find(script => script.attrs.id === 'explainer-manifest');
    const manifest = JSON.parse(manifestScript.text);
    delete manifest.assets.first;
    expectImageIssues(html.replace(manifestScript.text, json(manifest)), 'asset-binding', ['first']);
    const extra = html.replace(firstSrc + ' alt="first swatch">', firstSrc + ' alt="first swatch"><img ' + firstSrc + ' alt="extra">');
    expectImageIssues(extra, 'asset-content', ['first']);

    const shared = await render([blocks[0], { ...blocks[1], path: blocks[0].path }]);
    assert.deepEqual(checkExplainerHtml(shared).diagnostics, []);
    const inertTemplate = html.replace(firstSrc + ' alt="first swatch">', firstSrc + ' alt="first swatch"><template><img ' + secondSrc + ' alt="inert"></template>');
    assert.deepEqual(checkExplainerHtml(inertTemplate).diagnostics, []);
    const noImages = await render([{ id: 'note', type: 'prose', text: 'Palette notes.' }]);
    assert.deepEqual(checkExplainerHtml(noImages).diagnostics, []);

    const preparedScript = scanHtml(html).scripts.find(script => script.attrs.id === 'archify-explainer-prepared');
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
