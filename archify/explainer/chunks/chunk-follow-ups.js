window.__archifyRegisterChunk('follow-ups', ctx => {
  const {root, byId, all, focus, expanded, showText, textNodes, positionCard, notify, copyText, domEl, button, board, words, messages, formatMessage, say, relayout} = ctx;
  const quoteBlock = 'p,li,dt,dd,pre,th,td,figcaption,h2,h3,h4,summary,div';
  function fingerprint(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return `${text.length}:${hash >>> 0}`;
  }
  function quoteIndex(panel, preview) {
    const skip = '[data-follow-up-ui],[data-walk-ui],.panel-id,.diagram-fit-status,.diagram-semantics,button,input,svg,[hidden]'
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
  setupFollowUps();
});
