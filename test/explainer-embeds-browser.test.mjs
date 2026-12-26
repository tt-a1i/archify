import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { unpackPageBundle } from '../archify/explainer/page-bundle.mjs';
import { inspectPublicHtml, inspectExplainerBrowser, inspectNativePreviewLayout, inspectNativeViewer } from '../archify/explainer/browser-check.mjs';
import {
  chrome, pool, dir, artifact,
  documentTest, formalDocument, pageValue, keyboardActivate, keyboardPress, generateFollowUpPage, followUpNavigation,
} from './helpers/explainer-browser.mjs';

async function waitForPageState(browser, condition, message, stableMs = 0, describe = null) {
 const matched = await pageValue(browser,`(async () => {
  const deadline = performance.now() + 5000;
  let since;
  do {
   if (${condition}) {
    since ??= performance.now();
    if (performance.now() - since >= ${stableMs}) return true;
   } else {
    since = undefined;
   }
   await new Promise(requestAnimationFrame);
  } while (performance.now() < deadline);
  return false;
 })()`);
 if (!matched && describe) {
  const details = await pageValue(browser, describe);
  assert.equal(matched, true, `${message} (${JSON.stringify(details)})`);
 }
 assert.equal(matched, true, message);
}

test('native Viewer inspection finds srcdoc iframes with either CDP parent field',async()=>{
 for (const field of ['parentFrameId','parentId']) {
  const frameId='outer';
  const calls=[];
  const targetInfos=[
   {targetId:'other-frame',type:'iframe',[field]:'other-parent',url:'about:srcdoc'},
   {targetId:'other-url',type:'iframe',[field]:frameId,url:'about:blank'},
   {targetId:'other-type',type:'page',[field]:frameId,url:'about:srcdoc'},
   {targetId:'viewer',type:'iframe',[field]:frameId,url:'about:srcdoc'},
  ];
  const browser={sessionPromise:Promise.resolve('outer-session'),cdp:{async send(method,params,session){
   calls.push([method,params,session]);
   switch(method){
    case 'Page.getFrameTree': return {frameTree:{frame:{id:frameId}}};
    case 'Target.getTargets': return {targetInfos};
    case 'Target.attachToTarget': return {sessionId:'viewer-session'};
    case 'Runtime.enable':
    case 'Target.detachFromTarget': return {};
    case 'Runtime.evaluate': return {result:{value:{hasViewer:true}}};
    default: assert.fail(`Unexpected CDP method: ${method}`);
   }
  }}};
  assert.deepEqual(await inspectNativeViewer(browser),{available:true,targetId:'viewer',hasViewer:true,errors:[]},field);
  assert.deepEqual(calls.find(([method])=>method==='Target.attachToTarget')?.[1],{targetId:'viewer',flatten:true});
  assert.deepEqual(calls.at(-1).slice(0,2),['Target.detachFromTarget',{sessionId:'viewer-session'}]);
  targetInfos.pop();
  calls.length=0;
  assert.deepEqual(await inspectNativeViewer(browser),{available:false,errors:[]},field);
  assert.deepEqual(calls.map(([method])=>method),['Page.getFrameTree','Target.getTargets']);
 }
});


documentTest('native step opens the complete Viewer and focuses exact nodes and edges with readable graph text', nativeFocus);
documentTest('a Viewer that fails to inflate reports the error and opens on the next click', retryFailedViewer);
documentTest('a hosted Viewer keeps preset controls and blueprint decoration without standalone badges', hostedPreset);
documentTest('wide frozen native previews keep every node visible at 1280 and reclaim the 1440 text floor on live resize', responsivePreview);
documentTest('nodes bound only to a source stay keyboard reachable and open their source card', sourceOnlyKeyboard);

test('retry layout and referenced node explanations remain readable and keyboard accessible after a prose edit',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const rows=['enter | Enter','check | Check?','verify | Verify?','record | Record','done | Done','revise | Revise',
  'enter > check','check > verify | yes','verify > record | yes','record > done',
  'check > revise | no','verify > revise | no','record > revise | error','revise > enter | retry | dashed'];
 const doc=formalDocument();doc.meta.id='shared-explanation';
 doc.panels.push({id:'retry-panel',title:'How does a retry work?',blocks:[{id:'retry',type:'diagram',diagramType:'workflow',
  spec:compileExplainerDiagram('workflow',rows,{id:'retry',title:'Review and retry'}),nodeBlocks:{check:'claim'}}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,quality:'showcase'});
 const browser=await pool.acquire();
 try {
  for (const text of ['One original explanation.','An edited explanation with literal `<script>` text.']) {
   doc.panels[0].blocks[0].text=text;
   const file=artifact(text.startsWith('One')?'content-original':'content-edited',renderExplainer(doc,{preparedDiagrams,sourceText:JSON.stringify(doc)}));
   await browser.resetPage();const measured=await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
   assert.deepEqual(measured.consoleErrors,[]);assert.deepEqual(measured.overflowElements,[]);
   const shown=await pageValue(browser,`(function(){const node=document.querySelector('#retry [data-node-id="check"]');node.focus();const card=document.querySelector('.source-card');return {focused:document.activeElement===node,visible:!card.hidden,text:card.querySelector('.source-content').textContent,target:card.querySelector('a').getAttribute('href'),nodes:document.querySelectorAll('#retry [data-node-id]').length,edges:new Set([...document.querySelectorAll('#retry [data-edge-id]')].map(e=>e.dataset.edgeId)).size,uniqueIds:new Set([...document.querySelectorAll('[id]')].map(e=>e.id)).size===document.querySelectorAll('[id]').length};})()`);
   assert.equal(shown.focused,true);assert.equal(shown.visible,true);assert.equal(shown.text,text.replaceAll('`',''));
   assert.equal(shown.target,'#claim');assert.equal(shown.nodes,6);assert.equal(shown.edges,8);assert.equal(shown.uniqueIds,true);
   const tree=await browser.cdp.send('Accessibility.getFullAXTree',{},await browser.sessionPromise);
   const accessible=tree.nodes.find(node=>node.role?.value==='button'&&node.name?.value==='Check?');
   assert.equal(accessible?.description?.value,text.replaceAll('`',''),'assistive readers get the same current paragraph');
  }
  // Exercise delayed dismissal on a real blur before measuring normal Tab order.
  await pageValue(browser,`document.querySelector('#retry [data-node-id="check"]').blur()`);
  await waitForPageState(browser,`document.querySelector('.source-card').hidden`, 'blur dismisses the source card');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Escape');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  const nextFocus = await pageValue(browser,'document.activeElement.dataset.qaKey');
  assert.ok(nextFocus, 'the invoking node has a normal next keyboard destination');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  // An immediate match could miss a pending dismissal from the opener's blur.
  await waitForPageState(browser,`!document.querySelector('.source-card').hidden &&
    document.activeElement === document.querySelector('.source-card a')`,
    'Tab reaches a paragraph link that remains visible through the hide delay', 160);
  await keyboardActivate(browser,'.source-card a','Tab',true);
  assert.equal(await pageValue(browser,'document.activeElement===document.querySelector(\'#retry [data-node-id="check"]\')'),true,'Shift+Tab returns to the invoking node');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  await keyboardActivate(browser,'.source-card a','Tab');
  assert.equal(await pageValue(browser,'document.activeElement.dataset.qaKey'),nextFocus,'Tab leaves the card in the normal document order after its invoking node');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  await keyboardActivate(browser,'.source-card a','Escape');
  assert.equal(await pageValue(browser,'document.querySelector(".source-card").hidden&&document.activeElement===document.querySelector(\'#retry [data-node-id="check"]\')'),true,'Escape closes the card and returns focus');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  assert.equal(await pageValue(browser,'document.activeElement.dataset.qaKey'),nextFocus,'after dismissal, Tab proceeds without reopening the card');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  await keyboardActivate(browser,'.source-card a');
  assert.equal(await pageValue(browser,'location.hash'), '#claim', 'the focused paragraph link navigates with Enter');
  for(const key of ['Enter',' ']) {
   await keyboardActivate(browser,'#retry [data-node-id="check"]',key);
   let focused;for(let attempt=0;attempt<40;attempt++){focused=await inspectNativeViewer(browser);if(focused.available&&focused.nodes.includes('check'))break;await new Promise(resolve=>setTimeout(resolve,50));}
   assert.deepEqual(focused.nodes,['check'],'keyboard activation keeps the existing native Viewer action');
   await keyboardActivate(browser,'[data-close-diagram]');
   assert.equal(await pageValue(browser,'document.activeElement===document.querySelector(\'#retry [data-node-id="check"]\')'),true,'closing the Viewer returns to its invoking node');
  }
 }finally{await browser.close();}
});

async function sourceOnlyKeyboard(artifact,dir){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('workflow',['check | Check?','done | Done','check > done | Done'],{title:'Check flow',id:'sources-flow'});
 const doc=formalDocument();doc.meta.id='sources-only-keyboard';
 doc.panels.push({id:'flow',title:'Where does the check lead?',blocks:[{id:'sources-flow',type:'diagram',diagramType:'workflow',spec,nodeSources:{check:'example'}}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'sources-only.json'),quality:'showcase'});
 const file=artifact('sources-only',renderExplainer(doc,{preparedDiagrams,sourceText:JSON.stringify(doc),preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=await pool.acquire();
 try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1280,keyboard:false});
  const attrs=await pageValue(browser,`(function(){
   const bound=document.querySelector('#sources-flow [data-node-id="check"]'),plain=document.querySelector('#sources-flow [data-node-id="done"]');
   return {bound:{tabindex:bound.getAttribute('tabindex'),role:bound.getAttribute('role'),label:bound.getAttribute('aria-label'),describedby:bound.hasAttribute('aria-describedby'),hasSource:bound.classList.contains('has-source')},
    plain:{tabindex:plain.getAttribute('tabindex'),role:plain.getAttribute('role'),hasSource:plain.classList.contains('has-source')}};})()`);
  assert.deepEqual(attrs.bound,{tabindex:'0',role:'button',label:'Check?',describedby:false,hasSource:true},'a source-only node is a labelled keyboard target without a paragraph description');
  assert.deepEqual(attrs.plain,{tabindex:null,role:null,hasSource:false},'nodes without a source binding stay out of the keyboard order');
  // Focus opens the same card a citation opens, so a keyboard reader reaches the source too.
  await pageValue(browser,`document.querySelector('#sources-flow [data-node-id="check"]').focus()`);
  await waitForPageState(browser,`!document.querySelector('.source-card').hidden`,'focusing a source-only node opens its source card');
  assert.equal(await pageValue(browser,`document.querySelector('.source-card .source-head b').textContent`),'Example','the card names the bound source');
  // Enter and Space keep the node's click behaviour: the Viewer opens focused on it and closing returns focus.
  for(const key of ['Enter',' ']){
   await keyboardActivate(browser,'#sources-flow [data-node-id="check"]',key);
   let focused;for(let attempt=0;attempt<40;attempt++){focused=await inspectNativeViewer(browser);if(focused.available&&focused.nodes.includes('check'))break;await new Promise(resolve=>setTimeout(resolve,50));}
   assert.deepEqual(focused.nodes,['check'],`${key} on a source-only node opens the Viewer focused on it`);
   await keyboardActivate(browser,'[data-close-diagram]');
   assert.equal(await pageValue(browser,`document.activeElement===document.querySelector('#sources-flow [data-node-id="check"]')`),true,'closing the Viewer returns to its invoking node');
  }
  // Escape closes the card cleanly without moving focus away from the node.
  await pageValue(browser,`document.querySelector('#sources-flow [data-node-id="check"]').focus()`);
  await waitForPageState(browser,`!document.querySelector('.source-card').hidden`,'the card reopens for the Escape check');
  await keyboardPress(browser,'Escape');
  assert.deepEqual(await pageValue(browser,`[document.querySelector('.source-card').hidden,document.activeElement===document.querySelector('#sources-flow [data-node-id="check"]')]`),[true,true],'Escape closes the card and keeps focus on the invoking node');
 }finally{await browser.close();}
}

async function closeNativeDiagram(browser){
 // dialog.close() queues close; the reader restores opener focus in that
 // event. Finish it before the next helper focuses its requested step.
 await pageValue(browser,`(()=>{const dialog=document.querySelector('#diagram-dialog');window.__nativeCloseResult=new Promise(resolve=>{const state=closed=>({closed,open:dialog.open,activeElement:document.activeElement?.outerHTML?.slice(0,400)});const finish=()=>{clearTimeout(timeout);resolve(state(true));};const timeout=setTimeout(()=>{dialog.removeEventListener('close',finish);resolve(state(false));},5000);dialog.addEventListener('close',finish,{once:true});});})()`);
 await keyboardActivate(browser,'[data-close-diagram]');
 const closed=await pageValue(browser,'(async()=>{const result=await window.__nativeCloseResult;delete window.__nativeCloseResult;return result;})()');
 assert.equal(closed.closed,true,JSON.stringify(closed));assert.equal(closed.open,false,JSON.stringify(closed));
}

async function nativeFocus(artifact,dir){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('sequence',['actor api | API | backend','actor redis | Redis | database','api | redis | Read cache','redis | api | Return cache'],{title:'Cache lookup',id:'native',quality:'showcase'});
 const doc=formalDocument();doc.meta.id='native-browser';doc.meta.quality_profile='showcase';doc.panels.push({id:'how',title:'Where does the request go?',blocks:[{id:'native',type:'diagram',diagramType:'sequence',spec},{id:'step',type:'steps',items:[{id:'read-step',text:'Read cache',target:{diagram:'native',node:'api',edges:['api-to-redis-1']}},{id:'return-step',text:'Return cache',target:{diagram:'native',node:'redis',edges:['redis-to-api-1']}}]}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'source.json'),quality:'showcase'});
 const file=artifact('native',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=await pool.acquire();try {const metrics=await inspectExplainerBrowser(browser,{artifactPath:file,width:1440,height:900,theme:'light'});assert.deepEqual(metrics.interactionFailures,[]);assert.equal(metrics.nativeText.length,1);assert.ok(metrics.nativeText[0].ratio>=.75,JSON.stringify(metrics.nativeText));assert.equal(metrics.print.ok,true);assert.ok(metrics.noJavaScript.every(e=>e.ok));
  await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  const focusStep=async(index,nodes,edges)=>{await keyboardActivate(browser,`[data-block-type=steps] [data-diagram-hash="focus=${nodes[0]}"]`);let actual;for(let attempt=0;attempt<40;attempt++){actual=await inspectNativeViewer(browser);if(actual.available&&JSON.stringify(actual.nodes)===JSON.stringify(nodes)&&actual.edges.length===edges.length&&edges.every(id=>actual.edges.includes(id)))break;await new Promise(resolve=>setTimeout(resolve,50));}assert.deepEqual(actual.nodes,nodes,JSON.stringify(actual));assert.deepEqual(actual.edges,edges,JSON.stringify(actual));return actual;};
  // Closing the modal makes the next step reachable. Reopening uses the same
  // iframe with a different target, and the third opening changes it back. Actual child DOM selection is the proof, not the host's last ack.
  const first=await focusStep(1,['api'],['api-to-redis-1']);await closeNativeDiagram(browser);const second=await focusStep(2,['redis'],['redis-to-api-1']);assert.equal(second.targetId,first.targetId,'The second step must update the existing native iframe');await closeNativeDiagram(browser);const reopened=await focusStep(1,['api'],['api-to-redis-1']);assert.equal(reopened.targetId,first.targetId);await closeNativeDiagram(browser);
  const corrupted=artifact('native-small-text',fs.readFileSync(file,'utf8').replace('</style>','\n.diagram-preview svg{width:100%!important;min-width:0!important}.diagram-preview{width:200px!important}\n</style>'));
  const broken=await inspectExplainerBrowser(browser,{artifactPath:corrupted,width:1440,height:900,theme:'light'});assert.ok(broken.interactionFailures.some(e=>e.name==='diagram-text'),'Actual reduced graph text must fail the 75% gate');
 }finally{await browser.close();}
}

async function retryFailedViewer(artifact,dir){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('sequence',['actor api | API | backend','actor redis | Redis | database','api | redis | Read cache'],{title:'Cache lookup',id:'native',quality:'showcase'});
 const doc=formalDocument();doc.meta.id='viewer-retry';doc.meta.quality_profile='showcase';
 doc.panels.push({id:'how',title:'Where does the request go?',blocks:[{id:'native',type:'diagram',diagramType:'sequence',spec}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'source.json'),quality:'showcase'});
 const file=artifact('viewer-retry',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=await pool.acquire();try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  const open='[data-open-diagram="native"]';
  const state=`(()=>{const d=document.querySelector('#diagram-dialog'),t=document.querySelector('#toast');return {open:d.open,loading:!d.querySelector('.dialog-loading').hidden,frames:d.querySelectorAll('iframe').length,ready:d.dataset.nativeReady,toast:t.classList.contains('visible')&&t.textContent};})()`;
  // Read the gzip payload as zlib: the browser rejects the stream as it does for a damaged one.
  await pageValue(browser,`(()=>{const Native=window.DecompressionStream;window.__restoreInflate=()=>{window.DecompressionStream=Native;};window.DecompressionStream=class{constructor(){return new Native('deflate');}};return true;})()`);
  for(const attempt of ['first','second']) {
   await pageValue(browser,`document.querySelector('#toast').classList.remove('visible')`);
   await keyboardActivate(browser,open);
   await waitForPageState(browser,`document.querySelector('#toast').classList.contains('visible')`,`the ${attempt} failure is reported`,0,state);
   const failed=await pageValue(browser,state);
   assert.deepEqual({...failed,toast:Boolean(failed.toast)},{open:false,loading:false,frames:0,ready:'false',toast:true},`${attempt} failure: ${JSON.stringify(failed)}`);
  }
  await pageValue(browser,'(()=>{window.__restoreInflate();return true;})()');
  await keyboardActivate(browser,open);
  await waitForPageState(browser,`document.querySelector('#diagram-dialog').dataset.nativeReady==='true'`,'the next click opens the Viewer',0,state);
  const opened=await pageValue(browser,state);
  assert.deepEqual([opened.open,opened.loading,opened.frames],[true,false,1],JSON.stringify(opened));
 }finally{await browser.close();}
}

async function hostedPreset(artifact,dir){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('sequence',['role backend | Cache engine','actor api | API | backend','actor redis | Redis | database','api | redis | Read cache'],{title:'Cache lookup',id:'native',quality:'showcase'});
 const doc=formalDocument();delete doc.meta.locale;doc.meta.id='hosted-browser';doc.meta.style='editorial';doc.meta.quality_profile='showcase';doc.panels.push({id:'how',title:'Where does the request go?',blocks:[{id:'native',type:'diagram',diagramType:'sequence',spec},{id:'step',type:'steps',items:[{id:'read-step',text:'Read cache',target:{diagram:'native',node:'api',edges:['api-to-redis-1']}}]}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'source.json'),quality:'showcase'});
 const file=artifact('hosted',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=await pool.acquire();try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  await keyboardActivate(browser,'[data-block-type=steps] [data-diagram-hash="focus=api"]');
  // The preset is applied before the child restores focus and reports it after paint.
  await waitForPageState(browser,`document.querySelector('#diagram-dialog').dataset.nativeFocus`,
    'the hosted Viewer finishes its initial focus request');
  const viewer=await inspectNativeViewer(browser);
  assert.equal(viewer.preset,'editorial',JSON.stringify(viewer));
  assert.deepEqual(viewer.badges,['none','none'],'The header badge and the plate stay off in a hosted Viewer');
  // Enter the hosted frame as a reader would. Chrome 158 keeps child focus
  // on body when DevTools calls .focus() before the host enters that frame.
  // Wait for the dialog and iframe layout to settle after Target.detachFromTarget
  // and focus emulation before dispatching Tab across the frame boundary.
  await waitForPageState(browser,`(()=>{const d=document.querySelector('#diagram-dialog'),f=d?.querySelector('iframe'),r=f?.getBoundingClientRect();return Boolean(d?.open&&d.dataset.nativeReady==='true'&&d.querySelector('.dialog-loading')?.hidden&&r&&r.width>0&&r.height>0);})()`,
    'the hosted Viewer dialog and iframe are ready for keyboard focus');
  await browser.cdp.send('Emulation.setFocusEmulationEnabled',{enabled:true},await browser.sessionPromise);
  await pageValue(browser,`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  assert.equal(await pageValue(browser,`(function(){const e=document.querySelector('[data-close-diagram]');if(!e)return false;e.scrollIntoView({block:'center'});e.focus();return document.activeElement===e;})()`),true,'[data-close-diagram]');
  await pageValue(browser,`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  await keyboardPress(browser,'Tab');
  await waitForPageState(browser,`document.activeElement.matches('#diagram-dialog iframe')`,
    'Tab enters the native Viewer from the dialog close button', 0,
    `(()=>{const d=document.querySelector('#diagram-dialog'),f=d?.querySelector('iframe'),a=document.activeElement,r=f?.getBoundingClientRect();return {activeTag:a?.tagName||null,activeId:a?.id||null,activeClass:a?.className||null,activeHtml:a?.outerHTML?.slice(0,240)||null,hasFocus:document.hasFocus(),dialogOpen:Boolean(d?.open),nativeReady:d?.dataset.nativeReady||null,loadingHidden:Boolean(d?.querySelector('.dialog-loading')?.hidden),iframeRect:r?{width:r.width,height:r.height}:null};})()`);
  const attached=await browser.cdp.send('Target.attachToTarget',{targetId:viewer.targetId,flatten:true});
  try {
   const lens=await browser.cdp.send('Runtime.evaluate',{expression:`(()=>{document.querySelector('#btn-semantic-lens').click();return {title:document.querySelector('#semantic-lens-title').textContent,instruction:document.querySelector('.semantic-lens-instruction').textContent,backendKind:document.querySelector('.semantic-lens-kind[data-kind="backend"]')?.textContent||''};})()`,returnByValue:true},attached.sessionId);
   assert.equal(lens.result.value.title,'比较分组');
   assert.equal(lens.result.value.instruction,'选择一个分组以高亮对应元素。');
   assert.match(lens.result.value.backendKind,/Cache engine/);
   await browser.cdp.send('Runtime.evaluate',{expression:`document.querySelector('#semantic-lens-close').click()`,returnByValue:true},attached.sessionId);
   for(const preset of ['signal-flow','blueprint','editorial','classic']) {
    for(const selector of ['#btn-preset',`[data-preset-value="${preset}"]`]) {
     const focused=await browser.cdp.send('Runtime.evaluate',{expression:`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();return {focused:document.activeElement===e,selector:${JSON.stringify(selector)},active:document.activeElement?.outerHTML?.slice(0,400),documentFocused:document.hasFocus(),menuOpen:document.querySelector('#preset-menu').classList.contains('open'),visible:Boolean(e.getClientRects().length),preset:document.documentElement.dataset.preset};})()`,returnByValue:true},attached.sessionId);
     assert.equal(focused.result.value.focused,true,JSON.stringify(focused.result.value));
     for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})},attached.sessionId);
    }
    const result=await browser.cdp.send('Runtime.evaluate',{expression:`({preset:document.documentElement.dataset.preset,selected:document.querySelector('[data-preset-value="${preset}"]').getAttribute('aria-checked'),header:getComputedStyle(document.querySelector('.header-row'),'::after').display,decoration:getComputedStyle(document.querySelector('.diagram-container'),'::after').display,background:getComputedStyle(document.querySelector('.diagram-container'),'::after').backgroundImage})`,returnByValue:true},attached.sessionId);
    const actual=result.result.value;
    assert.equal(actual.preset,preset);assert.equal(actual.selected,'true');assert.equal(actual.header,'none');
    if(preset==='editorial')assert.equal(actual.decoration,'none');
    if(preset==='blueprint'){assert.notEqual(actual.decoration,'none');assert.match(actual.background,/linear-gradient/);}
   }
  }finally{await browser.cdp.send('Target.detachFromTarget',{sessionId:attached.sessionId});}
 }finally{await browser.close();}
}

async function responsivePreview(artifact,dir){
 const {renderExplainer}=await import('../archify/explainer/render.mjs'),{prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs'),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
 const components=[{id:'browser',type:'external',label:'Browser',pos:[40,40],size:[120,64]},{id:'api',type:'backend',label:'API',pos:[300,40],size:[150,72]},{id:'postgres',type:'database',label:'PostgreSQL',pos:[690,40],size:[150,72]}];
 const connections=[{id:'browser-request',from:'browser',to:'api',label:'请求'},{id:'database-query',from:'api',to:'postgres',label:'查询业务数据'}];
 const makeSpec=(cache)=>({schema_version:1,diagram_type:'architecture',meta:{title:cache?'PostgreSQL + Redis':'PostgreSQL',output:'preview.html',locale:'zh-CN',quality_profile:'showcase'},components:cache?[...components,{id:'redis',type:'database',label:'Redis',sublabel:'缓存',pos:[300,240],size:[150,72]}]:components,connections:cache?[connections[0],{id:'cache-lookup',from:'api',to:'redis',label:'① 查询缓存'},{id:'database-on-miss',from:'api',to:'postgres',label:'② 缓存未命中时查询'},{id:'cache-fill',from:'api',to:'redis',label:'③ 查询后回写结果'}]:connections});
 const doc=formalDocument();doc.meta.id='responsive-native';doc.meta.quality_profile='showcase';doc.panels.push({id:'plans',title:'Two request paths',blocks:[{id:'pg-only',type:'diagram',diagramType:'architecture',spec:makeSpec(false)},{id:'with-cache',type:'diagram',diagramType:'architecture',spec:makeSpec(true)}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'responsive.json'),quality:'showcase'}),frozen=Object.fromEntries(Object.entries(preparedDiagrams.diagrams).map(([id,c])=>[id,{sha256:hash(c.html),bytes:Buffer.byteLength(c.html)}]));
 const html=renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}),file=artifact('responsive-native',html),browser=await pool.acquire();
 const assertFit=(measurements,width)=>{assert.equal(measurements.length,2);for(const entry of measurements){assert.equal(new Set(entry.nodes.map(n=>n.id)).size,entry.component==='pg-only'?3:4);assert.deepEqual(entry.outsidePreview,[],JSON.stringify(entry));assert.equal(entry.fit,'fit');assert.ok(entry.scrollWidth<=entry.clientWidth+1,JSON.stringify(entry));assert.equal(parseFloat(entry.minWidth),0);assert.ok(entry.minimum>=10,JSON.stringify(entry));if(width===1440)assert.ok(entry.ratio>=.75,JSON.stringify(entry));}};
 const resizePreview=async width=>{
  // Both widths can report "fit". The reading floor changes when relayout handles the resize.
  const previous=await pageValue(browser,"document.querySelector('.diagram-preview').dataset.diagramMinimumText");
  await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
  await waitForPageState(browser,`Array.from(document.querySelectorAll('.diagram-preview')).every(e=>e.dataset.diagramMinimumText && e.dataset.diagramMinimumText!==${JSON.stringify(previous)})`,
    `Native previews update their reading floor at ${width}px`);
 };
 try {
  for(const theme of ['light','dark']) {
   for(const width of [1280,1440]) {
    await browser.resetPage();const common=await inspectPublicHtml(browser,{artifactPath:file,width,theme,keyboard:false});assert.equal(common.scrollWidth,width);assert.deepEqual(common.overflowElements,[]);assert.deepEqual(common.consoleErrors,[]);assertFit(await inspectNativePreviewLayout(browser),width);
   }
   const wide=await inspectNativePreviewLayout(browser);assert.ok(wide.every(e=>parseFloat(e.minWidth)===0&&e.scrollWidth<=e.clientWidth+1),'Complete desktop previews must fit without local horizontal scrolling');
   await resizePreview(1280);
   const narrow=await inspectNativePreviewLayout(browser);assertFit(narrow,1280);assert.ok(narrow.every(e=>e.scrollWidth<=e.clientWidth+1&&parseFloat(e.minWidth)===0),'The prior desktop min-width must not remain after a live resize');
  }
  await browser.resetPage();const dark=await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme:'dark',themeControl:'system',javascript:false,keyboard:false});
  const colors=()=>pageValue(browser,`(function(){const background=e=>{for(let p=e;p;p=p.parentElement){const color=getComputedStyle(p).backgroundColor;if(color!=='rgba(0, 0, 0, 0)'&&color!=='transparent')return color;}return 'transparent';};return {body:getComputedStyle(document.body).backgroundColor,previews:Array.from(document.querySelectorAll('.diagram-preview')).map(e=>({background:background(e),edge:getComputedStyle(e.querySelector('text.t-edge-default')).fill}))};})()`);
  const darkColors=await colors();assert.equal(dark.fontReadiness.status,'loaded');assert.deepEqual(dark.consoleErrors,[]);
  await browser.resetPage();const printed=await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme:'dark',themeControl:'system',javascript:false,media:'print',keyboard:false});const printColors=await colors();assert.equal(printed.fontReadiness.status,'loaded');assert.deepEqual(printed.consoleErrors,[]);assert.notEqual(printColors.body,darkColors.body);assert.equal(printColors.body,'rgb(255, 255, 255)');assert.ok(printColors.previews.every(p=>p.background==='rgb(255, 255, 255)'),JSON.stringify(printColors));assert.ok(darkColors.previews.every((p,i)=>p.background!==printColors.previews[i].background&&p.edge!==printColors.previews[i].edge),JSON.stringify({darkColors,printColors}));
  const threshold=structuredClone(doc);threshold.meta.id='threshold-native';threshold.panels.at(-1).blocks=threshold.panels.at(-1).blocks.slice(0,1);
  // At 1440 the text floor rises faster than the panel widens.
  threshold.panels.at(-1).blocks[0].spec.components.at(-1).pos=[1475,40];
  const thresholdPrepared=await prepareExplainerDiagrams(threshold,{baseDir:dir,sourcePath:path.join(dir,'threshold.json'),quality:'showcase'}),thresholdFile=artifact('threshold-native',renderExplainer(threshold,{sourceText:JSON.stringify(threshold),preparedDiagrams:thresholdPrepared,preparedSources:{sources:{example:{title:'Example'}}}}));
  const measured=await inspectExplainerBrowser(browser,{artifactPath:thresholdFile,width:1440,height:900,theme:'light'});
  assert.ok(measured.interactionFailures.some(e=>e.name==='diagram-fit'&&e.measurement.requiredWidth>e.measurement.clientWidth),'An actually overwide graph must fail with measured fit evidence');
  assert.ok(measured.interactionFailures.some(e=>e.name==='diagram-text'));
  const assertThreshold=async(expected)=>{
   const [entry]=await inspectNativePreviewLayout(browser);
   assert.equal(entry.fit,expected,JSON.stringify(entry));
   assert.equal(parseFloat(entry.minWidth),0);
   assert.ok(entry.scrollWidth<=entry.clientWidth+1,JSON.stringify(entry));
   assert.deepEqual(entry.nodes.map(n=>n.id).sort(),['api','browser','postgres']);
   assert.deepEqual(entry.outsidePreview,[],JSON.stringify(entry));
   const warning=expected==='insufficient';
   assert.equal(entry.minimum<entry.minimumText,warning,JSON.stringify(entry));
   assert.equal(await pageValue(browser,"document.querySelector('.diagram-fit-status').hidden"),!warning);
   assert.deepEqual(await pageValue(browser,"Array.from(document.querySelectorAll('.panel')).filter(p=>p.scrollHeight>p.offsetHeight+1).map(p=>p.id)"),[],'a fit notice shown after planning must not clip its panel');
  };
  await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:thresholdFile,width:1280,theme:'light',keyboard:false});
  await assertThreshold('fit');
  for(const [width,expected] of [[1440,'insufficient'],[1280,'fit']]){
   await resizePreview(width);
   await assertThreshold(expected);
  }
  const corrupted=artifact('responsive-retained-floor',html.replace('</style>','\n.diagram-preview>svg{min-width:1321px!important}\n</style>'));await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:corrupted,width:1280,theme:'light',keyboard:false});assert.ok((await inspectNativePreviewLayout(browser)).some(e=>e.outsidePreview.length>0),'A retained desktop floor must be detected through actual clipped node bounds');
  const embedded=Object.fromEntries(Object.entries(unpackPageBundle(await pageValue(browser,"JSON.parse(document.querySelector('#archify-explainer-prepared').textContent)")).preparedDiagrams.diagrams).map(([id,c])=>[id,{html:c.html,sha256:c.sha256,bytes:c.bytes}]));
  for(const [id,c]of Object.entries(embedded)){assert.equal(hash(c.html),frozen[id].sha256);assert.equal(Buffer.byteLength(c.html),frozen[id].bytes);assert.equal(c.sha256,frozen[id].sha256);assert.equal(c.bytes,frozen[id].bytes);}
 }finally{await browser.close();}
}

test('Explainer follow-ups keep authored anchors through walkthrough and reference changes',{skip:!chrome},async()=>{
 const {compileExplainerDiagram}=await import('../archify/explainer/diagrams.mjs');
 const doc=formalDocument(), diagramId='follow-up-list';
 const spec=compileExplainerDiagram('workflow',['start | Start','audit | Audit','start > audit'],{title:'Audit workflow',id:diagramId});
 doc.sources.push({id:'earlier',title:'Earlier example'});
 doc.panels[0].id='ask-title';
 doc.panels[0].blocks=[
  {id:diagramId,type:'diagram',diagramType:'workflow',spec},
  {id:'audit-steps',type:'steps',items:[
   {id:'read-audit',text:'Consult [the audit log](block:follow-up-copy-title) for [5ms](typical:Illustrative timing)[](source:example) before proceeding.',target:{diagram:diagramId,node:'start'}},
   {id:'end-audit',text:'Finish the audit after confirming the signal.',target:{diagram:diagramId,node:'audit'}},
  ]},
  {id:'follow-up-copy-title',type:'prose',text:'The audit log records each request.'},
 ];
 doc.panels.push({id:'follow-up-annotation',title:'Review the evidence',blocks:[
  {id:'audit-context',type:'prose',text:'The captured evidence is independent of the walkthrough.'},
 ]});
 const name='review-anchors', file=await generateFollowUpPage(doc,name), browser=await pool.acquire();
 const read=expression=>pageValue(browser,expression), activate=selector=>keyboardActivate(browser,selector);
 const toggle='[aria-controls=explainer-follow-up-list]', composer='#explainer-follow-up-composer-title';
 const paint=()=>read('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 const saveSelection=async (body,quote)=>{
  await paint();
  await activate('.ask-floating');
  assert.equal(await read('document.querySelector(".ask-dialog[open] blockquote").textContent'),quote);
  await read(`document.querySelector('.ask-dialog[open] textarea').value=${JSON.stringify(body)}`);
  await activate('.ask-dialog[open] [type=submit]');
  await read(`new Promise(resolve=>{const dialog=document.querySelector('${composer}').closest('dialog');
   if(!dialog.open)resolve();else dialog.addEventListener('close',()=>resolve(),{once:true});})`);
 };
 try {
  const initial=await inspectPublicHtml(browser,{artifactPath:file,width:1280,keyboard:false});
  assert.deepEqual(initial.consoleErrors,[]);
  assert.deepEqual(initial.duplicateIds,[]);
  await read(`document.querySelector('#ask-title .panel-id').click()`);
  assert.equal(await read('document.querySelector(":target")?.id'),'ask-title');
  assert.deepEqual(await read(`[document.getElementById('follow-up-list').dataset.blockType, document.getElementById('follow-up-copy-title').dataset.blockType,
   document.getElementById('follow-up-annotation').classList.contains('panel')]`),['diagram','prose',true]);
  await activate('#follow-up-list [data-open-diagram]');
  assert.equal(await read('document.querySelector("#diagram-dialog-title").textContent'),'Audit workflow');
  assert.equal(await read(`new Promise(resolve=>{
   const dialog=document.querySelector('#diagram-dialog'), ready=()=>dialog.dataset.nativeReady==='true';
   if(ready()){resolve(true);return;}
   const observer=new MutationObserver(()=>{if(ready()){clearTimeout(timeout);observer.disconnect();resolve(true);}});
   observer.observe(dialog,{attributes:true,attributeFilter:['data-native-ready']});
   const timeout=setTimeout(()=>{observer.disconnect();resolve(false);},5000);
  })`),true,'the authored diagram still launches the native Viewer');
  await closeNativeDiagram(browser);

  await activate('#audit-steps .walk-start');
  assert.equal(await read('document.querySelector(".walk-count").textContent'),'1 / 2');
  await read(`(() => {
   const step=document.querySelector('#read-audit'), range=document.createRange();
   step.scrollIntoView({block:'center'});
   range.setStartBefore(step.querySelector('[data-block-ref]'));
   range.setEndAfter(step.querySelector('.cite'));
   getSelection().removeAllRanges();getSelection().addRange(range);
  })()`);
  await saveSelection('Explain the timing','the audit log for 5ms');
  await activate('.walk-bar [data-walk=next]');
  await activate(toggle);
  await activate('#read-audit .follow-up-marker');
  await keyboardPress(browser,'Escape');
  assert.deepEqual(await read(`[document.querySelector('.follow-up-annotation').hidden,
   document.activeElement.classList.contains('follow-up-marker'),document.querySelector('.walk-count')?.textContent]`),[true,true,'2 / 2']);
  await keyboardActivate(browser,'.follow-up-list li button','Escape');
  assert.deepEqual(await read(`[document.querySelector('.follow-up-list').hidden,
   document.activeElement.getAttribute('aria-controls'),document.querySelector('.walk-count')?.textContent]`),[true,'explainer-follow-up-list','2 / 2']);
  await activate('.walk-bar [data-walk=end]');
  await activate(toggle);
  assert.equal(await read('document.querySelectorAll("#read-audit .follow-up-marker").length'),1);

  doc.answer.summary += ' Earlier reading takes [1ms](typical:Earlier illustrative timing)[](source:earlier).';
  await generateFollowUpPage(doc,name);
  await followUpNavigation(browser,'Page.reload',{ignoreCache:true});
  await paint();
  await activate(toggle);
  assert.deepEqual(await read(`['.cite','.typical-ref'].map(selector=>document.querySelector('#read-audit '+selector).textContent)`),['2','[2]']);
  await activate('#read-audit .follow-up-marker');
  assert.equal(await read('document.querySelector(".follow-up-annotation blockquote").textContent'),'the audit log for 5ms');

  // Native diagram semantics are deliberately unindexed. Add an eligible disclosure to exercise placement.
  await read(`(() => {
   const details=document.createElement('details'),summary=document.createElement('summary'),range=document.createRange();
   summary.textContent='More audit context';details.open=true;details.append(summary);
   document.querySelector('#audit-context').append(details);
   details.scrollIntoView({block:'center'});range.selectNodeContents(summary);
   getSelection().removeAllRanges();getSelection().addRange(range);
  })()`);
  await saveSelection('Explain the disclosure','More audit context');
  await read("document.querySelector('#audit-context details').open=false");
  await activate('#audit-context .follow-up-marker');
  assert.deepEqual(await read(`[document.querySelector('#audit-context details').open,document.querySelector('.follow-up-annotation .follow-up-body').textContent]`),
   [false,'Explain the disclosure']);
  assert.deepEqual(await read(`[...document.querySelectorAll('.tools button[aria-controls],.follow-up-marker[aria-controls],.ask-dialog[aria-labelledby],.ask-dialog textarea[aria-labelledby],.follow-up-annotation[aria-labelledby]')].filter(element=>{
   const id=element.getAttribute('aria-controls')||element.getAttribute('aria-labelledby');
   return document.querySelectorAll('#'+CSS.escape(id)).length!==1 || !id.startsWith('explainer-');
  }).map(element=>element.outerHTML)`),[]);
 } finally { await browser.close(); }
});

test('text names light their diagram nodes and walk-throughs step through steps and messages',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('sequence',['actor api | API | backend','actor redis | Redis | database','api | redis | Read cache','redis | api | Return cache'],{title:'Cache lookup',id:'native',quality:'showcase'});
 const flow=compileExplainerDiagram('workflow',['alert | Alert','check | Check signal','fix | Fix','alert > check','check > fix'],{title:'Triage',id:'flow',quality:'showcase'});
 const doc=formalDocument();doc.meta.id='walk-browser';doc.meta.quality_profile='showcase';doc.panels.push({id:'how',title:'Where does the request go?',blocks:[{id:'native',type:'diagram',diagramType:'sequence',spec},{id:'why',type:'prose',text:'The API asks Redis first, and Redis answers from memory.'},{id:'step',type:'steps',items:[{id:'read-step',text:'After checking [Check signal](node:flow.check), read cache',target:{diagram:'native',node:'api',edges:['api-to-redis-1']}},{id:'return-step',text:'Return cache',target:{diagram:'native',node:'redis',edges:['redis-to-api-1']}}]}]});
 doc.panels.push({id:'triage',title:'How is it handled?',blocks:[{id:'flow',type:'diagram',diagramType:'workflow',spec:flow},{id:'flow-note',type:'steps',items:[{id:'flow-single',text:'Inspect triage',target:{diagram:'flow',node:'check'}}]}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'walk.json'),quality:'showcase'});
 const file=artifact('walk',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=await pool.acquire();try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  const result=await pageValue(browser,`(function(){
   const terms=[...document.querySelectorAll('#why .term')].map(t=>t.textContent);
   const redis=document.querySelector('#why .term[data-node="redis"]');redis.dispatchEvent(new MouseEvent('mouseenter'));
   const lit=[...document.querySelectorAll('#native .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);redis.dispatchEvent(new MouseEvent('mouseleave'));
   const step=document.querySelector('#return-step');step.dispatchEvent(new MouseEvent('mouseenter'));const stepHover=[...document.querySelectorAll('#native .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);step.dispatchEvent(new MouseEvent('mouseleave'));const cleared=!document.querySelector('#native .reader-highlight');
   const steps=document.querySelector('ol.steps').previousElementSibling;steps.click();
   const firstCurrent=document.querySelector('.walk-current')?.id,firstStepLit=[...document.querySelectorAll('#native .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId),firstFlowLit=[...document.querySelectorAll('#flow .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);
   document.querySelector('.walk-bar [data-walk=next]').click();
   const current=document.querySelector('.walk-current')?.id,stepLit=[...document.querySelectorAll('#native .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);
   document.querySelector('.walk-bar [data-walk=end]').click();const ended=!document.querySelector('.walk-bar')&&!document.querySelector('.walk-current');
   const messages=document.querySelector('#native figcaption .walk-start');messages.click();
   const text=document.querySelector('.walk-text').textContent;
   return {terms,lit,stepHover,cleared,firstCurrent,firstStepLit,firstFlowLit,current,stepLit,ended,text};})()`);
  assert.deepEqual(result.terms,['API','Redis'],'each name is linked once per panel');
  assert.deepEqual(result.lit,['redis']);
  const flowWalk=await pageValue(browser,`(function(){const start=document.querySelector('#flow figcaption .walk-start');start.click();const hidden=start.hidden;document.querySelector('.walk-bar [data-walk=next]').click();const lit=[...document.querySelectorAll('#flow .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);const text=document.querySelector('.walk-text').textContent;document.querySelector('.walk-bar [data-walk=end]').click();return {hidden,lit,text,restored:!start.hidden&&!document.querySelector('.walk-bar')};})()`);
  assert.equal(flowWalk.hidden,true,'the walk bar replaces the start button');
  assert.equal(flowWalk.text,'Check signal');
  assert.ok(flowWalk.lit.includes('check')&&flowWalk.lit.includes('alert')&&flowWalk.lit.length>=3,JSON.stringify(flowWalk.lit));
  assert.equal(flowWalk.restored,true);
  assert.deepEqual(result.stepHover.sort(),['redis','redis-to-api-1'],'hovering anywhere in a step lights its node and edge');
  assert.equal(result.cleared,true);
  assert.equal(result.firstCurrent,'read-step');
  assert.ok(result.firstStepLit.includes('api-to-redis-1'),'step walkthrough follows explicit target over prose link');
  assert.deepEqual(result.firstFlowLit,[],'step walkthrough does not highlight prose-linked workflow');
  assert.equal(result.current,'return-step');
  assert.ok(result.stepLit.includes('redis-to-api-1'));
  assert.equal(result.ended,true);
  assert.equal(result.text,'API → Redis: Read cache');
  const placement=`(function(){const guide=document.querySelector('#how .guided'),figure=guide.querySelector('.guide-figure').getBoundingClientRect(),text=guide.querySelector('.guide-text').getBoundingClientRect();return {beside:guide.classList.contains('beside'),right:figure.left>=text.right,above:figure.bottom<=text.top,fit:guide.querySelector('.diagram-preview').dataset.diagramFit};})()`;
  assert.deepEqual(await pageValue(browser,placement),{beside:true,right:true,above:false,fit:'fit'},'steps read beside the diagram they walk through');
  await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width:600,height:900,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
  await pageValue(browser,'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.deepEqual(await pageValue(browser,placement),{beside:false,right:false,above:true,fit:'fit'},'without room for both, the diagram wraps above its steps');
  await pageValue(browser,`document.querySelector('#native .diagram-preview [data-node-id="redis"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  let focused;for(let attempt=0;attempt<40;attempt++){focused=await inspectNativeViewer(browser);if(focused.available&&focused.nodes.includes('redis'))break;await new Promise(resolve=>setTimeout(resolve,50));}
  assert.deepEqual(focused.nodes,['redis'],'a node clicked in the preview opens the interactive view focused on it');
  await keyboardActivate(browser,'[data-close-diagram]');
  const style=await pageValue(browser,`(function(){const toggle=document.querySelector('[data-style-toggle]');toggle.click();const open=!document.querySelector('.style-options').hidden&&toggle.getAttribute('aria-expanded')==='true';document.querySelector('[data-style-choice=swiss]').click();return {open,closed:document.querySelector('.style-options').hidden,style:document.documentElement.dataset.style,label:document.querySelector('[data-style-label]').textContent,checked:document.querySelector('[data-style-choice=swiss]').getAttribute('aria-checked'),saved:localStorage.getItem('archify-explainer-style')};})()`);
  assert.deepEqual(style,{open:true,closed:true,style:'swiss',label:'Swiss',checked:'true',saved:'swiss'});
  const image=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(blob=>({type:blob.type,size:blob.size}))`);
  assert.equal(image.type,'image/png');assert.ok(image.size>20000,'the long image carries the rendered page');
 }finally{await browser.close();}
});

test('embedded lifecycle outcomes keep their semantic colours on screen and in print',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const doc=formalDocument();doc.meta.style='editorial';
 const lifecycles=['classic','editorial'].map(preset=>({id:`lifecycle-${preset}`,type:'diagram',diagramType:'lifecycle',spec:{
  schema_version:3,diagram_type:'lifecycle',meta:{title:'Order lifecycle',output:'order.html',visual_preset:preset},
  mainPath:['order','pack','delivered'],
  states:[{id:'order',type:'start',label:'Order placed'},{id:'pack',type:'active',label:'Pack order'},
   {id:'delivered',type:'success',label:'Delivered'},{id:'cancelled',type:'failure',label:'Cancelled'}],
  transitions:[{from:'order',to:'pack',label:'Confirm'},{from:'pack',to:'delivered',label:'Ship'},
   {from:'pack',to:'cancelled',label:'Cancel',variant:'security'}],
 }}));
 const architecture=compileExplainerDiagram('architecture',['web | Web app | frontend','api | Order API | backend','web > api | Places order']);
 doc.panels.push({id:'orders',title:'How do orders complete?',blocks:[...lifecycles,{id:'services',type:'diagram',diagramType:'architecture',spec:architecture}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir});
 const file=artifact('lifecycle-outcomes',renderExplainer(doc,{preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=await pool.acquire();try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  async function checkColours(style,theme,media='screen') {
   const {previews,colours,backend}=await pageValue(browser,`(()=>{
    Object.assign(document.documentElement.dataset,{style:${JSON.stringify(style)},theme:${JSON.stringify(theme)}});
    document.querySelectorAll('.diagram-preview').forEach(preview=>preview.dataset.theme=${JSON.stringify(theme)});
    const probe=document.createElement('span');document.body.append(probe);
    const colour=name=>{probe.style.color='var(--'+name+')';return getComputedStyle(probe).color;};
    const colours={good:colour('good'),goodSoft:colour('good-soft'),bad:colour('bad'),badSoft:colour('bad-soft'),accentSoft:colour('accent-soft')};
    document.querySelector('#services .diagram-preview').append(probe);
    colours.card=colour('backend-card-fill');
    probe.remove();
    const previews=[...document.querySelectorAll('.diagram-preview svg[data-lifecycle-layout]')].map(svg=>{
     const state=id=>getComputedStyle(svg.querySelector('[data-node-id="'+id+'"] > rect:not(.c-mask)'));
     const edge=to=>getComputedStyle(svg.querySelector('path[data-edge-from="pack"][data-edge-to="'+to+'"]')).stroke;
     return {success:[state('delivered').fill,state('delivered').stroke,edge('delivered')],
      failure:[state('cancelled').fill,state('cancelled').stroke,edge('cancelled')]};
    });
    const backend=getComputedStyle(document.querySelector('#services .diagram-preview [data-node-id="api"] > rect:not(.c-mask)')).fill;
    return {previews,colours,backend};
   })()`);
   const context=`${style} ${theme} ${media}`;
   assert.equal(previews.length,lifecycles.length);
   for(const [index,preview] of previews.entries()) {
    const label=`${context} ${lifecycles[index].id}`;
    assert.deepEqual(preview.success,[colours.goodSoft,colours.good,colours.good],`${label}: success state and transition`);
    assert.deepEqual(preview.failure,[colours.badSoft,colours.bad,colours.bad],`${label}: failure state and transition`);
   }
   // Architecture keeps its own card wash, separate from lifecycle outcomes.
   assert.ok(![colours.goodSoft,colours.badSoft].includes(backend),`${context}: architecture does not take lifecycle outcome fills`);
   if(theme==='light'||media==='print')assert.equal(backend,colours.card,`${context}: architecture uses the page's light card wash`);
   return [colours.goodSoft,colours.badSoft];
  }
  for(const style of ['editorial','clean','product','swiss']) {
   const lightFills=await checkColours(style,'light');
   const darkFills=await checkColours(style,'dark');
   if(style==='swiss') {
    await browser.cdp.send('Emulation.setEmulatedMedia',{media:'print',features:[{name:'prefers-color-scheme',value:'dark'}]},await browser.sessionPromise);
    const printFills=await checkColours(style,'dark','print');
    assert.notDeepEqual(darkFills,lightFills);
    assert.deepEqual(printFills,lightFills,'printing from dark mode restores light outcome fills');
   }
  }
 }finally{await browser.close();}
});

test('structural change marks outline their nodes and edges in the change colour, and dash and fade removed ones',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('architecture',['web | Web app | frontend','checkout | Checkout | backend','cache | Order cache | database','queue | Legacy queue | messagebus','web > checkout | Places order','checkout > cache | Reads first','checkout > queue | Old hand-off'],{title:'Checkout path',id:'release'});
 const doc=formalDocument();doc.meta.id='change-marks-browser';doc.panels.push({id:'changed',title:'What changed?',blocks:[{id:'release',type:'diagram',diagramType:'architecture',spec,changes:[{target:'checkout',change:'modified'},{target:'cache',change:'added'},{target:'queue',change:'removed'},{target:'checkout-to-cache-1',change:'added'},{target:'checkout-to-queue-1',change:'removed'}]}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'change-marks.json')});
 const file=artifact('change-marks',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=await pool.acquire();const seen={};try {
  for(const theme of ['light','dark']) {
   if(browser.resetPage)await browser.resetPage();
   await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme,keyboard:false});
   const marks=await pageValue(browser,`(function(){
    const preview=document.querySelector('#release .diagram-preview'),probe=document.createElement('span');preview.append(probe);
    const colour=name=>{probe.style.color='var(--'+name+')';return getComputedStyle(probe).color;},colours={added:colour('good'),modified:colour('caution'),removed:colour('bad')};probe.remove();
    const shapes='rect,path,circle,ellipse,polygon,polyline,line';
    const look=selector=>{const target=preview.querySelector(selector),shape=target.matches(shapes)?target:target.querySelector(':scope>:is('+shapes+'):not(.c-mask)'),mask=target.querySelector(':scope>.c-mask'),style=getComputedStyle(shape);
     return {stroke:style.stroke,width:style.strokeWidth,dash:style.strokeDasharray,opacity:getComputedStyle(target).opacity,mask:mask?getComputedStyle(mask).strokeWidth:null};};
    return {colours,checkout:look('g[data-node-id="checkout"]'),cache:look('g[data-node-id="cache"]'),queue:look('g[data-node-id="queue"]'),web:look('g[data-node-id="web"]'),
     read:look('path[data-edge-id="checkout-to-cache-1"]'),handoff:look('path[data-edge-id="checkout-to-queue-1"]'),order:look('path[data-edge-id="web-to-checkout-1"]')};
   })()`);
   const {colours}=marks;seen[theme]=colours;
   for(const [target,change,native] of [['checkout','modified','web'],['cache','added','web'],['queue','removed','web'],['read','added','order'],['handoff','removed','order']]) {
    assert.equal(marks[target].stroke,colours[change],`${theme}: ${target} is outlined in the ${change} colour`);
    assert.ok(parseFloat(marks[target].width)>parseFloat(marks[native].width),`${theme}: ${target} is outlined more heavily than unmarked ${native}`);
    assert.equal(marks[target].dash!=='none',change==='removed',`${theme}: only a removed ${target} is dashed`);
    assert.equal(Number(marks[target].opacity)<1,change==='removed',`${theme}: only a removed ${target} fades`);
   }
   for(const target of ['checkout','cache','queue'])assert.equal(marks[target].mask,marks.web.mask,`${theme}: the ${target} mask keeps its native stroke`);
   for(const target of ['web','order']) {
    assert.equal(marks[target].opacity,'1',`${theme}: unmarked ${target} stays opaque`);
    assert.ok(!Object.values(colours).includes(marks[target].stroke),`${theme}: unmarked ${target} keeps its native colour`);
   }
  }
  assert.notDeepEqual(seen.light,seen.dark,'each theme supplies its own change colours');
 }finally{await browser.close();}
});

test('phone native previews keep readable text with local keyboard scrolling and reset for desktop and print',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const doc=formalDocument();
 const rows=['actor a | Caller A','actor b | Caller B','actor group | Group','actor work | Function','a | group | Start request','group | work | Run function','b | group | Join request','work | group | Result | return','group | a | Result | return','group | b | Same result | return'];
 doc.panels.push({id:'calls',title:'How do calls share work?',blocks:[{id:'calls-flow',type:'diagram',diagramType:'sequence',spec:compileExplainerDiagram('sequence',rows,{id:'calls-flow',title:'Shared work'})}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,quality:'showcase'});
 const file=artifact('phone-scroll',renderExplainer(doc,{preparedDiagrams,sourceText:JSON.stringify(doc)}));
 const browser=await pool.acquire();
 try{
  await inspectPublicHtml(browser,{artifactPath:file,width:390,theme:'light',keyboard:false});
  let [preview]=await inspectNativePreviewLayout(browser);
  assert.ok(preview.minimum>=9.95,JSON.stringify(preview));
  assert.ok(preview.scrollWidth>preview.clientWidth,'Overwide diagrams scroll locally instead of shrinking labels');
  assert.equal(await pageValue(browser,'document.querySelector(".diagram-preview").tabIndex'),0);
  // ArrowRight scrolls over several frames. Wait for the keyboard animation
  // to finish before setting the position that PNG export must preserve.
  const before=await pageValue(browser,`(()=>{
    const preview=document.querySelector('.diagram-preview');
    preview.focus();
    window.keyboardScroll=new Promise(resolve=>{
      const timeout=setTimeout(()=>resolve(null),2000);
      preview.addEventListener('scrollend',()=>{
        clearTimeout(timeout);
        resolve(preview.scrollLeft);
      },{once:true});
    });
    return preview.scrollLeft;
  })()`);
  for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39},await browser.sessionPromise);
  const moved=await pageValue(browser,'window.keyboardScroll');
  assert.notEqual(moved,null,'Keyboard scrolling finishes before export');
  assert.ok(moved>before,'ArrowRight moves the focused preview');
  const exported=await pageValue(browser,`(async()=>{
    const preview=document.querySelector('.diagram-preview');
    preview.scrollLeft=preview.scrollWidth;const left=preview.scrollLeft;
    const originalHeight=Math.ceil(document.querySelector('.shell').getBoundingClientRect().height+48)*2;
    const create=URL.createObjectURL,click=HTMLAnchorElement.prototype.click;
    let finish;const blobReady=new Promise(resolve=>{finish=resolve;});
    URL.createObjectURL=function(blob){finish(blob);return create.call(this,blob);};
    HTMLAnchorElement.prototype.click=function(){if(!this.download)return click.call(this);};
    let timeout;
    try{
      document.querySelector('[data-export-image="png"]').click();
      const blob=await Promise.race([blobReady,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Export did not produce an image')),5000);})]);
      const data=new DataView(await blob.arrayBuffer());
      return {type:blob.type,width:data.getUint32(16),height:data.getUint32(20),originalHeight,left,afterLeft:preview.scrollLeft,roots:document.querySelectorAll('html').length};
    }finally{clearTimeout(timeout);URL.createObjectURL=create;HTMLAnchorElement.prototype.click=click;}
  })()`);
  assert.equal(exported.type,'image/png');assert.equal(exported.width,780);
  assert.ok(exported.height<exported.originalHeight,'Export measures the shorter complete overview instead of retaining the enlarged scroll height');
  assert.equal(exported.left,preview.scrollWidth-preview.clientWidth);
  assert.equal(exported.afterLeft,exported.left,'PNG export preserves the preview scroll position');
  assert.equal(exported.roots,1);

  assert.equal(await pageValue(browser,'document.querySelector(".panel.diagram-panel").getBoundingClientRect().right<=innerWidth'),true);
  await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
  await pageValue(browser,'new Promise(resolve=>{const start=performance.now();function check(){const e=document.querySelector(".diagram-preview");if((e.dataset.diagramFit==="fit"&&e.scrollWidth<=e.clientWidth+1)||performance.now()-start>2000)resolve();else requestAnimationFrame(check);}check();})');
  [preview]=await inspectNativePreviewLayout(browser);assert.equal(preview.fit,'fit');assert.ok(preview.scrollWidth<=preview.clientWidth+1);assert.equal(parseFloat(preview.minWidth),0);
  assert.equal(await pageValue(browser,'document.querySelector(".diagram-preview").hasAttribute("tabindex")'),false);
  await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
  await pageValue(browser,'new Promise(resolve=>{const start=performance.now();function check(){const e=document.querySelector(".diagram-preview");if(e.scrollWidth>e.clientWidth||performance.now()-start>2000)resolve();else requestAnimationFrame(check);}check();})');
  [preview]=await inspectNativePreviewLayout(browser);assert.ok(preview.minimum>=9.95);assert.ok(preview.scrollWidth>preview.clientWidth);
  await browser.cdp.send('Emulation.setEmulatedMedia',{media:'print'},await browser.sessionPromise);
  const printed=await pageValue(browser,'(()=>{const p=document.querySelector(".diagram-preview"),s=p.querySelector("svg");return {svg:s.getBoundingClientRect().width,box:p.clientWidth};})()');
  assert.ok(printed.svg<=printed.box+1,'Print contains the complete diagram instead of clipping the mobile scroll surface');
 }finally{await browser.close();}
});
