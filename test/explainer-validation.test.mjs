import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseExplainer} from '../archify/explainer/parse.mjs';
import {validateExplainer} from '../archify/explainer/validate.mjs';
import {prepareExplainer} from '../archify/explainer/prepare.mjs';
import {renderExplainer} from '../archify/explainer/render.mjs';
import {checkExplainerHtml} from '../archify/explainer/check.mjs';
import {applyRepairChanges} from '../archify/renderers/shared/reference-repair.mjs';
import {collectExplanations} from '../archify/renderers/shared/diagram-semantics.mjs';
import {NODE_COLLECTIONS} from '../archify/renderers/shared/node-collections.mjs';
import {verifyRepositoryEvidence} from '../archify/renderers/shared/repository-evidence.mjs';
import {createScratchDirectory} from './helpers/scratch-directory.mjs';

const base=()=>({schema_version:1,diagram_type:'explainer',meta:{id:'artifact',title:'Cache explanation'},answer:{summary:'Read the cache first.'},panels:[{id:'reasoning',title:'Why does it work?',blocks:[{id:'claim',type:'prose',text:'A cache stores a temporary copy.'}]}],sources:[{id:'evidence',title:'Stated facts'}]});
const blocks=document=>document.panels[0].blocks;
const check=(document,code)=>{const result=validateExplainer(document);assert.equal(result.ok,false);const issue=result.diagnostics.find(issue=>issue.code===`explainer/${code}`);assert.ok(issue,JSON.stringify(result.diagnostics));assert.ok(issue.subject.line>=1);assert.ok(issue.subject.component);assert.ok(issue.evidence.reason);assert.ok(issue.evidence.example);return issue;};

test('the native node collections match the schemas and serve all three readers', () => {
  const schemas = new URL('../archify/schemas/', import.meta.url);
  const examples = new URL('../archify/examples/', import.meta.url);
  const readJson = (directory, file) => JSON.parse(fs.readFileSync(new URL(file, directory), 'utf8'));
  const exampleFiles = fs.readdirSync(examples).sort();
  const schemaCollections = {};
  for (const file of fs.readdirSync(schemas).filter(name => name.endsWith('.schema.json'))) {
    const schema = readJson(schemas, file);
    const family = schema.properties?.diagram_type?.const;
    if (!family || family === 'explainer' || family === 'canvas') continue;
    // The required node array is the one whose items carry IDs and source references.
    const collections = schema.required.filter(key => {
      const fields = schema.properties[key].items?.properties;
      return fields?.id && fields.sources;
    });
    assert.equal(collections.length, 1, family);
    schemaCollections[family] = collections[0];
  }
  assert.deepEqual(NODE_COLLECTIONS, schemaCollections);

  for (const [family, collection] of Object.entries(schemaCollections)) {
    const example = exampleFiles.find(file => file.endsWith(`.${family}.json`));
    assert.ok(example, family);
    const spec = readJson(examples, example);
    const node = spec[collection][0];
    const explanation = 'Read this node first.';
    assert.deepEqual(collectExplanations(family, { [collection]: [{ id: node.id, explanation }] }),
      { [node.id]: explanation }, family);

    const invalidEvidenceSpec = structuredClone(spec);
    delete invalidEvidenceSpec.meta.repository;
    invalidEvidenceSpec[collection][0].sources = [{ path: 'README.md' }];
    assert.throws(() => verifyRepositoryEvidence(family, invalidEvidenceSpec), error => {
      const [issue] = error.archifyDiagnostics;
      assert.equal(issue.code, 'repository-evidence/repository-required', family);
      assert.equal(issue.subject.collection, collection, family);
      return true;
    });

    const draft = base();
    blocks(draft)[0].text = `Read [the first node](node:native-diagram.${node.id}).`;
    blocks(draft).push({ id: 'native-diagram', type: 'diagram', diagramType: family, spec });
    const result = validateExplainer(draft);
    assert.equal(result.ok, true, `${family}: ${JSON.stringify(result.diagnostics)}`);
  }
});

test('Explainer verifies one page-level repair for duplicate edge references in two steps', async () => {
  const draft = base();
  const native = {
    schema_version: 1, diagram_type: 'dataflow',
    meta: { title: 'Record flow', output: 'record-flow.html' },
    stages: ['Source', 'Transform', 'Store'].map(label => ({ label })),
    nodes: ['source', 'transform', 'store'].map((id, stage) => ({ id, label: id, type: 'backend', stage, row: 1 })),
    flows: [
      { id: 'load', from: 'source', to: 'transform', label: 'Load' },
      { id: 'save', from: 'transform', to: 'store', label: 'Save' },
    ],
  };
  const step = (id, edges) => ({ id, text: 'Follow the selected flows.', target: { diagram: 'record-flow', edges } });
  const items = [step('first', ['save', 'load', 'save', 'load']), step('second', ['load', 'save', 'load'])];
  blocks(draft).push({ id: 'record-flow', type: 'diagram', diagramType: 'dataflow', spec: native },
    { id: 'steps', type: 'steps', items });
  const prepare = document => prepareExplainer(JSON.stringify(document, null, 2), {
    inputPath: 'record.explainer.json', quality: 'showcase',
  });

  let repair;
  await assert.rejects(prepare(draft), error => {
    const diagnostics = error.archifyDiagnostics;
    assert.ok(diagnostics.every(({ code }) => code === 'explainer/duplicate-reference'), JSON.stringify(diagnostics));
    const [primary, ...others] = diagnostics.filter(({ evidence }) => evidence.verifiedRepair);
    assert.equal(others.length, 0);
    assert.ok(primary);
    repair = primary.evidence.verifiedRepair;
    assert.deepEqual(repair, { kind: 'optional-step-edge-dedup', scope: 'complete-explainer-compile', changes: [
      { op: 'replace', path: '/panels/0/blocks/2/items/0/target/edges', value: ['save', 'load'] },
      { op: 'replace', path: '/panels/0/blocks/2/items/1/target/edges', value: ['load', 'save'] },
    ] });
    assert.equal(diagnostics.length, 3);
    for (const { evidence } of diagnostics.filter(issue => issue !== primary)) {
      assert.equal(evidence.verifiedRepairAt, primary.subject.path);
    }
    return true;
  });
  const repaired = structuredClone(draft);
  applyRepairChanges(repaired, repair.changes);
  const prepared = await prepare(repaired);
  assert.deepEqual(blocks(prepared.document)[2].items, blocks(repaired)[2].items);
  const receipt = checkExplainerHtml(renderExplainer(prepared.document, { ...prepared, preparedBundle: prepared }));
  assert.equal(receipt.ok, true, JSON.stringify(receipt.diagnostics));
  assert.equal(receipt.composition.nativeDiagrams[0].receipt.ok, true);

  const overLimit = structuredClone(draft);
  blocks(overLimit)[2].items = Array.from({ length: 9 }, (_, index) => step(`step-${index}`, ['load', 'load']));
  await assert.rejects(prepare(overLimit), error => {
    assert.equal(error.archifyDiagnostics.length, 9);
    assert.ok(error.archifyDiagnostics.every(({ code, evidence }) =>
      code === 'explainer/duplicate-reference' && !evidence.verifiedRepair));
    return true;
  });

  native.flows[0].to = 'missing-transform';
  await assert.rejects(prepare(draft), error => {
    assert.equal(error.archifyDiagnostics.length, 3);
    assert.ok(error.archifyDiagnostics.every(({ code, evidence }) =>
      code === 'explainer/duplicate-reference' && !evidence.verifiedRepair && !evidence.verifiedRepairAt));
    return true;
  });
  applyRepairChanges(draft, repair.changes);
  await assert.rejects(prepare(draft), error =>
    error.archifyDiagnostics.some(({ evidence }) => evidence.native?.code === 'dataflow/unknown-endpoint'));
});

test('generated schema rejects injected execution, resources and author approval fields',()=>{
  for(const [path,property,value]of [['document','preparedSources',{}],['source','verified',true],['block','html','<script>bad()</script>']]) {
    const d=base();if(path==='document')d[property]=value;else if(path==='source')d.sources[0][property]=value;else if(path==='block')blocks(d)[0][property]=value;
    const issue=check(d,'schema-additionalProperties');assert.match(issue.subject.path,new RegExp(`/${property}$`));
  }
});

test('comparison assessments remain per cell and invalid widths locate the offending row',()=>{
  const d=base();blocks(d).push({id:'compare',type:'comparison',columns:['A','B'],rows:[{id:'cost',label:'Cost',cells:[{text:'Low',assessment:'good'},{text:'High',assessment:'bad'}]}]});assert.equal(validateExplainer(d).ok,true);blocks(d)[1].rows[0].cells.pop();const issue=check(d,'table-width');assert.equal(issue.subject.path,'/panels/0/blocks/1/rows/0/cells');
});

test('inline safety keeps literal code and diff untouched while rejecting HTML and unsafe links',()=>{
  const d=base();blocks(d)[0].text='Literal `<script>` is code; [safe](https://example.com).';blocks(d).push({id:'diff',type:'diff',text:'+<script>literal diff</script>\n-[link](javascript:bad)'});assert.equal(validateExplainer(d).ok,true);
  blocks(d)[0].text='<script>bad()</script>';assert.equal(validateExplainer(d).ok,false);
  blocks(d)[0].text='[bad](javascript:alert(1))';assert.ok(validateExplainer(d).diagnostics.some(diagnostic=>diagnostic.code==='explainer/inline-target'));
});

test('diagram references name real diagram blocks and inline topology nodes',()=>{
  const parsed=parseExplainer('# Request\n\nRead the cache.\n\n## How? {#how}\n\n@sequence id=flow\n| actor api | API | backend |\n| actor redis | Redis | database |\n| api | redis | GET key |\n\nRead [Redis](node:flow.redis).\n\n@steps id=steps\n| lookup | Lookup | | flow | redis | | api-to-redis-1 |');assert.ok(parsed.document,JSON.stringify(parsed.diagnostics));assert.equal(validateExplainer(parsed.document).ok,true);
  blocks(parsed.document)[1].text='Read [missing](node:flow.missing).';check(parsed.document,'diagram-node');blocks(parsed.document)[1].text='Read [invalid](node:steps.redis).';check(parsed.document,'unresolved-reference');
});

test('native collection errors stay structured before resolving forward node references',()=>{
  for(const type of ['architecture','workflow','sequence','lifecycle','erd','class','timeline','waterfall','dataflow','tree']) {
    const key={architecture:'components',sequence:'participants',lifecycle:'states',erd:'entities',class:'types',timeline:'events',waterfall:'spans'}[type]||'nodes';
    for(const value of [{},[null]]) {
      const d=base();blocks(d)[0].text='Read [node](node:flow.api).';
      blocks(d).push({id:'flow',type:'diagram',diagramType:type,nodeBlocks:{api:'claim'},spec:{schema_version:type==='workflow'?2:1,diagram_type:type,meta:{title:'Malformed'},[key]:value}});
      const before=JSON.stringify(d),result=validateExplainer(d);
      assert.equal(result.ok,false);
      const native=result.diagnostics.find(issue=>issue.code.startsWith('explainer/native-schema/'));
      assert.ok(native,JSON.stringify(result.diagnostics));
      assert.match(native.subject.path,/^\/panels\/0\/blocks\/1\/spec/);
      assert.ok(native.evidence.reason);assert.ok(native.evidence.example);
      assert.equal(result.diagnostics.some(issue=>issue.code==='explainer/diagram-node'),false,'invalid topology must not produce misleading missing-node errors');
      assert.equal(JSON.stringify(d),before);
    }
  }
});

test('inline schema diagnostics use authored positions for the spec root and its leaves', () => {
  const document = base();
  const spec = { schema_version: 1, diagram_type: 'tree', meta: { title: 'Hierarchy', output: 7 },
    nodes: [{ id: 'root', label: 7 }] };
  blocks(document).push({ id: 'tree', type: 'diagram', diagramType: 'tree', spec });
  const prefix = '/panels/0/blocks/1/spec';
  const leaf = `${prefix}/nodes/0/label`;
  const json = JSON.stringify(document, null, 2);
  const markdown = `# Page\n\nAnswer.\n\n## Why?\n\nA paragraph.\n\n@tree id=tree spec='${JSON.stringify(spec)}'\n`;
  for (const [source, inputPath] of [[json, 'page.json'], [markdown, 'page.md']]) {
    const parsed = parseExplainer(source, { inputPath });
    assert.ok(parsed.document, JSON.stringify(parsed.diagnostics));
    const before = JSON.stringify(parsed.document);
    const { diagnostics } = validateExplainer(parsed.document, { inputPath, sourceMap: parsed.sourceMap });
    const issue = diagnostics.find(item => item.code === 'explainer/native-schema/type' && item.subject.path === leaf);
    assert.ok(issue, JSON.stringify(diagnostics));
    assert.equal(issue.subject.input, inputPath);
    assert.equal(issue.subject.line, parsed.sourceMap[leaf].line);
    assert.equal(issue.evidence.native.subject.path, '/nodes/0/label');
    assert.deepEqual(issue.supportedFixes, [`use "string" at ${leaf}`]);
    const outputPath = `${prefix}/meta/output`;
    const output = diagnostics.find(item => item.code === 'explainer/native-schema/type' && item.subject.path === outputPath);
    assert.equal(output?.subject.line, parsed.sourceMap[outputPath].line);
    assert.deepEqual(output?.supportedFixes, [`use "string" at ${outputPath}`]);
    assert.equal(JSON.stringify(parsed.document), before);
  }
  delete spec.nodes;
  const parsed = parseExplainer(JSON.stringify(document, null, 2));
  const root = validateExplainer(parsed.document, { sourceMap: parsed.sourceMap }).diagnostics
    .find(item => item.code === 'explainer/native-schema/required');
  assert.equal(root.subject.path, prefix);
  assert.equal(root.subject.line, parsed.sourceMap[prefix].line);
});

test('Showcase validates external native metadata before replacing the output path', async () => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'explainer-external-schema-'));
  const inputPath = path.join(dir, 'page.explainer.json');
  const external = path.join(dir, 'team.tree.json');
  const document = base();
  blocks(document).push({ id: 'team', type: 'diagram', diagramType: 'tree', source: 'team.tree.json' });
  const tree = { schema_version: 1, diagram_type: 'tree', meta: { title: 'Team', output: 123 },
    nodes: [{ id: 'lead', label: 'Lead' }] };
  fs.writeFileSync(external, JSON.stringify(tree));

  const prepare = quality => prepareExplainer(JSON.stringify(document, null, 2), { inputPath, quality });
  await assert.rejects(prepare('showcase'), error => {
    const [issue] = error.archifyDiagnostics;
    assert.equal(issue.code, 'explainer/diagram-schema');
    assert.equal(issue.subject.input, external);
    assert.equal(issue.subject.path, '/meta/output');
    assert.equal(issue.evidence.origin.input, inputPath);
    assert.equal(issue.evidence.origin.path, '/panels/0/blocks/1/source');
    return true;
  });

  assert.ok((await prepare('standard')).preparedDiagrams.diagrams.team);
  tree.meta.output = 'team.html';
  fs.writeFileSync(external, JSON.stringify(tree));
  assert.ok((await prepare('showcase')).preparedDiagrams.diagrams.team);
});

test('writing warnings are configurable and literal code is excluded from prose rules',()=>{
  const d=base();blocks(d)[0].text='进行检查，大量请求。';const warn=validateExplainer(d);assert.equal(warn.ok,true);assert.ok(warn.diagnostics.some(entry=>entry.code==='explainer/writing-light-verb'));assert.equal(validateExplainer(d,{writingMode:'strict'}).ok,false);assert.deepEqual(validateExplainer(d,{writingMode:'off'}).diagnostics,[]);blocks(d)[0].text='`进行检查，大量请求。`';assert.deepEqual(validateExplainer(d).diagnostics,[]);
});

test('global interactive IDs and source anchors cannot collide',()=>{
  const d=base();blocks(d).push({id:'reasoning',type:'prose',text:'Another block.'});check(d,'duplicate-id');blocks(d)[1].id='explainer-typical-1';check(d,'reserved-id');blocks(d)[1].id='source-evidence';check(d,'reserved-id');
});

test('built-in answer is a legitimate block target while chrome IDs remain reserved',()=>{
  const d=base();blocks(d)[0].text='Read [answer](block:answer).';assert.equal(validateExplainer(d).ok,true);blocks(d)[0].id='board';check(d,'reserved-id');
});

test('prepared payload and enabled feedback tooltip IDs are reserved at the authored block', () => {
  const document = base();
  const block = blocks(document)[0];
  for (const feedback_links of [undefined, true, false]) {
    document.meta.feedback_links = feedback_links;
    block.id = 'archify-explainer-prepared';
    assert.equal(check(document, 'reserved-id').subject.path, '/panels/0/blocks/0/id');
    block.id = 'colophon-star-tip';
    if (feedback_links === false) assert.equal(validateExplainer(document).ok, true);
    else assert.equal(check(document, 'reserved-id').subject.path, '/panels/0/blocks/0/id');
  }
});

test('steps never silently discard a simultaneous node and route selection',()=>{
  const parsed=parseExplainer('# Request\n\nRead the cache.\n\n## How? {#how}\n\n@sequence id=flow\nactor api | API | backend\nactor redis | Redis | database\napi | redis | GET key\n\n@steps id=walkthrough\nlookup | Read cache');
  assert.ok(parsed.document,JSON.stringify(parsed.diagnostics));
  const step=blocks(parsed.document)[1].items[0];
  for(const target of [
    {diagram:'flow'},
    {diagram:'flow',node:'redis'},
    {diagram:'flow',route:['api','redis']},
    {diagram:'flow',edges:['api-to-redis-1']},
    {diagram:'flow',node:'redis',edges:['api-to-redis-1']},
    {diagram:'flow',route:['api','redis'],edges:['api-to-redis-1']},
  ]) {step.target=target;const result=validateExplainer(parsed.document);assert.equal(result.ok,true,JSON.stringify(result.diagnostics));}
  for(const target of [
    {diagram:'flow',node:'redis',route:['api','redis']},
    {diagram:'flow',node:'redis',route:['api','redis'],edges:['api-to-redis-1']},
  ]) {step.target=target;const issue=check(parsed.document,'diagram-target-exclusive');assert.equal(issue.subject.path,'/panels/0/blocks/1/items/0/target');assert.match(issue.evidence.example,/"node"/);assert.match(issue.evidence.example,/"route"/);}
});

test('source links resolve forward IDs and code requires a repository location',()=>{
 const d=base();blocks(d)[0].text='Read [facts](source:evidence) and [](source:evidence).';assert.equal(validateExplainer(d).ok,true);
 blocks(d)[0].text='[](source:missing)';check(d,'unresolved-reference');blocks(d)[0].text='Plain.';blocks(d).push({id:'code',type:'code',source:'evidence'});check(d,'code-source-kind');
});
test('answer accepts four reasons and local qualifications remain valid in strict writing mode',()=>{
 const d=base();d.answer.reasons=['Lower latency','Local transactions'];d.answer.scope='示例，未实测，仅供参考 [5 ms](typical:illustrative, not measured)';d.sources[0].title='illustrative, not measured';
 assert.deepEqual(validateExplainer(d).diagnostics,[]);
 for(const field of ['summary','reasons','body']){
   const changed=structuredClone(d);
   const text=field==='body'?'The counts are illustrative, not measured.':'示例中的请求共用一次调用，不代表结果会被缓存。';
   if(field==='summary')changed.answer.summary=text;
   if(field==='reasons')changed.answer.reasons=[text];
   if(field==='body')blocks(changed)[0].text=text;
   const result=validateExplainer(changed,{writingMode:'strict'});
   assert.equal(result.ok,true,JSON.stringify(result.diagnostics));
   assert.deepEqual(result.diagnostics,[]);
 }

 d.answer.reasons=Array(5).fill('Reason');check(d,'schema-maxItems');
});

test('a chart series length mismatch points at data/series',()=>{
  const d=base();
  blocks(d).push({id:'latency',type:'chart',data:{path:'latency.csv',kind:'bar',x:'day',y:['p50','p99'],series:['bar']}});
  const issue=check(d,'chart-series');
  assert.equal(issue.subject.path,'/panels/0/blocks/1/data/series');
  assert.equal(issue.code,'explainer/chart-series');
});

test('allow_relative_links is opt-in, validates boolean type, and blocks traversal and protocol injection',()=>{
  const d=base();
  blocks(d)[0].text='See [State](./resources/state.html#s1).';
  d.sources[0].url='./resources/state.html';
  const defaultResult=validateExplainer(d);
  assert.equal(defaultResult.ok,false);
  assert.ok(defaultResult.diagnostics.some(issue=>issue.code==='explainer/inline-target'));
  assert.ok(defaultResult.diagnostics.some(issue=>issue.code==='explainer/source-url'));

  d.meta.allow_relative_links=true;
  assert.equal(validateExplainer(d).ok,true);

  blocks(d)[0].text='See [Escape](../secret.html).';
  d.sources[0].url='javascript:alert(1)';
  const bad=validateExplainer(d);
  assert.equal(bad.ok,false);
  assert.ok(bad.diagnostics.some(issue=>issue.code==='explainer/inline-target'));
  assert.ok(bad.diagnostics.some(issue=>issue.code==='explainer/source-url'));

  d.meta.allow_relative_links='yes';
  const badType=validateExplainer(d);
  assert.equal(badType.ok,false);
  assert.ok(badType.diagnostics.some(issue=>issue.code==='explainer/schema-type'&&issue.subject.path==='/meta/allow_relative_links'));

  const parsed=parseExplainer('# Bundle\n\nOverview.\n\n@meta locale=en allow_relative_links=true\n@source sub title="Sub" url=./sub.html\n\n## More {#more}\n\nOpen [Sub](./sub.html#top).\n');
  assert.equal(parsed.diagnostics.length,0,JSON.stringify(parsed.diagnostics));
  assert.equal(parsed.document.meta.allow_relative_links,true);
  assert.equal(validateExplainer(parsed.document).ok,true);

  const badParsed=parseExplainer('# Bundle\n\nOverview.\n\n@meta allow_relative_links=maybe\n\n## More {#more}\n\nText.\n');
  assert.ok(badParsed.diagnostics.length>0);
});
