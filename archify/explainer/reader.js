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
    // One set of column lines per section. Panels fill the shortest fitting column in source
    // order; a panel that fits no column closes the section above it and uses its authored width,
    // or the full width when automatic. The
    // last panel of every column stretches to the section bottom, so column edges and bottoms align.
    function simulate(template, section, forced = []) {
      let line = 1, cursor = 0, waste = 0, wide = 0, previous;
      const placed = [], options = [], chosen = [];
      const columns = template.map((span,index)=>{
        const column = {span,line,index};
        line += span;
        return column;
      });
      function reset() {
        for (const column of columns) { column.next = 0; column.last = null; }
        previous = {top:0,index:-1,height:0};
      }
      function close() {
        const first = placed[0];
        if (placed.length === 1 && !first.item.fixed && columns.length > 1
          && columns.some(column=>column.last === first)) {
          Object.assign(first,{line:1,span:12,height:first.item.height[12]});
          cursor += first.height + gap;
          reset();
          return;
        }
        const bottom = Math.max(...columns.map(column=>column.next)) - gap;
        if (bottom <= 0) return;
        for (const {span,next,last} of columns) {
          waste += px(span) * (next ? bottom - (next - gap) : bottom * 1.6);
          if (last) last.height = cursor + bottom - last.top;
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
        // Keep reading order even when a later panel fits in a column farther left.
        const start = column => Math.max(column.next,column.index < previous.index
          ? previous.top + Math.min(160,previous.height / 2) : previous.top);
        const bottom = column => start(column) + item.height[column.span];
        const column = choices[forced[index]] || choices.reduce((a,b)=>bottom(b) < bottom(a) - 1 ? b : a);
        chosen.push(choices.indexOf(column));
        const {span,next,last} = column, top = start(column), height = item.height[span];
        if (top > next) {
          waste += px(span) * (top - next) * (last ? 1 : 1.6);
          if (last) last.height += top - next;
        }
        const entry = {item,line:column.line,span,top:cursor + top,height};
        placed.push(entry);
        previous = {top,index:column.index,height};
        column.next = top + height + gap;
        column.last = entry;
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
      if (!svg.getBoundingClientRect().width) return;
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
    if (viewer?.ready) sendViewer();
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
  toolMenu(document.querySelector('.export-menu'),item=>item.matches('[data-print]') ? window.print() : exportImage(item.dataset.exportImage));
  // Long image: keep complete tables and code in a static image, at up to twice the pixel
  // density. Controls, dialogs and walk-through bars are left out. Browsers that refuse to export a
  // foreignObject canvas (Safari) get a notice pointing to Print / PDF.
  async function pageImage(format = 'png') {
    exportingCount++;
    try {
      const shell = document.querySelector('.shell'), liveWidth = root.clientWidth;
      const liveShellWidth = shell.getBoundingClientRect().width;
      const omitLightControls = new Set(all(ARCHIFY_EXPORT_CONTRACT.omitSelector,root));
      const readingElements = selector => all(selector,shell).filter(el=>!el.closest(ARCHIFY_EXPORT_CONTRACT.omitSelector));
      const maxOverflow = tables => {
        let overflow = 0;
        for (const table of tables) overflow = Math.max(overflow,horizontalOverflow(table));
        return Math.ceil(overflow);
      };
      const expandingTables = new Set(readingElements('.table-scroll').filter(el=>horizontalOverflow(el) > 0));
      const tableAncestors = new Set();
      for (const table of readingElements('table')) {
        if (table.closest('pre,.diff-scroll,.diagram-preview')) continue;
        for (let el = table.parentElement; el && el !== shell; el = el.parentElement) {
          if (horizontalOverflow(el) > 1 && ['auto','scroll'].includes(getComputedStyle(el).overflowX)) expandingTables.add(el);
        }
      }
      for (const table of expandingTables) {
        for (let el = table.parentElement; el && el !== shell && !el.matches('.panel-body,.panel,.board'); el = el.parentElement) tableAncestors.add(el);
      }
      let width = liveWidth + maxOverflow(expandingTables);
      let height = Math.ceil(shell.getBoundingClientRect().height + 48);
      const wrap = new Set(readingElements('pre,.diff-scroll').filter(el=>horizontalOverflow(el) > 1));
      const wrapAncestors = new Set();
      for (const item of wrap) {
        for (let el = item.parentElement; el && el !== shell; el = el.parentElement) wrapAncestors.add(el);
      }
      if (board && (wrap.size || width > liveWidth)) {
        for (const spacer of all(':scope>.board-spacer',board)) omitLightControls.add(spacer);
      }

      // Keep the live scripting mode when an inline media rule moves into a scriptless image.
      // Width and height conditions still belong to the viewport used for layout.
      const pinScriptingMedia = media => media.replace(/\(\s*scripting(?:\s*:\s*[\w-]+)?\s*\)/gi,
        feature=>window.matchMedia(feature).matches ? '(min-width: 0px)' : '(max-width: -1px)');
      const inlineRule = rule => {
        const {cssText,cssRules,selectorText} = rule;
        if (cssRules && selectorText === undefined) {
          const header = rule.type === CSSRule.MEDIA_RULE
            ? `@media ${pinScriptingMedia(rule.conditionText)}`
            : cssText.slice(0,cssText.indexOf('{'));
          return `${header}{${Array.from(cssRules,inlineRule).join('\n')}}`;
        }
        // In a foreignObject the document element no longer matches :root. Rewrite the
        // selector only, keeping declaration values (including generated content) intact.
        if (rule.type === CSSRule.STYLE_RULE && selectorText.includes(':root')) {
          const selector = selectorText.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|:root\b/g,
            token=>token === ':root' ? '[data-archify-artifact]' : token);
          return selector + cssText.slice(selectorText.length);
        }
        return cssText;
      };

      // Copy the light tree once, skipping payload scripts and reader UI before their
      // descendants are copied. Only the clone receives export layout and serialized form state.
      const clone = root.cloneNode(false);
      const excludedContent = 'script,noscript,iframe,link[rel~=stylesheet i]';
      const parents = [[root,clone]];
      while (parents.length) {
        const [source,parent] = parents.pop();
        for (const node of source.childNodes) {
          const tag = node.localName;
          if (tag && (omitLightControls.has(node) || node.matches(excludedContent))) continue;
          if (tag === 'style' && (node.disabled || node.sheet?.disabled)) continue;
          const copy = node.cloneNode(false);
          parent.append(copy);
          if (!tag) continue;
          if (tag === 'style') {
            copy.textContent = node.sheet ? Array.from(node.sheet.cssRules,inlineRule).join('\n') : node.textContent;
            if (node.media) copy.setAttribute('media',pinScriptingMedia(node.media));
            continue;
          }
          if (tag === 'textarea') {
            copy.textContent = node.value;
            continue;
          }
          if (tag === 'input') {
            copy.toggleAttribute('checked',node.checked);
            if (node.type !== 'file' && (node.value || node.hasAttribute('value'))) copy.setAttribute('value',node.value);
          } else if (tag === 'option') {
            copy.toggleAttribute('selected',node.selected);
          }
          if (expandingTables.has(node)) copy.setAttribute('data-export-table-scroll','');
          if (tableAncestors.has(node)) copy.setAttribute('data-export-table-ancestor','');
          if (wrap.has(node)) copy.classList.add(tag === 'pre' ? 'export-code' : 'export-diff');
          if (wrapAncestors.has(node)) copy.setAttribute('data-export-wrap-ancestor','');
          if (node.childNodes.length) parents.push([node,copy]);
        }
      }

      const svgNamespace = 'http://www.w3.org/2000/svg';
      const svgDocumentUrl = document.URL.split('#')[0];
      const svgBaseUrl = document.baseURI;
      const explicitBase = document.querySelector('base[href]');
      const svgUrlAttrs = new Set(['fill','stroke','filter','clip-path','mask','marker','marker-start','marker-mid','marker-end','cursor','shape-inside','shape-subtract','offset-path','color-profile']);
      const svgPerShapeGeom = [['x','0px'],['y','0px'],['cx','0px'],['cy','0px'],['r','0px'],['rx','auto'],['ry','auto'],['d','none']];
      const svgSizeTags = new Set(['svg','rect','image','foreignObject','use']);
      const paintServerTags = new Set(['linearGradient','radialGradient','pattern','filter','clipPath','mask','marker']);
      const inheritedSvgProps = ['fill','fill-opacity','fill-rule','stroke','stroke-opacity','stroke-width','stroke-dasharray','stroke-dashoffset','stroke-linecap','stroke-linejoin','stroke-miterlimit','color','visibility','clip-rule','color-interpolation','color-interpolation-filters','paint-order','shape-rendering','font-family','font-size','font-weight','font-style','font-stretch','font-variant','letter-spacing','word-spacing','text-anchor','dominant-baseline'];
      const paintSvgProps = [['stop-color','rgb(0, 0, 0)'],['stop-opacity','1'],['flood-color','rgb(0, 0, 0)'],['flood-opacity','1'],['lighting-color','rgb(255, 255, 255)'],['opacity','1'],['mask-type','luminance'],['vector-effect','none'],['filter','none'],['clip-path','none'],['mask','none'],['marker-start','none'],['marker-mid','none'],['marker-end','none'],['transform','none']];

      const resolveSvgFragment = (raw,fromCss = false) => {
        const value = raw.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g,'').replace(/[\t\n\r]/g,'');
        if (!value.includes('#')) return raw;
        if (value.startsWith('#') && (fromCss || !explicitBase)) return value;
        try {
          const resolved = new URL(value,svgBaseUrl).href;
          const index = resolved.indexOf('#');
          if (resolved.slice(0,index) === svgDocumentUrl) return resolved.slice(index);
          return resolved;
        } catch {
          return raw;
        }
      };
      const decodeSvgCssUrl = value => value.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\n\r\f])?|(\r\n|[\s\S]))/gi,(_,hex,ch)=>{
        if (!hex) return /[\r\n\f]/.test(ch) ? '' : ch;
        const code = parseInt(hex,16);
        return !code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code);
      });
      const mapSvgCssUrls = (css,visit) => {
        if (!/url\(/i.test(css)) return css;
        // Skip comments and ordinary strings, including strings in content declarations.
        const tokens = /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\(\s*(?:"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)'|((?:\\(?:[0-9a-f]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f])|[^\s"'()\\])*))\s*\)|(?:\\[\s\S]|[\w\u0080-\uffff-])+/gi;
        return css.replace(tokens,(token,double,single,bare)=>{
          const raw = double ?? single ?? bare;
          if (raw === undefined) return token;
          const url = decodeSvgCssUrl(raw);
          const mapped = visit(url);
          if (mapped === undefined || mapped === url) return token;
          return 'url("' + mapped.replace(/["\\\n\r\f]/g,ch=>'\\' + ch.codePointAt(0).toString(16) + ' ') + '")';
        });
      };
      const svgHrefAttr = (el,attr) => el.namespaceURI === svgNamespace && el.localName !== 'a' && (attr.localName === 'href' || attr.name === 'xlink:href');
      const svgCssAttr = (el,attr) => attr.name === 'style' || (el.namespaceURI === svgNamespace && svgUrlAttrs.has(attr.name));

      const snapshotRetainedSvgStyles = (liveRoot,copyRoot) => {
        for (const stack = [[liveRoot,copyRoot,false]]; stack.length;) {
          const [lEl,copy,inPaintServer] = stack.pop();
          if (lEl.matches('style,script,noscript')) continue;
          const painted = inPaintServer || paintServerTags.has(lEl.localName);
          if (lEl.namespaceURI === svgNamespace) {
            const cs = getComputedStyle(lEl), priority = painted ? 'important' : '';
            const parentStyle = painted || lEl === liveRoot ? null : getComputedStyle(lEl.parentElement);
            function keep(prop,initial,priority,force) {
              const value = cs.getPropertyValue(prop);
              if (value && (force || value !== initial)) copy.style.setProperty(prop,value,priority);
            }
            if (painted || parentStyle) for (const prop of inheritedSvgProps) {
              keep(prop,parentStyle?.getPropertyValue(prop),priority,painted);
            }
            for (const [prop,initial] of paintSvgProps) keep(prop,initial,priority,painted);
            // The relocated copy may no longer match the selectors that set its geometry.
            for (const [prop,initial] of svgPerShapeGeom) keep(prop,initial,'important',lEl.hasAttribute(prop));
            if (svgSizeTags.has(lEl.localName)) {
              const computed = lEl.computedStyleMap?.();
              for (const prop of ['width','height']) {
                // Computed style preserves percentages in the original viewport.
                const value = computed?.get(prop)?.toString() || cs.getPropertyValue(prop);
                if (value && (value !== 'auto' || lEl.hasAttribute(prop))) copy.style.setProperty(prop,value,'important');
              }
            }
          }
          for (let i = lEl.children.length - 1; i >= 0; i--) stack.push([lEl.children[i],copy.children[i],painted]);
        }
        if (/currentcolor/i.test(copyRoot.outerHTML) && !copyRoot.style.color) {
          copyRoot.style.color = window.getComputedStyle(liveRoot).color;
        }
      };

      const referenceElements = 'svg,svg *,[style],style';
      function visitReferences(el,visit) {
        const css = source => mapSvgCssUrls(source,raw=>visit(resolveSvgFragment(raw,true),raw));
        if (el.localName === 'style') {
          const text = css(el.textContent);
          if (text !== el.textContent) el.textContent = text;
        }
        for (const attr of [...el.attributes]) {
          const href = svgHrefAttr(el,attr);
          const mapped = href ? visit(resolveSvgFragment(attr.value),attr.value,true)
            : svgCssAttr(el,attr) ? css(attr.value) : undefined;
          if (mapped === null) el.removeAttributeNode(attr);
          else if (mapped !== undefined && mapped !== attr.value) attr.value = mapped;
        }
      }
      const buildRetainedOmittedSvgDefs = exportRoot => {
        const candidates = new Map();
        for (const control of omitLightControls) {
          for (const el of [control,...all('[id]',control)]) {
            if (el.namespaceURI === svgNamespace && el.id && !el.matches('script,style') && !candidates.has(el.id)) candidates.set(el.id,el);
          }
        }
        if (!candidates.size) return null;
        const keptIds = new Set(all('[id]',exportRoot).map(el=>el.id)), pending = new Set();
        if (exportRoot.id) keptIds.add(exportRoot.id);
        const addRef = fragment => {
          if (!fragment.startsWith('#') || fragment.length === 1) return;
          const id = fragment.slice(1);
          pending.add(id);
          try { pending.add(decodeURIComponent(id)); } catch {}
        };
        for (const el of [exportRoot,...all(referenceElements,exportRoot)]) visitReferences(el,addRef);
        const retained = new Map();
        // Iterating a Set visits IDs added while scanning a retained definition.
        for (const id of pending) {
          const candidate = candidates.get(id);
          if (!candidate || keptIds.has(id) || retained.has(candidate)) continue;
          const copy = candidate.cloneNode(true);
          snapshotRetainedSvgStyles(candidate,copy);
          for (const child of all(excludedContent+',style',copy)) child.remove();
          for (const el of [copy,...all('*',copy)]) visitReferences(el,addRef);
          retained.set(candidate,copy);
        }
        if (!retained.size) return null;

        const template = byId('explainer-image-definitions').content.firstElementChild;
        const holder = template.cloneNode(false);
        const byViewport = new Map();
        const seenIds = new Set(keptIds);
        for (const candidate of candidates.values()) {
          const copy = retained.get(candidate);
          if (!copy || seenIds.has(candidate.id)) continue;
          let ancestor = candidate.parentElement;
          while (ancestor && !retained.has(ancestor)) ancestor = ancestor.parentElement;
          if (ancestor) continue;
          for (const el of [copy,...all('*',copy)]) {
            el.removeAttribute('class');
            for (const {name} of [...el.attributes]) {
              if (name.startsWith('data-') || ['role','tabindex','aria-haspopup'].includes(name)) el.removeAttribute(name);
            }
            if (!el.id) continue;
            if (seenIds.has(el.id)) el.removeAttribute('id');
            else seenIds.add(el.id);
          }
          const owner = candidate.ownerSVGElement;
          let defs = byViewport.get(owner);
          if (!defs) {
            const viewport = template.firstElementChild.cloneNode(true);
            if (owner) {
              for (const name of ['viewBox','preserveAspectRatio']) {
                if (owner.hasAttribute(name)) viewport.setAttribute(name,owner.getAttribute(name));
              }
            }
            const cs = owner && getComputedStyle(owner), box = owner?.getBoundingClientRect();
            for (const dim of ['width','height']) {
              const value = parseFloat(cs?.[dim]) || box?.[dim] || owner?.[dim]?.baseVal?.value || owner?.viewBox?.baseVal?.[dim] || 0;
              viewport.setAttribute(dim,String(value));
              viewport.style.setProperty(dim,value + 'px','important');
            }
            defs = viewport.firstElementChild;
            holder.append(viewport);
            byViewport.set(owner,defs);
          }
          defs.append(copy);
        }
        return holder;
      };

      const retainedDefs = buildRetainedOmittedSvgDefs(clone);
      if (retainedDefs) clone.querySelector('body').append(retainedDefs);
      const localizeReference = (resolved,raw,href) => href && raw.trim().startsWith('#') && !resolved.startsWith('#') ? null : resolved;
      for (const el of [clone,...all(referenceElements,clone)]) visitReferences(el,localizeReference);
      for (const base of all('base[href]',clone)) base.removeAttribute('href');
      for (const el of all('.reader-highlight,.focusing',clone)) el.classList.remove('reader-highlight','focusing');
      for (const svg of all('.diagram-preview>svg',clone)) svg.style.setProperty('min-width','0px','important');

      const exportStyle = clone.querySelector('#explainer-image-style');
      if (exportStyle) {
        exportStyle.removeAttribute('media');
        clone.querySelector('head').append(exportStyle);
      }
      const copyBoard = clone.querySelector('.board');
      if (wrap.size) {
        copyBoard.classList.remove('measured');
        all(':scope>.panel',copyBoard).forEach(panel=>panel.style.gridRow='');
      }
      const copyShell = clone.querySelector('.shell');
      function resizeExport(frame) {
        clone.style.width = width + 'px';
        if (frame) frame.style.width = clone.style.width;
        if (width > liveWidth) copyShell.style.width = liveShellWidth + width - liveWidth + 'px';
      }
      if (width > liveWidth) {
        copyBoard.style.display = 'flex';
        copyBoard.style.flexDirection = 'column';
        copyShell.style.maxWidth = 'none';
      }
      resizeExport();

      const pictureMedia = all('picture>source[media]',clone).map(source=>[source,pinScriptingMedia(source.media)]);
      const syncPictureMedia = win => {
        if (pictureMedia.length && win !== window) {
          // Flush changes to the embedding frame before querying its resized viewport.
          win.frameElement.getBoundingClientRect();
          clone.getBoundingClientRect();
        }
        for (const [source,query] of pictureMedia) {
          if (query.trim()) source.media = win.matchMedia(query).matches ? 'all' : 'not all';
        }
      };
      const waitStagedImages = async doc => {
        const images = all('img',doc);
        if (!images.length) return;
        // Give responsive sources a rendering opportunity to update currentSrc before decode.
        await Promise.race([
          new Promise(resolve=>afterPaint(resolve,doc.defaultView)),
          new Promise(resolve=>setTimeout(resolve,40)),
        ]);
        let timer;
        try {
          await Promise.race([
            Promise.all(images.map(img=>img.decode().catch(()=>{
              if (img.complete) return;
              return new Promise(resolve=>{
                img.addEventListener('load',resolve,{once:true});
                img.addEventListener('error',resolve,{once:true});
              });
            }))),
            new Promise((_,reject)=>{ timer = setTimeout(()=>reject(new Error('Export image load timed out')),10000); }),
          ]);
        } finally { clearTimeout(timer); }
      };
      const refineFrameTables = frame => {
        const tables = all('.table-scroll,[data-export-table-scroll]',copyShell);
        const widen = extra => {
          width += extra;
          resizeExport(frame);
        };
        const remaining = maxOverflow(tables);
        if (remaining) widen(remaining);
        for (const table of tables) {
          if (!table.hasAttribute('data-export-table-scroll') || horizontalOverflow(table) <= 1) continue;
          table.style.setProperty('min-width',`${table.scrollWidth}px`,'important');
          table.style.setProperty('overflow-x','visible','important');
          const panel = table.closest('.panel');
          if (panel) {
            const clipped = Math.ceil(table.getBoundingClientRect().right - panel.getBoundingClientRect().right + 20);
            if (clipped > 0) widen(clipped);
          }
        }
        if (tables.some(table=>horizontalOverflow(table) > 1)) throw new Error('Export table does not fit');
      };
      if (width > liveWidth || wrap.size || clone.querySelector('[data-diagram-fit="scroll"]')) {
        // Measure the clone at the export viewport. Its styles, focus and layout stay
        // isolated from the reader, including while images settle after a second resize.
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox','allow-same-origin');
        frame.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${window.innerHeight}px;border:0;visibility:hidden;pointer-events:none`;
        const loaded = new Promise(resolve=>frame.addEventListener('load',resolve,{once:true}));
        frame.srcdoc = '<!doctype html>';
        root.append(frame);
        try {
          await loaded;
          const doc = frame.contentDocument;
          doc.replaceChild(clone,doc.documentElement);
          syncPictureMedia(frame.contentWindow);
          await Promise.all([doc.fonts.ready,waitStagedImages(doc)]);
          if (width > liveWidth) {
            const previousWidth = width;
            refineFrameTables(frame);
            if (width !== previousWidth) {
              syncPictureMedia(frame.contentWindow);
              await waitStagedImages(doc);
            }
          }
          height = Math.ceil(copyShell.getBoundingClientRect().height + 48);
        } finally { frame.remove(); }
      } else {
        syncPictureMedia(window);
      }

      const namespaces = new Map([
        ['xml','http://www.w3.org/XML/1998/namespace'],['xlink','http://www.w3.org/1999/xlink'],
        ['xmlns','http://www.w3.org/2000/xmlns/'],
      ]);
      const xmlns = namespaces.get('xmlns');
      for (const el of [clone,...all('*',clone)]) for (const attr of [...el.attributes]) {
        const {name,value} = attr;
        if (attr.namespaceURI || !name.includes(':')) continue;
        el.removeAttributeNode(attr);
        const qualified = /^([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)$/.exec(name);
        if (!qualified) continue;
        const [,prefix,local] = qualified, declaration = prefix.toLowerCase() === 'xmlns';
        if (declaration && (!value || /^(xml|xmlns)$/i.test(local))) continue;
        let ns = declaration ? xmlns : namespaces.get(prefix);
        for (let anc = el; !ns && anc; anc = anc.parentElement) {
          ns = anc.getAttributeNS(xmlns,prefix) || anc.getAttribute(`xmlns:${prefix}`);
        }
        ns ||= `urn:archify-ns:${prefix}`;
        if (declaration || !el.hasAttributeNS(ns,local)) {
          try { el.setAttributeNS(ns,name,value); } catch {}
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
      if (blob.type !== `image/${format}`) notify(formatMessage(messages.exportSubstituted,format.toUpperCase()));
      link.href = URL.createObjectURL(blob); link.download = `${(document.querySelector('h1')?.textContent || 'explainer').trim().replace(/[\\/:*?"<>|]+/g,' ').slice(0,80)}.${extension}`;
      document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(link.href),4000);
    } catch { notify(formatMessage(messages.exportFailed,`"${words.print}"`)); }
    finally { if (exportToggle) exportToggle.disabled = false; }
  }
  window.ArchifyExplainer = {pageImage};
  // Only the isolated srcdoc copy receives this bridge. The payload remains byte-for-byte native.
  const viewerDialog = byId('diagram-dialog');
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
      const end = html.toLowerCase().lastIndexOf('<\/body>');
      frame.srcdoc = end < 0 ? html + script : html.slice(0,end) + script + html.slice(end);
    },()=>notify(messages.diagramOpenFailed));
  }
  // The page stores each native Viewer gzip-compressed; inflate it once, on first open.
  function nativeHtml(diagram) {
    if (typeof diagram.html === 'string') return Promise.resolve(diagram.html);
    const bytes = Uint8Array.from(atob(diagram.htmlGzip),character=>character.charCodeAt(0));
    return diagram.inflating ||= new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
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
  const targetOf = link => ({
    preview:previewOf(link.dataset.diagramLink),nodes:hashNodes(link.dataset.diagramHash) || [],edges:diagramEdges(link),
  });
  all('[data-diagram-link]').forEach(link=>{
    link.addEventListener('click',event=>{ event.preventDefault(); openViewer(link.dataset.diagramLink,link.dataset.diagramHash || '',link); });
    // A walk-through owns the highlight while it runs.
    const highlight = active => { if (walking) return; const {preview,nodes,edges} = targetOf(link); spotlight(preview,active ? nodes : [],active ? edges : []); };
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
  // Walk-through: step lists that point into a diagram, and sequence diagrams message by message.
  // Each step lights its part of the diagram; arrow keys move, Escape ends.
  let walking = null;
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
    walking = {control,end:()=>{ const refocus = bar.contains(document.activeElement); document.removeEventListener('keydown',keys); bar.remove(); control.hidden = false; control.setAttribute('aria-pressed','false'); if (refocus) control.focus(); show(-1); walking = null; replan(); }};
    render();
  }
  function addWalk(label,items,show,interactive = false) {
    const control = button(`▶ ${label}`,{class:interactive ? 'walk-start interactive' : 'walk-start','aria-pressed':'false'},
      ()=>walk(control,items,show));
    return control;
  }
  function setupWalks() {
    all('ol.steps').forEach(list=>{
      const steps = all(':scope>li',list).filter(item=>item.querySelector('[data-diagram-link]'));
      if (steps.length < 2) return;
      list.before(addWalk(words.walk,steps,index=>{
        steps.forEach((step,i)=>step.classList.toggle('walk-current',i === index));
        all('.diagram-preview').forEach(preview=>spotlight(preview));
        if (index < 0) return;
        const {preview,nodes,edges} = targetOf(steps[index].querySelector('[data-diagram-link]'));
        spotlight(preview,nodes,edges);
        const box = preview?.getBoundingClientRect();
        if (box && (box.bottom < 0 || box.top > innerHeight)) preview.scrollIntoView({block:'nearest',behavior:'smooth'});
      },true));
    });
    // A workflow no step list walks through can be walked node by node, in the order it was written,
    // each node lit with the edges that lead into it.
    const walked = new Set(all('ol.steps [data-diagram-link]').map(link=>link.dataset.diagramLink));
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
        if (index < 0) { spotlight(preview); return; }
        const item = items[index];
        let target, text;
        if (flow) {
          const into = (diagram.semantic?.edges || []).filter(edge=>edge.to === item.id
            && (index === 0 || items.slice(0,index).some(seen=>seen.id === edge.from)));
          spotlight(preview,[item.id,...into.map(edge=>edge.from)],into.map(edge=>edge.id));
          target = nodeElement(item.id);
          text = item.label || item.id;
        } else {
          const {edgeFrom,edgeTo,edgeId,edgeLabel} = item.dataset;
          spotlight(preview,[edgeFrom,edgeTo],[edgeId]);
          target = item;
          text = `${label(edgeFrom)} → ${label(edgeTo)}${say(': ','：')}${edgeLabel || ''}`;
        }
        const box = target?.getBoundingClientRect();
        if (box && (box.top < 0 || box.bottom > innerHeight - 80)) target.scrollIntoView({block:'center',behavior:'smooth'});
        return text;
      }));
    });
  }
  const quoteBlock = 'p,li,dt,dd,pre,th,td,figcaption,h2,h3,h4,summary,div';
  function fingerprint(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return `${text.length}:${hash >>> 0}`;
  }
  function quoteIndex(panel, preview) {
    const skip = '[data-follow-up-ui],.panel-id,.diagram-fit-status,.diagram-semantics,button,input,svg,[hidden]'
      + (preview ? '' : ',.walk-bar,.cite,.typical-ref');
    const nodes = [], sites = [];
    let text = '', block, site;
    for (const node of textNodes(panel,skip)) {
      if (!node.length) continue;
      const next = node.parentElement.closest(quoteBlock);
      if (block !== next) {
        if (nodes.length) text += '\n';
        block = next;
        const targets = all('.cite a',block).filter(link => link.closest(quoteBlock) === block);
        site = targets.length ? {start:text.length, targets:targets.map(link => link.hash)} : null;
        if (site) sites.push(site);
      }
      const start = text.length;
      text += node.data;
      nodes.push({node,start,end:text.length});
      if (site) site.end = text.length;
    }
    for (const site of sites) {
      site.prefix = '[' + JSON.stringify(site.targets) + ',';
      site.key = site.prefix + JSON.stringify(fingerprint(text.slice(site.start,site.end))) + ']';
    }
    return {text,nodes,sites};
  }
  const citations = ({sites},start,end) => sites.filter(site => site.start < end && start < site.end);
  const unique = (text,part) => text.indexOf(part) === text.lastIndexOf(part);
  function capture(index,range) {
    const {text,nodes} = index;
    const selected = nodes.filter(({node}) => range.intersectsNode(node)
      && (node !== range.startContainer || node.length !== range.startOffset)
      && (node !== range.endContainer || range.endOffset));
    if (!selected.length) return null;
    const first = selected[0], last = selected.at(-1);
    const start = first.start + (first.node === range.startContainer ? range.startOffset : 0);
    const end = last.start + (last.node === range.endContainer ? range.endOffset : last.node.length);
    const quote = text.slice(start,end);
    if (quote.trim().length < 2) return null;
    const before = text.slice(Math.max(0,start-64),start), after = text.slice(end,end+64);
    const sources = citations(index,start,end), site = sources[0];
    const anchor = {version:3,start,end,quote,before,after,fingerprint:fingerprint(text),
      uniqueContext:unique(text,before+quote+after),sources:sources.map(site => site.key)};
    if (sources.length === 1 && start >= site.start && end <= site.end
      && index.sites.filter(other => other.key === site.key).length === 1) anchor.sourceOffset = start-site.start;
    return anchor;
  }
  function locate(index,anchor) {
    const {text,nodes,sites} = index, {quote,before,after,version,sources,sourceOffset} = anchor;
    const context = before+quote+after;
    let start = anchor.start;
    if (anchor.fingerprint !== fingerprint(text) || !text.startsWith(context,start-before.length)) {
      const at = text.indexOf(context);
      start = version === 3 && at >= 0 && anchor.uniqueContext && unique(text,context)
        && (before || after || context === text) ? at+before.length : -1;
    }
    if (version === 3) {
      if (!Array.isArray(sources)) return null;
      const intact = sources.length === 1 && Number.isSafeInteger(sourceOffset) && sourceOffset >= 0
        ? sites.filter(site => site.key === sources[0]) : [];
      const site = intact.length === 1 ? intact[0] : intact.find(site => site.start+sourceOffset === start);
      if (site) {
        start = site.start+sourceOffset;
        if (start+quote.length > site.end || !text.startsWith(quote,start)) return null;
      } else {
        const blocks = citations(index,start,start+quote.length);
        if (intact.length || blocks.length !== sources.length
          || blocks.some((block,i) => typeof sources[i] !== 'string' || !sources[i].startsWith(block.prefix))) return null;
      }
    } else if (version !== undefined && version !== 2 || citations(index,start,start+quote.length).length) return null;
    const end = start+quote.length;
    if (start < 0) return null;
    const first = nodes.find(node => node.start <= start && node.end > start);
    const last = nodes.find(node => node.start < end && node.end >= end);
    if (!first || !last) return null;
    const range = document.createRange();
    range.setStart(first.node,start-first.start);
    range.setEnd(last.node,end-last.start);
    return {start,end,range};
  }

  function setupFollowUps() {
    const named = name => byId('explainer-follow-up-'+name);
    const list = named('list'), annotation = named('annotation'), heading = named('composer-title');
    const dialog = heading.closest('dialog'), form = dialog.firstElementChild;
    const [,quote,chips,area,footer] = form.children, [note,draft,cancel,save] = footer.children;
    const [header,items] = list.children, [,status,copyAll,closeList] = header.children;
    const [caption,answer,excerpt,error,actions] = annotation.children;
    const [number,close] = caption.children, [edit,remove] = actions.children;
    const toggle = document.querySelector(`[aria-controls="${list.id}"]`);
    const floating = document.querySelector('.ask-floating'), manual = named('copy-title').closest('dialog');
    const selectedCopy = manual.querySelector('textarea'), mast = document.querySelector('.masthead');
    const {locationChanged:stale,temporaryStorage:temporary} = messages;
    const panels = new Map(all('.board > .panel').map((element,order) => [element.id,{
      element,order,panelId:element.id,title:element.dataset.title || words.answer,ask:element.querySelector('.ask-button'),
      number:element.querySelector('.panel-id').textContent.trim(),
    }]));
    const title = ({panelId,title,number}) => panelId === 'answer' ? title : formatMessage(messages.panelTitle,number,title);
    const url = new URL(location.href);
    url.hash = '';
    function address(url) {
      url.hash = '';
      const parts = url.search.slice(1).split('&');
      const retained = parts.filter(part => !/^theme=(auto|light|dark)$/.test(part));
      if (retained.length !== parts.length) url.search = retained.join('&');
      return url.href;
    }
    let file = url.href;
    if (url.protocol === 'file:') {
      try { file = decodeURIComponent(url.pathname); } catch { file = url.pathname; }
      file = url.host ? '//'+url.host+file : file.replace(/^\/([a-z]:\/)/i,'$1');
    }
    const namespace = 'archify-follow-ups:v1:', page = root.dataset.artifact, href = address(url);
    const prefix = namespace+JSON.stringify([page,href])+':';
    function owns(key) {
      if (key?.startsWith(prefix)) return true;
      if (!key?.startsWith(namespace)) return false;
      try {
        const [id,other] = JSON.parse(key.slice(namespace.length,key.lastIndexOf(':')));
        return id === page && address(new URL(other)) === href;
      } catch { return false; }
    }
    let disk = new Map(), records = [], denied, rows = [], output, current, composer, selected;
    const memory = new Map(), highlight = 'archify-follow-ups';
    function readNotes(storage) {
      const notes = new Map();
      for (const key of Object.keys(storage).filter(owns)) {
        const raw = storage.getItem(key);
        try {
          const record = JSON.parse(raw), a = record.anchor;
          if (![record.panelId,record.title,record.number,record.body].every(value => typeof value === 'string')
            || !record.body.trim() || !Number.isSafeInteger(record.saved)) continue;
          if (a !== null && (!a.quote.trim() || !Number.isSafeInteger(a.start) || a.start < 0 || a.end !== a.start+a.quote.length
            || ![a.fingerprint,a.before,a.after].every(value => typeof value === 'string'))) continue;
          notes.set(key,{key,raw,record});
        } catch { /* Ignore a malformed record without touching it. */ }
      }
      return notes;
    }
    function refresh() {
      try { disk = readNotes(localStorage); denied = false; }
      catch { denied = true; }
      records = [...new Map([...disk,...memory]).values()].filter(Boolean);
      render();
    }
    async function write(entry,record) {
      const key = entry?.key ?? prefix+[...crypto.getRandomValues(new Uint8Array(16))]
        .map(byte => byte.toString(16).padStart(2,'0')).join('');
      const expected = entry?.raw ?? null;
      function serialize(notes) {
        if (record && !entry) record.saved = [...notes].reduce((time, note) => Math.max(time,note.record.saved+1),Date.now());
        return record && JSON.stringify(record);
      }
      function local() {
        if ((records.find(row => row.key === key)?.raw ?? null) !== expected) return false;
        if (record || disk.has(key)) memory.set(key,record && {key,record,raw:serialize(records)});
        else memory.delete(key);
        return temporary;
      }
      let started = false;
      function commit() {
        started = true;
        if (memory.has(key)) return local();
        try {
          const storage = localStorage;
          if (storage.getItem(key) !== expected) return false;
          if (record) storage.setItem(key,serialize(entry ? [] : readNotes(storage).values()));
          else storage.removeItem(key);
          return true;
        } catch (error) {
          if (['SecurityError','QuotaExceededError'].includes(error.name)) return local();
          throw error;
        }
      }
      try { return navigator.locks ? await navigator.locks.request(prefix,commit) : commit(); }
      catch (error) {
        if (started || error.name !== 'SecurityError') throw error;
        return commit();
      }
    }

    const label = (name,value) => name+say(': ','：')+value;
    const quoted = value => say(`"${value}"`,`「${value}」`);
    const pageLines = () => [label(words.askPage,quoted(mast.dataset.title)),label(words.askFile,file)];
    const panelLine = panel => label(words.askWhere,title(panel)+say(` (ID: ${panel.panelId})`,`（ID: ${panel.panelId}）`));
    const quoteLine = anchor => label(words.askQuoteLabel,quoted(anchor.quote));
    async function copy(lines,count) {
      const value = lines.join('\n');
      try { await copyText(value); notify(formatMessage(count === 1 ? messages.followUpCopiedOne : messages.followUpsCopied,count)); }
      catch { selectedCopy.value = value; manual.showModal(); selectedCopy.select(); }
    }
    function copyOne(panel,anchor,question) {
      const lines = [...pageLines(),'',panelLine(panel)];
      if (anchor) lines.push(quoteLine(anchor));
      lines.push(question);
      if (panel.panelId !== 'answer') lines.push('',messages.patchPanels);
      copy(lines,1);
    }

    const target = row => row.mark || row.button;
    const annotationControl = {'aria-controls':annotation.id,'aria-expanded':'false'};
    function groups(items,key) {
      const result = new Map();
      for (const item of items) {
        const id = key(item);
        if (!result.has(id)) result.set(id,[]);
        result.get(id).push(item);
      }
      return result;
    }
    function render() {
      const active = document.activeElement, opened = current?.key;
      const controls = ['mark','button','copy'];
      const focused = rows.find(row => controls.some(key => row[key] === active));
      hide();
      for (const mark of all('.follow-up-markers')) {
        const parent = mark.parentNode;
        mark.remove();
        parent.normalize();
      }
      CSS.highlights?.delete(highlight);
      toggle.querySelector('[data-count]').textContent = records.length;
      if (list.hidden && !records.length && !rows.length) return;
      copyAll.disabled = !records.length;
      showText(status,denied || memory.size ? temporary : records.length ? '' : messages.noFollowUps);
      rows = [];
      items.replaceChildren();
      output = pageLines();
      const painted = typeof Highlight === 'function' && new Highlight();
      const panelOrder = id => panels.get(id)?.order ?? Infinity;
      for (const [id,entries] of [...groups(records,entry => entry.record.panelId)].sort(([a],[b]) => panelOrder(a)-panelOrder(b))) {
        const panel = panels.get(id), element = panel?.element, index = element && quoteIndex(element);
        const context = panel || entries[0].record, ol = domEl('ol');
        items.append(domEl('section',{},domEl('h2',{},title(context)),ol));
        output.push('',panelLine(context));
        let preview;
        const mapped = entries.map(entry => {
          const anchor = entry.record.anchor;
          let place;
          if (index && anchor) {
            if (anchor.version === undefined) {
              const old = locate(preview ??= quoteIndex(element,true),anchor);
              const clean = old && capture(index,old.range);
              if (clean && !clean.sources.length) place = locate(index,clean);
            } else place = locate(index,anchor);
          }
          const {start = -1,end = -1} = place || anchor || {};
          return {...entry,anchor,place,start,end,stale:!element || anchor && !place};
        });
        mapped.sort((a,b) => a.start-b.start || a.end-b.end || a.record.saved-b.record.saved || a.key.localeCompare(b.key));
        const locations = groups(mapped,row => JSON.stringify([row.start,row.end,row.anchor?.quote,row.stale && row.anchor]));
        const marks = new Map();
        for (const group of locations.values()) {
          const anchor = group[0].anchor;
          if (anchor) {
            output.push(quoteLine(anchor));
            ol.append(domEl('li',{class:'follow-up-list-quote'},domEl('blockquote',{},anchor.quote)));
          }
          for (const row of group) {
            row.number = rows.push(row);
            const label = `${row.number}. ${row.record.body}`;
            output.push(label);
            row.button = button(label,annotationControl,() => show(row,true));
            row.copy = button(words.copy,{'aria-label':words.askCopy+' '+row.number},() => copyOne(context,anchor,label));
            ol.append(domEl('li',{},row.button,row.stale && domEl('small',{},stale),row.copy));
            if (row.stale) continue;
            const range = row.place?.range, end = row.place?.end ?? -1;
            if (!marks.has(end)) marks.set(end,{range,run:domEl('span',{
              class:'follow-up-markers' + (range ? '' : ' follow-up-panel-markers'),'data-follow-up-ui':true,
            })});
            row.mark = button(row.number,{...annotationControl,class:'follow-up-marker','aria-label':words.ask+' '+row.number},() => show(row));
            marks.get(end).run.append(row.mark);
          }
        }
        for (const [,{range,run}] of [...marks].sort(([a],[b]) => b-a)) {
          if (!range) element.querySelector('.panel-head h2').append(run);
          else {
            const point = range.cloneRange();
            point.collapse(false);
            const parent = point.endContainer.parentElement, details = parent.closest('summary')?.parentElement;
            const link = parent.closest('a,label');
            if (details?.matches('details')) details.before(run);
            else if (link) link.after(run);
            else point.insertNode(run);
          }
        }
        if (painted && marks.size) {
          const spans = [];
          for (const {place} of mapped) {
            if (!place) continue;
            const last = spans.at(-1);
            if (last && place.start <= last.end) last.end = Math.max(last.end,place.end);
            else spans.push({start:place.start,end:place.end});
          }
          for (const {node,start,end} of quoteIndex(element).nodes) {
            for (const span of spans) if (span.start < end && start < span.end) {
              const range = document.createRange();
              range.setStart(node,Math.max(start,span.start)-start);
              range.setEnd(node,Math.min(end,span.end)-start);
              painted.add(range);
            }
          }
        }
      }
      if (!list.hidden && painted?.size) CSS.highlights.set(highlight,painted);
      if (rows.some(row => row.record.panelId !== 'answer')) output.push('',messages.patchPanels);
      relayout();
      position();
      const next = rows.find(row => row.key === opened);
      if (next) show(next,false,annotation.contains(active));
      else if (opened && annotation.contains(active)) focus(toggle);
      if (focused) {
        const key = controls.find(key => focused[key] === active);
        focus(rows.find(row => row.key === focused.key)?.[key] || toggle);
      }
    }

    function expand(row,value) {
      expanded(row.mark,value);
      expanded(row.button,value);
    }
    function hide(restore) {
      if (!current) return;
      expand(current,'false');
      if (restore) focus(target(current));
      current = null;
      annotation.hidden = true;
    }
    function position() {
      if (!list.hidden) {
        const box = (current?.mark || panels.get('answer').ask).getBoundingClientRect();
        const above = box.top > innerHeight / 2;
        list.style.top = (above ? 8 : Math.max(8,box.bottom+8))+'px';
        list.style.bottom = (above ? Math.max(8,innerHeight-box.top+8) : 8)+'px';
      }
      if (!current) return;
      const box = target(current).getBoundingClientRect();
      positionCard(annotation,box,8,box.left);
    }
    function show(row,jump,takeFocus = true) {
      hide();
      current = row;
      if (jump) {
        const element = target(row);
        for (let details = element.closest('details'); details; details = details.parentElement.closest('details')) details.open = true;
        element.scrollIntoView({block:'center'});
      }
      expand(row,'true');
      number.textContent = words.ask+' '+row.number;
      answer.textContent = row.record.body;
      showText(excerpt,row.anchor?.quote);
      error.textContent = row.stale ? stale : '';
      annotation.hidden = false;
      position();
      if (takeFocus) focus(close);
    }
    function reading() {
      const block = scrollY > toggle.offsetHeight && all('.panel-head,.block,.answer-scope',board)
        .find(element => element.getBoundingClientRect().bottom > 0);
      const x = scrollX, y = scrollY, top = block && block.getBoundingClientRect().top;
      return () => scrollTo(x,block ? scrollY+block.getBoundingClientRect().top-top : y);
    }
    toggle.hidden = false;
    toggle.onclick = closeList.onclick = () => {
      list.hidden = !list.hidden;
      expanded(toggle,!list.hidden);
      if (list.hidden) {
        hide();
        CSS.highlights?.delete(highlight);
      } else refresh();
      focus(list.hidden ? toggle : closeList);
    };
    close.onclick = () => hide(true);
    window.addEventListener('scroll',position,true);
    window.addEventListener('resize',position);
    window.addEventListener('storage',event => { if (!event.key || owns(event.key)) refresh(); });
    document.addEventListener('click',event => {
      if (!dialog.open && !manual.open && !event.target.closest('[data-follow-up-ui]') && event.target !== toggle) hide();
    });
    list.onkeydown = annotation.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (event.currentTarget === annotation) hide(true);
      else closeList.click();
    };
    manual.querySelector('button').onclick = () => manual.close();
    copyAll.onclick = () => copy(output,records.length);
    edit.onclick = () => open(current.record,edit,current);
    remove.onclick = async () => {
      const row = current;
      remove.disabled = true;
      try {
        const result = await write(row,null);
        if (!result) { error.textContent = messages.followUpConflict; return; }
        hide();
        refresh();
        const next = rows[Math.min(row.number-1,rows.length-1)];
        focus(next ? target(next) : toggle);
        notify(result === true ? messages.followUpDeleted : result);
      } catch { error.textContent = messages.followUpDeleteFailed; }
      finally { remove.disabled = false; }
    };

    function sync() {
      for (const chip of chips.children) chip.setAttribute('aria-pressed',String(area.value.split('\n').includes(chip.textContent)));
    }
    chips.onclick = event => {
      if (!event.target.matches('button')) return;
      const lines = area.value ? area.value.split('\n') : [], text = event.target.textContent;
      area.value = (lines.includes(text) ? lines.filter(line => line !== text) : [...lines,text]).join('\n');
      sync();
      area.focus();
    };
    area.oninput = sync;
    if (/Mac|iPhone|iPad/.test(navigator.platform)) save.lastElementChild.textContent = '⌘↵';
    function open(record,opener,entry) {
      composer = {record,opener,entry,restore:reading()};
      heading.textContent = entry ? edit.textContent : words.ask;
      heading.nextElementSibling.textContent = title(record);
      showText(quote,record.anchor?.quote);
      area.value = record.body;
      note.textContent = denied || memory.has(entry?.key) ? temporary : '';
      draft.hidden = true;
      sync();
      dialog.showModal();
      area.focus();
    }
    function dismiss() {
      const {record,opener,restore} = composer;
      dialog.close();
      focus(opener.closest('[hidden]') ? panels.get(record.panelId)?.ask || toggle : opener);
      restore();
    }
    cancel.onclick = dismiss;
    dialog.oncancel = event => { event.preventDefault(); if (!save.disabled) dismiss(); };
    form.onkeydown = event => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        save.click();
      }
    };
    draft.onclick = () => {
      const {record} = composer;
      if (area.value.trim()) copyOne(record,record.anchor,'1. '+area.value);
    };
    form.onsubmit = save.onclick = async event => {
      event.preventDefault();
      if (save.disabled) return;
      if (!area.value.trim()) { note.textContent = messages.emptyQuestion; return; }
      const {record,entry} = composer, controls = [save,cancel,...chips.children];
      controls.forEach(button => button.disabled = true);
      area.readOnly = true;
      try {
        const result = await write(entry,{...record,body:area.value});
        if (result) {
          refresh();
          dismiss();
          notify(result === true ? messages.followUpSaved : result);
          return;
        }
        note.textContent = messages.draftConflict;
      } catch { note.textContent = messages.draftSaveFailed; }
      finally {
        controls.forEach(button => button.disabled = false);
        area.readOnly = false;
      }
      draft.hidden = false;
      area.focus();
    };

    const question = ({panelId,title,number},anchor = null) => ({panelId,title,number,anchor,body:''});
    for (const panel of panels.values()) {
      panel.ask.onclick = () => open(question(panel),panel.ask);
    }
    document.addEventListener('selectionchange',() => {
      selected = null;
      const selection = getSelection();
      floating.hidden = true;
      if (dialog.open || !selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0), node = range.commonAncestorContainer;
      const panel = panels.get((node.closest?.('.panel') || node.parentElement?.closest('.panel'))?.id);
      const anchor = panel && capture(quoteIndex(panel.element),range);
      if (!anchor) return;
      selected = question(panel,anchor);
      floating.hidden = false;
      const box = range.getBoundingClientRect(), width = floating.offsetWidth;
      floating.style.left = scrollX+Math.max(8,Math.min(innerWidth-width-8,box.left+(box.width-width)/2))+'px';
      floating.style.top = Math.max(4,box.top+scrollY-floating.offsetHeight-6)+'px';
    });
    floating.onpointerdown = event => event.preventDefault();
    floating.onclick = () => {
      if (selected) open(selected,floating);
      floating.hidden = true;
    };
    refresh();
  }

  const snippets = prepared.document?.panels.flatMap(panel => panel.blocks).filter(block => block.type === 'snippet') || [];
  all('[data-copy]').forEach(button=>{
    const id = button.closest('.block-snippet')?.id;
    const text = snippets.find(block => block.id === id)?.text ?? button.closest('figure').querySelector('pre code').textContent;
    button.addEventListener('click',()=>{
      copyText(text).then(()=>{button.textContent = words.copied;setTimeout(()=>{button.textContent = words.copy;},1600);},()=>notify(messages.snippetCopyFailed));
    });
  });
  // Source cards: hovering or focusing a citation shows where the claim comes from, with the pinned
  // code excerpt for a repository source, so a reader can check it without leaving the page.
  function setupSourceCards() {
    const sources = prepared.preparedSources?.sources || {};
    const card = document.querySelector('.source-card');
    const [head,context,excerpt,note,footer] = card.children;
    const [icon,label,citation] = head.children, [sourceTitle,location] = label.children;
    const [paragraph,pin,website] = footer.children;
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
      for (const svg of icon.children) svg.toggleAttribute('hidden',svg.dataset.sourceKind !== kind);
      icon.dataset.kind = kind;
      const title = content ? link.getAttribute('data-node-label') || content.closest('.panel')?.querySelector('h2')?.textContent : source.title || source.path || id;
      sourceTitle.textContent = title || '';
      showText(location,where);
      const number = link.textContent.trim();
      showText(citation,/^\d+$/.test(number) ? number : '');
      context.hidden = !content;
      context.textContent = content ? (content.innerText || content.textContent).trim() : '';
      const lines = source.path && typeof source.text === 'string' ? source.text.split('\n') : [];
      const first = source.lines?.[0] || 1;
      const lineNode = (line,n) => domEl('span',{class:n === undefined ? 'line more' : 'line'},domEl('i',{},n),line);
      excerpt.firstElementChild.replaceChildren(...lines.slice(0,14).map((line,i)=>lineNode(line || ' ',first+i)));
      if (lines.length > 14) excerpt.firstElementChild.append(lineNode('…'));
      excerpt.hidden = !lines.length;
      showText(note,!source.path && source.text);
      if (!source.path && source.method) {
        note.hidden = false;
        note.append(domEl('span',{},source.method));
      }
      const safeUrl = typeof source.url === 'string' && /^https?:/i.test(source.url.trim()) ? source.url.trim() : '';
      if (content) paragraph.href = `#${encodeURIComponent(blockId)}`;
      if (safeUrl) website.href = safeUrl;
      if (source.revision) pin.firstElementChild.textContent = String(source.revision).slice(0,7);
      const links = [content && paragraph,source.revision && pin,safeUrl && website].filter(Boolean);
      footer.replaceChildren(...links);
      footer.hidden = !links.length;
      card.hidden = false;
      card.scrollTop = 0;
      const box = link.getBoundingClientRect();
      card.style.width = Math.min(520,innerWidth - 24) + 'px';
      positionCard(card,box,12,box.left - 24,true);
    };
    all('.cite a[href^="#source-"]').forEach(link=>hoverFocus(link,()=>show(link),hide));
    // A diagram node tied to a source opens the same card, so a code diagram doubles as a code tour.
    all('.diagram-preview[data-node-sources],.diagram-preview[data-node-blocks]').forEach(preview=>{
      let map = {}, blocks = {}; try { map = JSON.parse(preview.dataset.nodeSources || '{}'); blocks = JSON.parse(preview.dataset.nodeBlocks || '{}'); } catch {}
      all('[data-node-id]',preview).forEach(node=>{
        const nodeId = node.dataset.nodeId;
        const id = Object.hasOwn(map,nodeId) ? map[nodeId] : '', blockId = Object.hasOwn(blocks,nodeId) ? blocks[nodeId] : ''; if (!id && !blockId) return;
        node.classList.add('has-source');
        hoverFocus(node,()=>show(node,id || '',blockId),hide);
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
  setupFollowUps();
  setupSourceCards();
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
  layoutBoard();
  Promise.resolve(document.fonts?.ready).then(()=>afterPaint(relayout));
  let resizeFrame;
  window.addEventListener('resize',()=>{cancelAnimationFrame(resizeFrame);resizeFrame = requestAnimationFrame(relayout);});
})();
