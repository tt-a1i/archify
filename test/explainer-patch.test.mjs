import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkExplainerHtml, scanHtml } from '../archify/explainer/check.mjs';
import { createHash } from 'node:crypto';
import { preparePanelPatch } from '../archify/explainer/patch.mjs';
import { packPageBundle, unpackPageBundle } from '../archify/explainer/page-bundle.mjs';
import { compileExplainerDiagram } from '../archify/explainer/diagrams.mjs';
import { parseExplainer } from '../archify/explainer/parse.mjs';
import { prepareExplainer, rebindPreparedBundle } from '../archify/explainer/prepare.mjs';
import { renderExplainer } from '../archify/explainer/render.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
const run = (args, env = process.env) => runCliInProcess(args, {
  maxBuffer: 64 * 1024 * 1024,
  env: { ...env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
});
const read=file=>unpackPageBundle(JSON.parse(scanHtml(fs.readFileSync(file,'utf8')).scripts.find(s=>s.attrs.id==='archify-explainer-prepared').text));
const manifest=file=>JSON.parse(scanHtml(fs.readFileSync(file,'utf8')).scripts.find(s=>s.attrs.id==='explainer-manifest').text);
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-explainer-patch-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
function fixture(){return {schema_version:1,diagram_type:'explainer',meta:{id:'patch-document',title:'What can change?',locale:'en'},answer:{summary:'One stable panel can be replaced.'},panels:[{id:'first',title:'What changes?',blocks:[{id:'first-text',type:'prose',text:'This text may change.'}]},{id:'second',title:'What stays?',blocks:[{id:'second-text',type:'prose',text:'This text remains exactly the same.'}]}],sources:[]};}
async function deliver(dir,doc=fixture(),options=[],env=process.env){const input=path.join(dir,'author.json'),artifact=path.join(dir,'original.html');fs.writeFileSync(input,JSON.stringify(doc,null,2)+'\n');const result=await run(['deliver','explainer',input,artifact,...options,'--json'],env);assert.equal(result.status,0,result.stdout+result.stderr);return {input,artifact};}
function patchedDraftText(input, replacementPath, panelIndex) { const draftText = fs.readFileSync(input, 'utf8'); const range = parseExplainer(draftText).sourceMap[`/panels/${panelIndex}`]; return draftText.slice(0, range.start) + fs.readFileSync(replacementPath, 'utf8') + draftText.slice(range.end); }

function stepEdgeDiagram() {
  return {
    schema_version: 1, diagram_type: 'dataflow', meta: { title: 'Record flow', output: 'flow.html' },
    stages: ['Source', 'Transform', 'Store'].map(label => ({ label })),
    nodes: ['source', 'transform', 'store'].map((id, stage) => ({ id, label: id, type: 'backend', stage, row: 1 })),
    flows: [
      { id: 'load', from: 'source', to: 'transform', label: 'Load' },
      { id: 'save', from: 'transform', to: 'store', label: 'Save' },
    ],
  };
}

test('panel patch verifies duplicate step edge repairs against retained diagrams with replacement paths', async t => {
  const dir = fs.realpathSync(temp(t));
  const doc = fixture();
  doc.panels[0].blocks.push({ id: 'flow', type: 'diagram', diagramType: 'dataflow', spec: stepEdgeDiagram() });
  const { input, artifact } = await deliver(dir, doc);
  const replacement = path.join(dir, 'replacement.json'), output = path.join(dir, 'patched.html');
  const original = fs.readFileSync(input, 'utf8');
  const panel = doc.panels[1];
  const step = (id, edges) => ({ id, text: 'Follow the selected flows.', target: { diagram: 'flow', edges } });
  panel.blocks.push({ id: 'steps', type: 'steps', items: [step('read', ['save', 'load', 'save']), step('store', ['load', 'save', 'load'])] });
  const patch = async (value, expectedStatus) => {
    fs.writeFileSync(replacement, JSON.stringify(value, null, 2));
    const result = await run(['patch', 'explainer', artifact, 'second', replacement, output, '--json']);
    assert.equal(result.status, expectedStatus, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const { diagnostics } = await patch(panel, 1);
  const paths = ['/blocks/1/items/0/target/edges', '/blocks/1/items/1/target/edges'];
  const duplicates = diagnostics.filter(({ code }) => code === 'explainer/duplicate-reference');
  assert.equal(duplicates.length, 2);
  for (const [index, { subject, evidence }] of duplicates.entries()) {
    assert.equal(subject.input, replacement);
    assert.equal(subject.path, paths[index] + '/2');
    assert.equal(evidence.assembledPath, '/panels/1' + subject.path);
  }
  const [primary, sibling] = duplicates;
  assert.equal(diagnostics.filter(({ evidence }) => evidence.verifiedRepair).length, 1);
  assert.equal(sibling.evidence.verifiedRepairAt, primary.subject.path);
  assert.deepEqual(primary.evidence.verifiedRepair, {
    kind: 'optional-step-edge-dedup', scope: 'complete-explainer-compile',
    changes: [
      { op: 'replace', path: paths[0], value: ['save', 'load'] },
      { op: 'replace', path: paths[1], value: ['load', 'save'] },
    ],
  });
  const unknownEdge = structuredClone(panel);
  unknownEdge.blocks[1].items[0].target.edges = ['missing', 'load', 'missing'];
  const overLimit = structuredClone(panel);
  overLimit.blocks[1].items = Array.from({ length: 9 }, (_, i) => step(`step-${i}`, ['load', 'load']));
  for (const invalid of [unknownEdge, overLimit]) {
    const failed = await patch(invalid, 1);
    assert.ok(failed.diagnostics.some(({ code }) => code === 'explainer/duplicate-reference'));
    assert.equal(failed.diagnostics.some(({ evidence }) => evidence.verifiedRepair || evidence.verifiedRepairAt), false);
    assert.equal(fs.existsSync(output), false);
  }
  applyRepairChanges(panel, primary.evidence.verifiedRepair.changes);
  const repaired = await patch(panel, 0);
  assert.equal(repaired.ok, true);
  assert.ok(!repaired.diagnostics?.some(({ code }) => code === 'explainer/duplicate-reference'));
  assert.deepEqual(read(output).document.panels[1], panel);
  assert.equal(fs.readFileSync(input, 'utf8'), original);
});

test('panel patch gives a replacement-local Markdown cell edit for duplicate step edges', async t => {
  const dir = fs.realpathSync(temp(t));
  const input = path.join(dir, 'page.md');
  const diagram = path.join(dir, 'flow.json');
  const artifact = path.join(dir, 'page.html');
  const replacement = path.join(dir, 'replacement.md');
  const output = path.join(dir, 'patched.html');
  const heading = '## Review the flow {#second}';
  const original = [
    '# Record flow {#record}', '', 'Records reach storage through a transform.', '',
    '## Record diagram {#first}', '', '@dataflow id=flow source=flow.json', '',
    heading, '', '@steps id=steps', '| read | Follow the flow. | | flow | | | load |', '',
  ].join('\n');
  fs.writeFileSync(input, original);
  fs.writeFileSync(diagram, JSON.stringify(stepEdgeDiagram()));
  const delivered = await run(['deliver', 'explainer', input, artifact, '--json']);
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
  fs.unlinkSync(diagram);

  const row = '| read | Follow `a|b` through the flow. | | flow | | | save, load, save |';
  const replacementText = [heading, '', '@steps id=steps', row, ''].join('\n');
  const patch = async (text, status) => {
    fs.writeFileSync(replacement, text);
    const result = await run(['patch', 'explainer', artifact, 'second', replacement, output, '--json']);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const failure = await patch(replacementText, 1);
  const duplicate = failure.diagnostics.find(({ code }) => code === 'explainer/duplicate-reference');
  assert.equal(duplicate.subject.input, replacement);
  assert.equal(duplicate.subject.line, 4);
  assert.equal(duplicate.evidence.verifiedRepair?.kind, 'optional-step-edge-dedup');
  const fix = duplicate.supportedFixes.find(entry => entry.startsWith('Set the edge IDs cell'));
  assert.equal(fix, 'Set the edge IDs cell on line 4 to save, load.');
  assert.equal(fs.existsSync(output), false);

  const extraPanel = ['','## Extra panel {#extra}', '', '@steps id=extra-steps',
    '| extra-read | Follow the flow again. | | flow | | | load, load |', ''].join('\n');
  const outOfScope = await patch(replacementText + extraPanel, 1);
  const duplicates = outOfScope.diagnostics.filter(({ code }) => code === 'explainer/duplicate-reference');
  assert.equal(duplicates.length, 2);
  assert.ok(duplicates.some(({ subject }) => subject.path.startsWith('/panels/2/')));
  assert.ok(outOfScope.diagnostics.every(({ evidence }) => !evidence.verifiedRepair && !evidence.verifiedRepairAt));
  assert.equal(fs.existsSync(output), false);

  const repaired = await patch(replacementText.replace('save, load, save', 'save, load'), 0);
  assert.equal(repaired.ok, true);
  assert.ok(!repaired.diagnostics?.some(({ code }) => code === 'explainer/duplicate-reference'));
  assert.deepEqual(read(output).document.panels[1].blocks[0].items[0].target.edges, ['save', 'load']);
  assert.equal(fs.readFileSync(input, 'utf8'), original);
});

test('patch payload errors preserve their specific repair advice',async t=>{
  const dir=temp(t),artifact=path.join(dir,'original.html'),replacement=path.join(dir,'replacement.md'),output=path.join(dir,'patched.html');
  const replacementText='## Question {#question}\n\nReplacement.\n';
  fs.writeFileSync(replacement,replacementText);
  const script=text=>`<script type="application/json" id="archify-explainer-prepared">${text}</script>`;
  const cases=[
    [fs.readFileSync('examples/lifecycle-agent-run.html','utf8'),'The artifact must contain one original draft and prepared resource payload.','Use an artifact produced by the formal explainer CLI.'],
    [script('{}')+script('{}'),'The artifact must contain one original draft and prepared resource payload.','Use an artifact produced by the formal explainer CLI.'],
    [script('{invalid'),'Embedded draft payload is invalid.','Rebuild the artifact from its original draft.'],
    [script(JSON.stringify({preparedDiagrams:{diagrams:{flow:{htmlGzip:'not-gzip'}}}})),'Embedded native diagram payload cannot be inflated.','Rebuild the original artifact before patching.'],
  ];
  for(const [html,message,fix] of cases) {
    fs.writeFileSync(artifact,html);
    await assert.rejects(preparePanelPatch({artifactPath:artifact,panelId:'question',replacementPath:replacement}),error=>{
      const diagnostic=error.archifyDiagnostics[0];
      assert.equal(error.message,message);
      assert.equal(diagnostic.code,'explainer/patch-payload');
      assert.equal(diagnostic.message,message);
      assert.deepEqual(diagnostic.supportedFixes,[fix]);
      return true;
    });
    assert.equal(fs.readFileSync(artifact,'utf8'),html);
    assert.equal(fs.readFileSync(replacement,'utf8'),replacementText);
  }
  // A valid native page passes the CLI's artifact check, then needs the specific
  // missing-Explainer-payload diagnostic. Malformed HTML is rejected earlier.
  fs.writeFileSync(artifact,cases[0][0]);fs.writeFileSync(output,'previous verified artifact');
  const result=await run(['patch','explainer',artifact,'question',replacement,output,'--json']);
  assert.equal(result.status,1,result.stdout+result.stderr);
  const diagnostic=JSON.parse(result.stdout).diagnostics[0];
  assert.equal(diagnostic.code,'explainer/patch-payload');
  assert.equal(diagnostic.message,cases[0][1]);
  assert.deepEqual(diagnostic.supportedFixes,[cases[0][2]]);
  assert.equal(fs.readFileSync(artifact,'utf8'),cases[0][0]);
  assert.equal(fs.readFileSync(replacement,'utf8'),replacementText);
  assert.equal(fs.readFileSync(output,'utf8'),'previous verified artifact');
});

test('panel patch preserves original source outside target token range',async t=>{
  const dir=temp(t),{input,artifact}=await deliver(dir),previous=read(artifact),replacement=path.join(dir,'replacement.json'),output=path.join(dir,'patched.html');
  const next={...previous.document.panels[0],title:'What changed?',blocks:[{id:'first-text',type:'prose',text:'The selected panel has new content.'}]};
  const replacementText=JSON.stringify(next,null,2);fs.writeFileSync(replacement,replacementText);
  const result=await run(['patch','explainer',artifact,'first',replacement,output,'--json']);assert.equal(result.status,0,result.stdout+result.stderr);
  const patched=read(output),draftText=fs.readFileSync(input,'utf8'),range=parseExplainer(draftText).sourceMap['/panels/0'];assert.equal(patched.draftOmitted,true);assert.equal(patched.source.sha256,createHash('sha256').update(draftText.slice(0,range.start)+replacementText+draftText.slice(range.end)).digest('hex'));
  assert.deepEqual(patched.document.panels[1],previous.document.panels[1]);assert.deepEqual(patched.document.meta,previous.document.meta);assert.notEqual(patched.source.sha256,previous.source.sha256);
  const receipt=JSON.parse(result.stdout);
  assert.equal(receipt.original.revision,manifest(artifact).revision);assert.equal(receipt.revision,manifest(output).revision);
  assert.equal(receipt.original.sourceSha256,previous.source.sha256);assert.equal(receipt.sourceSha256,patched.source.sha256);
  assert.notEqual(receipt.revision,receipt.sourceSha256);
  const check=await run(['check',output,'--json','--require-provenance']);assert.equal(check.status,0,check.stdout+check.stderr);
});

test('patching referenced prose keeps the diagram and its frozen native artifact unchanged',async t=>{
  const dir=temp(t),doc=fixture();
  const spec=compileExplainerDiagram('sequence',['actor api | API','actor db | DB','api | db | Read'],{id:'request'});
  doc.panels[1].blocks.push({id:'request',type:'diagram',diagramType:'sequence',spec,nodeBlocks:{api:'first-text'}});
  const {input,artifact}=await deliver(dir,doc),previous=read(artifact),inputBytes=fs.readFileSync(input);
  const next=structuredClone(doc.panels[0]);next.blocks[0].text='The updated explanation is shared with the node.';
  const replacement=path.join(dir,'replacement.json'),output=path.join(dir,'patched.html');fs.writeFileSync(replacement,JSON.stringify(next));
  const result=await run(['patch','explainer',artifact,'first',replacement,output,'--json']);assert.equal(result.status,0,result.stdout+result.stderr);
  const patched=read(output);
  assert.equal(patched.document.panels[0].blocks[0].text,next.blocks[0].text);
  assert.deepEqual(patched.document.panels[1],previous.document.panels[1]);
  assert.deepEqual(patched.preparedDiagrams,previous.preparedDiagrams);
  assert.deepEqual(fs.readFileSync(input),inputBytes,'rendering and patching never rewrite the original draft');
});

test('panel patch rejects missing target and changed identity without overwriting existing output',async t=>{
  const dir=temp(t),{artifact}=await deliver(dir),replacement=path.join(dir,'replacement.json'),output=path.join(dir,'patched.html');fs.writeFileSync(output,'last good output');
  fs.writeFileSync(replacement,JSON.stringify({...fixture().panels[0],id:'foreign-panel'}));
  for(const id of ['missing','first']){const result=await run(['patch','explainer',artifact,id,replacement,output,'--json']);assert.equal(result.status,1);const failure=JSON.parse(result.stdout);assert.ok(failure.diagnostics[0].code.startsWith('explainer/patch-'));assert.equal(fs.readFileSync(output,'utf8'),'last good output');}
  fs.writeFileSync(replacement,Buffer.from([0xff]));const invalidBytes=await run(['patch','explainer',artifact,'first',replacement,output,'--json']);assert.equal(invalidBytes.status,1);assert.equal(JSON.parse(invalidBytes.stdout).diagnostics[0].code,'explainer/patch-source-encoding');assert.equal(fs.readFileSync(output,'utf8'),'last good output');
});

test('panel patch retains contained resources when unchanged original files are unavailable',async t=>{
  const dir=temp(t),doc=fixture(),assetPath=path.join(dir,'asset.png');const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8XcAAAAASUVORK5CYII=','base64');fs.writeFileSync(assetPath,png);
  doc.panels[0].blocks.push({id:'first-image',type:'image',path:'asset.png',alt:'Contained original image'});
  const {artifact,input}=await deliver(dir,doc),previous=read(artifact),replacement=path.join(dir,'replacement.json'),output=path.join(dir,'patched.html');
  const next=structuredClone(doc.panels[0]);next.blocks[0].text='Only the prose changes.';fs.writeFileSync(replacement,JSON.stringify(next));fs.unlinkSync(assetPath);
  const result=await run(['patch','explainer',artifact,'first',replacement,output,'--json']);assert.equal(result.status,0,result.stdout+result.stderr);
  const patched=read(output);assert.deepEqual(patched.preparedSources.assets['first-image'],previous.preparedSources.assets['first-image']);assert.equal(patched.dependencies[0].retained,true);
  const checked=await run(['check',output,'--json','--require-provenance']);assert.equal(checked.status,0,checked.stdout+checked.stderr);
});

test('restricted author draft panel patch preserves other authored text and stable panel IDs', async t=>{
  const dir=temp(t),input=path.join(dir,'author.md'),artifact=path.join(dir,'original.html'),replacement=path.join(dir,'replacement.md'),output=path.join(dir,'patched.html');
  const draft='# What changes? {#patch-document}\n\nOne panel changes.\n\n## Why? {#first}\n\nOld paragraph.\n\n## What stays? {#second}\n\nPreserve this paragraph exactly.\n';fs.writeFileSync(input,draft);
  const delivery=await run(['deliver','explainer',input,artifact,'--json']);assert.equal(delivery.status,0,delivery.stdout+delivery.stderr);
  fs.writeFileSync(replacement,'## Why? {#first}\n\nNew paragraph.\n\n');const patched=await run(['patch','explainer',artifact,'first',replacement,output,'--json']);assert.equal(patched.status,0,patched.stdout+patched.stderr);
  assert.equal(read(output).draftOmitted,true);assert.equal(read(output).source.sha256,createHash('sha256').update(draft.replace('Old paragraph.','New paragraph.')).digest('hex'));assert.equal(read(output).document.panels[1].id,'second');

  const withTemplateScript = path.join(dir, 'with-template-script.html');
  fs.writeFileSync(withTemplateScript, fs.readFileSync(artifact, 'utf8').replace(
    '</body>',
    '<template><script id="archify-explainer-prepared" type="application/json">{}</script></template></body>',
  ));
  assert.equal((await run(['check', withTemplateScript, '--json'])).status, 0);
  const patchedWithTemplate = await run(['patch', 'explainer', withTemplateScript, 'first', replacement, output, '--json']);
  assert.equal(patchedWithTemplate.status, 0, patchedWithTemplate.stdout + patchedWithTemplate.stderr);

  const overCloneBudget = path.join(dir, 'over-clone-budget.html');
  fs.writeFileSync(overCloneBudget, fs.readFileSync(artifact, 'utf8').replace(
    '</main>',
    `<select>${'<selectedcontent></selectedcontent>'.repeat(40)}<option>${'A'.repeat(512 * 1024)}</option></select></main>`,
  ));
  const patchedOverBudget = await run(['patch', 'explainer', overCloneBudget, 'first', replacement, output, '--json']);
  assert.equal(patchedOverBudget.status, 1);
  assert.equal(JSON.parse(patchedOverBudget.stdout).diagnostics[0].code, 'explainer/dom-budget');
  assert.match(JSON.parse(patchedOverBudget.stdout).diagnostics[0].message, /16 MiB/);
  await assert.rejects(
    () => preparePanelPatch({ artifactPath: overCloneBudget, panelId: 'first', replacementPath: replacement }),
    err => err.archifyDiagnostics?.[0]?.code === 'explainer/patch-payload' && /16 MiB/.test(err.message),
  );

  const svgCdataPrepared = path.join(dir, 'svg-cdata-prepared.html');
  fs.writeFileSync(svgCdataPrepared, fs.readFileSync(artifact, 'utf8').replace(
    /(<script[^>]*id="archify-explainer-prepared"[^>]*>)([\s\S]*?)(<\/script>)/,
    (_, open, body, close) => `<svg width="0" height="0">${open}<![CDATA[${body}]]>${close}</svg>`,
  ));
  const cdataPreparedResult = await preparePanelPatch({ artifactPath: svgCdataPrepared, panelId: 'first', replacementPath: replacement });
  assert.equal(cdataPreparedResult.bundle.document.panels[1].id, 'second');
});

test('panel patch applies explicit strict writing checks before publishing',async t=>{
  const dir=temp(t),{artifact}=await deliver(dir),replacement=path.join(dir,'replacement.json'),output=path.join(dir,'patched.html');fs.writeFileSync(output,'last good output');
  const next=fixture().panels[0];next.blocks[0].text='We will perform an analysis of each and every request.';fs.writeFileSync(replacement,JSON.stringify(next));
  const strict=await run(['patch','explainer',artifact,'first',replacement,output,'--writing','strict','--json']);
  assert.equal(strict.status,1);
  const issue=JSON.parse(strict.stdout).diagnostics.find(d=>d.code.startsWith('explainer/writing-')&&d.severity==='error');
  assert.equal(issue?.subject.input,replacement);
  assert.equal(issue.subject.line,1);
  assert.equal(fs.readFileSync(output,'utf8'),'last good output');
  const off=await run(['patch','explainer',artifact,'first',replacement,output,'--writing','off','--json']);assert.equal(off.status,0,off.stdout+off.stderr);assert.equal(read(output).writingMode,'off');
});

test('panel patch retains source evidence when a changed diagram shares its source id',async t=>{
  const dir=temp(t),doc=fixture();
  const git=(...args)=>{const result=spawnSync('git',['-C',dir,...args],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);return result.stdout.trim();};
  git('init');git('config','user.name','Explainer Test');git('config','user.email','explainer@example.test');git('remote','add','origin','https://github.com/example/explainer');
  fs.writeFileSync(path.join(dir,'code.js'),'export const value = 3;\n');git('add','.');git('commit','-m','Fixture');
  doc.meta.repository={url:'https://github.com/example/explainer',revision:git('rev-parse','HEAD')};
  doc.panels[0].blocks.push({id:'shared',type:'diagram',diagramType:'architecture',spec:compileExplainerDiagram('architecture',['api | API | backend','redis | Redis | database','api > redis | Read'],{id:'native',quality:'standard'})});
  doc.panels[1].blocks.push({id:'snippet',type:'code',source:'shared'});doc.sources=[{id:'shared',title:'Shared code',path:'code.js',lines:[1,1]}];
  const {artifact}=await deliver(dir,doc,['--repo-root',dir]),previous=read(artifact),replacement=path.join(dir,'replacement.json'),output=path.join(dir,'patched.html');
  const next=structuredClone(doc.panels[0]);next.blocks[1].spec.meta.title='Changed diagram title';fs.writeFileSync(replacement,JSON.stringify(next));
  const result=await run(['patch','explainer',artifact,'first',replacement,output,'--json']);assert.equal(result.status,0,result.stdout+result.stderr);
  const patched=read(output),source=patched.dependencies.find(dep=>dep.kind==='repository' && dep.id==='shared');
  assert.deepEqual(source,{...previous.dependencies.find(dep=>dep.kind==='repository' && dep.id==='shared'),retained:true});
  assert.equal(patched.dependencies.filter(dep=>dep.id==='shared').length,2);assert.equal(patched.dependencies.find(dep=>dep.kind==='diagram-spec' && dep.id==='shared').retained,false);
  assert.deepEqual(patched.preparedSources.sources.shared,previous.preparedSources.sources.shared);
  const check=await run(['check',output,'--json','--require-provenance']);assert.equal(check.status,0,check.stdout+check.stderr);
});

test('panel patch quality override validates every native child from frozen inputs',async t=>{
  const dir=temp(t),doc=fixture(),native=compileExplainerDiagram('architecture',['api | API | backend','redis | Redis | database','api > redis | Read'],{id:'native',quality:'standard'});
  doc.panels[0].blocks.push({id:'first-diagram',type:'diagram',diagramType:'architecture',spec:native});
  fs.writeFileSync(path.join(dir,'second.architecture.json'),JSON.stringify(native,null,2)+'\n');
  doc.panels[1].blocks.push({id:'second-diagram',type:'diagram',diagramType:'architecture',source:'second.architecture.json'});
  const {artifact}=await deliver(dir,doc),previous=read(artifact),replacement=path.join(dir,'replacement.json'),output=path.join(dir,'patched.html');
  const next=structuredClone(doc.panels[0]);next.blocks[0].text='The selected panel has new prose.';fs.writeFileSync(replacement,JSON.stringify(next));fs.unlinkSync(path.join(dir,'second.architecture.json'));
  const result=await run(['patch','explainer',artifact,'first',replacement,output,'--quality','showcase','--json']);assert.equal(result.status,0,result.stdout+result.stderr);
  const patched=read(output);assert.equal(patched.quality,'showcase');assert.deepEqual(patched.document.panels[1],previous.document.panels[1]);
  for(const child of Object.values(patched.preparedDiagrams.diagrams)){assert.equal(child.checks.check.composition.profile,'showcase');assert.equal(child.checks.check.ok,true);assert.match(child.html,/data-quality-profile="showcase"/);}
  assert.deepEqual(patched.dependencies.find(dep=>dep.id==='second-diagram'),{...previous.dependencies.find(dep=>dep.id==='second-diagram'),retained:true});
  const check=await run(['check',output,'--json','--require-provenance']);assert.equal(check.status,0,check.stdout+check.stderr);
});

function writeLegacyShowcasePage(dir, frozen, diagramId) {
  // Model a page issued before Showcase checked the authored spec. The rendered child
  // must pass the current Showcase composition check to reach patch preparation.
  const native = frozen.preparedDiagrams.diagrams[diagramId];
  native.html = native.html.replace('data-quality-profile="standard"', 'data-quality-profile="showcase"');
  native.svg = native.svg.replace('data-quality-profile="standard"', 'data-quality-profile="showcase"');
  native.sha256 = createHash('sha256').update(native.html).digest('hex');
  native.bytes = Buffer.byteLength(native.html);
  const preparedBundle = rebindPreparedBundle(frozen, { sourceText: fs.readFileSync(path.join(dir, 'author.json'), 'utf8'), quality: 'showcase' });
  const legacy = path.join(dir, 'legacy.html');
  fs.writeFileSync(legacy, renderExplainer(preparedBundle.document, { ...preparedBundle, preparedBundle }));
  assert.equal(read(legacy).quality, 'showcase');
  return legacy;
}

test('a page made before lists kept their first number can still be patched', async t => {
  const dir = temp(t), input = path.join(dir, 'steps.archify.md'), artifact = path.join(dir, 'steps.html');
  const draft = '# Steps {#steps}\n\nTwo steps.\n\n## Which? {#which}\n\n1. One\n\nThen this.\n\n2. Two\n\n## Next? {#next}\n\nOpen it.\n';
  fs.writeFileSync(input, draft);
  const delivered = await run(['deliver', 'explainer', input, artifact, '--json']);
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
  const replacement = path.join(dir, 'replacement.archify.md'), output = path.join(dir, 'patched.html');
  fs.writeFileSync(replacement, '## Next? {#next}\n\nOpen the new page.\n');
  const current = read(artifact), starts = bundle => bundle.document.panels[0].blocks.map(block => block.start);
  assert.deepEqual(starts(current), [undefined, undefined, 2]);
  for (const [recorded, status] of [[undefined, 0], [3, 1]]) {
    const document = structuredClone(current.document);
    if (recorded === undefined) delete document.panels[0].blocks[2].start;
    else document.panels[0].blocks[2].start = recorded;
    const preparedBundle = rebindPreparedBundle(current, { sourceText: draft, document });
    fs.writeFileSync(artifact, renderExplainer(document, { ...preparedBundle, preparedBundle }));
    assert.deepEqual(starts(read(artifact)), [undefined, undefined, recorded]);
    const result = await run(['patch', 'explainer', artifact, 'next', replacement, output, '--json']);
    assert.equal(result.status, status, result.stdout + result.stderr);
    if (status) assert.match(JSON.parse(result.stdout).error, /draft and normalized document disagree/);
    else assert.deepEqual(starts(read(output)), [undefined, undefined, 2]);
  }
});

test('a page made before comparison assessments kept the space before labeled citations still checks and patches', async t => {
  const dir = temp(t), input = path.join(dir, 'cmp.archify.md'), artifact = path.join(dir, 'cmp.html');
  const draft = '# Compare {#cmp}\n\nSummary.\n\n@source s1 title="Spec" url=https://example.com/1\n\n## Table? {#table}\n\n| Item | Status |\n| --- | --- |\n| Single | Done {good:OK} [doc](source:s1) |\n\n## Next? {#next}\n\nOpen it.\n';
  fs.writeFileSync(input, draft);
  const delivered = await run(['deliver', 'explainer', input, artifact, '--json']);
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
  const replacement = path.join(dir, 'replacement.archify.md'), output = path.join(dir, 'patched.html');
  fs.writeFileSync(replacement, '## Next? {#next}\n\nOpen the new page.\n');
  const current = read(artifact);
  const cellOf = bundle => bundle.document.panels[0].blocks[0].rows[0].cells[0].text;
  assert.equal(cellOf(current), 'Done [doc](source:s1)');
  for (const [recorded, status] of [['Done[doc](source:s1)', 0], ['Done[doc](source:s2)', 1], ['Done  [doc](source:s1)', 1]]) {
    const legacy = path.join(dir, `legacy-${status}-${recorded.length}.html`);
    const document = structuredClone(current.document);
    document.panels[0].blocks[0].rows[0].cells[0].text = recorded;
    const preparedBundle = rebindPreparedBundle(current, { sourceText: draft, document });
    const html = renderExplainer(document, { ...preparedBundle, preparedBundle });
    fs.writeFileSync(legacy, html);
    assert.equal(cellOf(read(legacy)), recorded);
    // Also exercise the untrimmed embedded-sourceText check path in checkExplainerHtml.
    const script = scanHtml(html).scripts.find(s => s.attrs.id === 'archify-explainer-prepared');
    const embeddedHtml = html.replace(script.text, JSON.stringify(packPageBundle(preparedBundle)));
    const checked = checkExplainerHtml(embeddedHtml);
    assert.equal(checked.ok, status === 0, JSON.stringify(checked.diagnostics));
    if (status) assert.ok(checked.diagnostics.some(d => d.code === 'explainer/source-document-binding'));
    const patched = await run(['patch', 'explainer', legacy, 'next', replacement, output, '--json']);
    assert.equal(patched.status, status, patched.stdout + patched.stderr);
    if (status) assert.match(JSON.parse(patched.stdout).error, /draft and normalized document disagree/);
    else assert.equal(cellOf(read(output)), 'Done [doc](source:s1)');
  }
});

test('Showcase patch validates a frozen external schema when another panel changes', async t => {
  const dir = temp(t), doc = fixture();
  const source = 'team.tree.json', child = path.join(dir, source);
  fs.writeFileSync(child, JSON.stringify({
    schema_version: 1, diagram_type: 'tree', meta: { title: 'Team', output: 123 },
    nodes: [{ id: 'lead', label: 'Lead' }],
  }));
  doc.panels[1].blocks.push({ id: 'team', type: 'diagram', diagramType: 'tree', source });
  const { artifact, input } = await deliver(dir, doc, ['--quality', 'standard']);
  const frozen = read(artifact);
  assert.equal(frozen.preparedDiagrams.diagrams.team.spec.meta.output, 123);
  const legacy = writeLegacyShowcasePage(dir, frozen, 'team');
  fs.unlinkSync(child);

  const replacement = path.join(dir, 'replacement.json'), output = path.join(dir, 'patched.html');
  doc.panels[0].blocks[0].text = 'Only this prose changed.';
  fs.writeFileSync(replacement, JSON.stringify(doc.panels[0]));
  fs.writeFileSync(output, 'last good output');
  const result = await run(['patch', 'explainer', legacy, 'first', replacement, output, '--json']);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(receipt.error, 'Native diagram validation failed.');
  const issue = receipt.diagnostics.find(entry => entry.code === 'explainer/diagram-schema');
  assert.equal(issue?.subject.path, '/panels/1/blocks/1/source', result.stdout);
  assert.equal(issue.subject.input, input);
  assert.deepEqual(issue.evidence.retainedSource, { path: child, editable: false });
  assert.equal(issue.evidence.native.subject.path, '/meta/output');
  assert.equal(fs.readFileSync(output, 'utf8'), 'last good output');
});

test('panel patch upgrade to Showcase drops stale optional excerpts while keeping plain citations', async t => {
  const dir = temp(t), doc = fixture();
  const gitEnv = {
    ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'Explainer Test', GIT_AUTHOR_EMAIL: 'explainer@example.test', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
    GIT_COMMITTER_NAME: 'Explainer Test', GIT_COMMITTER_EMAIL: 'explainer@example.test', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
  };
  const localGitVars = (spawnSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).stdout || '')
    .split(/\r?\n/).filter(Boolean);
  for (const key of [...localGitVars, 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS']) {
    delete gitEnv[key];
  }
  const git = (...args) => {
    const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: gitEnv });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git('init');
  git('remote', 'add', 'origin', 'https://github.com/example/explainer.git');
  fs.writeFileSync(path.join(dir, 'cache.js'), 'export const cached = "old";\n');
  git('add', 'cache.js');
  const olderRevision = git('commit-tree', git('write-tree'), '-m', 'Old');
  fs.writeFileSync(path.join(dir, 'cache.js'), 'export const cached = "fresh";\n');
  git('add', 'cache.js');
  const headRevision = git('commit-tree', git('write-tree'), '-p', olderRevision, '-m', 'Fresh');
  git('update-ref', 'HEAD', headRevision);

  doc.panels[0].blocks[0].text = 'Inspect the [cached lookup](source:cache).';
  doc.sources.push({ id: 'cache', title: 'Cache lookup', path: 'cache.js', lines: [1, 1], revision: olderRevision });
  const { artifact } = await deliver(dir, doc, ['--repo-root', dir, '--quality', 'standard'], gitEnv);
  const frozen = read(artifact);
  assert.equal(frozen.preparedSources.sources.cache.revision, headRevision);
  assert.equal(frozen.preparedSources.sources.cache.text, 'export const cached = "fresh";');

  // Upgrade from Standard to Showcase drops the stale optional excerpt.
  const replacement = path.join(dir, 'replacement.json'), output = path.join(dir, 'upgraded.html');
  const next = structuredClone(doc.panels[1]);
  next.blocks[0].text = 'Updated second panel prose.';
  fs.writeFileSync(replacement, JSON.stringify(next));
  const result = await run(['patch', 'explainer', artifact, 'second', replacement, output, '--quality', 'showcase', '--json'], gitEnv);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const upgraded = read(output);
  assert.deepEqual(upgraded.preparedSources.sources.cache, { id: 'cache', title: 'Cache lookup', path: 'cache.js', lines: [1, 1], revision: olderRevision });
  assert.equal(upgraded.dependencies.some(dep => dep.kind === 'repository' && dep.id === 'cache'), false);
  assert.equal((await run(['check', output, '--json', '--require-provenance'], gitEnv)).status, 0);

  // A legacy Showcase page whose only pre-check issue is explainer/source-revision also recovers on patch.
  const legacyShowcaseBundle = rebindPreparedBundle(frozen, { sourceText: fs.readFileSync(path.join(dir, 'author.json'), 'utf8'), quality: 'showcase' });
  const legacyShowcase = path.join(dir, 'legacy-showcase.html'), repairedShowcase = path.join(dir, 'repaired-showcase.html');
  fs.writeFileSync(legacyShowcase, renderExplainer(legacyShowcaseBundle.document, { ...legacyShowcaseBundle, preparedBundle: legacyShowcaseBundle }));
  assert.equal((await run(['check', legacyShowcase, '--json'], gitEnv)).status, 1);
  const legacyPatch = await run(['patch', 'explainer', legacyShowcase, 'second', replacement, repairedShowcase, '--json'], gitEnv);
  assert.equal(legacyPatch.status, 0, legacyPatch.stdout + legacyPatch.stderr);
  assert.equal((await run(['check', repairedShowcase, '--json'], gitEnv)).status, 0);

  // Adding a code block refreshes the stale optional excerpt when the repo is at the cited revision.
  git('checkout', '-f', olderRevision);
  const codePanel = structuredClone(doc.panels[1]);
  codePanel.blocks.push({ id: 'cache-code', type: 'code', source: 'cache' });
  const codeReplacement = path.join(dir, 'code-replacement.json'), withCode = path.join(dir, 'with-code.html');
  fs.writeFileSync(codeReplacement, JSON.stringify(codePanel));
  const codeResult = await run(['patch', 'explainer', artifact, 'second', codeReplacement, withCode, '--repo-root', dir, '--quality', 'showcase', '--json'], gitEnv);
  assert.equal(codeResult.status, 0, codeResult.stdout + codeResult.stderr);
  assert.equal(read(withCode).preparedSources.sources.cache.revision, olderRevision);
  assert.equal(read(withCode).preparedSources.sources.cache.text, 'export const cached = "old";');
  assert.equal((await run(['check', withCode, '--json', '--require-provenance'], gitEnv)).status, 0);
});

test('Showcase patch rejects malformed text in a retained external diagram', async t => {
  const dir = temp(t), doc = fixture();
  const source = 'request.sequence.json', child = path.join(dir, source);
  const spec = compileExplainerDiagram('sequence', ['actor api | API', 'actor db | DB', 'api | db | Read']);
  spec.participants[0].label += '\uD800';
  fs.writeFileSync(child, JSON.stringify(spec));
  doc.panels[1].blocks.push({ id: 'request', type: 'diagram', diagramType: 'sequence', source });
  const { artifact } = await deliver(dir, doc, ['--quality', 'standard']);
  const frozen = read(artifact);
  assert.equal(frozen.preparedDiagrams.diagrams.request.spec.participants[0].label, 'API\uD800');
  fs.unlinkSync(child);
  const legacy = writeLegacyShowcasePage(dir, frozen, 'request');
  const replacement = path.join(dir, 'replacement.json'), output = path.join(dir, 'patched.html');
  fs.writeFileSync(output, 'last good output');
  for (const [panelIndex, expectedPath, expectedInput] of [
    [0, '/panels/1/blocks/1/source', path.join(dir, 'author.json')],
    [1, '/blocks/1/source', replacement],
  ]) {
    const panel = structuredClone(doc.panels[panelIndex]);
    panel.blocks[0].text = 'Only this prose changed.';
    const replacementText = JSON.stringify(panel, null, 2);
    fs.writeFileSync(replacement, replacementText);
    const result = await run(['patch', 'explainer', legacy, panel.id, replacement, output, '--quality', 'showcase', '--json']);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const issue = JSON.parse(result.stdout).diagnostics.find(entry => entry.evidence.native?.code === 'source/malformed-text');
    assert.equal(issue?.subject.path, expectedPath, result.stdout);
    assert.equal(issue.subject.input, expectedInput);
    assert.equal(issue.evidence.native.subject.path, '/participants/0/label');
    assert.equal(issue.evidence.native.evidence.codeUnit, 'U+D800');
    const expectedLine = panelIndex === 1
      ? replacementText.split('\n').findIndex(line => line.includes('"source":')) + 1
      : parseExplainer(fs.readFileSync(path.join(dir, 'author.json'), 'utf8')).sourceMap[expectedPath].line;
    assert.equal(issue.subject.line, expectedLine);
    assert.equal(fs.readFileSync(output, 'utf8'), 'last good output');
  }
});

test('change marks on a retained external diagram report the replacement block', async t => {
  const dir = temp(t), doc = fixture(), source = 'tree.json';
  const spec = compileExplainerDiagram('tree', ['root | Root']);
  fs.writeFileSync(path.join(dir, source), JSON.stringify(spec));
  const block = { id: 'native', type: 'diagram', diagramType: 'tree', source };
  doc.panels[1].blocks.push(block);
  const { artifact } = await deliver(dir, doc);
  const replacementPath = path.join(dir, 'replacement.json');
  block.changes = [{ target: 'missing', change: 'modified' }];
  const replacement = JSON.stringify(doc.panels[1], null, 2);
  fs.writeFileSync(replacementPath, replacement);
  const patch = () => preparePanelPatch({ artifactPath: artifact, panelId: 'second', replacementPath });
  await assert.rejects(patch(), error => {
    const issue = error.archifyDiagnostics.find(entry => entry.code === 'explainer/diagram-change-target');
    assert.equal(issue?.subject.input, replacementPath);
    assert.equal(issue.subject.path, '/blocks/1');
    const idLine = replacement.split('\n').findIndex(line => line.includes('"id": "native"')) + 1;
    assert.equal(issue.subject.line, idLine - 1);
    assert.equal(issue.evidence.assembledPath, '/panels/1/blocks/1');
    return true;
  });
  fs.writeFileSync(replacementPath, replacement.replace('"missing"', '"root"'));
  assert.match((await patch()).bundle.preparedDiagrams.diagrams.native.svg, /data-explainer-change="modified"/u);
});

const sequenceFixture = new URL('./fixtures/sequence-first-draft/scan-to-pay.sequence.json', import.meta.url);

function applyReplacements(document, changes) {
  for (const { op, path: pointer, value } of changes) {
    assert.equal(op, 'replace');
    const keys = pointer.slice(1).split('/');
    const key = keys.pop(), owner = keys.reduce((item, part) => item[part], document);
    assert.ok(Object.hasOwn(owner, key), pointer);
    owner[key] = value;
  }
}

test('showcase patch keeps retained diagrams bound to the frozen source even when the live file is fixed', async t => {
  const dir = temp(t), doc = fixture();
  const source = 'second.sequence.json', child = path.join(dir, source);
  fs.copyFileSync(sequenceFixture, child);
  const panel = doc.panels[1];
  panel.blocks.push({ id: 'native', type: 'diagram', diagramType: 'sequence', source });
  const { artifact, input } = await deliver(dir, doc);
  const replacementPath = path.join(dir, 'replacement.json');
  const replacement = structuredClone(panel);
  replacement.blocks.unshift({ id: 'added-prose', type: 'prose', text: 'New prose comes before the frozen diagram.' });
  const replacementText = JSON.stringify(replacement, null, 2);
  fs.writeFileSync(replacementPath, replacementText);
  const patch = () => preparePanelPatch({ artifactPath: artifact, panelId: panel.id, replacementPath, quality: 'showcase' });
  const pointer = '/panels/1/blocks/1/source';
  const originalLine = parseExplainer(fs.readFileSync(input, 'utf8')).sourceMap[pointer].line;
  const spec = JSON.parse(fs.readFileSync(child, 'utf8'));
  const fixedSource = 'corrected.sequence.json';
  fs.writeFileSync(path.join(dir, fixedSource), JSON.stringify(spec));
  const changed = structuredClone(replacement);
  changed.blocks[2].source = fixedSource;
  fs.writeFileSync(replacementPath, JSON.stringify(changed));
  let repair;
  await assert.rejects(patch(), error => {
    repair = error.archifyDiagnostics.find(entry => entry.evidence.verifiedRepair)?.evidence.verifiedRepair;
    assert.equal(repair?.kind, 'optional-vertical-schedule');
    return true;
  });
  applyReplacements(spec, repair.changes);
  fs.writeFileSync(child, JSON.stringify(spec));
  fs.writeFileSync(path.join(dir, fixedSource), JSON.stringify(spec));
  fs.writeFileSync(replacementPath, replacementText);
  for (const liveFileExists of [true, false]) {
    if (!liveFileExists) fs.unlinkSync(child);
    await assert.rejects(patch(), error => {
      const d = error.archifyDiagnostics.find(entry => entry.evidence.native?.code === 'sequence/note-overlap');
      assert.ok(d, JSON.stringify(error.archifyDiagnostics));
      assert.deepEqual(d.evidence.origin, { input: replacementPath, path: '/blocks/2/source',
        line: replacementText.split('\n').findIndex(row => row.includes('"source":')) + 1 });
      assert.equal(d.evidence.assembledPath, '/panels/1/blocks/2/source');
      assert.equal(d.subject.input, input);
      assert.equal(d.subject.path, pointer);
      assert.equal(d.subject.line, originalLine);
      assert.deepEqual(d.evidence.retainedSource, { path: child, editable: false });
      assert.equal(d.evidence.verifiedRepair, undefined);
      assert.equal(d.evidence.native.evidence.verifiedRepair, undefined);
      assert.deepEqual(d.evidence.native.supportedFixes, []);
      assert.match(d.supportedFixes.join(' '), /replacement panel.*corrected source file/);
      return true;
    });
  }
  fs.writeFileSync(replacementPath, JSON.stringify(changed));
  assert.equal((await patch()).bundle.preparedDiagrams.diagrams.native.checks.check.ok, true);
});

test('JSON replacement locates inline and external sequence repairs and accepts edits to the reported inputs', async t => {
  const dir = temp(t), doc = fixture();
  doc.panels[1].blocks.push({ id: 'keep-text', type: 'prose', text: 'A second block precedes the diagram.' });
  const { artifact, input } = await deliver(dir, doc);
  const original = fs.readFileSync(input, 'utf8');
  const replacement = structuredClone(doc.panels[1]);
  const replacementPath = path.join(dir, 'replacement.json');
  const childPath = path.join(dir, 'child.json');
  const output = path.join(dir, 'patched.html');
  const patch = () => run(['patch', 'explainer', artifact, 'second', replacementPath, output, '--quality', 'showcase', '--json']);
  replacement.blocks[2] = { id: 'native', type: 'diagram', diagramType: 'tree',
    spec: { schema_version: 1, diagram_type: 'tree', meta: { title: 'Tree', output: 7 }, nodes: [{ id: 'root', label: 'Root' }] } };
  const invalid = JSON.stringify(replacement, null, 2);
  fs.writeFileSync(replacementPath, invalid);
  const schemaRejection = await patch();
  assert.equal(schemaRejection.status, 1, schemaRejection.stdout + schemaRejection.stderr);
  const schemaIssue = JSON.parse(schemaRejection.stdout).diagnostics.find(entry => entry.code === 'explainer/native-schema/type');
  assert.equal(schemaIssue?.subject.input, replacementPath);
  assert.equal(schemaIssue?.subject.path, '/blocks/2/spec/meta/output');
  assert.equal(schemaIssue?.subject.line, invalid.split('\n').findIndex(row => row.includes('"output":')) + 1);
  assert.equal(schemaIssue?.evidence.assembledPath, '/panels/1/blocks/2/spec/meta/output');
  assert.deepEqual(schemaIssue?.supportedFixes, ['use "string" at /blocks/2/spec/meta/output']);
  for (const external of [false, true]) {
    const spec = JSON.parse(fs.readFileSync(sequenceFixture, 'utf8'));
    const child = { id: 'native', type: 'diagram', diagramType: 'sequence', ...(external ? { source: 'child.json' } : { spec }) };
    replacement.blocks[2] = child;
    if (external) fs.writeFileSync(childPath, JSON.stringify(spec, null, 2));
    const text = JSON.stringify(replacement, null, 2);
    const line = text.split('\n').findIndex(row => row.includes(external ? '"source":' : '"note":')) + 1;
    fs.writeFileSync(replacementPath, text);
    const rejection = await patch();
    assert.equal(rejection.status, 1, rejection.stdout + rejection.stderr);
    const d = JSON.parse(rejection.stdout).diagnostics.find(entry => entry.evidence.verifiedRepair?.kind === 'optional-vertical-schedule');
    assert.ok(d, rejection.stdout);
    const authoredPath = '/blocks/2/spec/messages/5/note';
    assert.equal(d.subject.input, external ? childPath : replacementPath);
    assert.equal(d.subject.path, external ? '/messages/5/note' : authoredPath);
    assert.equal(d.subject.line, external ? undefined : line);
    assert.equal(d.evidence.assembledPath, '/panels/1' + (external ? '/blocks/2/source' : authoredPath));
    if (external) assert.deepEqual(d.evidence.origin, { input: replacementPath, path: '/blocks/2/source', line });
    for (const { path } of d.evidence.verifiedRepair.changes) {
      assert.ok(d.supportedFixes.some(fix => fix.includes(path)), path);
    }
    const edited = JSON.parse(fs.readFileSync(d.subject.input, 'utf8'));
    applyReplacements(edited, d.evidence.verifiedRepair.changes);
    fs.writeFileSync(d.subject.input, JSON.stringify(edited, null, 2));
    const result = await patch();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(read(output).preparedDiagrams.diagrams.native.checks.check.ok, true);
  }
  assert.equal(fs.readFileSync(input, 'utf8'), original);
});

test('Architecture anchor release follows the inline or external source that owns the connection', async t => {
  const dir = temp(t);
  const doc = fixture();
  const { artifact } = await deliver(dir, doc);
  const replacementPath = path.join(dir, 'replacement.json');
  const childPath = path.join(dir, 'child.architecture.json');
  const output = path.join(dir, 'patched.html');
  const patch = () => run(['patch', 'explainer', artifact, 'second', replacementPath, output, '--quality', 'showcase', '--json']);
  const spec = {
    schema_version: 1, diagram_type: 'architecture',
    meta: { title: 'Backend', output: 'diagram.html', viewBox: [700, 440] },
    components: [[80, 100], [400, 100], [80, 260], [400, 260]].map((pos, index) => ({
      id: `n${index}`, type: 'backend', label: `Node ${index}`, pos, size: [120, 60],
    })),
    connections: [
      { id: 'request', from: 'n0', to: 'n1', label: 'Call Service', labelAt: [270, 290] },
      { id: 'store', from: 'n2', to: 'n3', label: 'Save', labelAt: [300, 276] },
    ].map(edge => ({ ...edge, fromSide: 'right', toSide: 'left', via: [] })),
  };
  for (const external of [false, true]) {
    const source = path.basename(childPath);
    const block = { id: 'native', type: 'diagram', diagramType: 'architecture', ...(external ? { source } : { spec }) };
    const replacement = { ...doc.panels[1], blocks: [...doc.panels[1].blocks, block] };
    const text = JSON.stringify(replacement, null, 2);
    fs.writeFileSync(replacementPath, text);
    if (external) fs.writeFileSync(childPath, JSON.stringify(spec, null, 2));
    const rejected = await patch();
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    const repairs = JSON.parse(rejected.stdout).diagnostics.filter(entry => entry.evidence.verifiedRepair);
    assert.equal(repairs.length, 1, rejected.stdout);
    const [issue] = repairs;
    const nativePath = '/connections/0/labelAt';
    const inlinePath = '/blocks/1/spec' + nativePath;
    const pointer = external ? nativePath : inlinePath;
    const line = text.split('\n').findIndex(row => row.includes(external ? '"source":' : '"labelAt":')) + 1;
    assert.equal(issue.evidence.verifiedRepair.kind, 'optional-release-conflicting-label-anchors');
    assert.equal(issue.subject.input, external ? childPath : replacementPath);
    assert.equal(issue.subject.path, pointer);
    assert.equal(issue.subject.line, external ? undefined : line);
    assert.equal(issue.evidence.assembledPath, '/panels/1' + (external ? '/blocks/1/source' : inlinePath));
    if (external) assert.deepEqual(issue.evidence.origin, { input: replacementPath, path: '/blocks/1/source', line });
    assert.equal(issue.evidence.native.evidence.verifiedRepair, undefined);
  assert.equal(issue.evidence.native.supportedFixes.length, 0);
    assert.match(issue.supportedFixes[0], new RegExp(`remove ${pointer}\\)`, 'u'));
    assert.deepEqual(issue.evidence.verifiedRepair.changes, [{ op: 'remove', path: pointer }]);
    const authored = JSON.parse(fs.readFileSync(issue.subject.input, 'utf8'));
    applyRepairChanges(authored, issue.evidence.verifiedRepair.changes);
    const repairedSpec = external ? authored : authored.blocks[1].spec;
    assert.equal(repairedSpec.connections[0].labelAt, undefined);
    assert.deepEqual(repairedSpec.connections[1].labelAt, spec.connections[1].labelAt);
    fs.writeFileSync(issue.subject.input, JSON.stringify(authored, null, 2));
    const repaired = await patch();
    assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
    assert.equal(read(output).preparedDiagrams.diagrams.native.checks.check.ok, true);
  }
});

test('patch rebases Sequence width advice and the verified edit to the replacement', async t => {
  const dir = temp(t);
  const doc = fixture();
  const { artifact, input } = await deliver(dir, doc);
  const original = fs.readFileSync(input, 'utf8');
  const replacement = structuredClone(doc.panels[1]);
  replacement.blocks.push({
    id: 'sequence', type: 'diagram', diagramType: 'sequence',
    spec: {
      schema_version: 1, diagram_type: 'sequence',
      meta: { title: 'Participant capacity', output: 'sequence.html', viewBox: [640, 480], column_fit: 'fixed' },
      participants: Array.from({ length: 7 }, (_, index) => ({ id: `p${index}`, label: `P${index}`, type: 'backend' })),
      messages: [{ from: 'p5', to: 'p6', label: 'Send', y: 180 }],
    },
  });
  const replacementPath = path.join(dir, 'replacement.json');
  const output = path.join(dir, 'patched.html');
  const patch = () => {
    fs.writeFileSync(replacementPath, JSON.stringify(replacement, null, 2));
    return run(['patch', 'explainer', artifact, 'second', replacementPath, output, '--quality', 'showcase', '--json']);
  };
  const failed = await patch();
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  const issue = JSON.parse(failed.stdout).diagnostics.find(d => d.evidence.native?.code === 'sequence/participant-canvas-width');
  const pointer = '/blocks/1/spec/meta/viewBox';
  assert.equal(issue?.subject.input, replacementPath, failed.stdout);
  assert.equal(issue.subject.path, pointer);
  assert.equal(issue.evidence.assembledPath, `/panels/1${pointer}`);
  assert.ok(issue.supportedFixes.includes(`Grow ${pointer} width to fit every participant without dropping lifelines.`));
  const { kind, changes } = issue.evidence.verifiedRepair;
  assert.equal(kind, 'optional-viewbox-width');
  assert.deepEqual(changes.map(change => change.path), [pointer]);
  applyReplacements(replacement, changes);
  const repaired = await patch();
  assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
  assert.equal(read(output).preparedDiagrams.diagrams.sequence.checks.check.ok, true);
  assert.equal(fs.readFileSync(input, 'utf8'), original);
});

test('Markdown replacement locates inline JSON and shorthand on replacement lines and accepts both repairs', async t => {
  const dir = temp(t), input = path.join(dir, 'author.md'), artifact = path.join(dir, 'original.html');
  const draft = '# What changes? {#patch-document}\n\nOne panel changes.\n\n## Why? {#first}\n\nOld paragraph.\n\n## What stays? {#second}\n\nKeep this paragraph.\n';
  fs.writeFileSync(input, draft);
  const delivery = await run(['deliver', 'explainer', input, artifact, '--json']);
  assert.equal(delivery.status, 0, delivery.stdout + delivery.stderr);
  const replacementPath = path.join(dir, 'replacement.md'), output = path.join(dir, 'patched.html');
  const patch = () => run(['patch', 'explainer', artifact, 'second', replacementPath, output, '--json']);
  const spec = { schema_version: 1, diagram_type: 'tree', meta: { title: 'Hierarchy' },
    nodes: [{ id: 'root', label: 'Root' }, { id: 'child', label: 'Child', parent: 'rot' }] };
  const start = '## What stays? {#second}\n\nKeep this paragraph.\n\n';
  for (const [directive, line, pointer, invalidParent] of [
    [`@tree id=native spec='${JSON.stringify(spec)}'\n`, 5, '/blocks/1/spec/nodes/1/parent', 'rot'],
    ['@tree id=native\n| root | Root |\n| child | Child | rot |\n', 7, '/blocks/1', 'rot'],
    ['@tree id=native\n| root | Root |\n| child | Child | 0oops |\n', 7, '/blocks/1', '0oops'],
  ]) {
    const replacement = start + directive;
    fs.writeFileSync(replacementPath, replacement);
    const rejected = await patch();
    assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
    const d = JSON.parse(rejected.stdout).diagnostics.find(entry => entry.evidence.native?.code === 'tree/missing-parent' || entry.code === 'explainer/diagram-id');
    assert.ok(d, rejected.stdout);
    assert.equal(d.subject.input, replacementPath);
    assert.equal(d.subject.path, pointer);
    assert.equal(d.subject.line, line);
    assert.equal(d.evidence.assembledPath, '/panels/1' + pointer);
    const lines = replacement.split('\n');
    lines[d.subject.line - 1] = lines[d.subject.line - 1].replace(invalidParent, 'root');
    fs.writeFileSync(replacementPath, lines.join('\n'));
    const retried = await patch();
    assert.equal(retried.status, 0, retried.stdout + retried.stderr);
    assert.equal(read(output).preparedDiagrams.diagrams.native.spec.nodes[1].parent, 'root');
  }
  assert.equal(fs.readFileSync(input, 'utf8'), draft);
});

test('malformed Markdown directives report the replacement file and line', async t => {
  const dir = temp(t), input = path.join(dir, 'author.md'), artifact = path.join(dir, 'original.html');
  fs.writeFileSync(input, ['# How? {#page}', '', 'A short answer.', '', '## First? {#first}', '', 'First paragraph.', '',
    '## Second? {#second}', '', 'Second paragraph.', ''].join('\r\n'));
  const delivery = await run(['deliver', 'explainer', input, artifact, '--json']);
  assert.equal(delivery.status, 0, delivery.stdout + delivery.stderr);
  const replacementPath = path.join(dir, 'replacement.md');
  for (const [body, code, line, pointer] of [
    ["@tree id=alpha spec='oops'", 'explainer/parse-diagram', 4, '/'],
    ['@sequence id=alpha\r\n| Client | API | Request | typo |\r\n', 'explainer/diagram-schema', 5, '/blocks/0'],
  ]) {
    fs.writeFileSync(replacementPath, '\r\n## Second? {#second}\r\n\r\n' + body);
    await assert.rejects(preparePanelPatch({ artifactPath: artifact, panelId: 'second', replacementPath }), error => {
      const issue = error.archifyDiagnostics.find(entry => entry.code === code);
      assert.equal(issue?.subject.input, replacementPath);
      assert.equal(issue.subject.line, line);
      assert.equal(issue.subject.path, pointer);
      if (pointer !== '/') assert.match(issue.supportedFixes[0], /shorthand on line 5,/u);
      return true;
    });
  }
});

test('panel patch enforces the assembled UTF-8 budget before parsing the replacement', async t => {
  const dir = temp(t), doc = fixture(), { artifact } = await deliver(dir, doc);
  const replacementPath = path.join(dir, 'replacement.json');
  const panel = doc.panels[1];
  const budget = 16 * 1024 * 1024;
  const overhead = Buffer.byteLength(JSON.stringify(panel)) - Buffer.byteLength(panel.blocks[0].text);
  panel.blocks[0].text = 'é'.repeat(Math.floor((budget - overhead) / 2));
  const replacement = JSON.stringify(panel);
  fs.writeFileSync(replacementPath, replacement);
  const parse = t.mock.method(JSON, 'parse');
  await assert.rejects(preparePanelPatch({ artifactPath: artifact, panelId: 'second', replacementPath }), error =>
    error.archifyDiagnostics?.[0]?.code === 'explainer/source-limit');
  assert.ok(!parse.mock.calls.some(call => call.arguments[0] === replacement), 'The over-budget replacement was parsed');
});

test('showcase failure in an untouched inline panel points to its original draft line', async t => {
  const dir = temp(t), doc = fixture();
  const spec = JSON.parse(fs.readFileSync(sequenceFixture, 'utf8'));
  doc.panels[1].blocks.push({ id: 'native', type: 'diagram', diagramType: 'sequence', spec });
  const { artifact, input } = await deliver(dir, doc);
  const replacementPath = path.join(dir, 'replacement.json');
  fs.writeFileSync(replacementPath, JSON.stringify(doc.panels[0]));
  await assert.rejects(preparePanelPatch({ artifactPath: artifact, panelId: 'first', replacementPath, quality: 'showcase' }), error => {
    const d = error.archifyDiagnostics.find(entry => entry.evidence.native?.code === 'sequence/note-overlap');
    const pointer = '/panels/1/blocks/1/spec/messages/5/note';
    assert.ok(d, JSON.stringify(error.archifyDiagnostics));
    assert.equal(d.subject.input, input);
    assert.equal(d.subject.path, pointer);
    assert.equal(d.subject.line, parseExplainer(fs.readFileSync(input, 'utf8')).sourceMap[pointer].line);
    return true;
  });
});

test('successive patches report an untouched diagram against the embedded panel snapshot', async t => {
  const dir = temp(t), doc = fixture(), { artifact, input } = await deliver(dir, doc);
  const replacementPath = path.join(dir, 'replacement.json'), artifactPath = path.join(dir, 'patched.html');
  doc.panels[1].blocks.push({ id: 'native', type: 'diagram', diagramType: 'sequence',
    spec: JSON.parse(fs.readFileSync(sequenceFixture, 'utf8')) });
  fs.writeFileSync(replacementPath, JSON.stringify(doc.panels[1], null, 2));
  const patched = await run(['patch', 'explainer', artifact, 'second', replacementPath, artifactPath, '--json']);
  assert.equal(patched.status, 0, patched.stdout + patched.stderr);
  fs.writeFileSync(path.join(dir, 'patched-draft.json'), patchedDraftText(input, replacementPath, 1));
  fs.writeFileSync(replacementPath, JSON.stringify(doc.panels[0]));
  const originalDraftText = fs.readFileSync(input, 'utf8');
  for (const draftExists of [true, false]) {
    if (!draftExists) fs.unlinkSync(input);
    await assert.rejects(preparePanelPatch({ artifactPath, panelId: 'first', replacementPath, quality: 'showcase' }), error => {
      const issue = error.archifyDiagnostics.find(entry => entry.evidence.native?.code === 'sequence/note-overlap');
    assert.deepEqual(issue?.subject, { column: 21, component: 'diagram', diagram: 'native', diagramType: 'sequence', input: path.join(dir, 'patched-draft.json'), line: 130, panelId: 'second', path: '/panels/1/blocks/1/spec/messages/5/note'});
      assert.equal(issue.evidence.frozenPanel, undefined);
    assert.equal(issue.evidence.verifiedRepair?.kind, 'optional-vertical-schedule');
    assert.equal(issue.evidence.native.evidence.verifiedRepair?.kind, 'optional-vertical-schedule');
    assert.equal(issue.evidence.native.supportedFixes.length, 1);
    assert.ok(issue.evidence.native.supportedFixes[0].includes('/messages/6/y to 364'));
      assert.ok(issue.supportedFixes.join(' ').includes('/panels/1/blocks/1/spec/messages/6/y to 364'));
      return true;
    });
  }

  fs.writeFileSync(input, originalDraftText);
const externalChild = path.join(dir, 'child.sequence.json');
  fs.writeFileSync(externalChild, fs.readFileSync(sequenceFixture, 'utf8'));
  const externalPanel = { ...fixture().panels[1], blocks: [{ id: 'ext', type: 'diagram', diagramType: 'sequence', source: 'child.sequence.json' }] };
  fs.writeFileSync(replacementPath, JSON.stringify(externalPanel));
  const extPatched = path.join(dir, 'ext-patched.html');
  assert.equal((await run(['patch', 'explainer', artifact, 'second', replacementPath, extPatched, '--json'])).status, 0);
fs.writeFileSync(path.join(dir, 'ext-draft.json'), patchedDraftText(input, replacementPath, 1));
  fs.writeFileSync(replacementPath, JSON.stringify(fixture().panels[0]));
  await assert.rejects(preparePanelPatch({ artifactPath: extPatched, panelId: 'first', replacementPath, quality: 'showcase' }), error => {
    const issue = error.archifyDiagnostics.find(entry => entry.evidence.native?.code === 'sequence/note-overlap');
  assert.equal(issue?.subject.path, '/panels/1/blocks/0/source');
  assert.equal(issue?.subject.input, path.join(dir, 'ext-draft.json'));
    return true;
  });

  const minified = fixture();
  minified.panels[0].blocks[0].text = 'We will perform an analysis of each and every request.';
  const minInput = path.join(dir, 'minified.json'), minArtifact = path.join(dir, 'minified.html');
  fs.writeFileSync(minInput, JSON.stringify(minified));
  assert.equal((await run(['deliver', 'explainer', minInput, minArtifact, '--writing', 'off', '--json'])).status, 0);
  fs.writeFileSync(replacementPath, JSON.stringify(minified.panels[1]));
  await assert.rejects(preparePanelPatch({ artifactPath: minArtifact, panelId: 'second', replacementPath, writingMode: 'strict' }), error => {
    const writing = error.archifyDiagnostics.find(entry => entry.code.startsWith('explainer/writing-'));
    assert.equal(writing?.subject.panelId, 'first');
    assert.equal(writing?.subject.input, minInput);
    return true;
  });

  fs.writeFileSync(replacementPath, '{\n  "id": "second",\n  "title": "Missing brace"');
  await assert.rejects(preparePanelPatch({ artifactPath: minArtifact, panelId: 'second', replacementPath }), error => {
    assert.equal(error.archifyDiagnostics[0]?.subject.input, replacementPath);
    assert.equal(error.archifyDiagnostics[0]?.subject.line, 3);
    return true;
  });
});

test('panel patch across directories retains resource origins for subsequent edits',async t=>{
  const dir=fs.realpathSync(temp(t)),source=path.join(dir,'source'),out=path.join(dir,'out'),moved=path.join(dir,'moved','deep');
  for(const folder of [source,out,moved])fs.mkdirSync(folder,{recursive:true});
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8XcAAAAASUVORK5CYII=','base64');
  fs.writeFileSync(path.join(source,'asset.png'),png);
  const doc=fixture();doc.panels[1].blocks.push({id:'retained-image',type:'image',path:'asset.png',alt:'Retained image'});
  const input=path.join(source,'draft.json'),artifact=path.join(out,'page.html'),replacement=path.join(dir,'replacement.json');
  fs.writeFileSync(input,JSON.stringify(doc));
  const delivered=await run(['deliver','explainer',input,artifact,'--json']);assert.equal(delivered.status,0,delivered.stdout+delivered.stderr);
  const next={...doc.panels[0],title:'Changed title'};fs.writeFileSync(replacement,JSON.stringify(next));
  const relocated=path.join(moved,'page.html');
  const first=await run(['patch','explainer',artifact,'first',replacement,relocated,'--json']);assert.equal(first.status,0,first.stdout+first.stderr);fs.writeFileSync(path.join(moved,'draft.json'),patchedDraftText(input,replacement,0));
  next.blocks=[...next.blocks,{id:'new-image',type:'image',path:'asset.png',alt:'New image'}];fs.writeFileSync(replacement,JSON.stringify(next));
  const output=path.join(out,'final.html');
  const second=await run(['patch','explainer',relocated,'first',replacement,output,'--json']);assert.equal(second.status,0,second.stdout+second.stderr);
  const result=read(output);
  assert.equal(result.sourcePath,undefined);assert.equal(path.resolve(out,result.baseDir),source);
  for(const id of ['retained-image','new-image']){
    assert.equal(path.resolve(out,result.dependencies.find(entry=>entry.id===id).path),path.join(source,'asset.png'));
    assert.deepEqual(Buffer.from(result.preparedSources.assets[id].contentBase64,'base64'),png);
  }
  const checked=await run(['check',output,'--json','--require-provenance']);assert.equal(checked.status,0,checked.stdout+checked.stderr);
});


test('a page without its source directory can patch prose but cannot read unrelated output-local assets',async t=>{
  const dir=temp(t),{artifact}=await deliver(dir),bundle=read(artifact),replacementPath=path.join(dir,'replacement.json');
  bundle.sourcePath=null;bundle.baseDir=null;
  bundle.digest=createHash('sha256').update(JSON.stringify({...bundle,digest:undefined})).digest('hex');
  fs.writeFileSync(artifact,fs.readFileSync(artifact,'utf8').replace(/(<script type="application\/json" id="archify-explainer-prepared">)[\s\S]*?(<\/script>)/,(_,open,close)=>open+JSON.stringify(packPageBundle(bundle))+close));
  const panel={...fixture().panels[0],title:'Updated prose'};fs.writeFileSync(replacementPath,JSON.stringify(panel));
  const result=await preparePanelPatch({artifactPath:artifact,panelId:'first',replacementPath});assert.equal(result.bundle.baseDir,null);
  fs.writeFileSync(path.join(dir,'asset.png'),'An unrelated file beside the HTML');
  panel.blocks.push({id:'new-image',type:'image',path:'asset.png',alt:'New image'});fs.writeFileSync(replacementPath,JSON.stringify(panel));
  await assert.rejects(preparePanelPatch({artifactPath:artifact,panelId:'first',replacementPath}),{message:'Local images require an input directory.'});
});


test('patch output excludes temporary execution paths and is reproducible (#1085)', async t => {
  const dir = temp(t), {artifact, input} = await deliver(dir);
  const replacement = path.join(dir, 'replacement.json'), outputs = ['first', 'second'].map(name => path.join(dir, name, 'patched.html'));
  for (const output of outputs) fs.mkdirSync(path.dirname(output));
  fs.writeFileSync(replacement, JSON.stringify({...fixture().panels[0], title:'A stable replacement'}));
  const original = fs.readFileSync(artifact), source = fs.readFileSync(input);
  let previous;
  for (const output of outputs) {
    const patched = await run(['patch','explainer',artifact,'first',replacement,output,'--json']);
    assert.equal(patched.status, 0, patched.stdout + patched.stderr);
    const bundle = read(output), bytes = fs.readFileSync(output);
    assert.equal(Object.hasOwn(bundle, 'inputPath'), false);
    assert.equal(bundle.sourcePath, undefined);
    assert.doesNotMatch(JSON.stringify(bundle), /archify-explainer-patch-[^/\\]*[/\\]patched-draft\.json/);
    assert.equal(bundle.digest, createHash('sha256').update(JSON.stringify({...bundle,digest:undefined})).digest('hex'));
    if (previous) assert.deepEqual(bytes, previous, 'equivalent output directories give identical HTML despite separate patch temporaries');
    previous = bytes;
    const checked = await run(['check',output,'--json','--require-provenance']);
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  }
  assert.deepEqual(fs.readFileSync(artifact), original);
  assert.deepEqual(fs.readFileSync(input), source);fs.writeFileSync(path.join(dir,'first','draft.json'),patchedDraftText(input,replacement,0));
  fs.unlinkSync(input);
  // A later edit resolves a new relative resource from the original draft directory.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8XcAAAAASUVORK5CYII=','base64');
  fs.writeFileSync(path.join(dir, 'later.png'), png);
  fs.writeFileSync(replacement, JSON.stringify({...fixture().panels[0], blocks:[{id:'new-image',type:'image',path:'later.png',alt:'A later resource'}]}));
  const output = path.join(dir, 'repatched.html');
  const again = await run(['patch','explainer',outputs[0],'first',replacement,output,'--json']);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  const bundle = read(output);
  assert.equal(Object.hasOwn(bundle, 'inputPath'), false);
  assert.equal(bundle.sourcePath, undefined);
  assert.equal(bundle.preparedSources.assets['new-image'].sha256, createHash('sha256').update(png).digest('hex'));
  const checked = await run(['check',output,'--json','--require-provenance']);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('reader serialization omits private bindings for Windows paths and missing origins (#1085)', async t => {
  const dir = temp(t), sourceText = JSON.stringify(fixture());
  const prepared = await prepareExplainer(sourceText, {inputPath:path.join(dir,'draft.json')});
  for (const origin of [true, false]) {
    const bundle = rebindPreparedBundle({...prepared,
      sourcePath:origin ? 'C:\\project\\draft.json' : null,
      baseDir:origin ? 'C:\\project' : null,
      inputPath:'C:\\Users\\FixtureUser\\AppData\\Local\\Temp\\archify-explainer-patch-random\\patched-draft.json'}, {sourceText:prepared.sourceText,document:prepared.document,sourceMap:prepared.sourceMap,format:prepared.format,diagnostics:prepared.diagnostics});
    const before = JSON.stringify(bundle);
    const html = renderExplainer(bundle.document, {preparedBundle:bundle, sourceText:bundle.sourceText,
      sourceMap:bundle.sourceMap, preparedSources:bundle.preparedSources, preparedDiagrams:bundle.preparedDiagrams,
      ...(origin ? {pageDirectory:'C:\\project\\output'} : {})});
    const page = unpackPageBundle(JSON.parse(scanHtml(html).scripts.find(s=>s.attrs.id==='archify-explainer-prepared').text));
    assert.equal(Object.hasOwn(page, 'inputPath'), false);
    assert.doesNotMatch(JSON.stringify(page), /FixtureUser|patched-draft|archify-explainer-patch-random/);
    assert.equal(page.sourcePath, undefined);
    assert.equal(page.digest, createHash('sha256').update(JSON.stringify({...page,digest:undefined})).digest('hex'));
    assert.equal(JSON.stringify(bundle), before, 'private validated bundle must stay unchanged');
  }
});

test('portableBundle under a Windows home retains baseDir so patching finds the draft in the parent directory (#1669)', async t => {
  const dir = fs.realpathSync(temp(t)), sourceText = JSON.stringify(fixture());
  const prepared = await prepareExplainer(sourceText, {inputPath:path.join(dir,'draft.json')});
  const home = 'C:\\Users\\alice\\project';
  const bundle = rebindPreparedBundle({...prepared,
    sourcePath:`${home}\\draft.json`,
    baseDir:home,
    inputPath:'C:\\Users\\alice\\AppData\\Local\\Temp\\archify-explainer-patch-random\\patched-draft.json'}, {sourceText:prepared.sourceText,document:prepared.document,sourceMap:prepared.sourceMap,format:prepared.format,diagnostics:prepared.diagnostics});
  const render = pageDirectory => renderExplainer(bundle.document, {preparedBundle:bundle, sourceText:bundle.sourceText,
    sourceMap:bundle.sourceMap, preparedSources:bundle.preparedSources, preparedDiagrams:bundle.preparedDiagrams, pageDirectory});
  const unpack = html => unpackPageBundle(JSON.parse(scanHtml(html).scripts.find(s=>s.attrs.id==='archify-explainer-prepared').text));
  const page = unpack(render(`${home}\\output`));
  assert.equal(page.baseDir, '..', 'same-home baseDir stays relative instead of being dropped');
  assert.equal(page.digest, createHash('sha256').update(JSON.stringify({...page,digest:undefined})).digest('hex'));
  const crossVolume = unpack(render('D:\\Users\\alice\\project\\output'));
  assert.equal(crossVolume.baseDir, null, 'a baseDir on another volume must not be mistaken for the output directory');
  const output = path.join(dir, 'output');
  fs.mkdirSync(output, {recursive:true});
  const artifact = path.join(output, 'page.html');
  fs.writeFileSync(artifact, render(`${home}\\output`));
  fs.writeFileSync(path.join(dir, 'patch-document.archify.json'), sourceText);
  const replacement = path.join(dir, 'replacement.json');
  fs.writeFileSync(replacement, JSON.stringify({...fixture().panels[0], title:'Updated first panel'}));
  const result = await preparePanelPatch({artifactPath:artifact, panelId:'first', replacementPath:replacement});
  assert.equal(result.sourcePath, path.join(dir, 'patch-document.archify.json'), 'patching through the retained baseDir finds the draft in the parent directory');
  assert.match(result.sourceText, /Updated first panel/, 'the patch applies onto the recovered draft');
});

test('guessed draft recovery skips files over the 16 MiB cap (#1669)', async t => {
  const dir = fs.realpathSync(temp(t)), {artifact} = await deliver(dir), bundle = read(artifact);
  const big = Buffer.alloc(16 * 1024 * 1024 + 1, 0x78);
  bundle.source.sha256 = createHash('sha256').update(big).digest('hex');
  bundle.source.bytes = big.length;
  bundle.digest = createHash('sha256').update(JSON.stringify({...bundle,digest:undefined})).digest('hex');
  fs.writeFileSync(artifact, fs.readFileSync(artifact, 'utf8').replace(/(<script type="application\/json" id="archify-explainer-prepared">)[\s\S]*?(<\/script>)/, (_, open, close) => open + JSON.stringify(packPageBundle(bundle)) + close));
  fs.writeFileSync(path.join(dir, 'patch-document.archify.md'), big);
  const replacement = path.join(dir, 'replacement.json');
  fs.writeFileSync(replacement, JSON.stringify({...fixture().panels[0], title:'Updated first panel'}));
  await assert.rejects(preparePanelPatch({artifactPath:artifact, panelId:'first', replacementPath:replacement}), error => {
    assert.ok(error.archifyDiagnostics?.some(entry => entry.message?.includes('no matching draft file was found')), `expected the no-matching-draft failure, got: ${error.message}`);
    return true;
  });
});

for (const [name, file, data, message] of [
  ['ambiguous separators', 'data.csv', 'name,value\nNorth,"1,25"\nSouth,3\n', /Column "value" in data row 1 needs a single numeric value/],
  ['numeric precision loss', 'data.csv', 'name,value\nNorth,9007199254740993\nSouth,3\n', /Column "value" in data row 1 loses numeric precision.*9007199254740993/],
  ['unquoted JSON underflow', 'data.json', '[{"name":"North","value":1e-500},{"name":"South","value":3}]', /Column "value" in data row 1 loses numeric precision.*1e-500/],
]) test(`patching to Showcase accepts the retained plotted series for ${name}`, async t => {
  const dir = temp(t);
  const doc = fixture();
  doc.panels.push({ id: 'third', title: 'How do numbers look?', blocks: [
    { id: 'retained-chart', type: 'chart', data: { path: file, kind: 'bar', x: 'name', y: ['value'] } },
  ] });
  fs.writeFileSync(path.join(dir, file), data);
  const input = path.join(dir, 'draft.json');
  const artifact = path.join(dir, 'standard.html');
  const patchedOut = path.join(dir, 'showcase.html');
  const replacement = path.join(dir, 'first-panel.json');
  fs.writeFileSync(input, JSON.stringify(doc, null, 2));
  fs.writeFileSync(replacement, JSON.stringify({ ...doc.panels[0], title: 'Updated first panel' }, null, 2));

  const standard = await run(['deliver', 'explainer', input, artifact, '--quality', 'standard', '--json']);
  assert.equal(standard.status, 0, standard.stdout + standard.stderr);
  fs.unlinkSync(path.join(dir, file));

  const keepStandard = await run(['patch', 'explainer', artifact, 'first', replacement, path.join(dir, 'still-standard.html'), '--quality', 'standard', '--json']);
  assert.equal(keepStandard.status, 0, keepStandard.stdout + keepStandard.stderr);

  const upgraded = await run(['patch', 'explainer', artifact, 'first', replacement, patchedOut, '--quality', 'showcase', '--json']);
  assert.equal(upgraded.status, 0, upgraded.stdout + upgraded.stderr);
  assert.equal(fs.existsSync(patchedOut), true);
  const upgradedCheck = await run(['check', patchedOut, '--json']);
  assert.equal(upgradedCheck.status, 0, upgradedCheck.stdout + upgradedCheck.stderr);
});

test('patch reads the active DOM payload when selectedcontent replaces an initial script tag', async t => {
  const dir = temp(t);
  const doc = fixture();
  const input = path.join(dir, 'draft.json');
  const artifact = path.join(dir, 'page.html');
  const standalone = path.join(dir, 'standalone.html');
  const patchedOut = path.join(dir, 'patched.html');
  const replacement = path.join(dir, 'first-panel.json');
  fs.writeFileSync(input, JSON.stringify(doc, null, 2));
  fs.writeFileSync(replacement, JSON.stringify({ ...doc.panels[0], title: 'Updated first panel' }, null, 2));
  assert.equal((await run(['deliver', 'explainer', input, artifact, '--quality', 'standard', '--json'])).status, 0);
  const withReplacedInitScript = fs.readFileSync(artifact, 'utf8').replace(
    '</main>',
    '<select><selectedcontent><script id="archify-explainer-prepared" type="application/json">{}</script></selectedcontent><option><span>Active</span></option></select></main>',
  );
  fs.writeFileSync(standalone, withReplacedInitScript);
  const checked = await run(['check', standalone, '--json']);
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  const patched = await run(['patch', 'explainer', standalone, 'first', replacement, patchedOut, '--quality', 'standard', '--json']);
  assert.equal(patched.status, 0, patched.stdout + patched.stderr);
});
