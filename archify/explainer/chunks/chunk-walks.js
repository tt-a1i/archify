window.__archifyRegisterChunk('walks', ctx => {
  const {diagrams, all, byId, domEl, words, say, relayout, viewerDialog} = ctx;
  const W = {
    full: say('Full diagram', '全图'), all: say('Overview', '全览'),
    stages: say('Stages', '阶段'), msgs: say('Messages', '逐条'),
    nextStep: say('Next', '下一环'), nextMsg: say('Next message', '下一条'),
    dec: say('Decision', '分支判断'), node: say('Node', '关联节点'),
    sRef: say('Stage', '所属阶段'), subM: say('Messages', '本阶段消息'),
    cStep: say('Step and role', '步骤与职责定位'), cDet: say('Mechanism', '核心机制与边界说明'),
    cCode: say('Source / contract', '涉及源码 / 契约锚点'), cMsg: say('Message and actors', '消息序号与通信双方'),
    cPay: say('Payload and action', '请求 / 响应载荷'), conv: say('Protocol rule', '协议 / 交互约定'),
    hint: say('Click blank canvas or Esc for full diagram', '点空白画布或按 Esc 回全图'),
    sHint: say('Hover row to locate, click to step', '图面保持全图，悬停点亮位置，点击进入单步'),
  };
  const pad2 = n => String(n).padStart(2, '0');
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const units = s => { let u = 0; for (const c of String(s || '')) u += c.charCodeAt(0) > 600 ? 1 : .56; return u; };
  const clamp = (r, m) => {
    const s = String(r || '').replace(/\s+/g, ' ').trim();
    if (!s || units(s) <= m) return s;
    let u = 0, o = '';
    for (const c of s) { const w = c.charCodeAt(0) > 600 ? 1 : .56; if (u + w > m - .7) break; o += c; u += w; }
    return o.replace(/[\s,，、:：;；·\-—/]+$/u, '') + '…';
  };
  const plain = el => {
    if (!el) return '';
    const c = el.cloneNode(true);
    all('.cite,.typical-ref,[data-walk-ui],[aria-hidden="true"]', c).forEach(n => n.remove());
    return c.textContent.replace(/\s+/g, ' ').trim();
  };
  const pickCodes = list => {
    const skip = new Set(['true', 'false', 'null', 'nil', '0', '1', 'yes', 'no']), seen = new Set(), out = [];
    for (const r of list) {
      const c = String(r || '').trim();
      if (!c || c[0] === ':' || c.length <= 2 || skip.has(c.toLowerCase()) || seen.has(c)) continue;
      seen.add(c);
      out.push({c, i: out.length, s: /\.[a-z\d]+:\d+/i.test(c) ? 4 : /^(?:GET|POST|PUT|DELETE|PATCH)\s+\/|\/api\/|^\/#\/|\?/i.test(c) ? 3 : /=/.test(c) ? 2 : 1});
    }
    return out.sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 5).sort((a, b) => a.i - b.i).map(x => x.c);
  };
  const fmtCode = s => esc(s).replace(/((?:GET|POST|PUT|DELETE|PATCH|302)\s+\/[^\s，；,;)）]+|\/(?:#|api)\/[^\s，；,;)）]+|[A-Za-z_]\w*\([^)\n]{0,38}\)|[a-z]+_[a-z\d_]+(?:=[A-Za-z\d_().-]+)?)/g, '<code>$1</code>');

  function injectSubs(svg, dtype, sem, steps) {
    const map = new Map();
    if (!svg || !['workflow', 'architecture', 'sequence'].includes(dtype)) return map;
    const byN = new Map();
    for (const s of steps) if (s.pNode && !byN.has(s.pNode)) byN.set(s.pNode, s);
    all('[data-node-id]', svg).forEach(g => {
      const nid = g.dataset.nodeId, rects = all(':scope>rect:not(.c-mask)', g), txts = all(':scope>text', g);
      const lead = g.querySelector(':scope>text[data-node-label]') || txts[0];
      if (!rects.length || !lead || txts.length > 1) return;
      const rw = +rects[0].getAttribute('width'), rh = +rects[0].getAttribute('height');
      if (!(rw >= 96 && rh >= 48)) return;
      const max = Math.max(4, Math.min(11, Math.floor((rw - 22) / 11.4))), lbl = (g.dataset.nodeLabel || lead.textContent).trim();
      let sum = '', st = byN.get(nid);
      if (st) {
        if (st.title && st.title.toLowerCase() !== lbl.toLowerCase() && units(st.title) <= max + 1.5) sum = clamp(st.title, max);
        else {
          let t = st.detail || (st.title !== lbl ? st.title : '');
          if (lbl && t.startsWith(lbl)) t = t.slice(lbl.length);
          t = t.replace(/^[\s:：,，—\-·]+|^(?:在|的|由|通过|负责|用于)\s*/u, '');
          sum = clamp(t.split(/[。！？!?；;，,：:]/u).map(x => x.trim()).find(x => units(x) >= 2.2) || t, max);
        }
      }
      if (!sum) {
        const es = sem?.edges || [], ins = [...new Set(es.filter(e => e.to === nid && e.label).map(e => e.label.trim()))];
        const outs = [...new Set(es.filter(e => e.from === nid && e.label).map(e => e.label.trim()))];
        const br = outs.slice(0, 2).join(' / ');
        sum = /[?？]$/u.test(lbl) ? (ins[0] && br && units(`${ins[0]} → ${br}`) <= max ? `${ins[0]} → ${br}` : clamp(br || ins[0] || W.dec, max)) : clamp(ins[0] || outs[0] || '', max);
      }
      if (!sum) return;
      map.set(nid, sum);
      const ls = all(':scope>text[data-node-label]', g);
      (ls.length ? ls : [lead]).forEach(tEl => {
        const tY = +tEl.getAttribute('y'), tX = +tEl.getAttribute('x');
        const box = rects.find(r => { const y = +r.getAttribute('y'); return y <= tY && tY <= y + +r.getAttribute('height') + 8; }) || rects[0];
        const bY = +box.getAttribute('y'), bH = +box.getAttribute('height');
        let sY = Math.round((bY + bH * .75) * 10) / 10;
        if (tY - bY > 22) tEl.setAttribute('y', String(Math.round((bY + bH * .41) * 10) / 10));
        const w = document.createElementNS('http://www.w3.org/2000/svg', 'g'), t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        w.setAttribute('class', 'walk-sublabel');
        t.setAttribute('x', String(tX)); t.setAttribute('y', String(sY)); t.setAttribute('text-anchor', tEl.getAttribute('text-anchor') || 'middle');
        t.setAttribute('font-size', '11'); t.setAttribute('class', 't-muted walk-node-sublabel');
        t.textContent = sum; w.append(t); tEl.after(w);
      });
    });
    return map;
  }

  function soft(pv, sp) {
    all('.walk-soft-preview', pv).forEach(e => e.classList.remove('walk-soft-preview'));
    if (!sp) return;
    (sp.nodes || []).forEach(id => pv.querySelector(`[data-node-id="${CSS.escape(id)}"]`)?.classList.add('walk-soft-preview'));
    (sp.inEdges || []).forEach(id => pv.querySelector(`[data-edge-id="${CSS.escape(id)}"]`)?.classList.add('walk-soft-preview'));
  }

  function spot(pv, svg, dtype, sp, badge, isDec) {
    soft(pv, null);
    const fn = new Set(sp ? sp.nodes : []), pe = new Set(sp ? sp.inEdges : []), nn = new Set(sp ? sp.nNodes : []), ne = new Set(sp ? sp.nEdges : []);
    all('[data-node-id]', pv).forEach(el => {
      const id = el.dataset.nodeId;
      el.classList.toggle('reader-highlight', fn.has(id));
      el.classList.toggle('walk-primary', Boolean(sp && dtype !== 'sequence' && sp.pNode === id));
      el.classList.toggle('walk-neighbor', nn.has(id));
    });
    all('[data-edge-id]', pv).forEach(el => {
      const id = el.dataset.edgeId;
      el.classList.toggle('reader-highlight', pe.has(id));
      el.classList.toggle('walk-flow-pulse', pe.has(id));
      el.classList.toggle('walk-neighbor', ne.has(id));
    });
    pv.classList.toggle('focusing', Boolean(sp));
    all('.walk-svg-badge', svg).forEach(e => e.remove());
    if (dtype === 'sequence' || !sp?.pNode || !badge) return;
    const rect = svg.querySelector(`[data-node-id="${CSS.escape(sp.pNode)}"] rect:not(.c-mask)`);
    if (!rect) return;
    const cx = +rect.getAttribute('x') + +rect.getAttribute('width') - 6, cy = +rect.getAttribute('y') + 6;
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'), c = document.createElementNS('http://www.w3.org/2000/svg', 'circle'), t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    g.setAttribute('class', `walk-svg-badge walk-sublabel${isDec ? ' is-decision' : ''}`);
    c.setAttribute('cx', String(cx)); c.setAttribute('cy', String(cy)); c.setAttribute('r', '9.2');
    t.setAttribute('x', String(cx)); t.setAttribute('y', String(cy + .4)); t.textContent = String(badge);
    g.append(c, t); rect.parentElement.append(g);
  }

  let active = null;
  const setWalk = next => { if (active && active !== next) active.exit(false); active = next; ctx.setWalking(next); };
  const linkOf = li => li.querySelector('.diagram-link[data-step-target]') || li.querySelector('[data-diagram-link]');

  all('.guide-stage').forEach(stage => {
    const diagId = stage.dataset.stageDiagram, fig = byId(diagId) || stage.querySelector('.block-diagram');
    const pv = fig?.querySelector('.diagram-preview'), svg = pv?.querySelector('svg');
    const diag = diagrams[diagId] || {}, dtype = diag.diagramType || 'workflow', sem = diag.semantic || {nodes: [], edges: []};
    if (!fig || !pv || !svg) return;

    const sBlock = stage.querySelector('.block-steps');
    const lis = sBlock ? all('ol.steps>li', sBlock).filter(li => linkOf(li)?.dataset.diagramLink === diagId) : [];
    const authored = lis.length >= 2;

    const sItems = authored ? lis.map((li, i) => {
      const {nodes, edges} = ctx.targetOf(linkOf(li)), pNode = nodes[0] || '', inEdges = [...edges], nNodes = [], nEdges = [];
      if (dtype !== 'sequence' && pNode) (sem.edges || []).forEach(e => {
        if (e.to === pNode) { inEdges.push(e.id); nNodes.push(e.from); } else if (e.from === pNode) { nEdges.push(e.id); nNodes.push(e.to); }
      });
      return {
        i, li, title: plain(linkOf(li) || li.querySelector('b')).replace(/\s*↗\s*$/, '').trim() || String(i + 1),
        detail: plain(li.querySelector('p')), codes: pickCodes(all('code', li).map(c => c.textContent)),
        pNode, nodes: [...new Set(nodes)], inEdges: [...new Set(inEdges)], nNodes: [...new Set(nNodes)], nEdges: [...new Set(nEdges)],
      };
    }) : [];

    const svgEs = dtype === 'sequence' ? all('[data-edge-id]', pv) : [];
    if (dtype === 'sequence' && authored && svgEs.length) {
      const exp = sItems.some(s => s.inEdges.length);
      sItems.forEach((s, i) => {
        if (!exp) s.inEdges = svgEs.slice(Math.floor(i * svgEs.length / sItems.length), Math.max(Math.floor(i * svgEs.length / sItems.length) + 1, Math.floor((i + 1) * svgEs.length / sItems.length))).map(e => e.dataset.edgeId);
        const ac = new Set(s.nodes);
        s.inEdges.forEach(id => { const e = (sem.edges || []).find(x => x.id === id); if (e) { ac.add(e.from); ac.add(e.to); } });
        s.nodes = [...ac];
      });
    }

    const lMap = new Map((sem.nodes || []).map(n => [n.id, n.label || n.id]));
    all('[data-node-id][data-node-label]', svg).forEach(e => { if (!lMap.has(e.dataset.nodeId)) lMap.set(e.dataset.nodeId, e.dataset.nodeLabel); });

    const mItems = dtype === 'sequence' && svgEs.length >= 2 ? (() => {
      const e2s = new Map(); sItems.forEach((s, i) => s.inEdges.forEach(id => e2s.set(id, i)));
      return svgEs.map((el, i) => {
        const edgeId = el.dataset.edgeId, f = el.dataset.edgeFrom || '', t = el.dataset.edgeTo || '';
        const raw = el.dataset.edgeLabel || (sem.edges || []).find(e => e.id === edgeId)?.label || '';
        const fn = lMap.get(f) || f, tn = lMap.get(t) || t, sIdx = e2s.has(edgeId) ? e2s.get(edgeId) : -1;
        const html = fmtCode(raw), tmp = domEl('div'); tmp.innerHTML = html;
        return {
          i, edgeId, f, t, title: `${fn} → ${tn}`, raw, text: `${fn} → ${tn}${say(': ', '：')}${raw}`, html,
          codes: pickCodes(all('code', tmp).map(c => c.textContent)), sIdx, sTitle: sIdx >= 0 ? sItems[sIdx]?.title : '',
          pNode: t || f, nodes: [f, t].filter(Boolean), inEdges: [edgeId], nNodes: [], nEdges: [],
        };
      });
    })() : [];

    const fItems = !authored && dtype === 'workflow' && (sem.nodes || []).length >= 3 ? sem.nodes.map((n, i) => {
      const into = (sem.edges || []).filter(e => e.to === n.id && (!i || sem.nodes.slice(0, i).some(s => s.id === e.from)));
      const out = (sem.edges || []).filter(e => e.from === n.id);
      return {i, title: n.label || n.id, html: esc(n.label || n.id), codes: [], pNode: n.id, nodes: [n.id, ...into.map(e => e.from)], inEdges: into.map(e => e.id), nNodes: out.map(e => e.to), nEdges: out.map(e => e.id)};
    }) : [];

    const steps = authored ? sItems : fItems, hasS = steps.length >= 2, hasM = mItems.length >= 2;
    if (!hasS && !hasM) return;
    const subMap = injectSubs(svg, dtype, sem, sItems);
    steps.forEach(s => { s.sub = subMap.get(s.pNode) || ''; if (!authored && s.sub) s.html = esc(s.sub); });

    const dual = hasS && hasM;
    stage.dataset.walkReady = 'true'; stage.dataset.walkDtype = dtype;
    if (dtype === 'sequence' || (svg.viewBox?.baseVal?.height || 0) > 560) stage.dataset.walkTall = 'true';

    const ui = cls => domEl('div', {class: cls, 'data-walk-ui': 'true'});
    const tray = domEl('div', {class: 'walk-tray', 'data-walk-mode': 'overview'}), grid = domEl('div', {class: 'walk-1b-grid'}), main = domEl('div', {class: 'walk-1b-main'});
    const autoB = ui('walk-autoplay-bar'), over = ui('walk-overview-slot'), sHead = ui('walk-spec-head-slot'), sSyn = ui('walk-spec-synth-slot');
    const numC = ui('walk-1b-num-col'), syn = ui('walk-synth-body'), aux = ui('walk-aux-footer'), ctrlC = ui('walk-1b-controls');

    fig.after(tray);
    if (authored && sBlock) {
      sItems.forEach((it, idx) => {
        it.li.prepend(domEl('span', {class: 'walk-spec-num', 'data-walk-ui': 'true'}, pad2(idx + 1)));
        const c3 = ui('walk-spec-c3');
        if (it.codes.length) it.codes.forEach(c => c3.append(domEl('span', {class: 'walk-code-pill', title: c}, c)));
        else c3.append(domEl('span', {class: 'walk-spec-conv'}, W.conv));
        it.li.append(c3);
        it.li.addEventListener('mouseenter', () => { if (mode === 'all' && gran === 'step') spot(pv, svg, dtype, it, idx + 1, false); });
        it.li.addEventListener('mouseleave', () => { if (mode === 'all' && gran === 'step') spot(pv, svg, dtype, null, '', false); });
        it.li.addEventListener('click', e => { if (mode === 'all' && !e.target.closest('a,button,.follow-up-marker')) enter('step', idx, false); });
      });
      main.append(syn, sBlock, aux);
    } else main.append(syn, aux);
    grid.append(numC, main, ctrlC); tray.append(autoB, over, sHead, grid, sSyn);

    let mode = 'overview', gran = hasS ? 'step' : 'message', pos = 0, custom = null, timer = null, paused = false;
    const curList = () => gran === 'message' ? mItems : steps;
    const stopA = () => { if (timer) { clearInterval(timer); timer = null; } tray.classList.remove('is-autoplaying', 'is-paused'); };
    tray.onmouseenter = () => { paused = true; tray.classList.toggle('is-paused', true); };
    tray.onmouseleave = () => { paused = false; tray.classList.toggle('is-paused', false); };

    const inspectN = nid => {
      const n = (sem.nodes || []).find(x => x.id === nid);
      if (!n) return null;
      const lbl = n.label || nid, isDec = /[?？]$/u.test(lbl.trim()), ins = (sem.edges || []).filter(e => e.to === nid), outs = (sem.edges || []).filter(e => e.from === nid);
      const fIdx = id => { const i = steps.findIndex(s => s.pNode === id); if (i >= 0) return i; const h = (sem.edges || []).find(e => e.from === id); return h ? steps.findIndex(s => s.pNode === h.to) : -1; };
      const up = ins.map(e => `<strong>${esc(lMap.get(e.from) || e.from)}</strong>${e.label ? ` (${esc(e.label)})` : ''}`).join(' / ');
      return {
        lbl, isDec, sub: subMap.get(nid) || (isDec ? W.dec : W.node),
        choices: (outs.length ? outs : ins).map(e => { const tid = outs.length ? e.to : e.from; return {cond: e.label || (outs.length ? words.next : words.prev), tid, tLbl: lMap.get(tid) || tid, sIdx: fIdx(tid)}; }),
        html: say(isDec ? `From ${up || 'upstream'}, branches on <strong>${esc(lbl)}</strong>:` : `Connected node${up ? ` from ${up}` : ''}.`, isDec ? `承接自 ${up || '上游'}，按 <strong>${esc(lbl.replace(/[?？]$/u, ''))}</strong> 分流：` : `关联节点${up ? `，由 ${up} 触发` : ''}。`),
        sp: {pNode: nid, nodes: [nid], inEdges: ins.map(e => e.id), nNodes: [...ins.map(e => e.from), ...outs.map(e => e.to)], nEdges: outs.map(e => e.id)},
      };
    };

    const enter = (g, p, sc = true) => { stopA(); custom = null; if (g) gran = g; const l = curList(); pos = Math.max(0, Math.min(l.length - 1, p)); mode = 'step'; setWalk(ctrl); render(sc); requestAnimationFrame(relayout); };
    const exit = (rep = true) => { stopA(); custom = null; mode = 'overview'; if (active === ctrl) { active = null; ctx.setWalking(null); } render(false); if (rep) requestAnimationFrame(relayout); };
    const ctrl = {
      end: () => exit(true), exit, isStepping: () => mode === 'step',
      move(d) { stopA(); custom = null; if (mode !== 'step') { mode = 'step'; setWalk(ctrl); } const l = curList(); if (l.length) { pos = Math.max(0, Math.min(l.length - 1, pos + d)); render(true); } },
    };

    pv.addEventListener('click', e => {
      const ed = dtype === 'sequence' && hasM ? e.target.closest('[data-edge-id]') : null;
      if (ed) { const i = mItems.findIndex(m => m.edgeId === ed.dataset.edgeId); if (i >= 0) { e.stopPropagation(); e.preventDefault(); enter('message', i, false); return; } }
      const nd = e.target.closest('[data-node-id]');
      if (nd) {
        if (nd.hasAttribute('tabindex') && e.detail === 0) return;
        e.stopPropagation(); e.preventDefault();
        const id = nd.dataset.nodeId;
        if (dtype === 'sequence') {
          const i = gran === 'message' || !hasS ? mItems.findIndex(m => m.f === id || m.t === id) : steps.findIndex(s => s.nodes.includes(id));
          if (i >= 0) enter(gran === 'message' || !hasS ? 'message' : 'step', i, false);
          return;
        }
        const i = steps.findIndex(s => s.pNode === id);
        if (i >= 0) enter('step', i, false);
        else { stopA(); custom = inspectN(id); if (custom) { mode = 'step'; setWalk(ctrl); render(false); requestAnimationFrame(relayout); } }
        return;
      }
      if (mode === 'step') { e.stopPropagation(); e.preventDefault(); exit(true); }
    }, true);

    pv.addEventListener('dblclick', e => {
      const nd = e.target.closest('[data-node-id]'), op = fig.querySelector('[data-open-diagram]');
      if (nd && ctx.openViewer) ctx.openViewer(diagId, `focus=${encodeURIComponent(nd.dataset.nodeId)}`, op); else op?.click();
    });

    const gHtml = () => dual ? `<div class="walk-gran-seg" role="group"><button type="button" class="${gran === 'step' ? 'is-active' : ''}" data-walk-gran="step">${esc(W.stages)} ${steps.length}</button><button type="button" class="${gran === 'message' ? 'is-active' : ''}" data-walk-gran="message">${esc(W.msgs)} ${mItems.length}</button></div><span class="walk-cap-sep" aria-hidden="true"></span>` : '';

    function render(sc) {
      const list = curList(); if (pos >= list.length) pos = 0; const cur = list[pos] || list[0], live = authored && gran === 'step' && !custom;
      stage.dataset.walkMode = tray.dataset.walkMode = mode; tray.dataset.walkGran = gran; tray.dataset.liveSteps = String(live);
      if (authored) sItems.forEach((it, idx) => it.li.classList.toggle('walk-current', mode === 'step' && live && idx === pos));

      if (mode === 'overview' || mode === 'all') spot(pv, svg, dtype, null, '', false);
      else if (custom) spot(pv, svg, dtype, custom.sp, custom.isDec ? '?' : '•', true);
      else if (cur) {
        spot(pv, svg, dtype, cur, pos + 1, false);
        if (sc && stage.dataset.walkTall === 'true') {
          const el = (cur.inEdges?.[0] && pv.querySelector(`[data-edge-id="${CSS.escape(cur.inEdges[0])}"]`)) || (cur.pNode && pv.querySelector(`[data-node-id="${CSS.escape(cur.pNode)}"]`));
          const b = el?.getBoundingClientRect(), bot = Math.max(180, (tray.getBoundingClientRect().top || innerHeight - 130) - 20);
          if (b && (b.top < 48 || b.bottom > bot)) window.scrollTo({top: Math.max(0, scrollY + b.top - (48 + (bot - 48) * .38)), behavior: 'smooth'});
        }
      }
      over.innerHTML = sHead.innerHTML = sSyn.innerHTML = numC.innerHTML = syn.innerHTML = aux.innerHTML = ctrlC.innerHTML = '';

      if (mode === 'overview') {
        const src = hasS ? steps : mItems, sg = hasS ? 'step' : 'message', lbl = hasS ? (authored ? words.walk : words.walkFlow) : words.walkMessages;
        over.innerHTML = `<div class="walk-1b1-bar"><div class="walk-1b1-dir" role="list">${src.map((it, i) => `${i ? '<span class="walk-dir-dot" aria-hidden="true">·</span>' : ''}<button type="button" class="walk-dir-item interactive" data-dir="${i}" data-gran="${sg}"><span class="walk-dir-num">${pad2(i + 1)}</span><span>${esc(it.title)}</span></button>`).join('')}</div><div class="walk-entry-actions"><button type="button" class="walk-start interactive" data-walk="start" data-start-gran="${sg}" aria-pressed="false">▶ ${esc(lbl)}</button>${dual ? `<button type="button" class="walk-ghost-pill interactive" data-walk="start" data-start-gran="message">${esc(W.msgs)} (${mItems.length})</button>` : ''}<button type="button" class="walk-ghost-pill interactive" data-walk="all">${esc(W.all)}</button></div></div>`;
        requestAnimationFrame(() => { const d = over.querySelector('.walk-1b1-dir'); if (d) d.classList.toggle('is-scrollable', d.scrollWidth > d.clientWidth + 2); });
        all('[data-dir]', over).forEach(b => {
          const i = +b.dataset.dir, g = b.dataset.gran, arr = g === 'message' ? mItems : steps;
          b.onmouseenter = () => arr[i] && soft(pv, arr[i]); b.onmouseleave = () => soft(pv, null); b.onclick = () => enter(g, i, true);
        });
        return;
      }
      if (mode === 'all') {
        const isM = gran === 'message';
        sHead.innerHTML = `<div class="walk-spec-header"><span class="walk-spec-summary"><strong>${esc(W.all)} (${list.length})</strong> · ${esc(W.sHint)}</span><div class="walk-entry-actions">${gHtml()}<button type="button" class="walk-start interactive" data-walk="start" data-start-gran="${gran}">▶ ${esc(isM ? W.msgs : words.walk)}</button><button type="button" class="walk-overview-btn interactive" data-walk="end">⊡ ${esc(W.full)}</button></div></div><div class="walk-spec-cols-head"><span>${esc(isM ? W.cMsg : W.cStep)}</span><span>${esc(isM ? W.cPay : W.cDet)}</span><span>${esc(W.cCode)}</span></div>`;
        if (!live) {
          sSyn.innerHTML = `<div class="walk-spec-synth-list">${list.map((it, i) => `<div class="walk-spec-row" data-sr="${i}"><div class="walk-spec-c1"><span class="walk-spec-num">${pad2(i + 1)}</span><div><div class="walk-spec-title">${esc(it.title)}</div>${isM && it.sTitle ? `<span class="walk-spec-sub">${esc(W.sRef)} ${pad2(it.sIdx + 1)} · ${esc(it.sTitle)}</span>` : it.sub ? `<span class="walk-spec-sub">${esc(it.sub)}</span>` : ''}</div></div><div class="walk-spec-c2"><p>${it.html}</p></div><div class="walk-spec-c3">${it.codes?.length ? it.codes.map(c => `<span class="walk-code-pill" title="${esc(c)}">${esc(c)}</span>`).join('') : `<span class="walk-spec-conv">${esc(W.conv)}</span>`}</div></div>`).join('')}</div>`;
          all('[data-sr]', sSyn).forEach(r => { const i = +r.dataset.sr; r.onmouseenter = () => list[i] && spot(pv, svg, dtype, list[i], i + 1, false); r.onmouseleave = () => spot(pv, svg, dtype, null, '', false); r.onclick = () => enter(gran, i, true); });
        }
        return;
      }

      const cnt = custom ? W.dec : `${pos + 1} / ${list.length}`, wtxt = custom ? custom.lbl : (gran === 'message' ? cur?.text : cur?.title) || '';
      ctrlC.innerHTML = `<div class="walk-bar walk-capsule interactive"><button type="button" class="walk-overview-btn" data-walk="end">⊡ ${esc(W.full)}</button><span class="walk-cap-sep" aria-hidden="true"></span>${gHtml()}<button type="button" class="walk-circle-btn ${timer ? 'is-playing' : ''}" data-walk="auto" aria-label="Auto">${timer ? '⏸' : '▶'}</button><button type="button" class="walk-circle-btn" data-walk="prev" ${!custom && !pos ? 'disabled' : ''} aria-label="${esc(words.prev)}">‹</button><span class="walk-count">${esc(cnt)}</span><button type="button" class="walk-circle-btn" data-walk="next" ${!custom && pos === list.length - 1 ? 'disabled' : ''} aria-label="${esc(words.next)}">›</button><button type="button" class="walk-cap-link" data-walk="all">${esc(W.all)}</button><span class="walk-text walk-sr-only" aria-live="polite">${esc(wtxt)}</span></div><span class="walk-esc-hint">${esc(W.hint)}</span>`;

      const nxt = !custom && list[pos + 1], nxtBtn = (lbl, t) => `<button type="button" class="walk-next-inline interactive" data-walk="next">${esc(lbl)}${say(': ', '：')}${esc(t)} →</button>`;
      if (custom) {
        numC.innerHTML = `<span class="walk-1b-num">${custom.isDec ? '◇' : '○'}</span><span class="walk-1b-kind">${esc(custom.isDec ? W.dec : W.node)}</span>`;
        syn.innerHTML = `<div class="walk-1b-head"><span class="walk-1b-title">${esc(custom.lbl)}</span><span class="walk-role-tag">${esc(custom.sub)}</span></div><div class="walk-1b-prose"><p>${custom.html}</p></div>${custom.choices.length ? `<div class="walk-branch-chooser">${custom.choices.map((c, i) => `<button type="button" class="walk-branch-btn interactive" data-ch="${i}"><span class="walk-branch-cond">${esc(c.cond)}</span><span>→ ${esc(c.tLbl)}</span></button>`).join('')}</div>` : ''}`;
        all('[data-ch]', syn).forEach(b => { b.onclick = () => { const c = custom.choices[+b.dataset.ch]; if (!c) return; if (c.sIdx >= 0) enter('step', c.sIdx, true); else if (c.tid) { custom = inspectN(c.tid); render(true); } }; });
      } else if (live) {
        const subs = dual && cur.inEdges?.length ? cur.inEdges.map(id => mItems.findIndex(m => m.edgeId === id)).filter(i => i >= 0) : [];
        numC.innerHTML = `<span class="walk-1b-num">${pad2(pos + 1)}</span>${dual ? `<span class="walk-1b-kind">${esc(W.stages)}</span>` : ''}`;
        aux.innerHTML = `${nxt ? `<div class="walk-next-row">${nxtBtn(W.nextStep, nxt.title)}</div>` : ''}${subs.length ? `<div class="walk-seq-submsgs"><span class="walk-seq-sublabel">${esc(W.subM)} (${subs.length})${say(':', '：')}</span>${subs.map(i => `<button type="button" class="walk-submsg-chip interactive" data-jm="${i}" title="${esc(mItems[i].text)}"><span class="walk-submsg-idx">#${i + 1}</span><span class="walk-submsg-txt">${esc(mItems[i].raw)}</span></button>`).join('')}</div>` : ''}`;
        all('[data-jm]', aux).forEach(b => { b.onclick = () => enter('message', +b.dataset.jm || 0, true); });
      } else {
        const isM = gran === 'message';
        numC.innerHTML = `<span class="walk-1b-num">${pad2(pos + 1)}</span>${isM ? `<span class="walk-1b-kind">${esc(W.msgs)}</span>` : ''}`;
        syn.innerHTML = `<div class="walk-1b-head"><span class="walk-1b-title">${esc(cur.title)}</span>${isM && hasS && cur.sTitle ? `<button type="button" class="walk-stage-tag interactive" data-js="${cur.sIdx}">${esc(W.sRef)} ${pad2(cur.sIdx + 1)} · ${esc(cur.sTitle)} ↗</button>` : ''}</div><div class="walk-1b-prose"><p>${cur.html}${nxt ? nxtBtn(isM ? W.nextMsg : W.nextStep, nxt.title) : ''}</p></div>`;
        syn.querySelector('[data-js]')?.addEventListener('click', e => enter('step', +e.currentTarget.dataset.js || 0, true));
      }
    }

    tray.addEventListener('click', e => {
      const gb = e.target.closest('button[data-walk-gran]');
      if (gb) {
        const ng = gb.dataset.walkGran;
        if (gran !== ng) {
          stopA(); custom = null;
          if (ng === 'message' && steps[pos]) { const eid = steps[pos].inEdges?.[0]; pos = Math.max(0, eid ? mItems.findIndex(m => m.edgeId === eid) : 0); }
          else if (ng === 'step' && mItems[pos]) pos = Math.max(0, mItems[pos].sIdx); else pos = 0;
          gran = ng; render(mode === 'step'); requestAnimationFrame(relayout);
        }
        return;
      }
      const k = e.target.closest('[data-walk]')?.dataset.walk;
      if (!k) return;
      if (k === 'start') enter(e.target.closest('[data-walk]').dataset.startGran || (hasS ? 'step' : 'message'), 0, true);
      else if (k === 'end') exit(true);
      else if (k === 'prev') ctrl.move(-1);
      else if (k === 'next') ctrl.move(1);
      else if (k === 'all') { stopA(); custom = null; mode = 'all'; render(false); requestAnimationFrame(relayout); }
      else if (k === 'auto') {
        if (timer) { stopA(); render(false); return; }
        custom = null; if (mode !== 'step') mode = 'step'; setWalk(ctrl); tray.classList.add('is-autoplaying');
        timer = setInterval(() => { if (!paused && curList().length) { pos = (pos + 1) % curList().length; render(true); } }, 3400);
        render(false);
      }
    });
    render(false);
  });

  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || !active || !active.isStepping()) return;
    if (e.target.closest('input,textarea,select') || viewerDialog?.open || document.querySelector('dialog[open]')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); active.move(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); active.move(-1); }
    else if (e.key === 'Escape') {
      if (document.querySelector('.menu-options:not([hidden]),[data-feedback-menu][open],.follow-up-annotation:not([hidden]),.follow-up-list:not([hidden])')) return;
      e.preventDefault(); active.end();
    }
  });
});
