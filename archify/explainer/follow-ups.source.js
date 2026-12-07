// Bundled into the standalone reader. Offsets index authored text, excluding reader controls.
const FOLLOW_UP_CHROME = '[data-follow-up-ui],.panel-id,.diagram-fit-status,.diagram-semantics,button,input,svg,[hidden]';
const FOLLOW_UP_TEXT_BLOCK = 'p,li,dt,dd,pre,th,td,figcaption,h2,h3,h4,summary,div';

function followUpTextIndex(panel, legacy = false) {
  const excluded = legacy ? FOLLOW_UP_CHROME : FOLLOW_UP_CHROME + ',.walk-bar,.cite,.typical-ref';
  const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.length && !node.parentElement.closest(excluded)
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });
  const targetsByBlock = new Map();
  for (const link of panel.querySelectorAll('.cite a')) {
    const block = link.closest(FOLLOW_UP_TEXT_BLOCK);
    const targets = targetsByBlock.get(block) ?? [];
    targets.push(link.getAttribute('href'));
    targetsByBlock.set(block,targets);
  }
  const nodes = [], citations = [];
  let text = '', previousBlock = null, scope;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const block = node.parentElement.closest(FOLLOW_UP_TEXT_BLOCK);
    if (block !== previousBlock) {
      if (nodes.length) text += '\n';
      const targets = targetsByBlock.get(block);
      scope = targets && { start:text.length, targets };
      if (scope) citations.push(scope);
      previousBlock = block;
    }
    const start = text.length;
    text += node.data;
    nodes.push({ node, start, end: text.length });
    if (scope) scope.end = text.length;
  }
  for (const site of citations) site.key = JSON.stringify([site.targets, followUpFingerprint(text.slice(site.start, site.end))]);
  return { text, nodes, citations, fingerprint: followUpFingerprint(text) };
}

function followUpFingerprint(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${text.length}:${hash >>> 0}`;
}

function citedBlocks(index, start, end) {
  return index.citations.filter(site => site.start < end && start < site.end);
}

function captureFollowUpQuote(index, range) {
  const { text, nodes, fingerprint } = index;
  const selected = nodes.filter(({ node }) => range.intersectsNode(node)
    && !(node === range.startContainer && node.length === range.startOffset)
    && !(node === range.endContainer && range.endOffset === 0));
  if (!selected.length) return null;
  const first = selected[0], last = selected.at(-1);
  const start = first.start + (first.node === range.startContainer ? range.startOffset : 0);
  const end = last.start + (last.node === range.endContainer ? range.endOffset : last.node.length);
  const quote = text.slice(start, end);
  if (quote.trim().length < 2) return null;
  const before = text.slice(Math.max(0, start - 64), start);
  const after = text.slice(end, end + 64);
  const context = before + quote + after;
  const sites = citedBlocks(index,start,end), site = sites[0];
  return {
    version: 3, start, end, quote, before, after, fingerprint,
    uniqueContext: text.indexOf(context) === text.lastIndexOf(context),
    sources:sites.map(site => site.key),
    sourceOffset:sites.length === 1 && start >= site.start && end <= site.end
      && index.citations.filter(other => other.key === site.key).length === 1 ? start - site.start : undefined,
  };
}

function locateFollowUpQuote(index, anchor, relocate = true) {
  const { text, nodes, fingerprint } = index;
  const { quote, before, after } = anchor;
  const context = before + quote + after;
  let start = anchor.start;
  if (fingerprint !== anchor.fingerprint || !text.startsWith(context, start - before.length)) {
    // A changed panel needs a unique exact match of the quote and its context.
    const match = relocate && anchor.uniqueContext && (before || after || context === text) ? text.indexOf(context) : -1;
    start = match < 0 || text.indexOf(context, match + 1) !== -1 ? -1 : match + before.length;
  }
  if (anchor.version === 3) {
    const { sources, sourceOffset } = anchor;
    if (!Array.isArray(sources)) return null;
    const intact = sources.length === 1 && Number.isSafeInteger(sourceOffset) && sourceOffset >= 0
      ? index.citations.filter(site => site.key === sources[0]) : [];
    // Prefer an intact paragraph. If it was duplicated, the context must verify its offset.
    const site = intact.length === 1 ? intact[0] : intact.find(site => site.start + sourceOffset === start);
    if (site) {
      start = site.start + sourceOffset;
      if (start + quote.length > site.end || !text.startsWith(quote,start)) return null;
    } else {
      // A distant edit can leave the quote, context and citation targets unchanged.
      if (intact.length || start < 0) return null;
      const sites = citedBlocks(index,start,start + quote.length);
      if (sites.length !== sources.length || !sites.every((site,i) =>
        typeof sources[i] === 'string' && sources[i].startsWith('[' + JSON.stringify(site.targets) + ','))) return null;
    }
  }
  if (start < 0) return null;
  const end = start + quote.length;
  const first = nodes.find(node => node.start <= start && start < node.end);
  const last = nodes.find(node => node.start < end && end <= node.end);
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return { start, end, range };
}

// Keep other query parameters byte-for-byte, including their order and encoding.
function followUpAddress(url) {
  const query = url.search.slice(1).split('&');
  const retained = query.filter(part => !/^theme=(auto|light|dark)$/.test(part));
  if (retained.length !== query.length) url.search = retained.join('&');
  url.hash = '';
  return url.href;
}

function setupExplainerFollowUps({ root, words, say, domEl, all, copyText, notify, replan }) {
  const masthead = document.querySelector('.masthead');
  const board = document.querySelector('.board');
  const pageTitle = masthead.dataset.title;
  const url = new URL(location.href);
  url.hash = '';
  const namespace = 'archify-follow-ups:v1:';
  const pageId = root.dataset.artifact, pageAddress = followUpAddress(new URL(url.href));
  const prefix = namespace + JSON.stringify([pageId, pageAddress]) + ':';

  // Read preview alias keys in place. Editing or deleting touches only the original key.
  function ownsRecord(key) {
    if (!key?.startsWith(namespace)) return false;
    if (key.startsWith(prefix)) return true;
    try {
      const [id, href] = JSON.parse(key.slice(namespace.length, key.lastIndexOf(':')));
      return id === pageId && followUpAddress(new URL(href)) === pageAddress;
    } catch { return false; }
  }
  let address = url.href;
  if (url.protocol === 'file:') {
    try { address = decodeURIComponent(url.pathname); } catch { address = url.pathname; }
    if (url.host) address = `//${url.host}${address}`;
    else if (/^\/[a-z]:\//i.test(address)) address = address.slice(1);
  }
  const panels = new Map(all('.board > .panel').map((element, order) => [element.id, {
    id: element.id, element, order,
    title: element.dataset.title || words.answer,
    number: element.querySelector('.panel-id').textContent.trim(),
  }]));
  const button = (label, attrs = {}) => domEl('button', {type:'button', ...attrs}, label);
  const focus = element => element?.focus({preventScroll:true});
  const changed = say('Original text location changed', '原文位置已变化');
  const saveFailure = say('Could not save. Draft kept.', '无法保存，已保留输入。');
  const conflict = say('Changed in another tab. Draft kept.', '这条追问已在其他标签页更改，已保留草稿。');
  const temporaryNotice = say('This page only. Lost on reload or close.','仅暂存在本页，刷新或关闭会丢失。');
  const reviewTitle = say('View follow-ups', '查看追问');
  const editLabel = say('Edit question', '编辑追问');
  const saveLabel = say('Save follow-up', '保存追问');
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const panelLabel = ({ panelId, title, number }) => panelId === 'answer' ? title
    : say(`Panel ${number} · ${title}`, `面板 ${number} · ${title}`);
  const panelContext = panel => ({ panelId:panel.id, title:panel.title, number:panel.number });

  const listId = 'explainer-follow-up-list';
  const toggle = button(reviewTitle,{class:'tool-button','aria-expanded':'false','aria-controls':listId});
  masthead.querySelector('.tools').append(toggle);
  const copyAll = button(say('Copy all follow-ups', '复制全部追问'));
  const listStatus = domEl('p',{class:'follow-up-status',role:'status'});
  const listItems = domEl('div');
  const list = domEl('section',{id:listId,class:'follow-up-list','data-follow-up-ui':true,hidden:true,'aria-label':reviewTitle},
    domEl('header',{},listStatus,copyAll),listItems);
  masthead.after(list);

  const annotationTitle = domEl('h2',{id:'explainer-follow-up-annotation-title'});
  const annotationClose = button(words.close);
  const annotationBody = domEl('p',{class:'follow-up-body'});
  const annotationQuote = domEl('blockquote');
  const annotationStatus = domEl('p',{class:'follow-up-status',role:'status'});
  const edit = button(editLabel);
  const remove = button(say('Delete', '删除'));
  const annotation = domEl('section',{id:'explainer-follow-up-annotation',class:'follow-up-annotation','data-follow-up-ui':true,
    hidden:true,role:'region','aria-labelledby':annotationTitle.id},
    domEl('header',{},annotationTitle,annotationClose), annotationBody, annotationQuote, annotationStatus,
    domEl('footer',{},edit,remove));

  const formTitle = domEl('h2',{id:'explainer-follow-up-composer-title'},words.ask);
  const where = domEl('p',{class:'ask-where'});
  const quoteBox = domEl('blockquote',{hidden:true});
  const note = domEl('p',{class:'ask-note',role:'status'});
  const area = domEl('textarea',{rows:4,required:true,'aria-labelledby':formTitle.id,placeholder:words.askPlaceholder});
  const chips = words.askChips.map(chip => button(chip,{'data-chip':true,'aria-pressed':'false'}));
  const copyDraft = button(words.askCopy,{hidden:true});
  const cancel = button(words.askCancel,{'data-ask-cancel':true});
  const submit = domEl('button',{type:'submit',class:'primary'},saveLabel,domEl('kbd',{},mac ? '⌘↵' : 'Ctrl ↵'));
  const form = domEl('form',{method:'dialog'},
    domEl('header',{},domEl('div',{},formTitle,where)),quoteBox,
    domEl('div',{class:'ask-chips',role:'group','aria-label':words.askQuestion},...chips),area,
    domEl('footer',{},note,copyDraft,cancel,submit));
  const dialog = domEl('dialog',{class:'ask-dialog','aria-labelledby':formTitle.id},form);

  const manualTitle = domEl('h2',{id:'explainer-follow-up-copy-title'},say('Copy failed. Copy the selected text.','复制失败，请手动复制选中文本。'));
  const manualText = domEl('textarea',{rows:8,readonly:true,'aria-labelledby':manualTitle.id});
  const closeCopy = button(words.close);
  const manual = domEl('dialog',{class:'ask-dialog','aria-labelledby':manualTitle.id},
    domEl('form',{},manualTitle,manualText,domEl('footer',{},closeCopy)));
  closeCopy.onclick = () => manual.close();
  const floating = button(words.askQuote,{class:'ask-floating',hidden:true,'aria-haspopup':'dialog'});
  document.body.append(annotation,dialog,manual,floating);

  let persisted = [], records = [], groups = [], current = null, composer = null;
  const temporary = new Map();
  let markers = [], selectedQuote = null, storageFailed = false;
  const markerById = new Map(), listById = new Map();
  const highlightName = 'archify-follow-ups';

  function readRecords(storage) {
    const keys = Array.from({length:storage.length}, (_, index) => storage.key(index));
    return keys.filter(ownsRecord).flatMap(key => {
      const raw = storage.getItem(key);
      let record;
      try { record = JSON.parse(raw); } catch { return []; }
      if (!record || ![record.panelId,record.title,record.number,record.body].every(value => typeof value === 'string')
        || !record.body.trim() || !Number.isSafeInteger(record.saved)) return [];
      const anchor = record.anchor;
      if (anchor !== null && (!anchor || ![anchor.quote,anchor.before,anchor.after,anchor.fingerprint].every(value => typeof value === 'string')
        || !anchor.quote.trim() || !Number.isSafeInteger(anchor.start) || anchor.start < 0 || anchor.end !== anchor.start + anchor.quote.length)) return [];
      return [{ key, raw, record }];
    });
  }

  function buildGroups() {
    const byPanel = new Map();
    const sorted = [...records].sort((a,b) => a.record.saved - b.record.saved || a.key.localeCompare(b.key));
    for (const entry of sorted) {
      const { record } = entry;
      const panel = panels.get(record.panelId);
      if (!byPanel.has(record.panelId)) byPanel.set(record.panelId, {
        panel, context:panel ? panelContext(panel) : record, anchors:new Map(),
      });
      const group = byPanel.get(record.panelId);
      const { anchor } = record;
      let located = null;
      if (anchor && panel) {
        group.index ??= followUpTextIndex(panel.element);
        if (anchor.version === 3) located = locateFollowUpQuote(group.index, anchor);
        else if (anchor.version === 2) {
          const old = locateFollowUpQuote(group.index, anchor, false);
          if (old && !citedBlocks(group.index,old.start,old.end).length) located = old;
        } else if (anchor.version === undefined) {
          // A preview quote may include generated text. Translate only a proven old range.
          group.legacyIndex ??= followUpTextIndex(panel.element, true);
          const old = locateFollowUpQuote(group.legacyIndex, anchor, false);
          const clean = old && captureFollowUpQuote(group.index, old.range);
          if (clean && !clean.sources.length) located = locateFollowUpQuote(group.index, clean, false);
        }
      }
      const key = !anchor ? '' : located ? JSON.stringify([located.start,located.end,anchor.quote]) : JSON.stringify(anchor);
      if (!group.anchors.has(key)) group.anchors.set(key,{anchor,located,entries:[]});
      group.anchors.get(key).entries.push(entry);
    }
    let number = 0;
    return [...byPanel.values()].sort((a,b) => (a.panel?.order ?? Infinity) - (b.panel?.order ?? Infinity))
      .map(group => ({
        panel:group.panel, context:group.context, anchors:[...group.anchors.values()].sort((a,b) =>
          (a.located?.start ?? a.anchor?.start ?? -1) - (b.located?.start ?? b.anchor?.start ?? -1)
          || (a.located?.end ?? a.anchor?.end ?? -1) - (b.located?.end ?? b.anchor?.end ?? -1))
          .map(position => ({
            ...position, entries:position.entries.map(entry => ({
              ...entry, number:++number,
              stale:!group.panel || Boolean(position.anchor && !position.located),
            })),
          })),
      }));
  }

  function message(grouped) {
    const label = (name, value) => name + say(': ', '：') + value;
    const quoted = value => say(`"${value}"`, `「${value}」`);
    const lines = [label(words.askPage,quoted(pageTitle)),label(words.askFile,address)];
    for (const group of grouped) {
      const { context } = group;
      lines.push('', label(words.askWhere,`${panelLabel(context)}${say(` (ID: ${context.panelId})`,`（ID: ${context.panelId}）`)}`));
      for (const { anchor, entries } of group.anchors) {
        if (anchor) lines.push(label(words.askQuoteLabel,quoted(anchor.quote)));
        for (const { number, record } of entries) lines.push(`${number}. ${record.body}`);
      }
    }
    if (grouped.some(group => group.context.panelId !== 'answer')) lines.push('',say(
      'Use Archify panel replacement (patch explainer), keeping numbered panel IDs.',
      '需要修改编号面板时，请用 Archify 的面板替换（patch explainer），保留这些面板的 ID。',
    ));
    return lines.join('\n');
  }

  async function copyMessage(text, count) {
    try {
      await copyText(text);
      notify(say(`Copied ${count} ${count === 1 ? 'follow-up' : 'follow-ups'}.`, `已复制 ${count} 条追问。`));
    } catch {
      manualText.value = text;
      if (!manual.open) manual.showModal();
      manualText.focus();
      manualText.select();
    }
  }

  function clearMarkers() {
    const parents = new Set();
    for (const marker of markers) {
      parents.add(marker.parentNode);
      marker.remove();
    }
    for (const parent of parents) parent?.normalize();
    markers = [];
    markerById.clear();
    window.CSS?.highlights?.delete(highlightName);
  }

  function renderList(grouped) {
    listById.clear();
    listItems.replaceChildren();
    for (const { context, anchors } of grouped) {
      const items = domEl('ol');
      for (const { anchor, entries } of anchors) {
        if (anchor) items.append(domEl('li',{class:'follow-up-list-quote'},domEl('blockquote',{},anchor.quote)));
        for (const entry of entries) {
          const item = button(`${entry.number}. ${entry.record.body}`,{'aria-controls':annotation.id,'aria-expanded':'false'});
          item.addEventListener('click', () => openAnnotation(entry, item, true));
          listById.set(entry.key,item);
          items.append(domEl('li',{},item,entry.stale ? domEl('small',{},changed) : null));
        }
      }
      listItems.append(domEl('section',{},domEl('h2',{},panelLabel(context)),items));
    }
  }

  function renderMarkers(grouped) {
    const highlights = typeof Highlight === 'function' ? new Highlight() : null;
    for (const { panel, anchors } of grouped) {
      if (!panel) continue;
      const byEnd = new Map();
      for (const { anchor, located, entries } of anchors) {
        if (anchor && !located) continue;
        const end = located?.end ?? -1;
        if (!byEnd.has(end)) byEnd.set(end,{range:located?.range,entries:[]});
        byEnd.get(end).entries.push(...entries);
      }
      // One run of circles at each endpoint. Descending insertion preserves earlier endpoints.
      for (const [, { range, entries }] of [...byEnd].sort(([a],[b]) => b - a)) {
        const run = domEl('span',{class:range ? 'follow-up-markers' : 'follow-up-markers follow-up-panel-markers','data-follow-up-ui':true});
        for (const entry of entries.sort((a,b) => a.number - b.number)) {
          const mark = button(entry.number,{class:'follow-up-marker','aria-label':`${words.ask} ${entry.number}`,
            'aria-controls':annotation.id,'aria-expanded':'false'});
          mark.addEventListener('click', () => openAnnotation(entry, mark));
          run.append(mark);
          markerById.set(entry.key,mark);
        }
        if (range) {
          const endpoint = range.cloneRange();
          endpoint.collapse(false);
          const parent = endpoint.endContainer.parentElement;
          const disclosure = parent.closest('summary')?.parentElement;
          const link = parent.closest('a,label');
          if (disclosure?.matches('details')) disclosure.before(run);
          else if (link) link.after(run);
          else endpoint.insertNode(run);
        } else panel.element.querySelector('.panel-head h2').append(run);
        markers.push(run);
      }
      // Paint the union of matching text, excluding any reader controls between endpoints.
      if (highlights) {
        const intervals = [];
        for (const { located } of anchors) {
          if (!located) continue;
          const previous = intervals.at(-1);
          if (previous && located.start <= previous.end) previous.end = Math.max(previous.end,located.end);
          else intervals.push({start:located.start,end:located.end});
        }
        const { nodes } = followUpTextIndex(panel.element);
        let i = 0;
        for (const { node, start, end } of nodes) {
          while (i < intervals.length && intervals[i].end <= start) i++;
          for (let j = i; j < intervals.length && intervals[j].start < end; j++) {
            const range = document.createRange();
            range.setStart(node,Math.max(start,intervals[j].start) - start);
            range.setEnd(node,Math.min(end,intervals[j].end) - start);
            highlights.add(range);
          }
        }
      }
    }
    if (highlights?.size) window.CSS.highlights.set(highlightName,highlights);
  }

  function render() {
    const active = document.activeElement;
    const focusedId = [...markerById,...listById].find(([,button]) => button === active)?.[0];
    const openId = current?.entry.key;
    closeAnnotation(false);
    clearMarkers();
    toggle.textContent = `${reviewTitle}${say(' (','（')}${records.length}${say(')','）')}`;
    copyAll.disabled = !records.length;
    if (list.hidden) return;
    groups = buildGroups();
    renderList(groups);
    renderMarkers(groups);
    listStatus.textContent = storageFailed || temporary.size ? temporaryNotice
      : records.length ? '' : say('No saved follow-ups.','还没有保存的追问。');
    listStatus.hidden = !listStatus.textContent;
    replan();
    if (openId) {
      const next = groups.flatMap(group => group.anchors.flatMap(anchor => anchor.entries)).find(entry => entry.key === openId);
      if (next) openAnnotation(next, markerById.get(openId) || listById.get(openId), false, annotation.contains(active));
      else if (annotation.contains(active)) focus(copyAll.disabled ? toggle : copyAll);
    }
    if (focusedId) focus(markerById.get(focusedId) || listById.get(focusedId) || toggle);
  }

  function closeAnnotation(restore = true) {
    if (!current) return;
    const { entry, anchor } = current;
    anchor?.setAttribute('aria-expanded','false');
    listById.get(entry.key)?.setAttribute('aria-expanded','false');
    current = null;
    annotation.hidden = true;
    if (restore) focus(anchor?.isConnected ? anchor : toggle);
  }

  function positionAnnotation() {
    if (!current || annotation.hidden) return;
    const box = current.anchor.getBoundingClientRect();
    const width = annotation.offsetWidth, height = annotation.offsetHeight;
    annotation.style.left = `${Math.max(8,Math.min(innerWidth - width - 8, box.left))}px`;
    const y = box.bottom + height + 8 <= innerHeight ? box.bottom + 8 : box.top - height - 8;
    annotation.style.top = `${Math.max(8,Math.min(innerHeight - height - 8,y))}px`;
  }

  function openAnnotation(entry, origin, jump = false, takeFocus = true) {
    closeAnnotation(false);
    const marker = markerById.get(entry.key);
    const anchor = marker || origin;
    if (jump) {
      for (let details = anchor.closest('details'); details; details = details.parentElement.closest('details')) details.open = true;
      anchor.scrollIntoView({block:'center',inline:'nearest'});
    }
    current = {entry,anchor};
    anchor.setAttribute('aria-expanded','true');
    listById.get(entry.key)?.setAttribute('aria-expanded','true');
    annotationTitle.textContent = `${words.ask} ${entry.number}`;
    annotationBody.textContent = entry.record.body;
    annotationQuote.textContent = entry.record.anchor?.quote || '';
    annotationQuote.hidden = !entry.record.anchor;
    annotationStatus.textContent = entry.stale ? changed : '';
    annotation.hidden = false;
    positionAnnotation();
    if (takeFocus) focus(annotationClose);
  }

  function readingPosition() {
    const x = scrollX, y = scrollY;
    const block = y > toggle.getBoundingClientRect().height
      ? all('.panel-head,.block,.answer-scope',board).find(element => element.getBoundingClientRect().bottom > 0)
      : null;
    return {x,y,block,top:block?.getBoundingClientRect().top};
  }

  function restoreReading({ x, y, block, top }) {
    scrollTo(x,block ? scrollY + block.getBoundingClientRect().top - top : y);
  }

  function openComposer(record, opener, entry = null) {
    composer = {record,entry,opener,reading:readingPosition()};
    formTitle.textContent = entry ? editLabel : words.ask;
    where.textContent = panelLabel(record);
    quoteBox.textContent = record.anchor?.quote || '';
    quoteBox.hidden = !record.anchor;
    area.value = record.body;
    note.textContent = storageFailed || temporary.has(entry?.key) ? temporaryNotice : '';
    copyDraft.hidden = true;
    syncChips();
    dialog.showModal();
    area.focus();
  }

  function syncChips() {
    const lines = area.value.split('\n');
    for (const chip of chips) chip.setAttribute('aria-pressed',String(lines.includes(chip.textContent)));
  }

  async function write(entry, record) {
    const key = entry?.key ?? prefix + Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8,'0')).join('');
    const expected = entry?.raw ?? null;
    const latest = entries => entries.reduce((time,item) => Math.max(time,item.record.saved),0);
    if (record && !entry) record.saved = Math.max(Date.now(),latest(records) + 1);
    const saveTemporarily = () => {
      if ((records.find(item => item.key === key)?.raw ?? null) !== expected) return false;
      if (record) temporary.set(key,{key,record,raw:JSON.stringify(record)});
      else if (persisted.some(item => item.key === key)) temporary.set(key,null);
      else temporary.delete(key);
      return 'temporary';
    };
    const commit = () => {
      if (temporary.has(key)) return saveTemporarily();
      try {
        const storage = window.localStorage;
        if (storage.getItem(key) !== expected) return false;
        if (record) {
          if (!entry) record.saved = Math.max(record.saved,latest(readRecords(storage)) + 1);
          storage.setItem(key,JSON.stringify(record));
        } else storage.removeItem(key);
        return true;
      } catch (error) {
        if (['SecurityError','QuotaExceededError'].includes(error.name)) return saveTemporarily();
        throw error;
      }
    };
    const locks = navigator.locks;
    if (!locks) return commit();
    let started = false;
    try {
      return await locks.request(prefix,() => {
        started = true;
        return commit();
      });
    } catch (error) {
      if (started || error.name !== 'SecurityError') throw error;
      return commit();
    }
  }

  function refresh() {
    try {
      persisted = readRecords(window.localStorage);
      storageFailed = false;
    } catch {
      // Keep the last readable state when access is revoked while the page is open.
      storageFailed = true;
    }
    records = persisted.filter(entry => !temporary.has(entry.key)).concat([...temporary.values()].filter(Boolean));
    render();
  }
  toggle.addEventListener('click', () => {
    const reading = readingPosition();
    if (!list.hidden) {
      closeAnnotation(false);
      list.hidden = true;
      clearMarkers();
      replan();
    } else {
      list.hidden = false;
      refresh();
    }
    toggle.setAttribute('aria-expanded',String(!list.hidden));
    restoreReading(reading);
    if (!list.hidden) list.firstChild.scrollIntoView({block:'nearest'});
  });
  list.addEventListener('keydown',event => {
    if (event.key === 'Escape') { event.stopPropagation(); toggle.click(); focus(toggle); }
  });
  copyAll.addEventListener('click', () => copyMessage(message(groups),records.length));
  annotationClose.addEventListener('click', () => closeAnnotation());
  annotation.addEventListener('keydown',event => {
    if (event.key === 'Escape') { event.stopPropagation(); closeAnnotation(); }
  });
  document.addEventListener('click',event => {
    if (current && !annotation.contains(event.target) && !dialog.open && !manual.open
      && !toggle.contains(event.target) && !event.target.closest('[data-follow-up-ui]')) closeAnnotation(false);
  });
  window.addEventListener('resize',positionAnnotation);
  window.addEventListener('scroll',positionAnnotation,true);
  window.addEventListener('storage',event => {
    if (event.key === null || ownsRecord(event.key)) refresh();
  });

  edit.addEventListener('click', () => {
    if (current) openComposer(current.entry.record,edit,current.entry);
  });
  remove.addEventListener('click',async () => {
    if (!current) return;
    const { entry } = current;
    const listEntry = [...listById.values()];
    const nextIndex = listEntry.indexOf(listById.get(entry.key));
    remove.disabled = true;
    try {
      const result = await write(entry,null);
      if (!result) {
        annotationStatus.textContent = say('Changed in another tab.','追问已在其他标签页更改。');
        return;
      }
      closeAnnotation(false);
      refresh();
      const next = [...listById.keys()][Math.min(nextIndex,records.length - 1)];
      const refocus = markerById.get(next) || listById.get(next) || toggle;
      refocus.focus();
      notify(result === 'temporary' ? temporaryNotice : say('Follow-up deleted.','已删除追问。'));
    } catch {
      annotationStatus.textContent = say('Could not delete.','无法删除。');
    } finally { remove.disabled = false; }
  });

  function closeComposer() {
    const { opener, reading } = composer;
    const fallback = panels.get(opener.dataset.panelId)?.ask || toggle;
    composer = null;
    dialog.close();
    focus(opener.closest('[hidden]') ? fallback : opener);
    restoreReading(reading);
  }
  cancel.addEventListener('click',closeComposer);
  dialog.addEventListener('cancel',event => {
    event.preventDefault();
    if (!submit.disabled) closeComposer();
  });
  area.addEventListener('input',syncChips);
  for (const chip of chips) chip.addEventListener('click', () => {
    const lines = area.value.split('\n'), text = chip.textContent;
    area.value = (lines.includes(text) ? lines.filter(line => line !== text)
      : [...(area.value ? lines : []),text]).join('\n');
    syncChips();
    area.focus();
  });
  form.addEventListener('keydown',event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
      event.preventDefault();
      submit.click();
    }
  });
  copyDraft.addEventListener('click', () => {
    if (!area.value.trim()) { focus(area); return; }
    const record = {...composer.record,body:area.value};
    copyMessage(message([{context:record,anchors:[{anchor:record.anchor,entries:[{record,number:1}]}]}]),1);
  });
  // A sandbox can block submitting a form even when it permits opening the dialog.
  async function saveQuestion(event) {
    event.preventDefault();
    if (submit.disabled) return;
    if (!area.value.trim()) {
      note.textContent = say('Enter a question.','请输入问题。');
      focus(area);
      return;
    }
    const { record, entry } = composer;
    submit.disabled = cancel.disabled = area.readOnly = true;
    for (const chip of chips) chip.disabled = true;
    try {
      const result = await write(entry,{...record,body:area.value});
      if (result) {
        refresh();
        closeComposer();
        notify(result === 'temporary' ? temporaryNotice : say('Follow-up saved.','已保存追问。'));
        return;
      }
      note.textContent = conflict;
    } catch {
      note.textContent = saveFailure;
    } finally {
      submit.disabled = cancel.disabled = area.readOnly = false;
      for (const chip of chips) chip.disabled = false;
    }
    copyDraft.hidden = false;
    focus(area);
  }
  form.addEventListener('submit',saveQuestion);
  submit.addEventListener('click',saveQuestion);

  for (const panel of panels.values()) {
    panel.ask = button(words.ask,{class:'ask-button interactive','aria-haspopup':'dialog'});
    panel.ask.addEventListener('click', () => openComposer({...panelContext(panel),anchor:null,body:''},panel.ask));
    panel.element.querySelector('.panel-head').append(panel.ask);
  }

  document.addEventListener('selectionchange', () => {
    const selection = getSelection();
    if (dialog.open || !selection?.rangeCount || selection.isCollapsed) {
      selectedQuote = null;
      floating.hidden = true;
      return;
    }
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = (container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement).closest('.panel');
    const panel = panels.get(element?.id);
    const anchor = panel && captureFollowUpQuote(followUpTextIndex(panel.element),range);
    selectedQuote = anchor ? {...panelContext(panel),anchor,body:''} : null;
    floating.hidden = !selectedQuote;
    if (selectedQuote) {
      const box = range.getBoundingClientRect();
      floating.dataset.panelId = panel.id;
      floating.style.left = `${Math.max(8,Math.min(innerWidth - floating.offsetWidth - 8,box.left + box.width / 2 - floating.offsetWidth / 2)) + scrollX}px`;
      floating.style.top = `${Math.max(4,box.top + scrollY - floating.offsetHeight - 6)}px`;
    }
  });
  floating.addEventListener('pointerdown',event => event.preventDefault());
  floating.addEventListener('click',() => {
    if (selectedQuote) openComposer(selectedQuote,floating);
    floating.hidden = true;
  });

  refresh();
}
