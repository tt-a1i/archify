import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderFixture } from './helpers/cli.mjs';
import { ChromeVisualBrowser, findChrome } from '../archify/bin/visual-check.mjs';

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'archify');
const chrome = process.env.ARCHIFY_CHROME ? findChrome() : null;

test('Export preserves menu, clipboard, semantic cards and recording lifecycles', {
  skip: chrome ? false : 'Set ARCHIFY_CHROME to run real-browser Export checks.',
  concurrency: 2,
}, async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-export-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const evidence = process.env.ARCHIFY_EXPORT_RUNTIME_EVIDENCE;
  const records = [];
  if (evidence) fs.mkdirSync(evidence, { recursive: true });
  t.after(() => { if (evidence) fs.writeFileSync(path.join(evidence, 'observations.json'), JSON.stringify(records, null, 2) + '\n'); });
  const baseSource = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples/web-app.architecture.json'), 'utf8'));
  delete baseSource.meta.animation;
  baseSource.meta.visual_preset = 'signal-flow';

  // Each lane owns its own rendered fixture path and isolated Chrome process so
  // mutating fixture tests never collide and MediaRecorder tests run sequentially.
  async function createLane(laneName, laneTest) {
    const laneScratch = path.join(scratch, laneName);
    fs.mkdirSync(laneScratch, { recursive: true });
    const input = path.join(laneScratch, 'motion.json');
    const file = path.join(laneScratch, 'motion.html');
    fs.writeFileSync(input, JSON.stringify(baseSource));
    await renderFixture('architecture', input, file);
    const browser = new ChromeVisualBrowser(chrome, { isolatedProcess: true });
    laneTest.after(() => browser.close());
    const session = await browser.sessionPromise;
    const send = (method, params = {}) => browser.cdp.send(method, params, session);
    await browser.cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    async function run(expression) {
      const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
      return result.result?.value;
    }
    // Instrument browser boundaries only: all serialization, drawing and encoding
    // remain production code. Each navigation restores the original environment.
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.exportErrors=[];window.exportAlerts=[];window.exportConsole=[];
      addEventListener('error',e=>exportErrors.push(e.message));
      addEventListener('unhandledrejection',e=>exportErrors.push(String(e.reason)));
      window.alert=message=>exportAlerts.push(message);
      console.error=(...args)=>exportConsole.push(args.map(String).join(' '));
      window.exportUrls=new Map();window.exportDownloads=[];window.exportTracks=[];window.exportCancelled=[];
      const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
      URL.createObjectURL=blob=>{const url=create(blob);exportUrls.set(url,{blob,revoked:false,revocations:0});return url;};
      URL.revokeObjectURL=url=>{const item=exportUrls.get(url);if(item){item.revoked=true;item.revocations++;}revoke(url);};
      const click=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){if(this.download){exportDownloads.push({name:this.download,blob:exportUrls.get(this.href).blob,attached:this.isConnected});return;}return click.call(this);};
      const capture=HTMLCanvasElement.prototype.captureStream;
      if(capture)HTMLCanvasElement.prototype.captureStream=function(...args){const stream=capture.apply(this,args);exportTracks.push(...stream.getTracks());return stream;};
      const cancel=window.cancelAnimationFrame;
      window.cancelAnimationFrame=id=>{exportCancelled.push(id);return cancel(id);};
      // Activation can survive asynchronous work. Observe the actual handler
      // stack so even a microtask cannot masquerade as synchronous construction.
      window.copyInClickHandler=false;
      const listen=EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener=function(type,listener,options){
        if(this.id==='export-menu'&&type==='click'&&typeof listener==='function'){
          const handler=listener;
          listener=function(event){
            copyInClickHandler=true;
            try{return handler.call(this,event);}finally{copyInClickHandler=false;}
          };
        }
        return listen.call(this,type,listener,options);
      };
      window.exportWait=(predicate,limit=12000)=>new Promise((resolve,reject)=>{const start=performance.now();function poll(){if(predicate())return resolve();if(performance.now()-start>limit)return reject(new Error('Export observation timed out'));setTimeout(poll,20);}poll();});
      const fault=new URL(location.href).searchParams.get('fault');
      if(fault==='unsupported'){window.MediaRecorder=undefined;window.ClipboardItem=undefined;HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/png;base64,';}
    ` });
    async function load({ width = 1440, theme = 'dark', extra = '' } = {}) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
      await send('Page.navigate', { url: pathToFileURL(file).href + '?theme=' + theme + extra });
      await loaded;
      await run('Archify.layoutStability.whenStable()');
    }
    async function key(key, code, windowsVirtualKeyCode) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
    }
    async function click(selector) {
      const point = await run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    }
    async function record(label) {
      const value = await run(`({open:Archify.exportMenu.isOpen(),expanded:document.getElementById('btn-export').getAttribute('aria-expanded'),
        active:document.activeElement.id||document.activeElement.dataset.action||document.activeElement.dataset.format,
        downloads:exportDownloads.map(d=>({name:d.name,type:d.blob.type,attached:d.attached})),
        urls:[...exportUrls.values()].map(u=>({type:u.blob.type,revoked:u.revoked})),tracks:exportTracks.map(t=>t.readyState),
        receipt:Object.fromEntries([...document.documentElement.attributes].filter(a=>a.name.startsWith('data-last-export-')&&!a.name.endsWith('-bytes')).map(a=>[a.name,a.value])),
        errors:exportErrors,alerts:exportAlerts,console:exportConsole,
        external:performance.getEntriesByType('resource').map(r=>r.name).filter(n=>/^https?:/.test(n))})`);
      assert.deepEqual(value.errors, [], label);
      assert.deepEqual(value.external, [], label);
      records.push({ label, ...value });
      return value;
    }
    return { scratch: laneScratch, input, file, browser, session, send, run, load, key, click, record };
  }
  const errorToastReady = `(()=>{const el=document.querySelector('.archify-toast');return Boolean(el&&el.getAttribute('role')==='alert'&&el.getAttribute('data-tone')==='error'&&el.classList.contains('show')&&el.textContent.trim().length>0);})()`;
  const route = `Archify.routeProbe.begin({source:'users',focusNode:false});if(!Archify.routeProbe.choose('db',{updateUrl:false}))throw new Error('route fixture failed');`;
  const reach = `Archify.focus.set('api',{toggle:false,updateUrl:false});if(!Archify.focus.reach('downstream',{toggle:false,updateUrl:false,reveal:false}))throw new Error('reach fixture failed');`;

  const runMenuAndStaticLane = async (st) => {
    const { scratch: laneScratch, input, file, browser, session, send, run, load, key, click, record } = await createLane('menu-static', st);
    await st.test('removed share actions cannot be invoked through the menu or old API', async () => {
    await load();
    assert.equal(await run(`document.querySelector('[data-format="share-card"], [data-action="copy-share-card"]') === null`), true);
    assert.equal(await run(`typeof Archify.exportMenu.copyShareCard`), 'undefined');
    assert.equal(await run(`Archify.exportMenu.shareCard().then(()=>false,()=>true)`), true);
    assert.equal(await run(`Archify.exportMenu.run('share-card').then(()=>false,()=>true)`), true);
    const state = await record('removed-share-actions');
    assert.deepEqual(state.downloads, []);
    assert.deepEqual(state.urls, []);
    assert.deepEqual(state.receipt, {});
    assert.deepEqual(state.console, []);
  });

    await st.test('native menu input skips unavailable entries and preserves focus and mutual exclusion', async () => {
    for (const width of [390, 720, 1440]) {
      await load({ width, extra: '&fault=unsupported' });
      assert.deepEqual(await run('Object.keys(Archify.exportMenu).sort()'), ['close','downloadReachShareCard','downloadRouteShareCard','isOpen','open','run','shareCard','syncReachShare','syncRouteShare'].sort());
      assert.deepEqual(await run('Object.keys(Archify.motion).sort()'), ['canRecord','recordWebm']);
      assert.deepEqual(await run(`[...document.querySelectorAll('#export-menu [data-format="jpeg"],#export-menu [data-format="webp"],#export-menu [data-format="webm"],#export-menu [data-action="copy"]')].map(e=>e.disabled)`), [true,true,true,true]);
      const controls = await run(`(() => {
        const visible = element => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(element).visibility !== 'hidden'; };
        const facts = element => { const r = element.getBoundingClientRect(); return { id: element.id, width: r.width, height: r.height, name: (element.getAttribute('aria-label') || element.textContent).trim(), tabIndex: element.tabIndex }; };
        return {
          toolbar: [...document.querySelectorAll('#btn-theme, #btn-preset, #btn-present, #btn-export')].filter(visible).map(facts),
          dock: [...document.querySelectorAll('.diagram-nav button')].filter(visible).map(facts),
        };
      })()`);
      assert.equal(controls.toolbar.length, 4, 'primary controls remain visible');
      assert.ok(controls.toolbar.every(control => control.height >= 44 && control.name && control.tabIndex >= 0), JSON.stringify(controls));
      if (width <= 720) assert.ok(controls.dock.every(control => control.width >= 44 && control.height >= 44 && control.name && control.tabIndex >= 0), JSON.stringify(controls));
      await run("document.getElementById('btn-theme').focus()");
      await key('Tab', 'Tab', 9);
      const nextControl = await run('document.activeElement.id');
      assert.ok(nextControl !== 'btn-theme' && controls.toolbar.some(control => control.id === nextControl),
        'native Tab reaches another named toolbar control without freezing their order');
      await run(`document.getElementById('btn-export').focus()`);
      await key('ArrowUp', 'ArrowUp', 38);
      const last = await run(`document.activeElement.dataset.format||document.activeElement.dataset.action`);
      await key('Home', 'Home', 36);
      const first = await run(`document.activeElement.dataset.format||document.activeElement.dataset.action`);
      assert.notEqual(first, last);
      await key('ArrowUp', 'ArrowUp', 38);
      assert.equal(await run(`document.activeElement.dataset.format||document.activeElement.dataset.action`), last);
      await key('ArrowDown', 'ArrowDown', 40);
      assert.equal(await run(`document.activeElement.dataset.format||document.activeElement.dataset.action`), first);
      await key('End', 'End', 35);
      assert.equal(await run(`document.activeElement.dataset.format||document.activeElement.dataset.action`), last);
      await key('Escape', 'Escape', 27);
      assert.equal((await record('escape-' + width)).active, 'btn-export');
      assert.equal(await run('Archify.exportMenu.isOpen()'), false);
      await click('#btn-export');
      await key('Tab', 'Tab', 9);
      assert.equal(await run('Archify.exportMenu.isOpen()'), false);
      await click('#btn-export');
      assert.equal(await run(`document.getElementById('export-menu').contains(document.elementFromPoint(5,5))`), false);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 5, y: 5, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 5, button: 'left', clickCount: 1 });
      assert.equal(await run('Archify.exportMenu.isOpen()'), false);
      await run('Archify.preset.open();Archify.exportMenu.open()');
      assert.equal(await run('Archify.preset.isOpen()'), false);
      await run('Archify.semanticLens.open();Archify.exportMenu.open()');
      assert.equal(await run('Archify.semanticLens.isOpen()'), false);
      const menu = await run(`(() => { const r = document.getElementById('export-menu').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight }; })()`);
      assert.ok(menu.left >= -1 && menu.right <= menu.width + 1 && menu.top >= -1 && menu.bottom <= menu.height + 1, JSON.stringify(menu));
      const state = await record('menu-' + width);
      assert.equal(state.open, true);assert.equal(state.expanded, 'true');assert.deepEqual(state.console, []);
    }
  });

    await st.test('auto-open and themed menu rendering keep stable layout', async () => {
    for (const theme of ['dark', 'light']) {
      await load({ theme, extra: '&openExport=1' });
      await run('exportWait(()=>Archify.exportMenu.isOpen())');
      const state = await record('auto-' + theme);
      assert.equal(state.expanded, 'true');assert.deepEqual(state.console, []);
      if (evidence) {
        await run(`Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getTiming().iterations)).map(a=>a.finished.catch(()=>{})))`);
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(evidence, theme + '-menu.png'), Buffer.from(shot.data, 'base64'));
      }
      await run('Archify.exportMenu.close(false); Archify.view.zoomOut()');
      await run('Archify.layoutStability.whenStable()');
      const indicator = await run(`(() => { const detail = document.querySelector('[data-view-detail]'), percent = document.querySelector('[data-view-percent]'); return { detailVisible: !detail.hidden, detail: detail.textContent.trim(), percent: percent.textContent, scale: Archify.view.state().scale }; })()`);
      assert.equal(indicator.detailVisible, true);
      assert.ok(indicator.detail && !indicator.detail.includes('%'), 'detail has its own label');
      assert.equal(indicator.percent, Math.round(indicator.scale * 100) + '%');
      assert.notEqual(indicator.percent, '100%');
      await click('[data-view="reset"]');
      await run('Archify.layoutStability.whenStable()');
      assert.deepEqual(await run("({detailHidden: document.querySelector('[data-view-detail]').hidden, percent: document.querySelector('[data-view-percent]').textContent})"), { detailHidden: true, percent: '100%' });
    }
  });

    await st.test('Excalidraw export keeps label edits when an edge plate has an empty transform', async () => {
    await load();
    const result = await run(`(async () => {
      const edit = Archify.directEdit;
      edit.enter();
      const applied = edit.applyPatch({ ...edit.patch(), edges: { 'api-sql': { hidden: true } } });
      const plate = document.querySelector('g[data-edge-id="api-sql"]');
      plate.setAttribute('transform', '');
      await Archify.exportMenu.run('excalidraw');
      edit.reset();
      if (!exportDownloads.length) return { alerts: exportAlerts, errors: exportErrors };
      const scene = JSON.parse(await exportDownloads[0].blob.text());
      return { applied, alerts: exportAlerts, type: scene.type, transform: plate.getAttribute('transform'),
        hidden: scene.elements.some(el => el.containerId === 'edge-api-sql'),
        visible: scene.elements.find(el => el.containerId === 'edge-cache-read-through')?.originalText };
    })()`);
    assert.deepEqual(result, { applied: true, alerts: [], type: 'excalidraw', transform: '', hidden: false, visible: 'read-through' });
  });

    await st.test('semantic card downloads retain snapshots, receipts and URL lifetime', async () => {
    for (const variant of ['route', 'reach']) {
      await load();await run(variant === 'route' ? route : reach);
      await run(`Archify.exportMenu.open();document.querySelector('[data-action="${variant}-share-card"]').focus()`);
      const result = await run(`(async()=>{let triggerFocus=0;const trigger=document.getElementById('btn-export');const onFocus=()=>triggerFocus++;trigger.addEventListener('focus',onFocus);const blob=await Archify.exportMenu.${variant === 'route' ? 'downloadRouteShareCard' : 'downloadReachShareCard'}();const image=await createImageBitmap(blob);const dimensions=[image.width,image.height];image.close();trigger.removeEventListener('focus',onFocus);return {dimensions,triggerFocus,type:blob.type};})()`);
      assert.deepEqual(result, { dimensions: [1200,630], triggerFocus: 0, type: 'image/png' });
      const live = await record(variant + '-download');
      assert.equal(live.receipt['data-last-export-variant'], variant);
      assert.equal(live.receipt['data-last-export-canonical'], 'false');
      assert.equal(live.receipt['data-last-export-' + variant + '-state-clean'], 'true');
      assert.ok(live.downloads[0].name.endsWith(variant === 'route' ? '-route-share-card.png' : '-downstream-reach-share-card.png'));
      assert.deepEqual(live.urls.map(u=>u.revoked), [true,false]);
      assert.equal(await run(`document.querySelectorAll('a[download]').length`), 0);
      await run('exportWait(()=>[...exportUrls.values()].every(u=>u.revoked))');
      assert.deepEqual((await record(variant + '-released')).urls.map(u=>u.revoked), [true,true]);
      await run(`Archify.exportMenu.open();${variant === 'route' ? 'Archify.routeProbe.clear()' : 'Archify.focus.clearReach()'};`);
      assert.equal(await run(`document.querySelector('[data-action="${variant}-share-card"]').hidden`), true);
      await run(`Archify.exportMenu.${variant === 'route' ? 'downloadRouteShareCard' : 'downloadReachShareCard'}()`);
      await run(`exportWait(()=>${errorToastReady})`);
      const missing = await record(variant + '-invalidated');
      assert.equal(missing.receipt['data-last-export-error-format'], 'share-card');
      assert.equal(missing.receipt['data-last-export-variant'], undefined);
      assert.deepEqual(missing.alerts, []);
      // Verify rapid consecutive error toasts keep the latest message and dismiss after display.
      await run(`Archify.exportMenu.${variant === 'route' ? 'downloadRouteShareCard' : 'downloadReachShareCard'}();Archify.exportMenu.${variant === 'route' ? 'downloadRouteShareCard' : 'downloadReachShareCard'}();`);
      await run(`exportWait(()=>${errorToastReady})`);
      assert.equal(await run(`document.querySelector('.archify-toast').classList.contains('show')`), true);
      await run(`exportWait(()=>!document.querySelector('.archify-toast').classList.contains('show')&&document.querySelector('.archify-toast').textContent.length>0)`);
      // An invalid provider snapshot must not be sanitized into a different route.
      await run(variant === 'route' ? route : reach);
      await run(`(()=>{const provider=${variant === 'route' ? 'Archify.routeProbe' : 'Archify.focus'};const method=${JSON.stringify(variant === 'route' ? 'exportSnapshot' : 'reachabilitySnapshot')};const snapshot=provider[method]();snapshot.nodeIds=['missing'];provider[method]=()=>snapshot;})()`);
      assert.equal(await run(`Archify.exportMenu.shareCard({variant:${JSON.stringify(variant)}}).then(()=>false,()=>true)`), true);
      assert.equal((await record(variant + '-malformed')).downloads.length, 1);
    }
  });

    await st.test('clipboard keeps promise construction in the click and distinct fallback/error receipts', async () => {
    for (const mode of ['promise','fallback','reject']) {
      const action = 'copy';
      await load();
      await run(`window.copyCalls=[];window.copyDone=false;window.copyBlob=null;
        window.ClipboardItem=class {constructor(data){const value=data['image/png'];copyCalls.push({promise:value instanceof Promise,gesture:navigator.userActivation.isActive,inClickHandler:copyInClickHandler});if(${JSON.stringify(mode)}==='fallback'&&value instanceof Promise)throw new Error('promise unsupported');this.value=value;}};
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write(items){copyCalls.push({write:true});if(${JSON.stringify(mode)}==='reject'){copyDone=true;return Promise.reject(new Error('clipboard denied'));}return Promise.resolve(items[0].value).then(blob=>{copyBlob=blob;copyDone=true;});}}});
        document.querySelector('[data-action="${action}"]').disabled=false;Archify.exportMenu.open();`);
      await click(`[data-action="${action}"]`);
      await run(`exportWait(()=>copyDone&&(${JSON.stringify(mode)}==='reject'?${errorToastReady}:document.querySelector('.archify-toast').textContent.length>0))`);
      const calls = await run('copyCalls');
      assert.deepEqual(calls[0], { promise: true, gesture: true, inClickHandler: true });
      if (mode === 'fallback') assert.equal(calls[1].inClickHandler, false, 'Blob fallback remains asynchronous');
      assert.deepEqual(calls.map(c=>c.write?'write':c.promise?'promise':'blob'), mode === 'fallback' ? ['promise','blob','write'] : ['promise','write']);
      const state = await record(action + '-' + mode);
      assert.equal(state.active, 'btn-export');
      if (mode !== 'reject') {
        assert.equal(await run('copyBlob.type'), 'image/png');
        const dims = await run('(async()=>{const b=await createImageBitmap(copyBlob);const size=[b.width,b.height];b.close();return size;})()');
        assert.ok(dims[0] > 1200);
        assert.equal(state.receipt['data-last-export-format'], undefined);
      } else {
        assert.deepEqual(state.alerts, []);
        assert.equal(state.receipt['data-last-export-error-format'], undefined);
      }
      await run('exportWait(()=>[...exportUrls.values()].every(u=>u.revoked))');
    }
    await load({extra:'&fault=unsupported'});
    assert.equal(await run(`document.querySelector('[data-action="copy"]').disabled`), true);
    assert.equal((await record('clipboard-unavailable')).alerts.length, 0);
  });

    await st.test('raster failures release sources and retain retry and synchronous SVG behavior', async () => {
    for (const fault of ['image','context','null-blob']) {
      await load();
      await run(`window.savedImage=Image;window.savedContext=HTMLCanvasElement.prototype.getContext;window.savedToBlob=HTMLCanvasElement.prototype.toBlob;`);
      if (fault === 'image') await run(`window.Image=class {set src(value){queueMicrotask(()=>this.onerror(new Error('image failed')));}}`);
      if (fault === 'context') await run('HTMLCanvasElement.prototype.getContext=()=>null');
      if (fault === 'null-blob') await run('HTMLCanvasElement.prototype.toBlob=function(callback){callback(null)}');
      await run(`Archify.exportMenu.run('png')`);
      await run(`exportWait(()=>${errorToastReady})`);
      const state = await record('raster-' + fault);
      assert.equal(state.receipt['data-last-export-error-format'],'png');assert.deepEqual(state.alerts,[]);
      assert.equal(state.urls.length,1);assert.equal(state.urls[0].revoked,true);assert.deepEqual(state.downloads,[]);
      await run(`window.Image=savedImage;HTMLCanvasElement.prototype.getContext=savedContext;HTMLCanvasElement.prototype.toBlob=savedToBlob;Archify.exportMenu.run('png')`);
      await run('exportWait(()=>exportDownloads.length===1)');
      assert.equal((await record('retry-' + fault)).receipt['data-last-export-error-format'],undefined);
    }
    await load();
    const sync = await run(`(()=>{const svg=document.querySelector('.diagram-container > svg'),clone=svg.cloneNode;svg.cloneNode=()=>{throw new Error('sync serialization')};try{Archify.exportMenu.run('svg');return false;}catch(e){return e.message==='sync serialization';}finally{svg.cloneNode=clone;}})()`);
    assert.equal(sync,true);assert.deepEqual((await record('svg-sync-throw')).receipt,{});
  });

    await st.test('standalone SVG keeps intrinsic dimensions without changing Viewer or raster sizing', async () => {
    const fixtures = [
      ['architecture', 'web-app.architecture.json'],
      ['workflow', 'agent-tool-call.workflow.json'],
      ['sequence', 'cache-miss-request.sequence.json'],
      ['dataflow', 'product-analytics.dataflow.json'],
      ['lifecycle', 'agent-run.lifecycle.json'],
    ];
    try {
      for (const [mode, fixture] of fixtures) {
        await renderFixture(mode, path.join(skillRoot, 'examples', fixture), file);
        for (const theme of ['dark', 'light']) {
          await load({ theme });
          const dimensions = await run(`(()=>{const v=document.querySelector('.diagram-container svg').viewBox.baseVal;return [v.width,v.height];})()`);
          const viewerWidths = [];
          for (const width of [640, 1440]) {
            await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await run('Archify.layoutStability.whenStable()');
            viewerWidths.push(await run(`document.querySelector('.diagram-container svg').getBoundingClientRect().width`));
          }
          assert.notEqual(viewerWidths[0], viewerWidths[1], `${mode}: Viewer remains responsive`);
          const original = await run(`document.querySelector('.diagram-container svg').outerHTML`);
          await run(`Archify.exportMenu.run('svg')`);
          await run('exportWait(()=>exportDownloads.length===1)');
          const svgText = await run('exportDownloads[0].blob.text()');
          const svgFile = path.join(evidence || laneScratch, `${mode}-${theme}.svg`);
          fs.writeFileSync(svgFile, svgText);
          assert.match(svgText, /<metadata id="archify-software-notices">/);
          assert.match(svgText, /Copyright \(c\) 2025 Cocoon AI/);
          assert.match(svgText, /Apache License/);
          const figure = await run(`(()=>{const v=document.querySelector('.diagram-container svg').viewBox.baseVal;const sub=(document.querySelector('.header .subtitle')||{}).textContent;const header=document.querySelector('.header h1')?32+(sub&&sub.trim()?24:0)+18:0;return [(v.width+104)*4,(v.height+104+header)*4];})()`);
          const rasterSizes = [];
          // All modes exercise real raster sizing. Shared MIME/quality encoding
          // branches additionally run on architecture in both themes.
          for (const format of mode === 'architecture' ? ['png', 'jpeg', 'webp'] : ['png']) {
            await run(`Archify.exportMenu.run('${format}')`);
            const result = await run(`(async()=>{const blob=exportDownloads.at(-1).blob;const image=await createImageBitmap(blob);const dimensions=[image.width,image.height];image.close();return {dimensions,type:blob.type};})()`);
            assert.deepEqual(result.dimensions, figure, `${mode} ${theme} ${format}: native 4x framed raster`);
            assert.equal(result.type, 'image/' + format);
            rasterSizes.push({ format, ...result });
            if (evidence) {
              const bytes = await run('(async()=>Array.from(new Uint8Array(await exportDownloads.at(-1).blob.arrayBuffer())))()');
              fs.writeFileSync(path.join(evidence, `${mode}-${theme}.${format}`), Buffer.from(bytes));
            }
          }
          assert.equal(await run(`document.querySelector('.diagram-container svg').outerHTML`), original, 'exports leave the live SVG unchanged');
          await record(`${mode}-${theme}-sizing`);
          for (const width of [640, 1440]) {
            await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
            const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
            await send('Page.navigate', { url: pathToFileURL(svgFile).href });
            await loaded;
            await run('document.fonts.ready');
            const actual = await run(`(()=>{const s=document.documentElement,r=s.getBoundingClientRect(),v=s.viewBox.baseVal;return {rendered:[r.width,r.height],attributes:[Number(s.getAttribute('width')),Number(s.getAttribute('height'))],viewBox:[v.width,v.height]};})()`);
            records.push({ label: `${mode}-${theme}-direct-${width}`, ...actual, viewerWidths, rasterSizes });
            if (evidence && mode === 'architecture') {
              const shot = await send('Page.captureScreenshot', { format: 'png' });
              fs.writeFileSync(path.join(evidence, `${mode}-${theme}-direct-${width}.png`), Buffer.from(shot.data, 'base64'));
            }
            assert.deepEqual(actual.attributes, dimensions);
            assert.deepEqual(actual.viewBox, dimensions);
            assert.deepEqual(actual.rendered, dimensions, `${mode} ${theme}: intrinsic size at ${width}px viewport`);
          }
          if (mode === 'architecture') {
            const { labels, userTitle, userSublabel } = await run(`(() => {
              const svg = document.documentElement;
              svg.style.width = '830px';
              svg.style.height = 'auto';
              const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
              const projectedSize = text => parseFloat(getComputedStyle(text).fontSize) * scale;
              const labels = [...svg.querySelectorAll('g[data-edge-from] > text')].map(text => {
                const bounds = text.getBBox();
                const plate = text.previousElementSibling.getBBox();
                return {
                  label: text.textContent,
                  size: projectedSize(text),
                  fits: bounds.x >= plate.x && bounds.x + bounds.width <= plate.x + plate.width,
                };
              });
              const users = svg.querySelector('g[data-node-id="users"]');
              return {
                labels,
                userTitle: projectedSize(users.querySelector('text[data-node-label]')),
                userSublabel: projectedSize(users.querySelector('text.t-muted')),
              };
            })()`);
            assert.ok(labels.length > 0, 'the exported architecture has relationship labels');
            for (const { label, size, fits } of labels) {
              assert.ok(size >= 7.5, `${theme} ${label}: label is ${size}px at 830px`);
              assert.ok(fits, `${theme} ${label}: text extends past the label background`);
            }
            assert.ok(userTitle >= 10.5, `${theme}: the roomy card title is ${userTitle}px at 830px`);
            assert.ok(userSublabel >= 7.75, `${theme}: the roomy card sublabel is ${userSublabel}px at 830px`);
          }
        }
      }
    } finally {
      await renderFixture('architecture', input, file);
    }
  });

    await st.test('SVG download declares UTF-8 and preserves mixed-script label shapes', async () => {
    const originalInput = fs.readFileSync(input, 'utf8');
    try {
      const cjkSource = JSON.parse(originalInput);
      cjkSource.components[0].label = '用户入口';
      const mixedLabels = ['OAuth 验证', 'API สวัสดี', 'HTTP إعادةُ', 'Cafe\u0301 OK', 'OK 🗄️'];
      for (const [index, label] of mixedLabels.entries()) cjkSource.connections[[0, 1, 3, 5, 7][index]].label = label;
      fs.writeFileSync(input, JSON.stringify(cjkSource));
      await renderFixture('architecture', input, file);
      await load();
      await run(`Archify.exportMenu.run('svg')`);
      await run('exportWait(()=>exportDownloads.length===1)');
      const download = await run(`exportDownloads[0].blob.text().then(text=>({name:exportDownloads[0].name,type:exportDownloads[0].blob.type,text}))`);
      assert.ok(download.name.endsWith('.svg'));
      assert.equal(download.type, 'image/svg+xml;charset=utf-8');
      assert.ok(download.text.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), 'standalone SVG must declare its UTF-8 encoding');
      assert.ok(download.text.includes('用户入口'), 'CJK label must survive serialization');
      const exported = await run(`exportDownloads[0].blob.text().then(source => {
        const svg = new DOMParser().parseFromString(source, 'image/svg+xml');
        return [...svg.querySelectorAll('g[data-edge-from] > text')].map(text => ({
          label: text.textContent,
          size: Number(text.getAttribute('font-size')),
          fitted: text.hasAttribute('textLength'),
        }));
      })`);
      for (const [index, label] of mixedLabels.entries()) {
        const relationship = exported.find(entry => entry.label === label);
        assert.ok(relationship, `${label}: SVG dropped the relationship text`);
        assert.equal(relationship.fitted, false, `${label}: SVG must retain natural glyph proportions`);
        if (index === 0) assert.ok(relationship.size > 8, `${label}: mixed CJK label should grow where space permits`);
        else assert.equal(relationship.size, 8, `${label}: preserve the established size for fallback glyphs`);
      }
      await record('svg-utf8');
    } finally {
      fs.writeFileSync(input, originalInput);
      await renderFixture('architecture', input, file);
    }
  });

    await st.test('classic preset hides background grid in viewer and exported standalone SVGs without affecting PNG', async () => {
    const originalInput = fs.readFileSync(input, 'utf8');
    try {
      const classicSource = JSON.parse(originalInput);
      classicSource.meta.visual_preset = 'classic';
      fs.writeFileSync(input, JSON.stringify(classicSource));
      await renderFixture('architecture', input, file);

      for (const theme of ['light', 'dark']) {
        await load({ theme });
        const viewerGridStroke = await run(`getComputedStyle(document.querySelector('.diagram-container svg .c-grid')).stroke`);
        assert.equal(viewerGridStroke, 'rgba(0, 0, 0, 0)', `viewer hides classic grid in ${theme} theme`);

        for (const format of ['svg', `svg-${theme}`]) {
          await load({ theme });
          const countBefore = await run('exportDownloads.length');
          await run(`Archify.exportMenu.run('${format}')`);
          await run(`exportWait(() => exportDownloads.length === ${countBefore + 1})`);
          const svgText = await run('exportDownloads.at(-1).blob.text()');
          const exportPath = path.join(laneScratch, `classic-${format}-${theme}.svg`);
          fs.writeFileSync(exportPath, svgText);

          const loaded = browser.cdp.waitFor('Page.loadEventFired', session);
          await send('Page.navigate', { url: pathToFileURL(exportPath).href });
          await loaded;
          const rootPreset = await run(`document.documentElement.getAttribute('data-preset')`);
          const stroke = await run(`getComputedStyle(document.querySelector('.c-grid')).stroke`);
          assert.equal(rootPreset, 'classic', `exported ${format} root retains data-preset="classic"`);
          assert.equal(stroke, 'rgba(0, 0, 0, 0)', `classic ${format} SVG export hides 40px grid`);
          fs.rmSync(exportPath, { force: true });
        }

        await load({ theme });
        const pngCountBefore = await run('exportDownloads.length');
        await run(`Archify.exportMenu.run('png')`);
        await run(`exportWait(() => exportDownloads.length === ${pngCountBefore + 1})`);
        const lastReceipt = await run(`document.documentElement.getAttribute('data-last-export-format')`);
        assert.equal(lastReceipt, 'png', `png export succeeds in ${theme} theme`);
      }

      const blueprintSource = JSON.parse(originalInput);
      blueprintSource.meta.visual_preset = 'blueprint';
      fs.writeFileSync(input, JSON.stringify(blueprintSource));
      await renderFixture('architecture', input, file);
      await load({ theme: 'dark' });
      const bpCountBefore = await run('exportDownloads.length');
      await run(`Archify.exportMenu.run('svg')`);
      await run(`exportWait(() => exportDownloads.length === ${bpCountBefore + 1})`);
      const bpSvgText = await run('exportDownloads.at(-1).blob.text()');
      const bpExportPath = path.join(laneScratch, 'blueprint-svg.svg');
      fs.writeFileSync(bpExportPath, bpSvgText);
      const bpLoaded = browser.cdp.waitFor('Page.loadEventFired', session);
      await send('Page.navigate', { url: pathToFileURL(bpExportPath).href });
      await bpLoaded;
      const bpStroke = await run(`getComputedStyle(document.querySelector('.c-grid')).stroke`);
      const bpOpacity = await run(`getComputedStyle(document.querySelector('.c-grid')).opacity`);
      assert.notEqual(bpStroke, 'rgba(0, 0, 0, 0)', 'blueprint SVG export preserves visible grid stroke');
      assert.equal(bpOpacity, '0.78', 'blueprint SVG export preserves styled grid opacity');
      fs.rmSync(bpExportPath, { force: true });
    } finally {
      fs.writeFileSync(input, originalInput);
      await renderFixture('architecture', input, file);
    }
  });
  };

  const runRecordingLane = async (st) => {
    const { run, load, click, record } = await createLane('recording', st);
    await st.test('recording succeeds with real encoding and releases tracks and the background URL', async () => {
    await load();assert.equal(await run('Archify.motion.canRecord()'),true);
    const result = await run(`(async()=>{const blob=await Archify.motion.recordWebm({duration:500,fps:10});window.recordedBlob=blob;const url=URL.createObjectURL(blob),video=document.createElement('video');video.muted=true;video.src=url;await new Promise((resolve,reject)=>{video.onloadeddata=resolve;video.onerror=()=>reject(new Error('WebM decode failed'));});const dimensions=[video.videoWidth,video.videoHeight];await video.play();await new Promise(resolve=>video.requestVideoFrameCallback(resolve));video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);return {type:blob.type,nonempty:blob.size>0,dimensions,cancelled:exportCancelled.length>0};})()`);
    assert.match(result.type,/^video\/webm/);assert.equal(result.nonempty,true);assert.equal(result.cancelled,true);assert.ok(result.dimensions.every(n=>n>0&&n%2===0));
    const state = await record('webm-real');assert.ok(state.tracks.length>0);assert.ok(state.tracks.every(s=>s==='ended'));assert.ok(state.urls.every(u=>u.revoked));assert.deepEqual(state.console,[]);
    if(evidence){const bytes=await run(`(async()=>Array.from(new Uint8Array(await recordedBlob.arrayBuffer())))()`);fs.writeFileSync(path.join(evidence,'recording.webm'),Buffer.from(bytes));}
  });

    await st.test('menu recording writes its receipt and downloads the real default-duration WebM', async () => {
    await load();await run('Archify.exportMenu.open()');
    await click('[data-format="webm"]');
    await run('exportWait(()=>exportDownloads.length===1,20000)');
    const state=await record('webm-download');
    assert.equal(state.active,'btn-export');assert.equal(state.receipt['data-last-export-format'],'webm');
    assert.equal(state.receipt['data-last-export-canonical'],'true');assert.deepEqual(state.console,[]);
    assert.ok(state.downloads[0].name.endsWith('.webm'));assert.match(state.downloads[0].type,/^video\/webm/);
    assert.equal(await run('Number(document.documentElement.dataset.lastMotionBytes)===exportDownloads[0].blob.size&&exportDownloads[0].blob.size>0'),true);
    assert.ok(state.tracks.length>0);assert.ok(state.tracks.every(s=>s==='ended'));
    assert.deepEqual(state.urls.map(u=>u.revoked),[true,false]);
    await run('exportWait(()=>[...exportUrls.values()].every(u=>u.revoked))');
  });

  // 只替换指定的浏览器故障边界；图片、画布、流和其余编码过程仍使用真实实现。
  async function recordingFault(fault) {
    await run(`window.webmOriginals={Image,MediaRecorder,capture:HTMLCanvasElement.prototype.captureStream,
      context:HTMLCanvasElement.prototype.getContext,draw:CanvasRenderingContext2D.prototype.drawImage};
      window.webmRecorders=[];window.webmLateEvents=0;window.webmDraws=0;
      window.restoreWebmFault=()=>{window.Image=webmOriginals.Image;window.MediaRecorder=webmOriginals.MediaRecorder;
        HTMLCanvasElement.prototype.captureStream=webmOriginals.capture;
        HTMLCanvasElement.prototype.getContext=webmOriginals.context;
        CanvasRenderingContext2D.prototype.drawImage=webmOriginals.draw;};
      window.webmFault=${JSON.stringify(fault)};
      window.webmFailure=new Error('recording boundary: '+webmFault);
      if(webmFault==='image')window.Image=class {set src(value){queueMicrotask(()=>this.onerror&&this.onerror());}};
      if(webmFault==='context-null')HTMLCanvasElement.prototype.getContext=()=>null;
      if(webmFault==='context-throw')HTMLCanvasElement.prototype.getContext=()=>{throw webmFailure;};
      if(webmFault==='capture')HTMLCanvasElement.prototype.captureStream=()=>{throw webmFailure;};
      if(webmFault==='first-frame'||webmFault==='later-frame')CanvasRenderingContext2D.prototype.drawImage=function(...args){
        if(++webmDraws>=(webmFault==='first-frame'?1:2))throw webmFailure;
        return webmOriginals.draw.apply(this,args);
      };
      window.MediaRecorder=class extends webmOriginals.MediaRecorder {
        constructor(...args){super(...args);webmRecorders.push(this);this.stopCalls=0;}
        start(...args){
          if(webmFault==='start')throw webmFailure;
          const value=super.start(...args);
          if(webmFault==='async-error'){
            const lateData=this.ondataavailable,lateStop=this.onstop,lateError=this.onerror;
            setTimeout(()=>{
              this.dispatchEvent(new ErrorEvent('error',{error:webmFailure}));
              // 模拟错误之后已经排队的回调，不能恢复成功状态或重复清理资源。
              setTimeout(()=>{lateData({data:new Blob(['late'])});lateStop();lateError({error:new Error('late error')});webmLateEvents++;},20);
            },20);
          }
          return value;
        }
        requestData(){if(webmFault==='flush')throw webmFailure;return super.requestData();}
        stop(){this.stopCalls++;if(webmFault==='stop')throw webmFailure;return super.stop();}
      };`);
  }
  async function recordingOutcome(expression = 'Archify.motion.recordWebm({duration:250,fps:10})') {
    return run(`Promise.race([
      ${expression}.then(blob=>({status:'resolved',bytes:blob.size}),error=>({status:'rejected',message:error.message})),
      new Promise(resolve=>setTimeout(()=>resolve({status:'pending'}),2000))
    ])`);
  }

  for (const fault of ['image','context-null','context-throw','capture','start','first-frame','later-frame','async-error','stop']) {
    await st.test('recording settles and releases its resources after ' + fault, async () => {
      await load();
      await recordingFault(fault);
      const outcome = await recordingOutcome();
      assert.equal(outcome.status,'rejected',JSON.stringify(outcome));
      if (!['image','context-null'].includes(fault)) assert.equal(outcome.message,'recording boundary: '+fault);
      if (fault === 'async-error') await run('exportWait(()=>webmLateEvents===1)');
      const state=await record('webm-boundary-'+fault);
      assert.deepEqual(state.downloads,[]);
      assert.ok(state.urls.length>0);assert.ok(state.urls.every(u=>u.revoked));
      assert.ok(state.tracks.every(s=>s==='ended'));
      assert.deepEqual(await run('[...exportUrls.values()].map(u=>u.revocations)'),[1]);
      if (fault === 'async-error') {
        assert.deepEqual(await run('webmRecorders.map(r=>r.state)'),['inactive']);
        const stops=await run('webmRecorders.map(r=>r.stopCalls)');
        await run('new Promise(resolve=>setTimeout(resolve,400))');
        assert.deepEqual(await run('webmRecorders.map(r=>r.stopCalls)'),stops,'完成后定时器不能再次停止录制');
      }
    });
  }

  await st.test('recording failures reach the menu receipt and a later same-page recording succeeds', async () => {
    await load();
    await recordingFault('capture');
    const outcome=await recordingOutcome(`Archify.exportMenu.run('webm').then(()=>new Blob())`);
    assert.equal(outcome.status,'resolved','菜单应处理失败并完成调用');
    const failed=await record('webm-menu-boundary');
    assert.equal(failed.receipt['data-last-export-error-format'],'webm');
    assert.equal(failed.receipt['data-last-export-error'],'recording boundary: capture');
    assert.equal(failed.receipt['data-last-export-format'],undefined);
    assert.deepEqual(failed.downloads,[]);
    assert.equal(await run(`document.querySelector('[data-format="webm"]').disabled`),true);
    await run('restoreWebmFault()');
    const retry=await recordingOutcome();
    assert.equal(retry.status,'resolved');assert.ok(retry.bytes>0);
    const retried=await record('webm-recovered');
    assert.ok(retried.urls.every(u=>u.revoked));assert.ok(retried.tracks.every(s=>s==='ended'));
    assert.deepEqual(await run('[...exportUrls.values()].map(u=>u.revocations)'),[1,1]);
  });

  await st.test('recording keeps flush best-effort and isolates overlapping calls', async () => {
    await load();
    await recordingFault('flush');
    const flushed=await recordingOutcome();
    assert.equal(flushed.status,'resolved');assert.ok(flushed.bytes>0);
    assert.ok((await record('webm-flush')).urls.every(u=>u.revoked));
    await run('restoreWebmFault()');
    const parallel=await run(`(async()=>{
      // 保留真实图片解码，确定性地让第二次调用先完成背景加载。
      const NativeImage=Image,ready=[];let imageSequence=0;
      window.Image=function(...args){
        const image=new NativeImage(...args),index=imageSequence++;let onload;
        Object.defineProperty(image,'onload',{get:()=>onload,set:value=>{onload=value;}});
        image.addEventListener('load',()=>{
          ready[index]=()=>onload&&onload.call(image);
          if(ready[0]&&ready[1]){ready[1]();ready[0]();}
        },{once:true});
        return image;
      };
      // 用调用指定的帧率标识真实流，不能把编码器构造顺序当成调用顺序。
      const capture=HTMLCanvasElement.prototype.captureStream,streamRates=new WeakMap();
      HTMLCanvasElement.prototype.captureStream=function(fps){
        const stream=capture.call(this,fps);streamRates.set(stream,fps);return stream;
      };
      const NativeRecorder=MediaRecorder,recorders=[],started=[];let overlappingStates;
      window.MediaRecorder=class extends NativeRecorder {
        constructor(stream,...args){super(stream,...args);this.rate=streamRates.get(stream);recorders.push(this);}
        start(...args){
          const result=super.start(...args);started.push(this.rate);
          if(recorders.length===2&&recorders.every(recorder=>recorder.state==='recording')){
            overlappingStates=recorders.map(recorder=>recorder.state);
            queueMicrotask(()=>recorders.find(recorder=>recorder.rate===10).dispatchEvent(
              new ErrorEvent('error',{error:new Error('first recording failed')})));
          }
          return result;
        }
      };
      const observe=promise=>promise.then(blob=>({status:'resolved',bytes:blob.size}),error=>({status:'rejected',message:error.message}));
      try{
        const outcomes=await Promise.all([observe(Archify.motion.recordWebm({duration:250,fps:10})),observe(Archify.motion.recordWebm({duration:500,fps:20}))]);
        return {outcomes,started,overlappingStates};
      }finally{window.Image=NativeImage;window.MediaRecorder=NativeRecorder;HTMLCanvasElement.prototype.captureStream=capture;}
    })()`);
    assert.deepEqual(parallel.started,[20,10],'第二次调用必须先启动编码器');
    assert.deepEqual(parallel.overlappingStates,['recording','recording'],'注入错误时两次录制必须都在进行');
    assert.equal(parallel.outcomes[0].status,'rejected');assert.equal(parallel.outcomes[0].message,'first recording failed');
    assert.equal(parallel.outcomes[1].status,'resolved');assert.ok(parallel.outcomes[1].bytes>0);
    const state=await record('webm-parallel');
    assert.ok(state.tracks.every(s=>s==='ended'));assert.ok(state.urls.every(u=>u.revoked));
    assert.deepEqual(await run('[...exportUrls.values()].map(u=>u.revocations)'),[1,1,1]);
  });

  await st.test('recording constructor/error/empty failures clean up and public run disables WebM', async () => {
    await load();
    let previousTracks = 0;
    // Consecutive failures must release their own resources without a page
    // reload doing the cleanup for them. Keep the unsupported startup separate.
    for (const fault of ['constructor','error','empty']) {
      await run(`window.MediaRecorder=class {
        static isTypeSupported(){return true;}
        constructor(){if(${JSON.stringify(fault)}==='constructor')throw new Error('recorder constructor');this.state='inactive';this.mimeType='video/webm';}
        start(){this.state='recording';if(${JSON.stringify(fault)}==='error')setTimeout(()=>{this.state='inactive';this.onerror({error:new Error('recorder error')});},20);}
        requestData(){} stop(){this.state='inactive';this.onstop();}
      };`);
      assert.equal(await run('Archify.motion.recordWebm({duration:250,fps:10}).then(()=>false,()=>true)'),true);
      const state=await record('webm-'+fault);
      assert.ok(state.urls.every(u=>u.revoked));
      assert.ok(state.tracks.length>previousTracks, `${fault}: the attempt must acquire its own stream`);
      assert.ok(state.tracks.every(s=>s==='ended'));
      previousTracks = state.tracks.length;
    }
    await load({extra:'&fault=unsupported'});
    await run(`Archify.exportMenu.run('webm')`);
    const state=await record('webm-unavailable');assert.equal(state.receipt['data-last-export-error-format'],'webm');assert.deepEqual(state.alerts,[]);
    assert.deepEqual(await run(`(()=>{const b=document.querySelector('[data-format="webm"]');return {disabled:b.disabled,opacity:b.style.opacity};})()`),{disabled:true,opacity:'0.5'});
  });

  await st.test('recording waits for a delayed first WebM chunk instead of failing empty', async () => {
    await load();
    await run(`(() => {
      const origCapture = HTMLCanvasElement.prototype.captureStream;
      window.__delayedRequestFrame = 0;
      window.__delayedStopCalls = 0;
      HTMLCanvasElement.prototype.captureStream = function (...args) {
        const stream = origCapture.apply(this, args);
        stream.getVideoTracks().forEach(track => {
          const orig = track.requestFrame?.bind(track);
          track.requestFrame = () => { window.__delayedRequestFrame++; if (orig) orig(); };
        });
        return stream;
      };
      window.MediaRecorder = class {
        static isTypeSupported() { return true; }
        constructor() { this.state = 'inactive'; this.mimeType = 'video/webm'; }
        start() { this.state = 'recording'; }
        requestData() {
          setTimeout(() => {
            if (this.state === 'recording' && this.ondataavailable) {
              this.ondataavailable({ data: new Blob(['delayed-webm-chunk'], { type: 'video/webm' }) });
            }
          }, 260);
        }
        stop() {
          window.__delayedStopCalls++;
          this.state = 'inactive';
          this.onstop();
        }
      };
    })()`);
    const outcome = await recordingOutcome('Archify.motion.recordWebm({duration:250,fps:10})');
    assert.equal(outcome.status, 'resolved', JSON.stringify(outcome));
    assert.ok(outcome.bytes > 0);
    assert.ok(await run('window.__delayedRequestFrame >= 1'), 'requests a canvas frame before flushing');
    assert.equal(await run('window.__delayedStopCalls'), 1, 'stops the recorder once after the delayed chunk arrives');
    const state = await record('webm-delayed-chunk');
    assert.ok(state.urls.every(u => u.revoked));
    assert.ok(state.tracks.every(s => s === 'ended'));
  });
  };

  const runGifLane = async (st) => {
    const { run, load, click, record } = await createLane('gif', st);
    const gifDecode = `(async()=>{const url=URL.createObjectURL(gifBlob),image=new Image();image.src=url;try{await image.decode();return {ok:true,width:image.naturalWidth,height:image.naturalHeight};}catch(e){return {ok:false,error:String(e&&e.message||e)};}finally{URL.revokeObjectURL(url);}})()`;
    // Walk the whole file the way a strict decoder (Pillow, image viewers) does:
    // if any header field or block length is wrong, a plain <img> decode still
    // succeeds but the file fails to open elsewhere.
    // Walk the whole file the way a strict decoder (Pillow, image viewers) does:
    // if any header field or block length is wrong, a plain <img> decode still
    // succeeds but the file fails to open elsewhere. Kept to ES5 syntax because
    // the string is injected into the page as plain script.
    const gifStrictParse = `window.parseGifStrict=function(bytes){
        var p=0;
        function u16(at){return bytes[at]|(bytes[at+1]<<8);}
        var header='';
        for(var i=0;i<6;i++)header+=String.fromCharCode(bytes[i]);
        if(header!=='GIF89a')throw new Error('bad header');
        p=6;var width=u16(p);p+=2;var height=u16(p);p+=2;var packed=bytes[p++];
        var gctEntries=(packed&0x80)?1<<((packed&7)+1):0;
        p+=2+gctEntries*3;var frames=0,loop=false,delays=[];
        for(;;){
          if(p>=bytes.length)throw new Error('missing trailer');
          var intro=bytes[p++];
          if(intro===0x3b)break;
          if(intro===0x21){
            var label=bytes[p++];
            if(label===0xf9){delays.push(u16(p+1));p+=6;}
            else{
              var appLen=bytes[p];
              var app='';
              for(var k=1;k<=appLen;k++)app+=String.fromCharCode(bytes[p+k]);
              if(app==='NETSCAPE2.0')loop=true;
              p+=appLen+1;
              var n=bytes[p++];
              while(n){p+=n;n=bytes[p++];}
            }
          }else if(intro===0x2c){
            p+=8;var flags=bytes[p++];
            if(flags&0x80)p+=3*(1<<((flags&7)+1));
            var mcs=bytes[p++];if(mcs!==8)throw new Error('unexpected minCodeSize '+mcs);
            var m=bytes[p++];
            while(m){p+=m;m=bytes[p++];}
            frames++;
          }else throw new Error('unexpected block 0x'+intro.toString(16)+' at '+(p-1));
        }
        if(p!==bytes.length)throw new Error('trailing bytes '+(bytes.length-p));
        return {header:header,width:width,height:height,gctEntries:gctEntries,loop:loop,frames:frames,delays:delays};
      };`;

    await st.test('GIF export encodes a real looping animation and releases its resources', async () => {
      await load();
      await run(gifStrictParse);
      assert.equal(await run('typeof parseGifStrict'), 'function');
      assert.equal(await run('Archify.gif.canExport()'), true);
      const result = await run(`(async()=>{
        const blob=await Archify.gif.exportGif({duration:500,fps:8});
        window.gifBlob=blob;
        const bytes=new Uint8Array(await blob.arrayBuffer());
        return {type:blob.type,size:blob.size,head:String.fromCharCode(...bytes.slice(0,6)),
          width:bytes[6]|(bytes[7]<<8),height:bytes[8]|(bytes[9]<<8),trailer:bytes[bytes.length-1]===0x3b,
          loop:new TextDecoder().decode(bytes).includes('NETSCAPE2.0')};
      })()`);
      assert.equal(result.type, 'image/gif');
      assert.ok(result.size > 0);
      assert.equal(result.head, 'GIF89a');
      assert.equal(result.trailer, true);
      assert.equal(result.loop, true);
      assert.ok(result.width > 0 && result.width <= 1280 && result.width % 2 === 0, JSON.stringify(result));
      assert.ok(result.height > 0 && result.height % 2 === 0, JSON.stringify(result));
      const decoded = await run(gifDecode);
      assert.deepEqual(decoded, { ok: true, width: result.width, height: result.height });
      const parsed = await run('(async()=>parseGifStrict(new Uint8Array(await window.gifBlob.arrayBuffer())))()').catch(error => ({ error: String(error && error.message || error) }));
      // Rounds to Math.round(duration/1000*fps), floored at the two-frame minimum.
      assert.ok(!parsed.error, JSON.stringify(parsed));
      assert.equal(parsed.header, 'GIF89a');
      assert.equal(parsed.gctEntries, 256, 'global colour table declares all 256 palette entries');
      assert.equal(parsed.loop, true);
      assert.equal(parsed.width, result.width);
      assert.equal(parsed.height, result.height);
      assert.equal(parsed.frames, Math.max(2, Math.round(500 / 1000 * 8)), 'one image block per sampled frame');
      assert.ok(parsed.delays.every(delay => delay >= 2), JSON.stringify(parsed.delays));
      const state = await record('gif-real');
      assert.ok(state.urls.length > 0);
      assert.ok(state.urls.every(u => u.revoked));
      assert.deepEqual(state.tracks, []);
      assert.deepEqual(state.console, []);
      // `maxWidth` trades clarity for file size: a 320px cap yields a
      // narrower canvas and a smaller file than the default 1280px scene.
      const capped = await run(`(async()=>{
        const blob=await Archify.gif.exportGif({duration:500,fps:8,maxWidth:320});
        const bytes=new Uint8Array(await blob.arrayBuffer());
        return {width:bytes[6]|(bytes[7]<<8),height:bytes[8]|(bytes[9]<<8),size:blob.size};
      })()`);
      assert.ok(capped.width > 0 && capped.width <= 320 && capped.width % 2 === 0, JSON.stringify(capped));
      assert.ok(capped.width < result.width, JSON.stringify({ capped, result }));
      assert.ok(capped.size < result.size, JSON.stringify({ capped, result }));
      const cappedState = await record('gif-max-width');
      assert.ok(cappedState.urls.every(u => u.revoked));
      assert.deepEqual(cappedState.console, []);
      // `pixelRatio` is GIF pixels per diagram pixel; the default follows the
      // display (1 here), so asking for 2 doubles the canvas both ways.
      const dense = await run(`(async()=>{
        const blob=await Archify.gif.exportGif({duration:500,fps:8,pixelRatio:2});
        const bytes=new Uint8Array(await blob.arrayBuffer());
        return {width:bytes[6]|(bytes[7]<<8),height:bytes[8]|(bytes[9]<<8),size:blob.size};
      })()`);
      assert.equal(dense.width, result.width * 2, JSON.stringify({ dense, result }));
      assert.equal(dense.height, result.height * 2, JSON.stringify({ dense, result }));
      const denseState = await record('gif-pixel-ratio');
      assert.ok(denseState.urls.every(u => u.revoked));
      assert.deepEqual(denseState.console, []);
      // The page stays responsive while a longer export runs: the encoder
      // yields between frames, so timers keep firing until the blob arrives.
      const responsive = await run(`(async()=>{
        let ticks=0, stop=false;
        const timer=()=>{ticks++;if(!stop)setTimeout(timer,0);};
        setTimeout(timer,0);
        const started=performance.now();
        const blob=await Archify.gif.exportGif({duration:1500,fps:8});
        stop=true;
        return {ticks,ms:Math.round(performance.now()-started),size:blob.size};
      })()`);
      assert.ok(responsive.ticks >= 8, 'timers ran between frames: ' + JSON.stringify(responsive));
      assert.ok(responsive.size > 0);
      const responsiveState = await record('gif-responsive');
      assert.ok(responsiveState.urls.every(u => u.revoked));
      assert.deepEqual(responsiveState.console, []);
    });

    await st.test('menu GIF export writes its receipt and downloads the default-duration GIF', async () => {
      await load();
      await run('Archify.exportMenu.open()');
      await click('[data-format="gif"]');
      await run('exportWait(()=>exportDownloads.length===1,20000)');
      const state = await record('gif-download');
      assert.equal(state.active, 'btn-export');
      assert.equal(state.receipt['data-last-export-format'], 'gif');
      assert.equal(state.receipt['data-last-export-canonical'], 'true');
      assert.deepEqual(state.console, []);
      assert.ok(state.downloads[0].name.endsWith('.gif'));
      assert.equal(state.downloads[0].type, 'image/gif');
      assert.equal(await run('Number(document.documentElement.dataset.lastMotionBytes)===exportDownloads[0].blob.size&&exportDownloads[0].blob.size>0'), true);
      assert.deepEqual(state.tracks, []);
      assert.deepEqual(state.urls.map(u => u.revoked), [true, false], 'the SVG background is released immediately; the download URL later');
      await run('exportWait(()=>[...exportUrls.values()].every(u=>u.revoked))');
      if (evidence) {
        // A full-size GIF is too many elements for a by-value array over CDP;
        // hand it back as base64 in 32 KiB slices instead.
        const base64 = await run(`(async()=>{
          const bytes=new Uint8Array(await exportDownloads[0].blob.arrayBuffer());
          let binary='';
          for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
          return btoa(binary);
        })()`);
        fs.writeFileSync(path.join(evidence, 'gif-export.gif'), Buffer.from(base64, 'base64'));
      }
    });

    await st.test('GIF export cleans up after background, canvas and draw failures and recovers', async () => {
      await load();
      for (const fault of ['image', 'context-null', 'draw']) {
        await load();
        await run(`(()=>{
          window.gifOriginals={Image,context:HTMLCanvasElement.prototype.getContext,draw:CanvasRenderingContext2D.prototype.drawImage};
          window.gifFault=${JSON.stringify(fault)};
          window.restoreGifFault=()=>{window.Image=gifOriginals.Image;HTMLCanvasElement.prototype.getContext=gifOriginals.context;
            CanvasRenderingContext2D.prototype.drawImage=gifOriginals.draw;};
          if(gifFault==='image')window.Image=class {set src(value){queueMicrotask(()=>this.onerror&&this.onerror());}};
          if(gifFault==='context-null')HTMLCanvasElement.prototype.getContext=()=>null;
          if(gifFault==='draw')CanvasRenderingContext2D.prototype.drawImage=()=>{throw new Error('gif draw boundary');};
        })()`);
        const outcome = await run(`Promise.race([
          Archify.gif.exportGif({duration:250,fps:5}).then(blob=>({status:'resolved',bytes:blob.size}),error=>({status:'rejected',message:error.message})),
          new Promise(resolve=>setTimeout(()=>resolve({status:'pending'}),3000))
        ])`);
        assert.equal(outcome.status, 'rejected', JSON.stringify(outcome));
        // A browser that cannot create a 2D context reports GIF as unavailable.
        if (fault === 'context-null') assert.equal(await run('Archify.gif.canExport()'), false);
        if (fault === 'context-null') assert.equal(outcome.message, 'GIF motion export requires a trace animation and canvas 2D support');
        if (fault === 'draw') assert.equal(outcome.message, 'gif draw boundary');
        if (fault === 'image') assert.equal(outcome.message, 'SVG background could not be loaded for GIF export');
        const state = await record('gif-boundary-' + fault);
        assert.deepEqual(state.downloads, []);
        if (fault === 'context-null') {
          // The capability check rejects before any object URL is created.
          assert.deepEqual(state.urls, []);
          assert.deepEqual(await run('[...exportUrls.values()].map(u=>u.revocations)'), []);
          continue;
        }
        assert.ok(state.urls.length > 0);
        assert.ok(state.urls.every(u => u.revoked));
        assert.deepEqual(await run('[...exportUrls.values()].map(u=>u.revocations)'), [1]);
      }

      await load();
      await run(`(()=>{
        window.gifOriginals={context:HTMLCanvasElement.prototype.getContext};
        HTMLCanvasElement.prototype.getContext=()=>null;
        window.restoreGifFault=()=>{HTMLCanvasElement.prototype.getContext=gifOriginals.context;};
      })()`);
      const failed = await run(`Archify.exportMenu.run('gif').then(()=>true,()=>false)`);
      assert.equal(failed, true, 'menu handles the failure and resolves');
      assert.equal(await run(`exportWait(()=>{const el=document.querySelector('.archify-toast');return Boolean(el&&el.textContent.trim()==='GIF unavailable in this browser');})`), undefined);
      const failedState = await record('gif-menu-boundary');
      assert.equal(failedState.receipt['data-last-export-error-format'], 'gif');
      assert.equal(failedState.receipt['data-last-export-error'], 'GIF motion export requires a trace animation and canvas 2D support');
      assert.equal(failedState.receipt['data-last-export-format'], undefined);
      assert.deepEqual(failedState.downloads, []);
      assert.deepEqual(await run(`(()=>{const b=document.querySelector('[data-format="gif"]');return {disabled:b.disabled,opacity:b.style.opacity,title:b.title};})()`),
        { disabled: true, opacity: '0.5', title: 'GIF unavailable in this browser' });
      assert.ok(failedState.urls.every(u => u.revoked));

      await run('restoreGifFault()');
      const retry = await run(`Archify.gif.exportGif({duration:250,fps:5}).then(blob=>({status:'resolved',bytes:blob.size}),error=>({status:'rejected',message:error.message}))`);
      assert.equal(retry.status, 'resolved', JSON.stringify(retry));
      assert.ok(retry.bytes > 0);
      const retried = await record('gif-recovered');
      assert.ok(retried.urls.every(u => u.revoked));
      assert.deepEqual(await run('[...exportUrls.values()].map(u=>u.revocations)'), [1]);

      // A drawing failure is transient: the menu reports it and keeps the item
      // usable, so the reader can simply try again.
      await load();
      await run(`(()=>{window.gifOriginals={draw:CanvasRenderingContext2D.prototype.drawImage};
        CanvasRenderingContext2D.prototype.drawImage=()=>{throw new Error('gif draw boundary');};})()`);
      const transient = await run(`Archify.exportMenu.run('gif').then(()=>true,()=>false)`);
      assert.equal(transient, true, 'menu handles the transient failure and resolves');
      const transientState = await record('gif-menu-transient');
      assert.equal(transientState.receipt['data-last-export-error'], 'gif draw boundary');
      assert.deepEqual(transientState.downloads, []);
      assert.deepEqual(await run(`(()=>{const b=document.querySelector('[data-format="gif"]');return {disabled:b.disabled,opacity:b.style.opacity};})()`),
        { disabled: false, opacity: '' });
      assert.ok(transientState.urls.every(u => u.revoked));
      await run('CanvasRenderingContext2D.prototype.drawImage=gifOriginals.draw');
    });

    await st.test('GIF export does not depend on WebM recording support', async () => {
      await load();
      // The reason for the format: a browser without MediaRecorder or
      // canvas.captureStream cannot record WebM, and can still export GIF.
      await run(`(()=>{window.recordingSupport={MediaRecorder:window.MediaRecorder,
        captureStream:HTMLCanvasElement.prototype.captureStream};
        window.MediaRecorder=undefined;HTMLCanvasElement.prototype.captureStream=undefined;})()`);
      assert.equal(await run('Archify.motion.canRecord()'), false);
      assert.equal(await run('Archify.gif.canExport()'), true);
      const result = await run(`(async()=>{
        const blob=await Archify.gif.exportGif({duration:250,fps:5});
        const bytes=new Uint8Array(await blob.arrayBuffer());
        let header='';for(let i=0;i<6;i++)header+=String.fromCharCode(bytes[i]);
        return {type:blob.type,size:blob.size,header,width:bytes[6]|(bytes[7]<<8),height:bytes[8]|(bytes[9]<<8)};
      })()`);
      assert.equal(result.type, 'image/gif');
      assert.equal(result.header, 'GIF89a');
      assert.ok(result.size > 0 && result.width > 0 && result.height > 0, JSON.stringify(result));
      await run(`(()=>{window.MediaRecorder=recordingSupport.MediaRecorder;
        HTMLCanvasElement.prototype.captureStream=recordingSupport.captureStream;})()`);
      assert.equal(await run('Archify.motion.canRecord()'), true);
    });
  };

  await Promise.all([
    t.test('menu, clipboard, semantic cards, SVG/raster sizing and presets', runMenuAndStaticLane),
    t.test('WebM recording lifecycles, receipts and fault cleanup', runRecordingLane),
    t.test('GIF export lifecycles, receipts and fault cleanup', runGifLane),
  ]);
});
