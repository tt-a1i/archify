(() => {
  'use strict';
  const root = document.documentElement;
  const read = id => JSON.parse(document.getElementById(id).textContent);
  const prepared = read('archify-explainer-prepared');
  const diagrams = prepared.preparedDiagrams.diagrams || prepared.preparedDiagrams;
  const words = read('explainer-reader-words'), {messages} = words;
  const formatMessage = (pattern,...values) => pattern.replace(/\{(\d+)\}/g,(_,index)=>values[index]);
  const english = !root.lang.startsWith('zh');
  const say = (en,zh) => english ? en : zh;
  const byId = id => document.getElementById(id);
  const all = (selector, within = document) => Array.from(within.querySelectorAll(selector));
  const focus = element => element?.focus({preventScroll:true});
  const expanded = (element,open) => element?.setAttribute('aria-expanded',String(open));
  const afterPaint = (callback,win = window) => win.requestAnimationFrame(()=>win.requestAnimationFrame(callback));
  const horizontalOverflow = element => element.scrollWidth - element.clientWidth;
  function showText(element,text) {
    element.textContent = text || '';
    element.hidden = !text;
  }
  function* textNodes(within, excluded) {
    const walker = document.createTreeWalker(within,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement.closest(excluded)) yield node;
    }
  }
  function hoverFocus(element, enter, leave, hover = element) {
    hover.addEventListener('mouseenter',enter);
    hover.addEventListener('mouseleave',leave);
    element.addEventListener('focus',enter);
    element.addEventListener('blur',leave);
  }
  function positionCard(card, box, pad, anchorLeft, documentOffset = false) {
    const {offsetHeight:height,offsetWidth:width} = card;
    const below = box.bottom + height + 8;
    const top = below < innerHeight || below === innerHeight && !documentOffset ? box.bottom + 8 : box.top - 8 - height;
    card.style.left = Math.max(pad,Math.min(innerWidth - width - pad,anchorLeft)) + (documentOffset ? scrollX : 0) + 'px';
    card.style.top = Math.max(pad,Math.min(innerHeight - height - pad,top)) + (documentOffset ? scrollY : 0) + 'px';
  }
  let toastTimer;
  function notify(text) { const toast=byId('toast');toast.textContent=text;toast.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('visible'),3000); }
  // Call during user activation. Only the feedback email uses the legacy clipboard command.
  async function copyText(text, legacy = false) {
    try { await navigator.clipboard.writeText(text); }
    catch (error) {
      if (!legacy) throw error;
      const area = domEl('textarea',{readonly:true,style:'position:fixed;opacity:0;pointer-events:none'});
      area.value = text;
      document.body.append(area);
      area.select();
      try { if (!document.execCommand('copy')) throw error; }
      finally { area.remove(); }
    }
  }
  // Measured board layout. Each panel is measured at every column width, then each column template is
  // simulated and the one with the least page height and blank area wins. Panels keep source order on
  // a 1px row grid, so the DOM and reading order never change.
  // Without JavaScript, or on narrow windows, the static spans from the renderer stay in force.
  const board = document.querySelector('.board');
  function layoutBoard() {
    const panels = all(':scope>.panel',board);
    const floor = textFloor();
    // A diagram needs enough width for its smallest label to reach the reading floor.
    const readableWidth = svg => {
      const viewWidth = svg.viewBox.baseVal?.width || svg.getBoundingClientRect().width;
      const smallest = Math.min(...all('text',svg).filter(text=>text.textContent.trim() && !text.closest('[data-legend]')).map(text=>(parseFloat(text.getAttribute('font-size')) || parseFloat(getComputedStyle(text).fontSize)) / secondary(text)));
      return Number.isFinite(smallest) && smallest > 0 ? viewWidth * floor / smallest : 0;
    };
    // Beside its steps, the diagram column is exactly that wide; without room for both, it wraps above them.
    // It grows no wider than the preview draws the diagram, so spare width goes to the steps.
    all('.guided').forEach(guide=>{
      const preview = guide.querySelector('.diagram-preview'), need = Math.ceil(readableWidth(preview.querySelector('svg')) + 2);
      guide.style.setProperty('--guide-figure',need + 'px');
      guide.style.setProperty('--guide-figure-max',Math.max(need,Math.ceil(parseFloat(getComputedStyle(preview).getPropertyValue('--native-width')) * 1.25 || 0)) + 'px');
    });
    const reset = () => { board.classList.remove('measured'); panels.forEach(panel=>{panel.style.gridColumn = '';panel.style.gridRow = '';}); };
    if (window.innerWidth <= 760 || panels.length < 2) { reset(); return; }
    if (!board.clientWidth) return;
    const gap = parseFloat(getComputedStyle(board).columnGap) || 0;
    const column = (board.clientWidth - gap * 11) / 12;
    const px = span => span * column + (span - 1) * gap;
    const readableSpan = panel => {
      const svgs = all('.diagram-preview>svg',panel);
      if (!svgs.length) return 0;
      const body = panel.querySelector('.panel-body'), style = getComputedStyle(body);
      const inset = panel.offsetWidth - body.clientWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const need = Math.max(...svgs.map(svg=>readableWidth(svg) + inset));
      return [3,4,5,6,7,8,9,12].find(span=>px(span) >= need) || 12;
    };
    const SPANS = [4,5,6,7,8,12];
    board.classList.add('measuring');
    const items = panels.map(panel=>{
      const fixed = Number(panel.dataset.spanFixed) || 0;
      const wide = fixed >= 9 || Number((panel.className.match(/\bspan(\d+)\b/) || [])[1]) >= 9;
      const min = fixed || Math.max(4,Number(panel.dataset.spanMin) || 4,readableSpan(panel));
      const height = {}, fits = {};
      // Authored widths are exact, including widths outside the automatic templates.
      // Narrow tables and code keep their local scrolling instead of widening the panel.
      for (const span of fixed ? [fixed] : SPANS) {
        panel.style.width = px(span) + 'px';
        height[span] = Math.ceil(panel.getBoundingClientRect().height);
        fits[span] = fixed ? true : span >= min && !all('.table-scroll,.diff-scroll,pre',panel).some(element=>horizontalOverflow(element) > 1);
      }
      panel.style.width = '';
      return {panel,fixed,wide,height,fits,text:panel.dataset.measure === 'text'};
    });
    board.classList.remove('measuring');
    const width = board.clientWidth;
    const excess = (item,span) => item.text ? Math.max(0,px(span) - 720) / 720 * px(span) * item.height[span] * .6 : 0;
    // One section per column set: panels take the shortest column in source order, capped above
    // later panels to their left; full-width or unplaced panels close the section above them.
    function simulate(template, section, forced = []) {
      let line = 1, cursor = 0, waste = 0, wide = 0, prev;
      const placed = [], options = [], chosen = [];
      const columns = template.map((span,index)=>{
        const c = {span,line,index};
        line += span;
        return c;
      });
      const right = c => columns.slice(c.index + 1);
      function reset() {
        for (const c of columns) { c.next = 0; c.last = null; c.cap = Infinity; }
        prev = 0;
      }
      function close() {
        const first = placed[0];
        if (placed.length === 1 && !first.item.fixed && columns.length > 1
          && columns.some(c=>c.last === first)) {
          wide += excess(first.item,12) - excess(first.item,first.span);
          Object.assign(first,{line:1,span:12,height:first.item.height[12]});
          cursor += first.height + gap;
          reset();
          return;
        }
        const bottom = Math.max(...columns.map(c=>c.next)) - gap;
        if (bottom <= 0) return;
        for (const {span,next,last,cap} of columns) {
          waste += px(span) * (next ? bottom - (next - gap) : bottom * 1.6);
          if (last) last.height = cursor + Math.min(bottom,cap) - last.top;
        }
        cursor += bottom + gap;
        reset();
      }
      reset();
      for (const [index,item] of section.entries()) {
        const answer = item.panel.id === 'answer' && item === items[0];
        const choices = item.wide || columns.length === 1 ? []
          : columns.filter(({span,index})=>item.fits[span] && (!answer || index === 0));
        options.push(choices.length);
        if (!choices.length) {
          chosen.push(0);
          close();
          const span = item.fixed || 12, height = item.height[span];
          placed.push({item,line:1,span,top:cursor,height});
          wide += excess(item,span);
          cursor += height + gap;
          continue;
        }
        // Keep reading order: stay below earlier panels in columns to the right.
        const start = c => Math.max(c.next,prev,...right(c).map(o=>o.next));
        const bottom = c => start(c) + item.height[c.span];
        const c = choices[forced[index]] || choices.reduce((a,b)=>bottom(b) < bottom(a) - 1 ? b : a);
        chosen.push(choices.indexOf(c));
        if (placed.length === 1 && c.last && !placed[0].item.fixed) close();
        const {span,next,last,cap} = c, top = start(c), height = item.height[span];
        if (top > next) {
          waste += px(span) * (top - next) * (last ? 1 : 1.6);
          if (last) last.height = cursor + Math.min(top - gap,cap) - last.top;
        }
        const entry = {item,line:c.line,span,top:cursor + top,height};
        placed.push(entry);
        prev = top;
        c.next = top + height + gap;
        c.last = entry;
        c.cap = Infinity;
        for (const o of right(c)) if (o.last) o.cap = Math.min(o.cap,top - gap);
        wide += excess(item,span);
      }
      close();
      return {placed,options,chosen,height:cursor,cost:cursor * width + waste + wide};
    }
    // Greedy placement cannot see that a short fit now forces a hole later, so each panel's column is
    // chosen by completing the rest of the section greedily for every option and keeping the cheapest.
    function plan(template, section) {
      let best = simulate(template,section);
      for (let index = 0; index < section.length; index++) {
        const prefix = best.chosen.slice(0,index);
        for (let option = 0; option < best.options[index]; option++) {
          const trial = simulate(template,section,[...prefix,option]);
          if (trial.cost < best.cost - 1) best = trial;
        }
      }
      return best;
    }
    // Full-width panels split the page into sections; each section picks its own column lines.
    const templates = [[6,6],[5,7],[7,5],[4,8],[8,4],[4,4,4],[12]];
    const sections = items.reduce((list,item)=>{ if (item.wide || list.at(-1)?.[0]?.wide) list.push([item]); else list.at(-1).push(item); return list; },[[]]).filter(section=>section.length);
    let offset = 0;
    for (const section of sections) {
      const layout = templates.map(template=>plan(template,section)).reduce((a,b)=>b.cost < a.cost ? b : a);
      layout.placed.forEach(({item,line,span,top,height})=>{
        item.panel.style.gridColumn = `${line} / span ${span}`;
        item.panel.style.gridRow = `${Math.round(offset + top) + 1} / span ${Math.max(1,Math.round(height))}`;
      });
      offset += layout.height;
    }
    board.classList.add('measured');
  }
  // Phase rows that step down share one lane width, which leaves a wide empty strip beside each row.
  // In the preview each lane frame hugs its own nodes; the full Viewer keeps the native geometry.
  function fitLaneFrames(svg) {
    if (svg.closest('.bare-lanes')) return;
    const frames = all('rect[data-composition-frame-kind="lane"]',svg);
    if (frames.length < 2) return;
    const nodes = all('[data-node-id]',svg).map(node=>node.getBBox());
    frames.forEach(frame=>{
      const y = frame.y.baseVal.value, bottom = y + frame.height.baseVal.value, label = frame.nextElementSibling?.tagName === 'text' ? frame.nextElementSibling : null;
      const inside = nodes.filter(box=>box.y >= y && box.y + box.height <= bottom);
      if (!inside.length) return;
      const pad = 16, left = Math.min(...inside.map(box=>box.x)) - pad, right = Math.max(...inside.map(box=>box.x + box.width)) + pad;
      const width = Math.max(right - left, (label?.getComputedTextLength() || 0) + 28);
      frame.setAttribute('x',left); frame.setAttribute('width',width);
      label?.setAttribute('x',left + 14);
    });
  }
  // The legend and grid are hidden in the preview, so fit the viewBox to the drawing itself.
  function cropDiagramPreviews() {
    all('.diagram-preview>svg').forEach(svg=>{
      if (svg.dataset.cropped) return;
      fitLaneFrames(svg);
      let box; try { box = svg.getBBox(); } catch { return; }
      if (!box.width || !box.height) return;
      const pad = 6;
      svg.setAttribute('viewBox',[box.x - pad,box.y - pad,box.width + pad * 2,box.height + pad * 2].map(n=>Math.round(n)).join(' '));
      svg.parentElement.style.setProperty('--native-width',Math.round(box.width + pad * 2) + 'px');
      svg.dataset.cropped = 'true';
    });
  }
  // Edge labels are secondary to node text and may sit a little below the reading floor.
  const secondary = text => text.closest('[data-edge-id]') ? .7 : 1;
  function textFloor() {
    const bodySize = parseFloat(getComputedStyle(document.querySelector('.block-prose>p') || document.body).fontSize);
    return window.innerWidth >= 1440 ? Math.max(10,bodySize * .75) : 10;
  }
  // A fit notice that appears or goes away changes a panel's height after the board was planned,
  // so the board is planned again and the notices rechecked at the new widths.
  function ensureDiagramReadability() { if (fitDiagrams()) { layoutBoard(); fitDiagrams(); } }
  // The largest singular value of the 2×2 screen transform gives its greatest stretch.
  const screenStretch = ({a,b,c,d}) => (Math.hypot(a+d,b-c) + Math.hypot(a-d,b+c)) / 2;
  function fitDiagrams() {
    const minimumText = textFloor();
    let changed = false;
    // Only a diagram beside its steps stays in view; stacked above them, it would slide over them.
    all('.guided').forEach(guide=>guide.classList.toggle('beside',guide.firstElementChild.getBoundingClientRect().left >= guide.lastElementChild.getBoundingClientRect().right));
    all('.diagram-preview>svg').forEach(svg=>{
      // Measure the current available width, rather than retaining a wider viewport's floor.
      svg.style.minWidth = '0px';
      const sizes = all('text',svg).filter(text=>text.textContent.trim() && text.getBoundingClientRect().width > 0).map(text=>{
        const matrix = text.getScreenCTM();
        return matrix ? parseFloat(getComputedStyle(text).fontSize) * screenStretch(matrix) / secondary(text) : Infinity;
      });
      const smallest = Math.min(...sizes);
      const preview = svg.parentElement;
      const needed = svg.getBoundingClientRect().width * minimumText / smallest;
      const tooSmall = smallest > 0 && smallest < minimumText;
      const widened = tooSmall && needed <= preview.clientWidth;
      if (widened) preview.style.setProperty('--native-width',Math.ceil(needed / 1.25) + 'px');
      const insufficient = tooSmall && !widened;
      // On a phone, preserve the reading floor inside a local scroll surface.
      // Desktop keeps the complete-fit contract and its actionable fit warning.
      const scrolling = insufficient && window.innerWidth <= 760;
      if (scrolling) {
        svg.style.minWidth = Math.ceil(needed) + 'px';
        preview.tabIndex = 0;
      } else preview.removeAttribute('tabindex');
      if (insufficient && !scrolling) {
        preview.dataset.diagramRequiredWidth = String(Math.ceil(needed));
      } else delete preview.dataset.diagramRequiredWidth;
      preview.dataset.diagramFit = scrolling ? 'scroll' : insufficient ? 'insufficient' : 'fit';
      preview.dataset.diagramMinimumText = String(minimumText);
      const status = svg.closest('.block-diagram').querySelector('.diagram-fit-status');
      changed ||= status.hidden === insufficient;
      status.hidden = !insufficient;
      status.textContent = scrolling
        ? messages.diagramScroll
        : insufficient ? messages.diagramTooSmall : '';
    });
    return changed;
  }
  const preference = matchMedia('(prefers-color-scheme: dark)');
  let theme = 'auto';
  function applyTheme() {
    const effective = theme === 'auto' ? preference.matches ? 'dark' : 'light' : theme;
    root.dataset.theme = effective;
    all('[data-theme-choice]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.themeChoice === theme)));
    all('.diagram-preview').forEach(preview=>preview.dataset.theme = effective);
    for (const fn of themeListeners) fn();
  }
  all('[data-theme-choice]').forEach(button=>button.addEventListener('click',()=>{theme = button.dataset.themeChoice; applyTheme();}));
  preference.addEventListener?.('change',applyTheme);
  // Toolbar menus, not native selects, so they match the toolbar: arrow keys move, Escape or Tab
  // closes, and a click elsewhere closes.
  function toolMenu(container, pick, current = () => null) {
    const toggle = container.querySelector('[aria-haspopup]'), panel = container.querySelector('[role=menu]'), items = all('[role^=menuitem]',panel);
    const set = open => { panel.hidden = !open; expanded(toggle,open); if (open) (current() || items[0]).focus(); };
    toggle.addEventListener('click',()=>set(panel.hidden));
    items.forEach(item=>item.addEventListener('click',()=>{ set(false); toggle.focus(); pick(item); }));
    panel.addEventListener('keydown',event=>{
      const index = items.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
      else if (event.key === 'Escape' || event.key === 'Tab') { set(false); if (event.key === 'Escape') toggle.focus(); }
    });
    document.addEventListener('click',event=>{ if (!panel.hidden && !container.contains(event.target)) set(false); });
  }
  // The author picks a default style; a reader's own choice is kept for every explainer page.
  let exportingCount = 0, pendingRelayout = false;
  const relayout = () => {
    if (exportingCount) { pendingRelayout = true; return; }
    layoutBoard();
    ensureDiagramReadability();
  };
  const styleToggle = document.querySelector('[data-style-toggle]'), styleMenu = document.querySelector('.style-options');
  const styleItems = all('[data-style-choice]',styleMenu || document);
  const setStyle = (style, remember) => {
    if (!styleItems.some(item=>item.dataset.styleChoice === style)) return;
    root.dataset.style = style;
    styleItems.forEach(item=>item.setAttribute('aria-checked',String(item.dataset.styleChoice === style)));
    styleToggle.querySelector('[data-style-label]').textContent = words.styles[style];
    styleToggle.querySelector('.style-swatch').dataset.swatch = style;
    if (remember) { try { localStorage.setItem('archify-explainer-style',style); } catch {} requestAnimationFrame(relayout); }
  };
  try { const saved = localStorage.getItem('archify-explainer-style'); if (saved) setStyle(saved,false); } catch {}
  toolMenu(document.querySelector('.style-menu'),item=>setStyle(item.dataset.styleChoice,true),()=>styleItems.find(item=>item.getAttribute('aria-checked') === 'true'));
  const exportMenu = document.querySelector('.export-menu');
  if (exportMenu) toolMenu(exportMenu,item=>item.matches('[data-print]') ? window.print() : exportImageHandler?.(item.dataset.exportImage));
  const domEl = (tag,attrs = {},...kids) => {
    const node = document.createElement(tag);
    for (const [k,v] of Object.entries(attrs)) {
      if (v === true) node.setAttribute(k,'');
      else if (v !== false && v !== null && v !== undefined) node.setAttribute(k,String(v));
    }
    for (const kid of kids) if (kid !== false && kid !== null && kid !== undefined) node.append(kid);
    return node;
  };
  function button(label,attrs,click) {
    const element = domEl('button',{type:'button', ...attrs},label);
    element.onclick = click;
    return element;
  }
  const snippets = prepared.document?.panels.flatMap(panel => panel.blocks).filter(block => block.type === 'snippet') || [];
  all('[data-copy]').forEach(button=>{
    const id = button.closest('.block-snippet')?.id;
    const text = snippets.find(block => block.id === id)?.text ?? button.closest('figure').querySelector('pre code').textContent;
    button.addEventListener('click',()=>{
      copyText(text).then(()=>{button.textContent = words.copied;setTimeout(()=>{button.textContent = words.copy;},1600);},()=>notify(messages.snippetCopyFailed));
    });
  });
  // Checklist ticks are the reader's own progress; keep them per page and block across reloads.
  all('.checklist').forEach(list=>{
    const key = `archify-checklist:${root.dataset.artifact}:${list.closest('.block').id}`, boxes = all('input',list);
    let saved = []; try { saved = JSON.parse(localStorage.getItem(key) || '[]'); } catch {}
    boxes.forEach((box,index)=>{ box.checked = saved[index] === 1; box.addEventListener('change',()=>{ try { localStorage.setItem(key,JSON.stringify(boxes.map(b=>b.checked ? 1 : 0))); } catch {} }); });
  });
  // Native dialogs supply Escape, focus trapping and the accessible modal semantics.
  const printDetails = new Map();
  all('.diagram-semantics').forEach(details=>details.open = false);
  window.addEventListener('beforeprint',()=>all('.diagram-semantics').forEach(details=>{printDetails.set(details,details.open);details.open = true;}));
  window.addEventListener('afterprint',()=>{printDetails.forEach((open,details)=>details.open = open);printDetails.clear();});
  all('[data-feedback-menu]').forEach(menu=>{
    const summary = menu.querySelector('summary'), copyBtn = menu.querySelector('[data-copy-email]');
    let copyTimer;
    document.addEventListener('click',event=>{ if (menu.open && !menu.contains(event.target)) menu.open = false; });
    menu.addEventListener('keydown',event=>{
      if (event.key === 'Escape' && menu.open) { event.stopPropagation(); menu.open = false; focus(summary); }
    });
    if (copyBtn) {
      const label = copyBtn.querySelector('[data-copy-label]'), initialText = label?.textContent || '';
      copyBtn.addEventListener('click',async()=>{
        try { await copyText(copyBtn.dataset.copyEmail || '',true); } catch { return; }
        if (!label) return;
        label.textContent = words.copied;
        copyBtn.classList.add('is-copied');
        clearTimeout(copyTimer);
        copyTimer = setTimeout(()=>{ label.textContent = initialText; copyBtn.classList.remove('is-copied'); },1800);
      });
    }
  });
  const themeListeners = [];
  let exportImageHandler = null, walkingState = null;
  const viewerDialog = byId('diagram-dialog');
  const publicApi = {};
  window.ArchifyExplainer = publicApi;
  const ctx = {
    root, prepared, diagrams, words, messages, formatMessage, english, say, byId, all, focus, expanded,
    afterPaint, horizontalOverflow, showText, textNodes, hoverFocus, positionCard, notify, copyText,
    domEl, button, board, viewerDialog, relayout, publicApi,
    beginExport() { exportingCount++; },
    endExport() { if (!--exportingCount && pendingRelayout) { pendingRelayout = false; relayout(); } },
    onThemeChange(fn) { themeListeners.push(fn); },
    setExportImage(fn) { exportImageHandler = fn; },
    getWalking() { return walkingState; },
    setWalking(state) { walkingState = state; },
  };
  const expectedChunks = typeof ARCHIFY_READER_CHUNKS === 'object' && Array.isArray(ARCHIFY_READER_CHUNKS) ? ARCHIFY_READER_CHUNKS : [];
  const pendingChunks = new Set(expectedChunks);
  const registeredChunks = new Map();
  const bootOrder = ['export', 'viewer', 'walks', 'follow-ups', 'sources'];
  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    delete window.__archifyRegisterChunk;
    root.classList.add('js');
    applyTheme();
    cropDiagramPreviews();
    for (const name of bootOrder) registeredChunks.get(name)?.(ctx);
    for (const [name, fn] of registeredChunks) if (!bootOrder.includes(name)) fn(ctx);
    layoutBoard();
    Promise.resolve(document.fonts?.ready).then(()=>afterPaint(relayout));
    let resizeFrame;
    window.addEventListener('resize',()=>{cancelAnimationFrame(resizeFrame);resizeFrame = requestAnimationFrame(relayout);});
  }
  window.__archifyRegisterChunk = (name, init) => {
    registeredChunks.set(name, init);
    pendingChunks.delete(name);
    if (!pendingChunks.size) boot();
  };
  if (!pendingChunks.size) boot();
})();
