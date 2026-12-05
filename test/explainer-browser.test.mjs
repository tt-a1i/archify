import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ChromeVisualBrowser,findChrome,runBrowserCheck} from '../archify/bin/visual-check.mjs';
import {checkExplainerHtml} from '../archify/explainer/check.mjs';
import {EXPLAINER_PACKAGED_READER_JS,unpackPageBundle} from '../archify/explainer/page-bundle.mjs';
import {inspectPublicHtml,inspectExplainerBrowser,inspectNativePreviewLayout,inspectNativeViewer,explainerObservation,explainerObservationDiagnostics} from '../archify/explainer/browser-check.mjs';
// The maintained browser runner supplies ARCHIFY_CHROME; ordinary Node runs stay headless.
const chrome=process.env.ARCHIFY_CHROME || process.env.ARCHIFY_EXPLAINER_BROWSER_TESTS==='1' ? findChrome() : null;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-explainer-browser-tests-'));
function artifact(name,html){const file=path.join(dir,name+'.html');fs.writeFileSync(file,html);return file;}
const style='<style>body{font:16px/1.5 sans-serif;margin:20px;color:#171717;background:white}button{font:inherit}:focus-visible{outline:2px solid blue}@media(prefers-color-scheme:dark){body{background:#171717;color:white}}</style>';
test('common public HTML QA measures real keyboard, references, themes and horizontal layout without Archify markers',{skip:!chrome},async()=>{
 const browser=new ChromeVisualBrowser(chrome);try {
  const file=artifact('public',`<!doctype html><html><head>${style}</head><body><h1 id="answer">A public answer</h1><p>Readable content</p><a href="#answer">Answer</a><button>Choose</button></body></html>`);
  for(const width of [1280,1440])for(const theme of ['light','dark']){
   const measured=await inspectPublicHtml(browser,{artifactPath:file,width,theme});assert.equal(measured.keyboardTraversal.ok,true,JSON.stringify(measured));assert.deepEqual(measured.consoleErrors,[]);assert.deepEqual(measured.references,[]);assert.equal(measured.resolvedTheme,theme);assert.equal(measured.scrollWidth,width);assert.deepEqual(measured.overflowElements,[]);
  }
  const invalid=artifact('invalid',`<!doctype html><html><head>${style}</head><body><div style="width:2000px">Overflow</div><a href="#absent">Missing</a><div role="button" tabindex="-1" onclick="void 0">Unreachable</div><script>console.error('deliberate regression')</script></body></html>`);
  const measured=await inspectPublicHtml(browser,{artifactPath:invalid,width:1280});assert.ok(measured.scrollWidth>1280);assert.ok(measured.overflowElements.length);assert.ok(measured.keyboardIssues.length);assert.ok(measured.references.length);assert.ok(measured.references[0].stableComponent);assert.equal(measured.references[0].text,'Missing');assert.ok(measured.consoleErrors.some(e=>e.includes('deliberate regression')));
 }finally{await browser.close();}
});
function formalDocument(){return {schema_version:1,diagram_type:'explainer',meta:{id:'browser-case',title:'A test explanation',locale:'en'},answer:{summary:'Read the cache first.',reasons:['Fewer database queries'],scope:'Illustrative request path'},panels:[{id:'why',title:'Why does it work?',blocks:[{id:'claim',type:'prose',text:'A cached read takes [5ms](typical:Illustrative timing only, not measured).'}]}],sources:[{id:'example',title:'Example'}]};}
test('packaged image export traverses the root and preserves retained SVG geometry',()=>{
 assert.match(EXPLAINER_PACKAGED_READER_JS,/new Set\(all\(ARCHIFY_EXPORT_CONTRACT\.omitSelector,\s*root\)\)/);
 const retainedGeometry=EXPLAINER_PACKAGED_READER_JS.slice(
  EXPLAINER_PACKAGED_READER_JS.indexOf('const snapshotRetainedSvgStyles'),
  EXPLAINER_PACKAGED_READER_JS.indexOf('const scanRefIdsInCss'),
 );
 assert.match(retainedGeometry,/for \(const \[prop,initial\] of svgPerShapeGeom\)/);
 assert.match(retainedGeometry,/value !== initial \|\| lEl\.hasAttribute\(prop\)/);
 assert.match(retainedGeometry,/for \(const prop of \['width','height'\]\)/);
 assert.match(retainedGeometry,/computed\?\.get\(prop\)\?\.toString\(\) \|\| cs\.getPropertyValue\(prop\)/);
});
test('formal renderer retains keyboard navigation, static reading and print modes',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const document=formalDocument();
 const file=artifact('formal',renderExplainer(document,{preparedSources:{sources:{example:{id:'example',title:'Example'}}},sourceText:JSON.stringify(document)}));
 const browser=new ChromeVisualBrowser(chrome);try {const metrics=await inspectExplainerBrowser(browser,{artifactPath:file,width:1440,height:900,theme:'light'});const entry=explainerObservation({width:1440,height:900,theme:'light',metrics});assert.deepEqual(explainerObservationDiagnostics({artifact:file,allObservations:[entry]}),[]);}finally{await browser.close();}
 const gate=await runBrowserCheck({artifactPath:file,chromePath:chrome});assert.equal(gate.exitCode,0,JSON.stringify(gate.receipt.diagnostics));assert.equal(gate.receipt.family,'explainer');assert.equal(gate.receipt.containment.viewports.length,4);assert.equal(gate.receipt.noJavaScript.status,'pass');
});
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));

test('source cards keep their evidence and return link reachable in short viewports',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.answer.summary='Read the [source](source:example).';
 const excerpt=Array.from({length:14},(_,i)=>`Evidence line ${i+1}: ${'complete text '.repeat(12)}`).join('\n');
 const source={id:'example',title:'Pinned source excerpt',path:'src/example.js',lines:[10,23],revision:'abc1234',url:'https://example.com/source',text:excerpt};
 const file=artifact('source-card-viewport',renderExplainer(doc,{preparedSources:{sources:{example:source}},sourceText:JSON.stringify(doc)}));
 const browser=new ChromeVisualBrowser(chrome);
 const visible=()=>pageValue(browser,`(()=>{const card=document.querySelector('.source-card'),box=card.getBoundingClientRect();return !card.hidden&&box.top>=0&&box.bottom<=innerHeight+1&&box.left>=0&&box.right<=innerWidth+1;})()`);
 try {
  await inspectPublicHtml(browser,{artifactPath:file,width:390,keyboard:false});
  for(const [width,height] of [[390,480],[1440,480],[390,240],[390,900]]) {
   await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
   await pageValue(browser,'document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
   await pageValue(browser,`(()=>{const a=document.querySelector('.cite a');a.scrollIntoView({block:'center'});a.focus();})()`);
   assert.equal(await visible(),true,`source card remains inside ${width} x ${height}`);
   assert.equal(await pageValue(browser,'document.querySelector(".source-card pre code").textContent.includes("Evidence line 14:")'),true,'the last excerpt line is retained');
   await keyboardActivate(browser,'.cite a','Tab');
   assert.equal(await pageValue(browser,'document.activeElement===document.querySelector(".source-card a")'),true,'the source link remains keyboard reachable');
   assert.equal(await visible(),true,'focusing a card link does not push the card out of view');
   if(height===240) {
    assert.ok(await pageValue(browser,'document.querySelector(".source-card").scrollTop')>0,'the short card scrolls to reveal its source link');
    for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{type,key:'Home',code:'Home',windowsVirtualKeyCode:36},await browser.sessionPromise);
    assert.equal(await pageValue(browser,'new Promise(resolve=>{const card=document.querySelector(".source-card"),end=performance.now()+2000;function check(){if(card.scrollTop===0)return resolve(true);if(performance.now()>end)return resolve(false);requestAnimationFrame(check);}check();})'),true,'Home returns to the first evidence lines inside the short card');
   }
   await keyboardActivate(browser,'.source-card a','Escape');
   assert.equal(await pageValue(browser,'document.querySelector(".source-card").hidden&&document.activeElement===document.querySelector(".cite a")'),true,'Escape returns to the citation');
   await pageValue(browser,'document.activeElement.blur()');
   if(height===240) {
    await pageValue(browser,'document.querySelector(".cite a").focus()');
    assert.equal(await pageValue(browser,'document.querySelector(".source-card").scrollTop'),0,'reopening starts with the source heading and first lines');
    await keyboardActivate(browser,'.cite a','Escape');
    await pageValue(browser,'document.activeElement.blur()');
   }
  }
 }finally{await browser.close();}
});

test('authored answer and panel spans remain exact through measured layout and reader relayout',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.meta.locale='zh-CN';doc.answer.span=12;
 const literal='Keep this complete command: '+ 'x'.repeat(100);
 doc.panels=Array.from({length:12},(_,index)=>({id:`fixed-${index+1}`,title:'Width',span:index+1,blocks:[index===5?{id:'fixed-code',type:'snippet',text:literal}:{id:`text-${index+1}`,type:'prose',text:'X'}]}));
 doc.panels.push({id:'after-full',title:'Last',span:6,blocks:[{id:'last-text',type:'prose',text:'X'}]});
 const file=artifact('fixed-spans',renderExplainer(doc,{sourceText:JSON.stringify(doc)})),browser=new ChromeVisualBrowser(chrome);
 const measure=()=>pageValue(browser,`(()=>{const board=document.querySelector('.board'),gap=parseFloat(getComputedStyle(board).columnGap),column=(board.clientWidth-gap*11)/12;return [...board.querySelectorAll('[data-span-fixed]')].map(panel=>({id:panel.id,span:Number(panel.dataset.spanFixed),width:panel.getBoundingClientRect().width,expected:column*Number(panel.dataset.spanFixed)+gap*(Number(panel.dataset.spanFixed)-1),text:panel.querySelector('.panel-body').textContent}));})()`);
 const exact=async()=>{const rows=await measure();assert.deepEqual(rows.map(row=>row.id),['answer',...doc.panels.map(panel=>panel.id)],'authored panels retain source order');assert.deepEqual(rows.filter(row=>Math.abs(row.width-row.expected)>1),[],'a fixed width is not a minimum or a full-row fallback');assert.ok(rows[6].text.includes(literal),'a narrow authored code panel retains its complete text');};
 const settled=()=>pageValue(browser,'document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
 try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme:'light',keyboard:false});await exact();
  await keyboardActivate(browser,'[data-style-toggle]');await keyboardActivate(browser,'[data-style-choice="editorial"]');await settled();await exact();
  await keyboardActivate(browser,'[data-theme-choice="dark"]');await settled();await exact();
  for(const width of [900,390,1440]){
   await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);await settled();
   if(width===390){const rows=await measure();assert.ok(rows.every(row=>Math.abs(row.width-rows[0].width)<1),'phone panels still stack at the full available width');}
   else await exact();
  }
  assert.equal(await pageValue(browser,"document.querySelector('#fixed-6 pre code').textContent"),literal);
 }finally{await browser.close();}
});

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
 const browser=new ChromeVisualBrowser(chrome);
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
  await pageValue(browser,'document.querySelector(\'#retry [data-node-id="check"]\').focus();document.querySelector(".source-card").hidden=true');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  const nextFocus = await pageValue(browser,'document.activeElement.dataset.qaKey');
  assert.ok(nextFocus, 'the invoking node has a normal next keyboard destination');
  await keyboardActivate(browser,'#retry [data-node-id="check"]','Tab');
  assert.equal(await pageValue(browser,'new Promise(resolve=>setTimeout(()=>{const card=document.querySelector(".source-card");resolve(!card.hidden&&document.activeElement===card.querySelector("a"));},220))'),true,'Tab reaches a paragraph link that remains visible after the hide delay');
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

test('Explainer toolbar and menus remain inside narrow viewports',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const browser=new ChromeVisualBrowser(chrome);
 try {
  for(const locale of ['en','zh-CN']) {
   const document=formalDocument();document.meta.locale=locale;
   const file=artifact('toolbar-'+locale,renderExplainer(document));
   for(const width of [320,390,1440])for(const style of ['clean','editorial','product','swiss']) {
    await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width,height:900,keyboard:false});
    await keyboardActivate(browser,'.style-menu [aria-haspopup]');
    await keyboardActivate(browser,`[data-style-choice="${style}"]`);
    const selected=await pageValue(browser,`({style:document.documentElement.dataset.style,label:document.querySelector('[data-style-label]').textContent,choice:document.querySelector('[data-style-choice="${style}"]').textContent})`);
    assert.equal(selected.style,style);assert.equal(selected.label,selected.choice);
    assert.equal(await pageValue(browser,"document.activeElement===document.querySelector('.style-menu [aria-haspopup]')"),true);
    const containment=await pageValue(browser,`({width:innerWidth,scroll:document.documentElement.scrollWidth,controls:[...document.querySelectorAll('.tools button')].filter(e=>e.getBoundingClientRect().width).map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right}})})`);
    assert.equal(containment.scroll,width,JSON.stringify({locale,width,style,containment}));
    assert.ok(containment.controls.every(r=>r.left>=0&&r.right<=width),JSON.stringify(containment));
    for(const menu of ['.style-menu','.export-menu']) {
     await keyboardActivate(browser,menu+' [aria-haspopup]');
     const popup=await pageValue(browser,`(()=>{const e=document.querySelector(${JSON.stringify(menu+' .menu-options')});const r=e.getBoundingClientRect();return {left:r.left,right:r.right,visible:getComputedStyle(e).display!=='none',scroll:document.documentElement.scrollWidth}})()`);
     assert.equal(popup.visible,true);assert.ok(popup.left>=0&&popup.right<=width,JSON.stringify({locale,width,style,menu,popup}));assert.equal(popup.scroll,width);
     assert.equal(await pageValue(browser,`document.querySelector(${JSON.stringify(menu+' .menu-options')}).contains(document.activeElement)`),true,'Keyboard opening must focus a menu item');
     await keyboardPress(browser,'Escape');
     const closed=await pageValue(browser,`(()=>{const toggle=document.querySelector(${JSON.stringify(menu+' [aria-haspopup]')});return {hidden:document.querySelector(${JSON.stringify(menu+' .menu-options')}).hidden,expanded:toggle.getAttribute('aria-expanded'),focused:document.activeElement===toggle}})()`);
     assert.deepEqual(closed,{hidden:true,expanded:'false',focused:true},JSON.stringify({locale,width,style,menu,closed}));
    }
    await browser.cdp.send('Emulation.setEmulatedMedia',{media:'print'},await browser.sessionPromise);
    assert.equal(await pageValue(browser,"getComputedStyle(document.querySelector('.tools')).display"),'none');
   }
  }
 } finally { await browser.close(); }
});

async function pageValue(browser,expression){const result=await browser.cdp.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},await browser.sessionPromise);if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;}
async function keyboardActivate(browser,selector,key='Enter',shift=false) {assert.equal(await pageValue(browser,`(function(){const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.scrollIntoView({block:'center'});e.focus();return document.activeElement===e;})()`),true,selector);await keyboardPress(browser,key,shift);}
async function keyboardPress(browser,key,shift=false) {for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{type,key,code:key===' '?'Space':key,windowsVirtualKeyCode:key==='Escape'?27:key===' '?32:key==='Tab'?9:13,modifiers:shift?8:0,...(key==='Enter'&&type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})},await browser.sessionPromise);await pageValue(browser,'new Promise(resolve=>setTimeout(resolve,0))');}
test('native step opens the complete Viewer and focuses exact nodes and edges with readable graph text',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('sequence',['actor api | API | backend','actor redis | Redis | database','api | redis | Read cache','redis | api | Return cache'],{title:'Cache lookup',id:'native',quality:'showcase'});
 const doc=formalDocument();doc.meta.id='native-browser';doc.meta.quality_profile='showcase';doc.panels.push({id:'how',title:'Where does the request go?',blocks:[{id:'native',type:'diagram',diagramType:'sequence',spec},{id:'step',type:'steps',items:[{id:'read-step',text:'Read cache',target:{diagram:'native',node:'api',edges:['api-to-redis-1']}},{id:'return-step',text:'Return cache',target:{diagram:'native',node:'redis',edges:['redis-to-api-1']}}]}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'source.json'),quality:'showcase'});
 const file=artifact('native',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=new ChromeVisualBrowser(chrome);try {const metrics=await inspectExplainerBrowser(browser,{artifactPath:file,width:1440,height:900,theme:'light'});assert.deepEqual(metrics.interactionFailures,[]);assert.equal(metrics.nativeText.length,1);assert.ok(metrics.nativeText[0].ratio>=.75,JSON.stringify(metrics.nativeText));assert.equal(metrics.print.ok,true);assert.ok(metrics.noJavaScript.every(e=>e.ok));
  await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  const focusStep=async(index,nodes,edges)=>{await keyboardActivate(browser,`[data-block-type=steps] [data-diagram-hash="focus=${nodes[0]}"]`);let actual;for(let attempt=0;attempt<40;attempt++){actual=await inspectNativeViewer(browser);if(actual.available&&JSON.stringify(actual.nodes)===JSON.stringify(nodes)&&actual.edges.length===edges.length&&edges.every(id=>actual.edges.includes(id)))break;await new Promise(resolve=>setTimeout(resolve,50));}assert.deepEqual(actual.nodes,nodes,JSON.stringify(actual));assert.deepEqual(actual.edges,edges,JSON.stringify(actual));return actual;};
  const closeStep=async()=>{
   // dialog.close() queues close; the reader restores opener focus in that
   // event. Finish it before the next helper focuses its requested step.
   await pageValue(browser,`(()=>{const dialog=document.querySelector('#diagram-dialog');window.__nativeCloseResult=new Promise(resolve=>{const state=closed=>({closed,open:dialog.open,activeElement:document.activeElement?.outerHTML?.slice(0,400)});const finish=()=>{clearTimeout(timeout);resolve(state(true));};const timeout=setTimeout(()=>{dialog.removeEventListener('close',finish);resolve(state(false));},5000);dialog.addEventListener('close',finish,{once:true});});})()`);
   await keyboardActivate(browser,'[data-close-diagram]');
   const closed=await pageValue(browser,'(async()=>{const result=await window.__nativeCloseResult;delete window.__nativeCloseResult;return result;})()');
   assert.equal(closed.closed,true,JSON.stringify(closed));assert.equal(closed.open,false,JSON.stringify(closed));
  };
  // Closing the modal makes the next step reachable. Reopening uses the same
  // iframe with a different target, and the third opening changes it back. Actual child DOM selection is the proof, not the host's last ack.
  const first=await focusStep(1,['api'],['api-to-redis-1']);await closeStep();const second=await focusStep(2,['redis'],['redis-to-api-1']);assert.equal(second.targetId,first.targetId,'The second step must update the existing native iframe');await closeStep();const reopened=await focusStep(1,['api'],['api-to-redis-1']);assert.equal(reopened.targetId,first.targetId);await closeStep();
  const corrupted=artifact('native-small-text',fs.readFileSync(file,'utf8').replace('</style>','\n.diagram-preview svg{width:100%!important;min-width:0!important}.diagram-preview{width:200px!important}\n</style>'));
  const broken=await inspectExplainerBrowser(browser,{artifactPath:corrupted,width:1440,height:900,theme:'light'});assert.ok(broken.interactionFailures.some(e=>e.name==='diagram-text'),'Actual reduced graph text must fail the 75% gate');
 }finally{await browser.close();}
});

test('a hosted Viewer keeps preset controls and blueprint decoration without standalone badges',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('sequence',['role backend | Cache engine','actor api | API | backend','actor redis | Redis | database','api | redis | Read cache'],{title:'Cache lookup',id:'native',quality:'showcase'});
 const doc=formalDocument();delete doc.meta.locale;doc.meta.id='hosted-browser';doc.meta.style='editorial';doc.meta.quality_profile='showcase';doc.panels.push({id:'how',title:'Where does the request go?',blocks:[{id:'native',type:'diagram',diagramType:'sequence',spec},{id:'step',type:'steps',items:[{id:'read-step',text:'Read cache',target:{diagram:'native',node:'api',edges:['api-to-redis-1']}}]}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'source.json'),quality:'showcase'});
 const file=artifact('hosted',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=new ChromeVisualBrowser(chrome);try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  await keyboardActivate(browser,'[data-block-type=steps] [data-diagram-hash="focus=api"]');
  // The host applies the page's preset once the Viewer reports ready.
  let viewer;for(let attempt=0;attempt<40;attempt++){viewer=await inspectNativeViewer(browser);if(viewer.available&&viewer.preset==='editorial')break;await new Promise(resolve=>setTimeout(resolve,50));}
  assert.equal(viewer.preset,'editorial',JSON.stringify(viewer));
  assert.deepEqual(viewer.badges,['none','none'],'The header badge and the plate stay off in a hosted Viewer');
  // Enter the hosted frame as a reader would. Chrome 158 keeps child focus
  // on body when DevTools calls .focus() before the host enters that frame.
  await keyboardActivate(browser,'[data-close-diagram]','Tab');
  assert.equal(await pageValue(browser,`document.activeElement.matches('#diagram-dialog iframe')`),true,'Tab enters the native Viewer from the dialog close button');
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
});

test('wide frozen native previews keep every node visible at 1280 and reclaim the 1440 text floor on live resize',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs'),{prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs'),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
 const components=[{id:'browser',type:'external',label:'Browser',pos:[40,40],size:[120,64]},{id:'api',type:'backend',label:'API',pos:[300,40],size:[150,72]},{id:'postgres',type:'database',label:'PostgreSQL',pos:[690,40],size:[150,72]}];
 const connections=[{id:'browser-request',from:'browser',to:'api',label:'请求'},{id:'database-query',from:'api',to:'postgres',label:'查询业务数据'}];
 const makeSpec=(cache)=>({schema_version:1,diagram_type:'architecture',meta:{title:cache?'PostgreSQL + Redis':'PostgreSQL',output:'preview.html',locale:'zh-CN',quality_profile:'showcase'},components:cache?[...components,{id:'redis',type:'database',label:'Redis',sublabel:'缓存',pos:[300,240],size:[150,72]}]:components,connections:cache?[connections[0],{id:'cache-lookup',from:'api',to:'redis',label:'① 查询缓存'},{id:'database-on-miss',from:'api',to:'postgres',label:'② 缓存未命中时查询'},{id:'cache-fill',from:'api',to:'redis',label:'③ 查询后回写结果'}]:connections});
 const doc=formalDocument();doc.meta.id='responsive-native';doc.meta.quality_profile='showcase';doc.panels.push({id:'plans',title:'Two request paths',blocks:[{id:'pg-only',type:'diagram',diagramType:'architecture',spec:makeSpec(false)},{id:'with-cache',type:'diagram',diagramType:'architecture',spec:makeSpec(true)}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'responsive.json'),quality:'showcase'}),frozen=Object.fromEntries(Object.entries(preparedDiagrams.diagrams).map(([id,c])=>[id,{sha256:hash(c.html),bytes:Buffer.byteLength(c.html)}]));
 const html=renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}),file=artifact('responsive-native',html),browser=new ChromeVisualBrowser(chrome);
 const assertFit=(measurements,width)=>{assert.equal(measurements.length,2);for(const entry of measurements){assert.equal(new Set(entry.nodes.map(n=>n.id)).size,entry.component==='pg-only'?3:4);assert.deepEqual(entry.outsidePreview,[],JSON.stringify(entry));assert.equal(entry.fit,'fit');assert.ok(entry.scrollWidth<=entry.clientWidth+1,JSON.stringify(entry));assert.equal(parseFloat(entry.minWidth),0);assert.ok(entry.minimum>=10,JSON.stringify(entry));if(width===1440)assert.ok(entry.ratio>=.75,JSON.stringify(entry));}};
 try {
  for(const theme of ['light','dark']) {
   for(const width of [1280,1440]) {
    await browser.resetPage();const common=await inspectPublicHtml(browser,{artifactPath:file,width,theme,keyboard:false});assert.equal(common.scrollWidth,width);assert.deepEqual(common.overflowElements,[]);assert.deepEqual(common.consoleErrors,[]);assertFit(await inspectNativePreviewLayout(browser),width);
   }
   const wide=await inspectNativePreviewLayout(browser);assert.ok(wide.every(e=>parseFloat(e.minWidth)===0&&e.scrollWidth<=e.clientWidth+1),'Complete desktop previews must fit without local horizontal scrolling');
   await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
   await pageValue(browser,'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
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
   await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
   await pageValue(browser,'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
   await assertThreshold(expected);
  }
  const corrupted=artifact('responsive-retained-floor',html.replace('</style>','\n.diagram-preview>svg{min-width:1321px!important}\n</style>'));await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:corrupted,width:1280,theme:'light',keyboard:false});assert.ok((await inspectNativePreviewLayout(browser)).some(e=>e.outsidePreview.length>0),'A retained desktop floor must be detected through actual clipped node bounds');
  const embedded=Object.fromEntries(Object.entries(unpackPageBundle(await pageValue(browser,"JSON.parse(document.querySelector('#archify-explainer-prepared').textContent)")).preparedDiagrams.diagrams).map(([id,c])=>[id,{html:c.html,sha256:c.sha256,bytes:c.bytes}]));
  for(const [id,c]of Object.entries(embedded)){assert.equal(hash(c.html),frozen[id].sha256);assert.equal(Buffer.byteLength(c.html),frozen[id].bytes);assert.equal(c.sha256,frozen[id].sha256);assert.equal(c.bytes,frozen[id].bytes);}
 }finally{await browser.close();}
});

test('public overflow uses actual clip chains and separates local scroll access from irreversible cropping',{skip:!chrome},async()=>{
 const css=`<style>body{margin:0;font:16px sans-serif}.port{margin:20px 40px;width:500px;height:100px;overflow:auto}.wide{width:1800px;height:60px;position:relative}.far{position:absolute;left:1400px;width:80px}.crop{overflow:hidden}.nested{width:300px;height:70px;overflow:auto}.rtl{direction:rtl}.own-crop{width:100px;overflow:hidden;white-space:nowrap}</style>`;
 const positive=artifact('real-clips',`<!doctype html><html><head>${css}</head><body><div class=port><pre class=wide><code class=far>token</code></pre></div><div class=port><table style="width:1800px;table-layout:fixed"><tr><td style="width:1700px">first cell</td><td>small cell</td></tr></table></div><div class=port><svg width=1800 height=60><rect x=1400 y=10 width=80 height=40 /><text x=1410 y=35>SVG label</text></svg></div><div class="port crop"><div class=wide><span class=far>hidden text</span></div></div><div class=port><div class=nested><div class=wide><span class=far style="transform:translateX(50px)">nested transform</span></div></div></div><div class="port rtl"><div class=wide><span class=far style=left:0>RTL text</span></div></div><div class=port style="transform:translateX(20px)"><span style="position:fixed;left:1400px;width:80px">contained fixed</span></div><p class=own-crop>A sentence whose content exceeds its own hidden box.</p></body></html>`);
 const escaped=artifact('escaping-clips',`<!doctype html><html><head>${css} <style>html,body{overflow-x:hidden}</style></head><body><div class="port crop"><span style="position:absolute;left:1400px;width:80px">absolute escape</span><span style="position:fixed;left:-150px;top:120px;width:80px">fixed escape</span></div><div style="position:fixed;left:1300px;top:250px;width:500px;overflow:auto"><span>scrollport escape</span></div><div style="position:relative;left:1350px;top:350px;width:80px">normal content escape</div></body></html>`);
 const browser=new ChromeVisualBrowser(chrome);try {
  const clipped=await inspectPublicHtml(browser,{artifactPath:positive,width:1280,keyboard:false});assert.equal(clipped.scrollWidth,1280);assert.deepEqual(clipped.overflowElements,[],JSON.stringify(clipped.overflowElements));assert.equal(clipped.measurementMethod.clipping,'native-intersection-observer-expanded-root');assert.ok(clipped.measurementMethod.limits.length);
  const record=text=>clipped.localClipping.find(e=>e.text===text);assert.equal(record('token').access,'manual-scroll',JSON.stringify(record('token')));assert.equal(record('small cell').access,'manual-scroll',JSON.stringify(record('small cell')));assert.equal(record('SVG label').access,'manual-scroll',JSON.stringify(record('SVG label')));assert.equal(record('hidden text').access,'clipped-no-manual-scroll');assert.equal(record('nested transform').access,'manual-scroll');assert.ok(record('RTL text'));assert.equal(clipped.localClipping.find(e=>e.ownContentClipped).access,'clipped-no-manual-scroll');
  const spill=await inspectPublicHtml(browser,{artifactPath:escaped,width:1280,keyboard:false});for(const text of ['absolute escape','fixed escape','scrollport escape'])assert.ok(spill.overflowElements.some(e=>e.text===text),`Actual visible spill must report ${text}: ${JSON.stringify(spill.overflowElements)}`);
  assert.ok(!spill.overflowElements.some(e=>e.text==='normal content escape'),'Body clipping genuinely crops normal content');assert.ok(spill.localClipping.some(e=>e.text==='normal content escape'&&e.access!=='manual-scroll'));const hard=artifact('document-spill',`<!doctype html><html><body><div style="width:1800px;height:40px">real document width</div><span style="display:block;width:80px;transform:translateX(1350px)">transformed escape</span></body></html>`);const extent=await inspectPublicHtml(browser,{artifactPath:hard,width:1280,keyboard:false});assert.ok(extent.scrollWidth>1280);assert.ok(extent.overflowElements.some(e=>e.text==='transformed escape'));
 }finally{await browser.close();}
});

test('Showcase checks cropped reading blocks, visible previews and numbered footnote targets in Chrome', {skip:!chrome}, async () => {
 const svg = '<svg width="100" height="40"><text x="5" y="25">Preview</text></svg>';
 const diagram = (id, preview, attrs = '') => `<div id="${id}" data-block-type="diagram" ${attrs}><div class="diagram-preview">${preview}</div></div>`;
 const page = bundle => `<!doctype html><html><head>${style}<style>
   .clip { width: 160px; overflow: hidden; white-space: nowrap; }
   .scroller { width: 160px; overflow-x: auto; white-space: nowrap; }
   .wide { display: inline-block; width: 440px; }
   #transparent-container .diagram-preview { opacity: 0; }
 </style></head><body><section class="panel" id="reading">
   <div id="cropped" data-block-type="callout" class="clip"><span class="wide">First cropped line.</span><span class="wide">Second cropped line.</span></div>
   <div id="scroll" data-block-type="comparison" class="scroller" tabindex="0"><span class="wide">Reach this content by scrolling.</span></div>
   ${diagram('visible', svg)}
   ${diagram('missing', '<p>Only the text alternative is present.</p>')}
   ${diagram('hidden-preview', svg.replace('<svg', '<svg style="visibility:hidden"'))}
   ${diagram('transparent-preview', svg.replace('<svg', '<svg style="opacity:0"'))}
   ${diagram('transparent-container', svg)}
   ${diagram('duplicate-preview', svg + svg)}
   ${diagram('hidden-block', '', 'hidden')}
   <p id="references" data-block-type="prose">
     <a class="typical-ref" href="#explainer-typical-1">[1]</a>
     <a class="typical-ref" href="#explainer-typical-2">[1]</a>
     <a class="typical-ref" href="#explainer-typical-2">[2]</a>
     <a class="typical-ref" href="#explainer-typical-3">[3]</a>
     <a class="typical-ref" href="#explainer-typical-1">1</a>
   </p></section>
   <p class="panel" id="other-document"><a class="typical-ref" href="other.html#explainer-typical-1">[1]</a></p>
   <ol class="typical-footnotes"><li id="explainer-typical-1">A typical value.</li></ol>
   <p id="explainer-typical-2">This element is outside the note list.</p>
   <script id="archify-explainer-prepared" type="application/json">${JSON.stringify(bundle)}</script>
 </body></html>`;
 const browser = new ChromeVisualBrowser(chrome);
 try {
   const options = {width:1440,height:900,theme:'light'};
   const file = artifact('showcase-reading-contract', page({document:{meta:{quality_profile:'showcase'}}}));
   const metrics = await inspectExplainerBrowser(browser, {...options, artifactPath:file});
   assert.ok(metrics.measurementMethod.clippingMeasured);
   assert.ok(metrics.localClipping.some(crop => crop.component === 'scroll' && crop.access === 'manual-scroll'));
   const names = new Set(['local-clipping', 'diagram-preview', 'footnote-target']);
   const contractFailures = entry => entry.interactionFailures.filter(failure => names.has(failure.name));
   assert.deepEqual(contractFailures(metrics).map(({name,component}) => [name,component]), [
     ['local-clipping', 'cropped'],
     ...['missing', 'hidden-preview', 'transparent-preview', 'transparent-container', 'duplicate-preview'].map(id => ['diagram-preview', id]),
     ...Array.from({length:4}, () => ['footnote-target', 'references']),
     ['footnote-target', 'other-document'],
   ]);
   const diagnostics = explainerObservationDiagnostics({
     artifact:file, allObservations:[explainerObservation({...options, metrics})],
   });
   for (const [name, fix] of [['local-clipping', /hidden overflow/], ['diagram-preview', /one visible SVG/], ['footnote-target', /matching note/]]) {
     const issue = diagnostics.find(d => d.code === `explainer/browser-${name}`);
     assert.match(issue.supportedFixes[0], fix);
   }
   const standard = artifact('standard-reading-contract', page({quality:'standard',document:{meta:{quality_profile:'showcase'}}}));
   assert.deepEqual(contractFailures(await inspectExplainerBrowser(browser, {...options,artifactPath:standard})), []);
 } finally {
   await browser.close();
 }
});

test('public system-theme mode starts with fresh storage and stable DOM identities distinguish duplicate controls',{skip:!chrome},async()=>{
 const file=artifact('system-theme',`<!doctype html><html><head>${style}<style>body[data-light]{background:white;color:black}.small{font-size:8px}.under{position:absolute;left:40px;top:220px}.cover{position:absolute;left:40px;top:220px;width:120px;height:30px;background:red}</style></head><body><button>Same label</button><button>Same label</button><div role=button tabindex=-1>Same label</div><p class=small>Small text</p><button class=under>Covered</button><div class=cover></div><script>window.artifactRan=true;window.seenStored=localStorage.getItem('chosen-theme');if(new URL(location.href).searchParams.has('theme'))document.documentElement.dataset.theme=new URL(location.href).searchParams.get('theme');else document.documentElement.dataset.theme=localStorage.getItem('chosen-theme')||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light');localStorage.setItem('chosen-theme','light');</script></body></html>`);
 const browser=new ChromeVisualBrowser(chrome);try {
  const queried=await inspectPublicHtml(browser,{artifactPath:file,width:1280,theme:'light'});assert.match(queried.navigationUrl,/theme=light/);assert.equal(queried.fontReadiness.status,'loaded');
  const system=await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme:'dark',themeControl:'system'});assert.equal(new URL(system.navigationUrl).search,'');assert.equal(system.resolvedTheme,'dark');assert.equal(await pageValue(browser,'window.seenStored'),null);assert.equal(system.fontReadiness.status,'loaded');
  const missing=system.keyboardTraversal.missing.find(e=>e.tag==='DIV');assert.ok(missing.stableComponent);assert.equal(missing.text,'Same label');assert.equal(missing.href,null);assert.equal(queried.keyboardTraversal.missing.find(e=>e.tag==='DIV').stableComponent,missing.stableComponent);assert.ok(system.keyboardIssues.every(e=>e.stableComponent));assert.ok(system.occluded.every(e=>e.stableComponent));assert.ok(system.smallText.every(e=>e.stableComponent));
  const duplicates=await pageValue(browser,"Array.from(document.querySelectorAll('button')).filter(e=>e.textContent==='Same label').map(e=>e.dataset.qaPath)");assert.equal(new Set(duplicates).size,2,'Two buttons with the same label have different generic DOM paths');
  await browser.resetPage();const disabled=await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme:'dark',themeControl:'system',javascript:false,keyboard:false});assert.equal(await pageValue(browser,'Boolean(window.artifactRan)'),false);assert.equal(disabled.fontReadiness.status,'loaded');assert.equal(disabled.measurementMethod.clipCoverage,'not-measured-script-disabled');assert.equal(disabled.measurementMethod.documentExtentMeasured,true);assert.equal(disabled.background,'rgb(23, 23, 23)');
 }finally{await browser.close();}
});
test('copy controls report confirmed writes and retain manual-copy text on clipboard failure',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const browser=new ChromeVisualBrowser(chrome),observations=[];
 const literal='const message = "literal <&> 中文";\nconsole.log(message);\n',question='Why this result? <&> 中文';
 try {
  for(const locale of ['en','zh-CN']) {
   const doc=formalDocument();doc.meta.locale=locale;
   doc.meta.title='Why does `flush()` **wait**?[](source:example)';
   doc.panels[0].title='Why `why` panel?[](source:example)';
   doc.panels[0].blocks.push({id:'copy-example',type:'snippet',title:'Complete example',language:'js',text:literal});
   const file=artifact(`clipboard-${locale}`,renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedSources:{sources:{example:{title:'Example'}}}}));
   for(const mode of ['success','missing','rejected','throws']) {
    await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width:390,keyboard:false});
    await pageValue(browser,`(()=>{window.copyErrors=[];addEventListener('error',e=>{copyErrors.push(e.message);e.preventDefault();});window.written=[];const mode=${JSON.stringify(mode)};Object.defineProperty(navigator,'clipboard',{configurable:true,value:mode==='missing'?undefined:{writeText(value){written.push(value);if(mode==='throws')throw new Error('Controlled synchronous failure');if(mode==='rejected')return Promise.reject(new Error('Controlled rejection'));return new Promise(resolve=>window.finishCopy=resolve);}}});})()`);
    await keyboardActivate(browser,'[data-copy]');
    const pendingSnippet=await pageValue(browser,'document.querySelector("[data-copy]").textContent');
    if(mode==='success')await pageValue(browser,'finishCopy()');
    const snippet=await pageValue(browser,`({label:document.querySelector('[data-copy]').textContent,toast:document.querySelector('#toast').textContent,written:[...written]})`);
    await keyboardActivate(browser,'#why .ask-button');
    const askWhere=await pageValue(browser,`document.querySelector('.ask-where').textContent`);
    await pageValue(browser,`document.querySelector('.ask-dialog textarea').value=${JSON.stringify(question)};document.querySelector('#toast').textContent='';`);
    await keyboardActivate(browser,'.ask-dialog [type=submit]');
    const pendingDialog=await pageValue(browser,'document.querySelector(".ask-dialog").open');
    if(mode==='success')await pageValue(browser,'finishCopy()');
    const ask=await pageValue(browser,`(()=>{const area=document.querySelector('.ask-dialog textarea');return {open:document.querySelector('.ask-dialog').open,text:area.value,selection:[area.selectionStart,area.selectionEnd],focused:document.activeElement===area,note:document.querySelector('.ask-note').textContent,noteRole:document.querySelector('.ask-note').getAttribute('role'),toast:document.querySelector('#toast').textContent,written:[...written],errors:copyErrors};})()`);
    let reopened,retry,editedRetry,chipRetry;
    if(mode!=='success'){
     await keyboardActivate(browser,'.ask-dialog [type=submit]');
     retry=await pageValue(browser,`({open:document.querySelector('.ask-dialog').open,text:document.querySelector('.ask-dialog textarea').value,written:[...written]})`);
     await pageValue(browser,`(()=>{const area=document.querySelector('.ask-dialog textarea');area.value=area.value.replace(${JSON.stringify(question)},'Updated follow-up');})()`);
     await keyboardActivate(browser,'.ask-dialog [type=submit]');
     editedRetry=await pageValue(browser,`({open:document.querySelector('.ask-dialog').open,text:document.querySelector('.ask-dialog textarea').value,written:[...written]})`);
     await keyboardActivate(browser,'.ask-dialog [data-chip]');
     const chipText=await pageValue(browser,`document.querySelector('.ask-dialog textarea').value`);
     await keyboardActivate(browser,'.ask-dialog [type=submit]');
     chipRetry={chipText,...await pageValue(browser,`({open:document.querySelector('.ask-dialog').open,text:document.querySelector('.ask-dialog textarea').value,written:[...written]})`)};
     await keyboardActivate(browser,'.ask-dialog footer [data-ask-cancel]');
     await keyboardActivate(browser,'#why .ask-button');
     reopened=await pageValue(browser,`({note:document.querySelector('.ask-note').textContent,expected:JSON.parse(document.getElementById('explainer-reader-words').textContent).askNote,text:document.querySelector('.ask-dialog textarea').value})`);
    }
    observations.push({locale,mode,pendingSnippet,pendingDialog,snippet,askWhere,ask,retry,editedRetry,chipRetry,reopened});
   }
  }
  for(const entry of observations) {
   const {locale,mode,snippet,ask}=entry,copy=locale==='en'?'Copy':'复制',copied=locale==='en'?'Copied':'已复制',failed=locale==='en'?'Copy failed':'复制失败';
   const pageHeader=locale==='en'?'Page: ':'页面：',patchLine=locale==='en'?'Revise only this panel with Archify panel replacement (patch explainer), keeping its ID.':'请用 Archify 的面板替换（patch explainer）只更新这个面板，保留它的 ID。';
   const success=observations.find(item=>item.locale===locale&&item.mode==='success');
   assert.deepEqual(ask.errors,[],JSON.stringify(entry));
   assert.equal(entry.askWhere,locale==='en'?'Panel 1 · Why why panel?':'面板 1 · Why why panel?');
   if(mode==='success') {
    assert.equal(entry.pendingSnippet,copy,'success must wait for the clipboard promise');assert.equal(entry.pendingDialog,true,'a pending write keeps the question available');
    assert.equal(snippet.label,copied);assert.deepEqual(snippet.written,[literal]);assert.equal(ask.open,false);
    assert.ok(ask.written[1].includes(question));assert.ok(ask.written[1].includes('why'));assert.ok(ask.toast.startsWith(copied));
    assert.ok(ask.written[1].includes('flush() wait?'),`plain page title has no superscript number: ${ask.written[1]}`);
    assert.ok(!ask.written[1].includes('wait?1'),`citation number must not leak into page title: ${ask.written[1]}`);
   } else {
    assert.equal(snippet.label,copy,JSON.stringify(entry));assert.ok(snippet.toast.startsWith(failed),JSON.stringify(entry));
    assert.equal(ask.open,true,JSON.stringify(entry));assert.equal(ask.text,success.ask.written[1],'manual copy retains the complete successful payload');
    assert.deepEqual(ask.selection,[0,ask.text.length]);assert.equal(ask.focused,true);assert.ok(ask.note.startsWith(failed));assert.equal(ask.noteRole,'status');
    assert.equal(entry.retry.open,true);assert.equal(entry.retry.text,ask.text,'a retry keeps the manual-copy text instead of nesting it');
    assert.equal(entry.editedRetry.text.split(pageHeader).length-1,1,'editing after copy failure must not nest Page headers');
    assert.equal(entry.editedRetry.text.split(patchLine).length-1,1,'editing after copy failure must not duplicate patch instruction');
    assert.ok(entry.editedRetry.text.includes('Updated follow-up'));
    assert.ok(!entry.chipRetry.chipText.includes(pageHeader),'clicking a chip strips the manual envelope cleanly');
    assert.equal(entry.chipRetry.text.split(pageHeader).length-1,1,'submitting a chip retry must not nest Page headers');
    assert.equal(entry.chipRetry.text.split(patchLine).length-1,1,'submitting a chip retry must not duplicate patch instruction');
    if(mode!=='missing')assert.ok(entry.retry.written.length>ask.written.length,'a retry writes to the clipboard again');
    if(mode!=='missing')assert.equal(entry.retry.written.at(-1),ask.text,'a retry copies the original message unchanged');
    assert.equal(entry.reopened.note,entry.reopened.expected,'a new question restores its normal instruction');assert.equal(entry.reopened.text,'');
   }
  }
 }finally{await browser.close();}
});
test('text names light their diagram nodes and walk-throughs step through steps and messages',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('sequence',['actor api | API | backend','actor redis | Redis | database','api | redis | Read cache','redis | api | Return cache'],{title:'Cache lookup',id:'native',quality:'showcase'});
 const flow=compileExplainerDiagram('workflow',['alert | Alert','check | Check signal','fix | Fix','alert > check','check > fix'],{title:'Triage',id:'flow',quality:'showcase'});
 const doc=formalDocument();doc.meta.id='walk-browser';doc.meta.quality_profile='showcase';doc.panels.push({id:'how',title:'Where does the request go?',blocks:[{id:'native',type:'diagram',diagramType:'sequence',spec},{id:'why',type:'prose',text:'The API asks Redis first, and Redis answers from memory.'},{id:'step',type:'steps',items:[{id:'read-step',text:'Read cache',target:{diagram:'native',node:'api',edges:['api-to-redis-1']}},{id:'return-step',text:'Return cache',target:{diagram:'native',node:'redis',edges:['redis-to-api-1']}}]}]});
 doc.panels.push({id:'triage',title:'How is it handled?',blocks:[{id:'flow',type:'diagram',diagramType:'workflow',spec:flow}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'walk.json'),quality:'showcase'});
 const file=artifact('walk',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=new ChromeVisualBrowser(chrome);try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1440,keyboard:false});
  const result=await pageValue(browser,`(function(){
   const terms=[...document.querySelectorAll('#why .term')].map(t=>t.textContent);
   const redis=document.querySelector('#why .term[data-node="redis"]');redis.dispatchEvent(new MouseEvent('mouseenter'));
   const lit=[...document.querySelectorAll('#native .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);redis.dispatchEvent(new MouseEvent('mouseleave'));
   const step=document.querySelector('#return-step');step.dispatchEvent(new MouseEvent('mouseenter'));const stepHover=[...document.querySelectorAll('#native .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);step.dispatchEvent(new MouseEvent('mouseleave'));const cleared=!document.querySelector('#native .reader-highlight');
   const steps=document.querySelector('ol.steps').previousElementSibling;steps.click();document.querySelector('.walk-bar [data-walk=next]').click();
   const current=document.querySelector('.walk-current')?.id,stepLit=[...document.querySelectorAll('#native .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);
   document.querySelector('.walk-bar [data-walk=end]').click();const ended=!document.querySelector('.walk-bar')&&!document.querySelector('.walk-current');
   const messages=document.querySelector('#native figcaption .walk-start');messages.click();
   const text=document.querySelector('.walk-text').textContent;
   document.querySelector('#how .ask-button').click();document.querySelector('.ask-dialog [data-chip]').click();
   let copied='';navigator.clipboard.writeText=value=>{copied=value;return Promise.resolve();};document.querySelector('.ask-dialog [type=submit]').click();
   return new Promise(resolve=>setTimeout(()=>resolve({terms,lit,stepHover,cleared,current,stepLit,ended,text,copied,open:document.querySelector('.ask-dialog').open}),50));})()`);
  assert.deepEqual(result.terms,['API','Redis'],'each name is linked once per panel');
  assert.deepEqual(result.lit,['redis']);
  const flowWalk=await pageValue(browser,`(function(){const start=document.querySelector('#flow figcaption .walk-start');start.click();const hidden=start.hidden;document.querySelector('.walk-bar [data-walk=next]').click();const lit=[...document.querySelectorAll('#flow .reader-highlight')].map(e=>e.dataset.nodeId||e.dataset.edgeId);const text=document.querySelector('.walk-text').textContent;document.querySelector('.walk-bar [data-walk=end]').click();return {hidden,lit,text,restored:!start.hidden&&!document.querySelector('.walk-bar')};})()`);
  assert.equal(flowWalk.hidden,true,'the walk bar replaces the start button');
  assert.equal(flowWalk.text,'Check signal');
  assert.ok(flowWalk.lit.includes('check')&&flowWalk.lit.includes('alert')&&flowWalk.lit.length>=3,JSON.stringify(flowWalk.lit));
  assert.equal(flowWalk.restored,true);
  assert.deepEqual(result.stepHover.sort(),['redis','redis-to-api-1'],'hovering anywhere in a step lights its node and edge');
  assert.equal(result.cleared,true);
  assert.equal(result.current,'return-step');
  assert.ok(result.stepLit.includes('redis-to-api-1'));
  assert.equal(result.ended,true);
  assert.equal(result.text,'API → Redis: Read cache');
  assert.match(result.copied,/Where: Panel 2 "Where does the request go\?" \(ID: how\)/);
  assert.match(result.copied,/Question: I do not follow this part/);
  assert.match(result.copied,/patch explainer/);
  assert.equal(result.open,false);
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

test('structural change marks outline their nodes and edges in the change colour, and dash and fade removed ones',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');const {compileExplainerDiagram,prepareExplainerDiagrams}=await import('../archify/explainer/diagrams.mjs');
 const spec=compileExplainerDiagram('architecture',['web | Web app | frontend','checkout | Checkout | backend','cache | Order cache | database','queue | Legacy queue | messagebus','web > checkout | Places order','checkout > cache | Reads first','checkout > queue | Old hand-off'],{title:'Checkout path',id:'release'});
 const doc=formalDocument();doc.meta.id='change-marks-browser';doc.panels.push({id:'changed',title:'What changed?',blocks:[{id:'release',type:'diagram',diagramType:'architecture',spec,changes:[{target:'checkout',change:'modified'},{target:'cache',change:'added'},{target:'queue',change:'removed'},{target:'checkout-to-cache-1',change:'added'},{target:'checkout-to-queue-1',change:'removed'}]}]});
 const preparedDiagrams=await prepareExplainerDiagrams(doc,{baseDir:dir,sourcePath:path.join(dir,'change-marks.json')});
 const file=artifact('change-marks',renderExplainer(doc,{sourceText:JSON.stringify(doc),preparedDiagrams,preparedSources:{sources:{example:{title:'Example'}}}}));
 const browser=new ChromeVisualBrowser(chrome);const seen={};try {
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
 const browser=new ChromeVisualBrowser(chrome);
 try{
  await inspectPublicHtml(browser,{artifactPath:file,width:390,theme:'light',keyboard:false});
  let [preview]=await inspectNativePreviewLayout(browser);
  assert.ok(preview.minimum>=9.95,JSON.stringify(preview));
  assert.ok(preview.scrollWidth>preview.clientWidth,'Overwide diagrams scroll locally instead of shrinking labels');
  assert.equal(await pageValue(browser,'document.querySelector(".diagram-preview").tabIndex'),0);
  const before=await pageValue(browser,'document.querySelector(".diagram-preview").scrollLeft');
  await pageValue(browser,'document.querySelector(".diagram-preview").focus()');
  for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{type,key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39},await browser.sessionPromise);
  const moved=await pageValue(browser,'new Promise(resolve=>{const start=performance.now();function check(){const left=document.querySelector(".diagram-preview").scrollLeft;if(left>0||performance.now()-start>2000)resolve(left);else requestAnimationFrame(check);}check();})');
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
  assert.equal(exported.left,exported.afterLeft);assert.equal(exported.roots,1);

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

// Mark the ends of actual content in the bitmap. Geometry alone missed a clipped
// footer during the expanded-export experiment; these colors must survive rasterization.
async function exportContentPixels(browser){
 return pageValue(browser,`(async()=>{
  const style=document.createElement('style');style.textContent=
   '.table-scroll tbody tr:first-child>th::before{content:"";display:inline-block;width:8px;height:8px;background:rgb(3,211,229)}'+
   '.table-scroll tbody tr:last-child>td:last-child::after{content:"";display:inline-block;width:8px;height:8px;float:right;background:rgb(250,13,191)}'+
   '.snippet .export-test-code-end{background:rgb(227,101,7)}'+
   '.export-test-removed-end{background:rgb(3,211,229)}.export-test-added-end{background:rgb(250,13,191)}'+
   'footer::after{content:"";display:block;width:8px;height:8px;background:rgb(19,239,73)}';document.head.append(style);
  const markedContent=[];
  for(const [selector,className] of [['.snippet pre code','export-test-code-end'],['.diff-line.removed code','export-test-removed-end'],['.diff-line.added code','export-test-added-end']]){
   const code=document.querySelector(selector);if(!code)continue;markedContent.push([code,[...code.childNodes]]);
   const text=code.textContent,end=document.createElement('span');end.className=className;end.textContent=text.slice(-16);code.replaceChildren(document.createTextNode(text.slice(0,-16)),end);
  }
  const scrolls=[...document.querySelectorAll('.table-scroll,.diff-scroll,pre')];scrolls.forEach(e=>e.scrollLeft=e.scrollWidth);
  const state=()=>({width:innerWidth,roots:document.querySelectorAll('html').length,frames:document.querySelectorAll('iframe').length,scrolls:scrolls.map(e=>({left:e.scrollLeft,width:e.clientWidth,scrollWidth:e.scrollWidth,text:e.textContent}))});
  const before=state(),blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');
  try{
   canvas.width=bitmap.width;canvas.height=bitmap.height;const context=canvas.getContext('2d');context.drawImage(bitmap,0,0);
   const pixels=context.getImageData(0,0,canvas.width,canvas.height).data,marks={first:0,last:0,code:0,footer:0};
   for(let i=0;i<pixels.length;i+=4){const r=pixels[i],g=pixels[i+1],b=pixels[i+2];if(r===3&&g===211&&b===229)marks.first++;if(r===250&&g===13&&b===191)marks.last++;if(r===227&&g===101&&b===7)marks.code++;if(r===19&&g===239&&b===73)marks.footer++;}
   return {type:blob.type,width:bitmap.width,height:bitmap.height,marks,before,after:state()};
  }finally{bitmap.close();style.remove();for(const [code,children] of markedContent)code.replaceChildren(...children);}
 })()`);
}
function tableExportDocument(columns){
 const doc=formalDocument();doc.meta.id='complete-table-export';doc.sources=[];
 doc.answer={summary:'Every result belongs in the exported image.',scope:'Synthetic export fixture'};
 doc.panels=[{id:'results',title:'Complete results',blocks:[{id:'matrix',type:'comparison',labelColumn:'Measure',columns:Array.from({length:columns},(_,i)=>'Batch '+(i+1)),rows:[{id:'delta',label:'Delta',cells:Array.from({length:columns},(_,i)=>({text:i===columns-1?'-995':String(i+20)}))}]}]},
  ...Array.from({length:6},(_,i)=>({id:'after-'+i,title:'Following section '+(i+1),blocks:[{id:'text-'+i,type:'prose',text:'This content and the final footer belong after the full comparison.'}]}))];
 return doc;
}
test('Showcase passes a wide comparison inside a clipped panel and rejects a cropped scrollport', {skip:!chrome}, async () => {
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc = tableExportDocument(12);
 doc.meta.quality_profile = 'showcase';
 const html = renderExplainer(doc, {sourceText:JSON.stringify(doc)});
 const browser = new ChromeVisualBrowser(chrome);
 try {
   const options = {width:1280,height:900,theme:'light'};
   const check = async (name, styles) => {
     const file = artifact(name, html.replace('</head>', `<style>@media screen { #matrix table { min-width: 1800px; } ${styles} }</style></head>`));
     const metrics = await inspectExplainerBrowser(browser, {...options, artifactPath:file});
     const diagnostics = explainerObservationDiagnostics({artifact:file,allObservations:[explainerObservation({...options,metrics})]});
     return {metrics,diagnostics};
   };
   const reachable = await check('showcase-table-scroll', '');
   const finalCell = reachable.metrics.localClipping.find(crop => crop.component === 'matrix' && crop.text === '-995');
   assert.ok(finalCell.bounds.left > options.width, 'the unscrolled cell extends beyond the panel and viewport');
   assert.ok(finalCell.clipAncestors.some(clip => clip.overflowX === 'clip'), 'the panel has a non-scrollable clip');
   assert.equal(finalCell.access, 'manual-scroll');
   assert.deepEqual(reachable.diagnostics, []);
   for (const overflow of ['hidden', 'clip']) {
     const cropped = await check(`showcase-table-${overflow}`, `#matrix .table-scroll { overflow: ${overflow}; }`);
     assert.ok(cropped.diagnostics.some(issue => issue.code === 'explainer/browser-local-clipping' && issue.subject.component === 'matrix'));
   }
 } finally {
   await browser.close();
 }
});

test('image export retains the final table column and footer across responsive widths',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=tableExportDocument(12),file=artifact('complete-table-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)}));
 const browser=new ChromeVisualBrowser(chrome);
 try{
  for(const style of ['clean','editorial']){
   await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width:390,theme:'light',keyboard:false});
   await pageValue(browser,`document.querySelector('[data-style-choice="${style}"]').click()`);
   const result=await exportContentPixels(browser);
   assert.ok(result.before.scrolls[0].scrollWidth>result.before.scrolls[0].width,'The fixture must overflow before export');
   assert.ok(result.marks.first>16,'The first table cell survives a live scroll to the end: '+JSON.stringify({width:result.width,height:result.height,marks:result.marks}));
   assert.ok(result.marks.last>16,'The last column must be present in the actual PNG');
   assert.ok(result.marks.footer>16,'The footer must survive responsive export reflow');
   assert.deepEqual(result.after,result.before,'Export leaves live geometry, scroll positions and document ownership intact');
  }
 }finally{await browser.close();}
});
test('image export excludes floating source evidence and preserves the live reading state',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.answer.summary='Read the conclusion and its [source](source:example).';
 doc.panels=Array.from({length:3},(_,i)=>({id:'part-'+i,title:'Part '+(i+1),span:6,blocks:[{id:'code-'+i,type:'snippet',text:'A short complete command.'}]}));
 const source={id:'example',title:'Source evidence',path:'src/example.js',lines:[1,14],url:'https://example.com/source',text:Array.from({length:14},(_,i)=>`Line ${i+1}: `+'long source text '.repeat(30)).join('\n')};
 const file=artifact('export-source-card',renderExplainer(doc,{preparedSources:{sources:{example:source}},sourceText:JSON.stringify(doc)})),browser=new ChromeVisualBrowser(chrome);
 const exportPixels=()=>pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const bytes=ctx.getImageData(0,0,canvas.width,canvas.height).data;let popup=0;for(let i=0;i<bytes.length;i+=4)if(bytes[i]===251&&bytes[i+1]===4&&bytes[i+2]===127)popup++;return {width:bitmap.width,height:bitmap.height,popup};}finally{bitmap.close();}})()`);
 const liveState=()=>pageValue(browser,'(()=>{const c=document.querySelector(".source-card"),pre=c.querySelector("pre");return {hidden:c.hidden,text:c.textContent,top:c.scrollTop,codeLeft:pre.scrollLeft,focus:document.activeElement===document.querySelector(".cite a"),panels:[...document.querySelectorAll(".panel")].map(p=>({id:p.id,box:p.getBoundingClientRect().toJSON()}))};})()');
 try {
  for(const width of [1440,390]) {
   await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width,theme:'light',keyboard:false});
   await pageValue(browser,'(()=>{const s=document.createElement("style");s.textContent=".source-card{background:rgb(251,4,127)!important}";document.head.append(s);})()');
   const closed=await exportPixels();
   await pageValue(browser,'document.querySelector(".cite a").focus()');
   assert.equal(await pageValue(browser,'(()=>{const c=document.querySelector(".source-card"),p=c.querySelector("pre");return !c.hidden&&p.scrollWidth>p.clientWidth;})()'),true,'open evidence contains overflowing code outside the page shell');
   const before=await liveState(),opened=await exportPixels();
   assert.equal(opened.popup,0,'the floating source card must not cover the exported explanation');
   assert.deepEqual(opened,closed,'opening source evidence must not change exported page dimensions or content markers');
   assert.deepEqual(await liveState(),before,'export preserves the open live card, source text, focus and panel geometry');
  }
 }finally{await browser.close();}
});

test('image export wraps long snippets while preserving live code',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.meta.id='complete-code-export';doc.sources=[];
 const code='printf "%s\\n" "'+ 'complete-result-'.repeat(40)+'"';
 doc.panels=[{id:'command',title:'Read the complete command',blocks:[{id:'literal',type:'snippet',language:'sh',text:code}]}];
 const file=artifact('complete-code-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)}));
 const browser=new ChromeVisualBrowser(chrome);
 try{
  for(const width of [390,1440]){
  await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width,theme:'dark',keyboard:false});
  const result=await exportContentPixels(browser);
  assert.equal(result.width,width*2,'Code wrapping retains the requested viewport width');
  assert.ok(result.before.scrolls[0].scrollWidth>result.before.scrolls[0].width);
  assert.ok(result.marks.code>16,'The final code characters are present in the PNG');
  assert.ok(result.marks.footer>16,'Wrapping height includes the footer');
  assert.equal(result.after.scrolls[0].text,code);
  assert.deepEqual(result.after,result.before);
  }
 }finally{await browser.close();}
});
test('image export bounds wide bitmaps and retains the final cells',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=tableExportDocument(160),file=artifact('bounded-table-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)}));
 const browser=new ChromeVisualBrowser(chrome);
 try{
  await inspectPublicHtml(browser,{artifactPath:file,width:390,theme:'light',keyboard:false});
  const result=await exportContentPixels(browser);
  assert.ok(result.before.scrolls[0].scrollWidth>16000,'The fixture exercises the width limit');
  assert.ok(result.width<=16000&&result.height<=16000,'Both bitmap dimensions stay within the existing export limit');
  assert.ok(result.marks.first>4&&result.marks.last>4,'Both ends survive the bounded bitmap: '+JSON.stringify({width:result.width,height:result.height,marks:result.marks}));
  assert.ok(result.marks.footer>4);
  assert.deepEqual(result.after,result.before);
 }finally{await browser.close();}
});

test('image export retains long diff rows and original line numbers',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.meta.id='complete-diff-export';doc.sources=[];
 const diff=['@@ -1,3 +1,3 @@',' function message() {','-  const message = "'+'alpha  beta  '.repeat(40)+'OLD-END";','+  const message = "'+'甲方  乙方  '.repeat(40)+'NEW-END";',' }'].join('\n');
 doc.panels=[{id:'change',title:'Read both complete strings',blocks:[{id:'literal-diff',type:'diff',caption:'Synthetic long-line change',text:diff}]},{id:'after',title:'After the change',blocks:[{id:'following',type:'prose',text:'This paragraph follows the complete diff.'}]}];
 const file=artifact('complete-diff-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)})),browser=new ChromeVisualBrowser(chrome);
 try{
  for(const width of [390,1440]){
   await browser.resetPage();await inspectPublicHtml(browser,{artifactPath:file,width,theme:'dark',keyboard:false});
   const result=await exportContentPixels(browser);
   assert.ok(result.before.scrolls[0].scrollWidth>result.before.scrolls[0].width,'The live diff must overflow');
   assert.ok(result.marks.first>16&&result.marks.last>16,'Both removed and added line endings remain in the actual image');
   assert.ok(result.marks.footer>16,'The final footer remains visible');
   assert.deepEqual(result.after,result.before,'Live text, dimensions, scroll positions and ownership remain unchanged');
   const rows=await pageValue(browser,`[...document.querySelectorAll('.diff-code tbody tr')].map(row=>({old:row.dataset.oldLine||null,new:row.dataset.newLine||null,text:row.querySelector('code').textContent}))`);
   assert.equal(rows.map(row=>row.text).join('\n'),diff,'Repeated spaces, prefixes and literal text are preserved');
   assert.deepEqual(rows.map(row=>[row.old,row.new]),[[null,null],['1','1'],['2',null],[null,'2'],['3','3']]);
  }
 }finally{await browser.close();}
});

test('image export preserves open shadow-root slot-fallback images certified by the checker',{skip:!chrome},async()=>{
 const {prepareExplainer}=await import('../archify/explainer/prepare.mjs');
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const {checkExplainerHtml}=await import('../archify/explainer/check.mjs');
 const {deflateSync}=await import('node:zlib');
 const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);return c>>>0;});
 const crc32=buf=>{let c=0xffffffff;for(const b of buf)c=crcTable[(c^b)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
 const chunk=(type,data)=>{const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,4,'ascii');data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;};
 const makePng=(r,g,b)=>{
  const w=12,h=12,raw=Buffer.alloc(h*(1+w*3));
  for(let y=0;y<h;y++){const row=y*(1+w*3);raw[row]=0;for(let x=0;x<w;x++){raw[row+1+x*3]=r;raw[row+2+x*3]=g;raw[row+3+x*3]=b;}}
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 };
 const png=makePng(250,13,191),decoyPng=makePng(227,101,7);
 fs.writeFileSync(path.join(dir,'swatch.png'),png);
 const dataUrl=`data:image/png;base64,${png.toString('base64')}`,decoyUrl=`data:image/png;base64,${decoyPng.toString('base64')}`;
 const doc=formalDocument();doc.meta.id='shadow-export';doc.sources=[];
 doc.panels=[
  {id:'results',title:'Wide comparison',blocks:[{id:'matrix',type:'comparison',labelColumn:'Measure',columns:Array.from({length:10},(_,i)=>'Col '+(i+1)),rows:[{id:'r1',label:'Row',cells:Array.from({length:10},(_,i)=>({text:'Value-'+i}))}]}]},
  {id:'visual',title:'Shadow fallback image',blocks:[{id:'swatch',type:'image',path:'swatch.png',alt:'Magenta swatch'}]},
 ];
 const prepared=await prepareExplainer(JSON.stringify(doc),{inputPath:path.join(dir,'shadow-export.json')});
 const baseHtml=renderExplainer(prepared.document,{...prepared,preparedBundle:prepared})
  .replace('</head>','<style>.page-hidden-img{display:none!important}.page-leak-fl::first-letter{background:rgb(227,101,7)!important;padding:0 12px!important}#visual .step-badge::before{content:"0"!important;color:rgb(0,0,0)!important}footer::after{content:"";display:block;width:10px;height:10px;background:rgb(19,239,73)}</style></head>');
 const hasGuardBaseHtml=baseHtml.replace('</head>','<style>body:has(.private-swatch) .shell{opacity:0!important}body:has(iframe) .shell{display:none!important}@media (min-height: 850px){.shell.height-guarded{display:none!important}}#shadow-host:not(:empty) ~ *{opacity:0!important}</style></head>');
 const fallbackShadowHtml=hasGuardBaseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,
  `<div id="shadow-host" style="width:160px"><template shadowrootmode="open"><style>.shell{visibility:hidden!important}body{opacity:0!important}:host{counter-reset:step 777}.step-badge::before{content:counter(step);font:900 28px/1 sans-serif;color:rgb(227,101,7)}slot.inner::before{content:"";display:inline-block;width:10px;height:10px;background:rgb(3,211,229)}</style><div class="tools interactive private-swatch"><span class="step-badge"></span><span class="board-spacer" style="display:inline-block;width:10px;height:10px;background:rgb(3,211,229)"></span><slot><slot class="inner"><img src="${dataUrl}" alt="Magenta swatch"></slot></slot><slot name="code"></slot></div></template><pre slot="code" style="overflow-x:auto;white-space:pre"><code><span class="tok">${'segment-'.repeat(60)}</span><span style="display:inline-block;width:10px;height:10px;background:rgb(3,211,229)"></span></code></pre></div>`);
 const unstyledShadowHtml=hasGuardBaseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,
  `<div id="shadow-host" class="accent-ctx"><template shadowrootmode="open" shadowrootclonable><style>rect.ctx-rect{fill:rgb(227,101,7)}:host-context(.accent-ctx) rect.ctx-rect{fill:rgb(3,211,229)}</style><p class="page-leak-fl private-swatch" style="margin:0">Unstyled shadow paragraph</p><span class="adopted-chip"></span><svg width="38" height="10"><defs><rect id="ctx-r" class="ctx-rect" width="10" height="10"/><rect id="ctx-paint" width="10" height="10" fill="context-fill"/><linearGradient id="g)1"><stop offset="0%" stop-color="rgb(3,211,229)"/><stop offset="100%" stop-color="rgb(3,211,229)"/></linearGradient></defs><use href="#ctx-r"/><rect x="14" width="10" height="10" fill='url("#g)1")'/><use x="28" href="#ctx-paint" fill="rgb(3,211,229)"/></svg><slot><img class="page-hidden-img" src="${dataUrl}" alt="Magenta swatch"></slot></template></div>`);
 const slottedPictureShadowHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,
  `<div><template shadowrootmode="open"><picture><source srcset="${decoyUrl}"><slot></slot></picture></template><picture><source media="not all" srcset="${decoyUrl}"><source srcset="${dataUrl} 2x"><img src="${dataUrl}" alt="Magenta swatch"></picture></div>`);
 const closedSlottedHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,
  `<div><template shadowrootmode="closed"><slot></slot></template><img src="${dataUrl}" alt="Magenta swatch"></div>`);
 const shadowLocalSvgUseHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,
  `<div><template shadowrootmode="open"><style>#cur{fill:currentColor}rect.cascade-blk{fill:black}.black-glyph{fill:black}g rect.black-glyph,svg rect.black-glyph{fill:rgb(250,13,191)}li.done::marker{content:"DONE ";color:rgb(3,211,229);font:900 28px/1 sans-serif}@media print{#glyph,#cur{fill:black!important}}</style><svg width="42" height="12" viewBox="0 0 42 12"><g fill="rgb(250,13,191)"><rect id="outside" width="12" height="12"/></g><use href="#outside" x="14" fill="rgb(3,211,229)"/><defs><rect id="cur" class="cascade-blk" width="12" height="12"/></defs><use href="#cur" x="28" style="color:rgb(3,211,229)"/></svg><svg width="20" height="20" viewBox="0 0 20 20"><defs><rect id="blk" class="black-glyph" width="20" height="20"/></defs><use href="#blk" fill="rgb(250,13,191)"/></svg><ul style="padding-left:120px;margin:0"><li class="done">Item</li></ul><slot><img src="${dataUrl}" alt="Magenta swatch"></slot></template></div><div><template shadowrootmode="open"><style>#cur{fill:currentColor}rect.cascade-blk{fill:black}@media print{#cur{fill:black!important}}</style><svg width="12" height="12" viewBox="0 0 12 12"><defs><rect id="cur" class="cascade-blk" width="12" height="12"/></defs><use href="#cur" style="color:rgb(227,101,7)"/></svg></template></div>`);
 const shadowViewportAndTableHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,
  `<div style="width:120px;overflow-x:auto"><template shadowrootmode="open"><style>p.dropcap::first-letter{background:rgb(3,211,229);color:rgb(227,101,7);padding:0 12px;font:900 16px/16px monospace}</style><p class="dropcap" style="margin:0">I</p><svg width="20" height="20"><defs><rect id="pct-size" width="50%" height="50%" fill="rgb(3,211,229)"/></defs><use href="#pct-size"/></svg><svg width="20" height="10" viewBox="0 0 200 100"><rect x="0" y="0" width="100" height="100" fill="rgb(227,101,7)"/><defs><rect id="pct-shift" width="50%" height="100%" fill="rgb(3,211,229)"/></defs><use x="50%" href="#pct-shift"/></svg><svg width="50" height="10"><rect x="0" y="0" width="10" height="10" fill="rgb(227,101,7)"/><defs><rect id="css-shift" width="10" height="10" fill="rgb(3,211,229)"/></defs><use style="x:40px" href="#css-shift"/></svg><table style="width:420px;border-collapse:collapse"><tbody><tr><td style="width:400px">Start</td><td style="width:20px;padding:0"><img src="${dataUrl}" alt="Magenta swatch"></td></tr></tbody></table></template></div>`);
 const largeFlatSpansHtml=baseHtml.replace('</main>',`<div>${'<span></span>'.repeat(130000)}</div></main>`);
 assert.deepEqual(checkExplainerHtml(largeFlatSpansHtml).diagnostics,[]);
 for(const candidate of [fallbackShadowHtml,unstyledShadowHtml,slottedPictureShadowHtml,closedSlottedHtml,shadowLocalSvgUseHtml,shadowViewportAndTableHtml]){
  assert.deepEqual(checkExplainerHtml(candidate).diagnostics,[]);
 }
 const browser=new ChromeVisualBrowser(chrome);
 try{
  for(const [name,candidateHtml,expectPseudo,expect2x,expectDualIcons,expectViewportAndTable] of [
   ['shadow-slot-export',fallbackShadowHtml,true,false,false,false],
   ['shadow-unstyled-export',unstyledShadowHtml,false,false,false,false],
   ['shadow-picture-slot-export',slottedPictureShadowHtml,false,true,false,false],
   ['shadow-closed-slotted-export',closedSlottedHtml,false,false,false,false],
   ['shadow-dual-svg-use-export',shadowLocalSvgUseHtml,false,false,true,false],
   ['shadow-viewport-and-table-export',shadowViewportAndTableHtml,false,false,false,true],
  ]){
   const file=artifact(name,candidateHtml);
   for(const viewportWidth of [1440,390]){
    await browser.resetPage();
    await inspectPublicHtml(browser,{artifactPath:file,width:viewportWidth,theme:'light',keyboard:false});
    if(name==='shadow-unstyled-export'){
     await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width:viewportWidth,height:799,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
     await pageValue(browser,`(()=>{document.querySelector('.shell').classList.add('height-guarded');const s=new CSSStyleSheet();s.replaceSync('.adopted-chip{display:inline-block;width:10px;height:10px;background:rgb(3,211,229)}');document.getElementById('shadow-host').shadowRoot.adoptedStyleSheets=[s];})()`);
    }
    const marks=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let swatch=0,decoy=0,host=0,footer=0,pureBlack=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-250)<=3&&Math.abs(g-13)<=3&&Math.abs(b-191)<=3)swatch++;if(Math.abs(r-227)<=3&&Math.abs(g-101)<=3&&Math.abs(b-7)<=3)decoy++;if(Math.abs(r-3)<=3&&Math.abs(g-211)<=3&&Math.abs(b-229)<=3)host++;if(Math.abs(r-19)<=3&&Math.abs(g-239)<=3&&Math.abs(b-73)<=3)footer++;if(r===0&&g===0&&b===0)pureBlack++;}return {swatch,decoy,host,footer,pureBlack};}finally{bitmap.close();}})()`);
    if(expect2x)assert.ok(marks.swatch>=64&&marks.swatch<=256,`${name}@${viewportWidth}: 2x 12x12 image should render at 6x6 CSS px (~144 px at 2x scale), got ${JSON.stringify(marks)}`);
    else if(expectDualIcons)assert.ok(marks.swatch>=900&&marks.swatch<=1350&&marks.pureBlack>=1200,`${name}@${viewportWidth}: outside-defs magenta + swatch (~1152 px) and defs fill:black (~1600 px) must both hold: ${JSON.stringify(marks)}`);
    else assert.ok(marks.swatch>=256,`${name}@${viewportWidth}: 1x 12x12 image should render at 12x12 CSS px (~576 px at 2x scale), got ${JSON.stringify(marks)}`);
    if(expectViewportAndTable){
     assert.ok(marks.host>=2200&&marks.decoy>=650,`${name}@${viewportWidth}: 3x 10x10 cyan (~1200px) + ::first-letter cyan background (>1200px) and 2x unoccluded 10x10 orange (~800px) must survive export: ${JSON.stringify(marks)}`);
    }else if(expectDualIcons){
     assert.ok(marks.host>=1350&&marks.decoy>=400,`${name}@${viewportWidth}: outside-defs <use fill>, #cur currentColor, and li::marker cyan blocks must all survive export while g/svg rect rules do not leak into <use>: ${JSON.stringify(marks)}`);
    }else if(expectPseudo){
     assert.ok(marks.host>=1100&&marks.decoy>=20,`${name}@${viewportWidth}: nested slot::before (400px) + shadow .board-spacer swatch (400px) + wrapped highlighted slotted <pre> end-swatch (400px) + counter(step) must all survive export: ${JSON.stringify(marks)}`);
    }else{
     assert.equal(marks.decoy,0,`${name}@${viewportWidth}: decoy source and page ::first-letter must not leak into shadow export: ${JSON.stringify(marks)}`);
     if(name==='shadow-unstyled-export')assert.ok(marks.host>=1450,`${name}@${viewportWidth}: adoptedStyleSheets (~400px), :host-context <use> (~400px), url("#g)1") (~400px), and context-fill <use> (~400px) must all render cyan at 799px height, got ${JSON.stringify(marks)}`);
    }
    assert.ok(marks.footer>=36,`${name}@${viewportWidth}: outer page content must remain visible: ${JSON.stringify(marks)}`);
   }
  }
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('large-flat-spans-export',largeFlatSpansHtml),width:1440,theme:'light',keyboard:false});
  const largeBlob=await pageValue(browser,`(()=>{const tools=document.querySelector('.tools');const host=document.createElement('span');host.attachShadow({mode:'open'}).innerHTML='<span>omitted</span>';tools.append(host);tools.animate([{opacity:1},{opacity:0.5}],{duration:5000});const ps=new CSSStyleSheet({media:'print'});ps.replaceSync('.shell{display:none!important}');const ds=new CSSStyleSheet({disabled:true});ds.replaceSync('.shell{display:none!important}');document.adoptedStyleSheets=[ps,ds];return window.ArchifyExplainer.pageImage().then(b=>({type:b.type,size:b.size}));})()`);
  assert.equal(largeBlob.type,'image/png');
  assert.ok(largeBlob.size>1000);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('responsive-adopted-sheet-export',baseHtml),width:390,theme:'light',keyboard:false});
  const responsiveAdopted=await pageValue(browser,`(async()=>{const ws=new CSSStyleSheet({media:'(min-width: 796px)'});ws.replaceSync('footer::before{content:"";display:block;width:10px;height:10px;background:rgb(3,211,229)}');document.adoptedStyleSheets=[ws];const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let cyan=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-3)<=5&&Math.abs(data[i+1]-211)<=5&&Math.abs(data[i+2]-229)<=5)cyan++;}return {cyan};}finally{bitmap.close();}})()`);
  assert.ok(responsiveAdopted.cyan>=300,`Expected adopted (min-width: 796px) sheet to match expanded export width from 390px, got ${JSON.stringify(responsiveAdopted)}`);
  const manyLightUseAndChecklistHtml=baseHtml
   .replace('<html ','<html xmlns="http://www.w3.org/1999/xhtml" ')
   .replace('<body>','<body class="body-theme-ctx">')
   .replace('</head>','<style>@media (scripting: none){.shell{display:none!important}}@keyframes archifyFadeIn{from{opacity:0}to{opacity:1}}.delayed-fade-chip{display:inline-block;width:10px;height:10px;background:rgb(3,211,229);animation:archifyFadeIn 30ms 30ms backwards}@counter-style archify-box{system:cyclic;symbols:"▉";suffix:" "}.custom-counter-list{list-style-type:archify-box;padding-left:60px;margin:0;color:rgb(3,211,229);font:900 24px/1 sans-serif}.checklist input:checked::after{border-color:rgb(3,211,229)!important;background:rgb(3,211,229)!important}</style></head>')
   .replace('</main>',`<div><template shadowrootmode="open"><style id="sr-dyn-style">.var-glyph{fill:var(--颜色)}.css-wide-svg{width:200px}#sr-hidden-sym{display:none}rect.body-ctx-r{fill:rgb(199,7,250)}:host-context(.body-theme-ctx) rect.body-ctx-r{fill:rgb(3,211,229)}rect.svg-anc-glyph{fill:rgb(199,7,250)}:host-context(svg.css-wide-svg) rect.svg-anc-glyph{fill:rgb(253,2,94)}</style><span class="inserted-rule-chip"></span><svg class="css-wide-svg" width="100" height="30"><defs><rect id="sr-xmlns-r" class="var-glyph" width="10" height="10"/><rect id="sr-pct-r" width="10" height="10" fill="rgb(3,211,229)"/><rect id="sr-body-ctx" class="body-ctx-r" width="10" height="10"/><rect id="sr-svg-anc" class="svg-anc-glyph" width="10" height="10"/><rect id="sr-empty-href" width="10" height="10" fill="rgb(199,7,250)"/><text id="sr-case-txt" y="26" font-family="monospace" font-size="14" font-weight="900" fill="rgb(3,211,229)">iiiii</text></defs><symbol id="sr-hidden-sym"><rect width="10" height="10" fill="rgb(199,7,250)"/></symbol><use href="#sr-xmlns-r" style="--颜色:rgb(3,211,229)"/><use href="#sr-xmlns-r" x="20" style="--颜色:rgb(18,184,102)"/><use href="#sr-pct-r" x="50%"/><use href="#sr-body-ctx" x="120"/><use href="#sr-svg-anc" x="145"/><use href="#sr-case-txt" x="0" style="text-transform:uppercase"/><use href="#sr-case-txt" x="60" style="text-transform:lowercase"/><use href="" xlink:href="#sr-empty-href" x="60"/><use href="#sr-hidden-sym" x="75"/><rect x="45" y="0" width="20" height="10" fill="rgb(255,255,255)"/></svg></template></div><span class="delayed-fade-chip"></span><ol class="custom-counter-list"><li>Counter</li></ol><div>${'<span>s</span>'.repeat(500)}</div><ul class="checklist"><li><label><input id="chk1" type="checkbox"><span>Verified</span></label></li></ul><svg width="260" height="44"><symbol id="light-sym"><rect width="2" height="2" fill="rgb(227,101,7)"/></symbol>${Array.from({length:1005},(_,i)=>`<use href="#light-sym" x="${(i%50)*3}" y="${Math.floor(i/50)*2}"/>`).join('')}</svg></main>`);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('many-light-use-checklist-export',manyLightUseAndChecklistHtml),width:1440,theme:'light',keyboard:false});
  const checklistAndUse=await pageValue(browser,`(async()=>{await new Promise(r=>setTimeout(r,100));document.getElementById('chk1').checked=true;for(const el of document.querySelectorAll('div'))if(el.shadowRoot?.getElementById('sr-dyn-style'))el.shadowRoot.getElementById('sr-dyn-style').sheet.insertRule('.inserted-rule-chip{display:inline-block;width:10px;height:10px;background:rgb(3,211,229)}');const ps=new CSSStyleSheet({media:'print'});ps.replaceSync('.shell{display:none!important}');const ds=new CSSStyleSheet();ds.replaceSync('.shell{display:none!important}');ds.disabled=true;document.adoptedStyleSheets=[ps,ds];const pic=document.createElement('picture');pic.innerHTML='<source media="*" srcset="${dataUrl}"><source srcset="${decoyUrl}"><img src="${dataUrl}">';document.body.append(pic);await new Promise(r=>setTimeout(r,20));const pickedSrc=pic.querySelector('img').currentSrc;pic.remove();const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let tickCyan=0,iconOrange=0,glyphGreen=0,glyphPink=0,emptyViolet=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-3)<=5&&Math.abs(g-211)<=5&&Math.abs(b-229)<=5)tickCyan++;if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)iconOrange++;if(Math.abs(r-18)<=5&&Math.abs(g-184)<=5&&Math.abs(b-102)<=5)glyphGreen++;if(Math.abs(r-253)<=5&&Math.abs(g-2)<=5&&Math.abs(b-94)<=5)glyphPink++;if(Math.abs(r-199)<=5&&Math.abs(g-7)<=5&&Math.abs(b-250)<=5)emptyViolet++;}return {pickedSrc,tickCyan,iconOrange,glyphGreen,glyphPink,emptyViolet};}finally{bitmap.close();}})()`);
  assert.equal(checklistAndUse.pickedSrc,decoyUrl);
  assert.equal(checklistAndUse.emptyViolet,0,`Expected empty href="" and display:none <symbol> not to paint pixels, got ${JSON.stringify(checklistAndUse)}`);
  assert.ok(checklistAndUse.tickCyan>=2200,`Expected checked checklist ::after tick + delayed-fade-chip (~400px) + @counter-style ▉ + :host-context(body) (~400px) + insertRule() chip (~400px) + CSS-var cyan <use> (~400px) + x="50%" (~400px) in shadow-aware export, got ${JSON.stringify(checklistAndUse)}`);
  assert.ok(checklistAndUse.iconOrange>=15800,`Expected 1005 light-DOM <symbol> <use> icons (~16080px) to export, got ${JSON.stringify(checklistAndUse)}`);
  assert.ok(checklistAndUse.glyphGreen>=350,`Expected shadow CSS-var green <use> (~400px) to export independently of light-DOM icons, got ${JSON.stringify(checklistAndUse)}`);
  assert.ok(checklistAndUse.glyphPink>=350,`Expected :host-context(svg) shadow <use> (~400px) to export with SVG ancestry intact, got ${JSON.stringify(checklistAndUse)}`);
  const waapiOnlyHtml=baseHtml
   .replace('</head>','<style>.root-lit::after{content:":root";font:900 16px/1 monospace;color:rgb(13,241,151)}</style></head>')
   .replace('</main>','<span class="root-lit"></span><picture><source media="(scripting: enabled)" srcset="'+dataUrl+'"><img src="'+decoyUrl+'" alt="light scripting pic"></picture><div id="waapi-box" style="width:12px;height:12px;background:rgb(0,0,0)"></div></main>');
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('waapi-paused-export',waapiOnlyHtml),width:1440,theme:'light',keyboard:false});
  const waapiRes=await pageValue(browser,`(async()=>{const anim=document.getElementById('waapi-box').animate([{backgroundColor:'rgb(253,2,94)'},{backgroundColor:'rgb(253,2,94)'}],{duration:99999,fill:'both'});anim.pause();anim.currentTime=50;const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let pink=0,decoy=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-253)<=5&&Math.abs(data[i+1]-2)<=5&&Math.abs(data[i+2]-94)<=5)pink++;if(Math.abs(data[i]-227)<=5&&Math.abs(data[i+1]-101)<=5&&Math.abs(data[i+2]-7)<=5)decoy++;}return {pink,decoy};}finally{bitmap.close();}})()`);
  assert.ok(waapiRes.pink>=500,`Expected paused element.animate() effect (~576px) to survive PNG export without shadow DOM, got ${JSON.stringify(waapiRes)}`);
  assert.equal(waapiRes.decoy,0,`Expected <source media="(scripting: enabled)"> to beat fallback decoy in PNG export, got ${JSON.stringify(waapiRes)}`);
  const shadowScriptingPicHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,`<div><template shadowrootmode="open"><picture><source media="(scripting: enabled)" srcset="${dataUrl}"><img src="${decoyUrl}" alt="Magenta swatch"></picture></template></div>`);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('shadow-scripting-pic-export',shadowScriptingPicHtml),width:1440,theme:'light',keyboard:false});
  const shadowScriptingPic=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let swatch=0,decoy=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-250)<=3&&Math.abs(data[i+1]-13)<=3&&Math.abs(data[i+2]-191)<=3)swatch++;if(Math.abs(data[i]-227)<=3&&Math.abs(data[i+1]-101)<=3&&Math.abs(data[i+2]-7)<=3)decoy++;}return {swatch,decoy};}finally{bitmap.close();}})()`);
  assert.ok(shadowScriptingPic.swatch>=500&&shadowScriptingPic.decoy===0,`Expected open-shadow <source media="(scripting: enabled)"> to export magenta swatch with 0 decoy pixels, got ${JSON.stringify(shadowScriptingPic)}`);
  const progressWithShadowHtml=baseHtml
   .replace('</head>','<style>@counter-style ranks{system:cyclic;symbols:"▉";suffix:" "}@supports (not (display: block)){@counter-style ranks{system:cyclic;symbols:"";suffix:""}}.ranks-list{list-style-type:ranks;padding-left:60px;margin:0;color:rgb(227,101,7);font:900 24px/1 sans-serif}.prog-cq{container-type:inline-size;width:100px}progress.light-prog{-webkit-appearance:none;appearance:none;width:100px;height:15px}progress.light-prog::-webkit-progress-bar{background:rgb(80,80,80)}progress.light-prog.pa.pb::-webkit-progress-value{background:rgb(13,241,151)}progress.light-prog:is(.pa,.pb)::-webkit-progress-value{background:rgb(253,2,94)}@container (min-width: 900px){progress.light-prog.pa.pb::-webkit-progress-value{background:rgb(253,2,94)}}</style></head>')
   .replace('</main>','<div><template shadowrootmode="open"><style>@counter-style ranks{system:cyclic;symbols:"";suffix:""}progress.sr-prog{-webkit-appearance:none;appearance:none;width:100px;height:15px}progress.sr-prog::-webkit-progress-bar{background:rgb(80,80,80)}progress.sr-prog::-webkit-progress-value{background:rgb(80,80,80)}@scope (.scoped) to (.scope-stop){progress.sr-prog::-webkit-progress-value{background:rgb(3,211,229)}}</style><div class="scoped"><progress class="sr-prog" value="1" max="2"></progress><div class="scope-stop"><progress class="sr-prog" value="1" max="2"></progress></div></div><progress class="sr-prog" value="1" max="2"></progress></template></div><ol class="ranks-list"><li>Item</li></ol><div class="prog-cq"><progress class="light-prog pa pb" value="1" max="2"></progress></div></main>');
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('progress-with-shadow-export',progressWithShadowHtml),width:1440,theme:'light',keyboard:false});
  const progExport=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,pink=0,cyan=0,ranksOrange=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;if(Math.abs(data[i]-253)<=5&&Math.abs(data[i+1]-2)<=5&&Math.abs(data[i+2]-94)<=5)pink++;if(Math.abs(data[i]-3)<=5&&Math.abs(data[i+1]-211)<=5&&Math.abs(data[i+2]-229)<=5)cyan++;if(Math.abs(data[i]-227)<=5&&Math.abs(data[i+1]-101)<=5&&Math.abs(data[i+2]-7)<=5)ranksOrange++;}return {mint,pink,cyan,ranksOrange};}finally{bitmap.close();}})()`);
  assert.ok(progExport.mint>=2500&&progExport.mint<=3500&&progExport.pink===0&&progExport.cyan>=2500&&progExport.cyan<=3500&&progExport.ranksOrange>=200,`Expected 100px-container light-DOM <progress> fill (~3000px mint, 0 pink), @scope (.scoped) to (.scope-stop) shadow <progress> fill (exactly 1 of 3 bars = ~3000px cyan), and outer @counter-style ranks marker (orange >= 200px), got ${JSON.stringify(progExport)}`);
  const twoNestedRects=Array.from({length:1000},(_,i)=>`<rect x="${(i%25)*2}" y="${Math.floor(i/25)*2}" width="2" height="2" fill="rgb(13,241,151)"/>`).join('');
  const twoNested1000Html=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="60" height="90"><defs><g id="tile-1k">${twoNestedRects}</g><g id="pair-1k"><use href="#tile-1k"/><use href="#tile-1k" y="4"/></g></defs><use href="#pair-1k"/></svg></template></div></main>`);
  assert.equal(checkExplainerHtml(twoNested1000Html).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('two-nested-1k-rects-export',twoNested1000Html),width:1440,theme:'light',keyboard:false});
  const twoNested1000Export=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;}return {mint};}finally{bitmap.close();}})()`);
  assert.ok(twoNested1000Export.mint>=2000,`Expected open-shadow SVG with 2 nested <use> refs to 1,000 rects to export cleanly, got ${JSON.stringify(twoNested1000Export)}`);
  const dagDefs=Array.from({length:5},(_,i)=>`<g id="dag-${i}">${`<use href="#dag-${i+1}"/>`.repeat(5)}</g>`).join('')+'<rect id="dag-5" width="2" height="2"/>';
  const dagHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="10" height="10"><defs>${dagDefs}</defs><use href="#dag-0"/></svg></template></div></main>`);
  const dagCheck=checkExplainerHtml(dagHtml);
  assert.equal(dagCheck.ok,false);
  assert.ok(dagCheck.diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('dag-use-limit-export',dagHtml),width:1440,theme:'light',keyboard:false});
  const dagErr=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(()=>'ok',e=>String(e&&e.message||e))`);
  assert.match(dagErr,/Export SVG use limit exceeded/);
  const light501RedHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><span>ok</span></template></div><svg width="10" height="10"><defs><g id="g99">${'<rect width="1" height="1"/>'.repeat(99)}</g></defs>${'<use fill="red" href="#g99"/>'.repeat(501)}</svg></main>`);
  assert.ok(checkExplainerHtml(light501RedHtml).diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('light-501-g99-export',light501RedHtml),width:1440,theme:'light',keyboard:false});
  const light501Err=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(()=>'ok',e=>String(e&&e.message||e))`);
  assert.match(light501Err,/Export SVG use limit exceeded/);
  const omittedSym501Html=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><span>sr</span></template></div><div class="interactive"><svg width="10" height="10"><symbol id="omitted-sym99">${'<rect width="4" height="4" fill="rgb(253,2,94)"/>'.repeat(99)}</symbol></svg></div><svg width="10" height="10">${'<use href="#omitted-sym99"/>'.repeat(501)}</svg></main>`);
  const omittedSymReceipt=checkExplainerHtml(omittedSym501Html);
  assert.equal(omittedSymReceipt.ok,false);
  assert.ok(omittedSymReceipt.diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('omitted-sym-501-export',omittedSym501Html),width:1440,theme:'light',keyboard:false});
  const omittedSymErr=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(()=>'ok',e=>String(e&&e.message||e))`);
  assert.match(omittedSymErr,/Export SVG use limit exceeded/);
  const omittedCssPaintHtml=baseHtml
   .replace('</head>','<style>.root-lit::after{content:":root";font:900 20px/1 monospace;color:rgb(250,190,10)}.paint-group::before{content:"";position:fixed;left:0;top:0;width:80px;height:80px;background:rgb(227,101,7)}.paint-group stop{stop-color:rgb(13,241,151)}#board pattern rect{fill:rgb(3,211,229)}.css-omitted-swatch{fill:url(#omitted-paint)}.css-omitted-pat{fill:url(#omitted-pat)}</style></head>')
   .replace('</main>','<span class="root-lit"></span><div class="interactive paint-group"><svg width="0" height="0"><defs><linearGradient id="omitted-paint"><stop offset="0%"/><stop offset="100%"/></linearGradient><pattern id="omitted-pat" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4"/></pattern></defs></svg></div><svg width="44" height="20"><rect class="css-omitted-swatch" width="20" height="20"/><rect class="css-omitted-pat" x="24" width="20" height="20"/></svg></main>');
  assert.equal(checkExplainerHtml(omittedCssPaintHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('omitted-css-paint-export',omittedCssPaintHtml),width:1440,theme:'light',keyboard:false});
  const omittedPaintRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,gold=0,decoy=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;if(Math.abs(data[i]-3)<=5&&Math.abs(data[i+1]-211)<=5&&Math.abs(data[i+2]-229)<=5)cyan++;if(Math.abs(data[i]-250)<=8&&Math.abs(data[i+1]-190)<=8&&Math.abs(data[i+2]-10)<=8)gold++;if(Math.abs(data[i]-227)<=5&&Math.abs(data[i+1]-101)<=5&&Math.abs(data[i+2]-7)<=5)decoy++;}return {mint,cyan,gold,decoy};}finally{bitmap.close();}})()`);
  assert.ok(omittedPaintRes.mint>=1400&&omittedPaintRes.cyan>=1400&&omittedPaintRes.gold>=80&&omittedPaintRes.gold<=1100&&omittedPaintRes.decoy===0,`Expected .paint-group stop, #board pattern rect, and literal content:":root" (~5 chars, not [data-archify-artifact]) to export cleanly, got ${JSON.stringify(omittedPaintRes)}`);
  const omittedShadowPaintHtml=omittedCssPaintHtml.replace('</main>','<div><template shadowrootmode="open"><span>ok</span></template></div></main>');
  assert.equal(checkExplainerHtml(omittedShadowPaintHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('omitted-shadow-paint-export',omittedShadowPaintHtml),width:1440,theme:'light',keyboard:false});
  const omittedShadowPaintRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,decoy=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;if(Math.abs(data[i]-3)<=5&&Math.abs(data[i+1]-211)<=5&&Math.abs(data[i+2]-229)<=5)cyan++;if(Math.abs(data[i]-227)<=5&&Math.abs(data[i+1]-101)<=5&&Math.abs(data[i+2]-7)<=5)decoy++;}return {mint,cyan,decoy};}finally{bitmap.close();}})()`);
  assert.ok(omittedShadowPaintRes.mint>=1400&&omittedShadowPaintRes.cyan>=1400&&omittedShadowPaintRes.decoy===0,`Expected .paint-group stop and #board pattern rect to survive shadow-mode inlineAll export, got ${JSON.stringify(omittedShadowPaintRes)}`);
  const strictVh813Html=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,`<picture><source media="(height < 100vh)" srcset="${decoyUrl}"><img id="vh813-img" src="${dataUrl}" alt="Magenta swatch"></picture>`);
  assert.ok(checkExplainerHtml(strictVh813Html).diagnostics.some(d=>d.code==='explainer/asset-content'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('strict-vh-813-export',strictVh813Html),width:1440,theme:'light',keyboard:false});
  await browser.cdp.send('Emulation.setDeviceMetricsOverride',{width:1440,height:813,deviceScaleFactor:1,mobile:false},await browser.sessionPromise);
  await pageValue(browser,`new Promise(r=>setTimeout(r,40))`);
  const vh813State=await pageValue(browser,`({matches:window.matchMedia('(height < 100vh)').matches,currentSrc:document.getElementById('vh813-img').currentSrc})`);
  assert.equal(vh813State.currentSrc,vh813State.matches?decoyUrl:dataUrl);
  const fracBoundaryHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,`<picture><source media="(min-width:800px) and (max-width:799.99px)" srcset="${decoyUrl}"><img id="frac-800-img" src="${dataUrl}" alt="Magenta swatch"></picture>`);
  assert.ok(checkExplainerHtml(fracBoundaryHtml).diagnostics.some(d=>d.code==='explainer/asset-content'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('frac-boundary-800-export',fracBoundaryHtml),width:800,theme:'light',keyboard:false});
  const frac800State=await pageValue(browser,`({matches:window.matchMedia('(min-width:800px) and (max-width:799.99px)').matches,currentSrc:document.getElementById('frac-800-img').currentSrc})`);
  assert.equal(frac800State.currentSrc,frac800State.matches?decoyUrl:dataUrl);
  assert.ok([dataUrl,decoyUrl].includes(frac800State.currentSrc));
  const depth17Defs=Array.from({length:16},(_,i)=>`<g id="d17-${i}"><use href="#d17-${i+1}"/></g>`).join('')+'<rect id="d17-16" width="2" height="2" fill="rgb(13,241,151)"/>';
  const depth17LightHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><span>sr</span></template></div><svg width="10" height="10"><defs>${depth17Defs}</defs><use href=" #d17-0 "/></svg></main>`);
  assert.ok(checkExplainerHtml(depth17LightHtml).diagnostics.some(d=>d.code==='explainer/svg-use-budget'&&/16 nested <use> levels/.test(d.message)));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('depth17-light-use-export',depth17LightHtml),width:1440,theme:'light',keyboard:false});
  const depth17LightErr=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(()=>'ok',e=>String(e&&e.message||e))`);
  assert.match(depth17LightErr,/Export SVG use limit exceeded/);
  const pureLight501UnexpandedHtml=baseHtml.replace('</main>',`<svg width="10" height="10"><defs><g id="pure-g100">${'<rect width="1" height="1" fill="rgb(13,241,151)"/>'.repeat(100)}</g></defs>${'<use href="#pure-g100"/>'.repeat(501)}</svg></main>`);
  assert.equal(checkExplainerHtml(pureLight501UnexpandedHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('pure-light-501-unexpanded-export',pureLight501UnexpandedHtml),width:1440,theme:'light',keyboard:false});
  const pureLight501Size=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(b=>b.size)`);
  assert.ok(pureLight501Size>100,`Expected pure light-DOM 501 <use> without shadow/animation to export intact, got size=${pureLight501Size}`);
  const depth17ShadowHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="10" height="10"><defs>${depth17Defs}</defs><use href=" #d17-0 "/></svg></template></div></main>`);
  assert.ok(checkExplainerHtml(depth17ShadowHtml).diagnostics.some(d=>d.code==='explainer/svg-use-budget'&&/16 nested <use> levels/.test(d.message)));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('depth17-shadow-use-export',depth17ShadowHtml),width:1440,theme:'light',keyboard:false});
  const depth17ShadowErr=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(()=>'ok',e=>String(e&&e.message||e))`);
  assert.match(depth17ShadowErr,/Export SVG use limit exceeded/);
  // A customizable select renders its button only when it is the first child element.
  const selfAncAndSelectedContentHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="60" height="20"><defs><linearGradient id="paint%20one"><stop offset="0%" stop-color="rgb(253,2,94)"/><stop offset="100%" stop-color="rgb(253,2,94)"/></linearGradient><linearGradient id="paint-ref" href="#paint%2520one"/></defs><g id="self-g"><rect width="10" height="10" fill="rgb(13,241,151)"/><use x="20" href="#self-g" fill="rgb(227,101,7)"/></g><rect x="40" width="10" height="10" fill="url(#paint-ref)"/></svg></template></div><select id="swatch-select" aria-label="Swatch" style="appearance:base-select"><button><selectedcontent></selectedcontent></button><option selected>Plain</option><option><span style="display:inline-block;width:10px;height:10px;background:rgb(3,211,229)"></span>Cyan</option></select></main>`);
  assert.equal(checkExplainerHtml(selfAncAndSelectedContentHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('self-anc-selectedcontent-export',selfAncAndSelectedContentHtml),width:1440,theme:'light',keyboard:false});
  const liveSwatchSize=await pageValue(browser,`(()=>{
    const select=document.getElementById('swatch-select');
    select.selectedIndex=1;
    const rect=select.querySelector('selectedcontent span')?.getBoundingClientRect();
    return rect ? [rect.width,rect.height] : null;
  })()`);
  assert.deepEqual(liveSwatchSize,[10,10],'Expected the current option swatch to be visible in the closed select before export');
  const selfAncRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,pink=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;if(Math.abs(data[i]-3)<=5&&Math.abs(data[i+1]-211)<=5&&Math.abs(data[i+2]-229)<=5)cyan++;if(Math.abs(data[i]-253)<=5&&Math.abs(data[i+1]-2)<=5&&Math.abs(data[i+2]-94)<=5)pink++;}return {mint,cyan,pink};}finally{bitmap.close();}})()`);
  assert.ok(selfAncRes.mint>=350&&selfAncRes.mint<=450&&selfAncRes.pink>=350,`Expected ancestor-referencing <use> not to duplicate (~400px mint) and percent-encoded shadow gradient ID to re-encode cleanly (~400px pink), got ${JSON.stringify(selfAncRes)}`);
  assert.ok(selfAncRes.cyan>=350&&selfAncRes.cyan<=500,`Expected <selectedcontent> to export one swatch from the current option (~400px), got ${JSON.stringify(selfAncRes)}`);
  const linkedScriptingAndDeepUseHtml=baseHtml
   .replace('</head>',`<link rel="stylesheet" href="data:text/css,${encodeURIComponent('@media (scripting: enabled){.linked-scr-box{background:rgb(13,241,151)!important}}')}"></head>`)
   .replace('</main>',`<div class="linked-scr-box" style="width:16px;height:16px;background:rgb(227,101,7)"></div><div><template shadowrootmode="open"><svg width="16" height="16"><defs><g id="deep-g">${'<g>'.repeat(600)}<rect width="12" height="12" fill="rgb(3,211,229)"/>${'</g>'.repeat(600)}</g></defs><use href="#deep-g"/></svg></template></div></main>`);
  assert.equal(checkExplainerHtml(linkedScriptingAndDeepUseHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('linked-scripting-deep-use-export',linkedScriptingAndDeepUseHtml),width:1440,theme:'light',keyboard:false});
  const linkedDeepRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,decoy=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;if(Math.abs(data[i]-3)<=5&&Math.abs(data[i+1]-211)<=5&&Math.abs(data[i+2]-229)<=5)cyan++;if(Math.abs(data[i]-227)<=5&&Math.abs(data[i+1]-101)<=5&&Math.abs(data[i+2]-7)<=5)decoy++;}return {mint,cyan,decoy};}finally{bitmap.close();}})()`);
  assert.ok(linkedDeepRes.mint>=900&&linkedDeepRes.cyan>=500&&linkedDeepRes.decoy===0,`Expected linked data:text/css (scripting: enabled) rule and 600-deep SVG <use> subtree to export cleanly, got ${JSON.stringify(linkedDeepRes)}`);
  const aliasUse1001ShadowHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="10" height="10"><defs><rect id="leaf-r" width="2" height="2"/><use id="alias-u" href="#leaf-r"/></defs>${'<use href="#alias-u"/>'.repeat(1001)}</svg></template></div></main>`);
  assert.ok(checkExplainerHtml(aliasUse1001ShadowHtml).diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('alias-use-1001-shadow-export',aliasUse1001ShadowHtml),width:1440,theme:'light',keyboard:false});
  const aliasUse1001Err=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(()=>'ok',e=>String(e&&e.message||e))`);
  assert.match(aliasUse1001Err,/Export SVG use limit exceeded/);
  const noscriptAndFormsShadowHtml=baseHtml
   .replace('</head>',`<style>@import url("data:text/css,${encodeURIComponent('@counter-style imported-box{system:cyclic;symbols:"▉";suffix:" "}')}");.imp-list{list-style-type:imported-box;padding-left:60px;margin:0;color:rgb(250,190,10);font:900 24px/1 sans-serif}</style></head>`)
   .replace('</main>',`<ol class="imp-list"><li>Imp</li></ol><input id="light-indet" type="checkbox" style="width:24px;height:24px;accent-color:rgb(13,241,151)"><input id="def-submit" type="submit" style="-webkit-appearance:none;appearance:none;font:900 18px/1 monospace;color:rgb(3,211,229);background:rgb(255,255,255);border:0;padding:0"><div id="form-sr-host"><template shadowrootmode="open"><noscript><div style="width:80px;height:40px;background:rgb(227,101,7)">NoJS</div></noscript><input id="sr-in" type="text" value="" style="width:120px;height:26px;font:900 18px/1 monospace;color:rgb(13,241,151);background:rgb(255,255,255);border:0;padding:0"><textarea id="sr-ta" style="width:120px;height:26px;font:900 18px/1 monospace;color:rgb(3,211,229);background:rgb(255,255,255);border:0;padding:0"></textarea><select id="sr-sel" style="-webkit-appearance:none;appearance:none;width:120px;height:26px;font:900 18px/1 monospace;color:rgb(253,2,94);background:rgb(255,255,255);border:0;padding:0"><option value="a" selected>   </option><option value="b">▉▉▉▉</option></select></template></div><noscript><div style="width:80px;height:40px;background:rgb(227,101,7)">OuterNoJS</div></noscript></main>`);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('noscript-forms-shadow-export',noscriptAndFormsShadowHtml),width:1440,theme:'light',keyboard:false});
  const formExport=await pageValue(browser,`(async()=>{document.getElementById('light-indet').indeterminate=true;const sr=document.getElementById('form-sr-host').shadowRoot;const noJsH=sr.querySelector('noscript').getBoundingClientRect().height;sr.getElementById('sr-in').value='▉▉▉▉';sr.getElementById('sr-ta').value='▉▉▉▉';sr.getElementById('sr-sel').value='b';const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let decoy=0,mint=0,cyan=0,pink=0,gold=0,dashDark=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)decoy++;if(Math.abs(r-13)<=8&&Math.abs(g-241)<=8&&Math.abs(b-151)<=8)mint++;if(Math.abs(r-3)<=8&&Math.abs(g-211)<=8&&Math.abs(b-229)<=8)cyan++;if(Math.abs(r-253)<=8&&Math.abs(g-2)<=8&&Math.abs(b-94)<=8)pink++;if(Math.abs(r-250)<=8&&Math.abs(g-190)<=8&&Math.abs(b-10)<=8)gold++;if(Math.abs(r-18)<=6&&Math.abs(g-18)<=6&&Math.abs(b-18)<=6)dashDark++;}return {noJsH,decoy,mint,cyan,pink,gold,dashDark};}finally{bitmap.close();}})()`);
  assert.equal(formExport.noJsH,0);
  assert.equal(formExport.decoy,0,`Expected <noscript> inside shadow and light DOM not to paint on export, got ${JSON.stringify(formExport)}`);
  assert.ok(formExport.mint>=900&&formExport.cyan>=250&&formExport.pink>=200&&formExport.gold>=200&&formExport.dashDark>=20,`Expected indeterminate checkbox + default submit label + imported @counter-style + edited shadow controls to render in exported PNG, got ${JSON.stringify(formExport)}`);
  const spacer501Html=baseHtml.replace('<div class="board">',`<div class="board"><div class="board-spacer"><svg width="10" height="10"><defs><g id="sp-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="#sp-g100"/>'.repeat(501)}</svg></div>`).replace('</main>','<div><template shadowrootmode="open"><span>sr</span></template></div></main>');
  assert.ok(checkExplainerHtml(spacer501Html).diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('spacer-501-export',spacer501Html),width:1440,theme:'light',keyboard:false});
  const spacerErr=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(()=>'ok',e=>String(e&&e.message||e))`);
  assert.match(spacerErr,/Export SVG use limit exceeded/);
  const envResPicHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,`<picture><source media="(min-resolution: calc(env(unknown-pixel-density, 10dppx) + 0dppx))" srcset="${dataUrl}"><img id="env-res-img" src="${decoyUrl}" alt="Magenta swatch"></picture>`);
  const envResCheck=checkExplainerHtml(envResPicHtml);
  assert.equal(envResCheck.ok,false);
  assert.ok(envResCheck.diagnostics.some(d=>d.code==='explainer/asset-content'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('env-res-pic-export',envResPicHtml),width:1440,theme:'light',keyboard:false});
  const envResCurrentSrc=await pageValue(browser,`document.getElementById('env-res-img').currentSrc`);
  assert.equal(envResCurrentSrc,decoyUrl,'Expected Chromium at 1dppx to display fallback image when env() fallback is 10dppx');
  const altSheetSlottedPlaceholderAndNonSvgUseHtml=baseHtml
   .replace('</head>',`<link rel="alternate stylesheet" title="High contrast" href="data:text/css,${encodeURIComponent('.alt-hc-box{background:rgb(227,101,7)!important}')}"></head>`)
   .replace('</main>',`<div class="alt-hc-box" style="width:16px;height:16px;background:rgb(13,241,151)"></div><input id="hidden-indet-cb" type="checkbox" style="display:none;width:24px;height:24px;accent-color:rgb(227,101,7)"><div><template shadowrootmode="open"><style>::slotted(input)::placeholder{color:rgb(253,2,94);opacity:1}.url-lit::before{content:"url(#logo)";font:900 18px/1 monospace;color:rgb(3,211,229)}</style><svg id="logo" width="4" height="4"><rect width="4" height="4" fill="rgb(13,241,151)"/></svg><div id="sr-url-lit" class="url-lit"></div><slot></slot></template><input type="text" placeholder="▉▉▉▉" style="-webkit-appearance:none;appearance:none;width:120px;height:28px;font:900 20px/1 monospace;background:rgb(255,255,255);border:0;padding:0"></div><div id="html-non-svg-target">${'<span>p</span>'.repeat(100)}</div><svg width="10" height="10">${'<use href="#html-non-svg-target"/>'.repeat(600)}</svg></main>`);
  assert.equal(checkExplainerHtml(altSheetSlottedPlaceholderAndNonSvgUseHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('alt-sheet-slotted-ph-nonsvg-use-export',altSheetSlottedPlaceholderAndNonSvgUseHtml),width:1440,theme:'light',keyboard:false});
  const altSlottedRes=await pageValue(browser,String.raw`(async()=>{
   document.getElementById('hidden-indet-cb').indeterminate=true;
   const serialize=XMLSerializer.prototype.serializeToString;
   let hasLiteral=false;
   XMLSerializer.prototype.serializeToString=function(node){
    hasLiteral=[...node.querySelectorAll('style')].some(style=>
     /(?:^|[;{])\s*content\s*:\s*(["'])url\(#logo\)\1\s*(?:!important\s*)?[;}]/.test(style.textContent));
    return serialize.call(this,node);
   };
   try{
    const bitmap=await createImageBitmap(await window.ArchifyExplainer.pageImage());
    try{
     const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
     const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
     const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
     let mint=0,pink=0,cyan=0,decoy=0;
     for(let i=0;i<data.length;i+=4){
      const r=data[i],g=data[i+1],b=data[i+2];
      if(Math.abs(r-13)<=5&&Math.abs(g-241)<=5&&Math.abs(b-151)<=5)mint++;
      if(Math.abs(r-253)<=8&&Math.abs(g-2)<=8&&Math.abs(b-94)<=8)pink++;
      if(Math.abs(r-3)<=8&&Math.abs(g-211)<=8&&Math.abs(b-229)<=8)cyan++;
      if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)decoy++;
     }
     return {mint,pink,cyan,decoy,hasLiteral};
    }finally{bitmap.close();}
   }finally{XMLSerializer.prototype.serializeToString=serialize;}
  })()`);
  assert.equal(altSlottedRes.decoy,0,`Expected unselected alternate stylesheet and display:none indeterminate checkbox not to paint on export, got ${JSON.stringify(altSlottedRes)}`);
  assert.ok(altSlottedRes.hasLiteral,'Expected exported CSS to keep the literal content: "url(#logo)".');
  assert.ok(altSlottedRes.mint>=900&&altSlottedRes.pink>=200&&altSlottedRes.cyan>=100,`Expected the default box, slotted placeholder, and literal pseudo-element content to paint, got ${JSON.stringify(altSlottedRes)}`);
  const typedCalcPicHtml=baseHtml.replace(`<img src="${dataUrl}" alt="Magenta swatch">`,`<picture><source media="(min-width: calc(100px / 1px * 1px))" srcset="${decoyUrl}"><img id="typed-calc-img" src="${dataUrl}" alt="Magenta swatch"></picture>`);
  assert.ok(checkExplainerHtml(typedCalcPicHtml).diagnostics.some(d=>d.code==='explainer/asset-content'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('typed-calc-pic-export',typedCalcPicHtml),width:1440,theme:'light',keyboard:false});
  const typedCalcState=await pageValue(browser,`({matches:window.matchMedia('(min-width: calc(100px / 1px * 1px))').matches,currentSrc:document.getElementById('typed-calc-img').currentSrc})`);
  assert.equal(typedCalcState.currentSrc,typedCalcState.matches?decoyUrl:dataUrl);
  const dynamicHugeSymbolShadowHtml=baseHtml.replace('</main>',`<div id="huge-sym-host"><template shadowrootmode="open"><svg width="10" height="10"><defs><symbol id="dyn-huge-sym"></symbol></defs><use href="#dyn-huge-sym"/></svg></template></div></main>`);
  assert.equal(checkExplainerHtml(dynamicHugeSymbolShadowHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('dyn-huge-symbol-shadow-export',dynamicHugeSymbolShadowHtml),width:1440,theme:'light',keyboard:false});
  const dynHugeErr=await pageValue(browser,`(async()=>{const sym=document.getElementById('huge-sym-host').shadowRoot.getElementById('dyn-huge-sym');const frag=document.createDocumentFragment();for(let i=0;i<50005;i++)frag.append(document.createElementNS('http://www.w3.org/2000/svg','rect'));sym.append(frag);let iframes=0;const origCreate=Document.prototype.createElement;Document.prototype.createElement=function(tag,...rest){if(String(tag).toLowerCase()==='iframe')iframes++;return origCreate.call(this,tag,...rest);};try{await window.ArchifyExplainer.pageImage();return {err:'ok',iframes};}catch(e){return {err:String(e&&e.message||e),iframes};}finally{Document.prototype.createElement=origCreate;}})()`);
  assert.match(dynHugeErr.err,/Export SVG use limit exceeded/);
  assert.equal(dynHugeErr.iframes,0,`Expected <use> expansion budget preflight to reject before creating any staging or probe iframe, got ${dynHugeErr.iframes} iframes`);
  const omittedSlottedFallbackOverBudgetHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><slot><svg width="10" height="10"><defs><g id="fb-g100">${'<rect width="1" height="1"/>'.repeat(100)}</g></defs>${'<use href="#fb-g100"/>'.repeat(501)}</svg></slot></template><button class="interactive">Toggle</button></div></main>`);
  assert.ok(checkExplainerHtml(omittedSlottedFallbackOverBudgetHtml).diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('omitted-slotted-fallback-budget',omittedSlottedFallbackOverBudgetHtml),width:1440,theme:'light',keyboard:false});
  const omittedSlotFbRes=await pageValue(browser,`(async()=>{let iframes=0;const orig=Document.prototype.createElement;Document.prototype.createElement=function(tag,...r){if(String(tag).toLowerCase()==='iframe')iframes++;return orig.call(this,tag,...r);};try{await window.ArchifyExplainer.pageImage();return {err:'ok',iframes};}catch(e){return {err:String(e&&e.message||e),iframes};}finally{Document.prototype.createElement=orig;}})()`);
  assert.match(omittedSlotFbRes.err,/Export SVG use limit exceeded/);
  assert.equal(omittedSlotFbRes.iframes,0,`Expected slot fallback activated by omitting .interactive child to fail preflight with 0 iframes, got ${omittedSlotFbRes.iframes}`);
  const narrowOnlyAnimWideTableHtml=baseHtml
   .replace('</head>','<style>@keyframes narrowHide{from{opacity:0}to{opacity:0}}@media (max-width: 900px){.narrow-anim-chip{animation:narrowHide 10s both}}</style></head>')
   .replace('</main>','<div><template shadowrootmode="open"><span>sr</span></template></div><div class="narrow-anim-chip" style="width:16px;height:16px;background:rgb(13,241,151)"></div><div class="table-scroll" style="width:200px;overflow-x:auto"><table style="width:1400px"><tr><td>Wide</td></tr></table></div></main>');
  assert.equal(checkExplainerHtml(narrowOnlyAnimWideTableHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('narrow-anim-wide-table-export',narrowOnlyAnimWideTableHtml),width:700,theme:'light',keyboard:false});
  await browser.cdp.send('Emulation.setEmulatedMedia',{media:'screen',features:[{name:'prefers-color-scheme',value:'light'},{name:'prefers-reduced-motion',value:'no-preference'}]},await browser.sessionPromise);
  const narrowAnimRes=await pageValue(browser,`(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const chip=document.querySelector('.narrow-anim-chip'),liveOpacity=Number(getComputedStyle(chip).opacity),liveAnimCount=chip.getAnimations().length;const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;}return {liveOpacity,liveAnimCount,mint};}finally{bitmap.close();}})()`);
  assert.equal(narrowAnimRes.liveAnimCount,1,`Expected active narrow CSSAnimation on live 700px page with motion enabled, got ${JSON.stringify(narrowAnimRes)}`);
  assert.equal(narrowAnimRes.liveOpacity,0,`Expected .narrow-anim-chip to be hidden by active animation at 700px before export, got ${JSON.stringify(narrowAnimRes)}`);
  assert.ok(narrowAnimRes.mint>=900,`Expected narrow-only CSS animation not to be recreated when wide table expands export past 900px, got ${JSON.stringify(narrowAnimRes)}`);
  const postRefinePicAndHostScrollbarHtml=baseHtml
   .replace('</head>','<style>.grow-tbl{width:300px}@media (min-width: 1500px){.grow-tbl{width:1900px}}</style></head>')
   .replace(`<img src="${dataUrl}" alt="Magenta swatch">`,`<div style="width:60px;height:60px;overflow-y:scroll"><template shadowrootmode="open"><style>div::-webkit-scrollbar{width:16px}div::-webkit-scrollbar-thumb,div::-webkit-scrollbar-track{background:rgb(227,101,7)}</style><div style="height:200px">tall</div></template></div><div><template shadowrootmode="open"><picture><source media="(min-width: 1750px)" srcset="${dataUrl} 1x"><img src="${dataUrl}" srcset="${dataUrl} 4x" alt="Magenta swatch"></picture></template></div><div class="table-scroll" style="width:200px;overflow-x:auto"><table class="grow-tbl"><tr><td>Wide</td></tr></table></div>`);
  assert.equal(checkExplainerHtml(postRefinePicAndHostScrollbarHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('post-refine-pic-host-sb-export',postRefinePicAndHostScrollbarHtml),width:1440,theme:'light',keyboard:false});
  const postRefineRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let magenta=0,decoy=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-250)<=8&&Math.abs(g-13)<=8&&Math.abs(b-191)<=8)magenta++;if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)decoy++;}return {magenta,decoy};}finally{bitmap.close();}})()`);
  assert.equal(postRefineRes.decoy,0,`Expected shadow div::-webkit-scrollbar rule not to match scrollable div shadow host, got ${JSON.stringify(postRefineRes)}`);
  assert.ok(postRefineRes.magenta>=400,`Expected <picture> inside shadow root to settle on 1x (12x12 -> ~576px at 2x DPR, not 4x 3x3 -> ~36px) after refineFrameTables widens past 1750px, got ${JSON.stringify(postRefineRes)}`);
  const inkscapeSymAndInteractiveUseHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="16" height="16"><defs><symbol id="ink-sym" inkscape:label="Layer 1" viewBox="0 0 16 16"><rect width="16" height="16" fill="rgb(13,241,151)"/></symbol></defs><use width="16" height="16" href="#ink-sym"/></svg></template></div><svg width="10" height="10"><defs><symbol id="light-ret-sym"><rect width="2" height="2" fill="rgb(3,211,229)"/><g class="interactive">${'<rect width="1" height="1"/>'.repeat(120)}</g></symbol></defs>${'<use href="#light-ret-sym"/>'.repeat(501)}</svg></main>`);
  assert.equal(checkExplainerHtml(inkscapeSymAndInteractiveUseHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('inkscape-sym-interactive-use-export',inkscapeSymAndInteractiveUseHtml),width:1440,theme:'light',keyboard:false});
  const inkSymRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;}return mint;}finally{bitmap.close();}})()`);
  assert.ok(inkSymRes>=900,`Expected symbol with inkscape:label attribute and retained <use> omitting .interactive children to export cleanly, got ${inkSymRes} mint px`);
  const scaledIndetCheckboxHtml=baseHtml.replace('</main>',`<div style="padding:24px"><input id="scaled-indet" type="checkbox" style="width:16px;height:16px;transform:scale(2);transform-origin:top left;accent-color:rgb(253,2,94)"></div></main>`);
  assert.equal(checkExplainerHtml(scaledIndetCheckboxHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('scaled-indet-checkbox-export',scaledIndetCheckboxHtml),width:1440,theme:'light',keyboard:false});
  const scaledIndetPink=await pageValue(browser,`(async()=>{document.getElementById('scaled-indet').indeterminate=true;const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let pink=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-253)<=8&&Math.abs(data[i+1]-2)<=8&&Math.abs(data[i+2]-94)<=8)pink++;}return pink;}finally{bitmap.close();}})()`);
  assert.ok(scaledIndetPink>=2500&&scaledIndetPink<=5000,`Expected 16x16 indeterminate checkbox with scale(2) to export as 32x32 (~4,096px at 2x DPR, not double-scaled ~16,384px), got ${scaledIndetPink}`);
  const lightWideCloseStyleLinkHtml=baseHtml
   .replace('</head>',`<meta http-equiv="default-style" content="Wide"><meta http-equiv="default-style" content=""><link rel="alternate stylesheet" title="Wide" href="data:text/css,${encodeURIComponent('.close-tag-str::before{content:"</style>";color:transparent}.after-close-rule{background:rgb(13,241,151)!important}')}"></head>`)
   .replace('</main>',`<div class="close-tag-str"></div><div class="after-close-rule" style="width:16px;height:16px;background:rgb(227,101,7)"></div><div class="table-scroll" style="width:200px;overflow-x:auto"><table style="width:1900px"><tr><td>Wide</td></tr></table></div></main>`);
  assert.equal(checkExplainerHtml(lightWideCloseStyleLinkHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('light-wide-close-style-export',lightWideCloseStyleLinkHtml),width:1440,theme:'light',keyboard:false});
  const lightWideStyleRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,decoy=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-13)<=5&&Math.abs(g-241)<=5&&Math.abs(b-151)<=5)mint++;if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)decoy++;}return {mint,decoy};}finally{bitmap.close();}})()`);
  assert.equal(lightWideStyleRes.decoy,0,`Expected rule after literal "</style>" in light-DOM wide-table linked CSS to remain active, got ${JSON.stringify(lightWideStyleRes)}`);
  assert.ok(lightWideStyleRes.mint>=900,`Expected mint swatch from rule after "</style>", got ${JSON.stringify(lightWideStyleRes)}`);
  const twoShadowRadiosHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><input type="radio" name="choice" checked style="width:20px;height:20px;accent-color:rgb(253,2,94)"></template></div><div><template shadowrootmode="open"><input type="radio" name="choice" checked style="width:20px;height:20px;accent-color:rgb(3,211,229)"></template></div></main>`);
  assert.equal(checkExplainerHtml(twoShadowRadiosHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('two-shadow-radios-export',twoShadowRadiosHtml),width:1440,theme:'light',keyboard:false});
  const radioRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let pink=0,cyan=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-253)<=12&&Math.abs(g-2)<=12&&Math.abs(b-94)<=12)pink++;if(Math.abs(r-3)<=12&&Math.abs(g-211)<=12&&Math.abs(b-229)<=12)cyan++;}return {pink,cyan};}finally{bitmap.close();}})()`);
  assert.ok(radioRes.pink>=100&&radioRes.cyan>=100,`Expected both independent shadow radio groups to remain checked on export, got ${JSON.stringify(radioRes)}`);
  // Either kind of ignored descendants would add 60,000 elements if counted.
  const unresolvedShadowPaintFallbackHtml=baseHtml.replace('</main>',`<svg width="0" height="0"><defs><linearGradient id="outer-paint"><stop offset="0%" stop-color="rgb(227,101,7)"/><stop offset="100%" stop-color="rgb(227,101,7)"/></linearGradient></defs></svg><div><template shadowrootmode="open"><style>input::placeholder{color:rgb(253,2,94);opacity:1}</style><input type="text" data-placeholder-probe placeholder="url(#logo)" style="-webkit-appearance:none;appearance:none;width:140px;height:24px;font:900 16px/1 monospace;background:rgb(255,255,255);border:0;padding:0"><svg id="logo" width="36" height="16"><defs><linearGradient id="paint%20one"><stop offset="0%" stop-color="rgb(227,101,7)"/><stop offset="100%" stop-color="rgb(227,101,7)"/></linearGradient></defs><rect width="16" height="16" fill="url(#outer-paint) rgb(13,241,151)"/><rect x="20" width="16" height="16" fill="url(#paint%20one) rgb(3,211,229)"/></svg></template></div><svg width="10" height="10"><defs><rect id="leaf-1" width="1" height="1"/><g id="nested-desc-g"><use href="#leaf-1">${'<desc>d</desc>'.repeat(1000)}</use></g><g id="fo-sr-g"><foreignObject width="10" height="10"><div><template shadowrootmode="open">${'<span>s</span>'.repeat(1000)}</template><b>1</b></div></foreignObject></g></defs>${'<use href="#nested-desc-g"/>'.repeat(60)}${'<use href="#fo-sr-g"/>'.repeat(60)}</svg></main>`);
  assert.equal(checkExplainerHtml(unresolvedShadowPaintFallbackHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('unresolved-shadow-paint-fallback-export',unresolvedShadowPaintFallbackHtml),width:1440,theme:'light',keyboard:false});
  const unresPaintRes=await pageValue(browser,`(async()=>{
   const serialize=XMLSerializer.prototype.serializeToString;
   let placeholder='';
   XMLSerializer.prototype.serializeToString=function(node){
    placeholder=node.querySelector('input[data-placeholder-probe]')?.getAttribute('placeholder');
    return serialize.call(this,node);
   };
   try{
    const bitmap=await createImageBitmap(await window.ArchifyExplainer.pageImage());
    try{
     const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
     const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
     const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
     let mint=0,cyan=0,pink=0,decoy=0;
     for(let i=0;i<data.length;i+=4){
      const r=data[i],g=data[i+1],b=data[i+2];
      if(Math.abs(r-13)<=5&&Math.abs(g-241)<=5&&Math.abs(b-151)<=5)mint++;
      if(Math.abs(r-3)<=5&&Math.abs(g-211)<=5&&Math.abs(b-229)<=5)cyan++;
      if(Math.abs(r-253)<=8&&Math.abs(g-2)<=8&&Math.abs(b-94)<=8)pink++;
      if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)decoy++;
     }
     return {mint,cyan,pink,decoy,placeholder};
    }finally{bitmap.close();}
   }finally{XMLSerializer.prototype.serializeToString=serialize;}
  })()`);
  assert.equal(unresPaintRes.decoy,0,`Expected unresolved shadow url(#outer-paint) and url(#paint%20one) (against literal id="paint%20one") not to bind on export, got ${JSON.stringify(unresPaintRes)}`);
  assert.equal(unresPaintRes.placeholder,'url(#logo)','Expected the exported input to keep its literal placeholder.');
  assert.ok(unresPaintRes.mint>=900&&unresPaintRes.cyan>=900&&unresPaintRes.pink>=80,`Expected both SVG fallback colors and the placeholder to paint, got ${JSON.stringify(unresPaintRes)}`);
  const quirksAliasDescHtml=baseHtml
   .replace(/^<!doctype html>\s*/i,'')
   .replace('</head>','<style>.quirks-swatch{background:rgb(13,241,151)!important}</style></head>')
   .replace('</main>',`<div class="QUIRKS-SWATCH" style="width:16px;height:16px;background:rgb(227,101,7)"></div><div><template shadowrootmode="open"><svg width="16" height="16"><defs><rect id="leaf-cyan" width="16" height="16" fill="rgb(3,211,229)"/><use id="alias-desc" href="#leaf-cyan">${'<desc>d</desc>'.repeat(120)}</use></defs>${'<use href="#alias-desc"/>'.repeat(499)}</svg></template></div></main>`);
  assert.equal(checkExplainerHtml(quirksAliasDescHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('quirks-alias-desc-export',quirksAliasDescHtml),width:1440,theme:'light',keyboard:false});
  const quirksAliasRes=await pageValue(browser,`(async()=>{const compat=document.compatMode,blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,decoy=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-13)<=5&&Math.abs(g-241)<=5&&Math.abs(b-151)<=5)mint++;if(Math.abs(r-3)<=5&&Math.abs(g-211)<=5&&Math.abs(b-229)<=5)cyan++;if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)decoy++;}return {compat,mint,cyan,decoy};}finally{bitmap.close();}})()`);
  assert.equal(quirksAliasRes.compat,'BackCompat');
  assert.equal(quirksAliasRes.decoy,0,`Expected quirks-mode .quirks-swatch rule to match class="QUIRKS-SWATCH" in staging frame, got ${JSON.stringify(quirksAliasRes)}`);
  assert.ok(quirksAliasRes.mint>=900&&quirksAliasRes.cyan>=900,`Expected quirks-mode mint swatch and alias <use> with <desc> children to export cleanly, got ${JSON.stringify(quirksAliasRes)}`);
  const symbolLocalGradAndByteCapHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="36" height="16"><defs><symbol id="sym-grad" viewBox="0 0 16 16"><linearGradient id="local-g"><stop offset="0%" stop-color="currentColor"/><stop offset="100%" stop-color="currentColor"/></linearGradient><rect width="16" height="16" fill="url(#local-g)"/></symbol></defs><use width="16" height="16" href="#sym-grad" style="color:rgb(13,241,151)"/><use x="20" width="16" height="16" href="#sym-grad" style="color:rgb(253,2,94)"/></svg></template></div></main>`);
  assert.equal(checkExplainerHtml(symbolLocalGradAndByteCapHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('symbol-local-grad-export',symbolLocalGradAndByteCapHtml),width:1440,theme:'light',keyboard:false});
  const symLocalGradRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,pink=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(Math.abs(r-13)<=5&&Math.abs(g-241)<=5&&Math.abs(b-151)<=5)mint++;if(Math.abs(r-253)<=8&&Math.abs(g-2)<=8&&Math.abs(b-94)<=8)pink++;}return {mint,pink};}finally{bitmap.close();}})()`);
  assert.ok(symLocalGradRes.mint>=900&&symLocalGradRes.pink>=900,`Expected two <use> instances of a <symbol> with internal <linearGradient> using currentColor to keep independent colors, got ${JSON.stringify(symLocalGradRes)}`);
  const useByteOverCapHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="10" height="10"><defs><symbol id="big-img-sym"><image href="data:image/png;base64,${'A'.repeat(200000)}"/></symbol></defs>${'<use href="#big-img-sym"/>'.repeat(90)}</svg></template></div></main>`);
  assert.ok(checkExplainerHtml(useByteOverCapHtml).diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('use-byte-over-cap-export',useByteOverCapHtml),width:1440,theme:'light',keyboard:false});
  const useByteOverRes=await pageValue(browser,`(async()=>{let iframes=0;const orig=Document.prototype.createElement;Document.prototype.createElement=function(tag,...r){if(String(tag).toLowerCase()==='iframe')iframes++;return orig.call(this,tag,...r);};try{await window.ArchifyExplainer.pageImage();return {err:'ok',iframes};}catch(e){return {err:String(e&&e.message||e),iframes};}finally{Document.prototype.createElement=orig;}})()`);
  assert.match(useByteOverRes.err,/Export SVG use limit exceeded/);
  assert.equal(useByteOverRes.iframes,0,`Expected <use> byte budget preflight to reject with 0 iframes, got ${useByteOverRes.iframes}`);
  const symbolHugeCommentAndLightUseHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="16" height="16"><defs><symbol id="sym-big-cmt" viewBox="0 0 16 16"><!--${'c'.repeat(250000)}--><rect width="16" height="16" fill="rgb(13,241,151)"/></symbol></defs>${'<use width="16" height="16" href="#sym-big-cmt"/>'.repeat(90)}</svg></template></div></main>`);
  assert.equal(checkExplainerHtml(symbolHugeCommentAndLightUseHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('symbol-huge-cmt-export',symbolHugeCommentAndLightUseHtml),width:1440,theme:'light',keyboard:false});
  const symCmtRes=await pageValue(browser,`(async()=>{let lastXmlLen=0;const origSer=XMLSerializer.prototype.serializeToString;XMLSerializer.prototype.serializeToString=function(...a){const s=origSer.apply(this,a);lastXmlLen=s.length;return s;};try{const blob=await window.ArchifyExplainer.pageImage();return {size:blob.size,lastXmlLen};}finally{XMLSerializer.prototype.serializeToString=origSer;}})()`);
  assert.ok(symCmtRes.size>100&&symCmtRes.lastXmlLen<2*1024*1024,`Expected comments inside repeated <symbol> not to be multiplied into serialized export XML, got ${JSON.stringify(symCmtRes)}`);
  const useAmpByteOverCapHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="10" height="10"><defs><symbol id="amp-sym"><rect width="1" height="1" data-note="${'&amp;'.repeat(40000)}"/></symbol></defs>${'<use href="#amp-sym"/>'.repeat(90)}</svg></template></div></main>`);
  assert.ok(checkExplainerHtml(useAmpByteOverCapHtml).diagnostics.some(d=>d.code==='explainer/svg-use-budget'));
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('use-amp-byte-over-cap-export',useAmpByteOverCapHtml),width:1440,theme:'light',keyboard:false});
  const useAmpOverRes=await pageValue(browser,`(async()=>{let iframes=0;const orig=Document.prototype.createElement;Document.prototype.createElement=function(tag,...r){if(String(tag).toLowerCase()==='iframe')iframes++;return orig.call(this,tag,...r);};try{await window.ArchifyExplainer.pageImage();return {err:'ok',iframes};}catch(e){return {err:String(e&&e.message||e),iframes};}finally{Document.prototype.createElement=orig;}})()`);
  assert.match(useAmpOverRes.err,/Export SVG use limit exceeded/);
  assert.equal(useAmpOverRes.iframes,0,`Expected XML-escaped <use> byte budget preflight to reject with 0 iframes, got ${useAmpOverRes.iframes}`);
  const relAltThemeAndLightUseHtml=baseHtml
   .replace('</head>',`<style>#results table{width:200px!important;min-width:0!important}</style><link rel="stylesheet alternate-theme" href="data:text/css,${encodeURIComponent('.alt-theme-chip{background:rgb(13,241,151)!important}')}"></head>`)
   .replace('</main>','<div class="alt-theme-chip" style="width:16px;height:16px;background:rgb(227,101,7)"></div><svg width="16" height="16"><defs><rect id="light-only-r" width="16" height="16" fill="rgb(3,211,229)"/></defs><use href="#light-only-r"/></svg></main>');
  assert.equal(checkExplainerHtml(relAltThemeAndLightUseHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('light-only-use-no-iframe',relAltThemeAndLightUseHtml),width:1440,theme:'light',keyboard:false});
  const lightOnlyUseRes=await pageValue(browser,`(async()=>{let iframes=0;const orig=Document.prototype.createElement;Document.prototype.createElement=function(tag,...r){if(String(tag).toLowerCase()==='iframe')iframes++;return orig.call(this,tag,...r);};try{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,decoy=0;for(let i=0;i<data.length;i+=4){if(Math.abs(data[i]-13)<=5&&Math.abs(data[i+1]-241)<=5&&Math.abs(data[i+2]-151)<=5)mint++;if(Math.abs(data[i]-227)<=5&&Math.abs(data[i+1]-101)<=5&&Math.abs(data[i+2]-7)<=5)decoy++;}return {size:blob.size,iframes,mint,decoy};}finally{bitmap.close();}}finally{Document.prototype.createElement=orig;}})()`);
  assert.equal(lightOnlyUseRes.iframes,0,`Expected light-DOM SVG <use> export at live width to create 0 iframes, got ${lightOnlyUseRes.iframes}`);
  assert.ok(lightOnlyUseRes.mint>=900&&lightOnlyUseRes.decoy===0,`Expected rel="stylesheet alternate-theme" without title to stay active on export, got ${JSON.stringify(lightOnlyUseRes)}`);
  const shadowDatalistAndBlockIndetHtml=baseHtml.replace('</main>',`<datalist id="ticks"><option value="10" label="outer"></option></datalist><p>Alpha<input id="blk-indet" type="checkbox" style="display:block;width:20px;height:20px;accent-color:rgb(13,241,151)">Omega</p><div id="dl-sr-host"><template shadowrootmode="open"><input type="range" min="0" max="100" value="50" list="ticks"><datalist id="ticks"><option value="50" label="mid"></option></datalist></template></div></main>`);
  assert.equal(checkExplainerHtml(shadowDatalistAndBlockIndetHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('shadow-datalist-block-indet-export',shadowDatalistAndBlockIndetHtml),width:1440,theme:'light',keyboard:false});
  const dlAndIndetRes=await pageValue(browser,`(async()=>{document.getElementById('blk-indet').indeterminate=true;let lastXml='';const origSer=XMLSerializer.prototype.serializeToString;XMLSerializer.prototype.serializeToString=function(...a){const s=origSer.apply(this,a);lastXml=s;return s;};try{const blob=await window.ArchifyExplainer.pageImage();const mRange=lastXml.match(/<input[^>]*type="range"[^>]*list="([^"]+)"/),mIndet=lastXml.match(/id="blk-indet"[^>]*style="([^"]+)"/);const rangeList=mRange?mRange[1]:'';const hasRenamedDl=Boolean(rangeList&&rangeList!=='ticks'&&lastXml.includes('id="'+rangeList+'"'));const indetStyle=mIndet?mIndet[1]:'';return {size:blob.size,rangeList,hasRenamedDl,indetStyle};}finally{XMLSerializer.prototype.serializeToString=origSer;}})()`);
  assert.ok(dlAndIndetRes.size>100&&dlAndIndetRes.hasRenamedDl,`Expected shadow <input list> to rewrite to renamed shadow <datalist id>, got ${JSON.stringify(dlAndIndetRes)}`);
  assert.ok(/display:\s*flex\b/.test(dlAndIndetRes.indetStyle)&&!/inline-flex/.test(dlAndIndetRes.indetStyle),`Expected display:block indeterminate checkbox replacement to keep outer block display (flex, not inline-flex), got ${JSON.stringify(dlAndIndetRes)}`);
  const manyDistinctFillRects=Array.from({length:2200},(_,i)=>`<rect width="1" height="1" fill="rgb(${i&255},${(i>>8)&255},${(i*37)&255})"/>`).join('');
  const distinctShadowFillsHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="10" height="10"><defs><g id="dist-2k">${manyDistinctFillRects}</g></defs><use href="#dist-2k"/></svg></template></div></main>`);
  assert.equal(checkExplainerHtml(distinctShadowFillsHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('distinct-shadow-fills-export',distinctShadowFillsHtml),width:1440,theme:'light',keyboard:false});
  const distFillsSize=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage();return blob.size;})()`);
  assert.ok(distFillsSize>100,`Expected 2,200 differently styled SVG shapes within 50k element & 16 MiB <use> budget to export cleanly, got size=${distFillsSize}`);
  const sdLightName='same-doc-light-svg-refs',sdShadowName='same-doc-shadow-svg-refs';
  const sameDocLightHtml=baseHtml
   .replace('</head>','<style>#results table{width:200px!important;min-width:0!important}</style></head>')
   .replace('</main>',`<svg width="20" height="20"><defs><linearGradient id="sd-lg"><stop offset="0%" stop-color="rgb(13,241,151)"/><stop offset="100%" stop-color="rgb(13,241,151)"/></linearGradient><rect id="sd-sym" width="20" height="20" fill="url( ${sdLightName}.html#sd-lg )"/></defs><use href="${sdLightName}.html#sd-sym"/></svg></main>`);
  const sameDocLightArt=artifact(sdLightName,sameDocLightHtml);
  assert.equal(checkExplainerHtml(sameDocLightHtml,{file:sameDocLightArt}).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:sameDocLightArt,width:1440,theme:'light',themeControl:'system',keyboard:false});
  const sdLightRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-13)<=5&&Math.abs(d[i+1]-241)<=5&&Math.abs(d[i+2]-151)<=5)mint++;}return {size:blob.size,mint};}finally{bitmap.close();}})()`);
  assert.ok(sdLightRes.mint>=1200,`Expected light-DOM same-document page.html#... <use> and spaced unquoted url() gradient to render in exported PNG, got ${JSON.stringify(sdLightRes)}`);
  const baseHrefCssHashGradHtml=baseHtml
   .replace('<head>','<head><base href="https://example.com/other/"><style>#results table{width:200px!important;min-width:0!important}</style>')
   .replace('</main>','<svg width="20" height="20"><defs><linearGradient id="bh-grad"><stop offset="0%" stop-color="rgb(13,241,151)"/><stop offset="100%" stop-color="rgb(13,241,151)"/></linearGradient></defs><rect width="20" height="20" fill="url(#bh-grad)"/></svg></main>');
  assert.equal(checkExplainerHtml(baseHrefCssHashGradHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('base-href-css-hash-grad',baseHrefCssHashGradHtml),width:1440,theme:'light',keyboard:false});
  const bhGradMint=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-13)<=5&&Math.abs(d[i+1]-241)<=5&&Math.abs(d[i+2]-151)<=5)mint++;}return mint;}finally{bitmap.close();}})()`);
  assert.ok(bhGradMint>=1200,`Expected fragment-only fill="url(#bh-grad)" to stay local across export even with off-document <base href>, got mint=${bhGradMint}`);
  const sameDocShadowHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><svg width="20" height="20"><defs><linearGradient id="sd-sg"><stop offset="0%" stop-color="rgb(3,211,229)"/><stop offset="100%" stop-color="rgb(3,211,229)"/></linearGradient><rect id="sd-ssym" width="20" height="20" fill="url(${sdShadowName}.html#sd-sg)"/></defs><use href="${sdShadowName}.html#sd-ssym"/></svg></template></div></main>`);
  const sameDocShadowArt=artifact(sdShadowName,sameDocShadowHtml);
  assert.equal(checkExplainerHtml(sameDocShadowHtml,{file:sameDocShadowArt}).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:sameDocShadowArt,width:1440,theme:'light',themeControl:'system',keyboard:false});
  const sdShadowRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let cyan=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-3)<=5&&Math.abs(d[i+1]-211)<=5&&Math.abs(d[i+2]-229)<=5)cyan++;}return {size:blob.size,cyan};}finally{bitmap.close();}})()`);
  assert.ok(sdShadowRes.cyan>=1200,`Expected shadow-DOM same-document page.html#... <use> and url() gradient to render in exported PNG, got ${JSON.stringify(sdShadowRes)}`);
  const makeShadowStopAndPseudoHtml=count=>baseHtml.replace('</main>',`<div><template shadowrootmode="open"><style>.gstop{stop-color:rgb(13,241,151)}.end-lbl{text-anchor:end;fill:rgb(3,211,229)}symbol:has(.hide-trigger){display:none}.item::before{content:"";display:inline-block;width:4px;height:8px;background:rgb(3,211,229);margin-right:1px}</style><svg width="60" height="20"><defs><linearGradient id="css-stop-grad"><stop offset="0%" class="gstop"/><stop offset="100%" class="gstop"/></linearGradient><symbol id="hidden-has-sym" viewBox="0 0 20 20"><rect class="hide-trigger" width="20" height="20" fill="rgb(227,101,7)"/></symbol></defs><rect width="20" height="20" fill="url(#css-stop-grad)"/><use x="20" width="20" height="20" href="#hidden-has-sym"/><svg x="40" width="20" height="20" overflow="hidden"><rect x="-20" width="20" height="20" class="end-lbl" transform="translate(20,0)"/></svg></svg><div>${'<span class="item"></span>'.repeat(count)}</div></template></div></main>`);
  const shadowStop5Html=makeShadowStopAndPseudoHtml(5),shadowStop200Html=makeShadowStopAndPseudoHtml(200);
  assert.equal(checkExplainerHtml(shadowStop5Html).ok,true);
  assert.equal(checkExplainerHtml(shadowStop200Html).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('shadow-stop-5',shadowStop5Html),width:1440,theme:'light',keyboard:false});
  const xmlLen5=await pageValue(browser,`(async()=>{let len=0;const orig=XMLSerializer.prototype.serializeToString;XMLSerializer.prototype.serializeToString=function(...a){const s=orig.apply(this,a);len=s.length;return s;};try{await window.ArchifyExplainer.pageImage();return len;}finally{XMLSerializer.prototype.serializeToString=orig;}})()`);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('shadow-stop-200',shadowStop200Html),width:1440,theme:'light',keyboard:false});
  const stopAndPseudoRes=await pageValue(browser,`(async()=>{let len=0;const origSer=XMLSerializer.prototype.serializeToString;XMLSerializer.prototype.serializeToString=function(...a){const s=origSer.apply(this,a);len=s.length;return s;};try{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,decoy=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-13)<=5&&Math.abs(d[i+1]-241)<=5&&Math.abs(d[i+2]-151)<=5)mint++;if(Math.abs(d[i]-3)<=5&&Math.abs(d[i+1]-211)<=5&&Math.abs(d[i+2]-229)<=5)cyan++;if(Math.abs(d[i]-227)<=5&&Math.abs(d[i+1]-101)<=5&&Math.abs(d[i+2]-7)<=5)decoy++;}return {size:blob.size,mint,cyan,decoy,len};}finally{bitmap.close();}}finally{XMLSerializer.prototype.serializeToString=origSer;}})()`);
  assert.ok(stopAndPseudoRes.mint>=1200&&stopAndPseudoRes.cyan>=1000&&stopAndPseudoRes.decoy===0,`Expected CSS stop-color and ::before to render while symbol:has(.hide-trigger){display:none} stays hidden, got ${JSON.stringify(stopAndPseudoRes)}`);
  assert.ok(stopAndPseudoRes.len-xmlLen5<40000,`Expected 195 repeated ::before items to share deduplicated styles (<40 KB growth), got ${stopAndPseudoRes.len-xmlLen5} bytes`);
  const mintPngUrl=`data:image/png;base64,${makePng(13,241,151).toString('base64')}`;
  const bigSharedSvgB64=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><!--${'A'.repeat(1050000)}--><rect width="4" height="4" fill="rgb(3,211,229)"/></svg>`).toString('base64');
  const scopeScriptingAndSharedBgHtml=baseHtml.replace('</main>',`<div><template shadowrootmode="open"><style>progress{-webkit-appearance:none;appearance:none;width:40px;height:14px}progress::-webkit-progress-bar{background:transparent}@scope (.inner-sc){progress::-webkit-progress-value{background:rgb(13,241,151)}}@scope (.outer-sc){progress::-webkit-progress-value{background:rgb(227,101,7)}}.bg-card{height:2px;background-image:url("data:image/svg+xml;base64,${bigSharedSvgB64}")}</style><picture><source media="(scripting/**/: \\65 nabled)" srcset="${mintPngUrl}"><img src="${decoyUrl}" width="12" height="12" alt=""></picture><div class="outer-sc"><div class="inner-sc"><progress value="100" max="100"></progress></div></div>${Array.from({length:75},(_,i)=>`<div class="bg-card" style="width:${20+i}px"></div>`).join('')}</template></div><div><template shadowrootmode="open"><slot name="s"><img src="${decoyUrl}" width="12" height="12" alt=""></slot></template><link slot="s" rel="stylesheet" href="data:text/css,${encodeURIComponent('.slotted-lnk-ok{color:inherit}')}"></div></main>`);
  assert.equal(checkExplainerHtml(scopeScriptingAndSharedBgHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('scope-scripting-shared-bg',scopeScriptingAndSharedBgHtml),width:1440,theme:'light',keyboard:false});
  const sssRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,decoy=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-13)<=5&&Math.abs(d[i+1]-241)<=5&&Math.abs(d[i+2]-151)<=5)mint++;if(Math.abs(d[i]-227)<=5&&Math.abs(d[i+1]-101)<=5&&Math.abs(d[i+2]-7)<=5)decoy++;}return {size:blob.size,mint,decoy};}finally{bitmap.close();}})()`);
  assert.ok(sssRes.size>100&&sssRes.mint>=2400&&sssRes.decoy===0,`Expected commented/escaped scripting media, nearer @scope progress rule, and 75 shared 1 MiB backgrounds to export cleanly, got ${JSON.stringify(sssRes)}`);
  const lightLinkHasAndNamelessAnimHtml=baseHtml
   .replace('</head>',`<style title="Default">#results table{width:200px!important;min-width:0!important}main{animation:1s ease}</style><link title="Default" id="theme-lnk" class="theme-cls" data-variant="v1" rel="stylesheet" href="data:text/css,${encodeURIComponent('html:has(link#theme-lnk.theme-cls[data-variant="v1"]) .lnk-cap{background:rgb(13,241,151)!important}')}"><style title="Other">html:has(link#theme-lnk.theme-cls[data-variant="v1"]) .lnk-cap{background:rgb(227,101,7)!important}</style></head>`)
   .replace('</main>',`<div class="lnk-cap" style="width:16px;height:16px;background:rgb(227,101,7)"></div><svg width="10" height="10"><defs><g id="na-lnk-g100">${'<rect width="1" height="1" fill="rgb(3,211,229)"/>'.repeat(100)}</g></defs>${'<use href="#na-lnk-g100"/>'.repeat(501)}</svg></main>`);
  assert.equal(checkExplainerHtml(lightLinkHasAndNamelessAnimHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('light-link-has-nameless-anim',lightLinkHasAndNamelessAnimHtml),width:1440,theme:'light',keyboard:false});
  const lightLinkHasRes=await pageValue(browser,`(async()=>{let iframes=0;const orig=Document.prototype.createElement;Document.prototype.createElement=function(tag,...r){if(String(tag).toLowerCase()==='iframe')iframes++;return orig.call(this,tag,...r);};try{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,decoy=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-13)<=5&&Math.abs(d[i+1]-241)<=5&&Math.abs(d[i+2]-151)<=5)mint++;if(Math.abs(d[i]-227)<=5&&Math.abs(d[i+1]-101)<=5&&Math.abs(d[i+2]-7)<=5)decoy++;}return {iframes,mint,decoy};}finally{bitmap.close();}}finally{Document.prototype.createElement=orig;}})()`);
  assert.equal(lightLinkHasRes.iframes,0,`Expected nameless animation:1s ease light-DOM export to create 0 iframes, got ${lightLinkHasRes.iframes}`);
  assert.ok(lightLinkHasRes.mint>=900&&lightLinkHasRes.decoy===0,`Expected html:has(link#theme-lnk.theme-cls[data-variant="v1"]) to stay matched on light-DOM export, got ${JSON.stringify(lightLinkHasRes)}`);
  const shadowLinkHasHtml=baseHtml
   .replace('</head>',`<link id="sr-outer-lnk" class="o-cls" data-v="2" rel="stylesheet" href="data:text/css,${encodeURIComponent('html:has(link#sr-outer-lnk.o-cls[data-v="2"]) .sr-lnk-cap{background:rgb(13,241,151)!important}html:has(link#sr-inner-lnk.sr-c[data-k="1"]) .sr-lnk-cap{background:rgb(227,101,7)!important}')}"></head>`)
   .replace('</main>',`<div class="sr-lnk-cap" style="width:16px;height:16px;background:rgb(227,101,7)"></div><div><template shadowrootmode="open"><link id="sr-inner-lnk" class="sr-c" data-k="1" rel="stylesheet" href="data:text/css,${encodeURIComponent('link#sr-inner-lnk.sr-c[data-k="1"] ~ .sr-chip{background:rgb(3,211,229)!important}')}"><div class="sr-chip" style="width:16px;height:16px;background:rgb(227,101,7)"></div></template></div></main>`);
  assert.equal(checkExplainerHtml(shadowLinkHasHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('shadow-link-has-export',shadowLinkHasHtml),width:1440,theme:'light',keyboard:false});
  const shadowLinkHasRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,decoy=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-13)<=5&&Math.abs(d[i+1]-241)<=5&&Math.abs(d[i+2]-151)<=5)mint++;if(Math.abs(d[i]-3)<=5&&Math.abs(d[i+1]-211)<=5&&Math.abs(d[i+2]-229)<=5)cyan++;if(Math.abs(d[i]-227)<=5&&Math.abs(d[i+1]-101)<=5&&Math.abs(d[i+2]-7)<=5)decoy++;}return {mint,cyan,decoy};}finally{bitmap.close();}})()`);
  assert.ok(shadowLinkHasRes.mint>=900&&shadowLinkHasRes.cyan>=900&&shadowLinkHasRes.decoy===0,`Expected light and shadow <link> selector identity and shadow boundary to hold on export, got ${JSON.stringify(shadowLinkHasRes)}`);
  const bodyLinkCascadeAndNamespaceHtml=baseHtml
   .replace('</head>',`<link rel="stylesheet" type="text/plain" href="data:text/css,${encodeURIComponent('.body-lnk-box{background:rgb(227,101,7)!important}')}"><link rel="stylesheet" href="data:text/css,${encodeURIComponent('@namespace s1 url("http://www.w3.org/2000/svg");s1|rect.ns-r1{fill:rgb(13,241,151)}')}"/><link rel="stylesheet" href="data:text/css,${encodeURIComponent('@namespace s2 url("http://www.w3.org/2000/svg");s2|rect.ns-r2{fill:rgb(3,211,229)}')}"/></head>`)
   .replace('</main>',`<style>.body-lnk-box{background:rgb(227,101,7)}</style><link rel="stylesheet" href="data:text/css,${encodeURIComponent('.body-lnk-box{background:rgb(13,241,151)}')}"/><div class="body-lnk-box" style="width:16px;height:16px"></div><svg width="36" height="16"><rect class="ns-r1" width="16" height="16" fill="rgb(227,101,7)"/><rect class="ns-r2" x="20" width="16" height="16" fill="rgb(227,101,7)"/></svg></main>`);
  assert.equal(checkExplainerHtml(bodyLinkCascadeAndNamespaceHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('body-link-cascade-namespace',bodyLinkCascadeAndNamespaceHtml),width:1440,theme:'light',keyboard:false});
  const bodyLinkNsRes=await pageValue(browser,`(async()=>{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let mint=0,cyan=0,decoy=0;for(let i=0;i<d.length;i+=4){if(Math.abs(d[i]-13)<=5&&Math.abs(d[i+1]-241)<=5&&Math.abs(d[i+2]-151)<=5)mint++;if(Math.abs(d[i]-3)<=5&&Math.abs(d[i+1]-211)<=5&&Math.abs(d[i+2]-229)<=5)cyan++;if(Math.abs(d[i]-227)<=5&&Math.abs(d[i+1]-101)<=5&&Math.abs(d[i+2]-7)<=5)decoy++;}return {mint,cyan,decoy};}finally{bitmap.close();}})()`);
  assert.ok(bodyLinkNsRes.mint>=1800&&bodyLinkNsRes.cyan>=900&&bodyLinkNsRes.decoy===0,`Expected inactive type=text/plain link ignored, body-level link after body style to win, and adjacent @namespace links to stay separate, got ${JSON.stringify(bodyLinkNsRes)}`);
  const svgPreSpacesWithShadowHtml=baseHtml.replace('</main>','<div><template shadowrootmode="open"><span>sr</span></template></div><svg width="240" height="24"><rect width="240" height="24" fill="rgb(255,255,255)"/><text x="4" y="18" font-family="monospace" font-size="16" font-weight="900" fill="rgb(13,241,151)" style="white-space:pre">I          I</text></svg></main>');
  assert.equal(checkExplainerHtml(svgPreSpacesWithShadowHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('svg-pre-spaces-shadow',svgPreSpacesWithShadowHtml),width:1440,theme:'light',keyboard:false});
  const svgPreSpanPx=await pageValue(browser,`(async()=>{let xml='';const origSer=XMLSerializer.prototype.serializeToString;XMLSerializer.prototype.serializeToString=function(...a){const s=origSer.apply(this,a);xml=s;return s;};try{const blob=await window.ArchifyExplainer.pageImage(),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');try{canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let minX=canvas.width,maxX=-1;for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){const i=(y*canvas.width+x)*4;if(Math.abs(d[i]-13)<=15&&Math.abs(d[i+1]-241)<=15&&Math.abs(d[i+2]-151)<=15){if(x<minX)minX=x;if(x>maxX)maxX=x;}}return {span:maxX>=minX?maxX-minX:0,hasWs:/white-space(?:-collapse)?\\s*:\\s*(?:pre|preserve)\\b/.test(xml)};}finally{bitmap.close();}}finally{XMLSerializer.prototype.serializeToString=origSer;}})()`);
  assert.ok(svgPreSpanPx.hasWs&&svgPreSpanPx.span>=160,`Expected SVG <text style="white-space:pre"> to keep multi-space gap across shadow-mode export, got ${JSON.stringify(svgPreSpanPx)}`);
  const omittedToolbarHasLeakCheckHtml=baseHtml
   .replace('</head>','<style>body:has(.tools) .toolbar-leak-probe{background:rgb(227,101,7)!important}.tools .used-omitted-stop{stop-color:rgb(13,241,151)}.tools .pattern-dot{r:5px}.tools .pattern-bar{x:initial;width:50%;height:8px}</style></head>')
   .replace('<div class="tools interactive">','<div class="tools interactive"><svg id="unused-tool-svg" width="0" height="0"><rect width="4" height="4"/></svg><svg width="0" height="0" viewBox="0 0 24 24"><defs><linearGradient id="used-tool-grad"><stop offset="0%" class="used-omitted-stop"/><stop offset="100%" class="used-omitted-stop"/></linearGradient><pattern id="used-tool-pattern" width="24" height="24" patternUnits="userSpaceOnUse" viewBox="0 0 24 24"><circle class="pattern-dot" cx="6" cy="6" r="0" fill="rgb(91,41,235)"/><rect class="pattern-bar" x="10" y="12" width="0" height="0" fill="rgb(8,134,249)"/></pattern></defs></svg>')
   .replace('</main>','<div class="toolbar-leak-probe" style="width:16px;height:16px;background:rgb(3,211,229)"></div><svg width="16" height="16"><rect width="16" height="16" fill="url(#used-tool-grad)"/></svg><svg width="24" height="24"><rect width="24" height="24" fill="url(#used-tool-pattern)"/></svg></main>');
  assert.equal(checkExplainerHtml(omittedToolbarHasLeakCheckHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('omitted-toolbar-has-leak',omittedToolbarHasLeakCheckHtml),width:1440,theme:'light',keyboard:false});
  const toolbarHasRes=await pageValue(browser,`(async()=>{
   let hasUnusedId=false;
   const serialize=XMLSerializer.prototype.serializeToString;
   XMLSerializer.prototype.serializeToString=function(node){
    hasUnusedId=Boolean(node.querySelector('#unused-tool-svg'));
    return serialize.call(this,node);
   };
   try{
    const bitmap=await createImageBitmap(await window.ArchifyExplainer.pageImage());
    try{
     const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
     const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
     const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
     let mint=0,cyan=0,decoy=0,dotPixels=0,barPixels=0,dotLeft=canvas.width,barLeft=canvas.width,barRight=-1;
     for(let i=0;i<pixels.length;i+=4){
      const x=(i/4)%canvas.width,r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      if(Math.abs(r-13)<=5&&Math.abs(g-241)<=5&&Math.abs(b-151)<=5)mint++;
      if(Math.abs(r-3)<=5&&Math.abs(g-211)<=5&&Math.abs(b-229)<=5)cyan++;
      if(Math.abs(r-227)<=5&&Math.abs(g-101)<=5&&Math.abs(b-7)<=5)decoy++;
      if(r===91&&g===41&&b===235){dotPixels++;dotLeft=Math.min(dotLeft,x);}
      if(r===8&&g===134&&b===249){barPixels++;barLeft=Math.min(barLeft,x);barRight=Math.max(barRight,x);}
     }
     return {mint,cyan,decoy,hasUnusedId,dotPixels,barPixels,dotLeft,barLeft,barWidth:barRight-barLeft+1};
    }finally{bitmap.close();}
   }finally{XMLSerializer.prototype.serializeToString=serialize;}
  })()`);
  assert.ok(toolbarHasRes.mint>=900&&toolbarHasRes.cyan>=900&&toolbarHasRes.decoy===0&&!toolbarHasRes.hasUnusedId,`Expected unused toolbar SVG def skipped and used def recovered without matching body:has(.tools), got ${JSON.stringify(toolbarHasRes)}`);
  assert.ok(toolbarHasRes.dotPixels>=220,`Expected the retained circle to use its CSS radius. ${JSON.stringify(toolbarHasRes)}`);
  assert.ok(toolbarHasRes.barPixels>=300&&toolbarHasRes.barWidth>=22&&toolbarHasRes.barWidth<=25&&toolbarHasRes.barLeft<toolbarHasRes.dotLeft,`Expected the retained rectangle to start at its CSS initial x and fill half the pattern width. ${JSON.stringify(toolbarHasRes)}`);

  const rootOmitHtml=baseHtml.replace('<html lang=','<html class="diagram-fit-status" lang=')
   .replace('</main>','<span id="archify-sr0-1-paint"></span><div><template shadowrootmode="open"><svg width="16" height="16"><defs><linearGradient id="paint" data-shadow-probe=""><stop stop-color="rgb(13,241,151)"/></linearGradient></defs><rect width="16" height="16" fill="url(#paint)"/></svg></template></div></main>');
  assert.deepEqual(checkExplainerHtml(rootOmitHtml).diagnostics,[]);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('shadow-export-root-omit-marker',rootOmitHtml),width:1440,theme:'light',keyboard:false});
  const rootOmitExport=await pageValue(browser,`(async()=>{
   const serialize=XMLSerializer.prototype.serializeToString;
   let count=0,shadowId='';
   XMLSerializer.prototype.serializeToString=function(node){
    count=node.querySelectorAll('[id="archify-sr0-1-paint"]').length;
    shadowId=node.querySelector('[data-shadow-probe]')?.id;
    return serialize.call(this,node);
   };
   try{await window.ArchifyExplainer.pageImage();return {count,shadowId};}
   finally{XMLSerializer.prototype.serializeToString=serialize;}
  })()`);
  assert.equal(rootOmitExport.count,1,'The exported shadow gradient must not duplicate the light DOM ID.');
  assert.ok(rootOmitExport.shadowId&&rootOmitExport.shadowId!=='archify-sr0-1-paint','The shadow gradient must keep a different ID after flattening.');
 }finally{await browser.close();}
});

test('wide answer panel without reasons spans cleanly while reasons sit side-by-side at 1440px',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const base=formalDocument();base.answer.span=12;
 const withReasons=artifact('answer-with-reasons',renderExplainer(structuredClone(base),{sourceText:JSON.stringify(base)}));
 const withoutReasonsDoc=structuredClone(base);delete withoutReasonsDoc.answer.reasons;
 const withoutReasons=artifact('answer-without-reasons',renderExplainer(withoutReasonsDoc,{sourceText:JSON.stringify(withoutReasonsDoc)}));
 const browser=new ChromeVisualBrowser(chrome);
 try{
  await inspectPublicHtml(browser,{artifactPath:withReasons,width:1440,theme:'light',keyboard:false});
  const sideBySide=await pageValue(browser,'(()=>{const b=document.querySelector(".answer-panel .panel-body").getBoundingClientRect(),v=document.querySelector(".answer-panel .verdict").getBoundingClientRect(),r=document.querySelector(".answer-panel .reasons").getBoundingClientRect();return {bodyWidth:b.width,verdictRight:v.right,reasonsLeft:r.left,reasonsTop:r.top,verdictBottom:v.bottom};})()');
  assert.ok(sideBySide.reasonsLeft>=sideBySide.verdictRight-1 && sideBySide.reasonsTop<sideBySide.verdictBottom,'Answer with reasons splits into 2 columns');
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:withoutReasons,width:1440,theme:'light',keyboard:false});
  const singleCol=await pageValue(browser,'(()=>{const b=document.querySelector(".answer-panel .panel-body"),bs=getComputedStyle(b),inner=b.getBoundingClientRect().width-parseFloat(bs.paddingLeft)-parseFloat(bs.paddingRight),v=document.querySelector(".answer-panel .verdict").getBoundingClientRect().width;return {inner,verdictWidth:v};})()');
  assert.ok(singleCol.verdictWidth>singleCol.inner*0.85,`Expected single-column verdict to fill panel body (${singleCol.verdictWidth}/${singleCol.inner})`);
 }finally{await browser.close();}
});

test('browser diagnostics include snippet context and specific repair guidance for readability and diagram-fit',()=>{
 const base={width:1440,height:900,theme:'light',resolvedTheme:'light',innerWidth:1440,innerHeight:900,scrollWidth:1440,overflowElements:[],keyboardIssues:[],keyboardTraversal:{ok:true,missing:[]},consoleErrors:[],references:[],duplicateIds:[],occluded:[],noJavaScript:[],print:{ok:true},smallText:[{component:'diag',text:'Compact edge label',fontSize:8.314},{component:'diag',text:'Boundary label',fontSize:9.999}],interactionFailures:[{name:'diagram-fit',component:'diag',reason:'Insufficient fit',measurement:{requiredWidth:1200,clientWidth:800}}]};
 const diags=explainerObservationDiagnostics({artifact:artifact('diag-dummy','<!doctype html><html></html>'),allObservations:[base]});
 const readDiag=diags.find(d=>d.code==='explainer/browser-readability');
 const boundaryDiag=diags.find(d=>d.code==='explainer/browser-readability'&&d.message.includes('Boundary label'));
 const fitDiag=diags.find(d=>d.code==='explainer/browser-diagram-fit');
 assert.ok(readDiag);
 assert.match(readDiag.message,/"Compact edge label" is 8\.31px, below 10px\./);
 assert.notEqual(readDiag.supportedFixes[0],'Repair the reported component and re-render the source.');
 assert.match(readDiag.supportedFixes[0],/@steps|10px/);
 assert.ok(boundaryDiag);
 assert.match(boundaryDiag.message,/"Boundary label" is 9\.999px, below 10px\./);
 assert.ok(fitDiag);
 assert.notEqual(fitDiag.supportedFixes[0],'Repair the reported component and re-render the source.');
 assert.match(fitDiag.supportedFixes[0],/phase lanes|wider panel span/);
});
