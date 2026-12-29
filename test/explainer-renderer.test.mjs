import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { parse } from 'parse5';
import { renderExplainer } from '../archify/explainer/render.mjs';
import { parseExplainer } from '../archify/explainer/parse.mjs';
import { computeExplainerRevision } from '../archify/explainer/revision.mjs';
import { EXPLAINER_READER_WORDS, explainerLocaleKey, unpackPageBundle } from '../archify/explainer/page-bundle.mjs';
import { checkExplainerHtml, scanHtml } from '../archify/explainer/check.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const all = (node, test) => [ ...(test(node) ? [node] : []), ...(node.childNodes || []).flatMap(child=>all(child,test)) ];
const attr = (node,key) => node.attrs?.find(attribute=>attribute.name === key)?.value;
const text = node => node.nodeName === '#text' ? node.value : (node.childNodes || []).map(text).join('');
const find = (tree,id) => all(tree,node=>attr(node,'id') === id)[0];
const payload = (tree,id) => unpackPageBundle(JSON.parse(text(find(tree,id))));
const source = {id:'code-source',title:'Real excerpt',path:'src/example.mjs',lines:[2,3]};
const nativeHtml = '<!doctype html><html><body><svg id="diagram-svg"></svg><script>const sample = "native";</script></body></html>';
const diagram = {diagramType:'architecture',spec:{meta:{title:'Actual relationships'}},html:nativeHtml,svg:'<svg id="diagram-svg" viewBox="0 0 200 80"><defs><marker id="arrow"></marker></defs><g data-node-id="api"><text x="10" y="30">API</text></g><path data-edge-id="write" data-edge-from="api" data-edge-to="redis" marker-end="url(#arrow)"/><g data-node-id="redis"><text x="90" y="30">Redis</text></g></svg>',styles:'<style>:root,[data-theme="dark"]{--native-ink:#eee}[data-theme="light"]{--native-ink:#123}body{height:100vh}text{fill:var(--native-ink)}</style>',sha256:sha(nativeHtml),bytes:Buffer.byteLength(nativeHtml),semantic:{nodes:[{id:'api',label:'API'},{id:'redis',label:'Redis'}],edges:[{id:'write',from:'api',to:'redis',label:'writes'}]}};
function fixture() {
  return {schema_version:1,diagram_type:'explainer',meta:{id:'test-explainer',title:'How `<script>` works?',locale:'en'},answer:{summary:'Keep **the evidence** visible.'},panels:[{id:'panel-main',title:'What do we know?',blocks:[
    {id:'prose',type:'prose',text:'Untrusted `<img src=x onerror=alert(1)>` and [typical](typical:not measured here).'},
    {id:'list',type:'list',ordered:true,items:['First','Second']},
    {id:'callout',type:'callout',level:'warning',title:'Bounded warning',text:'Read the actual source.'},
    {id:'comparison',type:'comparison',columns:['A','B'],rows:[{id:'comparison-row',label:'Cost',cells:[{text:'Known',assessment:'good',verdict:'Low'},{text:'Unknown',assessment:'caution'}]}]},
    {id:'facts',type:'facts',entries:[{key:'Endpoint',value:'api → redis'}]},
    {id:'metric',type:'metric',label:'Capacity',value:3,limit:8,unit:'requests',typical:true,note:'Illustrative only'},
    {id:'steps',type:'steps',items:[{id:'write-step',text:'Write value',detail:'Preserve the directed link.',target:{diagram:'native-diagram',node:'api',edges:['write']}}]},
    {id:'native-diagram',type:'diagram',diagramType:'architecture',spec:{},changes:[{target:'api',change:'modified'}]},
    {id:'code',type:'code',source:'code-source',language:'js'},
    {id:'diff',type:'diff',text:'--- a/file\n+++ b/file\n@@ -7 +9 @@\n-old\n+<unsafe>',caption:'Literal changes'},
    {id:'image',type:'image',path:'example.png',alt:'Safe "image"',caption:'Contained asset'}
  ]}],sources:[source,{id:'external',title:'External',url:'https://example.org'},{id:'example',title:'Example'},{id:'inference',title:'Inference'},{id:'measurement',title:'Measured',text:'3 ms',method:'One local sample'}]};
}
const resources = () => ({preparedSources:{sources:{'code-source':{...source,revision:'abc123',text:'const value = "<actual>";\nreturn value;'},external:{title:'External',url:'https://example.org'},example:{title:'Example'},inference:{title:'Inference',text:'This is an inference'},measurement:{title:'Measured',text:'3 ms',method:'One local sample'}},assets:{image:{dataUrl:'data:image/png;base64,iVBORw0KGgo=',sha256:'asset-hash',bytes:8,mime:'image/png'}},dependencies:[]},preparedDiagrams:{diagrams:{'native-diagram':diagram},dependencies:[]}});

test('Markdown feedback_links=false removes feedback links from the rendered Explainer', () => {
  const source = '# Title\n\nAnswer.\n\n@meta locale=en\n\n## Why?\n\nDetails.';
  const withoutFeedback = source.replace('@meta locale=en', '@meta locale=en feedback_links=false');
  const parsed = parseExplainer(withoutFeedback);
  assert.ok(parsed.document, JSON.stringify(parsed.diagnostics));
  assert.equal(parsed.document.meta.feedback_links, false);
  const feedbackLink = /<a\b[^>]*href="https:\/\/github\.com\/tt-a1i\/archify\/issues\/new\/choose"/;
  const shown = renderExplainer(parseExplainer(source).document);
  assert.match(shown, feedbackLink);
  assert.match(shown, /<meta name="generator" content="archify [^"]+">/);
  assert.match(shown, /href="https:\/\/archify\.si"/);
  const html = renderExplainer(parsed.document);
  assert.doesNotMatch(html, feedbackLink);
  assert.doesNotMatch(html, /href="https:\/\/archify\.si"/);
  assert.doesNotMatch(html, /href="https:\/\/github\.com\/tt-a1i\/archify"/);
  assert.doesNotMatch(html, /<(?:details|a)\b[^>]*(?:data-feedback-menu|class="colophon-star")/);
});

test('renderer: every shape remains statically readable and authored text cannot become markup',()=>{
  const html = renderExplainer(fixture(),resources()); const tree = parse(html);
  assert.ok(Buffer.byteLength(html.slice(0, html.indexOf('<meta charset='))) < 1024, 'charset must precede the software notices');
  const softwareNotice = all(tree,node=>attr(node,'id') === 'archify-software-notices')[0];
  assert.match(JSON.parse(text(softwareNotice)), /Apache License/);
  assert.equal(all(tree,node=>node.tagName === 'img').length,1);
  assert.equal(all(tree,node=>attr(node,'onerror')).length,0);
  assert.match(text(find(tree,'prose')),/Untrusted <img src=x onerror=alert\(1\)>/);
  assert.equal(text(all(tree,node=>node.tagName === 'h1')[0]),'How <script> works?');
  for(const block of fixture().panels[0].blocks) assert.ok(find(tree,block.id),`${block.type} missing`);
  assert.match(text(find(tree,'code')),/const value = "<actual>"/);
  const diffRows = all(find(tree,'diff'),node=>attr(node,'data-diff-kind'));
  assert.equal(attr(diffRows.find(row=>attr(row,'data-diff-kind') === 'removed'),'data-old-line'),'7');
  assert.equal(attr(diffRows.find(row=>attr(row,'data-diff-kind') === 'added'),'data-new-line'),'9');
  assert.match(text(find(tree,'diff')),/\+1 Added/);
  assert.match(text(find(tree,'diff')),/−1 Removed/);
  assert.match(text(find(tree,'diff')),/\+<unsafe>/);
  assert.match(text(all(tree,node=>attr(node,'class') === 'typical-footnotes')[0]),/not measured here/);
  assert.equal(all(tree,node=>attr(node,'id')).length,new Set(all(tree,node=>attr(node,'id')).map(node=>attr(node,'id'))).size);
});

test('renderer: canonical input, draft hash, child bytes and prepared bundle survive script-breaking contents',()=>{
  const input = fixture(); input.meta.title = '`</script><script>injected</script>`';
  const draft = '# draft\n</script>\n& literal text';
  const bundle = {sourceText:draft,document:input,...resources(),dependencies:[],digest:'prepared-digest'};
  const tree = parse(renderExplainer(input,{...resources(),sourceText:draft,preparedBundle:bundle}));
  assert.deepEqual(payload(tree,'archify-explainer-prepared').document,input);
  assert.equal(payload(tree,'archify-explainer-prepared').sourceText, undefined);
  assert.equal(payload(tree,'archify-explainer-prepared').draftOmitted, true);
  assert.equal(payload(tree,'archify-explainer-prepared').preparedDiagrams.diagrams['native-diagram'].html,nativeHtml);
  const manifest = payload(tree,'explainer-manifest');
  assert.equal(manifest.sourceSha256,sha(draft));
  assert.notEqual(manifest.revision,manifest.sourceSha256);
  assert.equal(manifest.documentSha256,sha(JSON.stringify(input)));
  assert.equal(manifest.children['native-diagram'].sha256,sha(nativeHtml));
  assert.equal(manifest.children['native-diagram'].bytes,Buffer.byteLength(nativeHtml));
  const scripts = all(tree,node=>node.tagName === 'script' && !attr(node,'type'));
  assert.ok(scripts.length >= 1,'expected core reader script');
  for (const script of scripts) {
    const id = attr(script,'id');
    const chunk = attr(script,'data-explainer-chunk');
    assert.ok(id === 'explainer-reader' || ['export','viewer','walks','follow-ups','sources'].includes(chunk),
      `input must not create unexpected executable scripts (got id=${id}, chunk=${chunk})`);
  }
  assert.ok(scripts.filter(script=>attr(script,'id') === 'explainer-reader').length === 1,'expected exactly one core reader script');
});

test('renderer: core reader stays slim and injects feature chunks only on demand',()=>{
  const proseDoc = {
    schema_version: 1,
    diagram_type: 'explainer',
    meta: { id: 'prose-only', title: 'Simple note', locale: 'en' },
    answer: { summary: 'Just prose.' },
    panels: [{ id: 'p1', title: 'Details', blocks: [{ id: 'b1', type: 'prose', text: 'No diagrams, no sources.' }] }],
    sources: [],
  };
  const proseHtml = renderExplainer(proseDoc);
  const proseTree = parse(proseHtml);
  const proseCore = text(all(proseTree,n=>n.tagName==='script' && attr(n,'id')==='explainer-reader')[0]);
  assert.ok(Buffer.byteLength(proseCore) <= 35_000, `expected core <= 35,000 B, got ${Buffer.byteLength(proseCore)}`);
  const proseChunks = all(proseTree,n=>n.tagName==='script' && attr(n,'data-explainer-chunk')).map(n=>attr(n,'data-explainer-chunk'));
  assert.deepEqual(proseChunks,['export','follow-ups']);

  const bareHtml = renderExplainer(proseDoc, { features: { export: false, followUps: false } });
  const bareTree = parse(bareHtml);
  const bareChunks = all(bareTree,n=>n.tagName==='script' && attr(n,'data-explainer-chunk')).map(n=>attr(n,'data-explainer-chunk'));
  assert.deepEqual(bareChunks,[]);
  const bareCore = text(all(bareTree,n=>n.tagName==='script' && attr(n,'id')==='explainer-reader')[0]);
  assert.ok(Buffer.byteLength(bareCore) <= 30_000, `expected bare core <= 30,000 B, got ${Buffer.byteLength(bareCore)}`);
  assert.equal(all(bareTree,n=>attr(n,'data-export-image')!==undefined).length,0);
  assert.equal(all(bareTree,n=>attr(n,'class')?.includes('ask-button')).length,0);
});

test('renderer: allow_relative_links emits same-tab local-page-link anchors for prose and sources',()=>{
  const doc = {
    schema_version: 1,
    diagram_type: 'explainer',
    meta: { id: 'bundle-index', title: 'Bundle', locale: 'en', allow_relative_links: true },
    answer: { summary: 'Read [State](./resources/state.html#top) and [Guide](docs/guide.md).' },
    panels: [{ id: 'p1', title: 'Links', blocks: [{ id: 'b1', type: 'prose', text: 'See [Diagram](assets/arch.svg).' }] }],
    sources: [{ id: 's1', title: 'Subpage', url: './resources/state.html' }],
  };
  const html = renderExplainer(doc);
  assert.match(html,/<a class="local-page-link" href="\.\/resources\/state\.html#top">State<\/a>/);
  assert.match(html,/<a class="local-page-link" href="docs\/guide\.md">Guide<\/a>/);
  assert.match(html,/<a class="local-page-link" href="assets\/arch\.svg">Diagram<\/a>/);
  assert.match(html,/<a class="local-page-link" href="\.\/resources\/state\.html">Subpage<\/a>/);
  assert.doesNotMatch(html,/href="\.\/resources\/state\.html[^"]*"[^>]*target="_blank"/);
});

test('renderer: architecture steps with inline diagram links load walks chunk without nested anchors',()=>{
  const doc = {
    schema_version: 1,
    diagram_type: 'explainer',
    meta: { id: 'arch-steps', title: 'Arch steps', locale: 'en', allow_relative_links: true },
    answer: { summary: 'Walk the architecture.' },
    panels: [{
      id: 'p1',
      title: 'Flow',
      blocks: [
        { id: 'native-diagram', type: 'diagram', diagramType: 'architecture', spec: { schema_version: 1, diagram_type: 'architecture', meta: { title: 'System' }, components: [{ id: 'api', label: 'API', type: 'backend' }, { id: 'db', label: 'DB', type: 'database' }], connections: [{ id: 'read', from: 'api', to: 'db', label: 'read' }] } },
        { id: 'steps', type: 'steps', items: [
          { id: 's1', text: 'Call [API](node:native-diagram.api)' },
          { id: 's2', text: 'Read [DB](node:native-diagram.db)' },
        ] },
      ],
    }],
    sources: [],
  };
  const archResources = resources();
  archResources.preparedDiagrams.diagrams['native-diagram'] = { ...diagram, diagramType: 'architecture' };
  const html = renderExplainer(doc, archResources);
  const tree = parse(html);
  const chunks = all(tree,n=>n.tagName==='script' && attr(n,'data-explainer-chunk')).map(n=>attr(n,'data-explainer-chunk'));
  assert.ok(chunks.includes('walks'), `expected walks chunk for inline step links, got ${JSON.stringify(chunks)}`);

  const nestedDoc = structuredClone(doc);
  nestedDoc.panels[0].blocks[1].items = [
    { id: 's1', text: 'If [maintenance mode](guide.html) is off, start the API.', target: { diagram: 'native-diagram', node: 'api' } },
    { id: 's2', text: '[Only guide](guide.html)', target: { diagram: 'native-diagram', node: 'db' } },
    { id: 's3', text: 'Open [Docs](https://example.com)', target: { diagram: 'native-diagram', node: 'api' } },
  ];
  const nestedTree = parse(renderExplainer(nestedDoc, archResources));
  const stepLinks = all(nestedTree, n => n.tagName === 'a' && attr(n, 'data-diagram-link') === 'native-diagram');
  assert.equal(stepLinks.length, 3);
  for (const link of stepLinks) {
    assert.equal(all(link, child => child !== link && child.tagName === 'a').length, 0, 'diagram-link must not contain nested <a>');
    assert.ok(text(link).replace(/↗/g, '').trim().length > 0, 'diagram-link must retain a non-empty label');
  }
  const s1Heading = text(all(find(nestedTree, 's1'), n => n.tagName === 'b')[0]);
  assert.ok(s1Heading.startsWith('If maintenance mode is off, start the API.'), `authored sentence order must be preserved, got: ${s1Heading}`);
  const guideLinks = all(nestedTree, n => n.tagName === 'a' && attr(n, 'class') === 'local-page-link' && attr(n, 'href') === 'guide.html');
  assert.equal(guideLinks.length, 2, 'inline local-page links must remain intact as siblings');
  assert.equal(all(nestedTree, n => n.tagName === 'a' && attr(n, 'href') === 'https://example.com').length, 1);
});

test('renderer: resources fail closed and native previews preserve identity without leaking styles',()=>{
  assert.throws(()=>renderExplainer(fixture()),/Missing prepared native diagram/);
  const altered = resources(); altered.preparedDiagrams.diagrams['native-diagram'] = {...diagram,sha256:'false'};
  assert.throws(()=>renderExplainer(fixture(),altered),/Native child hash mismatch/);
  const tree = parse(renderExplainer(fixture(),resources()));
  assert.ok(find(tree,'preview-native-diagram-diagram-svg'));
  const preview = all(tree,node=>attr(node,'class')?.includes('diagram-preview'))[0];
  const styles = text(all(preview,node=>node.tagName === 'style')[0]);
  assert.match(styles,/\.preview-native-diagram\[data-theme="light"\]\{--native-ink:#123\}/);
  assert.match(styles,/\.preview-native-diagram:not\(\[data-theme\]\)\{--native-ink:#123\}/);
  assert.doesNotMatch(styles,/\.preview-native-diagram \[data-theme="light"\]/);
  assert.match(styles,/\.preview-native-diagram\[data-theme="dark"\]/);
  assert.doesNotMatch(styles,/height:100vh/);
  assert.equal(attr(all(tree,node=>attr(node,'data-diagram-link') === 'native-diagram')[0],'data-diagram-edges'),'["write"]');
});

test('renderer: native CSS cannot close the preview style element early', () => {
  for (const close of ['</style >', '</STYLE\n>', '</style/x>', '</sty/**/le >', '</sty<style>le >']) {
    const prepared = resources();
    const styles = '<style>text{--sample:"' + close + '<span id=escaped>outside</span>";fill:red}</style>';
    prepared.preparedDiagrams.diagrams['native-diagram'] = { ...diagram, styles };
    const tree = parse(renderExplainer(fixture(), prepared));
    assert.ok(!find(tree, 'escaped'), close);
    const preview = find(tree, 'native-diagram');
    assert.match(text(all(preview, node => node.tagName === 'style')[0]), /fill:red/);
    assert.ok(find(preview, 'preview-native-diagram-diagram-svg'));
  }
});

test('renderer: no-script content includes scope, system theme and inert operation controls',()=>{
  const tree = parse(renderExplainer(fixture(),resources()));
  assert.equal(attr(all(tree,node=>node.tagName === 'html')[0],'data-theme'),undefined,'default must follow system even before JavaScript');
  assert.ok(find(tree,'answer'));
  const eligible = (node,ancestorInert=false,dialog=false) => {
    const inert = ancestorInert || attr(node,'class')?.split(' ').includes('interactive');
    const inDialog = dialog || node.tagName === 'dialog';
    if(['button','input','textarea'].includes(node.tagName)) assert.ok(inert || inDialog,`${node.tagName} ${attr(node,'data-option') || ''} would expose an inert noJS control`);
    (node.childNodes || []).forEach(child=>eligible(child,inert,inDialog));
  };
  eligible(tree);
  const previewStyles = text(all(tree,node=>node.tagName === 'style' && node.parentNode?.attrs?.some(attribute=>attribute.value.includes('diagram-preview')))[0]);
  assert.match(previewStyles,/@media\(prefers-color-scheme:dark\)/);
  assert.match(previewStyles,/@media print/);
  assert.equal(all(tree,node=>node.tagName === 'script' && attr(node,'type') === 'application/json').length,4,'prepared bundle, reader metadata and software notices');
});

test('renderer: multiple native diagrams retain independent preview IDs and original payload hashes',()=>{
  const input = fixture();
  input.panels.push({id:'second-panel',title:'What is the second view?',blocks:[{id:'second-diagram',type:'diagram',diagramType:'architecture',spec:{}}]});
  const prepared = resources(); prepared.preparedDiagrams.diagrams['second-diagram'] = {...diagram,spec:{meta:{title:'Second actual view'}}};
  const tree = parse(renderExplainer(input,prepared));
  assert.ok(find(tree,'preview-native-diagram-arrow'));
  assert.ok(find(tree,'preview-second-diagram-arrow'));
  assert.equal(all(tree,node=>attr(node,'id')).length,new Set(all(tree,node=>attr(node,'id')).map(node=>attr(node,'id'))).size);
  const bundle = payload(tree,'archify-explainer-prepared');
  assert.equal(bundle.preparedDiagrams.diagrams['native-diagram'].html,nativeHtml);
  assert.equal(bundle.preparedDiagrams.diagrams['second-diagram'].html,nativeHtml);
  const manifest = payload(tree,'explainer-manifest');
  assert.equal(Object.keys(manifest.children).length,2);
  assert.equal(manifest.children['native-diagram'].sha256,manifest.children['second-diagram'].sha256);
});

 test('renderer: content revision changes for frozen resources but ignores dependency filesystem relocation',()=>{
  const input = fixture(); const original = resources();
  const revision = values => payload(parse(renderExplainer(input,{...values,sourceText:'same authored draft'})),'explainer-manifest').revision;
  const initial = revision(original);
  const changedSource = resources(); changedSource.preparedSources.sources['code-source'].revision = 'different-git-revision';
  assert.notEqual(revision(changedSource),initial);
  const changedChild = resources(); const html = nativeHtml.replace('native','changed-native'); changedChild.preparedDiagrams.diagrams['native-diagram'] = {...diagram,html,sha256:sha(html),bytes:Buffer.byteLength(html)};
  assert.notEqual(revision(changedChild),initial);
  const changedImage = resources(); changedImage.preparedSources.assets.image.dataUrl += 'changed';
  assert.notEqual(revision(changedImage),initial);
  const relocated = resources(); relocated.preparedSources.dependencies = [{kind:'image',id:'image',sha256:'fixed-hash',bytes:10,path:'/one/location',mtime:1}];
  const same = resources(); same.preparedSources.dependencies = [{kind:'image',id:'image',sha256:'fixed-hash',bytes:10,path:'/another/location',mtime:9}];
  assert.equal(revision(relocated),revision(same));
  const reordered = resources(); reordered.preparedSources.sources = Object.fromEntries(Object.entries(reordered.preparedSources.sources).reverse());
  assert.equal(revision(reordered),initial);
  const reorderedDocument = Object.fromEntries(Object.entries(input).reverse());
  assert.equal(computeExplainerRevision({document:reorderedDocument,sourceText:'same authored draft',...original}),initial);
});

test('renderer: over-limit metrics disclose the excess and limit-only metrics imply no measurement',()=>{
  const input = fixture();
  input.panels[0].blocks = [{id:'overflow',type:'metric',label:'Requests',value:12,limit:10,unit:'requests',typical:true},{id:'capacity-only',type:'metric',label:'Capacity',limit:10,unit:'requests'}];
  const tree = parse(renderExplainer(input));
  const overflow = find(tree,'overflow');
  assert.equal(attr(all(overflow,node=>attr(node,'data-metric-status'))[0],'data-metric-status'),'over-limit');
  assert.match(text(overflow),/12requests/);
  assert.match(text(overflow),/Over limit by 2 requests/);
  assert.match(text(overflow),/Typical value/);
  assert.equal(all(find(tree,'capacity-only'),node=>node.tagName === 'meter').length,0);
  assert.match(text(find(tree,'capacity-only')),/Limit 10requests/);
  assert.equal(text(all(find(tree,'capacity-only'),node=>attr(node,'class') === 'metric-value')[0]),'Limit 10requests');
});

test('renderer: only Chinese pages get Chinese controls; other languages fall back to English',()=>{
  for (const [locale,expected] of [['es','Over limit by'],['ko','Over limit by'],['zh-TW','超限']]) {
    const input = fixture(); input.meta.locale = locale;
    input.panels[0].blocks = [{id:'overflow',type:'metric',label:'Requests',value:12,limit:10}];
    assert.match(text(find(parse(renderExplainer(input)),'overflow')),new RegExp(expected),locale);
  }
});

test('renderer: native diagram panels receive responsive space without changing the frozen native diagram',()=>{
  const input = fixture();
  input.panels.push({id:'text-only',title:'What stays in context?',blocks:[{id:'plain-only',type:'prose',text:'The narrative still provides the context.'}]});
  const tree = parse(renderExplainer(input,resources()));
  assert.ok(attr(find(tree,'panel-main'),'class').split(' ').includes('diagram-panel'));
  assert.ok(!attr(find(tree,'text-only'),'class').split(' ').includes('diagram-panel'));
  const bundle = payload(tree,'archify-explainer-prepared');
  assert.equal(bundle.preparedDiagrams.diagrams['native-diagram'].html,nativeHtml);
  assert.equal(bundle.preparedDiagrams.diagrams['native-diagram'].svg,diagram.svg);
  assert.equal(payload(tree,'explainer-manifest').children['native-diagram'].sha256,sha(nativeHtml));
});

test('renderer: native system-dark aliases exclude print rules and printing overrides the noJS dark selector',()=>{
  const prepared = resources();
  prepared.preparedDiagrams.diagrams['native-diagram'] = {...diagram,styles:diagram.styles+'<style>@media print{:root,[data-theme="dark"],[data-theme="light"]{--native-ink:#456}}</style>'};
  const tree = parse(renderExplainer(fixture(),prepared));
  const preview = all(tree,node=>attr(node,'class')?.split(' ').includes('diagram-preview'))[0];
  const styles = text(all(preview,node=>node.tagName === 'style')[0]);
  const darkAlias = styles.match(/@media\(prefers-color-scheme:dark\)\{([^}]+\{[^}]+\})\}/)[1];
  assert.match(darkAlias,/--native-ink:#eee/);
  assert.doesNotMatch(darkAlias,/--native-ink:#456/,'print declarations must not change screen-dark aliases');
  assert.match(styles,/@media print\{\.preview-native-diagram,\.preview-native-diagram\[data-theme\],\.preview-native-diagram:not\(\[data-theme\]\)\{/);
  assert.equal(payload(tree,'archify-explainer-prepared').preparedDiagrams.diagrams['native-diagram'].html,nativeHtml);
});

test('renderer: source markers number first appearances including blank labels and remain plain text',()=>{
 const input=fixture();input.answer={summary:'Read [second](source:external).',reasons:['Keep [](source:code-source) nearby.'],scope:'Scope [](source:external)'};input.panels[0].blocks=[{id:'text',type:'prose',text:'Again [second](source:external) and [](source:example).'}];
 const tree=parse(renderExplainer(input,resources()));const markers=all(tree,n=>n.tagName==='sup'&&attr(n,'class')==='cite');
 assert.deepEqual(markers.map(text),['1','2','1','1','3']);assert.deepEqual(markers.map(n=>attr(n.childNodes[0],'href')),['#source-external','#source-code-source','#source-external','#source-external','#source-example']);
 assert.ok(text(find(tree,'answer')).includes('Read second1.'));assert.deepEqual(all(tree,n=>n.tagName==='li'&&attr(n,'id')?.startsWith('source-')).map(n=>attr(n,'id')),['source-external','source-code-source','source-example','source-inference','source-measurement']);
 assert.equal(all(tree,n=>attr(n,'data-source-status')).length,0);assert.doesNotMatch(text(find(tree,'source-code-source')),/checked|verified/);
});

test('literal snippets render as copyable code and table corners keep their header',()=>{
  const input=fixture();input.panels[0].blocks.push({id:'snippet',type:'snippet',language:'bash',title:'Run tests',text:'echo "<b>"'});input.panels[0].blocks[3].labelColumn='Criterion';
  const tree=parse(renderExplainer(input,resources()));
  const block=find(tree,'snippet');
  assert.equal(text(all(block,node=>node.nodeName==='code'&&attr(node,'class')==='language-bash')[0]),'echo "<b>"');
  assert.ok(all(block,node=>attr(node,'data-copy')!==undefined).length);
  assert.match(text(all(block,node=>attr(node,'class')==='snippet-label')[0]),/Run tests/);
  assert.equal(text(all(find(tree,'comparison'),node=>node.nodeName==='th')[0]),'Criterion');
});

test('renderer: shared pages omit disposable native checker filenames but retain evidence',()=>{
  const prepared=resources();
  const check={ok:true,file:'/private/build-user/scratch/diagram.html',artifact:{sha256:diagram.sha256},composition:{profile:'standard'}};
  prepared.preparedDiagrams.diagrams['native-diagram']={...diagram,checks:{check}};
  const tree=parse(renderExplainer(fixture(),{...prepared,sourcePath:'/published/draft.json',pageDirectory:'/published'}));
  const frozen=payload(tree,'archify-explainer-prepared'),manifest=JSON.parse(text(find(tree,'explainer-manifest')));
  for(const saved of [frozen.preparedDiagrams.diagrams['native-diagram'].checks.check,manifest.children['native-diagram'].checks.check]){
    assert.equal('file' in saved,false);assert.equal(saved.ok,true);assert.deepEqual(saved.artifact,check.artifact);assert.deepEqual(saved.composition,check.composition);
  }
  assert.equal(prepared.preparedDiagrams.diagrams['native-diagram'].checks.check.file,check.file);
});


test('renderer: diagnostics are omitted from the shared manifest and payload',()=>{
  const diagnostics=[{code:'writing/test',severity:'warning',subject:{input:'/author/draft.md',output:'/published/page.html'}}];
  const tree=parse(renderExplainer(fixture(),{...resources(),diagnostics,sourcePath:'/author/draft.md',pageDirectory:'/published'}));
  const frozen=payload(tree,'archify-explainer-prepared'),manifest=JSON.parse(text(find(tree,'explainer-manifest')));
  assert.equal(frozen.diagnostics, undefined); assert.equal(manifest.diagnostics, undefined); assert.ok(!JSON.stringify(frozen).includes('/author/draft.md')); assert.ok(!JSON.stringify(manifest).includes('/author/draft.md'));
});

test('renderer: Windows cross-volume source locations are omitted instead of exposed',()=>{
  const diagnostics=[{code:'writing/test',severity:'warning',subject:{input:'D:\\author\\draft.md'}}];
  const document=fixture(),sourceText=JSON.stringify(document),prepared=resources();
  const preparedBundle={...prepared,document,sourceText,diagnostics,sourcePath:'D:\\author\\draft.md',baseDir:'D:\\author',dependencies:[{kind:'image',id:'image',path:'D:\\author\\example.png'}]};
  const tree=parse(renderExplainer(document,{...prepared,sourceText,preparedBundle,diagnostics,pageDirectory:'C:\\published'}));
  const frozen=payload(tree,'archify-explainer-prepared'),manifest=JSON.parse(text(find(tree,'explainer-manifest')));
  assert.equal(frozen.sourcePath,undefined);assert.equal(frozen.baseDir,null);assert.equal(frozen.dependencies[0].path,null);assert.equal(manifest.diagnostics,undefined);
});


test('renderer: page titles render validated inline content in reading order with plain browser text',()=>{
  const input=fixture();
  input.meta.title='Why `GET <key>` **now**? [Guide](source:external) [1 ms](typical:Illustrative only) [Details](block:panel-main) [API](node:native-diagram.api)';
  input.answer.summary='The [excerpt](source:code-source) follows the title.';
  input.panels[0].title='How does `cache.get()` **work**?[](source:external) [2 ms](typical:Estimated)';
  const tree=parse(renderExplainer(input,resources())),heading=all(tree,node=>node.tagName==='h1')[0];
  const masthead=all(tree,node=>node.tagName==='header'&&attr(node,'class')==='masthead')[0];
  const panel=find(tree,'panel-main'),panelIdLink=all(panel,node=>attr(node,'class')==='panel-id')[0];
  const code=all(heading,node=>node.tagName==='code')[0];
  assert.ok(code,'the page heading must render its validated inline code');
  assert.equal(text(code),'GET <key>');
  assert.equal(text(all(heading,node=>node.tagName==='strong')[0]),'now');
  assert.equal(text(all(tree,node=>node.tagName==='title')[0]),'Why GET <key> now? Guide 1 ms Details API · Archify');
  assert.equal(attr(masthead,'data-title'),'Why GET <key> now? Guide 1 ms Details API');
  assert.equal(attr(panel,'data-title'),'How does cache.get() work? 2 ms');
  assert.equal(attr(panelIdLink,'aria-label'),'How does cache.get() work? 2 ms');
  assert.equal(text(all(panel,node=>node.tagName==='h2').flatMap(h=>all(h,n=>n.tagName==='code'))[0]),'cache.get()');
  assert.ok(all(heading,node=>attr(node,'href')==='#panel-main').length);
  assert.equal(attr(all(heading,node=>attr(node,'data-diagram-link')==='native-diagram')[0],'data-diagram-hash'),'focus=api');
  assert.equal(text(all(heading,node=>attr(node,'href')==='#source-external')[0]),'1');
  assert.equal(attr(find(tree,'source-external'),'value'),'1');
  assert.equal(attr(find(tree,'source-code-source'),'value'),'2');
  assert.ok(all(heading,node=>attr(node,'href')==='#explainer-typical-1').length);
  assert.match(text(find(tree,'explainer-typical-1')),/Illustrative only/);
  assert.match(text(find(tree,'explainer-typical-3')),/not measured here/);
  assert.deepEqual(payload(tree,'archify-explainer-prepared').document,input,'rendering must not rewrite the canonical title');
});

test('renderer: inline reader keeps parsing after a Live Server style injection before the first closing body tag',()=>{
  const html=renderExplainer(fixture(),resources());
  const reader=scanHtml(html).scripts.find(script=>!script.attrs.type);
  assert.ok(reader,'the rendered page carries one executable reader script');
  assert.equal(/<\/body>/i.test(reader.text),false,'the serialized reader must not contain a literal closing body tag');
  const injected=html.replace(/<\/body>/i,'<script src="/livereload.js"></script></body>');
  const injectedReader=scanHtml(injected).scripts.find(script=>!script.attrs.type);
  assert.ok(injectedReader,'the reader script survives the injection');
  assert.doesNotThrow(()=>new Script(injectedReader.text),'a reload script injected before the first closing body tag must not cut the reader script short');
});

test('renderer: walkthrough step with both inline diagram link and explicit target prefers data-step-target',()=>{
  const input=fixture();
  const base=resources();
  base.preparedDiagrams.diagrams['native-diagram'].semantic.nodes.push({id:'db',label:'DB'});
  input.panels[0].blocks.push({
    id:'walk-step-target',
    type:'steps',
    items:[
      {
        text:'After checking [DB](node:native-diagram.db), start the API.',
        target:{diagram:'native-diagram',node:'api'},
      },
      {
        text:'Verify health.',
        target:{diagram:'native-diagram',node:'api'},
      },
    ],
  });
  const html=renderExplainer(input,base);
  const tree=parse(html);
  const items=all(find(tree,'walk-step-target'),node=>node.tagName==='li');
  assert.equal(items.length,2);
  const firstLinks=all(items[0],node=>node.tagName==='a');
  assert.equal(firstLinks.length,2,'inline prose link and explicit step target link stay adjacent siblings');
  assert.equal(attr(firstLinks[0],'data-diagram-hash'),'focus=db');
  assert.equal(attr(firstLinks[0],'data-step-target'),undefined);
  assert.equal(attr(firstLinks[1],'data-diagram-hash'),'focus=api');
  assert.equal(attr(firstLinks[1],'data-step-target'),'true');
  assert.match(text(items[0]),/After checking DB.*, start the API\./);
  assert.equal(attr(all(items[1],node=>node.tagName==='a')[0],'data-step-target'),'true');
  assert.match(html,/\.diagram-link\[data-step-target\]/);
});

test('renderer and checker: zh-TW family emits Traditional Chinese chrome while zh-CN and en stay untouched',()=>{
  const build = locale => {
    const input = fixture();
    input.meta.locale = locale;
    input.panels[0].blocks.push(
      {id:'cmp',type:'comparison',columns:['Option A'],rows:[{id:'r1',label:'Cost',cells:[{text:'Higher',assessment:'caution'}]}]},
      {id:'diff-blk',type:'diff',text:'--- a/app.js\n+++ b/app.js\n@@ -1 +1 @@\n-old\n+new\n'},
    );
    const prepared = resources();
    prepared.preparedSources.sources['code-source'].revision = 'abc1234567890';
    return { html: renderExplainer(input, prepared), input };
  };
  const simplifiedChrome = ['结论','个面板','个来源','张图已通过结构校验','代码固定在提交','打印 / PDF','导出','样式','打开交互图','查看追问','保存追问','有代价','代码改动','跳至正文','主题','典型值说明','复制失败，请手动复制选中文本'];
  for (const locale of ['zh-TW','zh-Hant','zh-HK','zh-MO','zh-Hant-TW','ZH-TW']) {
    assert.equal(explainerLocaleKey(locale),'zh-TW',locale);
    const { html } = build(locale);
    const tree = parse(html);
    assert.deepEqual(payload(tree,'explainer-reader-words'),EXPLAINER_READER_WORDS['zh-TW'],locale);
    for (const expected of ['結論','1 個面板','5 個來源','1 張圖已通過結構驗證','程式碼固定於提交 abc1234','列印 / PDF','匯出','樣式','開啟互動圖','檢視追問','儲存追問','有代價','程式碼變更','跳至本文','主題','典型值說明','複製失敗，請手動複製選取的文字。']) {
      assert.ok(html.includes(expected),`${locale} missing "${expected}"`);
    }
    for (const leaked of simplifiedChrome) {
      assert.ok(!html.includes(leaked),`${locale} leaked Simplified string "${leaked}"`);
    }
    assert.ok(!checkExplainerHtml(html).diagnostics.some(d => d.code === 'explainer/reader-words'),`${locale} reader words must validate`);
    const swapped = html.replace(
      /(<script type="application\/json" id="explainer-reader-words">)([\s\S]*?)(<\/script>)/,
      (_, open, body, close) => `${open}${JSON.stringify(EXPLAINER_READER_WORDS.zh)}${close}`,
    );
    assert.ok(checkExplainerHtml(swapped).diagnostics.some(d => d.code === 'explainer/reader-words'),`${locale} must reject Simplified reader words`);
  }
  for (const locale of ['zh-CN','zh','zh-Hans']) {
    assert.equal(explainerLocaleKey(locale),'zh',locale);
    const { html } = build(locale);
    assert.deepEqual(payload(parse(html),'explainer-reader-words'),EXPLAINER_READER_WORDS.zh,locale);
    for (const expected of ['结论','1 个面板','5 个来源','1 张图已通过结构校验','代码固定在提交 abc1234','打印 / PDF','跳至正文']) {
      assert.ok(html.includes(expected),`${locale} missing "${expected}"`);
    }
    assert.ok(!checkExplainerHtml(html).diagnostics.some(d => d.code === 'explainer/reader-words'),`${locale} reader words must validate`);
  }
  assert.equal(explainerLocaleKey('en'),'en');
  assert.equal(explainerLocaleKey('es'),'en');
  const { html: enHtml } = build('en');
  assert.deepEqual(payload(parse(enHtml),'explainer-reader-words'),EXPLAINER_READER_WORDS.en);
  assert.ok(enHtml.includes('Print / PDF'));
  assert.ok(enHtml.includes('1 panel'));
  assert.ok(!checkExplainerHtml(enHtml).diagnostics.some(d => d.code === 'explainer/reader-words'));
});

test('an ordered list renders the number it starts from', () => {
  const lists = content => renderExplainer(parseExplainer(`# Steps {#steps}\n\nAnswer.\n\n## Which? {#which}\n\n${content}\n`).document).match(/<ol class="text-list".*?<\/ol>/gs);
  assert.deepEqual(lists('1. One\n\nText.\n\n2. Two\n3. Three'), [
    '<ol class="text-list"><li>One</li></ol>',
    '<ol class="text-list" start="2"><li>Two</li><li>Three</li></ol>'
  ]);
  assert.deepEqual(lists('0. Zero'), ['<ol class="text-list" start="0"><li>Zero</li></ol>']);
  // The visible numbers come from CSS. Only the built-in counter follows `start`.
  const css = fs.readFileSync(new URL('../archify/explainer/reader.css', import.meta.url), 'utf8');
  assert.match(css, /ol\.text-list li::before\{content:counter\(list-item\)/);
});
