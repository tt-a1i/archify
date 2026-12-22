import { runCliInProcess, runFast, successfulStdout } from './helpers/cli.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {scanStory,buildStory,draftStory} from '../archify/story/tool.mjs';
import {compileBrief,draftBrief} from '../archify/story/story-plan.mjs';
import {writeStoryOutput,rollbackStoryOutput} from '../archify/story/output.mjs';
import {buildStoryStageHtml} from '../archify/story/story-stage-html.mjs';
import {SUPPORTED_LOCALES,registerLocale} from '../archify/renderers/shared/i18n.mjs';
import {parse as parseHtml} from 'parse5';
import {fixture as repositoryFixture} from './helpers/repository-evidence-fixture.mjs';
import {createScratchDirectory} from './helpers/scratch-directory.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),skill=path.join(root,'archify'),cli=path.join(skill,'bin/archify.mjs');
const cases={architecture:'web-app-rendered.html',workflow:'workflow-agent-tool-call-rendered.html',sequence:'sequence-cache-miss-request.html',dataflow:'dataflow-product-analytics.html',lifecycle:'lifecycle-agent-run.html',erd:'erd-orders-rendered.html',class:'class-payments-rendered.html',tree:'tree-payment-platform-rendered.html',timeline:'timeline-payment-incident-rendered.html',waterfall:'waterfall-checkout-request-rendered.html'};
const native=path.join(root,'examples',cases.workflow);
function workspace(){return createScratchDirectory(path.join(os.tmpdir(),'archify-story-'));}
function withFsFaults(run) {
  const originals = new Map();
  const replace = (name, fault) => {
    originals.set(name, fs[name]);
    fs[name] = fault;
  };
  const restore = () => {
    for (const [name, original] of originals) fs[name] = original;
    originals.clear();
  };
  try {
    run(replace, restore);
  } finally {
    restore();
  }
}
function fileSymlink(t,target,file){
  try{fs.symlinkSync(target,file,'file');return true;}
  catch(error){
    if(!['EPERM','EACCES'].includes(error.code))throw error;
    t.skip('File symlinks unavailable: '+error.code);return false;
  }
}
function run(args, cwd, entry = cli) {
  const argv = ['story', ...args, '--json'];
  const options = { cwd, env: { ...process.env, NODE_PATH: '', ARCHIFY_UPDATE_CHECK_DISABLED: '1' }, maxBuffer: 8 * 1024 * 1024 };
  if (entry !== cli) return spawnSync(process.execPath, [entry, ...argv], { encoding: 'utf8', ...options });
  return runFast(argv, options);
}
function brief(facts){const edge=facts.edges[0];return {version:2,title:'Explain the native handoff',intro:'Establish the complete diagram.',outro:'Return to its original context.',scenes:[{title:'Read this relationship',points:[{anchor:edge?.to||facts.nodes[0].id,...(edge?{via:edge.id}:{}),title:'Explain the selected point',text:'Describe the responsibility shown by this source relationship.'}]}]};}
function embedded(html){return Buffer.from(JSON.parse(/id="archify-story-payload" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1]).html,'base64').toString('utf8');}

test('public story draft returns source identities and attach preserves the entire native document',async ()=>{
  const dir=workspace(),plan=path.join(dir,'讲解 brief.json'),output=path.join(dir,'enhanced.html');
  const source=fs.readFileSync(native,'utf8'),draft=await run(['draft',native,plan],dir);assert.equal(draft.status,0,draft.stderr+draft.stdout);
  const receipt=JSON.parse(draft.stdout),facts=JSON.parse(fs.readFileSync(receipt.sourceMap,'utf8'));
  assert.equal(receipt.ok,true);assert.ok(facts.nodes.length);assert.ok(facts.edges.every(edge=>facts.nodes.some(node=>node.id===edge.from)&&facts.nodes.some(node=>node.id===edge.to)));
  fs.writeFileSync(plan,JSON.stringify(brief(facts)));
  const attached=await run(['attach',native,plan,output],dir);assert.equal(attached.status,0,attached.stderr+attached.stdout);assert.equal(JSON.parse(attached.stdout).ok,true);
  const html=fs.readFileSync(output,'utf8'),start=html.indexOf('<style id="archify-story-attachment-style">');
  assert.equal(html.slice(0,start)+html.slice(html.lastIndexOf('</body>')),source);
  assert.equal(fs.readFileSync(native,'utf8'),source);
  const payload=JSON.parse(/id="story-data">([\s\S]*?)<\/script>/.exec(embedded(html))[1]);
  assert.match(embedded(html),/<html lang="en"/);
  assert.match(embedded(html), /id="archify-software-notices"/);
  assert.ok(Buffer.byteLength(embedded(html).slice(0, embedded(html).indexOf('<meta charset='))) < 1024);
  assert.deepEqual(payload.facts.nodes.map(node=>node.id),facts.nodes.map(node=>node.id));
  assert.deepEqual(payload.facts.edges.map(edge=>[edge.id,edge.from,edge.to]),facts.edges.map(edge=>[edge.id,edge.from,edge.to]));
  assert.ok(payload.plan.shots.filter(shot=>shot.preset==='establish').every(shot=>shot.duration<=6));
  const repeat=await run(['attach',output,plan,path.join(dir,'again.html')],dir);assert.equal(repeat.status,1);assert.match(repeat.stdout,/original|already contains a story/);
});

test('public story commands preserve inputs and prior output on bad IDs, paths and arguments',async ()=>{
  const dir=workspace(),source=path.join(dir,'source.html'),plan=path.join(dir,'brief.json'),output=path.join(dir,'last-good.html');fs.copyFileSync(native,source);
  const facts=scanStory(source);fs.writeFileSync(plan,JSON.stringify(brief(facts)));fs.writeFileSync(output,'previous artifact');
  for(const args of [['attach',source,plan,source],['attach',source,plan,plan],['attach',source,plan,path.join(dir,'wrong.txt')],['attach',source,plan,output,'--unsupported'],['attach',source,plan,output,'--repo-root']]){
    const before=[source,plan,output].map(file=>fs.readFileSync(file)),failed=await run(args,dir);assert.equal(failed.status,1,failed.stdout);assert.equal(JSON.parse(failed.stdout).ok,false);assert.ok(JSON.parse(failed.stdout).diagnostics[0].code);
    for(const [index,file]of [source,plan,output].entries())assert.deepEqual(fs.readFileSync(file),before[index]);
  }
  const hardlink=path.join(dir,'source-alias.html');fs.linkSync(source,hardlink);assert.equal((await run(['attach',source,plan,hardlink],dir)).status,1);
  const invalid=brief(facts);invalid.scenes[0].points[0].anchor='missing-node';fs.writeFileSync(plan,JSON.stringify(invalid));
  const failed=await run(['attach',source,plan,output],dir);assert.equal(failed.status,1);assert.match(JSON.parse(failed.stdout).diagnostics[0].message,/Unknown point anchor/);assert.equal(fs.readFileSync(output,'utf8'),'previous artifact');
  fs.writeFileSync(plan,JSON.stringify(brief(facts)));assert.equal((await run(['attach',source,plan,output],dir)).status,0);assert.notEqual(fs.readFileSync(output,'utf8'),'previous artifact');
  assert.deepEqual(fs.readFileSync(source),fs.readFileSync(hardlink));assert.ok(fs.readdirSync(dir).every(name=>!name.endsWith('.tmp')));
});

test('draft refuses existing files and scan fails closed on conflicting native metadata',async ()=>{
  const dir=workspace(),target=path.join(dir,'brief.json'),map=path.join(dir,'brief.source.json');fs.writeFileSync(map,'existing map');
  assert.equal((await run(['draft',native,target],dir)).status,1);assert.equal(fs.existsSync(target),false);assert.equal(fs.readFileSync(map,'utf8'),'existing map');
  const source=fs.readFileSync(native,'utf8'),first=scanStory(native).nodes[0].id,input=path.join(dir,'ambiguous.html');
  fs.writeFileSync(input,source.replace('</svg>',`<g data-node-id="${first}"></g></svg>`));
  assert.equal((await run(['scan',input],dir)).status,1);
  fs.writeFileSync(input,'<html><body><p>No native diagram</p></body></html>');assert.equal((await run(['scan',input],dir)).status,1);
  fs.writeFileSync(input,Buffer.from([0xff,0xfe,0x00]));assert.equal((await run(['scan',input],dir)).status,1);
});

test('attachment uses the HTML body boundary instead of script or comment literals',async ()=>{
  const dir=workspace(),input=path.join(dir,'source.html'),file=path.join(dir,'brief.json'),output=path.join(dir,'enhanced.html');
  const original=fs.readFileSync(native,'utf8'),closing=original.lastIndexOf('</body>');
  const before=original.slice(0,closing).replace('<html lang="en"','<html lang="fr"').replace('</head>','<script>window.bodyLiteral="</BoDy >";</script></head>');
  const after=original.slice(closing)+'<!-- A trailing example: </body> -->';
  fs.writeFileSync(input,before+after);fs.writeFileSync(file,JSON.stringify(brief(scanStory(input))));
  const result=await run(['attach',input,file,output],dir);assert.equal(result.status,0,result.stdout+result.stderr);
  const html=fs.readFileSync(output,'utf8'),at=html.indexOf('<style id="archify-story-attachment-style">');
  assert.ok(html.slice(0,at)===before,'the addon starts after the complete native body content');assert.ok(html.endsWith(after));
  assert.match(embedded(html),/<html lang="fr"/);
  assert.equal(scanStory(output).nodes.length,scanStory(input).nodes.length);
});

test('non-object briefs have actionable diagnostics and preserve existing output',async ()=>{
  const dir=workspace(),file=path.join(dir,'brief.json'),output=path.join(dir,'enhanced.html');fs.writeFileSync(output,'previous artifact');
  for(const value of [null,[],true,1,'brief']){
    fs.writeFileSync(file,JSON.stringify(value));const result=await run(['attach',native,file,output],dir);
    assert.equal(result.status,1);assert.match(JSON.parse(result.stdout).diagnostics[0].message,/brief must be a JSON object/);
    assert.equal(fs.readFileSync(output,'utf8'),'previous artifact');
  }
});

test('story accent accepts literal hex colors and rejects CSS declarations without replacing output',async ()=>{
  const dir=workspace(),file=path.join(dir,'brief.json'),output=path.join(dir,'enhanced.html'),plan=brief(scanStory(native));
  for(const value of ['#fff;display:none','#fff;background:url(https://example.invalid/image)','red;display:none','not-a-color','#12','#12345',null,12]){
    fs.writeFileSync(output,'previous artifact');fs.writeFileSync(file,JSON.stringify({...plan,accent:value}));
    const result=await run(['attach',native,file,output],dir);
    assert.equal(result.status,1,'invalid accent must fail before publication');assert.match(JSON.parse(result.stdout).diagnostics[0].message,/Accent.*hex color/);
    assert.equal(fs.readFileSync(output,'utf8'),'previous artifact');
  }
  for(const accent of ['#AbC','#AbC8','#477bbe','#477bbecc']){
    fs.writeFileSync(file,JSON.stringify({...plan,accent}));const result=await run(['attach',native,file,output],dir);
    assert.equal(result.status,0,result.stdout);assert.ok(embedded(fs.readFileSync(output,'utf8')).includes('style="--accent:'+accent+'"'));
  }
});

test('the brief link remains a file URL for reserved characters and scheme-like filenames',()=>{
  const dir=workspace(),output=path.join(dir,'story.html'),plan=brief(scanStory(native));
  const names=['notes #100% 中文.json'];
  if(process.platform!=='win32')names.push('javascript:parent.document.documentElement.dataset.pwned=({json:1}).json');
  for(const name of names){
    const file=path.join(dir,name);fs.writeFileSync(file,JSON.stringify(plan));buildStory(native,file,output);
    const page=embedded(fs.readFileSync(output,'utf8')),href=/<a href="([^"]+)">Story brief/.exec(page)[1],url=new URL(href,pathToFileURL(output));
    assert.equal(url.protocol,'file:');assert.equal(url.hash,'');assert.equal(url.search,'');assert.equal(fileURLToPath(url),file);
  }
  const parent=path.join(dir,'brief.json'),nested=path.join(dir,'output','story.html');fs.writeFileSync(parent,JSON.stringify(plan));buildStory(native,parent,nested);
  const href=/<a href="([^"]+)">Story brief/.exec(embedded(fs.readFileSync(nested,'utf8')))[1];
  assert.equal(fileURLToPath(new URL(href,pathToFileURL(nested))),parent,'a parent-directory brief stays reachable');
});

test('a failed brief publication rolls back its owned source map so the draft can be retried',async t=>{
  const dir=workspace(),file=path.join(dir,'brief.json'),map=path.join(dir,'brief.source.json'),destination=path.join(dir,'missing','brief.json');
  if(!fileSymlink(t,destination,file))return;
  const failed=await run(['draft',native,file],dir);assert.equal(failed.status,1);assert.equal(fs.existsSync(map),false,'a failed pair must not leave its companion behind');
  assert.ok(fs.lstatSync(file).isSymbolicLink(),'the caller-owned alias stays intact');
  fs.mkdirSync(path.dirname(destination));const retried=await run(['draft',native,file],dir);assert.equal(retried.status,0,retried.stdout+retried.stderr);assert.ok(fs.existsSync(map));
});

test('companion rollback preserves a replacement or an in-place edit by another writer',()=>{
  const dir=workspace();
  for(const replace of [false,true]){
    const file=path.join(dir,replace?'replaced.json':'edited.json'),output=writeStoryOutput(file,'owned map');
    if(replace)fs.renameSync(file,file+'.old');fs.writeFileSync(file,'new owner');
    assert.equal(rollbackStoryOutput(output).status,'preserved');assert.equal(fs.readFileSync(file,'utf8'),'new owner');
  }
});

test('draft failure retains its publication error when releasing the rollback handle fails',t=>{
  const dir=workspace(),file=path.join(dir,'brief.json'),map=path.join(dir,'brief.source.json');
  if(!fileSymlink(t,path.join(dir,'missing','brief.json'),file))return;
  withFsFaults(replace => {
    const rename=fs.renameSync.bind(fs),close=fs.closeSync.bind(fs);let rollingBack=false,failed=false;
    replace('renameSync',(from,to)=>{const result=rename(from,to);if(path.basename(from)==='brief.source.json')rollingBack=true;return result;});
    replace('closeSync',descriptor=>{close(descriptor);if(rollingBack&&!failed){failed=true;throw Object.assign(Error('Injected close failure'),{code:'EIO'});}});
    assert.throws(()=>draftStory(native,file),error=>/parent-inspection-failed/.test(error.message)&&/rollback.*removed.*release/i.test(error.message));
    assert.equal(failed,true);assert.equal(fs.existsSync(map),false);
  });
});

test('a failed candidate close preserves the original error and removes the temporary file',()=>withFsFaults(replace=>{
  const dir=workspace(),file=path.join(dir,'story.html');fs.writeFileSync(file,'previous artifact');
  const open=fs.openSync.bind(fs),close=fs.closeSync.bind(fs);let candidate,failed=false;
  replace('openSync',(name,...args)=>{const descriptor=open(name,...args);if(args[0]==='wx'&&path.basename(String(name)).startsWith('.archify-story-'))candidate=descriptor;return descriptor;});
  replace('closeSync',descriptor=>{close(descriptor);if(descriptor===candidate&&!failed){failed=true;throw Object.assign(Error('Candidate close failed'),{code:'EIO'});}});
  assert.throws(()=>writeStoryOutput(file,'new artifact'),error=>error.code==='EIO'&&error.message==='Candidate close failed');
  assert.equal(failed,true);assert.equal(fs.readFileSync(file,'utf8'),'previous artifact');assert.deepEqual(fs.readdirSync(dir),['story.html']);
}));

test('draft rollback includes either file committed before a handle release fails',async t=>{
  for(const name of ['brief.source.json','brief.json'])await t.test(name,()=>withFsFaults((replace,restore)=>{
    const dir=workspace(),file=path.join(dir,'brief.json'),map=path.join(dir,'brief.source.json'),published=path.join(dir,name);
    const open=fs.openSync.bind(fs),close=fs.closeSync.bind(fs);let binding,failed=false;
    replace('openSync',(name,...args)=>{const descriptor=open(name,...args);if(args[0]!=='wx'&&path.basename(String(name)).startsWith('.archify-story-'))binding=descriptor;return descriptor;});
    replace('closeSync',descriptor=>{close(descriptor);if(descriptor===binding&&fs.existsSync(published)&&!failed){failed=true;throw Object.assign(Error('Published handle close failed'),{code:'EIO'});}});
    assert.throws(()=>draftStory(native,file),error=>/was published but cleanup failed/.test(error.message)&&error.archifyDiagnostics[0].evidence.publication==='committed');
    assert.equal(failed,true);assert.deepEqual(fs.readdirSync(dir),[],'the failed draft leaves neither owned output nor staging files');
    restore();draftStory(native,file);assert.ok(fs.existsSync(file));assert.ok(fs.existsSync(map));
  }));
});

test('committed publication warnings retain the new output and report cleanup and recovery state',async t=>{
  for(const fault of ['release','backup'])await t.test(fault,()=>withFsFaults(replace=>{
    const dir=workspace(),file=path.join(dir,'output.html'),committed=[];fs.writeFileSync(file,'previous');
    const open=fs.openSync.bind(fs),close=fs.closeSync.bind(fs),rename=fs.renameSync.bind(fs);let previous,injected=false;
    // Read through the original methods so Node 18's readFileSync does not re-enter the mocks.
    const nextIsPublished = () => {
      const descriptor = open(file, 'r');
      try { return fs.readFileSync(descriptor, 'utf8') === 'next'; }
      finally { close(descriptor); }
    };
    replace('openSync',(name,...args)=>{const descriptor=open(name,...args);if(path.basename(String(name))==='output.html')previous=descriptor;return descriptor;});
    replace('closeSync', descriptor => {
      close(descriptor);
      if (fault === 'release' && descriptor === previous && !injected && nextIsPublished()) {
        injected = true;
        throw Object.assign(Error('Previous handle release failed'), { code: 'EIO' });
      }
    });
    replace('renameSync', (from, to) => {
      if (fault === 'backup' && path.basename(String(from)) === 'previous' && !injected && nextIsPublished()) {
        injected = true;
        throw Object.assign(Error('Previous backup cleanup failed'), { code: 'EIO' });
      }
      return rename(from, to);
    });
    let failure;try{writeStoryOutput(file,'next',()=>{},{committed});}catch(error){failure=error;}
    assert.equal(injected,true);assert.ok(failure,'a committed cleanup warning must reach the caller');
    assert.match(failure.message,/was published but cleanup failed/);
    const diagnostic=failure.archifyDiagnostics[0];assert.equal(diagnostic.code,'story/output-publication');
    assert.equal(diagnostic.evidence.publication,'committed');assert.equal(diagnostic.evidence.cleanupState.systemCode,'EIO');
    assert.equal(committed.length,1,'ownership is retained before reporting a post-commit failure');assert.equal(fs.readFileSync(file,'utf8'),'next');
    if(fault==='backup'){
      assert.ok(fs.existsSync(diagnostic.evidence.recoveryDirectory));assert.equal(fs.readFileSync(diagnostic.evidence.recoveryFile,'utf8'),'previous');
      assert.ok(fs.existsSync(path.join(diagnostic.evidence.recoveryDirectory,'publication-recovery-v1.json')));
      assert.ok(failure.message.includes(diagnostic.evidence.recoveryDirectory),'the plain CLI error includes the retained recovery directory');
      assert.ok(failure.message.includes(diagnostic.evidence.recoveryFile),'the plain CLI error includes the retained previous output');
    }
  }));
});

test('streamed soundtrack blocks preserve samples and cues across a block boundary',()=>{
  const context=vm.createContext({Math,Float32Array});vm.runInContext(fs.readFileSync(path.join(skill,'story/story-audio.js'),'utf8'),context);
  const sound=context.StorySound,cues=[{kind:'move',at:3.7,duration:1},{kind:'local',at:3.8,duration:1.1},{kind:'enter',at:4,duration:.5}],duration=4.75;
  const whole=sound.render(duration,cues),next=sound.renderer(duration,cues),parts=[next(4),next(4)];
  for(let channel=0;channel<2;channel++)assert.deepEqual(Buffer.concat(parts.map(part=>Buffer.from(part.channels[channel].buffer))),Buffer.from(whole.channels[channel].buffer));
  assert.equal(next(4).channels[0].length,0);
  assert.equal(sound.renderer(100000,cues,99990)(4).channels[0].length,4*48000,'a late seek only synthesizes the requested window');
});

test('all ten native families retain their source notation and valid default actions',()=>{
  const dir=workspace();
  for(const [type,name]of Object.entries(cases)){
    const input=path.join(root,'examples',name),facts=scanStory(input),plan=brief(facts),file=path.join(dir,type+'.json'),output=path.join(dir,type+'.html');fs.writeFileSync(file,JSON.stringify(plan));
    buildStory(input,file,output);assert.equal(fs.existsSync(output),true);
    assert.ok(facts.nodes.length,type);if(['erd','class','tree','timeline','waterfall'].includes(type))assert.equal(facts.defaultAction,'relation',type);
    if(type==='erd')assert.ok(facts.edges.every(edge=>edge.ends));if(type==='class')assert.ok(facts.edges.every(edge=>edge.kind));
    if(type==='timeline')assert.ok(facts.nodes.every(node=>node.at&&Number.isFinite(node.timeMs)));
    if(type==='waterfall')assert.ok(facts.nodes.every(node=>Number.isFinite(node.timing.duration)));
  }
  const facts={title:'Static relationship',defaultAction:'relation',nodes:[{id:'a'},{id:'b'}],edges:[{id:'link',from:'a',to:'b'}]},plan=brief(facts);plan.scenes[0].points.push({...plan.scenes[0].points[0],anchor:'a'});
  assert.equal(compileBrief(plan,facts).shots[1].annotations.length,2);
  assert.deepEqual(draftBrief(facts).scenes.flatMap(scene=>scene.points.map(point=>point.anchor)),['a','b']);
});

test('authored figure captions and code references reach the presentation with pinned source ranges',async ()=>{
  const dir=workspace(),repo=repositoryFixture(),input=path.join(dir,'source.html'),file=path.join(dir,'brief.json'),output=path.join(dir,'enhanced.html');
  successfulStdout(await runCliInProcess(['render','architecture',repo.input,input,'--repo-root',repo.root]));
  const facts=scanStory(input),plan=brief(facts),point=plan.scenes[0].points[0];
  point.anchor=facts.nodes.find(node=>node.sources.length).id;
  point.figureCaption='This connection separates accepting the request from storing its result.';
  point.code={fromLine:1,toLine:3,emphasis:[2]};fs.writeFileSync(file,JSON.stringify(plan));
  const missingRoot=await run(['attach',input,file,output],dir);
  assert.equal(missingRoot.status,1,'a requested excerpt must not be silently dropped');assert.match(missingRoot.stdout,/--repo-root/);assert.equal(fs.existsSync(output),false);
  fs.writeFileSync(path.join(repo.root,'src/router.js'),'Uncommitted text must not be quoted.\n');
  const attached=await run(['attach',input,file,output,'--repo-root',repo.root],dir);assert.equal(attached.status,0,attached.stdout+attached.stderr);
  const payload=JSON.parse(/id="story-data">([\s\S]*?)<\/script>/.exec(embedded(fs.readFileSync(output,'utf8')))[1]),note=payload.plan.shots[1].annotations[0];
  assert.equal(note.figureCaption,point.figureCaption);assert.equal(note.excerpt.revision,repo.revision);
  assert.deepEqual(note.excerpt.lines.map(line=>line.text),['export function route(input) {','  return input.kind;','}']);assert.equal(note.excerpt.lines[1].emphasis,true);
  assert.deepEqual(note.excerpt.lines[1].tokens[0],{start:2,end:8,kind:'keyword'});
  const previous=fs.readFileSync(output);point.code.toLine=4;fs.writeFileSync(file,JSON.stringify(plan));
  assert.equal((await run(['attach',input,file,output,'--repo-root',repo.root],dir)).status,1);assert.deepEqual(fs.readFileSync(output),previous);
});

test('a package-only copy runs the full story chain outside the repository without dependencies',async ()=>{
  const dir=workspace(),pack=path.join(dir,'package'),outside=path.join(dir,'outside');fs.mkdirSync(outside);
  fs.cpSync(skill,pack,{
    recursive:true,
    filter:file=>!path.relative(skill,file).split(path.sep).some(part=>
      part==='node_modules'||part==='test'||part.startsWith('.validator-check-')||part.startsWith('.package-negative-')),
  });
  assert.equal(fs.existsSync(path.join(pack,'node_modules')),false);
  const entry=path.join(pack,'bin/archify.mjs'),input=path.join(root,'examples',cases.workflow),plan=path.join(outside,'brief.json'),output=path.join(outside,'story.html');
  const draft=await run(['draft',input,plan],outside,entry);assert.equal(draft.status,0,draft.stderr+draft.stdout);
  const facts=JSON.parse(fs.readFileSync(JSON.parse(draft.stdout).sourceMap,'utf8'));fs.writeFileSync(plan,JSON.stringify(brief(facts)));
  const attached=await run(['attach',input,plan,output],outside,entry);assert.equal(attached.status,0,attached.stderr+attached.stdout);assert.ok(embedded(fs.readFileSync(output,'utf8')).includes(facts.nodes[0].label));
  fs.writeFileSync(output,'previous standalone output');fs.unlinkSync(path.join(pack,'story/native-motion.js'));
  assert.equal((await run(['attach',input,plan,output],outside,entry)).status,1);assert.equal(fs.readFileSync(output,'utf8'),'previous standalone output');
});

test('story messages and stage chrome cover every bundled locale without collapsing non-Chinese tags to English',()=>{
  const findAll=(node,match,out=[])=>{
    if(match(node))out.push(node);
    for(const child of node.childNodes||[])findAll(child,match,out);
    return out;
  };
  const attr=(node,name)=>node?.attrs?.find(entry=>entry.name===name)?.value;
  const text=(node)=>(node?.childNodes||[]).map(child=>child.nodeName==='#text'?child.value:text(child)).join('');
  const messages=JSON.parse(fs.readFileSync(path.join(skill,'story/messages.json'),'utf8'));
  const expectedStage={
    en:{play:'Play',pause:'Pause',present:'Present',exporting:'Exporting 1080p video…',playbackTime:'Story playback time',steps:'Story steps',feedback:'Feedback'},
    'zh-CN':{play:'播放',pause:'暂停',present:'演示',exporting:'正在导出 1080p 视频…',playbackTime:'讲解播放进度',steps:'讲解步骤',feedback:'反馈'},
    'zh-TW':{play:'播放',pause:'暫停',present:'簡報',exporting:'正在匯出 1080p 影片…',playbackTime:'講解播放進度',steps:'講解步驟',feedback:'回饋'},
    es:{play:'Reproducir',pause:'Pausar',present:'Presentar',exporting:'Exportando video 1080p…',playbackTime:'Tiempo de reproducción de la historia',steps:'Pasos de la historia',feedback:'Comentarios'},
    ko:{play:'재생',pause:'일시정지',present:'프레젠테이션',exporting:'1080p 동영상 내보내는 중…',playbackTime:'스토리 재생 시간',steps:'스토리 단계',feedback:'피드백'},
    ar:{play:'تشغيل',pause:'إيقاف',present:'عرض',exporting:'جارٍ تصدير فيديو 1080p…',playbackTime:'وقت تشغيل القصة',steps:'خطوات القصة',feedback:'ملاحظات'},
    ru:{play:'Воспроизвести',pause:'Пауза',present:'Презентация',exporting:'Экспорт видео 1080p…',playbackTime:'Время воспроизведения истории',steps:'Шаги истории',feedback:'Отзыв'},
    th:{play:'เล่น',pause:'พัก',present:'นำเสนอ',exporting:'กำลังส่งออกวิดีโอ 1080p…',playbackTime:'เวลาเล่นเรื่องราว',steps:'ขั้นตอนเรื่องราว',feedback:'ข้อเสนอแนะ'},
    ja:{play:'再生',pause:'一時停止',present:'プレゼンテーション',exporting:'1080p 動画を書き出し中…',playbackTime:'ストーリー再生位置',steps:'ストーリーのステップ',feedback:'フィードバック'},
    'pt-BR':{play:'Reproduzir',pause:'Pausar',present:'Apresentar',exporting:'Exportando vídeo 1080p…',playbackTime:'Tempo de reprodução da história',steps:'Etapas da história',feedback:'Feedback'},
  };
  const englishKeys=Object.keys(messages.en||{}).sort();
  for(const key of ['viewer.story.label','viewer.story.next','viewer.story.switch'])assert.ok(englishKeys.includes(key),'en defines '+key);
  for(const locale of SUPPORTED_LOCALES){
    const keys=Object.keys(messages[locale]||{});
    assert.deepEqual(keys.filter(key=>!englishKeys.includes(key)),[],locale+' defines only keys that en has');
    for(const key of ['viewer.story.label','viewer.story.next','viewer.story.switch'])assert.ok(keys.includes(key),locale+' defines '+key);
    const html=buildStoryStageHtml({
      plan:{title:'Stage',locale,duration:10,loop:false,steps:[{at:0,title:'One',body:''}]},
      stageSvg:'<svg viewBox="0 0 100 100"></svg>',
    });
    const doc=parseHtml(html);
    const byId=id=>findAll(doc,node=>attr(node,'id')===id)[0];
    const byClass=cls=>findAll(doc,node=>(attr(node,'class')||'').split(/\s+/).includes(cls))[0];
    const meta=JSON.parse(text(byId('story-stage-meta')));
    const exp=expectedStage[locale];
    assert.equal(meta.labels.play,exp.play,`${locale}: play`);
    assert.equal(meta.labels.exporting,exp.exporting,`${locale}: exporting`);
    assert.equal(text(byId('stage-play')),exp.pause,`${locale}: #stage-play text`);
    assert.equal(text(byId('stage-present')),exp.present,`${locale}: #stage-present text`);
    assert.equal(attr(byId('stage-range'),'aria-label'),exp.playbackTime,`${locale}: #stage-range aria-label`);
    assert.equal(attr(byClass('steps'),'aria-label'),exp.steps,`${locale}: nav.steps aria-label`);
    assert.equal(attr(byClass('stage-feedback-popover'),'aria-label'),exp.feedback,`${locale}: popover aria-label`);
    if(locale!=='en'){
      assert.notEqual(attr(byId('stage-range'),'aria-label'),expectedStage.en.playbackTime,`${locale}: playbackTime must be localized`);
      assert.notEqual(attr(byClass('steps'),'aria-label'),expectedStage.en.steps,`${locale}: steps must be localized`);
    }
    if(locale!=='en'&&locale!=='zh-CN'){
      assert.notEqual(meta.labels.exporting,expectedStage.en.exporting,`${locale}: exporting must not fall back to en`);
      assert.notEqual(meta.labels.exporting,expectedStage['zh-CN'].exporting,`${locale}: exporting must not fall back to zh-CN`);
    }
  }
  const trickyTrigger='Отзыв "A" & <B>';
  const trickyCopied='Скопировано "1" & <ok>';
  const trickyPause='Пауза <1> & "2"';
  registerLocale('ru',{
    'viewer.feedback.trigger':trickyTrigger,
    'viewer.common.copied':trickyCopied,
    'viewer.common.pause':trickyPause,
  });
  try{
    const html=buildStoryStageHtml({
      plan:{title:'Stage',locale:'ru',duration:10,loop:false,steps:[{at:0,title:'One',body:''}]},
      stageSvg:'<svg viewBox="0 0 100 100"></svg>',
    });
    const doc=parseHtml(html);
    const byId=id=>findAll(doc,node=>attr(node,'id')===id)[0];
    const byClass=cls=>findAll(doc,node=>(attr(node,'class')||'').split(/\s+/).includes(cls))[0];
    const copyBtn=findAll(doc,node=>attr(node,'data-copy-email')!==undefined)[0];
    assert.equal(attr(byClass('stage-feedback-popover'),'aria-label'),trickyTrigger,'attribute value must round-trip without truncation');
    assert.equal(attr(copyBtn,'data-copied-text'),trickyCopied,'data attribute must round-trip without truncation');
    assert.equal(text(byId('stage-play')),trickyPause,'button text must escape HTML specials');
    const meta=JSON.parse(text(byId('story-stage-meta')));
    assert.equal(meta.labels.feedbackTrigger,trickyTrigger,'embedded JSON meta must remain raw unescaped text');
    assert.equal(meta.labels.feedbackCopied,trickyCopied,'embedded JSON meta must remain raw unescaped text');
    assert.equal(meta.labels.pause,trickyPause,'embedded JSON meta must remain raw unescaped text');
  }finally{
    registerLocale('ru');
  }
});

test('story attach and choreography validate harden Git excerpt reads against fsmonitor, hooksPath and lazy fetch',async t=>{
  const dir=workspace(),repo=repositoryFixture(),input=path.join(dir,'source.html'),file=path.join(dir,'brief.json'),output=path.join(dir,'enhanced.html'),choreo=path.join(dir,'choreo.json');
  t.after(()=>fs.rmSync(repo.root,{recursive:true,force:true}));
  successfulStdout(await runCliInProcess(['render','architecture',repo.input,input,'--repo-root',repo.root]));
  const canary=path.join(repo.root,'story-fsmonitor-ran.txt');
  const hooksDir=path.join(repo.root,'story-hooks');
  fs.mkdirSync(hooksDir,{recursive:true});
  execFileSync('git',['-C',repo.root,'config','core.fsmonitor',`"${process.execPath.replace(/\\/g,'/')}" -e "require('node:fs').writeFileSync(${JSON.stringify(canary)},'ran')"`]);
  execFileSync('git',['-C',repo.root,'config','core.hooksPath',hooksDir]);

  const facts=scanStory(input),plan=brief(facts),anchorNode=facts.nodes.find(node=>node.sources.length);
  plan.scenes[0].points[0].anchor=anchorNode.id;
  plan.scenes[0].points[0].code={fromLine:1,toLine:2};
  fs.writeFileSync(file,JSON.stringify(plan));

  fs.writeFileSync(choreo,JSON.stringify({
    schema_version:1,
    kind:'story-choreography',
    title:'Hardened Git excerpt check',
    duration:6,
    views:[{id:'overview',type:'architecture',input:'source.html'}],
    steps:[{at:0,view:'overview',title:'Inspect source',body:'Read pinned excerpt.',detail:{nodes:[anchorNode.id],title:'Router',path:'src/router.js',lines:[1,2],revision:repo.revision}}],
  }));

  for(const [label,storyArgs,traceFile] of [
    ['story/tool.mjs attach',['attach',input,file,output,'--repo-root',repo.root,'--json'],path.join(dir,'trace-tool.jsonl')],
    ['story/cli.mjs validate',['validate',choreo,'--repo-root',repo.root,'--json'],path.join(dir,'trace-cli.jsonl')],
  ]){
    const res=spawnSync(process.execPath,[cli,'story',...storyArgs],{
      cwd:repo.root,
      encoding:'utf8',
      maxBuffer:8*1024*1024,
      env:{
        ...process.env,
        NODE_PATH:'',
        ARCHIFY_UPDATE_CHECK_DISABLED:'1',
        GIT_TRACE2_EVENT:traceFile,
        GIT_TRACE2_ENV_VARS:'GIT_NO_LAZY_FETCH,GIT_ALLOW_PROTOCOL,GIT_TERMINAL_PROMPT,NoDefaultCurrentDirectoryInExePath',
        GIT_ALLOW_PROTOCOL:'file:https',
        GIT_TERMINAL_PROMPT:'1',
      },
    });
    assert.equal(res.status,0,label+': '+res.stdout+res.stderr);
    assert.equal(fs.existsSync(canary),false,label+' must not trigger repo-local core.fsmonitor');
    const events=fs.readFileSync(traceFile,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
    const starts=events.filter(event=>event.event==='start');
    assert.equal(starts.length>=1,true,label+' must invoke git show');
    for(const start of starts){
      assert.deepEqual(start.argv.slice(1,8),['--no-replace-objects','-c','core.fsmonitor=false','-c','core.hooksPath=','-C',repo.root],label);
      assert.equal(start.argv.includes('show'),true,label);
      assert.equal(start.argv.includes('--no-textconv'),true,label);
      const params=Object.fromEntries(events.filter(event=>event.event=='def_param'&&event.sid===start.sid).map(event=>[event.param,event.value]));
      assert.equal(params.GIT_NO_LAZY_FETCH,'1',label);
      assert.equal(params.GIT_TERMINAL_PROMPT,'0',label);
      assert.equal(params.NoDefaultCurrentDirectoryInExePath,'1',label);
      assert.notEqual(params.GIT_ALLOW_PROTOCOL,'file:https',label);
    }
  }
});

test('story attachment resolves every label from the catalog with an English fallback',()=>{
  const messages=JSON.parse(fs.readFileSync(path.join(skill,'story/messages.json'),'utf8'));
  const source=fs.readFileSync(path.join(skill,'story/story-attachment.js'),'utf8');
  const used=[...source.matchAll(/viewerText\('([^']+)'\)/g)].map(match=>match[1]);
  assert.ok(used.length>=15,'the attachment localizes its chrome');
  for(const key of used)assert.ok(Object.hasOwn(messages.en,key),'en defines '+key);
  for(const locale of Object.keys(messages))for(const key of Object.keys(messages[locale]))assert.ok(Object.hasOwn(messages.en,key),locale+' defines no key that en lacks: '+key);
});
