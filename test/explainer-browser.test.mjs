import { describe, test } from 'node:test';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import vm from 'node:vm';
import { runBrowserCheck } from '../archify/bin/visual-check.mjs';
import { forEachBrowserCase } from './helpers/isolated-visual-browser.mjs';
import { checkExplainerHtml } from '../archify/explainer/check.mjs';
import { EXPLAINER_PACKAGED_READER_JS } from '../archify/explainer/page-bundle.mjs';
import { inspectPublicHtml, inspectExplainerBrowser, explainerObservation, explainerObservationDiagnostics } from '../archify/explainer/browser-check.mjs';
import {
  chrome, pool, dir, artifact,
  documentTest, formalDocument, pageValue, keyboardActivate, keyboardPress, generateFollowUpPage, followUpNavigation,
} from './helpers/explainer-browser.mjs';

const style='<style>body{font:16px/1.5 sans-serif;margin:20px;color:#171717;background:white}button{font:inherit}:focus-visible{outline:2px solid blue}@media(prefers-color-scheme:dark){body{background:#171717;color:white}}</style>';

describe('Explainer reading and native previews',{concurrency:2},()=>{
 documentTest('common public HTML QA measures real keyboard, references, themes and horizontal layout without Archify markers', publicHtml);
 documentTest('formal renderer retains keyboard navigation, static reading and print modes', formalReader);
 documentTest('public overflow uses actual clip chains and separates local scroll access from irreversible cropping', clipChains);
 documentTest('Showcase checks cropped reading blocks, visible previews and numbered footnote targets in Chrome', readingContracts);
 documentTest('public system-theme mode starts with fresh storage and stable DOM identities distinguish duplicate controls', systemTheme);
 documentTest('keyboard traversal handles unkeyed native stops and reused floating links while catching unreachable controls and focus traps', keyboardTraversalStops);
});

async function publicHtml(artifact){
 const browser=await pool.acquire();try {
  const file=artifact('public',`<!doctype html><html><head>${style}</head><body><h1 id="answer">A public answer</h1><p>Readable content</p><a href="#answer">Answer</a><button>Choose</button></body></html>`);
  for(const width of [1280,1440])for(const theme of ['light','dark']){
   const measured=await inspectPublicHtml(browser,{artifactPath:file,width,theme});assert.equal(measured.keyboardTraversal.ok,true,JSON.stringify(measured));assert.deepEqual(measured.consoleErrors,[]);assert.deepEqual(measured.references,[]);assert.equal(measured.resolvedTheme,theme);assert.equal(measured.scrollWidth,width);assert.deepEqual(measured.overflowElements,[]);
  }
  const invalid=artifact('invalid',`<!doctype html><html><head>${style}</head><body><div style="width:2000px">Overflow</div><a href="#absent">Missing</a><div role="button" tabindex="-1" onclick="void 0">Unreachable</div><script>console.error('deliberate regression')</script></body></html>`);
  const measured=await inspectPublicHtml(browser,{artifactPath:invalid,width:1280});assert.ok(measured.scrollWidth>1280);assert.ok(measured.overflowElements.length);assert.ok(measured.keyboardIssues.length);assert.ok(measured.references.length);assert.ok(measured.references[0].stableComponent);assert.equal(measured.references[0].text,'Missing');assert.ok(measured.consoleErrors.some(e=>e.includes('deliberate regression')));
 }finally{await browser.close();}
}
test('packaged image export traverses the root and preserves retained SVG geometry',()=>{
 assert.match(EXPLAINER_PACKAGED_READER_JS,/new Set\(all\(ARCHIFY_EXPORT_CONTRACT\.omitSelector,\s*root\)\)/);
 const retainedGeometry=EXPLAINER_PACKAGED_READER_JS.slice(
  EXPLAINER_PACKAGED_READER_JS.indexOf('const snapshotRetainedSvgStyles'),
  EXPLAINER_PACKAGED_READER_JS.indexOf('const referenceElements'),
 );
 assert.match(retainedGeometry,/for \(const \[prop,initial\] of svgPerShapeGeom\)/);
 assert.match(retainedGeometry,/keep\(prop,initial,'important',lEl\.hasAttribute\(prop\)\)/);
 assert.match(retainedGeometry,/value && \(force \|\| value !== initial\)/);
 assert.match(retainedGeometry,/for \(const prop of \['width','height'\]\)/);
 assert.match(retainedGeometry,/computed\?\.get\(prop\)\?\.toString\(\) \|\| cs\.getPropertyValue\(prop\)/);
});
test('mock CDP radio traversal safely evaluates special-character group names',async()=>{
 const name='group"\'\\';
 const radios=['0','1'].map(qaKey=>({dataset:{qaKey,qaPath:`input:nth-of-type(${Number(qaKey)+1})`},textContent:`Choice ${qaKey}`,type:'radio',name,tabIndex:0,id:'',tagName:'INPUT',getAttribute(attribute){return attribute==='aria-label'?this.textContent:null;},closest(){return null;}}));
 let active=-1,tabbed=false,arrowRights=0;
 const body={offsetHeight:1,dataset:{},blur(){active=-1;}};
 const documentElement={};
 const document={body,documentElement,fonts:{status:'loaded'},activeElement:body,querySelector(){return null;},querySelectorAll(selector){
  if(selector==='input[type=radio][data-qa-key]'||selector==='[data-qa-key]')return radios;
  throw new Error(`Unexpected selector: ${selector}`);
 }};
 const context=vm.createContext({document,window:{scrollTo(){}}});
 const expressions=[];
 const browser={sessionPromise:Promise.resolve('mock-session'),cdp:{subscribe(){return()=>{};},waitFor:async()=>({}),async send(method,params){
  if(method==='Runtime.evaluate') {
   expressions.push(params.expression);
   if(params.expression.includes('public-html-qa-v2'))return {result:{value:{controlCount:radios.length}}};
   try {return {result:{value:structuredClone(vm.runInContext(params.expression,context))}};}
   catch(error){return {exceptionDetails:{exception:{description:error.message}}};}
  }
  if(method==='Input.dispatchKeyEvent'&&params.type==='keyDown') {
   if(params.key==='Tab'){active=active===-1&&!tabbed?0:-1;tabbed=true;}
   if(params.key==='ArrowRight'){arrowRights++;if(active!==-1)active=(active+1)%radios.length;}
   document.activeElement=active===-1?body:radios[active];
  }
  return {};
 }}};
 const measured=await inspectPublicHtml(browser,{artifactPath:artifact('radio-special-name','<!doctype html><title>mock CDP</title>'),width:1280});
 assert.deepEqual(measured.keyboardTraversal,{count:2,reached:2,missing:[],ok:true,steps:1,unkeyedStops:0,stopReason:'all-reached'});
 assert.deepEqual(measured.consoleErrors,[]);
 assert.equal(arrowRights,2,'ArrowRight reaches both radio siblings');
 const siblingCount=expressions.find(expression=>expression.includes('input[type=radio][data-qa-key]'));
 assert.ok(siblingCount?.includes(`.filter(e=>e.name===${JSON.stringify(name)})`));
 assert.ok(!siblingCount.includes('[name='),'the raw name is not interpolated into a CSS selector');
});
async function formalReader(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const document=formalDocument();
 const file=artifact('formal',renderExplainer(document,{preparedSources:{sources:{example:{id:'example',title:'Example'}}},sourceText:JSON.stringify(document)}));
 const browser=await pool.acquire();try {const metrics=await inspectExplainerBrowser(browser,{artifactPath:file,width:1440,height:900,theme:'light'});const entry=explainerObservation({width:1440,height:900,theme:'light',metrics});assert.deepEqual(explainerObservationDiagnostics({artifact:file,allObservations:[entry]}),[]);}finally{await browser.close();}
 const gate=await runBrowserCheck({artifactPath:file,chromePath:chrome,browserFactory:()=>pool.acquire()});assert.equal(gate.exitCode,0,JSON.stringify(gate.receipt.diagnostics));assert.equal(gate.receipt.family,'explainer');assert.equal(gate.receipt.containment.viewports.length,4);assert.equal(gate.receipt.noJavaScript.status,'pass');
}

test('source cards keep their evidence and return link reachable in short viewports',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.answer.summary='Read the [source](source:example).';
 const excerpt=Array.from({length:14},(_,i)=>`Evidence line ${i+1}: ${'complete text '.repeat(12)}`).join('\n');
 const source={id:'example',title:'Pinned source excerpt',path:'src/example.js',lines:[10,23],revision:'abc1234',url:'https://example.com/source',text:excerpt};
 const file=artifact('source-card-viewport',renderExplainer(doc,{preparedSources:{sources:{example:source}},sourceText:JSON.stringify(doc)}));
 const browser=await pool.acquire();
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
 const file=artifact('fixed-spans',renderExplainer(doc,{sourceText:JSON.stringify(doc)})),browser=await pool.acquire();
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

test('multi-column explainer board preserves visual reading order and avoids stranded unfixed answer panels',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const bullets=(id,count,prefix)=>({id,type:'list',items:Array.from({length:count},(_,index)=>`${prefix} step ${index+1}: validate request fields, verify state invariants, and persist the transition record cleanly.`)});
 const prose=(id,text)=>({id,type:'prose',text});
 const makeOverview=(id,panels,answerSpan)=>{
  const doc=formalDocument();
  doc.meta={id,title:'Order System Overview',locale:'en'};
  doc.sources=[];
  doc.answer={
   ...(answerSpan===undefined?{}:{span:answerSpan}),
   summary:'Orders pass validation, inventory reservation, and fulfillment stages.',
  };
  doc.panels=panels;
  return doc;
 };
 const sevenPanels=(span)=>([
  {id:'p1',title:'Validation checks',...(span?{span}:{}),blocks:[bullets('b1',9,'Validation')]},
  {id:'p2',title:'Inventory hold',...(span?{span}:{}),blocks:[prose('b2','Reserve stock before capture.')]},
  {id:'p3',title:'Payment capture',...(span?{span}:{}),blocks:[prose('b3','Authorize card and record ledger.')]},
  {id:'p4',title:'Receipt notice',...(span?{span}:{}),blocks:[prose('b4','Send order confirmation summary.')]},
  {id:'p5',title:'Queue handoff',...(span?{span}:{}),blocks:[prose('b5','Enqueue fulfillment task for workers.')]},
  {id:'p6',title:'Fulfillment steps',...(span?{span}:{}),blocks:[bullets('b6',6,'Fulfillment')]},
  {id:'p7',title:'Delivery tracking',...(span?{span}:{}),blocks:[prose('b7','Publish carrier tracking update.')]},
 ]);
 const measureBoard=(browser)=>pageValue(browser,`(()=>{
  const board=document.querySelector('.board'),boardRect=board.getBoundingClientRect();
  const gap=parseFloat(getComputedStyle(board).columnGap)||0,col=(board.clientWidth-gap*11)/12;
  const panels=[...board.querySelectorAll(':scope > .panel')].map(el=>{
   const r=el.getBoundingClientRect();
   return {id:el.id,fixed:Number(el.dataset.spanFixed)||0,left:r.left-boardRect.left,right:r.right-boardRect.left,top:r.top-boardRect.top,bottom:r.bottom-boardRect.top,width:r.width,height:r.height};
  });
  return {boardWidth:board.clientWidth,gap,col,panels};
 })()`);
 const assertBoardContracts=(layout,label)=>{
  const {boardWidth,panels}=layout;
  for(let i=0;i<panels.length;i++)for(let j=i+1;j<panels.length;j++){
   const a=panels[i],b=panels[j];
   const invertedLeft=b.right<=a.left+2&&b.top<a.bottom-2&&a.top<b.bottom-2;
   assert.equal(invertedLeft,false,`${label}: ${b.id} sits beside and left of earlier ${a.id}: ${JSON.stringify({a,b})}`);
   assert.ok(b.top>=a.top-1,`${label}: ${b.id} starts above earlier ${a.id}: ${JSON.stringify({a,b})}`);
  }
  const answer=panels[0];
  if(!answer.fixed){
   const fullWidth=Math.abs(answer.width-boardWidth)<=2;
   const hasRightNeighbor=panels.slice(1).some(p=>p.left>=answer.right-2&&p.top<answer.bottom-2&&answer.top<p.bottom-2);
   assert.ok(fullWidth||hasRightNeighbor,`${label}: unfixed answer is stranded next to an empty right column: ${JSON.stringify({boardWidth,panels})}`);
  }
 };
 const browser=await pool.acquire();
 try{
  const autoDoc=makeOverview('board-order-auto',sevenPanels());
  await inspectPublicHtml(browser,{artifactPath:artifact('board-order-auto',renderExplainer(autoDoc,{sourceText:JSON.stringify(autoDoc)})),width:1440,theme:'light',keyboard:false});
  const autoLayout=await measureBoard(browser);
  assertBoardContracts(autoLayout,'auto-7');
  assert.ok(autoLayout.panels.some(left=>autoLayout.panels.filter(right=>right.left>=left.right-2&&right.top<left.bottom-2&&left.top<right.bottom-2).length>=2),`auto-7: expected tall-left + stacked-right packing: ${JSON.stringify(autoLayout.panels)}`);

  await browser.resetPage();
  const forcedDoc=makeOverview('board-order-forced-2col',sevenPanels(6));
  await inspectPublicHtml(browser,{artifactPath:artifact('board-order-forced-2col',renderExplainer(forcedDoc,{sourceText:JSON.stringify(forcedDoc)})),width:1440,theme:'light',keyboard:false});
  const forcedLayout=await measureBoard(browser);
  assertBoardContracts(forcedLayout,'forced-2col');
  const expected6=forcedLayout.col*6+forcedLayout.gap*5;
  for(const panel of forcedLayout.panels.slice(1))assert.ok(Math.abs(panel.width-expected6)<=1,`forced-2col: ${panel.id} expected span 6 (${expected6}), got ${panel.width}`);
  assert.ok(forcedLayout.panels.some(left=>forcedLayout.panels.filter(right=>right.left>=left.right-2&&right.top<left.bottom-2&&left.top<right.bottom-2).length>=2),`forced-2col: expected tall-left + stacked-right packing: ${JSON.stringify(forcedLayout.panels)}`);

  await browser.resetPage();
  const threeColDoc=makeOverview('board-order-3col-middle',[
   {id:'p1',title:'Ingest check',span:4,blocks:[prose('c1','Validate payload schema.')]},
   {id:'p2',title:'Routing rules',span:4,blocks:[bullets('c2',8,'Routing')]},
   {id:'p3',title:'Quota check',span:4,blocks:[prose('c3','Verify tenant quota.')]},
   {id:'p4',title:'Queue commit',span:4,blocks:[prose('c4','Commit request to queue.')]},
  ],12);
  await inspectPublicHtml(browser,{artifactPath:artifact('board-order-3col-middle',renderExplainer(threeColDoc,{sourceText:JSON.stringify(threeColDoc)})),width:1440,theme:'light',keyboard:false});
  const threeColLayout=await measureBoard(browser);
  assertBoardContracts(threeColLayout,'three-col');
  const expected4=threeColLayout.col*4+threeColLayout.gap*3;
  assert.ok(Math.abs(threeColLayout.panels[0].width-threeColLayout.boardWidth)<=2,'three-col: fixed answer span 12 should fill board width');
  for(const panel of threeColLayout.panels.slice(1))assert.ok(Math.abs(panel.width-expected4)<=1,`three-col: ${panel.id} expected span 4 (${expected4}), got ${panel.width}`);
  const p2=threeColLayout.panels.find(p=>p.id==='p2'),p4=threeColLayout.panels.find(p=>p.id==='p4');
  assert.ok(p4.left>=p2.right-2||p4.top>=p2.bottom-1,`three-col: p4 must not sit beside and left of tall p2: ${JSON.stringify({p2,p4,panels:threeColLayout.panels})}`);

  const stretchDoc=makeOverview('board-order-3panel-stretch',[
   {id:'p1',title:'Intake check',span:6,blocks:[prose('s1','Validate order fields.')]},
   {id:'p2',title:'Inventory lock',span:6,blocks:[prose('s2','Reserve stock units.')]},
   {id:'p3',title:'Shipping handoff',span:6,blocks:[prose('s3','Queue carrier pickup.')]},
  ]);
  stretchDoc.answer.summary='Orders flow cleanly from intake to shipping.';
  const stretchFile=artifact('board-order-3panel-stretch',renderExplainer(stretchDoc,{sourceText:JSON.stringify(stretchDoc)}));
  for(const width of [1440,1280]){
   await browser.resetPage();
   await inspectPublicHtml(browser,{artifactPath:stretchFile,width,theme:'light',keyboard:false});
   const stretchLayout=await measureBoard(browser);
   assertBoardContracts(stretchLayout,`three-panel-stretch-${width}`);
   const [,s1,s2,s3]=stretchLayout.panels;
   assert.ok(Math.abs(s1.bottom-s2.bottom)<=1&&s2.bottom<=s3.top+1,`three-panel-stretch-${width}: p1/p2 should stay aligned above p3: ${JSON.stringify({s1,s2,s3})}`);
  }

  await browser.resetPage();
  const threeColStretchDoc=makeOverview('board-order-3col-stretch',[
   {id:'p1',title:'Routing rules',span:4,blocks:[bullets('t1',8,'Routing')]},
   {id:'p2',title:'Quota check',span:4,blocks:[prose('t2','Verify tenant quota.')]},
   {id:'p3',title:'Fraud screen',span:4,blocks:[prose('t3','Score order risk.')]},
   {id:'p4',title:'Queue commit',span:4,blocks:[prose('t4','Commit request to queue.')]},
  ],12);
  await inspectPublicHtml(browser,{artifactPath:artifact('board-order-3col-stretch',renderExplainer(threeColStretchDoc,{sourceText:JSON.stringify(threeColStretchDoc)})),width:1440,theme:'light',keyboard:false});
  assertBoardContracts(await measureBoard(browser),'three-col-stretch');

  await browser.resetPage();
  const gapFillDoc=makeOverview('board-order-gap-fill-stretch',[
   {id:'p1',title:'Order intake',span:8,blocks:[prose('g1','Parse incoming payload.')]},
   {id:'p2',title:'Stock check',span:4,blocks:[prose('g2','Confirm warehouse count.')]},
   {id:'p3',title:'Payment ledger',span:8,blocks:[prose('g3','Write authorized charge.')]},
   {id:'p4',title:'Manifest build',span:8,blocks:[prose('g4','Assemble packing list.')]},
   {id:'p5',title:'Label print',span:4,blocks:[prose('g5','Generate carrier label.')]},
  ],12);
  await inspectPublicHtml(browser,{artifactPath:artifact('board-order-gap-fill-stretch',renderExplainer(gapFillDoc,{sourceText:JSON.stringify(gapFillDoc)})),width:1440,theme:'light',keyboard:false});
  assertBoardContracts(await measureBoard(browser),'gap-fill-stretch');
 }finally{await browser.close();}
});

test('Explainer toolbar and menus remain inside narrow viewports',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 await forEachBrowserCase(['en','zh-CN'],async(locale,directory)=>{
  const browser=await pool.acquire();
  try {
   const document=formalDocument();document.meta.locale=locale;
   const file=artifact('toolbar-'+locale,renderExplainer(document),directory);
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
  } finally { await browser.close(); }
 });
});

async function clipChains(artifact){
 const css=`<style>body{margin:0;font:16px sans-serif}.port{margin:20px 40px;width:500px;height:100px;overflow:auto}.wide{width:1800px;height:60px;position:relative}.far{position:absolute;left:1400px;width:80px}.crop{overflow:hidden}.nested{width:300px;height:70px;overflow:auto}.rtl{direction:rtl}.own-crop{width:100px;overflow:hidden;white-space:nowrap}</style>`;
 const positive=artifact('real-clips',`<!doctype html><html><head>${css}</head><body><div class=port><pre class=wide><code class=far>token</code></pre></div><div class=port><table style="width:1800px;table-layout:fixed"><tr><td style="width:1700px">first cell</td><td>small cell</td></tr></table></div><div class=port><svg width=1800 height=60><rect x=1400 y=10 width=80 height=40 /><text x=1410 y=35>SVG label</text></svg></div><div class="port crop"><div class=wide><span class=far>hidden text</span></div></div><div class=port><div class=nested><div class=wide><span class=far style="transform:translateX(50px)">nested transform</span></div></div></div><div class="port rtl"><div class=wide><span class=far style=left:0>RTL text</span></div></div><div class=port style="transform:translateX(20px)"><span style="position:fixed;left:1400px;width:80px">contained fixed</span></div><p class=own-crop>A sentence whose content exceeds its own hidden box.</p></body></html>`);
 const escaped=artifact('escaping-clips',`<!doctype html><html><head>${css} <style>html,body{overflow-x:hidden}</style></head><body><div class="port crop"><span style="position:absolute;left:1400px;width:80px">absolute escape</span><span style="position:fixed;left:-150px;top:120px;width:80px">fixed escape</span></div><div style="position:fixed;left:1300px;top:250px;width:500px;overflow:auto"><span>scrollport escape</span></div><div style="position:relative;left:1350px;top:350px;width:80px">normal content escape</div></body></html>`);
 const browser=await pool.acquire();try {
  const clipped=await inspectPublicHtml(browser,{artifactPath:positive,width:1280,keyboard:false});assert.equal(clipped.scrollWidth,1280);assert.deepEqual(clipped.overflowElements,[],JSON.stringify(clipped.overflowElements));assert.equal(clipped.measurementMethod.clipping,'native-intersection-observer-expanded-root');assert.ok(clipped.measurementMethod.limits.length);
  const record=text=>clipped.localClipping.find(e=>e.text===text);assert.equal(record('token').access,'manual-scroll',JSON.stringify(record('token')));assert.equal(record('small cell').access,'manual-scroll',JSON.stringify(record('small cell')));assert.equal(record('SVG label').access,'manual-scroll',JSON.stringify(record('SVG label')));assert.equal(record('hidden text').access,'clipped-no-manual-scroll');assert.equal(record('nested transform').access,'manual-scroll');assert.ok(record('RTL text'));assert.equal(clipped.localClipping.find(e=>e.ownContentClipped).access,'clipped-no-manual-scroll');
  const spill=await inspectPublicHtml(browser,{artifactPath:escaped,width:1280,keyboard:false});for(const text of ['absolute escape','fixed escape','scrollport escape'])assert.ok(spill.overflowElements.some(e=>e.text===text),`Actual visible spill must report ${text}: ${JSON.stringify(spill.overflowElements)}`);
  assert.ok(!spill.overflowElements.some(e=>e.text==='normal content escape'),'Body clipping genuinely crops normal content');assert.ok(spill.localClipping.some(e=>e.text==='normal content escape'&&e.access!=='manual-scroll'));const hard=artifact('document-spill',`<!doctype html><html><body><div style="width:1800px;height:40px">real document width</div><span style="display:block;width:80px;transform:translateX(1350px)">transformed escape</span></body></html>`);const extent=await inspectPublicHtml(browser,{artifactPath:hard,width:1280,keyboard:false});assert.ok(extent.scrollWidth>1280);assert.ok(extent.overflowElements.some(e=>e.text==='transformed escape'));
 }finally{await browser.close();}
}

async function readingContracts(artifact){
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
 const browser = await pool.acquire();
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
}

async function systemTheme(artifact){
 const file=artifact('system-theme',`<!doctype html><html><head>${style}<style>body[data-light]{background:white;color:black}.small{font-size:8px}.under{position:absolute;left:40px;top:220px}.cover{position:absolute;left:40px;top:220px;width:120px;height:30px;background:red}</style></head><body><button>Same label</button><button>Same label</button><div role=button tabindex=-1>Same label</div><p class=small>Small text</p><button class=under>Covered</button><div class=cover></div><script>window.artifactRan=true;window.seenStored=localStorage.getItem('chosen-theme');if(new URL(location.href).searchParams.has('theme'))document.documentElement.dataset.theme=new URL(location.href).searchParams.get('theme');else document.documentElement.dataset.theme=localStorage.getItem('chosen-theme')||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light');localStorage.setItem('chosen-theme','light');</script></body></html>`);
 const browser=await pool.acquire();try {
  const queried=await inspectPublicHtml(browser,{artifactPath:file,width:1280,theme:'light'});assert.match(queried.navigationUrl,/theme=light/);assert.equal(queried.fontReadiness.status,'loaded');
  const system=await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme:'dark',themeControl:'system'});assert.equal(new URL(system.navigationUrl).search,'');assert.equal(system.resolvedTheme,'dark');assert.equal(await pageValue(browser,'window.seenStored'),null);assert.equal(system.fontReadiness.status,'loaded');
  const missing=system.keyboardTraversal.missing.find(e=>e.tag==='DIV');assert.ok(missing.stableComponent);assert.equal(missing.text,'Same label');assert.equal(missing.href,null);assert.equal(queried.keyboardTraversal.missing.find(e=>e.tag==='DIV').stableComponent,missing.stableComponent);assert.ok(system.keyboardIssues.every(e=>e.stableComponent));assert.ok(system.occluded.every(e=>e.stableComponent));assert.ok(system.smallText.every(e=>e.stableComponent));
  const duplicates=await pageValue(browser,"Array.from(document.querySelectorAll('button')).filter(e=>e.textContent==='Same label').map(e=>e.dataset.qaPath)");assert.equal(new Set(duplicates).size,2,'Two buttons with the same label have different generic DOM paths');
  await browser.resetPage();const disabled=await inspectPublicHtml(browser,{artifactPath:file,width:1440,theme:'dark',themeControl:'system',javascript:false,keyboard:false});assert.equal(await pageValue(browser,'Boolean(window.artifactRan)'),false);assert.equal(disabled.fontReadiness.status,'loaded');assert.equal(disabled.measurementMethod.clipCoverage,'not-measured-script-disabled');assert.equal(disabled.measurementMethod.documentExtentMeasured,true);assert.equal(disabled.background,'rgb(23, 23, 23)');
 }finally{await browser.close();}
}
async function keyboardTraversalStops(artifact){
 const browser=await pool.acquire();try {
  const unkeyedPage=artifact('kb-unkeyed-stops',`<!doctype html><html><head>${style}<style>pre{width:120px;height:60px;overflow:auto}</style></head><body><button id="lead">Lead</button><svg width="240" height="60"><g id="g1"><rect width="40" height="40"/></g><g id="g2"><rect x="50" width="40" height="40"/></g><g id="g3"><rect x="100" width="40" height="40"/></g><g id="g4"><rect x="150" width="40" height="40"/></g></svg><pre><code>${'very_long_scrollable_code_token_'.repeat(6)}</code></pre><pre><code>${'another_long_scrollable_code_token_'.repeat(6)}</code></pre><a id="trailing" href="#lead">Trailing link</a><script>for(const id of ['g1','g2','g3','g4'])document.getElementById(id).addEventListener('focus',()=>{});</script></body></html>`);
  const unkeyed=await inspectPublicHtml(browser,{artifactPath:unkeyedPage,width:1280,theme:'light'});
  assert.equal(unkeyed.keyboardTraversal.ok,true,JSON.stringify(unkeyed.keyboardTraversal));
  assert.equal(unkeyed.keyboardTraversal.reached,unkeyed.controlCount);
  assert.ok(unkeyed.keyboardTraversal.unkeyedStops>=6,JSON.stringify(unkeyed.keyboardTraversal));
  assert.equal(unkeyed.keyboardTraversal.stopReason,'all-reached');

  await browser.resetPage();
  const reusedCardPage=artifact('kb-reused-card',`<!doctype html><html><head>${style}</head><body>${[1,2,3,4,5].map(i=>`<a class="opener" href="#target-${i}">Cite ${i}</a>`).join('')}<button id="after-cites">After cites</button><div id="shared-card" hidden><a id="card-link-1" href="#card-1">Card 1</a><a id="card-link-2" href="#card-2">Card 2</a></div><script>const card=document.getElementById('shared-card'),links=[document.getElementById('card-link-1'),document.getElementById('card-link-2')];let opener=null;document.querySelectorAll('.opener').forEach(el=>el.addEventListener('focus',()=>{opener=el;card.hidden=false;}));document.addEventListener('keydown',event=>{if(event.key!=='Tab'||event.shiftKey||card.hidden||!opener)return;if(event.target===opener){event.preventDefault();links[0].focus();}else if(event.target===links[1]){opener.focus();card.hidden=true;}});</script></body></html>`);
  const reused=await inspectPublicHtml(browser,{artifactPath:reusedCardPage,width:1280,theme:'light'});
  assert.equal(reused.keyboardTraversal.ok,true,JSON.stringify(reused.keyboardTraversal));
  assert.equal(reused.keyboardTraversal.reached,reused.controlCount);
  assert.equal(reused.keyboardTraversal.stopReason,'all-reached');

  await browser.resetPage();
  const unreachablePage=artifact('kb-unreachable',`<!doctype html><html><head>${style}<style>pre{width:120px;height:60px;overflow:auto}</style></head><body><button>Lead</button><svg width="240" height="60"><g id="g1"><rect width="40" height="40"/></g><g id="g2"><rect x="50" width="40" height="40"/></g><g id="g3"><rect x="100" width="40" height="40"/></g><g id="g4"><rect x="150" width="40" height="40"/></g></svg><pre><code>${'very_long_scrollable_code_token_'.repeat(6)}</code></pre><button tabindex="-1">Unreachable</button><script>for(const id of ['g1','g2','g3','g4'])document.getElementById(id).addEventListener('focus',()=>{});</script></body></html>`);
  const unreachable=await inspectPublicHtml(browser,{artifactPath:unreachablePage,width:1280,theme:'light'});
  assert.equal(unreachable.keyboardTraversal.ok,false,JSON.stringify(unreachable.keyboardTraversal));
  assert.deepEqual(unreachable.keyboardTraversal.missing.map(m=>m.label),['Unreachable']);
  assert.ok(['document-end','cycle'].includes(unreachable.keyboardTraversal.stopReason),JSON.stringify(unreachable.keyboardTraversal));

  await browser.resetPage();
  const trapPage=artifact('kb-focus-trap',`<!doctype html><html><head>${style}</head><body><button id="trap-a">Trap A</button><button id="trap-b">Trap B</button><button id="after-trap">After trap</button><script>const a=document.getElementById('trap-a'),b=document.getElementById('trap-b');b.addEventListener('keydown',event=>{if(event.key==='Tab'&&!event.shiftKey){event.preventDefault();a.focus();}});</script></body></html>`);
  const trapped=await inspectPublicHtml(browser,{artifactPath:trapPage,width:1280,theme:'light'});
  assert.equal(trapped.keyboardTraversal.ok,false,JSON.stringify(trapped.keyboardTraversal));
  assert.equal(trapped.keyboardTraversal.stopReason,'cycle');
  assert.deepEqual(trapped.keyboardTraversal.missing.map(m=>m.label),['After trap']);

  await browser.resetPage();
  const emptyPage=artifact('kb-empty',`<!doctype html><html><head>${style}</head><body><h1>Static page</h1><p>No controls here.</p></body></html>`);
  const empty=await inspectPublicHtml(browser,{artifactPath:emptyPage,width:1280,theme:'light'});
  assert.equal(empty.keyboardTraversal.ok,true);
  assert.equal(empty.keyboardTraversal.count,0);
  assert.equal(empty.keyboardTraversal.reached,0);
  assert.deepEqual(empty.keyboardTraversal.missing,[]);
 }finally{await browser.close();}
}
test('snippet copy reports confirmed writes and handles unavailable clipboards',{skip:!chrome},async()=>{
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const browser=await pool.acquire();
 const literal='const message = "literal <&> 中文";\r\nconsole.log(message);\n';
 const doc=formalDocument();
 doc.panels[0].blocks.push({id:'copy-example',type:'snippet',title:'Complete example',language:'js',text:literal});
 const file=artifact('clipboard',renderExplainer(doc,{sourceText:JSON.stringify(doc)}));
 try {
  for(const mode of ['success','missing','rejected','throws']) {
   await browser.resetPage();
   await inspectPublicHtml(browser,{artifactPath:file,width:390,keyboard:false});
   await pageValue(browser,`(() => {
    window.written=[];
    const mode=${JSON.stringify(mode)};
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:mode==='missing'?undefined:{writeText(value){
     written.push(value);
     if(mode==='throws')throw new Error('Controlled synchronous failure');
     if(mode==='rejected')return Promise.reject(new Error('Controlled rejection'));
     return new Promise(resolve=>window.finishCopy=resolve);
    }}});
   })()`);
   if(mode==='success') {
    await pageValue(browser,`(() => {
     const node=document.querySelector('#copy-example pre code').firstChild, range=document.createRange();
     range.setStart(node,0);range.setEnd(node,5);getSelection().removeAllRanges();getSelection().addRange(range);
    })()`);
    await pageValue(browser,'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await keyboardActivate(browser,'.ask-floating');
    await pageValue(browser,`document.querySelector('.ask-dialog textarea').value='Why const?'`);
    await keyboardActivate(browser,'.ask-dialog [type=submit]');
    await pageValue(browser,`new Promise(resolve=>{const dialog=document.querySelector('.ask-dialog');
     if(!dialog.open)resolve();else dialog.addEventListener('close',()=>resolve(),{once:true});})`);
    await keyboardActivate(browser,'[aria-controls=explainer-follow-up-list]');
    assert.ok(await pageValue(browser,`document.querySelector('#copy-example pre code .follow-up-marker')?.checkVisibility()`));
   }
   await keyboardActivate(browser,'[data-copy]');
   const label=()=>pageValue(browser,'document.querySelector("[data-copy]").textContent');
   assert.equal(await label(),'Copy');
   if(mode==='success') {
    await pageValue(browser,'finishCopy()');
    assert.equal(await label(),'Copied');
    assert.deepEqual(await pageValue(browser,'written'),[literal]);
   } else {
    assert.match(await pageValue(browser,'document.querySelector("#toast").textContent'),/^Copy failed/);
   }
  }
 } finally { await browser.close(); }
});

function followUpCount(read,selector,count) {
 return read(`new Promise(resolve=>{
  const toggle=document.querySelector(${JSON.stringify(selector)}),suffix=' (${count})';
  if(toggle.textContent.endsWith(suffix)){resolve(toggle.textContent);return;}
  const finish=()=>{clearTimeout(timeout);observer.disconnect();resolve(toggle.textContent);};
  const observer=new MutationObserver(()=>{if(toggle.textContent.endsWith(suffix))finish();});
  const timeout=setTimeout(finish,4000);
  observer.observe(toggle,{childList:true,subtree:true});
 })`);
}

test('Explainer follow-ups survive file reload and keep repeated source selections distinct',{skip:!chrome},async()=>{
 const doc=formalDocument();
 doc.meta.title='Why does `flush()` **wait**?[](source:example)';
 doc.panels[0].title='Why `why` panel?[](source:example)';
 doc.panels[0].blocks=[
  {id:'first-quote',type:'prose',text:'Repeated **phrase** in the first location.'},
  {id:'second-quote',type:'prose',text:'Repeated **phrase** in the second location.'},
 ];
 doc.panels.push({id:'later',title:'More context',blocks:Array.from({length:8},(_,i)=>({
  id:`context-${i}`,type:'prose',text:'This later material keeps the quoted text away from the end of the page. It gives the reader some room to return to the exact earlier passage.',
 }))});
 const file=await generateFollowUpPage(doc,'follow ups 中文');
 const otherFile=await generateFollowUpPage(doc,'same title different file');
 const browser=await pool.acquire();
 const toggle='[aria-controls=explainer-follow-up-list]', list='#explainer-follow-up-list', annotation='#explainer-follow-up-annotation';
 const composer='.ask-dialog:has(#explainer-follow-up-composer-title)', area=`${composer} textarea`;
 const read=expression=>pageValue(browser,expression);
 const activate=(selector,key)=>keyboardActivate(browser,selector,key);
 const enter=async value=>{ await read(`document.querySelector('${area}').value=${JSON.stringify(value)}`); };
 const nextPaint=()=>read('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 const closeComposer=async () => {
  const failure=await read(`new Promise(resolve=>{
   const dialog=document.querySelector('${composer}');
   if(!dialog.open){resolve(null);return;}
   const timeout=setTimeout(()=>resolve({note:dialog.querySelector('.ask-note').textContent,
    body:dialog.querySelector('textarea').value,active:document.activeElement.outerHTML.slice(0,200)}),4000);
   dialog.addEventListener('close',()=>{clearTimeout(timeout);resolve(null);},{once:true});
  })`);
  assert.equal(failure,null,JSON.stringify(failure));
 };
 const selectQuote=async (block,touch=false)=>{
  await read(`(() => {
   const p=document.querySelector('${block} p');
   p.scrollIntoView({block:'center'});
   const range=document.createRange();
   range.setStart(p.firstChild,0);range.setEnd(p.querySelector('strong').firstChild,6);
   getSelection().removeAllRanges();getSelection().addRange(range);
  })()`);
  await nextPaint();
  if(touch) {
   const point=await read(`(() => {const box=document.querySelector('.ask-floating').getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2};})()`);
   const session=await browser.sessionPromise;
   await browser.cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true},session);
   await browser.cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]},session);
   await browser.cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]},session);
   await browser.cdp.send('Emulation.setTouchEmulationEnabled',{enabled:false},session);
  } else await activate('.ask-floating');
  assert.equal(await read(`document.querySelector('${composer} blockquote').textContent`),'Repeated phrase');
 };
 const clipboard=async () => {
  await read(`(() => {window.writes=[]; window.clip='before saving'; window.rejectCopy=false;
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(text){
    writes.push(text);if(rejectCopy)return Promise.reject(new DOMException('Denied','NotAllowedError'));
    clip=text;return Promise.resolve();
   }}});})()`);
 };
 try {
  const initial=await inspectPublicHtml(browser,{artifactPath:file,width:390,keyboard:false});
  assert.deepEqual(initial.consoleErrors,[]);
  await clipboard();
  await activate(toggle);
  assert.equal(await read(`document.querySelector('${list} header p').textContent`),'No saved follow-ups.');
  assert.equal(await read(`document.querySelector('${list} header button').disabled`),true);
  await activate(toggle);
  await selectQuote('#second-quote',true);
  await enter('Second position, first question <&> 中文');
  const session=await browser.sessionPromise;
  for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{
   type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:2,
  },session);
  await closeComposer();
  assert.equal(await read('clip'),'before saving');
  assert.equal(await read('writes.length'),0);
  await activate(toggle);
  await selectQuote('#second-quote');
  await enter('Second position, second question');
  await activate(`${composer} [type=submit]`);
  await closeComposer();
  await activate('#why .ask-button');
  await activate(`${composer} [data-chip]:nth-child(2)`,' ');
  await activate(`${composer} [type=submit]`);
  await closeComposer();
  assert.equal(await read('document.activeElement.matches("#why .ask-button")'),true);

  await followUpNavigation(browser,'Page.reload',{ignoreCache:true});
  await nextPaint();
  await clipboard();
  await read(`document.querySelector('${toggle}').click()`);
  const markerText=region=>read(`[...document.querySelectorAll('${region} .follow-up-marker')].filter(e=>e.checkVisibility({visibilityProperty:true})).map(e=>e.textContent)`);
  assert.deepEqual(await markerText('#first-quote'),[]);
  assert.deepEqual(await markerText('#second-quote'),['2','3']);
  assert.deepEqual(await markerText('#why .panel-head'),['1']);
  assert.deepEqual(await read(`(() => {
   const ranges=[...CSS.highlights.get('archify-follow-ups')], first=document.querySelector('#first-quote'), second=document.querySelector('#second-quote');
   return {text:ranges.map(range=>range.toString()).join(''),
    secondOnly:ranges.every(range=>second.contains(range.commonAncestorContainer)&&!range.intersectsNode(first))};
  })()`),{text:'Repeated phrase',secondOnly:true});
  const marker=number=>`.follow-up-marker[aria-label="Ask ${number}"]`;
  const shown=()=>read(`document.querySelector('${annotation} .follow-up-body').textContent`);
  await activate(marker(2));
  assert.equal(await shown(),'Second position, first question <&> 中文');
  await keyboardPress(browser,'Escape');
  assert.equal(await read(`document.activeElement.matches('${marker(2)}')`),true);
  await activate(marker(3));
  assert.equal(await shown(),'Second position, second question');
  await keyboardPress(browser,'Escape');
  await activate(marker(1));
  assert.equal(await shown(),'Go deeper');
  assert.match(await read('getComputedStyle(document.querySelector("#why")).borderColor'),/168, 68, 91/);
  await keyboardPress(browser,'Escape');

  await read('document.querySelector("#second-quote").scrollIntoView({block:"start"})');
  const quoteTop='document.querySelector("#second-quote p").getBoundingClientRect().top';
  const readingBefore=await read(quoteTop);
  await read(`document.querySelector('${toggle}').click()`);
  const readingAfter=await read(quoteTop);
  assert.ok(Math.abs(readingAfter-readingBefore)<=1,`toggling preserves the visible passage: ${readingBefore}px → ${readingAfter}px`);
  assert.deepEqual(await markerText('#why'),[]);
  assert.equal(await read('CSS.highlights.has("archify-follow-ups")'),false);
  await activate(toggle);
  await activate(`${list} li button:nth-of-type(1)`);
  assert.equal(await shown(),'Go deeper');
  await activate(`${annotation} footer button:first-child`);
  await enter('Panel question edited');
  await activate(`${composer} [type=submit]`);
  await closeComposer();
  assert.equal(await shown(),'Panel question edited');
  await keyboardPress(browser,'Escape');
  await selectQuote('#first-quote');
  await enter('First position, third saved');
  await activate(`${composer} [type=submit]`);
  await closeComposer();

  const copy=`${list} > header button`;
  await activate(copy);
  const payload=await read('clip');
  assert.match(payload,/^Page: "Why does flush\(\) wait\?"\nFile: .*follow ups 中文\.html\n/);
  assert.equal(payload.split('Panel 1 · Why why panel? (ID: why)').length-1,1);
  assert.equal(payload.split('Quote: "Repeated phrase"').length-1,2);
  assert.equal(payload.split('patch explainer').length-1,1);
  assert.deepEqual(payload.split('\n').filter(line=>/^\d+\. /.test(line)),[
   '1. Panel question edited','2. First position, third saved','3. Second position, first question <&> 中文','4. Second position, second question',
  ]);
  assert.match(await read('document.querySelector("#toast").textContent'),/Copied 4 follow-ups/);
  const copyFourth=`${list} [aria-label="Copy question 4"]`;
  await activate(copyFourth,' ');
  const single=await read('clip');
  assert.deepEqual(single.split('\n'),[
   'Page: "Why does flush() wait?"',`File: ${file}`,'',
   'Where: Panel 1 · Why why panel? (ID: why)','Quote: "Repeated phrase"',
   '4. Second position, second question','','Use Archify panel replacement (patch explainer), keeping numbered panel IDs.',
  ]);
  assert.equal(await read('document.querySelector("#toast").textContent'),'Copied 1 follow-up.');
  assert.equal(await read(`document.querySelector('${annotation}').hidden`),true);
  await read('rejectCopy=true');
  await activate(copyFourth);
  const manual='dialog:has(#explainer-follow-up-copy-title)';
  assert.deepEqual(await read(`(() => {const area=document.querySelector('${manual} textarea');
   return [area.value,area.selectionStart,area.selectionEnd,area===document.activeElement];})()`),[single,0,single.length,true]);
  await keyboardPress(browser,'Escape');
  assert.equal(await read(`document.activeElement.matches('${copyFourth}')`),true);
  await activate(marker(4));
  await activate(`${annotation} footer button:first-child`);
  await enter('Draft stays after storage fails');
  await read(`window.originalSet=Storage.prototype.setItem;Storage.prototype.setItem=function(){
   throw new DOMException('Denied','QuotaExceededError');
  };`);
  await activate(`${composer} [type=submit]`);
  await closeComposer();
  assert.equal(await shown(),'Draft stays after storage fails');
  assert.match(await read('document.querySelector("#toast").textContent'),/This page only/);
  await keyboardPress(browser,'Escape');
  await activate(copy);
  assert.match(await read(`document.querySelector('${manual} textarea').value`),/Draft stays after storage fails/);
  await keyboardPress(browser,'Escape');
  await read('Storage.prototype.setItem=originalSet');
  await followUpNavigation(browser,'Page.reload',{ignoreCache:true});
  await nextPaint();
  await activate(toggle);
  await activate(marker(4));
  assert.equal(await shown(),'Second position, second question');
  await activate(`${annotation} footer button:last-child`);
  assert.match(await followUpCount(read,toggle,3),/\(3\)/);
  assert.deepEqual(await markerText('#second-quote'),['3']);

  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:otherFile,width:320,keyboard:false});
  assert.match(await read(`document.querySelector('${toggle}').textContent`),/\(0\)/);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:file,width:320,keyboard:false});
  await activate(toggle);
  await activate(marker(3));
  await activate('[data-theme-choice=dark]');
  await activate(marker(3));
  const narrow=await read(`(() => {const r=document.querySelector('${annotation}').getBoundingClientRect();
    return {theme:document.documentElement.dataset.theme,contained:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,
    pageFits:document.documentElement.scrollWidth===innerWidth};})()`);
  assert.deepEqual(narrow,{theme:'dark',contained:true,pageFits:true});

  doc.panels[0].blocks[1].text='This is a different passage. The retained phrase is only in the first location.';
  await generateFollowUpPage(doc,'follow ups 中文');
  await followUpNavigation(browser,'Page.reload',{ignoreCache:true});
  await activate(toggle);
  assert.deepEqual(await markerText('#second-quote'),[]);
  assert.match(await read(`document.querySelector('${list}').textContent`),/Original text location changed/);
  await activate(`${list} li:last-child button`);
  assert.equal(await shown(),'Second position, first question <&> 中文');
  assert.equal(await read(`document.querySelector('${annotation} blockquote').textContent`),'Repeated phrase');
 } finally { await browser.close(); }
});

test('Explainer follow-up identity scopes hosted pages by address and document ID',{skip:!chrome},async()=>{
 const doc=formalDocument();
 doc.meta.locale='zh-CN';
 const first=await generateFollowUpPage(doc,'hosted-first');
 doc.meta.id='another-doc';
 const replacement=await generateFollowUpPage(doc,'hosted-replacement');
 let replaced=false;
 const server=createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end(fs.readFileSync(replaced?replacement:first));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await pool.acquire();
 const base=`http://127.0.0.1:${server.address().port}`;
 const url=variant=>`${base}/one?edition=a%20b${variant || ''}`;
 const openTab=async location=>{
  const {targetId}=await browser.cdp.send('Target.createTarget',{url:'about:blank',browserContextId:browser.browserContextId});
  const {sessionId}=await browser.cdp.send('Target.attachToTarget',{targetId,flatten:true});
  const tab={cdp:browser.cdp,sessionPromise:Promise.resolve(sessionId),targetId};
  await browser.cdp.send('Page.enable',{},sessionId);
  await followUpNavigation(tab,'Page.navigate',{url:location});
  return tab;
 };
 try {
  await followUpNavigation(browser,'Page.navigate',{url:url('&theme=light')});
  // Seed the preview's original keys and exact text-index format without using current reader helpers.
  const previewAnchor=number=>{
   const before='Why does it work?\nA cached read takes ',quote=number ? `5ms[${number}]` : '5ms',after='.';
   const text=before+quote+after;
   let hash=2166136261;
   for(const character of text)hash=Math.imul(hash^character.charCodeAt(0),16777619);
   return {start:before.length,end:before.length+quote.length,quote,before,after,
    fingerprint:`${text.length}:${hash>>>0}`,uniqueContext:true,...(!number && {version:2})};
  };
  const previewPrefix=`archify-follow-ups:v1:${JSON.stringify(['browser-case',url('&theme=light')])}:`;
  const previewRecords=['旧版原问','旧版失效原问','上一候选问题'].map((body,index)=>({
   panelId:'why',title:'Why does it work?',number:'1',anchor:previewAnchor([1,2,null][index]),body,saved:index+1,
  }));
  for(const [index,record] of previewRecords.entries()) {
   await pageValue(browser,`localStorage.setItem(${JSON.stringify(previewPrefix+String(index).padStart(32,'0'))},${JSON.stringify(JSON.stringify(record))})`);
  }
  await followUpNavigation(browser,'Page.navigate',{url:url('&theme=dark#why')});
  await keyboardActivate(browser,'#why .ask-button');
  await keyboardActivate(browser,'.ask-dialog [data-chip]');
  await keyboardActivate(browser,'.ask-dialog [type=submit]');
  await pageValue(browser,`new Promise(resolve=>{const el=document.querySelector('#explainer-follow-up-composer-title').closest('dialog');
   if(!el.open)resolve();else el.addEventListener('close',()=>resolve(),{once:true});})`);
  await pageValue(browser,`(() => {
   const label=document.querySelector('#claim .typical'),range=document.createRange();
   label.scrollIntoView({block:'center'});range.selectNodeContents(label);
   getSelection().removeAllRanges();getSelection().addRange(range);
  })()`);
  await pageValue(browser,'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await keyboardActivate(browser,'.ask-floating');
  await pageValue(browser,`document.querySelector('.ask-dialog[open] textarea').value='本版新问'`);
  await keyboardActivate(browser,'.ask-dialog[open] [type=submit]');
  await pageValue(browser,`new Promise(resolve=>{const dialog=document.querySelector('#explainer-follow-up-composer-title').closest('dialog');
   if(!dialog.open)resolve();else dialog.addEventListener('close',()=>resolve(),{once:true});})`);
  const toggle='document.querySelector("[aria-controls=explainer-follow-up-list]").textContent';
  assert.equal(await pageValue(browser,toggle),'查看追问（5）');
  await keyboardActivate(browser,'[aria-controls=explainer-follow-up-list]');
  assert.deepEqual(await pageValue(browser,`[...document.querySelectorAll('#claim .follow-up-markers')].map(run=>[...run.querySelectorAll('button')].map(button=>button.textContent))`),[['2','3','4']]);
  assert.equal(await pageValue(browser,`[...CSS.highlights.get('archify-follow-ups')].map(range=>range.toString()).join('')`),'5ms');
  await pageValue(browser,`(() => {
   window.copiedQuestions='';
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(text){copiedQuestions=text;return Promise.resolve();}}});
  })()`);
  await keyboardActivate(browser,'.follow-up-list > header button');
  const copied=await pageValue(browser,'copiedQuestions');
  assert.match(copied,/引用：「5ms\[1\]」\n2\. 旧版原问/);
  assert.match(copied,/引用：「5ms」\n3\. 上一候选问题\n4\. 本版新问/);
  assert.match(copied,/引用：「5ms\[2\]」\n5\. 旧版失效原问/);
  await pageValue(browser,`[...document.querySelectorAll('.follow-up-list li button')].find(button=>button.textContent==='4. 本版新问').click()`);
  assert.equal(await pageValue(browser,`document.querySelector('#claim .follow-up-marker[aria-expanded="true"]').textContent`),'4');
  assert.equal(await pageValue(browser,`document.querySelector('.follow-up-annotation blockquote').textContent`),'5ms');
  const listText=await pageValue(browser,'document.querySelector(".follow-up-list").innerText');
  assert.match(listText,/旧版失效原问.*原文位置已变化/s);
  assert.match(listText,/5ms\[2\]/);
  for(const distinct of [`${base}/two?edition=a%20b`,`${base}/one?edition=a+b`,`${base}/one?edition=z`,url('&theme=content')]) {
   await followUpNavigation(browser,'Page.navigate',{url:distinct});
   assert.equal(await pageValue(browser,toggle),'查看追问（0）');
  }
  await followUpNavigation(browser,'Page.navigate',{url:url()});
  assert.equal(await pageValue(browser,toggle),'查看追问（5）');

  // An edit opened before another tab saves should keep its draft and never replace that save.
  const openEdit=`(() => {
   document.querySelector('[aria-controls=explainer-follow-up-list]').click();
   document.querySelector('.follow-up-panel-markers button').click();
   document.querySelector('#explainer-follow-up-annotation footer button').click();
  })()`;
  await pageValue(browser,openEdit);
  const peer=await openTab(url('&theme=auto'));
  await pageValue(peer,openEdit);
  const area='#explainer-follow-up-composer-title', setBody=body=>`document.querySelector(${JSON.stringify(area)}).closest('dialog').querySelector('textarea').value=${JSON.stringify(body)}`;
  const submit=`document.querySelector('#explainer-follow-up-composer-title').closest('form').requestSubmit()`;
  await pageValue(peer,setBody('另一个标签页已保存'));
  await pageValue(peer,submit);
  await pageValue(peer,`new Promise(resolve=>{const el=document.querySelector('#explainer-follow-up-composer-title').closest('dialog');
   if(!el.open)resolve();else el.addEventListener('close',()=>resolve(),{once:true});})`);
  await pageValue(browser,setBody('尚未保存的草稿'));
  await pageValue(browser,submit);
  const failed=await pageValue(browser,`new Promise(resolve=>{
   const dialog=document.querySelector('#explainer-follow-up-composer-title').closest('dialog'),note=dialog.querySelector('.ask-note');
   const state=()=>[dialog.open,dialog.querySelector('textarea').value,note.textContent];
   if(note.textContent)resolve(state());else new MutationObserver((_,observer)=>{
    if(note.textContent){observer.disconnect();resolve(state());}
   }).observe(note,{childList:true});
  })`);
  assert.deepEqual(failed,[true,'尚未保存的草稿','这条追问已在其他标签页更改，已保留草稿。']);
  const fresh=await openTab(url('&theme=light'));
  await pageValue(fresh,`document.querySelector('[aria-controls=explainer-follow-up-list]').click();document.querySelector('.follow-up-panel-markers button').click();`);
  assert.equal(await pageValue(fresh,'document.querySelector(".follow-up-body").textContent'),'另一个标签页已保存');
  assert.equal(await pageValue(fresh,toggle),'查看追问（5）');
  for(const tab of [fresh,peer]) await browser.cdp.send('Target.closeTarget',{targetId:tab.targetId});

  replaced=true;
  await followUpNavigation(browser,'Page.reload',{ignoreCache:true});
  assert.equal(await pageValue(browser,toggle),'查看追问（0）');
  await pageValue(browser,`void Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError')}})`);
  await pageValue(browser,`document.querySelector('[aria-controls=explainer-follow-up-list]').click()`);
  assert.equal(await pageValue(browser,'document.querySelector(".follow-up-list .follow-up-status").textContent'),'仅暂存在本页，刷新或关闭会丢失。');
 } finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
 }
});

test('Explainer follow-ups track cited passages through swaps and preserve unverifiable quotes',{skip:!chrome},async()=>{
 const doc=formalDocument(), name='citation-identity', browser=await pool.acquire();
 const plain='A cached read takes 5ms. Our measurements include processing, queueing, and the time to send each reply. We ran 60 attempts.';
 const passage=(source,wording=plain)=>`${wording}[](source:${source})`;
 doc.sources.push({id:'another',title:'Another source'});
 doc.panels[0].blocks[0].text=[passage('example'),passage('another')].join('\n\n');
 const file=await generateFollowUpPage(doc,name);
 const server=createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const read=expression=>pageValue(browser,expression);
 const toggle='[aria-controls=explainer-follow-up-list]';
 const paint=()=>read('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 const markedSource=()=>read(`document.querySelector('#claim .follow-up-marker')?.closest('p').querySelector('.cite a').hash`);
 const reopen=async (text)=>{
  doc.panels[0].blocks[0].text=text;
  await generateFollowUpPage(doc,name);
  await followUpNavigation(browser,'Page.reload',{ignoreCache:true});
  assert.match(await followUpCount(read,toggle,2),/ \(2\)$/);
  await keyboardActivate(browser,toggle);
  await paint();
 };
 try {
  await followUpNavigation(browser,'Page.navigate',{url:`http://127.0.0.1:${server.address().port}/citation-identity.html?theme=light`});
  // The previous candidate stored offsets against visible text only.
  const text=`Why does it work?\n${plain}\n${plain}`,quote='5ms',start=text.indexOf(quote),end=start+quote.length;
  const before=text.slice(0,start),after=text.slice(end,end+64);
  let hash=2166136261;
  for(const character of text)hash=Math.imul(hash^character.charCodeAt(0),16777619);
  const old={panelId:'why',title:doc.panels[0].title,number:'1',body:'Previous candidate quote',saved:1,
   anchor:{version:2,start,end,quote,before,after,fingerprint:`${text.length}:${hash>>>0}`,uniqueContext:true}};
  await read(`localStorage.setItem('archify-follow-ups:v1:'+JSON.stringify(['browser-case',location.href])+':'+('1'.repeat(32)),${JSON.stringify(JSON.stringify(old))})`);
  await read(`(() => {
   const paragraph=document.querySelector('#claim p'),node=paragraph.firstChild,range=document.createRange();
   range.setStart(node,node.textContent.indexOf('5ms'));range.setEnd(node,node.textContent.indexOf('5ms')+3);
   paragraph.scrollIntoView({block:'center'});getSelection().removeAllRanges();getSelection().addRange(range);
  })()`);
  await paint();
  await keyboardActivate(browser,'.ask-floating');
  await read(`document.querySelector('.ask-dialog[open] textarea').value='Follow the first source'`);
  await keyboardActivate(browser,'.ask-dialog[open] [type=submit]');
  await read(`new Promise(resolve=>{const dialog=document.querySelector('.ask-dialog');
   if(!dialog.open)resolve();else dialog.addEventListener('close',()=>resolve(),{once:true});})`);
  await keyboardActivate(browser,toggle);
  assert.equal(await markedSource(),'#source-example');
  assert.match(await read('document.querySelector(".follow-up-list").innerText'),/Previous candidate quote\s*Original text location changed/);
  assert.equal(await read('document.querySelectorAll("#claim .follow-up-marker").length'),1);

  await reopen([passage('example',plain.replace('60 attempts','100 attempts')),passage('another')].join('\n\n'));
  assert.equal(await markedSource(),'#source-example','a distant edit within the cited paragraph preserves its exact quote context');

  await reopen([passage('another'),passage('example')].join('\n\n'));
  assert.equal(await markedSource(),'#source-example');
  assert.equal(await read(`document.querySelector('#claim .follow-up-marker').closest('p').querySelector('.cite').textContent`),'2');
  await keyboardActivate(browser,'#claim .follow-up-marker');
  assert.equal(await read('document.querySelector(".follow-up-annotation .follow-up-body").textContent'),'Follow the first source');
  assert.equal(await read('document.querySelector(".follow-up-annotation blockquote").textContent'),'5ms');

  await reopen([passage('example',plain.replace('60 attempts','100 attempts')),passage('example')].join('\n\n'));
  assert.deepEqual(await read(`[...document.querySelectorAll('#claim p')].map(p=>Boolean(p.querySelector('.follow-up-marker')))`),[false,true],
   'an intact paragraph takes precedence over the old position when both paragraphs cite the same source');

  await reopen([passage('example'),passage('another'),passage('example')].join('\n\n'));
  assert.deepEqual(await read(`[...document.querySelectorAll('#claim p')].map(p=>Boolean(p.querySelector('.follow-up-marker')))`),[true,false,false],
   'only the intact duplicate that matches the saved context and offset gets a marker');

  await reopen([passage('another'),passage('example'),passage('example')].join('\n\n'));
  assert.equal(await read('document.querySelectorAll("#claim .follow-up-marker").length'),0);
  assert.match(await read('document.querySelector(".follow-up-list").innerText'),/Follow the first source\s*Original text location changed/);
  await read(`[...document.querySelectorAll('.follow-up-list li button')].find(button=>button.textContent.endsWith('Follow the first source')).click()`);
  assert.equal(await read('document.querySelector(".follow-up-annotation blockquote").textContent'),'5ms');
 } finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
 }
});

test('Explainer follow-ups work by pointer with an open list in a storage-denied sandbox',{skip:!chrome},async()=>{
 const doc=formalDocument(), browser=await pool.acquire();
 doc.meta.style='editorial';
 doc.answer.summary='Read the cache first. The stored response is available before the next request arrives.';
 const file=await generateFollowUpPage(doc,'editorial-follow-ups');
 const child=fs.readFileSync(file,'utf8').replace(/[&"<>]/g,char=>({'&':'&amp;','"':'&quot;','<':'&lt;','>':'&gt;'})[char]);
 const host=artifact('sandbox-follow-ups',`<!doctype html><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe sandbox="allow-scripts" srcdoc="${child}"></iframe>`);
 const toggle='[aria-controls=explainer-follow-up-list]', list='.follow-up-list', ask='.ask-dialog[open]';
 const session=await browser.sessionPromise;
 const parent=expression=>pageValue(browser,expression);
 let read=parent;
 const paint=(run=read)=>run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
 const width=(value,height=900)=>browser.cdp.send('Emulation.setDeviceMetricsOverride',{width:value,height,deviceScaleFactor:1,mobile:false},session);
 const click=async (selector,frame=false,nearTop=false)=>{
  await read(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
  await paint();
  // An OOPIF's rAF does not wait for the parent compositor to aggregate its surface
  // and hit-test region; sync the parent before dispatching parent-session input.
  if(frame)await paint(parent);
  const point=await read(`(() => {
   const element=document.querySelector(${JSON.stringify(selector)});
   const box=element.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+${nearTop?'2':'box.height/2'};
   const hit=document.elementFromPoint(x,y);
   return {x,y,hit:element.contains(hit),actual:hit?.className||hit?.tagName};
  })()`);
  assert.equal(point.hit,true,`Pointer hit for ${selector}: ${point.actual}`);
  const offset=frame?await parent(`(() => {const box=document.querySelector('iframe').getBoundingClientRect();return {x:box.x,y:box.y};})()`):{x:0,y:0};
  for(const [type,buttons] of [['mousePressed',1],['mouseReleased',0]]) {
   await browser.cdp.send('Input.dispatchMouseEvent',{type,x:point.x+offset.x,y:point.y+offset.y,button:'left',buttons,clickCount:1},session);
  }
  await paint();
  return {point,offset};
 };
 const typeQuestion=body=>browser.cdp.send('Input.insertText',{text:body},session);
 const save=async(frame,body,shortcut=false)=>{
  await typeQuestion(body);
  if(shortcut){
   for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{
    type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:2,
   },session);
  } else await click(`${ask} [type=submit]`,frame);
  const failure=await read(`new Promise(resolve=>{
   const dialog=document.querySelector('.ask-dialog');
   if(!dialog.open){resolve(null);return;}
   const timeout=setTimeout(()=>resolve(dialog.querySelector('.ask-note').textContent||'dialog still open'),4000);
   dialog.addEventListener('close',()=>{clearTimeout(timeout);resolve(null);},{once:true});
  })`);
  assert.equal(failure,null);
 };
 const selectText=()=>read(`(() => {
  const p=document.querySelector('#answer .answer-summary')||document.querySelector('#answer p'),node=p.firstChild,range=document.createRange();
  p.scrollIntoView({block:'center'});range.setStart(node,0);range.setEnd(node,4);
  getSelection().removeAllRanges();getSelection().addRange(range);
 })()`);
 try {
  await inspectPublicHtml(browser,{artifactPath:file,width:1280,keyboard:false});
  await click(toggle);
  await click('#answer .ask-button');
  await save(false,'Persisted in a normal page');
  await followUpNavigation(browser,'Page.reload',{ignoreCache:true});
  await width(1280,500);
  await paint();
  await read('scrollTo({top:40,behavior:"instant"})');
  assert.equal(await read(`scrollY>document.querySelector('${toggle}').getBoundingClientRect().height`),true);
  await read(`document.querySelector('${toggle}').scrollIntoView({block:'nearest'})`);
  await paint();
  const geometry=()=>read(`({
   scroll:[scrollX,scrollY],height:document.documentElement.scrollHeight,
   content:[...document.querySelectorAll('.panel,.panel-head,.verdict,.block p')].map(el=>el.getBoundingClientRect().toJSON())
  })`);
  const closed=await geometry();
  await click(toggle);
  assert.deepEqual(await geometry(),closed);
  assert.match(await read(`document.querySelector('${list}').innerText`),/Persisted in a normal page/);
  assert.equal(await read(`(() => {
   const box=document.querySelector('${list}').getBoundingClientRect();
   return box.top>=0 && box.bottom<=innerHeight && innerWidth-box.right<=16 && box.height>box.width;
  })()`),true);
  await click(`${list} header button:last-child`);
  assert.deepEqual(await geometry(),closed);
  assert.equal(await read(`document.activeElement.matches('${toggle}')`),true);
  await keyboardPress(browser,'Enter');
  await selectText();
  await paint();
  await click('.ask-floating');
  assert.equal(await read(`document.querySelector('${ask} blockquote').textContent`),'Read');
  await keyboardPress(browser,'Escape');

  await inspectPublicHtml(browser,{artifactPath:host,width:720,keyboard:false});
  const frameTree=await browser.cdp.send('Page.getFrameTree',{},session);
  const targets=await browser.cdp.send('Target.getTargets');
  const childTarget=targets.targetInfos.find(target=>target.type==='iframe'&&target.parentId===frameTree.frameTree.frame.id);
  if(childTarget){
   const {sessionId}=await browser.cdp.send('Target.attachToTarget',{targetId:childTarget.targetId,flatten:true});
   const frame={cdp:browser.cdp,sessionPromise:Promise.resolve(sessionId)};
   read=expression=>pageValue(frame,expression);
  } else {
   const childId=frameTree.frameTree.childFrames[0].frame.id;
   await browser.cdp.send('Runtime.disable',{},session);
   let contextId;
   const stop=browser.cdp.subscribe(message=>{
    if(message.sessionId!==session||message.method!=='Runtime.executionContextCreated')return;
    const context=message.params.context;
    if(context.auxData?.frameId===childId&&context.auxData.isDefault)contextId=context.id;
   });
   try { await browser.cdp.send('Runtime.enable',{},session); } finally { stop(); }
   assert.ok(contextId,'the sandbox has its own execution context');
   read=expression=>pageValue(browser,expression,contextId);
  }
  assert.equal(await parent("document.querySelector('iframe').getAttribute('sandbox')"),'allow-scripts');
  assert.equal(await read("try {window.localStorage; 'allowed'} catch (error) {error.name}"),'SecurityError');
  const initialClick=await click(toggle,true);
  const initialList=await read(`(() => {
   const el=document.querySelector('${list}'), button=document.querySelector('${toggle}');
   return {hidden:el.hidden,text:el.innerText,expanded:button.getAttribute('aria-expanded'),toggleBox:button.getBoundingClientRect().toJSON()};
  })()`);
  assert.equal(initialList.hidden,false,`Follow-up list stayed hidden after OOPIF pointer click: ${JSON.stringify({...initialList,click:initialClick})}`);
  assert.match(initialList.text,/This page only.*Lost on reload or close/);
  await click('#answer .ask-button',true,true);
  await save(true,'First temporary question');
  assert.match(await read('document.querySelector("#toast").textContent'),/This page only/);

  await width(390);
  await paint();
  await selectText();
  await paint();
  await click('.ask-floating',true);
  await save(true,'Second temporary question',true);
  assert.equal(await read('document.documentElement.scrollWidth<=innerWidth'),true);
  assert.match(await read(`document.querySelector('${toggle}').textContent`),/\(2\)/);

  await width(320,300);
  await paint();
  const outsideScroll=await read('scrollY');
  await click('.follow-up-list [aria-label="Copy question 2"]',true);
  assert.equal(await read('scrollY'),outsideScroll);
  assert.ok(await read("document.querySelector('.follow-up-list > div').scrollTop>0"));
  const selection=await read(`(() => {
   const area=document.querySelector('${ask} textarea[readonly]');
   return area && [area.value,area.selectionStart,area.selectionEnd];
  })()`);
  assert.ok(selection);
  assert.match(selection[0],/Where: .*answer\)\nQuote: "Read"\n2\. Second temporary question$/);
  assert.doesNotMatch(selection[0],/First temporary question/);
  assert.deepEqual(selection.slice(1),[0,selection[0].length]);
  await click(`${ask} footer button`,true);
  assert.equal(await read('document.activeElement.getAttribute("aria-label")'),'Copy question 2');
  await width(390);
  await paint();
  await click('.follow-up-list li button',true);
  await click('.follow-up-annotation footer button',true);
  await read(`document.querySelector('${ask} textarea').select()`);
  await save(true,'Edited temporary question');
  await keyboardPress(browser,'Escape');
  await click('.follow-up-list > header button',true);
  const manual=await read(`(() => {
   const area=document.querySelector('${ask} textarea[readonly]');if(!area)return null;
   return {text:area.value,selection:area.value.slice(area.selectionStart,area.selectionEnd)};
  })()`);
  assert.ok(manual,'the sandbox clipboard denial opens manual copy');
  assert.match(manual.text,/1\. Edited temporary question[^]*2\. Second temporary question/);
  assert.equal(manual.selection,manual.text);
  await keyboardPress(browser,'Escape');
  await click('.follow-up-list li button',true);
  await click('.follow-up-annotation footer button:last-child',true);
  assert.match(await followUpCount(read,toggle,1),/\(1\)/);
  assert.doesNotMatch(await read(`document.querySelector('${list}').innerText`),/Edited temporary question/);
  assert.match(await read(`document.querySelector('${list}').innerText`),/Second temporary question/);
 } finally {await browser.close();}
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
 const options = {width:1280,height:900,theme:'light'};
 await forEachBrowserCase(['scroll','hidden','clip'], async (overflow,directory) => {
   const name = `showcase-table-${overflow}`;
   const styles = overflow === 'scroll' ? '' : `#matrix .table-scroll { overflow: ${overflow}; }`;
   const file = artifact(name, html.replace('</head>', `<style>@media screen { #matrix table { min-width: 1800px; } ${styles} }</style></head>`), directory);
   const browser = await pool.acquire();
   try {
     const metrics = await inspectExplainerBrowser(browser, {...options, artifactPath:file});
     const diagnostics = explainerObservationDiagnostics({artifact:file,allObservations:[explainerObservation({...options,metrics})]});
     if (overflow !== 'scroll') {
       assert.ok(diagnostics.some(issue => issue.code === 'explainer/browser-local-clipping' && issue.subject.component === 'matrix'));
       return;
     }
     const finalCell = metrics.localClipping.find(crop => crop.component === 'matrix' && crop.text === '-995');
     assert.ok(finalCell.bounds.left > options.width, 'the unscrolled cell extends beyond the panel and viewport');
     assert.ok(finalCell.clipAncestors.some(clip => clip.overflowX === 'clip'), 'the panel has a non-scrollable clip');
     assert.equal(finalCell.access, 'manual-scroll');
     assert.deepEqual(diagnostics, []);
   } finally {
     await browser.close();
   }
 });
});

describe('Explainer export and responsive layout',{concurrency:2},()=>{
 documentTest('image export retains the final table column and footer across responsive widths', completeTable);
 documentTest('image export excludes floating source evidence and preserves the live reading state', floatingSource);
 documentTest('image export wraps long snippets while preserving live code', longSnippets);
 documentTest('image export bounds wide bitmaps and retains the final cells', wideBitmap);
 documentTest('image export retains long diff rows and original line numbers', diffRows);
 documentTest('image export keeps live form values, picture sources and native SVG use at the current viewport', formValues);
 documentTest('image export settles picture sources and inline styles after the second table measurement', pictureSources);
 documentTest('image export preserves SVG references, text spacing and retained viewport geometry', svgReferences);
 documentTest('image export handles a large flat light DOM tree', largeTree);
 documentTest('wide answer panel without reasons spans cleanly while reasons sit side-by-side at 1440px', answerPanel);
 documentTest('metric rows fit wide and narrow Explainers while preserving each style in print', metricRows);
 documentTest('static chart grid and slice rules stay readable in Chrome, print and image exports', staticCharts);
 documentTest('horizontal data chart keeps category labels upright inside the svg', horizontalDataChart);
 documentTest('hovering or focusing one chart series dims only its siblings', chartSeriesEmphasis);
});

async function completeTable(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=tableExportDocument(12),file=artifact('complete-table-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)}));
 const browser=await pool.acquire();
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
}
async function floatingSource(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.answer.summary='Read the conclusion and its [source](source:example).';
 doc.panels=Array.from({length:3},(_,i)=>({id:'part-'+i,title:'Part '+(i+1),span:6,blocks:[{id:'code-'+i,type:'snippet',text:'A short complete command.'}]}));
 const source={id:'example',title:'Source evidence',path:'src/example.js',lines:[1,14],url:'https://example.com/source',text:Array.from({length:14},(_,i)=>`Line ${i+1}: `+'long source text '.repeat(30)).join('\n')};
 const file=artifact('export-source-card',renderExplainer(doc,{preparedSources:{sources:{example:source}},sourceText:JSON.stringify(doc)})),browser=await pool.acquire();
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
}

async function longSnippets(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.meta.id='complete-code-export';doc.sources=[];
 const code='printf "%s\\n" "'+ 'complete-result-'.repeat(40)+'"';
 doc.panels=[{id:'command',title:'Read the complete command',blocks:[{id:'literal',type:'snippet',language:'sh',text:code}]}];
 const file=artifact('complete-code-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)}));
 const browser=await pool.acquire();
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
}
async function wideBitmap(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=tableExportDocument(160),file=artifact('bounded-table-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)}));
 const browser=await pool.acquire();
 try{
  await inspectPublicHtml(browser,{artifactPath:file,width:390,theme:'light',keyboard:false});
  const result=await exportContentPixels(browser);
  assert.ok(result.before.scrolls[0].scrollWidth>16000,'The fixture exercises the width limit');
  assert.ok(result.width<=16000&&result.height<=16000,'Both bitmap dimensions stay within the existing export limit');
  assert.ok(result.marks.first>4&&result.marks.last>4,'Both ends survive the bounded bitmap: '+JSON.stringify({width:result.width,height:result.height,marks:result.marks}));
  assert.ok(result.marks.footer>4);
  assert.deepEqual(result.after,result.before);
 }finally{await browser.close();}
}

async function diffRows(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();doc.meta.id='complete-diff-export';doc.sources=[];
 const diff=['@@ -1,3 +1,3 @@',' function message() {','-  const message = "'+'alpha  beta  '.repeat(40)+'OLD-END";','+  const message = "'+'甲方  乙方  '.repeat(40)+'NEW-END";',' }'].join('\n');
 doc.panels=[{id:'change',title:'Read both complete strings',blocks:[{id:'literal-diff',type:'diff',caption:'Synthetic long-line change',text:diff}]},{id:'after',title:'After the change',blocks:[{id:'following',type:'prose',text:'This paragraph follows the complete diff.'}]}];
 const file=artifact('complete-diff-export',renderExplainer(doc,{sourceText:JSON.stringify(doc)})),browser=await pool.acquire();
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
}

const makePng=(()=>{
 const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);return c>>>0;});
 const crc32=buf=>{let c=0xffffffff;for(const b of buf)c=crcTable[(c^b)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
 const chunk=(type,data)=>{const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,4,'ascii');data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;};
 return (r,g,b)=>{
  const w=12,h=12,raw=Buffer.alloc(h*(1+w*3));
  for(let y=0;y<h;y++){const row=y*(1+w*3);raw[row]=0;for(let x=0;x<w;x++){raw[row+1+x*3]=r;raw[row+2+x*3]=g;raw[row+3+x*3]=b;}}
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 };
})();
const swatchUrl=(...rgb)=>`data:image/png;base64,${makePng(...rgb).toString('base64')}`;

async function renderPreparedExportDocument(doc){
 const {prepareExplainer}=await import('../archify/explainer/prepare.mjs');
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const prepared=await prepareExplainer(JSON.stringify(doc),{inputPath:path.join(dir,doc.meta.id+'.json')});
 return renderExplainer(prepared.document,{...prepared,preparedBundle:prepared});
}

async function readExportBitmap(blob,palette){
 const bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');
 try{
  canvas.width=bitmap.width;canvas.height=bitmap.height;
  const context=canvas.getContext('2d');context.drawImage(bitmap,0,0);
  const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
  const counts=Object.fromEntries(palette.map(([key])=>[key,0]));
  for(let i=0;i<pixels.length;i+=4){
   for(const [key,r,g,b] of palette){
    if(Math.abs(pixels[i]-r)<=5&&Math.abs(pixels[i+1]-g)<=5&&Math.abs(pixels[i+2]-b)<=5)counts[key]++;
   }
  }
  return {width:bitmap.width,counts};
 }finally{bitmap.close();}
}

async function exportColorCounts(browser,palette){
 return pageValue(browser,`(async()=> (${readExportBitmap})(await window.ArchifyExplainer.pageImage(),${JSON.stringify(palette)}))()`);
}

async function formValues(artifact){
 const doc=formalDocument();doc.sources=[];
 doc.panels[0].blocks.push({id:'verified',type:'list',checklist:true,items:['Verified']});
 const uses=Array.from({length:1004},(_,i)=>`<use href="#light-sym" x="${(i%50)*3}" y="${Math.floor(i/50)*2}"/>`).join('');
 const swatch=swatchUrl(250,13,191),fallback=swatchUrl(71,11,253);
 const html=(await renderPreparedExportDocument(doc))
  .replace('</head>','<style>.checklist input:checked::after{border-color:rgb(253,2,94)!important;background:rgb(253,2,94)!important}</style></head>')
  .replace('</main>',`<svg id="repeated-symbols" width="260" height="44" fill="rgb(227,101,7)"><symbol id="light-sym"><rect width="2" height="2"/></symbol>${uses}<use href="#light-sym" x="12" y="40" fill="rgb(13,241,151)"/></svg>
   <svg id="dense-symbols" width="16" height="16" fill="rgb(190,7,239)"><defs><g id="dense-shape"><rect width="16" height="16"/>${'<rect width="1" height="1"/>'.repeat(99)}</g></defs>${'<use href="#dense-shape"/>'.repeat(501)}</svg>
   <picture><source media="(height: 813px) and (scripting: enabled)" srcset="${swatch}"><img id="current-viewport-swatch" src="${fallback}" alt="Current viewport swatch"></picture>
   <div xmlns:proof="urn:archify-test:proof">
    <input id="export-text" aria-label="Text" value="Initial text" proof:hint="kept">
    <textarea id="export-notes" aria-label="Notes">Initial notes</textarea>
    <select id="export-option" aria-label="Choice"><option value="first" selected>First</option><option value="second">Second</option></select>
   </div></main>`);
 assert.equal(checkExplainerHtml(html).ok,true);
 const browser=await pool.acquire();
 try{
  await inspectPublicHtml(browser,{artifactPath:artifact('light-use-checklist-export',html),width:1440,height:813,theme:'light',keyboard:false});
  await pageValue(browser,`(()=>{
   document.querySelector('#verified input').click();
   document.getElementById('export-text').value='Edited text';
   document.getElementById('export-notes').value='Notes with < and &';
   document.getElementById('export-option').value='second';
  })()`);
  const state=()=>pageValue(browser,`(()=>{
   const checkbox=document.querySelector('#verified input'),input=document.getElementById('export-text'),notes=document.getElementById('export-notes'),select=document.getElementById('export-option');
   return {checked:checkbox.checked,defaultChecked:checkbox.defaultChecked,input:input.value,inputDefault:input.defaultValue,notes:notes.value,notesDefault:notes.defaultValue,
    selected:select.value,defaultOption:select.querySelector('option[selected]').value,picture:document.getElementById('current-viewport-swatch').currentSrc};
  })()`);
  const before=await state();
  assert.deepEqual(before,{checked:true,defaultChecked:false,input:'Edited text',inputDefault:'Initial text',notes:'Notes with < and &',notesDefault:'Initial notes',
   selected:'second',defaultOption:'first',picture:swatch});
  const {counts,controls,frames,uses:exportedUses}=await pageValue(browser,`(async()=>{
   const createElement=Document.prototype.createElement,serialize=XMLSerializer.prototype.serializeToString;
   let frames=0,xml;
   Document.prototype.createElement=function(tag,...args){
    if(tag==='iframe')frames++;
    return createElement.call(this,tag,...args);
   };
   XMLSerializer.prototype.serializeToString=function(node){
    xml=serialize.call(this,node);
    return xml;
   };
   let blob;
   try{blob=await window.ArchifyExplainer.pageImage();}
   finally{Document.prototype.createElement=createElement;XMLSerializer.prototype.serializeToString=serialize;}
   const copy=new DOMParser().parseFromString(xml,'application/xhtml+xml'),input=copy.querySelector('#export-text');
   const controls={checked:copy.querySelector('#verified input').hasAttribute('checked'),input:input.getAttribute('value'),notes:copy.querySelector('#export-notes').textContent,
    selected:[...copy.querySelectorAll('#export-option option[selected]')].map(option=>option.getAttribute('value')),hint:input.getAttributeNS('urn:archify-test:proof','hint')};
   const bitmap=await (${readExportBitmap})(blob,[['use',227,101,7],['lastUse',13,241,151],['denseUse',190,7,239],['checked',253,2,94],['swatch',250,13,191],['fallback',71,11,253]]);
   return {...bitmap,controls,frames,uses:[copy.querySelectorAll('#repeated-symbols use').length,copy.querySelectorAll('#dense-symbols use').length]};
  })()`);
  assert.equal(frames,0,'Native SVG use at the current viewport needs no measurement or probe frame');
  assert.deepEqual(exportedUses,[1005,501],'The serialized image keeps both sets of native SVG references');
  assert.deepEqual(controls,{checked:true,input:before.input,notes:before.notes,selected:[before.selected],hint:'kept'});
  assert.ok(counts.checked>=20,`Expected the checked indicator in the PNG, got ${counts.checked} pixels`);
  assert.ok(counts.use>=15800&&counts.lastUse>=12,`Expected the repeated SVG symbols and the final instance in the PNG, got ${JSON.stringify(counts)}`);
  assert.ok(counts.denseUse>=900,`Expected the shared 100-element shape to render in the PNG, got ${counts.denseUse} pixels`);
  assert.ok(counts.swatch>=500&&counts.fallback===0,`Expected the live picture source in the PNG, got ${JSON.stringify(counts)}`);
  assert.deepEqual(await state(),before);
 }finally{await browser.close();}
}

async function pictureSources(artifact){
 const wide=swatchUrl(250,13,191),narrow=swatchUrl(227,101,7);
 const doc=tableExportDocument(2);
 const html=(await renderPreparedExportDocument(doc))
  .replace('</head>',`<style>#matrix table{min-width:1200px}@media(min-width:1000px){#matrix table{min-width:1700px}}</style>
   <style media="(min-width: 1500px) and (scripting: enabled)">@layer exportProbe{:root .wide-style-probe{background:rgb(3,211,229)}}</style>
   <style>@keyframes hideExportProbe{from{opacity:0}to{opacity:0}}.wide-style-probe{animation:hideExportProbe 10s both}@media (max-width: 599px){.narrow-anim-chip{animation:hideExportProbe 10s both}}</style></head>`)
  .replace('</main>',`<picture><source media="(min-width: 1500px) and (scripting: enabled)" srcset="${wide}"><img id="responsive-swatch" src="${narrow}" alt="Responsive swatch"></picture>
   <div class="wide-style-probe" style="width:16px;height:16px"></div><div class="narrow-anim-chip" style="width:16px;height:16px;background:rgb(13,241,151)"></div></main>`);
 assert.equal(checkExplainerHtml(html).ok,true);
 const browser=await pool.acquire();
 try{
  await inspectPublicHtml(browser,{artifactPath:artifact('responsive-picture-export',html),width:390,theme:'light',keyboard:false});
  await browser.cdp.send('Emulation.setEmulatedMedia',{media:'screen',features:[{name:'prefers-color-scheme',value:'light'},{name:'prefers-reduced-motion',value:'no-preference'}]},await browser.sessionPromise);
  const state=()=>pageValue(browser,`({src:document.getElementById('responsive-swatch').currentSrc,opacity:getComputedStyle(document.querySelector('.narrow-anim-chip')).opacity})`);
  await pageValue(browser,`Promise.all(document.getAnimations().map(animation=>animation.ready)).then(()=>true)`);
  const before=await state();
  assert.deepEqual(before,{src:narrow,opacity:'0'});
  const firstWidth=await pageValue(browser,`(()=>{const scroll=document.querySelector('#matrix .table-scroll');return document.documentElement.clientWidth+scroll.scrollWidth-scroll.clientWidth;})()`);
  assert.ok(firstWidth>=1000&&firstWidth<1500,`The first widening must resize the table before the picture matches, got ${firstWidth}px`);
  const result=await exportColorCounts(browser,[['wide',250,13,191],['narrow',227,101,7],['style',3,211,229],['chip',13,241,151]]);
  assert.ok(result.width>=3000,`Expected the second table measurement to cross the 1500px breakpoint, got ${result.width}px at 2×`);
  assert.ok(result.counts.wide>=500&&result.counts.narrow===0,`Expected the wide picture source in the PNG, got ${JSON.stringify(result.counts)}`);
  assert.ok(result.counts.style>=900,`Expected the inline media style to apply at the expanded width with CSS animations disabled, got ${result.counts.style} pixels`);
  assert.ok(result.counts.chip>=900,`Expected the narrow CSS animation to leave the expanded image visible, got ${result.counts.chip} pixels`);
  assert.deepEqual(await state(),before);
 }finally{await browser.close();}
}

async function svgReferences(artifact){
 const doc=formalDocument();doc.sources=[];
 const baseHtml=await renderPreparedExportDocument(doc);
 const browser=await pool.acquire();
 try{
  const omittedCssPaintHtml=baseHtml
   .replace('</head>','<style>.root-lit::after{content:":root";font:900 20px/1 monospace;color:rgb(250,190,10)}.paint-group::before{content:"";position:fixed;left:0;top:0;width:80px;height:80px;background:rgb(227,101,7)}.paint-group stop{stop-color:rgb(13,241,151)}#board pattern rect{fill:rgb(3,211,229)}.css-omitted-swatch{fill:url(#omitted-paint)}.css-omitted-pat{fill:url(#omitted-pat)}</style></head>')
   .replace('</main>','<span class="root-lit"></span><div class="interactive paint-group"><svg width="0" height="0"><defs><linearGradient id="omitted-paint"><stop offset="0%"/><stop offset="100%"/></linearGradient><pattern id="omitted-pat" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4"/></pattern></defs></svg></div><svg width="44" height="20"><rect class="css-omitted-swatch" width="20" height="20"/><rect class="css-omitted-pat" x="24" width="20" height="20"/></svg></main>');
  assert.equal(checkExplainerHtml(omittedCssPaintHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('omitted-css-paint-export',omittedCssPaintHtml),width:1440,theme:'light',keyboard:false});
  const {counts:omittedPaintRes}=await exportColorCounts(browser,[['mint',13,241,151],['cyan',3,211,229],['gold',250,190,10],['decoy',227,101,7]]);
  assert.ok(omittedPaintRes.mint>=1400&&omittedPaintRes.cyan>=1400&&omittedPaintRes.gold>=80&&omittedPaintRes.gold<=1100&&omittedPaintRes.decoy===0,`Expected .paint-group stop, #board pattern rect, and literal content:":root" (~5 chars, not [data-archify-artifact]) to export cleanly, got ${JSON.stringify(omittedPaintRes)}`);
  const sdLightName='same-doc-light-svg-refs';
  const sameDocLightHtml=baseHtml
   .replace('</main>',`<svg width="20" height="20"><defs><linearGradient id="sd-lg"><stop offset="0%" stop-color="rgb(13,241,151)"/><stop offset="100%" stop-color="rgb(13,241,151)"/></linearGradient><rect id="sd-sym" width="20" height="20" fill="url( ${sdLightName}.html#sd-lg )"/></defs><use href="${sdLightName}.html#sd-sym"/></svg></main>`);
  const sameDocLightArt=artifact(sdLightName,sameDocLightHtml);
  assert.equal(checkExplainerHtml(sameDocLightHtml,{file:sameDocLightArt}).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:sameDocLightArt,width:1440,theme:'light',themeControl:'system',keyboard:false});
  const {counts:sdLightRes}=await exportColorCounts(browser,[['mint',13,241,151]]);
  assert.ok(sdLightRes.mint>=1200,`Expected light-DOM same-document page.html#... <use> and spaced unquoted url() gradient to render in exported PNG, got ${JSON.stringify(sdLightRes)}`);
  const baseHrefCssHashGradHtml=baseHtml
   .replace('<head>','<head><base href="https://example.com/other/">')
   .replace('</main>','<svg width="20" height="20"><defs><linearGradient id="bh-grad"><stop offset="0%" stop-color="rgb(13,241,151)"/><stop offset="100%" stop-color="rgb(13,241,151)"/></linearGradient></defs><rect width="20" height="20" fill="url(#bh-grad)"/></svg></main>');
  assert.equal(checkExplainerHtml(baseHrefCssHashGradHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('base-href-css-hash-grad',baseHrefCssHashGradHtml),width:1440,theme:'light',keyboard:false});
  const {counts:{mint:bhGradMint}}=await exportColorCounts(browser,[['mint',13,241,151]]);
  assert.ok(bhGradMint>=1200,`Expected fragment-only fill="url(#bh-grad)" to stay local across export even with off-document <base href>, got mint=${bhGradMint}`);
  const svgPreSpacesHtml=baseHtml.replace('</main>','<svg width="240" height="24"><rect width="240" height="24" fill="rgb(255,255,255)"/><text x="4" y="18" font-family="monospace" font-size="16" font-weight="900" fill="rgb(13,241,151)" style="white-space:pre">I          I</text></svg></main>');
  assert.equal(checkExplainerHtml(svgPreSpacesHtml).ok,true);
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:artifact('svg-pre-spaces',svgPreSpacesHtml),width:1440,theme:'light',keyboard:false});
  const svgPreSpanPx=await pageValue(browser,`(async()=>{
   const bitmap=await createImageBitmap(await window.ArchifyExplainer.pageImage()),canvas=document.createElement('canvas');
   try{
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    const context=canvas.getContext('2d');context.drawImage(bitmap,0,0);
    const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
    let minX=canvas.width,maxX=-1;
    for(let i=0;i<pixels.length;i+=4){
     if(Math.abs(pixels[i]-13)<=15&&Math.abs(pixels[i+1]-241)<=15&&Math.abs(pixels[i+2]-151)<=15){
      const x=(i/4)%canvas.width;minX=Math.min(minX,x);maxX=Math.max(maxX,x);
     }
    }
    return maxX>=minX?maxX-minX:0;
   }finally{bitmap.close();}
  })()`);
  assert.ok(svgPreSpanPx>=160,`Expected the repeated spaces in the SVG text to survive export, got ${svgPreSpanPx}px between glyphs`);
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

 }finally{await browser.close();}
}

async function largeTree(artifact){
 const doc=formalDocument();doc.sources=[];
 const html=(await renderPreparedExportDocument(doc)).replace('</main>',`<div>${'<span></span>'.repeat(130000)}</div></main>`);
 assert.deepEqual(checkExplainerHtml(html).diagnostics,[]);
 const browser=await pool.acquire();
 try{
  await inspectPublicHtml(browser,{artifactPath:artifact('large-flat-spans-export',html),width:1440,theme:'light',keyboard:false});
  const blob=await pageValue(browser,`window.ArchifyExplainer.pageImage().then(({type,size})=>({type,size}))`);
  assert.equal(blob.type,'image/png');
  assert.ok(blob.size>1000);
 }finally{await browser.close();}
}

async function answerPanel(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const base=formalDocument();base.answer.span=12;
 const withReasons=artifact('answer-with-reasons',renderExplainer(structuredClone(base),{sourceText:JSON.stringify(base)}));
 const withoutReasonsDoc=structuredClone(base);delete withoutReasonsDoc.answer.reasons;
 const withoutReasons=artifact('answer-without-reasons',renderExplainer(withoutReasonsDoc,{sourceText:JSON.stringify(withoutReasonsDoc)}));
 const browser=await pool.acquire();
 try{
  await inspectPublicHtml(browser,{artifactPath:withReasons,width:1440,theme:'light',keyboard:false});
  const sideBySide=await pageValue(browser,'(()=>{const b=document.querySelector(".answer-panel .panel-body").getBoundingClientRect(),v=document.querySelector(".answer-panel .verdict").getBoundingClientRect(),r=document.querySelector(".answer-panel .reasons").getBoundingClientRect();return {bodyWidth:b.width,verdictRight:v.right,reasonsLeft:r.left,reasonsTop:r.top,verdictBottom:v.bottom};})()');
  assert.ok(sideBySide.reasonsLeft>=sideBySide.verdictRight-1 && sideBySide.reasonsTop<sideBySide.verdictBottom,'Answer with reasons splits into 2 columns');
  await browser.resetPage();
  await inspectPublicHtml(browser,{artifactPath:withoutReasons,width:1440,theme:'light',keyboard:false});
  const singleCol=await pageValue(browser,'(()=>{const b=document.querySelector(".answer-panel .panel-body"),bs=getComputedStyle(b),inner=b.getBoundingClientRect().width-parseFloat(bs.paddingLeft)-parseFloat(bs.paddingRight),v=document.querySelector(".answer-panel .verdict").getBoundingClientRect().width;return {inner,verdictWidth:v};})()');
  assert.ok(singleCol.verdictWidth>singleCol.inner*0.85,`Expected single-column verdict to fill panel body (${singleCol.verdictWidth}/${singleCol.inner})`);
 }finally{await browser.close();}
}

async function metricRows(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();
 doc.answer.summary='Start with **measured results**.';
 doc.sources=[];
 const blocks=['Median delay','Peak delay','Slowest request','Target'].map((label,i)=>({
  id:'metric-'+i,type:'metric',label,value:[12,34,12345,8][i],limit:30,unit:'ms',note:i===2?'Includes overnight traffic.':undefined,
 }));
 doc.panels=[
  {id:'results',title:'Measured delays',span:12,blocks},
  {id:'context',title:'How to read the delays',span:12,blocks:[
   {...blocks[0],id:'example-delay'},{id:'explanation',type:'prose',text:'Taken after warmup.'},{...blocks[1],id:'peak-delay'},
  ]},
 ];
 const browser=await pool.acquire();
 const appearance=()=>pageValue(browser,`(()=>{
  const style=(selector,pseudo)=>getComputedStyle(document.querySelector(selector),pseudo);
  const cards=[...document.querySelectorAll('#results .metric')].map(e=>e.getBoundingClientRect().toJSON());
  const card=style('#results .metric');
  const value=style('#results .metric-value');
  return {cards,top:card.borderTopWidth,left:card.borderLeftWidth,shadow:card.boxShadow,
   font:value.fontFamily,size:parseFloat(value.fontSize),quote:style('.verdict','::before').content,
   rail:style('.answer-panel').backgroundSize.includes('3px 100%'),highlight:style('.verdict strong').backgroundImage,
   mixed:style('#context .panel-body').display,scheme:style('html').colorScheme};
 })()`);
 try {
  for(const style of ['clean','editorial','product','swiss']){
   doc.meta.style=style;
   const file=artifact('metric-rows-'+style,renderExplainer(doc));
   for(const theme of ['light','dark'])for(const width of [1440,320]){
    const info=`${style}, ${theme}, ${width}px`;
    const metrics=await inspectPublicHtml(browser,{artifactPath:file,width,theme,themeControl:'system',keyboard:false});
    assert.equal(metrics.resolvedTheme,theme,info);
    assert.equal(metrics.scrollWidth,width,info);
    assert.deepEqual(metrics.overflowElements,[],info);
    assert.deepEqual(metrics.localClipping,[],info);
    assert.deepEqual(metrics.smallText,[],info);
    assert.deepEqual(metrics.consoleErrors,[],info);
    const layout=await appearance(), [first,second,third,fourth]=layout.cards;
    assert.equal(layout.mixed,'block',info);
    if(width===320){
     assert.ok(first.bottom<=second.top&&second.bottom<=third.top&&third.bottom<=fourth.top,info);
    } else {
     assert.ok(first.right<second.left&&second.right<third.left,info);
     assert.equal(first.top,third.top,info);
     if(style==='editorial')assert.ok(third.bottom<=fourth.top,info);
    }
    assert.equal(layout.rail,['clean','product'].includes(style),info);
    assert.equal(layout.highlight==='none',['editorial','swiss'].includes(style),info);
    if(style==='editorial'){
     assert.match(layout.font,/Georgia|serif/i,info);
     assert.match(layout.quote,/“/,info);
    }
    if(style==='product')assert.notEqual(layout.shadow,'none',info);
    if(style==='swiss')assert.ok(layout.size>=38,info);
    assert.equal(layout.left,['editorial','swiss'].includes(style)?'0px':'1px',info);
    assert.equal(layout.top,style==='swiss'?'2px':'1px',info);
   }
   const printed=await inspectPublicHtml(browser,{artifactPath:file,width:760,theme:'dark',media:'print',keyboard:false});
   assert.deepEqual(printed.localClipping,[],style);
   const {rail,shadow,scheme}=await appearance();
   assert.deepEqual({rail,shadow,scheme},{rail:false,shadow:'none',scheme:'light'},style);
  }
 }finally{await browser.close();}
}

async function chartSeriesEmphasis(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();
 doc.sources=[];
 doc.panels=[{id:'results',title:'Measured delays',span:12,blocks:[
  {id:'named',type:'chart',text:'xychart-beta\n  x-axis ["结账", "搜索", "上传", "推荐"]\n  y-axis "数量" 0 --> 150\n  bar "吞吐量" [80, 140, 60, 110]\n  line "耗时" [30, 90, 20, 70]'},
  {id:'plain',type:'chart',text:'xychart-beta\n  x-axis ["A", "B"]\n  bar [10, 20]'},
  {id:'share',type:'chart',text:'pie\n  "Cache" : 3\n  "Database" : 8'},
 ]}];
 const file=artifact('chart-series-emphasis',renderExplainer(doc));
 const browser=await pool.acquire();
 const session=()=>browser.sessionPromise;
 const read=()=>pageValue(browser,`(()=>{
  const opacity=selector=>{const node=document.querySelector(selector);return node?getComputedStyle(node).opacity:null;};
  return {
   bars:opacity('.pele-bars[data-chart-series="0"]'),
   barsLegend:opacity('.pele-legend-item[data-chart-series="0"]'),
   line:opacity('.pele-line[data-chart-series="1"]'),
   legend:opacity('.pele-legend-item[data-chart-series="1"]'),
   pie:opacity('.pele-slice[data-chart-series="0"]'),
   pieLarge:opacity('.pele-slice[data-chart-series="1"]'),
   unnamed:document.querySelector('svg.pele-xychart:not(:has([data-chart-series])) [data-chart-series]')===null,
  };
 })()`);
 const point=async selector=>{
  const box=await pageValue(browser,`(()=>{const node=document.querySelector(${JSON.stringify(selector)});if(!node)return null;node.scrollIntoView({block:'center'});const rect=node.getBoundingClientRect();return {x:rect.x+rect.width/2,y:rect.y+rect.height/2,tag:node.tagName};})()`);
  assert.ok(box,selector);
  await browser.cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.x,y:box.y,button:'none'},await session());
  await pageValue(browser,'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  return box;
 };
 const pixels=()=>pageValue(browser,`(async()=>{
  const blob=await window.ArchifyExplainer.pageImage('png');
  const bitmap=await createImageBitmap(blob);
  try{
   const canvas=document.createElement('canvas');
   canvas.width=bitmap.width;canvas.height=bitmap.height;
   const context=canvas.getContext('2d');
   context.drawImage(bitmap,0,0);
   const data=context.getImageData(0,0,canvas.width,canvas.height).data;
   let hash=2166136261;
   for(let i=0;i<data.length;i+=4)hash=Math.imul(hash^data[i]^data[i+1]^data[i+2],16777619);
   return hash>>>0;
  }finally{bitmap.close();}
 })()`);
 try{
  const metrics=await inspectPublicHtml(browser,{artifactPath:file,width:1100,height:900,theme:'light',keyboard:true});
  assert.deepEqual(metrics.keyboardIssues,[],JSON.stringify(metrics.keyboardIssues));
  assert.equal(metrics.keyboardTraversal.ok,true,JSON.stringify(metrics.keyboardTraversal.missing));
  assert.deepEqual(metrics.consoleErrors,[]);
  const full={bars:'1',barsLegend:'1',line:'1',legend:'1',pie:'1',pieLarge:'1',unnamed:true};
  assert.deepEqual(await read(),full);
  await point('.pele-legend-item[data-chart-series="1"] text');
  assert.deepEqual(await read(),{...full,bars:'0.34',barsLegend:'0.34'});
  await point('h1');
  assert.deepEqual(await read(),full);
  await point('.pele-bars[data-chart-series="0"] rect');
  assert.deepEqual(await read(),{...full,line:'0.34',legend:'0.34'});
  await point('svg.pele-xychart:not(:has([data-chart-series])) .pele-bars rect');
  assert.deepEqual(await read(),full);
  assert.equal(await pageValue(browser,`(()=>{const legend=document.querySelector('.pele-legend-item[data-chart-series="1"]');legend.focus({focusVisible:true});return document.activeElement===legend;})()`),true);
  assert.deepEqual(await read(),{...full,bars:'0.34',barsLegend:'0.34'});
  await point('.pele-bars[data-chart-series="0"] rect');
  assert.equal(await pageValue(browser,`document.activeElement.matches('.pele-legend-item[data-chart-series="1"]:focus-visible')`),true);
  assert.deepEqual(await read(),{...full,bars:'0.34',barsLegend:'0.34'});
  assert.equal(await pageValue(browser,'(()=>{document.activeElement.blur();return document.activeElement===document.body;})()'),true);
  await point('.pele-slice[data-chart-series="1"]');
  assert.deepEqual(await read(),{...full,pie:'0.34'});
  const share=await pageValue(browser,`(()=>{const labels=[...document.querySelectorAll('.pele-slice-labels text')].filter(item=>item.textContent.includes('%'));const pie=document.querySelector('.pele-slice[data-chart-series="1"]');pie?.scrollIntoView({block:'center'});for(const node of labels){const rect=node.getBoundingClientRect();const x=rect.x+rect.width/2,y=rect.y+rect.height/2;if(document.elementFromPoint(x,y)?.closest('.pele-slice')?.getAttribute('data-chart-series')==='1')return {x,y,text:node.textContent};}return null;})()`);
  assert.ok(share, 'pie share label');
  await browser.cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:share.x,y:share.y,button:'none'},await session());
  await pageValue(browser,'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.equal(await pageValue(browser,`document.elementFromPoint(${share.x},${share.y})?.closest('.pele-slice')?.getAttribute('data-chart-series')`),'1');
  assert.deepEqual(await read(),{...full,pie:'0.34'});
  await point('h1');
  assert.deepEqual(await read(),full);
  await point('.pele-legend-item[data-chart-series="1"] text');
  const hoveredExport=await pixels();
  await point('h1');
  const restedExport=await pixels();
  assert.equal(hoveredExport,restedExport);
  await browser.cdp.send('Emulation.setEmulatedMedia',{media:'print',features:[{name:'prefers-color-scheme',value:'light'}]},await session());
  await point('.pele-legend-item[data-chart-series="1"] text');
  assert.deepEqual(await read(),full);
 }finally{await browser.close();}
}

async function staticCharts(artifact){
 const {renderExplainer}=await import('../archify/explainer/render.mjs');
 const doc=formalDocument();
 doc.sources=[];
 doc.panels=[{id:'results',title:'Measured delays',span:12,blocks:[
  {id:'trend',type:'chart',text:'xychart-beta\n x-axis [A, B]\n y-axis "Milliseconds" 0 --> 10\n bar [3, 8]'},
  {id:'horizontal',type:'chart',text:'xychart-beta horizontal\n x-axis ["Cache lookup", "Network request"]\n y-axis "ms" 0 --> 100\n bar [42, 88]'},
  {id:'share',type:'chart',text:'pie\n "Cache": 3\n "Database": 8'},
 ]}];
 const file=artifact('static-chart-rules',renderExplainer(doc));
 const browser=await pool.acquire();
 const chartStyles=()=>pageValue(browser,`(()=>{
  const style=selector=>getComputedStyle(document.querySelector(selector));
  const hSvg=document.querySelectorAll('.chart svg')[1];
  const hBox=hSvg.getBoundingClientRect();
  const hLabelEls=[...hSvg.querySelectorAll('.pele-axis-labels text')];
  const hLabels=hLabelEls.map(t=>t.getBoundingClientRect());
  return {dash:style('.pele-grid').strokeDasharray,axisNumbers:style('.pele-axis-labels text').fontVariantNumeric,
   axisFontSize:getComputedStyle(hLabelEls[0]).fontSize,
   sliceStroke:style('.pele-slice').stroke,sliceWidth:style('.pele-slice').strokeWidth,
   paper:style('#results').backgroundColor,
   clippedLabels:hLabels.filter(r=>r.left<hBox.left-1||r.right>hBox.right+1).length};
 })()`);
 try{
  for(const theme of ['light','dark']){
   const {overflowElements,smallText,consoleErrors}=await inspectPublicHtml(browser,{artifactPath:file,width:760,theme,keyboard:false});
   assert.deepEqual({overflowElements,smallText,consoleErrors},{overflowElements:[],smallText:[],consoleErrors:[]},theme);
   const {dash,axisNumbers,axisFontSize,sliceStroke,sliceWidth,paper,clippedLabels}=await chartStyles();
   assert.notEqual(dash,'none');
   assert.equal(axisNumbers,'tabular-nums');
   assert.equal(axisFontSize,'11px',theme);
   assert.equal(sliceStroke,paper);
   assert.equal(sliceWidth,'2px');
   assert.equal(clippedLabels,0,theme);
  }
  for(const format of ['png','webp','jpeg']){
   const image=await pageValue(browser,`(async()=>{
    const blob=await window.ArchifyExplainer.pageImage(${JSON.stringify(format)});
    const bitmap=await createImageBitmap(blob);
    try{return {type:blob.type,width:bitmap.width};}finally{bitmap.close();}
   })()`);
   assert.deepEqual(image,{type:'image/'+format,width:1520});
  }
  await inspectPublicHtml(browser,{artifactPath:file,width:760,theme:'dark',media:'print',keyboard:false});
  assert.equal((await chartStyles()).dash,'none');
  const pdf=await browser.cdp.send('Page.printToPDF',{printBackground:true},await browser.sessionPromise);
  assert.equal(Buffer.from(pdf.data,'base64').subarray(0,5).toString(),'%PDF-');
 }finally{await browser.close();}
}

async function horizontalDataChart(_artifact, directory) {
  const labels = ['周一早高峰的接口超时毫秒', '缓存命中后直接返回结果值'];
  for (const label of labels) assert.equal([...label].length, 12, label);
  fs.writeFileSync(path.join(directory, 'latency.csv'), `name,latency\n${labels[0]},42\n${labels[1]},18\n`);
  const input = path.join(directory, 'draft.md');
  const output = path.join(directory, 'page.html');
  fs.writeFileSync(input, '# Why is the morning slow?\n\nThe morning calls wait longer.\n\n@meta locale=en\n\n## Where does the time go? {#wait}\n\n@chart type=bar data=latency.csv x=name y=latency orientation=horizontal title="Wait"\n');
  const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [cli, 'finalize', 'explainer', input, output, '--json'], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 20_000,
    env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  assert.equal(run.status, 0, (run.stdout || '') + (run.stderr || ''));
  const browser = await pool.acquire();
  try {
    await inspectPublicHtml(browser, { artifactPath: output, width: 1440, keyboard: false });
    const measured = await pageValue(browser, `(() => {
      const svg = document.querySelector('.chart svg');
      const box = svg.getBoundingClientRect();
      const wanted = new Set(${JSON.stringify(labels)});
      return [...svg.querySelectorAll('text')].filter(node => wanted.has(node.textContent)).map(node => {
        const rect = node.getBoundingClientRect();
        let rotated = false;
        for (let current = node; current && current !== svg; current = current.parentElement) {
          const transform = current.getAttribute('transform') || '';
          const mode = current.getAttribute('writing-mode') || getComputedStyle(current).writingMode || '';
          if (transform.includes('rotate(') || mode.includes('vertical')) rotated = true;
        }
        return {
          text: node.textContent,
          rotated,
          inside: rect.width > 0 && rect.height > 0 && rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1,
        };
      });
    })()`);
    assert.deepEqual(measured.map(item => item.text).sort(), labels.slice().sort());
    for (const item of measured) {
      assert.equal(item.rotated, false, item.text);
      assert.equal(item.inside, true, JSON.stringify(item));
    }
  } finally {
    await browser.close();
  }
}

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
