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
      const shell = document.querySelector('.shell'), liveWidth = root.clientWidth;
      const liveShellWidth = shell.getBoundingClientRect().width;
      const omitLightControls = new Set(all(ARCHIFY_EXPORT_CONTRACT.omitSelector,root));
      const readingElements = selector => all(selector,shell).filter(el=>!el.closest(ARCHIFY_EXPORT_CONTRACT.omitSelector));
      const maxOverflow = tables => {
        let overflow = 0;
        for (const table of tables) overflow = Math.max(overflow,table.scrollWidth - table.clientWidth);
        return Math.ceil(overflow);
      };
      const expandingTables = new Set(readingElements('.table-scroll').filter(el=>el.scrollWidth > el.clientWidth));
      const tableAncestors = new Set();
      for (const table of readingElements('table')) {
        if (table.closest('pre,.diff-scroll,.diagram-preview')) continue;
        for (let el = table.parentElement; el && el !== shell; el = el.parentElement) {
          if (el.scrollWidth > el.clientWidth + 1 && ['auto','scroll'].includes(getComputedStyle(el).overflowX)) expandingTables.add(el);
        }
      }
      for (const table of expandingTables) {
        for (let el = table.parentElement; el && el !== shell && !el.matches('.panel-body,.panel,.board'); el = el.parentElement) tableAncestors.add(el);
      }
      let width = liveWidth + maxOverflow(expandingTables);
      let height = Math.ceil(shell.getBoundingClientRect().height + 48);
      const wrap = new Set(readingElements('pre,.diff-scroll').filter(el=>el.scrollWidth > el.clientWidth + 1));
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
        if (rule.cssRules && rule.selectorText === undefined) {
          const header = rule.type === CSSRule.MEDIA_RULE
            ? `@media ${pinScriptingMedia(rule.conditionText)}`
            : rule.cssText.slice(0,rule.cssText.indexOf('{'));
          return `${header}{${Array.from(rule.cssRules,inlineRule).join('\n')}}`;
        }
        // In a foreignObject the document element no longer matches :root. Rewrite the
        // selector only, keeping declaration values (including generated content) intact.
        if (rule.type === CSSRule.STYLE_RULE && rule.selectorText.includes(':root')) {
          const selector = rule.selectorText.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|:root\b/g,
            token=>token === ':root' ? '[data-archify-artifact]' : token);
          return selector + rule.cssText.slice(rule.selectorText.length);
        }
        return rule.cssText;
      };

      // Copy the light tree once, skipping payload scripts and reader UI before their
      // descendants are copied. Only the clone receives export layout and serialized form state.
      const clone = root.cloneNode(false);
      const parents = [[root,clone]];
      while (parents.length) {
        const [source,parent] = parents.pop();
        for (const node of source.childNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) {
            parent.append(node.cloneNode(false));
            continue;
          }
          if (omitLightControls.has(node) || node.matches('script,noscript,iframe,link[rel~=stylesheet i]')) continue;
          if (node.localName === 'style' && (node.disabled || node.sheet?.disabled)) continue;
          const copy = node.cloneNode(false);
          parent.append(copy);
          if (node.localName === 'style') {
            copy.textContent = node.sheet ? Array.from(node.sheet.cssRules,inlineRule).join('\n') : node.textContent;
            if (node.media) copy.setAttribute('media',pinScriptingMedia(node.media));
            continue;
          }
          if (node.localName === 'textarea') {
            copy.textContent = node.value;
            continue;
          }
          if (node.localName === 'input') {
            copy.toggleAttribute('checked',node.checked);
            if (node.type !== 'file' && (node.value || node.hasAttribute('value'))) copy.setAttribute('value',node.value);
          } else if (node.localName === 'option') {
            copy.toggleAttribute('selected',node.selected);
          }
          if (expandingTables.has(node)) copy.setAttribute('data-export-table-scroll','');
          if (tableAncestors.has(node)) copy.setAttribute('data-export-table-ancestor','');
          if (wrap.has(node)) copy.classList.add(node.localName === 'pre' ? 'export-code' : 'export-diff');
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
            const cs = window.getComputedStyle(lEl);
            const parentStyle = !painted && lEl !== liveRoot && window.getComputedStyle(lEl.parentElement);
            for (const prop of inheritedSvgProps) {
              const value = cs.getPropertyValue(prop);
              if (value && (painted || (parentStyle && value !== parentStyle.getPropertyValue(prop)))) copy.style.setProperty(prop,value,painted ? 'important' : '');
            }
            for (const [prop,initial] of paintSvgProps) {
              const value = cs.getPropertyValue(prop);
              if (value && (painted || value !== initial)) copy.style.setProperty(prop,value,painted ? 'important' : '');
            }
            // The relocated copy may no longer match the selectors that set its geometry.
            for (const [prop,initial] of svgPerShapeGeom) {
              const value = cs.getPropertyValue(prop);
              if (value && (value !== initial || lEl.hasAttribute(prop))) copy.style.setProperty(prop,value,'important');
            }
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

      const scanRefIdsInCss = (css,addRef) => mapSvgCssUrls(css,raw=>{ addRef(resolveSvgFragment(raw,true)); });
      const scanSvgElementRefs = (el,addRef) => {
        for (const attr of el.attributes) {
          if (svgHrefAttr(el,attr)) addRef(resolveSvgFragment(attr.value));
          else if (svgCssAttr(el,attr)) scanRefIdsInCss(attr.value,addRef);
        }
      };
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
        for (const el of [exportRoot,...all('style,[style],svg,svg *',exportRoot)]) {
          if (el.localName === 'style') scanRefIdsInCss(el.textContent,addRef);
          scanSvgElementRefs(el,addRef);
        }
        const retained = new Map();
        // Iterating a Set visits IDs added while scanning a retained definition.
        for (const id of pending) {
          const candidate = candidates.get(id);
          if (!candidate || keptIds.has(id) || retained.has(candidate)) continue;
          const copy = candidate.cloneNode(true);
          snapshotRetainedSvgStyles(candidate,copy);
          for (const child of all('script,noscript,style,iframe,link[rel~=stylesheet i]',copy)) child.remove();
          for (const el of [copy,...all('*',copy)]) scanSvgElementRefs(el,addRef);
          retained.set(candidate,copy);
        }
        if (!retained.size) return null;

        const holder = document.createElement('div');
        holder.setAttribute('data-archify-retained-defs','');
        holder.setAttribute('aria-hidden','true');
        holder.style.cssText = 'position:fixed!important;left:-100000px!important;top:0!important;width:0!important;height:0!important;overflow:hidden!important;contain:layout paint style!important;pointer-events:none!important';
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
            const viewport = document.createElementNS(svgNamespace,'svg');
            let width = 0, height = 0;
            if (owner) {
              for (const name of ['viewBox','preserveAspectRatio']) {
                if (owner.hasAttribute(name)) viewport.setAttribute(name,owner.getAttribute(name));
              }
              const cs = window.getComputedStyle(owner), rect = owner.getBoundingClientRect();
              width = parseFloat(cs.width) || rect.width || owner.width?.baseVal?.value || owner.viewBox?.baseVal?.width || 0;
              height = parseFloat(cs.height) || rect.height || owner.height?.baseVal?.value || owner.viewBox?.baseVal?.height || 0;
            }
            viewport.setAttribute('width',String(width));
            viewport.setAttribute('height',String(height));
            viewport.style.cssText = `display:block!important;width:${width}px!important;height:${height}px!important;overflow:hidden!important`;
            defs = document.createElementNS(svgNamespace,'defs');
            viewport.append(defs);
            holder.append(viewport);
            byViewport.set(owner,defs);
          }
          defs.append(copy);
        }
        return holder;
      };

      const normalizeSameDocRefsInTree = treeRoot => {
        for (const el of [treeRoot,...all('svg,svg *,[style],style',treeRoot)]) {
          if (el.localName === 'style') el.textContent = mapSvgCssUrls(el.textContent,url=>resolveSvgFragment(url,true));
          for (const attr of [...el.attributes]) {
            if (svgHrefAttr(el,attr)) {
              const resolved = resolveSvgFragment(attr.value);
              if (attr.value.trim().startsWith('#') && !resolved.startsWith('#')) el.removeAttributeNode(attr);
              else attr.value = resolved;
            } else if (svgCssAttr(el,attr)) attr.value = mapSvgCssUrls(attr.value,url=>resolveSvgFragment(url,true));
          }
        }
        for (const base of all('base[href]',treeRoot)) base.removeAttribute('href');
      };

      const retainedDefs = buildRetainedOmittedSvgDefs(clone);
      if (retainedDefs) clone.querySelector('body').append(retainedDefs);
      normalizeSameDocRefsInTree(clone);
      for (const el of all('.reader-highlight,.focusing',clone)) el.classList.remove('reader-highlight','focusing');
      for (const svg of all('.diagram-preview>svg',clone)) svg.style.setProperty('min-width','0px','important');

      const exportStyle = document.createElement('style');
      exportStyle.textContent = `
        *,*::before,*::after{animation:none!important;transition:none!important}
        [data-export-table-scroll],[data-export-table-ancestor]{width:auto!important;inline-size:auto!important;max-width:none!important;max-inline-size:none!important;flex-basis:auto!important;height:auto!important;max-height:none!important;block-size:auto!important;max-block-size:none!important;overflow:visible!important}
        [data-export-table-scroll]{overflow-x:auto!important}
        [data-export-wrap-ancestor],.export-code,.export-diff{height:auto!important;max-height:none!important;block-size:auto!important;max-block-size:none!important;overflow-y:visible!important}
        .export-code,.export-diff{overflow:visible!important}
        .export-code,.export-code *,.export-diff code,.export-diff code *{white-space:pre-wrap!important;overflow-wrap:anywhere!important}
      `;
      clone.querySelector('head').append(exportStyle);
      const copyBoard = clone.querySelector('.board');
      if (wrap.size) {
        copyBoard.classList.remove('measured');
        all(':scope>.panel',copyBoard).forEach(panel=>panel.style.gridRow='');
      }
      const copyShell = clone.querySelector('.shell');
      if (width > liveWidth) {
        copyBoard.style.display = 'flex';
        copyBoard.style.flexDirection = 'column';
        copyShell.style.width = `${liveShellWidth + width - liveWidth}px`;
        copyShell.style.maxWidth = 'none';
      }
      clone.style.width = `${width}px`;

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
          new Promise(resolve=>doc.defaultView.requestAnimationFrame(()=>doc.defaultView.requestAnimationFrame(resolve))),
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
          frame.style.width = clone.style.width = `${width}px`;
          copyShell.style.width = `${liveShellWidth + width - liveWidth}px`;
        };
        const remaining = maxOverflow(tables);
        if (remaining) widen(remaining);
        for (const table of tables) {
          if (!table.hasAttribute('data-export-table-scroll') || table.scrollWidth <= table.clientWidth + 1) continue;
          table.style.setProperty('min-width',`${table.scrollWidth}px`,'important');
          table.style.setProperty('overflow-x','visible','important');
          const panel = table.closest('.panel');
          if (panel) {
            const clipped = Math.ceil(table.getBoundingClientRect().right - panel.getBoundingClientRect().right + 20);
            if (clipped > 0) widen(clipped);
          }
        }
        if (tables.some(table=>table.scrollWidth > table.clientWidth + 1)) throw new Error('Export table does not fit');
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
      // The host knows the preset before the iframe loads. Seed it in the head
      // so the Viewer's first measurement uses the final mode (#1178).
      const preset = root.dataset.style === 'editorial' ? 'editorial' : 'classic';
      const seed = `<script>document.documentElement.dataset.preset=${JSON.stringify(preset)};<\/script>`;
      const headMatch = /<\/head>/i.exec(html);
      if (headMatch) html = html.slice(0, headMatch.index) + seed + html.slice(headMatch.index);
      const bodyMatches = [...html.matchAll(/<\/body>/gi)];
      const lastBody = bodyMatches.length > 0 ? bodyMatches[bodyMatches.length - 1] : null;
      frame.srcdoc = lastBody ? html.slice(0, lastBody.index) + script + html.slice(lastBody.index) : html + script;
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
