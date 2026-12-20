window.__archifyRegisterChunk('walks', ctx => {
  const {diagrams, all, byId, button, words, say, relayout, viewerDialog} = ctx;
  // Walk-through: step lists that point into a diagram, and sequence diagrams message by message.
  // Each step lights its part of the diagram; arrow keys move, Escape ends.
  let walking = null;
  const setWalking = next => { walking = next; ctx.setWalking(next); };
  function walk(control, items, show) {
    const stop = () => { walking?.end(); };
    if (walking?.control === control) { stop(); return; }
    stop();
    let index = 0;
    const bar = byId('explainer-walk-bar').content.firstElementChild.cloneNode(true);
    const [,count,next,description] = bar.children;
    // A diagram's bar sits above the diagram, so it stays in view while a tall diagram scrolls past.
    const figure = control.closest('figcaption')?.closest('figure'); if (figure) figure.before(bar); else control.after(bar);
    // The bar takes the start button's place while the walk runs, so one set of controls shows.
    const hadFocus = document.activeElement === control;
    control.setAttribute('aria-pressed','true'); control.hidden = true;
    if (hadFocus) next.focus();
    // The bar changes the panel height the board was planned with.
    const replan = () => requestAnimationFrame(relayout);
    replan();
    const render = () => {
      count.textContent = `${index + 1} / ${items.length}`;
      description.textContent = show(index) || '';
    };
    const move = delta => { index = Math.max(0,Math.min(items.length - 1,index + delta)); render(); };
    bar.addEventListener('click',event=>{ const action = event.target.closest('[data-walk]')?.dataset.walk; if (action === 'end') stop(); else if (action) move(action === 'next' ? 1 : -1); });
    const keys = event => { if (event.target.closest('input,textarea') || viewerDialog.open) return; if (event.key === 'ArrowRight') { event.preventDefault(); move(1); } else if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); } else if (event.key === 'Escape') stop(); };
    document.addEventListener('keydown',keys);
    setWalking({control,end:()=>{ const refocus = bar.contains(document.activeElement); document.removeEventListener('keydown',keys); bar.remove(); control.hidden = false; control.setAttribute('aria-pressed','false'); if (refocus) control.focus(); show(-1); setWalking(null); replan(); }});
    render();
  }
  function addWalk(label,items,show,interactive = false) {
    const control = button(`▶ ${label}`,{class:interactive ? 'walk-start interactive' : 'walk-start','aria-pressed':'false'},
      ()=>walk(control,items,show));
    return control;
  }
  function setupWalks() {
    const stepLink = item => item.querySelector('.diagram-link[data-step-target]') || item.querySelector('[data-diagram-link]');
    const walked = new Set();
    all('ol.steps').forEach(list=>{
      const steps = all(':scope>li',list).map(step=>({step,link:stepLink(step)})).filter(entry=>entry.link);
      if (steps.length < 2) return;
      steps.forEach(({link})=>{ if (link.dataset.diagramLink) walked.add(link.dataset.diagramLink); });
      list.before(addWalk(words.walk,steps,index=>{
        steps.forEach(({step},i)=>step.classList.toggle('walk-current',i === index));
        all('.diagram-preview').forEach(preview=>ctx.spotlight(preview));
        if (index < 0) return;
        const {preview,nodes,edges} = ctx.targetOf(steps[index].link);
        ctx.spotlight(preview,nodes,edges);
        const box = preview?.getBoundingClientRect();
        if (box && (box.bottom < 0 || box.top > innerHeight)) preview.scrollIntoView({block:'nearest',behavior:'smooth'});
      },true));
    });
    // A workflow no step list walks through can be walked node by node, in the order it was written,
    // each node lit with the edges that lead into it.
    all('.block-diagram').forEach(block=>{
      const diagram = diagrams[block.id], flow = diagram?.diagramType === 'workflow';
      if (flow ? walked.has(block.id) : diagram?.diagramType !== 'sequence') return;
      const preview = block.querySelector('.diagram-preview');
      const items = flow ? diagram.semantic?.nodes || [] : all('[data-edge-id]',preview);
      if (items.length < (flow ? 3 : 2)) return;
      const nodeElement = id => preview.querySelector(`[data-node-id="${CSS.escape(id)}"]`);
      const label = id => nodeElement(id)?.dataset.nodeLabel || id;
      const heading = block.querySelector('.diagram-title');
      heading?.after(addWalk(flow ? words.walkFlow : words.walkMessages,items,index=>{
        if (index < 0) { ctx.spotlight(preview); return; }
        const item = items[index];
        let target, text;
        if (flow) {
          const into = (diagram.semantic?.edges || []).filter(edge=>edge.to === item.id
            && (index === 0 || items.slice(0,index).some(seen=>seen.id === edge.from)));
          ctx.spotlight(preview,[item.id,...into.map(edge=>edge.from)],into.map(edge=>edge.id));
          target = nodeElement(item.id);
          text = item.label || item.id;
        } else {
          const {edgeFrom,edgeTo,edgeId,edgeLabel} = item.dataset;
          ctx.spotlight(preview,[edgeFrom,edgeTo],[edgeId]);
          target = item;
          text = `${label(edgeFrom)} → ${label(edgeTo)}${say(': ','：')}${edgeLabel || ''}`;
        }
        const box = target?.getBoundingClientRect();
        if (box && (box.top < 0 || box.bottom > innerHeight - 80)) target.scrollIntoView({block:'center',behavior:'smooth'});
        return text;
      }));
    });
  }
  setupWalks();
});
