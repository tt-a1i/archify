import { test } from 'node:test';
import { runFast } from './cli.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findChrome } from '../../archify/bin/visual-check.mjs';
import { createSharedVisualBrowser } from './isolated-visual-browser.mjs';

export const chrome=process.env.ARCHIFY_CHROME ? findChrome() : null;
export const pool=createSharedVisualBrowser(chrome);
test.after(()=>pool.close());
export const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-explainer-browser-tests-'));
export function artifact(name,html,directory=dir){const file=path.join(directory,name+'.html');fs.writeFileSync(file,html);return file;}
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));

// Each document test acquires its own browser context and writes only here.
export function documentTest(title,run){
 test(title,{skip:!chrome},()=>{
  const directory=fs.mkdtempSync(path.join(dir,'document-'));
  return run((name,html)=>artifact(name,html,directory),directory);
 });
}

export function formalDocument(){return {schema_version:1,diagram_type:'explainer',meta:{id:'browser-case',title:'A test explanation',locale:'en'},answer:{summary:'Read the cache first.',reasons:['Fewer database queries'],scope:'Illustrative request path'},panels:[{id:'why',title:'Why does it work?',blocks:[{id:'claim',type:'prose',text:'A cached read takes [5ms](typical:Illustrative timing only, not measured).'}]}],sources:[{id:'example',title:'Example'}]};}

export async function pageValue(browser,expression,contextId){const result=await browser.cdp.send('Runtime.evaluate',{expression,contextId,returnByValue:true,awaitPromise:true},await browser.sessionPromise);if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;}
export async function keyboardActivate(browser,selector,key='Enter',shift=false) {await browser.cdp.send('Emulation.setFocusEmulationEnabled',{enabled:true},await browser.sessionPromise);assert.equal(await pageValue(browser,`(function(){const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.scrollIntoView({block:'center'});e.focus();return document.activeElement===e;})()`),true,selector);await keyboardPress(browser,key,shift);}
export async function keyboardPress(browser,key,shift=false) {for(const type of ['keyDown','keyUp'])await browser.cdp.send('Input.dispatchKeyEvent',{type,key,code:key===' '?'Space':key,windowsVirtualKeyCode:key==='Escape'?27:key===' '?32:key==='Tab'?9:13,modifiers:shift?8:0,...(key==='Enter'&&type==='keyDown'?{text:'\r',unmodifiedText:'\r'}:{})},await browser.sessionPromise);await pageValue(browser,'new Promise(resolve=>setTimeout(resolve,0))');}

export async function generateFollowUpPage(doc, name) {
 const input=path.join(dir,`${name}.json`), file=path.join(dir,`${name}.html`);
 fs.writeFileSync(input,JSON.stringify(doc));
 const result=await runFast(['render','explainer',input,file],{cwd:process.cwd()});
 assert.equal(result.status,0,result.stderr||result.stdout);
 return file;
}

export async function followUpNavigation(browser, command, params={}) {
 const session=await browser.sessionPromise;
 const loaded=browser.cdp.waitFor('Page.loadEventFired',session);
 loaded.catch(()=>{});
 const response=await browser.cdp.send(command,params,session);
 assert.equal(response.errorText,undefined);
 await loaded;
}
