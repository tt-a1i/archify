(() => {
  'use strict';
  const root = document.documentElement;
  const read = id => JSON.parse(document.getElementById(id).textContent);
  const prepared = read('archify-explainer-prepared');
  const diagrams = prepared.preparedDiagrams.diagrams || prepared.preparedDiagrams;
  const words = read('explainer-reader-words');
  const english = !root.lang.startsWith('zh');
  const say = (en,zh) => english ? en : zh;
  const byId = id => document.getElementById(id);
  const all = (selector, within = document) => Array.from(within.querySelectorAll(selector));
  let toastTimer;
  function notify(text) { const toast=byId('toast');toast.textContent=text;toast.classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('visible'),3000); }
  // Call during user activation; async also routes unavailable APIs and synchronous throws to failure handlers.
  async function copyText(text) { await navigator.clipboard.writeText(text); }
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
        fits[span] = fixed ? true : span >= min && !all('.table-scroll,.diff-scroll,pre',panel).some(element=>element.scrollWidth > element.clientWidth + 1);
      }
      panel.style.width = '';
      return {panel,fixed,wide,height,fits,text:panel.dataset.measure === 'text'};
    });
    board.classList.remove('measuring');
    const width = board.clientWidth;
    const excess = (item,span) => item.text ? Math.max(0,px(span) - 720) / 720 * px(span) * item.height[span] * .6 : 0;
    // One set of column lines per section. Panels fill the shortest fitting column in source
    // order; a panel that fits no column closes the section above it and uses its authored width,
    // or the full width when automatic. The
    // last panel of every column stretches to the section bottom, so column edges and bottoms align.
    function simulate(template, section, forced = []) {
      const lines = template.reduce((acc,span)=>[...acc,acc[acc.length - 1] + span],[1]);
      const placed = [], options = [], chosen = [];
      let cursor = 0, waste = 0, wide = 0, heights, last, previous;
      const open = () => { heights = template.map(()=>0); last = template.map(()=>null); previous = {top:0,c:-1,height:0}; };
      // heights[c] is the offset of the next panel in column c, so it includes one trailing gap.
      const close = () => {
        // A conclusion alone in its section takes the full width rather than leaving blank columns beside it.
        const alone = last.filter(Boolean);
        if (alone.length === 1 && !alone[0].item.fixed && alone[0] === placed[0] && placed.length === 1 && template.length > 1) {
          Object.assign(alone[0],{line:1,span:12,height:alone[0].item.height[12]});
          cursor += alone[0].height + gap;
          open();
          return;
        }
        const bottom = Math.max(...heights) - gap;
        if (bottom <= 0) return;
        template.forEach((span,c)=>{
          waste += px(span) * (heights[c] ? bottom - (heights[c] - gap) : bottom * 1.6);
          if (last[c]) last[c].height = cursor + bottom - last[c].top;
        });
        cursor += bottom + gap;
        open();
      };
      open();
      for (const [index,item] of section.entries()) {
        const answer = item.panel.id === 'answer' && item === items[0];
        const choices = template.map((span,c)=>({c,span})).filter(({c,span})=>template.length > 1 && !item.wide && item.fits[span] && (!answer || c === 0));
        options.push(choices.length);
        if (!choices.length) {
          chosen.push(0);
          close();
          const span = item.fixed || 12;
          placed.push({item,line:1,span,top:cursor,height:item.height[span]});
          wide += excess(item,span);
          cursor += item.height[span] + gap;
          continue;
        }
        // Reading order is top to bottom, then left to right: a panel never starts above the previous
        // one, and starts clearly lower when placed to its left. The panel above it stretches to close the gap.
        const start = c => Math.max(heights[c], c < previous.c ? previous.top + Math.min(160, previous.height / 2) : previous.top);
        const bottom = ({c,span}) => start(c) + item.height[span];
        const selected = choices[forced[index]] || choices.reduce((a,b)=>bottom(b) < bottom(a) - 1 ? b : a), {c,span} = selected;
        chosen.push(choices.indexOf(selected));
        const top = start(c);
        // A gap with no panel above it to stretch is a visible hole, which reads worse than room inside a card.
        if (top > heights[c]) { waste += px(span) * (top - heights[c]) * (last[c] ? 1 : 1.6); if (last[c]) last[c].height += top - heights[c]; }
        const entry = {item,line:lines[c],span,top:cursor + top,height:item.height[span]};
        placed.push(entry);
        previous = {top,c,height:item.height[span]};
        heights[c] = top + item.height[span] + gap;
        last[c] = entry;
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
  function fitDiagrams() {
    const minimumText = textFloor();
    let changed = false;
    // Only a diagram beside its steps stays in view; stacked above them, it would slide over them.
    all('.guided').forEach(guide=>guide.classList.toggle('beside',guide.firstElementChild.getBoundingClientRect().left >= guide.lastElementChild.getBoundingClientRect().right));
    all('.diagram-preview>svg').forEach(svg=>{
      // Measure the current available width, rather than retaining a wider viewport's floor.
      svg.style.minWidth = '0px';
      const sizes = all('text',svg).filter(text=>text.textContent.trim() && text.getBoundingClientRect().width > 0).map(text=>{const matrix = text.getScreenCTM();return matrix ? parseFloat(getComputedStyle(text).fontSize) / secondary(text) * (()=>{const trace=matrix.a**2+matrix.b**2+matrix.c**2+matrix.d**2;const determinant=matrix.a*matrix.d-matrix.b*matrix.c;return Math.sqrt(Math.max(0,(trace-Math.sqrt(Math.max(0,trace**2-4*determinant**2)))/2));})() : Infinity;});
      const smallest = Math.min(...sizes);
      const preview = svg.parentElement;
      const needed = svg.getBoundingClientRect().width * minimumText / smallest;
      const widened = smallest > 0 && smallest < minimumText && needed <= preview.clientWidth;
      if (widened) preview.style.setProperty('--native-width',Math.ceil(needed / 1.25) + 'px');
      const insufficient = smallest > 0 && smallest < minimumText && !widened;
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
        ? say('Scroll the diagram sideways, or focus it and use the arrow keys. Open the interactive view for the full diagram.','左右滑动查看图表；也可聚焦图框后按方向键。打开交互图可查看全图。')
        : insufficient ? say('This diagram cannot fit this page width with readable text. Open the interactive view to inspect it.','此图在当前页宽下放不下且文字会太小，请打开交互图查看。') : '';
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
    if (viewer?.ready) sendViewer();
  }
  all('[data-theme-choice]').forEach(button=>button.addEventListener('click',()=>{theme = button.dataset.themeChoice; applyTheme();}));
  preference.addEventListener?.('change',applyTheme);
  // Toolbar menus, not native selects, so they match the toolbar: arrow keys move, Escape or Tab
  // closes, and a click elsewhere closes.
  function toolMenu(container, pick, current = () => null) {
    const toggle = container.querySelector('[aria-haspopup]'), panel = container.querySelector('[role=menu]'), items = all('[role^=menuitem]',panel);
    const set = open => { panel.hidden = !open; toggle.setAttribute('aria-expanded',String(open)); if (open) (current() || items[0]).focus(); };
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
  toolMenu(document.querySelector('.export-menu'),item=>item.matches('[data-print]') ? window.print() : exportImage(item.dataset.exportImage));
  // Long image: keep complete tables and code in a static image, at up to twice the pixel
  // density. Controls, dialogs and walk-through bars are left out. Browsers that refuse to export a
  // foreignObject canvas (Safari) get a notice pointing to Print / PDF.
  async function pageImage(format = 'png') {
    exportingCount++;
    try {
    const shell = document.querySelector('.shell'), liveWidth = document.documentElement.clientWidth;
    const origDocUrlNoHash = (document.URL || location.href || '').split('#')[0];
    const origBaseUri = document.baseURI || document.URL || location.href || '';
    const hasExplicitBaseHref = Boolean(document.querySelector('base[href]'));
    const allDeep = (selector,within = document) => {
      const out = [], roots = within.shadowRoot ? [within,within.shadowRoot] : [within];
      while (roots.length) {
        const cur = roots.pop();
        for (const el of cur.querySelectorAll(selector)) out.push(el);
        for (const el of cur.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
      }
      return out;
    };
    const flatParent = el => {
      if (el.assignedSlot) return el.assignedSlot;
      const p = el.parentElement;
      if (p) return p.shadowRoot ? null : p;
      return el.getRootNode()?.host || null;
    };
    const maxOverflow = tables => {
      let max = 0;
      for (const table of tables) {
        const delta = table.scrollWidth - table.clientWidth;
        if (delta > max) max = delta;
      }
      return max;
    };
    const expandingTables = new Set();
    for (const scroller of allDeep('.table-scroll',shell)) {
      if (scroller.scrollWidth > scroller.clientWidth) expandingTables.add(scroller);
    }
    for (const tbl of allDeep('table',shell)) {
      const chain = [];
      let cur = tbl, excluded = false;
      while (cur && cur !== shell) {
        if (cur.nodeType === 1) {
          if (cur.localName === 'pre' || cur.classList.contains('diff-scroll') || cur.classList.contains('source-card') || cur.classList.contains('diagram-preview')) {
            excluded = true;
            break;
          }
          chain.push(cur);
        }
        cur = flatParent(cur);
      }
      if (excluded || cur !== shell) continue;
      for (const anc of chain) {
        if (anc.classList.contains('table-scroll')) {
          if (anc.scrollWidth > anc.clientWidth) expandingTables.add(anc);
        } else {
          const ox = getComputedStyle(anc).overflowX;
          if ((ox === 'auto' || ox === 'scroll') && anc.scrollWidth > anc.clientWidth + 1) expandingTables.add(anc);
        }
      }
    }
    let width = liveWidth + Math.ceil(maxOverflow(expandingTables));
    let height = Math.ceil(shell.getBoundingClientRect().height + 48);
    const wrappingCode = new Set(allDeep('pre',shell).filter(pre=>pre.scrollWidth > pre.clientWidth + 1));
    const wrappingDiff = new Set(allDeep('.diff-scroll').filter(diff=>diff.scrollWidth > diff.clientWidth + 1));
    const wrappingAncestors = new Set(), tableAncestors = new Set();
    for (const set of [wrappingCode,wrappingDiff]) {
      for (const item of set) {
        let cur = flatParent(item);
        while (cur && cur !== shell) {
          wrappingAncestors.add(cur);
          cur = flatParent(cur);
        }
      }
    }
    for (const item of expandingTables) {
      let cur = flatParent(item);
      while (cur && cur !== shell && !cur.classList?.contains('panel-body') && !cur.classList?.contains('panel') && !cur.classList?.contains('board')) {
        tableAncestors.add(cur);
        cur = flatParent(cur);
      }
    }
    const applyWrapStyles = (node,copy,inWrap = false) => {
      if (expandingTables.has(node)) {
        copy.setAttribute('data-export-table-scroll','');
        copy.style.setProperty('width','auto','important');
        copy.style.setProperty('inline-size','auto','important');
        copy.style.setProperty('max-width','none','important');
        copy.style.setProperty('max-inline-size','none','important');
        copy.style.setProperty('flex-basis','auto','important');
        copy.style.setProperty('overflow-x','auto','important');
        copy.style.setProperty('overflow-y','visible','important');
        copy.style.setProperty('height','auto','important');
        copy.style.setProperty('block-size','auto','important');
        copy.style.setProperty('max-height','none','important');
        copy.style.setProperty('max-block-size','none','important');
      }
      if (tableAncestors.has(node)) {
        copy.style.setProperty('width','auto','important');
        copy.style.setProperty('inline-size','auto','important');
        copy.style.setProperty('max-width','none','important');
        copy.style.setProperty('max-inline-size','none','important');
        copy.style.setProperty('flex-basis','auto','important');
        copy.style.setProperty('overflow-x','visible','important');
        copy.style.setProperty('overflow-y','visible','important');
        copy.style.setProperty('height','auto','important');
        copy.style.setProperty('block-size','auto','important');
        copy.style.setProperty('max-height','none','important');
        copy.style.setProperty('max-block-size','none','important');
      }
      if (wrappingCode.has(node)) {
        copy.classList.add('export-code');
        copy.style.setProperty('overflow','visible','important');
        copy.style.setProperty('overflow-x','visible','important');
        copy.style.setProperty('overflow-y','visible','important');
        copy.style.setProperty('white-space','pre-wrap','important');
        copy.style.setProperty('overflow-wrap','anywhere','important');
        copy.style.setProperty('height','auto','important');
        copy.style.setProperty('block-size','auto','important');
      }
      if (wrappingDiff.has(node)) {
        copy.classList.add('export-diff');
        copy.style.setProperty('overflow','visible','important');
        copy.style.setProperty('overflow-x','visible','important');
        copy.style.setProperty('overflow-y','visible','important');
        copy.style.setProperty('height','auto','important');
        copy.style.setProperty('block-size','auto','important');
      }
      if (wrappingAncestors.has(node)) {
        copy.style.setProperty('height','auto','important');
        copy.style.setProperty('block-size','auto','important');
        copy.style.setProperty('max-height','none','important');
        copy.style.setProperty('max-block-size','none','important');
        copy.style.setProperty('overflow-y','visible','important');
      }
      if (inWrap) {
        copy.style.setProperty('white-space','pre-wrap','important');
        copy.style.setProperty('overflow-wrap','anywhere','important');
        if (node.localName === 'code') {
          copy.style.setProperty('height','auto','important');
          copy.style.setProperty('block-size','auto','important');
        }
      }
    };
    const liveHeight = window.innerHeight || document.documentElement.clientHeight || 900;
    const liveShellWidth = shell.getBoundingClientRect().width;
    const omitLightControls = new Set(all(ARCHIFY_EXPORT_CONTRACT.omitSelector,root));
    if (board && (wrappingCode.size || wrappingDiff.size || width > liveWidth)) {
      for (const spacer of all(':scope>.board-spacer',board)) omitLightControls.add(spacer);
    }
    const lightHighlights = new Set(all('.reader-highlight'));
    const lightFocusing = new Set(all('.focusing'));
    const lightPreviewSvgs = new Set(all('.diagram-preview>svg'));
    const noPseudoVoidHtml = new Set(['area','base','br','col','embed','img','link','meta','source','track','wbr']);
    const nonVisualHtml = new Set(['head','title','meta','link','script','style','template']);
    const svgAutoSkip = new Set(['width','height','inline-size','block-size','min-width','min-height','max-width','max-height','min-inline-size','min-block-size','max-inline-size','max-block-size']);
    const svgUseOwnGeomProps = new Set(['x','y','cx','cy','r','rx','ry','d','width','height','inline-size','block-size','min-width','min-height','max-width','max-height','min-inline-size','min-block-size','max-inline-size','max-block-size','transform','transform-origin','perspective-origin','display','opacity','overflow','overflow-x','overflow-y','overflow-clip-margin','clip','clip-path','mask','filter']);
    const decodeCssEscape = (str,pos) => {
      if (pos >= str.length) return ['\ufffd',pos];
      const hex = str.slice(pos,pos + 6).match(/^[0-9a-fA-F]+/);
      if (hex) {
        let next = pos + hex[0].length;
        if (str[next] === '\r' && str[next + 1] === '\n') next += 2;
        else if (next < str.length && /[ \t\n\f\r]/.test(str[next])) next += 1;
        const cp = parseInt(hex[0],16);
        return [cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) ? '\ufffd' : String.fromCodePoint(cp),next];
      }
      return [str[pos],pos + 1];
    };
    const stripCommentsAndUnescapeCss = raw => {
      let out = '';
      for (let i = 0; i < raw.length;) {
        const ch = raw[i];
        if (ch === '/' && raw[i + 1] === '*') {
          const ce = raw.indexOf('*/',i + 2);
          out += ' ';
          i = ce < 0 ? raw.length : ce + 2;
        } else if (ch === '\\') {
          if (raw[i + 1] === '\r' && raw[i + 2] === '\n') i += 3;
          else if (i + 1 < raw.length && /[\n\r\f]/.test(raw[i + 1])) i += 2;
          else { const [dec,next] = decodeCssEscape(raw,i + 1); out += dec; i = next; }
        } else {
          out += ch;
          i++;
        }
      }
      return out;
    };
    const rewriteScriptingMedia = mediaStr => {
      if (!mediaStr || (!/scripting/i.test(mediaStr) && !mediaStr.includes('\\') && !mediaStr.includes('/*'))) return mediaStr;
      let out = '', cursor = 0, quote = '';
      const openStack = [];
      for (let i = 0; i < mediaStr.length; i++) {
        const ch = mediaStr[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = '';
          continue;
        }
        if (ch === '/' && mediaStr[i + 1] === '*') {
          const ce = mediaStr.indexOf('*/',i + 2);
          if (ce < 0) break;
          i = ce + 1;
          continue;
        }
        if (ch === '\\') { i++; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === '(') {
          openStack.push({idx:i,hasChild:false});
          if (openStack.length > 1) openStack[openStack.length - 2].hasChild = true;
        } else if (ch === ')' && openStack.length) {
          const top = openStack.pop();
          if (!top.hasChild) {
            const prev = top.idx > 0 ? mediaStr[top.idx - 1] : '';
            if (!/[A-Za-z0-9_-]/.test(prev)) {
              const decodedInner = stripCommentsAndUnescapeCss(mediaStr.slice(top.idx + 1,i));
              if (/^\s*scripting(?:\s*:\s*[a-z-]+)?\s*$/i.test(decodedInner)) {
                const rawGroup = mediaStr.slice(top.idx,i + 1);
                out += mediaStr.slice(cursor,top.idx) + (window.matchMedia?.(rawGroup)?.matches ? '(min-width: 0px)' : '(max-width: -1px)');
                cursor = i + 1;
              }
            }
          }
        }
      }
      return cursor ? out + mediaStr.slice(cursor) : mediaStr;
    };
    const serializeRuleForExport = (rule,seenSheets = new Set()) => {
      const txt = rule.cssText || '';
      if (rule.styleSheet) {
        if (seenSheets.has(rule.styleSheet)) return '';
        let subRules = null;
        try { subRules = rule.styleSheet.cssRules; } catch {}
        if (!subRules) return rewriteScriptingMedia(txt);
        const nextSeen = new Set(seenSheets);
        nextSeen.add(rule.styleSheet);
        let inner = '';
        for (let i = 0; i < subRules.length; i++) inner += serializeRuleForExport(subRules[i],nextSeen) + '\n';
        if (rule.layerName !== null && rule.layerName !== undefined) inner = `@layer${rule.layerName ? ` ${rule.layerName}` : ''}{${inner}}`;
        if (typeof rule.supportsText === 'string' && rule.supportsText.trim()) inner = `@supports (${rule.supportsText}){${inner}}`;
        if (rule.media?.mediaText?.trim()) inner = `@media ${rewriteScriptingMedia(rule.media.mediaText)}{${inner}}`;
        return inner;
      }
      if (!/\bscripting\b/i.test(txt) && !/@import\b/i.test(txt)) return txt;
      if (rule.media && rule.cssRules) {
        let inner = '';
        for (let i = 0; i < rule.cssRules.length; i++) inner += serializeRuleForExport(rule.cssRules[i],seenSheets) + '\n';
        return `@media ${rewriteScriptingMedia(rule.media.mediaText)}{${inner}}`;
      }
      if (rule.cssRules && rule.cssRules.length) {
        const brace = txt.indexOf('{');
        if (brace > 0) {
          let inner = '';
          for (let i = 0; i < rule.cssRules.length; i++) inner += serializeRuleForExport(rule.cssRules[i],seenSheets) + '\n';
          if (rule.selectorText) {
            const decls = rule.style?.cssText ? rule.style.cssText + ';' : '';
            return `${rule.selectorText}{${decls}${inner}}`;
          }
          return `${txt.slice(0,brace)}{${inner}}`;
        }
      }
      return txt;
    };
    const serializeSheetRules = sheet => {
      let css = '';
      try { for (let i = 0; i < sheet.cssRules.length; i++) css += serializeRuleForExport(sheet.cssRules[i]) + '\n'; } catch {}
      return css;
    };
    const readStyleElementCss = st => {
      if (st.sheet) {
        try {
          const rules = st.sheet.cssRules;
          let css = '';
          for (let i = 0; i < rules.length; i++) css += serializeRuleForExport(rules[i]) + '\n';
          return css;
        } catch {}
      }
      return rewriteScriptingMedia(st.textContent || '');
    };
    const syncMediaAttr = el => {
      if (el.hasAttribute?.('media')) el.setAttribute('media',rewriteScriptingMedia(el.getAttribute('media') || ''));
    };
    const cloneStyleNode = (st,targetDoc) => {
      const copy = targetDoc.importNode(st,false);
      copy.removeAttribute('title');
      syncMediaAttr(copy);
      copy.textContent = readStyleElementCss(st);
      return copy;
    };
    const hasRelToken = (rel,tok) => {
      if (!rel) return false;
      for (const part of String(rel).split(/[ \t\n\f\r]+/)) {
        if (part && part.replace(/[A-Z]/g,c=>String.fromCharCode(c.charCodeAt(0) + 32)) === tok) return true;
      }
      return false;
    };
    const canMergeSheetCss = cssText => !/@(?:import|namespace)\b|@scope\s*\{/i.test(cssText || '');
    const extractStylesheetLinkCss = lnk => {
      if (!lnk.sheet) return null;
      try {
        const rules = lnk.sheet.cssRules;
        if (!rules) return null;
        let rawCss = '';
        for (let i = 0; i < rules.length; i++) rawCss += serializeRuleForExport(rules[i]) + '\n';
        const m = (lnk.getAttribute('media') || '').trim();
        const rwMedia = m && m.toLowerCase() !== 'all' ? rewriteScriptingMedia(m) : '';
        return {rawCss,rwMedia,canMerge:canMergeSheetCss(rawCss)};
      } catch {
        return null;
      }
    };
    const cloneInertStylesheetLink = (lnk,targetDoc,ext) => {
      const copy = targetDoc.importNode(lnk,false);
      if (ext !== null || !lnk.sheet) {
        copy.setAttribute('href','data:text/css,');
        copy.removeAttribute('integrity');
        copy.removeAttribute('crossorigin');
        return copy;
      }
      copy.removeAttribute('title');
      if (hasRelToken(copy.getAttribute('rel'),'alternate')) copy.setAttribute('rel','stylesheet');
      syncMediaAttr(copy);
      return copy;
    };
    const recordClonedStyleEntry = (scopeStyles,scopeObj,parent,liveNode,copy) => {
      let entries = scopeStyles.get(scopeObj);
      if (!entries) { entries = []; scopeStyles.set(scopeObj,entries); }
      const mediaAttr = (copy.getAttribute('media') || '').trim();
      const typeAttr = (copy.getAttribute('type') || '').trim().toLowerCase();
      const inRoot = scopeObj?.host ? parent === scopeObj : parent?.localName === 'head';
      const canMerge = Boolean(inRoot && liveNode.sheet && (!mediaAttr || mediaAttr.toLowerCase() === 'all') && (!typeAttr || typeAttr === 'text/css') && canMergeSheetCss(copy.textContent));
      entries.push({kind:'style',copy,canMerge});
    };
    const recordExtractedLinkCss = (scopeStyles,scopeObj,ext,linked) => {
      if (!ext || !ext.rawCss.trim()) return;
      let entries = scopeStyles.get(scopeObj);
      if (!entries) { entries = []; scopeStyles.set(scopeObj,entries); }
      const css = ext.canMerge && ext.rwMedia ? `@media ${ext.rwMedia}{${ext.rawCss}}` : ext.rawCss;
      entries.push({kind:'linkCss',css,rawCss:ext.rawCss,rwMedia:ext.rwMedia,canMerge:ext.canMerge,linked});
    };
    const flushScopeStyleEntries = (scopeStyles,topEl,targetDoc,targetWin) => {
      const docAdoptedSheets = [];
      for (const [scopeObj,rawEntries] of scopeStyles) {
        if (!rawEntries.some(e=>e.kind === 'linkCss')) continue;
        const afterPrev = [];
        for (const e of rawEntries) {
          const prev = afterPrev.length ? afterPrev[afterPrev.length - 1] : null;
          if (e.kind === 'linkCss' && e.canMerge && prev?.kind === 'style' && prev.canMerge) {
            prev.copy.textContent += `\n${e.css}`;
          } else if (e.kind === 'linkCss' && e.canMerge && prev?.kind === 'linkCss' && prev.canMerge) {
            prev.css += `\n${e.css}`;
            prev.linked = e.linked;
          } else {
            afterPrev.push({...e});
          }
        }
        const entries = [];
        for (let i = 0; i < afterPrev.length; i++) {
          const cur = afterPrev[i], next = afterPrev[i + 1];
          if (cur.kind === 'linkCss' && cur.canMerge && next?.kind === 'style' && next.canMerge) {
            next.copy.textContent = `${cur.css}\n${next.copy.textContent}`;
          } else {
            entries.push(cur);
          }
        }
        if (!entries.some(e=>e.kind === 'linkCss')) continue;
        const isSr = Boolean(scopeObj?.host);
        if (!entries.some(e=>e.kind === 'style') && targetWin?.CSSStyleSheet && entries.every(e=>!/@import\b/i.test(e.rawCss))) {
          const built = entries.map(e=>({css:e.canMerge ? e.css : e.rawCss,media:e.canMerge ? '' : e.rwMedia}));
          if (isSr) {
            const sheets = built.map(b=>{
              const s = new targetWin.CSSStyleSheet(b.media ? {media:b.media} : {});
              s.replaceSync(b.css.includes('#') ? rewriteCssUrls(b.css,null) : b.css);
              return s;
            });
            scopeObj.adoptedStyleSheets = [...sheets,...(scopeObj.adoptedStyleSheets || [])];
          } else {
            for (const b of built) docAdoptedSheets.push(b);
          }
          continue;
        }
        for (const e of entries) {
          if (e.kind !== 'linkCss') continue;
          const carrier = targetDoc.createElement('style');
          if (!e.canMerge && e.rwMedia) carrier.setAttribute('media',e.rwMedia);
          if (e.linked?.hasAttribute?.('slot')) carrier.setAttribute('slot',e.linked.getAttribute('slot') || '');
          carrier.textContent = e.canMerge ? e.css : e.rawCss;
          if (e.linked?.parentNode) e.linked.after(carrier);
          else (isSr ? scopeObj : (topEl.querySelector('head') || topEl)).append(carrier);
        }
      }
      return docAdoptedSheets;
    };
    // Resolve once per document in this export, including its staging documents.
    const preferredTitles = new WeakMap();
    const preferredStyleTitle = doc => {
      if (preferredTitles.has(doc)) return preferredTitles.get(doc);
      let title = null;
      for (const node of doc.querySelectorAll('meta[http-equiv],style[title],link[title]')) {
        const html = node.namespaceURI === 'http://www.w3.org/1999/xhtml';
        if (html && node.localName === 'meta') {
          if (node.httpEquiv.toLowerCase() === 'default-style' && node.content) title = node.content;
        } else if (title === null && node.sheet && !node.disabled && !node.sheet.disabled) {
          const style = node.localName === 'style' && (html || node.namespaceURI === 'http://www.w3.org/2000/svg');
          const rel = node.getAttribute('rel');
          if (style || (html && node.localName === 'link' && hasRelToken(rel,'stylesheet') && !hasRelToken(rel,'alternate'))) {
            title = node.getAttribute('title') || null;
          }
        }
      }
      preferredTitles.set(doc,title);
      return title;
    };
    const isDisabledStyleNode = el => {
      const tag = el.localName;
      const rel = tag === 'link' ? (el.getAttribute('rel') || '') : '';
      const isLinkSheet = tag === 'link' && el.namespaceURI === 'http://www.w3.org/1999/xhtml' && hasRelToken(rel,'stylesheet');
      if (tag !== 'style' && !isLinkSheet) return false;
      if (el.disabled || el.sheet?.disabled) return true;
      const isAlt = isLinkSheet && hasRelToken(rel,'alternate');
      const title = el.getAttribute('title') || '';
      if (isAlt && (!title || !el.sheet)) return true;
      const rootNode = el.getRootNode?.();
      if (rootNode?.nodeType === 9 && title) {
        const selSet = rootNode.selectedStyleSheetSet;
        if (typeof selSet === 'string') return selSet !== title;
        const preferred = preferredStyleTitle(rootNode);
        return (isAlt || preferred !== null) && preferred !== title;
      } else if (isAlt) {
        return true;
      }
      return false;
    };
    const isNonExportedScriptNode = el => el.localName === 'script' || (el.localName === 'noscript' && el.namespaceURI === 'http://www.w3.org/1999/xhtml');
    const syncFormControlState = (node,copy,htmlTag) => {
      if (htmlTag === 'input') {
        const inType = (node.type || '').toLowerCase();
        if (typeof node.checked === 'boolean') {
          copy.checked = node.checked;
          if (node.checked) copy.setAttribute('checked','');
          else copy.removeAttribute('checked');
        }
        if (node.indeterminate) copy.indeterminate = true;
        if (typeof node.value === 'string' && inType !== 'file' && inType !== 'checkbox' && inType !== 'radio' && inType !== 'image') {
          if ((inType === 'submit' || inType === 'reset' || inType === 'button') && !node.hasAttribute('value') && node.value === '') {
            copy.removeAttribute('value');
          } else {
            copy.value = node.value;
            copy.setAttribute('value',node.value);
          }
        }
      } else if (htmlTag === 'textarea' && typeof node.value === 'string') {
        copy.textContent = node.value;
        copy.value = node.value;
      } else if (htmlTag === 'option' && typeof node.selected === 'boolean') {
        if (node.selected) copy.setAttribute('selected','');
        else copy.removeAttribute('selected');
        copy.selected = node.selected;
      }
    };
    const copyAdoptedSheets = (sourceScope,targetScope,targetWin) => {
      const sheets = sourceScope?.adoptedStyleSheets;
      if (!sheets?.length || !targetWin?.CSSStyleSheet) return;
      const copied = [];
      for (const sheet of sheets) {
        const mediaText = rewriteScriptingMedia(sheet.media?.mediaText || '');
        const opts = {disabled:Boolean(sheet.disabled)};
        if (mediaText) opts.media = mediaText;
        const next = new targetWin.CSSStyleSheet(opts);
        next.replaceSync(serializeSheetRules(sheet));
        if (sheet.disabled) next.disabled = true;
        copied.push(next);
      }
      if (copied.length) targetScope.adoptedStyleSheets = [...(targetScope.adoptedStyleSheets || []),...copied];
    };
    const sheetAppliesIn = (sheet,win) => !sheet.disabled && !(sheet.ownerNode && isDisabledStyleNode(sheet.ownerNode)) && (!sheet.media?.mediaText?.trim() || Boolean(win.matchMedia?.(rewriteScriptingMedia(sheet.media.mediaText))?.matches));
    const sheetMayApplyOnExport = s => !s.disabled && s.cssRules?.length > 0 && !/^\s*(?:only\s+)?print\s*$/i.test(s.media?.mediaText || '');
    const isExportedAnim = anim => {
      if (typeof anim.transitionProperty === 'string') return false;
      let cur = anim.effect?.target;
      if (!cur) return false;
      for (; cur && cur !== root; cur = flatParent(cur)) {
        if (omitLightControls.has(cur)) return false;
      }
      return true;
    };
    let hasOpenShadow = Boolean(document.adoptedStyleSheets?.some(sheetMayApplyOnExport)) || Boolean((document.getAnimations?.() || []).some(isExportedAnim));
    if (!hasOpenShadow) {
      for (const q = [root]; q.length;) {
        const cur = q.pop();
        if (omitLightControls.has(cur) || isNonExportedScriptNode(cur)) continue;
        if (cur.shadowRoot || (cur.localName === 'input' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml' && (cur.type || '').toLowerCase() === 'checkbox' && cur.indeterminate && getComputedStyle(cur).display !== 'none')) {
          hasOpenShadow = true;
          break;
        }
        for (const ch of cur.children) q.push(ch);
      }
    }
    let shadowNonce = 0, cssVarNames = [];
    if (hasOpenShadow) {
      const usedIds = new Set(all('[id]').map(el=>el.id));
      const styleTexts = allDeep('style',root).map(readStyleElementCss);
      for (const lnk of allDeep('link[rel]',root)) {
        if (lnk.namespaceURI === 'http://www.w3.org/1999/xhtml' && hasRelToken(lnk.getAttribute('rel'),'stylesheet') && !isDisabledStyleNode(lnk) && lnk.sheet) {
          styleTexts.push(serializeSheetRules(lnk.sheet));
        }
      }
      if (document.adoptedStyleSheets?.length) {
        for (const s of document.adoptedStyleSheets) styleTexts.push(serializeSheetRules(s));
      }
      for (const el of allDeep('*',root)) {
        if (el.shadowRoot?.adoptedStyleSheets?.length) {
          for (const s of el.shadowRoot.adoptedStyleSheets) styleTexts.push(serializeSheetRules(s));
        }
      }
      const varSet = new Set(), varRe = /--(?:\\[0-9a-fA-F]{1,6}\s?|\\.|[-A-Za-z0-9_\u0080-\uffff])+/g;
      for (const txt of styleTexts) { const ms = txt.match(varRe); if (ms) for (const v of ms) varSet.add(v); }
      for (const el of allDeep('[style*="--"]',root)) {
        const ms = (el.getAttribute('style') || '').match(varRe);
        if (ms) for (const v of ms) varSet.add(v);
      }
      cssVarNames = [...varSet];
      const hasUsedToken = token => {
        for (const id of usedIds) if (id.startsWith(token)) return true;
        for (const v of cssVarNames) if (v.includes(token)) return true;
        for (const txt of styleTexts) if (txt.includes(token)) return true;
        return allDeep(`[data-${token}]`,root).length > 0;
      };
      while (hasUsedToken(`archify-sr${shadowNonce}-`) || hasUsedToken(`archify-ui${shadowNonce}-`) || hasUsedToken(`archify-rg${shadowNonce}-`) || hasUsedToken(`archify-cs${shadowNonce}`) || hasUsedToken(`archify-cp${shadowNonce}`) || hasUsedToken(`archify-sc${shadowNonce}`) || hasUsedToken(`archify-cv${shadowNonce}-`) || hasUsedToken(`archify-sp${shadowNonce}`) || hasUsedToken(`archify-scp${shadowNonce}`)) shadowNonce++;
    }
    const csAttr = `data-archify-cs${shadowNonce}`, cpAttr = `data-archify-cp${shadowNonce}`, scAttr = `data-archify-sc${shadowNonce}`;
    let shadowIndex = 0, useInstSeq = 0, pseudoSeq = 0, pseudoRules = '', csSeq = 0, csRules = '', cvSeq = 0, cvRules = '', cpSeq = 0, scSeq = 0, sawShadow = false, expandedUseNodes = 0, totalUseExpandedEls = 0, totalUseExpandedBytes = 0, totalExportStyleBytes = 0, objSeq = 0;
    const csIntern = new Map(), cvIntern = new Map(), pseudoIntern = new Map(), symbolHiddenCache = new Map(), expandedUseCache = new Map(), objIds = new WeakMap();
    const idOfObj = obj => { if (!obj) return 0; let id = objIds.get(obj); if (!id) { id = ++objSeq; objIds.set(obj,id); } return id; };
    let viewWin = window, viewDoc = document, probeFrame = null, probeDocInited = false;
    const csOf = (el,pseudo) => {
      const w = el.ownerDocument?.defaultView || viewWin;
      return pseudo ? w.getComputedStyle(el,pseudo) : w.getComputedStyle(el);
    };
    const mountCompatFrame = async (parentEl,cssText,srcDoc,omitFrame = false) => {
      const f = document.createElement('iframe');
      f.setAttribute('sandbox','allow-same-origin');
      f.style.cssText = cssText;
      const quirks = srcDoc.compatMode === 'BackCompat';
      let loaded = null, blobUrl = '';
      if (!quirks) {
        loaded = new Promise(resolve=>f.addEventListener('load',resolve,{once:true}));
        try {
          f.srcdoc = '<!doctype html>';
        } catch {
          blobUrl = URL.createObjectURL(new Blob(['<!doctype html>'],{type:'text/html'}));
          f.src = blobUrl;
        }
      }
      if (omitFrame) omitLightControls.add(f);
      parentEl.append(f);
      try {
        if (loaded) await loaded;
      } finally {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
      }
      return f;
    };
    const maxUseDepth = ARCHIFY_EXPORT_CONTRACT.maxUseDepth || 16, maxExpandedUseNodes = ARCHIFY_EXPORT_CONTRACT.maxUseExpansions || 1000, maxTotalUseExpandedEls = ARCHIFY_EXPORT_CONTRACT.maxUseElements || 50000, maxTotalUseExpandedBytes = ARCHIFY_EXPORT_CONTRACT.maxUseBytes || 16777216, maxExportStyleBytes = ARCHIFY_EXPORT_CONTRACT.maxStyleBytes || 67108864;
    const utf8Len = s => {
      let n = s.length;
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c >= 0x80) n += c < 0x800 ? 1 : (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00 ? (i++,2) : 2);
      }
      return n;
    };
    const chargeExportStyleBytes = bytes => {
      totalExportStyleBytes += bytes;
      if (totalExportStyleBytes > maxExportStyleBytes) throw new Error('Export computed style limit exceeded');
    };
    const xmlAttrValBytes = s => {
      let b = utf8Len(s);
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c === 38 || c === 10 || c === 13) b += 4;
        else if (c === 34) b += 5;
        else if (c === 60 || c === 62 || c === 9) b += 3;
      }
      return b;
    };
    const xmlTextBytes = s => {
      let b = utf8Len(s);
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c === 38) b += 4;
        else if (c === 60 || c === 62) b += 3;
      }
      return b;
    };
    const useTagAttrsBytes = el => {
      const tagLen = utf8Len(el.localName || '');
      let b = tagLen * 2 + 27;
      if (el.localName === 'style') return b;
      for (const a of el.attributes) {
        b += 4 + utf8Len(a.name) + xmlAttrValBytes(a.value);
      }
      return b;
    };
    const useDirectTextBytes = el => {
      let b = 0;
      for (let c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) b += xmlTextBytes(c.nodeValue || '');
        else if (c.nodeType === 4) b += 12 + utf8Len(c.nodeValue || '');
      }
      return b;
    };
    const splitCssSelectorList = text => {
      const items = [];
      let start = 0, pDepth = 0, bDepth = 0, quote = '';
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = '';
        } else if (ch === '\\') i++;
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') pDepth++;
        else if (ch === ')' && pDepth > 0) pDepth--;
        else if (ch === '[') bDepth++;
        else if (ch === ']' && bDepth > 0) bDepth--;
        else if (ch === ',' && pDepth === 0 && bDepth === 0) {
          items.push(text.slice(start,i).trim());
          start = i + 1;
        }
      }
      items.push(text.slice(start).trim());
      return items.filter(Boolean);
    };
    const shadowScopesByRoot = new Map(), useProbes = new Map();
    const shadowScopeFor = sr => {
      if (!sr?.host) return null;
      let scope = shadowScopesByRoot.get(sr);
      if (!scope) {
        const prefix = `archify-sr${shadowNonce}-${++shadowIndex}-`;
        const ids = new Map();
        ids.prefix = prefix;
        for (const el of sr.querySelectorAll('[id]')) if (el.id && !ids.has(el.id)) ids.set(el.id,prefix + el.id);
        scope = {prefix,ids,counters:new Set(),palettes:new Set(),fonts:new Map()};
        shadowScopesByRoot.set(sr,scope);
      }
      return scope;
    };
    const shadowIdsFor = sr => shadowScopeFor(sr)?.ids || null;
    const rewriteShadowScopedVal = (prop,val,srScope) => {
      if (!srScope || !val) return val;
      if (prop === 'list-style-type') {
        const trimmed = val.trim();
        if (srScope.counters.has(trimmed)) return srScope.prefix + trimmed;
      } else if (prop === 'content' && srScope.counters.size && /counters?\(/i.test(val)) {
        return val.replace(/\b(counters?\([^()]*,\s*)([A-Za-z0-9_-]+)(\s*\))/gi,(m,p1,name,p3)=>srScope.counters.has(name) ? `${p1}${srScope.prefix}${name}${p3}` : m);
      } else if (prop === 'font-palette') {
        const trimmed = val.trim();
        if (srScope.palettes.has(trimmed)) return `--${srScope.prefix}${trimmed.slice(2)}`;
      } else if (prop === 'font-family' && srScope.fonts.size) {
        return splitCssSelectorList(val).map(part=>{
          const unq = part.replace(/^["']|["']$/g,'').trim().toLowerCase();
          return srScope.fonts.has(unq) ? `"${srScope.fonts.get(unq)}"` : part;
        }).join(', ');
      }
      return val;
    };
    const canInternCssVal = val => {
      let p = 0, b = 0, q = '';
      for (let i = 0; i < val.length; i++) {
        const ch = val[i];
        if (q) {
          if (ch === '\\') i++;
          else if (ch === q) q = '';
        } else if (ch === '\\') i++;
        else if (ch === '"' || ch === "'") q = ch;
        else if (ch === '(') p++;
        else if (ch === ')') { if (--p < 0) return false; }
        else if (ch === '[') b++;
        else if (ch === ']') { if (--b < 0) return false; }
        else if (ch === ';' || ch === '!' || ch === '{' || ch === '}') return false;
      }
      return !q && p === 0 && b === 0;
    };
    const internLargeCssVal = val => {
      if (val.length < 256) return val;
      const cached = cvIntern.get(val);
      if (cached) return `var(${cached})`;
      if (!canInternCssVal(val)) return val;
      const varName = `--archify-cv${shadowNonce}-${++cvSeq}`;
      const decl = `${varName}:${val};`;
      chargeExportStyleBytes(utf8Len(decl));
      cvIntern.set(val,varName);
      cvRules += decl;
      return `var(${varName})`;
    };
    const escapeCssString = s => s.replace(/[\\"\n\r\f]/g,ch=>ch === '\\' ? '\\\\' : ch === '"' ? '\\"' : `\\${ch.codePointAt(0).toString(16)} `);
    const encodeFragmentId = id => {
      let enc;
      try { enc = encodeURIComponent(id); } catch { enc = id.replace(/%/g,'%25').replace(/#/g,'%23').replace(/[\x00-\x20"<>\\^`{|}]/g,c=>encodeURIComponent(c)); }
      return enc.replace(/[()'\\]/g,c=>'%' + c.charCodeAt(0).toString(16).toUpperCase());
    };
    const lookupShadowRefId = (rawRef,srIds) => {
      if (!rawRef || !srIds) return null;
      let decRef = rawRef;
      try { decRef = decodeURIComponent(rawRef); } catch {}
      return srIds.get(decRef) || (srIds.prefix ? srIds.prefix + decRef : null);
    };
    const rewriteCssUrls = (val,srIds) => {
      let out = '', cursor = 0, idx = 0;
      const len = val.length;
      while (idx < len) {
        const c0 = val[idx];
        if (c0 === '/' && val[idx + 1] === '*') {
          const ce = val.indexOf('*/',idx + 2);
          idx = ce < 0 ? len : ce + 2;
          continue;
        }
        if (c0 === '"' || c0 === "'") {
          idx++;
          while (idx < len) {
            if (val[idx] === '\\') idx += 2;
            else if (val[idx++] === c0) break;
          }
          continue;
        }
        if ((c0 === 'u' || c0 === 'U') && /^url\(/i.test(val.slice(idx,idx + 4))) {
          const start = idx;
          let i = start + 4;
          while (i < len && /[ \t\n\f\r]/.test(val[i])) i++;
          const q = val[i] === '"' || val[i] === "'" ? val[i++] : '';
          let rawUrl = '', ok = false;
          if (q) {
            while (i < len) {
              const ch = val[i++];
              if (ch === q) { ok = true; break; }
              if (ch === '\\') {
                if (val[i] === '\r' && val[i + 1] === '\n') { i += 2; continue; }
                if (i < len && /[\n\r\f]/.test(val[i])) { i += 1; continue; }
                const [dec,next] = decodeCssEscape(val,i);
                rawUrl += dec; i = next;
              } else rawUrl += ch;
            }
            if (ok) {
              while (i < len && /[ \t\n\f\r]/.test(val[i])) i++;
              if (val[i] === ')') i++; else ok = false;
            }
          } else {
            while (i < len) {
              const ch = val[i++];
              if (ch === ')') { ok = true; break; }
              if (/[ \t\n\f\r]/.test(ch)) {
                while (i < len && /[ \t\n\f\r]/.test(val[i])) i++;
                if (val[i] === ')') { i++; ok = true; }
                break;
              }
              if (/["'()]/.test(ch)) break;
              if (ch === '\\') {
                if (i < len && /[\n\r\f]/.test(val[i])) break;
                const [dec,next] = decodeCssEscape(val,i);
                rawUrl += dec; i = next;
              } else rawUrl += ch;
            }
          }
          if (ok) {
            out += val.slice(cursor,start);
            cursor = i;
            idx = i;
            let mapped = null;
            const normRaw = normalizeSvgRefUrl(rawUrl);
            const rawHashIdx = normRaw.indexOf('#');
            const rawBeforeHash = rawHashIdx >= 0 ? normRaw.slice(0,rawHashIdx) : '';
            const isStagedUrl = rawHashIdx > 0 && (/^about:(?:srcdoc|blank)$/i.test(rawBeforeHash) || (viewDoc !== document && Boolean(viewDoc?.URL) && rawBeforeHash === viewDoc.URL.split('#')[0]));
            const hashPart = normRaw.startsWith('#')
              ? normRaw.slice(1)
              : isStagedUrl
                ? normRaw.slice(rawHashIdx + 1)
                : extractLocalSvgRefFragment(normRaw);
            if (hashPart !== null) {
              if (srIds) {
                mapped = lookupShadowRefId(hashPart,srIds);
              } else if (!normRaw.startsWith('#')) {
                let dec = hashPart;
                try { dec = decodeURIComponent(hashPart); } catch {}
                mapped = dec;
              }
            }
            out += mapped !== null ? `url(#${escapeCssString(encodeFragmentId(mapped))})` : val.slice(start,i);
            continue;
          }
        }
        if (c0 === '\\' || /[A-Za-z0-9_\u0080-\uffff-]/.test(c0)) {
          while (idx < len) {
            if (val[idx] === '\\') [,idx] = decodeCssEscape(val,idx + 1);
            else if (/[A-Za-z0-9_\u0080-\uffff-]/.test(val[idx])) idx++;
            else break;
          }
          continue;
        }
        idx++;
      }
      return cursor ? out + val.slice(cursor) : val;
    };
    const ensureProbeDoc = () => {
      if (!probeFrame) {
        probeFrame = document.createElement('iframe');
        probeFrame.setAttribute('sandbox','allow-same-origin');
        probeFrame.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${liveHeight}px;border:0;opacity:0;pointer-events:none`;
        omitLightControls.add(probeFrame);
        root.append(probeFrame);
        probeDocInited = false;
      }
      if (!probeDocInited) {
        probeDocInited = true;
        const pDoc = probeFrame.contentDocument, pWin = probeFrame.contentWindow;
        for (const attr of viewDoc.documentElement.attributes) {
          try {
            if (attr.namespaceURI) pDoc.documentElement.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
            else pDoc.documentElement.setAttribute(attr.name,attr.value);
          } catch {}
        }
        if (viewDoc.body && pDoc.body) {
          for (const attr of viewDoc.body.attributes) {
            try {
              if (attr.namespaceURI) pDoc.body.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
              else pDoc.body.setAttribute(attr.name,attr.value);
            } catch {}
          }
        }
        const symBase = pDoc.createElement('style');
        symBase.textContent = '@layer archify-ua-sym{symbol{display:inline}}';
        pDoc.head.append(symBase);
        for (const st of viewDoc.querySelectorAll('style,link[rel]')) {
          if (omitLightControls.has(st)) continue;
          if (st.localName === 'style' && !isDisabledStyleNode(st)) {
            pDoc.head.append(cloneStyleNode(st,pDoc));
          } else if (st.namespaceURI === 'http://www.w3.org/1999/xhtml' && hasRelToken(st.getAttribute('rel'),'stylesheet') && !isDisabledStyleNode(st)) {
            const ext = extractStylesheetLinkCss(st);
            pDoc.head.append(cloneInertStylesheetLink(st,pDoc,ext));
            if (ext && ext.rawCss.trim()) {
              const s = pDoc.createElement('style');
              if (ext.rwMedia) s.setAttribute('media',ext.rwMedia);
              s.textContent = ext.rawCss;
              pDoc.head.append(s);
            }
          }
        }
        copyAdoptedSheets(viewDoc,pDoc,pWin);
      }
      return probeFrame.contentDocument;
    };
    const probeForScope = scopeRoot => {
      let probe = useProbes.get(scopeRoot);
      if (!probe) {
        const pDoc = ensureProbeDoc(), pWin = pDoc.defaultView;
        const isShadow = Boolean(scopeRoot?.host);
        const docRoot = viewDoc.documentElement;
        const wrap = pDoc.createElement('div');
        wrap.style.cssText = 'position:fixed!important;left:-100000px!important;top:0!important;opacity:0!important;pointer-events:none!important;width:0!important;height:0!important;overflow:hidden!important';
        let mount = wrap;
        if (isShadow) {
          const ancestors = [];
          for (let anc = flatParent(scopeRoot.host); anc && anc !== viewDoc.body && anc !== docRoot; anc = flatParent(anc)) {
            if (anc.nodeType === 1) ancestors.push(anc);
          }
          for (let index = ancestors.length - 1; index >= 0; index--) {
            const ancClone = pDoc.importNode(ancestors[index],false);
            ancClone.removeAttribute('src');
            ancClone.style.cssText = 'display:contents!important';
            mount.append(ancClone);
            mount = ancClone;
          }
        }
        const host = isShadow ? pDoc.importNode(scopeRoot.host,false) : pDoc.createElement('div');
        const styleRoot = host.shadowRoot || host.attachShadow({mode:'open'});
        styleRoot.replaceChildren();
        const symBase = pDoc.createElement('style');
        symBase.textContent = '@layer archify-ua-sym{symbol{display:inline}}';
        styleRoot.append(symBase);
        const styleSource = isShadow ? scopeRoot : viewDoc;
        for (const ch of styleSource.querySelectorAll('style,link[rel]')) {
          if (!isShadow && omitLightControls.has(ch)) continue;
          if (ch.localName === 'style' && !isDisabledStyleNode(ch)) {
            styleRoot.append(cloneStyleNode(ch,pDoc));
          } else if (ch.namespaceURI === 'http://www.w3.org/1999/xhtml' && hasRelToken(ch.getAttribute('rel'),'stylesheet') && !isDisabledStyleNode(ch)) {
            const ext = extractStylesheetLinkCss(ch);
            styleRoot.append(cloneInertStylesheetLink(ch,pDoc,ext));
            if (ext && ext.rawCss.trim()) {
              const s = pDoc.createElement('style');
              if (ext.rwMedia) s.setAttribute('media',ext.rwMedia);
              s.textContent = ext.rawCss;
              styleRoot.append(s);
            }
          }
        }
        copyAdoptedSheets(styleSource,styleRoot,pWin);
        const stage = pDoc.createElementNS('http://www.w3.org/2000/svg','svg');
        mount.append(host);
        wrap.append(stage);
        pDoc.body.append(wrap);
        probe = {wrap,mount,host,styleRoot,stage,doc:pDoc};
        useProbes.set(scopeRoot,probe);
      }
      return probe;
    };
    let uaForcesSymNone = null;
    const doesUaForceSymbolNone = () => {
      if (uaForcesSymNone === null) {
        const pDoc = ensureProbeDoc();
        const box = pDoc.createElement('div');
        box.style.cssText = 'position:fixed!important;left:-100000px!important;top:0!important;width:0!important;height:0!important;overflow:hidden!important';
        const sr = box.attachShadow({mode:'open'});
        const st = pDoc.createElement('style');
        st.textContent = '@layer archify-ua-sym{symbol{display:inline}}';
        const svg = pDoc.createElementNS('http://www.w3.org/2000/svg','svg');
        const sym = pDoc.createElementNS('http://www.w3.org/2000/svg','symbol');
        svg.append(sym);
        sr.append(st,svg);
        pDoc.body.append(box);
        try { uaForcesSymNone = csOf(sym).display === 'none'; }
        finally { box.remove(); }
      }
      return uaForcesSymNone;
    };
    const isSymbolAuthorHidden = symEl => {
      if (!doesUaForceSymbolNone()) return true;
      if (symbolHiddenCache.has(symEl)) return symbolHiddenCache.get(symEl);
      const rootNode = symEl.getRootNode();
      const probe = probeForScope(rootNode);
      const svgWrap = probe.doc.createElementNS('http://www.w3.org/2000/svg','svg');
      const cloneSym = probe.doc.importNode(symEl,true);
      for (const sc of [...cloneSym.querySelectorAll('script,noscript')]) {
        if (isNonExportedScriptNode(sc)) sc.remove();
      }
      for (const u of cloneSym.querySelectorAll('use')) {
        u.removeAttribute('href');
        u.removeAttribute('xlink:href');
      }
      svgWrap.append(cloneSym);
      probe.styleRoot.append(svgWrap);
      let hidden = false;
      try { hidden = csOf(cloneSym).display === 'none'; }
      finally { svgWrap.remove(); }
      symbolHiddenCache.set(symEl,hidden);
      return hidden;
    };
    const readCustomProps = (el,cs) => {
      if (typeof el.computedStyleMap === 'function') {
        const pairs = [];
        for (const [k,vals] of el.computedStyleMap()) {
          if (k.startsWith('--')) pairs.push([k,cs.getPropertyValue(k) || String(vals?.[0] ?? '')]);
        }
        pairs.sort((a,b)=>a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
        return pairs;
      }
      return cssVarNames.map(v=>[v,cs.getPropertyValue(v)]).filter(([,val])=>val !== '');
    };
    const normalizeSvgRefUrl = val => String(val || '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g,'').replace(/[\t\n\r]/g,'');
    const extractLocalSvgRefFragment = rawHref => {
      const norm = normalizeSvgRefUrl(rawHref);
      if (!norm) return null;
      if (norm.startsWith('#') && !hasExplicitBaseHref) return norm.slice(1);
      if (!norm.includes('#') || !origDocUrlNoHash) return null;
      try {
        const resolved = new URL(norm,origBaseUri).href;
        const hashIdx = resolved.indexOf('#');
        if (hashIdx >= 0 && resolved.slice(0,hashIdx) === origDocUrlNoHash) {
          return resolved.slice(hashIdx + 1);
        }
      } catch {}
      return null;
    };
    const svgInnerPrefixes = ['stop-','flood-','lighting-','text-','-webkit-text-','-webkit-mask-','offset-','shape-','white-space-'];
    const svgInnerPropRe = new RegExp(`^(?:${svgInnerPrefixes.join('|')}|(?:${[
      'fill','stroke','color','font','-webkit-font-smoothing','marker','clip','mask','transform',
      'paint-order','vector-effect','image-rendering','dominant-baseline','alignment-baseline',
      'baseline-shift','letter-spacing','word-spacing','line-height','white-space','tab-size',
      'word-break','line-break','overflow-wrap','hyphens','direction','unicode-bidi','writing-mode',
      'vertical-align','glyph-orientation','kerning','enable-background','buffered-rendering',
      'display','visibility','opacity','overflow','filter','backdrop-filter','mix-blend-mode',
      'isolation','rotate','scale','translate','perspective','backface-visibility','will-change',
      'pointer-events','cursor','x','y','cx','cy','r','rx','ry','d','width','height',
      'inline-size','block-size',
    ].join('|')})(?:$|-))`);
    const svgTextTags = new Set(['text','tspan','textPath']);
    const svgPerShapeGeom = new Map([['x','0px'],['y','0px'],['cx','0px'],['cy','0px'],['r','0px'],['rx','auto'],['ry','auto'],['d','none']]);
    let cachedSvgInnerProps = null;
    const inlineComputed = (source,target,srIds = null,direct = false,fromUseSymbol = false,liveSym = null) => {
      const style = csOf(source), textColor = style.getPropertyValue('color');
      const isSvg = source.namespaceURI === 'http://www.w3.org/2000/svg';
      const isSymbol = isSvg && source.localName === 'symbol';
      const skipUaSymbolDisplay = fromUseSymbol && isSymbol && !direct && !isSymbolAuthorHidden(liveSym || source);
      const isSvgInner = isSvg && source.localName !== 'svg' && source.localName !== 'foreignObject';
      const keepAutoHeight = isSvg && source.localName === 'svg' && source.style.height === 'auto';
      const srRoot = !direct ? source.getRootNode?.() : null;
      const rawSrScope = srRoot?.host ? shadowScopeFor(srRoot) : null;
      const srScope = rawSrScope && (rawSrScope.counters.size || rawSrScope.palettes.size || rawSrScope.fonts.size) ? rawSrScope : null;
      let cssText = '', inlineGeomCss = '', sawWhiteSpace = false;
      const propList = !direct && isSvgInner
        ? (cachedSvgInnerProps || (cachedSvgInnerProps = Array.from({length:style.length},(_,i)=>style[i]).filter(p=>!p.startsWith('animation') && !p.startsWith('transition') && svgInnerPropRe.test(p))))
        : null;
      const propLen = propList ? propList.length : style.length;
      for (let index = 0; index < propLen; index++) {
        const prop = propList ? propList[index] : style[index];
        if (!propList && !direct && (prop.startsWith('animation') || prop.startsWith('transition'))) continue;
        if (prop === 'white-space') sawWhiteSpace = true;
        let val = style.getPropertyValue(prop);
        if (prop === '-webkit-font-smoothing' && val === 'auto') continue;
        if (skipUaSymbolDisplay && prop === 'display' && val === 'none') continue;
        if (isSvgInner && svgAutoSkip.has(prop) && val === 'auto') continue;
        if (keepAutoHeight && (prop === 'height' || prop === 'block-size')) val = 'auto';
        if (prop === '-webkit-text-fill-color' && val === textColor) val = 'currentcolor';
        if (srScope && (prop === 'list-style-type' || prop === 'content' || prop === 'font-palette' || prop === 'font-family')) {
          val = rewriteShadowScopedVal(prop,val,srScope);
        }
        if (val.includes('#')) val = rewriteCssUrls(val,srIds);
        if (!direct && isSvgInner && svgPerShapeGeom.has(prop) && (val !== svgPerShapeGeom.get(prop) || source.hasAttribute(prop))) {
          inlineGeomCss += `${prop}:${internLargeCssVal(val)}!important;`;
          continue;
        }
        if (!direct && val.length >= 256) val = internLargeCssVal(val);
        cssText += `${prop}:${val}!important;`;
      }
      if (!direct && isSvg && svgTextTags.has(source.localName) && !sawWhiteSpace) {
        const wsShorthand = style.getPropertyValue('white-space');
        if (wsShorthand && wsShorthand !== 'normal') cssText += `white-space:${wsShorthand}!important;`;
      }
      if (direct) {
        for (const [k,rawV] of readCustomProps(source,style)) {
          const v = rawV.includes('#') ? rewriteCssUrls(rawV,srIds) : rawV;
          cssText += `${k}:${v};`;
        }
      }
      if (!cssText && !inlineGeomCss) return style;
      if (direct) {
        target.setAttribute('style',cssText);
        return style;
      }
      if (cssText) {
        let csId = csIntern.get(cssText);
        if (!csId) {
          csId = String(++csSeq);
          const ruleText = `[${csAttr}="${csId}"]{${cssText}}`;
          chargeExportStyleBytes(utf8Len(ruleText));
          csIntern.set(cssText,csId);
          csRules += ruleText;
        }
        chargeExportStyleBytes(csAttr.length + csId.length + 4);
        target.setAttribute(csAttr,csId);
      }
      if (inlineGeomCss) {
        chargeExportStyleBytes(9 + xmlAttrValBytes(inlineGeomCss));
        target.setAttribute('style',inlineGeomCss);
      } else {
        target.removeAttribute('style');
      }
      return style;
    };
    const svgUrlAttrs = new Set(['fill','stroke','filter','clip-path','mask','marker','marker-start','marker-mid','marker-end','cursor','shape-inside','shape-subtract','offset-path','color-profile']);
    const singleIdRefAttrs = new Set(['list','form','popovertarget','commandfor','aria-activedescendant','aria-errormessage']);
    const tokenListIdRefAttrs = new Set(['aria-labelledby','aria-describedby','aria-owns','aria-controls','aria-details','aria-flowto','for','headers']);
    const rewriteShadowElementIds = (source,copy,srIds) => {
      if (!srIds) return;
      const isSvg = source.namespaceURI === 'http://www.w3.org/2000/svg';
      const isHtmlLabel = source.namespaceURI === 'http://www.w3.org/1999/xhtml' && source.localName === 'label';
      for (const attr of [...copy.attributes]) {
        const name = attr.name, val = attr.value;
        if (!val) continue;
        if (name === 'id' && srIds.has(val)) {
          attr.value = srIds.get(val);
        } else if (isSvg && source.localName !== 'a' && (name === 'href' || name === 'xlink:href' || attr.localName === 'href')) {
          const frag = extractLocalSvgRefFragment(val);
          if (frag !== null) {
            const mapped = lookupShadowRefId(frag,srIds);
            if (mapped) attr.value = '#' + encodeFragmentId(mapped);
          }
        } else if (singleIdRefAttrs.has(name) || (isHtmlLabel && name === 'for')) {
          attr.value = srIds.get(val) || (srIds.prefix ? srIds.prefix + val : val);
        } else if (tokenListIdRefAttrs.has(name)) {
          attr.value = val.trim().split(/\s+/).map(tok=>srIds.get(tok) || (srIds.prefix ? srIds.prefix + tok : tok)).join(' ');
        } else if ((name === 'style' || (isSvg && svgUrlAttrs.has(name))) && val.includes('#')) {
          attr.value = rewriteCssUrls(val,srIds);
        }
      }
    };
    const syncSvgViewport = (stage,svg) => {
      if (!svg) return;
      const cs = csOf(svg), rect = svg.getBoundingClientRect(), borderBox = cs.boxSizing === 'border-box';
      const cssDim = (len,p1,p2,b1,b2) => {
        const v = parseFloat(len);
        if (!Number.isFinite(v) || v <= 0) return 0;
        return borderBox ? Math.max(0,v - (parseFloat(p1) || 0) - (parseFloat(p2) || 0) - (parseFloat(b1) || 0) - (parseFloat(b2) || 0)) : v;
      };
      const w = cssDim(cs.width,cs.paddingLeft,cs.paddingRight,cs.borderLeftWidth,cs.borderRightWidth) || rect.width || (svg.hasAttribute('width') && svg.width?.baseVal?.value) || 300;
      const h = cssDim(cs.height,cs.paddingTop,cs.paddingBottom,cs.borderTopWidth,cs.borderBottomWidth) || rect.height || (svg.hasAttribute('height') && svg.height?.baseVal?.value) || 150;
      stage.setAttribute('width',String(w));
      stage.setAttribute('height',String(h));
      stage.style.setProperty('width',`${w}px`,'important');
      stage.style.setProperty('height',`${h}px`,'important');
      stage.style.setProperty('font-size',cs.fontSize,'important');
      for (const attr of ['viewBox','preserveAspectRatio']) {
        if (svg.hasAttribute(attr)) stage.setAttribute(attr,svg.getAttribute(attr));
        else stage.removeAttribute(attr);
      }
    };
    const pxCoordRe = /^-?(?:\d+\.?\d*|\.\d+)px$/;
    const resolveUseOffset = (el,stage) => {
      const cs = csOf(el);
      const cx = cs.x || '', cy = cs.y || '';
      if ((!cx || cx === '0px') && (!cy || cy === '0px')) return [0,0];
      if ((!cx || pxCoordRe.test(cx)) && (!cy || pxCoordRe.test(cy))) return [parseFloat(cx) || 0, parseFloat(cy) || 0];
      const rp = stage.ownerDocument.createElementNS('http://www.w3.org/2000/svg','rect');
      rp.setAttribute('width','1');
      rp.setAttribute('height','1');
      rp.style.setProperty('x',cx || '0px','important');
      rp.style.setProperty('y',cy || '0px','important');
      stage.append(rp);
      try {
        const b = rp.getBBox();
        return [Number.isFinite(b.x) ? b.x : (parseFloat(cx) || 0), Number.isFinite(b.y) ? b.y : (parseFloat(cy) || 0)];
      } catch {
        return [parseFloat(cx) || 0, parseFloat(cy) || 0];
      } finally {
        rp.remove();
      }
    };
    const readSvgHref = el => {
      const raw = el.hasAttribute('href') ? el.getAttribute('href') : el.hasAttribute('xlink:href') ? el.getAttribute('xlink:href') : el.getAttributeNS('http://www.w3.org/1999/xlink','href');
      return normalizeSvgRefUrl(raw);
    };
    const readLocalUseFrag = el => {
      const h = readSvgHref(el);
      if (!h) return null;
      return el.ownerDocument !== document ? (h.startsWith('#') ? h.slice(1) : null) : extractLocalSvgRefFragment(h);
    };
    const expandShadowUse = (useEl,scopeRoot,srIds,seenTargets = new Set(),liveViewportSvg = null,ctxFill = null,ctxStroke = null,liveSourceUse = useEl,hasOuterInstIds = false) => {
      if (totalUseExpandedEls > maxTotalUseExpandedEls || totalUseExpandedBytes > maxTotalUseExpandedBytes) {
        throw new Error('Export SVG use limit exceeded');
      }
      const rawFrag = readLocalUseFrag(useEl);
      if (rawFrag === null) return null;
      let refId = rawFrag;
      try { refId = decodeURIComponent(refId); } catch {}
      const liveTarget = scopeRoot.getElementById(refId);
      if (!liveTarget || liveTarget.namespaceURI !== 'http://www.w3.org/2000/svg' || seenTargets.has(liveTarget) || liveTarget.contains(liveSourceUse)) return null;
      if ((seenTargets.size > 0 && ++expandedUseNodes > maxExpandedUseNodes) || seenTargets.size >= maxUseDepth) {
        throw new Error('Export SVG use limit exceeded');
      }
      const maxDirectAllow = maxTotalUseExpandedEls - totalUseExpandedEls;
      const maxDirectBytes = maxTotalUseExpandedBytes - totalUseExpandedBytes;
      if (maxDirectAllow < 1 || maxDirectBytes < 1) throw new Error('Export SVG use limit exceeded');
      const isResolvableUseNode = sNode => {
        if (sNode.namespaceURI !== 'http://www.w3.org/2000/svg' || sNode.localName !== 'use') return false;
        const subFrag = readLocalUseFrag(sNode);
        if (subFrag === null) return false;
        let subId = subFrag;
        try { subId = decodeURIComponent(subId); } catch {}
        const subTarget = scopeRoot.getElementById(subId);
        return Boolean(subTarget && subTarget.namespaceURI === 'http://www.w3.org/2000/svg' && !seenTargets.has(subTarget) && subTarget !== liveTarget && !subTarget.contains(sNode));
      };
      let preEls = 0, preBytes = 0;
      for (const st = [[liveTarget,false]]; st.length;) {
        const [sNode,inDefs] = st.pop();
        if (sNode !== liveTarget && (isNonExportedScriptNode(sNode) || isDisabledStyleNode(sNode))) continue;
        preBytes += useTagAttrsBytes(sNode);
        if (++preEls > maxDirectAllow || preBytes > maxDirectBytes) throw new Error('Export SVG use limit exceeded');
        if (sNode.localName === 'style') continue;
        const nextDefs = inDefs || (sNode !== liveTarget && sNode.namespaceURI === 'http://www.w3.org/2000/svg' && (sNode.localName === 'defs' || sNode.localName === 'symbol'));
        if (!nextDefs && isResolvableUseNode(sNode)) continue;
        if (sNode.localName === 'template' && sNode.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
        preBytes += useDirectTextBytes(sNode);
        if (preBytes > maxDirectBytes) throw new Error('Export SVG use limit exceeded');
        const ch = sNode.children;
        for (let i = ch.length - 1; i >= 0; i--) st.push([ch[i],nextDefs]);
      }
      const probe = probeForScope(scopeRoot);
      const inProbeTree = probe.styleRoot.contains(useEl);
      const viewportSvg = (inProbeTree ? useEl.closest('svg,symbol') : null) || liveViewportSvg || useEl.ownerSVGElement;
      syncSvgViewport(probe.stage,viewportSvg);
      const [ux,uy] = resolveUseOffset(useEl,probe.stage);
      const useCs = csOf(useEl);
      const resolveCtxPaint = val => val === 'context-fill' ? (ctxFill || 'none') : val === 'context-stroke' ? (ctxStroke || 'none') : val;
      const instCtxFill = resolveCtxPaint(useCs.getPropertyValue('fill'));
      const instCtxStroke = resolveCtxPaint(useCs.getPropertyValue('stroke'));
      const uw = useCs.width && useCs.width !== 'auto' ? useCs.width : useEl.getAttribute('width');
      const uh = useCs.height && useCs.height !== 'auto' ? useCs.height : useEl.getAttribute('height');
      const gCopy = document.createElementNS('http://www.w3.org/2000/svg','g');
      inlineComputed(useEl,gCopy,srIds);
      gCopy.setAttribute('data-export-shadow','');
      if (!inProbeTree && useEl.id) gCopy.setAttribute('id',useEl.id);
      if (srIds) rewriteShadowElementIds(useEl,gCopy,srIds);
      let instanceParent = gCopy;
      if (ux || uy) {
        const shift = document.createElementNS('http://www.w3.org/2000/svg','g');
        shift.setAttribute('data-export-shadow','');
        shift.setAttribute('transform',`translate(${ux},${uy})`);
        gCopy.append(shift);
        instanceParent = shift;
      }
      const ancChain = [];
      const stopAnc = inProbeTree ? probe.styleRoot : scopeRoot;
      for (let a = useEl.parentElement; a && a !== stopAnc && a !== viewDoc.body && a !== viewDoc.documentElement; a = a.parentElement) {
        if (a.nodeType === 1) ancChain.push(a);
      }
      const hasNestedUse = liveTarget.localName === 'use' || Boolean(liveTarget.querySelector('use'));
      const hasDescendantIds = Boolean(liveTarget.querySelector('[id]'));
      const customPairs = !hasNestedUse && !hasDescendantIds && !hasOuterInstIds ? readCustomProps(useEl,useCs) : null;
      const canCache = Boolean(customPairs && customPairs.length <= 256);
      let cacheKey = '';
      if (canCache) {
        let useAllSig = '';
        for (let i = 0; i < useCs.length; i++) {
          const p = useCs[i];
          if (!svgUseOwnGeomProps.has(p)) useAllSig += `${p}:${useCs.getPropertyValue(p)};`;
        }
        const parentSig = inProbeTree
          ? `${idOfObj(probe.host.parentNode)}|${ancChain.map(a=>`${a.namespaceURI}:${a.localName}:${a.getAttribute('class') || ''}:${a.getAttribute('style') || ''}`).join('>')}`
          : String(idOfObj(useEl.parentElement));
        cacheKey = `${idOfObj(scopeRoot)}:${parentSig}:${idOfObj(liveTarget)}:${idOfObj(viewportSvg)}:${uw || ''}:${uh || ''}:${instCtxFill}:${instCtxStroke}:${useAllSig}\x1e${customPairs.map(([k,v])=>`${k}=${v}`).join('\x1f')}`;
      }
      if (cacheKey && expandedUseCache.has(cacheKey)) {
        const hit = expandedUseCache.get(cacheKey);
        totalUseExpandedEls += hit.elCount;
        totalUseExpandedBytes += hit.byteCount;
        if (totalUseExpandedEls > maxTotalUseExpandedEls || totalUseExpandedBytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
        instanceParent.append(hit.built.cloneNode(true));
        return gCopy;
      }
      const maxProbeAllow = maxTotalUseExpandedEls - totalUseExpandedEls;
      if (maxProbeAllow < 1) throw new Error('Export SVG use limit exceeded');
      const isSymbol = liveTarget.localName === 'symbol';
      const instProbe = probe.doc.importNode(liveTarget,false);
      const probeToLive = new WeakMap();
      probeToLive.set(instProbe,liveTarget);
      let probeEls = 1;
      for (const st = [[liveTarget,instProbe,false]]; st.length;) {
        const [sNode,dNode,inDefs] = st.pop();
        if (sNode.localName === 'style') continue;
        const nextDefs = inDefs || (sNode !== liveTarget && sNode.namespaceURI === 'http://www.w3.org/2000/svg' && (sNode.localName === 'defs' || sNode.localName === 'symbol'));
        if (!nextDefs && isResolvableUseNode(sNode)) continue;
        const ch = sNode.childNodes;
        const childPairs = [];
        for (let i = 0; i < ch.length; i++) {
          const c = ch[i];
          if (c.nodeType !== 1 && c.nodeType !== 3 && c.nodeType !== 4) continue;
          if (c.nodeType === 1 && (isNonExportedScriptNode(c) || isDisabledStyleNode(c))) continue;
          if (c.nodeType === 1 && ++probeEls > maxProbeAllow) throw new Error('Export SVG use limit exceeded');
          const cCopy = probe.doc.importNode(c,false);
          dNode.append(cCopy);
          if (c.nodeType === 1) {
            probeToLive.set(cCopy,c);
            childPairs.push([c,cCopy,nextDefs]);
          }
        }
        for (let i = childPairs.length - 1; i >= 0; i--) st.push(childPairs[i]);
      }
      const prevHostStyle = probe.host.getAttribute('style');
      const prevHostParent = probe.host.parentNode;
      let chainRoot = null;
      if (ancChain.length && prevHostParent) {
        let curMount = prevHostParent;
        if (curMount.namespaceURI === 'http://www.w3.org/2000/svg' && curMount.localName === 'foreignObject' && ancChain[ancChain.length - 1].namespaceURI === 'http://www.w3.org/2000/svg') {
          curMount = curMount.parentNode || curMount;
        }
        for (let idx = ancChain.length - 1; idx >= 0; idx--) {
          const anc = ancChain[idx];
          if (curMount.namespaceURI === 'http://www.w3.org/2000/svg' && curMount.localName !== 'foreignObject' && anc.namespaceURI !== 'http://www.w3.org/2000/svg') {
            const fo = probe.doc.createElementNS('http://www.w3.org/2000/svg','foreignObject');
            fo.setAttribute('width','10');
            fo.setAttribute('height','10');
            if (!chainRoot) chainRoot = fo;
            curMount.append(fo);
            curMount = fo;
          }
          const ancClone = probe.doc.importNode(anc,false);
          ancClone.removeAttribute('id');
          ancClone.removeAttribute('src');
          if (anc.namespaceURI !== 'http://www.w3.org/2000/svg') ancClone.style.cssText = 'display:contents!important';
          if (!chainRoot) chainRoot = ancClone;
          curMount.append(ancClone);
          curMount = ancClone;
        }
        if (curMount.namespaceURI === 'http://www.w3.org/2000/svg' && curMount.localName !== 'foreignObject') {
          const fo = probe.doc.createElementNS('http://www.w3.org/2000/svg','foreignObject');
          fo.setAttribute('width','10');
          fo.setAttribute('height','10');
          curMount.append(fo);
          curMount = fo;
        }
        curMount.append(probe.host);
      }
      inlineComputed(useEl,probe.host,null,true);
      if (instProbe.localName === 'svg') {
        if (uw) { instProbe.setAttribute('width',uw); instProbe.style.setProperty('width',uw,'important'); }
        if (uh) { instProbe.setAttribute('height',uh); instProbe.style.setProperty('height',uh,'important'); }
      }
      // SVG 2 §5.6: <use> instantiates a closed UA shadow tree on <use>. Compound
      // descendant rules such as `svg rect.glyph` match the unrendered <defs> node's
      // getComputedStyle() in the outer scope, never the rendered <use> pixels, while
      // `:host-context(svg)` crosses the <use> shadow boundary via the chain above.
      probe.styleRoot.append(instProbe);
      const localIdMap = new Map();
      let effIds = srIds;
      if (hasDescendantIds) {
        const instPrefix = `archify-ui${shadowNonce}-${++useInstSeq}-`;
        for (const idEl of instProbe.querySelectorAll('[id]')) {
          if (idEl.id && !localIdMap.has(idEl.id)) localIdMap.set(idEl.id,instPrefix + idEl.id);
        }
        if (localIdMap.size) {
          effIds = new Map();
          if (srIds) for (const [k,v] of srIds) effIds.set(k,v);
          for (const [k,v] of localIdMap) effIds.set(k,v);
          effIds.prefix = srIds?.prefix || '';
        }
      }
      const nextHasInstIds = hasOuterInstIds || localIdMap.size > 0;
      const nextSeen = new Set(seenTargets);
      nextSeen.add(liveTarget);
      let localElCount = 0, localByteCount = 0;
      const serializeInst = (rootPNode,rootLNode) => {
        let rootOut = null;
        const work = [[rootPNode,rootLNode,null,false]];
        while (work.length) {
          const [pNode,lNode,parentOut,inLocalDefs] = work.pop();
          if (pNode.nodeType === 1) {
            localElCount++;
            const nb = useTagAttrsBytes(lNode || pNode);
            localByteCount += nb;
            totalUseExpandedBytes += nb;
            if (++totalUseExpandedEls > maxTotalUseExpandedEls || totalUseExpandedBytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
          }
          if (pNode.nodeType !== 1) {
            if (pNode.nodeType !== 3 && pNode.nodeType !== 4) continue;
            const tb = pNode.nodeType === 4 ? 12 + utf8Len(pNode.nodeValue || '') : xmlTextBytes(pNode.nodeValue || '');
            localByteCount += tb;
            totalUseExpandedBytes += tb;
            if (totalUseExpandedBytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
            const leaf = document.importNode(pNode,false);
            if (parentOut) parentOut.append(leaf); else rootOut = leaf;
            continue;
          }
          if (pNode.localName === 'style') continue;
          const isNestedDefs = inLocalDefs || (pNode !== instProbe && pNode.namespaceURI === 'http://www.w3.org/2000/svg' && (pNode.localName === 'defs' || pNode.localName === 'symbol'));
          if (!isNestedDefs && pNode.namespaceURI === 'http://www.w3.org/2000/svg' && pNode.localName === 'use') {
            const nested = expandShadowUse(pNode,scopeRoot,effIds,nextSeen,viewportSvg,instCtxFill,instCtxStroke,lNode || pNode,nextHasInstIds);
            if (nested) {
              if (parentOut) parentOut.append(nested); else rootOut = nested;
              continue;
            }
          }
          let out, pCs;
          if (pNode === instProbe && isSymbol) {
            out = document.createElementNS('http://www.w3.org/2000/svg','svg');
            for (const attr of liveTarget.attributes) {
              try {
                if (attr.namespaceURI) out.setAttributeNS(attr.namespaceURI,attr.name,attr.value);
                else out.setAttribute(attr.name,attr.value);
              } catch {}
            }
            out.setAttribute('data-export-shadow','');
            pCs = inlineComputed(pNode,out,effIds,false,true,liveTarget);
            const symW = uw || liveTarget.getAttribute('width') || '100%';
            const symH = uh || liveTarget.getAttribute('height') || '100%';
            out.setAttribute('width',symW);
            out.setAttribute('height',symH);
            out.style.setProperty('width',symW,'important');
            out.style.setProperty('height',symH,'important');
          } else {
            out = document.importNode(pNode,false);
            out.setAttribute('data-export-shadow','');
            pCs = inlineComputed(pNode,out,effIds);
          }
          if (pNode.namespaceURI === 'http://www.w3.org/2000/svg') {
            for (const prop of ['fill','stroke']) {
              const pv = pCs.getPropertyValue(prop);
              if (pv === 'context-fill' || pv === 'context-stroke') {
                out.style.setProperty(prop,pv === 'context-fill' ? instCtxFill : instCtxStroke,'important');
              }
            }
          }
          const origId = pNode !== instProbe ? pNode.getAttribute('id') : null;
          if (effIds) rewriteShadowElementIds(pNode,out,effIds);
          if (origId && localIdMap.has(origId)) out.setAttribute('id',localIdMap.get(origId));
          else out.removeAttribute('id');
          out.removeAttribute('class');
          if (parentOut) parentOut.append(out); else rootOut = out;
          const pCh = pNode.childNodes;
          for (let ci = pCh.length - 1; ci >= 0; ci--) {
            work.push([pCh[ci],probeToLive.get(pCh[ci]) || null,out,isNestedDefs]);
          }
        }
        return rootOut;
      };
      try {
        const built = serializeInst(instProbe,liveTarget);
        if (built) {
          if (cacheKey && expandedUseCache.size < 512) expandedUseCache.set(cacheKey,{built:built.cloneNode(true),elCount:localElCount,byteCount:localByteCount});
          instanceParent.append(built);
        }
      } finally {
        instProbe.remove();
        if (chainRoot && prevHostParent) {
          prevHostParent.append(probe.host);
          chainRoot.remove();
        }
        if (prevHostStyle !== null) probe.host.setAttribute('style',prevHostStyle);
        else probe.host.removeAttribute('style');
      }
      return gCopy;
    };
    const markerProps = ['color','content','direction','font','font-family','font-feature-settings','font-kerning','font-optical-sizing','font-palette','font-size','font-size-adjust','font-stretch','font-style','font-synthesis','font-variant','font-variant-alternates','font-variant-caps','font-variant-east-asian','font-variant-emoji','font-variant-ligatures','font-variant-numeric','font-variant-position','font-variation-settings','font-weight','letter-spacing','line-height','text-combine-upright','text-emphasis','text-emphasis-color','text-emphasis-position','text-emphasis-style','text-shadow','text-transform','unicode-bidi','white-space','word-spacing'];
    const typographicInheritedProps = ['color','-webkit-text-fill-color','-webkit-text-stroke-color','-webkit-text-stroke-width','font-family','font-feature-settings','font-kerning','font-optical-sizing','font-palette','font-size','font-size-adjust','font-stretch','font-style','font-synthesis','font-variant-alternates','font-variant-caps','font-variant-east-asian','font-variant-emoji','font-variant-ligatures','font-variant-numeric','font-variant-position','font-variation-settings','font-weight','letter-spacing','line-height','text-emphasis-color','text-emphasis-position','text-emphasis-style','text-shadow','text-transform','word-spacing'];
    const typographicBoxDefaults = [['background-color','rgba(0, 0, 0, 0)'],['opacity','1'],['vertical-align','baseline']];
    const firstLetterBoxDefaults = [['float','none'],['box-shadow','none'],['margin-top','0px'],['margin-right','0px'],['margin-bottom','0px'],['margin-left','0px'],['padding-top','0px'],['padding-right','0px'],['padding-bottom','0px'],['padding-left','0px'],['border-top-left-radius','0px'],['border-top-right-radius','0px'],['border-bottom-right-radius','0px'],['border-bottom-left-radius','0px']];
    const bgDetailProps = ['background-attachment','background-blend-mode','background-clip','background-origin','background-position','background-repeat','background-size'];
    const decoDetailProps = ['text-decoration-color','text-decoration-style','text-decoration-thickness','text-underline-offset','text-underline-position'];
    const attachPseudos = (source,target,srIds) => {
      const srScope = source.getRootNode?.()?.host ? shadowScopeFor(source.getRootNode()) : null;
      const fmtPropVal = (prop,val) => {
        let out = srScope ? rewriteShadowScopedVal(prop,val,srScope) : val;
        if (srIds && out.includes('#')) out = rewriteCssUrls(out,srIds);
        return out.length >= 256 ? internLargeCssVal(out) : out;
      };
      const fmtVal = val => {
        const out = srIds && val.includes('#') ? rewriteCssUrls(val,srIds) : val;
        return out.length >= 256 ? internLargeCssVal(out) : out;
      };
      let beforeCss = '', afterCss = '', markerCss = '', firstLineCss = '', firstLetterCss = '';
      for (const [pseudo,flag,isBefore] of [['::before','data-export-pseudo-before',true],['::after','data-export-pseudo-after',false]]) {
        const style = csOf(source,pseudo), content = style.content;
        if (!content || content === 'none' || content === 'normal' || style.display === 'none') continue;
        chargeExportStyleBytes(flag.length + 4);
        target.setAttribute(flag,'');
        let cssText = '';
        for (let index = 0; index < style.length; index++) {
          const prop = style[index];
          if (prop.startsWith('animation') || prop.startsWith('transition')) continue;
          cssText += `${prop}:${fmtPropVal(prop,style.getPropertyValue(prop))}!important;`;
        }
        if (isBefore) beforeCss = cssText; else afterCss = cssText;
      }
      const baseStyle = csOf(source), disp = baseStyle.display;
      if (disp === 'list-item') {
        const mStyle = csOf(source,'::marker');
        for (const prop of markerProps) {
          const val = mStyle.getPropertyValue(prop);
          if (val) markerCss += `${prop}:${fmtPropVal(prop,val)}!important;`;
        }
      }
      if (['block','flow-root','list-item','table-caption','table-cell'].includes(disp)) {
        for (const [pseudo,isFirstLetter] of [['::first-line',false],['::first-letter',true]]) {
          const ps = csOf(source,pseudo);
          let tCss = '';
          for (const prop of typographicInheritedProps) {
            const val = ps.getPropertyValue(prop);
            if (val && val !== baseStyle.getPropertyValue(prop)) tCss += `${prop}:${fmtPropVal(prop,val)}!important;`;
          }
          for (const [prop,def] of typographicBoxDefaults) {
            const val = ps.getPropertyValue(prop);
            if (val && val !== def) tCss += `${prop}:${fmtVal(val)}!important;`;
          }
          const bgImg = ps.getPropertyValue('background-image');
          if (bgImg && bgImg !== 'none') {
            tCss += `background-image:${fmtVal(bgImg)}!important;`;
            for (const prop of bgDetailProps) tCss += `${prop}:${fmtVal(ps.getPropertyValue(prop))}!important;`;
          }
          const deco = ps.getPropertyValue('text-decoration-line');
          if (deco && deco !== 'none') {
            tCss += `text-decoration-line:${deco}!important;`;
            for (const prop of decoDetailProps) tCss += `${prop}:${fmtVal(ps.getPropertyValue(prop))}!important;`;
          }
          if (isFirstLetter) {
            for (const [prop,def] of firstLetterBoxDefaults) {
              const val = ps.getPropertyValue(prop);
              if (val && val !== def) tCss += `${prop}:${fmtVal(val)}!important;`;
            }
            for (const side of ['top','right','bottom','left']) {
              const bs = ps.getPropertyValue(`border-${side}-style`), bw = ps.getPropertyValue(`border-${side}-width`);
              if (bs && bs !== 'none' && bw && bw !== '0px') {
                tCss += `border-${side}-style:${bs}!important;border-${side}-width:${bw}!important;border-${side}-color:${fmtVal(ps.getPropertyValue(`border-${side}-color`))}!important;`;
              }
            }
          }
          if (tCss) {
            if (isFirstLetter) firstLetterCss = tCss; else firstLineCss = tCss;
          }
        }
      }
      if (!beforeCss && !afterCss && !markerCss && !firstLineCss && !firstLetterCss) return;
      const sig = `${beforeCss}\0${afterCss}\0${markerCss}\0${firstLineCss}\0${firstLetterCss}`;
      let pId = pseudoIntern.get(sig);
      if (!pId) {
        pId = String(++pseudoSeq);
        let chunk = '';
        if (beforeCss) chunk += `[data-export-shadow][data-export-pseudo="${pId}"]::before{${beforeCss}}`;
        if (afterCss) chunk += `[data-export-shadow][data-export-pseudo="${pId}"]::after{${afterCss}}`;
        if (markerCss) chunk += `[data-export-shadow][data-export-pseudo="${pId}"]::marker{${markerCss}}`;
        if (firstLineCss) chunk += `[data-export-shadow][data-export-pseudo="${pId}"]::first-line{${firstLineCss}}`;
        if (firstLetterCss) chunk += `[data-export-shadow][data-export-pseudo="${pId}"]::first-letter{${firstLetterCss}}`;
        chargeExportStyleBytes(utf8Len(chunk));
        pseudoIntern.set(sig,pId);
        pseudoRules += chunk;
      }
      chargeExportStyleBytes(22 + pId.length);
      target.setAttribute('data-export-pseudo',pId);
    };
    const nonUsePaintServerTags = new Set(['linearGradient','radialGradient','pattern','filter','clipPath','mask','marker']);
    const retainedInheritedSvgProps = ['fill','fill-opacity','fill-rule','stroke','stroke-opacity','stroke-width','stroke-dasharray','stroke-dashoffset','stroke-linecap','stroke-linejoin','stroke-miterlimit','color','visibility','clip-rule','color-interpolation','color-interpolation-filters','paint-order','shape-rendering','font-family','font-size','font-weight','font-style','font-stretch','font-variant','letter-spacing','word-spacing','text-anchor','dominant-baseline'];
    const retainedNonInheritedSvgProps = [['stop-color','rgb(0, 0, 0)'],['stop-opacity','1'],['flood-color','rgb(0, 0, 0)'],['flood-opacity','1'],['lighting-color','rgb(255, 255, 255)'],['opacity','1'],['mask-type','luminance'],['vector-effect','none'],['filter','none'],['clip-path','none'],['mask','none'],['marker-start','none'],['marker-mid','none'],['marker-end','none'],['transform','none']];
    const retainedSvgSizeTags = new Set(['svg','rect','image','foreignObject','use']);
    const snapshotRetainedSvgStyles = (liveRoot,copyRoot) => {
      for (const st = [[liveRoot,copyRoot,nonUsePaintServerTags.has(liveRoot.localName)]]; st.length;) {
        const [lEl,cEl,inPaintServer] = st.pop();
        if (lEl.localName === 'script' || lEl.localName === 'style') continue;
        const nextPaintServer = inPaintServer || nonUsePaintServerTags.has(lEl.localName);
        if (lEl.namespaceURI === 'http://www.w3.org/2000/svg') {
          try {
            const cs = csOf(lEl);
            const pCs = !nextPaintServer && lEl.parentElement ? csOf(lEl.parentElement) : null;
            for (const p of retainedInheritedSvgProps) {
              const v = cs.getPropertyValue(p);
              if (v && (nextPaintServer || (lEl !== liveRoot && (!pCs || v !== pCs.getPropertyValue(p))))) cEl.style.setProperty(p,v);
            }
            for (const [p,initVal] of retainedNonInheritedSvgProps) {
              const v = cs.getPropertyValue(p);
              if (v && v !== initVal) cEl.style.setProperty(p,v);
            }
            // Preserve the winning geometry when the retained copy loses its original selectors.
            for (const [prop,initial] of svgPerShapeGeom) {
              const value = cs.getPropertyValue(prop);
              if (value && (value !== initial || lEl.hasAttribute(prop))) cEl.style.setProperty(prop,value,'important');
            }
            if (retainedSvgSizeTags.has(lEl.localName)) {
              const computed = lEl.computedStyleMap?.();
              for (const prop of ['width','height']) {
                // The resolved style can turn a percentage into a length in the old viewport.
                const value = computed?.get(prop)?.toString() || cs.getPropertyValue(prop);
                if (value && (value !== 'auto' || lEl.hasAttribute(prop))) cEl.style.setProperty(prop,value,'important');
              }
            }
          } catch {}
        }
        const lCh = lEl.children, cCh = cEl.children;
        for (let i = Math.min(lCh.length,cCh.length) - 1; i >= 0; i--) st.push([lCh[i],cCh[i],nextPaintServer]);
      }
    };
    const scanRefIdsInCss = (css,out) => {
      if (!css || !css.includes('#')) return;
      const addFrag = raw => {
        if (!raw) return;
        out.add(raw);
        try { out.add(decodeURIComponent(raw)); } catch {}
      };
      const re = /(["'])(?:\\[\s\S]|(?!\1)[^\\])*\1|#([^\s"'()\\,;{}]+)/g;
      let m;
      while ((m = re.exec(css)) !== null) {
        if (m[2]) {
          addFrag(stripCommentsAndUnescapeCss(m[2]));
        } else {
          const inner = stripCommentsAndUnescapeCss(m[0].slice(1,-1));
          if (!inner.includes('#')) continue;
          const local = extractLocalSvgRefFragment(inner);
          if (local !== null) addFrag(local);
          else if (inner.startsWith('#')) addFrag(inner.slice(1));
        }
      }
    };
    const scanRefIdsInElement = (el,out) => {
      const isSvgEl = el.namespaceURI === 'http://www.w3.org/2000/svg';
      for (const attr of el.attributes) {
        const val = attr.value;
        if (!val) continue;
        if (isSvgEl && el.localName !== 'a' && (attr.name === 'href' || attr.name === 'xlink:href' || attr.localName === 'href')) {
          const frag = extractLocalSvgRefFragment(val);
          if (frag !== null) {
            out.add(frag);
            try { out.add(decodeURIComponent(frag)); } catch {}
          }
        } else if (val.includes('#') && (attr.name === 'style' || (isSvgEl && svgUrlAttrs.has(attr.name)))) {
          scanRefIdsInCss(val,out);
        }
      }
    };
    const buildRetainedOmittedSvgDefs = (sourceRoot,targetDoc) => {
      if (!omitLightControls.size) return null;
      const initialKeptIds = new Set(), neededIds = new Set();
      for (const st = [sourceRoot]; st.length;) {
        const cur = st.pop();
        if (omitLightControls.has(cur) || isNonExportedScriptNode(cur) || isDisabledStyleNode(cur)) continue;
        if (cur.id) initialKeptIds.add(cur.id);
        if (cur.localName === 'style') {
          scanRefIdsInCss(readStyleElementCss(cur),neededIds);
          continue;
        }
        if (cur.namespaceURI === 'http://www.w3.org/1999/xhtml' && cur.localName === 'link' && hasRelToken(cur.getAttribute('rel'),'stylesheet')) {
          const ext = extractStylesheetLinkCss(cur);
          if (ext?.rawCss) scanRefIdsInCss(ext.rawCss,neededIds);
          continue;
        }
        if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
        scanRefIdsInElement(cur,neededIds);
        for (let i = cur.children.length - 1; i >= 0; i--) st.push(cur.children[i]);
      }
      const ownerDoc = sourceRoot.ownerDocument || document;
      if (ownerDoc.adoptedStyleSheets?.length) {
        for (const s of ownerDoc.adoptedStyleSheets) if (sheetMayApplyOnExport(s)) scanRefIdsInCss(serializeSheetRules(s),neededIds);
      }
      if (!neededIds.size) return null;
      const candidateMap = new Map();
      for (const st = [[sourceRoot,false]]; st.length;) {
        const [cur,inOmitted] = st.pop();
        if (isNonExportedScriptNode(cur) || isDisabledStyleNode(cur)) continue;
        if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
        const nextOmitted = inOmitted || omitLightControls.has(cur);
        if (nextOmitted && cur.namespaceURI === 'http://www.w3.org/2000/svg' && cur.id && !initialKeptIds.has(cur.id) && !candidateMap.has(cur.id)) {
          candidateMap.set(cur.id,cur);
        }
        for (let i = cur.children.length - 1; i >= 0; i--) st.push([cur.children[i],nextOmitted]);
      }
      if (!candidateMap.size) return null;
      const usedSet = new Set(), queue = [...neededIds];
      while (queue.length) {
        const id = queue.pop(), cand = candidateMap.get(id);
        if (!cand || usedSet.has(cand)) continue;
        usedSet.add(cand);
        const subRefs = new Set();
        for (const sub = [cand]; sub.length;) {
          const node = sub.pop();
          if (isNonExportedScriptNode(node) || isDisabledStyleNode(node)) continue;
          if (node.localName === 'template' && node.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
          scanRefIdsInElement(node,subRefs);
          for (let i = node.children.length - 1; i >= 0; i--) sub.push(node.children[i]);
        }
        for (const r of subRefs) if (!neededIds.has(r)) { neededIds.add(r); queue.push(r); }
      }
      if (!usedSet.size) return null;
      const seenIds = new Set(initialKeptIds), picked = [];
      const hasUsedAncestor = el => {
        for (let p = el.parentElement; p && p !== sourceRoot; p = p.parentElement) if (usedSet.has(p)) return true;
        return false;
      };
      const stripControlMarkers = rootEl => {
        for (const el of [rootEl,...rootEl.querySelectorAll('*')]) {
          el.removeAttribute('class');
          for (const attr of [...el.attributes]) {
            if (attr.name !== 'id' && (attr.name.startsWith('data-') || attr.name === 'role' || attr.name === 'tabindex' || attr.name === 'aria-haspopup')) {
              el.removeAttribute(attr.name);
            }
          }
        }
      };
      for (const cand of candidateMap.values()) {
        if (!usedSet.has(cand) || hasUsedAncestor(cand) || seenIds.has(cand.id)) continue;
        seenIds.add(cand.id);
        const cloned = targetDoc.importNode(cand,true);
        snapshotRetainedSvgStyles(cand,cloned);
        for (const sc of [...cloned.querySelectorAll('script,noscript,style')]) {
          if (sc.localName === 'style' || isNonExportedScriptNode(sc)) sc.remove();
        }
        stripControlMarkers(cloned);
        for (const sub of cloned.querySelectorAll('[id]')) {
          if (initialKeptIds.has(sub.id) || seenIds.has(sub.id)) sub.removeAttribute('id');
          else seenIds.add(sub.id);
        }
        if (/currentcolor/i.test(cloned.outerHTML || '')) {
          try { const c = csOf(cand).color; if (c && !cloned.style.color) cloned.style.color = c; } catch {}
        }
        picked.push([cand,cloned]);
      }
      if (!picked.length) return null;
      const holder = targetDoc.createElement('div');
      holder.setAttribute('data-archify-retained-defs','');
      holder.setAttribute('aria-hidden','true');
      holder.style.cssText = 'position:fixed!important;left:-100000px!important;top:0!important;width:0!important;height:0!important;overflow:hidden!important;contain:layout paint style!important;pointer-events:none!important';
      const byOwnerSvg = new Map();
      for (const [cand,cloned] of picked) {
        const ownerSvg = cand.ownerSVGElement || null;
        let list = byOwnerSvg.get(ownerSvg);
        if (!list) { list = []; byOwnerSvg.set(ownerSvg,list); }
        list.push(cloned);
      }
      for (const [ownerSvg,items] of byOwnerSvg) {
        const svgWrap = targetDoc.createElementNS('http://www.w3.org/2000/svg','svg');
        let vw = 0, vh = 0;
        if (ownerSvg) {
          const vbRaw = ownerSvg.getAttribute('viewBox');
          if (vbRaw !== null) {
            svgWrap.setAttribute('viewBox',vbRaw);
            const vbNums = vbRaw.trim().split(/[\s,]+/).map(Number);
            if (vbNums.length === 4 && vbNums[2] > 0 && vbNums[3] > 0) { vw = vbNums[2]; vh = vbNums[3]; }
          }
          if (ownerSvg.hasAttribute('preserveAspectRatio')) {
            svgWrap.setAttribute('preserveAspectRatio',ownerSvg.getAttribute('preserveAspectRatio'));
          }
          const oCs = csOf(ownerSvg), oRect = ownerSvg.getBoundingClientRect();
          const liveW = parseFloat(oCs.width) || oRect.width || (ownerSvg.hasAttribute('width') && ownerSvg.width?.baseVal?.value) || 0;
          const liveH = parseFloat(oCs.height) || oRect.height || (ownerSvg.hasAttribute('height') && ownerSvg.height?.baseVal?.value) || 0;
          if (liveW > 0) vw = liveW;
          if (liveH > 0) vh = liveH;
        }
        svgWrap.setAttribute('width',String(vw));
        svgWrap.setAttribute('height',String(vh));
        svgWrap.style.cssText = `display:block!important;width:${vw}px!important;height:${vh}px!important;overflow:hidden!important`;
        const defs = targetDoc.createElementNS('http://www.w3.org/2000/svg','defs');
        for (const cloned of items) defs.append(cloned);
        svgWrap.append(defs);
        holder.append(svgWrap);
      }
      return holder;
    };
    const cloneWithShadow = (sourceRoot,targetDoc) => {
      const nodeMap = new Map(), manualSlots = [], selectPairs = [], deferredSelected = [], scopeStyles = new Map(), targetWin = targetDoc.defaultView;
      const top = targetDoc.importNode(sourceRoot,false), stack = [];
      nodeMap.set(sourceRoot,top);
      const push = (nodes,target,inWrap,inDiff) => { for (let index = nodes.length - 1; index >= 0; index--) stack.push([nodes[index],target,inWrap,inDiff]); };
      if (sourceRoot.shadowRoot) {
        const topSr = top.shadowRoot || top.attachShadow({mode:'open',slotAssignment:sourceRoot.shadowRoot.slotAssignment || 'named'});
        topSr.replaceChildren();
        copyAdoptedSheets(sourceRoot.shadowRoot,topSr,targetWin);
        if (sourceRoot.shadowRoot.slotAssignment === 'manual') manualSlots.push([sourceRoot.shadowRoot,topSr]);
        push(sourceRoot.shadowRoot.childNodes,topSr,false,false);
      }
      push(sourceRoot.childNodes,top,false,false);
      const drainStack = () => {
        while (stack.length) {
          const [node,parent,inWrap,inDiff] = stack.pop();
          if (node.nodeType === 1 && (omitLightControls.has(node) || isNonExportedScriptNode(node) || isDisabledStyleNode(node))) continue;
          const copy = targetDoc.importNode(node,false);
          nodeMap.set(node,copy);
          if (node.nodeType === 1) {
            const copyScope = parent.getRootNode?.()?.host ? parent.getRootNode() : top;
            if (node.localName === 'style') {
              copy.removeAttribute('title');
              syncMediaAttr(copy);
              copy.textContent = readStyleElementCss(node);
              parent.append(copy);
              recordClonedStyleEntry(scopeStyles,copyScope,parent,node,copy);
              continue;
            }
            const htmlTag = node.namespaceURI === 'http://www.w3.org/1999/xhtml' ? node.localName : '';
            if (htmlTag === 'link' && hasRelToken(node.getAttribute('rel'),'stylesheet')) {
              const ext = extractStylesheetLinkCss(node);
              const linked = cloneInertStylesheetLink(node,targetDoc,ext);
              nodeMap.set(node,linked);
              parent.append(linked);
              if (ext !== null) recordExtractedLinkCss(scopeStyles,copyScope,ext,linked);
              continue;
            }
            if (node.localName === 'link' || htmlTag === 'source') syncMediaAttr(copy);
            if (htmlTag) syncFormControlState(node,copy,htmlTag);
            if (htmlTag === 'select') selectPairs.push([node,copy]);
            const nextDiff = inDiff || wrappingDiff.has(node);
            const nextWrap = inWrap || wrappingCode.has(node) || (nextDiff && htmlTag === 'code');
            if (lightHighlights.has(node)) copy.classList.remove('reader-highlight');
            if (lightFocusing.has(node)) copy.classList.remove('focusing');
            if (lightPreviewSvgs.has(node)) {
              copy.style.setProperty('min-width','0px','important');
              copy.style.setProperty('height','auto','important');
            }
            applyWrapStyles(node,copy,nextWrap);
            parent.append(copy);
            const sr = node.shadowRoot;
            if (sr) {
              const copySr = copy.shadowRoot || copy.attachShadow({mode:'open',slotAssignment:sr.slotAssignment || 'named'});
              copySr.replaceChildren();
              copyAdoptedSheets(sr,copySr,targetWin);
              if (sr.slotAssignment === 'manual') manualSlots.push([sr,copySr]);
              push(sr.childNodes,copySr,nextWrap,nextDiff);
            }
            if (htmlTag === 'selectedcontent' && !sr) deferredSelected.push([node,copy,nextWrap,nextDiff]);
            else if (htmlTag !== 'textarea') push(node.childNodes,copy,nextWrap,nextDiff);
          } else {
            parent.append(copy);
          }
        }
      };
      drainStack();
      for (const [liveSel,copySel] of selectPairs) {
        if (!liveSel.multiple) { try { copySel.selectedIndex = liveSel.selectedIndex; } catch {} }
      }
      while (deferredSelected.length) {
        const batch = deferredSelected.splice(0);
        for (const [scNode,scCopy,scWrap,scDiff] of batch) {
          scCopy.replaceChildren();
          push(scNode.childNodes,scCopy,scWrap,scDiff);
        }
        drainStack();
      }
      for (const [liveSr] of manualSlots) {
        for (const liveSlot of liveSr.querySelectorAll('slot')) {
          const copySlot = nodeMap.get(liveSlot);
          if (!copySlot || typeof copySlot.assign !== 'function') continue;
          const mapped = liveSlot.assignedNodes().map(n=>nodeMap.get(n)).filter(Boolean);
          if (mapped.length) copySlot.assign(...mapped);
        }
      }
      const docAdoptedSheets = flushScopeStyleEntries(scopeStyles,top,targetDoc,targetWin);
      const retainedDefs = buildRetainedOmittedSvgDefs(sourceRoot,targetDoc);
      if (retainedDefs) (top.querySelector('body') || top).append(retainedDefs);
      return {top,nodeMap,docAdoptedSheets};
    };
    const recreatedAnims = new WeakMap(), recreatedSet = new WeakSet();
    const syncStagedAnimations = (doc,nodeMap) => {
      const revMap = new Map();
      for (const [liveNode,copyNode] of nodeMap.entries()) revMap.set(copyNode,liveNode);
      const liveAnims = [...(document.getAnimations?.() || []).filter(isExportedAnim)];
      for (const el of allDeep('*',root)) {
        if (el.shadowRoot?.getAnimations) {
          for (const la of el.shadowRoot.getAnimations()) if (isExportedAnim(la)) liveAnims.push(la);
        }
      }
      const copyAnims = [...(doc.getAnimations?.() || [])];
      for (const el of allDeep('*',doc)) {
        if (el.shadowRoot?.getAnimations) copyAnims.push(...el.shadowRoot.getAnimations());
      }
      const usedLive = new Set();
      for (const ca of copyAnims) {
        if (recreatedSet.has(ca)) continue;
        const copyTarget = ca.effect?.target, liveTarget = copyTarget ? revMap.get(copyTarget) : null;
        const pseudo = ca.effect?.pseudoElement || null;
        let matched = null;
        if (liveTarget?.getAnimations) {
          for (const la of liveTarget.getAnimations()) {
            if (usedLive.has(la) || !isExportedAnim(la) || (la.effect?.pseudoElement || null) !== pseudo) continue;
            if ((ca.animationName && la.animationName === ca.animationName)
              || (ca.transitionProperty && la.transitionProperty === ca.transitionProperty)) {
              matched = la;
              usedLive.add(la);
              break;
            }
          }
        }
        if (matched && matched.currentTime !== null) {
          try {
            if (Number.isFinite(matched.playbackRate) && matched.playbackRate !== 0) ca.playbackRate = matched.playbackRate;
            ca.pause();
            ca.currentTime = matched.currentTime;
          } catch {}
        } else {
          try { ca.cancel(); } catch {}
        }
      }
      for (const la of liveAnims) {
        if (usedLive.has(la)) continue;
        if (typeof la.animationName === 'string' || typeof la.transitionProperty === 'string') continue;
        const copyTarget = nodeMap.get(la.effect?.target);
        if (!copyTarget || typeof copyTarget.animate !== 'function' || typeof la.effect?.getKeyframes !== 'function' || typeof la.effect?.getTiming !== 'function') continue;
        try {
          let ca = recreatedAnims.get(la);
          if (!ca) {
            const rawTiming = la.effect.getTiming();
            const opts = {...rawTiming};
            if (la.effect.pseudoElement) opts.pseudoElement = la.effect.pseudoElement;
            if (la.effect.composite) opts.composite = la.effect.composite;
            if (la.effect.iterationComposite) opts.iterationComposite = la.effect.iterationComposite;
            if (typeof la.currentTime !== 'number') {
              const ct = la.effect.getComputedTiming?.();
              const prog = typeof ct?.progress === 'number' ? ct.progress : 0;
              ca = copyTarget.animate(la.effect.getKeyframes(),{duration:1000,fill:'both',...(opts.pseudoElement ? {pseudoElement:opts.pseudoElement} : {}),...(opts.composite ? {composite:opts.composite} : {})});
              ca.pause();
              ca.currentTime = prog * 1000;
            } else {
              ca = copyTarget.animate(la.effect.getKeyframes(),opts);
            }
            recreatedAnims.set(la,ca);
            recreatedSet.add(ca);
          }
          if (typeof la.currentTime === 'number') {
            if (Number.isFinite(la.playbackRate) && la.playbackRate !== 0) ca.playbackRate = la.playbackRate;
            ca.pause();
            ca.currentTime = la.currentTime;
          }
        } catch {}
      }
    };
    const collectFontFaceCss = (doc,win) => {
      const scanShadowNames = (rules,srScope,seenSheets = new Set()) => {
        if (!rules || !srScope) return;
        for (let index = 0; index < rules.length; index++) {
          const rule = rules[index];
          const txt = rule.cssText || '';
          if (rule.media?.mediaText?.trim() && !win.matchMedia?.(rewriteScriptingMedia(rule.media.mediaText))?.matches) continue;
          if (rule.type === 12 && typeof rule.conditionText === 'string' && win.CSS?.supports && !win.CSS.supports(rule.conditionText)) continue;
          if (rule.styleSheet) {
            if (typeof rule.supportsText === 'string' && rule.supportsText.trim() && win.CSS?.supports && !win.CSS.supports(rule.supportsText)) continue;
            if (!seenSheets.has(rule.styleSheet)) {
              const nextSeen = new Set(seenSheets);
              nextSeen.add(rule.styleSheet);
              try { scanShadowNames(rule.styleSheet.cssRules,srScope,nextSeen); } catch {}
            }
            continue;
          }
          const csMatch = txt.match(/^@counter-style\s+([^\s{]+)/i);
          if (csMatch) {
            srScope.counters.add(rule.name || csMatch[1]);
          } else if (/^@font-palette-values\b/i.test(txt)) {
            const fpMatch = txt.match(/^@font-palette-values\s+(--[^\s{]+)/i);
            if (fpMatch) srScope.palettes.add(rule.name || fpMatch[1]);
          } else if (rule.type === 5 || /^@font-face\b/i.test(txt)) {
            const fam = (rule.style?.getPropertyValue('font-family') || '').trim().replace(/^["']|["']$/g,'').toLowerCase();
            if (fam && !srScope.fonts.has(fam)) srScope.fonts.set(fam,`${srScope.prefix}ff-${srScope.fonts.size + 1}`);
          } else if (rule.cssRules?.length) {
            scanShadowNames(rule.cssRules,srScope,seenSheets);
          }
        }
      };
      const rewriteNamedAtRule = (rule,srScope) => {
        let txt = rule.cssText || '';
        if (!srScope) return txt;
        if (/^@counter-style\b/i.test(txt)) {
          txt = txt.replace(/^(@counter-style\s+)([^\s{]+)/i,(_,p1,name)=>`${p1}${srScope.prefix}${name}`);
          if (srScope.counters.size) {
            txt = txt.replace(/\b(extends\s+)([A-Za-z0-9_-]+)/gi,(m,p1,name)=>srScope.counters.has(name) ? `${p1}${srScope.prefix}${name}` : m);
            txt = txt.replace(/\b(fallback\s*:\s*)([A-Za-z0-9_-]+)/gi,(m,p1,name)=>srScope.counters.has(name) ? `${p1}${srScope.prefix}${name}` : m);
          }
          return txt;
        }
        if (/^@font-palette-values\b/i.test(txt)) {
          txt = txt.replace(/^(@font-palette-values\s+--)([^\s{]+)/i,(_,p1,rest)=>`${p1}${srScope.prefix}${rest}`);
          if (srScope.fonts.size) {
            txt = txt.replace(/(\bfont-family\s*:\s*)([^;\}]+)/gi,(m,p1,rawFam)=>{
              const unq = rawFam.trim().replace(/^["']|["']$/g,'').toLowerCase();
              return srScope.fonts.has(unq) ? `${p1}"${srScope.fonts.get(unq)}"` : m;
            });
          }
          return txt;
        }
        if ((rule.type === 5 || /^@font-face\b/i.test(txt)) && srScope.fonts.size) {
          return txt.replace(/(\bfont-family\s*:\s*)([^;\}]+)/gi,(m,p1,rawFam)=>{
            const unq = rawFam.trim().replace(/^["']|["']$/g,'').toLowerCase();
            return srScope.fonts.has(unq) ? `${p1}"${srScope.fonts.get(unq)}"` : m;
          });
        }
        if (/^@font-feature-values\b/i.test(txt) && srScope.fonts.size) {
          return txt.replace(/^(@font-feature-values\s+)([^{]+)(\{)/i,(_,p1,fams,p3)=>{
            const mapped = splitCssSelectorList(fams).map(part=>{
              const unq = part.replace(/^["']|["']$/g,'').trim().toLowerCase();
              return srScope.fonts.has(unq) ? `"${srScope.fonts.get(unq)}"` : part;
            }).join(', ');
            return `${p1}${mapped}${p3}`;
          });
        }
        return txt;
      };
      const visit = (rules,srScope,seenSheets = new Set()) => {
        if (!rules) return '';
        let chunk = '';
        for (let index = 0; index < rules.length; index++) {
          const rule = rules[index];
          const txt = rule.cssText || '';
          if (!rule.cssRules && !rule.styleSheet && /^@layer\b[^;{]*;\s*$/i.test(txt)) {
            chunk += txt;
            continue;
          }
          if (rule.styleSheet) {
            if (rule.media?.mediaText?.trim() && !win.matchMedia?.(rewriteScriptingMedia(rule.media.mediaText))?.matches) continue;
            if (typeof rule.supportsText === 'string' && rule.supportsText.trim() && win.CSS?.supports && !win.CSS.supports(rule.supportsText)) continue;
            if (!seenSheets.has(rule.styleSheet)) {
              const nextSeen = new Set(seenSheets);
              nextSeen.add(rule.styleSheet);
              let imported = '';
              try { imported = visit(rule.styleSheet.cssRules,srScope,nextSeen); } catch {}
              if (imported) {
                const ln = rule.layerName;
                chunk += ln !== null && ln !== undefined ? `@layer${ln ? ` ${ln}` : ''}{${imported}}` : imported;
              }
            }
            continue;
          }
          if (rule.media?.mediaText?.trim()) {
            if (!win.matchMedia?.(rewriteScriptingMedia(rule.media.mediaText))?.matches) continue;
            if (rule.cssRules?.length) chunk += visit(rule.cssRules,srScope,seenSheets);
            continue;
          }
          if (rule.type === 12 && typeof rule.conditionText === 'string') {
            if (win.CSS?.supports && !win.CSS.supports(rule.conditionText)) continue;
            if (rule.cssRules?.length) chunk += visit(rule.cssRules,srScope,seenSheets);
            continue;
          }
          if (rule.type === 5 || rule.type === 11 || rule.type === 14 || /^@(?:font-face|counter-style|font-palette-values|font-feature-values)\b/i.test(txt)) {
            chunk += rewriteNamedAtRule(rule,srScope);
          } else if (rule.cssRules?.length) {
            const inner = visit(rule.cssRules,srScope,seenSheets);
            if (inner) {
              const brace = !rule.selectorText ? txt.indexOf('{') : -1;
              const atHead = brace > 0 ? txt.slice(0,brace).trim() : '';
              chunk += /^@layer\b/i.test(atHead) ? `${atHead}{${inner}}` : inner;
            }
          }
        }
        return chunk;
      };
      let out = '';
      const appendFontPiece = s => {
        if (!s || !sheetAppliesIn(s,win)) return;
        let rules = null;
        try { rules = s.cssRules; } catch {}
        if (!rules) return;
        return rules;
      };
      const visitScope = scope => {
        const srScope = scope.host ? shadowScopeFor(scope) : null;
        const sheets = [...(scope.styleSheets || []),...(scope.adoptedStyleSheets || [])];
        if (srScope) {
          for (const s of sheets) { const r = appendFontPiece(s); if (r) scanShadowNames(r,srScope); }
        }
        for (const s of sheets) {
          const r = appendFontPiece(s);
          if (r) {
            const piece = visit(r,srScope);
            if (piece) { chargeExportStyleBytes(utf8Len(piece)); out += piece; }
          }
        }
      };
      visitScope(doc);
      for (const el of allDeep('*',doc)) if (el.shadowRoot) visitScope(el.shadowRoot);
      return out;
    };
    const findOuterPseudoElementIndex = sel => {
      let pDepth = 0, bDepth = 0, quote = '';
      for (let i = 0; i < sel.length - 1; i++) {
        const ch = sel[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = '';
        } else if (ch === '\\') i++;
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') pDepth++;
        else if (ch === ')' && pDepth > 0) pDepth--;
        else if (ch === '[') bDepth++;
        else if (ch === ']' && bDepth > 0) bDepth--;
        else if (ch === ':' && sel[i + 1] === ':' && pDepth === 0 && bDepth === 0) return i;
      }
      return -1;
    };
    const computeSelectorSpecificity = (rawSel,depth = 0) => {
      if (depth > 16 || !rawSel) return [0,0,0];
      let norm = '';
      for (let i = 0; i < rawSel.length; i++) {
        const ch = rawSel[i];
        if (ch === '"' || ch === "'") {
          i++;
          while (i < rawSel.length) {
            if (rawSel[i] === '\\') i += 2;
            else if (rawSel[i] === ch) break;
            else i++;
          }
          norm += '""';
        } else if (ch === '[') {
          let q = '';
          i++;
          while (i < rawSel.length) {
            const c = rawSel[i];
            if (q) {
              if (c === '\\') i++;
              else if (c === q) q = '';
            } else if (c === '"' || c === "'") q = c;
            else if (c === '\\') i++;
            else if (c === ']') break;
            i++;
          }
          norm += '\x01';
        } else {
          norm += ch;
        }
      }
      const cmpSpec = (x,y) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);
      const maxListSpec = listStr => {
        let best = [0,0,0];
        for (const item of splitCssSelectorList(listStr)) {
          const sp = computeSelectorSpecificity(item,depth + 1);
          if (cmpSpec(sp,best) > 0) best = sp;
        }
        return best;
      };
      const readIdent = pos => {
        let j = pos;
        while (j < norm.length) {
          const c = norm[j];
          if (c === '\\') j += 2;
          else if (/[a-zA-Z0-9_\u0080-\uffff-]/.test(c)) j++;
          else break;
        }
        return j;
      };
      const readParenEnd = openPos => {
        let d = 0, q = '';
        for (let j = openPos; j < norm.length; j++) {
          const c = norm[j];
          if (q) {
            if (c === '\\') j++;
            else if (c === q) q = '';
          } else if (c === '"' || c === "'") q = c;
          else if (c === '\\') j++;
          else if (c === '(') d++;
          else if (c === ')') { d--; if (d === 0) return j; }
        }
        return norm.length - 1;
      };
      let a = 0, b = 0, c = 0, i = 0;
      while (i < norm.length) {
        const ch = norm[i];
        if (ch === '\x01') { b++; i++; continue; }
        if (ch === '#') {
          const end = readIdent(i + 1);
          if (end > i + 1) a++;
          i = Math.max(i + 1,end);
          continue;
        }
        if (ch === '.') {
          const end = readIdent(i + 1);
          if (end > i + 1) b++;
          i = Math.max(i + 1,end);
          continue;
        }
        if (ch === ':') {
          if (norm[i + 1] === ':') {
            const end = readIdent(i + 2);
            const name = norm.slice(i + 2,end).toLowerCase();
            i = Math.max(i + 2,end);
            if (norm[i] === '(') {
              const close = readParenEnd(i);
              const inner = norm.slice(i + 1,close);
              i = close + 1;
              c++;
              if (name === 'slotted') {
                const sub = computeSelectorSpecificity(inner,depth + 1);
                a += sub[0]; b += sub[1]; c += sub[2];
              }
            } else if (name) {
              c++;
            }
            continue;
          }
          const end = readIdent(i + 1);
          const name = norm.slice(i + 1,end).toLowerCase();
          i = Math.max(i + 1,end);
          if (norm[i] === '(') {
            const close = readParenEnd(i);
            const inner = norm.slice(i + 1,close);
            i = close + 1;
            if (name === 'where') {
              continue;
            } else if (name === 'is' || name === 'not' || name === 'has' || name === 'matches' || name === '-webkit-any' || name === '-moz-any') {
              const sub = maxListSpec(inner);
              a += sub[0]; b += sub[1]; c += sub[2];
            } else if (name === 'nth-child' || name === 'nth-last-child') {
              b++;
              let topOf = -1, pd = 0, q = '';
              for (let k = 0; k < inner.length - 3; k++) {
                const ic = inner[k];
                if (q) { if (ic === '\\') k++; else if (ic === q) q = ''; }
                else if (ic === '"' || ic === "'") q = ic;
                else if (ic === '(') pd++;
                else if (ic === ')' && pd > 0) pd--;
                else if (pd === 0 && /\s/.test(ic) && /^of\s/i.test(inner.slice(k + 1))) { topOf = k + 3; break; }
              }
              if (topOf > 0) {
                const sub = maxListSpec(inner.slice(topOf));
                a += sub[0]; b += sub[1]; c += sub[2];
              }
            } else if (name === 'host' || name === 'host-context') {
              b++;
              const sub = computeSelectorSpecificity(inner,depth + 1);
              a += sub[0]; b += sub[1]; c += sub[2];
            } else {
              b++;
            }
          } else if (name === 'before' || name === 'after' || name === 'first-line' || name === 'first-letter') {
            c++;
          } else if (name) {
            b++;
          }
          continue;
        }
        if (ch === '*') {
          i++;
          if (norm[i] === '|' && norm[i + 1] !== '|') i++;
          continue;
        }
        if (ch === '|' && norm[i + 1] !== '|') { i++; continue; }
        const end = readIdent(i);
        if (end > i) {
          if (norm[end] === '|' && norm[end + 1] !== '|') {
            i = end + 1;
            continue;
          }
          c++;
          i = end;
          continue;
        }
        i++;
      }
      return [Math.min(32,a),Math.min(32,b),Math.min(32,c)];
    };
    const collectControlPseudoCss = (doc,win) => {
      const probeVar = `--archify-scp${shadowNonce}`;
      const skipStandardPseudoRe = /^::(?:before|after|first-line|first-letter|marker|backdrop)\b/i;
      const readBalancedCloseParen = (str,openIdx) => {
        if (str[openIdx] !== '(') return -1;
        let d = 0, b = 0, q = '';
        for (let i = openIdx; i < str.length; i++) {
          const ch = str[i];
          if (q) {
            if (ch === '\\') i++;
            else if (ch === q) q = '';
          } else if (ch === '\\') i++;
          else if (ch === '"' || ch === "'") q = ch;
          else if (ch === '[') b++;
          else if (ch === ']' && b > 0) b--;
          else if (b === 0 && ch === '(') d++;
          else if (b === 0 && ch === ')') { d--; if (d === 0) return i; }
        }
        return -1;
      };
      const queryInScope = (scope,ownerNode,scopeChain,sel,includeOmitted = false) => {
        const res = [];
        if (scopeChain.length || (scope.host && /:host\b/i.test(sel))) {
          const probeStyle = doc.createElement('style');
          const wrapped = scopeChain.reduceRight((acc,sh)=>`${sh}{${acc}}`,`:is(${sel}):not(#archify-sp${shadowNonce}){${probeVar}:1!important}`);
          probeStyle.textContent = `*,:host{${probeVar}:0!important}${wrapped}`;
          if (ownerNode?.parentNode) ownerNode.after(probeStyle);
          else (scope.host ? scope : (doc.head || doc.documentElement)).append(probeStyle);
          try {
            if (scope.host && (includeOmitted || !omitLightControls.has(scope.host)) && csOf(scope.host).getPropertyValue(probeVar).trim() === '1') {
              res.push(scope.host);
            }
            for (const el of scope.querySelectorAll('*')) {
              if ((includeOmitted || !omitLightControls.has(el)) && csOf(el).getPropertyValue(probeVar).trim() === '1') res.push(el);
            }
          } catch {} finally {
            probeStyle.remove();
          }
        } else {
          try {
            for (const el of scope.querySelectorAll(sel)) if (includeOmitted || !omitLightControls.has(el)) res.push(el);
          } catch {}
        }
        return res;
      };
      const collectPartTargets = (hostEl,reqParts,extraQual,outList,activeMap = null,depth = 0) => {
        if (depth > 16 || !hostEl?.shadowRoot) return;
        for (const el of hostEl.shadowRoot.querySelectorAll('*')) {
          const rawPart = el.getAttribute('part');
          if (rawPart) {
            const own = rawPart.trim().split(/\s+/).filter(Boolean);
            let exposed = null;
            if (!activeMap) {
              exposed = new Set(own);
            } else {
              exposed = new Set();
              for (const p of own) {
                const mapped = activeMap.get(p);
                if (mapped) for (const mp of mapped) exposed.add(mp);
              }
            }
            if (reqParts.every(rp=>exposed.has(rp)) && !omitLightControls.has(el)) {
              let ok = true;
              if (extraQual) { try { ok = el.matches(extraQual); } catch { ok = false; } }
              if (ok && !outList.includes(el)) outList.push(el);
            }
          }
          if (el.shadowRoot && el.hasAttribute('exportparts')) {
            const nextMap = new Map();
            for (const entry of (el.getAttribute('exportparts') || '').split(',')) {
              const seg = entry.trim();
              if (!seg) continue;
              const colon = seg.indexOf(':');
              const innerName = (colon < 0 ? seg : seg.slice(0,colon)).trim();
              const outerName = (colon < 0 ? seg : seg.slice(colon + 1)).trim();
              if (!innerName || !outerName) continue;
              const targets = activeMap ? activeMap.get(outerName) : [outerName];
              if (!targets) continue;
              let bucket = nextMap.get(innerName);
              if (!bucket) { bucket = new Set(); nextMap.set(innerName,bucket); }
              for (const t of targets) bucket.add(t);
            }
            if (nextMap.size) collectPartTargets(el,reqParts,extraQual,outList,nextMap,depth + 1);
          }
        }
      };
      const visit = (rules,scope,srIds,ownerNode,parentSel = '',scopeChain = [],seenSheets = new Set()) => {
        if (!rules) return '';
        let chunk = '';
        for (let index = 0; index < rules.length; index++) {
          const rule = rules[index];
          const cssText = rule.cssText || '';
          if (!rule.cssRules && !rule.styleSheet && /^@layer\b[^;{]*;\s*$/i.test(cssText)) {
            chunk += cssText;
            continue;
          }
          if (rule.styleSheet) {
            if (rule.media?.mediaText?.trim() && !win.matchMedia?.(rewriteScriptingMedia(rule.media.mediaText))?.matches) continue;
            if (typeof rule.supportsText === 'string' && rule.supportsText.trim() && win.CSS?.supports && !win.CSS.supports(rule.supportsText)) continue;
            if (!seenSheets.has(rule.styleSheet)) {
              const nextSeen = new Set(seenSheets);
              nextSeen.add(rule.styleSheet);
              let imported = '';
              try { imported = visit(rule.styleSheet.cssRules,scope,srIds,ownerNode,parentSel,scopeChain,nextSeen); } catch {}
              if (imported) {
                const ln = rule.layerName;
                chunk += ln !== null && ln !== undefined ? `@layer${ln ? ` ${ln}` : ''}{${imported}}` : imported;
              }
            }
            continue;
          }
          if (rule.media?.mediaText?.trim()) {
            if (!win.matchMedia?.(rewriteScriptingMedia(rule.media.mediaText))?.matches) continue;
            if (rule.cssRules?.length) chunk += visit(rule.cssRules,scope,srIds,ownerNode,parentSel,scopeChain,seenSheets);
            continue;
          }
          if (rule.type === 12 && typeof rule.conditionText === 'string') {
            if (win.CSS?.supports && !win.CSS.supports(rule.conditionText)) continue;
            if (rule.cssRules?.length) chunk += visit(rule.cssRules,scope,srIds,ownerNode,parentSel,scopeChain,seenSheets);
            continue;
          }
          const nextParentSel = rule.selectorText
            ? (parentSel ? (rule.selectorText.includes('&') ? rule.selectorText.replace(/&/g,`:is(${parentSel})`) : `:is(${parentSel}) ${rule.selectorText}`) : rule.selectorText)
            : parentSel;
          if (rule.selectorText && rule.style?.cssText && nextParentSel.includes('::')) {
            let rawDecls = rule.style.cssText;
            const srScope = scope.host ? shadowScopeFor(scope) : null;
            if (srScope && (srScope.fonts.size || srScope.palettes.size || srScope.counters.size)) {
              for (const prop of ['font-family','font-palette','list-style-type','content']) {
                const pv = rule.style.getPropertyValue(prop);
                if (pv) {
                  const nextPv = rewriteShadowScopedVal(prop,pv,srScope);
                  if (nextPv !== pv) {
                    const prio = rule.style.getPropertyPriority(prop);
                    rawDecls += `;${prop}:${nextPv}${prio ? '!important' : ''}`;
                  }
                }
              }
            }
            if (srIds) rawDecls = rewriteCssUrls(rawDecls,srIds);
            if (rawDecls.length >= 256) {
              let compactDecls = '';
              for (let di = 0; di < rule.style.length; di++) {
                const dp = rule.style[di];
                let dv = rule.style.getPropertyValue(dp);
                if (!dv) continue;
                if (srScope && ['font-family','font-palette','list-style-type','content'].includes(dp)) dv = rewriteShadowScopedVal(dp,dv,srScope);
                if (srIds && dv.includes('#')) dv = rewriteCssUrls(dv,srIds);
                if (dv.length >= 256) dv = internLargeCssVal(dv);
                const prio = rule.style.getPropertyPriority(dp);
                compactDecls += `${dp}:${dv}${prio ? '!important' : ''};`;
              }
              if (compactDecls) rawDecls = compactDecls;
            }
            if (rawDecls) {
              for (const sel of splitCssSelectorList(nextParentSel)) {
                const pIdx = findOuterPseudoElementIndex(sel);
                if (pIdx < 0) continue;
                const rawBase = sel.slice(0,pIdx);
                const pseudoSuffix = sel.slice(pIdx).trim();
                let matched = [];
                let specPrefix = '';
                let finalPseudo = pseudoSuffix;
                if (/^::slotted\(/i.test(pseudoSuffix)) {
                  if (!scope.host) continue;
                  const closeIdx = readBalancedCloseParen(pseudoSuffix,9);
                  if (closeIdx < 0) continue;
                  const slottedInner = pseudoSuffix.slice(10,closeIdx).trim();
                  if (!slottedInner) continue;
                  const tail = pseudoSuffix.slice(closeIdx + 1);
                  const pIdx2 = findOuterPseudoElementIndex(tail);
                  if (pIdx2 < 0) continue;
                  const extraQual = tail.slice(0,pIdx2).trim();
                  const realPseudo = tail.slice(pIdx2).trim();
                  if (skipStandardPseudoRe.test(realPseudo)) continue;
                  const slotSel = !rawBase.trim() ? 'slot' : /[\s>+~]$/.test(rawBase) ? `${rawBase}slot` : rawBase.trim();
                  const slots = queryInScope(scope,ownerNode,scopeChain,slotSel,true);
                  const matchSel = `:is(${slottedInner})${extraQual}`;
                  for (const slotEl of slots) {
                    if (slotEl.localName !== 'slot' || slotEl.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
                    if (!slotEl.assignedNodes().length) continue;
                    for (const cand of slotEl.assignedElements({flatten:true})) {
                      if (omitLightControls.has(cand) || matched.includes(cand)) continue;
                      try { if (cand.matches(matchSel)) matched.push(cand); } catch {}
                    }
                  }
                  specPrefix = sel.slice(0,pIdx + closeIdx + 1 + pIdx2);
                  finalPseudo = realPseudo;
                } else if (/^::part\(/i.test(pseudoSuffix)) {
                  const closeIdx = readBalancedCloseParen(pseudoSuffix,6);
                  if (closeIdx < 0) continue;
                  const reqParts = pseudoSuffix.slice(7,closeIdx).trim().split(/\s+/).filter(Boolean);
                  if (!reqParts.length) continue;
                  const tail = pseudoSuffix.slice(closeIdx + 1);
                  const pIdx2 = findOuterPseudoElementIndex(tail);
                  if (pIdx2 < 0) continue;
                  const extraQual = tail.slice(0,pIdx2).trim();
                  const realPseudo = tail.slice(pIdx2).trim();
                  if (skipStandardPseudoRe.test(realPseudo)) continue;
                  const hostSel = !rawBase.trim() ? '*' : /[\s>+~]$/.test(rawBase) ? `${rawBase}*` : rawBase.trim();
                  const hosts = queryInScope(scope,ownerNode,scopeChain,hostSel,true);
                  for (const h of hosts) {
                    if (h !== scope.host) collectPartTargets(h,reqParts,extraQual,matched);
                  }
                  specPrefix = sel.slice(0,pIdx + closeIdx + 1 + pIdx2);
                  finalPseudo = realPseudo;
                } else {
                  if (skipStandardPseudoRe.test(pseudoSuffix)) continue;
                  const baseSel = !rawBase.trim() ? '*' : /[\s>+~]$/.test(rawBase) ? `${rawBase}*` : rawBase.trim();
                  matched = queryInScope(scope,ownerNode,scopeChain,baseSel,false);
                  specPrefix = baseSel;
                }
                if (!matched.length) continue;
                const cpId = String(++cpSeq);
                for (const el of matched) {
                  const prev = el.getAttribute(cpAttr);
                  chargeExportStyleBytes(prev ? cpId.length + 1 : cpAttr.length + cpId.length + 4);
                  el.setAttribute(cpAttr,prev ? `${prev} ${cpId}` : cpId);
                }
                const [ids,classes,tags] = computeSelectorSpecificity(specPrefix);
                const specSel = `[${cpAttr}~="${cpId}"]${`:not(#archify-sp${shadowNonce})`.repeat(ids)}${`[${cpAttr}~="${cpId}"]`.repeat(classes)}${':not(archify-sp-tag)'.repeat(tags)}${finalPseudo}`;
                const rulePiece = `${specSel}{${rawDecls}}`;
                chargeExportStyleBytes(utf8Len(rulePiece));
                chunk += rulePiece;
              }
            }
          }
          if (rule.cssRules?.length) {
            const brace = !rule.selectorText ? cssText.indexOf('{') : -1;
            const atHead = brace > 0 ? cssText.slice(0,brace).trim() : '';
            const isAtScope = /^@scope\b/i.test(atHead);
            let scId = '';
            if (isAtScope) {
              let hasExplicitStart = typeof rule.start === 'string' && rule.start.trim().length > 0;
              if (rule.start === undefined) {
                const afterKw = atHead.slice(6).trimStart();
                hasExplicitStart = afterKw.startsWith('(');
              }
              const scopeRoots = [];
              if (hasExplicitStart) {
                const probeStyle = doc.createElement('style');
                const wrapped = [...scopeChain,atHead].reduceRight((acc,sh)=>`${sh}{${acc}}`,`:scope:not(#archify-sp${shadowNonce}){${probeVar}:1!important}`);
                probeStyle.textContent = `*,:host{${probeVar}:0!important}${wrapped}`;
                if (ownerNode?.parentNode) ownerNode.after(probeStyle);
                else (scope.host ? scope : (doc.head || doc.documentElement)).append(probeStyle);
                try {
                  if (scope.host && !omitLightControls.has(scope.host) && csOf(scope.host).getPropertyValue(probeVar).trim() === '1') {
                    scopeRoots.push(scope.host);
                  }
                  for (const el of scope.querySelectorAll('*')) {
                    if (!omitLightControls.has(el) && csOf(el).getPropertyValue(probeVar).trim() === '1') scopeRoots.push(el);
                  }
                } catch {} finally {
                  probeStyle.remove();
                }
              } else {
                const impRoot = ownerNode?.parentElement || (scope.host ? scope.host : doc.documentElement);
                if (impRoot && !omitLightControls.has(impRoot)) scopeRoots.push(impRoot);
              }
              if (!scopeRoots.length) continue;
              scId = String(++scSeq);
              for (const rEl of scopeRoots) {
                const prev = rEl.getAttribute(scAttr);
                chargeExportStyleBytes(prev ? scId.length + 1 : scAttr.length + scId.length + 4);
                rEl.setAttribute(scAttr,prev ? `${prev} ${scId}` : scId);
              }
            }
            const nextScopes = isAtScope ? [...scopeChain,atHead] : scopeChain;
            const inner = visit(rule.cssRules,scope,srIds,ownerNode,nextParentSel,nextScopes,seenSheets);
            if (inner) {
              if (isAtScope && scId) {
                const scopeHead = `@scope ([${scAttr}~="${scId}"])`;
                chargeExportStyleBytes(utf8Len(scopeHead) + 2);
                chunk += `${scopeHead}{${inner}}`;
              } else {
                chunk += /^@(?:container|layer)\b/i.test(atHead) ? `${atHead}{${inner}}` : inner;
              }
            }
          }
        }
        return chunk;
      };
      let out = '';
      let maxDepth = 0;
      const readSheetRulesSafe = s => {
        if (!sheetAppliesIn(s,win)) return null;
        try { return s.cssRules; } catch { return null; }
      };
      const visitScope = (scope,depth) => {
        const srIds = scope.host ? shadowIdsFor(scope) : null;
        let scopeChunk = '';
        for (const s of scope.styleSheets || []) { const r = readSheetRulesSafe(s); if (r) scopeChunk += visit(r,scope,srIds,s.ownerNode,'',[]); }
        for (const s of scope.adoptedStyleSheets || []) { const r = readSheetRulesSafe(s); if (r) scopeChunk += visit(r,scope,srIds,null,'',[]); }
        if (!scopeChunk) return;
        if (depth > 0) {
          if (depth > maxDepth) maxDepth = depth;
          out += `@layer archify-cp${shadowNonce}-d${depth}{${scopeChunk}}`;
        } else {
          out += scopeChunk;
        }
      };
      visitScope(doc,0);
      for (const el of allDeep('*',doc)) {
        if (el.shadowRoot) {
          let d = 0;
          for (let cur = el.shadowRoot; cur?.host; cur = cur.host.getRootNode?.()) d++;
          visitScope(el.shadowRoot,Math.max(1,d));
        }
      }
      if (maxDepth > 0) {
        const order = Array.from({length:maxDepth},(_,i)=>`archify-cp${shadowNonce}-d${maxDepth - i}`).join(',');
        out = `@layer ${order};${out}`;
      }
      return out;
    };
    const cloneRendered = (sourceRoot,inlineAll = false) => {
      const top = document.importNode(sourceRoot,false), stack = [], selectPairs = [], deferredSelected = [], scopeStyles = new Map();
      const push = (nodes,target,styled,inWrap,inDiff,inSvgDefs) => { for (let index = nodes.length - 1; index >= 0; index--) stack.push([nodes[index],target,styled,inWrap,inDiff,inSvgDefs]); };
      const topSr = sourceRoot.shadowRoot;
      const topStyled = inlineAll || Boolean(topSr);
      if (topStyled) { sawShadow = true; top.setAttribute('data-export-shadow',''); inlineComputed(sourceRoot,top); attachPseudos(sourceRoot,top,null); }
      push((topSr || sourceRoot).childNodes,top,topStyled,false,false,false);
      const drainStack = () => {
        while (stack.length) {
          const [node,parent,styled,inWrap,inDiff,inSvgDefs] = stack.pop();
          if (node.nodeType === 1) {
            if (omitLightControls.has(node) || isNonExportedScriptNode(node) || isDisabledStyleNode(node)) continue;
            const htmlTag = node.namespaceURI === 'http://www.w3.org/1999/xhtml' ? node.localName : '';
            const rootNode = node.getRootNode();
            const inShadow = Boolean(rootNode?.host);
            if (inlineAll && node.localName === 'style') continue;
            if (inShadow && node.localName === 'style') continue;
            if (inShadow && htmlTag === 'link') {
              if (csOf(node).display === 'none') continue;
              sawShadow = true;
              const srIds = shadowIdsFor(rootNode);
              const lnkBox = document.createElement('span');
              lnkBox.setAttribute('data-export-shadow','');
              inlineComputed(node,lnkBox,srIds);
              if (srIds) rewriteShadowElementIds(node,lnkBox,srIds);
              parent.append(lnkBox);
              continue;
            }
            const nextDiff = inDiff || wrappingDiff.has(node);
            const nextWrap = inWrap || wrappingCode.has(node) || (nextDiff && htmlTag === 'code');
            if (!inSvgDefs && (inShadow || styled) && node.namespaceURI === 'http://www.w3.org/2000/svg' && node.localName === 'use') {
              sawShadow = true;
              const srIds = inShadow ? shadowIdsFor(rootNode) : null;
              const expanded = expandShadowUse(node,inShadow ? rootNode : viewDoc,srIds);
              if (expanded) {
                parent.append(expanded);
                continue;
              }
            }
            if (inShadow && htmlTag === 'slot') {
              sawShadow = true;
              const srIds = shadowIdsFor(rootNode);
              const directAssigned = node.assignedNodes();
              const assigned = directAssigned.length ? directAssigned : node.childNodes;
              const slotBox = document.createElement('span');
              slotBox.setAttribute('data-export-shadow','');
              if (node.hasAttribute(scAttr)) slotBox.setAttribute(scAttr,node.getAttribute(scAttr));
              if (node.hasAttribute(cpAttr)) slotBox.setAttribute(cpAttr,node.getAttribute(cpAttr));
              inlineComputed(node,slotBox,srIds);
              if (!inlineAll) applyWrapStyles(node,slotBox,nextWrap);
              if (srIds) rewriteShadowElementIds(node,slotBox,srIds);
              attachPseudos(node,slotBox,srIds);
              parent.append(slotBox);
              push(assigned,slotBox,true,nextWrap,nextDiff,inSvgDefs);
              continue;
            }
            if (htmlTag === 'input' && (node.type || '').toLowerCase() === 'checkbox' && node.indeterminate) {
              const cbCs = csOf(node);
              if (cbCs.display !== 'none' && cbCs.display !== 'contents' && (cbCs.appearance || cbCs.webkitAppearance || 'auto') !== 'none') {
                sawShadow = true;
                const srIds = inShadow ? shadowIdsFor(rootNode) : null;
                const cbBox = document.createElement('span');
                cbBox.setAttribute('data-export-shadow','');
                cbBox.setAttribute('role','checkbox');
                cbBox.setAttribute('aria-checked','mixed');
                if (node.id) cbBox.setAttribute('id',node.id);
                inlineComputed(node,cbBox,srIds);
                if (srIds) rewriteShadowElementIds(node,cbBox,srIds);
                const borderBoxAxis = (sizeVal,padA,padB,bdrA,bdrB,offsetLen) => {
                  const px = parseFloat(sizeVal);
                  if (Number.isFinite(px) && px > 0 && /px$/i.test(sizeVal.trim())) {
                    if (cbCs.boxSizing === 'content-box') {
                      return `${px + (parseFloat(padA) || 0) + (parseFloat(padB) || 0) + (parseFloat(bdrA) || 0) + (parseFloat(bdrB) || 0)}px`;
                    }
                    return `${px}px`;
                  }
                  if (offsetLen > 0) return `${offsetLen}px`;
                  return '13px';
                };
                const bw = borderBoxAxis(cbCs.width,cbCs.paddingLeft,cbCs.paddingRight,cbCs.borderLeftWidth,cbCs.borderRightWidth,node.offsetWidth);
                const bh = borderBoxAxis(cbCs.height,cbCs.paddingTop,cbCs.paddingBottom,cbCs.borderTopWidth,cbCs.borderBottomWidth,node.offsetHeight);
                let bg = cbCs.colorScheme === 'dark' ? 'rgb(153, 200, 255)' : 'rgb(0, 117, 255)';
                let fg = cbCs.colorScheme === 'dark' ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)';
                if (node.disabled) {
                  bg = 'rgb(195, 195, 195)';
                  fg = 'rgb(110, 110, 110)';
                } else if (cbCs.accentColor && cbCs.accentColor !== 'auto') {
                  bg = cbCs.accentColor;
                  const nums = bg.match(/(\d+(?:\.\d+)?)/g);
                  if (nums && nums.length >= 3) {
                    const scale = /^color\(/i.test(bg) ? 255 : 1;
                    const lum = (0.2126 * Number(nums[0]) + 0.7152 * Number(nums[1]) + 0.0722 * Number(nums[2])) * scale;
                    fg = lum > 160 ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)';
                  }
                }
                const cbDisp = /^inline(?=$|-|\s)/i.test((cbCs.display || '').trim()) ? 'inline-flex' : 'flex';
                cbBox.style.setProperty('appearance','none','important');
                cbBox.style.setProperty('-webkit-appearance','none','important');
                cbBox.style.setProperty('display',cbDisp,'important');
                cbBox.style.setProperty('align-items','center','important');
                cbBox.style.setProperty('justify-content','center','important');
                cbBox.style.setProperty('box-sizing','border-box','important');
                cbBox.style.setProperty('width',bw,'important');
                cbBox.style.setProperty('height',bh,'important');
                cbBox.style.setProperty('padding','0px','important');
                cbBox.style.setProperty('border','0px none','important');
                cbBox.style.setProperty('border-radius','2px','important');
                cbBox.style.setProperty('background',bg,'important');
                const dash = document.createElement('span');
                dash.setAttribute('data-export-shadow','');
                dash.style.cssText = `display:block!important;width:62%!important;height:2px!important;border-radius:1px!important;background:${fg}!important`;
                cbBox.append(dash);
                parent.append(cbBox);
                continue;
              }
            }
          }
          const copy = document.importNode(node,false);
          if (node.nodeType === 1) {
            if (node.localName === 'style') {
              copy.removeAttribute('title');
              syncMediaAttr(copy);
              copy.textContent = readStyleElementCss(node);
              parent.append(copy);
              recordClonedStyleEntry(scopeStyles,top,parent,node,copy);
              continue;
            }
            const htmlTag = node.namespaceURI === 'http://www.w3.org/1999/xhtml' ? node.localName : '';
            if (htmlTag === 'link' && hasRelToken(node.getAttribute('rel'),'stylesheet')) {
              const ext = inlineAll ? null : extractStylesheetLinkCss(node);
              const linked = inlineAll ? document.importNode(node,false) : cloneInertStylesheetLink(node,document,ext);
              if ((inlineAll || styled) && csOf(node).display !== 'none') {
                sawShadow = true;
                linked.setAttribute('data-export-shadow','');
                inlineComputed(node,linked,null);
              }
              parent.append(linked);
              if (!inlineAll && ext !== null) recordExtractedLinkCss(scopeStyles,top,ext,linked);
              continue;
            }
            if (node.localName === 'link' || htmlTag === 'source') syncMediaAttr(copy);
            if (htmlTag) syncFormControlState(node,copy,htmlTag);
            if (htmlTag === 'select') selectPairs.push([node,copy]);
            const isSvgDefs = (node.namespaceURI === 'http://www.w3.org/2000/svg' && (node.localName === 'defs' || node.localName === 'symbol')) || node.hasAttribute('data-archify-retained-defs');
            const sr = node.shadowRoot;
            const rootNode = node.getRootNode();
            const inShadow = Boolean(rootNode?.host);
            const srIds = inShadow ? shadowIdsFor(rootNode) : null;
            const nextStyled = inlineAll || styled || Boolean(sr);
            const nextDiff = inDiff || wrappingDiff.has(node);
            const nextWrap = inWrap || wrappingCode.has(node) || (nextDiff && htmlTag === 'code');
            if (nextStyled) {
              sawShadow = true;
              copy.setAttribute('data-export-shadow','');
              if (!(htmlTag && nonVisualHtml.has(htmlTag)) && !['script','style','template'].includes(node.localName)) {
                inlineComputed(node,copy,srIds);
              }
            }
            if (srIds) rewriteShadowElementIds(node,copy,srIds);
            if (htmlTag === 'input' && (node.type || '').toLowerCase() === 'radio' && (inlineAll || inShadow)) {
              const origName = node.getAttribute('name') || '';
              if (origName) copy.setAttribute('name',`archify-rg${shadowNonce}-${idOfObj(rootNode)}-${idOfObj(node.form)}-${origName}`);
              copy.removeAttribute('form');
            }
            if (inShadow) copy.removeAttribute('class');
            if (!inlineAll) {
              if (lightHighlights.has(node)) copy.classList.remove('reader-highlight');
              if (lightFocusing.has(node)) copy.classList.remove('focusing');
              if (lightPreviewSvgs.has(node)) copy.style.setProperty('min-width','0px','important');
              applyWrapStyles(node,copy,nextWrap);
            }
            parent.append(copy);
            const allowPseudo = nextStyled && !inSvgDefs && !isSvgDefs && htmlTag && !noPseudoVoidHtml.has(htmlTag) && !nonVisualHtml.has(htmlTag);
            if (allowPseudo) attachPseudos(node,copy,srIds);
            if (htmlTag === 'selectedcontent' && !sr) deferredSelected.push([node,copy,nextStyled,nextWrap,nextDiff,inSvgDefs || isSvgDefs]);
            else if (sr || htmlTag !== 'textarea') push((sr || node).childNodes,copy,nextStyled,nextWrap,nextDiff,inSvgDefs || isSvgDefs);
          } else {
            parent.append(copy);
          }
        }
      };
      drainStack();
      for (const [liveSel,copySel] of selectPairs) {
        if (!liveSel.multiple) { try { copySel.selectedIndex = liveSel.selectedIndex; } catch {} }
      }
      while (deferredSelected.length) {
        const batch = deferredSelected.splice(0);
        for (const [scNode,scCopy,scStyled,scWrap,scDiff,scDefs] of batch) {
          scCopy.replaceChildren();
          push(scNode.childNodes,scCopy,scStyled,scWrap,scDiff,scDefs);
        }
        drainStack();
      }
      if (!inlineAll) flushScopeStyleEntries(scopeStyles,top,document,null);
      return top;
    };
    const shadowResetCss = () => `@layer archify-export-shadow{[data-export-shadow]:not([data-export-pseudo-before])::before,[data-export-shadow]:not([data-export-pseudo-after])::after{content:none!important}[data-export-shadow]::first-letter,[data-export-shadow]::first-line{background:none!important;color:inherit!important;-webkit-text-fill-color:inherit!important;-webkit-text-stroke-width:inherit!important;-webkit-text-stroke-color:inherit!important;font:inherit!important;font-synthesis:inherit!important;font-palette:inherit!important;letter-spacing:inherit!important;word-spacing:inherit!important;line-height:inherit!important;text-decoration:none!important;text-transform:inherit!important;text-shadow:inherit!important;text-emphasis:none!important;vertical-align:baseline!important;opacity:1!important;float:none!important;margin:0!important;padding:0!important;border:0 none!important;border-radius:0!important;box-shadow:none!important}${pseudoRules}}`;
    const refineFrameTables = (doc,frame) => {
      const frameTables = allDeep('.table-scroll,[data-export-table-scroll]',doc);
      const remaining = Math.ceil(maxOverflow(frameTables));
      const frameShell = doc.querySelector('.shell');
      if (remaining) {
        width += remaining;
        frame.style.width = `${width}px`;
        doc.documentElement.style.width = `${width}px`;
        if (frameShell) frameShell.style.width = `${liveShellWidth + width - liveWidth}px`;
      }
      for (const table of frameTables) {
        if (table.hasAttribute('data-export-table-scroll') && table.scrollWidth > table.clientWidth + 1) {
          table.style.setProperty('min-width',`${table.scrollWidth}px`,'important');
          table.style.setProperty('overflow-x','visible','important');
          let panel = null;
          for (let cur = table; cur; cur = flatParent(cur)) {
            if (cur.classList?.contains('panel')) { panel = cur; break; }
          }
          if (panel) {
            const clipExtra = Math.ceil(table.getBoundingClientRect().right - panel.getBoundingClientRect().right + 20);
            if (clipExtra > 0) {
              width += clipExtra;
              frame.style.width = `${width}px`;
              doc.documentElement.style.width = `${width}px`;
              if (frameShell) frameShell.style.width = `${liveShellWidth + width - liveWidth}px`;
            }
          }
        }
      }
      if (frameTables.some(table=>table.scrollWidth > table.clientWidth + 1)) throw new Error('Export table does not fit');
    };
    const origSourceMedia = new WeakMap();
    const syncStagedPictureMedia = (doc,win) => {
      if (!win?.matchMedia) return;
      win.frameElement?.getBoundingClientRect();
      doc.documentElement?.getBoundingClientRect();
      for (const s of allDeep('source[media]',doc)) {
        let raw = origSourceMedia.get(s);
        if (raw === undefined) {
          raw = s.getAttribute('media') || '';
          origSourceMedia.set(s,raw);
        }
        if (!raw.trim()) continue;
        const next = win.matchMedia(rewriteScriptingMedia(raw)).matches ? 'all' : 'not all';
        if (s.getAttribute('media') !== next) s.setAttribute('media',next);
      }
    };
    const waitStagedImages = async doc => {
      const imgs = allDeep('img',doc);
      if (!imgs.length) return;
      const win = doc.defaultView || window;
      if (allDeep('picture,img[srcset]',doc).length && typeof win.requestAnimationFrame === 'function') {
        await Promise.race([
          new Promise(r=>win.requestAnimationFrame(()=>win.requestAnimationFrame(r))),
          new Promise(r=>setTimeout(r,40)),
        ]);
      } else {
        await new Promise(r=>setTimeout(r,0));
      }
      let timer = null;
      await Promise.race([
        Promise.all(imgs.map(img=>{
          if (typeof img.decode === 'function') {
            return img.decode().catch(()=>img.complete ? null : new Promise(r=>{ img.addEventListener('load',r,{once:true}); img.addEventListener('error',r,{once:true}); }));
          }
          return img.complete ? null : new Promise(r=>{ img.addEventListener('load',r,{once:true}); img.addEventListener('error',r,{once:true}); });
        })),
        new Promise((_,rej)=>{ timer = setTimeout(()=>rej(new Error('Export image load timed out')),10000); }),
      ]).finally(()=>{ if (timer) clearTimeout(timer); });
      doc.documentElement?.getBoundingClientRect();
    };
    const rewriteRootSelectorInCss = css => {
      if (!css || !css.includes(':root')) return css;
      let out = '', i = 0;
      const n = css.length;
      const copyQuoted = q => {
        let end = i + 1;
        while (end < n) {
          if (css[end] === '\\') end += 2;
          else if (css[end] === q) { end++; break; }
          else end++;
        }
        out += css.slice(i,end);
        i = end;
      };
      const isDeclAhead = pos => {
        let j = pos, pDepth = 0, bDepth = 0;
        while (j < n) {
          const c = css[j];
          if (c === '/' && css[j + 1] === '*') {
            const ce = css.indexOf('*/',j + 2);
            j = ce < 0 ? n : ce + 2;
            continue;
          }
          if (c === '"' || c === "'") {
            j++;
            while (j < n) {
              if (css[j] === '\\') j += 2;
              else if (css[j] === c) { j++; break; }
              else j++;
            }
            continue;
          }
          if (c === '\\') { j += 2; continue; }
          if (c === '(') pDepth++;
          else if (c === ')' && pDepth > 0) pDepth--;
          else if (c === '[') bDepth++;
          else if (c === ']' && bDepth > 0) bDepth--;
          else if (pDepth === 0 && bDepth === 0) {
            if (c === ';') return j + 1;
            if (c === '}') return j;
            if (c === '{') return -1;
          }
          j++;
        }
        return n;
      };
      let braceDepth = 0;
      while (i < n) {
        const ch = css[i];
        if (ch === '/' && css[i + 1] === '*') {
          const ce = css.indexOf('*/',i + 2);
          const end = ce < 0 ? n : ce + 2;
          out += css.slice(i,end);
          i = end;
          continue;
        }
        if (ch === '"' || ch === "'") { copyQuoted(ch); continue; }
        if (ch === '\\') { out += css.slice(i,i + 2); i += 2; continue; }
        if (ch === '{') { braceDepth++; out += ch; i++; continue; }
        if (ch === '}') { if (braceDepth > 0) braceDepth--; out += ch; i++; continue; }
        if (/^url\(/i.test(css.slice(i,i + 4)) && (i === 0 || !/[A-Za-z0-9_-]/.test(css[i - 1]))) {
          let j = i + 4, q = '';
          while (j < n) {
            const c = css[j];
            if (q) { if (c === '\\') j++; else if (c === q) q = ''; }
            else if (c === '"' || c === "'") q = c;
            else if (c === '\\') j++;
            else if (c === ')') { j++; break; }
            j++;
          }
          out += css.slice(i,j);
          i = j;
          continue;
        }
        if (braceDepth > 0 && /[A-Za-z_-]/.test(ch)) {
          let j = i;
          while (j < n && (css[j] === '\\' ? (j++,true) : /[A-Za-z0-9_-]/.test(css[j]))) j++;
          let k = j;
          while (k < n) {
            if (/\s/.test(css[k])) k++;
            else if (css[k] === '/' && css[k + 1] === '*') {
              const ce = css.indexOf('*/',k + 2);
              k = ce < 0 ? n : ce + 2;
            } else break;
          }
          if (css[k] === ':' && css[k + 1] !== ':') {
            const declEnd = isDeclAhead(k + 1);
            if (declEnd >= 0) {
              out += css.slice(i,declEnd);
              i = declEnd;
              continue;
            }
          }
        }
        if (ch === ':' && css[i - 1] !== ':' && /^:root(?![A-Za-z0-9_(-])/i.test(css.slice(i,i + 6))) {
          out += '[data-archify-artifact]';
          i += 5;
          continue;
        }
        out += ch;
        i++;
      }
      return out;
    };
    const verifyExportUseBudget = sourceRoot => {
      const lightIds = new Map(), recoveredTargets = new Set(), srIdMaps = new Map(), leafCounts = new Map();
      for (const idSt = [sourceRoot]; idSt.length;) {
        const cur = idSt.pop();
        if (omitLightControls.has(cur) || isNonExportedScriptNode(cur) || isDisabledStyleNode(cur)) continue;
        if (cur.id && !lightIds.has(cur.id)) lightIds.set(cur.id,cur);
        if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
        for (let i = cur.children.length - 1; i >= 0; i--) idSt.push(cur.children[i]);
      }
      for (const omSt = [[sourceRoot,false]]; omSt.length;) {
        const [cur,inOm] = omSt.pop();
        if (isNonExportedScriptNode(cur) || isDisabledStyleNode(cur)) continue;
        if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
        const nextOm = inOm || omitLightControls.has(cur);
        if (nextOm && cur.namespaceURI === 'http://www.w3.org/2000/svg' && cur.id && !lightIds.has(cur.id)) {
          lightIds.set(cur.id,cur);
          recoveredTargets.add(cur);
        }
        for (let i = cur.children.length - 1; i >= 0; i--) omSt.push([cur.children[i],nextOm]);
      }
      const getScopeIds = sr => {
        if (!sr) return lightIds;
        let m = srIdMaps.get(sr);
        if (!m) {
          m = new Map();
          for (const st = [...sr.children].reverse(); st.length;) {
            const cur = st.pop();
            if (isNonExportedScriptNode(cur) || isDisabledStyleNode(cur)) continue;
            if (cur.id && !m.has(cur.id)) m.set(cur.id,cur);
            if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
            for (let i = cur.children.length - 1; i >= 0; i--) st.push(cur.children[i]);
          }
          srIdMaps.set(sr,m);
        }
        return m;
      };
      const skipInTarget = (cur,isShadow,isRec) => isNonExportedScriptNode(cur) || isDisabledStyleNode(cur) || (!isShadow && !isRec && omitLightControls.has(cur));
      let simExpansions = 0, simExpandedEls = 0, simExpandedBytes = 0;
      const subtreeInfo = (el,isShadow) => {
        let info = leafCounts.get(el);
        if (!info) {
          const isRec = !isShadow && recoveredTargets.has(el);
          let count = 0, bytes = 0, hasUse = false;
          for (const st = [[el,false]]; st.length;) {
            const [cur,inLocalDefs] = st.pop();
            if (cur !== el && skipInTarget(cur,isShadow,isRec)) continue;
            count++;
            bytes += useTagAttrsBytes(cur);
            if (simExpandedEls + count > maxTotalUseExpandedEls || simExpandedBytes + bytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
            if (cur.localName === 'style') continue;
            const isSvg = cur.namespaceURI === 'http://www.w3.org/2000/svg';
            const nextDefs = inLocalDefs || (cur !== el && isSvg && (cur.localName === 'defs' || cur.localName === 'symbol'));
            if (!nextDefs && isSvg && cur.localName === 'use') { hasUse = true; continue; }
            if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
            bytes += useDirectTextBytes(cur);
            if (simExpandedBytes + bytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
            const kids = cur.children;
            for (let i = kids.length - 1; i >= 0; i--) st.push([kids[i],nextDefs]);
          }
          info = {count,bytes,hasUse};
          leafCounts.set(el,info);
        }
        return info;
      };
      const sim = (useEl,sr,seen) => {
        if (simExpandedEls > maxTotalUseExpandedEls || simExpandedBytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
        const rawFrag = extractLocalSvgRefFragment(readSvgHref(useEl));
        if (rawFrag === null) return false;
        let refId = rawFrag;
        try { refId = decodeURIComponent(refId); } catch {}
        const scopeIds = getScopeIds(sr);
        const target = scopeIds.get(refId);
        if (!target || target.namespaceURI !== 'http://www.w3.org/2000/svg' || seen.has(target) || target.contains(useEl)) return false;
        if ((seen.size > 0 && ++simExpansions > maxExpandedUseNodes) || seen.size >= maxUseDepth) {
          throw new Error('Export SVG use limit exceeded');
        }
        const isShadow = Boolean(sr);
        const info = subtreeInfo(target,isShadow);
        if (!info.hasUse) {
          simExpandedEls += info.count;
          simExpandedBytes += info.bytes;
          if (simExpandedEls > maxTotalUseExpandedEls || simExpandedBytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
          return true;
        }
        const isRec = !isShadow && recoveredTargets.has(target);
        const nextSeen = new Set(seen);
        nextSeen.add(target);
        for (const st = [[target,false]]; st.length;) {
          const [cur,inLocalDefs] = st.pop();
          if (cur !== target && skipInTarget(cur,isShadow,isRec)) continue;
          simExpandedBytes += useTagAttrsBytes(cur);
          if (++simExpandedEls > maxTotalUseExpandedEls || simExpandedBytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
          if (cur.localName === 'style') continue;
          const isSvg = cur.namespaceURI === 'http://www.w3.org/2000/svg';
          const nextDefs = inLocalDefs || (cur !== target && isSvg && (cur.localName === 'defs' || cur.localName === 'symbol'));
          if (!nextDefs && isSvg && cur.localName === 'use' && sim(cur,sr,nextSeen)) continue;
          if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
          simExpandedBytes += useDirectTextBytes(cur);
          if (simExpandedBytes > maxTotalUseExpandedBytes) throw new Error('Export SVG use limit exceeded');
          const kids = cur.children;
          for (let i = kids.length - 1; i >= 0; i--) st.push([kids[i],nextDefs]);
        }
        return true;
      };
      const topSr = sourceRoot.shadowRoot;
      let sawAnyUse = false;
      const walk = [[sourceRoot,Boolean(topSr),topSr || null,false]];
      while (walk.length) {
        const [cur,inShadow,curSr,inDefs] = walk.pop();
        if ((!inShadow && omitLightControls.has(cur)) || isNonExportedScriptNode(cur) || cur.localName === 'style' || isDisabledStyleNode(cur)) continue;
        const isSvg = cur.namespaceURI === 'http://www.w3.org/2000/svg';
        if (isSvg && cur.localName === 'use') sawAnyUse = true;
        if (!inDefs && isSvg && cur.localName === 'use' && sim(cur,inShadow ? curSr : null,new Set())) continue;
        if (inShadow && cur.namespaceURI === 'http://www.w3.org/1999/xhtml' && cur.localName === 'slot') {
          const keptAssigned = cur.assignedNodes().filter(n => {
            if (n.nodeType !== 1) return true;
            const nRoot = n.getRootNode?.();
            const nInShadow = Boolean(nRoot?.host);
            return !((!nInShadow && omitLightControls.has(n)) || isNonExportedScriptNode(n) || isDisabledStyleNode(n));
          });
          if (keptAssigned.length) {
            for (let i = keptAssigned.length - 1; i >= 0; i--) {
              const aNode = keptAssigned[i];
              if (aNode.nodeType !== 1) continue;
              const aRoot = aNode.getRootNode?.(), aSr = aRoot?.host ? aRoot : null;
              walk.push([aNode,Boolean(aSr),aSr,inDefs]);
            }
          } else {
            for (let i = cur.children.length - 1; i >= 0; i--) walk.push([cur.children[i],inShadow,curSr,inDefs]);
          }
          continue;
        }
        const nextDefs = inDefs || (isSvg && (cur.localName === 'defs' || cur.localName === 'symbol'));
        if (cur.localName === 'template' && cur.namespaceURI === 'http://www.w3.org/1999/xhtml') continue;
        const hostSr = cur !== sourceRoot ? cur.shadowRoot : null;
        if (hostSr) {
          for (let i = hostSr.children.length - 1; i >= 0; i--) walk.push([hostSr.children[i],true,hostSr,nextDefs]);
        } else {
          const initKids = (cur === sourceRoot && topSr ? topSr : cur).children;
          for (let i = initKids.length - 1; i >= 0; i--) walk.push([initKids[i],inShadow,curSr,nextDefs]);
        }
      }
      return sawAnyUse;
    };
    const normalizeSameDocRefsInTree = (treeRoot,deepShadow) => {
      const nodes = deepShadow ? allDeep('svg, svg *, [style], style',treeRoot) : treeRoot.querySelectorAll('svg, svg *, [style], style');
      for (const el of nodes) {
        if (el.localName === 'style') {
          const txt = el.textContent || '';
          if (txt.includes('#')) el.textContent = rewriteCssUrls(txt,null);
          continue;
        }
        const isSvgEl = el.namespaceURI === 'http://www.w3.org/2000/svg';
        for (const attr of [...el.attributes]) {
          const name = attr.name, val = attr.value;
          if (!val) continue;
          if (isSvgEl && el.localName !== 'a' && (name === 'href' || name === 'xlink:href' || attr.localName === 'href')) {
            const frag = extractLocalSvgRefFragment(val);
            if (frag !== null) {
              if (val !== '#' + frag) attr.value = '#' + frag;
            } else if (hasExplicitBaseHref && normalizeSvgRefUrl(val).startsWith('#')) {
              el.removeAttributeNode(attr);
            }
          } else if ((name === 'style' || (isSvgEl && svgUrlAttrs.has(name))) && val.includes('#')) {
            attr.value = rewriteCssUrls(val,null);
          }
        }
      }
      for (const b of treeRoot.querySelectorAll('base[href]')) b.removeAttribute('href');
    };
    const hasExportUse = hasOpenShadow ? verifyExportUseBudget(root) : false;
    let clone;
    if (hasOpenShadow) {
      const frame = await mountCompatFrame(root,`position:fixed;left:-100000px;top:0;width:${width}px;height:${liveHeight}px;border:0;opacity:0;pointer-events:none`,document,true);
      try {
        const doc = frame.contentDocument, win = frame.contentWindow;
        const {top:stagedRoot,nodeMap,docAdoptedSheets} = cloneWithShadow(root,doc);
        normalizeSameDocRefsInTree(stagedRoot,true);
        doc.replaceChild(stagedRoot,doc.documentElement);
        if (docAdoptedSheets?.length && win?.CSSStyleSheet) {
          doc.adoptedStyleSheets = docAdoptedSheets.map(b=>{
            const linkSheet = new win.CSSStyleSheet(b.media ? {media:b.media} : {});
            linkSheet.replaceSync(b.css.includes('#') ? rewriteCssUrls(b.css,null) : b.css);
            return linkSheet;
          });
        }
        copyAdoptedSheets(document,doc,win);
        syncStagedAnimations(doc,nodeMap);
        if (wrappingCode.size || wrappingDiff.size) {
          const copyBoard = doc.querySelector('.board');
          if (copyBoard) {
            copyBoard.classList.remove('measured');
            all(':scope>.panel',copyBoard).forEach(panel=>panel.style.gridRow='');
          }
          const wrapStyle = doc.createElement('style');
          if (wrappingCode.size) wrapStyle.textContent += '.export-code{overflow:visible!important;white-space:pre-wrap!important}.export-code code{white-space:pre-wrap!important;overflow-wrap:anywhere!important}';
          if (wrappingDiff.size) wrapStyle.textContent += '.export-diff{overflow:visible!important}.export-diff code{white-space:pre-wrap!important;overflow-wrap:anywhere!important}';
          (doc.head || doc.documentElement).append(wrapStyle);
        }
        if (width > liveWidth) {
          const copyShell = doc.querySelector('.shell'), copyBoard = doc.querySelector('.board');
          if (copyShell) {
            copyShell.style.width = `${liveShellWidth + width - liveWidth}px`;
            copyShell.style.maxWidth = 'none';
          }
          if (copyBoard) {
            copyBoard.style.display = 'flex';
            copyBoard.style.flexDirection = 'column';
          }
        }
        doc.documentElement.style.width = `${width}px`;
        syncStagedPictureMedia(doc,win);
        await Promise.all([doc.fonts.ready,waitStagedImages(doc)]);
        if (width > liveWidth) {
          const preTableW = width;
          refineFrameTables(doc,frame);
          if (width !== preTableW) {
            syncStagedPictureMedia(doc,win);
            await waitStagedImages(doc);
          }
        }
        syncStagedPictureMedia(doc,win);
        syncStagedAnimations(doc,nodeMap);
        const frameShell = doc.querySelector('.shell');
        if (frameShell) height = Math.ceil(frameShell.getBoundingClientRect().height + 48);
        viewWin = win;
        viewDoc = doc;
        const fontFaceCss = collectFontFaceCss(doc,win);
        const controlPseudoCss = collectControlPseudoCss(doc,win);
        if (hasExportUse && !probeFrame) {
          probeFrame = await mountCompatFrame(root,`position:fixed;left:-100000px;top:0;width:${width}px;height:${liveHeight}px;border:0;opacity:0;pointer-events:none`,doc,true);
          probeDocInited = false;
        }
        clone = cloneRendered(doc.documentElement,true);
        const cvBlock = cvRules ? `:where(html,[data-archify-artifact]){${cvRules}}` : '';
        const exportSheet = document.createElement('style');
        exportSheet.textContent = `@layer archify-export-shadow;${cvBlock}${fontFaceCss}${shadowResetCss()}${csRules}${controlPseudoCss}`;
        (clone.querySelector('head') || clone).prepend(exportSheet);
        clone.style.setProperty('width',`${width}px`,'important');
      } finally {
        for (const p of useProbes.values()) p.wrap.remove();
        useProbes.clear();
        probeFrame?.remove();
        probeFrame = null;
        probeDocInited = false;
        viewWin = window;
        viewDoc = document;
        frame.remove();
      }
    } else {
      try {
        clone = cloneRendered(root,false);
        const retainedDefs = buildRetainedOmittedSvgDefs(root,document);
        if (retainedDefs) (clone.querySelector('body') || clone).append(retainedDefs);
      }
      finally {
        for (const p of useProbes.values()) p.wrap.remove();
        probeFrame?.remove();
        probeFrame = null;
        probeDocInited = false;
      }
      // Wrapping changes panel height; release measured row spans in the export only.
      if (wrappingCode.size || wrappingDiff.size) {
        const copyBoard = clone.querySelector('.board');
        copyBoard.classList.remove('measured');
        all(':scope>.panel',copyBoard).forEach(panel=>panel.style.gridRow='');
      }
      if (width > liveWidth) {
        const copyShell = clone.querySelector('.shell'), copyBoard = clone.querySelector('.board');
        copyShell.style.width = `${liveShellWidth + width - liveWidth}px`;
        copyShell.style.maxWidth = 'none';
        copyBoard.style.display = 'flex';
        copyBoard.style.flexDirection = 'column';
      }
      // Inside a foreignObject the page's <html> is not :root, so theme and style rules would drop out;
      // the root's own attribute selects the same element with the same specificity.
      const cloneStyles = all('style',clone);
      let hasAnimRule = false;
      for (const st of cloneStyles) {
        st.textContent = rewriteRootSelectorInCss(st.textContent);
        if (/(?:@(?:-webkit-)?keyframes\b|\banimation(?:-name)?\s*:)/i.test(st.textContent)) hasAnimRule = true;
      }
      let sheet = clone.querySelector('head>style');
      if (!sheet && (sawShadow || wrappingCode.size || wrappingDiff.size || hasAnimRule)) {
        sheet = document.createElement('style');
        (clone.querySelector('head') || clone).append(sheet);
      }
      if (sawShadow) {
        const layerDecl = document.createElement('style');
        layerDecl.textContent = '@layer archify-export-shadow;';
        (clone.querySelector('head') || clone).prepend(layerDecl);
      }
      if (hasAnimRule && sheet) sheet.textContent += '*,*::before,*::after{animation:none!important;transition:none!important}';
      if (sawShadow && sheet) sheet.textContent += (cvRules ? `:where(html,[data-archify-artifact]){${cvRules}}` : '') + shadowResetCss() + csRules;
      if (wrappingCode.size && sheet) sheet.textContent += '.export-code{overflow:visible!important;white-space:pre-wrap!important}.export-code code{white-space:pre-wrap!important;overflow-wrap:anywhere!important}';
      if (wrappingDiff.size && sheet) sheet.textContent += '.export-diff{overflow:visible!important}.export-diff code{white-space:pre-wrap!important;overflow-wrap:anywhere!important}';
      clone.style.width = `${width}px`;
      if (width > liveWidth) {
        // Responsive padding and type change at the export width; measure in that viewport.
        const frame = await mountCompatFrame(root,`position:fixed;left:-100000px;top:0;width:${width}px;height:${liveHeight}px;border:0;visibility:hidden;pointer-events:none`,document,false);
        try {
          const doc = frame.contentDocument, win = frame.contentWindow;
          doc.replaceChild(doc.importNode(clone,true),doc.documentElement);
          syncStagedPictureMedia(doc,win);
          await Promise.all([doc.fonts.ready,waitStagedImages(doc)]);
          const preTableW = width;
          refineFrameTables(doc,frame);
          if (width !== preTableW) {
            syncStagedPictureMedia(doc,win);
            await waitStagedImages(doc);
          }
          syncStagedPictureMedia(doc,win);
          const frameShell = doc.querySelector('.shell');
          if (frameShell) height = Math.ceil(frameShell.getBoundingClientRect().height + 48);
          clone = document.importNode(doc.documentElement,true);
        } finally { frame.remove(); }
      } else {
        if (wrappingCode.size || wrappingDiff.size || clone.querySelector('[data-diagram-fit="scroll"]')) {
          // Wrapped code/diffs or a full diagram overview change height at the same viewport.
          // Measure the inert clone synchronously, then remove it before painting.
          const measuring = document.createElement('div');
          measuring.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;visibility:hidden;pointer-events:none`;
          measuring.append(clone);
          document.body.append(measuring);
          try { height = Math.ceil(clone.querySelector('.shell').getBoundingClientRect().height + 48); }
          finally { measuring.remove(); }
        }
        for (const s of all('source[media]',clone)) {
          const mq = s.getAttribute('media') || '';
          if (mq.trim()) s.setAttribute('media',window.matchMedia?.(rewriteScriptingMedia(mq))?.matches ? 'all' : 'not all');
        }
      }
      normalizeSameDocRefsInTree(clone,false);
    }
    const xmlNcNameRe = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
    for (const el of [clone,...clone.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) {
        if (attr.namespaceURI) continue;
        const name = attr.name, colon = name.indexOf(':');
        if (colon < 0) continue;
        const prefix = name.slice(0,colon), local = name.slice(colon + 1);
        el.removeAttributeNode(attr);
        if (!xmlNcNameRe.test(prefix) || !xmlNcNameRe.test(local)) continue;
        if (prefix.toLowerCase() === 'xmlns') {
          if (attr.value && local.toLowerCase() !== 'xml' && local.toLowerCase() !== 'xmlns') {
            try { el.setAttributeNS('http://www.w3.org/2000/xmlns/',name,attr.value); } catch {}
          }
          continue;
        }
        let ns = prefix === 'xml' ? 'http://www.w3.org/XML/1998/namespace' : prefix === 'xlink' ? 'http://www.w3.org/1999/xlink' : '';
        if (!ns) {
          for (let anc = el; anc; anc = anc.parentElement) {
            const decl = anc.getAttributeNS('http://www.w3.org/2000/xmlns/',prefix) || anc.getAttribute(`xmlns:${prefix}`);
            if (decl) { ns = decl; break; }
          }
          if (!ns) ns = `urn:archify-ns:${prefix}`;
        }
        if (!el.hasAttributeNS(ns,local)) {
          try { el.setAttributeNS(ns,name,attr.value); } catch {}
        }
      }
    }
    const xhtml = new XMLSerializer().serializeToString(clone);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xhtml}</foreignObject></svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const scale = Math.min(2,16000 / Math.max(width,height)), canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = getComputedStyle(document.body).backgroundColor; context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob ? resolve(blob) : reject(new Error('empty')),`image/${format}`,.92));
    } finally {
      if (!--exportingCount && pendingRelayout) { pendingRelayout = false; relayout(); }
    }
  }
  const exportToggle = document.querySelector('[data-export-toggle]');
  // PNG keeps text sharpest; WebP and JPG are smaller to share. A browser that cannot encode the
  // chosen format returns PNG, and the file is named for what it actually holds.
  async function exportImage(format) {
    if (exportToggle) exportToggle.disabled = true;
    try {
      const blob = await pageImage(format), link = document.createElement('a'), extension = {'image/jpeg':'jpg','image/webp':'webp'}[blob.type] || 'png';
      if (blob.type !== `image/${format}`) notify(say(`This browser cannot save ${format.toUpperCase()}; saved as PNG.`,`当前浏览器不支持导出 ${format.toUpperCase()}，已改存为 PNG。`));
      link.href = URL.createObjectURL(blob); link.download = `${(document.querySelector('h1')?.textContent || 'explainer').trim().replace(/[\\/:*?"<>|]+/g,' ').slice(0,80)}.${extension}`;
      document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(link.href),4000);
    } catch { notify(say('This browser cannot export the page as an image. Use Print / PDF instead.','当前浏览器无法导出长图，请用"打印 / PDF"。')); }
    finally { if (exportToggle) exportToggle.disabled = false; }
  }
  window.ArchifyExplainer = {pageImage};
  // Only the isolated srcdoc copy receives this bridge. The payload remains byte-for-byte native.
  const viewerDialog = byId('diagram-dialog');
  let viewer = null;
  let viewerOpener;
  function validHash(diagram,hash) {
    if(!hash) return true;
    const nodes = new Set((diagram.semantic?.nodes || []).map(node=>node.id));
    try {
      if(hash.startsWith('focus=')) return nodes.has(decodeURIComponent(hash.slice(6)));
      if(hash.startsWith('route=')) { const parts = hash.slice(6).split('~').map(decodeURIComponent); return parts.length === 2 && parts.every(id=>nodes.has(id)); }
    } catch {}
    return false;
  }
  // The Viewer follows the page's theme, and its editorial preset matches the editorial style.
  function sendViewer() { if(!viewer?.ready) return; viewer.frame.contentWindow.postMessage({kind:'archify-explainer-host',token:viewer.token,theme:root.dataset.theme,preset:root.dataset.style === 'editorial' ? 'editorial' : 'classic',hash:viewer.hash,nodes:viewer.nodes,edges:viewer.edges},'*'); }
  function openViewer(id,hash,opener) {
    const diagram = diagrams[id];
    if(!diagram || !validHash(diagram,hash)) { notify(say('Diagram target unavailable.','图中目标不可用。')); return; }
    let requestedEdges = []; try { requestedEdges = JSON.parse(opener.dataset.diagramEdges || '[]'); } catch {}
    requestedEdges = requestedEdges.filter(id=>(diagram.semantic?.edges || []).some(edge=>edge.id === id));
    const selectedEdges = (diagram.semantic?.edges || []).filter(edge=>requestedEdges.includes(edge.id));
    const requestedNodes = [...new Set(hash.startsWith('focus=') ? [decodeURIComponent(hash.slice(6))] : hash.startsWith('route=') ? hash.slice(6).split('~').map(decodeURIComponent) : selectedEdges.flatMap(edge=>[edge.from,edge.to]))];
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
      const token=${JSON.stringify(token)};
      let pending=null;
      const settle=data=>requestAnimationFrame(()=>{
        if(pending!==data)return;
        if(Array.isArray(data.edges)&&data.edges.length&&Array.isArray(data.nodes)){
          if(window.Archify?.focus?.setMany)window.Archify.focus.setMany(data.nodes,{toggle:false,mode:'selection',updateUrl:false});
          document.querySelectorAll('[data-edge-id]').forEach(edge=>{if(data.edges.includes(edge.dataset.edgeId))edge.setAttribute('data-focus-match','');else edge.removeAttribute('data-focus-match');});
        }
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(pending!==data)return;
          pending=null;
          const active=document.querySelector('svg[data-focus-active]');
          const selected=Array.from(document.querySelectorAll('[data-focus-selected]')).map(node=>node.dataset.nodeId);
          const matched=Array.from(document.querySelectorAll('[data-edge-id][data-focus-match]')).map(edge=>edge.dataset.edgeId);
          parent.postMessage({kind:'archify-explainer-focus-result',token,nodes:[...new Set(selected)],edges:[...new Set(matched)],active:active?.dataset.focusActive||''},'*');
        }));
      });
      // The native hash listeners restore focus before the explicit host selection.
      addEventListener('hashchange',()=>{if(pending&&location.hash.slice(1)===pending.hash)settle(pending);});
      addEventListener('message',event=>{
        const data=event.data;
        if(event.source!==parent||data?.kind!=='archify-explainer-host'||data.token!==token)return;
        if(['light','dark'].includes(data.theme))document.documentElement.dataset.theme=data.theme;
        if(['classic','editorial'].includes(data.preset))window.Archify?.preset?.apply?.(data.preset);
        if(typeof data.hash!=='string'||!/^(?:|focus=[^&]+|route=[^&]+~[^&]+)$/.test(data.hash))return;
        pending=data;
        if(location.hash.slice(1)===data.hash)dispatchEvent(new HashChangeEvent('hashchange'));
        else location.hash=data.hash;
      });
      addEventListener('keydown',event=>{if(event.key==='Escape')parent.postMessage({kind:'archify-explainer-escape',token},'*');},true);
      const ready=()=>requestAnimationFrame(()=>requestAnimationFrame(()=>parent.postMessage({kind:'archify-explainer-ready',token},'*')));
      if(document.readyState==='complete')ready();else addEventListener('load',ready,{once:true});
    })();<\/script>`;
    viewer = {id,frame,token,hash,nodes:requestedNodes,edges:requestedEdges,ready:false};
    viewerDialog.querySelector('.dialog-loading').hidden = false;
    viewerDialog.append(frame);
    nativeHtml(diagram).then(html=>{
      if (viewer?.frame !== frame) return;
      const end = html.toLowerCase().lastIndexOf('<\/body>');
      frame.srcdoc = end < 0 ? html + script : html.slice(0,end) + script + html.slice(end);
    },()=>notify(say('This diagram could not be opened.','无法打开此交互图。')));
  }
  // The page stores each native Viewer gzip-compressed; inflate it once, on first open.
  function nativeHtml(diagram) {
    if (typeof diagram.html === 'string') return Promise.resolve(diagram.html);
    const bytes = Uint8Array.from(atob(diagram.htmlGzip),character=>character.charCodeAt(0));
    return diagram.inflating ||= new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  function closeViewer() { if(viewerDialog.open) viewerDialog.close(); }
  document.querySelector('[data-close-diagram]').addEventListener('click',closeViewer);
  viewerDialog.addEventListener('close',()=>{ document.body.classList.remove('dialog-open'); viewerOpener?.focus({preventScroll:true}); });
  window.addEventListener('message',event=>{ if(!viewer || event.source !== viewer.frame.contentWindow || event.data?.token !== viewer.token) return; if(event.data.kind === 'archify-explainer-ready') {viewer.ready = true; viewerDialog.dataset.nativeReady = 'true'; viewerDialog.querySelector('.dialog-loading').hidden = true; sendViewer();} else if(event.data.kind === 'archify-explainer-focus-result') {viewerDialog.dataset.nativeFocus = JSON.stringify({nodes:event.data.nodes,edges:event.data.edges,active:event.data.active});} else if(event.data.kind === 'archify-explainer-escape') closeViewer(); });
  all('[data-open-diagram]').forEach(button=>button.addEventListener('click',()=>openViewer(button.dataset.openDiagram,'',button)));
  // A node clicked in the preview opens the interactive view focused on it, with its links.
  all('.diagram-preview').forEach(preview=>preview.addEventListener('click',event=>{
    const node = event.target.closest('[data-node-id]'), block = preview.closest('.block');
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
  const targetOf = link => {
    const hash = link.dataset.diagramHash || '';
    let edges = []; try { edges = JSON.parse(link.dataset.diagramEdges || '[]'); } catch {}
    return {preview:previewOf(link.dataset.diagramLink),nodes:hash.startsWith('focus=') ? [decodeURIComponent(hash.slice(6))] : hash.startsWith('route=') ? hash.slice(6).split('~').map(decodeURIComponent) : [],edges};
  };
  all('[data-diagram-link]').forEach(link=>{
    link.addEventListener('click',event=>{ event.preventDefault(); openViewer(link.dataset.diagramLink,link.dataset.diagramHash || '',link); });
    // A walk-through owns the highlight while it runs.
    const highlight = active => { if (walking) return; const {preview,nodes,edges} = targetOf(link); spotlight(preview,active ? nodes : [],active ? edges : []); };
    // A step lights its part of the diagram from anywhere in it, its description included.
    const hover = link.closest('.steps>li') || link;
    hover.addEventListener('mouseenter',()=>highlight(true)); hover.addEventListener('mouseleave',()=>highlight(false)); link.addEventListener('focus',()=>highlight(true)); link.addEventListener('blur',()=>highlight(false));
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
      const walker = document.createTreeWalker(panel.querySelector('.panel-body') || panel,NodeFilter.SHOW_TEXT,{acceptNode:text=>text.parentElement.closest('.block-diagram,.block-chart,pre,code,a,button,svg,figcaption,.term,.diagram-semantics,thead') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT});
      const texts = []; while (walker.nextNode()) texts.push(walker.currentNode);
      for (const text of texts) {
        const value = text.nodeValue, parts = []; let last = 0;
        for (const match of value.matchAll(pattern)) {
          const before = value[match.index - 1], after = value[match.index + match[0].length];
          if (seen.has(match[0].toLowerCase()) || (!/\p{Script=Han}/u.test(match[0]) && ((before && word.test(before)) || (after && word.test(after))))) continue;
          seen.add(match[0].toLowerCase()); parts.push(value.slice(last,match.index),match[0]); last = match.index + match[0].length;
        }
        if (!parts.length) continue;
        const fragment = document.createDocumentFragment();
        parts.forEach((part,index)=>{ if (index % 2 === 0) { fragment.append(part); return; } const target = terms.get(part.toLowerCase()), span = document.createElement('span'); span.className = 'term'; span.dataset.diagram = target.diagram; span.dataset.node = target.node; span.textContent = part; fragment.append(span); });
        fragment.append(value.slice(last)); text.replaceWith(fragment);
      }
    });
    all('.term').forEach(term=>{ const lit = on => spotlight(previewOf(term.dataset.diagram),on ? [term.dataset.node] : []); term.addEventListener('mouseenter',()=>lit(true)); term.addEventListener('mouseleave',()=>lit(false)); });
    all('.diagram-preview').forEach(preview=>{
      const id = preview.closest('.block').id;
      preview.addEventListener('mouseover',event=>{ const node = event.target.closest('[data-node-id]')?.dataset.nodeId; all('.term').forEach(term=>term.classList.toggle('term-lit',term.dataset.diagram === id && term.dataset.node === node)); });
      preview.addEventListener('mouseleave',()=>all('.term-lit').forEach(term=>term.classList.remove('term-lit')));
    });
  }
  const domEl = (tag,attrs = {},...kids) => {
    const node = document.createElement(tag);
    for (const [k,v] of Object.entries(attrs)) {
      if (v === true) node.setAttribute(k,'');
      else if (v !== false && v !== null && v !== undefined) node.setAttribute(k,String(v));
    }
    for (const kid of kids) if (kid !== false && kid !== null && kid !== undefined) node.append(kid);
    return node;
  };
  const svgIconEl = pathData => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 16 16');
    const p = document.createElementNS('http://www.w3.org/2000/svg','path');
    p.setAttribute('d',pathData);
    svg.append(p);
    return svg;
  };
  // Walk-through: step lists that point into a diagram, and sequence diagrams message by message.
  // Each step lights its part of the diagram; arrow keys move, Escape ends.
  let walking = null;
  function walk(control, items, show) {
    const stop = () => { walking?.end(); };
    if (walking?.control === control) { stop(); return; }
    stop();
    let index = 0;
    const bar = domEl('div',{class:'walk-bar'},
      domEl('button',{type:'button','data-walk':'prev'},`← ${words.prev}`),
      domEl('span',{class:'walk-count'}),
      domEl('button',{type:'button','data-walk':'next'},`${words.next} →`),
      domEl('span',{class:'walk-text','aria-live':'polite'}),
      domEl('button',{type:'button','data-walk':'end'},words.end),
    );
    // A diagram's bar sits above the diagram, so it stays in view while a tall diagram scrolls past.
    const figure = control.closest('figcaption')?.closest('figure'); if (figure) figure.before(bar); else control.after(bar);
    // The bar takes the start button's place while the walk runs, so one set of controls shows.
    const hadFocus = document.activeElement === control;
    control.setAttribute('aria-pressed','true'); control.hidden = true;
    if (hadFocus) bar.querySelector('[data-walk=next]').focus();
    // The bar changes the panel height the board was planned with.
    const replan = () => requestAnimationFrame(()=>{ layoutBoard(); ensureDiagramReadability(); });
    replan();
    const render = () => { bar.querySelector('.walk-count').textContent = `${index + 1} / ${items.length}`; bar.querySelector('.walk-text').textContent = show(index) || ''; };
    const move = delta => { index = Math.max(0,Math.min(items.length - 1,index + delta)); render(); };
    bar.addEventListener('click',event=>{ const action = event.target.closest('[data-walk]')?.dataset.walk; if (action === 'end') stop(); else if (action) move(action === 'next' ? 1 : -1); });
    const keys = event => { if (event.target.closest('input,textarea') || viewerDialog.open) return; if (event.key === 'ArrowRight') { event.preventDefault(); move(1); } else if (event.key === 'ArrowLeft') { event.preventDefault(); move(-1); } else if (event.key === 'Escape') stop(); };
    document.addEventListener('keydown',keys);
    walking = {control,end:()=>{ const refocus = bar.contains(document.activeElement); document.removeEventListener('keydown',keys); bar.remove(); control.hidden = false; control.setAttribute('aria-pressed','false'); if (refocus) control.focus(); show(-1); walking = null; replan(); }};
    render();
  }
  function setupWalks() {
    all('ol.steps').forEach(list=>{
      const steps = all(':scope>li',list).filter(item=>item.querySelector('[data-diagram-link]'));
      if (steps.length < 2) return;
      const button = document.createElement('button'); button.type = 'button'; button.className = 'walk-start interactive'; button.textContent = `▶ ${words.walk}`; button.setAttribute('aria-pressed','false');
      list.before(button);
      button.addEventListener('click',()=>walk(button,steps,index=>{
        steps.forEach((step,i)=>step.classList.toggle('walk-current',i === index));
        all('.diagram-preview').forEach(preview=>spotlight(preview));
        if (index < 0) return;
        const {preview,nodes,edges} = targetOf(steps[index].querySelector('[data-diagram-link]'));
        spotlight(preview,nodes,edges);
        const box = preview?.getBoundingClientRect();
        if (box && (box.bottom < 0 || box.top > innerHeight)) preview.scrollIntoView({block:'nearest',behavior:'smooth'});
      }));
    });
    // A workflow no step list walks through can be walked node by node, in the order it was written,
    // each node lit with the edges that lead into it.
    const walked = new Set(all('ol.steps [data-diagram-link]').map(link=>link.dataset.diagramLink));
    all('.block-diagram').forEach(block=>{
      const diagram = diagrams[block.id], nodes = diagram?.semantic?.nodes || [], edges = diagram?.semantic?.edges || [];
      if (diagram?.diagramType !== 'workflow' || walked.has(block.id) || nodes.length < 3) return;
      const preview = block.querySelector('.diagram-preview');
      const button = document.createElement('button'); button.type = 'button'; button.className = 'walk-start'; button.textContent = `▶ ${words.walkFlow}`; button.setAttribute('aria-pressed','false');
      block.querySelector('.diagram-title')?.after(button);
      button.addEventListener('click',()=>walk(button,nodes,index=>{
        if (index < 0) { spotlight(preview); return; }
        const node = nodes[index], into = edges.filter(edge=>edge.to === node.id && (index === 0 || nodes.slice(0,index).some(seen=>seen.id === edge.from)));
        spotlight(preview,[node.id,...into.map(edge=>edge.from)],into.map(edge=>edge.id));
        const target = preview.querySelector(`[data-node-id="${CSS.escape(node.id)}"]`), box = target?.getBoundingClientRect();
        if (box && (box.top < 0 || box.bottom > innerHeight - 80)) target.scrollIntoView({block:'center',behavior:'smooth'});
        return node.label || node.id;
      }));
    });
    all('.block-diagram').forEach(block=>{
      if (diagrams[block.id]?.diagramType !== 'sequence') return;
      const preview = block.querySelector('.diagram-preview'), messages = all('[data-edge-id]',preview);
      if (messages.length < 2) return;
      const button = document.createElement('button'); button.type = 'button'; button.className = 'walk-start'; button.textContent = `▶ ${words.walkMessages}`; button.setAttribute('aria-pressed','false');
      block.querySelector('.diagram-title')?.after(button);
      const label = id => preview.querySelector(`[data-node-id="${CSS.escape(id)}"]`)?.dataset.nodeLabel || id;
      button.addEventListener('click',()=>walk(button,messages,index=>{
        if (index < 0) { spotlight(preview); return; }
        const message = messages[index];
        spotlight(preview,[message.dataset.edgeFrom,message.dataset.edgeTo],[message.dataset.edgeId]);
        const box = message.getBoundingClientRect();
        if (box.top < 0 || box.bottom > innerHeight - 80) message.scrollIntoView({block:'center',behavior:'smooth'});
        return `${label(message.dataset.edgeFrom)} → ${label(message.dataset.edgeTo)}${say(': ','：')}${message.dataset.edgeLabel || ''}`;
      }));
    });
  }
  all('[data-copy]').forEach(button=>button.addEventListener('click',()=>{
    const text = button.closest('figure').querySelector('pre code').textContent;
    copyText(text).then(()=>{button.textContent = words.copied;setTimeout(()=>{button.textContent = words.copy;},1600);},()=>notify(say('Copy failed. Select the code and copy it manually.','复制失败，请选中代码后手动复制。')));
  }));
  // Follow-up questions: a reader asks about a panel, or about selected text in it, and copies a
  // message that names the page, the panel ID and the quote, so the agent can revise just that panel.
  function setupAsk() {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const closeIcon = svgIconEl('M4 4l8 8M12 4l-8 8');
    closeIcon.setAttribute('aria-hidden','true');
    const chipButtons = Array.isArray(words.askChips)
      ? words.askChips.map(chip=>domEl('button',{type:'button','data-chip':true},String(chip)))
      : [];
    const dialog = domEl('dialog',{class:'ask-dialog'},
      domEl('form',{method:'dialog'},
        domEl('header',{},
          domEl('div',{},domEl('h2',{id:'ask-title'},words.ask),domEl('p',{class:'ask-where'})),
          domEl('button',{type:'button',class:'ask-close','data-ask-cancel':true,'aria-label':words.askCancel},closeIcon),
        ),
        domEl('blockquote',{hidden:true}),
        domEl('div',{class:'ask-chips',role:'group','aria-label':words.askQuestion},...chipButtons),
        domEl('textarea',{rows:'4','aria-labelledby':'ask-title',placeholder:words.askPlaceholder}),
        domEl('footer',{},
          domEl('p',{class:'ask-note',role:'status'},words.askNote),
          domEl('button',{type:'button','data-ask-cancel':true},words.askCancel),
          domEl('button',{type:'submit',class:'primary'},words.askCopy,domEl('kbd',{},mac ? '⌘↵' : 'Ctrl ↵')),
        ),
      ),
    );
    document.body.append(dialog);
    const area = dialog.querySelector('textarea'), quoteBox = dialog.querySelector('blockquote'), note = dialog.querySelector('.ask-note');
    // The generated message left in the textarea after a failed copy; a retry copies it unchanged,
    // while editing or clicking a chip strips its outer envelope instead of nesting a second copy.
    let context = null, manual = null;
    const open = (panel, quote = '') => {
      const number = panel.id === 'answer' ? words.answer : panel.querySelector('.panel-id')?.textContent.trim();
      const title = panel.id === 'answer' ? words.answer : panel.dataset.title || panel.querySelector('h2')?.textContent.trim();
      context = {panel,quote,number,title}; manual = null;
      dialog.querySelector('.ask-where').textContent = panel.id === 'answer' ? title : say(`Panel ${number} · ${title}`,`面板 ${number} · ${title}`);
      all('[data-chip]',dialog).forEach(chip=>chip.setAttribute('aria-pressed','false'));
      quoteBox.hidden = !quote; quoteBox.textContent = quote;
      area.value = ''; note.textContent = words.askNote; dialog.showModal(); area.focus();
    };
    function questionBody() {
      const value = area.value;
      if (!manual) return value;
      const body = manual.prefix && value.startsWith(manual.prefix) ? value.slice(manual.prefix.length) : value;
      return manual.suffix && body.endsWith(manual.suffix) ? body.slice(0, -manual.suffix.length) : body;
    }
    // A suggested question is added once; choosing it again takes it back out.
    dialog.querySelectorAll('[data-chip]').forEach(chip=>chip.addEventListener('click',()=>{
      const lines = questionBody().split('\n').filter(line=>line.trim()), on = !lines.includes(chip.textContent);
      manual = null;
      area.value = (on ? [...lines,chip.textContent] : lines.filter(line=>line !== chip.textContent)).join('\n');
      chip.setAttribute('aria-pressed',String(on)); area.focus();
    }));
    area.addEventListener('keydown',event=>{ if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); dialog.querySelector('form').requestSubmit(); } });
    dialog.querySelectorAll('[data-ask-cancel]').forEach(button=>button.addEventListener('click',()=>dialog.close()));
    function buildMessage(question) {
      const {panel,quote,number,title} = context, page = document.querySelector('.masthead')?.dataset.title || document.querySelector('h1')?.textContent.trim();
      const file = location.protocol === 'file:' ? decodeURIComponent(location.pathname) : location.href.split('#')[0];
      const quoteMark = text => english ? `"${text}"` : `「${text}」`;
      const lines = [
        `${words.askPage}${say(': ','：')}${quoteMark(page)}`,
        `${words.askFile}${say(': ','：')}${file}`,
        `${words.askWhere}${say(': ','：')}${panel.id === 'answer' ? title : say(`Panel ${number} ${quoteMark(title)}`,`面板 ${number}${quoteMark(title)}`)}${say(` (ID: ${panel.id})`,`（ID: ${panel.id}）`)}`,
        ...(quote ? [`${words.askQuoteLabel}${say(': ','：')}${quoteMark(quote)}`] : []),
      ];
      const prefix = `${lines.join('\n')}\n${words.askQuestion}${say(': ','：')}`;
      const suffix = panel.id === 'answer' ? '' : `\n${words.askPatch}`;
      return { prefix, suffix, text: `${prefix}${question}${suffix}` };
    }
    dialog.querySelector('form').addEventListener('submit',event=>{
      event.preventDefault();
      const payload = manual !== null && area.value === manual.text ? manual : buildMessage(questionBody().trim() || words.askChips[0]);
      copyText(payload.text).then(()=>{ manual = null; dialog.close(); notify(words.askCopied); },()=>{ manual = payload; area.value = payload.text; area.focus(); area.select(); note.textContent = say('Copy failed. The text is selected; copy it manually.','复制失败，已选中文本，请手动复制。'); });
    });
    all('.panel').forEach(panel=>{
      const button = document.createElement('button'); button.type = 'button'; button.className = 'ask-button interactive'; button.textContent = words.ask;
      button.addEventListener('click',()=>open(panel));
      panel.querySelector('.panel-head')?.append(button);
    });
    const floating = document.createElement('button'); floating.type = 'button'; floating.className = 'ask-floating'; floating.textContent = words.askQuote; floating.hidden = true;
    document.body.append(floating);
    let selected = null;
    document.addEventListener('selectionchange',()=>{
      const selection = getSelection(), text = selection.toString().replace(/\s+/g,' ').trim();
      const panel = selection.rangeCount ? selection.getRangeAt(0).commonAncestorContainer.parentElement?.closest?.('.panel') || (selection.getRangeAt(0).commonAncestorContainer.closest?.('.panel')) : null;
      if (!panel || text.length < 2 || dialog.open) { floating.hidden = true; selected = null; return; }
      const box = selection.getRangeAt(0).getBoundingClientRect();
      selected = {panel,text:text.slice(0,400)};
      floating.style.left = `${Math.max(8,Math.min(innerWidth - 120,box.left + box.width / 2 - 45 + scrollX))}px`;
      floating.style.top = `${box.top + scrollY - 38}px`;
      floating.hidden = false;
    });
    floating.addEventListener('mousedown',event=>event.preventDefault());
    floating.addEventListener('click',()=>{ if (selected) open(selected.panel,selected.text); floating.hidden = true; });
  }
  // Source cards: hovering or focusing a citation shows where the claim comes from, with the pinned
  // code excerpt for a repository source, so a reader can check it without leaving the page.
  const sourceIconPaths = {
    code:'M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3M9 3.5 7 12.5',
    web:'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c1.7 1.6 2.5 3.6 2.5 6S9.7 12.4 8 14C6.3 12.4 5.5 10.4 5.5 8S6.3 3.6 8 2z',
    note:'M4 2.5h5.5l2.5 2.5v8.5H4zM9.5 2.5V5H12M6 8h4M6 10.5h4',
  };
  function setupSourceCards() {
    const sources = prepared.preparedSources?.sources || {};
    const card = document.createElement('div'); card.className = 'source-card'; card.hidden = true; card.setAttribute('role','group'); card.setAttribute('aria-label',say('Source details','来源详情'));
    document.body.append(card);
    let hideTimer, opener;
    const hide = () => { clearTimeout(hideTimer); hideTimer = setTimeout(()=>{ if (!card.contains(document.activeElement)) card.hidden = true; },160); };
    card.addEventListener('mouseenter',()=>clearTimeout(hideTimer)); card.addEventListener('mouseleave',hide);
    card.addEventListener('focusin',()=>clearTimeout(hideTimer)); card.addEventListener('focusout',hide);
    const show = (link, id = decodeURIComponent(link.getAttribute('href').slice('#source-'.length)), blockId) => {
      const content = blockId && byId(blockId);
      const source = sources[id] || prepared.document?.sources?.find(entry=>entry.id === id) || {};
      if (!Object.keys(source).length && !content) return;
      clearTimeout(hideTimer);
      opener = link;
      // A repository source shows its pinned excerpt; a web page its host; any other note its text.
      const host = (()=>{ try { return new URL(source.url).host.replace(/^www\./,''); } catch { return ''; } })();
      const where = source.path ? `${source.path}${source.lines ? `:${source.lines.join('–')}` : ''}` : host || (content ? source.title || '' : '');
      const kind = source.path ? 'code' : source.url ? 'web' : 'note';
      const lines = source.path && typeof source.text === 'string' ? source.text.split('\n') : [];
      const first = source.lines?.[0] || 1;
      const excerptEl = lines.length
        ? domEl('pre',{},domEl('code',{},
            ...lines.slice(0,14).map((line,idx)=>domEl('span',{class:'line'},domEl('i',{},String(first + idx)),line || ' ')),
            lines.length > 14 ? domEl('span',{class:'line more'},domEl('i',{}),'…') : null,
          ))
        : null;
      const noteEl = !source.path && (source.text || source.method)
        ? domEl('p',{class:'source-note'},source.text || '',source.method ? domEl('span',{},source.method) : null)
        : null;
      const contentNoteEl = content
        ? domEl('p',{class:'source-note source-content'},(content.innerText || content.textContent).trim())
        : null;
      const title = content ? link.getAttribute('data-node-label') || content.closest('.panel')?.querySelector('h2')?.textContent : source.title || source.path || id;
      const number = /^\d+$/.test(link.textContent.trim()) ? link.textContent.trim() : '';
      const safeUrl = typeof source.url === 'string' && /^https?:/i.test(source.url.trim()) ? source.url.trim() : '';
      const footerEl = (source.revision || safeUrl || content)
        ? domEl('footer',{},
            content ? domEl('a',{href:`#${encodeURIComponent(blockId)}`},`${say('Read this paragraph','阅读这段')} ↗`) : null,
            source.revision ? domEl('span',{class:'source-pin'},`${say('Pinned at','固定在')} `,domEl('code',{},String(source.revision).slice(0,7))) : null,
            safeUrl ? domEl('a',{href:safeUrl,target:'_blank',rel:'noopener noreferrer'},`${say('Open source','打开原文')} ↗`) : null,
          )
        : null;
      card.replaceChildren(
        domEl('header',{},
          domEl('span',{class:'source-icon','data-kind':kind,'aria-hidden':'true'},svgIconEl(sourceIconPaths[kind])),
          domEl('span',{class:'source-head'},domEl('b',{},title || ''),where ? domEl('span',{class:'source-where'},where) : null),
          number ? domEl('span',{class:'source-number'},number) : null,
        ),
        ...[contentNoteEl,excerptEl,noteEl,footerEl].filter(Boolean),
      );
      card.hidden = false;
      card.scrollTop = 0;
      const box = link.getBoundingClientRect(), width = Math.min(520,innerWidth - 24);
      card.style.width = `${width}px`;
      card.style.left = `${Math.max(12,Math.min(innerWidth - width - 12,box.left - 24)) + scrollX}px`;
      const below = box.bottom + 8 + card.offsetHeight < innerHeight;
      const top = below ? box.bottom + 8 : box.top - 8 - card.offsetHeight;
      card.style.top = `${Math.max(12,Math.min(innerHeight - card.offsetHeight - 12,top)) + scrollY}px`;
    };
    all('.cite a[href^="#source-"]').forEach(link=>{
      link.addEventListener('mouseenter',()=>show(link)); link.addEventListener('focus',()=>show(link));
      link.addEventListener('mouseleave',hide); link.addEventListener('blur',hide);
    });
    // A diagram node tied to a source opens the same card, so a code diagram doubles as a code tour.
    all('.diagram-preview[data-node-sources],.diagram-preview[data-node-blocks]').forEach(preview=>{
      let map = {}, blocks = {}; try { map = JSON.parse(preview.dataset.nodeSources || '{}'); blocks = JSON.parse(preview.dataset.nodeBlocks || '{}'); } catch {}
      all('[data-node-id]',preview).forEach(node=>{
        const nodeId = node.dataset.nodeId;
        const id = Object.hasOwn(map,nodeId) ? map[nodeId] : '', blockId = Object.hasOwn(blocks,nodeId) ? blocks[nodeId] : ''; if (!id && !blockId) return;
        node.classList.add('has-source');
        node.addEventListener('mouseenter',()=>show(node,id || '',blockId)); node.addEventListener('mouseleave',hide);
        node.addEventListener('focus',()=>show(node,id || '',blockId)); node.addEventListener('blur',hide);
        if (blockId) {
          node.setAttribute('tabindex','0'); node.setAttribute('role','button');
          node.setAttribute('aria-label',node.getAttribute('data-node-label') || node.dataset.nodeId);
          node.setAttribute('aria-describedby',blockId);
          node.addEventListener('keydown',event=>{ if (event.key==='Enter'||event.key===' ') { event.preventDefault(); node.dispatchEvent(new MouseEvent('click',{bubbles:true})); } });
        }
      });
    });
    document.addEventListener('keydown',event=>{
      if (event.key === 'Escape') {
        if (card.contains(document.activeElement)) opener?.focus();
        clearTimeout(hideTimer); card.hidden = true;
      } else if (event.key === 'Tab' && !card.hidden && opener) {
        // Visit the floating links after their opener, then resume the document's normal tab order.
        const links = all('a[href]',card);
        if (!event.shiftKey && event.target === opener && links.length) { event.preventDefault(); links[0].focus(); }
        else if (event.shiftKey && event.target === links[0]) { event.preventDefault(); opener.focus(); }
        else if (!event.shiftKey && event.target === links.at(-1)) { opener.focus(); card.hidden = true; }
      }
    });
  }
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
  root.classList.add('js');
  applyTheme();
  cropDiagramPreviews();
  linkTerms();
  setupWalks();
  setupAsk();
  setupSourceCards();
  all('[data-feedback-menu]').forEach(menu=>{
    const summary = menu.querySelector('summary'), copyBtn = menu.querySelector('[data-copy-email]');
    let copyTimer;
    document.addEventListener('click',event=>{ if (menu.open && !menu.contains(event.target)) menu.open = false; });
    menu.addEventListener('keydown',event=>{
      if (event.key === 'Escape' && menu.open) { event.stopPropagation(); menu.open = false; summary?.focus({preventScroll:true}); }
    });
    if (copyBtn) {
      const label = copyBtn.querySelector('[data-copy-label]'), initialText = label?.textContent || '';
      copyBtn.addEventListener('click',async()=>{
        const email = copyBtn.dataset.copyEmail || '';
        let ok = false;
        try { await copyText(email); ok = true; } catch {
          const area = document.createElement('textarea'); area.value = email; area.setAttribute('readonly','');
          area.style.cssText = 'position:fixed;opacity:0;pointer-events:none'; document.body.appendChild(area); area.select();
          try { ok = document.execCommand('copy'); } catch {} area.remove();
        }
        if (!label || !ok) return;
        label.textContent = words.copied;
        copyBtn.classList.add('is-copied');
        clearTimeout(copyTimer);
        copyTimer = setTimeout(()=>{ label.textContent = initialText; copyBtn.classList.remove('is-copied'); },1800);
      });
    }
  });
  layoutBoard();
  Promise.resolve(document.fonts?.ready).then(()=>requestAnimationFrame(()=>requestAnimationFrame(relayout)));
  let resizeFrame;
  window.addEventListener('resize',()=>{cancelAnimationFrame(resizeFrame);resizeFrame = requestAnimationFrame(relayout);});
})();
