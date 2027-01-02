window.__archifyRegisterChunk('sources', ctx => {
  const {prepared, byId, all, showText, hoverFocus, positionCard, domEl} = ctx;
  const allowRelative = prepared.document?.meta?.allow_relative_links === true;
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
      const rawUrl = typeof source.url === 'string' ? source.url : '';
      const isWebUrl = /^https?:/i.test(rawUrl);
      const isRelativeSafe = allowRelative && !isWebUrl && /^(?:\.\/)?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\.(?:html|md|svg)(?:#[A-Za-z0-9._-]+)?$/.test(rawUrl) && (() => { let d = 0; for (const s of rawUrl.split('#')[0].split('/')) { if (s === '.') continue; if (s === '..') { if (--d < 0) return false; } else d++; } return d > 0; })();
      const safeUrl = isWebUrl || isRelativeSafe ? rawUrl : '';
      if (content) paragraph.href = `#${encodeURIComponent(blockId)}`;
      if (safeUrl) { website.href = safeUrl; if (isWebUrl) { website.target = '_blank'; website.rel = 'noopener noreferrer'; } else { website.removeAttribute('target'); website.removeAttribute('rel'); } }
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
        // Every source-bound node opens the same card on focus, so every one of them is a keyboard
        // target; only a node that also has a paragraph target describes itself with that paragraph.
        node.setAttribute('tabindex','0'); node.setAttribute('role','button');
        node.setAttribute('aria-label',node.getAttribute('data-node-label') || node.dataset.nodeId);
        if (blockId) node.setAttribute('aria-describedby',blockId);
        node.addEventListener('keydown',event=>{ if (event.key==='Enter'||event.key===' ') { event.preventDefault(); node.dispatchEvent(new MouseEvent('click',{bubbles:true})); } });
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
  setupSourceCards();
});
