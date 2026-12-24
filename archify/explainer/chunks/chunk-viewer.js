window.__archifyRegisterChunk('viewer', ctx => {
  const {root, diagrams, byId, all, focus, hoverFocus, textNodes, domEl, notify, messages, viewerDialog} = ctx;
  // Only the isolated srcdoc copy receives this bridge. The payload remains byte-for-byte native.
    let viewer = null;
  let viewerOpener;
  function hashNodes(hash) {
    if (!hash) return [];
    try {
      if (hash.startsWith('focus=')) return [decodeURIComponent(hash.slice(6))];
      const parts = hash.slice(6).split('~');
      if (hash.startsWith('route=') && parts.length === 2) return parts.map(decodeURIComponent);
    } catch {}
    return null;
  }
  function diagramEdges(link) {
    try { return JSON.parse(link.dataset.diagramEdges || '[]'); } catch { return []; }
  }
  // The Viewer follows the page's theme, and its editorial preset matches the editorial style.
  const viewerProtocol = 'archify-explainer-';
  function sendViewer() {
    if (!viewer?.ready) return;
    const {frame,token,hash,nodes,edges} = viewer;
    frame.contentWindow.postMessage({kind:viewerProtocol+'host',token,hash,nodes,edges,
      theme:root.dataset.theme,preset:root.dataset.style === 'editorial' ? 'editorial' : 'classic'},'*');
  }
  function openViewer(id,hash,opener) {
    const diagram = diagrams[id], targets = hashNodes(hash);
    if (!diagram || !targets?.every(id=>diagram.semantic?.nodes?.some(node=>node.id === id))) {
      notify(messages.diagramTargetUnavailable);
      return;
    }
    const edges = diagram.semantic?.edges || [];
    const requestedEdges = diagramEdges(opener).filter(id=>edges.some(edge=>edge.id === id));
    const requestedNodes = [...new Set(hash ? targets : edges.filter(edge=>requestedEdges.includes(edge.id)).flatMap(edge=>[edge.from,edge.to]))];
    viewerOpener = opener;
    byId('diagram-dialog-title').textContent = byId(id).querySelector('.diagram-title').textContent;
    viewerDialog.showModal(); document.body.classList.add('dialog-open');
    if(viewer?.id === id) { viewer.hash = hash; viewer.nodes = requestedNodes; viewer.edges = requestedEdges; sendViewer(); return; }
    viewer?.frame.remove();
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    viewerDialog.dataset.nativeReady = 'false'; delete viewerDialog.dataset.nativeFocus;
    const frame = document.createElement('iframe'); frame.addEventListener('load',()=>{viewerDialog.dataset.nativeLoaded = id;}); frame.title = byId('diagram-dialog-title').textContent;
    frame.setAttribute('sandbox','allow-scripts allow-downloads allow-modals');
    const script = `<script>(()=>{
      // The page around this Viewer names the diagram, so the preset's standalone badges stay off.
      document.documentElement.dataset.hosted='explainer';
      const token=${JSON.stringify(token)}, protocol=${JSON.stringify(viewerProtocol)};
      const post=(kind,data={})=>parent.postMessage({kind:protocol+kind,token,...data},'*');
      const afterPaint=run=>requestAnimationFrame(()=>requestAnimationFrame(run));
      let pending=null;
      const settle=data=>requestAnimationFrame(()=>{
        if(pending!==data)return;
        if(Array.isArray(data.edges)&&data.edges.length&&Array.isArray(data.nodes)){
          if(window.Archify?.focus?.setMany)window.Archify.focus.setMany(data.nodes,{toggle:false,mode:'selection',updateUrl:false});
          document.querySelectorAll('[data-edge-id]').forEach(edge=>{if(data.edges.includes(edge.dataset.edgeId))edge.setAttribute('data-focus-match','');else edge.removeAttribute('data-focus-match');});
        }
        afterPaint(()=>{
          if(pending!==data)return;
          pending=null;
          const active=document.querySelector('svg[data-focus-active]');
          const selected=Array.from(document.querySelectorAll('[data-focus-selected]')).map(node=>node.dataset.nodeId);
          const matched=Array.from(document.querySelectorAll('[data-edge-id][data-focus-match]')).map(edge=>edge.dataset.edgeId);
          post('focus-result',{nodes:[...new Set(selected)],edges:[...new Set(matched)],active:active?.dataset.focusActive||''});
        });
      });
      // The native hash listeners restore focus before the explicit host selection.
      addEventListener('hashchange',()=>{if(pending&&location.hash.slice(1)===pending.hash)settle(pending);});
      addEventListener('message',event=>{
        const data=event.data;
        if(event.source!==parent||data?.kind!==protocol+'host'||data.token!==token)return;
        if(['light','dark'].includes(data.theme))document.documentElement.dataset.theme=data.theme;
        if(['classic','editorial'].includes(data.preset))window.Archify?.preset?.apply?.(data.preset);
        if(typeof data.hash!=='string'||!/^(?:|focus=[^&]+|route=[^&]+~[^&]+)$/.test(data.hash))return;
        pending=data;
        if(location.hash.slice(1)===data.hash)dispatchEvent(new HashChangeEvent('hashchange'));
        else location.hash=data.hash;
      });
      addEventListener('keydown',event=>{if(event.key==='Escape')post('escape');},true);
      const ready=()=>afterPaint(()=>post('ready'));
      if(document.readyState==='complete')ready();else addEventListener('load',ready,{once:true});
    })();<\/script>`;
    viewer = {id,frame,token,hash,nodes:requestedNodes,edges:requestedEdges,ready:false};
    viewerDialog.querySelector('.dialog-loading').hidden = false;
    viewerDialog.append(frame);
    nativeHtml(diagram).then(html=>{
      if (viewer?.frame !== frame) return;
      // Seed host preset in <head> before load so first measurement uses the final mode (#1178).
      const preset = root.dataset.style === 'editorial' ? 'editorial' : 'classic';
      const headMatch = /<\/head>/i.exec(html);
      if (headMatch) html = html.slice(0, headMatch.index) + `<script>document.documentElement.dataset.preset=${JSON.stringify(preset)};<\/script>` + html.slice(headMatch.index);
      const end = html.toLowerCase().lastIndexOf('<\/body>');
      frame.srcdoc = end < 0 ? html + script : html.slice(0,end) + script + html.slice(end);
    },()=>{
      if (viewer?.frame !== frame) return;
      // Forget the failed Viewer so the next click starts over. The modal would cover the toast.
      frame.remove(); viewer = null;
      viewerDialog.querySelector('.dialog-loading').hidden = true;
      closeViewer();
      notify(messages.diagramOpenFailed);
    });
  }
  // The page stores each native Viewer gzip-compressed; inflate it once, and again only after a failure.
  function nativeHtml(diagram) {
    if (typeof diagram.html === 'string') return Promise.resolve(diagram.html);
    return diagram.inflating ||= inflate(diagram.htmlGzip).catch(error=>{ diagram.inflating = null; throw error; });
  }
  async function inflate(payload) {
    const bytes = Uint8Array.from(atob(payload),character=>character.charCodeAt(0));
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  function closeViewer() { if(viewerDialog.open) viewerDialog.close(); }
  document.querySelector('[data-close-diagram]').addEventListener('click',closeViewer);
  viewerDialog.addEventListener('close',()=>{ document.body.classList.remove('dialog-open'); focus(viewerOpener); });
  window.addEventListener('message',({source,data})=>{
    if (!viewer || source !== viewer.frame.contentWindow || data?.token !== viewer.token) return;
    if (data.kind === viewerProtocol+'ready') {
      viewer.ready = true;
      viewerDialog.dataset.nativeReady = 'true';
      viewerDialog.querySelector('.dialog-loading').hidden = true;
      sendViewer();
    } else if (data.kind === viewerProtocol+'focus-result') {
      const {nodes,edges,active} = data;
      viewerDialog.dataset.nativeFocus = JSON.stringify({nodes,edges,active});
    } else if (data.kind === viewerProtocol+'escape') closeViewer();
  });
  all('[data-open-diagram]').forEach(button=>button.addEventListener('click',()=>openViewer(button.dataset.openDiagram,'',button)));
  // A node clicked in a non-walk preview opens the interactive view; inside an active gallery stage,
  // single-click steps in place and double-click (or the Explore button) opens the interactive view.
  all('.diagram-preview').forEach(preview=>preview.addEventListener('click',event=>{
    const node = event.target.closest('[data-node-id]'), block = preview.closest('.block');
    if (preview.closest('.guide-stage[data-walk-ready="true"]') && !(event.detail === 0 && node?.hasAttribute('tabindex'))) return;
    if (node) openViewer(block.id,`focus=${encodeURIComponent(node.dataset.nodeId)}`,node.hasAttribute('tabindex') ? node : block.querySelector('[data-open-diagram]'));
  }));
  // One spotlight for every text-to-diagram link: the named nodes and edges stay lit, the rest dims.
  const previewOf = id => byId(id)?.querySelector('.diagram-preview');
  function spotlight(preview, nodes = [], edges = []) {
    if (!preview) return;
    let matched = false;
    all('[data-node-id],[data-edge-id]',preview).forEach(element=>{const hit = nodes.includes(element.dataset.nodeId) || edges.includes(element.dataset.edgeId); matched ||= hit; element.classList.toggle('reader-highlight',hit);});
    preview.classList.toggle('focusing',matched);
  }
  const targetOf = link => ({
    preview:previewOf(link.dataset.diagramLink),nodes:hashNodes(link.dataset.diagramHash) || [],edges:diagramEdges(link),
  });
  all('[data-diagram-link]').forEach(link=>{
    link.addEventListener('click',event=>{ event.preventDefault(); openViewer(link.dataset.diagramLink,link.dataset.diagramHash || '',link); });
    // A walk-through owns the highlight while it runs.
    const highlight = active => { if (ctx.getWalking()) return; const {preview,nodes,edges} = targetOf(link); spotlight(preview,active ? nodes : [],active ? edges : []); };
    // A step lights its part of the diagram from anywhere in it, its description included.
    const hover = link.closest('.steps>li') || link;
    hoverFocus(link,()=>highlight(true),()=>highlight(false),hover);
  });
  // A name in the text that is also a node label is linked to that node, once per panel, both ways:
  // hovering the word lights the node, hovering the node lights the word.
  function linkTerms() {
    const terms = new Map();
    all('.diagram-preview').forEach(preview=>all('[data-node-id][data-node-label]',preview).forEach(node=>{
      const label = node.dataset.nodeLabel.trim();
      const target = {diagram:preview.closest('.block').id,node:node.dataset.nodeId};
      if ((/\p{Script=Han}/u.test(label) ? label.length >= 2 : label.length >= 3) && !terms.has(label.toLowerCase())) terms.set(label.toLowerCase(),target);
      // A plain-word ID ("server" for "Server :443") also names the node in English prose.
      if (/^[a-z]{3,}$/.test(target.node) && !terms.has(target.node)) terms.set(target.node,target);
    }));
    if (!terms.size) return;
    const pattern = new RegExp([...terms.keys()].sort((a,b)=>b.length - a.length).map(label=>label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))
      .join('|'),'giu');
    const word = /[\p{L}\p{N}_]/u;
    all('.panel').forEach(panel=>{
      const seen = new Set();
      const texts = [...textNodes(panel.querySelector('.panel-body') || panel,'.block-diagram,.block-chart,pre,code,a,button,svg,figcaption,.term,.diagram-semantics,thead')];
      for (const text of texts) {
        const value = text.nodeValue, fragment = document.createDocumentFragment();
        let last = 0;
        for (const match of value.matchAll(pattern)) {
          const name = match[0], key = name.toLowerCase(), end = match.index + name.length;
          if (seen.has(key) || (!/\p{Script=Han}/u.test(name) && [match.index-1,end].some(i=>value[i] && word.test(value[i])))) continue;
          seen.add(key);
          const {diagram,node} = terms.get(key);
          fragment.append(value.slice(last,match.index),domEl('span',{class:'term','data-diagram':diagram,'data-node':node},name));
          last = end;
        }
        if (last) text.replaceWith(fragment,value.slice(last));
      }
    });
    all('.term').forEach(term=>{ const lit = on => spotlight(previewOf(term.dataset.diagram),on ? [term.dataset.node] : []); term.addEventListener('mouseenter',()=>lit(true)); term.addEventListener('mouseleave',()=>lit(false)); });
    all('.diagram-preview').forEach(preview=>{
      const id = preview.closest('.block').id;
      preview.addEventListener('mouseover',event=>{ const node = event.target.closest('[data-node-id]')?.dataset.nodeId; all('.term').forEach(term=>term.classList.toggle('term-lit',term.dataset.diagram === id && term.dataset.node === node)); });
      preview.addEventListener('mouseleave',()=>all('.term-lit').forEach(term=>term.classList.remove('term-lit')));
    });
  }
  ctx.openViewer = openViewer;
  ctx.spotlight = spotlight;
  ctx.targetOf = targetOf;
  ctx.onThemeChange(() => { if (viewer?.ready) sendViewer(); });
  linkTerms();
});
