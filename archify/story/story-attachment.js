(()=>{
  function start(){
    const payload=JSON.parse(document.querySelector('#archify-story-payload').textContent),root=document.documentElement;
    const motion=document.querySelector('#btn-motion'),label=document.querySelector('#motion-label'),diagram=document.querySelector('.diagram-container'),exportMenu=document.querySelector('#export-menu');
    if(!motion||!diagram||!exportMenu||!window.Archify?.motionGovernor)throw Error('The native Viewer does not provide the story entry points.');
    const locale=Archify.locale||'en',messages={...(payload.messages.en||{}),...(payload.messages[locale]||{})};
    for(const [key,value]of Object.entries(messages))if(!Object.hasOwn(archifyI18nData.messages,key))archifyI18nData.messages[key]=value;
    let page,player,loading,view='native',resumeNative,wasPlaying=false,scrubbing=false,job,statusTimer,controlFrame,viewVersion=0;
    const nativeInert=diagram.inert;
    const decode=()=>page??=new TextDecoder().decode(Uint8Array.from(atob(payload.html),c=>c.charCodeAt(0)));
    const element=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
    const panel=element('section','story-panel');panel.lang=locale;panel.hidden=true;panel.setAttribute('aria-label',viewerText('story.panel'));diagram.after(panel);
    const cards=document.querySelector('#reader-rail > .cards')||document.querySelector('.container > .cards'),cardsHome=document.createComment('Native notes position');
    function showNotes(active){
      if(active&&cards&&!cardsHome.isConnected){cards.before(cardsHome);cards.classList.replace('cards','story-notes');panel.after(cards);}
      else if(!active&&cardsHome.isConnected){cards.classList.replace('story-notes','cards');cardsHome.replaceWith(cards);}
    }
    function appearance(){
      const style=getComputedStyle(diagram.querySelector('svg')||root);
      return {theme:root.dataset.theme,preset:root.dataset.preset,variables:Object.fromEntries([...style].filter(key=>key.startsWith('--')&&!/^--(?:archify|flow)-/.test(key)).map(key=>[key,style.getPropertyValue(key)])),titleFont:getComputedStyle(document.querySelector('.header h1')||root).fontFamily};
    }
    let playerAppearance;
    function syncAppearance(){
      const win=player?.contentWindow;if(!win?.storyReady)return;
      const next=appearance(),key=JSON.stringify(next);if(key===playerAppearance)return;
      win.Story.setAppearance(next);playerAppearance=key;
    }
    const appearanceObserver=new MutationObserver(syncAppearance);
    appearanceObserver.observe(root,{attributes:true,attributeFilter:['data-theme','data-preset','style','class']});
    if(diagram.querySelector('svg'))appearanceObserver.observe(diagram.querySelector('svg'),{attributes:true,attributeFilter:['data-theme','data-preset','style','class']});
    const controls=element('div','story-panel-controls'),play=element('button','',viewerText('story.play')),track=element('div','story-panel-track'),range=element('input'),clock=element('span','story-panel-clock','00:00 / 00:00'),sound=element('button','',viewerText('story.soundOn'));
    range.type='range';range.min=0;range.step=1/60;range.value=0;range.setAttribute('aria-label',viewerText('story.position'));
    play.type=sound.type='button';
    play.setAttribute('aria-pressed','false');sound.setAttribute('aria-pressed','true');
    track.append(range);controls.append(play,track,clock,sound);panel.append(controls);
    for(const control of [play,range,sound])control.disabled=true;
    const modes=Archify.motionGovernor.capable?['live','still','story']:['still','story'];
    const selectedMode=()=>view==='story'?'story':Archify.motionGovernor.mode();
    const nextMode=()=>modes[(modes.indexOf(selectedMode())+1)%modes.length];
    motion.hidden=false;
    const modeLabel=mode=>viewerText(mode==='story'?'viewer.story.label':'viewer.motion.'+mode);
    function refresh(){
      const selected=selectedMode();label.textContent=modeLabel(selected);
      motion.setAttribute('aria-label',viewerText('viewer.story.switch',{view:label.textContent}));motion.setAttribute('aria-pressed',String(selected!=='still'));motion.title=viewerText('viewer.story.next',{view:modeLabel(nextMode())});motion.disabled=false;
    }
    motion.addEventListener('click',event=>{event.preventDefault();event.stopImmediatePropagation();Archify.exportMenu.close(false);Archify.preset?.close(false);setView(nextMode(),{persist:true}).catch(showError);},true);
    new MutationObserver(refresh).observe(root,{attributes:true,attributeFilter:['data-motion']});
    function loadFrame(frame,frozenAppearance,render=false){
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error(viewerText('story.initializing'))),15000);
        frame.addEventListener('load',async()=>{
          try{
            const win=frame.contentWindow;await win.document.fonts.ready;
            for(let i=0;i<200&&!win.storyReady;i++)await new Promise(r=>setTimeout(r,20));
            if(!win.storyReady)throw Error(viewerText('story.initializing'));win.Story.pause();win.Story.setAppearance(frozenAppearance||appearance());clearTimeout(timer);resolve(win);
          }catch(error){clearTimeout(timer);reject(error);}
        },{once:true});
        let html=decode().replace('<body>','<body class="export">');
        if(render)html=html.replace('<html ','<html data-motion-render ');
        frame.srcdoc=html;
      });
    }
    async function ensurePlayer(){
      if(loading)return loading;
      player=element('iframe');player.title=viewerText('story.player');player.allow='autoplay';loading=loadFrame(player);panel.prepend(player);
      try{
        const win=await loading;
        range.max=win.Story.duration;
        track.prepend(win.document.querySelector('.timeline-ticks').cloneNode(true));
        for(const control of [play,range,sound])control.disabled=false;
        return win;
      }catch(error){player.remove();player=undefined;loading=undefined;throw error;}
    }
    async function setView(next,{persist=false}={}){
      if(!['live','still','story'].includes(next))throw Error('Unknown Viewer mode.');
      const version=++viewVersion;
      if(next==='story'){
        if(view!=='story')diagram.style.setProperty('--story-native-width',diagram.getBoundingClientRect().width+'px');
        view='story';resumeNative??=Archify.motionGovernor.suspend('story');diagram.inert=true;root.setAttribute('data-story-active','true');panel.hidden=false;showNotes(true);refresh();
        try{await ensurePlayer();if(version!==viewVersion)return state();syncAppearance();cancelAnimationFrame(controlFrame);controlFrame=requestAnimationFrame(tick);}catch(error){if(version!==viewVersion)return state();await setView('still');throw error;}
      }else{
        if(loading)await loading.catch(()=>{});if(version!==viewVersion)return state();
        if(document.fullscreenElement===panel)await document.exitFullscreen();cancelAnimationFrame(controlFrame);
        player?.contentWindow?.Story?.pause();view='native';panel.hidden=true;showNotes(false);root.removeAttribute('data-story-active');diagram.inert=nativeInert;resumeNative?.();resumeNative=undefined;Archify.motionGovernor.setMode(next,{persist});refresh();
      }
      return state();
    }
    const format=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0');
    function state(){const story=player?.contentWindow?.Story,metrics=story?.metrics();return {view,playing:!!metrics?.playing,time:metrics?.audioTime||0,duration:story?.duration||0,sound:metrics?.sound??true};}
    function tick(){
      if(view==='story'&&player?.contentWindow?.storyReady){
        const s=state(),time=Math.min(s.time,s.duration);
        if(!scrubbing)range.value=time;
        if(s.duration>0)range.style.setProperty('--progress',(range.valueAsNumber/s.duration*100).toFixed(2)+'%');
        const timeLabel=format(time)+' / '+format(s.duration);
        if(clock.textContent!==timeLabel)clock.textContent=timeLabel;
        if(play.getAttribute('aria-pressed')!==String(s.playing)){
          play.textContent=s.playing?viewerText('story.pause'):viewerText('story.play');play.setAttribute('aria-pressed',String(s.playing));
        }
        if(sound.getAttribute('aria-pressed')!==String(s.sound)){
          sound.textContent=s.sound?viewerText('story.soundOn'):viewerText('story.soundOff');sound.setAttribute('aria-pressed',String(s.sound));
        }
      }
      if(view==='story')controlFrame=requestAnimationFrame(tick);
    }
    play.onclick=async()=>{try{const win=await ensurePlayer();if(win.Story.metrics().playing)win.Story.pause();else await win.Story.play();}catch(error){showError(error);}};
    const beginScrub=()=>{if(scrubbing)return;scrubbing=true;wasPlaying=state().playing;player?.contentWindow?.Story?.pause();};
    range.oninput=()=>{beginScrub();player?.contentWindow?.Story?.seek(range.valueAsNumber);};
    range.onchange=()=>{scrubbing=false;if(wasPlaying)player.contentWindow.Story.play();wasPlaying=false;};
    range.onpointercancel=()=>{scrubbing=false;wasPlaying=false;};
    sound.onclick=()=>{const story=player.contentWindow.Story;story.setSound(!story.metrics().sound);};
    document.addEventListener('keydown',event=>{
      if(view!=='story'||event.target.closest('input,textarea,button,[contenteditable="true"]'))return;
      if(event.code==='Space'){event.preventDefault();event.stopImmediatePropagation();play.click();}
      if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();event.stopImmediatePropagation();const story=player?.contentWindow?.Story;story?.pause();story?.seek(state().time+(event.key==='ArrowLeft'?-2:2));}
    },true);
    document.querySelector('#btn-present')?.addEventListener('click',event=>{if(view!=='story')return;event.preventDefault();event.stopImmediatePropagation();(document.fullscreenElement?document.exitFullscreen():panel.requestFullscreen()).catch(showError);},true);
    const defaultFormat='webm',section=element('div','export-menu-section');
    section.lang=locale;section.setAttribute('role','group');section.setAttribute('aria-label',viewerText('story.exportGroup'));
    const nativeVideo=exportMenu.querySelector('[data-format="webm"]');
    const videoButtons=[[defaultFormat,'WebM'],['mp4','MP4']].map(([format,label])=>{
      const button=element('button'),copy=element('span','export-item-copy');
      button.type='button';button.dataset.action='story-video';button.dataset.storyFormat=format;button.setAttribute('role','menuitem');button.tabIndex=-1;
      copy.append(element('strong','',viewerText('story.exportVideo')+' · '+label),element('small','hint',viewerText('story.exportHint')));button.append(copy);
      if(nativeVideo)button.style.setProperty('--story-export-icon',getComputedStyle(nativeVideo,'::before').maskImage);
      button.onclick=()=>{if(!button.disabled)downloadVideo(format).catch(showError);};
      section.append(button);return button;
    });
    exportMenu.append(section);
    const status=element('div','story-export-status'),statusText=element('span'),cancel=element('button','',viewerText('story.cancel'));status.lang=locale;status.setAttribute('role','status');status.hidden=true;cancel.type='button';status.append(statusText,cancel);document.body.append(status);cancel.onclick=()=>job?.abort();
    function message(text,cancellable=false){clearTimeout(statusTimer);status.hidden=false;statusText.textContent=text;cancel.hidden=!cancellable;if(!cancellable)statusTimer=setTimeout(()=>status.hidden=true,6000);}
    function showError(error){message(error.name==='AbortError'?viewerText('story.cancelled'):error.message||String(error));}
    async function render(kind,options={}){
      const writer=kind==='video'?options.writer:undefined;
      if(job){try{await writer?.abort();}catch{}throw Error(viewerText('story.exportRunning'));}job=new AbortController();const controller=job,frame=element('iframe','story-render-frame');frame.title=viewerText('story.exportFrame');frame.setAttribute('aria-hidden','true');
      videoButtons.forEach(button=>{button.disabled=true;});message(kind==='video'?viewerText('story.preparingVideo'):viewerText('story.exportingImage'),true);
      const sourceTime=options.time??state().time,ready=loadFrame(frame,appearance(),true);document.body.append(frame);
      try{
        const win=await ready;win.Story.setSound(false);
        const format=options.format??defaultFormat;
        const videoOptions={...options,format,signal:controller.signal,onProgress:event=>{message(viewerText('story.exportProgress',{percent:Math.round(event.fraction*100),format:format.toUpperCase()}),true);options.onProgress?.(event);}};
        const blob=kind==='video'?(writer?await win.StoryExport.writeVideo(writer,videoOptions):await win.StoryExport.video(videoOptions)):await win.StoryExport.image({time:sourceTime,signal:controller.signal,format:kind});
        if(controller.signal.aborted)throw new DOMException(viewerText('story.cancelled'),'AbortError');
        if(writer)await writer.close();
        root.dataset.lastStoryExportFormat=kind==='video'?format:kind;root.dataset.lastStoryExportWidth='1920';root.dataset.lastStoryExportHeight='1080';root.dataset.lastStoryExportFps=kind==='video'?'60':'0';root.dataset.lastStoryExportBytes=blob.size;
        message(kind==='video'?viewerText('story.videoExported'):viewerText('story.imageExported'));return writer?blob:new Blob([blob],{type:blob.type});
      }catch(error){try{await writer?.abort(error);}catch{}showError(error);throw error;}
      finally{frame.remove();job=undefined;videoButtons.forEach(button=>{button.disabled=false;});}
    }
    async function downloadVideo(format){
      Archify.exportMenu.close(true);
      const ext='.'+format,filename=document.title.replace(/[<>:"/\\|?*]/g,'-').slice(0,80)+'-story'+ext;
      if(typeof showSaveFilePicker==='function'){
        const handle=await showSaveFilePicker({suggestedName:filename,types:[{description:(format==='webm'?'WebM':'MP4')+' video',accept:{['video/'+format]:[ext]}}]});
        const writer=await handle.createWritable();return render('video',{writer,format});
      }
      const blob=await render('video',{format}),url=URL.createObjectURL(blob),link=element('a');
      link.href=url;link.download=filename;link.hidden=true;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);return blob;
    }
    Archify.story={setView,state,seek:time=>player?.contentWindow?.Story?.seek(time),play:async()=>{await setView('story');if(view==='story')return player.contentWindow.Story.play();},pause:()=>player?.contentWindow?.Story?.pause(),setSound:on=>player?.contentWindow?.Story?.setSound(on),exportVideo:options=>render('video',options),exportPNG:options=>render('png',options),cancelExport:()=>job?.abort(),defaults:{width:1920,height:1080,fps:60,format:defaultFormat}};
    refresh();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
