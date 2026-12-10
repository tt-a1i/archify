import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {deflateSync} from 'node:zlib';
import {ChromeVisualBrowser,findChrome} from '../archify/bin/visual-check.mjs';
import {audioIsComplete,decodeDiagnostics,ffmpegVersion,isFfmpeg80} from './ffmpeg-diagnostics.mjs';

const skill=fileURLToPath(new URL('../archify/',import.meta.url)),chrome=process.env.ARCHIFY_CHROME?findChrome():null;
// FFmpeg 8.0.x logs one spurious EOF flush line (upstream issue 20954); decodeDiagnostics only drops a trailing occurrence on 8.0, and a repeat or any other decoder line still fails.
const ffmpegBin=process.env.ARCHIFY_FFMPEG||'';
let ffmpegProbe;
const ffmpegInfo=()=>{if(!ffmpegProbe){let version='',allow=false;if(ffmpegBin){try{const banner=execFileSync(ffmpegBin,['-version'],{encoding:'utf8',timeout:5000});version=ffmpegVersion(banner);allow=isFfmpeg80(banner);}catch{}}ffmpegProbe={version,allow};}return ffmpegProbe;};
const ffprobeBin=process.env.ARCHIFY_FFPROBE||'ffprobe';
const audioPackets=file=>{const probe=spawnSync(ffprobeBin,['-v','error','-select_streams','a:0','-count_packets','-show_entries','stream=nb_read_packets','-of','default=nw=1:nk=1',file],{encoding:'utf8',timeout:5000});if(probe.error||probe.status!==0)return {count:NaN,error:probe.stderr?.trim()||probe.error?.message||`ffprobe exited ${probe.status}`};const count=Number.parseInt(probe.stdout?.trim(),10);return {count,error:Number.isInteger(count)?'':`unexpected ffprobe output: ${probe.stdout?.trim()||'<empty>'}`};};
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=bytes=>{let c=0xffffffff;for(const byte of bytes)c=crcTable[(c^byte)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
const pngChunk=(type,data)=>{const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,'ascii');data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;};
const solidPng=(width,height,color)=>{const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;const row=Buffer.concat([Buffer.alloc(1),...Array.from({length:width},()=>Buffer.from(color))]);return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),pngChunk('IHDR',header),pngChunk('IDAT',deflateSync(Buffer.concat(Array.from({length:height},()=>row)))),pngChunk('IEND',Buffer.alloc(0))]);};
// A one-point Story whose note shows screens/<name>.
function screenStory(dir,name,bytes,text){
  const source=path.join(dir,'source.html'),plan=path.join(dir,'brief.json'),output=path.join(dir,'story.html'),cli=path.join(skill,'bin/archify.mjs');
  execFileSync(process.execPath,[cli,'render','workflow',path.join(skill,'examples/agent-tool-call.workflow.json'),source]);
  fs.mkdirSync(path.join(dir,'screens'));fs.writeFileSync(path.join(dir,'screens',name),bytes);
  fs.writeFileSync(plan,JSON.stringify({version:2,title:'Show the screen of a step',intro:'Establish the flow.',outro:'Return to the flow.',scenes:[{title:'Read the screen',points:[{anchor:'approval',title:'The reviewer approves the call',text,image:'screens/'+name}]}]}));
  execFileSync(process.execPath,[cli,'story','attach',source,plan,output,'--json']);
  return output;
}
const decodeAudio=(file,seconds,label,tolerance)=>{const decoded=spawnSync(ffmpegBin,['-v','error','-i',file,'-map','0:a:0','-f','f32le','-ac','2','-ar','48000','-'],{timeout:15000}),info=ffmpegInfo(),log=decodeDiagnostics(decoded.stderr,{allowFlushNoise:info.allow});assert.ok(!decoded.error,`${label} decoder could not run: ${decoded.error?.message||decoded.error}`);assert.equal(decoded.status,0,decoded.stderr?.toString());assert.equal(log.text,'',`${label} decodes without timestamp errors (ffmpeg ${info.version||'unknown'}, tolerated ${log.tolerated})`);const frames=decoded.stdout.length/(2*4),probed=audioPackets(file),packets=probed.count;assert.ok(audioIsComplete(frames,packets),`${label} has ${frames} decoded samples from ${packets} Opus packets (ffmpeg ${info.version||'unknown'})${probed.error?`; ${probed.error}`:''}`);assert.ok(Math.abs(frames/48000-seconds)<tolerance,`${label} decodes for the requested interval (${tolerance}s)`);assert.ok(decoded.stdout.some(byte=>byte!==0),`${label} contains sound`);};

test('MP4 preserves reordered video frames and trims AAC encoder priming',{
  skip:ffmpegBin?false:'Set ARCHIFY_FFMPEG for the independent container decode check.',
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-container-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const reference=path.join(dir,'reference.mp4'),output=path.join(dir,'story.mp4');
  const run=(bin,args)=>execFileSync(bin,args,{timeout:15000,maxBuffer:8*1024*1024});
  run(ffmpegBin,['-v','error','-f','lavfi','-i','testsrc2=size=128x72:rate=60:duration=0.4','-f','lavfi','-i','sine=frequency=997:sample_rate=48000:duration=0.4','-t','0.4','-c:v','libx264','-preset','veryfast','-bf','2','-g','12','-profile:v','high','-pix_fmt','yuv420p','-c:a','aac','-ar','48000','-ac','2','-movflags','+faststart',reference]);
  const bytes=fs.readFileSync(reference),packets=JSON.parse(run(ffprobeBin,['-v','error','-show_packets','-of','json',reference])).packets;
  const video=packets.filter(packet=>packet.stream_index===0),audio=packets.filter(packet=>packet.stream_index===1);
  assert.equal(video.length,24);assert.ok(video.some((packet,index)=>index&&Number(packet.pts_time)<Number(video[index-1].pts_time)),'the independent fixture contains reordered B-frames');
  assert.ok(Number(audio[0].pts_time)<0,'the independent fixture contains AAC priming');
  const at=bytes.indexOf(Buffer.from('avcC'));assert.ok(at>4);const avc=bytes.subarray(at+4,at-4+bytes.readUInt32BE(at-4));
  const context=vm.createContext({Blob,TextEncoder});vm.runInContext(fs.readFileSync(path.join(skill,'story/story-container.js'),'utf8'),context);
  const mux=context.StoryContainer.open({format:'mp4',width:128,height:72,fps:60,frames:24,samples:19200,duration:.4,audioBitrate:128000,maxBytes:1024*1024,check(){}});
  for(const packet of packets){
    const track=packet.stream_index===0?'video':'audio',data=bytes.subarray(Number(packet.pos),Number(packet.pos)+Number(packet.size));
    mux.add(track,{timestamp:Math.round(Number(packet.pts_time)*1e6),type:packet.flags.includes('K')?'key':'delta',byteLength:data.length,copyTo:target=>target.set(data)},
      {decoderConfig:{description:track==='video'?avc:new Uint8Array([17,144])}});
  }
  try{fs.writeFileSync(output,Buffer.from(await (await mux.finish()).arrayBuffer()));}finally{await mux.settle();}
  const decodedFrames=file=>run(ffmpegBin,['-v','error','-i',file,'-map','0:v:0','-f','framemd5','-']).toString().split('\n').filter(line=>line&&!line.startsWith('#'));
  const expected=decodedFrames(reference);assert.equal(expected.length,24);assert.deepEqual(decodedFrames(output),expected,'the MP4 edit and composition tables preserve frame order, timing and pixels');
  const pcm=file=>run(ffmpegBin,['-v','error','-i',file,'-map','0:a:0','-f','f32le','-ac','2','-ar','48000','-']).subarray(0,19200*2*4);
  const expectedSound=pcm(reference);assert.equal(expectedSound.length,19200*2*4);assert.deepEqual(pcm(output),expectedSound,'AAC priming is removed without shifting or truncating the requested sound');
});
test('attachment preserves localized native state labels and localizes the Story transition',{
  skip:chrome?false:'Set ARCHIFY_CHROME for the real-browser story check.',
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-locale-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise;
  const send=(method,params={})=>browser.cdp.send(method,params,session,30000);
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});assert.equal(r.exceptionDetails,undefined,r.exceptionDetails?.text);return r.result?.value;};
  await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*']});
  const navigate=async file=>{const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(file).href});await loaded;};
  const locales=[['zh-CN','讲解','切换视图：'],['zh-TW','講解','切換檢視：'],['es','Recorrido','Cambiar vista: '],['ko','해설','보기 전환: '],['ar','الشرح','تبديل العرض: '],['en','Story','Switch view: '],['fr','Story','Switch view: ']];
  for(const [locale,storyLabel,switchPrefix] of locales){
    const model=JSON.parse(fs.readFileSync(path.join(skill,'examples/agent-tool-call.workflow.json'),'utf8'));model.meta.locale=locale;
    if(locale==='fr')model.meta.translations={'viewer.motion.live':'Animé','viewer.motion.still':'Fixe'};
    const input=path.join(dir,locale+'.json'),source=path.join(dir,locale+'.html'),brief=path.join(dir,locale+'-brief.json'),output=path.join(dir,locale+'-story.html'),cli=path.join(skill,'bin/archify.mjs');
    fs.writeFileSync(input,JSON.stringify(model));execFileSync(process.execPath,[cli,'render','workflow',input,source],{stdio:'pipe'});
    execFileSync(process.execPath,[cli,'story','draft',source,brief,'--json']);
    const plan=JSON.parse(fs.readFileSync(brief,'utf8'));plan.intro='Context';plan.outro='Recap';for(const scene of plan.scenes)for(const point of scene.points)point.text='Node explanation.';
    fs.writeFileSync(brief,JSON.stringify(plan));execFileSync(process.execPath,[cli,'story','attach',source,brief,output,'--json']);
    await navigate(source);await evaluate('localStorage.removeItem("archify-motion");Archify.motionGovernor.setMode("still",{persist:false})');
    const expected=await evaluate('({locale:Archify.locale,still:viewerText("viewer.motion.still"),live:viewerText("viewer.motion.live")})');
    await navigate(output);
    const read='({label:document.querySelector("#motion-label").textContent,aria:document.querySelector("#btn-motion").getAttribute("aria-label"),title:document.querySelector("#btn-motion").title})';
    let state=await evaluate(read);assert.equal(state.label,expected.still,locale+' retains its native Still label before Story opens');assert.equal(state.aria,switchPrefix+expected.still);
    await evaluate('Archify.story.setView("live")');state=await evaluate(read);assert.equal(state.label,expected.live);assert.equal(state.aria,switchPrefix+expected.live);
    await evaluate('Archify.story.setView("story")');state=await evaluate(read);assert.equal(state.label,storyLabel);assert.equal(state.aria,switchPrefix+storyLabel);assert.ok(state.title.includes(expected.live));
    const chapters=await evaluate(`(()=>{const win=document.querySelector('.story-panel iframe').contentWindow;win.Story.seek(0);const opening=win.document.querySelector('.chapter').textContent;win.Story.seek(win.Story.duration-.1);return [opening,win.document.querySelector('.chapter').textContent];})()`);
    assert.match(chapters[0],/^01 \/ \d+$/,locale+' has a language-neutral opening');assert.match(chapters[1],/^\d+ \/ \d+$/,locale+' has a language-neutral closing');
    await evaluate('Archify.story.setView("still")');assert.equal((await evaluate(read)).label,expected.still);
  }
});
test('a public story attaches once, follows native appearance and retains source notes and exports',{
  skip:chrome?false:'Set ARCHIFY_CHROME for the real-browser story check.',
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-browser-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,'source.html'),plan=path.join(dir,'brief.json'),output=path.join(dir,'enhanced.html'),cli=path.join(skill,'bin/archify.mjs');
  execFileSync(process.execPath,[cli,'render','workflow',path.join(skill,'examples/agent-tool-call.workflow.json'),source]);
  // Existing native files may carry unconditional reduced-motion rules.
  fs.writeFileSync(source,fs.readFileSync(source,'utf8').replace('</head>','<style>@media (prefers-reduced-motion: reduce){.ambient-edge-flow{--test-motion-policy:legacy;display:none!important;animation:none!important;}svg[data-animation="trace"] [data-animate]{animation:none!important;}}</style></head>'));
  const receipt=JSON.parse(execFileSync(process.execPath,[cli,'story','draft',source,plan,'--json'],{encoding:'utf8'})),facts=JSON.parse(fs.readFileSync(receipt.sourceMap,'utf8')),branches=facts.edges.filter(edge=>edge.from==='approval');
  fs.writeFileSync(plan,JSON.stringify({version:2,title:'Explain one source handoff',intro:'Establish its context.',outro:'Return to the complete graph.',scenes:[{title:'Read the selected relationship',points:[{anchor:'approval',via:branches.map(edge=>edge.id),title:'Follow this handoff',text:'The explanation uses the native relationship and its original endpoints.',figureCaption:'The original endpoints retain their direction.'}]}]}));
  execFileSync(process.execPath,[cli,'story','attach',source,plan,output,'--json']);
  const longPlan=path.join(dir,'long-brief.json'),longOutput=path.join(dir,'long-story.html'),longBrief=JSON.parse(fs.readFileSync(plan,'utf8'));longBrief.scenes[0].points[0].seconds=100000;
  fs.writeFileSync(longPlan,JSON.stringify(longBrief));execFileSync(process.execPath,[cli,'story','attach',source,longPlan,longOutput,'--json']);
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise,errors=[];
  browser.cdp.subscribe(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);});
  const send=(method,params={})=>browser.cdp.send(method,params,session,30000);
  async function evaluate(expression,awaitPromise=false){let result;try{result=await send('Runtime.evaluate',{expression,awaitPromise,returnByValue:true,userGesture:true});}catch(error){error.message+='\nStory operation: '+expression.slice(0,200);throw error;}assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);return result.result?.value;}
  await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']});
  await send('Emulation.setDeviceMetricsOverride',{width:981,height:815,deviceScaleFactor:1,mobile:false});
  // This fixture protects motion, audio bounds and cleanup, using portable WebM.
  // Model Linux Chrome's missing AAC encoder; the dedicated test below owns MP4 defaults.
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`if(typeof AudioEncoder!=='undefined'){const supported=AudioEncoder.isConfigSupported.bind(AudioEncoder);AudioEncoder.isConfigSupported=config=>config.codec==='mp4a.40.2'?Promise.resolve({config,supported:false}):supported(config);}`});
  const motionState=`win=>{const doc=win.document,rule=[...doc.styleSheets].flatMap(sheet=>[...sheet.cssRules]).find(rule=>rule.cssRules?.[0]?.style?.getPropertyValue('--test-motion-policy')==='legacy');return {render:doc.documentElement.hasAttribute('data-motion-render'),reduced:win.Archify.motionGovernor.reducedMotion(),mode:win.Archify.motionGovernor.mode(),media:rule?.media.mediaText,transfers:[...doc.querySelectorAll('.ambient-edge-flow')].flatMap(flow=>flow.getAnimations()).length};}`;
  const reducedPolicy={render:false,reduced:true,mode:'still',media:'(prefers-reduced-motion: reduce)',transfers:0};
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  const sourceLoaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(source).href});await sourceLoaded;
  await evaluate('Archify.motionGovernor.setMode("live",{persist:false});new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',true);
  assert.deepEqual(await evaluate(`(${motionState})(window)`),reducedPolicy,'the unenhanced interactive Viewer retains reduced-motion CSS and suppresses native transfers');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(output).href});await loaded;
  await evaluate('document.fonts.ready',true);
  const snapshot='[...document.querySelectorAll(".diagram-container > svg [data-node-id],.diagram-container > svg [data-edge-from]")].map(node=>[node.dataset.nodeId,node.dataset.edgeId,node.dataset.edgeFrom,node.dataset.edgeTo])';
  const original=await evaluate(snapshot);assert.equal(await evaluate('document.querySelectorAll("iframe").length'),0);
  const exportsBefore=await evaluate('[...document.querySelectorAll("#export-menu [data-format]")].map(button=>[button.dataset.format,button.textContent,button.hidden,button.disabled])');
  await evaluate('window.nativeNotes=document.querySelector("#reader-rail > .cards");Archify.story.setView("live")',true);
  await evaluate('document.querySelector("#btn-motion").click()');assert.equal(await evaluate('Archify.motionGovernor.mode()'),'still');
  const loadingControls=await evaluate('document.querySelector("#btn-motion").click();[...document.querySelectorAll(".story-panel-controls button,.story-panel-controls input")].map(control=>control.disabled)');
  assert.ok(loadingControls.every(Boolean),'playback controls wait until the story is ready');
  await evaluate('(async()=>{for(let i=0;i<300&&!document.querySelector(".story-panel iframe")?.contentWindow?.storyReady;i++)await new Promise(resolve=>setTimeout(resolve,20));if(!document.querySelector(".story-panel iframe")?.contentWindow?.storyReady)throw Error("Story did not initialize");Archify.story.setSound(false);Archify.story.seek(8);})()',true);
  assert.equal(await evaluate('document.querySelector(".story-notes")===window.nativeNotes'),true);
  assert.equal(await evaluate('[...document.querySelectorAll(".story-panel-controls button,.story-panel-controls input")].some(control=>control.disabled)'),false);
  const chapters=await evaluate(`(()=>{const win=document.querySelector('.story-panel iframe').contentWindow,read=()=>win.document.querySelector('.chapter').textContent;win.Story.seek(0);const opening=read();win.Story.seek(win.Story.duration-.1);const closing=read();win.Story.seek(8);return {opening,closing,scene:read()};})()`);
  assert.equal(chapters.opening,'01 / 03');assert.equal(chapters.closing,'03 / 03');assert.equal(chapters.scene,'02 / 03 — Read the selected relationship','authored scene labels remain visible');
  assert.equal(await evaluate('document.querySelector(".story-panel iframe").contentDocument.querySelector(".figure-caption").textContent'),'The original endpoints retain their direction.');
  assert.equal(await evaluate('document.querySelector(".story-panel iframe").contentDocument.documentElement.lang'),'en');
  assert.equal(await evaluate('document.querySelector(".story-panel iframe").contentWindow.Story.plan.eyebrow'),'ARCHIFY');
  assert.equal(await evaluate('document.querySelector(".story-panel iframe").contentDocument.querySelector(".branch-figure").getAttribute("aria-label")'),'Connections from one node');
  for(const preset of ['classic','signal-flow','blueprint','editorial'])for(const theme of ['light','dark']){
    await evaluate(`document.querySelector('[data-preset-value="${preset}"]').click();if(document.documentElement.dataset.theme!==${JSON.stringify(theme)})document.querySelector('#btn-theme').click();`);
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',true);
    const state=await evaluate('(()=>{const win=document.querySelector(".story-panel iframe").contentWindow,doc=win.document,shape=win.getComputedStyle(doc.querySelector(".note-diagram [data-figure-node-id]")),id=doc.querySelector(".note-diagram [data-figure-node-id]").dataset.figureNodeId,native=getComputedStyle(document.querySelector(`.diagram-container > svg [data-node-id="${id}"] rect[data-animate="node"]`));return {preset:doc.documentElement.dataset.preset,theme:doc.documentElement.dataset.theme,time:win.Story.metrics().audioTime,source:[native.fill,native.stroke],figure:[shape.fill,shape.stroke]};})()');
    assert.equal(state.preset,preset);assert.equal(state.theme,theme);assert.equal(state.time,8);assert.deepEqual(state.source,state.figure);
  }
  const scrub=await evaluate('(()=>{const range=document.querySelector(".story-panel input");range.dispatchEvent(new Event("pointerdown"));range.value=9;range.dispatchEvent(new Event("input"));range.dispatchEvent(new Event("change"));return Archify.story.state().time;})()');assert.equal(scrub,9);
  const png=await evaluate('(async()=>{const task=Archify.story.exportPNG({time:9});document.querySelector("[data-preset-value=classic]").click();if(document.documentElement.dataset.theme!=="light")document.querySelector("#btn-theme").click();const image=await createImageBitmap(await task),canvas=document.createElement("canvas");canvas.width=canvas.height=1;canvas.getContext("2d").drawImage(image,0,0);const pixel=[...canvas.getContext("2d").getImageData(0,0,1,1).data];return {width:image.width,height:image.height,pixel};})()',true);
  assert.equal(png.width,1920);assert.equal(png.height,1080);assert.ok(Math.max(...png.pixel.slice(0,3))<70,'export retains the dark appearance selected when it started');
  // Cross the quarter-second audio block boundary and retain a partial tail.
  const videoSeconds=.35;
  const video=await evaluate(`(async()=>{
    const blob=await Archify.story.exportVideo({start:0,seconds:${videoSeconds}}),url=URL.createObjectURL(blob),video=document.createElement('video');
    try{
      video.muted=true;video.src=url;
      await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Story video decode timed out')),5000);video.onloadeddata=()=>{clearTimeout(timer);resolve();};video.onerror=()=>{clearTimeout(timer);reject(Error('Story video could not be decoded'));};});
      const stream=video.captureStream(),audioTracks=stream.getAudioTracks().length;
      for(const track of stream.getTracks())track.stop();
      const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
      for(let at=0;at<bytes.length;at+=32768)binary+=String.fromCharCode(...bytes.subarray(at,at+32768));
      return {type:blob.type,width:video.videoWidth,height:video.videoHeight,duration:video.duration,audioTracks,base64:btoa(binary)};
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  })()`,true);
  assert.equal(video.type,'video/webm','the default export produces WebM');
  assert.equal(video.width,1920);assert.equal(video.height,1080);assert.ok(Math.abs(video.duration-videoSeconds)<.05,'export contains the requested video interval');
  assert.equal(video.audioTracks,1,'the playable video retains its audio track');
  if(ffmpegBin){
    const file=path.join(dir,'story.webm');fs.writeFileSync(file,Buffer.from(video.base64,'base64'));
    decodeAudio(file,videoSeconds,'the audio timeline',.05);
  }
  await evaluate('Archify.exportMenu.run("svg")',true);assert.equal(await evaluate('document.documentElement.dataset.lastExportCanonical'),'true');
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#export-menu [data-format]")].map(button=>[button.dataset.format,button.textContent,button.hidden,button.disabled])'),exportsBefore);
  assert.deepEqual(await evaluate('[...document.querySelectorAll("#export-menu button[data-story-format]")].map(button=>button.dataset.storyFormat)'),['webm','mp4']);
  await evaluate('Archify.story.setView("live")',true);assert.deepEqual(await evaluate(snapshot),original);assert.equal(await evaluate('document.querySelector("#reader-rail > .cards")===window.nativeNotes'),true);
  await evaluate('Promise.all([Archify.story.setView("story"),Archify.story.setView("still")])',true);assert.equal(await evaluate('Archify.story.state().view'),'native');
  await evaluate('Promise.all([Archify.story.play(),Archify.story.setView("still")])',true);
  assert.equal(await evaluate('Archify.story.state().view'),'native');assert.equal(await evaluate('Archify.story.state().playing'),false,'switching away cancels a pending play request');
  await evaluate('Archify.story.setView("story")',true);
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',true);
  const cameraSamples=`(()=>{const win=document.querySelector('.story-panel iframe').contentWindow,start=win.Story.shots[1].start;return {first:win.Story.seek(start+.1).camera,next:win.Story.seek(start+.8).camera,wash:win.document.querySelector('.transition-light').style.opacity,duration:win.Story.duration};})()`;
  const normal=await evaluate(cameraSamples);assert.notDeepEqual(normal.first,normal.next,'ordinary playback interpolates its camera');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',true);
  const reduced=await evaluate(cameraSamples);assert.deepEqual(reduced.first,reduced.next,'reduced-motion playback cuts directly to the target');assert.equal(reduced.wash,'0');assert.equal(reduced.duration,normal.duration);
  await evaluate('Archify.story.setView("live")',true);
  assert.deepEqual(await evaluate(`(${motionState})(window)`),reducedPolicy,'the enhanced native Viewer also respects reduced motion when Live is requested');
  await evaluate('Archify.story.setView("story")',true);
  assert.deepEqual(await evaluate(`(${motionState})(document.querySelector('.story-panel iframe').contentWindow)`),reducedPolicy,'interactive Story playback keeps its original reduced-motion policy');
  const rendered=await evaluate(`(async()=>{
    let result;await Archify.story.exportVideo({format:'webm',seconds:.05,onProgress:()=>{
      if(result)return;const win=document.querySelector('.story-render-frame').contentWindow,start=win.Story.shots[1].start;
      Object.defineProperty(win.document,'hidden',{configurable:true,get:()=>true});win.document.dispatchEvent(new win.Event('visibilitychange'));
      result={first:win.Story.seek(start+.1).camera,next:win.Story.seek(start+.8).camera,wash:win.document.querySelector('.transition-light').style.opacity,
        ...(${motionState})(win)};
    }});return result;
  })()`,true);
  assert.notDeepEqual(rendered.first,rendered.next,'export keeps authored camera motion despite the viewer preference');assert.ok(Number(rendered.wash)>0);
  assert.ok(rendered.transfers>0,'export retains native connection animations under reduced motion and hidden-document suspension');assert.equal(rendered.mode,'live');
  assert.equal(rendered.render,true);assert.equal(rendered.reduced,false);assert.equal(rendered.media,'not all','the export override belongs to its isolated stylesheet');
  assert.equal(await evaluate('document.querySelectorAll(".story-render-frame").length'),0,'the export context is removed after completion');
  assert.deepEqual(await evaluate(`(${motionState})(window)`),reducedPolicy,'export leaves the parent Viewer and its stylesheet unchanged');
  assert.deepEqual(await evaluate(`(${motionState})(document.querySelector('.story-panel iframe').contentWindow)`),reducedPolicy,'export leaves interactive Story playback and its stylesheet unchanged');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await evaluate('localStorage.setItem("archify-motion","live");Archify.story.setView("still")',true);
  assert.equal(await evaluate('localStorage.getItem("archify-motion")'),'live','programmatic changes do not overwrite a saved reader preference');
  await evaluate('document.querySelector("#btn-motion").click()');await evaluate('Archify.story.setView("story")',true);
  await evaluate('document.querySelector("#btn-motion").click()');
  assert.equal(await evaluate('localStorage.getItem("archify-motion")'),'live','clicking from Story to Live saves the preference');
  await evaluate('new Promise(resolve=>requestAnimationFrame(resolve))',true);await evaluate('document.querySelector("#btn-motion").click()');
  assert.equal(await evaluate('localStorage.getItem("archify-motion")'),null,'clicking Still clears the saved Live preference');
  const reloaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.reload');await reloaded;
  assert.equal(await evaluate('Archify.motionGovernor.mode()'),'still','the reader selection survives reload');
  const longLoaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(longOutput).href});await longLoaded;
  await evaluate('Archify.story.setView("story")',true);
  const rejected=await evaluate(`(async()=>{
    Archify.story.seek(8);const task=Archify.story.exportVideo({format:'webm'});Archify.story.cancelExport();
    try{await task;return {message:'Unexpected success'};}catch(error){return {message:error.message,frames:document.querySelectorAll('.story-render-frame').length,time:Archify.story.state().time};}
  })()`,true);
  assert.match(rejected.message,/supported buffer budget/,'oversized export is rejected before cancellation or frame encoding');assert.equal(rejected.frames,0);assert.equal(rejected.time,8);
  const supported=await evaluate(`(async()=>{
    const task=Archify.story.exportVideo({format:'webm',seconds:110});Archify.story.cancelExport();
    try{await task;return 'Unexpected success';}catch(error){return error.name;}
  })()`,true);
  assert.equal(supported,'AbortError','a normal full-story range passes preflight without encoding in this cancellation probe');
  const audio=await evaluate(`(async()=>{
    const win=document.querySelector('.story-panel iframe').contentWindow,allocations=[],starts=[],sources=[];
    let refill;const refilled=new Promise(resolve=>refill=resolve);
    const ArrayType=win.Float32Array;win.Float32Array=new Proxy(ArrayType,{construct(target,args){if(typeof args[0]==='number'&&args[0]>48000*30)throw Error('Unbounded soundtrack allocation');return Reflect.construct(target,args);}});
    const proto=win.AudioContext.prototype,createBuffer=proto.createBuffer,createSource=proto.createBufferSource;
    proto.createBuffer=function(channels,length,rate){allocations.push(length/rate);if(length>rate*4)throw Error('Unbounded playback buffer');return createBuffer.call(this,channels,length,rate);};
    proto.createBufferSource=function(){const source=createSource.call(this),start=source.start.bind(source);sources.push(source);source.start=(at,...args)=>{starts.push(at);const result=start(at,...args);if(starts.length===3)refill();return result;};return source;};
    win.Story.seek(8);win.Story.setSound(true);await win.Story.play();
    let timeout;try{await Promise.race([refilled,new Promise((_,reject)=>timeout=setTimeout(()=>reject(Error('Audio buffers were not replenished')),8000))]);}finally{clearTimeout(timeout);}
    const playing=win.Story.metrics().audioPlaying;win.Story.pause();
    const count=allocations.length;await new Promise(resolve=>setTimeout(resolve,100));const stopped=sources.every(source=>source.buffer===null);
    win.Story.seek(99990);await win.Story.play();const latePlaying=win.Story.metrics().audioPlaying;win.Story.pause();
    return {allocations,starts:starts.slice(0,count),playing,latePlaying,stopped,afterPause:allocations.length-count};
  })()`,true);
  assert.equal(audio.playing,true);assert.equal(audio.latePlaying,true);assert.equal(audio.stopped,true);
  assert.ok(audio.allocations.every(seconds=>seconds<=4));assert.ok(audio.starts.length>=3,'playback replenishes its scheduled buffers');
  for(let i=1;i<audio.starts.length;i++)assert.ok(Math.abs(audio.starts[i]-audio.starts[i-1]-4)<.00001,'adjacent audio blocks share the same clock boundary');
  assert.equal(audio.afterPause,2,'only the explicit late-seek play allocates after pause');
  const lateVideo=await evaluate(`(async()=>{
    const player=document.querySelector('.story-panel iframe').contentWindow;
    const expected=player.StorySound.renderer(player.Story.duration,player.Story.audioCues,1800)(.1);
    let peak=0;const encoders=new Map();const installProbe=()=>{
      const win=document.querySelector('.story-render-frame').contentWindow;
      if(win.audioAllocationProbe)return;win.audioAllocationProbe=true;
      const ArrayType=win.Float32Array;win.Float32Array=new Proxy(ArrayType,{construct(target,args){
        if(typeof args[0]==='number'){peak=Math.max(peak,args[0]);if(args[0]>48000*30)throw Error('Export synthesized an unused prefix');}
        return Reflect.construct(target,args);
      }});
      const encode=win.AudioEncoder.prototype.encode;
      win.AudioEncoder.prototype.encode=function(frame){
        let proof=encoders.get(this);if(!proof){proof={comparedSamples:0,maxSampleError:0};encoders.set(this,proof);}
        const offset=Math.round(frame.timestamp*frame.sampleRate/1e6);
        for(let channel=0;channel<frame.numberOfChannels;channel++){
          const samples=new win.Float32Array(frame.numberOfFrames);frame.copyTo(samples,{planeIndex:channel,format:'f32-planar'});
          for(let index=0;index<samples.length;index++)proof.maxSampleError=Math.max(proof.maxSampleError,Math.abs(samples[index]-expected.channels[channel][offset+index]));
          proof.comparedSamples+=samples.length;
        }
        return encode.call(this,frame);
      };
    };
    const observer=new MutationObserver(()=>{for(const frame of document.querySelectorAll('.story-render-frame'))if(!frame.dataset.probed){frame.dataset.probed='true';frame.addEventListener('load',installProbe,{once:true});}});
    observer.observe(document.body,{childList:true});
    let blob;try{blob=await Archify.story.exportVideo({start:1800,seconds:.1,format:'webm'});}finally{observer.disconnect();}
    const base64=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob);});
    return {peak,bytes:blob.size,base64,encoders:[...encoders.values()]};
  })()`,true);
  assert.ok(lateVideo.bytes>0);assert.ok(lateVideo.peak<=48000*30,'late exports keep the fixed music bed and requested audio window bounded');
  assert.equal(lateVideo.encoders.filter(proof=>proof.comparedSamples===4800*2&&proof.maxSampleError<=1e-6).length,1,'the actual audio encoder receives the entire preview interval unchanged; codec capability probes are separate encoders');
  if(ffmpegBin){
    const file=path.join(dir,'late-story.webm');fs.writeFileSync(file,Buffer.from(lateVideo.base64,'base64'));
    decodeAudio(file,.1,'the late audio timeline',.03);
  }
  assert.deepEqual(errors,[]);
});

test('flowless guides stay out of the story opening clock',{
  skip:chrome?false:'Set ARCHIFY_CHROME for the real-browser story check.',
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-opening-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const cli=path.join(skill,'bin/archify.mjs');
  const waterfall=fs.readFileSync(path.join(skill,'../examples/waterfall-checkout-request-rendered.html'),'utf8');
  const svgEnd=waterfall.indexOf('</svg>',waterfall.indexOf('data-waterfall-ui'));
  // A late card plus one long unanimated guide crosses the 6s opening only when that guide is counted.
  const extended=waterfall.slice(0,svgEnd)+'<g id="node-late" data-node-id="late" data-node-label="Late span"><rect x="20" y="250" width="40" height="14" data-animate="node" style="--step:20"/></g><path data-edge-from="request" data-edge-to="late" data-edge-key="9" d="M 20 260 H 620" fill="none" stroke="#888"/>'+waterfall.slice(svgEnd);
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise,errors=[];
  browser.cdp.subscribe(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);});
  const send=(method,params={})=>browser.cdp.send(method,params,session,30000);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);return result.result?.value;};
  await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']});
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  async function attach(name,html){
    const source=path.join(dir,name+'.html'),plan=path.join(dir,name+'.json'),output=path.join(dir,name+'-story.html');
    fs.writeFileSync(source,html);execFileSync(process.execPath,[cli,'story','draft',source,plan,'--json']);
    const brief=JSON.parse(fs.readFileSync(plan,'utf8'));brief.intro='Open the diagram.';brief.outro='Return to the whole diagram.';brief.opening='fit';
    for(const scene of brief.scenes)for(const point of scene.points)point.text='Explain this source point.';
    fs.writeFileSync(plan,JSON.stringify(brief));execFileSync(process.execPath,[cli,'story','attach',source,plan,output,'--json']);
    const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(output).href});await loaded;
    return evaluate(`(async()=>{await Archify.story.setView('story');const win=document.querySelector('.story-panel iframe').contentWindow;if(!win.storyReady)throw Error('Story did not initialize');const opening=win.Story.shots[0].motion.opening;return {rate:opening.rate,span:opening.span,wireStart:opening.wireStart};})()`);
  }
  const bundled=await attach('waterfall',waterfall);
  assert.equal(bundled.rate,1,'the bundled waterfall opening stays on the node clock');
  assert.equal(bundled.span,bundled.wireStart,'waterfall guides without a transfer do not extend the opening');
  const stretched=await attach('stretched',extended);
  assert.equal(stretched.rate,1,'a long flowless guide does not speed up the opening');
  assert.equal(stretched.span,stretched.wireStart);
  const traced=await attach('workflow',fs.readFileSync(path.join(skill,'../examples/workflow-agent-tool-call-rendered.html'),'utf8'));
  assert.ok(Number.isFinite(traced.rate)&&traced.rate>=1,'native transfers keep a finite opening rate');
  assert.ok(traced.span>traced.wireStart,'native transfers still extend the opening clock');
  assert.deepEqual(errors,[]);
});

test('a point screen opens enlarged by pointer or keyboard, pauses the story and closes back to its note',{
  skip:chrome?false:'Set ARCHIFY_CHROME for the real-browser story check.',
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-screen-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const output=screenStory(dir,'approval.svg','<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900"><rect width="1440" height="900" fill="#f4f7fb"/><text x="80" y="160" font-size="56" fill="#1f2a3a">Approve the tool call</text></svg>',
    'The screen shows what the reviewer decides on: the tool, its arguments and the risk the planner assigned. '.repeat(6).trim());
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise,errors=[];
  browser.cdp.subscribe(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);});
  const send=(method,params={})=>browser.cdp.send(method,params,session,30000);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);return result.result?.value;};
  const press=async(key,code,keyCode)=>{await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:keyCode,...(key==='Escape'?{}:{text:key==='Enter'?'\r':key})});await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:keyCode});};
  const click=async({x,y})=>{for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});};
  await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']});
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(output).href});await loaded;
  const timing=await evaluate(`(async()=>{await Archify.story.setView('story');const win=document.querySelector('.story-panel iframe').contentWindow;if(!win.storyReady)throw Error('Story did not initialize');win.Story.setSound(false);const shot=win.Story.shots.find(shot=>shot.annotations?.some(note=>note.image)),note=shot.annotations.find(note=>note.image);return {before:shot.start+note.at/2,during:shot.start+note.at+1};})()`);
  const inStory=body=>evaluate(`(async()=>{const frame=document.querySelector('.story-panel iframe'),win=frame.contentWindow,doc=win.document,offset=frame.getBoundingClientRect(),open=()=>doc.querySelector('.note-screen-open'),viewer=()=>doc.querySelector('.screen-viewer');${body}})()`);
  const state=()=>inStory('return {open:!!viewer()?.open,playing:win.Story.metrics().playing,focus:doc.activeElement?.className||doc.activeElement?.tagName};');
  assert.deepEqual(await inStory(`win.Story.seek(${timing.before});open().focus();return {inert:open().closest('.note').inert,focused:doc.activeElement===open()};`),{inert:true,focused:false},'a screen is out of reach before its note appears');
  const thumbnail=await inStory(`win.Story.seek(${timing.during});await new Promise(resolve=>requestAnimationFrame(resolve));const box=open().getBoundingClientRect();return {label:open().getAttribute('aria-label'),inert:open().closest('.note').inert,fits:open().closest('.note').getBoundingClientRect().bottom<=win.innerHeight,width:box.width,frameLeft:offset.left,x:offset.left+box.left+box.width/2,y:offset.top+box.top+box.height/2};`);
  assert.equal(thumbnail.label,'Enlarge screen: The reviewer approves the call');assert.equal(thumbnail.inert,false);assert.equal(thumbnail.fits,true,'a long note with a screen fits the frame on its first frame');
  await inStory('await win.Story.play();');await click(thumbnail);
  const pointer=await inStory('await new Promise(resolve=>requestAnimationFrame(resolve));const box=doc.querySelector(".screen-viewer-image").getBoundingClientRect(),dialog=viewer().getBoundingClientRect();return {open:viewer().open,centered:[box.left-(win.innerWidth-box.right),dialog.top-(win.innerHeight-dialog.bottom)].every(gap=>Math.abs(gap)<=2),playing:win.Story.metrics().playing,focus:doc.activeElement.className,width:box.width,fill:Math.max(box.width/win.innerWidth,box.height/win.innerHeight),inside:box.left>=0&&box.top>=0&&box.right<=win.innerWidth&&box.bottom<=win.innerHeight};');
  assert.deepEqual({...pointer,width:undefined,fill:undefined},{open:true,centered:true,playing:false,focus:'screen-viewer-close',width:undefined,fill:undefined,inside:true},'a click opens the screen as a modal, centered over the paused story');
  assert.ok(pointer.width>=2*thumbnail.width&&pointer.fill>=.85,`the enlarged screen (${pointer.width}px, ${Math.round(pointer.fill*100)}% of the frame) fills the frame, far larger than its thumbnail (${thumbnail.width}px)`);
  await press('Escape','Escape',27);
  assert.deepEqual(await state(),{open:false,playing:false,focus:'note-screen-open'},'Escape closes the screen and returns focus to its thumbnail');
  await press('Enter','Enter',13);assert.equal((await state()).open,true,'Enter on the focused thumbnail opens the screen');
  await click({x:thumbnail.frameLeft+12,y:thumbnail.y});assert.deepEqual(await state(),{open:false,playing:false,focus:'note-screen-open'},'a click outside the screen closes it');
  await press(' ','Space',32);assert.deepEqual(await state(),{open:true,playing:false,focus:'screen-viewer-close'},'Space opens the screen instead of resuming playback');
  await press(' ','Space',32);assert.deepEqual(await state(),{open:false,playing:false,focus:'note-screen-open'},'Space on the open screen presses Close instead of resuming playback');
  await press('Enter','Enter',13);await press('Enter','Enter',13);assert.equal((await state()).open,false,'the Close button closes the screen from the keyboard');
  await press('Enter','Enter',13);assert.equal((await inStory('win.Story.seek(0);return viewer().open;')),false,'leaving the step closes its enlarged screen');
  assert.deepEqual(errors,[]);
});

test('a dense note stays above the caption when its screen loads after the note is laid out',{
  timeout:60000,skip:chrome?false:'Set ARCHIFY_CHROME for the real-browser story check.',
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-screen-load-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  // A PNG, since Chrome keeps a decoded SVG screen through garbage collection.
  const output=screenStory(dir,'approval.png',solidPng(625,618,[0xee,0xee,0xee]),'The screen shows what the reviewer decides on: the tool, its arguments and the risk the planner assigned. '.repeat(3).trim());
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise;
  const send=(method,params={})=>browser.cdp.send(method,params,session,30000);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);return result.result?.value;};
  await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']});
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(output).href});await loaded;
  await evaluate(`(async()=>{await Archify.story.setView('story');const win=document.querySelector('.story-panel iframe').contentWindow;if(!win.storyReady)throw Error('Story did not initialize');win.Story.setSound(false);})()`);
  // Garbage collection drops the screen decoded while the story got ready, as it does during a long playback, so the note is laid out before its screen loads.
  await send('HeapProfiler.collectGarbage');
  const shown=await evaluate(`(async()=>{const win=document.querySelector('.story-panel iframe').contentWindow,doc=win.document,shot=win.Story.shots.find(shot=>shot.annotations?.some(note=>note.image)),at=shot.start+shot.annotations.find(note=>note.image).at+.9;
    // Playback starts just before the screen's shot, so its note is built during playback.
    win.Story.seek(Math.max(0,shot.start-.5));await Archify.story.play();
    await new Promise(resolve=>{const wait=()=>win.Story.metrics().audioTime>=at?resolve():requestAnimationFrame(wait);wait();});
    await new Promise(resolve=>requestAnimationFrame(resolve));win.Story.pause();
    const note=doc.querySelector('.note-screen').closest('.note');return {noteBottom:Math.round(note.getBoundingClientRect().bottom),captionTop:Math.round(doc.querySelector('.subtitle').getBoundingClientRect().top),screenLoaded:doc.querySelector('.note-screen').complete};})()`);
  assert.equal(shown.screenLoaded,true);
  assert.ok(shown.noteBottom<=shown.captionTop,`the note (bottom ${shown.noteBottom}px) stays above the caption (top ${shown.captionTop}px)`);
});

test('Story image and video exports draw a point screen in its note as laid out, with or without reduced motion',{
  timeout:60000,skip:chrome?false:'Set ARCHIFY_CHROME for the real-browser story check.',
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-screen-export-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  // One color no diagram uses, so the screen can be found in an exported frame.
  const output=screenStory(dir,'approval.png',solidPng(1440,900,[255,0,255]),'The screen shows what the reviewer decides on: the tool, its arguments and the risk the planner assigned. '.repeat(3).trim());
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise,errors=[];
  browser.cdp.subscribe(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);});
  const send=(method,params={})=>browser.cdp.send(method,params,session,30000);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);return result.result?.value;};
  await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*','ws://*','wss://*']});
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(output).href});await loaded;
  const during=await evaluate(`(async()=>{await Archify.story.setView('story');const win=document.querySelector('.story-panel iframe').contentWindow;if(!win.storyReady)throw Error('Story did not initialize');win.Story.setSound(false);const shot=win.Story.shots.find(shot=>shot.annotations?.some(note=>note.image));return shot.start+shot.annotations.find(note=>note.image).at+1;})()`);
  // An export renders in its own 1920x1080 frame, so the note's layout there, once the export has moved to its time, is what the pixels must show. Boxes are fractions of the frame width.
  const layouts=`(()=>{const layouts=[],observer=new MutationObserver(()=>{for(const frame of document.querySelectorAll('.story-render-frame'))if(!frame.dataset.probed){frame.dataset.probed='true';frame.addEventListener('load',()=>{const story=frame.contentWindow.Story,seek=story.seek;story.seek=(...args)=>{const result=seek(...args),doc=frame.contentDocument,stage=doc.querySelector('.stage').getBoundingClientRect(),screen=doc.querySelector('.note-screen'),box=element=>{const b=element.getBoundingClientRect();return [b.left-stage.left,b.top-stage.top,b.width,b.height].map(value=>value/stage.width);};layouts.push(screen&&{screen:box(screen),note:box(screen.closest('.note')),caption:box(doc.querySelector('.subtitle'))});return result;};},{once:true});}});observer.observe(document.body,{childList:true});return {layouts,stop:()=>observer.disconnect()};})()`;
  const pixels=`async source=>{const image=await createImageBitmap(source),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);image.close();const {data,width,height}=context.getImageData(0,0,canvas.width,canvas.height);let left=width,top=height,right=-1,bottom=-1;for(let y=0;y<height;y++)for(let x=0;x<width;x++){const at=(y*width+x)*4;if(data[at]>200&&data[at+1]<60&&data[at+2]>200){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}}const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(value=>value.toString(16).padStart(2,'0')).join('');return {size:[width,height],digest,screen:right<0?null:[left,top,right-left+1,bottom-top+1].map(value=>value/width)};}`;
  const exported=request=>evaluate(`(async()=>{const probe=${layouts};let blob;try{blob=await ${request};}finally{probe.stop();}
    const drawn=blob.type.startsWith('video/')?{video:await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob);})}:await (${pixels})(blob);
    return {...drawn,layout:probe.layouts[0]};})()`);
  const drawsNote=(result,label,tolerance)=>{
    assert.deepEqual(result.size,[1920,1080]);assert.ok(result.layout,label+' lays out the screen');
    const {screen,note,caption}=result.layout,within=(inner,outer)=>inner[0]>=outer[0]&&inner[1]>=outer[1]&&inner[0]+inner[2]<=outer[0]+outer[2]+1e-3&&inner[1]+inner[3]<=outer[1]+outer[3]+1e-3;
    assert.ok(within(screen,note)&&note[1]+note[3]<=caption[1],`${label} keeps the screen in its note and the note above the caption: ${JSON.stringify(result.layout)}`);
    assert.ok(result.screen?.every((value,index)=>Math.abs(value-screen[index])<=tolerance),`${label} draws the screen at ${JSON.stringify(result.screen)}, where its frame lays it out: ${JSON.stringify(screen)}`);
  };
  const image=()=>exported(`Archify.story.exportPNG({time:${during}})`);
  const still=await image();drawsNote(still,'the image export',.0015);
  await evaluate(`(async()=>{const doc=document.querySelector('.story-panel iframe').contentDocument;doc.defaultView.Story.seek(${during});await new Promise(resolve=>requestAnimationFrame(resolve));doc.querySelector('.note-screen-open').click();})()`);
  assert.equal(await evaluate(`document.querySelector('.story-panel iframe').contentDocument.querySelector('.screen-viewer').open`),true);
  assert.equal((await image()).digest,still.digest,'a screen the reader has enlarged stays out of the export');
  await evaluate(`document.querySelector('.story-panel iframe').contentDocument.querySelector('.screen-viewer').close()`);
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal((await image()).digest,still.digest,'the image export does not depend on the reduced-motion preference');
  const video=await exported(`Archify.story.exportVideo({format:'webm',start:${during},seconds:.05})`);
  assert.ok(video.video&&video.layout,'the WebM export lays out the screen');
  // FFmpeg decodes the first WebM frame, which the page then scans like an image export. The Story media gate always sets it.
  if(ffmpegBin){
    const webm=path.join(dir,'screen.webm'),first=path.join(dir,'screen-frame.png');fs.writeFileSync(webm,Buffer.from(video.video,'base64'));
    execFileSync(ffmpegBin,['-v','error','-i',webm,'-frames:v','1',first],{timeout:15000});
    const decoded=await evaluate(`(async()=>(${pixels})(await (await fetch('data:image/png;base64,${fs.readFileSync(first).toString('base64')}')).blob()))()`);
    drawsNote({...decoded,layout:video.layout},'the WebM export under reduced motion',.0025);
  }
  assert.deepEqual(errors,[]);
});

test('story snapshots preserve appearance across styles, cascade capabilities and authored animations',{
  timeout:120000,skip:chrome?false:'Set ARCHIFY_CHROME for story snapshot compatibility.'
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-snapshot-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const cli=path.join(skill,'bin/archify.mjs'),input=path.join(skill,'../examples/workflow-agent-tool-call-rendered.html'),brief=path.join(dir,'brief.json'),output=path.join(dir,'story.html');
  const facts=JSON.parse(execFileSync(process.execPath,[cli,'story','scan',input,'--json'],{encoding:'utf8'}));
  fs.writeFileSync(brief,JSON.stringify({version:2,title:'Snapshot compatibility',intro:'Establish the source.',outro:'Return to the whole graph.',scenes:[{title:'Inspect',points:[{anchor:facts.nodes[0].id,title:'Selected node',text:'Read the original node and its context.'}]}]}));
  execFileSync(process.execPath,[cli,'story','attach',input,brief,output,'--json']);
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise;
  const send=(method,params={})=>browser.cdp.send(method,params,session,60000);
  const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});assert.equal(result.exceptionDetails,undefined,result.exceptionDetails?.exception?.description);return result.result.value;};
  await send('Network.enable');await send('Network.setBlockedURLs',{urls:['http://*','https://*']});
  const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(output).href});await loaded;
  const pixels=time=>evaluate(`(async()=>{const image=await createImageBitmap(await Archify.story.exportPNG({time:${time}})),canvas=document.createElement('canvas');try{canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);const digest=await crypto.subtle.digest('SHA-256',ctx.getImageData(0,0,canvas.width,canvas.height).data);return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');}finally{image.close();canvas.width=canvas.height=1;}})()`);
  const cases=[];
  for(const preset of ['classic','signal-flow','blueprint','editorial'])for(const theme of ['light','dark'])cases.push({preset,theme,time:preset==='classic'?2.5:8.25});
  const appearance=({preset,theme})=>evaluate(`document.querySelector('[data-preset-value="${preset}"]').click();if(document.documentElement.dataset.theme!==${JSON.stringify(theme)})document.querySelector('#btn-theme').click();`);
  const expected=[];for(const entry of cases){await appearance(entry);expected.push(await pixels(entry.time));}
  const noLayers=await send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(window,'CSSLayerBlockRule',{value:undefined,configurable:true});"});
  try{for(const [index,entry]of cases.entries()){await appearance(entry);assert.equal(await pixels(entry.time),expected[index],entry.preset+' '+entry.theme+' has the same pixels without cascade layer support');}}
  finally{await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:noLayers.identifier});}
  await appearance(cases[0]);
  const selectorStyle='.subtitle[style*="opacity"]{background:rgb(150,40,80)!important;outline:8px solid rgb(150,40,80)!important}';
  const authored=await send('Page.addScriptToEvaluateOnNewDocument',{source:`addEventListener('DOMContentLoaded',()=>{const style=document.querySelector('#story-style');if(style)style.append(${JSON.stringify(selectorStyle)});},{once:true});`});
  try{
    const selected=await pixels(2.5);assert.notEqual(selected,expected[0],'the authored style selector changes the rendered image');
    const inline=await send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(window,'CSSLayerBlockRule',{value:undefined,configurable:true});"});
    try{assert.equal(await pixels(2.5),selected,'style attribute selectors retain their appearance');}
    finally{await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:inline.identifier});}
  }finally{await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:authored.identifier});}
  const animationStyle='@keyframes snapshot-background{from{background:rgb(180,70,50)}to{background:rgb(10,200,30)}}';
  const animated=await send('Page.addScriptToEvaluateOnNewDocument',{source:`addEventListener('DOMContentLoaded',()=>{const style=document.querySelector('#story-style'),brand=document.querySelector('.brand');if(style&&brand){style.append(${JSON.stringify(animationStyle)});brand.style.setProperty('animation-name','snapshot-background','important');brand.style.setProperty('animation-duration','1s','important');}},{once:true});`});
  try{
    const selected=await pixels(2.5),inline=await send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(window,'CSSLayerBlockRule',{value:undefined,configurable:true});"});
    try{assert.equal(await pixels(2.5),selected,'important animation longhands are frozen in both snapshot paths');}
    finally{await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:inline.identifier});}
  }finally{await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:animated.identifier});}
});

test('Story keeps WebM as the default and explicit MP4 preserves the file boundary',{
  timeout:120000,skip:chrome?false:'Set ARCHIFY_CHROME for story MP4 export.'
},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'archify-story-mp4-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const cli=path.join(skill,'bin/archify.mjs'),input=path.join(skill,'../examples/workflow-agent-tool-call-rendered.html'),brief=path.join(dir,'brief.json'),output=path.join(dir,'story.html');
  fs.writeFileSync(brief,JSON.stringify({version:2,title:'Follow a tool call',intro:'A request enters the agent.',outro:'The result returns to the caller.',scenes:[{title:'Execute',points:[{anchor:'tool',title:'Use the tool',text:'The runtime executes the selected call.'}]}]}));
  const scan=JSON.parse(execFileSync(process.execPath,[cli,'story','scan',input,'--json'],{encoding:'utf8'}));
  const plan=JSON.parse(fs.readFileSync(brief));plan.scenes[0].points[0].anchor=scan.nodes[0].id;fs.writeFileSync(brief,JSON.stringify(plan));
  execFileSync(process.execPath,[cli,'story','attach',input,brief,output,'--json']);
  const browser=new ChromeVisualBrowser(chrome);t.after(()=>browser.close());const session=await browser.sessionPromise;
  const send=(method,params={})=>browser.cdp.send(method,params,session,60000);
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});assert.equal(r.exceptionDetails,undefined,r.exceptionDetails?.exception?.description);return r.result.value;};
  const loaded=browser.cdp.waitFor('Page.loadEventFired',session);await send('Page.navigate',{url:pathToFileURL(output).href});await loaded;
  assert.equal(await evaluate('Archify.story.defaults.format'),'webm');
  const pickers=await evaluate(`(async()=>{const options=[];window.showSaveFilePicker=async value=>{options.push(value);throw new DOMException('Canceled','AbortError');};for(const format of ['webm','mp4'])document.querySelector('[data-story-format="'+format+'"]').click();await new Promise(resolve=>setTimeout(resolve,0));return options;})()`);
  assert.deepEqual(pickers.map(picker=>picker.suggestedName.split('.').at(-1)),['webm','mp4']);
  assert.deepEqual(pickers.map(picker=>picker.types[0].accept),[{'video/webm':['.webm']},{'video/mp4':['.mp4']}]);
  const supports=await evaluate("(async()=>typeof AudioEncoder!=='undefined'&&(await AudioEncoder.isConfigSupported({codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,bitrate:192000})).supported)()");
  if(!supports){
    const message=await evaluate("(async()=>{try{await Archify.story.exportVideo({format:'mp4',seconds:.1});return '';}catch(error){return error.message;}})()");
    assert.match(message,/H.264 and AAC/);assert.equal(await evaluate('!!document.querySelector(".story-render-frame")'),false);return;
  }
  const result=await evaluate(`(async()=>{const blob=await Archify.story.exportVideo({format:'mp4',seconds:.1});window.mp4=blob;const bytes=new Uint8Array(await blob.arrayBuffer());return {type:blob.type,header:new TextDecoder().decode(bytes.slice(4,8)),base64:await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob);})};})()`);
  assert.equal(result.type,'video/mp4');assert.equal(result.header,'ftyp');
  const file=path.join(dir,'story.mp4');fs.writeFileSync(file,Buffer.from(result.base64,'base64'));
  if(ffmpegBin){
    const streams=JSON.parse(execFileSync(ffprobeBin,['-v','error','-show_streams','-of','json',file],{encoding:'utf8',timeout:10000})).streams;
    const video=streams.find(s=>s.codec_type==='video'),audio=streams.find(s=>s.codec_type==='audio');
    assert.equal(video.codec_name,'h264');assert.equal(audio.codec_name,'aac');assert.equal(video.width,1920);assert.equal(video.height,1080);assert.equal(video.r_frame_rate,'60/1');assert.equal(Number(video.nb_frames),6,'the requested interval retains every frame, including the end');
    execFileSync(ffmpegBin,['-v','error','-i',file,'-f','null','-'],{timeout:20000});
  }
  const failure=await evaluate(`(async()=>{const events=[];try{await Archify.story.exportVideo({format:'mp4',seconds:.1,writer:{write:async()=>{events.push('write');throw Error('disk full');},close:async()=>events.push('close'),abort:async()=>events.push('abort')}});}catch(error){return {events,message:error.message,frames:document.querySelectorAll('.story-render-frame').length};}})()`);
  assert.match(failure.message,/disk full/);assert.ok(failure.events.includes('write'));assert.deepEqual(failure.events.filter(e=>e!=='write'),['abort']);assert.equal(failure.frames,0);
  const canceled=await evaluate(`(async()=>{const events=[];try{await Archify.story.exportVideo({format:'mp4',seconds:1,onProgress:()=>Archify.story.cancelExport(),writer:{write:async()=>events.push('write'),close:async()=>events.push('close'),abort:async()=>events.push('abort')}});}catch(error){return {name:error.name,events,frames:document.querySelectorAll('.story-render-frame').length};}})()`);
  assert.equal(canceled.name,'AbortError');assert.equal(canceled.events.includes('close'),false);assert.equal(canceled.events.filter(e=>e==='abort').length,1);assert.equal(canceled.frames,0);
  const streamed=await evaluate(`(async()=>{const parts=[],events=[];const result=await Archify.story.exportVideo({format:'mp4',seconds:.1,writer:{write:async chunk=>{parts.push(chunk);events.push('write');},close:async()=>events.push('close'),abort:async()=>events.push('abort')}});const data=new Uint8Array(result.size);for(const part of parts)data.set(new Uint8Array(part.data),part.position);return {type:result.type,header:new TextDecoder().decode(data.slice(4,8)),events};})()`);
  assert.equal(streamed.type,'video/mp4');assert.equal(streamed.header,'ftyp');assert.equal(streamed.events.at(-1),'close');assert.equal(streamed.events.includes('abort'),false);
  const unsupported=await send('Page.addScriptToEvaluateOnNewDocument',{source:"AudioEncoder.isConfigSupported=async config=>({config,supported:false});"});
  try{
    const result=await evaluate(`(async()=>{const events=[];try{await Archify.story.exportVideo({format:'mp4',seconds:.1,writer:{write:async()=>events.push('write'),close:async()=>events.push('close'),abort:async()=>events.push('abort')}});}catch(error){return {events,message:error.message,frames:document.querySelectorAll('.story-render-frame').length};}})()`);
    assert.match(result.message,/H.264 and AAC/);assert.deepEqual(result.events,['abort']);assert.equal(result.frames,0,'unsupported encoding leaves no export frame or partial file');
  }finally{await send('Page.removeScriptToEvaluateOnNewDocument',{identifier:unsupported.identifier});}
});
