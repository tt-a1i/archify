import { parseMermaidToArchify } from '../lib/mermaid-to-archify.mjs';
import { MERMAID_PRESETS } from '../lib/mermaid-presets.mjs';
import {
  ARCHIFY_PRESETS,
  ARCHIFY_STAGE_CSS,
  buildStandaloneSvg,
  exportDiagramToExcalidraw,
  renderArchifyDiagram,
} from '../lib/archify-browser-engine.mjs';

const PRESET_LABELS = {
  classic: { en: 'classic', zh: 'classic 经典' },
  'signal-flow': { en: 'signal-flow', zh: 'signal-flow 信号流' },
  blueprint: { en: 'blueprint', zh: 'blueprint 蓝图' },
  editorial: { en: 'editorial', zh: 'editorial 社论' },
  sketch: { en: 'sketch (palette · .excalidraw rough)', zh: 'sketch (配色 · .excalidraw 手绘)' },
  pastel: { en: 'pastel (palette · .excalidraw rough)', zh: 'pastel (柔彩配色 · .excalidraw 手绘)' },
  playbook: { en: 'playbook (palette · .excalidraw rough)', zh: 'playbook (手册配色 · .excalidraw 手绘)' },
  notebook: { en: 'notebook (palette · .excalidraw rough)', zh: 'notebook (笔记配色 · .excalidraw 手绘)' },
};

const COPY = {
  en: {
    inputLabel: 'Mermaid Input',
    outputLabel: 'Archify Native SVG Preview',
    themeDark: 'Dark',
    themeLight: 'Light',
    presetLabel: 'Preset',
    downloadSvg: 'Download SVG',
    exportExcalidraw: 'Export .excalidraw',
    copyJson: 'Copy Archify JSON',
    copiedJson: 'Copied Archify JSON',
    copyFailed: 'Copy failed — please select and copy manually.',
    downloadedSvg: 'Downloaded SVG',
    exportedExcalidraw: 'Exported .excalidraw',
    exportFailed: 'Export failed: ',
    clickHint: 'Click any node to highlight upstream & downstream connections. Drag to pan, scroll or buttons to zoom.',
    clearSelection: 'Clear highlight',
    upstream: 'Upstream',
    downstream: 'Downstream',
    none: 'none',
    fit: 'Fit',
    ctaText: 'Need all 10 diagram types, 8-language codebase analysis, offline Shift+E HTML editing, or CLI .pptx decks?',
    ctaLink: 'Install Archify Skill →',
    placeholder: 'Paste flowchart, sequenceDiagram, or stateDiagram-v2 here…',
    parseErrorTitle: 'Unsupported or invalid Mermaid syntax',
    renderErrorTitle: 'Archify layout engine could not render this graph',
    supportedNote: 'Browser supports: flowchart / graph, sequenceDiagram, stateDiagram-v2',
    statsPrefix: 'Rendered with native Archify',
    warningsPrefix: 'Note:',
  },
  zh: {
    inputLabel: 'Mermaid 输入',
    outputLabel: 'Archify 原生 SVG 预览',
    themeDark: '深色',
    themeLight: '浅色',
    presetLabel: '视觉预设',
    downloadSvg: '下载 SVG',
    exportExcalidraw: '导出 .excalidraw',
    copyJson: '复制 Archify JSON',
    copiedJson: '已复制 Archify JSON',
    copyFailed: '复制失败，请手动选中复制。',
    downloadedSvg: '已下载 SVG',
    exportedExcalidraw: '已导出 .excalidraw',
    exportFailed: '导出失败：',
    clickHint: '点击任意节点可高亮上下游连线；拖动平移，滚轮或按钮缩放。',
    clearSelection: '清除高亮',
    upstream: '上游',
    downstream: '下游',
    none: '无',
    fit: '适应',
    ctaText: '需要全部 10 种图型、8 语言源码架构诊断、离线 Shift+E 画布微调或 CLI .pptx 演示稿？',
    ctaLink: '安装 Archify Skill →',
    placeholder: '在此粘贴 flowchart、sequenceDiagram 或 stateDiagram-v2…',
    parseErrorTitle: '暂不支持或存在语法问题',
    renderErrorTitle: 'Archify 原生布局引擎未能渲染此图',
    supportedNote: '浏览器当前支持：flowchart / graph、sequenceDiagram、stateDiagram-v2',
    statsPrefix: '已由原生 Archify 渲染',
    warningsPrefix: '提示：',
  },
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'disabled') node.disabled = Boolean(v);
    else if (k === 'value') node.value = String(v);
    else if (k === 'checked') node.checked = Boolean(v);
    else node.setAttribute(k, v === true ? 'true' : String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildAdjacency(diagram) {
  const labels = new Map();
  const incoming = new Map();
  const outgoing = new Map();
  const addNode = (id, label) => {
    labels.set(id, label || id);
    if (!incoming.has(id)) incoming.set(id, new Set());
    if (!outgoing.has(id)) outgoing.set(id, new Set());
  };
  const addEdge = (from, to) => {
    if (!incoming.has(to)) incoming.set(to, new Set());
    if (!outgoing.has(from)) outgoing.set(from, new Set());
    outgoing.get(from).add(to);
    incoming.get(to).add(from);
  };
  if (diagram?.diagram_type === 'workflow') {
    for (const n of diagram.nodes || []) addNode(n.id, n.label);
    for (const e of diagram.edges || []) addEdge(e.from, e.to);
  } else if (diagram?.diagram_type === 'sequence') {
    for (const p of diagram.participants || []) addNode(p.id, p.label);
    for (const m of diagram.messages || []) addEdge(m.from, m.to);
  } else if (diagram?.diagram_type === 'lifecycle') {
    for (const s of diagram.states || []) addNode(s.id, s.label);
    for (const tr of diagram.transitions || []) addEdge(tr.from, tr.to);
  }
  return { labels, incoming, outgoing };
}

function resolveNodeIdFromElement(target, svg) {
  if (!(target instanceof Element) || !svg) return null;
  let curr = target;
  while (curr && curr !== svg) {
    for (const attr of ['data-node-id', 'data-id', 'data-participant-id', 'data-state-id', 'data-focus-node']) {
      const val = curr.getAttribute(attr);
      if (val) return val;
    }
    const id = curr.getAttribute('id');
    if (id && /^(node|state|participant)-/.test(id)) return id.replace(/^(node|state|participant)-/, '');
    curr = curr.parentElement;
  }
  return null;
}

function mountEditor(root) {
  const lang = root.getAttribute('data-lang') === 'zh' ? 'zh' : 'en';
  const startHref = root.getAttribute('data-start-href') || (lang === 'zh' ? '/zh/start' : '/start');
  const t = COPY[lang];

  const styleId = 'archify-editor-stage-styles';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = ARCHIFY_STAGE_CSS;
    document.head.appendChild(style);
  }

  let activePresetId = MERMAID_PRESETS[0].id;
  let source = MERMAID_PRESETS[0].code;
  let theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  let visualPreset = 'signal-flow';
  let zoom = 1;
  let pan = { x: 0, y: 0 };
  let selectedId = null;
  let result = null;
  let adjacency = { labels: new Map(), incoming: new Map(), outgoing: new Map() };
  let toastTimer = null;
  let lastFitKey = null;
  const drag = { active: false, startX: 0, startY: 0, origX: 0, origY: 0 };

  const shell = el('div', { className: 'me-shell', 'data-editor-theme': theme });
  const btnDark = el('button', { type: 'button', className: 'me-pill-btn', text: t.themeDark });
  const btnLight = el('button', { type: 'button', className: 'me-pill-btn', text: t.themeLight });
  const presetSelect = el('select', { className: 'me-select', 'aria-label': t.presetLabel }, ARCHIFY_PRESETS.map((p) => (
    el('option', { value: p, text: PRESET_LABELS[p]?.[lang] || p })
  )));
  presetSelect.value = visualPreset;

  const btnCopy = el('button', { type: 'button', className: 'me-pill-btn', text: t.copyJson });
  const btnExcalidraw = el('button', { type: 'button', className: 'me-pill-btn', text: t.exportExcalidraw });
  const btnSvg = el('button', { type: 'button', className: 'me-pill-btn me-pill-btn--primary', text: t.downloadSvg });

  const toolbar = el('div', { className: 'me-toolbar', role: 'toolbar', 'aria-label': 'Editor controls' }, [
    el('div', { className: 'me-toolbar-group' }, [
      btnDark,
      btnLight,
      el('label', { className: 'me-badge', style: 'gap:0.45rem' }, [el('span', { text: t.presetLabel }), presetSelect]),
    ]),
    el('div', { className: 'me-toolbar-group' }, [btnCopy, btnExcalidraw, btnSvg]),
  ]);

  const inputTypeSpan = el('span');
  const presetButtons = MERMAID_PRESETS.map((p) => {
    const btn = el('button', { type: 'button', className: 'me-preset-chip' }, [
      el('strong', { text: lang === 'zh' ? p.labelZh : p.labelEn }),
      el('span', { text: lang === 'zh' ? p.descZh : p.descEn }),
    ]);
    btn.addEventListener('click', () => {
      activePresetId = p.id;
      source = p.code;
      textarea.value = source;
      selectedId = null;
      recomputeAndRender();
    });
    return { id: p.id, btn };
  });

  const textarea = el('textarea', {
    className: 'me-textarea',
    spellcheck: 'false',
    placeholder: t.placeholder,
    'aria-label': t.inputLabel,
  });
  textarea.value = source;

  const errorBox = el('div', { className: 'me-error-box', role: 'alert', hidden: 'hidden' });
  const statusBar = el('div', { className: 'me-status-bar' });

  const outputMetaSpan = el('span');
  const toastEl = el('div', { className: 'me-toast', role: 'status', hidden: 'hidden' });
  const stage = el('div', { className: 'archify-stage', 'data-theme': theme, 'data-preset': visualPreset });
  const zoomLabel = el('span', { className: 'me-zoom-btn', style: 'cursor:default', text: '100%' });
  const btnZoomOut = el('button', { type: 'button', className: 'me-zoom-btn', 'aria-label': 'Zoom out', text: '−' });
  const btnZoomIn = el('button', { type: 'button', className: 'me-zoom-btn', 'aria-label': 'Zoom in', text: '+' });
  const btnFit = el('button', { type: 'button', className: 'me-zoom-btn', text: t.fit });

  const viewport = el('div', { className: 'me-viewport' }, [
    toastEl,
    stage,
    el('div', { className: 'me-zoom-controls', 'aria-label': 'Zoom controls' }, [btnZoomOut, zoomLabel, btnZoomIn, btnFit]),
  ]);
  const inspector = el('div', { className: 'me-inspector' });

  const split = el('div', { className: 'me-split' }, [
    el('div', { className: 'me-pane-left' }, [
      el('div', { className: 'me-pane-head' }, [el('span', { text: t.inputLabel }), inputTypeSpan]),
      el('div', { className: 'me-preset-strip', role: 'group', 'aria-label': 'Starter presets' }, presetButtons.map((x) => x.btn)),
      textarea,
      errorBox,
      statusBar,
    ]),
    el('div', { className: 'me-pane-right' }, [
      el('div', { className: 'me-pane-head' }, [el('span', { text: t.outputLabel }), outputMetaSpan]),
      viewport,
      inspector,
    ]),
  ]);

  const cta = el('div', { className: 'me-cta-strip' }, [
    el('span', { text: t.ctaText }),
    el('a', { href: startHref, text: t.ctaLink }),
  ]);

  shell.append(toolbar, split, cta);
  root.replaceChildren(shell);

  function flashToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toastEl.hidden = true; }, 2200);
  }

  function applyTransform() {
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    const wrap = stage.querySelector('.me-stage-transform');
    if (wrap) wrap.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
  }

  function fitToView() {
    const svg = stage.querySelector('svg');
    if (!svg) {
      zoom = 1;
      pan = { x: 0, y: 0 };
      applyTransform();
      return;
    }
    const vb = svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
    const vw = vb && vb.length === 4 ? vb[2] : svg.getBoundingClientRect().width || 900;
    const vh = vb && vb.length === 4 ? vb[3] : svg.getBoundingClientRect().height || 500;
    const availW = Math.max(240, viewport.clientWidth - 44);
    const availH = Math.max(240, viewport.clientHeight - 44);
    zoom = Number(Math.max(0.35, Math.min(1.15, Math.min(availW / vw, availH / vh))).toFixed(2));
    pan = { x: 0, y: 0 };
    applyTransform();
  }

  function updateThemeAndSelection() {
    shell.setAttribute('data-editor-theme', theme);
    btnDark.setAttribute('aria-pressed', String(theme === 'dark'));
    btnLight.setAttribute('aria-pressed', String(theme === 'light'));
    stage.setAttribute('data-theme', theme);
    stage.setAttribute('data-preset', visualPreset);
    outputMetaSpan.textContent = `${visualPreset} · ${theme}`;

    const svg = stage.querySelector('svg');
    if (svg) {
      svg.setAttribute('data-theme', theme);
      svg.setAttribute('data-preset', visualPreset);
      stage.classList.toggle('has-selection', Boolean(selectedId));
      svg.querySelectorAll('.me-dimmed, .me-focused').forEach((node) => node.classList.remove('me-dimmed', 'me-focused'));
      svg.querySelectorAll('[role="button"][aria-pressed]').forEach((node) => node.setAttribute('aria-pressed', 'false'));
      if (selectedId) {
        const related = new Set([selectedId]);
        adjacency.incoming.get(selectedId)?.forEach((n) => related.add(n));
        adjacency.outgoing.get(selectedId)?.forEach((n) => related.add(n));
        svg.querySelectorAll('[data-node-id], [data-focus-node], [data-id]').forEach((node) => {
          const id = node.getAttribute('data-node-id') || node.getAttribute('data-focus-node') || node.getAttribute('data-id');
          if (!id) return;
          if (node.getAttribute('role') === 'button') node.setAttribute('aria-pressed', id === selectedId ? 'true' : 'false');
          node.classList.add(related.has(id) ? 'me-focused' : 'me-dimmed');
        });
        svg.querySelectorAll('[data-from][data-to], [data-edge-from][data-edge-to]').forEach((node) => {
          const from = node.getAttribute('data-from') || node.getAttribute('data-edge-from');
          const to = node.getAttribute('data-to') || node.getAttribute('data-edge-to');
          node.classList.add(from === selectedId || to === selectedId ? 'me-focused' : 'me-dimmed');
        });
      }
    }

    inspector.replaceChildren();
    if (selectedId && adjacency.labels.has(selectedId)) {
      const incoming = [...(adjacency.incoming.get(selectedId) || [])].map((id) => adjacency.labels.get(id) || id);
      const outgoing = [...(adjacency.outgoing.get(selectedId) || [])].map((id) => adjacency.labels.get(id) || id);
      const clearBtn = el('button', { type: 'button', className: 'me-pill-btn', text: t.clearSelection });
      clearBtn.addEventListener('click', () => {
        selectedId = null;
        updateThemeAndSelection();
      });
      inspector.append(
        el('span', {}, [
          el('strong', { text: adjacency.labels.get(selectedId) || selectedId }),
          ` · ${t.upstream}: ${incoming.length ? incoming.join(', ') : t.none} · ${t.downstream}: ${outgoing.length ? outgoing.join(', ') : t.none}`,
        ]),
        clearBtn,
      );
    } else {
      inspector.append(el('span', { text: t.clickHint }));
    }
  }

  function recomputeAndRender() {
    presetButtons.forEach(({ id, btn }) => btn.setAttribute('aria-pressed', String(activePresetId === id)));
    const presetMeta = MERMAID_PRESETS.find((p) => p.id === activePresetId);
    const title = presetMeta ? (lang === 'zh' ? presetMeta.labelZh : presetMeta.labelEn) : 'Mermaid Diagram';
    let parsed;
    try {
      parsed = parseMermaidToArchify(source, { title });
    } catch (err) {
      parsed = { ok: false, code: 'PARSE_EXCEPTION', error: err?.message || String(err), line: null, detectedType: 'mermaid', hint: t.supportedNote };
    }
    if (!parsed.ok) {
      result = { ok: false, phase: 'parse', parsed, svg: '', error: parsed.error, diagram: null };
    } else {
      try {
        const rendered = renderArchifyDiagram(parsed.diagram, { preset: visualPreset, locale: lang });
        result = { ok: true, parsed, svg: rendered.svg, diagram: rendered.diagram, error: null };
      } catch (err) {
        result = { ok: false, phase: 'render', parsed, svg: '', diagram: parsed.diagram, error: err?.message || String(err) };
      }
    }

    adjacency = buildAdjacency(result.diagram);
    btnCopy.disabled = !result.ok;
    btnExcalidraw.disabled = !result.ok;
    btnSvg.disabled = !result.ok;
    inputTypeSpan.textContent = result.ok
      ? result.parsed.diagramType
      : result.phase === 'parse'
        ? result.parsed.detectedType || 'mermaid'
        : result.parsed.diagramType;

    errorBox.replaceChildren();
    statusBar.replaceChildren();
    stage.replaceChildren();

    if (result.ok) {
      errorBox.hidden = true;
      const statsSummary = result.parsed.stats
        ? Object.entries(result.parsed.stats).map(([k, v]) => `${v} ${k}`).join(' · ')
        : '';
      statusBar.append(el('span', { text: `${t.statsPrefix} (${result.parsed.diagramType}): ${statsSummary}` }));
      if (result.parsed.warnings?.length) {
        statusBar.append(el('div', { style: 'margin-top:0.2rem;opacity:0.85', text: `${t.warningsPrefix} ${result.parsed.warnings[0]}` }));
      }
      const wrap = el('div', { className: 'me-stage-transform' });
      wrap.innerHTML = result.svg;
      stage.appendChild(wrap);
      applyTransform();
      const fitKey = `${activePresetId}:${result.parsed.diagramType}`;
      if (fitKey !== lastFitKey) {
        lastFitKey = fitKey;
        window.requestAnimationFrame(fitToView);
      }
    } else {
      errorBox.hidden = false;
      const heading = result.phase === 'parse'
        ? `${t.parseErrorTitle}${result.parsed.line ? ` (line ${result.parsed.line})` : ''}`
        : t.renderErrorTitle;
      errorBox.append(el('strong', { text: heading }), el('div', { text: result.error }));
      if (result.phase === 'parse' && result.parsed.hint) {
        errorBox.append(el('div', { className: 'me-error-hint', text: result.parsed.hint }));
      }
      errorBox.append(el('div', { className: 'me-error-hint', text: t.supportedNote }));
      statusBar.append(el('span', { text: t.supportedNote }));
      stage.appendChild(el('div', { style: 'padding:2rem;text-align:center;opacity:0.65;font-size:0.88rem', text: result.error }));
      lastFitKey = null;
    }

    updateThemeAndSelection();
  }

  btnDark.addEventListener('click', () => { theme = 'dark'; updateThemeAndSelection(); });
  btnLight.addEventListener('click', () => { theme = 'light'; updateThemeAndSelection(); });
  presetSelect.addEventListener('change', (ev) => { visualPreset = ev.target.value; recomputeAndRender(); });
  textarea.addEventListener('input', (ev) => { source = ev.target.value; selectedId = null; recomputeAndRender(); });
  btnZoomOut.addEventListener('click', () => { zoom = Number(Math.max(0.25, zoom - 0.15).toFixed(2)); applyTransform(); });
  btnZoomIn.addEventListener('click', () => { zoom = Number(Math.min(2.5, zoom + 0.15).toFixed(2)); applyTransform(); });
  btnFit.addEventListener('click', fitToView);

  btnSvg.addEventListener('click', () => {
    const svg = stage.querySelector('svg');
    if (!svg) return;
    triggerDownload(`archify-${activePresetId}.svg`, buildStandaloneSvg(svg, { theme, preset: visualPreset }), 'image/svg+xml;charset=utf-8');
    flashToast(t.downloadedSvg);
  });

  btnExcalidraw.addEventListener('click', () => {
    const svg = stage.querySelector('svg');
    if (!svg) return;
    try {
      const scene = exportDiagramToExcalidraw(svg, { theme, preset: visualPreset });
      triggerDownload(`archify-${activePresetId}.excalidraw`, `${JSON.stringify(scene, null, 2)}\n`, 'application/json;charset=utf-8');
      flashToast(t.exportedExcalidraw);
    } catch (err) {
      flashToast(`${t.exportFailed}${err?.message || String(err)}`);
    }
  });

  btnCopy.addEventListener('click', async () => {
    if (!result?.diagram) return;
    const jsonText = JSON.stringify(result.diagram, null, 2);
    try {
      await navigator.clipboard.writeText(jsonText);
      flashToast(t.copiedJson);
    } catch {
      const ta = el('textarea', { className: 'me-textarea', readonly: 'readonly', 'aria-label': t.copyJson });
      ta.value = jsonText;
      statusBar.appendChild(ta);
      ta.select();
      const copied = document.execCommand('copy');
      if (copied) ta.remove();
      flashToast(copied ? t.copiedJson : t.copyFailed);
    }
  });

  viewport.addEventListener('pointerdown', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.me-zoom-controls')) return;
    drag.active = true;
    drag.startX = ev.clientX;
    drag.startY = ev.clientY;
    drag.origX = pan.x;
    drag.origY = pan.y;
  });
  viewport.addEventListener('pointermove', (ev) => {
    if (!drag.active) return;
    pan = { x: drag.origX + (ev.clientX - drag.startX), y: drag.origY + (ev.clientY - drag.startY) };
    applyTransform();
  });
  const stopDrag = () => { drag.active = false; };
  viewport.addEventListener('pointerup', stopDrag);
  viewport.addEventListener('pointerleave', stopDrag);
  viewport.addEventListener('click', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.me-zoom-controls')) return;
    const svg = stage.querySelector('svg');
    const hit = resolveNodeIdFromElement(ev.target, svg);
    selectedId = hit && selectedId !== hit ? hit : null;
    updateThemeAndSelection();
  });
  viewport.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const svg = stage.querySelector('svg');
    const hit = resolveNodeIdFromElement(ev.target, svg);
    if (!hit) return;
    ev.preventDefault();
    selectedId = selectedId !== hit ? hit : null;
    updateThemeAndSelection();
  });
  viewport.addEventListener('wheel', (ev) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    zoom = Number(Math.max(0.25, Math.min(2.5, zoom + (ev.deltaY > 0 ? -0.1 : 0.1))).toFixed(2));
    applyTransform();
  }, { passive: false });

  window.addEventListener('archify:themechange', (ev) => {
    const next = ev?.detail?.theme;
    if (next === 'dark' || next === 'light') {
      theme = next;
      updateThemeAndSelection();
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && selectedId !== null) {
      selectedId = null;
      updateThemeAndSelection();
    }
  });

  recomputeAndRender();
}

document.querySelectorAll('[data-mermaid-editor-mount]').forEach(mountEditor);
