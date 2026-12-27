window.__archifyRegisterChunk('export', ctx => {
  const {root, all, byId, horizontalOverflow, afterPaint, formatMessage, messages, words, notify, relayout, board} = ctx;
  // Long image: keep complete tables and code in a static image, at up to twice the pixel
  // density. Controls, dialogs and walk-through bars are left out. Browsers that refuse to export a
  // foreignObject canvas (Safari) get a notice pointing to Print / PDF.
  async function pageImage(format = 'png') {
    ctx.beginExport();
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
      ctx.endExport();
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
  ctx.publicApi.pageImage = pageImage;
  ctx.setExportImage(exportImage);
});
